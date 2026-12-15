// tools/test-audit-enthalpy-dhw-2026-12-15.js - Matt 2026-12-15: a unit with return air temperature and return air humidity has return air
// enthalpy (the controller calculates it), so it is not a missing point; the domestic hot water temperature is a monitoring point, not required.
// Reads the definitions and the compliance loop of app/equipment-matrix.js. Run: node tools/test-audit-enthalpy-dhw-2026-12-15.js
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app/equipment-matrix.js'), 'utf8').replace(/\r\n/g, '\n');
let failed = 0;
const check = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) failed++; };
check(/\{ key: 'dhwTemp', label: 'Domestic Hot Water Temperature', required: false,/.test(src), 'dhwTemp is not required');
check(/def\.key === 'raEnthalpy' && !coveredKeys\.raEnthalpy && coveredKeys\.rat && coveredKeys\.rhReturn\) \{\n\s*totalMatched\+\+;\n\s*continue;/.test(src), 'raEnthalpy counts as present when return air temperature and humidity are present');
const loop = src.indexOf("def.key === 'raEnthalpy' && !coveredKeys.raEnthalpy");
const push = src.indexOf('missingPoints.push({', loop);
check(loop > 0 && push > loop && push - loop < 400, 'the enthalpy rule runs before the missing-point push');
// Unproven gaps (Matt 2026-12-15): a gap the raw names cannot prove goes to reviewPoints, never to missingPoints.
const fnStart = src.indexOf('function emUnprovenGapReason(');
const fnEnd = src.indexOf('\nfunction ', fnStart + 10);
const emUnprovenGapReason = new Function(src.slice(fnStart, fnEnd) + '\nreturn emUnprovenGapReason;')();
check(!!emUnprovenGapReason('termFanStatus', 'vav', ['Fan', 'Zone Temperature'], {}), 'a bare "Fan" point: terminal fan status is unproven');
check(!emUnprovenGapReason('termFanStatus', 'vav', ['Zone Temperature'], {}), 'no fan point: terminal fan status stays missing');
check(!!emUnprovenGapReason('raDampCmd', 'ahu', ['Economizer Damper'], {}), 'an economizer damper output: return air damper command is unproven');
check(!emUnprovenGapReason('raDampCmd', 'ahu', ['Supply Air Temperature'], {}), 'no damper point: return air damper command stays missing');
check(!!emUnprovenGapReason('hwPumpEnable', 'hw', ['Hot Water Pump 1 Speed'], {}), 'a pump speed point: pump enable is unproven');
check(!!emUnprovenGapReason('fanStatus', 'ef', ['Associated Equipment Running'], {}), 'exhaust fan with "Associated Equipment Running": status unproven');
check(!emUnprovenGapReason('fanStatus', 'ahu', ['Associated Equipment Running'], {}), 'the exhaust fan rule is for exhaust fans only');
check(/reviewPoints\.push\(/.test(src) && /reviewPoints: reviewPoints,/.test(src), 'compliance returns reviewPoints');
console.log(failed ? failed + ' FAILED' : 'All passed');
process.exit(failed ? 1 : 0);
