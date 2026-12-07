// tools/test-calendar-todo.js - the To do card and the event badge read ONE coverage decision (BasCoverage.coverageOf).
// Run: node tools/test-calendar-todo.js     SYNTHETIC data only (made-up school, rooms, events).
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const BC = require('../computations/bas-coverage.js');
const SA = require('../computations/sched-actions.js');
const CD = require('../app/calendar-diff.js');
const TZ = 'America/Chicago';
const AREA = '/Test District/Test School/AREA \'F\' SUMMARY';
const ROOMS = ['F101A', 'F101B', 'F101C', 'F102A', 'F102B', 'F102C'].map((n) => AREA + '|Room ' + n);
const occ = (a, b) => [[0, a, 'unocc'], [a, b, 'occ'], [b, 0, 'unocc']];
const rowsOf = () => {
  const r = {};
  ROOMS.forEach((k) => (r[k] = occ(360, 960))); // 6:00 AM - 4:00 PM
  return r;
};
const snaps = {};
['2026-11-12', '2026-11-13'].forEach((d) => (snaps[d] = { importedAt: '2026-11-13T20:00:00Z', rows: rowsOf() }));
const map = { spaces: { 'ts commons': { space: 'TS Commons', programs: ROOMS, confirmed: true } } };
const sched = (name, days, a, b) => ({ name, type: 'weekly', days, dates: [], from: '', to: '', recur: null, periods: [{ mode: 'occ', from: a, to: b }], priority: 'Normal', raw: days.join(',') });
const ALL = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const groups = {
  'Test School|Area F': { building: 'Test School', group: 'Area F', schedules: [], members: ["Test School / AREA 'F' SUMMARY"], groupMembers: [] },
  'Test School|Gyms': { building: 'Test School', group: 'Gyms', schedules: [sched('Awards Night- TS Commons', ALL, 1110, 1200)], members: ['Gym / Elsewhere'], groupMembers: [] },
};
const at = (ymd, h, m) => new Date(ymd + 'T' + String(h).padStart(2, '0') + ':' + String(m || 0).padStart(2, '0') + ':00-06:00').toISOString();
const events = {
  awards: ['Awards Night- TS Commons', at('2026-11-16', 18, 30), at('2026-11-16', 20), 0, ''], // named like a Gyms schedule; the Gyms group does not run the rooms
  day: ['Open House- TS Commons', at('2026-11-17', 9), at('2026-11-17', 11), 0, ''], // inside 6 AM - 4 PM: covered
  banquet: ['Banquet- TS Commons', at('2026-11-23', 18), at('2026-11-23', 19, 30), 0, ''],
  far: ['Spring Show- TS Commons', at('2027-03-02', 18), at('2027-03-02', 20), 0, ''],
  w1: ['Club- TS Commons', at('2026-11-19', 18), at('2026-11-19', 20), 0, ''],
  w2: ['Club- TS Commons', at('2026-11-26', 18), at('2026-11-26', 20), 0, ''],
  w3: ['Club- TS Commons', at('2026-12-03', 18), at('2026-12-03', 20), 0, ''],
  w4: ['Club- TS Commons', at('2026-12-10', 18), at('2026-12-10', 20), 0, ''],
};
const inp = { events, map, snaps, groups, locations: [], tz: TZ, today: '2026-11-16', now: '2026-11-16T19:41:00Z', stored: { actions: {} }, scheduleEdits: [] };
const ctx = { tz: TZ, map, snaps, groups, locations: [] };
const periodOf = (view, anchor, from) => {
  const per = CD.periodRange(view, anchor, from || '');
  const rows = CD.listView({ events, last: null, tz: TZ, from: per.from, to: per.to, q: '', changesOnly: false }).items.map((x) => x.row);
  return { per, rows, v: SA.todoView(Object.assign({}, inp, { from: per.from, to: per.to, rows })) };
};
let pass = 0;
const t = (name, fn) => {
  fn();
  pass++;
  console.log('PASS ' + name);
};
const all = (v) => JSON.stringify(v);
const BANNED = /BAS cop(y|ies)|Least covered|Probably covered|check the group|another group/i;

t('week of Nov 16: the awards row with day, time, group and reason; later events are one count', () => {
  const { v } = periodOf('week', '2026-11-16', '2026-11-16');
  assert.strictEqual(v.todo.length, 2, 'the awards event and the weekly Club');
  const r = v.todo.filter((x) => /Awards/.test(x.items[0].name))[0];
  assert.deepStrictEqual(r.items, [{ name: 'Awards Night- TS Commons', when: 'Monday, November 16⋅6:30 – 8:00pm', place: 'TS Commons' }], 'the name is the feed text, the time is Google Calendar form');
  assert.strictEqual(r.more, '');
  assert.strictEqual(r.doThis, 'Do this: in WebCTRL, group Area F, add a one-day schedule Mon Nov 16, 6:30–8:00 PM.');
  assert(/TS Commons is run by rooms F101A–F102C \(6 rooms, group Area F\)\. The schedule ends 4:00 PM; the event ends 8:00 PM \(90 min uncovered\)\./.test(r.why), r.why);
  assert(/A schedule with this event's name is in group Gyms, which does not run these rooms\./.test(r.why), r.why);
  assert.deepStrictEqual(v.later, { count: 2, from: '2026-11-23' }, 'the banquet and the spring show; the other Club dates are in the weekly row');
  assert(!v.todo.some((x) => /Banquet|Spring Show/.test(x.items[0].name)), 'no later event in the rows');
});

t('week of Nov 23: the banquet and the weekly Club, not the Nov 16 item', () => {
  const { v } = periodOf('week', '2026-11-23');
  assert(v.todo.some((x) => /Banquet/.test(x.items[0].name)));
  assert(!v.todo.some((x) => /Awards Night/.test(x.items[0].name)));
});

t('a weekly repeat is one row with its date count', () => {
  const { v } = periodOf('week', '2026-11-16', '2026-11-16');
  const club = v.todo.filter((x) => /Club/.test(x.items[0].name));
  assert.strictEqual(club.length, 1);
  assert.strictEqual(club[0].count, 4);
  assert.deepStrictEqual(club[0].items.map((x) => x.name + ' | ' + x.when), ['Club- TS Commons | Thursday, November 19⋅6:00 – 8:00pm', 'Club- TS Commons | Thursday, November 26⋅6:00 – 8:00pm', 'Club- TS Commons | Thursday, December 3⋅6:00 – 8:00pm']);
  assert.strictEqual(club[0].more, 'and 1 more event');
  assert(/a weekly schedule on Thu, 6:00–8:00 PM \(4 dates, Nov 19 – Dec 10\)/.test(club[0].doThis), club[0].doThis);
});

t('day view: only that day; month view: only that month; headline numbers equal the rows', () => {
  const d = periodOf('day', '2026-11-16', '2026-11-16').v;
  assert.strictEqual(d.todo.length, 1);
  const m = periodOf('month', '2026-12-01').v;
  assert.strictEqual(m.todo.length, 1, 'December: the weekly Club row');
  assert.strictEqual(m.todo[0].count, 4);
  assert.strictEqual(m.later.count, 1, 'the 2027 show');
});

t('badge and list agree for every event of the week', () => {
  const { per, rows, v } = periodOf('week', '2026-11-16', '2026-11-16');
  const inRows = {};
  v.todo.concat(v.done).forEach((r) => r.eventIds.forEach((id) => (inRows[id] = 1)));
  Object.keys(events).forEach((id) => {
    const row = events[id];
    const day = CD.calendarDay(row[1], TZ);
    if (day < per.from || day > per.to) return;
    const c = BC.describe(BC.coverageOf(row, ctx), ctx);
    const badgeSaysNot = /^Not covered/.test(c.label) && !c.covered;
    assert.strictEqual(!!inRows[id], badgeSaysNot, id + ': badge "' + c.label + '" and the to-do list disagree');
    assert.strictEqual(c.state === 'todo', badgeSaysNot);
    if (c.state === 'covered') assert(v.covered.some((x) => x.title === row[0]), 'a covered event is in the covered list');
  });
  assert.strictEqual(rows.length, 3);
});

t('badge color: amber only for a to-do (the To do card rows)', () => {
  const pc = fs.readFileSync(path.join(__dirname, '..', 'app', 'project-calendar.js'), 'utf8');
  assert(/c\.state === 'todo' \? ' pcal-changed'/.test(pc) && !/suggest' \? ' pcal-changed'/.test(pc));
});

t('hover: plain words, the whole space, never one room of several', () => {
  const todo = BC.describe(BC.coverageOf(events.awards, ctx), ctx);
  assert.strictEqual(
    todo.hover,
    'Not covered. TS Commons is run by rooms F101A–F102C (6 rooms, group Area F). The schedule ends 4:00 PM; the event ends 8:00 PM (90 min uncovered). Change: in WebCTRL, group Area F, add Mon Nov 16, 6:30–8:00 PM.',
  );
  ROOMS.forEach((k) => assert(!new RegExp('room ' + k.split('Room ')[1] + '\\b').test(todo.hover), 'no single room named: ' + k));
  const cov = BC.describe(BC.coverageOf(events.day, ctx), ctx);
  assert.strictEqual(cov.hover, 'Covered by the BAS schedule, 6:00 AM–4:00 PM.');
  const g2 = JSON.parse(JSON.stringify(groups));
  g2['Test School|Area F'].schedules = [sched('Banquet', ALL, 1080, 1200)];
  const cg = BC.describe(BC.coverageOf(events.banquet, Object.assign({}, ctx, { groups: g2 })), Object.assign({}, ctx, { groups: g2 }));
  assert.strictEqual(cg.hover, 'Covered by Banquet in group Area F, 6:00–8:00 PM.');
});

t('a schedule added in WebCTRL after the BAS import (audit log) covers it: badge and list agree', () => {
  const edit = { ymd: '2026-11-14', iso: '2026-11-14T10:00:00', operator: 'Test Operator', type: 'Schedule added', building: 'Test School', area: "AREA 'F' SUMMARY", block: { days: ['Mon'], iv: [[1080, 1200]] } };
  const c = BC.describe(BC.coverageOf(events.awards, Object.assign({}, ctx, { scheduleEdits: [edit] })), Object.assign({}, ctx, { scheduleEdits: [edit] }));
  assert.strictEqual(c.covered, true);
  assert.strictEqual(c.state, 'edited');
  const v = SA.todoView(Object.assign({}, inp, { events: { awards: events.awards, day: events.day }, scheduleEdits: [edit], from: '2026-11-16', to: '2026-11-22', rows: [events.awards, events.day] }));
  assert.strictEqual(v.todo.length, 0);
  assert(v.covered.some((x) => /Awards Night/.test(x.title) && /added in WebCTRL on Sat Nov 14, 2026 by Test Operator/.test(x.reason)), all(v.covered));
});

t('no banned words in any text of the card, the hovers or the reasons', () => {
  [['week', '2026-11-16', '2026-11-16'], ['week', '2026-11-23'], ['month', '2026-12-01'], ['day', '2026-11-17']].forEach((a) => {
    const { rows, v } = periodOf(a[0], a[1], a[2]);
    assert(!BANNED.test(all(v)), 'banned word in the view: ' + (all(v).match(BANNED) || [])[0]);
    rows.forEach((r) => assert(!BANNED.test(BC.describe(BC.coverageOf(r, ctx), ctx).hover)));
  });
  assert(!BANNED.test(SA.copyNote({ snapFetchedAt: '2026-11-14T10:00:00Z', snaps, tz: TZ, today: '2026-11-16', auditLastDay: '2026-11-15', scheduleEdits: [] })));
});

t('the page files hold one decision: no allNamed, no second coverage path, one Done list', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const ui = read('app/sched-actions.js');
  assert(!/allNamed|notCoveredLists|renderNotCovered|sact-nc/.test(ui + read('computations/sched-actions.js')));
  assert((ui.match(/class="btn btn-em btn-sm" onclick="sactSet/g) || []).length === 1, 'one Done button builder (the to-do rows)');
  assert(!/webctrlMatch/.test(ui + read('app/project-calendar.js')));
  const pc = read('app/project-calendar.js');
  assert(/feed last checked/.test(pc) && /The last automatic read ran/.test(pc), 'the sync line and the not-saved text');
});

// --- the Done mark (backlog 4143a16f): a Done event shows "Done, not yet verified in the BAS" in every view, not "Not covered" ---
const doneInp = () => {
  const first = SA.reconcile(Object.assign({}, inp, { latestImport: '' }));
  const awardsId = Object.keys(first.stored.actions).filter((k) => first.stored.actions[k].eventIds.indexOf('awards') !== -1)[0];
  const set = SA.setStatus(first.stored, awardsId, 'done', 'Test Person', '2026-11-16T20:00:00Z');
  return { awardsId, stored: set.stored, inp2: Object.assign({}, inp, { stored: set.stored, now: '2026-11-16T20:05:00Z', latestImport: '2026-11-13T20:00:00Z' }) };
};

t('Done mark: the event shows Done not yet verified; other events and covered events keep their status', () => {
  const d = doneInp();
  const marks = SA.doneMarks(d.inp2);
  assert.deepStrictEqual(Object.keys(marks), ['awards'], 'only the events of the Done action');
  assert.strictEqual(marks.awards.doneBy, 'Test Person');
  const dctx = Object.assign({}, ctx, { doneMarks: marks });
  const a = SA.eventStatus(events.awards, 'awards', dctx);
  assert.strictEqual(a.state, 'done');
  assert.strictEqual(a.label, 'Done, not yet verified in the BAS');
  assert.strictEqual(a.covered, false);
  assert(/^Marked done by Test Person on .*Not covered\. TS Commons is run by/.test(a.hover.replace(/\s+/g, ' ')), a.hover);
  assert.strictEqual(SA.eventStatus(events.banquet, 'banquet', dctx).state, 'todo', 'another to-do is still Not covered');
  const cov = SA.eventStatus(events.day, 'day', dctx);
  assert.strictEqual(cov.state, 'covered');
  assert.strictEqual(SA.eventStatus(events.awards, 'awards', ctx).state, 'todo', 'no marks: the BasCoverage answer, unchanged');
  assert.strictEqual(SA.eventStatus(events.awards, 'awards', Object.assign({}, ctx, { doneMarks: { awards: marks.awards } })).label, SA.DONE_LABEL);
});

t('Done mark: the To do card moves the line from to-do to done; the count leaves the open list', () => {
  const d = doneInp();
  const per = CD.periodRange('week', '2026-11-16', '2026-11-16');
  const rows = CD.listView({ events, last: null, tz: TZ, from: per.from, to: per.to, q: '', changesOnly: false }).items.map((x) => x.row);
  const v = SA.todoView(Object.assign({}, d.inp2, { from: per.from, to: per.to, rows }));
  assert.strictEqual(v.todo.length, 1, 'only the weekly Club is left to do');
  assert.strictEqual(v.done.length, 1);
  assert.strictEqual(v.done[0].doneBy, 'Test Person');
  assert(/Awards/.test(v.done[0].items[0].name));
  assert.strictEqual(v.status.covered, 1, 'the Done event is not counted as covered');
});

t('Done mark: undo (Open again) returns the Not covered status', () => {
  const d = doneInp();
  const open = SA.setStatus(d.stored, d.awardsId, 'open', 'Test Person', '2026-11-16T20:10:00Z').stored;
  const marks = SA.doneMarks(Object.assign({}, d.inp2, { stored: open }));
  assert.deepStrictEqual(marks, {});
  assert.strictEqual(SA.eventStatus(events.awards, 'awards', Object.assign({}, ctx, { doneMarks: marks })).state, 'todo');
});

t('Done mark: a newer import that still shows it not covered opens it again with a plain note, no Done mark', () => {
  const d = doneInp();
  const later = Object.assign({}, d.inp2, { latestImport: '2026-11-17T08:00:00Z', now: '2026-11-17T08:05:00Z' });
  assert.deepStrictEqual(SA.doneMarks(later), {}, 'a Done action found still short after a newer import has no mark');
  const r = SA.reconcile(later);
  assert.strictEqual(r.stored.actions[d.awardsId].status, 'open');
  assert(/Marked done by Test Person on .*still not covered after the update of/.test(r.stored.actions[d.awardsId].note), r.stored.actions[d.awardsId].note);
  assert.strictEqual(SA.eventStatus(events.awards, 'awards', Object.assign({}, ctx, { doneMarks: SA.doneMarks(later) })).state, 'todo');
});

t('Done mark: when the BAS copy covers the event it shows covered and the Done action closes', () => {
  const d = doneInp();
  const g2 = JSON.parse(JSON.stringify(groups));
  g2['Test School|Area F'].schedules = [sched('Awards Night', ALL, 360, 1260)];
  const covInp = Object.assign({}, d.inp2, { groups: g2, latestImport: '2026-11-16T20:02:00Z' });
  assert.deepStrictEqual(SA.doneMarks(covInp), {}, 'nothing is Done and short any more');
  assert.strictEqual(SA.reconcile(covInp).stored.actions[d.awardsId].status, 'closed');
  const c = SA.eventStatus(events.awards, 'awards', Object.assign({}, ctx, { groups: g2, doneMarks: { awards: { doneBy: 'x', doneAt: '' } } }));
  assert.strictEqual(c.state, 'covered', 'a stale mark never hides a covered event');
});

t('Done mark: the page files read the one status (eventStatus / doneMarks), no second copy', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const pc = read('app/project-calendar.js');
  const ui = read('app/sched-actions.js');
  assert(/SchedActions\.eventStatus\(row, id, ctx\)/.test(pc) && /doneMarks: typeof window\.sactDoneMarks/.test(pc));
  assert(/SchedActions\.doneMarks\(input\(pid\)\)/.test(ui));
  assert(!/state = 'done'|state === 'done' &&.*status/.test(ui + pc.replace(/c\.state === 'done' \? ' pcal-done'/, '')), 'the pages never set the done state');
});

console.log(pass + ' passed');
