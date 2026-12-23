// tools/test-norm-rows-repeated-work.js: the first open of the Savings tab asks each distinct question ONE time (backlog 789041bb, 2026-12-22).
// A project of 39 libraries took 49 s: the Service Proposal estimate read the HVAC load of each building about 15 times (resolveHvacLoadData: it normalizes every bill of the
// building, getNormRows) and the fan rows of the other buildings about B times (fanReadUnits). This test counts the work, never the time, so a busy PC cannot break it:
//   1. One pass (fanWithReadMemo) sizing the fans of B buildings reads each building's fan rows ONCE (B reads, not B x B).
//   2. One pass (hvlWithLoadMemo) asks the owner of the HVAC load ONCE per building; a second building, or another building object, asks again.
//   3. Nothing is kept after a pass; a stored change inside a pass (DB.dataVersion) gives a new answer; an edit of a bill, the basis, one weather month or the baseline
//      between two passes gives the new number at once (the memo is empty when a pass starts).
//   4. The estimate of the Service Proposal opens the pass (source scan: _pricingWithHvacMemos in the three entry points).
// Run: node tools/test-norm-rows-repeated-work.js    SYNTHETIC data only.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
let passed = 0;
let failed = 0;
function check(cond, msg) {
  if (cond) passed++;
  else failed++;
  console.log((cond ? 'PASS ' : 'FAIL ') + msg);
}
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8').replace(/\r\n/g, '\n');

// ---- 1. fan rows: B buildings, each with one fan unit that has no size (so each building reads the other buildings) ----
const B = 6;
const buildings = Array.from({ length: B }, (_, i) => ({ id: 'b' + i, name: 'Hall ' + i }));
let dataVersion = 1;
const fanSandbox = {
  console,
  window: { DB: { dataVersion: () => dataVersion } },
  getUDBldg: (p, id) => buildings.find((b) => b.id === id) || null,
  getUDBldgs: () => buildings,
  hvacEstimateForBuilding: () => null,
  resolveHvacLoadData: () => ({ source: 'none', label: 'No utility data yet' }),
  emLoadMatrix: () => ({
    rows: buildings.map((b, i) => ({ id: 'r' + i, building: b.name, equipName: 'AHU-' + i, category: 'ahu', pts: {}, pointsRaw: { 'Supply Fan VFD Fault': '0' } })),
    edits: {},
  }),
  emGetNormalizedPoints: (row) => row.pts || {},
  emGetCellValByDef: () => '',
  _emNormBldgNameForJoin: (n) => String(n).toLowerCase().trim(),
  btGetData: () => ({ buildings: {} }),
};
vm.createContext(fanSandbox);
['lib/formatting.js', 'computations/physics.js', 'computations/fan-savings.js'].forEach((f) => vm.runInContext(read(f), fanSandbox, { filename: f }));
let builds = 0;
const buildOriginal = vm.runInContext('fanReadUnitsBuild', fanSandbox);
fanSandbox.fanReadUnitsBuild = function () {
  builds++;
  return buildOriginal.apply(this, arguments);
};
const sizeAll = () => buildings.forEach((b) => fanSandbox.fanBuildingUnitModels('p', b.id, 500000));

builds = 0;
sizeAll();
const withoutPass = builds;
check(withoutPass === B * B, 'no pass: sizing the fans of ' + B + ' buildings reads ' + withoutPass + ' times (each building reads all the others)');
builds = 0;
vm.runInContext('fanWithReadMemo', fanSandbox)(sizeAll);
check(builds === B, 'one pass: each of the ' + B + ' buildings is read ONCE (' + builds + ' reads)');
builds = 0;
vm.runInContext('fanWithReadMemo', fanSandbox)(() => {
  sizeAll();
  dataVersion++; // a stored value changed inside the pass
  sizeAll();
});
check(builds === 2 * B, 'a stored change inside a pass reads every building again (' + builds + ' reads)');
builds = 0;
sizeAll();
check(builds === B * B, 'nothing is kept after the pass (' + builds + ' reads on the next call)');

// ---- 2 and 3. the HVAC load owner: the memo block of app/calculators.js on a counting owner whose answer depends on a bill, the basis, one weather month and the baseline ----
const calc = read('app/calculators.js');
const start = calc.indexOf('let _hvlLoadMemo = null;');
const endMarker = '  return out;\n};\n';
const end = calc.indexOf(endMarker, start);
check(start > 0 && end > start, 'the pass memo block is in app/calculators.js');
const memoSource = calc.slice(start, end + endMarker.length);
let ownerCalls = 0;
const inputs = { bill: 1000, basis: 'calendar', wxJan: 800, baselineMonths: 12 };
let dv = 1;
const loadSandbox = { console, window: { DB: { dataVersion: () => dv }, _emActivePid: 'p' } };
vm.createContext(loadSandbox);
loadSandbox.owner = () => {
  ownerCalls++;
  return { value: [inputs.bill, inputs.basis, inputs.wxJan, inputs.baselineMonths].join('|') };
};
vm.runInContext('function resolveHvacLoadData(projId, b) { return owner(projId, b); }\n' + memoSource, loadSandbox);
const resolve = loadSandbox.resolveHvacLoadData;
const pass = loadSandbox.hvlWithLoadMemo;
const bldA = { id: 'a' };
const bldB = { id: 'b' };

ownerCalls = 0;
for (let i = 0; i < 15; i++) resolve('p', bldA);
check(ownerCalls === 15, 'no pass: 15 asks run the owner 15 times (' + ownerCalls + ')');
ownerCalls = 0;
pass(() => {
  for (let i = 0; i < 15; i++) resolve('p', bldA);
});
check(ownerCalls === 1, 'one pass: 15 asks for one building run the owner ONCE (' + ownerCalls + ')');
ownerCalls = 0;
pass(() => {
  resolve('p', bldA);
  resolve('p', bldB);
  resolve('q', bldA);
  resolve('p', bldA);
});
check(ownerCalls === 3, 'one pass: a second building and another project each ask once more (' + ownerCalls + ')');
ownerCalls = 0;
pass(() => {
  resolve('p', bldA);
  resolve('p', { id: 'a' }); // another object with the same id is another question
});
check(ownerCalls === 2, 'one pass: another building object with the same id asks again (' + ownerCalls + ')');
ownerCalls = 0;
pass(() => {
  resolve('p', bldA);
  dv++; // a stored change inside the pass
  resolve('p', bldA);
});
check(ownerCalls === 2, 'a stored change inside a pass gives a new answer (' + ownerCalls + ')');
const edits = {
  'a bill': () => (inputs.bill = 1234),
  'the basis': () => (inputs.basis = 'billing'),
  'one weather month': () => (inputs.wxJan = 811),
  'the baseline': () => (inputs.baselineMonths = 11),
};
Object.keys(edits).forEach((name) => {
  const before = pass(() => resolve('p', bldA).value);
  edits[name]();
  const after = pass(() => resolve('p', bldA).value);
  check(before !== after, 'edit of ' + name + ': the next pass shows the new number at once (' + before + ' -> ' + after + ')');
});
const sandboxNoPass = vm.runInContext('typeof _hvlLoadMemo', loadSandbox);
check(sandboxNoPass === 'object', 'the memo variable exists and is null outside a pass');
check(vm.runInContext('_hvlLoadMemo', loadSandbox) === null, 'nothing is kept after a pass');

// ---- 4. the entry points of the estimate open the pass (source scan) ----
const pricing = read('app/pricing-estimator.js');
const body = (name) => {
  const at = pricing.indexOf('function ' + name + '(');
  return at < 0 ? '' : pricing.slice(at, at + 1800);
};
['_pricingWithCollectMemo', '_pricingOptionSavingsEstimateUncached', '_pricingEstimateBuilding'].forEach((name) => {
  check(/_pricingWithHvacMemos\(/.test(body(name)), name + ' opens the HVAC pass memos');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
