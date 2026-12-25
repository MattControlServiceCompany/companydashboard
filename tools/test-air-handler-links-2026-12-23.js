// tools/test-air-handler-links-2026-12-23.js - the air handler of each terminal unit (app/air-source.js, the one owner): a confirmed link by ROW ID,
// with or without Air Source points, the same tag in two buildings, the Excel column of VAV Check, and the import plan (new, changed, equal, no unit).
// Node only, no browser, no network, nothing is written. SYNTHETIC rows only ("Test Building 1"). Run: node tools/test-air-handler-links-2026-12-23.js
'use strict';
const fs = require('fs');
const path = require('path');
const AirSource = require('../app/air-source.js');
const RoomLocator = require('../app/room-locator.js');
const VavCheck = require('../app/vav-check.js');
const BasDiff = require('../app/bas-diff.js');

let pass = 0;
let fail = 0;
function check(ok, msg) {
  if (ok) pass++;
  else fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + msg);
}
function eq(actual, expected, msg) {
  check(JSON.stringify(actual) === JSON.stringify(expected), msg + ' -> ' + JSON.stringify(actual));
}

// Rows of a points list with no path: no bacnetLocation, the id is "building||unit", no Air Source points.
function plain(building, unit, category) {
  return { id: building + '||' + unit, building, equipName: unit, category: category || 'vav', points: { 'Zone Temp': 70 } };
}
const rows = [
  plain('Test Building 1', 'Room 101 - VAV-1'),
  plain('Test Building 2', 'Room 101 - VAV-1'), // the same tag in another building
  plain('Test Building 1', 'Room 102 - VAV-2'),
  plain('Test Building 1', 'AHU-1', 'ahu'),
  plain('Test Building 1', 'AHU-10', 'ahu'),
  plain('Test Building 1', 'AHU-2', 'ahu'),
  plain('Test Building 2', 'AHU-1', 'ahu'),
];
const [box1a, box1b, box2, ahu1, ahu10, ahu2, ahu1b] = rows;
const store = { v: 1, savedAt: 't0', links: { [box1a.id]: { source: 'AHU-1', basis: 'confirmed', from: 'Test list', by: 'Tester', at: '2026-12-23T10:00:00.000Z' } } };

console.log('[A. the confirmed link, by row id]');
eq(AirSource.airHandlerOf(box1a, store), { source: 'AHU-1', basis: 'confirmed', from: 'Test list', by: 'Tester', at: '2026-12-23T10:00:00.000Z' }, 'a row with a link: source, basis, from, who, when');
eq(AirSource.airHandlerOf(box1b, store), null, 'the same tag in another building has no link: not known');
eq(AirSource.airHandlerOf(box2, store), null, 'a row with no link: not known');
eq(AirSource.airHandlerOf(box1a, null), null, 'no store: not known');
check(AirSource.classify(box1a, {}, {}) === 'none', 'precondition: the row has no Air Source points, so classify says none');
eq(AirSource.airHandlerText(AirSource.airHandlerOf(box1a, store)), 'AHU-1', 'text of a known link');
eq(AirSource.airHandlerText(null), 'Not known', 'text of an unknown link');
const guessRows = [
  { id: 'g1', building: 'Test Building 1', equipName: 'VAV', category: 'vav', bacnetLocation: '/Test Site/Test Building 1/Area A', points: { 'Air Source Mode': 1 }, pointPaths: ['#vav-01-01_x'] },
  { id: 'g2', building: 'Test Building 1', equipName: 'AHU-1', category: 'ahu', bacnetLocation: '/Test Site/Test Building 1/Mech', points: { 'Air Source Mode': 1 } },
];
const guessCtx = { snaps: { '2026-12-01': { rows: { x: [] } } }, audit: null, links: null };
const guessed = AirSource.analyze(guessRows, guessCtx).byKey[AirSource.snapKey(guessRows[0])];
check(guessed.source === 'AHU-1' && guessed.basis === 'number', 'precondition: the number rule guesses AHU-1');
eq(AirSource.airHandlerOf(guessRows[0], guessCtx.links), null, 'a guess is not a link: airHandlerOf says not known');
eq(AirSource.text(guessed).text, 'Probably fed by AHU-1', 'a guess says "Probably fed by"');
eq(AirSource.text({ kind: 'terminal', source: 'AHU-1', basis: 'confirmed' }).text, 'Fed by AHU-1', 'a confirmed link says "Fed by"');
// an older link keyed by location|program is read for a row that has a location
const keyedStore = { links: { [AirSource.snapKey(guessRows[0])]: { source: 'AHU-1' } } };
eq(AirSource.airHandlerOf(guessRows[0], keyedStore).source, 'AHU-1', 'an older location|program link is read for a row with a location');
eq(AirSource.airHandlerOf(box1b, { links: { '|Room 101 - VAV-1': { source: 'AHU-1' } } }), null, 'a "|tag" key (no location) is never read: two buildings would share it');

console.log('[B. the room locator reads it]');
const found = RoomLocator.search(rows, null, 'vav-1', { snaps: null, audit: null, links: store }).groups.reduce((all, group) => all.concat(group.items), []);
const textOf = (building) => (found.filter((item) => item.building === building)[0] || {}).airText;
eq([textOf('Test Building 1'), textOf('Test Building 2')], ['Fed by AHU-1', ''], 'the row without Air Source points shows "Fed by AHU-1"; the same tag in another building shows nothing');

console.log('[C. one unit by name and building (Trend Graphs, VAV Check)]');
const inBuilding = (building) => (row) => row.building === building;
eq((AirSource.airHandlerOfUnit(rows, store, 'Room 101 - VAV-1', inBuilding('Test Building 1')) || {}).source, 'AHU-1', 'unit by name in building 1');
eq(AirSource.airHandlerOfUnit(rows, store, 'Room 101 - VAV-1', inBuilding('Test Building 2')), null, 'unit by name in building 2: not known');
eq(AirSource.airHandlerOfUnit(rows, store, 'Room 101 - VAV-1', () => true), null, 'a name that fits two rows is never guessed: not known');
eq(AirSource.airHandlerOfUnit(rows, store, 'Nobody', () => true), null, 'a name with no row: not known');
eq(AirSource.airHandlerNames(rows, inBuilding('Test Building 1')), ['AHU-1', 'AHU-2', 'AHU-10'], 'air handler names of building 1, numbers in order');
eq(AirSource.airHandlerNames(rows, inBuilding('Test Building 2')), ['AHU-1'], 'air handler names of building 2');

console.log('[D. the btAirLinkOf of Trend Graphs uses the same owner]');
const trendSource = fs.readFileSync(path.join(__dirname, '..', 'app', 'bas-trends.js'), 'utf8');
function grab(name) {
  const start = trendSource.indexOf('function ' + name + '(');
  let depth = 0;
  let at = trendSource.indexOf('{', start);
  for (; at < trendSource.length; at++) {
    if (trendSource[at] === '{') depth++;
    else if (trendSource[at] === '}' && --depth === 0) break;
  }
  return trendSource.slice(start, at + 1);
}
const trendApi = new Function('AirSource', 'BasDiff', ['btNormalize', 'btMatchBuildingName', 'btBuildingNamesMatch', 'btAirLinkOf'].map(grab).join('\n') + '\nreturn btAirLinkOf;')(AirSource, BasDiff);
eq(trendApi(rows, { links: store }, 'Room 101 - VAV-1', ['Test Building 1']), { known: true, source: 'AHU-1' }, 'Trend Graphs: the box of building 1 is known by its row id link');
eq(trendApi(rows, { links: store }, 'Room 101 - VAV-1', ['Test Building 2']), { known: false, source: '' }, 'Trend Graphs: the same tag in building 2 is not known');

console.log('[E. save: withLinks]');
const saved = AirSource.withLinks(store, { [box2.id]: { source: 'AHU-2', from: 'Chosen in the Checklist' } }, 'Tester Two', '2026-12-23T11:00:00.000Z');
eq(Object.keys(saved.links).sort(), [box1a.id, box2.id].sort(), 'the new link is added, the old one stays');
eq(saved.links[box2.id], { source: 'AHU-2', basis: 'confirmed', from: 'Chosen in the Checklist', by: 'Tester Two', at: '2026-12-23T11:00:00.000Z' }, 'the new link holds who, when and where from');
check(saved.v === 1 && !('savedAt' in saved), 'the store has a version; the time is on each link only (one time for the full record would clash each time two users save)');
check(Object.keys(store.links).length === 1, 'the old store value is not changed');
eq(Object.keys(AirSource.withLinks(saved, { [box1a.id]: null }, 'x', 't').links), [box2.id], 'a null change clears one link');

console.log('[F. read the import table]');
const header = ['project', 'building', 'area', 'unit', 'row_id', 'air_handler', 'air_handler_site_name', 'source_kind'];
const read = AirSource.readImportRows([header, ['T', 'Test Building 1', 'A', 'Room 101 - VAV-1', box1a.id, 'AHU 1', 'AHU-1', 'x'], ['', '', '', '', '', '', '', ''], ['T', 'Test Building 1', 'A', 'Room 102 - VAV-2', '', 'AHU-2', '', 'x']]);
eq(read.lines, [{ project: 'T', rowId: box1a.id, building: 'Test Building 1', unit: 'Room 101 - VAV-1', source: 'AHU-1' }, { project: 'T', rowId: '', building: 'Test Building 1', unit: 'Room 102 - VAV-2', source: 'AHU-2' }], 'lines: the site name is preferred, then air_handler; a blank line is skipped');
check(/air_handler/.test(AirSource.readImportRows([['unit', 'building']]).error), 'no air handler column: an error');
check(/row_id/.test(AirSource.readImportRows([['air_handler', 'note']]).error), 'no row_id and no building + unit columns: an error');
check(AirSource.readImportRows([]).error === 'The file is empty.', 'an empty file: an error');
eq(AirSource.readImportRows([['Air Handler', 'Row ID'], ['AHU-2', 'x']]).lines[0], { project: '', rowId: 'x', building: '', unit: '', source: 'AHU-2' }, 'header names are read without case and spaces');

console.log('[G. the import plan]');
const incoming = [
  { rowId: box1a.id, building: 'Test Building 1', unit: 'Room 101 - VAV-1', source: 'AHU-1' }, // equal
  { rowId: box1b.id, building: '', unit: '', source: 'AHU-1' }, // new, by row id
  { rowId: '', building: 'Test Building 1', unit: 'Room 102 - VAV-2', source: 'AHU-3' }, // new, by building and unit; AHU-3 is not in the points list
  { rowId: 'Test Building 9||Room 1 - VAV-9', building: 'Test Building 9', unit: 'Room 1 - VAV-9', source: 'AHU-1' }, // no unit
  { rowId: '', building: 'Test Building 1', unit: '', source: 'AHU-1' }, // no row id, no unit
  { rowId: ahu2.id, building: '', unit: '', source: 'AHU-2' }, // a unit that names itself as its air handler
  { rowId: box2.id, project: 'Test Project B', source: 'AHU-1' }, // a line of another project
  { rowId: box2.id, building: '', unit: '', source: '' }, // no air handler named
];
const planA = AirSource.planImport(rows, store, incoming, 'Import: test.csv', 'Test Project A');
eq([planA.added.length, planA.changed.length, planA.same.length, planA.unmatched.length], [2, 0, 1, 5], 'plan 1: 2 new, 0 changed, 1 equal, 5 lines that match no unit');
eq(planA.unmatched.map((item) => item.reason), ['No unit of the points list matches', 'No unit of the points list matches', 'A unit is not its own air handler', 'This line is for the project Test Project B', 'No air handler named in this line'], 'plan 1: every unmatched line has its reason');
eq(Object.keys(planA.changes).sort(), [box1b.id, box2.id].sort(), 'plan 1: only the new lines are changes (an equal line is not written again)');
eq(planA.changes[box1b.id], { source: 'AHU-1', from: 'Import: test.csv' }, 'plan 1: a change holds the source and where it came from');
eq(planA.notInBuilding.map((item) => item.source), ['AHU-3'], 'plan 1: an air handler that is not in the points list of its building is listed');
const stored2 = AirSource.withLinks(store, planA.changes, 'x', 't');
const planB = AirSource.planImport(rows, stored2, [{ rowId: box1a.id, source: 'AHU-2' }, { rowId: box1b.id, source: 'AHU-1' }, { rowId: box1b.id, source: 'AHU-2' }, { rowId: box2.id, source: 'AHU-3' }, { rowId: box2.id, source: 'AHU-3' }], 'Import: second.csv');
eq(planB.changed.map((item) => [item.row.id, item.was, item.source]), [[box1a.id, 'AHU-1', 'AHU-2']], 'plan 2: a changed link shows the old and the new value');
eq(planB.same.length + planB.added.length, 2, 'plan 2: one equal line, one new line (a repeated identical line counts once)');
eq(planB.unmatched.map((item) => item.reason), ['The file names this unit twice with different air handlers'], 'plan 2: a second, different air handler for the same unit is listed, not applied');
check(AirSource.airHandlerOf(box1a, stored2).source === 'AHU-1', 'planning an import writes nothing: the stored link is still AHU-1');
const ambiguous = AirSource.planImport(rows, null, [{ rowId: '', building: 'Test Building 1', unit: 'Room 101 - VAV-1', source: 'AHU-1' }, { rowId: '', building: '', unit: 'Room 101 - VAV-1', source: 'AHU-1' }], 't');
eq(ambiguous.added.length + ambiguous.same.length, 1, 'a building and unit that name one row is matched; a unit name alone with no building is not');
eq(ambiguous.unmatched.map((item) => item.reason), ['No unit of the points list matches'], 'a line with no building and no row id is not matched');

console.log('[H. the VAV Check Excel column]');
const evaluated = { boxes: [{ key: 'k', location: '/L', program: 'P', checks: {}, trend: null, result: 'pass' }] };
VavCheck.CHECK_ORDER.forEach((name) => (evaluated.boxes[0].checks[name] = { state: 'PASS', value: 'v' }));
const without = VavCheck.exportRows(evaluated);
check(without.headers[without.headers.length - 1] === 'Trends', 'with no air handler set the sheet is unchanged (last column Trends)');
evaluated.boxes[0].airHandler = 'AHU-1';
const withAir = VavCheck.exportRows(evaluated);
eq([withAir.headers[withAir.headers.length - 1], withAir.rows[0][withAir.rows[0].length - 1], withAir.widths.length === withAir.headers.length], ['Air handler', 'AHU-1', true], 'with an air handler set the last column is Air handler');

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
