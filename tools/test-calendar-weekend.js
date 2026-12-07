// tools/test-calendar-weekend.js - the Saturday and Sunday BAS check: the weekend base (every program unoccupied), group and location
// schedules on top of it, Date / Date List schedules read from the imported audit log, Holiday / Override, the check counts and the
// off-site wording. Run: node tools/test-calendar-weekend.js
// SYNTHETIC data only (made-up district, buildings, rooms and events).
'use strict';
const BC = require('../computations/bas-coverage.js');
const SA = require('../computations/sched-actions.js');
const BAL = require('../app/bas-audit-log.js');
const BD = require('../app/bas-diff.js');
let fails = 0;
function eq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    fails++;
    console.log('FAIL: ' + msg + '\n  got  ' + JSON.stringify(a) + '\n  want ' + JSON.stringify(b));
  } else console.log('PASS ' + msg);
}
const TZ = 'America/Chicago';
const z = (d, h, m) => new Date(d + 'T' + String(h).padStart(2, '0') + ':' + String(m || 0).padStart(2, '0') + ':00-06:00').toISOString();
const ev = (t, sp, d, h1, h2) => [t, z(d, h1), z(d, h2), 0, sp];
const L = '/Test District/Test Alpha Hall/Area 1';
const prog = L + '|Zone Gym';
const occ = (a, b) => [[0, a, 'unocc'], [a, b, 'occ'], [b, 0, 'unocc']];
const snaps = { '2026-12-03': { rows: { [prog]: occ(360, 1020) } } }; // a Thursday copy, 06:00 to 17:00
const map = { spaces: { 'tah gym': { space: 'TAH Gym', programs: [prog], confirmed: true } } };
const sun = '2026-12-13';
const sat = '2026-12-12';
const sunEvent = ev('Service - TAH Gym', '', sun, 9, 11);
const satEvent = ev('Game - TAH Gym', '', sat, 9, 11);
const sched = (name, type, extra, periods, priority) => Object.assign({ name, priority: priority || 'Normal', type, days: [], dates: [], from: '', to: '', recur: null, periods, raw: '' }, extra);
const weeklySun = (a, b, priority) => sched('Sun run', 'weekly', { days: ['Sun'] }, [{ mode: 'occ', from: a, to: b }], priority);
const groupsWith = (schedules) => ({ 'Test Alpha Hall|Weekend': { building: 'Test Alpha Hall', group: 'Weekend', schedules, members: ['Area 1 / Zone Gym'] } });
const base = { tz: TZ, map, snaps };

// 1. the weekend base: no group schedule = unoccupied = short
let c = BC.coverageOf(sunEvent, Object.assign({}, base, { groups: {}, locations: [] }));
eq([c.status, c.short, c.exact], ['short', 120, false], 'a Sunday event with no group schedule: unoccupied by rule, 120 min short');
eq(c.from, null, 'the weekend base has no copy date');

// 2. a group with a Sunday schedule (06:00 to 15:00) covers it
c = BC.coverageOf(sunEvent, Object.assign({}, base, { groups: groupsWith([weeklySun(360, 900)]), locations: [] }));
eq([c.status, c.short], ['covered', 0], 'a Sunday event in a group with a Sun 06:00-15:00 schedule: covered');
c = BC.coverageOf(satEvent, Object.assign({}, base, { groups: groupsWith([weeklySun(360, 900)]), locations: [] }));
eq(c.status, 'short', 'the same group schedule does not cover the Saturday');
c = BC.coverageOf(sunEvent, Object.assign({}, base, { groups: groupsWith([weeklySun(600, 900)]), locations: [] }));
eq([c.status, c.short], ['short', 60], 'a schedule that starts at 10:00 leaves the first 60 min short');

// 3. Holiday / Override unoccupied removes the time
const holiday = sched('Closed', 'date', { dates: [sun] }, [{ mode: 'unocc', from: 0, to: 1440 }], 'Holiday');
c = BC.coverageOf(sunEvent, Object.assign({}, base, { groups: groupsWith([weeklySun(360, 900), holiday]), locations: [] }));
eq(c.status, 'short', 'a Holiday unoccupied schedule on the Sunday removes the group time');
const over = sched('Over', 'date', { dates: [sun] }, [{ mode: 'unocc', from: 540, to: 600 }], 'Override');
c = BC.coverageOf(sunEvent, Object.assign({}, base, { groups: groupsWith([weeklySun(360, 900), over]), locations: [] }));
eq([c.status, c.short], ['short', 60], 'an Override unoccupied hour inside the group time leaves that hour short');
// a weekday copy: the Holiday still removes copy time (existing rule)
c = BC.coverageOf(ev('Practice - TAH Gym', '', '2026-12-10', 9, 11), Object.assign({}, base, { groups: groupsWith([sched('Closed', 'date', { dates: ['2026-12-10'] }, [{ mode: 'unocc', from: 0, to: 1440 }], 'Holiday')]), locations: [] }));
eq(c.status, 'short', 'a Holiday on a weekday still removes the BAS copy time');

// 4. Date / Date List schedules of the audit log
const us = (ymd, hms) => {
  const [y, m, d] = ymd.split('-');
  let [h, mi, s] = hms.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 === 0 ? 12 : h % 12;
  return +m + '/' + +d + '/' + y + ' ' + h + ':' + String(mi).padStart(2, '0') + ':' + String(s).padStart(2, '0') + ' ' + ap;
};
const listText = (name, dates, a, b, pr) => '"Occupancy" schedule "' + name + '" at priority "' + (pr || 'Normal') + '"\nType "Date List", dates: ' + dates.map((d) => '"' + d + '"').join(', ') + '\nAt "0:0" set "null"\nAt "' + a + '" set "Occupied"\nAt "' + b + '" set "null"';
const dateText = (name, d, a, b) => '"Occupancy" schedule "' + name + '" at priority "Normal"\nType "Date", "' + d + '"\nAt "0:0" set "null"\nAt "' + a + '" set "Occupied"\nAt "' + b + '" set "null"';
const SUNS = ['Sun 6 Dec 2026', 'Sun 13 Dec 2026', 'Sun 20 Dec 2026'];
const auditRows = [
  ['Date', 'Description', 'Details', 'Location', 'Operator'],
  // newest first
  [us('2026-12-16', '08:00:00'), 'Delete schedule', listText('Fellowship', SUNS, '7:0', '13:0'), L, 'Test Person'],
  [us('2026-12-01', '09:00:00'), 'Add schedule', listText('Fellowship', SUNS, '7:0', '13:0'), L, 'Test Person'],
  [us('2026-12-01', '09:05:00'), 'Add schedule', dateText('One-off', 'Sat 12 Dec 2026', '8:30', '12:0'), L, 'Test Person'],
];
const store = BAL.mergeStore(null, BAL.parseRows(auditRows).events, '2026-12-16');
const log = BAL.changeList(store, {});
eq(log.dateSchedules.length, 2, 'the log gives two date schedules (one list, one single date)');
const fell = log.dateSchedules.filter((e) => e.schedule.name === 'Fellowship')[0];
eq([fell.schedule.type, fell.schedule.dates, fell.schedule.periods, fell.schedule.priority], ['date', ['2026-12-06', '2026-12-13'], [{ mode: 'occ', from: 420, to: 780 }], 'Normal'], 'Date List parsed into the groups-import shape; the Sunday after the delete day is dropped');
const locs = SA.locationsOf(null, log);
const withAudit = Object.assign({}, base, { groups: {}, locations: locs });
c = BC.coverageOf(sunEvent, withAudit);
eq([c.status, c.short], ['covered', 0], 'Sunday 09:00-11:00 inside the Fellowship Date List (07:00-13:00): covered');
c = BC.coverageOf(ev('Service - TAH Gym', '', '2026-12-20', 9, 11), withAudit);
eq(c.status, 'short', 'the Sunday after the schedule was deleted is not covered');
c = BC.coverageOf(ev('Service - TAH Gym', '', sun, 12, 14), withAudit);
eq([c.status, c.short], ['short', 60], 'an event running past 13:00 is 60 min short');
c = BC.coverageOf(satEvent, withAudit);
eq([c.status, c.short], ['covered', 0], 'a Saturday event inside the one-off Date schedule (08:30-12:00): covered');
c = BC.coverageOf(ev('Game - TAH Gym', '', '2026-12-05', 9, 11), withAudit);
eq(c.status, 'short', 'a Saturday that no Date schedule names is short');
// the same call with the stored groups only (no audit schedules) cannot see the church schedule
c = BC.coverageOf(sunEvent, Object.assign({}, base, { groups: {}, locations: SA.locationsOf(null, null) }));
eq(c.status, 'short', 'without the audit schedules the Sunday is short');
// one reader: the same schedule object through BasDiff.effectiveBlocksOn
eq(BD.effectiveBlocksOn([fell.schedule], sun).occ, [[420, 780]], 'BasDiff.effectiveBlocksOn reads the audit Date List schedule (07:00-13:00)');
// parser
eq(BAL.parseDateSchedule(['"Occupancy" schedule "W" at priority "Normal"', 'Type "Weekly", days: Sat Sun', 'At "7:0" set "Occupied"'].join(String.fromCharCode(10))), null, 'a Weekly block is not a date schedule');
const hol = BAL.parseDateSchedule(dateText('H', 'Mon 25 Dec 2028', '9:0', '10:0').replace('"Occupied"', '"Unoccupied"').replace('at priority "Normal"', 'at priority "Holiday"'));
eq(hol && [hol.priority, hol.dates, hol.periods.length], ['Holiday', ['2028-12-25'], 1], 'a Holiday Date schedule keeps its priority and its Unoccupied period');
// an Update closes the old text and opens the new one
const upd = BAL.mergeStore(null, BAL.parseRows([
  ['Date', 'Description', 'Details', 'Location', 'Operator'],
  [us('2026-12-09', '10:00:00'), 'Update schedule', dateText('One-off', 'Sat 12 Dec 2026', '8:30', '12:0') + String.fromCharCode(10) + 'New values:' + String.fromCharCode(10) + dateText('One-off', 'Sat 12 Dec 2026', '14:0', '16:0'), L, 'Test Person'],
]).events, '2026-12-09');
const ue = BAL.dateScheduleEntries(upd);
eq(ue.map((e) => e.schedule.periods[0].from + ':' + e.schedule.dates.join(',')), ['840:2026-12-12'], 'an Update first seen without an Add: the old text ended on the update day (its date is later, so nothing), the new text stays');

// 5. the check counts
const ctxS = { tz: TZ, map: { spaces: Object.assign({}, map.spaces, { ozone: { space: 'OZone', programs: [], confirmed: false, offsite: true } }) }, snaps, groups: {}, locations: [] };
const rows = [
  sunEvent,
  ev('Camp - OZone', '', '2026-12-14', 9, 10),
  ev('Camp B - Ozone', '', '2026-12-15', 9, 10),
  ['Orphan event', z('2026-12-14', 9), z('2026-12-14', 10), 0, ''],
  ev('Meet - Unknown Hall', '', '2026-12-14', 9, 10),
];
const st = BC.checkStatus(rows, ctxS);
eq([st.total, st.noPlace, st.noCopyDay], [5, 1, 0], 'five events, one with no place, none counted as no copy');
eq(st.pendingPlaces.map((p) => p.count), [2], 'OZone and Ozone are one place (two events), marked off-site, not confirmed');
eq(st.unmappedPlaces.map((p) => p.name + ':' + p.count), ['Unknown Hall:1'], 'the not-matched place list holds only the unmatched place');
eq(st.reasons.filter((r) => /not matched to a BAS space/.test(r)), ['1 place is not matched to a BAS space (1 event). Match them in the Space map card.'], 'the not-matched line counts only events with a place');
eq(st.reasons.filter((r) => /off-site/.test(r)), ['1 place is marked off-site, not confirmed (2 events). Confirm it in the Space map card.'], 'the off-site line asks to confirm in the Space map card');
eq(st.reasons.some((r) => /^1 event has no place/.test(r)), true, 'the no-place line stays');
const cc = BC.describe(BC.coverageOf(rows[1], ctxS), ctxS);
eq(/marked off-site in the Space map, but not confirmed\. Confirm it in the Space map card/.test(cc.hover), true, 'the hover says marked off-site, not confirmed: ' + cc.hover);
// no copy at all: wording
const none = BC.checkStatus([ev('Meet - TAH Gym', '', '2026-12-10', 9, 10)], { tz: TZ, map, snaps: {} });
eq([none.noCopyDay, none.reasons[0]], [1, 'No saved copy of the BAS schedule. Import one in the BAS schedules card.'], 'no copy at all: plain wording, the event is counted once as no copy');

console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
