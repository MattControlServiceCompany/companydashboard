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
].forEach(([name, cat, kind]) => {
  const i = info(name, cat);
  check(i.kind === kind && !String(i.categoryKey).startsWith('rule_'), `1: ${cat} "${name}" keeps its own type (${kind}), not a words rule`);
});

// ---- 2. each words rule, synthetic names: [name, row category, sample value or null, exact expected label] ----
// The value decides limit vs flag: a number is a limit, a state word (Normal, Off, Active) is a flag.
const RULES = [
  ['Low Supply Water Temperature', 'plumbing', '125.0', 'Supply Water Temperature Alarm Limit'],
  ['Low Supply Water Temperature', 'plumbing', 'Normal', 'Supply Water Temperature Alarm / Fault Flag'],
  ['High Zone Humidity', 'ahu', '70.0', 'Zone Humidity Alarm Limit'],
  ['High Zone Humidity', 'ahu', 'Active', 'Zone Humidity Alarm / Fault Flag'],
  ['Module 1 Warning', 'chwp', '0.0', 'Module Alarm / Fault Flag'],
  ['Mixing Valve Failed To Open', 'plumbing', 'Normal', 'Valve Alarm / Fault Flag'],
  ['Runtime Hours Exceeded', 'ahu', 'Normal', null],
  ['Hot Water Pump 1 VFD Signal', 'hwp', '47.1 %', 'Hot Water Pump Signal'],
  ['Exhaust Fan Cmd (From Unit)', 'rtu', 'Off', 'Exhaust Fan Command / Request'],
  ['CO2 Maximum 1', 'ahu', '632.0', 'CO2 Setpoint / Limit'],
  ['Chilled Water SP', 'chwp', '45.0', 'Chilled Water Setpoint / Limit'],
  ['Chilled Water Pump 3 Online', 'chwp', 'On', 'Chilled Water Pump Status / State'],
  ['Exhaust Fan 3 CFM', 'ef', '2932.0', 'Exhaust Fan Airflow'],
  ['Pump 3 VFD Voltage', 'hwp', '0.0 V', 'Pump Voltage'],
  ['Unit Heater 1 Amperage', 'heater', '0.0 A', 'Heating Current (Amps)'],
  ['Zone CO2 AV', 'vrf', '459.0', 'Zone CO2'],
  ['BSDP X 1000', 'other', '-0.76', 'Building Static Pressure'],
  ['future_3', 'lighting', null, 'Spare / Unassigned'],
  ['Spare 2', 'chwp', '0.0', 'Spare / Unassigned'],
  ['Adjustment', 'vav', '0.0', 'Zone Setpoint Adjust'],
  ['SA0101 West', 'ahu', 'Open', 'Supply Air Damper Status / State'],
  ['System Return', 'chwp', '47.68', 'Chilled Water Return Temperature'],
  ['Supply Temperature', 'plumbing', '141.4 F', 'Supply Water Temperature'],
  ['Output Speed', 'controls', '878.0', 'Drive Output Speed'],
  ['kVARh System Total', 'meter', '14349.08', 'Meter Reactive Energy (kVARh)'],
  ['Maximum Demand', 'meter', '97.4 kW', 'Meter Power / Energy'],
  ['Filter Status BNI', 'ahu', 'Off', null],
  ['point name', 'hwp', 'On', 'Spare / Unassigned'],
  // 2026-12-25: names of a new project that had no type (drives behind an equipment tag, water loops, shutdown inputs, enable commands, a misspelled word)
  ['CHWP-3 Drive Ready', 'chwp', 'Ready', 'Drive Ready Status'],
  ['CWP-12 Drive Torque', 'plumbing', '23.4 %', 'VFD Torque'],
  ['HWP-1 Drive System Not Communicating', 'plumbing', 'Normal', 'Drive Communication Alarm / Fault Flag'],
  ['Area B Loop DP', 'chwp', '16.1 psi', 'Chilled Water Differential Pressure'],
  ['Area B Loop DP', 'other', '11.5 in H2O', 'Differential Pressure'],
  ['HX-2 Chilled Water Valve Shut', 'chwp', 'Shut', 'Heat Exchanger Valve Status / State'],
  ['HVAC Shutdown 4', 'other', 'Off', 'HVAC Shutdown Status / State'],
  ['Heat Wheel Enable', 'rtu', 'On', 'Energy Recovery Wheel Enable Command'],
  ['Heat Enable', 'rtu', 'Off', 'Heat Enable Command'],
  ['Basebaord Heat', 'vav', 'Off', 'Baseboard Heat Status / State'],
  ['VAV-B12 (Output 1)', 'vav', 'Off', 'Linked VAV Box Status / State'],
  ['Not Used', 'ef', 'Off', 'Spare / Unassigned'],
  ['Effective Occupancy', 'rtu', '1.0', 'Effective Occupancy Status / State'],
  ['Meter Input Scaling', 'meter', 'scf', 'Meter Scaling Setting'],
  // the reason why an air handler runs; it had a type on a fan coil row only, and the page makes some fan coil rows an air handler from their points
  ['AirRunSource', 'ahu', 'Air Source Requested To Run', 'Air Handler Run Source Status / State'],
  // the same for an outdoor unit (stored as a fan coil), a smoke damper unit (stored as an air handler) and a chiller plant (stored as other)
  ['Electric Power ANI', 'vrf', '0.7', 'Electric Power'],
  ['SZ3 Dmprs OK BV', 'fire', 'Off', 'Smoke Damper Status / State'],
  ['Tower Makeup Water Valve', 'chwp', 'Off', 'Makeup Water Valve Command'],
  // 2026-12-29: points that a WebCTRL backup adds to a row, and points of rows that got their right type (an energy recovery unit stored as an air handler)
  ['Mode Command', 'vav', '', 'Mode Command'],
  ['Equipment Out of Service', 'vav', '', 'Equipment Out of Service Alarm / Fault Flag'],
  ['Garage Door Contact {door1_bv}', 'heater', '', 'Garage Door Contact Status / State'],
  ['Reheat Valve', 'erv', '0.0 V', 'Reheat Valve Position'],
  ['Preheat Valve', 'erv', '0.0 V', 'Preheat Valve Position'],
  ['Heat Enable', 'rhc', 'Off', 'Heating Enable Command'],
  ['Mod Gas Furnace Output', 'mau', '0.0', 'Modulating Gas Furnace Output'],
];
RULES.forEach(([name, cat, val, label]) => {
  const n = vm.runInContext('emNormalizePoint', sandbox)(name, cat, val === null ? undefined : val);
  const i = vm.runInContext('emPointPanelInfo', sandbox)(name, cat, val === null ? undefined : val);
  if (label === null) {
    check(!isUnmapped(name, cat) && !!n, `2: ${cat} "${name}" is typed (${n ? n.categoryLabel : 'none'})`);
    return;
  }
  check(!i.isOther && n && n.categoryLabel === label, `2: ${cat} "${name}" = ${val} -> ${n ? n.categoryLabel : 'none'} (wants "${label}")`);
  check(n && n.auditRelevant === false && i.notScored === true, `2: ${cat} "${name}" is named but never scored (the audit numbers do not move)`);
});
// Runtime Hours Exceeded and a Status-Is mismatch are alarm flags (never energy or status); a BNI suffix never makes a point BACnet.
check(/Alarm/.test(String(info('Runtime Hours Exceeded', 'ahu').label)), '2: "Runtime Hours Exceeded" is an alarm flag, not energy');
check(!/BACnet/i.test(String(info('Filter Status BNI', 'ahu').label)), '2: "Filter Status BNI" is typed by its words, not by the BNI suffix');

// ---- 3. a made-up name NEVER gets a type (Matt 2026-12-08 criterion 1). 30 nonsense names on 7 row types. ----
// "Xylophone Level" and "Zork Enable" were typed by older rules (x-prefix chiller variable, bare enable word); both rules now need evidence, so they are in the list.
const NONSENSE = ['Qwerty Zxcv', 'Zzyx Plugh', 'Foo Bar Baz', 'Blorp', 'Snarf 12', 'Banana Stand', 'Hello World', 'Alpha Bravo', 'Mr Whiskers Cat', 'Random Thing 7', 'Glorp On', 'Wibble Count', 'Frobnicate', 'Lunch Menu', 'Coffee Maker', 'Parking Lot Gate', 'Door Count', 'Sales Rate', 'Tuesday Notes', 'Pizza Order', 'My Favorite Color', 'Test Name 9', 'Jenkins Build', 'Gopher Sound', 'Orange Tree Height', 'Limit Break', 'Plant A', 'Hours Worked', 'Ct Scan Room', 'Light Rail', 'Xylophone Level', 'Zork Enable', 'Sloth Speed', 'Quokka Wrangler', 'Velvet Hammer', 'Zebra Crossing 4', 'Tango Foxtrot', 'Marmalade Jar', 'Purple Monkey', 'Dingus', 'Flibber Jibbet', 'Sunday Brunch', 'Noodle Soup 3', 'Gizmo Gadget', 'Thunder Cat', 'Biscuit Count', 'Hammock Time', 'Lemon Squeezy', 'Orbit Sprocket', 'Wombat Lane', 'Cactus Juice', 'Fizzbuzz', 'Pickle Barrel', 'Moonbeam', 'Jazz Hands', 'Turnip Price', 'Yodel Level', 'Kazoo Band', 'Pancake Flip', 'Walrus Voice', 'Igloo Door', 'Ninja Star', 'Sparkle Pony', 'Trombone', 'Cobweb', 'Banjo Pick', 'Muffin Top', 'Dragon Egg', 'Pretzel Twist', 'Rubber Duck', 'Galaxy Quest', 'Taco Tuesday'];
const NONSENSE_ROWS = ['ahu', 'vav', 'chwp', 'other', 'lighting', 'meter', 'power', 'hwp'];
let typedNonsense = 0;
NONSENSE.forEach((name) => NONSENSE_ROWS.forEach((cat) => { if (!isUnmapped(name, cat)) { typedNonsense++; console.log('  typed nonsense: ' + cat + ' "' + name + '" -> ' + info(name, cat).label); } }));
check(typedNonsense === 0, `3: no made-up name gets a type (${typedNonsense} of ${NONSENSE.length * NONSENSE_ROWS.length} typed)`);
// Short tokens inside other words never fire.
['Marathon Ma', 'Mama Sa', 'Cheese 4 Count', 'Church 2 Heat', 'Sunday Sf', 'Stack Of Papers', 'Drive Thru Lane', 'Scr Heat Map'].forEach((name) => check(isUnmapped(name, 'ahu') || !/Cooling Tower|Heat Exchanger|Condenser|Supply Fan/.test(String(info(name, 'ahu').label)), `3: ahu "${name}" is not typed by a token inside another word`));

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
      // The rows as the page shows them: emLoadMatrix can give a row another equipment type than the stored one (it reads the name and the points).
      const projId = k.replace(/^.*en_eqmatrix_/, '');
      sandbox.sget = (key, fallback) => (key === 'en_eqmatrix_' + projId ? matrix : fallback);
      const rows = vm.runInContext('emLoadMatrix', sandbox)(projId).rows || [];
      const stored = (matrix && matrix.rows) || [];
      const moved = rows.filter((row, index) => stored[index] && row.category !== stored[index].category).length;
      check(rows.length === stored.length, `4: matrix ${order + 1} is read with the load step of the page (${rows.length} rows, ${moved} with another equipment type than the stored one)`);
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
