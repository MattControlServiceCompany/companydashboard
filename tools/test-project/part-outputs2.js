// tools/test-project/part-outputs2.js: parts "outputs2", "outputs3" and "outputs4" of tools/verify-test-project.js. Generate Report types (annual, cumulative, current period, custom range) with their
// Word and PDF files, Mark as presented (frozen figures), the Cost Estimate workbook (all options), the Monthly Estimated Savings workbook, the HVAC Load Estimate
// (page, Excel, Word, PDF), the Energy Savings measures page, and the Baseline + Savings Report (page, PDF, Word, Excel).
// Every output is made through the real buttons of the page; the real file is read back and compared with the known answers (answers.json made by answers.py from the seed,
// and tools/test-project/answers-outputs.js). This file does not read app/, computations/ or lib/ files. The first half is tools/test-project/part-outputs.js.
// One gate test may run 240 s, so the features are in three parts: "outputs2" (this file), "outputs3" and "outputs4" (part-outputs3.js and part-outputs4.js call runFeatures).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const answers = require('./answers-outputs.js');
const { checkWorkbook } = require('../xlsx-formula-check.js');
const { layoutProblems } = require('../report-layout-check.js');
const { helpers } = require('./part-outputs.js');
const { feature, readXlsx, downloadsOf, sleep, near } = helpers;

function layer(backup) {
  require('./part-audit.js').layer(backup);
}

const FEATURES_OF_PART = {
  outputs2: ['report.annual', 'report.board-summary', 'report.custom'],
  outputs3: ['report.cumulative', 'report.current', 'report.mark-presented'],
  outputs4: ['export.savings-workbook', 'export.monthly-savings-xlsx', 'calculators.hvac-load', 'energy-savings.measures', 'report.baseline-savings', 'report.projected-savings-xlsx'],
};

async function runFeatures(context, partName) {
  const wanted = FEATURES_OF_PART[partName];
  const step = async (stepContext, id, check) => {
    if (!Object.values(FEATURES_OF_PART).flat().includes(id)) throw new Error(id + ' is in no part of FEATURES_OF_PART');
    if (wanted.includes(id)) await feature(stepContext, id, check);
  };
  const { S, page, backup, c13, PID, OUT, squash, hygiene, build, answer, known, hasAny } = context;
  const dir = path.join(OUT, '2026-12-23-' + partName);
  fs.mkdirSync(dir, { recursive: true });
  const dump = (name, data) => fs.writeFileSync(path.join(dir, name), Buffer.isBuffer(data) ? data : typeof data === 'string' ? data : JSON.stringify(data, null, 1));
  const ui = c13.ui(S, { check() {} });
  const R = c13.rpt(S, { check() {} });
  const { util } = answers.parts(backup);
  const answerBackup = context.answerSeed(backup); // the known answers are made from this one
  const B1 = 'Test Building 1', B2 = 'Test Building 2';
  const usdStrings = (value) => { const body = '$' + answers.withCommas(Math.abs(value), 0); return value < 0 ? ['-' + body, '\u2212' + body, '(' + body + ')'] : [body]; };

  // ---- the second small case: the same project with the one missing bill present, so the year and every quarter can be made. Its known answers: answers.py on that seed. ----
  const completeBackup = build.buildTestProject({ fillMissingBill: true });
  layer(completeBackup);
  const answerComplete = context.answerSeed(completeBackup);
  const seedCompleteFile = path.join(dir, 'seed-complete.json');
  const answersCompleteFile = path.join(dir, 'answers-complete.json');
  fs.writeFileSync(seedCompleteFile, JSON.stringify(answerComplete));
  const py = spawnSync('python', ['-I', path.join(__dirname, 'answers.py'), seedCompleteFile, answersCompleteFile], { encoding: 'utf8' });
  if (py.status !== 0) throw new Error('answers.py failed on the complete seed: ' + (py.stderr || py.stdout).slice(0, 200));
  const knownComplete = JSON.parse(fs.readFileSync(answersCompleteFile, 'utf8'));
  const completeAnswer = (id) => knownComplete.answers.find((a) => a.id === id);
  const quarterIds = ['Q1', 'Q2', 'Q3', 'Q4'];
  // Rule (REG S3b): a quarter below baseline bills $0 at project level; the yearly figure = the sum of the floored quarters; building figures are NET (sum of the quarters).
  const yearProject = quarterIds.reduce((s, q) => s + completeAnswer('sav.' + q + '.project').value, 0);
  const yearBuilding = (name) => quarterIds.reduce((s, q) => s + completeAnswer('sav.' + q + '.' + name).value, 0);
  const yearCommodity = (name) => quarterIds.reduce((s, q) => s + completeAnswer('sav.' + q + '.' + name).value, 0);
  dump('known-year.json', { yearProject, b1: yearBuilding(B1), b2: yearBuilding(B2), electric: yearCommodity('Electric'), gas: yearCommodity('Gas'), propane: yearCommodity('Propane') });

  await S.restore(backup);
  await S.takeWrites();
  await ui.init();
  await ui.showApp();

  const setDate = (selector, value) => page.evaluate(([sel, v]) => { const el = document.querySelector(sel); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, [selector, value]);
  // NEGATIVE CONTROL of the layout check: one table is made wider than its page and one heading is moved onto the text under it. The check must then name both.
  const plantLayoutDefects = (selector) => {
    const table = document.querySelector(selector + ' .rpt-body table');
    table.style.setProperty('width', '900px', 'important');
    const title = document.querySelector(selector + ' .rpt-pg-title');
    title.innerHTML = '<span style="position:absolute;left:60px;top:12px">Planted heading</span><span style="position:absolute;left:60px;top:12px">Planted second</span>';
  };
  // open the Generate Report window, choose the type and the period, press Generate Preview; returns the blocked message or the texts of the three outputs
  const makeReport = async (label, type, setup, options) => {
    await R.openMeetings(PID);
    await R.openBuilder(PID);
    await page.selectOption('#rptV2Type', type);
    await sleep(300);
    if (setup) await setup();
    await page.click('#reportGenModal button:has-text("Generate Preview")');
    await sleep(1600);
    const blocked = await page.evaluate(() => { const e = document.getElementById('rptV2BlockedMsg'); return e && e.style.display !== 'none' ? e.innerText : ''; });
    const open = await page.evaluate(() => { const e = document.getElementById('reportPreviewContainer'); return !!e && getComputedStyle(e).display !== 'none'; });
    if (!open) { await page.evaluate(() => document.getElementById('reportGenModal').classList.remove('open')); return { blocked, open: false }; }
    const screen = await R.screen('#rptPreviewPages', false);
    const preview = squash(screen.texts.join('\n'));
    const out = { blocked, open: true, preview };
    out.layout = await page.evaluate(layoutProblems, '#rptPreviewPages');
    if (!(options && options.noFiles)) {
      const word = await R.download('#rptPreviewToolbar button', 'Download Word');
      const pdf = await R.download('#rptPreviewToolbar button', 'Download PDF');
      dump(label + '.docx', word.buf); dump(label + '.pdf', pdf.buf);
      out.word = squash((await c13.docxText(word.buf)).text);
      const pdfRead = await c13.pdfText(pdf.buf);
      out.pdf = squash(pdfRead.text);
      out.pageProblems = c13.pageNumberProblems(pdfRead);
      dump(label + '-preview.txt', preview); dump(label + '-word.txt', out.word); dump(label + '-pdf.txt', out.pdf);
    }
    if (options && options.layoutControl) out.layoutControl = await page.evaluate(plantLayoutDefects, '#rptPreviewPages').then(() => page.evaluate(layoutProblems, '#rptPreviewPages'));
    await R.closePreview();
    return out;
  };
  // a chart axis starts at $0 and has more ticks after it: that is not a $0 amount
  const isChartAxis = (x) => /\$0 amount/.test(x) && /\$0 (\$[0-9,.]+k? ){3}/.test(x);
  const textsOf = (made) => [['preview', made.preview], ['Word', made.word], ['PDF', made.pdf]].filter(([, t]) => t != null);
  const mustHave = (made, strings, what, problems) => textsOf(made).forEach(([kind, text]) => { if (!hasAny(text, strings)) problems.push(kind + ' lacks ' + what + ' ' + strings[0]); });
  const cleanFiles = (label, made, problems) => {
    problems.push(...(made.pageProblems || []));
    problems.push(...(made.layout || []).map((x) => 'layout ' + x));
    textsOf(made).filter(([kind]) => kind !== 'preview').forEach(([kind, text]) => hygiene(label + ' ' + kind, text).filter((x) => !isChartAxis(x)).forEach((x) => problems.push(kind + ' hygiene: ' + x)));
  };

  // ======================= the blocked reports (the planted missing bill of May 2026) =======================
  const blockedProblems = [];
  const blockedReport = (id, label, type, setup) => (wanted.includes(id) ? makeReport(label, type, setup, { noFiles: true }) : null); // null: another part makes this report
  const annualBlocked = await blockedReport('report.annual', 'annual-blocked', 'annual', () => page.selectOption('#rptV2Year', '2026'));
  if (annualBlocked && (annualBlocked.open || !/bill/i.test(annualBlocked.blocked))) blockedProblems.push('the annual report 2026 was built although the G2 bill of May 2026 is missing (message: "' + annualBlocked.blocked + '")');
  else if (annualBlocked && !/Gas Test Building 2 2026-05/.test(annualBlocked.blocked)) blockedProblems.push('the annual blocked message does not name the bill: "' + annualBlocked.blocked.slice(0, 160) + '"');
  const customBlocked = await blockedReport('report.custom', 'custom-blocked', 'custom', async () => { await setDate('#rptV2StartDate', '2026-01-01'); await setDate('#rptV2EndDate', '2026-06-30'); });
  if (customBlocked && (customBlocked.open || !/bill/i.test(customBlocked.blocked))) blockedProblems.push('the custom report January to June 2026 was built although a bill is missing (message: "' + customBlocked.blocked + '")');
  const cumulativeBlocked = await blockedReport('report.cumulative', 'cumulative-blocked', 'cumulative', null);
  const currentBlocked = await blockedReport('report.current', 'current-blocked', 'current', null);
  dump('blocked-messages.json', { annual: annualBlocked, custom: customBlocked, cumulative: cumulativeBlocked, current: currentBlocked });

  // ---- switch to the second small case ----
  await S.restore(completeBackup);
  await S.takeWrites();
  await ui.init();
  await ui.showApp();

  // ======================= report.annual =======================
  let annualMade = null; // read again by report.board-summary
  await step(context, 'report.annual', async () => {
    const problems = blockedProblems.filter((p) => /annual/i.test(p));
    const made = await makeReport('annual-2026', 'annual', () => page.selectOption('#rptV2Year', '2026'), { layoutControl: true });
    annualMade = made;
    if (!made.open) return { ok: false, detail: 'annual 2026 on the complete seed did not open: "' + made.blocked + '" ; ' + problems.join(' ; ') };
    mustHave(made, usdStrings(yearProject), 'the yearly billed savings (sum of the floored quarters)', problems);
    mustHave(made, usdStrings(yearBuilding(B1)), 'the yearly savings of ' + B1, problems);
    mustHave(made, usdStrings(yearBuilding(B2)), 'the yearly savings of ' + B2, problems);
    ['Electric', 'Gas', 'Propane'].forEach((commodity) => mustHave(made, usdStrings(yearCommodity(commodity)), 'the yearly ' + commodity + ' savings', problems));
    cleanFiles('annual', made, problems);
    if (!made.layoutControl.some((x) => /past the margin/.test(x)) || !made.layoutControl.some((x) => /Planted/.test(x))) problems.push('the layout check did not see the two planted defects: ' + made.layoutControl.join(' | ').slice(0, 200));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : 'blocked with the named bill on the base seed; on the complete seed: yearly billed savings ' + usdStrings(yearProject)[0] + ', ' + B1 + ' ' + usdStrings(yearBuilding(B1))[0] + ', ' + B2 + ' ' + usdStrings(yearBuilding(B2))[0] + ' and the three commodities are in the preview, Word and PDF' };
  });

  // ======================= report.board-summary: the first page of the annual report =======================
  // Rule (REG S3b): the period savings of an annual report = the sum of the billed (floored) quarters. The target = the annual savings of the one selected measure (answer measures.annual).
  await step(context, 'report.board-summary', async () => {
    const problems = [];
    const target = context.answer('measures.annual').strings[0];
    [['preview', annualMade && annualMade.preview], ['PDF', annualMade && annualMade.pdf]].forEach(([kind, text]) => {
      const page1 = String(text || '').split(/Page 2 of/)[0];
      if (!page1.includes('Annual Savings Target Progress')) problems.push(kind + ' page 1 has no savings target progress');
      if (!page1.includes('January 2026 through December 2026')) problems.push(kind + ' page 1 lacks the period');
      if (!usdStrings(yearProject).some((usd) => page1.includes(usd)) || !page1.includes('vs annual target of ' + target)) problems.push(kind + ' page 1 lacks "' + usdStrings(yearProject)[0] + ' vs annual target of ' + target + '"');
      ['$0', '$500', '$1,000', '$1,500', '$2,000'].forEach((tick) => { if (!page1.includes(tick)) problems.push(kind + ' page 1 chart lacks the axis value ' + tick); });
    });
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : 'page 1 of the annual report 2026: the period, ' + usdStrings(yearProject)[0] + ' against the annual target of ' + target + ', and a chart axis in round steps, in the preview and the PDF' };
  });

  // ======================= report.cumulative and report.current =======================
  // Rule (CODE-NOTE app/report-engine.js collectReportData: a report type other than quarterly with no report date keeps every post-baseline month with a bill): "Cumulative (Post-Baseline)"
  // and "Current Period" cover every month after the baseline that has a bill: here January to December 2026, the same figures as the year.
  for (const [id, type, labelWord] of [['report.cumulative', 'cumulative', 'Cumulative'], ['report.current', 'current', 'Current Period']]) {
    await step(context, id, async () => {
      const problems = blockedProblems.filter((p) => new RegExp(type, 'i').test(p));
      const base = type === 'cumulative' ? cumulativeBlocked : currentBlocked;
      if (base.open || !/bill/i.test(base.blocked)) problems.push(type + ' report on the base seed was built although a bill is missing (message "' + base.blocked + '")');
      const made = await makeReport(type + '-report', type);
      if (!made.open) return { ok: false, detail: type + ' on the complete seed did not open: "' + made.blocked + '" ; ' + problems.join(' ; ') };
      mustHave(made, usdStrings(yearProject), 'the billed savings of all post-baseline months', problems);
      mustHave(made, usdStrings(yearBuilding(B1)), 'the savings of ' + B1, problems);
      mustHave(made, usdStrings(yearBuilding(B2)), 'the savings of ' + B2, problems);
      if (!made.preview.includes('January 2026 through December 2026')) problems.push('the preview period is not "January 2026 through December 2026"');
      cleanFiles(type, made, problems);
      return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : labelWord + ': blocked on the base seed; on the complete seed all post-baseline months (January to December 2026) show billed savings ' + usdStrings(yearProject)[0] + ' and the building figures in the preview, Word and PDF' };
    });
  }

  // ======================= report.custom: January to March 2026 = the same months as Q1 =======================
  await step(context, 'report.custom', async () => {
    const problems = blockedProblems.filter((p) => /custom/i.test(p));
    const made = await makeReport('custom-q1', 'custom', async () => { await setDate('#rptV2StartDate', '2026-01-01'); await setDate('#rptV2EndDate', '2026-03-31'); });
    if (!made.open) return { ok: false, detail: 'custom January to March 2026 did not open: "' + made.blocked + '" ; ' + problems.join(' ; ') };
    const want = ['sav.Q1.Test Building 1', 'sav.Q1.Test Building 2', 'sav.Q1.project', 'sav.Q1.Electric', 'sav.Q1.Gas', 'sav.Q1.Propane'].map((id) => completeAnswer(id));
    want.forEach((a) => mustHave(made, a.strings, a.id, problems));
    if (!made.preview.includes('January 2026 through March 2026')) problems.push('the preview period is not "January 2026 through March 2026"');
    cleanFiles('custom', made, problems);
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : 'a range January to March 2026 shows the Q1 figures (' + want.map((a) => a.strings[0]).join(', ') + ') in the preview, Word and PDF; January to June is blocked with the named bill' };
  });

  // ======================= report.mark-presented =======================
  await step(context, 'report.mark-presented', async () => {
    const problems = [];
    await R.openMeetings(PID);
    await R.openBuilder(PID);
    await R.pickPeriod(2026, 1);
    await R.generate();
    const sc0 = await R.screen('#rptPreviewPages', false);
    const before = squash(sc0.texts.join('\n'));
    const typed = answers.PRESENTED;
    await page.click('#rptPresentedBtn');
    await page.waitForSelector('#presentedModal.open', { timeout: 10000 });
    await page.fill('#pfDocName', typed.documentName);
    for (const name of Object.keys(typed.buildings)) {
      const row = page.locator('#presentedModalBody tbody tr').filter({ hasText: name }).first();
      await row.locator('input.pf-dollars').fill(String(typed.buildings[name]));
    }
    await page.fill('#pfTotal', String(typed.total));
    await page.click('#presentedModal button[onclick*="_rptConfirmPresentedForm"]');
    await sleep(2000);
    const stored = await ui.key('en_presented_savings');
    dump('presented-stored.json', stored);
    if (!stored || !stored.length) problems.push('no presented record stored');
    // the "presented on" date defaults to today: the stored date must be the calendar date of the user (local time), not the date in UTC
    const todayLocal = await page.evaluate(() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
    const storedLocal = stored && stored[0] ? await page.evaluate((iso) => { const d = new Date(iso); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }, stored[0].presentedAt) : '';
    if (storedLocal !== todayLocal) problems.push('the default presented date is ' + storedLocal + ' but the date of the user is ' + todayLocal + ' (the default is taken in UTC)');
    const afterScreen = await R.screen('#rptPreviewPages', false);
    const after = squash(afterScreen.texts.join('\n'));
    dump('presented-preview.txt', after);
    ['$1,234', '$567', '$1,801'].forEach((figure) => { if (!after.includes(figure)) problems.push('the preview after Mark as presented lacks the typed figure ' + figure); });
    if (!/presented to client/i.test(after)) problems.push('the preview lacks the presented-figures line');
    // the typed figures reach the files
    const word = await R.download('#rptPreviewToolbar button', 'Download Word');
    const pdf = await R.download('#rptPreviewToolbar button', 'Download PDF');
    dump('presented-q1.docx', word.buf); dump('presented-q1.pdf', pdf.buf);
    const wt = squash((await c13.docxText(word.buf)).text), pt = squash((await c13.pdfText(pdf.buf)).text);
    [['Word', wt], ['PDF', pt]].forEach(([kind, text]) => ['$1,234', '$567', '$1,801'].forEach((figure) => { if (!text.includes(figure)) problems.push(kind + ' lacks the presented figure ' + figure); }));
    // the figures are frozen: a bill changes (Test Building 1 electric, January 2026, +400 kWh), the report is made again, the presented figures stay
    await R.closePreview();
    await page.evaluate((key) => { const store = DB.get(key, null); const meter = store.buildings[0].meters.find((m) => m.id === 'mTpElec1'); const bill = meter.bills.find((b) => b.start === '2026-01-01'); bill.kwh += 400; bill.kwhCost = Math.round((bill.kwh * 0.06) * 100) / 100; DB.set(key, store); }, 'en_utility_' + build.CUSTOMER_ID);
    await ui.quiet(700);
    await S.reload(); await ui.showApp();
    await R.openMeetings(PID);
    await R.openBuilder(PID);
    await R.pickPeriod(2026, 1);
    // a presented period asks first: "Generate updated report" makes the report with the presented figures kept
    await page.click('#reportGenModal button:has-text("Generate Preview")');
    await page.waitForSelector('#pcUpdatedBtn', { state: 'visible', timeout: 30000 });
    await page.click('#pcUpdatedBtn');
    await page.waitForSelector('#reportPreviewContainer', { state: 'visible', timeout: 60000 });
    await sleep(1500);
    const frozen = squash((await R.screen('#rptPreviewPages', false)).texts.join('\n'));
    ['$1,234', '$567', '$1,801'].forEach((figure) => { if (!frozen.includes(figure)) problems.push('after a bill changed, the Q1 report lost the presented figure ' + figure); });
    // remove the mark: the calculated figures come back (they include the changed January bill, so only the structure is checked: the typed figures are gone)
    R.answerPrompt('Q1 2026');
    await page.click('#rptPresentedBtn');
    await sleep(1800);
    const removed = squash((await R.screen('#rptPreviewPages', false)).texts.join('\n'));
    if (removed.includes('$1,234') || removed.includes('$1,801')) problems.push('after Remove presented mark the typed figures are still in the report');
    const storedAfter = await ui.key('en_presented_savings');
    if (!storedAfter || storedAfter.length !== 1 || !storedAfter[0].removedAt || storedAfter[0].totalDollars !== typed.total) problems.push('Remove presented mark must keep the record as removed, with its figures');
    await R.closePreview();
    // the test changed one bill: the complete seed is loaded again for the next checks
    await S.restore(completeBackup);
    await S.takeWrites();
    await ui.init();
    await ui.showApp();
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : 'Q1 2026 marked as presented with typed figures $1,234 / $567 / $1,801: the preview, Word and PDF print them; a changed January bill leaves them unchanged; Remove presented mark deletes the record and the typed figures leave the report' };
  });

  // ======================= export.savings-workbook (Cost Estimate workbook, three options) =======================
  await step(context, 'export.savings-workbook', async () => {
    const problems = [];
    const auditAnswers = require('./answers-audit.js').compute(completeBackup, PID);
    await page.evaluate((id) => { openDetail(id); }, PID);
    await sleep(500);
    await page.evaluate(() => { const r = projTabResolve('estimate'); sPTab(r.tab, null, 'estimate'); });
    await sleep(1500);
    const file = await R.download('button[onclick^="pricingExportExcel"]', 'Export');
    dump('estimate.xlsx', file.buf);
    const sheets = await readXlsx(file.buf);
    const prefixes = { compliance: 'Compliance', recommended: 'Recommended', 'full-scope': 'Full Scope' };
    Object.keys(prefixes).forEach((tier) => {
      const want = auditAnswers.options[tier];
      const dash = sheets[prefixes[tier] + ' Dash'];
      if (!dash) { problems.push(prefixes[tier] + ' Dash sheet is missing'); return; }
      if (dash.G18 !== want.chain.labor || dash.N26 !== want.chain.direct || dash.N29 !== want.chain.total) problems.push(prefixes[tier] + ' labor ' + dash.G18 + ' / direct ' + dash.N26 + ' / total ' + dash.N29 + ', known ' + want.chain.labor + ' / ' + want.chain.direct + ' / ' + want.chain.total);
    });
    const again = await checkWorkbook(file.buf);
    if (again.wrong.length) problems.push(again.wrong.length + ' of ' + again.checked + ' formulas give another number than the file shows: ' + again.wrong[0]);
    hygiene('estimate workbook', JSON.stringify(sheets)).forEach((x) => problems.push('hygiene: ' + x));
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : 'the workbook has the three option Dash sheets; labor, direct cost and total of each equal the known pricing chain' };
  });

  // ======================= export.monthly-savings-xlsx (Energy Savings tab) =======================
  await step(context, 'export.monthly-savings-xlsx', async () => {
    const problems = [];
    await page.evaluate((id) => { openDetail(id); }, PID);
    await sleep(500);
    await page.evaluate(() => { const b = document.querySelector('#pdTabBar button[data-tab="savings"]'); b && b.click(); });
    await sleep(2000);
    const buttons = page.locator('button[onclick^="svDownloadMonthlySavings"]').filter({ visible: true });
    const count = await buttons.count();
    if (!count) {
      const text = squash(await page.evaluate(() => document.getElementById('projDetailContent').innerText)).slice(0, 400);
      dump('energy-savings-tab.txt', text);
      return { ok: false, detail: 'no "Download Monthly Estimated Savings (Excel)" button on the Energy Savings tab (page text starts: ' + text.slice(0, 160) + ')' };
    }
    const files = [];
    for (let i = 0; i < count; i++) { const got = await downloadsOf(page, () => buttons.nth(i).click(), 1500); if (got[0]) files.push(got[0]); }
    const results = [];
    const seedParts = answers.parts(answerComplete);
    const knownMonthly = answers.monthlySavings(answerComplete);
    const pageText = squash(await page.evaluate(() => document.getElementById('projDetailContent').innerText));
    const seedUse = (buildingName, commodity) => {
      const found = seedParts.meters.find((entry) => entry.building.name === buildingName && entry.meter.commodity === commodity);
      const byMonth = new Array(12).fill(0);
      found.meter.bills.filter((bill) => bill.start.slice(0, 4) === '2026').forEach((bill) => { byMonth[Number(bill.start.slice(5, 7)) - 1] = answers.num(commodity === 'Electric' ? bill.kwh : bill.therms); });
      return byMonth;
    };
    const monthColumns = 'CDEFGHIJKLMN'.split('');
    for (const file of files) {
      dump('monthly-' + file.name.replace(/[^A-Za-z0-9.]+/g, '-'), file.buf);
      const sheets = await readXlsx(file.buf);
      const inputs = sheets.Inputs || {}, savings = sheets.Savings || {};
      const rowOf = (sheet, labelA, labelB) => { const hit = Object.keys(sheet).find((address) => address[0] === 'A' && sheet[address] === labelA && (!labelB || sheet['B' + address.slice(1)] === labelB)); return hit ? hit.slice(1) : null; };
      // the use of the 12 months the estimate reads is typed from the utility bills: it must equal the seed bills of 2026
      [['Test Building 1', 'Electric', 'kWh used'], ['Test Building 1', 'Gas', 'Therms used'], ['Test Building 2', 'Electric', 'kWh used'], ['Test Building 2', 'Gas', 'Therms used']].forEach(([building, commodity, item]) => {
        const row = rowOf(inputs, building, item);
        if (!row) { problems.push(file.name + ': no row "' + building + '" "' + item + '" on the Inputs sheet'); return; }
        const want = seedUse(building, commodity);
        const got = monthColumns.map((column) => inputs[column + row]);
        if (got.some((value, index) => Math.round(value) !== Math.round(want[index]))) problems.push(file.name + ': ' + building + ' ' + item + ' by month ' + got.join('/') + ', seed bills ' + want.join('/'));
      });
      // each measure of the option by month, the total, the utility cost and the projected cost: the known answers (answers-outputs.js monthlySavings)
      const tier = Object.keys(knownMonthly.options).find((name) => file.name.replace(/[^A-Za-z]+/g, '-').includes(name));
      if (!tier) { problems.push(file.name + ': the file name has no known option'); continue; }
      const labels = knownMonthly.options[tier];
      const add = (lists) => lists.reduce((sum, list) => sum.map((v, i) => v + list[i]), new Array(12).fill(0));
      const total = add(labels.map((label) => knownMonthly.dollars[label]));
      const cost = knownMonthly.cost;
      const knownRows = labels.map((label) => [label, knownMonthly.dollars[label]]).concat([['Total Estimated Savings', total], ['Utility Cost (2026 bills)', cost], ['Projected Utility Cost', cost.map((v, i) => v - total[i])]]);
      knownRows.forEach(([label, months]) => {
        const row = rowOf(savings, label);
        if (!row) { problems.push(file.name + ': no row "' + label + '" on the Savings sheet'); return; }
        const want = months.concat([months.reduce((x, y) => x + y, 0)], [0, 3, 6, 9].map((from) => months.slice(from, from + 3).reduce((x, y) => x + y, 0)));
        const got = monthColumns.concat(['O', 'Q', 'R', 'S', 'T']).map((column) => savings[column + row]);
        const off = got.findIndex((value, i) => typeof value !== 'number' || !near(value, want[i], 0.005));
        if (off > -1) problems.push(file.name + ': ' + label + ' cell ' + (off + 1) + ' = ' + got[off] + ', known ' + want[off].toFixed(2));
      });
      const firstRow = Number(rowOf(savings, labels[0])), overlapRow = Number(rowOf(savings, 'Overlap of measures (each end use counts once)'));
      if (overlapRow - firstRow !== labels.length) problems.push(file.name + ': ' + (overlapRow - firstRow) + ' measure rows, known ' + labels.length + ' (' + labels.join(', ') + ')');
      const again = await checkWorkbook(file.buf);
      if (again.wrong.length) problems.push(file.name + ': ' + again.wrong.length + ' of ' + again.checked + ' formulas give another number than the file shows: ' + again.wrong[0]);
      if (!pageText.includes(answers.withCommas(total.reduce((x, y) => x + y, 0), 0))) problems.push('the tab lacks the yearly total ' + answers.withCommas(total.reduce((x, y) => x + y, 0), 0) + ' of ' + tier);
      results.push({ name: file.name, sheets: Object.keys(sheets) });
    }
    dump('monthly-results.json', results);
    if (files.length !== 2) problems.push(files.length + ' files, known 2 (Recommended and Full Scope)');
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 5).join(' ; ') : 'Recommended and Full Scope: each measure, the total, the utility cost and the projected cost of the 12 months, the year and the quarters equal the known answers; every formula gives the number the file shows; the tab shows the same yearly totals' };
  });

  // ======================= calculators.hvac-load =======================
  await step(context, 'calculators.hvac-load', async () => {
    const problems = [];
    const inputs = answers.HVAC_INPUTS;
    await page.evaluate((id) => { openDetail(id); }, PID);
    await sleep(500);
    await page.evaluate(() => { const b = document.querySelector('#pdTabBar button[data-tab="hvacload"]'); b && b.click(); });
    await sleep(1500);
    await page.evaluate(([pid, bid]) => _hvlSelectBldg(pid, bid), [PID, util.buildings[0].id]);
    await sleep(800);
    await page.locator('.hvl-method-btn').filter({ hasText: 'Nameplate' }).first().click();
    await sleep(800);
    for (const field of Object.keys(inputs)) {
      const selector = '#hvl-n-' + field + '-' + PID;
      if (!(await page.locator(selector).count())) { problems.push('no input ' + selector); continue; }
      await setDate(selector, String(inputs[field]));
    }
    await sleep(1000);
    const resultsText = squash(await page.evaluate((pid) => document.getElementById('hvl-results-' + pid).innerText, PID));
    dump('hvac-results.txt', resultsText);
    const kwhBilled = Object.values(answers.baselineByMonth(answerBackup, 'mTpElec1')).reduce((s, v) => s + v, 0);
    // the gas total holds the natural gas and the propane of the building in therms, and the labels name both
    const sumOf = (meterId) => Object.values(answers.baselineByMonth(answerBackup, meterId)).reduce((s, v) => s + v, 0);
    const thermsBilled = sumOf('mTpGas1') + sumOf('mTpProp1') * answers.PROPANE_THERMS_PER_GALLON;
    const want = answers.hvacNameplate(inputs, kwhBilled, thermsBilled);
    dump('hvac-known.json', want);
    const fmt = (v) => Math.round(v).toLocaleString('en-US');
    // electricity: the split of the 12 baseline kWh follows the typed nameplate figures (cooling = tons x kW per ton x hours = 20,000 kWh; other = typed 20,000 kWh): 50 / 50
    [want.hvacKwh, want.nonHvacKwh].forEach((v) => { if (!resultsText.includes(fmt(v))) problems.push('the results lack ' + fmt(v) + ' kWh'); });
    if (!resultsText.includes('HVAC 50.0%')) problems.push('the results lack the electric share HVAC 50.0%');
    // gas: the share follows the typed figures (heating = MBH x hours / efficiency = 6,250 therms; other = typed 3,125): 66.7 %
    if (!resultsText.includes('HVAC 66.7%')) problems.push('the results lack the gas share HVAC 66.7%');
    // the monthly table has to add up to the summary: the Cooling kWh and Non-HVAC kWh annual values equal the summary split
    const annualOf = (label) => { const m = new RegExp(label + '((?: [0-9,.]+){12}) ([0-9,.]+)').exec(resultsText); return m ? Number(m[2].replace(/,/g, '')) : null; };
    const coolingAnnual = annualOf('Cooling kWh'), otherAnnual = annualOf('Non-HVAC kWh');
    if (coolingAnnual !== Math.round(want.hvacKwh) || otherAnnual !== Math.round(want.nonHvacKwh)) problems.push('the Monthly Breakdown annual Cooling kWh ' + fmt(coolingAnnual) + ' and Non-HVAC kWh ' + fmt(otherAnnual) + ' differ from the Summary split ' + fmt(want.hvacKwh) + ' / ' + fmt(want.nonHvacKwh));
    const gasCard = /NATURAL GAS AND PROPANE THERMS PER YEAR ([0-9,]+)/i.exec(resultsText);
    const gasTotalOnPage = gasCard && Number(gasCard[1].replace(/,/g, ''));
    if (gasTotalOnPage !== Math.round(thermsBilled)) problems.push('NATURAL GAS AND PROPANE THERMS PER YEAR on the page is ' + (gasCard ? gasCard[1] : 'not there') + ', known ' + fmt(thermsBilled) + ' (the 12 baseline gas bills + the baseline propane gallons x 0.91452)');
    const xlsx = (await downloadsOf(page, () => page.locator('button[onclick^="hvacLoadExportXlsx"]').first().click(), 1500))[0];
    const word = (await downloadsOf(page, () => page.locator('button[onclick^="hvacLoadExportWord"]').first().click(), 2500))[0];
    const pdf = (await downloadsOf(page, () => page.locator('button[onclick^="hvacLoadExportPdf"]').first().click(), 2500))[0];
    if (!xlsx || !word || !pdf) return { ok: false, detail: 'a download is missing: Excel ' + !!xlsx + ', Word ' + !!word + ', PDF ' + !!pdf + ' ; ' + problems.join(' ; ') };
    dump('hvac.xlsx', xlsx.buf); dump('hvac.docx', word.buf); dump('hvac.pdf', pdf.buf);
    const sheets = await readXlsx(xlsx.buf);
    const summary = sheets.Summary || {};
    const summaryRow = (label) => Object.keys(summary).filter((k) => summary[k] === label).map((k) => k.slice(1))[0];
    const eRow = summaryRow('Electricity (kWh)'), gRow = summaryRow('Natural Gas and Propane (Therms)');
    if (!eRow || Math.round(summary['B' + eRow]) !== Math.round(want.hvacKwh) || Math.round(summary['C' + eRow]) !== Math.round(want.nonHvacKwh)) problems.push('Excel Electricity row ' + summary['B' + eRow] + ' / ' + summary['C' + eRow] + ', known ' + Math.round(want.hvacKwh) + ' / ' + Math.round(want.nonHvacKwh));
    if (!gRow || Math.abs(summary['B' + gRow] / (summary['B' + gRow] + summary['C' + gRow]) - want.gasPct) > 0.001) problems.push('Excel Natural Gas row ' + summary['B' + gRow] + ' / ' + summary['C' + gRow] + ': the heating share is not ' + (want.gasPct * 100).toFixed(1) + '%');
    const pdfRead = await c13.pdfText(pdf.buf);
    problems.push(...c13.pageNumberProblems(pdfRead));
    const wt = squash((await c13.docxText(word.buf)).text), pt = squash(pdfRead.text);
    dump('hvac-word.txt', wt); dump('hvac-pdf.txt', pt);
    if (!wt.includes(fmt(want.hvacKwh)) || !wt.includes(fmt(want.nonHvacKwh))) problems.push('Word lacks ' + fmt(want.hvacKwh) + ' / ' + fmt(want.nonHvacKwh) + ' kWh');
    [fmt(want.hvacKwh), fmt(want.nonHvacKwh), fmt(want.hvacTherms), fmt(want.nonHvacTherms), 'Natural Gas and Propane (Therms)'].forEach((text) => [['PDF', pt], ['Word', wt]].forEach(([kind, all]) => { if (!all.includes(text)) problems.push(kind + ' lacks ' + text); }));
    if (pdf.buf.length > 3 * 1048576) problems.push('the PDF is ' + (pdf.buf.length / 1048576).toFixed(1) + ' MB, known: under 3 MB');
    hygiene('hvac PDF', pt).forEach((x) => problems.push('PDF hygiene: ' + x));
    hygiene('hvac Word', wt).forEach((x) => problems.push('Word hygiene: ' + x));
    hygiene('hvac xlsx', JSON.stringify(sheets)).forEach((x) => problems.push('Excel hygiene: ' + x));
    return { ok: problems.filter((x) => !/^NOTE/.test(x)).length === 0, detail: problems.length ? problems.slice(0, 6).join(' ; ') : 'Nameplate method (typed ' + inputs.coolTons + ' tons, ' + inputs.heatMBH + ' MBH): heating and cooling electricity ' + fmt(want.hvacKwh) + ' kWh, other ' + fmt(want.nonHvacKwh) + ', gas share 66.7% equal the known split on the page, in Excel, Word and PDF' };
  });

  // ======================= energy-savings.measures =======================
  await step(context, 'energy-savings.measures', async () => {
    const problems = [];
    await page.evaluate((id) => { openDetail(id); }, PID);
    await sleep(500);
    await page.evaluate(() => { const b = document.querySelector('#pdTabBar button[data-tab="savings"]'); b && b.click(); });
    await sleep(2000);
    const text = squash(await page.evaluate(() => document.getElementById('projDetailContent').innerText));
    dump('energy-savings-tab.txt', text);
    const annual = answer('measures.annual'), payback = answer('measures.payback');
    if (!hasAny(text, annual.strings)) problems.push('the tab lacks the annual savings ' + annual.strings[0]);
    if (!hasAny(text, payback.strings.concat(['6 yr', '6.0 yr']))) problems.push('the tab lacks the payback ' + payback.strings[0] + ' years');
    if (!text.includes('Test Building 1') || !text.includes('$1,040') || !text.includes('$960')) problems.push('the tab lacks the building name or the two dollar lines of the measure ($1,040, $960)');
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'the Energy Savings tab shows the annual savings ' + annual.strings[0] + ' and payback ' + payback.strings[0] + ' years of the one measure' };
  });

  // ======================= report.baseline-savings and report.projected-savings-xlsx (Baseline + Savings Report of Test Building 1) =======================
  // Known answers: the baseline-year bills of the meters (seed): the monthly use of electric and gas and their totals; the quantities and dollars of each setpoint option
  // (answers-outputs.js setpointOptions, the method that the report prints).
  const baselineKwh = answers.baselineByMonth(answerBackup, 'mTpElec1'), baselineTherms = answers.baselineByMonth(answerBackup, 'mTpGas1');
  const reportBasisInputs = { curOccHeat: 70, curOccCool: 74, pctPerDegF: 4, occHeatSharePct: 38, occCoolSharePct: 90, zonesTotal: 10, zonesActive: 8, unoccNetTherms: 500, demandFloorKw: 0, clientSharePct: 70 };
  const reportRates = { kwhSummer: 0.06, kwhWinter: 0.06, kwSummer: 8.5, kwWinter: 8.5, gasSummer: 0.8, gasWinter: 0.8 };
  const reportOptions = [{ letter: 'A', heatSP: 68, coolSP: 76 }, { letter: 'B', heatSP: 66, coolSP: 78 }, { letter: 'C', heatSP: 65, coolSP: 79 }];
  const knownOptions = answers.setpointOptions(answerBackup, reportBasisInputs, reportRates, reportOptions).options;
  let reportTexts = null;
  await step(context, 'report.baseline-savings', async () => {
    const problems = [];
    await page.evaluate(() => sv('utility', document.querySelector('.s-item[onclick*="\'utility\'"]')));
    await sleep(500);
    await page.evaluate((id) => udSelectProj(id), PID);
    await sleep(500);
    await page.evaluate((id) => udSelectBldg(id), util.buildings[0].id);
    await sleep(900);
    const button = page.locator('button').filter({ hasText: 'Baseline + Savings Report' }).first();
    if (!(await button.isVisible())) return { ok: false, detail: 'the button "Baseline + Savings Report" is not visible on the building page of a building with a 12-month baseline' };
    await button.click();
    await page.waitForSelector('#wd-inputs-modal', { timeout: 10000 });
    // the form: the basis fields, the seasonal rates and the two options are typed through the real inputs
    const fill = async (labelStart, value) => {
      const field = page.locator('#wd-inputs-modal .sv-rate-field').filter({ hasText: labelStart }).first();
      if (!(await field.count())) { problems.push('no input labelled "' + labelStart + '"'); return; }
      const input = field.locator('input');
      await input.fill(String(value));
      await input.dispatchEvent('change');
      await sleep(200);
    };
    await fill('Current occupied heating', reportBasisInputs.curOccHeat); await fill('Current occupied cooling', reportBasisInputs.curOccCool);
    await fill('% HVAC energy change', reportBasisInputs.pctPerDegF); await fill('Occupied-hours share of heating', reportBasisInputs.occHeatSharePct); await fill('Occupied-hours share of cooling', reportBasisInputs.occCoolSharePct);
    await fill('Zones with room setpoints', reportBasisInputs.zonesTotal); await fill('Zones with a heating/cooling actuator', reportBasisInputs.zonesActive);
    await fill('Unoccupied setback', reportBasisInputs.unoccNetTherms); await fill('Utility minimum billed demand', reportBasisInputs.demandFloorKw); await fill('Client share', reportBasisInputs.clientSharePct);
    await fill('Electric energy $/kWh — Summer', reportRates.kwhSummer); await fill('Electric energy $/kWh — Winter', reportRates.kwhWinter);
    await fill('Electric demand $/kW — Summer', reportRates.kwSummer); await fill('Electric demand $/kW — Winter', reportRates.kwWinter);
    await fill('Gas $/Therm — Summer', reportRates.gasSummer); await fill('Gas $/Therm — Winter', reportRates.gasWinter);
    const optionInputs = page.locator('#wd-inputs-modal table tbody tr');
    for (let i = 0; i < reportOptions.length; i++) {
      const row = optionInputs.nth(i);
      const boxes = row.locator('input');
      await boxes.nth(0).fill(reportOptions[i].letter); await boxes.nth(0).dispatchEvent('change');
      await boxes.nth(1).fill(String(reportOptions[i].heatSP)); await boxes.nth(1).dispatchEvent('change');
      await boxes.nth(2).fill(String(reportOptions[i].coolSP)); await boxes.nth(2).dispatchEvent('change');
    }
    const inputsText = squash(await page.evaluate(() => document.getElementById('wd-inputs-modal').innerText));
    dump('setpoint-report-inputs-before.txt', inputsText);
    await page.click('#wd-inputs-modal button:has-text("Save & Generate Report")');
    await page.waitForSelector('#reportOverlay', { state: 'visible', timeout: 60000 }).catch(() => {});
    await sleep(2500);
    const overlayOpen = await page.evaluate(() => { const o = document.getElementById('reportOverlay'); return !!o && getComputedStyle(o).display !== 'none'; });
    if (!overlayOpen) {
      const left = squash(await page.evaluate(() => (document.getElementById('wd-inputs-modal') || document.body).innerText)).slice(0, 700);
      dump('setpoint-report-inputs-after.txt', left);
      return { ok: false, detail: 'the report did not open after Save & Generate Report; the form says: ' + left.slice(0, 400) };
    }
    const preview = squash(await page.evaluate(() => [...document.querySelectorAll('#reportPages .rpt-page')].map((p) => p.innerText).join('\n')));
    dump('setpoint-report-preview.txt', preview);
    problems.push(...(await page.evaluate(layoutProblems, '#reportPages')).map((x) => 'layout ' + x));
    const word = await R.download('#reportOverlay .report-toolbar button', 'Download Word');
    const pdf = await R.download('#reportOverlay .report-toolbar button', 'Download PDF');
    dump('setpoint-report.docx', word.buf); dump('setpoint-report.pdf', pdf.buf);
    const pdfRead = await c13.pdfText(pdf.buf);
    problems.push(...c13.pageNumberProblems(pdfRead));
    const wt = squash((await c13.docxText(word.buf)).text), pt = squash(pdfRead.text);
    dump('setpoint-report-word.txt', wt); dump('setpoint-report-pdf.txt', pt);
    reportTexts = { preview, word: wt, pdf: pt };
    const fmt = (v) => answers.withCommas(v, 0);
    const totalKwh = Object.values(baselineKwh).reduce((s, v) => s + v, 0), totalTherms = Object.values(baselineTherms).reduce((s, v) => s + v, 0);
    [['preview', preview], ['Word', wt], ['PDF', pt]].forEach(([kind, text]) => {
      const missing = [];
      Object.values(baselineKwh).concat(Object.values(baselineTherms), [totalKwh, totalTherms]).forEach((v) => { if (!text.includes(fmt(v))) missing.push(fmt(v)); });
      if (missing.length) problems.push(kind + ' lacks baseline figures: ' + Array.from(new Set(missing)).slice(0, 8).join(', '));
      hygiene('baseline savings report ' + kind, text).filter((x) => !isChartAxis(x)).forEach((x) => problems.push(kind + ' hygiene: ' + x));
    });
    const usd = (v) => '$' + answers.withCommas(v, 2);
    [['preview', preview], ['Word', wt], ['PDF', pt]].forEach(([kind, text]) => {
      knownOptions.forEach((option) => {
        const y = option.year;
        const want = [answers.withCommas(y.therms, 1), answers.withCommas(y.kwh, 0), answers.withCommas(y.kw, 2), usd(y.gasDollars), usd(y.energyDollars), usd(y.demandDollars), usd(y.total), usd(y.client), usd(y.csc)];
        const missing = want.filter((figure) => !text.includes(figure));
        if (missing.length) problems.push(kind + ' Option ' + option.letter + ' lacks ' + missing.join(', '));
      });
      // the month by month grid of Option A
      const missing = knownOptions[0].months.flatMap((month) => [answers.withCommas(month.therms, 2), answers.withCommas(month.kwh, 2), usd(month.gasDollars), usd(month.energyDollars), usd(month.demandDollars)]).filter((figure) => !text.includes(figure));
      if (missing.length) problems.push(kind + ' grid of Option A lacks ' + missing.slice(0, 5).join(', '));
      // 68, 66 and 65 F are lower heating setpoints than the 70 F of today: each option saves more therms than the one before
      if (!text.includes('Option B and Option C below save more heating Therms than Option A while saving more cooling kWh and more demand kW')) problems.push(kind + ' does not say that Options B and C save more heating Therms than Option A');
    });
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 5).join(' ; ') : 'preview, Word and PDF: the baseline bills by month, the 9 yearly figures of each of the 3 setpoint options (total ' + knownOptions.map((option) => usd(option.year.total)).join(', ') + ') and the monthly grid of Option A equal the known answers' };
  });
  await step(context, 'report.projected-savings-xlsx', async () => {
    const problems = [];
    if (!reportTexts) return { ok: false, detail: 'the Baseline + Savings Report did not open, so its Excel button was not reached' };
    const files = await downloadsOf(page, () => page.click('#rptXlsxBtn'), 3000);
    if (!files.length) return { ok: false, detail: 'the button "Export to Excel" gave no file' };
    dump('setpoint-report.xlsx', files[0].buf);
    const sheets = await readXlsx(files[0].buf);
    const values = new Set();
    Object.values(sheets).forEach((cells) => Object.values(cells).forEach((v) => { if (typeof v === 'number') values.add(Math.round(v)); }));
    const missing = Object.values(baselineKwh).concat(Object.values(baselineTherms)).filter((v) => !values.has(Math.round(v)));
    if (missing.length) problems.push('the workbook lacks baseline monthly values: ' + Array.from(new Set(missing)).slice(0, 8).join(', '));
    hygiene('baseline savings report xlsx', JSON.stringify(sheets)).forEach((x) => problems.push('hygiene: ' + x));
    const optionSheet = sheets[Object.keys(sheets).find((name) => /Options/.test(name))] || {};
    knownOptions.forEach((option) => {
      const cell = Object.keys(optionSheet).find((address) => address[0] === 'A' && optionSheet[address] === 'Option ' + option.letter);
      const y = option.year, want = [y.therms, y.kwh, y.kw, y.gasDollars, y.energyDollars, y.demandDollars, y.total, y.client, y.csc];
      const got = cell ? 'CDEFGHIJK'.split('').map((column) => optionSheet[column + cell.slice(1)]) : [];
      if (!cell || got.some((value, i) => typeof value !== 'number' || !near(value, want[i], 0.005))) problems.push('Option ' + option.letter + ' in Excel ' + got.join(' / ') + ', known ' + want.join(' / '));
    });
    const again = await checkWorkbook(files[0].buf);
    if (again.wrong.length) problems.push(again.wrong.length + ' of ' + again.checked + ' formulas give another number than the file shows: ' + again.wrong[0]);
    return { ok: problems.length === 0, detail: problems.length ? problems.slice(0, 5).join(' ; ') : 'the workbook holds the baseline bills by month and the 9 yearly figures of the 3 setpoint options; each of its ' + again.checked + ' formulas gives the number the file shows' };
  });
}

module.exports = { layer, run: (context) => runFeatures(context, 'outputs2'), runFeatures };
