// tools/test-equipment-check-import.js - the Import menu of the "Equipment Check" page (part 2): point list reports, the panel "Saved reports" (list, delete asks
// first, the last report keeps the trend results and the date), the panel "Program update date", two buildings in one file, a saved key that changes while
// the files are read, and ONE importer of trend zips (one pick stores the samples for the graphs AND the results of the boxes; no second reader).
// (Moved from the old VAV Check page test: the page is gone, these functions stay.)
// Real headless Chromium, the real site files, SYNTHETIC reports and zips made at run time (made-up building and box names).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-equipment-check-import.js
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
const HALL = 'Synth Hall'; // a building of project A (the section seed)
const LOC = '/Test District/' + HALL + '/Wing A';
const PROGRAMS = ['Room 1 - VAV-1', 'Room 2 - VAV-2', 'Room 3 - VAV-3'];

function reportText(over) {
  const rows = [];
  PROGRAMS.forEach((program) => rows.push(...F.boxRows(LOC, program, over && over[program] ? over[program] : undefined)));
  return F.csvText(rows);
}
function matrix() {
  const rows = PROGRAMS.map((p) => ({ id: HALL + '||' + p, building: HALL, equipName: p, category: 'vav', bacnetLocation: LOC }));
  return { rows, importedAt: '2026-12-01T00:00:00.000Z', buildings: [HALL] };
}

async function main(srv) {
  const dir = TMP.mkTmpDir('equipment-check-import-');
  const f1 = path.join(dir, 'report1700000000000.csv');
  const f2 = path.join(dir, 'report1700000900000.csv');
  const f1copy = path.join(dir, 'copy of the first report.csv');
  const notReport = path.join(dir, 'other.csv');
  fs.writeFileSync(f1, reportText({ 'Room 3 - VAV-3': { 'Air Flow|BAV': '100.0 ' } }));
  fs.writeFileSync(f2, reportText({ 'Room 3 - VAV-3': { 'Heating Valve|BAO': '0.0 %' } }));
  fs.writeFileSync(f1copy, reportText({ 'Room 3 - VAV-3': { 'Air Flow|BAV': '100.0 ' } }));
  fs.writeFileSync(notReport, 'a,b\n1,2\n');
  const backup = seed.buildBackup();
  backup['en_eqmatrix_' + PID] = matrix();
  const S = await lib.openApp('equipment-check-import', REPO, srv.base);
  try {
    P(S).setDefaultTimeout(15000);
    await S.restore(backup);
    await c.enter(S);
    const cdp = await S.ctx.newCDPSession(P(S));
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
    await P(S).setViewportSize({ width: 1920, height: 930 });
    await P(S).click('[data-sidebar-id="equipcheck"]');
    await P(S).waitForSelector('#ec-count');
    const msg = () => P(S).evaluate(() => (document.getElementById('ec-msg') || {}).textContent || '');
    const stored = () => P(S).evaluate((k) => DB.get(k, null), KEY);

    console.log('[the Import menu]');
    await P(S).click('#ec-import');
    const menu = await P(S).innerText('#ec-drop');
    check(/Trend zip files/.test(menu) && /Point list report/.test(menu) && /Program update date/.test(menu) && /Saved reports/.test(menu) && /Zip folder panel/.test(menu), 'the Import menu has the zips, the point list report, the program update date, the saved reports and the zip folder panel');
    await P(S).click('#ec-import');

    console.log('[import point list reports]');
    await P(S).setInputFiles('#ec-file-points', f1);
    await P(S).waitForFunction(() => /1 file read\./.test((document.querySelector('.ec-msg') || {}).textContent || ''));
    check((await msg()).indexOf('1 file read. Reports saved for 3 boxes.') >= 0, 'the line says what was saved: ' + (await msg()));
    check(((await stored()).buildings[HALL].reports || []).length === 1, 'the report is saved in ' + KEY);
    await P(S).setInputFiles('#ec-file-points', f2);
    await P(S).waitForFunction((k) => ((DB.get(k, null) || { buildings: {} }).buildings['Synth Hall'] || { reports: [] }).reports.length === 2, KEY);
    check(true, 'a second report adds up');
    await P(S).setInputFiles('#ec-file-points', f1copy);
    await P(S).waitForFunction(() => /not used/.test((document.querySelector('.ec-msg') || {}).textContent || ''));
    check(((await stored()).buildings[HALL].reports || []).length === 2 && /Reports saved for 0 boxes\. 1 file not used\./.test(await msg()), 'the same report twice counts once and is counted as not used: ' + (await msg()));
    await P(S).setInputFiles('#ec-file-points', notReport);
    await P(S).waitForFunction(() => /not used/.test((document.querySelector('.ec-msg') || {}).textContent || ''));
    check(((await stored()).buildings[HALL].reports || []).length === 2, 'a file that is not a point list report is not saved');

    console.log('[Saved reports: list, delete asks first]');
    await P(S).click('#ec-import');
    await P(S).click('#ec-reports-open');
    const panel = await P(S).innerText('#ec-tools');
    check(/Saved reports/.test(panel) && /report1700000000000\.csv/.test(panel) && /report1700000900000\.csv/.test(panel) && (await P(S).locator('#ec-tools button[data-ec-act="delete-report"]').count()) === 2, 'the panel lists each saved report with its building, time, file and a Delete button');
    let dialogs = 0;
    let dialogText = '';
    P(S).once('dialog', async (d) => { dialogs++; dialogText = d.message(); await d.dismiss(); });
    await P(S).click('#ec-tools button[data-ec-act="delete-report"] >> nth=0');
    await sleep(300);
    check(dialogs === 1 && ((await stored()).buildings[HALL].reports || []).length === 2, 'Delete asked, and Cancel kept both reports');
    check(/Kept: the trend results and the program update date of the building/.test(dialogText), 'the question says what is kept: ' + dialogText.replace(/\n/g, ' / '));

    console.log('[Program update date]');
    await P(S).click('#ec-import');
    await P(S).click('#ec-since-open');
    check(await P(S).evaluate(() => !!document.getElementById('ec-since-0') && /Program update date/.test(document.getElementById('ec-tools').innerText)), 'the panel has a date input for the building');
    check(/Set it before the trend zips are read/.test(await P(S).innerText('#ec-tools')), 'an empty date says what to do');
    await P(S).evaluate(() => { const el = document.getElementById('ec-since-0'); el.value = '2026-12-22T00:30'; el.dispatchEvent(new Event('change', { bubbles: true })); });
    await P(S).waitForFunction((k) => ((DB.get(k, null).buildings['Synth Hall'] || {}).programUpdatedAt || 0) > 0, KEY);
    check((await stored()).buildings[HALL].programUpdatedAt === new Date(2026, 11, 22, 0, 30).getTime() && (await stored()).buildings[HALL].reports.length === 2, 'the date is saved with the building and the reports stay');
    await P(S).waitForFunction(() => /Program update date of Synth Hall: Dec 22/.test((document.getElementById('ec-msg') || {}).textContent || '')).catch(() => {}); // the line is drawn after the save and the redraw: under load it comes later than the stored value
    check(/Program update date of Synth Hall: Dec 22/.test(await msg()), 'the page says what was saved: ' + (await msg()));
    await P(S).evaluate(() => { const el = document.getElementById('ec-since-0'); el.value = '0002-12-22T01:00'; el.dispatchEvent(new Event('change', { bubbles: true })); });
    await sleep(300);
    check((await stored()).buildings[HALL].programUpdatedAt === new Date(2026, 11, 22, 0, 30).getTime(), 'a year that is still being typed (0002) is not saved');

    console.log('[one importer of trend zips]');
    let jszipPath = '';
    try { jszipPath = require.resolve('jszip/dist/jszip.min.js'); } catch (e) { jszipPath = ''; }
    check(await P(S).evaluate(() => typeof vcImportTrendZipsFor === 'undefined' && typeof vcImportZipsFor === 'function'), 'there is one zip importer function (vcImportZipsFor); the old box-results-only reader is gone');
    if (!jszipPath) {
      console.log('  INFO jszip is not installed here (set NODE_PATH): the trend zip part is not verified');
    } else {
      const JSZip = require('jszip');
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
      const zipFile = path.join(dir, 'Room 3 - VAV-3 - CxCSV.zip');
      fs.writeFileSync(zipFile, await zip.generateAsync({ type: 'nodebuffer' }));
      await P(S).addScriptTag({ path: jszipPath });
      await P(S).setInputFiles('#ec-file-zips', zipFile);
      await P(S).waitForFunction(() => /trend zip.* read/.test((vcFolderStatus() || {}).line || ''), null, { timeout: 60000 });
      const line = await P(S).evaluate(() => vcFolderStatus().line);
      check(/1 trend zip read\. Results saved for 1 box\./.test(line), 'one pick: the zip is read once and the result of the box is saved: ' + line);
      const trend = await P(S).evaluate((k) => { const e = DB.get(k, null).buildings['Synth Hall']; return { keys: Object.keys(e.trends || {}), text: JSON.stringify(e.trends) }; }, KEY);
      check(trend.keys.length === 1 && /Room 3 - VAV-3/.test(trend.keys[0]) && !/"t":\[/.test(trend.text), 'only the result of the matched box is saved there, no samples: ' + trend.keys.join(','));
      await P(S).waitForFunction(() => { const d = ecState().data; return !!d && !!d.graph && d.graph.points.some((p) => /Room 3 - VAV-3/.test(p.unitLabel || '') && p.t && p.t.length); }, null, { timeout: 30000 });
      check(true, 'the SAME pick stored the samples for the graph of the box');
      const samples = await P(S).evaluate(() => { const d = ecState().data; return d.graph.points.filter((p) => /Room 3 - VAV-3/.test(p.unitLabel || '') && p.t.length).map((p) => p.name).sort(); });
      check(samples.indexOf('Damper Position') >= 0 && samples.indexOf('Flow Input') >= 0, 'the points of the zip are in the graph: ' + samples.join(', '));
      await P(S).setInputFiles('#ec-file-zips', zipFile);
      await sleep(1500);
      const again = await P(S).evaluate(() => vcFolderStatus().line);
      check(!/Results saved for [2-9]/.test(again), 'the same zip again saves nothing new: ' + again);
      // the folder check that follows the pick has a line of its own: the result of the picked file stays on the page
      const both = await P(S).evaluate(async () => {
        const real = window.vcImportZipsFor;
        window.vcImportZipsFor = async () => ({ line: 'Folder checked 1:00 PM: 1 trend zip read. 1 file not used.', lines: ['bad.zip: no path in the file.'] });
        const input = document.getElementById('ec-file-zips');
        const list = new DataTransfer();
        list.items.add(new File(['x'], 'bad.zip'));
        input.files = list.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 1500));
        window.vcImportZipsFor = real;
        return (document.getElementById('ec-msg') || {}).textContent || '';
      });
      check(both === 'Picked files read 1:00 PM: 1 trend zip read. 1 file not used. bad.zip: no path in the file.', 'a picked file that is not used is named with its reason: ' + both);
    }

    console.log('[Saved reports: the last report keeps the trend results and the date]');
    {
      const before = await P(S).evaluate((k) => { const e = DB.get(k, null).buildings['Synth Hall']; return { reports: e.reports.length, trends: Object.keys(e.trends || {}).length, since: e.programUpdatedAt }; }, KEY);
      await P(S).click('#ec-import');
      await P(S).click('#ec-reports-open');
      P(S).once('dialog', async (d) => { await d.accept(); });
      await P(S).click('#ec-tools button[data-ec-act="delete-report"] >> nth=0');
      await P(S).waitForFunction((k) => DB.get(k, null).buildings['Synth Hall'].reports.length === 1, KEY);
      await P(S).waitForFunction(() => /^Deleted /.test((document.getElementById('ec-msg') || {}).textContent || ''));
      check(/Deleted report\d+\.csv\. The trend results and the program update date are kept\./.test(await msg()), 'the page says what is kept: ' + (await msg()));
      let lastText = '';
      P(S).once('dialog', async (d) => { lastText = d.message(); await d.accept(); });
      await P(S).click('#ec-tools button[data-ec-act="delete-report"] >> nth=0');
      await P(S).waitForFunction((k) => DB.get(k, null).buildings['Synth Hall'].reports.length === 0, KEY);
      const after = await P(S).evaluate((k) => { const e = DB.get(k, null).buildings['Synth Hall']; return { reports: e.reports.length, trends: Object.keys(e.trends || {}).length, since: e.programUpdatedAt }; }, KEY);
      check(/last report of the building/.test(lastText), 'the question for the last report says so: ' + lastText.replace(/\n/g, ' / '));
      check(after.reports === 0 && after.trends === before.trends && after.since === before.since, 'the trend results and the update date are kept: ' + JSON.stringify(after));
      await P(S).setInputFiles('#ec-file-points', f1);
      await P(S).waitForFunction((k) => DB.get(k, null).buildings['Synth Hall'].reports.length === 1, KEY);
      check((await P(S).evaluate((k) => Object.keys(DB.get(k, null).buildings['Synth Hall'].trends || {}).length, KEY)) === before.trends, 'a point list report imported again finds the saved trend results');
    }

    console.log('[two buildings in one file]');
    const twoRows = [...F.boxRows('/Test District/Building One/Wing A', 'Room 1 - VAV-1'), ...F.boxRows('/Test District/Building One/Wing A', 'Room 2 - VAV-2'), ...F.boxRows('/Test District/Building Two/Wing A', 'Room 3 - VAV-3')];
    const f3 = path.join(dir, 'report1700001800000.csv');
    fs.writeFileSync(f3, F.csvText(twoRows));
    await P(S).setInputFiles('#ec-file-points', f3);
    await P(S).waitForFunction((k) => Object.keys(DB.get(k, null).buildings).length >= 3, KEY);
    check(Object.keys((await stored()).buildings).sort().join('|') === 'Building One|Building Two|' + HALL, 'one report per building is saved: ' + Object.keys((await stored()).buildings).join(', '));
    check(/1 file read\. Reports saved for 3 boxes\./.test(await msg()), 'the line counts the boxes of both buildings: ' + (await msg()));

    console.log('[the saved key changes while the files are read]');
    const stored4 = await P(S).evaluate(async ({ key, text, other }) => {
      const parsed = csvParseText(other);
      const item = VavCheck.readReport(parsed, emDetectColMap(parsed[0])).buildings[0];
      const synced = VavCheck.addReport(DB.get(key, null), 'Synced Building', VavCheck.finishReport(item, 'report1700002700000.csv', 0, 'other user', 1)).store;
      const file = new File([text], 'report1700003600000.csv');
      file.text = async () => { await DB.set(key, synced); return text; }; // a change that arrives while the file is read
      await vcImportFilesFor(String(key.replace('en_bas_vavcheck_', '')), [file]);
      return DB.get(key, null);
    }, { key: KEY, text: F.csvText(F.boxRows('/Test District/Building Three/Wing A', 'Room 1 - VAV-1')), other: F.csvText(F.boxRows('/Test District/Synced Building/Wing A', 'Room 9 - VAV-9')) });
    check(Object.keys(stored4.buildings).sort().join('|') === 'Building One|Building Three|Building Two|Synced Building|' + HALL, 'the synced change is kept and the new report is added: ' + Object.keys(stored4.buildings).join('|'));

    check(S.pageErrors.length === 0 && S.errors.length === 0, 'no console or page error (' + S.pageErrors.concat(S.errors).slice(0, 3).join(' | ') + ')');
  } finally {
    await S.close();
    TMP.rmTmp(dir);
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
  console.log('[equipment check import] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
