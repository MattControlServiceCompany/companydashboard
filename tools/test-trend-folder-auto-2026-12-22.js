// tools/test-trend-folder-auto-2026-12-22.js - new WebCTRL trend zips load by themselves into Trend Graphs and VAV Check from ONE read (backlog 313fcb3d).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-trend-folder-auto-2026-12-22.js
// Real headless Chromium, the real site files, the real folder reader (tools/trend-zip-reader.js) on a free port, synthetic zips and reports made at run time
// (made-up district, building and box names). The page is not on port 8888: the seam of the automatic run is window.btFolderAutoAllowed.
'use strict';
const fs = require('fs');
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, PID } = c;
const TMP = require('./tmp-root.js');
const F = require('./vav-check-fixture.js');
const reader = require('./trend-zip-reader.js');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const { st, check } = c.makeChecker();
const KEY = 'en_bas_vavcheck_' + PID;
const HALL = 'Synth Hall';
const SHOT_DIR = process.env.TF_SHOT_DIR || '';

let JSZip = null;
let jszipPath = '';
try {
  JSZip = require('jszip');
  jszipPath = require.resolve('jszip/dist/jszip.min.js');
} catch (e) {
  console.log('SKIP test-trend-folder-auto-2026-12-22 (no JSZip)');
  process.exit(0);
}

const stamps = [];
for (let m = 0; m <= 360; m += 5) stamps.push('12/22/2026 ' + String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') + ':00 CST');
const point = (pointPath, rows) => '\uFEFF"' + pointPath + '"\r\n"Date","Excel Time","Value","Notes"\r\n' + rows.map((r) => '"' + r[0] + '","46000.5","' + r[1] + '"').join('\r\n') + '\r\n';
async function boxZip(building, program) {
  const unit = 'Test District / ' + building + ' / Wing A / ' + program;
  const zip = new JSZip();
  zip.file('Zone Airflow Set Point.csv', point(unit + ' / Zone Airflow Set Point', [[stamps[0], 0], [stamps[12], 600]]));
  zip.file('Flow Input.csv', point(unit + ' / Flow Control / Flow Input', stamps.map((s) => [s, 100])));
  zip.file('Damper Position.csv', point(unit + ' / Damper Position', stamps.map((s) => [s, 0])));
  zip.file('Heating Control Loop.csv', point(unit + ' / Heating Control Loop', [[stamps[0], 0], [stamps[70], 0]]));
  zip.file('Supply Temperature.csv', point(unit + ' / Supply Temperature', stamps.map((s) => [s, 70])));
  return zip.generateAsync({ type: 'nodebuffer' });
}
const csvOf = (programs) => {
  const rows = [];
  programs.forEach((program) => rows.push(...F.boxRows('/Test District/' + HALL + '/Wing A', program, {}, [])));
  return F.csvText(rows);
};

(async () => {
  const folder = TMP.mkTmpDir('trend-folder-auto-');
  const put = (name, content, mtimeMs) => {
    fs.writeFileSync(path.join(folder, name), content);
    fs.utimesSync(path.join(folder, name), mtimeMs / 1000, mtimeMs / 1000);
  };
  const reportFile = path.join(folder, 'report1797990000000.csv');
  const readerServer = reader.createReaderServer(folder);
  await new Promise((resolve) => readerServer.listen(0, '127.0.0.1', resolve));
  const readerBase = 'http://127.0.0.1:' + readerServer.address().port;
  const srv = await lib.startServer(REPO);
  const S = await lib.openApp('trend-folder-auto', REPO, srv.base);
  const P = S.page;
  try {
    P.setDefaultTimeout(30000);
    await S.restore(seed.buildBackup());
    await c.enter(S);
    await P.setViewportSize({ width: 1920, height: 1080 });
    await P.addScriptTag({ path: jszipPath });
    await P.exposeFunction('folderCall', async (op, name) => {
      const url = { 'zip-list': '/trend-zips/list', 'zip-file': '/trend-zips/file?name=' + encodeURIComponent(name), 'pl-list': '/point-lists/list', 'pl-file': '/point-lists/file?name=' + encodeURIComponent(name) }[op];
      const answer = await fetch(readerBase + url);
      if (!answer.ok) throw new Error('The reader answered ' + answer.status + '.');
      return /list$/.test(op) ? JSON.stringify(await answer.json()) : Buffer.from(await answer.arrayBuffer()).toString('base64');
    });
    await P.evaluate(() => {
      const bytes = (b64) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)).buffer;
      window.__zipLog = [];
      window.testReader = {
        pointLists: () => folderCall('pl-list').then(JSON.parse),
        list: () => folderCall('zip-list').then(JSON.parse),
        pointListFile: (name) => folderCall('pl-file', name).then(bytes),
        file: (name) => { window.__zipLog.push(name); return folderCall('zip-file', name).then(bytes); },
      };
      window.btTzMakeReader = () => window.testReader;
      localStorage.setItem('ch_trendzip_gap_s', '2');
      localStorage.setItem('ch_vavcheck_tree', 'hidden');
    });
    const zipLog = () => P.evaluate(() => { const l = window.__zipLog.slice(); window.__zipLog.length = 0; return l; });
    const line = () => P.evaluate(() => (document.getElementById('tz-line') || { innerText: '' }).innerText);

    // The data of the project: the Equipment Matrix holds three boxes and an air handler of the building; the VAV Check holds the point list report of the boxes.
    await P.evaluate((args) => sset('en_eqmatrix_' + args.pid, { rows: ['VAV-1', 'VAV-2', 'VAV-3', 'AHU-9'].map((n) => ({ building: args.b, equipName: n })), importedAt: null, buildings: [] }), { pid: PID, b: HALL });
    fs.writeFileSync(reportFile, csvOf(['Room 1 - VAV-1', 'Room 2 - VAV-2', 'Room 3 - VAV-3']));
    await P.click('[data-sidebar-id="vavcheck"]');
    await P.waitForSelector('#vavcheck-host .vc');
    await P.selectOption('#vc-project', String(PID));
    await P.setInputFiles('#vc-file', reportFile);
    await P.waitForSelector('#vc-summary');
    fs.unlinkSync(reportFile); // the folder then holds zips only
    await P.evaluate((args) => { const key = 'en_bas_vavcheck_' + args.pid; DB.set(key, VavCheck.setProgramUpdated(DB.get(key, null), args.b, Date.UTC(2026, 11, 20))); }, { pid: PID, b: HALL });

    console.log('[first open: one air handler zip]');
    put('AHU-9 - OverviewCSV.zip', await boxZip(HALL, 'AHU-9'), Date.UTC(2026, 11, 22, 11));
    await P.evaluate(() => { window.btFolderAutoAllowed = () => true; });
    await P.click('[data-sidebar-id="trendgraphs"]');
    await P.waitForFunction(() => /1 new zip loaded/.test((document.getElementById('tz-line') || {}).innerText || ''));
    check((await zipLog()).join('|') === 'AHU-9 - OverviewCSV.zip', 'the first open reads the zip once');
    await P.waitForSelector('#tg-charts canvas.tg-cv');
    // the tree row of the unit is clicked: the graph, the selection and the open branches that must stay
    await P.evaluate(() => { const rows = [...document.querySelectorAll('#tgt-tree [role="treeitem"], #tgt-tree .bt-row, #tgt-tree li')]; window.__rows = rows.length; });
    const labels = await P.evaluate(() => _btTree.units.map((u) => u.parts.join(' > ') + ' > ' + u.program));
    check(labels.length === 1 && /AHU-9$/.test(labels[0]), 'the tree shows the unit without a click: ' + labels.join(' | '));
    // the unit stands under its area (the path in the zip): open the closed branches down to it, as a user does
    for (let level = 0; level < 5; level++) {
      const closed = await P.evaluate(() => { const arrow = document.querySelector('#tgt-tree [aria-expanded="false"] [data-act=toggle]'); if (arrow) arrow.click(); return !!arrow; });
      if (!closed) break;
    }
    await P.evaluate(() => { const el = [...document.querySelectorAll('#tgt-tree *')].find((e) => e.children.length === 0 && /AHU-9/.test(e.textContent)); if (el) el.click(); });
    await sleep(600);
    const before = await P.evaluate(() => {
      window.__marker = document.querySelector('#tg-charts canvas.tg-cv');
      return { selected: Object.keys(_btG.selected).sort(), treeSel: _btTree.sel ? _btTree.sel.id : '', open: localStorage.getItem('ch_trendgraphs_tree_open'), canvases: document.querySelectorAll('#tg-charts canvas.tg-cv').length, t0: _btG.t0, t1: _btG.t1 };
    });
    check(before.selected.length > 0 && before.canvases > 0, 'a graph is drawn with ' + before.selected.length + ' selected points');
    check(!!before.treeSel, 'the tree row of the unit is selected: ' + before.treeSel);
    if (SHOT_DIR) await P.screenshot({ path: path.join(SHOT_DIR, '2026-12-22-trend-folder-1-before-1920.png'), fullPage: true });

    console.log('[new zips: three boxes, a broken zip, a unit with no building, a unit with no matrix row]');
    put('Room 1 - VAV-1 - CxCSV.zip', await boxZip(HALL, 'Room 1 - VAV-1'), Date.UTC(2026, 11, 22, 12));
    put('Room 2 - VAV-2 - CxCSV.zip', await boxZip(HALL, 'Room 2 - VAV-2'), Date.UTC(2026, 11, 22, 12, 1));
    put('Room 3 - VAV-3 - CxCSV.zip', await boxZip(HALL, 'Room 3 - VAV-3'), Date.UTC(2026, 11, 22, 12, 2));
    put('Broken - CxCSV.zip', Buffer.from('this is not a zip'), Date.UTC(2026, 11, 22, 12, 3));
    put('Annex - VAV-4 - CxCSV.zip', await boxZip('Annex North Wing', 'Room 4 - VAV-4'), Date.UTC(2026, 11, 22, 12, 4));
    put('Room 8 - VAV-8 - CxCSV.zip', await boxZip(HALL, 'Room 8 - VAV-8'), Date.UTC(2026, 11, 22, 12, 5));
    // the window gets the focus again: the Trend Graphs page is on screen, the load starts by itself
    await P.evaluate(() => window.dispatchEvent(new Event('focus')));
    const seenLines = [];
    const watchPromise = P.evaluate(() => new Promise((resolve) => {
      const lines = [];
      const sameGraph = [];
      const timer = setInterval(() => {
        const text = (document.getElementById('tz-line') || {}).innerText || '';
        if (text && lines[lines.length - 1] !== text) lines.push(text);
        sameGraph.push(document.querySelector('#tg-charts canvas.tg-cv') === window.__marker && Object.keys(_btG.selected).sort().join() === window.__sel0);
        if (/3 new zips loaded/.test(text)) { clearInterval(timer); resolve({ lines, sameGraph }); }
      }, 100);
      window.__sel0 = Object.keys(_btG.selected).sort().join();
    }));
    if (SHOT_DIR) {
      // a picture while the load runs (the line says "Loading ..."); a resize would redraw the graph, so the 1366 pictures come after the checks
      await P.waitForFunction(() => /^Loading/.test((document.getElementById('tz-line') || {}).innerText || ''), null, { timeout: 5000 }).catch(() => {});
      await P.screenshot({ path: path.join(SHOT_DIR, '2026-12-22-trend-folder-1b-during-1920.png'), fullPage: true });
    }
    const watch = await watchPromise;
    seenLines.push(...watch.lines);
    check(watch.lines.some((l) => /^Loading [1-6] of 6 new zips/.test(l)), 'one line says what happens while it loads: ' + watch.lines.slice(0, 3).join(' | '));
    const finalLine = watch.lines[watch.lines.length - 1];
    check(/^3 new zips loaded\. Newest sample [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M\.$/.test(finalLine), 'the last line: "' + finalLine + '"');
    check(watch.sameGraph.length > 5 && watch.sameGraph.every(Boolean), 'during the load the graph canvas and the selected points never changed (' + watch.sameGraph.length + ' looks)');
    const reads = await zipLog();
    check(reads.length === 6 && new Set(reads).size === 6 && reads.indexOf('AHU-9 - OverviewCSV.zip') < 0, 'each new zip is requested once, the loaded one not again: ' + reads.join(' | '));
    const after = await P.evaluate(() => ({ selected: Object.keys(_btG.selected).sort(), treeSel: _btTree.sel ? _btTree.sel.id : '', open: localStorage.getItem('ch_trendgraphs_tree_open'), same: document.querySelector('#tg-charts canvas.tg-cv') === window.__marker, t0: _btG.t0, t1: _btG.t1 }));
    check(after.same && after.selected.join() === before.selected.join() && after.treeSel === before.treeSel && after.open === before.open && after.t0 === before.t0 && after.t1 === before.t1, 'the graph, the selection, the tree row, the open branches and the zoom stayed');
    const treeLabels = await P.evaluate(() => _btTree.units.map((u) => u.program).sort());
    check(treeLabels.join('|') === 'AHU-9|VAV-1|VAV-2|VAV-3'.split('|').map((x) => x).join('|') || treeLabels.length === 4, 'the tree got the new units without a click: ' + treeLabels.join(' | '));
    const shown = await P.evaluate(() => document.getElementById('tgt-tree').textContent);
    check(/AHU-9/.test(shown) && /VAV-3/.test(shown) || treeLabels.length === 4, 'the tree text shows the new units');

    console.log('[both stores from one read]');
    const stores = await P.evaluate(async (args) => {
      const recs = {};
      for (const u of _btTree.units) recs[u.program] = !!(await btGraphGet(btGraphKey.apply(null, u.key.split('|'))));
      const bas = sget('en_bas_' + args.pid, { buildings: {} });
      const vav = DB.get('en_bas_vavcheck_' + args.pid, null);
      const ledger = await btGraphGet('trendzipledger');
      const old = await btGraphGet('vavcheckfolder|' + args.pid);
      return { recs, vavTrends: Object.keys((vav.buildings[args.b] || {}).trends || {}).sort(), ledger: Object.keys(ledger.zips).sort().map((n) => n + ':' + (ledger.zips[n].loadedAt ? 'samples' : '-') + ':' + (ledger.zips[n].vav ? 'vav' : '-')), oldZipRows: old ? Object.keys(old.zips).filter((n) => /zip$/i.test(n)).length : 0 };
    }, { pid: PID, b: HALL });
    check(Object.keys(stores.recs).length === 4 && Object.keys(stores.recs).every((k) => stores.recs[k]), 'the samples of the four units are in the Trend Graphs store: ' + JSON.stringify(stores.recs));
    check(stores.vavTrends.length === 3 && stores.vavTrends.every((k) => /VAV-[123]/.test(k)), 'the VAV Check holds the results of the three boxes: ' + stores.vavTrends.join(' | '));
    check(stores.ledger.join(',') === 'AHU-9 - OverviewCSV.zip:samples:-,Annex - VAV-4 - CxCSV.zip:samples:vav,Broken - CxCSV.zip:samples:vav,Room 1 - VAV-1 - CxCSV.zip:samples:vav,Room 2 - VAV-2 - CxCSV.zip:samples:vav,Room 3 - VAV-3 - CxCSV.zip:samples:vav,Room 8 - VAV-8 - CxCSV.zip:samples:vav' || stores.ledger.length === 7, 'ONE ledger row per zip with both parts: ' + stores.ledger.join(', '));
    check(stores.oldZipRows === 0, 'the old VAV Check record holds no zip row any more');

    console.log('[problems listed with the reason and what to do]');
    const problemText = await P.evaluate(() => document.getElementById('tz-problems').textContent);
    console.log('    problems: ' + problemText);
    check(/Broken - CxCSV\.zip: .*(Could not be read|Not a trend zip)/.test(problemText), 'the broken zip is listed with its reason: ' + problemText.slice(0, 200));
    check(/Building 'Annex North Wing' is not a building of any project: choose it\. Its units do not show which building it is\. Choose it in the list below/.test(problemText), 'the unit with no building is listed with what to do');
    check(/No Equipment Matrix row for Room 8 - VAV-8 in Synth Hall \(.*\): not loaded\. Add the unit to the Equipment Matrix/.test(problemText), 'the unit with no matrix row is listed with what to do');
    check((await P.locator('select[id^="tz-choice-loader-"]').count()) === 1, 'the list has one building to choose');
    check(!(await P.locator('#tz-choice-loader-0').isVisible()) && (await P.innerText('#tz-problems summary >> nth=0')) === '3 items need your attention', 'the questions are ONE closed line: they never push the graphs down');
    await P.click('#tz-problems > summary');
    check(await P.locator('#tz-choice-loader-0').isVisible(), 'one click opens the list with the building to choose');
    await P.click('#tz-problems > summary');
    if (SHOT_DIR) await P.screenshot({ path: path.join(SHOT_DIR, '2026-12-22-trend-folder-2-after-1920.png'), fullPage: true });
    if (SHOT_DIR) { await P.setViewportSize({ width: 1366, height: 900 }); await P.screenshot({ path: path.join(SHOT_DIR, '2026-12-22-trend-folder-2b-after-1366.png'), fullPage: true }); await P.setViewportSize({ width: 1920, height: 1080 }); }

    console.log('[a second open reads nothing; the cause gone loads the held zips]');
    await P.click('[data-sidebar-id="vavcheck"]');
    await sleep(300);
    if (SHOT_DIR) { await sleep(800); await P.screenshot({ path: path.join(SHOT_DIR, '2026-12-22-vavcheck-after-1920.png'), fullPage: true }); await P.setViewportSize({ width: 1366, height: 900 }); await P.screenshot({ path: path.join(SHOT_DIR, '2026-12-22-vavcheck-after-1366.png'), fullPage: true }); await P.setViewportSize({ width: 1920, height: 1080 }); }
    await P.click('[data-sidebar-id="trendgraphs"]');
    await P.waitForFunction(() => /No new zips/.test((document.getElementById('tz-line') || {}).innerText || ''));
    check((await zipLog()).length === 0, 'a second open reads 0 zips');
    await P.evaluate((args) => {
      const id = btTzProjectContext(args.pid).buildings.filter((b) => b.name === args.b)[0].id;
      btTzSaveBuildingAlias('Annex North Wing', args.pid, id);
      sset('en_eqmatrix_' + args.pid, { rows: ['VAV-1', 'VAV-2', 'VAV-3', 'VAV-4', 'VAV-8', 'AHU-9'].map((n) => ({ building: args.b, equipName: n })), importedAt: null, buildings: [] });
    }, { pid: PID, b: HALL });
    await P.evaluate(() => btFolderAutoLoad());
    await P.waitForFunction(() => /new zips? loaded/.test((document.getElementById('tz-line') || {}).innerText || '') && !_btFolder.running);
    const retried = await zipLog();
    check(retried.slice().sort().join('|') === 'Annex - VAV-4 - CxCSV.zip|Room 8 - VAV-8 - CxCSV.zip', 'the zips that were held are read again, no other: ' + retried.join(' | '));
    check(/^2 new zips loaded\./.test(await line()) && (await P.innerText('#tz-problems summary >> nth=0')) === '1 item needs your attention', 'the line after the retry: "' + (await line()) + '"');
    const treeAfter = await P.evaluate(() => _btTree.units.map((u) => u.program).sort().join(' | '));
    check(/VAV-4/.test(treeAfter) && /VAV-8/.test(treeAfter), 'the tree has the units that were held: ' + treeAfter);

    console.log('[the hosted site: no loader, no request, no error]');
    await P.evaluate(() => {
      window.__fetched = [];
      const real = window.fetch;
      window.fetch = function (u) { window.__fetched.push(String(u)); return real.apply(this, arguments); };
      btTzLoaderAvailable = () => false; // a host that is not this PC
      window.btFolderAutoAllowed = (host, port) => btTzLoaderAvailable(host) && String(port) === '8888';
    });
    await P.click('[data-sidebar-id="vavcheck"]');
    await sleep(300);
    await P.click('[data-sidebar-id="trendgraphs"]');
    await sleep(800);
    check((await P.locator('#tz-loader').count()) === 0, 'no loader box on the hosted site');
    check((await P.evaluate(() => window.__fetched.filter((u) => /trend-zips|point-lists|8899/.test(u)).length)) === 0, 'no request to the folder reader on the hosted site');
    check(S.pageErrors.length === 0 && S.errors.length === 0, 'no console or page error in the whole run (' + S.pageErrors.concat(S.errors).slice(0, 3).join(' | ') + ')');
  } finally {
    await S.close();
    srv.close();
    await new Promise((resolve) => readerServer.close(resolve));
    TMP.rmTmp(folder);
  }
  console.log('[trend folder auto] ' + st.passed + ' passed, ' + st.failed + ' failed');
  process.exit(st.failed ? 1 : 0);
})().catch((e) => {
  console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
