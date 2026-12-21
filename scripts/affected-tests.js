'use strict';
/*
 * Affected-test selection (2026-12-20, backlog df2763bb). Pure logic + a git reader.
 * Input: changed files + changed top-level function names (from git diff against a base ref, working tree included).
 * Output: the feature tests (the gate's own list, scripts/gate-lists.js listFeatureTests) that exercise them, each with a reason.
 * A test is selected when, looking at its text plus the text of the local files it requires (3 levels):
 *   test     the test file itself changed
 *   file     the text names a changed file (path or base name); for a test that starts a browser the file name must also share a topic word
 *   function the text names a changed function
 *   page     the text names a root .html page, the page loads the changed file (script src), and the test name shares a topic
 *            word with the file name (report-engine.js and test-section-reports-a.js share "report"). A browser test exercises every
 *            script its page loads, but selecting all of them for one shared file would be the full gate; the topic word keeps it small.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const CODE_RE = /\.(js|mjs|html|css)$/;
const WATCH_RE = /^(app|computations|lib|tools)\/|^[^/]+\.(html|js)$/;
const FUNC_RE = /(?:^|[\s;(])(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)|(?:^|[\s;])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/;
const MAX_FUNC_TESTS = 12; // a function named by more tests than this is a shared helper (showReportOverlay): it selects nothing by itself
const MIN_NAME = 8; // shorter or all-lowercase function names (add, rebuild, rowsOf) match too much text
const GENERIC = new Set(['app', 'lib', 'js', 'mjs', 'html', 'css', 'engine', 'site', 'functions', 'core', 'ui', 'shared', 'main', 'index', 'energy', 'department', 'test', 'section', 'tools', 'common', 'data', 'view']);
// Topic words of a file or test name: split on - _ . digits; trailing s dropped; generic words removed.
function topicTokens(name) {
  return path.posix.basename(name).split(/[-_.\d]+/).map((t) => t.toLowerCase().replace(/s$/, '')).filter((t) => t.length > 2 && !GENERIC.has(t));
}

function git(repoRoot, args) {
  const r = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : '';
}

// Files and top-level function names that changed between base and the working tree (uncommitted and untracked included).
function readChanges(repoRoot, base) {
  const files = new Set(git(repoRoot, ['diff', '--name-only', base]).split(/\r?\n/).filter(Boolean));
  git(repoRoot, ['ls-files', '--others', '--exclude-standard']).split(/\r?\n/).filter(Boolean).forEach((f) => files.add(f));
  const funcs = new Set();
  files.forEach((f) => {
    if (!/\.(js|mjs|html)$/.test(f) || !WATCH_RE.test(f) || /(^|\/)test-[^/]*$/.test(f)) return; // a changed test selects itself; its local helpers are not app functions
    const tracked = git(repoRoot, ['ls-files', '--', f]).trim();
    const diff = tracked ? git(repoRoot, ['diff', '-U0', base, '--', f]) : fs.existsSync(path.join(repoRoot, f)) ? fs.readFileSync(path.join(repoRoot, f), 'utf8').split(/\r?\n/).map((l) => '+' + l).join('\n') : '';
    diff.split(/\r?\n/).forEach((l) => {
      let line = null;
      if (l.startsWith('@@')) line = l.replace(/^@@[^@]*@@\s?/, '');
      else if ((l.startsWith('+') || l.startsWith('-')) && !/^(\+\+\+|---)/.test(l)) line = l.slice(1);
      if (line === null) return;
      const m = FUNC_RE.exec(line);
      if (m) funcs.add(m[1] || m[2]);
    });
  });
  return { files: Array.from(files), funcs: Array.from(funcs) };
}

// Text of a test plus the text of the local files it requires (3 levels).
function testText(repoRoot, rel, readFile) {
  const seen = new Set();
  let text = '';
  const walk = (r, depth) => {
    if (seen.has(r) || depth > 3) return;
    seen.add(r);
    let t;
    try { t = readFile(r); } catch (e) { return; }
    if (t == null) return;
    text += '\n' + t;
    const re = /require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;
    let m;
    while ((m = re.exec(t))) {
      let c = path.posix.normalize(path.posix.join(path.posix.dirname(r), m[1]));
      [c, c + '.js'].some((x) => { try { if (readFile(x) != null) { walk(x, depth + 1); return true; } } catch (e) {} return false; });
    }
  };
  walk(rel, 0);
  return text;
}

// Script files (repo-relative, no query) that a root html page loads.
function pageScripts(htmlText) {
  const out = new Set();
  const re = /<script[^>]*\ssrc=["']([^"'?#]+)/gi;
  let m;
  while ((m = re.exec(htmlText))) out.add(m[1].replace(/^\.\//, ''));
  return out;
}

// opts: { changedFiles, changedFuncs, tests, readFile(rel) -> text|null, pages: [root html names] }
function selectTests(opts) {
  const changed = opts.changedFiles.filter((f) => CODE_RE.test(f) && WATCH_RE.test(f));
  const funcs = opts.changedFuncs.filter((n) => n.length >= MIN_NAME && /[A-Z_]/.test(n));
  const scriptsOf = {};
  opts.pages.forEach((p) => { try { scriptsOf[p] = pageScripts(opts.readFile(p) || ''); } catch (e) { scriptsOf[p] = new Set(); } });
  const pagesSet = new Set(opts.pages);
  const selected = [];
  const texts = {};
  opts.tests.forEach((t) => { texts[t] = testText(null, t, opts.readFile); });
  const funcRe = {};
  const funcTests = {};
  funcs.forEach((n) => {
    funcRe[n] = new RegExp('(^|[^\\w$])' + n.replace(/\$/g, '\\$') + '([^\\w$]|$)');
    funcTests[n] = opts.tests.filter((t) => funcRe[n].test(texts[t])).length;
  });
  opts.tests.forEach((t) => {
    const reasons = [];
    if (changed.includes(t)) reasons.push('test changed');
    const text = texts[t];
    const browser = /playwright|chromium|launchBrowser|launch-browser|section-seed|pdf-test-net/.test(text) || opts.pages.some((p) => text.includes(p));
    changed.forEach((f) => {
      if (f === t || pagesSet.has(f)) return; // a changed page is handled by the page rule
      const base = path.posix.basename(f);
      const named = text.includes(f) || (base.length > 6 && new RegExp("['\"/\\\\]" + base.replace(/[.]/g, '\\.') + "['\"]").test(text));
      // A test that starts a browser is slow; it needs a topic word shared with the file. A node-only test that reads the file is cheap.
      if (named && (!browser || topicTokens(f).some((x) => topicTokens(t).includes(x)))) reasons.push('file ' + f);
    });
    funcs.forEach((n) => { if (funcTests[n] <= MAX_FUNC_TESTS && funcRe[n].test(text)) reasons.push('function ' + n); });
    opts.pages.forEach((p) => {
      if (!text.includes(p)) return;
      const tt = topicTokens(t);
      const hit = changed.filter((f) => (f === p || scriptsOf[p].has(f)) && topicTokens(f).some((x) => tt.includes(x)));
      if (hit.length) reasons.push('page ' + p + ' loads ' + hit.slice(0, 3).join(', ') + (hit.length > 3 ? ' +' + (hit.length - 3) : ''));
    });
    if (reasons.length) selected.push({ test: t, reasons: Array.from(new Set(reasons)) });
  });
  return selected;
}

module.exports = { readChanges, selectTests, pageScripts, testText };
