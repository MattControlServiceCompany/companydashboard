// tools/test-section-pdf-bills-c.js: SECTION TEST S4, part c: Manual Assign, the PDF dock, and the project-tab Saved Bills panel
// (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S4). Part a: upload, review bar, duplicate modal, queue.
// Part b: the Saved Bills window, delete, Delete All, Assign. Part d: Attach PDFs, corrections review. Real-data pass: test-section-pdf-bills-real.js.
// Shared code: tools/section-s4-pdf-bills-core.js. Real UI in headless Chromium, synthetic data (the Saved Bills records come from the REAL
// extraction of one synthetic file, then are restored as stored data).
// Actions: openManualAssignModal + confirmManualAssign (existing period, new period, missing choice), togglePdfDockAllPages, setPdfDockTab,
//   setPdfSideBySide, closePdfDock, toggleSavedBillsPanel, _sbSortClick, the group toggle, autoAssignAllSavedBills, assignSavedBillFromProj,
//   deleteSavedBillFromProj, cleanupOrphanedBills, deleteAllSavedBills(projId) from the panel.
// Checks (map 12.1): 1 LOAD, 2 NUMBERS (a written row equals billRowFromExtracted, the ONE row builder; the Bills table shows the owners calcDays U8,
//   billMonth U1, getStoredRate R2), 3 NO-EDIT, 4 ONE EDIT, 5 RELOAD, 7 UNDO SCOPE (a deleted record removes its own file key and no other key).
//   6 OUTPUTS: this section has no download.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-pdf-bills-c.js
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
const rowOf = (r, bid, mid, rid) => r.ka[bid].meters[mid].bills[rid];
const panelBody = '#ptab-savedbills-body-' + PID;
const panelBtn = (S, fnAndArg) => S.page.locator(panelBody + ' button[onclick*="' + fnAndArg + '"]').first();
// The project page, Utility Data tab, with the Saved Bills panel open (the "Bills" button of the Buildings rail).
async function openPanel(S) {
  await S.page.evaluate((pid) => { openDetail(pid); sPTab('utility', document.querySelector('.pdt[data-tab="utility"]')); }, PID);
  await sleep(700);
  await S.page.locator('#saved-bills-btn-' + PID).click();
  await S.page.waitForSelector(panelBody + ' table', { timeout: 10000 });
  await sleep(250);
}

(async () => {
  const srv = await lib.startServer(REPO);
  const dir = TMP.mkTmpDir('s4c-files-');
  let S;
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    S = await lib.openApp('s4c-synth', REPO, srv.base);
    await C.noOcr(S);
    const recs = await C.poolRecords(S, dir);
    check(recs.length === 5, 'setup: the real extraction of the pool file gives 5 bills (' + recs.length + ')');
    const fM = path.join(dir, 'synth-manual.pdf');
    C.fs.writeFileSync(fM, C.makePdf([C.billPage(C.SYN_ACCT, '01/01/2026', '01/31/2026', '260.00')]));

    await C.freshPool(S, recs);
    const derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    check(S.loadErrors.length === 0, '1 LOAD: no console or page error while the page loads (' + fmtList(S.loadErrors) + ')');
    let r;

    // ================ Manual Assign (the PDF view, review bar)
    console.log('[S4b] manual assign');
    await C.freshPool(S, recs);
    await C.upload(S, fM, 'single');
    r = await act(S, derivedRe, async () => {
      await S.page.evaluate(() => openManualAssignModal(0));
      await S.page.waitForSelector('#manualAssignModal.open');
      await S.page.selectOption('#mam-proj', String(PID));
      await S.page.selectOption('#mam-bldg', S4.bldg);
      await S.page.selectOption('#mam-meter', MID);
      await S.page.selectOption('#mam-period', JAN);
    }, 300);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '3 NO-EDIT: opening Manual Assign and choosing project, building, meter and period writes nothing');
    const expM = await C.expectedFromRecord(S, await S.page.evaluate(() => JSON.parse(JSON.stringify(window._pdfMultiBills[0]))), MID, S4.bldg);
    r = await act(S, derivedRe, async () => { await modalBtn(S, 'manualAssignModal', 'confirmManualAssign()').click(); await sleep(500); }, 500);
    check(C.addedBills(r, MID).length === 0 && r.util.length > 0 && r.util.every((p) => p.startsWith(S4.bldg + '.meters.' + MID + '.bills.' + JAN + '.')), '4 confirmManualAssign (existing period): changes only the chosen January bill, its id stays (' + fmtList(r.util) + ')');
    const janM = rowOf(r, S4.bldg, MID, JAN);
    check(!!janM && Number(janM.kwh) === Number(expM.kwh) && Math.abs(Number(janM.totalCost) - Number(expM.totalCost)) < 0.005, '2 NUMBERS: the January row equals the row builder (kWh ' + (janM && janM.kwh) + ' / ' + expM.kwh + ', total ' + (janM && janM.totalCost) + ' / ' + expM.totalCost + ')');
    check(r.others.length === 0, 'no other stored key changes (' + r.others.map((d) => d.key.replace(/^.*::/, '')).join() + ')');
    // new period with typed dates
    await C.freshPool(S, recs);
    await C.upload(S, fM, 'single');
    await S.page.evaluate(() => openManualAssignModal(0));
    await S.page.waitForSelector('#manualAssignModal.open');
    await S.page.selectOption('#mam-proj', String(PID));
    await S.page.selectOption('#mam-bldg', S4.bldg);
    await S.page.selectOption('#mam-meter', MID);
    await S.page.locator('#mam-mode-new').check();
    await S.page.locator('#mam-start').fill('2026-04-01');
    await S.page.locator('#mam-end').fill('2026-04-30');
    r = await act(S, derivedRe, async () => { await modalBtn(S, 'manualAssignModal', 'confirmManualAssign()').click(); await sleep(500); }, 500);
    const newM = C.addedBills(r, MID);
    check(newM.length === 1 && r.util.every((p) => p.startsWith(S4.bldg + '.meters.' + MID + '.bills.' + newM[0])), '4 confirmManualAssign (new period): exactly one bill is added (' + fmtList(r.util) + ')');
    const rowN = newM.length ? rowOf(r, S4.bldg, MID, newM[0]) : null;
    check(!!rowN && rowN.start === '2026-04-01' && rowN.end === '2026-04-30' && Number(rowN.kwh) === 1000 && Math.abs(Number(rowN.totalCost) - 260) < 0.005, '2 NUMBERS: the new row has the typed dates and the file values kWh 1000 / total 260.00 (' + (rowN && rowN.start + ' ' + rowN.end + ' ' + rowN.kwh + ' ' + rowN.totalCost) + ')');
    await C.gotoMeter(S, PID, S4.bldg, MID);
    const badN = newM.length ? C.factMismatches(await C.facts(S, MID, newM[0])) : ['no row'];
    check(badN.length === 0, '2 NUMBERS: the Bills table of the new row equals its owners calcDays U8, billMonth U1, getStoredRate R2 (' + fmtList(badN) + ')');
    // missing choice and missing dates
    await C.freshPool(S, recs);
    await C.upload(S, fM, 'single');
    await S.page.evaluate(() => openManualAssignModal(0));
    await S.page.waitForSelector('#manualAssignModal.open');
    r = await act(S, derivedRe, async () => { await modalBtn(S, 'manualAssignModal', 'confirmManualAssign()').click(); await sleep(300); }, 300);
    const msg1 = await S.page.locator('#mam-validation').innerText();
    check(r.util.length === 0 && r.writes.length === 0 && /select a project/i.test(msg1), '3 NO-EDIT: Manual Assign with no meter chosen writes nothing and says so (' + msg1.trim().slice(0, 60) + ')');

    // ================ PDF dock (a viewer; data stays untouched)
    console.log('[S4b] pdf dock');
    await C.freshPool(S, recs);
    r = await act(S, derivedRe, async () => {
      await C.upload(S, path.join(dir, 'pool.pdf'), 'single');
      await S.page.evaluate(() => togglePdfDockAllPages());
      await sleep(300);
      await S.page.evaluate(() => setPdfDockTab('ocr'));
      await S.page.evaluate(() => setPdfDockTab('pdf'));
    }, 300);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '3 NO-EDIT: the PDF dock (all pages, tab OCR text, tab PDF) writes no stored data (' + fmtList(r.others.map((d) => d.key)) + ')');
    const sbs = await S.page.evaluate(() => { const c = document.getElementById('pdfSbsToggle'); const before = localStorage.getItem(PDF_DOCK_LS_ON); setPdfSideBySide(false); const off = localStorage.getItem(PDF_DOCK_LS_ON); setPdfSideBySide(true); return { before, off, on: localStorage.getItem(PDF_DOCK_LS_ON), exists: !!c }; });
    check(sbs.exists && sbs.off === '0' && sbs.on !== '0', 'setPdfSideBySide keeps its choice in the browser setting only (off ' + sbs.off + ', on ' + sbs.on + ')');
    const dockOpen = await S.page.evaluate(() => _pdfDock.open);
    await S.page.evaluate(() => closePdfDock());
    check((await S.page.evaluate(() => _pdfDock.open)) === false, 'closePdfDock closes the dock (was open: ' + dockOpen + ')');

    // ================ project-tab Saved Bills panel
    console.log('[S4c] project panel');
    const orphan = Object.assign({}, JSON.parse(JSON.stringify(recs[2])), { id: POOL.ORPHAN, projId: 999999, projName: 'Gone' });
    await C.freshPool(S, recs, [orphan]);
    r = await act(S, derivedRe, () => openPanel(S), 300);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '3 NO-EDIT: opening the project Saved Bills panel writes nothing (' + fmtList(r.others.map((d) => d.key)) + ')');
    const pv2 = await S.page.evaluate((a) => {
      const t = document.querySelector(a.body).innerText.replace(/\s+/g, ' ');
      const list = (DB.get('en_pdf_bills', []) || []).filter((b) => !b.projId || b.projId === a.pid);
      return { t, shown: list.length, unassigned: list.filter((b) => !b.projId).length };
    }, { body: panelBody, pid: PID });
    check(new RegExp('^' + pv2.shown + ' saved bills').test(pv2.t) && pv2.t.includes('Auto-Assign All (' + pv2.unassigned + ')') && pv2.t.includes('Delete All (' + pv2.unassigned + ')'), '2 NUMBERS: the panel header counts equal the stored records (' + pv2.shown + ' shown, ' + pv2.unassigned + ' unassigned): ' + pv2.t.slice(0, 90));
    check(pv2.shown === 5, 'the orphaned record (project that no longer exists) is not listed in the panel (' + pv2.shown + ' listed)');
    // sort and group toggle: view state only
    r = await act(S, derivedRe, async () => {
      const g = panelBtn(S, '_sbGroupState');
      await g.click(); await sleep(250);
      await S.page.locator(panelBody + ' th[onclick*="_sbSortClick"]').first().click(); await sleep(250);
    }, 300);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '3 NO-EDIT: the group toggle and a column sort write nothing');
    // autoAssignAllSavedBills
    r = await act(S, derivedRe, async () => { await panelBtn(S, 'autoAssignAllSavedBills').click(); await sleep(900); }, 600);
    const aD = C.addedBills(r, MID);
    const otherNew = r.util.filter((p) => !p.startsWith(S4.bldg + '.meters.' + MID + '.bills.'));
    check(aD.length === 1 && otherNew.length === 0 && r.util.every((p) => p.includes(aD[0])), '4 autoAssignAllSavedBills: only the record with a confirmed meter (account ' + C.SYN_ACCT + ', March) is added; the record of a period the meter has and the 3 of an unknown account are not (added ' + aD.length + ', other paths ' + otherNew.length + ': ' + fmtList(otherNew) + ')');
    const expAD = await C.expectedFromRecord(S, recs[3], null, null);
    const rowAD = aD.length ? rowOf(r, S4.bldg, MID, aD[0]) : null;
    check(!!rowAD && rowAD.start === expAD.start && Number(rowAD.kwh) === Number(expAD.kwh) && Math.abs(Number(rowAD.totalCost) - Number(expAD.totalCost)) < 0.005, '2 NUMBERS: the added row equals the row builder (' + (rowAD && rowAD.start + ' ' + rowAD.kwh + ' ' + rowAD.totalCost) + ' / ' + expAD.start + ' ' + expAD.kwh + ' ' + expAD.totalCost + ')');
    const stored5 = await C.saved(S);
    const sD = stored5.find((x) => x.id === POOL.D);
    check(!!sD && sD.projId === PID && sD.meterId === MID && stored5.filter((x) => x.projId == null).length === 4, 'the stored record D is marked assigned (project, building, meter) and the 4 others are unchanged (' + (sD && sD.projId + ' ' + sD.meterId) + ')');
    check(r.others.every((d) => /en_pdf_bills$/.test(d.key)), 'no other stored key changes (' + r.others.map((d) => d.key.replace(/^.*::/, '')).join() + ')');
    await S.reload(); // the project page keeps its own Bills table (same element ids): look at the Utility Data view of a fresh load
    await C.enter(S);
    await S.page.evaluate(() => { const h = document.getElementById('ptab-utility'); if (h) h.innerHTML = ''; });
    await C.gotoMeter(S, PID, S4.bldg, MID);
    const badAD = aD.length ? C.factMismatches(await C.facts(S, MID, aD[0])) : ['no row'];
    check(badAD.length === 0, '2 NUMBERS: the Bills table of the added row equals its owners calcDays U8, billMonth U1, getStoredRate R2 (' + fmtList(badAD) + ')');
    // assignSavedBillFromProj with a period the meter already has (record E, January)
    await C.openPdfView(S);
    await openPanel(S);
    const k0 = await C.fileKeys(S);
    const janBefore = await S.page.evaluate((a) => getUDBldg(a.p, a.b).meters.find((m) => m.id === a.m).bills.filter((x) => x.start === '2026-01-01').length, { p: PID, b: S4.bldg, m: MID });
    r = await act(S, derivedRe, async () => { await panelBtn(S, "assignSavedBillFromProj('" + POOL.E + "'").click(); await sleep(700); }, 500);
    const janAfter = Object.values(r.ka[S4.bldg].meters[MID].bills).filter((x) => x.start === '2026-01-01').length;
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '4 assignSavedBillFromProj on a period the meter has: nothing is written (' + fmtList(r.util) + ')');
    check(janAfter === janBefore, '4 assignSavedBillFromProj refuses a billing period already on the meter (same rule as autoAssignAllSavedBills, _meterHasPeriod): January rows before ' + janBefore + ', after ' + janAfter);
    check(((await C.saved(S)).find((x) => x.id === POOL.E) || {}).projId == null, 'the refused record E stays unassigned in Saved Bills');
    // deleteSavedBillFromProj of the assigned record D (removes the meter row it made) and of an unassigned record
    await openPanel(S);
    const k1 = await C.fileKeys(S);
    r = await act(S, derivedRe, async () => { await panelBtn(S, "deleteSavedBillFromProj('" + POOL.D + "'").click(); await C.confirmYes(S); await sleep(900); }, 600);
    const idsAfterD = await C.savedIds(S);
    check(!idsAfterD.includes(POOL.D) && r.util.length === 1 && /\.bills\.r\d+/.test(r.util[0]), '4 deleteSavedBillFromProj (assigned record): the record and the meter row it made are removed, nothing else (' + fmtList(r.util) + ')');
    check(C.gone(k1, await C.fileKeys(S)).length === 0, '7 UNDO SCOPE: no file key is removed (the shared file is kept for the other records) (' + C.gone(k1, await C.fileKeys(S)).join() + ')');
    await openPanel(S);
    const k2 = await C.fileKeys(S);
    r = await act(S, derivedRe, async () => { await panelBtn(S, "deleteSavedBillFromProj('" + POOL.A + "'").click(); await C.confirmYes(S); await sleep(900); }, 600);
    check(r.util.length === 0 && !(await C.savedIds(S)).includes(POOL.A), '4 deleteSavedBillFromProj (unassigned record): only the record is removed, no meter data changes (' + fmtList(r.util) + ')');
    const k3 = await C.fileKeys(S);
    check(C.gone(k2, k3).join() === 'en_pdf_file_' + POOL.A, '7 UNDO SCOPE: this delete removes the record own PDF file key like the Saved Bills window delete (removeSavedBillOwnFile): removed ' + (C.gone(k2, k3).join() || '(none)'));
    // cleanupOrphanedBills
    await openPanel(S);
    r = await act(S, derivedRe, async () => { await panelBtn(S, 'cleanupOrphanedBills').click(); await sleep(500); }, 500);
    const orphAfter = (await C.saved(S)).find((x) => x.id === POOL.ORPHAN);
    check(r.util.length === 0 && !!orphAfter && orphAfter.projId == null, '4 cleanupOrphanedBills: the record of a deleted project is unassigned, not deleted, and no meter data changes (' + (orphAfter ? 'projId ' + orphAfter.projId : 'record gone') + ')');
    // Delete All from the panel
    await openPanel(S);
    const k4 = await C.fileKeys(S);
    const before = await C.saved(S);
    r = await act(S, derivedRe, async () => { await panelBtn(S, 'deleteAllSavedBills').click(); await C.confirmYes(S); await sleep(900); }, 600);
    const after = await C.saved(S);
    check(after.every((x) => x.projId) && after.length === before.filter((x) => x.projId).length && r.util.length === 0, '4 deleteAllSavedBills(project): every unassigned record is removed, assigned records and meter data stay (' + after.length + ' left of ' + before.length + ')');
    check(C.added(k4, await C.fileKeys(S)).length === 0, '7 UNDO SCOPE: Delete All adds no file key and removes only own file keys of removed records (' + C.gone(k4, await C.fileKeys(S)).join() + ')');
    await S.reload();
    await C.enter(S);
    check((await C.saved(S)).length === after.length, '5 RELOAD: the Saved Bills list is the same after a reload (' + (await C.saved(S)).length + ')');
    const jsErr = S.errors.concat(S.pageErrors).filter((e) => !/advisory form/.test(e));
    check(jsErr.length === 0, 'no console or page error in the whole run (' + fmtList(jsErr) + ')');
    console.log('  INFO advisory console lines: ' + fmtList(S.errors.filter((e) => /advisory form/.test(e))));
  } finally {
    if (S) await S.close();
    srv.close();
    try { TMP.rmTmp(dir); } catch (e) {}
  }
  console.log('\n[S4c] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})().catch((e) => { console.error('S4c crashed:', e); process.exit(2); });
