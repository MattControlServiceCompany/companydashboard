/**
 * The real app code of the bill save paths in a Node vm, with test doubles for storage and screens.
 * Used by tools/test-bill-row-owner.js and tools/test-bill-reread.js. Synthetic data only.
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..', '..');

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
  const bfs = require('../bill-flags-sandbox.js');
  vm.runInContext(
    ['_fixISO', '_parseISO', 'calcDays', 'fmtDate'].map((n) => bfs.fnSource('app/utility-data.js', n)).join('\n'),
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
    _auditDiffBillFields = function () { return []; };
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

// Saves one extracted bill through one real save path and returns { row, meter, sb }. storedBills: the bills that the
// meter holds before the save (default none); the path then writes over the stored period.
async function savePath(pathName, extractedSrc, commodity, storedBills) {
  const sb = makeSandbox();
  const meter = { id: 'mT', commodity, account: extractedSrc.AccountNumber, maddr: '1 Sample Rd', bills: JSON.parse(JSON.stringify(storedBills || [])) };
  const bldg = { id: 'bT', name: 'Test Building', addr: '1 Sample Rd', addrAliases: [], meters: [meter] };
  const proj = { id: 1, name: 'Example Project', customerId: 'cust_1', scope: { buildingIds: ['bT'] } };
  sb.__fx = { meter, bldg, proj, bill: JSON.parse(JSON.stringify(extractedSrc)) };
  vm.runInContext('__cust = { cust_1: [__fx.bldg] }; projects = [__fx.proj];', sb);
  const run = (code) => vm.runInContext(code, sb);
  const match = {
    matchType: 'identity',
    proj,
    bldg,
    meter,
    projId: 1,
    bldgId: 'bT',
    meterId: 'mT',
    customerId: 'cust_1',
  };
  sb.__match = match;
  run('var __toasts = []; showToast = function (text) { __toasts.push(text); };');
  const bill = sb.__fx.bill;
  if (pathName === 'billRowFromExtracted') {
    return { row: sb.billRowFromExtracted(bill, meter, { pdf: { pdfBillId: 'x', hasPDF: false, pdfKey: null } }), meter };
  }
  if (pathName === '_saveBillToMatchedMeter') {
    const out = sb._saveBillToMatchedMeter(bill, match);
    assert.ok(out, 'save returned null');
  } else if (pathName === '_saveSinglePDFBill') {
    await sb._saveSinglePDFBill(bill, 1);
  } else if (pathName === 'confirmAutoAssign') {
    sb.__bills = [bill];
    run('window._pdfMultiBills = __bills; _autoAssignTarget = __match;');
    await sb.confirmAutoAssign();
  } else if (pathName === '_mbSaveOneBill') {
    sb.__bills = [bill];
    run('window._pdfMultiBills = __bills; _mbRowTargets[0] = __match;');
    const r = await sb._mbSaveOneBill(0, storedBills ? 'overwrite' : 'save');
    assert.ok(r && r.status === 'saved', 'mb save status ' + (r && r.status + ' ' + r.reason));
  } else if (pathName === 'confirmAssignBill') {
    sb.__store.en_pdf_bills = [bill];
    run(
      "_assignBillId = 'sbE'; _assignBillId = __fx.bill.id;" +
        "__dom = { 'abm-proj': { value: '1' }, 'abm-bldg': { value: 'bT' }, 'abm-meter': { value: 'mT' }," +
        " 'abm-new-acct': { value: '' }, 'abm-new-meterno': { value: '' }, 'abm-validation': { style: {} } };",
    );
    sb.confirmAssignBill();
  } else if (pathName === 'confirmManualAssign') {
    sb.__bills = [bill];
    run(
      'window._pdfMultiBills = __bills; _mamBillIdx = 0;' +
        "__dom = { 'mam-proj': { value: '1' }, 'mam-bldg': { value: 'bT' }, 'mam-meter': { value: 'mT' }," +
        " 'mam-mode-new': { checked: true }, 'mam-validation': { style: {} }," +
        " 'mam-start': { value: '2026-08-01' }, 'mam-end': { value: '2026-08-31' } };",
    );
    sb.confirmManualAssign();
  } else if (pathName === 'confirmManualAssign (chosen period)') {
    sb.__bills = [bill];
    run(
      'window._pdfMultiBills = __bills; _mamBillIdx = 0;' +
        "__dom = { 'mam-proj': { value: '1' }, 'mam-bldg': { value: 'bT' }, 'mam-meter': { value: 'mT' }," +
        " 'mam-mode-new': { checked: false }, 'mam-validation': { style: {} }, 'mam-period': { value: __fx.meter.bills[0].id }," +
        " 'mam-start': { value: '' }, 'mam-end': { value: '' } };",
    );
    sb.confirmManualAssign();
  } else if (pathName === 'overwriteDupBill') {
    sb.__bills = [bill];
    run('window._pdfMultiBills = __bills; closeDupModal = function () {}; _ensureBatchPdfStored = async function () {};');
    await run('_checkDuplicates(window._pdfMultiBills)');
    assert.ok(run('window._pdfDupMap[0]'), 'the stored bill was not found');
    run('window._dupModalIdx = 0;');
    await sb.overwriteDupBill();
  } else if (pathName === '_autoCreateMeterAndSaveBill') {
    sb.__row = sb.billRowFromExtracted(bill, null, {});
    assert.ok(run('_autoCreateMeterAndSaveBill(__fx.bill, 1, __row, "bT")'), 'the save gave no result');
  } else if (pathName === 'autoAssignAllSavedBills') {
    sb.__store.en_pdf_bills = [bill];
    await sb.autoAssignAllSavedBills(1);
  } else if (pathName === 'assignSavedBillFromProj') {
    sb.__store.en_pdf_bills = [bill];
    run(
      "__dom = { ['sb-bldg-' + __fx.bill.id]: { value: 'bT' }, ['sb-meter-' + __fx.bill.id]: { value: 'mT' } };",
    );
    await sb.assignSavedBillFromProj(bill.id, 1);
  }
  assert.strictEqual(meter.bills.length, 1, pathName + ' saved ' + meter.bills.length + ' rows');
  return { row: meter.bills[0], meter, sb };
}

module.exports = { makeSandbox, savePath };
