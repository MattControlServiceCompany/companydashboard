// tools/test-trend-graph-onoff-hold-2026-12-22.js
// Backlog 085e14b5: an on/off point (WebCTRL COV trend) writes a row only on a change. A stage that stays off for 40 h
// has no rows in that time; the Trend Graph must hold the off line until the next row, not draw nothing.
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
const consts = ['BT_GRAPH_GAP_MIN_MS', 'BT_GRAPH_GAP_FACTOR', 'BT_GRAPH_DAY_MS']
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
    beginPath() {}, stroke() {}, fillRect() {},
  };
  api.draw(ctx, series, v0, v1, 0, W, (v) => (1 - v) * 10, '#fff', {});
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

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
