// tools/test-utility-audit-gas-cost-ua-d1.js - UA-D1 (Matt 2026-12-30, "Include it"): the Utility Audit gas cost = gas charge + customer charge
// (getBillChargesCost with the cost basis of the project), not the gas charge alone and not the whole bill. Electric stays the bill total.
// Run: node tools/test-utility-audit-gas-cost-ua-d1.js   SYNTHETIC data only.
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const { makeContext, fnSource } = require('./bill-flags-sandbox.js');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(REPO, f), 'utf8');
let passed = 0, failed = 0;
const assert = (c, m) => { if (c) passed++; else { failed++; console.log('  FAIL: ' + m); } };

const ctx = makeContext();
['computations/eui.js', 'computations/regression.js', 'computations/report-data.js', 'computations/rates.js'].forEach((f) => vm.runInContext(read(f), ctx));
vm.runInContext(['presentedMonthRange', '_presentedMonthLabel'].map((n) => fnSource('computations/savings.js', n)).join('\n'), ctx);
vm.runInContext(['_resolveCustomerId', 'getUDProj', 'getUDBldgs'].map((n) => fnSource('app/utility-data.js', n)).join('\n'), ctx);

const month = (y, m) => ({ start: y + '-' + String(m).padStart(2, '0') + '-01', end: y + '-' + String(m).padStart(2, '0') + '-' + new Date(y, m, 0).getDate() });
// gas: gas charge 100, customer charge 20, a credit of 5 on the bill, bill total 115. Electric: bill total 500.
const gasBills = Array.from({ length: 12 }, (_, i) => ({ id: 'g' + i, ...month(2025, i + 1), therms: '100', gasCharge: '100', customerCharge: '20', totalCost: '115' }));
const elecBills = Array.from({ length: 12 }, (_, i) => ({ id: 'e' + i, ...month(2025, i + 1), kwh: '1000', totalCost: '500' }));
const store = { en_projects: [{ id: 'p1', name: 'Synth', customerId: 'c1', scope: { buildingIds: ['b1'] } }], en_customers: [{ id: 'c1' }] };
ctx.__store = store;
ctx.__b = [{ id: 'b1', name: 'Alpha', sqft: 10000, meters: [{ id: 'g1', commodity: 'Gas', bills: gasBills }, { id: 'e1', commodity: 'Electric', bills: elecBills }] }];
vm.runInContext("var sget = (k, d) => (__store[k] === undefined ? d : __store[k]); var projects = __store.en_projects; var utilityData = { c1: { buildings: __b } };", ctx);
const near = (a, b) => Math.abs(a - b) < 0.01;
const row = ctx.collectUtilityAuditData('p1', null).buildings[0];
assert(near(row.commodities.Gas.cost, 12 * 120), 'gas cost = gas charge + customer charge = 1,440 (got ' + row.commodities.Gas.cost + ')');
assert(near(row.commodities.Electric.cost, 12 * 500), 'electric cost stays the bill total = 6,000');
assert(near(row.totalCost, 12 * 620), 'the building total = 7,440');
console.log('test-utility-audit-gas-cost-ua-d1: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
