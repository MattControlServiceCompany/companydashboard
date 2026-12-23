/**
 * test-ocr-fixes-2026-12-22-e.js
 *
 * Bill reader fix, round 5 of backlog 2ec9cb32: a meter row printed two times is one row. Invented names and numbers. SYNTHETIC data only.
 * Usage: node tools/test-ocr-fixes-2026-12-22-e.js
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
  const header = 'Read Date Read Date Days Read (-) Read (=) Difference (x) Multiplier (=) kWh Used KW Used';
  const rowA = '02/11 03/11 28 12,500.4000 10,000.1000 2,500.3000 1.0000 2,500.3000 30.1230';
  const rowB = '02/11 03/11 28 23,300.7000 22,000.2000 1,300.5000 1.0000 1,300.5000 5.2345';
  const single = await read({ facilities: [30.123], demand: [30.123], meterRows: [rowA], header });
  const doubled = await read({ facilities: [30.123], demand: [30.123], meterRows: [rowA, rowA], header });
  check('e1: one row printed two times gives the kW of one row, 30.1230', doubled && doubled.ActualKW === single.ActualKW && doubled.ActualKW === '30.1230', J([single && single.ActualKW, doubled && doubled.ActualKW]));
  check('e1: and the kWh of one row', doubled && single && String(doubled.kWhConsumed) === String(single.kWhConsumed), J([single && single.kWhConsumed, doubled && doubled.kWhConsumed]));
  check('e1: the bill is not held for it', doubled && !(doubled._gateReasons || []).some((r) => /same dates and reads/.test(r)), J(doubled && doubled._gateReasons));
  // two different meters on the same dates: still added
  const two = await read({ facilities: [35.3575], demand: [35.3575], meterRows: [rowA, rowB], header });
  check('e2: two different meters with the same dates are still added, 35.3575', two && two.ActualKW === '35.3575', J(two && two.ActualKW));
  // equal rows with all-zero reads: two meters or one row twice cannot be told apart: both stay, the bill is held
  const zero = '02/11 03/11 28 0.0000 0.0000 0.0000 1.0000 0.0000 0.0000';
  const zeros = await read({ facilities: [10.0], demand: [10.0], meterRows: [rowA, zero, zero], header });
  check('e3: two equal zero rows both stay and the bill is held with the reason', zeros && (zeros._gateReasons || []).some((r) => /same dates and reads, all zero/.test(r)), J(zeros && zeros._gateReasons));
  check('e3: three rows were read', zeros && zeros._meterInfo && zeros._meterInfo.rows === 3, J(zeros && zeros._meterInfo));
  console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
