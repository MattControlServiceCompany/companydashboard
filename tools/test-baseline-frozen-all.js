// tools/test-baseline-frozen-all.js - SYNTHETIC data only (fake ids, no client data).
// Run: node tools/test-baseline-frozen-all.js
// Matt 2026-12-01 "What part of frozen do you not understand?": the contract baseline record holds EVERY baseline value
// (use, kW, cost, the fits, the expected kW of the baseline-year and 2026 months) and the inputs it was built from, and nothing is computed from
// live weather or bills once it exists. A change in the inputs is only DETECTED (compareContractBaselineInputs); the baseline
// moves only through updateContractBaseline, which appends a version and keeps the Original.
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
const CDD = [0, 0, 5, 20, 80, 200, 300, 280, 120, 30, 5, 0];
const mkBills = () => {
  const out = [];
  for (let m = 1; m <= 12; m++) {
    const cdd = CDD[m - 1];
    out.push(monthBill(2025, m, { kwh: 8000 + 10 * cdd, billedKW: 50 + 0.1 * cdd + 10, demandKW: 50 + 0.1 * cdd }));
  }
  // 2026-02 and 2026-08: both on the Actual kW basis
  out.push(monthBill(2026, 2, { kwh: 8100, onPeakCost: 810, billedKW: 70, demandKW: 60, demandCharge: 600 }));
  out.push(monthBill(2026, 8, { kwh: 8500, onPeakCost: 850, billedKW: 70, demandKW: 60, demandCharge: 600 }));
  return out;
};
const mkWx = () => {
  const wx = {};
  for (let m = 1; m <= 12; m++) wx['2025-' + p2(m)] = { hdd: 0, cdd: CDD[m - 1], avgTemp: 60 };
  wx['2026-02'] = { hdd: 0, cdd: 100, avgTemp: 50 };
  wx['2026-08'] = { hdd: 0, cdd: 250, avgTemp: 80 };
  return wx;
};

const meter = { id: 'mT', commodity: 'Electric', inclusive: true, bills: mkBills(), baseline: { months: Array.from({ length: 12 }, (_, i) => '2025-' + p2(i + 1)) } };
const sb = { console };
sb.window = sb;
vm.createContext(sb);
sb.__bldgs = { 1: { id: 'b1', meters: [meter] } };
sb.__wx = mkWx();
const pre = [
  'var projects = [{ id: 1, sa: "SA-TEST", contractType: "fixedProject" }];',
  'var udSelProjId = 1;',
  'function getWeatherFingerprint(){return JSON.stringify(__wx);} function getWeatherForBuilding(){ return { byYm: __wx, cache: [] }; }',
  'function getUDBldg(p, b){ return __bldgs[p]; }',
  'function getUDBldgs(p){ return [__bldgs[p]]; }',
  'function isBaselineExcluded(){ return false; } function isCalcCommodity(){ return true; }',
  'var DELIVERY_COMMODITIES = new Set(["Propane"]);',
  'function _rptUnit(s){ return s; }',
  'var __store = {}; function sget(k, d){ return Object.prototype.hasOwnProperty.call(__store, k) ? __store[k] : d; }',
  loadFn(REPO + '/app/utility-data.js', '_fixISO'),
  loadFn(REPO + '/app/utility-data.js', '_parseISO'),
  loadFn(REPO + '/app/utility-data.js', 'calcDays'),
].join('\n');
const files = ['lib/formatting.js', 'lib/date-helpers.js', 'computations/regression.js', 'computations/rates.js', 'computations/normalization.js', 'computations/csc.js', 'computations/savings.js'];
vm.runInContext([pre].concat(files.map(rd)).join('\n\n'), sb);
const run = (code) => JSON.parse(vm.runInContext('(function(){var v=(function(){' + code + '})();return JSON.stringify(v===undefined?null:v);})()', sb));
const SAV =
  'const m=__bldgs[1].meters[0];delete m._savingsCache;delete m._savingsCacheKey;const r=getMeterSavings(m,m.bills,true,1,"b1");' +
  'const row=(ym)=>r.rows.find(x=>x.ym===ym);';
const snap = () =>
  run(
    SAV +
      'return {feb:row("2026-02"),aug:row("2026-08"),fz:m.baseline.contractFrozen,inc:r.incompleteYM};',
  );

// 1. First freeze: the record holds everything and the inputs it came from
const s1 = snap();
const fz1 = s1.fz;
check(!!fz1 && fz1.history && fz1.history.length === 1, 'record frozen with a history of one');
check(fz1.version === 1 && fz1.reason === 'first freeze' && !!fz1.frozenAt && !!fz1.codeVersion, 'version 1, reason "first freeze", frozenAt and codeVersion stored');
check(fz1.inputs && Object.keys(fz1.inputs.bl).length === 12 && near(fz1.inputs.bl['2025-07'].cdd, 300) && near(fz1.inputs.bl['2025-07'].kwActual, 80), 'inputs hold the 2025 use, kW, cost and weather per month');
check(!fz1.inputs.billedCdd, 'inputs no longer hold a Billed-kW month CDD (kW is Actual kW for every month)');
check(fz1.kw && fz1.kw.normByYm && Object.keys(fz1.kw.normByYm).length >= 13, 'kw.normByYm holds the expected kW of the baseline-year and the later months');
check(near(fz1.kw.normByYm['2026-02'], 50), 'expected kW of 2026-02 = 50 + 0.1 x 0 on the Actual fit at the baseline weather of February (CDD 0) = 50 (got ' + fz1.kw.normByYm['2026-02'] + ')');
check(fz1.history[0].moMap && JSON.stringify(fz1.history[0].moMap) === JSON.stringify(fz1.moMap), 'the Original holds the same values as the record');
check(run('const m=__bldgs[1].meters[0];return compareContractBaselineInputs(m,m.bills,true,__wx,1).length;') === 0, 'no change detected right after the freeze');

// 2. Weather changes (2025 July, 2026 February): no baseline value moves, the change is detected
run('__wx["2025-07"].cdd=150;__wx["2026-02"].cdd=300;');
const s2 = snap();
check(near(s2.aug.blExpKW, s1.aug.blExpKW, 1e-9), '6a: kW baseline 2026-08 does not follow the 2025 weather change (' + s2.aug.blExpKW + ')');
check(near(s2.feb.blExpKW, s1.feb.blExpKW, 1e-9), '6a: expected kW of 2026-02 does not follow live weather (' + s2.feb.blExpKW + ' vs ' + s1.feb.blExpKW + ')');
check(s2.aug.expUsage === s1.aug.expUsage && s2.aug.kwCostSav === s1.aug.kwCostSav, 'kWh baseline and kW dollars unchanged by the weather change');
check(JSON.stringify(s2.fz) === JSON.stringify(s1.fz), 'the stored record is not rewritten by a weather change');
const d2 = run('const m=__bldgs[1].meters[0];return compareContractBaselineInputs(m,m.bills,true,__wx,1).map(d=>d.text);');
check(d2.some((t) => t === '2025 weather for Jul') && !d2.some((t) => /^2026 weather/.test(t)), 'the change of the baseline-year weather is detected and named (a 2026 weather change is not a baseline input): ' + JSON.stringify(d2));

// 3. No weather at all: nothing blanks (6b)
const wxSave = JSON.stringify(sb.__wx);
run('__wx=null;');
const s3 = snap();
check(!s3.aug.weatherMissing && !s3.feb.weatherMissing && !Object.keys(s3.inc || {}).some((k) => s3.inc[k].weather), '6b: with no weather loaded no month waits for weather');
check(near(s3.feb.blExpKW, s1.feb.blExpKW, 1e-9) && near(s3.aug.blExpKW, s1.aug.blExpKW, 1e-9), '6b: kW baselines unchanged with no weather');
check(run('const m=__bldgs[1].meters[0];return compareContractBaselineInputs(m,m.bills,true,null,1).length;') === 0, 'no weather = no comparison, no false notice');
run('__wx=' + wxSave + ';');

// 4. A bill edit is detected, the baseline does not move
run('__bldgs[1].meters[0].bills.find(b=>b.start==="2025-08-01").demandKW=95;');
const s4 = snap();
check(near(s4.aug.blExpKW, s1.aug.blExpKW, 1e-9), 'a 2025 bill edit does not move the kW baseline');
const d4 = run('const m=__bldgs[1].meters[0];return compareContractBaselineInputs(m,m.bills,true,__wx,1).map(d=>d.text);');
check(d4.indexOf('2025 bill Aug kW') >= 0, 'the bill edit is named: ' + JSON.stringify(d4));

// 4b. Frozen means frozen for EVERY caller: rows built with no weather read the stored weather map (6b)
const mapSame = run('const m=__bldgs[1].meters[0];const fz=m.baseline.contractFrozen;const rows=getNormRows(m,m.bills,true,null,1).filter(r=>fz.months.includes(r.ym));return JSON.stringify(buildMoMap(m,rows,m.bills,true))===JSON.stringify(fz.moMapWx);');
check(mapSame, 'buildMoMap with rows built without weather returns the stored weather map (moMapWx)');
// the Baseline-tab pills read the stored record, not live weather
const pillA = run('const m=__bldgs[1].meters[0];const rows=getNormRows(m,m.bills,true,__wx,1).filter(r=>m.baseline.months.includes(r.ym));return baselineStatPills(m,rows,true);');
run('__wx["2025-07"].cdd=10;');
const pillB = run('const m=__bldgs[1].meters[0];const rows=getNormRows(m,m.bills,true,__wx,1).filter(r=>m.baseline.months.includes(r.ym));return baselineStatPills(m,rows,true);');
check(pillA.avgDd === pillB.avgDd && pillA.avgRegrBl === pillB.avgRegrBl && pillA.avgDd > 0, 'Reg.BL and Avg CDD come from the stored record (' + pillA.avgDd + ', ' + pillA.avgRegrBl + ')');
run('__wx["2025-07"].cdd=150;');
// the warning: a presented quarter (from the presented-lock owner) gets no before/after line
const qNone = run('const m=__bldgs[1].meters[0];const r=describeContractBaselineQuarters(m,m.bills,true,__wx,1,"b1");return {c:r.changed.map(x=>x.label),p:r.presented};');
check(qNone.p.length === 0 && qNone.c.includes('Q3 2026'), 'no presented record: Q3 2026 has a before/after line (' + JSON.stringify(qNone) + ')');
run('__store["en_presented_savings"]=[{projectId:1,periodStart:"2026-07",periodEnd:"2026-09",presentedAt:"2026-11-09T15:28:00.000Z",totalDollars:-7783}];');
const qPres = run('const m=__bldgs[1].meters[0];const r=describeContractBaselineQuarters(m,m.bills,true,__wx,1,"b1");return {c:r.changed.map(x=>x.label),p:r.presented};');
check(qPres.p.includes('Q3 2026') && !qPres.c.includes('Q3 2026'), 'presented Q3 2026 is listed as presented and gets no before/after line (' + JSON.stringify(qPres) + ')');
run('__store["en_presented_savings"]=[];');

// 5. describe + update: new version, history 2, Original unchanged, top-level mirrors the new version
const desc = run('const m=__bldgs[1].meters[0];return describeContractBaselineUpdate(m,m.bills,true,__wx,1).rows.map(r=>r.label);');
check(desc.length > 0, 'describeContractBaselineUpdate lists the months that change: ' + JSON.stringify(desc));
check(JSON.stringify(snap().fz) === JSON.stringify(s1.fz), 'describeContractBaselineUpdate writes nothing');
const origJson = JSON.stringify(s1.fz.history[0]);
const ver = run('const m=__bldgs[1].meters[0];return updateContractBaseline(m,m.bills,true,__wx,"Test User","2025 weather for Jul",1);');
const s5 = snap();
check(ver === 2 && s5.fz.history.length === 2, 'Update baseline gives version 2 and a history of 2');
check(JSON.stringify(s5.fz.history[0]) === origJson, 'the Original (history[0]) is unchanged');
check(/^Update baseline by Test User on \d{4}-\d{2}-\d{2}: 2025 weather for Jul$/.test(s5.fz.history[1].reason), 'reason names user, date and what changed: ' + s5.fz.history[1].reason);
check(JSON.stringify(s5.fz.moMap) === JSON.stringify(s5.fz.history[1].moMap) && s5.fz.version === 2, 'top-level record mirrors the newest version');
check(!near(s5.aug.blExpKW, s1.aug.blExpKW, 1e-6), 'the update moved the kW baseline (' + s1.aug.blExpKW + ' to ' + s5.aug.blExpKW + ')');
check(run('const m=__bldgs[1].meters[0];return compareContractBaselineInputs(m,m.bills,true,__wx,1).length;') === 0, 'no change detected after the update');

// 6. An old record (no history, no inputs, no stored per-month kW) gets a history of one, values unchanged
run(
  'const m=__bldgs[1].meters[0];const fz=m.baseline.contractFrozen;delete fz.history;delete fz.inputs;delete fz.reg;delete fz.version;delete fz.reason;delete fz.codeVersion;delete fz.kw.normByYm;',
);
const before6 = run('const m=__bldgs[1].meters[0];const fz=m.baseline.contractFrozen;return {moMap:fz.moMap,blAvg:fz.blAvg,frozenAt:fz.frozenAt,fits:fz.kw.fits,abc:fz.kw.actualByCalMo};');
const s6 = snap();
check(s6.fz.history && s6.fz.history.length === 1 && s6.fz.history[0].reason === 'first freeze', 'an old record gets a history of one (the Original)');
check(
  JSON.stringify(s6.fz.moMap) === JSON.stringify(before6.moMap) && s6.fz.blAvg === before6.blAvg && s6.fz.frozenAt === before6.frozenAt && JSON.stringify(s6.fz.kw.fits) === JSON.stringify(before6.fits) && JSON.stringify(s6.fz.kw.actualByCalMo) === JSON.stringify(before6.abc),
  'the values of the old record are unchanged by the migration',
);

// 7. What-if view (effectiveRows) ignores the stored per-month kW (model only)
const kwModel = run('const m=__bldgs[1].meters[0];const a=getContractFrozenKw(m);const b=getContractFrozenKw(m,true);return {a:!!a.normByYm,b:!!b.normByYm,fits:!!b.fits};');
check(kwModel.a && !kwModel.b && kwModel.fits, 'getContractFrozenKw(m, true) returns the model without the stored per-month values');

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
