// tools/test-calendar-data-age-2026-12-30.js - the Calendar tab judges an event only as far as the WebCTRL data in the site is new:
//   1. one default period (today + 7 days) for the tab, the card and the count; 2. a covered event on data older than 7 days is "Covered on <day> data",
//   not green; 3. the age line text; 4. a district Holiday that comes through an imported audit log makes events not covered unless an Override covers them.
// Run: node tools/test-calendar-data-age-2026-12-30.js . SYNTHETIC data only (made-up buildings and names).
'use strict';
const assert = require('assert');
const SA = require('../computations/sched-actions.js');
const BC = require('../computations/bas-coverage.js');
const BD = require('../app/bas-diff.js');
const CD = require('../app/calendar-diff.js');
const BAL = require('../app/bas-audit-log.js');

const TZ = 'America/Chicago';
const ROOT = '/Test District';
const L = ROOT + '/Test Alpha Hall/Area 1';
const GYM = L + '|Zone Gym';
const z = (d, h, m) => new Date(d + 'T' + String(h).padStart(2, '0') + ':' + String(m || 0).padStart(2, '0') + ':00-06:00').toISOString();
const ev = (t, d, h1, h2) => [t, z(d, h1), z(d, h2), 0, ''];
const rows = { [GYM]: [[0, 360, 'unocc'], [360, 960, 'occ'], [960, 0, 'unocc']] };
const map = { spaces: { 'tah gym': { space: 'TAH Gym', programs: [GYM], confirmed: true } } };
const practice = { name: 'Practice', priority: 'Normal', type: 'weekly', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], dates: [], from: '', to: '', recur: null, periods: [{ mode: 'occ', from: 480, to: 720 }], raw: '' };
const group = (schedules) => ({ 'Test Alpha Hall|Gyms': { building: 'Test Alpha Hall', group: 'Gyms', schedules, members: ['Area 1 / Zone Gym'] } });
let n = 0;
function check(name, fn) {
  fn();
  n++;
  console.log('ok - ' + name);
}
const snapsAt = (days, importedAt, r) => { const s = {}; days.forEach((d) => (s[d] = { rows: r || rows, importedAt })); return s; };

// --- 1. one default period ---------------------------------------------------------------------
check('the default period is today and the next 7 days, the same days as the count', () => {
  const p = CD.defaultPeriod('2026-12-30');
  assert.deepStrictEqual([p.from, p.to, p.label], ['2026-12-30', '2027-01-06', 'Dec 30 - Jan 6, 2027']);
  assert.strictEqual(CD.DEFAULT_DAYS, 7);
  // an event on day 7 is in the count (dueSoon) and in the period; an event on day 8 is in neither
  const events = { a: ev('Late - TAH Gym', '2027-01-06', 18, 20), b: ev('Late - TAH Gym', '2027-01-07', 18, 20) };
  const o = { events, map, snaps: snapsAt(['2026-12-28', '2026-12-29', '2026-12-30'], '2026-12-29T12:00:00Z'), groups: group([]), locations: [], scheduleEdits: [], tz: TZ, today: '2026-12-30', now: '2026-12-30T18:00:00Z', stored: { actions: {} }, matrixRooms: [], latestImport: '2026-12-29T12:00:00Z' };
  const shown = CD.listView({ events, last: null, tz: TZ, from: p.from, to: p.to, q: '', changesOnly: false }).items.length;
  assert.strictEqual(shown, 1);
  const due = SA.dueSoon(o);
  assert.strictEqual(due.entries.length, 1);
  assert.strictEqual(due.days, CD.DEFAULT_DAYS);
  const tv = SA.todoView(Object.assign({}, o, { from: p.from, to: p.to, rows: [events.a] }));
  assert.strictEqual(tv.todo.length, due.entries.length);
});

// --- 2. old data is not green ---------------------------------------------------------------------
const ctxAt = (today, snapDay, extra) => Object.assign({ map, snaps: snapsAt([snapDay], snapDay + 'T15:00:00Z'), groups: group([practice]), locations: [], scheduleEdits: [], tz: TZ, today, doneMarks: {} }, extra || {});
const covered = ev('Practice - TAH Gym', '2026-12-30', 8, 12);
const OLD = '2026-11-12';
const DAYS = (groups, locations) => ({ groups, locations });
// A group-run event (the gym is in the group 'Gyms') and a location-only event (a room in no group, covered by the BAS copy).
const ROOM = L + '|Zone Lib';
const rowsBoth = { [GYM]: rows[GYM], [ROOM]: rows[GYM] };
const map2 = { spaces: { 'tah gym': { space: 'TAH Gym', programs: [GYM], confirmed: true }, 'tah lib': { space: 'TAH Lib', programs: [ROOM], confirmed: true } } };
const groupEv = ev('Practice - TAH Gym', '2026-12-30', 8, 12);
const locEv = ev('Meeting - TAH Lib', '2026-12-30', 8, 12);
const ctx2 = (days, extra) => Object.assign({ map: map2, snaps: snapsAt(['2026-12-28', '2026-12-29', '2026-12-30'], '2026-12-30T15:00:00Z', rowsBoth), groups: group([practice]), locations: [], scheduleEdits: [], tz: TZ, today: '2026-12-30', doneMarks: {}, dataDays: days }, extra || {});
check('dataDays: groups = the groups import day only; locations = newest of copies, audit log day and groups import', () => {
  const o = { snaps: snapsAt(['2026-10-29', '2026-10-30'], '2026-10-30T15:00:00Z'), tz: TZ, groupsImportedAt: '2026-11-12T15:00:00Z', auditLastDay: '2026-12-04' };
  assert.deepStrictEqual(BC.dataDays(o), { groups: '2026-11-12', locations: '2026-12-04' });
  assert.deepStrictEqual(BC.dataDays(Object.assign({}, o, { auditLastDay: '' })), { groups: '2026-11-12', locations: '2026-11-12' });
  assert.deepStrictEqual(BC.dataDays(Object.assign({}, o, { auditLastDay: '', groupsImportedAt: '' })), { groups: '', locations: '2026-10-30' });
  assert.deepStrictEqual(BC.dataDays({ snaps: {}, tz: TZ }), { groups: '', locations: '' });
});
check('fresh audit log + old groups: the group event is "Covered on Nov 12 data", the location-only event is plain Covered', () => {
  const days = DAYS(OLD, '2026-12-29');
  const g = SA.eventStatus(groupEv, 'g', ctx2(days));
  assert.strictEqual(g.state, 'covered');
  assert.strictEqual(g.covered, true);
  assert.strictEqual(g.label, 'Covered on Nov 12 data');
  assert(g.hover.indexOf('WebCTRL changes after that day are not in the site.') > 0, g.hover);
  const l = SA.eventStatus(locEv, 'l', ctx2(days));
  assert.strictEqual(l.label.indexOf('Covered'), 0);
  assert.strictEqual(l.stale, undefined);
  assert.strictEqual(l.state, 'covered');
});
check('a new groups import makes both fresh (locations take the same day)', () => {
  const days = BC.dataDays({ snaps: {}, tz: TZ, groupsImportedAt: '2026-12-30T16:00:00Z', auditLastDay: '2026-12-04' });
  assert.deepStrictEqual(days, { groups: '2026-12-30', locations: '2026-12-30' });
  assert.strictEqual(SA.eventStatus(groupEv, 'g', ctx2(days)).stale, undefined);
  assert.strictEqual(SA.eventStatus(locEv, 'l', ctx2(days)).stale, undefined);
});
check('7 days old is fresh, 8 days old is old', () => {
  assert.strictEqual(SA.eventStatus(groupEv, 'g', ctx2(DAYS('2026-12-23', '2026-12-30'))).stale, undefined);
  assert.strictEqual(SA.eventStatus(groupEv, 'g', ctx2(DAYS('2026-12-22', '2026-12-30'))).label, 'Covered on Dec 22 data');
});
check('a to-do on an old group copy keeps its line and state, with one neutral note; a to-do outside groups gets no note', () => {
  const late = ev('Late - TAH Gym', '2026-12-30', 18, 20);
  const g = SA.eventStatus(late, 'g', ctx2(DAYS(OLD, '2026-12-29')));
  assert.strictEqual(g.state, 'todo');
  assert.strictEqual(g.oldNote, "The site's copy of this group is from Nov 12. Check WebCTRL first.");
  assert(g.hover.indexOf(g.oldNote) > 0);
  const l = SA.eventStatus(ev('Late - TAH Lib', '2026-12-30', 18, 20), 'l', ctx2(DAYS(OLD, '2026-12-29')));
  assert.strictEqual(l.state, 'todo');
  assert.strictEqual(l.oldNote, undefined);
  assert.strictEqual(SA.eventStatus(late, 'g', ctx2(DAYS('2026-12-30', '2026-12-30'))).oldNote, undefined);
});
const viewOf = (days, events, rowsList) => SA.todoView({ events, map: map2, snaps: snapsAt(['2026-12-28', '2026-12-29', '2026-12-30'], '2026-12-30T15:00:00Z', rowsBoth), groups: group([practice]), locations: [], scheduleEdits: [], tz: TZ, today: '2026-12-30', now: '2026-12-30T18:00:00Z', stored: { actions: {} }, matrixRooms: [], from: '2026-12-30', to: '2027-01-06', rows: rowsList, dataDays: days });
check('todoView: the to-do line carries the note and the counts do not move', () => {
  const late = ev('Late - TAH Gym', '2026-12-30', 18, 20);
  const evs = { a: groupEv, b: locEv, c: late };
  const fresh = viewOf(DAYS('2026-12-30', '2026-12-30'), evs, [groupEv, locEv, late]);
  const old = viewOf(DAYS(OLD, '2026-12-29'), evs, [groupEv, locEv, late]);
  assert.strictEqual(old.todo.length, fresh.todo.length);
  assert.strictEqual(old.status.covered, fresh.status.covered);
  assert.deepStrictEqual(old.coveredOld, { '2026-11-12': 1 });
  assert.deepStrictEqual(old.todoOld, ['2026-11-12']);
  assert.strictEqual(old.todo[0].oldNote, "The site's copy of this group is from Nov 12. Check WebCTRL first.");
  assert.strictEqual(fresh.todo[0].oldNote, '');
  assert(old.covered.some((c) => c.reason.indexOf('Covered on data from Nov 12.') === 0));
});
check('dataAge: one line for each old source, naming the file and the one import that fixes it', () => {
  const o = (g, a) => ({ snaps: {}, tz: TZ, groupsImportedAt: g + 'T15:00:00Z', auditLastDay: a, today: '2026-12-30' });
  const a = SA.dataAge(o('2026-11-12', '2026-12-29'));
  assert.strictEqual(a.lines.length, 1);
  assert.deepStrictEqual([a.lines[0].source, a.lines[0].button], ['groups', 'groups']);
  assert.strictEqual(a.lines[0].text, 'Scheduling groups are from Nov 12 (48 days old). The audit log does not show changes in groups. In WebCTRL: Reports > Schedule Instances, save as CSV, then import it here.');
  const both = SA.dataAge(Object.assign(o('2026-11-12', '2026-12-04'), { groupsImportedAt: '2026-11-12T15:00:00Z' }));
  assert.deepStrictEqual(both.lines.map((l) => l.button), ['groups', 'audit']);
  assert(both.lines[1].text.indexOf('Schedules on locations are from Dec 4 (26 days old).') === 0 && both.lines[1].text.indexOf('Location Audit Log') > 0, both.lines[1].text);
  assert.strictEqual(SA.dataAge(o('2026-12-29', '2026-12-29')).stale, false);
  assert.strictEqual(SA.dataAge({ snaps: {}, tz: TZ, today: '2026-12-30' }).stale, false);
});
check('dueNotes (the hover of the count) reads the same per-source days, also after a groups import that writes no schedule copy', () => {
  const age = SA.dataAge({ snaps: {}, tz: TZ, groupsImportedAt: '2026-12-30T15:00:00Z', auditLastDay: '', today: '2026-12-30' });
  assert.deepStrictEqual(SA.dueNotes({ age, uncheckedCount: 0, days: 7 }), ['Scheduling groups are from Dec 30 (today).', 'Schedules on locations are from Dec 30 (today).']);
  const old = SA.dataAge({ snaps: {}, tz: TZ, groupsImportedAt: '2026-11-12T15:00:00Z', auditLastDay: '2026-12-29', today: '2026-12-30' });
  assert.strictEqual(SA.dueNotes({ age: old, uncheckedCount: 0, days: 7 })[0], 'Scheduling groups are from Nov 12 (48 days old). Import the Schedule Instances report to be sure.');
});
check('buildInput carries dataDays', () => {
  const kv = { en_bas_snap_1: snapsAt(['2026-10-29'], '2026-10-29T15:00:00Z'), en_bas_groups_1: { importedAt: '2026-11-12T15:00:00Z', groups: {}, locations: [] }, en_cal_cfg_1: { icsUrl: 'x' } };
  const io = { get: (k, fb) => (k in kv ? kv[k] : fb), matrixRows: () => [], manualRows: () => ({}), auditList: () => ({ lastDay: '2026-12-04', rows: [] }), now: '2026-12-30T18:00:00Z' };
  assert.deepStrictEqual(SA.buildInput(io, 1).dataDays, { groups: '2026-11-12', locations: '2026-12-04' });
});

// --- 3. events that cannot be checked are listed with the part of the place that has no BAS space ----------------------
check('checkStatus lists each event that cannot be checked, with the unmatched part of its place', () => {
  const split = ev('Practice - TAH Gym/Aux Gym', '2026-12-30', 8, 12);
  const ctx = { map: map2, snaps: snapsAt(['2026-12-28', '2026-12-29', '2026-12-30'], '2026-12-30T15:00:00Z', rowsBoth), groups: group([practice]), locations: [], scheduleEdits: [], tz: TZ };
  const st = BC.checkStatus([split, groupEv], ctx);
  assert.strictEqual(st.uncheckable, st.unchecked.length);
  const u = st.unchecked.filter((x) => x.row === split);
  assert.strictEqual(st.uncheckable, 1);
  assert.strictEqual(u.length, 1);
  assert.strictEqual(u[0].status, 'suggest');
  assert.deepStrictEqual(u[0].unmatched, ['Aux Gym']);
  assert.strictEqual(u[0].place, 'TAH Gym/Aux Gym');
  assert(st.unchecked.every((x) => x.row !== groupEv));
});

// --- 4. a district Holiday that comes through an imported audit log ---------------------------------------
const logEvent = (locIndex, name, priority, type, body, day) => [day + 'T09:00:00', 'A', locIndex, '"Occupancy" schedule "' + name + '" at priority "' + priority + '"\nType ' + type + '\n' + body, 'x'];
const importedLog = (extra) => BAL.changeList({
  locs: [ROOT, L],
  ops: {},
  lastDay: '2026-12-20',
  events: [logEvent(0, 'Winter Break', 'Holiday', '"Date Range", "Mon 21 Dec 2026" through "Fri 1 Jan 2027"', 'At "0:0" set "Unoccupied"', '2026-12-18')].concat(extra || []),
});
const holidayEvent = ev('Practice - TAH Gym', '2026-12-28', 8, 12);
const fromLog = (log) => ({ map, snaps: snapsAt(['2026-11-02'], '2026-11-02T15:00:00Z'), groups: group([practice]), locations: SA.locationsOf(null, log), scheduleEdits: SA.scheduleEditsOf(log), tz: TZ, today: '2026-12-26' });
check('Holiday on the district root from an imported audit log: the event in the range is not covered', () => {
  const ctx = fromLog(importedLog());
  const c = BC.coverageOf(holidayEvent, ctx);
  assert.strictEqual(c.state, 'todo');
  assert.strictEqual(c.covered, false);
  assert.strictEqual(c.needsOverride, true);
  assert.deepStrictEqual(c.unoccupiedBy, ['Winter Break (Holiday priority)']);
});
check('the same event outside the Holiday range is covered by the group schedule', () => {
  const c = BC.coverageOf(ev('Practice - TAH Gym', '2027-01-05', 8, 12), fromLog(importedLog()));
  assert.strictEqual(c.state, 'covered');
});
check('an Override edit in the same audit log covers the event; a Normal edit does not', () => {
  const edit = (priority) => logEvent(1, 'Practice', priority, '"Weekly", days: Mon', 'At "0:0" set "null"\nAt "8:0" set "Occupied"\nAt "12:0" set "null"', '2026-12-19');
  assert.strictEqual(BC.coverageOf(holidayEvent, fromLog(importedLog([edit('Normal')]))).state, 'todo');
  assert.strictEqual(BC.coverageOf(holidayEvent, fromLog(importedLog([edit('Override')]))).state, 'edited');
});
check('an Override schedule in the group covers the event under the audit log Holiday', () => {
  const over = { name: 'Break Practice', priority: 'Override', type: 'range', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], dates: [], from: '2026-12-28', to: '2027-01-01', recur: null, periods: [{ mode: 'occ', from: 480, to: 720 }], raw: '' };
  const ctx = Object.assign(fromLog(importedLog()), { groups: group([practice, over]) });
  assert.strictEqual(BC.coverageOf(holidayEvent, ctx).state, 'covered');
});

console.log('PASS ' + n + ' checks');
