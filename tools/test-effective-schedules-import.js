// tools/test-effective-schedules-import.js — Effective Schedules CSV import regression gate (item 5ar).
// Run: node tools/test-effective-schedules-import.js
//
// Acceptance test, in Matt's own words: "we still need a way to upload the Effective Schedules
// CSV file into like the Equipment Matrix or somewhere else so we can have that data in the
// export." This test walks that real workflow against the REAL app/equipment-matrix.js source
// (loaded verbatim into a Node vm sandbox, never reimplemented):
//   1. upload an Effective Schedules CSV for a project that already has Equipment Matrix rows
//   2. schedules attach to the MATCHING equipment rows (building + control program join)
//   3. unmatched rows are reported, never silently dropped
//   4. the Setpoint & Schedule export's Existing Occupied Time/Start/Stop/Sat & Sun columns show
//      the imported schedule instead of "?"
//   5. the imported schedule survives a later BAS Points CSV re-merge (emMergeIntoMatrix)
// Uses a SYNTHETIC fixture shaped exactly like the real Client B Spring Middle School WebCTRL
// Effective Schedules export (Location/Control Program/Effective Schedule columns, multi-line
// "Occupied from X to Y" / "Unoccupied from X to Y" cell text) — no real client data in the repo.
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
function sget(k, fb) {
  return Object.prototype.hasOwnProperty.call(kvStore, k) ? kvStore[k] : fb;
}
function sset(k, v) {
  kvStore[k] = v;
  return Promise.resolve();
}

const FIXTURE_PID = 'fx-sched-1';

// Equipment Matrix rows already imported for this project (as if from a prior BAS Points CSV
// import) — equipName carries the FULL control program string (Milestone 2 behavior).
const emRows = [
  {
    id: 'r1',
    building: 'Fixture Middle School',
    location: '/Fixture District/Fixture Middle School/Area A',
    equipName: 'A137 North Gym RTU-15',
    category: 'rtu',
    points: {},
  },
  {
    id: 'r2',
    building: 'Fixture Middle School',
    location: '/Fixture District/Fixture Middle School/Area A',
    equipName: 'A126 Instrumental RTU-13',
    category: 'rtu',
    points: {},
  },
  {
    id: 'r3',
    building: 'Fixture Middle School',
    location: '/Fixture District/Fixture Middle School/Area B',
    equipName: 'B103 Teacher Lounge',
    category: 'zone',
    points: {},
  },
  // No equipment row exists for the "Never Matched Fan" control program below — proves
  // unmatched rows are reported, not dropped.
];

kvStore['en_eqmatrix_' + FIXTURE_PID] = { rows: emRows, importedAt: null, buildings: ['Fixture Middle School'] };

function getUDBldgs(pid) {
  return pid === FIXTURE_PID ? [{ id: 'bldg-1', name: 'Fixture Middle', meters: [] }] : [];
}
function getProjSavingsData() {
  return { measures: [], blRates: {}, basSetpoint: {} };
}
function showToast() {}

const src = fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8');
assert(src.includes('function emAttachParsedSchedules'), 'source contains emAttachParsedSchedules');
assert(src.includes('function emParseEffectiveSchedulesCSV'), 'source contains emParseEffectiveSchedulesCSV');
assert(src.includes('function _emParseScheduleBlock'), 'source contains _emParseScheduleBlock');
assert(!src.includes('function emTriggerEffectiveSchedulesImport'), 'Equipment Matrix has no second import entry point (District Calendar is the one)');
assert(src.includes('function emAttachParsedSchedules'), 'source contains the shared attach function the District Calendar import calls');

const sandbox = {
  console,
  window: {},
  document: undefined, // this test never touches DOM-only functions (DOM-only functions)
  sget,
  sset,
  DB: { get: sget, set: sset, isReady: () => true },
  getUDBldgs,
  getProjSavingsData,
  showToast,
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(REPO, 'lib/csv-parser.js'), 'utf8'), sandbox, { filename: 'lib/csv-parser.js' });
vm.runInContext(fs.readFileSync(path.join(REPO, 'lib/date-helpers.js'), 'utf8'), sandbox, { filename: 'lib/date-helpers.js' });
vm.runInContext(src, sandbox, { filename: 'app/equipment-matrix.js' });

// ── Real Client B-shaped CSV text (synthetic building/equipment names) ──────────────────────
const CSV_TEXT =
  '"Location","Control Program","Effective Schedule"\n' +
  '"/Fixture District/Fixture Middle School/Area A","A137 North Gym RTU-15","Unoccupied from 12:00 AM to 6:00 AM\n' +
  'Occupied from 6:00 AM to 6:00 PM\n' +
  'Unoccupied from 6:00 PM to 12:00 AM"\n' +
  '"/Fixture District/Fixture Middle School/Area A","A126 Instrumental RTU-13","Unoccupied from 12:00 AM to 6:00 AM\n' +
  'Occupied from 6:00 AM to 6:00 PM\n' +
  'Unoccupied from 6:00 PM to 12:00 AM"\n' +
  '"/Fixture District/Fixture Middle School/Area C","Never Matched Fan","Unoccupied from 12:00 AM to 12:00 AM"\n';

// ── 1. Parser reads the 3 data rows correctly (header skipped, multi-line cells intact) ──────
const parsedRows = sandbox.emParseEffectiveSchedulesCSV(CSV_TEXT);
assert(parsedRows.length === 3, 'parses 3 data rows, got ' + parsedRows.length);
assert(parsedRows[0].controlProgram === 'A137 North Gym RTU-15', 'control program parses correctly');
assert(
  parsedRows[0].scheduleText.indexOf('Occupied from 6:00 AM to 6:00 PM') !== -1,
  'multi-line Effective Schedule cell text is intact',
);

// ── 2. Upload -> attach: matched rows get the schedule, unmatched rows are reported ──────────
const result = sandbox.emAttachParsedSchedules(FIXTURE_PID, sandbox.emParseEffectiveSchedulesCSV(CSV_TEXT), 'Fixture Middle Effective Schedules.csv');
assert(result.matchedCount === 2, 'matches 2 of 3 control programs (r1, r2), got ' + result.matchedCount);
assert(result.totalCount === 3, 'total parsed rows is 3');
assert(result.unmatched.length === 1, 'exactly 1 unmatched row is reported, never dropped');
assert(
  result.unmatched[0].controlProgram === 'Never Matched Fan',
  'the unmatched row names the real control program that had no Equipment Matrix row',
);

// ── 3. Matched rows carry the parsed start/stop and a human-readable schedule text ───────────
const data = sandbox.emLoadMatrix(FIXTURE_PID);
const r1 = data.rows.find((r) => r.id === 'r1');
const r3 = data.rows.find((r) => r.id === 'r3'); // never in the CSV -> must stay untouched
assert(!!r1.existingSchedule, 'r1 (matched) has existingSchedule attached');
assert(r1.existingSchedule.startStr === '6:00', 'r1 existingSchedule start is 6:00 (6:00 AM)');
assert(r1.existingSchedule.stopStr === '18:00', 'r1 existingSchedule stop is 18:00 (6:00 PM)');
assert(r1.existingScheduleImportedAt, 'r1 existingScheduleImportedAt is set (import date stored)');
assert(r1.existingScheduleFileName === 'Fixture Middle Effective Schedules.csv', 'r1 stores the source file name');
assert(!r3.existingSchedule, 'r3 (not in the CSV) is left untouched — nothing invented');

// ── 4. Setpoint & Schedule export uses the imported schedule instead of "?" ───────────────────
const spRows = sandbox.emBuildSetpointExportRows(FIXTURE_PID, '', '');
const spR1 = spRows.find((r) => r[1] === 'A137 North Gym RTU-15' || r[0] === 'Fixture Middle School');
const spRow1 = spRows[data.rows.findIndex((r) => r.id === 'r1')];
assert(spRow1[8] === 'Yes', 'Existing Occupied Time Monday-Friday is "Yes" for a matched row with an occupied block');
assert(spRow1[9] === '6:00', 'Existing Occupied Start Time Monday-Friday reads the imported 6:00 AM');
assert(spRow1[10] === '18:00', 'Existing Occupied Stop Time Monday-Friday reads the imported 6:00 PM');
assert(spRow1[11] === 'None', 'Existing Occupied Sat & Sun defaults to None (calendar default) for a matched row');
const spRow3 = spRows[data.rows.findIndex((r) => r.id === 'r3')];
assert(
  spRow3[8] === '?' && spRow3[9] === '?' && spRow3[10] === '?' && spRow3[11] === '?',
  'unmatched row (r3) still shows "?" — never invented',
);

// ── 5. Imported schedule survives a later BAS Points CSV re-merge ────────────────────────────
const reimportedRows = [
  {
    id: 'r1',
    building: 'Fixture Middle School',
    location: emRows[0].location,
    equipName: 'A137 North Gym RTU-15',
    category: 'rtu',
    points: {},
  },
];
const merged = sandbox.emMergeIntoMatrix(data, reimportedRows);
const mergedR1 = merged.rows.find((r) => r.id === 'r1');
assert(!!mergedR1.existingSchedule, 'existingSchedule survives a later BAS Points CSV re-merge');
assert(
  mergedR1.existingSchedule.startStr === '6:00',
  'preserved schedule keeps its original 6:00 start after re-merge',
);

// ── 7. Behavioral: re-importing a NEWER BAS Points CSV (emMergeIntoMatrix) ───────────────────
// Old matrix (from an older export) + newer CSV: CSV-owned fields update, user fields stay,
// nothing is lost, nothing is duplicated, colliding control-program names get stable keys.
function importCsv(lines) {
  const text = ['Location,Control Program,Name,Value,Type'].concat(lines).join(String.fromCharCode(10));
  const parsed = sandbox.csvParseText(text);
  const colMap = sandbox.emDetectColMap(parsed[0]);
  const groups = sandbox.emExtractEquipmentGroups(parsed.slice(1), colMap);
  const out = [];
  groups.forEach((g, k) => out.push(sandbox.emGroupToMatrixRow(k, g)));
  return out;
}
const P1 = '/Fixture District/Fixture Middle School/First Floor';
const oldCsv = [
  P1 + ',Rooftop Unit 1,Zone Temp,70 F,BAI',
  P1 + ',Rooftop Unit 2,Zone Temp,71 F,BAI',
  '/Fixture District/Fixture Middle School/Wing A/Pumps,Pump - FMS,Status,On,BAI',
  '/Fixture District/Fixture Middle School/Wing B/Pumps,Pump - FMS,Status B,Off,BAI',
];
let stored = { rows: importCsv(oldCsv), edits: { 'k::x': 'kept' }, importedAt: 'old', buildings: [] };
assert(stored.rows.length === 4, 'old import yields 4 rows (same name under two paths = two rows), got ' + stored.rows.length);
const ids = stored.rows.map((r) => r.id);
assert(new Set(ids).size === 4 && ids.filter((i) => i.indexOf('@') !== -1).length === 1, 'ids are building||name, only the second Pump path has a path suffix: ' + ids.join(' ; '));
const ru1 = stored.rows.find((r) => r.equipName === 'Rooftop Unit 1');
ru1.notes = 'user note';
ru1.editedAt = 'T1';
ru1.existingSchedule = { startStr: '7:00' };
ru1.custom_col_1 = 'custom';
ru1.serial = 'SN-1';
// same CSV again, rows listed in REVERSE order: nothing added, updated or lost
let m = sandbox.emMergeIntoMatrix(stored, importCsv(oldCsv.slice().reverse()));
assert(m.addedCount === 0 && m.updatedCount === 0 && m.unchangedCount === 4, 'same CSV (reversed order): 0 added, 0 updated, 4 unchanged, got ' + [m.addedCount, m.updatedCount, m.unchangedCount]);
assert(m.rows.length === 4, 'row count stays 4');
// newer CSV: one value changed, one new point, one new equipment, one equipment missing from the file
const newCsv = [
  P1 + ',Rooftop Unit 1,Zone Temp,75 F,BAI',
  P1 + ',Rooftop Unit 1,Supply Fan Status,On,BAI',
  '/Fixture District/Fixture Middle School/Wing A/Pumps,Pump - FMS,Status,On,BAI',
  '/Fixture District/Fixture Middle School/Wing B/Pumps,Pump - FMS,Status B,Off,BAI',
  P1 + ',Rooftop Unit 3,Zone Temp,72 F,BAI',
];
m = sandbox.emMergeIntoMatrix(m, importCsv(newCsv));
assert(m.addedCount === 1 && m.updatedCount === 1 && m.unchangedCount === 2, 'newer CSV: 1 added, 1 updated, 2 unchanged, got ' + [m.addedCount, m.updatedCount, m.unchangedCount]);
assert(m.rows.length === 5, 'no rows lost, no duplicates: 5 rows, got ' + m.rows.length);
const nru1 = m.rows.find((r) => r.equipName === 'Rooftop Unit 1');
assert(JSON.stringify(nru1.pointsRaw).indexOf('75 F') !== -1 && nru1.pointsRaw['Supply Fan Status'] === 'On', 'CSV-owned pointsRaw updated');
assert(nru1.notes === 'user note' && nru1.editedAt === 'T1' && nru1.existingSchedule.startStr === '7:00', 'notes, editedAt, existingSchedule kept');
assert(nru1.custom_col_1 === 'custom' && nru1.serial === 'SN-1', 'custom column and physical attribute kept');
assert(m.rows.find((r) => r.equipName === 'Rooftop Unit 2') !== undefined, 'equipment missing from the newer CSV is never deleted');
assert(m.edits && m.edits['k::x'] === 'kept', 'stored data.edits survive the merge');
// partial CSV (one point only): keeps every stored point, never downgrades category
const partial = importCsv([P1 + ',Rooftop Unit 1,Airflow,500 cfm,BAI']);
partial[0].category = 'other';
const beforeCat = m.rows.find((r) => r.equipName === 'Rooftop Unit 1').category;
const beforePts = Object.keys(m.rows.find((r) => r.equipName === 'Rooftop Unit 1').pointsRaw).length;
m = sandbox.emMergeIntoMatrix(m, partial);
const pru1 = m.rows.find((r) => r.equipName === 'Rooftop Unit 1');
assert(Object.keys(pru1.pointsRaw).length === beforePts + 1 && pru1.pointsRaw['Zone Temp'] === '75 F' && pru1.pointsRaw['Airflow'] === '500 cfm', 'partial CSV adds its point and keeps all stored points');
assert(pru1.category === beforeCat, 'partial CSV never changes category (no downgrade to other)');
assert(m.updatedCount === 1 && m.rows.length === 5, 'partial CSV: 1 updated, no rows added or lost');
// ambiguity: same id twice inside one import is reported, not silently merged
const dup = importCsv([P1 + ',Rooftop Unit 9,Zone Temp,1 F,BAI']);
m = sandbox.emMergeIntoMatrix(m, dup.concat(dup));
assert(m.addedCount === 1 && m.ambiguousCount === 1, 'same id twice in one import: 1 added, 1 ambiguous, got ' + [m.addedCount, m.ambiguousCount]);

// ── 7b. Point totals count raw CSV points, never mapper alias keys ──────────────────────────
const aliasRow = { id: 'a', category: 'ahu', pointsRaw: { 'OA Temp': '50', 'Zone Status': 'On' }, points: { 'OA Temp': '50', 'Zone Status': 'On', outdoorAirTemp: '50', zoneStatus: 'On' }, checks: {} };
assert(sandbox.emRowPointCount(aliasRow) === 2, 'alias keys are not counted: 2 raw points, got ' + sandbox.emRowPointCount(aliasRow));
assert(sandbox.emRowPointCount({ points: { a: 1, b: 2, c: 3 } }) === 3, 'older rows without pointsRaw fall back to points');
const beforeTotal = sandbox.emPointTotal([aliasRow]).total;
const grown = JSON.parse(JSON.stringify(aliasRow));
grown.points.zoneTemperature = '70';
assert(sandbox.emPointTotal([grown]).total === beforeTotal, 'Audit total unchanged when only alias keys are added to points');

// ── 6. Export CSV column defs include the imported schedule text (Raw View / Export CSV) ─────
const colDefs = sandbox.emGetColDefs(FIXTURE_PID);
const eschCol = colDefs.find((d) => d.key === 'existingScheduleText');
assert(!!eschCol, 'emGetColDefs includes an existingScheduleText column for the Equipment Matrix export');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
