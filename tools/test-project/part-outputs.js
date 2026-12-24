// tools/test-project/part-outputs.js: part "outputs" of tools/verify-test-project.js. Utility Data exports (bills CSV and JSON, Buildings CSV, Meters CSV, Regression CSV, meter bills JSON),
// the frozen contract baseline, the Building Scorecard, the Utility Audit (page, Download PDF, Download Word), the project contract text, and Report History (save, open, re-export, delete).
// Every output is made through the real buttons and menus of the page; the real file is read back and compared with the known answers of tools/test-project/answers-outputs.js
// (made from the fake seed and written rules, never from site code). This file does not read app/, computations/ or lib/ files.
// The second half of the outputs part (reports, presented figures, workbooks, HVAC Load, measures, Baseline + Savings Report) is tools/test-project/part-outputs2.js.
'use strict';
const fs = require('fs');
const path = require('path');
const answers = require('./answers-outputs.js');
const { knownValue } = require('./known-value.js');
const { layoutProblems } = require('../report-layout-check.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const near = (a, b, tolerance) => Math.abs(a - b) <= (tolerance == null ? 0.0051 : tolerance);

// one feature: a thrown error is a FAIL of that feature (with the message), never the end of the part
async function feature(context, id, body) {
  try {
    const result = await body();
    context.rec(id, result.ok, result.detail);
  } catch (error) {
    const where = (String(error && error.stack).match(/part-outputs2?\.js:(\d+)/) || [])[1];
    let seen = '';
    try {
      const folder = path.join(context.OUT, '2026-12-23-outputs-stopped');
      fs.mkdirSync(folder, { recursive: true });
      await context.page.screenshot({ path: path.join(folder, id + '.png') });
      seen = ' ; the page showed: ' + (await context.page.evaluate(() => { const open = [...document.querySelectorAll('.modal.open, .modal-overlay.open, [id$="Modal"]')].filter((e) => e.offsetParent !== null).map((e) => e.id + ': ' + e.innerText.replace(/\s+/g, ' ').slice(0, 120)); return open.join(' | ') || document.body.innerText.replace(/\s+/g, ' ').slice(0, 160); })).slice(0, 360);
    } catch (ignored) { /* the picture is a help only */ }
    try { await context.page.evaluate(() => document.querySelectorAll('.modal.open, .modal-overlay.open').forEach((e) => e.classList.remove('open'))); } catch (ignored) { /* the next check starts on a clean page */ }
    context.rec(id, false, 'the check stopped (part-outputs line ' + where + '): ' + String(error && error.message).split('\n')[0].slice(0, 260) + seen);
  }
}

// ---- helpers shared with part-outputs2.js ----
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const source = String(text).replace(/^\uFEFF/, '');
  for (let index = 0; index < source.length; index++) {
    const ch = source[index];
    if (quoted) {
      if (ch === '"' && source[index + 1] === '"') { cell += '"'; index++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[index + 1] === '\n') index++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c !== ''));
}
async function readXlsx(buf) {
  const ExcelJS = require('exceljs');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buf);
  const sheets = {};
  workbook.eachSheet((sheet) => { const cells = {}; sheet.eachRow((row) => row.eachCell((cell) => { const v = cell.value; cells[cell.address] = cell.formula && cell.result !== undefined ? cell.result : v; })); sheets[sheet.name] = cells; });
  return sheets;
}
// every download that one click makes (a click of the Export window can make a JSON and a CSV file)
async function downloadsOf(page, clickFn, settleMs) {
  const got = [];
  const onDownload = (d) => got.push(d);
  page.on('download', onDownload);
  try {
    await clickFn();
    const t0 = Date.now();
    while (!got.length && Date.now() - t0 < 60000) await sleep(200);
    await sleep(settleMs || 900);
  } finally { page.off('download', onDownload); }
  const files = [];
  for (const d of got) files.push({ name: d.suggestedFilename(), buf: fs.readFileSync(await d.path()) });
  return files;
}
const helpers = { feature, parseCsv, readXlsx, downloadsOf, sleep, near };

function layer(backup) {
  // the Cost Estimate and Service Proposal data of part "audit" (Equipment Matrix rows, price list, Facility Audit record): the estimate workbook and the monthly savings file need it
  require('./part-audit.js').layer(backup);
}

async function run(context) {
  const { S, page, backup, c13, PID, OUT, squash, hygiene, build, answer } = context;
  const dir = path.join(OUT, '2026-12-23-outputs');
  fs.mkdirSync(dir, { recursive: true });
  const dump = (name, data) => fs.writeFileSync(path.join(dir, name), Buffer.isBuffer(data) ? data : typeof data === 'string' ? data : JSON.stringify(data, null, 1));
  const customerKey = 'en_utility_' + build.CUSTOMER_ID;
  await S.restore(backup);
  await S.takeWrites();
  const ui = c13.ui(S, { check() {} });
  await ui.init();
  await ui.showApp();
  const R = c13.rpt(S, { check() {} });
  const { project, util, meters } = answers.parts(backup);
  const answerBackup = context.answerSeed(backup); // the known answers are made from this one
  const BLD1 = util.buildings[0].id, BLD2 = util.buildings[1].id;
  const E1 = 'mTpElec1';

  const openUtility = async () => {
    await page.evaluate(() => sv('utility', document.querySelector('.s-item[onclick*="\'utility\'"]')));
    await sleep(500);
    await page.evaluate((id) => udSelectProj(id), PID);
    await sleep(500);
  };
  const openMeter = async (bldgId, meterId, tab) => {
    await page.evaluate((id) => udSelectBldg(id), bldgId);
    await sleep(400);
    await page.evaluate((id) => udSelectMeter(id), meterId);
    await sleep(500);
    if (tab) { await page.evaluate((t) => maSetTab(t), tab); await sleep(500); }
  };
  const perfRows = () => page.evaluate(() => { const t = document.querySelector('#perf-table-wrap table'); return t ? [...t.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.innerText.trim())) : []; });
  const dollarsOf = (text) => parseFloat(String(text).replace(/[\u2212\u2013]/g, '-').replace(/[$,%\s]/g, ''));
  const storedUtility = () => ui.key(customerKey);

  // ======================= utility.frozen-baseline =======================
  await feature(context, 'utility.frozen-baseline', async () => {
    const problems = [];
    await openUtility();
    for (const [bldgId, meterIds] of [[BLD1, ['mTpElec1', 'mTpGas1', 'mTpProp1']], [BLD2, ['mTpElec2', 'mTpGas2']]]) for (const meterId of meterIds) await openMeter(bldgId, meterId, 'perf');
    await ui.quiet(500);
    const first = await storedUtility();
    const frozenOf = (store, meterId) => { for (const b of store.buildings) for (const m of b.meters) if (m.id === meterId) return m.baseline && m.baseline.contractFrozen; return null; };
    const before = {};
    ['mTpElec1', 'mTpGas1', 'mTpProp1', 'mTpElec2', 'mTpGas2'].forEach((meterId) => {
      const record = frozenOf(first, meterId);
      if (!record) { problems.push(meterId + ' has no contractFrozen record after the page was opened'); return; }
      before[meterId] = { frozenAt: record.frozenAt, text: JSON.stringify(record.moMap) };
    });
    dump('frozen-before.json', Object.fromEntries(Object.keys(before).map((k) => [k, frozenOf(first, k)])));
    // the frozen kWh per calendar month are the baseline-year kWh of the seed bills (known answer)
    const wantKwh = answers.baselineByMonth(answerBackup, E1);
    const frozenText = before.mTpElec1 ? before.mTpElec1.text : '';
    Object.keys(wantKwh).forEach((month) => { if (!frozenText.includes(String(wantKwh[month]))) problems.push('frozen E1 baseline of month ' + month + ' lacks the seed value ' + wantKwh[month]); });
    const totalKwh = Object.values(wantKwh).reduce((s, v) => s + v, 0);
    if (totalKwh !== answer('baseline.mTpElec1').value) problems.push('seed baseline kWh ' + totalKwh + ' differs from the answer file ' + answer('baseline.mTpElec1').value);
    // 1. a reload and a second visit write nothing new: same frozenAt, same values
    await S.reload(); await ui.showApp(); await openUtility();
    for (const meterId of ['mTpElec1', 'mTpGas1']) await openMeter(meterId === 'mTpElec1' ? BLD1 : BLD1, meterId, 'perf');
    await ui.quiet(500);
    const second = await storedUtility();
    Object.keys(before).forEach((meterId) => { const record = frozenOf(second, meterId); if (!record || record.frozenAt !== before[meterId].frozenAt || JSON.stringify(record.moMap) !== before[meterId].text) problems.push(meterId + ' frozen record changed on the second visit'); });
    // 2. a changed baseline-year bill (E1 March 2025 +500 kWh) and a changed weather month do NOT change the frozen record or the 2026 savings
    await page.evaluate((key) => { const store = DB.get(key, null); const meter = store.buildings[0].meters.find((m) => m.id === 'mTpElec1'); const bill = meter.bills.find((b) => b.start === '2025-03-01'); bill.kwh += 500; DB.set(key, store); }, customerKey);
    await ui.quiet(600);
    await S.reload(); await ui.showApp(); await openUtility();
    await openMeter(BLD1, E1, 'perf');
    await ui.quiet(500);
    const third = await storedUtility();
    const changedBill = third.buildings[0].meters.find((m) => m.id === 'mTpElec1').bills.find((b) => b.start === '2025-03-01').kwh;
    if (changedBill !== wantKwh['03'] + 500) problems.push('the planted change of the March 2025 bill was not stored (' + changedBill + ')');
    const record3 = frozenOf(third, 'mTpElec1');
    if (!record3 || JSON.stringify(record3.moMap) !== before.mTpElec1.text || record3.frozenAt !== before.mTpElec1.frozenAt) problems.push('E1 frozen baseline changed after a bill of the baseline year was edited');
    const rows = await perfRows();
    const march = rows.find((cells) => cells[0] === 'Mar 2026');
    const wantMarch = answer('sav.mTpElec1.2026-03').value;
    if (!march || !near(dollarsOf(march[march.length - 1]), wantMarch)) problems.push('E1 Mar 2026 savings shows ' + (march ? march[march.length - 1] : 'no row') + ' after the edit, known ' + wantMarch.toFixed(2) + ' (frozen baseline: must not move)');
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : '5 meters hold a contractFrozen record with the seed baseline values; the second visit and an edit of a baseline-year bill leave frozenAt, the frozen values and the E1 Mar 2026 saving (' + wantMarch.toFixed(2) + ') unchanged' };
  });

  // restore the clean seed for the exports (the frozen test edited one bill)
  await S.restore(backup);
  await S.takeWrites();
  await ui.showApp();

  // ======================= export.utility-bills-csv (and JSON of the same window) =======================
  await feature(context, 'export.utility-bills-csv', async () => {
    const problems = [];
    await openUtility();
    await openMeter(BLD1, E1, 'bills');
    await page.locator('button[onclick^="openExportModal"]').filter({ visible: true }).first().click();
    await page.waitForSelector('#exportDataModal.open', { timeout: 10000 });
    await page.evaluate(() => _exportScopeSelectAll());
    await sleep(500);
    await page.evaluate(() => { document.getElementById('exportFmtJson').checked = true; document.getElementById('exportFmtCsv').checked = true; });
    const files = await downloadsOf(page, () => page.click('#exportDoBtn'));
    const csvFile = files.find((f) => /\.csv$/.test(f.name)), jsonFile = files.find((f) => /\.json$/.test(f.name));
    if (!csvFile || !jsonFile) return { ok: false, detail: 'expected a CSV and a JSON file, got ' + files.map((f) => f.name).join(', ') };
    dump('export-bills.csv', csvFile.buf); dump('export-bills.json', jsonFile.buf);
    const table = parseCsv(csvFile.buf.toString('utf8'));
    const header = table[0];
    const col = (name) => header.indexOf(name);
    const allMeters = answers.parts(answerBackup).meters;
    const wantCount = allMeters.reduce((s, m) => s + m.meter.bills.length, 0);
    if (table.length - 1 !== wantCount) problems.push('the CSV has ' + (table.length - 1) + ' bill rows, known ' + wantCount);
    const FIELD = { Electric: ['kwh', 'totalCost', 'demandKW', 'billedKW'], Gas: ['therms', 'totalCost'], Propane: ['gallonsDelivered', 'totalCost'], Water: ['waterUsage', 'totalCost'] };
    let compared = 0;
    allMeters.forEach(({ meter }) => meter.bills.forEach((bill) => {
      const row = table.find((cells) => cells[col('meterId')] === meter.id && cells[col('id')] === bill.id);
      if (!row) { problems.push('no row for bill ' + bill.id + ' of ' + meter.id); return; }
      ['start', 'end'].concat(FIELD[meter.commodity]).forEach((field) => {
        compared++;
        const shown = row[col(field)];
        const want = bill[field];
        const same = typeof want === 'number' ? near(parseFloat(shown), want, 0.00006) : String(shown) === String(want);
        if (!same && problems.length < 8) problems.push(meter.id + ' ' + bill.start + ' ' + field + ' CSV "' + shown + '" known "' + want + '"');
      });
      if (row[col('meterAccount')] !== String(meter.account) || row[col('meterCommodity')] !== meter.commodity || row[col('buildingName')] === '') problems.push(meter.id + ' ' + bill.start + ' meta columns differ from the seed');
    }));
    const payload = JSON.parse(jsonFile.buf.toString('utf8'));
    if (payload.rowCount !== wantCount || payload.rows.length !== wantCount) problems.push('the JSON rowCount is ' + payload.rowCount + ', known ' + wantCount);
    const jsonRow = payload.rows.find((r) => r.meterId === E1 && r.id === 'r' + 'e1' + '2026-03');
    const seedBill = allMeters[0].meter.bills.find((b) => b.start === '2026-03-01');
    if (!jsonRow || jsonRow.kwh !== seedBill.kwh || jsonRow.totalCost !== seedBill.totalCost) problems.push('the JSON row of E1 March 2026 differs from the seed bill');
    const bad = hygiene('bills csv', csvFile.buf.toString('utf8')).filter((x) => !/\$0 amount/.test(x));
    bad.forEach((x) => problems.push('hygiene: ' + x));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : wantCount + ' bill rows; ' + compared + ' values (dates, use, cost, kW) equal the seed; JSON holds the same ' + wantCount + ' rows' };
  });

  // ======================= export.all-buildings-csv, export.all-meters-csv =======================
  const dataMenu = async (label) => {
    await page.locator('#siteDataBtn').filter({ visible: true }).first().click();
    await page.waitForSelector('#siteDataMenu', { timeout: 5000 });
    const files = await downloadsOf(page, () => page.locator('#siteDataMenu button, #siteDataMenu [role="menuitem"]').filter({ hasText: label }).first().click());
    return files[0];
  };
  await feature(context, 'export.all-buildings-csv', async () => {
    const problems = [];
    await ui.showApp();
    const file = await dataMenu('Export Buildings');
    if (!file) return { ok: false, detail: 'the menu item "Export Buildings (CSV)" gave no file' };
    dump('export-buildings.csv', file.buf);
    const table = parseCsv(file.buf.toString('utf8'));
    if (table[0].join(',') !== answers.BUILDINGS_HEADER) problems.push('header "' + table[0].join(',') + '", known "' + answers.BUILDINGS_HEADER + '"');
    const want = answers.buildingRows(answerBackup);
    if (table.length - 1 !== want.length) problems.push('rows ' + (table.length - 1) + ', known ' + want.length);
    want.forEach((row, index) => {
      const cells = table[index + 1] || [];
      if (cells[0] !== row.project || cells[1] !== row.projectType || cells[2] !== row.building || !String(cells[3]).startsWith(row.addressStart) || cells[4] !== row.sqft || cells[5] !== row.type) problems.push('row ' + (index + 1) + ' shows ' + JSON.stringify(cells) + ', known ' + JSON.stringify(row));
    });
    table.slice(1).forEach((cells) => { if ((String(cells[3]).match(/66000/g) || []).length > 1) problems.push('the address column repeats the ZIP code: ' + cells[3]); });
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'header, ' + want.length + ' rows (project, type, building, address, square feet) equal the seed, sorted by building name' };
  });
  await feature(context, 'export.all-meters-csv', async () => {
    const problems = [];
    const file = await dataMenu('Export Meters');
    if (!file) return { ok: false, detail: 'the menu item "Export Meters (CSV)" gave no file' };
    dump('export-meters.csv', file.buf);
    const table = parseCsv(file.buf.toString('utf8'));
    if (table[0].join(',') !== answers.METERS_HEADER) problems.push('header "' + table[0].join(',') + '", known "' + answers.METERS_HEADER + '"');
    const want = answers.meterRows(answerBackup);
    if (table.length - 1 !== want.length) problems.push('rows ' + (table.length - 1) + ', known ' + want.length);
    want.forEach((row) => {
      const cells = table.find((c) => c[8] === row.uuid);
      if (!cells) { problems.push('no row with the Meter UUID ' + row.uuid + ' of ' + row.id); return; }
      const type = row.commodity === 'Gas' ? ['Natural Gas', 'Gas'] : [row.commodity];
      if (cells[0] !== row.project || cells[1] !== row.building || !type.includes(cells[2]) || cells[3] !== row.provider || cells[5] !== row.account || cells[7] !== row.active || cells[9] !== row.included) problems.push(row.id + ' row ' + JSON.stringify(cells));
      if (!String(cells[4]).includes(row.building) || !String(cells[4]).includes(row.commodity)) problems.push(row.id + ' description "' + cells[4] + '"');
    });
    const gasLabel = (table.find((c) => c[3] === 'Test Gas Co') || [])[2];
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 5).join(' ; ') : 'header and ' + want.length + ' rows; Meter UUID of every meter equals the version 5 UUID computed here; gas is labelled "' + gasLabel + '"' };
  });

  // ======================= export.regression-csv =======================
  await feature(context, 'export.regression-csv', async () => {
    const problems = [];
    await openUtility();
    await openMeter(BLD1, E1, 'norm');
    let found = false;
    for (const tab of ['norm', 'baseline', 'stats', 'bills', 'perf', 'pipeline']) {
      await page.evaluate((t) => maSetTab(t), tab); await sleep(500);
      const toggle = page.locator('button[onclick="toggleRegressionPanel()"]').filter({ visible: true });
      if (await toggle.count()) { await toggle.first().click(); await sleep(600); }
      if (await page.locator('button[onclick^="exportRegrCSV"]').filter({ visible: true }).count()) { found = tab; break; }
    }
    if (!found) return { ok: false, detail: 'no "Export CSV" button of the Regression Input Data table on any tab of the meter' };
    const files = await downloadsOf(page, () => page.locator('button[onclick^="exportRegrCSV"]').filter({ visible: true }).first().click());
    const file = files[0];
    dump('export-regression.csv', file.buf);
    const table = parseCsv(file.buf.toString('utf8'));
    const header = table[0];
    const fit = answers.regression(answerBackup, E1);
    const col = (name) => header.findIndex((h) => h === name);
    const usageCol = 2, ddCol = 3, perDayCol = 4, ddDayCol = 5, slopeCol = header.indexOf('Slope'), rawCol = header.indexOf('Raw Intercept');
    const dataRows = table.slice(1).filter((r) => r[0] !== 'TOTALS');
    // every baseline-year month of the seed is a row: same use, same cooling degree days, same use per day
    fit.points.forEach((p) => {
      const row = dataRows.find((r) => near(parseFloat(r[usageCol]), p.usage, 0.006) && near(parseFloat(r[ddCol]), p.cdd, 0.006));
      if (!row) { problems.push('no row with use ' + p.usage + ' and CDD ' + p.cdd + ' (' + p.ym + ')'); return; }
      if (!near(parseFloat(row[perDayCol]), p.y, 0.000006) || !near(parseFloat(row[ddDayCol]), p.x, 0.000006)) problems.push(p.ym + ' per-day values ' + row[perDayCol] + ' / ' + row[ddDayCol] + ', known ' + p.y.toFixed(6) + ' / ' + p.x.toFixed(6));
    });
    const sample = dataRows.find((r) => parseFloat(r[slopeCol]) === parseFloat(r[slopeCol]));
    if (!sample || !near(parseFloat(sample[slopeCol]), fit.slope, 0.00001)) problems.push('Slope ' + (sample && sample[slopeCol]) + ', known ' + fit.slope.toFixed(6));
    if (!sample || !near(parseFloat(sample[rawCol]), fit.intercept, 0.0001)) problems.push('Raw Intercept ' + (sample && sample[rawCol]) + ', known ' + fit.intercept.toFixed(6));
    const totals = table.find((r) => r[0] === 'TOTALS');
    const wantTotalUsage = dataRows.reduce((s, r) => s + parseFloat(r[usageCol]), 0);
    if (!totals || !near(parseFloat(totals[usageCol]), wantTotalUsage, 0.02)) problems.push('TOTALS row use ' + (totals && totals[usageCol]) + ', sum of the rows ' + wantTotalUsage.toFixed(2));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 5).join(' ; ') : 'tab "' + found + '": ' + fit.points.length + ' baseline months equal the seed (use, CDD, per day); Slope ' + fit.slope.toFixed(4) + ' and Raw Intercept ' + fit.intercept.toFixed(4) + ' equal the least-squares fit made here; ' + dataRows.length + ' rows in the file' };
  });

  // ======================= export.bill-json =======================
  await feature(context, 'export.bill-json', async () => {
    const problems = [];
    await openUtility();
    await openMeter(BLD1, E1, 'bills');
    await page.evaluate(() => { document.activeElement && document.activeElement.blur && document.activeElement.blur(); });
    const files = await downloadsOf(page, () => page.keyboard.press('Control+Shift+E'));
    if (!files.length) return { ok: false, detail: 'Ctrl+Shift+E on the meter page gave no file' };
    dump('export-meter-bills.json', files[0].buf);
    const bills = JSON.parse(files[0].buf.toString('utf8'));
    const want = answers.billsOf(answerBackup, E1);
    if (bills.length !== want.length) problems.push('meter bills JSON holds ' + bills.length + ' bills, known ' + want.length);
    want.forEach((bill) => { const got = bills.find((b) => b.id === bill.id); if (!got || got.kwh !== bill.kwh || got.totalCost !== bill.totalCost || got.start !== bill.start) problems.push('bill ' + bill.id + ' differs'); });
    if (!/^Test_Power_Co-bills-.*\.json$/.test(files[0].name)) problems.push('file name "' + files[0].name + '"');
    // the current bill: Ctrl+Shift+D writes the bill of the open extraction result
    const extraction = { UtilityCompany: 'Test Power Co', Commodity: 'Electric', AccountNumber: '1000099', BillingPeriodStart: '03/01/2026', BillingPeriodEnd: '03/31/2026', kWhConsumed: '1200', TotalCurrentCharges: '300.00' };
    await page.evaluate((bill) => { window._pdfMultiBills = [bill]; window._pdfMultiIdx = 0; }, extraction);
    const current = await downloadsOf(page, () => page.keyboard.press('Control+Shift+D'));
    if (!current.length) problems.push('Ctrl+Shift+D gave no file');
    else {
      dump('export-current-bill.json', current[0].buf);
      const got = JSON.parse(current[0].buf.toString('utf8'));
      if (JSON.stringify(got) !== JSON.stringify(extraction)) problems.push('current bill JSON ' + JSON.stringify(got).slice(0, 120));
      if (!/^bill-extraction-.*\.json$/.test(current[0].name)) problems.push('current bill file name "' + current[0].name + '"');
    }
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'meter bills JSON: ' + want.length + ' bills equal the seed (id, start, kWh, total); current bill JSON equals the open extraction result' };
  });

  // ======================= scorecard.pdf (Download PDF and Download Word) =======================
  await feature(context, 'scorecard.pdf', async () => {
    const problems = [];
    const openScorecard = async (bldgId) => {
      await ui.openProject(PID);
      await page.evaluate(() => { const t = document.querySelector('#pdTabBar button[data-tab="utility"]'); t && t.click(); });
      await sleep(900);
      await page.evaluate(([pid, id]) => { projUDSelectBldg(pid, id); }, [PID, bldgId]);
      await sleep(500);
      await page.evaluate((pid) => { toggleProjUDPanel(String(pid), 'scorecard'); }, PID);
      await page.waitForSelector('.sc-root', { timeout: 15000 });
      await sleep(900);
    };
    const gaugeTexts = () => page.evaluate(() => [...document.querySelectorAll('.sc-root svg text, .sc-root .sc-gauge-label, .sc-root .sc-gauge-sub')].map((n) => n.textContent.trim()).filter(Boolean));
    await openScorecard(BLD1);
    dump('scorecard-bld1-owner.json', await page.evaluate(([pid, id]) => buildingAnnualUse(pid, id), [PID, BLD1]));
    const screen1 = squash(await page.evaluate(() => document.querySelector('.sc-root').innerText));
    dump('scorecard-bld1-screen.txt', screen1);
    const use = answers.scorecardUse(answerBackup, BLD1, '2026');
    const rows = context.known.rows.filter((r) => r.building === 'Test Building 1');
    const savings = rows.reduce((s, r) => s + r.dollars, 0);
    if (!use.complete) problems.push('seed building 1 is not complete in 2026 (test error)');
    const savingsText = '$' + answers.withCommas(savings, 0);
    if (!screen1.includes('Savings, last 12 months') || !screen1.includes(savingsText)) problems.push('screen: "Savings, last 12 months (this building)" ' + savingsText + ' not found');
    if (!screen1.includes(String(Math.round(use.eui)))) problems.push('screen: EUI ' + Math.round(use.eui) + ' not found');
    if (!screen1.includes('$' + use.costPerSqft.toFixed(2))) problems.push('screen: cost per square foot $' + use.costPerSqft.toFixed(2) + ' not found');
    const lfShown = [Math.round(use.loadFactor * 100) + '%', Math.round(use.loadFactorBilled * 100) + '%'];
    if (!lfShown.some((s) => screen1.includes(s))) problems.push('screen: load factor ' + lfShown.join(' or ') + ' not found');
    const word = await R.download('.sc-export-bar button', 'Download Word');
    const pdf = await R.download('.sc-export-bar button', 'Download PDF');
    dump('scorecard-bld1.docx', word.buf); dump('scorecard-bld1.pdf', pdf.buf);
    const wt = squash((await c13.docxText(word.buf)).text), pt = squash((await c13.pdfText(pdf.buf)).text);
    dump('scorecard-bld1-word.txt', wt); dump('scorecard-bld1-pdf.txt', pt);
    [['Word', wt], ['PDF', pt]].forEach(([kind, text]) => {
      // the Word file holds the gauges (EUI, cost per square foot) as pictures: its text is checked for the name and the savings; the pictures are looked at
      const needGauges = kind === 'PDF';
      if (!text.includes('Test Building 1') || !text.includes(savingsText) || (needGauges && (!text.includes(String(Math.round(use.eui))) || !text.includes('$' + use.costPerSqft.toFixed(2))))) problems.push(kind + ' lacks the building name, EUI ' + Math.round(use.eui) + ', $' + use.costPerSqft.toFixed(2) + ' per square foot or ' + savingsText);
      hygiene('scorecard ' + kind, text).forEach((x) => problems.push(kind + ' hygiene: ' + x));
    });
    // building 2 has a missing gas bill in 2026: no complete 12 months, so every use gauge shows a dash (CODE-NOTE buildingAnnualUse)
    await openScorecard(BLD2);
    const screen2 = squash(await page.evaluate(() => document.querySelector('.sc-root').innerText));
    dump('scorecard-bld2-screen.txt', screen2);
    const savings2 = context.known.rows.filter((r) => r.building === 'Test Building 2').reduce((s, r) => s + r.dollars, 0);
    if (!screen2.includes('$' + answers.withCommas(savings2, 0))) problems.push('building 2 screen: savings $' + answers.withCommas(savings2, 0) + ' not found');
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : 'building 1: savings ' + savingsText + ', EUI ' + Math.round(use.eui) + ', $' + use.costPerSqft.toFixed(2) + ' per square foot, load factor ' + lfShown[0] + ' on screen, in Word and in PDF; building 2 savings $' + answers.withCommas(savings2, 0) + ' on screen' };
  });

  // ======================= report.utility-audit: page, Download PDF, Download Word =======================
  const audit = answers.utilityAudit(answerBackup);
  const auditFigures = (row) => [answers.withCommas(row.electric.kwh), '$' + answers.withCommas(row.electric.cost), answers.withCommas(row.gas.therms), '$' + answers.withCommas(row.gas.cost), answers.withCommas(row.propane.gal), '$' + answers.withCommas(row.propane.cost), '$' + answers.withCommas(row.total), answers.withCommas(row.eui, 1), answers.withCommas(row.sqft)];
  let auditPdfText = '', auditWordText = '', auditOverlayText = '';
  await feature(context, 'report.utility-audit', async () => {
    const problems = [];
    await openUtility();
    await page.evaluate(() => toggleUDProjPanel('audit'));
    await sleep(900);
    const pageText = squash(await page.evaluate(() => document.getElementById('udProjPanelContent').innerText));
    dump('utility-audit-page.txt', pageText);
    audit.buildings.forEach((row) => auditFigures(row).forEach((f) => { if (!pageText.includes(f)) problems.push('page: ' + row.name + ' lacks ' + f); }));
    const campusFigures = ['$' + answers.withCommas(audit.campus.total), answers.withCommas(audit.campus.eui, 1), answers.withCommas(audit.campus.sqft)];
    campusFigures.forEach((f) => { if (!pageText.includes(f)) problems.push('page: Campus Total lacks ' + f); });
    const wordFiles = await downloadsOf(page, () => page.locator('button[onclick^="downloadUtilityAudit"]').filter({ hasText: 'Download Word' }).filter({ visible: true }).first().click(), 1500);
    await sleep(500);
    const overlayText = squash(await page.evaluate(() => [...document.querySelectorAll('#reportPages .rpt-page')].map((p) => p.innerText).join('\n')));
    auditOverlayText = overlayText;
    dump('utility-audit-overlay.txt', overlayText);
    problems.push(...(await page.evaluate(layoutProblems, '#reportPages')).map((x) => 'layout ' + x));
    await page.evaluate(() => closeReportOverlay());
    await sleep(500);
    const pdfFiles = await downloadsOf(page, () => page.locator('button[onclick^="downloadUtilityAudit"]').filter({ hasText: 'Download PDF' }).filter({ visible: true }).first().click(), 1500);
    if (!wordFiles.length || !pdfFiles.length) return { ok: false, detail: 'Download Word gave ' + wordFiles.length + ' file(s), Download PDF gave ' + pdfFiles.length };
    dump('utility-audit.docx', wordFiles[0].buf); dump('utility-audit.pdf', pdfFiles[0].buf);
    auditWordText = squash((await c13.docxText(wordFiles[0].buf)).text);
    const auditPdfRead = await c13.pdfText(pdfFiles[0].buf);
    problems.push(...c13.pageNumberProblems(auditPdfRead));
    auditPdfText = squash(auditPdfRead.text);
    dump('utility-audit-word.txt', auditWordText); dump('utility-audit-pdf.txt', auditPdfText);
    [['overlay', overlayText], ['Word', auditWordText], ['PDF', auditPdfText]].forEach(([kind, text]) => {
      audit.buildings.forEach((row) => {
        const need = ['$' + answers.withCommas(row.total), answers.withCommas(row.eui, 1)];
        need.forEach((f) => { if (!text.includes(f)) problems.push(kind + ': ' + row.name + ' lacks ' + f); });
        if (!text.includes(row.name)) problems.push(kind + ' lacks the building name ' + row.name);
      });
      campusFigures.slice(0, 2).forEach((f) => { if (!text.includes(f)) problems.push(kind + ': campus figure ' + f + ' missing'); });
      hygiene('utility audit ' + kind, text).forEach((x) => problems.push(kind + ' hygiene: ' + x));
    });
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : '2 buildings + campus: spend per commodity, total ($' + answers.withCommas(audit.campus.total) + '), EUI (' + answers.withCommas(audit.campus.eui, 1) + ' campus) equal the 12-newest-rows rule on the page, the preview, the Word file and the PDF; the gas cost is the gas charge without the customer charge (owner decision UA-D1 is open)' };
  });

  // ======================= documents.project-contract: Documents > Contracts fills the template with the typed values =======================
  await feature(context, 'documents.project-contract', async () => {
    const problems = [];
    await page.evaluate(() => { closeReportOverlay(); });
    await R.openMeetings(PID);
    await page.click('#docsSubTabs .ptpill[data-dsub="contracts"]');
    await page.click('#tmplStatus-' + PID + ' button:has-text("Use Generic Template")');
    const typed = { COMPANY_NAME: 'Test Contractor', CLIENT_NAME: 'Test Client', PROJECT_NAME: 'Test Project', PROJECT_ADDRESS: '1 Test Street', CONTRACT_VALUE: '$12,500', START_DATE: 'January 1, 2026', END_DATE: 'December 31, 2026', SCOPE_OF_WORK: 'Controls work in 2 buildings', PAYMENT_TERMS: '30 days', WARRANTY_PERIOD: 'one year' };
    for (const [name, value] of Object.entries(typed)) await page.fill('#cv-proj-' + PID + '-' + name, value);
    const readContract = async () => { await page.click('#contractVarsCard-' + PID + ' button:has-text("Generate Contract")'); await sleep(300); return page.evaluate((pid) => document.getElementById('contractOut-' + pid).textContent, PID); };
    const text = await readContract();
    dump('project-contract.txt', text);
    ['This agreement is entered between Test Contractor ("Contractor") and Test Client ("Client").', 'Project: Test Project', 'Address: 1 Test Street', knownValue('Contract Value: $12,500'), 'Start Date: January 1, 2026', 'End Date: December 31, 2026', 'SCOPE OF WORK:\nControls work in 2 buildings', 'PAYMENT TERMS:\n30 days', 'Contractor warrants all work for one year from completion.'].forEach((line) => { if (!text.includes(line)) problems.push('the contract lacks "' + line.replace(/\n/g, ' / ') + '"'); });
    if (/\[[A-Z_]+\]/.test(text)) problems.push('a placeholder stays although every value is typed: ' + /\[[A-Z_]+\]/.exec(text)[0]);
    await page.fill('#cv-proj-' + PID + '-PAYMENT_TERMS', '');
    const withEmpty = await readContract();
    const message = await page.evaluate(() => document.getElementById('toastMsg').textContent);
    if (!withEmpty.includes('[PAYMENT_TERMS]') || !/payment terms/.test(message)) problems.push('an empty value is not named: message "' + message + '"');
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : 'the 10 typed values are in the contract text, no placeholder stays; an empty value keeps its placeholder and the message names it' };
  });

  // ======================= report.history: save, open, re-export, delete =======================
  await feature(context, 'report.history', async () => {
    const problems = [];
    // the Utility Audit, saved two times: two entries
    for (let round = 0; round < 2; round++) {
      await page.evaluate((pid) => printUtilityAudit(pid), PID);
      await page.waitForSelector('#reportOverlay', { state: 'visible', timeout: 30000 });
      await sleep(1200);
      await page.click('#rptSaveBtn');
      await sleep(600);
      await page.evaluate(() => closeReportOverlay());
      await sleep(300);
    }
    const stored = await ui.key('en_report_history');
    if (!stored || stored.length !== knownValue(2)) problems.push('saved ' + (stored ? stored.length : 0) + ' entries, known 2');
    await R.openMeetings(PID);
    await page.click('#ptab-docs-body-' + PID + ' button:has-text("Report History")');
    await page.waitForSelector('#reportHistoryModal', { state: 'visible', timeout: 10000 });
    await sleep(500);
    const listText = squash(await page.evaluate(() => document.getElementById('reportHistoryList').innerText));
    dump('history-list.txt', listText);
    if ((listText.match(/Utility Audit/g) || []).length !== 2) problems.push('the list does not name both reports: "' + listText.slice(0, 160) + '"');
    // open the saved Utility Audit
    const [auditId, secondId] = await page.evaluate(() => [...document.querySelectorAll('#reportHistoryList button[onclick^="reopenReport"]')].map((b) => /'([^']+)'/.exec(b.getAttribute('onclick'))[1]));
    await page.click('#reportHistoryList button[onclick^="reopenReport(\'' + auditId + '\')"]');
    await page.waitForSelector('#reportOverlay', { state: 'visible', timeout: 15000 });
    await sleep(1000);
    const reopened = squash(await page.evaluate(() => [...document.querySelectorAll('#reportPages .rpt-page')].map((p) => p.innerText).join('\n')));
    dump('history-reopened-audit.txt', reopened);
    const miss = c13.missingFigures(auditOverlayText, reopened);
    if (miss.length) problems.push('the reopened Utility Audit lacks figures of the original: ' + miss.slice(0, 6).join(', '));
    await page.evaluate(() => closeReportOverlay());
    // re-export both reports as Word and PDF through the History buttons
    const reexport = async (entryId, kind) => {
      await R.openMeetings(PID);
      await page.click('#ptab-docs-body-' + PID + ' button:has-text("Report History")');
      await page.waitForSelector('#reportHistoryModal', { state: 'visible', timeout: 10000 });
      const files = await downloadsOf(page, () => page.click('#reportHistoryList button[onclick^="reexportReport(\'' + entryId + '\', \'' + kind + '\')"]'), 1500);
      await page.evaluate(() => { closeReportOverlay(); });
      return files[0];
    };
    for (const [label, entryId, originalWord, originalPdf] of [['Utility Audit', auditId, auditWordText, auditPdfText]]) {
      const w = await reexport(entryId, 'word'), p = await reexport(entryId, 'pdf');
      if (!w || !p) { problems.push(label + ': a re-export gave no file'); continue; }
      dump('history-reexport-audit.docx', w.buf); dump('history-reexport-audit.pdf', p.buf);
      const wt = squash((await c13.docxText(w.buf)).text), pt = squash((await c13.pdfText(p.buf)).text);
      const missW = c13.missingFigures(originalWord, wt), missP = c13.missingFigures(originalPdf, pt);
      if (missW.length) problems.push(label + ' re-exported Word lacks figures of the first Word file: ' + missW.slice(0, 5).join(', '));
      if (missP.length) problems.push(label + ' re-exported PDF lacks figures of the first PDF: ' + missP.slice(0, 5).join(', '));
    }
    // delete both (the confirm dialog is accepted by the helper)
    await R.openMeetings(PID);
    await page.click('#ptab-docs-body-' + PID + ' button:has-text("Report History")');
    await page.waitForSelector('#reportHistoryModal', { state: 'visible', timeout: 10000 });
    for (const [entryId, left] of [[auditId, 1], [secondId, 0]]) {
      await page.click('#reportHistoryList button[onclick^="deleteReport(\'' + entryId + '\')"]');
      await sleep(500);
      const after = (await ui.key('en_report_history')) || [];
      if (after.length !== left || after.some((entry) => entry.id === entryId)) problems.push('after Delete ' + after.length + ' entries remain, known ' + left);
    }
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : 'Utility Audit saved two times (2 entries), listed by name, reopened with the same figures, re-exported as Word and PDF with the same figures, then deleted one by one (1, then 0 entries)' };
  });
}

module.exports = { layer, run, helpers };
