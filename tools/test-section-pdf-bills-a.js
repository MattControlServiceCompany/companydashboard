// tools/test-section-pdf-bills-a.js: SECTION TEST S4, part a: PDF Bills upload, review bar, duplicate modal, multi-building save, OCR queue
// (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S4). Part b (test-section-pdf-bills-b.js): Saved Bills,
// Assign, Manual Assign, attach PDFs, corrections review, PDF dock, real-data pass. Shared code: tools/section-s4-pdf-bills-core.js.
// Real UI in headless Chromium, synthetic data (tools/section-seed.js + a meter that the synthetic PDF matches). The PDFs are text-layer PDFs
// chosen through the REAL file input, so the real extraction runs; the OCR engine is blocked (a text-layer PDF never needs it).
// Actions here: handlePDFUpload, savePDFAllBills, openDupModal + skipDupBill / overwriteDupBill / mergeDupBill / applyDupSelections,
//   confirmMultiBuildingSave, selectQueueFile, retryQueueFile, saveQueuedBills.
// Checks (map 12.1): 1 LOAD, 2 NUMBERS (each saved row equals billRowFromExtracted, the ONE row builder, evaluated in the page for the same
//   extracted bill; the Bills table shows the owner values: calcDays U8, billMonth U1, getStoredRate R2), 3 NO-EDIT (upload and opening the
//   duplicate modal write nothing), 4 ONE EDIT (a duplicate action changes only that bill), 5 RELOAD (saved rows and PDF file keys survive),
//   7 UNDO SCOPE is in part b. 6 OUTPUTS: this section has no download.
// Not duplicated: test-ocr-review-bar, test-ocr-save-state, test-pdf-batch-key, test-pdf-upload-gating, test-pdf-view-after-reload (this adds the
//   stored-data diff of every action and the owner-value check of the saved rows).
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-pdf-bills-a.js
'use strict';
const path = require('path');
const C = require('./section-s4-pdf-bills-core.js');
const { lib, seed, sleep, act, fmtList, makeChecker, S4 } = C;

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = makeChecker();
const PID = seed.IDS.A;
const MID = S4.elec;
const JAN = 'rS42026-01';
const TMP = require('./tmp-root.js');

const fileA = [C.billPage(C.SYN_ACCT, '01/01/2026', '01/31/2026', '200.00'), C.billPage(C.SYN_ACCT, '02/01/2026', '02/28/2026', '200.00'), C.billPage(C.SYN_ACCT, '03/01/2026', '03/31/2026', '200.00')];
const fileMulti = [C.billPage(C.SYN_ACCT, '02/01/2026', '02/28/2026', '210.00'), C.billPage('2000000002', '01/01/2026', '01/31/2026', '230.00', '303 TEST ST')];
const fileQ1 = [C.billPage(C.SYN_ACCT, '02/01/2026', '02/28/2026', '220.00')];
const fileQ2 = [C.billPage('2000000002', '02/01/2026', '02/28/2026', '240.00', '303 TEST ST')];

const snap = (S) => S.page.evaluate(() => JSON.parse(JSON.stringify(window._pdfMultiBills.map((b) => ({ a: b.AccountNumber, s: b.BillingPeriodStart, e: b.BillingPeriodEnd })))));
// In the page: the row the ONE row builder makes for each extracted bill (the expected stored values), for the S4 meter.
const expectedRows = (S, mid, bldg) => S.page.evaluate((a) => {
  const m = getUDBldg(udSelProjId || a.pid, a.bldg).meters.find((x) => x.id === a.mid);
  return (window._pdfMultiBills || []).map((b) => { const r = billRowFromExtracted(b, m, {}); return { start: r.start, end: r.end, kwh: r.kwh, totalCost: r.totalCost, acct: b.AccountNumber }; });
}, { mid, bldg, pid: PID });
const closeSummary = async (S) => { if (await S.page.locator('#saveSummaryModal').count()) { await S.page.locator('#saveSummaryModal button').first().click(); await sleep(250); } };
const saveAll = async (S) => { await S.page.locator('button[onclick*="savePDFAllBills"]:visible').first().click(); await S.page.waitForSelector('#saveSummaryModal', { state: 'attached', timeout: 20000 }); await sleep(300); };
// The review bar's duplicate list (single file): open it and press one of Overwrite / Merge / Attach / Skip for the bill at index 0.
async function popAct(S, action) {
  await S.page.locator('button[onclick*="_pdfTogglePop(\'dup\')"]:visible').first().click();
  await sleep(250);
  await S.page.locator('details summary:visible').first().click();
  await sleep(200);
  await S.page.locator('.pdf-pop-actions button[onclick*="\'' + action + '\'"]:visible').first().click();
  await sleep(300);
}
// The queue table's Resolve button opens the comparison modal (the one place the modal opens).
async function openDup(S) {
  await S.page.locator('button[onclick^="openQueueDupModal"]:visible').first().click();
  await S.page.waitForSelector('#dupCompareModal.open', { timeout: 8000 });
  await sleep(250);
}
const dupBtn = (S, fn) => S.page.locator('#dupCompareModal button[onclick="' + fn + '()"]').first();
async function fresh(S) {
  await S.restore(C.buildBackup());
  await C.enter(S);
  await C.openPdfView(S);
}
const rowOf = (r, bid) => r.ka[C.S4.bldg].meters[MID].bills[bid];

(async () => {
  const srv = await lib.startServer(REPO);
  const dir = TMP.mkTmpDir('s4a-files-');
  let S;
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    S = await lib.openApp('s4a-synth', REPO, srv.base);
    await C.noOcr(S);
    const fA = path.join(dir, 'synth-a.pdf'), fM = path.join(dir, 'synth-multi.pdf'), fQ1 = path.join(dir, 'synth-q1.pdf'), fQ2 = path.join(dir, 'synth-q2.pdf'), fBad = path.join(dir, 'synth-bad.pdf');
    C.fs.writeFileSync(fA, C.makePdf(fileA));
    C.fs.writeFileSync(fM, C.makePdf(fileMulti));
    C.fs.writeFileSync(fQ1, C.makePdf(fileQ1));
    C.fs.writeFileSync(fQ2, C.makePdf(fileQ2));
    C.fs.writeFileSync(fBad, 'this is not a pdf');

    await fresh(S);
    const derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    check(S.loadErrors.length === 0, '1 LOAD: no console or page error while the page loads (' + fmtList(S.loadErrors) + ')');

    // ================ 3 NO-EDIT: choosing a file writes nothing (handlePDFUpload is marked AUTO-WRITE in the map)
    console.log('[S4a] upload');
    let r = await act(S, derivedRe, () => C.upload(S, fA, 'single'), 300);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '3 NO-EDIT: choosing a 3-page file writes no stored data (changed: ' + fmtList(r.util.concat(r.others.map((d) => d.key))) + ', writes ' + r.writes.length + ')');
    const ext = await snap(S);
    check(ext.length === 3 && ext.every((b) => b.a === C.SYN_ACCT), 'upload: the real extraction reads 3 bills of account ' + C.SYN_ACCT + ' from the 3 pages (' + ext.length + ')');
    check(S.errors.concat(S.pageErrors).length === 0, 'upload: no console or page error (' + fmtList(S.errors.concat(S.pageErrors)) + ')');
    const saveBtn = await S.page.locator('button[onclick*="savePDFAllBills"]:visible').first().innerText();
    check(/Save all 3 periods/.test(saveBtn), 'review bar: the save button says "' + saveBtn.trim() + '"');
    const exp = await expectedRows(S, MID, S4.bldg);
    check(exp.length === 3 && exp[0].kwh == 1000 && Math.abs(Number(exp[0].totalCost) - 200) < 0.005, '2 NUMBERS: the row builder reads kWh 1000 and total 200.00 from page 1 (' + JSON.stringify(exp[0]) + ')');

    // ================ review bar duplicate list: Skip, then Save all
    console.log('[S4a] duplicate list (single file)');
    r = await act(S, derivedRe, () => popAct(S, 'skip'), 300);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '4 Skip: no stored data changes (' + fmtList(r.util) + ')');
    r = await act(S, derivedRe, () => saveAll(S), 400);
    const added = C.addedBills(r, MID);
    check(added.length === 2 && r.util.every((p) => !p.includes(JAN)), '4 Skip then Save all: exactly 2 bills are added and the January bill is not touched (added ' + added.length + ', changed ' + fmtList(r.util) + ')');
    const sumTxt = await S.page.evaluate(() => (document.getElementById('saveSummaryModal') || { innerText: '' }).innerText.replace(/\s+/g, ' '));
    check(/2 saved/.test(sumTxt), 'save summary reports 2 saved (' + sumTxt.slice(0, 140) + ')');
    check(r.others.length === 0, 'no other data key changed (' + r.others.map((d) => d.key.replace(/_\d{6,}.*$/, '_<id>')).join(', ') + ')');
    // 2 NUMBERS: the two added rows equal the row builder's values; the Bills table shows the owner values
    const newRows = added.map((id) => rowOf(r, id));
    [[exp[1], 'February'], [exp[2], 'March']].forEach(([e, name]) => {
      const row = newRows.find((x) => x.start === e.start);
      check(!!row && Number(row.kwh) === Number(e.kwh) && Math.abs(Number(row.totalCost) - Number(e.totalCost)) < 0.005 && row.end === e.end, '2 NUMBERS: the saved ' + name + ' row equals the row builder (kWh ' + (row && row.kwh) + ' / ' + e.kwh + ', total ' + (row && row.totalCost) + ' / ' + e.totalCost + ')');
    });
    await closeSummary(S);
    await C.gotoMeter(S, PID, S4.bldg, MID);
    let bad = [];
    for (const id of added) bad = bad.concat((C.factMismatches(await C.facts(S, MID, id))).map((m) => id + ': ' + m));
    check(bad.length === 0, '2 NUMBERS: the Bills table of the 2 new rows equals its owners calcDays U8, billMonth U1, getStoredRate R2 (' + fmtList(bad) + ')');
    const keysAfterSave = await C.fileKeys(S);
    check(keysAfterSave.some((k) => /^en_pdf_shared_/.test(k)), 'the PDF file is stored once under a shared key (' + keysAfterSave.filter((k) => /^en_pdf_/.test(k)).length + ' key)');
    check(newRows.every((x) => x.pdfKey && keysAfterSave.includes(x.pdfKey)), 'each new row points at a stored PDF key');
    await S.reload();
    await C.enter(S);
    const dumpR = await S.dump();
    const util5 = C.pick(dumpR, C.UTIL).buildings.find((b) => b.id === S4.bldg).meters.find((m) => m.id === MID);
    check(added.every((id) => util5.bills.some((b) => b.id === id)) && (await C.fileKeys(S)).join() === keysAfterSave.join(), '5 RELOAD: the 2 saved bills and the PDF file keys are still there');

    // ================ Overwrite / Merge / Attach PDF only (one bill each)
    const ow = [];
    for (const act1 of ['overwrite', 'merge', 'attach']) {
      console.log('[S4a] ' + act1);
      await fresh(S);
      await C.upload(S, fA, 'single');
      const keysBefore = await C.fileKeys(S);
      r = await act(S, derivedRe, () => popAct(S, act1), 1200);
      const ps = r.util.slice();
      check(ps.length > 0 && ps.every((p) => p.startsWith(S4.bldg + '.meters.' + MID + '.bills.' + JAN + '.')), '4 ' + act1 + ': changes only the January bill (' + fmtList(ps) + ')');
      check(C.addedBills(r, MID).length === 0, act1 + ' adds no other bill (February and March are not saved by it)');
      const jan = rowOf(r, JAN);
      const keysNow = await C.fileKeys(S);
      check(keysNow.filter((k) => /^en_pdf_shared_/.test(k)).length === 1 && jan.pdfKey && keysNow.includes(jan.pdfKey), act1 + ' stores the PDF once and links it to the January row (shared keys ' + keysNow.filter((k) => /^en_pdf_shared_/.test(k)).length + ', before ' + keysBefore.length + ', now ' + keysNow.length + ')');
      if (act1 === 'overwrite') {
        ow.push(...ps);
        check(Number(jan.kwh) === 1000 && Math.abs(Number(jan.totalCost) - 200) < 0.005, '2 NUMBERS: after Overwrite January shows the new kWh 1000 and total 200 (was 900 / 190): ' + jan.kwh + ' / ' + jan.totalCost);
      }
      if (act1 === 'merge') {
        check(Number(jan.kwh) === 900 && Math.abs(Number(jan.totalCost) - 190) < 0.005, '2 NUMBERS: Merge keeps the saved kWh 900 and total 190 and fills only empty fields: ' + jan.kwh + ' / ' + jan.totalCost);
        check(ps.every((p) => ow.includes(p)), 'Merge changes no path that Overwrite would not change (' + fmtList(ps.filter((p) => !ow.includes(p))) + ')');
      }
      if (act1 === 'attach') {
        check(Number(jan.kwh) === 900 && Math.abs(Number(jan.totalCost) - 190) < 0.005 && ps.every((p) => /pdf|hasPDF/i.test(p.split('.bills.')[1])), '4 Attach PDF only: no value changes, only PDF link fields (' + fmtList(ps.map((p) => p.split('.bills.')[1])) + ')');
      }
    }

    // ================ comparison modal (queue mode): Overwrite, then field choice
    console.log('[S4a] comparison modal');
    const fDup = path.join(dir, 'synth-dup.pdf');
    C.fs.writeFileSync(fDup, C.makePdf([fileA[0]]));
    await fresh(S);
    r = await act(S, derivedRe, async () => { await C.upload(S, [fDup, fQ2], 'batch'); await openDup(S); }, 300);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '3 NO-EDIT: choosing 2 files and opening the comparison modal writes nothing (' + fmtList(r.util) + ')');
    const modalText = await S.page.evaluate(() => document.getElementById('dupCompareModal').innerText.replace(/\s+/g, ' '));
    check(/Duplicate Bill/.test(modalText) && /Existing/.test(modalText) && /New \(extracted\)/.test(modalText), 'the modal shows Existing and New (extracted) columns');
    const pick = 'kWhConsumed'; // keep the SAVED kWh (900) while the new file says 1000
    const pickCell = S.page.locator('#dupCompareTable td[onclick*="\'' + pick + '\',false"]').first();
    check((await pickCell.count()) === 1, 'the comparison table offers the saved value of ' + pick);
    await pickCell.click();
    r = await act(S, derivedRe, () => dupBtn(S, 'applyDupSelections').click(), 300);
    check(r.util.length === 0 && r.writes.length === 0, '3 NO-EDIT: choosing the saved value of ' + pick + ' and Apply writes nothing yet (' + fmtList(r.util) + ')');
    const action = await S.page.evaluate(() => Object.values(window._pdfDupMap || {}).map((d) => d.action).join());
    check(action === 'field-select', 'the duplicate action is field-select (' + action + ')');
    const sq = S.page.locator('button[onclick*="saveQueuedBills"]:visible').first();
    check((await sq.count()) === 1, 'the queue shows a visible Save button (saveQueuedBills)');
    if (await sq.count()) {
      r = await act(S, derivedRe, async () => { await sq.click(); await sleep(1500); }, 1200);
      const added2 = C.addedBills(r, MID).length;
      console.log('  INFO saveQueuedBills after a field choice: changed ' + fmtList(r.util) + '; others ' + r.others.map((d) => d.key).join());
      // saveQueuedBills hands a field-select choice to _applyDupUpdate (the review-bar save call): the January row keeps its id and the kept value.
      const janAfter = r.ka[S4.bldg].meters[MID].bills[JAN];
      check(added2 === 0 && !!janAfter && Number(janAfter.kwh) === 900, '4 saveQueuedBills after a field choice : the January row keeps its id and the saved kWh 900, no extra bill (new bills ' + added2 + ', January row ' + (janAfter ? 'kept, kWh ' + janAfter.kwh : 'gone') + ')');
    }
    await fresh(S);
    await C.upload(S, [fDup, fQ2], 'batch');
    await openDup(S);
    r = await act(S, derivedRe, () => dupBtn(S, 'overwriteDupBill').click(), 1200);
    check(r.util.length > 0 && r.util.every((p) => p.startsWith(S4.bldg + '.meters.' + MID + '.bills.' + JAN + '.')), '4 modal Overwrite: changes only the January bill (' + fmtList(r.util) + ')');

    // ================ multi-building file: confirmMultiBuildingSave
    console.log('[S4a] multi-building review panel');
    await fresh(S);
    await C.upload(S, fM, 'single');
    const mbOpen = await S.page.evaluate(() => !!document.getElementById('mbSaveAllBtn') && document.getElementById('mbSaveAllBtn').offsetParent !== null);
    check(mbOpen, 'a file with two accounts opens the multi-building review panel');
    if (mbOpen) {
      const mbTxt = await S.page.evaluate(() => (document.getElementById('mbSaveAllBtn').innerText || '').trim());
      r = await act(S, derivedRe, () => S.page.locator('#mbSaveAllBtn').click(), 1500);
      const a1 = C.addedBills(r, MID);
      const otherAdded = r.util.filter((p) => p.startsWith(S4.otherBldg + '.meters.' + S4.otherElec + '.bills.') && p.split('.bills.')[1].indexOf('.') < 0);
      console.log('  INFO others ' + r.others.map((d) => d.key + ':' + d.paths.join('|')).join(' ; ') + ' summary ' + (await S.page.evaluate(() => (document.getElementById('saveSummaryModal') || { innerText: '' }).innerText.replace(/\s+/g, ' ').slice(0, 400))));
      check(a1.length === 1 && otherAdded.length === 1, '4 confirmMultiBuildingSave ("' + mbTxt + '"): one bill lands on each of the 2 meters (' + a1.length + ' + ' + otherAdded.length + '), changed: ' + fmtList(r.util));
      check(r.writes.filter((w) => /^(.*::)?en_utility_/.test(w.k)).length <= 2, 'the save writes the customer data at most twice (' + r.writes.length + ' data writes: ' + fmtList(r.writes.map((w) => w.k.replace(/^.*::/, ''))) + ')');
      const newA = a1.length ? rowOf(r, a1[0]) : null;
      check(!!newA && Math.abs(Number(newA.totalCost) - 210) < 0.005 && newA.account !== '2000000002', '2 NUMBERS: the first meter row has the page-1 total 210.00 (' + (newA && newA.totalCost) + ')');
      const newO = otherAdded.length ? r.ka[S4.otherBldg].meters[S4.otherElec].bills[otherAdded[0].split('.bills.')[1]] : null;
      check(!!newO && Math.abs(Number(newO.totalCost) - 230) < 0.005, '2 NUMBERS: the second meter row has the page-2 total 230.00 (' + (newO && newO.totalCost) + ')');
      await closeSummary(S);
    }

    // ================ OCR queue: two good files and one that is not a PDF
    console.log('[S4a] queue');
    await fresh(S);
    r = await act(S, derivedRe, () => C.upload(S, [fQ1, fQ2, fBad], 'batch'), 300);
    check(r.util.length === 0 && r.writes.length === 0, '3 NO-EDIT: choosing 3 files writes no stored data (' + fmtList(r.util) + ')');
    const q = await S.page.evaluate(() => window._pdfQueue.results.map((x) => ({ n: x.fileName, err: !!x.error, bills: (x.bills || []).length })));
    check(q.length === 3 && q.filter((x) => !x.err && x.bills >= 1).length === 2 && q.filter((x) => x.err).length === 1, 'queue: 2 files read, 1 error row (' + JSON.stringify(q) + ')');
    const errIdx = q.findIndex((x) => x.err);
    r = await act(S, derivedRe, async () => { await S.page.evaluate(() => selectQueueFile(0)); }, 300);
    check(r.util.length === 0 && r.writes.length === 0, 'queue: selecting a file row writes nothing');
    r = await act(S, derivedRe, async () => { await S.page.evaluate((i) => retryQueueFile(i), errIdx); }, 1500);
    check(r.util.length === 0 && r.writes.length === 0, 'queue: Retry on the bad file writes nothing (' + fmtList(r.util) + ')');
    const qa = await S.page.evaluate(() => window._pdfQueue.results.map((x) => !!x.error));
    check(qa[errIdx] === true && qa.filter(Boolean).length === 1, 'queue: the bad file is still an error after Retry, the others are unchanged');
    const sq2 = S.page.locator('button[onclick*="saveQueuedBills"]:visible').first();
    check((await sq2.count()) === 1, 'queue: a visible Save button (saveQueuedBills)');
    if (await sq2.count()) {
      r = await act(S, derivedRe, async () => { await sq2.click(); await sleep(1500); }, 1200);
      const qAdded = C.addedBills(r, MID).length + r.util.filter((p) => p.startsWith(S4.otherBldg + '.meters.' + S4.otherElec + '.bills.') && p.split('.bills.')[1].indexOf('.') < 0).length;
      check(qAdded === 2, '4 saveQueuedBills: one bill lands on each of the 2 matched meters (' + qAdded + '), changed: ' + fmtList(r.util));
    }
  } finally {
    if (S) await S.close();
    srv.close();
    try { TMP.rmTmp(dir); } catch (e) {}
  }
  console.log('\n[S4a] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})().catch((e) => { console.error('S4a crashed:', e); process.exit(2); });
