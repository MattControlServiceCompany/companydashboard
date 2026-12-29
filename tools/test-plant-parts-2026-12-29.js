// tools/test-plant-parts-2026-12-29.js: a part of a plant is never scored as a plant (backlog b1ef7486). SYNTHETIC rows only.
// Run: node tools/test-plant-parts-2026-12-29.js
// Loads the real app/equipment-matrix.js and app/report-engine.js into a vm sandbox and calls a36AuditableRows.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.join(__dirname, '..');
let passed = 0, failed = 0;
function check(cond, msg) { if (cond) { passed++; console.log('PASS ' + msg); } else { failed++; console.log('FAIL ' + msg); } }
const noop = () => {};
const sandbox = {
  console: { log() {}, warn() {}, info() {}, error() {} }, window: {}, sget: (k, fb) => fb, sset: () => Promise.resolve(),
  DB: { get() {}, set() {}, isReady: () => true }, getUDBldgs: () => [], getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }), showToast: noop,
  document: { addEventListener: noop, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, setAttribute: noop, appendChild: noop, classList: { add: noop, remove: noop } }), body: { appendChild: noop }, head: { appendChild: noop }, readyState: 'complete' },
  localStorage: { getItem: () => null, setItem: noop }, setTimeout, clearTimeout, Intl, navigator: {}, addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addListener: noop }),
};
sandbox.window = sandbox;
vm.createContext(sandbox);
['lib/date-helpers.js', 'app/data/point-types-agreed.js', 'app/equipment-matrix.js', 'app/report-engine.js'].forEach((file) => {
  vm.runInContext(fs.readFileSync(path.join(REPO, file), 'utf8'), sandbox, { filename: file });
});
function row(building, name, category, names) {
  const raw = {};
  names.forEach((n) => (raw[n] = '1'));
  return { id: building + '||' + name, building, equipName: name, category, points: Object.assign({}, raw), pointsRaw: raw, srcRows: undefined };
}
const plantNames = ['Boiler 1 Status', 'Hot Water Pump 1 Status', 'Hot Water Supply Temperature'];
const ids = (rows) => rows.map((r) => r.equipName).sort().join(' | ');
const fold = (rows) => sandbox.a36AuditableRows(rows);

// 1: one plant and three parts (valve, differential pressure sensors): one plant row, the parts are in it, never scored on their own
let out = fold([
  row('B1', 'Hot Water System - Alpha', 'hwp', plantNames),
  row('B1', 'Hot Water Loop Bypass Valve', 'hwp', ['Loop Bypass Valve Signal']),
  row('B1', 'Hot Water System Differential Pressure', 'hwp', ['Hot Water Differential Pressure']),
  row('B1', 'Hot Water System Differential Pressure A', 'hwp', ['Hot Water Differential Pressure']),
]);
check(out.length === 1 && out[0].equipName === 'Hot Water System - Alpha', '1: one plant and three parts give one plant row (' + ids(out) + ')');
check(out[0] && out[0].pointsRaw['Loop Bypass Valve Signal'] !== undefined && out[0].pointsRaw['Hot Water Differential Pressure'] !== undefined, '1: the points of the parts are in the plant');

// 2: a chilled water plant without a manager row: the one row that is no part is the plant
out = fold([
  row('B2', 'CHWS - Beta', 'chwp', ['Chiller Status', 'Chilled Water Pump 1 Status', 'Chilled Water Supply Temperature']),
  row('B2', 'Chilled-Water Remote Bypass Valve', 'chwp', ['Chilled-Water Bypass Valve']),
  row('B2', 'Chilled-Water Remote DP', 'chwp', ['Chilled Water Differential Pressure']),
]);
check(out.length === 1 && out[0].equipName === 'CHWS - Beta', '2: a plant with a remote valve and a remote DP is one plant row (' + ids(out) + ')');

// 3: two real plants stay two; a boiler named after plant A folds into plant A
out = fold([
  row('B3', 'Hot Water Plant A - Site', 'hwp', plantNames),
  row('B3', 'Hot Water Plant B - Site', 'hwp', plantNames),
  row('B3', 'Hot Water Plant A Boiler 1', 'hwp', ['Boiler 1 Enable']),
]);
check(out.length === 2 && ids(out) === 'Hot Water Plant A - Site | Hot Water Plant B - Site', '3: two plants stay two and the boiler of plant A is not a third (' + ids(out) + ')');
const plantA = out.filter((r) => r.equipName === 'Hot Water Plant A - Site')[0];
check(plantA && plantA.pointsRaw['Boiler 1 Enable'] !== undefined, '3: the boiler row folds into plant A');
check(out.filter((r) => r.equipName === 'Hot Water Plant B - Site')[0].pointsRaw['Boiler 1 Enable'] === undefined, '3: plant B does not get the boiler of plant A');

// 4: near miss: a building with only parts has no plant to fold into: the earlier rule applies and no point is lost; a plant row alone is untouched
out = fold([row('B4', 'Hot Water Loop Bypass Valve', 'hwp', ['Loop Bypass Valve Signal']), row('B4', 'Hot Water System Differential Pressure', 'hwp', ['Hot Water Differential Pressure'])]);
check(out.reduce((count, r) => count + Object.keys(r.pointsRaw).length, 0) === 2, '4: a building with only parts keeps every point (' + ids(out) + ')');
out = fold([row('B5', 'Boiler Plant', 'hwp', plantNames)]);
check(out.length === 1 && out[0].equipName === 'Boiler Plant', '4: a single plant row is untouched');

// 5: the plant manager (tier 1) still decides when it exists
out = fold([row('B6', 'Plant Manager - Gamma', 'hwp', plantNames), row('B6', 'Hot Water Pump 2', 'hwp', ['Hot Water Pump 2 Status'])]);
check(out.length === 1 && out[0].equipName === 'Plant Manager - Gamma', '5: the plant manager row is still the plant (' + ids(out) + ')');

// 6: the points of a boiler gateway (integration row) belong to the one plant of the building; the relay stubs of a floor do not
out = fold([
  row('B7', 'HWS - Delta', 'hwp', ['Boiler System Enable', 'Hot Water Supply Temperature']),
  row('B7', 'Boiler Gateway Integration', 'hwp', ['Boiler 1 Run Status']),
]);
check(out.length === 1 && out[0].pointsRaw['Boiler 1 Run Status'] !== undefined, '6: the points of the boiler gateway are points of the plant (' + ids(out) + ')');
check(out.length === 1 && (out[0].srcRows || [out[0]]).length === 1, '6: the gateway is not counted as another source row of the plant');
const relay = row('B8', 'Basement - Hot Water Plant', 'hwp', ['Hot Water Request']);
relay.bacnetLocation = '/Site/Integration/Data Transfer - Requesting';
out = fold([row('B8', 'HWS - Epsilon', 'hwp', ['Boiler System Enable']), relay]);
check(out.length === 1 && out[0].pointsRaw['Hot Water Request'] === undefined, '6: a relay stub adds no point to the plant');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
