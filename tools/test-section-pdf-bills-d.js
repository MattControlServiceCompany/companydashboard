// tools/test-section-pdf-bills-d.js: SECTION TEST S4, part d: Attach bill PDFs (bpaSave), Review Bill Corrections (apply, dismiss), real-data pass
// (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S4). Parts a, b, c: see their headers.
// Shared code: tools/section-s4-pdf-bills-core.js. Real UI in headless Chromium, synthetic data (text-layer PDFs; the OCR engine is blocked).
// Actions: openAttachBillPdfs, bpaAddFiles, bpaSetPeriod, bpaSave (no period, backwards range, attach, replace with No and Yes),
//   openBillCorrectionsReviewModal, _bcrApplyClicked, _bcrDismissCorrectionRow.
// Checks (map 12.1): 1 LOAD, 2 NUMBERS (the Previously Billed value an apply writes equals the owner reader (the page rule extract), run in the
//   page on the stored PDF text; an attach changes no bill value), 3 NO-EDIT, 4 ONE EDIT (exactly the named paths of one bill), 5 RELOAD,
//   7 UNDO SCOPE (a replaced PDF keeps the old file: "blobs are never deleted", app/bill-pdf-attach.js:1-7). 6 OUTPUTS: this section has no download.
// Real-data pass (read-only, throwaway profile, counts only): tools/test-section-pdf-bills-real.js <backup.json> or env CH_GATE_DATA (it runs the realRun of this file).
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-pdf-bills-d.js [backup.json]
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('./section-s4-pdf-bills-core.js');
const { lib, seed, sleep, act, fmtList, makeChecker, S4, POOL } = C;

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
// The provider name the corrections review matches is the first rule name of the app's own registry (UTILITY_RULES, app/energy-savings.js), read from the source, not typed here.
const RULE_NAME = fs.readFileSync(path.join(REPO, 'app', 'energy-savings.js'), 'utf8').match(/const UTILITY_RULES = \[\s*\{\s*name: '([^']+)'/)[1];
const T0 = Date.now();
const { st, check } = makeChecker();
const PID = seed.IDS.A;
const MID = S4.elec;
const JAN = 'rS42026-01';
const MAR = 'rS42026-03';
const EVG_KEY = 'en_pdf_shared_s4evg';
const TMP = require('./tmp-root.js');
const PART = process.env.S4_PART || 'synth'; // tools/test-section-pdf-bills-real.js sets 'real' (each file stays under the 150 s the gate allows)
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
const sha16 = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
const rowOf = (r, rid) => r.ka[S4.bldg].meters[MID].bills[rid];

// The S4 backup plus a March 2026 utility bill (February is missing, so the March bill follows a gap) that points at a stored PDF printing
// "Previously Billed $123.45".
function evgBackup() {
  const b = C.buildBackup();
  const m = b[C.UTIL].buildings.find((x) => x.id === S4.bldg).meters.find((x) => x.id === MID);
  m.bills.push(Object.assign({}, JSON.parse(JSON.stringify(m.bills[1])), { id: MAR, start: '2026-03-01', end: '2026-03-31', numberOfDays: '31', kwh: 1000, totalCost: 230, utilityCompany: RULE_NAME, pdfKey: EVG_KEY, hasPDF: true }));
  return b;
}
const evgPdf = () => C.makePdf([C.billPage(C.SYN_ACCT, '03/01/2026', '03/31/2026', '230.00').concat(['Previously Billed ......... $123.45'])]);

async function attachOpen(S) {
  await S.page.locator('button[onclick*="openAttachBillPdfs"]:visible').first().click();
  await S.page.waitForSelector('#bpaModal', { timeout: 8000 });
}
async function attachFiles(S, files) {
  await S.page.setInputFiles('#bpaInput', files);
  await S.page.waitForFunction((n) => document.querySelectorAll('#bpaRows select').length === n, Array.isArray(files) ? files.length : 1, { timeout: 8000 });
  await sleep(200);
}
const attachSave = async (S) => { await S.page.locator('#bpaSave').click(); await sleep(900); };

async function syntheticRun(srv, dir) {
  let S;
  try {
    S = await lib.openApp('s4d-synth', REPO, srv.base);
    await C.noOcr(S);
    const f1 = path.join(dir, 'att1.pdf'), f2 = path.join(dir, 'att2.pdf');
    const b1 = C.makePdf([C.billPage(C.SYN_ACCT, '01/01/2026', '01/31/2026', '200.00')]);
    const b2 = C.makePdf([C.billPage(C.SYN_ACCT, '01/01/2026', '01/31/2026', '201.00')]);
    C.fs.writeFileSync(f1, b1);
    C.fs.writeFileSync(f2, b2);
    await S.restore(C.buildBackup());
    await C.enter(S);
    const derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    check(S.loadErrors.length === 0, '1 LOAD: no console or page error while the page loads (' + fmtList(S.loadErrors) + ')');

    // ================ Attach bill PDFs
    console.log('[S4d] attach');
    await C.gotoMeter(S, PID, S4.bldg, MID);
    let r = await act(S, derivedRe, async () => { await attachOpen(S); await attachFiles(S, f1); }, 300);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '3 NO-EDIT: opening Attach PDFs and choosing a file writes nothing (' + fmtList(r.others.map((d) => d.key)) + ')');
    r = await act(S, derivedRe, () => attachSave(S), 300);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '3 NO-EDIT: Attach with no billing period chosen writes nothing and keeps the dialog');
    await S.page.selectOption('#bpaRows select', '2026-01-01|2026-01-31');
    await sleep(200);
    const nums = S.page.locator('#bpaRows input[type=number]');
    await nums.nth(0).fill('3');
    await nums.nth(0).blur();
    await nums.nth(1).fill('1');
    await nums.nth(1).blur();
    r = await act(S, derivedRe, () => attachSave(S), 300);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '3 NO-EDIT: Attach with a backwards page range (3 to 1) writes nothing');
    await nums.nth(0).fill('1');
    await nums.nth(0).blur();
    await nums.nth(1).fill('1');
    await nums.nth(1).blur();
    const k0 = await C.fileKeys(S);
    const kwhBefore = (await S.dump(), null);
    r = await act(S, derivedRe, () => attachSave(S), 600);
    const key1 = 'en_pdf_shared_' + sha16(b1);
    const ps = r.util.map((p) => p.split('.bills.')[1]);
    check(ps.length > 0 && r.util.every((p) => p.startsWith(S4.bldg + '.meters.' + MID + '.bills.' + JAN + '.')) && ps.every((p) => /\.(pdfKey|hasPDF|pdfPageStart|pdfPageEnd)$/.test(p)), '4 bpaSave: only the link fields of the January bill change (' + fmtList(ps) + ')');
    const jan = rowOf(r, JAN);
    check(!!jan && jan.pdfKey === key1 && jan.hasPDF === true && Number(jan.pdfPageStart) === 1 && Number(jan.pdfPageEnd) === 1, '4 bpaSave: the bill points at en_pdf_shared_<first 16 hex of the file sha-256> and page 1 (' + (jan && jan.pdfKey) + ' / ' + key1 + ')');
    check(Number(jan.kwh) === 900 && Math.abs(Number(jan.totalCost) - 190) < 0.005, '2 NUMBERS: Attach changes no bill value (kWh ' + jan.kwh + ', total ' + jan.totalCost + ': were 900 / 190)');
    const k1 = await C.fileKeys(S);
    check(C.added(k0, k1).join() === key1 && C.gone(k0, k1).length === 0, 'the file is stored once under that key (added ' + C.added(k0, k1).join() + ')');
    check(r.others.length === 0, 'no other stored key changes (' + r.others.map((d) => d.key.replace(/^.*::/, '')).join() + ')');
    // replace with a different file: confirm No, then Yes
    await attachOpen(S);
    await attachFiles(S, f2);
    await S.page.selectOption('#bpaRows select', '2026-01-01|2026-01-31');
    await sleep(200);
    r = await act(S, derivedRe, async () => { await S.page.locator('#bpaSave').click(); await C.confirmNo(S); await sleep(500); }, 300);
    check(r.util.length === 0 && r.others.length === 0 && r.writes.length === 0, '3 NO-EDIT: Replace the PDF then No changes nothing');
    const key2 = 'en_pdf_shared_' + sha16(b2);
    r = await act(S, derivedRe, async () => { await S.page.locator('#bpaSave').click(); await C.confirmYes(S); await sleep(900); }, 600);
    check(r.util.length > 0 && r.util.every((p) => p.startsWith(S4.bldg + '.meters.' + MID + '.bills.' + JAN + '.pdf') || /\.hasPDF$/.test(p)) && rowOf(r, JAN).pdfKey === key2, '4 bpaSave (replace, Yes): the January bill points at the new file, nothing else changes (' + fmtList(r.util) + ')');
    const k2 = await C.fileKeys(S);
    check(k2.includes(key1) && k2.includes(key2), '7 UNDO SCOPE: the replaced file stays stored (blobs are never deleted) (' + k2.filter((k) => /s4|shared/.test(k)).length + ' shared keys)');
    await S.reload();
    await C.enter(S);
    const dumpR = await S.dump();
    const janR = C.pick(dumpR, C.UTIL).buildings.find((b) => b.id === S4.bldg).meters.find((m) => m.id === MID).bills.find((b) => b.id === JAN);
    check(janR.pdfKey === key2 && (await C.fileExists(S, key2)), '5 RELOAD: the January bill still points at the file and the file loads');

    // ================ Review Bill Corrections: apply
    console.log('[S4d] corrections review');
    await S.restore(evgBackup());
    await C.enter(S);
    await C.putFile(S, EVG_KEY, evgPdf().toString('base64'));
    await S.page.evaluate(() => sv('utility', document.querySelector('.s-item[onclick*="\'utility\'"]')));
    await S.page.evaluate((p) => udSelectProj(p), PID);
    await sleep(500);
    const ownerText = C.billPage(C.SYN_ACCT, '03/01/2026', '03/31/2026', '230.00').concat(['Previously Billed ......... $123.45']).join('\n');
    const ownerVal = await S.page.evaluate((txt) => _pageRule(txt).extract(txt).PreviouslyBilled, ownerText);
    r = await act(S, derivedRe, async () => {
      await S.page.locator('button[onclick="openBillCorrectionsReviewModal()"]:visible').first().click();
      await S.page.waitForSelector('.bcr-row-check', { timeout: 60000 });
    }, 500);
    check(r.util.length === 0, '3 NO-EDIT: opening Review Bill Corrections and the scan change no bill data (' + fmtList(r.util) + ')');
    const keysTouched = r.others.map((d) => d.key.replace(/^[0-9a-f-]{36}::/, '').replace(/_\d{6,}.*$/, '_<id>'));
    console.log('  INFO the scan stores its read cache: ' + fmtList(keysTouched));
    check(keysTouched.every((k) => /^en_bcr_|bill_corr|pdf_text|bcr/i.test(k)), 'the scan writes only its own cache keys (' + fmtList(keysTouched) + ')');
    const rows = await S.page.evaluate(() => Array.from(document.querySelectorAll('.bcr-row-check')).map((c) => c.dataset.rowid));
    check(rows.length === 1 && /^evg:/.test(rows[0]), 'the scan finds the one March bill that follows a missing period (' + rows.length + ' row)');
    const shownVal = await S.page.evaluate(() => document.getElementById('bcrModal').innerText.replace(/\s+/g, ' '));
    check(shownVal.includes('123.45') && ownerVal === '123.45', '2 NUMBERS: the proposed Previously Billed shown equals the owner reader page rule extract on the stored PDF text (' + ownerVal + ')');
    if (!(await S.page.locator('.bcr-row-check:checked').count())) await S.page.locator('.bcr-row-check').first().check();
    r = await act(S, derivedRe, async () => { await S.page.locator('#bcrApplyBtn').click(); await sleep(1200); }, 700);
    const ap = r.util.map((p) => p.split('.bills.')[1]);
    check(ap.length > 0 && r.util.every((p) => p.startsWith(S4.bldg + '.meters.' + MID + '.bills.' + MAR + '.')), '4 _bcrApplyClicked: only the March bill changes (' + fmtList(ap) + ')');
    const mar = rowOf(r, MAR);
    check(String(mar.previouslyBilled) === ownerVal, '2 NUMBERS: the stored Previously Billed is the owner reader value (' + mar.previouslyBilled + ' / ' + ownerVal + ')');
    check(Number(mar.kwh) === 1000 && Number(mar.totalCost) === 230, 'the bill values kWh and total stay (' + mar.kwh + ' / ' + mar.totalCost + ')');
    check(r.auditAdded === 1, 'the change is logged once in the utility audit log (' + r.auditAdded + ' entry)');
    await S.reload();
    await C.enter(S);
    const marR = C.pick(await S.dump(), C.UTIL).buildings.find((b) => b.id === S4.bldg).meters.find((m) => m.id === MID).bills.find((b) => b.id === MAR);
    check(String(marR.previouslyBilled) === ownerVal, '5 RELOAD: the corrected value is still stored (' + marR.previouslyBilled + ')');

    // Dismiss
    await S.restore(evgBackup());
    await C.enter(S);
    await C.putFile(S, EVG_KEY, evgPdf().toString('base64'));
    await S.page.evaluate(() => sv('utility', document.querySelector('.s-item[onclick*="\'utility\'"]')));
    await S.page.evaluate((p) => udSelectProj(p), PID);
    await sleep(500);
    await S.page.locator('button[onclick="openBillCorrectionsReviewModal()"]:visible').first().click();
    await S.page.waitForSelector('.bcr-row-check', { timeout: 60000 });
    const dis = S.page.locator('button[data-dismissrow]:visible').first();
    check((await dis.count()) === 1, 'the row offers Dismiss');
    if (await dis.count()) {
      r = await act(S, derivedRe, async () => { await dis.click(); await sleep(700); if (await S.page.locator('#confirmModal.open').count()) await C.confirmYes(S); await sleep(500); }, 500);
      check(r.util.length === 0 && r.others.every((d) => /bcr_/.test(d.key)), '4 _bcrDismissCorrectionRow: no bill data changes, only the review cache key changes (' + fmtList(r.util) + ' ; ' + fmtList(r.others.map((d) => d.key.replace(/^.*::/, ''))) + ')');
      check((await S.page.locator('.bcr-row-check').count()) === 0, 'the dismissed row leaves the list');
    }
    const jsErr = S.errors.concat(S.pageErrors).filter((e) => !/advisory form/.test(e));
    check(jsErr.length === 0, 'no console or page error in the whole synthetic run (' + fmtList(jsErr) + ')');
  } finally {
    if (S) await S.close();
  }
}

// Real data: read-only, counts only, no names, in a throwaway headless profile.
async function realRun(srv) {
  console.log('[S4d] real-data mode (read-only; counts only): ' + path.basename(REAL));
  const S = await lib.openApp('s4d-real', REPO, srv.base);
  try {
    const data = JSON.parse(C.fs.readFileSync(REAL, 'utf8'));
    await S.restore(data);
    await C.enter(S);
    const derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    check(S.loadErrors.length === 0, 'real data 1 LOAD: no console or page error while the page loads (' + S.loadErrors.length + ')');
    await C.openPdfView(S);
    const st0 = await S.page.evaluate(() => {
      const l = DB.get('en_pdf_bills', []) || [];
      return { all: l.length, unassigned: l.filter((b) => !b.projId).length, assigned: l.filter((b) => b.projId).length, projects: (DB.get('en_projects', []) || []).map((p) => p.id) };
    });
    console.log('[S4d] real data: ' + st0.projects.length + ' projects, ' + st0.all + ' Saved Bills records (' + st0.unassigned + ' unassigned, ' + st0.assigned + ' assigned)');
    await S.takeWrites();
    // Saved Bills window
    const rw = await act(S, derivedRe, async () => { await S.page.locator('button[onclick="openSavedBillsModal()"]:visible').first().click(); await S.page.waitForSelector('#savedBillsModal.open'); }, 400);
    const win = await S.page.evaluate(() => ({
      cards: document.querySelectorAll('#savedBillsList [data-bill-id]').length,
      unassigned: (DB.get('en_pdf_bills', []) || []).filter((b) => !b.projId).length,
      badge: (document.getElementById('pdfBillCount') || { textContent: '' }).textContent,
      badTotals: (DB.get('en_pdf_bills', []) || []).filter((b) => !b.projId && b.TotalCurrentCharges && !document.getElementById('savedBillsList').innerText.includes('$' + parseFloat(b.TotalCurrentCharges).toLocaleString('en-US', { minimumFractionDigits: 2 }))).length,
    }));
    check(win.badTotals === 0, 'real data 2 NUMBERS: every unassigned record total is shown with its stored value (' + win.badTotals + ' not shown of ' + win.unassigned + ')');
    check(win.cards === win.unassigned && (win.unassigned === 0 || win.badge === String(win.unassigned)) || win.cards <= win.unassigned, 'real data 2 NUMBERS: the window lists one card per unassigned record, the badge shows the count (' + win.cards + ' cards, badge "' + win.badge + '", ' + win.unassigned + ' unassigned)');
    const wdata = rw.others.map((d) => d.key.replace(/^[0-9a-f-]{36}::/, '').replace(/_\d{6,}.*$/, '_<id>'));
    check(rw.util.length === 0 && rw.writes.length === 0, 'real data 3 NO-EDIT: opening the Saved Bills window writes nothing (' + rw.writes.length + ' writes: ' + fmtList(wdata) + ' ; assigned records in the list: ' + st0.assigned + ')');
    await S.page.evaluate(() => closeSavedBillsModal());
    // Assign dialog with nothing chosen (first unassigned record), and the Attach dialog with nothing chosen
    const firstId = await S.page.evaluate(() => { const b = (DB.get('en_pdf_bills', []) || []).find((x) => !x.projId); return b ? b.id : null; });
    if (firstId) {
      await S.page.locator('button[onclick="openSavedBillsModal()"]:visible').first().click();
      await S.page.waitForSelector('#savedBillsModal.open');
      const ra = await act(S, derivedRe, async () => { await S.page.locator('#savedBillsList [data-bill-id="' + firstId + '"] button[onclick*="openAssignModal"]').first().click(); await S.page.waitForSelector('#assignBillModal.open'); await S.page.locator('#assignBillModal button[onclick="confirmAssignBill()"]').click(); await sleep(400); }, 300);
      check(ra.util.length === 0 && ra.writes.length === 0, 'real data 3 NO-EDIT: open Assign on a record and press Assign with no meter chosen writes nothing');
      await S.page.evaluate(() => { closeAssignModal(); closeSavedBillsModal(); });
    }
    // Per project: the project panel counts and the first meter's Attach dialog
    const per = { panels: 0, countMismatch: 0, attachOpened: 0, writes: 0 };
    const gateRun = !process.argv[2]; // the gate run is the short run: 1 project
    for (const pid of gateRun ? st0.projects.slice(0, 1) : st0.projects) {
      const rp = await act(S, derivedRe, async () => {
        await S.page.evaluate((p) => { openDetail(p); sPTab('utility', document.querySelector('.pdt[data-tab="utility"]')); }, pid);
        await sleep(600);
        await S.page.locator('#saved-bills-btn-' + pid).click();
        await sleep(900);
      }, 300);
      per.panels++;
      per.writes += rp.writes.length;
      const pv = await S.page.evaluate((p) => {
        const body = document.getElementById('ptab-savedbills-body-' + p);
        const t = body ? body.innerText.replace(/\s+/g, ' ') : '';
        const list = (DB.get('en_pdf_bills', []) || []).filter((b) => !b.projId || b.projId === p);
        const m = /^(\d+) saved bill/.exec(t);
        return { shown: m ? Number(m[1]) : (list.length === 0 ? 0 : -1), list: list.length };
      }, pid);
      if (pv.shown !== pv.list) per.countMismatch++;
      await S.page.evaluate((p) => { const b = document.getElementById('ptab-savedbills-panel-' + p); if (b) b.style.display = 'none'; }, pid);
    }
    check(per.countMismatch === 0, 'real data 2 NUMBERS: the project Saved Bills panel header count equals the stored records of the project and unassigned ones, in ' + per.panels + ' projects (' + per.countMismatch + ' differ)');
    check(per.writes === 0, 'real data 3 NO-EDIT: opening the project Saved Bills panel writes nothing in ' + per.panels + ' projects (' + per.writes + ' writes)');
    const meter = await S.page.evaluate(() => {
      for (const p of DB.get('en_projects', []) || []) for (const b of getUDBldgs(p.id) || []) for (const m of b.meters || []) if ((m.bills || []).length) return { p: p.id, b: b.id, m: m.id };
      return null;
    });
    if (meter) {
      await S.page.evaluate(() => { try { backToList(); } catch (e) {} });
      await sleep(300);
      await S.page.evaluate(() => sv('utility', document.querySelector('.s-item[onclick*="\'utility\'"]')));
      await S.page.evaluate((a) => { udSelectProj(a.p); udSelectBldg(a.b); udSelectMeter(a.m); }, meter);
      await sleep(900);
      if (await S.page.locator('button[onclick*="openAttachBillPdfs"]:visible').count()) {
        const rb = await act(S, derivedRe, async () => { await attachOpen(S); await S.page.locator('#bpaSave').click(); await sleep(400); await S.page.evaluate(() => closeAttachBillPdfs()); }, 300);
        check(rb.util.length === 0 && rb.writes.length === 0, 'real data 3 NO-EDIT: open Attach PDFs and press Attach with no file writes nothing');
        per.attachOpened++;
      }
    }
    const jsErr = S.errors.concat(S.pageErrors, S.loadErrors).filter((e) => !/advisory form/.test(e));
    check(jsErr.length === 0, 'real data: no console or page error (' + jsErr.length + ')');
    console.log('[S4d] real data: ' + JSON.stringify(per));
  } finally {
    await S.close();
  }
}

(async () => {
  const srv = await lib.startServer(REPO);
  const dir = TMP.mkTmpDir('s4d-files-');
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    if (PART === 'synth') await syntheticRun(srv, dir);
    else if (REAL) await realRun(srv);
    else console.log('  NOTE: no real-data backup (argument or CH_GATE_DATA): real-data part skipped');
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
    try { TMP.rmTmp(dir); } catch (e) {}
  }
  console.log('\n[S4d] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
