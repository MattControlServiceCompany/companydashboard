/**
 * test-ocr-fixes-2026-12-22-c.js
 *
 * Bill reader fixes, round 3 of backlog 2ec9cb32 (City bills). Each fixture is the text layout of a page that failed, with
 * invented names, numbers and addresses. SYNTHETIC data only.
 * Usage: node tools/test-ocr-fixes-2026-12-22-c.js
 */
const vm = require('vm');
const sb = require('./ocr-sandbox.js')();
const flagSandbox = require('./bill-flags-sandbox.js');
vm.runInContext(['_fixISO', '_parseISO', 'calcDays'].map((name) => flagSandbox.fnSource('app/utility-data.js', name)).join('\n'), sb);
vm.runInContext('function forEachCustomerBuilding(projectsList, fn) {}', sb);
const city = sb.get('UTILITY_RULES').find((r) => String(r.extract).includes('_extractOld')); // the City reader, found by its own function
const extractText = async (text) => ({ bills: city.extractAll(text) || [] });
let fails = 0;
const check = (name, ok, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + detail));
  if (!ok) fails++;
};
const J = (x) => JSON.stringify(x);
const heldWith = (b, text) => !!b._gateTripped && (b._gateReasons || []).some((r) => r.includes(text));

// A City bill page, new layout. waterLines / sewerLine: the printed lines.
function cityNew(o) {
  return [
    '%%PAGE_1%%',
    'City of Sampletown                         Account Number',
    'Utility Bill',
    '100 Sample St                               16-000001-00',
    'sampletown.example           Due Date     Total Amount Due',
    '10/10/2026                   $' + o.due,
    'Customer Account Information - Retain for your records',
    'Customer Name                  Service Address                 Account Number',
    'SAMPLE SCHOOL                   100 N SYNTH RD                  16-000001-00',
    'Billing Period From   Billing Period To   # of Days   Bill Date   Penalty Date   Due Date',
    '8/15/2026   9/15/2026   31   9/21/2026   10/13/2026   10/10/2026',
    '100- Water        Utility Bill      Previous Balance:     $0.00',
    '                                   Payments:             $0.00',
    '                                   Adjustments:          $0.00',
    '                                   Penalty:              $0.00',
    '                                   Account Balance       $0.00',
    '        Previous      Current',
    '        Reading       Reading       Usage',
  ]
    .concat(o.lines)
    .concat(['STORMWATER            4.00', 'Current Bill          $' + o.due, 'Total Amount Due       $' + o.due, 'Amount Due After 10/13/2026   $' + o.due])
    .join('\n');
}
const readCity = async (o) => (await extractText(cityNew(o))).bills;
const byCommodity = (bills, c) => bills.find((b) => b.Commodity === c);

(async () => {
  // (d1) a meter whose reading went down: Previous above Current, usage printed as the size of the fall, the charge a credit
  const credit = await readCity({
    due: '423.10',
    lines: ['6,871,100   6,800,030   71,070 /WATER      -600.70', '6,787,760   6,824,400   36,640 / WATER      323.90', 'SEWER      695.85'],
  });
  const cw = byCommodity(credit, 'Water');
  check('d1: credit meter: water usage is the sum -34430 (credit meter -71070)', cw && Number(cw.WaterUsage) === -34430, J(cw && cw.WaterUsage));
  // 2026-12-30 (C5): two meters, two pairs of reads: the sum shows none of them, each meter keeps its own
  check('d1: the reads stay as printed per meter (start 6871100, end 6800030)', cw && !cw.StartRead && !cw.EndRead && cw._meterReads && cw._meterReads.some((m) => m.start === 6871100 && m.end === 6800030), J(cw && [cw.StartRead, cw.EndRead, cw._meterReads]));
  const cs = byCommodity(credit, 'Sewer');
  check('d1: sewer without printed usage next to a credit water usage is held, not copied and not 0', cs && heldWith(cs, 'sewer usage is not proved'), J(cs && [cs.SewerUsage, cs._gateReasons]));
  // the same line with a positive charge is a column mix-up: reads put in order as before, usage as before
  const mixed = await readCity({ due: '423.10', lines: ['6,871,100   6,800,030   71,070 WATER      600.70', 'SEWER      695.85'] });
  const mw = byCommodity(mixed, 'Water');
  check('d1: no credit charge: reads in order (start 6800030), usage 71070', mw && mw.StartRead === 6800030 && Number(mw.WaterUsage) === 71070, J(mw && [mw.StartRead, mw.WaterUsage]));

  // (d2) a water line of three numbers where the used is not the difference of the reads: held
  const garbled = await readCity({ due: '300.00', lines: ['L900   19,067   1.604 WATER      41.74', 'SEWER      30.00'] });
  const gw = byCommodity(garbled, 'Water');
  check('d2: used 1604 is not 19067 - 900: the bill is held with the reason', gw && heldWith(gw, 'do not give the printed usage'), J(gw && [gw.WaterUsage, gw._gateReasons]));
  const good = await readCity({ due: '300.00', lines: ['139,070   140,674   1,604 WATER      41.74', 'SEWER      30.00'] });
  const gd = byCommodity(good, 'Water');
  check('d2: a line whose used equals the reads difference is not held for it', gd && Number(gd.WaterUsage) === 1604 && !heldWith(gd, 'do not give the printed usage'), J(gd && [gd.WaterUsage, gd._gateReasons]));

  // (d3..d6) City old layout (ACCOUNT SUMMARY): gas, fuel adjustment, storm water, sewer, protection fee, water, amount due.
  const oldPage = (o) =>
    [
      '%%PAGE_1%%',
      'City of Sampletown ACCOUNT SUMMARY',
      '100 Sample St   ',
      'Sampletown, ZZ 00000',
      'Service Address 100 N SYNTH ROAD Account # 900123 Bill Date: 9/01/24',
      '7/15/24 8/15/24',
      'GAS 38199 37647 930 765.53',
      o.fuel === undefined ? 'FUEL ADJUSTMENT 27.90-' : o.fuel,
      o.storm || 'STORM WATER 4.00',
      o.sewer || 'SEWER 2730136 2591211 138925 1371.77',
      'WATER PROTECTION FEE 2730136 2591211 138925 4.45',
      'WATER 2730136 2591211 1255.66',
      'Past due balance: $.00',
      'Amount due on or before 9/10/24: $' + (o.due || '3373.51'),
      'Amount due after 9/10/24: $3400.00',
    ].join('\n');
  const readOld = async (o) => (await extractText(oldPage(o))).bills;
  const okOld = await readOld({});
  check('d3: a page whose lines add to the printed Amount due is not held for it', okOld.length === 4 && !okOld.some((b) => heldWith(b, 'add to')), J(okOld.map((b) => [b.Commodity, b.TotalCurrentCharges, b._gateReasons])));
  const badOld = await readOld({ due: '3000.00' });
  check('d3: lines do not add to the printed Amount due: the water bill is held, sewer and storm water are not', heldWith(byCommodity(badOld, 'Water'), 'add to') && !heldWith(byCommodity(badOld, 'Sewer'), 'add to') && !heldWith(byCommodity(badOld, 'Stormwater'), 'add to'), J(badOld.map((b) => [b.Commodity, b._gateReasons])));
  const noAmount = await readOld({ sewer: 'SEWER 2730136 2591211 138925 by oo TOTTI', due: '3373.51' });
  const nsw = byCommodity(noAmount, 'Sewer');
  check('d4: a SEWER line with an unreadable amount is shown and held, not dropped', nsw && nsw.SewerCharge == null && heldWith(nsw, 'not readable'), J(nsw && [nsw.SewerCharge, nsw._gateReasons]));
  check('d4: the sewer usage is kept when the two printed reads prove it (138925)', nsw && Number(nsw.SewerUsage) === 138925, J(nsw && nsw.SewerUsage));
  const noFuel = await readOld({ fuel: 'FueLpwstvent 1193.33 TTT TOPE' });
  const nfg = byCommodity(noFuel, 'Gas');
  check('d5: a gas bill whose FUEL ADJUSTMENT amount is not read is held', nfg && heldWith(nfg, 'FUEL ADJUSTMENT'), J(nfg && nfg._gateReasons));
  const garbledStorm = await readOld({ storm: 'TTSTORMWATER   To   TT 4.00' });
  const gst = byCommodity(garbledStorm, 'Stormwater');
  check('d6: a STORM WATER label with letters glued in front is still read (4.00)', gst && Number(gst.StormWaterCharge) === 4, J(gst && gst.StormWaterCharge));

  // (d7..d10) City billing-system "Bill" screen page (BILL GS / SW / WP / WT rows)
  const detailPage = (o) =>
    [
      '%%PAGE_1%%',
      'City of Sampletown DETACH AND RETURN',
      'SAMPLE SCHOOL                                          Account Number           900456',
      'Bill Date                      4-01-2025',
      'Service From            2-15-2025',
      'Service To          ' + (o.to === undefined ? '3-15-2025' : o.to),
      'Present         Previous',
      'Service                    Reading         Reading         Multiplier       Consumption Est       Amount',
      'BILL       GS                     50259             49281           1.68400               1647                1337.74',
      'BILL       FA                                                                                                        -49.41',
      'BILL       ST                                                                                                         4.00',
      'BILL       SW                 3306893           3248947                                 ' + (o.sw || '57946') + '                  582.22',
      'BILL       WP                 3306893           3248947                                 57946                  ' + (o.wp || '1.85'),
      'BILL       WT                 3306893           3248947                                 ' + (o.wt || '57346') + '                  539.80',
      'Amount Due',
      'Property Address 505 E SYNTH ST                Due Date Before Due Date',
      '4-10-2025              2416.20',
    ].join('\n');
  const readDetail = async (o) => (await extractText(detailPage(o))).bills;
  const dt = await readDetail({});
  const dw = byCommodity(dt, 'Water');
  check('d7: water 57346 against sewer and fee 57946, and reads that give 57946: usage is 57946', dw && Number(dw.WaterUsage) === 57946, J(dw && dw.WaterUsage));
  check('d7: the reads of that line prove it, so the bill is not held for it', dw && !heldWith(dw, 'different usages'), J(dw && dw._gateReasons));
  const dtBad = await readDetail({ wt: '57346', sw: '57546' });
  const dbw = byCommodity(dtBad, 'Water');
  check('d7: two lines disagree and the reads prove none: held', dbw && heldWith(dbw, 'different usages'), J(dbw && dbw._gateReasons));
  const lostSlash = await readDetail({ to: '3152025]' });
  const ls = byCommodity(lostSlash, 'Water');
  check('d8: Service To 3152025 (lost slashes) is read as 3/15/2025', ls && ls.BillingPeriodEnd === '3/15/2025', J(ls && ls.BillingPeriodEnd));
  const noTo = await readDetail({ to: 'Brain Tis' });
  check('d8: Service To not readable: every bill of the page is held', noTo.length >= 3 && noTo.every((b) => heldWith(b, 'Service From or Service To')), J(noTo.map((b) => [b.Commodity, b._gateReasons])));
  const bigFee = await readDetail({ wp: '1183' });
  const bf = byCommodity(bigFee, 'Water');
  check('d9: a water protection fee above a tenth of the water charge is held', bf && heldWith(bf, 'water protection fee'), J(bf && bf._gateReasons));

  // (d10) the billing-system balance screen prints no period: every bill of the page is held
  const inquiry = (await extractText(['%%PAGE_1%%', 'City of Sampletown DETACH AND RETURN', 'Utility Billing Inquiry', 'Account # 900456 Service Option Summary', 'SAMPLE SCHOOL        ', '505 E SYNTH ST', 'Due Date 6-10-2025', 'GS 735.91 .00 .00 .00 .00 735.91', 'ST 4.00 .00 .00 .00 .00 4.00', 'SV 641.73 .00 .00 .00 .00 641.73', 'WT 794.33 .00 .00 .00 .00 794.33', 'TOTAL 2178.75 .00 .00 .00 .00 2178.75'].join('\n'))).bills;
  check('d10: a balance screen page: its bills are held (period guessed from the due date)', inquiry.length > 0 && inquiry.every((b) => heldWith(b, 'balance screen')), J(inquiry.map((b) => [b.Commodity, b.BillingPeriodStart, b._gateReasons])));

  console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
