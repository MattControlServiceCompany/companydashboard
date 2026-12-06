/**
 * test-bill-save-keeps-values.js (backlog 9463ae2e)
 *
 * Edit Billing Period save (saveBillRow, app/csv-import.js) changes ONLY the fields the user changed.
 * Real app code in a vm sandbox; the modal inputs are test doubles whose values are what openBillModal
 * would show (text as stored, numbers formatted, rates recomputed) and _billModalInitial is set to
 * those shown values, as openBillModal does after it fills the form. Synthetic data only.
 *
 * Usage: node tools/test-bill-save-keeps-values.js
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');

function makeSandbox() {
  const el = () => ({
    style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    appendChild() {},
    addEventListener() {},
    setAttribute() {},
    querySelectorAll: () => [],
    querySelector: () => null,
  });
  const sandbox = {
    document: {
      getElementById: (id) => (sandbox.__dom && sandbox.__dom[id]) || null,
      addEventListener() {},
      createElement: el,
      querySelectorAll: () => [],
      querySelector: () => null,
      body: el(),
    },
    console: { log() {}, warn() {}, error() {} },
    navigator: { userAgent: 'node' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setInterval: () => 0,
    clearInterval() {},
    setTimeout: (fn) => {
      try {
        if (typeof fn === 'function') fn();
      } catch (e) {
        /* ignore */
      }
      return 0;
    },
    clearTimeout() {},
    requestAnimationFrame: () => 0,
    addEventListener() {},
    fetch: () => Promise.reject(new Error('no network in test')),
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  const files = [
    'lib/formatting.js',
    'computations/rates.js',
    'computations/savings.js',
    'lib/date-helpers.js',
    'computations/normalization.js',
    'computations/bill-flags.js',
    'computations/bill-repair.js',
    'lib/bill-row.js',
    'app/energy-savings.js',
    'app/bill-analysis.js',
    'lib/csv-parser.js',
    'app/csv-import.js',
    'app/core.js',
  ];
  for (const f of files) {
    try {
      vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), sandbox, { filename: path.basename(f) });
    } catch (e) {
      throw new Error('load failed ' + f + ': ' + e.message);
    }
  }
  const bfs = require('./bill-flags-sandbox.js');
  vm.runInContext(
    ['_fixISO', '_parseISO', 'calcDays', 'fmtDate', '_auditDiffBillFields'].map((n) => bfs.fnSource('app/utility-data.js', n)).join('\n'),
    sandbox,
  );
  // Test doubles for storage and screens. Everything under test is the real code.
  vm.runInContext(
    `
    var __store = { en_pdf_bills: [] };
    var __dom = {};
    var udSelProjId = null, udSelBldgId = null, udSelMeterId = null, udBillEditId = null;
    sget = function (k, fb) { return __store[k] !== undefined ? __store[k] : fb; };
    sset = function (k, v) { __store[k] = v; return Promise.resolve(); };
    saveUtilityData = function () {};
    showToast = function () {};
    renderProjSavedBills = function () {};
    renderSavedBills = function () {};
    renderUDDetail = function () {};
    renderUDProjList = function () {};
    renderMeterWorkspace = function () {};
    renderMultiBillUI = function () {};
    renderPDFFields = function () {};
    closeAssignModal = function () {};
    closeManualAssignModal = function () {};
    closeBillModal = function () {};
    updateBillCountBadge = function () {};
    logUtilityAudit = function () {};
    _auditCtxFromIds = function () { return {}; };
    _auditPeriodLabel = function () { return ''; };
    _inheritBaselinesForProject = function () { return 0; };
    meterLabel = function (m) { return m.commodity || 'meter'; };
    var __cust = {};
    getCustomerBuildings = function (cid) { return __cust[cid] || []; };
    forEachCustomerBuilding = function (list, fn) {
      (list || []).forEach(function (p) {
        (__cust[p.customerId] || []).forEach(function (b) { fn(b, p, p.customerId); });
      });
    };
    getUDBldgs = function (pid) {
      var p = projects.find(function (x) { return x.id === pid; });
      return p ? (__cust[p.customerId] || []) : [];
    };
    getUDBldg = function (pid, bid) { return getUDBldgs(pid).find(function (b) { return b.id === bid; }); };
    getUDMeter = function (pid, bid, mid) { var b = getUDBldg(pid, bid); return b ? b.meters.find(function (m) { return m.id === mid; }) : null; };
    getUDBldgByCustomer = function (cid, bid) { return (__cust[cid] || []).find(function (b) { return b.id === bid; }); };
    `,
    sandbox,
  );
  return sandbox;
}


let failures = 0;
let passes = 0;
function check(name, ok, detail) {
  if (ok) {
    passes++;
    console.log('PASS ' + name);
  } else {
    failures++;
    console.log('FAIL ' + name + (detail ? ' -- ' + detail : ''));
  }
}

// The stored row, in the forms a PDF import leaves: numbers as numbers, numbers as padded strings, a stored rate
// that differs from the one the modal shows.
function storedRow() {
  return {
    id: 'r1',
    start: '2026-08-01',
    end: '2026-08-31',
    customerName: 'EXAMPLE SCHOOL DIST #100',
    serviceAddress: '100 W 1ST ST EXAMPLE KS',
    accountNumber: '1000001',
    kwh: 53786.28,
    tdcKW: '275.9400',
    ptsCharge: 55.4,
    meterMultiplier: '600.0000',
    totalKwRate: 5.5979923171704,
    totalKwhRate: 0.12777700930423147,
    hasPDF: true,
    pdfKey: 'pdf_1',
    pdfBillId: 'b_1',
    fromPDF: true,
    _flags: [{ id: 'x', label: 'old label', dismissed: false }],
  };
}
// What the modal shows for each schema field of that row.
const SHOWN = {
  start: '2026-08-01',
  end: '2026-08-31',
  customerName: 'EXAMPLE SCHOOL DIST #100',
  serviceAddress: '100 W 1ST ST EXAMPLE KS',
  accountNumber: '1000001',
  kwh: '53,786.28',
  tdcKW: '275.94',
  ptsCharge: '$55.40',
  meterMultiplier: '600',
  totalKwRate: '12.59459',
  totalKwhRate: '0.05407',
};

function setup(row, shown) {
  const sb = makeSandbox();
  const other = { id: 'r0', start: '2026-07-01', end: '2026-07-31', customerName: 'OTHER', _flags: [{ id: 'y', label: 'keep', dismissed: false }] };
  const meter = { id: 'mT', commodity: 'Electric', account: '1000001', bills: row ? [other, row] : [other] };
  const bldg = { id: 'bT', name: 'Test Building', meters: [meter] };
  const proj = { id: 1, name: 'Example Project', customerId: 'cust_1', scope: { buildingIds: ['bT'] } };
  sb.__fx = { meter, bldg, proj };
  vm.runInContext('__cust = { cust_1: [__fx.bldg] }; projects = [__fx.proj];', sb);
  const dom = {};
  Object.keys(shown).forEach((k) => (dom['bl-' + k] = { value: shown[k] }));
  sb.__dom = dom;
  vm.runInContext(
    "udSelProjId = 1; udSelBldgId = 'bT'; udSelMeterId = 'mT'; udBillEditId = " + (row ? "'r1'" : 'null') + '; __dom = this.__dom;',
    sb,
  );
  // The modal snapshot (openBillModal): the value each input showed when it opened.
  sb.__init = row ? Object.assign({}, shown) : {};
  vm.runInContext('_billModalInitial = this.__init;', sb);
  // Toasts are recorded.
  sb.__toasts = [];
  vm.runInContext('showToast = function (t) { __toasts.push(t); };', sb);
  return { sb, meter, other, dom };
}
const clone = (o) => JSON.parse(JSON.stringify(o));
function changedKeys(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort();
}

// 1. Open and save with no edit.
{
  const row = storedRow();
  const before = clone(storedRow());
  const t = setup(row, SHOWN);
  const otherBefore = clone(t.other);
  t.sb.saveBillRow();
  const after = t.meter.bills.find((r) => r.id === 'r1');
  check('1: no edit leaves the stored row deep-equal (same types)', JSON.stringify(after) === JSON.stringify(before), changedKeys(before, after).join(','));
  check('1: no _userCorrected entry added', !after._userCorrected, JSON.stringify(after._userCorrected));
  check('1: the other bill is unchanged', JSON.stringify(t.other) === JSON.stringify(otherBefore));
  check('1: toast says the record was updated', t.sb.__toasts.includes('Record updated \u2713'), t.sb.__toasts.join('|'));
}
// 2. One text field, spaces and characters kept.
{
  const row = storedRow();
  const before = clone(storedRow());
  const t = setup(row, SHOWN);
  t.dom['bl-customerName'].value = '  NEW NAME,  Inc #5  ';
  t.sb.saveBillRow();
  const after = t.meter.bills.find((r) => r.id === 'r1');
  check('2: only customerName changed', changedKeys(before, after).join(',') === '_userCorrected,customerName', changedKeys(before, after).join(','));
  check('2: typed spaces, comma and # kept, ends trimmed', after.customerName === 'NEW NAME,  Inc #5', JSON.stringify(after.customerName));
  check(
    '2: _userCorrected has only customerName',
    JSON.stringify(Object.keys(after._userCorrected)) === '["customerName"]' &&
      after._userCorrected.customerName.original === 'EXAMPLE SCHOOL DIST #100',
    JSON.stringify(after._userCorrected),
  );
  check('2: serviceAddress keeps its spaces', after.serviceAddress === before.serviceAddress);
}
// 3. One number field changed; bad numbers refused.
{
  const row = storedRow();
  const before = clone(storedRow());
  const t = setup(row, SHOWN);
  t.dom['bl-kwh'].value = '54,000.5';
  t.sb.saveBillRow();
  const after = t.meter.bills.find((r) => r.id === 'r1');
  check('3: only kwh changed (plus its mark)', changedKeys(before, after).join(',') === '_userCorrected,kwh', changedKeys(before, after).join(','));
  check('3: kwh stored as a plain number string, as a new save stores it', after.kwh === '54000.5', JSON.stringify(after.kwh));
  for (const bad of ['12,5', 'abc']) {
    const r2 = storedRow();
    const t2 = setup(r2, SHOWN);
    t2.dom['bl-kwh'].value = bad;
    t2.sb.saveBillRow();
    const a2 = t2.meter.bills.find((r) => r.id === 'r1');
    check('3: "' + bad + '" refused, row unchanged', JSON.stringify(a2) === JSON.stringify(before) && /not a number/.test(t2.sb.__toasts.join('|')), t2.sb.__toasts.join('|'));
  }
}
// 4. A number typed equal to the stored value is not a change.
{
  const row = storedRow();
  const before = clone(storedRow());
  const t = setup(row, SHOWN);
  t.dom['bl-tdcKW'].value = '275.9400';
  t.dom['bl-ptsCharge'].value = '55.4';
  t.dom['bl-meterMultiplier'].value = '600.0000';
  t.dom['bl-kwh'].value = '53786.280';
  t.sb.saveBillRow();
  const after = t.meter.bills.find((r) => r.id === 'r1');
  check('4: numerically equal numbers are not rewritten or marked', JSON.stringify(after) === JSON.stringify(before), changedKeys(before, after).join(','));
}
// 5. Fields the form does not show are never written or marked (also when another field changes).
{
  const row = storedRow();
  const before = clone(storedRow());
  const t = setup(row, SHOWN);
  t.dom['bl-accountNumber'].value = '1000002';
  t.sb.saveBillRow();
  const after = t.meter.bills.find((r) => r.id === 'r1');
  const hidden = ['hasPDF', 'pdfKey', 'pdfBillId', 'fromPDF'];
  check('5: hidden fields kept, none marked', hidden.every((k) => after[k] === before[k] && !(k in (after._userCorrected || {}))), JSON.stringify(after._userCorrected));
  check('5: the stored _flags are kept', JSON.stringify(after._flags) === JSON.stringify(before._flags));
}
// 6. An unedited rate never overwrites the stored one; an edited rate is written.
{
  const row = storedRow();
  const t = setup(row, SHOWN);
  t.dom['bl-customerName'].value = 'CHANGED';
  t.sb.saveBillRow();
  const after = t.meter.bills.find((r) => r.id === 'r1');
  check(
    '6: stored rates untouched (same value and type)',
    after.totalKwRate === 5.5979923171704 && after.totalKwhRate === 0.12777700930423147 && !('totalKwRate' in (after._userCorrected || {})),
    JSON.stringify([after.totalKwRate, after.totalKwhRate]),
  );
  const t2 = setup(storedRow(), SHOWN);
  t2.dom['bl-totalKwhRate'].value = '0.09';
  t2.sb.saveBillRow();
  const a2 = t2.meter.bills.find((r) => r.id === 'r1');
  check('6: an edited rate is written', a2.totalKwhRate === '0.09', JSON.stringify(a2.totalKwhRate));
}
// 7. New bill (no row yet).
{
  const t = setup(null, {});
  t.dom['bl-start'] = { value: '2026-09-01' };
  t.dom['bl-end'] = { value: '2026-09-30' };
  t.dom['bl-customerName'] = { value: 'NEW  CUSTOMER' };
  t.dom['bl-kwh'] = { value: '1,200' };
  t.sb.saveBillRow();
  const added = t.meter.bills.find((r) => r.id !== 'r0');
  check(
    '7: new bill is added with the typed values',
    added && added.start === '2026-09-01' && added.end === '2026-09-30' && added.customerName === 'NEW  CUSTOMER' && added.kwh === '1200',
    JSON.stringify(added),
  );
  check('7: no _userCorrected on a new bill', added && !added._userCorrected);
}
// 8. A start date cleared is refused.
{
  const t = setup(storedRow(), SHOWN);
  t.dom['bl-start'].value = '';
  t.sb.saveBillRow();
  check('8: cleared start date refused', /Start and end date required/.test(t.sb.__toasts.join('|')), t.sb.__toasts.join('|'));
}
// 9. Gas usage change recomputes therms from the stored row plus the change.
{
  const sbx = makeSandbox();
  const row = { id: 'r1', start: '2026-08-01', end: '2026-08-31', naturalGasTherms: '500', therms: '500' };
  const meter = { id: 'mT', commodity: 'Gas', bills: [row] };
  const bldg = { id: 'bT', name: 'B', meters: [meter] };
  sbx.__fx = { meter, bldg, proj: { id: 1, name: 'P', customerId: 'cust_1', scope: { buildingIds: ['bT'] } } };
  vm.runInContext('__cust = { cust_1: [__fx.bldg] }; projects = [__fx.proj];', sbx);
  const shown = { start: '2026-08-01', end: '2026-08-31', naturalGasTherms: '500' };
  sbx.__dom = { 'bl-start': { value: shown.start }, 'bl-end': { value: shown.end }, 'bl-naturalGasTherms': { value: '650' } };
  sbx.__init = shown;
  vm.runInContext("udSelProjId = 1; udSelBldgId = 'bT'; udSelMeterId = 'mT'; udBillEditId = 'r1'; __dom = this.__dom; _billModalInitial = this.__init;", sbx);
  sbx.saveBillRow();
  check('9: gas therms change updates therms from the changed usage', row.naturalGasTherms === '650' && Number(row.therms) === 650, JSON.stringify(row));
}

console.log('\n' + passes + ' passed, ' + failures + ' failed');
process.exit(failures ? 1 : 0);
