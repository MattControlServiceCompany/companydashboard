// tools/section-s8-calculators-core.js: shared code of SECTION TEST S8 "Calculators" (backlog 191c5db9, map 12.2 row S8).
// Two test files run it so each stays under 150 s:
//   tools/test-section-calculators-a.js   CH_S8_PART=a   HVAC Load Estimate (tab, four methods, Save, building select, Excel / Word / PDF export) + real-data pass of the HVAC tab
//   tools/test-section-calculators-b.js   CH_S8_PART=b   Calc Templates catalog and the ECM calculators, Solar, BAS (weather CSV) + real-data pass of Solar and BAS
// Real headless Chromium, the real buttons and fields (click, type, choose a file), SYNTHETIC data (tools/section-seed.js plus the additions made here).
// Checks of map 12.1:
//   1 LOAD       no thrown error, page error, console error, data write or error text when the calculator opens.
//   2 NUMBERS    a number on screen equals its owner function evaluated in the page (to the cent / the shown rounding).
//   3 NO-EDIT    open, press Save with no edit: the stored data is unchanged (a first Save with nothing stored takes the shown values once, by design; a
//                second Save changes nothing; the HVAC Save moves its own savedAt stamp, by design).
//   4 ONE EDIT   change one field: exactly that JSON path changes; every other key and every other building / measure is equal.
//   5 RELOAD     reload the page: the stored data and the editor show the edit.
//   6 OUTPUTS    Excel, Word and PDF of the HVAC Load Estimate: the numbers in the file equal the numbers on the screen.
// Owners used (nothing is calculated here): resolveHvacLoadData + computeHvacLoadEstimate (HVAC), hvacLoadProjectRollup, HVAC_BENCHMARKS, solarMeasureKwh,
//   solarCostLines, solarCostSizeKw, solarMonthlyProduction, _bcMeasureArrays, calculateEcm, ecmMeasureDollars, ecmBuildMeasure, calcMeasureDollars +
//   measureRatesNow + msrAnnualSavings + projMatrixSavings (Energy Savings owners S5/S6/S12/B8/B9).
// Real-data mode (read-only, counts only, no names): argv[2] or CH_GATE_DATA. Restored into a throwaway headless profile; only the open and no-edit checks.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-calculators-a.js [backup.json]
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./section-test-lib.js');
const seed = require('./section-seed.js');
const JSZip = require('jszip');
const { mkTmpDir, rmTmp } = require('./tmp-root.js');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
const SYNTH_ONLY = process.env.CH_S8_NO_REAL === '1';
const PART = process.env.CH_S8_PART || 'ab';
const T0 = Date.now();
let passed = 0;
let failed = 0;
const check = (cond, msg) => {
  if (cond) passed++;
  else failed++;
  console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
  return !!cond;
};
const note = (msg) => console.log('  NOTE: ' + msg);
// A defect that would move a number is not fixed here. The check passes only while the behavior is exactly as recorded and FAILS (CHANGED) otherwise.
function knownDefect(id, text, cond, nowSeen) {
  if (cond) {
    passed++;
    console.log('  KNOWN DEFECT ' + id + ': ' + text);
  } else {
    failed++;
    console.log('  FAIL: CHANGED: ' + id + ' was recorded as: ' + text + ' ... now: ' + nowSeen);
  }
}

const PA = seed.IDS.A; // contracted project, two buildings: the HVAC section
const PB = seed.IDS.B; // projected-savings project, three measures: Solar, BAS, ECM
const PC = seed.IDS.C; // gets nine small buildings here (the building select of the HVAC tab shows at more than eight)
const HALL = seed.BLDG.A1;
const ANNEX = seed.BLDG.A2;
const LIB = seed.BLDG.B1;
const MB = ['mSynMsr1', 'mSynMsr2', 'mSynMsr3'];
const IDX = { [PA]: 0, [PB]: 1, [PC]: 2 }; // index in en_projects
const clean = (k) => String(k).replace(/^[0-9a-f-]{36}::/, '').replace(/_\d{6,}.*$/, '_<id>');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usd0 = (v) => (v > 0 ? '$' + Math.round(v).toLocaleString('en-US') : '—');
const stripVal = (p) => String(p).replace(/: .*$/, '');
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= (tol == null ? 0.005 : tol);

// ---------------------------------------------------------------- synthetic data (additions only; section-seed.js is not changed)
function prepBackup() {
  const b = seed.buildBackup();
  // Project C: nine buildings with one electric meter of twelve small bills each (the Building select, not pills, shows at more than eight).
  const bl = [];
  for (let i = 1; i <= 9; i++) {
    const bills = [];
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, '0');
      bills.push({ id: 'rC' + i + mm, commodity: 'Electric', start: '2025-' + mm + '-01', end: '2025-' + mm + '-28', numberOfDays: '28', kwh: 1000 * i + m * 10, facKW: (20 + i).toFixed(2), billedKW: (20 + i).toFixed(2), totalCost: 100 * i + m });
    }
    bl.push({ id: 'bSynC' + i, name: 'Synth Block ' + i, addr: i + ' Test St', zip: '66000', sqft: 1000 * i, meters: [{ id: 'mSynC' + i, commodity: 'Electric', provider: 'Synth Power Co', account: 'SYN-C-' + i, billUnit: 'kWh', displayUnit: 'kWh', inclusive: true, bills, baseline: { start: '2025-01', end: '2025-12', months: Array.from({ length: 12 }, (_, k) => '2025-' + String(k + 1).padStart(2, '0')), reg: null, overrides: {} } }] });
  }
  b['en_utility_' + seed.CUST.C] = { buildings: bl };
  b.en_projects[2].scope = { buildingIds: bl.map((x) => x.id), meterExcludeIds: [] };
  return b;
}

// ---------------------------------------------------------------- driving the page
async function newApp(task, srv) {
  const S = await lib.openApp(task, REPO, srv.base);
  await S.page.addInitScript(() => {
    const u = JSON.stringify({ name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false });
    try { localStorage.setItem('ch_user', u); sessionStorage.setItem('ch_user', u); } catch (e) { /* ignore */ }
  });
  return S;
}
async function fresh(S, backup) {
  await S.restore(backup);
  S.derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
  await S.takeWrites();
}
async function openTab(S, pid, tab) {
  await S.page.evaluate((id) => { if (String(window._activeProjId) !== String(id)) openDetail(id); }, pid);
  await S.page.waitForTimeout(350);
  await S.page.click('#pdTabBar button[data-tab="' + tab + '"]');
  await S.page.waitForTimeout(tab === 'hvacload' ? 1300 : 800);
}
const L = (S, sel) => S.page.locator(sel).filter({ visible: true });
async function typeInto(S, selector, text) {
  await S.page.fill(selector, String(text));
  await S.page.press(selector, 'Tab'); // leave the field: change + focusout
  await S.page.waitForTimeout(250);
}
// One user action with a before / after snapshot. Returns { diff: [{key,paths}], writes, errs }.
let snapN = 0;
async function act(S, fn, waitMs) {
  const a = 's' + ++snapN, b = 's' + ++snapN;
  await S.snapshot(a);
  await S.takeWrites();
  S.errors.length = 0;
  S.pageErrors.length = 0;
  await fn();
  await S.page.waitForTimeout(waitMs || 500);
  const w = await S.takeWrites();
  await S.snapshot(b);
  const diff = await S.diffSnapshots(a, b, S.derivedRe);
  return { diff, writes: w.data, errs: S.errors.concat(S.pageErrors) };
}
const showDiff = (d) => d.map((x) => clean(x.key) + ': ' + x.paths.slice(0, 4).join('; ') + (x.paths.length > 4 ? ' (+)' : '')).join(' | ') || '(nothing)';
// Returns '' when the diff changed only `key` and every path in it passes `ok(pathWithoutValue)`; else the reason.
function only(d, key, ok) {
  const bad = [];
  d.forEach((x) => {
    if (clean(x.key) !== key) bad.push('other key ' + clean(x.key));
    else x.paths.forEach((p) => { if (!ok(stripVal(p))) bad.push('path ' + p); });
  });
  if (!d.some((x) => clean(x.key) === key)) bad.push('no change in ' + key);
  return bad.join('; ');
}
const noWriteOrError = (r) => r.writes.length === 0 && r.errs.length === 0;
async function paneProblems(S) { return (await S.open('pane', () => {})).pane; }

// ---------------------------------------------------------------- page side: owners evaluated in the page
function hvacOwnerInPage(a) {
  const b = getUDBldg(a.pid, a.bid);
  const method = _hvlMethod[_hvlKey(a.pid, a.bid)] || 'thumb';
  const resolved = resolveHvacLoadData(a.pid, b);
  const est = computeHvacLoadEstimate(method, resolved, _hvlCaptureInputs(a.pid, method), parseInt(b.sqft) || 0);
  const fmt = (n) => (n >= 100 ? Math.round(n).toLocaleString() : n.toFixed(1));
  const wrap = document.getElementById('hvl-results-' + a.pid);
  const big = wrap ? [...wrap.querySelectorAll('div')].filter((d) => /font-size:22px/.test(d.getAttribute('style') || '')).map((d) => d.textContent.trim()) : [];
  const rows = {};
  wrap && wrap.querySelectorAll('tbody tr').forEach((tr) => { const t = [...tr.children].map((c) => c.textContent.trim()); if (t.length > 2) rows[t[0]] = t[t.length - 1]; });
  return { method, big, rows, exp: { kwh: fmt(est.totalKwh), kw: fmt(est.totalKw), gas: fmt(est.totalGas), tKwh: fmt(est.totalKwh), tKw: fmt(est.monthlyTotalKw ? est.monthlyTotalKw.reduce((s, v) => s + v, 0) : est.totalKw), tGas: fmt(est.totalGas) }, est: { totalKwh: est.totalKwh, hvacKwh: est.hvacKwh, nonHvacKwh: est.nonHvacKwh, totalKw: est.totalKw, hvacKw: est.hvacKw, nonHvacKw: est.nonHvacKw, totalGas: est.totalGas, hvacGasT: est.hvacGasT, nonHvacGas: est.nonHvacGas, method: est.method, monthly: !!est.monthly, coolMo: est.monthlyCoolKwh || null }, resolved: { source: resolved.source, kwh: resolved.kwh, kw: resolved.kw, therms: resolved.therms } };
}
function hvacLiveInPage(a) {
  const e = _hvlLive[_hvlKey(a.pid, a.bid)];
  const sum = (arr) => (arr || []).reduce((s, v) => s + v, 0);
  return e ? { method: e.method, hvacKwh: e.hvacKwh, nonHvacKwh: e.nonHvacKwh, totalKwh: e.totalKwh, hvacKw: e.hvacKw, nonHvacKw: e.nonHvacKw, totalKw: e.totalKw, hvacGasT: e.hvacGasT, nonHvacGas: e.nonHvacGas, totalGas: e.totalGas, monthly: !!e.monthly, coolAnnual: sum(e.monthlyCoolKwh), heatAnnual: sum(e.monthlyHeatKwh), billed: (function () { const r = resolveHvacLoadData(a.pid, getUDBldg(a.pid, a.bid)); return r.source === 'bills' ? { kwh: r.kwh, kw: r.kw, gas: r.therms } : null; })() } : null;
}
const dump = (S) => S.dump();

// ================================================================ PART A: HVAC Load Estimate
async function hvacRun(S) {
  const page = S.page;
  console.log('[S8a] HVAC Load Estimate (project A, two buildings; project C, nine buildings)');
  await fresh(S, prepBackup());
  const seedData = prepBackup();
  const hallElec = seedData['en_utility_' + seed.CUST.A].buildings[0].meters.find((m) => m.commodity === 'Electric');
  const hallGas = seedData['en_utility_' + seed.CUST.A].buildings[0].meters.find((m) => m.commodity === 'Gas');
  const hallProp = seedData['en_utility_' + seed.CUST.A].buildings[0].meters.find((m) => m.commodity === 'Propane');
  const sumOf = (m, f) => m.bills.filter((x) => x.start < '2026-01-01').reduce((s, x) => s + (+x[f] || 0), 0);
  const UK = 'en_utility_' + seed.CUST.A;

  // ---- 1 LOAD
  await S.takeWrites();
  S.errors.length = 0; S.pageErrors.length = 0;
  await openTab(S, PA, 'hvacload');
  const w0 = await S.takeWrites();
  check(w0.data.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, '1 LOAD HVAC Load Estimate tab: no data write, no console or page error (' + w0.data.map((w) => w.k).join(',') + S.errors.concat(S.pageErrors).join('|') + ')');
  const pane = await paneProblems(S);
  check(pane.length === 0, '1 LOAD HVAC tab: no error text on the page (' + pane.join(' | ') + ')');
  const pills = await page.evaluate(() => [...document.querySelectorAll('#hvl-container-' + _activeProjId + ' .ptpill')].map((b) => b.textContent.trim().replace(/\s+/g, ' ')));
  check(pills.length === 2 && /Synth Hall/.test(pills[0]) && /Synth Annex/.test(pills[1]), '1 LOAD two building pills on the tab (' + pills.join(' | ') + ')');

  // ---- 2 NUMBERS
  let o = await page.evaluate(hvacOwnerInPage, { pid: PA, bid: HALL });
  check(o.method === 'thumb' && o.big.length === 3 && o.big[0] === o.exp.kwh && o.big[1] === o.exp.kw && o.big[2] === o.exp.gas, '2 NUMBERS Rules of Thumb cards ' + JSON.stringify(o.big) + ' = owner computeHvacLoadEstimate ' + JSON.stringify([o.exp.kwh, o.exp.kw, o.exp.gas]));
  check(o.rows['Total kWh'] === o.exp.tKwh && o.rows['Total Natural Gas and Propane Therms'] === o.exp.tGas, '2 NUMBERS monthly table annual column Total kWh ' + o.rows['Total kWh'] + ' / Total Natural Gas and Propane ' + o.rows['Total Natural Gas and Propane Therms'] + ' = owner');
  check(near(o.resolved.kwh, sumOf(hallElec, 'kwh'), 0.01) && o.resolved.source === 'bills', '2 NUMBERS baseline kWh of the building ' + Math.round(o.resolved.kwh) + ' = sum of the 12 seed bills ' + Math.round(sumOf(hallElec, 'kwh')) + ' (source ' + o.resolved.source + ')');
  const gasSum = sumOf(hallGas, 'therms'), propGal = sumOf(hallProp, 'gallonsDelivered');
  const propTherms = o.resolved.therms - gasSum;
  const propFactor = await page.evaluate(() => convertUnit(1, 'Gallons', 'Therms', 'Propane')); // the one unit table
  check(Math.abs(propTherms - propGal * propFactor) <= 0.02 * propGal * propFactor, '2 NUMBERS baseline therms (propane is delivery-normalized by buildMoMap, so within 2 percent of the plain sum) ' + Math.round(o.resolved.therms) + ' = seed gas ' + Math.round(gasSum) + ' + propane ' + Math.round(propGal) + ' gal x ' + propFactor + ' therm per gal from the unit table convertUnit (' + propTherms.toFixed(1) + ' vs ' + (propGal * propFactor).toFixed(1) + ')');
  const roll = await page.evaluate((pid) => { const r = hvacLoadProjectRollup(pid); const n = (v) => Math.round(v).toLocaleString(); return { line: (document.getElementById('hvl-rollup-line-' + pid) || {}).textContent, exp: 'Heating and cooling: ' + n(r.hvacKwh) + ' kWh per year, ' + n(r.hvacGasT) + ' Therms per year', buildings: r.buildings, saved: r.saved }; }, PA);
  check(roll.line && roll.line.includes(roll.exp) && roll.buildings === 2 && roll.saved === 0, '2 NUMBERS project total line "' + (roll.line || '').slice(0, 120) + '" = owner hvacLoadProjectRollup (2 buildings, 0 saved)');

  // ---- 3 NO-EDIT SAVE. First Save with nothing stored: the estimate and the inputs are stored once.
  let r = await act(S, () => L(S, 'button:has-text("💾 Save")').click());
  let bad = only(r.diff, clean(UK), (p) => p === 'buildings[0].hvacLoad');
  check(!bad && r.errs.length === 0, '3 NO-EDIT first Save stores only buildings[0].hvacLoad of the selected building (' + (bad || showDiff(r.diff)) + ')');
  let st = await dump(S);
  const hall1 = st[UK].buildings[0].hvacLoad;
  check(hall1 && hall1.est && hall1.est.method === 'thumb' && near(hall1.est.totalKwh, o.est.totalKwh, 0.001) && near(hall1.est.hvacKwh, o.est.hvacKwh, 0.001) && near(hall1.est.totalGas, o.est.totalGas, 0.001) && hall1.inputs.thumb && Object.keys(hall1.inputs.thumb).length >= 5, '3 NO-EDIT stored estimate equals owner (total kWh ' + Math.round(hall1.est.totalKwh) + ', HVAC kWh ' + Math.round(hall1.est.hvacKwh) + ') and holds the five Rules of Thumb inputs');
  check(!st[UK].buildings[1].hvacLoad, '3 NO-EDIT the other building has no estimate (a Save writes the selected building only)');
  await sleep(15);
  r = await act(S, () => L(S, 'button:has-text("💾 Save")').click());
  bad = only(r.diff, clean(UK), (p) => p === 'buildings[0].hvacLoad.savedAt');
  check(!bad && r.errs.length === 0, '3 NO-EDIT second Save with no edit: only the savedAt stamp of the building moves (' + (bad || showDiff(r.diff)) + ')');
  const stamp = r.diff.length ? 'moved' : 'same';
  note('HVAC Save always writes a new savedAt (' + stamp + '); that is the stamp "Last saved" shows, by design');

  // ---- 4 ONE EDIT on the Rules of Thumb: HVAC % of kWh
  await S.takeWrites();
  await page.fill('#hvl-t-kwhPct-' + PA, '20');
  await page.waitForTimeout(400);
  const wTyping = await S.takeWrites();
  const unsaved = await page.evaluate((pid) => document.getElementById('hvl-unsaved-' + pid).style.display !== 'none', PA);
  check(wTyping.data.length === 0 && unsaved, '4 ONE EDIT typing 20 in HVAC % of kWh writes nothing and shows "Unsaved changes"');
  o = await page.evaluate(hvacOwnerInPage, { pid: PA, bid: HALL });
  check(o.big[0] === o.exp.kwh && o.exp.kwh === o.big[0], '4 ONE EDIT cards after the edit still equal the owner (' + o.big.join(' / ') + ')');
  const hvacPctShown = await page.evaluate((pid) => /HVAC 20\.0%/.test(document.getElementById('hvl-results-' + pid).innerText), PA);
  check(hvacPctShown, '4 ONE EDIT the result card shows HVAC 20.0% of kWh');
  const before = await dump(S);
  r = await act(S, () => L(S, 'button:has-text("💾 Save")').click());
  bad = only(r.diff, clean(UK), (p) => /^buildings\[0\]\.hvacLoad\.(savedAt|est\..+|inputs\.thumb\.(kwhPct|kwhPctOverride))$/.test(p));
  check(!bad && r.errs.length === 0, '4 ONE EDIT Save changes only the estimate, the stamp and the one input of building 0 (' + (bad || showDiff(r.diff)) + ')');
  st = await dump(S);
  const t0 = before[UK].buildings[0].hvacLoad.inputs.thumb, t1 = st[UK].buildings[0].hvacLoad.inputs.thumb;
  check(t1.kwhPct === '20' && t1.kwhPctOverride === true && t0.kwhPct !== '20' && t1.kwPct === t0.kwPct && t1.gasPct === t0.gasPct && t1.coolKwhPct === t0.coolKwhPct, '4 ONE EDIT stored kwhPct 20 with the override flag; kW %, gas % and cooling % unchanged (' + t0.kwhPct + ' -> ' + t1.kwhPct + ')');
  const live = await page.evaluate(hvacLiveInPage, { pid: PA, bid: HALL });
  check(near(st[UK].buildings[0].hvacLoad.est.hvacKwh, live.hvacKwh, 0.001) && near(live.hvacKwh, live.totalKwh * 0.2, 0.5), '4 ONE EDIT stored HVAC kWh ' + Math.round(live.hvacKwh) + ' = 20% of the total ' + Math.round(live.totalKwh));
  check(JSON.stringify(before.en_projects) === JSON.stringify(st.en_projects), '4 ONE EDIT en_projects byte-equal');

  // ---- 5 RELOAD
  await S.reload();
  await openTab(S, PA, 'hvacload');
  const rl = await page.evaluate((pid) => ({ v: document.getElementById('hvl-t-kwhPct-' + pid).value, saved: (document.getElementById('hvl-savedts-' + pid) || {}).textContent, roll: (document.getElementById('hvl-rollup-line-' + pid) || {}).textContent }), PA);
  check(rl.v === '20' && /Last saved/.test(rl.saved || '') && /1 of 2|2 of 2/.test(rl.roll || ''), '5 RELOAD HVAC % of kWh shows 20, "Last saved" is shown, the project total counts the saved building (' + (rl.saved || '').slice(0, 30) + ' | ' + (rl.roll || '').slice(0, 48) + ')');

  // ---- per-building: Annex first Save leaves Hall byte-equal
  const preAnnex = await dump(S);
  await L(S, '.ptpill:has-text("Synth Annex")').click();
  await page.waitForTimeout(700);
  o = await page.evaluate(hvacOwnerInPage, { pid: PA, bid: ANNEX });
  check(o.big.length === 3 && o.big[0] === o.exp.kwh && o.big[2] === o.exp.gas, '2 NUMBERS second building cards ' + JSON.stringify(o.big) + ' = owner');
  r = await act(S, () => L(S, 'button:has-text("💾 Save")').click());
  bad = only(r.diff, clean(UK), (p) => p === 'buildings[1].hvacLoad');
  check(!bad, '4 ONE EDIT first Save of the second building adds only buildings[1].hvacLoad (' + (bad || showDiff(r.diff)) + ')');
  st = await dump(S);
  const hallDiff = lib.jsonDiff(preAnnex[UK].buildings[0], st[UK].buildings[0]).filter((p) => !S.derivedRe.test(p));
  check(hallDiff.length === 0, '4 ONE EDIT the first building (its estimate, meters and bills) is equal after the second building was saved, apart from derived caches (' + hallDiff.slice(0, 3).join('; ') + ')');

  // ---- methods: Benchmark
  await L(S, '.ptpill:has-text("Synth Hall")').click();
  await page.waitForTimeout(600);
  await S.takeWrites();
  await L(S, 'button:has-text("Building Benchmark")').click();
  await page.waitForTimeout(600);
  let bm = await page.evaluate((pid) => ({ type: document.getElementById('hvl-b-type-' + pid).value, clim: document.getElementById('hvl-b-climate-' + pid).value, k: document.getElementById('hvl-b-kwhPct-' + pid).value, w: document.getElementById('hvl-b-kwPct-' + pid).value, g: document.getElementById('hvl-b-gasPct-' + pid).value, exp: HVAC_BENCHMARKS[document.getElementById('hvl-b-type-' + pid).value][document.getElementById('hvl-b-climate-' + pid).value] }), PA);
  check(+bm.k === bm.exp.kwhPct && +bm.w === bm.exp.kwPct && +bm.g === bm.exp.gasPct, '2 NUMBERS Benchmark ' + bm.type + ' zone ' + bm.clim + ' fills ' + bm.k + '/' + bm.w + '/' + bm.g + ' = owner HVAC_BENCHMARKS');
  const wMeth = await S.takeWrites();
  check(wMeth.data.length === 0, '3 NO-EDIT switching to Building Benchmark writes nothing');
  const optTypes = await page.evaluate((pid) => [...document.getElementById('hvl-b-type-' + pid).options].map((x) => x.value), PA);
  const newType = optTypes.find((t) => t !== bm.type && HVAC_BENCH_OK(t)) || optTypes[1];
  function HVAC_BENCH_OK() { return true; }
  await page.selectOption('#hvl-b-type-' + PA, newType);
  await page.waitForTimeout(500);
  bm = await page.evaluate((pid) => ({ type: document.getElementById('hvl-b-type-' + pid).value, clim: document.getElementById('hvl-b-climate-' + pid).value, k: document.getElementById('hvl-b-kwhPct-' + pid).value, exp: (HVAC_BENCHMARKS[document.getElementById('hvl-b-type-' + pid).value] || {})[document.getElementById('hvl-b-climate-' + pid).value] || (HVAC_BENCHMARKS[document.getElementById('hvl-b-type-' + pid).value] || {}).default }), PA);
  check(bm.exp && +bm.k === bm.exp.kwhPct, '2 NUMBERS Benchmark type "' + bm.type + '" fills HVAC % of kWh ' + bm.k + ' = owner HVAC_BENCHMARKS (' + (bm.exp && bm.exp.kwhPct) + ')');
  o = await page.evaluate(hvacOwnerInPage, { pid: PA, bid: HALL });
  check(o.method === 'benchmark' && o.big[0] === o.exp.kwh && o.big[2] === o.exp.gas, '2 NUMBERS Benchmark result cards ' + JSON.stringify(o.big) + ' = owner');
  const thumbBefore = (await dump(S))[UK].buildings[0].hvacLoad.inputs.thumb;
  r = await act(S, () => L(S, 'button:has-text("💾 Save")').click());
  bad = only(r.diff, clean(UK), (p) => /^buildings\[0\]\.hvacLoad\.(savedAt|est(\..+)?|inputs\.benchmark(\..+)?)$/.test(p));
  check(!bad, '4 ONE EDIT Benchmark Save changes only the estimate, the stamp and inputs.benchmark (' + (bad || showDiff(r.diff)) + ')');
  st = await dump(S);
  check(JSON.stringify(st[UK].buildings[0].hvacLoad.inputs.thumb) === JSON.stringify(thumbBefore) && st[UK].buildings[0].hvacLoad.est.method === 'benchmark' && st[UK].buildings[0].hvacLoad.inputs.benchmark.type === newType, '4 ONE EDIT the Rules of Thumb inputs stay stored; the saved method is benchmark with type ' + newType);

  // ---- methods: Nameplate
  await L(S, 'button:has-text("Nameplate Data")').click();
  await page.waitForTimeout(600);
  await page.fill('#hvl-n-coolTons-' + PA, '40');
  await page.waitForTimeout(500);
  o = await page.evaluate(hvacOwnerInPage, { pid: PA, bid: HALL });
  check(o.method === 'nameplate' && o.big[0] === o.exp.kwh && o.big[1] === o.exp.kw && o.big[2] === o.exp.gas, '2 NUMBERS Nameplate with 40 tons: cards ' + JSON.stringify(o.big) + ' = owner');
  const coolShown = await page.evaluate((pid) => { const e = _hvlLive[_hvlKey(pid, getUDBldgs(pid)[0].id)]; return e; }, PA).catch(() => null);
  r = await act(S, () => L(S, 'button:has-text("💾 Save")').click());
  bad = only(r.diff, clean(UK), (p) => /^buildings\[0\]\.hvacLoad\.(savedAt|est(\..+)?|inputs\.nameplate(\..+)?)$/.test(p));
  check(!bad, '4 ONE EDIT Nameplate Save changes only the estimate, the stamp and inputs.nameplate (' + (bad || showDiff(r.diff)) + ')');
  st = await dump(S);
  check(st[UK].buildings[0].hvacLoad.inputs.nameplate.coolTons === '40' && st[UK].buildings[0].hvacLoad.est.method === 'nameplate', '4 ONE EDIT stored Nameplate coolTons 40');

  // ---- methods: Reverse Utility Analysis (it saves on every edit, into p.hvacRevData of the project)
  await L(S, 'button:has-text("Reverse Utility Analysis")').click();
  await page.waitForTimeout(800);
  r = await act(S, () => L(S, 'button:has-text("+ Add Equipment")').click());
  bad = only(r.diff, 'en_projects', (p) => /^\[0\]\.hvacRevData(\.|\[|$)/.test(p));
  check(!bad && r.errs.length === 0, '4 ONE EDIT + Add Equipment (Reverse analysis saves on every edit) writes only en_projects[0].hvacRevData (' + (bad || showDiff(r.diff)) + ')');
  const eq0 = (await dump(S)).en_projects[0].hvacRevData[HALL].equipment;
  check(eq0.length === 1 && eq0[0].qty === 1 && eq0[0].units === 'kW', '4 ONE EDIT one equipment row stored (qty 1, units kW)');
  r = await act(S, () => L(S, 'button:has-text("💾 Save")').click());
  check(r.diff.length === 0 || !only(r.diff, 'en_projects', (p) => /hvacRevData/.test(p)), '3 NO-EDIT Reverse analysis Save with no edit changes nothing else (' + showDiff(r.diff) + ')');
  await S.reload();
  await openTab(S, PA, 'hvacload');
  const revOk = await page.evaluate((pid) => { const k = _hvlKey(pid, getUDBldgs(pid)[0].id); return (_hvlMethod[k] || 'thumb') + '|' + (getUDBldgs(pid)[0].hvacLoad.est.method); }, PA);
  check(/nameplate$/.test(revOk), '5 RELOAD the saved estimate method after the reverse edits is still nameplate (' + revOk + '); reverse edits live in hvacRevData');
  const revAfter = (await dump(S)).en_projects[0].hvacRevData[HALL].equipment.length;
  check(revAfter === 1, '5 RELOAD the reverse equipment row is stored (' + revAfter + ')');

  // ---- 6 OUTPUTS: Excel, Word, PDF of the Nameplate estimate (the saved method) from the real buttons
  await L(S, 'button:has-text("Nameplate Data")').click();
  await page.waitForTimeout(700);
  const lv = await page.evaluate(hvacLiveInPage, { pid: PA, bid: HALL });
  o = await page.evaluate(hvacOwnerInPage, { pid: PA, bid: HALL });
  check(lv && lv.method === 'nameplate' && o.big[0] === o.exp.kwh, '6 OUTPUTS screen before the exports: nameplate, total kWh card ' + o.big[0]);
  await S.takeWrites();
  const dl = async (sel) => {
    const dir = mkTmpDir('s8-dl-');
    try {
      const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), L(S, sel).click()]);
      const f = path.join(dir, 'x.dl');
      await d.saveAs(f);
      return { name: d.suggestedFilename(), buf: fs.readFileSync(f) };
    } finally { rmTmp(dir); }
  };
  const x = await dl('button[onclick^="hvacLoadExportXlsx"]');
  const zx = await JSZip.loadAsync(x.buf);
  const sst = zx.files['xl/sharedStrings.xml'] ? (await zx.files['xl/sharedStrings.xml'].async('string')).split('<si>').slice(1).map((s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')) : [];
  const wbx = await zx.files['xl/workbook.xml'].async('string');
  const sheetNames = [...wbx.matchAll(/<sheet [^>]*name="([^"]+)"/g)].map((m) => m[1]);
  const sheetRows = async (idx) => {
    const xml = await zx.files['xl/worksheets/sheet' + (idx + 1) + '.xml'].async('string');
    const rows = [];
    for (const rw of xml.matchAll(/<row [^>]*>(.*?)<\/row>/g)) {
      const cells = [];
      for (const c of rw[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>(.*?)<\/c>)/g)) {
        const v = /<v>(.*?)<\/v>/.exec(c[3] || '');
        const is = /<is><t[^>]*>(.*?)<\/t><\/is>/.exec(c[3] || '');
        cells.push(is ? is[1] : !v ? '' : /t="s"/.test(c[2]) ? sst[+v[1]] : /t="str"/.test(c[2]) ? v[1] : Number(v[1]));
      }
      rows.push(cells);
    }
    return rows;
  };
  check(/^HVAC Load Estimation - Synth Hall\.xlsx$/.test(x.name) && ['Summary', 'Inputs', 'Monthly Breakdown', 'Reconciliation'].every((n) => sheetNames.includes(n)), '6 OUTPUTS Excel file "' + x.name + '" has the sheets ' + sheetNames.join(', '));
  const sumRows = await sheetRows(sheetNames.indexOf('Summary'));
  const rowOf = (rows, label) => rows.find((r2) => r2[0] === label) || [];
  const rnd = Math.round;
  const eKwh = rowOf(sumRows, 'Electricity (kWh)'), eKw = rowOf(sumRows, 'Electric Demand (kW)'), eGas = rowOf(sumRows, 'Natural Gas and Propane (Therms)'); // the building has a gas meter and a propane meter
  check(eKwh[1] === rnd(lv.hvacKwh) && eKwh[2] === rnd(lv.nonHvacKwh) && eKwh[3] === rnd(lv.totalKwh), '6 OUTPUTS Excel Summary kWh row ' + JSON.stringify(eKwh.slice(1)) + ' = owner estimate ' + JSON.stringify([rnd(lv.hvacKwh), rnd(lv.nonHvacKwh), rnd(lv.totalKwh)]));
  check(eKw[3] === rnd(lv.totalKw * 10) / 10 && eKw[1] === rnd(lv.hvacKw * 10) / 10, '6 OUTPUTS Excel Summary kW row ' + JSON.stringify(eKw.slice(1)) + ' = owner (total ' + rnd(lv.totalKw * 10) / 10 + ')');
  check(eGas[1] === rnd(lv.hvacGasT) && eGas[3] === rnd(lv.totalGas), '6 OUTPUTS Excel Summary gas row ' + JSON.stringify(eGas.slice(1)) + ' = owner');
  check(String(eKwh[3]).replace(/\D/g, '') === o.big[0].replace(/\D/g, ''), '6 OUTPUTS Excel total kWh ' + eKwh[3] + ' = the screen card ' + o.big[0]);
  const mon = await sheetRows(sheetNames.indexOf('Monthly Breakdown'));
  const coolRow = rowOf(mon, 'Cooling Electricity (kWh)');
  check(coolRow.length === 14 && near(coolRow[13], rnd(lv.coolAnnual * 10) / 10, 0.11), '6 OUTPUTS Excel Monthly Breakdown cooling annual ' + coolRow[13] + ' = owner ' + rnd(lv.coolAnnual * 10) / 10);
  const rec = await sheetRows(sheetNames.indexOf('Reconciliation'));
  const recKwh = rowOf(rec, 'Electricity (kWh)');
  check(lv.billed && recKwh[2] === rnd(lv.billed.kwh) && recKwh[3] === recKwh[1] - recKwh[2], '6 OUTPUTS Excel Reconciliation billed kWh ' + recKwh[2] + ' = owner resolveHvacLoadData ' + rnd(lv.billed.kwh) + ', difference ' + recKwh[3]);
  const inRows = await sheetRows(sheetNames.indexOf('Inputs'));
  const coolInput = inRows.find((r2) => /ons/i.test(String(r2[0])) && /ool/i.test(String(r2[0]))) || [];
  check(String(coolInput[1]) === '40', '6 OUTPUTS Excel Inputs sheet holds the typed cooling tons 40 (row "' + coolInput[0] + '")');

  const wd = await dl('button[onclick^="hvacLoadExportWord"]');
  const zw = await JSZip.loadAsync(wd.buf);
  const docXml = await zw.files['word/document.xml'].async('string');
  const cellsText = [...docXml.matchAll(/<w:tc>(.*?)<\/w:tc>/g)].map((m) => [...m[1].matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((t) => t[1]).join('').replace(/&amp;/g, '&').trim());
  const rowAfter = (label, n) => { const i = cellsText.indexOf(label); return i < 0 ? [] : cellsText.slice(i + 1, i + 1 + n); };
  const f0 = (n) => Math.round(n).toLocaleString(), f1 = (n) => (Math.round(n * 10) / 10).toLocaleString();
  check(/^HVAC Load Estimation - Synth Hall.*\.docx$/.test(wd.name) || /\.docx$/.test(wd.name), '6 OUTPUTS Word file "' + wd.name + '"');
  check(JSON.stringify(rowAfter('Electricity (kWh)', 3)) === JSON.stringify([f0(lv.hvacKwh), f0(lv.nonHvacKwh), f0(lv.totalKwh)]), '6 OUTPUTS Word kWh row ' + JSON.stringify(rowAfter('Electricity (kWh)', 3)) + ' = owner ' + JSON.stringify([f0(lv.hvacKwh), f0(lv.nonHvacKwh), f0(lv.totalKwh)]));
  check(JSON.stringify(rowAfter('Electric Demand (kW)', 3)) === JSON.stringify([f1(lv.hvacKw), f1(lv.nonHvacKw), f1(lv.totalKw)]) && JSON.stringify(rowAfter('Natural Gas and Propane (Therms)', 3)) === JSON.stringify([f0(lv.hvacGasT), f0(lv.nonHvacGas), f0(lv.totalGas)]), '6 OUTPUTS Word kW row and gas row = owner');
  check(f0(lv.totalKwh).replace(/\D/g, '') === o.big[0].replace(/\D/g, ''), '6 OUTPUTS Word total kWh ' + f0(lv.totalKwh) + ' = the screen card ' + o.big[0]);
  const wRecon = rowAfter('Electricity (kWh)', 3);
  check(cellsText.includes('Billed Baseline') && cellsText.includes(f0(lv.billed.kwh)), '6 OUTPUTS Word Reconciliation holds the billed kWh ' + f0(lv.billed.kwh) + (wRecon.length ? '' : ''));

  const pd = await dl('button[onclick^="hvacLoadExportPdf"]');
  const pdfHead = pd.buf.slice(0, 5).toString();
  const pages = (pd.buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  check(pdfHead === '%PDF-' && pages >= 1 && /\.pdf$/.test(pd.name), '6 OUTPUTS PDF file "' + pd.name + '" is a PDF with ' + pages + ' page(s); its content is the same HTML table builder the Word file uses (checked above); the PDF holds a picture of it, so its numbers are not read as text');
  if (process.env.CH_S8_KEEP_PDF) fs.writeFileSync(process.env.CH_S8_KEEP_PDF, pd.buf);
  const wEx = await S.takeWrites();
  check(wEx.data.length === 0, '6 OUTPUTS the three exports write no data (' + wEx.data.map((w) => w.k).join(',') + ')');

  // ---- building select (more than eight buildings): project C
  await openTab(S, PC, 'hvacload');
  const sel = await page.evaluate((pid) => { const s = document.querySelector('#hvl-container-' + pid + ' select[aria-label="Building"]'); return s ? [...s.options].length : 0; }, PC);
  check(sel === 9, '1 LOAD nine buildings show a Building select with 9 options (' + sel + ')');
  await page.selectOption('#hvl-container-' + PC + ' select[aria-label="Building"]', 'bSynC9');
  await page.waitForTimeout(700);
  o = await page.evaluate(hvacOwnerInPage, { pid: PC, bid: 'bSynC9' });
  const c9 = (await dump(S))['en_utility_' + seed.CUST.C].buildings[8].meters[0].bills.filter((b) => b.start < '2026').reduce((s, b) => s + b.kwh, 0);
  check(o.big[0] === o.exp.kwh && near(o.resolved.kwh, c9, 0.01), '2 NUMBERS building 9 of 9 cards ' + JSON.stringify(o.big) + ' = owner; baseline kWh ' + Math.round(o.resolved.kwh) + ' = sum of its 12 seed bills ' + c9);
  const wSel = await S.takeWrites();
  check(wSel.data.length === 0, '1 LOAD choosing a building writes nothing');

  check(S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, '1 LOAD no console or page error in the whole HVAC run (' + S.loadErrors.concat(S.errors, S.pageErrors).slice(0, 2).join(' | ') + ')');
}

// ---------------------------------------------------------------- real-data pass, part a: the HVAC tab (read-only; counts only)
async function hvacReal(srv) {
  console.log('[S8a] real-data mode (throwaway profile; counts only): ' + path.basename(REAL));
  const S = await newApp('s8a-real', srv);
  try {
    const data = JSON.parse(fs.readFileSync(REAL, 'utf8'));
    await fresh(S, data);
    const ids = await S.page.evaluate(() => DB.get('en_projects', []).map((p) => p.id));
    const c = { projects: ids.length, withBuildings: 0, buildings: 0, numbersOk: 0, numbersBad: 0, noEditSaves: 0, saveDiffOk: 0, saveDiffOther: 0, withStored: 0, estChanged: 0, inputsAdded: 0 };
    const unsaved = [];
    for (const pid of ids) {
      const bl = await S.page.evaluate((id) => getUDBldgs(id).filter((b) => !isUnmatchedSentinelBldg(b) && resolveHvacLoadData(id, b).source !== 'none').map((b) => b.id), pid);
      if (!bl.length) continue;
      c.withBuildings++;
      await S.takeWrites();
      await S.page.evaluate((id) => { _hvlSelBldg[id] = null; }, pid);
      await openTab(S, pid, 'hvacload');
      const w = await S.takeWrites();
      if (w.data.length) unsaved.push('open wrote ' + w.data.map((x) => clean(x.k)).join(','));
      let n = 0;
      for (const bid of bl) {
        c.buildings++;
        await S.page.evaluate(([id, b]) => _hvlSelectBldg(id, b), [pid, bid]);
        await S.page.waitForTimeout(500);
        const o = await S.page.evaluate(hvacOwnerInPage, { pid, bid });
        const ok = o.big.length === 3 && o.big[0] === o.exp.kwh && o.big[1] === o.exp.kw && o.big[2] === o.exp.gas;
        if (ok) c.numbersOk++; else c.numbersBad++;
        if (++n <= 2) { // check 3 on the first two buildings of a project: Save with no edit
          const hadStored = await S.page.evaluate(([id, b]) => !!(getUDBldg(id, b).hvacLoad && getUDBldg(id, b).hvacLoad.est), [pid, bid]);
          if (hadStored) c.withStored++;
          const r = await act(S, () => L(S, 'button:has-text("💾 Save")').click());
          c.noEditSaves++;
          const okPaths = r.diff.every((x) => /^en_utility_/.test(clean(x.key).replace('en_utility__<id>', 'en_utility_')) || /^en_utility_/.test(clean(x.key))) && r.diff.every((x) => x.paths.every((p) => /^buildings\[\d+\]\.hvacLoad(\.savedAt|\.est(\..+)?|\.inputs(\..+)?)?(:|$)/.test(p) || /^buildings\[\d+\]\.hvacLoad:/.test(p)));
          if (okPaths) c.saveDiffOk++; else { c.saveDiffOther++; unsaved.push('save changed ' + showDiff(r.diff).slice(0, 120)); }
          // A stored estimate from an older save has no inputs and no stamp: Save adds them (undefined or null -> value). Its numbers (est) must not move.
          if (hadStored && r.diff.some((x) => x.paths.some((p) => /hvacLoad\.est/.test(p)))) { c.estChanged++; unsaved.push('a saved estimate changed on a no-edit Save: ' + r.diff.map((x) => x.paths.filter((p) => /hvacLoad\.est/.test(p)).slice(0, 2).join(';')).join('').slice(0, 120)); }
          if (hadStored && r.diff.some((x) => x.paths.some((p) => /hvacLoad\.inputs[^:]*: undefined -> /.test(p)))) c.inputsAdded++;
        }
      }
    }
    console.log('[S8a] real data: ' + JSON.stringify(c));
    check(c.projects > 0 && c.buildings > 0, 'real data: ' + c.projects + ' projects, ' + c.withBuildings + ' with HVAC data, ' + c.buildings + ' buildings opened');
    check(c.numbersBad === 0, 'real data: HVAC cards equal the owner for ' + c.numbersOk + ' of ' + c.buildings + ' buildings');
    check(c.estChanged === 0, 'real data: a no-edit Save moved no stored estimate number (' + c.withStored + ' stored estimates saved; ' + c.inputsAdded + ' had no stored inputs, so Save added them and the stamp) ' + unsaved.slice(0, 2).join(' | '));
  check(c.saveDiffOther === 0, 'real data: no-edit Save of ' + c.noEditSaves + ' buildings (' + c.withStored + ' with a stored estimate) changed only the building hvacLoad (' + unsaved.slice(0, 3).join(' | ') + ')');
    check(S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, 'real data: no console or page error (' + (S.loadErrors.length + S.errors.length + S.pageErrors.length) + ')');
    note('real data: ' + S.blockedRequests.length + ' request(s) to other hosts blocked (no live weather or network used)');
  } finally {
    await S.close();
  }
}

module.exports = { hvacRun, hvacReal, check, note, knownDefect, newApp, fresh, openTab, L, typeInto, act, showDiff, only, clean, sleep, usd0, stripVal, near, prepBackup, paneProblems, noWriteOrError, dump, PA, PB, PC, HALL, ANNEX, LIB, MB, IDX, REPO, REAL, SYNTH_ONLY, PART, T0, counts: () => ({ passed, failed }), JSZip, mkTmpDir, rmTmp, lib, seed };
