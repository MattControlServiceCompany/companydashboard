// regression-gate.js -- PRE-DEPLOY REGRESSION GATE for CompanyHub.
//
// WHY (Matt, 2026-10-05): "You often break features while adding new features and that is just
// unacceptable." Before this gate the only numeric deploy check was
// scripts/verify-report-reconciliation.js (8 JOCO report figures). Nothing checked the other
// clients' numbers or that pages still open. This is ONE command that does all three:
//   1. PROTECTED NUMBERS per client, computed by the APP itself (its own functions, in a real
//      headless Chromium page, from a COPY of a real backup) and compared to an oracle file that
//      lives OUTSIDE the repo (known-good-values/regression-oracle.json -- client dollar figures
//      never go into git; see feedback_known_good_values_no_git).
//   2. EVERY PAGE / TAB opens with no uncaught JS error and its main control is present.
//   3. The existing report reconciliation harness (child process, own browser, run last).
//
// USAGE
//   node scripts/regression-gate.js [--data <backup.json>] [--oracle <oracle.json>]
//        [--skip-reconcile] [--capture-baseline] [--json <out.json>] [--jobs N]
//   Default --data   = the file named in the oracle (oracle._input.backupFile, looked up in
//     <context dir>\reference\known-good-values\regression-gate-seeds). If it is missing the gate fails; it NEVER falls
//     back to the newest file. --data overrides. The seed is a fixed copy the oracle was built from (a regression
//     fixture, not a source of client numbers); it is never read from Downloads (2026-11-10 data-source rule).
//   Default --oracle = <context dir>\reference\known-good-values\regression-oracle.json  (context dir = CH_CONTEXT_DIR, default <home>\AI\_context)
//   --capture-baseline: add every probe value that has NO oracle entry to the oracle file as tier
//     "baseline-current" (value = what current code computes, NOT a verified truth), then exit 0.
//     Existing entries are never changed. Upgrade an entry's tier/source by hand once a trusted
//     source exists.
// EXIT: 0 = no FAIL. 1 = any FAIL (value moved, probe missing, page error, selector missing,
//   reconciliation harness failed, harness crash).
//
// ORACLE ENTRY  { key, expect, tol?, tier, source, date, note?, knownDefect?: { actual, note } }
//   tier: user-verified | memory | handoff | agent-computed | baseline-current
//   knownDefect: a value that is KNOWN to differ from `expect` today (real pre-existing defect).
//     Reported as XFAIL (does not fail the exit code) ONLY while the app still returns exactly
//     knownDefect.actual. Any other value is FAIL. If the app returns `expect`, it prints
//     "FIXED" -- remove the knownDefect then.
//
// SAFETY: local http server over THIS tree only (127.0.0.1, random port). Bundled Playwright
// Chromium, headless, fresh profile per run, deleted after. Requests to /.netlify/, the live weather host, or any
// supabase/netlify host are aborted -- the gate never reaches live Supabase/Netlify. The backup is
// copied first; the original is never opened for write.
'use strict';
const path = require('path');
const fs = require('fs');
const http = require('http');
const os = require('os');
const { spawnSync, execSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const CTX_DIR = (process.env.CH_CONTEXT_DIR || path.join(os.homedir(), 'AI', '_context')).split(path.sep).join('/');
const DEFAULT_ORACLE = CTX_DIR + '/reference/known-good-values/regression-oracle.json';
const SEED_DIR = CTX_DIR + '/reference/known-good-values/regression-gate-seeds';
// The OCR tests (tools/test-ocr-hidden-tab.js, tools/test-meeting-preview-blob.js) read pdf.js from a local cache folder named by CH_PDFJS_CACHE.
// Default to the permanent cache in the context dir when the variable is unset and the folder exists.
const DEFAULT_PDFJS_CACHE = CTX_DIR + '/tools/2026-11-03-pdfjs-3.11.174-cache';
if (!process.env.CH_PDFJS_CACHE && fs.existsSync(DEFAULT_PDFJS_CACHE)) process.env.CH_PDFJS_CACHE = DEFAULT_PDFJS_CACHE;

// ---- playwright: no node_modules in the repo. Resolve from CH_PLAYWRIGHT_NODE_MODULES (default: the
// permanent copy in _context/tools/playwright-runtime), then this tree's own install. The same dir goes to child tests as NODE_PATH. ----
const PW_MODULES = process.env.CH_PLAYWRIGHT_NODE_MODULES || CTX_DIR + '/tools/playwright-runtime/node_modules';
function resolvePlaywright() {
  const dirs = [PW_MODULES, path.join(REPO_ROOT, 'node_modules')];
  for (const d of dirs) {
    try {
      return require(path.join(d, 'playwright'));
    } catch (e) {
      /* try next */
    }
  }
  throw new Error('playwright not found; set CH_PLAYWRIGHT_NODE_MODULES to a node_modules dir that has it (tried ' + dirs.join(', ') + ')');
}
// chromium is resolved inside main() so node tests can require this file (for probeInPage) without a browser install.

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
const args = parseArgs(process.argv.slice(2));
// --fast (Matt, 2026-11-09: "This should be a 2 minute or less test"): syntax of changed files, all oracle numbers, a pages
// smoke (sidebar views + one project), static gates without the slow ones. No reconciliation, no feature tests.
// The full gate (no flag) stays the release gate.
const FAST = !!args.fast;
const SLOW_GATES = ['tools/gate-read-chain-correction.js', 'tools/gate-single-bill-flag-count.js', 'tools/gate-bill-flag-behavior.js'];

function pinnedBackup(oracle) {
  const name = oracle._input && oracle._input.backupFile;
  if (!name) throw new Error('oracle has no _input.backupFile; set it to the backup the oracle was built from, or pass --data');
  const p = SEED_DIR + '/' + name;
  if (!fs.existsSync(p)) throw new Error('the backup the oracle was built from is missing: ' + p + ' (oracle._input.backupFile). Restore it or pass --data. The gate does not use the newest file.');
  return p;
}

// ---- where each page's "main control" is. One simple selector per page. ----
const OTHER_PAGES = [
  { name: 'index.html', url: '/index.html', sel: '#loginForm' },
  { name: 'ems-leads.html', url: '/ems-leads.html', sel: '#sb-all' },
];
const SIDEBAR_VIEWS = [
  { id: 'home', sel: '#view-home button' },
  { id: 'projects', sel: '#projTableBody' },
  { id: 'utility', sel: '#view-utility button' },
  { id: 'pdf', sel: '#view-pdf button' },
  { id: 'drawings', sel: '#view-drawings button, #view-drawings input' },
  { id: 'specs', sel: '#view-specs button, #view-specs input' },
  { id: 'webctrl', sel: '#view-webctrl button, #view-webctrl input' },
  { id: 'ems', sel: '#view-ems button' },
];
const PROJECT_TAB_SEL = {
  dashboard: 'button',
  utility: 'button',
  hvacload: '*',
  energygfx: 'button',
  district: 'input, select',
  savings: 'button',
  settings: 'input, select',
  'eq-matrix': 'button',
  'cost-estimate': 'button',
};

// Sections inside a project tab (PROJ_SUBTABS in app/core.js): each must open from sPTab and show its controls.
const PROJECT_SUB_SEL = {
  matrix: 'button',
  'facility-audit': 'button',
  setpoints: '*',
  'bas-trends': 'button',
  'bas-alarms': 'button',
  overview: 'button',
  contacts: 'button',
  hours: 'table',
  docs: 'button',
  estimate: 'button',
  budget: 'input, select',
};

// A console.error that is an actual JS failure (the app also uses console.error for its own
// "[tag] advisory" diagnostics, e.g. cost-estimate allowance notices -- those are not failures).
const JS_FAILURE_RE =
  /^(Uncaught|TypeError|ReferenceError|SyntaxError|RangeError)|is not defined|is not a function|Cannot read propert|Cannot set propert|Unexpected token/;

// ---- the probe: runs INSIDE the real app page. Every number comes from the app's own functions.
// Returns { key: number }. Keys are <project-slug>.<area>.<...>. Nothing here re-derives a metric.
function probeInPage() {
  const slug = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  const r2 = (v) => (typeof v === 'number' && isFinite(v) ? Math.round(v * 100) / 100 : v);
  const out = {};
  const put = (k, v) => {
    out[k] = r2(v);
  };
  const projects = DB.get('en_projects', []) || [];
  const Q = {
    '2026Q1': ['2026-01', '2026-02', '2026-03'],
    '2026Q2': ['2026-04', '2026-05', '2026-06'],
    '2026Q3': ['2026-07', '2026-08', '2026-09'],
  };
  const BAKER_BILLS = { 'bennett-art-building': 1, 'howard-hall': 1 };
  projects.forEach((p) => {
    const ps = slug(p.name);
    const errs = [];
    // portfolio shape + baseline totals (Utility Data "All Buildings" baseline panel functions)
    try {
      const bl = getUDBldgs(p.id) || [];
      put(ps + '.portfolio.buildings', bl.length);
      put(ps + '.portfolio.buildingsBaselineEligible', getBaselineEligibleBldgs(p.id).length);
      put(
        ps + '.portfolio.meters',
        bl.reduce((s, b) => s + (b.meters || []).length, 0),
      );
      put(
        ps + '.portfolio.bills',
        bl.reduce((s, b) => s + (b.meters || []).reduce((t, m) => t + (m.bills || []).length, 0), 0),
      );
      const months = _udProjBaselineMonthsFallback(bl);
      const rows = bl.map((b) => _udBuildingAllBaseline(b, months, p.id));
      const sum = (f) => rows.reduce((s, r) => s + (r[f] || 0), 0);
      put(ps + '.baseline.all.kwh', sum('kwh'));
      put(ps + '.baseline.all.therms', sum('therms'));
      put(ps + '.baseline.all.cost', sum('cost'));
      rows.forEach((r) => {
        if (!(r.kwh || r.therms || r.cost)) return;
        const bs = ps + '.baseline.bldg.' + slug(r.b.name);
        put(bs + '.kwh', r.kwh);
        put(bs + '.therms', r.therms);
        put(bs + '.cost', r.cost);
        // peak demand = highest metered demand kW across the building's electric meters
        let pk = 0;
        r.meterDetails.forEach((d) => {
          if (d.m.commodity === 'Electric') pk = Math.max(pk, d.totals.demandKW || 0);
        });
        put(bs + '.peakDemandKW', pk);
      });
    } catch (e) {
      errs.push('baseline: ' + e.message);
    }
    // savings totals (the one rollup every consumer uses)
    try {
      const bl = getUDBldgs(p.id) || [];
      const tot = getProjectSavingsTotal(p.id);
      put(ps + '.savings.total', tot.total);
      const perB = {};
      bl.forEach((b) => (perB[b.id] = getBuildingSavingsByYM(b, p.id)));
      Object.keys(Q).forEach((q) => {
        const t = totalSavingsWithPresented(p.id, Q[q], perB);
        put(ps + '.savings.' + q + '.total', t.total);
        if (projHasContract(p.id)) {
          bl.forEach((b) => {
            const v = t.byBldg[b.id];
            if (v) put(ps + '.savings.' + q + '.bldg.' + slug(b.name), v);
          });
        }
      });
      // Recalculated savings = the same rollup with NO presented record applied (an id that has no records).
      // They stay protected because presented records replace the live values in the figures above.
      Object.keys(Q).forEach((q) => {
        const t = totalSavingsWithPresented('__no-presented-records__', Q[q], perB);
        put(ps + '.savings-recalculated.' + q + '.total', t.total);
        if (projHasContract(p.id)) {
          bl.forEach((b) => {
            const v = t.byBldg[b.id];
            if (v) put(ps + '.savings-recalculated.' + q + '.bldg.' + slug(b.name), v);
          });
        }
      });
      // Savings of each month of the Q map (recalculated, the sum of the building rollups). Contract projects only.
      if (projHasContract(p.id)) {
        Object.keys(Q).forEach((q) =>
          Q[q].forEach((ym) => {
            const has = bl.filter((b) => perB[b.id] && perB[b.id][ym] !== undefined);
            if (has.length) put(ps + '.savings-month.' + ym, has.reduce((s, b) => s + perB[b.id][ym], 0));
          }),
        );
      }
      (getPresentedRecords(p.id) || []).forEach((rec) => {
        put(ps + '.presented.' + rec.periodStart + '_' + rec.periodEnd + '.totalDollars', rec.totalDollars);
      });
      put(ps + '.presented.count', (getPresentedRecords(p.id) || []).length);
    } catch (e) {
      errs.push('savings: ' + e.message);
    }
    // Presented records, printed cells (2026-12-05, backlog 65171143): the figures of the presented document are frozen client figures.
    // Per record: how many cells, the sum of the numeric cells, and the cell values of the CSC table and the quarterly targets by name.
    // Then the printed baselines of the meter table and the building table against the live baseline (the rows of getMeterSavings and the
    // baseline months of getMeterBaselineMonths, the same owners the report reads). A diff of 0 = the live baseline equals the printed one.
    try {
      const incl = p.inclMonths || {};
      const costBasis = getProjectCostBasis(p.id);
      const blList = getUDBldgs(p.id) || [];
      (getPresentedRecords(p.id) || []).forEach((rec) => {
        const rk = ps + '.presented.' + rec.periodStart + '_' + rec.periodEnd;
        const cells = rec.printed || {};
        const cellKeys = Object.keys(cells);
        put(rk + '.printed.cells', cellKeys.length);
        put(
          rk + '.printed.numericSum',
          cellKeys.reduce((s, k) => (typeof cells[k] === 'number' && isFinite(cells[k]) ? s + cells[k] : s), 0),
        );
        cellKeys
          .filter((k) => /^(csc table|quarterly targets)\|/.test(k) && typeof cells[k] === 'number')
          .forEach((k) => put(rk + '.printed.' + k.split('|').filter(Boolean).map(slug).join('.'), cells[k]));
        const yms = presentedMonthRange(rec.periodStart, rec.periodEnd);
        let liveTotCost = 0;
        let hasTotCost = false;
        blList.forEach((b) => {
          const meters = (b.meters || []).filter((m) => !isBaselineExcluded(p.id, m.id));
          const perComm = {};
          meters.forEach((m) => (perComm[m.commodity] = (perComm[m.commodity] || 0) + 1));
          let cost = 0;
          meters.forEach((m) => {
            const bills = (m.bills || []).slice().sort((x, y) => (x.start || '').localeCompare(y.start || ''));
            const rows = getMeterSavings(m, bills, incl, p.id, b.id).rows.filter((r) => yms.indexOf(r.ym) >= 0 && !r.weatherMissing);
            const bm = getMeterBaselineMonths(m, bills, incl, costBasis, getWeatherForBuilding(p.id, b.id).byYm);
            if (m.commodity === 'Electric' || m.commodity === 'Gas' || m.commodity === 'Propane') {
              rows.forEach((r) => {
                const v = bm && bm.byMo[parseInt(r.ym.slice(5, 7), 10) - 1];
                cost += v ? v.cost : 0;
              });
            }
            const pre = 'meter table|' + b.id + '|' + m.commodity + '|Total|';
            if (perComm[m.commodity] !== 1 || typeof cells[pre + 'baseline'] !== 'number') return;
            const vk = rk + '.baseline-vs-printed.' + slug(b.name) + '.' + slug(m.commodity);
            put(vk + '.units', rows.reduce((s, r) => s + (r.expUsage || 0), 0) - cells[pre + 'baseline']);
            if (typeof cells[pre + 'bl_kw'] === 'number') put(vk + '.kw', rows.reduce((s, r) => s + (r.blExpKW || 0), 0) - cells[pre + 'bl_kw']);
          });
          const pc = cells['building table|' + b.id + '|||baseline_cost'];
          if (typeof pc === 'number') {
            put(rk + '.baseline-vs-printed.' + slug(b.name) + '.cost', cost - pc);
            liveTotCost += cost;
            hasTotCost = true;
          }
        });
        const ptc = cells['building table|Total Portfolio|||baseline_cost'];
        if (hasTotCost && typeof ptc === 'number') put(rk + '.baseline-vs-printed.total.cost', liveTotCost - ptc);
      });
    } catch (e) {
      errs.push('presented printed: ' + e.message);
    }
    // Equipment Matrix (rows after the app's own load + classification self-heal)
    try {
      const m = emLoadMatrix(p.id);
      const rows = (m && m.rows) || [];
      if (rows.length) {
        const s = emCalcSummaryStats(rows);
        const a = a36ComputeScores(p.id);
        put(ps + '.em.rows', rows.length);
        put(ps + '.em.buildings', s.buildings);
        put(ps + '.em.pointCoveragePct', a && a.portfolio.pointPct);
        put(ps + '.em.sequenceReadyPct', a && a.portfolio.seqPct);
        put(ps + '.em.pointTotal', emPointTotal(rows).total);
        const cat = {};
        rows.forEach((r) => (cat[r.category || '?'] = (cat[r.category || '?'] || 0) + 1));
        Object.keys(cat).forEach((c) => put(ps + '.em.cat.' + c, cat[c]));
      }
    } catch (e) {
      errs.push('equipment matrix: ' + e.message);
    }
    // Cost Estimate (all three tiers; workbook or app method, whichever the project is set to)
    try {
      const d = _pricingComputeSummaryData(p.id, _pricingGetEstimate(p.id));
      Object.keys(d.tierTotals).forEach((k) => {
        const t = d.tierTotals[k];
        if (!t) return;
        // The item count is protected even when the tier has no price (2026-11-19: a Recommended option with no work = 0 items).
        put(ps + '.estimate.' + k + '.itemsIncluded', t.included);
        if (!t.total) return;
        put(ps + '.estimate.' + k + '.phase1', t.phase1);
        put(ps + '.estimate.' + k + '.phase2', t.phase2);
        put(ps + '.estimate.' + k + '.grand', t.grand);
      });
    } catch (e) {
      errs.push('cost estimate: ' + e.message);
    }
    // Baker bill-level values (certified from KGS OCR debug files; resolveGasUsageTherms is the app's)
    if (/baker/i.test(p.name)) {
      try {
        (getUDBldgs(p.id) || []).forEach((b) => {
          const bs = slug(b.name);
          if (!BAKER_BILLS[bs]) return;
          (b.meters || []).forEach((m) => {
            (m.bills || []).forEach((x) => {
              if (!x.start) return;
              const k = ps + '.bill.' + bs + '.' + x.start;
              put(k + '.therms', resolveGasUsageTherms(x));
              put(k + '.totalCost', parseFloat(x.totalCost));
            });
          });
        });
      } catch (e) {
        errs.push('baker bills: ' + e.message);
      }
    }
    if (errs.length) out['__error.' + ps] = errs.join(' | ');
  });
  return out;
}

// ---- static server over this tree ----
const MIME = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.csv': 'text/csv',
};
function startServer() {
  const srv = http.createServer((q, r) => {
    let p = decodeURIComponent(q.url.split('?')[0]);
    if (p === '/') p = '/index.html';
    const f = path.join(REPO_ROOT, p);
    if (!f.startsWith(REPO_ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
      r.writeHead(404);
      return r.end();
    }
    r.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(r);
  });
  return new Promise((res) => srv.listen(0, '127.0.0.1', () => res(srv)));
}

// ---- results ----
const results = []; // { group, name, status: PASS|FAIL|XFAIL|FIXED|INFO, detail }
const diffs = []; // short diff lines for changed values
// Progress while the gate runs (Matt, 2026-11-09): one line when a section ends, a FAIL at once, feature tests every 20.
const T0 = Date.now();
const live = {};
let liveGroup = null;
const POOL_GROUPS = ['static-gates', 'reconciliation', 'feature-tests'];
function stamp() {
  return '[' + String(Math.round((Date.now() - T0) / 1000)).padStart(4) + 's]';
}
function liveLine(g) {
  const c = live[g];
  console.log(stamp() + ' ' + g + '  ' + (c.FAIL ? 'FAIL' : 'PASS') + '  ' + c.n + ' checks' + (c.FAIL ? ', ' + c.FAIL + ' FAIL' : ''));
}
function add(group, name, status, detail) {
  results.push({ group, name, status, detail: detail || '' });
  const g = group.startsWith('numbers:') ? 'numbers' : group;
  // Pool groups finish mixed; their end lines print once after the pool.
  if (!POOL_GROUPS.includes(g) && g !== liveGroup) {
    if (liveGroup) liveLine(liveGroup);
    liveGroup = g;
  }
  const c = (live[g] = live[g] || { n: 0, FAIL: 0 });
  c.n++;
  if (status === 'FAIL') c.FAIL++;
  if (status === 'FAIL' || status === 'FIXED') console.log(stamp() + ' ' + g + '  ' + status + '  ' + name + (detail ? '  -- ' + String(detail).split('\n')[0].slice(0, 200) : ''));
  else if (g === 'feature-tests' && c.n % 20 === 0) console.log(stamp() + ' ' + g + '  ' + c.n + ' done' + (c.FAIL ? ', ' + c.FAIL + ' FAIL' : ''));
}

function fmt(v) {
  return typeof v === 'number' ? String(v) : JSON.stringify(v);
}

function compareNumbers(probe, oracle) {
  const seen = new Set();
  oracle.values.forEach((e) => {
    seen.add(e.key);
    const group = 'numbers:' + e.key.split('.')[0];
    const actual = probe[e.key];
    if (actual === undefined) {
      add(group, e.key, 'FAIL', 'protected value is no longer produced by the app (oracle ' + fmt(e.expect) + ')');
      diffs.push(e.key + ': ' + fmt(e.expect) + ' -> MISSING');
      return;
    }
    const tol = e.tol != null ? e.tol : 0.01;
    if (Math.abs(actual - e.expect) <= tol) {
      if (e.knownDefect) {
        add(group, e.key, 'FIXED', 'now equals oracle ' + fmt(e.expect) + ' - remove knownDefect from the oracle');
      } else {
        add(group, e.key, 'PASS', fmt(actual));
      }
      return;
    }
    if (e.knownDefect && Math.abs(actual - e.knownDefect.actual) <= tol) {
      add(
        group,
        e.key,
        'XFAIL',
        'known defect: app ' + fmt(actual) + ' vs oracle ' + fmt(e.expect) + ' (' + e.knownDefect.note + ')',
      );
      return;
    }
    add(
      group,
      e.key,
      'FAIL',
      'expected ' + fmt(e.expect) + ' got ' + fmt(actual) + ' (diff ' + r6(actual - e.expect) + ') [' + e.tier + ']',
    );
    diffs.push(e.key + ': ' + fmt(e.expect) + ' -> ' + fmt(actual));
  });
  const uncovered = Object.keys(probe).filter((k) => !k.startsWith('__') && !seen.has(k));
  return uncovered;
}
// The oracle may name backup keys that must exist in the input (oracle._input.requiresKeys). A backup without them
// cannot be judged against the oracle, so it fails with one clear message instead of a run of confusing value diffs.
function missingInputKeys(oracle, seed) {
  const need = (oracle._input && oracle._input.requiresKeys) || [];
  return need.filter((k) => seed[k] === undefined || seed[k] === null);
}
function inputKeyMessage(oracle, missing) {
  return (
    'backup is missing ' +
    missing.join(', ') +
    ' (missing presented records): the oracle was captured on ' +
    ((oracle._input && oracle._input.capturedOn) || 'an unnamed backup') +
    '; run the gate on a backup that has these keys'
  );
}
function r6(v) {
  return Math.round(v * 1e6) / 1e6;
}

async function main() {
  const t0 = Date.now();
  // ---- syntax gate (2026-10-22): every tracked .js file must pass `node --check`. Runs FIRST: a file with a syntax error
  // kills its page before any browser step can report, so the later steps would only time out with no useful message. ----
  {
    const gitList = (cmd) => execSync(cmd, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split(/\r?\n/).filter(Boolean);
    const tracked = gitList('git ls-files "*.js"');
    const changed = FAST ? new Set(gitList('git diff --name-only origin/main -- "*.js"').concat(gitList('git ls-files --others --exclude-standard "*.js"'))) : null;
    const jsFiles = FAST ? tracked.filter((f) => changed.has(f)) : tracked;
    const bad = [];
    jsFiles.forEach((f) => {
      const r = spawnSync(process.execPath, ['--check', path.join(REPO_ROOT, f)], { encoding: 'utf8' });
      if (r.status !== 0) bad.push(f + ': ' + ((r.stderr || '').split(/\r?\n/).find((l) => /Error/.test(l)) || 'syntax error'));
    });
    if (bad.length) {
      console.log('FAIL syntax-check: ' + bad.length + ' of ' + jsFiles.length + ' tracked .js files fail node --check');
      bad.forEach((b) => console.log('  ' + b));
      process.exit(1);
    }
    add('syntax', 'node --check on every tracked .js file (' + jsFiles.length + ')', 'PASS', '');
  }
  const oraclePath = args.oracle && args.oracle !== true ? args.oracle : DEFAULT_ORACLE;
  if (!fs.existsSync(oraclePath)) throw new Error('oracle not found: ' + oraclePath + ' (lives outside the repo)');
  const oracle = JSON.parse(fs.readFileSync(oraclePath, 'utf8'));
  const dataSrc = args.data && args.data !== true ? args.data : pinnedBackup(oracle);
  if (!fs.existsSync(dataSrc)) throw new Error('backup not found: ' + dataSrc);

  // Temp-leak guard: the gate needs CH_TMP_ROOT (tools/tmp-root.js throws if it is not set). It makes ONE per-run
  // folder <CH_TMP_ROOT>/<RUN_TAG> and points CH_TMP_ROOT at it for every child test. After the tests, any entry left
  // in the run folder (except the gate's own work folder, which the gate deletes) = FAIL + delete. Profiles and files of
  // other processes live in other folders under the root and are never looked at.
  const RUN_TAG = 'ch-gate-' + process.pid + '-' + Date.now();
  process.env.CH_GATE_TAG = RUN_TAG;
  const TMP_BASE = require('../tools/tmp-root.js').tmpRoot();
  const RUN_DIR = path.join(TMP_BASE, RUN_TAG);
  fs.mkdirSync(RUN_DIR, { recursive: true });
  process.env.CH_TMP_ROOT = RUN_DIR;
  // CDN cache: ONE disk cache for all jobs (tools/gate-cdn-cache.js). Lives in the tmp root, outside the run folder, so it is kept between runs.
  const CDN_CACHE_DIR = path.join(TMP_BASE, 'cdn-cache');
  process.env.CH_CDN_CACHE = CDN_CACHE_DIR;
  {
    const pf = await require('../tools/gate-cdn-cache.js').prefetch([path.join(REPO_ROOT, 'energy-department.html'), path.join(REPO_ROOT, 'lib', 'lazy-libs.js')]);
    console.log('cdn cache: ' + pf.ready + ' files ready (' + pf.fetched + ' fetched)');
  }
  // Full output of failed jobs: outside RUN_DIR (the temp-leak guard deletes RUN_DIR content) and kept after the run.
  const FAILED_DIR = path.join(TMP_BASE, 'gate-failed', RUN_TAG);
  const TMP_DIRS = [RUN_DIR];
  const tmpBefore = TMP_DIRS.map((d) => new Set(fs.readdirSync(d)));
  const work = path.join(RUN_DIR, RUN_TAG + '-work');
  fs.mkdirSync(work, { recursive: true });
  const dataCopy = path.join(work, 'backup-copy.json');
  fs.copyFileSync(dataSrc, dataCopy);
  const seed = JSON.parse(fs.readFileSync(dataCopy, 'utf8'));
  let sha = 'unknown';
  try {
    sha = execSync('git rev-parse --short HEAD', { cwd: REPO_ROOT }).toString().trim();
  } catch (e) {}
  let dirty = '';
  try {
    dirty = execSync('git status --porcelain --untracked-files=no', { cwd: REPO_ROOT }).toString().trim()
      ? '+local-edits'
      : '';
  } catch (e) {}
  console.log('REGRESSION GATE  tree=' + REPO_ROOT + '  commit=' + sha + dirty);
  const missingKeys = missingInputKeys(oracle, seed);
  add(
    'input',
    'backup has the keys the oracle needs',
    missingKeys.length ? 'FAIL' : 'PASS',
    missingKeys.length ? inputKeyMessage(oracle, missingKeys) : ((oracle._input && oracle._input.requiresKeys) || []).join(', '),
  );
  console.log('backup copy of : ' + dataSrc);
  console.log('oracle         : ' + oraclePath + '  (' + oracle.values.length + ' protected values)');

  const srv = await startServer();
  const base = 'http://127.0.0.1:' + srv.address().port;
  const profile = path.join(work, 'profile');
  let ctx;
  let probe = {};
  try {
    ctx = await resolvePlaywright().chromium.launchPersistentContext(profile, { headless: true, viewport: { width: 1600, height: 1100 } });
    await require('../tools/gate-cdn-cache.js').cdnRoute(ctx); // the gate's own browser uses the same disk cache
    const page = await ctx.newPage();
    // Clock pin (2026-12-01): the protected numbers depend on today's date (for example the propane zero-fill window ends at the
    // previous month of new Date()). The oracle records the date its values were captured for (_input.asOf, YYYY-MM-DD); the page
    // runs with that date as 'today' (noon local, then it keeps ticking), so a new calendar month cannot fail the number check.
    const asOf = oracle._input && oracle._input.asOf;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(asOf || ''))) throw new Error('oracle has no _input.asOf (YYYY-MM-DD); the number check needs a pinned date');
    await page.addInitScript((day) => {
      const RealDate = Date;
      const offset = new RealDate(day + 'T12:00:00').getTime() - RealDate.now();
      class PinnedDate extends RealDate {
        constructor(...a) {
          if (a.length === 0) super(RealDate.now() + offset);
          else super(...a);
        }
        static now() {
          return RealDate.now() + offset;
        }
      }
      window.Date = PinnedDate;
    }, asOf);
    console.log('clock          : page date pinned to ' + asOf + ' (oracle _input.asOf)');
    // Never reach live Supabase/Netlify. (The app is already hard-wired to 'off' on non-netlify hosts.)
    await page.route(/\/\.netlify\/|supabase\.|netlify\.app|weatherdatadepot\./i, (r) => r.abort());
    let pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push('pageerror: ' + e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' && JS_FAILURE_RE.test(m.text()))
        pageErrors.push('console.error: ' + m.text().slice(0, 200));
    });
    const takeErrors = () => {
      const e = pageErrors;
      pageErrors = [];
      return e;
    };

    // ---- load + restore the backup copy (real restore engine, replace mode, fresh profile) ----
    await page.goto(base + '/energy-department.html');
    await page.waitForFunction(() => window.__siteUI, null, { timeout: 30000 });
    const nav = page.waitForNavigation({ waitUntil: 'load' });
    nav.catch(() => {});
    const seeded = await page.evaluate(
      (d) => window.__siteUI.restoreData(d, { mode: 'replace', confirm: true, safetyCopy: false }),
      seed,
    );
    await nav;
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      await page.waitForTimeout(300);
      ready = await page.evaluate(
        () => DB.isReady() && !DB.hasPendingWrites() && (DB.get('en_projects', []) || []).length > 0,
      );
    }
    if (!ready) throw new Error('DB did not settle after restore: ' + JSON.stringify(seeded));
    await page.waitForTimeout(1000);
    const loadErrs = takeErrors();
    add('pages', 'energy-department.html load + restore', loadErrs.length ? 'FAIL' : 'PASS', loadErrs.join(' ; '));

    // ---- 0. weather cache must survive the restore (savings use weather; an empty cache
    // silently moves every weather-normalized savings value) ----
    const wddKeys = Object.keys(seed).filter((k) => /^en_wdd_/.test(k) && seed[k] && Object.keys(seed[k]).length);
    const wddLoaded = await page.evaluate(
      (ks) => ks.filter((k) => { const v = DB.get(k, null); return v && Object.keys(v).length; }),
      wddKeys,
    );
    const wddMissing = wddKeys.filter((k) => wddLoaded.indexOf(k) < 0);
    console.log('weather cache  : ' + wddLoaded.length + '/' + wddKeys.length + ' en_wdd_* keys loaded after restore (' + wddKeys.join(', ') + ')');
    add(
      'pages',
      'weather cache present after restore',
      wddMissing.length ? 'FAIL' : 'PASS',
      wddMissing.length
        ? 'backup has weather but the app cache is empty for: ' + wddMissing.join(', ') + ' -- savings values are NOT weather-normalized'
        : wddLoaded.length + ' keys',
    );

    // ---- 1. protected numbers ----
    probe = await page.evaluate(probeInPage);
    Object.keys(probe)
      .filter((k) => k.startsWith('__error.'))
      .forEach((k) => add('numbers:' + k.slice(8), 'probe ran without exception', 'FAIL', probe[k]));
    const uncovered = compareNumbers(probe, oracle);

    if (args['capture-baseline']) {
      const stamp = new Date().toISOString().slice(0, 10);
      let n = 0;
      uncovered.forEach((k) => {
        oracle.values.push({
          key: k,
          expect: probe[k],
          tol: 0.01,
          tier: 'baseline-current',
          source:
            'captured from current code (commit ' +
            sha +
            dirty +
            ') on ' +
            path.basename(dataSrc) +
            ' -- NOT independently verified',
          date: stamp,
        });
        n++;
      });
      oracle._input = oracle._input || {};
      if (!oracle._input.backupFile) oracle._input.backupFile = path.basename(dataSrc); // the oracle always names its backup
      fs.writeFileSync(oraclePath, JSON.stringify(oracle, null, 1));
      console.log('CAPTURE: added ' + n + ' baseline-current entries to ' + oraclePath);
      await ctx.close();
      ctx = null;
      srv.close();
      fs.rmSync(work, { recursive: true, force: true });
      process.exit(0);
    }
    if (uncovered.length) {
      add(
        'numbers:uncovered',
        uncovered.length + ' probe values have no oracle entry',
        'INFO',
        'run --capture-baseline to protect them',
      );
    }

    // ---- 2a. sidebar views ----
    for (const v of SIDEBAR_VIEWS) {
      takeErrors();
      const r = await page.evaluate((a) => {
        const btn = document.querySelector(`.s-item[onclick*="'${a.id}'"]`);
        let thrown = '';
        try {
          sv(a.id, btn);
        } catch (e) {
          thrown = 'threw: ' + e.message;
        }
        const el = document.getElementById('view-' + a.id);
        return { active: !!(el && el.classList.contains('active')), thrown };
      }, v);
      await page.waitForTimeout(350);
      const has = await page.evaluate((s) => document.querySelectorAll(s).length, v.sel);
      const errs = takeErrors();
      if (r.thrown) errs.push(r.thrown);
      const ok = r.active && has > 0 && !errs.length;
      add(
        'pages',
        'view: ' + v.id,
        ok ? 'PASS' : 'FAIL',
        ok ? '' : `active=${r.active} controls(${v.sel})=${has} ${errs.join(' ; ')}`,
      );
    }

    // ---- 2b. every project tab on every project ----
    const projs = (await page.evaluate(() => DB.get('en_projects', []).map((p) => ({ id: p.id, name: p.name })))).slice(0, FAST ? 1 : undefined);
    for (const p of projs) {
      const openThrown = await page.evaluate((id) => {
        try {
          openDetail(isNaN(Number(id)) ? id : Number(id));
          return '';
        } catch (e) {
          return 'openDetail threw: ' + e.message;
        }
      }, p.id);
      if (openThrown) add('pages', p.name + ': open project', 'FAIL', openThrown);
      await page.waitForTimeout(500);
      const tabs = await page.evaluate(() =>
        [...document.querySelectorAll('#pdTabBar button[data-tab]')].map((b) => b.dataset.tab),
      );
      const expectTabs = Object.keys(PROJECT_TAB_SEL);
      const missingTabs = expectTabs.filter((t) => !tabs.includes(t));
      add(
        'pages',
        p.name + ': tab bar has all tabs',
        missingTabs.length ? 'FAIL' : 'PASS',
        missingTabs.length ? 'missing: ' + missingTabs.join(',') : tabs.length + ' tabs',
      );
      for (const t of tabs) {
        takeErrors();
        const act = await page.evaluate((tab) => {
          const b = document.querySelector(`#pdTabBar button[data-tab="${tab}"]`);
          let thrown = '';
          try {
            sPTab(tab, b);
          } catch (e) {
            thrown = 'threw: ' + e.message;
          }
          const el = document.getElementById('ptab-' + tab);
          return { active: !!(el && el.classList.contains('active')), thrown };
        }, t);
        await page.waitForTimeout(350);
        const sel = PROJECT_TAB_SEL[t] || '*';
        const info = await page.evaluate(
          (a) => {
            const el = document.getElementById('ptab-' + a.t);
            return { has: el ? el.querySelectorAll(a.sel).length : 0, len: el ? el.innerText.length : 0 };
          },
          { t, sel },
        );
        const errs = takeErrors();
        if (act.thrown) errs.push(act.thrown);
        const ok = act.active && info.has > 0 && info.len > 20 && !errs.length;
        add(
          'pages',
          p.name + ': tab ' + t,
          ok ? 'PASS' : 'FAIL',
          ok ? '' : `active=${act.active} controls(${sel})=${info.has} textLen=${info.len} ${errs.join(' ; ')}`,
        );
      }
      for (const sub of Object.keys(PROJECT_SUB_SEL)) {
        takeErrors();
        const act = await page.evaluate((sub) => {
          let thrown = '';
          let paneId = '';
          try {
            const r = projTabResolve(sub);
            sPTab(r.tab, null, sub);
            paneId = projSubPaneId(r.tab, sub);
          } catch (e) {
            thrown = 'threw: ' + e.message;
          }
          const el = document.getElementById(paneId);
          return { paneId, on: !!(el && el.classList.contains('on')), thrown };
        }, sub);
        await page.waitForTimeout(350);
        const info = await page.evaluate(
          (a) => {
            const el = document.getElementById(a.paneId);
            return { has: el ? el.querySelectorAll(a.sel).length : 0, len: el ? el.innerText.length : 0 };
          },
          { paneId: act.paneId, sel: PROJECT_SUB_SEL[sub] },
        );
        const errs = takeErrors();
        if (act.thrown) errs.push(act.thrown);
        const ok = act.on && info.has > 0 && info.len > 20 && !errs.length;
        add(
          'pages',
          p.name + ': section ' + sub,
          ok ? 'PASS' : 'FAIL',
          ok ? '' : `on=${act.on} controls(${PROJECT_SUB_SEL[sub]})=${info.has} textLen=${info.len} ${errs.join(' ; ')}`,
        );
      }
    }

    // ---- 2c. the other HTML pages ----
    for (const o of OTHER_PAGES) {
      const pg = await ctx.newPage();
      const errs = [];
      pg.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
      pg.on('console', (m) => {
        if (m.type() === 'error' && JS_FAILURE_RE.test(m.text())) errs.push('console.error: ' + m.text().slice(0, 200));
      });
      await pg.route(/\/\.netlify\/|supabase\.|netlify\.app|weatherdatadepot\./i, (r) => r.abort());
      let has = 0;
      try {
        await pg.goto(base + o.url);
        await pg.waitForTimeout(1200);
        has = await pg.evaluate((s) => document.querySelectorAll(s).length, o.sel);
      } catch (e) {
        errs.push('goto: ' + e.message);
      }
      add(
        'pages',
        o.name,
        has > 0 && !errs.length ? 'PASS' : 'FAIL',
        has > 0 && !errs.length ? '' : `controls(${o.sel})=${has} ${errs.join(' ; ')}`,
      );
      await pg.close();
    }
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    srv.close();
    try {
      fs.rmSync(work, { recursive: true, force: true });
    } catch (e) {}
  }

  // ---- static gates: tools/gate-*.js listed here run on every gate run (exit 0 = PASS); they run in the job pool below ----
  const staticGates = ['tools/gate-single-number-parser.js', 'tools/gate-no-baselineinclude-token.js', 'tools/gate-project-scope-unchanged.js', 'tools/gate-single-day-count.js', 'tools/gate-utility-data-single-accessor.js', 'tools/gate-single-baseload-source.js', 'tools/gate-single-bill-flag-count.js', 'tools/gate-read-chain-correction.js', 'tools/gate-bill-change-history.js', 'tools/gate-single-change-rule.js', 'tools/gate-auto-repair.js', 'tools/gate-bill-display-and-hover.js', 'tools/gate-dup-compare.js', 'tools/gate-printed-read-mismatch.js', 'tools/gate-flag-badge-onclick-escape.js', 'tools/gate-single-physics.js', 'tools/gate-single-fan-model.js', 'tools/gate-single-month-rule.js', 'tools/gate-ecm-templates-no-dollars.js', 'tools/gate-single-payback.js', 'tools/gate-bill-ground-truth.js', 'tools/gate-correction-formulas.js', 'tools/gate-contract-rates-frozen.js', 'tools/gate-schema-grants.js', 'computations/bill-save-fields.gate.js', 'computations/gas-rate-save-paths.gate.js', 'computations/rates.cascade.gate.js', 'tools/gate-bill-flag-behavior.js', 'tools/gate-rate-write-guard.js', 'tools/gate-single-rate-source.js', 'computations/bill-sum-check.gate.js', 'computations/utility-e-sum-fixes.gate.js', 'tools/gate-no-silent-skip.js'].filter((g) => !(FAST && SLOW_GATES.includes(g)));

  // ---- 3. existing report reconciliation harness (own browser; runs after ours is closed, in the job pool below) ----
  const reconcile = !(args['skip-reconcile'] || FAST);
  if (!reconcile) add('reconciliation', 'verify-report-reconciliation.js', 'INFO', 'skipped (' + (FAST ? '--fast' : '--skip-reconcile') + ')');

  // ---- standalone feature tests: every tools/test-*.js and repo-root test-*.js, one child process each ----
  // Excluded = fails or hangs on main today (stale tests) or needs the internet. Each is listed with its reason
  // and shown as INFO so it is never invisible. Remove an entry when the test is fixed.
  const TEST_EXCLUDE = {};
  const testFiles = [];
  ['tools', '.'].forEach((d) => {
    fs.readdirSync(path.join(REPO_ROOT, d))
      .filter((f) => /^test-.*\.(js|mjs)$/.test(f))
      .forEach((f) => testFiles.push(d === '.' ? f : d + '/' + f));
  });
  testFiles.sort();
  if (FAST) add('feature-tests', testFiles.length + ' feature tests', 'INFO', 'skipped (--fast); the full gate runs them');
  const toRun = FAST ? [] : testFiles.filter((f) => {
    if (TEST_EXCLUDE[f]) add('feature-tests', f, 'INFO', 'EXCLUDED: ' + TEST_EXCLUDE[f]);
    return !TEST_EXCLUDE[f];
  });
  // ---- job pool: static gates, reconciliation and feature tests, N child processes at a time (--jobs), known slow jobs first ----
  // Feature tests stop after 240 s; gates and the reconciliation after 600 s.
  const SLOW_FIRST = ['tools/gate-read-chain-correction.js', 'tools/test-physics-single-source.js', 'tools/test-matrix-sync-put-bodies.js', 'tools/test-no-grey-text.js', 'tools/test-fan-savings.js', 'tools/test-report-download-buttons.js', 'tools/test-pdf-view-after-reload.js', 'tools/test-bill-corrections-review.js', 'scripts/verify-report-reconciliation.js', 'tools/test-ocr-review-bar.js', 'test-estimate-workbook-export.js', 'test-auto-sync-remote-refresh.js', 'tools/test-report-header-overflow.js', 'test-equipment-matrix-render-performance.js', 'test-sync-golive-blockers.js', 'tools/gate-single-bill-flag-count.js', 'tools/gate-bill-flag-behavior.js']; // measured 2026-11-12, slowest first
  const jobs = staticGates
    .map((f) => ({ group: 'static-gates', f, ms: 600000 }))
    // The reconciliation job reads the gate seed (dataSrc), never the data file named in its own config (2026-12-05: that was a Downloads file).
    .concat(reconcile ? [{ group: 'reconciliation', f: 'scripts/verify-report-reconciliation.js', ms: 600000, args: ['--data', dataSrc] }] : [])
    .concat(toRun.map((f) => ({ group: 'feature-tests', f, ms: 240000 })));
  const rank = (j) => (SLOW_FIRST.includes(j.f) ? SLOW_FIRST.indexOf(j.f) : SLOW_FIRST.length);
  jobs.sort((a, b) => rank(a) - rank(b));
  if (liveGroup) liveLine(liveGroup);
  liveGroup = null;
  const jobTimes = [];
  // Pool size: --jobs N, else DEFAULT_JOBS capped by CPU count and free memory (about 1.5 GB per job).
  const DEFAULT_JOBS = 6;
  const poolCap = Math.max(1, Math.min(os.cpus().length - 2, Math.floor(os.freemem() / 1.5e9)));
  const poolSize = args.jobs && args.jobs !== true && parseInt(args.jobs, 10) > 0 ? parseInt(args.jobs, 10) : Math.min(DEFAULT_JOBS, poolCap);
  console.log('job pool: ' + poolSize + ' child processes at a time');
  const runJob = (j) =>
    new Promise((resolve) => {
      const cp = require('child_process').spawn(process.execPath, ['--require', path.join(REPO_ROOT, 'tools', 'gate-cdn-cache.js'), j.f].concat(j.args || []), {
        cwd: REPO_ROOT,
        // CH_GATE_DATA = the gate seed: every test that needs a real data file reads it from here, never from Downloads.
        env: Object.assign({}, process.env, { NODE_PATH: PW_MODULES, CH_CDN_CACHE: CDN_CACHE_DIR, CH_GATE_DATA: dataSrc }),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      cp.stdout.on('data', (c) => (out += c));
      cp.stderr.on('data', (c) => (out += c));
      const jt0 = Date.now();
      const timer = setTimeout(() => cp.kill(), j.ms);
      cp.on('close', (code) => {
        clearTimeout(timer);
        jobTimes.push({ job: j.f, group: j.group, secs: Math.round((Date.now() - jt0) / 100) / 10 });
        const lines = out.trim().split(/\r?\n/);
        // A test prints 'FAIL: <check>' lines, or 'FAILURES:' then one '  - <check>' line per failed check; keep those lines only.
        // PASS lines never match (a PASS text can contain the word error). The full output of a failed job goes to a file (2026-12-09, backlog e14dbf08).
        const bad = lines.filter((l) => /^\s*(FAIL|FATAL|VIOLATION)/.test(l) || /^\s+- /.test(l)).slice(0, 8);
        const tail = (bad.length ? bad : lines.slice(-3)).join(' | ').slice(0, 300);
        let logNote = '';
        if (code !== 0) {
          try {
            fs.mkdirSync(FAILED_DIR, { recursive: true });
            const logPath = path.join(FAILED_DIR, j.f.replace(/[\/]/g, '__') + '.log');
            fs.writeFileSync(logPath, out);
            logNote = ' :: full output: ' + logPath;
          } catch (e) { logNote = ' :: full output not saved: ' + e.message; }
        }
        add(j.group, j.f, code === 0 ? 'PASS' : 'FAIL', code === 0 ? '' : 'exit ' + code + ' :: ' + tail + logNote);
        resolve();
      });
    });
  // Wall-clock timing tests run alone after the pool: under pool CPU load they miss their ms budget
  // (2026-12-04: render-performance failed in 2 of 3 gates, passed alone every time).
  const RUN_ALONE = ['test-equipment-matrix-render-performance.js', 'tools/test-section-open-no-write-real.js']; // S0 real-data part: 104 s alone, 147 s in the 6-job pool (2026-12-07)
  const aloneJobs = jobs.filter((j) => RUN_ALONE.includes(j.f));
  const pooledJobs = jobs.filter((j) => !RUN_ALONE.includes(j.f));
  await Promise.all(Array.from({ length: poolSize }, async () => { while (pooledJobs.length) await runJob(pooledJobs.shift()); }));
  for (const j of aloneJobs) await runJob(j);
  POOL_GROUPS.forEach((g) => live[g] && liveLine(g));

  // ---- temp-leak guard: the run (gate + every test) must leave nothing in its own run folder under CH_TMP_ROOT ----
  let leaked = 0;
  TMP_DIRS.forEach((d, i) => {
    fs.readdirSync(d)
      .filter((e) => !tmpBefore[i].has(e))
      .forEach((e) => {
        leaked++;
        add('temp-leak', RUN_TAG + '/' + e, 'FAIL', 'left behind by this run; deleted by the gate');
        require('../tools/tmp-root.js').rmTmp(path.join(d, e), { afterBrowser: true }); // the one delete-retry rule (tools/tmp-root.js)
      });
  });
  if (!leaked) add('temp-leak', 'nothing left in the run folder ' + RUN_TAG, 'PASS', '');
  try {
    fs.rmdirSync(RUN_DIR);
  } catch (e) {}

  // ---- repo leak ratchet (Matt, 2026-10-08): the repo must not tell a reader who the clients are, what data
  // sources it reads, or internal infrastructure. The patterns live OUTSIDE the repo (private file, one ERE per line,
  // label = P01.. by order). scripts/leak-ratchet.json holds only the counts per label. A count may go DOWN; UP = FAIL.
  // Counts = matching lines in tracked file contents (git grep -IciE) + tracked file names. Update the ratchet with
  // --update-leak-ratchet after a scrub lowers the counts. ----
  {
    const patFile = process.env.CH_LEAK_PATTERNS || CTX_DIR + '/reference/private/2026-10-08-repo-leak-patterns.txt';
    const ratchetFile = path.join(REPO_ROOT, 'scripts', 'leak-ratchet.json');
    if (!fs.existsSync(patFile)) {
      add('leak-guard', 'repo leak ratchet', 'INFO', 'SKIPPED: private pattern file not found');
    } else {
      const pats = fs
        .readFileSync(patFile, 'utf8')
        .split(/\r?\n/)
        .filter((l) => l.trim() && !l.startsWith('#'));
      const names = execSync('git ls-files', { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
        .split(/\r?\n/)
        .filter(Boolean);
      const counts = {};
      pats.forEach((p, i) => {
        const label = 'P' + String(i + 1).padStart(2, '0');
        const g = spawnSync('git', ['grep', '-IciE', '-e', p], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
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
      if (args['update-leak-ratchet']) {
        fs.writeFileSync(ratchetFile, JSON.stringify(counts, null, 2) + '\n');
        add('leak-guard', 'repo leak ratchet', 'INFO', 'ratchet file rewritten with current counts');
      } else if (!fs.existsSync(ratchetFile)) {
        add('leak-guard', 'repo leak ratchet', 'INFO', 'no scripts/leak-ratchet.json; run with --update-leak-ratchet');
      } else {
        const ratchet = JSON.parse(fs.readFileSync(ratchetFile, 'utf8'));
        const up = Object.keys(counts).filter((k) => counts[k] > (ratchet[k] === undefined ? 0 : ratchet[k]));
        const down = Object.keys(counts).filter((k) => counts[k] < (ratchet[k] === undefined ? 0 : ratchet[k]));
        add(
          'leak-guard',
          'repo leak ratchet (' + Object.keys(counts).length + ' patterns)',
          up.length ? 'FAIL' : 'PASS',
          up.length
            ? 'count went UP for ' + up.map((k) => k + ' ' + ratchet[k] + '->' + counts[k]).join(', ')
            : down.length
              ? 'lower than ratchet for ' + down.join(', ') + ' (run --update-leak-ratchet)'
              : '',
        );
      }
    }
  }

  // ---- real-id gate: no real account or meter id in any tracked file. List path from env CH_REAL_IDS_FILE
  // (private, never committed); unset or missing = SKIP. Output has file names and counts only. ----
  {
    const r = require('./gate-real-ids.js').checkRealIds();
    add('leak-guard', 'no real account/meter ids in tracked files', r.status === 'SKIP' ? 'INFO' : r.status, r.detail);
  }

  // ---- report ----
  const groups = {};
  results.forEach((r) => {
    const g = r.group.startsWith('numbers:') ? 'numbers' : r.group;
    groups[g] = groups[g] || { PASS: 0, FAIL: 0, XFAIL: 0, FIXED: 0, INFO: 0 };
    groups[g][r.status]++;
  });
  if (liveGroup) liveLine(liveGroup);
  console.log('\n---- per-check results (non-PASS shown; PASS lines collapsed) ----');
  results.forEach((r) => {
    if (r.status !== 'PASS') console.log(`[${r.status}] ${r.group} :: ${r.name}${r.detail ? '  -- ' + r.detail : ''}`);
  });
  console.log('\n---- per-client number checks ----');
  const perClient = {};
  results
    .filter((r) => r.group.startsWith('numbers:'))
    .forEach((r) => {
      const c = r.group.slice(8);
      perClient[c] = perClient[c] || { PASS: 0, FAIL: 0, XFAIL: 0, FIXED: 0, INFO: 0 };
      perClient[c][r.status]++;
    });
  Object.keys(perClient).forEach((c) => {
    const x = perClient[c];
    console.log(`  ${c}: PASS ${x.PASS}  FAIL ${x.FAIL}  XFAIL ${x.XFAIL}  FIXED ${x.FIXED}`);
  });
  console.log('\n---- totals ----');
  Object.keys(groups).forEach((g) => {
    const x = groups[g];
    console.log(`  ${g}: PASS ${x.PASS}  FAIL ${x.FAIL}  XFAIL ${x.XFAIL}  FIXED ${x.FIXED}  INFO ${x.INFO}`);
  });
  if (diffs.length) {
    console.log('\n---- CHANGED VALUES (oracle -> app) ----');
    diffs.slice(0, 40).forEach((d) => console.log('  ' + d));
    if (diffs.length > 40) console.log('  ... ' + (diffs.length - 40) + ' more');
  }
  if (jobTimes.length) {
    console.log('\n---- 15 slowest pool jobs (pool ' + poolSize + ') ----');
    jobTimes.slice().sort((a, b) => b.secs - a.secs).slice(0, 15).forEach((t) => console.log('  ' + String(t.secs).padStart(7) + ' s  ' + t.job));
  }
  const nFail = results.filter((r) => r.status === 'FAIL').length;
  const nX = results.filter((r) => r.status === 'XFAIL').length;
  const secs = Math.round((Date.now() - t0) / 1000);
  console.log(
    `\nREGRESSION GATE${FAST ? ' (FAST)' : ''} ${nFail ? 'FAIL' : 'PASS'}: ${results.filter((r) => r.status === 'PASS').length} pass, ${nFail} fail, ${nX} known-defect (XFAIL)  in ${secs}s`,
  );
  if (args.json && args.json !== true) fs.writeFileSync(args.json, JSON.stringify({ results, probe, diffs, jobTimes }, null, 1));
  process.exit(nFail ? 1 : 0);
}

module.exports = { probeInPage, compareNumbers, missingInputKeys, inputKeyMessage, results };

if (require.main === module) {
  main().catch((e) => {
    console.error('REGRESSION GATE FAIL: harness crash:', (e && e.stack) || e);
    process.exit(1);
  });
}
