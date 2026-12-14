// tools/test-proposal-presentation-2026-12-14.js - presentation rules of the Service Proposal text (no number changes). SYNTHETIC values only; plain node (the functions are read
// from the source files and run in a vm sandbox). Run: node tools/test-proposal-presentation-2026-12-14.js   (exit 0 = all pass)
//   1. Overlap lines: the printed saved / printed base rounds to the printed share (4 digits); the fewest decimals that make it true.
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
vm.runInContext(source('app/report-savings-steps.js', /function _rptSavOverlapQtyFormat\(/), sb);
vm.runInContext("var PRICING_YEARLY_BILLS_WORDS = 'yearly totals; the months are split from the yearly total by a weather model';", sb);
vm.runInContext(source('app/pricing-estimator.js', /function _pricingYearlyBillsNote\(/), sb);
vm.runInContext(source('app/pricing-estimator.js', /function _pricingEstimateBasisText\(/), sb);
vm.runInContext(source('app/report-engine.js', /function _rptPaginateTokens\(/), sb);

// 1. overlap lines
{
  const num = (t) => Number(String(t).replace(/,/g, ''));
  const make = (base, saves) => {
    const shares = saves.map((s) => s / base);
    const remaining = shares.reduce((a, s) => a * (1 - Number(s.toFixed(4))), 1);
    return { base: base, parts: saves.map((s, i) => ({ saved: s, share: shares[i] })), remaining: remaining, saved: base * (1 - remaining) };
  };
  const cases = [make(3050.2, [306.2, 0]), make(73176.4, [1969.3, 22836.4]), make(6521.3, [1169.4]), make(500, [250])];
  cases.forEach((o) => {
    const fmt = sb._rptSavOverlapQtyFormat(JSON.parse(JSON.stringify(o)));
    o.parts.forEach((p) => {
      assert.strictEqual((num(fmt(p.saved)) / num(fmt(o.base))).toFixed(4), p.share.toFixed(4), 'printed saved / printed base = printed share: ' + fmt(p.saved) + ' / ' + fmt(o.base));
    });
  });
  // the case of the review: 306 / 3,050 = 0.1004 was false with whole numbers
  const f = sb._rptSavOverlapQtyFormat(cases[0]);
  assert.strictEqual(f(306.2), '306.2');
  assert.strictEqual(f(0), '0');
  assert.strictEqual(f(3050.2), '3,050.2');
  // a row that is true with whole numbers prints whole numbers
  assert.strictEqual(sb._rptSavOverlapQtyFormat(cases[3])(250), '250');
  ok('overlap lines: the printed arithmetic is true, with the fewest decimals');
}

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

// ---- Review round 1 (2026-12-14): the text rules below. Synthetic values only. ----
const sb2 = { console, Math, Number, JSON, String, Object, Array, isFinite, parseFloat, parseInt, Date, window: {}, document: { getElementById: () => ({}), createElement: () => ({ style: {} }), head: { appendChild() {} }, addEventListener() {}, readyState: 'complete', body: { appendChild() {} } } };
vm.createContext(sb2);
['lib/calc-trace.js', 'computations/measure-savings.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sb2, { filename: f }));
vm.runInContext("var RPT_BODY_PX = 11; function _escHtml(s) { return String(s); } var PRICING_YEARLY_BILLS_WORDS = 'x';", sb2);
vm.runInContext(source('app/pricing-estimator.js', /function _pricingEstimateBasisText\(/), sb2);
vm.runInContext(source('app/pricing-estimator.js', /function _pricingYearlyBillsNote\(/), sb2);
vm.runInContext(source('app/pricing-estimator.js', /function _pricingZoneCo2EstimateText\(/), sb2);
['_rptSavInt', '_rptSavUsd', '_rptSavQty1', '_rptSavCents', '_rptSavRate', '_rptSavUnits', '_rptSavUnitCell', '_rptSavTd', '_rptSavRow', '_rptSavResultRows', '_rptSavTextStyle', '_rptSavParagraph', '_rptSavHowComponents', '_rptSavSource'].forEach((fn) =>
  vm.runInContext(source('app/report-savings-steps.js', new RegExp('function ' + fn + '\\(')), sb2),
);
vm.runInContext("var RPT_SAV_COUNT_UNITS = { units: 'unit', circuits: 'circuit', spaces: 'space', rooms: 'room', sensors: 'sensor', boxes: 'box' }; var SV_LEVEL_WORDS = { bill: 'utility bill', matrix: 'Equipment Matrix' }; function _rptSavValueText(v) { return String(v); }", sb2);

// 1. the optional room CO2 savings sentence names the optional sensors, not the whole Recommended option
{
  const est = { display: { likely: 7500, years: 4 }, year: '2025', weatherCity: 'Test City', yearlyBills: null };
  const t = sb2._pricingZoneCo2EstimateText(est, true, 32).savings;
  assert.strictEqual(t, 'The 32 optional CO2 sensors (Recommended option): estimated savings $7,500 per year; estimated payback about 4 years.');
  assert.strictEqual(sb2._pricingZoneCo2EstimateText(est, true, 1).savings.indexOf('The 1 optional CO2 sensor (Recommended option)'), 0);
  assert.strictEqual(sb2._pricingZoneCo2EstimateText(est, true).savings.indexOf('The optional CO2 sensors (Recommended option)'), 0);
  ok('room CO2 savings sentence: "The N optional CO2 sensors (Recommended option): ..."');
}

// 3. the "five steps" text is true: room CO2 and a measure with no saving show the result only
{
  const html = sb2._rptSavHowComponents({ example: null })[0].html;
  assert.ok(/Most estimates follow the same five steps/.test(html) && /room CO2 sensor estimate and a measure with no saving show the result only/.test(html));
  assert.ok(!/Each estimate follows the same five steps/.test(html) && !/every measure/.test(html));
  ok('How the Savings Are Estimated: "Most estimates follow the same five steps ... show the result only"');
}

// 6. the "not scaled" lines: one short reason, no nested parentheses
{
  const B = { endUse: { cool: { annual: 100, label: 'Cooling', unit: 'kWh', basis: 'rule', sourceLabel: 'Rule of thumb, From 12 months of baseline bills' }, fan: { annual: 100, label: 'Fans', unit: 'kWh', basis: 'method', sourceLabel: 'Equipment Matrix supply fans' } } };
  const lineOf = (r) => r.steps[0].numeric;
  const cool = sb2._msScale(B, 'cool', 1000, 500, 'kWh', 'cooling energy saved');
  const fan = sb2._msScale(B, 'fan', 1000, 500, 'kWh', 'fan energy saved');
  const part = sb2._msScale(B, 'fan', 1000, 500, 'kWh', 'fan energy saved', 'the fan units with a drive');
  [cool, fan, part].forEach((r) => {
    const s = lineOf(r);
    assert.ok(/\(not scaled: [^()]+\)/.test(s), 'one pair of parentheses, no nesting: ' + s);
    assert.ok(!/basis:|not applied/.test(s), s);
  });
  assert.ok(/the cooling use of the building is a rule-of-thumb share of the bills, not a measured value/.test(lineOf(cool)));
  assert.ok(/the fans use of the building comes from equipment size and run hours, which are estimates, not meter values/.test(lineOf(fan)));
  assert.strictEqual(sb2._msHourRangeText(5, 21), '5:00 to 21:00'); // 12
  // the cap sentence: says what the limit is, and that it sets the result when it binds
  const bound = sb2._msCapNote(2000, 0.34, 1700, 'minimum airflow 40% to 30%');
  const free = sb2._msCapNote(900, 0.34, 900, 'minimum airflow 40% to 30%');
  assert.strictEqual(sb2._msCapText(2000, 5000, 0.34, 1700, 'therms'), 'min(2,000 therms, 0.34 x heating base 5,000 therms) = 1,700 therms / yr', 'the numeric line is the formula and ends in its result; the sentence is the step note');
  assert.ok(/limited to 34% of the building heating base, from a published study of large offices \(PNNL-21569, minimum airflow 40% to 30%\)\. The limit sets this result\./.test(bound), bound);
  assert.ok(!/The limit sets this result/.test(free) && /does not bind/.test(free), free);
  ok('scale lines have a short plain reason; the reheat limit is explained and named when it sets the result; occupied hours read 5:00 to 21:00');
}

// 8, 10. the source of the heat fuel and the unit of a count of one
{
  assert.strictEqual(sb2._rptSavSource({ level: 'bill', source: 'the bills: 3,048 therms a year follow the weather' }), 'utility bills: 3,048 therms a year follow the weather');
  assert.strictEqual(sb2._rptSavSource({ level: 'matrix', source: 'Equipment Matrix: 25 of 25 terminal units show a reheat coil' }), 'Equipment Matrix: 25 of 25 terminal units show a reheat coil');
  assert.strictEqual(sb2._rptSavUnitCell('circuits', 1), 'circuit');
  assert.strictEqual(sb2._rptSavUnitCell('circuits', 6), 'circuits');
  assert.strictEqual(sb2._rptSavUnitCell('units', 1), 'unit');
  assert.strictEqual(sb2._rptSavUnitCell('F', 1), '\u00b0F');
  ok('source "utility bills: ..." and singular unit words at a count of one');
}

// 9. a library with no gas meter and 0 therms prints no rate
{
  const item = { kwh: { likely: 1000 }, therms: { likely: 0 }, unitCost: { elec: 0.1, gas: 1.293843 }, usd: { likely: 100 }, ms: null };
  const rowsText = (noGas, therms) => {
    const it = Object.assign({}, item, { therms: { likely: therms } });
    return sb2._rptSavResultRows(it, noGas).join('');
  };
  assert.ok(/no gas use on the bills: \$0/.test(rowsText(true, 0)) && !/1\.293843/.test(rowsText(true, 0)));
  assert.ok(/0\.0 therms x \$1\.293843\/therm = \$0\.00/.test(rowsText(false, 0)), 'a building with a gas meter keeps its rate line');
  assert.ok(/12\.0 therms x \$1\.293843/.test(rowsText(true, 12)), 'a gas saving above 0 keeps its rate line');
  ok('0 therms in a library with no gas meter prints "no gas use on the bills: $0" and no rate');
}
console.log(n + ' checks passed');
