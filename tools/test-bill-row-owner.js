/**
 * test-bill-row-owner.js (backlog item 37a70523, defect H5)
 *
 * The bill row saved on a meter has ONE builder: billRowFromExtracted (lib/bill-row.js). The nine former
 * builders all call it. This test saves the same synthetic extracted bill through each real path, in a
 * vm sandbox with the REAL app code, and checks:
 *   1. the saved rows are identical (the row id and the PDF link keys belong to the path and are left out);
 *   2. the rate readers (getMonthKwRate, getMonthBillRate, getBillKwCost, getBillKwhCost, getBillFacKWCost)
 *      give the same answer for every path (the audit case: core.js gave kW rate 4.5, the PDF path 6.5);
 *   3. gas and water bills too;
 *   4. the Edit Billing Period form (saveBillRow) and billRowFromFields add only the canonical therms;
 *   5. no retired roll-up (kwhCost, kwCost, otherCost, taxCost) is written, and only one row literal exists.
 * Synthetic data only: no client names, accounts or addresses.
 *
 * Usage: node tools/test-bill-row-owner.js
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

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('PASS ' + name);
  else {
    failures++;
    console.log('FAIL ' + name + (detail ? ' -- ' + detail : ''));
  }
}

// A synthetic electric bill with every line the savings rates read: demand, TDC, facilities, ECA, EER, PTS,
// on-peak and off-peak energy, customer charge, franchise fee. Billed kW 100 and Actual kW 90.
const ELECTRIC = {
  id: 'sbE',
  UtilityCompany: 'Example Electric',
  AccountNumber: '1000001',
  Commodity: 'Electric',
  BillingPeriodStart: '08/01/2026',
  BillingPeriodEnd: '08/31/2026',
  kWhConsumed: '10000',
  ActualKW: '90',
  BilledKW: '100',
  FacilitiesKW: '80',
  BilledKWCharge: '400.00',
  TDCCharge: '50.00',
  FacilitiesCharge: '100.00',
  ECACharge: '120.00',
  EERCharge: '10.00',
  PTSCharge: '5.00',
  EnergyOnPeakCharge: '500.00',
  EnergyOffPeakCharge: '300.00',
  EnergyOnPeakKWh: '6000',
  EnergyOffPeakKWh: '4000',
  CustomerCharge: '25.00',
  FranchiseFee: '30.00',
  RateSchedule: 'Example Rate',
  TotalCurrentCharges: '1540.00',
  _pageStart: 1,
  _pageEnd: 1,
};
const GAS = {
  id: 'sbG',
  UtilityCompany: 'Example Gas',
  AccountNumber: '2000001',
  Commodity: 'Gas',
  BillingPeriodStart: '08/01/2026',
  BillingPeriodEnd: '08/31/2026',
  NaturalGasTherms: '500',
  GasCharge: '400.00',
  TotalCurrentCharges: '420.00',
};
const WATER = {
  id: 'sbW',
  UtilityCompany: 'Example Water',
  AccountNumber: '3000001',
  Commodity: 'Water',
  BillingPeriodStart: '08/01/2026',
  BillingPeriodEnd: '08/31/2026',
  WaterUsage: '5000',
  WaterCharge: '60.00',
  WaterDebtPayment: '5.00',
  WaterFranchiseFee: '3.90',
  SewerUsage: '5000',
  SewerCharge: '40.00',
  SewerFranchiseFee: '2.40',
  TotalCurrentCharges: '111.30',
};

// Row keys that belong to the path, not to the bill.
const PATH_KEYS = ['id', 'pdfBillId', 'hasPDF', 'pdfKey', 'pdfPageStart', 'pdfPageEnd'];
function bareRow(row) {
  const o = JSON.parse(JSON.stringify(row)); // drops undefined, like the stored copy
  PATH_KEYS.forEach((k) => delete o[k]);
  return o;
}

const PATHS = [
  'billRowFromExtracted',
  '_saveBillToMatchedMeter',
  '_saveSinglePDFBill',
  'confirmAutoAssign',
  '_mbSaveOneBill',
  'confirmAssignBill',
  'confirmManualAssign',
  'autoAssignAllSavedBills',
  'assignSavedBillFromProj',
];

// Saves one extracted bill through one path onto a fresh meter and returns { row, meter }.
async function savePath(pathName, extractedSrc, commodity) {
  const sb = makeSandbox();
  const meter = { id: 'mT', commodity, account: extractedSrc.AccountNumber, maddr: '1 Sample Rd', bills: [] };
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
    const r = await sb._mbSaveOneBill(0, 'save');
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

// The numbers the savings read from a saved bill.
function rates(sb, row) {
  const bills = [row];
  return {
    kwRateActualBasis: sb.getMonthKwRate(bills, '2026-08'),
    kwRateBilledBasis: sb.getMonthKwRate(bills, '2026-03'),
    kwhRate: sb.getMonthBillRate(bills, 'kwh'),
    kwBillRate: sb.getMonthBillRate(bills, 'kw'),
    kwCost: sb.getBillKwCost(row),
    kwhCost: sb.getBillKwhCost(row),
    facKWCost: sb.getBillFacKWCost(row),
    gasRate: sb.getMonthBillRate(bills, 'gas'),
    gasCost: sb.getBillGasCost ? sb.getBillGasCost(row) : null,
  };
}

async function compareCommodity(label, extracted, commodity) {
  const results = {};
  for (const p of PATHS) {
    try {
      results[p] = await savePath(p, extracted, commodity);
    } catch (e) {
      check(label + ': ' + p + ' saved a row', false, e && e.message);
    }
  }
  const ref = results['billRowFromExtracted'];
  if (!ref) return;
  const refRow = bareRow(ref.row);
  const refRates = rates(ref.sb || makeSandbox(), ref.row);
  for (const p of PATHS) {
    const r = results[p];
    if (!r) continue;
    const row = bareRow(r.row);
    let same = true;
    const diffs = [];
    const keys = new Set([...Object.keys(row), ...Object.keys(refRow)]);
    keys.forEach((k) => {
      if (JSON.stringify(row[k]) !== JSON.stringify(refRow[k])) {
        same = false;
        diffs.push(k + ': ' + JSON.stringify(row[k]) + ' vs ' + JSON.stringify(refRow[k]));
      }
    });
    check(label + ': ' + p + ' row identical to the owner row', same, diffs.slice(0, 6).join(' | '));
    const sbx = r.sb || makeSandbox();
    const got = rates(sbx, r.row);
    check(
      label + ': ' + p + ' rates identical (' + JSON.stringify(got).slice(0, 120) + ')',
      JSON.stringify(got) === JSON.stringify(refRates),
      JSON.stringify(got) + ' vs ' + JSON.stringify(refRates),
    );
    const retired = ['kwhCost', 'kwCost', 'otherCost', 'taxCost', 'thermCost', 'facKWCost'].filter((k) => k in r.row);
    check(label + ': ' + p + ' writes no retired roll-up', retired.length === 0, retired.join(','));
  }
  return refRates;
}

async function main() {
  // 1. Electric: the audit case.
  const er = await compareCommodity('electric', ELECTRIC, 'Electric');
  check(
    // v399 (Actual kW every month): getMonthKwRate is the one total actual kW rate, each charge over its own kW, and does not
    // depend on the month: demand 400 / billed kW 100 + TDC 50 / billed kW 100 + facilities 100 / facilities kW 80 = 4 + 0.5 + 1.25 = 5.75.
    // getMonthBillRate 'kw' stays the billed-kW line rate: (400 + 50 + 100) / 100 = 5.5.
    'electric: the kW rates are read from the component lines (total actual kW rate 5.75 in every month; billed-kW line rate 5.5)',
    er &&
      Math.abs(er.kwBillRate - 5.5) < 1e-9 &&
      Math.abs(er.kwRateActualBasis - 5.75) < 1e-9 &&
      er.kwRateBilledBasis === er.kwRateActualBasis,
    JSON.stringify(er),
  );
  check(
    'electric: component lines are on the row (demand 400, TDC cost, facilities 100)',
    er && er.kwCost === 450 && er.facKWCost === 100,
    JSON.stringify(er),
  );
  // 2. Gas and water.
  const gr = await compareCommodity('gas', GAS, 'Gas');
  check('gas: rate is charge / therms (0.8)', gr && Math.abs(gr.gasRate - 0.8) < 1e-9, JSON.stringify(gr));
  await compareCommodity('water', WATER, 'Water');
  // Every charge line that the bill reader gives for water and sewer has a place on the saved row, in the form and in the compare.
  {
    const sb = makeSandbox();
    vm.runInContext('__schema = BILL_SCHEMA; __layouts = BILL_MODAL_LAYOUTS; __water = CHARGE_FIELDS_WATER; __sewer = CHARGE_FIELDS_SEWER; __labels = _DUP_FIELD_LABELS;', sb);
    [['Water', sb.__water], ['Sewer', sb.__sewer]].forEach(([commodity, fields]) => {
      const inForm = sb.__schema[commodity].map((entry) => entry.pdfKey);
      const inLayout = JSON.stringify(sb.__layouts[commodity.toLowerCase()] || '');
      const missing = fields.filter((field) => {
        const row = sb.billRowFromExtracted({ ...WATER, Commodity: commodity, [field]: '7.77' });
        return !Object.values(row).some((value) => Number(value) === 7.77) || !inForm.includes(field) || !inLayout.includes(field) || !sb.__labels[field];
      });
      check(commodity + ': every charge line of the reader is saved, in the form and in the compare', fields.length > 1 && missing.length === 0, missing.join());
    });
  }

  // 3. The Edit Billing Period form: fields keyed by BILL_SCHEMA names go through billRowFromFields.
  {
    const sb = makeSandbox();
    const row = sb.billRowFromFields({ start: '2026-08-01', end: '2026-08-31', naturalGasCCF: '100', thermFactor: '1.03' });
    const therms = vm.runInContext('resolveGasUsageTherms({ naturalGasCCF: "100", thermFactor: "1.03" })', sb);
    check(
      'form: billRowFromFields adds the canonical therms and no other key',
      Object.keys(row).sort().join(',') === 'end,naturalGasCCF,start,thermFactor,therms' &&
        row.therms === String(therms) &&
        Number(row.therms) > 0,
      JSON.stringify(row),
    );
    const plain = sb.billRowFromFields({ start: '2026-08-01', end: '2026-08-31', kwh: '5' });
    check('form: no gas usage means no therms key', !('therms' in plain), JSON.stringify(plain));
  }
  {
    // saveBillRow end to end: the schema fields of the owner row, typed into the form, save an equal row.
    const owner = makeSandbox().billRowFromExtracted(ELECTRIC, null, {});
    const sb = makeSandbox();
    const meter = { id: 'mT', commodity: 'Electric', account: '1000001', bills: [] };
    const bldg = { id: 'bT', name: 'Test Building', meters: [meter] };
    const proj = { id: 1, name: 'Example Project', customerId: 'cust_1', scope: { buildingIds: ['bT'] } };
    sb.__fx = { meter, bldg, proj };
    vm.runInContext('__cust = { cust_1: [__fx.bldg] }; projects = [__fx.proj];', sb);
    const schema = vm.runInContext('_billSchemaFor("Electric")', sb).filter((e) => !e.section);
    const dom = {};
    const typed = {};
    // Number fields only: the form strips spaces and commas from every typed value (_billStripCurrency),
    // a separate matter from the row builder.
    schema.forEach((e) => {
      if (!['number', 'currency', 'rate5', 'rate3'].includes(e.type) && e.key !== 'start' && e.key !== 'end') return;
      const v = owner[e.key];
      if (v !== undefined && v !== null && v !== '') {
        dom['bl-' + e.key] = { value: String(v) };
        typed[e.key] = String(v);
      }
    });
    sb.__dom = dom;
    vm.runInContext("udSelProjId = 1; udSelBldgId = 'bT'; udSelMeterId = 'mT'; udBillEditId = null;", sb);
    vm.runInContext('__dom = this.__dom;', sb);
    sb.saveBillRow();
    const saved = meter.bills[0];
    const sameTyped = saved && Object.keys(typed).every((k) => String(saved[k]) === typed[k]);
    check('form: saveBillRow saves the typed schema fields unchanged', !!sameTyped, JSON.stringify(saved).slice(0, 200));
  }

  // 4. One row literal in the whole app.
  {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const found = [];
    for (const dir of ['app', 'lib', 'computations']) {
      for (const f of fs.readdirSync(path.join(root, dir))) {
        if (!f.endsWith('.js') || f.endsWith('.gate.js')) continue;
        const src = strip(fs.readFileSync(path.join(root, dir, f), 'utf8'));
        const n = (src.match(/^\s+const (billRow|newBillRow) = \{\s*$/gm) || []).length;
        if (n) found.push(dir + '/' + f + ' x' + n);
      }
    }
    check('one bill-row object literal in the app, in lib/bill-row.js', found.join() === 'lib/bill-row.js x1', found.join());
    const calls = (name) =>
      (fs.readFileSync(path.join(root, name), 'utf8').match(/billRowFrom(Extracted|Fields)\(/g) || []).length;
    check('app/core.js calls the owner twice', calls('app/core.js') === 2, String(calls('app/core.js')));
    check('app/csv-import.js calls the owner once', calls('app/csv-import.js') === 1, String(calls('app/csv-import.js')));
    check('app/bill-analysis.js calls the owner 6 times', calls('app/bill-analysis.js') === 6, String(calls('app/bill-analysis.js')));
  }

  console.log(failures ? '\n' + failures + ' FAILED' : '\nALL PASS');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.log('FAIL test crashed: ' + (e && e.stack));
  process.exit(1);
});
