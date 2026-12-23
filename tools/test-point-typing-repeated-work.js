// tools/test-point-typing-repeated-work.js: the point typing rules cut each name and each category list ONCE (backlog 789041bb and 1637eac4, 2026-12-22).
// The first open of a project with thousands of rows types every distinct point name. Before the fix each name re-normalized the aliases of every category
// (about 110 name normalizations and 60 digit-strip normalizations per name), cut its words again for each rule and built a regular expression for each word-list test.
// This test counts the work, not the time, so a busy PC cannot break it:
//   1. A name typed on an air handler row (category list known): at most 4 name normalizations and 2 digit-strip normalizations per name (the name itself).
//   2. 40 more distinct names build no new regular expression (the word lists are built once).
//   3. The same name typed again on other row types and with other value classes cuts no word again (the typo test of emFbWords runs once per name).
//   4. A count that must not drop: the typed results are the same as the table below (the rules did not change).
// Run: node tools/test-point-typing-repeated-work.js    SYNTHETIC point names only.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
let passed = 0;
let failed = 0;
function check(cond, msg) {
  if (cond) passed++;
  else failed++;
  console.log((cond ? 'PASS ' : 'FAIL ') + msg);
}
const sandbox = {
  console,
  window: {},
  document: undefined,
  sget: (k, fb) => fb,
  sset: () => Promise.resolve(),
  DB: { get() {}, set() {}, isReady: () => true },
  getUDBldgs: () => [],
  getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }),
  showToast() {},
};
vm.createContext(sandbox);
// Count every regular expression built with new RegExp (a literal is built once by the engine and is not counted).
vm.runInContext('var __regExpBuilds = 0; (function () { var Original = RegExp; RegExp = function (pattern, flags) { __regExpBuilds++; return new Original(pattern, flags); }; RegExp.prototype = Original.prototype; })();', sandbox);
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/data/point-types-agreed.js'), 'utf8'), sandbox, { filename: 'app/data/point-types-agreed.js' });
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8'), sandbox, { filename: 'app/equipment-matrix.js' });

const counts = { normalizeName: 0, normalizeStrip: 0, near: 0 };
function count(name, key) {
  const original = vm.runInContext(name, sandbox);
  sandbox[name] = function () {
    counts[key]++;
    return original.apply(this, arguments);
  };
}
count('emNormalizePointName', 'normalizeName');
count('emNormalizePointNameStrip', 'normalizeStrip');
count('_emFbNear', 'near');
const regExpBuilds = () => vm.runInContext('__regExpBuilds', sandbox);
const type = vm.runInContext('emNormalizePoint', sandbox);
const panel = vm.runInContext('emPointPanelInfo', sandbox);

const warmNames = ['Supply Air Temperature', 'Zone Temperature Setpoint', 'Filter Differential Pressure Alarm', 'Exhaust Fan Command'];
const batch = [];
for (let n = 1; n <= 40; n++) batch.push(['Unit Gizmo ' + n + ' Supply Temperature', 'Pump ' + n + ' Run Status', 'Damper Position Feedback ' + n, 'Aux Widget Pressure Limit ' + n][n % 4]);
const distinct = Array.from(new Set(batch));

warmNames.forEach((name) => type(name, 'ahu'));
const buildsBefore = regExpBuilds();
counts.normalizeName = 0;
counts.normalizeStrip = 0;
distinct.forEach((name) => type(name, 'ahu'));
check(counts.normalizeName <= 4 * distinct.length, '1: ' + distinct.length + ' distinct names on an air handler row: ' + counts.normalizeName + ' name normalizations (at most ' + 4 * distinct.length + ')');
check(counts.normalizeStrip <= 2 * distinct.length, '1: ' + distinct.length + ' distinct names: ' + counts.normalizeStrip + ' digit-strip normalizations (at most ' + 2 * distinct.length + ')');

const fresh = [];
for (let n = 1; n <= 40; n++) fresh.push('Spare Sensor Voltage Alarm Temperature Humidity ' + n + ['', ' Status', ' Command', ' Setpoint'][n % 4]);
const buildsBeforeSecond = regExpBuilds();
fresh.forEach((name) => type(name, 'vav'));
check(regExpBuilds() === buildsBeforeSecond, '2: ' + fresh.length + ' more distinct names build ' + (regExpBuilds() - buildsBeforeSecond) + ' new regular expressions (must be 0)');

const sameName = 'Condenser Temperature Compressor Humidity Request Status';
type(sameName, 'ahu');
const nearBefore = counts.near;
['vav', 'chwp', 'hwp', 'ef', 'plumbing'].forEach((rowType) => {
  ['', '72.5', 'Normal'].forEach((value) => {
    type(sameName, rowType, value === '' ? undefined : value);
    panel(sameName, rowType, value === '' ? undefined : value);
  });
});
check(counts.near === nearBefore, '3: the same name on 5 more row types and 3 value classes cuts no word again (' + (counts.near - nearBefore) + ' typo tests, must be 0)');

// 4. The rules did not change: known synthetic names keep their type.
const expected = [
  ['Supply Air Temperature', 'ahu', 'sat'],
  ['Zone Temperature', 'vav', 'zoneTemp'],
];
expected.forEach(([name, rowType, categoryKey]) => {
  const result = type(name, rowType);
  check(result && result.categoryKey === categoryKey, '4: ' + rowType + ' "' + name + '" is ' + categoryKey + ' (got ' + (result && result.categoryKey) + ')');
});

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
