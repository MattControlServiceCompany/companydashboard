// tools/test-proposal-unpriced-points-2026-12-15.js - a missing return air enthalpy sensor (raEnthalpy) is priced with the existing device of its kind.
// The domestic hot water temperature (dhwTemp) is a monitoring point with no saving (Matt 2026-12-15): not required, not priced. SYNTHETIC data only.
// Run: node tools/test-proposal-unpriced-points-2026-12-15.js   (exit 0 = all pass)
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.join(__dirname, '..');
const PE = fs.readFileSync(path.join(REPO, 'app/pricing-estimator.js'), 'utf8');
let failed = 0;
function check(cond, msg) {
  console.log((cond ? 'PASS ' : 'FAIL ') + msg);
  if (!cond) failed++;
}
let buildings = [];
const eq = (id, name, category, missing, covered) => ({
  id,
  name,
  category,
  subtype: '',
  compliance: { missingPoints: missing.map((k) => ({ categoryKey: k })), coveredPoints: covered.map((k) => ({ categoryKey: k })), naEvidence: {}, singleZone: false },
  seqReadiness: {},
});
const store = {};
const el = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} }, innerHTML: '' });
const pe = {
  console, Math, JSON, Object, Array, String, Number, parseFloat, parseInt, isNaN, isFinite, Date, Set, Map, RegExp, Error,
  document: { getElementById: () => null, createElement: el, head: el(), body: el(), addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: el() },
  sget: (k, d) => (k in store ? JSON.parse(JSON.stringify(store[k])) : d),
  sset: (k, v) => {
    store[k] = JSON.parse(JSON.stringify(v));
  },
  showToast() {},
  setTimeout,
  clearTimeout,
  localStorage: { getItem: () => null, setItem() {} },
  navigator: {},
  collectASHRAE36Data: () => ({ buildings }),
  EM_POINT_CATEGORIES: {},
  emLoadEquipConfigFlags: () => ({}),
  EM_SEQUENCE_DEFS: [],
};
pe.window = pe;
pe.globalThis = pe;
vm.createContext(pe);
vm.runInContext(fs.readFileSync(path.join(REPO, 'lib/formatting.js'), 'utf8'), pe);
vm.runInContext(PE, pe);
const run = (s) => vm.runInContext(s, pe);

// The device of each point is the device of its kind that is already in the map.
check(run('PRICE_POINT_MAP.raEnthalpy.defaultSku') === 'N1-10K-2-H200-D-BB-A' && run('PRICE_POINT_MAP.raEnthalpy.qtyRule') === 'perUnit', 'raEnthalpy: the catalog duct humidity and temperature sensor, one for each unit');
check(run('typeof PRICE_POINT_MAP.dhwTemp') === 'undefined' && run('typeof POINT_KEY_INSTALL_CLASS.dhwTemp') === 'undefined', 'dhwTemp: no price (monitoring point, no saving)');
check(run('POINT_KEY_INSTALL_CLASS.raEnthalpy') === 'ductTempRhSensor', 'install hours: the existing duct sensor class');

// One rooftop unit missing the return air enthalpy sensor and one hot water pump unit missing the domestic hot water temperature.
buildings = [
  {
    name: 'Test Hall',
    equipResults: [eq('r1', 'RTU-1', 'rtu', ['raEnthalpy'], []), eq('r2', 'RTU-2', 'rtu', ['raEnthalpy'], []), eq('d1', 'Domestic Hot Water Pump', 'dhw', ['dhwTemp'], [])],
  },
];
store.en_pricing_catalog = {
  'N1-10K-2-H200-D-BB-A': { list: 581, net: 105.161, contract: null },
  'N1-10K-2-I-2-BB-M304-A': { list: 154, net: 27.874, contract: null },
};
const qtyOf = (rows, pk) => rows.filter((r) => r._pointKey === pk).reduce((s, r) => s + r.qty, 0);
const priced = (rows, pk) => rows.filter((r) => r._pointKey === pk && r.lineTotal > 0);
const comp = pe.buildComplianceRows('p');
check(qtyOf(comp, 'raEnthalpy') === 2 && priced(comp, 'raEnthalpy').length >= 1, 'Compliance prices the 2 return air enthalpy sensors (got qty ' + qtyOf(comp, 'raEnthalpy') + ')');
// The real Matrix never lists dhwTemp as missing (required: false). This fixture does, so the row exists: it is never priced, only flagged as price needed (Matt 2026-12-15: never silently skipped).
check(priced(comp, 'dhwTemp').length === 0 && comp.filter((r) => r._pointKey === 'dhwTemp').every((r) => r.priceNeeded === true), 'Compliance never prices the domestic hot water temperature (got ' + JSON.stringify(comp.filter((r) => r._pointKey === 'dhwTemp').map((r) => [r.qty, r.lineTotal, r.priceNeeded])) + ')');
const enth = priced(comp, 'raEnthalpy')[0];
check(!!enth && enth.sku === 'N1-10K-2-H200-D-BB-A', 'the enthalpy row carries the duct humidity sensor SKU');
const full = pe.buildOptionalPointRows('p');
check(qtyOf(full, 'raEnthalpy') + qtyOf(comp, 'raEnthalpy') >= 2, 'the enthalpy sensors are in the option rows');

console.log(failed ? '\n' + failed + ' FAILED' : '\nAll passed');
process.exit(failed ? 1 : 0);
