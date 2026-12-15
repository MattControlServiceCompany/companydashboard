// tools/test-ocr-redesign-2026-12-14.js: PDF / OCR page, one layout for every bill file (backlog ea4a2b7f).
// Real UI in headless Chromium, synthetic data (tools/section-seed.js + a meter that the synthetic PDF matches). The PDFs are text-layer
// PDFs chosen through the REAL file input, so the real extraction runs; the OCR engine is blocked (a text-layer PDF never needs it).
// Checks:
//   1. One bill: the status card has ONE sentence and ONE primary button (Save), the rail has one row and says "This file has one bill."
//   2. Page rules: no box inside the values area scrolls, no uppercase labels, no visible text under 13 px, no sideways scroll.
//   3. Save round trip: Enter saves (focus not in a field); the bill is in the stored meter data; the rail row says Saved; the card says Saved.
//   4. Several periods of one account: the rail lists every bill, one primary button (Save all N periods).
//   5. Bills of two accounts: the rail groups them by building, the review bar sits in the rail, one primary button.
//   6. Enter typed in a value does not save (the key is for the primary button only when no field has the focus).
//   7. No console or page error.
// Run: CH_TMP_ROOT=<scratch dir> node tools/test-ocr-redesign-2026-12-14.js
'use strict';
const path = require('path');
const C = require('./section-s4-pdf-bills-core.js');
const { lib, seed, sleep, fmtList, makeChecker, S4 } = C;

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = makeChecker();
const PID = seed.IDS.A;
const MID = S4.elec;
const TMP = require('./tmp-root.js');

const fileOne = [C.billPage(C.SYN_ACCT, '05/01/2026', '05/31/2026', '200.00')];
const fileThree = [C.billPage(C.SYN_ACCT, '06/01/2026', '06/30/2026', '200.00'), C.billPage(C.SYN_ACCT, '07/01/2026', '07/31/2026', '200.00'), C.billPage(C.SYN_ACCT, '08/01/2026', '08/31/2026', '200.00')];
const fileTwoBuildings = [C.billPage(C.SYN_ACCT, '06/01/2026', '06/30/2026', '210.00'), C.billPage('2000002', '06/01/2026', '06/30/2026', '230.00', '303 TEST ST')];

// What the page shows for the open file, read from the real DOM.
const read = (S) =>
  S.page.evaluate(() => {
    const vis = (e) => !!e && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0;
    const card = document.getElementById('pdfStatusCard');
    const rail = document.getElementById('pdfRail');
    const left = document.getElementById('pdfLeftCol');
    const small = [];
    const upper = [];
    const scrollers = [];
    left.querySelectorAll('*').forEach((e) => {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || !e.getClientRects().length) return;
      const ownText = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      const r = e.getBoundingClientRect();
      if (r.width <= 2 || r.height <= 2) return; // the screen-reader-only labels of the charges table
      if (ownText && parseFloat(cs.fontSize) < 13) small.push((e.className || e.tagName) + ' ' + cs.fontSize + ' "' + e.textContent.trim().slice(0, 24) + '"');
      if (cs.textTransform === 'uppercase') upper.push(e.className || e.tagName);
      if (/(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 1 && e.id !== 'pdfDockCol') scrollers.push((e.id || e.className) + ' ' + e.scrollHeight + '/' + e.clientHeight);
    });
    const rows = [...document.querySelectorAll('#pdfTopBldgs .pdf-rail-row')].map((r) => ({ word: (r.querySelector('.pdf-rail-st') || {}).textContent, cls: r.className, text: r.textContent }));
    return {
      cardVisible: vis(card),
      say: (document.querySelector('#pdfBillDest .pdf-card-say strong') || {}).textContent || '',
      primaries: [...document.querySelectorAll('#pdfPrimaryBtn, #mbSaveAllBtn')].filter((b) => b.offsetParent).map((b) => b.textContent.replace('Enter', '').trim()),
      railVisible: vis(rail),
      rows,
      groups: [...document.querySelectorAll('#pdfTopBldgs .pdf-rail-grp')].map((g) => g.textContent),
      sum: (document.getElementById('pdfRailSum') || {}).textContent || '',
      note: (document.getElementById('pdfRailNote') || {}).textContent || '',
      barInRail: !!document.querySelector('#pdfRail #pdfReviewBar'),
      barVisible: vis(document.getElementById('pdfReviewBar')),
      barText: (document.getElementById('pdfReviewBar') || {}).textContent || '',
      small, upper, scrollers,
      hscroll: left.scrollWidth > left.clientWidth + 1 || document.documentElement.scrollWidth > window.innerWidth + 1,
      headerButtons: [...document.querySelectorAll('#pdfTopBar .pdf-top-actions button')].filter(vis).map((b) => b.textContent.trim()),
    };
  });

(async () => {
  const srv = await lib.startServer(REPO);
  const dir = TMP.mkTmpDir('ocr-redesign-files-');
  let S;
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    S = await lib.openApp('ocr-redesign', REPO, srv.base);
    await C.noOcr(S);
    const f1 = path.join(dir, 'synth-one.pdf'), f3 = path.join(dir, 'synth-three.pdf'), f2 = path.join(dir, 'synth-two-buildings.pdf');
    C.fs.writeFileSync(f1, C.makePdf(fileOne));
    C.fs.writeFileSync(f3, C.makePdf(fileThree));
    C.fs.writeFileSync(f2, C.makePdf(fileTwoBuildings));
    await S.restore(C.buildBackup());
    await C.enter(S);
    await C.openPdfView(S);

    // ---- 1 and 2. one bill
    await S.page.setViewportSize({ width: 1920, height: 865 });
    await C.upload(S, f1, 'single');
    let v = await read(S);
    // The synthetic bill has a reader warning, so the card names it (state Check); a bill with no issue says "Ready to save" (state Ready).
    check(v.cardVisible && v.say.length > 5, '1 one bill: the status card has one sentence (' + v.say + ')');
    check(v.primaries.length === 1 && v.primaries[0] === 'Save', '1 one bill: ONE primary button, and it is Save (' + fmtList(v.primaries) + ')');
    check(v.railVisible && v.rows.length === 1 && /one bill/.test(v.note), '1 one bill: the rail has one row and says "This file has one bill." (' + v.rows.length + ', "' + v.note + '")');
    check(v.rows[0] && (v.rows[0].word === 'Ready') === /^Ready to save/.test(v.say), '1 one bill: the rail word and the card sentence agree (' + (v.rows[0] && v.rows[0].word) + ' / ' + v.say + ')');
    check(v.headerButtons.join() === 'Add files,More', '1 one bill: the file row has Add files and More (' + v.headerButtons.join() + ')');
    check(v.scrollers.length === 0, '2 no box inside the values area scrolls (' + fmtList(v.scrollers) + ')');
    check(v.upper.length === 0, '2 no uppercase labels (' + fmtList(v.upper.slice(0, 5)) + ')');
    check(v.small.length === 0, '2 no visible text under 13 px (' + fmtList(v.small.slice(0, 6)) + ')');
    check(!v.hscroll, '2 no sideways scroll');

    // ---- 6. Enter typed in a value does not save
    const billsBefore = await S.page.evaluate((a) => getUDBldg(a.pid, a.bldg).meters.find((m) => m.id === a.mid).bills.length, { pid: PID, bldg: S4.bldg, mid: MID });
    await S.page.locator('#extractedFieldsGrid .ef-input[data-key="CustomerName"]').focus();
    await S.page.keyboard.press('Enter');
    await sleep(500);
    const billsTyped = await S.page.evaluate((a) => getUDBldg(a.pid, a.bldg).meters.find((m) => m.id === a.mid).bills.length, { pid: PID, bldg: S4.bldg, mid: MID });
    check(billsTyped === billsBefore, '6 Enter typed in a value does not save (' + billsBefore + ' -> ' + billsTyped + ')');

    // ---- 3. save round trip with Enter (no field has the focus)
    await S.page.evaluate(() => document.activeElement && document.activeElement.blur());
    await S.page.keyboard.press('Enter');
    await S.page.waitForFunction(() => window._pdfMultiBills && window._pdfMultiBills[0] && window._pdfMultiBills[0]._mbSaved, null, { timeout: 20000 }).catch(() => null);
    await sleep(600);
    const stored = await S.page.evaluate((a) => getUDBldg(a.pid, a.bldg).meters.find((m) => m.id === a.mid).bills.map((b) => b.start), { pid: PID, bldg: S4.bldg, mid: MID });
    check(stored.length === billsBefore + 1 && stored.includes('2026-05-01'), '3 save: Enter saved the bill, it is in the stored meter data (' + billsBefore + ' -> ' + stored.length + ')');
    v = await read(S);
    check(v.rows[0] && v.rows[0].word === 'Saved' && /st-saved/.test(v.rows[0].cls), '3 save: the rail row says Saved (' + (v.rows[0] && v.rows[0].word) + ')');
    check(/^Saved/.test(v.say), '3 save: the card sentence says Saved (' + v.say + ')');
    check(v.primaries.length === 1 && v.primaries[0] === 'Add files', '3 save: the one primary button is now Add files (' + fmtList(v.primaries) + ')');

    // ---- 4. several periods of one account
    await C.upload(S, f3, 'single');
    v = await read(S);
    check(v.rows.length === 3 && /3 bills/.test(v.sum), '4 periods: the rail lists all 3 bills (' + v.rows.length + ', "' + v.sum + '")');
    check(v.primaries.length === 1 && /^Save all 3 periods$/.test(v.primaries[0]), '4 periods: ONE primary button, Save all 3 periods (' + fmtList(v.primaries) + ')');
    check(v.scrollers.length === 0 && !v.hscroll, '4 periods: no inner scroll box, no sideways scroll (' + fmtList(v.scrollers) + ')');

    // ---- 5. bills of two accounts
    await C.upload(S, f2, 'single');
    v = await read(S);
    check(v.rows.length === 2 && v.groups.length === 2, '5 two buildings: the rail has 2 rows in 2 groups (' + v.rows.length + ', ' + v.groups.length + ')');
    check(v.barInRail && v.barVisible && /Save All/.test(v.barText), '5 two buildings: the review bar with Save All is the foot of the rail (' + v.barText.slice(0, 60) + ')');
    check(v.primaries.length === 1 && /^Save All/.test(v.primaries[0]), '5 two buildings: ONE primary button, Save All; Save this bill is secondary (' + fmtList(v.primaries) + ')');
    check(v.scrollers.length === 0 && !v.hscroll, '5 two buildings: no inner scroll box, no sideways scroll (' + fmtList(v.scrollers) + ')');

    // ---- 7. errors
    check(S.errors.concat(S.pageErrors).length === 0, '7 no console or page error (' + fmtList(S.errors.concat(S.pageErrors)) + ')');
  } finally {
    if (S) await S.close();
    srv.close();
    try { TMP.rmTmp(dir); } catch (e) {}
  }
  console.log('\n[ocr-redesign] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})().catch((e) => { console.error('ocr-redesign crashed:', e); process.exit(2); });
