#!/usr/bin/env node
// Test for emCheckPointLabel / emCheckRowsPointLabels (item de0d49e5, round 6). Synthetic cases only.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.resolve(__dirname, '..');
const sandbox = { console, window: {}, document: undefined, sget: (k, f) => f, sset: () => Promise.resolve(), DB: { get() {}, set() {}, isReady: () => true }, getUDBldgs: () => [], getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }), showToast() {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'app/data/point-types-agreed.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'app/equipment-matrix.js'), 'utf8'), sandbox);
const check = vm.runInContext('emCheckPointLabel', sandbox);
const checkRows = vm.runInContext('emCheckRowsPointLabels', sandbox);
const emLabel = (n, c, v) => vm.runInContext('emPointPanelInfo', sandbox)(n, c, v).label;
const codes = (name, cat, val) => check(name, cat, val).map((i) => i.code);
let pass = 0, fail = 0;
function expect(desc, ok) { if (ok) pass++; else { fail++; console.log('FAIL ' + desc); } }
// a. unmapped and notReviewed
expect('a: a name the rules cannot place is unmapped (internal count) and shows its own words as the type', emLabel('zzq wxv', 'ahu', '1.0') === 'Zzq Wxv' && codes('zzq wxv', 'ahu', '1.0').indexOf('unmapped') !== -1 && codes('zzq wxv', 'ahu', '1.0').indexOf('notReviewed') !== -1);
expect('a: notReviewed for a pair not in the table', codes('Supply Air Temperature Extra Zed 9', 'ahu', '55.0 F').indexOf('notReviewed') !== -1);
expect('a: a known pair has neither code', ['unmapped', 'notReviewed'].every((c) => codes('Supply Air Temperature', 'ahu', '55.0 F').indexOf(c) === -1));
// b. role versus value
expect('b: temperature label with an on/off value', codes('Supply Air Temperature', 'ahu', 'On').indexOf('roleValue') !== -1);
expect('b: temperature out of range is a valueFault review flag, label unchanged', codes('Supply Air Temperature', 'ahu', '9888.0 F').indexOf('valueFault') !== -1 && check('Supply Air Temperature', 'ahu', '9888.0 F').length >= 1 && emLabel('Supply Air Temperature', 'ahu', '9888.0 F') === emLabel('Supply Air Temperature', 'ahu', '55.0 F'));
expect('b: a negative outside air temperature has no flag', codes('Outside Air Temperature', 'ahu', '-5.0 F').length === 0 || codes('Outside Air Temperature', 'ahu', '-5.0 F').every((c) => c !== 'valueFault' && c !== 'roleValue' && c !== 'negativeReview'));
expect('b: a negative current is a review flag, label unchanged', codes('Motor Current', 'ahu', '-12.0 A').indexOf('negativeReview') !== -1 && emLabel('Motor Current', 'ahu', '-12.0 A') === emLabel('Motor Current', 'ahu', '12.0 A'));
expect('b: the point is still counted when flagged', checkRows([{ equipName: 'A', category: 'ahu', schema: 2, pointsRaw: { 'Supply Air Temperature': '9888.0 F' } }]).points === 1);
expect('b: status label with a plain analog value', codes('Supply Fan Status', 'ahu', '55.37').indexOf('roleValue') !== -1);
expect('b: percent far outside 0-100 is a valueFault review flag', codes('Cooling Valve Position', 'ahu', '250.0 %').indexOf('valueFault') !== -1);
expect('b: good temperature has no roleValue', codes('Supply Air Temperature', 'ahu', '55.0 F').indexOf('roleValue') === -1);
// c. medium versus row
expect('c: chilled water label on a VAV', codes('Chilled Water Valve Position', 'vav', '40.0 %').indexOf('mediumRow') !== -1);
expect('c: chilled water label on a chiller plant row is fine', codes('Chilled Water Valve Position', 'chwp', '40.0 %').indexOf('mediumRow') === -1);
// d. consistency inside one project (same row type, name and value class, different label)
const rows = [
  { equipName: 'A', category: 'ahu', schema: 2, pointsRaw: { 'Supply Air Temperature': '55.0 F' } },
  { equipName: 'B', category: 'ahu', schema: 2, pointsRaw: { 'Supply Air Temperature': '56.0 F' } },
];
expect('d: same pair, same label: no inconsistency', checkRows(rows).byCode.inconsistent === 0);
vm.runInContext('var __origInfo = emPointPanelInfo; emPointPanelInfo = function (a, b, c) { var r = __origInfo(a, b, c); if (c === "56.0 F") r.label = "Zzz Other Label"; return r; };', sandbox);
const inconsistent = checkRows(rows);
vm.runInContext('emPointPanelInfo = __origInfo;', sandbox);
expect('d: the same pair with two labels is reported', inconsistent.byCode.inconsistent >= 1);
expect('the result carries points and flagged counts', typeof inconsistent.points === 'number' && typeof inconsistent.flagged === 'number');
// e. Unseen names: every point gets a specific type at once, with no user step (no "Other", no empty label, no bare generic label).
const unseenNames = [['ahu', 'Mixed Air Cooling Reset Limit', '55.0 F'], ['ahu', 'Heat Wheel Bypass Damper Status', 'Open'], ['vav', 'Reheat Stage 2 Output', 'On'], ['rtu', 'Compressor 3 Lockout Timer', '4.0 min'], ['boiler', 'Flue Gas Oxygen', '3.1 %'], ['ef', 'Fan Belt Slip Alarm', 'Normal'], ['other', 'Frobnicator Count', '12'], ['ahu', 'Qux Wibble', '1.0'], ['chwp', 'Zzz Loop Seal Pressure ANI', '22.1 psi']];
unseenNames.forEach(([cat, name, value]) => {
  const got = vm.runInContext('emPointPanelInfo', sandbox)(name, cat, value);
  expect('e: unseen "' + name + '" gets a specific type', got.label && got.label !== 'Other' && !/^(Status|Feedback|Status \/ Feedback)$/.test(got.label));
  expect('e: unseen "' + name + '" is only an internal notReviewed count, not a user flag', got.notReviewed === true);
});
const panelFlags = checkRows([{ equipName: 'A', category: 'ahu', schema: 2, pointsRaw: { 'Qux Wibble': '1.0' } }]).issues;
expect('e: the panel codes for a user never include notReviewed', typeof vm.runInContext('EM_LABEL_USER_REVIEW_CODES', sandbox).indexOf === 'function' && vm.runInContext('EM_LABEL_USER_REVIEW_CODES', sandbox).indexOf('notReviewed') === -1 && panelFlags.length === 1);
// f. Round 8 rules (synthetic names): an Enable point is a command, a switch is a status, a state is not a numeric sensor type.
[['chwp', 'Chilled Water Pump 9 Enable', 'On', /Enable Command$/], ['chwp', 'Chilled Water Pump 9 VFD Enable', 'On', /Enable Command$/], ['hwp', 'Hot Water Pump 9 VFD Enable', 'Off', /Enable Command$/],
 ['plumbing', 'Zeta Water Heater 9 Flow Switch', 'On', /Status/], ['ahu', 'Zeta Outside Air Damper', 'Open', /^Outside Air Damper/], ['hwp', 'Boiler 9 Isolation Valve', '0.0 %', /Isolation Valve 9 Command/]].forEach(([cat, name, value, re]) => {
  const label = emLabel(name, cat, value);
  expect('f: "' + name + '" label "' + label + '" matches ' + re, re.test(label));
  expect('f: "' + name + '" has no label-versus-value flag', codes(name, cat, value).every((c) => c !== 'roleValue' && c !== 'valueFault'));
});
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
