// tools/test-point-label-consistency.js (item de0d49e5, round 9b): one normalized name + one value class + one row type = one label.
// The names come from tools/point-types-golden-data.js (reviewed pairs). The owner of the label is emPointPanelInfo (app/equipment-matrix.js).
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const sandbox = { console, window: {}, document: undefined, sget: (k, fb) => fb, sset: () => Promise.resolve(), DB: { get() {}, set() {}, isReady: () => true }, getUDBldgs: () => [], getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }), showToast() {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/data/point-types-agreed.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8'), sandbox);
const info = vm.runInContext('emPointPanelInfo', sandbox);
const golden = require('./point-types-golden-data.js');
const groups = {};
golden.forEach(([row, name, value]) => {
  const valueClass = /^[-+]?[0-9]/.test(String(value)) ? 'numeric' : 'state';
  const normalized = name.toLowerCase().replace(/[^a-z]+/g, ' ').replace(/\s+/g, ' ').trim();
  const key = row + '|' + valueClass + '|' + normalized;
  (groups[key] = groups[key] || {})[info(name, row, value).baseLabel] = true;
});
let failed = 0;
let checked = 0;
Object.keys(groups).forEach((key) => {
  checked++;
  const labels = Object.keys(groups[key]);
  if (labels.length > 1) { failed++; console.log('FAIL ' + key + ' has ' + labels.length + ' labels: ' + labels.join(' || ')); }
});
console.log(`${checked - failed} passed, ${failed} failed (groups of the same normalized name, value class and row type)`);
process.exit(failed ? 1 : 0);
