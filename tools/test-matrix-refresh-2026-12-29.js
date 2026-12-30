// tools/test-matrix-refresh-2026-12-29.js - the refresh of the Equipment Matrix from a WebCTRL backup (app/matrix-refresh.js, app/bas-backup.js, backlog b1ef7486). Node only.
// SYNTHETIC data only ("Test Building 1", "Room 101 - VAV-1", invented references): units as units.jsonl holds them, rows as the matrix holds them, programs as program-points.jsonl holds them.
// The real functions of app/equipment-matrix.js (the point list import) make the new rows, so the type of a new row comes from the type functions of the matrix.
//   A join by the reference name   B rename (record, log, project number, one letter)   C unit with no row: new row, dash points, type   D split   E deleted in WebCTRL and back
//   F points: added, marked, open, same name   G second import   H older backup   I two users   J buildings with no match   K no user data lost   L the pack tool (python)
//   P a backup building that is not in the project (backlog af61fbbb): new building, second import, near name, do not add, unit with no row, the one creator of project buildings
// NOOP=1 replaces the refresh by a refresh that changes nothing (the code before this change): every check of A to F, I and K that needs a change must fail.
// Run: node tools/test-matrix-refresh-2026-12-29.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const BasBackup = require('../app/bas-backup.js');
// MATRIX_REFRESH_PATH: another copy of the module (the proof that a test fails on the code before a change).
const MatrixRefreshReal = require(process.env.MATRIX_REFRESH_PATH || '../app/matrix-refresh.js');

const NOOP = process.env.NOOP === '1';
const MatrixRefresh = NOOP
  ? Object.assign({}, MatrixRefreshReal, { compute: () => ({ patches: {}, newRows: [], deletedIds: [], revivedIds: [], byBuilding: {}, lists: { renamed: [], split: [], added: [], deleted: [], notInBackup: [], several: [], open: [], gone: [], pointsAdded: [], skipped: [], unmappedUnits: [], unmappedMatrixBuildings: [], programMissing: [] } }) })
  : MatrixRefreshReal;

let pass = 0;
let fail = 0;
function check(ok, msg) {
  if (ok) pass++;
  else fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + msg);
}
// A block that throws is one failed check (with the change removed, a block can stop at its first use of a result).
function section(label, body) {
  try {
    body();
  } catch (error) {
    check(false, label + ' stopped: ' + error.message);
  }
}
function eq(actual, expected, msg) {
  check(JSON.stringify(actual) === JSON.stringify(expected), msg + ' -> ' + JSON.stringify(actual));
}

// ---- the real point list import of the matrix, in a sandbox
const REPO = path.join(__dirname, '..');
const sandbox = { console: { log() {}, info() {}, warn() {}, error() {} }, window: {}, document: undefined, sget: (k, fb) => fb, sset: () => Promise.resolve(), DB: { get() {}, set() {}, isReady: () => true }, getUDBldgs: () => [], getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }), showToast() {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(REPO, 'lib/csv-parser.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8'), sandbox, { filename: 'app/equipment-matrix.js' });
const matrixFunctions = { detectColMap: sandbox.emDetectColMap, extractGroups: sandbox.emExtractEquipmentGroups, groupToRow: sandbox.emGroupToMatrixRow };

const SERVER = 'test_server_one';
const DAY = '2026-12-28';
const MATRIX_DAY = '2026-06-10T13:40:54.443Z';
const SITE = 'Test Site';
const B1 = 'TST Test Building 1'; // the building in the backup
const M1 = 'Test Building 1'; // the building in the matrix

const unit = (name, ref, extra) => Object.assign({ id: 1, ref, name, area: 'First Floor', tag: name.split(' - ')[1] || name, path: [SITE, B1, 'First Floor'], program: 'prog_vav', site: SITE, building: B1, device: 'link1', notes: '', controller: '#ctl_1', airHandlers: [], airHandlerAgree: false, occupancySources: [], ownCount: 5 }, extra || {});
const block = (ref, kind, name) => [ref, kind, name, name, '', ''];
const PROG_VAV = { program: 'prog_vav', modified: '2020-01-01', points: [block('zt', 'm$baix1', 'Zone Temperature'), block('dp', 'm$baox1', 'Damper Position'), block('fl', 'm$baix1', 'Airflow'), block('asnet', 'm$gaix1', 'Air Source Status'), block('asmsv', 'm$bmsvsx1', 'Air Source Status')], others: [block('hdflow', 'm$baf', 'Flow Control')] };
const row = (name, extra) => Object.assign({ id: M1 + '||' + name, building: M1, equipName: name, equipType: name, category: 'vav', subtype: '', bacnetLocation: '/Test Site/TST Test Building 1/First Floor', notes: '', serial: '', checks: {}, points: {}, pointsRaw: { 'Zone Temperature': '71.5', 'Damper Position': '40' }, schema: 2, location: '' }, extra || {});
const depsFor = (map) => ({
  matchByName: (units, rows) => BasBackup.plan({ units, rows, buildingMap: map, airStore: null, fromText: '' }),
  buildRow: (u, names, building, id) => MatrixRefresh.buildRowThroughImport(matrixFunctions, u, names, building, id),
  repeatedName: sandbox.emRepeatedPointStoredName,
});
const MAP = { [B1]: M1 };
function run(input, map) {
  const full = Object.assign({ server: SERVER, backupDate: DAY, matrixImportedAt: MATRIX_DAY, rows: [], deletedRows: [], units: [], buildingMap: MAP, priorRefs: {}, knownRowIds: {}, programs: { prog_vav: PROG_VAV }, changes: [] }, input);
  return MatrixRefresh.compute(full, depsFor(map || full.buildingMap));
}
const apply = (rows, deletedRows, result) => MatrixRefresh.previewRows(rows, deletedRows, result);

// ---- A. join by the reference name, a row id never changes
section('A', () => {
  const rows = [row('Room 101 - VAV-1', { unitRef: '#vav_1', serverName: SERVER })];
  const result = run({ rows, units: [unit('Room 101 - VAV-1 North', '#vav_1')] });
  const after = apply(rows, [], result).rows;
  eq(after.map((r) => r.id), ['Test Building 1||Room 101 - VAV-1'], 'A1 the row id is the same after a rename (the unit has another name, the same reference)');
  eq(after[0].equipName, 'Room 101 - VAV-1 North', 'A2 the row gets the present name');
  eq(after[0].formerNames, ['Room 101 - VAV-1'], 'A3 the earlier name stays in formerNames');
  eq(after[0].equipType, 'Room 101 - VAV-1 North', 'A4 the type text that held the name follows it');
});

// ---- B. renames without a reference in the row
section('B', () => {
  const rowsRecord = [row('Room 102 - VAV-2')];
  const byRecord = run({ rows: rowsRecord, units: [unit('Room 102 - VAV-2 East', '#vav_2')], priorRefs: { [rowsRecord[0].id]: '#vav_2' } });
  eq(apply(rowsRecord, [], byRecord).rows[0].equipName, 'Room 102 - VAV-2 East', 'B1 the reference of the earlier import joins the row (rename)');
  eq(apply(rowsRecord, [], byRecord).rows[0].unitRef, '#vav_2', 'B2 the row gets unitRef');

  const rowsLog = [row('Room 103 - VAV-3')];
  const byLog = run({ rows: rowsLog, units: [unit('Room 103 - VAV-3 West', '#vav_3_new')], changes: [{ kind: 'name', ref: '#vav_3_old', date: '2026-08-01', from: 'Room 103 - VAV-3', to: 'Room 103 Mid - VAV-3' }, { kind: 'name', ref: '#vav_3_new', date: '2026-09-01', from: 'Room 103 Mid - VAV-3', to: 'Room 103 - VAV-3 West' }] });
  const afterLog = apply(rowsLog, [], byLog).rows;
  eq([afterLog.length, afterLog[0].equipName, afterLog[0].unitRef], [1, 'Room 103 - VAV-3 West', '#vav_3_new'], 'B3 the log lines of the names join the old row to the unit (the reference name changed too)');

  const rowsNumber = [row('P12345 - Room 104 - VAV-4')];
  const byNumber = run({ rows: rowsNumber, units: [unit('Room 104 - VAV-4', '#vav_4')] });
  eq(apply(rowsNumber, [], byNumber).rows[0].equipName, 'Room 104 - VAV-4', 'B4 the same name without the project number joins the row');

  const rowsSpelling = [row('Hot Water System - Testville')];
  const bySpelling = run({ rows: rowsSpelling, units: [unit('Hot Water System - Testvilel', '#hws')] });
  const afterSpelling = apply(rowsSpelling, [], bySpelling).rows;
  eq([afterSpelling.length, afterSpelling[0].equipName, afterSpelling[0].webctrlName, afterSpelling[0].unitRef], [1, 'Hot Water System - Testville', 'Hot Water System - Testvilel', '#hws'], 'B5 one letter wrong joins the row; the row KEEPS its name; the WebCTRL spelling is stored in webctrlName');
  eq([bySpelling.lists.spelled.length, bySpelling.lists.renamed.length], [1, 0], 'B6 the join is in the list "joined by spelling", not in the renamed list');
  const spellingAgain = run({ rows: afterSpelling, units: [unit('Hot Water System - Testvilel', '#hws')] });
  eq([Object.keys(spellingAgain.patches).length, spellingAgain.lists.renamed.length], [0, 0], 'B6b a second import changes nothing (the row is not renamed to the WebCTRL spelling)');
  const laterRename = run({ rows: afterSpelling, units: [unit('Hot Water System - Boiler', '#hws')] });
  eq(apply(afterSpelling, [], laterRename).rows[0].equipName, 'Hot Water System - Boiler', 'B6c a real rename in WebCTRL later still renames the row');

  const rowsTwo = [row('Alpha Unit Library'), row('Alpha Unit Garage')];
  const byTwo = run({ rows: rowsTwo, units: [unit('Alpha Unit Librery', '#a1')] });
  eq([byTwo.lists.spelled.length, byTwo.newRows.length], [1, 0], 'B7 one near row: one join by spelling, nothing else');

  // A digit is never a typing error: VAV-12 and VAV-13 are two units (substitution, insertion, missing digit).
  [['Room 1 - VAV-12', 'Room 1 - VAV-13'], ['Room 1 - VAV-1', 'Room 1 - VAV-12'], ['Room 1 - VAV-12', 'Room 1 - VAV-1'], ['Room 1 - VAV-12', 'Room 1 - VAV-21'], ['Pump Room AHU-A', 'Pump Room AHU-B'], ['Hall AC', 'Hall ACE']].forEach(([stored, shown], index) => {
    const rowsDigit = [row(stored)];
    const byDigit = run({ rows: rowsDigit, units: [unit(shown, '#d' + index)] });
    eq([byDigit.lists.spelled.length, byDigit.lists.renamed.length, byDigit.newRows.length], [0, 0, 1], 'B8 ' + stored + ' / ' + shown + ' are two units: no join, the unit gets a new row');
  });
});

// ---- C. a unit with no row: a new row with all the points of its program, a dash, a type from the matrix functions
section('C', () => {
  const rows = [row('Room 101 - VAV-1', { unitRef: '#vav_1', serverName: SERVER })];
  const result = run({ rows, units: [unit('Room 101 - VAV-1', '#vav_1'), unit('Room 105 - VAV-5', '#vav_5')] });
  eq(result.newRows.length, 1, 'C1 one new row');
  const made = result.newRows[0];
  eq([made.id, made.building, made.unitRef, made.serverName], ['Test Building 1||Room 105 - VAV-5', M1, '#vav_5', SERVER], 'C2 id, building (the matrix name), unitRef and server');
  eq(Object.keys(made.pointsRaw).sort(), ['Air Source Status', 'Airflow', 'Damper Position', 'Zone Temperature'], 'C3 all the points of the program: a network input and a status block of one name are one point');
  check(Object.keys(made.pointsRaw).every((n) => made.pointsRaw[n] === '') && Object.keys(made.pointsAdded).length === 4, 'C4 no value (a dash on the page), never 0');
  eq(made.pointRefs['Air Source Status'], ['asnet', 'asmsv'], 'C5 both references of the one point are kept');
  eq(made.category, 'vav', 'C6 the type comes from the type functions of the matrix (name and points)');
  check(made.bacnetLocation === '/Test Site/TST Test Building 1/First Floor', 'C7 the WebCTRL path of the unit (to the area, as the other rows hold it)');
  eq(result.lists.added.map((x) => x.name), ['Room 105 - VAV-5'], 'C8 the review lists it');
});

section('C2 one word at the end of a name', () => {
  const programs = { prog_vav: { program: 'prog_vav', modified: '2026-08-01', points: [['setpoint', 'm$bsptcs', 'Setpoint', 'Setpoint', '', ''], ['flow', 'm$baf', 'Flow Control', 'Flow Control', '', '']], others: [] } };
  const values = { 'OA Enable Setpoint': '45.0', 'Hot Deck Flow Control': '10' };
  const rows = [row('Room 101 - UH-1', { unitRef: '#uh_1', serverName: SERVER, pointsRaw: values, points: values })];
  const after = apply(rows, [], run({ rows, programs, units: [unit('Room 101 - UH-1', '#uh_1')], changes: [{ kind: 'definition', ref: '#uh_1', date: '2026-08-15', from: 'prog_old', to: 'prog_vav' }] })).rows[0];
  check('Setpoint' in after.pointsRaw && !('OA Enable Setpoint' in after.pointsRaw), 'C9 "OA Enable Setpoint" of the old program is not the "Setpoint" of the new one');
  check('Hot Deck Flow Control' in after.pointsRaw, 'C10 a name that ends with a block name of two words is still that block');
});

// ---- D. one row for several units: the first keeps the row and its id, each other unit gets a row
section('D', () => {
  const rows = [row('Differential Pressure', { notes: 'kept note' })];
  const u1 = unit('Differential Pressure', '#dp_a', { path: [SITE, B1, 'Floor A'] });
  const u2 = unit('Differential Pressure', '#dp_b', { path: [SITE, B1, 'Floor B'] });
  const u3 = unit('Differential Pressure', '#dp_c', { path: [SITE, B1, 'Floor C'] });
  const result = run({ rows, units: [u3, u1, u2] });
  const after = apply(rows, [], result).rows;
  eq(after.length, 3, 'D1 three rows for three units');
  eq(after[0].id, 'Test Building 1||Differential Pressure', 'D2 the first row keeps its id');
  eq([after[0].unitRef, after[0].notes], ['#dp_a', 'kept note'], 'D3 the first unit (by place) keeps the row, its notes and its history');
  check(after.length === 3 && after.slice(1).every((r) => /^Test Building 1\|\|Differential Pressure\|\|@#dp_[bc]$/.test(r.id)), 'D4 the new ids are "<id>||@<reference>"');
  eq(result.lists.split.length, 2, 'D5 the review lists the split');
  eq(new Set(after.map((r) => r.unitRef)).size, 3, 'D6 each unit has exactly one row');
});

// ---- E. deleted in WebCTRL, and back
section('E', () => {
  const rows = [row('Room 106 - VAV-6'), row('Room 107 - VAV-7')];
  const log = [{ kind: 'deleted', text: 'First Floor / Room 106 - VAV-6', date: '2026-10-26' }];
  const result = run({ rows, units: [unit('Room 107 - VAV-7', '#vav_7')], changes: log });
  const after = apply(rows, [], result);
  eq(after.rows.map((r) => r.equipName), ['Room 107 - VAV-7'], 'E1 the deleted unit is not in the rows (not counted as equipment)');
  eq(after.deletedRows.map((r) => r.id), ['Test Building 1||Room 106 - VAV-6'], 'E2 the row is kept in deletedRows with its id');
  eq([after.deletedRows[0].webctrlDeleted.date, after.deletedRows[0].webctrlDeleted.seenInBackup], ['2026-10-26', DAY], 'E3 the mark has the date and the backup that showed it');
  const noProof = run({ rows, units: [unit('Room 107 - VAV-7', '#vav_7')] });
  eq([noProof.deletedIds.length, noProof.lists.notInBackup.length], [0, 1], 'E4 a row that is only missing (no log line) is not marked deleted: it stays and is listed');
  const back = run({ rows: after.rows, deletedRows: after.deletedRows, units: [unit('Room 106 - VAV-6', '#vav_6'), unit('Room 107 - VAV-7', '#vav_7')], changes: log });
  const again = apply(after.rows, after.deletedRows, back);
  check(again.rows.some((r) => r.id === 'Test Building 1||Room 106 - VAV-6' && !r.webctrlDeleted) && again.deletedRows.length === 0, 'E5 a unit that is in a later backup takes its row back (the mark is cleared)');
});

// ---- E3. a deletion line proves a deletion only for the one row it names (area or reference, date, server, one row)
section('E3', () => {
  const AREA1 = '/Test Site/TST Test Building 1/First Floor';
  const AREA2 = '/Test Site/TST Test Building 1/Second Floor';
  const keep = unit('Room 150 - VAV-50', '#vav_50');
  const mapTwo = { [B1]: M1, 'TST Test Building 2': 'Test Building 2' };
  const keepOther = unit('Room 151 - VAV-51', '#vav_51', { building: 'TST Test Building 2', path: [SITE, 'TST Test Building 2', 'First Floor'] });
  const line = (text, date) => ({ kind: 'deleted', text, date: date || '2026-10-26' });
  const deletedNames = (result) => result.lists.deleted.map((x) => x.row);

  // same name in two areas: the area text of the line picks the one row
  const inFirst = row('Room 140 - VAV-40', { bacnetLocation: AREA1 });
  const inSecond = row('Room 140 - VAV-40', { bacnetLocation: AREA2, id: M1 + '||Room 140 - VAV-40||@b' });
  const byArea = run({ rows: [inFirst, inSecond, row('Room 150 - VAV-50')], units: [keep], changes: [line('First Floor / Room 140 - VAV-40')] });
  eq(deletedNames(byArea), [inFirst.id], 'E3a same name in two areas: only the row of the area in the line is moved to deleted');

  // same name in two buildings, same area text: two rows match the line, so no row is moved
  const inB1 = row('Room 141 - VAV-41', { bacnetLocation: AREA1 });
  const inB2 = row('Room 141 - VAV-41', { bacnetLocation: '/Test Site/TST Test Building 2/First Floor', building: 'Test Building 2', id: 'Test Building 2||Room 141 - VAV-41' });
  const byBuilding = run({ rows: [inB1, inB2], units: [keep, keepOther], changes: [line('First Floor / Room 141 - VAV-41')], buildingMap: mapTwo });
  eq([byBuilding.lists.deleted.length, byBuilding.lists.notInBackup.length], [0, 2], 'E3b same name in two buildings: two rows match one line, no row is moved; both are listed "not in the backup"');

  // a row with no stored area: proof only when its name occurs once everywhere
  const bare = row('Room 145 - VAV-45', { bacnetLocation: '' });
  const once = run({ rows: [bare, row('Room 150 - VAV-50')], units: [keep], changes: [line('First Floor / Room 145 - VAV-45')] });
  eq(deletedNames(once), [bare.id], 'E3j a row with no area and a name that occurs once: moved to deleted');
  const bareTwin = row('Room 145 - VAV-45', { bacnetLocation: '', building: 'Test Building 2', id: 'Test Building 2||Room 145 - VAV-45' });
  const twice = run({ rows: [bare, bareTwin], units: [keep, keepOther], changes: [line('First Floor / Room 145 - VAV-45')], buildingMap: mapTwo });
  eq(twice.lists.deleted.length, 0, 'E3k two rows of that name with no area: no row is moved');
  const twoLines = run({ rows: [bare, row('Room 150 - VAV-50')], units: [keep], changes: [line('First Floor / Room 145 - VAV-45'), line('Roof / Room 145 - VAV-45')] });
  eq(twoLines.lists.deleted.length, 0, 'E3l two deletion lines of that name in two areas: no row is moved');

  // the log line of a date before the matrix import is no proof
  const old = run({ rows: [row('Room 142 - VAV-42', { bacnetLocation: AREA1 })], units: [keep], changes: [line('First Floor / Room 142 - VAV-42', '2026-05-01')] });
  eq([old.lists.deleted.length, old.lists.notInBackup.length], [0, 1], 'E3c a deletion dated before the matrix import is no proof: the row stays, listed');
  const afterRefresh = run({ rows: [row('Room 142 - VAV-42', { bacnetLocation: AREA1, refresh: { server: SERVER, backupDate: '2026-12-10' } })], units: [keep], changes: [line('First Floor / Room 142 - VAV-42', '2026-12-05')], backupDate: '2026-12-28' });
  eq(afterRefresh.lists.deleted.length, 0, 'E3d a deletion dated before the last refresh of the row is no proof');

  // a row of another server, or a row that follows a newer backup
  const otherServer = run({ rows: [row('Room 144 - VAV-44', { bacnetLocation: AREA1, serverName: 'other_server' })], units: [keep], changes: [line('First Floor / Room 144 - VAV-44')] });
  eq(otherServer.lists.deleted.length, 0, 'E3f a row that follows another server is not moved');
  const newerRow = run({ rows: [row('Room 145 - VAV-45', { bacnetLocation: AREA1, refresh: { server: SERVER, backupDate: '2027-01-05' } })], units: [keep], changes: [line('First Floor / Room 145 - VAV-45', '2026-12-20')] });
  eq(newerRow.lists.deleted.length, 0, 'E3g a row that follows a newer backup is not moved');

  // revive: a mark from a newer backup is not undone by an older backup
  const marked = row('Room 146 - VAV-46', { webctrlDeleted: { date: '2026-12-20', seenInBackup: '2027-01-05', server: SERVER, text: 'x' } });
  const noRevive = run({ rows: [row('Room 150 - VAV-50')], deletedRows: [marked], units: [unit('Room 146 - VAV-46', '#vav_46'), keep] });
  eq([noRevive.revivedIds.length, noRevive.lists.skipped.length], [0, 1], 'E3h a row marked deleted from a newer backup is not revived by an older one');
  const doRevive = run({ rows: [row('Room 150 - VAV-50')], deletedRows: [marked], units: [unit('Room 146 - VAV-46', '#vav_46'), keep], backupDate: '2027-02-01' });
  eq(doRevive.revivedIds.length, 1, 'E3i a later backup revives it');
});

// ---- E2. a point list import brings back a row with the id of a deleted row: the live row wins, no user data is lost
section('E2', () => {
  const deleted = (extra) => row('Room 130 - VAV-30', Object.assign({ webctrlDeleted: { date: '2026-10-26', seenInBackup: DAY, server: SERVER, text: 'x' }, notes: 'old note', serial: 'S-30', checks: { a: 'yes' } }, extra || {}));
  const units = [unit('Room 131 - VAV-31', '#vav_31')];
  // the live row lacks the notes and one check: they are copied, then the entry is removed
  const live = row('Room 130 - VAV-30', { notes: '', serial: 'S-30', checks: { b: 'no' } });
  const first = run({ rows: [live, row('Room 131 - VAV-31')], deletedRows: [deleted()], units });
  const state = apply([live, row('Room 131 - VAV-31')], [deleted()], first);
  const merged = state.rows.find((r) => r.id === live.id);
  eq([state.rows.filter((r) => r.id === live.id).length, state.deletedRows.length], [1, 0], 'E2a one row with the id; the deleted entry is removed');
  eq([merged.notes, merged.serial, merged.checks], ['old note', 'S-30', { b: 'no', a: 'yes' }], 'E2b the empty field is filled from the deleted entry, a missing check is added, no value is overwritten');
  // the live row holds another value: the deleted entry stays (nothing is lost), the live value stays
  const liveOther = row('Room 130 - VAV-30', { notes: 'new note', serial: 'S-30', checks: { a: 'yes' } });
  const second = run({ rows: [liveOther, row('Room 131 - VAV-31')], deletedRows: [deleted()], units });
  const kept = apply([liveOther, row('Room 131 - VAV-31')], [deleted()], second);
  eq([kept.rows.find((r) => r.id === liveOther.id).notes, kept.deletedRows.length, second.lists.duplicateIds.length], ['new note', 1, 1], 'E2c a different value: the live row wins, the deleted entry stays and is listed');
  // applyInPlace on loaded data: the patch of the live row does not go to the deleted entry with the same id
  const data = { rows: JSON.parse(JSON.stringify([live, row('Room 131 - VAV-31')])), deletedRows: JSON.parse(JSON.stringify([deleted({ notes: 'other', serial: 'S-99' })])) };
  MatrixRefresh.applyInPlace(data, run({ rows: data.rows, deletedRows: data.deletedRows, units }));
  check(data.deletedRows.length === 1 && data.deletedRows[0].notes === 'other' && !!data.deletedRows[0].webctrlDeleted, 'E2d the entry that stays is not changed by the patches of the live row');
  // a second import: nothing more to change
  const again = run({ rows: state.rows, deletedRows: state.deletedRows, units });
  eq([Object.keys(again.patches).length, again.absorbedIds.length], [0, 0], 'E2e a second import changes nothing');
});

// ---- F. points
section('F', () => {
  const old = { points: [], pointsRaw: { 'Zone Temperature': '70', 'Old Point': '5', 'Hot Deck Flow Control': '900', 'Hot Deck Flow Control / Flow Input': '3' } };
  // the program changed after the matrix was made (the file is newer): the point that no block has is marked, the others stay
  const rows = [row('Room 108 - VAV-8', old)];
  const changedProgram = { prog_vav: Object.assign({}, PROG_VAV, { modified: '2026-12-01' }) };
  const marked = run({ rows, units: [unit('Room 108 - VAV-8', '#vav_8')], programs: changedProgram });
  const after = apply(rows, [], marked).rows[0];
  check(!('Old Point' in after.pointsRaw) && after.pointsGone['Old Point'].value === '5', 'F1 a point that the changed program does not have moves to pointsGone with its value');
  check('Zone Temperature' in after.pointsRaw && after.pointsRaw['Zone Temperature'] === '70', 'F2 a point that the program has keeps its value');
  check('Hot Deck Flow Control' in after.pointsRaw && 'Hot Deck Flow Control / Flow Input' in after.pointsRaw, 'F3 "Hot Deck Flow Control" and its part match the block "Flow Control": not marked');
  check(['Damper Position', 'Airflow', 'Air Source Status'].every((n) => after.pointsRaw[n] !== undefined) && after.pointsAdded['Airflow'] === DAY, 'F4 the points that the program has and the row lacks are added with no value');
  eq(marked.lists.gone.length, 1, 'F5 one point marked, in the review list');
  // the program did NOT change: nothing is marked, the point is open
  const open = run({ rows, units: [unit('Room 108 - VAV-8', '#vav_8')] });
  const stays = apply(rows, [], open).rows[0];
  check(!('Old Point' in stays.pointsRaw) && stays.pointsGone['Old Point'].value === '5' && /has no block/.test(stays.pointsGone['Old Point'].why), 'F6 with no proof of a change the backup is the source of truth: the point is gone with its value and the reason');
  eq(open.lists.open.map((x) => x.name), [], 'F7 nothing is open when no block fits the name');
  // the log says the program changed
  const byLog = run({ rows, units: [unit('Room 108 - VAV-8', '#vav_8')], changes: [{ kind: 'definition', ref: '#vav_8', date: '2026-11-13', from: 'old_prog', to: 'prog_vav' }] });
  eq(byLog.lists.gone.length, 1, 'F8 a log line of a change of the program after the matrix was made is a proof');
  const beforeLog = run({ rows, units: [unit('Room 108 - VAV-8', '#vav_8')], changes: [{ kind: 'definition', ref: '#vav_8', date: '2026-05-01', from: 'old_prog', to: 'prog_vav' }] });
  check(beforeLog.lists.gone.length === 1 && /has no block/.test(beforeLog.lists.gone[0].why), 'F9 a change before the matrix was made is no proof: the reason is the missing block');
  // two blocks of one name that are not an input and a status stay two points
  const twin = { prog_vav: { program: 'prog_vav', modified: '2020-01-01', points: [block('m1', 'm$bmsvsx1', 'Mode'), block('m2', 'm$bavsx1', 'Mode')], others: [] } };
  const twinRun = run({ rows: [row('Room 109 - VAV-9', { pointsRaw: {} })], units: [unit('Room 109 - VAV-9', '#vav_9')], programs: twin });
  eq(Object.keys(apply([row('Room 109 - VAV-9', { pointsRaw: {} })], [], twinRun).rows[0].pointsRaw).sort(), ['Mode', 'Mode {m2}'], 'F10 two status blocks of one name are two points (the second has its reference in braces)');
  // a point that came back
  const back = run({ rows: apply(rows, [], marked).rows, units: [unit('Room 108 - VAV-8', '#vav_8')], programs: { prog_vav: Object.assign({}, PROG_VAV, { modified: '2026-12-01', points: PROG_VAV.points.concat([block('old', 'm$baix1', 'Old Point')]) }) } });
  const restored = apply(apply(rows, [], marked).rows, [], back).rows[0];
  check(restored.pointsRaw['Old Point'] === '5' && !restored.pointsGone, 'F11 a point that the program has again comes back with its value');
  // a point that is stored under an earlier name of its block gets the present name, with its value and its place (2026-12-29, second recount)
  const namedUnit = unit('Room 111 - VAV-11', '#vav_11', { names: { sat: 'Box Discharge Temperature' } });
  const namedProgram = { prog_vav: { program: 'prog_vav', modified: '2020-01-01', points: [block('zt', 'm$asvi', 'Room Temperature'), block('sat', 'm$baix1', 'Discharge Temperature'), block('fan', 'm$bbox1', 'Fan Enable')], others: [] } };
  const storedOld = { points: { 'Discharge Temperature': '61' }, pointsRaw: { 'Room Temperature': '70', 'Discharge Temperature': '61', 'Fan Enable': 'On' } };
  const namedRun = run({ rows: [row('Room 111 - VAV-11', storedOld)], units: [namedUnit], programs: namedProgram });
  const namedRow = apply([row('Room 111 - VAV-11', storedOld)], [], namedRun).rows[0];
  eq(Object.entries(namedRow.pointsRaw), [['Room Temperature', '70'], ['Box Discharge Temperature', '61'], ['Fan Enable', 'On']], 'F13 a point under the name of the program gets the name that the unit shows: same value, same place');
  eq([namedRow.points['Box Discharge Temperature'], 'Discharge Temperature' in namedRow.points, namedRow.pointsGone], ['61', false, undefined], 'F13 the shown points follow and nothing is marked as gone');
  eq(namedRun.lists.pointsRenamed.map((x) => x.from + ' -> ' + x.to), ['Discharge Temperature -> Box Discharge Temperature'], 'F13 the new name is in the review list');
  const namedAgain = run({ rows: [namedRow], units: [namedUnit], programs: namedProgram });
  eq([namedAgain.lists.pointsRenamed.length, namedAgain.lists.pointsAdded.length, namedAgain.lists.gone.length], [0, 0, 0], 'F14 a second import renames nothing');
  const both = { points: [], pointsRaw: { 'Room Temperature': '70', 'Discharge Temperature': '61', 'Box Discharge Temperature': '62', 'Fan Enable': 'On' } };
  const bothRow = apply([row('Room 111 - VAV-11', both)], [], run({ rows: [row('Room 111 - VAV-11', both)], units: [namedUnit], programs: namedProgram })).rows[0];
  check(bothRow.pointsRaw['Box Discharge Temperature'] === '62' && bothRow.pointsRaw['Discharge Temperature'] === '61', 'F15 near miss: a row that holds both names keeps both points and both values');
  const missingProgram = run({ rows: [row('Room 110 - VAV-10')], units: [unit('Room 110 - VAV-10', '#vav_10', { program: 'prog_unknown' })] });
  eq([missingProgram.lists.programMissing.length, missingProgram.lists.gone.length, missingProgram.lists.pointsAdded.length], [1, 0, 0], 'F12 a program with no point list changes no point and is listed');
});

// ---- G. a second import of the same backup changes nothing
section('G', () => {
  const rows = [row('Room 101 - VAV-1'), row('Room 111 - VAV-11', { pointsRaw: { 'Zone Temperature': '1', 'Old Point': '5' } }), row('Gone Unit')];
  const units = [unit('Room 101 - VAV-1 N', '#vav_1'), unit('Room 111 - VAV-11', '#vav_11'), unit('Room 112 - VAV-12', '#vav_12')];
  const changes = [{ kind: 'definition', ref: '#vav_11', date: '2026-11-01', from: 'a', to: 'b' }, { kind: 'deleted', text: 'First Floor / Gone Unit', date: '2026-10-01' }];
  const first = run({ rows, units, changes, priorRefs: { [rows[0].id]: '#vav_1', [rows[1].id]: '#vav_11' } });
  const state = apply(rows, [], first);
  const second = run({ rows: state.rows, deletedRows: state.deletedRows, units, changes, priorRefs: { [rows[0].id]: '#vav_1', [rows[1].id]: '#vav_11' } });
  eq([Object.keys(second.patches).length, second.newRows.length, second.deletedIds.length, second.revivedIds.length], [0, 0, 0, 0], 'G1 the same backup again: no change');
  check(first.newRows.length === 1 && first.deletedIds.length === 1 && Object.keys(first.patches).length >= 2, 'G2 the first import did change (so G1 means something)');
});

// ---- H. an older backup never changes the facts of a newer one
section('H', () => {
  const rows = [row('Room 113 - VAV-13', { unitRef: '#vav_13', serverName: SERVER, refresh: { server: SERVER, backupDate: '2026-12-28' } })];
  const older = run({ rows, units: [unit('Room 113 - VAV-13 Older Name', '#vav_13')], backupDate: '2026-12-01' });
  eq([Object.keys(older.patches).length, older.lists.skipped.length], [0, 1], 'H1 a row that follows a newer backup is not changed by an older one, and the review says so');
  const newer = run({ rows, units: [unit('Room 113 - VAV-13 Newer Name', '#vav_13')], backupDate: '2027-01-05' });
  eq(apply(rows, [], newer).rows[0].equipName, 'Room 113 - VAV-13 Newer Name', 'H2 a newer backup changes it');
});

// ---- I. two users: the shared store holds JSON; user B reads what user A saved
section('I', () => {
  const rows = [row('Room 101 - VAV-1')];
  const units = [unit('Room 101 - VAV-1 N', '#vav_1'), unit('Room 114 - VAV-14', '#vav_14')];
  const a = run({ rows, units, priorRefs: { [rows[0].id]: '#vav_1' } });
  const stored = JSON.parse(JSON.stringify(apply(rows, [], a))); // the save and the load of another browser
  const b = run({ rows: stored.rows, deletedRows: stored.deletedRows, units, priorRefs: { [rows[0].id]: '#vav_1' } });
  eq([Object.keys(b.patches).length, b.newRows.length], [0, 0], 'I1 user B, with the stored data of user A, finds nothing left to change');
  const other = run({ rows: JSON.parse(JSON.stringify(rows)), units, priorRefs: { [rows[0].id]: '#vav_1' } });
  eq(JSON.stringify(apply(rows, [], other)), JSON.stringify(apply(rows, [], a)), 'I2 the same backup on the same stored data gives the same result for every user');
  // applyInPlace gives the same rows as the review shows
  const data = { rows: JSON.parse(JSON.stringify(rows)), importedAt: MATRIX_DAY };
  MatrixRefresh.applyInPlace(data, a);
  eq(JSON.stringify(data.rows), JSON.stringify(apply(rows, [], a).rows), 'I3 the save writes the rows that the review showed');
});

// ---- J. a building or a unit with no match is listed, never skipped silently
section('J', () => {
  const rows = [row('Room 101 - VAV-1'), row('Lonely Unit', { building: 'Test Building 7', id: 'Test Building 7||Lonely Unit' })];
  const units = [unit('Room 101 - VAV-1', '#vav_1'), unit('Orphan Unit', '#orphan', { building: 'TST Building 99', path: [SITE, 'TST Building 99'] }), unit('Site Unit', '#site_unit', { building: '', path: [SITE] })];
  const result = run({ rows, units, buildingMap: { [B1]: M1, 'TST Building 99': '', '': '' } });
  eq(result.lists.unmappedUnits.map((x) => x.name).sort(), ['Orphan Unit', 'Site Unit'], 'J1 units of a building with no building in the project are listed with the reason');
  check(result.lists.unmappedUnits.every((x) => x.reason), 'J2 each has a reason');
  eq(result.lists.unmappedMatrixBuildings.map((x) => x.building), ['Test Building 7'], 'J3 a matrix building that no server holds is listed');
  const follows = run({ rows, units, buildingMap: { [B1]: M1 }, knownRowIds: { 'Test Building 7||Lonely Unit': true } });
  eq(follows.lists.unmappedMatrixBuildings.length, 0, 'J4 a building that another server of the project holds is not listed');
});

// ---- K. no user data is lost
section('K', () => {
  const rows = [row('Room 101 - VAV-1', { notes: 'a note', serial: 'S-1', pointsRaw: { 'Zone Temperature': '1', 'Old Point': '9' } }), row('Room 120 - VAV-20', { id: 'x||@y' })];
  const result = run({ rows, units: [unit('Room 101 - VAV-1 N', '#vav_1')], programs: { prog_vav: Object.assign({}, PROG_VAV, { modified: '2026-12-01' }) }, priorRefs: { [rows[0].id]: '#vav_1' }, changes: [{ kind: 'deleted', text: 'First Floor / Room 120 - VAV-20', date: '2026-10-01' }] });
  const state = apply(rows, [], result);
  const ids = new Set(state.rows.concat(state.deletedRows).map((r) => r.id));
  check(rows.every((r) => ids.has(r.id)), 'K1 every row id is still in the rows or in deletedRows');
  const kept = state.rows[0];
  eq([kept.notes, kept.serial], ['a note', 'S-1'], 'K2 typed fields are unchanged');
  check(kept.pointsGone['Old Point'].value === '9', 'K3 a point that left the program keeps its value');
  check(rows[0].equipName === 'Room 101 - VAV-1' && rows[0].pointsRaw['Old Point'] === '9', 'K4 the stored rows are not changed by the review (copies)');
});

// ---- L. the pack tool: the points of a program (python, synthetic xml)
section('L', () => {
  const script = [
    'import importlib.util,sys,json',
    "spec=importlib.util.spec_from_file_location('pack',sys.argv[1]); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)",
    "xml=b'<GCP><DIR reference-name=\"blocks\"><BLK reference-name=\"sat\" definition=\"/defs/cbs/m$baix1\" gcp-text=\"Supply Air Temperature\"><DIR reference-name=\"defaults\"><CHRSTR value=\"Supply Air Temperature\" expression=\".display-name\"/><CHRSTR value=\"true\" expression=\"Network_Visible\"/></DIR></BLK><BLK reference-name=\"x1\" definition=\"/defs/cbs/m$and\" gcp-text=\"X1\"/><BLK reference-name=\"tr\" definition=\"/defs/cbs/m$batx1\" gcp-text=\"Zone Trend\"/><BLK reference-name=\"t\" definition=\"/defs/cbs/M$TEXT$Label\" gcp-text=\"Note\"/></DIR></GCP>'",
    'points,others=m.program_points(xml)',
    "try:\n    m.program_points(b'<!DOCTYPE x [<!ENTITY a \"b\">]><GCP/>'); refused=False\nexcept ValueError:\n    refused=True",
    "try:\n    m.program_points('<!DOCTYPE x [<!ENTITY a \"b\">]><GCP/>'.encode('utf-16')); refused16=False\nexcept ValueError:\n    refused16=True",
    "import io,zipfile\nbig=io.BytesIO()\nwith zipfile.ZipFile(big,'w',zipfile.ZIP_DEFLATED) as w: w.writestr('a.xml',b'0'*5000)\nm.MAX_PROGRAM_BYTES=1000\ntry:\n    m.read_member(zipfile.ZipFile(big),'a.xml'); toobig=False\nexcept ValueError:\n    toobig=True",
    'print(json.dumps({"points":points,"others":others,"refused":refused,"refused16":refused16,"toobig":toobig}))',
  ].join('\n');
  const done = spawnSync('python', ['-I', '-c', script, path.join(REPO, 'tools', 'webctrl-backup-pack.py')], { encoding: 'utf8' });
  let out = null;
  try { out = JSON.parse(done.stdout); } catch (e) { /* reported below */ }
  check(!!out, 'L0 the pack tool functions run (' + (done.stderr || '').slice(0, 120) + ')');
  if (out) {
    eq(out.points.map((p) => [p[0], p[1], p[2], p[5]]), [['sat', 'm$baix1', 'Supply Air Temperature', 'true']], 'L1 a point block is a point with its display name and network visibility');
    eq(out.others.map((p) => p[0]), ['tr'], 'L2 a trend log is an "other" (it can name a point, it is never added); a logic block and a text label are neither');
    check(out.refused, 'L3 a program file with an entity declaration is refused');
    check(out.refused16, 'L4 the same in UTF-16 is refused too');
    check(out.toobig, 'L5 a file that unpacks to more than the limit is refused');
  }
});

// ---- N. the names that WebCTRL really shows: the display name of a unit, a rename in the log, a character outside ASCII, the first block of a name
section('N', () => {
  const progNames = (blocks, others) => ({ prog_vav: { program: 'prog_vav', modified: '2020-01-01', points: blocks, others: others || [] } });
  const openNames = (result) => result.lists.open.map((x) => x.name).sort();
  const addedNames = (result) => result.lists.pointsAdded.map((x) => x.name).sort();
  const goneNames = (result) => result.lists.gone.map((x) => x.name).sort();
  const runOne = (stored, blocks, unitExtra, others, changes) => run({ rows: [row('Room 120 - VAV-20', { pointsRaw: stored })], units: [unit('Room 120 - VAV-20', '#vav_20', unitExtra)], programs: progNames(blocks, others), changes: changes || [] });
  // N1 the unit sets the display name of a block: the point list shows that name, the program has another
  const blocks1 = [block('panel_xxx', 'm$bavpx1', 'PanelXXX'), block('zt', 'm$baix1', 'Zone Temperature')];
  const without = runOne({ H7A: '0.0', 'Zone Temperature': '71' }, blocks1, {});
  eq([openNames(without), goneNames(without), addedNames(without)], [[], ['H7A'], ['PanelXXX']], 'N1a without the unit name: the stored name is gone and the program name is added');
  const withName = runOne({ H7A: '0.0', 'Zone Temperature': '71' }, blocks1, { names: { panel_xxx: 'H7A' } });
  eq([openNames(withName), addedNames(withName)], [[], []], 'N1b with the display name of the unit: the point is found, nothing is open, nothing is added');
  // N2 a point that is stored under the name of the program is still found when the unit has another name for the block
  const keepsProgramName = runOne({ PanelXXX: '0.0', 'Zone Temperature': '71' }, blocks1, { names: { panel_xxx: 'H7A' } });
  eq([openNames(keepsProgramName), addedNames(keepsProgramName)], [[], []], 'N2 the name of the program stays a key of the point');
  // N3 the unit names make two blocks that shared one name two points (and two that now share one name a repeat)
  const pairBlocks = [block('in', 'm$gaix1', 'Shaft'), block('st', 'm$bavsx1', 'Shaft')];
  const merged = runOne({ Shaft: '1' }, pairBlocks, {});
  eq(addedNames(merged), [], 'N3a an input and a status block of one name are one point');
  const split = runOne({ Shaft: '1', xShaft: '2' }, pairBlocks, { names: { st: 'xShaft' } });
  eq([openNames(split), addedNames(split)], [[], []], 'N3b the status block that the unit names "xShaft" is a second point and matches its stored name');
  // N4 a rename of a block in the log is a key of the point; with no log line the stored name stays open
  const blocks4 = [block('ef_enb', 'm$bbox1', 'EF Enable')];
  const renamed = runOne({ 'EF 7 Enable': 'On' }, blocks4, { names: { ef_enb: 'Spare - EF 7 Enable' } }, [], [{ kind: 'point', ref: '#vav_20', block: 'ef_enb', date: '2026-11-23', from: 'EF 7 Enable', to: 'Spare - EF 7 Enable' }]);
  eq([openNames(renamed), addedNames(renamed)], [[], []], 'N4a a log line "display-name changed from A to B" of the block joins the stored name A to the point B');
  const noLine = runOne({ 'EF 7 Enable': 'On' }, blocks4, { names: { ef_enb: 'Spare - EF 7 Enable' } });
  eq([openNames(noLine), goneNames(noLine), addedNames(noLine)], [[], ['EF 7 Enable'], ['Spare - EF 7 Enable']], 'N4b without the log line the stored name is gone (one block fits: named in the reason)');
  check(/Spare - EF 7 Enable/.test(noLine.lists.gone[0].why), 'N4b the reason names the one possible rename');
  const otherUnit = runOne({ 'EF 7 Enable': 'On' }, blocks4, { names: { ef_enb: 'Spare - EF 7 Enable' } }, [], [{ kind: 'point', ref: '#vav_99', block: 'ef_enb', date: '2026-11-23', from: 'EF 7 Enable', to: 'Spare - EF 7 Enable' }]);
  eq(goneNames(otherUnit), ['EF 7 Enable'], 'N4c a log line of another unit proves nothing');
  // N6 two blocks fit the name of a stored point: a real choice, it stays open; one block fitting is not a choice
  const twoFit = runOne({ 'Fan Speed': '40' }, [block('c', 'm$baox1', 'Cooling Fan Speed'), block('h', 'm$baox1', 'Heating Fan Speed')], {});
  eq([openNames(twoFit), goneNames(twoFit)], [['Fan Speed'], []], 'N6a two blocks fit the stored name: it stays open');
  const oneFit = runOne({ 'Fan Speed': '40' }, [block('c', 'm$baox1', 'Cooling Fan Speed')], {});
  eq([openNames(oneFit), goneNames(oneFit)], [[], ['Fan Speed']], 'N6b one block fits: no choice, the point is gone with its value');
  // N5 a character outside ASCII (the degree sign) is not in the point list
  const degree = runOne({ '140 Supply Temperature': '1' }, [block('t140', 'm$baix1', '140\u00b0 Supply Temperature')], {});
  eq([openNames(degree), addedNames(degree)], [[], []], 'N5 "140\u00b0 Supply Temperature" matches the stored "140 Supply Temperature"');
  // N6 two real blocks with the same label: the first block of the program takes the stored name
  const sameLabel = runOne({ 'Alarm Reason': '1' }, [['a1', 'm$baix1', 'Alarm Reason', 'Alarm Reason', '', ''], ['a2', 'm$baix1', 'Alarm Reason', 'Alarm Reason', '', '']], { names: { a1: 'B1 Alarm Reason', a2: 'B2 Alarm Reason' } });
  eq(sameLabel.lists.pointsAdded.map((x) => x.name), ['B2 Alarm Reason'], 'N6 the stored name goes to the first block of that name (a1), the second block is added');
  // N7 nothing that was matched before changes: a unit with no names and no log lines gives the same points as before
  const plain = runOne({ 'Zone Temperature': '71', 'Damper Position': '40' }, PROG_VAV.points, {}, PROG_VAV.others);
  eq([openNames(plain), addedNames(plain)], [[], ['Air Source Status', 'Airflow']], 'N7 a unit with no names and no log lines: the same result as before');
});

section('N2 the pack tool: values of a unit, names of blocks, renames in the log (python, synthetic)', () => {
  const script = [
    'import importlib.util,sys,json,struct',
    "spec=importlib.util.spec_from_file_location('pack',sys.argv[1]); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)",
    "def u(t):\n    b=t.encode('utf-8'); return struct.pack('>H',len(b))+b",
    "def entry(lo,t): return struct.pack('>ii',0,lo)+u(t)",
    // a unit with a node before its values (count first) and a unit with no node (a count of 0, then the count of values)
    "plain=struct.pack('>i',2)+entry(5,'v=3|')+entry(7,'dsp_en=Name A|')",
    "lead=struct.pack('>i',0)+struct.pack('>i',2)+entry(5,'v=3|')+entry(7,'dsp_en=Name A|')",
    "res={}",
    "for key,data in (('plain',plain),('lead',lead)):\n    m.parse_top=lambda d,data=data: ([], [data])\n    vals,left=m.unit_values(b'')\n    res[key]=[sorted((list(k),v) for k,v in vals.items()),left]",
    "class O(object):\n    def jsonl_file(self,name,recs): self.recs=list(recs)\no=O()",
    "ev=[('2026-11-23 14:11:41','Edited Properties','ef_enb.display-name_en changed from \"EF 7 Enable\" to \"Spare - EF 7 Enable\"\\nef_enb/description changed from \"EF 7 Enable\" to \"Spare - EF 7 Enable\"','#u1'),('2026-11-24 10:00:00','Edited Properties','#u1.display-name_en changed from \"A\" to \"B\"','#u1'),('2026-11-25 10:00:00','Edited Properties','ef_x.display-name_en changed from \"P\" to \"Q\"','#other')]",
    "m.write_unit_changes(ev,{'#u1':{}},o)",
    'print(json.dumps({"vals":res,"changes":o.recs}))',
  ].join('\n');
  // PACK_TOOL_PATH: another copy of the tool (the proof that a test fails on the code before a change).
  const done = spawnSync('python', ['-I', '-c', script, process.env.PACK_TOOL_PATH || path.join(REPO, 'tools', 'webctrl-backup-pack.py')], { encoding: 'utf8' });
  let out = null;
  try { out = JSON.parse(done.stdout); } catch (e) { /* reported below */ }
  check(!!out, 'N2-0 the pack tool functions run (' + (done.stderr || '').slice(0, 160) + ')');
  if (out) {
    eq(out.vals.plain[1], 0, 'N2-1 a unit with a node before its values is read to its last byte');
    eq(out.vals.lead[1], 0, 'N2-2 a unit with no node (a count of 0 first) is read to its last byte too');
    eq(out.vals.lead[0].map((x) => [x[0][1], x[1].v || x[1].dsp_en]), [[5, '3'], [7, 'Name A']], 'N2-3 the values and the display name of that unit are read');
    eq(out.changes.filter((c) => c.kind === 'point').map((c) => [c.ref, c.block, c.from, c.to]), [['#u1', 'ef_enb', 'EF 7 Enable', 'Spare - EF 7 Enable']], 'N2-4 a display name change of a block of a unit is a "point" line; a unit rename and a line of another reference are not');
  }
});

section('M a unit name in an inline handler', () => {
  const source = fs.readFileSync(path.join(REPO, 'app', 'equipment-matrix.js'), 'utf8').replace(/\r\n/g, '\n');
  const formatting = fs.readFileSync(path.join(REPO, 'lib', 'formatting.js'), 'utf8').replace(/\r\n/g, '\n');
  const context = vm.createContext({});
  vm.runInContext(/function _escHtml\([\s\S]*?\n\}/.exec(formatting)[0] + '\n' + /function emTextForInlineHandler\([\s\S]*?\n\}/.exec(source)[0], context);
  const name = 'Hall "A" \\ Bob\'s <b> & x\');bad(\'';
  const attribute = vm.runInContext('emTextForInlineHandler(' + JSON.stringify(name) + ')', context);
  check(!/["<>]/.test(attribute), 'M1 the text cannot end the attribute');
  const decoded = attribute.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  eq(vm.runInContext("'" + decoded + "'", context), name, 'M2 the handler gets the exact name');
  check(!/String\(row(\.id|Id)\)\.replace\(\/'\/g/.test(source), 'M3 no row id goes into a handler by another way');
});

section('S the zone set points that a program trends', () => {
  const internal = [['zonehtsp', 'm$stata$ieee', 'ZoneHtsp', 'ZoneHtsp'], ['zoneclsp', 'm$stata$ieee', 'ZoneClsp', 'ZoneClsp'], ['htsptrend', 'm$batx1', 'Heating Set Point', ''], ['clsptrend', 'm$batx1', 'Cooling Set Point', ''], ['nsutrend', 'm$bdtx1', 'Night Setup Cool', '']];
  const zoneUnits = [unit('101 Lobby - VAV-1', '#u1')];
  const refreshed = (program, storedPoints) => {
    const rows = [row('101 Lobby - VAV-1', { pointsRaw: storedPoints, points: Object.assign({}, storedPoints) })];
    const result = run({ rows, deletedRows: [], units: zoneUnits, programs: { prog_vav: program } });
    return apply(rows, [], result).rows.filter((one) => one.equipName === '101 Lobby - VAV-1')[0];
  };
  const stored = { 'Zone Temperature': '71.0', Airflow: '200' };
  const plain = refreshed(Object.assign({}, PROG_VAV, { others: internal }), stored);
  eq([plain.pointsRaw['Heating Set Point'], plain.pointsRaw['Cooling Set Point']], ['', ''], 'S1 both set points are points of the unit, with no value');
  eq(plain.pointRefs['Cooling Set Point'], ['clsptrend'], 'S2 the trend log is the reference');
  check(!('Night Setup Cool' in plain.pointsRaw), 'S3 another trend log is never added');
  const again = refreshed(Object.assign({}, PROG_VAV, { others: internal }), plain.pointsRaw);
  eq(Object.keys(again.pointsRaw).filter((name) => /Set Point/.test(name)), ['Heating Set Point', 'Cooling Set Point'], 'S4 a second refresh adds nothing');
  const named = refreshed(Object.assign({}, PROG_VAV, { points: PROG_VAV.points.concat([block('osp', 'm$bavpx1', 'Occupied Heating Set Point'), block('adj', 'm$bavpx1', 'Cooling Set Point Adjustment')]), others: internal }), stored);
  eq(['Heating Set Point' in named.pointsRaw, 'Cooling Set Point' in named.pointsRaw], [false, true], 'S5 a program that names the set point gets no second one; an adjustment is not the set point');
  const trendOnly = refreshed(Object.assign({}, PROG_VAV, { others: internal.slice(2) }), stored);
  check(!('Heating Set Point' in trendOnly.pointsRaw), 'S6 a trend log with no internal value proves nothing');
  const unreadable = refreshed({ program: 'prog_vav', error: 'the program file holds no program xml', logicBlocks: ['zonetemp', 'zonehtsp', 'htsptrend', 'zoneclsp', 'clsptrend'] }, stored);
  eq([unreadable.pointsRaw['Heating Set Point'], unreadable.pointsRaw['Zone Temperature'], Object.keys(unreadable.pointsRaw).length], ['', '71.0', 4], 'S7 a program file that cannot be read: the logic page proves the set points and every stored point stays');
  const compliance = sandbox.emComputeCompliance(Object.assign({}, plain, { id: '' }));
  check(!compliance.missingPoints.some((one) => one.categoryKey === 'coolSP' || one.categoryKey === 'htgSP'), 'S8 the audit does not call the set points missing');
});

section('Y a point with no value is type evidence', () => {
  const typeOf = (name, stored, pointNames) => {
    const pointsRaw = {}; pointNames.forEach((one) => { pointsRaw[one] = ''; });
    sandbox.sget = (key, fallback) => (/^en_eqmatrix_y/.test(key) ? { rows: [row(name, { category: stored, points: {}, pointsRaw })] } : fallback);
    return sandbox.emLoadMatrix('y' + name).rows[0].category;
  };
  check(typeOf('Dock 1 | IRH-1', 'other', ['schedule', 'Zone Temp', 'Setpoint', 'Infared Heater Status', 'Infared Heater Amperage', 'Garage Door Contact']) === 'heater', 'Y1 a new infrared heater row is a heater');
  check(typeOf('Emergency Generator - 1', 'power', ['Emer Generator Status', 'Zone Temperature', 'Infrared Heater Enable']) === 'power', 'Y1b a generator program that also runs an infrared heater stays power');
  check(typeOf('Open Meeting Room', 'other', ['Air Flow', 'Air Flow Set Point', 'Flow Control', 'Zone Temp', 'Supply Temperature', 'Air Source Supply Temp', 'Air Source Minimum', 'Heat Source Status', 'Heating Valve', 'Air Source Status', 'Air Source Mode', 'Primary Air Source Cool Request']) === 'vav', 'Y2 a new air volume box with no tag is a variable air volume box');
  check(typeOf('Mechanical Room - AHU-3', 'ahu', ['Schedule', 'Zone Temp', 'EF-21 Request', 'Outside Air Damper', 'Cooling Set Point']) === 'damper', 'Y3 a zone set point never makes a damper program an air handler');
  check(typeOf('Telecom 1 | AC-2A', 'ac', ['Setpoint', 'Zone Temp', 'Low Zone Temperature']) === 'ac', 'Y4 an air conditioner that is only monitored stays an air conditioner');
  check(typeOf('Data Room Monitoring 1', 'monitoring', ['Setpoint', 'Zone Temp', 'Low Zone Temperature']) === 'monitoring', 'Y5 a room with only a temperature is monitoring');
  check(typeOf('Furnace-A/C 1 Locker Room', 'ahu', ['Zone Temp', 'Cooling Stage 1', 'Heating Stage 1', 'Supply Fan Enable', 'Supply Fan Status', 'Supply Air Temperature']) === 'furnace', 'Y6 a furnace with a cooling stage is a furnace');
});

section('X an exhaust air box', () => {
  const missingOf = (name, points) => sandbox.emComputeCompliance(row(name, { id: '', pointsRaw: points, points })).missingPoints.map((one) => one.categoryKey);
  const exhaust = { 'Air Flow': '600', 'Air Flow Set Point': '600', 'Damper Position': '35', 'Associated Zone CFM': '700' };
  eq(missingOf('Lab 108 - VAVE-109-1', exhaust).filter((key) => /zoneTemp|coolSP|htgSP|dat|co2/.test(key)), [], 'X1 no zone temperature, set point, discharge temperature or carbon dioxide point is missing');
  check(missingOf('Lab 108 - VAV-109', { 'Air Flow': '600', 'Air Flow Set Point': '600' }).indexOf('zoneTemp') >= 0, 'X2 a supply box with no zone temperature still lacks it');
  const withZone = { 'Zone Temperature': '70', 'Air Flow': '600' };
  eq(sandbox.emComputeCompliance(row('Lab 108 - VAVE-109-1', { id: '', pointsRaw: withZone, points: withZone })).naPoints.filter((one) => one.source === 'exhaustTerminal'), [], 'X3 a box with a zone temperature is no exhaust box');
});

// ---- P. units of a building that is not in the project, and units with no row in a known building (backlog af61fbbb). SYNTHETIC names only.
section('P new buildings', () => {
  // The real btNormalize and btMatchBuildingName of app/bas-trends.js (the text of the two functions, run in a Function).
  const trendSource = fs.readFileSync(path.join(REPO, 'app', 'bas-trends.js'), 'utf8');
  const grab = (name) => {
    const start = trendSource.indexOf('function ' + name + '(');
    let depth = 0;
    let k = trendSource.indexOf('{', start);
    for (; k < trendSource.length; k++) {
      if (trendSource[k] === '{') depth++;
      else if (trendSource[k] === '}' && --depth === 0) break;
    }
    return trendSource.slice(start, k + 1);
  };
  const matchName = new Function(grab('btNormalize') + '\n' + grab('btMatchBuildingName') + '\nreturn btMatchBuildingName;')();
  const NEW_BACKUP = 'P99999 - Test Annex Building'; // the backup name, with a project number in front
  const NEW_NAME = 'Test Annex Building';
  const newUnit = (name, ref, extra) => unit(name, ref, Object.assign({ building: NEW_BACKUP, path: [SITE, NEW_BACKUP, 'Area A'] }, extra || {}));
  const annex = [newUnit('FTU-1-01', '#ftu_1_01'), newUnit('FTU-1-02', '#ftu_1_02'), newUnit('Outside Air Conditions - TAB', '#oa_tab', { program: 'prog_oa' })];
  const known = [row('Room 101 - VAV-1', { unitRef: '#vav_1', serverName: SERVER })];

  // the name of the new building: only a leading project number goes
  eq(BasBackup.newBuildingName(NEW_BACKUP), NEW_NAME, 'P1 a leading project number ("P99999 - ") is cut from the name of a new building');
  eq([BasBackup.newBuildingName('TST Test Building 1'), BasBackup.newBuildingName('P123 - Short Number'), BasBackup.newBuildingName('Annex P99999 - X')], ['TST Test Building 1', 'P123 - Short Number', 'Annex P99999 - X'], 'P2 a name with no number of the form P + 5 digits in front stays as it is');

  // the default of an import: a backup building with no match is added as a new building, never dropped
  const proposed = BasBackup.proposeBuildingMap(annex.concat([unit('Room 101 - VAV-1', '#vav_1')]), known, { matchName });
  eq(proposed.map[NEW_BACKUP], '', 'P3 no matching building: the proposal is empty');
  eq(proposed.add[NEW_BACKUP], NEW_NAME, 'P3b the proposal names the new building that Import would add');

  // P4 the new building: rows through the matrix point list import, with the unit reference, server, area, program and points
  const resolved = BasBackup.resolveBuildingMap({ [NEW_BACKUP]: BasBackup.NEW_BUILDING, [B1]: M1 }, [M1]);
  eq(resolved, { map: { [NEW_BACKUP]: NEW_NAME, [B1]: M1 }, newNames: [NEW_NAME], declined: [] }, 'P4 "Add as new building" becomes the name without the number, and the building is to be created once');
  const result = run({ rows: known, units: annex, buildingMap: resolved.map, programs: { prog_vav: PROG_VAV, prog_oa: { program: 'prog_oa', points: [block('oat', 'm$baix1', 'Outside Air Temperature')], others: [] } } }, resolved.map);
  eq(result.newRows.map((r) => r.equipName), ['FTU-1-01', 'FTU-1-02', 'Outside Air Conditions - TAB'], 'P4a each unit of the new building gets one row');
  check(result.newRows.every((r) => r.building === NEW_NAME && r.serverName === SERVER && /^#/.test(r.unitRef) && r.bacnetLocation === '/Test Site/' + NEW_BACKUP + '/Area A'), 'P4b each row has the building, the server, the unit reference and the area of the unit');
  check(result.newRows[0].program === 'prog_vav' && Object.keys(result.newRows[0].pointsRaw).length > 0 && result.newRows[2].program === 'prog_oa', 'P4c each row has the program and the points of its program');
  check(typeof result.newRows[0].category === 'string' && result.newRows[0].category === result.newRows[1].category && result.newRows[0].equipType !== undefined, 'P4d the type fields are set by the point list import of the matrix (' + result.newRows.map((r) => r.category + '/' + r.equipType).join(', ') + ')');
  eq(result.lists.added.map((x) => x.building), [NEW_NAME, NEW_NAME, NEW_NAME], 'P4e the three units are listed as added');
  eq(result.lists.unmappedUnits.length, 0, 'P4f no unit is left without a building');
  const after = apply(known, [], result);
  const review = BasBackup.plan({ units: annex, rows: after.rows, buildingMap: resolved.map, airStore: null, fromText: '', server: SERVER });
  eq([review.matched.length, review.notInProject, review.notInMatrix.length], [3, 0, 0], 'P4g after the refresh every unit of the new building is matched to its row');
  check(known.every((r, i) => JSON.stringify(after.rows[i]) === JSON.stringify(r)), 'P4h the rows that were there are not changed');

  // P5 a second import adds nothing
  const second = run({ rows: after.rows, units: annex, buildingMap: { [NEW_BACKUP]: NEW_NAME }, priorRefs: {}, programs: { prog_vav: PROG_VAV, prog_oa: { program: 'prog_oa', points: [block('oat', 'm$baix1', 'Outside Air Temperature')], others: [] } } }, { [NEW_BACKUP]: NEW_NAME });
  eq([second.newRows.length, second.deletedIds.length, second.lists.added.length], [0, 0, 0], 'P5 a second import of the same backup adds no row');
  const again = BasBackup.resolveBuildingMap({ [NEW_BACKUP]: NEW_NAME }, [M1, NEW_NAME]);
  eq(again.newNames, [], 'P5b the building is in the project now: it is not created again');
  const retry = BasBackup.resolveBuildingMap({ [NEW_BACKUP]: BasBackup.NEW_BUILDING }, [M1, NEW_NAME.toUpperCase()]);
  eq([retry.newNames, retry.map[NEW_BACKUP]], [[], NEW_NAME.toUpperCase()], 'P5c "Add as new" on a building of the project (any case) uses that building, spelled as the project spells it');

  // P6 a near name: the building is offered as a match, never added again beside it
  const near = BasBackup.proposeBuildingMap(annex, [], { matchName, extraNames: ['Test Annex Building East'] });
  eq([near.map[NEW_BACKUP], near.how[NEW_BACKUP], near.add[NEW_BACKUP]], ['Test Annex Building East', 'name', undefined], 'P6 a project building whose name holds the new name (a building with no rows yet) is proposed as the match');
  const alike = BasBackup.proposeBuildingMap(annex, known, { matchName, extraNames: [NEW_NAME] });
  eq(alike.map[NEW_BACKUP], NEW_NAME, 'P6b a project building with the same name once the number is cut is the match: the backup building is not added twice');

  // P7 "Do not add": nothing is added, every unit is listed with its reason, and the choice is kept for the next import
  const declined = BasBackup.resolveBuildingMap({ [NEW_BACKUP]: '', [B1]: M1 }, [M1]);
  eq([declined.map[NEW_BACKUP], declined.declined, declined.newNames], ['', [NEW_BACKUP], []], 'P7 "Do not add" gives no building and is kept as a choice');
  const none = run({ rows: known, units: annex, buildingMap: declined.map }, declined.map);
  eq([none.newRows.length, none.lists.unmappedUnits.length], [0, 3], 'P7b no row is made, and each of the 3 units is listed');
  check(none.lists.unmappedUnits.every((x) => /is not added to this project/.test(x.reason)), 'P7c each listed unit has its reason');
  const planNone = BasBackup.plan({ units: annex, rows: known, buildingMap: declined.map, airStore: null, fromText: '' });
  eq([planNone.notInProject, planNone.notAdded.length, planNone.notAdded[0].reason], [3, 3, 'The backup building is set to "Do not add".'], 'P7d the review lists the units that are not added, each with its reason');
  const unitUnderSite = BasBackup.plan({ units: [unit('Weather', '#weather', { building: '', path: [SITE] })], rows: known, buildingMap: { '': '' }, airStore: null, fromText: '' });
  eq(unitUnderSite.notAdded.map((x) => x.reason), ['The unit is directly under the site, with no building.'], 'P7e a unit directly under the site is listed with its reason');
  const rec = BasBackup.withBackup(null, { header: { server: SERVER, backupDate: DAY, backupLocal: 'x' }, file: 'x_20261228_1200_full.zip', now: '2026-12-28T00:00:00Z', buildingMap: declined.map, declined: declined.declined, review: planNone });
  eq(rec.servers[SERVER].declined, [NEW_BACKUP], 'P7f the record holds the buildings that were not added');
  eq(BasBackup.sameFacts(rec, BasBackup.withBackup(null, { header: { server: SERVER, backupDate: DAY, backupLocal: 'x' }, file: 'x_20261228_1200_full.zip', now: '2026-12-29T00:00:00Z', buildingMap: declined.map, declined: declined.declined, review: planNone })), true, 'P7g the same choices are the same record');

  // P8 a unit with no row in a known building gets a row (the refresh), and nothing existing changes
  const lonely = run({ rows: known, units: [unit('Room 101 - VAV-1', '#vav_1'), unit('Room 555 - VAV-55', '#vav_55')], buildingMap: MAP }, MAP);
  eq([lonely.newRows.map((r) => r.equipName), lonely.newRows[0].building], [['Room 555 - VAV-55'], M1], 'P8 a unit with no row in a known building gets one row in that building');
  const planLonely = BasBackup.plan({ units: [unit('Room 101 - VAV-1', '#vav_1'), unit('Room 555 - VAV-55', '#vav_55')], rows: apply(known, [], lonely).rows, buildingMap: MAP, airStore: null, fromText: '', server: SERVER });
  eq(planLonely.notInMatrix.length, 0, 'P8b after the refresh no unit of a known building is left without a row');
  eq(Object.keys(lonely.patches).filter((id) => id !== known[0].id).length, 0, 'P8c no other row is changed');

  // P9 the one creator of project buildings (app/equipment-matrix.js) and the list of buildings of the matrix
  const text = fs.readFileSync(path.join(REPO, 'app', 'equipment-matrix.js'), 'utf8').replace(/\r\n/g, '\n');
  const take = (name) => new RegExp('function ' + name + '\\([\\s\\S]*?\\n\\}').exec(text)[0];
  const store = { buildings: [{ id: 'b1', name: 'Existing Hall' }] };
  const proj = { id: 7, customerId: 'cust_7', scope: { buildingIds: ['b1'], meterExcludeIds: [] } };
  const saved = [];
  const ctx = vm.createContext({ projects: [proj], sget: (k, fb) => fb, sset: (k, v) => { saved.push(k); return Promise.resolve(); }, getCustomerBuildings: () => store.buildings, addUDBldg: (cid, b) => { store.buildings.push(b); return b; }, saveUtilityData: (pid) => saved.push('utility:' + pid), Date });
  vm.runInContext(take('emCreateProjectBuildings') + '\n' + take('emAddBuildingNames'), ctx);
  const made = ctx.emCreateProjectBuildings(7, [NEW_NAME, 'existing hall', NEW_NAME.toUpperCase()]);
  eq([made.created.map((b) => b.name), made.existing], [[NEW_NAME], ['existing hall', NEW_NAME.toUpperCase()]], 'P9 the creator makes a new name once; a name that the customer has (any case) is not made again');
  const bldg = made.created[0];
  eq([bldg.sqft, bldg.meters, proj.scope.buildingIds.length, proj.scope.buildingIds[1] === bldg.id], [0, [], 2, true], 'P9b the new building has no meters and no area and is in the scope of the project');
  eq(saved, ['en_projects', 'utility:7'], 'P9c the project and its utility data are saved');
  const again2 = ctx.emCreateProjectBuildings(7, [NEW_NAME]);
  eq([again2.created.length, again2.existing], [0, [NEW_NAME]], 'P9d the second call makes nothing');
  eq(ctx.emAddBuildingNames({ buildings: ['b', 'A'] }, ['a2', 'b', '']).buildings, ['A', 'a2', 'b'], 'P9e the list of the matrix keeps its names and gets the new ones, sorted');
});

console.log('\n' + pass + ' passed, ' + fail + ' failed' + (NOOP ? ' (NOOP=1: the refresh changes nothing, failures are expected)' : ''));
process.exit(NOOP ? 0 : fail ? 1 : 0);
