/**
 * The real app code of the bill save paths in a Node vm, with test doubles for storage and screens.
 * Used by tools/test-bill-row-owner.js and tools/test-bill-reread.js. Synthetic data only.
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');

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

module.exports = { makeSandbox };
