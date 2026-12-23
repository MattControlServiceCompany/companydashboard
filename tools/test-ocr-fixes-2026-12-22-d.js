/**
 * test-ocr-fixes-2026-12-22-d.js
 *
 * Bill reader fixes, round 4 of backlog 2ec9cb32: a gas transport statement with many site blocks, a City water line whose printed
 * usage differs from the read difference by 3 or more, and a credit meter in the plausibility check. Every fixture is invented
 * (names, numbers, addresses). SYNTHETIC data only.
 * Usage: node tools/test-ocr-fixes-2026-12-22-d.js
 */
const vm = require('vm');
const sb = require('./ocr-sandbox.js')();
const flagSandbox = require('./bill-flags-sandbox.js');
vm.runInContext(['_fixISO', '_parseISO', 'calcDays'].map((name) => flagSandbox.fnSource('app/utility-data.js', name)).join('\n'), sb);
vm.runInContext('function forEachCustomerBuilding(projectsList, fn) {}', sb);
vm.runInContext('function convertUnit(v) { return v * 10; } // Mcf to therms only (app/utility-data.js owns the real factor)', sb);
const rules = sb.get('UTILITY_RULES');
const city = rules.find((r) => String(r.extract).includes('_extractOld')); // the City reader, found by its own function
const gas = rules.find((r) => /Gas Utility/.test(r.name)); // the gas rule, found by its name
let fails = 0;
const check = (name, ok, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + detail));
  if (!ok) fails++;
};
const J = (x) => JSON.stringify(x);
const heldWith = (b, text) => !!b && !!b._gateTripped && (b._gateReasons || []).some((r) => r.includes(text));

// ---- A. Transport statement. Rates: delivery 2.0000, ad valorem .1000, weather .2500; fixed lines 50.00 on every site.
function siteBlock(o) {
  return [
    o.name + '                                                 Per MCF',
    'Rate: Small Transport K45P                          Delivery Charge   2.0000   ' + (o.delivery === undefined ? '$' + o.deliveryAmount : o.delivery),
    'Rate Jurisdiction: 2102                             Ad Valorem Surcharge   .1000   ' + o.adValorem,
    'Service Class: Transport Small                      Service Charge   50.00',
    '                                                    Weather Normalization   .2500   ' + o.weather,
    'Meter   Service Period   Number   Meter Readings   Current Charges   $' + o.current + '   ' + (o.currentStub || '$' + o.current),
    'Number   FROM   TO   of Days   Previous   Present',
    o.meter + ' | 02-01-25   03-01-25   28   ' + o.prev + '   ' + o.present,
    o.header === undefined ? 'METERED CCF   CONSTANT   MCF BILLED' : o.header,
    o.metered + '   1.0000   ' + o.billed,
  ].join('\n');
}
const coverPage = (extraLine, total) =>
  [
    '%%PAGE_1%%',
    'Amount Due                                  $' + total,
    'SAMPLE CUSTOMER                       Account Number         100200300 1000001 00',
    'Active Deposit    NONE | Statement Date          03-10-25',
    'Page 1 of 3',
    'Previous Balance                                $0.00',
    'Balance Forward                                 $0.00',
    'Transport Small Service                        350 MCF         972.50',
  ]
    .concat(extraLine ? [extraLine] : [])
    .concat(['Total Current Charges                          $' + total, 'Total Amount Due                              $' + total])
    .join('\n');
const sites = [
  { name: '100 SAMPLE ONE HALL', meter: '0000A00001', prev: 1000, present: 2000, metered: 1000, billed: '100.000', deliveryAmount: '200.00', adValorem: '10.00', weather: '25.00', current: '285.00' },
  { name: '200 SAMPLE TWO HALL', meter: '0000B00002', prev: 5000, present: 7000, metered: 2000, billed: '200.000', deliveryAmount: '400.00', adValorem: '20.00', weather: '50.00', current: '520.00' },
  { name: '300 SAMPLE THREE HALL', meter: '0000C00003', prev: 300, present: 800, metered: 500, billed: '50.000', deliveryAmount: '100.00', adValorem: '5.00', weather: '12.50', current: '167.50' },
];
const detailPage = (n, list) => '%%PAGE_' + n + '%%\nBill Detail 03-10-25                 Account 100200300 1000001 00\n' + list.map(siteBlock).join('\n');
const transportText = (list, extraLine, total) => coverPage(extraLine, total) + '\n' + detailPage(2, list);
const readTransport = (list, extraLine, total) => gas.extractAll(transportText(list, extraLine, total) || '') || [];
const siteTotal = '972.50';

(async () => {
  const ok = readTransport(sites, null, siteTotal);
  const cover = ok.find((b) => b._notABill);
  const blocks = ok.filter((b) => !b._notABill);
  check('A1: three site blocks give three bills and the cover is a summary, not a bill', blocks.length === 3 && cover && cover._notABill === true, J([blocks.length, !!cover]));
  const one = blocks[0];
  check('A1: meter, dates, days, reads, billed MCF and therms are the printed values', one && one.MeterNumber === '0000A00001' && one.BillingPeriodStart === '02-01-25' && one.BillingPeriodEnd === '03-01-25' && one.NumberOfDays === '28' && one.MeterReadPrevious === '1000' && one.MeterReadCurrent === '2000' && one.McfBilled === '100.000' && one.NaturalGasTherms === '1000' && one.NaturalGasCCF === '1000', J(one));
  check('A1: the site name is the service address; delivery, weather normalization and total are the printed values', one && one.ServiceAddress === '100 SAMPLE ONE HALL' && one.DeliveryCharge === '200.00' && one.WeatherNormalization === '25.00' && one.TotalCurrentCharges === '285.00', J(one));
  check('A1: the lines that print no amount in the reader are one proved sum (ad valorem 10.00 + service 50.00 = 60.00)', one && one.MiscellaneousCharge === '60.00', J(one && one.MiscellaneousCharge));
  check('A1: no proved block is held and the sites add up to the cover (no extra reason on the cover)', blocks.every((b) => !b._gateTripped) && cover._gateReasons.length === 1, J([blocks.map((b) => b._gateReasons), cover._gateReasons]));

  // A2: the unit is the printed one; a header that the scan lost is read from the numbers (metered x constant / 10 = billed for CCF)
  const lostHeader = readTransport([{ ...sites[0], header: '' }, sites[1], sites[2]], null, siteTotal).filter((b) => !b._notABill);
  check('A2: a lost unit header is worked out from the numbers (CCF)', lostHeader[0] && !lostHeader[0]._gateTripped && lostHeader[0].MeteredUnit === 'CCF', J(lostHeader[0]));
  const mcfSite = { ...sites[0], metered: 100, billed: '100.000', header: 'METERED MCF   CONSTANT   MCF BILLED', prev: 1000, present: 1100 };
  const mcfRead = readTransport([mcfSite, sites[1], sites[2]], null, siteTotal).filter((b) => !b._notABill)[0];
  check('A2: a printed MCF unit keeps billed MCF equal to the metered use', mcfRead && !mcfRead._gateTripped && mcfRead.MeteredUnit === 'MCF' && mcfRead.NaturalGasCCF === null && mcfRead.NaturalGasTherms === '1000', J(mcfRead));
  const unitMismatch = readTransport([{ ...mcfSite, header: 'METERED CCF   CONSTANT   MCF BILLED' }, sites[1], sites[2]], null, siteTotal).filter((b) => !b._notABill)[0];
  check('A2: a printed unit that the numbers contradict holds the block', heldWith(unitMismatch, 'does not give the MCF billed'), J(unitMismatch && unitMismatch._gateReasons));

  const lostMetered = readTransport([{ ...sites[0], metered: '', prev: 1000, present: 1100, billed: '100.000', header: '' }, sites[1], sites[2]], null, siteTotal).filter((b) => !b._notABill)[0];
  check('A2: a lost metered number is proved by reads x constant = MCF billed to the last decimal (MCF meter)', lostMetered && !lostMetered._gateTripped && lostMetered.MeteredUnit === 'MCF' && lostMetered.MeteredUse === '100', J(lostMetered));
  const lostMeteredBad = readTransport([{ ...sites[0], metered: '', prev: 1000, present: 1500, billed: '100.000', header: '' }, sites[1], sites[2]], null, siteTotal).filter((b) => !b._notABill)[0];
  check('A2: a lost metered number that the reads do not prove exactly holds the block', heldWith(lostMeteredBad, 'do not give the MCF billed 100.000 exactly'), J(lostMeteredBad && lostMeteredBad._gateReasons));

  // A3: a line that the scan lost is worked out from billed MCF x printed rate and marked; a wrong line holds the block
  const lostDelivery = readTransport([{ ...sites[0], delivery: 'zz qq' }, sites[1], sites[2]], null, siteTotal).filter((b) => !b._notABill)[0];
  check('A3: a Delivery Charge amount that the scan lost is worked out (200.00) and marked as worked out', lostDelivery && !lostDelivery._gateTripped && lostDelivery.DeliveryCharge === '200.00' && !!lostDelivery._auto_corrected_DeliveryCharge, J(lostDelivery));
  const wrongDelivery = readTransport([{ ...sites[0], deliveryAmount: '210.00' }, sites[1], sites[2]], null, siteTotal).filter((b) => !b._notABill)[0];
  check('A3: a Delivery Charge that is not billed MCF x rate holds the block with the reason', heldWith(wrongDelivery, 'Delivery Charge $210.00 is not the MCF billed'), J(wrongDelivery && wrongDelivery._gateReasons));

  // A4: reads that do not give the metered use hold the block; a dial that passed its last digit does not
  const badReads = readTransport([{ ...sites[0], present: 2100 }, sites[1], sites[2]], null, siteTotal).filter((b) => !b._notABill)[0];
  check('A4: reads 1000 and 2100 against the metered use 1000: held with the reason', heldWith(badReads, 'give 1100 but the page prints the metered use 1000'), J(badReads && badReads._gateReasons));
  const rollover = readTransport([{ ...sites[0], prev: 9500, present: 500 }, sites[1], sites[2]], null, siteTotal).filter((b) => !b._notABill)[0];
  check('A4: reads 9500 to 500 with metered use 1000 is a dial rollover, not held', rollover && !rollover._gateTripped && rollover._meterRollover === true, J(rollover));

  const lostDigit = readTransport([{ ...sites[0], prev: 795, present: 151, metered: 356, billed: '35.600' }, sites[1], sites[2]], null, siteTotal).filter((b) => !b._notABill)[0];
  check('A4: a present read that lost its leading digit (795 to 151, metered 356) is not taken as a rollover: held', heldWith(lostDigit, 'give -644 but the page prints the metered use 356'), J(lostDigit && lostDigit._gateReasons));
  // A5: Current Charges that equals no sum of the lines is held; an unread amount is held, never filled
  const wrongTotal = readTransport([{ ...sites[0], current: '290.00' }, sites[1], sites[2]], null, '977.50').filter((b) => !b._notABill)[0];
  check('A5: a Current Charges that disagrees with the lines and the other sites is held', heldWith(wrongTotal, 'No printed amount of the block'), J(wrongTotal && wrongTotal._gateReasons));
  const twoReads = readTransport([{ ...sites[0], currentStub: '$285.50' }, sites[1], sites[2]], null, siteTotal).filter((b) => !b._notABill)[0];
  check('A5: the stub amount that differs (285.50) does not move the value; the amount that fits the lines (285.00) is kept', twoReads && !twoReads._gateTripped && twoReads.TotalCurrentCharges === '285.00', J(twoReads));

  // A6: the cover says in plain words when it prints a charge that is in no block (an equipment charge) and the sites do not add to it
  const withEquipment = readTransport(sites, 'Equipment Charge                               25.00', '997.50');
  const equipmentCover = withEquipment.find((b) => b._notABill);
  check('A6: an equipment charge on the cover is named with its amount', equipmentCover && equipmentCover._gateReasons.some((r) => r.includes('Equipment Charge $25.00') && r.includes('no site block')), J(equipmentCover && equipmentCover._gateReasons));
  check('A6: the sites add up to $972.50 and the cover prints $997.50: the difference $25.00 is shown', equipmentCover && equipmentCover._gateReasons.some((r) => r.includes('$972.50') && r.includes('$997.50') && r.includes('$25.00')), J(equipmentCover && equipmentCover._gateReasons));
  check('A6: the equipment charge is not made into a bill: three site bills and one cover', withEquipment.length === 4, withEquipment.length);

  // A7: a page that holds no block and is not a daily summary is shown and held, never dropped
  const stray = gas.extractAll(transportText(sites, null, siteTotal) + '\n%%PAGE_3%%\nSAMPLE text that is not a block and not a summary') || [];
  check('A7: a page of the statement with no site block is shown and held', stray.some((b) => heldWith(b, 'No site block was read from this page')), J(stray.map((b) => b._gateReasons)));

  // ---- C. City water line, Case A: printed usage differs from the read difference by 3 or more (up to 5 percent): held
  const cityPage = (lines) =>
    [
      '%%PAGE_1%%',
      'City of Sampletown                         Account Number',
      'Utility Bill',
      '100 Sample St                               16-000001-00',
      'sampletown.example           Due Date     Total Amount Due',
      '10/10/2026                   $75.74',
      'Customer Account Information - Retain for your records',
      'Customer Name                  Service Address                 Account Number',
      'SAMPLE SCHOOL                   100 N SYNTH RD                  16-000001-00',
      'Billing Period From   Billing Period To   # of Days   Bill Date   Penalty Date   Due Date',
      '8/15/2026   9/15/2026   31   9/21/2026   10/13/2026   10/10/2026',
      '100- Water        Utility Bill      Previous Balance:     $0.00',
      '        Previous      Current',
      '        Reading       Reading       Usage',
    ]
      .concat(lines)
      .concat(['STORMWATER            4.00', 'Current Bill          $75.74', 'Total Amount Due       $75.74', 'Amount Due After 10/13/2026   $75.74'])
      .join('\n');
  const water = (lines) => (city.extractAll(cityPage(lines)) || []).find((b) => b.Commodity === 'Water');
  const exact = water(['139,070   140,674   1,604 WATER      41.74', 'SEWER      30.00']);
  check('C1: printed usage equals the read difference: not held', exact && !exact._gateTripped && Number(exact.WaterUsage) === 1604, J(exact && [exact.WaterUsage, exact._gateReasons]));
  const oneOff = water(['139,070   140,674   1,605 WATER      41.74', 'SEWER      30.00']);
  check('C1: a one-digit misread of 1 or 2 is still read with the difference and not held', oneOff && !oneOff._gateTripped && Number(oneOff.WaterUsage) === 1604, J(oneOff && [oneOff.WaterUsage, oneOff._gateReasons]));
  const band = water(['139,070   140,674   1,654 WATER      41.74', 'SEWER      30.00']);
  check('C2: printed 1654 against the difference 1604 (3 percent): held with the reason', heldWith(band, 'give 1,604 but the page prints the usage 1,654'), J(band && [band.WaterUsage, band._gateReasons]));
  const bandSewer = water(['139,070   140,674   1,654 WATER      41.74', '139,070   140,674   1,604 SEWER      30.00']);
  check('C3: the sewer line of the same meter prints 1604 = the difference: the water bill is not held for it', bandSewer && !heldWith(bandSewer, 'give 1,604 but the page prints') && Number(bandSewer.WaterUsage) === 1604, J(bandSewer && [bandSewer.WaterUsage, bandSewer._gateReasons]));
  const bandSewerWrong = water(['139,070   140,674   1,654 WATER      41.74', '139,070   140,674   1,654 SEWER      30.00']);
  check('C3: a sewer line that prints the same 1654 does not prove it: held', heldWith(bandSewerWrong, 'give 1,604 but the page prints the usage 1,654'), J(bandSewerWrong && bandSewerWrong._gateReasons));
  const far = water(['139,070   140,674   1,804 WATER      41.74', 'SEWER      30.00']);
  check('C2: more than 5 percent apart is not Case A: the old hold for it stays', far && far._gateTripped === true, J(far && [far.WaterUsage, far._gateReasons]));

  // ---- E. City old layout: the line under the GAS line has words, no label and no amount (the fuel adjustment label lost): the gas bill is held
  const oldGasPage = (fuelLine) =>
    ['%%PAGE_1%%', 'City of Sampletown ACCOUNT SUMMARY', '100 Sample St', 'Service Address 100 N SYNTH ROAD Account # 900123 Bill Date: 9/01/24', '7/15/24 8/15/24', 'GAS 38199 37647 930 765.53', fuelLine, 'STORM WATER 4.00', 'Past due balance: $.00', 'Amount due on or before 9/10/24: $769.53', 'Amount due after 9/10/24: $780.00'].join('\n');
  const gasOf = (fuelLine) => (city.extractAll(oldGasPage(fuelLine)) || []).find((b) => b.Commodity === 'Gas');
  const lostFuel = gasOf('rueaowstvent 143.0% TT TTT TT ees');
  check('E1: a fuel line whose label and amount are lost holds the gas bill', heldWith(lostFuel, 'FUEL ADJUSTMENT amount'), J(lostFuel && lostFuel._gateReasons));
  const readFuel = gasOf('FUEL ADJUSTMENT 27.90-');
  check('E1: a fuel line that reads is not held for it', readFuel && !heldWith(readFuel, 'FUEL ADJUSTMENT amount'), J(readFuel && readFuel._gateReasons));

  // ---- D. A City meter with a credit (reading went down, usage = the difference, negative) is not flagged by the reads check
  {
    const ctx = flagSandbox.makeContext();
    const plaus = (bill) => ctx.computeBillPlausibility(bill, []);
    const base = { Commodity: 'Water', BillingPeriodStart: '1/1/2026', BillingPeriodEnd: '1/28/2026', WaterCharge: -100, TotalCurrentCharges: '-100' };
    const creditBill = { ...base, StartRead: 6871100, EndRead: 6800030, WaterUsage: -70970, _meterReads: [{ start: 6871100, end: 6800030, usage: -71070 }, { start: 100, end: 200, usage: 100 }] };
    const readFlags = (bill) => plaus(bill).filter((f) => f.check === 'reads');
    check('D1: a credit meter (end read below start read, usage = the difference) is not flagged', readFlags(creditBill).length === 0, J(readFlags(creditBill)));
    const badCredit = { ...creditBill, _meterReads: [{ start: 6871100, end: 6800030, usage: 71070 }, { start: 100, end: 200, usage: 100 }] };
    const mcfBill = { Commodity: 'Gas', BillingPeriodStart: '2/1/2025', BillingPeriodEnd: '3/1/2025', StartRead: 92, EndRead: 422, NaturalGasTherms: 3300, TotalCurrentCharges: '781.40', _readsInMcf: true };
    check('D2: a gas meter that reads in MCF (usage 3300 therms, reads 92 to 422) is not flagged', plaus(mcfBill).filter((f) => f.check === 'reads').length === 0, J(plaus(mcfBill)));
    check('D2: the same numbers without the MCF mark are flagged (a CCF meter cannot give 10 times its reads)', plaus({ ...mcfBill, _readsInMcf: undefined }).some((f) => f.check === 'reads'), J(plaus({ ...mcfBill, _readsInMcf: undefined })));
    check('D1: a falling read with a positive usage is still flagged', readFlags(badCredit).some((f) => /Meter 1: usage 71,070 gal does not equal end read 6,800,030/.test(f.text)), J(readFlags(badCredit)));
  }
  console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
