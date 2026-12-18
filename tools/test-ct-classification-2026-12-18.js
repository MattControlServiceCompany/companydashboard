// tools/test-ct-classification-2026-12-18.js: cooling tower classification (emClassifyEquipType, emVerifyTypeByPoints).
// Run: node tools/test-ct-classification-2026-12-18.js
// A "cooling tower" name that says meter is a meter; a terminal unit in a "CT" room is a terminal; a real tower stays 'ct'.
// SYNTHETIC names only (no client data, no client names).
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = path.join(__dirname, '..');
let passed = 0,
  failed = 0;
function check(cond, msg) {
  if (cond) {
    passed++;
    console.log('PASS ' + msg);
  } else {
    failed++;
    console.log('FAIL ' + msg);
  }
}

const sandbox = {
  console,
  window: { DB: { isReady: () => true } },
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
const cls = sandbox.emClassifyEquipType;
const verify = sandbox.emVerifyTypeByPoints;

function pts(names) {
  const o = {};
  names.forEach((n) => (o[n] = '1'));
  return o;
}

// ---- 1. a meter named for a tower is a meter ----
check(cls('Cooling Tower Make-up Water Meter - Bldg A') === 'meter', 'Cooling Tower Make-up Water Meter is meter (got ' + cls('Cooling Tower Make-up Water Meter - Bldg A') + ')');
check(cls('Cooling Tower MakeUp Meter - Bldg B') === 'meter', 'Cooling Tower MakeUp Meter is meter (got ' + cls('Cooling Tower MakeUp Meter - Bldg B') + ')');
const METER_PTS = ['Usage Today', 'Usage Yesterday', 'Peak Demand', 'Meter Input', 'Total Usage'];
let r = verify({ category: cls('Cooling Tower Make-up Water Meter - Bldg A'), equipName: 'Cooling Tower Make-up Water Meter - Bldg A', pointValues: pts(METER_PTS) });
check(r.category === 'meter' && r.subtype === 'water', 'meter points keep meter, subtype water (got ' + r.category + ', ' + r.subtype + ')');

const RM = verify({ category: 'meter', equipName: 'Cooling Tower MakeUp Meter - Bldg B', pointValues: pts(METER_PTS.concat(['Heat Content'])) });
check(RM.subtype === 'water', 'tower make-up meter subtype is water by name, not gas by points (got ' + RM.subtype + ')');

// ---- 2. a terminal unit in a CT room is not a tower ----
check(cls('Imaging CT 118 - VAV-120') === 'vav', 'Imaging CT 118 - VAV-120 is vav (got ' + cls('Imaging CT 118 - VAV-120') + ')');
check(cls('Imaging / CT 118 - VAVE-120') === 'vav', 'Imaging / CT 118 - VAVE-120 is vav (got ' + cls('Imaging / CT 118 - VAVE-120') + ')');
check(cls('Imaging CT 118 - FPB-4') === 'fpb', 'Imaging CT 118 - FPB-4 is fpb (got ' + cls('Imaging CT 118 - FPB-4') + ')');
check(cls('Imaging CT 118 Terminal Box') !== 'ct', 'Imaging CT 118 Terminal Box is not ct (got ' + cls('Imaging CT 118 Terminal Box') + ')');

// ---- 3. a real tower stays ct ----
check(cls('Cooling Towers - Bldg A') === 'ct', 'Cooling Towers - Bldg A is ct');
check(cls('Cooling Tower 2') === 'ct', 'Cooling Tower 2 is ct');
check(cls('CT-1') === 'ct', 'CT-1 is ct');
check(cls('CT 2') === 'ct', 'CT 2 is ct');
r = verify({
  category: cls('Cooling Towers - Bldg A'),
  equipName: 'Cooling Towers - Bldg A',
  pointValues: pts(['CT-1 Fan VFD Status', 'CT-1 Fan VFD Speed', 'CT-1 Fan Enable', 'CT-2 Fan VFD Status', 'Condenser Water Supply Temperature']),
});
check(r.category === 'ct', 'tower with CT-1 Fan VFD points stays ct (got ' + r.category + ')');

// ---- 4. neighbours do not move ----
check(cls('Chilled Water Makeup Water Meter') === 'chwp', 'Chilled Water Makeup Water Meter stays chwp (unchanged)');
check(cls('Domestic Water Meter') === 'plumbing', 'Domestic Water Meter stays plumbing');
check(cls('Boiler Gas Meter - Bldg A') === 'hwp', 'Boiler Gas Meter stays hwp');
check(cls('Chilled Water System BTU Meter') === 'chwp', 'Chilled Water System BTU Meter stays chwp');
check(cls('Electric Meter - Bldg A') === 'meter', 'Electric Meter stays meter (unchanged)');
check(cls('CT Room Exhaust Fan') === 'ef', 'CT Room Exhaust Fan stays ef');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
