// tools/test-utility-empty-record.js: a read of utility data with no project selected, or with an id that has no record, saves no empty
// record in the shared store (site code audit CODE-01: the key en_utility_null). Real functions of app/utility-data.js, synthetic data.
// Run: node tools/test-utility-empty-record.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { fnSource } = require('./bill-flags-sandbox.js');
let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -- ' + detail));
};
const FILE = 'app/utility-data.js';
const source = fs.readFileSync(path.join(__dirname, '..', FILE), 'utf8');
const written = [];
const sandbox = {
  console,
  DB: { DERIVED_METER_FIELDS: [] },
  sget: (key, fallback) => (key === 'en_projects' ? [{ id: 7, customerId: 'cust_7' }] : fallback),
  sset: (key) => written.push(key),
  _collectDuplicateCandidates: () => [],
  _refreshBldgPerfIfVisible() {},
  udScheduleBadgeRefresh() {},
};
vm.createContext(sandbox);
vm.runInContext(
  "let utilityData = {}; const _lastSavedSnapshot = {}; let udSelProjId = null; const SAVE_ALL_PROJECTS = Symbol('all');\n" +
    ['saveUtilityData', '_utilityStorageKey', '_resolveCustomerId', 'getUDProj', 'getCustomerBuildings'].map((name) => fnSource(FILE, name)).join('\n'),
  sandbox,
);
const run = (code) => vm.runInContext(code, sandbox);

check('no project: the buildings are an empty list', run('getUDProj(null).buildings.length + getUDProj(undefined).buildings.length + getCustomerBuildings(null).length') === 0, 'not empty');
check('no project: nothing is kept in memory', run('Object.keys(utilityData).length') === 0, run('Object.keys(utilityData).join()'));
run('getUDProj(7); getUDProj("unknown-id")');
run('saveUtilityData(SAVE_ALL_PROJECTS)');
check('the repair save at page load writes no empty record of a read', written.length === 0, written.join());
run('getUDProj(7).buildings.push({ id: "b1", meters: [] }); saveUtilityData(SAVE_ALL_PROJECTS)');
check('a record with a building is saved', written.join() === 'en_utility_cust_7', written.join());
run('getUDProj(7).buildings.length = 0; saveUtilityData(SAVE_ALL_PROJECTS)');
check('a saved record that lost its last building is saved again', written.length === 2, written.join());
run('saveUtilityData(null)');
check('a save with no project selected writes nothing', written.length === 2, written.join());
check('the test read the real file', source.includes('function saveUtilityData'), 'no source');
console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
process.exit(failed ? 1 : 0);
