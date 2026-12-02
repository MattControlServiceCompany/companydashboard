#!/usr/bin/env node
// tools/test-units-saved-owner.js - 2026-12-01. SYNTHETIC data only (no client data).
// Units saved (kWh, therms, gallons) have ONE owner: getMeterSavings unitsByYM (computations/savings.js), zero in a month with no rate.
// lib/perf-table.js and app/report-engine.js read it; they never figure baseline minus actual themselves.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.join(__dirname, '..');
let passed = 0,
  failed = 0;
function assert(cond, msg) {
  if (cond) passed++;
  else {
    failed++;
    console.log('  FAIL: ' + msg);
  }
}
const near = (a, b, tol) => Math.abs(a - b) <= (tol == null ? 0.005 : tol);

function loadFn(file, fnName) {
  const src = fs.readFileSync(file, 'utf8');
  const m = new RegExp('function ' + fnName + '\\s*\\(').exec(src);
  if (!m) throw new Error('not found: ' + fnName);
  let p = src.indexOf('(', m.index),
    d = 0,
    e = p;
  for (; e < src.length; e++) {
    if (src[e] === '(') d++;
    else if (src[e] === ')' && --d === 0) break;
  }
  let i = src.indexOf('{', e);
  d = 0;
  let j = i;
  for (; j < src.length; j++) {
    if (src[j] === '{') d++;
    else if (src[j] === '}' && --d === 0) break;
  }
  return src.slice(m.index, j + 1);
}
const rd = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const rdOpt = (rel) => (fs.existsSync(path.join(REPO, rel)) ? rd(rel) : '');

function build(projects) {
  const sb = { console };
  sb.window = sb;
  vm.createContext(sb);
  const pre = [
    'var projects = ' + JSON.stringify(projects) + ';',
    'var udSelProjId = 1;',
    'var _bldg = { id: "b1", meters: [] };',
    'var __store = {}; function sget(k, d){ return k in __store ? __store[k] : d; }',
    'function sset(k, v){ __store[k] = v; }',
    'function getWeatherFingerprint(){return 0;} function getWeatherForBuilding(){ return { byYm: null, cache: [] }; }',
    'function getUDBldg(){ return _bldg; }',
    'function _rptUnit(s){ return s; }',
    loadFn(REPO + '/app/utility-data.js', '_fixISO'),
    loadFn(REPO + '/app/utility-data.js', '_parseISO'),
    loadFn(REPO + '/app/utility-data.js', 'calcDays'),
    loadFn(REPO + '/app/utility-data.js', 'fmtDate'),
    loadFn(REPO + '/app/core.js', '_dashGetBaselineBills'),
    loadFn(REPO + '/app/utility-data.js', '_udProjBaselineMonthsFallback'),
    'function getUDBldgs(){ return [_bldg]; }',
  ].join('\n');
  const files = [
    'lib/formatting.js',
    'lib/date-helpers.js',
    'computations/regression.js',
    'computations/rates.js',
    'computations/normalization.js',
    'computations/csc.js',
    'computations/savings.js',
    'computations/bill-flags.js',
    'lib/perf-table.js',
  ];
  vm.runInContext([pre].concat(files.map(rd)).join('\n\n'), sb);
  return sb;
}
const ev = (sb, e) => vm.runInContext(e, sb);
const ld = (y, m) => new Date(y, m, 0).getDate();
const p2 = (n) => String(n).padStart(2, '0');
const mb = (y, m, f) => Object.assign({ start: y + '-' + p2(m) + '-01', end: y + '-' + p2(m) + '-' + p2(ld(y, m)) }, f);
const blMonths = (y) => Array.from({ length: 12 }, (_, i) => y + '-' + p2(i + 1));
const PROJ = [{ id: 1, sa: 'SA-1', contractType: 'fixedProject', name: 'T' }];
// parse table cells of every <tr>
const cells = (html) =>
  [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map((r) =>
    [...r[1].matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/gs)].map((c) => c[1].replace(/<[^>]+>/g, '')),
  );
const money = (s) => {
  const neg = /\u2212|-/.test(s);
  const v = parseFloat(s.replace(/[^0-9.]/g, ''));
  return isNaN(v) ? NaN : neg ? -v : v;
};
const sumOf = (o) => Object.values(o).reduce((a, b) => a + b, 0);


const d = (y, m, day) => y + '-' + String(m).padStart(2, '0') + '-' + String(day).padStart(2, '0');
const baseMonths = [];
for (let m = 2; m <= 12; m++) baseMonths.push('2024-' + String(m).padStart(2, '0'));
baseMonths.push('2025-01');

// propane: 2025-02 and 2025-03 have no delivery (zero-fill months, no rate of their own); 2025-01 and 2025-04 are complete at $2.30/gal.
const sb = build(PROJ);
const bills = [];
for (let m = 1; m <= 12; m++) bills.push({ start: d(2024, m, 15), end: d(2024, m, 15), gallonsDelivered: '100', totalCost: '230', totalPropaneRate: '2.00000' });
bills.push({ start: d(2025, 1, 15), end: d(2025, 1, 15), gallonsDelivered: '60', totalCost: '138', totalPropaneRate: '2.00000' });
bills.push({ start: d(2025, 4, 15), end: d(2025, 4, 15), gallonsDelivered: '60', totalCost: '138', totalPropaneRate: '2.00000' });
sb.M = { id: 'p1', commodity: 'Propane', inclusive: true, bills, baseline: { months: baseMonths } };
const s = ev(sb, "getMeterSavings(M, M.bills, true, 1, 'b1')");
const p = ev(sb, "buildMeterPerfTableHTML(M, M.bills, true, {mode:'tab', projId:1, bldgId:'b1'})");
assert(p.rows.length >= 3, 'propane table has rows, got ' + p.rows.length);
p.rows.forEach((r) => {
  const own = (s.unitsByYM[r.ym] || {}).gallons || 0;
  const srow = s.rows.find((x) => x.ym === r.ym);
  assert(near(r.sav, srow.expUsage - srow.actUsage, 1e-9), 'propane ' + r.ym + ': perf table units (' + r.sav + ') = baseline minus actual of the row field unitsSaved (' + srow.unitsSaved + ')');
  if (own !== 0) assert(near(r.sav, own, 1e-9), 'propane ' + r.ym + ': where a rate books units, perf table units = unitsByYM gallons (' + own + ')');
});
const apr = p.rows.find((r) => r.ym === '2025-04');
assert(apr && apr.sav !== 0 && apr.savings !== 0, 'complete propane month has units and dollars, got ' + (apr && apr.sav));

// propane with NO rate on any bill (no cost, no price): every month is rate-incomplete, so 0 units and $0
const su = build(PROJ);
const ubills = [];
for (let m = 1; m <= 12; m++) ubills.push({ start: d(2024, m, 15), end: d(2024, m, 15), gallonsDelivered: '100', totalCost: '0' });
ubills.push({ start: d(2025, 1, 15), end: d(2025, 1, 15), gallonsDelivered: '60', totalCost: '0' });
ubills.push({ start: d(2025, 2, 15), end: d(2025, 2, 15), gallonsDelivered: '60', totalCost: '0' });
su.M = { id: 'p2', commodity: 'Propane', inclusive: true, bills: ubills, baseline: { months: baseMonths } };
const us = ev(su, "getMeterSavings(M, M.bills, true, 1, 'b1')");
const up = ev(su, "buildMeterPerfTableHTML(M, M.bills, true, {mode:'tab', projId:1, bldgId:'b1'})");
assert(up.rows.length >= 2, 'no-rate propane table has rows, got ' + up.rows.length);
up.rows.forEach((r) => {
  assert(near(r.savings, 0), 'rate-incomplete propane month ' + r.ym + ' gives $0, got ' + r.savings);
  const urow = us.rows.find((x) => x.ym === r.ym);
  assert(Math.abs(r.sav) > 1 && near(r.sav, urow.expUsage - urow.actUsage, 1e-9), 'rate-incomplete propane month ' + r.ym + ' still shows the physical units saved (' + r.sav + ') = expUsage - actUsage');
  assert((us.unitsByYM[r.ym] || {}).gallons === 0 || !us.unitsByYM[r.ym], 'booked unitsByYM stays 0 without a rate');
});

// gas: units = unitsByYM therms
const sg = build(PROJ);
const gbills = [];
for (let m = 1; m <= 12; m++) gbills.push(Object.assign({ start: d(2024, m, 1), end: d(2024, m, 28) }, { naturalGasTherms: '100', gasCharge: '100', totalGasRate: '1.00000', totalCost: '110' }));
for (let m = 1; m <= 3; m++) gbills.push(Object.assign({ start: d(2025, m, 1), end: d(2025, m, 28) }, { naturalGasTherms: '50', gasCharge: '50', totalGasRate: '1.00000', totalCost: '55' }));
sg.M = { id: 'g1', commodity: 'Gas', inclusive: true, bills: gbills, baseline: { months: baseMonths.slice(0).map((x, i) => (i < 12 ? '2024-' + String(i + 1).padStart(2, '0') : x)).slice(0, 12) } };
const gs = ev(sg, "getMeterSavings(M, M.bills, true, 1, 'b1')");
const gp = ev(sg, "buildMeterPerfTableHTML(M, M.bills, true, {mode:'tab', projId:1, bldgId:'b1'})");
assert(gp.rows.length === 3, 'gas table has 3 rows, got ' + gp.rows.length);
gp.rows.forEach((r) => assert(near(r.sav, gs.unitsByYM[r.ym].therms, 1e-9), 'gas ' + r.ym + ': perf table therms = unitsByYM therms'));


// Meter Performance table, site tab: the "Billed kW (as printed)" column holds the bills' billedKW (not the Actual kW the savings use);
// it is hidden when it equals Actual kW in every row.
{
  const se = build(PROJ);
  const mkE = (y, m, billed, actual, kwh) => Object.assign({ start: d(y, m, 1), end: d(y, m, 28) }, { kwh: String(kwh), kwhCost: String(kwh * 0.08), totalKwhRate: '0.08000', totalCost: String(kwh * 0.08), demandKW: String(actual), billedKW: String(billed), kwCost: '500', totalKwRate: '5' });
  const ebills = [];
  for (let m = 1; m <= 12; m++) ebills.push(mkE(2024, m, 200, 157, 10000));
  ebills.push(mkE(2025, 1, 200, 157.2, 9000));
  ebills.push(mkE(2025, 2, 190, 161.9, 9000));
  se.M = { id: 'e1', commodity: 'Electric', inclusive: true, bills: ebills, baseline: { months: baseMonths.slice(0, 11).concat(['2025-01']).map((x, i) => (i < 12 ? '2024-' + String(i + 1).padStart(2, '0') : x)).slice(0, 12) } };
  const ep = ev(se, "buildMeterPerfTableHTML(M, M.bills, true, {mode:'tab', projId:1, bldgId:'b1'})");
  assert(/Billed kW \(as printed\)/.test(ep.html), 'site tab: the column header is "Billed kW (as printed)"');
  const printed = { '2025-01': 200, '2025-02': 190 };
  ep.rows.forEach((r) => assert(r.bilKW === printed[r.ym], 'site tab ' + r.ym + ': column value (' + r.bilKW + ') = the bill billedKW (' + printed[r.ym] + ')'));
  const epr = ev(se, "buildMeterPerfTableHTML(M, M.bills, true, {mode:'report', projId:1, bldgId:'b1'})");
  assert(!/Billed kW \(as printed\)/.test(epr.html), 'report: no "Billed kW (as printed)" column');
  epr.rows.forEach((r) => assert(Math.abs(r.bilKW - (r.ym === '2025-01' ? 157.2 : 161.9)) < 0.06, 'report ' + r.ym + ': Actual kW column = demandKW (' + r.bilKW + ')'));
  // billed = actual in every row: the column is hidden
  const se2 = build(PROJ);
  const same = ebills.map((b) => Object.assign({}, b, { billedKW: b.demandKW }));
  se2.M = { id: 'e2', commodity: 'Electric', inclusive: true, bills: same, baseline: se.M.baseline };
  const ep2 = ev(se2, "buildMeterPerfTableHTML(M, M.bills, true, {mode:'tab', projId:1, bldgId:'b1'})");
  assert(!/Billed kW \(as printed\)/.test(ep2.html), 'site tab: column hidden when Billed kW equals Actual kW in every row');
}

// no contract: dollars are 0 and nothing is booked, but the units saved are the physical units (expUsage - savUsage)
const sn = build([{ id: 1, name: 'T' }]);
sn.M = { id: 'g1', commodity: 'Gas', inclusive: true, bills: gbills, baseline: { months: sg.M.baseline.months } };
const np = ev(sn, "buildMeterPerfTableHTML(M, M.bills, true, {mode:'tab', projId:1, bldgId:'b1'})");
const nsr = ev(sn, "getMeterSavings(M, M.bills, true, 1, 'b1')");
assert(np.rows.every((r) => r.savings === 0), 'no contract: dollars are 0');
assert(np.rows.every((r) => Math.abs(r.sav) > 1 && near(r.sav, nsr.rows.find((x) => x.ym === r.ym).expUsage - nsr.rows.find((x) => x.ym === r.ym).actUsage, 1e-9)), 'no contract: units saved are nonzero and equal expUsage - actUsage');
assert(Object.keys(nsr.unitsByYM || {}).length === 0, 'no contract: nothing booked in unitsByYM');

// water meter: units saved (kgal) are the physical units, equal expUsage - actUsage, nonzero
{
  const sw = build(PROJ);
  const wb = [];
  for (let m = 1; m <= 12; m++) wb.push(Object.assign({ start: d(2024, m, 1), end: d(2024, m, 28) }, { waterUsage: '10', totalCost: '100' }));
  for (let m = 1; m <= 3; m++) wb.push(Object.assign({ start: d(2025, m, 1), end: d(2025, m, 28) }, { waterUsage: '6', totalCost: '60' }));
  sw.M = { id: 'w1', commodity: 'Water', inclusive: true, bills: wb, baseline: { months: blMonths(2024) } };
  const wr = ev(sw, "getMeterSavings(M, M.bills, true, 1, 'b1')");
  const wp = ev(sw, "buildMeterPerfTableHTML(M, M.bills, true, {mode:'tab', projId:1, bldgId:'b1'})");
  assert(wp.rows.length === 3, 'water table has 3 rows, got ' + wp.rows.length);
  wp.rows.forEach((r) => {
    const x = wr.rows.find((q) => q.ym === r.ym);
    assert(Math.abs(r.sav) > 0.5 && near(r.sav, x.expUsage - x.actUsage, 1e-9), 'water ' + r.ym + ': units saved (' + r.sav + ') nonzero and = expUsage - actUsage');
  });
}

// source: report-engine reads unitsByYM, never expUsage - actual for the units saved
const re = fs.readFileSync(path.join(REPO, 'app/report-engine.js'), 'utf8');
assert(!/(kwhSaved|galSaved|thermsSaved) \+= expUsage/.test(re), 'report-engine does not figure units saved as baseline minus actual');
assert(/_savUnits = \(meterSav\.unitsByYM/.test(re), 'report-engine reads meterSav.unitsByYM');
const pt = fs.readFileSync(path.join(REPO, 'lib/perf-table.js'), 'utf8');
assert(!/r\.expUsage - r\.actUsage/.test(pt), 'perf-table does not figure units saved as baseline minus actual');

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
