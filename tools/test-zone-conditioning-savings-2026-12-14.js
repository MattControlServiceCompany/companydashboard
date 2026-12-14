// Test: the zone setpoint and occupied schedule savings (computations/measure-savings.js msZoneConditioning; MS_OWNERS zoneSetpoints and schedules).
// Manager decision 2026-12-14: the variable-base degree-hour method. SYNTHETIC data, hand-computed values (no client names).
// Run: node tools/test-zone-conditioning-savings-2026-12-14.js   (exit 0 = all pass)
//
// Fixture: January only; in every hour of the day 1 hour at 40 F and 1 hour at 80 F (24 h at 40 F and 24 h at 80 F in the month, every other month 0).
// Building: gas heat, balance offset = 70 - 55 = 15 F, cooling cutoff 72 F; HVAC base cooling 10,000 kWh, gas heating 1,000 therms.
// Current: occupied 68 heat / 73 cool, unoccupied 60 / 84, occupied 8:00 to 18:00 (10 h). Proposed: occupied 70 / 74, unoccupied 60 / 90, occupied 6:00 to 17:00 (11 h).
// Cooling offset = proposed occupied cooling setpoint - cutoff = 74 - 72 = 2 F.
// SETPOINTS (the schedule stays 8 to 18), share of the zones 5 of 10 = 0.5:
//   heating degree-hours now: occupied 10 h x (68 - 15 - 40) = 130; unoccupied 14 h x (60 - 15 - 40) = 70; total 200.  Proposed: 10 x 15 + 14 x 5 = 220. Ratio 1.1.
//   cooling degree-hours now: occupied 10 h x (80 - (73 - 2)) = 90; unoccupied 14 h x max(0, 80 - 82) = 0; total 90.  Proposed: 10 x (80 - 72) = 80. Ratio 80 / 90.
//   therms saved = 1,000 x 0.5 x (1 - 1.1) = -50 (a NEGATIVE saving: the zones heat more at the standard 70 F); kWh saved = 10,000 x 0.5 x (1 - 80 / 90) = 555.556.
// SCHEDULE (the setpoints stay), the units run around the clock now (0 to 24) and 6:00 to 17:00 proposed, share of the units 2 of 4 = 0.5:
//   heating now: 24 h x 13 = 312; proposed: occupied 11 h x 13 + unoccupied 13 h x 5 = 208. Ratio 208 / 312 = 2 / 3.
//   cooling now: 24 h x 9 = 216; proposed: occupied 11 h x 9 = 99; unoccupied 13 h x max(0, 80 - 82) = 0. Ratio 99 / 216.
//   therms saved = 1,000 x 0.5 x (1 - 2 / 3) = 166.667; kWh saved = 10,000 x 0.5 x (1 - 99 / 216) = 2,708.333.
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
const near = (a, b, m) => assert.ok(Math.abs(a - b) <= Math.abs(b) * 1e-6 + 1e-9, m + ': ' + a + ' vs ' + b);

const hourly = (v) => new Array(24).fill(v);
const SYN_WEATHER = {
  bins: [40, 80],
  cities: { 4: { temp: Array.from({ length: 12 }, (_, m) => [hourly(m === 0 ? 1 : 0), hourly(m === 0 ? 1 : 0)]) } },
};
const sb = {
  console, Math, JSON, Object, Array, String, Number, isFinite, parseFloat, parseInt, Date, window: {}, BAS_WEATHER_BINS: SYN_WEATHER,
  document: { getElementById: () => ({}), createElement: () => ({ style: {} }), head: { appendChild() {} }, addEventListener() {}, readyState: 'complete', body: { appendChild() {} } },
};
vm.createContext(sb);
['lib/calc-trace.js', 'computations/physics.js', 'computations/fan-savings.js', 'app/ecm-calculators.js', 'computations/measure-savings.js'].forEach((f) =>
  vm.runInContext(read(f), sb, { filename: f }),
);
const run = (code) => vm.runInContext(code, sb);
sb.B = {
  sqft: 30000, heatFuel: 'gas', heatFuelText: 'synthetic', afue: 0.82, heatBalanceF: 55, heatTargetF: 70, coolTargetF: 72, weatherCity: 4,
  base: { cool: 10000, heatEl: 0, heatGas: 1000 },
  zoneConditioning: {
    current: { occHeat: 68, occCool: 73, unoccHeat: 60, unoccCool: 84 },
    proposed: { occHeat: 70, occCool: 74, unoccHeat: 60, unoccCool: 90 },
    currentWindow: { start: 8, stop: 18 },
    scheduleCurrentWindow: { start: 0, stop: 24 },
    proposedWindow: { start: 6, stop: 17 },
    setpointShare: { n: 5, of: 10 },
    scheduleShare: { n: 2, of: 4 },
  },
};

assert.ok(run("msClaims('zoneSetpoints') && msClaims('schedules')"), 'both keys are claimed');
ok('MS_OWNERS claims zoneSetpoints and schedules');

const sp = run("msEstimate('zoneSetpoints', B, 5)").likely;
near(sp.therms, -50, 'setpoints: therms saved');
near(sp.kwh, 555.5555556, 'setpoints: kWh saved');
near(sp.degreeHours.heatNow, 200, 'setpoints: heating degree-hours now');
near(sp.degreeHours.heatProposed, 220, 'setpoints: heating degree-hours proposed');
near(sp.degreeHours.coolNow, 90, 'setpoints: cooling degree-hours now');
near(sp.degreeHours.coolProposed, 80, 'setpoints: cooling degree-hours proposed');
ok('setpoints: -50 therms (the sign stays), 555.6 kWh, degree-hours 200 -> 220 and 90 -> 80');

const sc = run("msEstimate('schedules', B, 2)").likely;
near(sc.therms, 166.6666667, 'schedule: therms saved');
near(sc.kwh, 2708.333333, 'schedule: kWh saved');
ok('schedule: 166.7 therms, 2,708.3 kWh');

// the months: only January has hours, so the whole saving is in January (the weights are the change of the degree-hours of the month)
const slices = run("msCaseSlices(msEstimate('zoneSetpoints', B, 5).likely)");
const heat = slices.filter((s) => s.use === 'heatGas')[0];
assert.ok(heat.hours[0] > 0 && heat.hours.slice(1).every((v) => v === 0), 'the weights of the heating are all in January');
const split = run("msMonthlyQty(msCaseSlices(msEstimate('zoneSetpoints', B, 5).likely), new Array(12).fill(1000), new Array(12).fill(100))");
near(split.therms12[0], -50, 'January holds the therms');
near(split.kwh12[0], 555.5555556, 'January holds the kWh');
ok('the monthly split follows the degree-hour change of each month (January only here)');

// the saving scales with the base of the end use (1,000 therms -> 40 therms)
sb.B.base.heatGas = 40;
near(run("msEstimate('zoneSetpoints', B, 5)").likely.therms, -2, 'the loss scales with the base of the end use');
sb.B.base.heatGas = 1000;
ok('a negative value keeps its sign and scales with the base of its end use');

// no facts: no estimate (null), never a guess
sb.B2 = Object.assign({}, sb.B, { zoneConditioning: null });
assert.strictEqual(run("msEstimate('zoneSetpoints', B2, 5)"), null);
sb.B3 = Object.assign({}, sb.B, { zoneConditioning: Object.assign({}, sb.B.zoneConditioning, { scheduleShare: null }) });
assert.strictEqual(run("msEstimate('schedules', B3, 2)"), null);
ok('no zone facts: null (no estimate)');

console.log('\nALL PASSED (' + n + ')');
