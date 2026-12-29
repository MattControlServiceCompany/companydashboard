// tools/test-covered-cells-2026-12-29.js: a covered cell of the audit is backed by a point that fits its key (backlog b1ef7486). SYNTHETIC rows only.
// Run: node tools/test-covered-cells-2026-12-29.js
// A command point never covers its feedback key, a PID or a plant supply point never covers a zone or air key, tower water is not swapped.
// CH_TEST_ROOT (optional) = another repo root, used to prove that each new test fails on the old code.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = process.env.CH_TEST_ROOT || path.join(__dirname, '..');
let passed = 0, failed = 0;
function check(cond, msg) { if (cond) { passed++; console.log('PASS ' + msg); } else { failed++; console.log('FAIL ' + msg); } }
const noop = () => {};
const sandbox = {
  console: { log() {}, warn() {}, info() {}, error() {} }, window: {}, sget: (k, fb) => fb, sset: () => Promise.resolve(),
  DB: { get() {}, set() {}, isReady: () => true }, getUDBldgs: () => [], getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }), showToast: noop,
  document: { addEventListener: noop, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, setAttribute: noop, appendChild: noop, classList: { add: noop, remove: noop } }), body: { appendChild: noop }, head: { appendChild: noop }, readyState: 'complete' },
  localStorage: { getItem: () => null, setItem: noop }, setTimeout, clearTimeout, Intl, navigator: {}, addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addListener: noop }),
};
sandbox.window = sandbox;
vm.createContext(sandbox);
['lib/date-helpers.js', 'app/data/point-types-agreed.js', 'app/equipment-matrix.js', 'app/report-engine.js'].forEach((file) => {
  vm.runInContext(fs.readFileSync(path.join(REPO, file), 'utf8'), sandbox, { filename: file });
});
let counter = 0;
// The keys that the points of a synthetic row cover, as { key: pointName }.
function covered(category, pointNames, valueOf) {
  const raw = {};
  pointNames.forEach((n) => (raw[n] = valueOf ? valueOf(n) : '1'));
  const row = { id: 'T' + ++counter, building: 'B', equipName: 'Unit ' + counter, category, points: Object.assign({}, raw), pointsRaw: raw };
  const out = {};
  sandbox.emComputeCompliance(row).coveredPoints.forEach((c) => (out[c.categoryKey] = c.pointName));
  return out;
}

// 1: a supply fan VFD speed output is the command: it does not cover the speed feedback; a feedback name does
let c = covered('ahu', ['Supply Fan VFD Speed']);
check(!c.sfSpeed, '1: "Supply Fan VFD Speed" does not cover supply fan speed feedback (' + c.sfSpeed + ')');
c = covered('ahu', ['Supply Fan VFD Speed', 'Supply Fan VFD Speed Feedback']);
check(!!c.sfSpeed, '1 near miss: "Supply Fan VFD Speed Feedback" covers supply fan speed feedback');

// 2: a PID set point of an air unit is no zone set point; the occupied set point of the zone is
c = covered('ahu', ['Cooling PID / Setpoint', 'Heating PID / Setpoint']);
check(!c.coolSP && !c.htgSP, '2: PID set points of an air unit do not cover the zone set points (' + c.coolSP + ',' + c.htgSP + ')');
c = covered('ahu', ['Setpoint / Cooling Occupied Setpoint', 'Setpoint / Heating Occupied Setpoint']);
check(!!c.coolSP && !!c.htgSP, '2 near miss: the occupied set points cover the zone set points');

// 3: a damper status input is no damper command
c = covered('ahu', ['Outside Air Damper Status']);
check(!c.oaDampCmd, '3: "Outside Air Damper Status" does not cover the outside air damper command (' + c.oaDampCmd + ')');
c = covered('ahu', ['Outside Air Damper Command']);
check(!!c.oaDampCmd, '3 near miss: "Outside Air Damper Command" covers it');

// 4: the supply water of a heat or cool source is no supply air temperature
c = covered('ahu', ['Heat Source Supply', 'Cool Source Supply']);
check(!c.sat, '4: heat and cool source supply do not cover the supply air temperature (' + c.sat + ')');
c = covered('ahu', ['Supply Air Temperature']);
check(!!c.sat, '4 near miss: "Supply Air Temperature" covers it');

// 5: water from the towers is the supply side, water to the towers is the return side
c = covered('ct', ['Condenser Water Temp From Towers', 'Condenser Water Temp To Towers']);
check(c.cwst === 'Condenser Water Temp From Towers' && c.cwrt === 'Condenser Water Temp To Towers', '5: from towers = supply, to towers = return (' + c.cwst + ' / ' + c.cwrt + ')');

// 6: one "Fan" output of a fan powered box is the command; it does not cover the fan status
c = covered('fpb', ['Fan'], () => 'On');
check(!c.termFanStatus && !!c.termFanEnable, '6: one "Fan" covers the fan enable and not the fan status (' + c.termFanStatus + ')');
c = covered('fpb', ['Fan', 'Fan Status'], () => 'On');
check(c.termFanStatus === 'Fan Status', '6 near miss: a "Fan Status" point covers the fan status');

// 7: a bare PID object is no hot water set point; a heating set point is
c = covered('hwp', ['Hot Water Staging PID']);
check(!c.hwSetpoint, '7: a bare PID object does not cover the hot water set point (' + c.hwSetpoint + ')');
c = covered('hwp', ['Heating Set Point']);
check(!!c.hwSetpoint, '7 near miss: "Heating Set Point" covers it');

// 8: a flag that names a cause is no pump status
c = covered('chwp', ['CHW Pumps Running Due To AHU Low Limt Trip']);
check(!c.pchwpStatus, '8: "... Running Due To ... Trip" does not cover the pump status (' + c.pchwpStatus + ')');
c = covered('chwp', ['Chilled Water Pump 1 Status']);
check(!!c.pchwpStatus, '8 near miss: "Chilled Water Pump 1 Status" covers it');

// 9: a plant part that no plant owns stays a row of the audit
function row(name, category, names) {
  const raw = {};
  names.forEach((n) => (raw[n] = '1'));
  return { id: 'B9||' + name, building: 'B9', equipName: name, category, points: Object.assign({}, raw), pointsRaw: raw, srcRows: undefined };
}
const plantNames = ['Chiller 1 Status', 'Chilled Water Pump 1 Status', 'Chilled Water Supply Temperature'];
let out = sandbox.a36AuditableRows([row('Chiller System - Alpha', 'chwp', plantNames), row('Cooling Loop - Beta', 'chwp', plantNames), row('Multistack Chiller Interface', 'chwp', ['Chiller 1 Status'])]);
check(out.some((r) => r.equipName === 'Multistack Chiller Interface'), '9: a part with no owner stays a row (' + out.map((r) => r.equipName).join(' | ') + ')');
out = sandbox.a36AuditableRows([row('Chiller Plant A - Site', 'chwp', plantNames), row('Chiller Plant B - Site', 'chwp', plantNames), row('Chiller Plant A Chiller 1', 'chwp', ['Chiller 1 Enable'])]);
check(!out.some((r) => r.equipName === 'Chiller Plant A Chiller 1') && out.length === 2, '9 near miss: a part with an owner folds into it (' + out.map((r) => r.equipName).join(' | ') + ')');

// 10: open types (synthetic names): a zone-temperature-only program is a room monitor; a security system is security; a glycol feeder is plumbing
const typeOf = (name, points) => sandbox.emOwnProgramType(name, points, '');
let kind = typeOf('Room 1', ['High Zone Temperature', 'Low Zone Temperature', 'Schedule', 'Zone Temp', 'Virtual Zone Temperature', 'Demand Level']);
check(kind && kind.category === 'monitoring', '10: a program that reads only the zone temperature is a room monitor (' + (kind && kind.category) + ')');
kind = typeOf('Room 2', ['Zone Temp', 'Schedule', 'Supply Fan Enable']);
check(!kind || kind.category !== 'monitoring', '10 near miss: a zone temperature program with a supply fan is not a room monitor (' + (kind && kind.category) + ')');
kind = typeOf('Security System - Alpha', ['Binary Input Is On', 'Binary Input']);
check(kind && kind.category === 'security', '10: a security system is security (' + (kind && kind.category) + ')');
kind = typeOf('Glycol Feeder 2', ['Glycol Feeder 1 Low Level Alarm', 'Alarm']);
check(kind && kind.category === 'plumbing', '10: a glycol feeder is plumbing (' + (kind && kind.category) + ')');
kind = typeOf('Glycol Feeder', ['Glycol Feeder 1 Low Level Alarm', 'Alarm']);
check(kind && kind.category === 'plumbing', '10: a glycol feeder is plumbing (' + (kind && kind.category) + ')');

// 11: the lighting program parameters circuitXXX and PanelXXX get a full label.
const panelLabel = (category, name, value) => sandbox.emPointPanelInfo(name, category, value).label;
check(panelLabel('lighting', 'circuitXXX', '1') === 'Lighting Circuit Number', '11: circuitXXX is the lighting circuit number (' + panelLabel('lighting', 'circuitXXX', '1') + ')');
check(panelLabel('lighting', 'PanelXXX', '1') === 'Lighting Panel Number', '11: PanelXXX is the lighting panel number (' + panelLabel('lighting', 'PanelXXX', '1') + ')');
check(panelLabel('lighting', 'Circuit 12 Status', '1') !== 'Lighting Circuit Number', '11 near miss: a real circuit point keeps its own label (' + panelLabel('lighting', 'Circuit 12 Status', '1') + ')');
check(panelLabel('ahu', 'HP Low Limit Run', 'Off') === 'HP Low Limit Run Status / State', '11 near miss: HP Low Limit Run keeps its letters, no proof for a pump name (' + panelLabel('ahu', 'HP Low Limit Run', 'Off') + ')');

// 12: an exhaust fan is not the terminal fan; a bare "Fan" next to an exhaust fan enable stays the terminal fan command
c = covered('fpb', ['Fan', 'Exhaust Fan Enable'], () => 'On');
check(!c.termFanStatus && c.termFanEnable === 'Fan', '12: "Fan" next to "Exhaust Fan Enable" is the terminal fan enable, not the status (' + c.termFanEnable + ' / ' + c.termFanStatus + ')');
c = covered('fpb', ['Exhaust Fan Enable'], () => 'On');
check(!c.termFanEnable, '12: "Exhaust Fan Enable" alone does not cover the terminal fan enable (' + c.termFanEnable + ')');
c = covered('fpb', ['Terminal Fan Enable Command'], () => 'On');
check(!!c.termFanEnable, '12 near miss: "Terminal Fan Enable Command" covers the terminal fan enable');

// 13: a label keeps the number or the letter of the name; a unit tag on its own row type is not a qualifier
check(panelLabel('ahu', 'Cooling Stage 2', '1') === 'Cooling Stage 2', '13: "Cooling Stage 2" keeps the stage (' + panelLabel('ahu', 'Cooling Stage 2', '1') + ')');
check(panelLabel('chwp', 'Cooling Tower 2 Fan Reverse', 'On') === 'Cooling Tower 2 Fan Reverse Command', '13: "Cooling Tower 2 Fan Reverse" keeps the tower number (' + panelLabel('chwp', 'Cooling Tower 2 Fan Reverse', 'On') + ')');
check(panelLabel('chwp', 'Compressor 1 Min RPM', '10') !== panelLabel('chwp', 'Compressor 2 Min RPM', '10'), '13: two compressors do not share one label');
check(typeof sandbox.emKeepQualifier === 'function' && sandbox.emKeepQualifier('Cooling Stage 2', 'Cooling Stage 2 Status', 'ahu') === 'Cooling Stage 2 Status', '13 near miss: a label that has the number is not changed');
check(typeof sandbox.emKeepQualifier === 'function' && sandbox.emKeepQualifier('AHU-1 - Cooling Enabled', 'Air Handler Cooling Enable Status', 'ahu') === 'Air Handler Cooling Enable Status', '13 near miss: the unit tag on an air handler row is not a qualifier');
check(typeof sandbox.emKeepQualifier === 'function' && sandbox.emKeepQualifier('AHU-3 Communications Failure', 'Communication Alarm / Fault Flag', 'controls') !== 'Communication Alarm / Fault Flag', '13: on a controller row that holds several units the unit number stays');

// 14: a heating valve command is the enable of a hot water heater; a status of the valve and an electric unit heater with no output are not
c = covered('heater', ['Heating Valve 1'], () => '0.0 %');
check(c.enable === 'Heating Valve 1', '14: "Heating Valve 1" fills the heater enable (' + c.enable + ')');
c = covered('heater', ['Heating Valve Status'], () => 'Open');
check(!c.enable, '14 near miss: a valve status does not fill the heater enable (' + c.enable + ')');
c = covered('heater', ['Unit Heater Amperage', 'Unit Heater Runtime Hours Exceeded'], (n) => (/Amperage/.test(n) ? '3.5 A' : 'Normal'));
check(!c.enable, '14 near miss: an electric unit heater with no output stays a gap (' + c.enable + ')');

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
