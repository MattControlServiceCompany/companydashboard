// Test: the Service Proposal zone REHEAT saving uses the reheat fuel the BAS points show (2026-12-04).
// SYNTHETIC data only (no client names). Run: node tools/test-proposal-reheat-fuel-2026-12-04.js   (exit 0 = all pass)
//
// The real files run in a vm: app/equipment-matrix.js (heating-type owner _emDeriveHeatingType), computations/measure-savings.js,
// app/ecm-calculators.js. From app/pricing-estimator.js the functions _pricingReheatFuel and _pricingMeasureBuilding are cut out by name
// (the whole file needs the page). The terminal rows get the same heatingType that report-engine.js collectASHRAE36Data gives them
// (_emDeriveHeatingType on emGetNormalizedPoints).
//   (a) gas use over the threshold + every VAV terminal has "Heating SCR" and no valve -> supply air reset reheat saving in kWh, 0 therms
//   (b) same building, the terminals have hot water reheat valves -> therms
//   (c) terminals with no reheat points -> the bill rule still names the reheat fuel (gas building = gas; low-gas building = electric), but since C-2026-12-09-3 (Matt 2026-12-09:
//       keep only the savings the data supports) no reheat term is claimed: therms and kWh of reheat are 0 (before: the bill rule gave a gas saving > 0 and an electric saving > 0)
//   (d) _emDeriveHeatingType gives electricReheat to a VAV row whose only heating point is "Heating SCR"
const vm = require('vm'),
  fs = require('fs'),
  path = require('path'),
  assert = require('assert');
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let n = 0;
let failed = 0;
// each case runs alone: a failed case is reported and the next one still runs
const block = (name, fn) => {
  try {
    fn();
  } catch (e) {
    failed++;
    console.log('FAIL ' + name + ': ' + String(e.message).split(/\r?\n/)[0]);
  }
};
const ok = (m) => {
  n++;
  console.log('PASS ' + m);
};

// cut one top-level function or var block out of a source file
function cut(src, name) {
  const m = new RegExp('^(function ' + name + '\\(|var ' + name + ' =)', 'm').exec(src);
  assert.ok(m, 'not found in source: ' + name);
  const start = m.index;
  const end = src.indexOf(m[1].startsWith('function') ? '\n}\n' : '\n};', start);
  assert.ok(end > start, 'end not found: ' + name);
  return src.slice(start, end + (m[1].startsWith('function') ? 3 : 3));
}

const _hourly = (v) => Array.from({ length: 24 }, (_, h) => (h >= 8 && h < 18 ? v / 10 : 0));
const SYN_WEATHER = { bins: [32.5, 57.5, 77.5], cities: { 4: { temp: Array.from({ length: 12 }, (_, m) => [_hourly(m === 0 ? 1000 : 0), _hourly(m === 0 ? 1000 : 0), _hourly(m === 0 ? 1000 : 0)]) } } };
const sb = {
  console, Math, JSON, Object, Array, String, Number, isFinite, isNaN, parseFloat, parseInt, Date, Map, Set, RegExp, Error, window: {}, BAS_WEATHER_BINS: SYN_WEATHER,
  document: { getElementById: () => ({}), createElement: () => ({ style: {}, classList: { add() {} } }), head: { appendChild() {} }, addEventListener() {}, querySelector: () => null, readyState: 'complete', body: { appendChild() {} } },
  localStorage: { getItem: () => null, setItem() {} },
  navigator: {},
};
sb.window = sb;
vm.createContext(sb);
['lib/calc-trace.js', 'computations/physics.js', 'computations/fan-savings.js', 'app/ecm-calculators.js', 'computations/measure-savings.js', 'app/equipment-matrix.js'].forEach((f) =>
  vm.runInContext(read(f), sb, { filename: f }),
);
const pe = read('app/pricing-estimator.js');
const pieces = ['PRICING_OPTION_SAVINGS_ESTIMATE', 'PRICING_ZONE_CO2_ESTIMATE', '_pricingHeatFuel', '_pricingEndUseBase', '_pricingOccupiedWindowInfo', '_pricingMeasureBuilding']
  .concat(pe.includes('function _pricingReheatFuel(') ? ['_pricingReheatFuel'] : [])
  .map((nm) => cut(pe, nm));
vm.runInContext(pieces.join('\n'), sb, { filename: 'pricing-estimator.js (cut)' });
// stubs for the readers of other owners (fan model, Rules of Thumb, schedules, degree hours)
vm.runInContext(
  `
  var EM_SPACE_TYPE_ZONE_TERMINAL_CATS = { vav: true, fpb: true, ddvav: true, zone: true, fcu: true };
  function _pricingUtilityBuildingId() { return 'b'; }
  function fanBuildingUnitModels() { return []; }
  // the weather part of the gas bills (app/calculators.js _hvlGasHeatShare): stub = 40% of the gas of the building under test
  function _hvlGasHeatShare() { return { source: 'baseload', heatingTherms: 0.4 * (_u.therms || 0) }; }
  var _stubElectricFlag = null;
  function hvacRuleOfThumbEnduse(p, b, kwh, therms, electricHeat) {
    _stubElectricFlag = electricHeat;
    return electricHeat ? { coolKwh: 150000, heatKwh: 200000, heatGasTherms: 0 } : { coolKwh: 150000, heatKwh: 0, heatGasTherms: 6000 };
  }
  function _pricingBuildingOccupiedWindow() { return { start: 8, stop: 18 }; }
  function _pricingTypicalYearDegreeHours() { return { heat: 300000, cool: 50000 }; }
`,
  sb,
);

// a VAV terminal row (the matrix row shape) and its equipResults projection
const vavRow = (id, points) => ({ id, category: 'vav', equipName: 'VAV-' + id, pointsRaw: points });
const project = (rows) =>
  rows.map((r) => {
    const pts = sb.emGetNormalizedPoints(r);
    return { id: r.id, category: r.category, heatingType: sb._emDeriveHeatingType(r, pts, true) };
  });
const SCR_POINTS = { 'Zone Temp': '71', 'Damper Position': '40', 'Heating SCR': '0' };
const VALVE_POINTS = { 'Zone Temp': '71', 'Damper Position': '40', 'Hot Water Valve': '0' };
const NO_HEAT_POINTS = { 'Zone Temp': '71', 'Damper Position': '40' };
const terminals = (points, count) => Array.from({ length: count }, (_, i) => vavRow('t' + i, Object.assign({}, points)));

sb._use = { kwh: 800000, therms: 3000, sqft: 30000 }; // 1,200 therms follow the weather = 40 per 1,000 ft2: gas heat (30 or more)
const building = (rows, use) => {
  sb._ab = { equipCounts: { ahu: 2, vav: rows.length }, equipResults: project(rows) };
  sb._u = use || sb._use;
  return vm.runInContext("_pricingMeasureBuilding('p', 'Test Hall', _u, _ab)", sb);
};
const estimate = (B) => {
  sb._B = JSON.parse(JSON.stringify(B));
  sb._B.afue = 0.82;
  return JSON.parse(JSON.stringify(vm.runInContext("msEstimate('ahu_sat_reset', _B, 2)", sb)));
};

// (d) the owner
block('(d)', () => {
  const row = vavRow('x', SCR_POINTS);
  const t = sb._emDeriveHeatingType(row, sb.emGetNormalizedPoints(row), true);
  assert.strictEqual(t.key, 'electricReheat', 'Heating SCR -> electricReheat');
  assert.strictEqual(t.known, true, 'Heating SCR is a known signal');
  const valve = vavRow('y', VALVE_POINTS);
  assert.strictEqual(sb._emDeriveHeatingType(valve, sb.emGetNormalizedPoints(valve), true).key, 'hydronic', 'a hot water valve stays hydronic');
  ok('(d) _emDeriveHeatingType: a VAV row whose only heating point is "Heating SCR" is electricReheat, known');
});
// (a) gas building (3,000 therms), SCR terminals
block('(a)', () => {
  const B = building(terminals(SCR_POINTS, 12));
  assert.strictEqual(B.heatFuel, 'gas', 'the bill rule says gas');
  assert.strictEqual(B.reheatFuel, 'electric', 'reheat fuel from the SCR points');
  const e = estimate(B);
  assert.ok(e.likely.byUse.heatEl > 0, 'reheat saved in kWh');
  assert.strictEqual(e.likely.therms, 0, '0 therms');
  assert.strictEqual(e.likely.byUse.heatGas, undefined, 'no gas use');
  assert.ok(e.likely.kwh > e.likely.byUse.heatEl, 'cooling kWh stays on top');
  const input = e.likely.inputs.filter((i) => i.name === 'Reheat fuel')[0];
  assert.ok(input && /12 of 12 terminal units have electric reheat points/.test(input.source), 'the input names the source: ' + (input && input.source));
  ok('(a) gas building, SCR terminals: reheat saving in kWh (' + Math.round(e.likely.byUse.heatEl) + '), 0 therms; ' + input.source);
});
// (b) gas building, hot water valve terminals
block('(b)', () => {
  const B = building(terminals(VALVE_POINTS, 12));
  assert.strictEqual(B.reheatFuel, 'gas');
  const e = estimate(B);
  assert.ok(e.likely.therms > 0, 'reheat saved in therms');
  assert.strictEqual(e.likely.byUse.heatEl, undefined, 'no electric heat use');
  ok('(b) gas building, hot water valve terminals: reheat saving in therms (' + Math.round(e.likely.therms) + ')');
});
// (c) no reheat points: the bill rule names the fuel; C-2026-12-09-3: no reheat term without reheat equipment in the data
block('(c)', () => {
  const gasB = building(terminals(NO_HEAT_POINTS, 12));
  assert.strictEqual(gasB.reheatFuel, 'gas');
  assert.strictEqual(estimate(gasB).likely.therms, 0, 'C-2026-12-09-3: no reheat coil or valve point on any terminal: the reheat term is left out (was > 0)');
  const lowGas = building(terminals(NO_HEAT_POINTS, 12), { kwh: 800000, therms: 100, sqft: 30000 }); // 40 therms follow the weather = 1.3 per 1,000 ft2: electric
  assert.strictEqual(lowGas.heatFuel, 'electric');
  assert.strictEqual(lowGas.reheatFuel, 'electric');
  const e = estimate(lowGas);
  assert.strictEqual(e.likely.therms, 0);
  assert.strictEqual(e.likely.byUse.heatEl, 0, 'C-2026-12-09-3: the reheat term is left out (was > 0)');
  assert.ok(/bills/.test(lowGas.reheatFuelSource.text), 'the source says bills: ' + lowGas.reheatFuelSource.text);
  ok('(c) no reheat points: the bill rule names the fuel (gas building = gas, low-gas building = electric); no reheat term is claimed (C-2026-12-09-3)');
});
console.log(n + ' checks passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
