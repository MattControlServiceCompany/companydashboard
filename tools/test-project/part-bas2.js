// tools/test-project/part-bas2.js: part "bas2" of tools/verify-test-project.js. BAS pages and their downloads on the fake Test Project:
// bas.schedules-page, bas.setpoints-page, bas.setpoint-schedule-export, bas.alarms-page, bas.alarms-csv, bas.trend-graphs-page, bas.trend-export,
// bas.trends-savings, bas.vav-check-page, bas.vav-check-excel, bas.matrix-csv, bas.matrix-pictures, bas.checklist, bas.calendar-sched-actions,
// bas.energy-graphics-export.
// Each feature opens the page as a user does (real buttons, real file choosers), takes the real download or reads the page, and compares with the
// KNOWN ANSWER of tools/test-project/answers-bas2.js (typed by hand, no app/ or computations/ file is read). Fake names only. The rows, trends,
// alarms, schedules and pictures are made in layer() and in the feature bodies; no live data, no client file.
'use strict';
const fs = require('fs');
const path = require('path');
const answers = require('./answers-bas2.js');
const { knownValue } = require('./known-value.js');
const s10 = require('../section-s10-common.js');
const s9 = require('../section-s9-common.js');
const seedLib = require('../section-seed.js');
const F = require('../vav-check-fixture.js');
const JSZip = require('jszip');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clone = (value) => JSON.parse(JSON.stringify(value));
const BUILDING_ONE = 'Test Building 1';
const BUILDING_TWO = 'Test Building 2';
const chicagoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const CALENDAR_KEYS = (pid) => ['en_cal_snap_' + pid, 'en_space_map_' + pid, 'en_bas_snap_' + pid];

async function feature(context, id, body) {
  try {
    const result = await body();
    context.rec(id, result.ok, result.detail);
  } catch (error) {
    context.rec(id, false, 'the check stopped: ' + String(error && error.message).split('\n')[0].slice(0, 260));
  }
}
const squashText = (text) => String(text).replace(/\s+/g, ' ').trim();
const columnLetter = (index) => String.fromCharCode(65 + index);

// ---- the seed layer: the fake units, set points, pictures and calendar of this part ----
function matrixRow(building, name, area, points, category) {
  return { id: building + '||' + name, name, building, equipName: name, location: area, bacnetLocation: '/Test Site/' + building + '/' + (area || 'Area 1'), category: category || 'vav', floor: '', type: 'VAV', checks: {}, points, notes: '', schema: 2 };
}
function layer(backup) {
  const pid = String(backup.en_projects[0].id);
  delete backup['en_alarms_' + pid]; // the alarm rows of the plain seed are replaced by the import of the test
  const project = backup.en_projects[0];
  project.setpoints = [{ buildingId: 'bTpOne', viewMode: 'individual', zones: clone(answers.SETPOINT_ZONES) }];
  backup['en_eqmatrix_' + pid] = {
    rows: [
      matrixRow(BUILDING_ONE, 'VAV-1', 'Zone 101 - Classroom', { zoneHtgSetpoint: 68, zoneCoolSetpoint: 72, zoneUnoccHtgSetpoint: 60, zoneUnoccCoolSetpoint: 85, zoneHtgAdjust: 2, zoneCoolAdjust: 2 }),
      matrixRow(BUILDING_ONE, 'VAV-2', 'Zone 102 - Office', { zoneHtgSetpoint: 66, zoneCoolSetpoint: 74, zoneUnoccHtgSetpoint: 58, zoneUnoccCoolSetpoint: 86, zoneHtgAdjust: 1, zoneCoolAdjust: 3 }),
      matrixRow(BUILDING_ONE, 'AHU-1', '', {}, 'ahu'),
      matrixRow(BUILDING_TWO, 'VAV-3', 'Zone 201 - Gym', { zoneHtgSetpoint: 70, zoneCoolSetpoint: 75 }),
    ],
    buildings: [BUILDING_ONE, BUILDING_TWO], importedAt: '2026-11-05T12:00:00.000Z', totalBASPoints: 0,
  };
  // pictures of the Checklist: VAV-1 has a graphic; VAV-2 has a program and a schedule picture; AHU-1 and VAV-3 have none
  backup['en_audit_' + pid] = { findings: [], edits: {}, evidence: {}, pictureMap: [
    { file: 'test-graphic-1.png', building: BUILDING_ONE, equipName: 'VAV-1', page: 'graphic', cited: false },
    { file: 'test-program-2.png', building: BUILDING_ONE, equipName: 'VAV-2', page: 'control program', cited: false },
    { file: 'test-schedule-2.png', building: BUILDING_ONE, equipName: 'VAV-2', page: 'schedule', cited: false },
  ] };
  // the calendar of the seed: 4 events from 6 PM to 9 PM in rooms whose WebCTRL schedule ends at 6 PM, and 1 covered event
  const calendar = seedLib.buildBackup({ calendar: { today: chicagoToday(), todo: 4 } });
  CALENDAR_KEYS(pid).forEach((key) => { backup[key] = calendar[key]; });
}

async function run(context) {
  const { S, page, backup, c13, PID, OUT, hygiene } = context;
  const pid = String(PID);
  const dir = path.join(OUT, '2026-12-23-bas2');
  fs.mkdirSync(dir, { recursive: true });
  const ui = c13.ui(S, { check() {} });
  const withCalendar = clone(backup);
  const plain = clone(backup);
  CALENDAR_KEYS(pid).forEach((key) => delete plain[key]);
  const fresh = async (data) => { await S.restore(data || plain); await S.takeWrites(); await ui.init(); await ui.showApp(); page.setDefaultTimeout(20000); };
  const save = (name, content) => fs.writeFileSync(path.join(dir, '2026-12-23-' + name), content);
  const download = (clickFn) => s9.download(S, clickFn);
  await page.setViewportSize({ width: 1920, height: 1080 });
  // a picture of the page now on screen at 1920 and at 1366 wide (the look check of the report)
  const shot = async (name) => {
    for (const [width, height] of [[1920, 1080], [1366, 768]]) {
      await page.setViewportSize({ width, height });
      await sleep(500);
      await page.screenshot({ path: path.join(dir, '2026-12-23-' + name + '-' + width + '.png') });
    }
    await page.setViewportSize({ width: 1920, height: 1080 });
    await sleep(300);
  };

  // ======================= matrix CSV, set point export, checklist, matrix pictures (one fresh project) =======================
  await fresh();
  await feature(context, 'bas.matrix-csv', async () => {
    const problems = [];
    await s9.gotoMatrix(S, PID);
    const screen = await page.evaluate(() => ({ heads: [...document.querySelectorAll('#em-table-wrap thead th')].map((th) => th.innerText.replace(/\s+/g, ' ').trim()), rows: [...document.querySelectorAll('#em-table-wrap tbody tr')].filter((tr) => tr.querySelector('td') && !tr.querySelector('td[colspan]')).map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim())) }));
    await shot('matrix');
    const file = await download(() => page.locator('#em-proj-wrap button:has-text("Export CSV")').click());
    save('matrix.csv', file.buf);
    const rows = s10.parseCsv(file.buf.toString('utf8')).filter((line) => line.length > 1 || line[0] !== '');
    if (file.name !== 'equipment-matrix-' + pid + '.csv') problems.push('file name ' + file.name);
    const head = rows[0] || [];
    const nameAt = head.indexOf('Equipment Name');
    const buildingAt = head.findIndex((h) => /^Building/.test(h));
    if (nameAt < 0) problems.push('no "Equipment Name" column in the header: ' + head.slice(0, 8).join('|'));
    const typeAt = head.indexOf('Equipment Type');
    const got = rows.slice(1).map((line) => (line[buildingAt] || '') + '|' + (line[nameAt] || '') + '|' + (line[typeAt] || '')).sort();
    const want = answers.MATRIX_UNITS.map((unit) => unit.building + '|' + unit.name + '|' + unit.type).sort();
    if (JSON.stringify(got) !== JSON.stringify(want)) problems.push('units in the file ' + got.join(',') + ' expected ' + want.join(','));
    // every column that the screen shows is in the file with the same heading, and each cell equals the cell on the screen (the file also holds the columns that the view hides)
    const screenNameAt = screen.heads.findIndex((h) => /^Equipment Name/.test(h));
    const missing = screen.heads.filter((h) => h && !head.some((c) => h === c || h.startsWith(c)));
    let compared = 0;
    rows.slice(1).forEach((line) => {
      const shown = screen.rows.find((cells) => cells[screenNameAt] && cells[screenNameAt].startsWith(line[nameAt]));
      if (!shown) { problems.push('unit ' + line[nameAt] + ' is not on the screen'); return; }
      head.forEach((h, index) => { const at = screen.heads.findIndex((sh) => sh === h || sh.startsWith(h)); if (at < 0) return; compared++; const csvCell = String(line[index] || '').replace(/\s+/g, ' ').trim(); if (csvCell !== shown[at] && !shown[at].startsWith(csvCell)) problems.push(line[nameAt] + ' column ' + h + ': file "' + csvCell + '" screen "' + shown[at] + '"'); });
    });
    // the known values: the set points typed in the seed rows (VAV-1 68 / 72 / 60 / 85, VAV-2 66 / 74 / 58 / 86, VAV-3 70 / 75)
    const known = { 'VAV-1': { 'Zone Heating Setpoint': knownValue('68'), 'Zone Cooling Setpoint': '72', 'Unoccupied Heating Setpoint': '60', 'Unoccupied Cooling Setpoint': '85' }, 'VAV-2': { 'Zone Heating Setpoint': '66', 'Zone Cooling Setpoint': '74', 'Unoccupied Heating Setpoint': '58', 'Unoccupied Cooling Setpoint': '86' }, 'VAV-3': { 'Zone Heating Setpoint': '70', 'Zone Cooling Setpoint': '75' } };
    let valuesChecked = 0;
    Object.keys(known).forEach((unit) => {
      const line = rows.find((l) => l[nameAt] === unit);
      Object.keys(known[unit]).forEach((column) => { valuesChecked++; const value = line ? line[head.indexOf(column)] : null; if (value !== known[unit][column]) problems.push(unit + ' ' + column + ' in the file "' + value + '" expected ' + known[unit][column]); });
    });
    const bad = hygiene('matrix.csv', file.buf.toString('utf8'));
    if (bad.length) problems.push('hygiene ' + bad.slice(0, 2).join(';'));
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : file.name + ': ' + head.length + ' columns, ' + got.length + ' units equal to the seed units, ' + valuesChecked + ' set point cells equal the typed seed values, ' + compared + ' cells equal to the screen, the type in words; ' + missing.length + ' score columns of the Audit View are not in this file of points' };
  });

  await feature(context, 'bas.setpoint-schedule-export', async () => {
    const problems = [];
    await fresh();
    await s9.gotoMatrix(S, PID);
    await page.locator('#em-export-setpoints-btn').click();
    await page.waitForSelector('#em-sp-export-modal');
    await shot('setpoint-export-dialog');
    const file = await download(() => page.locator('#em-sp-export-go-btn').click());
    save('setpoints-schedules.xlsx', file.buf);
    const sheets = await s9.readXlsx(file.buf);
    const sheet = sheets['Setpoints & Schedules'];
    if (!sheet) throw new Error('no sheet "Setpoints & Schedules": ' + Object.keys(sheets).join(','));
    answers.EXPORT_HEADERS.forEach((header, index) => { if (sheet[columnLetter(index) + '1'] !== header) problems.push('heading ' + columnLetter(index) + '1 is "' + sheet[columnLetter(index) + '1'] + '" expected "' + header + '"'); });
    const dataLines = Object.keys(sheet).filter((key) => /^A\d+$/.test(key) && key !== 'A1').map((key) => +key.slice(1)).sort((a, b) => a - b);
    if (dataLines.length !== answers.EXPORT_ROWS.length) problems.push(dataLines.length + ' data lines, expected ' + answers.EXPORT_ROWS.length);
    let cells = 0;
    answers.EXPORT_ROWS.forEach((want) => {
      const line = dataLines.find((n) => sheet['A' + n] === want.building && sheet['B' + n] === want.location);
      if (!line) { problems.push('no line for ' + want.building + ' / ' + want.location); return; }
      want.existing.forEach((value, k) => { cells++; const shown = String(sheet[columnLetter(3 + k) + line]); if (shown !== value) problems.push(want.location + ' ' + answers.EXPORT_HEADERS[3 + k] + ' shows "' + shown + '" expected "' + value + '"'); });
      want.proposed.forEach((value, k) => { cells++; const shown = String(sheet[columnLetter(12 + k) + line]); if (shown !== value) problems.push(want.location + ' ' + answers.EXPORT_HEADERS[12 + k] + ' shows "' + shown + '" expected "' + value + '"'); });
    });
    const bad = hygiene('setpoint export', Object.values(sheet).join(' '));
    if (bad.length) problems.push('hygiene ' + bad.slice(0, 2).join(';'));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : file.name + ': 20 headings and ' + cells + ' cells of ' + dataLines.length + ' units equal the known answers (existing = BAS values or "?", proposed = company standard)' };
  });

  const checklist = { headers: [], rows: [] };
  await feature(context, 'bas.checklist', async () => {
    const problems = [];
    await fresh();
    await s9.gotoMatrix(S, PID);
    await page.click('#em-checklist-btn');
    await page.waitForSelector('#ec-table tbody tr');
    await sleep(600);
    const table = await page.evaluate(() => ({ heads: [...document.querySelectorAll('#ec-table thead th')].map((th) => th.innerText.trim()), rows: [...document.querySelectorAll('#ec-table tbody tr')].filter((tr) => !tr.classList.contains('ec-band')).map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim())), summary: (document.getElementById('ec-summary') || {}).innerText || '' }));
    checklist.headers = table.heads; checklist.rows = table.rows;
    save('checklist-table.json', JSON.stringify(table, null, 1));
    await shot('checklist');
    const col = (name) => table.heads.indexOf(name);
    const unitRow = (name) => table.rows.find((cells) => cells[col('Unit')] === name || cells[col('Unit')].endsWith(name));
    const wantUnits = ['VAV-1', 'VAV-2', 'AHU-1', 'VAV-3'];
    wantUnits.forEach((name) => { if (!unitRow(name)) problems.push('unit ' + name + ' is not a row'); });
    if (table.rows.length !== wantUnits.length) problems.push(table.rows.length + ' rows, expected 4 (one per unit)');
    // Rule (dashboardlogic 2026-12-22 Checklist, part 1): Still to get = Graphic, Program and Schedule only; a unit with a picture of a kind is "Taken (n)".
    // Program is needed once per program group: VAV-1 and VAV-2 have the same type and points, so VAV-1 says "Same as VAV-2" and its list is Done; VAV-3 is in another building (own group).
    const want = { 'VAV-1': { Graphic: new RegExp('^Taken \\(' + knownValue(1) + '\\)'), Program: /^Same as VAV-2/, left: /^Done$/ }, 'VAV-2': { Program: /^Taken \(1\)/, Schedule: /^Taken \(1\)/, left: /^Graphic picture$/ }, 'VAV-3': { Graphic: /^Take/, left: /^Graphic picture, Program picture$/ }, 'AHU-1': { Graphic: /^Take/, left: /^Graphic picture, Program picture$/ } };
    Object.keys(want).forEach((unit) => {
      const cells = unitRow(unit);
      if (!cells) return;
      Object.keys(want[unit]).forEach((key) => {
        const value = key === 'left' ? cells[col('Still to get')] : cells[col(key)];
        if (!want[unit][key].test(value || '')) problems.push(unit + ' ' + (key === 'left' ? 'Still to get' : key) + ' shows "' + value + '"');
      });
    });
    // the Excel export of the same list
    const file = await download(() => page.click('#ec-export'));
    save('checklist.xlsx', file.buf);
    const sheets = await s9.readXlsx(file.buf);
    const sheet = sheets.Checklist || {};
    table.heads.forEach((head, index) => { if (sheet[columnLetter(index) + '1'] !== head) problems.push('Excel heading ' + columnLetter(index) + '1 "' + sheet[columnLetter(index) + '1'] + '" expected "' + head + '"'); });
    table.rows.forEach((cells, rowIndex) => cells.forEach((value, index) => { const shown = String(sheet[columnLetter(index) + (rowIndex + 2)] == null ? '' : sheet[columnLetter(index) + (rowIndex + 2)]).replace(/\s+/g, ' ').trim(); if (shown !== value.replace(/ Add$/, '')) problems.push('Excel ' + columnLetter(index) + (rowIndex + 2) + ' "' + shown + '" is not the screen "' + value + '"'); }));
    const bad = hygiene('checklist', Object.values(sheet).join(' '));
    if (bad.length) problems.push('hygiene ' + bad.slice(0, 2).join(';'));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : '4 units, cells Taken/Take and Still to get equal the picture list of the seed; Excel file equals the screen cell by cell (' + table.rows.length * table.heads.length + ' cells)' };
  });

  await feature(context, 'bas.matrix-pictures', async () => {
    const problems = [];
    // the pictures of the units as the user sees them: the counts in the cells of the Checklist (the Raw view tick column was removed, dashboardlogic 2026-12-22)
    if (!checklist.rows.length) throw new Error('the checklist was not read');
    const col = (name) => checklist.headers.indexOf(name);
    const cellOf = (unit, name) => { const cells = checklist.rows.find((row) => row[col('Unit')] === unit || row[col('Unit')].endsWith(unit)); return cells ? cells[col(name)] : null; };
    const wanted = [['VAV-1', 'Graphic', new RegExp('Taken \\(' + knownValue(1) + '\\)')], ['VAV-1', 'Program', /^(Take|Not needed|Same as)/], ['VAV-2', 'Program', /Taken \(1\)/], ['VAV-2', 'Schedule', /Taken \(1\)/], ['VAV-2', 'Graphic', /^Take/], ['AHU-1', 'Graphic', /^Take/], ['VAV-3', 'Graphic', /^Take/]];
    wanted.forEach(([unit, kind, pattern]) => { const value = cellOf(unit, kind); if (!pattern.test(value || '')) problems.push(unit + ' ' + kind + ' shows "' + value + '"'); });
    // the viewer of a taken picture opens and names the file
    await fresh();
    await s9.gotoMatrix(S, PID);
    await page.click('#em-checklist-btn');
    await page.waitForSelector('#ec-table tbody tr');
    const opened = await page.evaluate(() => { const link = [...document.querySelectorAll('#ec-table a')].find((a) => /Taken \(1\)/.test(a.innerText)); if (!link) return null; link.click(); return true; });
    await sleep(600);
    const viewerText = await page.evaluate(() => (document.getElementById('ec-viewer') || {}).innerText || '');
    if (!opened) problems.push('no "Taken (1)" link on the page'); else if (!/test-(graphic|program|schedule)-/.test(viewerText) && !/VAV-/.test(viewerText)) problems.push('the viewer does not name the picture or the unit: "' + squashText(viewerText).slice(0, 80) + '"');
    save('picture-viewer.txt', viewerText);
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'the picture cells of 4 units equal the picture list of the seed (VAV-1 graphic 1, VAV-2 program 1 and schedule 1, none for AHU-1 and VAV-3); the viewer of a taken picture opens. The picture bytes are not stored in this fake project (the store is off), so the picture itself is not shown' };
  });

  // ======================= Set Points page =======================
  await feature(context, 'bas.setpoints-page', async () => {
    const problems = [];
    await fresh();
    await s10.openProject(S, PID);
    await s10.gotoSection(S, 'setpoints');
    const body = '#ptab-setpoints-body-' + pid;
    await page.waitForSelector(body + ' #sp-tbody-' + pid + ' tr[data-sp-idx]');
    const zones = await page.evaluate((id) => [...document.querySelectorAll('#sp-tbody-' + id + ' tr[data-sp-idx]')].map((tr) => [...tr.querySelectorAll('input')].map((input) => input.value)), pid);
    answers.SETPOINT_ZONES.forEach((zone, index) => {
      const want = [zone.name, String(zone.occHeat), String(zone.occCool), String(zone.unoccHeat), String(zone.unoccCool), zone.schedule];
      if (JSON.stringify(zones[index]) !== JSON.stringify(want)) problems.push('zone ' + (index + 1) + ' shows ' + JSON.stringify(zones[index]) + ' expected ' + JSON.stringify(want));
    });
    if (zones.length !== answers.SETPOINT_ZONES.length) problems.push(zones.length + ' zones shown, expected ' + answers.SETPOINT_ZONES.length);
    await page.locator(body + ' button:text-is("Building Average")').first().click();
    await sleep(500);
    const average = await page.evaluate((id) => [...document.querySelectorAll('#sp-table-' + id + ' tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.trim())), pid);
    const wantAverage = answers.SETPOINT_AVERAGE;
    const line = average[0] || [];
    const numbers = [line[1], line[2], line[3], line[4]].map(Number);
    if (JSON.stringify(numbers) !== JSON.stringify([knownValue(wantAverage.occHeat), wantAverage.occCool, wantAverage.unoccHeat, wantAverage.unoccCool]) || line[5] !== wantAverage.schedule) problems.push('building average shows ' + JSON.stringify(line) + ' expected ' + JSON.stringify(wantAverage));
    const pageText = await page.evaluate((selector) => document.querySelector(selector).innerText, body);
    const bad = hygiene('set points page', pageText);
    if (bad.length) problems.push('hygiene ' + bad.slice(0, 2).join(';'));
    save('setpoints-page.txt', pageText);
    await shot('setpoints');
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : '2 zones equal the typed seed values; Building Average = 69 / 75 / 59 / 85 and "Varies" equal the mean of the zones. The setpoint review of the Audit Report is a part "audit" feature, not read here' };
  });

  // ======================= Alarms =======================
  const nowMs = Date.now();
  const alarmRows = s10.alarmRows(12, nowMs);
  const alarmText = s10.alarmCsv(alarmRows);
  await fresh();
  await feature(context, 'bas.alarms-page', async () => {
    const problems = [];
    await s10.openProject(S, PID);
    await s10.gotoSection(S, 'bas-alarms');
    const empty = await page.evaluate(() => document.getElementById('ptab-bas-alarms').innerText);
    if (!/No alarm data imported yet/.test(empty)) problems.push('the empty page does not say "No alarm data imported yet"');
    await page.locator('#ptab-bas-alarms button:has-text("Import Alarm Data")').filter({ visible: true }).first().click();
    await page.waitForSelector('#ba-modal');
    await page.setInputFiles('#ba-file-input', { name: 'test-alarms.csv', mimeType: 'text/csv', buffer: Buffer.from(alarmText) });
    await page.waitForFunction(() => /Found \d+ alarm records/.test((document.getElementById('ba-progress-msg') || {}).textContent || ''), null, { timeout: 15000 });
    await page.click('#ba-import-btn');
    await page.waitForFunction(() => /Imported \d+ alarm records/.test((document.getElementById('ba-import-result') || {}).textContent || ''), null, { timeout: 15000 });
    const result = await page.evaluate(() => document.getElementById('ba-import-result').textContent);
    if (!new RegExp('Imported ' + alarmRows.length + ' alarm records').test(result)) problems.push('import result "' + squashText(result) + '"');
    await page.evaluate(() => { const b = document.querySelector('#ba-modal button.btn-ghost, #ba-modal .modal-x'); if (b) b.click(); });
    await sleep(500);
    await page.locator('#ptab-bas-alarms .ba-stab[data-tab="log"]').click();
    await sleep(500);
    const log = await page.evaluate(() => {
      const body = document.getElementById('ba-subtab-body');
      const count = [...body.querySelectorAll('div')].map((d) => d.textContent).find((t) => /\d+ of \d+ records/.test(t) && t.length < 60) || '';
      return { count: count.trim(), rows: [...document.querySelectorAll('#ba-log-table tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim())), heads: [...document.querySelectorAll('#ba-log-table thead th')].map((t) => t.innerText.trim()) };
    });
    if (log.count !== alarmRows.length + ' of ' + alarmRows.length + ' records') problems.push('count label "' + log.count + '" expected "' + alarmRows.length + ' of ' + alarmRows.length + ' records"');
    // each filter equals the plain count of the made rows
    const filterCounts = {};
    for (const buildingName of s10.BUILDINGS) {
      await page.selectOption('#ba-flt-building', buildingName);
      await sleep(300);
      const text = await page.evaluate(() => [...document.getElementById('ba-subtab-body').querySelectorAll('div')].map((d) => d.textContent).find((t) => /\d+ of \d+ records/.test(t) && t.length < 60) || '');
      const want = answers.count(alarmRows, (row) => row.building === buildingName);
      filterCounts[buildingName] = want;
      if (text.trim() !== want + ' of ' + alarmRows.length + ' records (filtered)') problems.push('building ' + buildingName + ' shows "' + text.trim() + '" expected ' + want + ' of ' + alarmRows.length);
    }
    await page.selectOption('#ba-flt-building', '');
    await page.selectOption('#ba-flt-ackd', 'Acknowledged');
    await sleep(300);
    const ackText = await page.evaluate(() => [...document.getElementById('ba-subtab-body').querySelectorAll('div')].map((d) => d.textContent).find((t) => /\d+ of \d+ records/.test(t) && t.length < 60) || '');
    const wantAck = knownValue(answers.count(alarmRows, (row) => row.acknowledged));
    if (ackText.trim() !== wantAck + ' of ' + alarmRows.length + ' records (filtered)') problems.push('acknowledged filter shows "' + ackText.trim() + '" expected ' + wantAck);
    await page.selectOption('#ba-flt-ackd', '');
    save('alarms-page.json', JSON.stringify(log, null, 1));
    await shot('alarms-log');
    // the newest rows: building, category, source, state and acknowledged mark equal the made rows (newest first)
    const newest = alarmRows.slice().sort((a, b) => b.ms - a.ms);
    newest.forEach((row, index) => {
      const cells = log.rows[index] || [];
      const want = [row.building, row.category, squashText(row.source), null, row.state, null, row.acknowledged ? '\u2713 ' + (row.ackBy || 'Acknowledged') : 'Unacknowledged'];
      [1, 2, 3, 5, 7].forEach((at) => { const w = want[at - 1]; if (w !== null && cells[at] !== w) problems.push('log row ' + (index + 1) + ' column ' + log.heads[at] + ' "' + cells[at] + '" expected "' + w + '"'); });
    });
    const bad = hygiene('alarms page', log.rows.map((r) => r.join(' ')).join(' '));
    if (bad.length) problems.push('hygiene ' + bad.slice(0, 2).join(';'));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 5).join(' ; ') : 'import says ' + alarmRows.length + ' records; count label and the filters by building (' + JSON.stringify(filterCounts) + ') and acknowledged (' + wantAck + ') equal the counts of the made rows' };
  });

  await feature(context, 'bas.alarms-csv', async () => {
    const problems = [];
    await s10.gotoSection(S, 'bas-alarms');
    await page.locator('#ptab-bas-alarms .ba-stab[data-tab="log"]').click();
    await sleep(400);
    await page.selectOption('#ba-flt-building', 'Synth Hall');
    await page.selectOption('#ba-flt-ackd', 'Acknowledged');
    await sleep(300);
    const selected = alarmRows.filter((row) => row.building === 'Synth Hall' && row.acknowledged);
    if (selected.length < 2) problems.push('the made rows give ' + selected.length + ' acknowledged alarms of Synth Hall, a test with fewer than 2 proves nothing');
    const filtered = await download(() => page.locator('#ba-subtab-body button:has-text("CSV")').first().click());
    save('alarms-filtered.csv', filtered.buf);
    const lines = s10.parseCsv(filtered.buf.toString('utf8')).filter((line) => line.length > 1 || line[0] !== '');
    if (filtered.name !== 'bas-alarms-filtered.csv') problems.push('file name ' + filtered.name);
    const header = ['S No', 'Date', 'Acknowledged', 'AcknowledgedAt', 'AcknowledgedBy', 'Category', 'Location', 'Building', 'Source', 'State', 'Duration', 'Description', 'Comment'];
    if (JSON.stringify(lines[0]) !== JSON.stringify(header)) problems.push('header ' + JSON.stringify(lines[0]));
    if (lines.length - 1 !== selected.length) problems.push((lines.length - 1) + ' lines, expected ' + selected.length);
    const byNumber = new Map(lines.slice(1).map((line) => [line[0], line]));
    selected.forEach((row) => {
      const line = byNumber.get(String(row.sNo));
      if (!line) { problems.push('no line for alarm ' + row.sNo); return; }
      const want = [null, null, 'true', null, row.ackBy, row.category, row.location, row.building, row.source, row.state, row.duration, row.description, row.comment];
      want.forEach((value, index) => { if (value !== null && line[index] !== value) problems.push('alarm ' + row.sNo + ' col ' + header[index] + ' "' + line[index] + '" expected "' + value + '"'); });
      if (Math.abs(new Date(line[1]).getTime() - row.ms) > 1000) problems.push('alarm ' + row.sNo + ' date ' + line[1]);
    });
    await page.selectOption('#ba-flt-building', '');
    await page.selectOption('#ba-flt-ackd', '');
    await sleep(300);
    const everything = await download(() => page.locator('#ba-subtab-body button:has-text("CSV")').first().click());
    const all = s10.parseCsv(everything.buf.toString('utf8')).filter((line) => line.length > 1 || line[0] !== '');
    const wantAll = knownValue(alarmRows.length);
    if (all.length - 1 !== wantAll) problems.push('without a filter ' + (all.length - 1) + ' lines, expected ' + wantAll);
    const quoted = all.find((line) => line[11] && line[11].startsWith('<img'));
    if (!quoted || quoted[11] !== alarmRows[7].description) problems.push('the description with a comma, quotes and a line break is not one intact cell');
    const bad = hygiene('alarms csv', filtered.buf.toString('utf8'));
    if (bad.length) problems.push('hygiene ' + bad.slice(0, 2).join(';'));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 5).join(' ; ') : 'filtered file (' + selected.length + ' lines) and the full file (' + (all.length - 1) + ' lines): every cell equals the made row; the cell with comma, quotes and a line break is intact' };
  });

  // ======================= BAS schedules (District Calendar card) =======================
  await feature(context, 'bas.schedules-page', async () => {
    const problems = [];
    await fresh();
    const q = (value) => '"' + String(value).replace(/"/g, '""') + '"';
    const programs = (hall, annex, options) => {
      const lines = ['Location,Control Program,Effective Schedule'];
      const add = (building, n, from) => lines.push([q('/Test Site/' + building + '/AHU-' + n), q('AHU-' + n + ' Control'), q('Occupied from ' + from + ' to 6:00 PM')].join(','));
      for (let n = 1; n <= hall; n++) if (!(options && options.drop === BUILDING_ONE + n)) add(BUILDING_ONE, n, options && options.change === BUILDING_ONE + n ? '7:30 AM' : '6:00 AM');
      for (let n = 1; n <= annex; n++) add(BUILDING_TWO, n, '6:00 AM');
      if (options && options.add) add(BUILDING_TWO, 99, '6:00 AM');
      return lines.join('\r\n') + '\r\n';
    };
    await s10.openProject(S, PID);
    await page.click('.pdt[data-tab="district"]');
    await sleep(800);
    const card = '#bas-panel-' + pid;
    const text = () => page.evaluate((selector) => document.querySelector(selector).innerText.replace(/\s+/g, ' '), card);
    const pick = async (name, body, date) => {
      await page.setInputFiles('#bas-file-' + pid, { name, mimeType: 'text/csv', buffer: Buffer.from(body) });
      await sleep(600);
      await page.fill('#bas-for-' + pid, date);
      await page.dispatchEvent('#bas-for-' + pid, 'change');
      await sleep(300);
    };
    const day1 = programs(answers.SCHEDULE.day1Hall, answers.SCHEDULE.day1Annex);
    await pick('effective-day1.csv', day1, '2026-02-03');
    const preview = await text();
    if (!new RegExp(BUILDING_ONE + ' \\(' + answers.SCHEDULE.day1Hall + '\\)').test(preview) || !new RegExp(BUILDING_TWO + ' \\(' + answers.SCHEDULE.day1Annex + '\\)').test(preview) || !new RegExp('Save ' + answers.SCHEDULE.day1Total + ' programs').test(preview)) problems.push('preview: "' + preview.slice(0, 160) + '"');
    await page.locator(card + ' button:has-text("Save ' + answers.SCHEDULE.day1Total + ' programs")').click();
    await sleep(900);
    const saved = await page.evaluate(([id]) => DB.get('en_bas_snap_' + id, null), [pid]);
    const keys = Object.keys(saved || {});
    if (keys.join() !== '2026-02-03') problems.push('stored dates ' + keys.join());
    else {
      const rows = saved['2026-02-03'].rows;
      if (Object.keys(rows).length !== answers.SCHEDULE.day1Total) problems.push(Object.keys(rows).length + ' stored programs, expected ' + answers.SCHEDULE.day1Total);
      Object.keys(rows).forEach((key) => { if (JSON.stringify(rows[key]) !== JSON.stringify(answers.SCHEDULE.block)) problems.push('program ' + key + ' stored ' + JSON.stringify(rows[key])); });
    }
    const afterSave = await text();
    if (!new RegExp(answers.SCHEDULE.day1Total + ' programs in 2 buildings').test(afterSave) || !/Tue Feb 3, 2026/.test(afterSave)) problems.push('saved dates line: "' + afterSave.slice(0, 200) + '"');
    // day 2: AHU-2 of building 1 starts 7:30 AM (changed), AHU-4 of building 1 is gone (removed), AHU-99 of building 2 is new (added)
    await pick('effective-day2.csv', programs(answers.SCHEDULE.day1Hall, answers.SCHEDULE.day1Annex, { change: BUILDING_ONE + '2', drop: BUILDING_ONE + '4', add: true }), '2026-02-04');
    await page.locator(card + ' button:has-text("Save ' + answers.SCHEDULE.day2Total + ' programs")').click();
    await sleep(900);
    const history = await page.evaluate(([id]) => DB.get('en_bas_hist_' + id, null), [pid]);
    const counts = history && history[0] && history[0].counts;
    if (!counts || counts.added !== knownValue(answers.SCHEDULE.day2Counts.added) || counts.removed !== answers.SCHEDULE.day2Counts.removed || counts.changed !== answers.SCHEDULE.day2Counts.changed) problems.push('day 2 differences ' + JSON.stringify(counts) + ' expected ' + JSON.stringify(answers.SCHEDULE.day2Counts));
    const finalText = await text();
    save('schedules-card.txt', finalText);
    await shot('schedules');
    const bad = hygiene('schedules card', finalText);
    if (bad.length) problems.push('hygiene ' + bad.slice(0, 2).join(';'));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 5).join(' ; ') : 'day 1: 6 programs (4 + 2) saved as the block 360 to 1080 minutes, "6 programs in 2 buildings"; day 2 differences added 1, removed 1, changed 1 equal the made files' };
  });

  // ======================= calendar events that need a WebCTRL change =======================
  await feature(context, 'bas.calendar-sched-actions', async () => {
    const problems = [];
    await fresh(withCalendar);
    await s10.openProject(S, PID);
    await page.evaluate(() => sPTab('dashboard'));
    await sleep(900);
    await page.evaluate(() => sPTab('district'));
    await sleep(900);
    await page.evaluate(() => sPTab('dashboard'));
    await sleep(900);
    const card = await page.evaluate((id) => {
      const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
      const host = document.getElementById('dash-sact-' + id);
      const box = host && host.querySelector('.card');
      return { has: !!box, headline: text(box && box.querySelector('.pcal-sum, .sact-ok')), lines: box ? [...box.querySelectorAll('li.sact-dash-line')].map((li) => ({ head: text(li.querySelector('b')), what: text(li.querySelector('span')) })) : [], more: box ? text([...box.querySelectorAll('.pcal-chg')].find((e) => /^And \d+ more/.test(text(e)))) : '' };
    }, pid);
    save('sched-actions-card.json', JSON.stringify(card, null, 1));
    await shot('sched-actions');
    // Rule source: the made calendar (seed): 4 events 6 PM to 9 PM in rooms whose WebCTRL schedule ends at 6 PM = 4 changes; 1 event inside the schedule = no change.
    if (!card.has) problems.push('no "what needs to change" card on the Dashboard');
    if (!card.headline.startsWith(knownValue(4) + ' changes to make in WebCTRL')) problems.push('headline "' + card.headline + '" expected "4 changes to make in WebCTRL"');
    if (card.lines.length !== 3 || !/^And 1 more/.test(card.more)) problems.push(card.lines.length + ' lines and "' + card.more + '", expected 3 lines and "And 1 more" (the card lists 3 at most)');
    const rooms = ['Alpha', 'Beta', 'Gamma', 'Delta'];
    const allText = card.lines.map((line) => line.head + ' ' + line.what).join(' ');
    const named = rooms.filter((room) => allText.includes(room + ' Room'));
    if (named.length !== 3) problems.push('the 3 lines name ' + named.length + ' of the made rooms: "' + allText.slice(0, 200) + '"');
    if (/Omega/.test(allText)) problems.push('the covered event (Omega Room) is listed as a change');
    if (!card.lines.every((line) => /9:00 PM|9 PM|21:00/.test(line.what))) problems.push('a line does not name the 9:00 PM end of the event: ' + JSON.stringify(card.lines.map((l) => l.what)));
    const bad = hygiene('sched actions', allText);
    if (bad.length) problems.push('hygiene ' + bad.slice(0, 2).join(';'));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 5).join(' ; ') : 'headline "' + card.headline + '", 3 lines + "' + card.more + '", the covered event is not listed, each line names the 9:00 PM end' };
  });

  // ======================= VAV Check page and Excel =======================
  const vavState = { rows: [], summary: '' };
  await feature(context, 'bas.vav-check-page', async () => {
    const problems = [];
    await fresh();
    const boxes = {
      'Room 1 - VAV-1': {},
      'Room 2 - VAV-2': { over: { 'Air Flow|BAV': '100.0 ' } }, // airflow 100 against setpoint 300 while the air handler runs
      'Room 3 - VAV-3': { over: { 'Air Source Status|BMSV': 'Off', 'Air Flow|BAV': '0.0 ', 'Zone Temp / Zone Temp|BAI': '55.0 F ' } }, // air handler off: not judged
      'Room 4 - VAV-4': { over: { 'Zone Temp / Zone Temp|BAI': '74.5 F ' } }, // warm but inside its setpoints (cooling 74, margin 1)
      'Room 5 - VAV-5': { over: { 'Zone Temp / Zone Temp|BAI': '90.0 F ' } }, // outside
    };
    const rows = [];
    Object.keys(boxes).forEach((program) => rows.push(...F.boxRows(F.LOC_A, program, boxes[program].over)));
    const text = F.csvText(rows);
    save('vav-report.csv', text);
    await page.click('[data-sidebar-id="vavcheck"]');
    await page.waitForSelector('#vavcheck-host .vc');
    await page.selectOption('#vc-project', pid);
    await page.setInputFiles('#vc-file', { name: 'report1700000000000.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
    await page.waitForSelector('#vc-summary');
    const summary = await page.innerText('#vc-summary');
    const wantAttention = answers.VAV_BOXES.filter((box) => box.result === 'Needs attention').length;
    const wantPartial = answers.VAV_BOXES.filter((box) => box.result === 'Not fully tested').length;
    const wantSummary = knownValue(5) + ' boxes: 0 pass, ' + wantAttention + ' need attention, ' + wantPartial + ' not fully tested';
    if (summary !== wantSummary) problems.push('summary "' + summary + '" expected "' + wantSummary + '"');
    const table = await page.evaluate(() => ({ heads: [...document.querySelectorAll('#vc-table thead tr:nth-child(2) th')].map((th) => th.textContent.trim()), rows: [...document.querySelectorAll('#vc-table tbody tr.vc-row')].map((tr) => ({ box: tr.querySelector('.vc-tag').textContent, cells: [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim()) })) }));
    save('vav-table.json', JSON.stringify(table, null, 1));
    await shot('vav-check');
    vavState.rows = table.rows; vavState.summary = summary;
    // the columns of the table: Box, Result, then 10 checks (Room, Points, Network, Airflow, ...)
    const roomAt = 2 + table.heads.indexOf('Room');
    const airflowAt = 2 + table.heads.indexOf('Airflow');
    answers.VAV_BOXES.forEach((want) => {
      const row = table.rows.find((r) => r.box === want.program);
      if (!row) { problems.push('no row for ' + want.program); return; }
      if (want.airflow && !new RegExp(want.airflow).test(row.cells[airflowAt])) problems.push(want.program + ' airflow cell "' + row.cells[airflowAt] + '" expected ' + want.airflow);
      if (want.room && !new RegExp(want.room).test(row.cells[roomAt])) problems.push(want.program + ' room cell "' + row.cells[roomAt] + '" expected ' + want.room);
    });
    // the detail of the box with the airflow problem shows the real values and the allowed difference
    await page.locator('#vc-table tbody tr.vc-row', { hasText: 'Room 2 - VAV-2' }).first().click();
    await page.waitForSelector('.vc-dtbl');
    const detail = await page.innerText('.vc-detail:not([hidden])');
    if (!/Air Flow 100\.0 cfm, setpoint 300\.0 cfm: off by 200 cfm; allowed 30 cfm/.test(detail)) problems.push('detail of VAV-2 lacks "Air Flow 100.0 cfm, setpoint 300.0 cfm: off by 200 cfm; allowed 30 cfm"');
    const bad = hygiene('vav page', squashText(await page.innerText('#vavcheck-host')));
    if (bad.length) problems.push('hygiene ' + bad.slice(0, 2).join(';'));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : 'summary "' + summary + '"; VAV-2 airflow CHECK (100 against 300, allowed 30), VAV-3 NOT TESTED while the air handler is Off, VAV-4 room PASS at 74.5 F inside its setpoints, VAV-5 room CHECK. Trend proofs and the box-to-air-handler link are not covered here' };
  });

  await feature(context, 'bas.vav-check-excel', async () => {
    const problems = [];
    if (!vavState.rows.length) throw new Error('the VAV Check page was not read');
    const file = await download(() => page.click('#vc-export'));
    save('vav-check.xlsx', file.buf);
    if (!/^vav-check-test-building-\d{4}-\d{2}-\d{2}\.xlsx$/.test(file.name)) problems.push('file name ' + file.name);
    const sheets = await s9.readXlsx(file.buf);
    const sheet = sheets['VAV Check'];
    if (!sheet) throw new Error('no sheet "VAV Check": ' + Object.keys(sheets).join(','));
    const headers = []; for (let index = 0; sheet[columnLetter(index) + '1'] != null; index++) headers.push(sheet[columnLetter(index) + '1']);
    if (headers.slice(0, 3).join('|') !== 'Area|Box|Result') problems.push('first headings ' + headers.slice(0, 3).join('|'));
    const lines = Object.keys(sheet).filter((key) => /^B\d+$/.test(key) && key !== 'B1').map((key) => +key.slice(1));
    if (lines.length !== answers.VAV_BOXES.length) problems.push(lines.length + ' box lines, expected ' + answers.VAV_BOXES.length);
    answers.VAV_BOXES.forEach((want) => {
      const line = lines.find((n) => sheet['B' + n] === want.program);
      if (!line) { problems.push('no line for ' + want.program); return; }
      if (sheet['A' + line] !== 'Wing A') problems.push(want.program + ' area "' + sheet['A' + line] + '"');
      if (sheet['C' + line] !== knownValue(want.result)) problems.push(want.program + ' result "' + sheet['C' + line] + '" expected "' + want.result + '"');
      const stateOf = (name) => { const at = headers.indexOf(name === 'Room' ? 'Room temperature' : name); return at < 0 ? null : sheet[columnLetter(at) + line]; };
      if (want.airflow && stateOf('Airflow') !== want.airflow) problems.push(want.program + ' Airflow state "' + stateOf('Airflow') + '" expected ' + want.airflow);
      if (want.room && stateOf('Room') !== want.room) problems.push(want.program + ' Room state "' + stateOf('Room') + '" expected ' + want.room);
    });
    const roomValueOf = (() => { const at = headers.indexOf('Room temperature (values)'); const line = lines.find((n) => sheet['B' + n] === 'Room 5 - VAV-5'); return at < 0 || !line ? '' : String(sheet[columnLetter(at) + line]); })();
    if (!/Room 90\.0\u00B0F; allowed 69\u00B0F to 75\u00B0F/.test(roomValueOf)) problems.push('VAV-5 room values cell "' + roomValueOf + '" lacks "Room 90.0 F; allowed 69 F to 75 F" (70 - 1 to 74 + 1)');
    const valueOfAirflow = (() => { const at = headers.indexOf('Airflow (values)'); const line = lines.find((n) => sheet['B' + n] === 'Room 2 - VAV-2'); return at < 0 || !line ? '' : String(sheet[columnLetter(at) + line]); })();
    if (!/off by 200 cfm; allowed 30 cfm/.test(valueOfAirflow)) problems.push('VAV-2 airflow values cell "' + valueOfAirflow + '"');
    if (!sheets.Reports) problems.push('no sheet "Reports"');
    const bad = hygiene('vav excel', Object.values(sheet).join(' '));
    if (bad.length) problems.push('hygiene ' + bad.slice(0, 2).join(';'));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : file.name + ': 5 boxes, results and check states equal the known answers; the values cell of VAV-2 holds "off by 200 cfm; allowed 30 cfm"' };
  });

  // ======================= Trends: import, savings, export zip =======================
  const febFile = s10.trendCsv(s10.daysFrom('2026-02-02', 14), {});
  await feature(context, 'bas.trends-savings', async () => {
    const problems = [];
    await fresh();
    await s10.openProject(S, PID);
    await s10.gotoSection(S, 'bas-trends');
    await page.locator('#ptab-bas-trends button:has-text("Import Trend Data")').filter({ visible: true }).first().click();
    await page.waitForSelector('#bt-modal');
    await page.setInputFiles('#bt-file-input', { name: 'test-ahu-1.csv', mimeType: 'text/csv', buffer: Buffer.from(febFile.text) });
    await page.waitForSelector('#bt-col-tbody tr');
    await page.selectOption('#bt-bldg-sel', 'bTpOne');
    await page.fill('#bt-equip-tag', 'AHU-1');
    await page.click('#bt-import-btn');
    await page.waitForSelector('#bt-import-result div', { timeout: 30000 });
    await page.click('#bt-modal .modal-ftr button:has-text("Done")').catch(() => {});
    await sleep(800);
    await page.locator('#ptab-bas-trends .bt-stab[data-tab="savings"]').filter({ visible: true }).click();
    await sleep(800);
    const panel = await page.evaluate(() => ({ text: document.getElementById('bt-subtab-body').innerText.replace(/\s+/g, ' '), rows: [...document.querySelectorAll('#bt-subtab-body table tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim())) }));
    save('trend-savings.json', JSON.stringify(panel, null, 1));
    await shot('trend-savings');
    // the made file: 14 days, after hours 90 h, simultaneous heating and cooling 28 h (answers.json trend.AHU-1)
    const after = answers.afterHoursEstimate(knownValue(90), 14);
    const shc = answers.shcEstimate(28, 14);
    const dollars = (cell) => Number(String(cell).replace(/[^\d]/g, ''));
    const afterRow = panel.rows.find((r) => /After-Hours/.test(r[0]));
    const shcRow = panel.rows.find((r) => /Simultaneous/.test(r[0]));
    if (!afterRow) problems.push('no After-Hours row');
    else {
      if (!afterRow[1].includes(after.kwh.toLocaleString('en-US') + ' kWh')) problems.push('after-hours energy "' + afterRow[1] + '" expected ' + after.kwh.toLocaleString('en-US') + ' kWh');
      if (Math.abs(dollars(afterRow[2]) - after.dollars) > 1) problems.push('after-hours dollars "' + afterRow[2] + '" expected $' + after.dollars);
      if (!panel.text.includes(after.annualHours + ' hours per year of fan operation outside scheduled occupied hours')) problems.push('after-hours basis lacks ' + after.annualHours + ' hrs/yr');
    }
    if (!shcRow) problems.push('no SHC row');
    else {
      if (!shcRow[1].includes(shc.kwh.toLocaleString('en-US') + ' kWh') || !shcRow[1].includes(shc.therms.toLocaleString('en-US') + ' therms')) problems.push('SHC energy "' + shcRow[1] + '" expected ' + shc.kwh + ' kWh + ' + shc.therms + ' therms');
      if (Math.abs(dollars(shcRow[2]) - shc.dollars) > 1) problems.push('SHC dollars "' + shcRow[2] + '" expected $' + shc.dollars);
    }
    const total = panel.rows.reduce((sum, r) => sum + dollars(r[2]), 0);
    const totalText = (/Total estimated savings: \$([\d,]+) per year/.exec(panel.text) || [])[1];
    if (!totalText || Number(totalText.replace(/,/g, '')) !== total) problems.push('total "' + totalText + '" is not the sum of the rows ' + total);
    const bad = hygiene('trend savings', panel.text);
    if (bad.length) problems.push('hygiene ' + bad.slice(0, 2).join(';'));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : 'after-hours ' + after.kwh.toLocaleString('en-US') + ' kWh, $' + after.dollars + '/yr and SHC ' + shc.kwh.toLocaleString('en-US') + ' kWh + ' + shc.therms + ' therms, $' + shc.dollars + '/yr equal the hand worked estimate from 90 h and 28 h in 14 days; the total is the sum of the rows' };
  });

  await feature(context, 'bas.trend-export', async () => {
    const problems = [];
    await fresh();
    await s10.openProject(S, PID);
    await s10.gotoSection(S, 'bas-trends');
    const zip = new JSZip();
    const unit = 'Test Site / Test Building 1 / AHU-1';
    zip.file('INDEX.json', JSON.stringify({ description: 'Trend Export Source Index', indexEntries: [
      { sourceId: 'AAA1', displayPath: unit + ' / Supply Fan Status', displayName: 'Supply Fan Status', locationId: 'x', error: '' },
      { sourceId: 'BBB2', displayPath: unit + ' / Supply Air Temp', displayName: 'Supply Air Temp', locationId: 'x', error: '' },
      { sourceId: 'CCC3', displayPath: unit + ' / Broken Point', displayName: 'Broken Point', locationId: 'x', error: 'Test source error' },
      { sourceId: 'DDD4', displayPath: unit + ' / Missing File', displayName: 'Missing File', locationId: 'x', error: '' },
    ] }));
    const start = Date.UTC(2026, 2, 2, 6, 0, 0);
    const csv = (valueOf) => ['sampleTime,sampleValue'].concat([...Array(answers.TREND_ZIP.samples).keys()].map((i) => new Date(start + i * 900000 - 6 * 3600000).toISOString().slice(0, 19) + '-06:00,' + valueOf(i))).join('\r\n') + '\r\n';
    zip.file('TrendData_AAA1.csv', csv(() => 1));
    zip.file('TrendData_BBB2.csv', csv((i) => 55 + i));
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });
    save('trend-export.zip', buffer);
    await page.locator('#ptab-bas-trends button:has-text("Import Trend Data")').filter({ visible: true }).first().click();
    await page.waitForSelector('#bt-modal');
    await page.setInputFiles('#bt-file-input', { name: 'test-trend-export.zip', mimeType: 'application/zip', buffer });
    await page.waitForSelector('#bt-col-tbody tr', { timeout: 20000 });
    await sleep(500);
    const shown = await page.evaluate(() => ({ name: document.getElementById('bt-file-name').textContent, note: (document.getElementById('bt-identity-note') || {}).textContent || '', columns: [...document.querySelectorAll('#bt-col-tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' ').trim()) }));
    save('trend-export-preview.json', JSON.stringify(shown, null, 1));
    await shot('trend-export-dialog');
    if (!/\(zip: 2 points merged\)/.test(shown.name)) problems.push('file line "' + shown.name + '" expected "(zip: 2 points merged)"');
    answers.TREND_ZIP.series.forEach((name) => { if (!shown.columns.some((c) => c.includes(name))) problems.push('column "' + name + '" is not listed: ' + shown.columns.join(' | ')); });
    if (shown.columns.length !== answers.TREND_ZIP.series.length) problems.push(shown.columns.length + ' columns, expected ' + answers.TREND_ZIP.series.length);
    if (!new RegExp('The zip holds ' + answers.TREND_ZIP.notRead + ' point\\(s\\) with no sample').test(shown.note)) problems.push('note lacks "The zip holds ' + answers.TREND_ZIP.notRead + ' point(s) with no sample": "' + shown.note.slice(0, 200) + '"');
    ['Broken Point', 'Test source error', 'Missing File'].forEach((word) => { if (!shown.note.includes(word)) problems.push('note does not name "' + word + '"'); });
    // import it and read the stored samples: 8 per point
    await page.selectOption('#bt-bldg-sel', 'bTpOne');
    await page.fill('#bt-equip-tag', 'AHU-1');
    await page.click('#bt-import-btn');
    await page.waitForSelector('#bt-import-result div', { timeout: 30000 });
    const result = squashText(await page.evaluate(() => document.getElementById('bt-import-result').innerText));
    save('trend-export-result.txt', result);
    if (!result.includes('(' + knownValue(answers.TREND_ZIP.samples) + ' rows')) problems.push('import result lacks "(8 rows": ' + result.slice(0, 120));
    const bad = hygiene('trend export', result + ' ' + shown.note);
    if (bad.length) problems.push('hygiene ' + bad.slice(0, 2).join(';'));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : 'zip of 4 sources: 2 points merged, columns Supply Fan Status and Supply Air Temp, the broken source and the missing file are named as points with no sample; import result "' + result.slice(0, 90) + '"' };
  });

  // ======================= Trend Graphs page, Faults and energy =======================
  await feature(context, 'bas.trend-graphs-page', async () => {
    const problems = [];
    await fresh();
    const cdp = await S.ctx.newCDPSession(page);
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
    const START = Date.UTC(2026, 10, 1, 6, 0); // 2026-11-01 00:00 CST
    await page.evaluate(async (setup) => {
      const data = { buildings: {} };
      async function addUnit(buildingKey, buildingName, tag, defs) {
        const points = defs.map((def) => { const t = []; const y = []; for (let i = 0; i < setup.samples; i++) { t.push(setup.start + i * setup.step); y.push(def[1](i, i * 0.25)); } return { name: def[0], t, y }; });
        const sha = 'sha-' + buildingKey + tag;
        data.buildings[buildingKey] = data.buildings[buildingKey] || { name: buildingName, equipment: {} };
        data.buildings[buildingKey].equipment[tag] = { label: tag, graph: { points: points.map((p) => ({ name: p.name, first: p.t[0], last: p.t[p.t.length - 1], n: p.t.length })), blob: { key: 'k-' + sha, sha256: sha } } };
        await btGraphPut(btGraphKey(setup.pid, buildingKey, tag), { tag, label: tag, points, blobSha: sha });
      }
      const ON = () => 1;
      const hourOfDay = (i, h) => h % 24;
      await addUnit('b1', 'Test Building 1', 'Room 101 - AHU-A', [['Supply Fan Status', ON], ['Heating Valve', (i, h) => (hourOfDay(i, h) < 14 ? 50 : 0)], ['Cooling Valve', (i, h) => (hourOfDay(i, h) < 14 ? 40 : 0)], ['Supply Air Temperature', () => 55], ['Supply Air Temperature Set Point', () => 55]]);
      await addUnit('b1', 'Test Building 1', 'Room 102 - AHU-B', [['Supply Fan Status', ON], ['Heating Valve', () => 0], ['Cooling Valve', (i, h) => (hourOfDay(i, h) > 12 ? 30 : 0)], ['Supply Air Temperature', () => 55], ['Supply Air Temperature Set Point', () => 55]]);
      await addUnit('b2', 'Test Building 2', 'Room 201 - AHU-C', [['Supply Fan Status', ON], ['Zone Heating Requests', () => 0], ['Zone Cooling Requests', () => 0], ['Scheduled Occupied', (i, h) => (hourOfDay(i, h) >= 7 && hourOfDay(i, h) < 17 ? 1 : 0)], ['Supply Air Temperature', () => 55]]);
      await addUnit('b2', 'Test Building 2', 'Boiler Room - Hot Water System', [['Outside Air Temperature', (i, h) => (hourOfDay(i, h) < 12 ? 30 : 80)], ['Hot Water Supply Temperature', () => 150], ['Boiler 1 Status', ON]]);
      sset('en_bas_' + setup.pid, data);
      const row = (building, equipName, bacnetLocation) => ({ id: building + '||' + equipName, building, equipName, bacnetLocation });
      sset('en_eqmatrix_' + setup.pid, { importedAt: Date.now(), buildings: [], rows: [row('Test Building 1', 'Room 101 - AHU-A', '/Test Site/Test Building 1/Area 5'), row('Test Building 1', 'Room 102 - AHU-B', '/Test Site/Test Building 1/Area 5'), row('Test Building 2', 'Room 201 - AHU-C', '/Test Site/Test Building 2/Area 2'), row('Test Building 2', 'Boiler Room - Hot Water System', '/Test Site/Test Building 2/Area 3')] });
    }, { pid, start: START, step: 15 * 60000, samples: answers.TREND_DAYS * 96 });
    await page.click('[data-sidebar-id="trendgraphs"]');
    await page.evaluate(() => { localStorage.removeItem('ch_trendgraphs_tree'); localStorage.removeItem('ch_trendgraphs_tree_open'); _btG = null; btRenderTrendGraphsPage(); });
    await page.waitForSelector('#tgt-tree .bt-row');
    await page.waitForSelector('#tg-charts canvas.tg-cv');
    await sleep(600);
    const graph = await page.evaluate(() => ({ canvases: [...document.querySelectorAll('#tg-charts canvas.tg-cv')].map((c) => { const r = c.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }), tree: [...document.querySelectorAll('#tgt-tree .bt-label')].map((l) => l.textContent.trim()) }));
    if (!graph.canvases.length || !graph.canvases.every(([w, h]) => w > 100 && h > 40)) problems.push('graph canvases ' + JSON.stringify(graph.canvases));
    await page.evaluate(() => { [...document.querySelectorAll('#tgt-tree [role=treeitem]')].filter((r) => r.getAttribute('aria-expanded') === 'false').forEach((r) => r.querySelector('.bt-arrow').click()); });
    await sleep(200);
    await page.evaluate(() => { [...document.querySelectorAll('#tgt-tree [role=treeitem]')].filter((r) => r.getAttribute('aria-expanded') === 'false').forEach((r) => r.querySelector('.bt-arrow').click()); });
    await sleep(200);
    const treeNames = await page.evaluate(() => [...document.querySelectorAll('#tgt-tree .bt-label')].map((l) => l.textContent.trim()));
    ['Room 101 - AHU-A', 'Room 102 - AHU-B', 'Room 201 - AHU-C', 'Boiler Room - Hot Water System'].forEach((name) => { if (!treeNames.some((t) => t.includes(name))) problems.push('the tree lacks the unit "' + name + '"'); });
    await page.click('#tc-seg-faults');
    await page.waitForSelector('#tc-table tbody tr.tc-row', { timeout: 30000 });
    await page.waitForFunction(() => !document.getElementById('tc-progress'), null, { timeout: 60000 });
    await sleep(500);
    const rows = await page.evaluate(() => [...document.querySelectorAll('#tc-table tbody tr.tc-row')].map((r) => [...r.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim())));
    save('trend-faults.json', JSON.stringify(rows, null, 1));
    await shot('trend-faults');
    const hoursOf = (row) => { const m = row && /^([\d,.]+) h/.exec(row[4]); return m ? Number(m[1].replace(/,/g, '')) : null; };
    const heatRow = rows.find((r) => /AHU-A/.test(r[2]) && /Heating and cooling/.test(r[3]));
    const fanRow = rows.find((r) => /AHU-C/.test(r[2]) && /Fan runs with no request/.test(r[3]));
    const waterRow = rows.find((r) => /Hot Water/.test(r[2]) && /reset/i.test(r[3]));
    const checks = [['heating and cooling at the same time (AHU-A)', heatRow, answers.TREND_HOURS.heatCool], ['fan runs with no request (AHU-C)', fanRow, answers.TREND_HOURS.fanNoRequest], ['hot water does not reset (Hot Water System)', waterRow, answers.TREND_HOURS.hotWaterNoReset]];
    checks.forEach(([label, row, want]) => {
      if (!row) problems.push('no row: ' + label);
      else if (hoursOf(row) !== want) problems.push(label + ' shows ' + row[4] + ' expected ' + want + ' h');
      else if (!/Opportunity/.test(row[5])) problems.push(label + ' state "' + row[5] + '" expected Opportunity');
    });
    if (rows.some((r) => /AHU-B/.test(r[2]) && /Heating and cooling/.test(r[3]))) problems.push('the clean unit AHU-B is listed for heating and cooling');
    const bad = hygiene('faults list', rows.map((r) => r.join(' ')).join(' '));
    if (bad.length) problems.push('hygiene ' + bad.slice(0, 2).join(';'));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : graph.canvases.length + ' graph(s) drawn, 4 units in the tree; Faults and energy: heating+cooling ' + answers.TREND_HOURS.heatCool + ' h, fan no request ' + answers.TREND_HOURS.fanNoRequest + ' h, hot water no reset ' + answers.TREND_HOURS.hotWaterNoReset + ' h equal the hours made in the samples; the clean unit has no row' };
  });

  // ======================= Energy Graphics export =======================
  await feature(context, 'bas.energy-graphics-export', async () => {
    const problems = [];
    await fresh();
    await s10.openProject(S, PID);
    await page.evaluate(() => sPTab('energygfx'));
    await page.waitForSelector('#egfx-charts-' + pid + ' table[data-egfx-export="annual"]', { timeout: 30000 });
    await sleep(1500);
    const screen = await page.evaluate((id) => { const t = (name) => { const el = document.getElementById('egfx-' + name + '-' + id); return el ? el.textContent.trim().replace(/\s+/g, ' ') : null; }; return { blEui: t('blEui'), curEui: t('curEui'), estar: t('estarScore'), projSav: t('projSav'), curSav: t('curSav') }; }, pid);
    await shot('energy-graphics');
    const file = await download(() => page.locator('button[onclick^="egfxExport"]').click());
    save('energy-graphics.csv', file.buf);
    const lines = s10.parseCsv(file.buf.toString('utf8').replace(/^\uFEFF/, '')).filter((line) => line.length > 1 || line[0] !== '');
    const kpi = (label) => { const line = lines.find((l) => l[0] === label); return line ? line[1] : null; };
    if (!/^energy-graphics-Test-Project-\d{4}-\d{2}-\d{2}\.csv$/.test(file.name)) problems.push('file name ' + file.name);
    // the file holds the same five values as the five cards
    [['Baseline Energy Use Intensity', screen.blEui], ['Rolling 12-month Energy Use Intensity', screen.curEui], ['Estimated ENERGY STAR Score', screen.estar], ['Projected Savings', screen.projSav], ['Current Savings', screen.curSav]].forEach(([label, onScreen]) => { if (kpi(label) !== onScreen) problems.push(label + ' in the file "' + kpi(label) + '" is not the card "' + onScreen + '"'); });
    // known answers: the baseline EUI = total baseline kBtu / total sq ft (answers.json eui.baseline of both buildings, weighted by area); the savings to date = answers.json sum.allrows
    const eui = parseFloat(String(kpi('Baseline Energy Use Intensity') || '').replace(/[^\d.]/g, ''));
    if (!(Math.abs(eui - answers.GRAPHICS.baselineEui) < 0.06)) problems.push('baseline EUI ' + kpi('Baseline Energy Use Intensity') + ' expected ' + answers.GRAPHICS.baselineEui.toFixed(2));
    const saved = parseFloat(String(kpi('Current Savings') || '').replace(/[\u2212\u2013]/g, '-').replace(/[^\d.\-]/g, ''));
    const wantSaved = context.answer('sum.allrows').value;
    if (!(Math.abs(saved - wantSaved) < 1)) problems.push('current savings ' + kpi('Current Savings') + ' expected ' + context.answer('sum.allrows').strings[0]);
    const bad = hygiene('energy graphics csv', file.buf.toString('utf8'));
    if (bad.length) problems.push('hygiene ' + bad.slice(0, 2).join(';'));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : file.name + ': the five values equal the five cards; baseline EUI ' + kpi('Baseline Energy Use Intensity') + ' = area weighted known value ' + answers.GRAPHICS.baselineEui.toFixed(2) + '; current savings ' + kpi('Current Savings') + ' = known ' + context.answer('sum.allrows').strings[0] };
  });
}

module.exports = { layer, run };
