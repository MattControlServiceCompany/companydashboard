// Test: the formula view of the Service Proposal measures on the Energy Savings tab (backlog e14dbf08, 2026-12-08).
// SYNTHETIC fixture ("Test Hall": no client name, no account id), the building of tools/test-measure-savings.js. Run: node tools/test-2026-12-08-savings-formula-view.js
// Owners under test: computations/measure-savings.js (msEstimate), computations/project-savings.js (psSavings / psRollUp), the view text of
// app/energy-savings.js (svMeasureFormulaHtml, svOptionFormulaHtml, between the markers "formula view begin" and "formula view end").
// Checks: (1) the Estimated numbers are the numbers they were before the change (hand values of the known-value tests); (2) there is no Low and High in the
// result of any owner and in any text of the view; (3) the formula view holds each input, each step and the row result; (4) the option view holds the
// overlap numbers, the cost, the payback; (5) the word "likely" is in no visible text of the tab code.
// ROOT can be set (env SAVINGS_ROOT) to run the same numbers against another checkout.
const vm = require('vm'),
  fs = require('fs'),
  path = require('path'),
  assert = require('assert');
const ROOT = process.env.SAVINGS_ROOT || path.join(__dirname, '..');
const { loadSavingsOwners } = require('./savings-sandbox.js');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let n = 0;
const ok = (m) => {
  n++;
  console.log('PASS ' + m);
};
const near = (a, b, m, rel) => assert.ok(Math.abs(a - b) <= Math.abs(b) * (rel || 0.0001) + 1e-9, m + ': ' + a + ' vs ' + b);

const hourly = (v) => Array.from({ length: 24 }, (_, h) => (h >= 8 && h < 18 ? v / 10 : 0));
const WEATHER = { bins: [32.5, 57.5, 77.5], cities: { 4: { temp: Array.from({ length: 12 }, (_, m) => [hourly(m === 0 ? 1000 : 0), hourly(m === 0 ? 1000 : 0), hourly(m === 0 ? 1000 : 0)]), humidity: Array.from({ length: 12 }, () => [new Array(24).fill(100), new Array(24).fill(100), new Array(24).fill(100)]) } } };
const sb = {
  console, Math, JSON, Object, Array, String, Number, isFinite, parseFloat, parseInt, Date, window: {}, BAS_WEATHER_BINS: WEATHER,
  document: { getElementById: () => ({}), createElement: () => ({ style: {} }), head: { appendChild() {} }, addEventListener() {}, readyState: 'complete', body: { appendChild() {} } },
};
vm.createContext(sb);
['lib/calc-trace.js', 'computations/physics.js', 'computations/fan-savings.js', 'app/ecm-calculators.js', 'computations/cost-lines.js', 'computations/measure-savings.js'].forEach((f) =>
  vm.runInContext(read(f), sb, { filename: f }),
);
sb.fanReadUnits = () => ({ units: [], note: 'No Equipment Matrix rows for this project' });
sb.getUDBldg = () => ({ id: 'b', name: 'Test Hall', type: '', sqft: 30000 });
sb.sget = () => [];
loadSavingsOwners(sb, vm, ROOT);
sb._escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const es = read('app/energy-savings.js');
const a = es.indexOf('// formula view begin');
const b = es.indexOf('// formula view end');
assert.ok(a > 0 && b > a, 'the formula view markers exist');
vm.runInContext(es.slice(a, b), sb, { filename: 'app/energy-savings.js (formula view)' });
// The view is now a trace (svMeasureTrace, svOptionTrace) shown by lib/calc-trace.js; these two keep the old test calls short.
vm.runInContext('function svMeasureFormulaHtml(m, K, projId) { return calcTraceHtml(svMeasureTrace(m, K, projId)); } function svOptionFormulaHtml(r, label) { return calcTraceHtml(svOptionTrace(r, label)); }', sb);
const fan = (id, kw) => ({ id, kw, hours: 3640, hoursLevel: 'default', kwLevel: 'default', kwh: kw * 3640, baselineFraction: 1, driveStatus: 'has', reset: { pass: 0.7, level: 'default' } });
sb.B = {
  sqft: 30000, heatFuel: 'gas', reheatFuel: 'gas', reheatFuelSource: { level: 'bill', text: 'synthetic' }, afue: 0.82, cop: 3.5, heatBalanceF: 55,
  counts: { ahu: 2, box: 20, hasVav: true }, reheatEquipment: { terminals: 20, withReheat: 20 }, fanUnits: [fan('a', 5), fan('b', 3)], fanCapKwh: null, base: { cool: 150000, heatEl: 0, heatGas: 6000 },
  bins: [{ t: 32.5, hours: 1000 }, { t: 47.5, hours: 1000 }, { t: 57.5, hours: 1000 }, { t: 62.5, hours: 500 }, { t: 67.5, hours: 500 }, { t: 77.5, hours: 500 }],
  window: { start: 8, stop: 18, level: 'default', source: 'synthetic' }, heatTargetF: 70, coolTargetF: 72, weatherCity: 4,
};
const run = (code) => vm.runInContext(code, sb);
const J = (v) => JSON.parse(JSON.stringify(v));

// The derived measures of one option: duct static reset (fans) and terminal minimum airflow (fans and gas heat) share the fan end use.
const unitCost = { elec: 0.1, gas: 0.8 };
const mk = (key, label, qty, price) => {
  sb._k = key;
  sb._q = qty;
  const ms = J(run('msEstimate(_k, B, _q)'));
  const m = { key, label, building: 'Test Hall', qty, claimed: true, exempt: false, hasData: true, ms, bldOk: true, unitCost, useLabel: '2025', options: { fullScope: true }, prices: { fullScope: price }, price };
  ['kwh', 'therms'].forEach((f) => (m[f] = { likely: ms.likely[f] }));
  m.usd = { likely: run('psDollars(' + ms.likely.kwh + ', ' + ms.likely.therms + ', ' + JSON.stringify(unitCost) + ')') };
  return m;
};
const measures = [mk('ahu_dsp_reset', 'Duct static pressure reset', 2, 3000), mk('terminalStandard', 'Terminal minimum airflow', 10, 5000)];
sb._derived = { measures, optionPrice: { fullScope: 8000 }, external: [] };
const r = J(run("psSavings(_derived, 'fullScope')"));

// 1. The Estimated numbers (hand values of tools/test-measure-savings.js and tools/test-option-savings-estimate.js; the same before and after the change)
near(measures[0].kwh.likely, 5218.6, 'duct static reset kWh', 0.0002);
near(measures[1].therms.likely, 842.9, 'terminal minimum airflow therms', 0.001);
near(measures[1].kwh.likely, 126.4, 'terminal minimum airflow kWh', 0.001);
const fanBase = 8 * 3640;
const f1 = 5218.6 / fanBase;
const f2 = 126.4 / fanBase;
near(r.total.kwh.likely, fanBase * (1 - (1 - f1) * (1 - f2)), 'overlap: the fan end use counted once (product of 1 - share)', 0.0005);
near(r.total.therms.likely, 842.9, 'gas heat: one measure', 0.001);
near(r.total.usd.likely, r.total.kwh.likely * 0.1 + r.total.therms.likely * 0.8, 'dollars = energy x the rate of each fuel', 0.0001);
near(r.total.years.likely, 8000 / r.total.usd.likely, 'payback = cost / yearly savings', 0.0001);
assert.strictEqual(r.display.likely, Math.round(r.total.usd.likely / 100) * 100);
ok('Estimated totals, overlap, dollars and payback have the expected values');

// 2. No Low and High anywhere in the results of the owners
const noLH = (o, where) => {
  const t = JSON.stringify(o);
  assert.ok(!/"low"|"high"/.test(t), 'no low / high key in ' + where);
};
noLH(measures[0].ms, 'msEstimate');
noLH(r.total, 'psRollUp total');
noLH(r.display, 'psRollUp display');
noLH(r.buildings, 'psRollUp buildings');
ok('no Low and High in the estimate, the total, the display, the buildings');

// 3. The measure view holds each input, each step and the row result
const html1 = run('svMeasureFormulaHtml(' + JSON.stringify(measures[0]) + ', null)');
const text = (h) => h.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const t1 = text(html1);
measures[0].ms.likely.inputs.forEach((i) => {
  assert.ok(t1.indexOf(i.name) > -1, 'input name in the view: ' + i.name);
  assert.ok(t1.indexOf(i.source.replace(/^default: /, '')) > -1, 'input source in the view: ' + i.name);
});
measures[0].ms.likely.steps.forEach((s) => {
  assert.ok(t1.indexOf(s.name) > -1 && t1.indexOf(s.formula) > -1, 'step in the view: ' + s.name);
});
assert.ok(t1.indexOf('1 - (0.10 + 0.90 x sqrt(1 - cut)^3)') > -1, 'step formula text');
const rowKwh = Math.round(measures[0].kwh.likely).toLocaleString('en-US');
const rowUsd = '$' + (Math.round(measures[0].usd.likely / 100) * 100).toLocaleString('en-US');
assert.ok(t1.indexOf(rowKwh + ' kWh per year') > -1, 'row kWh in the view: ' + rowKwh);
assert.ok(t1.indexOf(rowUsd) > -1, 'row dollars (rounded) in the view: ' + rowUsd);
assert.ok(t1.indexOf('$0.1000 per kWh') > -1 && t1.indexOf('$0.8000 per therm') > -1, 'the rates of the building are in the view');
assert.ok(t1.indexOf('utility bill') > -1 || t1.indexOf('stated assumption') > -1, 'the source level is in plain words');
assert.ok(!/likely|\blow\b|\bhigh\b|range/i.test(t1.replace('Where it comes from', '')), 'no likely, low, high or range in the measure view: ' + t1.match(/.{0,40}(likely|\blow\b|\bhigh\b|range).{0,40}/i));
ok('measure formula view: inputs with sources, steps with formulas and results, rates, row result');

// 4. The option view holds the measures, the overlap numbers, the cost and the payback
const html2 = run('svOptionFormulaHtml(' + JSON.stringify(r) + ", 'Full Scope')");
const t2 = text(html2);
assert.ok(t2.indexOf('Duct static pressure reset') > -1 && t2.indexOf('Terminal minimum airflow') > -1, 'the measures of the option');
assert.ok(t2.indexOf('Fans') > -1 && t2.indexOf('Gas heating') > -1, 'the end uses');
assert.ok(t2.indexOf(Math.round(fanBase).toLocaleString('en-US') + ' kWh') > -1, 'base use of the fans');
assert.ok(t2.indexOf('$8,000 / ') > -1 && t2.indexOf(Number(r.total.years.likely.toPrecision(4)).toLocaleString('en-US')) > -1, 'cost / yearly savings = payback');
assert.ok(t2.indexOf('$' + (Math.round(r.total.usd.likely / 100) * 100).toLocaleString('en-US')) > -1, 'the option row number');
assert.ok(!/likely|\blow\b|\bhigh\b|range/i.test(t2), 'no likely, low, high or range in the option view: ' + t2.match(/.{0,40}(likely|\blow\b|\bhigh\b|range).{0,40}/i));
ok('option formula view: measures, overlap rule with numbers, cost / savings = payback');

// 4b. Every step of every owner has a unit and a line with the real values that ends in its own result; the stored values are not rounded
const keys = ['ahu_dsp_reset', 'spOverride', 'ahu_sat_reset', 'satOverride', 'ahu_economizer', 'demandCtrl', 'terminalStandard', 'hwp_pump_dp_reset', 'chwDpOverride', 'lightingPhotocell', 'lightingOccupancy'];
let stepCount = 0;
keys.forEach((k) => {
  sb._k = k;
  const e = J(run('msEstimate(_k, B, 2)'));
  assert.ok(e && e.likely, 'estimate for ' + k);
  e.likely.steps.forEach((st) => {
    stepCount++;
    assert.ok(st.unit, k + ' / ' + st.name + ': unit');
    assert.ok(st.numeric, k + ' / ' + st.name + ': numeric line');
    const num = run('calcNum(' + st.value + ')');
    assert.ok(st.numeric.slice(-num.length) === num || st.numeric.slice(-(num.length + st.unit.length + 1)) === num + ' ' + st.unit, k + ' / ' + st.name + ': the numeric line ends with its result "' + num + '" but is "' + st.numeric + '"');
  });
});
sb._k = 'ahu_dsp_reset';
const dsp = J(run('msEstimate(_k, B, 2)')).likely.steps;
assert.strictEqual(dsp[2].numeric.slice(-18), '5,219 kWh per year');
assert.strictEqual(dsp[2].value, 5218.557219833556, 'the stored value is not rounded');
sb._k = 'demandCtrl';
const dcvIn = J(run('msEstimate(_k, B, 2)')).likely.inputs.map((i) => i.name);
assert.ok(dcvIn.indexOf('Heating setpoint (indoor target)') > -1 && dcvIn.indexOf('Heating cutoff (outdoor temperature)') > -1 && dcvIn.indexOf('Cooling cutoff (outdoor temperature)') > -1, 'setpoint and cutoff are separate inputs: ' + dcvIn);
assert.ok(t1.indexOf('With the real values') > -1 && t1.indexOf('1 - (0.10 + 0.90 x sqrt(1 - 0.2)^3) = 0.256') > -1, 'the view holds the numeric line');
assert.strictEqual(run('calcNum(0.294118)'), '0.2941');
assert.strictEqual(run('calcNum(1934.3)'), '1,934');
ok('every step of ' + keys.length + ' owners (' + stepCount + ' steps): unit, numeric line ending in its result; display precision; setpoint and cutoff inputs apart');

// 5. A measure with no estimate shows its reason
const none = { key: 'x', label: 'Item without estimate', building: 'Test Hall', reason: 'no formula for this item', kwh: { likely: 0 }, therms: { likely: 0 }, usd: { likely: 0 }, ms: null };
assert.ok(text(run('svMeasureFormulaHtml(' + JSON.stringify(none) + ', null)')).indexOf('no formula for this item') > -1);
ok('no estimate: the reason is shown');

// 6. The visible word "likely" is not in the tab code strings, and the Source column and the range columns are gone
const render = es.slice(es.indexOf('function _svProposalMeasuresHtml'), es.indexOf('// ── Savings page action handlers'));
assert.ok(/hdr\('Estimated Savings per Year'/.test(render) && !/\$ likely|\$ low|\$ high|hdr\('Source'\)|Estimated range/.test(render), 'headers');
ok('headers: Estimated Savings per Year; no $ low, $ high, Source or range column');
console.log('ALL PASS (' + n + ')');
