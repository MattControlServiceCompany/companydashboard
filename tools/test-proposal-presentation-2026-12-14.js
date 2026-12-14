// tools/test-proposal-presentation-2026-12-14.js - presentation rules of the Service Proposal text (no number changes). SYNTHETIC values only; plain node (the functions are read
// from the source files and run in a vm sandbox). Run: node tools/test-proposal-presentation-2026-12-14.js   (exit 0 = all pass)
//   (The overlap lines of the savings steps were removed with the steps, Matt 2026-12-14.)
//   2. Yearly bills: the basis sentence says the months are split from the yearly total when the bills are yearly totals; real monthly bills keep the old sentence.
//   3. Pagination: the rows of one group (rows marked keepWithNextRow) never split across two pages when the group fits a page.
const vm = require('vm'),
  fs = require('fs'),
  path = require('path'),
  assert = require('assert');
const ROOT = path.join(__dirname, '..');
let n = 0;
const ok = (m) => {
  n++;
  console.log('PASS ' + m);
};
// The source text of one top-level function (or var statement block) from its first line to the closing brace at column 0.
const source = (rel, startRe) => {
  const text = fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
  const m = startRe.exec(text);
  assert.ok(m, 'found ' + startRe);
  const end = text.indexOf('\n}\n', m.index);
  return text.slice(m.index, end + 3);
};
const sb = { console, Math, Number, JSON };
vm.createContext(sb);
vm.runInContext("var PRICING_YEARLY_BILLS_WORDS = 'yearly totals; the months are split from the yearly total by a weather model';", sb);
vm.runInContext(source('app/pricing-estimator.js', /function _pricingYearlyBillsNote\(/), sb);
vm.runInContext(source('app/pricing-estimator.js', /function _pricingEstimateBasisText\(/), sb);
vm.runInContext(source('app/report-engine.js', /function _rptPaginateTokens\(/), sb);

// 2. yearly bills
{
  const noMonthly = { estimated: 0, of: 3 };
  assert.strictEqual(sb._pricingYearlyBillsNote(noMonthly), '');
  assert.strictEqual(sb._pricingYearlyBillsNote(null), '');
  assert.strictEqual(sb._pricingYearlyBillsNote({ estimated: 3, of: 3 }), 'yearly totals; the months are split from the yearly total by a weather model');
  assert.strictEqual(sb._pricingYearlyBillsNote({ estimated: 2, of: 3 }), 'for 2 of the 3 buildings the bills are yearly totals; the months are split from the yearly total by a weather model');
  const old = "Savings are estimated with engineering formulas for each measure (fan and pump laws, airflow and heat transfer with typical Test City weather) from each building's 2025 utility use and its equipment.";
  assert.strictEqual(sb._pricingEstimateBasisText('2025', 'Test City', noMonthly), old);
  assert.strictEqual(sb._pricingEstimateBasisText('2025', 'Test City'), old);
  assert.strictEqual(
    sb._pricingEstimateBasisText('2025', 'Test City', { estimated: 3, of: 3 }),
    "Savings are estimated with engineering formulas for each measure (fan and pump laws, airflow and heat transfer with typical Test City weather) from each building's 2025 utility use (yearly totals; the months are split from the yearly total by a weather model) and its equipment.",
  );
  ok('basis sentence: real monthly bills keep the old text; yearly totals say the months are split by a weather model');
}

// 3. keep a group together
{
  const row = (g, last) => ({ type: 'row', html: '<tr>' + g + '</tr>', estH: 40, keepWithNextRow: !last });
  // 3 groups of 3 rows (120 px each), a page holds 200 px: the second group never starts on page 1 with only a part
  const tokens = [];
  ['A', 'B', 'C'].forEach((g) => [0, 1, 2].forEach((i) => tokens.push(row(g, i === 2))));
  const chunks = JSON.parse(JSON.stringify(sb._rptPaginateTokens(tokens, 200, 200, 2)));
  chunks.forEach((c) => {
    const groups = {};
    c.forEach((t) => (groups[t.html] = (groups[t.html] || 0) + 1));
    Object.keys(groups).forEach((k) => assert.strictEqual(groups[k], 3, 'group ' + k + ' is whole on its page: ' + JSON.stringify(groups)));
  });
  assert.strictEqual(chunks.length, 3);
  // tokens with no mark split as before
  const plain = tokens.map((t) => ({ type: 'row', html: t.html, estH: 40 }));
  assert.strictEqual(sb._rptPaginateTokens(plain, 200, 200, 2).length, 2);
  // a group taller than a page still splits (it cannot fit)
  const big = [0, 1, 2, 3, 4, 5].map((i) => row('X', i === 5));
  assert.strictEqual(sb._rptPaginateTokens(big, 100, 100, 2).length > 1, true);
  ok('pagination: the rows of a group that fits a page stay on one page; unmarked rows and oversize groups split as before');
}

// ---- The optional room CO2 sentence of the Cost Estimate tab (the proposal tables print no sentence since 2026-12-14; the tab keeps it). Synthetic values only. ----
// ---- Review round 1 (2026-12-14): the text rules below. Synthetic values only. ----
const sb2 = { console, Math, Number, JSON, String, Object, Array, isFinite, parseFloat, parseInt, Date, window: {}, document: { getElementById: () => ({}), createElement: () => ({ style: {} }), head: { appendChild() {} }, addEventListener() {}, readyState: 'complete', body: { appendChild() {} } } };
vm.createContext(sb2);
['lib/calc-trace.js', 'computations/measure-savings.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sb2, { filename: f }));
vm.runInContext("var RPT_BODY_PX = 11; function _escHtml(s) { return String(s); } var PRICING_YEARLY_BILLS_WORDS = 'x';", sb2);
vm.runInContext(source('app/pricing-estimator.js', /function _pricingEstimateBasisText\(/), sb2);
vm.runInContext(source('app/pricing-estimator.js', /function _pricingYearlyBillsNote\(/), sb2);
vm.runInContext(source('app/pricing-estimator.js', /function _pricingZoneCo2EstimateText\(/), sb2);

// 1. the optional room CO2 savings sentence names the optional sensors, not the whole Recommended option
{
  const est = { display: { likely: 7500, years: 4 }, year: '2025', weatherCity: 'Test City', yearlyBills: null };
  const t = sb2._pricingZoneCo2EstimateText(est, true, 32).savings;
  assert.strictEqual(t, 'The 32 optional CO2 sensors (Recommended option): estimated savings $7,500 per year; estimated payback about 4 years.');
  assert.strictEqual(sb2._pricingZoneCo2EstimateText(est, true, 1).savings.indexOf('The 1 optional CO2 sensor (Recommended option)'), 0);
  assert.strictEqual(sb2._pricingZoneCo2EstimateText(est, true).savings.indexOf('The optional CO2 sensors (Recommended option)'), 0);
  ok('room CO2 savings sentence: "The N optional CO2 sensors (Recommended option): ..."');
}

console.log(n + ' checks passed');
