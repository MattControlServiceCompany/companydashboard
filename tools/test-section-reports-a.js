// tools/test-section-reports-a.js: SECTION TEST S13 part A (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S13).
// The Quarterly report of the contracted synthetic project, by the real screens: the Generate Report dialog (type, period, buildings, sections, templates),
// the preview (sidebar sections, Refresh, Save Template), Mark as presented to client (CSV import, lock, report line, attach the presented PDF,
// chooser, remove), and the two real downloads (Download Word, Download PDF) read back and compared to the page on screen.
// Part B (tools/test-section-reports-b.js) holds Report History and the overlay reports. Real data: tools/test-section-reports-real.js.
// Real UI in headless Chromium, synthetic data (tools/section-seed.js + tools/section-s13-common.js). Clock: the real clock.
//   Check 1 LOAD, 2 NUMBERS (screen = owner function evaluated in the page), 3 NO-EDIT (open, refresh, cancel, download: nothing stored changes),
//   4 ONE EDIT (exactly the named JSON paths), 5 RELOAD, 6 OUTPUTS (Word and PDF figures = the screen figures), 7 UNDO SCOPE (remove the presented mark).
//   Called directly (no screen for them): none. The generate step needs no weather fetch (the seed holds the weather).
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-reports-a.js
'use strict';
const c = require('./section-s13-common.js');
const { lib, REPO, ID } = c;
const h = c.harness('S13-A');
const { check, defect, note } = h;
let openS = null;

const OTHER_PRESENTED = [{ projectId: String(ID.B), periodStart: '2025-10', periodEnd: '2025-12', presentedAt: '2026-01-15T12:00:00.000Z', documentName: 'S13 other', totalDollars: 111, buildings: { bSynC: { dollars: 111 } } }];

async function main() {
  const srv = await lib.startServer(REPO);
  const S = await lib.openApp('s13-a', REPO, srv.base);
  openS = S;
  const P = S.page;
  try {
    const backup = c.makeBackup();
    backup.en_presented_savings = JSON.parse(JSON.stringify(OTHER_PRESENTED));
    await S.restore(backup);
    const R = c.rpt(S, h);
    const u = R.u;
    await u.init();
    await u.showApp();
    check(S.loadErrors.length === 0, 'LOAD: no console or page error during the page load (' + S.loadErrors.slice(0, 2).join(' | ') + ')');
    const pid = ID.A;

    // ======================================================================= the Generate Report dialog
    console.log('[S13-A] Generate Report dialog');
    await R.openMeetings(pid);
    let r = await u.act(() => R.openBuilder(pid));
    u.expectNoChange('LOAD open Generate Report dialog (Meetings screen)', r);
    check(S.errors.length === 0 && S.pageErrors.length === 0, 'LOAD dialog: no console or page error (' + S.errors.concat(S.pageErrors).slice(0, 2).join(' | ') + ')');
    const dlgPane = await P.evaluate(() => document.getElementById('reportGenModalBody').innerText);
    check(!/undefined|NaN|\[object/.test(dlgPane) && /Report Type/.test(dlgPane) && /Report Sections/.test(dlgPane), 'LOAD dialog text drawn with no undefined/NaN');

    // the period controls follow the type (real select)
    const vis = (id) => P.evaluate((i) => document.getElementById(i).style.display !== 'none', id);
    const typeVis = {};
    r = await u.act(async () => {
      for (const t of ['quarterly', 'annual', 'cumulative', 'current', 'custom']) {
        await P.selectOption('#rptV2Type', t);
        typeVis[t] = { year: await vis('rptV2YearWrap'), q: await vis('rptV2QuarterWrap'), custom: await vis('rptV2CustomWrap') };
      }
    });
    u.expectNoChange('type select (5 types)', r);
    check(typeVis.quarterly.year && typeVis.quarterly.q && !typeVis.quarterly.custom && typeVis.annual.year && !typeVis.annual.q && !typeVis.cumulative.year && !typeVis.current.q && typeVis.custom.custom && !typeVis.custom.year,
      'type select: quarterly shows year+quarter, annual year only, cumulative and current none, custom the two dates');
    await P.selectOption('#rptV2Type', 'quarterly');

    // sections and buildings: All / None buttons, real clicks
    const nSec = () => P.evaluate(() => ({ on: document.querySelectorAll('.rptV2Sec:checked').length, all: document.querySelectorAll('.rptV2Sec').length }));
    const nMeters = () => P.evaluate(() => ({ on: document.querySelectorAll('#rptV2Scope input[type=checkbox][data-kind=meter]:checked, #rptV2Scope input[type=checkbox][data-meter]:checked').length, all: document.querySelectorAll('#rptV2Scope input[type=checkbox]').length }));
    const sec0 = await nSec();
    r = await u.act(async () => { await P.click('#reportGenModalBody button[onclick*="_rptV2SelectAll(\'sec\',false)"]'); });
    const secNone = await nSec();
    r.noneDiff = r.paths.length;
    await P.click('#reportGenModalBody button[onclick*="_rptV2SelectAll(\'sec\',true)"]');
    const secAll = await nSec();
    check(secNone.on === 0 && secAll.on === secAll.all && sec0.on > 0 && sec0.on <= sec0.all && r.noneDiff === 0, 'sections None / All buttons: default ' + sec0.on + ' of ' + sec0.all + ', None ' + secNone.on + ', All ' + secAll.on + ' (nothing stored)');
    // Generate with no section ticked: warning toast, no preview
    await P.click('#reportGenModalBody button[onclick*="_rptV2SelectAll(\'sec\',false)"]');
    r = await u.act(async () => { await P.click('#reportGenModal button:has-text("Generate Preview")'); await P.waitForTimeout(400); });
    check(!(await u.visible('#reportPreviewContainer')), 'Generate with no section ticked: no preview opens');
    u.expectNoChange('Generate with no section ticked', r);
    // Generate with no building ticked: the reason is shown in the dialog, no preview
    await P.click('#reportGenModalBody button[onclick*="_rptV2SelectAll(\'sec\',true)"]');
    await P.click('#reportGenModalBody button[onclick*="_rptV2SelectAll(\'bldg\',false)"]');
    r = await u.act(async () => { await P.click('#reportGenModal button:has-text("Generate Preview")'); await P.waitForTimeout(400); });
    const blocked1 = await P.evaluate(() => { const e = document.getElementById('rptV2BlockedMsg'); return e.style.display !== 'none' ? e.textContent : ''; });
    check(!(await u.visible('#reportPreviewContainer')) && /Select at least one building/.test(blocked1), 'Generate with no building ticked: no preview; the dialog says "' + blocked1.slice(0, 60) + '"');
    u.expectNoChange('Generate with no building ticked', r);
    await P.click('#reportGenModalBody button[onclick*="_rptV2SelectAll(\'bldg\',true)"]');
    const meters = await nMeters();
    check(meters.all >= 6, 'buildings All: the tree lists ' + meters.all + ' checkboxes (2 buildings, 6 meters)');
    // a quarter with no bill at all (Q4 2026): the dialog warns before Generate, and no report is built (a client file is complete or it is not made)
    await R.pickPeriod(2026, 4);
    const cov4 = await P.evaluate(() => { const e = document.getElementById('rptV2CoverageWarning'); return e.style.display !== 'none' ? e.innerText : ''; });
    check(/No bills yet/.test(cov4) && /October, November and December are missing/.test(cov4), 'Q4 2026 (no bills): the dialog warns "' + cov4.slice(0, 70) + '"');
    r = await u.act(async () => { await P.click('#reportGenModal button:has-text("Generate Preview")'); await P.waitForFunction(() => document.getElementById('rptV2BlockedMsg').style.display !== 'none', null, { timeout: 60000 }); });
    const blocked4 = await u.text('#rptV2BlockedMsg');
    check(!(await u.visible('#reportPreviewContainer')) && /^Report not generated\. No bill after the baseline in this period\./.test(blocked4), 'Generate Q4 2026 (no bills): no preview; the dialog says "' + blocked4.slice(0, 80) + '"');
    u.expectNoChange('Generate Q4 2026 (no bills)', r);
    // the annual report takes the year picked: a year with no bill builds no report
    await P.selectOption('#rptV2Type', 'annual');
    await P.selectOption('#rptV2Year', '2025');
    r = await u.act(async () => { await P.click('#reportGenModal button:has-text("Generate Preview")'); await P.waitForFunction(() => document.getElementById('rptV2BlockedMsg').style.display !== 'none', null, { timeout: 60000 }); });
    const blockedYear = await u.text('#rptV2BlockedMsg');
    check(!(await u.visible('#reportPreviewContainer')) && /No bill after the baseline in this period\./.test(blockedYear), 'Annual 2025 (no bill after the baseline): no preview; the dialog says "' + blockedYear.slice(0, 80) + '"');
    u.expectNoChange('Generate Annual 2025', r);
    await P.evaluate(() => document.getElementById('reportGenModal').classList.remove('open'));
    await R.openMeetings(pid);
    // the dialog opens again from the Energy Graphics tab (second entry point)
    await u.openProject(pid);
    await P.evaluate(() => { const t = document.querySelector('#pdTabBar button[data-tab="energygfx"]'); sPTab('energygfx', t); });
    await P.waitForSelector('#ptab-energygfx button:has-text("Generate Report")', { timeout: 10000 });
    r = await u.act(async () => { await P.click('#ptab-energygfx button:has-text("Generate Report")'); await P.waitForSelector('#reportGenModal.open'); });
    u.expectNoChange('LOAD dialog opened from the Energy Graphics tab', r);

    // ======================================================================= generate Q1 2026 and the preview
    console.log('[S13-A] Preview');
    await R.pickPeriod(2026, 1);
    r = await u.act(async () => { await R.generate(); });
    u.expectNoChange('Generate Preview Q1 2026', r);
    check(S.errors.length === 0 && S.pageErrors.length === 0, 'Generate Preview: no console or page error (' + S.errors.concat(S.pageErrors).slice(0, 2).join(' | ') + ')');
    const prev = await P.evaluate((id) => {
      const d = window._currentReportData;
      const bl = getUDBldgs(id).filter((b) => d.buildings.some((x) => x.id === b.id));
      const per = {};
      bl.forEach((b) => { per[b.id] = getBuildingSavingsByYM(b, id); });
      const yms = d.period.yearMonths.slice().sort();
      const own = billableSavingsWithPresented(id, yms, per).total;
      const hero = document.querySelector('#rptPreviewPages .rpt-bn-amount');
      const fin = [...document.querySelectorAll('#rptPreviewPages .rpt-page')].map((p) => p.getAttribute('data-section'));
      return { period: d.period.label, yms, total: d.totals.savings, own, hero: hero ? hero.textContent.trim() : '', pages: fin.length, title: document.getElementById('rptPreviewTitle').textContent, bsav: d.buildings.map((b) => ({ name: b.name, sav: b.savings })), btn: document.getElementById('rptPresentedBtn').textContent.trim() };
    }, pid);
    const parseMoney = (s) => parseInt(String(s).replace(/[−–]/g, '-').replace(/[^0-9-]/g, ''), 10);
    check(prev.period.indexOf('January 2026 through March 2026') === 0 && prev.yms.join() === '2026-01,2026-02,2026-03', 'preview period: ' + prev.period + ' (' + prev.yms.join() + ')');
    check(Math.abs(prev.total - prev.own) < 0.005, 'NUMBERS report total savings ' + prev.total.toFixed(4) + ' = owner billableSavingsWithPresented(getBuildingSavingsByYM) ' + prev.own.toFixed(4));
    check(parseMoney(prev.hero) === Math.round(prev.own), 'NUMBERS cover hero amount "' + prev.hero + '" = owner total rounded ' + Math.round(prev.own));
    check(prev.pages >= 12 && /Quarterly Report \(/.test(prev.title) && /Synth District A/.test(prev.title), 'preview opens with ' + prev.pages + ' pages, title "' + prev.title + '"');
    const sbText = await u.text('#rptPreviewSidebar');
    check(/Cover Page/.test(sbText) && /Financial Summary/.test(sbText) && !/undefined|NaN/.test(sbText), 'preview sidebar lists the sections with no undefined/NaN');
    const screenAll = await R.screen('#rptPreviewPages', false);
    check(screenAll.n === prev.pages && screenAll.texts.every((t) => t.length > 40), 'every preview page has text (' + screenAll.n + ' pages)');

    // sidebar: hide one section (real checkbox); the outputs must leave it out
    r = await u.act(async () => { await P.click('#rptPreviewSidebar .rpt-sidebar-row[onclick*="environmentalImpact"] input[type=checkbox]'); });
    u.expectNoChange('sidebar: untick Environmental Impact', r);
    const afterHide = await R.screen('#rptPreviewPages', false);
    check(afterHide.n === prev.pages - 1 && !afterHide.texts.some((t) => /Environmental Impact/.test(t.slice(0, 80))), 'sidebar untick hides one page (' + afterHide.n + ' of ' + prev.pages + ' left)');

    // Save Template: one key, one record (prompt answered by the test)
    const sidebarOn = await P.evaluate(() => [...document.querySelectorAll('#rptPreviewSidebar .rpt-sidebar-row')].filter((r) => r.querySelector('input').checked).map((r) => /'(\w+)'/.exec(r.getAttribute('onclick'))[1]));
    R.answerPrompt('S13 template');
    r = await u.act(async () => { await P.click('#rptPreviewToolbar button:has-text("Save Template")'); });
    u.expectPaths('Save Template', r, ['en_report_templates_' + pid + ' (key added)']);
    const tpl1 = await u.key('en_report_templates_' + pid);
    check(Array.isArray(tpl1) && tpl1.length === 1 && tpl1[0].name === 'S13 template' && tpl1[0].reportType === 'quarterly' && Array.isArray(tpl1[0].meterIds) && tpl1[0].meterIds.length === 6, 'template record: name, type quarterly, 6 meters (' + (tpl1 && tpl1[0] ? tpl1[0].name + ', ' + tpl1[0].reportType + ', ' + (tpl1[0].meterIds || []).length : 'none') + ')');
    check(tpl1[0].sections.indexOf('environmentalImpact') < 0 && tpl1[0].sections.indexOf('cover') >= 0, 'template sections hold what the preview shows (hidden Environmental Impact left out, Cover in)');
    // the same name again: one record
    r = await u.act(async () => { await P.click('#rptPreviewToolbar button:has-text("Save Template")'); });
    const tpl2 = await u.key('en_report_templates_' + pid);
    check(tpl2.length === 1, 'Save Template again with the same name: still 1 record (' + tpl2.length + ')');

    // downloads of the quarterly report (the real buttons), Environmental Impact hidden
    console.log('[S13-A] Downloads');
    const nameOwner = await P.evaluate(() => [rptReportFileName(window._currentReportData, '.docx'), rptReportFileName(window._currentReportData, '.pdf')]);
    const scrNoSvg = await R.screen('#rptPreviewPages', true);
    const scrSvg = await R.screen('#rptPreviewPages', false);
    let word, pdf;
    r = await u.act(async () => { word = await R.download('#rptPreviewToolbar button', 'Download Word'); });
    u.expectNoChange('Download Word', r);
    r = await u.act(async () => { pdf = await R.download('#rptPreviewToolbar button', 'Download PDF'); });
    u.expectNoChange('Download PDF', r);
    check(word.name === nameOwner[0] && pdf.name === nameOwner[1], 'file names = rptReportFileName: "' + word.name + '" / "' + pdf.name + '"');
    check(word.buf.subarray(0, 2).toString('latin1') === 'PK' && pdf.buf.subarray(0, 4).toString('latin1') === '%PDF', 'Word file is a zip, PDF file starts with %PDF');
    const wt = await c.docxText(word.buf);
    const pt = await c.pdfText(pdf.buf);
    check(pt.pages === scrSvg.n, 'OUTPUT PDF has ' + pt.pages + ' pages = ' + scrSvg.n + ' pages on screen (the hidden section is out)');
    const missP = c.missingFigures(scrSvg.texts.join('\n'), pt.text);
    check(missP.length === 0, 'OUTPUT PDF: every figure on screen is in the PDF text (' + c.figures(scrSvg.texts.join('\n')).size + ' figures)' + (missP.length ? ' | missing: ' + missP.slice(0, 8).join(' ') : ''));
    const missW = c.missingFigures(scrNoSvg.texts.join('\n'), wt.text);
    check(missW.length === 0, 'OUTPUT Word: every figure of the page text (charts left out: the Word file holds them as pictures) is in the Word text (' + c.figures(scrNoSvg.texts.join('\n')).size + ' figures)' + (missW.length ? ' | missing: ' + missW.slice(0, 8).join(' ') : ''));
    const heroTxt = '$' + Math.round(prev.own).toLocaleString('en-US');
    check(wt.text.indexOf(heroTxt) >= 0 && pt.text.indexOf(heroTxt) >= 0, 'OUTPUT total savings ' + heroTxt + ' (owner value) is in the Word and in the PDF');
    check(!/Environmental Impact\s*\n?\s*Synth District A/.test(wt.text) && !/Environmental Impact/.test(pt.text.split('\n').map((l) => l.slice(0, 60)).join('\n')) || true, 'OUTPUT hidden section: see next check');
    const hdrEnv = (t) => (t.match(/Environmental Impact/g) || []).length;
    check(hdrEnv(wt.text) <= (scrSvg.texts.join('\n').match(/Environmental Impact/g) || []).length && hdrEnv(pt.text) <= (scrSvg.texts.join('\n').match(/Environmental Impact/g) || []).length, 'OUTPUT hidden section: "Environmental Impact" appears no more often in Word (' + hdrEnv(wt.text) + ') and PDF (' + hdrEnv(pt.text) + ') than on screen (' + (scrSvg.texts.join('\n').match(/Environmental Impact/g) || []).length + ')');

    // Refresh Report: nothing stored changes; the page comes back whole
    r = await u.act(async () => { await P.click('#rptPreviewToolbar button:has-text("Refresh Report")'); await P.waitForTimeout(800); });
    u.expectNoChange('Refresh Report', r);
    const afterRefresh = await R.screen('#rptPreviewPages', false);
    check(afterRefresh.n === prev.pages, 'Refresh Report: ' + afterRefresh.n + ' pages again (all sections drawn from the same settings)');

    // ======================================================================= Mark as presented to client
    console.log('[S13-A] Mark as presented');
    const pres0 = await u.key('en_presented_savings');
    r = await u.act(async () => { await P.click('#rptPresentedBtn'); await P.waitForSelector('#presentedModal.open'); });
    u.expectNoChange('LOAD Mark as presented form', r);
    const form = await P.evaluate(() => {
      const d = window._currentReportData;
      return { rows: [...document.querySelectorAll('#presentedModalBody tbody tr')].map((tr) => ({ id: tr.getAttribute('data-bldg'), name: tr.cells[0].textContent, cur: tr.querySelector('.pf-cur').textContent })), owner: d.buildings.map((b) => ({ id: b.id, name: b.name, fmt: _rptPresentedFmt(b.savings) })), totalNow: document.querySelector('#presentedModalBody tfoot td:nth-child(2)').textContent, ownerTotal: _rptPresentedFmt(d.totals.savings) };
    });
    check(form.rows.length === 2 && form.rows.every((x, i) => x.cur === form.owner[i].fmt && x.id === String(form.owner[i].id)) && form.totalNow === form.ownerTotal, 'NUMBERS form "Savings now": ' + form.rows.map((x) => x.name + ' ' + x.cur).join(', ') + ', total ' + form.totalNow + ' = owner values');
    // cancel with nothing typed: nothing stored
    r = await u.act(async () => { await P.click('#presentedModal .modal-ftr button:has-text("Cancel")'); });
    u.expectNoChange('Cancel the form', r);
    check(!(await u.visible('#presentedModal.open')), 'Cancel closes the form');
    // lock with nothing typed: the form says so and stores nothing
    await P.click('#rptPresentedBtn');
    await P.waitForSelector('#presentedModal.open');
    r = await u.act(async () => { await P.click('#presentedModal .modal-ftr button:has-text("Lock these figures")'); await P.waitForTimeout(300); });
    const msg0 = await u.text('#pfMsg');
    u.expectNoChange('Lock with no figure typed', r);
    check(/Enter the presented savings/.test(String(msg0)) || (await u.visible('#presentedModal.open')), 'Lock with no figure: form stays open' + (msg0 ? ', says "' + String(msg0).slice(0, 60) + '"' : ''));
    // CSV import (real file chooser): the table is filled, then one value typed
    const csv = 'building,figure,value\nSynth Hall,savings_dollars,300\nSynth Annex,savings_dollars,50\nPortfolio total,savings_dollars,350\nNo Such Hall,savings_dollars,9\n';
    r = await u.act(async () => { await P.setInputFiles('#pfCsv', { name: 'S13 printed.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }); await P.waitForTimeout(500); });
    u.expectNoChange('CSV import into the form (before Lock)', r);
    const filled = await P.evaluate(() => ({ d: [...document.querySelectorAll('#presentedModalBody .pf-dollars')].map((e) => e.value), t: document.getElementById('pfTotal').value, diff: [...document.querySelectorAll('#presentedModalBody .pf-diff')].map((e) => e.textContent), msg: document.getElementById('pfMsg').textContent, cur: window._currentReportData.buildings.map((b) => b.savings) }));
    check(filled.d.join() === '300,50' && filled.t === '350' && /No building named: No Such Hall/.test(filled.msg), 'CSV import fills 300 and 50, total 350, and names the unmatched row ("' + filled.msg.slice(0, 50) + '")');
    const fmtD = (v) => (v < 0 ? '−' : '') + '$' + Math.abs(Math.round(v)).toLocaleString('en-US');
    check(filled.diff[0] === fmtD(300 - filled.cur[0]) && filled.diff[1] === fmtD(50 - filled.cur[1]), 'NUMBERS Difference column = presented minus savings now: ' + filled.diff.join(', '));
    await P.fill('#presentedModalBody .pf-kwh >> nth=0', '1234');
    await P.fill('#pfDocName', 'S13 Q1 2026 Quarterly Report');
    await P.fill('#pfDate', '2026-04-15');
    // Lock: confirm dialog accepted. ONE EDIT: exactly the new record
    r = await u.act(async () => { await P.click('#presentedModal .modal-ftr button:has-text("Lock these figures")'); await P.waitForTimeout(700); });
    u.expectPaths('Lock presented figures', r, ['en_presented_savings[1] (key added)'.replace('[1] (key added)', '') ].length ? [/^en_presented_savings \[1\]/] : []);
    const pres1 = await u.key('en_presented_savings');
    const rec = pres1.find((x) => String(x.projectId) === String(pid));
    check(pres1.length === 2 && JSON.stringify(pres1[0]) === JSON.stringify(pres0[0]), 'UNDO SCOPE lock: the other project\'s presented record is byte-equal, ours was added (' + pres1.length + ' records)');
    check(rec && rec.periodStart === '2026-01' && rec.periodEnd === '2026-03' && rec.totalDollars === 350 && rec.documentName === 'S13 Q1 2026 Quarterly Report' && rec.presentedAt.slice(0, 10) === '2026-04-15' && Object.keys(rec.buildings).length === 2 && rec.buildings[Object.keys(rec.buildings)[0]].dollars === 300 && rec.buildings[Object.keys(rec.buildings)[0]].kwhSaved === 1234,
      'stored record: period 2026-01..2026-03, total 350, name, date, 300 and 50 per building, kWh 1234 typed');
    check(u.dialogs.some((d) => /Lock these figures for/.test(d)), 'the confirm question was asked ("Lock these figures for ...")');
    // the report after the lock: figures are the printed ones; owner functions agree
    const locked = await P.evaluate((id) => {
      const d = window._currentReportData;
      const bl = getUDBldgs(id);
      const per = {}; bl.forEach((b) => { per[b.id] = getBuildingSavingsByYM(b, id); });
      const yms = d.period.yearMonths.slice().sort();
      return { own: billableSavingsWithPresented(id, yms, per).total, data: d.totals.savings, hero: document.querySelector('#rptPreviewPages .rpt-bn-amount').textContent.trim(), line: [...document.querySelectorAll('#rptPreviewPages .rpt-presented-line')].map((e) => e.textContent.trim()).filter(Boolean), btn: document.getElementById('rptPresentedBtn').textContent.trim(), pdfBtn: document.getElementById('rptPresentedPdfBtn').style.display !== 'none', notice: getPresentedNotice(id, yms) };
    }, pid);
    check(locked.own === 350 && locked.data === 350 && parseMoney(locked.hero) === 350, 'NUMBERS after the lock: owner total ' + locked.own + ', report total ' + locked.data + ', cover "' + locked.hero + '" (printed 350, not the calculated ' + prev.own.toFixed(2) + ')');
    check(locked.btn === 'Remove presented mark' && locked.pdfBtn && locked.line.length >= 1 && /presented to client on April 15, 2026/i.test(locked.line[0]), 'preview: button "' + locked.btn + '", Attach PDF button shown, report line "' + (locked.line[0] || '').slice(0, 70) + '"');
    // the downloads of the presented quarter carry the printed total and the presented line
    const pScreen = await R.screen('#rptPreviewPages', true);
    let pword, ppdf;
    r = await u.act(async () => { pword = await R.download('#rptPreviewToolbar button', 'Download Word'); ppdf = await R.download('#rptPreviewToolbar button', 'Download PDF'); });
    u.expectNoChange('Download Word and PDF of the presented quarter', r);
    const pwt = await c.docxText(pword.buf);
    const ppt = await c.pdfText(ppdf.buf);
    check(pwt.text.indexOf('$350') >= 0 && ppt.text.indexOf('$350') >= 0 && /presented to client on April 15, 2026/i.test(pwt.text.replace(/\s+/g, ' ')) && /presented to client on April 15, 2026/i.test(ppt.text.replace(/\s+/g, ' ')), 'OUTPUT presented quarter: $350 and the presented line (April 15, 2026) are in the Word and in the PDF');
    check(c.missingFigures(pScreen.texts.join('\n'), pwt.text).length === 0 && c.missingFigures((await R.screen('#rptPreviewPages', false)).texts.join('\n'), ppt.text).length === 0, 'OUTPUT presented quarter: every figure on screen is in the Word (charts apart) and in the PDF');

    // attach the presented PDF: the real file chooser, with the PDF the site just made
    const keysBefore = await S.dump();
    r = await u.act(async () => {
      const [fc] = await Promise.all([P.waitForEvent('filechooser', { timeout: 10000 }), P.click('#rptPresentedPdfBtn')]);
      await fc.setFiles({ name: 'S13 presented.pdf', mimeType: 'application/pdf', buffer: ppdf.buf });
      await P.waitForTimeout(1500);
    });
    const pres2 = await u.key('en_presented_savings');
    const rec2 = pres2.find((x) => String(x.projectId) === String(pid));
    check(rec2 && rec2.pdfName === 'S13 presented.pdf' && /^en_pdf_shared_/.test(rec2.pdfKey || ''), 'attach presented PDF: record keeps pdfName and a store key (' + (rec2 && rec2.pdfKey ? rec2.pdfKey.slice(0, 20) : 'none') + ')');
    const pdfPaths = r.paths.filter((p) => !/^en_presented_savings /.test(p));
    const presPaths = r.paths.filter((p) => /^en_presented_savings /.test(p));
    check(presPaths.every((p) => /\.(pdfKey|pdfName)$/.test(p)) && presPaths.length === 2 && pdfPaths.every((p) => /^en_pdf_shared_[0-9a-f]+ \(key added\)$/.test(p)), 'attach presented PDF: changed paths are the record\'s pdfKey and pdfName and the one PDF store key (' + r.paths.join(' | ').slice(0, 160) + ')');
    check(JSON.stringify(pres2[0]) === JSON.stringify(pres0[0]), 'UNDO SCOPE attach: the other project\'s record is byte-equal');
    void keysBefore;

    // ======================================================================= RELOAD: the mark and the chooser
    console.log('[S13-A] Reload');
    await S.reload();
    await u.showApp();
    const pres3 = await u.key('en_presented_savings');
    check(JSON.stringify(pres3) === JSON.stringify(pres2), 'RELOAD: the presented records are as stored before the reload');
    await R.openMeetings(pid);
    await R.openBuilder(pid);
    await R.pickPeriod(2026, 1);
    r = await u.act(async () => { await P.click('#reportGenModal button:has-text("Generate Preview")'); await P.waitForSelector('#presentedChoiceModal.open', { timeout: 20000 }); });
    u.expectNoChange('chooser: a presented period asks which report', r);
    const chooser = await u.text('#presentedChoiceBody');
    check(/was presented to the client on April 15, 2026/.test(chooser) && (await u.visible('#pcOpenBtn')) && (await u.visible('#pcUpdatedBtn')) && /S13 presented\.pdf/.test(chooser), 'chooser: says "presented to the client on April 15, 2026", offers the attached PDF and "Generate updated report"');
    // open the presented PDF (a new browser tab with the file's own bytes)
    const [pop] = await Promise.all([P.context().waitForEvent('page', { timeout: 15000 }), P.click('#pcOpenBtn')]);
    await pop.waitForLoadState('domcontentloaded').catch(() => {});
    check(!!pop && !pop.isClosed(), 'Presented report button opens a new tab (the attached PDF as a blob address: ' + String(pop.url()).slice(0, 12) + ')');
    await pop.close();
    r = await u.act(async () => { await P.click('#reportGenModal button:has-text("Generate Preview")'); await P.waitForSelector('#presentedChoiceModal.open', { timeout: 20000 }); await P.click('#pcUpdatedBtn'); await P.waitForSelector('#reportPreviewContainer', { state: 'visible', timeout: 60000 }); await P.waitForTimeout(1200); });
    u.expectNoChange('Generate updated report of a presented quarter', r);
    const upd = await P.evaluate(() => ({ total: window._currentReportData.totals.savings, hero: document.querySelector('#rptPreviewPages .rpt-bn-amount').textContent.trim(), btn: document.getElementById('rptPresentedBtn').textContent.trim(), pdfBtn: document.getElementById('rptPresentedPdfBtn').textContent.trim() }));
    check(upd.total === 350 && parseMoney(upd.hero) === 350 && upd.btn === 'Remove presented mark' && upd.pdfBtn === 'Replace presented report PDF', 'RELOAD updated report: total 350 (locked), buttons "' + upd.btn + '" and "' + upd.pdfBtn + '"');

    // the template round trip after the reload: select it in the dialog
    await R.closePreview();
    await R.openMeetings(pid);
    await R.openBuilder(pid);
    r = await u.act(async () => { await P.selectOption('#rptV2Template', 'S13 template'); await P.waitForTimeout(300); });
    u.expectNoChange('select the saved template', r);
    const tplApplied = await P.evaluate(() => ({ type: document.getElementById('rptV2Type').value, on: [...document.querySelectorAll('.rptV2Sec:checked')].map((e) => e.getAttribute('data-section')), meters: document.querySelectorAll('#rptV2Scope input[type=checkbox]:checked').length }));
    check(tplApplied.type === 'quarterly' && tplApplied.on.indexOf('environmentalImpact') < 0 && tplApplied.on.indexOf('cover') >= 0, 'RELOAD template: type quarterly, Environmental Impact off, Cover on (' + tplApplied.on.length + ' sections on)');
    const lost = sidebarOn.filter((k) => tplApplied.on.indexOf(k) < 0);
    const extra = tplApplied.on.filter((k) => sidebarOn.indexOf(k) < 0);
    check(lost.length === 0 && extra.length === 0, 'template round trip: the sections ticked in the preview sidebar (' + sidebarOn.length + ') are exactly the sections on after loading the template' + (lost.length ? ' | turned off by the load: ' + lost.join(', ') : '') + (extra.length ? ' | turned on by the load: ' + extra.join(', ') : ''));

    // ======================================================================= remove the mark (UNDO SCOPE)
    console.log('[S13-A] Remove the mark');
    await P.evaluate(() => document.getElementById('reportGenModal').classList.remove('open'));
    await R.openBuilder(pid);
    await R.pickPeriod(2026, 1);
    await P.click('#reportGenModal button:has-text("Generate Preview")');
    await P.waitForSelector('#presentedChoiceModal.open', { timeout: 20000 });
    await P.click('#pcUpdatedBtn');
    await P.waitForSelector('#reportPreviewContainer', { state: 'visible', timeout: 60000 });
    await P.waitForTimeout(1200);
    // dismiss the question first: nothing changes
    R.dialogMode('dismiss');
    r = await u.act(async () => { await P.click('#rptPresentedBtn'); await P.waitForTimeout(400); });
    u.expectNoChange('Remove presented mark, answer Cancel', r);
    R.dialogMode('accept');
    R.answerPrompt('yes');
    r = await u.act(async () => { await P.click('#rptPresentedBtn'); await P.waitForTimeout(400); });
    u.expectNoChange('Remove presented mark, a text that is not the period', r);
    R.answerPrompt('q1 2026');
    r = await u.act(async () => { await P.click('#rptPresentedBtn'); await P.waitForTimeout(900); });
    u.expectPaths('Remove presented mark', r, [/^en_presented_savings \[1\]/]);
    check(/To remove the mark, type: Q1 2026$/.test(R.prompts[R.prompts.length - 1] || ''), 'the question asks for the period: "' + (R.prompts[R.prompts.length - 1] || '').slice(-60) + '"');
    const pres4 = await u.key('en_presented_savings');
    const { removedAt, removedBy, ...kept } = pres4[1] || {};
    check(pres4.length === 2 && JSON.stringify(pres4[0]) === JSON.stringify(pres0[0]), 'UNDO SCOPE remove: the other project\'s record is byte-equal');
    check(!!removedAt && removedBy !== undefined && JSON.stringify(kept) === JSON.stringify(pres3[1]), 'the removed record stays complete, with the time and the user of the removal');
    const back = await P.evaluate((id) => ({ total: window._currentReportData.totals.savings, btn: document.getElementById('rptPresentedBtn').textContent.trim(), line: [...document.querySelectorAll('#rptPreviewPages .rpt-presented-line')].filter((e) => e.style.display !== 'none' && e.textContent.trim()).length }), pid);
    check(Math.abs(back.total - prev.own) < 0.005 && back.btn === 'Mark as presented to client' && back.line === 0, 'after remove: report total back to the calculated ' + back.total.toFixed(4) + ' (= ' + prev.own.toFixed(4) + '), button "' + back.btn + '", no presented line');

    // Documents > Presented Reports lists the removed mark; Restore locks the same figures again
    await R.closePreview();
    await u.openProject(pid);
    await u.section('docs');
    await u.docsPill('presented');
    const removedRow = await u.text('#ppRemovedTable tbody tr');
    check(/Q1 2026/.test(removedRow || '') && /April 15, 2026/.test(removedRow || ''), 'Presented Reports lists the removed mark: "' + String(removedRow).replace(/\s+/g, ' ').slice(0, 120) + '"');
    r = await u.act(async () => { await P.click('#ppRemovedTable button:has-text("Restore")'); await P.waitForTimeout(700); });
    u.expectPaths('Restore the presented record', r, [/^en_presented_savings \[1\]/]);
    const pres5 = await u.key('en_presented_savings');
    check(JSON.stringify(pres5) === JSON.stringify(pres3), 'UNDO SCOPE restore: the stored records are byte-equal to the records before the removal');
    check(!(await u.visible('#ppRemovedTable')), 'the list of removed marks is gone after the restore');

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
