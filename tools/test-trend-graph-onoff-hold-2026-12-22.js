// tools/test-trend-graph-onoff-hold-2026-12-22.js
// Backlog 085e14b5: an on/off point (WebCTRL COV trend) writes a row only on a change. A stage that stays off for 40 h
// has no rows in that time; the Trend Graph must hold the off line until the next row, not draw nothing.
// 2026-12-23: a set point or a damper that is recorded on a change holds its line up to 25 h; an outage of a sampled trend stays a gap.
// Node only: the real btGraphGapLimit / btGraphDrawSeries from app/bas-trends.js with a recording canvas. Synthetic data.
'use strict';
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'bas-trends.js'), 'utf8');
function grab(name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('missing ' + name);
  let depth = 0;
  let k = src.indexOf('{', i);
  for (; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}' && --depth === 0) break;
  }
  return src.slice(i, k + 1);
}
const consts = ['BT_GRAPH_GAP_MIN_MS', 'BT_GRAPH_GAP_FACTOR', 'BT_GRAPH_DAY_MS', 'BT_GRAPH_CHANGE_ONLY_GAP_MS', 'BT_GRAPH_CHANGE_ONLY_MIN_COUNT', 'BT_GRAPH_CHANGE_ONLY_MIN_SHARE', 'BT_GRAPH_CHANGE_ONLY_UNEVEN_SHARE']
  .map((n) => src.match(new RegExp('var ' + n + ' = [^;]+;'))[0])
  .join('\n');
const api = new Function(
  consts + '\n' + ['btGraphMedianInterval', 'btGraphGapLimit', 'btGraphLowerBound', 'btGraphDrawSeries'].map(grab).join('\n') +
    '\nreturn { gapLimit: btGraphGapLimit, draw: btGraphDrawSeries };'
)();

let pass = 0;
let fail = 0;
function check(ok, msg) {
  if (ok) pass++;
  else fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + msg);
}

const H = 3600000;
const T0 = Date.UTC(2026, 0, 5, 0, 0);
// on 1 h, off 40 h, on 1 h, off 2 h (last row)
const t = Float64Array.from([T0, T0 + H, T0 + 41 * H, T0 + 42 * H, T0 + 44 * H]);
const y = Float64Array.from([1, 0, 1, 0, 0]);
const W = 1000;
const v0 = T0 - H;
const v1 = T0 + 50 * H;
const per = (v1 - v0) / W;

function drawSegs(series) {
  const segs = [];
  let cur = null;
  const ctx = {
    moveTo(x, yy) { cur = [x, yy]; },
    lineTo(x, yy) { segs.push([cur[0], cur[1], x, yy]); cur = [x, yy]; },
    beginPath() {}, stroke() {}, fillRect() {}, setLineDash() {},
  };
  api.draw(ctx, series, v0, v1, 0, W, (v) => (1 - v) * 10, { color: '#fff', width: 2, alpha: 1, dash: [] }, {});
  return segs;
}
function longestFlatOff(segs) {
  let best = 0;
  segs.forEach((s) => {
    if (s[1] === 10 && s[3] === 10) best = Math.max(best, (s[2] - s[0]) * per);
  });
  return best;
}

check(api.gapLimit(t, true) === Infinity, 'on/off point: no gap limit (holds until the next row)');
const analogLimit = api.gapLimit(t, false);
check(isFinite(analogLimit) && analogLimit >= H, 'analog point keeps a finite gap limit (' + analogLimit / H + ' h)');

const onoff = drawSegs({ t, y, gap: api.gapLimit(t, true) });
check(longestFlatOff(onoff) >= 39.5 * H, 'the 40 h off stretch is drawn as one flat off line (' + (longestFlatOff(onoff) / H).toFixed(1) + ' h)');
const lastX = Math.max.apply(null, onoff.map((s) => s[2]));
check(v0 + lastX * per <= T0 + 44 * H + per, 'the line stops at the last row (no hold past the data)');

const analog = drawSegs({ t, y, gap: analogLimit });
check(longestFlatOff(analog) < 39 * H, 'the same rows as an analog point still break over the 40 h gap');

// A set point that WebCTRL records on a change: a few rows in the morning, then nothing until the evening, one row at midnight.
const MIN = 60000;
const setPointTimes = [];
for (let day = 0; day < 5; day++) {
  const midnight = T0 + day * 24 * H;
  setPointTimes.push(midnight, midnight + 5 * H, midnight + 5 * H + 8 * MIN, midnight + 5 * H + 16 * MIN, midnight + 5 * H + 24 * MIN, midnight + 17 * H, midnight + 17 * H + 8 * MIN);
}
check(api.gapLimit(Float64Array.from(setPointTimes), false) === 25 * H, 'set point recorded on a change: the line holds up to 25 h');
const withOutage = setPointTimes.concat(setPointTimes.map((time) => time + 8 * 24 * H));
const outageLimit = api.gapLimit(Float64Array.from(withOutage), false);
check(outageLimit === 25 * H, 'the same set point with 3 days of no rows: those 3 days stay a gap (limit ' + outageLimit / H + ' h)');

// A 5-minute trend of one year with server outages (real trend files: at most 6 outages, 0.6 % of the time): every outage stays a gap.
const sampledTimes = [];
const outages = [[40, 23], [120, 9], [200, 13], [260, 3], [300, 77]]; // day of the year, hours
for (let time = T0; time < T0 + 360 * 24 * H; time += 5 * MIN) {
  if (!outages.some(([day, hours]) => time > T0 + day * 24 * H && time < T0 + (day * 24 + hours) * H)) sampledTimes.push(time);
}
check(api.gapLimit(Float64Array.from(sampledTimes), false) === H, '5-minute trend with 5 server outages in a year: the outages stay gaps (limit 1 h)');
// One week of a 5-minute trend with one outage of 6 h (3.6 % of the time, but only one quiet span).
const weekTimes = [];
for (let time = T0; time < T0 + 7 * 24 * H; time += 5 * MIN) if (time < T0 + 30 * H || time > T0 + 36 * H) weekTimes.push(time);
check(api.gapLimit(Float64Array.from(weekTimes), false) === H, 'one week of a 5-minute trend with one outage of 6 h: the outage stays a gap');

// One morning of a VAV box: the set point changes a few times, then no change for 5 h.
const morningTimes = [0, 3, 6, 15, 23, 32, 40, 340, 350].map((minutes) => T0 + minutes * MIN);
check(api.gapLimit(Float64Array.from(morningTimes), false) === 25 * H, 'one morning of set point changes with one quiet span of 5 h: the line holds');

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
