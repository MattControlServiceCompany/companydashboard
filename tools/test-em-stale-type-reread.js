// tools/test-em-stale-type-reread.js: a row stored as 'ct' or 'monitoring' by an older name pass is typed again by its name
// when the matrix loads. Room token "CT" before a VAV tag is not a cooling tower; a real CT-1 / Cooling Tower 2 stays 'ct'.
// Run: node tools/test-em-stale-type-reread.js. Loads the real app/equipment-matrix.js into a vm sandbox. SYNTHETIC rows only.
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
const store = {};
const sandbox = {
  console,
  window: { DB: { isReady: () => true } },
  document: undefined,
  sget: (k, fb) => (k in store ? store[k] : fb),
  sset: () => Promise.resolve(),
  DB: { get() {}, set() {}, isReady: () => true },
  getUDBldgs: () => [],
  getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }),
  showToast() {},
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8'), sandbox, { filename: 'app/equipment-matrix.js' });

function row(name, category, points) {
  return { id: 'B||' + name, building: 'B', equipName: name, equipType: name, category, points: points || {} };
}
const vavPts = { 'Air Flow': '471 cfm', 'Damper Position': '38 %', 'Air Source Status': '7.0' };
const ddPts = { 'Zone Temp': '72', 'Air Source Mode': '2.0', 'Zone Damper Signal': '30' };
store.en_eqmatrix_p1 = {
  rows: [
    row('Imaging CT 118 - VAVE-120', 'ct', vavPts), // stale: room token CT
    row('Imaging CT 118 - VAV-121', 'ct', vavPts),
    row('Scan Room CT 4 - VAV-5', 'ct', vavPts),
    row('CT-1', 'ct', { 'Basin Temp': '80' }), // real cooling tower tag
    row('Cooling Tower 2', 'ct', { 'Basin Temp': '80' }),
    row('Medical Room - DD-2b', 'monitoring', ddPts), // dual duct terminal stored as monitoring
    row('Server Room Temperature Monitor', 'monitoring', { 'Zone Temp': '70' }), // real monitor stays
    row('Lobby Leak Detection', 'monitoring', {}),
  ],
  importedAt: null,
  buildings: [],
};
const cat = {};
sandbox.emLoadMatrix('p1').rows.forEach((r) => (cat[r.equipName] = r.category));
check(cat['Imaging CT 118 - VAVE-120'] === 'vav', 'stored ct "Imaging CT 118 - VAVE-120" -> vav (got ' + cat['Imaging CT 118 - VAVE-120'] + ')');
check(cat['Imaging CT 118 - VAV-121'] === 'vav', 'stored ct "Imaging CT 118 - VAV-121" -> vav (got ' + cat['Imaging CT 118 - VAV-121'] + ')');
check(cat['Scan Room CT 4 - VAV-5'] === 'vav', 'stored ct "Scan Room CT 4 - VAV-5" -> vav (got ' + cat['Scan Room CT 4 - VAV-5'] + ')');
check(cat['CT-1'] === 'ct', 'CT-1 stays ct (got ' + cat['CT-1'] + ')');
check(cat['Cooling Tower 2'] === 'ct', 'Cooling Tower 2 stays ct (got ' + cat['Cooling Tower 2'] + ')');
check(cat['Medical Room - DD-2b'] === 'ddvav', 'stored monitoring "Medical Room - DD-2b" -> ddvav (got ' + cat['Medical Room - DD-2b'] + ')');
check(cat['Server Room Temperature Monitor'] === 'monitoring', 'temperature monitor stays monitoring (got ' + cat['Server Room Temperature Monitor'] + ')');
check(cat['Lobby Leak Detection'] === 'monitoring', 'leak detection stays monitoring (got ' + cat['Lobby Leak Detection'] + ')');
// Fresh import path (name pass) for the same names.
check(sandbox.emClassifyEquipType('Imaging CT 118 - VAVE-120') === 'vav', 'name pass: CT room token + VAVE -> vav');
check(sandbox.emClassifyEquipType('CT-1') === 'ct', 'name pass: CT-1 -> ct');
check(sandbox.emClassifyEquipType('Cooling Tower 2') === 'ct', 'name pass: Cooling Tower 2 -> ct');
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
