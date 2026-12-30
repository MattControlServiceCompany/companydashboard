// tools/test-audit-fix-2026-12-08.js - number-audit fixes of 2026-12-08 (backlogs 4b3b5df5, aa898455). No browser: slices of the REAL app/report-engine.js run in a Node vm.
// Run: node tools/test-audit-fix-2026-12-08.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'report-engine.js'), 'utf8').replace(/\r\n/g, '\n');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
function slice(from, to) {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('slice not found: ' + from);
  return src.slice(a, b);
}
const sb = { console };
vm.createContext(sb);
vm.runInContext(slice('function rptBuildingNameSort', '\n}\n', 0) + '\n}\n', sb);
vm.runInContext(slice('function _a36TopLibraries', '// "1 opportunity"'), sb);
// the rule text counts in words (rptCountWord, report-engine.js): a stand-in with the same words for one to nine
sb.rptCountWord = (n) => ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'][n] || String(n);
vm.runInContext(slice('var A36_AIR_UNIT_CATS', '\n}\n') + '\n}\n', sb);
// the helpers _a36PowerMeterWorthIt calls
sb.rptBuildingDisplayName = (n) => String(n);
sb.rptCount = (n) => String(n);
sb._a36DetJoin = (l) => l.join(', ');

// 1. ties of the "most opportunities" sentence (finding 4)
const names = (o) => sb._a36TopLibraries(o).map((t) => t.name + t.n).join(',');
ok(names({ A: 9, B: 8, C: 7, D: 7, E: 7, F: 4 }) === 'A9,B8,C7,D7,E7', 'ties of the third are all named (9, 8, 7, 7, 7)');
ok(names({ A: 9, B: 8, C: 7, D: 6 }) === 'A9,B8,C7', 'no tie: the first three');
ok(names({ A: 5, B: 5 }) === 'A5,B5', 'fewer than three libraries: all of them');
ok(names({}) === '', 'no libraries: none');

// 2. the power meter size rule is one set of constants used by the rule and the page text (M-07)
const grp = (category, n) => ({ category, units: new Array(n).fill(0) });
ok(sb._a36PowerMeterWorthIt([grp('ahu', 2), grp('vav', 9)]) === '', 'under the rule: no meter recommended');
ok(sb._a36PowerMeterWorthIt([grp('ahu', 3)]) !== '' && sb._a36PowerMeterWorthIt([grp('vav', 10)]) !== '' && sb._a36PowerMeterWorthIt([grp('hwp', 1)]) !== '', 'a plant, 3 air handling units or 10 terminal units recommend a meter');
ok(sb._a36PowerMeterWorthIt([grp('furnace', 3)]) === 'three furnaces' && sb._a36PowerMeterWorthIt([grp('ahu', 2), grp('furnace', 1)]) === 'two air handling units, one furnace', 'a furnace counts for the rule and the phrase names it (2026-12-30)');
ok(/three or more air handling units or 10 or more terminal units/.test(sb.A36_POWER_METER_RULE_TEXT), 'the rule text prints the same thresholds as the rule: ' + sb.A36_POWER_METER_RULE_TEXT);

// 3. source checks of the wording and owner changes
ok(/'The terminal unit programs at ' \+ where \+ ' fall short of the Control Service Company standard terminal unit sequence\. '/.test(src) && !/The opportunity is to upgrade/.test(src) && !/'The audit recommends upgrading the terminal unit programs at '/.test(src), 'M-14: the executive page states the fact and holds no recommendation (review fix B1, 2026-12-09)');
ok(!/instead of holding one fixed setting at all times|at fixed full speed at all times|entering the building at all times/.test(src), 'H-09: no "at all times" in the Section 17 descriptions');
ok(!/Outside ASHRAE 36 Sequences/.test(src), 'M-12: the status chip does not name ASHRAE 36');
ok(/var _judgedZone = z\.judged !== false;[\s\S]{0,400}_judgedZone && z\.recommended\.unoccHeat/.test(src), 'M-05: the unoccupied standard averages the judged zones, the zones of its reason (_a36UnoccBasisOf)');
ok(!/'Equipment Units Audited'|'Equipment units audited'/.test(src) && /'Units Audited'/.test(src), 'finding 1: the unit count is labeled Units (equipment and lighting)');
ok(/The point lists from the building automation systems hold /.test(src) && !/The Equipment Matrix lists /.test(src) && /pointInventory\.totalAll > _inv/.test(src), 'finding 2: the Scope text states the point-list total and the points not counted, without an internal name');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
