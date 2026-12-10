// tools/test-heater-enable-sentence-2026-12-04.js - a heater enable point shows that the system enables the heater, not that the heater starts and
// stops on the occupied schedule (2026-12-04 claim check: an enable read Off while its schedule read On). Source check of _a36DetControlSentences.
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'report-engine.js'), 'utf8');
const fn = src.match(/function _a36DetControlSentences\([\s\S]*?\n}\r?\n/)[0];
const heater = fn.slice(fn.indexOf("} else if (cat === 'heater') {"), fn.indexOf("} else if (cat === 'heater') {") + 1400); // 1400 characters: the point list branch is longer than the old one-sentence branch (Matt 2026-12-09)
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
ok(heater.length > 100, 'the heater branch is found');
ok(!/starts and stops/.test(heater), 'the heater sentence does not say "starts and stops" on the schedule');
// Matt 2026-12-09 #1 principle: point list, no inferred logic
ok(/BAS \+ 'sends the ' \+ hNoun \+ ' an on\/off command\.'/.test(heater) && /' an on\/off command\.'/.test(heater) && !/enables the heater/.test(heater.replace(/\/\/.*$/gm, '')), 'the heater sentence says the system sends the heater (named by its type, Matt 2026-12-10) an on/off command, it does not say the system enables the heater');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
