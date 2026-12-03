// tools/test-utility-data-owners.js - SYNTHETIC values only (fake ids, no client names). Pins that app/utility-data.js calls the owners
// instead of computing a second copy (duplicate audit 2026-12-02, batch B3a). Run: node tools/test-utility-data-owners.js (exit 0 = pass)
//   1. (removed: all-bills cost stays the bill total; pending owner decision)
//   2. the project baseline sum counts the meters the savings count: in the baseline AND in a calculated commodity.
//   3. the CSC value of a column = computeCscSplit (computations/csc.js), also for a negative quarter.
//   4. 1 Mcf = 10 therms in the unit table, the same as computations/savings.js; a printed heat factor does not change it.
//   5. the old per-project migration and the dead helpers are gone.
'use strict';
const fs = require('fs'),
  path = require('path'),
  vm = require('vm'),
  assert = require('assert');
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\u0000/g, '');
let n = 0;
const ok = (m) => {
  n++;
  console.log('PASS ' + m);
};
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, m + ': ' + a + ' vs ' + b);

// ---- sandbox: the real files, a small in-memory store ----
const PID = 7001;
const CID = 'cust_7001';
const mkBill = (over) => Object.assign({ id: 'x', start: '2025-03-01', end: '2025-03-31' }, over);
const gasBill = mkBill({ id: 'g1', therms: '100', gasCharge: '300', customerCharge: '20', franchiseFee: '15', totalCost: '340' });
const elecBill = mkBill({ id: 'e1', kwh: '1000', kwhCost: '100', customerCharge: '10', totalCost: '110' });
const waterBill = mkBill({ id: 'w1', totalCost: '999', waterUsage: '5' });
const store = {
  en_projects: [{ id: PID, name: 'Synthetic', customerId: CID, scope: { buildingIds: ['b1'], meterExcludeIds: ['mE2'] }, calcCommodities: ['Electric', 'Gas'] }],
  en_customers: [{ id: CID, name: 'Synthetic' }],
};
store['en_utility_' + CID] = {
  buildings: [
    {
      id: 'b1',
      name: 'Building 1',
      sqft: 1000,
      meters: [
        { id: 'mG', commodity: 'Gas', bills: [gasBill], baseline: { months: ['2025-01', '2025-02', '2025-03'] } },
        { id: 'mE', commodity: 'Electric', bills: [elecBill], baseline: { months: ['2025-01', '2025-02', '2025-03'] } },
        { id: 'mE2', commodity: 'Electric', bills: [elecBill], baseline: { months: ['2025-01', '2025-02', '2025-03'] } }, // left out of the baseline
        { id: 'mW', commodity: 'Water', bills: [waterBill], baseline: { months: ['2025-01', '2025-02', '2025-03'] } }, // not a calculated commodity
      ],
    },
  ],
};
const sb = { console, TextEncoder, TextDecoder, __store: store };
sb.window = sb;
sb.addEventListener = () => {};
sb.document = { body: { contains: () => false }, getElementById: () => null };
vm.createContext(sb);
vm.runInContext(
  `function sget(k, fb) { return Object.prototype.hasOwnProperty.call(__store, k) ? JSON.parse(JSON.stringify(__store[k])) : fb; }
   function sset(k, v) { __store[k] = JSON.parse(JSON.stringify(v)); return Promise.resolve(); }
   var DB = { get: sget, set: sset, remove: function (k) { delete __store[k]; }, isReady: function () { return false; } };
   var showToast = function () {};
   var projects = sget('en_projects', []);`,
  sb,
);
['computations/physics.js', 'lib/date-helpers.js', 'lib/formatting.js', 'computations/rates.js', 'computations/regression.js', 'computations/normalization.js', 'computations/savings.js', 'computations/csc.js', 'app/utility-data.js'].forEach((f) =>
  vm.runInContext(read(f), sb, { filename: f }),
);
// isCalcCommodity lives in app/core.js; cut the one function from the real file
{
  const core = read('app/core.js');
  const a = core.indexOf('function isCalcCommodity(');
  assert.ok(a > 0, 'isCalcCommodity found in app/core.js');
  const end = /\r?\n}\r?\n/.exec(core.slice(a));
  vm.runInContext(core.slice(a, a + end.index + end[0].length), sb, { filename: 'app/core.js (isCalcCommodity)' });
}
vm.runInContext("utilityData = {}; utilityData['" + CID + "'] = sget('en_utility_" + CID + "', null);", sb);
const run = (code) => vm.runInContext(code, sb);
const J = (code) => JSON.parse(run('JSON.stringify(' + code + ')'));

// ---- 1. (removed) all-bills cost and blended-rate cost stay on the bill total: changing them moves the Cost Estimate (rate method, pending owner decision).

// ---- 2. the baseline meter set = the meters the savings count ----
{
  // the baseline owner is replaced by a stub that returns the meter id as its cost: this test pins WHICH meters are added, not the baseline math
  run(`var getMeterBaselineMonths = function (m) { return { byMo: { 0: { cost: { mG: 1000, mE: 200, mE2: 30, mW: 4 }[m.id] } } }; };
       var getWeatherForBuilding = function () { return { byYm: {} }; };`);
  const map = J("aggBaseMoMapForBldgs(getUDBldgs(" + PID + "), 'fixed', " + PID + ')');
  assert.strictEqual(map[0], 1200, 'only mG (1000) and mE (200): mE2 is left out of the baseline, mW (water) is not a calculated commodity');
  const meters = J('getProjectBaselineMeters(' + PID + ').map(function (x) { return x.m.id; })').sort();
  assert.deepStrictEqual(meters, ['mE', 'mG'], 'getProjectBaselineMeters lists the same two meters');
  ok('project baseline $ sum counts the same meters as the savings (calculated commodity, not left out)');
}

// ---- 3. CSC value = computeCscSplit ----
{
  const split = (act, pct, mode, fixed, nMos) => J('computeCscSplit(' + [act, pct, JSON.stringify(mode), fixed, nMos].join(',') + ')');
  assert.strictEqual(split(10000, 60, 'pct', 500, 3).csc, 6000);
  assert.strictEqual(split(-500, 60, 'pct', 500, 3).csc, 0, 'a negative quarter pays no CSC share');
  assert.strictEqual(split(-500, 60, 'pct', 500, 3).client, 0, 'and no client share (floorQuarterSavings)');
  assert.strictEqual(split(10000, 60, 'fixed', 500, 3).csc, 1500, 'fixed mode: 500 x 3 months');
  assert.strictEqual(split(-500, 60, 'fixed', 500, 3).csc, 0);
  const src = read('app/utility-data.js');
  const a = src.indexOf('function getCscVal(');
  const body = src.slice(a, a + /\r?\n  }\r?\n/.exec(src.slice(a)).index);
  assert.ok(/computeCscSplit\(/.test(body), 'getCscVal calls computeCscSplit');
  assert.ok(!/act \* cscPct/.test(body) && !/act <= 0/.test(body), 'getCscVal keeps no second copy of the split rule');
  ok('CSC value of a column = computeCscSplit, including a negative quarter');
}

// ---- 4. (removed) Mcf factor 10 vs 10.37 is pending owner decision M4; the unit table is unchanged.

// ---- 5. removed code ----
{
  const src = read('app/utility-data.js');
  ['_selfHealCustomersAndScope', '_legacyBlobToMigrate', '_copyLegacyBlobToCustomer', 'avgSavPctAcrossBldgs', 'function renderUDBldgList', 'function setNormMode', 'function getMeterDemandDisplayUnit', 'function maStat'].forEach((t) =>
    assert.ok(!src.includes(t), t + ' is gone'),
  );
  assert.ok(!/sget\('en_utility_' \+ P\.id/.test(src), 'no read of the legacy per-project key en_utility_<projId>');
  ok('legacy migration and dead helpers are gone');
}
console.log('\n' + n + ' checks passed');
