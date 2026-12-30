// tools/test-equipment-types-from-backup-2026-12-29.js: equipment types and point labels proven on a full backup (backlog b1ef7486).
// Run: node tools/test-equipment-types-from-backup-2026-12-29.js
// Loads the real app/equipment-matrix.js into a vm sandbox. SYNTHETIC fixtures only (no client data, no client names).
//   1  reheat coil (rhc): a heating valve on air source points, no airflow, damper or fan; the name tag RHC-n; the label; the point categories
//   2  a name tag is checked against the own points of the unit (a VAV tag on an air handler stays; an AHU tag on box points is a box)
//   3  meters: water, gas and electric from their own points
//   4  energy recovery unit; fire / smoke damper; control damper contacts
//   5  a sample of the label rules (kVAR reactive power, minimum outside air damper)
//   6  stale column copies of an old import are left out (emRealPointValues); the column values come from the real points
//   7  rhc is never scored for ASHRAE 36: no required point, not in the auditable list of the report
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = path.join(__dirname, '..');
let passed = 0,
  failed = 0;
function check(cond, msg) {
  if (cond) {
    passed++;
    console.log('PASS ' + msg);
  } else {
    failed++;
    console.log('FAIL ' + msg);
  }
}

const sandbox = {
  console,
  window: { DB: { isReady: () => true } },
  document: undefined,
  sget: (k, fb) => fb,
  sset: () => Promise.resolve(),
  DB: { get() {}, set() {}, isReady: () => true },
  getUDBldgs: () => [],
  getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }),
  showToast() {},
};
vm.createContext(sandbox);
['app/data/point-types-agreed.js', 'app/equipment-matrix.js'].forEach((file) => vm.runInContext(fs.readFileSync(path.join(REPO, file), 'utf8'), sandbox, { filename: file }));
const verify = sandbox.emVerifyTypeByPoints;

function run(category, equipName, names) {
  const pointValues = {};
  names.forEach((name) => (pointValues[name] = '1'));
  return verify({ category, equipName, pointValues });
}

// ---- 1: reheat coil ----
const COIL = ['Heating Valve', 'Air Source Supply Temp', 'Air Source Status', 'Zone Temp', 'Zone Status', 'Heat Source Supply', 'Supply Temperature'];
let r = run('vav', 'Zone 12', COIL);
check(r.category === 'rhc' && r.rule === 'own-reheat-coil', 'a heating valve on air source points, no airflow or damper, is a reheat coil (got ' + r.category + ', ' + r.rule + ')');
r = run('vav', 'Zone 12', COIL.concat(['Air Flow', 'Damper Signal']));
check(r.category === 'vav', 'near miss: airflow and a damper make it a box, not a reheat coil (got ' + r.category + ')');
r = run('vav', 'Zone 12', COIL.concat(['Supply Fan Status']));
check(r.category !== 'rhc', 'near miss: a fan of its own is not a reheat coil (got ' + r.category + ')');
check(sandbox.emClassifyEquipType('RHC-3') === 'rhc' && sandbox.emClassifyEquipType('Reheat Coil 2') === 'rhc', 'the tag RHC-n and the words reheat coil give the type rhc');
check(sandbox.emFormatEquipTypeLabel({ category: 'rhc' }) === 'Reheat Coil', 'the type label of rhc is Reheat Coil');
check(Array.isArray(sandbox.EM_POINT_CATEGORIES.rhc) && sandbox.EM_POINT_CATEGORIES.rhc.length > 0, 'rhc has point categories');
const rhcKeys = sandbox.EM_POINT_CATEGORIES.rhc.map((def) => def.key);
['zoneTemp', 'coolSP', 'htgSP', 'zoneHumidity', 'hwValve', 'rhcSupplyTemp'].forEach((key) => check(rhcKeys.indexOf(key) >= 0, 'rhc point category ' + key));
check(rhcKeys.indexOf('zoneTempAlarm') >= 0 && rhcKeys.indexOf('scheduleObject') >= 0, 'rhc holds the zone points that no audit scores (alarm, schedule object)');

// ---- 2: name tag against own points ----
const BOX = ['Zone Temp', 'Air Flow', 'Air Flow Set Point', 'Damper Signal', 'Heating Valve', 'Zone Status', 'Air Source Mode', 'Zone Cooling Setpoint'];
r = run('ahu', 'AHU-3', BOX);
check(r.category === 'vav', 'a row tagged AHU with the points of a terminal box is a box (got ' + r.category + ', ' + r.rule + ')');
const AIR = ['Supply Fan Status', 'Supply Air Temperature', 'Duct Static Pressure', 'Supply Fan Speed', 'Mixed Air Temperature', 'Outside Air Damper'];
r = run('ahu', 'AHU-9', AIR);
check(r.category === 'ahu', 'a row tagged AHU with air handler points stays an air handler (got ' + r.category + ')');
r = run('ahu', 'AHU-1', ['Zone Temp', 'Zone Status', 'Zone Sensor Communications Alarm']);
check(r.category === 'ahu', 'near miss: the tag is kept when the points do not name another type (got ' + r.category + ')');

// ---- 3: meters ----
r = run('other', 'Meter 2', ['Meter Input Reading', 'Usage Today', 'Usage Yesterday', 'Water Flow']);
check(r.category === 'meter' && r.subtype === 'water', 'usage today + meter input + water flow is a water meter (got ' + r.category + ', ' + r.subtype + ')');
r = run('other', 'Meter 3', ['Meter Input Reading', 'Usage Today', 'Heat Content', 'Conversion Constant']);
check(r.category === 'meter' && r.subtype === 'gas', 'usage today + meter input + heat content is a gas meter (got ' + r.category + ', ' + r.subtype + ')');
r = run('other', 'Meter 4', ['Meter Input Reading', 'Usage Today', 'kW Demand', 'kWh']);
check(r.category === 'meter' && r.subtype === 'electric', 'usage today + meter input + kW demand is an electric meter (got ' + r.category + ', ' + r.subtype + ')');
r = run('other', 'Meter 5', ['Meter Input Reading']);
check(r.category !== 'meter', 'near miss: a meter input with no usage counter is not typed a meter by rule (got ' + r.category + ')');

// ---- 4: energy recovery, fire / smoke damper ----
r = run('ef', 'Unit 1', ['Heat Exchanger Temp', 'Supply Fan Status', 'Exhaust Fan Status', 'Supply Fan Speed']);
check(r.category === 'erv' && r.rule === 'own-heat-exchanger', 'an exhaust unit with a heat exchanger and its own supply fan is an energy recovery unit (got ' + r.category + ')');
r = run('ef', 'Unit 2', ['Exhaust Fan Status']);
check(r.category === 'ef', 'near miss: an exhaust fan alone stays an exhaust fan (got ' + r.category + ')');
r = run('other', 'Damper Panel', ['SD-1 Smoke Damper Status', 'SD-2 Smoke Damper Status']);
check(r.category === 'fire' && r.rule === 'own-smoke-damper', 'smoke damper status points are fire equipment (got ' + r.category + ')');
r = run('other', 'Damper Panel 2', ['CD1 Damper Status', 'CD2 Damper Status']);
check(r.category === 'damper' && r.rule === 'own-control-damper', 'control damper status contacts are a damper row (got ' + r.category + ')');
r = run('other', 'Panel 3', ['SD-1 Smoke Damper Status', 'Supply Fan Status']);
check(r.category !== 'fire', 'near miss: a smoke damper beside a fan is not a fire row by rule (got ' + r.category + ')');

// ---- 5: label rules ----
check(sandbox.emPointPanelInfo('kVAR Reactive Power', 'power', '12.5').label === 'Reactive Power', 'label rule: kVAR Reactive Power is Reactive Power');
check(sandbox.emPointPanelInfo('Minimum Outside Air Damper', 'ahu', '20').label === 'Minimum Outside Air Damper Position', 'label rule: Minimum Outside Air Damper is a position');

// ---- 6: stale column copies ----
const staleRow = {
  id: 'row-1',
  building: 'Test Building',
  category: 'ahu',
  equipName: 'AHU-1',
  pointsRaw: { 'Supply Air Temperature': '54.93', 'Duct Static Pressure': '0.8' },
  points: { 'Supply Air Temperature': '54.93', 'Duct Static Pressure': '0.8', airSourceSupplyTemp: '0.8', supplyAirTemp: '54.93' },
};
const real = sandbox.emRealPointValues(staleRow);
check(JSON.stringify(Object.keys(real)) === JSON.stringify(['Supply Air Temperature', 'Duct Static Pressure']), 'emRealPointValues leaves out the keys of points that are no real point');
check(Object.keys(staleRow.points).length === 4, 'the stored row does not change');
const normalized = sandbox.emGetNormalizedPoints(staleRow);
check(normalized.supplyAirTemp === '54.93' && normalized.airSourceSupplyTemp === undefined, 'the column values come from the real points (supply air 54.93, no stale 0.8 in the air source column)');
const oldRow = { id: 'row-2', category: 'ahu', equipName: 'AHU-2', points: { 'Supply Air Temperature': '55', supplyAirTemp: '55' } };
check(sandbox.emRealPointValues(oldRow) === oldRow.points, 'a row without pointsRaw keeps its points');
const foldedRow = { id: 'row-2b', category: 'hwp', equipName: 'Plant', pointsRaw: {}, points: { 'Hot Water Supply Temperature': '150' } };
check(sandbox.emRealPointValues(foldedRow) === foldedRow.points, 'a row with an empty pointsRaw (merged older rows, plant folding) keeps its points');

// ---- 7: rhc is not scored ----
const comp = sandbox.emComputeCompliance({ id: 'row-3', building: 'Test Building', category: 'rhc', equipName: 'RHC-1', pointsRaw: { 'Zone Temp': '70', 'Heating Valve': '20', 'Supply Temperature': '90' }, points: {} }, {}, []);
check(comp.totalRequired === 0 && (comp.missingPoints || []).length === 0, 'a reheat coil has no required ASHRAE 36 point and no missing point (required ' + comp.totalRequired + ')');
check(sandbox.EM_POINT_CATEGORIES.rhc.every((def) => def.nonAshrae === true && def.required === false), 'every rhc point category is nonAshrae and not required');
const reportText = fs.readFileSync(path.join(REPO, 'app/report-engine.js'), 'utf8');
const auditable = /var A36_AUDITABLE_CATS = \[([^\]]*)\]/.exec(reportText);
check(!!auditable && !/'rhc'|'damper'/.test(auditable[1]), 'rhc and damper are not in A36_AUDITABLE_CATS');

// ---- 8: round 2 (2026-12-29): the type rules of the Manager decisions. Names and points are synthetic. ----
const N = (nm) => sandbox.emParseEquipBaseName(nm);
const own = (nm, names, provisional) => sandbox.emOwnProgramType(nm, names, provisional);
const outsideAirUnit = ['Ventilation Enable', 'Supply Fan Control', 'Supply Air Temperature', 'Outside Air Damper Status', 'Radiant Heating Enable', 'Zone Temp'];
check(own('Shop VAS-9', outsideAirUnit, 'ahu').category === 'mau', 'a unit that only brings in outside air (damper open or closed, no coil, no return air) is a makeup air unit');
check(own('Shop VAS-9', outsideAirUnit.concat('Return Air Temperature'), 'ahu').category === 'ahu' && own('Shop VAS-9', outsideAirUnit.concat('Cooling Stage 1'), 'ahu').category === 'ahu', 'near miss: with return air or a cooling stage it stays an air handler');
// Round 5: types proven by the own points of the unit.
const splitUnit = ['Zone Temp', 'Cooling Stage 1', 'Supply Fan Enable', 'Supply Fan Status', 'Zone Cool Set Point', 'Zone Heat Set Point', 'Return Air Temperature', 'Supply Air Temperature'];
check(own('Head End 12', splitUnit, 'ahu').category === 'ac', 'one cooling stage, a fan and a zone, no heat and no outside air: an air conditioner');
check(own('Head End 12', splitUnit.concat('Heating Stage 1'), 'ahu') === null && own('Room AHU-3', splitUnit, 'ahu') === null, 'near miss: a heating stage or an air handler tag keeps the air handler');
const plainAirHandler = ['Supply Fan VFD Enable', 'Supply Fan VFD Status', 'Cooling Valve Signal', 'Heating Valve Signal', 'Mixed Air Temperature', 'Supply Air Temperature', 'Cool Request 1', 'Cool Request 2', 'SSDP'];
check(own('ASU-1', plainAirHandler, 'monitoring').category === 'ahu' && own('ASU-1', ['SSDP', 'Supply Air Temperature'], 'monitoring') === null, 'fan, valves, mixed air and supply air: an air handler; a pressure and a temperature alone are not');
check(own('Laundry F2', ['Zone Temp', 'Heating SCR', 'Air Source Mode', 'Primary Air Source Run'], 'monitoring').category === 'rhc', 'an electric heating signal on the air of an air handler is a reheat coil');
check(own('Class 12 RF-3', ['Zone Temp', 'Supply Fan Enable', 'Heating Valve Signal', 'Mixed Air Temperature', 'Supply Air Temperature'], 'zone') === null, 'near miss: the fan coil of one classroom is no air handler');
check(N('Kitchen Hot Water HX-9') === 'dhw', 'kitchen hot water is domestic hot water');
check(N('Pit 2 Sump Pump') === 'plumbing' && N('Elevator Sump') === 'plumbing', 'name table: a sump is plumbing');
check(N('Pit Leak Detector Sump') !== 'plumbing', 'near miss: a leak detector of a pit is not plumbing');
check(N('Fire Pump Monitoring') === 'fire' && N('Server Room Fire System Monitor') === 'fire', 'name table: a fire pump or fire system monitor is fire');
check(N('Alarm Horn') === 'lifesafety' && N('Emergency Shutdown') === 'lifesafety', 'name table: an alarm horn and an emergency shutdown are life safety');
check(N('Energy Dashboard') === 'monitoring' && N('Test Page') === 'monitoring' && N('Wing 3 CO2 Monitoring') === 'monitoring', 'name table: energy dashboard, test page and CO2 monitoring are monitoring');
check(N('Building Pressure Control') === 'damper', 'name table: building pressure control is a damper');
check(own('Pit 2 Sump Pump', ['Pump Status'], 'ahu').category === 'plumbing', 'the point pass reads the same name table (sump)');
check(N('Relief Damper 1') === 'damper' && N('Smoke Damper 1') === 'fire', 'a relief damper is a damper; a smoke damper is fire');
check(N('EUH-3') === 'heater' && N('GUH-2') === 'heater' && N('Baseboard Heaters 4') === 'heater', 'unit heater tags and baseboard heaters are heaters');
check(N('Fume Hood FEF-1') === 'ef' && N('Kitchen Hood Monitoring') === 'ef' && N('Paint Booth') === 'ef' && N('KEF-2') === 'ef', 'hoods, booths and letter-EF tags are exhaust fans');
check(N('Reheat Class 2') === 'rhc', 'the word reheat gives rhc');
check(N('HVU-4') === 'ahu' && N('OAU-1') === 'doas' && N('Outdoor Air Unit 2') === 'doas', 'HVU is an air handler; OAU and outdoor air unit are dedicated outdoor air');
check(N('Hot Water DP') === 'hwp', 'a hot water DP is a hot water loop');
check(N('Wing A Reheat Coil 2') === 'rhc' && N('VAV-12') === 'vav', 'near miss: reheat coil and VAV tags keep their type');

r = own('Lab 5', ['Face Velocity', 'Sash Position', 'Zone Airflow', 'Supply Valve'], 'vav');
check(r && r.category === 'zone' && r.rule === 'own-lab-zone', 'face velocity + sash + zone airflow is a lab zone');
check(!own('Zone 5', ['Zone Airflow', 'Supply Valve', 'Zone Temp'], 'vav') || own('Zone 5', ['Zone Airflow', 'Supply Valve', 'Zone Temp'], 'vav').category !== 'zone', 'near miss: no face velocity and sash, no lab zone');
r = own('Unit 1', ['Supply Fan Control', 'Supply Air Temperature', 'Zone Temp', 'Ventilation Enable'], 'other');
check(r && r.category === 'ahu' && r.subtype === 'sz' && r.rule === 'own-ventilation-unit', 'supply fan control + supply air + zone temperature + ventilation enable is a single zone air handler');
check(!own('Unit 1', ['Supply Fan Control', 'Supply Air Temperature', 'Zone Temp'], 'other'), 'near miss: no ventilation enable, no ventilation unit');
const COOLONLY = ['Cooling Stage 1', 'Cooling Stage 2', 'Supply Fan Enable', 'Zone Temp'];
r = own('Room 9', COOLONLY, 'ahu');
check(r && r.category === 'ac' && r.rule === 'own-cooling-only-unit', 'two cooling stages and a supply fan, nothing else, is a cooling only unit (ac)');
check(!own('Room 9', COOLONLY.concat(['Heating Stage 1']), 'ahu') || own('Room 9', COOLONLY.concat(['Heating Stage 1']), 'ahu').category !== 'ac', 'near miss: a heating point means it is no cooling only unit');
const WHEEL = ['Energy Recovery Wheel Enable', 'Supply Fan Speed', 'Exhaust Fan Speed', 'Supply Air Temperature'];
r = own('Unit 12', WHEEL, 'ahu');
check(r && r.category === 'erv' && r.rule === 'own-energy-recovery-unit', 'wheel + supply fan + exhaust fan, no zone points, is an energy recovery unit');
check(!own('Unit 12', WHEEL.concat(['Zone Temp']), 'ahu') || own('Unit 12', WHEEL.concat(['Zone Temp']), 'ahu').category !== 'erv', 'near miss: a zone temperature means it serves a zone, not an energy recovery unit');
r = own('Loop 1', ['Tower 1 Fan Speed', 'Run Tower System', 'Leaving Tower Temperature'], 'other');
check(r && r.category === 'ct' && r.rule === 'own-tower-loop', 'tower fan + run tower system, no chiller or pump, is a tower loop (ct)');
check(!own('Loop 1', ['Tower 1 Fan Speed', 'Run Tower System', 'Chiller 1 Status'], 'other'), 'near miss: a chiller point means it is no tower loop');

// ---- 9: subtypes and labels ----
const sub = sandbox.emOtherSubtype;
check(sub('ef', 'Stair 2 Pressurization Fan', ['Fan Status']) === 'pressurization' && sub('ef', 'SPF-3', ['Fan Status']) === 'pressurization', 'an ef named pressurization or SPF-n gets the subtype pressurization');
check(sub('ef', 'Unit', ['Pressurization Fan Status']) === 'pressurization', 'an ef with a pressurization fan point gets the subtype pressurization');
check(sub('ef', 'EF-3', ['Fan Status']) === '', 'near miss: a plain exhaust fan has no subtype');
check(sandbox.emFormatEquipTypeLabel({ category: 'ef', subtype: 'pressurization' }) === 'Pressurization Fan', 'the label of a pressurization fan is Pressurization Fan, not Exhaust Fan');
check(sandbox.emFormatEquipTypeLabel({ category: 'ef', subtype: '' }) === 'Exhaust Fan', 'the label of a plain ef is Exhaust Fan');
check(sub('ddvav', 'Zone 3-1', ['Zone Temp', 'Damper Position']) === 'zonedamper', 'a dual duct zone without an airflow point is a zone damper');
check(sub('ddvav', 'Zone 3-1', ['Zone Temp', 'Air Flow']) === '' && sub('ddvav', 'Zone 3-1', ['Zone Temp', 'Flow Control Setpoint']) === '', 'near miss: an airflow point keeps the dual duct VAV label');
check(sub('ddvav', 'Zone 3-1', ['Zone Temp', 'Diagnostic: Air Flow Sensor Fail']) === 'zonedamper', 'a diagnostic airflow text is no airflow point');
check(sandbox.emFormatEquipTypeLabel({ category: 'ddvav', subtype: 'zonedamper' }) === 'Dual Duct Zone Damper' && /Dual Duct/.test(sandbox.emFormatEquipTypeLabel({ category: 'ddvav', subtype: '' })) && !/Zone Damper/.test(sandbox.emFormatEquipTypeLabel({ category: 'ddvav', subtype: '' })), 'the dual duct label follows the subtype');

// ---- 10: labels: Command only where the program block is an output ----
const lab = (name, cat, val) => sandbox.emPointPanelInfo(name, cat, val || '1').label;
check(lab('Relief Damper', 'ahu', 'Closed') === 'Relief Damper Command' && lab('Relief Damper', 'ahu', '4.0 V') === 'Relief Damper Position', 'output name "Relief Damper" with an on/off value is a Command; an analog value stays a position');
check(lab('Zone Damper', 'zone', 'Closed') === 'Zone Damper Command', 'output name "Zone Damper" is a Command');
check(lab('Boiler 1 Isolation Valve', 'hwp', 'Open') === 'Hot Water Isolation Valve 1 Command', 'output name "Boiler 1 Isolation Valve" is a Command (the number of the name stays)');
check(lab('Occupancy Command ANO', 'zone', '1.0') === 'Occupancy Command', 'an ANO output named Command is a Command');
check(lab('Occupancy Mode ANI', 'rtu') !== 'Occupancy Command' && !/Command/.test(lab('Occupancy Mode ANI', 'rtu')), 'guard: the same name with the input suffix ANI stays a status');
check(!/Command/.test(lab('Occupancy Mode MSV', 'rtu')), 'guard: the same name with the suffix MSV stays a status');
check(lab('Fan Speed Feedback', 'fcu', 'Low') === 'Supply Fan Speed Feedback', 'a fan coil "Fan Speed Feedback" is a Supply Fan Speed Feedback');
check(lab('Heating Valve Feedback', 'heater', '0.0 V') === 'Heating Valve Position Feedback' && lab('Heating Valve', 'heater', '0.0 V') !== lab('Heating Valve Feedback', 'heater', '0.0 V'), 'a heating valve and its feedback do not share one label');
check(lab('Heating Water System South Bypass Valve Feedback', 'hwp') === 'South Hot Water Bypass Valve Position Feedback', 'a bypass valve feedback has the feedback label and keeps its place (south)');
check(lab('CP Low Limit Run', 'ahu') === 'CP Low Limit Run Status / State', 'CP Low Limit Run keeps its letters: no program says what they stand for');
check(lab('HP Low Limit Run', 'ahu') === 'HP Low Limit Run Status / State', 'HP Low Limit Run keeps its letters and does not share the label of the CP point');
// Two points of one unit that differ by one word do not share a label.
[
  ['High Zone Temperature', 'Low Zone Temperature', 'vav', 'Normal', 'High Zone Temperature Alarm / Fault Flag'],
  ['Low Zone Temperature', 'Persistent Zone Temperature Alarm', 'rtu', 'Normal', 'Low Zone Temperature Alarm / Fault Flag'],
  ['Supply Fan Disabled, Status Is On', 'Supply Fan Enabled, Status Is Off', 'fcu', 'Normal', 'Supply Fan Alarm / Fault Flag (On While Disabled)'],
  ['Virtual Zone Temperature', 'Zone Temp', 'vav', '72.0', 'Virtual Zone Temperature'],
  ['CD Air Source Mode', 'HD Air Source Mode', 'ddvav', 'Occupied', 'Cold Deck Air Source Mode'],
  ['Zone Cooling Load', 'Zone Heating Load', 'vav', '10.0', 'Zone Cooling Capacity / Load'],
  ['Supply Fan 100% Runtime Hours Exceeded', 'Supply Fan 50% Runtime Hours Exceeded', 'ahu', 'Normal', 'Supply Fan Runtime Alarm / Fault Flag (100%)'],
  ['Engine Runtime (high)', 'Engine Runtime (low)', 'power', '1.0', 'Engine Runtime (High)'],
].forEach(function (pair) {
  check(lab(pair[0], pair[2], pair[3]) === pair[4] && lab(pair[1], pair[2], pair[3]) !== pair[4], pair[0] + ' = ' + lab(pair[0], pair[2], pair[3]) + ', not the label of ' + pair[1] + ' (' + lab(pair[1], pair[2], pair[3]) + ')');
});
check(lab('Economizer Disabled; Mechanical Cooling Only', 'rtu', 'Normal').indexOf('Cooling') !== 0, 'near miss: "Mechanical Cooling Only" does not make a cooling economizer');
check(!/Heating/.test(lab('Heat Wheel Bypass Dampers', 'ahu', '0.0 %')), 'near miss: a heat wheel is not a heating part');
check(!/^Low /.test(lab('AHU Low Limit Safety', 'ahu', 'Normal')), 'near miss: a low limit safety is no low alarm');
// The point of another source is not the reading or the set point of the room.
check(lab('Air Source CO2 Percent', 'vav', '40.0 %') === 'Air Source CO2 (Percent)' && lab('Heating Discharge Air Setpoint', 'vav', '90.0') === 'Heating Supply Air Temperature Setpoint', 'an air source CO2 point and a discharge air set point are no zone points');
check(lab('Zone CO2 Percent', 'vav', '40.0 %') !== 'Air Source CO2', 'near miss: the zone CO2 point stays a zone point');

// ---- 11: the Manager decision text: no sentence says that the owner decided about reheat coils ----
const matrixText = fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8');
check(!/Matt[^\n]{0,60}(?:reheat|rhc)|(?:reheat|rhc)[^\n]{0,60}Matt/i.test(matrixText), 'no comment in equipment-matrix.js credits the owner with the reheat coil scoring decision');
check(/Manager decision 2026-12-29: a constant volume coil has no Guideline 36 sequence/.test(matrixText), 'the reheat coil comment says it is a Manager decision and why');

// ---- 12: false gaps found by the check of every audit line against the program points (backlog b1ef7486, 2026-12-29) ----
function pointState(category, names, key) {
  const pointsRaw = {};
  names.forEach((n) => (pointsRaw[n] = ''));
  const result = sandbox.emComputeCompliance({ id: 'gap-' + category + '-' + names.join('|') + '-' + key, category, points: {}, pointsRaw }, {}, null);
  return result.coveredPoints.some((p) => p.categoryKey === key) ? 'covered' : 'not covered';
}
// 12a: condenser water blowdown is no chilled water plant
const blowdown = { 'Condenser Water BD Valve': 'Closed', 'Dolphin BD Valve Enable': 'Open', 'Tower Pump Status': 'On', 'Sump Pump Alarm': 'Off' };
check(sandbox.emVerifyTypeByPoints({ category: 'chwp', equipName: 'Condenser Blowdown at Chiller', pointValues: blowdown }).category === 'plumbing', '12a: blowdown valves with a tower pump status and a sump alarm are plumbing, not a chilled water plant');
check(sandbox.emVerifyTypeByPoints({ category: 'chwp', equipName: 'Chiller Plant', pointValues: Object.assign({ 'Chiller 1 Status': 'On', 'Chilled Water Supply Temperature': '44' }, blowdown) }).category !== 'plumbing', '12a: near miss, a plant with chiller status points stays a plant');
// 12b: a unit heater fan enable is the heater enable
check(pointState('heater', ['Fan Enable'], 'enable') === 'covered', '12b: "Fan Enable" of a unit heater covers the heater enable');
check(pointState('heater', ['Heating Valve 1'], 'enable') === 'covered' && pointState('heater', ['Heating Valve Status'], 'enable') === 'not covered', '12b: a hot water heater is enabled by its heating valve command (decision of the Manager 2026-12-29); a valve status is not an enable');
check(pointState('ahu', ['Fan Enable'], 'sfEnable') === 'covered' && pointState('ahu', ['Supply Fan Status'], 'sfEnable') === 'not covered', '12b: an air handler keeps its own rules (fan enable is the supply fan enable; a status is not)');
// 12c: SSDP is the supply duct static pressure sensor
check(pointState('ahu', ['SSDP'], 'dsp') === 'covered' && pointState('ahu', ['SSDP X 100'], 'dsp') === 'covered', '12c: "SSDP" and "SSDP X 100" cover the duct static pressure');
check(pointState('ahu', ['SSDP Control Selection'], 'dsp') === 'not covered' && pointState('ahu', ['Building Static Pressure'], 'dsp') === 'not covered', '12c: near miss, a control selection and the building static pressure are not the duct static pressure');
// 12d: the one bare Status input of an exhaust fan program is the fan status; a zone status is not
check(pointState('ef', ['Status BNI'], 'fanStatus') === 'covered' && pointState('ef', ['Zone Status'], 'fanStatus') === 'not covered', '12d: a bare "Status BNI" of an exhaust fan covers the fan status; "Zone Status" does not');
// 12e: the water set point of a plant is its set point; an outdoor air lockout set point is not
check(pointState('hwp', ['Heating Water Set Point'], 'hwSetpoint') === 'covered' && pointState('hwp', ['Boiler 1 Setpoint'], 'hwSetpoint') === 'covered', '12e: "Heating Water Set Point" and "Boiler 1 Setpoint" cover the hot water set point');
check(pointState('hwp', ['Heating OAT Lockout Set Point'], 'hwSetpoint') === 'not covered' && pointState('chwp', ['Chiller Setpoint'], 'chwSetpoint') === 'covered', '12e: near miss, a lockout set point is not the plant set point; a chiller set point is the chilled water set point');
// 12f: a differential pressure with a place word is a loop sensor; the sensor of a chiller evaporator is not
check(pointState('hwp', ['Main Level Differential Pressure'], 'hwdp') === 'covered' && pointState('chwp', ['Chiller 1 Evaporator Differential Pressure'], 'chwdp') === 'not covered', '12f: a loop differential pressure counts; a chiller evaporator differential pressure does not');
// 12g: the label rule keeps the column of a real command or status (a more exact label of the same point); another part loses it
const keeps = (name, category) => sandbox.emMapPointToColumn(name, undefined, category);
check(!keeps('ERV Supply Fan VFD Speed', 'ahu') && !keeps('ERV Supply Fan Status', 'ahu') && keeps('ERV Exhaust Fan VFD Speed', 'ahu') === 'exhaustFanSpeed', '12g: the supply fan of the energy recovery unit is not the supply fan of the air handler (that one has its own points); its exhaust fan keeps the column');
check(keeps('Heating Valve Feedback', 'heater') === 'heatingValve' && keeps('Outside Air Damper Command', 'ahu') === 'oaDamperPosition' && keeps('Min OA Damper', 'ahu') === 'oaDamperPosition', '12g: a valve feedback and a damper command keep their columns');
check(!keeps('Relief Fan VFD Speed', 'ahu') && !keeps('Return Duct Static Pressure', 'ahu') && !keeps('Preheat Supply Air Temperature', 'ahu') && !keeps('Air Source CO2 Concentration', 'vav'), '12g: near miss, another part (relief fan, return duct, preheat, air source) does not take the column');
// 12h: the own fan of a fan powered box, and the control disk of a powered diffuser
check(pointState('fpb', ['Supply Fan Status', 'Fan Amps'], 'termFanStatus') === 'covered' && pointState('fpb', ['Zone Status'], 'termFanStatus') === 'not covered', '12h: the fan status and fan current of a fan powered box cover its terminal fan status; a zone status does not');
check(pointState('fpb', ['Fan Speed Command'], 'termFanEnable') === 'covered', '12h: the fan speed command of a fan powered box covers its terminal fan command');
check(pointState('zone', ['Control Disk Position'], 'zoneDamper') === 'covered' && pointState('zone', ['Heater Output'], 'zoneDamper') === 'not covered' && pointState('zone', ['Smoke Damper Status'], 'zoneDamper') === 'not covered', '12h: the control disk position of a powered diffuser is its damper position; a heater output and a smoke damper are not');
// 12i: the speed, status and enable of an energy recovery exhaust fan are in the exhaust fan columns
check(keeps('ERV Exhaust Fan VFD Status', 'ahu') === 'exhaustFanStatus' && keeps('ERV Exhaust Fan VFD Enable', 'ahu') === 'exhaustFanEnable' && keeps('ERV Exhaust Fan VFD Speed', 'ahu') === 'exhaustFanSpeed', '12i: "ERV Exhaust Fan VFD" speed, status and enable are in the exhaust fan columns');
check(!keeps('ERV Exhaust Fan VFD Disabled, Status Is On', 'ahu'), '12i: near miss, the alarm text "VFD Disabled, Status Is On" is no exhaust fan status');
// 12j: a single zone ventilation unit runs its supply fan with "Ventilation Enable" or "Supply Fan Control BV"
check(pointState('ahu', ['Ventilation Enable'], 'sfEnable') === 'covered' && pointState('ahu', ['Supply Fan Control BV'], 'sfEnable') === 'covered', '12j: "Ventilation Enable" and "Supply Fan Control BV" cover the supply fan enable');
check(pointState('ahu', ['Supply Fan Control PID'], 'sfEnable') === 'not covered' && pointState('ahu', ['Supply Fan Status'], 'sfEnable') === 'not covered', '12j: near miss, a control PID loop and a fan status are no fan enable');

// ---- 13: second recount (backlog b1ef7486, 2026-12-29) ----
// 13a: "?" is what WebCTRL writes when it could not read a value. It is no state: the label is the one of the same name with a value.
check(sandbox.emValueClass('? F') === 'numeric' && sandbox.emValueClass('?') === 'empty' && sandbox.emValueClass('? ?') === 'empty' && sandbox.emValueClass('On') === 'state', '13a: a question mark with a unit is a number; without a unit it is no value');
[
  ['Zone EI Total Weight', 'vav', '1.0'],
  ['Zone EI Time Satisfied', 'heater', '98 %'],
  ['Zone Cool Set Point', 'ahu', '70.0'],
  ['Heating BACnet PID', 'vav', '0.0 %'],
  ['Primary Air Source Run', 'fpb', '1.0'],
  ['Primary Air Source Air Request', 'fpb', '0.0'],
  ['Exhaust Fan Amperage', 'ef', '2.1 A'],
].forEach(function (entry) {
  const labels = [entry[2], '?', ''].map((value) => lab(entry[0], entry[1], value));
  check(labels[0] === labels[1] && labels[0] === labels[2], '13a: ' + entry[0] + ' (' + entry[1] + ') has one label with a value, with "?" and with no value: ' + labels.join(' / '));
});
// 13b: two different points of one unit do not share one label.
[
  ['Zone EI Total Weight', 'Zone Environmental Index', 'vav', '1.0', 'Zone Environmental Index Total Weight'],
  ['EI Occupied', 'EI Count', 'sensor', '1.0', 'Environmental Index Occupied Status'],
  ['Pre Filter', 'Final Filter', 'ahu', 'Clean', 'Pre-Filter Status'],
  ['Filter 50%', 'Filter 100%', 'ahu', 'Off', 'Equipment Filter Status (50%)'],
  ['Dirty Exhaust Filter', 'Exhaust Filter Switch', 'erv', 'Off', 'Exhaust Air Filter Alarm / Fault Flag'],
  ['Return Air Filter Pressure', 'Outside Air Filter Pressure', 'erv', '0.2 in H2O', 'Return Air Filter Differential Pressure'],
  ['Fire Command Panel - Shutdown', 'Fire Command Panel - Return To Auto', 'ahu', 'Off', 'Fire Command Panel Shutdown'],
  ['Zone Damper / open', 'Zone Damper / close', 'ddvav', 'Off', 'Zone Damper Open Command'],
  ['Primary Dry Bulb Sensor', 'Secondary Dry Bulb Sensor', 'sensor', '50.0', 'Primary Dry Bulb Sensor'],
  ['Occupancy Sensor Range', 'Occupancy Sensor Trigger', 'lighting', '1.0', 'Occupancy Sensor Range'],
  ['Lighting On', 'Lights On', 'lighting', 'On', 'Lighting On Status'],
  ['Lighting On', 'Lighting Off', 'lighting', 'On', 'Lighting On Status'],
  ['Louver Position Status', 'Louver Position', 'fcu', 'Swing', 'Louver / Damper Position Status'],
  ['Boiler 1 Louver Relay', 'Boiler 1 Louver Proving Switch', 'hwp', 'Off', 'Boiler 1 Louver Relay Status'],
  ['Diagnostic: DCV Min Position at Minimum Fan Speed Fail', 'Diagnostic: Design Min Position at Minimum Fan Speed Fail', 'rtu', 'Normal', 'Demand Control Ventilation Outside Air Damper Minimum Position at Minimum Fan Speed Alarm / Fault Flag'],
  ['Heating Air Source Heat Request', 'Primary Air Source Heat Request', 'ddvav', '0.0', 'Heating Air Source Heat Request'],
  ['System Output Pct Power Phase A', 'System Output Power Phase A', 'power', '10.0', 'System Output Percent Power Phase A'],
].forEach(function (pair) {
  check(lab(pair[0], pair[2], pair[3]) === pair[4] && lab(pair[1], pair[2], pair[3]) !== pair[4], '13b: ' + pair[0] + ' = ' + lab(pair[0], pair[2], pair[3]) + ', not the label of ' + pair[1] + ' (' + lab(pair[1], pair[2], pair[3]) + ')');
});
check(lab('Oil Filter Differential Pressure', 'chwp', '10.0').indexOf('Pre-Filter') < 0 && lab('Filter', 'ahu', 'Clean') === 'Equipment Filter Status', '13b: near miss, an oil filter and a plain filter keep their labels');
// 13c: an output block is a command; the same words on another type of unit are not changed.
[
  ['Cooling Stage 1', 'ahu', 'On', 'Cooling Stage 1 Command'],
  ['Cooling Stage 2', 'furnace', 'Off', 'Cooling Stage 2 Command'],
  ['Infrared Heater Stage 2', 'heater', 'Off', 'Infrared Heater Stage 2 Command'],
  ['Gas Heating Stage 2', 'furnace', 'Off', 'Gas Heating Stage 2 Command'],
  ['B2 Alarm Reason ANI', 'hwp', '0.0', 'Boiler B2 Alarm Reason'],
  ['CH-3 Compressor 1 Starts', 'chwp', '100.0', 'Chiller 3 Compressor 1 Start Count'],
  ['CU-2 Stage 1/2 Cooling Amperage', 'ahu', '0.0 A', 'Condensing Unit 2 Cooling Stage 1/2 Current (Amps)'],
  ['Energy Recovery Return Water Temperature', 'erv', '73.9 F', 'Energy Recovery Return Water Temperature'],
  ['Energy Recovery Pump System Enabled', 'erv', 'Enabled', 'Energy Recovery Pump System Enable'],
  ['Ullage', 'monitoring', '1400.0', 'Fuel Tank Ullage'],
  ['TC Volume', 'monitoring', '1595.0', 'Fuel Tank Temperature Compensated Volume'],
  ['Volume', 'monitoring', '1600.0', 'Fuel Tank Volume'],
  ['Leak Test Active', 'monitoring', 'Off', 'Leak Test Active Status'],
  ['Reheat& Fintube Valve', 'vav', '100.0 %', 'Reheat and Fintube Heating Valve Position'],
  ['Chiller 2 Disable', 'chwp', 'Off', 'Chiller 2 Disable Command'],
  ['Air Source Dehumidification Mode', 'vav', '', 'Air Source Dehumidification Mode'],
  ['Preheat Valve Low Limit GPM', 'ahu', '0.0', 'Preheat Valve Flow Setpoint / Limit'],
  ['Economizer Damper Feeddback', 'rtu', '10.0 %', 'Economizer Damper Position Feedback'],
].forEach(function (entry) {
  check(lab(entry[0], entry[1], entry[2]) === entry[3], '13c: ' + entry[0] + ' (' + entry[1] + ') = ' + lab(entry[0], entry[1], entry[2]));
});
// 13d: two points of one room with one name: the reference of the second one says that it is the humidity.
check(lab('Break Room Area {zonehum2_ani}', 'rtu', '') !== 'Zone Temperature' && lab('Laundry Area {zonehum2_ani}', 'rtu', '') === 'Zone Relative Humidity' && lab('Laundry Area', 'rtu', '70.0') === 'Zone Temperature', '13d: "Laundry Area {zonehum2_ani}" is the humidity, "Laundry Area" the temperature');
// 13e: the heat request of a dual duct box still covers the audit line of the air source heat request.
check(keeps('Heating Air Source Heat Request', 'ddvav') === 'primaryAirHtgRequest', '13e: the heating air source heat request keeps its column');
// 13f: a furnace unit "FU-3" with its own heating stages is a furnace; a fan unit "FU-1" with electric heat is not.
const furnaceUnit = { 'Supply Fan Enable': 'On', 'Heating Stage 1': 'Off', 'Heating Stage 2': 'Off', 'Cooling Stage 1': 'Off', 'Zone Temp': '70.0', 'Mixed Air Temperature': '65.0 F' };
const typeOf = (equipName, category, pointValues) => sandbox.emVerifyTypeByPoints({ category, equipName, pointValues }).category;
check(typeOf('101 Break Room | FU-3', 'other', furnaceUnit) === 'furnace', '13f: "FU-3" with heating stages is a furnace');
check(typeOf('101 Break Room | FU-4', 'other', { 'Compressor Enable': 'Off', 'Gas Heating Stage 1': 'Off', 'Supply Fan Enable': 'On', 'Zone Temp': '70.0' }) === 'furnace', '13f: "FU-4" with a compressor and gas heating stages is a furnace');
check(typeOf('Entry - FU-1', 'other', { 'Supply Fan Enable': 'On', 'Electric Heat': 'Off', 'Cooling Enable': 'Off', 'Zone Temp': '70.0' }) !== 'furnace' && typeOf('101 Break Room | AHU-3', 'ahu', furnaceUnit) !== 'furnace', '13f: near miss, a fan unit with electric heat and an air handler are no furnace');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
