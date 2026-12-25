// tools/test-section-utility-baseline.js: SECTION TEST S1 (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S1).
// Section: Utility Data > meter workspace > Baseline and Normalized tabs, and the Building Performance and Savings Projection panels'
// settings. These are the methods of Matt; the test checks them as they are and never changes them.
// Pass criteria (Foundation rules 1 to 3, registry U4, U4b, S1, S2):
//   P1  baseline.contractFrozen is byte-equal after every action that is not "Update baseline" (confirmed);
//   P2  "Update baseline" appends a version, never edits version 1 (computations/savings.js updateContractBaseline); Cancel changes nothing;
//   P3  the baseline kWh / therms / gallons / kW on screen equal the frozen record and buildMoMap (computations/normalization.js),
//       and the stored baseline-year bills (the independent source: the seed);
//   P4  savings numbers on screen equal getMeterSavings / getBuildingSavingsByYM (computations/savings.js) to the cent.
// Actions covered (app/utility-data.js, driven by real clicks and typing in headless Chromium, never the deployed site):
//   Baseline tab: saveBaseline, saveBaselineToAllMeters, saveBaselineToAllProjectMeters, updateBaselineRange, blSelectAll,
//   udUpdateBaselines (confirm text, Cancel, Confirm), udToggleBaselineHistory, chart/metric/overlay toggles;
//   Normalized tab: load, numbers, regression panel (toggleRegressionPanel), metric/chart toggles;
//   Building Performance: bpChanged (input, select, view and mode buttons), bpApplyToAllBuildings; Savings Projection: bspChanged, bspSetView.
// The six checks of 12.1: LOAD (S.open: no error, no data write), NUMBERS, NO-EDIT SAVE (second click leaves the data equal), ONE EDIT (exact JSON
// paths; every other key byte-equal), RELOAD (new page load shows it), OUTPUTS (this section has no download: none to check).
// Where no UI exists the page is set up with a function call (said at that line): the test bill change that makes "Update baseline" appear,
// and the sign-in state (ch_user, the demo user shape) that shows the app shell so the buttons are clickable.
// Real-data mode (read-only, counts only, no names): node tools/test-section-utility-baseline.js <backup.json>   or env CH_GATE_DATA.
//   Checks 1 (LOAD), 2 (NUMBERS vs owners), 3 (NO-EDIT: Save with no edit, frozen record byte-equal) in a throwaway local profile.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-utility-baseline.js [backup.json]
// APP_ROOT=<tree> runs the test against another copy of the app.
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./section-test-lib.js');
const seed = require('./section-seed.js');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
const SYNTH_ONLY = process.env.CH_S1_NO_REAL === '1';
const T0 = Date.now();
let passed = 0;
let failed = 0;
const check = (cond, msg) => {
  if (cond) passed++;
  else failed++;
  console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
};
const near = (a, b, t) => Math.abs(a - b) <= (t === undefined ? 0.005 : t);
const PID = seed.IDS.A;
const U_KEY = 'en_utility_' + seed.CUST.A;
const M = seed.METER;
const ALL_METERS = [M.elec, M.gas, M.propane, M.water, M.elecB, M.gasB];
const BLDG_OF = { [M.elec]: seed.BLDG.A1, [M.gas]: seed.BLDG.A1, [M.propane]: seed.BLDG.A1, [M.water]: seed.BLDG.A1, [M.elecB]: seed.BLDG.A2, [M.gasB]: seed.BLDG.A2 };
const sel = {
  utilView: '.s-item[onclick*="\'utility\'"]',
  proj: (id) => '[onclick="udSelectProj(' + id + ')"]',
  bldg: (id) => '[onclick="udSelectBldg(\'' + id + '\')"]',
  meter: (id) => '#udDetailWrap [onclick^="udSelectMeter(\'' + id + '\'"]',
  tab: (t) => '#udDetailWrap [onclick^="maSetTab(\'' + t + '\'"]',
  fn: (call) => '#udDetailWrap [onclick="' + call + '"]',
  cb: (ym) => '#blPeriodList input[type=checkbox][value="' + ym + '"]',
};
// Sign-in state of the demo user shape (test-baseline-calculation-view.js, test-dashboard-performance-table.js): shows the app shell. ch_* keys are UI state.
const DEMO_USER = () => {
  const u = JSON.stringify({ name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false });
  localStorage.setItem('ch_user', u);
  sessionStorage.setItem('ch_user', u);
};

// ------------------------------------------------------------------ helpers (node side)
const frozenOf = (dump, key) => {
  const o = {};
  ((dump[key || U_KEY] || { buildings: [] }).buildings || []).forEach((b) => (b.meters || []).forEach((m) => (o[m.id] = JSON.stringify((m.baseline || {}).contractFrozen === undefined ? null : m.baseline.contractFrozen))));
  return o;
};
const meterOf = (dump, mid, key) => {
  let found = null;
  ((dump[key || U_KEY] || { buildings: [] }).buildings || []).forEach((b) => (b.meters || []).forEach((m) => { if (m.id === mid) found = m; }));
  return found;
};
const frozenDiff = (a, b) => Object.keys(a).filter((k) => a[k] !== b[k]);
// the meter id of a changed JSON path 'buildings[0].meters[2].baseline.reg...'
const meterIdOfPath = (dump, p) => {
  const m = /^buildings\[(\d+)\]\.meters\[(\d+)\]\./.exec(p);
  if (!m) return null;
  const meter = ((dump[U_KEY] || {}).buildings[+m[1]] || { meters: [] }).meters[+m[2]];
  return meter ? meter.id : null;
};
const cleanDiffs = (diffs) => diffs.map((d) => d.key.replace(/_\d{6,}.*$/, '_<id>') + ': ' + d.paths.slice(0, 3).join('; ')).join(' | ');
const keysOf = (diffs) => diffs.map((d) => d.key);
const inBaselineOnly = (diffs, allowedFieldRe) => {
  const u = diffs.find((d) => d.key === U_KEY);
  return !!u && u.paths.length > 0 && u.paths.every((p) => allowedFieldRe.test(p));
};

// Raw baseline-year values per meter and calendar month from the seed bills (the independent source for P3).
function rawBaseline(backup) {
  const out = {};
  backup[U_KEY].buildings.forEach((b) => b.meters.forEach((m) => {
    const byMo = {};
    m.bills.filter((x) => seed.BASELINE_MONTHS.includes(x.start.slice(0, 7))).forEach((x) => {
      const mo = parseInt(x.start.slice(5, 7)) - 1;
      byMo[mo] = { kwh: x.kwh, kw: x.demandKW !== undefined ? Number(x.demandKW) : null, therms: x.therms, gallons: x.gallonsDelivered, waterUsage: x.waterUsage };
    });
    out[m.id] = byMo;
  }));
  return out;
}

// ------------------------------------------------------------------ page functions (evaluated in the page)
// Everything the owners say for one meter right now.
function ownerSnapshotInPage(args) {
  const b = getUDBldg(args.pid, args.bid);
  const m = b.meters.find((x) => x.id === args.mid);
  const bills = (m.bills || []).slice().sort((x, y) => String(x.start).localeCompare(String(y.start)));
  const incl = m.inclusive !== false;
  const wx = getWeatherForBuilding(args.pid, args.bid).byYm;
  const rows = getNormRows(m, bills, incl, wx, args.pid);
  const blRows = rows.filter((r) => (m.baseline.months || []).includes(r.ym));
  const map = buildMoMap(m, blRows, bills, incl); // the frozen read for a contracted meter
  const live = buildMoMap(m, blRows, bills, incl, true); // from the bills now
  const basis = getProjectCostBasis(args.pid);
  const fz = getContractFrozenBaseline(m);
  const mo = [];
  for (let i = 0; i < 12; i++) mo.push(meterBaselineMonth(m, map, i, basis));
  return {
    commodity: m.commodity,
    months: (m.baseline.months || []).slice(),
    hasFrozen: !!fz,
    frozenVersions: fz && fz.history ? fz.history.length : 0,
    map: JSON.parse(JSON.stringify(map)),
    live: JSON.parse(JSON.stringify(live)),
    mo: JSON.parse(JSON.stringify(mo)),
    kwFit: fz && fz.kw ? fz.kw.actualByCalMo : null,
    normRows: rows.map((r) => ({ ym: r.ym, regrBaseline: r.regrBaseline, usage: r.usage })),
    reg: m._reg ? JSON.parse(JSON.stringify(m._reg)) : null,
    avgUse: blRows.length ? blRows.reduce((s, r) => s + r.usage, 0) / blRows.length : null,
    unit: getMeterDisplayUnit(m),
  };
}
// Expected text of the Baseline history table, rebuilt from the owners, one array of cells per visible row.
function expectedHistoryInPage(args) {
  const b = getUDBldg(args.pid, args.bid);
  const m = b.meters.find((x) => x.id === args.mid);
  const bills = (m.bills || []).slice().sort((x, y) => String(x.start).localeCompare(String(y.start)));
  const incl = m.inclusive !== false;
  const wx = getWeatherForBuilding(args.pid, args.bid).byYm;
  const blRows = getNormRows(m, bills, incl, wx, args.pid).filter((r) => (m.baseline.months || []).includes(r.ym));
  const fz = getContractFrozenBaseline(m);
  const basis = getProjectCostBasis(args.pid);
  const map = buildMoMap(m, blRows, bills, incl);
  const isElec = m.commodity === 'Electric';
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const rows = [];
  for (let mo = 0; mo < 12; mo++) {
    // the newest version is read through buildMoMap (the owner), the earlier ones from their stored records
    const cells = fz.history.map((v, i) => (i === fz.history.length - 1 ? meterBaselineMonth(m, map, mo, basis) : contractBaselineMonthValues(v, mo, basis)));
    if (cells.every((c) => !c || (c.use == null && c.kw == null && c.cost == null))) continue;
    const row = [MON[mo]];
    cells.forEach((c) => {
      row.push(_udBlFmt(c.use));
      if (isElec) row.push(_udBlFmt(c.kw, 1));
      row.push('$' + _udBlFmt(c.cost));
    });
    rows.push(row);
  }
  return rows;
}
const historyOnScreenInPage = () => [...document.querySelectorAll('#blHistoryPanel tbody tr')].map((r) => [...r.children].map((c) => c.textContent.trim()));
// Savings per meter, and per building (the owners). The page's savings caches are dropped first so the owner computes fresh.
function savingsInPage(pid) {
  const out = { meters: {}, bldg: {} };
  getUDBldgs(pid).forEach((b) => {
    b.meters.forEach((m) => {
      const bills = (m.bills || []).slice().sort((x, y) => String(x.start).localeCompare(String(y.start)));
      const r = getMeterSavings(m, bills, m.inclusive !== false, pid, b.id);
      out.meters[m.id] = { byYM: r.byYM, byCalMo: r.byCalMo };
    });
    out.bldg[b.id] = getBuildingSavingsByYM(b, pid);
  });
  return out;
}
const cents = (v) => Math.round(v * 100);
const sameSavings = (a, b) => {
  const bad = [];
  Object.keys(a.meters).forEach((mid) => ['byYM', 'byCalMo'].forEach((f) => new Set(Object.keys(a.meters[mid][f]).concat(Object.keys(b.meters[mid][f]))).forEach((k) => { if (cents(a.meters[mid][f][k] || 0) !== cents(b.meters[mid][f][k] || 0)) bad.push(mid + '.' + f + '.' + k); })));
  return bad;
};

// ------------------------------------------------------------------ the synthetic run
async function enterApp(S, backup) {
  await S.restore(backup);
  await S.page.evaluate(DEMO_USER);
  await S.reload();
  const shown = await S.page.evaluate(() => document.getElementById('app').classList.contains('visible'));
  if (!shown) throw new Error('the app shell is not visible after the demo sign-in state');
  await S.page.click(sel.utilView);
  await S.page.waitForTimeout(300);
  await S.page.click(sel.proj(PID));
}
async function gotoMeter(S, mid, tab) {
  const P = S.page;
  await P.click(sel.bldg(BLDG_OF[mid]));
  await P.click(sel.meter(mid));
  await P.click(sel.tab(tab));
  await P.waitForTimeout(250);
}
async function openPeriodPanel(S) {
  const open = await S.page.evaluate(() => document.getElementById('blPeriodPanel') && document.getElementById('blPeriodPanel').style.display !== 'none');
  if (!open) await S.page.click('#blPeriodToggleBtn');
}

async function syntheticRun(srv) {
  console.log('[S1] synthetic data (tools/section-seed.js)');
  const S = await lib.openApp('s1-synth', REPO, srv.base);
  const P = S.page;
  try {
    const plain = seed.buildBackup();
    const raw = rawBaseline(plain);
    await enterApp(S, plain);
    const derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    const act = async (label, fn, opts) => {
      await S.takeWrites();
      const before = await S.dump();
      await fn();
      await P.waitForTimeout((opts && opts.wait) || 450);
      const w = await S.takeWrites();
      const after = await S.dump();
      const diffs = lib.diffDumps(before, after, derivedRe);
      return { label, before, after, w, diffs, frozenBefore: frozenOf(before), frozenAfter: frozenOf(after) };
    };
    const noFrozenChange = (r, what) => check(frozenDiff(r.frozenBefore, r.frozenAfter).length === 0, 'P1 ' + what + ': baseline.contractFrozen of all ' + Object.keys(r.frozenAfter).length + ' meters is byte-equal (changed: ' + frozenDiff(r.frozenBefore, r.frozenAfter).join(',') + ')');
    const dump0 = await S.dump();
    const F0 = frozenOf(dump0);
    check(Object.keys(F0).length === 6 && Object.values(F0).every((s) => s !== 'null'), 'setup: the first page load froze all 6 meters of the contracted project (' + Object.keys(F0).length + ')');

    // ================================================== 1. LOAD + NUMBERS: Baseline and Normalized tabs, every meter
    console.log('[S1] 1 LOAD and NUMBERS: Baseline and Normalized tabs of all 6 meters');
    const fromLoad = S.results.length;
    for (const mid of ALL_METERS) {
      await P.click(sel.bldg(BLDG_OF[mid]));
      await S.open('select meter ' + mid, (s) => document.querySelector(s).click(), sel.meter(mid));
      await S.open('Baseline tab ' + mid, (s) => document.querySelector(s).click(), sel.tab('baseline'));
      await S.open('Normalized tab ' + mid, (s) => document.querySelector(s).click(), sel.tab('norm'));
    }
    const badLoads = S.results.slice(fromLoad).filter((r) => !r.ok);
    badLoads.slice(0, 10).forEach((r) => console.log('  FAIL: ' + lib.describe(r)));
    check(badLoads.length === 0, 'LOAD: ' + (S.results.length - fromLoad) + ' opens (meter, Baseline tab, Normalized tab x 6 meters): no error, no data write, no visible error text');

    // P3 for every meter: frozen record = buildMoMap = the stored baseline-year bills; the History table on screen = the owners
    for (const mid of ALL_METERS) {
      const bid = BLDG_OF[mid];
      await gotoMeter(S, mid, 'baseline');
      const snap = await P.evaluate(ownerSnapshotInPage, { pid: PID, bid, mid });
      const rb = raw[mid];
      const fz = snap.map; // buildMoMap (frozen read)
      let rawOk = true;
      const why = [];
      for (let mo = 0; mo < 12; mo++) {
        const x = rb[mo];
        if (snap.commodity === 'Electric') {
          const e = (fz.elecByMo || {})[mo];
          if (!e || !near(e.kwh, x.kwh, 0.01) || !near(e.demandKW, x.kw, 0.01)) { rawOk = false; why.push('elec mo' + mo + ' ' + (e && e.kwh) + '/' + x.kwh + ' kw ' + (e && e.demandKW) + '/' + x.kw); }
        } else if (snap.commodity === 'Gas') {
          const g = (fz.gasByMo || {})[mo];
          if (!g || !near(g.therms, x.therms, 0.01)) { rawOk = false; why.push('gas mo' + mo + ' ' + (g && g.therms) + '/' + x.therms); }
        } else if (snap.commodity === 'Water') {
          // the water month map holds the bill's water usage as stored (waterUsage; the field is named kgal)
          const w = (fz.waterByMo || {})[mo];
          if (!w || !near(w.kgal, x.waterUsage, 0.01)) { rawOk = false; why.push('water mo' + mo + ' ' + (w && w.kgal) + '/' + x.waterUsage); }
        }
      }
      // Propane gallons are the delivery spread over the days between deliveries (normalization.js allocation), so they are not a plain per-bill value: propane is compared with buildMoMap only (next check).
      check(snap.hasFrozen && rawOk, 'P3 ' + mid + ' (' + snap.commodity + '): the baseline use per month from buildMoMap equals the stored baseline-year bills (kWh and kW / therms / gallons / kgal), 12 months' + (why.length ? ' DIFF ' + why.slice(0, 2).join('; ') : ''));
      // buildMoMap now = the live build from the bills (the bills are unchanged): the frozen map equals what the bills give today
      const liveSame = JSON.stringify(snap.map) === JSON.stringify(snap.live) || (() => {
        const ks = ['elecByMo', 'gasByMo', 'propaneByMo', 'waterByMo'];
        return ks.every((k) => Object.keys(snap.map[k] || {}).every((mo) => ['kwh', 'demandKW', 'therms', 'gallons', 'kgal'].every((f) => (snap.map[k][mo] || {})[f] === undefined || near(snap.map[k][mo][f], (snap.live[k][mo] || {})[f], 0.01))));
      })();
      check(liveSame, 'P3 ' + mid + ': frozen use (kWh, kW, therms, gallons, kgal) equals buildMoMap built from the bills now (bills unchanged)');
      // the History table on screen
      await P.click(sel.fn('udToggleBaselineHistory()'));
      const exp = await P.evaluate(expectedHistoryInPage, { pid: PID, bid, mid });
      const scr = await P.evaluate(historyOnScreenInPage);
      check(exp.length === 12 && JSON.stringify(exp) === JSON.stringify(scr), 'NUMBERS ' + mid + ': Baseline history table (Original) equals the owners month by month: ' + scr.length + ' rows, first ' + JSON.stringify(scr[0]) + (JSON.stringify(exp) === JSON.stringify(scr) ? '' : ' EXPECTED ' + JSON.stringify(exp[0])));
      // kW of the electric meters equals the stored kW fit (the Actual kW baseline of the month)
      if (snap.commodity === 'Electric') {
        const kwOk = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].every((mo) => near(snap.mo[mo].kw, snap.kwFit[String(mo + 1).padStart(2, '0')], 1e-9));
        check(kwOk, 'P3 ' + mid + ': the baseline kW per month (screen source: meterBaselineMonth) equals contractFrozen.kw.actualByCalMo');
      }
      await P.click(sel.fn('udToggleBaselineHistory()')); // close it
      // Baseline pills: Period and Avg Use against the owners (getNormRows rows of the baseline months)
      const pills = await P.evaluate(() => document.getElementById('blStatsWrap').innerText.replace(/\s+/g, ' '));
      check(new RegExp('Period ' + snap.months.length + ' months? ', 'i').test(pills), 'NUMBERS ' + mid + ': Period pill = ' + snap.months.length + ' months (' + pills.slice(0, 40) + ')');
      const avgTxt = Math.round(snap.avgUse).toLocaleString('en-US');
      check(pills.toLowerCase().includes(('Average Use ' + avgTxt + ' ' + snap.unit + ' per month').toLowerCase()), 'NUMBERS ' + mid + ': Average Use pill = mean of the baseline-month usage of getNormRows (' + avgTxt + ' ' + snap.unit + ' per month)');
      // Normalized tab: the NORMALIZED BASELINE column equals getNormRows regrBaseline per baseline month; regression panel equals m._reg
      await P.click(sel.tab('norm'));
      await P.waitForTimeout(200);
      const norm = await P.evaluate(() => [...document.querySelectorAll('#maMeterWorkspace table tbody tr')].map((r) => [...r.children].map((c) => c.textContent.trim())));
      const hdrIdx = await P.evaluate(() => { const th = [...document.querySelectorAll('#maMeterWorkspace table thead th')].map((c) => c.textContent.trim().toUpperCase()); return th.findIndex((t) => /^NORMALIZED BASELINE/.test(t)); });
      let normOk = hdrIdx > 0;
      let normN = 0;
      const normBad = [];
      snap.normRows.forEach((r) => {
        const row = norm.find((c) => /^[A-Z][a-z]{2} \d{4}$/.test(c[0]) && c[0] === labelOfYm(r.ym));
        if (!row || r.regrBaseline == null) return;
        normN++;
        if (row[hdrIdx] !== Math.round(r.regrBaseline).toLocaleString('en-US')) { normOk = false; normBad.push(r.ym + ' ' + row[hdrIdx] + '/' + Math.round(r.regrBaseline)); }
      });
      if (snap.commodity !== 'Water') check(normOk && normN > 0, 'NUMBERS ' + mid + ': Normalized tab, NORMALIZED BASELINE column equals getNormRows regrBaseline for ' + normN + ' months' + (normBad.length ? ' DIFF ' + normBad.slice(0, 2).join('; ') : ''));
      await P.click(sel.fn('toggleRegressionPanel()'));
      const regTxt = await P.evaluate(() => { const t = [...document.querySelectorAll('#maMeterWorkspace table')].find((x) => /RAW INTERCEPT/i.test(x.textContent)); return t ? [...t.querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => c.textContent.trim())) : null; });
      if (snap.reg && regTxt) {
        const want = [];
        [['HDD model', snap.reg.hdd, 'HDD'], ['CDD model', snap.reg.cdd, 'CDD']].forEach(([lab, r]) => { if (r) want.push([lab, r.interceptRaw.toFixed(3), r.slope.toFixed(4), String(r.n), r.r2.toFixed(3)]); });
        const ok = want.length > 0 && want.every((w) => regTxt.some((row) => row[0] === w[0] && row[1] === w[1] && row[3] !== undefined && row[4].startsWith(w[2]) && row[5] === w[3] && row[6] === w[4]));
        check(ok, 'NUMBERS ' + mid + ': regression panel (raw intercept, slope, n, R2) equals the meter regression m._reg: ' + want.map((w) => w.join('/')).join(' ; '));
      } else check(!snap.reg || !!regTxt, 'NUMBERS ' + mid + ': regression panel opens (' + (snap.reg ? 'has fit' : 'no fit for this commodity') + ')');
      await P.click(sel.fn('toggleRegressionPanel()')); // close
    }
    const lateLoad = await S.takeWrites();
    check(lateLoad.data.length === 0, 'LOAD and NUMBERS: toggling the History table and the regression panel wrote no data (' + lateLoad.data.map((w) => w.k).join(',') + ')');

    // chart, metric and overlay toggles (view state only)
    {
      await gotoMeter(S, M.elec, 'baseline');
      const r = await act('baseline tab toggles', async () => {
        for (const c of ['toggleBlChart()', 'toggleBlChart()', 'setBlMetric(\'perday\')', 'setBlMetric(\'total\')', 'toggleBlOverlay()', 'toggleBlPeriodPanel()', 'toggleBlPeriodPanel()']) await P.click(sel.fn(c)).catch(() => {});
        await P.click(sel.tab('norm'));
        for (const c of ['toggleNormChart()', 'toggleNormChart()', 'setNormMetric(\'weather\')', 'setNormMetric(\'total\')']) await P.click(sel.fn(c)).catch(() => {});
      });
      check(r.w.data.length === 0 && r.diffs.length === 0, 'NO-EDIT: chart, metric, overlay, period-panel toggles of the Baseline and Normalized tabs write no data and change no stored value (' + r.w.data.length + ' writes; ' + cleanDiffs(r.diffs) + ')');
    }

    // ================================================== 2. saveBaseline: NO-EDIT SAVE, then again
    console.log('[S1] 2 saveBaseline, saveBaselineToAllMeters, saveBaselineToAllProjectMeters');
    const sav0 = await P.evaluate(savingsInPage, PID);
    await gotoMeter(S, M.elec, 'baseline');
    await openPeriodPanel(S);
    const s1 = await act('saveBaseline (no edit)', () => P.click(sel.fn("saveBaseline('" + M.elec + "')")));
    noFrozenChange(s1, 'saveBaseline with no edit');
    const s1Paths = (s1.diffs.find((d) => d.key === U_KEY) || { paths: [] }).paths;
    // a no-edit Save recomputes baseline.reg (the live fit, null before the first Save); start, end and months are rewritten with the same values
    check(keysOf(s1.diffs).every((k) => k === U_KEY) && s1Paths.every((p) => meterIdOfPath(s1.after, p) === M.elec && /\.baseline\.reg(\.|$)/.test(p)), 'ONE EDIT-shape: saveBaseline with no edit changes only baseline.reg of that one meter (paths ' + s1Paths.length + ': ' + s1Paths.slice(0, 2).join('; ') + '); no other key (' + cleanDiffs(s1.diffs).slice(0, 80) + ')');
    check(s1.w.data.length === 1 && s1.w.data[0].k === U_KEY, 'saveBaseline writes the customer utility data exactly once (' + s1.w.data.map((w) => w.k).join(',') + ')');
    const sav1 = await P.evaluate(savingsInPage, PID);
    check(sameSavings(sav0, sav1).length === 0, 'P4 saveBaseline with no edit: getMeterSavings byYM and byCalMo of all 6 meters equal before and after, to the cent (' + sameSavings(sav0, sav1).slice(0, 3).join(',') + ')');
    const s1b = await act('saveBaseline (again)', () => P.click(sel.fn("saveBaseline('" + M.elec + "')")));
    check(s1b.diffs.length === 0, 'NO-EDIT SAVE: a second Save with no edit leaves every stored value equal (' + cleanDiffs(s1b.diffs) + ')');
    noFrozenChange(s1b, 'second saveBaseline');

    const s2 = await act('saveBaselineToAllMeters', () => P.click(sel.fn("saveBaselineToAllMeters('" + M.elec + "')")));
    noFrozenChange(s2, 'saveBaselineToAllMeters');
    const s2Paths = (s2.diffs.find((d) => d.key === U_KEY) || { paths: [] }).paths;
    const s2Meters = [...new Set(s2Paths.map((p) => meterIdOfPath(s2.after, p)))].sort();
    check(keysOf(s2.diffs).every((k) => k === U_KEY) && s2Meters.every((id) => [M.gas, M.propane, M.water].includes(id)) && s2Paths.every((p) => /\.baseline\.reg(\.|$)/.test(p)), 'ONE EDIT-shape: saveBaselineToAllMeters changes only baseline.reg of the other meters of the same building (' + s2Meters.join(',') + '); bSynB meters, the source meter and every other key are byte-equal (' + cleanDiffs(s2.diffs).slice(0, 100) + ')');
    check(s2.w.data.length === 1 && s2.w.data[0].k === U_KEY, 'saveBaselineToAllMeters writes the customer utility data exactly once (' + s2.w.data.map((w) => w.k).join(',') + ')');
    const s2b = await act('saveBaselineToAllMeters (again)', () => P.click(sel.fn("saveBaselineToAllMeters('" + M.elec + "')")));
    check(s2b.diffs.length === 0, 'NO-EDIT SAVE: Apply to All Meters again leaves every stored value equal (' + cleanDiffs(s2b.diffs) + ')');

    const s3 = await act('saveBaselineToAllProjectMeters', () => P.click(sel.fn("saveBaselineToAllProjectMeters('" + M.elec + "')")));
    noFrozenChange(s3, 'saveBaselineToAllProjectMeters');
    const s3Paths = (s3.diffs.find((d) => d.key === U_KEY) || { paths: [] }).paths;
    const s3Meters = [...new Set(s3Paths.map((p) => meterIdOfPath(s3.after, p)))].sort();
    check(keysOf(s3.diffs).every((k) => k === U_KEY) && s3Meters.every((id) => [M.elecB, M.gasB].includes(id)) && s3Paths.every((p) => /\.baseline\.reg(\.|$)/.test(p)), 'ONE EDIT-shape: saveBaselineToAllProjectMeters changes only baseline.reg of the meters of the other building (' + s3Meters.join(',') + '); the first building and every other key are byte-equal (' + cleanDiffs(s3.diffs).slice(0, 100) + ')');
    const s3b = await act('saveBaselineToAllProjectMeters (again)', () => P.click(sel.fn("saveBaselineToAllProjectMeters('" + M.elec + "')")));
    check(s3b.diffs.length === 0, 'NO-EDIT SAVE: Apply to All in Project again leaves every stored value equal (' + cleanDiffs(s3b.diffs) + ')');
    const sav3 = await P.evaluate(savingsInPage, PID);
    check(sameSavings(sav0, sav3).length === 0, 'P4 after the three saves: getMeterSavings of all 6 meters and getBuildingSavingsByYM equal the start, to the cent (' + sameSavings(sav0, sav3).slice(0, 3).join(',') + ')');
    check(Object.keys(sav0.bldg).every((b) => Object.keys(sav3.bldg[b]).every((k) => cents(sav3.bldg[b][k]) === cents(sav0.bldg[b][k]))), 'P4 getBuildingSavingsByYM of both buildings equal before and after the saves');
    await S.reload();
    const afterReload = await S.dump();
    check(frozenDiff(F0, frozenOf(afterReload)).length === 0, 'RELOAD: after the three saves and a page load every contractFrozen record is byte-equal to the first load (changed: ' + frozenDiff(F0, frozenOf(afterReload)).join(',') + ')');
    const wr = await S.takeWrites();
    check(wr.data.length === 0, 'RELOAD: the page load after the saves writes no data (' + wr.data.map((w) => w.k).join(',') + ')');

    // ================================================== 3. udUpdateBaselines (before the month changes, which re-freeze)
    console.log('[S1] 3 udUpdateBaselines: confirm text, Cancel, Confirm, version 2');
    await P.click(sel.utilView);
    await P.click(sel.proj(PID));
    await gotoMeter(S, M.elec, 'baseline');
    const noticeBefore = await P.evaluate(() => !!document.getElementById('blFreezeNotice'));
    check(!noticeBefore, 'no "Update baseline" notice while the baseline-year bills and weather equal the frozen inputs');
    // SETUP by function (no UI path shortens the 2025 bills): the baseline-year June bill of the electric meter is corrected by +20000 kWh and saved
    await P.evaluate((a) => { const m = getUDBldg(a.pid, a.bid).meters.find((x) => x.id === a.mid); const b = m.bills.find((x) => x.start === '2025-06-01'); b.kwh = b.kwh + 20000; saveUtilityData(); }, { pid: PID, bid: seed.BLDG.A1, mid: M.elec });
    await P.click(sel.tab('bills'));
    await P.click(sel.tab('baseline'));
    await P.waitForTimeout(300);
    const notice = await P.evaluate(() => { const n = document.getElementById('blFreezeNotice'); return n ? n.innerText.replace(/\s+/g, ' ') : ''; });
    check(/The baseline-year data changed after the baseline was frozen/.test(notice) && /2025 bill Jun/.test(notice) && /The baseline still uses the frozen values/.test(notice), 'LOAD: the amber notice names the change ("' + notice.slice(0, 120) + '")');
    const preSnap = await P.evaluate(ownerSnapshotInPage, { pid: PID, bid: seed.BLDG.A1, mid: M.elec });
    const frozenKwhJunBefore = preSnap.map.elecByMo[5].kwh;
    check(near(frozenKwhJunBefore, raw[M.elec][5].kwh, 0.01) && !near(preSnap.live.elecByMo[5].kwh, frozenKwhJunBefore, 0.5), 'P3 the bill change moved the live build (' + preSnap.live.elecByMo[5].kwh + ' kWh) but the frozen June baseline stays ' + frozenKwhJunBefore + ' kWh (buildMoMap)');
    const savEdited = await P.evaluate(savingsInPage, PID);
    check(sameSavings(sav0, savEdited).length === 0, 'P4 the baseline-year bill change does not move any savings value (the baseline is frozen): ' + sameSavings(sav0, savEdited).slice(0, 3).join(','));
    // the Building Performance baseline spend and the frozen baseline: informational numbers
    const dumpPre = await S.dump();
    const histBefore = JSON.stringify((meterOf(dumpPre, M.elec).baseline.contractFrozen || {}).history);
    // Cancel
    let ctext = '';
    const cancel = await act('Update baseline: Cancel', async () => {
      await P.click('#blFreezeNotice button');
      await P.waitForSelector('#confirmModal.open');
      ctext = await P.evaluate(() => document.getElementById('confirmModalMsg').textContent);
      await P.click('#confirmModal .modal-ftr button:has-text("Cancel")');
    });
    check(/The baseline is frozen\. It changes only if you confirm\./.test(ctext) && /Cancel changes nothing\./.test(ctext) && /2025 bill Jun/.test(ctext) && /The frozen baseline stays in Baseline history as the Original/.test(ctext), 'LOAD: the confirm text says the baseline is frozen, changes only on Confirm, names the change, and says the Original stays and Cancel changes nothing');
    check(cancel.diffs.length === 0 && cancel.w.data.length === 0, 'Cancel changes nothing: no write, no stored value changed (' + cancel.w.data.length + ' writes; ' + cleanDiffs(cancel.diffs) + ')');
    let expectQBefore = null;
    // the savings numbers in the confirm text: each "Qn yyyy: $old now" equals the owner, rounded to the dollar
    {
      const expectQ = await P.evaluate((a) => {
        const b = getUDBldg(a.pid, a.bid); const m = b.meters.find((x) => x.id === a.mid);
        const byYm = getMeterSavings(m, m.bills.slice().sort((x, y) => String(x.start).localeCompare(String(y.start))), true, a.pid, b.id).byYM;
        const q = {};
        Object.keys(byYm).forEach((ym) => { const k = quarterKeyOfYM(ym); q[k] = (q[k] || 0) + byYm[ym]; });
        return q;
      }, { pid: PID, bid: seed.BLDG.A1, mid: M.elec });
      const lines = [...ctext.matchAll(/(Q\d \d{4}): (-?)\$([\d,]+) now, (-?)\$([\d,]+) after the update/g)];
      const usd = (v) => (v < 0 ? -1 : 1) * Math.abs(Math.round(v));
      let okQ = true;
      lines.forEach((l) => { const [yr, qn] = [l[1].split(' ')[1], l[1].split(' ')[0].slice(1)]; const key = yr + '-Q' + qn; const shown = (l[2] ? -1 : 1) * Number(l[3].replace(/,/g, '')); if (usd(expectQ[key] || 0) !== shown) okQ = false; });
      expectQBefore = expectQ;
      check(lines.length > 0 ? okQ : /by quarter \(not presented\):\s*none/.test(ctext), 'P4 the confirm text lists the savings of the meter by quarter "now": each of ' + lines.length + ' quarter figures equals getMeterSavings summed by quarter (rounded to the dollar)');
    }
    // Confirm
    const conf = await act('Update baseline: Confirm', async () => {
      await P.click('#blFreezeNotice button');
      await P.waitForSelector('#confirmModal.open');
      await P.click('#confirmModal .modal-ftr button:has-text("Confirm")');
    }, { wait: 900 });
    const fzAfter = (meterOf(conf.after, M.elec).baseline || {}).contractFrozen;
    const histAfter = (fzAfter && fzAfter.history) || [];
    check(histAfter.length === 2 && JSON.stringify(histAfter[0]) === JSON.stringify(JSON.parse(histBefore)[0]), 'P2 Update baseline appended version 2 and version 1 (the Original) is byte-equal to before (' + histAfter.length + ' versions)');
    check(fzAfter && fzAfter.version === 2 && /^Update baseline by .* on \d{4}-\d{2}-\d{2}: 2025 bill Jun/.test(fzAfter.reason || ''), 'P2 version 2 records who, when and what changed (reason: "' + String(fzAfter && fzAfter.reason).slice(0, 80) + '")');
    check(fzAfter && JSON.stringify(fzAfter.moMapWx) === JSON.stringify(histAfter[1].moMapWx) && JSON.stringify(fzAfter.kw) === JSON.stringify(histAfter[1].kw), 'P2 the top-level record mirrors version 2 (moMapWx and kw)');
    const otherFrozenSame = Object.keys(conf.frozenBefore).filter((k) => k !== M.elec).every((k) => conf.frozenBefore[k] === conf.frozenAfter[k]);
    check(otherFrozenSame, 'P1 Update baseline of one meter leaves the contractFrozen of the other 5 meters byte-equal');
    const cPaths = (conf.diffs.find((d) => d.key === U_KEY) || { paths: [] }).paths;
    check(keysOf(conf.diffs).every((k) => k === U_KEY) && cPaths.every((p) => meterIdOfPath(conf.after, p) === M.elec && /\.baseline\.(contractFrozen|reg)(\.|\[|$)/.test(p)), 'ONE EDIT: Update baseline changes only baseline.contractFrozen and baseline.reg of that meter (' + cPaths.length + ' paths); one key (' + cleanDiffs(conf.diffs).slice(0, 90) + ')');
    check(conf.w.data.filter((w) => w.k === U_KEY).length === 1 && conf.w.data.every((w) => w.k === U_KEY), 'Update baseline writes the customer utility data exactly once (' + conf.w.data.map((w) => w.k).join(',') + ')');
    const postSnap = await P.evaluate(ownerSnapshotInPage, { pid: PID, bid: seed.BLDG.A1, mid: M.elec });
    check(postSnap.frozenVersions === 2 && near(postSnap.map.elecByMo[5].kwh, preSnap.live.elecByMo[5].kwh, 0.01) && near(postSnap.map.elecByMo[5].kwh, raw[M.elec][5].kwh + 20000, 0.01), 'P3 after Update baseline the June baseline kWh from buildMoMap = the corrected bill (' + postSnap.map.elecByMo[5].kwh + ' = ' + (raw[M.elec][5].kwh + 20000) + ')');
    // the savings the confirm text promised ("after the update") equal getMeterSavings now
    {
      const nowQ = await P.evaluate((a) => {
        const b = getUDBldg(a.pid, a.bid); const m = b.meters.find((x) => x.id === a.mid);
        const byYm = getMeterSavings(m, m.bills.slice().sort((x, y) => String(x.start).localeCompare(String(y.start))), true, a.pid, b.id).byYM;
        const q = {};
        Object.keys(byYm).forEach((ym) => { const k = quarterKeyOfYM(ym); q[k] = (q[k] || 0) + byYm[ym]; });
        return q;
      }, { pid: PID, bid: seed.BLDG.A1, mid: M.elec });
      const lines = [...ctext.matchAll(/(Q\d \d{4}): (-?)\$([\d,]+) now, (-?)\$([\d,]+) after the update/g)];
      const usd = (v) => (v < 0 ? -1 : 1) * Math.abs(Math.round(v));
      let okAfter = true;
      lines.forEach((l) => { const key = l[1].split(' ')[1] + '-Q' + l[1].split(' ')[0].slice(1); const shown = (l[4] ? -1 : 1) * Number(l[5].replace(/,/g, '')); if (usd(nowQ[key] || 0) !== shown) okAfter = false; });
      const noneOk = lines.length > 0 || Object.keys(Object.assign({}, nowQ, expectQBefore)).every((k) => Math.abs((nowQ[k] || 0) - (expectQBefore[k] || 0)) < 0.5);
      check(okAfter && noneOk, 'P4 the confirm text "after the update" savings per quarter equal getMeterSavings after the update (' + lines.length + ' quarters, rounded to the dollar)');
    }
    await gotoMeter(S, M.elec, 'baseline');
    check(!(await P.evaluate(() => !!document.getElementById('blFreezeNotice'))), 'after Update baseline the amber notice is gone (the inputs equal version 2)');
    await P.click(sel.fn('udToggleBaselineHistory()'));
    const expH = await P.evaluate(expectedHistoryInPage, { pid: PID, bid: seed.BLDG.A1, mid: M.elec });
    const scrH = await P.evaluate(historyOnScreenInPage);
    const hdrs = await P.evaluate(() => [...document.querySelectorAll('#blHistoryPanel thead th')].map((c) => c.textContent.trim().replace(/\s+/g, ' ')).join(' | '));
    check(/Original/.test(hdrs) && /Version 2/.test(hdrs) && JSON.stringify(expH) === JSON.stringify(scrH), 'NUMBERS: Baseline history shows Original and Version 2; all ' + scrH.length + ' month rows equal the owners (Original from its stored record, Version 2 from buildMoMap)');
    const julRow = scrH.find((r) => r[0] === 'Jun');
    check(julRow && julRow[1] !== julRow[4], 'the changed month is different between Original and Version 2 (Jun ' + (julRow && julRow[1]) + ' -> ' + (julRow && julRow[4]) + ' kWh)');
    await P.click(sel.fn('udToggleBaselineHistory()'));
    await S.reload();
    const dumpRel = await S.dump();
    check(JSON.stringify(frozenOf(dumpRel)[M.elec]) === JSON.stringify(conf.frozenAfter[M.elec]) && frozenDiff(conf.frozenAfter, frozenOf(dumpRel)).length === 0, 'RELOAD: version 2 and all 6 records are byte-equal after a page load');
    const wr2 = await S.takeWrites();
    check(wr2.data.length === 0, 'RELOAD: the page load after Update baseline writes no data (' + wr2.data.map((w) => w.k).join(',') + ')');

    // ================================================== 4. Building Performance and Savings Projection panels (bpChanged, bpApplyToAllBuildings, bspChanged)
    console.log('[S1] 4 bpChanged, bpApplyToAllBuildings, bspChanged (project tab panels)');
    // Standalone Utility Data view: the Building Performance button shows its results (toggleBldgPerfPanel must run bpRecalc, as the
    // project-tab path core.js toggleProjUDPanel does). Before the fix the pane opened with an empty #bp-results.
    await P.evaluate(() => sv('utility', document.querySelector(`.s-item[onclick*="'utility'"]`)));
    await P.evaluate((a) => { udSelectProj(a.pid); udSelectBldg(a.bid); }, { pid: PID, bid: seed.BLDG.A1 });
    await P.waitForTimeout(300);
    await P.click('#ud-bldg-perf-btn');
    await P.waitForTimeout(500);
    const saRows = await P.evaluate(() => document.querySelectorAll('#bp-results tr').length);
    const saHasSavings = await P.evaluate(() => [...document.querySelectorAll('#bp-results tr')].some((r) => /^Actual Utility Savings \$$/.test(((r.children[0] || {}).textContent || '').trim())));
    check(saRows > 0 && saHasSavings, 'LOAD: standalone Building Performance shows its results table with the Actual Utility Savings row (' + saRows + ' rows)');
    const saW = await S.takeWrites();
    check(saW.data.length === 0, 'LOAD: opening standalone Building Performance writes no data (' + saW.data.map((w) => w.k).join(',') + ')');
    await P.click('#ud-bldg-perf-btn');
    await P.evaluate((id) => openDetail(id), PID);
    await P.waitForTimeout(300);
    await P.click('#pdTabBar button[data-tab="utility"]');
    await P.click('[onclick="projUDSelectBldg(\'' + PID + '\',\'' + seed.BLDG.A1 + '\')"], [onclick*="projUDSelectBldg"][onclick*="' + seed.BLDG.A1 + '"]');
    const openPanel = async (key) => { await P.click('button[onclick="toggleProjUDPanel(\'' + PID + '\',\'' + key + '\')"]'); await P.waitForTimeout(500); };
    const backToMeters = async () => P.click('button[onclick^="toggleProjUDPanel(\'' + PID + '\'"]:has-text("Back to Meters")');
    await openPanel('perf');
    const dumpP0 = await S.dump();
    // NUMBERS: the Actual Utility Savings row = getMeterSavings summed by calendar month; Total = getBuildingSavingsByYM summed
    const bpNumbers = async (label) => {
      const owner = await P.evaluate((a) => { const b = getUDBldg(a.pid, a.bid); const all = getBuildingSavingsByYM(b, a.pid); const r = {}; monthsOfOneYear(Object.keys(all)).yms.forEach((ym) => (r[ym] = all[ym])); const byMo = {}; Object.keys(r).forEach((ym) => { const mo = parseInt(ym.slice(5, 7)) - 1; byMo[mo] = (byMo[mo] || 0) + r[ym]; }); let tot = 0; Object.keys(r).forEach((ym) => (tot += r[ym])); return { byMo, tot }; }, { pid: PID, bid: seed.BLDG.A1 });
      const row = await P.evaluate(() => { const tr = [...document.querySelectorAll('#bp-results tr')].find((r) => /^Actual Utility Savings \$$/.test((r.children[0] || {}).textContent.trim())); return tr ? [...tr.children].map((c) => c.textContent.trim()) : null; });
      let ok = !!row;
      const bad = [];
      const fmt = (v) => (v < 0 ? '-' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      if (row) {
        for (let mo = 0; mo < 12; mo++) { const cell = row[mo + 1]; if (owner.byMo[mo] === undefined) { if (!/—|^$/.test(cell)) { ok = false; bad.push('mo' + mo + ' ' + cell); } } else if (cell !== fmt(Math.round(owner.byMo[mo] * 100) / 100)) { ok = false; bad.push('mo' + mo + ' ' + cell + '/' + fmt(owner.byMo[mo])); } }
        if (row[13] !== fmt(Math.round(owner.tot * 100) / 100)) { ok = false; bad.push('total ' + row[13] + '/' + fmt(owner.tot)); }
      }
      check(ok, 'P4 NUMBERS ' + label + ': Building Performance "Actual Utility Savings" row (12 months and Total) equals getBuildingSavingsByYM (the newest year, by calendar month, total ' + (row && row[13]) + ')' + (bad.length ? ' DIFF ' + bad.slice(0, 2).join('; ') : ''));
    };
    await bpNumbers('after Update baseline');
    // ONE EDIT through bpChanged: type 4.2 into the escalation field
    const e1 = await act('bpChanged: escalation 4.2', async () => { await P.fill('#bp-escpct', '4.2'); });
    const cfgKey = 'bldgperf_cfg_' + seed.BLDG.A1;
    check(keysOf(e1.diffs).length === 1 && keysOf(e1.diffs)[0] === cfgKey, 'ONE EDIT: typing in the escalation field changes exactly one key, ' + cfgKey + ' (' + keysOf(e1.diffs).join(',') + ')');
    check(e1.w.data.length >= 1 && e1.w.data.every((w) => w.k === cfgKey), 'bpChanged writes only that key (' + e1.w.data.map((w) => w.k).join(',') + ') once per keystroke event');
    const cfg1 = e1.after[cfgKey] || {};
    check(cfg1.escPct === 4.2 && cfg1._customEsc === true && cfg1.cscMode === 'pct' && cfg1.years === 3 && cfg1.view === 'monthly', 'bpChanged stores what the pane shows: escPct 4.2 typed, years 3, cscMode pct, view monthly (' + JSON.stringify(cfg1) + ')');
    check(!keysOf(e1.diffs).includes(U_KEY) && !keysOf(e1.diffs).includes('en_projects') && frozenDiff(e1.frozenBefore, e1.frozenAfter).length === 0, 'P1 bpChanged: the customer utility data (every contractFrozen record byte-equal) and en_projects are unchanged (derived caches aside)');
    await bpNumbers('after the escalation edit');
    const e2 = await act('bpChanged: years 4', async () => { await P.selectOption('#bp-years', '4'); });
    const e2Paths = e2.diffs.length ? e2.diffs[0].paths : [];
    check(keysOf(e2.diffs).length === 1 && keysOf(e2.diffs)[0] === cfgKey && e2Paths.length === 1 && e2Paths[0] === 'years', 'ONE EDIT: the Years select changes exactly one JSON path, years, in ' + cfgKey + ' (' + e2Paths.join(',') + ')');
    const e3 = await act('bpSetView quarterly', async () => { await P.click('#bp-v-quarterly'); });
    check(keysOf(e3.diffs).length === 1 && e3.diffs[0].paths.length === 1 && e3.diffs[0].paths[0] === 'view' && e3.after[cfgKey].view === 'quarterly', 'ONE EDIT: the Quarterly button changes exactly view (' + cleanDiffs(e3.diffs) + ')');
    const e4 = await act('bpSetMode fixed', async () => { await P.click('#bp-mode-fixed'); });
    check(keysOf(e4.diffs).length === 1 && e4.diffs[0].paths.length === 1 && e4.diffs[0].paths[0] === 'cscMode' && e4.after[cfgKey].cscMode === 'fixed', 'ONE EDIT: the Fixed Monthly Cost button changes exactly cscMode (' + cleanDiffs(e4.diffs) + ')');
    await act('bpSetMode pct', async () => { await P.click('#bp-mode-pct'); });
    // NO-EDIT: the same value typed again stores the same value (a repeat event is a write of an equal value, not a change)
    const e5 = await act('bpChanged: same escalation again', async () => { await P.fill('#bp-escpct', '4.2'); });
    check(e5.diffs.length === 0, 'NO-EDIT: typing the value that is already stored changes no stored value (' + cleanDiffs(e5.diffs) + ')');
    // bpApplyToAllBuildings
    await P.selectOption('#bp-years', '2');
    await P.fill('#bp-escpct', '5.5');
    const ap = await act('bpApplyToAllBuildings', async () => { await P.click('button[onclick="bpApplyToAllBuildings()"]'); });
    const apKeys = keysOf(ap.diffs).sort();
    const wantKeys = ['bldgperf_cfg_' + seed.BLDG.A2];
    check(apKeys.length >= 1 && apKeys.every((k) => k === 'bldgperf_cfg_' + seed.BLDG.A2 || k === cfgKey) && apKeys.includes(wantKeys[0]), 'ONE EDIT: Apply to All Buildings writes only bldgperf_cfg_<building> keys of this project (changed: ' + apKeys.join(',') + ')');
    const cfgB = ap.after['bldgperf_cfg_' + seed.BLDG.A2] || {};
    check(cfgB.years === 2 && cfgB.escPct === 5.5 && cfgB.cscMode === 'pct' && cfgB._customEsc === true, 'Apply to All Buildings: the other building got the pane values (years 2, escPct 5.5, cscMode pct, _customEsc) (' + JSON.stringify(cfgB) + ')');
    check(!keysOf(ap.diffs).includes(U_KEY) && !keysOf(ap.diffs).includes('en_projects') && frozenDiff(ap.frozenBefore, ap.frozenAfter).length === 0, 'P1 Apply to All Buildings: the customer utility data (every contractFrozen record byte-equal) and en_projects are unchanged (derived caches aside)');
    const apAgain = await act('bpApplyToAllBuildings again', async () => { await P.click('button[onclick="bpApplyToAllBuildings()"]'); });
    check(apAgain.diffs.length === 0, 'NO-EDIT: Apply to All Buildings again leaves every stored value equal (' + cleanDiffs(apAgain.diffs) + ')');
    // RELOAD: the panel of building 2 shows the applied values
    await S.reload();
    await P.evaluate((id) => openDetail(id), PID);
    await P.waitForTimeout(300);
    await P.click('#pdTabBar button[data-tab="utility"]');
    await P.click('[onclick*="projUDSelectBldg"][onclick*="' + seed.BLDG.A2 + '"]');
    await P.click('button[onclick="toggleProjUDPanel(\'' + PID + '\',\'perf\')"]');
    await P.waitForTimeout(500);
    const shownB = await P.evaluate(() => ({ years: document.getElementById('bp-years').value, esc: document.getElementById('bp-escpct').value }));
    check(shownB.years === '2' && Number(shownB.esc) === 5.5, 'RELOAD: building 2 Building Performance pane shows the applied values (years ' + shownB.years + ', escalation ' + shownB.esc + ')');
    const dumpAfterRel = await S.dump();
    check(JSON.stringify(dumpAfterRel['bldgperf_cfg_' + seed.BLDG.A2]) === JSON.stringify(ap.after['bldgperf_cfg_' + seed.BLDG.A2]) && JSON.stringify(dumpAfterRel['bldgperf_cfg_' + seed.BLDG.A1]) === JSON.stringify(ap.after[cfgKey]), 'RELOAD: both building settings are stored as before the reload');

    // bspChanged (Savings Projection) on building 1
    await P.click('button[onclick^="toggleProjUDPanel(\'' + PID + '\'"]:has-text("Back to Meters")');
    await P.click('[onclick*="projUDSelectBldg"][onclick*="' + seed.BLDG.A1 + '"]');
    await P.click('button[onclick="toggleProjUDPanel(\'' + PID + '\',\'savproj\')"]');
    await P.waitForTimeout(600);
    const bspKey = 'bldgsavproj_cfg_' + seed.BLDG.A1;
    const bspNoOpen = await S.takeWrites();
    check(bspNoOpen.data.length === 0, 'LOAD: opening the Savings Projection panel writes no data (' + bspNoOpen.data.map((w) => w.k).join(',') + ')');
    const b1 = await act('bspChanged: savings 14', async () => { await P.fill('#bsp-savpct', '14'); });
    check(keysOf(b1.diffs).length === 1 && keysOf(b1.diffs)[0] === bspKey, 'ONE EDIT: typing in Projected Savings % changes exactly one key, ' + bspKey + ' (' + keysOf(b1.diffs).join(',') + ')');
    const cfgS = b1.after[bspKey] || {};
    check(cfgS.savingsPct === 14 && cfgS.clientPct === 5 && cfgS.years === 3 && cfgS.view === 'monthly', 'bspChanged stores what the pane shows: savingsPct 14 as typed, clientPct 5, years 3, view monthly (' + JSON.stringify(cfgS) + ')');
    check(!keysOf(b1.diffs).includes(U_KEY) && !keysOf(b1.diffs).includes('en_projects') && frozenDiff(b1.frozenBefore, b1.frozenAfter).length === 0, 'P1 bspChanged: the customer utility data (every contractFrozen record byte-equal) and en_projects are unchanged (derived caches aside)');
    // NUMBERS: projected savings = annual baseline x 14 percent (the pane's own rule with no measures); annual baseline = sum of the monthly baseline cells
    const bspNum = await P.evaluate(() => { const t = document.getElementById('bsp-results').innerText.replace(/\s+/g, ' '); return t; });
    const mAnn = /ANNUAL BASELINE \$([\d,]+\.\d\d)/.exec(bspNum);
    const mProj = /TOTAL PROJECTED SAVINGS \$([\d,]+\.\d\d)/.exec(bspNum);
    const ann = mAnn ? Number(mAnn[1].replace(/,/g, '')) : NaN;
    const proj = mProj ? Number(mProj[1].replace(/,/g, '')) : NaN;
    check(near(proj, Math.round(ann * 0.14 * 100) / 100, 0.011), 'NUMBERS: Savings Projection with 14 percent: Total Projected Savings $' + proj + ' = Annual Baseline $' + ann + ' x 14 percent');
    const b2 = await act('bspSetView quarterly', async () => { await P.click('#bsp-v-quarterly'); });
    check(keysOf(b2.diffs).length === 1 && b2.diffs[0].paths.length === 1 && b2.diffs[0].paths[0] === 'view', 'ONE EDIT: bspSetView changes exactly view (' + cleanDiffs(b2.diffs) + ')');
    const b3 = await act('bspChanged: Recalculate button', async () => { await P.click('button[onclick="bspChanged()"]'); });
    check(b3.diffs.length === 0, 'NO-EDIT: Recalculate with no edit changes no stored value (' + cleanDiffs(b3.diffs) + ')');
    await S.reload();
    await P.evaluate((id) => openDetail(id), PID);
    await P.waitForTimeout(300);
    await P.click('#pdTabBar button[data-tab="utility"]');
    await P.click('[onclick*="projUDSelectBldg"][onclick*="' + seed.BLDG.A1 + '"]');
    await P.click('button[onclick="toggleProjUDPanel(\'' + PID + '\',\'savproj\')"]');
    await P.waitForTimeout(600);
    const shownS = await P.evaluate(() => document.getElementById('bsp-savpct').value);
    check(Number(shownS) === 14, 'RELOAD: the Savings Projection pane shows the stored 14 (' + shownS + ')');
    const dumpFinalP = await S.dump();
    check(frozenDiff(conf.frozenAfter, frozenOf(dumpFinalP)).length === 0, 'P1 after all panel actions and reloads every contractFrozen record equals the one after Update baseline');

    // ================================================== 5. updateBaselineRange / blSelectAll: the baseline month list
    console.log('[S1] 5 updateBaselineRange, blSelectAll: changing the baseline months of a frozen meter');
    await P.click(sel.utilView);
    await P.click(sel.proj(PID));
    await gotoMeter(S, M.gas, 'baseline');
    await openPeriodPanel(S);
    const frozenGasStr = (await S.dump()) && frozenOf(await S.dump())[M.gas];
    const none = await act('blSelectAll(false) Clear', () => P.click(sel.fn("blSelectAll('" + M.gas + "',false)")));
    check(none.diffs.length === 0 && none.w.data.length === 0, 'NO-EDIT: Clear (no month left) writes nothing and changes nothing: updateBaselineRange returns with fewer than 1 month (' + none.w.data.length + ' writes)');
    // Clear unticks the boxes on screen but stores nothing (fewer than 1 month); the next tick would save only that month. Re-render to start from the stored 12 months.
    await P.click(sel.tab('bills'));
    await P.click(sel.tab('baseline'));
    await openPeriodPanel(S);
    const mGas = meterOf(await S.dump(), M.gas);
    check(JSON.stringify(mGas.baseline.months) === JSON.stringify(seed.BASELINE_MONTHS), 'setup: the gas meter baseline months are the 12 months of 2025 (' + mGas.baseline.months.length + ')');
    const chg = await act('updateBaselineRange: untick 2025-12', () => P.click(sel.cb('2025-12')));
    // A frozen contract meter keeps its months (utility-data.js _contractMonthsLocked): no write, a warning, the boxes show the stored months again.
    const toastTxt = await P.evaluate(() => (document.getElementById('toastMsg') || {}).textContent || '');
    const decChecked = await P.evaluate((q) => { const c = document.querySelector(q); return !!(c && c.checked); }, sel.cb('2025-12'));
    check(chg.diffs.length === 0 && chg.w.data.length === 0, 'NO WRITE: unticking a month of a frozen contract meter changes nothing and writes nothing (' + chg.w.data.length + ' writes, ' + keysOf(chg.diffs).join(',') + ')');
    check(/contract baseline is frozen/.test(toastTxt) && decChecked, 'the user sees "' + toastTxt + '" and the 2025-12 box is ticked again (' + decChecked + ')');
    check(frozenDiff(chg.frozenBefore, chg.frozenAfter).length === 0, 'P1 updateBaselineRange: baseline.contractFrozen of all 6 meters is byte-equal right after the change (changed: ' + frozenDiff(chg.frozenBefore, chg.frozenAfter).join(',') + ')');
    // Save with a month unticked (box changed without its change event, then the Save button): saveBaseline refuses the same way
    await openPeriodPanel(S); // the re-render after the refused change closes the period panel
    const svx = await act('saveBaseline with 2025-12 unticked', async () => { await P.evaluate((q) => { document.querySelector(q).checked = false; }, sel.cb('2025-12')); await P.click('#blSaveBtn'); });
    check(svx.diffs.length === 0 && svx.w.data.length === 0 && frozenDiff(svx.frozenBefore, svx.frozenAfter).length === 0, 'NO WRITE: Save with a month unticked on a frozen contract meter writes nothing (' + svx.w.data.length + ' writes)');
    // The lock covers only a frozen meter of a contracted project and only a change of months
    const lockCases = await P.evaluate((mid) => {
      const m = getUDBldgs(udSelProjId).flatMap((b) => b.meters).find((x) => x.id === mid);
      const same = _contractMonthsLocked(m, udSelProjId, m.baseline.months.slice().reverse());
      const other = _contractMonthsLocked(m, udSelProjId, m.baseline.months.slice(0, 11));
      const noFreeze = _contractMonthsLocked({ baseline: { months: m.baseline.months } }, udSelProjId, m.baseline.months.slice(0, 11));
      const noContract = _contractMonthsLocked(m, '__no_such_project__', m.baseline.months.slice(0, 11));
      return [same, other, noFreeze, noContract];
    }, M.gas);
    check(JSON.stringify(lockCases) === '[false,true,false,false]', 'the lock applies only to a month change of a frozen meter in a contracted project (same months, other months, no record, no contract = ' + JSON.stringify(lockCases) + ')');
    // RULE CHECK: nothing but "Update baseline" changes the frozen record. A savings read follows (the next page render does it): the record must still be the same
    const readBack = await act('savings read after a month change', async () => { await P.evaluate(savingsInPage, PID); });
    check(frozenDiff(chg.frozenAfter, readBack.frozenAfter).length === 0, 'P1 after a month change and a savings read, baseline.contractFrozen is byte-equal in memory (changed: ' + frozenDiff(chg.frozenAfter, readBack.frozenAfter).join(',') + (frozenDiff(chg.frozenAfter, readBack.frozenAfter).length ? '; DEFECT: getMeterSavings -> freezeContractBaseline wrote a new record because contractFrozen.months no longer equals baseline.months' : '') + ')');
    await S.reload();
    const gasRel = frozenOf(await S.dump())[M.gas];
    check(gasRel === frozenGasStr, 'P1 after a month change and a page load, the frozen record of the meter is byte-equal to the one before the change (frozenAt ' + (JSON.parse(gasRel) || {}).frozenAt + ' vs ' + (JSON.parse(frozenGasStr) || {}).frozenAt + '; versions ' + (((JSON.parse(gasRel) || {}).history || []).length) + ' vs ' + (((JSON.parse(frozenGasStr) || {}).history || []).length) + ')');
    console.log('[S1] requests to other hosts aborted: ' + S.blockedRequests.length);
    check(S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, 'no console or page error during the whole synthetic run (' + S.loadErrors.concat(S.errors, S.pageErrors).slice(0, 2).join(' | ') + ')');
  } finally {
    await S.close();
  }
}
const labelOfYm = (ym) => ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][parseInt(ym.slice(5, 7)) - 1] + ' ' + ym.slice(0, 4);

// ------------------------------------------------------------------ the real-data run (read-only, counts only)
async function realRun(srv) {
  console.log('[S1] real-data mode (read-only; counts only): ' + path.basename(REAL));
  const S = await lib.openApp('s1-real', REPO, srv.base);
  const P = S.page;
  try {
    const data = JSON.parse(fs.readFileSync(REAL, 'utf8'));
    await S.restore(data);
    await P.evaluate(DEMO_USER);
    await S.reload();
    await S.takeWrites();
    const derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    const info = await P.evaluate(() => {
      const out = [];
      DB.get('en_projects', []).forEach((p) => {
        if (!projHasContract(p.id)) return;
        const meters = [];
        getUDBldgs(p.id).forEach((b) => (b.meters || []).forEach((m) => { if (getContractFrozenBaseline(m) && (m.bills || []).length >= 3) meters.push({ b: b.id, m: m.id }); }));
        out.push({ p: p.id, n: meters.length, meters });
      });
      return out;
    });
    const total = info.reduce((s, x) => s + x.n, 0);
    console.log('[S1] real data: ' + info.length + ' contracted projects, ' + total + ' frozen meters');
    await S.snapshot('realBefore');
    const dump = await S.dump();
    const keys = Object.keys(dump).filter((k) => /^en_utility_/.test(k.replace(/^[0-9a-f-]{36}::/, '')));
    const frozenBefore = {};
    keys.forEach((k) => Object.assign(frozenBefore, frozenOf(dump, k)));
    await P.click(sel.utilView);
    await P.waitForTimeout(300);
    const from = S.results.length;
    let nOwn = 0;
    let nOwnBad = 0;
    let nHist = 0;
    let nHistBad = 0;
    const limit = process.argv[2] ? 99 : 6; // the gate (CH_GATE_DATA alone) samples 6 meters per project, an explicit file takes all
    for (const proj of info) {
      await P.evaluate((id) => udSelectProj(id), proj.p);
      for (const x of proj.meters.slice(0, limit)) {
        await P.evaluate((a) => { udSelectBldg(a.b); udSelectMeter(a.m); }, x);
        await S.open('real baseline tab', () => maSetTab('baseline'));
        await S.open('real normalized tab', () => maSetTab('norm'));
        await P.evaluate(() => maSetTab('baseline'));
        const own = await P.evaluate((a) => {
          const b = getUDBldg(a.p, a.b); const m = b.meters.find((y) => y.id === a.m);
          const bills = (m.bills || []).slice().sort((u, v) => String(u.start).localeCompare(String(v.start)));
          const wx = getWeatherForBuilding(a.p, a.b).byYm;
          const rows = getNormRows(m, bills, m.inclusive !== false, wx, a.p).filter((r) => (m.baseline.months || []).includes(r.ym));
          const map = buildMoMap(m, rows, bills, m.inclusive !== false);
          const fz = getContractFrozenBaseline(m);
          const stored = fz.moMapWx || fz.moMap;
          // buildMoMap (the frozen read) must be the stored record, and the History table on screen must equal the owners
          return JSON.stringify(map) === JSON.stringify(stored);
        }, { p: proj.p, b: x.b, m: x.m });
        nOwn++;
        if (!own) nOwnBad++;
        await P.click(sel.fn('udToggleBaselineHistory()'));
        const h = await P.evaluate(expectedHistoryInPage, { pid: proj.p, bid: x.b, mid: x.m }).catch((e) => 'ERR ' + e.message);
        const scr = await P.evaluate(historyOnScreenInPage);
        nHist++;
        if (JSON.stringify(h) !== JSON.stringify(scr)) nHistBad++;
        await P.click(sel.fn('udToggleBaselineHistory()'));
      }
    }
    const recs = S.results.slice(from);
    const bad = recs.filter((r) => !r.ok);
    bad.slice(0, 10).forEach((r) => console.log('  FAIL: ' + lib.describe(r)));
    check(bad.length === 0, 'real data LOAD: ' + recs.length + ' opens of Baseline and Normalized tabs: no error, no data write, no visible error text (' + bad.length + ' bad)');
    check(nOwn > 0 && nOwnBad === 0, 'real data NUMBERS: buildMoMap equals the stored frozen record for ' + nOwn + ' meters (' + nOwnBad + ' differ)');
    check(nHist > 0 && nHistBad === 0, 'real data NUMBERS: the Baseline history table equals the owners (buildMoMap, stored versions) for ' + nHist + ' meters (' + nHistBad + ' differ)');
    await S.snapshot('realAfter');
    const d = await S.diffSnapshots('realBefore', 'realAfter', derivedRe);
    check(d.length === 0, 'real data: the stored data is unchanged by the whole sweep (' + d.length + ' keys changed)');
    // NO-EDIT SAVE on real data: Save with no edit on up to 3 meters (throwaway profile): the frozen record stays byte-equal, only baseline.reg may change
    let saved = 0;
    let frozenBad = 0;
    let otherPaths = 0;
    for (const proj of info) {
      for (const x of proj.meters.slice(0, 1)) {
        if (saved >= 3) break;
        await P.evaluate((a) => { udSelectProj(a.p); udSelectBldg(a.b); udSelectMeter(a.m); maSetTab('baseline'); }, { p: proj.p, b: x.b, m: x.m });
        await P.waitForTimeout(250);
        const before = await S.dump();
        await P.click('#blPeriodToggleBtn');
        await P.click(sel.fn("saveBaseline('" + x.m + "')"));
        await P.waitForTimeout(500);
        const after = await S.dump();
        saved++;
        const fb = {}; const fa = {};
        keys.forEach((k) => { Object.assign(fb, frozenOf(before, k)); Object.assign(fa, frozenOf(after, k)); });
        if (frozenDiff(fb, fa).length) frozenBad++;
        lib.diffDumps(before, after, derivedRe).forEach((dd) => dd.paths.forEach((p) => { if (!/\.baseline\.(reg|start|end|months)(\.|\[|$)/.test(p)) otherPaths++; }));
      }
    }
    check(saved > 0 && frozenBad === 0, 'real data NO-EDIT SAVE: saveBaseline with no edit on ' + saved + ' meters left every contractFrozen record byte-equal (' + frozenBad + ' changed)');
    check(otherPaths === 0, 'real data NO-EDIT SAVE: the only stored paths that changed are baseline.reg / start / end / months of the saved meter (' + otherPaths + ' other paths)');
    check(S.loadErrors.length === 0 && S.errors.length === 0, 'real data: no console or page error (' + S.loadErrors.length + ' at load, ' + S.errors.length + ' later)');
  } finally {
    await S.close();
  }
}

(async () => {
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await syntheticRun(srv);
    if (REAL && !SYNTH_ONLY) await realRun(srv);
  } catch (e) {
    failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
  }
  console.log('[S1] ' + passed + ' passed, ' + failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(failed ? 1 : 0);
})();
