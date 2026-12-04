// tools/test-point-alias-gaps-2026-12-04.js: point mapping alias gaps and role vetoes (2026-12-04). SYNTHETIC point names only.
// 1 alias gaps (electric reheat output, own supply temperature, schedule), 2 alarm flags are not readings,
// 3 command and feedback roles, 4 setpoints are not readings, 5 existing mappings that must not move.
// Run: node tools/test-point-alias-gaps-2026-12-04.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.join(__dirname, '..');
let passed = 0, failed = 0;
function check(c, m) { if (c) { passed++; console.log('PASS ' + m); } else { failed++; console.log('FAIL ' + m); } }
const sandbox = {
  console, window: {}, document: undefined, sget: (k, fb) => fb, sset: () => Promise.resolve(),
  DB: { get() {}, set() {}, isReady: () => true }, getUDBldgs: () => [],
  getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }), showToast() {},
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8'), sandbox, { filename: 'app/equipment-matrix.js' });
const norm = (n, e) => sandbox.emNormalizePoint(n, e);
const key = (n, e) => { const m = norm(n, e); return m ? m.categoryKey : null; };
const col = (n, e) => sandbox.emMapPointToColumn(n, undefined, e);
const scored = (n, e) => { const m = norm(n, e); return !!(m && m.auditRelevant); };
function unit(category, names, id) {
  const pointsRaw = {};
  names.forEach((n) => (pointsRaw[n] = '1'));
  return { id: id, category: category, points: pointsRaw, pointsRaw: pointsRaw };
}
function state(category, names, k) {
  const c = sandbox.emComputeCompliance(unit(category, names, 'g-' + category + '-' + names.join('|') + '-' + k), {}, null);
  if (c.coveredPoints.some((p) => p.categoryKey === k)) return 'covered';
  if (c.missingPoints.some((p) => p.categoryKey === k)) return 'missing';
  return 'other';
}

// ---- 1. alias gaps ----
['vav', 'fpb'].forEach((e) => {
  check(key('Heating SCR', e) === 'electricReheatOutput', '1a: ' + e + ' "Heating SCR" -> electricReheatOutput (the electric reheat output, not the hot water valve)');
  check(!scored('Heating SCR', e), '1a: ' + e + ' electricReheatOutput is not scored');
  check(state(e, ['Heating SCR'], 'reheatValve') !== 'covered', '1a: ' + e + ' "Heating SCR" does not cover the hot water reheat valve key');
});
check(key('Heating SCR Alarm', 'vav') !== 'electricReheatOutput' && key('Heating SCR Alarm', 'vav') !== 'reheatValve', '1a: "Heating SCR Alarm" is not the reheat output');
['Supply Temperature', 'Supply Air Temperature', 'Supply Air Temperature ANI', 'Supply Air Temp'].forEach((n) => {
  check(key(n, 'fcu') === 'fcuSupplyTemp', '1b: fcu "' + n + '" -> fcuSupplyTemp');
});
check(!scored('Supply Air Temperature', 'fcu'), '1b: fcuSupplyTemp is not scored (no audit key for a fan coil supply temperature)');
check(col('Supply Air Temperature', 'fcu') == null, '1b: fcu "Supply Air Temperature" has no column');
['Supply Temperature', 'Supply Air Temperature', 'Supply Air Temperature ANI'].forEach((n) => {
  check(key(n, 'ddvav') === 'ddvavSupplyTemp', '1b: ddvav "' + n + '" -> ddvavSupplyTemp');
  check(!scored(n, 'ddvav'), '1b: ddvav "' + n + '" is not scored');
});
check(key('Air Source Supply Temp', 'fcu') !== 'fcuSupplyTemp', '1c: fcu "Air Source Supply Temp" is not the fan coil own supply temperature');
['fcu', 'vav', 'fpb', 'ddvav'].forEach((e) => {
  check(col('Air Source Supply Temp', e) === 'airSourceSupplyTemp', '1c: ' + e + ' "Air Source Supply Temp" -> column airSourceSupplyTemp (the AHU copy)');
});
check(key('Air Source Supply Temp', 'vav') === 'ahuSAT' && key('Supply Temperature', 'vav') === 'dat', '1c: vav keeps ahuSAT for the AHU copy and dat for its own supply temperature');
['ahu', 'rtu', 'doas', 'mau', 'hwp', 'chwp'].forEach((e) => {
  check(key('Schedule', e) === 'scheduleObject', '1d: ' + e + ' "Schedule" -> scheduleObject');
  check(key('schedule', e) === 'scheduleObject', '1d: ' + e + ' "schedule" -> scheduleObject');
  check(!scored('Schedule', e), '1d: ' + e + ' scheduleObject is not scored');
});
check(key('Schedule', 'ef') === 'schedule' && scored('Schedule', 'ef'), '1d: ef "Schedule" keeps its audit key schedule');
check(key('Schedule Override Time', 'ahu') !== 'scheduleObject', '1d: only the bare "Schedule" name is the schedule object');
check(key('Heat Source Mode', 'vav') === 'hwPlantStatus', '1e: vav "Heat Source Mode" keeps hwPlantStatus');
['fpb', 'fcu', 'heater', 'ddvav'].forEach((e) => {
  check(key('Heat Source Mode', e) === 'hvacSubObject', '1e: ' + e + ' "Heat Source Mode" stays unmapped (no key for it on this type)');
});

// ---- 2. alarm flags are not readings ----
const alarmNames = [
  ['Primary Outside Air Temperature Sensor Invalid', 'sensor', 'outdoorAirTemp'],
  ['Secondary Outside Air Temperature Sensor Invalid', 'sensor', 'outdoorAirTemp'],
  ['Primary Outside Air Temperature Sensor Invalid', 'ahu', 'outdoorAirTemp'],
  ['Low Primary Air Flow', 'vav', 'dischargeAirflow'],
  ['High Primary Air Flow', 'vav', 'dischargeAirflow'],
  ['High Chilled Water Supply Temperature', 'chwp', 'chwSupplyTemp'],
  ['Low Chilled Water Supply Temperature', 'chwp', 'chwSupplyTemp'],
  ['Supply Fan Positive Duct Static Safety', 'ahu', 'ductStaticPressure'],
  ['Supply Fan Negative Duct Static Safety', 'ahu', 'ductStaticPressure'],
  ['Low Zone Humidity', 'ahu', 'zoneHumidity'],
  ['High Zone Humidity', 'rtu', 'zoneHumidity'],
  ['High Zone Humidity', 'fcu', 'zoneHumidity'],
  ['High Zone Humidity', 'zone', 'zoneHumidity'],
  ['Low Outdoor Airflow', 'ahu', 'oaAirflow'],
];
alarmNames.forEach(([n, e, c]) => {
  check(col(n, e) !== c && col(n, e) == null, '2: ' + e + ' "' + n + '" has no reading column (got ' + col(n, e) + ')');
  const m = norm(n, e);
  check(!(m && m.auditRelevant), '2: ' + e + ' "' + n + '" is not scored (got ' + (m && m.categoryKey) + ')');
  check(!(m && /^(ahuZoneHumidity|ahuAirflow|dsp|chwst|zoneHumidity|oat|discFlow)$/.test(m.categoryKey)), '2: ' + e + ' "' + n + '" is not a reading category (got ' + (m && m.categoryKey) + ')');
});
check(key('Low Preheat Air Temperature Warning 1', 'ahu') !== 'preheatAirTemp', '2: "Low Preheat Air Temperature Warning 1" is not preheatAirTemp');
check(key('Zone Humidity', 'ahu') === 'ahuZoneHumidity', '2: ahu "Zone Humidity" keeps the zone humidity monitor');
check(key('Supply Fan Duct Static Pressure', 'ahu') === 'dsp', '2: a real duct static pressure still maps to dsp');
check(key('Chilled Water Supply Temperature', 'chwp') === 'chwst', '2: a real chilled water supply temperature still maps to chwst');
check(col('Outside Air Temperature', 'sensor') === 'outdoorAirTemp', '2: a real outside air temperature still maps to its column');
check(col('Air Flow', 'vav') === 'dischargeAirflow', '2: a real vav air flow still maps to its column');
// alarm categories keep their alarm names
check(key('Low Zone Temperature', 'vav') === 'zoneTempAlarm', '2: "Low Zone Temperature" stays zoneTempAlarm');
check(key('Low Limit Safety (Auto Reset)', 'ahu') === 'freezeStat', '2: "Low Limit Safety (Auto Reset)" stays freezeStat (a freeze protection status)');
check(key('High Filter Pressure Drop', 'ahu') === 'filterStatus', '2: "High Filter Pressure Drop" stays filterStatus');
// the limit helper
['Sensor Invalid', 'Primary Outside Air Temperature Sensor Invalid', 'Supply Fan Positive Duct Static Safety', 'Low Outdoor Airflow', 'CP Low Limit Run'].forEach((n) => {
  check(sandbox.emIsLimitName(n) === true, '2: emIsLimitName("' + n + '")');
});
['Supply Air Temperature', 'Outside Air Damper Position', 'Safe Mode Status'].forEach((n) => {
  check(sandbox.emIsLimitName(n) === false, '2: emIsLimitName("' + n + '") is false');
});
// unit level: an alarm flag does not cover the reading key; a real reading does
check(state('ahu', ['Supply Fan Positive Duct Static Safety'], 'dsp') === 'missing', '2: unit ahu with only a duct static safety flag -> dsp missing');
check(state('ahu', ['Supply Fan Positive Duct Static Safety', 'Supply Fan Duct Static Pressure'], 'dsp') === 'covered', '2: duct static safety flag plus a real duct static -> dsp covered');
check(state('chwp', ['High Chilled Water Supply Temperature', 'Low Chilled Water Supply Temperature'], 'chwst') === 'missing', '2: unit chwp with only supply temperature alarms -> chwst missing');
check(state('ahu', ['Primary Outside Air Temperature Sensor Invalid'], 'oat') === 'missing', '2: unit ahu with only an outside air sensor invalid flag -> oat missing');

// ---- 3. command and feedback roles ----
check(col('Net Outside Air Temp Cmd', 'rtu') !== 'outdoorAirTemp' && key('Net Outside Air Temp Cmd', 'rtu') !== 'oat', '3: "Net Outside Air Temp Cmd" is not the outdoor air temperature (rtu)');
check(col('Net Outside Air Humidity Cmd', 'rtu') !== 'oaRelativeHumidity', '3: "Net Outside Air Humidity Cmd" is not the outside air humidity column');
check(state('rtu', ['Net Outside Air Temp Cmd'], 'oat') === 'missing', '3: unit rtu with only "Net Outside Air Temp Cmd" -> oat missing');
check(key('Fan Speed Command ANO', 'fcu') !== 'fanStatus', '3: fcu "Fan Speed Command ANO" is not Fan Status');
check(state('fcu', ['Fan Speed Command ANO'], 'fanStatus') !== 'covered', '3: unit fcu with only a fan speed command does not cover fanStatus');
check(key('Fan Status', 'fcu') === 'fanStatus', '3: fcu "Fan Status" is still Fan Status');
check(key('Economizer Damper Feedback', 'ahu') !== 'oaDampCmd', '3: "Economizer Damper Feedback" is not the damper command');
check(key('Outside Air Bypass Damper Feedback', 'ahu') !== 'oaDampCmd', '3: "Outside Air Bypass Damper Feedback" is not the damper command');
check(state('ahu', ['Economizer Damper Feedback'], 'oaDampCmd') === 'missing', '3: unit ahu with only a damper feedback -> oaDampCmd missing');
check(state('ahu', ['Economizer Damper Feedback', 'Outside Air Damper Position Command'], 'oaDampCmd') === 'covered', '3: damper feedback plus a command -> oaDampCmd covered');
check(key('Economizer Damper', 'ahu') === 'oaDampCmd', '3: "Economizer Damper" keeps the damper position');
['Boiler Isolation Valve Enable', 'Boiler 1 Isolation Valve Enable', 'Boiler 2 Isolation Valve Enable'].forEach((n) => {
  check(key(n, 'hwp') === 'hwIsoValveCmd', '3: hwp "' + n + '" -> hwIsoValveCmd (the command), not the valve status or the boiler enable');
});
check(key('Boiler 1 Isolation Valve Enable', 'plumbing') !== 'hwIsoValve', '3: plumbing "Boiler 1 Isolation Valve Enable" is not the valve status');

// ---- 4. setpoints are not readings ----
const setpoints = [
  ['Building Static PID / Setpoint', 'ahu', 'bldgPressure'],
  ['Building Static Pressure Setpoint', 'rtu', 'bldgPressure'],
  ['Economizer OA Temperature Setpoint', 'rtu', 'oat'],
  ['Effective Supply Air Temp Set Point', 'rtu', 'sat'],
  ['Supply Air Temperature Setpoint ANI', 'rtu', 'sat'],
  ['Supply Static Pressure Set Point Cmd', 'rtu', 'dsp'],
  ['Humidity Set Point To Liebert', 'fcu', 'zoneHumidity'],
  ['Exhaust Air FPM Set Point - Fan 1', 'ahu', 'ahuAirflow'],
  ['Return Air Humidity PID / Setpoint', 'ahu', 'rah'],
  ['Active Discharge Temp Setpoint', 'mau', 'sat'],
];
setpoints.forEach(([n, e, c]) => {
  check(key(n, e) !== c, '4: ' + e + ' "' + n + '" is not ' + c + ' (got ' + key(n, e) + ')');
  check(!/^(oat|sat|dsp|bldgPressure|zoneHumidity|ahuAirflow|rah)$/.test(String(key(n, e))), '4: ' + e + ' "' + n + '" is not any reading category (got ' + key(n, e) + ')');
  check(col(n, e) == null || /setpoint/i.test(sandbox.emColLabel ? sandbox.emColLabel(col(n, e)) : ''), '4: ' + e + ' "' + n + '" has no reading column (got ' + col(n, e) + ')');
});
check(state('ahu', ['Building Static PID / Setpoint'], 'bldgPressure') !== 'covered', '4: unit ahu with only a building static setpoint does not cover bldgPressure');
check(state('rtu', ['Supply Air Temperature Setpoint'], 'sat') === 'missing', '4: unit rtu with only a supply air temperature setpoint -> sat missing');
check(state('rtu', ['Supply Air Temperature Setpoint', 'Supply Air Temperature'], 'sat') === 'covered', '4: setpoint plus a real supply air temperature -> sat covered');
check(key('Economizer OA Temperature Setpoint', 'rtu') === 'econSp', '4: the economizer setpoint goes to the existing econSp key');
check(key('Supply Fan Duct Static Pressure Setpoint ANO', 'doas') === 'dspSp', '4: a duct static setpoint goes to the existing duct static setpoint key');
check(key('Chilled Water Loop DP Set Point', 'chwp') !== 'chwSetpoint', '4: a loop differential pressure setpoint is not the chilled water supply temperature setpoint');
check(key('Chilled Water Set Point', 'chwp') === 'chwSetpoint', '4: "Chilled Water Set Point" is still chwSetpoint');
// setpoint columns keep their own reading-free labels
check(col('Zone Cooling Setpoint', 'vav') === 'zoneCoolSetpoint', '4: a zone cooling setpoint still maps to its setpoint column');
check(key('Supply Air Temperature', 'rtu') === 'sat' && key('Duct Static Pressure', 'ahu') === 'dsp', '4: the readings still map to sat and dsp');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
