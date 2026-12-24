// tools/test-air-handler-links-page-2026-12-23.js - the air handler of each terminal unit, in the real site pages.
// Real headless Chromium, the real site files, SYNTHETIC rows made at run time ("Test Building 1"; no client data).
//   1 Checklist: the Air handler column and the "Air handlers" line of What we have; the same tag in two buildings; a unit with no Air Source points; opening writes nothing
//   2 Checklist: choose and clear an air handler of the SAME building (one write, who and when saved), the Excel column
//   3 Checklist: Import air handlers: the preview (new, changed, equal, no unit), nothing saved before the confirm, one write after it
//   4 VAV Check: the air handler in the list and the detail, the filter (all, each air handler, Not known), the Excel column
//   5 no sideways scroll at 1920 and 1366
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-air-handler-links-page-2026-12-23.js   (AH_SHOT_DIR=<dir> saves the page pictures)
'use strict';
const fs = require('fs');
const path = require('path');
const c = require('./section-s9-common.js');
const { lib, seed, sleep, PID, MX, gotoMatrix, actDump, keysOf, short } = c;
const TMP = require('./tmp-root.js');
const F = require('./vav-check-fixture.js');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const SHOT_DIR = process.env.AH_SHOT_DIR || '';
const KEY = 'en_bas_airsource_' + PID;

const matrixOf = (rows) => ({ rows, buildings: [...new Set(rows.map((r) => r.building).filter(Boolean))], importedAt: '2026-11-05T12:00:00.000Z', totalBASPoints: 0 });
const row = (building, name, category, location) => ({
  id: building + '||' + name, name, building, equipName: name, bacnetLocation: location || '', category, floor: '', type: '', checks: {}, points: {}, notes: '', schema: 2,
  pointsRaw: { 'Zone Temp': '70', 'Air Flow': '300' },
});
const shot = async (S, name, w) => { if (SHOT_DIR) await S.page.screenshot({ path: path.join(SHOT_DIR, '2026-12-23-air-' + name + '-' + w + '.png'), fullPage: true }); };

async function openApp(task, backupFill, srv, width) {
  const S = await lib.openApp(task, REPO, srv.base);
  S.page.setDefaultTimeout(15000);
  c.installDialogs(S);
  const backup = seed.buildBackup();
  backupFill(backup);
  await S.restore(backup);
  await S.page.setViewportSize({ width, height: 1080 });
  await c.enter(S);
  return S;
}
const tableTexts = (S) => S.page.evaluate(() => [...document.querySelectorAll('#ec-table tbody tr')].filter((r) => r.querySelector('a[data-em-detail-row]')).map((r) => [...r.children].map((t) => t.innerText.trim())));
const airOf = (texts, building, unit) => (texts.filter((t) => t[1] === unit && t[0].indexOf(building) === 0)[0] || [])[12];
const sideways = (S, selector) => S.page.evaluate((s) => { const e = document.querySelector(s); return !e ? -1 : e.scrollWidth - e.clientWidth; }, selector);

async function checklistPart(srv, dir) {
  // Rows with no location, no Air Source points, the same unit name in two buildings
  const rows = [
    row('Test Building 1', 'AHU-1', 'ahu'), row('Test Building 1', 'AHU-2', 'ahu'),
    row('Test Building 1', 'Room 101 - VAV-1', 'vav'), row('Test Building 1', 'Room 102 - VAV-2', 'vav'),
    row('Test Building 2', 'AHU-1', 'ahu'), row('Test Building 2', 'Room 101 - VAV-1', 'vav'),
  ];
  const links = { v: 1, savedAt: '2026-12-22T10:00:00.000Z', links: { 'Test Building 1||Room 101 - VAV-1': { source: 'AHU-1', basis: 'confirmed', from: 'Test list', by: 'Tester', at: '2026-12-22T10:00:00.000Z' } } };
  const S = await openApp('air-checklist', (b) => { b[MX(PID)] = matrixOf(rows); b['en_audit_' + PID] = { findings: [], edits: {}, evidence: {}, pictureMap: [] }; b[KEY] = links; }, srv, 1920);
  try {
    await gotoMatrix(S, PID);
    const opened = await actDump(S, async () => { await S.page.click('#em-checklist-btn'); await sleep(900); });
    check(opened.writes.length === 0 && opened.changed.length === 0, '1: opening the Checklist writes nothing (' + short(opened) + ')');
    const headers = await S.page.evaluate(() => [...document.querySelectorAll('#ec-table thead th')].map((t) => t.innerText.trim()));
    check(headers[12] === 'Air handler' && headers.length === 13, '1: the 13th column is Air handler');
    let texts = await tableTexts(S);
    check(airOf(texts, 'Test Building 1', 'Room 101 - VAV-1') === 'Fed by AHU-1', '1: a unit with no Air Source points shows its confirmed air handler (' + airOf(texts, 'Test Building 1', 'Room 101 - VAV-1') + ')');
    check(airOf(texts, 'Test Building 2', 'Room 101 - VAV-1') === 'Not known', '1: the same unit name in another building says Not known (' + airOf(texts, 'Test Building 2', 'Room 101 - VAV-1') + ')');
    check(airOf(texts, 'Test Building 1', 'Room 102 - VAV-2') === 'Not known', '1: a unit with no link says Not known');
    check(airOf(texts, 'Test Building 1', 'AHU-1') === '-', '1: an air handler row has no air handler (-)');
    const line = await S.page.evaluate(() => (document.querySelector('#ec-summary [data-ec-line="Air handlers"]') || {}).innerText);
    check(line === 'Air handlers: Known for 1 of 3 terminal units. Not known for 2', '1: What we have line: ' + line);
    await shot(S, 'checklist', 1920);
    check((await sideways(S, '#em-table-wrap')) <= 1, '5: no sideways scroll at 1920 (' + (await sideways(S, '#em-table-wrap')) + ')');

    // ---- 2: choose, correct, clear
    await S.page.click('[data-ec-air="Test Building 1||Room 102 - VAV-2"]');
    await S.page.waitForSelector('#ec-air-select');
    const options1 = await S.page.evaluate(() => [...document.querySelectorAll('#ec-air-select option')].map((o) => o.value));
    check(JSON.stringify(options1) === JSON.stringify(['', 'AHU-1', 'AHU-2']), '2: the choice lists Not known and the air handlers of the same building (' + options1.join(',') + ')');
    const dialogText = await S.page.innerText('#ec-air-dialog');
    check(dialogText.indexOf('Test Building 1 / Room 102 - VAV-2') >= 0, '2: the dialog names the unit with its building and room');
    await S.page.selectOption('#ec-air-select', 'AHU-2');
    const chosen = await actDump(S, async () => { await S.page.click('[data-ec-air-save]'); });
    check(JSON.stringify(keysOf(chosen)) === JSON.stringify([KEY]), '2: choosing an air handler changes only the air source key (' + short(chosen) + ')');
    let after = await S.page.evaluate((k) => DB.get(k, null), KEY);
    const made = after && after.links['Test Building 1||Room 102 - VAV-2'];
    check(made && made.source === 'AHU-2' && made.basis === 'confirmed' && !!made.at && Object.prototype.hasOwnProperty.call(made, 'by') && made.from === 'Chosen in the Checklist', '2: the link holds source, basis confirmed, who, when, from (' + JSON.stringify(made) + ')');
    check(after.links['Test Building 1||Room 101 - VAV-1'].source === 'AHU-1', '2: the other link is kept');
    texts = await tableTexts(S);
    check(airOf(texts, 'Test Building 1', 'Room 102 - VAV-2') === 'Fed by AHU-2', '2: the table shows the new air handler');
    await S.page.click('[data-ec-air="Test Building 2||Room 101 - VAV-1"]');
    await S.page.waitForSelector('#ec-air-select');
    const options2 = await S.page.evaluate(() => [...document.querySelectorAll('#ec-air-select option')].map((o) => o.value));
    check(JSON.stringify(options2) === JSON.stringify(['', 'AHU-1']), '2: building 2 lists its own air handler only (' + options2.join(',') + ')');
    const cancelled = await actDump(S, async () => { await S.page.click('[data-ec-air-cancel]'); });
    check(cancelled.writes.length === 0 && cancelled.changed.length === 0, '2: Cancel writes nothing');
    await S.page.click('[data-ec-air="Test Building 1||Room 102 - VAV-2"]');
    await S.page.waitForSelector('#ec-air-select');
    await S.page.selectOption('#ec-air-select', '');
    await S.page.click('[data-ec-air-save]');
    await sleep(500);
    after = await S.page.evaluate((k) => DB.get(k, null), KEY);
    check(!after.links['Test Building 1||Room 102 - VAV-2'] && !!after.links['Test Building 1||Room 101 - VAV-1'], '2: Not known clears that one link only');

    // ---- 3: import
    const csv = path.join(dir, '2026-12-23-air-list.csv');
    const head = 'project,building,area,unit,row_id,air_handler,air_handler_site_name,source_kind\r\n';
    fs.writeFileSync(csv, head + [
      ',Test Building 1,,Room 101 - VAV-1,Test Building 1||Room 101 - VAV-1,AHU 2,AHU-2,x', // changed (AHU-1 -> AHU-2)
      ',Test Building 1,,Room 102 - VAV-2,Test Building 1||Room 102 - VAV-2,AHU-1,AHU-1,x', // new
      ',Test Building 2,,Room 101 - VAV-1,Test Building 2||Room 101 - VAV-1,AHU-1,AHU-1,x', // new
      ',Test Building 9,,Room 5 - VAV-5,Test Building 9||Room 5 - VAV-5,AHU-1,AHU-1,x', // no unit
    ].join('\r\n') + '\r\n');
    const csvSame = path.join(dir, '2026-12-23-air-list-same.csv');
    fs.writeFileSync(csvSame, head + ',Test Building 1,,Room 101 - VAV-1,Test Building 1||Room 101 - VAV-1,AHU 1,AHU-1,x\r\n');
    const before = await S.page.evaluate((k) => JSON.stringify(DB.get(k, null)), KEY);
    const previewed = await actDump(S, async () => { await S.page.setInputFiles('#ec-air-file', csv); await S.page.waitForSelector('#ec-air-import'); });
    check(previewed.writes.length === 0 && previewed.changed.length === 0, '3: reading the file and showing the preview writes nothing (' + short(previewed) + ')');
    const preview = await S.page.innerText('#ec-air-import');
    check(/New: 2\./.test(preview) && /Changed: 1\./.test(preview) && /Equal: 0\./.test(preview) && /Matches no unit: 1\./.test(preview), '3: the preview counts: 2 new, 1 changed, 0 equal, 1 no unit');
    check(/Test Building 1 \/ Room 101 - VAV-1: AHU-1 -> AHU-2/.test(await S.page.innerText('[data-ec-air-changed]')), '3: a changed link shows the old and the new value');
    check(/Test Building 9 \/ Room 5 - VAV-5 \/ air handler AHU-1: No unit of the points list matches/.test(await S.page.innerText('[data-ec-air-unmatched]')), '3: a line that matches no unit is listed with its reason');
    check((await S.page.innerText('[data-ec-air-import-save]')) === 'Save 3 air handlers', '3: the button says what it saves');
    await shot(S, 'import-preview', 1920);
    const cancelImport = await actDump(S, async () => { await S.page.click('[data-ec-air-cancel]'); });
    check(cancelImport.writes.length === 0 && (await S.page.evaluate((k) => JSON.stringify(DB.get(k, null)), KEY)) === before, '3: Cancel saves nothing');
    await S.page.setInputFiles('#ec-air-file', csv);
    await S.page.waitForSelector('#ec-air-import');
    const confirmed = await actDump(S, async () => { await S.page.click('[data-ec-air-import-save]'); });
    check(JSON.stringify(keysOf(confirmed)) === JSON.stringify([KEY]), '3: the confirm changes only the air source key, in one change (' + short(confirmed) + ')');
    check(confirmed.writes.filter((w) => String(w.key || w).indexOf('airsource') >= 0).length <= 1, '3: one write for the key (' + confirmed.writes.length + ' data writes)');
    after = await S.page.evaluate((k) => DB.get(k, null), KEY);
    check(after.links['Test Building 1||Room 101 - VAV-1'].source === 'AHU-2' && after.links['Test Building 1||Room 102 - VAV-2'].source === 'AHU-1' && after.links['Test Building 2||Room 101 - VAV-1'].source === 'AHU-1', '3: the three links are saved');
    check(after.links['Test Building 1||Room 101 - VAV-1'].from === 'Import air handlers: 2026-12-23-air-list.csv', '3: the link says which file it came from');
    texts = await tableTexts(S);
    check(airOf(texts, 'Test Building 1', 'Room 101 - VAV-1') === 'Fed by AHU-2' && airOf(texts, 'Test Building 2', 'Room 101 - VAV-1') === 'Fed by AHU-1', '3: the table shows the imported air handlers');
    await S.page.setInputFiles('#ec-air-file', csvSame);
    await S.page.waitForSelector('#ec-air-import');
    const second = await S.page.innerText('#ec-air-import');
    check(/New: 0\./.test(second) && /Changed: 1\./.test(second) && /AHU-2 -> AHU-1/.test(second), '3: a link that is saved is replaced only after the preview shows old and new');
    await S.page.click('[data-ec-air-cancel]');

    // ---- 2b: the Excel file
    const dl = await c.download(S, () => S.page.click('#ec-export')).catch(() => null);
    if (dl) {
      const sheets = await c.readXlsx(dl.buf);
      const sheet = sheets.Checklist || sheets[Object.keys(sheets)[0]];
      const cells = Object.keys(sheet);
      check(sheet.M1 === 'Air handler' && cells.some((k) => /^M\d+$/.test(k) && sheet[k] === 'Fed by AHU-2'), '2: the Excel file has the Air handler column with the values (M1 = ' + sheet.M1 + ')');
    } else console.log('  INFO the Excel library did not load in this run (it loads from the internet): the Excel column is not verified here');
  } finally { await S.close(); }

  // ---- 5: 1366
  const S2 = await openApp('air-checklist-1366', (b) => { b[MX(PID)] = matrixOf(rows); b['en_audit_' + PID] = { findings: [], edits: {}, evidence: {}, pictureMap: [] }; b[KEY] = links; }, srv, 1366);
  try {
    await gotoMatrix(S2, PID);
    await S2.page.click('#em-checklist-btn');
    await sleep(900);
    await shot(S2, 'checklist', 1366);
    check((await sideways(S2, '#em-table-wrap')) <= 1, '5: no sideways scroll at 1366 (' + (await sideways(S2, '#em-table-wrap')) + ')');
  } finally { await S2.close(); }
}

async function vavCheckPart(srv, dir) {
  const programs = ['Room 1 - VAV-1', 'Room 2 - VAV-2', 'Room 3 - VAV-3', 'Room 4 - VAV-4', 'Room 5 - FPB-1', 'Room 6 - FPB-2'];
  const locationOf = (i) => (i % 2 ? F.LOC_B : F.LOC_A);
  // the project calls the building "Synth Hall", WebCTRL (the report and the paths) calls it "Test Building"
  const rows = programs.map((name, i) => row('Synth Hall', name, name.indexOf('FPB') > 0 ? 'fpb' : 'vav', locationOf(i)));
  // a row of a points list with no path counts when the units prove that the two names are one building (btTzBuildingOfUnits: 5 of the 6 units of the report
  // are in Synth Hall). The same unit name in another building is never taken for this box.
  rows[5] = row('Synth Hall', programs[5], 'fpb', '');
  rows[4] = row('Far Annex', programs[4], 'fpb', '');
  rows.push(row('Synth Hall', 'AHU-1', 'ahu', '/Test District/Test Building/Mech'), row('Synth Hall', 'AHU-2', 'ahu', '/Test District/Test Building/Mech'));
  const link = (name, source) => ({ source, basis: 'confirmed', from: 'Test list', by: 'Tester', at: '2026-12-22T10:00:00.000Z' });
  const links = { v: 1, savedAt: 'x', links: { [rows[0].id]: link(0, 'AHU-1'), [rows[1].id]: link(1, 'AHU-1'), [rows[2].id]: link(2, 'AHU-2'), [rows[4].id]: link(4, 'AHU-1'), [rows[5].id]: link(5, 'AHU-2') } };
  const lines = [];
  programs.forEach((program, i) => lines.push(...F.boxRows(locationOf(i), program, {}, [])));
  const report = path.join(dir, 'report1700000000000.csv');
  fs.writeFileSync(report, F.csvText(lines));
  const S = await openApp('air-vavcheck', (b) => { b[MX(PID)] = matrixOf(rows); b[KEY] = links; }, srv, 1920);
  const P = S.page;
  try {
    await P.evaluate(() => localStorage.setItem('ch_vavcheck_tree', 'hidden'));
    await P.click('[data-sidebar-id="vavcheck"]');
    await P.waitForSelector('#vavcheck-host .vc');
    await P.selectOption('#vc-project', String(PID));
    await P.setInputFiles('#vc-file', report);
    await P.waitForSelector('#vc-summary');
    const lineOf = (tag) => P.evaluate((t) => { const r = [...document.querySelectorAll('#vc-table tbody tr.vc-row')].find((x) => x.querySelector('.vc-tag').textContent === t); return r ? r.querySelector('.vc-air').textContent : null; }, tag);
    check((await lineOf('Room 1 - VAV-1')) === 'Fed by AHU-1' && (await lineOf('Room 3 - VAV-3')) === 'Fed by AHU-2', '4: the list shows the air handler of a box (' + (await lineOf('Room 1 - VAV-1')) + ', ' + (await lineOf('Room 3 - VAV-3')) + ')');
    check((await lineOf('Room 4 - VAV-4')) === 'Air handler not known', '4: a box with no link says "Air handler not known"');
    check((await lineOf('Room 6 - FPB-2')) === 'Fed by AHU-2', '4: a box whose unit has no WebCTRL path is found in the project building that the report building is');
    check((await lineOf('Room 5 - FPB-1')) === 'Air handler not known', '4: a unit with the same name in another building is not this box');
    const options = await P.evaluate(() => [...document.querySelectorAll('#vc-air option')].map((o) => o.textContent));
    check(JSON.stringify(options) === JSON.stringify(['All air handlers', 'AHU-1', 'AHU-2', 'Not known']), '4: the filter lists all, each air handler of the building, Not known (' + options.join(' | ') + ')');
    const shown = async () => P.evaluate(() => [...document.querySelectorAll('#vc-table tbody tr.vc-row .vc-tag')].map((e) => e.textContent).sort());
    await P.selectOption('#vc-air', 'AHU-1');
    check(JSON.stringify(await shown()) === JSON.stringify(['Room 1 - VAV-1', 'Room 2 - VAV-2']) && /Showing 2 of 6/.test(await P.innerText('#vc-shown')), '4: filter AHU-1 shows its 2 boxes (' + (await P.innerText('#vc-shown')) + ')');
    await P.selectOption('#vc-air', '__none');
    check((await shown()).length === 2 && /Showing 2 of 6/.test(await P.innerText('#vc-shown')), '4: filter Not known shows the 2 boxes with no link');
    await P.selectOption('#vc-air', '');
    check((await shown()).length === 6, '4: All air handlers shows all 6 boxes');
    await P.click('#vc-table tbody tr.vc-row');
    await P.waitForSelector('.vc-dtbl');
    check(/Fed by AHU-|Air handler not known/.test(await P.innerText('.vc-detail:not([hidden]) div')), '4: the box detail names the air handler');
    await shot(S, 'vavcheck', 1920);
    check((await sideways(S, '#vavcheck-host')) <= 1, '5: VAV Check: no sideways scroll at 1920');
    const dl = await c.download(S, () => P.click('#vc-export')).catch(() => null);
    if (dl) {
      const sheets = await c.readXlsx(dl.buf);
      const sheet = sheets['VAV Check'];
      const lastCol = Object.keys(sheet).filter((k) => /^[A-Z]+1$/.test(k)).pop();
      const values = Object.keys(sheet).filter((k) => k.replace(/\d+$/, '') === lastCol.replace(/\d+$/, '')).map((k) => sheet[k]);
      check(sheet[lastCol] === 'Air handler' && values.indexOf('AHU-1') >= 0 && values.indexOf('Not known') >= 0, '4: the Excel file has the Air handler column (' + values.join(', ') + ')');
    } else console.log('  INFO the Excel library did not load in this run: the VAV Check Excel column is not verified here');
    await P.setViewportSize({ width: 1366, height: 768 });
    await sleep(400);
    await shot(S, 'vavcheck', 1366);
    check((await sideways(S, '#vavcheck-host')) <= 1, '5: VAV Check: no sideways scroll at 1366');
  } finally { await S.close(); }
}

(async () => {
  const srv = await lib.startServer(REPO);
  const dir = TMP.mkTmpDir('air-links-');
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await checklistPart(srv, dir);
    await vavCheckPart(srv, dir);
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
    TMP.rmTmp(dir);
  }
  console.log('[air handler links page] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
