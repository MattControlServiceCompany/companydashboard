// tools/test-vav-check-page.js - the "VAV Check" sidebar page (app/vav-check-page.js): import a point list report, the summary line,
// the box list, filters, the box detail, reports that add up, the same report twice, delete (asks first), the saved key and its size,
// a page that writes nothing when it is only opened, and the folder of this PC (new files load by themselves; real reader, synthetic folder). Real headless Chromium, the real site files, synthetic reports made at run time.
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
    await P(S).evaluate(() => localStorage.setItem('ch_vavcheck_tree', 'hidden')); // the area and building selects; the tree has its own part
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
      check(/Waits for a new read of the zip/.test(await P(S).evaluate(() => document.querySelector('#vc-table tbody tr.vc-row.vc-alt, #vc-table tbody tr.vc-row').parentElement.textContent)), 'a result worked out with another update date is one cell: Import the zip again');
      await P(S).setInputFiles('#vc-trend-file', zipFile);
      await P(S).waitForFunction(() => document.getElementById('vc-msg-details') && /saved the trend result of Room 3 - VAV-3/.test(document.getElementById('vc-msg-details').textContent));
      check(!/worked out with another date/.test(await P(S).innerText('.vc-since')), 'the same zip again, with the new date, replaces the old result');
      await P(S).setInputFiles('#vc-trend-file', zipFile);
      await P(S).waitForFunction(() => document.getElementById('vc-msg-details') && /not changed: the saved result of this box comes from Room 3 - VAV-3 - CxCSV\.zip/.test(document.getElementById('vc-msg-details').textContent));
      check((await P(S).innerText('#vc-msg')) === '1 zip read. Trend results saved for 0 boxes. 1 zip not used.', 'a zip that changes nothing is counted as not used in the line: ' + (await P(S).innerText('#vc-msg')));
      // A WebCTRL Trend Export zip (INDEX.json + TrendData_<sourceId>.csv; backlog 33bbe381): read by the same button, a point with no sample is counted and named.
      const exportZip = new JSZip();
      const exportRows = [];
      for (let m = 0; m <= 300; m += 5) exportRows.push('2026-12-22T' + String(8 + Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') + ':00-06:00,0');
      exportZip.file('INDEX.json', JSON.stringify({ indexEntries: [
        { sourceId: 'D1', displayPath: unit + ' / Damper Position', displayName: 'Damper Position', error: '' },
        { sourceId: 'T1', displayPath: unit + ' / Supply Temperature', displayName: 'Supply Temperature', error: '' },
      ] }));
      exportZip.file('TrendData_D1.csv', exportRows.join('\n'));
      exportZip.file('TrendData_T1.csv', '');
      const exportFile = path.join(dir, 'Export_hourly_SiteId_12-22-2026-10_00_00_AM_CST.zip');
      fs.writeFileSync(exportFile, await exportZip.generateAsync({ type: 'nodebuffer' }));
      await P(S).setInputFiles('#vc-trend-file', exportFile);
      await P(S).waitForFunction(() => /with no sample/.test(document.getElementById('vc-msg').textContent));
      check((await P(S).innerText('#vc-msg')) === '1 zip read. Trend results saved for 1 box. 1 point with no sample (not trended).', 'the Trend Export zip is read and the point with no sample is counted: ' + (await P(S).innerText('#vc-msg')));
      const exportMsg = await P(S).evaluate(() => document.getElementById('vc-msg-details').textContent);
      check(/saved the trend result of Room 3 - VAV-3/.test(exportMsg) && /1 point with no sample \(not trended, no fault of a box\): .*Supply Temperature \(The file is empty: the source has no sample\)/.test(exportMsg), 'the closed list names the point with no sample: ' + exportMsg);
      const plainZip = new JSZip();
      plainZip.file('readme.txt', 'not a trend zip');
      const plainFile = path.join(dir, 'Photos.zip');
      fs.writeFileSync(plainFile, await plainZip.generateAsync({ type: 'nodebuffer' }));
      await P(S).setInputFiles('#vc-trend-file', plainFile);
      await P(S).waitForFunction(() => /is not a trend zip/.test((document.getElementById('vc-msg-details') || {}).textContent || ''));
      check((await P(S).innerText('#vc-msg')) === '1 zip read. Trend results saved for 0 boxes. 1 zip not used.', 'a zip that is no trend zip is one line and not used: ' + (await P(S).innerText('#vc-msg')));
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

    console.log('[the tree]');
    await P(S).evaluate(() => { localStorage.removeItem('ch_vavcheck_tree'); vcRenderPage(); });
    const treeRows = () => P(S).evaluate(() => [...document.querySelectorAll('#vc-tree [role=treeitem]')].map((r) => r.querySelector('.bt-label').textContent));
    const shownTags = () => P(S).evaluate(() => [...document.querySelectorAll('#vc-table tbody tr.vc-row .vc-tag')].map((t) => t.textContent));
    const treeRow = (text) => P(S).locator('#vc-tree [role=treeitem]', { hasText: text }).first();
    const treeStore = await P(S).evaluate((k) => DB.get(k, null), KEY);
    const treeBuildings = Object.keys(treeStore.buildings).filter((b) => treeStore.buildings[b].reports.length).sort();
    const isIn = (rows, name) => rows.indexOf(name) >= 0;
    const rowsNow = await treeRows();
    check(treeBuildings.length > 1 && treeBuildings.every((b) => isIn(rowsNow, b)), 'the tree shows every building with a report: ' + rowsNow.join(', '));
    check((await P(S).$('#vc-location')) === null && (await P(S).$('#vc-building')) === null, 'with the tree the building and area selects are not shown twice');
    const treeBuilding = treeBuildings[0];
    await treeRow(treeBuilding).click();
    const boxKeys = Object.entries(treeStore.buildings[treeBuilding].reports[0].boxes).sort((a, b) => a[1].n - b[1].n).map((e) => e[0]);
    const areaName = boxKeys[0].split('|')[0].split('/').filter(Boolean).slice(2)[0];
    const inArea = boxKeys.filter((k) => k.split('|')[0].split('/').filter(Boolean)[2] === areaName).map((k) => k.slice(k.indexOf('|') + 1));
    await treeRow(areaName).click();
    check((await shownTags()).sort().join() === inArea.slice().sort().join(), 'a click on an area shows only its boxes: ' + (await shownTags()).join(', '));
    const rowsOpen = await treeRows();
    check(inArea.every((name) => isIn(rowsOpen, name)) && rowsOpen.filter((r) => inArea.indexOf(r) >= 0).join() === inArea.join(), 'the click opens the area, and its boxes stand in the order of the file: ' + rowsOpen.join(', '));
    await treeRow(inArea[1]).click();
    check((await shownTags()).join() === inArea[1] && (await P(S).evaluate(() => document.querySelectorAll('#vc-table .vc-dtbl').length)) >= 1, 'a click on a box shows that box with its checks');
    check((await P(S).evaluate(() => document.querySelector('#vc-tree [aria-selected=true] .bt-label').textContent)) === inArea[1], 'the box is the selected row of the tree');
    await P(S).selectOption('#vc-result', 'partial');
    check((await P(S).evaluate(() => document.querySelector('#vc-tree [aria-selected=true] .bt-label').textContent)) === treeBuilding, 'the result filter goes back to the whole building');
    await P(S).selectOption('#vc-result', '');
    await P(S).fill('#vc-tree .bt-search', inArea[1]);
    check(isIn(await treeRows(), inArea[1]) && !isIn(await treeRows(), inArea[0]), 'the search shows only the rooms and units that match');
    await P(S).fill('#vc-tree .bt-search', '');
    await treeRow(inArea[1]).click();
    await P(S).click('#vc-tree-toggle');
    check((await P(S).evaluate(() => document.getElementById('vc-tree').hidden)) && (await P(S).$('#vc-location')) !== null && (await shownTags()).length === boxKeys.length, 'Hide tree gives the selects and all boxes of the building');
    await P(S).evaluate(() => localStorage.removeItem('ch_vavcheck_tree'));
    await P(S).setViewportSize({ width: 1366, height: 768 });
    await P(S).evaluate(() => vcRenderPage());
    check(await P(S).evaluate(() => document.getElementById('vc-tree').hidden), 'on a 1366 px window the tree starts hidden');
    await P(S).setViewportSize({ width: 1920, height: 1080 });
    await P(S).evaluate(() => vcRenderPage());
    check(!(await P(S).evaluate(() => document.getElementById('vc-tree').hidden)), 'on a 1920 px window the tree starts shown');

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

async function folderPhase(srv) {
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
    await P(S).evaluate(() => localStorage.setItem('ch_vavcheck_tree', 'hidden')); // the area and building selects; the tree has its own part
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
    const run = () => P(S).evaluate(() => vcLoadFromFolder({ reader: window.testReader }));
    const log = () => P(S).evaluate(() => { const l = window.__log.slice(); window.__log.length = 0; return l; });
    const setsCount = () => P(S).evaluate(() => window.__sets.length);
    const status = () => P(S).innerText('#vc-folder-msg');
    const details = () => P(S).evaluate(() => { const d = document.getElementById('vc-folder-details'); return d ? d.textContent : ''; });
    const store = (k) => P(S).evaluate((key) => DB.get(key, null), k || KEY);
    const setDate = async (value) => {
      await P(S).evaluate((v) => { const el = document.getElementById('vc-since'); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, value);
      await P(S).waitForFunction((v) => document.getElementById('vc-msg').textContent !== '' && document.getElementById('vc-since').value === v, value);
    };
    const T = /^Folder checked \d{1,2}:\d{2} [AP]M: /;

    console.log('[the page on another port reads nothing by itself]');
    await P(S).click('[data-sidebar-id="vavcheck"]');
    await P(S).waitForSelector('#vavcheck-host .vc');
    await P(S).selectOption('#vc-project', String(PID));
    const emptyText = await P(S).innerText('#vavcheck-host');
    check(/No VAV Check report is saved for this project yet\./.test(emptyText) && (await P(S).evaluate(() => [...document.querySelectorAll('.vc-steps li')].map((li) => li.textContent))).join('|') === 'Import a WebCTRL point list report (CSV) of one building.|Set the program update date.|Import the trend zips. Steps 2 and 3 show after step 1.', 'the empty page shows the three steps in words');
    check(!/folder/i.test(emptyText) && !(await P(S).$('#vc-folder-now')), 'on a test port nothing about the folder shows: no button, no text');
    await P(S).evaluate(() => { vcOpenPage(); window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
    await P(S).selectOption('#vc-project', String(PID_B));
    await P(S).selectOption('#vc-project', String(PID));
    await sleep(300);
    check((await P(S).evaluate(() => window.__fetched.filter((u) => /8899|trend-zips|point-lists/.test(u)).length)) === 0 && (await log()).length === 0, 'opening the view, a window focus and a project change call the reader zero times');

    console.log('[an empty folder]');
    await run();
    check(/^Folder checked \d{1,2}:\d{2} [AP]M: no new files\.$/.test(await status()), 'the status says no new files: ' + (await status()));
    await P(S).evaluate(() => vcRenderPage());
    check((await P(S).$('#vc-folder-now')) !== null && /no new files/.test(await status()), 'the button Check folder now shows once the folder was used, and the status stays after a redraw');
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
    check((await P(S).evaluate(() => document.querySelector('#vc-building').value)) === HALL, 'the loaded building is shown');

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
      await P(S).evaluate(() => { const el = document.getElementById('vc-since'); el.value = '0002-12-22T01:00'; el.dispatchEvent(new Event('change', { bubbles: true })); });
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

    console.log('[the person is not disturbed]');
    put(R3, folderCsv(ANNEX, ['Room 1 - VAV-1', 'Room 2 - VAV-2']), Date.UTC(2026, 11, 23, 2));
    await P(S).selectOption('#vc-result', '');
    await P(S).selectOption('#vc-location', '');
    await P(S).evaluate(() => { document.querySelector('#vc-table tbody tr.vc-row').click(); });
    await P(S).selectOption('#vc-result', 'partial');
    const keyBefore = await P(S).evaluate(() => document.querySelector('#vc-table tbody tr.vc-row').getAttribute('data-vc-key'));
    await P(S).evaluate((k) => { const row = [...document.querySelectorAll('#vc-table tbody tr.vc-row')].find((r) => r.getAttribute('data-vc-key') === k); if (row && row.getAttribute('aria-expanded') !== 'true') row.click(); }, keyBefore);
    await log();
    await run();
    const kept = await P(S).evaluate((k) => ({
      building: document.querySelector('#vc-building').value,
      options: [...document.querySelectorAll('#vc-building option')].map((o) => o.value).join('|'),
      result: document.querySelector('#vc-result').value,
      open: [...document.querySelectorAll('#vc-table tbody tr.vc-row')].filter((r) => r.getAttribute('aria-expanded') === 'true').map((r) => r.getAttribute('data-vc-key')),
      keyOpen: !!document.querySelector('.vc-detail:not([hidden]) .vc-dtbl'),
    }), keyBefore);
    check(kept.building === HALL && kept.options === ANNEX + '|' + HALL && kept.result === 'partial' && kept.open.indexOf(keyBefore) >= 0 && kept.keyOpen, 'a new building loads and the selected building, the filter and the open box stay: ' + JSON.stringify(kept));

    console.log('[a deleted report does not come back]');
    await P(S).selectOption('#vc-building', ANNEX);
    await P(S).evaluate(() => (document.getElementById('vc-reports').open = true));
    P(S).once('dialog', async (d) => { await d.accept(); });
    await P(S).click('#vc-reports tbody tr:first-child button[data-vc-act="delete"]');
    await P(S).waitForFunction((b) => !document.querySelector('#vc-building') || ![...document.querySelectorAll('#vc-building option')].some((o) => o.value === b), ANNEX);
    await log();
    const setsBefore = await setsCount();
    await run();
    check(!(await log()).some((x) => x === 'pl:' + R3) && (await setsCount()) === setsBefore && !(await store()).buildings[ANNEX], 'the deleted file is not read again and not saved again');
    const ledgerRow = await P(S).evaluate((pid) => btGraphGet('vavcheckfolder|' + pid).then((l) => l.zips), String(PID));
    check(ledgerRow && ledgerRow[R3] && ledgerRow[R3].deleted === true, 'the ledger holds the deleted name: ' + JSON.stringify(ledgerRow && ledgerRow[R3]));

    console.log('[no redraw while an input has the focus]');
    put(R4, folderCsv(HALL, three.concat(['Room 4 - VAV-4', 'Room 5 - VAV-5'])), Date.UTC(2026, 11, 23, 3));
    await P(S).selectOption('#vc-result', '');
    await P(S).evaluate(() => { const el = document.getElementById('vc-since'); el.__mark = 1; el.focus(); });
    const summaryBefore = await P(S).innerText('#vc-summary');
    await run();
    const held = await P(S).evaluate(() => ({ mark: document.getElementById('vc-since') && document.getElementById('vc-since').__mark, active: document.activeElement && document.activeElement.id }));
    check(held.mark === 1 && held.active === 'vc-since' && (await P(S).innerText('#vc-summary')) === summaryBefore, 'the new report is saved but the page is not drawn again while the input has the focus: ' + JSON.stringify(held));
    check(/1 report( and 1 trend zip)? read\. Results saved for 5 boxes\./.test(await status()), 'the status line still updates: ' + (await status()));
    await P(S).evaluate(() => document.getElementById('vc-since').blur());
    await P(S).waitForFunction((was) => document.getElementById('vc-summary').textContent !== was, summaryBefore);
    check(/^5 boxes/.test(await P(S).innerText('#vc-summary')), 'the page is drawn when the focus leaves: ' + (await P(S).innerText('#vc-summary')));

    console.log('[the project changes during a run]');
    put(R5, folderCsv(HALL, three.concat(['Room 4 - VAV-4', 'Room 5 - VAV-5', 'Room 6 - VAV-6'])), Date.UTC(2026, 11, 23, 4));
    await P(S).evaluate(() => { window.__gate = new Promise((resolve) => (window.__release = resolve)); window.__p = vcLoadFromFolder({ reader: window.testReader }); });
    await P(S).waitForFunction(() => window.__log.length > 0);
    await P(S).selectOption('#vc-project', String(PID_B));
    await P(S).evaluate(() => { window.__gate = null; window.__release(); });
    await P(S).evaluate(() => window.__p);
    check((await store()).buildings[HALL].reports.some((r) => r.fileName === R5) && (await store(KEY_B)) === null, 'the result went to project A and project B stays empty');
    check(!(await P(S).$('#vc-folder-msg')), 'the status of project A is not shown on project B');
    await P(S).selectOption('#vc-project', String(PID));

    console.log('[the reader does not answer]');
    await P(S).evaluate(() => vcLoadFromFolder({ reader: { pointLists: () => Promise.reject(new Error('refused')), list: () => Promise.reject(new Error('refused')) } }));
    check((await status()) === 'The folder reader of this PC does not answer. Use the import buttons.', 'the reader text: ' + (await status()));

    console.log('[the shared data is not loaded yet]');
    await log();
    await P(S).evaluate(() => { window.__fullPull = DB.hasFullPull; DB.hasFullPull = () => false; });
    await run();
    check((await log()).length === 0 && (await status()) === 'The folder check starts when the shared data is loaded.', 'no file is read before the shared data is loaded: ' + (await status()));

    console.log('[the triggers on the local site]');
    await P(S).evaluate(() => { window.btFolderAutoAllowed = () => true; window.btTzMakeReader = () => window.testReader; });
    await P(S).evaluate(() => { DB.hasFullPull = window.__fullPull; window.dispatchEvent(new CustomEvent('dbFullPull')); });
    await P(S).waitForFunction(() => /^Folder checked/.test((document.getElementById('vc-folder-msg') || {}).textContent || ''));
    check(true, 'the folder check starts when the shared data is loaded');
    await sleep(300);
    await log();
    put(R6, folderCsv(HALL, three.concat(['Room 4 - VAV-4', 'Room 5 - VAV-5', 'Room 6 - VAV-6', 'Room 7 - VAV-7'])), Date.UTC(2026, 11, 23, 5));
    await P(S).evaluate(() => window.dispatchEvent(new Event('focus')));
    await P(S).waitForFunction((n) => window.__log.some((x) => x === 'pl:' + n), R6);
    check(true, 'a window focus while the view is visible reads the new file');
    await P(S).waitForFunction(() => /Folder checked/.test((document.getElementById('vc-folder-msg') || {}).textContent || ''));
    await sleep(500);
    await log();
    put(R7, folderCsv(HALL, three.concat(['Room 4 - VAV-4', 'Room 5 - VAV-5', 'Room 6 - VAV-6', 'Room 7 - VAV-7', 'Room 8 - VAV-8'])), Date.UTC(2026, 11, 23, 6));
    await P(S).evaluate(() => (document.getElementById('view-vavcheck').style.display = 'none'));
    await P(S).evaluate(() => window.dispatchEvent(new Event('focus')));
    await sleep(500);
    check((await log()).length === 0, 'a window focus while another view is shown reads nothing');
    await P(S).evaluate(() => (document.getElementById('view-vavcheck').style.display = ''));
    await P(S).evaluate(() => vcOpenPage());
    await P(S).waitForFunction((n) => window.__log.some((x) => x === 'pl:' + n), R7);
    check(true, 'opening the view reads the new file');
    await sleep(500);
    await log();
    put(R8, folderCsv(HALL, three.concat(['Room 4 - VAV-4'])), Date.UTC(2026, 11, 23, 7));
    await P(S).click('#vc-folder-now');
    await P(S).waitForFunction((n) => window.__log.some((x) => x === 'pl:' + n), R8);
    check(true, 'the button Check folder now reads the new file');
    await sleep(500);
    await log();
    await P(S).selectOption('#vc-project', String(PID_B));
    const bText = await P(S).innerText('#vavcheck-host');
    check(/No VAV Check report is saved for this project yet\./.test(bText), 'project B starts with the empty page');
    await P(S).waitForFunction(() => /Folder checked/.test((document.getElementById('vc-folder-msg') || {}).textContent || ''));
    const bStore = await store(KEY_B);
    check(Object.keys(bStore.buildings).join() === LIBRARY && bStore.buildings[LIBRARY].reports[0].fileName === R_FOREIGN, 'a project change runs the folder check: project B loads its own building from the files and nothing of project A: ' + (await status()));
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
    await folderPhase(srv);
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
  }
  console.log('[vav check page] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
