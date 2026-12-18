// tools/test-section-reports-b.js: SECTION TEST S13 part B (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S13).
// Report History round trips on the reports that open in the overlay: Audit Report and Service Proposal (Equipment Matrix), Utility Audit (Utility Data).
// Save (overlay Save button), the History window and the Meetings > Reports list, Open, Download Word / Download PDF from History, Delete (both screens),
// the 3-report cap, reload. Every download is the real button; its file is read back and compared to the page on screen.
// Part A (tools/test-section-reports-a.js) holds the Quarterly report, the presented figures and the templates. Real data: tools/test-section-reports-real.js.
// Real UI in headless Chromium, synthetic data (tools/section-seed.js + tools/section-s13-common.js).
//   Check 1 LOAD, 2 NUMBERS (screen = owner function in the page; saved entry = report on screen), 3 NO-EDIT (open, reopen, export, cancel: nothing stored changes),
//   4 ONE EDIT (Save writes en_report_history only), 5 RELOAD, 6 OUTPUTS (Word and PDF figures = the screen figures), 7 UNDO SCOPE (delete removes only that entry).
//   Called directly (no screen for them): none.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-reports-b.js
'use strict';
const c = require('./section-s13-common.js');
const { lib, REPO, ID } = c;
const h = c.harness('S13-B');
const { check, defect, note } = h;
let openS = null;

const OTHER = { id: 'hOther1', projectId: String(ID.B), projectName: 'Synth Library B', period: 'Q4 2025', type: 'quarterly', savedAt: '2026-01-10T15:00:00.000Z', html: '<div class="rpt-page" data-page="1"><p>Synthetic other-project page 1,234</p></div>', nameData: { period: { type: 'quarterly', quarter: 4, year: 2025 } } };

async function main() {
  const srv = await lib.startServer(REPO);
  const S = await lib.openApp('s13-b', REPO, srv.base);
  openS = S;
  const P = S.page;
  try {
    await S.restore(c.makeBackup({ history: [JSON.parse(JSON.stringify(OTHER))] }));
    const R = c.rpt(S, h);
    const u = R.u;
    await u.init();
    await u.showApp();
    check(S.loadErrors.length === 0, 'LOAD: no console or page error during the page load (' + S.loadErrors.slice(0, 2).join(' | ') + ')');
    const pid = ID.A;
    const hist = () => u.key('en_report_history');
    const closeOverlay = async () => { await P.evaluate(() => closeReportOverlay()); await P.waitForTimeout(200); };
    const overlayTitle = () => P.evaluate(() => document.getElementById('reportOverlayTitle').textContent);
    const saved = {}; // type -> { id, screenAtSave: { n, texts }, pagesStored }

    // ======================================================================= empty History
    console.log('[S13-B] History, empty for this project');
    await R.openMeetings(pid);
    let r = await u.act(async () => { await P.click('#ptab-docs-body-' + pid + ' button:has-text("Report History")'); await P.waitForSelector('#reportHistoryModal', { state: 'visible' }); });
    u.expectNoChange('LOAD Report History (no report of this project yet)', r);
    const emptyTxt = await u.text('#reportHistoryList');
    check(/No saved reports yet/.test(String(emptyTxt)) && !/Synth Library B|Q4 2025/.test(String(emptyTxt)), 'History of this project lists none and does not show the other project\'s report ("' + String(emptyTxt).trim().slice(0, 40) + '")');
    await P.click('#reportHistoryModal button:has-text("✕")');
    const mtgRows0 = await P.evaluate((id) => document.querySelectorAll('#mtg-list-' + id + ' .mtg-row').length, pid);
    await P.click('#ptab-docs-body-' + pid + ' button.ptpill:has-text("Reports")');
    const rep0 = await P.evaluate((id) => document.querySelectorAll('#mtg-list-' + id + ' .mtg-row').length, pid);
    check(rep0 === 0, 'Meetings > Reports pill lists 0 reports of this project (' + rep0 + '; all rows ' + mtgRows0 + ')');

    // ======================================================================= build, Save: Audit Report, Service Proposal, Utility Audit
    const openEq = async () => { await u.openProject(pid); await P.evaluate(() => sPTab('eq-matrix', document.querySelector('#pdTabBar button[data-tab="eq-matrix"]'))); await P.waitForSelector('button:has-text("Audit Report")', { timeout: 15000 }); };
    const makeA36 = async (kind) => {
      await openEq();
      await P.click('button:has-text("' + (kind === 'audit' ? 'Audit Report' : 'Service Proposal') + '")');
      await P.waitForSelector('#ashrae36ReportModal.open', { timeout: 10000 });
      const rr = await u.act(async () => { await P.click('#ashrae36ReportModal .modal-ftr button:has-text("Generate")'); await P.waitForSelector('#reportOverlay', { state: 'visible', timeout: 60000 }); await P.waitForTimeout(1200); });
      return rr;
    };
    const saveNow = async (kind, label, wantType) => {
      const before = (await hist()) || [];
      const screen = await R.screen('#reportPages', false);
      const rr = await u.act(async () => { await P.click('#rptSaveBtn'); await P.waitForTimeout(500); });
      const after = await hist();
      const onlyHist = rr.paths.length > 0 && rr.paths.every((p) => /^en_report_history /.test(p));
      check(onlyHist, 'ONE EDIT ' + label + ' Save: only en_report_history changed (' + rr.paths.length + ' path(s))');
      const e = after[0];
      const projCount = (list) => list.filter((x) => x.projectId === String(pid)).length;
      check(projCount(after) === Math.min(3, projCount(before) + 1) && after.length - projCount(after) === before.length - projCount(before) && e && e.projectId === String(pid) && e.projectName === 'Synth District A' && e.type === (wantType == null ? kind : wantType) && e.html.length > 200 && e.savedAt && Math.abs(Date.now() - Date.parse(e.savedAt)) < 120000,
        'stored entry (' + label + '): project, name, type "' + kind + '", html ' + (e ? e.html.length : 0) + ' chars, savedAt now; list holds ' + after.length);
      check(before.filter((x) => after.some((y) => y.id === x.id)).every((x) => JSON.stringify(after.find((y) => y.id === x.id)) === JSON.stringify(x)), 'UNDO SCOPE Save (' + label + '): every earlier entry still in the list is byte-equal');
      saved[kind] = { id: e.id, screen, pages: (e.html.match(/class="rpt-page/g) || []).length };
      return e;
    };

    console.log('[S13-B] Audit Report');
    r = await makeA36('audit');
    check(r.paths.length === 1 && r.paths[0] === 'en_audit_900201 (key added)' && r.writes.every((w) => w.k === 'en_audit_900201'), 'Generate Audit Report writes only the dialog memory (en_audit_900201 key added): ' + r.paths.join(' | '));
    check(S.errors.length === 0 && S.pageErrors.length === 0, 'Generate Audit Report: no console or page error (' + S.errors.concat(S.pageErrors).slice(0, 2).join(' | ') + ')');
    const a36 = await P.evaluate(() => { const d = window._currentReportData; return { comp: d.portfolio.composite, eq: d.portfolio.totalEquip, eqWord: rptCountWord(_a36AuditUnitsTotal(d.portfolio)), nb: d.portfolio.totalBuildings, title: document.getElementById('reportOverlayTitle').textContent, type: d._ashrae.type }; });
    const a36Screen = (await R.screen('#reportPages', false)).texts.join(' ');
    check(a36Screen.indexOf(a36.comp + '% Overall Score') >= 0 && new RegExp('covered ' + a36.eqWord + ' piece').test(a36Screen), 'NUMBERS Audit Report: Overall Score ' + a36.comp + '% and "covered ' + a36.eqWord + ' piece(s) of equipment" (count word for one to nine, owner rptCountWord) equal the audit data (portfolio composite, total equipment)');
    check(a36.type === 'audit' && /Synth District A/.test(a36.title), 'Audit Report overlay title "' + a36.title + '"');
    await saveNow('audit', 'Audit Report');
    await closeOverlay();

    console.log('[S13-B] Service Proposal');
    // X1 (Matt 2026-12-18): Generate stays off while an item has no price. The synthetic project has no price list: first prove the block, then price every
    // listed item (a synthetic list + one typed price per row) so the Save path below runs on a proposal that may be generated.
    const priced = await P.evaluate((id) => {
      const before = _pricingUnpricedItems(id).length;
      if (!Object.keys(sget('en_pricing_catalog', {}) || {}).length) sset('en_pricing_catalog', { 'SYN-PART-1': { list: 100 } });
      for (let pass = 0; pass < 3; pass++) {
        const items = _pricingUnpricedItems(id);
        if (!items.length) break;
        const est = _pricingGetEstimate(id);
        items.forEach((it) => { est.manualPrices[it.id] = 100; });
        sset('en_pricing_estimate_' + id, est);
      }
      return { before: before, after: _pricingUnpricedItems(id).length };
    }, pid);
    check(priced.before > 0 && priced.after === 0, 'X1 price check: the unpriced project lists ' + priced.before + ' item(s) before pricing and none after (' + priced.after + ')');
    r = await makeA36('proposal');
    check(r.paths.every((p) => /^en_audit_900201 /.test(p)), 'Generate Service Proposal writes only the dialog memory (' + r.paths.join(' | ').slice(0, 100) + ')');
    await saveNow('proposal', 'Service Proposal');
    await closeOverlay();
    const h2 = await hist();
    check(h2.length === 3 && h2[0].type === 'proposal' && h2[1].type === 'audit' && h2[2].id === 'hOther1', 'History order is newest first: proposal, audit, then the other project\'s report');

    // ======================================================================= History window of this project
    console.log('[S13-B] History window');
    await R.openMeetings(pid);
    r = await u.act(async () => { await P.click('#ptab-docs-body-' + pid + ' button:has-text("Report History")'); await P.waitForSelector('#reportHistoryModal', { state: 'visible' }); });
    u.expectNoChange('LOAD Report History', r);
    const rows = await P.evaluate(() => [...document.querySelectorAll('#reportHistoryList > div')].map((d) => ({ label: d.children[0].children[0].textContent.trim(), sub: d.children[0].children[1].textContent.trim(), btns: [...d.querySelectorAll('button')].map((b) => b.textContent.trim()) })));
    const owner = await P.evaluate(() => DB.get('en_report_history', []).filter((e) => String(e.projectId) === '900201').map((e) => ({ label: reportHistoryLabel(e), when: new Date(e.savedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) })));
    check(rows.length === 2 && rows.every((x, i) => x.label === owner[i].label && x.sub.indexOf('Synth District A') === 0 && x.sub.indexOf(owner[i].when) > 0 && x.btns.join('|') === 'Open|Download Word|Download PDF|✕'), 'NUMBERS History rows = stored entries of this project, newest first: ' + rows.map((x) => x.label).join(' / ') + '; each has Open, Download Word, Download PDF, delete');

    // Open each saved report: the overlay shows the saved pages; nothing is written
    const reopen = async (kind) => {
      const idx = kind === 'proposal' ? 0 : 1;
      const rr = await u.act(async () => { await P.click('#reportHistoryList > div:nth-child(' + (idx + 1) + ') button:has-text("Open")'); await P.waitForSelector('#reportOverlay', { state: 'visible' }); await P.waitForTimeout(600); });
      u.expectNoChange('Open saved ' + kind, rr);
      const t = await overlayTitle();
      const scr = await R.screen('#reportPages', false);
      defect(!/^(.+?) — /.test(t), 'the title of the reopened ' + kind + ' names the client once ("' + t + '")');
      check(/\(saved\)$/.test(t) && scr.n === saved[kind].pages, 'Open saved ' + kind + ': title "' + t + '", ' + scr.n + ' pages = ' + saved[kind].pages + ' stored');
      const miss1 = c.missingFigures(saved[kind].screen.texts.join('\n'), scr.texts.join('\n'));
      const miss2 = c.missingFigures(scr.texts.join('\n'), saved[kind].screen.texts.join('\n'));
      check(miss1.length === 0 && miss2.length === 0, 'RELOAD of the saved ' + kind + ': the figures on the reopened pages = the figures on screen when it was saved (' + c.figures(scr.texts.join('\n')).size + ')' + (miss1.length || miss2.length ? ' | only saved: ' + miss1.slice(0, 5).join(' ') + ' | only reopened: ' + miss2.slice(0, 5).join(' ') : ''));
      const same = saved[kind].screen.texts.map((x) => x.replace(/\s+/g, ' ').trim()).join('|') === scr.texts.map((x) => x.replace(/\s+/g, ' ').trim()).join('|');
      check(same, 'the text of every page of the reopened ' + kind + ' equals the text saved' + (same ? '' : ' (differs; first different page: ' + saved[kind].screen.texts.findIndex((x, i) => x.replace(/\s+/g, ' ').trim() !== (scr.texts[i] || '').replace(/\s+/g, ' ').trim()) + ')'));
      return scr;
    };
    await reopen('proposal');
    await closeOverlay();

    // Download Word and PDF from History (the real buttons of the list)
    const exportFromHistory = async (kind) => {
      const idx = kind === 'proposal' ? 0 : 1;
      await P.click('#ptab-docs-body-' + pid + ' button:has-text("Report History")');
      await P.waitForSelector('#reportHistoryModal', { state: 'visible' });
      const entry = (await hist()).find((e) => e.id === saved[kind].id);
      const nameOwner = await P.evaluate((e) => [rptReportFileName(_rptHistoryReportData(e), '.docx'), rptReportFileName(_rptHistoryReportData(e), '.pdf')], entry);
      let word, pdf, scr, scrNo;
      let rr = await u.act(async () => {
        await P.waitForFunction(() => !window._rptPdfBusy, null, { timeout: 60000 });
        const [dl] = await Promise.all([P.waitForEvent('download', { timeout: 150000 }), P.click('#reportHistoryList > div:nth-child(' + (idx + 1) + ') button:has-text("Download Word")')]);
        word = { name: dl.suggestedFilename(), buf: require('fs').readFileSync(await dl.path()) };
        scr = await R.screen('#reportPages', false);
        scrNo = await R.screen('#reportPages', true);
      });
      u.expectNoChange('History > Download Word (' + kind + ')', rr);
      await closeOverlay();
      await P.click('#ptab-docs-body-' + pid + ' button:has-text("Report History")');
      await P.waitForSelector('#reportHistoryModal', { state: 'visible' });
      rr = await u.act(async () => {
        await P.waitForFunction(() => !window._rptPdfBusy, null, { timeout: 60000 });
        const [dl] = await Promise.all([P.waitForEvent('download', { timeout: 150000 }), P.click('#reportHistoryList > div:nth-child(' + (idx + 1) + ') button:has-text("Download PDF")')]);
        pdf = { name: dl.suggestedFilename(), buf: require('fs').readFileSync(await dl.path()) };
      });
      u.expectNoChange('History > Download PDF (' + kind + ')', rr);
      await closeOverlay();
      check(word.name === nameOwner[0] && pdf.name === nameOwner[1], 'OUTPUT ' + kind + ' file names = rptReportFileName of the saved entry: "' + word.name + '" / "' + pdf.name + '"');
      const wt = await c.docxText(word.buf);
      const pt = await c.pdfText(pdf.buf);
      check(pt.pages === scr.n, 'OUTPUT ' + kind + ' PDF has ' + pt.pages + ' pages = ' + scr.n + ' on screen');
      const mP = c.missingFigures(scr.texts.join('\n'), pt.text);
      const mW = c.missingFigures(scrNo.texts.join('\n'), wt.text);
      check(mP.length === 0 && mW.length === 0, 'OUTPUT ' + kind + ': every figure of the page on screen is in the PDF (' + c.figures(scr.texts.join('\n')).size + ') and in the Word text, charts apart (' + c.figures(scrNo.texts.join('\n')).size + ')' + (mP.length ? ' | PDF lacks: ' + mP.slice(0, 5).join(' ') : '') + (mW.length ? ' | Word lacks: ' + mW.slice(0, 5).join(' ') : ''));
      const words = scrNo.texts.join(' ').split(/\s+/).filter((x) => /^[A-Za-z]{6,}$/.test(x));
      const wl = new Set(wt.text.split(/\s+/));
      const lostWords = [...new Set(words)].filter((x) => !wl.has(x));
      check(lostWords.length <= Math.ceil(words.length * 0.02), 'OUTPUT ' + kind + ' Word: the words on screen are in the Word text (' + lostWords.length + ' of ' + new Set(words).size + ' distinct words not found' + (lostWords.length ? ': ' + lostWords.slice(0, 5).join(' ') : '') + ')');
    };
    await exportFromHistory('proposal');
    await R.openMeetings(pid);
    await P.click('#ptab-docs-body-' + pid + ' button:has-text("Report History")');
    await P.waitForSelector('#reportHistoryModal', { state: 'visible' });
    await reopen('audit');
    await closeOverlay();
    await exportFromHistory('audit');

    // ======================================================================= Delete from the History window
    console.log('[S13-B] Delete from the History window');
    await P.click('#ptab-docs-body-' + pid + ' button:has-text("Report History")');
    await P.waitForSelector('#reportHistoryModal', { state: 'visible' });
    const hBefore = await hist();
    R.dialogMode('dismiss');
    r = await u.act(async () => { await P.click('#reportHistoryList > div:nth-child(2) button:has-text("✕")'); await P.waitForTimeout(400); });
    u.expectNoChange('Delete saved audit, answer Cancel', r);
    R.dialogMode('accept');
    r = await u.act(async () => { await P.click('#reportHistoryList > div:nth-child(2) button:has-text("✕")'); await P.waitForTimeout(600); });
    u.expectPaths('Delete saved audit (History window)', r, [/^en_report_history /]);
    const hAfter = await hist();
    check(hAfter.length === 2 && hAfter.every((x) => JSON.stringify(x) === JSON.stringify(hBefore.find((y) => y.id === x.id))) && !hAfter.some((x) => x.id === saved.audit.id), 'UNDO SCOPE delete: only the audit entry is gone; the proposal and the other project\'s report are byte-equal');
    check(u.dialogs.some((d) => /Delete this saved report\?/.test(d)), 'the confirm question was asked ("Delete this saved report?")');
    const listAfter = await u.text('#reportHistoryList');
    defect(!/Synth Library B|Q4 2025/.test(String(listAfter)) && /Proposal|Service Proposal/.test(String(listAfter)), 'after a delete, the History window still lists only this project\'s reports (it shows: "' + String(listAfter).replace(/\s+/g, ' ').trim().slice(0, 90) + '")');
    await P.click('#reportHistoryModal button:has-text("✕")').catch(() => {});
    await P.evaluate(() => { document.getElementById('reportHistoryModal').style.display = 'none'; });

    // ======================================================================= Utility Audit (Utility Data) and the cap
    console.log('[S13-B] Utility Audit');
    await u.showApp();
    await P.evaluate(() => { const d = document.getElementById('projDetailView'); if (d && getComputedStyle(d).display !== 'none' && typeof showList === 'function') showList(); });
    await P.click('.sidebar .s-item[onclick*="\'utility\'"]');
    await P.click('[onclick*="udSelectProj(' + pid + ')"]');
    await P.waitForSelector('#ud-proj-audit-btn', { state: 'visible', timeout: 10000 });
    await P.click('#ud-proj-audit-btn');
    await P.waitForSelector('button[onclick*="downloadUtilityAudit(' + pid + ", 'word')\"]", { timeout: 10000 });
    const uaPane = await u.text('#udProjPanelContent');
    check(/Utility Audit/.test(String(uaPane)) && !/undefined|NaN|\[object/.test(String(uaPane)), 'LOAD Utility Audit panel: drawn with no undefined/NaN');
    let uaWord;
    r = await u.act(async () => { uaWord = await R.download('#udProjPanelContent button', 'Download Word'); await P.waitForTimeout(300); });
    u.expectNoChange('Utility Audit > Download Word', r);
    const uaScreen = await R.screen('#reportPages', false);
    const uaScreenNo = await R.screen('#reportPages', true, true); // Word draws a chart box as a picture
    const uaOwner = await P.evaluate((id) => { const d = collectUtilityAuditData(id, null); return { campusEUI: d.campus.campusEUI, nb: (d.buildings || d.rows || []).length }; }, pid);
    const uaText = uaScreen.texts.join(' ');
    check(uaOwner.campusEUI == null || uaText.indexOf(String(Math.round(uaOwner.campusEUI * 10) / 10)) >= 0 || uaText.indexOf(uaOwner.campusEUI.toFixed(1)) >= 0, 'NUMBERS Utility Audit: the campus EUI of the owner function (' + (uaOwner.campusEUI == null ? 'none' : uaOwner.campusEUI.toFixed(1)) + ') is on the page');
    const uaNames = await P.evaluate(() => [rptReportFileName(window._currentReportData, '.docx')]);
    check(uaWord.name === uaNames[0] && /Utility Audit/.test(uaWord.name), 'OUTPUT Utility Audit Word file name = rptReportFileName: "' + uaWord.name + '"');
    const uwt = await c.docxText(uaWord.buf);
    const uaMiss = c.missingFigures(uaScreenNo.texts.join('\n'), uwt.text);
    check(uaMiss.length === 0, 'OUTPUT Utility Audit Word: every figure of the page is in the Word text (' + c.figures(uaScreenNo.texts.join('\n')).size + ')' + (uaMiss.length ? ' | missing: ' + uaMiss.join(' ') : ''));
    await closeOverlay(); // the overlay stays open after a download; the user closes it, then picks the next button
    let uaPdf;
    r = await u.act(async () => { uaPdf = await R.download('#udProjPanelContent button', 'Download PDF'); });
    u.expectNoChange('Utility Audit > Download PDF', r);
    const upt = await c.pdfText(uaPdf.buf);
    check(upt.pages === uaScreen.n && c.missingFigures(uaScreen.texts.join('\n'), upt.text).length === 0, 'OUTPUT Utility Audit PDF: ' + upt.pages + ' pages = ' + uaScreen.n + ', every figure of the page is in the PDF text');
    // the overlay of the Utility Audit is still open: Save it
    check(await u.visible('#reportOverlay'), 'the Utility Audit overlay is open after the download (Save is possible)');
    const uaE = await saveNow('utilityAudit', 'Utility Audit', '');
    note('Utility Audit entry: type ' + JSON.stringify(uaE.type) + ', period ' + JSON.stringify(uaE.period) + ', nameData ' + JSON.stringify(uaE.nameData));
    const hU = await hist();
    check(hU[0].nameData && hU[0].nameData._utilityAudit === true, 'saved Utility Audit entry carries its report-type flag (_utilityAudit) so the file name and exports follow the same branch');
    await closeOverlay();
    // its History row must have a name
    await R.openMeetings(pid);
    await P.click('#ptab-docs-body-' + pid + ' button:has-text("Report History")');
    await P.waitForSelector('#reportHistoryModal', { state: 'visible' });
    const uaRow = await P.evaluate(() => { const e = DB.get('en_report_history', [])[0]; const row = document.querySelector('#reportHistoryList > div'); return { owner: reportHistoryLabel(e), shown: row.children[0].children[0].textContent.trim() }; });
    check(/Utility Audit/.test(uaRow.shown) && uaRow.shown.indexOf(uaRow.owner) >= 0, 'the Utility Audit row of the History window has a name (shows "' + uaRow.shown + '")');
    await P.evaluate(() => { document.getElementById('reportHistoryModal').style.display = 'none'; });

    // ======================================================================= the 3-report cap
    console.log('[S13-B] Cap and Meetings > Reports');
    const beforeCap = await hist();
    const otherBefore = beforeCap.filter((x) => x.projectId !== String(pid));
    check(otherBefore.length === 1, 'before the cap test: the other project has ' + otherBefore.length + ' saved report');
    r = await makeA36('audit');
    await saveNow('audit', 'Audit Report (3rd of this project)');
    await closeOverlay();
    const h3 = await hist();
    check(h3.filter((x) => x.projectId === String(pid)).length === 3 && h3.length === 4, 'this project holds 3 saved reports, the other project 1 (' + h3.length + ' in all: no report is dropped yet)');
    r = await makeA36('audit');
    const e4 = await saveNow('audit', 'Audit Report (4th of this project)');
    const hCap = await hist();
    const mine = hCap.filter((x) => x.projectId === String(pid));
    check(mine.length === 3 && mine[0].id === e4.id && mine.every((x, i, a) => !i || Date.parse(a[i - 1].savedAt) >= Date.parse(x.savedAt)), 'cap per project: the 4th save keeps this project newest 3, newest first (' + mine.map((x) => x.type).join(', ') + ')');
    const droppedMine = h3.filter((x) => x.projectId === String(pid) && !hCap.some((y) => y.id === x.id));
    check(droppedMine.length === 1 && droppedMine[0].id === h3.filter((x) => x.projectId === String(pid)).slice(-1)[0].id, 'the entry that went is the oldest of this project (' + droppedMine.map((x) => x.type).join(', ') + ')');
    const otherAfter = hCap.filter((x) => x.projectId !== String(pid));
    check(otherAfter.length === 1 && JSON.stringify(otherAfter) === JSON.stringify(otherBefore), 'UNDO SCOPE cap: the other project report is still there, byte-equal');
    await closeOverlay();

    // Meetings > Reports pill: the same entries, with Open / Word / PDF / Delete
    await R.openMeetings(pid);
    await P.click('#ptab-docs-body-' + pid + ' button.ptpill:has-text("Reports")');
    await P.waitForTimeout(300);
    const mrows = await P.evaluate((id) => [...document.querySelectorAll('#mtg-list-' + id + ' .mtg-row')].map((d) => ({ txt: d.innerText.replace(/\s+/g, ' ').trim().slice(0, 80), btns: [...d.querySelectorAll('button')].map((b) => b.textContent.trim()).join('|') })), pid);
    const stored = (await hist()).filter((x) => String(x.projectId) === String(pid));
    check(mrows.length === stored.length && mrows.every((x) => x.btns === 'Open|Word|PDF|Delete'), 'NUMBERS Meetings > Reports lists ' + mrows.length + ' rows = ' + stored.length + ' stored reports of this project, each with Open, Word, PDF, Delete');
    // Delete from this list: the question, then only that entry goes, and no History window pops up
    const hb = await hist();
    R.dialogMode('dismiss');
    r = await u.act(async () => { await P.click('#mtg-list-' + pid + ' .mtg-row:nth-child(1) button:has-text("Delete")'); await P.waitForTimeout(400); });
    u.expectNoChange('Meetings > Reports > Delete, answer Cancel', r);
    R.dialogMode('accept');
    r = await u.act(async () => { await P.click('#mtg-list-' + pid + ' .mtg-row:nth-child(1) button:has-text("Delete")'); await P.waitForTimeout(600); });
    u.expectPaths('Meetings > Reports > Delete', r, [/^en_report_history /]);
    const ha = await hist();
    check(ha.length === hb.length - 1 && !ha.some((x) => x.id === hb[0].id) && ha.every((x) => JSON.stringify(x) === JSON.stringify(hb.find((y) => y.id === x.id))), 'UNDO SCOPE delete (Meetings list): only the first entry is gone, the others are byte-equal');
    const rowsAfter = await P.evaluate((id) => document.querySelectorAll('#mtg-list-' + id + ' .mtg-row').length, pid);
    check(rowsAfter === ha.filter((x) => String(x.projectId) === String(pid)).length, 'the list redraws with ' + rowsAfter + ' rows');
    defect(!(await u.visible('#reportHistoryModal')), 'a delete from the Meetings > Reports list opens no History window (it should only redraw this list)');
    await P.evaluate(() => { document.getElementById('reportHistoryModal').style.display = 'none'; });

    // ======================================================================= RELOAD
    console.log('[S13-B] Reload');
    const dumpBefore = await hist();
    await S.reload();
    await u.showApp();
    const dumpAfter = await hist();
    check(JSON.stringify(dumpBefore) === JSON.stringify(dumpAfter), 'RELOAD: Report History is as it was (' + dumpAfter.length + ' entries, byte-equal)');
    await R.openMeetings(pid);
    await P.click('#ptab-docs-body-' + pid + ' button:has-text("Report History")');
    await P.waitForSelector('#reportHistoryModal', { state: 'visible' });
    const rowsReload = await P.evaluate(() => document.querySelectorAll('#reportHistoryList > div').length);
    check(rowsReload === dumpAfter.filter((x) => String(x.projectId) === String(pid)).length, 'RELOAD: the History window shows ' + rowsReload + ' rows = the stored reports of this project');
    check(S.errors.length === 0 && S.pageErrors.length === 0, 'no console or page error in the whole run (' + S.errors.concat(S.pageErrors).slice(0, 2).join(' | ') + ')');
    note('requests to other hosts aborted by the harness: ' + S.blockedRequests.length);
  } finally {
    await S.close().catch(() => {});
    srv.close();
    openS = null;
  }
}

process.on('SIGTERM', async () => { try { if (openS) await openS.close(); } catch (e) {} process.exit(1); });
main().then(() => process.exit(h.done()), (e) => { console.log('FAIL: test crashed: ' + (e && e.stack || e)); h.done(); process.exit(1); });
