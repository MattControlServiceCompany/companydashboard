// tools/test-em-import-multifile-2026-12-07.js: one import with several WebCTRL files gives each distinct device its
// own Equipment Matrix row (backlog 55d89d34, defect F1), and the building join ignores a trailing "(ABC)" (F3).
// Run: node tools/test-em-import-multifile-2026-12-07.js
// Loads the real app/equipment-matrix.js into a vm sandbox. SYNTHETIC fixture only (generic names).
// The import pipeline below is the one emHandleImport runs: extract each file with deferFinalize, set ids for all
// files together (emFinalizeGroupKeys), build rows, flatten in file order, merge.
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

const kvStore = {};
const sandbox = {
  console,
  window: {},
  document: undefined,
  sget: (k, fb) => (Object.prototype.hasOwnProperty.call(kvStore, k) ? kvStore[k] : fb),
  sset: (k, v) => ((kvStore[k] = v), Promise.resolve()),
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
const BASE = '/Fixture District/Fixture School/';
function line(loc, cp, name, val, p) {
  return [loc, cp, name, val, 'BAV', '', '', '', '', '', p].join(',');
}
// Same pipeline as emHandleImport. files = array of arrays of lines; stored = stored rows.
function importFiles(files, stored) {
  const maps = files.map((lines) => {
    const parsed = sandbox.csvParseText([HDR].concat(lines).join(NL));
    const colMap = sandbox.emDetectColMap(parsed[0]);
    return sandbox.emExtractEquipmentGroups(parsed.slice(1), colMap, stored || [], true);
  });
  const finals = sandbox.emFinalizeGroupKeys(maps, stored || []);
  const rowsByFile = finals.map((gm) => {
    const out = [];
    gm.forEach((g, k) => out.push(sandbox.emGroupToMatrixRow(k, g)));
    return out;
  });
  return sandbox.emFlattenFileRows(rowsByFile);
}
const D1 = BASE + 'Device 100';
const D2 = BASE + 'Device 200';
const D3 = BASE + 'Device 300';
// Two files, one unit name on different devices, plus a unique name in each file.
const F1 = [
  line(D1, 'Chilled Water System', 'Supply Temp', '44', '#d1/cw/st'),
  line(D1, 'Chilled Water System', 'Pump Status', 'On', '#d1/cw/ps'),
  line(D1, 'Environmental Index', 'Weight', '3', '#d1/ei/w'),
  line(BASE + 'Roof', 'AHU-1', 'Supply Temp', '55', '#ahu1/st'),
];
const F2 = [
  line(D2, 'Chilled Water System', 'Supply Temp', '46', '#d2/cw/st'),
  line(D2, 'Chilled Water System', 'Pump Status', 'Off', '#d2/cw/ps'),
  line(D2, 'Chilled Water System', 'Valve Cmd', '50', '#d2/cw/vc'),
  line(D2, 'Environmental Index', 'Weight', '4', '#d2/ei/w'),
];
const F3 = [line(D3, 'Environmental Index', 'Weight', '5', '#d3/ei/w'), line(BASE + 'Roof', 'AHU-2', 'Supply Temp', '56', '#ahu2/st')];

// 1. Two files, same name, different devices: 2 rows each, every point kept, no ambiguous.
let rows = importFiles([F1, F2, F3]);
const cw = rows.filter((r) => r.equipName === 'Chilled Water System');
const ei = rows.filter((r) => r.equipName === 'Environmental Index');
assert(cw.length === 2, 'Chilled Water System: 2 rows (one per device), got ' + cw.length);
assert(ei.length === 3, 'Environmental Index: 3 rows (one per device), got ' + ei.length);
assert(new Set(rows.map((r) => r.id)).size === rows.length, 'all ids unique');
const cwD1 = cw.find((r) => r.bacnetLocation === D1);
const cwD2 = cw.find((r) => r.bacnetLocation === D2);
assert(cwD1 && cwD1.id === 'Fixture School||Chilled Water System', 'lowest device keeps the plain id');
assert(cwD2 && cwD2.id === 'Fixture School||Chilled Water System||@' + D2, 'other device gets ||@path id');
assert(cwD1 && cwD1.pointsRaw['Supply Temp'] === '44' && cwD2 && cwD2.pointsRaw['Supply Temp'] === '46', 'each row keeps its own values');
assert(cwD2 && Object.keys(cwD2.pointsRaw).length === 3, 'second device keeps all 3 points');
let merged = sandbox.emMergeIntoMatrix({ rows: [], buildings: [] }, JSON.parse(JSON.stringify(rows)));
assert(merged.rows.length === 7 && merged.addedCount === 7, '7 rows added, got ' + merged.rows.length + '/' + merged.addedCount);
assert(merged.ambiguousCount === 0, 'no ambiguous rows, got ' + merged.ambiguousCount);
assert(sandbox.emPointTotal(merged.rows).total === 10, 'point total 10 (4 + 4 + 2), got ' + sandbox.emPointTotal(merged.rows).total);

// 2. File order does not change the ids. Extra: unit names of one file only keep the plain id.
const rev = importFiles([F3, F2, F1]);
assert(
  JSON.stringify(rev.map((r) => r.id).sort()) === JSON.stringify(rows.map((r) => r.id).sort()),
  'file order gives the same set of ids',
);
assert(rows.some((r) => r.id === 'Fixture School||AHU-1') && rows.some((r) => r.id === 'Fixture School||AHU-2'), 'unique names keep plain ids');

// 3. Re-import of the same files into the stored matrix: 0 added, all unchanged, ids stable.
const stored = JSON.parse(JSON.stringify(merged));
delete stored.addedCount;
delete stored.updatedCount;
delete stored.unchangedCount;
delete stored.ambiguousCount;
const again = sandbox.emMergeIntoMatrix(stored, importFiles([F1, F2, F3], stored.rows));
assert(again.addedCount === 0, 'second import: 0 added, got ' + again.addedCount);
assert(again.updatedCount === 0, 'second import: 0 updated, got ' + again.updatedCount);
assert(again.unchangedCount === 7, 'second import: 7 unchanged, got ' + again.unchangedCount);
assert(again.ambiguousCount === 0, 'second import: 0 ambiguous, got ' + again.ambiguousCount);
assert(again.rows.length === 7, 'second import: still 7 rows');

// 4. Single file: ids equal the ids of the old one-file call (no deferFinalize).
function oldWay(lines) {
  const parsed = sandbox.csvParseText([HDR].concat(lines).join(NL));
  const groups = sandbox.emExtractEquipmentGroups(parsed.slice(1), sandbox.emDetectColMap(parsed[0]), []);
  return Array.from(groups.keys());
}
[F1, F2, F3, F1.concat(F2, F3)].forEach((f, i) => {
  assert(
    JSON.stringify(importFiles([f]).map((r) => r.id)) === JSON.stringify(oldWay(f)),
    'single file ' + i + ': ids equal the one-file call',
  );
});
// A stored matrix from an older multi-file import (first file won): the dropped device is now added, the kept row is unchanged.
const oldStored = { rows: JSON.parse(JSON.stringify(importFiles([F1]))), buildings: [] };
const fix = sandbox.emMergeIntoMatrix(oldStored, importFiles([F1, F2], oldStored.rows));
assert(fix.addedCount === 2 && fix.unchangedCount === 3, 'older matrix: 2 added (second file units), 3 unchanged, got +' + fix.addedCount + '/=' + fix.unchangedCount);

// 5. Same device and name in two files stays one unit (reported as ambiguous, first wins), never a split.
const dup = importFiles([F1, F1]);
const dupMerge = sandbox.emMergeIntoMatrix({ rows: [], buildings: [] }, JSON.parse(JSON.stringify(dup)));
assert(dupMerge.rows.length === 3 && dupMerge.ambiguousCount === 3, 'same file twice: 3 rows, 3 ambiguous, got ' + dupMerge.rows.length + '/' + dupMerge.ambiguousCount);

// 6. Building join ignores a trailing parenthetical abbreviation.
const n = sandbox._emNormBldgNameForJoin;
assert(n("Fixture High School (FHS)") === n('Fixture High School'), '"(ABC)" suffix ignored');
assert(n('Fixture High School (FHS)') === 'fixture high', 'normalized form: ' + n('Fixture High School (FHS)'));
assert(n('Fixture   Elementary School ') === 'fixture elementary', 'existing rule: case, space, School');
assert(n('Fixture (North) Annex') === 'fixture (north) annex', 'middle parenthesis kept');
assert(n('') === '' && n(null) === '', 'empty input');

console.log('test-em-import-multifile-2026-12-07: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
