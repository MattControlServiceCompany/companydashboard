// tools/test-webctrl-backup-share-2026-12-24.js - the cut of a WebCTRL backup pack into the files of the shared store (tools/webctrl-backup-share.js,
// backlog a7fb4286) and the two reader routes that hand them to the import. Node only, no browser. SYNTHETIC pack made at run time (made-up names).
//   A the list: every unit in exactly one group, a group has at most the given number of units, one building gives several parts
//   B each file: its sha256 and size are those of its bytes, it unpacks, and it holds the facts of its group and nothing of another group
//   C the settings, the changes and the program values are the answers of the pack reader (one rule, tools/webctrl-backup-reader.js)
//   D every row of the audit log is in exactly one place: with its unit, or in the files of the other places
//   E pictures: the bytes as they are, one stored file for two pictures with the same bytes
//   F the same pack gives the same files (the same import again uploads nothing)
//   G the reader routes: the list, a file by its sha256, nothing by a path, nothing for a zip that has no pack
// PLANT=1 puts one unit into two groups: the checks of A must then fail (proof that they can); the run ends after A.
// Run: CH_TMP_ROOT=<short scratch dir> node tools/test-webctrl-backup-share-2026-12-24.js
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const { createReaderServer } = require('./trend-zip-reader.js');
const { createBackupService, createPackReader } = require('./webctrl-backup-reader.js');
const { buildShare } = require('./webctrl-backup-share.js');
const BasBackup = require('../app/bas-backup.js');

const ROOT = process.env.CH_TMP_ROOT;
if (!ROOT) {
  console.log('Set CH_TMP_ROOT to a scratch folder.');
  process.exit(2);
}
const PLANT = process.env.PLANT === '1';
let pass = 0;
let fail = 0;
function check(ok, msg) {
  if (ok) pass++;
  else fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + msg);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

// ---- the synthetic pack ----
const work = path.join(ROOT, '2026-12-24-share-test-' + process.pid);
const backupFolder = path.join(work, 'backups');
const packFolder = path.join(work, 'packs');
const ZIP = 'test_site_20260101_0500_full.zip';
fs.mkdirSync(backupFolder, { recursive: true });
fs.writeFileSync(path.join(backupFolder, ZIP), 'not a real zip');
fs.writeFileSync(path.join(backupFolder, 'test_site_20260201_0500_full.zip'), 'a zip with no pack');

const HEADER = { server: 'test_server', backupDate: '2026-01-01', backupLocal: '2026-01-01 05:00:00 CST', software: 'Test Server', build: 'test build' };
const headerLine = JSON.stringify({ _header: HEADER });
const unit = (n, name, building, pathParts, program) => ({ id: n, ref: '#unit_' + n, name: name, area: pathParts[1] || '', tag: name, path: pathParts, program: program, site: 'Test Site', building: building, device: 'dev' + n, notes: '', controller: 'ctl-' + n, airHandlers: [], airHandlerAgree: true, occupancySources: [], ownCount: 1 });
const UNITS = [];
for (let n = 1; n <= 7; n++) UNITS.push(unit(n, 'VAV-' + n, 'North Hall', ['North Hall', 'Floor 1'], 'vav_program'));
UNITS.push(unit(8, 'FCU-1', 'South Hall', ['South Hall'], 'fcu_program')); // two units with one name at one place: their log rows belong to no single unit
UNITS.push(unit(9, 'FCU-1', 'South Hall', ['South Hall'], 'fcu_program'));
UNITS.push(unit(10, 'Meter-1', '', ['Site Equipment'], 'vav_program')); // a unit directly under the site
const settingLine = (one, full) => JSON.stringify({ ref: one.ref, program: one.program, saved: Object.assign({ 'airflow/flow_tab/max_cool': String(900 + one.id) }, full ? { 'zone/trend_log/log_interval': '300', 'zone/object_name': 'zone of ' + one.name } : {}) });
const PROGRAMS = [
  { program: 'vav_program', units: 8, default: { 'airflow/flow_tab/max_cool': '1000', 'airflow/flow_tab/max_heat': '800', 'setpoint/setpoints/occupied_cooling': '74', 'zone/trend_log/log_interval': '900', 'other/value': '1' } },
  { program: 'fcu_program', units: 2, default: { 'setpoint/setpoints/occupied_heating': '70', 'fan/speed': '2' } },
];
const LINKS = [
  { id: 1, from: '#unit_1', fromPoint: 'zone_temp', to: '#unit_10', toPoint: 'input_1' },
  { id: 2, from: '#unit_8', fromPoint: 'run', to: '#unit_9', toPoint: 'enable' },
  { id: 3, from: '#unit_4', fromPoint: 'flow', to: '#unit_5', toPoint: 'input_2' },
];
const csvCell = (text) => (/[",\r\n]/.test(text) ? '"' + String(text).replace(/"/g, '""') + '"' : String(text));
const csvLine = (cells) => cells.map(csvCell).join(',');
const TREND_ROWS = [
  ['1', '#unit_1', 'zone_temp/trend', 'present_value', '2025-01-01 00:00:00', '2026-01-01 04:00:00', '1000'],
  ['2', '#unit_1', 'a name with a comma, and a "quote"', 'present_value', '2025-06-01 00:00:00', '2025-07-01 00:00:00', '50'],
  ['3', '#unit_4', 'flow/trend', 'present_value', '2025-01-01 00:00:00', '2026-01-01 04:00:00', '900'],
  ['4', '#unit_8', 'run/trend', 'present_value', '2025-01-01 00:00:00', '2026-01-01 04:00:00', '10'],
  ['5', '#unit_10', 'kw/trend', 'present_value', '2025-01-01 00:00:00', '2026-01-01 04:00:00', '5'],
  ['6', '#router_1', 'use_trend', 'INTRINSIC', '2025-01-01 00:00:00', '2026-01-01 04:00:00', '7'], // a device, not a unit
];
const LOG_ROWS = [
  ['2025-12-01 08:00:00', 'Changed max_cool from 900 to 901', 'details one', '/North Hall/Floor 1/VAV-1', 'Operator One'],
  ['2025-12-02 08:00:00', 'Changed occ_min', 'details, with a comma', '/North Hall/Floor 1/VAV-1', 'Operator Two'],
  ['12/3/2025 8:00:00 AM', 'Changed a schedule', 'details three', '/North Hall', 'Operator One'], // an area, not a unit
  ['12/2/2025 8:00:00 AM', 'Changed fan speed', 'details four', '/South Hall/FCU-1', 'Operator One'], // two units have this place
  ['12/5/2025 8:00:00 AM', 'Logged in', 'details five', '-', 'Operator Two'], // no place
  ['2025-12-06 08:00:00', 'Changed max_heat', 'details six', '/North Hall/Floor 1/VAV-7', 'Operator One'],
  ['2025-12-07 08:00:00', 'Changed a meter', 'details seven', '/Site Equipment/Meter-1', 'Operator Two'],
];
const PNG_ONE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
const PNG_TWO = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 9, 9]);

function writePack(folder) {
  fs.mkdirSync(path.join(folder, 'pictures'), { recursive: true });
  const put = (name, text) => fs.writeFileSync(path.join(folder, name), text);
  put('units.jsonl', [headerLine].concat(UNITS.map((one) => JSON.stringify(one))).join('\n') + '\n');
  put('settings-small.jsonl', [headerLine].concat(UNITS.filter((one) => one.id !== 3).map((one) => settingLine(one, false))).join('\n') + '\n'); // unit 3 has no settings record
  put('settings.jsonl', [headerLine].concat(UNITS.filter((one) => one.id !== 3).map((one) => settingLine(one, true))).join('\n') + '\n');
  put('program-defaults.jsonl', [headerLine].concat(PROGRAMS.map((one) => JSON.stringify(one))).join('\n') + '\n');
  put('links.jsonl', [headerLine].concat(LINKS.map((one) => JSON.stringify(one))).join('\n') + '\n');
  put('schedules.jsonl', [headerLine, JSON.stringify({ owner: '#area_1', ownerNode: 1, ownerType: 2, scope: 'North Hall', members: [{ ref: '#unit_1', name: 'VAV-1' }], schedules: [{ name: 'Occupied', priority: '1', category: 'Weekly', days: 'MTWTF--', transitions: [{ time: '07:00', value: 'on' }], other: {} }] })].join('\n') + '\n');
  put('alarm-events.jsonl', [headerLine, JSON.stringify({ record_id_: '1', source_path_: '#unit_1', short_text_: 'High zone temperature', generation_time_: '1764576000000' })].join('\n') + '\n');
  put('air-handlers.csv', ['row_id,project,building,unit,air_handler,unit_tag,air_handler_tag,unit_ref,air_handler_ref,link_direction', 'r1,Test,North Hall,VAV-1,AHU-1,VAV-1,AHU-1,#unit_1,#ahu_1,both'].join('\n') + '\n');
  put('picture-list.csv', ['file,library,equipment_or_program,page_shown,cited_in_audit,disposition,location,unit_ref', 'graphic-one.png,North Hall,VAV-1,Graphic,no,keep,/North Hall/Floor 1/VAV-1,#unit_1', 'graphic-copy.png,North Hall,VAV-2,Graphic,no,keep,/North Hall/Floor 1/VAV-2,#unit_2', 'logic two (old).png,South Hall,FCU-1,Logic,no,keep,/South Hall/FCU-1,#unit_8'].join('\n') + '\n');
  put('trend-points.csv', ['tid,unit_ref,point_path,source_property,oldest_sample,newest_sample,record_count'].concat(TREND_ROWS.map(csvLine)).join('\n') + '\n');
  put('audit-log.csv', ['Date,Description,Details,Location,Operator'].concat(LOG_ROWS.map(csvLine)).join('\n') + '\n');
  put('pack-info.json', JSON.stringify({ _header: HEADER, zip: ZIP, units: UNITS.length, programsUsed: 2, networkLinks: LINKS.length, scheduleOwners: 1, schedules: 1, auditRows: LOG_ROWS.length, alarmRows: 1, trendPoints: TREND_ROWS.length }));
  fs.writeFileSync(path.join(folder, 'pictures', 'graphic-one.png'), PNG_ONE);
  fs.writeFileSync(path.join(folder, 'pictures', 'graphic-copy.png'), PNG_ONE); // the same bytes under another name
  fs.writeFileSync(path.join(folder, 'pictures', 'logic two (old).png'), PNG_TWO); // a name with a space: the share holds it too
  fs.writeFileSync(path.join(folder, 'pictures', 'notes.txt'), 'not a picture');
}

const service = createBackupService({ backupFolder: backupFolder, packFolder: packFolder, isLocalOrigin: () => true });
const zipEntry = service.list().files.filter((file) => file.name === ZIP)[0];
const packPath = path.join(packFolder, service.packName(zipEntry));
writePack(packPath);

const GROUP_UNITS = 3;
const packReader = createPackReader(packPath);
const share = buildShare(packPath, packReader, { groupUnits: GROUP_UNITS });
const manifest = share.manifest;
if (PLANT) manifest.groups[1].refs.push(manifest.groups[0].refs[0]);

const bytesOf = (blob) => (blob.bytes ? blob.bytes : fs.readFileSync(blob.file));
const textOf = (name) => zlib.gunzipSync(bytesOf(share.blobs.get(manifest.files[name].sha256))).toString('utf8');

// ---- A: the list ----
check(manifest.v === 1 && same(manifest.header, HEADER) && manifest.file === ZIP, 'A the list names the server, the backup date and the backup file');
const allRefs = manifest.groups.reduce((list, group) => list.concat(group.refs), []);
check(allRefs.length === UNITS.length && new Set(allRefs).size === UNITS.length && UNITS.every((one) => allRefs.indexOf(one.ref) >= 0), 'A every unit is in exactly one group (' + allRefs.length + ' places for ' + UNITS.length + ' units)');
check(manifest.groups.every((group) => group.refs.length >= 1 && group.refs.length <= GROUP_UNITS), 'A no group has more than ' + GROUP_UNITS + ' units');
const northParts = manifest.groups.filter((group) => group.building === 'North Hall');
check(northParts.length === 3 && manifest.groups.filter((group) => group.building === 'South Hall').length === 1 && manifest.groups.filter((group) => group.building === '').length === 1, 'A a building of 7 units gives 3 parts; a unit directly under the site has its own group (' + manifest.groups.map((group) => group.building + ':' + group.refs.length).join(', ') + ')');
check(same(manifest.counts, { units: 10, programs: 2, links: 3, scheduleOwners: 1, alarmRows: 1, trendPoints: 6, auditRows: 7, pictures: 3 }), 'A the counts of the list: ' + JSON.stringify(manifest.counts));
if (PLANT) {
  fs.rmSync(work, { recursive: true, force: true }); // the folder this test made, inside CH_TMP_ROOT
  console.log(pass + ' passed, ' + fail + ' failed (PLANT=1: "every unit is in exactly one group" and "no group has more units" must fail)');
  process.exit(fail ? 1 : 0);
}

// ---- B: each file ----
const names = Object.keys(manifest.files);
const wrongHash = names.filter((name) => {
  const entry = manifest.files[name];
  const blob = share.blobs.get(entry.sha256);
  return !blob || sha256(bytesOf(blob)) !== entry.sha256 || bytesOf(blob).length !== entry.size || blob.size !== entry.size;
});
check(names.length > 0 && wrongHash.length === 0, 'B each of the ' + names.length + ' files has the sha256 and the size of its bytes' + (wrongHash.length ? ' (wrong: ' + wrongHash.join(', ') + ')' : ''));
const gzipHeadOk = names.every((name) => { const bytes = bytesOf(share.blobs.get(manifest.files[name].sha256)); return bytes[0] === 0x1f && bytes[1] === 0x8b && bytes.readUInt32LE(4) === 0 && bytes[9] === 255; });
check(gzipHeadOk, 'B each file is gzip with no time and no system mark in its head (the same bytes on every computer)');
let groupFilesOk = true;
let groupDetail = '';
manifest.groups.forEach((group) => {
  const refs = new Set(group.refs);
  const units = BasBackup.parseJsonl(textOf('units/' + group.id));
  if (!same(units.header, HEADER) || !same(units.records.map((one) => one.ref), group.refs) || !units.records.every((one) => same(one, UNITS.filter((u) => u.ref === one.ref)[0]))) { groupFilesOk = false; groupDetail += ' units/' + group.id; }
  const fullSettings = BasBackup.parseJsonl(textOf('settings-full/' + group.id)).records;
  if (!fullSettings.every((one) => refs.has(one.ref) && one.saved['zone/object_name']) || fullSettings.length !== group.refs.filter((ref) => ref !== '#unit_3').length) { groupFilesOk = false; groupDetail += ' settings-full/' + group.id; }
  const links = BasBackup.parseJsonl(textOf('links/' + group.id)).records;
  const wantLinks = LINKS.filter((link) => refs.has(link.from) || refs.has(link.to));
  if (!same(links, wantLinks)) { groupFilesOk = false; groupDetail += ' links/' + group.id; }
});
check(groupFilesOk, 'B the unit, full settings and link files of a group hold the facts of its units and of no other unit' + groupDetail);
const trendOf = (group) => BasBackup.parseTrendPoints(require('vm').runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'lib', 'csv-parser.js'), 'utf8') + '; csvParseText', {})(textOf('trend-points/' + group.id)));
const firstGroup = manifest.groups.filter((group) => group.refs.indexOf('#unit_1') >= 0)[0];
const firstTrend = trendOf(firstGroup);
check(firstTrend.length === 2 && firstTrend.every((point) => point.ref === '#unit_1') && firstTrend[1].path === 'a name with a comma, and a "quote"' && firstTrend[0].records === 1000, 'B the trend points of a group: its 2 rows, and a name with a comma and a quote mark stays whole');
const trendTotal = manifest.groups.reduce((sum, group) => sum + trendOf(group).length, 0);
const otherTrends = textOf('trend-points-other').trim().split('\n').slice(1);
check(trendTotal === 5 && otherTrends.length === 1 && /^6,#router_1,/.test(otherTrends[0]) && manifest.otherTrendPoints === 1 && trendTotal + otherTrends.length === TREND_ROWS.length, 'B every trend point is in one file: ' + trendTotal + ' with their unit, ' + otherTrends.length + ' of a device in its own file, of ' + TREND_ROWS.length);
const unitNames = JSON.parse(textOf('unit-names'));
check(unitNames.labels['#unit_1'] === 'North Hall > ' + BasBackup.unitLabel(UNITS[0]) && unitNames.ids['1'] === '#unit_1' && Object.keys(unitNames.ids).length === UNITS.length, 'B the names: each unit with its building and area, and the reference of each unit id (' + unitNames.labels['#unit_1'] + ')');
check(same(Object.keys(manifest.programs).sort(), ['fcu_program', 'vav_program']) && same(JSON.parse(textOf(manifest.programs.vav_program)), PROGRAMS[0]) && same(JSON.parse(textOf(manifest.programs.fcu_program)), PROGRAMS[1]), 'B one file for each program holds all values of the program');
check(BasBackup.parseJsonl(textOf('schedules')).records.length === 1 && BasBackup.parseJsonl(textOf('alarms')).records[0].short_text_ === 'High zone temperature' && /AHU-1/.test(textOf('air-handlers')) && /graphic-one\.png/.test(textOf('picture-list')) && JSON.parse(textOf('pack-info')).units === 10, 'B the schedules, the alarms, the air handler list, the picture list and the pack facts are whole files');

// ---- C: one rule with the pack reader ----
let ruleOk = true;
manifest.groups.forEach((group) => {
  const settings = JSON.parse(textOf('settings/' + group.id));
  const changes = JSON.parse(textOf('changes/' + group.id));
  group.refs.forEach((ref) => {
    if (!same(settings[ref] || null, packReader.unitSettings(ref))) ruleOk = false;
    if (!same(changes[ref], packReader.unitChanges(ref))) ruleOk = false;
  });
  if (Object.keys(settings).some((ref) => group.refs.indexOf(ref) < 0) || Object.keys(changes).some((ref) => group.refs.indexOf(ref) < 0)) ruleOk = false;
});
check(ruleOk, 'C the settings and the changes of each unit are the answers of the pack reader, and a group file holds no other unit');
check(same(JSON.parse(textOf('program-values')), packReader.programValues()), 'C the program values are the answer of the pack reader');
const ofUnitOne = JSON.parse(textOf('changes/' + firstGroup.id))['#unit_1'];
check(ofUnitOne.rows.length === 2 && ofUnitOne.rows[1][2] === 'details, with a comma', 'C unit 1 has its 2 log rows');

// ---- D: every log row in exactly one place ----
const unitRows = manifest.groups.reduce((sum, group) => { const changes = JSON.parse(textOf('changes/' + group.id)); return sum + group.refs.reduce((n, ref) => n + changes[ref].rows.length, 0); }, 0);
const otherNames = names.filter((name) => name.indexOf('changes-other/') === 0).sort();
const otherRows = otherNames.reduce((rows, name) => rows.concat(JSON.parse(textOf(name))), []);
check(unitRows === 4 && otherRows.length === 3 && unitRows + otherRows.length === LOG_ROWS.length, 'D ' + unitRows + ' log rows are with their unit and ' + otherRows.length + ' are in the files of the other places: together all ' + LOG_ROWS.length);
check(same(otherRows.map((row) => row[3]), ['-', '/North Hall', '/South Hall/FCU-1']) && otherRows.every((row) => row.length === 5), 'D the other places: a row with no place, an area, and a place that two units share, the newest first (the log is not in the order of time)');
check(manifest.otherChanges === 3, 'D the list gives the number of rows of the other places');

// ---- E: pictures ----
const pictureNames = Object.keys(manifest.pictures).sort();
check(same(pictureNames, ['graphic-copy.png', 'graphic-one.png', 'logic two (old).png']), 'E the list names the 3 PNG files (a name with a space too) and no other file of the folder');
check(manifest.pictures['graphic-one.png'].sha256 === sha256(PNG_ONE) && manifest.pictures['graphic-copy.png'].sha256 === sha256(PNG_ONE) && manifest.pictures['logic two (old).png'].sha256 === sha256(PNG_TWO) && manifest.pictures['logic two (old).png'].size === PNG_TWO.length, 'E a picture is stored as it is: its sha256 and size are those of the PNG file');
check(bytesOf(share.blobs.get(sha256(PNG_ONE))).equals(PNG_ONE), 'E the stored bytes of a picture are the bytes of the file');
const pictureBlobs = new Set(pictureNames.map((name) => manifest.pictures[name].sha256));
const dataBlobs = new Set(names.map((name) => manifest.files[name].sha256));
check(pictureBlobs.size === 2 && share.blobs.size === dataBlobs.size + 2 + 1, 'E two pictures with the same bytes are one stored file (' + share.blobs.size + ' stored files = ' + dataBlobs.size + ' different data files + 2 pictures + the list)');
check(manifest.files['links/g1'].sha256 === manifest.files['links/g2'].sha256 && dataBlobs.size === names.length - 1, 'E two data files with the same bytes are one stored file (the link between two groups is the only line of both link files)');

// ---- F: the same pack gives the same files ----
const again = buildShare(packPath, createPackReader(packPath), { groupUnits: GROUP_UNITS });
check(again.manifestBlob.sha256 === share.manifestBlob.sha256 && same([...again.blobs.keys()].sort(), [...share.blobs.keys()].sort()), 'F a second cut of the same pack gives the same list and the same files (sha256 ' + share.manifestBlob.sha256.slice(0, 12) + ')');
check(same(JSON.parse(zlib.gunzipSync(bytesOf(share.blobs.get(share.manifestBlob.sha256))).toString('utf8')), PLANT ? again.manifest : manifest) && share.manifestBlob.size === bytesOf(share.blobs.get(share.manifestBlob.sha256)).length, 'F the list is itself one stored file');

// ---- G: the reader routes ----
function request(port, urlPath, headers) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: port, method: 'GET', path: urlPath, headers: headers || {} }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        let json = null;
        try {
          json = JSON.parse(body.toString('utf8'));
        } catch (e) {
          /* not JSON */
        }
        resolve({ status: res.statusCode, type: res.headers['content-type'] || '', cors: res.headers['access-control-allow-origin'] || '', body: body, json: json });
      });
    });
    req.on('error', () => resolve({ status: 0, body: Buffer.alloc(0), json: null }));
    req.end();
  });
}

(async () => {
  const server = createReaderServer(path.join(work, 'trend'), { backupFolder: backupFolder, packFolder: packFolder });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const origin = { Origin: 'http://localhost:8888' };
  try {
    const list = await request(port, '/backup/share?name=' + encodeURIComponent(ZIP), origin);
    // the routes cut with the group size of the tool, the test above with 3: the facts of the list are compared, not its sha256
    check(list.status === 200 && list.json && list.json.manifest && /^[0-9a-f]{64}$/.test(list.json.manifest.sha256) && Array.isArray(list.json.files) && list.json.files.every((file) => /^[0-9a-f]{64}$/.test(file.sha256) && file.size > 0) && list.json.files.some((file) => file.sha256 === list.json.manifest.sha256) && list.cors === 'http://localhost:8888', 'G /backup/share gives the list file and every stored file with its sha256 and size (' + (list.json && list.json.files ? list.json.files.length : 0) + ' files)');
    const listBytes = await request(port, '/backup/share-file?name=' + encodeURIComponent(ZIP) + '&sha256=' + list.json.manifest.sha256, origin);
    const served = listBytes.status === 200 ? JSON.parse(zlib.gunzipSync(listBytes.body).toString('utf8')) : null;
    check(!!served && sha256(listBytes.body) === list.json.manifest.sha256 && served.counts.units === 10 && /octet-stream/.test(listBytes.type) && listBytes.cors === 'http://localhost:8888', 'G /backup/share-file gives the bytes of the list by its sha256');
    const picture = await request(port, '/backup/share-file?name=' + encodeURIComponent(ZIP) + '&sha256=' + sha256(PNG_TWO), origin);
    check(picture.status === 200 && picture.body.equals(PNG_TWO), 'G a picture comes by its sha256, as it is');
    let allServed = true;
    for (const file of list.json.files) {
      const answer = await request(port, '/backup/share-file?name=' + encodeURIComponent(ZIP) + '&sha256=' + file.sha256, origin);
      if (answer.status !== 200 || answer.body.length !== file.size || sha256(answer.body) !== file.sha256) allServed = false;
    }
    check(allServed, 'G every file of the list is served with the stated size and sha256');
    const unknown = await request(port, '/backup/share-file?name=' + encodeURIComponent(ZIP) + '&sha256=' + 'a'.repeat(64), origin);
    const byPath = await request(port, '/backup/share-file?name=' + encodeURIComponent(ZIP) + '&sha256=' + encodeURIComponent('../units.jsonl'), origin);
    check(unknown.status === 404 && byPath.status === 404, 'G an unknown sha256 and a path give 404 (' + unknown.status + ', ' + byPath.status + ')');
    const noPack = await request(port, '/backup/share?name=' + encodeURIComponent('test_site_20260201_0500_full.zip'), origin);
    const notListed = await request(port, '/backup/share?name=' + encodeURIComponent('../' + ZIP), origin);
    check(noPack.status === 404 && notListed.status === 404, 'G a zip that has no pack and a name with a path give 404 (' + noPack.status + ', ' + notListed.status + ')');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(work, { recursive: true, force: true }); // the folder this test made, inside CH_TMP_ROOT
  }
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
