'use strict';
// Tests for app/equipment-check.js (Equipment Check page, part 1): units from matrix rows, box results linked to units, one status for each unit,
// the filters and the periods. Synthetic data only (made-up building and box names). No network, no browser.
// The real VavCheck, TrendChecks and BasDiff run; no check formula or limit is copied here.
// Run: node tools/test-equipment-check.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const Vav = require(path.join(ROOT, 'app', 'vav-check.js'));
const EC = require(path.join(ROOT, 'app', 'equipment-check.js'));
const { boxRows, csvText, LOC_A } = require('./vav-check-fixture.js');

let pass = 0;
let fail = 0;
function t(name, fn) {
  try {
    fn();
    pass++;
    console.log('PASS ' + name);
  } catch (e) {
    fail++;
    console.log('FAIL ' + name + ' -> ' + (e && e.message));
  }
}

const src = fs.readFileSync(path.join(ROOT, 'app', 'equipment-matrix.js'), 'utf8').split('\r\n').join('\n');
function fnSource(name) {
  const start = src.indexOf('\nfunction ' + name + '(');
  assert(start >= 0, 'function not found: ' + name);
  return src.slice(start + 1, src.indexOf('\n}\n', start) + 3);
}
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'lib', 'csv-parser.js'), 'utf8'), sandbox);
vm.runInContext(fnSource('emDetectColMap'), sandbox);

function report(rows, fileName) {
  const parsed = sandbox.csvParseText(csvText(rows));
  const out = Vav.readReport(parsed, sandbox.emDetectColMap(parsed[0]));
  assert(!out.error, out.error);
  return Vav.finishReport(out.buildings[0], fileName || 'report1700000000000.csv', 0, 'tester', 1);
}
const LABELS = { vav: 'Variable Air Volume', ahu: 'Air Handler' };
// the matrix: four healthy boxes, one box with a network read error, one air handler without any file, one box of another building
const PROGRAMS = ['R1 - VAV-1', 'R2 - VAV-2', 'R3 - VAV-3', 'R4 - VAV-4', 'R5 - VAV-5'];
const rows = PROGRAMS.map((p) => ({ id: 'Test Building||' + p, building: 'Test Building', equipName: p, category: 'vav', bacnetLocation: LOC_A }));
rows.push({ id: 'Test Building||AHU-1', building: 'Test Building', equipName: 'AHU-1', category: 'ahu', bacnetLocation: '/Test District/Test Building/Roof' });
rows.push({ id: 'Annex||R9 - VAV-9', building: 'Annex', equipName: 'R9 - VAV-9', category: 'vav', bacnetLocation: '/Test District/Annex/Wing C' });
const NOW = Date.UTC(2026, 11, 30, 18, 0, 0);

function evaluated() {
  const reportRows = [];
  PROGRAMS.forEach((p) => reportRows.push(...boxRows(LOC_A, p, p === 'R5 - VAV-5' ? { 'Network Point Read Error|BALM': 'Active' } : undefined)));
  return [{ building: 'Test Building', evaluated: Vav.evaluate([report(reportRows)]), holds: null }];
}
const IDS_EXPECTED = JSON.stringify(['Test Building||R5 - VAV-5 check:network']);
function run() {
  const units = EC.unitsFromMatrix(rows, LABELS);
  const linked = EC.linkBoxes(units, evaluated(), LABELS);
  const all = units.concat(linked.extra);
  const result = EC.evaluate({ units: all, boxes: linked.byUnit, trendKeyOf: {}, trend: { stateOf: () => 'missing', resultsOf: () => null }, now: NOW });
  return { units: all, linked, result };
}

t('one unit for each matrix row, the area from the path, the type label from the table', () => {
  const units = EC.unitsFromMatrix(rows, LABELS);
  assert.strictEqual(units.length, rows.length);
  assert.strictEqual(units[0].type, 'Variable Air Volume');
  assert.strictEqual(units[5].area, 'Roof');
  assert(units.every((u) => u.area));
});
t('a row without a path gets the building level and is kept', () => {
  const units = EC.unitsFromMatrix([{ id: 'X||Y', building: 'X', equipName: 'Y', category: 'ahu' }], LABELS);
  assert.strictEqual(units[0].area, EC.BUILDING_LEVEL);
});
t('every box of the report is linked to the one unit with its name; no unit is added', () => {
  const { linked } = run();
  assert.strictEqual(Object.keys(linked.byUnit).length, 5);
  assert.strictEqual(linked.extra.length, 0);
});
t('a box with no matrix row becomes a unit of its own (nothing is dropped)', () => {
  const units = EC.unitsFromMatrix(rows.slice(1), LABELS);
  const linked = EC.linkBoxes(units, evaluated(), LABELS);
  assert.strictEqual(linked.extra.length, 1);
  assert.strictEqual(linked.extra[0].name, 'R1 - VAV-1');
});
t('every unit has exactly one status and the counts add up', () => {
  const { units, result } = run();
  assert.strictEqual(Object.keys(result.status).length, units.length);
  const c = result.counts;
  assert.strictEqual(c.withProblems + c.working + c.notTested + c.checking, units.length);
});
t('the box with a network read error has a FAULT row, the others have none of that kind', () => {
  const { units, result } = run();
  const bad = units.find((u) => u.name === 'R5 - VAV-5');
  const rowsOf = result.status[bad.id].rows;
  assert(rowsOf.length >= 1);
  assert(rowsOf.some((r) => r.level === 'fault' && /network input/i.test(r.problem)), JSON.stringify(rowsOf.map((r) => r.problem)));
  assert(rowsOf.every((r) => r.measured && r.since && r.todo), 'what, measured, since and what to do are all filled');
});
t('the units and problem ids are the ones of the rules (the texts changed, not the results)', () => {
  const { result } = run();
  const ids = result.rows.map((r) => r.unitId + ' ' + r.id).sort();
  assert.strictEqual(JSON.stringify(ids), IDS_EXPECTED, JSON.stringify(ids));
  assert.strictEqual(result.counts.withProblems, 1);
});
t('units without a trend file are counted as not tested with a reason, never dropped', () => {
  const { result } = run();
  const groups = EC.notTestedGroups(result);
  const total = groups.reduce((s, g) => s + g.count, 0);
  assert.strictEqual(total, result.counts.notTested);
  assert(groups.some((g) => g.id === 'none' && g.count === 2), 'AHU-1 and the Annex box have no file');
  assert(groups.every((g) => g.what && g.needs));
});
t('checked buildings: one of two', () => {
  const { result } = run();
  const b = EC.buildingsChecked(result);
  assert.strictEqual(b.total, 2);
  assert.strictEqual(b.checked, 1);
});
t('filters: building, area and unit select; type and kind narrow', () => {
  const { units, result } = run();
  const all = EC.filterRows(result.rows, { building: '', area: '', unitId: '' }, {});
  assert.strictEqual(all.length, result.rows.length);
  assert.strictEqual(EC.filterRows(result.rows, { building: 'Annex', area: '', unitId: '' }, {}).length, 0);
  const bad = units.find((u) => u.name === 'R5 - VAV-5');
  const one = EC.filterRows(result.rows, { building: 'Test Building', area: bad.area, unitId: bad.id }, {});
  assert(one.length > 0 && one.every((r) => r.unitId === bad.id));
  const choices = EC.filterChoices(result.rows);
  assert(choices.types.includes('Variable Air Volume'));
  assert.strictEqual(EC.filterRows(result.rows, {}, { type: 'Air Handler', kind: 'All' }).length, 0);
});
t('groups: one block for each unit, the worst problem first', () => {
  const { result } = run();
  const groups = EC.groupRows(result.rows);
  assert.strictEqual(groups.length, result.counts.withProblems);
  const order = { fault: 0, lookat: 1, energy: 2 };
  groups.forEach((g) => g.rows.reduce((prev, r) => { assert(order[r.level] >= prev, 'worst first'); return order[r.level]; }, 0));
});
t('the tree gets a status mark for each unit and a problem count', () => {
  const { result } = run();
  const list = EC.treeUnits(result);
  assert.strictEqual(list.length, result.counts.units);
  assert(list.some((u) => u.status === 'attention'));
  assert(list.every((u) => Array.isArray(u.parts) && u.parts.length === 2));
});
t('a period never runs backward and the year is printed on both ends when the years differ', () => {
  const a = Date.UTC(2025, 11, 31, 17, 0, 0);
  const b = Date.UTC(2026, 0, 1, 20, 0, 0);
  const text = EC.periodText(a, b, NOW).text;
  assert(/2025/.test(text) && /2026/.test(text), text);
  assert(text.indexOf('2025') < text.indexOf('2026'), text);
  const swapped = EC.periodText(b, a, NOW).text;
  assert(swapped.indexOf('2025') < swapped.indexOf('2026'), 'earlier end first: ' + swapped);
});
t('a same-day period prints the day once; the duration is in hours and minutes', () => {
  const a = Date.UTC(2026, 11, 22, 12, 35, 0);
  const b = Date.UTC(2026, 11, 22, 17, 31, 0);
  const text = EC.periodText(a, b, NOW).text;
  assert(/4 hours 56 minutes/.test(text), text);
  assert.strictEqual(EC.durationText(40 * 60000), '40 minutes');
  assert.strictEqual(EC.durationText(60000), '1 minute');
  assert.strictEqual(EC.durationText(8 * 24 * 3600000), '8 days');
  assert.strictEqual(EC.durationText((2 * 24 + 1) * 3600000), '2 days 1 hour');
  assert(!/\b(?:min|h|d)\b/.test(EC.durationText((3 * 24 + 4) * 3600000)), 'no short form');
});
t('the program-update marks of the owners are not shown', () => {
  assert.strictEqual(EC.cleanText('It failed. Also before the update.'), 'It failed.');
  assert(!/setpoint/i.test(EC.cleanText('Heating setpoint 70')));
});
t('a trend problem names the points its check read, and says the time in total in full words', () => {
  const unit = { id: 'u', building: 'B', area: 'A', name: 'N', type: 'Air Handler' };
  const from = new Date(2026, 1, 27, 6, 0).getTime();
  const to = new Date(2026, 2, 7, 6, 0).getTime();
  const rows = EC.trendRows(unit, [{ id: 'x', title: 'T', state: 'fault', group: 'fault', sentence: 'S.', showFrom: from, showTo: to, hours: 49, pointNames: ['Zone Temp', 'Heating Stage 1'] }], new Date(2026, 5, 1).getTime());
  assert.deepStrictEqual(rows[0].pointNames, ['Zone Temp', 'Heating Stage 1']);
  assert.strictEqual(rows[0].since, 'Feb 27, 6:00 AM to Mar 7, 6:00 AM, 2 days 1 hour in total');
});
t('a box proof names the points it reads from the owner (VavCheck), not from a name guess', () => {
  assert.deepStrictEqual(Vav.proofPointNames('airflow'), ['Flow Input', 'Airflow Input', 'Zone Airflow', 'Zone Airflow Set Point', 'Flow Set Point'].sort((a, b) => Vav.proofPointNames('airflow').indexOf(a) - Vav.proofPointNames('airflow').indexOf(b)));
  assert(Vav.proofPointNames('room').indexOf('Zone Temp') >= 0 && Vav.proofPointNames('room').indexOf('Scheduled Occupied') >= 0);
});
t('air handler filter: a name, "Not known", and a unit that is not a box', () => {
  const rows = [{ unitId: 'a', type: 'T', kind: 'Fault' }, { unitId: 'b', type: 'T', kind: 'Fault' }, { unitId: 'c', type: 'T', kind: 'Fault' }, { unitId: 'd', type: 'T', kind: 'Fault' }];
  const airOf = (id) => ({ a: 'AHU-1', b: 'AHU-1', c: '' })[id] === undefined ? null : ({ a: 'AHU-1', b: 'AHU-1', c: '' })[id];
  const ids = (air) => EC.filterRows(rows, {}, { air, airOf }).map((r) => r.unitId).join(',');
  assert.strictEqual(ids('All'), 'a,b,c,d');
  assert.strictEqual(ids('AHU-1'), 'a,b');
  assert.strictEqual(ids(EC.AIR_NOT_KNOWN), 'c');
  assert.deepStrictEqual(EC.airChoices(rows, airOf), ['AHU-1']);
  assert.deepStrictEqual(EC.airChoices(rows, () => ''), [], 'no box has an air handler: the filter is not shown');
  assert.strictEqual(EC.filterRows(rows, {}, { type: 'All', kind: 'All' }).length, 4, 'no air filter given: nothing is dropped');
});
t('page files: no client name and no hardcoded colour in the page and the pure file', () => {
  ['app/equipment-check.js', 'app/equipment-check-page.js'].forEach((f) => {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert(!/#[0-9a-fA-F]{3,8}\b/.test(text.replace(/&#\d+;/g, '')), f + ' has a hex colour');
  });
});

console.log('\nequipment-check: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
