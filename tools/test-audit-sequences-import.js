// tools/test-audit-sequences-import.js - the audit control sequence import (app/audit-sequences.js, Facility Audit tab).
// Run: node tools/test-audit-sequences-import.js
// SYNTHETIC fixtures only (fake library and unit names). The cases are the cases of the first import tool
// (the Python tool of 2026-11-17), with the same expected outputs, plus the preview, the merge and the tab flow.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadAuditSandbox, makeCounter, ROOT } = require('./audit-test-sandbox');

const t = makeCounter();
const sb = loadAuditSandbox(); // the real csv reader, the real Facility Audit code, stubbed sget / sset
vm.runInContext(fs.readFileSync(path.join(ROOT, 'app', 'audit-sequences.js'), 'utf8'), sb, { filename: 'app/audit-sequences.js' });
const toasts = [];
sb.showToast = (message, kind) => toasts.push([message, kind]);
sb._escHtml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const seq = vm.runInContext('AuditSequences', sb);

const COLS = ['library', 'equipment_name', 'control_program', 'sequence_id', 'status', 'description', 'observed', 'source_file'];
function row(lib, name, sid, status, desc, src) {
  return { library: lib, equipment_name: name, control_program: 'prog', sequence_id: sid, status: status || 'enabled', description: desc || '', observed: 'observed 70F', source_file: src || 'a.png' };
}
const ids = (rows) => seq.mapRows(rows).rows.map((r) => [r.equipName, r.id, r.status]).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
const eq = (actual, expected, label) => t.ok(JSON.stringify(actual) === JSON.stringify(expected), label + ' -> ' + JSON.stringify(actual));
const throws = (fn) => {
  try {
    fn();
    return false;
  } catch (e) {
    return true;
  }
};
const AVL = 'available_not_enabled';

// 1. synonyms become one id
['low_limit_safeties', 'low_limit_safety', 'safety_low_limit'].forEach((syn) => eq(ids([row('L', 'AHU-1', syn)]), [['AHU-1', 'low_limit_safety', 'enabled']], 'synonym ' + syn));
['exhaust_schedule', 'exhaust_occupancy', 'occupancy_schedule_run'].forEach((syn) => eq(ids([row('L', 'EF-1', syn)]), [['EF-1', 'exhaust_occupancy_run', 'enabled']], 'synonym ' + syn));
eq(ids([row('L', 'HW', 'hw_fixed_unocc'), row('L', 'HW', 'hw_sp_fixed_unocc')]), [['HW', 'hw_fixed_unocc', 'enabled']], 'two helper ids, one canonical id, one row');
eq(ids([row('L', 'HW', 'hw_request_reset'), row('L', 'CHW', 'chw_request_reset')]), [['CHW', 'water_request_reset', 'enabled'], ['HW', 'water_request_reset', 'enabled']], 'hot and chilled water request reset');

// 2. every canonical id is a text or null; every rule points at a known helper id
Object.keys(seq.CANONICAL).forEach((id) => t.ok(seq.CANONICAL[id] === null || typeof seq.CANONICAL[id] === 'string', 'canonical value of ' + id));
t.ok(Object.keys(seq.CANONICAL).length === 108, 'the map holds 108 helper ids (' + Object.keys(seq.CANONICAL).length + ')');
seq.RULES.forEach((r) => t.ok(Object.prototype.hasOwnProperty.call(seq.CANONICAL, r.id), 'rule helper id is in the map: ' + r.id));

// 3. unknown id or status fails
t.ok(throws(() => seq.mapRows([row('L', 'X', 'brand_new_id')])), 'unknown id throws');
t.ok(throws(() => seq.mapRows([row('L', 'X', 'alarms_only', 'maybe')])), 'unknown status throws');
t.ok(throws(() => seq.mapRows([row('L', 'X', 'constructor')])), 'an object property name is not a known id');

// 4. description rules
eq(ids([row('L', 'HW', 'sp_fixed', 'enabled', 'A manual override fixes the supply water setpoint and is active')]), [['HW', 'water_fixed_override', 'enabled']], 'sp_fixed water');
eq(ids([row('L', 'HW', 'sp_fixed', 'enabled', 'A manual override fixes the supply static pressure setpoint (loop differential pressure)')]), [['HW', 'pump_dp_fixed', 'enabled']], 'sp_fixed loop');
eq(ids([row('L', 'AHU', 'sp_fixed', AVL, 'Option to manually override and fix the supply static pressure setpoint.')]), [], 'sp_fixed unchecked alternative');
eq(ids([row('L', 'RTU', 'sp_fixed', 'enabled', 'Static pressure manual override is checked')]), [['RTU', 'sp_fixed', 'enabled']], 'sp_fixed default');
eq(ids([row('L', 'AHU', 'unocc_setback', 'enabled', 'The unit starts in unoccupied periods when enough zone requests arrive.')]), [['AHU', 'unocc_start_on_requests', 'enabled']], 'unocc_setback default');
eq(ids([row('L', 'VAV', 'unocc_setback', 'enabled', 'When the zone is scheduled but the occupancy sensor shows it vacant, the heating setpoint is lowered')]), [['VAV', 'zone_vacant_setback', 'enabled']], 'unocc_setback vacant');
eq(ids([row('L', 'HW', 'unocc_setback', 'enabled', 'The plant starts in unoccupied periods when enough zone heating requests arrive.')]), [['HW', 'plant_unocc_start', 'enabled']], 'unocc_setback plant');
eq(ids([row('L', 'HW', 'boiler_lag_delay', 'enabled', 'The lag hot water pump is disabled for a time at startup')]), [['HW', 'pump_staging', 'enabled']], 'boiler_lag_delay pump');
eq(ids([row('L', 'HW', 'sat_oa_reset', 'enabled', 'Hot deck OA reset acts as a high limit')]), [['HW', 'hotdeck_oa_limit', 'enabled']], 'sat_oa_reset hot deck');
eq(ids([row('L', 'HW', 'pump_dp_control', 'enabled', 'The loop differential pressure is fixed by manual override')]), [['HW', 'pump_dp_fixed', 'enabled']], 'pump_dp_control fixed');
eq(ids([row('L', 'HW', 'pump_dp_control', 'enabled', 'The setpoint uses request optimization: it trims at intervals')]), [['HW', 'pump_dp_reset', 'enabled']], 'pump_dp_control reset');

// 5. freeze protection run is split
const both = row('L', 'CHW', 'pump_freeze_run', 'enabled', 'The chilled water pump runs continuously at low outside air temperature and also runs when an air handler low limit trips.');
eq(ids([both]), [['CHW', 'pump_freeze_run', 'enabled'], ['CHW', 'pump_freeze_run_trip', 'enabled']], 'freeze run split in two');
eq(ids([row('L', 'HW', 'pump_freeze_run', 'enabled', 'The lead hot water pump runs continuously when an air handler low limit trips.')]), [['HW', 'pump_freeze_run_trip', 'enabled']], 'freeze run trip only');

// 6. status rules
eq(ids([row('L', 'HW', 'hw_oa_reset', AVL)]), [], 'unchecked alternative dropped');
eq(ids([row('L', 'HW', 'hw_request_reset', AVL)]), [], 'unchecked request reset dropped');
eq(ids([row('L', 'HW', 'plant_oa_lockout', AVL)]), [['HW', 'plant_oa_lockout', AVL]], 'lockout present but not enabled stays');
eq(ids([row('L', 'HW', 'boiler_rotation'), row('L', 'HW', 'boiler_rotation', AVL)]), [['HW', 'boiler_rotation', 'enabled']], 'unchecked beside an enabled row is dropped');
eq(ids([row('L', 'HW1', 'boiler_rotation'), row('L', 'HW2', 'boiler_rotation', AVL)]), [['HW1', 'boiler_rotation', 'enabled'], ['HW2', 'boiler_rotation', AVL]], 'another unit keeps its own state');

// 7. dropped ids and no values
let mapped = seq.mapRows([row('L', 'LT', 'lighting_schedule'), row('L', 'M', 'meter_only'), row('L', 'AHU', 'alarms_only'), row('L', 'AHU', 'econ_disabled')]);
eq(mapped.rows.map((r) => r.id), ['econ_disabled'], 'dropped ids');
t.ok(mapped.stats.dropped_id === 3, 'dropped_id is 3');
eq(Object.keys(mapped.rows[0]).sort(), ['equipName', 'id', 'library', 'source', 'status'], 'record row shape');
t.ok(String(JSON.stringify(mapped.rows)).indexOf('70') < 0, 'no observed value in the rows');

// 8. unit with its own controller
const withProgram = (sid, program, status, desc) => Object.assign(row('L', 'RTU-1', sid, status, desc), { control_program: program });
mapped = seq.mapRows([withProgram('sat_request_reset', 'asu001_yrk-intg_lpl'), withProgram('sp_fixed', 'asu001_yrk-intg_lpl', AVL, 'x')]);
eq(mapped.rows.map((r) => [r.id, r.status]).sort(), [['sat_request_reset', 'enabled'], ['unit_own_controller', 'enabled']], 'own controller from the program name');
mapped = seq.mapRows([Object.assign(row('L', 'RTU-2', 'alarms_only', 'enabled', 'Roof Top Unit Is Equipped With A Standalone Control Module'), { control_program: 'other' })]);
eq(mapped.rows.map((r) => r.id), ['unit_own_controller'], 'own controller from the description');
eq(seq.mapRows([row('L', 'AHU-1', 'econ_disabled')]).rows.map((r) => r.id), ['econ_disabled'], 'no own controller without the program name or the words');

// 9. duplicates
mapped = seq.mapRows([row('Lib', 'Unit', 'plant_oa_lockout'), row('Lib', 'Unit', 'plant_oa_lockout')]);
eq(mapped.rows.map((r) => [r.equipName, r.id]), [['Unit', 'plant_oa_lockout']], 'duplicate rows become one');

// 10. merge: the first import, a second library, a re-import of the first library
let record = seq.buildRecord([row('Lib A', 'AHU-1', 'econ_disabled'), row('Lib A', 'HW', 'plant_oa_lockout', AVL)], null, '2026-12-05T10:00:00.000Z').record;
t.ok(record.rows.length === 2 && record.updated === '2026-12-05T10:00:00.000Z', 'first import writes 2 rows and the time');
record = seq.buildRecord([row('Lib B', 'AHU-9', 'cool_oa_lockout')], record, '2026-12-05T10:01:00.000Z').record;
eq(record.rows.map((r) => [r.library, r.id]).sort(), [['Lib A', 'econ_disabled'], ['Lib A', 'plant_oa_lockout'], ['Lib B', 'cool_oa_lockout']], 'second library added, first stays');
record = seq.buildRecord([row('Lib A', 'AHU-1', 'econ_fixed_drybulb')], record, '2026-12-05T10:02:00.000Z').record;
eq(record.rows.map((r) => [r.library, r.id]).sort(), [['Lib A', 'econ_dry_bulb'], ['Lib B', 'cool_oa_lockout']], 're-import replaces the rows of its library only');
eq(Object.keys(record).sort(), ['rows', 'updated'], 'record shape: rows and updated');

// 10b. value and reset: kept on a row with the same library, equipName and id; lost with no match (the one difference from the first Python tool)
const stored = { rows: [
  { library: 'Lib A', equipName: 'AHU-1', id: 'econ_disabled', status: 'enabled', source: 'old.png', value: 70, reset: { oaFrom: 0, oaTo: 60, unit: 'F' } },
  { library: 'Lib A', equipName: 'AHU-2', id: 'econ_disabled', status: 'enabled', source: 'old.png', value: 55 },
  { library: 'Lib A', equipName: 'AHU-3', id: 'econ_disabled', status: 'enabled', source: 'old.png' },
  { library: 'Lib Z', equipName: 'AHU-1', id: 'econ_disabled', status: 'enabled', source: 'z.png', value: 1 },
] };
const reimport = [row('Lib A', 'AHU-1', 'econ_disabled', 'enabled', '', 'new.png'), row('Lib A', 'AHU-3', 'econ_disabled', 'enabled', '', 'new.png'), row('Lib A', 'AHU-4', 'econ_disabled', 'enabled', '', 'new.png')];
const merged = seq.buildRecord(reimport, stored, '2026-12-05T11:00:00.000Z').record;
const byUnit = (library, unit) => merged.rows.filter((r) => r.library === library && r.equipName === unit)[0];
t.ok(byUnit('Lib A', 'AHU-1').value === 70 && byUnit('Lib A', 'AHU-1').reset.oaTo === 60 && byUnit('Lib A', 'AHU-1').source === 'new.png', 'a matching row keeps value and reset, the rest is the new row');
t.ok(!('value' in byUnit('Lib A', 'AHU-3')) && !('reset' in byUnit('Lib A', 'AHU-3')), 'a matching row with no stored value gets none');
t.ok(!('value' in byUnit('Lib A', 'AHU-4')), 'a new row with no stored match gets no value');
t.ok(!byUnit('Lib A', 'AHU-2'), 'a stored row with no match is removed, with its value');
t.ok(byUnit('Lib Z', 'AHU-1').value === 1, 'another library keeps its rows and values');
t.ok(!('value' in stored.rows[2]) && stored.rows[0].source === 'old.png', 'the stored record is not changed in place');
const lostPreview = seq.preview(reimport, stored);
t.ok(lostPreview.libraries[0].replacedRows === 3 && lostPreview.libraries[0].lostSettings === 1, 'preview warning counts only the value rows with no match (AHU-2): ' + lostPreview.libraries[0].lostSettings);
t.ok(seq.preview([row('Lib A', 'AHU-1', 'econ_disabled'), row('Lib A', 'AHU-2', 'econ_disabled')], stored).libraries[0].lostSettings === 0, 'no warning when every value row has a match');

// 11. the file reader: columns by name, one error text per problem
const header = COLS.join(',');
let parsed = seq.readSequenceRows('﻿' + header + '\r\nLib,AHU,prog,econ_disabled,enabled,"a, b",70F,x.png\r\n');
t.ok(parsed.csvRows && parsed.csvRows.length === 1 && parsed.csvRows[0].description === 'a, b', 'readSequenceRows reads a quoted cell and removes the byte-order mark');
t.ok(/needs the columns: description, source_file/.test(seq.readSequenceRows('library,equipment_name,sequence_id,status\nL,A,x,enabled').error), 'missing columns are named');
t.ok(!!seq.readSequenceRows('').error && !!seq.readSequenceRows(header + '\n').error, 'empty file and header-only file are errors');

// 12. the preview: counts per library, unmapped ids listed, blockers
const mixed = [
  row('Lib A', 'AHU-1', 'econ_disabled'), row('Lib A', 'AHU-1', 'alarms_only'), row('Lib A', 'HW', 'hw_oa_reset', AVL),
  row('Lib B', 'AHU-2', 'brand_new_id'), row('Lib B', 'AHU-2', 'another_new_id'), row('Lib B', 'AHU-3', 'econ_disabled'),
];
let preview = seq.preview(mixed, null);
eq(preview.libraries.map((l) => [l.library, l.csvRows, l.rowsKept, l.rowsDropped, l.unmappedIds]), [['Lib A', 3, 1, 2, []], ['Lib B', 3, 0, 0, ['another_new_id', 'brand_new_id']]], 'preview counts and unmapped ids');
t.ok(preview.canImport === false && preview.blockers.length === 1, 'an unmapped id blocks the import');
preview = seq.preview(mixed.slice(0, 3), { rows: [{ library: 'Lib A', equipName: 'X', id: 'sp_fixed', status: 'enabled', source: 's', value: 70 }, { library: 'Lib Z', equipName: 'Y', id: 'econ_disabled', status: 'enabled', source: 's' }] });
t.ok(preview.canImport === true && preview.libraries[0].replacedRows === 1 && preview.libraries[0].lostSettings === 1, 'preview counts the stored rows it replaces and the value rows with no match in the new file');
t.ok(seq.preview([row('Lib A', 'AHU', 'econ_disabled', 'maybe')], null).canImport === false, 'an unknown status blocks the import');
t.ok(seq.preview([row('', 'AHU', 'econ_disabled')], null).canImport === false, 'a row with no library blocks the import');

// 13. the tab: the key is written through sset, the import is idempotent, the preview is drawn from the pending file
const pid = '77';
const store = sb.__store;
vm.runInContext("_faSeqPending = null", sb);
sb.__pending = { pid: pid, fileName: 'fake.csv', csvRows: [row('Lib A', 'AHU-1', 'econ_disabled'), row('Lib A', 'HW', 'plant_oa_lockout', AVL)] };
vm.runInContext('_faSeqPending = __pending', sb);
const html = vm.runInContext("_faSeqPreview('77')", sb);
t.ok(/Rows kept/.test(html) && /Unmapped sequence ids/.test(html) && /All libraries/.test(html) && /data-action="seq-import"/.test(html) && !/ disabled/.test(html), 'preview table has the labels, a total row and an enabled Import button');
t.ok(store['en_auditseq_77'] === undefined, 'the preview writes nothing');
vm.runInContext("faSeqImport('77')", sb);
setImmediate(() => {
  const written = JSON.parse(store['en_auditseq_77']);
  t.ok(written.rows.length === 2 && /Z$/.test(written.updated), 'Import writes en_auditseq_<pid> through sset');
  t.ok(vm.runInContext('_faSeqPending', sb) === null, 'the pending file is cleared after the import');
  t.ok(toasts.some((x) => x[1] === 'success'), 'a success message is shown');
  const bad = [row('Lib A', 'AHU-1', 'brand_new_id')];
  sb.__pending = { pid: pid, fileName: 'bad.csv', csvRows: bad };
  vm.runInContext('_faSeqPending = __pending', sb);
  vm.runInContext("faSeqImport('77')", sb);
  setImmediate(() => {
    t.ok(JSON.parse(store['en_auditseq_77']).rows.length === 2, 'a file with an unmapped id writes nothing');
    t.ok(toasts.some((x) => x[1] === 'error'), 'an error message is shown');
    const failed = t.fail;
    console.log((failed ? 'FAIL' : 'PASS') + ': ' + t.pass + ' passed, ' + failed + ' failed');
    if (failed) {
      t.failures.forEach((f) => console.log('  FAILED ' + f));
      process.exit(1);
    }
  });
});
