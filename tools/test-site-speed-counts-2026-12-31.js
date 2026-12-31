// tools/test-site-speed-counts-2026-12-31.js - the main clicks do not work out the same result twice (backlog 589f59a3, Matt 2026-12-30: "the site is not fast and snappy enough").
// The limits are COUNTS of the heavy function calls, not times, so a slow PC gives no false failure.
//   1. The calendar card: one render works out the list of actions ONCE (BasCoverage.coverageOf runs once for each event), not once for each part of the card.
//   2. The input of the card is built once for each state of the stored data (DB.dataVersion) and day; a changed value gives a new build (nothing stale).
//   3. The numbers are the same with and without the keep.
// Run: node tools/test-site-speed-counts-2026-12-31.js     SYNTHETIC data only (made-up school, rooms, events).
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const BC = require('../computations/bas-coverage.js');
const SA = require('../computations/sched-actions.js');
const CD = require('../app/calendar-diff.js');
const BD = require('../app/bas-diff.js');
const TZ = 'America/Chicago';
const AREA = "/Test District/Test School/AREA 'F' SUMMARY";
const ROOMS = ['F101A', 'F101B', 'F101C'].map((n) => AREA + '|Room ' + n);
const occ = (a, b) => [[0, a, 'unocc'], [a, b, 'occ'], [b, 0, 'unocc']];
const rowsOf = () => Object.fromEntries(ROOMS.map((k) => [k, occ(360, 960)]));
const snaps = {};
['2026-11-12', '2026-11-13'].forEach((d) => (snaps[d] = { importedAt: '2026-11-13T20:00:00Z', rows: rowsOf() }));
const map = { spaces: { 'ts commons': { space: 'TS Commons', programs: ROOMS, confirmed: true } } };
const groups = { 'Test School|Area F': { building: 'Test School', group: 'Area F', schedules: [], members: ["Test School / AREA 'F' SUMMARY"], groupMembers: [] } };
const at = (ymd, h) => new Date(ymd + 'T' + String(h).padStart(2, '0') + ':00:00-06:00').toISOString();
const makeEvents = (n) => {
  const e = {};
  for (let i = 0; i < n; i++) {
    const day = String(16 + (i % 10)).padStart(2, '0');
    e['e' + i] = ['Event ' + i + '- TS Commons', at('2026-11-' + day, 18 + (i % 3)), at('2026-11-' + day, 21), 0, ''];
  }
  return e;
};
const EVENTS = 40;
const events = makeEvents(EVENTS);
const baseInput = (ev) => ({ events: ev, map, snaps, groups, locations: [], tz: TZ, today: '2026-11-16', now: '2026-11-16T19:41:00Z', stored: { actions: {} }, scheduleEdits: [], dataDays: {} });
const per = CD.periodRange('week', '2026-11-16', '2026-11-16');
const rowsFor = (ev) => CD.listView({ events: ev, last: null, tz: TZ, from: per.from, to: per.to, q: '', changesOnly: false }).items.map((x) => x.row);

let calls = 0;
const realCoverage = BC.coverageOf;
BC.coverageOf = function () {
  calls++;
  return realCoverage.apply(this, arguments);
};
let blockCalls = 0; // the schedule reader: the slowest step of the calendar card
const realBlocks = BD.effectiveBlocksOn;
BD.effectiveBlocksOn = function () {
  blockCalls++;
  return realBlocks.apply(this, arguments);
};
// What one render of the card asks for: the to-do view, the reconcile, the period lines, and the notice of the sidebar (dueSoon).
const oneRender = (inp) => {
  const o = Object.assign({}, inp, { from: per.from, to: per.to, rows: rowsFor(inp.events) });
  const tv = SA.todoView(o);
  const rec = SA.reconcile(inp);
  const due = SA.dueSoon(inp);
  return { tv, rec, due };
};
let pass = 0;
const t = (name, fn) => {
  fn();
  pass++;
  console.log('PASS ' + name);
};

let plain;
let plainCalls = 0;
let plainBlocks = 0;
t('without a memo each part of the render works the list out again (the old cost, counted)', () => {
  calls = 0;
  blockCalls = 0;
  plain = oneRender(baseInput(events));
  plainCalls = calls;
  plainBlocks = blockCalls;
  assert.ok(calls >= EVENTS * 6, 'plain render: ' + calls + ' coverage calls');
});

let withMemo;
t('with one memo the list is worked out once: the coverage runs at most 4 times for each event and at most half of the plain count', () => {
  calls = 0;
  blockCalls = 0;
  const inp = Object.assign(baseInput(events), { memo: {} });
  withMemo = oneRender(inp);
  const first = calls;
  assert.ok(first <= EVENTS * 4 && first <= plainCalls / 2, 'memo render: ' + first + ' coverage calls for ' + EVENTS + ' events (plain ' + plainCalls + ')');
  assert.ok(blockCalls <= plainBlocks / 2, 'schedule reader calls: ' + blockCalls + ' (plain ' + plainBlocks + ')');
  // a second render of the same input (a tab opened again) adds only the parts that are not the list
  calls = 0;
  oneRender(inp);
  assert.ok(calls < first, 'second render with the same input: ' + calls + ' < ' + first);
  calls = 0;
  SA.reconcile(inp);
  SA.reconcile(inp);
  assert.strictEqual(calls, 0, 'reconcile on a kept input needs no coverage call');
});

t('the numbers are the same with and without the memo', () => {
  assert.strictEqual(JSON.stringify(plain.tv), JSON.stringify(withMemo.tv));
  assert.strictEqual(JSON.stringify(plain.rec), JSON.stringify(withMemo.rec));
  assert.strictEqual(JSON.stringify(plain.due), JSON.stringify(withMemo.due));
});

t('a new input (a changed event) with a new memo gives the new list; the memo of the old input is never used for it', () => {
  const memo = {};
  const inp1 = Object.assign(baseInput(events), { memo });
  const a1 = SA.computeActions(inp1).length;
  assert.ok(a1 > 0);
  const fewer = makeEvents(5);
  const inp2 = Object.assign(baseInput(fewer), { memo: {} });
  const a2 = SA.computeActions(inp2).length;
  assert.notStrictEqual(a1, a2);
  // the same memo with other events (the near list of dueSoon) is not answered with the list of the first events
  const inp3 = Object.assign(baseInput(fewer), { memo });
  assert.strictEqual(SA.computeActions(inp3).length, a2, 'the memo follows the events object');
});

// ---- app/sched-actions.js input(): built once for each DB.dataVersion and day ----
t('the page builds the input once for each state of the stored data; a changed value builds it again', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'sched-actions.js'), 'utf8');
  let version = 1;
  let gets = 0;
  const win = {
    pcalPeriod: () => per,
    pcalUi: {},
    addEventListener() {},
  };
  const sandbox = {
    window: win,
    DB: { get: (k, fb) => { if (k === 'en_cal_snap_9') gets++; return { en_cal_snap_9: { fetchedAt: '2026-11-16T08:00:00Z', events }, en_bas_snap_9: snaps, en_space_map_9: map, en_bas_groups_9: { groups, locations: [] } }[k] || fb; }, dataVersion: () => version },
    SchedActions: SA,
    CalendarDiff: CD,
    document: { addEventListener() {}, getElementById: () => null },
    console,
    Date,
    _escHtml: (s) => s,
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  assert.strictEqual(typeof win.sactDoneMarks, 'function', 'the file exposes sactDoneMarks');
  gets = 0;
  win.sactDoneMarks(9);
  win.sactDoneMarks(9);
  win.sactDoneMarks(9);
  assert.strictEqual(gets, 1, 'three reads, one build (' + gets + ')');
  version = 2; // any stored value changed
  win.sactDoneMarks(9);
  assert.strictEqual(gets, 2, 'a changed value builds the input again');
});

// ---- app/core.js _projSubShow: a click paints the tab first; code that needs the rows (drawNow) and a second click get exactly one draw ----
t('a heavy section starts after the paint; drawNow draws at once and cancels a waiting draw; another section cancels it too', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'core.js'), 'utf8').replace(/\r\n/g, '\n');
  const from = src.indexOf('const PROJ_SUB_PAINT_FIRST');
  const body = src.slice(from, src.indexOf('\n}\n', from) + 3);
  const waiting = [];
  const drawn = [];
  const el = () => ({ style: {}, classList: { toggle() {} }, setAttribute() {}, insertBefore() {}, remove() {}, querySelectorAll: () => [] });
  const sandbox = {
    window: { _activeProjId: 9, _activeProjTab: 'matrix' },
    document: { getElementById: el, createElement: el, querySelectorAll: () => [] },
    PROJ_SUBTABS: { matrix: [{ id: 'matrix' }, { id: 'light' }] },
    PROJ_SUB_INIT: { matrix: () => drawn.push('matrix'), light: () => drawn.push('light') },
    projSubPaneId: () => 'x',
    requestAnimationFrame: (f) => waiting.push(f),
    setTimeout: (f) => f(),
  };
  vm.createContext(sandbox);
  vm.runInContext(body, sandbox);
  const run = () => waiting.splice(0).forEach((f) => f());
  sandbox._projSubShow('matrix', 'matrix', { id: 9 });
  assert.deepStrictEqual(drawn, [], 'nothing is drawn before the paint');
  run();
  assert.deepStrictEqual(drawn, ['matrix']);
  drawn.length = 0;
  sandbox._projSubShow('matrix', 'matrix', { id: 9 });
  sandbox._projSubShow('matrix', 'matrix', { id: 9 }, true);
  assert.deepStrictEqual(drawn, ['matrix'], 'drawNow draws at once');
  run();
  assert.deepStrictEqual(drawn, ['matrix'], 'the waiting draw does not draw over it');
  drawn.length = 0;
  sandbox._projSubShow('matrix', 'matrix', { id: 9 });
  sandbox._projSubShow('matrix', 'light', { id: 9 });
  run();
  assert.deepStrictEqual(drawn, ['light']);
});

BC.coverageOf = realCoverage;
BD.effectiveBlocksOn = realBlocks;
console.log(pass + ' passed');
