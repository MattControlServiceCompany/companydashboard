// tools/test-point-specific-labels.js (item de0d49e5, round 9, 2026-12-08): a point never keeps a GENERAL label when a specific rule matches.
// One owner: emSpecificPointLabel (app/equipment-matrix.js). Synthetic names only.
// Real-data mode: env POINT_NAMES_TSV = a tab file "rowType<TAB>name<TAB>label<TAB>valueClass" (local, never committed): for every line whose label is general,
// the rules must return the same label (a changed label means a specific rule matches and the label is stale). Prints counts only.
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
  if (!cond) console.log('FAIL ' + msg);
}
const sandbox = {
  console: { log() {}, warn() {}, info() {}, error() {} },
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
const specific = vm.runInContext('emSpecificPointLabel', sandbox);
const general = vm.runInContext('EM_GENERAL_POINT_LABELS', sandbox);

// [row type, name, value, general label now, expected specific label]
const CASES = [
  ['ahu', 'Supply Static PID / Input', '1.0', 'Proportional-Integral-Derivative Control Object', 'Supply Static PID Input'],
  ['ahu', 'Cooling BACnet PID / PID out', '1.0', 'Proportional-Integral-Derivative Control Object', 'Cooling PID Output'],
  ['ahu', 'Economizer PID', '1.0', 'Proportional-Integral-Derivative Control Object', 'Economizer PID Loop'],
  ['hwp', 'Boiler Firing Rate BACnet PID', '1.0', 'Proportional-Integral-Derivative Control Object', 'Boiler Firing Rate PID Loop'],
  ['ahu', 'Emergency Shutdown Active - BNI', 'Off', 'Fire / Life Safety', 'Emergency Shutdown Status'],
  ['ahu', 'Air Handler 9A Shutdown From Fireman\'s Panel', 'Off', 'Fire / Life Safety', 'Fireman\'s Panel Shutdown Status'],
  ['fire', 'Smoke 2A BV', 'Off', 'Fire / Life Safety', 'Smoke Detector Status'],
  ['ahu', 'Return Air Smoke', 'Off', 'Fire / Life Safety', 'Return Air Smoke Detector Status'],
  ['fire', 'Smoke Evac Fan Status', 'Off', 'Fire / Life Safety', 'Smoke Evacuation Fan Status'],
  ['ahu', 'AHU-3 - Latched Failure', 'Off', 'Alarm / Safety', 'Air Handler Latched Failure Alarm / Fault Flag'],
  ['monitoring', 'Condensate Alarm', 'Off', 'Alarm / Safety', 'Condensate Alarm / Fault Flag'],
  ['chwp', 'Sys 3 Fault Code', '12.0', 'Alarm / Safety', 'System Alarm / Fault Code'],
  ['plumbing', 'Usage This Month Read', '5.0', 'Energy / Consumption Tracking', 'Usage This Month Read'],
  ['meter', 'Usage Yesterday', '5.0', 'Energy / Consumption Tracking', 'Usage Yesterday'],
  ['hwp', 'Hot Water Pump 7 H-O-A', 'Auto', 'Hand-Off-Auto / Manual Control Switch', 'Hot Water Pump Hand-Off-Auto Switch Status'],
  ['ef', 'HOA - Off / Auto', 'Auto', 'Hand-Off-Auto / Manual Control Switch', 'Hand-Off-Auto Switch Status'],
  ['ahu', 'Diagnostic: Outdoor Humidity Sensor Failed', 'Off', 'Diagnostic', 'Outdoor Humidity Sensor Failed Diagnostic'],
  ['ahu', 'Bypass Fan Enable', 'Off', 'Enable / Disable Control', 'Bypass Fan Enable Command'],
  ['plumbing', 'Energy Recovery Pump System Enabled', 'Off', 'Enable / Disable Control', 'Energy Recovery Pump System Enable Status'],
  ['ahu', 'Heating Lockout', 'Off', 'Enable / Disable Control', 'Heating Lockout Status'],
  ['chwp', 'Chiller 5 Evaporator Valve Open', 'Off', 'Chiller Condenser/Evaporator Valve Open/Flow Request', 'Chiller Evaporator Valve Open Status'],
  ['fire', 'Smoke Damper 5 Commanded Open, Status Is Shut', 'Normal', 'Smoke Damper Command/Status Mismatch Alarm Flag', 'Smoke Damper Open Command Mismatch Alarm / Fault Flag'],
  ['ahu', 'Air Handler 8A Auto Command BV', 'Off', 'Air Handler Auto/Manual Mode Command', 'Air Handler Auto Command'],
  ['power', 'Battery Ground Fault', 'Off', 'Power Equipment Alarm / Fault Flag', 'Battery Ground Fault Alarm / Fault Flag'],
  ['chwp', 'Energy Rate - Btu/Hr', '10.0', 'Energy Rate / Total', 'Energy Rate (BTU/Hr)'],
];
CASES.forEach(([row, name, value, general_, expected]) => {
  check(general.indexOf(general_) >= 0, `the starting label "${general_}" is on the general list`);
  check(specific(name, row, general_, value) === expected, `${row} "${name}": specific label "${expected}" (got "${specific(name, row, general_, value)}")`);
});
// Round 9b rules (synthetic names): [row type, name, value, label now, expected label]. The label now need not be general: a name copy and a label that the name contradicts are also corrected.
const CASES_9B = [
  ['ahu', 'RunFor Maximum 3', '0.0', 'Runfor Maximum', 'Run For Maximum'],
  ['chwp', 'xHPSafety', 'Off', 'Xhpsafety', 'High Pressure Safety'],
  ['ahu', 'Evap Fan Status', 'On', 'Evap Fan Status', 'Evaporator Fan Status'],
  ['sensor', 'CDD Today', '1.0', 'Cooling / Heating Degree Days', 'Cooling Degree Days Today'],
  ['ahu', 'Outdoor Humidity Votlage', '1.0', 'Outdoor Humidity Votlage', 'Outdoor Humidity Voltage'],
  ['ahu', 'Overide Command', 'On', 'Overide Command', 'Override Command'],
  ['rtu', 'Safety Shutdown', 'Off', 'Safety Shutdown', 'Safety Shutdown Alarm / Fault Flag'],
  ['ef', 'Fan Status', 'On', 'Supply Fan Status', 'Exhaust Fan Status'],
  ['heater', 'Fan Status', 'On', 'Supply Fan Status', 'Unit Heater Fan Status'],
  ['ahu', 'Alarm Code', '12', 'Alarm / Safety', 'Alarm / Fault Code'],
  ['ahu', 'Alarm Status', 'Off', 'Alarm / Safety', 'Alarm / Fault Flag'],
  ['meter', 'Total kVAh', '1.0', 'Meter Energy', 'Meter Apparent Energy (kVAh)'],
  ['ahu', 'Ambient Temp Setpoint W/ Offset', '1.0', 'Setpoint / Configuration', 'Ambient Temperature Setpoint With Offset'],
  ['ahu', 'Gauge Min', '1.0', 'Power (kW)', 'Gauge Scale Limit'],
  ['ahu', 'Run Enable Signal', 'On', 'Enable / Disable Control', 'Run Enable Command'],
];
CASES_9B.forEach(([row, name, value, now, expected]) => {
  const got = specific(name, row, now, value);
  check(got === expected, `${row} "${name}": "${now}" becomes "${expected}" (got "${got}")`);
  check(specific(name, row, got, value) === got, `${row} "${name}": the rule is idempotent on its own output`);
});
// The shutdown family keeps a Status label (Manager decision 3); only the bare safety shutdown is an alarm flag.
check(/Status$/.test(specific('Emergency Shutdown Active - BNI', 'ahu', 'Fire / Life Safety', 'Off')), 'the shutdown family keeps a Status label');
// A merged label is split by the name: Entering and Leaving are two points.
check(specific('Condenser Entering Water Temperature', 'chwp', 'Condenser Entering/Leaving Water Temperature', '80.0') === 'Condenser Entering Water Temperature', 'entering side of a merged label');
check(specific('Condenser Leaving Water Temperature', 'chwp', 'Condenser Entering/Leaving Water Temperature', '90.0') === 'Condenser Leaving Water Temperature', 'leaving side of a merged label');
// Odd values keep their label and get the review flag (never rejected): negative amps, a gas level in a temperature unit, humidity of -99.
const checkLabel = vm.runInContext('emCheckPointLabel', sandbox);
const codes = (name, row, value) => checkLabel(name, row, value).map((issue) => issue.code);
check(codes('Return Air Humidity', 'ahu', '-99').indexOf('valueFault') >= 0, 'humidity of -99 gets the value-fault flag');
check(codes('Exhaust Fan Amperage', 'ahu', '-0.01').indexOf('negativeReview') >= 0, 'negative amps get the review flag');
check(codes('Return Air Humidity', 'ahu', '55.0').indexOf('valueFault') < 0, 'a normal humidity gets no flag');
// A specific label is never replaced; a general label with no rule match stays.
check(specific('Supply Air Temperature', 'ahu', 'Supply Air Temperature', '55.0') === 'Supply Air Temperature', 'a specific label is not changed');
check(specific('Valid Test Point', 'chwp', 'Generic Test / Valid Point', '1.0') === 'Generic Test / Valid Point', 'a name with no quantity or role keeps the general label');
check(specific('Bypass Fan Enable', 'ahu', 'Bypass Fan Enable Command', 'Off') === 'Bypass Fan Enable Command', 'rules are idempotent on their own output');
// The panel and the rules agree: a name that is not in the agreed table gets the specific type, not "Fire / Life Safety".
const panel = vm.runInContext('emPointPanelInfo', sandbox);
check(/Smoke Detector Status/.test(panel('Smoke 9Z BV', 'fire', 'Off').baseLabel), 'emPointPanelInfo gives a smoke detector point the specific type');
// No general label ends with a name that a rule fixes: every general label is a real label string.
check(general.length > 100 && general.every((label) => typeof label === 'string' && label.length > 3), 'the general list is a list of label strings');

if (process.env.POINT_NAMES_TSV) {
  const lines = fs.readFileSync(process.env.POINT_NAMES_TSV, 'utf8').split('\n').slice(1).filter(Boolean);
  let generalSeen = 0;
  let stale = 0;
  lines.forEach((line) => {
    const [row, name, label, valueClass] = line.replace(/\r$/, '').split('\t');
    if (general.indexOf(label) < 0) return;
    generalSeen++;
    const value = valueClass === 'numeric' ? '1.0' : valueClass === 'state' ? 'On' : '';
    if (specific(name, row, label, value) !== label) stale++;
  });
  console.log(`real-data mode: ${generalSeen} points on a general label, ${stale} where a specific rule matches`);
  check(stale === 0, 'no point on a general label where a specific rule matches');
}
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
