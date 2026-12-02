// Node-only unit test (no browser) for the one expected-usage rule (Matt, 2026-10-31):
//   expectedUsageForMonth / baselineUsageByCalMo (computations/savings.js), regressionBaseline and
//   computeKwCddRegression (computations/regression.js).
// Checks: (1) kWh/therms use the baseline-year value (contract method), (2) a month without weather is
// never read as 0 degree days (regression null, kW fit needs the reporting CDD).
// USAGE: node tools/test-expected-usage.js     EXIT: 0 = all pass.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.resolve(__dirname, '..');
// billMonth (computations/normalization.js) is stubbed: one bill = the month it starts in.
const ctx = vm.createContext({ console, _parseISO: (d) => new Date(d + 'T12:00:00') });
['lib/date-helpers.js', 'lib/formatting.js', 'computations/rates.js', 'computations/regression.js', 'computations/normalization.js', 'computations/savings.js'].forEach((f) =>
  new vm.Script(fs.readFileSync(path.join(REPO, f), 'utf8'), { filename: f }).runInContext(ctx),
);
// computations/normalization.js owns baselineMonthValues (the baseline of a month); its billMonth is replaced by the stub (above) after it loads.
new vm.Script('billMonth = (b) => b.start.slice(0, 7);').runInContext(ctx);
const get = (name) => new vm.Script(name).runInContext(ctx);
const expectedUsageForMonth = get('expectedUsageForMonth');
const baselineUsageByCalMo = get('baselineUsageByCalMo');
const regressionBaseline = get('regressionBaseline');
const computeKwCddRegression = get('computeKwCddRegression');

let fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)));
};

// Electric regression: kWh = 100*days + 10*CDD
const regE = { cdd: { intercept: 100, slope: 10 }, hdd: null };
const row = (ym, cdd, hdd) => ({ ym, days: 30, cdd, hdd });
const rb = (r) => regressionBaseline(r, regE, 'Electric', 'calendar');

eq('no reporting-weather cutover constant exists', new vm.Script('typeof REPORTING_WEATHER_FROM_YM').runInContext(ctx), 'undefined');
eq('baseline regression uses the month CDD', rb(row('2026-08', 500, 0)), 100 * 31 + 10 * 500);
eq('missing weather gives no baseline (not CDD 0)', rb(row('2026-09', null, null)), null);
eq('CDD 0 is a real value', rb(row('2026-05', 0, 0)), 100 * 31);
const regD = { dual: { intercept: 100, slopeHDD: 2, slopeCDD: 10 } };
eq('dual regression: missing weather gives null', regressionBaseline(row('2026-09', null, null), regD, 'Electric', 'calendar'), null);

// baselineUsageByCalMo reads the right map per commodity
eq(
  'baselineUsageByCalMo electric',
  baselineUsageByCalMo({ commodity: 'Electric' }, { elecByMo: { 7: { kwhPredicted: 5 } }, gasByMo: {}, propaneByMo: {}, waterByMo: {} }),
  { 7: 5 },
);
eq(
  'baselineUsageByCalMo gas',
  baselineUsageByCalMo({ commodity: 'Gas' }, { elecByMo: {}, gasByMo: { 7: { thermsPredicted: 9 } }, propaneByMo: {}, waterByMo: {} }),
  { 7: 9 },
);

// expectedUsageForMonth - the contract method: baseline-year calendar-month value (else regression, else average).
// The reporting month's weather decides only whether a kW fit can be read (kwWeatherNeeded).
const exCtx = { blByCalMo: { 7: 3000, 8: 2500 }, blAvg: 1111, kwWeatherNeeded: false };
const augRow = { ym: '2026-08', regrBaseline: 3600, cdd: 500, hdd: 0 };
eq('Q3 month uses the baseline-year value, not the reporting weather', expectedUsageForMonth(augRow, exCtx), { usage: 3000, weatherMissing: false });
const sepRow = { ym: '2026-09', regrBaseline: null, cdd: null, hdd: null };
eq('month without reporting weather still has the baseline-year value (no kW fit)', expectedUsageForMonth(sepRow, exCtx), { usage: 2500, weatherMissing: false });
eq('no calendar map: regression value', expectedUsageForMonth({ ym: '2026-08', regrBaseline: 3600, cdd: 500, hdd: 0 }, { blByCalMo: {}, blAvg: 1, kwWeatherNeeded: false }), { usage: 3600, weatherMissing: false });
eq('no calendar map, no regression: average', expectedUsageForMonth({ ym: '2026-08', regrBaseline: null, cdd: 500, hdd: 0 }, { blByCalMo: {}, blAvg: 1111, kwWeatherNeeded: false }), { usage: 1111, weatherMissing: false });
eq('kW fit and reporting CDD present: not flagged', expectedUsageForMonth(augRow, Object.assign({}, exCtx, { kwWeatherNeeded: true })), { usage: 3000, weatherMissing: false });
eq('kW fit and reporting CDD missing: flagged, never CDD 0', expectedUsageForMonth(sepRow, Object.assign({}, exCtx, { kwWeatherNeeded: true })), { usage: null, weatherMissing: true });
eq('kW fit, CDD present, HDD missing: not flagged', expectedUsageForMonth({ ym: '2026-09', regrBaseline: null, cdd: 530, hdd: null }, Object.assign({}, exCtx, { kwWeatherNeeded: true })).weatherMissing, false);

// kW regression: missing weather is left out of the fit and the prediction
const bills = (ym, kw) => [{ start: ym + '-01', end: ym + '-28', billedKW: kw, demandKW: kw, kwh: 1000 }];
const blRows = [
  { ym: '2025-06', cdd: 100 },
  { ym: '2025-07', cdd: 200 },
  { ym: '2025-08', cdd: 300 },
  { ym: '2025-09', cdd: null },
];
const allBills = [].concat(bills('2025-06', 110), bills('2025-07', 120), bills('2025-08', 130), bills('2025-09', 500));
const kw = computeKwCddRegression(blRows, blRows.concat([{ ym: '2026-09', cdd: null }, { ym: '2026-08', cdd: 400 }, { ym: '2026-05', cdd: 400 }, { ym: '2026-06', cdd: 700 }]), allBills, true);
// fit kW = 100 + 0.1 x CDD; every month (Actual kW, Matt 2026-12-01) is at the baseline-year CDD of the same calendar month (2025-08: 300), never the month's own CDD
eq('kW: weather-less baseline month is not a CDD-0 fit point (2026-06 at the 2025-06 CDD 100)', Math.round(kw['2026-06']), 110);
eq('kW: a month with no baseline-year month has no prediction', kw['2026-05'], undefined);
eq('kW from Q3 2026: baseline-year CDD of the same month, not the month reported', Math.round(kw['2026-08']), 130);
eq('kW: month without weather has no prediction', kw['2026-09'], undefined);

console.log(fail ? 'FAILED ' + fail : 'ALL PASS');
process.exit(fail ? 1 : 0);
