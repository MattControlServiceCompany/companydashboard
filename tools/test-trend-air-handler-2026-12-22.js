// tools/test-trend-air-handler-2026-12-22.js - Trend Graphs build 3c (backlog 313fcb3d): the unit line above the first pane, and a box beside its air handler.
// Node only: the real functions of app/bas-trends.js (text taken from the file, run in a Function) with the real AirSource and BasDiff, a recording canvas.
// SYNTHETIC data only (made-up building, units, rows). Run: node tools/test-trend-air-handler-2026-12-22.js
'use strict';
const fs = require('fs');
const path = require('path');
const AirSource = require('../app/air-source.js');
const BasDiff = require('../app/bas-diff.js');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'bas-trends.js'), 'utf8');
function grab(name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('missing function ' + name);
  let depth = 0;
  let k = src.indexOf('{', i);
  for (; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}' && --depth === 0) break;
  }
  return src.slice(i, k + 1);
}
const names = [
  'btNormalize', 'btMatchBuildingName', 'btBuildingNamesMatch', 'btGraphNameLine', 'btAirLinkOf', 'btGraphAirPlan', 'btGraphAirPanes',
  'btGraphFanOffSpans', 'btGraphDrawFanOff', 'btGraphLineName', 'btGraphUnitEntry',
];
const api = new Function(
  'AirSource', 'BasDiff', '_btTree', '_btG', 'BT_GRAPH_PANE_MAX',
  names.map(grab).join('\n') +
    '\nreturn { nameLine: btGraphNameLine, link: btAirLinkOf, plan: btGraphAirPlan, panes: btGraphAirPanes, spans: btGraphFanOffSpans, shade: btGraphDrawFanOff, lineName: btGraphLineName, entry: btGraphUnitEntry };',
);
const tree = { byKey: {} };
const graph = { air: null };
const A = api(AirSource, BasDiff, tree, graph, 3);

let pass = 0;
let fail = 0;
function check(ok, msg) {
  if (ok) pass++;
  else fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + msg);
}
function eq(a, b, msg) {
  check(JSON.stringify(a) === JSON.stringify(b), msg + ' -> ' + JSON.stringify(a));
}

// ---- A. the unit line ----
const e1 = { building: 'Test Hall', area: ['North Wing', 'Room 12'], label: 'VAV-12' };
const e2 = { building: 'Test Hall', area: ['North Wing', 'Room 14'], label: 'VAV-14' };
const e3 = { building: 'Test Hall', area: ['South Wing'], label: 'VAV-20' };
const e4 = { building: 'Other Hall', area: ['Lobby'], label: 'VAV-1' };
eq(A.nameLine([e1], false), 'North Wing / Room 12 / VAV-12', 'one unit: area / room / unit');
eq(A.nameLine([e1], true), 'Test Hall / North Wing / Room 12 / VAV-12', 'one unit, more than one building on the page: building first');
eq(A.nameLine([{ building: 'Test Hall', area: [], label: 'VAV-5' }], false), 'VAV-5', 'one unit with no area: the bare name');
eq(A.nameLine([e1, e2], false), '2 units: Test Hall / North Wing', 'several units: number and the shared area');
eq(A.nameLine([e1, e2, e3], false), '3 units: Test Hall', 'several units: the shared building');
eq(A.nameLine([e1, e4], false), '2 units in 2 buildings', 'several units of two buildings: number of buildings');
eq(A.nameLine([], false), '', 'no unit: no line');
tree.byKey['p|b|BOX'] = { parts: ['Site', 'Test Hall', 'North Wing', 'Room 12'], program: 'VAV-12' };
eq(A.entry({ unitKey: 'p|b|BOX', bldgName: 'x', unitLabel: 'VAV-12' }), { building: 'Test Hall', area: ['North Wing', 'Room 12'], label: 'VAV-12' }, 'entry of a tree unit');
eq(A.entry({ unitKey: 'p|b|NONE', bldgName: 'Bare Hall', unitLabel: 'U-1' }), { building: 'Bare Hall', area: [], label: 'U-1' }, 'entry without a tree row');

// ---- B. which link is KNOWN ----
function row(id, equipName, category, loc, extra) {
  return Object.assign({ id, equipName, category, building: 'Test Hall', bacnetLocation: loc, points: extra || {} }, {});
}
const AIRPTS = { 'Air Source Supply Temp': 1 };
const rows = [
  row('r1', 'VAV-01-01', 'vav', '/Site/Test Hall/Area A', AIRPTS), // a program name with a number: the number rule links it to AHU-1
  row('r2', 'VAV-02-01', 'vav', '/Site/Test Hall/Area A', AIRPTS), // linked only by an override
  row('r3', 'VAV-09-01', 'vav', '/Site/Test Hall/Area A', AIRPTS), // not linked at all
  row('a1', 'AHU-1', 'ahu', '/Site/Test Hall/Mech', { 'Air Source Mode': 1 }),
  row('a2', 'AHU-2', 'ahu', '/Site/Test Hall/Mech', { 'Air Source Mode': 1 }),
];
rows[0].pointPaths = ['#vav-01-01_bes'];
rows[1].pointPaths = ['#vav-77-01_bes'];
rows[2].pointPaths = ['#vav-99-01_bes'];
const snaps = { '2026-12-01': { rows: { '/Site/Test Hall/Area A|ROOM': [] } } }; // some schedule data exists: AHU-1 and AHU-2 have none, so they are sources
const baseCtx = { snaps, audit: null, links: null };
const analyzed = AirSource.analyze(rows, baseCtx).byKey;
check(analyzed[AirSource.snapKey(rows[0])].basis === 'number' && analyzed[AirSource.snapKey(rows[0])].source === 'AHU-1', 'precondition: AirSource links VAV-01-01 to AHU-1 by the number rule');
eq(A.link(rows, baseCtx, 'VAV-01-01', ['Test Hall']), { known: false, source: '' }, 'a link from the number rule is NOT known');
eq(A.link(rows, baseCtx, 'VAV-09-01', ['Test Hall']), { known: false, source: '' }, 'no link: not known');
const confirmed = { snaps, audit: null, links: { links: { r2: { source: 'AHU-2', basis: 'confirmed' } } } };
eq(A.link(rows, confirmed, 'VAV-02-01', ['Test Hall']), { known: true, source: 'AHU-2' }, 'a confirmed override is known');
eq(A.link(rows, confirmed, 'VAV-02-01', ['Other Hall']), { known: false, source: '' }, 'another building name: no row, not known');
eq(A.link(rows, confirmed, 'VAV-XX', ['Test Hall']), { known: false, source: '' }, 'a unit with no Matrix row: not known');
eq(A.link(rows, confirmed, 'VAV-01-01', ['Test Hall']), { known: false, source: '' }, 'with an override on another box, the number rule box stays not known');

// ---- C. the air handler points ----
function pt(unitKey, unit, name, kindId, extra) {
  return Object.assign({ key: unitKey + '|' + name, unitKey, projId: 'p', bldgId: 'b', unit, name, kind: { id: kindId }, t: [], y: [], gap: Infinity }, extra || {});
}
const box = pt('p|b|VAV-02-01', 'VAV-02-01', 'Zone Temp', 'zone');
const ahu = 'p|b|AHU-2';
const ahuPoints = [
  pt(ahu, 'AHU-2', 'Supply Air Temperature Set Point', 'supply', { kind: { id: 'supply', setpoint: true } }),
  pt(ahu, 'AHU-2', 'Supply Air Temperature', 'supply'),
  pt(ahu, 'AHU-2', 'Supply Fan Enable', 'onoff', { kind: { id: 'onoff', binary: true } }),
  pt(ahu, 'AHU-2', 'Supply Fan Status', 'onoff', { kind: { id: 'onoff', binary: true } }),
];
const plan = A.plan([box].concat(ahuPoints), box, 'AHU-2');
check(plan.state === 'ready' && plan.sat.name === 'Supply Air Temperature', 'plan: the supply air temperature, not its set point');
check(plan.fan && plan.fan.name === 'Supply Fan Status', 'plan: the supply fan Status, not Enable');
check(A.plan([box], box, 'AHU-2').state === 'notrend', 'plan: air handler with no trend in the site = notrend');
check(A.plan([box].concat(ahuPoints.map((p) => Object.assign({}, p, { remote: true }))), box, 'AHU-2').state === 'loading', 'plan: a shared air handler not downloaded yet = loading');
check(A.plan([box].concat(ahuPoints), Object.assign({}, box, { bldgId: 'other' }), 'AHU-2').state === 'notrend', 'plan: an air handler of another building is not taken');

// ---- D. the panes ----
const boxSupply = pt('p|b|VAV-02-01', 'VAV-02-01', 'Supply Temperature', 'supply');
const lane = pt('p|b|VAV-02-01', 'VAV-02-01', 'Heating Stage 1', 'onoff', { kind: { id: 'onoff', binary: true } });
let panes = [
  { kind: { id: 'zone' }, label: 'Zone temperature', points: [box] },
  { kind: { id: 'supply' }, label: 'Supply air temperature', points: [boxSupply] },
  { kind: { id: 'onoff', binary: true }, label: 'On / Off', points: [lane] },
];
A.panes(panes, plan);
check(panes[1].points.length === 2 && panes[1].points[1] === plan.sat, 'the air handler supply air temperature is in the pane of the box supply air temperature (same scale)');
check(panes[2].points.length === 2 && panes[2].points[1] === plan.fan, 'the fan status is in the on/off pane');
panes = [
  { kind: { id: 'supply' }, label: 'Supply air temperature', points: [boxSupply, boxSupply, boxSupply] },
  { kind: { id: 'onoff', binary: true }, label: 'On / Off', points: [lane] },
];
A.panes(panes, plan);
check(panes.length === 3 && panes[1].points[0] === plan.sat && panes[1].label === 'Air handler supply air temperature', 'a full pane: the air handler temperature gets a pane of its own before the lanes');
panes = [{ kind: { id: 'zone' }, label: 'Zone temperature', points: [box] }];
A.panes(panes, plan);
check(panes.length === 3 && panes[2].kind.binary && panes[2].points[0] === plan.fan, 'no on/off pane: the fan lane gets one');
graph.air = { name: 'AHU-2', keys: {} };
graph.air.keys[plan.sat.key] = true;
check(A.lineName({ mixed: false }, plan.sat) === 'AHU-2 Supply Air Temperature', 'the line name starts with the air handler name');
graph.air = null;

// ---- E. the shaded time when the fan is off ----
const H = 3600000;
const T0 = Date.UTC(2026, 0, 5, 0, 0);
const fan = { t: [T0, T0 + H, T0 + 3 * H, T0 + 4 * H, T0 + 10 * H, T0 + 11 * H], y: [1, 0, 0, 0, 1, 0], gap: 3 * H };
eq(A.spans(fan), [[T0 + H, T0 + 4 * H]], 'off spans: a stretch beyond the gap limit and the last sample (nothing after it) are not shaded');
eq(A.spans(Object.assign({}, fan, { gap: Infinity })), [[T0 + H, T0 + 10 * H]], 'off spans with the on/off hold: the long off stretch is shaded as one span');
const rects = [];
const rec = { save() {}, restore() {}, set fillStyle(v) { rec.fs = v; }, set globalAlpha(v) { rec.ga = v; }, fillRect(...a) { rects.push(a); } };
A.shade(rec, [[T0 + H, T0 + 4 * H]], T0, T0 + 10 * H, 50, 1000, 6, 94, '#fff');
check(rects.length === 1 && Math.abs(rects[0][0] - 150) < 1e-6 && Math.abs(rects[0][2] - 300) < 1e-6 && rects[0][1] === 6 && rects[0][3] === 88, 'the shade covers the off time on the plot: x 150, width 300, full plot height');
rects.length = 0;
A.shade(rec, [[T0 - 5 * H, T0 - 2 * H], [T0 + 20 * H, T0 + 22 * H], [T0 + 8 * H, T0 + 14 * H]], T0, T0 + 10 * H, 50, 1000, 6, 94, '#fff');
check(rects.length === 1 && Math.abs(rects[0][0] - 850) < 1e-6 && Math.abs(rects[0][2] - 200) < 1e-6, 'spans outside the window are left out, a span that crosses the edge is cut at the window');
check(rec.ga === 0.14, 'the shade is light');

// ---- F. the page code (checks of the text of the file) ----
check(/id="tg-air"/.test(src) && /Show its air handler/.test(src) && /BT_AIR_KEY/.test(src), 'the tick "Show its air handler" is in the toolbar and saved under one key');
check(/id="tg-unitline"/.test(src), 'the unit line is drawn above the first pane');
check(/Air handler not known\./.test(src) && /no trend loaded\./.test(src), 'both short lines exist');
check(/fan off<\/span>/.test(src), 'the legend entry "<air handler> fan off"');

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
