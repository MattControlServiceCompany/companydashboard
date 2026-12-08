// tools/test-point-types-golden.js: the type of every reviewed BAS point must not change (item de0d49e5, Matt 2026-12-08).
// tools/point-types-golden-data.js holds [row type, point name, sample value, expected label] for every pair a person reviewed
// (343 judged pairs and 300 sampled pairs of the live pull). The owner is emPointPanelInfo (app/equipment-matrix.js); no second copy of the rules lives here.
// Run: node tools/test-point-types-golden.js        (exit 1 on any difference)
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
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
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8'), sandbox, { filename: 'app/equipment-matrix.js' });
const info = vm.runInContext('emPointPanelInfo', sandbox);
const golden = require('./point-types-golden-data.js');
let passed = 0;
const failures = [];
golden.forEach(([cat, name, value, label]) => {
  const got = info(name, cat, value === null ? undefined : value);
  const actual = got.isOther ? '(unmapped)' : got.label;
  if (actual === label) passed++;
  else failures.push(`${cat} "${name}" = ${value}: got "${actual}", wants "${label}"`);
});
failures.forEach((f) => console.log('FAIL ' + f));
console.log(`${passed} passed, ${failures.length} failed of ${golden.length} reviewed pairs`);
process.exit(failures.length ? 1 : 0);
