// tools/test-terminal-flow-loop-damper-2026-12-04.js - a terminal unit with an airflow control loop ("Flow Control") modulates its damper even
// when it has no damper position point (2026-12-04 claim check: the report said "On 1 of the 35 terminal units, the damper modulates" where all
// 35 had a flow control loop). Source check of _a36DetControlSentences; the sentence is proved on a live render. Run: node tools/<this file>
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'report-engine.js'), 'utf8');
const fn = src.match(/function _a36DetControlSentences\([\s\S]*?\n}\r?\n/)[0];
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
const loopAt = fn.indexOf('var loopAll =');
ok(loopAt > 0 && /!c\.dualDuct && c\.deckSensors > 0/.test(fn), 'the loop test reads emTerminalConfig (single duct, a flow control loop) for every unit');
// Matt 2026-12-09 #1 principle: point list, no inferred logic
ok(/' and commands its airflow\.'/.test(fn) && !/airflow control loop that modulates/.test(fn), 'the sentence says the system measures the airflow and commands it, no "modulates its damper" claim');
// Matt 2026-12-09 #1 principle: point list, no inferred logic
ok(loopAt > 0 && loopAt < fn.indexOf("'commands the damper and measures the '") && !/The damper modulates to hold/.test(fn), 'the flow control sentence comes before the damper sentence, and no "modulates" sentence is left');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
