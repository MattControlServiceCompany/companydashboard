// tools/test-sot-high-2026-12-08.js - single-source-of-truth fixes of backlog 5e42826b (HIGH duplicates D31, D1, D2, D13, D8). SYNTHETIC data, no browser.
// The same changes were checked on the real live data in a vm: every number of collectReportData (6 projects x annual, Q1, Q2, Q3 2026) is identical
// before and after D31, D1, D2, D13; only getBuildingAllBillsCost moves (D8, see the change log).
// Run: node tools/test-sot-high-2026-12-08.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const report = read('app/report-engine.js');

// D31: ONE proposal price rounding function
const sbRound = {};
vm.createContext(sbRound);
const roundSrc = read('app/audit-estimate.js');
const a = roundSrc.indexOf('function auditEstRoundProposalPrice');
vm.runInContext(roundSrc.slice(a, roundSrc.indexOf('\n}\n', a) + 3), sbRound);
const rnd = (v) => vm.runInContext('auditEstRoundProposalPrice(' + v + ')', sbRound);
ok(rnd(84377.8) === 84400 && rnd(96107.8) === 96200, 'D31: $84,377.80 -> $84,400, $96,107.80 -> $96,200');
ok(rnd(84400) === 84400 && rnd(1000.004) === 1000 && rnd(1000.5) === 1100, 'D31: a $100 multiple stays, cents round first, $1,000.50 -> $1,100');
ok(rnd(84400.00000000001) === 84400, 'D31: a float residue never rounds a full $100 up');
ok(rnd(null) === 0, 'D31: no total -> 0 (the callers of the report test _rptHasTierTotal first)');
ok(!/function _rptRoundUp100/.test(report), 'D31: the second rounding function _rptRoundUp100 is deleted');
ok(/_rptHasTierTotal\(t\.grand\) \? auditEstRoundProposalPrice\(t\.grand\)/.test(report) && /var totalR = auditEstRoundProposalPrice\(grand\)/.test(report), 'D31: _rptTierTotal and _rptFootTier call the owner');

// D1, D2: actual usage of the report comes from the getMeterSavings row and the owner parsers, never parseFloat of a bill field
ok(!/rawUsageByYm/.test(report), 'D1: report-engine.js holds no second per-month actual usage map');
ok(/const actUsage = _savRow\.actUsage != null \? _savRow\.actUsage : r\.usage;/.test(report), 'D1: the period usage is the row actUsage of getMeterSavings');
ok(/const _act = _eRow\.actUsage != null \? _eRow\.actUsage : r\.usage;/.test(report), 'D1: the EUI usage is the same row actUsage');
ok(/kwh: m\.commodity === 'Electric' \? parseBillNumberOrZero\(bill\.kwh\) \|\| parseBillNumberOrZero\(bill\.usage\) : 0,/.test(report), 'D2: Appendix D kWh reads parseBillNumberOrZero');
const fmt = {};
vm.createContext(fmt);
vm.runInContext(read('lib/formatting.js'), fmt);
ok(vm.runInContext("parseBillNumberOrZero('4,271.5') || parseBillNumberOrZero('')", fmt) === 4271.5, 'D2: a bill kWh printed with a thousands comma reads 4271.5 (parseFloat read 4)');

// D13: the baseline use by calendar month of the EUI is the use of the baseline record the cost and the table read
ok(/const blByCalMo = _blBase \? baselineUsageByCalMo\(m, _blBase\.map\) : \{\};/.test(report), 'D13: blByCalMo is built from the getMeterBaselineMonths record');
ok(!/const _blMaps = buildMoMap\(m, blRows, bills, incl\);/.test(report), 'D13: no second buildMoMap of the baseline rows for the EUI');

// D8: the all-bills cost of a building is the sum of getBillChargesCost (project cost basis), in the same vm as the site
const store = {
  en_projects: [{ id: 7, name: 'Synthetic', customerId: 'c1', scope: {} }],
  en_customers: [{ id: 'c1', name: 'Synthetic' }],
  en_utility_c1: { buildings: [{ id: 'b1', name: 'Hall', sqft: 1000, meters: [{ id: 'g1', name: 'Gas', commodity: 'Gas', billUnit: 'Therms', inclusive: true, bills: [{ id: 'x1', start: '2025-01-01', end: '2025-01-31', days: 31, therms: 100, totalCost: '7,398.79' }] }] }] },
};
const sb = {
  console, TextEncoder, TextDecoder, URL, Blob, structuredClone, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0,
  document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, classList: { add() {} } }) },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, navigator: { userAgent: 'node' },
  sget: (k, d) => (store[k] === undefined ? d : JSON.parse(JSON.stringify(store[k]))), sset() { return Promise.resolve(); },
  DB: { isReady: () => true, get: (k, d) => (store[k] === undefined ? d : store[k]), set() {}, remove() {}, on() {}, onChange() {} },
};
sb.window = sb; sb.self = sb; sb.addEventListener = () => {};
vm.createContext(sb);
['lib/date-helpers.js', 'lib/formatting.js', 'lib/unit-conversion.js', 'lib/bill-row.js', 'computations/physics.js', 'computations/rates.js', 'computations/savings.js', 'computations/eui.js', 'computations/bill-flags.js', 'computations/bill-layout.js', 'computations/normalization.js', 'computations/hvac-enduse.js', 'app/utility-data.js'].forEach((f) => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sb, { filename: f });
});
vm.runInContext('function isCalcCommodity() { return true; } projects = sget("en_projects", []); utilityData = {}; sget("en_customers", []).forEach(function (c) { var d = sget("en_utility_" + c.id, null); if (d) utilityData[c.id] = d; });', sb);
const allBills = vm.runInContext('(function () { var b = getUDBldgs(7)[0]; return { all: getBuildingAllBillsCost(7, b), owner: getBillChargesCost(b.meters[0].bills[0], "Gas", getProjectCostBasis(7)) }; })()', sb);
ok(allBills.all === allBills.owner && Math.abs(allBills.all - 7398.79) < 0.005, 'D8: a gas bill printed "7,398.79" counts 7398.79 in the all-bills cost (the old parseFloat read 7): ' + JSON.stringify(allBills));
ok(!/parseFloat\(bill\.totalCost\) \|\| getBillGasCost\(bill\)/.test(read('app/utility-data.js')), 'D8: the inline totalCost || getBillGasCost || cost chain is gone');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
