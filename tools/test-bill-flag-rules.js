// tools/test-bill-flag-rules.js - the bill-flag engine (computations/bill-flags.js).
// Run: node tools/test-bill-flag-rules.js
// SYNTHETIC data only. Loads the REAL functions through tools/bill-flags-sandbox.js.
//   1 gas usage resolver: null (blank) vs 0 (real zero); the numbers did not change
//   2 real zero is never "missing"; a blank with a real charge is
//   3 charge vs usage: a normal rate change does not flag, 3.5x does
//   4 same calendar month: 4x with 2 other years, 8x with 1, none with 0, dead months, bad peers
//   5 the month comes from the ONE month rule (normMonth chain)
//   6 billing errors: dates, gap, overlap, duplicate, propane, sums, gas cost column, reads
//   7 summary: bills vs flags, dismissal by rule, estimated bills, messages
const { makeContext } = require('./bill-flags-sandbox.js');
const ctx = makeContext();
let passed = 0,
  failed = 0;
function assert(c, m) {
  if (c) passed++;
  else {
    failed++;
    console.log('  FAIL: ' + m);
  }
}
const rulesOf = (sum, id) => (sum.perBill[id] || []).map((f) => f.rule);
const has = (sum, id, rule) => rulesOf(sum, id).includes(rule);
const anyRule = (sum, rule) => Object.keys(sum.perBill).some((id) => has(sum, id, rule));
const d = (y, m, day) => y + '-' + String(m).padStart(2, '0') + '-' + String(day).padStart(2, '0');
const nextMonth = (y, m) => (m === 12 ? [y + 1, 1] : [y, m + 1]);

// ── fixture: gas meter, monthly bills 1st to 1st, same seasonal shape every year ──
const SHAPE = [300, 250, 180, 100, 50, 30, 25, 25, 40, 90, 180, 280];
function gasMeter(years, tweak) {
  const bills = [];
  let reads = 1000;
  for (const y of years)
    for (let m = 1; m <= 12; m++) {
      const [ny, nm] = nextMonth(y, m);
      const th = SHAPE[m - 1];
      const cost = th + 23.33;
      const b = {
        id: 'g' + y + '-' + m,
        start: d(y, m, 1),
        end: d(ny, nm, 1),
        therms: String(th),
        gasCharge: String(th),
        customerCharge: '23.33',
        fuelAdjustment: '0',
        thermCost: cost.toFixed(2),
        totalCost: cost.toFixed(2),
        startRead: String(reads),
        endRead: String(reads + th),
        readDifference: String(th),
      };
      reads += th;
      bills.push(b);
    }
  const meter = { id: 'mg', commodity: 'Gas', bills };
  if (tweak) tweak(bills, meter);
  return meter;
}
const find = (meter, id) => meter.bills.find((b) => b.id === id);
const run = (meter) => ctx.computeMeterFlagSummary(meter, null);

// ── 1 resolver ──
console.log('=== 1. gas usage resolver ===');
{
  const r = ctx.resolveGasUsageThermsOrNull;
  assert(r({}) === null, 'no field at all -> null');
  assert(r({ therms: '', naturalGasTherms: '' }) === null, 'blank fields -> null (missing)');
  assert(r({ naturalGasTherms: '0' }) === 0, 'stored "0" -> 0 (real zero)');
  assert(r({ therms: '0', naturalGasTherms: '0' }) === 0, 'both 0 -> 0');
  assert(r({ therms: '12.5' }) === 12.5, 'therms read');
  assert(
    r({ therms: '0', naturalGasTherms: '7' }) === 7,
    'a zero first source does not hide a later non-zero source (old order kept)',
  );
  assert(Math.abs(r({ naturalGasCCF: '100' }) - 103.7) < 1e-6, 'CCF x the one factor');
  assert(r({ naturalGasMMbtu: '2' }) === 20, '1 MMBtu = 10 therms');
  assert(ctx.resolveGasUsageTherms({}) === 0, 'resolveGasUsageTherms: blank -> 0 (callers unchanged)');
  assert(ctx.resolveGasUsageTherms({ naturalGasTherms: '0' }) === 0, 'resolveGasUsageTherms: real 0 -> 0');
  assert(ctx.resolveGasUsageTherms({ therms: '3' }) === 3, 'resolveGasUsageTherms: value unchanged');
  assert(ctx.getBillUsageOrNull({ kwh: '' }, 'Electric') === null, 'electric blank kWh -> null');
  assert(ctx.getBillUsageOrNull({ kwh: '0' }, 'Electric') === 0, 'electric 0 kWh -> 0');
  assert(ctx.getBillUsageOrNull({}, 'Stormwater') === null, 'stormwater has no usage');
  assert(
    ctx.getBillUsageOrNull({ sewerUsage: '', waterUsage: '50' }, 'Sewer') === 50,
    'sewer falls back to water gallons',
  );
}

// ── 2 real zero ──
console.log('=== 2. real zero is not missing ===');
{
  const base = run(gasMeter([2023, 2024]));
  assert(
    base.flaggedBills === 0,
    'fixture sanity: a clean 24-month gas meter has no flags, got ' +
      JSON.stringify(
        Object.values(base.perBill)
          .flat()
          .map((f) => f.rule),
      ),
  );

  const zero = (mut) => {
    const m = gasMeter([2023, 2024], (bills) => Object.assign(find({ bills }, 'g2024-7'), mut));
    return run(m);
  };
  const zeroBill = { gasCharge: '0', fuelAdjustment: '0', totalCost: '23.33', thermCost: '23.33' };
  assert(
    !has(
      zero({ ...zeroBill, therms: '', naturalGasTherms: '0', readDifference: '0', endRead: '0', startRead: '0' }),
      'g2024-7',
      'usage_missing',
    ),
    'stored "0" therms: no usage_missing',
  );
  assert(
    !has(zero({ ...zeroBill, therms: '', readDifference: '0' }), 'g2024-7', 'usage_missing'),
    'blank therms, read difference 0: no usage_missing',
  );
  assert(
    !has(
      zero({ ...zeroBill, therms: '', readDifference: '', startRead: '5000', endRead: '5000' }),
      'g2024-7',
      'usage_missing',
    ),
    'blank therms, previous read = current read: no usage_missing',
  );
  assert(
    !has(zero({ ...zeroBill, therms: '', readDifference: '', startRead: '', endRead: '' }), 'g2024-7', 'usage_missing'),
    'blank therms, only the customer charge billed: no usage_missing',
  );
  assert(
    has(
      zero({
        therms: '',
        gasCharge: '500',
        totalCost: '523.33',
        thermCost: '523.33',
        readDifference: '',
        startRead: '',
        endRead: '',
      }),
      'g2024-7',
      'usage_missing',
    ),
    'blank therms with a $500 gas charge: usage_missing',
  );
  // a real zero never says "missing" in any message
  const s = zero({ ...zeroBill, therms: '', readDifference: '0' });
  assert(!JSON.stringify(s.perBill).includes('issing'), 'no message calls a real zero missing');
  // the stored value stays blank: the engine does not write to the bill
  const m = gasMeter([2023, 2024], (bills) =>
    Object.assign(find({ bills }, 'g2024-7'), { ...zeroBill, therms: '', readDifference: '0' }),
  );
  run(m);
  assert(find(m, 'g2024-7').therms === '', 'engine never changes stored bill values');
}

// ── 3 charge vs usage ──
console.log('=== 3. charge vs usage ===');
{
  // winter rate 40% above summer rate: normal
  const m = gasMeter([2023, 2024], (bills) =>
    bills.forEach((b) => {
      const mo = +b.start.slice(5, 7);
      if (mo === 12 || mo <= 2) {
        const th = +b.therms;
        b.gasCharge = (th * 1.4).toFixed(2);
        b.totalCost = (th * 1.4 + 23.33).toFixed(2);
        b.thermCost = b.totalCost;
      }
    }),
  );
  assert(!anyRule(run(m), 'charge_vs_usage'), 'a 40 percent winter rate change does not flag');
  const hi = gasMeter([2023, 2024], (bills) => {
    const b = find({ bills }, 'g2024-1');
    b.gasCharge = '1500';
    b.totalCost = '1523.33';
    b.thermCost = '1523.33';
  });
  const s = run(hi);
  assert(has(s, 'g2024-1', 'charge_vs_usage'), 'more than 3x the usual rate flags');
  assert(
    /x higher/.test(s.perBill['g2024-1'].find((f) => f.rule === 'charge_vs_usage').message),
    'message says how many times higher',
  );
  // zero-use bill at the meter minimum charge: no flag
  const z = gasMeter([2023, 2024], (bills) =>
    Object.assign(find({ bills }, 'g2024-7'), {
      therms: '0',
      gasCharge: '0',
      totalCost: '23.33',
      thermCost: '23.33',
      readDifference: '0',
      endRead: '0',
      startRead: '0',
    }),
  );
  assert(!has(run(z), 'g2024-7', 'charge_vs_usage'), 'zero-use bill at the usual minimum charge: no flag');
  // Fixed charge $59.00 plus $0.23 per therm (a delivery-only gas bill): the middle $ per therm of the whole bill is
  // far from the winter and the summer bills, but every charge is right.
  const therms = [730, 240, 70, 20, 20, 20, 20, 20, 70, 230, 550, 750];
  const fixedCharge = (change) =>
    gasMeter([2024], (bills) => {
      bills.forEach((b, i) => {
        b.therms = String(therms[i]);
        b.customerCharge = '59.00';
        b.gasCharge = (therms[i] * 0.23).toFixed(2);
        b.totalCost = (59 + therms[i] * 0.23).toFixed(2);
        b.thermCost = b.totalCost;
      });
      if (change) change(bills);
    });
  assert(!anyRule(run(fixedCharge()), 'charge_vs_usage'), 'a fixed charge plus a price per therm: no flag on any bill');
  const withoutPrintedFixed = fixedCharge((bills) => bills.forEach((b) => (b.customerCharge = '')));
  assert(anyRule(run(withoutPrintedFixed), 'charge_vs_usage'), 'the same totals with no printed fixed charge still flag');
  const setTotal = (id, total, customerCharge) =>
    fixedCharge((bills) => {
      const b = find({ bills }, id);
      b.totalCost = b.thermCost = total;
      if (customerCharge) b.customerCharge = customerCharge;
    });
  assert(has(run(setTotal('g2024-1', '2285.20')), 'g2024-1', 'charge_vs_usage'), 'a decimal point lost in a winter total flags');
  assert(has(run(setTotal('g2024-6', '636.40')), 'g2024-6', 'charge_vs_usage'), 'a decimal point lost in a summer total flags');
  assert(
    has(run(setTotal('g2024-6', '594.60', '590.00')), 'g2024-6', 'charge_vs_usage'),
    'a customer charge that was read ten times too high does not explain its own total',
  );
}

// ── 4 same calendar month ──
console.log('=== 4. same calendar month ===');
{
  const scale = (id, factor) => (bills) => {
    const b = find({ bills }, id);
    const th = Math.round(+b.therms * factor);
    b.therms = String(th);
    b.gasCharge = String(th);
    b.totalCost = (th + 23.33).toFixed(2);
    b.thermCost = b.totalCost;
    b.endRead = String(+b.startRead + th);
    b.readDifference = String(th);
  };
  const jan = (years, factor) => run(gasMeter(years, scale('g' + years[years.length - 1] + '-1', factor)));
  assert(
    !has(jan([2022, 2023, 2024], 1.6), 'g2024-1', 'usage_vs_same_month'),
    '+60 percent January with 2 other years: no flag',
  );
  const s5 = jan([2022, 2023, 2024], 5);
  assert(has(s5, 'g2024-1', 'usage_vs_same_month'), '5x with 2 other years: flag');
  const msg = s5.perBill['g2024-1'].find((f) => f.rule === 'usage_vs_same_month').message;
  assert(
    /Jan 2024 therms 1,500/.test(msg) &&
      /other Januarys/.test(msg) &&
      /2022: 300 in 32 days, 2023: 300 in 32 days/.test(msg),
    'message names the bill and the compared years: ' + msg,
  );
  assert(!has(jan([2023, 2024], 5), 'g2024-1', 'usage_vs_same_month'), '5x with only 1 other year: no flag');
  assert(has(jan([2023, 2024], 9), 'g2024-1', 'usage_vs_same_month'), '9x with 1 other year: flag');
  assert(!has(jan([2024], 9), 'g2024-1', 'usage_vs_same_month'), 'no other year: no flag');
  // dead month: July 25 -> 250 is 10x but under 10 percent of the 90th percentile daily use
  assert(
    !has(run(gasMeter([2022, 2023, 2024], scale('g2024-7', 0.04))), 'g2024-7', 'usage_vs_same_month'),
    'dead summer month: no flag',
  );
  // a peer with a billing error is not used: 2022 January has a wrong cost column
  const peer = gasMeter([2021, 2022, 2023, 2024], (bills) => {
    scale('g2024-1', 5)(bills);
    const p = find({ bills }, 'g2022-1');
    p.thermCost = '9999.00';
  });
  const ps = run(peer);
  assert(has(ps, 'g2022-1', 'cost_field_mismatch'), 'fixture: the 2022 peer carries a billing error');
  assert(has(ps, 'g2024-1', 'usage_vs_same_month'), 'still flagged against the two clean peers');
  assert(
    !/2022:/.test(ps.perBill['g2024-1'].find((f) => f.rule === 'usage_vs_same_month').message),
    'the peer with a billing error is not named as a comparison',
  );
}

// ── 5 month rule ──
console.log('=== 5. month comes from normMonth ===');
{
  const bills = [];
  const days = (y, m) => d(y, m, 15);
  for (const y of [2023, 2024, 2025])
    for (let m = 1; m <= 12; m++) {
      const [ny, nm] = nextMonth(y, m);
      const th = SHAPE[m - 1];
      bills.push({
        id: 'p' + y + m,
        start: days(y, m),
        end: days(ny, nm),
        therms: String(th),
        totalCost: String(th + 23.33),
        gasCharge: String(th),
        customerCharge: '23.33',
        fuelAdjustment: '0',
      });
    }
  const meter = { id: 'm15', commodity: 'Gas', bills };
  const sorted = bills.slice();
  const chain = sorted.map((b) => ctx.billMonth(b, sorted));
  const target = bills.find((b) => b.id === 'p20259');
  target.therms = String(5000);
  target.gasCharge = '5000';
  target.totalCost = '5023.33';
  const s = ctx.computeMeterFlagSummary(meter, null);
  const f = (s.perBill.p20259 || []).find((x) => x.rule === 'usage_vs_same_month');
  const ym = ctx.billMonth(target, sorted);
  const label =
    ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+ym.slice(5) - 1] +
    ' ' +
    ym.slice(0, 4);
  assert(
    !!f && f.message.startsWith(label),
    'the flag names the normMonth month (' + label + '): ' + (f && f.message.slice(0, 30)),
  );
  assert(chain[0] === '2023-01', '15th-to-15th bills: first bill is January (' + chain[0] + ')');
}

// ── 6 billing errors ──
console.log('=== 6. billing errors ===');
{
  const m1 = gasMeter([2023, 2024], (bills) => {
    const b = find({ bills }, 'g2024-3');
    b.start = '';
    b.end = '';
  });
  const s1 = run(m1);
  assert(
    rulesOf(s1, 'g2024-3').filter((r) => r === 'dates_missing').length === 1,
    'blank start and end: ONE dates_missing flag',
  );

  // a missing billing period is NOT a data warning: no flag at any gap size (the Bills table gap row shows it)
  const gapMeter = (gap) =>
    gasMeter([2023, 2024], (bills) => {
      const b = find({ bills }, 'g2024-4');
      const dt = new Date(b.start + 'T12:00:00');
      dt.setDate(dt.getDate() + gap);
      b.start = dt.toISOString().slice(0, 10);
    });
  assert(!anyRule(run(gapMeter(3)), 'period_gap'), 'gap of 3 days: no flag');
  const g4 = run(gapMeter(4));
  assert(!anyRule(g4, 'period_gap') && !has(g4, 'g2024-4', 'period_gap'), 'gap of 4 days: still no flag (a gap is not a data warning)');
  assert(!anyRule(run(gapMeter(40)), 'period_gap'), 'gap of 40 days: no flag');
  // overlap: 3 days no flag, 4 days flag
  const ovMeter = (n) =>
    gasMeter([2023, 2024], (bills) => {
      const b = find({ bills }, 'g2024-4');
      const dt = new Date(b.start + 'T12:00:00');
      dt.setDate(dt.getDate() - n);
      b.start = dt.toISOString().slice(0, 10);
    });
  assert(!anyRule(run(ovMeter(3)), 'period_overlap'), 'overlap of 3 days: no flag');
  assert(has(run(ovMeter(4)), 'g2024-4', 'period_overlap'), 'overlap of 4 days: flag on the later bill');
  assert(!has(run(ovMeter(4)), 'g2024-3', 'period_overlap'), 'overlap is flagged once, not on both bills');
  // duplicate
  const dup = gasMeter([2023, 2024], (bills) => bills.push({ ...find({ bills }, 'g2024-5'), id: 'dupe' }));
  assert(
    has(run(dup), 'dupe', 'duplicate_bill') || has(run(dup), 'g2024-5', 'duplicate_bill'),
    'same dates: duplicate_bill',
  );
  // propane: one delivery per bill, no gap or overlap check
  const prop = {
    id: 'mp',
    commodity: 'Propane',
    bills: [
      { id: 'p1', start: '2024-01-01', end: '2024-01-02', gallonsDelivered: '100', totalCost: '300' },
      { id: 'p2', start: '2024-03-01', end: '2024-03-02', gallonsDelivered: '100', totalCost: '300' },
      { id: 'p3', start: '2024-03-01', end: '2024-03-02', gallonsDelivered: '100', totalCost: '301' },
    ],
  };
  const ps = run(prop);
  assert(
    !anyRule(ps, 'period_gap') && !anyRule(ps, 'period_overlap') && !anyRule(ps, 'duplicate_bill'),
    'propane skips gap, overlap and duplicate checks',
  );
  // charge parts vs total
  const cs = (diff) =>
    run(
      gasMeter([2023, 2024], (bills) => {
        const b = find({ bills }, 'g2024-2');
        b.totalCost = (+b.totalCost + diff).toFixed(2);
        b.thermCost = b.totalCost;
      }),
    );
  assert(!anyRule(cs(0.1), 'charge_sum_mismatch'), 'parts differ from total by $0.10: no flag');
  assert(has(cs(0.5), 'g2024-2', 'charge_sum_mismatch'), 'parts differ from total by $0.50: flag');
  // a water or sewer bill adds up with the debt payment and the franchise fee it prints
  const lineSum = (bill, commodity) => ctx._bfComponents(bill, commodity).sum;
  assert(Math.abs(lineSum({ waterCharge: '100.00', waterProtectionFee: '0.50', waterDebtPayment: '5.00', waterFranchiseFee: '6.30' }, 'Water') - 111.8) < 1e-9, 'water: charge + protection fee + debt payment + franchise fee');
  assert(Math.abs(lineSum({ sewerCharge: '50.00', sewerFranchiseFee: '3.00' }, 'Sewer') - 53) < 1e-9, 'sewer: charge + franchise fee');
  assert(lineSum({ waterCharge: '100.00' }, 'Water') === 100, 'water with no fee lines: the charge only');
  // gas cost column: $16,716.39 vs parts giving $4,104.33
  const cc = run(
    gasMeter([2023, 2024], (bills) => {
      const b = find({ bills }, 'g2024-11');
      b.gasCharge = '4080.99';
      b.customerCharge = '23.34';
      b.totalCost = '4104.33';
      b.thermCost = '16716.39';
    }),
  );
  const ccf = (cc.perBill['g2024-11'] || []).find((f) => f.rule === 'cost_field_mismatch');
  assert(
    !!ccf && /\$16,716\.39/.test(ccf.message) && /\$4,104\.33/.test(ccf.message),
    'gas cost column $16,716.39 vs total $4,104.33: flagged with both numbers',
  );
  // electric: Meter1 + Meter2 reads x multipliers
  const elec = (kwh) => ({
    id: 'me',
    commodity: 'Electric',
    bills: [
      {
        id: 'e1',
        start: '2024-01-01',
        end: '2024-02-01',
        kwh: String(kwh),
        totalCost: '500',
        Meter1_ReadDiff: '100',
        Meter1_Multiplier: '10',
        Meter2_ReadDiff: '50',
        Meter2_Multiplier: '10',
      },
    ],
  });
  assert(!anyRule(run(elec(1500)), 'read_usage_mismatch'), 'electric: Meter1 + Meter2 = 1500 kWh: no flag');
  assert(anyRule(run(elec(1000)), 'read_usage_mismatch'), 'electric: kWh 1000 vs 1500 from reads: flag');
  // continuity both directions and rollback
  const cont = (sr) =>
    run({
      id: 'mc',
      commodity: 'Electric',
      bills: [
        {
          id: 'c1',
          start: '2024-01-01',
          end: '2024-02-01',
          kwh: '100',
          totalCost: '10',
          startRead: '1000',
          endRead: '1100',
          readDifference: '100',
          meterMultiplier: '1',
        },
        {
          id: 'c2',
          start: '2024-02-01',
          end: '2024-03-01',
          kwh: '100',
          totalCost: '10',
          startRead: String(sr),
          endRead: String(sr + 100),
          readDifference: '100',
          meterMultiplier: '1',
        },
      ],
    });
  assert(!anyRule(cont(1100), 'read_continuity'), 'reads chain: no flag');
  assert(anyRule(cont(1200), 'read_continuity'), 'start read 100 off the previous end read: flag');
  const roll = run({
    id: 'mr',
    commodity: 'Electric',
    bills: [
      {
        id: 'r1',
        start: '2024-01-01',
        end: '2024-02-01',
        kwh: '100',
        totalCost: '10',
        startRead: '1100',
        endRead: '1000',
        readDifference: '-100',
        meterMultiplier: '1',
      },
    ],
  });
  assert(anyRule(roll, 'read_rollback'), 'read goes backwards: read_rollback');
}

// ── 7 summary ──
console.log('=== 7. summary ===');
{
  const m = gasMeter([2023, 2024], (bills) => {
    const b = find({ bills }, 'g2024-11');
    b.thermCost = '9999.00'; // legacy gas cost copy matches nothing
    b.numberOfDays = '40'; // dates span 30 days
  });
  const s = run(m);
  // days_mismatch and cost_field_mismatch are not counted types (BILL_COUNTED_FLAG_RULES): the bill has 2+ flags of its
  // own, and none is counted.
  assert(
    s.flaggedBills === 0 && s.flagCount === 0 && s.perBill['g2024-11'].length >= 2,
    'a bill with only uncounted flags keeps them in perBill and counts 0: ' + s.flaggedBills + '/' + s.flagCount,
  );
  {
    const mc = gasMeter([2023, 2024], (bills) => {
      find({ bills }, 'g2024-11').totalCost = '9999.00'; // parts no longer add to the total: a counted type
    });
    const sc = run(mc);
    assert(
      sc.flaggedBills === 1 && sc.flagCount >= 1 && sc.countedPerBill['g2024-11'].every((f) => require('vm').runInContext('BILL_COUNTED_FLAG_RULES', ctx).includes(f.rule)),
      'a counted flag counts 1 bill: ' + sc.flaggedBills + '/' + sc.flagCount,
    );
    assert(
      ctx.billFlagHoverText({ flaggedBills: 1 }) === '1 bill with a problem that changes usage, cost or dates' &&
        ctx.billFlagHoverText({ flaggedBills: 3 }) === '3 bills with problems that change usage, cost or dates',
      'hover text: ' + ctx.billFlagHoverText({ flaggedBills: 3 }),
    );
  }
  // dismissing one rule leaves the other flags on the same field
  const before = s.perBill['g2024-11'].length;
  find(m, 'g2024-11')._flags = [{ id: 'days_mismatch', dismissed: true }];
  const s2 = run(m);
  assert(
    s2.perBill['g2024-11'].length === before - 1 &&
      !has(s2, 'g2024-11', 'days_mismatch') &&
      has(s2, 'g2024-11', 'cost_field_mismatch'),
    'dismissing one rule removes only that flag',
  );
  find(m, 'g2024-11')._flags = s.perBill['g2024-11'].map((f) => ({ id: f.dismissId, dismissed: true }));
  assert(run(m).flaggedBills === 0, 'all flags dismissed: bill no longer counts');
  // every message states a threshold or compared value, no jargon
  const all = Object.values(s.perBill).flat();
  assert(
    all.every((f) => f.message && /\d/.test(f.message) && f.rule && f.dismissId && f.label && f.severity),
    'every flag has a message with numbers, a rule, a label and a severity',
  );
  assert(
    all.every((f) => !/median|trailing|avg|z-score/i.test(f.message)),
    'no jargon words in messages',
  );
  // building summary = sum of meters
  const bld = { id: 'b1', meters: [gasMeter([2023, 2024]), m] };
  find(m, 'g2024-11')._flags = [];
  const sNow = run(m);
  const bs = ctx.computeBuildingFlagSummary(bld);
  assert(
    bs.flaggedBills === sNow.flaggedBills && bs.flagCount === sNow.flagCount,
    'building summary equals the sum of its meters',
  );
  // a stale stored facilities-kW entry gives no flag: facilities kW changes no cost (synthetic data)
  const fk = {
    id: 'mk',
    commodity: 'Electric',
    bills: [
      {
        id: 'k1',
        start: '2024-01-01',
        end: '2024-02-01',
        kwh: '100',
        totalCost: '10',
        facKW: 411.84,
        _flags: [{ id: 'facKWMissing_warn', label: 'Facilities kW is missing.', dismissed: false }],
      },
    ],
  };
  assert(run(fk).flaggedBills === 0, 'stale facKWMissing_warn entry with facKW filled: no counted flag');
  assert(!(run(fk).perBill.k1 || []).some((f) => f.rule === 'fac_kw_missing'), 'no fac_kw_missing flag at all');
  fk.bills[0].facKW = null;
  assert(run(fk).flaggedBills === 0, 'blank facKW with a stored entry: still no counted flag');
  // a gas bill with blank usage and a read difference: the message holds no read-difference number
  const gas = {
    id: 'mg',
    commodity: 'Gas',
    bills: [{ id: 'g1', start: '2025-07-01', end: '2025-08-01', therms: '', readDifference: '9021', totalCost: '100' }],
  };
  const gf = (run(gas).perBill.g1 || []).filter((f) => f.rule === 'usage_missing');
  assert(gf.length > 0, 'gas blank usage with a read difference is flagged');
  gf.forEach((f) => assert(!/9,?021/.test(f.message + (f.evidence || '')), 'message has no read-difference number: ' + f.message));
  // stale stored flags from the old engine are ignored
  fk.bills[0]._flags = [{ id: 'therms_warn', label: 'old', dismissed: false }];
  assert(run(fk).flaggedBills === 0, 'old stored flags are not read');
}

// ── 8 the Bills tab puts message text (with dollar amounts) into the row title ──
console.log('=== 8. dollar amounts in a row title ===');
{
  const ud = require('fs').readFileSync(require('path').join(__dirname, '..', 'app/utility-data.js'), 'utf8');
  assert(
    !/'\$1 title="' \+ _flagTitle/.test(ud) && !/'\$1 class="bill-flagged" title="' \+ _flagTitle/.test(ud),
    'row title is inserted with a function replacer (a "$1" in a message must not be read as a group)',
  );
}

// -- 9 usage vs usage charge (water and sewer, each bill's own rate = its usage charge / usage, getStoredRate) --
console.log('=== 9. usage does not match charge ===');
{
  const sewer = (mut) => {
    const bills = [];
    for (let i = 0; i < 12; i++) {
      const m = i + 1;
      const gal = 100000 + i * 1300; // every charge is unique: no bill is a flat or minimum charge
      bills.push({
        id: 's' + i,
        start: d(2024, m, 1),
        end: m === 12 ? d(2025, 1, 1) : d(2024, m + 1, 1),
        sewerUsage: String(gal),
        sewerCharge: (gal * 0.01).toFixed(2),
        totalCost: (gal * 0.01).toFixed(2),
      });
    }
    if (mut) mut(bills);
    return { id: 'ms', commodity: 'Sewer', bills };
  };
  const setCharge = (id, factor) => (bills) => {
    const b = bills.find((x) => x.id === id);
    b.sewerCharge = (+b.sewerCharge * factor).toFixed(2);
    b.totalCost = b.sewerCharge;
  };
  assert(!anyRule(run(sewer()), 'usage_charge_mismatch'), 'clean sewer meter: no flag');
  assert(
    !anyRule(run(sewer(setCharge('s4', 1.5))), 'usage_charge_mismatch'),
    'rate 1.5x the usual: normal rate change, no flag',
  );
  const hi = run(sewer(setCharge('s4', 2.3)));
  assert(has(hi, 's4', 'usage_charge_mismatch'), 'charge 2.3x what the usage costs: flag');
  const hiMsg = hi.perBill.s4.find((f) => f.rule === 'usage_charge_mismatch').message;
  assert(/^Charge \$2,419\.60 is 2\.3x higher than usage implies \(about \$[\d,.]+\)$/.test(hiMsg), 'terse message: ' + hiMsg);
  assert(
    /Charge \$2,419\.60 is 2\.3x higher/.test(hiMsg),
    "message shows the bill's own sewer charge (105,200 gal x 0.01 x 2.3 = $2,419.60), not a rate x usage product",
  );
  assert(
    has(run(sewer(setCharge('s4', 0.4))), 's4', 'usage_charge_mismatch'),
    'charge 2.5x lower than the usage costs: flag',
  );
  // a tiny bill carrying fixed fees is not tested
  const tiny = run(
    sewer((bills) => Object.assign(bills[5], { sewerUsage: '300', sewerCharge: '30.00', totalCost: '30.00' })),
  );
  assert(!has(tiny, 's5', 'usage_charge_mismatch'), 'tiny usage with fixed fees: not tested');
  // the stored rate field is never read: a stale totalSewerRate on a correct bill gives no flag (Site H Sewer 2026-03-15)
  const stale = run(sewer((bills) => bills.forEach((b) => (b.totalSewerRate = b.id === 's4' ? '0.99407' : '0.01'))));
  assert(!anyRule(stale, 'usage_charge_mismatch'), 'stale stored totalSewerRate (99x) on a correct bill: no flag');
  // and a wrong bill still flags when its stored rate looks normal
  const staleOk = run(
    sewer((bills) => {
      setCharge('s4', 2.3)(bills);
      bills.forEach((b) => (b.totalSewerRate = '0.01'));
    }),
  );
  assert(has(staleOk, 's4', 'usage_charge_mismatch'), 'wrong charge with a normal-looking stored rate: flag');
  // flat charge: the same sewer charge to the cent on 3 or more bills (Site H Sewer $695.85 x 9) is not a $ per gallon
  const flat = run(
    sewer((bills) =>
      [6, 7, 8, 9, 10, 11].forEach((i) => {
        bills[i].sewerCharge = '695.85';
        bills[i].totalCost = '695.85';
        bills[i].sewerUsage = String(12400 + i * 20000);
      }),
    ),
  );
  assert(
    !anyRule(flat, 'usage_charge_mismatch'),
    'flat charge on 6 bills with gallons from 132,400 to 232,400: those bills are not tested',
  );
  // but a wrong bill on the same meter still flags against the rest (Site H Sewer 2024-07-15)
  const flatPlus = run(
    sewer((bills) => {
      [6, 7, 8, 9, 10, 11].forEach((i) => {
        bills[i].sewerCharge = '695.85';
        bills[i].totalCost = '695.85';
        bills[i].sewerUsage = String(12400 + i * 20000);
      });
      setCharge('s2', 0.4)(bills);
    }),
  );
  assert(
    has(flatPlus, 's2', 'usage_charge_mismatch') && !has(flatPlus, 's8', 'usage_charge_mismatch'),
    'a 2.5x-low bill on a meter with flat bills: flagged; the flat bills are not',
  );
  // a minimum charge repeated on small bills (Maintenance Sewer $27.00 x 8) does not stop the test of the other bills
  const minimum = run(
    sewer((bills) => {
      [0, 1, 2, 3].forEach((i) => {
        bills[i].sewerCharge = '27.00';
        bills[i].totalCost = '27.00';
        bills[i].sewerUsage = String(60000 + i * 1000);
      });
      setCharge('s9', 0.4)(bills);
    }),
  );
  assert(
    has(minimum, 's9', 'usage_charge_mismatch') && !has(minimum, 's1', 'usage_charge_mismatch'),
    'minimum-charge bills are skipped; the 2.5x-low bill on the same meter is flagged',
  );
  // only 2 repeats of one charge: those bills are tested like any other
  const two = run(
    sewer((bills) => {
      [6, 7].forEach((i) => {
        bills[i].sewerCharge = '400.00';
        bills[i].totalCost = '400.00';
      });
    }),
  );
  assert(
    has(two, 's6', 'usage_charge_mismatch') && has(two, 's7', 'usage_charge_mismatch'),
    'a charge repeated on only 2 bills is still tested (both are 2.7x low)',
  );
  // electric and gas keep the 3x charge rule only
  assert(
    !anyRule(run(gasMeter([2023, 2024], setCharge2())), 'usage_charge_mismatch'),
    'gas is not tested by this rule',
  );
  function setCharge2() {
    return (bills) => {
      const b = find({ bills }, 'g2024-1');
      b.gasCharge = '600';
      b.totalCost = '623.33';
      b.thermCost = '623.33';
    };
  }
}

// -- 10 plain banner line (one function for the banner and the row hover; rule sentences live in BILL_FLAG_RULES) --
console.log('=== 10. plain bill line ===');
{
  const m = gasMeter([2023, 2024], (bills) => {
    bills.unshift({ id: 'blank1', start: '', end: '', gasCharge: '7398.79', naturalGasTherms: '', totalCost: '7398.79' });
  });
  const sm = run(m);
  const fl = sm.perBill['blank1'] || [];
  const line = ctx.billFlagLine(ctx.billFlagLabel(find(m, 'blank1'), m.bills, 0), fl);
  assert(
    line === 'Bill 1: Missing start and end dates; Missing therms',
    'no-date blank-usage line: ' + line,
  );
  assert(!/Flag |Every bill|—|\|/.test(line), 'line has no rule sentence, dash label or bar');
  const other = ctx.billFlagLine('Jan 2024', [
    { rule: 'cost_missing', message: 'Missing total cost' },
    { rule: 'usage_negative', message: 'Negative therms (-5)' },
  ]);
  assert(
    other === 'Jan 2024: Missing total cost; Negative therms (-5)',
    'several reasons, one line: ' + other,
  );
  const allMsgs = Object.values(sm.perBill).flat().map((f) => f.message);
  assert(!allMsgs.some((t) => /Flag (at|when|under)|Every bill needs/.test(t)), 'no flag message carries a rule sentence');
  const rules = require('vm').runInContext('BILL_FLAG_RULES', ctx);
  assert(Object.values(rules).every((r) => typeof r.rule === 'string' && r.rule.length > 10), 'every rule has its developer sentence');
}

// -- 11 plausibility holds (computeBillPlausibility): reads, decimals, fixed range, history; all side by side --
console.log('=== 11. plausibility holds ===');
{
  const plaus = (bill, hist) => ctx.computeBillPlausibility(bill, hist || []);
  const checks = (fl) => fl.map((f) => f.check);
  // History: 12 monthly saved water bills, 40,000 gal, $0.01 a gal, a flat $4 stormwater, a 20 dollar customer charge.
  const hist = [];
  for (let m = 1; m <= 12; m++)
    hist.push({ id: 'h' + m, commodity: 'Water', start: d(2025, m, 1), end: d(2025, m, 28), waterUsage: String(40000 + m * 100), waterCharge: String(400 + m), totalCost: String(404 + m), stormWaterCharge: '4.00', customerCharge: '20.00' });
  const good = { Commodity: 'Water', BillingPeriodStart: '1/1/2026', BillingPeriodEnd: '1/28/2026', StartRead: 6848600, EndRead: 6871200, WaterUsage: 61890, WaterCharge: 574.66, TotalCurrentCharges: '578.62',
    _meterReads: [{ start: 6848600, end: 6871200, usage: 22600 }, { start: 6837650, end: 6876940, usage: 39290 }] };
  assert(plaus(good).length === 0, 'a correct two-meter bill is not flagged without history: ' + JSON.stringify(plaus(good)));
  assert(plaus(good, hist.map((h) => ({ ...h, waterUsage: '60000', waterCharge: '560', totalCost: '565' }))).length === 0, 'a correct bill is not flagged against matching history');
  // the real defect: usage 6,899,533.16235 for two meters of 22,600 and 39,290
  const bug = { ...good, WaterUsage: 6899533.16235, _meterReads: [{ start: 6848600, end: 6871200, usage: 22600 }, { start: 6837650, end: 6876940, usage: 6876933.16235 }] };
  const bf = plaus(bug);
  assert(checks(bf).includes('reads') && checks(bf).includes('decimals') && checks(bf).includes('range'), 'the 6.9 million gallon bill fires reads, decimals and range with no history: ' + checks(bf));
  assert(/Meter 2: usage 6,876,933.16235 gal does not equal end read 6,876,940 - start read 6,837,650 = 39,290 gal/.test(bf.find((f) => f.check === 'reads').text), 'the reads flag names the values: ' + bf[0].text);
  assert(checks(plaus(bug, hist)).includes('history rate') && checks(plaus(bug, hist)).includes('history usage'), 'with history the rate and usage checks fire too');
  const rateText = plaus(bug, hist).find((f) => f.check === 'history rate').text;
  assert(/Rate \$0\.0000\d*\/gal; last 12 bills median \$0\.01\d*\/gal/.test(rateText), 'history rate text names both rates: ' + rateText);
  // reads: one meter, usage not end - start; the bill sum
  assert(checks(plaus({ ...good, _meterReads: undefined, StartRead: 100, EndRead: 1100, WaterUsage: 5000, WaterCharge: 50, TotalCurrentCharges: '50' })).includes('reads'), 'single meter usage != end - start fires reads');
  assert(checks(plaus({ ...good, WaterUsage: 61000 })).join() === 'reads', 'bill usage != sum of its meters fires reads only');
  assert(plaus({ ...good, _meterReads: undefined, StartRead: 100, EndRead: 1100, WaterUsage: 1000, WaterCharge: 12, TotalCurrentCharges: '12' }).length === 0, 'single meter with end - start = usage is clean');
  assert(checks(plaus({ ...good, WaterUsage: 22600, _meterReads: [{ start: 6848600, end: 6871200, usage: 22600 }, { start: null, end: null, usage: 0 }] })).join() === 'reads', 'a second meter whose reads were not read fires reads');
  assert(checks(plaus({ Commodity: 'Water', WaterUsage: 0, WaterCharge: 40, TotalCurrentCharges: '40' })).includes('reads'), 'a water charge with usage 0 and no reads fires reads');
  assert(plaus({ Commodity: 'Water', StartRead: 1, EndRead: 1, WaterUsage: 0, WaterCharge: 27.56, TotalCurrentCharges: '27.56' }).length === 0, 'a real zero-usage meter (reads equal) is clean');
  // decimals
  assert(checks(plaus({ ...good, _meterReads: undefined, StartRead: 100, EndRead: 1100.5, WaterUsage: 1000.5, WaterCharge: 12, TotalCurrentCharges: '12' })).includes('decimals'), 'a water read with a decimal fires decimals');
  assert(plaus({ Commodity: 'Gas', NaturalGasTherms: 901.01, GasCharge: 719, StartRead: 16385, EndRead: 17271, TotalCurrentCharges: '740' }).length === 0, 'gas therms with 2 decimals and read ratio 1.02 is clean');
  assert(checks(plaus({ Commodity: 'Gas', NaturalGasTherms: 901.0123456, GasCharge: 719, TotalCurrentCharges: '740' })).includes('decimals'), 'gas therms with 7 decimals fires decimals');
  assert(checks(plaus({ Commodity: 'Gas', NaturalGasTherms: 9010, GasCharge: 719, StartRead: 16385, EndRead: 17271, TotalCurrentCharges: '740' })).includes('reads'), 'gas therms 10x the read difference fires reads');
  assert(checks(plaus({ Commodity: 'Electric', kWhConsumed: 5000, StartRead: 100, EndRead: 200, MeterMultiplier: 10, EnergyOnPeakCharge: 500, TotalCurrentCharges: '500' })).includes('reads'), 'electric kWh != (end - start) x multiplier fires reads');
  assert(plaus({ Commodity: 'Electric', kWhConsumed: 1000, StartRead: 100, EndRead: 200, MeterMultiplier: 10, EnergyOnPeakCharge: 100, TotalCurrentCharges: '100' }).length === 0, 'electric with the multiplier proven is clean');
  // fixed range, always: water $/gal, sewer, gas, electric, stormwater
  assert(checks(plaus({ Commodity: 'Water', WaterUsage: 1000, WaterCharge: 0.05, TotalCurrentCharges: '0.05' })).includes('range'), 'water rate far under the sane range fires range');
  assert(checks(plaus({ Commodity: 'Sewer', SewerUsage: 10, SewerCharge: 900, TotalCurrentCharges: '900' })).includes('range'), 'sewer rate far over the sane range fires range');
  assert(checks(plaus({ Commodity: 'Gas', NaturalGasTherms: 100, GasCharge: 5000, TotalCurrentCharges: '5000' })).includes('range'), 'gas rate over the sane range fires range');
  assert(checks(plaus({ Commodity: 'Electric', kWhConsumed: 100, EnergyOnPeakCharge: 3000, TotalCurrentCharges: '3000' })).includes('range'), 'electric rate over the sane range fires range');
  assert(checks(plaus({ Commodity: 'Stormwater', StormWaterCharge: 400, TotalCurrentCharges: '400' })).includes('range'), 'a 400 dollar stormwater fee fires range');
  assert(plaus({ Commodity: 'Stormwater', StormWaterCharge: 4, TotalCurrentCharges: '4' }).length === 0, 'a 4 dollar stormwater fee is clean');
  // history checks, each alone
  const histWith = (over) => hist.map((h) => ({ ...h, ...over }));
  const hb = { Commodity: 'Water', BillingPeriodStart: '6/1/2026', BillingPeriodEnd: '6/28/2026', WaterUsage: 40600, WaterCharge: 410, TotalCurrentCharges: '414' };
  assert(plaus(hb, hist).length === 0, 'a bill like its history is clean: ' + JSON.stringify(plaus(hb, hist)));
  assert(checks(plaus({ ...hb, WaterCharge: 41, TotalCurrentCharges: '45' }, hist)).includes('history rate'), 'rate 10x under history fires history rate');
  assert(checks(plaus({ ...hb, WaterUsage: 406000, WaterCharge: 4100, TotalCurrentCharges: '4104' }, hist)).includes('history usage'), 'usage 10x over history fires history usage');
  assert(checks(plaus({ ...hb, WaterUsage: 4060, WaterCharge: 41, TotalCurrentCharges: '45' }, hist)).includes('history usage'), 'usage 10x under history fires history usage');
  assert(checks(plaus({ ...hb, TotalCurrentCharges: '1500' }, hist)).includes('history total'), 'a total over 3x history fires history total');
  assert(checks(plaus({ ...hb, TotalCurrentCharges: '100' }, hist)).includes('history total'), 'a total under 1/3 of history fires history total');
  assert(checks(plaus({ ...hb, StormWaterCharge: 9 }, hist)).includes('history fixed charge'), 'a fixed charge that changes by more than 50% fires history fixed charge');
  assert(!checks(plaus({ ...hb, StormWaterCharge: 5 }, hist)).includes('history fixed charge'), 'a fixed charge that changes by 25% is clean');
  assert(plaus({ Commodity: 'Stormwater', BillingPeriodStart: '6/1/2026', BillingPeriodEnd: '6/28/2026', StormWaterCharge: 4, TotalCurrentCharges: '4' }, hist.map((h) => ({ ...h, commodity: 'Stormwater', totalCost: '4.00', waterCharge: '', waterUsage: '' }))).length === 0, 'a stormwater fee equal to its history is clean');
  assert(checks(plaus({ Commodity: 'Stormwater', BillingPeriodStart: '6/1/2026', BillingPeriodEnd: '6/28/2026', StormWaterCharge: 9, TotalCurrentCharges: '9' }, hist.map((h) => ({ ...h, commodity: 'Stormwater', totalCost: '4.00', waterCharge: '', waterUsage: '' })))).includes('history fixed charge'), 'a stormwater fee that more than doubles fires history fixed charge');
  assert(plaus({ ...hb, WaterCharge: 41, TotalCurrentCharges: '45' }, hist.slice(0, 2)).filter((f) => /history/.test(f.check)).length === 0, 'fewer than 3 saved bills: no history check');
  // a flat charge repeated to the cent is not tested by rate
  const flat = hist.map((h) => ({ ...h, waterCharge: '700', totalCost: '700' }));
  assert(!checks(plaus({ ...hb, WaterUsage: 15000, WaterCharge: 700, TotalCurrentCharges: '700' }, flat)).includes('history rate'), 'a flat charge repeated on 3+ saved bills skips the rate check');
  // same calendar month is used for usage when it exists
  const season = [];
  for (const y of [2024, 2025]) for (let m = 1; m <= 12; m++) season.push({ id: 's' + y + m, commodity: 'Gas', start: d(y, m, 1), end: d(y, m, 28), therms: String(SHAPE[m - 1] * 10), gasCharge: String(SHAPE[m - 1] * 10), totalCost: String(SHAPE[m - 1] * 10 + 23.33) });
  assert(plaus({ Commodity: 'Gas', BillingPeriodStart: '7/1/2026', BillingPeriodEnd: '7/28/2026', NaturalGasTherms: 250, GasCharge: 250, TotalCurrentCharges: '273.33' }, season).length === 0, 'a July gas bill is judged against July, not the yearly median');
}

// -- 12 gas supplier bills, the gas read unit, the water-sewer pair (2026-12-22) --
console.log('=== 12. supplier bill, read unit, partner meter ===');
{
  const supplierRow = (id, over) => ({
    id,
    start: d(2027, 1, 1),
    end: d(2027, 2, 1),
    gasCharge: '300.00',
    totalCost: '300.00',
    ...over,
  });
  // a supplier bill (no reads, no customer charge) with a stored read difference of 0 and a real usage is not "read difference 0"
  const sup = gasMeter([2025, 2026], (bills) => bills.push(supplierRow('sup1', { therms: '450', readDifference: '0.0000' })));
  assert(!has(run(sup), 'sup1', 'read_usage_mismatch'), 'supplier bill with a stored read difference 0 and usage 450: no read mismatch');
  // the same numbers on a utility bill (it has reads and a customer charge) still flag
  const util = gasMeter([2025, 2026], (bills) =>
    bills.push(supplierRow('ut1', { therms: '450', readDifference: '0.0000', startRead: '5000', endRead: '5000', customerCharge: '23.33' })),
  );
  assert(has(run(util), 'ut1', 'read_usage_mismatch'), 'a utility bill with reads that did not move and usage 450 still flags');
  // a supplier bill with a gas charge, no usage and a stored 0 difference: the 0 proves nothing, usage is missing
  const supBlank = gasMeter([2025, 2026], (bills) => bills.push(supplierRow('sup2', { readDifference: '0.0000', totalCost: '400.00', gasCharge: '400.00' })));
  assert(has(run(supBlank), 'sup2', 'usage_missing'), 'supplier bill with a $400 gas charge, no usage, stored read difference 0: usage missing');
  // a utility bill whose reads did not move still proves its zero
  const zeroUtil = gasMeter([2025, 2026], (bills) =>
    bills.push(supplierRow('ut2', { readDifference: '0.0000', startRead: '5000', endRead: '5000', customerCharge: '23.33', totalCost: '23.33', gasCharge: '' })),
  );
  assert(!has(run(zeroUtil), 'ut2', 'usage_missing'), 'a utility bill with unmoved reads proves a zero use: not missing');

  // gas read unit: 6 bills read in MCF (10 therms a read unit), 6 read in therms; each is judged against its own unit
  const mixed = gasMeter([2025], (bills) =>
    bills.forEach((b, i) => {
      if (i < 6) {
        b._readsInMcf = true;
        b.readDifference = String(+b.therms / 10);
      }
    }),
  );
  const mixedSum = run(mixed);
  assert(!anyRule(mixedSum, 'read_usage_mismatch'), 'MCF and therms bills on one meter: no read mismatch: ' + JSON.stringify(mixedSum.perBill));
  // a real error still shows inside its own unit
  const wrong = gasMeter([2025], (bills) =>
    bills.forEach((b, i) => {
      if (i < 6) {
        b._readsInMcf = true;
        b.readDifference = String(+b.therms / 10);
      }
      if (i === 8) b.readDifference = '5'; // therms bill: 40 therms against 5 read units
    }),
  );
  assert(has(run(wrong), 'g2025-9', 'read_usage_mismatch'), 'a therms bill 8x off its own unit still flags');

  // water against sewer: the pair is the sewer meter of the same account, not the first sewer meter of the building
  const wBills = [];
  const sBillsA = [];
  const sBillsB = [];
  for (let i = 0; i < 6; i++) {
    const m = i + 1;
    const gal = 100000 + i * 1300;
    const dates = { start: d(2025, m, 1), end: d(2025, m + 1, 1) };
    wBills.push({ id: 'w' + i, ...dates, waterUsage: String(gal), waterCharge: (gal * 0.01).toFixed(2), totalCost: (gal * 0.01).toFixed(2) });
    sBillsA.push({ id: 'sa' + i, ...dates, sewerUsage: String(gal * 8), sewerCharge: (gal * 0.08).toFixed(2), totalCost: (gal * 0.08).toFixed(2) });
    sBillsB.push({ id: 'sb' + i, ...dates, sewerUsage: String(gal), sewerCharge: (gal * 0.01).toFixed(2), totalCost: (gal * 0.01).toFixed(2) });
  }
  const water = (acct) => ({ id: 'mw', commodity: 'Water', account: acct, bills: wBills });
  const sewerA = (acct) => ({ id: 'msa', commodity: 'Sewer', account: acct, bills: sBillsA });
  const sewerB = (acct) => ({ id: 'msb', commodity: 'Sewer', account: acct, bills: sBillsB });
  const parityOn = (meter, building) => anyRule(ctx.computeMeterFlagSummary(meter, building), 'water_sewer_parity');
  let bld = { meters: [sewerA('1000001'), sewerB('1000002'), water('1000002')] };
  assert(!parityOn(bld.meters[2], bld), 'water pairs with the sewer meter of its own account (second in the list): no mark');
  bld = { meters: [sewerA('1000001'), water('1000001'), sewerB('1000002')] };
  assert(parityOn(bld.meters[1], bld), 'water of the same account as a sewer meter that reads 8x: the mark stays');
  bld = { meters: [sewerA('1000001'), sewerB('1000002'), water('1000003')] };
  assert(!parityOn(bld.meters[2], bld), 'two sewer meters and no pair of the water meter: no mark');
  bld = { meters: [sewerA(''), sewerB(''), water('')] };
  assert(!parityOn(bld.meters[2], bld), 'two sewer meters with no account numbers and no same reads: no mark');
  bld = { meters: [sewerA('1000001'), water('1000001')] };
  assert(parityOn(bld.meters[1], bld), 'one sewer meter is the pair as before: the mark stays');
}

// meter_read_identity: two meters that run one after the other make a top pair of first start and last end
{
  const two = (m1, m2, top) => ({
    Meter1_StartRead: String(m1[0]), Meter1_EndRead: String(m1[1]),
    Meter2_StartRead: String(m2[0]), Meter2_EndRead: String(m2[1]),
    startRead: String(top[0]), endRead: String(top[1]),
  });
  const problems = (b) => ctx._bfMeterIdentityProblems(b).filter((t) => /top of the bill/.test(t)).length;
  assert(problems(two([100, 150], [150, 220], [100, 220])) === 0, 'meter change, meter 1 first: top = first start and last end, no flag');
  assert(problems(two([150, 220], [100, 150], [100, 220])) === 0, 'meter change, meter 2 first: no flag');
  assert(problems(two([100, 150], [150, 220], [100, 150])) === 0, 'top pair equals one meter pair: no flag (as before)');
  assert(problems(two([100, 150], [150, 220], [100, 300])) === 1, 'top end read that is no meter end read: flag stays');
  assert(problems(two([100, 150], [400, 450], [100, 450])) === 0 + 1, 'two meters that do not run one after the other: flag stays');
}

console.log('test-bill-flag-rules: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
