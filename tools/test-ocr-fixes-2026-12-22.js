/**
 * test-ocr-fixes-2026-12-22.js
 *
 * Bill reader fixes of backlog 2ec9cb32 (RC1 to RC9). Each fixture is the TEXT of a page that failed on
 * the real site, with every name, address, account number, meter number and value replaced by a synthetic one that
 * keeps the same layout and the same error. SYNTHETIC data only.
 *
 * Usage: node tools/test-ocr-fixes-2026-12-22.js [section ...]   (sections: rc1 rc2 rc3 rc4 rc5 rc6 rc7 rc8 rc9)
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const root = path.join(__dirname, '..');
const wanted = process.argv.slice(2);
const on = (s) => !wanted.length || wanted.includes(s);

function makeSandbox() {
  const sandbox = { window: {}, TextEncoder, console: { log() {}, warn() {}, error() {} } };
  vm.createContext(sandbox);
  for (const lib of ['date-helpers.js', 'formatting.js', 'unit-conversion.js'])
    vm.runInContext(fs.readFileSync(path.join(root, 'lib', lib), 'utf8'), sandbox, { filename: lib });
  vm.runInContext(fs.readFileSync(path.join(root, 'app', 'energy-savings.js'), 'utf8'), sandbox, { filename: 'energy-savings.js' });
  try {
    vm.runInContext(fs.readFileSync(path.join(root, 'app', 'utility-data.js'), 'utf8'), sandbox, { filename: 'utility-data.js' });
  } catch (e) {
    /* declarations are already defined */
  }
  return sandbox;
}
const sb = makeSandbox();
const rules = vm.runInContext('UTILITY_RULES', sb);
const rule = (prefix) => rules.find((r) => r.name.indexOf(prefix) === 0);

const pending = []; // async checks
let fails = 0;
const check = (name, ok, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + detail));
  if (!ok) fails++;
};
const J = (x) => JSON.stringify(x);
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(String(v).replace(/,/g, '')));
const by = (bills, commodity) => bills.find((b) => b.Commodity === commodity);

// ───────────── RC1: the City water and sewer rule, old "Account Summary" layout ─────────────
if (on('rc1')) {
  const city = rules.find((r) => String(r.extract).includes('_extractOld')); // the City water and sewer reader, found by its own function
  const page = (lines) =>
    ['%%PAGE_1%%', 'ACCOUNT SUMMARY', 'Sampletown, ZZ 00000', 'Service Address 100 N SYNTH ROAD Account # 900123 Bill Date: 7/01/24', '5/15/24 6/15/24']
      .concat(lines)
      .join('\n');
  // (a) the meter reads rolled over (7 digits: 9912345 -> 0238655); the page prints Used 326310 = 10^7 - 9912345 + 238655
  const roll = city.extractAll(
    page([
      'GAS 20854 20826 31 47.07',
      'FUEL ADJUSTMENT .93-',
      'STORM WATER 4.00',
      'SEWER 0238655 9912345 326310 3198.77',
      'WATER PROTECTION FEE 0238655 9912345 326310 10.44',
      'WATER 0238655 9912345 326310 2912.14',
      'Past due balance: $.00',
      'Amount due on or before 7/10/24: $6171.49',
      'Amount due after 7/10/24: $6171.49',
    ]),
  );
  const rw = by(roll, 'Water');
  const rs = by(roll, 'Sewer');
  check('RC1a rollover water usage is the printed Used 326310', rw && num(rw.WaterUsage) === 326310, J(rw && rw.WaterUsage));
  check('RC1a rollover sewer usage is the printed Used 326310', rs && num(rs.SewerUsage) === 326310, J(rs && rs.SewerUsage));
  check('RC1a rollover keeps the reads as printed (start 9912345)', rw && num(rw.StartRead) === 9912345, J(rw && rw.StartRead));
  // (b) the Water row lost its Used and Amount cells (handwriting over them); the last token is the PREVIOUS READ
  const hand = city.extractAll(
    page([
      'GAS 66816 66426 397 351.16',
      'FUEL ADJUSTMENT 11.91-',
      'STORM WATER 4.00',
      'SEWER 7245600 7003400 242200 2611.25',
      'SEWER 7245600 7223200 22400 .00',
      'WATER PROTECTION FEE 7245600 7003400 242200 8.50',
      'WATER PROTECTION FEE 7245600 7223200 22400 .00',
      'WATER 7245600 7003400',
      'Past due balance: $.00',
      'Amount due on or before 7/10/24: $5264.30',
      'Amount due after 7/10/24: $5264.30',
    ]),
  );
  const hw = by(hand, 'Water');
  check('RC1b the previous read is never the water charge', !hw || num(hw.WaterCharge) === null || num(hw.WaterCharge) < 10000, J(hw && hw.WaterCharge));
  check('RC1b the water bill is not dropped (shown, held for review)', !!hw && !!hw._manualReview, J(hw));
  check('RC1b the water bill total is not 70,0xx', !hw || !(num(hw.TotalCurrentCharges) > 10000), J(hw && hw.TotalCurrentCharges));
  check('RC1b the review label names the page total minus the other lines ($2301.30)', !!hw && /2301\.30/.test(hw._manualReviewLabel || ''), J(hw && hw._manualReviewLabel));
  // (c) the sewer prints its own usage: it is not a copy of the water usage
  const hs = by(hand, 'Sewer');
  check('RC1c sewer usage is the printed usage of the first sewer line (242200), not a copy', hs && num(hs.SewerUsage) === 242200, J(hs && hs.SewerUsage));
}

// ───────────── RC1: the repair pass reads the page again for a charge that is far from usage x rate ─────────────
if (on('rc1')) {
  const { makeContext } = require('./bill-flags-sandbox.js');
  const fx = makeContext();
  const bills = [];
  for (let i = 0; i < 10; i++) {
    const m = String(i + 1).padStart(2, '0');
    bills.push({ id: 'w' + i, start: '2024-' + m + '-15', end: i === 9 ? '2025-01-15' : '2024-' + String(i + 2).padStart(2, '0') + '-15', waterUsage: String(200000 + i * 1000), waterCharge: String(((200000 + i * 1000) * 0.0065).toFixed(2)), totalCost: String(((200000 + i * 1000) * 0.0065).toFixed(2)), pdfKey: 'en_pdf_shared_x', hasPDF: true });
  }
  // the bill of the proven failure: the previous read became the charge ($70,034.00) and the total
  bills[4].waterCharge = '70034.00';
  bills[4].totalCost = '70042.50';
  const meter = { id: 'mw', commodity: 'Water', bills };
  const sum = fx.computeMeterFlagSummary(meter, null);
  const ruleList = (sum.perBill.w4 || []).map((f) => f.rule);
  check('RC1 repair: the $70,034.00 water bill has the charge_vs_usage flag', ruleList.includes('charge_vs_usage'), J(ruleList));
  const failed = fx.repairFailedChecks(bills[4], meter, null);
  check('RC1 repair: charge_vs_usage is a failed check that judges waterCharge and totalCost', failed.some((c) => c.check === 'charge_vs_usage' && c.fields.includes('waterCharge') && c.fields.includes('totalCost')), J(failed));
  // "passes every check" can no longer be the answer: a fresh printed charge may replace the stored one
  const freshRow = Object.assign({}, bills[4], { waterCharge: 1300, totalCost: 1300 });
  const meterAfter = Object.assign({}, meter, { bills: bills.map((b) => (b.id === 'w4' ? freshRow : b)) });
  const failedAfter = fx.repairFailedChecks(freshRow, meterAfter, null);
  const may = fx.repairMayWrite(bills[4], 'waterCharge', 1300, '', failed, failedAfter);
  check('RC1 repair: a fresh charge that passes the checks may replace $70,034.00 (not "passes every check")', may.ok === true, J(may));
  // water and sewer gallons that disagree are a reason to read the page again
  const sewer = { id: 'ms', commodity: 'Sewer', bills: bills.map((b, i) => Object.assign({}, b, { id: 's' + i, sewerUsage: i === 6 ? '2000000' : b.waterUsage, sewerCharge: b.waterCharge, waterUsage: undefined, waterCharge: undefined })) };
  const bldg = { meters: [meter, sewer] };
  const eligible = fx.repairEligibleBills(sewer, bldg, 999);
  check('RC1 repair: a bill with water_sewer_parity is eligible for the page read', eligible.some((e) => e.row.id === 's6' && e.why === 'water_sewer_parity'), J(eligible.map((e) => [e.row.id, e.why])));
}

// ───────────── the Gas Utility rule (Kansas Gas Service layout) needs the page module too ─────────────
function loadWithAnalysis() {
  const box = {
    window: {},
    convertUnit: (v) => v * 10,
    document: { getElementById: () => null, addEventListener: () => {} },
    console: { log() {}, warn() {}, error() {} },
    navigator: { userAgent: 'node' },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    setInterval: () => 0,
    clearInterval() {},
    setTimeout: () => 0,
    clearTimeout() {},
    requestAnimationFrame: () => 0,
    addEventListener() {},
    fetch: () => Promise.reject(new Error('no fetch in test sandbox')),
  };
  vm.createContext(box);
  for (const rel of ['lib/formatting.js', 'computations/rates.js', 'computations/savings.js', 'app/energy-savings.js', 'app/bill-analysis.js'])
    vm.runInContext(fs.readFileSync(path.join(root, rel), 'utf8'), box, { filename: rel });
  vm.runInContext('function forEachCustomerBuilding(projectsList, fn) {}', box);
  return box;
}
let kgsEnv = null;
let kgsRule = null;
if (on('rc3') || on('rc4')) {
  kgsEnv = loadWithAnalysis();
  kgsRule = vm.runInContext('UTILITY_RULES', kgsEnv).find((r) => /^Gas Utility/.test(r.name));
}

// ───────────── RC3: Kansas Gas Service, a printed 0.000 Mcf is usage 0, not blank ─────────────
if (on('rc3')) {
  const text = (mcf) =>
    [
      'DEMO CUSTOMER                          Account Number            100200300 900123 45',
      '1 TEST ROAD                            Active Deposit   NONE | Statement Date   07-20-25',
      'Service Charge                     30.00',
      'Delivery Charge                     12.50',
      'Total Current Charges                 $42.50',
      'Meter Number        From        To       of Days Previous Present   Constant   Billed     Mcf    Gas/Mcf',
      'A1B2C3D4E5    06-16-25   07-15-25    29    100    100   1.0000   ' + mcf + '   0.2500   4.0000',
    ].join('\n');
  const zero = kgsRule.extractAll.call(kgsRule, text('0.000'))[0];
  check('RC3 printed 0.000 Mcf: therms is "0", not blank', zero && zero.NaturalGasTherms === '0', J(zero && [zero.McfBilled, zero.NaturalGasTherms]));
  const used = vm.runInContext('gasBillSaveTherms', kgsEnv)(zero || {});
  check('RC3 the saved therms is a real 0', used === 0 || used === '0', J(used));
  const some = kgsRule.extractAll.call(kgsRule, text('12.000'))[0];
  check('RC3 12.000 Mcf stays 120 therms', some && some.NaturalGasTherms === '120', J(some && some.NaturalGasTherms));
}

// ───────────── RC4: the statement summary page (page 1 of 5, no meter row) is not a bill ─────────────
if (on('rc4')) {
  const summary = [
    'Page 1 of 5',
    'Amount Due                                  $6,123.45',
    'DEMO CUSTOMER                               Account Number            100200300 900123 45',
    'DIRECTOR OF FACILITIES                      Active Deposit   NONE | Statement Date   03-10-25',
    '1 TEST ROAD                                 Previous Balance      $7,234.56',
    'DEMO CITY, KS 00000                         Payments Received     7,234.56CR',
    '                                            Balance Forward       $0.00',
    '                                            Transport Small Service     2100 MCF   6,123.45',
    '                                            Total Current Charges       $6,123.45',
    '                                            Total Amount Due            $6,123.45',
  ].join('\n');
  const found = kgsRule.extractAll.call(kgsRule, summary);
  const sum = found.find((b) => b.AccountNumber) || found[0];
  check('RC4 the summary page is shown in the result list', !!sum && !sum._skipRecord, J(found));
  check('RC4 it is held as "Summary page, not a bill"', !!sum && sum._manualReview === true && sum._manualReviewLabel === 'Summary page, not a bill', J(sum && [sum._manualReview, sum._manualReviewLabel]));
  check('RC4 it is held in every save path', !!sum && sum._gateTripped === true && sum._gateReasons.join() === 'Summary page, not a bill', J(sum && sum._gateReasons));
  let refused = '';
  try {
    vm.runInContext(fs.readFileSync(path.join(root, 'lib', 'bill-row.js'), 'utf8') + '\nthis.billRowFromExtracted = billRowFromExtracted;', kgsEnv);
    kgsEnv.billRowFromExtracted(sum, null, {});
  } catch (e) {
    refused = e.message;
  }
  check('RC4 the one row builder refuses a summary page, also after "Save Anyway"', refused === 'This is a summary page, not a bill. It is not saved.', refused);
  const detail = [
    'Page 2 of 5',
    'DEMO CUSTOMER                               Account Number            100200300 900123 45',
    'DIRECTOR OF FACILITIES                      Active Deposit   NONE | Statement Date   03-10-25',
    'Service Charge                     30.00',
    'Total Current Charges                 $42.50',
    'Meter Number        From        To       of Days Previous Present   Constant   Billed     Mcf    Gas/Mcf',
    'A1B2C3D4E5    02-10-25   03-10-25    28    100    200   1.0000   10.000   0.2500   4.0000',
  ].join('\n');
  const det = kgsRule.extractAll.call(kgsRule, detail).find((b) => b.AccountNumber);
  check('RC4 a real bill page with a meter row is not held', !!det && !det._notABill && det.BillingPeriodStart === '02-10-25', J(det && [det._notABill, det.BillingPeriodStart]));
}

// ───────────── RC2: gas marketer invoice (scanned invoice, highlighted dollar cells, rows across a page break) ─────────────
if (on('rc2')) {
  const wre = rules.find((r) => String(r.extractAll).includes('_wreNetRows')); // the gas marketer reader, found by its own function
  const head = [
    '%%PAGE_1%%',
    'WoodRiver Energy',
    'Natural Gas Invoice',
    'Customer #: 900000',
    'Fake School District 999                                                          Invoice #: 900001',
    'Attn: Fake Contact                                                                Production Month: September 2099',
    '100 Fake Pkwy                                                          Acct Rep: Fake Rep',
    'Faketown, KS 00000                                                                Bill Date: 10/09/2099',
    'Pmt Due Date: 10/24/2099',
    'Item Mmbtu Fuel Rate $',
  ].join('\n') + '\n';
  const site = (n, idx, sub) =>
    'Service Address: Test ' + n + ' - 100 Test St   Acct/Meter: A000' + n + '/M00000' + n + 'A\nFaketown, KS 00000   Pipeline: SoStar MKT\nUtility: Atmos\n' + idx + '\n' + sub + '\n';
  const tailOf = (t) => 'Mmbtu Fuel $\nTotal Natural Gas: 120.00 1.82 $' + t + '\nTotal Fees: $0.00\nTotal Tax: $0.00\nTotal Current Charges: $' + t + '\n';
  const idx2 = 'Index (FOM)   20.00   0.32   $3.2200   $65.45';
  const sub2 = 'Sub-Total:   20.00   0.32   $65.45';
  const byAcct = (list, a) => list.find((b) => b.AccountNumber === a);

  // (a) the lost decimal: Index prints 141.37 + 1.96 fuel x $3.2200 = $461.52; the text has "14137". The charge cell proves the point.
  const lost = wre.extractAll(head + site(1, 'Index (FOM)   14137   1.96   $3.2200   $461.52', 'Sub-Total:') + site(2, idx2, sub2) + tailOf('526.97'));
  const s1 = byAcct(lost, 'A0001');
  check('RC2a the lost decimal is corrected when volume x rate = the printed charge (141.37)', s1 && s1._wreIndexMMbtu === '141.37', J(s1 && s1._wreIndexMMbtu));
  // (b) a total the page does not print, worked out from the lines: filled only with the mark (held for review) and the reason
  check('RC2b a total worked out from the lines carries the mark', s1 && s1._manualReview === true && /worked out from the lines/.test(s1._manualReviewLabel || ''), J(s1 && s1._manualReviewLabel));
  check('RC2b every save path holds it until the user confirms (_gateTripped with the reason)', s1 && s1._gateTripped === true && s1._gateReasons.some((r) => /worked out from the lines/.test(r)), J(s1 && s1._gateReasons));
  check('RC2b the total is a number (461.52), not text', s1 && s1.TotalCurrentCharges === 461.52, J(s1 && s1.TotalCurrentCharges));
  // (c) exactly one blank total: the invoice total minus the other sites, with the mark
  const one = wre.extractAll(head + site(1, 'Index (FOM)   100.00   1.50   $3.2200   $326.83', 'Sub-Total:   100.00   1.50   $326.83') + site(2, 'Index (FOM)', 'Sub-Total:') + site(3, idx2, sub2) + tailOf('492.28'));
  const blank = byAcct(one, 'A0002');
  check('RC2c one blank site total = invoice total minus the others (100.00)', blank && blank.TotalCurrentCharges === 100, J(blank && blank.TotalCurrentCharges));
  check('RC2c it carries the mark and the reason', blank && blank._manualReview === true && /invoice total \$492\.28 minus the other sites \$392\.28/.test(blank._manualReviewLabel || ''), J(blank && blank._manualReviewLabel));
  check('RC2c it is held in every save path', blank && blank._gateTripped === true && blank._gateReasons.some((r) => /minus the other sites/.test(r)), J(blank && blank._gateReasons));
  // two blank totals cannot be solved from the page: nothing is filled by this rule
  const two = wre.extractAll(head + site(1, 'Index (FOM)', 'Sub-Total:') + site(2, 'Index (FOM)', 'Sub-Total:') + site(3, idx2, sub2) + tailOf('492.28'));
  check('RC2c two blank totals are not guessed from the invoice total', two.filter((b) => b.TotalCurrentCharges == null || /invoice total/.test(b._manualReviewLabel || '') === false).length >= 2, J(two.map((b) => b.TotalCurrentCharges)));
  // (d) the rows of a site that continue on the next page belong to the same site (Sub-Total after the page break)
  const cross = wre.extractAll(
    head +
      site(1, 'Trigger - Fixed   10.00   0.10   $5.1700   $52.17\nIndex (FOM)   20.00   0.20   $5.1100   $103.22\nSpecial Weather Event   -5.00   -0.05   $-10.0000   $50.50', 'Sub-Total:   25.00   0.25   $205.89') +
      'Service Address: Test 2 - 200 Test Ave   Acct/Meter: A0002/M000002A\nFaketown, KS 00000   Pipeline: SoStar MKT\nPage: 1\nPO Box 000000, Faketown ZZ 00000-0000\n%%PAGE_2%%\nWoodRiver Energy\nNatural Gas Invoice\nCustomer #: 900000\nInvoice #: 900001\nProduction Month: September 2099\nBill Date: 10/09/2099\nUtility: Atmos\n' +
      'Trigger - Fixed   100.00   1.00   $5.1700   $522.17\nIndex (FOM)   300.00   3.00   $5.1100   $1,548.33\nSpecial Weather Event   -40.00   -0.40   $-10.0000   $404.00\nSub-Total:   360.00   3.60   $2,474.50\n' +
      tailOf('2680.39'),
  );
  const x = byAcct(cross, 'A0002');
  check('RC2d the Sub-Total after the page break belongs to the site (360.00 Mmbtu, $2,474.50)', x && x.NaturalGasMMbtu === '360' && x.TotalCurrentCharges === 2474.5, J(x && [x.NaturalGasMMbtu, x.TotalCurrentCharges]));
  // (e) the one row builder stores a total as a number, also when the reader gave text with a thousands comma
  const rowText = fs.readFileSync(path.join(root, 'lib', 'bill-row.js'), 'utf8');
  const rowEnv = { console, extractedDateToISO: (d) => d || '', readCorrectionMarkers: () => ({}), gasBillSaveTherms: () => '', kgsGasSavedEntries: () => ({}), billChargePartsOf: () => null, _extractedToBillRowCosts: (b) => ({ kwh: '', totalCost: '' }) };
  vm.createContext(rowEnv);
  vm.runInContext(fs.readFileSync(path.join(root, 'lib', 'formatting.js'), 'utf8'), rowEnv);
  vm.runInContext(rowText + '\nthis.billRowFromExtracted = billRowFromExtracted;', rowEnv);
  const row = rowEnv.billRowFromExtracted({ GasCharge: '1,604.40', BillOffset: '-2,357.51', FuelAdjustment: '12.50', WaterUsage: '1,234' }, null, {});
  check('RC2e a dollar amount read as "1,604.40" is stored as the number 1604.4', row.gasCharge === 1604.4, J(row.gasCharge));
  check('RC2e a negative "-2,357.51" is stored as -2357.51', row.billOffset === -2357.51, J(row.billOffset));
  check('RC2e a value without a comma is stored as read ("12.50")', row.fuelAdjustment === '12.50', J(row.fuelAdjustment));
}

// ───────────── RC7: the PDF link of a saved bill is one key in one form ─────────────
if (on('rc7')) {
  const rowEnv = { console, extractedDateToISO: (d) => d || '', readCorrectionMarkers: () => ({}), gasBillSaveTherms: () => '', kgsGasSavedEntries: () => ({}), billChargePartsOf: () => null, _extractedToBillRowCosts: () => ({ kwh: '', totalCost: '' }) };
  vm.createContext(rowEnv);
  vm.runInContext(fs.readFileSync(path.join(root, 'lib', 'formatting.js'), 'utf8'), rowEnv);
  vm.runInContext(fs.readFileSync(path.join(root, 'lib', 'bill-row.js'), 'utf8') + '\nthis.billRowFromExtracted = billRowFromExtracted;', rowEnv);
  const link = (pdf) => rowEnv.billRowFromExtracted({}, null, { pdf });
  check('RC7 a shared id without the prefix is stored as en_pdf_shared_<id>', link({ pdfBillId: 'pb1', hasPDF: true, pdfKey: 'ab12cd34ef56ab78' }).pdfKey === 'en_pdf_shared_ab12cd34ef56ab78', J(link({ hasPDF: true, pdfKey: 'ab12cd34ef56ab78' }).pdfKey));
  check('RC7 a full key stays as it is', link({ hasPDF: true, pdfKey: 'en_pdf_shared_ab12cd34ef56ab78' }).pdfKey === 'en_pdf_shared_ab12cd34ef56ab78');
  check('RC7 a single-file key en_pdf_file_<id> stays as it is', link({ hasPDF: true, pdfKey: 'en_pdf_file_pb5' }).pdfKey === 'en_pdf_file_pb5');
  check('RC7 no key stays null', link({ hasPDF: false, pdfKey: null }).pdfKey === null);
}

// ───────────── RC5: electric bill with two meters (reads per meter, never mixed) ─────────────
function loadFullPageEngine() {
  const ORDER = [
    'lib/date-helpers.js', 'lib/formatting.js', 'lib/unit-conversion.js', 'lib/csv-parser.js', 'computations/physics.js', 'computations/rates.js',
    'computations/regression.js', 'computations/normalization.js', 'computations/eui.js', 'computations/hvac-enduse.js', 'computations/pollution.js', 'computations/csc.js',
    'computations/savings.js', 'computations/bill-flags.js', 'computations/anomaly-detection.js', 'lib/perf-table.js', 'lib/shared-charts.js', 'computations/report-data.js',
    'computations/data-quality.js', 'extraction/pdf-engine.js', 'app/sync-classification.js', 'app/db.js', 'app/core.js', 'app/energy-savings.js', 'app/bill-analysis.js',
    'extraction/bill-validation.js', 'app/utility-data.js',
  ];
  const box = {
    console: { log() {}, warn() {}, error() {} },
    window: { addEventListener() {}, removeEventListener() {}, location: { href: '', search: '' } },
    document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, createElement: () => ({ style: {}, getContext: () => null }) },
    navigator: { userAgent: 'n' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    Tesseract: {}, pdfjsLib: {}, Chart: function () {}, TextEncoder, TextDecoder, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    performance: { now: () => Date.now() }, Image: function () {},
  };
  box.globalThis = box;
  box.self = box;
  const ctx = vm.createContext(box);
  for (const rel of ORDER) {
    try {
      vm.runInContext(fs.readFileSync(path.join(root, rel), 'utf8'), ctx, { filename: rel });
    } catch (e) {
      /* a page-only file may not load headless */
    }
  }
  return ctx;
}
if (on('rc5')) {
  const ctx = loadFullPageEngine();
  const utilE = vm.runInContext('UTILITY_RULES', ctx).find((r) => r.detect && r.detect('Billing Details - service from 11/05/2030 to 12/09/2030\nMeter Start End Days'));
  const HEAD =
    'Meter                   Start        End      Days         End               Start             Read             Meter\n' +
    'Read Date Read Date                Read (+)        Read (=) Difference (x)      Multiplier (=)      kWh Used          KW Used        RKVA Used\n';
  const doc = (rows) =>
    '%%PAGE_1%%\nCustomer Name : TEST DISTRICT\nAccount Number : 1000001\n100 FIRST ST TESTVILLE KS\nLGS Secondary Voltage - 2LGSE        Billing Details - service from 11/05/2030 to 12/09/2030\nCustomer Chg ..................... $10.00\n' +
    HEAD + rows.join('\n') + '\nCurrent Charges $500.00\n';
  const M1 = '11/05  12/09  34  73,207.8579  71,163.3473  2,044.5106  1.0000  2,044.5106  34.6370  1.0000';
  const M2 = '11/05  12/09  34  46,481.8288  46,388.4697  93.3591  1.0000  93.3591  4.0037  1.0000';
  const bills = utilE.extractAll(doc([M1, M2]));
  const b = bills[0];
  check('RC5 the top-level reads of a two-meter bill are blank (never mixed from two meters)', b && !b.StartRead && !b.EndRead && !b.ReadDifference, J(b && [b.StartRead, b.EndRead, b.ReadDifference]));
  check('RC5 the reads are kept per meter (Meter1_ and Meter2_)', b && num(b.Meter1_StartRead) === 71163.3473 && num(b.Meter1_EndRead) === 73207.8579 && num(b.Meter2_StartRead) === 46388.4697 && num(b.Meter2_EndRead) === 46481.8288, J(b && [b.Meter1_StartRead, b.Meter1_EndRead, b.Meter2_StartRead, b.Meter2_EndRead]));

  // the flag engine: a per-meter identity that fails is a counted flag
  const { makeContext } = require('./bill-flags-sandbox.js');
  const fx = makeContext();
  const meterOf = (bill) => ({ id: 'm1', commodity: 'Electric', bills: [Object.assign({ id: 'b1', start: '2026-03-10', end: '2026-04-08', kwh: '2137.8697' }, bill)] });
  const good = {
    Meter1_StartRead: '71163.3473', Meter1_EndRead: '73207.8579', Meter1_ReadDiff: '2044.5106', Meter1_Multiplier: '1.0000', Meter1_kWh: '2044.5106',
    Meter2_StartRead: '46388.4697', Meter2_EndRead: '46481.8288', Meter2_ReadDiff: '93.3591', Meter2_Multiplier: '1.0000', Meter2_kWh: '93.3591',
  };
  const run = (bill) => fx.computeMeterFlagSummary(meterOf(bill), null);
  const rulesFor = (sum) => (sum.perBill.b1 || []).map((f) => f.rule);
  check('RC5 a two-meter bill whose identities hold has no meter_read_identity flag', !rulesFor(run(good)).includes('meter_read_identity'), J(rulesFor(run(good))));
  const badDiff = run(Object.assign({}, good, { Meter2_ReadDiff: '83.3591' }));
  check('RC5 Meter 2 end - start differs from its difference: counted flag', rulesFor(badDiff).includes('meter_read_identity') && badDiff.flaggedBills === 1, J([rulesFor(badDiff), badDiff.flaggedBills]));
  const badKwh = run(Object.assign({}, good, { Meter1_kWh: '2000.0000' }));
  check('RC5 Meter 1 difference x multiplier differs from its kWh: counted flag', rulesFor(badKwh).includes('meter_read_identity') && badKwh.flaggedBills === 1, J(rulesFor(badKwh)));
  const mixed = run(Object.assign({}, good, { startRead: '71163.3473', endRead: '46481.8288' }));
  check('RC5 top-level start read of meter 1 with end read of meter 2: counted flag', rulesFor(mixed).includes('meter_read_identity') && mixed.flaggedBills === 1, J(rulesFor(mixed)));
  const one = run(Object.assign({}, good, { startRead: '71163.3473', endRead: '73207.8579' }));
  check('RC5 top-level reads that come from one meter pass', !rulesFor(one).includes('meter_read_identity'), J(rulesFor(one)));
  // the repair pass reads the page again for such a bill (a reason to read the page again)
  const badMeter = meterOf(Object.assign({}, good, { Meter2_ReadDiff: '83.3591' }));
  const repairChecks = fx.repairFailedChecks(badMeter.bills[0], badMeter, null);
  check('RC5 the repair pass has meter_read_identity as a reason to read the page again', repairChecks.some((c) => c.check === 'meter_read_identity'), J(repairChecks));
}

// ───────────── RC6: electric scan pack with a missing page: total worked out from lines is marked, the pages are named ─────────────
if (on('rc6')) {
  const ctx = loadFullPageEngine();
  const utilE = vm.runInContext('UTILITY_RULES', ctx).find((r) => r.detect && r.detect('Billing Details - service from 11/05/2030 to 12/09/2030\nMeter Start End Days'));
  const page2of4 = [
    '%%PAGE_1%%',
    'Customer Name : TEST DISTRICT',
    'Account Number : 1000001',
    'Page 2 of 4',
    'Billing Date: 12/10/2030',
    '100 FIRST ST TESTVILLE KS',
    'Large General All Electric Secondary Voltage - 2LGAE        Billing Details - service from 11/05/2030 to 12/09/2030',
    'Customer Chg ..................... $100.00',
    'Facilities Chg 400.0000 kW at $2.500 per kW .  $1,000.00',
    'Energy Chg Off Pk Win 1,000.0000 kWh at',
    '$0.05000 per kWh ..................... $50.00',
    'Bill offset ........................ -$20.00',
  ].join('\n');
  const found = utilE.extractAll(page2of4);
  const eb = found[0];
  check('RC6 a page with no printed Subtotal or Current Charges stores no total', eb && (eb.TotalCurrentCharges === null || eb.TotalCurrentCharges === undefined), J(eb && eb.TotalCurrentCharges));
  check('RC6 the sum of the lines is named as worked out, not verified', eb && eb._manualReview === true && /worked out from the lines, not verified/.test(eb._manualReviewLabel || ''), J(eb && eb._manualReviewLabel));
  check('RC6 the label names the missing pages ("Pages 1, 3, 4 of 4 are missing")', eb && /Pages 1, 3, 4 of 4 are missing/.test(eb._manualReviewLabel || ''), J(eb && eb._manualReviewLabel));
}

// ───────────── Item 8: the extraction log keeps result, reason and the number of bills found ─────────────
if (on('rc8')) {
  const env = loadWithAnalysis();
  vm.runInContext(
    'var __store = {}; function sget(k, d) { return k in __store ? JSON.parse(JSON.stringify(__store[k])) : d; } async function sset(k, v) { __store[k] = JSON.parse(JSON.stringify(v)); }',
    env,
  );
  const decide = vm.runInContext('_pdfExtractionResultOf', env);
  const noteFile = vm.runInContext('_pdfNoteFileExtraction', env);
  const noteBills = vm.runInContext('_pdfNoteExtractedBills', env);
  const readLog = vm.runInContext('_pdfExtractLog', env);
  const good = { AccountNumber: '100200', BillingPeriodStart: '01/01/30', BillingPeriodEnd: '01/31/30', Commodity: 'Gas' };
  check('Item8 a clean bill is "read"', decide(good).result === 'read', J(decide(good)));
  check('Item8 a held bill is "held" with its own reason', decide({ ...good, _manualReview: true, _manualReviewLabel: 'Total worked out from the lines' }).result === 'held' && decide({ ...good, _manualReview: true, _manualReviewLabel: 'Total worked out from the lines' }).reason === 'Total worked out from the lines');
  check('Item8 a verify hold gives its reasons', decide({ ...good, _gateTripped: true, _gateReasons: ['a', 'b'] }).reason === 'a; b', J(decide({ ...good, _gateTripped: true, _gateReasons: ['a', 'b'] })));
  check('Item8 a summary page is "not a bill"', decide({ AccountNumber: '1', _notABill: true, _manualReview: true, _manualReviewLabel: 'Summary page, not a bill' }).result === 'not a bill');
  check('Item8 no account and no period is "failed" with a reason in plain words', decide({ Commodity: 'Gas' }).result === 'failed' && /no account number and no billing period/.test(decide({ Commodity: 'Gas' }).reason), J(decide({ Commodity: 'Gas' })));
  const file = { name: 'synthetic.pdf', size: 10 };
  pending.push((async () => {
    await noteFile('en_pdf_shared_0123456789abcdef', file);
    await noteBills('en_pdf_shared_0123456789abcdef', [good, { ...good, AccountNumber: '100201', _manualReview: true, _manualReviewLabel: 'Held for a look' }, { Commodity: 'Gas' }, { AccountNumber: '9', _notABill: true, _manualReview: true, _manualReviewLabel: 'Summary page, not a bill' }]);
    const rec = readLog()['en_pdf_shared_0123456789abcdef'];
    check('Item8 the log keeps the number of bills the reader found (4)', rec && rec.found === 4, J(rec && rec.found));
    check('Item8 the log keeps every bill, also the one that could not be read', rec && rec.bills.length === 4, J(rec && rec.bills.length));
    check('Item8 each bill has result and reason', rec && rec.bills.map((b) => b.result).join(',') === 'read,held,failed,not a bill' && rec.bills[1].reason === 'Held for a look', J(rec && rec.bills.map((b) => [b.result, b.reason])));
    await noteFile('en_pdf_shared_aaaaaaaaaaaaaaaa', file);
    await noteBills('en_pdf_shared_aaaaaaaaaaaaaaaa', []);
    const none = readLog()['en_pdf_shared_aaaaaaaaaaaaaaaa'];
    check('Item8 a file with no bill found is logged with found 0', none && none.found === 0 && none.bills.length === 0, J(none));
  })());
}

Promise.all(pending).then(() => {
  console.log(fails ? '\n' + fails + ' FAILED' : '\nAll passed');
  process.exit(fails ? 1 : 0);
});
