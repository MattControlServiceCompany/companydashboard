// The Recommended membership reads the price the proposal prints (backlog 58472441 part 3, 2026-12-21). SYNTHETIC data only.
// Run: node tools/test-recommended-one-price-2026-12-21.js   (exit 0 = all pass)
// Rule: a savings item stays in Recommended only when its likely payback is PRICING_OPTION_SAVINGS_ESTIMATE.keepLimitYears or less
// AT THE PRICE THE PROPOSAL PRINTS: the one price per item (the highest over the options, to the next whole dollar), not the Recommended-only workbook share.
const vm = require('vm'),
  fs = require('fs'),
  path = require('path'),
  assert = require('assert');
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const { loadSavingsOwners } = require('./savings-sandbox.js');
const hourly = (v) => Array.from({ length: 24 }, (_, h) => (h >= 8 && h < 18 ? v / 10 : 0));
const WEATHER = { bins: [32.5, 57.5, 77.5], cities: { 4: { temp: Array.from({ length: 12 }, (_, m) => [hourly(m === 0 ? 1000 : 0), hourly(m === 0 ? 1000 : 0), hourly(m === 0 ? 1000 : 0)]) } } };
const use = { label: '2025', sqft: 50000, kwh: 100000, electricCost: 10000, therms: 10000, gasCost: 8000, hasGas: true };
const fanUnit = (kw) => ({ id: 'f' + kw, ok: true, kw, hours: 3640, hoursLevel: 'default', kwLevel: 'default', kwh: kw * 3640, baselineFraction: 1, driveStatus: 'has', reset: { pass: 0.7, level: 'default' } });
const plain = (x) => JSON.parse(JSON.stringify(x));

function make(store, tiers) {
  const el = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} }, innerHTML: '' });
  const sb = {
    console, Math, JSON, Object, Array, String, Number, parseFloat, parseInt, isNaN, isFinite, Date, Set, Map, RegExp, Error,
    document: { getElementById: () => null, createElement: el, head: el(), body: el(), addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: el() },
    sget: (k, d) => (k in store ? plain(store[k]) : d), sset() {}, showToast() {}, setTimeout, clearTimeout, localStorage: { getItem: () => null, setItem() {} }, navigator: {},
    collectASHRAE36Data: () => ({ buildings: [{ name: 'Test Hall', equipResults: [{ category: 'vav', heatingType: { key: 'hydronic', known: true }, existingSchedule: { startMin: 480, stopMin: 1080 } }], equipCounts: { ahu: 2, vav: 10, hwp: 1 } }] }),
    getUDBldgs: () => [{ id: 'Test Hall', name: 'Test Hall' }], _a36UtilityBuilding: (d, b) => ({ id: b.name, name: b.name }), buildingAnnualUse: () => use,
    _hvlGasHeatShare: () => ({ source: 'baseload', heatingTherms: 4000 }), EM_SEQUENCE_DEFS: [],
    hvacRuleOfThumbEnduse: () => ({ coolKwh: 30000, heatKwh: 0, heatGasTherms: 6000 }), BAS_WEATHER_BINS: WEATHER, EM_SPACE_TYPE_ZONE_TERMINAL_CATS: { vav: true },
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(read('lib/formatting.js'), sb);
  vm.runInContext(read('computations/cost-lines.js'), sb);
  ['lib/calc-trace.js', 'computations/physics.js', 'computations/fan-savings.js', 'app/ecm-calculators.js', 'computations/measure-savings.js'].forEach((f) => vm.runInContext(read(f), sb));
  sb.fanBuildingUnitModels = () => [fanUnit(5), fanUnit(3)];
  loadSavingsOwners(sb, vm, ROOT);
  vm.runInContext(read('app/pricing-estimator.js'), sb);
  vm.runInContext(read('app/estimate-workbook.js'), sb);
  vm.runInContext(read('app/audit-estimate.js'), sb);
  // The other two options of the project (the Recommended rows are the case under test).
  sb.buildComplianceRows = () => tiers.compliance;
  sb._pricingFullScopeRowsAll = () => tiers['full-scope'];
  return sb;
}
const RATE = 170;
// A duct static pressure reset (the hand value of tools/test-option-savings-estimate.js: $260.93 a year for 1 of 2 units), programming hours h.
const seq = (id, building, hrs) => ({ id, building, phase: 2, seqKey: 'ahu_dsp_reset', qty: 1, hrsPerUnit: hrs, lineTotal: hrs * RATE, item: 'ahu_dsp_reset', _hwGroup: 'ready' });
const est = { rowToggles: {}, manualPrices: {}, laborOverrides: {}, installHoursOverrides: {}, qtyOverrides: {}, noteOverrides: {} };
const LIMIT = 10;
let n = 0;
const ok = (name) => {
  n++;
  console.log('PASS ' + name);
};
// The final totals of Recommended as the proposal builds them (one owner: _pricingOnePriceTierTotals), for the rows `kept` of Recommended.
const printedEstimate = (sb, kept, tiers) => {
  const perTier = { compliance: tiers.compliance, recommended: kept, 'full-scope': tiers['full-scope'] };
  const totals = sb._pricingOnePriceTierTotals('p', est, perTier, {});
  return { totals: totals.recommended, estimate: sb._pricingOptionSavingsEstimate('p', kept, est, totals.recommended, {}) };
};

// 1. The demo case: 15 hours in Recommended alone (its own price 9.52 y) but the same item in another building of Full Scope costs 16 hours (the one price 10.14 y).
{
  const tiers = { compliance: [seq('c1', 'Other Hall', 12)], 'full-scope': [seq('s_dsp', 'Test Hall', 15), seq('f2', 'Other Hall', 16)] };
  const sb = make({}, tiers); // workbook mode (no method stored)
  const recOnly = sb._pricingOptionSavingsEstimate('p', [seq('s_dsp', 'Test Hall', 15)], est, sb._pricingComputeTotals([seq('s_dsp', 'Test Hall', 15)], est, 'p'), {});
  assert.ok(recOnly.items[0].years > 9 && recOnly.items[0].years <= LIMIT && recOnly.items[0].over === false, 'at the Recommended-only price the item is within the limit: ' + recOnly.items[0].years);
  const m = sb._pricingApplyEstimateMembership('p', [seq('s_dsp', 'Test Hall', 15)], est);
  assert.strictEqual(m.rows.length, 0, 'the item is not in Recommended');
  assert.strictEqual(m.notNow.length, 1, 'the item is listed as not recommended now');
  assert.strictEqual(m.notNow[0].building, 'Test Hall');
  assert.strictEqual(m.notNow[0].key, 'ahu_dsp_reset');
  // the years of the list = the years the proposal prints for the item at the one price
  const printed = printedEstimate(sb, [seq('s_dsp', 'Test Hall', 15)], tiers).estimate.items[0];
  assert.ok(printed.years > LIMIT && printed.over === true, 'printed at the one price the item is over the limit: ' + printed.years);
  assert.strictEqual(m.notNow[0].years, printed.years, 'notNow years = the printed years');
  assert.ok(Math.abs(m.notNow[0].years - 10.14) < 0.05, 'about 10.14 years: ' + m.notNow[0].years);
  ok('demo: kept at its own price (' + recOnly.items[0].years.toFixed(2) + ' y), dropped at the one price, listed in notNow with ' + m.notNow[0].years.toFixed(2) + ' y');

  // Hourly project: no one-price rule, the item stays (the rule is unchanged there).
  const sbH = make({ en_pricing_workbook_p: { method: 'hourly' } }, tiers);
  const mH = sbH._pricingApplyEstimateMembership('p', [seq('s_dsp', 'Test Hall', 15)], est);
  assert.strictEqual(mH.rows.length, 1);
  assert.strictEqual(mH.notNow.length, 0);
  ok('hourly project: membership unchanged (no one-price rule)');
}

// 2. Sweep: for every Recommended hours h and every Full Scope price hours f (the other building), each item kept has over === false at the printed price
//    and each dropped item has years over the limit at the printed price (never silent: it is in notNow).
{
  let kept = 0;
  let dropped = 0;
  for (let h = 8; h <= 22; h += 2) {
    for (let f = 8; f <= 24; f += 2) {
      const tiers = { compliance: [], 'full-scope': [seq('s_dsp', 'Test Hall', h), seq('f2', 'Other Hall', f)] };
      const sb = make({}, tiers);
      const m = sb._pricingApplyEstimateMembership('p', [seq('s_dsp', 'Test Hall', h)], est);
      const printed = printedEstimate(sb, m.rows, tiers);
      printed.estimate.items.forEach((it) => assert.strictEqual(it.over, false, 'kept item over the limit at h=' + h + ' f=' + f + ': ' + it.years));
      kept += m.rows.length;
      if (!m.rows.length) {
        dropped++;
        assert.strictEqual(m.notNow.length, 1, 'dropped item not listed at h=' + h + ' f=' + f);
        assert.ok(m.notNow[0].years > LIMIT, 'dropped with years <= limit at h=' + h + ' f=' + f + ': ' + m.notNow[0].years);
      }
    }
  }
  assert.ok(kept > 0 && dropped > 0, 'the sweep covers both outcomes');
  ok('sweep: ' + kept + ' kept (over === false at the printed price), ' + dropped + ' dropped (each in notNow, years over ' + LIMIT + ')');
}

console.log(n + ' tests passed');
