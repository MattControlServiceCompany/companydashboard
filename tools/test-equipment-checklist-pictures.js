// tools/test-equipment-checklist-pictures.js - Checklist part 2 (backlog 1637eac4): pictures on units by hand and by Claude Code. Run: node tools/test-equipment-checklist-pictures.js
// SYNTHETIC fixtures only. The real site files run in a node vm: no browser, no network. Covers the pure parts:
//   the merge of a picture list (new, already there, declined; an entry of the user is never changed; a second merge adds 0),
//   the import plan (unit not found, picture not in the store), the report list (a picture that waits is left out),
//   ecBuild with "Not needed" and with pictures that wait (cell text, Still to get, the program group, the Done text),
//   pictureStorePlanName (same name with other content never replaces a picture; same content = one file),
//   faUpdate (the record is read again right before the save; one save for each change),
//   the Excel file says the reason of a "Not needed" (needs exceljs: NODE_PATH=<playwright-runtime node_modules>; "not run" without it).
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const { makeCounter } = require('./audit-test-sandbox');
const t = makeCounter();

const store = {};
let saves = [];
const el = () => ({ style: {}, classList: { add() {}, remove() {} }, addEventListener() {}, appendChild() {}, setAttribute() {} });
const sandbox = {
  console, Intl, URL, Blob: function () {}, setTimeout, clearTimeout,
  document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement: el, head: el(), body: el() },
  localStorage: { getItem: () => null, setItem() {} }, navigator: {},
  sget: (k, d) => (store[k] === undefined ? d : store[k]),
  sset: (k, v) => {
    saves.push(k);
    store[k] = v;
    return Promise.resolve();
  },
  DB: { isReady: () => true, get: (k, d) => (store[k] === undefined ? d : store[k]) }, getUDBldgs: () => [],
  _pdfDownload() {}, _pdfUploadCommit() {}, showToast() {},
};
sandbox.window = sandbox;
sandbox.CH_AUTH = { backendMode: () => 'on' };
sandbox.addEventListener = () => {};
sandbox.removeEventListener = () => {};
vm.createContext(sandbox);
['lib/formatting.js', 'lib/csv-parser.js', 'app/bas-diff.js', 'app/equipment-matrix.js', 'computations/audit-rules.js', 'computations/audit-coverage.js', 'app/bas-trends.js', 'app/vav-check.js', 'app/report-engine.js', 'app/picture-folder.js', 'app/facility-audit.js', 'app/air-source.js', 'app/matrix-refresh.js', 'app/bas-backup.js', 'app/equipment-checklist.js'].forEach((f) => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox, { filename: f });
});
const sb = sandbox;
const PID = 'p-synth';
sb._emActivePid = PID;
const BASE = '/Synth District/';
const POINTS = { 'Air Flow': '300', 'Air Flow Set Point': '300', 'Zone Temp': '70', Setpoint: '72', 'Damper Position': '40' };
const row = (building, equipName, area, points) => ({
  id: building + '||' + equipName, building, equipName, category: 'vav', subtype: '', schema: 2, checks: {},
  bacnetLocation: area === null ? '' : BASE + building + (area ? '/' + area : ''), pointsRaw: points || POINTS,
});
// VAV-1 and VAV-2 have the same point names (one program group); VAV-3 and VAV-9 have other names (a group of their own each)
const rows = [row('Synth Hall', 'VAV-1', 'Area 1'), row('Synth Hall', 'VAV-2', 'Area 1'), row('Synth Hall', 'VAV-3', 'Area 2', { 'Air Flow': '1', 'Air Flow Set Point': '1', 'Zone Temp': '70', 'Zone Setpoint': '72' }), row('Synth Annex', 'VAV-9', 'Area 1', { 'Air Flow': '1', 'Air Flow Set Point': '1', 'Zone Temp': '70', 'Zone Setpoint': '72', 'Damper Position': '5' })];
const pic = (building, equipName, page, file, extra) => Object.assign({ file, building, equipName, page, cited: false }, extra || {});
store['en_eqmatrix_' + PID] = { rows, importedAt: '2026-11-05T12:00:00.000Z' };

// ---- 1. the merge
const mine = pic('Synth Hall', 'VAV-1', 'graphic', 'a.png');
const confirmed = pic('Synth Hall', 'VAV-2', 'graphic', 'b.png', { source: 'claude', at: '2026-12-01T00:00:00.000Z' }); // confirmed: no check
const existing = [mine, confirmed];
const snapshot = JSON.stringify(existing);
const incoming = [
  pic('Synth Hall', 'VAV-1', 'graphic', 'a.png'),        // already there
  pic('synth  hall', 'vav-2', 'graphic', 'B.PNG'),       // already there (case and spaces do not matter)
  pic('Synth Hall', 'VAV-2', 'graphic', 'a.png'),        // the same file on another unit: new
  pic('Synth Hall', 'VAV-3', 'properties: control program tab', 'c.png'), // new
  pic('Synth Hall', 'VAV-3', 'properties: control program tab', 'c.png'), // twice in the file: the second is already there
  pic('Synth Hall', 'Ghost', 'graphic', 'g.png'),        // new, unit not in the list
  pic('Synth Hall', 'VAV-3', 'graphic', 'gone.png'),     // the user removed this one before
];
const removedKeys = {};
removedKeys[sb.faPictureKey(incoming[6])] = { by: 'x', at: 'y' };
const NOW = '2026-12-22T10:00:00.000Z';
const merge = sb.faMergePictureList(existing, incoming, removedKeys, NOW);
t.eq(merge.added.length, 3, 'merge: 3 new pictures');
t.eq(merge.known.length, 3, 'merge: 3 already there (two listed again, one twice in the file)');
t.eq(merge.declined.length, 1, 'merge: 1 declined (removed by the user before)');
t.eq(JSON.stringify(existing), snapshot, 'merge: the stored entries are not changed (not even in place)');
t.ok(merge.merged[0] === mine && merge.merged[1] === confirmed, 'merge: the first entries are the same objects, in the same order');
t.eq(merge.added.map((e) => [e.source, e.check, e.at]), [['claude', true, NOW], ['claude', true, NOW], ['claude', true, NOW]], 'merge: each new entry is marked claude, check, with the time');
t.eq(merge.merged.length, 5, 'merge: list = 2 + 3');
const again = sb.faMergePictureList(merge.merged, incoming, removedKeys, NOW);
t.eq([again.added.length, again.declined.length, again.merged.length], [0, 1, 5], 'a second merge of the same list adds 0 and changes nothing');
// a user entry with check false-y is never touched even when the list says another page
const otherPage = sb.faMergePictureList(existing, [pic('Synth Hall', 'VAV-1', 'schedules: view', 'a.png')], {}, NOW);
t.eq([otherPage.added.length, otherPage.known.length], [0, 1], 'the same picture on the same unit with another page text: no second entry');

// ---- 2. the plan: unit not found, picture not in the store
store['en_audit_' + PID] = { findings: [], edits: {}, evidence: {}, pictureMap: [mine, confirmed], checklist: { removed: { [sb.faPictureKey(incoming[6])]: { by: 'x', at: 'y' } } } };
store['en_auditpics_' + PID] = { files: { 'c.png': { key: 'k1', sha256: 'h1', size: 5, mtime: 1 } }, updated: 'x' };
const plan = sb.faPlanPictureImport(PID, incoming, NOW);
t.eq(plan.added.map((e) => e.file + '@' + e.equipName), ['a.png@VAV-2', 'c.png@VAV-3', 'g.png@Ghost'], 'plan: the new pictures (the one the user removed before is declined)');
t.eq(plan.declined.length, 1, 'plan: 1 declined');
t.eq(plan.unitMissing.map((e) => e.equipName), ['Ghost'], 'plan: the unit that is not in the points list is named');
t.eq(plan.notInStore.map((e) => e.file), ['a.png', 'g.png'], 'plan: the pictures that the store does not hold are named (c.png is held)');
t.ok(plan.matrixLoaded && plan.storeKnown, 'plan: matrix and store known');
sb.CH_AUTH.backendMode = () => 'off';
const planOff = sb.faPlanPictureImport(PID, incoming, NOW);
t.ok(!planOff.storeKnown && planOff.notInStore.length === 0, 'plan: the store is off: nothing is claimed about the files');
sb.CH_AUTH.backendMode = () => 'on';

// ---- 3. the report list leaves out a picture that waits
store['en_audit_' + PID] = { findings: [], edits: {}, evidence: {}, pictureMap: merge.merged };
const report = sb.faReportPictureMap(PID);
t.eq([report.map.length, report.waiting], [2, 3], 'report list: 2 pictures for the report, 3 wait');
t.ok(report.map.every((e) => e.check !== true), 'report list: no entry that waits');
store['en_audit_' + PID] = { findings: [], edits: {}, evidence: {}, pictureMap: [mine] };
const plain = sb.faReportPictureMap(PID);
t.ok(plain.map === sb.faLoad(PID).pictureMap && plain.waiting === 0, 'report list: with none waiting it is the stored list itself');

// ---- 4. ecBuild: Not needed and Check
const graphicOnly = [pic('Synth Hall', 'VAV-1', 'graphic', 'g1.png'), pic('Synth Hall', 'VAV-2', 'graphic', 'g2.png', { source: 'claude', check: true, at: NOW }), pic('Synth Hall', 'VAV-2', 'properties: control program tab', 'p2.png', { source: 'claude', check: true, at: NOW })];
const key = (rowName, kind) => 'Synth Hall||' + rowName + '|' + kind;
const notNeeded = {};
notNeeded[key('VAV-3', 'graphic')] = { reason: 'No screen for this unit', by: 'A', at: NOW };
notNeeded[key('VAV-1', 'program')] = { reason: 'Same as another box', by: 'A', at: NOW };
const built = sb.ecBuild({ pid: PID, rows, pictureMap: graphicOnly, trendBuildings: {}, notNeeded });
const entry = (name) => built.entries.filter((e) => e.unit === name)[0];
const cells = (name) => sb.ecCellTexts(entry(name), true);
t.eq(cells('VAV-1').slice(4, 7), ['Taken (1)', 'Not needed', 'Not needed'], 'VAV-1: graphic taken, program marked not needed, no schedule for a box');
t.eq(cells('VAV-2').slice(4, 7), ['Check (1)', 'Check (1)', 'Not needed'], 'VAV-2: a graphic and a program that wait show Check (1)');
t.eq(cells('VAV-2')[11], 'Check the picture', 'VAV-2: it counts as taken, the Still to get cell says Check the picture');
t.eq(entry('VAV-2').left, [], 'VAV-2: nothing is left (a picture that waits counts as taken)');
t.eq(entry('VAV-2').waiting, 2, 'VAV-2: 2 pictures wait');
t.eq(cells('VAV-3').slice(4, 6), ['Not needed', 'Take'], 'VAV-3: graphic not needed; the program is to take (VAV-1 not needed, VAV-2 holds one that waits)');
t.ok(!entry('VAV-3').left.includes('Graphic picture'), 'VAV-3: a graphic that is not needed is not left');
t.eq(entry('VAV-3').notNeeded.graphic.reason, 'No screen for this unit', 'VAV-3: the reason is kept for the hover text');
t.eq(entry('VAV-1').program.state, 'notNeeded', 'VAV-1: program state notNeeded');
t.eq(entry('VAV-9').program.state + '|' + entry('VAV-9').left.join(','), 'take|Graphic picture,Program picture', 'VAV-9: nothing set: Take as before');
t.ok(sb.ecNeedsKind(entry('VAV-9'), 'graphic') && !sb.ecNeedsKind(entry('VAV-3'), 'graphic') && !sb.ecNeedsKind(entry('VAV-2'), 'graphic') && !sb.ecNeedsKind(entry('VAV-1'), 'graphic'), 'ecNeedsKind graphic: only the unit with no picture and no reason');
t.ok(sb.ecNeedsKind(entry('VAV-3'), 'program') && !sb.ecNeedsKind(entry('VAV-1'), 'program'), 'ecNeedsKind program: take only');
const order = ['Synth Hall||VAV-1', 'Synth Hall||VAV-2', 'Synth Hall||VAV-3', 'Synth Annex||VAV-9']; // the table order of a project shown with the Hall first
sb._ecLastView = { built, units: built.entries };
const afterVav1 = sb.ecNextUnit('Synth Hall||VAV-1', 'graphic', order);
t.eq(afterVav1 && afterVav1.unit, 'VAV-9', 'Next unit (graphic) after VAV-1 skips the units that have a picture, wait, or are not needed');
t.eq(sb.ecNextUnit('Synth Annex||VAV-9', 'graphic', order), null, 'Next unit: none after the last');
// no change when no picture waits and nothing is marked
const plainBuilt = sb.ecBuild({ pid: PID, rows, pictureMap: [mine], trendBuildings: {} });
t.eq(sb.ecCellTexts(plainBuilt.entries.filter((e) => e.unit === 'VAV-1')[0], true).slice(4, 8), ['Taken (1)', 'Take', 'Not needed', 'None'], 'with no mark and nothing waiting the cells are as in part 1');

// ---- 5. the store name: no picture replaces another one
const files = { 'a.png': { sha256: 'S1' }, 'b.png': { sha256: 'S2' } };
t.eq(sb.pictureStorePlanName(files, 'a.png', 'S1'), { name: 'a.png', action: 'known', was: 'a.png' }, 'store: the name holds this content: known');
t.eq(sb.pictureStorePlanName(files, 'new name.png', 'S2'), { name: 'b.png', action: 'same', was: 'new name.png' }, 'store: the content is held under another name: that name, no second copy');
t.eq(sb.pictureStorePlanName(files, 'a.png', 'S3'), { name: 'a (2).png', action: 'renamed', was: 'a.png' }, 'store: the same name with other content gets a new name; the old picture is not replaced');
t.eq(sb.pictureStorePlanName(files, 'a.png', 'S4'), { name: 'a (3).png', action: 'renamed', was: 'a.png' }, 'store: a second other content takes the next number');
t.eq(sb.pictureStorePlanName(files, 'a.png', 'S3').name, 'a (2).png', 'store: the same file chosen twice in one batch is one file');
t.eq(sb.pictureStorePlanName(files, 'c.jpg', 'S5'), { name: 'c.jpg', action: 'new', was: 'c.jpg' }, 'store: a free name is new');
t.eq(files['a.png'].sha256, 'S1', 'store: the plan never changes the entry of a held name');

// ---- 6. faUpdate: the record is read again right before the save; one save for each change
store['en_audit_' + PID] = { findings: [], edits: {}, evidence: {}, pictureMap: [mine] };
const opened = sb.faLoad(PID); // "the dialog opened"
store['en_audit_' + PID] = Object.assign({}, store['en_audit_' + PID], { pictureMap: [mine, pic('Synth Hall', 'VAV-3', 'graphic', 'other-person.png')] }); // the other user saved meanwhile
t.ok(opened.pictureMap.length === 1, 'faUpdate: (setup) the old copy has 1 entry');
saves = [];
let sawOther = false;
sb.faUpdate(PID, (record) => {
  sawOther = record.pictureMap.some((e) => e.file === 'other-person.png');
  record.pictureMap = record.pictureMap.concat([pic('Synth Hall', 'VAV-2', 'graphic', 'mine.png')]);
}).then(() => {
  t.ok(sawOther, 'faUpdate: the change sees what the other user saved');
  t.eq(sb.faLoad(PID).pictureMap.map((e) => e.file), ['a.png', 'other-person.png', 'mine.png'], 'faUpdate: the other user\'s picture stays');
  t.eq(saves, ['en_audit_' + PID], 'faUpdate: one save of the audit record');
  return sb.faUpdate(PID, () => false);
}).then((saved) => {
  t.eq([saved, saves.length], [false, 1], 'faUpdate: a change that returns false saves nothing');
  return excelTest();
}).then(() => t.done('test-equipment-checklist-pictures'));

// ---- 7. Excel: the reason of a "Not needed"
async function excelTest() {
  let ExcelJS;
  try {
    ExcelJS = require('exceljs');
  } catch (e) {
    console.log('Excel test not run: exceljs is not installed (set NODE_PATH to the playwright-runtime node_modules)');
    return;
  }
  const view = {
    built, scope: built.entries, units: built.entries, strays: [], buildingPictures: [], showBuilding: true, phantomCount: 0, waiting: 2,
  };
  // ExcelJS runs in this realm and the checklist code in the vm realm: the arrays are copied on the way in.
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
  const workbook = sb.ecBuildWorkbook(realmSafe, view);
  const sheet = workbook.getWorksheet('Checklist');
  const found = {};
  sheet.eachRow((r, n) => {
    if (n > 1) found[String(r.getCell(2).value)] = r.values.slice(1).map((v) => String(v == null ? '' : v));
  });
  t.eq(found['VAV-3'][4], 'Not needed: No screen for this unit', 'Excel: the reason of a Not needed graphic is in the cell');
  t.eq(found['VAV-1'][5], 'Not needed: Same as another box', 'Excel: the reason of a Not needed program is in the cell');
  t.eq(found['VAV-1'][6], 'Not needed', 'Excel: a Not needed that the type gives (no schedule for a box) has no reason text');
  t.eq(found['VAV-2'][4], 'Check (1)', 'Excel: a picture that waits shows Check (1)');
}
