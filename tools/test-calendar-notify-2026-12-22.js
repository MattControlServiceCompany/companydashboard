// tools/test-calendar-notify-2026-12-22.js: the notice for calendar events that need a WebCTRL schedule (backlog 6bf04070, step 1).
// Part A (node, no browser): SchedActions.dueSoon / dueNotes (computations/sched-actions.js): the 7-day edge, tomorrow, Done, closed, a
//   repeating line, the BAS copy age, the events that cannot be checked.
// Part B (headless Chromium, synthetic seed): the bell notice, the count badges (Calendar tab and sidebar project row), Done removes both,
//   a dismissed notice stays gone after a reload, the day-before stage comes one time, a click opens the Calendar tab, no stored data written.
// SYNTHETIC data only (made-up district, buildings, rooms and events).
// Run (part B needs the browser lock): CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-calendar-notify-2026-12-22.js
//   The expected values follow the day of the week. CH_NOTIFY_DAY=<YYYY-MM-DD> runs part B as if that day is today.
//   CH_NOTIFY_NODE_ONLY=1 runs part A only. CH_NOTIFY_SHOTS=<folder> saves the pictures of part B.
'use strict';
const path = require('path');
const SA = require('../computations/sched-actions.js');
const CD = require('../app/calendar-diff.js');

let passed = 0;
let failed = 0;
const check = (cond, msg) => {
  if (cond) passed++;
  else failed++;
  console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
};
const eq = (got, want, msg) => check(JSON.stringify(got) === JSON.stringify(want), msg + (JSON.stringify(got) === JSON.stringify(want) ? '' : '\n    got  ' + JSON.stringify(got) + '\n    want ' + JSON.stringify(want)));

// ---------- Part A ----------
const TZ = 'America/Chicago';
const TODAY = '2026-12-09'; // a Wednesday; every date used is in winter time (-06:00)
const at = (ymd, h) => new Date(ymd + 'T' + String(h).padStart(2, '0') + ':00:00-06:00').toISOString();
const plus = (n) => CD.addDays(TODAY, n);
const occ = (a, b) => [[0, a, 'unocc'], [a, b, 'occ'], [b, 0, 'unocc']];
const loc = (n) => '/Test District/Test ' + n + ' Hall/Area 1';
const progOf = (n) => loc(n) + '|AHU-1 - Room';
const spaceOf = (n) => ({ space: n + ' Room', programs: [progOf(n)], confirmed: true });
// one copy for each weekday Mon to Fri (30 Nov to 4 Dec), occupied 5 AM to 6 PM: an event from 6 PM to 9 PM is 180 min short
const copyOf = (names, importedAt) => Object.fromEntries(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].map((d) => [d, { importedAt, rows: Object.fromEntries(names.map((n) => [progOf(n), occ(300, 1080)])) }]));
function inputOf(events, names, extra) {
  return Object.assign({
    events, map: { spaces: Object.fromEntries(names.map((n) => [(n + ' Room').toLowerCase(), spaceOf(n)])) },
    snaps: copyOf(names, at(TODAY, 0)), groups: {}, locations: [], scheduleEdits: [], matrixRooms: [], tz: TZ, today: TODAY, stored: null, now: at(TODAY, 8),
    latestImport: at(TODAY, 0), calendarSyncAt: at(TODAY, 1), snapFetchedAt: at(TODAY, 1),
  }, extra || {});
}
const game = (n, d) => ['Game - ' + n + ' Room', at(d, 18), at(d, 21), 0, ''];

console.log('[A1] the 7-day edge and the stages');
{
  const ev = { e0: game('Alpha', plus(0)), e1: game('Beta', plus(1)), e2: game('Gamma', plus(2)), e7: game('Delta', plus(7)), e8: game('Epsilon', plus(8)), ePast: game('Zeta', plus(-1)) };
  const r = SA.dueSoon(inputOf(ev, ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta']));
  eq(r.entries.map((e) => [e.date, e.daysAway, e.stage]), [[plus(0), 0, 'tomorrow'], [plus(1), 1, 'tomorrow'], [plus(2), 2, 'week'], [plus(7), 7, 'week']], 'today and tomorrow are stage tomorrow; day 2 and day 7 are stage week; day 8 and yesterday give nothing');
  check(r.entries.every((e) => e.id && e.action && e.todo && /^Do this: /.test(e.todo.doThis) && e.todo.items.length === 1), 'each entry has its id, the action and the To do row of the card (doThis, items)');
  eq(r.entries[0].todo.items[0].name, 'Game - Alpha Room', 'the event name is the feed text exactly');
}

console.log('[A2] Done and closed give nothing');
{
  const ev = { a: game('Alpha', plus(3)), b: game('Beta', plus(4)) };
  const inp = inputOf(ev, ['Alpha', 'Beta']);
  const first = SA.dueSoon(inp);
  eq(first.entries.length, 2, 'two open lines before anything is marked');
  const stored = SA.reconcile(inp).stored;
  const done = SA.setStatus(stored, first.entries[0].id, 'done', 'Test Person', at(TODAY, 9)).stored;
  const second = SA.dueSoon(Object.assign({}, inp, { stored: done, now: at(TODAY, 10) }));
  eq(second.entries.map((e) => e.id), [first.entries[1].id], 'a Done line gives no entry; the other line stays');
  const reopened = SA.setStatus(done, first.entries[0].id, 'open', 'Test Person', at(TODAY, 11)).stored;
  eq(SA.dueSoon(Object.assign({}, inp, { stored: reopened, now: at(TODAY, 12) })).entries.length, 2, 'Open again brings the entry back');
  // a covered event with a closed action saved earlier: nothing
  const covered = inputOf({ c: ['Meet - Alpha Room', at(plus(1), 9), at(plus(1), 10), 0, ''] }, ['Alpha'], { stored: { actions: { 'old|line': { id: 'old|line', date: plus(1), status: 'closed', eventIds: ['c'], text: 'x', note: 'Fixed in BAS' } } } });
  eq(SA.dueSoon(covered).entries.length, 0, 'a covered event and a closed action give nothing');
}

console.log('[A3] a repeating line is one entry for its next date');
{
  const ev = { r1: game('Alpha', plus(2)), r2: game('Alpha', plus(9)), r3: game('Alpha', plus(16)) };
  const r = SA.dueSoon(inputOf(ev, ['Alpha']));
  eq(r.entries.map((e) => [e.date, e.action.dates.length]), [[plus(2), 3]], 'three dates, one line, one entry dated by its first date');
  const later = SA.dueSoon(inputOf(ev, ['Alpha'], { today: plus(3) }));
  eq(later.entries.map((e) => [e.date, e.daysAway]), [[plus(9), 6]], 'two days of the line have passed or are out of reach: the entry is its next date');
  eq(SA.dueSoon(inputOf(ev, ['Alpha'], { today: plus(17) })).entries.length, 0, 'all dates passed: no entry');
}

console.log('[A4] the BAS copy age and the events that cannot be checked');
{
  const ev = { a: game('Alpha', plus(3)), n: ['Show - Nowhere Hall', at(plus(2), 18), at(plus(2), 20), 0, ''], far: ['Show - Faraway Hall', at(plus(12), 18), at(plus(12), 20), 0, ''] };
  const old = inputOf(ev, ['Alpha'], { snaps: copyOf(['Alpha'], at(plus(-20), 0)) });
  const r = SA.dueSoon(old);
  const md = (d) => require('../computations/bas-coverage.js').monthDay(d);
  eq(r.age.locations.ageDays, 20, 'location data age is the days from the newest import to today');
  eq(r.uncheckedCount, 1, 'one event in the next 7 days has a place that is not linked (the one 12 days out is not counted)');
  eq(SA.dueNotes(r), ['Schedules on locations are from ' + md(r.age.locations.day) + ' (20 days old). Import a Location Audit Log or the Schedule Instances report to be sure.', '1 event in the next 7 days has no equipment linked, so the site cannot check it.'], 'the two sentences, with the real number');
  const fresh = SA.dueSoon(inputOf({ a: ev.a }, ['Alpha'], { snaps: copyOf(['Alpha'], at(plus(-5), 0)) }));
  eq([fresh.age.locations.ageDays, fresh.uncheckedCount, SA.dueNotes(fresh)], [5, 0, ['Schedules on locations are from ' + md(fresh.age.locations.day) + ' (5 days old).']], 'a copy 5 days old: every notice says the age, no import advice');
  const seven = SA.dueSoon(inputOf({ a: ev.a }, ['Alpha'], { snaps: copyOf(['Alpha'], at(plus(-7), 0)) }));
  eq(SA.dueNotes(seven).length, 1, 'exactly 7 days is not old: age only');
  eq(SA.dueNotes(seven)[0].indexOf('to be sure'), -1, 'exactly 7 days: no import advice');
  eq(SA.dueNotes({ age: SA.dataAge({ snaps: copyOf(['Alpha'], at(TODAY, 0)), tz: TZ, today: TODAY }), uncheckedCount: 0, days: 7 }).length, 1, 'imported today: one sentence');
  eq(SA.dueNotes({ age: SA.dataAge({ snaps: {}, tz: TZ, today: TODAY }), uncheckedCount: 0, days: 7 }), ['The site has no copy of the WebCTRL schedules yet. Import the schedules to be sure.'], 'never imported: its own sentence');
  eq(SA.dueNotes({ age: SA.dataAge({ snaps: {}, tz: TZ, today: TODAY }), uncheckedCount: 2, days: 7 })[1], '2 events in the next 7 days have no equipment linked, so the site cannot check them.', 'the plural sentence');
}

console.log('[A5] syncNotifs keeps the dismissed keys while the project has no calendar data (report-engine.js, the real source)');
{
  const fs = require('fs');
  const vm = require('vm');
  const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'report-engine.js'), 'utf8');
  const part = src.slice(src.indexOf('function loadNotifDismissed()'), src.indexOf('function clearNotif(id)'));
  const store = {};
  const box = { notifications: [], JSON, Date, Set, Array, localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } }, saveNotifs() {}, refreshNotifUI() {}, renderNotifList() {}, document: { getElementById: () => null } };
  vm.createContext(box);
  vm.runInContext(part, box);
  const notice = (k) => ({ key: 'sact|p1|' + k, title: 't', place: 'p', detail: 'd', target: {} });
  const dismissed = () => JSON.parse(store.ch_notifs_dismissed || '[]');
  box.syncNotifs('sact|p1|', [notice('a|week')]);
  eq(box.notifications.length, 1, 'the notice is in the bell');
  box.clearNotif = undefined;
  vm.runInContext('dismissNotifKeys(notifications); notifications = [];', box);
  eq(dismissed(), ['sact|p1|a|week'], 'dismissed');
  box.syncNotifs('sact|p1|', [], { keepDismissed: true }); // reload: no calendar data yet
  eq(dismissed(), ['sact|p1|a|week'], 'no calendar data: the dismissed key stays');
  box.syncNotifs('sact|p1|', [notice('a|week')]); // the data arrives
  eq(box.notifications.length, 0, 'data arrives: the dismissed notice stays away');
  box.syncNotifs('sact|p1|', []); // the calendar is there and the event is not wanted any more
  eq(dismissed(), [], 'calendar there and the event not wanted any more: the key is dropped, as before');
}

// ---------- Part B ----------
const lib = process.env.CH_NOTIFY_NODE_ONLY ? null : require('./section-test-lib.js');
const seed = lib ? require('./section-seed.js') : null;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const SHOTS = process.env.CH_NOTIFY_SHOTS || '';

const PINNED_DAY = process.env.CH_NOTIFY_DAY || '';
const chicagoToday = () => PINNED_DAY || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
// the local Chicago time h:00 on a day, as an ISO string (winter or summer time)
function chicagoIso(day, h) {
  for (const off of ['-05:00', '-06:00']) {
    const t = new Date(day + 'T' + String(h).padStart(2, '0') + ':00:00' + off);
    const back = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(t);
    const g = (k) => back.find((x) => x.type === k).value;
    if (g('year') + '-' + g('month') + '-' + g('day') === day && +g('hour') === h) return t.toISOString();
  }
  throw new Error('no Chicago time for ' + day + ' ' + h);
}
// The calendar of the project: events 4 days out (stage week), tomorrow (stage tomorrow), 20 days out (not due), one covered event on a
// weekday; a BAS copy for each of the last 7 days, imported at the start of today (so the copy is not old).
function calendarKeys(pid, today) {
  const d = (n) => CD.addDays(today, n);
  const events = {
    'syn-week': ['Game - Alpha Room', chicagoIso(d(4), 18), chicagoIso(d(4), 21), 0, ''],
    'syn-tomorrow': ['Game - Beta Room', chicagoIso(d(1), 18), chicagoIso(d(1), 21), 0, ''],
    'syn-far': ['Game - Gamma Room', chicagoIso(d(20), 18), chicagoIso(d(20), 21), 0, ''],
  };
  let coveredDay = d(2);
  while ([0, 6].includes(new Date(coveredDay + 'T12:00:00Z').getUTCDay())) coveredDay = CD.addDays(coveredDay, 1);
  events['syn-covered'] = ['Meet - Omega Room', chicagoIso(coveredDay, 9), chicagoIso(coveredDay, 10), 0, ''];
  const spaces = {};
  const rows = {};
  ['Alpha', 'Beta', 'Gamma'].forEach((n, i) => {
    spaces[(n + ' Room').toLowerCase()] = { space: n + ' Room', programs: [loc(n) + '|AHU-' + (i + 1) + ' - Room'], confirmed: true };
    rows[loc(n) + '|AHU-' + (i + 1) + ' - Room'] = occ(300, 1080);
  });
  spaces['omega room'] = { space: 'Omega Room', programs: [loc('Omega') + '|AHU-9 - Room'], confirmed: true };
  rows[loc('Omega') + '|AHU-9 - Room'] = occ(300, 960);
  const snaps = {};
  for (let n = 1; n <= 7; n++) snaps[d(-n)] = { importedAt: chicagoIso(today, 0), rows };
  return {
    ['en_cal_snap_' + pid]: { fetchedAt: today + 'T12:00:00.000Z', count: Object.keys(events).length, window: { from: today, to: d(30) }, events },
    ['en_space_map_' + pid]: { spaces },
    ['en_bas_snap_' + pid]: snaps,
  };
}

// Runs in the page: the bell list in this browser, the badges, the panel text.
function readPage(pid) {
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const notices = JSON.parse(localStorage.getItem('ch_notifs') || '[]').filter((n) => n.key && n.key.indexOf('sact|') === 0);
  const tab = document.querySelector('.pdt[data-tab="district"] .sact-due-badge');
  const side = document.querySelector('.spfi[data-pid="' + pid + '"] .sact-due-badge');
  const panel = document.getElementById('notifPanel');
  return {
    notices: notices.map((n) => ({ key: n.key, title: n.title, place: n.place, detail: n.detail, target: n.target })),
    dismissed: JSON.parse(localStorage.getItem('ch_notifs_dismissed') || '[]'),
    tabBadge: tab ? txt(tab) : '', tabTip: tab ? tab.title : '',
    sideBadge: side ? txt(side) : '', sideTip: side ? side.title : '',
    bellBadge: txt(document.getElementById('notifBadge')),
    panelOpen: !!panel && panel.style.display === 'block',
    panelText: txt(document.getElementById('notifList')),
    panelLinks: [...document.querySelectorAll('#notifList [title^="Open the"]')].map((e) => e.title),
    scrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
}
const showApp = () => {
  const l = document.getElementById('loginScreen');
  if (l) l.style.display = 'none';
  ['qsOverlay', 'rnOverlay'].forEach((id) => { const o = document.getElementById(id); if (o) o.style.display = 'none'; });
  const a = document.getElementById('app');
  if (a) a.classList.add('visible');
}; // the test has no sign-in; hide the sign-in cover and show the app for clicks and pictures

async function partB() {
  const PID = seed.IDS.A;
  const today = chicagoToday();
  const srv = await lib.startServer(REPO);
  let S = null;
  const badgeReady = () => S.page.waitForSelector('.spfi .sact-due-badge', { state: 'attached', timeout: 30000 }); // drawn by the refresh that runs when the browser is idle
  const stage = (r, name) => r.notices.filter((n) => n.key.endsWith('|' + name));
  try {
    S = await lib.openApp('calendar-notify', REPO, srv.base);
    if (PINNED_DAY) await S.page.clock.setFixedTime(new Date(chicagoIso(PINNED_DAY, 10)));
    await S.restore(Object.assign(seed.buildBackup(), calendarKeys(PID, today)));
    console.log('[B1] the notices after the page has loaded (today ' + today + ')');
    await badgeReady();
    let r = await S.page.evaluate(readPage, PID);
    eq(r.notices.length, 2, 'two notices in the bell: the event 4 days out and the event tomorrow (not the one 20 days out, not the covered one)');
    eq([stage(r, 'week').length, stage(r, 'tomorrow').length], [1, 1], 'one is stage week, one is stage tomorrow');
    const wk = stage(r, 'week')[0] || {};
    const tm = stage(r, 'tomorrow')[0] || {};
    eq([wk.title, tm.title], ['Schedule this event in WebCTRL', 'Schedule this event in WebCTRL today'], 'titles (the day-before title says today)');
    check(/Game - Alpha Room/.test(wk.place || '') && /Alpha Room/.test(wk.place || ''), 'place line: the event name and place as the card shows them: "' + wk.place + '"');
    check(/Do this: in WebCTRL/.test(wk.detail || '') && /18|6:00/.test(wk.detail || ''), 'detail: the day and time, then the "Do this" text of the card: "' + wk.detail + '"');
    eq(wk.target, { projId: PID, tab: 'district', day: CD.addDays(today, 4) }, 'the notice points to the project, its Calendar tab and the day of its event');
    eq([r.tabBadge, r.sideBadge, r.bellBadge], ['', '\uD83D\uDCC5 2', '2'], 'before a project is open only the sidebar row shows the count (the tab bar belongs to an open project); the bell badge is 2');
    await S.page.evaluate((pid) => { openDetail(pid); sPTab('district'); }, PID);
    r = await S.page.evaluate(readPage, PID);
    eq([r.tabBadge, r.sideBadge], ['\uD83D\uDCC5 2', '\uD83D\uDCC5 2'], 'with the project open the Calendar tab and the sidebar project row show the count 2 (and the bell badge 2)');
    check(/^2 schedules to add in WebCTRL for calendar events in the next 7 days\./.test(r.sideTip), 'count hover text: "' + r.sideTip + '"');
    check(/Schedules on locations are from [A-Z][a-z]{2} \d+ \((today|\d+ days? old)\)\./.test(wk.detail || '') && !/to be sure/.test(wk.detail || ''), 'the BAS copy is new: the notice says its age, no import advice: "' + wk.detail + '"');
    const writesAtLoad = (await S.takeWrites()).data.filter((w) => /en_sched_actions_|en_bas_acthist_|en_cal_|en_space_map_|en_bas_snap_/.test(w.k));
    check(writesAtLoad.length === 0, 'no calendar or action data written by the page load or the notices (' + writesAtLoad.length + ')');

    console.log('[B2] the bell panel');
    await S.page.evaluate(showApp);
    await S.page.click('#notifBtn');
    r = await S.page.evaluate(readPage, PID);
    check(r.panelOpen && /Schedule this event in WebCTRL today/.test(r.panelText) && /Game - Alpha Room/.test(r.panelText), 'the panel lists both notices with the event names');
    eq(r.panelLinks.length, 2, 'both notices have a link, hover title "Open the Calendar tab" (' + r.panelLinks.join('; ') + ')');
    check(r.panelLinks.every((t) => t === 'Open the Calendar tab'), 'the hover title of the link says "Open the Calendar tab"');
    if (SHOTS) {
      for (const [w, h] of [[1920, 1000], [1366, 800]]) {
        await S.page.setViewportSize({ width: w, height: h });
        await S.page.waitForTimeout(500);
        await S.page.screenshot({ path: path.join(SHOTS, '2026-12-22-notify-bell-' + w + '.png'), fullPage: false });
      }
    }
    await S.page.click('#notifBtn');

    console.log('[B3] a click on a notice opens the project on the Calendar tab');
    const rec = await S.open('click the notice', (week) => { notifOpen(JSON.parse(localStorage.getItem('ch_notifs')).find((n) => n.key.endsWith('|' + week)).id); }, 'week');
    check(rec.ok, 'the click writes nothing and shows no error' + (rec.ok ? '' : ' (' + lib.describe(rec) + ')'));
    const where = await S.page.evaluate((pid) => ({ tab: document.getElementById('ptab-district').classList.contains('active'), proj: String(window._activeProjId) === String(pid), panel: document.getElementById('notifPanel').style.display }), PID);
    eq(where, { tab: true, proj: true, panel: 'none' }, 'the Calendar tab of the project is open and the panel closed');
    const cardLines = () => S.page.evaluate((pid) => [...document.querySelectorAll('#sact-panel-' + pid + ' table')][0].querySelectorAll('tbody tr').length, PID);
    const cardText = () => S.page.evaluate((pid) => document.getElementById('sact-panel-' + pid).textContent, PID);
    check(/Game - Alpha Room/.test(await cardText()), 'the calendar shows the week of the event of the notice: its to-do line is on the page');
    await S.page.evaluate((pid) => { openDetail(pid); sPTab('dashboard'); }, PID);
    const sideClick = await S.open('click the sidebar badge', (pid) => { document.querySelector('.spfi[data-pid="' + pid + '"] .sact-due-badge').click(); }, PID);
    const where2 = await S.page.evaluate(() => document.getElementById('ptab-district').classList.contains('active'));
    check(where2 && sideClick.ok, 'a click on the sidebar badge opens the Calendar tab (no write)');

    if (SHOTS) {
      for (const [w, h] of [[1920, 1000], [1366, 800]]) {
        await S.page.setViewportSize({ width: w, height: h });
        await S.page.waitForTimeout(500);
        await S.page.screenshot({ path: path.join(SHOTS, '2026-12-22-notify-badges-' + w + '.png'), fullPage: false });
        const bx = await S.page.evaluate(() => { const t = document.querySelector('.pdt[data-tab="district"]'); const s = document.querySelector('.spfi[data-pid="900201"]'); const q = (e) => { const b = e && e.getBoundingClientRect(); return b ? [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] : null; }; return { tab: q(t), side: q(s) }; });
        console.log('  picture ' + w + ': tab box ' + JSON.stringify(bx.tab) + ', sidebar row box ' + JSON.stringify(bx.side));
      }
    }

    console.log('[B4] Done removes the notice and the count; Open again brings them back');
    await S.page.evaluate((pid) => pcalToday(pid), PID);
    const weekEnd = CD.periodRange('week', today, '').to;
    const linesThisWeek = [1, 4].filter((n) => CD.addDays(today, n) <= weekEnd).length;
    const laterThisWeek = /Later: /.test(await cardText());
    check(laterThisWeek, 'the current week: the events after it are the line "Later"');
    if (linesThisWeek) eq(await cardLines(), linesThisWeek, 'the current week (to ' + weekEnd + ') lists ' + linesThisWeek + ' of the 2 lines');
    await S.page.evaluate((a) => pcalShowWeekOf(a.pid, a.day), { pid: PID, day: CD.addDays(today, 4) });
    await S.page.setViewportSize({ width: 1920, height: 1200 });
    await S.page.waitForSelector('#sact-panel-' + PID + ' button.btn-em');
    eq(await cardLines(), CD.periodRange('week', CD.addDays(today, 4), '').from <= CD.addDays(today, 1) ? 2 : 1, 'the week of the Alpha event lists each change of that week (the event 20 days out is not in it)');
    const alphaIdx = await S.page.evaluate((pid) => [...document.querySelectorAll('#sact-panel-' + pid + ' table')][0] && [...[...document.querySelectorAll('#sact-panel-' + pid + ' table')][0].querySelectorAll('tbody tr')].findIndex((tr) => /Alpha Room/.test(tr.textContent)), PID);
    await S.takeWrites();
    await S.page.evaluate((i) => document.querySelectorAll('#sact-panel-900201 button.btn-em')[i].click(), alphaIdx);
    await S.page.waitForTimeout(4000);
    r = await S.page.evaluate(readPage, PID);
    eq(r.notices.map((n) => n.key.split('|').pop()), ['tomorrow'], 'Done on the Alpha line: its notice is gone, the tomorrow notice stays');
    eq([r.tabBadge, r.sideBadge], ['\uD83D\uDCC5 1', '\uD83D\uDCC5 1'], 'both counts are 1');
    eq(r.dismissed, [], 'Done is not a dismissal (nothing kept in the dismissed list)');
    await S.page.evaluate((pid) => document.querySelectorAll('#sact-panel-' + pid + ' button.btn-ghost').forEach((b) => /Open again/.test(b.textContent) && b.click()), PID);
    await S.page.waitForTimeout(4000);
    r = await S.page.evaluate(readPage, PID);
    eq([r.notices.length, r.tabBadge, r.sideBadge], [2, '\uD83D\uDCC5 2', '\uD83D\uDCC5 2'], 'Open again: both notices and both counts are back');

    console.log('[B5] a dismissed notice stays gone after a reload; the day-before stage comes one time');
    await S.page.evaluate(showApp);
    await S.page.click('#notifBtn');
    await S.page.evaluate(() => { const key = JSON.parse(localStorage.getItem('ch_notifs')).find((n) => n.key.endsWith('|week')).id; clearNotif(key); });
    r = await S.page.evaluate(readPage, PID);
    eq([r.notices.length, r.dismissed.length, r.sideBadge], [1, 1, '\uD83D\uDCC5 2'], 'dismissed: one notice left, one key kept; the count badge is not a notice and stays 2');
    await S.reload();
    await badgeReady();
    r = await S.page.evaluate(readPage, PID);
    eq(r.notices.map((n) => n.key.split('|').pop()), ['tomorrow'], 'after the reload the dismissed notice does not come back');
    // The same line is now due tomorrow: the calendar copy moves the event to tomorrow (test setup, not the feature)
    await S.page.evaluate((a) => {
      const k = 'en_cal_snap_' + a.pid;
      const snap = DB.get(k, null);
      snap.events['syn-week'][1] = a.start;
      snap.events['syn-week'][2] = a.end;
      return DB.set(k, snap);
    }, { pid: PID, start: chicagoIso(CD.addDays(today, 1), 18), end: chicagoIso(CD.addDays(today, 1), 21) });
    await S.takeWrites();
    const recNew = await S.open('refresh after the stage changed', (pid) => window.sactRefreshDue(pid), PID);
    check(recNew.ok, 'the refresh writes no stored data' + (recNew.ok ? '' : ' (' + lib.describe(recNew) + ')'));
    r = await S.page.evaluate(readPage, PID);
    const nowTomorrow = stage(r, 'tomorrow');
    eq([r.notices.length, nowTomorrow.length], [2, 2], 'the line is now stage tomorrow: a new notice comes (2 notices: both stage tomorrow)');
    eq(r.dismissed, [], 'the old dismissed key (stage week) is dropped: it is not current any more');
    await S.page.evaluate(() => { JSON.parse(localStorage.getItem('ch_notifs')).filter((n) => /Alpha/.test(n.place)).forEach((n) => clearNotif(n.id)); });
    await S.page.evaluate((pid) => window.sactRefreshDue(pid), PID);
    r = await S.page.evaluate(readPage, PID);
    eq([r.notices.length, r.dismissed.length], [1, 1], 'dismissed once more: it stays gone after another refresh');
    await S.reload();
    await badgeReady();
    r = await S.page.evaluate(readPage, PID);
    eq(r.notices.length, 1, 'and after a reload');

    console.log('[B6] a notice goes away by itself when the event leaves the next 7 days');
    await S.page.evaluate((a) => {
      const k = 'en_cal_snap_' + a.pid;
      const snap = DB.get(k, null);
      delete snap.events['syn-tomorrow'];
      delete snap.events['syn-week'];
      return DB.set(k, snap);
    }, { pid: PID });
    await S.page.evaluate((pid) => window.sactRefreshDue(pid), PID);
    r = await S.page.evaluate(readPage, PID);
    eq([r.notices.length, r.tabBadge, r.sideBadge], [0, '', ''], 'event removed from the calendar: no notice, no badge');

    console.log('[B6b] the notice follows data from another person, and a new day on a page that stays open');
    const setTomorrow = (on) => S.page.evaluate((a) => {
      const k = 'en_cal_snap_' + a.pid;
      const snap = DB.get(k, null);
      if (a.on) snap.events['syn-tomorrow'] = ['Game - Beta Room', a.start, a.end, 0, ''];
      else delete snap.events['syn-tomorrow'];
      return DB.set(k, snap);
    }, { pid: PID, on, start: chicagoIso(CD.addDays(today, 1), 18), end: chicagoIso(CD.addDays(today, 1), 21) });
    // Each time the list of the project is worked out, its notices go to syncNotifs: those calls are counted. The refresh runs when the browser is idle, at the latest after 5 seconds.
    await S.page.evaluate((pid) => { const real = window.syncNotifs; window.__dueRuns = 0; window.syncNotifs = function (prefix) { if (prefix === 'sact|' + pid + '|') window.__dueRuns++; return real.apply(this, arguments); }; }, PID);
    const runsAfter = async (ask, arg) => { await S.page.evaluate(() => { window.__dueRuns = 0; }); await S.page.evaluate(ask, arg); await S.page.waitForTimeout(5500); return S.page.evaluate(() => window.__dueRuns); };
    const remote = (key) => window.dispatchEvent(new CustomEvent('dbRemoteApplied', { detail: { keys: [key] } }));
    await setTomorrow(true);
    await badgeReady();
    r = await S.page.evaluate(readPage, PID);
    eq([r.sideBadge, r.notices.length], ['\uD83D\uDCC5 1', 1], 'this page saved the calendar copy: the notice and the count come without a reload');
    await S.page.waitForTimeout(5500);
    eq(await runsAfter(remote, 'en_utility_cust_' + PID), 0, 'another key from another person: nothing is worked out');
    eq(await runsAfter(remote, 'en_cal_snap_' + PID), 1, 'the calendar copy from another person: the list is worked out again, one time');
    eq(await runsAfter(() => document.dispatchEvent(new Event('visibilitychange'))), 0, 'the page is looked at again on the same day: nothing is worked out');
    check((await runsAfter(() => {
      const real = Date.prototype.toDateString;
      Date.prototype.toDateString = () => 'the next day';
      document.dispatchEvent(new Event('visibilitychange'));
      Date.prototype.toDateString = real;
    })) >= 1, 'the page is looked at on a new day: the list is worked out again');
    await setTomorrow(false);
    await S.page.waitForSelector('.spfi .sact-due-badge', { state: 'detached', timeout: 30000 });
    r = await S.page.evaluate(readPage, PID);
    eq([r.sideBadge, r.notices.length], ['', 0], 'this page saved the calendar copy with no event: the notice and the count go away');

    console.log('[B7] the BAS copy is old: the sentence is in the notice and the count hover');
    await S.page.evaluate((a) => {
      const k = 'en_bas_snap_' + a.pid;
      const snaps = DB.get(k, null);
      Object.keys(snaps).forEach((d) => { snaps[d].importedAt = a.old; });
      return DB.set(k, snaps);
    }, { pid: PID, old: chicagoIso(CD.addDays(today, -49), 0) });
    await S.page.evaluate((a) => {
      const k = 'en_cal_snap_' + a.pid;
      const snap = DB.get(k, null);
      snap.events['syn-tomorrow'] = ['Game - Beta Room', a.start, a.end, 0, ''];
      return DB.set(k, snap);
    }, { pid: PID, start: chicagoIso(CD.addDays(today, 3), 18), end: chicagoIso(CD.addDays(today, 3), 21) });
    await S.page.evaluate((pid) => window.sactRefreshDue(pid), PID);
    r = await S.page.evaluate(readPage, PID);
    const AGE_49 = /Schedules on locations are from [A-Z][a-z]{2} \d+ \(49 days old\)\. Import a Location Audit Log or the Schedule Instances report to be sure\./;
    check(r.notices.length >= 1 && r.notices.every((n) => AGE_49.test(n.detail)), 'every notice says: the copy is 49 days old, import again');
    check(AGE_49.test(r.sideTip) && /\(49 days old\)\./.test(r.tabTip), 'the count hover says it too: "' + r.sideTip + '"');

    console.log('[B8] layout');
    await S.page.evaluate(showApp);
    for (const [w, h] of [[1920, 1000], [1366, 800]]) {
      await S.page.setViewportSize({ width: w, height: h });
      await S.page.waitForTimeout(300);
      const rr = await S.page.evaluate(readPage, PID);
      check(rr.scrollX <= 0, w + ' wide: no sideways scroll of the page (' + rr.scrollX + ')');
    }
    const pageErrs = S.pageErrors.concat(S.errors);
    check(pageErrs.length === 0, 'no page error (' + pageErrs.slice(0, 2).join(' | ') + ')');
    await S.close();
    S = null;
  } finally {
    if (S) await S.close().catch(() => {});
    srv.close();
  }
}

(async () => {
  if (lib) {
    console.log('[B] page part (headless Chromium, synthetic seed)');
    await partB();
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('ERROR', e); process.exit(2); });
