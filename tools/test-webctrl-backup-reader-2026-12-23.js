// tools/test-webctrl-backup-reader-2026-12-23.js - the WebCTRL backup part of the local reader (tools/webctrl-backup-reader.js, backlog 21142d60).
// Node only, no browser. SYNTHETIC zips (empty files) and a FAKE pack script made at run time; the real script and the real zip are not used.
//   A not set: the part answers "not set"; the trend routes work as before        B list: only *_full.zip, no pack yet
//   C POST rules: no Origin, a foreign Origin, a foreign Host and GET are refused  D build: building -> ready, one at a time, not built again, new zip = new pack
//   E served files: only the fixed list and the PNGs of the pack, no path parts     F a .part folder is not ready; a failed script is "failed"
// PLANT=1 makes the fake script stop with code 1: the build checks must then fail (proof that they can).
// Run: CH_TMP_ROOT=<short scratch dir> node tools/test-webctrl-backup-reader-2026-12-23.js
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { createReaderServer } = require('./trend-zip-reader.js');
const { createBackupService } = require('./webctrl-backup-reader.js');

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
const work = path.join(ROOT, '2026-12-23-reader-test-' + process.pid);
const trendFolder = path.join(work, 'trend');
const backupFolder = path.join(work, 'backups');
const packFolder = path.join(work, 'packs');
[trendFolder, backupFolder].forEach((folder) => fs.mkdirSync(folder, { recursive: true }));
fs.writeFileSync(path.join(trendFolder, 'a.zip'), 'zip');
fs.writeFileSync(path.join(backupFolder, 'test_site_20260101_0500_full.zip'), 'one');
fs.writeFileSync(path.join(backupFolder, 'test_site_20260201_0500_full.zip'), 'two two');
fs.writeFileSync(path.join(backupFolder, 'notes.zip'), 'not a full backup');
fs.mkdirSync(path.join(backupFolder, 'sub'));
fs.writeFileSync(path.join(backupFolder, 'sub', 'x_full.zip'), 'sub folder');
const fakeScript = path.join(work, 'fake-pack.py');
fs.writeFileSync(
  fakeScript,
  [
    'import sys, os, time, json',
    'zip_path, out = sys.argv[1], sys.argv[2]',
    'assert "--no-csv-stamp" in sys.argv',
    'os.makedirs(os.path.join(out, "pictures"))',
    'print("step one")',
    'sys.stdout.flush()',
    'time.sleep(1.2)',
    PLANT ? 'sys.exit(1)' : 'pass',
    'if "20260201" in zip_path:',
    '    print("stopped: the zip has no member core")',
    '    sys.exit(2)',
    'open(os.path.join(out, "units.jsonl"), "w").write("{\\"_header\\":{}}\\n")',
    'open(os.path.join(out, "settings.jsonl"), "w").write("x")',
    'open(os.path.join(out, "pictures", "logic-test.png"), "wb").write(b"\\x89PNG")',
    'open(os.path.join(out, "pack-info.json"), "w").write(json.dumps({"_header": {"server": "test_server", "backupDate": "2026-01-01"}, "units": 1}))',
    'print("done")',
  ].join('\n')
);

function request(port, method, urlPath, headers) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: port, method: method, path: urlPath, headers: headers || {} }, (res) => {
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
        resolve({ status: res.statusCode, type: res.headers['content-type'] || '', body: body, json: json });
      });
    });
    req.on('error', (e) => resolve({ status: 0, type: '', body: Buffer.alloc(0), json: null, error: e.message }));
    req.end();
  });
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

async function main() {
  process.env.CH_BACKUP_SCRIPT = fakeScript;
  const LOCAL = { Origin: 'http://localhost:8888' };
  // A: not set
  const bare = createReaderServer(trendFolder, {});
  const barePort = await listen(bare);
  const notSet = await request(barePort, 'GET', '/backup/list');
  check(notSet.status === 200 && notSet.json.notSet === true && notSet.json.files.length === 0, 'A1 no backup folder set: the part answers "not set" and lists nothing');
  const trendList = await request(barePort, 'GET', '/trend-zips/list');
  check(trendList.status === 200 && trendList.json.files.length === 1, 'A2 the trend zip route works as before when the backup part is not set');
  bare.close();

  const server = createReaderServer(trendFolder, { backupFolder: backupFolder, packFolder: packFolder });
  const port = await listen(server);
  // B: list
  const first = await request(port, 'GET', '/backup/list');
  const names = first.json.files.map((file) => file.name);
  check(names.join('|') === 'test_site_20260101_0500_full.zip|test_site_20260201_0500_full.zip', 'B1 only the *_full.zip files of the folder itself are listed: ' + names.join(', '));
  check(first.json.files.every((file) => file.pack.state === 'none' && file.size > 0 && file.mtime > 0), 'B2 no pack yet: state none, size and time set');
  // C: POST rules
  const first_zip = encodeURIComponent('test_site_20260101_0500_full.zip');
  const noOrigin = await request(port, 'POST', '/backup/build?name=' + first_zip);
  check(noOrigin.status === 403, 'C1 POST with no Origin header is refused (status ' + noOrigin.status + ')');
  const foreign = await request(port, 'POST', '/backup/build?name=' + first_zip, { Origin: 'https://example.com' });
  check(foreign.status === 403, 'C2 POST with a foreign Origin is refused (status ' + foreign.status + ')');
  const foreignHost = await request(port, 'POST', '/backup/build?name=' + first_zip, { Origin: 'http://localhost:8888', Host: 'example.com' });
  check(foreignHost.status === 403, 'C3 POST with a foreign Host header is refused (status ' + foreignHost.status + ')');
  const getBuild = await request(port, 'GET', '/backup/build?name=' + first_zip, LOCAL);
  check(getBuild.status === 405, 'C4 GET on /backup/build is refused (status ' + getBuild.status + ')');
  const postOther = await request(port, 'POST', '/trend-zips/list', LOCAL);
  check(postOther.status === 405, 'C5 POST on any other path is still refused (status ' + postOther.status + ')');
  const badName = await request(port, 'POST', '/backup/build?name=' + encodeURIComponent('../x_full.zip'), LOCAL);
  check(badName.status === 404, 'C6 a name with a path part is not in the list (status ' + badName.status + ')');
  check(!fs.existsSync(packFolder) || fs.readdirSync(packFolder).length === 0, 'C7 nothing was built by the refused requests');
  // D: build
  const started = await request(port, 'POST', '/backup/build?name=' + first_zip, LOCAL);
  check(started.status === 202 && started.json.pack.state === 'building', 'D1 a local POST starts the build (status ' + started.status + ')');
  await sleep(300);
  const during = await request(port, 'GET', '/backup/list');
  const duringState = during.json.files[0].pack;
  check(duringState.state === 'building' && typeof duringState.seconds === 'number' && /step one/.test(duringState.message), 'D2 the list says building, with seconds and the last message: ' + JSON.stringify(duringState));
  const second = await request(port, 'POST', '/backup/build?name=' + encodeURIComponent('test_site_20260201_0500_full.zip'), LOCAL);
  check(second.status === 409, 'D3 a second build while one runs is refused (status ' + second.status + ')');
  check(fs.readdirSync(packFolder).every((name) => /\.part$/.test(name)), 'D4 while it runs the output is in a ".part" folder: ' + fs.readdirSync(packFolder).join(', '));
  let ready = null;
  for (let i = 0; i < 40 && !ready; i++) {
    await sleep(250);
    const now = await request(port, 'GET', '/backup/list');
    if (now.json.files[0].pack.state === 'ready') ready = now.json.files[0].pack;
    if (now.json.files[0].pack.state === 'failed') break;
  }
  check(!!ready && ready.info && ready.info._header.server === 'test_server', 'D5 the build ends: state ready with the content of pack-info.json' + (ready ? '' : ' (not ready)'));
  const folders = fs.readdirSync(packFolder);
  check(folders.length === 1 && !/\.part$/.test(folders[0]) && /^test_site_20260101_0500_full\.zip-\d+-\d+-[0-9a-f]{8}$/.test(folders[0]), 'D6 the .part folder was renamed; the name holds zip name, size, time and the script stamp: ' + folders.join(', '));
  const infoBefore = fs.statSync(path.join(packFolder, folders[0] || 'none', 'pack-info.json')).mtimeMs;
  const again = await request(port, 'POST', '/backup/build?name=' + first_zip, LOCAL);
  check(again.status === 200 && again.json.pack.state === 'ready', 'D7 a ready pack is not built again (status ' + again.status + ')');
  check(fs.statSync(path.join(packFolder, folders[0] || 'none', 'pack-info.json')).mtimeMs === infoBefore, 'D8 the pack file was not written again');
  // E: served files
  const units = await request(port, 'GET', '/backup/pack?name=' + first_zip + '&file=units.jsonl');
  check(units.status === 200 && /json/.test(units.type) && /^\{"_header"/.test(units.body.toString('utf8')), 'E1 units.jsonl is served');
  const settings = await request(port, 'GET', '/backup/pack?name=' + first_zip + '&file=settings.jsonl');
  check(settings.status === 404, 'E2 a file that is not in the fixed list is not served, although it is in the folder (status ' + settings.status + ')');
  const up = await request(port, 'GET', '/backup/pack?name=' + first_zip + '&file=' + encodeURIComponent('../pack-info.json'));
  check(up.status === 404, 'E3 a path part in the file name is refused (status ' + up.status + ')');
  const picture = await request(port, 'GET', '/backup/picture?name=' + first_zip + '&file=logic-test.png');
  check(picture.status === 200 && picture.type === 'image/png' && picture.body.length === 4, 'E4 a PNG of the pack is served as image/png');
  const pictureUp = await request(port, 'GET', '/backup/picture?name=' + first_zip + '&file=' + encodeURIComponent('../units.jsonl'));
  check(pictureUp.status === 404, 'E5 a picture name with a path part is refused (status ' + pictureUp.status + ')');
  const pictureText = await request(port, 'GET', '/backup/picture?name=' + first_zip + '&file=units.jsonl');
  check(pictureText.status === 404, 'E6 a file that is not a PNG is not served as a picture (status ' + pictureText.status + ')');
  const noPack = await request(port, 'GET', '/backup/pack?name=' + encodeURIComponent('test_site_20260201_0500_full.zip') + '&file=units.jsonl');
  check(noPack.status === 404, 'E7 a backup with no pack serves nothing (status ' + noPack.status + ')');
  // G: the unit routes (settings, program values, operator changes). SYNTHETIC files written into the pack folder by the test.
  const packDir = path.join(packFolder, folders[0]);
  const jsonl = (records) => '{"_header":{}}\n' + records.map((one) => JSON.stringify(one)).join('\n') + '\n';
  const unitOf = (ref, name, area) => ({ ref: ref, name: name, path: ['Test Site', 'Test Building 1', area], program: 'prog_a', building: 'Test Building 1' });
  fs.writeFileSync(path.join(packDir, 'units.jsonl'), jsonl([unitOf('#room_1', 'Room 101 - VAV-1', 'First Floor'), unitOf('#room_2', 'Room 102 - VAV-2', 'First Floor'), unitOf('#twin_a', 'Room 103 - VAV-3', 'Second Floor'), unitOf('#twin_b', 'Room 103 - VAV-3', 'Second Floor')]));
  fs.writeFileSync(path.join(packDir, 'settings-small.jsonl'), jsonl([
    { ref: '#room_1', program: 'prog_a', saved: { 'airflow/flow_tab/max_cool': '1600', 'airflow/flow_tab/max_heat': '1700', 'other/changed': '8', 'program/par_stamp': '1' } },
    { ref: '#room_2', program: 'prog_a', saved: {} },
  ]));
  fs.writeFileSync(path.join(packDir, 'program-defaults.jsonl'), jsonl([
    { program: 'prog_b', units: 0, default: { 'airflow/flow_tab/max_cool': '1' } },
    { program: 'prog_a', units: 2, default: { 'airflow/flow_tab/max_cool': '1500', 'airflow/flow_tab/max_heat': '900', 'airflow/flow_tab/occ_min': '300', 'setpoint/setpoints/occupied_cooling': '74', 'other/changed': '7', 'other/not_changed': '6' } },
  ]));
  fs.writeFileSync(
    path.join(packDir, 'audit-log.csv'),
    'Date,Description,Details,Location,Operator\n' +
      '12/22/2025 6:54:04 AM,Edited Graphics,"setpoint/setpoints/occupied_heating changed from ""69"" to ""70""\nairflow/flow_tab/max_cool changed from ""1500"" to ""1600""",/Test Site/Test Building 1/First Floor/Room 101 - VAV-1,Test Operator (top)\n' +
      '12/20/2025 3:00:00 AM,Deleted all expired schedules,,-,System\n' +
      '1/5/2026 8:00:00 AM,Download Request,,/test site/TEST building 1/First Floor/room 101 - vav-1 ,Test Operator (top)\n' +
      '1/6/2026 8:00:00 AM,Edited Properties,x changed to "1",/Test Site/Test Building 1/Second Floor/Room 103 - VAV-3,Test Operator (top)\n'
  );
  const unit1 = await request(port, 'GET', '/backup/unit-settings?name=' + first_zip + '&ref=' + encodeURIComponent('#room_1'));
  check(unit1.status === 200 && unit1.json.program === 'prog_a' && unit1.json.saved['airflow/flow_tab/max_cool'] === '1600', 'G1 unit-settings gives the program and the saved values of one unit');
  check(JSON.stringify(Object.keys(unit1.json.default).sort()) === JSON.stringify(['airflow/flow_tab/max_cool', 'airflow/flow_tab/max_heat', 'airflow/flow_tab/occ_min', 'other/changed', 'setpoint/setpoints/occupied_cooling']), 'G2 the program values are only the airflow and set point settings and the keys that the unit saved: ' + Object.keys(unit1.json.default).join(', '));
  const noRef = await request(port, 'GET', '/backup/unit-settings?name=' + first_zip + '&ref=' + encodeURIComponent('../units.jsonl'));
  check(noRef.status === 404, 'G3 a ref that is not a unit of the pack (a path) is refused (status ' + noRef.status + ')');
  const noBackup = await request(port, 'GET', '/backup/unit-settings?name=' + encodeURIComponent('test_site_20260201_0500_full.zip') + '&ref=%23room_1');
  check(noBackup.status === 404, 'G4 a backup with no pack answers 404 (status ' + noBackup.status + ')');
  const values = await request(port, 'GET', '/backup/program-values?name=' + first_zip);
  check(values.status === 200 && Object.keys(values.json.programs).sort().join() === 'prog_a,prog_b' && Object.keys(values.json.programs.prog_a).length === 4 && values.json.programs.prog_a['airflow/flow_tab/occ_min'] === '300', 'G5 program-values gives the 4 airflow and set point values of each program (not the other keys)');
  const changes1 = await request(port, 'GET', '/backup/unit-changes?name=' + first_zip + '&ref=%23room_1');
  check(changes1.status === 200 && changes1.json.shared === 1 && changes1.json.rows.length === 2 && changes1.json.location === '/Test Site/Test Building 1/First Floor/Room 101 - VAV-1', 'G6 unit-changes: the records with exactly the location of the unit (2, the second one with another letter case and a space): ' + JSON.stringify(changes1.json && changes1.json.rows.length));
  check(changes1.json.rows.some((row) => row[2].split('\n').length === 2), 'G7 a Details text with a line break stays one record with both lines');
  const changesTwin = await request(port, 'GET', '/backup/unit-changes?name=' + first_zip + '&ref=%23twin_a');
  check(changesTwin.status === 200 && changesTwin.json.shared === 2 && changesTwin.json.rows.length === 0, 'G8 two units with the same location: shared 2 and no records (the log cannot tell them apart)');
  const changesNone = await request(port, 'GET', '/backup/unit-changes?name=' + first_zip + '&ref=%23room_2');
  check(changesNone.status === 200 && changesNone.json.shared === 1 && changesNone.json.rows.length === 0, 'G9 a unit with no record in the log: shared 1 and no records');
  const changesBadRef = await request(port, 'GET', '/backup/unit-changes?name=' + first_zip + '&ref=nothing');
  check(changesBadRef.status === 404, 'G10 unit-changes with a ref that is not in the pack is refused (status ' + changesBadRef.status + ')');
  const postUnit = await request(port, 'POST', '/backup/unit-settings?name=' + first_zip + '&ref=%23room_1', LOCAL);
  check(postUnit.status === 405, 'G11 POST on the unit routes is refused (status ' + postUnit.status + ')');
  // D9: a changed zip is a new pack
  const future = new Date(Date.now() + 60000);
  fs.utimesSync(path.join(backupFolder, 'test_site_20260101_0500_full.zip'), future, future);
  const changed = await request(port, 'GET', '/backup/list');
  check(changed.json.files[0].pack.state === 'none', 'D9 a zip with another time has no pack yet (a changed zip gives a new pack)');
  // D10: a changed script is a new pack (an old pack was made by the old decoder)
  const otherScript = path.join(work, 'other-script.py');
  fs.writeFileSync(otherScript, fs.readFileSync(fakeScript, 'utf8') + '\n# changed\n');
  const sameEntry = changed.json.files[0];
  check(createBackupService({ script: otherScript }).packName(sameEntry) !== createBackupService({}).packName(sameEntry), 'D10 a changed script gives another pack name');
  // F: .part folder and a failed build
  const secondPack = createBackupService({}).packName(changed.json.files[1]);
  const leftover = path.join(packFolder, secondPack);
  fs.mkdirSync(leftover + '.part', { recursive: true });
  fs.writeFileSync(path.join(leftover + '.part', 'pack-info.json'), '{}');
  const afterLeftover = await request(port, 'GET', '/backup/list');
  check(afterLeftover.json.files[1].pack.state === 'none', 'F1 a leftover .part folder is "none", not "ready"');
  const failedStart = await request(port, 'POST', '/backup/build?name=' + encodeURIComponent('test_site_20260201_0500_full.zip'), LOCAL);
  check(failedStart.status === 202, 'F2 the second zip starts (its script stops with code 2)');
  let failedPack = null;
  for (let i = 0; i < 40 && !failedPack; i++) {
    await sleep(250);
    const now = await request(port, 'GET', '/backup/list');
    if (now.json.files[1].pack.state === 'failed') failedPack = now.json.files[1].pack;
  }
  check(!!failedPack && /no member core/.test(failedPack.message), 'F3 a script that stops gives state failed with its last message: ' + JSON.stringify(failedPack));
  const folderNames = fs.readdirSync(packFolder);
  check(!folderNames.some((name) => name === secondPack), 'F4 a failed build leaves no ready pack folder');
  server.close();
  fs.rmSync(work, { recursive: true, force: true });
}

main().then(
  () => {
    console.log('\n' + pass + ' passed, ' + fail + ' failed');
    process.exit(fail ? 1 : 0);
  },
  (e) => {
    console.log('FAIL exception: ' + (e && e.stack ? e.stack : e));
    process.exit(1);
  }
);
