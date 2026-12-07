// tools/test-sched-actions.js - the "What needs to change" list: actions, Done, closing, reopening, waste. Run: node tools/test-sched-actions.js
// SYNTHETIC data only (made-up buildings and names).
'use strict';
const fs = require('fs');
const path = require('path');
const SA = require('../computations/sched-actions.js');
let fails = 0;
function eq(a, b, msg) {
  const x = JSON.stringify(a);
  const y = JSON.stringify(b);
  if (x !== y) {
    fails++;
    console.log('FAIL: ' + msg + '\n  got  ' + x + '\n  want ' + y);
  }
}

const TZ = 'America/Chicago';
const L = '/Test District/Test Alpha Hall/Area 1';
const R = '/Test District/Test Beta School/Roof';
const occ = (a, b) => [[0, a, 'unocc'], [a, b, 'occ'], [b, 0, 'unocc']];
const allDay = [[0, 0, 'occ']];
const mkRows = (gymEnd) => ({
  [L + '|AHU-1 - Gym']: occ(300, gymEnd),
  [L + '|AHU-2']: occ(300, 960),
  [L + '|Pole Lights']: allDay,
  [R + '|Hall Lights']: allDay,
  [R + '|HW-1 Boiler']: allDay,
  [R + '|DHW Recirc']: allDay,
  [R + '|Air Handler ERV-1']: allDay,
});
const mkSnaps = (gymEnd, importedAt) => ({
  '2026-10-30': { importedAt: importedAt, rows: mkRows(gymEnd) },
  '2026-10-31': { importedAt: importedAt, rows: mkRows(gymEnd) },
});
const z = (d, h, m) => new Date(d + 'T' + String(h).padStart(2, '0') + ':' + String(m || 0).padStart(2, '0') + ':00-05:00').toISOString();
const events = {
  g1: ['Game - TAH Gym', z('2026-10-30', 18, 0), z('2026-10-30', 21, 0), 0, ''],
  old: ['Game - TAH Gym', z('2026-10-29', 18, 0), z('2026-10-29', 21, 0), 0, ''],
  hv: ['Meet - TAH Plant', z('2026-10-30', 18, 0), z('2026-10-30', 21, 0), 0, ''],
  day: ['Trip - TAH Gym', '2026-10-30', '2026-10-31', 1, ''],
};
const map = {
  spaces: {
    'tah gym': { space: 'TAH Gym', programs: [L + '|AHU-1 - Gym'], confirmed: true },
    'tah plant': { space: 'TAH Plant', programs: [R + '|HW-1 Boiler', L + '|AHU-2'], confirmed: true },
  },
};
const groups = { 'Test Alpha Hall|Gyms': { building: 'Test Alpha Hall', group: 'Gyms', schedules: [], members: ['Area 1 / AHU-1 - Gym', 'Area 1 / Room 9 v1 : 2'] } };
const base = { events, map, groups, tz: TZ, today: '2026-10-30' };
const o = (gymEnd, extra) => Object.assign({}, base, { snaps: mkSnaps(gymEnd, '2026-10-29T20:00:00Z') }, extra || {});

// the list: only a Not covered event, today or later, never a serving unit or all-day event
let a = SA.computeActions(o(1080));
eq(a.length, 1, 'one action: the Not covered game (past game, plant event and all-day event make none)');
const G1 = a[0].id;
eq(a[0].eventIds, ['g1'], 'the action is the game');
eq(a[0].text, 'Fri Oct 30 Game - TAH Gym: AHU-1 - Gym unoccupied 6:00 PM - 9:00 PM -> add 6:00 PM - 9:00 PM to group Gyms', 'action line');
const part = SA.computeActions(o(1140, { events: { p: ['Game - TAH Gym', z('2026-10-30', 18, 0), z('2026-10-30', 21, 0), 0, ''] } }));
eq(part[0].text.split(': ')[1], 'AHU-1 - Gym unoccupied 7:00 PM - 9:00 PM -> add 7:00 PM - 9:00 PM to group Gyms', 'part of the event short');
eq(SA.computeActions(o(1260)).length, 0, 'covered: no action');
const two = Object.assign({}, events, { g2: ['Late - TAH Gym', z('2026-10-31', 19, 0), z('2026-10-31', 21, 0), 0, ''] });
const s2 = SA.computeActions(o(1080, { events: two }));
eq(s2[0].eventIds, ['g2'], 'newest event first, Oct 31 before Oct 30');

// status over time
const t1 = '2026-10-30T15:00:00Z';
let r = SA.reconcile(o(1080, { stored: null, now: t1, latestImport: '2026-10-29T20:00:00Z' }));
eq(r.changes.map((c) => c.what), ['New action'], 'first look opens the action');
eq(r.stored.actions[G1].status, 'open', 'status open');
// the lines of one period say where the change goes and what the group has now; the copy note says how old the data is
const gs = { 'Test Alpha Hall|Gyms': { building: 'Test Alpha Hall', group: 'Gyms', members: ['Area 1 / AHU-1 - Gym'], schedules: [
  { name: 'Open Gym', priority: 'Normal', type: 'weekly', days: ['Mon', 'Wed'], dates: [], from: '', to: '', recur: null, periods: [{ mode: 'occ', from: 960, to: 1080 }] },
  { name: 'stagger', priority: 'Normal', type: 'weekly', days: [], dates: [], from: '', to: '', recur: null, periods: [{ mode: 'occ', from: 360, to: 900 }] },
] } };
const pn = SA.periodNeeds(o(1080, { groups: gs, from: '2026-10-30', to: '2026-10-31' }));
eq(pn.length, 1, 'period list: one line');
eq(pn[0].where, 'Test Alpha Hall / Area 1 / AHU-1 - Gym', 'line says building / area / program');
eq(pn[0].groupNow, 'Open Gym, Mon,Wed, 4:00 PM-6:00 PM; stagger, No days selected (not active), 6:00 AM-3:00 PM', 'line shows the group schedules now, a schedule with no day as not active');
// one group, two units (as in the real data: an auditorium unit in the gym group): the line names every unit its events use
const gs3 = { 'Test Alpha Hall|Gyms': { building: 'Test Alpha Hall', group: 'Gyms', schedules: [], members: ['Area 1 / AHU-1 - Gym', 'Area 1 / AHU-3 Stage'] } };
const rows3 = Object.assign(mkRows(1080), { [L + '|AHU-3 Stage']: occ(300, 1080) });
const snaps3 = { '2026-10-30': { importedAt: '2026-10-29T20:00:00Z', rows: rows3 } };
const map3 = { spaces: Object.assign({}, map.spaces, { 'tah stage': { space: 'TAH Stage', programs: [L + '|AHU-3 Stage'], confirmed: true } }) };
const ev3 = { g1: events.g1, c1: ['Concert - TAH Stage', z('2026-10-30', 18, 0), z('2026-10-30', 21, 0), 0, ''] };
const pn3 = SA.periodNeeds(Object.assign({}, base, { events: ev3, map: map3, groups: gs3, snaps: snaps3, from: '2026-10-30', to: '2026-10-31' }));
eq(pn3.length, 1, 'two units of one group, same time: one line');
eq(pn3[0].where, 'Test Alpha Hall / Area 1 / AHU-1 - Gym; Test Alpha Hall / Area 1 / AHU-3 Stage', 'line names both units, not only the first');
// a group whose saved building name differs from the BAS location name (as in the real data: 'Test Alpha' and 'Test Alpha Hall ') still shows its schedules
const gs2 = { 'Test Alpha|Gyms': { building: 'Test Alpha', group: 'Gyms', members: ['Area 1 / AHU-1 - Gym'], schedules: gs['Test Alpha Hall|Gyms'].schedules } };
eq(SA.periodNeeds(o(1080, { groups: gs2, from: '2026-10-30', to: '2026-10-31' }))[0].groupNow, 'Open Gym, Mon,Wed, 4:00 PM-6:00 PM; stagger, No days selected (not active), 6:00 AM-3:00 PM', 'group schedules found although the building names differ');
eq(SA.periodNeeds(o(1080, { from: '2026-10-30', to: '2026-10-31' }))[0].groupNow, '', 'no group schedules saved: empty text');
eq(
  SA.copyNote({ snapFetchedAt: '2026-10-23T15:00:00Z', snaps: mkSnaps(1080, ''), tz: TZ, today: '2026-10-30' }),
  'Saved calendar: Fri Oct 23, 2026 (7 days old). Saved BAS schedules: Fri Oct 30, 2026, Sat Oct 31, 2026.',
  'copy note: calendar age and BAS schedule dates',
);
eq(SA.copyNote({ snapFetchedAt: '', snaps: {}, tz: TZ, today: '2026-10-30' }), 'No calendar saved. No BAS schedule saved.', 'copy note: nothing saved');

// nothing new
eq(SA.reconcile(o(1080, { stored: r.stored, now: t1, latestImport: '2026-10-29T20:00:00Z' })).changes, [], 'second look changes nothing');
// done by a person
let d = SA.setStatus(r.stored, G1, 'done', 'TST User', '2026-10-30T16:00:00Z');
eq([d.stored.actions[G1].status, d.stored.actions[G1].doneBy, d.stored.actions[G1].doneAt], ['done', 'TST User', '2026-10-30T16:00:00Z'], 'done records who and when');
eq(d.changes.map((c) => c.what), ['Marked done'], 'done is a change for the history');
eq(SA.setStatus(d.stored, G1, 'done', 'x', 'y').changes, [], 'done twice changes nothing');
// no new import yet: stays done
eq(SA.reconcile(o(1080, { stored: d.stored, now: '2026-10-30T17:00:00Z', latestImport: '2026-10-29T20:00:00Z' })).stored.actions[G1].status, 'done', 'done stays done until the next import');
// a newer import still short: reopens with a note
let re = SA.reconcile(o(1080, { stored: d.stored, now: '2026-10-31T01:00:00Z', latestImport: '2026-10-30T22:00:00Z' }));
eq(re.stored.actions[G1].status, 'open', 'done and still not covered reopens');
eq(/Marked done by TST User on Fri Oct 30, 2026, still not covered after the update of Fri Oct 30, 2026/.test(re.stored.actions[G1].note), true, 'reopen note names who and when');
// a newer import fixes it: closes with the date
let cl = SA.reconcile(o(1260, { stored: r.stored, now: '2026-10-30T23:00:00Z', latestImport: '2026-10-30T22:00:00Z' }));
eq([cl.stored.actions[G1].status, cl.stored.actions[G1].note], ['closed', 'Fixed in BAS on Fri Oct 30, 2026'], 'covered closes itself');
eq(SA.reconcile(o(1260, { stored: d.stored, now: '2026-10-30T23:00:00Z', latestImport: '2026-10-30T22:00:00Z' })).stored.actions[G1].status, 'closed', 'a done action closes too when fixed');
// closed, then not covered again
eq(SA.reconcile(o(1080, { stored: cl.stored, now: '2026-10-31T02:00:00Z', latestImport: '2026-10-31T01:00:00Z' })).stored.actions[G1].status, 'open', 'closed then short again reopens');
// event removed from the calendar
const gone = SA.reconcile(o(1080, { events: {}, stored: r.stored, now: t1, latestImport: '' }));
eq(gone.stored.actions[G1].note, 'Event removed from the calendar', 'removed event closes');
// space turned Off-site
const off = SA.reconcile(o(1080, { map: { spaces: { 'tah gym': { space: 'TAH Gym', programs: [], offsite: true, confirmed: true } } }, stored: r.stored, now: t1, latestImport: '' }));
eq(off.stored.actions[G1].note, 'No longer checked (Off-site)', 'off-site closes with the reason');
// the input is not changed
eq(r.stored.actions[G1].status, 'open', 'reconcile does not change the stored object it was given');
// history record
const h = SA.historyRecord(d.changes, t1, 'TST User', 'bash_x');
eq([h.kind, h.by, h.counts.total, h.changes[0].what], ['action', 'TST User', 1, 'Marked done'], 'history record');

// Done and the daily calendar sync (backlog 4143a16f): a calendar sync is not a BAS import
{
  const mk = (evs, fetchedAt, snaps, stored, now) => SA.buildInput({
    get: (k, fb) => ({ en_cal_snap_9: { fetchedAt, events: evs }, en_bas_snap_9: snaps, en_space_map_9: map, en_bas_groups_9: { groups, locations: [] }, en_sched_actions_9: stored }[k] || fb),
    matrixRows: () => [], manualRows: () => ({}), auditList: () => ({ lastDay: '', rows: [] }), now,
  }, 9);
  const snaps1 = mkSnaps(1080, '2026-10-29T20:00:00Z');
  const first = mk(events, '2026-10-30T08:00:00Z', snaps1, null, '2026-10-30T15:00:00Z');
  const rec = SA.reconcile(first);
  const done = SA.setStatus(rec.stored, G1, 'done', 'TST User', '2026-10-30T16:00:00Z').stored;
  eq(SA.latestImport(snaps1), '2026-10-29T20:00:00Z', 'latestImport is the newest BAS import; a calendar fetch time is not in it');
  // daily sync later the same day: same events, no BAS import since Done
  const sync = mk(events, '2026-10-30T19:00:00Z', snaps1, done, '2026-10-30T19:01:00Z');
  eq(SA.reconcile(sync).changes, [], 'a daily sync with no BAS import changes nothing');
  eq(SA.persistPlan(sync, [], 'x'), null, 'the sync saves nothing: the Done mark stays');
  eq(Object.keys(SA.doneMarks(sync)), ['g1'], 'the Done mark is still on the event after the sync');
  // the sync moves the event time: Done no longer matches, reopens with a note that says the event changed
  const moved = Object.assign({}, events, { g1: ['Game - TAH Gym', z('2026-10-30', 18, 30), z('2026-10-30', 21, 0), 0, ''] });
  const mv = SA.reconcile(mk(moved, '2026-10-30T19:00:00Z', snaps1, done, '2026-10-30T19:01:00Z'));
  const act = Object.keys(mv.stored.actions).map((k) => mv.stored.actions[k]).filter((x) => x.status === 'open' && x.eventIds.indexOf('g1') !== -1);
  eq(act.length, 1, 'the moved event has one open action');
  eq(/Marked done by TST User on Fri Oct 30, 2026, then the event changed in the calendar \(sync of Fri Oct 30, 2026\)\. Check the change again/.test(act[0].note), true, 'the open line says the event changed: ' + act[0].note);
  eq(SA.doneMarks(mk(moved, '2026-10-30T19:00:00Z', snaps1, done, '2026-10-30T19:01:00Z')), {}, 'no Done mark on the changed event');
  // the place changed (same time): also reopens, same Done id when the unit is unchanged
  const placed = Object.assign({}, events, { g1: ['Game - TAH Gym', events.g1[1], events.g1[2], 0, 'TAH Gym'] });
  const pl = SA.reconcile(mk(placed, '2026-10-30T19:00:00Z', snaps1, done, '2026-10-30T19:01:00Z'));
  eq(Object.keys(pl.stored.actions).map((k) => pl.stored.actions[k]).some((x) => x.status === 'open' && /then the event changed in the calendar/.test(x.note)), true, 'a place change reopens with the event-changed note');
  // a newer BAS import that still shows it short reopens (unchanged rule)
  const snaps2 = mkSnaps(1080, '2026-10-30T20:00:00Z');
  const re2 = SA.reconcile(mk(events, '2026-10-30T19:00:00Z', snaps2, done, '2026-10-30T21:00:00Z'));
  eq(re2.stored.actions[G1].status, 'open', 'a newer BAS import still short reopens the Done action');
}

// waste: occupied all day, no event of that building that day; serving units never
let w = SA.wasteFindings(o(1080));
eq(w.map((f) => f.building + ':' + f.program + ':' + f.dates.join('+')).sort(), ['Test Beta School:Hall Lights:2026-10-30+2026-10-31'], 'a building with an event that day is left out; serving units, DHW and exterior lights are left out');
eq(SA.wasteFindings(Object.assign(o(1080), { today: '2026-12-31' })).length, 0, 'old saved days are not checked');

// one place for the rules: the tab file draws only; no network
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const ui = read('app/sched-actions.js');
eq(/computeActions|reconcile\(/.test(ui) && !/eventCoverage|minutesShort|isServingProgram/.test(ui), true, 'the tab calls SchedActions only');
eq(/fetch\(|XMLHttpRequest/.test(ui) || /fetch\(/.test(read('computations/sched-actions.js')), false, 'no network call');
eq(/BasCoverage\.eventCoverage|BC\.eventCoverage/.test(read('computations/sched-actions.js')), true, 'coverage comes from bas-coverage.js');

console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
