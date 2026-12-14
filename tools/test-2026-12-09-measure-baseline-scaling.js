// Test: the Service Proposal measure estimates keep only the savings the data supports (C-2026-12-09-3) and are scaled to the HVAC Load Estimate (C-2026-12-09-2)
// (Matt 2026-12-09, backlog 5b23f436). SYNTHETIC data, hand-computed values (no client names). Run: node tools/test-2026-12-09-measure-baseline-scaling.js   (exit 0 = all pass)
//
// Fixture "Test Hall" = the building of tools/test-measure-savings.js: 30,000 ft2; gas heat (AFUE 0.82); COP 3.5; balance point 55 F; 2 air handlers; 20 terminal units;
// fans A 5 kW and B 3 kW (3,640 h); base cooling 150,000 kWh; gas heating 6,000 therms; bins 32.5 (1,000 h), 47.5 (1,000), 57.5 (1,000), 62.5 (500), 67.5 (500), 77.5 (500) F;
// design airflow 40,000 cfm, average airflow 24,000 cfm (x 0.6).
// Hand values (the scale: factor = HVAC Load Estimate use / the existing use the model holds for the same inputs; saving x factor, both ways, no clamp):
//   SAT reset cooling: saved 16,278.3 kWh (test-measure-savings). Existing coil load at 55 F: sum of max(0, t - 55) x h = 2.5 x 1,000 + 7.5 x 500 + 12.5 x 500 + 22.5 x 500 = 23,750 F h
//     -> 1.08 x 24,000 x 23,750 = 615.6e6 Btu / (3.5 x 3,412.14) = 51,547.6 kWh.  Base 103,095.2 kWh: factor 2 -> 32,556.6 kWh.  Base 25,773.8 kWh: factor 0.5 -> 8,139.2 kWh.
//   Stored setpoint 60 F instead of 55 F: satNew = 60 + 5 x clamp((70 - t) / 10): 62.5 F -> 63.75, 67.5 F -> 61.25, 57.5 F and 32.5/47.5 F -> 65 (no coil load at t below 60), 77.5 F -> 60;
//     coil F h = (2.5 - 0) x 500 + (7.5 - 6.25) x 500 = 1,875 -> 1.08 x 24,000 x 1,875 = 48.6e6 Btu / 11,942.49 = 4,069.6 kWh.
//   Fan speed reading 50 percent instead of the 60 percent default: cooling = 16,278.3 x (20,000 / 24,000) = 13,565.3 kWh.
//   Duct static reset, 2 of 2 units: saved 5,218.6 kWh from a baseline fan energy of 29,120 kWh (the units with a drive only: a part scope, so never scaled to the whole building fan end use).
//   Economizer: saved 55,209.6 kWh (test-measure-savings). Existing coil load with the economizer left out (mixed air = 69.375 + 0.075 t, bins 57.5 to 77.5 F):
//     (73.6875 - 55) x 1,000 + (74.0625 - 55) x 500 + (74.4375 - 55) x 500 + (75.1875 - 55) x 500 = 48,031.25 F h -> 1.08 x 24,000 x 48,031.25 / 11,942.49 = 104,244.9 kWh.
//   Terminal minimum airflow, 10 of 20 boxes (all 20 for the existing use): reheat saved 842.9 therms; existing reheat at the old minimum of every box: 20 x 2,000 x 0.35 x 0.40 = 5,600 cfm;
//     1.08 x 5,600 x 20 x 2,000 / 82,000 = 2,950.1 therms. Base 5,000 therms: factor 1.6949 -> 1,428.6 therms (the 34 percent cap of 6,000 therms = 2,040 does not bind).
const vm = require('vm'),
  fs = require('fs'),
  path = require('path'),
  assert = require('assert');
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let n = 0;
const ok = (m) => {
  n++;
  console.log('PASS ' + m);
};
const near = (a, b, m, rel) => assert.ok(Math.abs(a - b) <= Math.abs(b) * (rel || 0.0005) + 1e-9, m + ': ' + a + ' vs ' + b);

const _hourly = (v) => Array.from({ length: 24 }, (_, h) => (h >= 8 && h < 18 ? v / 10 : 0));
const _grains = () => Array.from({ length: 12 }, () => [new Array(24).fill(100), new Array(24).fill(100), new Array(24).fill(100)]);
const SYN_WEATHER = { bins: [32.5, 57.5, 77.5], cities: { 4: { temp: Array.from({ length: 12 }, (_, m) => [_hourly(m === 0 ? 1000 : 0), _hourly(m === 0 ? 1000 : 0), _hourly(m === 0 ? 1000 : 0)]), humidity: _grains() } } };
const sb = {
  console, Math, JSON, Object, Array, String, Number, isFinite, parseFloat, parseInt, Date, window: {}, BAS_WEATHER_BINS: SYN_WEATHER,
  document: { getElementById: () => ({}), createElement: () => ({ style: {} }), head: { appendChild() {} }, addEventListener() {}, readyState: 'complete', body: { appendChild() {} } },
};
vm.createContext(sb);
['lib/calc-trace.js', 'computations/physics.js', 'computations/fan-savings.js', 'app/ecm-calculators.js', 'computations/measure-savings.js'].forEach((f) => vm.runInContext(read(f), sb, { filename: f }));
sb.fanReadUnits = () => ({ units: [], note: 'No Equipment Matrix rows for this project' });
sb.getUDBldg = () => ({ id: 'b', name: 'Test Hall', type: '', sqft: 30000 });
sb.sget = () => [];
const fan = (id, kw) => ({ id, kw, hours: 3640, hoursLevel: 'default', kwLevel: 'default', kwh: kw * 3640, baselineFraction: 1, driveStatus: 'has', reset: { pass: 0.7, level: 'default' } });
const mkB = () => ({
  sqft: 30000, heatFuel: 'gas', reheatFuel: 'gas', reheatFuelSource: { level: 'bill', text: 'synthetic' }, afue: 0.82, cop: 3.5, heatBalanceF: 55,
  counts: { ahu: 2, box: 20, hasVav: true },
  reheatEquipment: { terminals: 20, withReheat: 20 }, // 2026-12-14 (C-2026-12-14-2, decision 1): a Matrix with no terminal unit leaves the reheat term out; this fixture has terminal units with reheat points
  fanUnits: [fan('a', 5), fan('b', 3)],
  fanCapKwh: null,
  base: { cool: 150000, heatEl: 0, heatGas: 6000 },
  bins: [{ t: 32.5, hours: 1000 }, { t: 47.5, hours: 1000 }, { t: 57.5, hours: 1000 }, { t: 62.5, hours: 500 }, { t: 67.5, hours: 500 }, { t: 77.5, hours: 500 }],
  window: { start: 8, stop: 18, level: 'default', source: 'synthetic' },
  heatTargetF: 70, coolTargetF: 72, weatherCity: 4,
});
const est = (key, qty, B) => {
  sb._B = B;
  sb._q = qty;
  return JSON.parse(JSON.stringify(vm.runInContext('msEstimate(' + JSON.stringify(key) + ', _B, _q)', sb)));
};
const eu = (annual, label, basis) => ({ annual, label: label || 'Cooling', unit: 'kWh', sourceLabel: 'HVAC Load Estimate (synthetic)', basis: basis || 'measured' }); // C-2026-12-09-5: only the basis measured scales
const step = (e, re) => e.likely.steps.filter((s) => re.test(s.name))[0];
const input = (e, name) => e.likely.inputs.filter((i) => i.name === name)[0];

// 1. the factor goes both ways (SAT reset cooling, the RTU Calc form)
{
  const unscaled = est('ahu_sat_reset', 2, mkB());
  near(unscaled.likely.byUse.cool, 16278.3, 'no HVAC Load Estimate: the model value', 0.0002);
  const up = mkB();
  up.endUse = { cool: eu(103095.2) };
  const eUp = est('ahu_sat_reset', 2, up);
  near(eUp.likely.byUse.cool, 32556.6, 'base twice the model existing use: saving x 2', 0.0003);
  near(step(eUp, /^Scale factor/).value, 2, 'factor 2', 0.0003);
  const down = mkB();
  down.endUse = { cool: eu(25773.8) };
  const eDown = est('ahu_sat_reset', 2, down);
  near(eDown.likely.byUse.cool, 8139.2, 'base half the model existing use: saving x 0.5', 0.0003);
  assert.ok(step(eDown, /^Baseline: cooling/) && /HVAC Load Estimate \(synthetic\)/.test(step(eDown, /^Baseline: cooling/).numeric), 'the step names the base and its source');
  assert.ok(step(eDown, /^Existing use of the model/), 'the step shows the existing use of the model');
  ok('the scale goes both ways: factor 2 -> 32,556.6 kWh, factor 0.5 -> 8,139.2 kWh (SAT reset cooling, hand values)');
}
// 2. a base that is not available keeps the unscaled value and says so
{
  const B = mkB();
  B.endUse = { cool: { annual: null, label: 'Cooling', unit: 'kWh', sourceLabel: 'All electric and gas meters of this building are excluded from the baseline' }, heatGas: null };
  const e = est('ahu_sat_reset', 2, B);
  near(e.likely.byUse.cool, 16278.3, 'not available: the model value', 0.0002);
  const s = step(e, /^Scale of the cooling energy saved/);
  assert.ok(s && /not scaled/.test(s.numeric) && /excluded from the baseline/.test(s.numeric), 'the step says why: ' + (s && s.numeric));
  assert.ok(!step(e, /^Scale factor/), 'no factor shown');
  near(est('ahu_economizer', 2, B).likely.byUse.cool, 55209.6, 'economizer: not available keeps the model value', 0.0002);
  ok('a base that is not available keeps the unscaled saving and the step says why');
}
// 2b. C-2026-12-09-5 (Matt 2026-12-09 "Measured only"): a rule of thumb or method basis keeps the model value (factor 1); a measured basis scales
{
  const rule = mkB();
  rule.endUse = { cool: eu(103095.2, 'Cooling', 'rule') };
  const e = est('ahu_sat_reset', 2, rule);
  near(e.likely.byUse.cool, 16278.3, 'rule of thumb basis: the model value, factor 1', 0.0002);
  assert.ok(!step(e, /^Scale factor/), 'no factor shown');
  assert.ok(/rule-of-thumb share of the bills/.test(step(e, /^Scale of the cooling energy saved/).numeric), 'the step says the basis: ' + step(e, /^Scale of the cooling energy saved/).numeric);
  const fans = mkB();
  fans.endUse = { fan: eu(14560, 'Fans', 'method') };
  near(est('ahu_dsp_reset', 2, fans).likely.byUse.fan, 5218.6, 'method basis (fans): the model value', 0.0003);
  const measured = mkB();
  measured.endUse = { cool: eu(103095.2, 'Cooling', 'measured') };
  near(est('ahu_sat_reset', 2, measured).likely.byUse.cool, 32556.6, 'measured basis: scaled (factor 2)', 0.0003);
  ok('C-2026-12-09-5: rule of thumb and method bases give factor 1; the measured basis scales');
}
// 3. reheat terms need reheat equipment in the data (dual-duct units, no reheat coil)
{
  const dual = mkB();
  dual.reheatEquipment = { terminals: 10, withReheat: 0 };
  const e = est('ahu_sat_reset', 2, dual);
  assert.strictEqual(e.likely.therms, 0, 'no reheat term for units with no reheat coil or valve point');
  near(e.likely.byUse.cool, 16278.3, 'the cooling part stays', 0.0002);
  const left = step(e, /^Reheat term left out/);
  assert.ok(left && /none of the 10 terminal units/.test(left.numeric) && /dual-duct/.test(left.numeric), 'the step names the left-out term and why: ' + (left && left.numeric));
  const t = est('terminalStandard', 5, dual);
  assert.ok(t.reason && /none of the 10 terminal units/.test(t.reason), 'the terminal unit upgrade claims nothing: ' + t.reason);
  assert.strictEqual(t.likely.kwh + t.likely.therms, 0);
  const some = mkB();
  some.reheatEquipment = { terminals: 10, withReheat: 3 };
  near(est('ahu_sat_reset', 2, some).likely.therms, 1680, 'some terminal units show reheat equipment: the term stays (2,581.5 held at the 28 percent cap)', 0.0002);
  // 2026-12-14 (C-2026-12-14-2, decision 1): the reheat term counts only the 3 of 10 terminal units that show a reheat point: 842.9 therms x 3 / 10 = 252.87
  near(est('terminalStandard', 10, some).likely.therms, 252.87, 'the terminal reheat term counts the boxes with a reheat point (3 of 10)', 0.0003);
  const unknown = mkB();
  unknown.reheatEquipment = null;
  // 2026-12-14 (C-2026-12-14-2, decision 1): no terminal unit listed in the Matrix = no reheat: the term is left out (before: unknown, the term stayed)
  assert.strictEqual(est('ahu_sat_reset', 2, unknown).likely.therms, 0, 'no terminal unit listed in the Matrix: the reheat term is left out');
  ok('C-2026-12-09-3 and C-2026-12-14-2: no reheat term (SAT reset) and no terminal upgrade for dual-duct units with no reheat coil or no listed unit; with some reheat equipment the reheat term counts the units that show it');
}
// 4. a data value replaces its default: the stored setpoint, the fan speed reading
{
  const B = mkB();
  B.satNow = { value: 60, units: 1, source: 'WebCTRL program screen (synthetic)' };
  const e = est('ahu_sat_reset', 2, B);
  near(e.likely.byUse.cool, 4069.6, 'supply air now 60 F from the data: reset range 60 to 65 F', 0.0003);
  const inp = input(e, 'Supply air now');
  assert.ok(inp.value === 60 && inp.level === 'matrix' && /WebCTRL program screen/.test(inp.source), 'the input shows the data value, level and source: ' + JSON.stringify(inp));
  const D = mkB();
  D.fanSpeed = { share: 0.5, units: 1, source: 'fan speed reading (synthetic)' };
  const f = est('ahu_sat_reset', 2, D);
  near(f.likely.byUse.cool, 13565.3, 'average airflow 0.5 from the fan speed reading', 0.0003);
  const flow = input(f, 'Average airflow');
  assert.ok(flow.value === 0.5 && flow.level === 'matrix', 'the input shows the reading: ' + JSON.stringify(flow));
  assert.strictEqual(input(est('ahu_sat_reset', 2, mkB()), 'Average airflow').level, 'default', 'no reading: the default stays');
  const top = mkB();
  top.satNow = { value: 70, units: 1, source: 'synthetic' }; // held above the top of the reset (65 F): no reset range, no saving
  assert.strictEqual(est('ahu_sat_reset', 2, top).likely.byUse.cool, 0);
  ok('C-2026-12-09-3: the stored supply air setpoint and the fan speed reading replace their defaults (hand values 4,069.6 and 13,565.3 kWh)');
}
// 5. scope match (Manager 2026-12-09): a model existing use that covers only a part of the end use is never scaled to the whole building end use
{
  const half = mkB();
  half.endUse = { fan: eu(14560, 'Fans') }; // measured, whole building
  const e = est('ahu_dsp_reset', 2, half);
  near(e.likely.byUse.fan, 5218.6, 'duct static reset: the model covers the units with a drive only: the model value', 0.0003);
  assert.ok(!step(e, /^Scale factor/) && /covers only the fan units with a drive/.test(step(e, /^Scale of the fan energy saved/).numeric), 'the step names the part: ' + step(e, /^Scale of the fan energy saved/).numeric);
  const dcvLike = mkB();
  dcvLike.endUse = { cool: eu(103095.2), heatGas: { annual: 5000, label: 'Gas heating', unit: 'therms', sourceLabel: 'x', basis: 'measured' } };
  const d = est('demandCtrl', 2, dcvLike);
  assert.ok(!step(d, /^Scale factor/), 'ventilation load only: no factor');
  assert.ok(/covers only the outdoor air ventilation load/.test(step(d, /^Scale of the cooling energy saved/).numeric), 'the step names the part');
  ok('scope match: duct static reset (drive units), demand control (outdoor air load) keep the model value; the step names the part');
}
// 6. economizer and terminal minimum airflow
{
  const B = mkB();
  B.endUse = { cool: eu(104244.9 / 2) };
  near(est('ahu_economizer', 2, B).likely.byUse.cool, 55209.6 / 2, 'economizer: base half the existing coil load of the unit with no economizer', 0.0005);
  const T = mkB();
  T.reheatEquipment = { terminals: 20, withReheat: 20 };
  T.endUse = { heatGas: { annual: 5000, label: 'Gas heating', unit: 'therms', sourceLabel: 'HVAC Load Estimate (synthetic)', basis: 'measured' } };
  const e = est('terminalStandard', 10, T);
  near(e.likely.byUse.heatGas, 842.9, 'terminal reheat covers only the terminal unit reheat: the model value', 0.0003);
  assert.ok(/covers only the terminal unit reheat/.test(step(e, /^Scale of the reheat energy saved/).numeric), 'the step names the part');
  ok('economizer scaled to the HVAC Load Estimate (hand value 27,604.8 kWh); terminal minimum airflow reheat is a part of the heating end use: the model value, 842.9 therms');
}
// 7. no baseline end use (pumps, lighting) or no model existing use (the reheat of the SAT reset): kept, and the step says why
{
  const B = mkB();
  B.endUse = { cool: eu(103095.2), heatGas: { annual: 5000, label: 'Gas heating', unit: 'therms', sourceLabel: 'x', basis: 'measured' }, fan: eu(1, 'Fans') };
  const pump = est('hwDpOverride', null, B);
  assert.ok(/no pump end use/.test(step(pump, /^Scale of the pump energy saved/).numeric));
  assert.ok(/no lighting end use/.test(step(est('lightingPhotocell', 2, B), /^Scale of the lighting energy saved/).numeric));
  assert.ok(/no lighting end use/.test(step(est('lightingOccupancy', 2, B), /^Scale of the lighting energy saved/).numeric));
  near(est('lightingPhotocell', 2, B).likely.kwh, 1200, 'photocell unchanged', 0.0002);
  const sat = est('ahu_sat_reset', 2, B);
  near(sat.likely.therms, 1680, 'the reheat part of the SAT reset stays as modeled (no existing reheat energy in the model)', 0.0002);
  assert.ok(/no existing reheat energy/.test(step(sat, /^Scale of the reheat energy saved/).numeric));
  ok('pumps, lighting and the SAT reset reheat have no scale; each step says why');
}
// 8. the proposal reader of the building facts (_pricingMeasureBuilding): reheat equipment, stored setpoint, fan speed, HVAC Load Estimate base
{
  const el = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} }, innerHTML: '' });
  const ctx = {
    console, Math, JSON, Object, Array, String, Number, parseFloat, parseInt, isNaN, isFinite, Date, Set, Map, RegExp, Error,
    document: { getElementById: () => ({}), createElement: el, head: el(), body: el(), addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: el() },
    sget: (k, d) => d, sset() {}, showToast() {}, setTimeout, clearTimeout, localStorage: { getItem: () => null, setItem() {} }, navigator: {},
    collectASHRAE36Data: () => ({ buildings: [] }),
    getUDBldgs: () => [{ id: 'Test Hall', name: 'Test Hall' }],
    _a36UtilityBuilding: () => ({ id: 'Test Hall', name: 'Test Hall' }),
    EM_SEQUENCE_DEFS: [],
    hvacRuleOfThumbEnduse: () => ({ coolKwh: 30000, heatKwh: 0, heatGasTherms: 6000 }),
    _hvlGasHeatShare: () => ({ source: 'baseload', heatingTherms: 4000 }), // the weather part of the gas bills (stub)
    BAS_WEATHER_BINS: SYN_WEATHER,
    EM_SPACE_TYPE_ZONE_TERMINAL_CATS: { vav: true, ddvav: true },
    _a36DisplayName: (b) => b.name,
    _a36DetSequenceIds: (equipName) => (equipName === 'AHU-1' ? [{ id: 'sat_fixed_override', status: 'enabled', value: 60 }, { id: 'sp_fixed', status: 'enabled', value: 1 }] : [{ id: 'sat_fixed_override', status: 'available_not_enabled' }]),
    getEndUse: (pid, bid, use) => (use === 'cooling' ? { annual: 99000, label: 'Cooling', unit: 'kWh', sourceLabel: 'HVAC Load Estimate (synthetic)' } : { annual: null, label: use, unit: 'kWh', sourceLabel: 'none' }),
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('lib/formatting.js'), ctx);
  vm.runInContext(read('computations/cost-lines.js'), ctx);
  ['lib/calc-trace.js', 'computations/physics.js', 'computations/fan-savings.js', 'app/ecm-calculators.js', 'computations/measure-savings.js'].forEach((f) => vm.runInContext(read(f), ctx));
  ctx.fanBuildingUnitModels = () => [fan('a', 5)];
  ctx.fanBuildingSpeedReading = () => ({ share: 0.7, units: 1 });
  require('./savings-sandbox.js').loadSavingsOwners(ctx, vm, ROOT);
  vm.runInContext(read('app/pricing-estimator.js'), ctx);
  const use = { label: '2025', sqft: 30000, kwh: 100000, electricCost: 10000, therms: 10000, gasCost: 8000, hasGas: true };
  const dualDuct = { name: 'Test Hall', equipCounts: { ahu: 1, ddvav: 3 }, equipResults: [
    { category: 'ahu', name: 'AHU-1' },
    { category: 'ddvav', name: 'DD-1', heatingType: { key: 'hydronic', known: true } }, // a hot deck supply temperature reads as hydronic: not a terminal coil
    { category: 'ddvav', name: 'DD-2', heatingType: { key: 'hydronic', known: false } },
    { category: 'ddvav', name: 'DD-3', heatingType: { key: 'hydronic', known: false } },
  ] };
  const B = ctx._pricingMeasureBuilding('p', 'Test Hall', use, dualDuct);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(B.reheatEquipment)), { terminals: 3, withReheat: 0 }, 'dual-duct rows (ddvav): no terminal reheat evidence');
  assert.strictEqual(B.satNow.value, 60);
  assert.strictEqual(B.satNow.units, 1);
  assert.strictEqual(B.fanSpeed.share, 0.7);
  assert.strictEqual(B.endUse.cool.annual, 99000);
  assert.strictEqual(B.endUse.heatGas.annual, null);
  const withCoil = { name: 'Test Hall', equipCounts: { ahu: 1, vav: 2 }, equipResults: [{ category: 'ahu', name: 'AHU-1' }, { category: 'vav', name: 'V-1', heatingType: { key: 'hydronic', known: true } }, { category: 'vav', name: 'V-2', heatingType: { key: 'hydronic', known: false } }] };
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx._pricingMeasureBuilding('p', 'Test Hall', use, withCoil).reheatEquipment)), { terminals: 2, withReheat: 1 });
  assert.strictEqual(ctx._pricingMeasureBuilding('p', 'Test Hall', use, { name: 'Test Hall', equipCounts: { ahu: 1 }, equipResults: [{ category: 'ahu', name: 'AHU-1' }] }).reheatEquipment, null, 'no terminal row: unknown');
  ok('_pricingMeasureBuilding reads reheat equipment (ddvav does not count), the stored supply air setpoint of an enabled override, the fan speed reading and the HVAC Load Estimate base');
}
// 10. the printed scale arithmetic is true (2026-12-14): "base / existing = factor" and "saving x factor = scaled saving" hold for the printed numbers, the stored value does not change
{
  const num = (t) => Number(String(t).replace(/,/g, ''));
  [103095.2, 25773.8, 70000, 131234.5, 66000.7, 52000.3].forEach((base) => {
    const b = mkB();
    b.endUse = { cool: eu(base) };
    const e = est('ahu_sat_reset', 2, b);
    const ratio = /^([\d,.]+) \/ ([\d,.]+) = ([\d,.]+)$/.exec(step(e, /^Scale factor/).numeric);
    const product = /^([\d,.]+) kWh x ([\d,.]+) = ([\d,.]+) kWh/.exec(step(e, /scaled to the baseline/).numeric);
    assert.ok(ratio && product, 'both scale lines have the expected shape: ' + base);
    const digits = (ratio[3].split('.')[1] || '').length;
    assert.strictEqual(Number(((num(ratio[1])) / num(ratio[2])).toFixed(digits)), num(ratio[3]), 'printed base / printed existing = printed factor to its digits (base ' + base + ')');
    assert.strictEqual(ratio[3], product[2], 'the same factor text in both lines');
    assert.strictEqual(Math.round(num(product[1]) * num(product[2])), num(product[3]), 'printed saving x printed factor = printed scaled saving (base ' + base + '): ' + product[0]);
    near(step(e, /^Scale factor/).value, base / 51547.6, 'the stored factor is not rounded (base ' + base + ')', 0.0005);
  });
  ok('scale lines: the printed base / existing = factor and saving x factor = scaled saving are true for the printed numbers; the stored factor is unrounded');
}
console.log(n + ' checks passed');
