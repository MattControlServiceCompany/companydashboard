// tools/test-every-point-mapped.js: every BAS point in every Equipment Matrix maps to a type (Matt 2026-11-12 and 2026-12-08: "There should be no unmapped points").
// "Unmapped" = emPointPanelInfo(name, rowCategory).isOther: no Matrix column, no named category, only the catch-all hvacSubObject (the "Other" of the Points panel),
// or the parse-artifact bucket (emNormalizePoint categoryKey parseArtifact). One owner: emPointPanelInfo (app/equipment-matrix.js) over emNormalizePoint.
// The words rules (emFallbackPointType) run LAST, so a point that already had a type keeps it: part 1 checks that.
// Run: node tools/test-every-point-mapped.js                    (synthetic fixtures only)
//      node tools/test-every-point-mapped.js <backup.json>      or env CH_GATE_DATA: real-data mode, read-only, prints COUNTS only (no point names), FAILS on any unmapped point.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
let passed = 0;
let failed = 0;
function check(cond, msg) {
  if (cond) passed++;
  else failed++;
  console.log((cond ? 'PASS ' : 'FAIL ') + msg);
}
const sandbox = {
  console,
  window: {},
  document: undefined,
  sget: (k, fb) => fb,
  sset: () => Promise.resolve(),
  DB: { get() {}, set() {}, isReady: () => true },
  getUDBldgs: () => [],
  getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }),
  showToast() {},
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8'), sandbox, { filename: 'app/equipment-matrix.js' });
const info = (name, cat) => vm.runInContext('emPointPanelInfo', sandbox)(name, cat);
const norm = (name, cat) => vm.runInContext('emNormalizePoint', sandbox)(name, cat);
const isUnmapped = (name, cat) => {
  const n = norm(name, cat);
  return info(name, cat).isOther || !!(n && n.categoryKey === 'parseArtifact');
};

// ---- 1. a point that already had a type keeps it (the words rules never run first) ----
[
  ['Supply Air Temperature', 'ahu', 'column'],
  ['Zone Temperature', 'vav', 'column'],
  ['Supply Fan Status', 'ahu', 'column'],
  ['EI Count', 'vav', 'category'],
  ['Zone Alarm Status', 'vav', 'category'],
].forEach(([name, cat, kind]) => {
  const i = info(name, cat);
  check(i.kind === kind && !String(i.categoryKey).startsWith('rule_'), `1: ${cat} "${name}" keeps its own type (${kind}), not a words rule`);
});

// ---- 2. each words rule, synthetic names: [name, row category, expected label words] ----
const RULES = [
  // alarm limit: High / Low + a quantity
  ['Low Supply Water Temperature', 'plumbing', 'Alarm Limit'],
  ['High Zone Humidity', 'ahu', 'Zone Humidity Alarm Limit'],
  ['Low Building Static Pressure', 'rtu', 'Building Static Pressure Alarm Limit'],
  // a warning or safety name is a fault flag, not a limit
  ['Module 1 Warning', 'ahu', 'Alarm / Fault Flag'],
  ['Supply Fan Positive Duct Static Safety', 'ahu', 'Alarm / Fault Flag'],
  ['Mixing Valve Failed To Open', 'plumbing', 'Valve Alarm / Fault Flag'],
  ['HPSafety', 'chwp', 'Alarm / Fault Flag'],
  // command / request
  ['Hot Water Pump 1 VFD Signal', 'hwp', 'Hot Water Pump Command / Request'],
  ['Heating Valve Signal', 'monitoring', 'Command / Request'],
  ['Exhaust Fan Cmd (From Unit)', 'rtu', 'Exhaust Fan Command / Request'],
  // setpoint
  ['CO2 Maximum 1', 'ahu', 'CO2 Setpoint / Limit'],
  ['Chilled Water SP', 'chwp', 'Chilled Water Setpoint / Limit'],
  // status
  ['Chilled Water Pump 3 Online', 'chwp', 'Chilled Water Pump Status / State'],
  ['Cooling Tower 2 Run (On)', 'chwp', 'Cooling Tower Status / State'],
  // readings, by quantity and what they belong to
  ['Return Water Temperature', 'plumbing', 'Temperature'],
  ['Exhaust Fan 3 CFM', 'ef', 'Flow'],
  ['Pump 3 VFD Voltage', 'hwp', 'Pump Voltage'],
  ['Unit Heater 1 Amperage', 'heater', 'Current (Amps)'],
  ['Boiler 2 Firing Rate', 'hwp', 'Boiler'],
  ['Burner Run Time', 'hwp', 'Time / Count'],
  ['Zone CO2 AV', 'vrf', 'Zone CO2'],
  // abbreviations
  ['BSDP X 1000', 'other', 'Static Pressure'],
  ['CWRT ANI', 'chwp', 'Temperature'],
  // spare points
  ['future_3', 'lighting', 'Spare / Unassigned'],
  ['Spare 2', 'chwp', 'Spare / Unassigned'],
  // an equipment row gives the type of a point with no word of its own (lighting, power and meter controllers only)
  ['H4B', 'lighting', 'Lighting'],
  ['Cans', 'lighting', 'Lighting'],
  // decided by the other points of the same rows and their values (WebCTRL model)
  ['Adjustment', 'vav', 'Zone Setpoint Adjust'],
  ['SA0101 West', 'ahu', 'Supply Air Damper Status / State'],
  ['CD1-4 Core Purge', 'ahu', 'Damper Status / State'],
  ['System Return', 'chwp', 'Temperature'],
  ['System Outlet Sensor', 'plumbing', 'Temperature'],
  ['Metric', 'plumbing', 'Meter'],
  ['Message', 'chwp', 'Status / State'],
  ['Calibrate', 'other', 'Command / Request'],
  ['Lead System', 'chwp', 'Status / State'],
  ['Default VVT', 'zone', 'VVT'],
  ['Floor Drain', 'monitoring', 'Leak Detection'],
  ['eruvalvemax', 'plumbing', 'Valve Setpoint / Limit'],
  ['HBC', 'other', 'Lighting'],
  ['point name', 'hwp', 'Spare / Unassigned'],
];
RULES.forEach(([name, cat, words]) => {
  const n = norm(name, cat);
  const i = info(name, cat);
  check(!isUnmapped(name, cat) && n && String(n.categoryKey).startsWith('rule_') && String(n.categoryLabel).indexOf(words) !== -1, `2: ${cat} "${name}" -> ${n ? n.categoryLabel : 'none'} (wants "${words}")`);
  check(n && n.auditRelevant === false && i.notScored === true, `2: ${cat} "${name}" is named but never scored (the audit numbers do not move)`);
});

// ---- 3. a name whose meaning is unknown stays unmapped; the words rules never guess ----
['Qwerty Zxcv', 'Zzyx Plugh'].forEach((name) => check(isUnmapped(name, 'ahu'), `3: ahu "${name}" is not guessed (stays unmapped, for a person to read)`));

// ---- 4. real-data mode: counts only, FAIL on any unmapped point ----
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
if (REAL) {
  const data = JSON.parse(fs.readFileSync(REAL, 'utf8'));
  const cache = new Map();
  let allPoints = 0;
  let allUnmapped = 0;
  let order = 0;
  Object.keys(data)
    .filter((k) => /(^|::)en_eqmatrix_\d+$/.test(k))
    .forEach((k) => {
      let matrix = data[k];
      if (typeof matrix === 'string') matrix = JSON.parse(matrix);
      const rows = (matrix && matrix.rows) || [];
      order++;
      let points = 0;
      let unmapped = 0;
      rows.forEach((row) => {
        const raw = row.pointsRaw;
        const names = raw ? (Array.isArray(raw) ? raw.map((e) => e[0]) : Object.keys(raw)) : Object.keys(row.points || {});
        names.forEach((name) => {
          const key = (row.category || '') + '\u0001' + name;
          let bad = cache.get(key);
          if (bad === undefined) {
            bad = isUnmapped(name, row.category);
            cache.set(key, bad);
          }
          points++;
          if (bad) unmapped++;
        });
      });
      allPoints += points;
      allUnmapped += unmapped;
      console.log(`  matrix ${order}: ${rows.length} rows, ${points} points, ${unmapped} unmapped`);
      check(unmapped === 0, `4: matrix ${order} has no unmapped point (${unmapped} of ${points})`);
    });
  console.log(`  all matrices: ${allPoints} points, ${allUnmapped} unmapped`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
