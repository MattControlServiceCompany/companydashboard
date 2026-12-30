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
check(bypassCover.chwSetpoint === 'Loop Bypass Control / Setpoint', 'the PID setpoint fills the setpoint line, the PID output does not');
check(sandbox.emProgramNameType('Chiller 1 Condenser Water Exercise').category === 'controls', 'a condenser water exercise program is a controls program');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
