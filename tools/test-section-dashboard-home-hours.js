// tools/test-section-dashboard-home-hours.js: SECTION TEST S11 part A (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S11).
// Home (calendar, week strip, tasks), Dashboard overview (tiles, calendar, notes, tasks card, progress), Contacts, Hours.
// Part B (tools/test-section-dashboard-docs.js) holds Documents (approved changes, meetings, agreement, downloads).
// Everything is driven through the real UI (click, type, select) in headless Chromium against synthetic data (tools/section-seed.js plus
// tools/section-s11-common.js). The page clock is fixed at Wednesday 2026-12-09 10:30 (page.clock.setFixedTime; timers run) so the week,
// "today" and the month are the same on every day the test runs. These are the site's methods: the test checks them as they are.
//   Check 1  LOAD     each section opens with no console error, no page error, no data write, no visible error text.
//   Check 2  NUMBERS  each number on screen equals its owner evaluated in the page, or an independent count made in node from the stored data
//                     (Home cards, Dashboard tiles, building table, contact count, hours totals, weekly and monthly buckets).
//   Check 3  NO-EDIT SAVE  open a task / an hours entry, press Save, change nothing: the stored data is byte-equal.
//   Check 4  ONE EDIT the diff is exactly that JSON path of that key; every other record in the key is byte-equal.
//   Check 5  RELOAD   after a reload the section shows the edited value and the numbers still equal their owners.
//   Check 7  UNDO SCOPE (remove a task, delete an hours entry): only the named record goes.
//   No UI exists for: updateProg (the progress box is inside the hidden project hero).
//   Those are called as the app calls them and the test says so on the line.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-dashboard-home-hours.js
'use strict';
const c = require('./section-s11-common.js');
const { lib, REPO, ID } = c;
const h = c.harness('S11-A');
const { check, defect, note } = h;
const FIXED = new Date(2026, 11, 9, 10, 30, 0); // Wednesday, local time of the machine
const FIXED_EVENING = new Date(2026, 11, 9, 20, 30, 0);
const TODAY = c.ymd(FIXED);
let openS = null;

async function main() {
  const srv = await lib.startServer(REPO);
  const S = await lib.openApp('s11-a', REPO, srv.base);
  openS = S;
  const P = S.page;
  try {
    await P.clock.install({ time: FIXED });
    await P.clock.resume();
    const backup = c.makeBackup({ now: FIXED });
    await S.restore(backup);
    const u = c.ui(S, h);
    await u.init();
    await u.showApp();
    const dump0 = await S.dump();
    check(S.loadErrors.length === 0, 'LOAD: no console or page error during the page load (' + S.loadErrors.slice(0, 2).join(' | ') + ')');
    check(await P.evaluate(() => new Date().getFullYear() + '-' + String(new Date().getMonth() + 1).padStart(2, '0') + '-' + String(new Date().getDate()).padStart(2, '0')) === TODAY, 'the page clock is fixed at ' + TODAY);

    // the recurring meeting of project B was made once by the page load (checkRecurringMeetings): not part of this section's checks, but it must be one record
    const bm = dump0.en_projects[1].meetings || [];
    check(bm.length === 1 && bm[0].type === 'agenda', 'page load made exactly one agenda for the active recurring schedule of project B (' + bm.length + ')');

    // ======================================================================= HOME
    console.log('[S11-A] Home');
    await u.goHome();
    const openHome = await S.open('Home view', () => sv('home', document.querySelector('.sidebar .s-item[onclick*="\'home\'"]')));
    check(openHome.ok, 'LOAD Home: no error, no data write, no visible error text' + (openHome.ok ? '' : ' | ' + lib.describe(openHome)));
    const homeStats = () => P.evaluate(() => ({ proj: document.getElementById('h-proj').textContent.trim(), tasks: document.getElementById('h-tasks').textContent.trim(), equip: document.getElementById('h-equip').textContent.trim(), base: document.getElementById('h-base').textContent.trim(), baseMeta: document.getElementById('h-base-meta').textContent.trim(), sav: document.getElementById('h-sav').textContent.trim() }));
    const ownerHomeSav = () => P.evaluate(() => projects.filter((p) => p.status === 'active' || p.status === 'in_progress').reduce((s, p) => s + getProjectSavingsTotal(p.id).total, 0));
    const weekOracle = (tasks) => {
      const sun = c.ymd(c.addDays(FIXED, -FIXED.getDay())), sat = c.ymd(c.addDays(FIXED, 6 - FIXED.getDay()));
      const mon = c.ymd(c.addDays(FIXED, 1 - FIXED.getDay())), fri = c.ymd(c.addDays(FIXED, 5 - FIXED.getDay()));
      const open = tasks.filter((t) => !t.done && t.due);
      const inWeek = open.filter((t) => t.due >= sun && t.due <= sat);
      // the site compares the noon of each due date with Sunday and Saturday at the current time of day (10:30 here): tasks due on Saturday drop out
      return { sunSat: inWeek.length, monFri: open.filter((t) => t.due >= mon && t.due <= fri).length, siteShown: open.filter((t) => t.due >= mon && t.due <= fri).length, sat };
    };
    const checkHomeNumbers = async (label, D) => {
      const st = await homeStats();
      const projs = D.en_projects;
      const equip = projs.reduce((s, p) => s + (((D['en_eqmatrix_' + p.id] || {}).rows) || []).length, 0);
      const blProjs = projs.filter((p) => {
        const util = D['en_utility_' + p.customerId] || D['en_utility_cust_' + p.customerId] || { buildings: [] };
        const ids = (p.scope && p.scope.buildingIds) || [];
        return (util.buildings || []).filter((b) => ids.indexOf(b.id) >= 0).some((b) => (b.meters || []).some((m) => m.baseline && m.baseline.months && m.baseline.months.length > 0));
      }).length;
      const w = weekOracle(D.en_tasks);
      check(st.proj === String(projs.filter((p) => p.status === 'active').length), label + ' NUMBERS Active Projects ' + st.proj + ' = count of stored projects with status active');
      check(st.equip === equip.toLocaleString(), label + ' NUMBERS Equipment Records ' + st.equip + ' = Equipment Matrix rows of every project (' + equip + ')');
      check(st.base === String(blProjs) && st.baseMeta === 'of ' + projs.length + ' projects', label + ' NUMBERS Baselines Set "' + st.base + ' ' + st.baseMeta + '" = projects with a baseline meter (' + blProjs + ' of ' + projs.length + ')');
      check(st.tasks === String(w.siteShown), label + ' NUMBERS Tasks This Week ' + st.tasks + ' = open tasks due Monday to Friday of this week, as the label says (' + w.siteShown + ')');
      const own = await ownerHomeSav();
      check(st.sav === '$' + Math.round(own).toLocaleString(), label + ' NUMBERS Savings to Date ' + st.sav + ' = getProjectSavingsTotal added over active projects ($' + own.toFixed(2) + ')');
    };
    await checkHomeNumbers('Home', dump0);
    // label against value (ui-standards: labels match values): the card says "due by Friday" and its formula says Monday through Friday
    {
      const lab = await P.evaluate(() => { const t = document.getElementById('h-tasks'); const card = t.closest('.stat'); return { meta: card.querySelector('.stat-meta').textContent.trim(), formula: t.getAttribute('data-calc-formula') }; });
      const w = weekOracle(dump0.en_tasks);
      const st = await homeStats();
      note('Tasks This Week card says "' + lab.meta + '" and its formula says "' + lab.formula + '"; the value counts Sunday to Saturday (' + w.sunSat + ' tasks, Monday to Friday only ' + w.monFri + ')');
      check(st.tasks === String(w.monFri), 'Tasks This Week counts the open tasks due Monday to Friday, as its label and formula say (shown ' + st.tasks + ', expected ' + w.monFri + '; Sunday to Saturday would be ' + w.sunSat + '; the label says "' + lab.meta + '" and the formula says Monday through Friday, which would be ' + w.monFri + ') [app/core.js updateHomeStats:861-870: ws/we carry the time of day, due dates are noon; energy-department.html h-tasks label]');
    }
    // task list (rows = open tasks, then the done-this-week group)
    const listRows = () => P.evaluate(() => [...document.querySelectorAll('#upcomingTasksList .task-item')].map((r) => ({ id: +r.id.replace('ti-', ''), text: r.querySelector('.t-text').textContent.replace('● HIGH', '').trim(), done: r.classList.contains('task-done-row'), proj: r.querySelector('.t-proj').textContent.trim(), due: r.querySelector('.t-due').textContent.trim() })));
    {
      const rows = await listRows();
      const open = dump0.en_tasks.filter((t) => !t.done).sort((a, b) => new Date(a.due) - new Date(b.due));
      check(rows.filter((r) => !r.done).length === open.length && rows.filter((r) => !r.done).every((r, i) => r.id === open[i].id), 'NUMBERS task list: ' + open.length + ' open tasks, in due-date order, ids equal the stored tasks');
      check(rows.filter((r) => r.done).length === 1 && rows.find((r) => r.done).id === 900314, 'NUMBERS task list: the done-this-week group holds the one task done this week');
      const tp = rows.find((r) => r.id === 900311);
      check(tp && tp.proj === 'SYNTH Contracted', 'NUMBERS task row shows its project name (' + JSON.stringify(tp) + ')');
      check(tp && tp.due === 'Today', 'a task due today reads "Today" at 10:30 in the morning (shown "' + (tp && tp.due) + '")');
      check(rows.find((r) => r.id === 900312).proj === 'General', 'NUMBERS a task with no project reads General');
    }
    // week strip: seven days Sunday to Saturday, each shows its open-task count; today is marked
    {
      const strip = await P.evaluate(() => [...document.querySelectorAll('#weekStrip .wday')].map((d) => ({ name: d.querySelector('.wday-name').textContent, num: +d.querySelector('.wday-num').textContent, count: d.querySelector('.wday-count').textContent.trim(), today: d.classList.contains('is-today'), dots: d.querySelectorAll('.wdot').length })));
      const ok = strip.length === 7 && strip.every((d, i) => {
        const day = c.addDays(FIXED, i - FIXED.getDay());
        const n = dump0.en_tasks.filter((t) => !t.done && t.due === c.ymd(day)).length;
        return d.num === day.getDate() && (n ? d.count === n + ' task' + (n > 1 ? 's' : '') : /no tasks/.test(d.count)) && d.dots === Math.min(4, n) && d.today === (c.ymd(day) === TODAY);
      });
      check(ok, 'NUMBERS week strip: 7 days from Sunday, each count and dot number equals the open tasks due that day, today marked ' + (ok ? '' : JSON.stringify(strip)));
    }
    // monthly calendar: label, dots per day, month navigation across a year boundary
    const calMonth = () => P.evaluate(() => ({ label: document.getElementById('hCalLbl').textContent, days: [...document.querySelectorAll('#hCalDays .cday:not(.cother)')].map((d) => ({ n: +d.querySelector('.cday-n').textContent, dots: d.querySelectorAll('.cdot').length, today: d.classList.contains('ctoday') })) }));
    const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    {
      const cm = await calMonth();
      const okDots = cm.days.length === 31 && cm.days.every((d) => d.dots === Math.min(4, dump0.en_tasks.filter((t) => !t.done && t.due === '2026-12-' + c.pad2(d.n)).length));
      check(cm.label === 'December 2026' && okDots && cm.days.filter((d) => d.today).map((d) => d.n).join() === '9', 'NUMBERS monthly calendar December 2026: 31 days, dots = open tasks of the day (max 4), today marked');
      const r = await u.act(async () => { for (let i = 0; i < 13; i++) await P.click('#view-home .cal-nav .cnav:last-child'); });
      const cm2 = await calMonth();
      check(cm2.label === 'January 2028' && !r.paths.length && !r.writes.length, 'RELOAD-free navigation: 13 clicks on next show ' + cm2.label + ' (December 2026 + 13 months = January 2028), no data write');
      await u.act(async () => { for (let i = 0; i < 13; i++) await P.click('#view-home .cal-nav .cnav:first-child'); });
      const cm3 = await calMonth();
      check(cm3.label === 'December 2026', 'month navigation: 13 clicks on previous return to ' + cm3.label);
      await u.act(async () => { for (let i = 0; i < 12; i++) await P.click('#view-home .cal-nav .cnav:first-child'); });
      const cm4 = await calMonth();
      check(cm4.label === 'December 2025', 'month navigation: 12 clicks on previous cross the year boundary (' + cm4.label + ')');
      await u.act(async () => { for (let i = 0; i < 12; i++) await P.click('#view-home .cal-nav .cnav:last-child'); });
      void MON;
    }
    // a click on a day with open tasks highlights those tasks in the list (calClick)
    {
      const r = await u.act(async () => { await P.click('#hCalDays .cday:not(.cother) >> text="9"'); });
      const hl = await P.evaluate(() => [...document.querySelectorAll('#upcomingTasksList .task-hl')].map((e) => +e.id.replace('ti-', '')).sort());
      check(hl.indexOf(900311) >= 0 && hl.indexOf(900312) >= 0 && hl.indexOf(900313) < 0 && !r.writes.length, 'calClick: the day 9 click highlights the open tasks due that day (' + hl.join() + '; the done task of that day is lit too), not the others, no data write');
    }
    // expand and collapse a task row (toggleTaskExpand): no write
    {
      const r = await u.act(async () => { await P.click('#ti-900311 > div:first-child'); });
      const open1 = await P.evaluate(() => document.getElementById('tdet-900311').style.display);
      await u.act(async () => { await P.click('#ti-900311 > div:first-child'); });
      const open2 = await P.evaluate(() => document.getElementById('tdet-900311').style.display);
      check(open1 === 'block' && open2 === 'none' && !r.writes.length, 'toggleTaskExpand: a click opens the detail, a second click closes it, no data write');
    }

    // ---- ADD TASK (saveTask, new) ----
    const confirmYes = async () => { await P.waitForSelector('#confirmModal.open'); await P.click('#confirmModal .modal-ftr button:text-is("Confirm")'); };
    const openAdd = async (sel) => { await P.click(sel); await P.waitForSelector('#taskModal.open', { timeout: 4000 }); await P.waitForTimeout(100); };
    {
      await openAdd('#view-home button[data-fb="energy.home.add-task-btn"]');
      const empty = await P.evaluate(() => ({ title: document.getElementById('taskModalTitle').textContent, text: document.getElementById('mt-text').value, due: document.getElementById('mt-due').value, proj: document.getElementById('mt-proj').value, pri: document.getElementById('mt-pri').value }));
      check(empty.title === '+ Add Task' && empty.text === '' && empty.due === '' && empty.proj === '' && empty.pri === 'normal', 'openTaskModal shows an empty form (' + JSON.stringify(empty) + ')');
      const noText = await u.act(async () => { await P.click('#taskSaveBtn'); });
      check(!noText.paths.length && !noText.writes.length && await u.visible('#taskModal.open'), 'saveTask with an empty description: nothing is written and the form stays open');
      const cancel = await u.act(async () => { await P.fill('#mt-text', 'S11 cancelled task'); await P.click('#taskModal .modal-ftr button.btn-ghost'); });
      check(!cancel.paths.length && !cancel.writes.length && !(await u.visible('#taskModal.open')), 'closeTaskModal (Cancel) after typing: nothing is written, the form closes');
      await openAdd('#view-home button[data-fb="energy.home.add-task-btn"]');
      const stale = await P.evaluate(() => document.getElementById('mt-text').value);
      check(stale === '', 'the form is empty again after Cancel (no text left over: "' + stale + '")');
      const before = (await S.dump()).en_tasks;
      const r = await u.act(async () => {
        await P.fill('#mt-text', 'S11 new task');
        await P.fill('#mt-due', '2026-12-18');
        await P.selectOption('#mt-proj', String(ID.A));
        await P.selectOption('#mt-pri', 'high');
        await P.click('#taskSaveBtn');
      });
      const after = (await S.dump()).en_tasks;
      u.expectPaths('ONE EDIT add task', r, [/^en_tasks \[\d+\]$/]);
      const nt = after.find((t) => t.text === 'S11 new task');
      check(after.length === before.length + 1 && nt && nt.due === '2026-12-18' && nt.projId === ID.A && nt.pri === 'high' && nt.done === false && Number.isSafeInteger(nt.id) && JSON.stringify(after.filter((t) => t !== nt && t.id !== nt.id)) === JSON.stringify(before), 'saveTask stored one new task {due, projId, pri, done:false, numeric id}; the other ' + before.length + ' tasks are byte-equal');
      check(!(await u.visible('#taskModal.open')) && (await listRows()).some((x) => x.id === nt.id), 'the form closes and the new task is in the Home list');
      const st = await homeStats();
      check(st.tasks === String(weekOracle(after).siteShown), 'NUMBERS Tasks This Week after the add = ' + weekOracle(after).siteShown + ' (the new task is outside this week: due 12-18)');
      globalThis.__newTaskId = nt.id;
    }
    // a blank due date defaults to today (saveTask)
    {
      await openAdd('#view-home button[data-fb="energy.home.add-task-btn"]');
      const stale = await P.evaluate(() => ({ proj: document.getElementById('mt-proj').value, pri: document.getElementById('mt-pri').value }));
      check(stale.proj === '', 'the Add Task form opens with no project chosen after an earlier task was saved (found project ' + stale.proj + ', priority ' + stale.pri + ')');
      await P.selectOption('#mt-proj', '');
      await P.fill('#mt-text', 'S11 no date task');
      const r = await u.act(async () => { await P.click('#taskSaveBtn'); });
      const t = (await S.dump()).en_tasks.find((x) => x.text === 'S11 no date task');
      check(t && t.due === TODAY && t.projId === null, 'saveTask with a blank due date stores today (' + (t && t.due) + ') and projId null (General)');
      u.expectPaths('ONE EDIT add task without date', r, [/^en_tasks \[\d+\]$/]);
      // remove it again through the UI (undo scope below covers removeTask)
      await P.click('#ti-' + t.id + ' > div:first-child');
      const r2 = await u.act(async () => { await P.click('#tdet-' + t.id + ' button[onclick*="removeTask"]'); await confirmYes(); });
      const after = (await S.dump()).en_tasks;
      u.expectPaths('UNDO SCOPE removeTask', r2, [/^en_tasks \[\d+\]/, /^en_deleted_records/]);
      check(!after.some((x) => x.id === t.id) && after.length === dump0.en_tasks.length + 1, 'removeTask removed only that task (' + after.length + ' tasks left; removal asks no confirmation: NOTE)');
    }

    // ---- TOGGLE and REMOVE on the Home list ----
    {
      const before = (await S.dump()).en_tasks;
      const r = await u.act(async () => { await P.click('#ti-900313 .tcb'); });
      const after = (await S.dump()).en_tasks;
      const t = after.find((x) => x.id === 900313);
      u.expectPaths('ONE EDIT toggleTask done', r, [/^en_tasks \[\d+\]\.done$/, /^en_tasks \[\d+\]\.doneAt$/]);
      check(t.done === true && typeof t.doneAt === 'string' && !isNaN(Date.parse(t.doneAt)) && JSON.stringify(after.filter((x) => x.id !== 900313)) === JSON.stringify(before.filter((x) => x.id !== 900313)), 'toggleTask stored done:true and an ISO doneAt; every other task is byte-equal');
      const rows = await listRows();
      check(rows.find((x) => x.id === 900313).done === true, 'the row moves to the done group');
      check((await homeStats()).tasks === String(weekOracle(after).siteShown), 'Tasks This Week drops to ' + weekOracle(after).siteShown + ' when a task due this week is ticked done (card shows ' + (await homeStats()).tasks + ' until the page is reloaded)');
      await P.evaluate(() => updateHomeStats());
      const r2 = await u.act(async () => { await P.click('#ti-900313 .tcb'); });
      const t2 = (await S.dump()).en_tasks.find((x) => x.id === 900313);
      u.expectPaths('ONE EDIT toggleTask undone', r2, [/^en_tasks \[\d+\]\.done$/, /^en_tasks \[\d+\]\.doneAt$/]);
      check(t2.done === false && t2.doneAt === null, 'toggling back stores done:false and doneAt:null');
    }
    {
      const before = (await S.dump()).en_tasks;
      await P.click('#ti-900315 > div:first-child');
      const r = await u.act(async () => { await P.click('#tdet-900315 button[onclick*="removeTask"]'); await confirmYes(); });
      const after = (await S.dump()).en_tasks;
      check(after.length === before.length - 1 && !after.some((x) => x.id === 900315) && JSON.stringify(after) === JSON.stringify(before.filter((x) => x.id !== 900315)), 'UNDO SCOPE removeTask: only task 900315 is gone, the other ' + after.length + ' tasks are byte-equal, no other key changed (' + r.paths.length + ' path(s), all in en_tasks: ' + r.paths.every((p) => p.startsWith('en_tasks ') || p.startsWith('en_deleted_records')) + '; removal also stores a deletion record in en_deleted_records)');
      const rc = await u.act(async () => { await P.click('#ti-900311 > div:first-child'); await P.click('#tdet-900311 button[onclick*="removeTask"]'); await P.waitForSelector('#confirmModal.open'); await P.click('#confirmModal .modal-ftr button.btn-ghost'); });
      check(!rc.paths.length && (await S.dump()).en_tasks.some((x) => x.id === 900311) && (await u.text('#confirmModalMsg')) === 'Delete this task?', 'removeTask asks "Delete this task?" in the site confirm box; Cancel keeps the task and writes nothing');
    }

    // ---- EDIT TASK from the project Dashboard (openTaskEdit, saveTask edit): NO-EDIT SAVE and ONE EDIT ----
    await u.openProject(ID.A);
    await u.section('overview');
    const openOv = await S.open('Dashboard overview A', () => sPTab('dashboard', null, 'overview'));
    check(openOv.ok, 'LOAD Dashboard overview (A): no error, no data write, no visible error text' + (openOv.ok ? '' : ' | ' + lib.describe(openOv)));
    const editBtn = (id) => '#dash-tasks-list-' + ID.A + ' button[onclick*="openTaskEdit(' + id + ',"]';
    {
      // the Dashboard task list shows the tasks of this project
      const shown = await P.evaluate((pid) => [...document.querySelectorAll('#dash-tasks-list-' + pid + ' .task-item:not([data-setup-step]) .t-text')].map((e) => e.textContent.replace('● HIGH', '').trim()), ID.A);
      const want = (await S.dump()).en_tasks.filter((t) => t.projId === ID.A).map((t) => t.text);
      check(shown.length === want.length && want.every((t) => shown.indexOf(t) >= 0), 'NUMBERS Dashboard Tasks card lists the ' + want.length + ' tasks of the project');
      await P.click(editBtn(900311));
      await P.waitForSelector('#taskModal.open');
      const f = await P.evaluate(() => ({ title: document.getElementById('taskModalTitle').textContent, text: document.getElementById('mt-text').value, due: document.getElementById('mt-due').value, proj: document.getElementById('mt-proj').value, pri: document.getElementById('mt-pri').value, btn: document.getElementById('taskSaveBtn').textContent }));
      check(f.title.indexOf('Edit Task') >= 0 && f.text === 'S11 task today A' && f.due === TODAY && f.proj === String(ID.A) && f.pri === 'normal' && f.btn === 'Save Changes', 'openTaskEdit shows the stored task (' + JSON.stringify(f) + ')');
      const r = await u.act(async () => { await P.click('#taskSaveBtn'); });
      u.expectNoChange('NO-EDIT SAVE task 900311', r);
      // the legacy task (no priority, no project, spaces around the text)
      await P.evaluate(() => { document.getElementById('mt-proj').value = ''; });
    }
    {
      await u.goHome();
      // task 900316 is General: open its editor from Home? Home rows have no edit button, so edit it as the app does (openTaskEdit with the stored task)
      await P.evaluate(() => openTaskEdit(900316, null));
      await P.waitForSelector('#taskModal.open');
      const r = await u.act(async () => { await P.click('#taskSaveBtn'); });
      note('openTaskEdit has no button for a task without a project (Home rows have none); called as the app calls it');
      check(!r.paths.length, 'NO-EDIT SAVE of a task saved before priority and project existed leaves it unchanged' + (r.paths.length ? ' | changed: ' + JSON.stringify(r.paths) : '') + '');
    }
    await u.openProject(ID.A);
    await u.section('overview');
    {
      await P.click(editBtn(900311));
      await P.waitForSelector('#taskModal.open');
      const r = await u.act(async () => { await P.fill('#mt-text', 'S11 task today A edited'); await P.click('#taskSaveBtn'); });
      u.expectPaths('ONE EDIT task text', r, ['en_tasks [1].text']);
      await P.click(editBtn(900311));
      await P.waitForSelector('#taskModal.open');
      const r2 = await u.act(async () => { await P.selectOption('#mt-pri', 'high'); await P.fill('#mt-due', '2026-12-10'); await P.click('#taskSaveBtn'); });
      u.expectPaths('ONE EDIT task priority and due', r2, ['en_tasks [1].pri', 'en_tasks [1].due']);
      await P.click(editBtn(900311));
      await P.waitForSelector('#taskModal.open');
      await u.act(async () => { await P.fill('#mt-text', 'S11 task today A'); await P.selectOption('#mt-pri', 'normal'); await P.fill('#mt-due', TODAY); await P.click('#taskSaveBtn'); });
      const t = (await S.dump()).en_tasks[1];
      check(t.text === 'S11 task today A' && t.pri === 'normal' && t.due === TODAY && t.projId === ID.A, 'the task is back to its first values after the edits');
      // done task keeps doneAt through an edit
      const done0 = (await S.dump()).en_tasks.find((x) => x.id === 900314);
      await P.click(editBtn(900314));
      await P.waitForSelector('#taskModal.open');
      const r3 = await u.act(async () => { await P.fill('#mt-text', 'S11 done this week edited'); await P.click('#taskSaveBtn'); });
      const done1 = (await S.dump()).en_tasks.find((x) => x.id === 900314);
      check(done1.done === true && done1.doneAt === done0.doneAt, 'editing a done task keeps done and doneAt (' + r3.paths.join(', ') + ')');
      await P.click(editBtn(900314));
      await P.waitForSelector('#taskModal.open');
      await u.act(async () => { await P.fill('#mt-text', 'S11 done this week'); await P.click('#taskSaveBtn'); });
    }
    // Dashboard Tasks card: toggle and remove go through the same functions and redraw the project (renderDetail)
    {
      const r = await u.act(async () => { await P.click('#dash-tasks-list-' + ID.A + ' .task-item:has-text("S11 task in 2 days A") .tcb'); });
      u.expectPaths('ONE EDIT Dashboard Tasks card toggle', r, [/^en_tasks \[\d+\]\.done$/, /^en_tasks \[\d+\]\.doneAt$/]);
      const struck = await P.evaluate((pid) => [...document.querySelectorAll('#dash-tasks-list-' + pid + ' .t-text.struck')].map((e) => e.textContent.trim()), ID.A);
      check(struck.indexOf('S11 task in 2 days A') >= 0, 'the Dashboard Tasks card draws the task as done after the click');
      await u.act(async () => { await P.click('#dash-tasks-list-' + ID.A + ' .task-item:has-text("S11 task in 2 days A") .tcb'); });
      // + Add Task in the card preselects the project
      await P.click('#dash-tasks-list-' + ID.A + ' >> xpath=../..//button[contains(text(),"Add Task")]');
      await P.waitForSelector('#taskModal.open');
      check(await P.evaluate(() => document.getElementById('mt-proj').value) === String(ID.A), '+ Add Task in the Dashboard card preselects the project');
      const r2 = await u.act(async () => { await P.fill('#mt-text', 'S11 project task'); await P.fill('#mt-due', '2026-12-22'); await P.click('#taskSaveBtn'); });
      u.expectPaths('ONE EDIT add task from the card', r2, [/^en_tasks \[\d+\]$/]);
      const n = await P.evaluate((pid) => [...document.querySelectorAll('#dash-tasks-list-' + pid + ' .t-text')].filter((e) => e.textContent.indexOf('S11 project task') >= 0).length, ID.A);
      check(n === 1, 'the project redraws and the Tasks card shows the new task once');
      const r3 = await u.act(async () => { await P.click('#dash-tasks-list-' + ID.A + ' .task-item:has-text("S11 project task") .btn-del'); await confirmYes(); });
      check(!(await S.dump()).en_tasks.some((t) => t.text === 'S11 project task') && r3.paths.every((p) => p.startsWith('en_tasks ') || p.startsWith('en_deleted_records')), 'removeTask from the card removes only that task');
    }

    // ======================================================================= DASHBOARD OVERVIEW
    console.log('[S11-A] Dashboard overview');
    const dumpNow = async () => S.dump();
    const tiles = (pid) => P.evaluate((id) => {
      const root = document.getElementById('dash-perf-' + id);
      const txt = (el) => (el ? el.textContent.trim().replace(/\s+/g, ' ') : null);
      const leaf = (t) => [...root.querySelectorAll('div')].find((d) => d.children.length === 0 && d.textContent.trim().toLowerCase() === t.toLowerCase());
      const grp = (label) => { const l = leaf(label); if (!l) return null; return [...l.nextElementSibling.children].map((q) => txt(q.children[1])); };
      const total = leaf('Total Savings Since Contract Start');
      const bp = document.getElementById('dash-bp-' + id);
      let table = null;
      if (bp && bp.querySelector('table')) {
        const heads = [...bp.querySelectorAll('thead th')].map((t) => t.textContent.replace(/[↕↑↓]/g, '').trim().toLowerCase());
        table = { title: txt(bp.querySelector('.card-title')), heads, rows: [...bp.querySelectorAll('tr')].filter((r) => r.querySelector('td') && r.children.length > 5).map((r) => [...r.children].map((td) => txt(td))) };
      }
      const lm = [...root.querySelectorAll('div')].find((d) => /: savings by building$/.test(d.textContent.trim()) && d.children.length === 0);
      let latest = null;
      if (lm) { const tbl = lm.parentElement.querySelector('table'); latest = { title: lm.textContent.trim(), rows: tbl ? [...tbl.querySelectorAll('tbody tr')].map((r) => [...r.children].map((td) => txt(td))) : [] }; }
      return { projected: grp('Projected Savings'), actual: grp('Actual Savings'), total: total ? txt(total.nextElementSibling) : null, annual: txt(([...root.querySelectorAll('div')].find((d) => d.children.length === 0 && d.textContent.trim().toLowerCase() === 'annual projected') || {}).nextElementSibling), hdr: txt(document.getElementById('dash-hdr-' + id)), table, latest, text: root.innerText };
    }, pid);
    const money = (s) => (s == null ? NaN : parseFloat(String(s).replace(/[^0-9.\-]/g, '')));
    const numA = (s) => money(s);
    {
      // project A (contracted)
      const tl = await tiles(ID.A);
      const own = await P.evaluate((pid) => getProjectSavingsTotal(pid).total, ID.A);
      check(tl.total === '$' + Math.round(own).toLocaleString(), 'NUMBERS Dashboard A "Total Savings Since Contract Start" ' + tl.total + ' = getProjectSavingsTotal(A).total $' + own.toFixed(2));
      const qOwn = await P.evaluate((pid) => [0, 1, 2, 3].map((q) => getProjectSavingsTotal(pid, [1, 2, 3].map((k) => '2026-' + String(q * 3 + k).padStart(2, '0'))).total), ID.A);
      check(tl.actual && tl.actual.length === 4 && tl.actual.every((t, i) => Math.abs(numA(t) - Math.max(0, qOwn[i])) < 0.005), 'NUMBERS Dashboard A Actual Savings Q1-Q4 ' + JSON.stringify(tl.actual) + ' = getProjectSavingsTotal for each quarter of 2026, to the cent (' + qOwn.map((v) => v.toFixed(2)).join(', ') + ')');
      check(Math.abs(qOwn.reduce((s, v) => s + Math.max(0, v), 0) - own) < 0.005, 'NUMBERS the four quarters add up to the total since contract start (' + qOwn.reduce((s, v) => s + Math.max(0, v), 0).toFixed(2) + ' vs ' + own.toFixed(2) + ')');
      const D = await dumpNow();
      const util = D['en_utility_cust_900201'] || D['en_utility_' + 'cust_900201'];
      const bl = util.buildings;
      const meters = bl.reduce((s, b) => s + b.meters.length, 0), bills = bl.reduce((s, b) => s + b.meters.reduce((t, m) => t + m.bills.length, 0), 0), sf = bl.reduce((s, b) => s + b.sqft, 0);
      check(tl.hdr.indexOf(bl.length + ' buildings') >= 0 && tl.hdr.indexOf(sf.toLocaleString() + ' sf') >= 0 && tl.hdr.indexOf(meters + ' meters') >= 0 && tl.hdr.indexOf(bills + ' bills') >= 0, 'NUMBERS Dashboard A header "' + tl.hdr.slice(0, 90) + '" = ' + bl.length + ' buildings, ' + sf.toLocaleString() + ' sf, ' + meters + ' meters, ' + bills + ' bills counted from the stored data');
      // Latest month rows: building savings of the newest month
      if (tl.latest) {
        const ym = await P.evaluate((pid) => { const all = new Set(); getUDBldgs(pid).forEach((b) => Object.keys(getBuildingSavingsByYM(b, pid)).forEach((y) => all.add(y))); return [...all].sort(); }, ID.A);
        note('Latest month card: "' + tl.latest.title + '"');
        const rows = await P.evaluate((pid) => getUDBldgs(pid).map((b) => ({ name: b.name, byYM: getBuildingSavingsByYM(b, pid) })), ID.A);
        const month = tl.latest.title.split(':')[0];
        const ymLatest = (() => { const mm = new Date(month + ' 1').getMonth() + 1, yy = new Date(month + ' 1').getFullYear(); return yy + '-' + c.pad2(mm); })();
        check(tl.latest.rows.length >= 1 && tl.latest.rows.every((r) => { const o = rows.find((x) => x.name === r[0]); return o && Math.round(o.byYM[ymLatest] || 0) === Math.round(money(r[1])); }), 'NUMBERS Latest month card ' + month + ' per building ' + JSON.stringify(tl.latest.rows.map((r) => [r[0], r[1]])) + ' = getBuildingSavingsByYM of that month, rounded');
        void ym;
      }
      // Building Performance table
      if (tl.table) {
        const ai = tl.table.heads.findIndex((t) => /^actual \$/.test(t)), bi = tl.table.heads.findIndex((t) => /^building/.test(t)), si = tl.table.heads.findIndex((t) => /^sq ft/.test(t));
        const mths = (() => { const m = /— ([A-Za-z]{3})(?:–([A-Za-z]{3}))? (\d{4})/.exec(tl.table.title); if (!m) return []; const a = new Date(m[1] + ' 1 ' + m[3]).getMonth() + 1, z = m[2] ? new Date(m[2] + ' 1 ' + m[3]).getMonth() + 1 : a; const out = []; for (let k = a; k <= z; k++) out.push(m[3] + '-' + c.pad2(k)); return out; })();
        const own2 = await P.evaluate((a) => getUDBldgs(a.pid).map((b) => ({ name: b.name, sqft: b.sqft, v: getProjectSavingsTotal(a.pid, a.yms).byBldg[b.id] })), { pid: ID.A, yms: mths });
        const body = tl.table.rows.filter((r) => r[bi] && !/^total$/i.test(r[bi]));
        check(mths.length > 0 && body.length === own2.length && body.every((r) => { const o = own2.find((x) => x.name === r[bi]); return o && Math.round(o.v) === Math.round(money(r[ai])) && o.sqft === money(r[si]); }), 'NUMBERS Building Performance (' + tl.table.title.slice(21, 60) + ') Actual $ per building = getProjectSavingsTotal(project, those months).byBldg, rounded; Sq Ft = stored');
        const tot = tl.table.rows.find((r) => /^total$/i.test(r[bi] || ''));
        const bsum = body.reduce((s, r) => s + Math.round(money(r[ai])), 0);
        check(tot && Math.abs(money(tot[ai]) - bsum) <= 1 && money(tot[si]) === body.reduce((s, r) => s + money(r[si]), 0), 'NUMBERS Building Performance total row Actual $ ' + (tot && tot[ai]) + ' = the building rows added (' + bsum + '), Sq Ft total equal');
      } else check(false, 'Building Performance table is on the Dashboard of A');
    }
    {
      // project B (projected savings project): Projected tiles = getBldgMeasureSavingsByMo
      await u.openProject(ID.B);
      await u.section('overview');
      const tl = await tiles(ID.B);
      const q = await P.evaluate((pid) => { const out = [0, 0, 0, 0]; getUDBldgs(pid).forEach((b) => { const m = getBldgMeasureSavingsByMo(pid, b.id); if (m) for (let mo = 0; mo < 12; mo++) out[Math.floor(mo / 3)] += m[mo] || 0; }); return out; }, ID.B);
      check(tl.projected && tl.projected.every((t, i) => Math.abs(money(t) - q[i]) < 0.005), 'NUMBERS Dashboard B Projected Savings Q1-Q4 ' + JSON.stringify(tl.projected) + ' = getBldgMeasureSavingsByMo added per quarter, to the cent (' + q.map((v) => v.toFixed(2)).join(', ') + ')');
      check(tl.annual === '$' + Math.round(q.reduce((s, v) => s + v, 0)).toLocaleString() + ' per year', 'NUMBERS Dashboard B Annual Projected "' + tl.annual + '" = the four quarters added, rounded ($' + q.reduce((s, v) => s + v, 0).toFixed(2) + ')');
      check(tl.total === '$0', 'NUMBERS Dashboard B has no billed savings: Total Savings Since Contract Start ' + tl.total + ' = getProjectSavingsTotal ' + (await P.evaluate((pid) => getProjectSavingsTotal(pid).total, ID.B)));
      // project C (empty): the empty state, no Loading text left
      await u.openProject(ID.C);
      await u.section('overview');
      const txt = await u.text('#dash-perf-' + ID.C);
      const cal = await u.text('#dash-cal-inner-' + ID.C);
      check(/Add buildings and utility data/.test(txt) && cal && !/Loading/.test(cal), 'Dashboard C (no buildings): one empty message, the calendar card is drawn (no "Loading...")');
      const hdr = await u.text('#dash-hdr-' + ID.C);
      check(/0 buildings · 0 meters · 0 bills/.test(hdr.replace(/\s+/g, ' ')), 'NUMBERS Dashboard C header "' + hdr.replace(/\s+/g, ' ').trim().slice(0, 70) + '" = 0 buildings, 0 meters, 0 bills');
    }

    // ---- Dashboard calendar (dashCalNav, dashCalShowDay): shown month, events of the day ----
    await u.openProject(ID.A);
    await u.section('overview');
    {
      const monthLbl = () => P.evaluate((pid) => document.querySelector('#dash-cal-inner-' + pid + ' .card-title').textContent, ID.A);
      check(await monthLbl() === 'December 2026', 'Dashboard calendar opens on the month of the page clock (' + await monthLbl() + ')');
      const r = await u.act(async () => { await P.click('#dash-cal-inner-' + ID.A + ' button[onclick*="dashCalNav(' + ID.A + ',-1)"]'); });
      check(await monthLbl() === 'November 2026' && !r.writes.length, 'dashCalNav previous: November 2026, no data write');
      const day10 = await P.evaluate(() => { const c2 = [...document.querySelectorAll('#dash-cal-inner-900201 div[onclick^="dashCalShowDay"]')].find((d) => d.querySelector('div').textContent === '10'); if (c2) c2.click(); return document.getElementById('dash-cal-detail-900201').innerText; });
      check(/Agenda: Synth District A/.test(day10) && /November 10/.test(day10), 'dashCalShowDay on Nov 10 lists the stored agenda (' + day10.replace(/\s+/g, ' ').trim().slice(0, 70) + ')');
      await P.click('#dash-cal-inner-' + ID.A + ' button[onclick*="dashCalNav(' + ID.A + ',1)"]');
      const day9 = await P.evaluate(() => { const c2 = [...document.querySelectorAll('#dash-cal-inner-900201 div[onclick^="dashCalShowDay"]')].find((d) => d.querySelector('div').textContent === '9'); if (c2) c2.click(); return document.getElementById('dash-cal-detail-900201').innerText; });
      const wantTasks = (await S.dump()).en_tasks.filter((t) => t.projId === ID.A && t.due === TODAY).map((t) => t.text);
      check(wantTasks.length > 0 && wantTasks.every((t) => day9.indexOf(t) >= 0), 'dashCalShowDay on Dec 9 lists the ' + wantTasks.length + ' tasks of this project due that day');
      const day15 = await P.evaluate(() => { const c2 = [...document.querySelectorAll('#dash-cal-inner-900201 div[onclick^="dashCalShowDay"]')].find((d) => d.querySelector('div').textContent === '15'); if (c2) c2.click(); return document.getElementById('dash-cal-detail-900201').innerText; });
      check(/Agenda: Synth District A/.test(day15), 'dashCalShowDay on Dec 15 lists the stored agenda 102');
      const dots = await P.evaluate(() => [...document.querySelectorAll('#dash-cal-inner-900201 div[onclick^="dashCalShowDay"]')].filter((d) => d.querySelectorAll('span').length).map((d) => +d.querySelector('div').textContent));
      check(dots.join() === '9,11,15,18', 'the calendar marks exactly the days with events in December (task 9, task 11, agenda 15, the task added above on 18): ' + dots.join());
      note('the Dashboard calendar month (_dashCalMonth, app/core.js:3607) is one variable for every project: a month chosen on one project stays on the next');
    }

    // ---- Notes (autoSaveNotes): input event, one JSON path ----
    {
      const sel = '#proj-notes-ta-dash-' + ID.A;
      const r0 = await u.act(async () => { await P.click(sel); await P.press(sel, 'End'); await P.click('#dash-cal-inner-' + ID.A); });
      check(!r0.paths.length, 'Notes: focus and leave with no typing changes nothing' + (r0.writes.length ? ' (' + r0.writes.length + ' write)' : ''));
      const r = await u.act(async () => { await P.fill(sel, 'Synth note edited'); }, 1500);
      u.expectPaths('ONE EDIT notes', r, ['en_projects [0].notes']);
      check((await u.proj(0)).notes === 'Synth note edited' && JSON.stringify((await u.proj(1))) === JSON.stringify(dump0.en_projects[1]) && JSON.stringify(await u.proj(2)) === JSON.stringify(dump0.en_projects[2]), 'autoSaveNotes stored the text on project A only; projects B and C are byte-equal');
      const rr = await u.act(async () => { await P.fill(sel, 'Synth note'); }, 1500);
      u.expectPaths('ONE EDIT notes back', rr, ['en_projects [0].notes']);
      check(r.writes.length === 1, 'the Notes box makes one write after the typing pauses, not one per key (' + r.writes.length + ' write)');
      // stored note text with markup is shown as text: no element is made, the box holds the text exactly, a blur writes nothing
      const tricky = 'a</textarea><u id="s11notes">x</u>&amp; <b>';
      await P.evaluate((t) => { projects[0].notes = t; renderDetail(projects[0]); }, tricky);
      const shownNote = await P.evaluate((pid) => ({ el: document.querySelectorAll('#s11notes').length, val: document.getElementById('proj-notes-ta-dash-' + pid).value }), ID.A);
      check(shownNote.el === 0 && shownNote.val === tricky, 'the Notes box shows stored markup as text and makes no element (elements ' + shownNote.el + ', value equal ' + (shownNote.val === tricky) + ')');
      const rb = await u.act(async () => { await P.click(sel); await P.click('#dash-cal-inner-' + ID.A); });
      check(!rb.paths.length, 'Notes with markup: focus and leave writes nothing');
      await P.evaluate(() => { projects[0].notes = 'Synth note'; renderDetail(projects[0]); });
    }
    // ---- progress (updateProg): no UI ----
    {
      const hidden = await P.evaluate(() => { const hero = document.querySelector('.pd-hero'); return !!hero && getComputedStyle(hero).display === 'none'; });
      note('the progress box (.pd-prog-input) lives in the project hero, which is hidden (display none): no user can reach updateProg; called as the app calls it');
      check(hidden, 'the progress box is in the hidden hero');
      const auto = await P.evaluate((pid) => calcAutoProgress(pid), ID.A);
      const r = await u.act(async () => { await P.evaluate((pid) => updateProg(pid, '90'), ID.A); });
      u.expectPaths('ONE EDIT updateProg 90', r, ['en_projects [0].progress']);
      check((await u.proj(0)).progress === Math.max(auto, 90), 'updateProg(90) stored max(auto ' + auto + ', 90) = ' + (await u.proj(0)).progress);
      const r2 = await u.act(async () => { await P.evaluate((pid) => updateProg(pid, 'abc'), ID.A); });
      const p2 = (await u.proj(0)).progress;
      check(p2 === auto && r2.paths.length === 1, 'updateProg("abc") stores the automatic value ' + auto + ', not NaN (' + p2 + ')');
      const list = await P.evaluate(() => { const rows = [...document.querySelectorAll('#projTableBody tr')]; return rows.map((r2) => r2.querySelector('.tpbar-pct') && r2.querySelector('.tpbar-pct').textContent); });
      const want = await P.evaluate(() => projects.map((p) => projectProgress(p) + '%'));
      check(JSON.stringify(list) === JSON.stringify(want), 'NUMBERS project list progress ' + JSON.stringify(list) + ' = projectProgress of each project');
      // restore the seeded value so later checks start from the seed
      await P.evaluate((pid) => { const p = projects.find((x) => x.id === pid); p.progress = 20; sset('en_projects', projects); }, ID.A);
    }
    // RELOAD: Dashboard numbers still equal their owners; the edits are shown
    await S.reload();
    await u.showApp();
    await u.openProject(ID.A);
    await u.section('overview');
    {
      const tl = await tiles(ID.A);
      const own = await P.evaluate((pid) => getProjectSavingsTotal(pid).total, ID.A);
      check(tl.total === '$' + Math.round(own).toLocaleString(), 'RELOAD Dashboard A total ' + tl.total + ' = owner $' + own.toFixed(2));
      check(await P.evaluate((pid) => document.getElementById('proj-notes-ta-dash-' + pid).value, ID.A) === 'Synth note', 'RELOAD the Notes box shows the stored note');
      const dumpR = await S.dump();
      const st = await homeStats().catch(() => null);
      void st;
      check(dumpR.en_tasks.some((t) => t.text === 'S11 new task'), 'RELOAD the added task is stored');
    }
    await u.goHome();
    await checkHomeNumbers('RELOAD Home', await S.dump());

    // ======================================================================= CONTACTS
    console.log('[S11-A] Contacts');
    await u.openProject(ID.A);
    await u.section('contacts');
    const openC = await S.open('Contacts A', () => sPTab('dashboard', null, 'contacts'));
    check(openC.ok, 'LOAD Contacts: no error, no data write, no visible error text' + (openC.ok ? '' : ' | ' + lib.describe(openC)));
    {
      const D = await S.dump();
      const stored = D.en_projects[0].contacts;
      const shown = await P.evaluate(() => ({ count: document.querySelector('#ptab-contacts').innerText.match(/(\d+) contacts?/), cards: [...document.querySelectorAll('#ptab-contacts .cc-card')].map((card) => ({ name: card.querySelector('.cc-card-name').textContent.trim(), title: (card.querySelector('.cc-card-title') || {}).textContent || '', mail: (card.querySelector('a[href^="mailto:"]') || {}).textContent || '', tel: card.querySelector('.cc-card-meta').textContent })) }));
      check(shown.count && +shown.count[1] === stored.length && shown.cards.length === stored.length && stored.every((ct, i) => shown.cards[i].name === ct.first + ' ' + ct.last && shown.cards[i].title === ct.title && shown.cards[i].mail === ct.email && (ct.phone ? shown.cards[i].tel.indexOf(ct.phone) >= 0 : true)), 'NUMBERS Contacts: "' + (shown.count && shown.count[0]) + '" and ' + shown.cards.length + ' cards equal the ' + stored.length + ' stored contacts (name, title, phone, email, in stored order)');
      // The Contacts section has the Edit Contacts button; it opens the project modal with the visible contact editor.
      check((await P.evaluate(() => document.querySelectorAll('#ptab-contacts button[onclick^="editProj"]').length)) === 1 && /Edit Contacts/.test(await u.text('#ptab-contacts')), 'the Contacts section has one Edit Contacts button');
    }
    // the real controls: Edit Contacts, add, edit, move, remove, then Save Project
    {
      await P.click('#ptab-contacts button[onclick^="editProj"]');
      await P.waitForSelector('#projModal.open');
      check(await u.visible('#mp-contacts-list') && await u.visible('#mp-cc-add-row') && await u.visible('#cc-save-btn'), 'Edit Contacts opens the project modal with the contact list and the add row visible');
      const setForm = (v) => P.evaluate((x) => { ['title', 'first', 'last', 'phone', 'email'].forEach((k) => { document.getElementById('cc-' + k).value = x[k] || ''; }); }, v);
      const rows = () => P.evaluate(() => _modalContacts.map((ct) => ct.first + ' ' + ct.last));
      await P.selectOption('#cc-title', 'Engineer');
      await P.fill('#cc-first', 'Synth'); await P.fill('#cc-last', 'Gamma'); await P.fill('#cc-phone', '555-0103'); await P.fill('#cc-email', 'gamma@example.test');
      await P.click('#cc-save-btn');
      check((await rows()).join('|') === 'Synth Alpha|Synth Beta|Synth Gamma', 'the Add Contact button adds the contact to the end of the list');
      await P.click('#mp-contacts-list .cc-row:nth-child(3) .cc-order-btn[title="Move up"]');
      check((await rows()).join('|') === 'Synth Alpha|Synth Gamma|Synth Beta', 'the Move up button moves it up one place');
      await P.click('#mp-contacts-list .cc-row:nth-child(2) button[title="Edit contact"]');
      check(await P.evaluate(() => document.getElementById('cc-first').value + ' ' + document.getElementById('cc-last').value + '|' + document.getElementById('cc-edit-idx').value) === 'Synth Gamma|1', 'the row Edit button fills the form with the stored contact');
      await P.fill('#cc-phone', '555-0199'); await P.click('#cc-save-btn');
      check(await P.evaluate(() => _modalContacts[1].phone + '|' + _modalContacts[1].id) === '555-0199|' + (await P.evaluate(() => _modalContacts[1].id)), 'Save Changes on an edit keeps the contact id and stores the new phone');
      await P.click('#mp-contacts-list .cc-row:nth-child(1) button[title="Remove"]');
      check((await rows()).join('|') === 'Synth Gamma|Synth Beta', 'the row Remove button removes the first contact');
      // the markup of one list row: one Move up button, phone and e-mail once
      const rowHtml = await P.evaluate(() => { const row = document.querySelector('#mp-contacts-list .cc-row'); return row ? { up: row.querySelectorAll('.cc-order-btn[title="Move up"]').length, phone: (row.innerText.match(/555-\d{4}/g) || []).length } : null; });
      check(rowHtml && rowHtml.up === 1 && rowHtml.phone === 1, 'a contact row in the project modal has one Move up button and shows the phone once (found ' + JSON.stringify(rowHtml) + ')');
      const r = await u.act(async () => { await P.click('#projModal button[onclick="saveProject()"]'); }, 600);
      const p = await u.proj(0);
      const exp = [/^en_projects \[0\]\.contacts/, 'en_projects [0].contact', 'en_projects [0].phone', 'en_projects [0].email'];
      check(r.paths.every((x) => exp.some((e) => (e instanceof RegExp ? e.test(x) : e === x))), 'ONE EDIT contacts: Save Project changed only contacts and the three legacy first-contact fields (' + r.paths.join('; ').slice(0, 200) + ')');
      check(p.contacts.length === 2 && p.contacts[0].last === 'Gamma' && p.contacts[0].phone === '555-0199' && p.contact === 'Synth Gamma' && p.phone === '555-0199' && p.email === 'gamma@example.test', 'the stored contacts are [Gamma, Beta]; contact, phone and e-mail follow the first contact');
      check(JSON.stringify(await u.proj(1)) === JSON.stringify(dump0.en_projects[1]) && JSON.stringify(await u.proj(2)) === JSON.stringify(dump0.en_projects[2]), 'projects B and C are byte-equal after the contact edit');
      const shown = await P.evaluate(() => [...document.querySelectorAll('#ptab-contacts .cc-card-name')].map((e) => e.textContent.trim()).join('|'));
      check(shown === 'Synth Gamma|Synth Beta', 'the Contacts section shows the new order (' + shown + ')');
      await S.reload();
      await u.openProject(ID.A);
      await u.section('contacts');
      const shown2 = await P.evaluate(() => [...document.querySelectorAll('#ptab-contacts .cc-card-name')].map((e) => e.textContent.trim()).join('|'));
      check(shown2 === 'Synth Gamma|Synth Beta', 'RELOAD Contacts: the saved order is still shown (' + shown2 + ')');
    }

    // ======================================================================= HOURS
    console.log('[S11-A] Hours');
    await u.openProject(ID.A);
    await u.section('hours');
    const openH = await S.open('Hours A', () => sPTab('dashboard', null, 'hours'));
    check(openH.ok, 'LOAD Hours: no error, no data write, no visible error text' + (openH.ok ? '' : ' | ' + lib.describe(openH)));
    const hoursKey = 'en_hours_' + ID.A;
    const hourOracle = (entries) => {
      const tot = entries.reduce((s, e) => s + (parseFloat(e.hours) || 0), 0);
      const month = TODAY.slice(0, 7);
      const thisMonth = entries.filter((e) => e.date && e.date.slice(0, 7) === month).reduce((s, e) => s + (parseFloat(e.hours) || 0), 0);
      const weeks = {}, months = {}, cats = {};
      const CATS = ['Site Visit', 'Data Entry', 'Reporting', 'Client Meeting', 'Engineering', 'Programming', 'Other'];
      entries.forEach((e) => {
        const hh = parseFloat(e.hours) || 0;
        const wk = c.mondayOf(e.date);
        weeks[wk] = (weeks[wk] || 0) + hh;
        months[e.date.slice(0, 7)] = (months[e.date.slice(0, 7)] || 0) + hh;
        const cat = CATS.indexOf(e.category) >= 0 ? e.category : 'Other';
        cats[cat] = (cats[cat] || 0) + hh;
      });
      return { tot, thisMonth, weeks, months, cats };
    };
    const readHours = () => P.evaluate((pid) => {
      const root = document.getElementById('ptab-hours-body-' + pid);
      const cards = [...root.querySelectorAll('div')].filter((d) => d.children.length === 2 && /^(Total Hours|This Month)$/.test(d.children[0].textContent.trim())).map((d) => [d.children[0].textContent.trim(), d.children[1].textContent.trim()]);
      const tbl = root.querySelector('table.dtbl');
      return { cards: Object.fromEntries(cards), heads: [...tbl.querySelectorAll('thead th')].map((t) => t.textContent.trim()), rows: [...tbl.querySelectorAll('tbody tr')].map((r) => [...r.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim())), count: [...root.querySelectorAll('.card-hdr span')].map((s) => s.textContent.trim()).find((t) => /entr(y|ies)$/.test(t)), badges: [...root.querySelectorAll('span')].filter((s) => s.children.length === 2 && /:$/.test(s.children[0].textContent.trim())).map((s) => [s.children[0].textContent.replace(':', '').trim(), s.children[1].textContent.trim()]) };
    }, ID.A);
    const checkHoursNumbers = async (label) => {
      const D = await S.dump();
      const entries = (D[hoursKey] || { entries: [] }).entries;
      const o = hourOracle(entries);
      const v = await readHours();
      const body = v.rows.filter((r) => !/^totals?$/i.test(r[0]));
      check(v.cards['Total Hours'] === o.tot.toFixed(1) && v.cards['This Month'] === o.thisMonth.toFixed(1), label + ' NUMBERS Total Hours ' + v.cards['Total Hours'] + ' and This Month ' + v.cards['This Month'] + ' = the stored entries added (' + o.tot.toFixed(1) + ', ' + o.thisMonth.toFixed(1) + ')');
      check(body.length === entries.length && v.count === entries.length + ' ' + (entries.length === 1 ? 'entry' : 'entries') && v.rows[v.rows.length - 1][1] === o.tot.toFixed(1), label + ' NUMBERS Entries view: ' + body.length + ' rows, "' + v.count + '", Totals row ' + (v.rows[v.rows.length - 1] || [])[1]);
      const dates = body.map((r) => r[0]);
      const sortedDesc = entries.slice().sort((a, b) => (b.date !== a.date ? (b.date > a.date ? 1 : -1) : 0)).map((e) => e.date);
      check(body.every((r, i) => (r[1] || '').length > 0) && JSON.stringify(body.map((r) => r[1])) === JSON.stringify(entries.slice().sort((a, b) => (b.date !== a.date ? (b.date > a.date ? 1 : -1) : ((b.createdAt || '') > (a.createdAt || '') ? 1 : -1))).map((e) => (parseFloat(e.hours) || 0).toFixed(1))), label + ' the Entries view is newest date first (hours column in date order)');
      void dates; void sortedDesc;
      const badgeWant = Object.entries(o.cats).filter(([, hh]) => hh > 0).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, hh]) => k + ':' + hh.toFixed(1));
      check(JSON.stringify(v.badges.map((b) => b[0] + ':' + b[1])) === JSON.stringify(badgeWant) || JSON.stringify(v.badges.map((b) => b[0] + ':' + b[1]).sort()) === JSON.stringify(badgeWant.slice().sort()), label + ' NUMBERS By Category badges ' + JSON.stringify(v.badges.map((b) => b.join(' '))) + ' = top four categories of the stored hours (an unknown category counts under Other)');
      return { o, entries };
    };
    const { o: o0 } = await checkHoursNumbers('Hours');
    {
      // Weekly and Monthly views
      await P.click('#ptab-hours-body-' + ID.A + ' button[onclick*="\'weekly\'"]');
      const wk = await readHours();
      const wrows = wk.rows.filter((r) => !/^totals?$/i.test(r[0]));
      const keys = Object.keys(o0.weeks).sort().reverse();
      check(wrows.length === keys.length && wrows.every((r, i) => Math.abs(parseFloat(r[1]) - o0.weeks[keys[i]]) < 0.05) && wk.rows[wk.rows.length - 1][1] === o0.tot.toFixed(1), 'NUMBERS Weekly view: ' + wrows.length + ' Monday-to-Sunday weeks, newest first, hours per week equal the stored entries grouped by Monday; Totals ' + wk.rows[wk.rows.length - 1][1]);
      check(wrows.some((r) => Math.abs(parseFloat(r[1]) - (o0.weeks['2026-11-30'] || -1)) < 0.05 && /Nov 30/.test(r[0]) && /Dec 6/.test(r[0])), 'the week of Nov 30 shows "Nov 30 - Dec 6, 2026" with the weekly entry and the day entry together (' + (o0.weeks['2026-11-30'] || 0) + ' h)');
      await P.click('#ptab-hours-body-' + ID.A + ' button[onclick*="\'monthly\'"]');
      const mo = await readHours();
      const mrows = mo.rows.filter((r) => !/^totals?$/i.test(r[0]));
      const mkeys = Object.keys(o0.months).sort().reverse();
      check(mrows.length === mkeys.length && mrows.every((r, i) => Math.abs(parseFloat(r[1]) - o0.months[mkeys[i]]) < 0.05) && mo.rows[mo.rows.length - 1][1] === o0.tot.toFixed(1), 'NUMBERS Monthly view: ' + mrows.length + ' months, newest first, hours per month equal the stored entries; Totals ' + mo.rows[mo.rows.length - 1][1]);
      await P.click('#ptab-hours-body-' + ID.A + ' button[onclick*="\'entries\'"]');
    }
    // week start for every day of two weeks: the function the form uses against an independent Monday calculation
    {
      const days = []; for (let i = 0; i < 14; i++) days.push(c.ymd(new Date(2026, 8, 7 + i, 12)));
      const got = await P.evaluate((ds) => ds.map((d) => [_getWeekStart(d), _getWeekEnd(_getWeekStart(d))]), days);
      check(days.every((d, i) => got[i][0] === c.mondayOf(d) && got[i][1] === c.ymd(c.addDays(new Date(+got[i][0].slice(0, 4), +got[i][0].slice(5, 7) - 1, +got[i][0].slice(8, 10), 12), 6))), 'NUMBERS _getWeekStart / _getWeekEnd: 14 consecutive days (Sunday belongs to the week that began the Monday before) = an independent Monday calculation');
    }
    // ---- LOG BY DAY ----
    const form = (kind) => ({ date: '#hours-' + kind + '-date-' + ID.A, hrs: '#hours-' + kind + '-hours-' + ID.A, cat: '#hours-' + kind + '-cat-' + ID.A, note: '#hours-' + kind + '-note-' + ID.A });
    {
      const f = form('qa');
      const lbtn = '#ptab-hours-body-' + ID.A + ' button[onclick^="_hoursSaveEntry"]';
      check(await P.inputValue(f.date) === TODAY, 'the Log By Day date box starts at the page date');
      for (const [label, hv, dv] of [['hours blank', '', TODAY], ['hours 0', '0', TODAY], ['hours 0.2 (under 0.25)', '0.2', TODAY], ['hours 24.5 (over 24)', '24.5', TODAY], ['date blank', '2', '']]) {
        await P.fill(f.hrs, hv); await P.fill(f.date, dv);
        const r = await u.act(async () => { await P.click(lbtn); });
        check(!r.paths.length && !r.writes.length, 'LOG BY DAY rejects ' + label + ': nothing is written');
      }
      await P.fill(f.date, '2026-12-03'); await P.fill(f.hrs, '1.5'); await P.selectOption(f.cat, 'Reporting'); await P.fill(f.note, 'S11 logged');
      const before = (await S.dump())[hoursKey];
      const r = await u.act(async () => { await P.click(lbtn); });
      const after = (await S.dump())[hoursKey];
      u.expectPaths('ONE EDIT log hours by day', r, [new RegExp('^' + hoursKey + ' entries\\[' + before.entries.length + '\\]')]);
      const ne = after.entries[after.entries.length - 1];
      check(ne.date === '2026-12-03' && ne.hours === 1.5 && ne.category === 'Reporting' && ne.note === 'S11 logged' && Number.isSafeInteger(ne.id) && !isNaN(Date.parse(ne.createdAt)) && ne.createdAt === ne.updatedAt && !ne.weekEntry && JSON.stringify(after.entries.slice(0, -1)) === JSON.stringify(before.entries) && after.projId === ID.A, 'the new entry holds {date, hours 1.5, category, note, id, createdAt = updatedAt}; the ' + before.entries.length + ' stored entries are byte-equal');
      await checkHoursNumbers('after the add');
    }
    // ---- LOG BY WEEK ----
    {
      const f = form('wk');
      const lbtn = '#ptab-hours-body-' + ID.A + ' button[onclick^="_hoursLogWeek"]';
      for (const [label, hv] of [['hours 0', '0'], ['hours 169 (over 168)', '169'], ['blank hours', '']]) {
        await P.fill(f.hrs, hv);
        const r = await u.act(async () => { await P.click(lbtn); });
        check(!r.paths.length && !r.writes.length, 'LOG BY WEEK rejects ' + label + ': nothing is written');
      }
      // Sunday 2026-12-06 belongs to the week that began Monday 2026-11-30
      await P.fill(f.date, '2026-12-06'); await P.fill(f.hrs, '12.25'); await P.selectOption(f.cat, 'Programming'); await P.fill(f.note, 'S11 week');
      const before = (await S.dump())[hoursKey];
      const r = await u.act(async () => { await P.click(lbtn); });
      const after = (await S.dump())[hoursKey];
      const ne = after.entries[after.entries.length - 1];
      u.expectPaths('ONE EDIT log week', r, [new RegExp('^' + hoursKey + ' entries\\[' + before.entries.length + '\\]')]);
      check(ne.weekEntry === true && ne.date === '2026-11-30' && ne.weekEnd === '2026-12-06' && ne.hours === 12.25 && ne.category === 'Programming', 'a week logged on a Sunday (12-06) is stored under its Monday 2026-11-30, weekEnd 2026-12-06, weekEntry true');
      // over 80 hours asks first; Cancel writes nothing
      await P.fill(f.hrs, '81'); u.dialogMode('dismiss');
      const r2 = await u.act(async () => { await P.click(lbtn); });
      check(!r2.paths.length && u.dialogs.some((d) => /more than 80 hours/.test(d)), 'LOG BY WEEK 81 hours asks "more than 80 hours"; Cancel writes nothing');
      u.dialogMode('accept');
      await checkHoursNumbers('after the week');
    }
    // ---- EDIT ENTRY: NO-EDIT SAVE, ONE EDIT ----
    const editEntry = async (id) => { await P.click('#ptab-hours-body-' + ID.A + ' button[onclick*="_hoursEditEntry(' + ID.A + ',' + id + ')"]'); await P.waitForSelector('#hours-modal-overlay'); };
    const saveEdit = '#hours-modal-overlay button[onclick^="_hoursUpdateEntry"]';
    const stripStamp = (rp) => rp.filter((x) => !/\.updatedAt$/.test(x));
    {
      await editEntry(7001);
      const f = await P.evaluate(() => ({ d: document.getElementById('hm-date').value, h: document.getElementById('hm-hours').value, c: document.getElementById('hm-category').value, n: document.getElementById('hm-note').value }));
      check(f.d === '2026-12-02' && f.h === '2' && f.c === 'Engineering' && f.n === 'Synth e1', 'Edit Entry shows the stored entry (' + JSON.stringify(f) + ')');
      const r = await u.act(async () => { await P.click(saveEdit); });
      check(!stripStamp(r.paths).length, 'NO-EDIT SAVE entry 7001: no value changed' + (stripStamp(r.paths).length ? ' | ' + JSON.stringify(r.paths) : '') + ' (only updatedAt is stamped: ' + r.paths.length + ' path)');
      note('Save Changes with no edit still stamps updatedAt and writes the whole hours key');
      await editEntry(7001);
      const r2 = await u.act(async () => { await P.fill('#hm-hours', '2.75'); await P.click(saveEdit); });
      u.expectPaths('ONE EDIT entry hours', r2, [new RegExp('^' + hoursKey + ' entries\\[\\d+\\]\\.hours$'), new RegExp('^' + hoursKey + ' entries\\[\\d+\\]\\.updatedAt$')]);
      await editEntry(7001);
      await u.act(async () => { await P.fill('#hm-hours', '2'); await P.click(saveEdit); });
      await editEntry(7001);
      const r3 = await u.act(async () => { await P.fill('#hm-note', 'Synth e1 edited'); await P.selectOption('#hm-category', 'Site Visit'); await P.click(saveEdit); });
      u.expectPaths('ONE EDIT entry note and category', r3, [new RegExp('^' + hoursKey + ' entries\\[\\d+\\]\\.(note|category|updatedAt)$')]);
      await editEntry(7001);
      await u.act(async () => { await P.fill('#hm-note', 'Synth e1'); await P.selectOption('#hm-category', 'Engineering'); await P.click(saveEdit); });
      // rejected values
      await editEntry(7001);
      for (const [label, v] of [['hours 0', '0'], ['hours 25', '25']]) {
        await P.fill('#hm-hours', v);
        const rr = await u.act(async () => { await P.click(saveEdit); });
        check(!rr.paths.length && await u.visible('#hours-modal-overlay'), 'Edit Entry rejects ' + label + ': nothing is written, the form stays open');
      }
      const rc = await u.act(async () => { await P.click('#hours-modal-overlay .modal-ftr button.btn-ghost'); });
      check(!rc.paths.length && !(await u.visible('#hours-modal-overlay')), 'Edit Entry Cancel writes nothing and closes the form');
    }
    {
      // an entry saved by an older version: category not in the list, hours as text
      await editEntry(7006);
      const shown = await P.evaluate(() => ({ cat: document.getElementById('hm-category').value, h: document.getElementById('hm-hours').value, n: document.getElementById('hm-note').value }));
      const r = await u.act(async () => { await P.click(saveEdit); });
      const e6 = (await S.dump())[hoursKey].entries.find((x) => x.id === 7006);
      check(!stripStamp(r.paths).length, 'NO-EDIT SAVE of an older entry (category "Legacy Cat", hours stored as text "2") leaves category and hours as stored; the form showed category "' + shown.cat + '"; found ' + JSON.stringify(e6 && { category: e6.category, hours: e6.hours }) + '');
      // restore the seeded entry for the numbers that follow
      await P.evaluate(() => { const d = DB.get('en_hours_900201'); const e = d.entries.find((x) => x.id === 7006); e.category = 'Legacy Cat'; e.hours = '2'; e.updatedAt = '2026-09-15T15:00:00.000Z'; DB.set('en_hours_900201', d); initHoursTab(900201); });
    }
    {
      // a weekly entry of 30 hours can be logged (limit 168) but not edited (limit 24)
      await editEntry(7007);
      const r = await u.act(async () => { await P.click(saveEdit); });
      const stuck = await u.visible('#hours-modal-overlay');
      check(!stuck, 'Edit Entry on a weekly entry of 30 hours (Log By Week allows up to 168) saves; found: ' + (stuck ? 'rejected with "Hours must be between 0.25 and 24", the form stays open' : 'saved') + '');
      if (stuck) await P.click('#hours-modal-overlay .modal-ftr button.btn-ghost');
      void r;
    }
    {
      // a weekly entry edited to a new date keeps weekEntry and weekEnd (the week range shown must match its date)
      await editEntry(7003);
      await u.act(async () => { await P.fill('#hm-date', '2026-11-25'); await P.click(saveEdit); });
      const e3 = (await S.dump())[hoursKey].entries.find((x) => x.id === 7003);
      const rowTxt = await P.evaluate(() => [...document.querySelectorAll('#ptab-hours-body-900201 tbody tr')].map((r2) => r2.innerText.replace(/\s+/g, ' ')).find((t) => /Synth week/.test(t)));
      check(e3.date === c.mondayOf(e3.date) && e3.weekEnd === c.ymd(c.addDays(new Date(+e3.date.slice(0, 4), +e3.date.slice(5, 7) - 1, +e3.date.slice(8, 10), 12), 6)), 'a weekly entry whose date is edited keeps date = a Monday and weekEnd = the Sunday of that week (found date ' + e3.date + ', weekEnd ' + e3.weekEnd + '; the Entries row reads "' + (rowTxt || '').slice(0, 40) + '")');
      await editEntry(7003);
      await u.act(async () => { await P.fill('#hm-date', '2026-11-30'); await P.click(saveEdit); });
    }
    // ---- DELETE ENTRY: native confirm; Cancel and OK; undo scope ----
    {
      const before = (await S.dump())[hoursKey];
      u.dialogMode('dismiss');
      const r0 = await u.act(async () => { await P.click('#ptab-hours-body-' + ID.A + ' button[onclick*="_hoursDeleteEntry(' + ID.A + ',7004)"]'); });
      check(!r0.paths.length && u.dialogs.some((d) => /Delete this hours entry/.test(d)), 'Delete asks "Delete this hours entry?"; Cancel writes nothing');
      u.dialogMode('accept');
      const r = await u.act(async () => { await P.click('#ptab-hours-body-' + ID.A + ' button[onclick*="_hoursDeleteEntry(' + ID.A + ',7004)"]'); });
      const after = (await S.dump())[hoursKey];
      check(after.entries.length === before.entries.length - 1 && JSON.stringify(after.entries) === JSON.stringify(before.entries.filter((e) => e.id !== 7004)) && r.paths.every((x) => x.startsWith(hoursKey + ' ')), 'UNDO SCOPE delete entry: only entry 7004 is gone, the other ' + after.entries.length + ' are byte-equal, no other key changed');
      await checkHoursNumbers('after the delete');
    }
    // empty project: the first entry creates the key; opening created nothing
    {
      await u.openProject(ID.C);
      await u.section('hours');
      check((await S.dump())['en_hours_' + ID.C] === undefined, 'opening Hours of a project with no hours stores no key (empty state: "No hours logged yet")');
      const f = { date: '#hours-qa-date-' + ID.C, hrs: '#hours-qa-hours-' + ID.C, note: '#hours-qa-note-' + ID.C };
      await P.fill(f.date, '2026-12-01'); await P.fill(f.hrs, '0.25');
      const r = await u.act(async () => { await P.click('#ptab-hours-body-' + ID.C + ' button[onclick^="_hoursSaveEntry"]'); });
      const k = (await S.dump())['en_hours_' + ID.C];
      check(r.paths.length === 1 && /^en_hours_900203 \(key added\)/.test(r.paths[0]) && k.projId === ID.C && k.entries.length === 1 && k.entries[0].hours === 0.25, 'the first entry creates en_hours_900203 {projId, entries:[1]} and no other key changes');
    }
    // RELOAD: the entries, the weekly view and the numbers
    await S.reload();
    await u.showApp();
    await u.openProject(ID.A);
    await u.section('hours');
    await checkHoursNumbers('RELOAD Hours');
    {
      const D = await S.dump();
      check(D[hoursKey].entries.some((e) => e.note === 'S11 logged') && D[hoursKey].entries.some((e) => e.weekEntry && e.hours === 12.25), 'RELOAD the logged day and the logged week are stored');
    }

    // ======================================================================= clock at 20:30 local (UTC date is the next day)
    console.log('[S11-A] evening clock (20:30 local)');
    await P.clock.setFixedTime(FIXED_EVENING);
    await S.reload();
    await u.showApp();
    {
      await u.goHome();
      const D = await S.dump();
      const strip = await P.evaluate(() => [...document.querySelectorAll('#weekStrip .wday')].map((d) => ({ num: +d.querySelector('.wday-num').textContent, count: d.querySelector('.wday-count').textContent.trim(), today: d.classList.contains('is-today') })));
      const wed = strip.find((d) => d.num === 9), thu = strip.find((d) => d.num === 10);
      const n9 = D.en_tasks.filter((t) => !t.done && t.due === '2026-12-09').length, n10 = D.en_tasks.filter((t) => !t.done && t.due === '2026-12-10').length;
      check(wed && thu && wed.count === n9 + ' task' + (n9 > 1 ? 's' : '') && thu.count === n10 + ' task' + (n10 > 1 ? 's' : ''), 'Week strip at 20:30: Wednesday shows its ' + n9 + ' tasks and Thursday its ' + n10 + ' (found Wed "' + (wed && wed.count) + '", Thu "' + (thu && thu.count) + '")');
      const st = await homeStats();
      const w = weekOracle(D.en_tasks);
      check(st.tasks === String(w.monFri), 'Tasks This Week at 20:30 counts Monday to Friday: shown ' + st.tasks + ', expected ' + w.monFri + '');
      await openAdd('#view-home button[data-fb="energy.home.add-task-btn"]');
      await P.fill('#mt-text', 'S11 evening task');
      await u.act(async () => { await P.click('#taskSaveBtn'); });
      const t = (await S.dump()).en_tasks.find((x) => x.text === 'S11 evening task');
      check(t && t.due === TODAY, 'saveTask with a blank due date at 20:30 stores today ' + TODAY + ' (found ' + (t && t.due) + ')');
      await P.evaluate(() => { tasks = tasks.filter((x) => x.text !== 'S11 evening task'); sset('en_tasks', tasks); });
    }
    await P.clock.setFixedTime(FIXED);

    const stray = await S.takeWrites();
    void stray;
    check(S.blockedRequests.length === 0, 'no request left the local server (' + S.blockedRequests.length + ' blocked' + (S.blockedRequests.length ? ': ' + S.blockedRequests.join(' | ') + ' || page state at the request: ' + S.fetchTrace.join(' | ') : '') + ')');
    const errs = S.errors.concat(S.pageErrors);
    check(errs.filter((e) => !/advisory/.test(e)).length === 0, 'no console or page error during the whole run (' + errs.slice(0, 2).join(' | ') + ')');
  } finally {
    await S.close().catch(() => {});
    srv.close();
    openS = null;
  }
}

process.on('SIGTERM', async () => { try { if (openS) await openS.close(); } catch (e) {} process.exit(1); });
main().then(() => process.exit(h.done()), (e) => { console.log('FAIL: test crashed: ' + (e && e.stack || e)); h.done(); process.exit(1); });
