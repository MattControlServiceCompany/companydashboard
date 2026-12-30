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
check(norm('Heat Source Mode', 'vav').categoryLabel === 'Heat Source Status' && norm('Heat Source Mode', 'ahu').categoryLabel === 'Heat Source Status' && norm('Heat Source Mode', 'rtu').categoryLabel === 'Heat Source Status', '1e: "Heat Source Mode" is one type, Heat Source Status, on vav, ahu and rtu (second review, 2026-12-08)');
['fpb', 'fcu', 'heater', 'ddvav'].forEach((e) => {
  // 2026-12-08: no audit key on these types, but no point stays unmapped. The mode of the heat source is a heating status: the words rule gives it a named type that is not scored.
  check(norm('Heat Source Mode', e).categoryLabel === norm('Heat Source Mode', 'ahu').categoryLabel && !norm('Heat Source Mode', e).auditRelevant, '1e: ' + e + ' "Heat Source Mode" has the same named type as on the ahu (the air source mode), not scored (no audit key on this type)');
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

// ---- 6. second round (2026-12-04): names that were unmapped or on the wrong key ----
check(key('System Supply', 'chwp') === 'chwst', '6.1: "System Supply" on a chilled water plant is chwst');
check(state('chwp', ['System Supply'], 'chwst') === 'covered', '6.1: a chilled water plant with "System Supply" covers chwst');
check(key('System Supply', 'hwp') === 'hwst', '6.1: "System Supply" on a hot water plant is still hwst');
check(key('System Supply Sensor Error', 'chwp') !== 'chwst', '6.1: "System Supply Sensor Error" on a chilled water plant is not chwst');
check(sandbox.emSubjectForCategory({ measure: 'temperature', subject: 'hwSupply' }, 'chwp', 'System Supply') === 'chwSupply', '6.1: emSubjectForCategory gives chwSupply for System Supply on chwp');
check(sandbox.emSubjectForCategory({ measure: 'temperature', subject: 'hwSupply' }, 'chwp', 'Hot Water Supply Temperature') === 'hwSupply', '6.1: another hot water name on chwp keeps hwSupply');
check(key('Boiler 1 Isolation Valve Status', 'hwp') === 'hwIsoValve', '6.2: a boiler isolation valve status on hwp is hwIsoValve');
check(key('Boiler 1 Status', 'hwp') === 'boilerStatus', '6.2: "Boiler 1 Status" is still boilerStatus');
check(key('Heating Water Differential Pressure Set Point AV', 'other') !== 'htgSP', '6.3: a heating water differential pressure setpoint is not the zone heating setpoint');
check(key('Heating Water Differential Pressure Set Point AV', 'vav') !== 'htgSP' && key('Chilled Water Differential Pressure Set Point AV', 'ahu') !== 'coolSP', '6.3: same for vav and the cooling side');
check(key('Heating Setpoint', 'vav') === 'htgSP', '6.3: "Heating Setpoint" is still htgSP');
['ahu', 'rtu'].forEach((e) => {
  check(key('Preheat Valve Low Limit GPM', e) !== 'htgValve' && !scored('Preheat Valve Low Limit GPM', e), '6.4: ' + e + ' "Preheat Valve Low Limit GPM" is not the heating coil valve and not scored');
  check(key('Cooling Valve Low Limit GPM', e) !== 'clgValve', '6.4: ' + e + ' "Cooling Valve Low Limit GPM" is not the cooling coil valve');
  check(key('Preheat Valve', e) === 'htgValve', '6.4: ' + e + ' "Preheat Valve" is still the heating coil valve');
});
['ct', 'hwp', 'meter', 'power', 'plumbing'].forEach((e) => {
  check(/Alarm \/ Fault Flag$/.test(norm('High Meter Demand Level', e).categoryLabel) && !scored('High Meter Demand Level', e), '6.5: ' + e + ' "High Meter Demand Level" is an alarm flag, not Demand Level');
});
check(key('Demand Level 1', 'ct') === 'demandLevel', '6.5: "Demand Level 1" is still demandLevel');
check(key('Cool SpAdj', 'rtu') === 'coolAdj' && key('Heat SpAdj', 'rtu') === 'htgAdj', '6.6: Cool SpAdj and Heat SpAdj on rtu are the setpoint adjust keys');
check(key('Cool SpAdj', 'ahu') === 'coolAdj' && key('Heat SpAdj', 'ahu') === 'htgAdj', '6.6: same on ahu');
check(key('Return Humidity', 'ahu') === 'rhReturn' && key('Return Humidity', 'doas') === 'rhReturn', '6.6: "Return Humidity" on ahu and doas is rhReturn');
check(key('Return Humidity Set Point', 'ahu') !== 'rhReturn', '6.6: a return humidity setpoint is not rhReturn');
check(key('Occupied Cool SP', 'vav') === 'coolSP' && key('Occupied Heat SP', 'vav') === 'htgSP', '6.6: Occupied Cool SP and Occupied Heat SP on vav are the zone setpoints');
check(key('Unoccupied Cool SP', 'vav') !== 'coolSP', '6.6: "Unoccupied Cool SP" is not the occupied zone setpoint');
check(key('Exhaust Air Damper', 'ahu') === 'reliefDamp', '6.6: "Exhaust Air Damper" on ahu is reliefDamp');
check(key('Exhaust Air Damper Not At Commanded Position', 'ahu') !== 'reliefDamp', '6.6: the not-at-commanded alarm is not reliefDamp');
['furnace', 'doas', 'rtu', 'ahu'].forEach((e) => {
  check(col('Air Source Supply', e) === 'airSourceSupplyTemp', '6.6: ' + e + ' "Air Source Supply" is the air source supply temperature column');
  check(!scored('Air Source Supply', e) || key('Air Source Supply', e) === 'ahuSourceMode', '6.6: ' + e + ' "Air Source Supply" does not count as the unit own supply air temperature');
});
check(key('Air Source Supply', 'furnace') !== 'sat' && key('Air Source Supply', 'doas') !== 'sat', '6.6: "Air Source Supply" is never the unit own supply air temperature sat');
check(norm('Local Override Initiated', 'fpb').categoryLabel === 'Local Override Status / State' && norm('Local Override Initiated', 'vav').categoryLabel === 'Local Override Status / State', '6.7: Local Override Initiated has one type (Local Override Status / State) on fpb and vav');
check(!scored('Local Override Initiated', 'fpb'), '6.7: Local Override Initiated on fpb is not scored');
check(key('Outside Air Damper Feedback', 'ahu') !== 'oaDampCmd', '6.8: a damper feedback is not the outside air damper command');
check(key('Economizer Damper', 'ahu') === 'oaDampCmd', '6.8: "Economizer Damper" is still the outside air damper command');

// ---- 7. secondary chilled water pump points are not primary pump points (2026-12-04) ----
check(key('Secondary CHW Pump 1 VFD Enable', 'chwp') === 'schwpEnable', '7: "Secondary CHW Pump 1 VFD Enable" is schwpEnable');
check(key('Secondary CHW Pump 1 VFD Status', 'chwp') === 'schwpStatus', '7: "Secondary CHW Pump 1 VFD Status" is schwpStatus');
check(key('Secondary CHW Pump 1 Speed', 'chwp') === 'schwpSpeed', '7: "Secondary CHW Pump 1 Speed" is schwpSpeed');
check(key('Secondary Chilled Water Pump 5 Status', 'chwp') === 'schwpStatus', '7: "Secondary Chilled Water Pump 5 Status" is schwpStatus');
check(key('Primary Chilled Water Pump 1 Status', 'chwp') === 'pchwpStatus' && key('Chilled Water Pump 1 Enable', 'chwp') === 'pchwpEnable', '7: primary pump names stay pchwpStatus and pchwpEnable');
check(key('Chilled Water Pump 1 Speed', 'chwp') === 'schwpSpeed', '7: a plain "Chilled Water Pump 1 Speed" stays the pump speed of the differential pressure reset (schwpSpeed): removing it raised a false opportunity');
const secondaryNames = ['Secondary CHW Pump 1 VFD Enable', 'Secondary CHW Pump 1 VFD Status', 'Secondary CHW Pump 1 Speed'];
['schwpEnable', 'schwpStatus', 'schwpSpeed'].forEach((k) => check(state('chwp', secondaryNames, k) === 'covered', '7: a plant with secondary pump points covers ' + k));
check(state('chwp', secondaryNames, 'pchwpStatus') !== 'covered' && state('chwp', secondaryNames, 'pchwpEnable') !== 'covered', '7: secondary pump points do not cover the primary status and enable');
check(state('chwp', ['Chilled Water Pump 1 Status', 'Chilled Water Pump 1 Enable'], 'schwpStatus') !== 'covered', '7: plain pump names do not cover the secondary status');
const partsStatus = sandbox.emClassifyPoint('Secondary CHW Pump 1 VFD Status', '1');
check(sandbox.emPointMatchesKeyParts(partsStatus, sandbox.EM_KEY_PARTS.pchwpStatus, 'Secondary CHW Pump 1 VFD Status', 'chwp') === false, '7: EM_KEY_PARTS pchwpStatus refuses a secondary name');
check(sandbox.emPointMatchesKeyParts(partsStatus, sandbox.EM_KEY_PARTS.schwpStatus, 'Secondary CHW Pump 1 VFD Status', 'chwp') === true, '7: EM_KEY_PARTS schwpStatus takes a secondary name');
check(sandbox.emPointMatchesKeyParts(sandbox.emClassifyPoint('Chilled Water Pump 1 Status', '1'), sandbox.EM_KEY_PARTS.schwpStatus, 'Chilled Water Pump 1 Status', 'chwp') === false, '7: EM_KEY_PARTS schwpStatus refuses a plain pump name');

const validatorUnit = unit('chwp', secondaryNames, 'g-validator-secondary');
const validated = sandbox.emValidateUnitOpportunities(validatorUnit, sandbox.emComputeCompliance(validatorUnit, {}, null));
check(!validated.contradicted.some((c) => c.key === 'pchwpEnable' || c.key === 'pchwpStatus'), '7: the point check does not offer a secondary pump point as a candidate for the primary pump keys');

// ---- 8. primary pump keys are not applicable where the points show only a secondary pump (2026-12-04) ----
function naFor(names, catKey) { return sandbox.emNaEvidence(unit('chwp', names, 'g-na-' + names.join('|') + catKey), 'chwp', catKey, names, null); }
const onlySecondary = ['Secondary CHW Pump 1 VFD Enable', 'Secondary CHW Pump 1 VFD Status', 'Secondary CHW Pump 1 Speed', 'Pump 1 Position AV', 'CHW Pumps Running Due To AHU Low Limt Trip'];
['pchwpEnable', 'pchwpStatus'].forEach((k) => {
  const na = naFor(onlySecondary, k);
  check(na && na.source === 'noPrimaryPump' && /points? shown/.test(na.reason) && !/has no|no such pump/i.test(na.reason), '8: ' + k + ' is N/A on a plant whose points show only secondary pumps; the reason says what the points show');
  check(naFor(onlySecondary.concat(['Chilled Water Pump 1 Enable']), k) === null, '8: ' + k + ' stays a gap when a plain "Chilled Water Pump 1 Enable" is present (a plain pump name is the primary pump)');
  // 2026-12-30: read in a control program: the selector and the alarms of the secondary pump have the plain name "Chilled Water Pump 1".
  check(naFor(onlySecondary.concat(['Chilled Water Pump 1 H-O-A', 'Chilled Water Pump 1 VFD Fault']), k) !== null, '8: ' + k + ' is N/A when only a selector or an alarm has the plain pump name');
  check(naFor(['Chilled Water Pump 1 Enable', 'Chilled Water Pump 1 Status'], k) === null, '8: ' + k + ' is not N/A on a plant with unnamed pumps only');
  check(naFor(['Chilled Water Supply Temperature', 'Chiller 1 Status'], k) === null, '8: ' + k + ' is not N/A on a plant with no pump point at all (no positive evidence)');
  check(naFor(['Primary CHW Pump Status', 'Secondary CHW Pump 1 VFD Status'], k) === null, '8: ' + k + ' stays a gap when a primary pump is named');
});
check(state('chwp', onlySecondary, 'pchwpEnable') === 'other', '8: compliance does not list pchwpEnable as missing for the secondary-only plant');
check(sandbox.emNaEvidence(unit('hwp', onlySecondary, 'g-na-hwp'), 'hwp', 'pchwpEnable', onlySecondary, null) === null, '8: the rule is for chilled water plants only');
// ---- 9. a PID object, its setpoint or its limit is not the secondary pump speed ----
['Secondary Pump Speed PID / Input', 'Secondary Pump Speed PID / PID out', 'Secondary Pump Speed PID / Setpoint', 'Secondary Pump Speed Limit PID', 'Secondary Pump Speed Setpoint'].forEach((n) => {
  ['chwp', 'other'].forEach((e) => check(key(n, e) !== 'schwpSpeed', '9: ' + e + ' "' + n + '" is not schwpSpeed'));
});
check(key('Secondary CHW Pump 1 Speed', 'chwp') === 'schwpSpeed' && key('Secondary Chilled Water Pump Speed', 'chwp') === 'schwpSpeed', '9: the real secondary pump speeds still map to schwpSpeed');

// ---- 10. the heating coil loop of an air handler is its heating coil valve command ----
check(key('AHU Heating Coil PID', 'ahu') === 'htgValve', '10: ahu "AHU Heating Coil PID" -> htgValve');
check(state('ahu', ['AHU Heating Coil PID', 'AHU Heating Enable'], 'htgValve') !== 'missing', '10: an air handler with "AHU Heating Coil PID" has no heating valve gap');
['Heating Set Point BACnet PID / PID out', 'Heating Pump BACnet PID / PID out', 'AHU Heating Coil PID / Setpoint', 'AHU Heating Coil PID / Input'].forEach((n) => {
  check(key(n, 'ahu') !== 'htgValve', '10: ahu "' + n + '" is not htgValve');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
