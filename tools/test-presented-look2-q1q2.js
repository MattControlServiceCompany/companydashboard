// tools/test-presented-look2-q1q2.js - gate test: the presented look prints the words, signs, dollars and tables of the presented documents (round 2, synthetic data).
// SYNTHETIC data only. Loads the REAL repo files into a vm sandbox (same loader as test-perf-table-equals-savings.js).
// Run: node tools/test-presented-look2-q1q2.js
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


const money2 = (html) => cells(html);
const printedFn = (obj) => 'function(k,c){return (' + JSON.stringify(obj) + ')[c];}';

// -- 1. A printed zero month prints "+0", "+0.0%" and "$0.00" in green; without presentedLook it prints no sign --
(function () {
  const sb = build(PROJ);
  sb.M = elecMeter();
  const opts = (look) => "{mode:'report', projId:1, bldgId:'b1', presentedLook:" + look + ", printed:" + printedFn({ baseline: 0, actual: 0, saved: 0, pct: 0, total_dollars: 0 }) + '}';
  const on = vm.runInContext('buildMeterPerfTableHTML(M, M.bills, true, ' + opts('true') + ')', sb).html;
  const off = vm.runInContext('buildMeterPerfTableHTML(M, M.bills, true, ' + opts('false') + ')', sb).html;
  const row = (html) => (cells(html).find((r) => /2025/.test(r[0] || '')) || []);
  const r1 = row(on);
  assert(r1.includes('+0') && r1.includes('+0.0%'), '1: presented zero month prints +0 and +0.0%, got ' + JSON.stringify(r1));
  assert(/\+0\.0%/.test(on) && /#1e8449[^>]*>\+0\.0%/.test(on), '1: the +0.0% cell is green');
  assert(!/\+0\.0%/.test(off), '1: without presentedLook no plus on a zero percent');
})();

// -- 2. Whole-dollar printed cells print whole dollars; cells with cents keep cents --
(function () {
  const sb = build(PROJ);
  sb.M = elecMeter();
  const call = (dollars) =>
    vm.runInContext("buildMeterPerfTableHTML(M, M.bills, true, {mode:'report', projId:1, bldgId:'b1', presentedLook:true, printed:" + printedFn({ baseline: 9000, actual: 8000, saved: 1000, pct: 11.1, total_dollars: dollars }) + '})', sb).html;
  const whole = call(-552);
  const cents = call(552.25);
  assert(/-\$552<|\u2212\$552</.test(whole) && !/\$552\.00/.test(whole), '2: whole-dollar cells print $552 with no cents');
  assert(/\$552\.25/.test(cents), '2: a cell with cents keeps its cents');
})();

// -- 3. Source checks of the report pages (each switch is on _rptPresentedLook) --
(function () {
  const eng = rd('app/report-engine.js');
  assert(/_dropSav \? _sorted\.slice\(\) : _sorted\.slice\(\)\.reverse\(\)/.test(eng), '3: the presented Monthly Cost Breakdown runs January to March; other tables stay newest first');
  assert(/_rptPresentedLook\(d\)\s*\?\s*onTrack \+ ' of ' \+ _nBldgs \+ _rptPluralize\(_nBldgs, ' building\{s\}'\) \+ ' exceeding expectations'/.test(eng), '3: the presented cover says exceeding expectations');
  assert(/'pct_of_baseline_spend', d\.totals\.savingsPct\)/.test(eng) && /of baseline spend\)\. '/.test(eng), '3: the presented cover says baseline spend and reads the printed percent');
  assert(/_rptPresentedLook\(d\) \? '' : _rptPresentedLineHTML\(_rptPresentedNoticeOf\(d, d\.period\.yearMonths/.test(eng), '3: the presented cover prints no presented-to-client line');
  assert(/'report_title'/.test(eng) && /'gauge_eui_label'/.test(eng), '3: the cover title and the EUI gauge label come from record cells');
  assert(/_rptPresentedLook\(d\) \|\| _rptEnergyResultPositive\(d\)/.test(eng), '3: (unchanged) the cover energy sentence');
  assert(/b\.status === 'no_data' \|\| b\.status === 'no_contract' \|\| _rptPresentedLook\(d\) \? _rptResultVar\(_res, true\)/.test(eng), '3: a presented status card percent has the colour of its status');
  assert(/' Review recommended\.'/.test(eng) && /_belowPrinted !== null \? ' Review recommended\.'/.test(eng), '3: the printed below-target sentence ends with Review recommended.');
  assert(/_rankTrend/.test(eng) && /'<th style="font-size:12px">Trend<\/th>'/.test(eng), '3: the presented rankings table has a Trend column');
  assert(/_obsPrinted/.test(eng) && /'recommendation'/.test(eng) && /'lead'/.test(eng) && /'summary'/.test(eng), '3: the presented observations page reads summary, lead and recommendation cells');
  assert(/_obsBasis = _uq \|\| _obsPrinted \|\| !_rptHasContract\(d\) \? '' : _rptQNote\(_rptPctBasisText\(d, 'period'\)\)/.test(eng), '3: the presented observations page prints no percent-basis line');
  assert(!/current costs at|performing at/.test(eng), '3: no presented sentence is a literal in the engine (the words come from record cells)');
})();

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
