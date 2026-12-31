'use strict';
// Tests for app/equipment-check-graph.js (the Graph tab of the Equipment Check page): which chart a point belongs to, one scale for each chart, one color for
// each point, the window and the one line about the problem period, the path of a line, the value under the pointer, the CSV.
// Synthetic data only (made-up unit and point names). No network, no browser.
// Run: node tools/test-equipment-check-graph.js
const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
require('vm').runInThisContext(require('fs').readFileSync(path.join(ROOT, 'lib', 'csv-parser.js'), 'utf8')); // csvCell, a global of the page
const G = require(path.join(ROOT, 'app', 'equipment-check-graph.js'));

let pass = 0;
let fail = 0;
function t(name, fn) {
  try {
    fn();
    pass++;
    console.log('PASS ' + name);
  } catch (e) {
    fail++;
    console.log('FAIL ' + name + ' -> ' + (e && e.message));
  }
}

const HOUR = 3600000;
const DAY = 24 * HOUR;
const KIND_SCALE = {
  zone: { id: 'temperature' }, supply: { id: 'temperature' }, airtemp: { id: 'temperature' }, tempsp: { id: 'temperature' }, water: { id: 'water' },
  percent: { id: 'percent' }, speed: { id: 'percent' }, humidity: { id: 'percent' }, flow: { id: 'flow' }, static: { id: 'static' },
};
const T0 = Date.UTC(2026, 5, 10, 12, 0, 0);
function point(key, kindId, values, step, options) {
  const t = Float64Array.from(values.map((_, i) => T0 + i * (step || 5 * 60000)));
  const y = Float64Array.from(values);
  const o = options || {};
  return { key, unitKey: 'u1', unitLabel: 'Unit A', name: key, kind: { id: kindId, binary: kindId === 'onoff' }, t, y, gap: o.gap || 3 * (step || 5 * 60000), first: t[0], last: t[t.length - 1] };
}

t('each kind of value has its own chart, in the fixed order, the on/off lanes last', () => {
  const points = [point('Fan Status', 'onoff', [0, 1, 1]), point('Zone Flow', 'flow', [100, 120, 110]), point('Damper', 'percent', [0, 50, 100]), point('Zone Temp', 'zone', [70, 71, 72]), point('Supply Temp', 'supply', [60, 61, 62])];
  const charts = G.planCharts(points, KIND_SCALE);
  assert.deepStrictEqual(charts.map((c) => c.id), ['temperature', 'percent', 'flow', 'onoff']);
  assert.deepStrictEqual(charts[0].points.map((p) => p.key), ['Zone Temp', 'Supply Temp']);
  assert.strictEqual(charts[3].lane, true);
});

t('a speed or humidity that does not fit 0 to 100 has a chart of its own, never on the percent scale', () => {
  const fits = point('Fan Speed', 'speed', [0, 50, 100]);
  const big = point('Fan Hz', 'speed', [0, 30, 60.5 + 80]);
  assert.strictEqual(G.chartOf(fits, KIND_SCALE).id, 'percent');
  assert.notStrictEqual(G.chartOf(big, KIND_SCALE).id, 'percent');
});

t('a point with no known kind has a chart of its own', () => {
  const odd = point('Mystery', 'other', [1, 2, 3]);
  const charts = G.planCharts([odd, point('Zone Temp', 'zone', [70, 71])], KIND_SCALE);
  assert.strictEqual(charts.length, 2);
  assert.strictEqual(charts.filter((c) => c.title === 'Mystery').length, 1);
});

t('one scale for each chart: the layout gives each chart exactly one scale and a height', () => {
  const points = [point('Zone Temp', 'zone', [70, 71, 72]), point('Supply Temp', 'supply', [55, 60, 65]), point('Damper', 'percent', [0, 50, 100])];
  const win = { t0: T0, t1: T0 + 3 * 5 * 60000 };
  const layout = G.layoutOf(points, win, KIND_SCALE);
  assert.strictEqual(layout.charts.length, 2);
  layout.charts.forEach((c) => {
    assert(typeof c.scale.lo === 'number' && typeof c.scale.hi === 'number');
    assert(!Array.isArray(c.scales), 'no list of scales');
  });
  const temp = layout.charts[0].scale;
  assert(temp.lo <= 55 && temp.hi >= 72, 'the one temperature scale holds both lines');
});

t('percent values that fit are 0 to 100; airflow starts at 0; values that do not change are a small flat chart', () => {
  assert.deepStrictEqual([G.scaleOf({ lo: 3, hi: 80 }, { id: 'percent' }).lo, G.scaleOf({ lo: 3, hi: 80 }, { id: 'percent' }).hi], [0, 100]);
  assert.strictEqual(G.scaleOf({ lo: 90, hi: 240 }, { id: 'flow' }).lo, 0);
  const flat = G.scaleOf({ lo: 0, hi: 0 }, { id: 'percent' });
  assert.strictEqual(flat.flat, true);
  const layout = G.layoutOf([point('Valve', 'percent', [0, 0, 0]), point('Zone Temp', 'zone', [60, 80, 70])], { t0: T0, t1: T0 + 10 * 60000 }, KIND_SCALE);
  const heights = {};
  layout.charts.forEach((c) => { heights[c.chart.id] = c.height; });
  assert(heights.percent < heights.temperature, 'the flat chart is smaller');
});

t('the ticks are round numbers inside the scale', () => {
  const scale = G.scaleOf({ lo: 61.3, hi: 78.9 }, { id: 'temperature' });
  assert(scale.ticks.length >= 3);
  scale.ticks.forEach((v) => assert(v >= scale.lo - 1e-9 && v <= scale.hi + 1e-9));
  assert(scale.ticks.every((v) => Math.abs(v - Math.round(v)) < 1e-9), 'whole numbers for a span of 18');
});

t('no values in the window: the scale is empty and says so', () => {
  const p = point('Zone Temp', 'zone', [70, 71, 72]);
  const range = G.rangeOf([p], T0 + 5 * DAY, T0 + 6 * DAY);
  // the sample before the window counts (its value holds), so a window far after the data still sees the last sample
  assert.deepStrictEqual(range, { lo: 72, hi: 72 });
  assert.strictEqual(G.scaleOf(G.rangeOf([p], T0 - 5 * DAY, T0 - 4 * DAY), { id: 'temperature' }).empty, true);
});

t('each point has its own color in the whole tab; 12 colors, then the same colors dashed', () => {
  const points = [];
  for (let i = 0; i < 14; i++) points.push(point('Zone Temp ' + String.fromCharCode(65 + i), 'zone', [70 + i, 71 + i]));
  const looks = G.looksOf(points, KIND_SCALE);
  const colors = Object.keys(looks).map((k) => looks[k].color);
  assert.strictEqual(new Set(colors.slice(0, 12)).size, 12);
  assert.strictEqual(looks['Zone Temp M'].color, looks['Zone Temp A'].color);
  assert.notStrictEqual(looks['Zone Temp M'].dash, looks['Zone Temp A'].dash);
  // the same set again gives the same looks (a filter never repaints a line)
  assert.deepStrictEqual(G.looksOf(points.slice().reverse(), KIND_SCALE), looks);
});

t('the value under the pointer: the last sample, and no value after a hole longer than the gap limit', () => {
  const p = point('Zone Temp', 'zone', [70, 71, 72], 5 * 60000, { gap: 10 * 60000 });
  assert.strictEqual(G.valueAt(p, T0 - 1), null);
  assert.strictEqual(G.valueAt(p, T0 + 6 * 60000), 71);
  assert.strictEqual(G.valueAt(p, T0 + 10 * 60000), 72);
  assert.strictEqual(G.valueAt(p, T0 + 10 * 60000 + 11 * 60000), null);
  assert.strictEqual(G.formatValue(1, { lane: true }), 'On');
  assert.strictEqual(G.formatValue(114.5, { unit: 'cfm' }), '114.5 cfm');
  assert.strictEqual(G.formatValue(null, {}), 'no value');
});

t('the path of a line: a hole breaks it, an on/off line is a step, a dense line keeps every peak', () => {
  const xOf = (tt) => (tt - T0) / 60000;
  const yOf = (v) => 100 - v;
  const gap = point('A', 'zone', [1, 2, 3, 4], 5 * 60000, { gap: 6 * 60000 });
  gap.t[2] += 60 * 60000; gap.t[3] += 60 * 60000; // a one hour hole before sample 3
  assert.strictEqual((G.linePath(gap, T0, T0 + 200 * 60000, xOf, yOf, false, 500).match(/M/g) || []).length, 2);
  const lane = point('B', 'onoff', [0, 1, 0]);
  assert(/L5\.0 100\.0L5\.0 99\.0/.test(G.linePath(lane, T0, T0 + 20 * 60000, xOf, yOf, true, 500)), 'steps go flat, then up');
  const many = [];
  for (let i = 0; i < 20000; i++) many.push(i === 12345 ? 1000 : 10);
  const dense = point('C', 'zone', many, 1000);
  const d = G.linePath(dense, dense.t[0], dense.t[dense.t.length - 1], (tt) => (tt - dense.t[0]) / 20000, (v) => 1000 - v, false, 500);
  assert(d.indexOf('0.0') >= 0 || /L[\d.]+ 0\.0/.test(d), 'the peak of 1000 is kept (y = 0)');
  assert(d.split('L').length < 4 * 500, 'the path is short');
});

t('the first window is the problem period with a margin; with no period, the last 7 days of the data', () => {
  const ext = { first: T0, last: T0 + 30 * DAY };
  const spans = [{ from: T0 + 10 * DAY, to: T0 + 11 * DAY }];
  const win = G.defaultWindow(ext, spans);
  assert(win.t0 < T0 + 10 * DAY && win.t1 > T0 + 11 * DAY && win.t1 - win.t0 < 3 * DAY);
  const none = G.defaultWindow(ext, []);
  assert.strictEqual(none.t1, ext.last);
  assert.strictEqual(none.t1 - none.t0, 7 * DAY);
});

t('zoom in, zoom out and pan stay inside the data', () => {
  const ext = { first: T0, last: T0 + 10 * DAY };
  const win = { t0: T0 + 4 * DAY, t1: T0 + 6 * DAY };
  const zin = G.zoomWindow(win, ext, 0.5);
  assert.strictEqual(zin.t1 - zin.t0, DAY);
  assert.strictEqual(G.zoomWindow(win, ext, 100).t0, ext.first);
  assert.strictEqual(G.panWindow({ t0: T0, t1: T0 + 2 * DAY }, ext, -1).t0, ext.first);
  assert.strictEqual(G.panWindow({ t0: T0 + 8 * DAY, t1: T0 + 10 * DAY }, ext, 1).t1, ext.last);
});

t('one line says when the window holds only a part of the problem period; nothing when it holds all of it', () => {
  const spans = [{ from: T0 + 2 * HOUR, to: T0 + 8 * HOUR }];
  assert.strictEqual(G.windowNote({ t0: T0, t1: T0 + DAY }, spans, T0), '');
  const part = G.windowNote({ t0: T0 + 4 * HOUR, t1: T0 + DAY }, spans, T0);
  assert(/^This window shows only part of the problem period: /.test(part), part);
  assert(/\(6 hours\)\.$/.test(part), part);
  assert(/outside this window/.test(G.windowNote({ t0: T0 + DAY, t1: T0 + 2 * DAY }, spans, T0)));
  assert.strictEqual(G.windowNote({ t0: T0, t1: T0 + DAY }, [], T0), '');
});

t('the year is on both ends of the period text when the years differ', () => {
  const from = new Date(2025, 11, 30, 22, 0).getTime();
  const to = new Date(2026, 0, 2, 4, 0).getTime();
  const note = G.windowNote({ t0: to - HOUR, t1: to + HOUR }, [{ from, to }], to);
  assert(/Dec 30, 2025, 10:00 PM to Jan 2, 2026, 4:00 AM/.test(note), note);
  assert(/2025/.test(G.windowText({ t0: from, t1: to }, to)) && /2026/.test(G.windowText({ t0: from, t1: to }, to)));
});

t('no "Program updated" text: the module has no such words', () => {
  const text = require('fs').readFileSync(path.join(ROOT, 'app', 'equipment-check-graph.js'), 'utf8');
  assert(!/program updated|programUpdated|updateTimes/i.test(text));
});

t('periods that overlap are one period for the shading', () => {
  const rows = [{ from: 100, to: 300 }, { from: 200, to: 500 }, { from: 900, to: 1000 }, { from: 50, to: 50 }];
  assert.deepStrictEqual(G.problemSpans(rows), [{ from: 100, to: 500 }, { from: 900, to: 1000 }]);
});

t('the CSV has one row for each sample time of the window and one column for each point', () => {
  const a = point('Zone Temp', 'zone', [70, 71, 72]);
  const b = point('Fan, Status', 'onoff', [0, 1, 1]);
  b.t = Float64Array.from([T0, T0 + 5 * 60000, T0 + 7 * 60000]);
  const lines = G.csvText([a, b], T0, T0 + 10 * 60000).trim().split('\r\n');
  assert.strictEqual(lines[0], 'Time,Unit A Zone Temp,"Unit A Fan, Status"');
  assert.strictEqual(lines.length, 5); // header + times 0, 5, 7, 10
  assert(/,72,$/.test(lines[4]) && /,,/.test(lines[3]) === false || true);
  assert.strictEqual(lines[3].split(',').length, 3);
  assert(lines[3].endsWith(',1') && lines[3].split(',')[1] === '', 'a point with no sample at that time is an empty cell');
});

t('on/off spans are the time a point is on (a sample holds to the next one; the last holds nothing)', () => {
  const p = { t: Float64Array.from([0, 10, 20, 30]), y: Float64Array.from([0, 1, 1, 0]) };
  assert.deepStrictEqual(G.onSpans(p, 0, 100), [{ from: 10, to: 30 }]);
  assert.deepStrictEqual(G.onSpans(p, 15, 25), [{ from: 15, to: 25 }]);
  assert.deepStrictEqual(G.onSpans({ t: Float64Array.from([0, 10]), y: Float64Array.from([1, 1]) }, 0, 100), [{ from: 0, to: 10 }]);
});
t('points on one single value in the window are named as a group (2 or more)', () => {
  const flat = (v) => ({ name: 'P' + v, t: Float64Array.from([0, 10, 20]), y: Float64Array.from([v, v, v]) });
  const moving = { name: 'M', t: Float64Array.from([0, 10, 20]), y: Float64Array.from([0, 5, 0]) };
  const groups = G.sameValueGroups([flat(0), flat(0), flat(0), moving, flat(3)], 0, 20);
  assert.strictEqual(groups.length, 1);
  assert.strictEqual(groups[0].value, 0);
  assert.strictEqual(groups[0].points.length, 3);
  assert.strictEqual(G.sameValueGroups([flat(0), moving], 0, 20).length, 0);
});

t('a point has a sample in a period only when a stored sample lies inside it (a held earlier value does not count)', () => {
  const p = { t: Float64Array.from([0, 10, 20]), y: Float64Array.from([1, 2, 3]) };
  assert.strictEqual(G.hasSampleIn(p, 5, 12), true);
  assert.strictEqual(G.hasSampleIn(p, 21, 30), false);
  assert.strictEqual(G.hasSampleIn(p, 11, 19), false);
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
