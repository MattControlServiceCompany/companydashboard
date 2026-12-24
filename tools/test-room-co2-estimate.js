// Test: the estimated savings and the simple payback of the optional room CO2 sensors (Matt 2026-11-19). SYNTHETIC data, hand-computed values.
// Run: node tools/test-room-co2-estimate.js   (exit 0 = all pass)
// Owner under test: _pricingZoneCo2SavingsEstimate and _pricingZoneCo2EstimateText (app/pricing-estimator.js), which call dcvHourlySavings
// (app/ecm-calculators.js) and simplePayback (computations/cost-lines.js). The building use and the weather are stubbed with round numbers.
//
// Fixture (one building, "Test Hall"):
//   floor area 10,000 ft2; two zone units: "Meeting Room 1 | VAV-1" (dense, weight 0.7) and "Stacks | VAV-2" (public, weight 1.0)
//   -> weights sum 1.7; the dense room area = 10,000 x 0.7 / 1.7 = 4,117.647 ft2.
//   BAS schedule 8:00 to 17:00 -> occupied hours 8..16.
//   Weather (one month, bins 40 / 60 / 80 F): 1,000 h at 40 F in each of hours 8..16 (9,000 h) -> heating degree-hours = 9,000 x (70 - 40) = 270,000;
//                        500 h at 80 F in hour 10, humidity 100 grains per lb (W = 100 / 7,000 = 0.0142857).
//   Cooling (Matt 2026-12-05: the workbook hourly model counts the moisture load): enthalpy at 80 F = 0.24 x 80 + W x (1061 + 0.444 x 80) = 19.2 + 15.6646 = 34.8646 Btu/lb,
//                        above the 29.7 target, so cooling = 4.5 x cfm x (34.8646 - 23.6) x 500 h / (3.5 x 3,412.14) kWh (kW per ton = 12,000 / (3.5 x 3,412.14)).
//   Rates: electric 1,000 kWh for $100 = $0.10 per kWh; gas 2,000 therms for $1,600 = $0.80 per therm.
//   Heating fuel (Matt 2026-12-13, C-2026-12-13-1 and a2b1cb35): the weather part of the gas bills (stub: 40% of the gas) of 30 therms per 1,000 ft2 or more = gas;
//   else electric resistance (heat Btu / 3,412.14 = kWh). Test Hall: 2,000 therms x 0.4 = 800 therms = 80 per 1,000 ft2 = gas.
//   Design outdoor air of the room = area x (0.06 + 5 x 50 / 1,000) = area x 0.31; the per-person part = area x 0.25.
//   cfm saved = area x 0.25 x (1 - occupancy):  low 0.25 -> 772.06;  likely 0.15 -> 875.00;  high 0.08 -> 947.06.
//   therms = 1.08 x cfm x 270,000 / (100,000 x 0.82) x incremental (0.30 / 0.55 / 0.80)
//   kWh    = 1.08 x cfm x 4,000 / (3.5 x 3,412.14) x incremental
//   price = $1,000 sensor + $200 programming = $1,200.
const vm = require('vm'),
  fs = require('fs'),
  path = require('path'),
  assert = require('assert');
const ROOT = path.join(__dirname, '..');
const { loadSavingsOwners } = require('./savings-sandbox.js'); // project savings owners (2026-11-27)
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let n = 0;
const ok = (m) => {
  n++;
  console.log('PASS ' + m);
};
const near = (a, b, rel, m) => assert.ok(Math.abs(a - b) <= Math.abs(b) * (rel || 0.001) + 1e-9, m + ': ' + a + ' vs ' + b);

function make(useByName, eqList) {
  const el = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} }, innerHTML: '' });
  const month = (hrs) => hrs; // temp[month][bin][hour]
  const zeros = () => Array.from({ length: 3 }, () => new Array(24).fill(0));
  const temp = Array.from({ length: 12 }, zeros);
  const humidity = Array.from({ length: 12 }, () => Array.from({ length: 3 }, () => new Array(24).fill(100))); // grains per lb
  for (let h = 8; h <= 16; h++) temp[0][0][h] = 1000; // bin 0 = 40 F
  temp[0][2][10] = 500; // bin 2 = 80 F
  const sb = {
    console, Math, JSON, Object, Array, String, Number, parseFloat, parseInt, isNaN, isFinite, Date, Set, Map, RegExp, Error,
    document: { getElementById: () => null, createElement: el, head: el(), body: el(), addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: el() },
    sget: (k, d) => d, sset() {}, showToast() {}, setTimeout, clearTimeout, localStorage: { getItem: () => null, setItem() {} }, navigator: {},
    collectASHRAE36Data: () => ({ buildings: [{ name: 'Test Hall', equipResults: eqList }] }),
    BAS_WEATHER_BINS: { bins: [40, 60, 80], cities: { 4: { name: 'Test City, TS', temp: temp, humidity: humidity } } },
    getUDBldgs: () => Object.keys(useByName).map((k) => ({ id: k, name: k })),
    _a36UtilityBuilding: (d, b) => (useByName[b.name] ? { id: b.name, name: b.name } : null),
    buildingAnnualUse: (pid, id) => useByName[id],
    // the weather part of the gas bills (app/calculators.js _hvlGasHeatShare): stub = 40% of the gas of the building (real bills split about 40/60)
    _hvlGasHeatShare: (pid, id) => ({ source: 'baseload', heatingTherms: 0.4 * ((useByName[id] || {}).therms || 0) }),
    EM_SEQUENCE_DEFS: [],
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(read('lib/formatting.js'), sb);
  vm.runInContext(read('computations/physics.js'), sb);
  vm.runInContext(read('computations/cost-lines.js'), sb);
  const ecm = read('app/ecm-calculators.js');
  vm.runInContext(ecm.slice(ecm.indexOf('function pumpVfdEnergySaved'), ecm.indexOf('const ECM_TEMPLATES')), sb);
  const em = read('app/equipment-matrix.js');
  vm.runInContext(em.slice(em.indexOf('var EM_SPACE_TYPE_ZONE_TERMINAL_CATS'), em.indexOf('/* _emSpaceTypeConfigFlagOverrides')), sb);
  vm.runInContext(read('lib/calc-trace.js'), sb);
  vm.runInContext(read('computations/measure-savings.js'), sb); // the Service Proposal measure formulas _pricingOptionSavingsEstimate calls (Matt 2026-11-23 8c5bfd4a)
  loadSavingsOwners(sb, vm, ROOT);
  vm.runInContext(read('app/pricing-estimator.js'), sb);
  return sb;
}
const sched = { startMin: 480, stopMin: 1020 };
const eqs = [
  { id: 'v1', name: 'Meeting Room 1 | VAV-1', category: 'vav', existingSchedule: sched },
  { id: 'v2', name: 'Stacks | VAV-2', category: 'vav', existingSchedule: sched },
  { id: 'a1', name: 'AHU-1', category: 'ahu', existingSchedule: { startMin: 0, stopMin: 0 } },
];
const gasUse = { label: '2025', sqft: 10000, kwh: 1000, electricCost: 100, therms: 2000, gasCost: 1600, hasGas: true };
const rows = [
  { id: 'h1', building: 'Test Hall', phase: 1, qty: 1, lineTotal: 1000, _denseRooms: ['Meeting Room 1'] },
  { id: 's1', building: 'Test Hall', phase: 2, qty: 1, lineTotal: 200 },
];
const est = { rowToggles: {} };

// 1. the occupied window and the degree-hours of the typical year
{
  const sb = make({ 'Test Hall': gasUse }, eqs);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sb._pricingBuildingOccupiedWindow(eqs))), { start: 8, stop: 17 });
  assert.strictEqual(sb._pricingBuildingOccupiedWindow([{ existingSchedule: { startMin: 0, stopMin: 0 } }]), null, 'an all-day schedule gives no window');
  ok('occupied window (8 to 17)');
}
// 2. the estimate, hand computed
{
  const sb = make({ 'Test Hall': gasUse }, eqs);
  const e = sb._pricingZoneCo2SavingsEstimate('p', rows, est, { grand: 1200 });
  assert.ok(e && e.complete, 'complete');
  assert.strictEqual(e.buildings[0].heatFuel, 'gas', '2,000 therms = gas heat');
  const area = (10000 * 0.7) / 1.7;
  const cfm = { likely: area * 0.25 * 0.85 };
  const inc = { likely: 0.55 };
  near(cfm.likely, 875, 0.0001, 'hand check cfm');
  const exp = {};
  ['likely'].forEach((k) => {
    const th = ((1.08 * cfm[k] * 270000) / (100000 * 0.82)) * inc[k];
    const kwh = ((4.5 * cfm[k] * (0.24 * 80 + (100 / 7000) * (1061 + 0.444 * 80) - 23.6) * 500) / (3.5 * 3412.14)) * inc[k]; // moisture load counted
    exp[k] = { th, kwh, usd: th * 0.8 + kwh * 0.1 };
    const b = e.buildings[0];
    near(b.therms[k], th, 0.001, k + ' therms');
    near(b.kwh[k], kwh, 0.001, k + ' kWh');
    near(b.usd[k], exp[k].usd, 0.001, k + ' dollars (energy x rate per fuel)');
    near(e.total.usd[k], exp[k].usd, 0.001, k + ' total dollars');
  });
  // the hand numbers (rounded): likely 1,711.4 therms (sensible heating); the cooling kWh follows the moisture-load formula above
  near(exp.likely.th, 1711.4, 0.002, 'likely therms by hand');
  near(e.total.years.likely, 1200 / exp.likely.usd, 0.001, 'simple payback = price / annual savings, no incentive');
  assert.strictEqual(e.buildings[0].rooms, 1);
  assert.strictEqual(e.total.price, 1200);
  assert.strictEqual(e.year, '2025');
  assert.strictEqual(e.weatherCity, 'Test City');
  assert.ok(e.total.usd.low === undefined && e.display.low === undefined && e.display.high === undefined, 'no Low and High');
  const r100 = (v) => Math.round(v / 100) * 100;
  assert.strictEqual(e.display.likely, r100(exp.likely.usd));
  assert.strictEqual(e.display.years, Math.max(1, Math.round(1200 / exp.likely.usd)));
  ok('estimate: therms, kWh, dollars (energy x own rate), simple payback and the rounded display equal the hand-computed values');

  // 3. the sentences
  const t = sb._pricingZoneCo2EstimateText(e, true);
  const usd = (v) => '$' + v.toLocaleString('en-US');
  assert.strictEqual(
    t.savings,
    'The optional CO2 sensors (Recommended option): estimated savings ' + usd(e.display.likely) + ' per year; estimated payback about ' + e.display.years + (e.display.years === 1 ? ' year.' : ' years.'),
  );
  // (Matt 2026-11-23 8c5bfd4a) the one basis sentence names the engineering formulas, the weather city, the year and the equipment.
  assert.strictEqual(t.basis, "Savings are estimated with engineering formulas for each measure (fan and pump laws, airflow and heat transfer with typical Test City weather) from each building's 2025 utility use and its equipment.");
  assert.ok(sb._pricingZoneCo2EstimateText(e, true, 32).savings.indexOf('The 32 optional CO2 sensors (Recommended option): estimated savings ') === 0, 'the sentence names the optional sensors and their count');
  assert.ok(sb._pricingZoneCo2EstimateText(e, true, 1).savings.indexOf('The 1 optional CO2 sensor (Recommended option)') === 0);
  assert.strictEqual(sb._pricingZoneCo2EstimateText(e, false).savings, 'The sensors prepare these rooms for occupancy-based ventilation.');
  assert.strictEqual(sb._pricingZoneCo2EstimateText(e, false).basis, '');
  assert.strictEqual(sb._pricingZoneCo2EstimateText(null, true).savings, '');
  ok('sentences: savings range, payback in whole years, basis with the real year and weather city; Compliance says the sensors prepare the rooms');
}
// 4. the fuel rule (Matt 2026-12-13): no gas meter, or under 30 therms per 1,000 ft2 that follow the weather = electric resistance kWh
{
  const area = (10000 * 0.7) / 1.7;
  const cfm = area * 0.25 * 0.85;
  const heatBtu = 1.08 * cfm * 270000 * 0.55; // the heat the space no longer needs
  const coolKwh = ((4.5 * cfm * (0.24 * 80 + (100 / 7000) * (1061 + 0.444 * 80) - 23.6) * 500) / (3.5 * 3412.14)) * 0.55;
  [
    ['no gas meter', { label: '2025', sqft: 10000, kwh: 1000, electricCost: 100, therms: null, gasCost: null, hasGas: false }],
    ['flat gas only (water heating, kitchen)', { label: '2025', sqft: 10000, kwh: 1000, electricCost: 100, therms: 740, gasCost: 592, hasGas: true }], // 296 therms follow the weather = 29.6 per 1,000 ft2
  ].forEach(([label, u]) => {
    const e = make({ 'Test Hall': u, 'Gas Hall': gasUse }, eqs)._pricingZoneCo2SavingsEstimate('p', rows, est, { grand: 1200 });
    const b = e.buildings[0];
    assert.strictEqual(b.heatFuel, 'electric', label + ': electric heat');
    assert.strictEqual(b.therms.likely, 0, label + ': no therms');
    near(b.kwh.likely, coolKwh + heatBtu / 3412.14, 0.001, label + ': kWh = cooling + heat Btu / 3,412.14 (COP 1)');
    near(b.usd.likely, b.kwh.likely * 0.1, 0.001, label + ': dollars = kWh x electric rate');
  });
  const g = make({ 'Test Hall': Object.assign({}, gasUse, { therms: 750, gasCost: 600 }) }, eqs)._pricingZoneCo2SavingsEstimate('p', rows, est, { grand: 1200 }).buildings[0];
  assert.strictEqual(g.heatFuel, 'gas', '300 therms follow the weather = 30 per 1,000 ft2 = gas');
  near(g.therms.likely, heatBtu / (100000 * 0.82), 0.001, 'gas: heat in therms (AFUE 0.82)');
  near(g.kwh.likely, coolKwh, 0.001, 'gas: kWh = cooling only');
  assert.strictEqual(g.heatFuelText, '300 therms a year follow the weather: the gas bills less the base load of the 3 lowest months (water heating and kitchen) = 30.0 therms per 1,000 ft²; a building heats with gas when 30 or more therms per 1,000 ft² a year follow the weather, otherwise electric');
  ok('fuel rule: no gas meter or under 30 therms per 1,000 ft2 that follow the weather = heating saving in kWh; 30 or more = therms; the text shows the real values');
}
// 4b. no monthly split (annual bills, or meters the HVAC Load Estimate leaves out): the TOTAL gas per 1,000 ft2 decides, 75 or more = gas (Matt 2026-12-13)
{
  const annual = (therms) => {
    const sb = make({ 'Test Hall': Object.assign({}, gasUse, { therms: therms, gasCost: therms * 0.8 }) }, eqs);
    sb._hvlGasHeatShare = () => ({ source: 'default', heatingTherms: 0 }); // the annual bills give no monthly split
    return sb._pricingZoneCo2SavingsEstimate('p', rows, est, { grand: 1200 }).buildings[0];
  };
  const lo = annual(740); // 74 therms per 1,000 ft2
  const hi = annual(750); // 75 therms per 1,000 ft2
  assert.strictEqual(lo.heatFuel, 'electric', '74 therms per 1,000 ft2 in total, no monthly split = electric');
  assert.strictEqual(hi.heatFuel, 'gas', '75 therms per 1,000 ft2 in total, no monthly split = gas');
  assert.strictEqual(hi.heatFuelText, 'the gas bills give no monthly split: 750 therms a year in total = 75.0 therms per 1,000 ft\u00b2; with no monthly split a building heats with gas when it uses 75 or more therms per 1,000 ft\u00b2 a year, otherwise electric');
  ok('no monthly split: total gas of 75 therms per 1,000 ft2 or more = gas, else electric; the text says so');
}
// 5. no data, no estimate (never invent)
{
  const none = make({}, eqs)._pricingZoneCo2SavingsEstimate('p', rows, est, { grand: 1200 });
  assert.strictEqual(none.complete, false);
  assert.strictEqual(none.display, null);
  assert.strictEqual(none.buildings[0].usd, undefined);
  assert.strictEqual(none.total.usd.likely, 0);
  const noSqft = make({ 'Test Hall': Object.assign({}, gasUse, { sqft: 0 }) }, eqs)._pricingZoneCo2SavingsEstimate('p', rows, est, { grand: 1200 });
  assert.strictEqual(noSqft.complete, false);
  const noSched = make({ 'Test Hall': gasUse }, eqs.map((e) => Object.assign({}, e, { existingSchedule: null })))._pricingZoneCo2SavingsEstimate('p', rows, est, { grand: 1200 });
  // no BAS schedule: the default window (8 to 18, MS_DEFAULT_WINDOW), the same rule as every other measure (2026-12-24): equal to a building whose schedule is 8:00 to 18:00
  const sched818 = make({ 'Test Hall': gasUse }, eqs.map((e) => Object.assign({}, e, { existingSchedule: { startMin: 480, stopMin: 1080 } })))._pricingZoneCo2SavingsEstimate('p', rows, est, { grand: 1200 });
  assert.strictEqual(noSched.complete, true, 'no BAS schedule: the default window, not an empty estimate');
  assert.ok(noSched.total.usd.likely > 0 && noSched.total.usd.likely === sched818.total.usd.likely, 'the default window gives the estimate of an 8:00 to 18:00 schedule');
  assert.strictEqual(none.missing[0].reason, 'no building with this name in Utility Data');
  assert.strictEqual(noSqft.missing[0].reason, 'no floor area in Utility Data');
  assert.strictEqual(make({}, eqs)._pricingZoneCo2SavingsEstimate('p', [], est, null), null, 'no rooms, no estimate');
  assert.strictEqual(make({}, eqs)._pricingZoneCo2EstimateText(none, true).savings, '');
  ok('no utility data or no floor area: no estimate, with the reason, and no savings sentence; no schedule: the default window');
}
// 6. a toggled-off row is not counted
{
  const sb = make({ 'Test Hall': gasUse }, eqs);
  assert.strictEqual(sb._pricingZoneCo2SavingsEstimate('p', rows, { rowToggles: { h1: false, s1: false } }, null), null);
  ok('rows the user toggled off are left out');
}
console.log('\n' + n + ' checks passed');
