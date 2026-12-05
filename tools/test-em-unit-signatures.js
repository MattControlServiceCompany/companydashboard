// tools/test-em-unit-signatures.js: units whose raw points prove a unit type are typed (emVerifyTypeByPoints rule 8 only).
// Run: node tools/test-em-unit-signatures.js
// Loads the real app/equipment-matrix.js into a vm sandbox. SYNTHETIC fixtures only (no client data, no client names).
//   rule 8:   VAV terminal with electric reheat (air flow, "Damper Signal", Heating SCR, Air Source Mode) -> vav
// Negative cases: a zone-temp-only room stays monitoring; heat pump and unit ventilator point sets stay other.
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
const verify = sandbox.emVerifyTypeByPoints;

function pts(names) {
  const o = {};
  names.forEach((n) => (o[n] = '1'));
  return o;
}
const COMMON = ['Zone Temp', 'Zone Status', 'Schedule', 'Outside Air Dry Bulb'];
const UV = ['Supply Fan Enable', 'Supply Fan Status', 'Economizer Damper', 'Heating Valve Signal', 'Cooling Valve', 'Supply Air Temperature', 'Mixed Air Temperature'].concat(COMMON);
const HP = ['Supply Fan Enable', 'Supply Fan Amperage', 'Compressor 1', 'Reversing Valve', 'Ventilation Damper', 'Supply Air Temperature'].concat(COMMON);
const VAVSCR = ['Air Flow', 'Air Flow Set Point', 'Damper Signal', 'Heating SCR', 'Air Source Mode', 'Air Source Status'].concat(COMMON);

// ---- rule 8: VAV with electric reheat ----
let r = verify({ category: 'monitoring', equipName: 'Commons 100', pointValues: pts(VAVSCR) });
check(r.category === 'vav' && r.rule === '8', 'air flow + Damper Signal + Heating SCR + Air Source Mode is vav by rule 8 (got ' + r.category + ', ' + r.rule + ')');
r = verify({ category: 'monitoring', equipName: 'Commons 101', pointValues: pts(VAVSCR.filter((p) => p !== 'Air Flow' && p !== 'Air Flow Set Point')) });
check(r.category !== 'vav', 'Damper Signal without any air flow point is not vav (got ' + r.category + ')');
r = verify({ category: 'monitoring', equipName: 'Commons 102', pointValues: pts(VAVSCR.filter((p) => p !== 'Air Source Mode')) });
check(r.category !== 'vav', 'no Air Source Mode: not vav by rule 8 (got ' + r.category + ')');
r = verify({ category: 'monitoring', equipName: 'Commons 103', pointValues: pts(VAVSCR.concat(['Supply Fan Status'])) });
check(r.category !== 'vav', 'a unit with its own supply fan is not a VAV terminal (got ' + r.category + ')');

// ---- negative: zone-temp-only room stays monitoring (rule 16) ----
r = verify({
  category: 'other',
  equipName: 'Room 140',
  pointValues: pts(['Zone Temp', 'Zone Status', 'Zone Sensor Communications Alarm', 'Setpoint / Cooling Occupied Setpoint', 'Setpoint / Heating Occupied Setpoint']),
});
check(r.category === 'monitoring' && r.rule === '16', 'zone-temp-only room stays monitoring by rule 16 (got ' + r.category + ', ' + r.rule + ')');

// ---- negative: heat pump and unit ventilator point sets are NOT typed by points (no rules 12b / 12c) ----
r = verify({ category: 'other', equipName: 'Room 130', pointValues: pts(HP) });
check(r.category === 'other' && r.rule === 'none', 'compressor + reversing valve + supply fan + zone temp stays other (got ' + r.category + ', ' + r.rule + ')');
r = verify({ category: 'other', equipName: 'Room 119', pointValues: pts(UV) });
check(r.category === 'other' && r.rule === 'none', 'economizer damper + heating and cooling valves + supply fan + zone temp stays other (got ' + r.category + ', ' + r.rule + ')');

// ---- the stored-row path (emLoadMatrix self-heal) ----
function row(id, name, category, names) {
  return { id: 'Bldg||' + id, building: 'Bldg', equipName: name, equipType: name, category: category, points: pts(names) };
}
store['en_eqmatrix_p1'] = {
  rows: [
    row('a', 'Room 119', 'other', UV),
    row('b', 'Room 130', 'other', HP),
    row('c', 'Commons 100', 'monitoring', VAVSCR),
  ],
  buildings: [],
  importedAt: null,
};
const loaded = sandbox.emLoadMatrix('p1').rows;
check(loaded[0].category === 'other', 'stored unit-ventilator-point row stays other (got ' + loaded[0].category + ')');
check(loaded[1].category === 'other', 'stored heat-pump-point row stays other (got ' + loaded[1].category + ')');
check(loaded[2].category === 'vav', 'stored monitoring row with VAV electric reheat points loads as vav (got ' + loaded[2].category + ')');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
