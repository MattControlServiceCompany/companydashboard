// tools/test-utility-audit-missing-months.js - the Utility Audit panel says what a yearly amount is made of.
// Run: node tools/test-utility-audit-missing-months.js
// SYNTHETIC data only. Loads the REAL collectUtilityAuditData (computations/report-data.js) and the REAL
// renderUtilityAuditPanel (app/utility-data.js) into a Node vm; the page is a stub object with innerHTML.
//   1 the amounts (kWh, therms, cost, EUI) are what they were: this test holds known values
//   2 a meter with fewer than 12 months gives "N of 12 months", the title names the missing months
//   3 a building with no meter of a commodity says "No <commodity> meter"; a meter of real zeros keeps 0
//   4 the Campus Total says how many buildings have missing months
//   5 names in the title and the two footnotes are escaped
const vm = require('vm');
const { makeContext, fnSource } = require('./bill-flags-sandbox.js');
const fs = require('fs');
const path = require('path');
const REPO = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(REPO, f), 'utf8');
let passed = 0,
  failed = 0;
function assert(c, m) {
  if (c) passed++;
  else {
    failed++;
    console.log('  FAIL: ' + m);
  }
}

const ctx = makeContext();
vm.runInContext(read('computations/eui.js'), ctx);
vm.runInContext(read('computations/regression.js'), ctx);
vm.runInContext(read('computations/report-data.js'), ctx);
vm.runInContext(['presentedMonthRange', '_presentedMonthLabel'].map((n) => fnSource('computations/savings.js', n)).join('\n'), ctx);
vm.runInContext(['_resolveCustomerId', 'getUDProj', 'getUDBldgs', '_auditCoverage', 'renderUtilityAuditPanel'].map((n) => fnSource('app/utility-data.js', n)).join('\n'), ctx);

const d = (y, m, day) => y + '-' + String(m).padStart(2, '0') + '-' + String(day).padStart(2, '0');
const lastDay = (y, m) => new Date(y, m, 0).getDate();
// monthly bills, first day to last day of the month, for the listed [year, month] pairs
function bills(prefix, months, make) {
  return months.map(([y, m], i) => ({ id: prefix + i, start: d(y, m, 1), end: d(y, m, lastDay(y, m)), ...make(i) }));
}
const range = (y, m1, m2) => Array.from({ length: m2 - m1 + 1 }, (_, i) => [y, m1 + i]);
const elec = (n, kwh) => ({ kwh: String(kwh), kwhCost: String(kwh * 0.1), totalCost: String(kwh * 0.1) });
const gas = (th) => ({ therms: String(th), gasCharge: String(th), customerCharge: '0', fuelAdjustment: '0', thermCost: String(th), totalCost: String(th) });

const buildings = [
  {
    id: 'b1',
    name: 'Alpha <Hall>',
    sqft: 10000,
    meters: [
      { id: 'e1', commodity: 'Electric', bills: bills('e1-', range(2025, 1, 12), () => elec(0, 1000)) },
      { id: 'g1', commodity: 'Gas', bills: bills('g1-', range(2025, 6, 12), () => gas(100)) }, // 7 months: June to December
    ],
  },
  { id: 'b2', name: 'Beta', sqft: 5000, meters: [{ id: 'g2', commodity: 'Gas', bills: bills('g2-', range(2025, 1, 12), () => gas(50)) }] }, // no electric meter
  { id: 'b3', name: 'Gamma & Co', sqft: 0, meters: [] }, // no meter at all
  {
    id: 'b4',
    name: 'Delta',
    sqft: 2000,
    meters: [
      { id: 'e4', commodity: 'Electric', bills: bills('e4-', range(2025, 1, 12), () => elec(0, 0)) }, // a meter of real zeros
      { id: 'g4', commodity: 'Gas', bills: bills('g4-', [[2025, 1], [2025, 2], [2025, 4], [2025, 5], [2025, 6], [2025, 7], [2025, 8], [2025, 9], [2025, 10], [2025, 11], [2025, 12], [2026, 1]], () => gas(10)) }, // 12 rows, March missing
    ],
  },
];
const store = {
  en_projects: [{ id: 'p1', name: 'Synth <Project>', customerId: 'c1', scope: { buildingIds: ['b1', 'b2', 'b3', 'b4'] } }],
  en_customers: [{ id: 'c1' }],
};
ctx.__store = store;
ctx.__buildings = JSON.parse(JSON.stringify(buildings));
vm.runInContext("var sget = (k, d) => (__store[k] === undefined ? d : __store[k]); var projects = __store.en_projects; var utilityData = { c1: { buildings: __buildings } };", ctx);

const data = ctx.collectUtilityAuditData('p1', null);
const byName = {};
data.buildings.forEach((b) => (byName[b.name] = b));
const A = byName['Alpha <Hall>'],
  B = byName['Beta'],
  D = byName['Delta'];

// 1 amounts: known values (these held before the change too)
assert(Math.round(A.commodities.Electric.kwh) === 12000 && Math.round(A.commodities.Electric.cost) === 1200, 'Alpha electric 12,000 kWh and $1,200: ' + JSON.stringify(A.commodities.Electric));
assert(Math.round(A.commodities.Gas.therms) === 700 && Math.round(A.commodities.Gas.cost) === 700, 'Alpha gas 700 therms and $700 (7 months)');
assert(Math.round(B.commodities.Gas.therms) === 600, 'Beta gas 600 therms');
assert(Math.round(D.commodities.Gas.therms) === 120, 'Delta gas: the 12 newest rows, 120 therms');
assert(data.buildings.length === 4 && data.campus.flags.noMeter.join() === 'Gamma & Co', 'one building has no meter');

// 2 months in the window
assert(A.commodities.Electric.incomplete.length === 0, 'Alpha electric has 12 months');
assert(A.commodities.Gas.incomplete.length === 1 && A.commodities.Gas.incomplete[0].months === 7, 'Alpha gas has 7 months');
assert(A.commodities.Gas.incomplete[0].missing.join() === '2025-01,2025-02,2025-03,2025-04,2025-05', 'Alpha gas lacks January to May 2025: ' + A.commodities.Gas.incomplete[0].missing);
assert(D.commodities.Gas.incomplete.length === 0, 'Delta gas has 12 rows (they span 13 calendar months; that is reported, not changed)');
assert(A.commodities.Electric.meters === 1 && B.commodities.Electric.meters === 0 && B.commodities.Gas.meters === 1, 'meters are counted per commodity');
assert(data.campus.flags.missingMonths.join() === 'Alpha <Hall>', 'one building has missing months');

// 3 to 5 the panel
const content = { innerHTML: '' };
ctx.__content = content;
ctx.__bldgs = buildings;
vm.runInContext("renderUtilityAuditPanel(__content, __bldgs, 'Synth <Project>', 'p1');", ctx);
const html = content.innerHTML;
const rowOf = (name) => {
  const i = html.indexOf('>' + name + '</td>');
  return html.slice(i, html.indexOf('</tr>', i));
};
const alpha = rowOf('Alpha &lt;Hall&gt;'),
  beta = rowOf('Beta'),
  gamma = rowOf('Gamma &amp; Co'),
  delta = rowOf('Delta');
assert(/7 of 12 months/.test(alpha), 'Alpha row says 7 of 12 months');
assert(/title="Gas: missing January 2025, February 2025, March 2025, April 2025, May 2025"/.test(alpha), 'Alpha gas cell title names the missing months');
assert(!/No gas meter|No electric meter/.test(alpha), 'Alpha has both meters');
assert(/No electric meter/.test(beta) && !/No gas meter/.test(beta), 'Beta says No electric meter');
assert(/No propane meter/.test(beta) && /No propane meter/.test(alpha), 'no propane meter is named');
assert(!/of 12 months/.test(beta), 'Beta has no missing months');
assert(!/No electric meter/.test(delta) && /0 \/ \$0/.test(delta), 'Delta meter of real zeros keeps 0 / $0');
assert(/no meter/.test(gamma) && !/No electric meter/.test(gamma), 'a building with no meter at all keeps the old text');
assert(!/of 12 months/.test(delta), 'Delta has 12 rows: no text');
assert(/1 building with missing months/.test(html), 'Campus Total counts the buildings with missing months');
assert(html.includes('Synth &lt;Project&gt;') && !html.includes('Synth <Project>'), 'the title is escaped');
assert(/no meter\/bill data on file: Gamma &amp; Co/.test(html) && !html.includes('Gamma & Co<'), 'the no-meter footnote is escaped');
assert(!/<Hall>/.test(html), 'a name never gets into the page as a tag');
// the amounts in the page did not change
assert(/12,000 \/ \$1,200/.test(alpha) && /700 \/ \$700/.test(alpha), 'Alpha amounts in the page');

console.log('test-utility-audit-missing-months: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
