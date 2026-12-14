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

// ---- Review round 2 (2026-12-14): the text rules below. Synthetic values only. ----
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const steps = readSrc('app/report-savings-steps.js');
const engine = readSrc('app/report-engine.js');
const measure = readSrc('computations/measure-savings.js');
// fix 1, 2: the monthly note prints the one rule text; the overlap lead names no other page
{
  assert.ok(/RPT_SAV_MONTH_RULE : RPT_SAV_MONTH_RULE_SHORT/.test(engine), 'the monthly note of the cost pages prints RPT_SAV_MONTH_RULE (in full once, then the short sentence)');
  assert.ok(!/split over the months by the share of the building use of each month/.test(engine), 'the old note is gone');
  assert.ok(!/HVAC Load Estimate page/.test(steps), 'no page that the proposal does not have');
  ok('fix 1, 2: the monthly note prints RPT_SAV_MONTH_RULE; the overlap lead does not name an HVAC Load Estimate page');
}
// fix 8: kW with enough digits that the printed line is true
{
  assert.strictEqual(sb2._msKwText(1.2958, (v) => v * 748, 969.2), '1.296', '1.3 x 748 = 972.4, not 969: three digits make the printed line true (1.296 x 748 = 969.4)');
  assert.strictEqual(sb2._msKwText(1.3, (v) => v * 100, 130), '1.3', 'a value that is true at two digits stays short');
  assert.ok(/'30%'|vacancy ' \+ calcNum\(r\.vacancy_pct_used\) \+ '% x control effectiveness ' \+ calcNum\(inp\.control_factor\) \+ '%/.test(measure), 'no space before the percent sign');
  // the remaining factor of an overlap row: more digits where 5 digits make the printed product false
  vm.runInContext(source('app/report-savings-steps.js', /function _rptSavOverlapLeftText\(/), sb);
  const o = { base: 73275.8, remaining: 0.669853, saved: 73275.8 * (1 - 0.669853) };
  const qty = (v) => Number(v.toFixed(1)).toLocaleString('en-US', { maximumFractionDigits: 1 });
  const left = sb._rptSavOverlapLeftText(o, qty);
  assert.strictEqual(qty(73275.8 * (1 - Number(left))), qty(o.saved), 'base x (1 - left) = saved with the printed left: ' + left);
  ok('fix 8: printed kW and the remaining factor of an overlap row make the printed arithmetic true');
}
// fix 9, 17: the share of fans has a name; the occupied hours row is not printed for lighting
{
  assert.ok(!/ x pass /.test(measure), 'no "x pass" in the step lines');
  assert.ok(/x share of fans /.test(measure));
  assert.strictEqual(sb2.MS_OWNERS.lightingPhotocell.noWindow, true);
  assert.strictEqual(sb2.MS_OWNERS.lightingOccupancy.noWindow, true);
  assert.ok(!sb2.MS_OWNERS.ahu_economizer.noWindow, 'a weather measure keeps the row');
  ok('fix 9, 17: "x share of fans 0.7"; no occupied hours row for the photocell and the lighting occupancy measures');
}
// fix 10: an overlap row that saves nothing is not printed
{
  vm.runInContext(source('app/report-savings-steps.js', /function _rptSavOverlapSaves\(/), sb);
  assert.strictEqual(sb._rptSavOverlapSaves({ parts: [{ saved: 0 }, { saved: 0 }] }), false);
  assert.strictEqual(sb._rptSavOverlapSaves({ parts: [{ saved: 0 }, { saved: 3 }] }), true);
  ok('fix 10: an overlap row whose parts all save 0 is dropped');
}
// fix 5: the source of the base where the bills are yearly totals
{
  vm.runInContext("var PRICING_YEARLY_BILLS_WORDS = 'yearly totals; the months are split from the yearly total by a weather model';", sb2);
  vm.runInContext(source('app/pricing-estimator.js', /function _pricingEndUseSourceLabel\(/), sb2);
  const e = { basis: 'measured', sourceLabel: 'HVAC Load Estimate: Measured from the bills (the 3 lowest months set the base load), From 12 months of baseline bills' };
  assert.strictEqual(sb2._pricingEndUseSourceLabel(e, { estimatedMonthly: true }), 'HVAC Load Estimate: from the bills, yearly totals; the months are split from the yearly total by a weather model');
  assert.strictEqual(sb2._pricingEndUseSourceLabel(e, { estimatedMonthly: false }), 'HVAC Load Estimate: Measured from the bills (the 3 lowest months set the base load), from 12 months of baseline bills');
  ok('fix 5: yearly bills say "from the bills, yearly totals; the months are split ..."; real monthly bills keep their words with "from" in lower case');
}
// fix 3: the Full Scope savings count only the room CO2 sensors of the rooms of the estimate
{
  vm.runInContext('function rptCount(n) { return String(n); }', sb2);
  vm.runInContext(source('app/report-engine.js', /function _rptA36FullScopeCo2SavingsText\(/), sb2);
  const sd = { roomCo2: { qty: 192 }, option: { 'full-scope': { co2: [{ hasData: true, rooms: 20 }, { hasData: true, rooms: 12 }] } } };
  assert.strictEqual(sb2._rptA36FullScopeCo2SavingsText(sd), 'Full Scope savings count only the 32 CO2 sensors in meeting and program rooms, not all 192 room CO2 sensors.');
  sd.roomCo2.qty = 32;
  assert.strictEqual(sb2._rptA36FullScopeCo2SavingsText(sd), '', 'every sensor counted: no sentence');
  assert.strictEqual(sb2._rptA36FullScopeCo2SavingsText(null), '');
  ok('fix 3: "Full Scope savings count only the 32 CO2 sensors in meeting and program rooms, not all 192 room CO2 sensors."');
}
// fix 6, 12, 14: one name for an override and a setpoint; the points of the cost table in plain words
{
  ['hwOverride: \'hot water supply setpoint\'', 'hwDpOverride: \'hot water differential pressure setpoint\'', 'chwDpOverride: \'chilled water differential pressure setpoint\'', 'satOverride: \'supply air temperature setpoint\'', 'spOverride: \'duct static pressure setpoint\''].forEach((s) =>
    assert.ok(engine.indexOf(s) > -1, 'one name per setpoint: ' + s),
  );
  assert.ok(/function _rptA36OverrideMeasureName\(/.test(engine) && /_rptA36OverrideMeasureName\(it\.label \|\| it\.key\)/.test(steps), 'the steps pages and the monthly tables print the same override name');
  vm.runInContext(source('app/report-engine.js', /function _rptA36PointSplitText\(/), sb2);
  assert.strictEqual(sb2._rptA36PointSplitText(33, 9), '33 priced as separate cost lines and 9 included in the device prices');
  assert.ok(/ASHRAE \(American Society of Heating, Refrigerating and Air-Conditioning Engineers\) Guideline 36/.test(engine), 'ASHRAE is spelled out once at first use');
  assert.ok(!/that ASHRAE 36 calls for|Every ASHRAE 36 device|Full Scope completes ASHRAE 36|every applicable ASHRAE 36 optimization|closer to ASHRAE 36 over time|To meet ASHRAE 36,/.test(engine), 'the proposal says ASHRAE Guideline 36');
  ok('fix 6, 12, 14: override measures take the name of the work; one name per setpoint; ASHRAE Guideline 36; the control points of the cost table in plain words');
}
// fix 13, 15: the terms list and the stated assumptions
{
  ['cfm', 'gpm', 'Btu', 'COP', 'AFUE', 'VAV', 'Enthalpy', 'Equipment Matrix', 'HVAC Load Estimate', 'PNNL'].forEach((t) => assert.ok(new RegExp("\\['" + t + "', '").test(steps), 'term: ' + t));
  assert.ok(/The threshold of this rule and the AFUE of/.test(measure) && /are stated assumptions/.test(measure), 'the AFUE and the threshold are stated assumptions');
  assert.ok(/average rate of the library: it includes the fixed charges and the demand charges/.test(steps), 'Step 1 says what the rate is');
  ok('fix 13, 15: Terms used (10 terms); the heating fuel input says the threshold and the AFUE are stated assumptions; Step 1 says the rate is the average rate');
}
console.log(n + ' checks passed');
