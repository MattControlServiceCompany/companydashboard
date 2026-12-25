/**
 * test-bill-reread.js - a bill that is already stored is read again from a PDF (audit items BILL-06, BILL-07, BILL-08).
 *
 *   A. 'Attach PDFs only' does not mark a bill as saved when no stored period takes its PDF: Save All still stores it.
 *
 * The real app code runs in a vm (tools/lib/bill-save-sandbox.js). Synthetic data only.
 * Usage: node tools/test-bill-reread.js
 */
const vm = require('vm');
const { makeSandbox } = require('./lib/bill-save-sandbox.js');

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('PASS ' + name);
  else {
    failures++;
    console.log('FAIL ' + name + (detail === undefined ? '' : ' -- ' + JSON.stringify(detail)));
  }
}
const copy = (value) => JSON.parse(JSON.stringify(value));

// One project, one building, one meter with the given stored bills, and one file with the given read bills.
function openFile(storedBills, readBills, commodity) {
  const sb = makeSandbox();
  sb.__stored = copy(storedBills);
  sb.__read = copy(readBills);
  vm.runInContext(
    `
    var __meter = { id: 'mT', commodity: '${commodity || 'Electric'}', account: '1000001', maddr: '1 Sample Rd', bills: __stored };
    var __bldg = { id: 'bT', name: 'Test Building', addr: '1 Sample Rd', addrAliases: [], meters: [__meter] };
    var __proj = { id: 1, name: 'Example Project', customerId: 'cust_1', scope: { buildingIds: ['bT'] } };
    __cust = { cust_1: [__bldg] };
    projects = [__proj];
    window._pdfMultiBills = __read;
    _mbInitFor = window._pdfMultiBills;
    __read.forEach(function (bill, i) {
      _mbRowTargets[i] = { matchType: 'identity', proj: __proj, bldg: __bldg, meter: __meter, projId: 1, bldgId: 'bT', meterId: 'mT', customerId: 'cust_1' };
      _mbRowState[i] = { checked: true, skipped: false };
    });
    var __toasts = [];
    showToast = function (text) { __toasts.push(text); };
    `,
    sb,
  );
  return { sb, run: (code) => vm.runInContext(code, sb), bills: () => vm.runInContext('__meter.bills', sb) };
}

const READ_AUGUST = {
  UtilityCompany: 'Example Electric',
  AccountNumber: '1000001',
  Commodity: 'Electric',
  BillingPeriodStart: '08/01/2026',
  BillingPeriodEnd: '08/31/2026',
  kWhConsumed: '41,200',
  ActualKW: '90',
  BilledKW: '100',
  FacilitiesKW: '80',
  BilledKWCharge: '1,236.00',
  FacilitiesCharge: '100.00',
  EnergyOnPeakCharge: '2,500.00',
  EnergyOffPeakCharge: '1,011.82',
  TotalCurrentCharges: '4,847.82',
};
const STORED_JULY = { id: 'r1', start: '2026-07-01', end: '2026-07-31', kwh: 9000, totalCost: 900 };

(async () => {
  // A. BILL-06
  {
    const file = openFile([STORED_JULY], [READ_AUGUST]);
    const attach = await file.run("_mbSaveOneBill(0, 'attach-pdf-only')");
    check('A1 a bill with no stored period: reported as not matched', attach.status === 'attach-unmatched', attach);
    check('A2 nothing was stored', file.bills().length === 1, file.bills().length);
    check('A3 the bill is still a new bill', file.run('_mbBillSaveState(0)') === 'new', file.run('_mbBillSaveState(0)'));
    const rows = file.run("_mbClassifyRows('save')");
    check('A4 Save All has the bill in its list', rows.toSave.includes(0), rows);
    const save = await file.run("_mbSaveOneBill(0, 'save')");
    check('A5 a Save stores it', save.status === 'saved' && !save.alreadySaved && file.bills().length === 2, save);
  }
  {
    const file = openFile([Object.assign({}, STORED_JULY, { start: '2026-08-01', end: '2026-08-31' })], [READ_AUGUST]);
    const attach = await file.run("_mbSaveOneBill(0, 'attach-pdf-only')");
    check('A6 a bill with a stored period is done after the attach', attach.status !== 'attach-unmatched' && file.run('_mbBillSaveState(0)') === 'saved-now', attach);
  }
 {
    // The same mode in a file with the bills of one account (_dupBulkAction): the July bill is stored, August is not.
    const july = Object.assign({}, READ_AUGUST, { BillingPeriodStart: '07/01/2026', BillingPeriodEnd: '07/31/2026', _pdfSharedKey: 'test' });
    const file = openFile([STORED_JULY], [july, Object.assign({}, READ_AUGUST, { _pdfSharedKey: 'test' })]);
    file.run("var __dom = { pdfProjSel: { value: '' } }; var __summary = null; _bulkProgressShow = _bulkProgressUpdate = _bulkProgressDone = function () {}; closeDupModal = function () {}; _showSaveSummary = function (rows) { __summary = rows; };");
    await file.run('_checkDuplicates(window._pdfMultiBills)');
    await file.run("_dupBulkAction('attach-pdf-only')");
    check('A7 one account: the stored bill has the PDF, no new bill was made', file.bills().length === 1 && file.bills()[0].hasPDF === true, file.bills());
    check('A8 one account: the message names the bill that is not stored', /1 not stored yet/.test(file.run("__toasts.join(' | ')")), file.run('__toasts'));
    check('A9 one account: the page still knows of a bill that is not stored', file.run('window._pdfBillsSaved') === false);
    await file.run('_checkDuplicates(window._pdfMultiBills)');
    await file.run("_dupBulkAction('merge')");
    check('A10 one account: a later save stores it', file.bills().length === 2, file.bills().map((bill) => bill.start));
  }

  console.log(failures ? '\n' + failures + ' FAILED' : '\nALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.log('FAIL ' + (error && error.stack));
  process.exit(1);
});
