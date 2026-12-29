// tools/test-equipment-checklist.js - the Checklist view of the Equipment Matrix (backlog 1637eac4, part 1). Run: node tools/test-equipment-checklist.js
// SYNTHETIC fixtures only (fake building and unit names). The real site files run in a node vm: no browser, no network, nothing is written.
// Covers: tree order, area, the same-program rule, needs by type (schedule), picture to unit, trends match and the VAV points that are missing,
// sequence, a picture with no unit, building pictures, the "What we have" block counts the rows of the table, Excel rows = table rows,
// and the Show filter. The ExcelJS test needs NODE_PATH=<playwright-runtime node_modules> (exceljs); without it that test says "not run".
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const { makeCounter } = require('./audit-test-sandbox');
const t = makeCounter();

const store = {};
const el = () => ({ style: {}, classList: { add() {}, remove() {} }, addEventListener() {}, appendChild() {}, setAttribute() {} });
const sandbox = {
  console, Intl, URL, Blob: function () {}, setTimeout, clearTimeout,
  document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement: el, head: el(), body: el() },
  localStorage: { getItem: () => null, setItem() {} }, navigator: {},
  sget: (k, d) => (store[k] === undefined ? d : store[k]), sset: () => Promise.resolve(),
  DB: { isReady: () => true, get: (k, d) => (store[k] === undefined ? d : store[k]) }, getUDBldgs: () => [],
};
sandbox.window = sandbox;
sandbox.addEventListener = () => {};
sandbox.removeEventListener = () => {};
vm.createContext(sandbox);
['lib/formatting.js', 'lib/csv-parser.js', 'app/bas-diff.js', 'app/air-source.js', 'app/equipment-matrix.js', 'computations/audit-rules.js', 'computations/audit-coverage.js', 'app/bas-trends.js', 'app/vav-check.js', 'app/report-engine.js', 'app/facility-audit.js', 'app/matrix-refresh.js', 'app/bas-backup.js', 'app/equipment-checklist.js'].forEach((f) => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox, { filename: f });
});
const sb = sandbox;

const PID = 'p-synth';
sb._emActivePid = PID;
const BASE = '/Synth District/';
const BOX_POINTS = { 'Air Flow': '300', 'Air Flow Set Point': '300', 'Zone Temp': '70', 'Setpoint': '72', 'Damper Position': '40' };
const row = (building, equipName, area, category, pointsRaw) => ({
  id: building + '||' + equipName, building, equipName, category: category || 'vav', subtype: '', schema: 2, checks: {},
  bacnetLocation: area === null ? '' : BASE + building + (area ? '/' + area : ''), pointsRaw: pointsRaw || BOX_POINTS,
});
const rows = [
  row('Synth Hall', 'VAV-1-10', 'Area 2', 'vav'),
  row('Synth Hall', 'VAV-1-2', 'Area 2', 'vav'),
  row('Synth Hall', 'VAV-1-3', 'Area 10', 'vav', { 'Air Flow': '1', 'Air Flow Set Point': '1', 'Zone Temp': '70', 'Zone Setpoint': '72' }), // other point names: its own group
  row('Synth Hall', 'AHU-1', '', 'ahu', { 'Supply Air Temp Setpoint': '55', 'Supply Air Temperature': '55', 'Heat Request': '0', 'Cool Request': '0', 'Return Air Temperature': '70' }),
  row('Synth Hall', 'EF-1', 'Area 1', 'ef', { 'Fan Status': 'On', 'Fan Command': 'On' }),
  row('Synth Hall', 'VAV-1-2 - Supply Duct', 'Area 2', 'vav'), // a phantom row: not a unit
  row('Synth Annex', 'VAV-9', null, 'vav'), // no WebCTRL location
];
rows[6].pointsRaw = Object.assign({}, BOX_POINTS, { 'Zone Temp': '?', 'Air Flow': 'offline' });
const pic = (building, equipName, page, file) => ({ file, building, equipName, page, cited: false });
const pictureMap = [
  pic('Synth Hall', 'VAV-1-10', 'graphic (VAV box)', 'a1.png'),
  pic('Synth Hall', 'VAV-1-10', 'graphic', 'a2.png'),
  pic('Synth Hall', 'VAV-1-10', 'properties: control program tab', 'a3.png'),
  pic('Synth Hall', 'VAV-1-2', 'graphic', 'b1.png'),
  pic('Synth Hall', 'EF-1', 'graphic', 'c1.png'),
  pic('Synth Hall', 'EF-1', 'schedules: view', 'c2.png'),
  pic('Synth Hall', 'EF-1', 'properties: trend sources tab', 'c3.png'),
  pic('Synth Hall', 'vav-1-3', 'graphic', 'd1.png'), // the matcher ignores case
  pic('Synth Hall', 'Ghost Unit', 'graphic', 'g1.png'), // a unit that is in no matrix row
  pic('Synth Hall', 'Synth Hall building overview', 'graphic (building overview)', 'o1.png'),
  pic('Synth Hall', 'First Floor', 'graphic (first floor zone map)', 'o2.png'),
  pic('Elsewhere Library', 'AHU-9', 'graphic', 'e1.png'), // a building that is in no matrix row
];
const day = (n) => Date.UTC(2026, 1, n, 12, 0, 0);
store['en_eqmatrix_' + PID] = { rows, importedAt: '2026-11-05T12:00:00.000Z' };
store['en_audit_' + PID] = { pictureMap };
store['en_bas_' + PID] = {
  buildings: {
    b1: {
      id: 'b1', name: 'Synth Hall',
      equipment: {
        'VAV-1-10': { graph: { points: [{ name: 'Zone Temp', first: day(3), last: day(9), n: 5 }, { name: 'Damper Position', first: day(2), last: day(12), n: 5 }, { name: 'Flow Input', first: day(4), last: day(8), n: 5 }] } },
        'AHU-1': { graph: { points: [{ name: 'Supply Fan Status', first: day(5), last: day(6), n: 5 }] } },
        'Nobody': { graph: { points: [{ name: 'Zone Temp', first: day(5), last: day(6), n: 5 }] } },
      },
    },
  },
};
store['en_auditseq_' + PID] = { rows: [{ library: 'Synth Hall', equipName: 'AHU-1', id: 'x', status: 'enabled', source: 's.png' }] };
store['en_alarms_' + PID] = { rows: [{ building: 'Synth Hall', ts: new Date(day(7)).toISOString() }, { building: 'Other Hall', ts: new Date(day(8)).toISOString() }] };

const data = store['en_eqmatrix_' + PID];
const built = sb.ecBuild({ pid: PID, rows, pictureMap, trendBuildings: store['en_bas_' + PID].buildings });
const names = built.entries.map((e) => e.unit);
const entry = (name) => built.entries.filter((e) => e.unit === name)[0];

// 1. Order, one row per unit, no phantom row.
t.eq(built.entries.length, 6, 'one row per unit: 7 matrix rows less 1 sub program row');
t.eq(names, ['AHU-1', 'EF-1', 'VAV-1-2', 'VAV-1-10', 'VAV-1-3', 'VAV-9'], 'WebCTRL tree order: building level first, Area 1, Area 2 (VAV-1-2 before VAV-1-10), Area 10, then the Annex');
t.ok(!names.some((n) => /Supply Duct/.test(n)), 'the sub program row is not a unit');
t.eq(built.entries.map((e) => sb.emTreeOrderCompare(e.row, e.row)), [0, 0, 0, 0, 0, 0], 'a row compares equal to itself');

// 2. Area text, the building name when all buildings show, the open flag for a missing location.
t.eq(sb.ecAreaText(entry('VAV-1-2'), false), 'Area 2', 'area text');
t.eq(sb.ecAreaText(entry('VAV-1-2'), true), 'Synth Hall / Area 2', 'the building name comes first when all buildings show');
t.eq(sb.ecAreaText(entry('AHU-1'), false), 'Building level', 'a path that ends at the building');
t.eq(sb.ecAreaText(entry('VAV-9'), false), 'No WebCTRL location', 'a unit with no location is said in the open');
const noPathRows = rows.map((r) => Object.assign({}, r, { bacnetLocation: '' }));
const noPathEntry = sb.ecBuild({ pid: PID, rows: noPathRows, pictureMap, trendBuildings: {} }).entries.filter((e) => e.unit === 'VAV-1-2')[0];
t.eq(sb.ecAreaText(noPathEntry, true), 'Synth Hall', 'a project with no WebCTRL path at all: the building only, not a missing-location text on every row');
t.eq(sb.ecUnitLabel(noPathEntry), 'VAV-1-2, Synth Hall', 'the building is named one time');
t.eq(sb.ecCellTexts(entry('VAV-9'), false)[3], '5 (2 with no reading)', 'points that read ? or offline are counted with the points');
t.eq(sb.ecCellTexts(entry('VAV-1-2'), false)[3], '5', 'points count');

// 3. Pictures per kind, case ignored, the Take state.
const texts = (name) => sb.ecCellTexts(entry(name), true);
t.eq(texts('VAV-1-10').slice(4, 8), ['Taken (2)', 'Taken (1)', 'Not needed', 'None'], 'VAV-1-10: 2 graphics, its own program, no schedule needed, no other pictures');
t.eq(texts('EF-1').slice(4, 8), ['Taken (1)', 'Take', 'Taken (1)', 'Taken (1)'], 'EF-1: graphic, schedule, other (trend sources) taken; program to take');
t.eq(entry('VAV-1-3').graphic.pictures.length, 1, 'the picture list name matches without case');
t.eq(texts('VAV-9').slice(4, 8), ['Take', 'Take', 'Not needed', 'None'], 'VAV-9: nothing taken');

// 4. Same program rule: one full set covers a group (same type and same point names).
t.eq(entry('VAV-1-2').groupKey, entry('VAV-1-10').groupKey, 'VAV-1-2 and VAV-1-10 have one group');
t.ok(entry('VAV-1-2').groupKey !== entry('VAV-1-3').groupKey, 'other point names are another group');
t.eq(entry('VAV-1-2').program.state + '|' + entry('VAV-1-2').program.sameAs, 'same|VAV-1-10', 'VAV-1-2 is the same as VAV-1-10 (the unit of the group that has the pictures)');
t.eq(texts('VAV-1-2')[5], 'Same as VAV-1-10', 'Same as text: the same area needs no place');
t.eq(sb.ecUnitWithPlace(entry('VAV-1-10'), entry('VAV-1-3')), 'VAV-1-10 (Area 2)', 'a unit in another area is named with its area');
t.eq(sb.ecUnitWithPlace(entry('VAV-1-10'), entry('VAV-9')), 'VAV-1-10 (Synth Hall / Area 2)', 'a unit in another building is named with its building and area');
t.eq(entry('VAV-1-3').program.state, 'take', 'a group with no program picture: the first unit says Take');
t.ok(entry('VAV-9').groupKey !== entry('VAV-1-2').groupKey, 'VAV-9 reads ? and offline on two points: the owner group rule counts only points with a reading, so it is a group of its own');
t.eq(entry('VAV-9').program.state, 'take', 'a group of its own with no program picture: Take');

// 5. Needs by type: the serving unit rule of audit-coverage owns the schedule.
t.eq(sb.ecScheduleState(entry('AHU-1')), 'notNeeded', 'a serving air handler needs no schedule picture');
t.eq(sb.ecScheduleState(entry('VAV-1-2')), 'notNeeded', 'a VAV box needs no schedule picture');
t.eq(sb.ecScheduleState(entry('EF-1')), 'taken', 'an exhaust fan runs on a schedule: taken');
t.eq(sb.auditCoverageScheduleNeeded(entry('EF-1').row, rows), true, 'the owner says an exhaust fan needs one');
const efNoSchedule = built.entries.filter((e) => e.unit === 'EF-1')[0];
t.eq(efNoSchedule.left, ['Program picture'], 'EF-1 still to get: only the program picture');
t.eq(entry('VAV-1-10').left, [], 'VAV-1-10 is done');
t.eq(sb.ecCellTexts(entry('VAV-1-10'), true)[11], 'Done', 'Done is said');
t.eq(entry('VAV-9').left, ['Graphic picture', 'Program picture'], 'VAV-9 still to get: the graphic and the program picture');
t.eq(entry('VAV-1-3').left, ['Program picture'], 'VAV-1-3 is graphic done, its group has no program picture yet');
t.eq(sb.ecCellTexts(entry('VAV-9'), true)[11], 'Graphic picture, Program picture', 'still to get is a plain list');

// 6. Set points and airflow settings.
t.ok(entry('VAV-1-10').setpoints >= 1, 'VAV-1-10 holds a set point');
t.eq(sb.ecCellTexts(entry('EF-1'), true)[8], 'None in the points list', 'no set points: said in plain words');

// 7. Trends: matched by building and unit name; the VAV points that VAV Check needs and are not there.
t.eq(entry('VAV-1-10').trend && entry('VAV-1-10').trend.points, 3, 'VAV-1-10 has 3 trend points');
t.eq([entry('VAV-1-10').trend.first, entry('VAV-1-10').trend.last], [day(2), day(12)], 'first and last date of the unit trend');
t.ok(/^3 points, /.test(sb.ecCellTexts(entry('VAV-1-10'), true)[9]) && /VAV Check needs: /.test(sb.ecCellTexts(entry('VAV-1-10'), true)[9]), 'a VAV box names the points VAV Check needs');
t.eq(entry('VAV-1-10').trend.missing.indexOf('Zone Temp'), -1, 'a point that is there is not named as missing');
t.ok(entry('VAV-1-10').trend.missing.indexOf('Heating Control Loop') !== -1, 'a point that is not there is named');
t.eq(entry('AHU-1').trend.missing, [], 'an air handler gets no VAV Check list');
t.eq(sb.ecCellTexts(entry('VAV-1-2'), true)[9], 'None', 'no trend: None');
t.ok(entry('EF-1').trend === null, 'a trend unit that matches no matrix row (Nobody) is on no row');

// 8. Sequence.
t.eq([entry('AHU-1').sequence, entry('VAV-1-2').sequence], [true, false], 'sequence read for AHU-1 only');
t.eq([sb.ecCellTexts(entry('AHU-1'), true)[10], sb.ecCellTexts(entry('VAV-1-2'), true)[10]], ['Read', 'Not read'], 'Read and Not read');

// 9. A picture with no unit and building pictures: never dropped.
const strayNames = built.strayUnits.map((g) => g.building + ': ' + g.name);
t.eq(strayNames, ['Synth Hall: Ghost Unit', 'Elsewhere Library: AHU-9'], 'pictures of a unit that is in no row, and of a building that is in no row, are listed with a flag');
t.eq(built.buildingPictures.map((g) => g.name), ['Synth Hall building overview', 'First Floor'], 'building and floor pictures are a group of their own');
const pictureTotal = built.entries.reduce((n, e) => n + e.graphic.pictures.length + e.program.pictures.length + e.schedule.pictures.length + e.other.pictures.length, 0);
const strayTotal = built.strayUnits.concat(built.buildingPictures).reduce((n, g) => n + g.pictures.length, 0);
t.eq(pictureTotal + strayTotal, pictureMap.length, 'every picture of the list is on a unit row or in one of the two groups');
t.ok(/Add this unit to the points list/.test(sb.ecStrayCellTexts(built.strayUnits[0], sb.EC_GROUP_STRAY)[11]), 'the picture row says what to do');

// 10. The view: filters, Show, the "What we have" block counts the rows of the table.
const allView = sb.ecView(data, {}, 'all');
t.eq(allView.units.length, 6, 'view: all units');
t.eq(allView.strays.length + allView.buildingPictures.length, 4, 'view: 2 stray rows and 2 building picture rows');
const leftView = sb.ecView(data, {}, 'left');
t.eq(leftView.units.map((e) => e.unit), allView.units.filter((e) => e.left.length).map((e) => e.unit), 'Show: still to get lists the units with something left');
t.ok(leftView.units.length > 0 && leftView.units.length < allView.units.length, 'Show: still to get is a part of the units');
t.eq(leftView.buildingPictures.length, 0, 'Show: still to get has no building picture row (nothing left there)');
const doneView = sb.ecView(data, {}, 'done');
t.eq(doneView.units.length + leftView.units.length, allView.units.length, 'Show: done and still to get add up to all units');
t.eq(doneView.strays.length, 0, 'Show: a picture row with a unit missing is never done');
const buildingView = sb.ecView(data, { building: 'Synth Annex' }, 'all');
t.eq(buildingView.units.map((e) => e.unit), ['VAV-9'], 'the building filter is the one toolbar filter');
t.eq(buildingView.strays.length + buildingView.buildingPictures.length, 0, 'a picture row of another building is not shown');
t.eq(buildingView.showBuilding, false, 'one building: the area text has no building name');
const treeView = sb.ecView(data, { building: 'Synth Hall', tree: { building: 'Synth Hall', area: ['Area 2'], rowId: '', id: 'x' } }, 'all');
t.eq(treeView.units.map((e) => e.unit), ['VAV-1-2', 'VAV-1-10'], 'a tree area click filters the rows (emTreeMatches)');
t.eq(treeView.strays.length + treeView.buildingPictures.length, 0, 'an area choice hides picture rows of the building');
const lines = sb.ecSummary(allView, data.importedAt, store['en_alarms_' + PID].rows);
const lineOf = (label) => lines.filter((l) => l.label === label)[0];
t.eq(lines.map((l) => l.label), ['Points list', 'WebCTRL areas', 'Pictures', 'Set points', 'Airflow settings', 'Schedules', 'Trends', 'Air handlers', 'Sequences', 'Alarms'], 'the block has one line for each data type');
t.ok(/^6 units, 26 points, imported [A-Z][a-z]{2} \d+, 2026\. 1 sub program \(fan drive or duct\) belongs to another unit and is not listed$/.test(lineOf('Points list').text), 'Points list: units, points, the import date and the sub programs that are not rows (' + lineOf('Points list').text + ')');
t.eq(lineOf('WebCTRL areas').text, '5 of 6 units', 'WebCTRL areas: the units with a path');
t.eq(allView.phantomCount, 1, 'the view counts the sub program rows');
t.ok(lineOf('Pictures').text.indexOf('Graphic for 4 of 6 units') === 0, 'Pictures: graphic for 4 of 6 units (' + lineOf('Pictures').text + ')');
t.ok(/Program for 1 of 5 program groups/.test(lineOf('Pictures').text), 'Pictures: program groups (' + lineOf('Pictures').text + ')');
t.eq(lineOf('Trends').text.replace(/, newest.*/, ''), '2 of 6 units', 'Trends: counts the rows that have a trend');
t.eq(lineOf('Sequences').text, '1 of 6 units', 'Sequences');
t.eq(lineOf('Alarms').text.replace(/, newest.*/, ''), '1 alarm records', 'Alarms: only the buildings of the rows');
t.eq(lineOf('Schedules').loaded, false, 'a type with nothing is Not loaded (no imported schedule here)');
const rowsOf = sb.ecRowsOf(allView);
const setpointUnits = allView.units.filter((e) => e.setpoints > 0).length;
t.eq(lineOf('Set points').text, setpointUnits + ' of 6 units', 'Set points count = rows that show a count');
t.eq(allView.units.filter((e) => sb.ecCellTexts(e, true)[8] !== 'None in the points list').length, setpointUnits, 'the block and the table count the same set point rows');
t.eq(allView.units.filter((e) => sb.ecCellTexts(e, true)[4] !== 'Take').length, 4, 'the block and the table count the same graphic rows');
const noneAtAll = sb.ecSummary({ built, scope: [] }, null, []);
t.ok(noneAtAll.every((l) => l.loaded === false), 'a view with no rows says Not loaded for every type');
t.eq(rowsOf.length, 10, 'table rows: 6 units + 2 picture rows + 2 building picture rows');

// 11. Excel rows = table rows (same cells, same order), header frozen, filter arrows on.
let ExcelJS = null;
try {
  ExcelJS = require('exceljs');
} catch (e) {
  console.log('NOT RUN: Excel file test (exceljs is not installed; set NODE_PATH to the playwright-runtime node_modules)');
}
if (ExcelJS) {
  // ExcelJS runs in this realm and the checklist code in the vm realm: arrays of the vm are not "instanceof Array" here, so the arrays are copied on the way in.
  const realmSafe = {
    Workbook: function () {
      const book = new ExcelJS.Workbook();
      const addSheet = book.addWorksheet.bind(book);
      book.addWorksheet = (name, options) => {
        const sheetMade = addSheet(name, options && JSON.parse(JSON.stringify(options)));
        const addRow = sheetMade.addRow.bind(sheetMade);
        sheetMade.addRow = (cells) => addRow(Array.from(cells));
        return sheetMade;
      };
      return book;
    },
  };
  const workbook = sb.ecBuildWorkbook(realmSafe, leftView);
  const sheet = workbook.getWorksheet('Checklist');
  const fromSheet = [];
  sheet.eachRow((r, n) => {
    if (n > 1) fromSheet.push(r.values.slice(1).map((v) => String(v == null ? '' : v)));
  });
  t.eq(fromSheet, sb.ecRowsOf(leftView).map((r) => r.cells), 'Excel data rows = table rows (same cells, same order, same filters)');
  t.eq(sheet.getRow(1).values.slice(1), sb.EC_COLUMNS, 'Excel header = table header');
  t.eq(sheet.views[0].state + ':' + sheet.views[0].ySplit, 'frozen:1', 'header row frozen');
  t.eq(sheet.autoFilter.to.column, 13, 'filter arrows on over the 13 columns');
  t.eq(workbook.worksheets.length, 1, 'one sheet');
}

// 11b. The WebCTRL backup count (synthetic record): added to the Trends cell and the Trends line; a unit with no backup record keeps its text.
const backupRecord = { v: 1, servers: { test_server_one: { backupDate: '2026-12-01', file: 'x_20261201_0500_full.zip', programs: [], controllers: [], units: { 'Synth Hall||VAV-1-10': { ref: '#a', trendPoints: 46 }, 'Synth Hall||VAV-1-2': { ref: '#b', trendPoints: 0 }, 'Synth Hall||AHU-1': { ref: '#c' } } } } };
store['en_bas_backup_' + PID] = backupRecord;
const backedView = sb.ecView(data, {}, 'all');
const backedEntry = (name) => backedView.built.entries.filter((e) => e.unit === name)[0];
t.ok(/^3 points, .*\. 46 in WebCTRL$/.test(sb.ecCellTexts(backedEntry('VAV-1-10'), true)[9]) || /^3 points, .*46 in WebCTRL$/.test(sb.ecCellTexts(backedEntry('VAV-1-10'), true)[9]), 'a unit with a trend and a count: the count follows the present text (' + sb.ecCellTexts(backedEntry('VAV-1-10'), true)[9] + ')');
t.eq(sb.ecCellTexts(backedEntry('VAV-1-2'), true)[9], 'None. 0 in WebCTRL', 'no trend, count 0: None. 0 in WebCTRL');
t.eq(sb.ecCellTexts(backedEntry('EF-1'), true)[9], 'None', 'a unit with no backup record keeps the present text');
t.ok(!/WebCTRL/.test(sb.ecCellTexts(backedEntry('AHU-1'), true)[9]), 'a record from before the counts adds nothing to the cell');
const backedLines = sb.ecSummary(backedView, data.importedAt, []);
t.eq(backedLines.filter((l) => l.label === 'Trends')[0].text.replace(/^.*?\. WebCTRL/, 'WebCTRL'), 'WebCTRL has trend points on 1 of 6 units (backup of December 1, 2026)', 'the Trends line says on how many units WebCTRL has trend points');
delete store['en_bas_backup_' + PID];

// 12. Nothing is written: the calculation and the view never call sset.
let writes = 0;
sb.sset = () => {
  writes++;
  return Promise.resolve();
};
sb.ecBuild({ pid: PID, rows, pictureMap, trendBuildings: store['en_bas_' + PID].buildings });
sb.ecView(data, {}, 'all');
t.eq(writes, 0, 'part 1 writes nothing');

t.done('test-equipment-checklist');
