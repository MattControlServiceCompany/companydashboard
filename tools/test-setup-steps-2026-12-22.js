// tools/test-setup-steps-2026-12-22.js - the "Setup steps" list of the Tasks card (backlog d2864eea). Run: node tools/test-setup-steps-2026-12-22.js
// SYNTHETIC data only. The real site files run in a node vm (equipment-matrix.js, audit-coverage.js, setup-steps.js, db.js): no browser, no network.
// Covers: the four rules, the loading state, Not needed and Undo, the folded line, singular and plural, HTML escape, no write on open,
// the button targets exist in core.js, core.js prints the list at both places, and the sync merge of en_projects keeps the field.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let pass = 0;
const check = (name, fn) => {
  try {
    fn();
    pass++;
    console.log('PASS ' + name);
  } catch (e) {
    console.log('FAIL ' + name + ': ' + e.message);
    process.exitCode = 1;
  }
};

const store = {};
const ssetCalls = [];
let dbReady = true;
let udBuildings = [];
const el = () => ({ style: {}, classList: { add() {}, remove() {} }, addEventListener() {}, appendChild() {}, setAttribute() {} });
const sandbox = {
  console, Intl, URL, Blob: function () {}, setTimeout, clearTimeout,
  document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement: el, head: el(), body: el() },
  localStorage: { getItem: () => null, setItem() {} }, navigator: {},
  sget: (k, d) => (store[k] === undefined ? d : store[k]),
  sset: (k, v) => {
    ssetCalls.push(k);
    store[k] = v;
    return Promise.resolve();
  },
  DB: { isReady: () => dbReady, get: (k, d) => (store[k] === undefined ? d : store[k]) },
  getUDBldgs: () => udBuildings,
  isUnmatchedSentinelBldg: (b) => !!b && b._unmatchedSentinel === true,
  renderDetail: () => {},
  projects: [],
};
sandbox.window = sandbox;
sandbox.addEventListener = () => {};
sandbox.removeEventListener = () => {};
vm.createContext(sandbox);
['lib/formatting.js', 'lib/csv-parser.js', 'app/bas-diff.js', 'app/equipment-matrix.js', 'computations/audit-rules.js', 'computations/audit-coverage.js', 'app/setup-steps.js'].forEach((f) => {
  vm.runInContext(read(f), sandbox, { filename: f });
});
const sb = sandbox;

const PID = 7001;
const bill = () => ({ id: 'b' + Math.random() });
const building = (name, billCounts) => ({ id: name, name, meters: billCounts.map((n, i) => ({ id: name + i, bills: Array.from({ length: n }, bill) })) });
const unit = (name, pointsRaw) => ({ id: name, building: 'Synth Hall', equipName: name, category: 'vav', pointsRaw: pointsRaw || {} });
const setStore = (buildings, rows, project) => {
  udBuildings = buildings;
  store['en_eqmatrix_' + PID] = { rows, importedAt: null, buildings: [] };
  sb.projects = [Object.assign({ id: PID, name: 'Synth project' }, project || {})];
};
const steps = () => {
  return sb.ssComputeSteps(sb.ssGather(sb.projects[0]));
};
const byKey = (result, key) => result.steps.find((s) => s.key === key);

check('1 no buildings: step 1 open, "No buildings yet"', () => {
  setStore([], []);
  const r = steps();
  assert.strictEqual(byKey(r, 'buildings').state, 'open');
  assert.strictEqual(byKey(r, 'buildings').fact, 'No buildings yet');
  assert.strictEqual(r.complete, false);
});
check('2 utility: every building needs a bill row; some = open with the count', () => {
  setStore([building('A', [3]), building('B', [0]), building('C', [1, 2])], []);
  let r = steps();
  assert.strictEqual(byKey(r, 'buildings').fact, '3 buildings');
  assert.strictEqual(byKey(r, 'utility').state, 'open');
  assert.strictEqual(byKey(r, 'utility').fact, '2 of 3 buildings have utility data. None yet: B');
  setStore([building('A', [3]), building('B', []), building('C', []), building('D', []), building('E', []), building('F', [])], []);
  assert.strictEqual(byKey(steps(), 'utility').fact, '1 of 6 buildings has utility data. None yet: B, C, D and 2 more');
  // the Unmatched Bills bucket is not a building
  setStore([building('A', [3]), Object.assign(building('Unmatched Bills', [0]), { _unmatchedSentinel: true })], []);
  assert.strictEqual(byKey(steps(), 'buildings').fact, '1 building');
  assert.strictEqual(byKey(steps(), 'utility').state, 'done');
  setStore([building('A', [3]), building('C', [1, 2])], []);
  r = steps();
  assert.strictEqual(byKey(r, 'utility').state, 'done');
  assert.strictEqual(byKey(r, 'utility').fact, 'All 2 buildings have utility data');
  setStore([building('A', [0])], []);
  assert.strictEqual(byKey(steps(), 'utility').fact, 'No utility data yet');
});
check('3 points: one real unit with points is done; a phantom row does not count', () => {
  setStore([], [unit('VAV-1 - Supply Duct', { 'Zone Temp': '70' })]);
  let r = steps();
  assert.strictEqual(byKey(r, 'points').state, 'open');
  assert.strictEqual(byKey(r, 'points').fact, 'No points yet');
  setStore([], [unit('VAV-1', { 'Zone Temp': '70' }), unit('VAV-2')]);
  r = steps();
  assert.strictEqual(byKey(r, 'points').state, 'done');
  assert.strictEqual(byKey(r, 'points').fact, '1 unit has points');
});
check('4 set points: counts units, shows the count of units, small number visible', () => {
  setStore([], [unit('VAV-1', { 'Zone Setpoint': '72' }), unit('VAV-2', { 'Zone Temp': '70' }), unit('VAV-3', { 'Zone Temp': '70' })]);
  const r = steps();
  assert.strictEqual(byKey(r, 'setpoints').state, 'done');
  assert.strictEqual(byKey(r, 'setpoints').fact, '1 of 3 units has set points');
  setStore([], [unit('VAV-2', { 'Zone Temp': '70' })]);
  assert.strictEqual(byKey(steps(), 'setpoints').state, 'open');
  assert.strictEqual(byKey(steps(), 'setpoints').fact, 'No set points yet');
  // set points typed on the Set Points tab, no BAS set point: the step is done
  setStore([building('A', [1]), building('B', [1])], [], { setpoints: [{ buildingId: 'A', zones: [{ name: 'Classrooms', occHeat: 68 }] }, { buildingId: 'B', zones: [] }] });
  assert.strictEqual(byKey(steps(), 'setpoints').state, 'done');
  assert.strictEqual(byKey(steps(), 'setpoints').fact, '1 of 2 buildings has saved set points');
});
check('5 plural and thousands separators follow toLocaleString', () => {
  const rows = [];
  for (let i = 0; i < 2721; i++) rows.push(unit('VAV-' + i, i < 1904 ? { 'Zone Setpoint': '72' } : { 'Zone Temp': '70' }));
  setStore([building('A', [1])], rows);
  const r = steps();
  assert.strictEqual(byKey(r, 'points').fact, (2721).toLocaleString() + ' units have points');
  assert.strictEqual(byKey(r, 'setpoints').fact, (1904).toLocaleString() + ' of ' + (2721).toLocaleString() + ' units have set points');
  setStore([building('A', [1])], []);
  assert.strictEqual(byKey(steps(), 'buildings').fact, '1 building');
  assert.strictEqual(byKey(steps(), 'utility').fact, 'The building has utility data');
});
check('6 loading: DB not ready shows "Loading", never "No ... yet"', () => {
  setStore([], []);
  dbReady = false;
  const r = steps();
  dbReady = true;
  r.steps.forEach((s) => {
    assert.strictEqual(s.state, 'loading');
    assert.strictEqual(s.fact, 'Loading');
  });
  assert.strictEqual(r.complete, false);
});
check('7 Not needed: only steps 3 and 4; the line and Undo; one stored field; written only on the click', () => {
  setStore([building('A', [2])], []);
  ssetCalls.length = 0;
  const html = sb.ssHTML(sb.projects[0]);
  assert.strictEqual(ssetCalls.length, 0, 'opening a project writes nothing');
  assert.strictEqual((html.match(/>Not needed</g) || []).length, 2, 'a Not needed button on step 3 and step 4 only');
  sb.ssSetNotNeeded(PID, 'points', true);
  assert.deepStrictEqual(ssetCalls, ['en_projects']);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sb.projects[0].setupNotNeeded)), { points: true });
  const r = steps();
  assert.strictEqual(byKey(r, 'points').state, 'notneeded');
  assert.strictEqual(byKey(r, 'points').fact, 'Not needed for this project');
  assert.ok(/>Undo</.test(sb.ssHTML(sb.projects[0])));
  sb.ssSetNotNeeded(PID, 'points', false);
  assert.strictEqual(sb.projects[0].setupNotNeeded, undefined);
  assert.strictEqual(byKey(steps(), 'points').state, 'open');
});
check('8 folded line when all done or not needed; open list when not', () => {
  setStore([building('A', [4]), building('B', [6])], [unit('VAV-1', { 'Zone Setpoint': '72' }), unit('VAV-2', { 'Zone Temp': '70' })]);
  let r = steps();
  assert.strictEqual(r.complete, true);
  assert.strictEqual(r.summary, 'Setup complete: 2 buildings, 10 bills, 2 units');
  assert.ok(/<details/.test(sb.ssHTML(sb.projects[0])));
  setStore([building('A', [4])], [], { setupNotNeeded: { points: true, setpoints: true } });
  r = steps();
  assert.strictEqual(r.complete, true);
  assert.strictEqual(r.summary, 'Setup complete: 1 building, 4 bills');
  setStore([building('A', [4])], []);
  assert.ok(!/<details/.test(sb.ssHTML(sb.projects[0])));
  assert.strictEqual(steps().complete, false);
});
check('9 HTML escape: a hostile building name or fact never reaches the page as markup', () => {
  const r = sb.ssComputeSteps({ loading: false, buildingCount: 0, buildingsWithBills: 0, namesWithoutBills: [], billCount: 0, unitCount: 0, unitsWithPoints: 0, unitsWithSetpoints: 0, buildingsWithSavedSetpoints: 0, notNeeded: {} });
  r.steps[0].fact = '<img src=x onerror=1>';
  r.steps[0].name = '"><script>';
  const html = sb._ssRow({ id: PID }, r.steps[0]);
  assert.ok(!/<img|<script/.test(html));
});
check('10 button targets exist (tab and section ids in core.js), and core.js prints the list at both places', () => {
  const core = read('app/core.js');
  const subtabsBlock = core.slice(core.indexOf('const PROJ_SUBTABS = {'), core.indexOf('function projTabResolve'));
  sb.SS_STEP_DEFS.forEach((def) => {
    assert.ok(core.indexOf("{ id: '" + def.tab + "', label:") !== -1, 'tab ' + def.tab + ' is in the tab list');
    assert.ok(core.indexOf('id="ptab-' + def.tab + '"') !== -1, 'ptab-' + def.tab + ' exists');
    if (def.sub) assert.ok(subtabsBlock.indexOf("{ id: '" + def.sub + "', label:") !== -1 && subtabsBlock.indexOf("'" + def.tab + "': [") !== -1, 'section ' + def.sub);
  });
  assert.strictEqual((core.match(/\$\{ssHTML\(p\)\}\$\{tasksHTML\}/g) || []).length, 2);
  assert.ok(/sPTab\('eq-matrix',null,'setpoints'\)/.test(sb.ssHTML(Object.assign({}, sb.projects[0]))));
});
check('11 a step is never a task: no en_tasks write, no tasks array touched', () => {
  setStore([building('A', [1])], []);
  sb.tasks = [];
  ssetCalls.length = 0;
  sb.ssHTML(sb.projects[0]);
  assert.strictEqual(ssetCalls.length, 0);
  assert.strictEqual(sb.tasks.length, 0);
  assert.ok(!/en_tasks/.test(read('app/setup-steps.js').replace(/\/\/.*$/gm, '')));
});
check('11b the units are counted once per stored matrix; a saved matrix is counted again; the normalized names are not made', () => {
  setStore([building('A', [1])], [unit('VAV-1', { 'Zone Setpoint': '72' })]);
  let normalized = 0;
  const owner = sb.emGetNormalizedPoints;
  sb.emGetNormalizedPoints = (row) => { normalized++; return owner(row); };
  const first = sb._ssMatrixCount(PID);
  assert.strictEqual(sb._ssMatrixCount(PID), first, 'same stored object: kept count');
  store['en_eqmatrix_' + PID] = { rows: [unit('VAV-1', { 'Zone Setpoint': '72' }), unit('VAV-2', { 'Zone Setpoint': '72' })] };
  assert.strictEqual(sb._ssMatrixCount(PID).unitsWithSetpoints, 2, 'a new stored object is counted again');
  sb.emGetNormalizedPoints = owner;
  assert.strictEqual(normalized, 0);
});
check('12 sync merge of en_projects keeps setupNotNeeded (real db.js merge)', () => {
  let src = read('app/db.js').split('\r').join('');
  const hook = '  return {\n    warmCache,';
  assert.ok(src.indexOf(hook) !== -1);
  src = src.replace(hook, '  return {\n    __t: { _mergeCollection },\n    warmCache,');
  const win = { addEventListener() {}, dispatchEvent() {}, location: { hostname: 'x' } };
  const ctx = {
    window: win, document: { addEventListener() {}, visibilityState: 'visible' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 },
    console, setTimeout, clearTimeout, setInterval, clearInterval, Promise, CustomEvent: function () {}, Event: function () {}, navigator: {},
    indexedDB: undefined, fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  };
  win.SyncClassification = require('../app/sync-classification.js');
  vm.createContext(ctx);
  vm.runInContext(src + '\n;this.__DB = DB;', ctx);
  const merge = ctx.__DB.__t._mergeCollection;
  const base = [{ id: 1, name: 'P', notes: 'a' }];
  const local = [{ id: 1, name: 'P', notes: 'a', setupNotNeeded: { points: true } }];
  const server = [{ id: 1, name: 'P', notes: 'b' }];
  const merged = merge('en_projects', base, local, server);
  assert.ok(merged, 'merge ran');
  const out = JSON.parse(JSON.stringify(merged.value))[0];
  assert.deepStrictEqual(out.setupNotNeeded, { points: true });
  assert.strictEqual(out.notes, 'b');
  const edited = [{ id: 1, name: 'P', notes: 'c', setupNotNeeded: { points: true } }];
  const back = JSON.parse(JSON.stringify(merge('en_projects', local, edited, local).value))[0]; // other user edits notes only: the field stays
  assert.strictEqual(back.notes, 'c');
  assert.deepStrictEqual(back.setupNotNeeded, { points: true });
});
console.log(pass + ' passed' + (process.exitCode ? ', some FAILED' : ''));
