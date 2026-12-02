// tools/test-baseline-owner.js - SYNTHETIC data only (fake ids, no client names). Known-value test of the ONE owner of the baseline use and
// cost of a meter-month (baselineMonthValues, computations/normalization.js), Matt 2026-12-01.
// Run: node tools/test-baseline-owner.js   (exit 0 = all pass)
// Definitions pinned (decisions/2026-12-01-baseline-standing-definitions.md and 2026-12-01-baseline-cost-per-charge.md):
//   baseline = normalized use AND cost, one figure per meter-month, frozen with the contract.
//   cost = normalized use x the month's energy $/unit + baseline Actual kW x the month's total actual kW rate
//          + the fixed charges (customer charge, rKVA, other fixed fields) as billed; no credit, no franchise fee (getBillFixedCost).
//   water and sewer get no weather fit (date-normalized use only).
// Worked example (an electric meter, April): 125,617.3 kWh x $0.056085 = $7,045.28; 444.93 kW x $10.66681 = $4,745.98;
//   customer $102.86 + rKVA $71.94 = $174.80; total $11,966.06 (the bill was $12,360.32).
const vm = require('vm'),
  fs = require('fs'),
  path = require('path'),
  assert = require('assert');
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let n = 0;
const ok = (m) => {
  n++;
  console.log('PASS ' + m);
};
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, m + ': ' + a + ' vs ' + b);

const sb = {
  console, Math, JSON, Object, Array, String, Number, parseFloat, parseInt, isNaN, isFinite, Date, Set, Map, RegExp, Error,
  document: { getElementById: () => null },
  udSelProjId: 'p1',
  getProjectNormBasis: () => 'calendar',
  sget: () => [],
  sset() {},
};
sb.window = sb;
vm.createContext(sb);
vm.runInContext("function _fixISO(d){return d;} function _parseISO(d){return new Date(_fixISO(d)+'T12:00:00');}", sb);
['lib/date-helpers.js', 'lib/formatting.js', 'computations/rates.js', 'computations/regression.js', 'computations/normalization.js', 'computations/savings.js'].forEach((f) => {
  try {
    vm.runInContext(read(f), sb, { filename: f });
  } catch (e) {
    console.log('LOAD ' + f + ': ' + e.message);
    throw e;
  }
});
const run = (code) => vm.runInContext(code, sb);
const clone = (o) => JSON.parse(JSON.stringify(o));

// ---- fixture: one electric bill of April 2025 (the worked example) ----
const APRIL_BILL = {
  id: 'b1', start: '2025-04-01', end: '2025-04-30',
  kwh: '123049.248', kwhCost: '6901.25',
  demandKW: '480.144', billedKW: '480.144', tdcKW: '480.144', facKW: '545.184',
  demandCharge: '2735.86', tdcCharge: '1184.90', kwCost: '3920.76', facKWCost: '1363.51',
  customerCharge: '102.86', rkvaCharge: '71.94', totalCost: '12360.32',
};
const NORMALIZED_KWH = 125617.29632623604; // the stored weather- and date-normalized April use
const FIT_KW = 444.9315224028314; // the stored baseline Actual kW of April (the kW fit)
const aprRow = { ym: '2025-04', usage: 123049.248, cost: 12819.76, normDays: 30, days: 30, regrBaseline: NORMALIZED_KWH, hdd: 130, cdd: 60 };
const elecMeter = { id: 'mE', commodity: 'Electric', bills: [APRIL_BILL], baseline: { months: ['2025-04'] } };

// (1) the worked example: use x energy rate + Actual kW x total kW rate + charges that do not depend on use
{
  const map = run('buildMoMap')(elecMeter, [aprRow], [APRIL_BILL], true, true);
  const e = map.elecByMo[3];
  near(e.kwRateTotal, 10.66681, 0.0001, 'the stored total actual kW rate = demand 5.698 + TDC 2.46781 + facilities 2.501');
  const v = run('baselineMonthValues')(map, 3, FIT_KW);
  near(v.use, NORMALIZED_KWH, 0.001, 'baseline use = the normalized use, not the billed 123,049.2');
  near(v.energyCost, 7045.28, 0.01, 'energy: 125,617.3 kWh x $0.056085 = $7,045.28');
  near(v.kwCost, 4745.98, 0.03, 'kW: 444.93 kW x $10.66681 = $4,745.98');
  near(v.otherCost, 174.8, 0.005, 'customer $102.86 + rKVA $71.94 = $174.80 as billed');
  near(v.cost, 11966.06, 0.06, 'baseline cost of the month = $11,966.06 (the bill was $12,360.32)');
  assert.ok(Math.abs(v.cost - 12360.32) > 100, 'the baseline cost is not the billed total');
  // like for like: the ACTUAL cost of the same bill is on the same charges (the whole bill), so a savings percent compares equal things
  near(run('getBillChargesCost')(APRIL_BILL, 'Electric'), 12360.32, 0.005, 'actual cost of the bill = energy + kW + customer + rKVA = the bill total');
  near(run('getBillChargesCost')({ gasCharge: '800', customerCharge: '100', therms: '1000', totalCost: '900' }, 'Gas'), 900, 1e-9, 'actual gas cost = gas charge + customer charge');
  ok('worked example: $7,045.28 + $4,745.98 + $174.80 = $11,966.06');
}

// (2) water and sewer: no weather fit. The row carries a (wrong) weather-fit value; the baseline use is the date-normalized use.
{
  const waterBill = { id: 'w1', start: '2025-04-01', end: '2025-04-30', waterUsage: '50', totalCost: '400' };
  const m = { id: 'mW', commodity: 'Water', bills: [waterBill], baseline: { months: ['2025-04'] } };
  const row = { ym: '2025-04', usage: 50, cost: 400, normDays: 30, days: 30, regrBaseline: 602773.8, hdd: 130, cdd: 60 };
  const map = run('buildMoMap')(m, [row], [waterBill], true, true);
  const v = run('baselineMonthValues')(map, 3, null);
  near(v.use, 50, 1e-9, 'water baseline use = date-normalized use (50), the weather-fit value 602,773.8 is not used');
  near(map.waterByMo[3].kgalDate, 50, 1e-9, 'water kgalDate stored');
  near(v.cost, 400, 1e-9, 'water baseline cost = the prorated cost');
  const sewer = Object.assign({}, m, { commodity: 'Sewer' });
  near(run('baselineMonthValues')(run('buildMoMap')(sewer, [row], [waterBill], true, true), 3, null).use, 50, 1e-9, 'sewer: no weather fit');
  ok('water and sewer: no weather term (use 50, not 602,773.8)');
}

// (3) gas: normalized therms x the month's $/therm + the charges that do not depend on use as billed
{
  const gasBill = { id: 'g1', start: '2025-04-01', end: '2025-04-30', therms: '1000', gasCharge: '800', customerCharge: '100', totalCost: '900' };
  const m = { id: 'mG', commodity: 'Gas', bills: [gasBill], baseline: { months: ['2025-04'] } };
  const row = { ym: '2025-04', usage: 1000, cost: 900, normDays: 30, days: 30, regrBaseline: 1100, hdd: 130, cdd: 60 };
  const map = run('buildMoMap')(m, [row], [gasBill], true, true);
  const v = run('baselineMonthValues')(map, 3, null);
  near(v.use, 1100, 1e-9, 'gas baseline use = normalized therms');
  near(v.cost, 1100 * 0.8 + 100, 0.005, 'gas baseline cost = 1,100 x $0.80 + $100 customer charge = $980');
  ok('gas: 1,100 therms x $0.80 + $100 = $980');
}

// (3b) a money string with a thousands comma ('1,400.57') is read in full by the baseline and by the actual cost (parseFloat would read 1)
{
  const gasBill = { id: 'g2', start: '2025-03-01', end: '2025-03-31', therms: '2,500', gasCharge: '1,300.00', customerCharge: '100.57', totalCost: '1,400.57' };
  const m = { id: 'mG2', commodity: 'Gas', bills: [gasBill], baseline: { months: ['2025-03'] } };
  const row = { ym: '2025-03', usage: 2500, cost: 1400.57, normDays: 31, days: 31, regrBaseline: 2500, hdd: 400, cdd: 0 };
  const map = run('buildMoMap')(m, [row], [gasBill], true, true);
  near(map.gasByMo[2].cost, 1400.57, 0.005, 'baseline: the bill total 1,400.57 is read as 1400.57, not 1');
  near(run('baselineMonthValues')(map, 2, null).cost, 1400.57, 0.01, 'baseline cost of the month = the bill total at the same use');
  near(run('getBillChargesCost')(gasBill, 'Gas'), 1400.57, 0.005, 'actual cost = the bill total 1,400.57');
  near(run('getBillChargesCost')({ gasCharge: '800', therms: '1000' }, 'Gas'), 800, 1e-9, 'a bill with no total: the parts (the gas charge)');
  ok('comma money strings: 1,400.57 is read in full on both sides');
}

// (3c) credits are in neither side (decisions/2026-12-01-bill-credits-not-in-baseline-cost.md).
// Gas: gas charge 517, fuel credit -9.04, bill total 507.96: baseline other 0 (no fixed field), baseline cost at the same use 517, actual 517.
{
  const gasBill = { id: 'g3', start: '2025-07-01', end: '2025-07-31', therms: '500', gasCharge: '517', fuelAdjustment: '-9.04', totalCost: '507.96' };
  const m = { id: 'mG3', commodity: 'Gas', bills: [gasBill], baseline: { months: ['2025-07'] } };
  const row = { ym: '2025-07', usage: 500, cost: 507.96, normDays: 31, days: 31, regrBaseline: 500, hdd: 0, cdd: 200 };
  const v = run('baselineMonthValues')(run('buildMoMap')(m, [row], [gasBill], true, true), 6, null);
  near(v.otherCost, 0, 1e-9, 'baseline other = the fixed fields (none) = 0; the -9.04 fuel credit is not in it');
  near(v.cost, 517, 0.005, 'baseline cost at the same use = 517');
  near(run('getBillChargesCost')(gasBill, 'Gas'), 517, 0.005, 'actual = 517 (the same charges), not the bill total 507.96');
  const withFixed = Object.assign({}, gasBill, { customerCharge: '20' });
  near(run('getBillChargesCost')(withFixed, 'Gas'), 537, 0.005, 'actual = 517 + its fixed field 20');
  near(run('baselineMonthValues')(run('buildMoMap')(Object.assign({}, m, { bills: [withFixed] }), [row], [withFixed], true, true), 6, null).cost, 537, 0.005, 'baseline = 517 + 20 on the same fields');
  ok('gas credit: both sides 517 (+ fixed fields), the -9.04 credit in neither');
}
// Electric, Spring Hill shaped: total 5,736.99 = 15,781.82 + other 803.43 - solar credit 10,848.26: baseline other 803.43, actual 16,585.25.
{
  const bill = { id: 'e3', start: '2025-05-01', end: '2025-05-31', kwh: '200000', kwhCost: '15781.82', otherCost: '803.43', solarCredit: '-10848.26', totalCost: '5736.99' };
  const m = { id: 'mE3', commodity: 'Electric', bills: [bill], baseline: { months: ['2025-05'] } };
  const row = { ym: '2025-05', usage: 200000, cost: 5736.99, normDays: 31, days: 31, regrBaseline: 200000, hdd: 0, cdd: 100 };
  const v = run('baselineMonthValues')(run('buildMoMap')(m, [row], [bill], true, true), 4, null);
  near(v.otherCost, 803.43, 0.005, 'baseline other = 803.43 (the solar credit and the bill total are not in it)');
  near(v.cost, 16585.25, 0.01, 'baseline cost at the same use = 15,781.82 + 803.43');
  near(run('getBillChargesCost')(bill, 'Electric'), 16585.25, 0.005, 'actual = 15,781.82 + 803.43 = 16,585.25 (not the bill total 5,736.99)');
  ok('electric with a solar credit: other 803.43, actual 16,585.25 on both sides');
}

// (3d) the project setting "Bill credits in cost" (item 7d6a49f5): 'fixed' (default) or 'billed', read by ONE function.
{
  sb.projects = [{ id: 'pA' }, { id: 'pB', costBasis: 'billed' }, { id: 'pC', costBasis: 'junk' }];
  assert.strictEqual(run('getProjectCostBasis')('pA'), 'fixed', 'a missing setting = fixed');
  assert.strictEqual(run('getProjectCostBasis')('pB'), 'billed', 'billed is read');
  assert.strictEqual(run('getProjectCostBasis')('pC'), 'fixed', 'an unknown value = fixed');
  assert.strictEqual(run('getProjectCostBasis')('nope'), 'fixed', 'an unknown project = fixed');
  assert.strictEqual(run('getProjectCostBasis')(undefined), 'fixed');
  // Spring Hill shape (solar credit): total 5,736.99 = 15,781.82 + 803.43 - 10,848.26
  const sol = { id: 'e3', start: '2025-05-01', end: '2025-05-31', kwh: '200000', kwhCost: '15781.82', otherCost: '803.43', solarCredit: '-10848.26', totalCost: '5736.99' };
  const mS = { id: 'mE3', commodity: 'Electric', bills: [sol], baseline: { months: ['2025-05'] } };
  const rowS = { ym: '2025-05', usage: 200000, cost: 5736.99, normDays: 31, days: 31, regrBaseline: 200000, hdd: 0, cdd: 100 };
  const mapS = run('buildMoMap')(mS, [rowS], [sol], true, true);
  const bF = run('baselineMonthValues')(mapS, 4, null, 'fixed'), bB = run('baselineMonthValues')(mapS, 4, null, 'billed'), bD = run('baselineMonthValues')(mapS, 4, null);
  near(bF.otherCost, 803.43, 0.005, 'fixed: baseline other 803.43');
  near(bD.cost, bF.cost, 1e-9, 'no basis argument = fixed');
  near(bB.otherCost, 5736.99 - 15781.82, 0.005, 'billed: baseline other = total less energy parts = -10,044.83 (credit in, no clamp)');
  near(bB.cost, 5736.99, 0.01, 'billed: baseline cost at the same use = the bill total 5,736.99');
  near(run('getBillChargesCost')(sol, 'Electric', 'fixed'), 16585.25, 0.005, 'fixed: actual 16,585.25');
  near(run('getBillChargesCost')(sol, 'Electric'), 16585.25, 0.005, 'no basis = fixed');
  near(run('getBillChargesCost')(sol, 'Electric', 'billed'), 5736.99, 0.005, 'billed: actual = the bill total 5,736.99');
  // Louisburg gas shape (fuel credit): 517 + (-9.04) = 507.96
  const fuel = { id: 'g3', start: '2025-07-01', end: '2025-07-31', therms: '500', gasCharge: '517', fuelAdjustment: '-9.04', totalCost: '507.96' };
  const mG = { id: 'mG3', commodity: 'Gas', bills: [fuel], baseline: { months: ['2025-07'] } };
  const rowG = { ym: '2025-07', usage: 500, cost: 507.96, normDays: 31, days: 31, regrBaseline: 500, hdd: 0, cdd: 200 };
  const mapG = run('buildMoMap')(mG, [rowG], [fuel], true, true);
  near(run('baselineMonthValues')(mapG, 6, null, 'fixed').otherCost, 0, 1e-9, 'gas fixed: baseline other 0');
  near(run('baselineMonthValues')(mapG, 6, null, 'billed').otherCost, -9.04, 0.005, 'gas billed: baseline other -9.04 (no clamp)');
  near(run('baselineMonthValues')(mapG, 6, null, 'billed').cost, 507.96, 0.005, 'gas billed: baseline cost at the same use = 507.96');
  near(run('getBillChargesCost')(fuel, 'Gas', 'fixed'), 517, 0.005, 'gas fixed: actual 517');
  near(run('getBillChargesCost')(fuel, 'Gas', 'billed'), 507.96, 0.005, 'gas billed: actual 507.96');
  // franchise fee: out in fixed, in with billed
  const fee = { id: 'e4', start: '2025-05-01', end: '2025-05-31', kwh: '1000', kwhCost: '100', customerCharge: '10', franchiseFee: '5', totalCost: '115' };
  near(run('getBillChargesCost')(fee, 'Electric', 'fixed'), 110, 1e-9, 'fixed: franchise fee out');
  near(run('getBillChargesCost')(fee, 'Electric', 'billed'), 115, 1e-9, 'billed: franchise fee in');
  // savings do not read the basis: the use of the month is the same in both modes
  near(bF.use, bB.use, 1e-9, 'baseline use is the same in both modes');
  // a frozen record gets otherCostAsBilled added (add-only)
  const stored = JSON.parse(JSON.stringify(mapS));
  delete stored.elecByMo[4].otherCostAsBilled;
  const mz = { id: 'mZ', commodity: 'Electric', bills: [sol], baseline: { months: ['2025-05'], contractFrozen: { months: ['2025-05'], moMap: JSON.parse(JSON.stringify(stored)), moMapWx: JSON.parse(JSON.stringify(stored)), frozenAt: 'x' } } };
  sb.getNormRows = () => [Object.assign({}, rowS, { regrBaseline: null })];
  assert.ok(run('completeContractBaselineRates')(mz, mz.bills, true), 'the missing otherCostAsBilled is added');
  near(mz.baseline.contractFrozen.moMapWx.elecByMo[4].otherCostAsBilled, 5736.99 - 15781.82, 0.005, 'otherCostAsBilled backfilled');
  // the setting reader is the only reader: no other code reads a project's costBasis field
  const scan = [];
  ['app', 'computations', 'lib'].forEach((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.js')).forEach((f) => {
    const src = fs.readFileSync(path.join(ROOT, d, f)).toString('latin1');
    src.split(/\r?\n/).forEach((ln, i) => { if (/\.costBasis\b/.test(ln) && !/^\s*\/\//.test(ln)) scan.push(d + '/' + f + ':' + (i + 1) + ' ' + ln.trim().slice(0, 600)); });
  }));
  const bad = scan.filter((x) => !/proj && proj\.costBasis === 'billed'|proj\.costBasis = basis|d\.costBasis/.test(x));
  assert.deepStrictEqual(bad, [], 'only getProjectCostBasis reads .costBasis (and setProjectCostBasis writes it): ' + bad.join(' | '));
  ok('Bill credits in cost: fixed and billed on both bill shapes, missing = fixed, backfill, one reader');
}

// (4) frozen: the stored record is the baseline. A later bill, a later weather value or an edited bill never changes it.
{
  const m = clone(elecMeter);
  const map = run('buildMoMap')(m, [aprRow], m.bills, true, true);
  m.baseline = { months: ['2025-04'], contractFrozen: { months: ['2025-04'], moMap: clone(map), moMapWx: clone(map), kw: { fits: {}, actualByCalMo: { '04': FIT_KW }, frozenAt: 'x' }, frozenAt: 'x' } };
  const get = () => run('getMeterBaselineMonths')(m, m.bills, true).byMo[3];
  const before = get();
  near(before.cost, 11966.06, 0.06, 'frozen record: baseline cost $11,966.06');
  // later bills and an edited baseline-year bill
  m.bills.push({ id: 'b2', start: '2026-04-01', end: '2026-04-30', kwh: '1', kwhCost: '1', totalCost: '5000', demandKW: '999', billedKW: '999' });
  m.bills[0].kwh = '1';
  m.bills[0].kwhCost = '999999';
  m.bills[0].totalCost = '999999';
  const after = get();
  near(after.cost, before.cost, 1e-9, 'frozen: a later bill and an edited baseline bill do not change the baseline cost');
  near(after.use, before.use, 1e-9, 'frozen: nor the baseline use');
  const totals = run('getMeterBaselineTotals')(m, m.bills, true);
  near(totals.cost, before.cost, 1e-9, 'getMeterBaselineTotals reads the same owner');
  near(totals.kwh, before.use, 1e-9, 'getMeterBaselineTotals use = the normalized baseline use');
  const rec = run('contractBaselineMonthValues')(m.baseline.contractFrozen, 3);
  near(rec.cost, before.cost, 1e-9, 'contractBaselineMonthValues reads the same owner');
  near(rec.billedCost, 12360.32, 0.005, 'the billed bill total stays in the record as an input, not as the baseline');
  ok('frozen: later bills, an edited baseline bill and later weather leave the baseline unchanged');
}

// (5) a record frozen before the rate field existed gets it added; no stored value changes, the cost is the same
{
  const m = clone(elecMeter);
  const map = run('buildMoMap')(m, [aprRow], m.bills, true, true);
  const stored = clone(map);
  delete stored.elecByMo[3].kwRateTotal;
  m.baseline = { months: ['2025-04'], contractFrozen: { months: ['2025-04'], moMap: clone(stored), moMapWx: clone(stored), kw: { fits: {}, actualByCalMo: { '04': FIT_KW }, frozenAt: 'x' }, frozenAt: 'x' } };
  const rec = m.baseline.contractFrozen;
  const kwhBefore = rec.moMapWx.elecByMo[3].kwh;
  const norm = rec.moMapWx.elecByMo[3].kwhPredicted;
  // no weather rows exist in this fixture, so getNormRows returns the plain rows; the field comes from buildMoMap on the bills
  sb.getNormRows = () => [Object.assign({}, aprRow, { regrBaseline: null })];
  const wrote = run('completeContractBaselineRates')(m, m.bills, true);
  assert.ok(wrote, 'the missing kwRateTotal is added');
  near(rec.moMapWx.elecByMo[3].kwRateTotal, 10.66681, 0.0001, 'kwRateTotal added');
  assert.strictEqual(rec.moMapWx.elecByMo[3].kwh, kwhBefore, 'the stored kWh is not touched');
  assert.strictEqual(rec.moMapWx.elecByMo[3].kwhPredicted, norm, 'the stored normalized use is not touched');
  near(run('contractBaselineMonthValues')(rec, 3).cost, 11966.06, 0.06, 'cost of the completed record = $11,966.06');
  assert.ok(!run('completeContractBaselineRates')(m, m.bills, true), 'a complete record is not written again');
  ok('a record frozen before the kW rate field existed is completed (add-only), same cost');
}

console.log('\n' + n + ' passed');
