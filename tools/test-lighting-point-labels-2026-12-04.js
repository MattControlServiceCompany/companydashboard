// tools/test-lighting-point-labels-2026-12-04.js - the lighting point groups say only what the point names show (2026-12-04 claim check):
// "Demand Level" is a demand-limiting level (zone terminals and air handlers carry it too), never a dimming level; an occupancy status or
// "vacant" point is reported as an occupancy status point, not as a sensor. Run: node tools/test-lighting-point-labels-2026-12-04.js
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'report-engine.js'), 'utf8');
const PT = new Function(src.match(/var A36_LIGHT_PT = \{[\s\S]*?\n\};/)[0] + '; return A36_LIGHT_PT;')();
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
ok(!PT.dim.test('Demand Level'), '"Demand Level" is not a dimming level point');
ok(PT.dim.test('Load 1 Level') && PT.dim.test('Lighting Level') && PT.dim.test('Dimmer Output'), 'load, lighting and dimmer levels are dimming level points');
ok(PT.occSensor.test('Lighting Group Vacant') && PT.occSensor.test('Occupancy Sensor'), 'vacant and occupancy sensor points are occupancy status points');
// r4 trace 2026-12-09: the sentence names the point kind the unit has, never a made-up "occupancy status points" label
ok(/\['occLgVacantPt', 'show', 'a lighting group vacant status'\]/.test(src) && !/'occupancy status points'/.test(src) && !/'occupancy sensor points'/.test(src), 'the sentence names the real point kind (a lighting group vacant status)');
// r4 trace 2026-12-09: a "Load 1 Level" point is a load level point.
ok(/\['dimLoadLevelPt', 'other', 'a load level'\]/.test(src) && !/'a light level point'/.test(src), 'the sentence says "a load level"');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
