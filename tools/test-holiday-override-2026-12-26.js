// tools/test-holiday-override-2026-12-26.js - a Holiday schedule that makes an event unoccupied: the calendar must say that the new
// schedule needs the Override priority (a Normal schedule does not beat a Holiday). Run: node tools/test-holiday-override-2026-12-26.js
// SYNTHETIC data only (made-up buildings and names).
'use strict';
const assert = require('assert');
const SA = require('../computations/sched-actions.js');
const BC = require('../computations/bas-coverage.js');
const BD = require('../app/bas-diff.js');
const BAL = require('../app/bas-audit-log.js');

const TZ = 'America/Chicago';
const ROOT = '/Test District';
const L = ROOT + '/Test Alpha Hall/Area 1';
const GYM = L + '|Zone Gym';
const z = (d, h, m) => new Date(d + 'T' + String(h).padStart(2, '0') + ':' + String(m || 0).padStart(2, '0') + ':00-06:00').toISOString();
const ev = (t, d, h1, h2) => [t, z(d, h1), z(d, h2), 0, ''];
// The saved BAS schedule of a normal week: the gym runs 6 AM to 4 PM every weekday.
const rows = { [GYM]: [[0, 360, 'unocc'], [360, 960, 'occ'], [960, 0, 'unocc']] };
const snaps = {};
['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'].forEach((d) => (snaps[d] = { rows }));
const map = { spaces: { 'tah gym': { space: 'TAH Gym', programs: [GYM], confirmed: true } } };
const sched = (name, priority, from, to, mode, a, b, days) => ({ name, priority, type: 'range', days: days || [], dates: [], from, to, recur: null, periods: [{ mode, from: a, to: b }], raw: '' });
const practice = { name: 'Practice', priority: 'Normal', type: 'weekly', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], dates: [], from: '', to: '', recur: null, periods: [{ mode: 'occ', from: 480, to: 720 }], raw: '' };
const off = Object.assign({}, practice, { name: 'Saved Practice', days: [] });
const winter = sched('Winter Break', 'Holiday', '2026-12-21', '2027-01-01', 'unocc', 0, 1440);
const at = (location, schedule) => ({ location, building: BD.buildingOf(location), area: BD.areaOf(location), schedule });
const group = (schedules) => ({ 'Test Alpha Hall|Gyms': { building: 'Test Alpha Hall', group: 'Gyms', schedules, members: ['Area 1 / Zone Gym'] } });
const events = { p: ev('Practice - TAH Gym', '2026-12-28', 8, 12) };
const base = (over) => Object.assign({ events, map, snaps, groups: group([practice]), locations: [at(ROOT, winter)], scheduleEdits: [], tz: TZ, today: '2026-12-26' }, over || {});
let n = 0;
function check(name, fn) {
  fn();
  n++;
  console.log('ok - ' + name);
}

check('no holiday: the Normal schedule covers the event', () => {
  assert.strictEqual(SA.computeActions(base({ locations: [] })).length, 0);
});

check('district Holiday over a Normal group schedule: one line, and it names the Override priority', () => {
  const a = SA.computeActions(base());
  assert.strictEqual(a.length, 1);
  assert.strictEqual(a[0].change, 'add 8:00 AM - 12:00 PM to group Gyms with Override priority');
  assert(a[0].text.endsWith('-> ' + a[0].change));
  assert.strictEqual(a[0].needsOverride, true);
});

check('an event that is only outside the normal hours keeps the short words (no Override)', () => {
  const a = SA.computeActions(base({ events: { p: ev('Practice - TAH Gym', '2026-12-28', 18, 20) }, locations: [] }));
  assert.strictEqual(a[0].change, 'add 6:00 PM - 8:00 PM to group Gyms');
  assert.strictEqual(a[0].needsOverride, false);
});

check('the To do row says Override, and why', () => {
  const o = base({ from: '2026-12-26', to: '2027-01-01', rows: [events.p], now: '2026-12-26T18:00:00Z', stored: { actions: {} }, matrixRooms: [] });
  const t = SA.todoView(o).todo;
  assert.strictEqual(t.length, 1);
  assert.strictEqual(t[0].doThis, 'Do this: in WebCTRL, group Gyms, add a one-day schedule Mon Dec 28, 8:00 AM\u201312:00 PM, with Override priority.');
  assert(t[0].why.indexOf('The schedule Winter Break (Holiday priority) keeps this space unoccupied. A Normal schedule does not change that.') > 0, t[0].why);
  assert(t[0].why.indexOf('does not cover the whole event') < 0, t[0].why);
});

check('a saved Normal schedule with no day selected is not offered under a Holiday', () => {
  const o = base({ groups: group([off]), from: '2026-12-26', to: '2027-01-01', rows: [events.p], now: '2026-12-26T18:00:00Z', stored: { actions: {} }, matrixRooms: [] });
  assert(SA.todoView(o).todo[0].doThis.indexOf('Or turn on') < 0);
  const plain = Object.assign({}, o, { locations: [], events: { p: ev('Practice - TAH Gym', '2026-12-28', 18, 20) }, groups: group([Object.assign({}, off, { periods: [{ mode: 'occ', from: 1080, to: 1200 }] })]) });
  plain.rows = [plain.events.p];
  assert(SA.todoView(plain).todo[0].doThis.indexOf('Or turn on the saved schedule Saved Practice') > 0);
});

check('an Override schedule in the group covers the event, and the words name it', () => {
  const over = sched('Break Practice', 'Override', '2026-12-28', '2027-01-01', 'occ', 480, 720, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
  const o = base({ groups: group([practice, over]) });
  assert.strictEqual(SA.computeActions(o).length, 0);
  const c = BC.describe(BC.coverageOf(events.p, o), o);
  assert(c.hover.indexOf('Covered by Break Practice in group Gyms') === 0, c.hover);
});

check('the same hours in the break and after it are two lines: one Override, one Normal', () => {
  const a = SA.computeActions(base({ groups: group([]), events: { p: ev('Late - TAH Gym', '2026-12-28', 18, 20), q: ev('Late - TAH Gym', '2027-01-05', 18, 20) } }));
  assert.deepStrictEqual(a.map((x) => [x.dates.join(), x.needsOverride]).sort(), [['2026-12-28', true], ['2027-01-05', false]]);
});

const store = (type, name, priority, at0) => ({
  locs: [ROOT],
  ops: {},
  lastDay: '2026-12-20',
  events: [['2026-12-18T09:00:00', 'A', 0, '"Occupancy" schedule "' + name + '" at priority "' + priority + '"\nType ' + type + '\n' + at0, 'x']],
});
check('a Date Range Holiday in the audit log counts', () => {
  const log = BAL.changeList(store('"Date Range", "Mon 21 Dec 2026" through "Fri 1 Jan 2027"', 'Winter Break', 'Holiday', 'At "0:0" set "Unoccupied"'));
  const s = log.dateSchedules[0].schedule;
  assert.deepStrictEqual([s.type, s.from, s.to], ['range', '2026-12-21', '2027-01-01']);
  const a = SA.computeActions(base({ locations: SA.locationsOf(null, log) }));
  assert.strictEqual(a[0].change, 'add 8:00 AM - 12:00 PM to group Gyms with Override priority');
});
check('a Dated Weekly schedule in the audit log keeps only its weekdays', () => {
  const log = BAL.changeList(store('"Dated Weekly", "Mon 21 Dec 2026" through "Fri 1 Jan 2027" days: Mon Wed', 'Camp', 'Normal', 'At "0:0" set "null"\nAt "8:0" set "Occupied"\nAt "12:0" set "null"'));
  const s = log.dateSchedules[0].schedule;
  const runs = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-30', '2027-01-01', '2027-01-04'].filter((d) => BD.scheduleAppliesOn(s, d));
  assert.deepStrictEqual(runs, ['2026-12-21', '2026-12-23', '2026-12-30']);
});
check('a range that ends in the year 9999 is read at once', () => {
  const s = BAL.changeList(store('"Date Range", "Mon 21 Dec 2026" through "Fri 31 Dec 9999"', 'No end', 'Holiday', 'At "0:0" set "Unoccupied"')).dateSchedules[0].schedule;
  assert.deepStrictEqual([s.from, s.to, s.dates.length], ['2026-12-21', '9999-12-31', 0]);
});
check('a range that was deleted counts only up to the day before', () => {
  const st = store('"Date Range", "Mon 14 Dec 2026" through "Fri 1 Jan 2027"', 'Winter Break', 'Holiday', 'At "0:0" set "Unoccupied"');
  st.events.push(['2026-12-23T09:00:00', 'D', 0, st.events[0][3], 'x']);
  const list = BAL.changeList(st).dateSchedules;
  assert.deepStrictEqual(list.map((l) => [l.schedule.from, l.schedule.to]), [['2026-12-18', '2026-12-22']]);
});

check('a Normal weekly edit in the audit log does not cover an event under a Holiday; an Override edit does', () => {
  const edit = (priority) => {
    const st = { locs: [L], ops: {}, lastDay: '2026-12-20', events: [['2026-12-18T09:00:00', 'A', 0, '"Occupancy" schedule "Practice" at priority "' + priority + '"\nType "Weekly", days: Mon\nAt "0:0" set "null"\nAt "8:0" set "Occupied"\nAt "12:0" set "null"', 'x']] };
    return SA.scheduleEditsOf(BAL.changeList(st));
  };
  assert.strictEqual(BC.coverageOf(events.p, base({ scheduleEdits: edit('Normal') })).state, 'todo');
  assert.strictEqual(BC.coverageOf(events.p, base({ scheduleEdits: edit('Override') })).state, 'edited');
});

check('a group with no saved rooms is a probable cover under a Holiday only with an Override schedule', () => {
  const g = (p) => Object.assign(group([practice]), { 'Test Alpha Hall|Other': { building: 'Test Alpha Hall', group: 'Other', schedules: [Object.assign({}, practice, { priority: p })], members: [] } });
  assert.strictEqual(BC.coverageOf(events.p, base({ groups: g('Normal') })).state, 'todo');
  assert.strictEqual(BC.coverageOf(events.p, base({ groups: g('Override') })).state, 'unknown');
});

check('the main schedule of a building obeys a district Holiday', () => {
  const locs = [at(ROOT + '/Test Alpha Hall', practice), at(ROOT, winter)];
  assert.deepStrictEqual(BC.mainScheduleOn(locs, 'Test Alpha Hall', '2026-12-28'), { has: true, occ: [] });
  assert.deepStrictEqual(BC.mainScheduleOn(locs, 'Test Alpha Hall', '2027-01-05').occ, [[480, 720, 'occ']]);
  assert.strictEqual(BC.mainScheduleOn([at(ROOT, winter)], 'Test Alpha Hall', '2026-12-28').has, false);
});

console.log('PASS ' + n + ' checks');
