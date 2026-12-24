'use strict';
/*
 * Quick checks and affected tests (2026-12-20, backlog df2763bb): catch defects at commit time and before the long gate.
 *   node scripts/quick-checks.js             static checks, seconds, one PASS/FAIL line each, exit 1 on any FAIL
 *   node scripts/quick-checks.js --staged    same, but the leak ratchet and the real-id check read the INDEX (pre-commit hook)
 *   node scripts/quick-checks.js --affected [--base <ref>] [--list]
 *                                            select the feature tests that exercise the changed files and functions
 *                                            (base default origin/main, uncommitted changes included); --list prints
 *                                            the selection and the reason, no run; without --list runs them one at a time
 * Every check is the gate's own code (scripts/leak-ratchet.js, scripts/gate-real-ids.js, scripts/gate-lists.js, the gate scripts,
 * scripts/stamp-version.py); nothing is copied. Feature tests = scripts/gate-lists.js listFeatureTests, the same list the gate runs.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { runLeakRatchet } = require('./leak-ratchet.js');
const { checkRealIds } = require('./gate-real-ids.js');
const { STATIC_GATES, SLOW_GATES, SOURCE_SCAN_TESTS, listFeatureTests, syntaxErrors } = require('./gate-lists.js');
const { readChanges, selectTests } = require('./affected-tests.js');

const REPO_ROOT = path.resolve(__dirname, '..');
const CTX_DIR = (process.env.CH_CONTEXT_DIR || path.join(os.homedir(), 'AI', '_context')).split(path.sep).join('/');
const PW_MODULES = process.env.CH_PLAYWRIGHT_NODE_MODULES || CTX_DIR + '/tools/playwright-runtime/node_modules';
function childEnv() {
  const day = new Date().toISOString().slice(0, 10);
  // short scratch path: a deep path gives false indexedDB failures
  // CH_GATE_DATA: the gate seed, as the gate passes it (tests that read a data file need it)
  let seed = process.env.CH_GATE_DATA;
  if (!seed) {
    try {
      seed = require('./gate-lists.js').defaultGateSeed(CTX_DIR);
    } catch (e) {
      seed = undefined;
    }
  }
  return Object.assign({ NODE_PATH: PW_MODULES, CH_TMP_ROOT: process.env.CH_TMP_ROOT || CTX_DIR + '/temp/' + day + '-q' }, seed ? { CH_GATE_DATA: seed } : {});
}
const TEST_MS = 240000; // the gate's own limit for one feature test
const NUMBER_CODE_RE = /^(app|computations|lib)\/.*\.js$/; // the code that can move a protected number

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      out[k] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    }
  }
  return out;
}

const lines = [];
function report(name, status, detail) {
  const line = status + '  ' + name + (detail ? ' - ' + detail : '');
  console.log(line);
  lines.push(status);
}

function runChild(cmd, args, ms, env) {
  return new Promise((resolve) => {
    const cp = spawn(cmd, args, { cwd: REPO_ROOT, env: Object.assign({}, process.env, env || {}), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    cp.stdout.on('data', (c) => (out += c));
    cp.stderr.on('data', (c) => (out += c));
    const timer = setTimeout(() => cp.kill(), ms);
    cp.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
    cp.on('error', (e) => { clearTimeout(timer); resolve({ code: 1, out: String(e) }); });
  });
}

function failTail(out) {
  const ls = out.trim().split(/\r?\n/);
  const bad = ls.filter((l) => /^\s*(FAIL|FATAL|VIOLATION)/.test(l) || /^\s+- /.test(l)).slice(0, 4);
  return (bad.length ? bad : ls.slice(-2)).join(' | ').slice(0, 240);
}

function gitLines(args) {
  const r = spawnSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return (r.stdout || '').split(/\r?\n/).filter(Boolean);
}

async function runQuick(staged) {
  // syntax of the changed .js files (the gate checks every tracked file; here only what this change touches)
  const changed = staged ? gitLines(['diff', '--cached', '--name-only', '--diff-filter=ACMR']) : gitLines(['diff', '--name-only', 'origin/main']).concat(gitLines(['ls-files', '--others', '--exclude-standard']));
  const js = Array.from(new Set(changed)).filter((f) => /\.js$/.test(f) && fs.existsSync(path.join(REPO_ROOT, f)));
  const bad = syntaxErrors(REPO_ROOT, js);
  report('syntax (node --check, ' + js.length + ' changed .js files)', bad.length ? 'FAIL' : 'PASS', bad.join(' | '));

  const lr = runLeakRatchet({ repoRoot: REPO_ROOT, ctxDir: CTX_DIR, staged });
  report(lr.name + (staged ? ' [index]' : ''), lr.status === 'INFO' ? 'SKIPPED' : lr.status, lr.detail);
  const ri = checkRealIds({ staged });
  report('real account/meter ids' + (staged ? ' [index]' : ''), ri.status === 'SKIP' ? 'SKIPPED' : ri.status, ri.detail);

  const sv = await runChild('python', ['-I', 'scripts/stamp-version.py', '--check-refs'], 60000);
  report('stamp-version --check-refs', sv.code === 0 ? 'PASS' : 'FAIL', sv.code === 0 ? '' : failTail(sv.out));

  // static gates the full gate runs (not the slow ones) and the source scans, 4 at a time
  const queue = STATIC_GATES.filter((g) => !SLOW_GATES.includes(g)).concat(SOURCE_SCAN_TESTS);
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const g = queue.shift();
      const r = await runChild(process.execPath, [g], 120000, childEnv());
      report(g, r.code === 0 ? 'PASS' : 'FAIL', r.code === 0 ? '' : failTail(r.out));
    }
  }));
}

function selection(base) {
  const ch = readChanges(REPO_ROOT, base);
  const pages = fs.readdirSync(REPO_ROOT).filter((f) => /\.html$/.test(f));
  const sel = selectTests({
    changedFiles: ch.files,
    changedFuncs: ch.funcs,
    tests: listFeatureTests(REPO_ROOT),
    pages,
    readFile: (rel) => { const p = path.join(REPO_ROOT, rel); return fs.existsSync(p) && fs.statSync(p).isFile() ? fs.readFileSync(p, 'utf8') : null; },
  });
  return { ch, sel };
}

async function runAffected(base, listOnly) {
  const { ch, sel } = selection(base);
  console.log('base ' + base + ': ' + ch.files.length + ' changed files, ' + ch.funcs.length + ' changed functions, ' + sel.length + ' of ' + listFeatureTests(REPO_ROOT).length + ' feature tests selected');
  // The protected numbers of every project (the fast mode of the full gate, about 2 minutes): a rule that moves a count or a price shows here, not after 20 minutes of the long gate.
  const numbersMove = ch.files.some((f) => NUMBER_CODE_RE.test(f));
  if (numbersMove) console.log('  scripts/regression-gate.js --fast <- the protected numbers: site code changed');
  sel.forEach((s) => console.log('  ' + s.test + ' <- ' + s.reasons.slice(0, 4).join('; ') + (s.reasons.length > 4 ? ' (+' + (s.reasons.length - 4) + ')' : '')));
  if (listOnly) return;
  fs.mkdirSync(childEnv().CH_TMP_ROOT, { recursive: true });
  if (numbersMove) {
    const t0 = Date.now();
    const r = await runChild(process.execPath, ['scripts/regression-gate.js', '--fast'], TEST_MS, childEnv());
    report('protected numbers', r.code === 0 ? 'PASS' : 'FAIL', (Math.round((Date.now() - t0) / 100) / 10) + ' s' + (r.code === 0 ? '' : ' :: ' + failTail(r.out)));
  }
  for (const s of sel) {
    const t0 = Date.now();
    const r = await runChild(process.execPath, [s.test], TEST_MS, childEnv());
    report(s.test, r.code === 0 ? 'PASS' : 'FAIL', (Math.round((Date.now() - t0) / 100) / 10) + ' s' + (r.code === 0 ? '' : ' :: ' + failTail(r.out)));
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const t0 = Date.now();
  if (args.affected) await runAffected(args.base && args.base !== true ? args.base : 'origin/main', !!args.list);
  else await runQuick(!!args.staged);
  const failed = lines.filter((l) => l === 'FAIL').length;
  console.log((failed ? 'FAILED' : 'OK') + ': ' + lines.length + ' checks, ' + failed + ' failed, ' + Math.round((Date.now() - t0) / 100) / 10 + ' s');
  process.exit(failed ? 1 : 0);
}

if (require.main === module) main().catch((e) => { console.error('FATAL ' + e.message); process.exit(1); });
module.exports = { selection };
