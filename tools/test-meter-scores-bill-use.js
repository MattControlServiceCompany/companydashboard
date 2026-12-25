'use strict';
// The meter scores read the use of a bill with the one reader getBillUsageOrNull (computations/savings.js).
//   A  computeAnomalyScores: the actual use of a Water or Sewer month is the use of its bills, not 0; Electric and Gas are unchanged
//   B  computeMeterQualityScore: a bill with a use has no missing field, in each commodity; a bill with no use has one; the last
//      three bills are the newest by date, in each stored order; a commodity with no use (Stormwater) is not marked down
// Run: node tools/test-meter-scores-bill-use.js   SYNTHETIC data only. Loads the REAL functions in a Node vm.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const monthRuleSource = require('./month-rule-src.js');
const { fnSource } = monthRuleSource;
const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(
  [
    read('lib/formatting.js'),
    monthRuleSource(),
    fnSource(read('computations/savings.js'), 'resolveGasUsageThermsOrNull'),
    fnSource(read('computations/savings.js'), 'getBillUsageOrNull'),
    fnSource(read('computations/anomaly-detection.js'), 'computeAnomalyScores'),
    fnSource(read('computations/data-quality.js'), 'computeMeterQualityScore'),
    'var computeMeterFlagSummary = function () { return { flaggedBills: 0 }; };', // the flags have their own tests
  ].join('\n\n'),
  sandbox,
);

const USE_FIELD = { Electric: 'kwh', Gas: 'therms', Water: 'waterUsage', Sewer: 'sewerUsage', Propane: 'gallonsDelivered' };
const monthsOf = (year, count) => Array.from({ length: count }, (_, i) => year + '-' + String(i + 1).padStart(2, '0'));
const lastDay = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 0)).toISOString().slice(0, 10);
const billOf = (commodity, ym, use) => ({ start: ym + '-01', end: lastDay(ym), totalCost: 50, [USE_FIELD[commodity]]: use });
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('PASS ' + name); };

const baselineMonths = monthsOf(2025, 12);
const actualUse = { '2026-01': 1100, '2026-02': 900, '2026-03': 1300, '2026-04': 1000 };
for (const commodity of ['Electric', 'Gas', 'Water', 'Sewer']) {
  check('A ' + commodity + ': the actual use of a month is the use of its bill', () => {
    const bills = baselineMonths.map((ym) => billOf(commodity, ym, 1000)).concat(Object.keys(actualUse).map((ym) => billOf(commodity, ym, actualUse[ym])));
    const rows = bills.map((bill) => ({ ym: bill.start.slice(0, 7), usage: bill[USE_FIELD[commodity]] }));
    const meter = { commodity, baseline: { months: baselineMonths }, bills };
    const scores = sandbox.computeAnomalyScores(meter, rows, rows.slice(0, 12), bills, true);
    assert.deepStrictEqual(Object.keys(scores).map((ym) => [ym, scores[ym].actual, scores[ym].predicted]), Object.keys(actualUse).map((ym) => [ym, actualUse[ym], 1000]));
  });
}

const completeness = (commodity, bills) => sandbox.computeMeterQualityScore({ commodity, bills }, { meters: [] }).components.fieldCompleteness;
for (const commodity of Object.keys(USE_FIELD)) {
  check('B ' + commodity + ': no missing field with a use (also a use of 0), one missing field for a bill with no use', () => {
    const [first, second, third] = monthsOf(2026, 3);
    assert.strictEqual(completeness(commodity, [billOf(commodity, first, 10), billOf(commodity, second, 0), billOf(commodity, third, 30)]).detail, '0 missing fields');
    assert.strictEqual(completeness(commodity, [billOf(commodity, first, 10), billOf(commodity, second, 20), billOf(commodity, third, null)]).detail, '1 missing field');
  });
}
check('B the last three bills are the newest by date, also when the stored order is newest first', () => {
  const bills = monthsOf(2026, 6).map((ym, i) => billOf('Electric', ym, i < 3 ? null : 10));
  assert.strictEqual(completeness('Electric', bills).detail, '0 missing fields');
  assert.strictEqual(completeness('Electric', bills.slice().reverse()).detail, '0 missing fields');
});
check('B a commodity with no use (Stormwater) has three fields for each bill, not four', () => {
  const bills = monthsOf(2026, 3).map((ym) => ({ start: ym + '-01', end: lastDay(ym), totalCost: 5 }));
  const fields = completeness('Stormwater', bills);
  assert.deepStrictEqual([fields.detail, fields.rawValue, fields.rawMax, fields.points], ['0 missing fields', 9, 9, 20]);
});
console.log('meter scores and bill use: ' + passed + ' passed');
