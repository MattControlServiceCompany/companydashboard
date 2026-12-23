/**
 * test-ocr-fixes-2026-12-22-b.js
 *
 * Bill reader fixes, round 2 of backlog 2ec9cb32. Each fixture is the TEXT layout of a page that failed, with invented names,
 * numbers and addresses. SYNTHETIC data only.
 * Usage: node tools/test-ocr-fixes-2026-12-22-b.js
 */
const vm = require('vm');
const sb = require('./ocr-sandbox.js')();
// the day-count helpers the electric reader calls (cut from app/utility-data.js, as tools/bill-flags-sandbox.js does)
const flagSandbox = require('./bill-flags-sandbox.js');
vm.runInContext(['_fixISO', '_parseISO', 'calcDays'].map((name) => flagSandbox.fnSource('app/utility-data.js', name)).join('\n'), sb);
vm.runInContext('function forEachCustomerBuilding(projectsList, fn) {}', sb);
const extractText = sb.get('extractBillsFromText');
let fails = 0;
const check = (name, ok, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + detail));
  if (!ok) fails++;
};
const J = (x) => JSON.stringify(x);

// An electric bill detail page. o.demand / o.facilities = array of printed kW quantities (one per Demand / Facilities Chg line);
// o.meterRows = lines of the meter table; o.header = the table header line; o.total = false: Subtotal only, no Current Charges.
function electricText(o) {
  const lines = (qtys, label, rate) =>
    qtys.map((q) => label + ' ' + q.toFixed(4) + ' kW at $' + rate + ' per kW ........ $' + (q * rate).toFixed(2)).join('\n');
  const header = o.header || 'Read Date Read Date Days Read (-) Read (=) Difference (x) Multiplier (=) kWh Used KW Used RKVA Used';
  return [
    '%%PAGE_1%%',
    'Customer Name : SAMPLE TEST ACADEMY',
    'Account Number : 1000001',
    'Page ' + (o.pageMark || '1 of 1'),
    '100 TEST AVE,SAMPLE HS TESTVILLE KS',
    'MGS Secondary Voltage Commercial - 2MGSE Billing Details - service from 02/10/2026 to 03/11/2026',
    'Customer Chg ................................................ $48.90',
    lines(o.facilities, 'Facilities Chg', 2.854),
    lines(o.demand, 'Demand Chg', 11.54),
    o.tdc ? 'TDC Chg 02-11-2026-03-11-2026 for ' + o.tdc.toFixed(4) + ' kW at $0.500 per kW ........ $' + (o.tdc * 0.5).toFixed(2) : '',
    'Energy Chg On Pk Sum 100.0000 kWh at',
    '$0.10304 per kWh .......................................... $10.30',
    'Energy Chg Off Pk Sum 2,600.0000 kWh at',
    '$0.05734 per kWh .......................................... $149.08',
    'ECA Chg 02-11-2026-03-11-2026 for',
    '2,700.0000 kWh at $0.01917 per kWh .......... $51.76',
    'Subtotal ......................................................... $' + (o.subtotal || '1,000.00'),
    o.total === false ? '' : 'Current Charges .................................... $' + (o.subtotal || '1,000.00'),
    'Start End End Start Read Meter',
    header,
    o.meterRows.join('\n'),
  ].join('\n');
}
async function read(o) {
  const out = await extractText(electricText(o), { gates: true, analyze: false });
  return out.bills[0];
}
const heldWith = (b, text) => !!b._gateTripped && (b._gateReasons || []).some((r) => r.includes(text));

(async () => {
  // (a) two meters with the SAME read dates: the KW Used values are added (the Demand Chg line prints the sum)
  const two = await read({
    facilities: [35.3575],
    demand: [35.3575],
    meterRows: ['02/11 03/11 28 12,500.4000 10,000.1000 2,500.3000 1.0000 2,500.3000 30.1230', '02/11 03/11 28 23,300.7000 22,000.2000 1,300.5000 1.0000 1,300.5000 5.2345'],
    header: 'Read Date Read Date Days Read (-) Read (=) Difference (x) Multiplier (=) kWh Used KW Used',
  });
  check('a: same read dates, two meters: ActualKW is the sum 35.3575', two && two.ActualKW === '35.3575', J(two && two.ActualKW));
  check('a: the sum agrees with the Demand Chg line, so the bill is not held for it', two && !heldWith(two, 'adds to'), J(two && two._gateReasons));
  // (a) the sum above the Demand Chg line is a misread: held
  const over = await read({
    facilities: [30.0],
    demand: [30.0],
    meterRows: ['02/11 03/11 28 12,500.4000 10,000.1000 2,500.3000 1.0000 2,500.3000 30.1230', '02/11 03/11 28 23,300.7000 22,000.2000 1,300.5000 1.0000 1,300.5000 5.2345'],
    header: 'Read Date Read Date Days Read (-) Read (=) Difference (x) Multiplier (=) kWh Used KW Used',
  });
  check('a: a sum above the Demand Chg line holds the bill with the reason', over && heldWith(over, 'adds to 35.3575'), J(over && over._gateReasons));
  // (a) rows one after the other (a meter change): the larger KW Used, never the sum
  const change = await read({
    facilities: [30.0],
    demand: [30.0],
    meterRows: ['02/11 02/25 14 1,200.0000 1,110.0000 90.0000 1.0000 90.0000 20.0000', '02/25 03/11 14 2,000.0000 1,910.0000 90.0000 1.0000 90.0000 30.0000'],
    header: 'Read Date Read Date Days Read (-) Read (=) Difference (x) Multiplier (=) kWh Used KW Used',
  });
  check('a: rows one after the other: ActualKW is the larger, 30.0000', change && change.ActualKW === '30.0000', J(change && change.ActualKW));

  // (b) KW Used that lost its decimal point
  const lost = await read({
    facilities: [35.3575],
    demand: [35.3575],
    meterRows: ['02/11 03/11 28 12,500.4000 10,000.1000 2,500.3000 1.0000 2,500.3000 301230', '02/11 03/11 28 23,300.7000 22,000.2000 1,300.5000 1.0000 1,300.5000 52345'],
    header: 'Read Date Read Date Days Read (-) Read (=) Difference (x) Multiplier (=) kWh Used KW Used',
  });
  check('b: 52345 is 5.2345 and 301230 is 30.1230 (point before the last 4 digits)', lost && lost.Meter2_KW === '5.2345' && lost.Meter1_KW === '30.1230', J(lost && [lost.Meter1_KW, lost.Meter2_KW]));
  check('b: the restored values add to the Demand Chg line', lost && lost.ActualKW === '35.3575', J(lost && lost.ActualKW));

  // (c) split period: two Demand Chg and two Facilities Chg lines, the highest kW counts
  const split = await read({
    facilities: [61.5, 61.5],
    demand: [25.0, 44.123],
    meterRows: ['02/11 02/20 9 1,200.0000 1,110.0000 90.0000 80.0000 7,200.0000 6.5120', '02/20 03/11 19 2,000.0000 1,910.0000 90.0000 80.0000 7,200.0000 44.1230'],
    header: 'Read Date Read Date Days Read (-) Read (=) Difference (x) Multiplier (=) kWh Used KW Used',
  });
  check('c: split period: BilledKW is the highest Demand Chg line, 44.1230', split && split.BilledKW === '44.1230', J(split && split.BilledKW));
  check('c: split period: ActualKW is the highest KW Used, 44.1230 (not clamped to the first line)', split && split.ActualKW === '44.1230', J(split && split.ActualKW));

  // (d) metered demand below the billed kW: kept as printed and held, never copied from the billed kW
  const below = await read({
    facilities: [60.0],
    demand: [47.5031],
    tdc: 47.5031,
    meterRows: ['02/11 03/11 28 3,090.5000 3,000.0000 90.5000 40.0000 3,620.0000 46.1200 7.3300'],
  });
  check('d: printed KW Used 46.1200 under the Demand Chg 47.5031 stays 46.1200', below && below.ActualKW === '46.1200', J(below && below.ActualKW));
  check('d: that bill is held with the reason', below && heldWith(below, 'below the billed kW'), J(below && below._gateReasons));

  // (h) a meter table without an RKVA column has no RKVA value, even when a number follows KW Used
  const noRkva = await read({
    facilities: [35.3575],
    demand: [35.3575],
    meterRows: ['02/11 03/11 28 12,500.4000 10,000.1000 2,500.3000 1.0000 2,500.3000 35.3575 24.0000'],
    header: 'Read Date Read Date Days Read (-) Read (=) Difference (x) Multiplier (=) kWh Used KW Used',
  });
  check('h: no RKVA column: ActualRKVA is empty', noRkva && !noRkva.ActualRKVA, J(noRkva && noRkva.ActualRKVA));
  const withRkva = await read({
    facilities: [35.3575],
    demand: [35.3575],
    meterRows: ['02/11 03/11 28 12,500.4000 10,000.1000 2,500.3000 1.0000 2,500.3000 35.3575 24.0000'],
  });
  check('h: with an RKVA Used column the value is read', withRkva && withRkva.ActualRKVA === '24.0000', J(withRkva && withRkva.ActualRKVA));
  const misreadHeader = await read({
    facilities: [35.3575],
    demand: [35.3575],
    meterRows: [
      '02/11 03/11 28 12,500.4000 10,000.1000 2,500.3000 1.0000 2,500.3000 35.3575 24.0000',
      'RkVA Chg 12.0000 kW at $0.663 per kW ........ $7.96',
    ],
    header: 'Read Date Read Date Days Read (-) Read (=) Difference (x) Multiplier (=) kWh Used KW Used AKUA Used',
  });
  check('h: a misread RKVA title keeps the value when the bill prints an RkVA charge', misreadHeader && misreadHeader.ActualRKVA === '24.0000', J(misreadHeader && misreadHeader.ActualRKVA));

  // (f) the total is the Subtotal and the next page (franchise fee, Current Charges) is not in the text
  const sub = await read({
    facilities: [35.3575],
    demand: [35.3575],
    total: false,
    pageMark: '2 of 4',
    meterRows: ['02/11 03/11 28 12,500.4000 10,000.1000 2,500.3000 1.0000 2,500.3000 35.3575'],
  });
  check('f: Subtotal only and a later page is missing: held', sub && sub._manualReview === true && /Subtotal/.test(sub._manualReviewLabel || ''), J(sub && [sub._manualReview, sub._manualReviewLabel]));

  // (g) a rate that does not agree with charge / quantity and no digit repair is proved: held
  const rateText = electricText({ facilities: [35.3575], demand: [35.3575], subtotal: '1,100.00', meterRows: ['02/11 03/11 28 12,500.4000 10,000.1000 2,500.3000 1.0000 2,500.3000 35.3575'] }).replace('kW at $2.854 per kW', 'kW at $2.804 per kW');
  const rateBill = (await extractText(rateText, { gates: true, analyze: false })).bills[0];
  check('g: quantity x printed rate does not give the printed charge: held', rateBill && heldWith(rateBill, 'FacilitiesCharge'), J(rateBill && rateBill._gateReasons));

  // (i) City utility, old layout: two SEWER lines of two meters are added
  const rules = sb.get('UTILITY_RULES');
  const city = rules.find((r) => String(r.extract).includes('_extractOld'));
  const cityPage = (sewerLines) =>
    ['%%PAGE_1%%', 'ACCOUNT SUMMARY', 'Sampletown, ZZ 00000', 'Service Address 100 N SYNTH ROAD Account # 900123 Bill Date: 11/01/24', '9/15/24 10/15/24', 'GAS 50400 50000 400 340.00', 'FUEL ADJUSTMENT 30.00-', 'STORM WATER 4.00']
      .concat(sewerLines)
      .concat(['WATER PROTECTION FEE 5052000 5010000 42000 3.36', 'WATER 5052000 5010000 42000 1,200.00', 'Past due balance: $.00', 'Amount due on or before 11/10/24: $3000.00', 'Amount due after 11/10/24: $3000.00'])
      .join('\n');
  const sew = (lines) => city.extractAll(cityPage(lines)).find((b) => b.Commodity === 'Sewer');
  const added = sew(['SEWER 5052000 5010000 42000 830.00', 'SEWER 3041000 3010000 31000 .00']);
  check('i: two sewer meters: usage is the sum 73000', added && Number(added.SewerUsage) === 73000, J(added && added.SewerUsage));
  check('i: two sewer meters: charge is the sum 830', added && Number(added.SewerCharge) === 830, J(added && added.SewerCharge));
  check('i: reads that agree with the Used cells: not held for it', added && !heldWith(added, 'SEWER line'), J(added && added._gateReasons));
  const mismatch = sew(['SEWER 5052000 5010000 42000 830.00', 'SEWER 3041000 3010000 99999 .00']);
  check('i: a second line whose Used is not read minus read: held', mismatch && heldWith(mismatch, 'SEWER line'), J(mismatch && mismatch._gateReasons));
  const same = sew(['SEWER 4080000 4010000 70000 910.00', 'SEWER 4080000 4058000 22000 .00']);
  check('i: two lines on the same current read are one meter: first line only', same && Number(same.SewerUsage) === 70000, J(same && same.SewerUsage));

  console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
