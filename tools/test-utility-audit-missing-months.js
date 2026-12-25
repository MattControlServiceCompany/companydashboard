// tools/test-utility-audit-missing-months.js - the Utility Audit panel says what a yearly amount is made of.
// Run: node tools/test-utility-audit-missing-months.js
// SYNTHETIC data only. Loads the REAL collectUtilityAuditData (computations/report-data.js) and the REAL
// renderUtilityAuditPanel (app/utility-data.js) into a Node vm; the page is a stub object with innerHTML.
//   1 the amounts (kWh, therms, cost, EUI) are what they were: this test holds known values
//   2 a meter with fewer than 12 months gives "N of 12 months", the title names the missing months
//   3 a building with no meter of a commodity says "No <commodity> meter"; a meter of real zeros keeps 0
//   4 the Campus Total says how many buildings have missing months
//   5 names in the title and the two footnotes are escaped
//   6 months are counted per building and commodity (any meter); a meter gap says "Gap in X of Y meters"; a replaced meter says nothing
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
  {
    id: 'b5',
    name: 'Epsilon',
    sqft: 1000,
    meters: [
      { id: 'e5a', commodity: 'Electric', meter: 'M-100', bills: bills('e5a-', range(2025, 1, 12), () => elec(0, 1000)) },
      { id: 'e5b', commodity: 'Electric', meter: 'M-200', bills: bills('e5b-', [[2025, 6], [2025, 8], [2025, 9]], () => elec(0, 100)) }, // July missing between its own rows
    ],
  },
  {
    id: 'b6',
    name: 'Zeta',
    sqft: 1000,
    meters: [
      { id: 'e6a', commodity: 'Electric', bills: bills('e6a-', range(2025, 1, 5), () => elec(0, 1000)) }, // replaced meter: ends in May
      { id: 'e6b', commodity: 'Electric', bills: bills('e6b-', range(2025, 6, 12), () => elec(0, 1000)) },
    ],
  },
  {
    id: 'b7',
    name: 'Eta',
    sqft: 1000,
    meters: [
      { id: 'e7a', commodity: 'Electric', account: 'ACC-7', bills: bills('e7a-', range(2025, 1, 12), () => elec(0, 1000)) },
      { id: 'e7b', commodity: 'Electric', account: 'ACC-8', bills: [] }, // no bills while the other meter has bills
    ],
  },
  {
    id: 'b8',
    name: 'Theta',
    sqft: 1000,
    meters: [
      { id: 'e8a', commodity: 'Electric', meter: 'T-1', bills: bills('e8a-', range(2025, 1, 12), () => elec(0, 1000)) },
      { id: 'e8b', commodity: 'Electric', meter: 'T-2', bills: bills('e8b-', range(2025, 1, 3), () => elec(0, 10)) }, // 3 months, no gap in its own span
    ],
  },
  {
    id: 'b9',
    name: 'Iota',
    sqft: 1000,
    meters: [
      { id: 'e9a', commodity: 'Electric', meter: 'I-1', bills: bills('e9a-', range(2024, 6, 12).concat(range(2025, 1, 5)), () => elec(0, 1000)) }, // replaced after 12 bills
      { id: 'e9b', commodity: 'Electric', meter: 'I-2', bills: bills('e9b-', range(2025, 6, 12), () => elec(0, 1000)) },
    ],
  },
];
const store = {
  en_projects: [{ id: 'p1', name: 'Synth <Project>', customerId: 'c1', scope: { buildingIds: ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9'] } }],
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
assert(data.buildings.length === 9 && data.campus.flags.noMeter.join() === 'Gamma & Co', 'one building has no meter');

// 1b energy use intensity of the campus: a building with no square footage enters neither the energy nor the area
{
  const all = data.campus.campusEUI;
  const energyOf = (rows) => rows.reduce((sum, b) => sum + b.kBtu, 0);
  assert(Math.abs(all - energyOf(data.buildings) / data.campus.totalSqft) < 1e-9, 'every building with energy has an area: total energy / total area');
  vm.runInContext("utilityData.c1.buildings.find((b) => b.id === 'b8').sqft = 0;", ctx);
  const without = ctx.collectUtilityAuditData('p1', null);
  const withArea = without.buildings.filter((b) => b.hasSqft);
  assert(withArea.length === 7 && without.campus.flags.noSqft.join() === 'Gamma & Co,Theta' && without.buildings.find((b) => b.name === 'Theta').kBtu > 0, 'Theta has energy and no area');
  assert(Math.abs(without.campus.campusEUI - energyOf(withArea) / without.campus.totalSqft) < 1e-9, 'campus value of the 7 buildings with an area only: ' + without.campus.campusEUI);
  assert(without.campus.totalCost === data.campus.totalCost, 'the campus cost still holds every building');
  assert(ctx.collectUtilityAuditData('p1', ['b8']).campus.campusEUI === null, 'no building with an area: a dash, never 0');
  vm.runInContext("utilityData.c1.buildings.find((b) => b.id === 'b8').sqft = 1000;", ctx);
}

// 2 months in the window
assert(A.commodities.Electric.coverage.months === 12 && !A.commodities.Electric.coverage.gaps.length, 'Alpha electric has 12 months');
assert(A.commodities.Gas.coverage.months === 7, 'Alpha gas has 7 months');
assert(A.commodities.Gas.coverage.missing.join() === '2025-01,2025-02,2025-03,2025-04,2025-05', 'Alpha gas lacks January to May 2025: ' + A.commodities.Gas.coverage.missing);
assert(D.commodities.Gas.coverage.months === 11 && D.commodities.Gas.coverage.missing.join() === '2025-03', 'Delta gas: the 12 months that end in January 2026 lack March 2025 (the 12 newest rows still give the amount)');
assert(B.commodities.Electric.coverage === null, 'no meter: no coverage');
assert(A.commodities.Electric.meters === 1 && B.commodities.Electric.meters === 0 && B.commodities.Gas.meters === 1, 'meters are counted per commodity');
assert(data.campus.flags.missingMonths.join() === 'Alpha <Hall>,Delta,Epsilon,Eta', 'buildings with a note: ' + data.campus.flags.missingMonths);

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
  delta = rowOf('Delta'),
  epsilon = rowOf('Epsilon'),
  zeta = rowOf('Zeta'),
  eta = rowOf('Eta'),
  theta = rowOf('Theta'),
  iota = rowOf('Iota');
assert(/7 of 12 months/.test(alpha), 'Alpha row says 7 of 12 months');
assert(/title="Gas: missing January 2025, February 2025, March 2025, April 2025, May 2025"/.test(alpha), 'Alpha gas cell title names the missing months');
assert(!/No gas meter|No electric meter/.test(alpha), 'Alpha has both meters');
assert(/No electric meter/.test(beta) && !/No gas meter/.test(beta), 'Beta says No electric meter');
assert(/No propane meter/.test(beta) && /No propane meter/.test(alpha), 'no propane meter is named');
assert(!/of 12 months/.test(beta), 'Beta has no missing months');
assert(!/No electric meter/.test(delta) && /0 \/ \$0/.test(delta), 'Delta meter of real zeros keeps 0 / $0');
assert(/no meter/.test(gamma) && !/No electric meter/.test(gamma), 'a building with no meter at all keeps the old text');
assert(/11 of 12 months/.test(delta) && /title="Gas: missing March 2025. Gas: the amount also holds January 2025"/.test(delta), 'Delta lacks March 2025 in its 12 months and its amount holds January 2025');
assert(/4 buildings with missing months/.test(html), 'Campus Total counts the buildings with missing months');
// 6 per building and commodity
assert(/Gap in 1 of 2 meters/.test(epsilon) && !/of 12 months/.test(epsilon), 'Epsilon: 12 months, one meter has a gap');
assert(/title="Electric: missing July 2025 on meter M-200"/.test(epsilon), 'Epsilon title names the month and the meter number');
assert(!/Gap in|of 12 months/.test(zeta), 'Zeta: a replaced meter gives no note');
assert(/Gap in 1 of 2 meters/.test(eta) && /title="Electric: no bills on meter ACC-8"/.test(eta), 'Eta: a meter with no bills while another has bills; the account number names it');
assert(/Holds older months/.test(iota) && !/Gap in|of 12 months/.test(iota) && /title="Electric: the amount also holds June 2024, July 2024, August 2024, September 2024, October 2024, November 2024, December 2024"/.test(iota), 'Iota: a replaced meter with 12 rows of its own: the amount reaches back before the 12 months, and the note says it');
assert(!/Holds older months/.test(epsilon + zeta + eta + theta), 'no older month: no such note');
assert(!/Gap in|of 12 months/.test(theta), 'Theta: a short meter with no gap of its own gives no note');
assert(/Gap in 1 of 2 meters/.test(rowOf('Epsilon')), 'Epsilon note is in the total cell too');
assert(html.includes('Synth &lt;Project&gt;') && !html.includes('Synth <Project>'), 'the title is escaped');
assert(/no meter\/bill data on file: Gamma &amp; Co/.test(html) && !html.includes('Gamma & Co<'), 'the no-meter footnote is escaped');
assert(!/<Hall>/.test(html), 'a name never gets into the page as a tag');
// the amounts in the page did not change
assert(/12,000 \/ \$1,200/.test(alpha) && /700 \/ \$700/.test(alpha), 'Alpha amounts in the page');

console.log('test-utility-audit-missing-months: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
