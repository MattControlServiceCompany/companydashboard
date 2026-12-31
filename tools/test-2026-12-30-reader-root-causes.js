/**
 * test-2026-12-30-reader-root-causes.js
 *
 * Root-cause fixes of the PDF bill reader (item 2ec9cb32). SYNTHETIC pages only: no client name, account, address or amount
 * from a real bill. Real functions from app/*.js and computations/*.js in a vm. Each test fails on the code before the fix.
 *   C3  a kWh Used that the printed meter rows prove is not replaced by a charge-line witness (single row and two rows);
 *       a garbled on-peak quantity is read from its decimals and its charge, not by subtraction
 *   C2  a 36-day City period whose dates chain to the earlier bill is not held; a period with no proof is;
 *       a name or address that differs across a batch is information, not a hold
 *   C8  the old City layout reads the water protection fee once (the new-layout crop block is not part of the old page)
 *   C6  a bill whose date row did not read keeps no dates (none copied from a neighbour) and is held
 *
 * Usage: node tools/test-2026-12-30-reader-root-causes.js   (expect "ALL PASSED"; BILL_ROOT=<tree> to run on another tree)
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = process.env.BILL_ROOT || path.join(__dirname, '..');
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
vm.runInContext('this.__rules = UTILITY_RULES; this.__verify = _postExtractionVerify; this.__gates = _applyExtractionGates; this.__plaus = computeBillPlausibility;', sb);
const ruleFor = (text) => sb.__rules.find((r) => r.detect(text));
const city = sb.__rules.find((r) => String(r.extract).includes('_extractOld')); // the City reader, found by its own function


let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('PASS ' + name);
  else {
    failures++;
    console.log('FAIL ' + name + (detail ? ' -- ' + detail : ''));
  }
}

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
const elecName = ruleFor(page({})).name; // the electric utility, found by its own page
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


const mkOld = (o) =>
  [
    'Cig of                                         ACCOUNT SUMMARY',
    'Service Address 100 SAMPLE DRIVE                    Account # ' + o.acct + '               Bill Date: ' + (o.billDate || '7/01/30'),
  ]
    .concat(o.noDates ? [] : [o.start + '              ' + o.end])
    .concat([
      'STORM WATER                                                                                                          4.00',
      'WATER PROTECTION FEE                                                 2050000       1950000  100000                    3.20',
      'WATER                                                                                                 2050000        1950000                                905.00',
    ].concat(o.second ? ['WATER                                                                                                 3000100        2900100                               100.00'] : []).concat([
      'Amount due on or before 7/10/30:                                                                $' + (o.second ? '1012.20' : '912.20'),
      'Amount due after 7/10/30:                                        $' + (o.second ? '1012.20' : '912.20'),
      'Online bill pay is now available at sampletown.example',
      'City of Sampletown   100 Sample St   DETACH AND RETURN THIS PORTION',
    ]))
    .join('\n') + (o.crop ? '\n\n%%LBG_CROP_FALLBACK%%\nWATER 3.20\n%%LBG_CROP_FALLBACK_END%%\n' : '');
const cityBills = (pages) => {
  const text = pages.map((p, i) => '%%PAGE_' + (i + 1) + '%%\n' + mkOld(p)).join('\n');
  const rule = city;
  const out = rule.extractAll.call(rule, text);
  return [].concat(out);
};
const hold = (b) => !!(b._manualReview || b._gateTripped);
const hasPeriodHold = (b) => (b._gateReasons || []).some((r) => /Billing period|billing period|period/.test(r));

(async () => {
  console.log('-- C3. a printed row that proves kWh Used is never replaced');
  // Charge lines print dollars rounded to the cent: EER, PTS and the ECA lines give 9,900 kWh, the printed row proves 10,000.
  const lowLines = page({ ecaFirstQty: '5,900.0000' })
    .replace('$90.00', '$88.50')
    .replace(/10,000\.0000 kWh at \$0\.00100 per kWh \.\.\.\.\.\.\.\.\.\.              \$10\.00/, '9,900.0000 kWh at $0.00100 per kWh ..........              $9.90')
    .replace(/10,000\.0000 kWh at \$0\.00100 per kWh \.\.\.\.\.\.\.\.\.\.            \$10\.00/, '9,900.0000 kWh at $0.00100 per kWh ..........            $9.90');
  let b = await pipeline(lowLines);
  check('C3a the row proves 10,000.0000: kWh Used stays, no witness repair', b.kWhConsumed === '10000.0000' && !b._auto_corrected_kWhConsumed, b.kWhConsumed + ' ' + JSON.stringify(b._auto_corrected_kWhConsumed));
  const proves = (() => { try { return vm.runInContext('_meterRowsProveKwh', sb); } catch (e) { return () => 'missing'; } })();
  const two = { _meterInfo: { type: 'meter_change', rows: 2 }, Meter1_StartRead: '20000.1000', Meter1_EndRead: '23000.3500', Meter1_ReadDiff: '3000.2500', Meter1_Multiplier: '1.0000', Meter1_kWh: '3000.2500', Meter2_StartRead: '5000.2000', Meter2_EndRead: '5600.4000', Meter2_ReadDiff: '600.2000', Meter2_Multiplier: '1.0000', Meter2_kWh: '600.2000' };
  check('C3b two meter rows, each proved, add to 3,600.4500: proved', proves(two, 3600.45) === true);
  check('C3c a row that does not prove (end - start != difference): not proved', proves(Object.assign({}, two, { Meter2_EndRead: '5600.4010' }), 3600.45) === false);
  check('C3d a sum that differs from the total: not proved', proves(two, 3600.1) === false);
  // On-peak quantity read "1,2334.5678" (printed 1,234.5678): the decimals and the charge give the whole number.
  const lines = sb.touResolveLines([
    { kind: 'on', charge: 61.73, rate: 0.05, qty: 12334.5678, qtyRaw: '1,2334.5678' },
    { kind: 'off', charge: 200, rate: 0.04, qty: 5000.1234, qtyRaw: '5,000.1234' },
  ], 6234.66, { provider: elecName, periodStartIso: '2030-01-05' });
  const on = lines && lines.lines.find((l) => l.kind === 'on');
  check('C3e on-peak 1,2334.5678 reads 1234.5678 from decimals and charge (no subtraction)', !!on && on.kwh === 1234.5678 && on.how === 'repaired-qty', JSON.stringify(on));
  {
    const bill = { kWhConsumed: '6234.6912' };
    sb.touApplyToBill(bill, lines.lines);
    bill._touLines = { recovered: lines.lines.filter((l) => l.how && l.how !== 'read').map((l) => l.prefix + ':' + l.how), count: 2 };
    bill._touTol = 0.0051;
    const h = sb.touHoldOf(bill, null);
    check('C3g a quantity read from its decimals and charge is HELD with its own text, never saved clean', typeof h === 'string' && /read from its 4 decimals/.test(h), String(h));
    bill._touLines.recovered = [];
    check('C3h the same lines with every quantity read as printed are not held', sb.touHoldOf(bill, null) === null, String(sb.touHoldOf(bill, null)));
  }
  const clean = sb.touResolveLines([{ kind: 'on', charge: 30, rate: 0.08, qty: 1000, qtyRaw: '1,000.0000' }, { kind: 'off', charge: 180, rate: 0.02, qty: 9000, qtyRaw: '9,000.0000' }], 10000, { provider: elecName, periodStartIso: '2030-01-05' });
  check('C3f a clean printed quantity with a rate that does not fit is kept as printed', clean.lines[0].kwh === 1000, JSON.stringify(clean.lines[0]));

  console.log('-- C2. holds name a printed fact');
  let cb = cityBills([
    { acct: '900001', start: '11/10/30', end: '12/15/30' },
    { acct: '900001', start: '12/15/30', end: '1/20/31' },
    { acct: '900002', start: '1/05/31', end: '2/10/31' },
  ]);
  const water = cb.filter((x) => x.Commodity === 'Water');
  check('C2a a 36-day period that starts on the end of the earlier bill is not held', !hasPeriodHold(water[1]), JSON.stringify(water[1]._gateReasons));
  check('C2b a 36-day period with no earlier bill to chain to is held', hasPeriodHold(water[2]), JSON.stringify(water[2]._gateReasons));
  check('C2c a 20-day period is held', (() => { const w = cityBills([{ acct: '900003', start: '1/05/31', end: '1/25/31' }]).filter((x) => x.Commodity === 'Water')[0]; return hasPeriodHold(w); })());
  const three = [0, 1, 2].map((i) => page({}).replace('SAMPLE DISTRICT', i === 2 ? 'SAMPLE DISTRICT NO 2' : 'SAMPLE DISTRICT').replace('04/10/2030', '0' + (i + 4) + '/10/2030').replace('03/05   04/03', '0' + (i + 3) + '/05   0' + (i + 4) + '/03').replace('service from 03/04/2030 to 04/02/2030', 'service from 0' + (i + 3) + '/04/2030 to 0' + (i + 4) + '/02/2030'));
  const rule3 = ruleFor(three[0]);
  const bills3 = [].concat(rule3.extractAll.call(rule3, three.map((t, i) => '%%PAGE_' + (i + 1) + '%%\n' + t).join('\n')));
  const ver3 = await sb.__verify(bills3, rule3.name, three.join('\n'));
  check('C2d three bills with different spellings of the name: none is held for that', ver3.bills.length >= 2 && ver3.bills.every((x) => !(x._gateReasons || []).some((r) => /disagrees across bills/.test(r))), JSON.stringify(ver3.bills.map((x) => x._gateReasons)));

  console.log('-- C1. the meter row proves itself or the bill is held');
  {
    // end read printed 20,010.1254; read as 20,060.1254 (a digit swap no repair rule corrects). end - start = 60.0000, the printed difference is 10.0000.
    const bad = await pipeline(page({ endRead: '20,060.1254' }));
    const held = (bad._gateReasons || []).some((r) => /Printed read difference does not match end minus start read/.test(r));
    check('C1a end - start differs from the printed difference and no repair fits: the bill is held and the reason names both', held && bad.EndRead === '20060.1254', JSON.stringify([bad.EndRead, bad._gateReasons]));
    const good = await pipeline(page());
    check('C1b a row that proves itself is not held for its reads', !(good._gateReasons || []).some((r) => /Printed (read difference|kWh) does not match/.test(r)), JSON.stringify(good._gateReasons));
  }

  console.log('-- C4. a summary page ("details on back") is no bill and is named');
  {
    const summary = (acct, p) => [
      elecName + '   For billing and service information : 555-0100',
      'Customer Name : SAMPLE DISTRICT                                  Page 1 of 2',
      'Account Number ' + acct + '                                   Billing Date: 12/09/2030',
      'Account Summary    For service from 11/04/2030 to 12/08/2030',
      'Previously Billed .......................   -$20.00',
      'Current Charges (details on back) ............   $600.00',
      'Due Upon Receipt ........................   $580.00',
    ].join('\n');
    const rule = ruleFor(summary('7000001'));
    const only = rule.extractAll.call(rule, '%%PAGE_1%%\n' + summary('7000001') + '\n%%PAGE_2%%\n' + summary('7000002'));
    check('C4a two summary pages and nothing else: no bill, both pages named', Array.isArray(only) && only.length === 0 && only._unmatchedPages && only._unmatchedPages.length === 2 && only._unmatchedPages[1].pageNums[0] === 2, JSON.stringify([only.length, only._unmatchedPages]));
    const mixed = rule.extractAll.call(rule, '%%PAGE_1%%\n' + summary('7000001') + '\n%%PAGE_2%%\n' + page({}));
    check('C4b a summary page and a detail page: one bill from the detail page, the summary page named', mixed.length === 1 && mixed[0].kWhConsumed === '10000.0000' && mixed._unmatchedPages && mixed._unmatchedPages.length === 1, JSON.stringify([mixed.length, mixed._unmatchedPages && mixed._unmatchedPages.length]));
  }

  console.log('-- C4c. no meter row on the page: the kWh is held unless two self-verified charge lines print it');
  {
    const noRow = page({}).split('\n').slice(0, -3).join('\n');
    const noLines = noRow.split('\n').filter((l) => !/EER Chg|PTS Chg|ECA Chg|10,000\.0000 kWh at|4,000\.0000 kWh at|6,000\.0000 kWh at/.test(l)).join('\n');
    const t = await pipeline(noLines);
    check('C4c kWh with no meter row and no proving charge line: held, reason says no meter row', !t.StartRead && (t._gateReasons || []).some((r) => /No meter row/.test(r)), JSON.stringify([t.kWhConsumed, t._gateReasons]));
    const proved = await pipeline(noRow);
    check('C4e EER and PTS lines (self-verified) print the same kWh: not held for the missing row', !(proved._gateReasons || []).some((r) => /No meter row/.test(r)), JSON.stringify([proved.kWhConsumed, proved._gateReasons]));
    const ok = await pipeline(page({}));
    check('C4d a page with its meter row is not held for that', !(ok._gateReasons || []).some((r) => /No meter row/.test(r)));
  }

  console.log('-- C7. KW Used, RKVA and the account number');
  {
    const noLines = page({}).split('\n').filter((l) => !/Demand Chg|Facilities Chg|TDC Chg|kW at/.test(l)).join('\n');
    const t = await pipeline(noLines);
    check('C7a KW Used read from the meter row alone (no charge line prints a kW): held, ActualKW named', (t._gateReasons || []).some((r) => /KW Used .* meter row alone/.test(r)), JSON.stringify([t.ActualKW, t.BilledKW, t._gateReasons]));
    const nd = await pipeline(noLines.replace('2MGSE', '2SGSE'));
    check('C7f a rate with no demand charge (2SGSE): KW Used is not held for missing kW lines', !(nd._gateReasons || []).some((r) => /meter row alone/.test(r)), JSON.stringify([nd.RateSchedule, nd._gateReasons]));
    const g = await pipeline(page({}));
    check('C7b a page whose charge lines print the kW: KW Used is not held for that', !(g._gateReasons || []).some((r) => /meter row alone/.test(r)), JSON.stringify(g._gateReasons));
    check('C7c RKVA Used alone never holds a bill', !(g._gateReasons || []).some((r) => /RKVA/.test(r)), JSON.stringify(g._gateReasons));
    const a9 = await pipeline(page({}).replace('7000001', '70000012'));
    check('C7d an account number with 9 or 11 digits is held (the bill prints 10)', (a9._gateReasons || []).some((r) => /prints 10/.test(r)), JSON.stringify([a9.AccountNumber, a9._gateReasons]));
    const a10 = await pipeline(page({}).replace('7000001', '7000001234'));
    check('C7e a 10-digit account number is not held for its length', !(a10._gateReasons || []).some((r) => /prints 10/.test(r)), JSON.stringify([a10.AccountNumber, a10._gateReasons]));
  }

  console.log('-- C1c. the printed difference column differs, the charge lines prove the reads');
  {
    // end 20,010.1254 - start 20,000.1254 = 10.0000 (EER/PTS print 10,000 kWh); the printed difference column says 10.0100
    const t = await pipeline(page({}).replace('10.0000   1,000.0000   10,000.0000', '10.0101   1,000.0000   10,010.1000'));
    check('C1c difference column off by 0.0101, charge lines print 10,000: reads kept, information line, not held for it', !(t._gateReasons || []).some((r) => /Printed read difference/.test(r)) && !!t._readDifferenceColumnDiffers, JSON.stringify([t._gateReasons, t._readDifferenceColumnDiffers, t.StartRead, t.EndRead, t.ReadDifference, Object.keys(t).filter((k) => /^_/.test(k))]));
    {
      // the same bill inside a file whose primary rule is another provider (recovered from a fallback rule): checked as its own utility all the same
      const text = page({ endRead: '20,060.1254' });
      const rule = ruleFor(text);
      let bl = rule.extractAll.call(rule, '%%PAGE_1%%\n' + text);
      bl = [].concat(bl);
      bl.forEach((x) => { x._recoveredFromFallbackRule = rule.name; });
      const vr = await sb.__verify(bl, city.name, text);
      check('C1f an electric bill recovered inside a file of another primary rule gets the same row identity check', (vr.bills[0]._gateReasons || []).some((r) => /Printed read difference/.test(r)), JSON.stringify(vr.bills[0]._gateReasons));
    }
    const lo = await pipeline(page({ endRead: '19,990.1254' }));
    check('C1e end read below start read, difference printed positive, no rollover: held and the reason names both reads', (lo._gateReasons || []).some((r) => /below start read/.test(r)), JSON.stringify([lo.StartRead, lo.EndRead, lo._gateReasons]));
    const u = await pipeline(page({ endRead: '20,060.1254' }).replace('EER Chg', 'EER Chg'));
    check('C1d end read off by 50 and the charge lines print 10,000 (not 60,000): still held', (u._gateReasons || []).some((r) => /Printed read difference/.test(r)));
  }

  console.log('-- C2g. "per" read as "par" is still the rate word');
  {
    // 100 kWh x $0.03000 = $3.00 is a small line (under 1,000 kWh): with the rate lost the line has no kWh and the lines never add up
    const small = page({}).replace('Energy Chg On Pk Win 1,000.0000 kWh at', 'Energy Chg On Pk Win 100.0000 kWh at').replace('per kWh...             $30.00', 'par kWh...             $3.00').replace('Energy Chg Off Pk Win 9,000.0000', 'Energy Chg Off Pk Win 9,900.0000').replace('$180.00', '$198.00');
    const t = extract(small);
    check('C2g On Pk line printed "par kWh": rate 0.03 read, line kWh kept, TOU lines add up (no hold text)', parseFloat(t.OnPkWinRate) === 0.03 && t.OnPkWinKWh === '100.0000' && !(t._touLines && !t._touLines.reconciled), JSON.stringify([t.OnPkWinRate, t.OnPkWinKWh, t._touLines]));
  }

  console.log('-- C2e. no Parallel Generation Credit slot from a stray mark');
  {
    const BL = require(path.join(root, 'computations', 'bill-layout.js'));
    const E = BL.UTILITY_E_BD;
    const efix = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'synthetic-pages', 'bill-ground-truth-synthetic.json'), 'utf8'));
    const p = efix.pages.find((x) => x.id === 'E1-clean');
    const rd = BL.readPageByTemplate(p.words, { w: p.w, h: p.h }, E);
    const rows = rd.rows.filter((x) => !x.below);
    const last = rows[rows.length - 1];
    const stray = Object.assign({}, last, { slot: null, kind: null, labelText: '', labelRaw: '.....', value: { raw: '[55', text: null, ok: false }, byOrder: false });
    rd.rows.splice(rd.rows.indexOf(last) + 1, 0, stray);
    // the row sits after Bill offset and above the rows below the Subtotal: the only kind between is Parallel Generation Credit
    BL.kindsByOrder(rd, E);
    check('C2e a row with no label letter and no valid amount ("[55") gets no SolarCredit slot', stray.slot === null && !stray.byOrder, JSON.stringify([stray.slot, stray.byOrder]));
    const real = Object.assign({}, last, { slot: null, kind: null, labelText: 'Parallel Generation', labelRaw: 'Parallel Generation', value: { raw: '-$12.00', text: '-12.00', ok: true }, byOrder: false });
    rd.rows.splice(rd.rows.indexOf(stray), 1, real);
    BL.kindsByOrder(rd, E);
    check('C2f a row with a label word and a valid amount still takes the slot by order', real.slot === 'SolarCredit', JSON.stringify([real.slot]));
  }

  console.log('-- C8. old City layout: the water protection fee once');
  cb = cityBills([{ acct: '900001', start: '5/15/30', end: '6/15/30', crop: true }]);
  const w8 = cb.find((x) => x.Commodity === 'Water');
  check('C8a Water charge 905.00 and fee 3.20, total 908.20 (crop block not part of the old page)', w8 && w8.WaterCharge === 905 && w8.WaterProtectionFee === 3.2 && w8.TotalCurrentCharges === '908.20', JSON.stringify(w8 && [w8.WaterCharge, w8.WaterProtectionFee, w8.TotalCurrentCharges]));
  check('C8b the page adds to the printed amount due: Water is not held', w8 && !hold(w8), JSON.stringify(w8 && w8._gateReasons));

  console.log('-- C6. no date from a neighbour');
  cb = cityBills([
    { acct: '900001', start: '5/15/30', end: '6/15/30' },
    { acct: '900001', noDates: true },
  ]);
  const w6 = cb.filter((x) => x.Commodity === 'Water')[1];
  check('C6a a bill with no date row keeps no dates', w6 && !w6.BillingPeriodStart && !w6.BillingPeriodEnd && !w6._periodFromNeighbor, JSON.stringify(w6 && [w6.BillingPeriodStart, w6.BillingPeriodEnd]));
  check('C6b it is held and says the dates are not copied', w6 && hold(w6) && (w6._gateReasons || []).some((r) => /not copied/.test(r)), JSON.stringify(w6 && w6._gateReasons));

  console.log('-- C5. two meters keep their own reads');
  cb = cityBills([{ acct: '900001', start: '5/15/30', end: '6/15/30', second: true }]);
  const w5 = cb.find((x) => x.Commodity === 'Water');
  check('C5a two WATER lines: StartRead and EndRead are not the first meter\'s reads', w5 && !w5.StartRead && !w5.EndRead, JSON.stringify(w5 && [w5.StartRead, w5.EndRead]));
  check('C5b each meter keeps its own reads, usage and charge are the sum', w5 && w5._meterReads && w5._meterReads.length === 2 && w5.WaterCharge === 1005, JSON.stringify(w5 && [w5._meterReads, w5.WaterCharge]));

  // ===== Round 2 (2026-12-31): the last known defects. SYNTHETIC pages only. =====
  const BLr = require(path.join(root, 'computations', 'bill-layout.js'));
  sb.BILL_LAYOUT = BLr;
  console.log('-- A1. the printed "# of Days" cell proves the period');
  const mkNew = (o) =>
    [
      '%%PAGE_' + o.pg + '%%',
      'City Utility Bill',
      '100 TEST ST ' + o.acct,
      'TEST TOWN, KS 00000 Total Amount Due',
      'Amount Due After 9/10/2030 $1.00',
      'Please return this portion with your payment.',
      'Customer Account Information - Retain for your records',
      'TEST SCHOOL 100 TEST ST ' + o.acct,
      o.row,
      '100- Water Utility Bill Previous Balance: $45.00',
      'Payments: ($45.00)',
      'Adjustments: $0.00',
      'Penalty: $0.00',
      'Previous Current',
      'Reading Reading Usage',
      '1000 1100 100 WATER 45.67',
      'Current Bill $45.67',
      'Total Amount Due $45.67',
      '',
    ].join('\n');
  const newBills = (rows) => [].concat(city.extractAll.call(city, rows.map((r, i) => mkNew({ pg: i + 1, acct: '00-000001-0' + i, row: r })).join('\n')));
  const dr = sb._lbg_readDateRow('12/15/2030 | 1/20/2031 36 | 1/21/2031 [ 2/11/2031 2/10/2031');
  check('A1a the date row reader gives the printed day count 36', dr && dr.days === 36 && dr.start === '12/15/2030' && dr.end === '1/20/2031', JSON.stringify(dr));
  check('A1b no day token: days null', sb._lbg_readDateRow('12/15/2030 1/20/2031 1/21/2031 2/11/2031 2/10/2031').days === null);
  let nb = newBills(['12/15/2030 1/20/2031 36 1/21/2031 2/11/2031 2/10/2031']);
  check('A1c 36 days printed and the dates give 36: no period hold', nb.length > 0 && nb.every((x) => !(x._gateReasons || []).some((r) => /days/.test(r))), JSON.stringify(nb.map((x) => x._gateReasons)));
  nb = newBills(['9/15/2023 1/15/2026 853 1/21/2026 2/11/2026 2/10/2026']);
  check('A1d 853 days printed and the dates give 853: no period hold', nb.length > 0 && nb.every((x) => !(x._gateReasons || []).some((r) => /days/.test(r))), JSON.stringify(nb.map((x) => x._gateReasons)));
  nb = newBills(['12/15/2030 1/20/2031 37 1/21/2031 2/11/2031 2/10/2031']);
  check('A1e 37 days printed but the dates give 36: held, both numbers named', nb.length > 0 && nb.every((x) => (x._gateReasons || []).some((r) => /prints 37 days/.test(r) && /are 36 days/.test(r))), JSON.stringify(nb.map((x) => x._gateReasons)));
  nb = newBills(['12/15/2030 1/20/2031 1/21/2031 2/11/2031 2/10/2031']);
  check('A1f no day count printed (36 days, no earlier bill): still held', nb.length > 0 && nb.every((x) => hasPeriodHold(x)), JSON.stringify(nb.map((x) => x._gateReasons)));

  console.log('-- A2. a dot leader read as letters with a stray mark is no Parallel Generation Credit line');
  {
    const E2 = BLr.UTILITY_E_BD;
    const efix2 = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'synthetic-pages', 'bill-ground-truth-synthetic.json'), 'utf8'));
    const p2 = efix2.pages.find((x) => x.id === 'E1-clean');
    const mk2 = () => {
      const rd = BLr.readPageByTemplate(p2.words, { w: p2.w, h: p2.h }, E2);
      const rows = rd.rows.filter((x) => !x.below);
      const last = rows[rows.length - 1];
      const stray = Object.assign({}, last, { slot: null, kind: null, labelText: '.ooveveeeevis', labelRaw: '.ooveveeeevis', value: { raw: '[55', text: null, ok: false }, byOrder: false });
      rd.rows.splice(rd.rows.indexOf(last) + 1, 0, stray);
      BLr.kindsByOrder(rd, E2);
      return { rd, stray };
    };
    let m2 = mk2();
    check('A2a a leader read as letters (".ooveveeeevis") with "[55" gets no slot by order', m2.stray.slot === null && !m2.stray.byOrder, JSON.stringify([m2.stray.slot]));
    await BLr.rereadBoxes(m2.rd, E2, async () => '');
    check('A2b the other rows add up to the printed Subtotal: the stray row is dropped and named, nothing is held', m2.rd.rows.indexOf(m2.stray) === -1 && (m2.rd.strays || []).length === 1 && (m2.rd.held || []).length === 0 && !m2.rd.lines.some((l) => /ooveve/.test(l)), JSON.stringify([m2.rd.strays, m2.rd.held]));
    m2 = mk2();
    const firstRow = m2.rd.rows.find((x) => x.slot && !x.below && x.value.ok);
    firstRow.value = Object.assign({}, firstRow.value, { text: '$9,999.99', raw: '$9,999.99' });
    await BLr.rereadBoxes(m2.rd, E2, async () => '');
    check('A2c the other rows do not add up: the stray row is not dropped (the page stays held)', m2.rd.rows.indexOf(m2.stray) !== -1 && (m2.rd.held || []).length > 0, JSON.stringify([m2.rd.strays, m2.rd.held]));
  }

  console.log('-- B4. a printed usage above the old ceiling stays when the page proves it');
  const gr = vm.runInContext("_lbg_gasRate('1/15/30')", sb);
  const gasUsage = 12000;
  const gasCharge = (Math.round((gr.baseCharge + gasUsage * gr.rate) * 100) / 100).toFixed(2);
  const oldGas = (usage, charge) =>
    ['Cig of                                         ACCOUNT SUMMARY',
      'Service Address 100 SAMPLE DRIVE                    Account # 900001               Bill Date: 2/01/30',
      '12/15/29              1/15/30',
      'GAS                                                                                                  940987          930356 ' + usage + '                 ' + charge,
      'Amount due on or before 2/10/30:                                                                $' + charge,
      'Amount due after 2/10/30:                                        $' + charge,
      'Online bill pay is now available at sampletown.example',
      'City of Sampletown   100 Sample St   DETACH AND RETURN THIS PORTION'].join('\n');
  const gasPipeline = async (text) => {
    let bills = [].concat(city.extractAll.call(city, '%%PAGE_1%%\n' + text));
    const v = await sb.__verify(bills, city.name, text);
    return v.bills.find((x) => x.Commodity === 'Gas') || {};
  };
  let gb = await gasPipeline(oldGas(String(gasUsage), gasCharge));
  check('B4a 12,000 therms printed, usage x rate = the printed GAS line: therms kept', String(gb.NaturalGasTherms) === '12000', JSON.stringify([gb.NaturalGasTherms, gb._likely_garbled_NaturalGasTherms, gb._gateReasons]));
  gb = await gasPipeline(oldGas('12000', (parseFloat(gasCharge) + 4000).toFixed(2)));
  check('B4b usage 12,000 that the GAS line does not prove: not kept as read (held or blank, never saved clean with the value)', !(String(gb.NaturalGasTherms) === '12000' && !(gb._gateTripped || gb._manualReview)), JSON.stringify([gb.NaturalGasTherms, gb._gateReasons]));

  console.log('-- B3. a read date that disagrees with the printed Days column; a rate schedule that is not a code of the utility');
  const hasRsn = (b, re) => (b._gateReasons || []).some((r) => re.test(r));
  let eb = await pipeline(page({}).replace('03/05   04/03   29', '03/05   04/02   29'));
  check('B3a Days column prints 29 = the billing period, the read dates give 28: held, field named', hasRsn(eb, /meter row prints 29 days/) && (eb._gateReasonFields || []).some((f) => f && f.indexOf('MeterReadEnd') >= 0), JSON.stringify([eb._gateReasons, eb._numberOfDaysCheck]));
  eb = await pipeline(page({}));
  check('B3b the read dates agree with the Days column: no such hold', !hasRsn(eb, /meter row prints/), JSON.stringify(eb._gateReasons));
  eb = await pipeline(page({}).replace('- 2MGSE', '- 2ZMGSE'));
  check('B3c rate schedule 2ZMGSE: held with the field named', hasRsn(eb, /Rate schedule 2ZMGSE/) && (eb._gateReasonFields || []).some((f) => f && f.indexOf('RateSchedule') >= 0), JSON.stringify([eb.RateSchedule, eb._gateReasons]));
  check('B3d the printed codes 2MGSE, 2LGAE, 2LGSF, 2LGAEP, 2MGAEW are not held', ['2MGSE', '2LGAE', '2LGSF', '2LGAEP', '2MGAEW', '2SGSE'].every((c) => vm.runInContext('UTILITY_E_RATE_SCHEDULE_SHAPE', sb).test(c)) && !vm.runInContext('UTILITY_E_RATE_SCHEDULE_SHAPE', sb).test('2ZMGSE'));

  console.log('-- B1. a meter table cell with no identity is read a second time');
  const W = (t, x0, y0, x1, y1) => ({ t, c: 90, x0, y0, x1, y1 });
  const words = [
    W('kWh', 700, 100, 740, 118), W('Used', 745, 100, 790, 118), W('KW', 820, 100, 845, 118), W('Used', 850, 100, 895, 118), W('RKVA', 925, 100, 975, 118), W('Used', 980, 100, 1025, 118),
    W('03/05', 40, 130, 90, 148), W('04/03', 120, 130, 170, 148), W('29', 200, 130, 220, 148), W('10,000.0000', 690, 130, 800, 148), W('90.0000', 810, 130, 890, 148), W('12.3460', 930, 130, 1010, 148),
    W('100', 40, 190, 90, 208),
  ];
  const mrc = BLr.meterRowCells(words);
  check('B1a the header line gives one row with the kWh, KW and RKVA cells', mrc.length === 1 && mrc[0].cells.RKVA && mrc[0].cells.RKVA.text === '12.3460' && mrc[0].cells.KW.text === '90.0000' && mrc[0].cells.kWh.text === '10,000.0000', JSON.stringify(mrc));
  check('B1b no header, no row', BLr.meterRowCells(words.slice(6)).length === 0);
  check('B1c the reader value agrees with the crop reads: ok', BLr.voteMeterCell('12.3460', ['12.3460', '12.3460', '12.3460']).status === 'ok');
  check('B1d every crop read gives another value: hold (never replaced)', BLr.voteMeterCell('12.3460', ['12.3450', '12.3450', '12.3450']).status === 'hold');
  check('B1e crop reads split 2 against 1 for the reader value: ok', BLr.voteMeterCell('12.3460', ['12.3460', '12.3450', '12.3460']).status === 'ok');
  check('B1f crop reads 2 for another value and 1 for the reader value: doubt, no hold', BLr.voteMeterCell('12.3460', ['12.3450', '12.3450', '12.3460']).status === 'doubt');
  check('B1f2 a garbled third crop read: doubt, no hold', BLr.voteMeterCell('74.6400', ['74.5400', '74.5400', '75400.']).status === 'doubt');
  check('B1f3 a stray mark before the number is dropped: three equal reads hold', BLr.voteMeterCell('209.1360', ['299.1360', '\u00a9 299.1360', '299.1360']).status === 'hold');
  check('B1g crop reads that are not in the 4-decimal format give no vote', BLr.voteMeterCell('12.3460', ['12.34', 'x', '']).status === 'ok');
  const withReads = async (reads, o) => {
    sb.window._pdfMeterCellReads = { 1: { pass: 'p', rows: [{ y: 1, cells: { RKVA: { main: 'x', reads } } }] } };
    const rule = ruleFor(page(o || {}));
    let bills = [].concat(rule.extractAll.call(rule, '%%PAGE_1%%\n' + page(o || {})));
    bills.forEach((b) => (b._pageStart = 1));
    const v = await sb.__verify(bills, rule.name, page(o || {}));
    sb.window._pdfMeterCellReads = null;
    return v.bills[0];
  };
  let vb = await withReads(['10.0000', '10.0000', '10.0000'], { rowEnd: '10.0000' });
  check('B1h RKVA 10.0000 read and cropped 3 times 10.0000: unchanged, no hold', vb.ActualRKVA === '10.0000' && !hasRsn(vb, /RKVA Used was read/), JSON.stringify([vb.ActualRKVA, vb._gateReasons]));
  vb = await withReads(['10.0100', '10.0100', '10.0100'], { rowEnd: '10.0000' });
  check('B1i RKVA read 10.0000, every crop read 10.0100: held, both values named, the value is not replaced', vb.ActualRKVA === '10.0000' && !vb._auto_corrected_ActualRKVA && hasRsn(vb, /RKVA Used was read 10.0000.*10.0100/), JSON.stringify([vb.ActualRKVA, vb._gateReasons]));
  vb = await withReads(['10.0100', '10.0100', '10.0000'], { rowEnd: '10.0000' });
  check('B1j a split vote (2 against 1) is no proof: no hold, value unchanged', !hasRsn(vb, /RKVA Used was read/) && vb.ActualRKVA === '10.0000', JSON.stringify([vb.ActualRKVA, vb._gateReasons]));
  ['_gateReasons', '_gateReasonFields', '_gateTripped'].forEach((k) => delete vb[k]); // the sample page has a short account number, a hold of its own
  sb.__gates([vb], null, null, null);
  check('B1j2 a split vote on a bill with no other hold: the bill stays free', !vb._gateTripped && !(vb._gateReasons || []).length, JSON.stringify(vb._gateReasons));
  vb = await withReads(['10.0100', '10.0100', '10.0000'], { rowEnd: '10.0000' });
  sb.__gates([vb], { message: 'another reason' }, null, null);
  check('B1j3 a split vote on a bill that is held for another reason: the value is named too', hasRsn(vb, /another reason/) && hasRsn(vb, /RKVA Used was read 10.0000.*10.0100/) && (vb._gateReasonFields || []).some((f) => f && f.indexOf('ActualRKVA') >= 0), JSON.stringify(vb._gateReasons));
  // B1l/B1m (2026-12-31): the row of the bill is found once, by the count of its cells within 5 percent of the reader's values.
  const runRows = async (rows, o) => {
    sb.window._pdfMeterCellReads = { 1: { pass: 'p', rows } };
    const text = page(o);
    const rule = ruleFor(text);
    const bills = [].concat(rule.extractAll.call(rule, '%%PAGE_1%%\n' + text));
    bills.forEach((bb) => (bb._pageStart = 1));
    const v = await sb.__verify(bills, rule.name, text);
    sb.window._pdfMeterCellReads = null;
    return v.bills[0];
  };
  const cell3 = (t) => ({ main: 'x', reads: [t, t, t] });
  {
    const o = { rowEnd: '10.0000' };
    const vb2 = await runRows([{ y: 1, cells: { RKVA: cell3('11.0000'), KW: cell3('90.0000'), kWh: cell3('10,000.0000') } }], o);
    check('B1l the row is found by its kWh and KW cells, the RKVA crops are 10 percent away: RKVA held, both values named', hasRsn(vb2, /RKVA Used was read 10.0000.*11.0000/), JSON.stringify([vb2.ActualKW, vb2._gateReasons]));
    const vb3 = await runRows([{ y: 1, cells: { RKVA: cell3('11.0000'), KW: cell3('90.0000'), kWh: cell3('10,000.0000') } }, { y: 2, cells: { RKVA: cell3('11.0000'), KW: cell3('90.0000'), kWh: cell3('10,000.0000') } }], o);
    check('B1m two rows with the same count: no vote, no hold', !hasRsn(vb3, /KW Used was read|RKVA Used was read|kWh Used was read/), JSON.stringify(vb3._gateReasons));
  }
  // ---- Round 3 (2026-12-31): a quantity in kWh is not a kW; no guess rule replaces a printed Facilities kW; a misread kW digit is held ----
  const runPage = async (text, mut) => {
    const rule = ruleFor(text);
    const bills = [].concat(rule.extractAll.call(rule, '%%PAGE_1%%\n' + text));
    bills.forEach((bb) => (bb._pageStart = 1));
    if (mut) mut(bills);
    const v = await sb.__verify(bills, rule.name, text);
    return v.bills[0];
  };
  {
    const base = page({ rowEnd: '10.0000' });
    const baseBill = await runPage(base);
    check('R3-1a TDC billed per kW keeps its kW quantity (guard)', baseBill.TDCkW === '90.0000', JSON.stringify([baseBill.TDCkW]));
    // TDC billed per kWh: the number after "for" is a kWh quantity.
    const kwhTdc = base.replace('TDC Chg 03-05-2030-04-02-2030 for 90.0000                         Eg', 'TDC Chg 03-05-2030-04-02-2030 for 10,000.0000').replace('kW at $2.00000 per kW .....cccciveionmnniiniiennennnns         $180.00', 'kWh at $0.01800 per kWh .....cccciveionmnniiniiennennnns         $180.00');
    check('R3-1 fixture changed the TDC line', kwhTdc !== base);
    const kb = await runPage(kwhTdc);
    check('R3-1b TDC quantity printed in kWh is not TDCkW (null)', !kb.TDCkW || parseFloat(kb.TDCkW) !== 10000, JSON.stringify([kb.TDCkW, kb._rates && kb._rates.TDCCharge]));
  }
  {
    // C2: the rolling-peak and new-peak rules are gone: a printed FacilitiesKW is never replaced by a guess.
    const base = page({ rowEnd: '10.0000' });
    // every kW line and the meter row print 150 while the Facilities line prints 100: the removed new-peak rule changed 100 to 150
    const peak = base.replace('Demand Chg 90.0000 kW at $3.000 per kW ....            $270.00', 'Demand Chg 150.0000 kW at $3.000 per kW ....            $450.00').replace('for 90.0000', 'for 150.0000').replace('90.0000   ' + '10.0000', '150.0000   ' + '10.0000');
    check('R3-2 fixture changed', peak !== base && /150\.0000/.test(peak));
    const b2 = await runPage(peak);
    check('R3-2a ActualKW above the printed Facilities kW: FacilitiesKW stays the printed 100.0000', b2.FacilitiesKW === '100.0000' && !b2._auto_corrected_FacilitiesKW, JSON.stringify([b2.FacilitiesKW, b2._auto_corrected_FacilitiesKW]));
    const src = fs.readFileSync(path.join(root, 'app/bill-analysis.js'), 'utf8');
    check('R3-2b the guess blocks and their helper are removed from the source', !/_getNeighborFacRate|NEW PEAK LOGIC|FACILITIES KW ROLLING PEAK/.test(src));
  }
  {
    // C3: one misread digit of the Facilities kW (150 for the printed 100) with the printed rate and charge right: held, field named.
    const base = page({ rowEnd: '10.0000' });
    const bad = base.replace('Facilties Chg 100.0000 kW at $2.500 per kW', 'Facilties Chg 150.0000 kW at $2.500 per kW');
    check('R3-3 fixture changed the Facilities line', bad !== base);
    const rb = await runPage(bad);
    check('R3-3a Facilities kW 150 x $2.500 is not the printed $250.00: held, FacilitiesKW named with the numbers', hasRsn(rb, /Facilities Chg: 150 kW x the printed rate \$2\.5 gives \$375\.00, but the printed charge is \$250\.00/) && (rb._gateReasonFields || []).some((f) => f && f.indexOf('FacilitiesKW') >= 0), JSON.stringify([rb.FacilitiesKW, rb._gateReasons]));
    check('R3-3b the misread kW is not replaced', rb.FacilitiesKW === '150.0000', rb.FacilitiesKW);
    const rg = await runPage(base);
    check('R3-3c the right Facilities line is not held for it', !hasRsn(rg, /Facilities Chg: /), JSON.stringify(rg._gateReasons));
    // a printed days fraction is part of the identity: 100 x 2.5 x 39/30 = 325.00
    const pr = base.replace('Facilties Chg 100.0000 kW at $2.500 per kW ..            $250.00', 'Facilties Chg 100.0000 kW at $2.500 per kW (for 39 of 30 days) ..            $325.00');
    const rp = await runPage(pr);
    check('R3-3d a right line with a "(for 39 of 30 days)" fraction is not held for it', !hasRsn(rp, /Facilities Chg: /), JSON.stringify([rp.FacilitiesKW, rp._gateReasons]));
  }
  // B1k: a kWh Used that the printed row proves (end - start = difference, difference x multiplier = kWh Used) is never held by a crop vote (measured on 4 right bills: the crops misread 9 as 8).
  sb.window._pdfMeterCellReads = { 1: { pass: 'p', rows: [{ y: 1, cells: { kWh: { main: 'x', reads: ['9,900.0000', '9,900.0000', '9,900.0000'] } } }] } };
  {
    const rule = ruleFor(page({ rowEnd: '10.0000' }));
    const bills = [].concat(rule.extractAll.call(rule, '%%PAGE_1%%\n' + page({ rowEnd: '10.0000' })));
    bills.forEach((b) => (b._pageStart = 1));
    const v = await sb.__verify(bills, rule.name, page({ rowEnd: '10.0000' }));
    check('B1k kWh Used proved by its printed row, crops disagree: no kWh hold', !hasRsn(v.bills[0], /kWh Used was read/), JSON.stringify([v.bills[0].kWhConsumed, v.bills[0]._gateReasons]));
  }
  sb.window._pdfMeterCellReads = null;
  console.log(failures ? failures + ' FAILED' : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})();
