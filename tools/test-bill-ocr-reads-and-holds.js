/**
 * test-bill-ocr-reads-and-holds.js
 *
 * Electric (Utility E) bill reading and the plausibility holds, SYNTHETIC pages only (no client name, account,
 * address or amount from a real bill). Real functions from app/*.js and computations/*.js in a vm.
 *  1. Decimals hold (computeBillPlausibility): an electric bill prints its meter reads and kWh Used to 4 decimals,
 *     so 4 decimals never holds; 5 decimals does; a gas or water read with a decimal still does.
 *  2. History usage hold: electric, gas and propane use follows the season. With no same month of another year and
 *     fewer than a full year of saved bills, the median of the last bills is not a fair yardstick: no hold.
 *     With a full year, or the same month of another year, the check still runs.
 *  3. Meter read table: an end read misread in the third decimal (gap of 0.001 to the printed read difference,
 *     which "< 0.001" counted as equal because of floating point) is repaired from the printed difference.
 *  4. A seasonal on-peak rate with one digit misread (3 read as 8) is repaired from the line's own kWh and charge.
 *  5. An ECA line split at a rate change: a misread quantity is the printed period kWh (EER line) less the other
 *     ECA line, when that quantity gives the printed charge to the cent.
 *  6. A stray mark after KW Used on a bill with no RKVA column is not read as an RKVA value.
 *
 * Usage: node tools/test-bill-ocr-reads-and-holds.js   (expect "ALL PASSED", exit 0)
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const LOAD_ORDER = [
  'lib/date-helpers.js',
  'lib/formatting.js',
  'lib/unit-conversion.js',
  'lib/csv-parser.js',
  'computations/physics.js',
  'computations/rates.js',
  'computations/regression.js',
  'computations/normalization.js',
  'computations/eui.js',
  'computations/pollution.js',
  'computations/csc.js',
  'computations/savings.js',
  'computations/bill-flags.js',
  'computations/bill-repair.js',
  'computations/anomaly-detection.js',
  'lib/perf-table.js',
  'lib/shared-charts.js',
  'computations/report-data.js',
  'computations/data-quality.js',
  'app/sync-classification.js',
  'app/db.js',
  'app/core.js',
  'app/utility-data.js',
  'app/energy-savings.js',
  'app/bill-analysis.js',
];
const sb = {
  console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
  window: { addEventListener() {}, removeEventListener() {}, location: { href: '', search: '' } },
  document: {
    addEventListener() {},
    getElementById: () => null,
    querySelector: () => null,
    createElement: () => ({ style: {}, getContext: () => null }),
  },
  navigator: { userAgent: 'node-test' },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  Chart: function () {},
  setTimeout,
  clearTimeout,
  setInterval: () => 0,
  clearInterval,
  TextEncoder,
  TextDecoder,
  performance: { now: () => Date.now() },
  Image: function () {},
};
sb.globalThis = sb;
sb.self = sb;
vm.createContext(sb);
for (const f of LOAD_ORDER) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), sb, { filename: f });
vm.runInContext('this.__rules = UTILITY_RULES; this.__verify = _postExtractionVerify; this.__plaus = computeBillPlausibility;', sb);
const ruleFor = (text) => sb.__rules.find((r) => r.detect(text));

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('PASS ' + name);
  else {
    failures++;
    console.log('FAIL ' + name + (detail ? ' -- ' + detail : ''));
  }
}

// ---- 1 and 2: the plausibility holds ----------------------------------------------------------------------------
const plaus = (bill, history) => sb.__plaus(bill, history || []);
const checksOf = (flags) => flags.map((f) => f.check);
console.log('-- 1. decimals hold');
const electricBill = (over) =>
  Object.assign(
    { Commodity: 'Electric', StartRead: '20000.1254', EndRead: '20010.1254', ReadDifference: '10.0000', MeterMultiplier: '1000.0000', kWhConsumed: '10000.0000', EnergyOnPeakCharge: 100, TotalCurrentCharges: '400' },
    over || {},
  );
check('1a electric reads and kWh with 4 decimals: no decimals hold', !checksOf(plaus(electricBill())).includes('decimals'), JSON.stringify(plaus(electricBill())));
check('1b electric kWh with 5 decimals holds', checksOf(plaus(electricBill({ kWhConsumed: '10000.12345' }))).includes('decimals'));
check('1c electric end read with 5 decimals holds', checksOf(plaus(electricBill({ EndRead: '20010.12545' }))).includes('decimals'));
check('1d gas read with a decimal still holds', checksOf(plaus({ Commodity: 'Gas', NaturalGasTherms: 901, GasCharge: 719, StartRead: 16385.5, EndRead: 17271, TotalCurrentCharges: '740' })).includes('decimals'));
check('1e water read with a decimal still holds', checksOf(plaus({ Commodity: 'Water', StartRead: 100, EndRead: 1100.5, WaterUsage: 1000.5, WaterCharge: 12, TotalCurrentCharges: '12' })).includes('decimals'));

console.log('-- 2. history usage hold and the season');
const savedElectric = (year, month, kwh) => ({ id: 'e' + year + month, commodity: 'Electric', start: year + '-' + String(month).padStart(2, '0') + '-01', end: year + '-' + String(month).padStart(2, '0') + '-28', kwh: String(kwh), electricCharge: String(kwh / 10), totalCost: String(kwh / 10 + 50) });
const summerFive = [6, 7, 8, 9, 10].map((m) => savedElectric(2026, m, 800));
const decemberBill = { Commodity: 'Electric', BillingPeriodStart: '12/01/2026', BillingPeriodEnd: '12/28/2026', kWhConsumed: '5000.0000', EnergyOnPeakCharge: 500, TotalCurrentCharges: '550' };
check('2a five summer bills, a heating-season bill 6x higher: no history usage hold and no history total hold', !checksOf(plaus(decemberBill, summerFive)).some((c) => /^history (usage|total)$/.test(c)), JSON.stringify(plaus(decemberBill, summerFive)));
const twelveSummerLike = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((m) => savedElectric(2026, m, 800)).concat([savedElectric(2025, 12, 800)]);
const decemberNoSameMonth = Object.assign({}, decemberBill, { BillingPeriodStart: '01/15/2027', BillingPeriodEnd: '02/10/2027' });
check('2b a full year of saved bills: the median checks still hold a 6x bill', checksOf(plaus(decemberNoSameMonth, twelveSummerLike)).includes('history usage') && checksOf(plaus(decemberNoSameMonth, twelveSummerLike)).includes('history total'));
const sameMonthHistory = summerFive.concat([savedElectric(2025, 12, 5200)]);
check('2c the same month of another year judges the bill (6x of the median, in line with that month): no hold', !checksOf(plaus(decemberBill, sameMonthHistory)).includes('history usage'));
const sameMonthLow = summerFive.concat([savedElectric(2025, 12, 700)]);
check('2d the same month of another year far below this bill: holds', checksOf(plaus(decemberBill, sameMonthLow)).includes('history usage'));
const waterHistory = [1, 2, 3, 4, 5].map((m) => ({ id: 'w' + m, commodity: 'Water', start: '2026-0' + m + '-01', end: '2026-0' + m + '-28', waterUsage: '40000', waterCharge: '400', totalCost: '404' }));
check(
  '2e water is not seasonal here: a 10x water bill with 5 saved bills still holds',
  checksOf(plaus({ Commodity: 'Water', BillingPeriodStart: '6/1/2026', BillingPeriodEnd: '6/28/2026', WaterUsage: 400000, WaterCharge: 4000, TotalCurrentCharges: '4004' }, waterHistory)).includes('history usage'),
);

// ---- 3 to 5: the electric page -------------------------------------------------------------------------------------
// Printed lines above the Subtotal: 50 + 250 + 270 + 30 + 180 + 100 + 90 + 80 + 10 + 10 + 180 - 100 = 1,150.00.
function page(o) {
  o = Object.assign(
    { endRead: '20,010.1254', onPeakRate: '$0.03000', ecaFirstQty: '6,000.0000', rowEnd: '10.0000' },
    o || {},
  );
  return [
    'Customer Name : SAMPLE DISTRICT',
    'Account Number : 7000001',
    'Billing Date: 04/10/2030',
    '100 SAMPLE DR EXAMPLETON KS',
    'MGS Secondary Voltage Commercial - 2MGSE                             Billing Details - service from 03/04/2030 to 04/02/2030',
    'Customer Chg ..........ccoimrmmmesiisereosniesiiaivnnn      $50.00',
    'kon                      Energy Use                                           Facilties Chg 100.0000 kW at $2.500 per kW ..            $250.00',
    '15000                                                                        Demand Chg 90.0000 kW at $3.000 per kW ....            $270.00',
    'Energy Chg On Pk Win 1,000.0000 kWh at',
    '10000 --                                                                            ' + o.onPeakRate + ' per kWh...             $30.00',
    'Energy Chg Off Pk Win 9,000.0000 kWh at',
    '5000 --                                                        $0.02000 per KWH ....icvmrecimnesiassieneniis          $180.00',
    'Tax exempt delivery cost from bill ...................           $100.00',
    'ECA Chg 03-05-2030-03-31-2030 for',
    o.ecaFirstQty + ' kWh at $0.01500 per kWh ..........           $90.00',
    'ECA Chg 04-01-2030-04-02-2030 for',
    '4,000.0000 kWh at $0.02000 per kWh ..........           $80.00',
    'EER Chg 03-05-2030-04-02-2030 for',
    '10,000.0000 kWh at $0.00100 per kWh ..........              $10.00',
    'PTS Chg 03-05-2030-04-02-2030 for',
    '10,000.0000 kWh at $0.00100 per kWh ..........            $10.00',
    'TDC Chg 03-05-2030-04-02-2030 for 90.0000                         Eg',
    'kW at $2.00000 per kW .....cccciveionmnniiniiennennnns         $180.00',
    'Bill OffSet ovement       -$100.00',
    'SUBLOLA irrreeveerresseoneses ersten essere     $1,150.00',
    'Current Charges .........usimsessmemssssisennes      $1,150.00',
    'Start          End                       End             Start            Read            Meter',
    'Read Date     Read Date      Days        Read (9)       Read (=)    Difference (x)     Multiplier . (=)    kWh Used        KW Used        RKVA Used',
    '03/05   04/03   29   ' + o.endRead + '   20,000.1254   10.0000   1,000.0000   10,000.0000   90.0000   ' + o.rowEnd,
  ].join('\n');
}
const extract = (text) => {
  const rule = ruleFor(text);
  return [].concat(rule.extractAll.call(rule, '%%PAGE_1%%\n' + text))[0] || {};
};
const pipeline = async (text) => {
  const rule = ruleFor(text);
  let bills = rule.extractAll.call(rule, '%%PAGE_1%%\n' + text);
  if (!Array.isArray(bills)) bills = [bills];
  const verified = await sb.__verify(bills, rule.name, text);
  return verified.bills[0];
};

(async () => {
  console.log('-- 3. end read misread in the third decimal');
  let b = extract(page());
  check('3a a clean page reads the end read as printed', b.EndRead === '20010.1254' && b.ReadDifference === '10.0000', b.EndRead + ' ' + b.ReadDifference);
  b = extract(page({ endRead: '20,010.1264' }));
  check('3b end read printed 20,010.1264 (5 read as 6): repaired from the printed difference', b.EndRead === '20010.1254', b.EndRead);
  check('3c the printed difference and kWh Used are kept', b.ReadDifference === '10.0000' && b.kWhConsumed === '10000.0000', b.ReadDifference + ' ' + b.kWhConsumed);
  const flags = checksOf(plaus(b));
  check('3d the repaired bill has no decimals hold', !flags.includes('decimals'), JSON.stringify(plaus(b)));

  console.log('-- 4. one digit of the on-peak rate misread');
  b = extract(page({ onPeakRate: '$0.08000' }));
  check('4a rate read 0.08000 (printed 0.03000): repaired from the line kWh and charge', parseFloat(b.OnPkWinRate) === 0.03, String(b.OnPkWinRate));
  check('4b the printed charge and kWh are kept', b.OnPkWinCharge === '30.00' && b.OnPkWinKWh === '1000.0000', b.OnPkWinCharge + ' ' + b.OnPkWinKWh);
  b = extract(page());
  check('4c a correct rate is not touched and no repair is recorded', parseFloat(b.OnPkWinRate) === 0.03 && !b._tou_rate_repair_OnPkWin, String(b.OnPkWinRate));

  console.log('-- 5. ECA line quantity from the period kWh');
  b = await pipeline(page({ ecaFirstQty: '3,000.0000' }));
  const eca = b._rates && b._rates.ECACharge;
  check('5a first ECA quantity read 3,000 (printed 6,000): set to the EER kWh less the other ECA line', !!eca && eca.parts[0].qty === 6000, JSON.stringify(eca && eca.parts));
  check('5b the printed charge is kept and recorded', !!b._corroborated_corrected_ECACharge && b.ECACharge === '170.00', b.ECACharge + ' ' + JSON.stringify(b._corroborated_corrected_ECACharge));
  b = await pipeline(page());
  check('5c a clean page records no correction', !b._corroborated_corrected_ECACharge && !(b._part_mismatches_ECACharge || []).length);

  console.log('-- 6. no RKVA column');
  b = extract(page({ rowEnd: '[3' }));
  check('6a a stray mark after KW Used is not an RKVA value', !b.ActualRKVA, String(b.ActualRKVA));
  b = extract(page());
  check('6b a printed RKVA Used is still read', b.ActualRKVA === '10.0000', String(b.ActualRKVA));

  console.log(failures ? failures + ' FAILED' : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})();
