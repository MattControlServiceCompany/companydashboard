/**
 * test-ocr-meter-read-date-2026-12-14.js
 *
 * Meter read dates of one multi-meter electric bill (app/energy-savings.js _settleMeterReadDates) and the kWh
 * info fact (app/bill-analysis.js). SYNTHETIC text only.
 *  1. One row reads the end date "1208" while the other prints 12/09; both print 34 days and 11/05 + 34 = 12/09:
 *     both rows get 12/09, 34 days stays, the original is kept in the change history, the bill-level end follows.
 *  2. Rows differ by one day and start + Days agrees with neither: both values stay, the bill is flagged.
 *  3. The bill prints a kWh total that differs from the meter-row sum: an info fact, no hold, no "repaired" flag.
 *
 * Usage: node tools/test-ocr-meter-read-date-2026-12-14.js   (expect "ALL PASSED", exit 0)
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ORDER = [
  'lib/date-helpers.js',
  'lib/formatting.js',
  'lib/unit-conversion.js',
  'lib/csv-parser.js',
  'computations/physics.js', 'computations/rates.js',
  'computations/regression.js',
  'computations/normalization.js',
  'computations/eui.js',
  'computations/hvac-enduse.js',
  'computations/pollution.js',
  'computations/csc.js',
  'computations/savings.js',
  'computations/bill-flags.js',
  'computations/anomaly-detection.js',
  'lib/perf-table.js',
  'lib/shared-charts.js',
  'computations/report-data.js',
  'computations/data-quality.js',
  'extraction/pdf-engine.js',
  'app/sync-classification.js',
  'app/db.js',
  'app/core.js',
  'app/energy-savings.js',
  'app/bill-analysis.js',
  'extraction/bill-validation.js',
  'app/utility-data.js',
];
const names = [
  'UTILITY_RULES',
  '_postExtractionVerify',
  'validateBillData',
  'countCriticalMissing',
  '_findAltPassBill',
  '_isMultiMeterBill',
];
function load() {
  const sb = {
    console: { log() {}, warn() {}, error() {} },
    window: { addEventListener() {}, removeEventListener() {}, location: { href: '', search: '' } },
    document: {
      addEventListener() {},
      getElementById: () => null,
      querySelector: () => null,
      createElement: () => ({ style: {}, getContext: () => null }),
    },
    navigator: { userAgent: 'n' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    Tesseract: {},
    pdfjsLib: {},
    Chart: function () {},
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    performance: { now: () => Date.now() },
    Image: function () {},
  };
  sb.globalThis = sb;
  sb.self = sb;
  const ctx = vm.createContext(sb);
  for (const r of ORDER) {
    try {
      vm.runInContext(fs.readFileSync(path.join(ROOT, r), 'utf8'), ctx, { filename: r });
    } catch (e) {
      /* a page-only file may not load headless; the engine files above are enough */
    }
  }
  vm.runInContext(names.map((n) => `this.__${n} = typeof ${n} !== "undefined" ? ${n} : null;`).join('\n'), ctx);
  const out = {};
  for (const n of names) out[n] = ctx['__' + n];
  return out;
}

let fail = 0;
function check(label, ok, detail) {
  if (ok) console.log('  PASS ' + label);
  else {
    fail++;
    console.log('  FAIL ' + label + (detail ? ' - ' + detail : ''));
  }
}
const L = load();
const HEAD =
  'Meter                   Start        End      Days         End               Start             Read             Meter\n' +
  'Read Date Read Date                Read (+)        Read (=) Difference (x)      Multiplier (=)      kWh Used          KW Used        RKVA Used\n';
function doc(rows, extra) {
  return (
    '%%PAGE_1%%\nCustomer Name : TEST DISTRICT\nAccount Number : 1000001\n100 FIRST ST TESTVILLE KS\n' +
    'LGS Secondary Voltage - 2LGSE        Billing Details - service from 11/05/2030 to 12/09/2030\n' +
    'Customer Chg ..................... $10.00\n' +
    (extra || '') +
    HEAD +
    rows.join('\n') +
    '\nCurrent Charges $500.00\n'
  );
}
const rule = L.UTILITY_RULES.find((r) => r.detect(doc([])));
if (!rule) throw new Error('Utility E rule not found');
async function run(rows, extra) {
  const text = doc(rows, extra);
  const bills = rule.extractAll(text);
  const v = await L._postExtractionVerify(bills, rule.name, text);
  return v.bills[0];
}
const ROW1 = '11/05  12/09  34  15,500.5000  5,000.0000  10,500.5000  1.0000  10,500.5000  5.0000  1.0000';
const ROW2_GOOD = '11/05  12/09  34  13,100.2500  3,000.0000  10,100.2500  1.0000  10,100.2500  2.0000  0.5000';
const ROW2_OCR = '11/05  1208  34  13,100.2500  3,000.0000  10,100.2500  1.0000  10,100.2500  2.0000  0.5000';

(async () => {
  let b;
  console.log('Case 1: one row reads "1208", the other 12/09, both print 34 days');
  b = await run([ROW1, ROW2_OCR]);
  check('Meter2_ReadEnd is 12/09', b.Meter2_ReadEnd === '12/09', 'got ' + b.Meter2_ReadEnd);
  check('Meter1_ReadEnd is 12/09', b.Meter1_ReadEnd === '12/09', 'got ' + b.Meter1_ReadEnd);
  check('bill-level MeterReadEnd follows', b.MeterReadEnd === '12/09', 'got ' + b.MeterReadEnd);
  check('NumberOfDays is 34', String(b.NumberOfDays) === '34', 'got ' + b.NumberOfDays);
  check('history keeps the original', b._auto_corrected_Meter2_ReadEnd && b._auto_corrected_Meter2_ReadEnd.original === '12/08' && b._auto_corrected_Meter2_ReadEnd.corrected === '12/09', JSON.stringify(b._auto_corrected_Meter2_ReadEnd));
  check('no review flag', !(b._gateReasons || []).some((x) => /read dates differ/i.test(x)), JSON.stringify(b._gateReasons));
  b = await run([ROW1, ROW2_GOOD]);
  check('control: matching dates have no history', !b._auto_corrected_Meter2_ReadEnd && !b._auto_corrected_Meter1_ReadEnd);

  console.log('Case 2: dates differ by one day, start + Days agrees with neither');
  b = await run([ROW1.replace('  34  ', '  20  '), ROW2_OCR.replace('  34  ', '  20  ')]);
  check('both values stay', b.Meter1_ReadEnd === '12/09' && b.Meter2_ReadEnd === '12/08', b.Meter1_ReadEnd + ' / ' + b.Meter2_ReadEnd);
  check('review flag raised', (b._gateReasons || []).some((x) => /^Meter read dates differ/.test(x)), JSON.stringify(b._gateReasons));
  check('no history entry', !b._auto_corrected_Meter2_ReadEnd);

  console.log('Case 3: billed kWh total differs from the meter-row sum');
  // Row 2 prints a kWh column one digit off its Difference x Multiplier (row sum 20,600.7500); the bill prints
  // 20,600.2500 on its EER and PTS lines. 2026-12-30 (item 2ec9cb32, C3): every row proves itself (end - start = difference,
  // difference x multiplier = kWh Used) and the rows add to the total, so the meter-row sum is kept; the charge lines never replace it.
  const extra =
    'EER Chg 11-05-2030-12-09-2030 for\n20,600.2500 kWh at $0.00100 per kWh ..........            $20.60\n' +
    'PTS Chg 11-05-2030-12-09-2030 for\n20,600.2500 kWh at $0.00100 per kWh ..........            $20.60\n';
  b = await run([ROW1, ROW2_GOOD.replace('10,100.2500  2.0000', '10,190.2500  2.0000')], extra);
  check('the meter-row sum is kept and no witness repair is recorded', Math.abs(parseFloat(b.kWhConsumed) - 20600.75) < 0.001 && !b._auto_corrected_kWhConsumed && b._meterInfo.kwhMeterSumDiffers && Math.abs(b._meterInfo.kwhMeterSumDiffers.billed - 20600.25) < 0.001, 'kWh=' + b.kWhConsumed + ' ' + JSON.stringify(b._auto_corrected_kWhConsumed));
  check('no kwhRepaired fact', !(b._meterInfo && 'kwhRepaired' in b._meterInfo));
  check('the difference is not a hold', !(b._gateReasons || []).some((x) => /kwh/i.test(x)), JSON.stringify(b._gateReasons));

  console.log(fail ? fail + ' FAILED' : 'ALL PASSED');
  process.exit(fail ? 1 : 0);
})();
