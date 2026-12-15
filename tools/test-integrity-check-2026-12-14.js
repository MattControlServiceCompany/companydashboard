// tools/test-integrity-check-2026-12-14.js - the Integrity Check (computations/integrity-check.js, backlog 2ddfebd0).
// Run: node tools/test-integrity-check-2026-12-14.js   (exit 0 = all pass)
// SYNTHETIC data only (fake ids, no client names). Loads the REAL repo files into a vm sandbox.
//   1. clean data: every check matches, every group has rows, summary line "All N checks match";
//   2. a seeded wrong SHOWN value in each display path is flagged with both values and the owner function;
//   3. a presented (frozen) figure that differs from a recompute is "frozen" (information), never "mismatch";
//   4. a presented figure that the site no longer shows IS a mismatch;
//   5. the check never writes: nothing is saved, no meter changes, and an unfrozen contract meter stops the run instead of being frozen.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.join(__dirname, '..');
let passed = 0,
  failed = 0;
function ok(cond, msg) {
  if (cond) passed++;
  else {
    failed++;
    console.log('  FAIL: ' + msg);
  }
}
const rd = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');

// Cut one named function out of a file (the same helper the other synthetic tests use).
function loadFn(file, fnName) {
  const src = fs.readFileSync(file, 'utf8');
  const m = new RegExp('function ' + fnName + '\\s*\\(').exec(src);
  if (!m) throw new Error('not found: ' + fnName);
  let d = 0,
    e = src.indexOf('(', m.index);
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

const ld = (y, m) => new Date(y, m, 0).getDate();
const p2 = (n) => String(n).padStart(2, '0');
const mb = (y, m, f) => Object.assign({ start: y + '-' + p2(m) + '-01', end: y + '-' + p2(m) + '-' + p2(ld(y, m)) }, f);
const blMonths = (y) => Array.from({ length: 12 }, (_, i) => y + '-' + p2(i + 1));
const ELEC_OK = { totalKwhRate: '0.08000', demandKW: '100', billedKW: '100', kwCost: '500', totalKwRate: '5' };

function gasMeter(id) {
  const bills = [];
  for (let m = 1; m <= 12; m++) bills.push(mb(2024, m, { naturalGasTherms: '100', gasCharge: '100', totalGasRate: '1.00000', totalCost: '110' }));
  for (let m = 1; m <= 6; m++) bills.push(mb(2025, m, { naturalGasTherms: '50', gasCharge: '50', totalGasRate: '1.00000', totalCost: '55' }));
  return { id, commodity: 'Gas', name: 'G', inclusive: true, bills, baseline: { months: blMonths(2024) } };
}
function elecMeter(id) {
  const bills = [];
  for (let m = 1; m <= 12; m++) bills.push(mb(2024, m, Object.assign({ kwh: '10000', totalCost: '1000', kwhCost: '800' }, ELEC_OK)));
  for (let m = 1; m <= 6; m++) bills.push(mb(2025, m, Object.assign({ kwh: '8000', totalCost: '800', kwhCost: '640' }, ELEC_OK)));
  return { id, commodity: 'Electric', name: 'E', inclusive: true, bills, baseline: { months: blMonths(2024) } };
}

// A fresh sandbox with two projects: 1 (contract, meters stored) and 2 (contract, one meter never stored).
function build() {
  const sb = { console };
  sb.window = sb;
  vm.createContext(sb);
  const bldgs = { 1: [{ id: 'b1', name: 'Building One', meters: [elecMeter('e1'), gasMeter('g1')] }], 2: [{ id: 'b2', name: 'Building Two', meters: [gasMeter('g2')] }] };
  const pre = [
    'var projects = ' + JSON.stringify([
      { id: 1, sa: 'SA-1', name: 'P1', contractType: 'sharedSavings', cscCompensation: 60 },
      { id: 2, sa: 'SA-2', name: 'P2', contractType: 'sharedSavings', cscCompensation: 60 },
    ]) + ';',
    'var udSelProjId = 1;',
    'var __bldgs = ' + JSON.stringify(bldgs) + ';',
    'var __store = {}; var __writes = 0; function sget(k, d){ return k in __store ? __store[k] : d; }',
    'function sset(k, v){ __writes++; __store[k] = v; }',
    'function getUDBldgs(pid){ return __bldgs[pid] || []; }',
    'function isBaselineExcluded(){ return false; }',
    'function isCalcCommodity(){ return true; }',
    'var DELIVERY_COMMODITIES = new Set(["Propane"]);',
    'function getWeatherFingerprint(){return 0;} function getWeatherForBuilding(){ return { byYm: null, cache: [] }; }',
    'function getUDBldg(pid, bid){ return (__bldgs[pid]||[]).find(function(b){return b.id===bid;}) || { id: bid, meters: [] }; }',
    'function _rptUnit(s){ return s; }',
    'function _escHtml(s){ return String(s); }',
    loadFn(REPO + '/app/utility-data.js', '_fixISO'),
    loadFn(REPO + '/app/utility-data.js', '_parseISO'),
    loadFn(REPO + '/app/utility-data.js', 'calcDays'),
    loadFn(REPO + '/app/utility-data.js', 'fmtDate'),
    loadFn(REPO + '/app/core.js', '_dashGetBaselineBills'),
    loadFn(REPO + '/app/utility-data.js', '_udProjBaselineMonthsFallback'),
    loadFn(REPO + '/app/report-engine.js', '_rptMeterEligible'),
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
    'computations/report-data.js',
    'lib/perf-table.js',
    'computations/integrity-check.js',
  ];
  vm.runInContext([pre].concat(files.map(rd)).join('\n\n'), sb);
  return sb;
}
const ev = (sb, e) => vm.runInContext(e, sb);
// The report data builder is the one big function (app/report-engine.js) that needs the whole page. The test stands one in that reads the SAME
// owners the real one reads (billableSavingsWithPresented per building and project); the real one is exercised by the headless page run.
const REPORT_STUB =
  'function collectReportData(pid, ids, dateStr, type, period){' +
  ' var yms=[1,2,3].map(function(k){return period.year+"-"+String((period.quarter-1)*3+k).padStart(2,"0");});' +
  ' var per={}; getUDBldgs(pid).forEach(function(b){per[b.id]=getBuildingSavingsByYM(b,pid);});' +
  ' var all=Array.from(new Set(Object.values(per).flatMap(function(m){return Object.keys(m);}))).filter(function(y){return y<=yms[2];}).sort();' +
  ' var q=billableSavingsWithPresented(pid,yms,per), c=billableSavingsWithPresented(pid,all,per);' +
  ' return { totals:{savings:q.total, cumulativeSavings:c.total}, buildings:getUDBldgs(pid).map(function(b){return {id:b.id,name:b.name,savings:q.byBldg[b.id]};}) }; }';

// Freeze project 1 the way a page open does (project 2 stays unstored on purpose).
function freezeProject1(sb) {
  ev(sb, 'getUDBldgs(1).forEach(function(b){ b.meters.forEach(function(m){ getMeterSavings(m, m.bills, true, 1, b.id); }); });');
  ev(sb, '__writes = 0;');
}
const run = (sb, pid) => JSON.parse(JSON.stringify(ev(sb, 'integrityCheckRun(' + pid + ')')));
const byGroup = (res, g) => res.rows.filter((r) => r.group === g);
const near = (a, b) => Math.abs(a - b) < 1e-6;

// ---- 1. clean data ----
(function () {
  const sb = build();
  ev(sb, REPORT_STUB);
  freezeProject1(sb);
  const res = run(sb, 1);
  if (process.env.IC_DEBUG) {
    const c = {};
    res.rows.forEach((x) => (c[x.group] = (c[x.group] || 0) + 1));
    console.log(res.summary.text, JSON.stringify(c), res.notes);
    res.rows.filter((x) => x.group === 'baseline' || x.group === 'meterUnits').slice(0, 6).forEach((x) => console.log(x.label, x.shown, x.owner));
  }
  ok(res.blocked.length === 0, '1: the run starts on a stored project (' + res.blocked.join('|') + ')');
  ok(res.summary && res.summary.mismatch === 0, '1: clean data has no mismatch (' + JSON.stringify(res.rows.filter((r) => r.status === 'mismatch').slice(0, 2)) + ')');
  ok(/^All \d+ checks match/.test(res.summary.text), '1: summary line first: "' + res.summary.text + '"');
  ['meterSavings', 'meterUnits', 'rateUsed', 'baseline', 'rollup', 'report'].forEach((g) => ok(byGroup(res, g).length > 0, '1: group ' + g + ' has rows (' + byGroup(res, g).length + ')'));
  // known value: the gas meter books (100 - 50) therms x $1.00 = $50 a month, $150 in Q1 2025
  const g1q1 = res.rows.find((r) => r.group === 'meterSavings' && /Gas/.test(r.label) && /2025 Q1/.test(r.label));
  ok(g1q1 && near(g1q1.owner, 150) && near(g1q1.shown, 150), '1: gas meter Q1 2025 is $150 in the table and in the owner (' + (g1q1 && g1q1.shown) + ' / ' + (g1q1 && g1q1.owner) + ')');
  ok(g1q1 && /Jan 2025 \$50\.00 \+ Feb 2025 \$50\.00 \+ Mar 2025 \$50\.00 = \$150\.00/.test(g1q1.formula), '1: the row shows its formula with the real values: ' + (g1q1 && g1q1.formula));
  ok(res.rows.every((r) => r.ownerFn && r.where && r.nav && r.nav.projId === 1), '1: every row names its owner function, where it shows and a source link');
  const rate = res.rows.find((r) => r.group === 'rateUsed' && /\$\/therm/.test(r.label));
  ok(rate && near(rate.owner, 1) && near(rate.shown, 1), '1: gas rate $1.00 a therm in the table and the owner');
  const proj = res.rows.find((r) => r.group === 'rollup' && /2025 Q1/.test(r.label));
  ok(proj && near(proj.shown, proj.owner) && proj.shown > 150, '1: project Q1 roll-up equals the meters added up (' + (proj && proj.shown) + ')');
  ok(ev(sb, '__writes') === 0, '1: the check saved nothing (sset calls: ' + ev(sb, '__writes') + ')');
})();

// ---- 2. a seeded wrong shown value in each display path ----
function seeded(label, patch, group, pick) {
  const sb = build();
  ev(sb, REPORT_STUB);
  freezeProject1(sb);
  ev(sb, patch);
  const res = run(sb, 1);
  const bad = res.rows.filter((r) => r.status === 'mismatch');
  ok(bad.length > 0 && bad.every((r) => r.group === group), '2 ' + label + ': flagged in group ' + group + ' only (' + bad.map((r) => r.group).join(',') + ')');
  const hit = bad.find(pick);
  ok(hit && hit.shown !== hit.owner && typeof hit.shown === 'number' && typeof hit.owner === 'number', '2 ' + label + ': the row holds both values (' + (hit && hit.shown) + ' vs ' + (hit && hit.owner) + ')');
  ok(hit && hit.ownerFn.length > 0 && hit.where.length > 0, '2 ' + label + ': the row names the owner and where it shows');
  ok(/^\d+ of \d+ differ/.test(res.summary.text), '2 ' + label + ': summary "' + res.summary.text + '"');
  return { res, hit };
}
(function () {
  // the Meter Performance table adds $1 to a gas month
  const r1 = seeded('table dollars', 'var __perf = buildMeterPerfTableHTML; buildMeterPerfTableHTML = function(){ var r = __perf.apply(null, arguments); r.rows.forEach(function(x){ if (x.ym === "2025-01" && x.thermRate) x.savings += 1; }); return r; };', 'meterSavings', (r) => /Gas/.test(r.label) && /2025 Q1/.test(r.label));
  ok(r1.hit && near(r1.hit.shown - r1.hit.owner, 1), '2 table dollars: the gap is the seeded $1.00');
  seeded('table rate', 'var __perf = buildMeterPerfTableHTML; buildMeterPerfTableHTML = function(){ var r = __perf.apply(null, arguments); r.rows.forEach(function(x){ if (x.thermRate) x.thermRate = 1.25; }); return r; };', 'rateUsed', (r) => /\$\/therm/.test(r.label));
  seeded('baseline table', 'var __bm = getMeterBaselineMap; getMeterBaselineMap = function(){ var o = __bm.apply(null, arguments); Object.keys(o.gasByMo).forEach(function(k){ o.gasByMo[k].therms += 7; }); return o; };', 'baseline', (r) => /baseline Jan \(use/.test(r.label));
  seeded('baseline total', 'var __bt = getMeterBaselineTotals; getMeterBaselineTotals = function(){ var o = __bt.apply(null, arguments); o.cost += 5; return o; };', 'baseline', (r) => /baseline year total \(cost\)/.test(r.label));
  seeded('report total', 'var __rep = collectReportData; collectReportData = function(){ var o = __rep.apply(null, arguments); o.totals.savings += 3; return o; };', 'report', (r) => /Project billed savings, 2025 Q1/.test(r.label));
  seeded('roll-up', 'var __bs = getBuildingSavingsByYM; getBuildingSavingsByYM = function(){ var o = __bs.apply(null, arguments); if (o["2025-02"] != null) o["2025-02"] += 2; return o; };', 'rollup', (r) => /Project, 2025 Q1/.test(r.label));
})();

// ---- 3 and 4. presented (frozen) figures ----
(function () {
  const sb = build();
  ev(sb, REPORT_STUB);
  freezeProject1(sb);
  // Q1 2025 was presented at $9,999 (the bills now give another figure)
  const saved = ev(sb, 'savePresentedRecord({ projectId: 1, periodStart: "2025-01", periodEnd: "2025-03", presentedAt: "2025-05-01T10:00:00.000Z", totalDollars: 9999, buildings: { b1: { dollars: 9999 } } })');
  ok(saved.ok, '3: the presented record was stored in the sandbox (' + JSON.stringify(saved) + ')');
  ev(sb, '__writes = 0;');
  const res = run(sb, 1);
  const pres = byGroup(res, 'presented');
  const re = pres.find((r) => /recompute/.test(r.label));
  ok(re && re.status === 'frozen' && near(re.shown, 9999) && re.owner > 0 && re.owner !== 9999, '3: frozen record vs recompute is "frozen", not an error (' + (re && re.status) + ' ' + (re && re.shown) + ' vs ' + (re && re.owner) + ')');
  ok(re && /not an error/.test(re.note), '3: the row says it is not an error');
  ok(res.summary.mismatch === 0 && res.summary.frozen === 1, '3: no mismatch, one frozen (' + res.summary.mismatch + '/' + res.summary.frozen + ')');
  ok(/All \d+ checks match/.test(res.summary.text) && /presented \(frozen\)/.test(res.summary.text), '3: summary names the frozen figure: ' + res.summary.text);
  const site = pres.find((r) => /, project$/.test(r.label));
  ok(site && site.status === 'match' && near(site.shown, 9999), '3: the site shows the frozen $9,999 for the presented quarter (' + (site && site.shown) + ')');
  const rep = pres.find((r) => /report$/.test(r.label));
  ok(rep && rep.status === 'match' && near(rep.shown, 9999), '3: the report shows the frozen figure (' + (rep && rep.shown) + ')');
  ok(pres.some((r) => /Building One/.test(r.label) && r.status === 'match'), '3: the building figure matches the frozen record');
  ok(ev(sb, '__writes') === 0, '3: the check saved nothing');
  // 4. the site stops showing the frozen figure: that IS a mismatch
  ev(sb, 'var __tw = totalSavingsWithPresented; totalSavingsWithPresented = function(){ var o = __tw.apply(null, arguments); o.total += 11; return o; };');
  const bad = run(sb, 1);
  const hit = byGroup(bad, 'presented').find((r) => /, project$/.test(r.label));
  ok(hit && hit.status === 'mismatch' && near(hit.shown, 10010) && near(hit.owner, 9999), '4: a presented figure the site no longer shows is a mismatch (' + (hit && hit.shown) + ' vs ' + (hit && hit.owner) + ')');
})();

// ---- 5. never writes ----
(function () {
  const sb = build();
  ev(sb, REPORT_STUB);
  // project 2 has a contract and a meter that was never stored: the run stops and stores nothing
  const before = ev(sb, 'JSON.stringify(__bldgs[2])');
  const res = run(sb, 2);
  ok(res.blocked.length === 1 && /never writes/.test(res.blocked[0]) && res.rows.length === 0, '5: an unstored contract meter stops the run with a plain sentence (' + res.blocked.join('|') + ')');
  ok(ev(sb, 'JSON.stringify(__bldgs[2])') === before, '5: the blocked run changed no meter (the baseline was not stored)');
  ok(ev(sb, '__writes') === 0, '5: the blocked run saved nothing');
  ok(!/"contractFrozen"/.test(ev(sb, 'JSON.stringify(__bldgs[2])')), '5: no stored baseline appeared');
  // project 1 after the freeze: the meters are identical before and after a full run, apart from in-memory caches
  freezeProject1(sb);
  const strip = () => ev(sb, 'JSON.stringify(__bldgs[1], function(k, v){ return k.charAt(0) === "_" ? undefined : v; })');
  const snap = strip();
  run(sb, 1);
  ok(strip() === snap, '5: a full run changed no stored meter, bill or baseline');
  ok(ev(sb, '__writes') === 0, '5: a full run saved nothing');
  ok(Object.keys(ev(sb, '__store')).length === 0, '5: the store stayed empty');
})();

// ---- 6. owners only: the module holds no rate, no baseline and no savings rule of its own ----
(function () {
  const src = rd('computations/integrity-check.js');
  const code = src.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  ok(!/\bsset\s*\(|\bsget\s*\(|localStorage|\.save\(|savePresentedRecord|freezeContractBaselines\s*\(|updateContractBaseline\s*\(/.test(code), '6: the module calls no function that saves');
  ok(/getMeterSavings\(/.test(code) && /getMonthBillRate\(/.test(code) && /getMeterBaselineMonths\(/.test(code) && /totalSavingsWithPresented\(/.test(code), '6: the expected values come from the registry owners');
  ok(!/payback/i.test(src), '6: no identifier holds the banned word');
})();

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
