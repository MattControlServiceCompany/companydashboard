// tools/test-project/part-pdf.js: part "pdf" of tools/verify-test-project.js. Features: pdf.bill-reader-per-provider, pdf.bill-save-to-meter, pdf.bills-export, pdf.corrections-review.
// One fake bill PDF for each of the 8 rule sets (made here from the printed lines of tools/test-project/answers-pdf.js) and one file with two buildings.
// Each PDF is chosen through the REAL file input of the PDF Bills page, so the real reader runs (OCR is blocked: a PDF with a text layer never needs it).
// Checks: every printed field of the reader result equals the printed value; Save all puts the row on the meter of the account and on the month of the period
// with the same values; Utility Data shows it; the export of the saved bills holds the saved PDF bytes; the corrections review proposes the printed "Previously Billed".
// This file does not read app/, computations/ or lib/ files; it drives the page. Known answers: answers-pdf.js.
'use strict';
const fs = require('fs');
const path = require('path');
const core = require('../section-s4-pdf-bills-core.js');
const answers = require('./answers-pdf.js');
const { WRONG_ANSWERS, knownValue } = require('./known-value.js');
const { ELECTRIC_COMPANY } = require('./bill-companies.js');
const c11 = require('../section-s11-common.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// the fake buildings and meters, with no bills yet (the bills come in through the PDF Bills page)
function layer(backup) {
  const utilityKey = Object.keys(backup).find((key) => /^en_utility_cust/.test(key)) || Object.keys(backup).find((key) => /^en_utility_/.test(key));
  const util = backup[utilityKey];
  answers.BUILDINGS.forEach((building) => {
    util.buildings.push({ id: building.id, name: building.name, addr: building.addr, zip: '66000', sqft: 10000, meters: building.meters.map((meter) => ({
      id: meter.id, commodity: meter.commodity, provider: meter.provider, account: meter.account, meter: '', maddr: building.addr, billUnit: meter.unit, displayUnit: meter.unit, inclusive: true, bills: [],
      baseline: { start: '2025-01', end: '2025-12', months: [], reg: null, overrides: {} } })) });
    backup.en_projects[0].scope.buildingIds.push(building.id);
  });
  // the seed project hides sewer and stormwater meters (project setting); the city bill has both, so this part shows them
  backup.en_projects[0].shownCommodities = Array.from(new Set((backup.en_projects[0].shownCommodities || []).concat(['Water', 'Sewer', 'Stormwater'])));
  // a meter with a January and a March bill (a missing February) for the corrections review; the March bill points at a stored PDF that prints "Previously Billed"
  let seedBill = null;
  util.buildings.forEach((building) => building.meters.forEach((meter) => { if (!seedBill && meter.bills.length) seedBill = meter.bills[0]; }));
  const corrBill = (id, start, end, days, kwh, total, extra) => Object.assign(JSON.parse(JSON.stringify(seedBill)), { id, start, end, numberOfDays: String(days), kwh, totalCost: total, utilityCompany: ELECTRIC_COMPANY, accountNumber: answers.CORRECTION.account }, extra || {});
  const corrBuilding = util.buildings.find((building) => building.id === answers.BUILDINGS[1].id);
  corrBuilding.meters.push({ id: answers.CORRECTION.meterId, commodity: 'Electric', provider: ELECTRIC_COMPANY, account: answers.CORRECTION.account, meter: '', maddr: corrBuilding.addr, billUnit: 'kWh', displayUnit: 'kWh', inclusive: true,
    bills: [corrBill('rCorr2026-01', '2026-01-01', '2026-01-31', 31, 1000, 230, {}), corrBill('rCorr2026-03', '2026-03-01', '2026-03-31', 31, 1000, 230, { pdfKey: answers.CORRECTION.pdfKey, hasPDF: true })],
    baseline: { start: '2025-01', end: '2025-12', months: [], reg: null, overrides: {} } });
}
const sameValue = (shown, wanted) => {
  if (typeof wanted === 'number') { const number = parseFloat(String(shown).replace(/[$,]/g, '')); return Number.isFinite(number) && Math.abs(number - wanted) < 0.00006; }
  return String(shown).trim() === String(wanted).trim();
};
const storedBillCountAbove = (a) => DB.get(a.key, { buildings: [] }).buildings.reduce((sum, b) => sum + b.meters.reduce((n, m) => n + m.bills.length, 0), 0) > a.count; // runs in the page
const meterOf = (util, meterId) => { for (const building of util.buildings) { const meter = building.meters.find((m) => m.id === meterId); if (meter) return meter; } return null; };

async function run(context) {
  const { S, page, backup, rec, c13, build, PID, OUT, hygiene } = context;
  const dir = path.join(OUT, '2026-12-23-fake-bills');
  fs.mkdirSync(dir, { recursive: true });
  const utilityKey = 'en_utility_' + build.CUSTOMER_ID;
  await S.restore(backup);
  await S.takeWrites();
  await core.noOcr(S);
  const ui = c13.ui(S, { check() {} });
  await ui.init();
  await ui.showApp();

  const readerFails = [], saveFails = [], shownFails = [];
  const readerNotes = [];
  let fieldsChecked = 0, rowFieldsChecked = 0, rowsChecked = 0;
  const savedPdfKeys = {};
  const storedPdfs = {}; // stored PDF key -> the file that was chosen on the page
  for (const bill of answers.BILLS) {
    const file = path.join(dir, '2026-12-23-fake-bill-' + bill.key + '.pdf');
    fs.writeFileSync(file, core.makePdf(bill.pages, 8));
    await S.reload();
    await ui.showApp();
    await core.openPdfView(S);
    await core.upload(S, file, 'single');
    const extracted = await page.evaluate(() => JSON.parse(JSON.stringify(window._pdfMultiBills)));
    fs.writeFileSync(path.join(dir, '2026-12-23-reader-' + bill.key + '.json'), JSON.stringify(extracted, null, 1));
    const expectedSets = bill.printedBy ? Object.entries(bill.printedBy) : [[bill.commodity, bill.printed]];
    if (bill.printedBy && extracted.length !== expectedSets.length) readerFails.push(bill.key + ': ' + extracted.length + ' bills read, ' + expectedSets.length + ' printed');
    if (!bill.printedBy && extracted.length !== 1) readerFails.push(bill.key + ': ' + extracted.length + ' bills read, 1 printed');
    for (const [commodity, printed] of expectedSets) {
      const got = extracted.find((item) => item.Commodity === commodity) || (extracted.length === 1 ? extracted[0] : null);
      if (!got) { readerFails.push(bill.key + ' ' + commodity + ': no bill of that commodity was read'); continue; }
      for (const [field, wanted] of Object.entries(printed)) {
        fieldsChecked++;
        if (!sameValue(got[field], wanted)) readerFails.push(bill.key + ' ' + commodity + ' ' + field + ': page ' + JSON.stringify(got[field]) + ' printed ' + JSON.stringify(wanted));
      }
    }
    if (readerFails.some((line) => line.startsWith(bill.key + ' '))) {
      // a difference: keep the text that the page read from the PDF, for the cause
      await page.locator('button:text-is("OCR text")').first().click({ timeout: 5000 }).catch(() => {});
      await sleep(400);
      fs.writeFileSync(path.join(dir, '2026-12-23-pagetext-' + bill.key + '.txt'), await page.evaluate(() => (document.getElementById('view-pdf') || document.body).innerText));
    }
    readerNotes.push(bill.key + ': rule "' + (extracted[0] && (extracted[0].UtilityCompany || '')) + '", ' + extracted.length + ' bill(s)');
    // save all periods of the file
    const billsBefore = await page.evaluate((key) => DB.get(key, { buildings: [] }).buildings.reduce((sum, b) => sum + b.meters.reduce((n, m) => n + m.bills.length, 0), 0), utilityKey);
    if (extracted.length > 1) { await page.screenshot({ path: path.join(dir, '2026-12-23-multi-' + bill.key + '.png') }); fs.writeFileSync(path.join(dir, '2026-12-23-multi-' + bill.key + '.txt'), await page.evaluate(() => (document.getElementById('view-pdf') || document.body).innerText)); }
    try {
      // one bill in the file: the green Save button; several bills: the Save all button
      if (extracted.length === 1) await page.locator('button[data-fb="energy.pdf.save-btn"]:visible').first().click({ timeout: 15000 });
      else await page.locator('button:has-text("Save all"):visible').first().click({ timeout: 15000 });
    } catch (error) {
      fs.writeFileSync(path.join(dir, '2026-12-23-debug-' + bill.key + '.txt'), await page.evaluate(() => (document.getElementById('view-pdf') || document.body).innerText));
      await page.screenshot({ path: path.join(dir, '2026-12-23-debug-' + bill.key + '.png') });
      readerFails.push(bill.key + ': the save control was not found');
      continue;
    }
    // several bills: the Save Summary window; one bill: no window, the bill count of the store goes up
    if (extracted.length > 1) await page.waitForSelector('#saveSummaryModal', { state: 'attached', timeout: 30000 }).catch(() => {});
    else await page.waitForFunction(storedBillCountAbove, { key: utilityKey, count: billsBefore }, { timeout: 30000 }).catch(() => {});
    await sleep(500);
    const summary = await page.evaluate(() => { const el = document.getElementById('saveSummaryModal'); return el ? el.innerText.replace(/\s+/g, ' ') : ''; });
    fs.writeFileSync(path.join(dir, '2026-12-23-save-summary-' + bill.key + '.txt'), summary);
    if (await page.locator('#saveSummaryModal button').count()) await page.locator('#saveSummaryModal button').first().click().catch(() => {});
    await sleep(400);
    const util = await page.evaluate((key) => JSON.parse(JSON.stringify(DB.get(key, null))), utilityKey);
    // which meter must hold each bill: the meter of the account and the commodity
    for (const [commodity, printed] of expectedSets) {
      const target = answers.BUILDINGS.flatMap((b) => b.meters).find((m) => m.account === bill.account && m.commodity.toLowerCase() === commodity.toLowerCase());
      if (!target) { saveFails.push(bill.key + ' ' + commodity + ': the layer has no meter of this account and commodity'); continue; }
      savedPdfKeys['m:' + target.id] = true;
      const meter = meterOf(util, target.id);
      const start = bill.printedBy ? null : bill.start;
      const rows = meter.bills.filter((row) => (start ? row.start === start : true));
      rowsChecked++;
      if (rows.length !== 1) { saveFails.push(bill.key + ' ' + commodity + ' meter ' + target.id + ': ' + meter.bills.length + ' bills stored, expected 1 (' + meter.bills.map((r) => r.start).join(',') + ')'); continue; }
      const row = rows[0];
      if (row.pdfKey) storedPdfs[row.pdfKey] = file;
      for (const [field, wanted] of Object.entries(printed)) {
        const rowField = answers.ROW_FIELD[field];
        if (!rowField) continue;
        rowFieldsChecked++;
        if (!sameValue(row[rowField], wanted)) saveFails.push(bill.key + ' ' + commodity + ' stored ' + rowField + ': ' + JSON.stringify(row[rowField]) + ' printed ' + JSON.stringify(wanted));
      }
      // no other meter of the layer got a bill from this file
      const strays = answers.BUILDINGS.flatMap((b) => b.meters).filter((m) => m.id !== target.id && !(bill.printedBy && expectedSets.some(([c]) => m.commodity.toLowerCase() === c.toLowerCase() && m.account === bill.account)) && meterOf(util, m.id).bills.length && !savedPdfKeys['m:' + m.id]);
      strays.forEach((m) => saveFails.push(bill.key + ': stray bill on meter ' + m.id));
      savedPdfKeys['m:' + target.id] = true;
      // Utility Data shows the bill on the right month
      await page.evaluate(() => sv('utility', document.querySelector('.s-item[onclick*="\'utility\'"]')));
      const building = answers.BUILDINGS.find((b) => b.meters.some((m) => m.id === target.id));
      await page.evaluate((a) => { udSelectProj(a.p); udSelectBldg(a.b); udSelectMeter(a.m); }, { p: PID, b: building.id, m: target.id });
      await page.waitForSelector('#billsBodyTbl tr[data-bill-start]', { state: 'attached', timeout: 15000 }).catch(() => {});
      await sleep(300);
      const shown = await page.evaluate((s) => {
        const tr = [...document.querySelectorAll('#billsBodyTbl tr[data-bill-start="' + s + '"]')].filter((t) => t.offsetParent !== null)[0];
        const heads = [...document.querySelectorAll('#billsHdrTbl th')].map((t) => t.innerText.replace(/\s+/g, ' ').trim());
        return tr ? { heads, cells: [...tr.children].map((c) => c.innerText.replace(/\s+/g, ' ').trim()) } : null;
      }, row.start);
      if (!shown) { shownFails.push(bill.key + ' ' + commodity + ': Utility Data shows no row for ' + row.start); continue; }
      fs.writeFileSync(path.join(dir, '2026-12-23-shown-' + bill.key + '-' + commodity + '.json'), JSON.stringify(shown));
      const monthWanted = MONTH_NAMES[+row.start.slice(5, 7) - 1];
      const totalWanted = printed.TotalCurrentCharges !== undefined ? printed.TotalCurrentCharges : printed.TotalAmountDue;
      const totalCell = shown.cells[shown.heads.findIndex((h) => /^TOTAL CURRENT CHARGES/i.test(h))] || '';
      if (!shown.cells.slice(0, 3).join(' ').includes(monthWanted)) shownFails.push(bill.key + ' ' + commodity + ': month cell "' + shown.cells.slice(0, 3).join(' | ') + '" has no ' + monthWanted);
      if (!sameValue(totalCell, totalWanted)) shownFails.push(bill.key + ' ' + commodity + ': Utility Data total "' + totalCell + '" printed ' + totalWanted);
    }
  }
  // ---- corrections review: the March bill follows a missing February; its stored PDF prints "Previously Billed" ----
  const correctionFails = [];
  let correctionNote = '';
  try {
    await core.putFile(S, answers.CORRECTION.pdfKey, core.makePdf([core.billPage(answers.CORRECTION.account, '03/01/2026', '03/31/2026', '230.00').concat(['Previously Billed ......... $' + answers.CORRECTION.previouslyBilled.toFixed(2)])]).toString('base64'));
    await page.evaluate(() => sv('utility', document.querySelector('.s-item[onclick*="\'utility\'"]')));
    await page.evaluate((id) => udSelectProj(id), PID);
    await sleep(600);
    await page.locator('button[onclick="openBillCorrectionsReviewModal()"]:visible').first().click({ timeout: 15000 });
    await page.waitForSelector('.bcr-row-check', { timeout: 60000 });
    const modalText = await page.evaluate(() => document.getElementById('bcrModal').innerText.replace(/\s+/g, ' '));
    fs.writeFileSync(path.join(dir, '2026-12-23-corrections-modal.txt'), modalText);
    const rowIds = await page.evaluate(() => Array.from(document.querySelectorAll('.bcr-row-check')).map((box) => box.dataset.rowid));
    if (rowIds.length !== 1) correctionFails.push('the review lists ' + rowIds.length + ' rows, known 1 (the March bill)');
    if (!modalText.includes(answers.CORRECTION.previouslyBilled.toFixed(2))) correctionFails.push('the review does not show the printed Previously Billed ' + answers.CORRECTION.previouslyBilled.toFixed(2));
    if (!(await page.locator('.bcr-row-check:checked').count())) await page.locator('.bcr-row-check').first().check();
    await page.locator('#bcrApplyBtn').click();
    await sleep(1500);
    const util = await page.evaluate((key) => JSON.parse(JSON.stringify(DB.get(key, null))), utilityKey);
    const march = meterOf(util, answers.CORRECTION.meterId).bills.find((bill) => bill.id === 'rCorr2026-03');
    const january = meterOf(util, answers.CORRECTION.meterId).bills.find((bill) => bill.id === 'rCorr2026-01');
    if (!march || Number(march.previouslyBilled) !== knownValue(answers.CORRECTION.previouslyBilled)) correctionFails.push('the stored March previouslyBilled is ' + (march && march.previouslyBilled) + ', printed ' + answers.CORRECTION.previouslyBilled);
    if (march && (Number(march.kwh) !== 1000 || Number(march.totalCost) !== 230)) correctionFails.push('the March kWh or total changed (' + march.kwh + ' / ' + march.totalCost + ')');
    if (january && january.previouslyBilled) correctionFails.push('the January bill got a previouslyBilled value ' + january.previouslyBilled);
    // the window stays open after Apply (it still lists the flagged bills): close it as a user does
    await page.locator('#bcrModal .modal-x').first().click(); await page.waitForSelector('#bcrModal.open', { state: 'detached', timeout: 5000 });
    correctionNote = 'one row (the March bill), stored Previously Billed ' + (march && march.previouslyBilled);
  } catch (error) {
    const shownText = await page.evaluate(() => { const el = document.getElementById('bcrModal'); return el ? el.innerText.replace(/\s+/g, ' ').slice(0, 300) : 'no review window'; }).catch(() => '');
    correctionFails.push('the check stopped: ' + String(error.message).split('\n')[0].slice(0, 120) + ' (window text: ' + shownText + ')');
    await page.evaluate(() => { const el = document.getElementById('bcrModal'); if (el) { el.classList.remove('open'); el.style.display = 'none'; } document.querySelectorAll('.modal-bg.open, .modal.open').forEach((m) => m.classList.remove('open')); }).catch(() => {});
  }
  rec('pdf.corrections-review', correctionFails.length === 0, correctionFails.length ? correctionFails.join(' ; ') : 'the review of the missing-February case lists ' + correctionNote + '; the other values stay');

  // ---- export of the saved PDFs: Data menu > Export PDFs; every stored file is in the download with the same bytes ----
  const exportFails = [];
  let exportNote = '';
  try {
    const storedKeys = await core.fileKeys(S);
    await page.click('#siteDataBtn');
    await page.waitForSelector('#siteDataMenu', { timeout: 3000 });
    const download = await c11.downloadOf(S, () => page.locator('#siteDataMenu button', { hasText: 'Export PDFs' }).first().click(), 60000);
    fs.writeFileSync(path.join(dir, '2026-12-23-export-' + download.name), download.buf);
    const parsed = JSON.parse(download.buf.toString('utf8'));
    if (!/^CompanyHub-PDFs-\d{8}-part001\.json$/.test(download.name)) exportFails.push('file name "' + download.name + '"');
    if (parsed._companyHubPdfExport !== true || parsed.part !== 1) exportFails.push('the file marker is ' + parsed._companyHubPdfExport + ', part ' + parsed.part);
    const exportedKeys = Object.keys(parsed.items || {}).sort();
    if (parsed.count !== exportedKeys.length) exportFails.push('count ' + parsed.count + ' but ' + exportedKeys.length + ' items');
    if (JSON.stringify(exportedKeys) !== JSON.stringify(storedKeys)) exportFails.push('exported keys ' + exportedKeys.length + ' differ from the ' + storedKeys.length + ' stored keys: missing ' + storedKeys.filter((key) => !exportedKeys.includes(key)).join(',') + ' extra ' + exportedKeys.filter((key) => !storedKeys.includes(key)).join(','));
    Object.entries(storedPdfs).forEach(([key, file]) => {
      const exported = parsed.items[key];
      if (!exported) { exportFails.push('the PDF of ' + key + ' is not in the export'); return; }
      const bytes = Buffer.from(String(exported).replace(/^data:[^,]*,/, ''), 'base64');
      const chosenBytes = fs.readFileSync(file);
      if (!bytes.equals(WRONG_ANSWERS ? chosenBytes.subarray(1) : chosenBytes)) exportFails.push('the exported bytes of ' + key + ' (' + bytes.length + ') differ from the chosen file ' + path.basename(file) + ' (' + fs.statSync(file).size + ')');
    });
    if (!Object.keys(storedPdfs).length) exportFails.push('no saved bill has a stored PDF key, so no bytes could be compared');
    exportNote = exportedKeys.length + ' stored PDFs in ' + download.name + '; ' + Object.keys(storedPdfs).length + ' saved-bill PDFs equal the chosen files byte for byte';
  } catch (error) { exportFails.push('the check stopped: ' + String(error.message).split('\n')[0].slice(0, 160)); }
  rec('pdf.bills-export', exportFails.length === 0, exportFails.length ? exportFails.join(' ; ') : exportNote);
  rec('pdf.bill-reader-per-provider', readerFails.length === 0, readerFails.length ? readerFails.length + ' of ' + fieldsChecked + ' printed fields differ: ' + readerFails.slice(0, 8).join(' ; ') : fieldsChecked + ' printed fields of ' + answers.BILLS.length + ' bills (8 rule sets) equal the printed values; ' + readerNotes.join('; '));
  rec('pdf.bill-save-to-meter', saveFails.length === 0 && shownFails.length === 0, (saveFails.length ? saveFails.length + ' stored values differ: ' + saveFails.slice(0, 8).join(' ; ') : rowsChecked + ' rows on the right meter and month, ' + rowFieldsChecked + ' stored fields equal the printed values') + (shownFails.length ? ' | Utility Data: ' + shownFails.slice(0, 5).join(' ; ') : ' | Utility Data shows each month and total'));
}

module.exports = { layer, run };
