// tools/test-section-pdf-bills-b.js: SECTION TEST S4, part b: the Saved Bills window (PDF Bills view), delete, Delete All, Assign
// (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S4). Part a: upload, review bar, duplicate modal, queue.
// Part c: Manual Assign, the PDF dock, the project-tab Saved Bills panel. Part d: Attach PDFs, corrections review. Real-data pass: test-section-pdf-bills-real.js. Shared code: tools/section-s4-pdf-bills-core.js.
// Real UI in headless Chromium, synthetic data. The Saved Bills records are made by the REAL extraction of one synthetic file (so they have
// the shape the app writes), then restored as stored data.
// Actions: openSavedBillsModal, viewSavedBill, deleteSavedBill (confirm No and Yes), deleteAllSavedBills, openAssignModal + confirmAssignBill
//   (existing meter, same period, create a new meter, missing choice).
// Checks (map 12.1): 1 LOAD, 2 NUMBERS (a row an assign writes equals billRowFromExtracted, the ONE row builder, for the same record; the Bills
//   table shows the owners calcDays U8, billMonth U1, getStoredRate R2), 3 NO-EDIT (opening, viewing, cancelling write nothing), 4 ONE EDIT
//   (exactly the bill, the meter, the record), 5 RELOAD, 7 UNDO SCOPE (a deleted record removes its own PDF file key and no other key).
//   6 OUTPUTS: this section has no download.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-pdf-bills-b.js
'use strict';
const path = require('path');
const C = require('./section-s4-pdf-bills-core.js');
const { lib, seed, sleep, act, fmtList, makeChecker, S4, POOL } = C;

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = makeChecker();
const PID = seed.IDS.A;
const MID = S4.elec;
const JAN = 'rS42026-01';
const TMP = require('./tmp-root.js');
const modalBtn = (S, id, fn) => S.page.locator('#' + id + ' button[onclick="' + fn + '"]').first();
const openSaved = async (S) => { await S.page.locator('button[onclick="openSavedBillsModal()"]:visible').first().click(); await S.page.waitForSelector('#savedBillsModal.open'); await sleep(250); };
const closeSaved = async (S) => { await S.page.evaluate(() => closeSavedBillsModal()); await sleep(150); };
const cardBtn = (S, id, fn) => S.page.locator('#savedBillsList [data-bill-id="' + id + '"] button[onclick*="' + fn + '"]').first();
// The Assign dialog, driven like a user: pick project, building and meter in the three selects, then press Assign.
async function assignVia(S, id, meter) {
  await cardBtn(S, id, 'openAssignModal').click();
  await S.page.waitForSelector('#assignBillModal.open');
  await S.page.selectOption('#abm-proj', String(PID));
  await S.page.selectOption('#abm-bldg', S4.bldg);
  if (meter) await S.page.selectOption('#abm-meter', meter);
  await sleep(150);
}
const pressAssign = async (S) => { await modalBtn(S, 'assignBillModal', 'confirmAssignBill()').click(); await sleep(500); };
const rowOf = (r, bid, mid, rid) => r.ka[bid].meters[mid].bills[rid];

(async () => {
  const srv = await lib.startServer(REPO);
  const dir = TMP.mkTmpDir('s4b-files-');
  let S;
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    S = await lib.openApp('s4b-synth', REPO, srv.base);
    await C.noOcr(S);
    const recs = await C.poolRecords(S, dir);
    check(recs.length === 5 && recs.slice(0, 3).every((x) => x.AccountNumber === C.POOL_ACCT) && recs.slice(3).every((x) => x.AccountNumber === C.SYN_ACCT), 'setup: the real extraction of the pool file gives 5 bills (3 of account ' + C.POOL_ACCT + ', 2 of ' + C.SYN_ACCT + ')');
    const fM = path.join(dir, 'synth-manual.pdf');
    C.fs.writeFileSync(fM, C.makePdf([C.billPage(C.SYN_ACCT, '01/01/2026', '01/31/2026', '260.00')]));

    await C.freshPool(S, recs);
    const derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    check(S.loadErrors.length === 0, '1 LOAD: no console or page error while the page loads (' + fmtList(S.loadErrors) + ')');
    const ids0 = await C.savedIds(S);
    check(ids0.length === 5, 'setup: 5 Saved Bills records are stored (' + ids0.length + ')');

    // ================ openSavedBillsModal, viewSavedBill (no write)
    console.log('[S4b] Saved Bills window');
    let r = await act(S, derivedRe, () => openSaved(S), 300);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '3 NO-EDIT: opening the Saved Bills window writes nothing (' + fmtList(r.others.map((d) => d.key)) + ', writes ' + r.writes.length + ')');
    const view = await S.page.evaluate(() => {
      const t = (document.getElementById('savedBillsList') || { innerText: '' }).innerText.replace(/\s+/g, ' ');
      const bills = (DB.get('en_pdf_bills', []) || []).filter((b) => !b.projId);
      const badge = document.getElementById('pdfBillCount');
      return { t, n: bills.length, badge: badge ? badge.textContent : '', cards: document.querySelectorAll('#savedBillsList [data-bill-id]').length, totals: bills.map((b) => '$' + parseFloat(b.TotalCurrentCharges).toLocaleString('en-US', { minimumFractionDigits: 2 })) };
    });
    check(view.cards === view.n && view.badge === String(view.n), '2 NUMBERS: the window lists one card per stored unassigned record and the badge shows the count (' + view.cards + ' cards, badge ' + view.badge + ', stored ' + view.n + ')');
    check(view.totals.every((s) => view.t.includes(s)), '2 NUMBERS: every record total is shown with the stored value (' + view.totals.join(', ') + ')');
    check(/#9000000009/.test(view.t) && /3 periods/.test(view.t) && /2 periods/.test(view.t), 'the window groups the records by account (3 periods and 2 periods)');
    r = await act(S, derivedRe, async () => { await cardBtn(S, POOL.B, 'viewSavedBill').click(); }, 400);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '3 NO-EDIT: Data on a record writes nothing (' + fmtList(r.others.map((d) => d.key)) + ')');
    const shown = await S.page.evaluate(() => ({ open: document.getElementById('savedBillsModal').classList.contains('open'), vals: (document.getElementById('pdfFields') || document.body).innerText.replace(/\s+/g, ' ').includes('9000000009') }));
    check(!shown.open && shown.vals, 'Data closes the window and loads the record into the extracted values (' + JSON.stringify(shown) + ')');

    // The window with a record that is already assigned (projId set): the window hides it and does not touch the store
    const asg = Object.assign({}, JSON.parse(JSON.stringify(recs[3])), { id: POOL.ASSIGNED, projId: PID, projName: 'Assigned' });
    await C.freshPool(S, recs, [asg]);
    r = await act(S, derivedRe, () => openSaved(S), 300);
    check(r.writes.length === 0 && (await C.savedIds(S)).includes(POOL.ASSIGNED), '3 NO-EDIT: renderSavedBills is display only: opening the window with an assigned record writes nothing and keeps that record (writes ' + r.writes.length + ', record ' + ((await C.savedIds(S)).includes(POOL.ASSIGNED) ? 'kept' : 'removed') + ')');
    await closeSaved(S);

    // ================ deleteSavedBill: cancel, own file, shared file
    console.log('[S4b] delete');
    await C.freshPool(S, recs);
    await openSaved(S);
    let k0 = await C.fileKeys(S);
    r = await act(S, derivedRe, async () => { await cardBtn(S, POOL.A, 'deleteSavedBill').click(); await C.confirmNo(S); }, 500);
    check(r.others.length === 0 && r.writes.length === 0 && (await C.fileKeys(S)).join() === k0.join(), '3 NO-EDIT: Delete then No keeps the record and every file (' + fmtList(r.others.map((d) => d.key)) + ')');
    check(k0.includes('en_pdf_file_' + POOL.A) && k0.includes(C.POOL_SHARED), 'setup: the own file of record A and the shared file are stored');
    const idsB = await C.savedIds(S);
    r = await act(S, derivedRe, async () => { await cardBtn(S, POOL.A, 'deleteSavedBill').click(); await C.confirmYes(S); await sleep(700); }, 600);
    const idsA = await C.savedIds(S);
    const k1 = await C.fileKeys(S);
    check(r.util.length === 0 && C.gone(idsB, idsA).join() === POOL.A && C.added(idsB, idsA).length === 0, '4 deleteSavedBill: exactly record A leaves Saved Bills, no meter data changes (gone ' + C.gone(idsB, idsA).join() + ', meter paths ' + r.util.length + ')');
    check(C.gone(k0, k1).join() === 'en_pdf_file_' + POOL.A && C.added(k0, k1).length === 0, '7 UNDO SCOPE: the record own PDF file key is removed and no other file key (removed ' + C.gone(k0, k1).join() + ')');
    const keysOtherThanBills = r.others.map((d) => d.key.replace(/^[0-9a-f-]{36}::/, '')).filter((k) => k !== 'en_pdf_bills');
    check(keysOtherThanBills.length === 0, 'deleteSavedBill changes no stored key but en_pdf_bills (' + keysOtherThanBills.join() + ')');
    r = await act(S, derivedRe, async () => { await cardBtn(S, POOL.B, 'deleteSavedBill').click(); await C.confirmYes(S); await sleep(700); }, 600);
    const idsC = await C.savedIds(S);
    const k2 = await C.fileKeys(S);
    check(C.gone(idsA, idsC).join() === POOL.B, '4 deleteSavedBill (record on the shared file): exactly record B is removed (' + C.gone(idsA, idsC).join() + ')');
    check(k2.includes(C.POOL_SHARED) && C.gone(k1, k2).length === 0, '7 UNDO SCOPE: the shared file stays, other records still use it (removed ' + C.gone(k1, k2).join() + ')');
    await S.reload();
    await C.enter(S);
    check((await C.savedIds(S)).join() === idsC.join(), '5 RELOAD: the deletions are still there (' + (await C.savedIds(S)).length + ' records)');

    // ================ deleteAllSavedBills (the window button)
    console.log('[S4b] delete all');
    await C.freshPool(S, recs);
    await openSaved(S);
    k0 = await C.fileKeys(S);
    const delAll = S.page.locator('#savedBillsModal button[onclick="deleteAllSavedBills()"]').first();
    r = await act(S, derivedRe, async () => { await delAll.click(); await C.confirmNo(S); }, 400);
    check(r.others.length === 0 && r.writes.length === 0, '3 NO-EDIT: Delete All then No changes nothing');
    r = await act(S, derivedRe, async () => { await delAll.click(); await C.confirmYes(S); await sleep(800); }, 600);
    const k3 = await C.fileKeys(S);
    check((await C.savedIds(S)).length === 0 && r.util.length === 0, '4 deleteAllSavedBills: every unassigned record is removed, no meter data changes (' + (await C.savedIds(S)).length + ' left, meter paths ' + r.util.length + ')');
    check(C.gone(k0, k3).join() === 'en_pdf_file_' + POOL.A && C.added(k0, k3).length === 0, '7 UNDO SCOPE: Delete All removes the own file keys of the records and no other file key (removed ' + C.gone(k0, k3).join() + ')');

    // ================ Assign: existing meter, new period (record D, 1000000001 Mar)
    console.log('[S4b] assign');
    await C.freshPool(S, recs);
    await openSaved(S);
    r = await act(S, derivedRe, () => assignVia(S, POOL.D, S4.elec), 300);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '3 NO-EDIT: opening Assign and choosing project, building and meter writes nothing (' + fmtList(r.others.map((d) => d.key)) + ')');
    const expD = await C.expectedFromRecord(S, recs[3], MID, S4.bldg);
    const idsPre = await C.savedIds(S);
    r = await act(S, derivedRe, () => pressAssign(S), 500);
    const newD = C.addedBills(r, MID);
    check(newD.length === 1 && r.util.every((p) => p.startsWith(S4.bldg + '.meters.' + MID + '.bills.' + newD[0])), '4 confirmAssignBill: exactly one bill is added on the chosen meter and nothing else in the customer data changes (' + fmtList(r.util) + ')');
    const rowD = newD.length ? rowOf(r, S4.bldg, MID, newD[0]) : null;
    check(!!rowD && rowD.start === expD.start && rowD.end === expD.end && Number(rowD.kwh) === Number(expD.kwh) && Math.abs(Number(rowD.totalCost) - Number(expD.totalCost)) < 0.005, '2 NUMBERS: the new row equals the row builder (' + (rowD && rowD.start + ' ' + rowD.kwh + ' ' + rowD.totalCost) + ' / ' + expD.start + ' ' + expD.kwh + ' ' + expD.totalCost + ')');
    check(rowD && rowD.pdfBillId === POOL.D && rowD.pdfKey === C.POOL_SHARED, 'the new row links the saved record and its PDF key (' + (rowD && rowD.pdfBillId + ', ' + rowD.pdfKey) + ')');
    const idsPost = await C.savedIds(S);
    check(C.gone(idsPre, idsPost).join() === POOL.D && idsPost.length === 4, 'Saved Bills: the assigned record leaves the list and no other record changes (gone ' + C.gone(idsPre, idsPost).join() + ')');
    check(r.others.every((d) => /en_pdf_bills$/.test(d.key)), 'no other stored key changes (' + r.others.map((d) => d.key.replace(/^.*::/, '')).join() + ')');
    check((await C.fileKeys(S)).includes(C.POOL_SHARED), '7 UNDO SCOPE: assigning keeps the PDF file (the shared key is still stored)');
    await C.gotoMeter(S, PID, S4.bldg, MID);
    const bad = C.factMismatches(await C.facts(S, MID, newD[0]));
    check(bad.length === 0, '2 NUMBERS: the Bills table of the new row equals its owners calcDays U8, billMonth U1, getStoredRate R2 (' + fmtList(bad) + ')');
    await S.reload();
    await C.enter(S);
    const dump5 = await S.dump();
    const m5 = C.pick(dump5, C.UTIL).buildings.find((b) => b.id === S4.bldg).meters.find((m) => m.id === MID);
    check(m5.bills.some((b) => b.id === newD[0]) && !(await C.savedIds(S)).includes(POOL.D), '5 RELOAD: the assigned bill is on the meter and not in Saved Bills');

    // Assign: a period the meter already has (record E, 1000000001 Jan): the row is merged, no second January row
    await C.freshPool(S, recs);
    await openSaved(S);
    await assignVia(S, POOL.E, S4.elec);
    const expE = await C.expectedFromRecord(S, recs[4], MID, S4.bldg);
    r = await act(S, derivedRe, () => pressAssign(S), 500);
    check(C.addedBills(r, MID).length === 0 && r.util.length > 0 && r.util.every((p) => p.startsWith(S4.bldg + '.meters.' + MID + '.bills.' + JAN + '.')), '4 confirmAssignBill on a period the meter has: changes only the January bill and adds no bill (' + fmtList(r.util) + ')');
    const janE = rowOf(r, S4.bldg, MID, JAN);
    console.log('  INFO January after assign: kWh ' + janE.kwh + ' total ' + janE.totalCost + ' (was 900 / 190; the record says ' + expE.kwh + ' / ' + expE.totalCost + ')');
    check(Number(janE.kwh) === Number(expE.kwh) && Math.abs(Number(janE.totalCost) - Number(expE.totalCost)) < 0.005, '2 NUMBERS: the merged January row shows the record values (kWh ' + janE.kwh + ' / ' + expE.kwh + ', total ' + janE.totalCost + ' / ' + expE.totalCost + ')');

    // Assign: create a new meter (record A, account 9000000009)
    await C.freshPool(S, recs);
    await openSaved(S);
    await assignVia(S, POOL.A, '__CREATE_NEW__');
    const acctBox = await S.page.locator('#abm-new-acct').inputValue();
    check(acctBox === C.POOL_ACCT, 'Create new meter: the account box is filled from the record (' + acctBox + ')');
    r = await act(S, derivedRe, () => pressAssign(S), 700);
    const newMeters = Object.keys(r.ka[S4.bldg].meters).filter((m) => !r.kb[S4.bldg].meters[m]);
    check(newMeters.length === 1 && r.util.every((p) => p.startsWith(S4.bldg + '.meters.' + newMeters[0])), '4 confirmAssignBill (create): exactly one new meter is added and no existing meter changes (new ' + newMeters.length + ', changed ' + fmtList(r.util) + ')');
    if (newMeters.length) {
      const nm = r.ka[S4.bldg].meters[newMeters[0]];
      check(String(nm.account) === C.POOL_ACCT && Object.keys(nm.bills).length === 1, 'the new meter has account ' + C.POOL_ACCT + ' and the one bill (' + nm.account + ', ' + Object.keys(nm.bills).length + ' bills)');
    }

    // Assign with a missing choice
    await C.freshPool(S, recs);
    await openSaved(S);
    await cardBtn(S, POOL.D, 'openAssignModal').click();
    await S.page.waitForSelector('#assignBillModal.open');
    r = await act(S, derivedRe, () => pressAssign(S), 300);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0 && (await C.savedIds(S)).length === 5, '3 NO-EDIT: Assign with no meter chosen writes nothing and keeps the record');

    check(S.errors.concat(S.pageErrors).length === 0, 'no console or page error in the whole run (' + fmtList(S.errors.concat(S.pageErrors)) + ')');
  } finally {
    if (S) await S.close();
    srv.close();
    try { TMP.rmTmp(dir); } catch (e) {}
  }
  console.log('\n[S4b] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})().catch((e) => { console.error('S4b crashed:', e); process.exit(2); });
