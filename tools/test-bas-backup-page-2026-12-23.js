// tools/test-bas-backup-page-2026-12-23.js - the WebCTRL backup import on the real page (backlog 21142d60). Real headless Chromium, the real site files,
// the REAL reader (tools/trend-zip-reader.js) on 127.0.0.1 with a SYNTHETIC pack ("Test Building 1", "Room 101 - VAV-1"; no client data), every request to
// another host aborted by the harness. The page asks the reader address 127.0.0.1:8899: that one address is sent on to the test reader here. The shared
// file store is a list in this program (stand-ins for the upload and the download of app/core.js): every page of the test reads and writes the same one.
//   1 the button and the "found, not imported yet" line; opening and the review write nothing   2 the review: server, date, counts, the building map
//   2b Import is off for a user who is not signed in   3a an import that stops saves nothing and goes on where it stopped
//   3 Import: ONE save for the matrix, ONE for the air handler links, ONE for the record, each for all users although the click is minutes old; only the
//     empty path is filled; no row added   4 the second review has nothing to import; a record with no stored files is offered again
//   From here on the reader does not run. 5 Checklist: Backup (n) cells, Still to get, summary line, program line   6 the viewer from the shared store
//   7 the unit details and their seven views   8 the tree shows the areas   9 no sideways scroll at 1920, 1366 and 963
//   10 the window "WebCTRL backup" for every user: a unit that is not in the matrix, the lists of the server, the pictures
//   11 ANOTHER user on ANOTHER computer (a second browser with no reader at all) opens the same data
// PLANT=1 drops one backup picture from the pack: the picture counts the test expects must then fail.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-bas-backup-page-2026-12-23.js
'use strict';
const fs = require('fs');
const path = require('path');
const c = require('./section-s9-common.js');
const { lib, seed, sleep, PID, MX, gotoMatrix, actDump } = c;
const { createReaderServer } = require('./trend-zip-reader.js');
const { createBackupService } = require('./webctrl-backup-reader.js');
const { mkTmpDir, rmTmp } = require('./tmp-root.js');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const PLANT = process.env.PLANT === '1';
const { st, check } = c.makeChecker();
const ZIP = 'test_site_20261201_0500_full.zip';
const ZIP2 = 'test_other_20261215_0500_full.zip'; // another server
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const BUILDING = 'Test Building 1';
const BACKUP_BUILDING = 'TST Test Building 1';
const SHOTS = process.env.CH_SHOTS || ''; // a folder for the pictures of the look; no pictures when it is not set
const eq = (actual, expected, msg) => check(JSON.stringify(actual) === JSON.stringify(expected), msg + ' -> ' + JSON.stringify(actual));

const unit = (ref, name, area, extra) => Object.assign({ id: 1, ref, name, area: name.split(' - ')[0], tag: name.split(' - ')[1], path: ['Test Site', BACKUP_BUILDING].concat(area ? [area] : []), program: 'prog_a', site: 'Test Site', building: BACKUP_BUILDING, device: 'l1', notes: '', controller: '#ctl_1', airHandlers: [], airHandlerAgree: true, occupancySources: [], ownCount: 5 }, extra || {});
let unitId = 100;
const units = [
  unit('#vav_1', 'Room 101 - VAV-1', 'First Floor', { airHandlers: [{ ref: '#ahu_1', name: 'AHU-1' }] }),
  unit('#vav_2', 'Room 102 - VAV-2', 'First Floor', { airHandlers: [{ ref: '#ahu_1', name: 'AHU-1' }], notes: 'Test note' }),
  unit('#vav_3', 'Room 103 - VAV-3', 'Second Floor', { airHandlers: [{ ref: '#ahu_1', name: 'AHU-1' }, { ref: '#ahu_2', name: 'AHU-2' }] }),
  unit('#ahu_1', 'AHU-1', '', { program: 'prog_b', occupancySources: [{ unit: '#light_1', point: 'occ' }] }),
  unit('#light_1', 'Lighting 1', 'Second Floor'),
  unit('#vav_9', 'Room 109 - VAV-9', 'First Floor'), // not in the matrix
  unit('#vav_x', 'Room 900 - VAV-90', 'Ground', { building: 'TST Test Building 9', path: ['Test Site', 'TST Test Building 9', 'Ground'] }),
];
units.forEach((one) => { one.id = ++unitId; }); // 101 = Room 101 - VAV-1
const header = { server: 'test_server_one', backupDate: '2026-12-01', backupLocal: '2026-12-01 05:15:17 CST' };
const pictureRows = [
  ['logic-prog_a.png', BACKUP_BUILDING, 'Room 101 - VAV-1', 'properties: control program tab', '', '', '/Test Site/' + BACKUP_BUILDING + '/First Floor', '#vav_1'],
  ['logic-prog_a.png', BACKUP_BUILDING, 'Room 102 - VAV-2', 'properties: control program tab', '', '', '/Test Site/' + BACKUP_BUILDING + '/First Floor', '#vav_2'],
  ['graphic-page-one.png', BACKUP_BUILDING, 'Room 101 - VAV-1', 'graphic', '', '', '/Test Site/' + BACKUP_BUILDING + '/First Floor', '#vav_1'],
  ['graphic-page-two.png', BACKUP_BUILDING, 'Room 101 - VAV-1', 'graphic', '', '', '/Test Site/' + BACKUP_BUILDING + '/First Floor', '#vav_1'],
].filter((rowCells, i) => !(PLANT && i === 3));
const row = (name, extra) => Object.assign({ id: BUILDING + '||' + name, building: BUILDING, equipName: name, name, category: /AHU/.test(name) ? 'ahu' : 'vav', bacnetLocation: '', floor: '', type: '', checks: {}, points: {}, notes: '', schema: 2, pointsRaw: { 'Zone Temp': '70', 'Air Flow': '300' } }, extra || {});
const matrixRows = () => [row('Room 101 - VAV-1', { pointsRaw: { 'Zone Temp': '70', 'Air Flow': '300', 'Old Setpoint': '72' } }), row('Room 102 - VAV-2'), row('Room 103 - VAV-3'), row('AHU-1'), row('AHU-2'), row('Lighting 1'), row('Room 300 - VAV-30'), Object.assign(row('Room 200 - VAV-20', { building: 'Test Building 2', id: 'Test Building 2||Room 200 - VAV-20' }))];
const matrixOf = (rows) => ({ rows, buildings: [...new Set(rows.map((r) => r.building))], importedAt: '2026-11-05T12:00:00.000Z', totalBASPoints: 0 });
const ID101 = BUILDING + '||Room 101 - VAV-1';
const ID102 = BUILDING + '||Room 102 - VAV-2';

function makeReader(work) {
  const backupFolder = path.join(work, 'backups');
  const packFolder = path.join(work, 'packs');
  fs.mkdirSync(backupFolder, { recursive: true });
  fs.mkdirSync(path.join(work, 'trend'), { recursive: true });
  fs.writeFileSync(path.join(backupFolder, ZIP), 'synthetic zip');
  const stat = fs.statSync(path.join(backupFolder, ZIP));
  const pack = path.join(packFolder, createBackupService({}).packName({ name: ZIP, size: stat.size, mtime: Math.round(stat.mtimeMs) }));
  fs.mkdirSync(path.join(pack, 'pictures'), { recursive: true });
  fs.writeFileSync(path.join(pack, 'pack-info.json'), JSON.stringify({ _header: header, zip: ZIP, units: units.length, programsUsed: 2, networkLinks: 2, scheduleOwners: 2, schedules: 2, auditRows: 5, alarmRows: 2, trendPoints: trendRows.length }));
  fs.writeFileSync(path.join(pack, 'units.jsonl'), [JSON.stringify({ _header: header })].concat(units.map((u) => JSON.stringify(u))).join('\n') + '\n');
  fs.writeFileSync(path.join(pack, 'picture-list.csv'), ['file,library,equipment_or_program,page_shown,cited_in_audit,disposition,location,unit_ref'].concat(pictureRows.map((r) => r.join(','))).join('\n') + '\n');
  fs.writeFileSync(path.join(pack, 'trend-points.csv'), ['tid,unit_ref,point_path,source_property,oldest_sample,newest_sample,record_count'].concat(trendRows.map((r) => r.join(','))).join('\n') + '\n');
  // settings-small.jsonl, program-defaults.jsonl and audit-log.csv (SYNTHETIC): Room 101 changed 4 settings, the others nothing; the program prog_a has the defaults.
  fs.writeFileSync(path.join(pack, 'settings-small.jsonl'), [JSON.stringify({ _header: header })].concat(units.map((u) => JSON.stringify({ ref: u.ref, program: u.program, saved: u.ref === '#vav_1' ? { 'airflow/flow_tab/max_cool': '1600', 'airflow/flow_tab/max_heat': '1700', 'setpoint/setpoints/occupied_cooling': PLANT ? '74' : '72', 'zz/other': '5' } : {} }))).join('\n') + '\n');
  fs.writeFileSync(path.join(pack, 'program-defaults.jsonl'), [JSON.stringify({ _header: header }), JSON.stringify({ program: 'prog_a', units: 6, default: { 'airflow/flow_tab/max_cool': '1500', 'airflow/flow_tab/max_heat': '900', 'airflow/flow_tab/occ_min': '300', 'setpoint/setpoints/occupied_cooling': '74', 'zz/other': '4' } }), JSON.stringify({ program: 'prog_b', units: 1, default: {} })].join('\n') + '\n');
  // program-points.jsonl (SYNTHETIC, backlog b1ef7486): the points of the two programs. The programs are newer than the matrix (2026-11-05), so a stored point that the program lacks is marked.
  const programPoint = (ref, name) => [ref, 'm$baix1', name, name, '', ''];
  fs.writeFileSync(path.join(pack, 'program-points.jsonl'), [JSON.stringify({ _header: header })].concat(['prog_a', 'prog_b'].map((program) => JSON.stringify({ program, modified: '2026-12-01', points: [programPoint('zt', 'Zone Temp'), programPoint('af', 'Air Flow'), programPoint('dp', 'Damper Position')], others: [] }))).join('\n') + '\n');
  fs.writeFileSync(path.join(pack, 'unit-changes.jsonl'), JSON.stringify({ _header: header }) + '\n');
  const csvLine = (cells) => cells.map((cell) => '"' + String(cell).replace(/"/g, '""') + '"').join(',');
  const logLocation = (name) => '/Test Site/' + BACKUP_BUILDING + '/First Floor/' + name;
  fs.writeFileSync(path.join(pack, 'audit-log.csv'), [['Date', 'Description', 'Details', 'Location', 'Operator'], ['12/22/2025 6:54:04 AM', 'Edited Graphics', 'setpoint/setpoints/occupied_cooling changed from "74" to "72"\nzz/other changed to "5"', logLocation('Room 101 - VAV-1'), 'Test Operator (top)'], ['1/5/2026 8:00:00 AM', 'Download Request', '', logLocation('Room 101 - VAV-1'), 'Test Operator (top)'], ['1/6/2026 8:00:00 AM', 'Download Request', '', logLocation('Room 102 - VAV-2'), 'Test Operator (top)'], ['1/7/2026 8:00:00 AM', 'Edited Schedule', 'holiday added', '/Test Site/' + BACKUP_BUILDING, 'Second Operator'], ['1/8/2026 8:00:00 AM', 'Logged in', '', '-', 'Third Operator']].map(csvLine).join('\n') + '\n');
  // every value of a unit, the network links, the schedules, the alarms and the air handler list (SYNTHETIC)
  const lines = (records) => [JSON.stringify({ _header: header })].concat(records.map((one) => JSON.stringify(one))).join('\n') + '\n';
  fs.writeFileSync(path.join(pack, 'settings.jsonl'), lines(units.map((u) => ({ ref: u.ref, program: u.program, saved: u.ref === '#vav_1' ? { 'airflow/flow_tab/max_cool': '1600', 'zone/trend_log/log_interval': '300' } : {} }))));
  fs.writeFileSync(path.join(pack, 'links.jsonl'), lines([{ id: 1, from: '#vav_1', fromPoint: 'cooling_request', to: '#ahu_1', toPoint: 'requests_1' }, { id: 2, from: '#ahu_1', fromPoint: 'supply_temp', to: '#vav_1', toPoint: 'air_source_temp' }]));
  const weekly = (name, days) => ({ name, category: 'Occupancy', days, priority: 0, transitions: [{ time: '06:00', category_value: 'Occupied' }, { time: '18:00', category_value: 'Unoccupied' }], other: {} });
  fs.writeFileSync(path.join(pack, 'schedules.jsonl'), lines([
    { owner: '#area_1', ownerType: 502, scope: '/Test Site/' + BACKUP_BUILDING + '/First Floor', members: [], schedules: [weekly('Work Week', '01111100')] },
    { owner: 'Test Group', ownerType: 7, scope: '/Test Site', members: [{ ref: '#ahu_1', name: 'AHU-1' }], schedules: [weekly('Weekend', '00000011')] },
  ]));
  fs.writeFileSync(path.join(pack, 'alarm-events.jsonl'), lines([
    { equipment_dbid_: '101', generation_time_: '1764500000000', to_state_: '2', short_text_: 'High zone temperature', category_: 'HVAC', critical_: '1', return_time_: '1764503600000', ack_time_: '' },
    { equipment_dbid_: '106', generation_time_: '1764600000000', to_state_: '2', short_text_: 'Low airflow', category_: 'HVAC', critical_: '0', return_time_: '', ack_time_: '' },
  ]));
  fs.writeFileSync(path.join(pack, 'air-handlers.csv'), ['row_id,project,building,unit,air_handler,unit_tag,air_handler_tag,unit_ref,air_handler_ref,link_direction', 'r1,Test,' + BACKUP_BUILDING + ',Room 101 - VAV-1,AHU-1,VAV-1,AHU-1,#vav_1,#ahu_1,both', 'r2,Test,' + BACKUP_BUILDING + ',Room 102 - VAV-2,AHU-1,VAV-2,AHU-1,#vav_2,#ahu_1,one'].join('\n') + '\n');
  ['logic-prog_a.png', 'graphic-page-one.png', 'graphic-page-two.png'].forEach((name) => fs.writeFileSync(path.join(pack, 'pictures', name), PNG));
  return createReaderServer(path.join(work, 'trend'), { backupFolder, packFolder });
}

// trend-points.csv of the pack (SYNTHETIC): 3 points on #vav_1, 1 on #vav_2, 2 on a unit that is not in the matrix; PLANT drops one point of #vav_1.
const trendRows = [
  ['1', '#vav_1', 'zone_temp/trend_log', '', '2026-10-01 00:00:00.00', '2026-11-30 23:45:00.00', '1200'],
  ['2', '#vav_1', 'airflow/trend_log', '', '2026-10-01 00:00:00.00', '2026-10-20 12:00:00.00', '300'],
  ['3', '#vav_1', 'occupancy_sensor_trend', '', '2026-11-01 00:00:00.00', '2026-11-01 00:00:00.00', '1'],
  ['4', '#vav_2', 'zone_temp/trend_log', '', '2026-11-01 00:00:00.00', '2026-12-01 00:00:00.00', '40'],
  ['5', '#vav_9', 'zone_temp/trend_log', '', '2026-11-01 00:00:00.00', '2026-12-01 00:00:00.00', '2'],
  ['6', '#vav_9', 'airflow/trend_log', '', '2026-11-01 00:00:00.00', '2026-12-01 00:00:00.00', '2'],
  ['7', '#router_1', 'use_trend', '', '2026-11-01 00:00:00.00', '2026-12-01 00:00:00.00', '2'], // a device, not a unit
].filter((cells, i) => !(PLANT && i === 2));
/** A second backup in the folder of the reader: the same pack from another server. -> a function that removes it. */
function addSecondBackup(work) {
  const zip = path.join(work, 'backups', ZIP2);
  fs.writeFileSync(zip, 'synthetic zip of another server');
  const packs = path.join(work, 'packs');
  const packOf = (name) => { const stat = fs.statSync(path.join(work, 'backups', name)); return path.join(packs, createBackupService({}).packName({ name: name, size: stat.size, mtime: Math.round(stat.mtimeMs) })); };
  fs.cpSync(packOf(ZIP), packOf(ZIP2), { recursive: true });
  const info = path.join(packOf(ZIP2), 'pack-info.json');
  fs.writeFileSync(info, fs.readFileSync(info, 'utf8').replace('test_server_one', 'test_server_two').replace('2026-12-01"', '2026-12-15"'));
  return () => fs.rmSync(zip);
}
// The shared file store: { <key>: base64 }. A key that is there already is not written again (the server never changes a key).
const store = { files: new Map(), puts: [], failAfter: Infinity };
const installStore = (S) => c.installFileStore(S, store);
const signedIn = c.signedIn;
/** Opens the review of the backup file of this computer: the window opens on the shared data when the record has it. */
async function openReview(S) {
  await c.menuPick(S.page, 'Import', 'WebCTRL backup');
  await S.page.waitForFunction(() => { const session = BasBackup._state.session; return session && (session.stage === 'review' || (session.stage === 'shared' && (session.share || session.message))); }, null, { timeout: 30000 });
  const first = await S.page.evaluate(() => BasBackup._state.session.stage);
  if (first === 'shared') await S.page.click('[data-bk-review]');
  await S.page.waitForFunction(() => BasBackup._state.session && BasBackup._state.session.stage === 'review', null, { timeout: 30000 });
  await sleep(400);
  return first;
}
async function importAgain(S) {
  await S.page.click('[data-bk-import]');
  await S.page.waitForFunction(() => !document.getElementById('bk-dialog'), null, { timeout: 60000 });
  await sleep(900);
}
/** The text of each cell of the rows that a selector finds. */
const rowsOf = (S, selector) => S.page.evaluate((wanted) => [...document.querySelectorAll(wanted)].map((r) => [...r.children].map((cell) => cell.textContent.trim())), selector);
/** Opens one view (the link of a kind inside a box of the page) and waits until it is read. */
async function openView(S, scope, attribute, kind) {
  await S.page.click(scope + ' [' + attribute + '="' + kind + '"]');
  const box = scope + ' [' + attribute + '-box="' + kind + '"]';
  await S.page.waitForFunction((selector) => { const held = document.querySelector(selector); return held && held.firstChild && held.textContent !== 'Reading...'; }, box, { timeout: 20000 });
  return box;
}
const layout = (S) => S.page.evaluate(() => ({ docX: document.documentElement.scrollWidth - document.documentElement.clientWidth, bodyX: document.body.scrollWidth - window.innerWidth }));
const dialogBox = (S) => S.page.evaluate(() => { const body = document.querySelector('#bk-dialog .modal-body'); const modal = document.querySelector('#bk-dialog .modal'); return body ? { bodyX: body.scrollWidth - body.clientWidth, modalW: Math.round(modal.getBoundingClientRect().width), vw: window.innerWidth } : null; });
const cells = (S, name) => S.page.evaluate((n) => { const r = [...document.querySelectorAll('#ec-table tbody tr')].find((x) => x.children[1] && x.children[1].innerText.split('\n')[0].trim() === n); return r ? [...r.children].map((t) => t.innerText.replace(/\s+/g, ' ').trim()) : null; }, name);

/** The window "WebCTRL backup": what every user sees. The same checks run on the computer of the reader (10) and in a second browser with no reader (11). */
async function lookAtWindow(S, part) {
  const box = '#bk-dialog';
  const windowText = await S.page.innerText(box);
  check(/test_server_one/.test(windowText) && /December 1, 2026/.test(windowText) && /7 units, 2 control programs, 7 trend points, 2 network links, 5 log records/.test(windowText), part + ': the window names the server, the date and the counts of the backup');
  await S.page.selectOption('[data-bk-pick-building]', { label: BACKUP_BUILDING });
  await S.page.waitForSelector('[data-bk-pick-unit]', { timeout: 20000 });
  const names = await S.page.evaluate(() => [...document.querySelectorAll('[data-bk-pick-unit] option')].map((o) => o.textContent));
  check(names.length === 7 && names.indexOf('First Floor > Room 109 - VAV-9') > 0, part + ': the units of a building with their area, also the one that is not in the matrix (' + names.join(', ') + ')');
  await S.page.selectOption('[data-bk-pick-unit]', { label: 'First Floor > Room 109 - VAV-9' });
  await S.page.waitForSelector(box + ' [data-bk-picked-name]', { timeout: 20000 });
  await openView(S, box + ' [data-bk-facts]', 'data-bk-view', 'trends');
  check((await rowsOf(S, box + ' [data-bk-trend-row]')).length === 2, part + ': its trend points open (2)');
  await S.page.selectOption('[data-bk-pick-unit]', { label: 'First Floor > Room 101 - VAV-1' });
  await S.page.waitForFunction(() => /Room 101/.test((document.querySelector('#bk-dialog [data-bk-picked-name]') || {}).textContent || ''), null, { timeout: 20000 });
  for (const [kind, rowName, count] of [['settings', 'setting', 5], ['values', 'value', 2], ['changes', 'change', 2], ['links', 'link', 2], ['schedules', 'schedule', 1], ['alarms', 'alarm', 1]]) {
    const held = await openView(S, box + ' [data-bk-facts]', 'data-bk-view', kind);
    const found = await S.page.locator(held + ' [data-bk-' + rowName + '-row]').count();
    check(found === count, part + ': Room 101 - VAV-1, ' + kind + ': ' + found + ' of ' + count);
  }
  for (const [kind, rowName, count] of [['schedules', 'schedule', 2], ['alarms', 'alarm', 2], ['other', 'change', 2], ['trends', 'trend', 1], ['air', 'air', 2], ['pictures', 'picture', PLANT ? 3 : 4]]) {
    const held = await openView(S, box, 'data-bk-list', kind);
    const found = await S.page.locator(held + ' [data-bk-' + rowName + '-row]').count();
    check(found === count, part + ': the list of the server, ' + kind + ': ' + found + ' of ' + count);
  }
  await S.page.fill('[data-bk-other-find]', 'second operator');
  check((await S.page.locator(box + ' [data-bk-other-result] [data-bk-change-row]').count()) === 1 && /^1 record with this text/.test(await S.page.textContent('[data-bk-other-count]')), part + ': Find keeps the records with the text');
  await S.page.click(box + ' [data-bk-picture="0"]');
  await S.page.waitForSelector('#ec-viewer img', { timeout: 20000 });
  const over = await S.page.evaluate(() => { const picture = document.querySelector('#ec-viewer img'); const place = picture.getBoundingClientRect(); const top = document.elementFromPoint(place.left + place.width / 2, place.top + place.height / 2); return { width: picture.naturalWidth, onTop: !!top && !!top.closest('#ec-viewer') }; });
  check(over.width > 0 && over.onTop, part + ': a picture of the list opens in front of the window (' + JSON.stringify(over) + ')');
  await S.page.click('#ec-viewer [data-ec-close]');
  for (const [w, h] of [[1920, 1080], [1366, 768], [963, 800]]) {
    await S.page.setViewportSize({ width: w, height: h });
    await sleep(300);
    const size = await dialogBox(S);
    check(size && size.bodyX <= 0 && size.modalW <= w, '9: ' + w + ': the window with every list open has no sideways scroll (' + JSON.stringify(size) + ')');
    if (SHOTS) await S.page.screenshot({ path: path.join(SHOTS, '2026-12-25-backup-window-' + part + '-' + w + '.png') });
  }
  await S.page.setViewportSize({ width: 1920, height: 1080 });
}

/** Another user on another computer: a second browser with the saved data of the project and the same store, and no reader. */
async function secondUser(srv, data) {
  console.log('[11 another user, another computer, no reader]');
  const S = await lib.openApp('backup-page-second', REPO, srv.base);
  S.page.setDefaultTimeout(20000);
  c.installDialogs(S);
  await S.restore(data);
  await S.page.setViewportSize({ width: 1920, height: 1080 });
  await c.enter(S);
  await installStore(S);
  await S.page.evaluate(() => { window.btTzLoaderAvailable = () => false; }); // the site on another computer than the one of the reader
  const askedBefore = S.readerRequests.length;
  await gotoMatrix(S, PID);
  await sleep(1200);
  check(await S.page.evaluate(() => BasBackup.menuState(window._emActivePid).backup && !document.getElementById('em-backup-line')), '11: the item "WebCTRL backup" is in the Import menu, with no line about an import');
  const opened = await actDump(S, async () => {
    await c.menuPick(S.page, 'Import', 'WebCTRL backup');
    await S.page.waitForSelector('#bk-dialog [data-bk-counts]', { timeout: 30000 });
    await lookAtWindow(S, '11');
  });
  check(opened.writes.length === 0, '11: looking at the data writes nothing (' + opened.writes.length + ' writes)');
  check(await S.page.evaluate(() => !document.querySelector('[data-bk-review]')), '11: "Import from this computer" is not offered where no reader can run');
  await S.page.click('[data-bk-cancel]');
  check(S.readerRequests.length === askedBefore, '11: the reader was never asked (' + (S.readerRequests.length - askedBefore) + ' requests)');
  check(S.pageErrors.length === 0, '11: no page error (' + S.pageErrors.slice(0, 2).join(' | ') + ')');
  await S.close();
}

async function main(srv, readerPort, work) {
  const S = await lib.openApp('backup-page', REPO, srv.base);
  S.page.setDefaultTimeout(20000);
  c.installDialogs(S);
  let readerUp = true;
  await S.page.route('http://127.0.0.1:8899/**', async (route) => {
    if (!readerUp) return route.abort();
    const response = await route.fetch({ url: route.request().url().replace(':8899', ':' + readerPort) });
    await route.fulfill({ response });
  });
  const backup = seed.buildBackup();
  backup[MX(PID)] = matrixOf(matrixRows());
  backup['en_bas_airsource_' + PID] = { v: 1, savedAt: 't0', links: { [ID102]: { source: 'AHU-2', basis: 'confirmed', from: 'Chosen', by: 'Tester', at: '2026-11-01T00:00:00.000Z' } } };
  await S.restore(backup);
  await S.page.setViewportSize({ width: 1920, height: 1080 });
  await c.enter(S);
  await installStore(S);
  await gotoMatrix(S, PID);
  await sleep(1200);

  console.log('[1 the button and the line]');
  const line = await S.page.evaluate(() => ({ btn: BasBackup.menuState(window._emActivePid).backup, line: (document.getElementById('em-backup-line') || {}).textContent || '' }));
  check(line.btn, '1: the item "WebCTRL backup" is in the Import menu (the reader lists a backup)');
  check(line.line === 'WebCTRL backup of December 1, 2026 found, not imported yet', '1: the line says so (' + line.line + ')');
  const open = await actDump(S, async () => {
    await c.menuPick(S.page, 'Import', 'WebCTRL backup');
    await S.page.waitForFunction(() => BasBackup._state.session && BasBackup._state.session.stage === 'review', null, { timeout: 30000 });
    await sleep(500);
  });
  check(open.writes.length === 0 && open.changed.length === 0, '1: opening the review writes nothing (' + open.writes.length + ' writes)');

  console.log('[2 the review]');
  if (SHOTS) {
    // The look of the review with the refresh (backlog b1ef7486): a tall window, so that every part of the window is in the picture.
    for (const [w, h] of [[1920, 1500], [1366, 1700]]) {
      await S.page.setViewportSize({ width: w, height: h });
      await sleep(400);
      await S.page.screenshot({ path: path.join(SHOTS, '2026-12-29-refresh-review-' + w + '.png') });
    }
    await S.page.setViewportSize({ width: 1920, height: 1080 });
  }
  const text = await S.page.evaluate(() => document.querySelector('#bk-dialog').innerText);
  check(/test_server_one/.test(text) && /December 1, 2026/.test(text) && /2026-12-01 05:15:17 CST/.test(text), '2: the review names the server and the backup date');
  const review = await S.page.evaluate(() => ({ counts: BasBackup.reviewCounts(BasBackup._state.session.review), buildings: BasBackup._state.session.review.buildings, map: BasBackup._state.session.map }));
  check(review.map[BACKUP_BUILDING] === BUILDING && review.map['TST Test Building 9'] === await S.page.evaluate(() => BasBackup.NEW_BUILDING), '2: the building map is proposed from equal unit names; a backup building with no match is added as a new building by default (' + JSON.stringify(review.map) + ')');
  // Backlog af61fbbb: the default of a backup building with no match is "Add as new building": its unit gets a row in the new building, nothing is "not in this project".
  const newDefault = { matched: 7, severalUnits: 0, notInMatrix: 0, notInBackup: 2, notInProject: 0, fill: 5, equal: 2, different: 0, airAdded: 1, airChanged: 1, airSame: 0, airTwo: 1, airNotInBuilding: 0, refreshPaired: 5, refreshRenamed: 0, refreshSplit: 0, refreshAdded: 2, refreshDeleted: 0, refreshPointsAdded: 5, refreshPointsRenamed: 0, refreshPointsMarked: 1, refreshPointsOpen: 0 };
  check(JSON.stringify(review.counts) === JSON.stringify(newDefault), '2: the counts with the new building (' + JSON.stringify(review.counts) + ')');
  const newLook = await S.page.evaluate(() => ({
    selected: document.querySelector('select[data-bk-building="TST Test Building 9"]').selectedOptions[0].textContent,
    options: [...document.querySelector('select[data-bk-building="TST Test Building 9"]').options].map((o) => o.textContent),
    line: (document.querySelector('[data-bk-new-building]') || {}).textContent || '',
    units: (document.querySelector('[data-bk-new-building-units]') || {}).textContent || '',
    ann: document.querySelector('#bk-dialog').innerText.indexOf('Import adds the building "TST Test Building 9" to this project, with no meters and no area, and one row for each of its units.') >= 0,
  }));
  check(newLook.selected === 'Add as new building: TST Test Building 9' && newLook.options[1] === 'Do not add' && newLook.options.indexOf('Test Building 1') >= 0, '2: the choice per building: add as new (default), do not add, or a building of the project (' + JSON.stringify(newLook.options) + ')');
  check(/^TST Test Building 9: 1 unit\./.test(newLook.line) && /Room 900 - VAV-90/.test(newLook.units) && newLook.ann, '2: the review names the new building, its unit count and its units, and says what Import does (' + newLook.line + ')');
  // "Do not add": the unit is listed with its reason and nothing is made of it (the counts of the code before this change)
  await S.page.selectOption('select[data-bk-building="TST Test Building 9"]', '');
  await sleep(300);
  const declinedText = await S.page.evaluate(() => ({ list: (document.querySelector('[data-bk-not-added]') || {}).textContent || '', count: BasBackup.reviewCounts(BasBackup._state.session.review).notInProject }));
  check(declinedText.count === 1 && /Room 900 - VAV-90/.test(declinedText.list) && /The backup building is set to "Do not add"\./.test(declinedText.list), '2: with "Do not add" the unit is listed with its reason (' + declinedText.list + ')');
  // The refresh (backlog b1ef7486) gives a unit with no row a new row: it is matched, and the unit is not in the list "not in the matrix" any more.
  const expectCounts = { matched: 6, severalUnits: 0, notInMatrix: 0, notInBackup: 2, notInProject: 1, fill: 5, equal: 1, different: 0, airAdded: 1, airChanged: 1, airSame: 0, airTwo: 1, airNotInBuilding: 0, refreshPaired: 5, refreshRenamed: 0, refreshSplit: 0, refreshAdded: 1, refreshDeleted: 0, refreshPointsAdded: 5, refreshPointsRenamed: 0, refreshPointsMarked: 1, refreshPointsOpen: 0 };
  const declinedCounts = await S.page.evaluate(() => BasBackup.reviewCounts(BasBackup._state.session.review));
  check(JSON.stringify(declinedCounts) === JSON.stringify(expectCounts), '2: the counts with "Do not add" for the new building (' + JSON.stringify(declinedCounts) + ')');
  check(await S.page.evaluate(() => /Room 109 - VAV-9/.test(document.querySelector('[data-bk-added]').textContent)), '2: a unit that has no row is listed as a new row of the refresh, with its area and room')
  check(await S.page.evaluate(() => /Room 103 - VAV-3/.test(document.querySelector('[data-bk-air-two]').textContent) && /AHU-1 or AHU-2/.test(document.querySelector('[data-bk-air-two]').textContent)), '2: two candidate air handlers are listed, not set');
  check(await S.page.evaluate(() => { const tick = document.querySelector('[data-bk-tick]'); return !!tick && !tick.checked; }), '2: a changed air handler is unticked by default');
  const mapChange = await actDump(S, async () => {
    await S.page.selectOption('select[data-bk-building="' + BACKUP_BUILDING + '"]', '');
    await sleep(300);
  });
  check(mapChange.writes.length === 0, '2: changing the building map writes nothing');
  check(await S.page.evaluate(() => { const b = document.querySelector('[data-bk-import]'); return b.disabled && /Nothing matched/.test(b.textContent); }), '2: with no building mapped nothing matches and Import is off');
  console.log('[2b a user who is not signed in]');
  await signedIn(S, false);
  await S.page.selectOption('select[data-bk-building="' + BACKUP_BUILDING + '"]', BUILDING);
  await sleep(300);
  const closed = await S.page.evaluate(() => ({ off: document.querySelector('[data-bk-import]').disabled, text: (document.querySelector('#bk-dialog [data-bk-message]') || {}).textContent || '' }));
  check(closed.off && /^Sign in first\. Import sends the data of the backup to the shared file store/.test(closed.text), '2b: Import is off and the window says why (' + JSON.stringify(closed) + ')');
  await signedIn(S, true);
  await S.page.selectOption('select[data-bk-building="' + BACKUP_BUILDING + '"]', '');
  await S.page.selectOption('select[data-bk-building="' + BACKUP_BUILDING + '"]', BUILDING);
  await sleep(300);
  const shareFiles = (await (await fetch('http://127.0.0.1:' + readerPort + '/backup/share?name=' + ZIP)).json()).files;
  check((await S.page.evaluate(() => document.querySelector('[data-bk-share-size]').textContent)).indexOf(shareFiles.length + ' files, ') === 0, '2: the review says how many files Import sends (' + shareFiles.length + ')');
  for (const [w, h] of [[1920, 1080], [1366, 768], [963, 800]]) {
    await S.page.setViewportSize({ width: w, height: h });
    await sleep(300);
    const box = await dialogBox(S);
    check(box && box.bodyX <= 0 && box.modalW <= w, '9: ' + w + ': the review has no sideways scroll (' + JSON.stringify(box) + ')');
  }
  await S.page.setViewportSize({ width: 1920, height: 1080 });

  console.log('[3 Import]');
  const rowsBefore = await S.page.evaluate((pid) => JSON.parse(JSON.stringify(emLoadMatrix(pid).rows)), PID);
  store.failAfter = 5;
  const stopped = await actDump(S, async () => {
    await S.page.click('[data-bk-import]');
    await S.page.waitForFunction(() => BasBackup._state.session && BasBackup._state.session.stage === 'review' && BasBackup._state.session.message, null, { timeout: 30000 });
    await sleep(300);
  });
  const stopText = await S.page.evaluate(() => document.querySelector('#bk-dialog [data-bk-message]').textContent);
  check(/^The import stopped after 5 files: the shared file store answered network-error\. Nothing is saved/.test(stopText), '3a: an upload that fails three times stops the import and the window says why (' + stopText + ')');
  check(stopped.writes.length === 0 && stopped.changed.length === 0, '3a: nothing is saved by an import that stopped (' + stopped.writes.length + ' writes)');
  store.failAfter = Infinity;
  // A newer backup of this server is saved by another user while the files are sent: the save stops and writes nothing (backlog b1ef7486).
  await S.page.evaluate((pid) => {
    window.__origCommit = window._pdfUploadCommit;
    window.__raceDone = false;
    window._pdfUploadCommit = async (key, base64) => {
      if (!window.__raceDone) {
        window.__raceDone = true;
        await sset('en_bas_backup_' + pid, { servers: { test_server_one: { backupDate: '2026-12-15', units: {}, buildingMap: {} } } });
      }
      return window.__origCommit(key, base64);
    };
  }, PID);
  await S.takeWrites();
  await S.page.click('[data-bk-import]');
  await S.page.waitForFunction(() => BasBackup._state.session && BasBackup._state.session.stage === 'review' && /follows the backup of/.test(BasBackup._state.session.message || ''), null, { timeout: 60000 });
  const raced = (await S.takeWrites()).data.map((w) => String(w.k).replace(/^.*::/, ''));
  check(raced.indexOf('en_eqmatrix_' + PID) === -1 && raced.indexOf('en_bas_airsource_' + PID) === -1, '3a2: a newer backup saved by another user during the import: the matrix and the air links are not written (' + raced.join(', ') + ')');
  check(JSON.stringify(await S.page.evaluate((pid) => JSON.parse(JSON.stringify(emLoadMatrix(pid).rows)), PID)) === JSON.stringify(rowsBefore), '3a2: the matrix has the same rows as before')
  check(/follows the backup of December 15, 2026/.test(await S.page.evaluate(() => document.querySelector('#bk-dialog [data-bk-message]').textContent)), '3a2: the window says which backup is held');
  await S.page.evaluate((pid) => { window._pdfUploadCommit = window.__origCommit; return sset('en_bas_backup_' + pid, null); }, PID); // the other user's record goes away again, so the test goes on
  await sleep(300);
  await S.page.selectOption('select[data-bk-building="' + BACKUP_BUILDING + '"]', ''); // the review is drawn again, with the record as it is now
  await S.page.selectOption('select[data-bk-building="' + BACKUP_BUILDING + '"]', BUILDING);
  await sleep(300);
  // The second try: minutes pass while the files are sent (the clock of the page jumps 5 minutes). The saves must still go to all users.
  await S.page.evaluate(() => { const put = window._pdfUploadCommit; const real = Date.now.bind(Date); window._pdfUploadCommit = (key, base64) => { Date.now = () => real() + 300000; return put(key, base64); }; });
  await S.takeWrites();
  await importAgain(S);
  const putKeys = new Set(store.puts);
  check(store.puts.length === putKeys.size && putKeys.size === shareFiles.length && shareFiles.every((file) => putKeys.has('backup/test_5Fserver_5Fone/' + file.sha256)), '3a: the second try sends only the other files: every file is in the store and was sent once (' + store.puts.length + ' sent, ' + shareFiles.length + ' files)');
  const unsent = await S.page.evaluate(() => DB.getLocalOnlyKeys().map((key) => key.replace(/^.*::/, '')));
  check(['en_bas_airsource_', 'en_bas_backup_', 'en_eqmatrix_'].every((prefix) => unsent.indexOf(prefix + PID) === -1), '3: the three saves go to all users, 5 minutes after the click (kept in this browser only: ' + (unsent.filter((key) => key.indexOf(String(PID)) >= 0).join(', ') || 'none of this project') + ')');
  const writes = (await S.takeWrites()).data;
  const written = writes.map((w) => String(w.k).replace(/^.*::/, '')).sort();
  check(JSON.stringify(written) === JSON.stringify(['en_bas_airsource_' + PID, 'en_bas_backup_' + PID, 'en_eqmatrix_' + PID].sort()), '3: Import saves the matrix, the air handler links and the record, once each (' + written.join(', ') + ')');
  const rowsAfter = await S.page.evaluate((pid) => JSON.parse(JSON.stringify(emLoadMatrix(pid).rows)), PID);
  // The refresh (backlog b1ef7486): the unit "Room 109 - VAV-9" had no row and gets one; no row is removed or renamed, every earlier id is there once, in the same order.
  check(rowsAfter.length === rowsBefore.length + 1 && rowsAfter.slice(0, rowsBefore.length).map((r) => r.id).join('|') === rowsBefore.map((r) => r.id).join('|'), '3: one row was added (the unit with no row); no row was removed or renamed');
  check(rowsAfter[rowsAfter.length - 1].equipName === 'Room 109 - VAV-9' && rowsAfter[rowsAfter.length - 1].unitRef === '#vav_9', '3: the new row is the unit with no row, with its reference name');
  const changedFields = [];
  rowsBefore.forEach((before, i) => Object.keys(rowsAfter[i]).forEach((k) => { if (JSON.stringify(rowsAfter[i][k]) !== JSON.stringify(before[k])) changedFields.push(k + ':' + before.equipName); }));
  const allowedFields = /^(bacnetLocation|unitRef|serverName|program|refresh|pointsRaw|pointsGone|pointsAdded|pointRefs):/;
  check(changedFields.every((f) => allowedFields.test(f)) && changedFields.filter((f) => /^bacnetLocation:/.test(f)).length === 5, '3: only the path, the points and the refresh marks changed, on the 5 matched rows (' + changedFields.length + ' fields)');
  const oldPointsKept = rowsBefore.every((before, i) => Object.keys(before.pointsRaw).every((name) => name in rowsAfter[i].pointsRaw || (rowsAfter[i].pointsGone && name in rowsAfter[i].pointsGone)));
  check(oldPointsKept && rowsAfter[0].pointsGone['Old Setpoint'].value === '72' && rowsAfter[0].pointsRaw['Damper Position'] === '' && rowsAfter[0].pointsAdded['Damper Position'] === '2026-12-01', '3: a stored point is never lost (a point that the program lacks moves to "not in the present program" with its value); a point of the program is added with no value');
  const newRow = rowsAfter[rowsAfter.length - 1];
  check(Object.keys(newRow.pointsRaw).sort().join('|') === 'Air Flow|Damper Position|Zone Temp' && Object.values(newRow.pointsRaw).every((value) => value === ''), '3: the new row has all the points of its program and no value');
  check(rowsAfter.find((r) => r.id === ID101).bacnetLocation === '/Test Site/' + BACKUP_BUILDING + '/First Floor', '3: the path has the form "/Site/Building/Area" that the CSV import writes');
  check(rowsAfter.filter((r) => r.building === 'Test Building 2' || r.equipName === 'Room 300 - VAV-30').every((r) => !r.bacnetLocation), '3: rows that the backup does not hold keep an empty path');
  const saved = await S.page.evaluate((pid) => ({ links: sget('en_bas_airsource_' + pid, null), record: sget('en_bas_backup_' + pid, null) }), PID);
  check(saved.links.links[ID101] && saved.links.links[ID101].source === 'AHU-1' && /WebCTRL backup of December 1, 2026/.test(saved.links.links[ID101].from), '3: the new air handler link says where it came from: ' + JSON.stringify(saved.links.links[ID101] && saved.links.links[ID101].from));
  check(saved.links.links[ID102].source === 'AHU-2', '3: the changed air handler link was not replaced (unticked)');
  const server = saved.record && saved.record.servers.test_server_one;
  check(!!server && server.backupDate === '2026-12-01' && Object.keys(server.units).length === 6 && server.units[ID101].graphics === (PLANT ? 1 : 2) && server.units[ID101].logic === 1, '3: the record holds 6 units (5 rows and the new row) with the picture counts, the date and the file (' + (server ? JSON.stringify(server.units[ID101]) : 'no record') + ')');
  check(server && server.units[BUILDING + '||AHU-1'].occupancy[0] === 'Lighting 1' && server.units[ID102].notes === 'Test note', '3: occupancy sensor units and notes are in the record');
  check(JSON.stringify(saved.record).length < 300000, '3: the record is small (' + JSON.stringify(saved.record).length + ' bytes for 5 units)');
  check(server && server.share && server.share.files === shareFiles.length && server.share.key === 'backup/test_5Fserver_5Fone/' + server.share.sha256 && store.files.has(server.share.key), '3: the record holds the pointer to the stored files (' + JSON.stringify(server && server.share) + ')');
  check((await S.page.evaluate(() => (document.getElementById('em-backup-line') || {}).textContent || '')) === '', '3: after Import the "not imported yet" line is gone');
  check(!!(await S.page.evaluate((pid) => sget('en_audit_' + pid, null) === null || !(sget('en_audit_' + pid, null).pictureMap || []).length, PID)), '3: no picture was written into the picture list');

  {
    // A refreshed row on the page (backlog b1ef7486): the drawer "All Points" of a row with a point that left the program, and of the new row; the look when SHOTS is set.
    await S.page.click('#em-raw-btn');
    await sleep(800);
    const drawerOf = async (id) => {
      await S.page.evaluate((rowId) => emTogglePointDrawer(rowId), id); // the function that the point-count cell calls
      await sleep(600);
      return S.page.evaluate(() => {
        const cell = [...document.querySelectorAll('td[colspan]')].find((td) => td.querySelector('table'));
        if (!cell) return null;
        cell.scrollIntoView({ block: 'start' });
        const rowOf = (name) => { const tr = [...cell.querySelectorAll('tr')].find((one) => one.children[0] && one.children[0].textContent.trim() === name); return tr ? [...tr.children].map((td) => td.textContent.trim()).join(' | ') : null; };
        const gone = cell.querySelector('details[data-em-points-gone]');
        return { damper: rowOf('Damper Position'), zone: rowOf('Zone Temp'), goneSummary: gone ? gone.querySelector('summary').textContent : '', goneText: gone ? gone.textContent : '', allText: cell.textContent };
      });
    };
    const shown = {};
    for (const [w, h] of [[1920, 1080], [1366, 768]]) {
      await S.page.setViewportSize({ width: w, height: h });
      for (const id of [ID101, BUILDING + '||Room 109 - VAV-9']) {
        shown[id] = await drawerOf(id);
        await sleep(300);
        if (SHOTS && shown[id]) await S.page.screenshot({ path: path.join(SHOTS, '2026-12-29-refresh-row-' + (id === ID101 ? 'point-left' : 'new-row') + '-' + w + '.png') });
        await S.page.evaluate((rowId) => emTogglePointDrawer(rowId), id);
        await sleep(300);
      }
    }
    const old = shown[ID101];
    const fresh = shown[BUILDING + '||Room 109 - VAV-9'];
    check(!!old && /\u2014/.test(old.damper || '') && !/empty/.test(old.damper || ''), '3b: a point that the refresh added shows a dash, never "empty", never 0 (' + (old && old.damper) + ')');
    check(!!old && /70/.test(old.zone || ''), '3b: a stored value stays (' + (old && old.zone) + ')');
    check(!!old && /Not in the present program \(1\)/.test(old.goneSummary) && /Old Setpoint/.test(old.goneText) && /72/.test(old.goneText), '3b: one click shows the point that left the program, with its value (' + (old && old.goneSummary) + ')');
    check(!!old && !/Old Setpoint/.test(old.allText.replace(old.goneText, '')), '3b: that point is not in the default list');
    check(!!fresh && /\u2014/.test(fresh.damper || '') && !fresh.goneSummary, '3b: the new row shows a dash for each point and has no "not in the present program" line (' + (fresh && fresh.damper) + ')');
    await S.page.setViewportSize({ width: 1920, height: 1080 });
    await S.page.click('#em-audit-btn');
    await sleep(500);
  }

  console.log('[4 the second review]');
  let firstStage = '';
  const second = await actDump(S, async () => { firstStage = await openReview(S); });
  check(firstStage === 'shared', '4: with the data in the shared store the window opens on that data; "Import from this computer" opens the review (' + firstStage + ')');
  const secondInfo = await S.page.evaluate(() => ({ button: document.querySelector('[data-bk-import]').textContent, off: document.querySelector('[data-bk-import]').disabled, counts: BasBackup.reviewCounts(BasBackup._state.session.review) }));
  check(secondInfo.off && /Nothing to import/.test(secondInfo.button) && secondInfo.counts.fill === 0 && secondInfo.counts.equal === 6 && secondInfo.counts.airChanged === 1, '4: the second review has nothing to import (' + JSON.stringify(secondInfo) + ')');
  check(second.writes.length === 0, '4: the second review writes nothing');
  await S.page.click('[data-bk-cancel]');

  console.log('[4a a second server]');
  const removeSecond = addSecondBackup(work);
  await gotoMatrix(S, PID);
  await sleep(1200);
  check((await S.page.evaluate(() => (document.getElementById('em-backup-line') || {}).textContent || '')) === '', '4a: the backup of another server is not named as "not imported yet" in this project');
  const pickWrites = await actDump(S, async () => {
    await openReview(S);
    const choice = await S.page.evaluate(() => { const pick = document.querySelector('[data-bk-file-pick]'); return pick && { files: [...pick.options].map((o) => o.value), value: pick.value }; });
    eq(choice, { files: [ZIP2, ZIP], value: ZIP2 }, '4a: the review names every backup file of the reader, the newest is picked');
    await S.page.selectOption('[data-bk-file-pick]', ZIP);
    await S.page.waitForFunction((name) => { const session = BasBackup._state.session; return session && session.stage === 'review' && session.pack.file.name === name; }, ZIP, { timeout: 30000 });
    check(await S.page.evaluate((name) => /Server test_server_one/.test(document.querySelector('#bk-dialog').innerText) && document.querySelector('[data-bk-file-pick]').value === name, ZIP), '4a: another file in the choice opens the review of that file');
    if (SHOTS) await S.page.screenshot({ path: path.join(SHOTS, 'file-pick.png') });
  });
  check(pickWrites.writes.length === 0, '4a: the choice writes nothing');
  await S.page.click('[data-bk-cancel]');
  removeSecond();

  console.log('[4b a record imported before the counts]');
  const counted = await S.page.evaluate((pid) => { const rec = sget('en_bas_backup_' + pid, null); return Object.keys(rec.servers.test_server_one.units).map((id) => rec.servers.test_server_one.units[id].trendPoints); }, PID);
  check(JSON.stringify(counted.slice().sort()) === JSON.stringify([0, 0, 0, 1, 2, 3]), '4b: the counts are 3, 2, 1 and three units with none (' + counted.join(', ') + ')');
  await S.page.evaluate(async (pid) => { const rec = JSON.parse(JSON.stringify(sget('en_bas_backup_' + pid, null))); Object.values(rec.servers.test_server_one.units).forEach((one) => { delete one.trendPoints; }); await sset('en_bas_backup_' + pid, rec); }, PID);
  await openReview(S);
  const old = await S.page.evaluate(() => ({ button: document.querySelector('[data-bk-import]').textContent, off: document.querySelector('[data-bk-import]').disabled, counts: BasBackup.reviewCounts(BasBackup._state.session.review) }));
  check(!old.off && old.button === 'Import' && old.counts.fill === 0 && old.counts.airChanged === 1, '4b: a record with no counts: Import is offered although no path or air handler is new (' + JSON.stringify(old) + ')');
  const sentBefore = store.puts.length;
  await importAgain(S);
  check(store.puts.length === sentBefore, '4b: the files are in the store already: none is sent again (' + (store.puts.length - sentBefore) + ' sent)');
  const again = await S.page.evaluate((pid) => { const rec = sget('en_bas_backup_' + pid, null); return Object.keys(rec.servers.test_server_one.units).map((id) => rec.servers.test_server_one.units[id].trendPoints).sort(); }, PID);
  check(JSON.stringify(again) === JSON.stringify([0, 0, 0, 1, 2, 3]), '4b: after Import the counts are in the record (' + again.join(', ') + ')');

  console.log('[4c a record imported before the shared store]');
  await S.page.evaluate(async (pid) => { const rec = JSON.parse(JSON.stringify(sget('en_bas_backup_' + pid, null))); delete rec.servers.test_server_one.share; await sset('en_bas_backup_' + pid, rec); await BasBackup.mountButton(pid); }, PID);
  const waits = await S.page.evaluate(() => (document.getElementById('em-backup-line') || {}).textContent || '');
  check(waits === 'WebCTRL backup of December 1, 2026: import it again to share its data with every user', '4c: the line beside the button says so on the computer of the reader (' + waits + ')');
  await S.page.evaluate((id) => emShowComplianceDetail(id), ID101);
  await sleep(500);
  const notShared = await S.page.textContent(await openView(S, '[data-bk-facts]', 'data-bk-view', 'settings'));
  check(/was imported before the site shared the backup data\. Import it again/.test(notShared), '4c: a view of such a record says what to do (' + notShared + ')');
  await S.page.evaluate(() => emCloseComplianceDetail());
  const oldStage = await openReview(S);
  check(oldStage === 'review' && (await S.page.evaluate(() => !document.querySelector('[data-bk-import]').disabled)), '4c: the window opens on the review and Import is offered (' + oldStage + ')');
  await importAgain(S);
  check(await S.page.evaluate((pid) => !!sget('en_bas_backup_' + pid, null).servers.test_server_one.share, PID), '4c: after Import the record has its pointer to the stored files');
  check((await S.page.evaluate(() => (document.getElementById('em-backup-line') || {}).textContent || '')) === '', '4c: and the line is gone');
  console.log('[4d a backup building that is not in the project: Import adds it]');
  const NEW_B = 'TST Test Building 9';
  const NEW_ID = NEW_B + '||Room 900 - VAV-90';
  await openReview(S);
  const keptChoice = await S.page.evaluate((name) => ({ map: BasBackup._state.session.map[name], none: BasBackup.NEW_BUILDING }), NEW_B);
  check(keptChoice.map === '', '4d: the choice "Do not add" of the first import is kept (' + JSON.stringify(keptChoice) + ')');
  const buildingsBefore = await S.page.evaluate((pid) => ({ names: getUDBldgs(pid).map((b) => b.name), scope: projects.find((p) => String(p.id) === String(pid)).scope, customer: getCustomerBuildings(projects.find((p) => String(p.id) === String(pid)).customerId || 'cust_' + pid).length, rows: emLoadMatrix(pid).rows.length }), PID);
  await S.page.selectOption('select[data-bk-building="' + NEW_B + '"]', await S.page.evaluate(() => BasBackup.NEW_BUILDING));
  await sleep(300);
  check(await S.page.evaluate(() => { const b = document.querySelector('[data-bk-import]'); return !b.disabled && b.textContent === 'Import'; }), '4d: with "Add as new building" Import is offered');
  await S.takeWrites();
  await S.page.click('[data-bk-import]');
  await S.page.waitForFunction(() => !document.getElementById('bk-dialog'), null, { timeout: 60000 });
  await sleep(900);
  const toast = await c.toastText(S, /WebCTRL backup of .*building.* added/);
  check(/1 building and 1 unit added/.test(toast), '4d: the message says how many buildings and units were added (' + toast + ')');
  const added = (await S.takeWrites()).data.map((w) => String(w.k).replace(/^.*::/, '')).sort();
  check(added.indexOf('en_eqmatrix_' + PID) >= 0 && added.indexOf('en_bas_backup_' + PID) >= 0 && added.indexOf('en_projects') >= 0 && added.every((k) => /^(en_eqmatrix_|en_bas_backup_|en_projects|en_utility)/.test(k)), '4d: Import saves the project, its utility data, the matrix and the record, and nothing else (' + added.join(', ') + ')');
  const buildingsAfter = await S.page.evaluate(({ pid, name }) => {
    const proj = projects.find((p) => String(p.id) === String(pid));
    const made = getUDBldgs(pid).filter((b) => b.name === name);
    const data = emLoadMatrix(pid);
    return { names: getUDBldgs(pid).map((b) => b.name), scope: proj.scope, made: made.map((b) => ({ sqft: b.sqft, meters: b.meters })), customer: getCustomerBuildings(proj.customerId || 'cust_' + pid).length, rows: data.rows.length, newRow: data.rows.filter((r) => r.building === name).map((r) => [r.id, r.unitRef, r.serverName, r.program, r.bacnetLocation]), list: data.buildings, record: sget('en_bas_backup_' + pid, null).servers.test_server_one };
  }, { pid: PID, name: NEW_B });
  check(buildingsAfter.names.length === buildingsBefore.names.length + 1 && buildingsAfter.names.indexOf(NEW_B) >= 0 && buildingsAfter.scope.buildingIds.length === buildingsBefore.scope.buildingIds.length + 1 && buildingsAfter.customer === buildingsBefore.customer + 1, '4d: the project has one new building, in its scope (' + buildingsBefore.names.length + ' -> ' + buildingsAfter.names.length + ')');
  check(buildingsAfter.made.length === 1 && buildingsAfter.made[0].sqft === 0 && buildingsAfter.made[0].meters.length === 0, '4d: the new building has no meters and no area (' + JSON.stringify(buildingsAfter.made) + ')');
  check(buildingsAfter.rows === buildingsBefore.rows + 1 && JSON.stringify(buildingsAfter.newRow) === JSON.stringify([[NEW_ID, '#vav_x', 'test_server_one', 'prog_a', '/Test Site/' + NEW_B + '/Ground']]) && buildingsAfter.list.indexOf(NEW_B) >= 0, '4d: the unit has its row in the new building, with the reference, server, program and area (' + JSON.stringify(buildingsAfter.newRow) + ')');
  check(buildingsAfter.record.buildingMap[NEW_B] === NEW_B && !buildingsAfter.record.declined && !!buildingsAfter.record.units[NEW_ID], '4d: the record keeps the building name for the next import and holds the unit (' + JSON.stringify(buildingsAfter.record.buildingMap) + ')');
  await openReview(S);
  const secondNew = await S.page.evaluate((name) => ({ off: document.querySelector('[data-bk-import]').disabled, text: document.querySelector('[data-bk-import]').textContent, chosen: document.querySelector('select[data-bk-building="' + name + '"]').value, notAdded: !!document.querySelector('[data-bk-not-added]') }), NEW_B);
  check(secondNew.off && /Nothing to import/.test(secondNew.text) && secondNew.chosen === NEW_B && !secondNew.notAdded, '4d: a second import adds nothing: the building is matched by its name (' + JSON.stringify(secondNew) + ')');
  await S.page.click('[data-bk-cancel]');
  readerUp = false; // from here on no reader runs: every view must work without it

  console.log('[5 the Checklist]');
  await S.page.click('#em-checklist-btn');
  await sleep(1200);
  const u101 = await cells(S, 'Room 101 - VAV-1');
  check(u101 && u101[0] === BUILDING + ' / First Floor', '5: the area of the unit is shown (' + (u101 && u101[0]) + ')');
  check(u101 && u101[4] === 'Take, Backup (' + (PLANT ? 1 : 2) + ')', '5: the Graphic cell shows Take and Backup (2) (' + (u101 && u101[4]) + ')');
  check(u101 && u101[5] === 'Backup (1)', '5: the Program cell shows Backup (1) (' + (u101 && u101[5]) + ')');
  check(u101 && /Graphic picture/.test(u101[11]) && !/Program picture/.test(u101[11]), '5: a backup graphic does not remove "Graphic picture" from Still to get; a backup logic picture removes "Program picture" (' + (u101 && u101[11]) + ')');
  check(u101 && /Program prog_a/.test(u101[1]), '5: the control program is under the unit name (' + (u101 && u101[1]) + ')');
  const ahu = await cells(S, 'AHU-1');
  check(ahu && /Program prog_b/.test(ahu[1]) && /Occupancy sensor units: 1/.test(ahu[1]), '5: occupancy sensor units are counted under the unit name (' + (ahu && ahu[1]) + ')');
  const u102 = await cells(S, 'Room 102 - VAV-2');
  check(u102 && u102[12] === 'Fed by AHU-2', '5: the air handler cell is the present one: the link that was saved stays (' + (u102 && u102[12]) + ')');
  const u101air = u101 && u101[12];
  check(u101air === 'Fed by AHU-1', '5: the air handler cell shows the link of the backup (' + u101air + ')');
  const summary = await S.page.evaluate(() => [...document.querySelectorAll('#ec-summary [data-ec-line]')].map((e) => e.innerText.trim()));
  check(summary.some((l) => /^WebCTRL backup: 7 of 10 units\. Backup of December 1, 2026, server test_server_one/.test(l)), '5: the block "What we have" says the backup date and server (' + summary.filter((l) => /backup/i.test(l)).join(' | ') + ')');
  check(u101 && u101[9] === 'None. 3 in WebCTRL', '5: the Trends cell adds the count of WebCTRL (' + (u101 && u101[9]) + ')');
  const noPoints = await cells(S, 'AHU-1');
  check(noPoints && noPoints[9] === 'None. 0 in WebCTRL', '5: a unit with no trend point in the backup says 0 (' + (noPoints && noPoints[9]) + ')');
  const noBackup = await cells(S, 'Room 300 - VAV-30');
  check(noBackup && noBackup[9] === 'None', '5: a unit with no backup record keeps the present text (' + (noBackup && noBackup[9]) + ')');
  check(summary.some((l) => /^Trends: .*\. WebCTRL has trend points on 3 of 10 units \(backup of December 1, 2026\)$/.test(l)), '5: the Trends line says how many units have trend points in WebCTRL (' + summary.filter((l) => /^Trends/.test(l)).join(' | ') + ')');
  check(summary.some((l) => /^WebCTRL areas: 7 of 10 units/.test(l)), '5: "WebCTRL areas" counts the 7 filled paths (the unit of the new building has its path)');

  console.log('[6 the viewer]');
  const viewerWrites = await actDump(S, async () => {
    await S.page.evaluate(() => { const r = [...document.querySelectorAll('#ec-table tbody tr')].find((x) => x.children[1].innerText.indexOf('Room 101 - VAV-1') === 0); r.querySelector('a[data-bk-kind="graphic"]').click(); });
    await S.page.waitForSelector('#ec-viewer img', { timeout: 20000 });
    await sleep(500);
  });
  const viewer = await S.page.evaluate(() => ({ title: document.querySelector('#ec-viewer .modal-title').textContent, imgs: [...document.querySelectorAll('#ec-viewer img')].map((i) => i.naturalWidth), buttons: document.querySelectorAll('#ec-viewer button[data-ec-act]').length, addMore: document.querySelectorAll('#ec-viewer [data-ec-addmore]').length }));
  check(/WebCTRL backup, December 1, 2026: no live values/.test(viewer.title), '6: the viewer title says the backup date and "no live values" (' + viewer.title + ')');
  check(viewer.imgs.length === (PLANT ? 1 : 2) && viewer.imgs.every((w) => w > 0), '6: the pictures are loaded from the shared file store (' + viewer.imgs.length + ')');
  check(viewer.buttons === 0 && viewer.addMore === 0, '6: the viewer offers no Remove and no Add more for backup pictures');
  check(viewerWrites.writes.length === 0, '6: opening the pictures writes nothing');
  await S.page.click('#ec-viewer [data-ec-close]');
  await S.page.evaluate(() => { const r = [...document.querySelectorAll('#ec-table tbody tr')].find((x) => x.children[1].innerText.indexOf('Room 101 - VAV-1') === 0); r.querySelector('a[data-bk-kind="program"]').click(); });
  await S.page.waitForSelector('#ec-viewer img', { timeout: 20000 });
  check(/Program \(WebCTRL backup, December 1, 2026\)$/.test(await S.page.evaluate(() => document.querySelector('#ec-viewer .modal-title').textContent)), '6: the title of a program picture says the backup date');
  await S.page.click('#ec-viewer [data-ec-close]');
  await signedIn(S, false);
  await S.page.evaluate(() => { const r = [...document.querySelectorAll('#ec-table tbody tr')].find((x) => x.children[1].innerText.indexOf('Room 101 - VAV-1') === 0); r.querySelector('a[data-bk-kind="program"]').click(); });
  await sleep(1000);
  check(/^Sign in to open the data of the WebCTRL backup/.test(await S.page.evaluate(() => document.getElementById('toastMsg').textContent)) && (await S.page.evaluate(() => !document.getElementById('ec-viewer'))), '6: a user who is not signed in gets the reason, not an empty viewer');
  await signedIn(S, true);

  console.log('[7 the unit details]');
  await S.page.evaluate((id) => emShowComplianceDetail(id), ID101);
  await sleep(700);
  const detail = await S.page.evaluate(() => (document.querySelector('[data-bk-facts]') || {}).innerText || '');
  check(/WebCTRL backup, December 1, 2026/i.test(detail) && /test_server_one/.test(detail) && /prog_a/.test(detail) && /AHU-1/.test(detail) && /First Floor/.test(detail), '7: the unit details hold the backup block with its date (' + detail.replace(/\s+/g, ' ') + ')');
  check(/Trend points in WebCTRL \(backup of December 1, 2026\): 3/.test(detail), '7: the unit details say how many trend points WebCTRL has (' + detail.replace(/\s+/g, ' ') + ')');
  const listWrites = await actDump(S, async () => {
    await openView(S, '[data-bk-facts]', 'data-bk-view', 'trends');
  });
  const listed = await S.page.evaluate(() => [...document.querySelectorAll('[data-bk-facts] [data-bk-trend-row]')].map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
  check(listed.length === 3 && /^airflow\/trend_log/.test(listed[0]) && /No new sample since October 20, 2026/.test(listed[0]) && /^zone_temp\/trend_log/.test(listed[2]), '7: the list has as many lines as the count, sorted by name, with the mark (' + listed.join(' | ') + ')');
  check(listWrites.writes.length === 0, '7: opening the list writes nothing');
  await S.page.click('[data-bk-facts] [data-bk-view="trends"]');
  check((await S.page.evaluate(() => document.querySelectorAll('[data-bk-facts] [data-bk-trend-row]').length)) === 0, '7: the link closes the list again');
  await signedIn(S, false);
  const signText = await S.page.textContent(await openView(S, '[data-bk-facts]', 'data-bk-view', 'trends'));
  check(/^Sign in to open the data of the WebCTRL backup/.test(signText), '7: a user who is not signed in reads the reason in place of the list (' + signText + ')');
  await S.page.click('[data-bk-facts] [data-bk-view="trends"]');
  await signedIn(S, true);

  console.log('[7b the settings and the changes of a unit]');
  check(/Settings in WebCTRL \(backup of December 1, 2026\)/.test(detail) && /Changes by operators \(backup of December 1, 2026\)/.test(detail) && /Show the settings/.test(detail) && /Show the changes/.test(detail), '7b: the unit details have the lines "Settings in WebCTRL" and "Changes by operators" with their links');
  const settingsWrites = await actDump(S, async () => {
    await openView(S, '[data-bk-facts]', 'data-bk-view', 'settings');
  });
  const settingRows = await S.page.evaluate(() => [...document.querySelectorAll('[data-bk-facts] [data-bk-setting-row]')].map((r) => [...r.children].map((cell) => cell.textContent.trim())));
  eq(settingRows, [
    ['Cooling maximum', '1,600 CFM', '1,500 CFM'], ['Heating maximum', '1,700 CFM', '900 CFM'], ['Occupied minimum', '300 CFM (program value)', '300 CFM'], ['Occupied cooling', '72 \u00B0F', '74 \u00B0F'], ['zz/other', '5', '4'],
  ], '7b: the settings: value of the unit, program value, unit; an unchanged value says "program value"');
  check(settingsWrites.writes.length === 0, '7b: opening the settings writes nothing');
  if (SHOTS) await S.page.screenshot({ path: path.join(SHOTS, '2026-12-23-unit-settings-detail-1920.png') });
  await openView(S, '[data-bk-facts]', 'data-bk-view', 'changes');
  const changeRows = await S.page.evaluate(() => [...document.querySelectorAll('[data-bk-facts] [data-bk-change-row]')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()));
  check(changeRows.length === 2 && /^Jan 5, 2026, 8:00 AM\s*Download Request/.test(changeRows[0]) && /^Dec 22, 2025, 6:54 AM\s*Edited Graphics\s*setpoint\/setpoints\/occupied_cooling changed from "74" to "72"\s*zz\/other changed to "5"\s*Test Operator/.test(changeRows[1]), '7b: the changes of Room 101: 2 records (the log holds 3 with a location; one is Room 102), newest first (' + changeRows.join(' | ') + ')');
  await openView(S, '[data-bk-facts]', 'data-bk-view', 'values');
  eq([await rowsOf(S, '[data-bk-facts] [data-bk-value-row]'), (await rowsOf(S, '[data-bk-facts] [data-bk-program-row]')).length], [[['airflow/flow_tab/max_cool', '1600', '1500'], ['zone/trend_log/log_interval', '300', 'None']], 4], '7b: all values: each saved value with the value of the program, and the values that the unit does not change');
  await openView(S, '[data-bk-facts]', 'data-bk-view', 'links');
  eq(await rowsOf(S, '[data-bk-facts] [data-bk-link-row]'), [['cooling_request', 'Links to', BACKUP_BUILDING + ' > AHU-1', 'requests_1'], ['air_source_temp', 'Linked from', BACKUP_BUILDING + ' > AHU-1', 'supply_temp']], '7b: the network links of the unit, with the building and the name of the other unit');
  await openView(S, '[data-bk-facts]', 'data-bk-view', 'schedules');
  eq(await rowsOf(S, '[data-bk-facts] [data-bk-schedule-row]'), [['Work Week', 'Occupancy', 'Monday to Friday', '06:00 Occupied, 18:00 Unoccupied', '0']], '7b: the schedule of the area of the unit (the schedule group of another unit is not listed)');
  await openView(S, '[data-bk-facts]', 'data-bk-view', 'alarms');
  eq((await rowsOf(S, '[data-bk-facts] [data-bk-alarm-row]')).map((r) => r.slice(1, 5)), [['Alarm', 'High zone temperature', 'HVAC', 'Yes']], '7b: the alarms of this unit only');
  for (const [w, h] of [[1920, 1080], [1366, 768], [963, 800]]) {
    await S.page.setViewportSize({ width: w, height: h });
    await sleep(400);
    const L = await layout(S);
    check(L.docX <= 0 && L.bodyX <= 0, '7b: ' + w + ': the unit details with six views open have no sideways scroll (' + JSON.stringify(L) + ')');
    if (SHOTS) await S.page.screenshot({ path: path.join(SHOTS, '2026-12-23-unit-settings-changes-' + w + '.png') });
  }
  await S.page.setViewportSize({ width: 1920, height: 1080 });
  await S.page.click('[data-bk-facts] [data-bk-view="settings"]');
  await S.page.click('[data-bk-facts] [data-bk-view="changes"]');
  check((await S.page.evaluate(() => document.querySelectorAll('[data-bk-setting-row], [data-bk-change-row]').length)) === 0, '7b: both links close their lists again');
  await S.page.evaluate(() => emCloseComplianceDetail());

  console.log('[7c compare the settings]');
  const compareOpen = await actDump(S, async () => {
    await c.menuPick(S.page, 'Import', 'WebCTRL backup');
    await S.page.waitForSelector('#bk-dialog [data-bk-compare]', { timeout: 30000 });
    await S.page.click('[data-bk-compare]');
    await S.page.waitForSelector('#bk-compare [data-bk-compare-row]', { timeout: 30000 });
  });
  const compareLines = await S.page.evaluate(() => [...document.querySelectorAll('#bk-compare [data-bk-compare-row]')].map((r) => [...r.children].map((cell) => cell.textContent.trim())));
  eq(compareLines, [
    [BACKUP_BUILDING, 'prog_a', 'First Floor > Room 101 - VAV-1', 'Heating maximum against cooling maximum', 'Above (1,700 CFM against 1,600 CFM)', '4 of 5 units: Below'],
    [BACKUP_BUILDING, 'prog_a', 'First Floor > Room 101 - VAV-1', 'Occupied cooling', '72 \u00B0F', '4 of 5 units: 74 \u00B0F'],
  ], '7c: the compare list: Room 101 against the 4 other units of its building and program (the building with 1 unit is not compared)');
  check(compareOpen.writes.length === 0, '7c: opening the compare list writes nothing');
  check((await S.page.evaluate(() => document.querySelector('[data-bk-compare-count]').textContent)) === '2' && (await S.page.evaluate(() => !document.querySelector('[data-bk-compare-xlsx]').disabled)), '7c: the count of lines and the button "Download Excel"');
  await S.page.selectOption('[data-bk-compare-building]', { label: 'All buildings' });
  check((await S.page.evaluate(() => [...document.querySelectorAll('[data-bk-compare-building] option')].map((o) => o.textContent).join('|'))) === 'All buildings|' + BACKUP_BUILDING, '7c: the filter lists the buildings that have a compared group');
  const download = S.page.waitForEvent('download', { timeout: 30000 });
  await S.page.click('[data-bk-compare-xlsx]');
  const file = await download;
  check(/^webctrl-backup-compare-settings-.*\.xlsx$/.test(file.suggestedFilename()), '7c: the Excel download has a name (' + file.suggestedFilename() + ')');
  for (const [w, h] of [[1920, 1080], [1366, 768], [963, 800]]) {
    await S.page.setViewportSize({ width: w, height: h });
    await sleep(400);
    const L = await S.page.evaluate(() => { const body = document.querySelector('#bk-compare .modal-body'); return { docX: document.documentElement.scrollWidth - document.documentElement.clientWidth, bodyX: body.scrollWidth - body.clientWidth }; });
    check(L.docX <= 0 && L.bodyX <= 0, '7c: ' + w + ': the compare window has no sideways scroll (' + JSON.stringify(L) + ')');
    if (SHOTS) await S.page.screenshot({ path: path.join(SHOTS, '2026-12-23-unit-settings-compare-' + w + '.png') });
  }
  await S.page.setViewportSize({ width: 1920, height: 1080 });
  await S.page.click('[data-bk-compare-close]');
  await lookAtWindow(S, '10');
  await S.page.click('[data-bk-cancel]');

  console.log('[8 the tree and the layout]');
  await S.page.setViewportSize({ width: 1920, height: 1080 });
  await S.page.click('#em-checklist-btn');
  await sleep(900);
  const treeRow = (id) => '#em-tree [data-id="' + id + '"]';
  if ((await S.page.getAttribute(treeRow('p:' + BUILDING), 'aria-expanded')) !== 'true') await S.page.click(treeRow('p:' + BUILDING) + ' [data-act=toggle]');
  await sleep(300);
  const treeIds = await S.page.evaluate(() => [...document.querySelectorAll('#em-tree [data-id]')].map((e) => e.getAttribute('data-id')));
  check(treeIds.indexOf('p:' + BUILDING + '/First Floor') >= 0 && treeIds.indexOf('p:' + BUILDING + '/Second Floor') >= 0, '8: the tree shows the area of the backup under the building (' + treeIds.filter((id) => /Floor/.test(id)).join(', ') + ')');
  await S.page.click('#em-checklist-btn');
  await sleep(900);
  for (const [w, h] of [[1920, 1080], [1366, 768], [963, 800]]) {
    await S.page.setViewportSize({ width: w, height: h });
    await sleep(500);
    const L = await layout(S);
    check(L.docX <= 0 && L.bodyX <= 0, '9: ' + w + ': the Checklist has no sideways scroll (' + JSON.stringify(L) + ')');
  }
  check(S.pageErrors.length === 0, '0: no page error (' + S.pageErrors.slice(0, 2).join(' | ') + ')');
  const data = await S.dump();
  await S.close();
  await secondUser(srv, data);
}

(async () => {
  const work = mkTmpDir('2026-12-23-backup-page-');
  const reader = makeReader(work);
  await new Promise((resolve) => reader.listen(0, '127.0.0.1', resolve));
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await main(srv, reader.address().port, work);
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
    reader.close();
    rmTmp(work);
  }
  console.log('[bas backup page] ' + st.passed + ' passed, ' + st.failed + ' failed');
  process.exit(st.failed ? 1 : 0);
})();
