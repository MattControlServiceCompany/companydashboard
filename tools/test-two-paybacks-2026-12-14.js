/**
 * test-two-paybacks-2026-12-14.js (item 5decc258)
 * With an incentive above 0 every payback display shows two paybacks ("Payback before incentives" = total cost / yearly savings,
 * "Payback after incentives" = net cost / yearly savings); with no incentive it shows one "Payback". Synthetic data only; the REAL render
 * functions are cut out of their files and run in a vm sandbox (same method as tools/test-cost-lines.js). No browser needed.
 * Usage: node tools/test-two-paybacks-2026-12-14.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.join(__dirname, '..');
let fails = 0;
let passes = 0;
function ok(cond, msg) {
  console.log((cond ? 'PASS ' : 'FAIL ') + msg);
  if (cond) passes++;
  else fails++;
}
function near(a, b) {
  return Math.abs(a - b) < 1e-9;
}
const CL = require(path.join(REPO, 'computations', 'cost-lines.js'));

// 1. Known values: after incentives = the old value (net / annual); before = gross / annual.
{
  const p = CL.simplePayback(20000, 5000, 4000);
  ok(near(p.years, 15000 / 4000) && near(p.years, 3.75), 'after incentives = (20000 - 5000) / 4000 = 3.75 (the value that existed before)');
  ok(near(p.yearsBeforeIncentive, 5), 'before incentives = 20000 / 4000 = 5');
  const z = CL.simplePayback(20000, 0, 4000);
  ok(near(z.years, 5) && near(z.yearsBeforeIncentive, 5), 'no incentive: both equal 5');
  ok(CL.simplePayback(0, 0, 4000).yearsBeforeIncentive === null && CL.simplePayback(5000, 0, 0).yearsBeforeIncentive === null, 'no cost or no savings: null');
  ok(CL.simplePayback(5000, 6000, 1000).years === 0 && near(CL.simplePayback(5000, 6000, 1000).yearsBeforeIncentive, 5), 'incentive over the cost: after 0, before 5');
}

const cut = (rel, startMark, endMark) => {
  const t = fs.readFileSync(path.join(REPO, rel), 'utf8');
  const i = t.indexOf(startMark);
  if (i < 0) throw new Error('mark not found: ' + startMark);
  return t.slice(i, t.indexOf(endMark, i));
};
const proj = { id: 'p1', savingsData: { measures: [], blRates: {} } };
const sb = {
  console,
  sget: () => null,
  sset() {},
  projects: [proj],
  getProjSavingsData: () => proj.savingsData,
  getProjMeasures: () => ({ handEntered: proj.savingsData.measures.filter((m) => m.selected !== false), derived: [] }),
  ensureProjSavingsData: () => proj.savingsData,
  calcMeasureDollars: () => ({ total: 4000, kwh: 4000, kw: 0, gas: 0, propane: 0, monthly: Array.from({ length: 12 }, () => ({ total: 4000 / 12 })) }),
  measureRatesNow: () => ({}),
  _pricingGetConfig: () => ({ hourlyRate: 150 }),
  getUDBldg: () => ({ id: 'b1', name: 'Building A' }),
  _pricingFmt: (n) => '$' + Math.round(n).toLocaleString(),
  _pricingOptionEstimateText: () => 'Estimate.',
};
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(REPO, 'lib', 'date-helpers.js'), 'utf8'), sb);
vm.runInContext(fs.readFileSync(path.join(REPO, 'lib', 'formatting.js'), 'utf8'), sb);
vm.runInContext(fs.readFileSync(path.join(REPO, 'computations', 'cost-lines.js'), 'utf8'), sb);
require('./estimate-percent-sandbox.js')(sb, REPO); // overhead and profit of a contractor quote (CQ-D1)
vm.runInContext(cut('app/energy-savings.js', '// ── Cost lines and payback (Phase 7', 'function msrCostRefresh'), sb);
vm.runInContext(cut('app/pricing-estimator.js', 'function _pricingSavingsLineHTML', 'function _pricingTopSavingsHTML'), sb);
vm.runInContext(cut('app/pricing-estimator.js', 'function _pricingSelectedMeasures', 'function _pricingGetBudget'), sb);

function mk(withIncentive) {
  // Parts, not a contractor quote: a quote reaches the client with overhead and profit (CQ-D1; tools/test-contractor-work-proposal.js checks its payback).
  const lines = [CL.newCostLine('parts', { label: 'Drive', amount: 20000 })];
  if (withIncentive) lines.push(CL.newCostLine('incentive', { label: 'Rebate', amount: 5000 }));
  return { id: 'm1', selected: true, msrNum: '1', bldgId: 'b1', desc: 'Measure one', costLines: lines };
}
const count = (s, re) => (s.match(re) || []).length;

for (const withInc of [true, false]) {
  const m = mk(withInc);
  proj.savingsData.measures = [m];
  const tag = withInc ? 'incentive 5000: ' : 'no incentive: ';
  const fin = sb._msrFinancialsInner('p1', m);
  const items = sb._svCostItemsHtml('p1', [m]);
  const line = sb._pricingSavingsLineHTML('p1', { est: null, tier: 'recommended' });
  const roll = sb._pricingMeasureCostRollupHTML('p1');
  const all = fin + items + line + roll;
  ok(!/less incentive/i.test(all), tag + 'no "cost less incentives" wording');
  ok(!/Simple payback/i.test(all), tag + 'old label "Simple payback" is gone');
  if (withInc) {
    ok(fin.includes('Payback before incentives') && fin.includes('Payback after incentives'), tag + 'Financials block has both labels');
    ok(fin.includes('5.0 years') && fin.includes('3.8 years'), tag + 'Financials values 5.0 (before) and 3.8 (after, 3.75 rounded)');
    ok(fin.includes('Total cost / yearly savings = $20,000 / $4,000') && fin.includes('Net cost (total cost - incentive) / yearly savings = $15,000 / $4,000'), tag + 'Financials hover shows both formulas with real values');
    ok(items.includes('(Total cost $20,000 - incentive $5,000)') && !/cost less/i.test(items), tag + 'Net Cost sub-text reads Total cost - incentive, no "cost less"');
    ok(items.includes('Payback before incentives') && items.includes('Payback after incentives') && items.includes('>5.0<') && items.includes('>3.8<'), tag + 'Selected Measures card has both items with values');
    ok(items.includes('Net cost (total cost - incentive) / yearly savings = $15,000 / $4,000'), tag + 'Selected Measures hover shows the net formula');
    ok(line.includes('payback before incentives 5.0 years') && line.includes('payback after incentives 3.8 years'), tag + 'Cost Estimate footer line has both');
    ok(roll.includes('Payback before incentives') && roll.includes('Payback after incentives') && count(roll, /<th /g) === 12, tag + 'roll-up table has the extra column (12 heads: one is the Contractor quote column)');
    ok(count(roll, /5\.0 years/g) === 2 && count(roll, /3\.8 years/g) === 2, tag + 'roll-up: row and total show 5.0 and 3.8');
  } else {
    ok(!/before incentives|after incentives/i.test(all), tag + 'no two-payback labels');
    ok(fin.includes('>Payback<') && fin.includes('5.0 years'), tag + 'Financials shows one "Payback" 5.0');
    ok(items.includes('>Payback<') && items.includes('>5.0<') && count(items, /bl-lbl">Payback/g) === 1, tag + 'Selected Measures card shows one Payback');
    ok(line.includes('payback 5.0 years') && !line.includes('before'), tag + 'footer line shows one payback');
    ok(roll.includes('>Payback<') && count(roll, /<th /g) === 11 && count(roll, /5\.0 years/g) === 2, tag + 'roll-up has one Payback column (11 heads: one is the Contractor quote column)');
  }
}
console.log('\n' + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
