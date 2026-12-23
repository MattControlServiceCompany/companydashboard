// tools/test-trend-unit-line-2026-12-22.js - Trend Graphs (backlog 313fcb3d, build 3c): the line above the first pane names the shown unit with its area and room.
// Node only: the real functions of app/bas-trends.js (text taken from the file, run in a Function).
// SYNTHETIC data only (made-up building, units). Run: node tools/test-trend-unit-line-2026-12-22.js
'use strict';
const fs = require('fs');
const path = require('path');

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
const names = ['btGraphNameLine', 'btGraphUnitEntry'];
const api = new Function('_btTree', names.map(grab).join('\n') + '\nreturn { nameLine: btGraphNameLine, entry: btGraphUnitEntry };');
const tree = { byKey: {} };
const A = api(tree);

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

check(/id="tg-unitline"/.test(src), 'the unit line is drawn above the first pane');
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
