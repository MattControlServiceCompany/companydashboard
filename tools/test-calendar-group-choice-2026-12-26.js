// tools/test-calendar-group-choice-2026-12-26.js - which scheduling group a calendar to-do names (BasCoverage.groupFor).
// Run: node tools/test-calendar-group-choice-2026-12-26.js   SYNTHETIC data only (made-up buildings and names).
'use strict';
const assert = require('assert');
const BC = require('../computations/bas-coverage.js');
const SA = require('../computations/sched-actions.js');

const HALL = '/Test District/Test Alpha Hall';
const EAST = HALL + '/Area C|Gym East';
const WEST = HALL + '/Area C|Gym West';
const STAGE = HALL + '/Area B|Stage AHU';
const DINING = HALL + '/Area B|Dining AHU';
const weekly = { name: 'stagger', priority: 'Normal', type: 'weekly', days: [], dates: [], from: '', to: '', recur: null, periods: [{ mode: 'occ', from: 0, to: 1440 }], raw: '' };
const group = (building, name, members, groupMembers) => ({ building, group: name, schedules: [weekly], members, groupMembers: groupMembers || [] });
const M = (area, program) => 'Test Alpha Hall / ' + area + ' / ' + program;
const make = (list) => Object.fromEntries(list.map((g) => [g.building + '|' + g.group, g]));
const mixed = group('', 'One Day Occupied', [M('Area C', 'Gym East'), M('Area C', 'Gym West'), 'Test Beta Hall / Area 1 / Room 5']);
const gym = group('Test Alpha Hall', 'Gym', [M('Area C', 'Gym East'), M('Area C', 'Gym West'), M('Area C', 'Lockers')]);
const big = group('Test Alpha Hall', 'Gym and Dining', ['Test Alpha Hall / Area B', 'Test Alpha Hall / Area C']);
const small = group('Test Alpha Hall', 'Dining and Stage', [M('Area B', 'Dining AHU'), M('Area B', 'Stage AHU')]);
const start = group('Test Alpha Hall', 'Area B--slow start', [M('Area B', 'Dining AHU'), M('Area B', 'Stage AHU')]);
let n = 0;
const eq = (got, want, name) => { assert.strictEqual(got, want, name); n++; console.log('ok - ' + name); };

eq(BC.groupFor(make([mixed, gym]), EAST), 'Gym', 'a group of the building comes before a group that mixes buildings');
eq(BC.groupFor(make([mixed]), EAST), 'One Day Occupied', 'the mixed group is named when it is the only one');
eq(BC.groupFor(make([big, small]), STAGE, [STAGE, DINING]), 'Dining and Stage', 'a smaller group inside the first one is named');
eq(BC.groupFor(make([big, small, gym]), STAGE, [STAGE, DINING, EAST, WEST]), 'Gym and Dining', 'the smaller group is not named when it misses a room of the event');
eq(BC.groupFor(make([big, start]), STAGE, [STAGE]), 'Gym and Dining', 'a slow start group is not named');
eq(BC.groupFor(make([start]), STAGE, [STAGE]), 'Area B--slow start', 'the slow start group is named when it is the only one');
eq(BC.groupFor(make([group('Test Alpha Hall', 'Copy 1', gym.members), group('Test Alpha Hall', 'Copy 2', gym.members)]), EAST), 'Copy 1', 'two equal groups: the first one');
eq(BC.groupFor(make([gym, group('Test Alpha Hall', 'All Gyms', ['Gym'], ['Gym'])]), EAST), 'Gym', 'a group that holds the group is not the smaller one');
eq(BC.groupFor({}, EAST), '', 'no group');

// The to-do line of an event uses the same choice, and a slow start schedule is not offered.
const z = (h) => new Date('2026-12-06T' + String(h).padStart(2, '0') + ':00:00-06:00').toISOString();
const events = { e: ['Concert - TAH Dining/Stage', z(7), z(12), 0, ''] };
const off = [[0, 0, 'unocc']];
const input = {
  events, tz: 'America/Chicago', today: '2026-12-04', locations: [], scheduleEdits: [], groups: make([big, small, start]),
  map: { spaces: { 'tah dining/stage': { space: 'TAH Dining/Stage', programs: [STAGE, DINING], confirmed: true } } },
  snaps: { '2026-11-01': { rows: { [STAGE]: off, [DINING]: off } } },
  from: '2026-12-04', to: '2026-12-06', rows: [events.e], now: '2026-12-04T18:00:00Z', stored: { actions: {} }, matrixRooms: [],
};
const todo = SA.todoView(input).todo;
eq(todo.length, 1, 'one line for the event');
eq(todo[0].doThis.indexOf('Do this: in WebCTRL, group Dining and Stage, add ') === 0, true, 'the line names the smaller group: ' + todo[0].doThis);
eq(/slow start/.test(todo[0].doThis), false, 'the line does not offer the slow start schedule');
console.log('PASS ' + n + ' checks');
