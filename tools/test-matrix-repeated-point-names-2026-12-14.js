// tools/test-matrix-repeated-point-names-2026-12-14.js: a CSV import keeps every row as its own stored point, also when
// one unit repeats a point name on different WebCTRL paths (backlog 55d89d34). Flag, never drop, never retype a value.
// Run: node tools/test-matrix-repeated-point-names-2026-12-14.js
// Loads the real app/equipment-matrix.js into a vm sandbox. SYNTHETIC fixture only (generic names).
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = path.join(__dirname, '..');
let passed = 0,
  failed = 0;
function assert(cond, msg) {
  if (cond) passed++;
  else {
    failed++;
    console.log('  FAIL: ' + msg);
  }
}

const sandbox = {
  console: { log() {}, info() {}, warn() {}, error() {} },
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
vm.runInContext(fs.readFileSync(path.join(REPO, 'lib/csv-parser.js'), 'utf8'), sandbox, { filename: 'lib/csv-parser.js' });
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8'), sandbox, {
  filename: 'app/equipment-matrix.js',
});

const NL = String.fromCharCode(10);
const HDR = 'Location,Control Program,Name,Value,Type,COV Increment,I/O Type,Sensor/Actuator Type,Min/Max,Locked,Path';
const LOC = '/Fixture District/Fixture School/Roof';
function line(cp, name, val, type, p) {
  return [LOC, cp, name, val, type, '', '', '', '', '', p].join(',');
}
function importFile(lines, stored) {
  const parsed = sandbox.csvParseText([HDR].concat(lines).join(NL));
  const colMap = sandbox.emDetectColMap(parsed[0]);
  const maps = [sandbox.emExtractEquipmentGroups(parsed.slice(1), colMap, stored || [], true)];
  const finals = sandbox.emFinalizeGroupKeys(maps, stored || []);
  const out = [];
  finals[0].forEach((g, k) => out.push(sandbox.emGroupToMatrixRow(k, g)));
  return sandbox.emFlattenFileRows([out]);
}
function merge(stored, incoming) {
  return sandbox.emMergeIntoMatrix({ rows: stored, buildings: [] }, JSON.parse(JSON.stringify(incoming)));
}

const REPEATS = [
  line('AHU-1', 'Mode', 'Occupied', 'MSV', '#ahu1/modemsv'),
  line('AHU-1', 'Mode', '2.0', 'ANI', '#ahu1/modeani'),
  line('AHU-1', 'Mode', '3.0', 'ANI', '#ahu1/modeani2'),
  line('AHU-1', 'Supply Air Temperature', '55', 'BAI', '#ahu1/sat'),
  line('AHU-1', 'Heat Source Status', 'Running', 'MSV', '#ahu1/hsmsv'),
  line('AHU-1', 'Heat Source Status', '7.0', 'ANI', '#ahu1/hsani'),
  line('AHU-2', 'Fan Status', 'On', 'BBI', '#ahu2/fan'),
  line('AHU-2', 'Mode', 'Auto', 'MSV', '#ahu2/modemsv'),
];

// 1. Every CSV row is its own stored point; no value is lost or changed.
const rows = importFile(REPEATS);
const ahu1 = rows.find((r) => r.equipName === 'AHU-1');
const ahu2 = rows.find((r) => r.equipName === 'AHU-2');
assert(Object.keys(ahu1.pointsRaw).length === 6, 'AHU-1 stores 6 points, got ' + Object.keys(ahu1.pointsRaw).length);
assert(Object.keys(ahu2.pointsRaw).length === 2, 'AHU-2 stores 2 points');
assert(ahu1.pointsRaw['Mode'] === 'Occupied', 'first repeat keeps the plain name and its value');
assert(ahu1.pointsRaw['Mode {modeani}'] === '2.0', 'second repeat stored under its path part');
assert(ahu1.pointsRaw['Mode {modeani2}'] === '3.0', 'third repeat stored under its path part');
assert(ahu1.pointsRaw['Heat Source Status'] === 'Running' && ahu1.pointsRaw['Heat Source Status {hsani}'] === '7.0', 'second name repeated');
assert(sandbox.emPointTotal(rows).total === REPEATS.length, 'emPointTotal equals CSV rows: ' + sandbox.emPointTotal(rows).total);
assert(sandbox.emUnitPointCount(ahu1) === 6, 'emUnitPointCount = rows of the unit');

// 2. A unit with no repeated name stores exactly the CSV names (nothing added).
assert(Object.keys(ahu2.pointsRaw).sort().join('|') === 'Fan Status|Mode', 'unit without repeats: names unchanged');

// 3. No Path: the name is the point id (the point count rule), so a repeated name is the same point. Same Path twice: the same point.
const NOPATH = [line('FCU-1', 'Mode', 'A', 'MSV', ''), line('FCU-1', 'Mode', 'B', 'ANI', ''), line('FCU-1', 'Mode', 'C', 'ANI', '')];
const fcu = importFile(NOPATH)[0];
assert(Object.keys(fcu.pointsRaw).join('|') === 'Mode', 'no Path: one point per name: ' + Object.keys(fcu.pointsRaw).join('|'));
const SAMEPATH = [line('FCU-2', 'Mode', 'A', 'MSV', '#fcu2/mode'), line('FCU-2', 'Mode', 'A', 'MSV', '#fcu2/mode')];
const fcu2 = importFile(SAMEPATH)[0];
assert(Object.keys(fcu2.pointsRaw).join('|') === 'Mode' && sandbox.emRowPointCount(fcu2) === 1, 'exact repeat line (same Path): one point: ' + Object.keys(fcu2.pointsRaw).join('|'));
assert(JSON.stringify(importFile(REPEATS)) === JSON.stringify(rows), 'same file twice gives identical rows');

// 4. Re-import of the same file adds and changes nothing.
const first = merge([], rows);
const again = merge(first.rows, importFile(REPEATS, first.rows));
assert(again.addedCount === 0 && again.updatedCount === 0 && again.unchangedCount === 2, 're-import: added ' + again.addedCount + ' updated ' + again.updatedCount + ' unchanged ' + again.unchangedCount);

// 5. Recognition reads the base name: same column, label and check result as the plain name.
assert(sandbox.emPointBaseName('Mode {modeani}') === 'Mode', 'base name strips the path part');
assert(sandbox.emPointBaseName('Setpoint (Occupied)') === 'Setpoint (Occupied)', 'parentheses in a real name stay');
assert(sandbox.emPointBaseName('Mode') === 'Mode', 'plain name unchanged');
['Supply Air Temperature', 'Heat Source Status', 'Mode'].forEach((name) => {
  const stored = name + ' {sfx}';
  assert(sandbox.emMapPointToColumn(stored, null, 'ahu') === sandbox.emMapPointToColumn(name, null, 'ahu'), 'column of "' + stored + '" = column of "' + name + '"');
  const a = sandbox.emPointPanelInfo(stored, 'ahu', '55');
  const b = sandbox.emPointPanelInfo(name, 'ahu', '55');
  assert(a.label === b.label && a.col === b.col && a.notReviewed === b.notReviewed, 'panel info of "' + stored + '" = panel info of "' + name + '"');
  const issuesA = sandbox.emCheckPointLabel(stored, 'ahu', '55').map((x) => x.code).join();
  const issuesB = sandbox.emCheckPointLabel(name, 'ahu', '55').map((x) => x.code).join();
  assert(issuesA === issuesB, 'check flags of "' + stored + '" = flags of "' + name + '"');
});
const flagCodes = (chk) => chk.issues.reduce((n, i) => n + i.issues.filter((x) => x.code === 'unmapped').length, 0);
const checked = sandbox.emCheckRowsPointLabels(rows);
assert(checked.points === REPEATS.length, 'label check covers every point: ' + checked.points);
assert(checked.byCode.inconsistent === 0 && flagCodes(checked) === checked.byCode.unmapped, 'no new inconsistent flag from the suffix');

console.log('test-matrix-repeated-point-names-2026-12-14: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
