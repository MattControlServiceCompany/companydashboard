// Test: the five Service Proposal estimate-method decisions of 2026-12-14 (C-2026-12-14-2, decided by Claude under the 2026-11-19 rule that the proposal estimating method is Claude's call).
// SYNTHETIC data only, hand-computed values (no client names). Run: node tools/test-proposal-estimate-methods-2026-12-14.js   (exit 0 = all pass)
//
//   D1  Reheat unknown = no reheat. A Matrix with no terminal unit leaves the reheat term out (msSatReset, msTerminalMinFlow); the reheat term of the terminal minimum airflow
//       counts only the boxes with a reheat point; the fan term keeps every box.
//   D2  The monthly split of each measure follows its own hours (msMonthlyQty, psMonthlyTable); a part with no weather dependence keeps the building use share; every yearly total stays.
//   D3  Chilled water pump flow uses delta T 12 F (the heating water value stays 20 F), the source is named on the input row.
//   D4  One base per end use: the HVAC Load Estimate figure (getEndUse) is the base of the overlap and the caps; the Rules of Thumb figure stands in only where it has none.
//   D5  The heating fuel rule uses the monthly split only when the months are real bills (not estimatedMonthly); modeled months take the total-gas test.
//
// Fixture "Test Hall" (B): 30,000 ft2, gas heat (AFUE 0.82), COP 3.5, balance point 55 F, 2 air handlers, 20 terminal units.
//   Occupied-window bins (outdoor F: hours) = the sum of two calendar months: January 40 percent, July 60 percent of every bin:
//   32.5: 1,000; 47.5: 1,000; 57.5: 1,000; 62.5: 500; 67.5: 500; 77.5: 500 (the fixture of tools/test-measure-savings.js).
//   Hand values: terminal minimum airflow, 10 of 20 boxes, all with reheat points: 842.9 therms (see tools/test-measure-savings.js); with 10 of the 20 terminal units showing a
//   reheat point: 842.9 x 10 / 20 = 421.45 therms, the fan term 126.4 kWh unchanged.
//   Economizer hours (55 F up to 65 F: bins 57.5, 62.5): 1,500 h a year; January 600 h, July 900 h.
//   Hot water pump (below 55 F): 2,000 h: January 800, July 1,200. Chilled water pump (55 F or above): 2,500 h: January 1,000, July 1,500.
//   Chilled water pump, delta T 12 F: 300 ft2 per ton = 40 Btu/h per ft2: gpm = 30,000 x 40 / (500 x 12) = 200; kW = 1.55266 x 200 / 90 = 3.45036; x (1 - 0.715542) x 2,500 h = 2,453.7 kWh.
const vm = require('vm'),
  fs = require('fs'),
  path = require('path'),
  assert = require('assert');
const ROOT = process.env.SAVINGS_ROOT || path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let n = 0;
let failed = 0;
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
const near = (a, b, m, rel) => assert.ok(Math.abs(a - b) <= Math.abs(b) * (rel || 0.0001) + 1e-9, m + ': ' + a + ' vs ' + b);
const J = (v) => JSON.parse(JSON.stringify(v));

// ---- the sandbox with the measure owners and the project savings owners ----
const _hourly = (v) => Array.from({ length: 24 }, (_, h) => (h >= 8 && h < 18 ? v / 10 : 0));
const SYN_WEATHER = { bins: [32.5, 57.5, 77.5], cities: { 4: { temp: Array.from({ length: 12 }, (_, m) => [_hourly(m === 0 ? 1000 : 0), _hourly(m === 0 ? 1000 : 0), _hourly(m === 0 ? 1000 : 0)]) } } };
const sb = {
  console, Math, JSON, Object, Array, String, Number, isFinite, isNaN, parseFloat, parseInt, Date, Map, Set, RegExp, Error, BAS_WEATHER_BINS: SYN_WEATHER,
  document: { getElementById: () => ({}), createElement: () => ({ style: {}, classList: { add() {} } }), head: { appendChild() {} }, addEventListener() {}, querySelector: () => null, readyState: 'complete', body: { appendChild() {} } },
  localStorage: { getItem: () => null, setItem() {} },
  navigator: {},
};
sb.window = sb;
vm.createContext(sb);
['lib/formatting.js', 'computations/cost-lines.js', 'lib/calc-trace.js', 'computations/physics.js', 'computations/fan-savings.js', 'app/ecm-calculators.js', 'computations/measure-savings.js'].forEach((f) =>
  vm.runInContext(read(f), sb, { filename: f }),
);
sb.fanReadUnits = () => ({ units: [], note: '' });
sb.getUDBldg = () => ({ id: 'b', name: 'x', type: '', sqft: 1000 });
sb.sget = () => [];
const { loadSavingsOwners } = require('./savings-sandbox.js');
loadSavingsOwners(sb, vm, ROOT);
const run = (code) => vm.runInContext(code, sb);

const fan = (id, kw) => ({ id, kw, hours: 3640, hoursLevel: 'default', kwLevel: 'default', kwh: kw * 3640, baselineFraction: 1, driveStatus: 'has', reset: { pass: 0.7, level: 'default' } });
const split = (list, share) => list.map((b) => ({ t: b.t, hours: b.hours * share }));
const BINS = [{ t: 32.5, hours: 1000 }, { t: 47.5, hours: 1000 }, { t: 57.5, hours: 1000 }, { t: 62.5, hours: 500 }, { t: 67.5, hours: 500 }, { t: 77.5, hours: 500 }];
const mkB = () => ({
  sqft: 30000, heatFuel: 'gas', reheatFuel: 'gas', reheatFuelSource: { level: 'bill', text: 'synthetic' }, afue: 0.82, cop: 3.5, heatBalanceF: 55,
  counts: { ahu: 2, box: 20, hasVav: true },
  reheatEquipment: { terminals: 20, withReheat: 20 },
  fanUnits: [fan('a', 5), fan('b', 3)],
  fanCapKwh: null,
  base: { cool: 150000, heatEl: 0, heatGas: 6000 },
  bins: BINS,
  binsByMonth: Array.from({ length: 12 }, (_, m) => (m === 0 ? split(BINS, 0.4) : m === 6 ? split(BINS, 0.6) : [])),
  window: { start: 8, stop: 18, level: 'default', source: 'synthetic' },
  heatTargetF: 70, coolTargetF: 72, weatherCity: 4,
});
const est = (key, qty, B) => {
  sb._B = B || mkB();
  sb._q = qty;
  return J(run('msEstimate(' + JSON.stringify(key) + ', _B, _q)'));
};

// ---- D1 ----
block('D1 sat', () => {
  const unknown = mkB();
  unknown.reheatEquipment = null; // the Matrix lists no terminal unit
  const e = est('ahu_sat_reset', 2, unknown);
  assert.strictEqual(e.likely.therms, 0, 'no listed terminal unit: no reheat therms');
  assert.ok(e.likely.steps.some((s) => /^Reheat term left out/.test(s.name) && /lists no terminal unit/.test(s.numeric)), 'the step says why: the Matrix lists no terminal unit');
  near(e.likely.byUse.cool, 16278.3, 'the cooling part stays', 0.0002);
  assert.ok(!e.likely.inputs.some((i) => i.name === 'Reheat fuel'), 'no reheat fuel input when the term is left out');
  near(est('ahu_sat_reset', 2).likely.therms, 1680, 'with terminal units that show reheat: the reheat term counts (held at 28 percent of the heating base)', 0.0002);
  ok('D1: a Matrix with no terminal unit leaves the supply air reset reheat term out (0 therms), the cooling part stays at 16,278.3 kWh');
});
block('D1 terminal', () => {
  const unknown = mkB();
  unknown.reheatEquipment = null;
  unknown.counts.box = 0;
  const z = est('terminalStandard', 10, unknown);
  assert.ok(z.reason && /lists no terminal unit/.test(z.reason), 'the terminal item claims nothing: ' + z.reason);
  assert.strictEqual(z.likely.kwh + z.likely.therms, 0);
  const half = mkB();
  half.reheatEquipment = { terminals: 20, withReheat: 10 };
  const all = est('terminalStandard', 20);
  const h = est('terminalStandard', 20, half);
  near(all.likely.therms, 842.93 * 2, 'all 20 boxes show reheat', 0.0003);
  near(h.likely.therms, 842.93, 'half of the boxes show reheat: the reheat term counts 10 boxes (842.9 x 20 / 20 x 10 / 20 x 2 = 842.9)', 0.0003);
  near(h.likely.byUse.fan, all.likely.byUse.fan, 'the fan term keeps every box', 0.000001);
  const inp = h.likely.inputs.filter((i) => i.name === 'Terminal units counted in the reheat term')[0];
  assert.ok(inp && inp.value === 10, 'the input names the boxes counted in the reheat term: ' + (inp && inp.value));
  assert.ok(h.likely.steps.some((s) => /boxes with a reheat point/.test(s.numeric)), 'the step says boxes with a reheat point');
  ok('D1: no listed terminal unit = no terminal upgrade saving; 10 of 20 boxes with reheat points: reheat therms half (842.9 of 1,685.9), fan kWh equal');
});

// ---- D3 ----
block('D3', () => {
  const chw = est('chwp_pump_dp_reset', 1);
  near(chw.likely.byUse.pumpChw, 2453.7, 'chilled water pump kWh at 300 ft2 per ton and delta T 12 F', 0.0003);
  const flow = chw.likely.inputs.filter((i) => i.name === 'Pump flow')[0];
  near(flow.value, 200, 'chilled water gpm = 30,000 x 40 / (500 x 12)', 0.000001);
  assert.ok(/floor area x 40 Btu\/h per ft2 .*cooling rule \(300 ft2 per ton\)/.test(flow.source), 'the flow names the cooling rule: ' + flow.source);
  const dt = chw.likely.inputs.filter((i) => /temperature difference/.test(i.name))[0];
  assert.strictEqual(dt.value, 12);
  assert.ok(/chilled water design delta T, typical 10 to 14 F; 12 F used/.test(dt.source), 'the source is named on the input row: ' + dt.source);
  const hw = est('hwp_pump_dp_reset', 1);
  near(hw.likely.byUse.pumpHw, 883.4, 'hot water pump unchanged (delta T 20 F)', 0.0003);
  const hotFlow = hw.likely.inputs.filter((i) => i.name === 'Pump flow')[0];
  near(hotFlow.value, 90, 'hot water gpm = 90', 0.000001);
  assert.ok(/floor area x 30 Btu\/h per ft2 .*heating rule;/.test(hotFlow.source), 'the flow names the heating rule: ' + hotFlow.source);
  ok('D3: chilled water gpm 200 (300 ft2 per ton, delta T 12 F, source named: chilled water design delta T, typical 10 to 14 F; 12 F used), 2,453.7 kWh; hot water stays 90 gpm, 883.4 kWh');
});

// ---- D2 ----
block('D2 hours', () => {
  const eco = est('ahu_economizer', 2);
  const mo = eco.likely.monthly.cool;
  assert.strictEqual(mo.hours[0], 600, 'economizer January hours (55 F to 65 F)');
  assert.strictEqual(mo.hours[6], 900, 'economizer July hours');
  assert.strictEqual(mo.hours.reduce((a, b) => a + b, 0), 1500, 'economizer hours of the year');
  assert.ok(/from 55 F to 65 F/.test(mo.what), mo.what);
  const hw = est('hwp_pump_dp_reset', 1).likely.monthly.pumpHw;
  assert.deepStrictEqual([hw.hours[0], hw.hours[6]], [800, 1200], 'hot water pump hours below 55 F');
  const chw = est('chwp_pump_dp_reset', 1).likely.monthly.pumpChw;
  assert.deepStrictEqual([chw.hours[0], chw.hours[6]], [1000, 1500], 'chilled water pump hours at or above 55 F');
  const dsp = est('ahu_dsp_reset', 2);
  assert.deepStrictEqual(Object.keys(dsp.likely.monthly), [], 'duct static pressure reset has no weather dependence: no hours');
  const sat = est('ahu_sat_reset', 2).likely.monthly;
  assert.ok(sat.heatGas && sat.cool, 'the supply air reset has hours for its reheat and its cooling term');
  const term = est('terminalStandard', 10).likely.monthly;
  assert.deepStrictEqual([term.fan.hours[0], term.heatGas.hours[6]], [800, 1200], 'terminal minimum airflow: both terms by the hours below the balance point');
  ok('D2: each measure carries the hours of its own terms (economizer 55 to 65 F: 600 / 900; hot water pump below 55 F; chilled water pump 55 F or above; heating and cooling terms; none for the duct static reset)');
});
block('D2 split', () => {
  const useKwh = [100, 100, 100, 100, 100, 100, 200, 100, 100, 100, 100, 100];
  const useTh = [300, 300, 200, 100, 0, 0, 0, 0, 0, 100, 200, 300];
  const slices = [{ fuel: 'kwh', qty: 1000, hours: [800, 0, 0, 0, 0, 0, 1200, 0, 0, 0, 0, 0] }, { fuel: 'kwh', qty: 1200, hours: null }, { fuel: 'therms', qty: 600, hours: null }];
  const r = J(run('msMonthlyQty(' + JSON.stringify(slices) + ', ' + JSON.stringify(useKwh) + ', ' + JSON.stringify(useTh) + ')'));
  near(r.kwh12[0], 400 + 1200 * (100 / 1300), 'January: 1,000 x 800 / 2,000 + 1,200 x 100 / 1,300 (the year of use is 1,300)', 1e-9);
  near(r.kwh12[6], 600 + 1200 * (200 / 1300), 'July: 1,000 x 1,200 / 2,000 + 1,200 x 200 / 1,300', 1e-9);
  near(r.kwh12[3], 1200 * (100 / 1300), 'April: no hours, only the use share of the second part', 1e-9);
  near(r.kwh12.reduce((a, b) => a + b, 0), 2200, 'the 12 months add up to the yearly kWh', 1e-9);
  near(r.therms12[0], (600 * 300) / 1500, 'therms by the use of the building (the year of use is 1,500 therms)', 1e-9);
  near(r.therms12.reduce((a, b) => a + b, 0), 600, 'the 12 months add up to the yearly therms', 1e-9);
  assert.strictEqual(run('msMonthlyQty([{ fuel: "kwh", qty: 50, hours: null }], [0,0,0,0,0,0,0,0,0,0,0,0], [])'), null, 'a part with no hour and no use cannot be split');
  ok('D2: msMonthlyQty splits a part by its hours and any other part by the building use; the months add up to the yearly quantity');
});
block('D2 table', () => {
  // one building, two measures: an economizer (hours) and a lighting part (no hours); the overlap shares the end use 'cool'
  const hoursEco = [800, 0, 0, 0, 0, 0, 1200, 0, 0, 0, 0, 0];
  const useKwh = new Array(12).fill(1000);
  const rate = { elec: 0.1, gas: 0.8 };
  const caseOf = (byUse, monthly) => ({ likely: { byUse, monthly: monthly || {}, kwh: Object.keys(byUse).reduce((s, u) => s + byUse[u], 0), therms: 0 } });
  const item = (label, byUse, monthly) => ({ key: label, label, building: 'Alpha Hall', claimed: true, exempt: false, hasData: true, kwh: { likely: caseOf(byUse).likely.kwh }, therms: { likely: 0 }, unitCost: rate, ms: caseOf(byUse, monthly) });
  const e = {
    items: [item('Economizer', { cool: 2000 }, { cool: { hours: hoursEco, what: 'x' } }), item('Lights', { lightExt: 1200 })],
    co2: [],
    buildings: [{
      building: 'Alpha Hall', hasData: true, kwh: { likely: 3000 }, therms: { likely: 0 }, usd: { likely: 300 },
      overlap: { likely: [{ use: 'cool', saved: 2000, parts: [{ key: 'Economizer', saved: 2000, hours: hoursEco }] }, { use: 'lightExt', saved: 1000, parts: [{ key: 'Lights', saved: 1200, hours: null }] }] },
    }],
    total: { usd: { likely: 300 } },
  };
  // 3,000 kWh in the building total = 2,000 cool + 1,000 lightExt (after the overlap), no room CO2 part
  sb._est = e;
  sb._use = { 'Alpha Hall': { label: '2025', kwh: useKwh, therms: new Array(12).fill(0), cost: new Array(12).fill(1000) } };
  const T = J(run('psMonthlyTable(_est, function (name) { return _use[name]; })'));
  assert.ok(T.complete, 'complete: ' + T.reason);
  const eco = T.lines[0];
  near(eco.kwh12[0], 800, 'economizer January = 2,000 x 800 / 2,000', 1e-9);
  near(eco.kwh12[6], 1200, 'economizer July = 2,000 x 1,200 / 2,000', 1e-9);
  near(eco.kwh12[3], 0, 'economizer April has no hour: 0', 1e-9);
  const lights = T.lines[1];
  near(lights.kwh12[3], 100, 'a part with no hours keeps the building use share (1,200 / 12)', 1e-9);
  const b = T.buildings[0];
  near(b.kwh12[0], 800 + 1000 / 12, 'building January = economizer by hours + lights by use', 1e-9);
  near(b.kwh12[3], 1000 / 12, 'building April = lights only', 1e-9);
  near(T.annual.total, 300, 'the 12 months add up to the yearly option total (unchanged)', 1e-9);
  near(b.kwh12.reduce((x, y) => x + y, 0), 3000, 'the 12 months of the building add up to its yearly kWh', 1e-9);
  near(eco.kwh12.reduce((x, y) => x + y, 0), 2000, 'the 12 months of a line add up to its yearly kWh', 1e-9);
  ok('D2: psMonthlyTable splits the economizer by its hours (Jan 800, Jul 1,200, Apr 0) and the lights by the building use; the yearly totals are unchanged');
});
block('D2 worked', () => {
  const line = { slices: [{ use: 'cool', fuel: 'kwh', qty: 2000, hours: [800, 0, 0, 0, 0, 0, 1200, 0, 0, 0, 0, 0], what: 'hours of the year' }] };
  const es = read('app/energy-savings.js');
  const a = es.indexOf('function svMonthlyWorkedSlice');
  const code = es.slice(a, es.indexOf('const _svMoney', a)); // the worked-slice reader only
  vm.runInContext('var SV_USE_WORDS = { cool: "Cooling" };\n' + code, sb);
  sb._line = line;
  const w = J(run('svMonthlyWorkedSlice(_line)'));
  assert.strictEqual(w.mo, 6);
  near(w.saved, 1200, 'worked month: July, 2,000 kWh x 1,200 h / 2,000 h', 1e-9);
  assert.strictEqual(run('svMonthlyWorkedSlice({ slices: [{ use: "fan", fuel: "kwh", qty: 5, hours: null }] })'), null, 'a line with no hours has no worked hour month');
  ok('D2: the worked month of a page = the part with hours that saves most (July 1,200 kWh); a line with no hours has none');
});

// ---- D4 and D5: the proposal reader of the building (cut out of app/pricing-estimator.js) ----
function cut(src, name) {
  const m = new RegExp('^(function ' + name + '\\(|var ' + name + ' =)', 'm').exec(src);
  assert.ok(m, 'not found in source: ' + name);
  const start = m.index;
  const end = src.indexOf(m[1].startsWith('function') ? '\n}\n' : '\n};', start);
  assert.ok(end > start, 'end not found: ' + name);
  return src.slice(start, end + 3);
}
const pe = read('app/pricing-estimator.js');
const em = read('app/equipment-matrix.js');
void em;
vm.runInContext(['PRICING_OPTION_SAVINGS_ESTIMATE', 'PRICING_ZONE_CO2_ESTIMATE', '_pricingHeatFuel', 'PRICING_YEARLY_BILLS_WORDS', '_pricingEndUseBase', '_pricingEndUseSourceLabel', '_pricingReheatFuel', '_pricingOccupiedWindowInfo', '_pricingMeasureBuilding'].map((nm) => cut(pe, nm)).join('\n'), sb, { filename: 'pricing-estimator.js (cut)' });
vm.runInContext(
  `
  var EM_SPACE_TYPE_ZONE_TERMINAL_CATS = { vav: true };
  function _pricingUtilityBuildingId() { return 'b'; }
  function fanBuildingUnitModels() { return []; }
  var _share = { source: 'baseload', heatingTherms: 900 };
  function _hvlGasHeatShare() { return _share; }
  var _rule = { coolKwh: 60059, heatKwh: 0, heatGasTherms: 3050 };
  function hvacRuleOfThumbEnduse() { return _rule; }
  var _endUse = {};
  function getEndUse(p, b, key) { return _endUse[key] || null; }
  function _pricingBuildingOccupiedWindow() { return { start: 8, stop: 18 }; }
`,
  sb,
);
const bld = (use, endUse) => {
  sb._u = use;
  sb._ab = { equipCounts: { ahu: 1, vav: 1 }, equipResults: [{ id: 't', category: 'vav', heatingType: { key: 'hydronic', known: true } }] };
  vm.runInContext('_endUse = ' + JSON.stringify(endUse || {}), sb);
  return J(vm.runInContext("_pricingMeasureBuilding('p', 'Test Hall', _u, _ab)", sb));
};
block('D4', () => {
  const use = { kwh: 800000, therms: 2400, sqft: 30000, estimatedMonthly: false };
  const eu = (annual) => ({ annual: annual, label: 'x', unit: 'kWh', sourceLabel: 's', basis: 'measured' });
  const B = bld(use, { cooling: eu(59983), heatingGas: eu(3047.77), heatingElectric: eu(0), fans: null });
  assert.strictEqual(B.endUse.cool.annual, 59983);
  assert.strictEqual(B.base.cool, 59983, 'the cooling base of the overlap = the HVAC Load Estimate figure (59,983), not the Rules of Thumb 60,059');
  near(B.base.heatGas, 3047.77, 'the gas heating base = the HVAC Load Estimate figure, not the Rules of Thumb 3,050', 1e-9);
  assert.strictEqual(B.base.heatEl, 0, 'electric heating: the HVAC Load Estimate figure is 0 and the Rules of Thumb figure is 0 here');
  near(B.fanCapKwh, 800000 - 59983 - 0, 'the fan cap reads the same cooling base', 1e-9);
  // the HVAC Load Estimate has no figure (annual 0 or no reading): the Rules of Thumb figure stands in
  const none = bld(use, { cooling: eu(0), heatingGas: null, heatingElectric: null, fans: null });
  assert.strictEqual(none.base.cool, 60059, 'no HVAC Load Estimate cooling: the Rules of Thumb figure stands in');
  assert.strictEqual(none.base.heatGas, 3050, 'no HVAC Load Estimate gas heating: the Rules of Thumb figure stands in');
  // a building whose bills show no winter rise: the HVAC Load Estimate has cooling 14,757 and electric heating 0 (a real 0); the Rules of Thumb split would add 5,167 of heating
  // on top and push cooling + heating above the HVAC kWh of the building (14,757 + 5,167 = 19,924 > 14,757)
  vm.runInContext('_rule = { coolKwh: 9596, heatKwh: 5167, heatGasTherms: 0 }', sb);
  const noRise = bld({ kwh: 48404, therms: 0, sqft: 12000, estimatedMonthly: false }, { cooling: eu(14756.67), heatingElectric: eu(0), heatingGas: eu(0), fans: null });
  near(noRise.base.cool, 14756.67, 'cooling base = the HVAC Load Estimate figure', 1e-9);
  assert.strictEqual(noRise.base.heatEl, 0, 'a real 0 of electric heating stays 0 (not the Rules of Thumb 5,167)');
  assert.ok(noRise.base.cool + noRise.base.heatEl <= 14756.67 + 1e-9, 'cooling + electric heating never exceed the HVAC kWh of the building');
  near(noRise.fanCapKwh, 48404 - 14756.67, 'the fan cap reads the same bases', 1e-9);
  vm.runInContext('_rule = { coolKwh: 60059, heatKwh: 0, heatGasTherms: 3050 }', sb);
  ok('D4: the base of the overlap and the caps = the HVAC Load Estimate figure (cooling 59,983 not 60,059; gas heating 3,047.77 not 3,050); Rules of Thumb only where it has none');
});
block('D5', () => {
  // 1,800 therms on 30,000 ft2: weather part 900 = 30 per 1,000 ft2 (gas by the monthly rule, 30 or more); total 60 per 1,000 ft2 (electric by the total rule, 75 or more)
  const real = vm.runInContext("_pricingHeatFuel('p', 'b', { therms: 1800, sqft: 30000, estimatedMonthly: false })", sb);
  assert.strictEqual(real.fuel, 'gas', 'real monthly bills: the monthly split decides (30 per 1,000 ft2)');
  assert.ok(/follow the weather/.test(real.text), real.text);
  const modeled = vm.runInContext("_pricingHeatFuel('p', 'b', { therms: 1800, sqft: 30000, estimatedMonthly: true })", sb);
  assert.strictEqual(modeled.fuel, 'electric', 'modeled months: the total-gas test decides (60 per 1,000 ft2, below 75)');
  assert.ok(/give no monthly split/.test(modeled.text) && /60\.0 therms per 1,000/.test(modeled.text), modeled.text);
  const modeledHigh = vm.runInContext("_pricingHeatFuel('p', 'b', { therms: 2400, sqft: 30000, estimatedMonthly: true })", sb);
  assert.strictEqual(modeledHigh.fuel, 'gas', '2,400 therms = 80 per 1,000 ft2: gas by the total rule');
  ok('D5: estimated months use the total-gas test (1,800 therms / 30,000 ft2 = 60 per 1,000: electric; 2,400 = 80: gas); real monthly bills keep the monthly split (900 weather therms = 30: gas)');
});
block('D5 text', () => {
  const src = read('app/pricing-estimator.js');
  assert.ok(!/about 40 percent of all gas on the real monthly bills/.test(src), 'the comment no longer says the 40 percent came from real monthly bills');
  assert.ok(/weather-split months of the data/.test(src), 'the comment says the share is the one of the weather-split months of the data');
  const ops = read('docs/OPERATIONS.md');
  assert.ok(!/real monthly bills \(2026-12-13\)/.test(ops) || /modeled/.test(ops), 'OPERATIONS.md does not call the modeled months real monthly bills');
  ok('D5: the code comment and OPERATIONS.md say the 40 percent is the share in the weather-split months of the data (modeled), not real monthly bills');
});

// ---- M1 and M2 (review round 2, 2026-12-14): the room CO2 saving takes part in the overlap with the other measures of the building; its months follow the heating and cooling hours ----
const CO2_MONTHLY = { cool: { hours: [300, 0, 0, 0, 0, 0, 700, 0, 0, 0, 0, 0], what: 'x' }, heatGas: { hours: [1000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1000], what: 'y' } };
const m1Items = () => [
  { key: 'ahu_dcv', label: 'Air handler CO2', building: 'Alpha Hall', price: 1000, claimed: true, exempt: false, hasData: true, bldOk: true, unitCost: { elec: 0.1, gas: 1 }, ms: { likely: { kwh: 2000, therms: 0, kw: 0, byUse: { cool: 2000 }, baseByUse: { cool: 10000 }, monthly: {} } } },
  { co2: true, building: 'Alpha Hall', hasData: true, kwh: { likely: 1000 }, therms: { likely: 100 }, usd: { likely: 200 }, byUse: { likely: { cool: 1000, heatGas: 100 } }, baseByUse: { cool: 10000, heatGas: 1000 }, monthly: CO2_MONTHLY },
];
block('M1 overlap', () => {
  sb._items = m1Items();
  const r = J(run('psRollUp(_items, {})'));
  const b = r.buildings[0];
  // cooling: shares 2,000 / 10,000 = 0.2 and 1,000 / 10,000 = 0.1; left = 0.8 x 0.9 = 0.72; saved = 10,000 x (1 - 0.72) = 2,800 kWh (the two alone add to 3,000)
  near(b.kwh.likely, 2800, 'cooling saved once: 10,000 x (1 - 0.8 x 0.9) = 2,800 kWh, not 2,000 + 1,000', 1e-9);
  near(b.therms.likely, 100, 'heating: 100 / 1,000 = share 0.1; saved = 1,000 x 0.1 = 100 therms (the room CO2 sensors are the only part)', 1e-9);
  near(b.usd.likely, 2800 * 0.1 + 100 * 1, 'dollars = 2,800 kWh x $0.1 + 100 therms x $1 = $380', 1e-9);
  const cool = b.overlap.likely.filter((o) => o.use === 'cool')[0];
  assert.strictEqual(cool.parts.length, 2, 'two parts in the cooling overlap: the air handler measure and the room CO2 sensors');
  const part = cool.parts.filter((p) => p.key === 'room_co2')[0];
  near(part.share, 0.1, 'the room CO2 share of the cooling base', 1e-12);
  near(cool.remaining, 0.72, 'left = (1 - 0.2) x (1 - 0.1)', 1e-12);
  // no base: the part stays outside the overlap and is added after it (the old rule)
  const noBase = m1Items();
  noBase[1].baseByUse = null;
  sb._items = noBase;
  const old = J(run('psRollUp(_items, {})')).buildings[0];
  near(old.kwh.likely, 2000 + 1000, 'a room CO2 line with no base is added after the overlap', 1e-9);
  near(old.usd.likely, 2000 * 0.1 + 200, 'and keeps its own dollars', 1e-9);
  ok('M1: room CO2 sensors take their share of the same base as the other measures: cooling 10,000 x (1 - 0.8 x 0.9) = 2,800 kWh (not 3,000), heating 100 therms, dollars $380; no base = added after');
});
block('Hand-entered measure', () => {
  // A hand-entered measure of 1,000 kWh acts first on the cooling base: 10,000 - 1,000 = 9,000 kWh. The option then saves 9,000 x (1 - 0.72) = 2,520 kWh, not more than the
  // 2,800 kWh without it (audit finding CALC-04: it gave 3,520). A hand-entered measure that saves all the cooling leaves nothing.
  sb._items = m1Items();
  sb._byHand = [{ building: 'Alpha Hall', byUse: { cool: 1000 } }];
  const b = J(run('psRollUp(_items, { external: _byHand })')).buildings[0];
  near(b.kwh.likely, 2520, 'cooling of the option', 1e-9);
  near(b.therms.likely, 100, 'the heating has no hand-entered measure: 100 therms', 1e-9);
  const cool = b.overlap.likely.filter((o) => o.use === 'cool')[0];
  assert.deepStrictEqual([cool.base, cool.savedByHand, cool.parts.length], [9000, 1000, 2], 'base left, hand-entered saving, two measures of the option');
  near(run('psBuildingSlices(psRollUp(_items, { external: _byHand }).buildings[0])').reduce((sum, slice) => sum + (slice.fuel === 'kwh' ? slice.qty : 0), 0), 2520, 'the monthly slices add up to the option', 1e-9);
  sb._byHand = [{ building: 'Alpha Hall', byUse: { cool: 10000 } }];
  near(J(run('psRollUp(_items, { external: _byHand })')).buildings[0].kwh.likely, 0, 'nothing is left to save', 1e-9);
  ok('A hand-entered measure lowers the option estimate: 1,000 kWh by hand: 2,800 to 2,520 kWh; the whole end use by hand: 0');
});
block('M2 months', () => {
  const B = mkB();
  sb._B = B;
  const oa = J(run("msOutdoorAirMonthly(_B, 'heatGas')"));
  assert.deepStrictEqual([oa.heatGas.hours[0], oa.heatGas.hours[6]], [800, 1200], 'heating hours: bins below 55 F (January 800, July 1,200)');
  assert.deepStrictEqual([oa.cool.hours[0], oa.cool.hours[6]], [200, 300], 'cooling hours: bins above 72 F (January 200, July 300)');
  assert.ok(/below 55 F/.test(oa.heatGas.what) && /above 72 F/.test(oa.cool.what), oa.heatGas.what + ' | ' + oa.cool.what);
  sb._items = m1Items();
  const rolled = J(run('psRollUp(_items, {})'));
  const bl = rolled.buildings[0];
  const rate = { elec: 0.1, gas: 1 };
  sb._est = { items: [{ key: 'ahu_dcv', label: 'Air handler CO2', building: 'Alpha Hall', claimed: true, exempt: false, hasData: true, kwh: { likely: 2000 }, therms: { likely: 0 }, unitCost: rate, ms: m1Items()[0].ms }], co2: [m1Items()[1]], buildings: rolled.buildings, total: { usd: { likely: rolled.total.usd.likely } } };
  sb._use = { 'Alpha Hall': { label: '2025', kwh: new Array(12).fill(1000), therms: new Array(12).fill(100), cost: new Array(12).fill(1000) } };
  const T = J(run('psMonthlyTable(_est, function (name) { return _use[name]; })'));
  assert.ok(T.complete, 'complete: ' + T.reason);
  const co2 = T.lines.filter((l) => /Room CO2/.test(l.label))[0];
  near(co2.kwh12[0], 1000 * 300 / 1000, 'room CO2 cooling January = 1,000 kWh x 300 / 1,000 h = 300 (by hours, not by the use of the building 1,000 / 12)', 1e-9);
  near(co2.kwh12[6], 700, 'room CO2 cooling July = 1,000 x 700 / 1,000', 1e-9);
  near(co2.kwh12[3], 0, 'room CO2 cooling April has no hour: 0', 1e-9);
  near(co2.therms12[11], 50, 'room CO2 heating December = 100 therms x 1,000 / 2,000', 1e-9);
  near(co2.kwh12.reduce((x, y) => x + y, 0), 1000, 'the 12 months of the room CO2 line add up to its yearly kWh', 1e-9);
  const b = T.buildings[0];
  near(b.kwh12.reduce((x, y) => x + y, 0), bl.kwh.likely, 'the 12 months of the building add up to its yearly kWh after the overlap (2,800)', 1e-9);
  near(b.therms12.reduce((x, y) => x + y, 0), bl.therms.likely, 'the 12 months of the building add up to its yearly therms (100)', 1e-9);
  near(T.annual.total, rolled.total.usd.likely, 'the 12 months of dollars add up to the yearly option total ($380)', 1e-9);
  ok('M2: msOutdoorAirMonthly (heating 800 / 1,200 h, cooling 200 / 300 h); the room CO2 line splits by those hours (January 300 kWh, July 700, April 0, December 50 therms); the months add up to the year');
});

console.log(failed ? failed + ' FAILED, ' + n + ' passed' : 'ALL PASS (' + n + ' checks)');
process.exit(failed ? 1 : 0);
