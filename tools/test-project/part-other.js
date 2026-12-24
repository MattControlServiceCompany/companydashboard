// tools/test-project/part-other.js: part "other" of tools/verify-test-project.js. Page features: hours, budget (and its CSV), contacts, documents, meeting agenda and minutes (Word),
// agreement preview, home tasks, project calendar, project and site settings, the hidden merged tabs.
// Every value goes in through the real controls of the page (typing, clicking, choosing a file), is saved, the page is reloaded and the value is read back from the screen
// and from the stored data. The known answers are in tools/test-project/answers-other.js. This file does not read app/, computations/ or lib/ files.
'use strict';
const fs = require('fs');
const path = require('path');
const answers = require('./answers-other.js');
const { knownValue } = require('./known-value.js');
const c11 = require('../section-s11-common.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const near = (a, b) => Math.abs(a - b) < 0.0051;
const setValue = (page, selector, value) => page.evaluate((a) => { const el = document.querySelector(a.selector); el.value = a.value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, { selector, value });

// one feature: a thrown error is a FAIL of that feature (with the message), never the end of the part
async function feature(context, id, body) {
  try {
    const result = await body();
    context.rec(id, result.ok, result.detail);
  } catch (error) {
    const where = (String(error && error.stack).match(/part-other\.js:(\d+)/) || [])[1];
    context.rec(id, false, 'the check stopped (part-other.js line ' + where + '): ' + String(error && error.message).split('\n')[0].slice(0, 220));
  }
}

function layer(backup) {
  const project = backup.en_projects[0];
  // the contact in the shape of the Contacts page (first, last, title, phone, email); the shape of the plain seed has only name, role, email
  project.contacts = [Object.assign({ id: 'ctTestOne' }, answers.CONTACTS.seeded)];
  backup.en_pdf_bills = [{ id: answers.SAVED_BILL.id, savedAt: '2026-12-01T10:00:00.000Z', projId: null, projName: 'General', hasPDF: false, pdfKey: null, UtilityCompany: answers.SAVED_BILL.company, Commodity: 'Electric',
    AccountNumber: answers.SAVED_BILL.account, BillingPeriodStart: answers.SAVED_BILL.start, BillingPeriodEnd: answers.SAVED_BILL.end, kWhConsumed: answers.SAVED_BILL.kwh, TotalCurrentCharges: answers.SAVED_BILL.total }];
}

async function run(context) {
  const { S, page, backup, c13, PID, OUT, squash, hygiene, build } = context;
  const dir = path.join(OUT, '2026-12-23-other');
  fs.mkdirSync(dir, { recursive: true });
  await S.restore(backup);
  await S.takeWrites();
  const ui = c13.ui(S, { check() {} });
  await ui.init();
  await ui.showApp();
  const projectsRead = () => ui.proj(0);
  const afterReload = async () => { await S.reload(); await ui.showApp(); };
  const openBudget = async () => {
    await ui.openProject(PID);
    await page.evaluate(() => { const resolved = projTabResolve('budget'); sPTab(resolved.tab, null, 'budget'); });
    await sleep(700);
  };

  // ======================= hours =======================
  await feature(context, 'other.hours-page', async () => {
    const problems = [];
    await ui.openProject(PID); await ui.section('hours');
    const body = '#ptab-hours-body-' + PID;
    const logDay = async (entry) => {
      await page.fill('#hours-qa-date-' + PID, entry.date); await page.fill('#hours-qa-hours-' + PID, String(entry.hours));
      await page.selectOption('#hours-qa-cat-' + PID, entry.category); await page.fill('#hours-qa-note-' + PID, entry.note);
      await page.click(body + ' button[onclick^="_hoursSaveEntry"]'); await ui.quiet(500);
    };
    for (const entry of answers.HOURS.days) await logDay(entry);
    const week = answers.HOURS.week;
    await page.fill('#hours-wk-date-' + PID, week.date); await page.fill('#hours-wk-hours-' + PID, String(week.hours));
    await page.selectOption('#hours-wk-cat-' + PID, week.category); await page.fill('#hours-wk-note-' + PID, week.note);
    await page.click(body + ' button[onclick^="_hoursLogWeek"]'); await ui.quiet(500);
    await afterReload();
    await ui.openProject(PID); await ui.section('hours');
    const stored = await ui.key('en_hours_' + PID);
    const storedTotal = stored.entries.reduce((sum, entry) => sum + entry.hours, 0);
    if (stored.entries.length !== answers.HOURS.entryCount || !near(storedTotal, answers.HOURS.total)) problems.push('stored ' + stored.entries.length + ' entries, ' + storedTotal + ' hours; known ' + answers.HOURS.entryCount + ' entries, ' + answers.HOURS.total);
    const read = () => page.evaluate((pid) => {
      const root = document.getElementById('ptab-hours-body-' + pid);
      const cards = [...root.querySelectorAll('div')].filter((d) => d.children.length === 2 && /^(Total Hours|This Month)$/.test(d.children[0].textContent.trim())).map((d) => [d.children[0].textContent.trim(), d.children[1].textContent.trim()]);
      const table = root.querySelector('table.dtbl');
      return { cards: Object.fromEntries(cards), rows: table ? [...table.querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.innerText.replace(/\s+/g, ' ').trim())).filter((cells) => cells[0].toLowerCase() !== 'totals') : [], totals: table ? [...table.querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.innerText.trim())).filter((cells) => cells[0].toLowerCase() === 'totals').map((cells) => cells[1]) : [] };
    }, PID);
    let view = await read();
    if (parseFloat(view.cards['Total Hours']) !== answers.HOURS.total) problems.push('Total Hours shows "' + view.cards['Total Hours'] + '", known ' + answers.HOURS.total);
    if (view.rows.length !== answers.HOURS.entryCount) problems.push('the entries table shows ' + view.rows.length + ' rows, known ' + answers.HOURS.entryCount);
    if (view.totals[0] !== answers.HOURS.total.toFixed(1)) problems.push('the Totals row of the entries table shows ' + JSON.stringify(view.totals) + ', known ' + answers.HOURS.total.toFixed(1));
    await page.click(body + ' button[onclick*="\'weekly\'"]'); await sleep(300);
    view = await read();
    const weekly = view.rows.map((row) => parseFloat(row[1])).sort((a, b) => a - b);
    if (JSON.stringify(weekly) !== JSON.stringify(answers.HOURS.weeklyBuckets)) problems.push('weekly view shows ' + JSON.stringify(weekly) + ', known ' + JSON.stringify(answers.HOURS.weeklyBuckets));
    if (parseFloat(view.totals[0]) !== answers.HOURS.total) problems.push('weekly total row shows ' + view.totals[0]);
    await page.click(body + ' button[onclick*="\'monthly\'"]'); await sleep(300);
    view = await read();
    Object.entries(answers.HOURS.monthlyBuckets).forEach(([label, hours]) => {
      const row = view.rows.find((cells) => cells[0].includes(label.slice(0, 3)) && cells[0].includes(label.slice(4)));
      if (!row || parseFloat(row[1]) !== hours) problems.push('monthly view ' + label + ' shows ' + (row ? row[1] : 'no row') + ', known ' + hours);
    });
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'total ' + answers.HOURS.total + ' h, ' + answers.HOURS.entryCount + ' entries, weekly and monthly buckets equal the known sums, after a reload' };
  });

  // ======================= budget and its CSV =======================
  await feature(context, 'other.budget-page', async () => {
    const problems = [];
    await openBudget();
    await page.click('#ptab-budget-body-' + PID + ' button[onclick^="_budgetOpenAddModal"]');
    await page.waitForSelector('#budget-modal-overlay');
    await page.selectOption('#bm-year', String(answers.BUDGET.fiscalYear));
    await page.selectOption('#bm-commodity', answers.BUDGET.commodity);
    await page.check('input[name="bm-mode"][value="monthly"]');
    await sleep(300);
    for (let index = 0; index < 12; index++) await page.fill('[data-budget-mo="' + answers.BUDGET.months[index] + '"]', String(answers.BUDGET.budgetOfMonth(index)));
    await page.click('#budget-modal-overlay button[onclick^="_budgetSaveLine"]');
    await ui.quiet(500);
    await afterReload();
    await openBudget();
    const stored = await ui.key('en_budget_' + PID);
    const line = stored.budgets[0];
    const monthsStored = line ? line.monthlyOverrides : {};
    answers.BUDGET.months.forEach((month, index) => { if (!line || monthsStored[month] !== answers.BUDGET.budgetOfMonth(index)) problems.push('stored budget of ' + month + ' is ' + (line ? monthsStored[month] : 'no line') + ', typed ' + answers.BUDGET.budgetOfMonth(index)); });
    // the page opens on the fiscal year of today; the typed line is in the year of the answers
    await page.selectOption('#ptab-budget-body-' + PID + ' select[onchange^="_budgetSelYear"]', String(answers.BUDGET.fiscalYear)); await sleep(700);
    let download;
    const clickErrors = [];
    const onPageError = (error) => clickErrors.push(String(error.message).slice(0, 200));
    page.on('pageerror', onPageError);
    try { download = await c11.downloadOf(S, () => page.click('#ptab-budget-body-' + PID + ' button[onclick^="_budgetExportCSV"]'), 15000); } catch (error) { return { ok: false, detail: 'the CSV button gave no file (' + String(error.message).split('\n')[0].slice(0, 100) + '); stored lines ' + (stored.budgets || []).length + '; ' + problems.join(' ; ') }; }
    fs.writeFileSync(path.join(dir, '2026-12-23-budget.csv'), download.buf);
    const lines = download.buf.toString('utf8').split(/\r?\n/).filter(Boolean);
    if (lines[0] !== answers.BUDGET.header) problems.push('CSV header "' + lines[0] + '"');
    if (lines.length !== 13) problems.push('CSV has ' + (lines.length - 1) + ' month rows, known 12');
    // the actual cost of each month: the total of every electric bill of that month in the seed (the layer data)
    const util = backup['en_utility_' + build.CUSTOMER_ID];
    const actualOf = (month) => { let sum = 0, any = false; util.buildings.forEach((b) => b.meters.filter((m) => m.commodity === 'Electric').forEach((m) => m.bills.filter((bill) => bill.start.slice(0, 7) === month).forEach((bill) => { sum += bill.totalCost; any = true; }))); return any ? sum : null; };
    let ytdBudget = 0, ytdActual = 0;
    answers.BUDGET.months.forEach((month, index) => {
      const budget = answers.BUDGET.budgetOfMonth(index), actual = knownValue(actualOf(month));
      ytdBudget += budget; ytdActual += actual;
      const want = [answers.BUDGET.monthLabels[index], budget.toFixed(2), actual.toFixed(2), (actual - budget).toFixed(2), ((actual - budget) / budget * 100).toFixed(1) + '%', ytdBudget.toFixed(2), ytdActual.toFixed(2), (ytdActual - ytdBudget).toFixed(2)];
      const got = (lines[index + 1] || '').split(',');
      want.forEach((cell, cellIndex) => { if (got[cellIndex] !== cell) problems.push(answers.BUDGET.monthLabels[index] + ' CSV cell ' + (cellIndex + 1) + ' (' + answers.BUDGET.header.split(',')[cellIndex] + ') is "' + got[cellIndex] + '", known "' + cell + '"'); });
    });
    const text = squash(await page.evaluate((pid) => document.getElementById('ptab-budget-body-' + pid).innerText, PID));
    if (/NaN|undefined/.test(text)) problems.push('the budget page text holds NaN or undefined');
    return { ok: problems.length === 0, detail: problems.length ? problems.length + ' differences: ' + problems.slice(0, 6).join(' ; ') : '12 typed months stored; 12 CSV rows x 8 cells (budget, actual = sum of the electric bills, variance, percent, year to date) equal the known values' };
  });

  // ======================= contacts =======================
  await feature(context, 'other.contacts', async () => {
    const problems = [];
    await ui.openProject(PID); await ui.section('contacts');
    const cards = () => page.evaluate(() => [...document.querySelectorAll('#ptab-contacts .cc-card')].map((card) => card.innerText.replace(/\s+/g, ' ').trim()));
    const first = (await cards());
    const seeded = answers.CONTACTS.seeded;
    if (first.length !== 1 || !first[0].includes(seeded.first + ' ' + seeded.last) || !first[0].includes(seeded.phone) || !first[0].includes(seeded.email)) problems.push('the stored contact shows as "' + first.join(' | ') + '", known "' + seeded.first + ' ' + seeded.last + ' ' + seeded.phone + ' ' + seeded.email + '"');
    await page.click('#ptab-contacts button[onclick^="editProj"]');
    await page.waitForSelector('#projModal.open');
    const added = answers.CONTACTS.added;
    await page.selectOption('#cc-title', added.title); await page.fill('#cc-first', added.first); await page.fill('#cc-last', added.last); await page.fill('#cc-phone', added.phone); await page.fill('#cc-email', added.email);
    await page.click('#cc-save-btn');
    await page.click('#projModal button[onclick="saveProject()"]');
    await ui.quiet(600);
    await afterReload();
    await ui.openProject(PID); await ui.section('contacts');
    const shown = await cards();
    if (shown.length !== 2 || !shown[1].includes(added.first + ' ' + added.last) || !shown[1].includes(added.phone) || !shown[1].includes(added.email)) problems.push('after the save and a reload the page shows "' + shown.join(' | ') + '"');
    const stored = (await projectsRead()).contacts;
    if (stored.length !== 2 || stored[1].first !== added.first || stored[1].last !== added.last || stored[1].phone !== knownValue(added.phone) || stored[1].email !== added.email) problems.push('stored contacts ' + JSON.stringify(stored.map((x) => [x.first, x.last, x.phone, x.email])));
    const count = await page.evaluate(() => (document.querySelector('#ptab-contacts').innerText.match(/(\d+) contacts?/) || [])[1]);
    if (count !== '2') problems.push('the contact count label shows "' + count + '", known 2');
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'the seeded contact shows with phone and e-mail; one added contact is stored and shown after a reload; count 2' };
  });

  // ======================= documents: approved changes row, then the other pills =======================
  await feature(context, 'other.documents-page', async () => {
    const problems = [];
    await ui.openProject(PID); await ui.section('docs');
    await ui.docsPill('approved');
    await page.click('#ptab-docs-body-' + PID + ' button[onclick^="_acAddRow"]'); await ui.quiet(500);
    const row = (await projectsRead()).approvedChanges.slice(-1)[0];
    const typed = { building: 'Test Building 1', equipment: 'AHU-1', proposedChange: 'Test proposed change', existingState: 'Test existing state' };
    for (const [field, value] of Object.entries(typed)) { await page.fill('tr[data-acid="' + row.id + '"] input[data-field="' + field + '"]', value); await page.press('tr[data-acid="' + row.id + '"] input[data-field="' + field + '"]', 'Tab'); await ui.quiet(300); }
    await page.selectOption('tr[data-acid="' + row.id + '"] select[data-field="approvalStatus"]', 'Ok'); await ui.quiet(400);
    await afterReload();
    await ui.openProject(PID); await ui.section('docs'); await ui.docsPill('approved');
    const stored = (await projectsRead()).approvedChanges.find((r) => r.id === row.id);
    Object.entries(typed).concat([['approvalStatus', 'Ok']]).forEach(([field, value]) => { if (!stored || stored[field] !== knownValue(value)) problems.push('stored ' + field + ' is "' + (stored && stored[field]) + '", typed "' + value + '"'); });
    const shown = await page.evaluate((id) => Object.fromEntries([...document.querySelectorAll('tr[data-acid="' + id + '"] .ac-inp')].map((input) => [input.dataset.field, input.value])), row.id);
    Object.entries(typed).concat([['approvalStatus', 'Ok']]).forEach(([field, value]) => { if (shown[field] !== value) problems.push('the row shows ' + field + ' "' + shown[field] + '", typed "' + value + '"'); });
    // the Contracts, Meetings, Files and Presented pills open with no error text
    for (const pill of ['contracts', 'meetings', 'files', 'presented']) {
      await ui.docsPill(pill);
      const text = await page.evaluate((pid) => document.getElementById('ptab-docs-body-' + pid).innerText, PID);
      if (/NaN|undefined|\[object/.test(text)) problems.push('the ' + pill + ' pill text holds NaN, undefined or [object]');
    }
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'an approved-change row typed through the controls is stored and shown after a reload; the Contracts, Meetings, Files and Presented pills open clean' };
  });

  // ======================= meeting agenda and minutes (Word) =======================
  await feature(context, 'other.meeting-docx', async () => {
    const problems = [];
    await ui.openProject(PID); await ui.section('docs'); await ui.docsPill('meetings');
    await page.click('#ptab-docs-body-' + PID + ' button:text-is("+ New Agenda")');
    await page.waitForSelector('#meetingModal.open'); await sleep(300);
    const meeting = answers.MEETING;
    await page.fill('#mtg-nickname', meeting.nickname); await page.fill('#mtg-heading', meeting.heading); await page.fill('#mtg-date', meeting.date);
    const topicInputs = page.locator('#meetingModalBody input[onchange^="mtgUpdateTopic"]');
    await topicInputs.nth(0).fill(meeting.topics[1]); await topicInputs.nth(0).dispatchEvent('change');
    await topicInputs.nth(1).fill(meeting.topics[2]); await topicInputs.nth(1).dispatchEvent('change');
    await page.click('#meetingModalFtr button:text-is("Save")'); await ui.quiet(600);
    await afterReload();
    await ui.openProject(PID); await ui.section('docs'); await ui.docsPill('meetings');
    const stored = (await projectsRead()).meetings.find((m) => m.type === 'agenda' && m.date === meeting.date);
    if (!stored) throw new Error('the saved agenda is not in the stored data');
    if (stored.projectNickname !== meeting.nickname || stored.sectionHeading !== meeting.heading) problems.push('stored nickname/heading "' + stored.projectNickname + '" / "' + stored.sectionHeading + '"');
    const topicsStored = stored.topics.map((t) => t.text);
    if (topicsStored[0] !== meeting.topics[1] || topicsStored[1] !== meeting.topics[2]) problems.push('stored topics ' + JSON.stringify(topicsStored.slice(0, 3)) + ', typed ' + JSON.stringify(meeting.topics.slice(1, 3)));
    const rowSelector = '#mtg-list-' + PID + ' .mtg-row[onclick="openMeetingEditor(' + PID + ',' + stored.id + ')"]';
    const word = await c11.downloadOf(S, () => page.click(rowSelector + ' button[title="Download Word"]'), 40000);
    fs.writeFileSync(path.join(dir, '2026-12-23-agenda.docx'), word.buf);
    const agendaText = squash((await c13.docxText(word.buf)).text);
    fs.writeFileSync(path.join(dir, '2026-12-23-agenda-word.txt'), agendaText);
    const need = [meeting.nickname, knownValue(meeting.heading), meeting.topics[1], meeting.topics[2], 'Test Contact', '555-0100', 'contact@example.test', meeting.year, meeting.monthLong, 'Agenda'];
    const missing = need.filter((text) => !agendaText.includes(text));
    if (missing.length) problems.push('the agenda Word file lacks ' + JSON.stringify(missing));
    if (word.buf.slice(0, 2).toString() !== 'PK') problems.push('the agenda file is not a Word zip');
    if (!word.name.includes(meeting.nickname) || !word.name.includes('2026.12.20')) problems.push('the agenda file name "' + word.name + '" lacks the nickname or the date 2026.12.20');
    const order = [meeting.topics[1], meeting.topics[2]].map((t) => agendaText.indexOf(t));
    if (!(order[0] >= 0 && order[0] < order[1])) problems.push('the topics are not in the typed order in the Word file');
    const bad = hygiene('agenda', agendaText);
    if (bad.length) problems.push('agenda text: ' + bad.join(' ; '));
    // to minutes
    await page.click(rowSelector + ' button:text-is("To Minutes")');
    await page.waitForSelector('#meetingModal.open'); await sleep(400);
    await page.click('#meetingModalFtr button:text-is("Save")'); await ui.quiet(600);
    const minutes = (await projectsRead()).meetings.find((m) => m.type === 'minutes' && m.linkedAgendaId === stored.id);
    if (!minutes) problems.push('"To Minutes" stored no minutes linked to the agenda');
    else {
      const minutesWord = await c11.downloadOf(S, () => page.click('#mtg-list-' + PID + ' .mtg-row[onclick="openMeetingEditor(' + PID + ',' + minutes.id + ')"] button[title="Download Word"]'), 40000);
      fs.writeFileSync(path.join(dir, '2026-12-23-minutes.docx'), minutesWord.buf);
      const minutesText = squash((await c13.docxText(minutesWord.buf)).text);
      fs.writeFileSync(path.join(dir, '2026-12-23-minutes-word.txt'), minutesText);
      const missingMinutes = [meeting.nickname, meeting.topics[1], meeting.topics[2], 'Minutes'].filter((text) => !minutesText.includes(text));
      if (missingMinutes.length) problems.push('the minutes Word file lacks ' + JSON.stringify(missingMinutes));
      if (!/Minutes/.test(minutesWord.name) || !minutesWord.name.includes('2026.12.20')) problems.push('the minutes file name "' + minutesWord.name + '" lacks "Minutes" or the date');
    }
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'agenda Word (' + word.name + ') holds nickname, heading, typed topics in order, the contact with phone and e-mail, the date; the minutes Word holds the same topics' };
  });

  // ======================= agreement preview =======================
  await feature(context, 'other.agreement-preview', async () => {
    const problems = [];
    await ui.openProject(PID);
    await page.evaluate((id) => openAgreementReportModal(id), PID);
    await page.waitForSelector('#agreementReportModal.open');
    await page.check('.agrTemplateRadio[value="' + answers.AGREEMENT.template + '"]');
    await page.fill('#agrEffectiveDate', answers.AGREEMENT.effectiveDate);
    await page.click('#agreementReportModal button:has-text("Generate Preview")');
    await page.waitForSelector('#reportPages .rpt-page', { timeout: 30000 });
    await sleep(800);
    const text = squash(await page.evaluate(() => [...document.querySelectorAll('#reportPages .rpt-page')].map((p) => p.innerText).join('\n')));
    fs.writeFileSync(path.join(dir, '2026-12-23-agreement-preview.txt'), text);
    const need = [answers.AGREEMENT.clientName, answers.AGREEMENT.buildingName, answers.AGREEMENT.effectiveText, answers.AGREEMENT.minimumSpendText, String(answers.AGREEMENT.escalation) + '%'];
    const missing = need.filter((value) => !text.includes(value));
    if (missing.length) problems.push('the preview lacks ' + JSON.stringify(missing));
    const bad = hygiene('agreement', text);
    if (bad.length) problems.push(bad.join(' ; '));
    await page.evaluate(() => { try { closeReportOverlay(); } catch (e) { /* the overlay may have another close function */ } });
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'preview of ' + text.length + ' characters shows the project name, the effective date, the minimum spend and the escalation of the typed values' };
  });

  // ======================= home tasks =======================
  await feature(context, 'other.home-calendar-tasks', async () => {
    const problems = [];
    await ui.goHome();
    await page.click('#view-home button[data-fb="energy.home.add-task-btn"]');
    await page.waitForSelector('#taskModal.open');
    await page.fill('#mt-text', answers.TASK.text); await page.fill('#mt-due', answers.TASK.due);
    await page.selectOption('#mt-proj', String(PID)); await page.selectOption('#mt-pri', answers.TASK.priority);
    await page.click('#taskSaveBtn'); await ui.quiet(500);
    await afterReload();
    await ui.goHome(); await sleep(600);
    const tasks = await ui.key('en_tasks');
    const stored = tasks.find((t) => t.text === answers.TASK.text);
    if (!stored || stored.due !== knownValue(answers.TASK.due) || stored.projId !== PID || stored.pri !== answers.TASK.priority || stored.done !== false) problems.push('stored task ' + JSON.stringify(stored));
    const homeText = squash(await page.evaluate(() => document.getElementById('view-home').innerText));
    fs.writeFileSync(path.join(dir, '2026-12-23-home.txt'), homeText);
    if (!homeText.includes(answers.TASK.text)) problems.push('the Home page does not show the task "' + answers.TASK.text + '"');
    if (/NaN|undefined|Invalid Date/.test(homeText)) problems.push('the Home page text holds NaN, undefined or Invalid Date');
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'a task typed on Home is stored with due date, project and priority, and shows on Home after a reload' };
  });

  // ======================= project calendar =======================
  await feature(context, 'other.calendar-page', async () => {
    const problems = [];
    await ui.openProject(PID);
    await page.click('.pdt[data-tab="district"]'); await sleep(700);
    await page.locator('button[onclick^="distCalAddRow"]').click(); await sleep(400);
    const table = '#distcal-table-' + PID;
    const event = answers.CALENDAR;
    for (const [selector, value] of [['td:nth-child(4) input', event.name], ['td:nth-child(1) input', event.date], ['td:nth-child(2) input', event.start], ['td:nth-child(3) input', event.end], ['td:nth-child(5) input', event.space]]) { await setValue(page, table + ' ' + selector, value); await ui.quiet(300); }
    // import by pasted text: two dated lines
    await page.locator('button[onclick^="distCalShowImport"]').click();
    await page.locator('#distcal-import-' + PID + ' button:has-text("Paste Text")').click();
    await page.fill('#distcal-text-' + PID, answers.IMPORT_TEXT);
    await page.locator('button[onclick^="distCalRunParse"]').click(); await sleep(300);
    const preview = await page.evaluate((id) => [...document.querySelectorAll('#distcal-preview-' + id + ' tbody tr')].map((tr) => [tr.querySelector('input[type=date]').value, tr.querySelector('input:not([type=date])').value]), PID);
    if (preview.length !== 2 || preview[0][1] !== 'No Classes - Test Day' || !preview[0][0].endsWith('-08-10') || preview[1][1] !== 'Early Release - Test Day' || !preview[1][0].endsWith('-10-09')) problems.push('import preview shows ' + JSON.stringify(preview));
    await page.locator('#distcal-preview-' + PID + ' button:has-text("Approve")').click(); await ui.quiet(600);
    await afterReload();
    await ui.openProject(PID);
    await page.click('.pdt[data-tab="district"]'); await sleep(800);
    const rows = await page.evaluate((id) => [...document.querySelectorAll('#distcal-table-' + id + ' tbody tr')].map((tr) => [...tr.querySelectorAll('input.fi')].map((i) => i.value)), PID);
    const mine = rows.find((cells) => cells[3] === event.name);
    if (!mine || mine[0] !== event.date || mine[1] !== knownValue(event.start) || mine[2] !== event.end || mine[4] !== event.space) problems.push('the typed event shows as ' + JSON.stringify(mine));
    if (rows.length !== 3) problems.push('the calendar shows ' + rows.length + ' rows, known 3 (1 typed + 2 imported)');
    const stored = (await projectsRead()).districtCalendar || [];
    if (stored.length !== 3) problems.push('stored ' + stored.length + ' events, known 3');
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'one typed event (date, start, end, name, space) and 2 pasted events are stored and shown after a reload' };
  });

  // ======================= settings =======================
  await feature(context, 'other.settings', async () => {
    const problems = [];
    // site settings: the theme button
    await ui.showApp();
    await page.evaluate(() => document.querySelector('.sb-settings-btn[onclick="siteOpenSettings()"]').click());
    await page.waitForSelector('#siteSettingsOverlay.open');
    await page.locator('#siteSettingsOverlay [data-theme="' + answers.SITE_SETTINGS.theme + '"]').first().click(); await sleep(300);
    const theme = await page.evaluate(() => ({ html: document.documentElement.getAttribute('data-theme'), stored: (JSON.parse(localStorage.getItem('ch_settings') || '{}')).theme }));
    if (theme.html !== answers.SITE_SETTINGS.theme || theme.stored !== answers.SITE_SETTINGS.theme) problems.push('theme after the click: ' + JSON.stringify(theme));
    await page.evaluate(() => siteCloseSettings());
    await afterReload();
    const themeAfter = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    if (themeAfter !== answers.SITE_SETTINGS.theme) problems.push('after a reload the theme is "' + themeAfter + '"');
    // project settings: the project modal fields (manager, notes) typed and stored
    await ui.openProject(PID);
    await page.evaluate((id) => editProj(id), PID);
    await page.waitForSelector('#projModal.open');
    await page.fill('#mp-pm', 'Test Manager');
    await page.locator('#mp-notes-editor .ql-editor').fill('Test project note');
    await page.click('#projModal button[onclick="saveProject()"]'); await ui.quiet(600);
    await afterReload();
    const project = await projectsRead();
    if (project.pm !== knownValue('Test Manager')) problems.push('stored project manager "' + project.pm + '", typed "Test Manager"');
    if (String(project.notes || '').replace(/<[^>]*>/g, '').replace(/&nbsp;|\u00a0/g, ' ') !== 'Test project note') problems.push('stored project notes "' + project.notes + '"');
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'the theme button changes the page and the stored setting and survives a reload; project manager and notes typed in the project form are stored' };
  });

  // ======================= hidden merged tabs =======================
  await feature(context, 'tab.notes-tasks-savedbills', async () => {
    const problems = [];
    await ui.openProject(PID);
    const barTabs = await page.evaluate(() => [...document.querySelectorAll('#pdTabBar button[data-tab]')].map((b) => b.dataset.tab));
    ['notes', 'tasks', 'savedbills'].forEach((tab) => { if (barTabs.includes(tab)) problems.push('the tab bar shows the hidden tab ' + tab); });
    // merged into the Dashboard: the project tasks card shows the typed task; the Saved Bills record shows in the Saved Bills window
    await ui.section('overview'); await sleep(500);
    const overview = squash(await page.evaluate(() => document.getElementById('ptab-dashboard').innerText));
    if (!overview.includes(answers.TASK.text)) problems.push('the Dashboard overview (merged tasks) does not show the task "' + answers.TASK.text + '"');
    await page.evaluate(() => sv('pdf', document.querySelector('.s-item[onclick*="\'pdf\'"]'))); await sleep(700);
    await page.locator('button[onclick="openSavedBillsModal()"]:visible').first().click({ timeout: 8000 });
    await page.waitForSelector('#savedBillsModal.open');
    await sleep(500);
    const modalText = squash(await page.evaluate(() => document.getElementById('savedBillsModal').innerText));
    const saved = answers.SAVED_BILL;
    [saved.account, saved.start + ' \u2013 ' + saved.end, '$' + knownValue(saved.total)].forEach((text) => { if (!modalText.includes(text)) problems.push('the Saved Bills window lacks "' + text + '"'); });
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'the tab bar has no Notes, Tasks or Saved Bills tab; the merged tasks show on the Dashboard; the Saved Bills window lists the stored record with account, period and total' };
  });
}

module.exports = { layer, run };
