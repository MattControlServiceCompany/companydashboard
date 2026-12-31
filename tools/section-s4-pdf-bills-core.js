// tools/section-s4-pdf-bills-core.js: shared code of the S4 section tests (tools/test-section-pdf-bills-a.js and -b.js, backlog 191c5db9,
// plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S4). Not a test (the gate runs only tools/test-*.js).
// It holds: the S4 seed (the section seed plus one electric meter with a numeric account that the synthetic PDF matches,
// and a Saved Bills pool), the synthetic PDF maker (a text-layer PDF, so no OCR runs), upload helpers that use the real file input,
// stored-data helpers, and the PDF file store reader (IndexedDB, through the page's own pdfLoad). It computes no savings, rate or month.
'use strict';
const fs = require('fs');
const path = require('path');
const base = require('./section-s3-common.js');
const { lib, seed, sleep, clone, A, UTIL, enter } = base;

const SYN_ACCT = '1000000001'; // account on the synthetic PDF and on the S4 meter
const S4 = { bldg: 'bS4Hall', elec: 'mS4Elec', otherBldg: 'bS4Other', otherElec: 'mS4ElecOther' };

// One PDF page per entry; each entry is an array of text lines (same maker as tools/test-pdf-view-after-reload.js).
// fontSize: a real bill never prints outside the page, and the reader leaves out text that is off the page; long lines need a smaller size.
function makePdf(pageLines, fontSize = 14) {
  const n = pageLines.length;
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  const kids = [];
  for (let i = 0; i < n; i++) kids.push(3 + i * 2 + ' 0 R');
  objs[2] = '<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + n + ' >>';
  for (let i = 0; i < n; i++) {
    let ops = 'BT /F1 ' + fontSize + ' Tf 40 740 Td 18 TL\n';
    pageLines[i].forEach((l) => (ops += '(' + l + ') Tj T*\n'));
    ops += 'ET';
    objs[3 + i * 2] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ' + (4 + i * 2) + ' 0 R /Resources << /Font << /F1 ' + (3 + n * 2) + ' 0 R >> >> >>';
    objs[4 + i * 2] = '<< /Length ' + ops.length + ' >>\nstream\n' + ops + '\nendstream';
  }
  objs[3 + n * 2] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  let s = '%PDF-1.4\n';
  const o = [];
  const N = 3 + n * 2;
  for (let i = 1; i <= N; i++) {
    o[i] = s.length;
    s += i + ' 0 obj\n' + objs[i] + '\nendobj\n';
  }
  const x = s.length;
  s += 'xref\n0 ' + (N + 1) + '\n0000000000 65535 f \n';
  for (let i = 1; i <= N; i++) s += String(o[i]).padStart(10, '0') + ' 00000 n \n';
  s += 'trailer\n<< /Size ' + (N + 1) + ' /Root 1 0 R >>\nstartxref\n' + x + '\n%%EOF';
  return Buffer.from(s, 'latin1');
}
// A complete page: the account number has 10 digits and the meter row proves the kWh and the kW (the reader holds a page without them).
const billPage = (acct, from, to, amt, addr) => [
  'SYNTHETIC UTILITY BILL TEST', 'Account Number ' + acct, 'Service Address ' + (addr || '202 TEST ST'),
  'Billing Details - service from ' + from + ' to ' + to, 'Customer Chg $25.00', 'Energy Chg 1000.00 kWh $80.00',
  'Demand Chg 10.00 kW $90.00', 'TDC Chg $' + (Number(amt) - 195).toFixed(2), 'Current Charges $' + amt, 'Total Amount Due $' + amt,
  'Read Date Read Date Days Read End Read Start Read Difference Multiplier kWh Used KW Used RKVA Used',
  from.slice(0, 5) + ' ' + to.slice(0, 5) + ' ' + Math.round((new Date(to) - new Date(from)) / 864e5) + ' 2,000.0000 1,000.0000 1,000.0000 1.0000 1,000.0000 10.0000 2.0000',
];

// Stored bill rows of the S4 electric meter: December 2025 and January 2026 (the January period is the one a PDF page repeats).
function s4Row(ym, kwh, total) {
  const last = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
  return { id: 'rS4' + ym, commodity: 'Electric', start: ym + '-01', end: ym + '-' + String(last).padStart(2, '0'), numberOfDays: String(last), kwh, totalCost: total, utilityCompany: 'Synth Power Co', accountNumber: SYN_ACCT };
}
function buildBackup() {
  const b = base.buildBackup();
  const util = b[UTIL];
  const mk = (id, bills) => ({ id, commodity: 'Electric', provider: 'Synth Power Co', account: SYN_ACCT, meter: '', maddr: '202 TEST ST', billUnit: 'kWh', displayUnit: 'kWh', inclusive: true, bills });
  util.buildings.push({ id: S4.bldg, name: 'Synth S4 Hall', addr: '202 TEST ST, Test City, TS 66000', zip: '66000', sqft: 10000, meters: [mk(S4.elec, [s4Row('2025-12', 1000, 200), s4Row('2026-01', 900, 190)])] });
  util.buildings.push({ id: S4.otherBldg, name: 'Synth S4 Other', addr: '303 TEST ST, Test City, TS 66000', zip: '66000', sqft: 5000, meters: [Object.assign(mk(S4.otherElec, [Object.assign(s4Row('2025-12', 500, 100), { id: 'rS4o2025-12', accountNumber: '2000000002' })]), { account: '2000000002', maddr: '303 TEST ST' })] });
  b.en_projects[0].scope.buildingIds.push(S4.bldg, S4.otherBldg);
  return b;
}

const SYN_HASH = 'JVBERi0xLjQgU1lOVEhFVElD'; // base64 of "%PDF-1.4 SYNTHETIC" start: a tiny stored file is enough for the file-key checks
const fakeB64 = (tag) => Buffer.from('%PDF-1.4 SYNTHETIC ' + tag).toString('base64');

// Page-side: every key of the PDF file store (IndexedDB).
const fileKeys = (S) => S.page.evaluate(async () => (await _pdfExportAllKeys()).slice().sort());
const fileExists = (S, key) => S.page.evaluate(async (k) => !!(await pdfLoad(k)), key);
const putFile = (S, key, b64) => S.page.evaluate(async (a) => { await pdfStore(a.k, a.b); return true; }, { k: key, b: b64 });

// Stop the OCR engine (tesseract) in this page: a text-layer PDF never needs it. Same idea as tools/pdf-test-net.js.
async function noOcr(S) {
  await S.page.route(/tesseract/i, (route) => route.abort());
}
// The real file input: a user choosing files. The page is on the PDF Bills view.
async function openPdfView(S) {
  await S.page.evaluate(() => sv('pdf', document.querySelector('.s-item[onclick*="\'pdf\'"]')));
  await sleep(500);
}
async function upload(S, files, kind) {
  await S.page.setInputFiles('#pdfInput', files);
  // One popup for each file extracted before, one after the other.
  for (let popups = 0; popups < (Array.isArray(files) ? files.length : 1); popups++) {
    const shown = await S.page.waitForSelector('#pdfRepeatModal', { timeout: 2500 }).catch(() => null);
    if (!shown) break;
    await S.page.locator('#pdfRepeatModal [data-repeat-act="again"]').click();
    await S.page.waitForSelector('#pdfRepeatModal', { state: 'detached', timeout: 5000 }).catch(() => null);
  }
  await S.page.waitForFunction(
    (k) => (k === 'batch' ? window._pdfQueue && window._pdfQueue.status === 'done' : !window._pdfQueue && window._pdfMultiBills && window._pdfMultiBills.length && window._pdfSrcKey),
    kind, { timeout: 90000 },
  );
  await sleep(700);
}
// Ids of bills ADDED by an act() result (a path that ends at the bill id), and the ids of bills with any changed path.
const addedBills = (r, mid) => r.util.filter((p) => p.includes('.meters.' + mid + '.bills.') && p.split('.bills.')[1].indexOf('.') < 0).map((p) => p.split('.bills.')[1]);
const changedBillIds = (r) => Array.from(new Set(r.util.filter((p) => p.includes('.bills.')).map((p) => p.split('.bills.')[1].split('.')[0])));
const clickText = (S, re) => S.page.getByText(re).locator('visible=true').first().click();
const stored = (S, key) => S.page.evaluate((k) => JSON.parse(JSON.stringify(DB.get(k, null))), key);
const saved = (S) => S.page.evaluate(() => JSON.parse(JSON.stringify(DB.get('en_pdf_bills', []) || [])));


// ---- The Saved Bills pool (unassigned bills in en_pdf_bills). The extracted values come from the REAL extraction of one synthetic file, so the
// records have the shape the app writes. Five records: three of an account that no meter has (Jan, Feb, Mar 2026), and two of the S4 meter's
// account (Mar 2026 = a new period; Jan 2026 = a period the meter already has).
const POOL = { A: 'sbS4A', B: 'sbS4B', C: 'sbS4C', D: 'sbS4D', E: 'sbS4E', ORPHAN: 'sbS4Orph', ASSIGNED: 'sbS4Asg' };
const POOL_SHARED = 'en_pdf_shared_s4pool';
const POOL_ACCT = '9000000009';
async function poolRecords(S, dir) {
  const f = path.join(dir, 'pool.pdf');
  fs.writeFileSync(f, makePdf([
    billPage(POOL_ACCT, '01/01/2026', '01/31/2026', '200.00', '999 NOWHERE RD'),
    billPage(POOL_ACCT, '02/01/2026', '02/28/2026', '210.00', '999 NOWHERE RD'),
    billPage(POOL_ACCT, '03/01/2026', '03/31/2026', '220.00', '999 NOWHERE RD'),
    billPage(SYN_ACCT, '03/01/2026', '03/31/2026', '230.00'),
    billPage(SYN_ACCT, '01/01/2026', '01/31/2026', '240.00'),
  ]));
  await S.restore(buildBackup());
  await enter(S);
  await openPdfView(S);
  await upload(S, f, 'single');
  const ext = await S.page.evaluate(() => JSON.parse(JSON.stringify(window._pdfMultiBills)));
  const ids = [POOL.A, POOL.B, POOL.C, POOL.D, POOL.E];
  return ext.map((e, i) => Object.assign({
    id: ids[i], savedAt: '2026-12-0' + (i + 1) + 'T10:00:00.000Z', projId: null, projName: 'General',
    hasPDF: i > 0, pdfKey: i > 0 ? POOL_SHARED : null, pdfPageStart: null, pdfPageEnd: null,
  }, e));
}
// The S4 backup plus Saved Bills records. extra: more records (an orphaned one, an assigned one).
function poolBackup(records, extra) {
  const b = buildBackup();
  b.en_pdf_bills = clone(records).concat(clone(extra || []));
  return b;
}
async function freshPool(S, records, extra) {
  await S.restore(poolBackup(records, extra));
  await enter(S);
  await openPdfView(S);
  await putFile(S, 'en_pdf_file_' + POOL.A, fakeB64('own-a'));
  await putFile(S, POOL_SHARED, fakeB64('shared'));
}
const savedIds = (S) => saved(S).then((l) => l.map((x) => x.id).sort());
// Set difference of two sorted key lists
const gone = (before, after) => before.filter((k) => !after.includes(k));
const added = (before, after) => after.filter((k) => !before.includes(k));
// A user confirming the shared confirm dialog, or cancelling it.
const confirmNo = async (S) => { await S.page.waitForSelector('#confirmModal.open', { timeout: 8000 }); await S.page.locator('#confirmModal .modal-ftr button').first().click(); await sleep(250); };
// The row the ONE row builder makes for a saved record, evaluated in the page (the expected stored values).
const expectedFromRecord = (S, rec, meterId, bldgId) => S.page.evaluate((a) => {
  const m = a.mid ? getUDBldg(udSelProjId || a.pid, a.bldg).meters.find((x) => x.id === a.mid) : null;
  const r = billRowFromExtracted(a.rec, m, {});
  return { start: r.start, end: r.end, kwh: r.kwh, totalCost: r.totalCost };
}, { rec, mid: meterId, bldg: bldgId, pid: seed.IDS.A });

module.exports = Object.assign({}, base, { SYN_ACCT, S4, makePdf, billPage, buildBackup, fakeB64, fileKeys, fileExists, putFile, noOcr, clickText, addedBills, POOL, POOL_SHARED, POOL_ACCT, poolRecords, poolBackup, freshPool, savedIds, gone, added, confirmNo, expectedFromRecord, addedBills, changedBillIds, openPdfView, upload, stored, saved, SYN_HASH, fs, path });
