// tools/test-checklist-same-name-units-2026-12-22.js - Checklist: units of one building that share a name (backlog 1637eac4, fix after the v493 review).
// A picture entry gets an optional location (the WebCTRL location of the unit). Run: node tools/test-checklist-same-name-units-2026-12-22.js
// SYNTHETIC fixtures only. The real site files run in a node vm: no browser, no network.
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
  sset: (k, v) => { saves.push(k); store[k] = v; return Promise.resolve(); },
  DB: { isReady: () => true, get: (k, d) => (store[k] === undefined ? d : store[k]) }, getUDBldgs: () => [],
  _pdfDownload() {}, _pdfUploadCommit() {}, showToast() {},
};
sandbox.window = sandbox;
sandbox.CH_AUTH = { backendMode: () => 'on' };
sandbox.addEventListener = () => {};
sandbox.removeEventListener = () => {};
vm.createContext(sandbox);
['lib/formatting.js', 'lib/csv-parser.js', 'app/bas-diff.js', 'app/air-source.js', 'app/equipment-matrix.js', 'computations/audit-rules.js', 'computations/audit-coverage.js', 'app/bas-trends.js', 'app/vav-check.js', 'app/report-engine.js', 'app/picture-folder.js', 'app/facility-audit.js', 'app/matrix-refresh.js', 'app/bas-backup.js', 'app/equipment-checklist.js'].forEach((f) => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox, { filename: f });
});
const sb = sandbox;
const PID = 'p-synth';
sb._emActivePid = PID;
const HALL = 'Synth Hall';
const BASE = '/Synth District/';
const POINTS = { 'Air Flow': '300', 'Air Flow Set Point': '300', 'Zone Temp': '70', Setpoint: '72', 'Damper Position': '40' };
const row = (equipName, area, id) => ({ id: id || HALL + '||' + equipName + '||' + area, building: HALL, equipName, category: 'vav', subtype: '', schema: 2, checks: {}, bacnetLocation: BASE + HALL + '/' + area, pointsRaw: POINTS });
const north = row('Activity North', 'Area C');
const northE = row('Activity North', 'Area E');
const solo = row('VAV-9', 'Area C');
const rows = [north, northE, solo];
const LOC_C = north.bacnetLocation;
const LOC_E = northE.bacnetLocation;
const pic = (equipName, file, extra) => Object.assign({ file, building: HALL, equipName, page: 'graphic', cited: false }, extra || {});
const build = (pictureMap) => sb.ecBuild({ pid: PID, rows, pictureMap, notNeeded: {} });
const entryOf = (built, rowObject) => built.entries.find((e) => e.row === rowObject);

// ---- 1. the key
t.eq(sb.faPictureKey(pic('Activity North', 'a.png')), 'a.png|synth hall|activity north', 'key: an entry with no location keeps the key it always had');
t.eq(sb.faPictureKey(pic('Activity North', 'a.png', { location: LOC_C })), 'a.png|synth hall|activity north|' + LOC_C.toLowerCase(), 'key: an entry with a location holds it');
t.ok(sb.faPictureKey(pic('Activity North', 'a.png', { location: LOC_C })) !== sb.faPictureKey(pic('Activity North', 'a.png', { location: LOC_E })), 'key: the same picture on the two units has two keys');

// ---- 2. one picture on two units
{
  const placedC = pic('Activity North', 'a.png', { location: LOC_C });
  const built = build([placedC]);
  t.eq([entryOf(built, north).graphic.pictures.length, entryOf(built, northE).graphic.pictures.length], [1, 0], 'match: an entry with a location belongs only to its unit');
  t.eq(entryOf(built, northE).left.includes('Graphic picture'), true, 'match: the other unit still needs its graphic picture');
  t.eq(entryOf(built, north).left.includes('Graphic picture'), false, 'match: the unit with the location has it');
  t.eq(built.strayUnits.length + built.buildingPictures.length, 0, 'match: no stray picture');
}
{
  const built = build([pic('Activity North', 'a.png')]);
  const a = entryOf(built, north);
  const b = entryOf(built, northE);
  t.eq([a.graphic.pictures.length, b.graphic.pictures.length, a.graphic.unsure.length, b.graphic.unsure.length], [0, 0, 1, 1], 'match: no location and the name is on 2 rows: proof for none, shown on both as a picture to check');
  t.ok(a.left.includes('Graphic picture') && b.left.includes('Graphic picture'), 'match: the item stays open on both units');
  t.eq(sb.ecCellTexts(a, false)[4], 'Check (1): 2 units have this name', 'cell text names the real number of units');
  t.eq(sb.ecCellTexts(b, false)[11], 'Graphic picture', 'Still to get is not changed by a picture to check');
  t.eq(built.strayUnits.length + built.buildingPictures.length, 0, 'match: not a stray');
  t.eq(built.unsure.size, 1, 'built.unsure holds the entry');
}
{
  const built = build([pic('VAV-9', 'v.png')]);
  t.eq([entryOf(built, solo).graphic.pictures.length, entryOf(built, solo).graphic.unsure.length], [1, 0], 'match: an entry with no location on a name that is on one row works as before');
}
{
  const built = build([pic('Activity North', 'a.png', { location: BASE + HALL + '/Area Z' })]);
  t.eq([entryOf(built, north).graphic.pictures.length, entryOf(built, northE).graphic.pictures.length, built.strayUnits.length + built.buildingPictures.length], [0, 0, 1], 'match: a location that is on no row is a stray, not proof for a unit');
}
{
  const both = [pic('Activity North', 'a.png', { location: LOC_C }), pic('Activity North', 'a.png', { location: LOC_E })];
  const built = build(both);
  t.eq([entryOf(built, north).graphic.pictures.length, entryOf(built, northE).graphic.pictures.length], [1, 1], 'match: the same file on both units, one entry each');
}

// ---- 3. the report matcher is the one it was (the entries are read by building, name and file only)
{
  const list = [pic('Activity North', 'a.png', { location: LOC_C }), pic('Activity North', 'b.png', { location: LOC_E }), pic('Activity North', 'c.png')];
  const picked = sb._a36DetPickPictures(list, [HALL], ['Activity North'], null, { limit: 5 }).map((p) => p.file).sort();
  t.eq(picked, ['a.png', 'b.png', 'c.png'], 'report matcher: unchanged, it reads building, name and file');
}

// ---- 4. the picture list file
{
  const csv = 'file,library,equipment_or_program,page_shown,cited_in_audit,disposition,location\na.png,Synth Hall,Activity North,graphic,N,Used,' + LOC_C + '\nb.png,Synth Hall,VAV-9,graphic,N,Used,\n';
  const parsed = sb.faParsePictureList(csv);
  t.eq(parsed.map.map((e) => e.location), [LOC_C, undefined], 'picture list: the location column is read, an empty cell gives no field');
  const old = sb.faParsePictureList('file,library,equipment_or_program,page_shown,cited_in_audit,disposition\na.png,Synth Hall,VAV-9,graphic,N,Used\n');
  t.eq(Object.keys(old.map[0]).sort(), ['building', 'cited', 'equipName', 'file', 'page'], 'picture list: a file with no location column gives the entries it always gave');
}

// ---- 5. the user puts a picture on a unit: the location is stored when the name is shared
const built = build([]);
sb._ecLastView = { built, units: built.entries };
sb.pictureStoreIndex = () => ({ files: { 'a.png': {}, 'v.png': {} } });
const record = (pictureMap) => { store['en_audit_' + PID] = { findings: [], edits: {}, evidence: {}, pictureMap, checklist: {} }; saves = []; };
(async () => {
  t.eq(sb.ecLocationPart(entryOf(built, north)), { location: LOC_C }, 'location part: a shared name gives the location');
  t.eq(sb.ecLocationPart(entryOf(built, solo)), {}, 'location part: a name on one row gives none');
  // Take -> Save
  let doneText = '';
  sb._ecPickDone = (text) => { doneText = text; };
  sb._ecEntryOf = (rowId) => built.entries.find((e) => e.row.id === rowId) || null;
  record([]);
  sb._ecPick = { pid: PID, rowId: northE.id, kind: 'graphic', names: ['a.png'], ticked: { 'a.png': true }, chosen: {}, order: [], shown: 60, saved: null, uploadText: '', notes: [] };
  sb.ecPickSave();
  await new Promise((r) => setTimeout(r, 20));
  t.eq(sb.faLoad(PID).pictureMap.map((e) => [e.file, e.location]), [['a.png', LOC_E]], 'Take: the entry holds the location of the unit');
  t.ok(/Saved/.test(doneText), 'Take: saved');
  // the same picture on the other unit is a second entry now (it was "already there" before)
  sb._ecPick = { pid: PID, rowId: north.id, kind: 'graphic', names: ['a.png'], ticked: { 'a.png': true }, chosen: {}, order: [], shown: 60, saved: null, uploadText: '', notes: [] };
  sb.ecPickSave();
  await new Promise((r) => setTimeout(r, 20));
  t.eq(sb.faLoad(PID).pictureMap.map((e) => [e.file, e.location]), [['a.png', LOC_E], ['a.png', LOC_C]], 'Take: the same picture on the other unit of that name is its own entry');
  sb._ecPick = { pid: PID, rowId: solo.id, kind: 'graphic', names: ['v.png'], ticked: { 'v.png': true }, chosen: {}, order: [], shown: 60, saved: null, uploadText: '', notes: [] };
  sb.ecPickSave();
  await new Promise((r) => setTimeout(r, 20));
  t.eq(sb.faLoad(PID).pictureMap.map((e) => e.location)[2], undefined, 'Take: a unit with a unique name stores no location');

  // choice of the unit for an entry with no location: nothing changes before the click
  const unsure = pic('Activity North', 'a.png', { source: 'claude', check: true, at: 'x' });
  record([unsure]);
  const key = sb.faPictureKey(unsure);
  const before = JSON.stringify(store['en_audit_' + PID]);
  const html = sb._ecActionsHtml(unsure, false);
  t.eq(JSON.stringify(store['en_audit_' + PID]), before, 'review: showing the choice changes nothing');
  t.ok(/2 units have this name/.test(html) && html.includes('Area C / Activity North') && html.includes('Area E / Activity North') && (html.match(/data-ec-act="place"/g) || []).length === 2, 'review: the units are named by area and each one is a button');
  t.ok(!/data-ec-act="right"/.test(html), 'review: no Right button while the unit is not chosen');
  t.ok(sb.ecNeedsUnitChoice(unsure) && sb._ecReviewNeeds(unsure), 'review: the entry needs the choice (also when it was confirmed before: no check)');
  t.ok(!sb.ecNeedsUnitChoice(Object.assign({}, unsure, { location: LOC_C })), 'review: an entry with a location needs no choice');
  const saved = await sb.ecPictureAction('place', key, northE.id);
  const list = sb.faLoad(PID).pictureMap;
  t.eq([saved, list.length, list[0].location, list[0].check, list[0].source], [true, 1, LOC_E, undefined, 'user'], 'place: the entry holds the chosen location, the user confirmed it, one entry');
  t.ok(sb.faLoad(PID).checklist.removed[key], 'place: the old key is declined, so an import of the list does not add the entry with no location again');
  const merged = sb.faMergePictureList(list, [unsure], sb.faLoad(PID).checklist.removed, 'now');
  t.eq([merged.added.length, merged.declined.length], [0, 1], 'place: the list import declines the old entry');
  // move to a unit with a unique name drops a location; to a shared name sets it
  const moved = await sb.ecPictureAction('move', sb.faPictureKey(list[0]), solo.id);
  t.eq(sb.faLoad(PID).pictureMap.map((e) => [e.equipName, e.location]), [['VAV-9', undefined]], 'move: to a unit with a unique name the entry holds no location');
  const back = await sb.ecPictureAction('move', sb.faPictureKey(sb.faLoad(PID).pictureMap[0]), north.id);
  t.eq([back, sb.faLoad(PID).pictureMap.map((e) => [e.equipName, e.location])], [true, [['Activity North', LOC_C]]], 'move: to a unit of a shared name the entry holds its location');
  const keyBefore = sb.faPictureKey(sb.faLoad(PID).pictureMap[0]);
  await sb.ecPictureAction('right', keyBefore);
  t.eq(sb.faLoad(PID).pictureMap.length, 1, 'right: unchanged for an entry with a location');
  t.done('test-checklist-same-name-units-2026-12-22');
})();
