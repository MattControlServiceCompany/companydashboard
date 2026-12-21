'use strict';
/*
 * Repo leak ratchet (Matt, 2026-10-08; moved out of scripts/regression-gate.js 2026-12-20, backlog df2763bb).
 * ONE implementation: the regression gate and scripts/quick-checks.js both call runLeakRatchet.
 * The repo must not tell a reader who the clients are, what data sources it reads, or internal infrastructure.
 * The patterns live OUTSIDE the repo (private file, one ERE per line, label = P01.. by order; env CH_LEAK_PATTERNS
 * overrides the path). scripts/leak-ratchet.json holds only the counts per label. A count may go DOWN; UP = FAIL.
 * Count = matching lines in tracked file contents (git grep -IciE) + tracked file names.
 * Option staged:true counts the INDEX content (git grep --cached) instead of the working tree.
 * Option update:true rewrites scripts/leak-ratchet.json with the current counts.
 * Never prints a pattern or a match: labels and counts only.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execSync } = require('child_process');

function defaultCtxDir() {
  return (process.env.CH_CONTEXT_DIR || path.join(os.homedir(), 'AI', '_context')).split(path.sep).join('/');
}

// Counts per label for the given patterns (array of ERE strings).
function countLeaks(repoRoot, pats, staged) {
  const names = execSync('git ls-files', { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split(/\r?\n/)
    .filter(Boolean);
  const counts = {};
  pats.forEach((p, i) => {
    const label = 'P' + String(i + 1).padStart(2, '0');
    const grepArgs = ['grep'].concat(staged ? ['--cached'] : [], ['-IciE', '-e', p]);
    const g = spawnSync('git', grepArgs, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    let n = 0;
    (g.stdout || '')
      .split(/\r?\n/)
      .filter(Boolean)
      .forEach((l) => {
        n += parseInt(l.slice(l.lastIndexOf(':') + 1), 10) || 0;
      });
    const re = new RegExp(p, 'i');
    n += names.filter((x) => re.test(x)).length;
    counts[label] = n;
  });
  return counts;
}

// Returns { name, status: 'PASS'|'FAIL'|'INFO', detail }. INFO = skipped or informational (never a failure).
function runLeakRatchet(opts) {
  const repoRoot = opts.repoRoot;
  const ctxDir = opts.ctxDir || defaultCtxDir();
  const patFile = process.env.CH_LEAK_PATTERNS || ctxDir + '/reference/private/2026-10-08-repo-leak-patterns.txt';
  const ratchetFile = path.join(repoRoot, 'scripts', 'leak-ratchet.json');
  if (!fs.existsSync(patFile)) return { name: 'repo leak ratchet', status: 'INFO', detail: 'SKIPPED: private pattern file not found' };
  const pats = fs
    .readFileSync(patFile, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.startsWith('#'));
  const counts = countLeaks(repoRoot, pats, !!opts.staged);
  if (opts.update) {
    fs.writeFileSync(ratchetFile, JSON.stringify(counts, null, 2) + '\n');
    return { name: 'repo leak ratchet', status: 'INFO', detail: 'ratchet file rewritten with current counts' };
  }
  if (!fs.existsSync(ratchetFile)) return { name: 'repo leak ratchet', status: 'INFO', detail: 'no scripts/leak-ratchet.json; run with --update-leak-ratchet' };
  const ratchet = JSON.parse(fs.readFileSync(ratchetFile, 'utf8'));
  const up = Object.keys(counts).filter((k) => counts[k] > (ratchet[k] === undefined ? 0 : ratchet[k]));
  const down = Object.keys(counts).filter((k) => counts[k] < (ratchet[k] === undefined ? 0 : ratchet[k]));
  return {
    name: 'repo leak ratchet (' + Object.keys(counts).length + ' patterns)',
    status: up.length ? 'FAIL' : 'PASS',
    detail: up.length
      ? 'count went UP for ' + up.map((k) => k + ' ' + ratchet[k] + '->' + counts[k]).join(', ')
      : down.length
        ? 'lower than ratchet for ' + down.join(', ') + ' (run --update-leak-ratchet)'
        : '',
  };
}

module.exports = { runLeakRatchet, countLeaks };

if (require.main === module) {
  const r = runLeakRatchet({ repoRoot: path.resolve(__dirname, '..'), staged: process.argv.includes('--staged') });
  console.log('leak ratchet: ' + r.status + ' - ' + r.name + (r.detail ? ' - ' + r.detail : ''));
  process.exit(r.status === 'FAIL' ? 1 : 0);
}
