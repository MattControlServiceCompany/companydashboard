// tools/test-fcu-co2-linked-row-2026-12-04.js - a unit whose CO2 sensor the BAS keeps on a row of its own ("VRF-02 CO2 Monitoring" for
// "Reading 101 | VRF-02") counts as having CO2 (emCo2LinkedRow, read by emComputeCompliance; 2026-12-04). Cause: the Service Proposal priced
// fan coil CO2 sensors for units that already read room CO2 on such rows. SYNTHETIC rows. Run: node tools/test-fcu-co2-linked-row-2026-12-04.js
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'equipment-matrix.js'), 'utf8');
const grab = (name) => src.match(new RegExp('function ' + name + String.raw`\([\s\S]*?\n}\r?\n`))[0];
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
const rows = {
  f1: { id: 'f1', building: 'Alpha Hall', category: 'fcu', equipName: 'Reading 101 | VRF-02', pointsRaw: { 'Zone Temp': '72 F' } },
  f2: { id: 'f2', building: 'Alpha Hall', category: 'fcu', equipName: 'Reading 102 | VRF-03', pointsRaw: { 'Zone Temp': '72 F' } },
  f3: { id: 'f3', building: 'Alpha Hall', category: 'fcu', equipName: 'Reading 103 | VRF-04', pointsRaw: { 'Zone Temp': '72 F' } },
  f4: { id: 'f4', building: 'Alpha Hall', category: 'fcu', equipName: 'Reading 104 | VRF-05', pointsRaw: { 'Zone Temp': '72 F' } },
  f5: { id: 'f5', building: 'Alpha Hall', category: 'fcu', equipName: 'Reading 105 | VRF-1', pointsRaw: { 'Zone Temp': '72 F' } },
  m1: { id: 'm1', building: 'Alpha Hall', category: 'vrf', equipName: 'VRF-02 CO2 Monitoring', pointsRaw: { 'High Carbon Dioxide Level': 'Normal', 'Zone CO2': '459.0 ppm' } },
  m3: { id: 'm3', building: 'Beta Hall', category: 'vrf', equipName: 'VRF-04 CO2 Monitoring', pointsRaw: { 'Zone CO2': '500.0 ppm' } },
  m4: { id: 'm4', building: 'Alpha Hall', category: 'vrf', equipName: 'VRF-05 CO2 Monitoring', pointsRaw: { 'High Carbon Dioxide Level': 'Normal' } },
  m5: { id: 'm5', building: 'Alpha Hall', category: 'vrf', equipName: 'VRF-12 CO2 Monitoring', pointsRaw: { 'Zone CO2': '480.0 ppm' } },
};
const emCo2LinkedRow = new Function(
  'rows',
  'function _emRowMapOf(){return rows;} function emIsLimitName(n){return /limit/i.test(n);}' +
    ' function emClassifyPoint(n){return {measure: /co2|carbon dioxide/i.test(n) ? "co2" : ""};}' +
    grab('emCo2LinkedRow') +
    '; return emCo2LinkedRow;',
)(rows);
const link = emCo2LinkedRow(rows.f1);
ok(!!link && link.pointName === 'Zone CO2' && link.rowName === 'VRF-02 CO2 Monitoring', 'VRF-02: linked to the CO2 reading on "VRF-02 CO2 Monitoring": ' + JSON.stringify(link));
ok(emCo2LinkedRow(rows.f2) === null, 'VRF-03 with no CO2 row: no link');
ok(emCo2LinkedRow(rows.f3) === null, 'VRF-04 whose CO2 row is in another building: no link');
ok(emCo2LinkedRow(rows.f4) === null, 'VRF-05 whose CO2 row holds only an alarm: no link');
ok(emCo2LinkedRow(rows.f5) === null, 'VRF-1 does not match the row of VRF-12 (whole tag only)');
// The one reader: emComputeCompliance marks CO2 covered from this link.
const compliance = grab('emComputeCompliance');
ok(/emCo2LinkedRow\(equipRow\)/.test(compliance) && /coveredKeys\.co2 = \{/.test(compliance), 'emComputeCompliance reads emCo2LinkedRow to cover CO2');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
