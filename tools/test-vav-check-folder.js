// tools/test-vav-check-folder.js - the folder of this PC for the box checks (app/vav-check-data.js, vcLoadFromFolderFor): new point list reports and trend
// zips load by themselves, the one run of the folder loader gives each zip to the box checks, the program update date, a deleted report does not come back,
// the project that changes during a run, a reader that does not answer, shared data that is not loaded yet. Real reader (tools/trend-zip-reader.js) on a free
// port with a SYNTHETIC folder; real headless Chromium, the real site files. (Moved from the old VAV Check page test: the page is gone, the function stays.)
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-vav-check-folder.js
'use strict';
const fs = require('fs');
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, PID } = c;
const TMP = require('./tmp-root.js');
const F = require('./vav-check-fixture.js');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const P = (S) => S.page;
const KEY = 'en_bas_vavcheck_' + PID;

// ---------------------------------------------------------------------------------------------------------------------------------
// The folder of this PC (backlog 10eba04b): a folder with synthetic files, the REAL reader (tools/trend-zip-reader.js) in this process,
// and a reader object in the page that calls it through exposeFunction. The page is on a test port, so its own automatic triggers are off
// until a check turns them on; no check ever reads a real folder or the reader port 8899.
// ---------------------------------------------------------------------------------------------------------------------------------
const reader = require('./trend-zip-reader.js');
const PID_B = seed.IDS.B;
const KEY_B = 'en_bas_vavcheck_' + PID_B;
const HALL = 'Synth Hall'; // a building of project A (the section seed)
const ANNEX = 'Synth Annex'; // a second building of project A
const LIBRARY = 'Synth Library'; // a building of project B only
const Z_NEW = 'Room 3 - VAV-3 - CxCSV.zip';
const Z_OLD = 'Room 9 - VAV-9 - CxCSV.zip';
const Z_COPY = 'Room 3 - VAV-3 - again - CxCSV.zip'; // the same samples under another name

function folderCsv(building, programs) {
  const rows = [];
  programs.forEach((program) => rows.push(...F.boxRows('/Test District/' + building + '/Wing A', program, {}, [])));
  return F.csvText(rows);
}

async function main(srv) {
  let JSZip = null;
  try { JSZip = require('jszip'); } catch (e) { JSZip = null; }
  const folderDir = TMP.mkTmpDir('vav-folder-files-');
  const put = (name, content, mtimeMs) => {
    fs.writeFileSync(path.join(folderDir, name), content);
    if (mtimeMs) fs.utimesSync(path.join(folderDir, name), mtimeMs / 1000, mtimeMs / 1000);
  };
  const R_OLD = 'report1797800000000.csv';
  const R1 = 'report1797900000000.csv';
  const R_FOREIGN = 'report1797950000000.csv';
  const R2 = 'report1797990000000.csv';
  const R3 = 'report1797995000000.csv';
  const R4 = 'report1797999000000.csv';
  const R5 = 'report1798000000000.csv';
  const R6 = 'report1798010000000.csv';
  const R7 = 'report1798020000000.csv';
  const R8 = 'report1798030000000.csv';
  const three = ['Room 1 - VAV-1', 'Room 2 - VAV-2', 'Room 3 - VAV-3'];
  const readerServer = reader.createReaderServer(folderDir);
  await new Promise((resolve) => readerServer.listen(0, '127.0.0.1', resolve));
  const readerBase = 'http://127.0.0.1:' + readerServer.address().port;
  const get = async (url) => fetch(readerBase + url);

  console.log('[folder reader: point lists]');
  put(R1, folderCsv(HALL, three), Date.UTC(2026, 11, 22, 1));
  put(R1.replace('.csv', '.audit.json'), '{}', Date.UTC(2026, 11, 22, 1));
  put('notes.csv', 'a,b\n', Date.UTC(2026, 11, 22, 1));
  put('report123.csv', 'a,b\n', Date.UTC(2026, 11, 22, 1));
  fs.mkdirSync(path.join(folderDir, 'report1797900000001.csv'));
  put('x CxCSV.zip', 'zipbytes', Date.UTC(2026, 11, 22, 1));
  {
    const answer = await (await get('/point-lists/list')).json();
    check(answer.files.length === 1 && answer.files[0].name === R1 && answer.files[0].size === Buffer.byteLength(folderCsv(HALL, three)) && answer.files[0].mtime === Date.UTC(2026, 11, 22, 1), 'the point list answer holds only the report CSV (name, size, mtime), no audit.json, no sub folder, no other CSV: ' + JSON.stringify(answer));
    const file = await get('/point-lists/file?name=' + encodeURIComponent(R1));
    check(file.status === 200 && /^text\/csv/.test(file.headers.get('content-type')) && Buffer.from(await file.arrayBuffer()).equals(Buffer.from(folderCsv(HALL, three))), 'the file answer is the exact CSV bytes with a text/csv type');
    check((await get('/point-lists/file?name=' + encodeURIComponent(R1.replace('.csv', '.audit.json')))).status === 404, 'an audit.json file is refused');
    check((await get('/point-lists/file?name=' + encodeURIComponent('../' + R1))).status === 404 && (await get('/point-lists/file?name=nothere.csv')).status === 404, 'a name with path parts or a name not in the list is refused');
    const zipAnswer = await (await get('/trend-zips/list')).json();
    check(zipAnswer.files.length === 1 && zipAnswer.files[0].name === 'x CxCSV.zip', 'the zip list is the same as before');
    const foreignHost = await new Promise((resolve) => {
      require('http').get({ host: '127.0.0.1', port: readerServer.address().port, path: '/point-lists/list', headers: { Host: 'example.com' } }, (res) => resolve(res.statusCode));
    });
    check(foreignHost === 403, 'a non-local Host header is refused for the point lists too');
  }
  // the folder for the page: empty at first
  ['notes.csv', 'report123.csv', 'x CxCSV.zip', R1, R1.replace('.csv', '.audit.json')].forEach((n) => fs.unlinkSync(path.join(folderDir, n)));
  fs.rmdirSync(path.join(folderDir, 'report1797900000001.csv'));

  const S = await lib.openApp('vav-check-folder', REPO, srv.base);
  try {
    P(S).setDefaultTimeout(15000);
    await S.restore(seed.buildBackup());
    await c.enter(S);
    const cdp = await S.ctx.newCDPSession(P(S));
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
    await P(S).setViewportSize({ width: 1920, height: 1080 });
    await P(S).exposeFunction('folderCall', async (op, name) => {
      const url = { 'pl-list': '/point-lists/list', 'zip-list': '/trend-zips/list', 'pl-file': '/point-lists/file?name=' + encodeURIComponent(name), 'zip-file': '/trend-zips/file?name=' + encodeURIComponent(name) }[op];
      const answer = await get(url);
      if (!answer.ok) throw new Error('The reader answered ' + answer.status + '.');
      return /list$/.test(op) ? JSON.stringify(await answer.json()) : Buffer.from(await answer.arrayBuffer()).toString('base64');
    });
    await P(S).evaluate(() => {
      const bytes = (b64) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)).buffer;
      window.__log = [];
      window.__sets = [];
      window.__causes = [];
      window.__fetched = [];
      const realFetch = window.fetch;
      window.fetch = function (url) { window.__fetched.push(String(url)); return realFetch.apply(this, arguments); };
      const realSet = DB.set;
      DB.set = function (key, value, cause) { if (/^en_bas_vavcheck_/.test(key)) { window.__sets.push(key); window.__causes.push(cause || ''); } return realSet.apply(DB, arguments); };
      window.testReader = {
        pointLists: () => folderCall('pl-list').then(JSON.parse),
        list: () => folderCall('zip-list').then(JSON.parse),
        pointListFile: (name) => { window.__log.push('pl:' + name); return (window.__gate || Promise.resolve()).then(() => folderCall('pl-file', name)).then(bytes); },
        file: (name) => { window.__log.push('zip:' + name); return folderCall('zip-file', name).then(bytes); },
      };
    });
    const run = (pid) => P(S).evaluate((p) => vcLoadFromFolderFor(p, { reader: window.testReader }), String(pid || PID));
    const log = () => P(S).evaluate(() => { const l = window.__log.slice(); window.__log.length = 0; return l; });
    const setsCount = () => P(S).evaluate(() => window.__sets.length);
    const status = () => P(S).evaluate(() => vcFolderStatus().line);
    const details = () => P(S).evaluate(() => vcFolderStatus().lines.join('\n'));
    const store = (k) => P(S).evaluate((key) => DB.get(key, null), k || KEY);
    const setDate = (value) => P(S).evaluate((a) => vcSetProgramUpdatedFor(a.pid, 'Synth Hall', a.v), { pid: String(PID), v: value });
    const T = /^Folder checked \d{1,2}:\d{2} [AP]M: /;

    console.log('[the page on another port reads nothing by itself]');
    await P(S).click('[data-sidebar-id="equipcheck"]');
    await P(S).waitForSelector('#ec-root');
    await P(S).evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
    await sleep(300);
    check((await P(S).evaluate(() => window.__fetched.filter((u) => /8899|trend-zips|point-lists/.test(u)).length)) === 0 && (await log()).length === 0, 'opening the view, a window focus and a change of the tab call the reader zero times on a test port');

    console.log('[an empty folder]');
    await run();
    check(/^Folder checked \d{1,2}:\d{2} [AP]M: no new files\.$/.test(await status()), 'the status says no new files: ' + (await status()));
    check((await store()) === null && (await setsCount()) === 0, 'an empty folder writes nothing to the synced key');

    console.log('[the first files: a building of another project, the newest owned report, an older report, no date]');
    put(R_FOREIGN, folderCsv(LIBRARY, three), Date.UTC(2026, 11, 22, 2));
    put(R1, folderCsv(HALL, three), Date.UTC(2026, 11, 22, 1));
    put(R_OLD, folderCsv(HALL, three), Date.UTC(2026, 11, 20, 1));
    put(R1.replace('.csv', '.audit.json'), '{}', Date.UTC(2026, 11, 22, 1));
    let zipBytes = null;
    if (JSZip) {
      const unit = 'Test District / ' + HALL + ' / Wing A / Room 3 - VAV-3';
      const point = (pointPath, rows) => '\uFEFF"' + pointPath + '"\r\n"Date","Excel Time","Value","Notes"\r\n' + rows.map((r) => '"' + r[0] + '","46000.5","' + r[1] + '"').join('\r\n') + '\r\n';
      const stamps = [];
      for (let m = 0; m <= 360; m += 5) stamps.push('12/22/2026 ' + String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') + ':00 CST');
      const zip = new JSZip();
      zip.file('Zone Airflow Set Point.csv', point(unit + ' / Zone Airflow Set Point', [[stamps[0], 0], [stamps[12], 600]]));
      zip.file('Flow Input.csv', point(unit + ' / Flow Control / Flow Input', stamps.map((s) => [s, 100])));
      zip.file('Damper Position.csv', point(unit + ' / Damper Position', stamps.map((s) => [s, 0])));
      zip.file('Heating Control Loop.csv', point(unit + ' / Heating Control Loop', [[stamps[0], 0], [stamps[70], 0]]));
      zip.file('Supply Temperature.csv', point(unit + ' / Supply Temperature', stamps.map((s) => [s, 70])));
      zip.file('Other.csv', point('Test District / ' + HALL + ' / Wing A / AHU-9 / Fan Status', stamps.map((s) => [s, 1])));
      zipBytes = await zip.generateAsync({ type: 'nodebuffer' });
      put(Z_NEW, zipBytes, Date.UTC(2026, 11, 22, 12));
      put(Z_OLD, zipBytes, Date.UTC(2026, 11, 21, 12));
    } else console.log('  INFO jszip is not installed here (set NODE_PATH): the trend zip part is not verified');
    await run();
    check((await log()).filter((x) => /^pl:/.test(x)).join('|') === 'pl:' + R_FOREIGN + '|pl:' + R1, 'the newest file first; the file of another project is read and listed; the next owned file is read and then the run stops; the older report is not read');
    let line = await status();
    check(new RegExp(T.source + '2 reports read\\. Results saved for 3 boxes\\. 1 file not used\\.' + (JSZip ? ' Set the program update date to load the trend zips\\.' : '') + '$').test(line), 'the status line: ' + line);
    check((await details()).indexOf(R_FOREIGN + ': ' + LIBRARY + ' is not a building of this project: not loaded.') >= 0 && (await details()).indexOf('saved 3 boxes of ' + HALL) >= 0, 'the list says what happened to each file: ' + (await details()));
    const s1 = await store();
    check(Object.keys(s1.buildings).join() === HALL && s1.buildings[HALL].reports.length === 1 && s1.buildings[HALL].reports[0].fileName === R1, 'only the report of the owned building is saved');
    check((await setsCount()) === 1, 'one write of the synced key');
    check((await P(S).evaluate(() => window.__causes.join('|'))) === 'auto: VAV Check, new files in the folder', 'the automatic save names its cause (a save with no cause never reaches the shared data)');
    check(!(await log()).some((x) => /zip:/.test(x)), 'no zip is read while no program update date is set');

    console.log('[a second run reads nothing and writes nothing]');
    await run();
    check((await log()).length === 0 && (await setsCount()) === 1, 'no file is read again and no key is written');
    line = await status();
    check(new RegExp(T.source + 'no new files\\.').test(line), 'the status says no new files: ' + line);
    check((await details()).indexOf(LIBRARY + ' is not a building of this project: not loaded.') >= 0, 'the file of another project stays listed');

    if (JSZip) {
      console.log('[the program update date and the trend zips]');
      await setDate('2026-12-22T00:30');
      const before = await setsCount();
      await run();
      check((await log()).join('|') === 'zip:' + Z_NEW, 'only the zip saved at or after the date is read');
      line = await status();
      check(new RegExp(T.source + '1 trend zip read\\. Results saved for 1 box\\.$').test(line), 'the status line: ' + line);
      check((await details()).indexOf('1 older zip not read: saved before the program update.') >= 0 && (await details()).indexOf('saved the trend result of Room 3 - VAV-3') >= 0, 'the older zip is counted and the saved box is listed: ' + (await details()));
      const s2 = await store();
      check(Object.keys(s2.buildings[HALL].trends).length === 1 && !/"t":\[/.test(JSON.stringify(s2.buildings[HALL].trends)), 'one trend result is saved, no samples');
      check((await setsCount()) === before + 1, 'one write for the trend result');
      await run();
      check((await log()).length === 0 && (await setsCount()) === before + 1, 'the zip is not read again with the same date');
      await setDate('2026-12-22T01:00');
      await log();
      await run();
      check((await log()).join('|') === 'zip:' + Z_NEW, 'a changed date reads the zips again');
      check(new RegExp(T.source + '1 trend zip read\\. Results saved for 1 box\\.$').test(await status()), 'the changed date saves the new result: ' + (await status()));
      const dateSets = await setsCount();
      const dateSaved = (await store()).buildings[HALL].programUpdatedAt;
      check((await setDate('0002-12-22T01:00')) === '', 'a year that is still being typed gives no line');
      await sleep(200);
      check((await setsCount()) === dateSets && dateSaved > 0 && (await store()).buildings[HALL].programUpdatedAt === dateSaved, 'a year that is still being typed (0002) is not saved');
      put(Z_COPY, zipBytes, Date.UTC(2026, 11, 22, 13));
      await run();
      check(new RegExp(T.source + '1 trend zip read\\. 1 file is already saved\\.$').test(await status()), 'a copy of a zip whose result is saved is counted as already saved, not as not used: ' + (await status()));
      fs.unlinkSync(path.join(folderDir, Z_COPY));
      await log();
      await setDate('');
      await run();
      line = await status();
      check((await log()).length === 0 && /Set the program update date to load the trend zips\.$/.test(line), 'with the date cleared no zip is read and the status says what to do: ' + line);
      await setDate('2026-12-22T01:00');
      await run();
      check((await log()).length === 0, 'the same date again does not read the zip again');
    }

    console.log('[a new report, and a zip with a unit that found no box]');
    put(R2, folderCsv(HALL, three.concat(['Room 4 - VAV-4'])), Date.UTC(2026, 11, 23, 1));
    await run();
    check((await log()).filter((x) => /^pl:/.test(x)).join('|') === 'pl:' + R2, 'only the file later than the newest saved report is read');
    line = await status();
    if (JSZip) {
      check((await P(S).evaluate(() => window.__log.length)) === 0, 'log reset');
      check(new RegExp(T.source + '1 report and 1 trend zip read\\. Results saved for 4 boxes\\. 1 file is already saved\\.$').test(line), 'the zip with an unmatched unit is read again after the point lists changed: ' + line);
    } else check(new RegExp(T.source + '1 report read\\. Results saved for 4 boxes\\.$').test(line), 'the status line: ' + line);

    put(R3, folderCsv(ANNEX, ['Room 1 - VAV-1', 'Room 2 - VAV-2']), Date.UTC(2026, 11, 23, 2));
    await log();
    await run();
    check(Object.keys((await store()).buildings).sort().join('|') === ANNEX + '|' + HALL, 'a new building loads: ' + Object.keys((await store()).buildings).join('|'));

    console.log('[a deleted report does not come back]');
    const annexReport = (await store()).buildings[ANNEX].reports[0];
    const deletedLine = await P(S).evaluate((a) => vcRemoveReportFor(String(a.pid), a.building, a.id), { pid: PID, building: ANNEX, id: annexReport.id });
    check(/^Deleted report\d+\.csv\. The trend results and the program update date are kept\.$/.test(deletedLine), 'the delete says what is kept: ' + deletedLine);
    await log();
    const setsBefore = await setsCount();
    await run();
    check(!(await log()).some((x) => x === 'pl:' + R3) && (await setsCount()) === setsBefore && !(await store()).buildings[ANNEX], 'the deleted file is not read again and not saved again');
    const ledgerRow = await P(S).evaluate((pid) => btGraphGet('vavcheckfolder|' + pid).then((l) => l.zips), String(PID));
    check(ledgerRow && ledgerRow[R3] && ledgerRow[R3].deleted === true, 'the ledger holds the deleted name: ' + JSON.stringify(ledgerRow && ledgerRow[R3]));

    console.log('[the project changes during a run]');
    put(R5, folderCsv(HALL, three.concat(['Room 4 - VAV-4', 'Room 5 - VAV-5', 'Room 6 - VAV-6'])), Date.UTC(2026, 11, 23, 4));
    const lineBefore = await status();
    await P(S).evaluate((pid) => { window.__gate = new Promise((resolve) => (window.__release = resolve)); window.__p = vcLoadFromFolderFor(pid, { reader: window.testReader }); }, String(PID));
    await P(S).waitForFunction(() => window.__log.length > 0);
    await P(S).evaluate((pid) => vcLoadFromFolderFor(pid), String(PID_B)); // the person looks at project B (the automatic run is off on a test port)
    await P(S).evaluate(() => { window.__gate = null; window.__release(); });
    await P(S).evaluate(() => window.__p);
    check((await store()).buildings[HALL].reports.some((r) => r.fileName === R5) && (await store(KEY_B)) === null, 'the result went to project A and project B stays empty');
    check(!/Folder checked/.test(await status()) && /Folder checked/.test(lineBefore), 'the finished status of project A is not kept for project B: ' + (await status()));

    console.log('[the reader does not answer]');
    await P(S).evaluate((pid) => vcLoadFromFolderFor(pid, { reader: { pointLists: () => Promise.reject(new Error('refused')), list: () => Promise.reject(new Error('refused')) } }), String(PID));
    check((await status()) === 'The folder reader of this PC does not answer. Use the import menu.', 'the reader text: ' + (await status()));

    console.log('[the shared data is not loaded yet]');
    await log();
    await P(S).evaluate(() => { window.__fullPull = DB.hasFullPull; DB.hasFullPull = () => false; });
    await run();
    check((await log()).length === 0 && (await status()) === 'The folder check starts when the shared data is loaded.', 'no file is read before the shared data is loaded: ' + (await status()));

    console.log('[the triggers on the local site]');
    await P(S).evaluate(() => { window.btFolderAutoAllowed = () => true; window.btTzMakeReader = () => window.testReader; });
    await P(S).evaluate(() => { DB.hasFullPull = window.__fullPull; window.dispatchEvent(new CustomEvent('dbFullPull')); });
    await P(S).waitForFunction(() => /^Folder checked/.test(vcFolderStatus().line));
    check(true, 'the folder check starts when the shared data is loaded');
    await sleep(300);
    await log();
    put(R6, folderCsv(HALL, three.concat(['Room 4 - VAV-4', 'Room 5 - VAV-5', 'Room 6 - VAV-6', 'Room 7 - VAV-7'])), Date.UTC(2026, 11, 23, 5));
    await P(S).evaluate(() => window.dispatchEvent(new Event('focus')));
    await P(S).waitForFunction((n) => window.__log.some((x) => x === 'pl:' + n), R6);
    check(true, 'a window focus while the view is visible reads the new file');
    await sleep(500);
    await log();
    put(R7, folderCsv(HALL, three.concat(['Room 4 - VAV-4', 'Room 5 - VAV-5', 'Room 6 - VAV-6', 'Room 7 - VAV-7', 'Room 8 - VAV-8'])), Date.UTC(2026, 11, 23, 6));
    await P(S).evaluate(() => (document.getElementById('view-equipcheck').style.display = 'none'));
    await P(S).evaluate(() => window.dispatchEvent(new Event('focus')));
    await sleep(500);
    check((await log()).length === 0, 'a window focus while another view is shown reads nothing');
    await P(S).evaluate(() => (document.getElementById('view-equipcheck').style.display = ''));
    await P(S).evaluate(() => ecOpenPage());
    await P(S).waitForFunction((n) => window.__log.some((x) => x === 'pl:' + n), R7);
    check(true, 'opening the view reads the new file');
    await sleep(500);
    await log();
    put(R8, folderCsv(HALL, three.concat(['Room 4 - VAV-4'])), Date.UTC(2026, 11, 23, 7));
    await P(S).click('#ec-import');
    await P(S).click('#ec-folder');
    await P(S).waitForFunction((n) => window.__log.some((x) => x === 'pl:' + n), R8);
    check(true, 'the Import menu entry Trend zip folder reads the new file');
    await sleep(500);
    await log();
    await P(S).evaluate((pid) => vcLoadFromFolderFor(pid), String(PID_B)); // the person looks at project B
    await P(S).waitForFunction((k) => { const s = DB.get(k, null); return !!s && Object.keys(s.buildings).length > 0; }, KEY_B);
    const bStore = await store(KEY_B);
    check(Object.keys(bStore.buildings).join() === LIBRARY && bStore.buildings[LIBRARY].reports[0].fileName === R_FOREIGN, 'a project change runs the folder check: project B loads its own building from the file of project B');
    check(new RegExp(HALL + ' is not a building of this project: not loaded').test(await details()), 'the files of project A are listed with the reason');
    check(S.pageErrors.length === 0 && S.errors.length === 0, 'no console or page error in the folder run (' + S.pageErrors.concat(S.errors).slice(0, 3).join(' | ') + ')');
  } finally {
    await S.close();
    await new Promise((resolve) => readerServer.close(resolve));
    TMP.rmTmp(folderDir);
  }
}

(async () => {
  const srv = await lib.startServer(REPO);
  try {
    await main(srv);
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
  }
  console.log('[vav check folder] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
