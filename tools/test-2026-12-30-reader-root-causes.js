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
vm.runInContext('this.__rules = UTILITY_RULES; this.__verify = _postExtractionVerify; this.__plaus = computeBillPlausibility;', sb);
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
  console.log(failures ? failures + ' FAILED' : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})();
