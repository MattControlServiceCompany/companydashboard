#!/usr/bin/env node
// Test for the humidity guard by label (items e14dbf08, de0d49e5). Synthetic cases only.
// A dead or impossible humidity reading on a generic-label point ("Primary Humidity Sensor") is a sensor deficiency, and it gets a review flag.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = process.env.CH_TEST_ROOT || path.resolve(__dirname, '..');
const sandbox = { console, window: {}, document: undefined, sget: (k, f) => f, sset: () => Promise.resolve(), DB: { get() {}, set() {}, isReady: () => true }, getUDBldgs: () => [], getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }), showToast() {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'app/data/point-types-agreed.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'app/equipment-matrix.js'), 'utf8'), sandbox);
const deficiencies = vm.runInContext('emGetSensorDeficiencies', sandbox);
const check = vm.runInContext('emCheckPointLabel', sandbox);
const codes = (name, cat, val) => check(name, cat, val).map((i) => i.code);
let pass = 0, fail = 0;
function expect(desc, ok) { if (ok) pass++; else { fail++; console.log('FAIL ' + desc); } }
let n = 0;
const unit = (points) => ({ id: 'u' + ++n, building: 'B', equipName: 'Outside Air Conditions ' + n, category: 'sensor', schema: 2, pointsRaw: points });
// Guard by label
let found = deficiencies(unit({ 'Primary Humidity Sensor': '0.0 %rh', 'Secondary Humidity Sensor': '76.0', 'Outside Air Humidity': '76.0 %rh' }));
expect('guard: a 0.0 %rh Primary Humidity Sensor is one failed deficiency', found.length === 1 && found[0].status === 'failed' && found[0].col === 'zoneRelativeHumidity' && found[0].raw === '0.0 %rh');
found = deficiencies(unit({ 'Primary Humidity Sensor': '-25.0 %rh', 'Secondary Humidity Sensor': '73.87' }));
expect('guard: a -25.0 %rh reading is failed', found.length === 1 && found[0].status === 'failed');
found = deficiencies(unit({ 'Local Humidity Sensor': '0.0 %rh', 'Network Humidity Sensor': '62.5' }));
expect('guard: Local Humidity Sensor at 0.0 %rh is failed', found.length === 1);
// Only a physical sensor is priced. A 0.11 reading may be a 0-1 scale, so it gets no flag (rule: flag at or below 0 or above 105) and no line.
expect('group B: Return Air Humidity 0.11 %rh on an RTU: no priced line', deficiencies({ id: 'r1', building: 'B', equipName: 'RTU-1', category: 'rtu', schema: 2, pointsRaw: { 'Return Air Humidity': '0.11 %rh' } }).length === 0);
//  Groups A-D: a flag and no priced line.
const cases = [
  ['A: Outside Air Humidity 0.0 on a sump pump unit', 'hwp', 'Outside Air Humidity', '0.0'],
  ['A: Outside Air Humidity above 100', 'sensor', 'Outside Air Humidity', '140.0 %rh'],
  ['B: Return Air Humidity 0.0 %rh on a DOAS', 'doas', 'Return Air Humidity', '0.0 %rh'],
  ['C: Evap_In_Humidity 0.0 on a chiller plant', 'chwp', 'Evap_In_Humidity', '0.0'],
  ['C: AmbientHumidity 0.0 on a chiller plant', 'chwp', 'AmbientHumidity', '0.0'],
  ['D: Weather Service Humidity Sensor -99.0', 'sensor', 'Weather Service Humidity Sensor', '-99.0'],
  ['D: Network Humidity Sensor -50.0', 'sensor', 'Network Humidity Sensor', '-50.0'],
  ['D: Humidity Average 3 -1.0', 'ahu', 'Humidity Average 3', '-1.0'],
];
cases.forEach(([desc, cat, name, val]) => {
  const u = { id: 'g' + ++n, building: 'B', equipName: 'U' + n, category: cat, schema: 2, pointsRaw: { [name]: val } };
  expect('group ' + desc + ': no priced line', deficiencies(u).length === 0);
  expect('group ' + desc + ': review flag', codes(name, cat, val).indexOf('valueFault') !== -1);
});
expect('guard: good readings give nothing', deficiencies(unit({ 'Primary Humidity Sensor': '55.0 %rh', 'Secondary Humidity Sensor': '56.0', 'Outside Air Humidity': '60.0 %rh' })).length === 0);
expect('guard: a humidity alarm or setpoint at 0 is not a reading', deficiencies(unit({ 'Outside Air Humidity Sensor Invalid': '0', 'Humidity Setpoint': '0.0 %rh' })).length === 0);
// A zone box with the column point keeps one record (no double count)
found = deficiencies({ id: 'z', building: 'B', equipName: 'VAV 1', category: 'vav', schema: 2, pointsRaw: { 'Zone Humidity': '0.0 %rh' } });
expect('guard: a zoneRelativeHumidity point is counted once', found.length === 1);
// Label flag
expect('flag: -25.0 %rh on a humidity sensor is a valueFault', codes('Primary Humidity Sensor', 'sensor', '-25.0 %rh').indexOf('valueFault') !== -1);
expect('flag: 0.0 %rh is a valueFault', codes('Primary Humidity Sensor', 'sensor', '0.0 %rh').indexOf('valueFault') !== -1);
expect('flag: 106.0 %rh is a valueFault', codes('Outside Air Humidity', 'sensor', '106.0 %rh').indexOf('valueFault') !== -1);
expect('flag: one flag only, not two', codes('Primary Humidity Sensor', 'sensor', '-25.0 %rh').filter((c) => c === 'valueFault').length === 1);
expect('flag: 55.0 %rh has no valueFault', codes('Primary Humidity Sensor', 'sensor', '55.0 %rh').indexOf('valueFault') === -1);
expect('flag: 76.0 on Secondary Humidity Sensor has no valueFault', codes('Secondary Humidity Sensor', 'sensor', '76.0').indexOf('valueFault') === -1);
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
