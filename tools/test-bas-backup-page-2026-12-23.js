// tools/test-bas-backup-page-2026-12-23.js - the WebCTRL backup import on the real page (backlog 21142d60). Real headless Chromium, the real site files,
// the REAL reader (tools/trend-zip-reader.js) on 127.0.0.1 with a SYNTHETIC pack ("Test Building 1", "Room 101 - VAV-1"; no client data), every request to
// another host aborted by the harness. The page asks the reader address 127.0.0.1:8899: that one address is sent on to the test reader here.
//   1 the button and the "found, not imported yet" line; opening and the review write nothing   2 the review: server, date, counts, the building map
//   3 Import: ONE save for the matrix, ONE for the air handler links, ONE for the record; only the empty path is filled; no row added
//   4 the second review has nothing to import   5 Checklist: Backup (n) cells, Still to get, summary line, program line   6 the viewer from the reader
//   7 the unit details hold the backup date   8 the tree shows the areas   9 no sideways scroll at 1920, 1366 and 963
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
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const BUILDING = 'Test Building 1';
const BACKUP_BUILDING = 'TST Test Building 1';
const SHOTS = process.env.CH_SHOTS || ''; // a folder for the pictures of the look; no pictures when it is not set
const eq = (actual, expected, msg) => check(JSON.stringify(actual) === JSON.stringify(expected), msg + ' -> ' + JSON.stringify(actual));

const unit = (ref, name, area, extra) => Object.assign({ id: 1, ref, name, area: name.split(' - ')[0], tag: name.split(' - ')[1], path: ['Test Site', BACKUP_BUILDING].concat(area ? [area] : []), program: 'prog_a', site: 'Test Site', building: BACKUP_BUILDING, device: 'l1', notes: '', controller: '#ctl_1', airHandlers: [], airHandlerAgree: true, occupancySources: [], ownCount: 5 }, extra || {});
const units = [
  unit('#vav_1', 'Room 101 - VAV-1', 'First Floor', { airHandlers: [{ ref: '#ahu_1', name: 'AHU-1' }] }),
  unit('#vav_2', 'Room 102 - VAV-2', 'First Floor', { airHandlers: [{ ref: '#ahu_1', name: 'AHU-1' }], notes: 'Test note' }),
  unit('#vav_3', 'Room 103 - VAV-3', 'Second Floor', { airHandlers: [{ ref: '#ahu_1', name: 'AHU-1' }, { ref: '#ahu_2', name: 'AHU-2' }] }),
  unit('#ahu_1', 'AHU-1', '', { program: 'prog_b', occupancySources: [{ unit: '#light_1', point: 'occ' }] }),
  unit('#light_1', 'Lighting 1', 'Second Floor'),
  unit('#vav_9', 'Room 109 - VAV-9', 'First Floor'), // not in the matrix
  unit('#vav_x', 'Room 900 - VAV-90', 'Ground', { building: 'TST Test Building 9', path: ['Test Site', 'TST Test Building 9', 'Ground'] }),
];
const header = { server: 'test_server_one', backupDate: '2026-12-01', backupLocal: '2026-12-01 05:15:17 CST' };
const pictureRows = [
  ['logic-prog_a.png', BACKUP_BUILDING, 'Room 101 - VAV-1', 'properties: control program tab', '', '', '/Test Site/' + BACKUP_BUILDING + '/First Floor', '#vav_1'],
  ['logic-prog_a.png', BACKUP_BUILDING, 'Room 102 - VAV-2', 'properties: control program tab', '', '', '/Test Site/' + BACKUP_BUILDING + '/First Floor', '#vav_2'],
  ['graphic-page-one.png', BACKUP_BUILDING, 'Room 101 - VAV-1', 'graphic', '', '', '/Test Site/' + BACKUP_BUILDING + '/First Floor', '#vav_1'],
  ['graphic-page-two.png', BACKUP_BUILDING, 'Room 101 - VAV-1', 'graphic', '', '', '/Test Site/' + BACKUP_BUILDING + '/First Floor', '#vav_1'],
].filter((rowCells, i) => !(PLANT && i === 3));
const row = (name, extra) => Object.assign({ id: BUILDING + '||' + name, building: BUILDING, equipName: name, name, category: /AHU/.test(name) ? 'ahu' : 'vav', bacnetLocation: '', floor: '', type: '', checks: {}, points: {}, notes: '', schema: 2, pointsRaw: { 'Zone Temp': '70', 'Air Flow': '300' } }, extra || {});
const matrixRows = () => [row('Room 101 - VAV-1'), row('Room 102 - VAV-2'), row('Room 103 - VAV-3'), row('AHU-1'), row('AHU-2'), row('Lighting 1'), row('Room 300 - VAV-30'), Object.assign(row('Room 200 - VAV-20', { building: 'Test Building 2', id: 'Test Building 2||Room 200 - VAV-20' }))];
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
  fs.writeFileSync(path.join(pack, 'pack-info.json'), JSON.stringify({ _header: header, zip: ZIP, units: units.length }));
  fs.writeFileSync(path.join(pack, 'units.jsonl'), [JSON.stringify({ _header: header })].concat(units.map((u) => JSON.stringify(u))).join('\n') + '\n');
  fs.writeFileSync(path.join(pack, 'picture-list.csv'), ['file,library,equipment_or_program,page_shown,cited_in_audit,disposition,location,unit_ref'].concat(pictureRows.map((r) => r.join(','))).join('\n') + '\n');
  fs.writeFileSync(path.join(pack, 'trend-points.csv'), ['tid,unit_ref,point_path,source_property,oldest_sample,newest_sample,record_count'].concat(trendRows.map((r) => r.join(','))).join('\n') + '\n');
  // settings-small.jsonl, program-defaults.jsonl and audit-log.csv (SYNTHETIC): Room 101 changed 4 settings, the others nothing; the program prog_a has the defaults.
  fs.writeFileSync(path.join(pack, 'settings-small.jsonl'), [JSON.stringify({ _header: header })].concat(units.map((u) => JSON.stringify({ ref: u.ref, program: u.program, saved: u.ref === '#vav_1' ? { 'airflow/flow_tab/max_cool': '1600', 'airflow/flow_tab/max_heat': '1700', 'setpoint/setpoints/occupied_cooling': PLANT ? '74' : '72', 'zz/other': '5' } : {} }))).join('\n') + '\n');
  fs.writeFileSync(path.join(pack, 'program-defaults.jsonl'), [JSON.stringify({ _header: header }), JSON.stringify({ program: 'prog_a', units: 6, default: { 'airflow/flow_tab/max_cool': '1500', 'airflow/flow_tab/max_heat': '900', 'airflow/flow_tab/occ_min': '300', 'setpoint/setpoints/occupied_cooling': '74', 'zz/other': '4' } }), JSON.stringify({ program: 'prog_b', units: 1, default: {} })].join('\n') + '\n');
  const csvLine = (cells) => cells.map((cell) => '"' + String(cell).replace(/"/g, '""') + '"').join(',');
  const logLocation = (name) => '/Test Site/' + BACKUP_BUILDING + '/First Floor/' + name;
  fs.writeFileSync(path.join(pack, 'audit-log.csv'), [['Date', 'Description', 'Details', 'Location', 'Operator'], ['12/22/2025 6:54:04 AM', 'Edited Graphics', 'setpoint/setpoints/occupied_cooling changed from "74" to "72"\nzz/other changed to "5"', logLocation('Room 101 - VAV-1'), 'Test Operator (top)'], ['1/5/2026 8:00:00 AM', 'Download Request', '', logLocation('Room 101 - VAV-1'), 'Test Operator (top)'], ['1/6/2026 8:00:00 AM', 'Download Request', '', logLocation('Room 102 - VAV-2'), 'Test Operator (top)']].map(csvLine).join('\n') + '\n');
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
].filter((cells, i) => !(PLANT && i === 2));
const layout = (S) => S.page.evaluate(() => ({ docX: document.documentElement.scrollWidth - document.documentElement.clientWidth, bodyX: document.body.scrollWidth - window.innerWidth }));
const dialogBox = (S) => S.page.evaluate(() => { const body = document.querySelector('#bk-dialog .modal-body'); const modal = document.querySelector('#bk-dialog .modal'); return body ? { bodyX: body.scrollWidth - body.clientWidth, modalW: Math.round(modal.getBoundingClientRect().width), vw: window.innerWidth } : null; });
const cells = (S, name) => S.page.evaluate((n) => { const r = [...document.querySelectorAll('#ec-table tbody tr')].find((x) => x.children[1] && x.children[1].innerText.split('\n')[0].trim() === n); return r ? [...r.children].map((t) => t.innerText.replace(/\s+/g, ' ').trim()) : null; }, name);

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
  await gotoMatrix(S, PID);
  await sleep(1200);

  console.log('[1 the button and the line]');
  const line = await S.page.evaluate(() => ({ btn: !!document.getElementById('em-backup-btn'), line: (document.getElementById('em-backup-line') || {}).textContent || '' }));
  check(line.btn, '1: the button "WebCTRL backup" is on the toolbar (the reader lists a backup)');
  check(line.line === 'WebCTRL backup of December 1, 2026 found, not imported yet', '1: the line says so (' + line.line + ')');
  const open = await actDump(S, async () => {
    await S.page.click('#em-backup-btn');
    await S.page.waitForFunction(() => BasBackup._state.session && BasBackup._state.session.stage === 'review', null, { timeout: 30000 });
    await sleep(500);
  });
  check(open.writes.length === 0 && open.changed.length === 0, '1: opening the review writes nothing (' + open.writes.length + ' writes)');

  console.log('[2 the review]');
  const text = await S.page.evaluate(() => document.querySelector('#bk-dialog').innerText);
  check(/test_server_one/.test(text) && /December 1, 2026/.test(text) && /2026-12-01 05:15:17 CST/.test(text), '2: the review names the server and the backup date');
  const review = await S.page.evaluate(() => ({ counts: BasBackup.reviewCounts(BasBackup._state.session.review), buildings: BasBackup._state.session.review.buildings, map: BasBackup._state.session.map }));
  check(review.map[BACKUP_BUILDING] === BUILDING && review.map['TST Test Building 9'] === '', '2: the building map is proposed from equal unit names (' + JSON.stringify(review.map) + ')');
  const expectCounts = { matched: 5, severalUnits: 0, notInMatrix: 1, notInBackup: 2, notInProject: 1, fill: 5, equal: 0, different: 0, airAdded: 1, airChanged: 1, airSame: 0, airTwo: 1, airNotInBuilding: 0 };
  check(JSON.stringify(review.counts) === JSON.stringify(expectCounts), '2: the counts (' + JSON.stringify(review.counts) + ')');
  check(await S.page.evaluate(() => /Room 109 - VAV-9/.test(document.querySelector('[data-bk-notinmatrix]').textContent) && /First Floor > Room 109 - VAV-9/.test(document.querySelector('[data-bk-notinmatrix]').textContent)), '2: a unit that is not in the matrix is listed with its area and room, not added');
  check(await S.page.evaluate(() => /Room 103 - VAV-3/.test(document.querySelector('[data-bk-air-two]').textContent) && /AHU-1 or AHU-2/.test(document.querySelector('[data-bk-air-two]').textContent)), '2: two candidate air handlers are listed, not set');
  check(await S.page.evaluate(() => { const tick = document.querySelector('[data-bk-tick]'); return !!tick && !tick.checked; }), '2: a changed air handler is unticked by default');
  const mapChange = await actDump(S, async () => {
    await S.page.selectOption('select[data-bk-building="' + BACKUP_BUILDING + '"]', '');
    await sleep(300);
  });
  check(mapChange.writes.length === 0, '2: changing the building map writes nothing');
  check(await S.page.evaluate(() => { const b = document.querySelector('[data-bk-import]'); return b.disabled && /Nothing matched/.test(b.textContent); }), '2: with no building mapped nothing matches and Import is off');
  await S.page.selectOption('select[data-bk-building="' + BACKUP_BUILDING + '"]', BUILDING);
  await sleep(300);
  for (const [w, h] of [[1920, 1080], [1366, 768], [963, 800]]) {
    await S.page.setViewportSize({ width: w, height: h });
    await sleep(300);
    const box = await dialogBox(S);
    check(box && box.bodyX <= 0 && box.modalW <= w, '9: ' + w + ': the review has no sideways scroll (' + JSON.stringify(box) + ')');
  }
  await S.page.setViewportSize({ width: 1920, height: 1080 });

  console.log('[3 Import]');
  const rowsBefore = await S.page.evaluate((pid) => JSON.parse(JSON.stringify(emLoadMatrix(pid).rows)), PID);
  await S.takeWrites();
  await S.page.click('[data-bk-import]');
  await S.page.waitForFunction(() => !document.getElementById('bk-dialog'), null, { timeout: 20000 });
  await sleep(900);
  const writes = (await S.takeWrites()).data;
  const written = writes.map((w) => String(w.k).replace(/^.*::/, '')).sort();
  check(JSON.stringify(written) === JSON.stringify(['en_bas_airsource_' + PID, 'en_bas_backup_' + PID, 'en_eqmatrix_' + PID].sort()), '3: Import saves the matrix, the air handler links and the record, once each (' + written.join(', ') + ')');
  const rowsAfter = await S.page.evaluate((pid) => JSON.parse(JSON.stringify(emLoadMatrix(pid).rows)), PID);
  check(rowsAfter.length === rowsBefore.length && rowsAfter.map((r) => r.id).join('|') === rowsBefore.map((r) => r.id).join('|'), '3: no row was added, removed or renamed');
  const changedFields = [];
  rowsAfter.forEach((after, i) => Object.keys(after).forEach((k) => { if (JSON.stringify(after[k]) !== JSON.stringify(rowsBefore[i][k])) changedFields.push(k + ':' + after.equipName); }));
  check(changedFields.every((f) => /^bacnetLocation:/.test(f)) && changedFields.length === 5, '3: only bacnetLocation changed, on the 5 matched rows (' + changedFields.join(', ') + ')');
  check(rowsAfter.find((r) => r.id === ID101).bacnetLocation === '/Test Site/' + BACKUP_BUILDING + '/First Floor', '3: the path has the form "/Site/Building/Area" that the CSV import writes');
  check(rowsAfter.filter((r) => r.building === 'Test Building 2' || r.equipName === 'Room 300 - VAV-30').every((r) => !r.bacnetLocation), '3: rows that the backup does not hold keep an empty path');
  const store = await S.page.evaluate((pid) => ({ links: sget('en_bas_airsource_' + pid, null), record: sget('en_bas_backup_' + pid, null) }), PID);
  check(store.links.links[ID101] && store.links.links[ID101].source === 'AHU-1' && /WebCTRL backup of December 1, 2026/.test(store.links.links[ID101].from), '3: the new air handler link says where it came from: ' + JSON.stringify(store.links.links[ID101] && store.links.links[ID101].from));
  check(store.links.links[ID102].source === 'AHU-2', '3: the changed air handler link was not replaced (unticked)');
  const server = store.record && store.record.servers.test_server_one;
  check(!!server && server.backupDate === '2026-12-01' && Object.keys(server.units).length === 5 && server.units[ID101].graphics === (PLANT ? 1 : 2) && server.units[ID101].logic === 1, '3: the record holds 5 units with the picture counts, the date and the file (' + (server ? JSON.stringify(server.units[ID101]) : 'no record') + ')');
  check(server && server.units[BUILDING + '||AHU-1'].occupancy[0] === 'Lighting 1' && server.units[ID102].notes === 'Test note', '3: occupancy sensor units and notes are in the record');
  check(JSON.stringify(store.record).length < 300000, '3: the record is small (' + JSON.stringify(store.record).length + ' bytes for 5 units)');
  check((await S.page.evaluate(() => (document.getElementById('em-backup-line') || {}).textContent || '')) === '', '3: after Import the "not imported yet" line is gone');
  check(!!(await S.page.evaluate((pid) => sget('en_audit_' + pid, null) === null || !(sget('en_audit_' + pid, null).pictureMap || []).length, PID)), '3: no picture was written into the picture list');

  console.log('[4 the second review]');
  const second = await actDump(S, async () => {
    await S.page.click('#em-backup-btn');
    await S.page.waitForFunction(() => BasBackup._state.session && BasBackup._state.session.stage === 'review', null, { timeout: 30000 });
    await sleep(400);
  });
  const secondInfo = await S.page.evaluate(() => ({ button: document.querySelector('[data-bk-import]').textContent, off: document.querySelector('[data-bk-import]').disabled, counts: BasBackup.reviewCounts(BasBackup._state.session.review) }));
  check(secondInfo.off && /Nothing to import/.test(secondInfo.button) && secondInfo.counts.fill === 0 && secondInfo.counts.equal === 5 && secondInfo.counts.airChanged === 1, '4: the second review has nothing to import (' + JSON.stringify(secondInfo) + ')');
  check(second.writes.length === 0, '4: the second review writes nothing');
  await S.page.click('[data-bk-cancel]');

  console.log('[4b a record imported before the counts]');
  const counted = await S.page.evaluate((pid) => { const rec = sget('en_bas_backup_' + pid, null); return Object.keys(rec.servers.test_server_one.units).map((id) => rec.servers.test_server_one.units[id].trendPoints); }, PID);
  check(JSON.stringify(counted.slice().sort()) === JSON.stringify([0, 0, 0, 1, 3]), '4b: the counts are 3, 1 and three units with none (' + counted.join(', ') + ')');
  await S.page.evaluate(async (pid) => { const rec = JSON.parse(JSON.stringify(sget('en_bas_backup_' + pid, null))); Object.values(rec.servers.test_server_one.units).forEach((one) => { delete one.trendPoints; }); await sset('en_bas_backup_' + pid, rec); }, PID);
  await S.page.click('#em-backup-btn');
  await S.page.waitForFunction(() => BasBackup._state.session && BasBackup._state.session.stage === 'review', null, { timeout: 30000 });
  await sleep(400);
  const old = await S.page.evaluate(() => ({ button: document.querySelector('[data-bk-import]').textContent, off: document.querySelector('[data-bk-import]').disabled, counts: BasBackup.reviewCounts(BasBackup._state.session.review) }));
  check(!old.off && old.button === 'Import' && old.counts.fill === 0 && old.counts.airChanged === 1, '4b: a record with no counts: Import is offered although no path or air handler is new (' + JSON.stringify(old) + ')');
  await S.page.click('[data-bk-import]');
  await sleep(900);
  const again = await S.page.evaluate((pid) => { const rec = sget('en_bas_backup_' + pid, null); return Object.keys(rec.servers.test_server_one.units).map((id) => rec.servers.test_server_one.units[id].trendPoints).sort(); }, PID);
  check(JSON.stringify(again) === JSON.stringify([0, 0, 0, 1, 3]), '4b: after Import the counts are in the record (' + again.join(', ') + ')');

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
  check(summary.some((l) => /^WebCTRL backup: 5 of 8 units\. Backup of December 1, 2026, server test_server_one/.test(l)), '5: the block "What we have" says the backup date and server (' + summary.filter((l) => /backup/i.test(l)).join(' | ') + ')');
  check(u101 && u101[9] === 'None. 3 in WebCTRL', '5: the Trends cell adds the count of WebCTRL (' + (u101 && u101[9]) + ')');
  const noPoints = await cells(S, 'AHU-1');
  check(noPoints && noPoints[9] === 'None. 0 in WebCTRL', '5: a unit with no trend point in the backup says 0 (' + (noPoints && noPoints[9]) + ')');
  const noBackup = await cells(S, 'Room 300 - VAV-30');
  check(noBackup && noBackup[9] === 'None', '5: a unit with no backup record keeps the present text (' + (noBackup && noBackup[9]) + ')');
  check(summary.some((l) => /^Trends: .*\. WebCTRL has trend points on 2 of 8 units \(backup of December 1, 2026\)$/.test(l)), '5: the Trends line says how many units have trend points in WebCTRL (' + summary.filter((l) => /^Trends/.test(l)).join(' | ') + ')');
  check(summary.some((l) => /^WebCTRL areas: 5 of 8 units/.test(l)), '5: "WebCTRL areas" counts the 5 filled paths');

  console.log('[6 the viewer]');
  const viewerWrites = await actDump(S, async () => {
    await S.page.evaluate(() => { const r = [...document.querySelectorAll('#ec-table tbody tr')].find((x) => x.children[1].innerText.indexOf('Room 101 - VAV-1') === 0); r.querySelector('a[data-bk-kind="graphic"]').click(); });
    await S.page.waitForSelector('#ec-viewer img', { timeout: 20000 });
    await sleep(500);
  });
  const viewer = await S.page.evaluate(() => ({ title: document.querySelector('#ec-viewer .modal-title').textContent, imgs: [...document.querySelectorAll('#ec-viewer img')].map((i) => i.naturalWidth), buttons: document.querySelectorAll('#ec-viewer button[data-ec-act]').length, addMore: document.querySelectorAll('#ec-viewer [data-ec-addmore]').length }));
  check(/WebCTRL backup, December 1, 2026: no live values/.test(viewer.title), '6: the viewer title says the backup date and "no live values" (' + viewer.title + ')');
  check(viewer.imgs.length === (PLANT ? 1 : 2) && viewer.imgs.every((w) => w > 0), '6: the pictures are loaded from the reader (' + viewer.imgs.length + ')');
  check(viewer.buttons === 0 && viewer.addMore === 0, '6: the viewer offers no Remove and no Add more for backup pictures');
  check(viewerWrites.writes.length === 0, '6: opening the pictures writes nothing');
  await S.page.click('#ec-viewer [data-ec-close]');
  await S.page.evaluate(() => { const r = [...document.querySelectorAll('#ec-table tbody tr')].find((x) => x.children[1].innerText.indexOf('Room 101 - VAV-1') === 0); r.querySelector('a[data-bk-kind="program"]').click(); });
  await S.page.waitForSelector('#ec-viewer img', { timeout: 20000 });
  check(/Program \(WebCTRL backup, December 1, 2026\)$/.test(await S.page.evaluate(() => document.querySelector('#ec-viewer .modal-title').textContent)), '6: the title of a program picture says the backup date');
  await S.page.click('#ec-viewer [data-ec-close]');
  readerUp = false;
  await S.page.evaluate(() => { const r = [...document.querySelectorAll('#ec-table tbody tr')].find((x) => x.children[1].innerText.indexOf('Room 101 - VAV-1') === 0); r.querySelector('a[data-bk-kind="program"]').click(); });
  await sleep(1000);
  check(/not on this computer|open on the computer/.test(await S.page.evaluate(() => document.getElementById('toastMsg').textContent)), '6: with no reader the count stays and the text says where the pictures open');
  readerUp = true;
  const ecAfter = await cells(S, 'Room 101 - VAV-1');
  check(ecAfter && ecAfter[4] === u101[4], '6: the count is still shown with no reader');

  console.log('[7 the unit details]');
  await S.page.evaluate((id) => emShowComplianceDetail(id), ID101);
  await sleep(700);
  const detail = await S.page.evaluate(() => (document.querySelector('[data-bk-facts]') || {}).innerText || '');
  check(/WebCTRL backup, December 1, 2026/i.test(detail) && /test_server_one/.test(detail) && /prog_a/.test(detail) && /AHU-1/.test(detail) && /First Floor/.test(detail), '7: the unit details hold the backup block with its date (' + detail.replace(/\s+/g, ' ') + ')');
  check(/Trend points in WebCTRL \(backup of December 1, 2026\): 3/.test(detail), '7: the unit details say how many trend points WebCTRL has (' + detail.replace(/\s+/g, ' ') + ')');
  const listWrites = await actDump(S, async () => {
    await S.page.click('[data-bk-facts] [data-bk-trends]');
    await S.page.waitForSelector('[data-bk-facts] [data-bk-trend-row]', { timeout: 20000 });
  });
  const listed = await S.page.evaluate(() => [...document.querySelectorAll('[data-bk-facts] [data-bk-trend-row]')].map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
  check(listed.length === 3 && /^airflow\/trend_log/.test(listed[0]) && /No new sample since October 20, 2026/.test(listed[0]) && /^zone_temp\/trend_log/.test(listed[2]), '7: the list has as many lines as the count, sorted by name, with the mark (' + listed.join(' | ') + ')');
  check(listWrites.writes.length === 0, '7: opening the list writes nothing');
  await S.page.click('[data-bk-facts] [data-bk-trends]');
  check((await S.page.evaluate(() => document.querySelectorAll('[data-bk-facts] [data-bk-trend-row]').length)) === 0, '7: the link closes the list again');
  readerUp = false;
  await S.page.click('[data-bk-facts] [data-bk-trends]');
  await sleep(800);
  check(/opens on the computer that has|not on this computer/.test(await S.page.evaluate(() => document.getElementById('toastMsg').textContent)) && (await S.page.evaluate(() => document.querySelectorAll('[data-bk-trend-row]').length)) === 0, '7: with no reader the list does not open and the text says where it opens');
  readerUp = true;

  console.log('[7b the settings and the changes of a unit]');
  check(/Settings in WebCTRL \(backup of December 1, 2026\)/.test(detail) && /Changes by operators \(backup of December 1, 2026\)/.test(detail) && /Show the settings/.test(detail) && /Show the changes/.test(detail), '7b: the unit details have the lines "Settings in WebCTRL" and "Changes by operators" with their links');
  const settingsWrites = await actDump(S, async () => {
    await S.page.click('[data-bk-facts] [data-bk-settings]');
    await S.page.waitForSelector('[data-bk-facts] [data-bk-setting-row]', { timeout: 20000 });
  });
  const settingRows = await S.page.evaluate(() => [...document.querySelectorAll('[data-bk-facts] [data-bk-setting-row]')].map((r) => [...r.children].map((cell) => cell.textContent.trim())));
  eq(settingRows, [
    ['Cooling maximum', '1,600 CFM', '1,500 CFM'], ['Heating maximum', '1,700 CFM', '900 CFM'], ['Occupied minimum', '300 CFM (program value)', '300 CFM'], ['Occupied cooling', '72 \u00B0F', '74 \u00B0F'], ['zz/other', '5', '4'],
  ], '7b: the settings: value of the unit, program value, unit; an unchanged value says "program value"');
  check(settingsWrites.writes.length === 0, '7b: opening the settings writes nothing');
  if (SHOTS) await S.page.screenshot({ path: path.join(SHOTS, '2026-12-23-unit-settings-detail-1920.png') });
  await S.page.click('[data-bk-facts] [data-bk-changes]');
  await S.page.waitForSelector('[data-bk-facts] [data-bk-change-row]', { timeout: 20000 });
  const changeRows = await S.page.evaluate(() => [...document.querySelectorAll('[data-bk-facts] [data-bk-change-row]')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()));
  check(changeRows.length === 2 && /^Jan 5, 2026, 8:00 AM\s*Download Request/.test(changeRows[0]) && /^Dec 22, 2025, 6:54 AM\s*Edited Graphics\s*setpoint\/setpoints\/occupied_cooling changed from "74" to "72"\s*zz\/other changed to "5"\s*Test Operator/.test(changeRows[1]), '7b: the changes of Room 101: 2 records (the log holds 3 with a location; one is Room 102), newest first (' + changeRows.join(' | ') + ')');
  for (const [w, h] of [[1920, 1080], [1366, 768], [963, 800]]) {
    await S.page.setViewportSize({ width: w, height: h });
    await sleep(400);
    const L = await layout(S);
    check(L.docX <= 0 && L.bodyX <= 0, '7b: ' + w + ': the unit details with both lists open have no sideways scroll (' + JSON.stringify(L) + ')');
    if (SHOTS) await S.page.screenshot({ path: path.join(SHOTS, '2026-12-23-unit-settings-changes-' + w + '.png') });
  }
  await S.page.setViewportSize({ width: 1920, height: 1080 });
  await S.page.click('[data-bk-facts] [data-bk-settings]');
  await S.page.click('[data-bk-facts] [data-bk-changes]');
  check((await S.page.evaluate(() => document.querySelectorAll('[data-bk-setting-row], [data-bk-change-row]').length)) === 0, '7b: both links close their lists again');
  readerUp = false;
  await S.page.click('[data-bk-facts] [data-bk-settings]');
  await sleep(600);
  check(/open on the computer that has|not on this computer/.test(await S.page.evaluate(() => document.getElementById('toastMsg').textContent)), '7b: with no reader the settings do not open and the text says where they open');
  readerUp = true;
  await S.page.evaluate(() => emCloseComplianceDetail());

  console.log('[7c compare the settings]');
  const compareOpen = await actDump(S, async () => {
    await S.page.click('#em-backup-btn');
    await S.page.waitForFunction(() => BasBackup._state.session && BasBackup._state.session.stage === 'review', null, { timeout: 30000 });
    await sleep(400);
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
  await S.page.click('[data-bk-cancel]');

  console.log('[8 the tree and the layout]');
  await S.page.click('#em-audit-btn');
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
  await S.close();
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
