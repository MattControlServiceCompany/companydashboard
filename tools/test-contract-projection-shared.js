// tools/test-contract-projection-shared.js - synthetic data only.
// Run: node tools/test-contract-projection-shared.js
// The Financial Summary "3-Year Total" and the Contract Projection "Total" are ONE number: both pages call
// _rptContractProjection (app/report-engine.js) -> computeContractProjection (computations/csc.js).
// It is the expected value: actuals to date (each quarter floored) + remaining targets; never the pure target total.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const REPO = path.join(__dirname, '..');
let passed = 0, failed = 0;
const assert = (c, m) => (c ? passed++ : (failed++, console.log('  FAIL: ' + m)));
const sb = {};
vm.createContext(sb);
vm.runInContext(
  'function floorQuarterSavings(x){return Math.max(0,x||0);}' + fs.readFileSync(REPO + '/lib/formatting.js', 'utf8') + fs.readFileSync(REPO + '/computations/csc.js', 'utf8'),
  sb,
);
const base = { annualTarget: 60000, escalationPct: 0, contractYears: 3, cscPct: 60, clientPct: 40, currentYear: 1, quarter: 3,
  quarterlyTargets: [10000, 10000, 30000, 10000] };
const tgt = vm.runInContext('computeContractProjection', sb)(Object.assign({}, base, { quarterlyActuals: null }));
assert(tgt.totalSavings === 180000, 'no actuals: pure target total 180000');
const mix = vm.runInContext('computeContractProjection', sb)(Object.assign({}, base, { quarterlyActuals: [9000, 18000, 0, null] }));
assert(mix.years[0].savings === 37000 && mix.years[0].blended && mix.years[0].annual === 60000, 'year 1 = 9000+18000+0 + Q4 target 10000');
assert(mix.totalSavings === 37000 + 60000 + 60000, 'total = sum of printed rows');
assert(mix.totalSavings <= tgt.totalSavings, 'never above the expected value');
assert(mix.totalCsc === mix.years.reduce((s, y) => s + y.csc, 0), 'CSC column foots');
// Contract year 2: year 1 is the savings billed in it, never its target; a report with no such list keeps the target.
const second = vm.runInContext('computeContractProjection', sb)(Object.assign({}, base, { currentYear: 2, quarter: 1, quarterlyActuals: [8000, null, null, null], pastYearActuals: [41000] }));
assert(second.years[0].savings === 41000 && second.years[0].past && second.years[0].csc === 24600 && second.years[0].client === 16400, 'year 1 of a year 2 report = 41000 billed, split 60/40');
assert(second.years[1].savings === 8000 + 10000 + 30000 + 10000 && second.years[1].blended && !second.years[1].past, 'year 2 = the measured quarter + three targets');
assert(second.years[2].savings === 60000 && !second.years[2].past && second.totalSavings === 41000 + 58000 + 60000, 'year 3 = target; total = sum of the rows');
const noList = vm.runInContext('computeContractProjection', sb)(Object.assign({}, base, { currentYear: 2, quarter: 1, quarterlyActuals: [8000, null, null, null] }));
assert(noList.years[0].savings === 60000 && !noList.years[0].past, 'no list of earlier years: year 1 keeps its target');
// CSC share + client share = savings, in each row and in the total row. A presented report keeps its printed amounts (each rounded).
const project = vm.runInContext('computeContractProjection', sb);
const uneven = { annualTarget: 59091, escalationPct: 3.5, contractYears: 3, cscPct: 60, clientPct: 40, currentYear: 1, quarter: 2, quarterlyTargets: [9811, 12424, 28414, 8442], quarterlyActuals: [9055.6, 17892.4, null, null] };
const rowGap = (p) => p.years.concat({ savings: p.totalSavings, csc: p.totalCsc, client: p.totalClient }).map((r) => r.csc + r.client - r.savings);
const each = project(uneven), added = project(Object.assign({ sharesAdd: true }, uneven));
assert(rowGap(each).some((g) => g !== 0), 'each amount rounded by itself: a row is $1 off (the case of this test)');
assert(rowGap(added).every((g) => g === 0), 'sharesAdd: each row and the total add across: ' + rowGap(added));
assert(added.years.every((y, i) => y.savings === each.years[i].savings && Math.abs(y.csc - each.years[i].csc) <= 1 && Math.abs(y.client - each.years[i].client) <= 1) && added.totalSavings === each.totalSavings, 'the savings stay; a share moves by $1 at most');
let gaps = 0;
for (let target = 1000; target < 1400; target++) for (const pct of [50, 60, 65, 72.5, 100]) gaps += rowGap(project(Object.assign({}, uneven, { annualTarget: target + 0.37, cscPct: pct, clientPct: 100 - pct, sharesAdd: true }))).filter((g) => g !== 0).length;
assert(gaps === 0, '400 targets and 5 shares: every row adds across (' + gaps + ' gaps)');
const shares = vm.runInContext('wholeDollarShares', sb);
assert(JSON.stringify(shares(0, 0, 0)) === '{"csc":0,"client":0}' && JSON.stringify(shares(60.3, 40.2, 100.5)) === '{"csc":61,"client":40}', 'no savings: no shares; 100.50 prints 101 = 61 + 40');
assert(JSON.stringify(shares(500, 40, 100.5)) === '{"csc":500,"client":40}', 'two amounts that are not the parts of the savings are only rounded');
// The contract year of a report follows its months, never today's date. Contract start December 17, 2025, 3 years.
const yearOf = vm.runInContext('contractYearOfPeriod', sb);
[['2026-01', '2026-03', 1, 'first quarter of 2026'], ['2026-10', '2026-12', 1, 'last quarter of 2026: the anniversary is on December 17'], ['2026-01', '2026-12', 1, 'the year 2026'],
  ['2027-01', '2027-03', 2, 'first quarter of 2027'], ['2026-01', '2027-06', 2, 'report to date that ends in June 2027'], ['2028-10', '2028-12', 3, 'last quarter of 2028'],
  ['2029-01', '2029-03', 3, 'after the contract: the last year'], ['2025-01', '2025-12', 1, 'before the contract: the first year']].forEach((c) => {
  const got = yearOf('2025-12-17', 3, c[0], c[1]);
  assert(got === c[2], 'contract year of ' + c[3] + ': ' + got + ', expected ' + c[2]);
});
assert(yearOf('2026-07-01', 3, '2027-04', '2027-06') === 1 && yearOf('2026-07-01', 3, '2027-07', '2027-09') === 2, 'a start on July 1: the anniversary quarter begins year 2');
assert(yearOf(null, 3, '2026-01', '2026-03') === 1 && yearOf('', 3, '2026-01', '2026-03') === 1 && yearOf('2025-12-17', 3, '', '') === 1, 'no start or no months: year 1');
const src = fs.readFileSync(REPO + '/app/report-engine.js', 'utf8');
const fin = src.slice(src.indexOf('function rptPageFinancial('), src.indexOf('function rptPageFinancial(') + 9000);
const cp = src.slice(src.indexOf('function rptPageContractProjection('));
assert(/_rptContractProjection\(d\)/.test(fin) && /_rptContractProjection\(d\)/.test(cp), 'both pages call the shared projection');
assert(/sharesAdd: !\(d && d\.printed\)/.test(src) && !/computeCscSplit\(/.test(fin), 'the report passes sharesAdd only when it has no presented record; the Financial Summary splits through _rptCscSplit');
// The chart axis fits the savings billed to date; a presented report keeps the axis of its bars.
assert(/_maxBarVal = Math\.max\.apply\(null, d\.printed \? _qtrVals : _qtrVals\.concat\(actCumVal\)\)/.test(cp), 'contract chart: the axis fits the bars and the savings to date');
assert(!/computeMultiYearCscTotals\(/.test(fin) && !/computeMultiYearCscTotals\(/.test(cp.slice(0, 20000)), 'neither page builds its own multi-year total');
// The year of the baseline comes from the baseline months, never from "the year before the report".
const from = src.indexOf('function _rptBaselineYear(');
vm.runInContext(src.slice(from, src.indexOf('\n}', from) + 2), sb);
const baselineYear = vm.runInContext('_rptBaselineYear', sb);
const monthsOf = (year, first, last) => Array.from({ length: last - first + 1 }, (x, i) => year + '-' + String(first + i).padStart(2, '0'));
const later = { period: { year: 2027, yearMonths: monthsOf(2027, 1, 3) }, project: { blEnd: 'December 2025' }, buildings: [{ blMonths: monthsOf(2025, 1, 12) }, {}] };
assert(baselineYear(later) === '2025', 'report of 2027 on a baseline of 2025: ' + baselineYear(later));
const overNewYear = { period: { year: 2027, yearMonths: monthsOf(2027, 1, 3) }, project: { blEnd: 'June 2026' }, buildings: [{ blMonths: monthsOf(2025, 7, 12).concat(monthsOf(2026, 1, 6)) }] };
assert(baselineYear(overNewYear) === '2026' && baselineYear(overNewYear, monthsOf(2027, 7, 9)) === '2025' && baselineYear(overNewYear, monthsOf(2027, 1, 12)) === '2025 and 2026', 'baseline July 2025 to June 2026: the year of the calendar months asked for');
assert(baselineYear(Object.assign({ printed: {} }, overNewYear)) === '2026' && baselineYear({ period: { year: 2026 } }) === '2025', 'presented report: the year of the baseline end; no months: the year before');
// A cost heading names the baseline rate year only when the project has a baseline period.
Object.assign(sb, { _rptUnpresentedPeriod: () => false, _rptHasContract: () => true, _rptFullYear: () => false });
const headAt = src.indexOf('function _rptCostHeads('); vm.runInContext(src.slice(headAt, src.indexOf('\n}', headAt) + 2), sb);
const headOf = (blEnd, buildings) => sb._rptCostHeads({ project: { blEnd }, period: { year: 2026, yearMonths: monthsOf(2026, 1, 3) }, buildings, contract: {} }).bl;
assert(/2025/.test(headOf('December 2025', [{ blMonths: monthsOf(2025, 1, 12) }])) && !/20\d\d/.test(headOf('—', [{ blMonths: [] }])), 'cost heading: "2025 rates" with a baseline, no year with no baseline (' + headOf('—', [{ blMonths: [] }]) + ')');
// One month is written as one month; a project with no contract has no savings cell, never a $0.
sb._rptQSavTd = (v) => '<td>' + v + '</td>';
['_rptHasContract', '_rptQProjectSavTd', '_rptSumOfMonths', '_rptQMonthSpan'].forEach((name) => { const at = src.indexOf('function ' + name + '('); vm.runInContext(src.slice(at, src.indexOf('\n}', at) + 2), sb); });
assert(sb._rptSumOfMonths(3, '&nbsp;') === ', sum of 3&nbsp;months' && sb._rptSumOfMonths(1, ' ') === '' && sb._rptQMonthSpan('Jan', 'Sep', '–') === 'Jan–Sep' && sb._rptQMonthSpan('May', 'May', '–') === 'May', 'month count and month span of one month and of more months');
assert(/—/.test(sb._rptQProjectSavTd({ contract: { hasContract: false } }, 0)) && sb._rptQProjectSavTd({ contract: { hasContract: true } }, 0) === '<td>0</td>', 'savings cell: a dash with no contract, the value with a contract');
console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
