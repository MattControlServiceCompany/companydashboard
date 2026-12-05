// tools/test-presented-look-q1q2.js - gate test: the presented look prints only the columns the record has cells for (synthetic data).
// SYNTHETIC data only. Loads the REAL repo files into a vm sandbox (same loader as test-perf-table-equals-savings.js).
// Run: node tools/test-presented-look-q1q2.js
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
  ].join('\n');
  const files = [
    'lib/formatting.js',
    'lib/date-helpers.js',
    'computations/regression.js',
    'computations/rates.js',
    'computations/normalization.js',
    'computations/csc.js',
    'computations/savings.js',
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



function elecMeter() {
  const bills = [];
  const ok = { totalKwhRate: '0.08000', demandKW: '100', billedKW: '100', kwCost: '500', totalKwRate: '5' };
  for (let m = 1; m <= 12; m++) bills.push(mb(2024, m, Object.assign({ kwh: '10000', totalCost: '1000', kwhCost: '800' }, ok)));
  for (let m = 1; m <= 3; m++) bills.push(mb(2025, m, Object.assign({ kwh: '8000', totalCost: '700', kwhCost: '640' }, ok)));
  return { id: 'e1', commodity: 'Electric', inclusive: true, bills, baseline: { months: blMonths(2024) } };
}
const heads = (html) => (cells(html)[0] || []).map((s) => s.replace(/\u00a0/g, ' ').trim());
const run = (sb, opts) => ev(sb, "buildMeterPerfTableHTML(M, M.bills, true, " + JSON.stringify(opts) + ")");

// -- 1. A record with the five printed columns: five columns plus Total, no Days, no rate, no kW columns --
(function () {
  const sb = build(PROJ);
  sb.M = elecMeter();
  const hh = vm.runInContext(
    "buildMeterPerfTableHTML(M, M.bills, true, {mode:'report', projId:1, bldgId:'b1', presentedLook:true, printed:function(k,c){return {baseline:9000,actual:8000,saved:1000,pct:11.1,total_dollars:100}[c];}})",
    sb,
  );
  const hd = heads(hh.html);
  assert(hd.length === 6, '1: six header cells (Month + 4 + Total), got ' + hd.length + ' ' + JSON.stringify(hd));
  assert(!hd.some((x) => /^Days/i.test(x)), '1: no Days column when the record has no days cells');
  assert(!/\$\/kWh|kW/i.test(hd.join(' ')), '1: no rate or kW column when the record has none');
  assert(/<colgroup>/.test(hh.html) && /rpt-mp-dense/.test(hh.html), '1: fixed widths and the dense class');
})();

// -- 2. A record with every column: the document heads, 4 decimals for kW, 5 for $/kWh, 2 for $/kW --
(function () {
  const sb = build(PROJ);
  sb.M = elecMeter();
  const hh = vm.runInContext(
    "buildMeterPerfTableHTML(M, M.bills, true, {mode:'report', projId:1, bldgId:'b1', presentedLook:true, printed:function(k,c){return {days:30,baseline:9000,actual:8000,saved:1000,pct:11.1,per_kwh:0.054321,kwh_sav_dollars:50.5,bl_kw:120.12345,act_kw:110.5,bld_kw:100,per_kw:12.345,kw_sav_dollars:20,total_dollars:70.5}[c];}})",
    sb,
  );
  const hd = heads(hh.html);
  assert(hd.includes('BL&nbsp;KW') && hd.includes('ACT&nbsp;KW') && hd.includes('BLD&nbsp;KW'), '2: kW heads BL KW / ACT KW / BLD KW, got ' + JSON.stringify(hd));
  assert(hd.includes('Total $') && hd.some((x) => /Days/i.test(x)), '2: Days and TOTAL $ present');
  assert(/\$0\.05432/.test(hh.html), '2: $/kWh at 5 decimals');
  assert(/120\.1235|120\.1234/.test(hh.html), '2: BL kW at 4 decimals');
  assert(/\$12\.35|\$12\.34/.test(hh.html), '2: $/kW at 2 decimals');
  assert(hd.length === 14, '2: fourteen columns, got ' + hd.length);
})();

// -- 3. Without presentedLook the table is the same as before (no colgroup, no dense class) --
(function () {
  const sb = build(PROJ);
  sb.M = elecMeter();
  const hh = run(sb, { mode: 'report', projId: 1, bldgId: 'b1' });
  assert(!/<colgroup>/.test(hh.html) && !/rpt-mp-dense/.test(hh.html), '3: no presented widths without presentedLook');
})();

// -- 4. report-engine and report-printed carry the Q1/Q2 presented-look fixes --
(function () {
  const eng = rd('app/report-engine.js'), prt = rd('app/report-printed.js');
  assert(/presentedLook: _rptPresentedLook\(d\)/.test(eng), '4: the meter table call passes presentedLook');
  assert(/_rptPresentedExtraBuildings\(d\)/.test(eng), '4: the financial and EUI pages add the printed extra buildings');
  assert(/below_target_count/.test(eng), '4: the below-target sentence reads the printed count');
  assert(/pm10_oz/.test(prt) && /voc_oz/.test(prt) && /co_oz/.test(prt), '4: the printed PM10, VOC and CO cells reach the pollutant lines');
})();

// -- 5. _rptPresentedExtraBuildings: a printed building not in d.buildings gets a row; no presented look: none --
(function () {
  const sb = { console };
  vm.createContext(sb);
  const eng = rd('app/report-engine.js'), prt = rd('app/report-printed.js'), sav = rd('computations/savings.js');
  const fnFrom = (code, n) => {
    const m = new RegExp('function ' + n + '\\s*\\(').exec(code);
    let i = code.indexOf('{', code.indexOf(')', m.index)), d = 0, j = i;
    for (; j < code.length; j++) { if (code[j] === '{') d++; else if (code[j] === '}' && --d === 0) break; }
    return code.slice(m.index, j + 1);
  };
  const code = [
    'var _RPT_PRINTED_STATUS = { "On Track": "on_track", "Near Target": "near_target", "Below Target": "below_target" };',
    fnFrom(sav, 'presentedPrintedKey'),
    fnFrom(sav, 'getPresentedPrintedValue'),
    fnFrom(prt, '_rptPV'),
    fnFrom(prt, '_rptPVn'),
    fnFrom(eng, '_rptUnpresentedQuarter'),
    fnFrom(prt, '_rptPresentedLook'),
    fnFrom(prt, '_rptPresentedExtraBuildings'),
  ].join('\n');
  vm.runInContext(code, sb);
  const printed = {
    'building table|b9|||name': 'Annex',
    'building table|b9|||sqft': 100,
    'building table|b9|||baseline_cost': 50,
    'building table|b9|||actual_cost': 40,
    'building table|b9|||savings': 10,
    'building table|b9|||pct': 20,
    'building table|b9|||status': 'Below Target',
    'building table|b1|||name': 'Main',
    'eui rankings|b9|||current_eui': 30,
  };
  sb.d1 = { period: { type: 'quarterly' }, project: { id: 1 }, printed, printedLayout: null, buildings: [{ id: 'b1' }] };
  sb.d2 = { period: { type: 'quarterly' }, project: { id: 1 }, printed, printedLayout: 'quarterly-2026-11', buildings: [{ id: 'b1' }] };
  const r = vm.runInContext('_rptPresentedExtraBuildings(d1)', sb);
  assert(r.length === 1 && r[0].id === 'b9' && r[0].name === 'Annex', '5: one extra building (b9), b1 is already in the report');
  assert(r[0].status === 'below_target' && r[0].savings === 10 && r[0].eui.current === 30, '5: status, savings and EUI come from the printed cells');
  assert(vm.runInContext('_rptPresentedExtraBuildings(d2)', sb).length === 0, '5: the quarterly layout record adds none');
})();

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
