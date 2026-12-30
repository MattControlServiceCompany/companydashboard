// tools/test-bas-backup-2026-12-23.js - the import of a WebCTRL full backup into the Equipment Matrix (app/bas-backup.js, backlog 21142d60). Node only.
// SYNTHETIC data only ("Test Building 1", "Room 101 - VAV-1"): units as units.jsonl holds them, rows as the matrix holds them.
//   A the building map (equal names, then the name)          B the match and the review counts (one row, several rows, not in the matrix, not in the backup)
//   C areas: only an EMPTY path is filled                    D air handlers: new, changed (unticked), equal, two candidates, not in the building
//   E the record (other server kept, equal on a second import) F a second import changes nothing   G the later CSV import gives no second row
//   H the facts of a row (date and server)
// PLANT=1 plants one wrong value (a matrix row that already holds another path, and a wrong expected count): the checks must fail.
// Run: node tools/test-bas-backup-2026-12-23.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const AirSource = require('../app/air-source.js');
const BasDiff = require('../app/bas-diff.js');
const BasBackup = require('../app/bas-backup.js');

const PLANT = process.env.PLANT === '1';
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

// The real btNormalize and btMatchBuildingName of app/bas-trends.js (the text of the two functions, run in a Function).
const trendSource = fs.readFileSync(path.join(__dirname, '..', 'app', 'bas-trends.js'), 'utf8');
function grab(name) {
  const start = trendSource.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('missing function ' + name);
  let depth = 0;
  let k = trendSource.indexOf('{', start);
  for (; k < trendSource.length; k++) {
    if (trendSource[k] === '{') depth++;
    else if (trendSource[k] === '}' && --depth === 0) break;
  }
  return trendSource.slice(start, k + 1);
}
const matchName = new Function(grab('btNormalize') + '\n' + grab('btMatchBuildingName') + '\nreturn btMatchBuildingName;')();

// ---- synthetic backup units (the lines of units.jsonl) and matrix rows
const SITE = 'Test Site';
const unit = (building, area, room, extra) =>
  Object.assign(
    { id: 1, ref: '#' + room.toLowerCase().replace(/[^a-z0-9]+/g, '_'), name: room, area: room.split(' - ')[0], tag: room.split(' - ')[1] || room, path: [SITE, building].concat(area ? [area] : []), program: 'prog_a', site: SITE, building, device: 'link1', notes: '', controller: '#ctl_1', airHandlers: [], airHandlerAgree: true, occupancySources: [], ownCount: 10 },
    extra || {}
  );
const B1 = 'TST Test Building 1'; // the backup name of the building (a code in front)
const B2 = 'TST Test Building 9'; // a building that is not in the project
const units = [
  unit(B1, 'First Floor', 'Room 101 - VAV-1', { program: 'prog_a', airHandlers: [{ ref: '#ahu_1', name: 'AHU-1' }] }), // new link
  unit(B1, 'First Floor', 'Room 102 - VAV-2', { airHandlers: [{ ref: '#ahu_1', name: 'AHU-1' }], notes: 'Test note' }), // the row has another link: changed
  unit(B1, 'First Floor', 'Room 103 - VAV-3', { airHandlers: [{ ref: '#ahu_1', name: 'AHU-1' }, { ref: '#ahu_2', name: 'AHU-2' }], airHandlerAgree: false }), // two candidates
  unit(B1, 'First Floor', 'Room 104 - VAV-4', { airHandlers: [{ ref: '#ahu_7', name: 'AHU-7' }] }), // an air handler that the matrix building does not have
  unit(B1, '', 'AHU-1', { program: 'prog_b', occupancySources: [{ unit: '#lighting_1', point: 'occ' }] }),
  unit(B1, 'First Floor', 'Room 105 - VAV-5', { airHandlers: [{ ref: '#ahu_1', name: 'AHU-1' }] }), // its row already holds this link: equal
  unit(B1, 'First Floor', 'Room 110 - VAV-10', { ref: '#vav_10_a' }), // the name is twice in the building: settled by the area
  unit(B1, 'Second Floor', 'Room 110 - VAV-10', { ref: '#vav_10_b' }),
  unit(B1, 'First Floor', 'Room 120 - VAV-20', { ref: '#vav_20_a' }), // twice, and the rows have no path: listed, never picked
  unit(B1, 'Second Floor', 'Room 120 - VAV-20', { ref: '#vav_20_b' }),
  unit(B1, 'First Floor', 'Room 200 - VAV-30'), // not in the matrix
  unit(B1, 'First Floor', 'Room 106 - VAV-6'), // its row holds another path
  unit(B2, 'Ground', 'Room 900 - VAV-9'),
  unit(B2, 'Ground', 'Room 901 - VAV-9'),
  unit('', '', 'Site Unit', { path: [SITE] }), // directly under the site
  unit(B1, 'First Floor', 'Lighting 1', { ref: '#lighting_1' }),
];
const row = (building, name, extra) => Object.assign({ id: building + '||' + name, building, equipName: name, category: name.indexOf('AHU') === 0 ? 'ahu' : 'vav', bacnetLocation: '', points: {}, pointsRaw: {}, schema: 2 }, extra || {});
const M1 = 'Test Building 1';
const makeRows = () => [
  row(M1, 'Room 101 - VAV-1'),
  row(M1, 'Room 102 - VAV-2'),
  row(M1, 'Room 103 - VAV-3'),
  row(M1, 'Room 104 - VAV-4'),
  row(M1, 'AHU-1'),
  row(M1, 'AHU-2'),
  row(M1, 'Room 105 - VAV-5'),
  row(M1, 'Room 110 - VAV-10', { bacnetLocation: '/' + SITE + '/' + B1 + '/First Floor' }),
  row(M1, 'Room 110 - VAV-10', { id: M1 + '||Room 110 - VAV-10||@x', bacnetLocation: '/' + SITE + '/' + B1 + '/Second Floor' }),
  row(M1, 'Room 120 - VAV-20'),
  row(M1, 'Room 120 - VAV-20', { id: M1 + '||Room 120 - VAV-20||@y' }),
  row(M1, 'Room 300 - VAV-40'), // not in the backup
  row(M1, 'Room 106 - VAV-6', { bacnetLocation: PLANT ? '/' + SITE + '/' + B1 + '/First Floor' : '/Other Site/Other Building/Other Area' }),
  row(M1, 'Lighting 1'),
  row('Test Building 2', 'Room 101 - VAV-1'),
  row('Test Building 2', 'Room 777 - VAV-7'),
];
const rows = makeRows();
const airStore = { v: 1, links: { [M1 + '||Room 102 - VAV-2']: { source: 'AHU-2', basis: 'confirmed', from: 'Chosen', by: 'Tester', at: 't' }, [M1 + '||Room 105 - VAV-5']: { source: 'AHU-1', basis: 'confirmed', from: 'Chosen', by: 'Tester', at: 't' } } };
const header = { server: 'test_server_one', backupDate: '2026-12-01', backupLocal: '2026-12-01 05:15:17 CST' };
const FROM = 'WebCTRL backup of December 1, 2026';

console.log('[A. the building map]');
// the matrix has "Test Building 1" with 12 of the 14 names; "Test Building 2" shares one name only
const proposal = BasBackup.proposeBuildingMap(units, rows, { matchName });
eq(proposal.map[B1], M1, 'the backup building goes to the matrix building that holds the most equal unit names');
eq(proposal.how[B1], 'names', 'it says why: equal names');
check(proposal.map[B2] === '' && proposal.map[''] === '', 'a building with no equal name and no similar name is "Not in this project"; the unit under the site has no building');
const byName = BasBackup.proposeBuildingMap([unit('Test Building 3 Annex', '', 'Room 1 - VAV-1')], [row('Test Building 3', 'Room 9 - VAV-9')], { matchName });
eq(byName.map['Test Building 3 Annex'], 'Test Building 3', 'with no equal unit name the name decides (btMatchBuildingName: one name inside the other)');
const tie = BasBackup.proposeBuildingMap([unit('Backup X', '', 'Room 1 - VAV-1'), unit('Backup X', '', 'Room 2 - VAV-2')], [row('Matrix A', 'Room 1 - VAV-1'), row('Matrix A', 'Room 2 - VAV-2'), row('Matrix B', 'Room 1 - VAV-1'), row('Matrix B', 'Room 2 - VAV-2')], { matchName });
eq(tie.map['Backup X'], '', 'two matrix buildings with the same equal names: no proposal (the user chooses)');

console.log('[B. the match]');
const review = BasBackup.plan({ units, rows, buildingMap: { [B1]: M1, [B2]: '', '': '' }, airStore, fromText: FROM });
const matchedNames = review.matched.map((pair) => pair.unit.name).sort();
eq(review.matched.length, 10, 'units matched to exactly one row (' + matchedNames.join(', ') + ')');
check(review.matched.every((pair) => pair.row.building === M1 && pair.row.equipName === pair.unit.name), 'every match has the same full name in the mapped building');
eq(review.several.map((group) => [group.name, group.units.length, group.rows.length]), [['Room 120 - VAV-20', 2, 2]], 'a shared name with no equal area is listed (2 units, 2 rows), never picked');
eq(review.notInMatrix.map((one) => one.name), ['Room 200 - VAV-30'], 'a backup unit with no row is listed, not added');
eq(review.notInBackup.map((one) => one.equipName).sort(), ['AHU-2', 'Room 300 - VAV-40'], 'rows of the mapped building that the backup does not hold are listed');
eq(review.notInProject, 3, 'units of a building that is not in the project, and the unit under the site: counted, not matched');
const forty = review.matched.filter((pair) => pair.unit.name === 'Room 110 - VAV-10').map((pair) => [pair.unit.ref, pair.row.id]);
eq(forty, [['#vav_10_a', M1 + '||Room 110 - VAV-10'], ['#vav_10_b', M1 + '||Room 110 - VAV-10||@x']], 'a name that is twice is settled by an equal area (one unit and one row in that area)');
check(!rows.some((one) => one.building === B1) && review.matched.length + review.several.reduce((n, g) => n + g.units.length, 0) + review.notInMatrix.length + review.notInProject === units.length, 'no matrix row was made from a unit; every unit is counted once');
eq(BasBackup.unitLabel(units[0]), 'First Floor > Room 101 - VAV-1', 'a unit is named with its area and room');

console.log('[C. areas]');
eq(review.areas.fill.map((item) => item.row.equipName).sort(), ['AHU-1', 'Lighting 1', 'Room 101 - VAV-1', 'Room 102 - VAV-2', 'Room 103 - VAV-3', 'Room 104 - VAV-4', 'Room 105 - VAV-5'], 'rows with an empty path get the path of the backup');
eq(review.areas.equal, 2, 'rows with an equal path: counted');
eq(review.areas.different.map((item) => [item.row.equipName, item.row.bacnetLocation]), [['Room 106 - VAV-6', '/Other Site/Other Building/Other Area']], 'a row with another path is listed and not changed');
eq(review.areas.fill.find((item) => item.row.equipName === 'Room 101 - VAV-1').location, '/Test Site/TST Test Building 1/First Floor', 'the path has the form that the CSV import writes: "/Site/Building/Area"');

console.log('[D. air handlers]');
eq(review.air.added.map((item) => [item.row.equipName, item.source]), [['Room 101 - VAV-1', 'AHU-1']], 'new link');
eq(review.air.changed.map((item) => [item.row.equipName, item.was, item.source]), [['Room 102 - VAV-2', 'AHU-2', 'AHU-1']], 'changed link: old value, new value');
eq(review.air.same, 1, 'equal link: counted');
eq(review.air.two.map((item) => [item.row.equipName, item.names]), [['Room 103 - VAV-3', ['AHU-1', 'AHU-2']]], 'two candidates: listed, not set');
eq(review.air.notInBuilding.map((item) => [item.row.equipName, item.source]), [['Room 104 - VAV-4', 'AHU-7']], 'an air handler that is not an air handler of the matrix building is listed, not set');
eq(Object.keys(BasBackup.airChangesToSave(review, {})), [M1 + '||Room 101 - VAV-1'], 'by default only the new link is saved: a changed link is unticked');
eq(Object.keys(BasBackup.airChangesToSave(review, { [M1 + '||Room 102 - VAV-2']: true })).sort(), [M1 + '||Room 101 - VAV-1', M1 + '||Room 102 - VAV-2'], 'a ticked changed link is saved too');
eq(BasBackup.airChangesToSave(review, {})[M1 + '||Room 101 - VAV-1'], { source: 'AHU-1', from: FROM }, 'the link says where it came from: "WebCTRL backup of <date>"');

console.log('[E. the record]');
const when = '2026-12-23T12:00:00.000Z';
const args = { header, file: 'test_site_20261201_0500_full.zip', now: when, by: 'Tester', buildingMap: { [B1]: M1, [B2]: '' }, review, unitNames: { '#lighting_1': 'Lighting 1' }, pictureCounts: { '#room_101_vav_1': { graphic: 3, program: 1 } } };
const record = BasBackup.withBackup(null, args);
const server = record.servers.test_server_one;
eq([record.v, server.backupDate, server.file, Object.keys(server.units).length], [1, '2026-12-01', 'test_site_20261201_0500_full.zip', 10], 'the record: version, backup date, file, units');
eq(server.units[M1 + '||Room 101 - VAV-1'], { ref: '#room_101_vav_1', program: 0, controller: 0, graphics: 3, logic: 1 }, 'a unit: reference, program index, controller index, picture counts');
eq(server.units[M1 + '||AHU-1'].occupancy, ['Lighting 1'], 'occupancy sensor units are named');
eq(server.units[M1 + '||Room 102 - VAV-2'].notes, 'Test note', 'notes are kept');
check(JSON.stringify(server.units).indexOf('Room 200') === -1, 'a unit that is not in the matrix is not in the record');
const other = { v: 1, servers: { test_server_two: { backupDate: '2026-11-01', units: { x: { ref: '#x' } } } } };
const both = BasBackup.withBackup(other, args);
eq(both.servers.test_server_two, other.servers.test_server_two, 'the record of another server is not touched');
check(BasBackup.sameFacts(record, BasBackup.withBackup(record, Object.assign({}, args, { now: '2027-01-01T00:00:00.000Z', by: 'Other' }))), 'the same backup again holds the same facts (time and user are not compared)');
check(!BasBackup.sameFacts(record, BasBackup.withBackup(record, Object.assign({}, args, { pictureCounts: {} }))), 'a different picture count is a different record');
console.log('  size of this record: ' + JSON.stringify(record).length + ' bytes for ' + Object.keys(server.units).length + ' units');

console.log('[F. a second import changes nothing]');
const stored = makeRows();
const filled = BasBackup.fillLocations(stored, review);
eq(filled, 7, 'the import fills the empty paths');
check(stored.find((one) => one.equipName === 'Room 106 - VAV-6').bacnetLocation === (PLANT ? '/Test Site/TST Test Building 1/First Floor' : '/Other Site/Other Building/Other Area'), 'a path that was in the row is still there');
check(stored.filter((one) => one.building === 'Test Building 2').every((one) => !one.bacnetLocation), 'rows of a building that was not mapped are not touched');
eq(stored.map((one) => one.id).sort(), makeRows().map((one) => one.id).sort(), 'no row was added or removed, no id changed');
let nextStore = AirSource.withLinks(airStore, BasBackup.airChangesToSave(review, {}), 'Tester', when);
const second = BasBackup.plan({ units, rows: stored, buildingMap: { [B1]: M1, [B2]: '' }, airStore: nextStore, fromText: FROM });
eq([second.areas.fill.length, second.areas.equal], [0, 9], 'second review: no path to fill, the filled paths are equal');
eq(Object.keys(BasBackup.airChangesToSave(second, {})), [], 'second review: no air handler link to save (the changed one stays unticked)');
eq(BasBackup.fillLocations(stored, second), 0, 'second import: no row changes');
check(BasBackup.sameFacts(record, BasBackup.withBackup(record, args)), 'second import: the record holds the same facts, so it is not written again');

console.log('[G. the later CSV import gives no second row]');
const sandbox = { console, window: {}, document: undefined, sget: (k, fb) => fb, sset: () => Promise.resolve(), DB: { get() {}, set() {}, isReady: () => true }, getUDBldgs: () => [], getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }), showToast() {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'lib/csv-parser.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app/equipment-matrix.js'), 'utf8'), sandbox);
const NL = String.fromCharCode(10);
const HDR = 'Location,Control Program,Name,Value,Type,COV Increment,I/O Type,Sensor/Actuator Type,Min/Max,Locked,Path';
function csvImport(csvRows, storedRows) {
  const lines = csvRows.map((r) => [r.location, r.program, 'Zone Temp', '70', 'BAI', '', '', '', '', '', '#' + r.program.replace(/\W+/g, '_') + '/zt'].join(','));
  const parsed = sandbox.csvParseText([HDR].concat(lines).join(NL));
  const maps = [sandbox.emExtractEquipmentGroups(parsed.slice(1), sandbox.emDetectColMap(parsed[0]), storedRows, true)];
  const finals = sandbox.emFinalizeGroupKeys(maps, storedRows);
  const out = [];
  finals[0].forEach((g, k) => out.push(sandbox.emGroupToMatrixRow(k, g)));
  return sandbox.emMergeIntoMatrix({ rows: JSON.parse(JSON.stringify(storedRows)), buildings: [] }, out);
}
// The matrix building equals the building of the path (a matrix made from a points list with paths): the same unit is not made again.
const sameNameUnits = [unit('Test Building 1', 'First Floor', 'Room 101 - VAV-1'), unit('Test Building 1', 'First Floor', 'Room 102 - VAV-2'), unit('Test Building 1', 'Second Floor', 'Room 103 - VAV-3'), unit('Test Building 1', '', 'AHU-1')];
const sameRows = ['Room 101 - VAV-1', 'Room 102 - VAV-2', 'Room 103 - VAV-3', 'AHU-1'].map((name) => row('Test Building 1', name));
const sameReview = BasBackup.plan({ units: sameNameUnits, rows: sameRows, buildingMap: { 'Test Building 1': 'Test Building 1' }, airStore: null, fromText: FROM });
BasBackup.fillLocations(sameRows, sameReview);
const csvRows = sameNameUnits.map((one) => ({ location: BasBackup.unitLocation(one), program: one.name }));
const afterFill = csvImport(csvRows, sameRows);
eq([afterFill.addedCount, afterFill.rows.length], [0, 4], 'the same CSV after the paths are filled: 0 rows added, still 4 rows (its points are merged into the rows)');
const sameBefore = csvImport(csvRows, ['Room 101 - VAV-1', 'Room 102 - VAV-2', 'Room 103 - VAV-3', 'AHU-1'].map((name) => row('Test Building 1', name)));
eq([sameBefore.addedCount, sameBefore.rows.length], [0, 4], 'for comparison, the same CSV before the paths are filled: 0 rows added');
// A row that already holds the WebCTRL reference name of a unit is that unit: a name with another spelling is not listed as missing, and a name on two units is settled.
const refUnits = [unit('Test Building 1', 'First Floor', 'Mechnical Room - AHU-1'), unit('Test Building 1', 'First Floor', 'Room 9 - VAV-9'), unit('Test Building 1', 'First Floor', 'Room 9 - VAV-9')];
refUnits.forEach((one, index) => { one.ref = '#synthetic_unit_' + index; });
const refRows = () => refUnits.map((one, index) => row('Test Building 1', index ? one.name : 'Mechanical Room - AHU-1', { id: 'ref-row-' + index, serverName: 'test_server_one', unitRef: one.ref }));
const planOfRefs = (server) => BasBackup.plan({ units: refUnits, rows: refRows(), buildingMap: { 'Test Building 1': 'Test Building 1' }, airStore: null, fromText: FROM, server });
const joinedByRef = planOfRefs('test_server_one');
eq([joinedByRef.matched.length, joinedByRef.several.length, joinedByRef.notInMatrix.length, joinedByRef.notInBackup.length], [3, 0, 0, 0], 'rows that hold the reference name of their unit are matched, with another spelling or with a shared name');
check(joinedByRef.matched.every((pair) => pair.row.unitRef === pair.unit.ref), 'each of them is matched to the unit of its reference name');
const otherServer = planOfRefs('test_server_two');
eq([otherServer.matched.length, otherServer.notInMatrix.length, otherServer.notInBackup.length], [0, 1, 1], 'a reference name of another server joins nothing');
// The matrix building has another name than the building of the path (a map was needed): the CSV makes new rows with and without the filled paths. The fill changes nothing here.
const mapRows = () => ['Room 101 - VAV-1', 'Room 102 - VAV-2'].map((name) => row('Short Name', name));
const mapUnits = [unit('TST Long Name', 'First Floor', 'Room 101 - VAV-1'), unit('TST Long Name', 'First Floor', 'Room 102 - VAV-2')];
const mapStored = mapRows();
BasBackup.fillLocations(mapStored, BasBackup.plan({ units: mapUnits, rows: mapStored, buildingMap: { 'TST Long Name': 'Short Name' }, airStore: null, fromText: FROM }));
const mapCsv = mapUnits.map((one) => ({ location: BasBackup.unitLocation(one), program: one.name }));
const withPaths = csvImport(mapCsv, mapStored);
const withoutPaths = csvImport(mapCsv, mapRows());
eq([withPaths.addedCount, withoutPaths.addedCount], [2, 2], 'matrix building named differently from the path: the CSV adds the same 2 rows with and without the filled paths (the fill is not the cause)');
// A unit whose name is on two paths: the CSV gives each path one row (the one that holds the path keeps its id).
const twinStored = [row('Test Building 1', 'Room 110 - VAV-10', { bacnetLocation: '/Test Site/Test Building 1/First Floor' }), row('Test Building 1', 'Room 110 - VAV-10', { id: 'Test Building 1||Room 110 - VAV-10||@/Test Site/Test Building 1/Second Floor', bacnetLocation: '/Test Site/Test Building 1/Second Floor' })];
const twin = csvImport([{ location: '/Test Site/Test Building 1/First Floor', program: 'Room 110 - VAV-10' }, { location: '/Test Site/Test Building 1/Second Floor', program: 'Room 110 - VAV-10' }], twinStored);
eq([twin.addedCount, twin.rows.length], [0, 2], 'a name on two paths: the CSV adds no row');

console.log('[H. the facts of a row]');
const facts = BasBackup.factsOf(both, M1 + '||Room 101 - VAV-1');
eq([facts.server, facts.backupDate, facts.dateText, facts.program, facts.controller, facts.graphics, facts.logic], ['test_server_one', '2026-12-01', 'December 1, 2026', 'prog_a', '#ctl_1', 3, 1], 'facts: server, date, program, controller, picture counts');
eq(BasBackup.factsOf(both, 'no such row'), null, 'a row that no backup holds has no facts');
eq(BasBackup.dateOfFileName('test_x_20261201_0500_full.zip'), '2026-12-01', 'the date of a backup file name');
check(BasBackup.isImported(both, 'test_site_20261201_0500_full.zip') && !BasBackup.isImported(both, 'test_site_20270101_0500_full.zip'), 'a backup file is "imported" only when the record holds it');

console.log('[H2. several servers]');
const NE1 = 'test_site_20261201_0500_full.zip';
eq([BasBackup.serverOfFileName('test_site_20261201_0500_full.zip'), BasBackup.serverOfFileName('copy of a file.zip'), BasBackup.serverOfFileName(null)], ['test_site', '', ''], 'the server in the name of a backup file');
const named = BasBackup.withBackup(both, Object.assign({}, args, { header: Object.assign({}, header, { server: 'test_site', backupDate: '2026-12-28' }), file: 'test_site_20261228_1029_full.zip' }));
eq(Object.keys(named.servers).sort(), Object.keys(both.servers).filter((name) => name !== 'test_server_one').concat('test_site').sort(), 'a server that was saved under another name is replaced by its newer backup; the other server stays');
const fileOf = (name) => ({ name: name, mtime: 1 });
const waits = (names, rec, otherRecords) => { const file = BasBackup.waitingFile(names.map(fileOf), rec, otherRecords); return file && file.name; };
const oneServer = BasBackup.withBackup(null, args);
eq(waits([NE1, 'test_other_20261228_1205_full.zip'], null), 'test_other_20261228_1205_full.zip', 'a project with no record: the newest file waits');
eq(waits([NE1], null, [oneServer]), null, 'a project with no record: the backup of a server that another project holds does not wait here');
eq(waits([NE1, 'test_other_20261228_1205_full.zip'], null, [oneServer]), 'test_other_20261228_1205_full.zip', 'a project with no record: the backup of a server that no project holds waits');
eq(waits([NE1, 'test_other_20261228_1205_full.zip'], oneServer), null, 'a newer file of ANOTHER server does not wait in a project that holds this server');
eq(waits([NE1, 'test_site_20261228_1029_full.zip', 'test_other_20261229_1205_full.zip'], oneServer), 'test_site_20261228_1029_full.zip', 'a newer file of the same server waits');
eq(waits(['test_site_20261101_0500_full.zip'], oneServer), null, 'an older file of the same server does not wait');

console.log('[I. the trend points of WebCTRL]');
// trend-points.csv as the reader serves it, split into a table (the site reads it with csvParseText). SYNTHETIC points.
const trendTable = [
  ['tid', 'unit_ref', 'point_path', 'source_property', 'oldest_sample', 'newest_sample', 'record_count'],
  ['1', '#room_101_vav_1', 'zone_temp/trend_log', '', '2026-10-01 00:00:00.00', '2026-11-01 08:00:00.00', '1200'],
  ['2', '#room_101_vav_1', 'airflow/trend_log', '', '2026-10-01 00:00:00.00', '2026-10-20 12:00:00.00', '300'],
  ['3', '#room_101_vav_1', 'occupancy_sensor_trend', '', '2026-10-31 00:00:00.00', '2026-10-31 00:00:00.00', '1'],
  ['4', '#room_102_vav_2', 'zone_temp/trend_log', '', '2026-11-01 00:00:00.00', '2026-12-01 00:00:00.00', '40'],
  ['5', '#nobody', 'x/trend_log', '', '2026-11-01 00:00:00.00', '2026-12-01 00:00:00.00', '2'],
].filter((cells, i) => !(PLANT && i === 3));
const trendPoints = BasBackup.parseTrendPoints(trendTable);
eq(trendPoints.length, 5, 'every row of trend-points.csv is read (internal trends too)');
const trendCounts = BasBackup.trendCountsOf(trendPoints);
eq([trendCounts['#room_101_vav_1'], trendCounts['#room_102_vav_2'], trendCounts['#nobody']], [3, 1, 1], 'the count of trend points of each unit');
const withTrends = BasBackup.withBackup(null, Object.assign({}, args, { trendCounts }));
const trendUnits = withTrends.servers.test_server_one.units;
eq([trendUnits[M1 + '||Room 101 - VAV-1'].trendPoints, trendUnits[M1 + '||Room 102 - VAV-2'].trendPoints, trendUnits[M1 + '||AHU-1'].trendPoints], [3, 1, 0], 'the record holds the count of each matched unit (0 when the backup has none); the list is not in it');
check(JSON.stringify(withTrends).indexOf('zone_temp') === -1, 'no name of a trend point is saved in the record');
eq(BasBackup.factsOf(withTrends, M1 + '||Room 101 - VAV-1').trendPoints, 3, 'facts: the count of trend points');
eq(BasBackup.factsOf(record, M1 + '||Room 101 - VAV-1').trendPoints, null, 'a record imported before the counts has no count (null, not 0)');
const textCounts = JSON.parse(JSON.stringify(withTrends));
Object.values(textCounts.servers).forEach((server) => Object.values(server.units).forEach((unit) => Object.assign(unit, { trendPoints: '<img src=x>', graphics: '<img src=x>', logic: '<img src=x>' })));
const textFacts = BasBackup.factsOf(textCounts, M1 + '||Room 101 - VAV-1');
eq([textFacts.trendPoints, textFacts.graphics, textFacts.logic], [0, 0, 0], 'a text in place of a count never reaches the page (the counts are numbers)');
check(!BasBackup.sameFacts(record, withTrends), 'the same backup imported again with the counts is not the same record (Import is offered)');
check(BasBackup.sameFacts(withTrends, BasBackup.withBackup(withTrends, Object.assign({}, args, { trendCounts, now: '2027-01-01T00:00:00.000Z' }))), 'then the counts are equal and nothing is offered');
const list = BasBackup.trendListOf(trendPoints, '#room_101_vav_1', '2026-12-01');
eq(list.map((one) => one.name), ['airflow/trend_log', 'occupancy_sensor_trend', 'zone_temp/trend_log'], 'the list is sorted by name and holds the internal trend too');
eq(list.map((one) => one.staleSince), ['2026-10-20', '2026-10-31', ''], 'a point with no sample for more than 30 days before the backup date is marked (31 days: marked; 30 days: not)');
global._escHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); // the page's escape function
const html = BasBackup.trendListHtml(list);
eq([html.match(/data-bk-trend-row/g).length, /No new sample since October 20, 2026/.test(html), /No new sample since October 31, 2026/.test(html)], [3, true, true], 'the list shows one line for each point and the mark');
const linesOf = (count) => BasBackup.viewLines('test_server_one', '#room"1', 'December 1, 2026', count);
check(/data-bk-view="trends"/.test(linesOf(3)) && !/data-bk-view="trends"/.test(linesOf(0)) && /data-bk-view="trends"/.test(linesOf(null)), 'the link "Show the list" of the trend points is there when the unit has points or when the record does not hold the count');
eq([linesOf(3).match(/data-bk-view="([a-z]+)"/g).length, linesOf(3).match(/backup of December 1, 2026/g).length, /data-bk-ref="#room&quot;1"/.test(linesOf(3))], [7, 7, true], 'a unit has seven views; each line says the backup date; the reference is escaped');

console.log('[J. the settings, the compare list and the operator changes]');
// SYNTHETIC settings. The pack holds only the values that someone changed on the unit ("saved"); the rest is the value of the program ("default").
eq([BasBackup.settingOfKey('airflow/flow_tab/max_cool').group, BasBackup.settingOfKey('setpt/setpoints/occupied_heating').group, BasBackup.settingOfKey('x/other/max_cool'), BasBackup.settingOfKey('max_cool')], ['airflow', 'temperature', null, null], 'a setting is known by its last name and its block name, not by the first name of the key');
const settingsInfo = {
  saved: { 'airflow/flow_tab/max_cool': '1600', 'program/par_stamp': '1', 'zz/other': '5<b>', 'airflow/flow_tab/max_heat': '900' },
  default: { 'airflow/flow_tab/max_cool': '1500', 'airflow/flow_tab/max_heat': '900', 'airflow/flow_tab/occ_min': '300', 'setpoint/setpoints/occupied_cooling': '74', 'zz/other': '4' },
};
const table = BasBackup.settingsTable(settingsInfo);
eq(table.groups[0].rows.map((one) => [one.label, one.value, one.changed, one.programValue]), [['Cooling maximum', '1600', true, '1500'], ['Heating maximum', '900', true, '900'], ['Occupied minimum', '300', false, '300']], 'airflow rows: words of the Airflow Configuration screen; a value that is not saved is the program value; a field that neither has is left out');
eq(table.groups[1].rows.map((one) => [one.label, one.value, one.changed]), [['Occupied cooling', '74', false]], 'set point rows');
eq(table.other.map((one) => [one.key, one.value, one.programValue]), [['program/par_stamp', '1', null], ['zz/other', '5<b>', '4']], 'every other saved entry is listed under its reference name, none is left out');
const settingsPage = BasBackup.settingsHtml(table, 'prog_a');
eq([settingsPage.match(/data-bk-setting-row/g).length, /300 CFM \(program value\)/.test(settingsPage), /74 \u00B0F \(program value\)/.test(settingsPage), /5&lt;b&gt;/.test(settingsPage) && !/5<b>/.test(settingsPage)], [6, true, true, true], 'the page shows one line for each setting, the words "program value" and the unit; a value is escaped');
check(/has no setting of this group/.test(BasBackup.settingsHtml(BasBackup.settingsTable({ saved: {}, default: {} }), 'prog_x')), 'a unit with no setting of a group says so (nothing is left out silently)');

const logHead = ['Date', 'Description', 'Details', 'Location', 'Operator'];
const changes = BasBackup.changeListOf({
  location: '/Test Site/Test Building 1/First Floor/Room 101 - VAV-1',
  shared: 1,
  rows: [
    ['12/22/2025 6:54:04 AM', 'Edited Graphics', 'a changed from "1" to "2"\nb changed to "3"', '/x', 'Test Operator (top)'],
    ['1/5/2026 8:00:00 AM', 'Download Request', '', '/x', 'Test Operator (top)'],
    ['not a date', 'Edited Graphics', '', '/x', 'Test Operator (top)'],
    ['1/6/2026 9:00:00 AM', 'Acknowledged "NORMAL" alarm  from "Test Alarm"\\000d\\000a     Generation Time "Jan 5, 2026, 1:29:41\\202fPM"', '', '/x', 'Test Operator (top)'],
  ],
});
eq(changes.alarms.map((one) => one.what), ['Acknowledged "NORMAL" alarm  from "Test Alarm"\n     Generation Time "Jan 5, 2026, 1:29:41 PM"'], 'an acknowledged alarm is not in the list of changes; the codes of the log (line end, narrow space) are shown as a line end and a space');
eq([changes.events.map((one) => one.what), changes.events[1].when, changes.unread], [['Download Request', 'Edited Graphics'], 'Dec 22, 2025, 6:54 AM', 1], 'the changes are newest first, the date is in words, a row with an unreadable date is counted');
const changesPage = BasBackup.changeListHtml(changes);
check(/Alarms acknowledged or deleted \(1\)/.test(changesPage), 'the alarm records are under their own closed line with their count');
eq([changesPage.match(/data-bk-change-row/g).length, /2 records, newest first/.test(changesPage), /1 more records have a date that could not be read/.test(changesPage), /a changed from &quot;1&quot; to &quot;2&quot;\nb changed/.test(changesPage)], [3, true, true, true], 'the page shows a line for each record (2 changes, 1 alarm), their count, and the Details with the line break');
check(/2 units of the backup have the exact location/.test(BasBackup.changeListHtml({ location: '/x', shared: 2, events: [], alarms: [], unread: 0 })) && !/data-bk-change-row/.test(BasBackup.changeListHtml({ location: '/x', shared: 2, events: [], alarms: [], unread: 0 })), 'a location that two units share gives the reason and no list');
check(/holds no record/.test(BasBackup.changeListHtml({ location: '/x', shared: 1, events: [], alarms: [], unread: 0 })), 'a unit with no record says so');
eq(BasBackup.locationKey('/Test Site/Test Building 1/First Floor/Room 101 - VAV-1'), BasBackup.locationKey(' /test site/TEST building 1/First Floor/room 101 - vav-1 '), 'the key of a location ignores letter case, spaces at the ends and the form of the path (the rule of sameLocation)');

// The compare list: building 1 has 6 units of program prog_a; building 2 has 4 units (too few); building 3 has 5 units that are all equal.
const compareUnit = (building, number) => unit(building, 'First Floor', 'Room ' + (100 + number) + ' - VAV-' + number, { ref: '#c_' + building.slice(-1) + '_' + number });
const cb1 = [1, 2, 3, 4, 5, 6].map((n) => compareUnit('TST Test Building 1', n));
const cb2 = [1, 2, 3, 4].map((n) => compareUnit('TST Test Building 2', n));
const cb3 = [1, 2, 3, 4, 5].map((n) => compareUnit('TST Test Building 3', n));
const compareRecords = {};
const savedOf = (heat, cool, min, occCool) => ({ 'airflow/flow_tab/max_heat': String(heat), 'airflow/flow_tab/max_cool': String(cool), 'airflow/flow_tab/occ_min': String(min), 'setpoint/setpoints/occupied_cooling': String(occCool) });
cb1.forEach((one, i) => { compareRecords[one.ref] = { program: 'prog_a', saved: savedOf(900, 1000, 300, 74) }; });
compareRecords['#c_1_1'].saved = savedOf(1200, 1000, 0, PLANT ? 74 : 72); // heating above cooling, minimum 0, cooling 72 F
compareRecords['#c_1_2'].saved = savedOf(1000, 1000, 300, 74); // heating equal to cooling
compareRecords['#c_1_4'].saved = savedOf(900, 1000, 300, '73.99999999999999'); // rounding noise of the backup: 74, no line
compareRecords['#c_1_5'].saved = savedOf(900, '1000.0000000001', 300, '74.00');
compareRecords['#c_1_3'].saved = {}; // nothing saved: all values come from the program
cb2.forEach((one) => { compareRecords[one.ref] = { program: 'prog_a', saved: savedOf(2000, 1000, 0, 60) }; });
cb3.forEach((one) => { compareRecords[one.ref] = { program: 'prog_a', saved: savedOf(900, 1000, 300, 74) }; });
const programValues = { prog_a: { 'airflow/flow_tab/max_heat': '800', 'airflow/flow_tab/max_cool': '1000', 'airflow/flow_tab/occ_min': '300', 'setpoint/setpoints/occupied_cooling': '74' } };
const compare = BasBackup.compareSettings(cb1.concat(cb2, cb3), compareRecords, programValues);
eq(compare.groups.map((one) => [one.building, one.program, one.units]), [['TST Test Building 1', 'prog_a', 6], ['TST Test Building 3', 'prog_a', 5]], 'only a building and program with 5 units or more is compared (4 units: not)');
eq(compare.lines.map((one) => [one.unit, one.setting, one.thisUnit, one.most]), [
  ['First Floor > Room 101 - VAV-1', 'Heating maximum against cooling maximum', 'Above (1,200 CFM against 1,000 CFM)', '4 of 6 units: Below'],
  ['First Floor > Room 101 - VAV-1', 'Occupied minimum', '0 CFM', '5 of 6 units: More than 0'],
  ['First Floor > Room 101 - VAV-1', 'Occupied cooling', '72 \u00B0F', '5 of 6 units: 74 \u00B0F'],
  ['First Floor > Room 102 - VAV-2', 'Heating maximum against cooling maximum', 'Equal (1,000 CFM against 1,000 CFM)', '4 of 6 units: Below'],
], 'the lines: the value of the unit and the value of most units, with the count of units (the unit with nothing saved takes the values of its program: it is one of the units that agree)');
check(compare.lines.every((one) => !/fault|wrong|error/i.test(one.setting + one.thisUnit + one.most)), 'the lines state facts only: no word like fault, wrong or error');
eq(BasBackup.airflowRelationCounts(cb1, compareRecords, programValues, 'TST Test Building 1'), { withCooling: 6, above: 1, equal: 1, below: 4 }, 'the relation counts of one building (the unit with nothing saved: heating maximum 800 of the program is below)');
const fakeSheet = { rows: [], addRow(cells) { this.rows.push(cells); }, getRow() { return { font: null }; }, getColumn() { return {}; }, rowCount: 3 };
const fakeLib = { Workbook: function () { this.addWorksheet = () => fakeSheet; } };
BasBackup.compareWorkbook(fakeLib, compare.lines);
eq([fakeSheet.rows.length, fakeSheet.rows[0], fakeSheet.rows[1][2], fakeSheet.rows[1][4]], [5, ['Building', 'Program', 'Area and room', 'Setting', 'This unit', 'Most units'], 'First Floor > Room 101 - VAV-1', 'Above (1,200 CFM against 1,000 CFM)'], 'the Excel sheet has the same lines and columns as the window');

console.log('[K. the views of the shared files]');
// SYNTHETIC content of the stored files (tools/webctrl-backup-share.js cuts them; the page test reads them through the store).
const index = BasBackup.shareIndex({ groups: [{ id: 'g1', building: B1, refs: ['#a', '#b'] }, { id: 'g2', building: B1, refs: ['#c'] }, { id: 'g3', building: '', refs: ['#d'] }] });
eq([index.groupOf['#c'], index.groupOf['#d'], index.buildings], ['g2', 'g3', [B1, '']], 'the list of a share: the group of each unit and each building once');
const valueTable = BasBackup.allValuesTable({ 'b/two': '2', 'a/one': '1<b>' }, { 'a/one': '0', 'c/three': '' });
eq(valueTable, { rows: [{ key: 'a/one', value: '1<b>', programValue: '0' }, { key: 'b/two', value: '2', programValue: null }], program: [{ key: 'c/three', value: '' }] }, 'all values: each saved value with the value of the program, sorted; the other values of the program apart');
const valuePage = BasBackup.allValuesHtml(valueTable, 'prog_a', true);
eq([/2 values are saved on this unit/.test(valuePage), /1&lt;b&gt;/.test(valuePage) && !/1<b>/.test(valuePage), (valuePage.match(/data-bk-program-row/g) || []).length], [true, true, 1], 'the page of all values says the count, escapes a value and lists the values of the program');
check(/holds no values of the program prog_a/.test(BasBackup.allValuesHtml(BasBackup.allValuesTable({}, null), 'prog_a', false)), 'a program that the backup does not hold is said, not left out');
const linkRecords = [{ from: '#a', fromPoint: 'z/out', to: '#b', toPoint: 'in' }, { from: '#b', fromPoint: 'temp', to: '#a', toPoint: 'sat' }, { from: '#b', fromPoint: 'x', to: '#c', toPoint: 'y' }];
const linkList = BasBackup.linkListOf(linkRecords, '#a');
eq(linkList, [{ out: true, point: 'z/out', other: '#b', otherPoint: 'in' }, { out: false, point: 'sat', other: '#b', otherPoint: 'temp' }], 'the links of one unit: the two that name it, the one that starts at it first');
const linkPage = BasBackup.linkListHtml(linkList, { '#b': 'First Floor > AHU-1' }, { airHandlers: [{ ref: '#b', name: 'AHU-1' }], airHandlerAgree: false });
check(/Air handler by the network links of the backup: AHU-1 \(the links of one direction name it\)/.test(linkPage) && /2 network links between this unit/.test(linkPage) && /First Floor &gt; AHU-1/.test(linkPage), 'the page of the links names the air handler, the count and the other unit with its area');
check(/2 air handlers for this unit: AHU-1 or AHU-2\. They are listed, not set/.test(BasBackup.airHandlerText({ airHandlers: [{ name: 'AHU-1' }, { name: 'AHU-2' }] })) && /name no air handler/.test(BasBackup.airHandlerText({})), 'two candidates are listed, not set; no candidate is said');
eq(['01111100', '00000010', '00000001', '01111111', '00000000', '01010100', 'abc', null].map(BasBackup.scheduleDaysText), ['Monday to Friday', 'Saturday', 'Sunday', 'Every day', 'No day', 'Monday, Wednesday, Friday', 'abc', 'Not given'], 'the days of a schedule in words');
const oneSchedule = { name: 'Work Week', category: 'Occupancy', days: '01111100', priority: 0, transitions: [{ time: '06:00', category_value: 'Occupied' }], other: {} };
const owners = [
  { ownerType: 502, scope: '/Test Site/TST Test Building 1/First Floor', schedules: [oneSchedule] },
  { ownerType: 502, scope: '/Test Site/TST Test Building 1/First', schedules: [oneSchedule] }, // the start of the text is equal, the place is another one
  { ownerType: 7, owner: 'Office Hours', scope: '/Test Site', members: [{ ref: '#room_101_vav_1', name: 'Room 101 - VAV-1' }], schedules: [oneSchedule] },
  { ownerType: 7, owner: 'Empty Group', scope: '/Test Site', members: [{ ref: '#room_101_vav_1' }], schedules: [] },
];
const unitSchedules = BasBackup.unitSchedulesOf(owners, units[0]);
eq(unitSchedules.map((one) => one.title), ['Place /Test Site/TST Test Building 1/First Floor (this unit is at or below this place)', 'Schedule group Office Hours at /Test Site (this unit is a member)'], 'the schedules of a unit: of its place or a place above it, and of a group with this unit; a place with a name that only starts equal is not one of them');
const schedulePage = BasBackup.scheduleListHtml(BasBackup.allSchedulesOf(owners));
check((schedulePage.match(/data-bk-schedule-row/g) || []).length === 3 && /Monday to Friday/.test(schedulePage) && /06:00 Occupied/.test(schedulePage) && /This schedule group holds no schedule/.test(schedulePage), 'the list of the server shows each schedule and says when a group holds none');
const alarmRows = [
  { equipment_dbid_: 5, generation_time_: '1764500000000', to_state_: '2', short_text_: 'High <temp>', category_: 'HVAC', critical_: '1', return_time_: '1764503600000', ack_time_: '' },
  { equipment_dbid_: '5', generation_time_: '1764600000000', to_state_: '0', short_text_: 'Normal', category_: '', critical_: '0', return_time_: '1764600000000', ack_time_: '0' },
  { equipment_dbid_: 6, generation_time_: '1764700000000', to_state_: '9', short_text_: 'Other', category_: '', critical_: '0' },
];
const alarms = BasBackup.alarmListOf(alarmRows, 5);
eq(alarms.map((one) => [one.kind, one.critical, one.returned !== '', one.acknowledged]), [['Return to normal', false, false, ''], ['Alarm', true, true, '']], 'the alarms of one unit, newest first (its id as a number or as text)');
const alarmPage = BasBackup.alarmListHtml(BasBackup.alarmListOf(alarmRows, null), { 5: 'First Floor > Room 101 - VAV-1' });
check((alarmPage.match(/data-bk-alarm-row/g) || []).length === 3 && /State 9/.test(alarmPage) && /High &lt;temp&gt;/.test(alarmPage) && /Not a unit of the backup/.test(alarmPage), 'the alarms of the server name the unit; an unknown state is shown as its number; the text is escaped');
check(/holds no alarm record for this unit/.test(BasBackup.alarmListHtml([], null)), 'a unit with no alarm record says so');
const manyEvents = BasBackup.logEventsOf(Array.from({ length: 250 }, (_none, i) => ['1/' + ((i % 28) + 1) + '/2026 8:00:00 AM', 'Edited Properties', i === 7 ? 'special word' : 'x', '/Test Site/Area ' + i, 'Test Operator']));
const shownAll = BasBackup.otherChangesShown(manyEvents, '');
const shownOne = BasBackup.otherChangesShown(manyEvents, ' SPECIAL ');
eq([shownAll.shown.length, shownAll.matched, shownOne.shown.length, shownOne.matched], [200, 250, 1, 1], 'the changes at no single unit: at most 200 are shown and the full count is said; the filter finds a word of the details');
const otherTrendPage = BasBackup.otherTrendsHtml([{ ref: '#router_1', path: 'use_trend', first: '2026-01-01', last: '2026-11-30', records: 1 }, { ref: '#area_1', path: 'level_trend', first: '2026-01-01', last: '2026-11-30', records: 1 }], '2026-12-01');
check((otherTrendPage.match(/data-bk-trend-owner/g) || []).length === 2 && otherTrendPage.indexOf('area_1') < otherTrendPage.indexOf('router_1') && /belongs to a unit/.test(BasBackup.otherTrendsHtml([], '2026-12-01')), 'the trend points of a device or an area are listed under its reference name; a backup with none says so');
const handlerList = BasBackup.parseAirHandlers([['building', 'unit', 'air_handler', 'link_direction'], [B1, 'Room 101 - VAV-1', 'AHU-1', 'both'], [B1, 'Room 102 - VAV-2', 'AHU-1', 'one'], ['', '', '', '']]);
eq(handlerList.map((one) => one.bothDirections), [true, false], 'the air handler list of the backup');
check(/2 units have exactly one air handler/.test(BasBackup.airHandlerListHtml(handlerList)), 'the air handler list says its count');
eq([BasBackup.newestServerOf(null), BasBackup.newestServerOf({ servers: { a: { backupDate: '2026-11-01' }, b: { backupDate: '2026-12-01' } } })], ['', 'b'], 'the server with the newest backup');
const pointer = { key: 'backup/test/abc', sha256: 'abc', size: 1, files: 2, bytes: 3 };
const sharedRecord = BasBackup.withBackup(withTrends, Object.assign({}, args, { trendCounts, share: pointer }));
eq([sharedRecord.servers.test_server_one.share, BasBackup.sameFacts(withTrends, sharedRecord)], [pointer, false], 'the record holds the pointer to the stored files; a record with no pointer is not the same record (Import is offered)');

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
