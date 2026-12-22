// tools/test-vav-check-page.js - the "VAV Check" sidebar page (app/vav-check-page.js): import a point list report, the summary line,
// the box list, filters, the box detail, reports that add up, the same report twice, delete (asks first), the saved key and its size,
// and a page that writes nothing when it is only opened. Real headless Chromium, the real site files, synthetic reports made at run time.
// Optional real-file look (never committed): VAV_REAL_FILE=<a real point list report .csv> VAV_SHOT_DIR=<folder> saves screenshots at 1920 and 1366
// and prints the DOM checks (no overflow, no sideways scroll).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-vav-check-page.js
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
const REAL = process.env.VAV_REAL_FILE || '';
const SHOT_DIR = process.env.VAV_SHOT_DIR || '';

function fileText(boxes) {
  const rows = [];
  Object.keys(boxes).forEach((program, i) => rows.push(...F.boxRows(i % 2 ? F.LOC_B : F.LOC_A, program, boxes[program].over, boxes[program].locked)));
  return F.csvText(rows);
}

async function main(srv) {
  const dir = TMP.mkTmpDir('vav-check-page-');
  // report 1: heating; VAV-3 is off its airflow setpoint; FPB-1 has no network, loop or mode points
  const fpbOver = { 'Network Point Read Error|BALM': null, 'Zone Htg PID|BPID': null, 'Zone Clg PID|BPID': null };
  const heating = { 'Room 1 - VAV-1': {}, 'Room 2 - VAV-2': {}, 'Room 3 - VAV-3': { over: { 'Air Flow|BAV': '100.0 ' } }, 'Room 4 - VAV-4': {}, 'Room 5 - FPB-1': { over: fpbOver }, 'Room 6 - FPB-2': { over: fpbOver } };
  // report 2, later: the same boxes with the valve closed and the supply air at the source temperature
  const cooling = {};
  Object.keys(heating).forEach((k) => (cooling[k] = { over: Object.assign({}, heating[k].over, { 'Heating Valve|BAO': '0.0 %', 'Supply Temperature|BAI': '66.0 F ' }) }));
  const f1 = path.join(dir, 'report1700000000000.csv');
  const f2 = path.join(dir, 'report1700000900000.csv');
  const f1copy = path.join(dir, 'copy of the first report.csv');
  fs.writeFileSync(f1, fileText(heating));
  fs.writeFileSync(f2, fileText(cooling));
  fs.writeFileSync(f1copy, fileText(heating));
  const notReport = path.join(dir, 'other.csv');
  fs.writeFileSync(notReport, 'a,b\n1,2\n');

  const S = await lib.openApp('vav-check-page', REPO, srv.base);
  try {
    P(S).setDefaultTimeout(15000);
    await S.restore(seed.buildBackup());
    await c.enter(S);
    const cdp = await S.ctx.newCDPSession(P(S));
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
    await P(S).setViewportSize({ width: 1920, height: 1080 });

    console.log('[sidebar and empty page]');
    check(await P(S).evaluate(() => !!document.querySelector('[data-sidebar-id="vavcheck"]')), 'the sidebar has VAV Check');
    const writesBefore = await P(S).evaluate(() => (window.DB && DB.getQueueDepth ? DB.getQueueDepth() : 0));
    await P(S).click('[data-sidebar-id="vavcheck"]');
    await P(S).waitForSelector('#vavcheck-host .vc');
    check(await P(S).evaluate(() => document.getElementById('view-vavcheck').classList.contains('active') || getComputedStyle(document.getElementById('view-vavcheck')).display !== 'none'), 'the VAV Check page is shown');
    check(/No VAV Check report is saved/.test(await P(S).innerText('#vavcheck-host')), 'the empty page says that no report is saved');
    check((await P(S).evaluate(() => DB.get('en_bas_vavcheck_' + document.getElementById('vc-project').value, null))) === null, 'opening the page wrote nothing');
    check((await P(S).evaluate(() => (window.DB && DB.getQueueDepth ? DB.getQueueDepth() : 0))) === writesBefore, 'opening the page queued no write');

    console.log('[import]');
    await P(S).selectOption('#vc-project', String(PID));
    await P(S).setInputFiles('#vc-file', f1);
    await P(S).waitForSelector('#vc-summary');
    let sum = await P(S).innerText('#vc-summary');
    check(sum === '6 boxes (4 VAV, 2 FPB): 0 pass, 1 need attention, 5 not fully tested', 'summary line after the first report: "' + sum + '"');
    check((await P(S).innerText('#vc-msg')) === '1 file read. Reports saved for 6 boxes.', 'the message is one short line: ' + (await P(S).innerText('#vc-msg')));
    check((await P(S).evaluate(() => { const d = document.getElementById('vc-msg-details'); return !!d && !d.open; })), 'the list of files is a closed details element');
    const fileLine = await P(S).evaluate(() => document.getElementById('vc-msg-details').textContent);
    check(/saved 6 boxes of Test Building/.test(fileLine) && /from file name/.test(fileLine), 'the closed list says what was saved and where the report time comes from: ' + fileLine);
    let first = await P(S).evaluate(() => document.querySelector('#vc-table tbody tr.vc-row .vc-tag').textContent);
    check(first === 'Room 3 - VAV-3', 'the Box column shows the room and tag, and the failing box is first in its area: ' + first);
    const headers = await P(S).evaluate(() => [...document.querySelectorAll('#vc-table tbody tr.vc-group')].map((r) => r.textContent.trim()));
    check(headers.join(' | ') === 'Wing A: 3 boxes, 1 need attention | Wing B: 3 boxes, 0 need attention', 'one group header per area with its counts: ' + headers.join(' | '));
    const order = await P(S).evaluate(() => [...document.querySelectorAll('#vc-table tbody tr.vc-row .vc-tag, #vc-table tbody tr.vc-group')].map((r) => r.textContent.trim().replace(/Look at:.*/, '')));
    check(order.join('|').startsWith('Wing A: 3 boxes, 1 need attention|Room 3 - VAV-3|Room 5 - FPB-1|Room 1 - VAV-1|Wing B'), 'the area header comes before its boxes, attention first, then natural tag order: ' + order.join('|'));
    const head = await P(S).evaluate(() => ({
      cols: document.querySelectorAll('#vc-table colgroup col').length,
      top: [...document.querySelectorAll('#vc-table thead tr:first-child th')].map((th) => th.textContent.trim() + ':' + (th.colSpan || 1) + ':' + (th.rowSpan || 1)),
      second: [...document.querySelectorAll('#vc-table thead tr:nth-child(2) th')].map((th) => th.textContent.trim()),
    }));
    check(head.cols === 17, 'the table has 17 columns (Box, Result, 10 checks, 5 trend proofs): ' + head.cols);
    check(head.top.join('|') === 'Box:1:2|Result:1:2|Point list report:10:1|Trends:5:1', 'two-level header: ' + head.top.join('|'));
    check(head.second.join('|') === 'Room|Points|Network|Airflow|Discharge|Valve|Range|Loops|Alarms|CO2|Airflow|Heating|Hot air|Room|Damper', 'the second header row: ' + head.second.join('|'));
    const noTrend = await P(S).evaluate(() => [...document.querySelectorAll('#vc-table tbody tr.vc-row')].every((r) => { const c = r.lastElementChild; return c.colSpan === 5 && c.textContent.trim() === 'No trend zip'; }));
    check(noTrend, 'a box without a trend zip has one cell over the five trend columns: No trend zip');
    check((await P(S).evaluate(() => document.querySelector('#vc-location option').textContent)) === 'All areas', 'the area filter says All areas');
    check(/trend zips/.test(await P(S).innerText('#view-vavcheck .pg-hdr')), 'the page subtitle names both sources');
    check(/^Set this before you import trend zips\. Without it the proofs use all samples\.$/.test(await P(S).innerText('.vc-since .vc-sub')), 'the empty update date says what to do: ' + (await P(S).innerText('.vc-since .vc-sub')));
    const rowCount = await P(S).evaluate(() => document.querySelectorAll('#vc-table tbody tr.vc-row').length);
    check(rowCount === 6, 'one row per box, none dropped: ' + rowCount);
    const fpbCells = await P(S).evaluate(() => {
      const row = [...document.querySelectorAll('#vc-table tbody tr.vc-row')].find((r) => r.querySelector('.vc-tag').textContent === 'Room 5 - FPB-1');
      return [...row.querySelectorAll('td')].map((td) => td.textContent.trim());
    });
    check(fpbCells.indexOf('NO DATA') >= 0 && fpbCells.indexOf('PASS') >= 0 && fpbCells[1] !== 'Pass', 'the FPB box shows NO DATA for the missing points and is not a Pass: ' + fpbCells.join(' | '));
    const stored = await P(S).evaluate((k) => DB.get(k, null), KEY);
    check(stored && stored.buildings['Test Building'].reports.length === 1, 'the report is saved in ' + KEY);

    console.log('[detail and filters]');
    await P(S).click('#vc-table tbody tr.vc-row');
    await P(S).waitForSelector('.vc-dtbl');
    const detail = await P(S).innerText('.vc-detail:not([hidden])');
    check(/Air Flow 100\.0 cfm, setpoint 300\.0 cfm: off by 200 cfm; allowed 30 cfm/.test(detail), 'the detail shows the real values and the allowed difference');
    check(/CHECK when Air Flow is off its setpoint by more than the larger of 10% of the setpoint or 25 cfm/.test(detail), 'the detail shows the rule in words');
    check(detail.indexOf('Trends') < detail.indexOf('Point list report (latest:'), 'the detail lists the trend first and the point list checks second');
    check(/No trend zip is imported for this box/.test(detail), 'the detail of a box without a trend zip says so');
    await P(S).selectOption('#vc-result', 'attention');
    check((await P(S).evaluate(() => document.querySelectorAll('#vc-table tbody tr.vc-row').length)) === 1, 'the result filter shows only the box that needs attention');
    await P(S).selectOption('#vc-result', '');
    await P(S).selectOption('#vc-location', 'Wing B');
    check((await P(S).innerText('#vc-shown')).indexOf('of 6 boxes') >= 0, 'the location filter shows its count: ' + (await P(S).innerText('#vc-shown')));
    await P(S).selectOption('#vc-location', '');

    console.log('[reports add up]');
    await P(S).setInputFiles('#vc-file', f2);
    await P(S).waitForFunction(() => /^6 boxes/.test(document.getElementById('vc-summary').textContent) && document.querySelectorAll('#vc-reports tbody tr').length === 2);
    const proven = await P(S).evaluate(() => document.querySelector('.vc-sub').textContent);
    check(/^Latest report: .* 2 reports for Test Building\.$/.test(proven) && !/Seen in the reports/.test(proven), 'two reports add up and the snapshot modes are gone: ' + proven);
    const reports = await P(S).evaluate(() => [...document.querySelectorAll('#vc-reports tbody tr')].map((r) => r.querySelector('td').textContent));
    check(reports.length === 2 && reports.every((r) => /Nov 14, 2023.*from file name/.test(r)), 'two reports listed, each with its time and where it comes from: ' + reports.join(' || '));
    await P(S).setInputFiles('#vc-file', f1copy);
    await P(S).waitForFunction(() => /already saved/.test(document.getElementById('vc-msg-details').textContent));
    check((await P(S).innerText('#vc-msg')) === '1 file read. Reports saved for 0 boxes. 1 file not used.', 'a file that adds nothing is counted as not used in the line: ' + (await P(S).innerText('#vc-msg')));
    check((await P(S).evaluate(() => document.querySelectorAll('#vc-reports tbody tr').length)) === 2, 'the same report twice counts once');
    await P(S).setInputFiles('#vc-file', notReport);
    await P(S).waitForFunction(() => /not a WebCTRL point list report/.test(document.getElementById('vc-msg-details').textContent));
    check(true, 'a file that is not a point list report is refused in words');

    console.log('[delete asks first]');
    await P(S).evaluate(() => (document.getElementById('vc-reports').open = true));
    let dialogs = 0;
    let dialogText = '';
    P(S).once('dialog', async (d) => { dialogs++; dialogText = d.message(); await d.dismiss(); });
    await P(S).click('#vc-reports tbody tr:first-child button[data-vc-act="delete"]');
    await sleep(300);
    check(dialogs === 1 && (await P(S).evaluate(() => document.querySelectorAll('#vc-reports tbody tr').length)) === 2, 'Delete asked, and Cancel kept both reports');
    check(/Kept: the trend results and the program update date of the building/.test(dialogText), 'the delete question says what is kept: ' + dialogText.replace(/\n/g, ' / '));
    P(S).once('dialog', async (d) => { dialogs++; await d.accept(); });
    await P(S).click('#vc-reports tbody tr:first-child button[data-vc-act="delete"]');
    await P(S).waitForFunction(() => document.querySelectorAll('#vc-reports tbody tr').length === 1);
    const after = await P(S).evaluate((k) => DB.get(k, null), KEY);
    check(after.buildings['Test Building'].reports.length === 1 && after.buildings['Test Building'].reports[0].fileName === 'report1700000000000.csv', 'the newest report was deleted; the older one stays');
    const proven2 = await P(S).evaluate(() => document.querySelector('.vc-sub').textContent);
    check(/1 report for Test Building\./.test(proven2), 'one report is left: ' + proven2);
    check(/The trend results and the program update date are kept/.test(await P(S).innerText('#vc-msg')), 'the message says what is kept');


    console.log('[trend zips]');
    let jszipPath = '';
    try { jszipPath = require.resolve('jszip/dist/jszip.min.js'); } catch (e) { jszipPath = ''; }
    if (!jszipPath) {
      console.log('  INFO jszip is not installed here (set NODE_PATH): the trend zip part is not verified');
    } else {
      const JSZip = require('jszip');
      const unit = 'Test District / Test Building / Wing A / Room 3 - VAV-3';
      const point = (pointPath, rows) => '\uFEFF"' + pointPath + '"\r\n"Date","Excel Time","Value","Notes"\r\n' + rows.map((r) => '"' + r[0] + '","46000.5","' + r[1] + '"').join('\r\n') + '\r\n';
      const stamps = [];
      for (let m = 0; m <= 360; m += 5) stamps.push('12/22/2026 ' + String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') + ':00 CST');
      const zip = new JSZip();
      zip.file('Zone Airflow Set Point.csv', point(unit + ' / Zone Airflow Set Point', [[stamps[0], 0], [stamps[12], 600]]));
      zip.file('Flow Input.csv', point(unit + ' / Flow Control / Flow Input', stamps.map((st) => [st, 100])));
      zip.file('Damper Position.csv', point(unit + ' / Damper Position', stamps.map((st) => [st, 0])));
      zip.file('Heating Control Loop.csv', point(unit + ' / Heating Control Loop', [[stamps[0], 0]].concat([[stamps[70], 0]])));
      zip.file('Supply Temperature.csv', point(unit + ' / Supply Temperature', stamps.map((st) => [st, 70])));
      zip.file('Other.csv', point('Test District / Test Building / Wing A / AHU-9 / Fan Status', stamps.map((st) => [st, 1])));
      const zipFile = path.join(dir, 'Room 3 - VAV-3 - CxCSV.zip');
      fs.writeFileSync(zipFile, await zip.generateAsync({ type: 'nodebuffer' }));
      await P(S).addScriptTag({ path: jszipPath });
      await P(S).evaluate(() => { document.getElementById('vc-since').value = '2026-12-22T00:30'; document.getElementById('vc-since').dispatchEvent(new Event('change', { bubbles: true })); });
      await P(S).waitForFunction(() => /Program updated on Dec 22/.test(document.getElementById('vc-msg').textContent));
      check((await P(S).evaluate((k) => DB.get(k, null).buildings['Test Building'].programUpdatedAt, KEY)) === new Date(2026, 11, 22, 0, 30).getTime(), 'the program update date is saved with the building');
      check((await P(S).evaluate((k) => DB.get(k, null).buildings['Test Building'].reports.length, KEY)) >= 1, 'saving the date keeps the reports');
      await P(S).setInputFiles('#vc-trend-file', zipFile);
      await P(S).waitForFunction(() => document.getElementById('vc-msg-details') && /saved the trend result of Room 3 - VAV-3/.test(document.getElementById('vc-msg-details').textContent));
      check((await P(S).innerText('#vc-msg')) === '1 zip read. Trend results saved for 1 box.', 'the trend message is one short line: ' + (await P(S).innerText('#vc-msg')));
      const msg = await P(S).evaluate(() => document.getElementById('vc-msg-details').textContent);
      check(/not matched: No VAV box of the saved point list reports is named like a part of the path "Test District \/ Test Building \/ Wing A \/ AHU-9/.test(msg), 'a unit with no box is listed with the reason: ' + msg);
      const savedTrend = await P(S).evaluate((k) => { const e = DB.get(k, null).buildings['Test Building']; return { keys: Object.keys(e.trends || {}), text: JSON.stringify(e.trends) }; }, KEY);
      check(savedTrend.keys.length === 1 && /Room 3 - VAV-3/.test(savedTrend.keys[0]) && !/"t":\[/.test(savedTrend.text), 'only the result of the matched box is saved, no samples: ' + savedTrend.keys.join(','));
      const row = await P(S).evaluate(() => { const r = [...document.querySelectorAll('#vc-table tbody tr.vc-row')].find((x) => x.querySelector('.vc-tag').textContent.indexOf('Room 3 - VAV-3') === 0); return { why: r.querySelector('.vc-why').textContent, cells: [...r.querySelectorAll('td')].slice(-5).map((c) => c.textContent.trim()), spans: [...r.querySelectorAll('td')].slice(-5).map((c) => c.colSpan) }; });
      check(/Trend: Damper/.test(row.why) && /Trend: Airflow control/.test(row.why), 'the row says which trend proofs to look at: ' + row.why);
      check(row.cells.join('|') === 'FAIL|NOT SEEN|PASS|NO DATA|FAIL' && row.spans.join('') === '11111', 'the five trend cells show the state of airflow, heating, hot air, room and damper: ' + row.cells.join('|'));
      await P(S).evaluate(() => { const r = [...document.querySelectorAll('#vc-table tbody tr.vc-row')].find((x) => x.querySelector('.vc-tag').textContent.indexOf('Room 3 - VAV-3') === 0); if (r.getAttribute('aria-expanded') !== 'true') r.click(); });
      await P(S).waitForSelector('.vc-detail:not([hidden]) .vc-dtbl');
      const dtxt = await P(S).innerText('.vc-detail:not([hidden])');
      check(/Damper at 0% while airflow is called for/.test(dtxt) && /Trend file Room 3 - VAV-3 - CxCSV\.zip/.test(dtxt), 'the detail lists the trend proofs with the file');
      await P(S).evaluate(() => { document.getElementById('vc-since').value = '2026-12-22T01:00'; document.getElementById('vc-since').dispatchEvent(new Event('change', { bubbles: true })); });
      await P(S).waitForFunction(() => /worked out with another date/.test(document.querySelector('.vc-since').textContent));
      check(/Import the zip again/.test(await P(S).evaluate(() => document.querySelector('#vc-table tbody tr.vc-row.vc-alt, #vc-table tbody tr.vc-row').parentElement.textContent)), 'a result worked out with another update date is one cell: Import the zip again');
      await P(S).setInputFiles('#vc-trend-file', zipFile);
      await P(S).waitForFunction(() => document.getElementById('vc-msg-details') && /saved the trend result of Room 3 - VAV-3/.test(document.getElementById('vc-msg-details').textContent));
      check(!/worked out with another date/.test(await P(S).innerText('.vc-since')), 'the same zip again, with the new date, replaces the old result');
      await P(S).setInputFiles('#vc-trend-file', zipFile);
      await P(S).waitForFunction(() => document.getElementById('vc-msg-details') && /not changed: the saved result of this box comes from Room 3 - VAV-3 - CxCSV\.zip/.test(document.getElementById('vc-msg-details').textContent));
      check((await P(S).innerText('#vc-msg')) === '1 zip read. Trend results saved for 0 boxes. 1 zip not used.', 'a zip that changes nothing is counted as not used in the line: ' + (await P(S).innerText('#vc-msg')));
    }

    console.log('[excel]');
    const dl = P(S).waitForEvent('download', { timeout: 20000 }).catch(() => null);
    await P(S).click('#vc-export');
    const download = await dl;
    if (download) {
      check(/^vav-check-test-building-\d{4}-\d{2}-\d{2}\.xlsx$/.test(download.suggestedFilename()), 'Excel file name: ' + download.suggestedFilename());
      const localDay = await P(S).evaluate(() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
      check(download.suggestedFilename().indexOf(localDay) > 0, 'the date in the Excel file name is the local day ' + localDay);
    } else {
      console.log('  INFO the Excel library did not load in this run (it loads from the internet): download not verified');
    }

    console.log('[delete the last report keeps the trend results and the date]');
    {
      const before = await P(S).evaluate((k) => { const e = DB.get(k, null).buildings['Test Building']; return { reports: e.reports.length, trends: Object.keys(e.trends || {}).length, since: e.programUpdatedAt || 0 }; }, KEY);
      check(before.reports === 1, 'one report is left before the last delete: ' + before.reports);
      await P(S).evaluate(() => (document.getElementById('vc-reports').open = true));
      let lastText = '';
      P(S).once('dialog', async (d) => { lastText = d.message(); await d.accept(); });
      await P(S).click('#vc-reports tbody tr:first-child button[data-vc-act="delete"]');
      await P(S).waitForFunction(() => /A point list report is needed/.test(document.getElementById('vavcheck-host').textContent));
      check(/last report of the building/.test(lastText) && /Kept: the trend results/.test(lastText), 'the question for the last report says what is kept: ' + lastText.replace(/\n/g, ' / '));
      const afterLast = await P(S).evaluate((k) => { const e = DB.get(k, null).buildings['Test Building']; return { reports: e.reports.length, trends: Object.keys(e.trends || {}).length, since: e.programUpdatedAt || 0 }; }, KEY);
      check(afterLast.reports === 0 && afterLast.trends === before.trends && afterLast.since === before.since, 'the trend results and the update date are kept: ' + JSON.stringify(afterLast));
      check(await P(S).evaluate(() => !!document.getElementById('vc-since') && !!document.getElementById('vc-import')), 'the page keeps the update date field and the import button');
      await P(S).setInputFiles('#vc-file', f1);
      await P(S).waitForSelector('#vc-summary');
      const back = await P(S).evaluate((k) => { const e = DB.get(k, null).buildings['Test Building']; return Object.keys(e.trends || {}).length; }, KEY);
      check(back === before.trends, 'a point list report imported again finds the saved trend results');
    }

    console.log('[two buildings in one file]');
    const twoRows = [
      ...F.boxRows('/Test District/Building One/Wing A', 'Room 1 - VAV-1'), ...F.boxRows('/Test District/Building One/Wing A', 'Room 2 - VAV-2'),
      ...F.boxRows('/Test District/Building Two/Wing A', 'Room 3 - VAV-3'),
    ];
    const f3 = path.join(dir, 'report1700001800000.csv');
    fs.writeFileSync(f3, F.csvText(twoRows));
    await P(S).setInputFiles('#vc-file', f3);
    await P(S).waitForFunction(() => document.getElementById('vc-msg-details') && /Building Two/.test(document.getElementById('vc-msg-details').textContent));
    const msg3 = await P(S).evaluate(() => document.getElementById('vc-msg-details').textContent);
    check(/saved 2 boxes of Building One/.test(msg3) && /saved 1 box of Building Two/.test(msg3), 'the closed list names each building and its box count: ' + msg3);
    check((await P(S).innerText('#vc-msg')) === '1 file read. Reports saved for 3 boxes.', 'the line counts the boxes of both buildings: ' + (await P(S).innerText('#vc-msg')));
    const stored3 = await P(S).evaluate((k) => DB.get(k, null), KEY);
    check(Object.keys(stored3.buildings).sort().join('|') === 'Building One|Building Two|Test Building', 'one report per building is saved: ' + Object.keys(stored3.buildings).join(', '));
    check((await P(S).evaluate(() => [...document.getElementById('vc-building').options].map((o) => o.value).sort().join('|'))) === 'Building One|Building Two|Test Building', 'the building list has all three');

    console.log('[the saved key changes while the files are read]');
    const stored4 = await P(S).evaluate(async ({ key, text, other }) => {
      const parsed = csvParseText(other);
      const item = VavCheck.readReport(parsed, emDetectColMap(parsed[0])).buildings[0];
      const synced = VavCheck.addReport(DB.get(key, null), 'Synced Building', VavCheck.finishReport(item, 'report1700002700000.csv', 0, 'other user', 1)).store;
      const file = new File([text], 'report1700003600000.csv');
      file.text = async () => { await DB.set(key, synced); return text; }; // a change that arrives while the file is read
      await vcImportFiles([file], null);
      return DB.get(key, null);
    }, { key: KEY, text: F.csvText(F.boxRows('/Test District/Building Three/Wing A', 'Room 1 - VAV-1')), other: F.csvText(F.boxRows('/Test District/Synced Building/Wing A', 'Room 9 - VAV-9')) });
    const names4 = Object.keys(stored4.buildings).sort().join('|');
    check(names4 === 'Building One|Building Three|Building Two|Synced Building|Test Building', 'the synced change is kept and the new report is added: ' + names4);

    console.log('[widths]');
    for (const w of [1920, 1366]) {
      await P(S).setViewportSize({ width: w, height: 900 });
      await sleep(300);
      const m = await P(S).evaluate(() => ({ sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth, outer: (() => { const o = document.querySelector('.vc-outer'); return o.scrollWidth > o.clientWidth + 1; })() }));
      check(!m.sideways && !m.outer, w + ' px: no sideways scroll');
    }

    if (REAL) {
      console.log('[real file look]');
      await P(S).evaluate(async (k) => { await DB.set(k, null); }, KEY);
      await P(S).evaluate(() => vcRenderPage());
      await P(S).setViewportSize({ width: 1920, height: 1080 });
      await P(S).setInputFiles('#vc-file', REAL);
      await P(S).waitForFunction(() => document.getElementById('vc-summary'), null, { timeout: 60000 });
      console.log('  summary: ' + (await P(S).innerText('#vc-summary')));
      console.log('  sub: ' + (await P(S).evaluate(() => document.querySelector('.vc-sub').textContent)));
      console.log('  stored characters: ' + (await P(S).evaluate((k) => JSON.stringify(DB.get(k, null)).length, KEY)));
      const states = await P(S).evaluate((k) => {
        const reports = VavCheck.reportsOf(DB.get(k, null), Object.keys(DB.get(k, null).buildings)[0]);
        const out = {};
        VavCheck.evaluate(reports).boxes.forEach((b) => {
          VavCheck.CHECK_ORDER.forEach((c) => { const key = c + ':' + b.checks[c].state; (out[key] = out[key] || []).push(b.tag); });
        });
        return out;
      }, KEY);
      Object.keys(states).sort().forEach((k) => console.log('  ' + k + ' (' + states[k].length + ') ' + (states[k].length <= 14 ? states[k].join(', ') : '')));
      await P(S).selectOption('#vc-result', 'pass'); // any filter change clears the import message
      await P(S).selectOption('#vc-result', '');
      await sleep(5500); // the toast of the earlier Excel test is gone
      for (const w of [1920, 1366]) {
        await P(S).setViewportSize({ width: w, height: 1080 });
        await sleep(400);
        const dom = await P(S).evaluate(() => {
          const over = [];
          document.querySelectorAll('#vavcheck-host th, #vavcheck-host td, #vavcheck-host .vc-pill').forEach((e) => { if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible') over.push((e.textContent || '').trim().slice(0, 30)); });
          const bg = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
          return { overflow: over, sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth, view: (() => { const v = document.getElementById('view-vavcheck'); return v.scrollHeight > v.clientHeight + 1 ? 'view scrolls' : 'view fits'; })(), s1: bg('--s1') };
        });
        console.log('  ' + w + ' px: ' + JSON.stringify(dom));
        if (SHOT_DIR) {
          await P(S).screenshot({ path: path.join(SHOT_DIR, 'vav-check-real-' + w + '.png') });
          await P(S).evaluate(() => { const row = document.querySelector('#vc-table tbody tr.vc-row'); if (row) row.click(); });
          await sleep(300);
          await P(S).screenshot({ path: path.join(SHOT_DIR, 'vav-check-real-detail-' + w + '.png') });
          await P(S).evaluate(() => { const row = document.querySelector('#vc-table tbody tr.vc-row'); if (row) row.click(); });
        }
      }
    }
    if (REAL && SHOT_DIR) {
      const dl2 = P(S).waitForEvent('download', { timeout: 30000 }).catch(() => null);
      await P(S).click('#vc-export');
      const d2 = await dl2;
      if (d2) {
        await d2.saveAs(path.join(SHOT_DIR, 'vav-check-real.xlsx'));
        console.log('  Excel of the real file saved: ' + d2.suggestedFilename());
      } else check(false, 'the Excel download of the real file did not start');
    }
    check(S.pageErrors.length === 0 && S.errors.length === 0, 'no console or page error in the whole run (' + S.pageErrors.concat(S.errors).slice(0, 3).join(' | ') + ')');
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
  console.log('[vav check page] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
