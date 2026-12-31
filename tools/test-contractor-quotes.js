/**
 * test-contractor-quotes.js  (2026-12-23, backlog 1734799a step 1)
 *
 * Contractor quote fields on a thirdParty cost line (computations/cost-lines.js) and the readers on them. Synthetic data only. No browser.
 *   1. quoteLineProblems: a complete quote has none; each missing field gives exactly its one sentence, in the fixed order.
 *   2. validUntil: the day before today (ended), the day of (valid), the day after (valid).
 *   3. A date text that is not a real date ("2026-13-45") counts as not entered. A price typed as text.
 *   4. The Solar calculator line says "Estimate from the Solar calculator, not a quote", nothing else.
 *   5. A line from before the quote fields existed gets the same sentences (fields read as empty).
 *   6. projQuoteItems on a project with two measures; the Cost Estimate roll-up shows "Complete", "N items missing" or a dash.
 *   7. A quote edit moves no total, net cost or payback.
 * Usage: node tools/test-contractor-quotes.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.join(__dirname, '..');
const CL = require('../computations/cost-lines.js');

let fails = 0;
function ok(cond, msg) {
  console.log((cond ? 'PASS ' : 'FAIL ') + msg);
  if (!cond) fails++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const TODAY = '2026-12-23';
const complete = () =>
  CL.newCostLine('thirdParty', { vendor: 'Sample Contractor', amount: 12500, quoteNumber: 'Q-100', quoteDate: '2026-12-01', validUntil: '2027-01-31', lifeYears: 15, scope: 'Replace motor' });

// 1. complete and each missing field
ok(same(CL.quoteLineProblems(complete(), TODAY), []), 'complete quote has no problem');
const missing = [
  ['amount', null, 'No price'],
  ['vendor', '  ', 'No contractor name'],
  ['quoteNumber', '', 'No quote number'],
  ['quoteDate', '', 'No quote date'],
  ['validUntil', '', 'No valid until date'],
  ['lifeYears', null, 'No expected life'],
];
missing.forEach(([field, value, sentence]) => {
  const line = complete();
  line[field] = value;
  ok(same(CL.quoteLineProblems(line, TODAY), [sentence]), 'only "' + sentence + '" when ' + field + ' is empty');
});
const empty = CL.newCostLine('thirdParty');
ok(
  same(CL.quoteLineProblems(empty, TODAY), ['No price', 'No contractor name', 'No quote number', 'No quote date', 'No valid until date', 'No expected life']),
  'an empty new line gives the six sentences in order',
);
ok(empty.quoteNumber === '' && empty.quoteDate === '' && empty.validUntil === '' && empty.lifeYears === null && empty.scope === '', 'newCostLine makes the quote fields empty');
ok(!('quoteNumber' in CL.newCostLine('labor')), 'a labor line gets no quote fields');
ok(same(CL.quoteLineProblems(CL.newCostLine('labor'), TODAY), []), 'a line of another kind has no quote problems');

// 2. validUntil around today
[['2026-12-22', ['Quote ended 2026-12-22']], ['2026-12-23', []], ['2026-12-24', []]].forEach(([date, expected]) => {
  const line = complete();
  line.validUntil = date;
  ok(same(CL.quoteLineProblems(line, TODAY), expected), 'valid until ' + date + ' on ' + TODAY + ': ' + (expected.join('') || 'valid'));
});

// 3. bad date text, text price
{
  const line = complete();
  line.validUntil = '2026-13-45';
  ok(same(CL.quoteLineProblems(line, TODAY), ['No valid until date']), '"2026-13-45" counts as not entered');
  line.validUntil = '2026-02-30';
  ok(same(CL.quoteLineProblems(line, TODAY), ['No valid until date']), '"2026-02-30" counts as not entered');
  const quoteDate = complete();
  quoteDate.quoteDate = '12/01/2026';
  ok(same(CL.quoteLineProblems(quoteDate, TODAY), ['No quote date']), 'a quote date not in yyyy-mm-dd counts as not entered');
  const textPrice = complete();
  textPrice.amount = '12500';
  ok(same(CL.quoteLineProblems(textPrice, TODAY), []), 'a price typed as text "12500" counts as a price');
  textPrice.amount = 'about ten thousand';
  ok(same(CL.quoteLineProblems(textPrice, TODAY), ['No price']), 'a price typed as words is no price');
  textPrice.amount = 0;
  ok(same(CL.quoteLineProblems(textPrice, TODAY), ['No price']), 'a price of 0 is no price');
}

// 4. Solar line
{
  const solar = CL.newCostLine('thirdParty', { label: 'Solar PV array', amount: 50000, source: 'solarCalculator' });
  ok(same(CL.quoteLineProblems(solar, TODAY), ['Estimate from the Solar calculator, not a quote']), 'Solar line: one sentence, not six');
  const calc = fs.readFileSync(path.join(REPO, 'app', 'calculators.js'), 'utf8');
  const start = calc.indexOf('function solarCostLines');
  const sb = { newCostLine: CL.newCostLine };
  vm.createContext(sb);
  vm.runInContext(calc.slice(start, calc.indexOf('// solarCostSizeKw', start)), sb);
  const lines = vm.runInContext('solarCostLines(100, 2.5, 30)', sb);
  ok(lines.length === 2 && lines[0].kind === 'thirdParty' && lines[0].source === 'solarCalculator', 'solarCostLines marks its system line with source solarCalculator');
  ok(same(CL.quoteLineProblems(lines[0], TODAY), ['Estimate from the Solar calculator, not a quote']), 'the real Solar line is an estimate, not a quote');
  ok(same(CL.quoteLineProblems(lines[1], TODAY), []), 'the Solar tax credit line has no quote problems');
}

// 5. old line without the new fields
{
  const old = { id: 'cl1', kind: 'thirdParty', label: 'Old work', vendor: 'Sample Contractor', hours: null, amount: 9000, note: '' };
  ok(same(CL.quoteLineProblems(old, TODAY), ['No quote number', 'No quote date', 'No valid until date', 'No expected life']), 'an old line reads the new fields as empty');
  ok(CL.measureCostTotals({ costLines: [old] }, 100).gross === 9000, 'an old line costs what it cost');
}

// 6. projQuoteItems and the roll-up column on a synthetic project
const cut = (rel, startMark, endMark) => {
  const t = fs.readFileSync(path.join(REPO, rel), 'utf8');
  const i = t.indexOf(startMark);
  if (i < 0) throw new Error('mark not found: ' + startMark);
  return t.slice(i, t.indexOf(endMark, i));
};
const measureA = {
  id: 'mA', selected: true, msrNum: '1', bldgId: 'b1', desc: 'Motor replacement',
  costLines: [complete(), CL.newCostLine('labor', { hours: 4 })],
};
const measureB = {
  id: 'mB', selected: true, msrNum: '2', bldgId: 'b1', desc: 'Lighting',
  costLines: [CL.newCostLine('thirdParty', { vendor: 'Sample Contractor', amount: 4000 })],
};
const measureC = { id: 'mC', selected: true, msrNum: '3', bldgId: 'b1', desc: 'Setpoints', costLines: [CL.newCostLine('parts', { amount: 100 })] };
const measureOff = { id: 'mD', selected: false, msrNum: '4', bldgId: 'b1', desc: 'Not selected', costLines: [CL.newCostLine('thirdParty', { amount: 1 })] };
const proj = { id: 'p1', savingsData: { measures: [measureA, measureB, measureC, measureOff], blRates: {} } };
const sb = {
  console,
  sget: () => null,
  sset() {},
  projects: [proj],
  getProjSavingsData: () => proj.savingsData,
  getProjMeasures: () => ({ handEntered: proj.savingsData.measures.filter((m) => m.selected !== false), derived: [] }),
  ensureProjSavingsData: () => proj.savingsData,
  calcMeasureDollars: () => ({ total: 4000, kwh: 4000, kw: 0, gas: 0, propane: 0, monthly: Array.from({ length: 12 }, () => ({ total: 4000 / 12 })) }),
  measureRatesNow: () => ({}),
  _pricingGetConfig: () => ({ hourlyRate: 150 }),
  getUDBldg: () => ({ id: 'b1', name: 'Test Building 1' }),
  _pricingFmt: (n) => '$' + Math.round(n).toLocaleString(),
};
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(REPO, 'lib', 'date-helpers.js'), 'utf8'), sb);
vm.runInContext(fs.readFileSync(path.join(REPO, 'lib', 'formatting.js'), 'utf8'), sb);
vm.runInContext(fs.readFileSync(path.join(REPO, 'computations', 'cost-lines.js'), 'utf8'), sb);
require('./estimate-percent-sandbox.js')(sb, REPO); // overhead and profit of a contractor quote (CQ-D1)
vm.runInContext(cut('app/energy-savings.js', '// ── Cost lines and payback (Phase 7', 'function msrCostRefresh'), sb);
vm.runInContext(cut('app/pricing-estimator.js', 'function _pricingSelectedMeasures', 'function _pricingGetBudget'), sb);
{
  const items = sb.projQuoteItems('p1', TODAY);
  ok(items.length === 2, 'projQuoteItems: two contractor lines (the labor line, the parts line and the unselected measure are left out)');
  ok(items[0].measureId === 'mA' && items[0].measureName === 'Motor replacement' && items[0].bldgId === 'b1' && items[0].line === measureA.costLines[0], 'projQuoteItems: first item names its measure, building and line');
  ok(same(items[0].problems, []), 'projQuoteItems: the complete quote has no problem');
  ok(items[1].measureId === 'mB' && same(items[1].problems, ['No quote number', 'No quote date', 'No valid until date', 'No expected life']), 'projQuoteItems: the second quote lists what is missing');
}
{
  const html = sb._pricingMeasureCostRollupHTML('p1');
  const rows = html.split('<tr>').slice(2);
  ok(/Contractor quote<\/th>/.test(html), 'roll-up has the column "Contractor quote"');
  ok(/Complete<\/td>/.test(rows[0]), 'roll-up row 1 (complete quote): "Complete"');
  ok(/4 items missing/.test(rows[1]) && /No quote number\. No quote date\./.test(rows[1]) && /title="No quote number/.test(rows[1]), 'roll-up row 2: "4 items missing", the sentences in the title and in the row');
  ok(/text-align:center">\u2014<\/td>$/.test(rows[2].replace('</tr>', '')) || /\u2014<\/td><\/tr>/.test(rows[2]), 'roll-up row 3 (no contractor line): a dash');
}

// 7. filling the quote fields moves no total, net cost or payback
{
  const before = JSON.stringify(sb.msrCostSummary('p1', measureB));
  Object.assign(measureB.costLines[0], { quoteNumber: 'Q-100', quoteDate: '2026-12-01', validUntil: '2027-01-31', lifeYears: 12, scope: 'Replace fixtures' });
  const after = JSON.stringify(sb.msrCostSummary('p1', measureB));
  ok(before === after, 'filling the quote fields leaves the totals, net cost and payback of the measure the same');
  ok(same(sb.projQuoteItems('p1', TODAY)[1].problems, []), 'the filled quote has no problem');
}

console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
