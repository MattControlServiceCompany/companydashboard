// tools/test-matrix-round3-2026-12-29.js: labels that tell two points of one unit apart, and audit cover only by the thing itself (backlog b1ef7486, round 3).
// Run: node tools/test-matrix-round3-2026-12-29.js
// Loads the real app/equipment-matrix.js into a vm sandbox. SYNTHETIC fixtures only (no client data, no client names).
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.join(__dirname, '..');
let passed = 0;
let failed = 0;
function check(cond, msg) {
  if (cond) passed++;
  else failed++;
  console.log((cond ? 'PASS ' : 'FAIL ') + msg);
}
const sandbox = {
  console,
  document: undefined,
  sget: (key, fallback) => fallback,
  sset: () => Promise.resolve(),
  DB: { get() {}, set() {}, isReady: () => true },
  getUDBldgs: () => [],
  getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }),
  showToast() {},
  setTimeout,
  clearTimeout,
  Intl,
  navigator: {},
};
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const file of ['lib/date-helpers.js', 'app/data/point-types-agreed.js', 'app/equipment-matrix.js']) {
  vm.runInContext(fs.readFileSync(path.join(REPO, file), 'utf8'), sandbox, { filename: file });
}
const labelOf = (name, category, value) => sandbox.emPointPanelInfo(name, category, value === undefined ? '' : value).label;
function coverOf(category, pointNames) {
  const pointsRaw = {};
  pointNames.forEach((pointName) => (pointsRaw[pointName] = '1'));
  const result = sandbox.emComputeCompliance({ category, equipName: 'Test Unit', pointsRaw });
  const covered = {};
  result.coveredPoints.forEach((entry) => (covered[entry.categoryKey] = entry.pointName || entry.rawName));
  return covered;
}

// Part A: a label is the true category of the point; it keeps the words that change the meaning of the value.
const phaseA = labelOf('Phase A Current', 'meter', '10.0');
const phaseB = labelOf('Phase B Current', 'meter', '10.0');
check(phaseA !== phaseB, 'phase A and phase B current have two labels');
check(labelOf('Tower 1 VFD Status', 'tower', 'On') !== labelOf('Tower 2 VFD Status', 'tower', 'On'), 'a tower number stays on the VFD status label');
check(labelOf('VFD Input Voltage', 'controls', '480') !== labelOf('VFD Output Voltage', 'controls', '480'), 'input and output voltage of a drive have two labels');
check(labelOf('Boiler 1 Enabled, Status Is Off', 'hwp', 'Off') !== labelOf('Boiler 1 Disabled, Status Is On', 'hwp', 'On'), 'enabled but off and disabled but on have two labels');
check(!/\bA\b/.test(labelOf('Unit 1 Has A Fault', 'chwp', 'Off').replace(/Flag/g, '')), 'the article "a" in "Has A Fault" is no letter qualifier');
check(!/ F | S /.test(' ' + labelOf('Main Return F/S Damper Status', 'ahu', 'Open') + ' '), '"F/S" is no pair of letter qualifiers');
check(labelOf('Write CFM Minimum', 'vav', '100') === 'Write Cfm Minimum Command' || /Command$/.test(labelOf('Write CFM Minimum', 'vav', '100')), 'a write output block is a Command');

check(labelOf('Door Contacts', 'heater', 'On') === 'Door Contact Status' && labelOf('Networked Door Contact', 'heater', 'On') === 'Networked Door Contact Status', 'a door contact on a heater row is a door contact, not a unit heater interlock');
check(labelOf('Primary Outside Air Temperature Alarm', 'rtu', 'Off') !== labelOf('Secondary Outside Air Temperature Alarm', 'rtu', 'Off') && /Alarm/.test(labelOf('Primary Outside Air Temperature Alarm', 'rtu', 'Off')), 'primary and secondary outside air temperature alarms are alarms with two labels');
check(!/MWh|Megajoule to British/.test(labelOf('MJ to BTU', 'meter', '3.6')), 'the MJ to BTU parameter is not labeled as MWh / Megajoule');
check(labelOf('Total Percent kW', 'power', '30') === 'Total Percent kW', 'a percent of kW is not labeled as kW');

// Part A2: names whose label said another thing than the point. [row type, name, value, label]
[
  ['chwp', 'C1 Oil Feed Pressure', '26.54 psi', 'Compressor Oil Feed Pressure C1'],
  ['chwp', 'Compressor Low Suction - Circuit A', 'Normal', 'Low Refrigerant Suction Pressure A Alarm / Fault Flag'],
  ['chwp', 'Active Stages AV - Secondary Chilled Water Pumps', '1.0', 'Active Secondary Chilled Water Pump Stages'],
  ['chwp', 'CHWP-1 Disabled, CHWP-1 Status Is On', 'Normal', 'Chilled Water Pump 1 Alarm / Fault Flag (On While Disabled)'],
  ['hwp', 'Boiler Plant Disabled, A Boiler Status Is On', 'Normal', 'Boiler Plant Alarm / Fault Flag (On While Disabled)'],
  ['hwp', 'Boiler 1 Flow Switch', 'On', 'Boiler 1 Flow Switch Status / State'],
  ['hwp', 'Area A DP Psi X 10', '186.0 in H2O', 'Hot Water Differential Pressure A (x10)'],
  ['ahu', 'BSDP X 1000', '-96.975 in H2O', 'Building Static Pressure (x1000)'],
  ['ahu', 'Cold Deck Temperature', '60.5 F', 'Cold Deck Temperature'],
  ['ahu', 'Leaving Chilled Liquid Temp Cutout', '40.0', 'Chilled Water Leaving Temperature Cutout Limit'],
  ['ahu', 'Dehumidification Control', 'Enabled', 'Dehumidification Control'],
  ['rtu', 'Circuit 1 Head Pressure', '293.02', 'Refrigerant Discharge Pressure 1'],
  ['rtu', 'Upper DX Coil Leaving Air Temperature', '66.15 F', 'Upper Cooling Coil Leaving Air Temperature'],
  ['zone', 'Cooling Occupied Temperature Setpoint ANO', '73.0', 'Occupied Zone Cooling Setpoint'],
  ['zone', 'Space Temperature Set Point', '70.0', 'Zone Temperature Setpoint'],
  ['ef', 'CO 50 ppm', 'Off', 'Carbon Monoxide Alarm / Fault Flag (50 ppm)'],
  ['ef', 'EF SP01 Hi Enabled, Status Is Off', 'Normal', 'Exhaust Fan High Speed Alarm / Fault Flag (Off While Enabled)'],
  ['power', 'Generator Low Fuel', 'Normal', 'Generator Low Fuel Alarm / Fault Flag'],
  ['power', 'UPS Battery Status: Low/Depleted', 'Off', 'UPS Low Battery Alarm / Fault Flag'],
  ['monitoring', 'Tower 1 VFD %', '46.0', 'Cooling Tower 1 VFD Speed (percent)'],
  ['monitoring', 'Channel 1 Alarm - High Setpoint', '35.0', 'Channel 1 High Alarm Setpoint / Limit'],
  ['meter', 'Voltage A to B (L-L)', '478.81 V', 'Meter Voltage A-B (Line to Line)'],
].forEach(function (entry) {
  const shown = labelOf(entry[1], entry[0], entry[2]);
  check(shown === entry[3], entry[1] + ' (' + entry[0] + ') = ' + shown);
});

// Part B: a point fills an audit line only if it IS that thing.
const humidityCover = coverOf('zone', ['Zone Temperature', 'Outside Air Humidity']);
check(!humidityCover.zoneHumidity, 'Outside Air Humidity does not fill the zone humidity line');
check(coverOf('zone', ['Zone Temperature', 'Zone Humidity']).zoneHumidity === 'Zone Humidity', 'Zone Humidity fills the zone humidity line');
check(!coverOf('furnace', ['Supply Fan Enable', 'Zone Temp']).sfStatus, 'Supply Fan Enable does not fill the supply fan status line');
check(!coverOf('ahu', ['CP Low Limit Run']).freezeStat && !coverOf('ahu', ['HP Low Limit Run']).freezeStat && !coverOf('ahu', ['PP Low Limit Run']).freezeStat, 'a pump low limit run input is no freeze protection');
check(!coverOf('ahu', ['Low Ambient Temp Cutout']).freezeStat, 'a low ambient cutout is no freeze protection');
check(!!coverOf('ahu', ['Low Limit Safety']).freezeStat, 'Low Limit Safety fills the freeze protection line');
check(!coverOf('ahu', ['airSourceSupplyTemp']).sat, 'the supply temperature of an air source does not fill the supply air temperature line');
check(!coverOf('ahu', ['Mixed Air Static Pressure']).dsp, 'a mixed air static pressure does not fill the duct static pressure line');
check(!coverOf('ahu', ['ERV Supply Fan VFD Speed']).sfSpeedCmd && !coverOf('ahu', ['ERV Supply Fan VFD Enable']).sfEnable, 'the energy recovery fan drive does not fill the supply fan lines');
check(!coverOf('hwp', ['Boiler 1 Flame Signal']).boilerEnable, 'a flame signal does not fill the boiler enable line');
check(!coverOf('hwp', ['Boiler Pump Status']).boilerStatus, 'a pump status does not fill the boiler status line');
check(!coverOf('chwp', ['Chiller 1 Exercise Active']).chillerStatus, 'an exercise flag does not fill the chiller status line');
check(!coverOf('rtu', ['Hot Gas Reheat Valve']).htgValve, 'a hot gas reheat valve does not fill the heating valve line');
check(!coverOf('heater', ['OA Enable Setpoint']).oaEnable, 'an outside air enable setpoint does not fill the outside air enable line');
check(coverOf('ahu', ['Cold Deck Temperature', 'Hot Deck Temperature']).sat, 'the deck temperature of a dual deck air handler fills the supply air temperature line');
check(!coverOf('ddvav', ['Cold Deck Temperature']).sat, 'a deck temperature on a terminal box is no supply air temperature of the box');
check(coverOf('hwp', ['Boiler 1 FiringRate Feedback']).boilerStatus && !coverOf('hwp', ['Boiler 1 FiringRate Signal']).boilerStatus, 'the firing rate feedback shows that a boiler runs, the firing rate signal does not');
check(!coverOf('ahu', ['Mixed Air Sensor Low Limit']).freezeStat && coverOf('ahu', ['Mixed Air Sensor Low Limit', 'Low Limit Safety (Man Reset)']).freezeStat === 'Low Limit Safety (Man Reset)', 'the low limit safety input fills the freeze protection line, the calculated sensor alarm does not');
const alarmOnly = sandbox.emCoilEvidence(['Compressor 1 Status', 'Gas Heat Enable', 'Cooling Valve Failure Alarm', 'Low Cooling Coil Suction Temperature']);
check(!alarmOnly.waterCoil && !alarmOnly.coilTemp && sandbox.emCoilEvidence(['Cooling Valve Signal']).waterCoil, 'a valve failure alarm or a suction temperature proves no water coil, a valve signal does');
const bypassCover = coverOf('chwp', ['Loop Bypass Control / PID out', 'Loop Bypass Control / Setpoint']);
check(!bypassCover.chwSetpoint && coverOf('chwp', ['Chilled Water PID / PID out', 'Chilled Water PID / Setpoint']).chwSetpoint === 'Chilled Water PID / Setpoint', 'the PID setpoint fills the setpoint line, the PID output and the pressure setpoint of a loop bypass do not');
check(sandbox.emProgramNameType('Chiller 1 Condenser Water Exercise').category === 'controls', 'a condenser water exercise program is a controls program');

// Round 4: a number stands behind the part that it belongs to, and the label names the part.
[
  ['ahu', 'CU 1 - Stage 1', 'Off', 'Condensing Unit 1 Stage 1 Command'],
  ['ahu', 'CU 2 - Stage 3', 'Off', 'Condensing Unit 2 Stage 3 Command'],
  ['hwp', 'Boiler 2 Flame 1 Status', 'Off', 'Boiler 2 Flame 1 Status'],
  ['hwp', 'Boiler B-1B Status', 'Off', 'Boiler 1B Status / State'],
  ['hwp', 'Pump P-1 Runtime Hours Exceeded', 'Normal', 'Pump 1 Runtime Alarm / Fault Flag'],
  ['hwp', 'Fan Speed', '33792.0', 'Boiler Fan Speed'],
  ['ac', 'Circuit 2 Compressor 1 Run', 'Off', 'Circuit 2 Compressor 1 Status / State'],
  ['chwp', 'CH-3 Compressor 2 Hours', '100', 'Chiller 3 Compressor 2 Run Hours'],
  ['chwp', 'CH-3 Compressor 2 Starts', '100', 'Chiller 3 Compressor 2 Start Count'],
  ['controls', 'CHWP-2 Drive Run Enable', 'Run', 'VFD 2 Run Enable Command'],
  ['controls', 'CHWP-2 Drive Run Status', 'Run', 'VFD 2 Run Status'],
  ['ct', 'CT-2 Fan Runtime Hours Exceeded', 'Normal', 'Cooling Tower 2 Fan Runtime Alarm / Fault Flag'],
  ['ct', 'Tower Sump Overflow', 'Normal', 'Cooling Tower Sump Overflow Alarm / Fault Flag'],
  ['erv', 'Supply Fan Running At 2/3 Speed', 'Normal', 'Supply Fan Two-Thirds Speed Alarm / Fault Flag'],
  ['rtu', 'Morning Warm-Up Trip Set Point', '72.0', 'Morning Warm-Up Trip Setpoint'],
  ['rtu', 'Relief Duct Static Pressure', '0.22 in H2O', 'Relief Duct Static Pressure'],
  ['heater', 'Unit Heater 2 Runtime Hours Exceeded', 'Normal', 'Unit Heater 2 Runtime Alarm / Fault Flag'],
].forEach(function (entry) {
  const shown = labelOf(entry[1], entry[0], entry[2]);
  check(shown === entry[3], entry[1] + ' (' + entry[0] + ') = ' + shown);
});
check(!coverOf('ahu', ['Return Air Carbon Dioxide']).rat, 'a return air carbon dioxide point does not fill the return air temperature line');
check(!coverOf('rtu', ['Relief Duct Static Pressure']).dsp, 'a relief duct static pressure does not fill the duct static pressure line');
check(!coverOf('rtu', ['PHP Low Limit Run']).freezeStat && !coverOf('rtu', ['Zone Temperature Low Limit']).freezeStat, 'a pump low limit run or a zone low limit alarm is no freeze protection');
check(!coverOf('chwp', ['Loop DP Set Pont']).chwdp && !!coverOf('chwp', ['Area A Loop DP']).chwdp && !!coverOf('hwp', ['Area A Loop DP']).hwdp, 'the loop differential pressure fills its line, its setpoint does not');
check(!coverOf('chwp', ['Chiller 1 Condenser Flow']).chwFlow, 'a condenser flow does not fill the chilled water flow line');
check(coverOf('hwp', ['Active LL Setpoint']).hwSetpoint && coverOf('chwp', ['Active Setpoint']).chwSetpoint, 'the active setpoint of a boiler or a chiller fills its setpoint line');
check(coverOf('hwp', ['Flame Signal', 'Burner Status']).boilerStatus === 'Burner Status' && !!coverOf('hwp', ['Flame Signal']).boilerStatus, 'a flame shows that a boiler runs; a status goes first');
check(!coverOf('dhw', ['Water Heater Enable']).dhwHeaterStatus, 'a heater enable does not fill the heater status line');
check(!coverOf('dhw', ['Stack Temperature']).dhwTemp && !!coverOf('dhw', ['DHW Sensor']).dhwTemp, 'the stack temperature is no water temperature');
[['Dom HW Boiler 1', 'dhw'], ['DHW Pump', 'dhw'], ['Chiller Rm Ventilation', 'ef']].forEach(function (entry) {
  const found = sandbox.emProgramNameType(entry[0]);
  check(!!found && found.category === entry[1], entry[0] + ' is ' + entry[1]);
});
['Domestic Hot Water Flow Meter', 'Cooling Coil in Domestic Hot Water Heater Room', 'Chiller System'].forEach(function (name) {
  check(!sandbox.emProgramNameType(name), name + ' gets no type from its name');
});

// A speed is no proof that a fan runs: the status input of the fan fills the fan status line.
check(coverOf('fcu', ['Fan Speed', 'Manual Fan Speed MSV', 'Indoor Fan Status BNI']).fanStatus === 'Indoor Fan Status BNI', 'the fan status line takes the status input, not a speed');
check(!coverOf('fcu', ['Fan Speed', 'Fan Issue']).fanStatus && coverOf('fcu', ['Fan Speed', 'Fan State']).fanStatus === 'Fan State', 'a speed or a fan alarm alone leaves the fan status line open; "Fan State" fills it');
check(coverOf('fcu', ['Cooling Control Temperature']).zoneTemp === 'Cooling Control Temperature', 'a computer room unit: the temperature it controls fills the zone temperature line');
check(!coverOf('ahu', ['Return Air Cooling Enable Setpoint']).coolSP, 'an enable set point of the cooling is no zone cooling set point');
const matrixSource = fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8').replace(/\r\n/g, '\n');
// Round 5: the water of one machine, and points that only look like the line.
[
  ['chwp', 'chwst', 'Evaporator Leaving Water Temperature'], ['chwp', 'chwrt', 'Evaporator Entering Water Temperature'], ['chwp', 'chwst', 'Evaporator Leaving Water Temperature - Unit'],
  ['chwp', 'chwst', 'MCS Lvg Chw Temp'], ['chwp', 'chwrt', 'MCS Ent Chw Temp'], ['chwp', 'chwst', 'System LCHW Temperature'], ['chwp', 'chwrt', 'MCS ECHWTemp'],
  ['chwp', 'chwst', 'Lev Evap Water Temp'], ['chwp', 'chwrt', 'Evaporator Entering Fluid Temperature'], ['chwp', 'chillerEnable', 'ACCU-1 Enable'], ['chwp', 'chillerEvapDP', 'Chiller 1 Evap Diff Pressure'],
  ['hwp', 'hwst', 'Outlet Sensor'], ['hwp', 'hwrt', 'Inlet Sensor'], ['hwp', 'hwSetpoint', 'ModSync Set Point'],
].forEach(function (line) {
  check(coverOf(line[0], [line[2]])[line[1]] === line[2], line[2] + ' fills ' + line[1]);
});
[
  ['chwp', 'chwst', 'Condenser Leaving Water Temperature'], ['chwp', 'chwst', 'Evaporator Saturated Refrigerant Temperature'],
  ['chwp', 'chwrt', 'MCS Ent Cndw Temp'], ['chwp', 'chillerEvapDP', 'Chiller 1 Evaporator Return Pressure'], ['chwp', 'chillerEvapDP', 'Chiller System Controlling DP'],
  ['chwp', 'chwIsoValveCmd', 'CH-1 Condenser Valve Signal'], ['hwp', 'hwSetpoint', 'Hot Water Loop Bypass Control / Setpoint'],
  ['hwp', 'hwSetpoint', 'ModSync Set Point Mode'], ['dhw', 'dhwMixingValve', 'Mixing Valve Error'], ['doas', 'ervWheel', 'Heat Wheel Leaving Air Temperature'],
].forEach(function (line) {
  check(!coverOf(line[0], [line[2]])[line[1]], line[2] + ' does not fill ' + line[1]);
});
check(coverOf('chwp', ['CH-1 Condenser Valve Signal', 'CH-1 Evaporator Valve Signal']).chwIsoValveCmd === 'CH-1 Evaporator Valve Signal', 'the evaporator valve is the chilled water isolation valve');
check(coverOf('dhw', ['Mixing Valve Error', 'Mixing Valve Supply Temperature']).dhwMixingValve === 'Mixing Valve Supply Temperature', 'the mixing valve line takes the water of the valve, not its fault flag');
// Round 5, labels: the unit that a tag names, and names that had a false or cut label.
[
  ['controls', 'RTU-2 Fan Status', 'On', 'Rooftop Unit 2 Fan Status'],
  ['fire', 'Fire Alm Ahu-19', 'Normal', 'Air Handling Unit 19 Fire Alarm / Fault Flag'],
  ['controls', 'ERU-1 - Exhaust Fan 2 Status', 'On', 'Energy Recovery Unit 1 Exhaust Fan 2 Status / State'],
  ['fcu', 'UH-4 Heating Valve Signal', '0.0 V', 'Unit Heater 4 Heating Valve Position'],
  ['doas', 'VCC-X Outside Air Temperature', '40.0', 'Outdoor Air Temperature'],
  ['chwp', 'Module 1 3 Phase Volts', '480.0', 'Module 1 Voltage'],
  ['chwp', 'Demand Levels 4 and 5', 'Off', 'Demand Levels 4 and 5'],
  ['power', 'A-B Input RMS Voltage Above Threshold Alarm', 'Normal', 'Power Equipment Input Voltage A-B Alarm / Fault Flag'],
  ['chwp', 'Oil Sump Temperature', '120.0', 'Chiller Oil Sump Temperature'],
  ['hwp', 'Stack Temperature', '150.0', 'Boiler Stack Temperature'],
  ['hwp', 'Steam Pressure', '5.0', 'Steam Pressure'],
  ['hwp', 'Boiler 1 Low Water Alarm', 'Off', 'Boiler 1 Low Water Alarm / Fault Flag'],
  ['hwp', 'Combustion Air Damper 1 Position', 'Open', 'Combustion Air Damper 1 Position Status / State'],
  ['hwp', 'Combustion Fan Runtime Hours Exceeded', 'Normal', 'Combustion Fan Runtime Alarm / Fault Flag'],
  ['meter', 'Instant Demand', '0.0 cu m/hr', 'Meter Instantaneous Flow'],
  ['meter', 'Instant Demand', '0.0 L/min', 'Meter Instantaneous Flow'],
  ['chwp', 'Cooling Tower Bypass Valve Signal - To Tower', '100.0 %', 'Cooling Tower Bypass Valve Signal (To Tower)'],
  ['ct', 'Tower Bypass Valve Signal', '2.0 V', 'Cooling Tower Bypass Valve Signal'],
  ['rtu', 'Cooling Set Point Signal', '5.7 V', 'Cooling Setpoint Signal'],
  ['hwp', 'Boiler 1 Pump Enable', 'On', 'Boiler 1 Pump Enable Command'],
  ['hwp', 'Boiler 1 Mixing Valve Signal', '5.0 V', 'Boiler 1 Mixing Valve Signal'],
  ['chwp', 'Chilled-Water Bypass Valve', '10.0 %', 'Chilled Water Bypass Valve Position'],
  ['chwp', 'Chiller 1 Latched Failure (Condenser Flow)', 'Normal', 'Chiller 1 Condenser Flow Alarm / Fault Flag'],
  ['chwp', 'Chiller 3 Unavailable', 'Off', 'Chiller 3 Availability Status / State'],
  ['rtu', 'Energy Wheel Supply Air Temperature', '71.25 F', 'Energy Wheel Supply Air Temperature'],
  ['rtu', 'Hot Gas Reheat 1 Enable', 'Off', 'Hot Gas Reheat 1 Enable Command'],
  ['rtu', 'Cooling Stage 1 Status', 'Off', 'Cooling Stage 1 Status / State'],
  ['doas', 'Preheating Valve Signal', '0.0 V', 'Preheating Valve Signal'],
  ['damper', 'Relief Plenum Low Limit Safety Alarm (Manual Reset)', 'Normal', 'Relief Plenum Low Limit Safety Alarm / Fault Flag'],
  ['controls', 'Bypass A-B Voltage', '480.0', 'Bypass Voltage A-B'],
  ['monitoring', 'CHW Cost Today', '16.0', 'Chilled Water Cost (Today)'],
  ['fcu', 'Occupancy Mode', 'Occupied', 'Occupancy Mode Command'],
  ['fcu', 'Relief Fan VFD Enabled, Status Is Off', 'Normal', 'Relief Fan Alarm / Fault Flag (Off While Enabled)'],
  ['ahu', 'Exhaut Fan Status', 'On', 'Exhaust Fan Status'],
].forEach(function (entry) {
  const shown = labelOf(entry[1], entry[0], entry[2]);
  check(shown === entry[3], entry[1] + ' (' + entry[0] + ') = ' + shown);
});
// Another fan proves nothing about the fan of the line.
check(!coverOf('rtu', ['Outside Air Fan Status']).sfStatus && coverOf('rtu', ['Outside Air Fan Status', 'Supply Fan Amps']).sfStatus === 'Supply Fan Amps', 'an outside air fan does not fill the supply fan status line');
check(coverOf('fcu', ['Relief Fan Status', 'Supply Fan Status']).fanStatus === 'Supply Fan Status', 'a fan coil: the supply fan fills the fan status line, not the relief fan');
check(!coverOf('ef', ['RTU-2 Outside Air Fan Status', 'RTU-2 Outside Air Fan Speed']).fanStatus && !coverOf('ef', ['RTU-2 Outside Air Fan Speed']).fanSpeed, 'an exhaust fan: a fan of another unit fills no line');
// A second sensor of another part never fills the table column of the unit.
[
  ['rtu', 'Energy Wheel Supply Air Temperature', null],
  ['rtu', 'Heat Recovery Supply Air Temperature', null],
  ['ahu', 'ERV Supply Fan Status', null],
  ['ahu', 'OA Pre-Coil Temperature', null],
  ['ahu', 'Supply Air Temperature', 'column'],
  ['erv', 'Supply Air Temperature', 'column'],
].forEach(function (entry) {
  const column = sandbox.emMapPointToColumn(entry[1], '', entry[0]);
  check(entry[2] ? !!column : !column, entry[1] + ' (' + entry[0] + ') ' + (entry[2] ? 'has its table column' : 'has no table column'));
});
// The number stands with its part, the medium stays in the label, and a set point signal is no temperature (last label check, 2026-12-29).
[
  ["rtu", "Diagnostic: Demand Defrost Fault A Ckt 1", "0", "Demand Defrost Fault A Circuit 1 Diagnostic"],
  ["fire", "Exhaust Dmpr 2A Failed To Open", "Normal", "Exhaust Damper 2A Failed To Open Alarm / Fault Flag"],
  ["fire", "FCP 2A Status", "3.0", "Fire Command Panel 2A Status"],
  ["heater", "Zone 1 Effective Heating Setpoint ANI", "65.0", "Zone 1 Effective Heating Setpoint"],
  ["chwp", "Sys 1 Compressor 1 Run", "Off", "System 1 Compressor 1 Run Status"],
  ["chwp", "Plant Shutdown Activated - 1 Or More Equipment Systems Unavailable", "Normal", "Plant Shutdown Alarm / Fault Flag"],
  ["chwp", "Chiller 4 Activated - Low Condenser Water Sump Level", "Normal", "Low Condenser Water Sump Level Alarm / Fault Flag"],
  ["chwp", "Chilled Water Pumps Online - Primary", "2.0", "Chilled Water Primary Pump Online Count"],
  ["hwp", "Boiler 1 High Gas Pressure Alarm", "Normal", "High Boiler 1 Gas Pressure Alarm / Fault Flag"],
  ["hwp", "Boiler 1 0-10 Volt Input Status", "0.0 V", "Boiler 1 0-10 V Input Signal"],
  ["hwp", "Boiler 1 Setpoint", "6.1 %", "Boiler 1 Hot Water Supply Temperature Setpoint Signal"],
  ["hwp", "Boiler 1 Setpoint", "120.02", "Boiler 1 Hot Water Supply Temperature Setpoint"],
  ["zone", "GEV-145 Offset ANI", "10.0", "Zone Exhaust Offset"],
  ["erv", "Energy Recovery Coil Leaving Temperature", "60.0 F", "Energy Recovery Coil Leaving Temperature"],
  ["ahu", "Cool Source Status", "Running Normal", "Cool Source Status"],
  ["fcu", "Cool Source Communications Lost", "Normal", "Cool Source Communication Lost Alarm / Fault Flag"],
  ["lighting", "Flash-Warn", "Off", "Flash Warning Command"],
  ["vav", "Heating PID Status", "0.0", "Heating PID Status"],
  ["damper", "RTU-1 Lockout BV", "Run", "Rooftop Unit 1 Lockout Status"],
  ["doas", "Active Supply Air Setpoint", "60.0", "Active Supply Air Temperature Setpoint"],
].forEach(function (entry) {
  const shown = sandbox.emPointPanelInfo(entry[1], entry[0], entry[2]).label;
  check(shown === entry[3], entry[1] + ' (' + entry[0] + ') = ' + shown);
});
// An object literal keeps only the last value of a repeated key: a guard that stands twice is silently lost.
['_EM_CAT_NAME_GUARDS', '_EM_UNKNOWN_ROW_GUARDS', 'EM_KEY_PARTS'].forEach(function (tableName) {
  const start = matrixSource.indexOf('var ' + tableName + ' = {');
  const body = matrixSource.slice(start, matrixSource.indexOf('\n};', start));
  const keys = (body.match(/^  \w+(?=:)/gm) || []).map(function (key) { return key.trim(); });
  check(start > 0 && keys.length > 5 && new Set(keys).size === keys.length, tableName + ' has each key once (' + keys.length + ' keys)');
});

// A type has one name, and the Points panel never cuts a category (2026-12-30).
const typeNameOf = (category) => sandbox.emFormatEquipTypeLabel({ category: category, equipName: 'Unit 1' });
[['furnace', 'Furnace'], ['fcu', 'Fan Coil Unit'], ['doas', 'Dedicated Outdoor Air System'], ['heater', 'Heater']].forEach((pair) => check(typeNameOf(pair[0]) === pair[1], pair[0] + ' = ' + typeNameOf(pair[0])));
sandbox._escHtml = (text) => String(text);
const panelTable = sandbox.emBuildAllPointsTableHtml({ schema: 2, category: 'ahu', equipName: 'AHU-1', pointsRaw: { 'Cooling Valve Capacity GPM': '123.0', 'Supply Air Temperature': '55.0 F' } });
const panelCounts = sandbox.emCountPanelPoints({ schema: 2, category: 'ahu', equipName: 'AHU-1', pointsRaw: { 'Cooling Valve Capacity GPM': '123.0', 'Supply Air Temperature': '55.0 F' } });
check(panelCounts.total === 2 && panelCounts.scored === (panelTable.match(/<span style="background:var\(--accent\);color:#fff;border-radius:3px;padding:1px 5px/g) || []).length, 'the count line of the Points panel equals the table: ' + JSON.stringify(panelCounts)); // skip-ok: no match = 0 blue names
const categoryBadges = panelTable.split('<td').filter((cell) => /border-radius:3px;padding:1px 5px/.test(cell));
check(categoryBadges.length === 2 && categoryBadges.every((cell) => !/ellipsis|nowrap" title/.test(cell)), 'the Points panel shows the full category');
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
