// tools/test-kw-baseline-frozen.js - SYNTHETIC data only (fake ids, no client data).
// Run: node tools/test-kw-baseline-frozen.js
// M1 (Matt 2026-11-09 "the baseline never changes"; closed 2026-11-17): the kW baseline of a contracted meter is frozen with the rest of
// the contract baseline (freezeContractKwBaseline, computations/savings.js; stored in m.baseline.contractFrozen.kw; read through
// getContractFrozenKw). A 2025 bill edit made AFTER the freeze must not move the kW baseline or the kW dollars.
// Adapted from tools/test-golden-kw-baseline-frozen-probe.js (branch 2026-11-10-golden-calc-tests): before the fix the same edit moved
// the 2026-08 kW baseline from 78.00 to 82.7875 kW and the kW dollars from 154.29 to 195.32.
// M2: the kW fit reads the month MAXIMUM of the bills' Actual kW, the same measure as getMonthSavingsKw (one helper, getMonthKwOfBasis).
'use strict';
const fs = require('fs'),
  path = require('path'),
  vm = require('vm');
const REPO = path.join(__dirname, '..');
let passed = 0,
  failed = 0;
const near = (a, b, t) => Math.abs(a - b) <= (t || 1e-6);
function check(c, msg) {
  if (c) passed++;
  else {
    failed++;
    console.log('  FAIL: ' + msg);
  }
}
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
const p2 = (n) => String(n).padStart(2, '0');
const ld = (y, m) => new Date(y, m, 0).getDate();
const monthBill = (y, m, extra) => Object.assign({ start: y + '-' + p2(m) + '-01', end: y + '-' + p2(m) + '-' + p2(ld(y, m)) }, extra);

// 2025 CDD by month (Jan..Dec); Actual kW = 50 + 0.1 x CDD exactly (so the fit is exact: intercept 50, slope 0.1)
const CDD = [0, 0, 5, 20, 80, 200, 300, 280, 120, 30, 5, 0];
const mkBills = () => {
  const out = [];
  for (let m = 1; m <= 12; m++) {
    const cdd = CDD[m - 1];
    out.push(monthBill(2025, m, { kwh: 8000 + 10 * cdd, billedKW: 50 + 0.1 * cdd + 10, demandKW: 50 + 0.1 * cdd }));
  }
  // one post-baseline bill, 2026-08 (Actual kW basis): 8500 kWh at $0.10, Actual kW 60, demand $600 over Billed kW 70 (rate not under test)
  out.push(monthBill(2026, 8, { kwh: 8500, onPeakCost: 850, billedKW: 70, demandKW: 60, demandCharge: 600 }));
  return out;
};
// weather by month: 2025 from CDD above; 2026-08 CDD 250 (HDD 0)
const mkWx = () => {
  const wx = {};
  for (let m = 1; m <= 12; m++) wx['2025-' + p2(m)] = { hdd: 0, cdd: CDD[m - 1], avgTemp: 60 };
  wx['2026-08'] = { hdd: 0, cdd: 250, avgTemp: 80 };
  return wx;
};

function runScenario(label, withWeather, editFn, betweenFn, billsFn) {
  const meter = { id: 'm' + label, commodity: 'Electric', inclusive: true, bills: (billsFn || mkBills)(), baseline: { months: Array.from({ length: 12 }, (_, i) => '2025-' + p2(i + 1)) } };
  const sb = { console };
  sb.window = sb;
  vm.createContext(sb);
  sb.__bldgs = { 1: { id: 'b1', meters: [meter] } };
  sb.__wx = withWeather ? mkWx() : null;
  const pre = [
    'var projects = [{ id: 1, sa: "SA-TEST", contractType: "fixedProject" }];',
    'var udSelProjId = 1;',
    'function getWeatherFingerprint(){return 0;} function getWeatherForBuilding(){ return { byYm: __wx, cache: [] }; }',
    'function getUDBldg(p, b){ return __bldgs[p]; }',
    'function getUDBldgs(p){ return [__bldgs[p]]; }',
    'function isBaselineExcluded(){ return false; } function isCalcCommodity(){ return true; }',
    'var DELIVERY_COMMODITIES = new Set(["Propane"]);',
    'function _rptUnit(s){ return s; }',
    loadFn(REPO + '/app/utility-data.js', '_fixISO'),
    loadFn(REPO + '/app/utility-data.js', '_parseISO'),
    loadFn(REPO + '/app/utility-data.js', 'calcDays'),
  ].join('\n');
  const files = ['lib/formatting.js', 'lib/date-helpers.js', 'computations/regression.js', 'computations/rates.js', 'computations/normalization.js', 'computations/csc.js', 'computations/savings.js'];
  vm.runInContext([pre].concat(files.map(rd)).join('\n\n'), sb);
  const sav = () =>
    JSON.parse(
      vm.runInContext(
        `(function(){const m=__bldgs[1].meters[0];delete m._savingsCache;delete m._savingsCacheKey;
        const r=getMeterSavings(m,m.bills,true,1,'b1');
        return JSON.stringify({row:r.rows.find(x=>x.ym==='2026-08'),frozen:!!m.baseline.contractFrozen,fit:r.blKwFits,fz:m.baseline.contractFrozen||null});})()`,
        sb,
      ),
    );
  const before = sav();
  if (betweenFn) vm.runInContext('(' + betweenFn.toString() + ')(__bldgs[1].meters[0])', sb);
  const mid = betweenFn ? sav() : before;
  vm.runInContext('(' + editFn.toString() + ')(__bldgs[1].meters[0])', sb);
  const after = sav();
  return { before, mid, after };
}

// ---------------- Scenario A: weather present, kW fit in use ----------------
// Fit of Actual kW on CDD is exact: kW = 50 + 0.1 x CDD. 2026-08 kW baseline = value at the CDD of August 2025 (280) = 78.0 kW.
// EDIT after the freeze: 2025-06 Actual kW 70 -> 90 (the live fit would give 82.7875, hand value in the probe).
const editA = (m) => {
  m.bills.find((b) => b.start === '2025-06-01').demandKW = 90;
};
const A = runScenario('A', true, editA);
const aB = A.before.row,
  aA = A.after.row;
console.log('Scenario A: kW baseline 2026-08 before edit = ' + aB.blExpKW + ' ; after a 2025 bill edit = ' + aA.blExpKW);
console.log('Scenario A: kW dollars 2026-08 before edit = ' + aB.kwCostSav + ' ; after = ' + aA.kwCostSav);
check(A.before.frozen && A.after.frozen, 'A: the baseline record is stored');
check(!!(A.before.fz && A.before.fz.kw), 'A: the kW baseline is stored with the contract baseline (contractFrozen.kw)');
check(near(aB.blExpKW, 78, 1e-6), 'A: kW baseline before the edit = 78.0 (got ' + aB.blExpKW + ')');
check(near(aA.blExpKW, 78, 1e-9), 'A: kW baseline after a 2025 bill edit stays 78.0 (got ' + aA.blExpKW + ')');
check(aB.kwCostSav === aA.kwCostSav, 'A: kW dollars unchanged by the 2025 bill edit (' + aB.kwCostSav + ' vs ' + aA.kwCostSav + ')');
check(near(aB.kwCostSav, 154.28571428571428, 1e-6), 'A: kW dollars 2026-08 = (78 - 60) x 8.5714 = 154.29 (got ' + aB.kwCostSav + ')');
check(aB.expUsage === aA.expUsage, 'A: kWh baseline unchanged (' + aB.expUsage + ' vs ' + aA.expUsage + ')');
check(JSON.stringify(A.before.fz.kw) === JSON.stringify(A.after.fz.kw), 'A: the stored kW baseline is not rewritten after the edit');
check(near(A.before.fz.kw.fits.actual.intercept, 50, 1e-9) && near(A.before.fz.kw.fits.actual.slope, 0.1, 1e-9), 'A: stored Actual kW fit = 50 + 0.1 x CDD');
check(near(A.before.fz.kw.actualByCalMo['08'], 78, 1e-9), 'A: stored baseline kW of August = 78.0');
check(near(A.after.fit.actual.intercept, 50, 1e-9), 'A: blKwFits (printed formula) reads the stored fit after the edit');

// ---------------- Scenario L: a contract record stored BEFORE this feature has no kW part ----------------
// The kW part is added once from the 2025 Actual-kW fit; the stored kWh/moMap/blAvg/frozenAt values are not touched; a later edit does not move it.
const betweenL = (m) => {
  delete m.baseline.contractFrozen.kw; // what a record frozen before this feature looks like
};
const L = runScenario('L', true, editA, betweenL);
const legacyNoKw = JSON.parse(JSON.stringify(L.mid.fz));
check(!!L.mid.fz.kw && near(L.mid.fz.kw.actualByCalMo['08'], 78, 1e-9), 'L: the kW part is added to the old record from the 2025 fit (78.0)');
check(
  ['blAvg', 'moMap', 'moMapWx', 'months', 'frozenAt', 'inputs', 'reg'].every((k) => JSON.stringify(L.mid.fz[k]) === JSON.stringify(L.before.fz[k])),
  'L: blAvg, moMap, moMapWx, months, frozenAt, inputs and reg of the old record are not altered',
);
check(near(L.after.row.blExpKW, 78, 1e-9) && JSON.stringify(L.after.fz.kw) === JSON.stringify(L.mid.fz.kw), 'L: after a later 2025 bill edit the added kW part is unchanged (78.0)');
check(L.after.row.expUsage === L.before.row.expUsage, 'L: kWh baseline unchanged');

// ---------------- Scenario B: no weather, no fit ----------------
// Actual kW of August 2025 = 78 -> kW baseline of 2026-08 = 78 (no fit without weather). No kW part is written (nothing to fit).
const editB = (m) => {
  m.bills.find((b) => b.start === '2025-08-01').demandKW = 100;
};
const B = runScenario('B', false, editB);
console.log('Scenario B (no weather): kW baseline 2026-08 before = ' + B.before.row.blExpKW + ' ; after a 2025-08 edit = ' + B.after.row.blExpKW);
check(near(B.before.row.blExpKW, 78, 1e-6), 'B: kW baseline before the edit = 78 (got ' + B.before.row.blExpKW + ')');
check(near(B.after.row.blExpKW, 78, 1e-9), 'B: kW baseline (read from the stored moMap) unchanged by the edit (got ' + B.after.row.blExpKW + ')');
check(!B.before.fz.kw, 'B: no weather = no kW part written');

// ---------------- Scenario M2: the fit and the savings use the same month kW (the month MAXIMUM) ----------------
// 2025-06 has two bills: Actual kW 20 and 70. The month maximum is 70 = 50 + 0.1 x 200, so the fit stays exact (intercept 50, slope 0.1).
// With the month average (45) the fit would not be exact. getMonthSavingsKw (savings) and the fit read getMonthKwOfBasis.
const twoBills = () => {
  const out = mkBills().filter((b) => b.start !== '2025-06-01');
  out.push({ start: '2025-06-01', end: '2025-06-10', kwh: 4000, billedKW: 30, demandKW: 20 });
  out.push({ start: '2025-06-20', end: '2025-06-30', kwh: 6000, billedKW: 80, demandKW: 70 });
  return out;
};
const M2 = runScenario('M2', true, () => {}, null, twoBills);
check(near(M2.before.fz.kw.fits.actual.intercept, 50, 1e-9) && near(M2.before.fz.kw.fits.actual.slope, 0.1, 1e-9), 'M2: Actual kW fit uses the month maximum (70) for the 2-bill month: 50 + 0.1 x CDD (got ' + JSON.stringify(M2.before.fz.kw.fits.actual) + ')');
check(near(M2.before.row.blExpKW, 78, 1e-9), 'M2: kW baseline 2026-08 = 78.0 (got ' + M2.before.row.blExpKW + ')');
{
  const sb2 = { console };
  sb2.window = sb2;
  vm.createContext(sb2);
  vm.runInContext(['lib/formatting.js', 'computations/rates.js'].map(rd).join('\n'), sb2);
  const b2 = twoBills().filter((b) => b.start.startsWith('2025-06'));
  const mk = (ym) => vm.runInContext('getMonthSavingsKw(' + JSON.stringify(b2) + ')', sb2);
  const mkb = (basis) => vm.runInContext('getMonthKwOfBasis(' + JSON.stringify(b2) + ', "' + basis + '")', sb2);
  check(mk('2026-08') === 70 && mkb('actual') === 70, 'M2: the savings month kW (Actual basis) = highest bill kW = 70 (got ' + mk('2026-08') + ')');
  check(mk('2026-02') === 70, 'M2: the savings month kW of a month before 2026-07 is also the highest Actual kW = 70, never Billed kW 80 (got ' + mk('2026-02') + ')');
}

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
