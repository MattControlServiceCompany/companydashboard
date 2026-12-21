'use strict';
// Test of scripts/affected-tests.js (selection logic) and scripts/leak-ratchet.js (synthetic patterns). No client data, no browser.
// Run: node tools/test-quick-checks-2026-12-20.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { selectTests } = require('../scripts/affected-tests.js');
const { runLeakRatchet } = require('../scripts/leak-ratchet.js');
const { listFeatureTests } = require('../scripts/gate-lists.js');

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' :: ' + (detail || '')));
  if (!ok) failed++;
}

// ---- selection on a synthetic diff ----
const files = {
  'index-demo.html': '<script src="app/widget-engine.js?v=1"></script><script src="app/other-thing.js"></script>',
  'tools/test-widget-view.js': "const h = require('./helper-page.js');",
  'tools/helper-page.js': "const u = 'index-demo.html'; const chromium = require('playwright').chromium;",
  'tools/test-pure-math.js': "const src = fs.readFileSync(REPO + '/app/other-thing.js'); calcWidgetTotal(1);",
  'tools/test-unrelated.js': "console.log('nothing');",
  'tools/test-plain-browser.js': "const u = 'index-demo.html'; chromium.launch();",
  'tools/test-uses-shared.js': "const x = 'sharedHelperName'; const y = 'sharedHelperName2';",
};
const tests = Object.keys(files).filter((f) => /\/test-/.test(f));
const readFile = (r) => (r in files ? files[r] : null);
const sel = (changedFiles, changedFuncs) => selectTests({ changedFiles, changedFuncs, tests, readFile, pages: ['index-demo.html'] });
const names = (s) => s.map((x) => x.test).sort();

let s = sel(['app/widget-engine.js'], []);
check('browser test via helper page + topic word is selected (page rule)', names(s).join() === 'tools/test-widget-view.js', JSON.stringify(names(s)));
check('browser test without a topic word is NOT selected', !names(s).includes('tools/test-plain-browser.js'));
s = sel(['app/other-thing.js'], []);
check('node-only test that reads the file is selected (file rule)', names(s).includes('tools/test-pure-math.js'));
check('browser test without topic word not selected for the file rule', !names(s).includes('tools/test-plain-browser.js') && !names(s).includes('tools/test-widget-view.js'));
s = sel([], ['calcWidgetTotal', 'add', 'doStuff']);
check('function named in a test selects it; short and lowercase names select nothing', names(s).join() === 'tools/test-pure-math.js', JSON.stringify(names(s)));
s = sel(['tools/test-unrelated.js'], []);
check('a changed test selects itself', names(s).join() === 'tools/test-unrelated.js', JSON.stringify(names(s)));
s = sel(['docs/OPERATIONS.md', 'scripts/quick-checks.js'], []);
check('docs and scripts select nothing', s.length === 0, JSON.stringify(names(s)));
s = sel([], []);
check('empty diff selects nothing', s.length === 0);
check('reasons are given', sel(['app/widget-engine.js'], [])[0].reasons.length > 0);
const many = {};
for (let i = 0; i < 14; i++) many['tools/test-m' + i + '.js'] = 'genericSharedFn();';
const sel2 = selectTests({ changedFiles: [], changedFuncs: ['genericSharedFn'], tests: Object.keys(many), readFile: (r) => many[r] || null, pages: [] });
check('a function named by more than 12 tests selects nothing', sel2.length === 0, String(sel2.length));
check('the gate list is used: this test is in listFeatureTests', listFeatureTests(path.resolve(__dirname, '..')).includes('tools/test-quick-checks-2026-12-20.js'));

// ---- leak ratchet on a synthetic repo and synthetic patterns ----
const root = process.env.CH_TMP_ROOT || path.join(os.tmpdir(), 'ch-qc-test');
fs.mkdirSync(root, { recursive: true });
const repo = fs.mkdtempSync(path.join(root, 'qc-'));
const git = (a) => spawnSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t'].concat(a), { cwd: repo, encoding: 'utf8' });
try {
  git(['init', '-q']);
  fs.mkdirSync(path.join(repo, 'scripts'));
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one zzmarkerzz here\nplain line\n');
  git(['add', '-A']);
  const patFile = path.join(repo, '..', path.basename(repo) + '-patterns.txt');
  fs.writeFileSync(patFile, '# synthetic\nzzmarkerzz\nqqnevermatchqq\n');
  process.env.CH_LEAK_PATTERNS = patFile;
  let r = runLeakRatchet({ repoRoot: repo, ctxDir: root, update: true });
  check('update writes the ratchet', r.status === 'INFO' && JSON.parse(fs.readFileSync(path.join(repo, 'scripts', 'leak-ratchet.json'), 'utf8')).P01 === 1);
  r = runLeakRatchet({ repoRoot: repo, ctxDir: root });
  check('same count passes', r.status === 'PASS', r.detail);
  fs.appendFileSync(path.join(repo, 'a.txt'), 'two zzmarkerzz here\n');
  r = runLeakRatchet({ repoRoot: repo, ctxDir: root });
  check('working-tree change is counted (tracked file, unstaged): UP = FAIL', r.status === 'FAIL' && /P01 1->2/.test(r.detail), r.detail);
  r = runLeakRatchet({ repoRoot: repo, ctxDir: root, staged: true });
  check('staged mode ignores the unstaged change', r.status === 'PASS', r.detail);
  git(['add', '-A']);
  r = runLeakRatchet({ repoRoot: repo, ctxDir: root, staged: true });
  check('staged mode counts the staged change', r.status === 'FAIL', r.detail);
  process.env.CH_LEAK_PATTERNS = path.join(root, 'no-such-file.txt');
  r = runLeakRatchet({ repoRoot: repo, ctxDir: root });
  check('missing pattern file = SKIPPED, not FAIL', r.status === 'INFO' && /SKIPPED/.test(r.detail), r.detail);
  fs.rmSync(patFile, { force: true });
} finally {
  fs.rmSync(repo, { recursive: true, force: true });
}
console.log(failed ? 'FAILED: ' + failed : 'ALL PASSED');
process.exit(failed ? 1 : 0);
