// tools/test-em-class-rules-2026-12-05.js: rules R1-R12 type rows the name pass left as other or monitoring (app/equipment-matrix.js).
// Run: node tools/test-em-class-rules-2026-12-05.js
// Loads the real app/equipment-matrix.js into a vm sandbox. SYNTHETIC fixtures only (no client data, no client names).
//   R1  hot deck temp + cold deck temp + supply fan, no zone damper -> ahu, subtype mtz
//   R2  air flow + air flow set point + air source mode + air source minimum + zone temp, no fan/DX/drive -> vav
//   R3  name DWH (typo of DHW) -> dhw            R4  cooling tower fan + condenser water pump -> ct
//   R5  weather feed (current temperature + forecast day) -> sensor
//   R6  shades up/down or minimum dim level, no zone temp, no supply fan -> lighting
//   R7  security system output -> security       R8  emergency air distribution shutoff / shutdown, <= 10 points -> lifesafety
//   R9  names: refrigerator monitor, building static pressure, low limit receiver -> monitoring
//   R11 perimeter heat valve command, no zone temp -> heater (strong: the row is retyped)
//   R12 zone cooling damper command + cool source mode + zone temp, no airflow -> zone (the rule 3 result)
//   R10 removed: heater points never add units of their own. R13 (2026-12-09): a program with an enable and a status point of its own heaters and no fan,
//   airflow or damper point is ONE heater (one BAS program = one unit, Matt 2026-12-09)
// Each rule changes only rows typed other or monitoring; a typed row (ahu, chwp, fcu, vav ...) is never re-typed.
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
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8'), sandbox, { filename: 'app/equipment-matrix.js' });
const verify = sandbox.emVerifyTypeByPoints;
const classify = sandbox.emClassifyEquipType;

function pts(names) {
  const o = {};
  names.forEach((n) => (o[n] = '1'));
  return o;
}
function run(category, equipName, names) {
  return verify({ category, equipName, pointValues: pts(names) });
}
const COMMON = ['Zone Status', 'Schedule', 'Outside Air Dry Bulb'];

// ---- R1: dual-deck air handler ----
const DECK = ['Hot Deck Temperature', 'Cold Deck Temperature', 'Mixed Air Temperature', 'Economizer Damper Signal', 'Supply Fan Enable', 'Supply Fan Status', 'Heating Valve', 'Cooling Valve', 'Zone Temperature 1', 'Zone Temperature 2', 'Dirty Filter'].concat(COMMON);
check(classify('ASU-2') === 'monitoring', 'name pass still files an ASU-n tag as monitoring (the points decide)');
let r = run('monitoring', 'ASU-2', DECK);
check(r.category === 'ahu' && r.subtype === 'mtz' && r.rule === 'R1', 'R1: hot + cold deck temp + supply fan, no zone damper is ahu / mtz (got ' + r.category + ', ' + r.subtype + ', ' + r.rule + ')');
r = run('other', 'Unit 7', DECK);
check(r.category === 'ahu' && r.subtype === 'mtz', 'R1: a row typed other is also typed ahu / mtz');
r = run('ahu', 'AHU-1', DECK);
// 2026-12-29: the own points of the unit (air-unit) type it before rule 13 is reached; the type stays the same (ahu / mtz).
check(r.category === 'ahu' && r.subtype === 'mtz' && (r.rule === '13' || r.rule === 'air-unit'), 'R1 near miss: a sibling typed ahu by name keeps the same ahu / mtz result (got rule ' + r.rule + ')');
r = run('monitoring', 'ASU-2', DECK.concat(['Zone Damper Position']));
check(r.rule !== 'R1' && r.category !== 'ahu', 'R1 near miss: a zone damper point stops R1 (got ' + r.category + ', ' + r.rule + ')');
r = run('monitoring', 'ASU-2', DECK.filter((p) => !/Supply Fan/.test(p)));
check(r.rule !== 'R1', 'R1 near miss: no supply fan is not R1 (got ' + r.rule + ')');
r = run('monitoring', 'ASU-2', DECK.filter((p) => p !== 'Cold Deck Temperature'));
check(r.rule !== 'R1', 'R1 near miss: hot deck temperature only is not R1 (got ' + r.rule + ')');
r = run('fcu', 'FC-1', DECK);
check(r.category === 'fcu', 'R1 near miss: a row typed fcu stays fcu (got ' + r.category + ')');

// ---- R2: VAV with an airflow set point and no damper position ----
const VAVNOD = ['Air Flow', 'Air Flow Set Point', 'Flow Control', 'Air Source Mode', 'Air Source Minimum', 'Air Source Status', 'Air Source Duct Static', 'Zone Temperature'].concat(COMMON);
r = run('other', 'Closet 111', VAVNOD);
check(r.category === 'vav' && r.rule === 'R2', 'R2: air flow + set point + air source mode + minimum + zone temp is vav (got ' + r.category + ', ' + r.rule + ')');
r = run('monitoring', 'Closet 111', VAVNOD);
check(r.category === 'vav' && r.rule === 'R2', 'R2: a row filed as monitoring is also vav');
const LAB = ['Hood Air Flow Feedback', 'Valve Flow Feedback', 'Jam Alarm', 'Air Source Mode', 'Air Source Minimum', 'Air Source Status', 'Zone Temperature'].concat(COMMON);
r = run('monitoring', 'Lab Control', LAB);
check(r.category === 'monitoring' && r.rule !== 'R2', 'R2 near miss: a lab air valve controller (flow feedback, no air flow set point) is not vav (got ' + r.category + ', ' + r.rule + ')');
r = run('other', 'Closet 111', VAVNOD.concat(['Supply Fan Status']));
check(r.rule !== 'R2', 'R2 near miss: a supply fan stops R2 (got ' + r.rule + ')');
r = run('other', 'Closet 111', VAVNOD.concat(['Compressor 1']));
check(r.rule !== 'R2', 'R2 near miss: a compressor stops R2 (got ' + r.rule + ')');
r = run('other', 'Closet 111', VAVNOD.filter((p) => p !== 'Air Source Minimum'));
check(r.rule !== 'R2', 'R2 near miss: without air source minimum is not R2 (got ' + r.rule + ')');
r = run('fpb', 'Box 3', VAVNOD);
check(r.category === 'fpb', 'R2 near miss: a row typed fpb stays fpb (got ' + r.category + ')');

// ---- R3: DWH name ----
check(classify('DWH-1') === 'dhw' && classify('DWH-2') === 'dhw' && classify('Mech Room - DWH 1') === 'dhw', 'R3: DWH-1, DWH-2 and a DWH name are dhw');
check(classify('DWHX-1') !== 'dhw' && classify('Midwhite') !== 'dhw', 'R3 near miss: a longer word that contains dwh is not dhw');

// ---- R4: cooling tower system ----
const CT = ['Cooling Tower 1 Fan Enable', 'Cooling Tower 1 Fan Speed', 'Cooling Tower 1 Fan Status', 'Condenser Water Pump 1 Status', 'Condenser Water Pump 2 Status', 'Tower Bypass Valve', 'Chemical Treatment Pump'];
r = run('other', 'Tower System', CT);
check(r.category === 'ct' && r.rule === 'R4', 'R4: cooling tower fan + condenser water pump is ct (got ' + r.category + ', ' + r.rule + ')');
r = run('chwp', 'Chilled Water System', CT.concat(['Chiller 1 Status', 'Chilled Water Pump 1 Status']));
check(r.category === 'chwp', 'R4 near miss: a row typed chwp stays chwp (got ' + r.category + ')');
r = run('other', 'Tower System', CT.filter((p) => !/Condenser Water Pump/.test(p)));
check(r.rule !== 'R4', 'R4 near miss: a tower fan without a condenser water pump is not R4 (got ' + r.rule + ')');

// ---- R5: weather feed ----
const WX = ['Current Temperature', 'Wind Speed', 'Current Wind Speed', 'Forecast Day 0 High', 'Forecast Day 1 High', 'Forecast Day 2 Low'];
r = run('other', 'Weather Feed', WX);
check(r.category === 'sensor' && r.rule === 'R5', 'R5: current temperature + forecast day is sensor (got ' + r.category + ', ' + r.rule + ')');
r = run('other', 'Weather Feed', ['Current Temperature', 'Wind Speed']);
check(r.rule !== 'R5', 'R5 near miss: current temperature without a forecast day is not R5 (got ' + r.rule + ')');

// ---- R6: shades / daylight dimming ----
r = run('other', 'Shade Panel 4', ['Shades Up', 'Shades Down', 'Panel 4 Circuit 3 Relay 2']);
check(r.category === 'lighting' && r.rule === 'R6', 'R6: shades up / down is lighting (got ' + r.category + ', ' + r.rule + ')');
r = run('other', 'Dimming Calibration', ['Minimum Dim Level', 'Calibrate']);
check(r.category === 'lighting' && r.rule === 'R6', 'R6: minimum dim level is lighting (got ' + r.category + ', ' + r.rule + ')');
r = run('other', 'Shade Zone', ['Shades Up', 'Shades Down', 'Zone Temperature']);
check(r.rule !== 'R6', 'R6 near miss: a zone temperature stops R6 (got ' + r.rule + ')');
r = run('other', 'Shade Unit', ['Shades Up', 'Supply Fan Status']);
check(r.rule !== 'R6', 'R6 near miss: a supply fan stops R6 (got ' + r.rule + ')');
r = run('ahu', 'AHU-3', ['Shades Up']);
check(r.category === 'ahu', 'R6 near miss: a row typed ahu stays ahu');

// ---- R7: security system output ----
r = run('other', 'Security Panel', ['Security System Output', 'Security Input Status']);
check(r.category === 'security' && r.rule === 'R7', 'R7: security system output is security (got ' + r.category + ', ' + r.rule + ')');
r = run('vav', 'VAV-1', ['Security System Output']);
check(r.category === 'vav', 'R7 near miss: a row typed vav stays vav');

// ---- R8: emergency air distribution shutoff ----
r = run('other', 'Emergency Air Shutoff', ['Emergency Air Distribution Shutoff Activated', 'Emergency Shutdown', 'Network Offline']);
check(r.category === 'lifesafety' && /^(?:R8|name-life-safety)$/.test(r.rule), 'R8 (or the name "emergency shutoff", 2026-12-29): emergency air distribution shutoff, few points, is lifesafety (got ' + r.category + ', ' + r.rule + ')');
r = run('other', 'Emergency Air Shutoff', ['Emergency Shutdown', 'Zone Temperature']);
check(r.rule !== 'R8', 'R8 near miss: a zone temperature stops R8 (got ' + r.rule + ')');
const MANY = ['Emergency Shutdown'];
for (let i = 0; i < 11; i++) MANY.push('Status ' + i + ' Info');
r = run('other', 'Emergency Air Shutoff', MANY);
check(r.rule !== 'R8', 'R8 near miss: more than ten points is not R8 (got ' + r.rule + ')');
r = run('lifesafety', 'Emergency Ventilation Shutdown', ['Emergency Shutdown']);
check(r.category === 'lifesafety', 'R8: a sibling typed lifesafety stays lifesafety');

// ---- R9: monitor names ----
check(classify('Refrigerator Monitoring') === 'monitoring', 'R9: Refrigerator Monitoring is monitoring');
check(classify('Building Static Pressure') === 'monitoring', 'R9: Building Static Pressure is monitoring');
check(classify('Low Limit Receiver MS') === 'monitoring' && classify('Low Limit Receiver RE') === 'monitoring', 'R9: Low Limit Receiver rows are monitoring');
check(classify('Building Pressure') === 'monitoring' && classify('Freezer Monitoring') === 'monitoring', 'R9: the sibling names are unchanged');
check(classify('Boiler Plant Static Pressure') !== 'monitoring', 'R9 near miss: a boiler plant static pressure name is not caught by the building rule');

// ---- R10: radiant / baseboard heaters ----
const HEAT = ['Radiant Heater 1 Enable', 'Radiant Heater 1 Status', 'Radiant Heater 1 Amperage', 'Radiant Heater 2 Enable', 'Radiant Heater 2 Status'];
r = run('other', 'Book Drop', HEAT);
check(r.category === 'heater' && r.rule === 'R13', 'R13: a program of its own radiant heaters (enable + status) left as other is ONE heater (got ' + r.category + ', ' + r.rule + ')');
const BB = ['Baseboard Heater 1.1 Enable', 'Baseboard Heater 1.1 Status', 'Baseboard Heater 1.1 Amperage', 'Zone Temperature', 'Zone Cooling Setpoint', 'High Zone Temperature Alarm'];
r = run('monitoring', 'Baseboard Zone 1-1', BB);
check(r.category === 'heater' && r.rule === 'R13', 'R13: a baseboard heater zone program filed as monitoring is ONE heater (got ' + r.category + ', ' + r.rule + ')');
r = run('monitoring', 'Room 12 | Zone 12', ['Zone Temperature', 'CUH-18 Enable', 'CUH-18 Status']);
check(r.rule !== 'R13', 'R13 near miss: a zone program with tagged CUH points is not R13 (got ' + r.category + ', ' + r.rule + ')');
r = run('monitoring', 'Heater Zone', BB.concat(['Supply Fan Status']));
check(r.rule !== 'R13', 'R13 near miss: a supply fan point stops R13 (got ' + r.category + ', ' + r.rule + ')');
r = run('monitoring', 'Heater Zone', ['Baseboard Heater 1 Status', 'Zone Temperature']);
check(r.rule !== 'R13', 'R13 near miss: a status point and no enable point is not R13 (got ' + r.category + ', ' + r.rule + ')');
r = run('other', 'Room 5', ['Zone Temperature', 'Zone Cooling Setpoint', 'High Zone Temperature Alarm']);
check(r.category === 'monitoring' && r.rule === '16', 'R10 near miss: a zone temperature with no heater points stays a room monitor by rule 16 (got ' + r.category + ', ' + r.rule + ')');
r = run('fcu', 'FU-1', BB.concat(['Supply Fan Status']));
check(r.category === 'fcu', 'R10 near miss: a row typed fcu stays fcu (got ' + r.category + ')');
r = run('heater', 'Baseboard Heater West', BB);
check(r.category === 'heater', 'R10: a row typed heater stays heater');

// ---- R11: perimeter heat valve program ----
const PH = ['Perimeter Heat 1 Valve Command', 'Perimeter Heat 2 Valve Command', 'Perimeter Heat 1 Heating Enable', 'Heat Source Mode'];
r = run('other', 'Floor Perimeter Heat', PH);
check(r.category === 'heater' && r.rule === 'R11', 'R11: perimeter heat valve command, no zone temp, is heater (got ' + r.category + ', ' + r.rule + ')');
r = run('monitoring', 'Floor Perimeter Heat', PH);
check(r.category === 'heater' && r.rule === 'R11', 'R11: a row filed as monitoring is also heater');
r = run('other', 'Floor Perimeter Heat', PH.concat(['Zone Temperature']));
check(r.rule !== 'R11' && r.category !== 'heater', 'R11 near miss: a perimeter heat row with a zone temp stays out of R11 (got ' + r.category + ', ' + r.rule + ')');
r = run('other', 'Floor Perimeter Heat', ['Perimeter Heat Status', 'Heating Enable']);
check(r.rule !== 'R11', 'R11 near miss: no perimeter heat valve point is not R11');
r = run('fcu', 'FCU-1', PH);
check(r.category === 'fcu', 'R11 near miss: a row typed fcu stays fcu (got ' + r.category + ')');
r = run('heater', 'Perimeter Heat', PH);
check(r.category === 'heater', 'R11: a row typed heater stays heater');

// ---- R12: cooling zone damper terminal ----
const CZ = ['Zone Temperature', 'Zone Cooling Damper Command', 'Cool Source Mode', 'Cool Source Status', 'Cool Source Supply Temperature', 'Zone Cooling Setpoint'];
r = run('other', 'Zone 7', CZ);
check(r.category === 'zone' && r.subtype === '' && r.rule === 'R12', 'R12: cooling damper command + cool source mode + zone temp, no airflow, is zone with rule 3 subtype (got ' + r.category + ', ' + r.subtype + ', ' + r.rule + ')');
r = run('monitoring', 'Zone 7', CZ);
check(r.category === 'zone' && r.rule === 'R12', 'R12: a row filed as monitoring is also zone');
r = run('other', 'Zone 7', CZ.concat(['Air Flow']));
check(r.rule !== 'R12', 'R12 near miss: an airflow point stops R12 (got ' + r.category + ', ' + r.rule + ')');
r = run('other', 'Zone 7', CZ.filter((p) => !/Zone Temperature/.test(p)));
check(r.rule !== 'R12', 'R12 near miss: no zone temp is not R12');
r = run('other', 'Zone 7', CZ.filter((p) => !/Cool Source Mode/.test(p)));
check(r.rule !== 'R12', 'R12 near miss: no cool source mode is not R12');
r = run('vav', 'VAV-3', CZ);
check(r.category === 'vav', 'R12 near miss: a row typed vav stays vav (got ' + r.category + ')');
r = run('zone', 'Zone 7', CZ);
check(r.category === 'zone', 'R12: a row typed zone stays zone');

// ---- side finding: an Energy Dashboard calculation row is not audited as a chilled water plant ----
// The row loads as other, but its chilled water kW / cost points make emPlantCategory return chwp, and the audit takes that type. The audit's
// non-equipment name filter (_NON_EQUIP_NAME_RE, report-engine.js) names it, so the audit leaves it out.
const RE = fs.readFileSync(path.join(REPO, 'app/report-engine.js'), 'utf8');
const nonEquipSrc = (RE.match(/var _NON_EQUIP_NAME_RE =\s*\/(.*)\/i;/) || [])[1];
const nonEquip = nonEquipSrc ? new RegExp(nonEquipSrc, 'i') : null;
check(!!nonEquip, 'the non-equipment name filter is found in report-engine.js');
if (nonEquip) {
  check(nonEquip.test('Energy Dashboard - XYZ') && nonEquip.test('Energy Dashboard'), 'Energy Dashboard names are filtered out of the audit');
  check(!nonEquip.test('Chilled Water Plant') && !nonEquip.test('CHWS - Main') && !nonEquip.test('Boiler Plant'), 'near miss: a real chilled water or boiler plant name is not filtered');
  check(nonEquip.test('Weather') && nonEquip.test('Fire Pump 1'), 'the existing filter entries still match');
}
const DASH = {};
['CW DP', 'CHW kW', 'Plant kW', 'Chiller 1 Status', 'CHWP 1 Status', 'Chilled Water Cost'].forEach((n) => (DASH[n] = '1'));
const dashRow = { category: 'other', equipName: 'Energy Dashboard - XYZ', points: DASH };
check(sandbox.emPlantCategory(dashRow) === 'chwp', 'the cause: the points of an Energy Dashboard row read as a chilled water plant (emPlantCategory chwp), so the name filter must exclude it (got ' + sandbox.emPlantCategory(dashRow) + ')');

// ---- emTerminalConfig.heatValve (2026-12-09, Blue Valley review): a heating valve point of the terminal's own; an "Air Source ..." copy is not one ----
const tc = (names) => { const o = {}; names.forEach((n) => (o[n] = '1')); return sandbox.emTerminalConfig(o); };
check(tc(['Hot Deck Flow Control', 'Cold Deck Flow Control', 'Zone Temperature']).heatValve === false, 'heatValve: a dual-duct unit with deck flow controls only has no heating valve point');
check(tc(['Hot Deck Flow Control', 'Air Source Heating Valve', 'Zone Temperature']).heatValve === false, 'heatValve: an Air Source copy of the air handler valve is not the unit valve');
check(tc(['Reheat Valve Command', 'Zone Temperature']).heatValve === true && tc(['Radiant Heating Valve Signal']).heatValve === true && tc(['HW Valve']).heatValve === true, 'heatValve: reheat, radiant heating and HW valve points count');
check(tc(['Cooling Valve Command']).heatValve === false, 'heatValve near miss: a cooling valve is not a heating valve');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
