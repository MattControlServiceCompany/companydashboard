/**
 * test-bill-reread.js - a bill that is already stored is read again from a PDF (audit items BILL-06, BILL-07, BILL-08).
 *
 *   A. 'Attach PDFs only' does not mark a bill as saved when no stored period takes its PDF: Save All still stores it.
 *   B. One bill gives one stored row: a new save, a batch Overwrite and a single Overwrite write the same values.
 *   C. A value that the user corrected by hand stays on every path, with its mark, and the message counts it.
 *   D. A value typed on the extraction screen is the newest hand value: it replaces, and the row gets the mark.
 *   E. The compare window: the lines, the first choice of a hand value, and what a chosen value takes along.
 *   F. One quantity in more than one unit (gas, propane) changes together or not at all.
 *   G. The link to the PDF: it moves as a whole and only to a file that is stored.
 *   H. The stored bill is found again by its id; a bill in Saved Bills follows the same rules.
 *   I. The list of read fields holds every value of the row builder.
 *
 * The real app code runs in a vm (tools/lib/bill-save-sandbox.js). Synthetic data only.
 * Usage: node tools/test-bill-reread.js
 */
const vm = require('vm');
const { makeSandbox, savePath } = require('./lib/bill-save-sandbox.js');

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
// The real owner of the stored file (_ensureBatchPdfStored) with a browser that cannot store it.
const FAILED_STORE =
  "pdfB64 = 'JVBERi0='; localStorage.setItem = function () { throw new Error('full'); };" +
  " _bpaSha256Hex = pdfLoad = pdfEnsureUploaded = null; bpaPdfKey = async function () { return 'en_pdf_shared_test'; };" +
  ' bpaStoreBlob = async function () { return null; };';
const WORKING_STORE = "bpaStoreBlob = async function () { return { key: 'en_pdf_shared_test' }; };";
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
    const noFile = await file.run("_mbSaveOneBill(0, 'attach-pdf-only')");
    check('A6 the PDF file could not be stored: nothing is attached and the bill is not done', noFile.attachStatus === 'no-pdf' && !file.bills()[0].hasPDF && file.run('_mbBillSaveState(0)') !== 'saved-now', noFile);
    file.run(FAILED_STORE);
    const failedStore = await file.run("_mbSaveOneBill(0, 'attach-pdf-only')");
    check('A6a a failed store is reported and the bill gets no key', failedStore.attachStatus === 'no-pdf' && !file.bills()[0].hasPDF && !file.run('window._pdfMultiBills[0]._pdfSharedKey'), failedStore);
    file.run(WORKING_STORE);
    const attach = await file.run("_mbSaveOneBill(0, 'attach-pdf-only')");
    check('A6b a bill with a stored period is done after the attach', attach.attachStatus === 'attached' && file.bills()[0].hasPDF === true && file.bills()[0].pdfKey === 'en_pdf_shared_test' && file.run('_mbBillSaveState(0)') === 'saved-now', attach);
  }
  for (const [store, stored] of [[FAILED_STORE, false], [FAILED_STORE + WORKING_STORE, true]]) {
    // Two bills of one file through the save to one meter: both have the file, or both do not.
    const july = Object.assign({}, READ_AUGUST, { BillingPeriodStart: '07/01/2026', BillingPeriodEnd: '07/31/2026' });
    const file = openFile([], [july, READ_AUGUST]);
    file.run(store + '_autoAssignTarget = _mbRowTargets[0];');
    await file.run('confirmAutoAssign()');
    const links = file.bills().map((bill) => [bill.hasPDF, bill.pdfKey]);
    check('A6c the save to one meter, file ' + (stored ? 'stored' : 'not stored') + ': every bill says so', links.length === 2 && links.every(([has, key]) => has === stored && key === (stored ? 'en_pdf_shared_test' : null)), links);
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

  // B. BILL-08
  const bare = (row) => {
    const values = copy(row);
    ['id', 'pdfBillId', 'hasPDF', 'pdfKey', 'pdfPageStart', 'pdfPageEnd'].forEach((key) => delete values[key]);
    Object.keys(values).forEach((key) => (values[key] === '' || values[key] === null) && delete values[key]);
    return values;
  };
  const differing = (a, b) => [...new Set(Object.keys(a).concat(Object.keys(b)))].filter((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key])).map((key) => key + ': ' + JSON.stringify(a[key]) + ' / ' + JSON.stringify(b[key]));
  const OVERWRITE_PATHS = [
    '_saveBillToMatchedMeter',
    '_saveSinglePDFBill',
    'confirmAutoAssign',
    '_mbSaveOneBill',
    'confirmAssignBill',
    'confirmManualAssign',
    'confirmManualAssign (chosen period)',
    '_autoCreateMeterAndSaveBill',
    'overwriteDupBill',
  ];
  const PERIOD = { BillingPeriodStart: '08/01/2026', BillingPeriodEnd: '08/31/2026' };
  const ELECTRIC = Object.assign({ id: 'sb1' }, READ_AUGUST, {
    GenerationKwh: '120',
    SolarCredit: '-12.50',
    RenewableCharge: '3.10',
    BillDate: '09/03/2026',
    ActualRKVA: '12',
    Meter1_StartRead: '100',
    Meter1_EndRead: '200',
    Meter1_kWh: '20,600',
    _rates: {
      BilledKWCharge: {
        parts: [
          { qty: 60, rate: 12.6, ocrCharge: 756, season: 'Sum' },
          { qty: 40, rate: 12, ocrCharge: 480, season: 'Win' },
        ],
      },
    },
  });
  const GAS = {
    id: 'sb2', UtilityCompany: 'Example Gas', AccountNumber: '1000001', Commodity: 'Gas', ...PERIOD,
    NaturalGasTherms: '1,500', GasCharge: '400.00', DeliveryCharge: '55.10', FranchiseFee1: '3.00', FranchiseFee2: '4.00', FranchiseFee: '7.00',
    StatementDate: '09/02/2026', TotalCurrentCharges: '462.10',
  };
  const WATER = {
    id: 'sb3', UtilityCompany: 'Example Water', AccountNumber: '1000001', Commodity: 'Water', ...PERIOD,
    WaterUsage: '5000', WaterCharge: '60.00', SewerUsage: '5000', SewerCharge: '40.00', StormWaterCharge: '0.00', TotalCurrentCharges: '100.00',
  };
  for (const [name, read, commodity] of [['electric', ELECTRIC, 'Electric'], ['gas', GAS, 'Gas'], ['water', WATER, 'Water']]) {
    const fresh = bare((await savePath('_mbSaveOneBill', read, commodity)).row);
    const old = { id: 'r1', start: '2026-08-01', end: '2026-08-31', accountNumber: '1000001', commodity, totalCost: 77, kwh: name === 'electric' ? 1 : '', therms: name === 'gas' ? '9' : '', waterCharge: name === 'water' ? 7 : '' };
    for (const path of OVERWRITE_PATHS) {
      const { row, meter } = await savePath(path, read, commodity, [old]);
      const diffs = differing(bare(row), fresh);
      check('B ' + name + ': ' + path + ' over a stored bill gives the row of a new save', meter.bills.length === 1 && row.id === 'r1' && !diffs.length, { rows: meter.bills.length, id: row.id, diffs });
    }
  }

  // C. BILL-07
  const HAND_MARK = { original: '4,847.82', at: '2026-12-01T10:00:00.000Z' };
  const HAND = { id: 'r1', start: '2026-08-01', end: '2026-08-31', accountNumber: '1000001', commodity: 'Electric', kwh: 41200, demandKW: 95, totalCost: '4900.00', facKW: '', _userCorrected: { totalCost: HAND_MARK, facKW: { original: '80', at: '2026-12-01T10:00:00.000Z' } } };
  for (const path of OVERWRITE_PATHS) {
    const { row, sb } = await savePath(path, ELECTRIC, 'Electric', [HAND]);
    check('C ' + path + ': the hand value stays, an emptied field stays empty, other values are new', row.totalCost === '4900.00' && row.facKW === '' && Number(row.demandKW) === 90, { totalCost: row.totalCost, facKW: row.facKW, demandKW: row.demandKW });
    check('C ' + path + ': the marks stay', JSON.stringify(row._userCorrected) === JSON.stringify(HAND._userCorrected), row._userCorrected);
    check('C ' + path + ': the message counts them', /2 values corrected by hand kept/.test(sb.__toasts.join(' | ')) || ['_saveBillToMatchedMeter', '_saveSinglePDFBill', '_mbSaveOneBill', '_autoCreateMeterAndSaveBill'].includes(path), sb.__toasts);
  }
  {
    // the four functions above give no message: their callers do. The batch save is one of them.
    const file = openFile([HAND], [READ_AUGUST]);
    file.run("confirmAsync = async function () { return true; }; _bulkProgressShow = _bulkProgressUpdate = _bulkProgressDone = function () {};");
    await file.run("confirmMultiBuildingSave('overwrite')");
    check('C the message of a batch Overwrite counts them', /2 values corrected by hand kept/.test(file.run("__toasts.join(' | ')")), file.run('__toasts'));
    file.run("_storeReadBill(__meter, billRowFromExtracted(__read[0], null, {}), 'overwrite')");
    check('C the count starts again after each message', file.run('_handValuesKeptText()') !== '' && file.run('_handValuesKeptText()') === '');
  }

  // D. typed on the extraction screen
  {
    const typed = Object.assign({}, ELECTRIC, { TotalCurrentCharges: '4,850.00', _userCorrected_TotalCurrentCharges: { original: '4,847.82', ts: Date.parse('2026-12-20T08:00:00Z') } });
    for (const path of ['_mbSaveOneBill', 'overwriteDupBill', 'confirmAssignBill']) {
      const { row } = await savePath(path, typed, 'Electric', [HAND]);
      check('D ' + path + ': the value typed on the screen replaces the older hand value', Number(row.totalCost) === 4850 && row._userCorrected.totalCost.original === '4,847.82' && row._userCorrected.totalCost.at === '2026-12-20T08:00:00.000Z', { total: row.totalCost, mark: row._userCorrected });
    }
    const { row } = await savePath('_mbSaveOneBill', typed, 'Electric');
    check('D a new bill keeps the mark of a typed value', row._userCorrected && row._userCorrected.totalCost.original === '4,847.82', row._userCorrected);
    const later = await savePath('overwriteDupBill', ELECTRIC, 'Electric', [row]);
    check('D a later read does not replace it', Number(later.row.totalCost) === 4850, later.row.totalCost);
  }

  // E. the compare window
  {
    const file = openFile([Object.assign({}, HAND, { _chargeParts: { BilledKWCharge: [{ qty: 50, rate: 10, charge: 500 }, { qty: 25, rate: 10, charge: 250 }, { qty: 20, rate: 10, charge: 200 }] }, demandCharge: 950, billedKW: '100' })], [Object.assign({}, ELECTRIC, { _pdfSharedKey: 'test' })]);
    file.run('closeDupModal = function () {}; _ensureBatchPdfStored = async function () {};');
    await file.run('_checkDuplicates(window._pdfMultiBills)');
    const lines = file.run('window._pdfDupMap[0].diffFields');
    const line = (key) => lines.find((entry) => entry.key === key);
    check('E a hand value is named', line('TotalCurrentCharges') && line('TotalCurrentCharges').byHand === true && line('ActualKW').byHand === false, lines);
    check('E an equal value is no difference (41200 and 41,200)', !line('kWhConsumed') && !line('BilledKW'), lines.map((entry) => entry.key));
    check('E a detail that the stored bill does not have is no difference', !line('Meter1_kWh') && !line('ActualRKVA') && !line('BillDate'), lines.map((entry) => entry.key));
    check('E a charge that the stored bill does not have is a difference', !!line('SolarCredit') && !!line('RenewableCharge'), lines.map((entry) => entry.key));
    check('E the short text names the hand value', /4900.00 \(corrected by hand\), new 4,847.82/.test(file.run("_dupDiffSummaryText(window._pdfDupMap[0].diffFields.filter((d) => d.key === 'TotalCurrentCharges'))")));
    file.run("__dom = {}; ['dupModalTitle', 'dupModalNav', 'dupModalInfo', 'dupCompareTable', 'dupModalFooter'].forEach(function (id) { __dom[id] = { innerHTML: '', textContent: '', style: {} }; }); _renderDupModal(0);");
    const table = file.run('__dom.dupCompareTable.innerHTML');
    check('E the window shows the stored value beside the read value', /corrected by hand/.test(table) && /Meter 1 kWh Used/.test(table) && /\(empty\)/.test(table), table.slice(0, 200));
    file.run("window._pdfDupMap[0].action = 'field-select';");
    await file.run('_applyDupUpdate(0, window._pdfMultiBills[0], window._pdfDupMap[0])');
    check('E Apply without a choice keeps the hand value and takes the others', file.bills()[0].totalCost === '4900.00' && Number(file.bills()[0].demandKW) === 90, file.bills()[0]);
    check('E the printed lines of a charge go with the charge', file.bills()[0]._chargeParts.BilledKWCharge.length === 2, file.bills()[0]._chargeParts);
    check('E a field that was no line in the window stays as it is', file.bills()[0].Meter1_kWh === undefined, file.bills()[0].Meter1_kWh);
    file.run('window._pdfDupMap[0].fieldSelections = { TotalCurrentCharges: true };');
    await file.run('_applyDupUpdate(0, window._pdfMultiBills[0], window._pdfDupMap[0])');
    check('E the user chooses the new value: it replaces and the hand mark goes', Number(file.bills()[0].totalCost) === 4847.82 && !file.bills()[0]._userCorrected.totalCost && !!file.bills()[0]._userCorrected.facKW, file.bills()[0]._userCorrected);
  }

  // F. one quantity in more than one unit
  {
    const use = (row) => makeSandbox().getBillUsageOrNull(row, 'Gas');
    const storedGas = { id: 'r1', start: '2026-08-01', end: '2026-08-31', accountNumber: '1000001', commodity: 'Gas', naturalGasCCF: '100', thermFactor: '1.03', therms: '103', totalCost: 462.1 };
    const over = (await savePath('overwriteDupBill', GAS, 'Gas', [storedGas])).row;
    check('F Overwrite: the use is the new use and no stored unit says the old one', use(over) === 1500 && !over.naturalGasCCF && !over.thermFactor, over);
    const file = openFile([storedGas], [GAS], 'Gas');
    file.run('closeDupModal = function () {}; _ensureBatchPdfStored = async function () {};');
    await file.run('_checkDuplicates(window._pdfMultiBills)');
    check('F the compare has one line for the use', file.run("window._pdfDupMap[0].diffFields.filter((d) => /Gas|kWh/.test(d.key) && !/Charge|System/.test(d.key)).map((d) => d.key + ' ' + d.existVal + ' ' + d.newVal).join()") === 'NaturalGasTherms 103 1500', file.run('window._pdfDupMap[0].diffFields'));
    file.run('window._dupModalIdx = 0;');
    await file.run('mergeDupBill()');
    check('F Merge fills blank fields and does not change the use', use(file.bills()[0]) === 103 && !file.bills()[0].naturalGasTherms && file.bills()[0].gasCharge !== undefined && Number(file.bills()[0].gasCharge) === 400, file.bills()[0]);
    const handTherms = Object.assign({}, storedGas, { _userCorrected: { naturalGasTherms: { original: '1500', at: '2026-12-01T10:00:00.000Z' } }, naturalGasTherms: '103' });
    const kept = (await savePath('_mbSaveOneBill', GAS, 'Gas', [handTherms])).row;
    check('F therms corrected by hand stay in every unit', use(kept) === 103 && kept.therms === '103', kept);
  }

  // G. the PDF link
  {
    const linked = Object.assign({}, STORED_JULY, { start: '2026-08-01', end: '2026-08-31', accountNumber: '1000001', pdfBillId: 'pbOld', hasPDF: true, pdfKey: 'en_pdf_shared_old', pdfPageStart: 7, pdfPageEnd: 8 });
    const read = Object.assign({}, READ_AUGUST, { _pdfSharedKey: 'new', _pageStart: 2, _pageEnd: 3 });
    const act = async (stored, bill, button) => {
      const file = openFile([stored], [bill]);
      file.run('closeDupModal = function () {}; _ensureBatchPdfStored = async function () {};');
      await file.run('_checkDuplicates(window._pdfMultiBills)');
      file.run('window._dupModalIdx = 0;');
      await file.run(button + '()');
      return { row: file.bills()[0], toasts: file.run('__toasts') };
    };
    const over = await act(linked, read, 'overwriteDupBill');
    check('G Overwrite: key, pages and id are of the new file', over.row.pdfKey === 'en_pdf_shared_new' && over.row.pdfPageStart === 2 && over.row.pdfPageEnd === 3 && over.row.pdfBillId !== 'pbOld', over.row);
    const without = await act(linked, READ_AUGUST, 'overwriteDupBill');
    check('G Overwrite without a stored file keeps the old link', without.row.pdfKey === 'en_pdf_shared_old' && without.row.pdfPageStart === 7 && without.row.pdfBillId === 'pbOld', without.row);
    const fill = await act(linked, read, 'attachOnlyDupBill');
    check('G Attach Only keeps an old PDF and says so', fill.row.pdfKey === 'en_pdf_shared_old' && fill.row.pdfBillId === 'pbOld' && /already had a PDF/.test(fill.toasts.join()), fill);
    const attach = await act(Object.assign({}, linked, { pdfBillId: null, hasPDF: false, pdfKey: null, pdfPageStart: null, pdfPageEnd: null }), read, 'attachOnlyDupBill');
    check('G Attach Only links the file and changes no value', attach.row.pdfKey === 'en_pdf_shared_new' && attach.row.hasPDF === true && !!attach.row.pdfBillId && attach.row.kwh === 9000 && attach.row.totalCost === 900, attach.row);
    const failed = await act(Object.assign({}, linked, { pdfBillId: null, hasPDF: false, pdfKey: null }), READ_AUGUST, 'attachOnlyDupBill');
    check('G Attach Only without a stored file says that nothing was attached', !failed.row.hasPDF && /Attach failed: The PDF file could not be stored/.test(failed.toasts.join()), failed);
  }

  // H. the stored bill, found again
  {
    const file = openFile([HAND], [READ_AUGUST]);
    file.run('closeDupModal = function () {}; _ensureBatchPdfStored = async function () {};');
    await file.run('_checkDuplicates(window._pdfMultiBills)');
    file.run('window._pdfDupMap = JSON.parse(JSON.stringify(window._pdfDupMap)); window._dupModalIdx = 0;'); // as after a reload
    await file.run('overwriteDupBill()');
    check('H after a reload the Overwrite reaches the stored bill', Number(file.bills()[0].demandKW) === 90, file.bills()[0].demandKW);
    file.run('__meter.bills = []; window._dupModalIdx = 0;');
    await file.run('overwriteDupBill()');
    check('H the stored bill was deleted: the message says it and nothing is stored', /not there any more/.test(file.run("__toasts.join(' | ')")) && file.bills().length === 0, file.run('__toasts'));
  }
  {
    const record = { id: 'sb9', AccountNumber: '1000001', Commodity: 'Electric', ...PERIOD, kWhConsumed: '40,000', TotalCurrentCharges: '4,900.00', _userCorrected_TotalCurrentCharges: { original: '4,847.82', ts: 1 }, ActualKW: '', projId: null };
    const act = async (button) => {
      const file = openFile([], [Object.assign({}, READ_AUGUST, { _pdfSharedKey: 'new', _pageStart: 2, _pageEnd: 3 })]);
      file.sb.__record = copy(record);
      file.run("__store.en_pdf_bills = [__record]; __cust = {}; projects = []; closeDupModal = function () {}; _ensureBatchPdfStored = async function () {}; findMeterMatch = function () { return null; };");
      await file.run('_checkDuplicates(window._pdfMultiBills)');
      file.run('window._dupModalIdx = 0;');
      await file.run(button + '()');
      return { stored: file.run('__store.en_pdf_bills[0]'), toasts: file.run('__toasts') };
    };
    const over = await act('overwriteDupBill');
    check('H Saved Bills, Overwrite: the hand value stays, the rest is new', over.stored.TotalCurrentCharges === '4,900.00' && !!over.stored._userCorrected_TotalCurrentCharges && over.stored.kWhConsumed === '41,200' && over.stored.ActualKW === '90' && /1 value corrected by hand kept/.test(over.toasts.join()), over);
    check('H Saved Bills, Overwrite: the PDF of the new file', over.stored.pdfKey === 'en_pdf_shared_new' && over.stored.pdfPageStart === 2 && over.stored.hasPDF === true, over.stored);
    const merged = await act('mergeDupBill');
    check('H Saved Bills, Merge: only blank values are filled', merged.stored.kWhConsumed === '40,000' && merged.stored.ActualKW === '90' && merged.stored.TotalCurrentCharges === '4,900.00', merged.stored);
  }

  // I. one list
  {
    const sb = makeSandbox();
    const listed = vm.runInContext('BILL_READ_FIELDS.map((entry) => entry.field)', sb);
    const everyRead = Object.fromEntries(vm.runInContext('BILL_READ_FIELDS.map((entry) => entry.read)', sb).map((name) => [name, '7']));
    const row = sb.billRowFromExtracted(Object.assign(everyRead, { Commodity: 'Gas', BillingPeriodStart: '08/01/2026', BillingPeriodEnd: '08/31/2026' }), null, {});
    const missing = Object.keys(row).filter((field) => !listed.includes(field) && !sb._billRowKeyIsNoValue(field) && field !== 'therms');
    check('I every value of the row builder is in the list of read fields', missing.length === 0, missing);
    const notBuilt = listed.filter((field) => !sb.billHasValue(row[field]) && field !== 'kwh');
    check('I every field of the list comes from its read name', notBuilt.length === 0, notBuilt);
    check('I no field is listed two times', new Set(listed).size === listed.length);
  }

  console.log(failures ? '\n' + failures + ' FAILED' : '\nALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.log('FAIL ' + (error && error.stack));
  process.exit(1);
});
