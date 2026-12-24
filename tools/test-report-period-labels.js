// test-report-period-labels.js — Financial Summary page labels follow the report period (synthetic data).
// Annual (twelve months): "Annual Savings vs Baseline", column YEAR, CSC table = Year + N-Year Total (no ANNUALIZED).
// Other months (custom, to date, a part of a year): the months are named, no "Annual", no "Quarterly", the target of the same months.
// Quarterly: output unchanged (Quarterly heading, QUARTER + ANNUALIZED + N-Year Total).
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
let fails = 0;
function ok(c, m) { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; }
const src = fs.readFileSync(path.join(root, 'app/report-engine.js'), 'utf8');
function grab(name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  let j = src.indexOf('{', src.indexOf(')', i)), depth = 0;
  for (; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}' && --depth === 0) break; }
  return src.slice(i, j + 1);
}
const ctx = { console, Math, Number, String, Object, Array, Date, isFinite, parseFloat, JSON, parseInt,
  rptPage: (n, t, body) => body };
vm.createContext(ctx);
['computations/savings.js', 'computations/csc.js', 'computations/weather-refresh.js', 'lib/formatting.js', 'app/report-printed.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx));
['_rptUnpresentedPeriod', '_rptFullYear', '_rptPeriodName', '_rptPeriodTarget', '_rptSavingsContract', '_rptHasContract', '_rptNotBilled', '_rptBaselineYear', '_rptBilledToDateWords', '_rptCostWords', '_rptNoContractCost', '_rptEnergyUseLine', '_rptQSavingsFormula', '_rptQMonthYear', '_rptQMonthName', '_rptUnit', '_rptQuarterLabel', '_rptPeriodWords', '_rptContractProjection', '_rptBldgCostShown', '_rptQSavCls', '_rptPctBasisText', '_rptCostHeads', '_rptQNote', '_rptBilledToDate', '_rptBuildingTarget', '_rptResultKind', '_rptUnpresentedQuarter', '_rptNoTarget', '_rptClientShareName', '_rptMeasuredTotal', '_rptMeasuredPct', '_rptResultOf', '_rptResultVar', 'rptPageFinancial', '_rptCountWord', '_rptEuiPct', '_rptShown', '_rptShownCompute', '_rptShownUse', '_rptShownMonthUse', '_rptShownMeterUse', '_rptShownMonthSum', '_rptShownCost', '_rptShownCostColumn', '_rptShownBaselineMonths'].forEach((n) => vm.runInContext(grab(n), ctx));
vm.runInContext("var _RPT_SHOWN_FUELS = [{ k: 'electric', com: 'Electric', series: { bl: ['kwhBl', 'bl'], cur: ['kwhCur', 'cur'], kwBl: ['kwBl', 'kwBl'], kwCur: ['kwCur', 'kwCur'] } }, { k: 'gas', com: 'Gas', series: { bl: ['thermsBl', 'bl'], cur: ['thermsCur', 'cur'] } }, { k: 'propane', com: 'Propane', series: { bl: ['galBl', 'bl'], cur: ['galCur', 'cur'] } }]; var _rptShownMemo = typeof WeakMap === 'function' ? new WeakMap() : null;", ctx);

// The Savings to Date vs Projected table needs the full report data; tools/test-report-q3-review-findings.js checks it on real data.
vm.runInContext("function _rptQFacts() { return {}; } function _rptQSavingsToDateTable() { return '<table></table>'; }", ctx);

function data(type, months) {
  const b = { name: 'Bldg A', sqft: 1000, blCost: 1000, curCost: 800, savings: 200, savingsPct: 20, status: 'on_track' };
  return {
    period: { type, quarter: type === 'quarterly' ? 2 : null, year: 2026, yearMonths: (months || [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).map((mo) => '2026-' + String(mo).padStart(2, '0')) },
    contract: { hasCsc: true, cscPct: 60, clientPct: 40, years: 3, quarterlyTargets: [50, 50, 50, 50], annualTarget: 200, periodTarget: months ? months.length * 200 / 12 : 200,
      escalation: 0, quarterlyActuals: type === 'quarterly' ? [100, 100, null, null] : null },
    totals: { savings: 200, savingsPct: 20, blCost: 1000, curCost: 800, kwhBl: 1, kwhCur: 1, thermsBl: 1, thermsCur: 1, propaneBl: 0, propaneCur: 0 },
    buildings: [b], project: { sqft: 1000 },
  };
}
function run(type, months) { try { return ctx.rptPageFinancial(1, data(type, months)); } catch (e) { return 'ERR ' + e.message; } }
const a = run('annual'), q = run('quarterly');
ok(typeof a === 'string' && a.indexOf('ERR') !== 0, 'annual renders (' + String(a).slice(0, 60) + ')');
ok(/<h2>Annual Savings vs Baseline<\/h2>/.test(a), 'annual heading "Annual Savings vs Baseline"');
ok(!/Quarterly Savings/.test(a), 'annual has no "Quarterly Savings"');
ok(!/>Quarter</.test(a), 'annual has no "Quarter" column');
ok(/>Year</.test(a), 'annual has "Year" column');
ok(/Percent saved = savings (÷|&divide;) baseline cost/.test(a), 'annual Financial Summary states the percent basis');
ok(!/Annualized/.test(a), 'annual CSC table has no Annualized column');
ok(/3-Year Total/.test(a), 'annual CSC table keeps 3-Year Total');
ok(/<h2>Quarterly Use and Cost vs Baseline<\/h2>/.test(q), 'quarterly heading names use and cost (quarter not presented)');
ok(/<h2>Savings to Date vs Projected<\/h2>/.test(q), 'quarterly Financial Summary prints Savings to Date vs Projected (quarter not presented)');
ok(/>Quarter</.test(q) && /Year 1/.test(q) && /3-Year total/.test(q), 'quarterly columns: Quarter, Year 1, 3-Year total');
// Six months of a custom report: the target cost of the building is its baseline cost less the target of the six months ($100), not of the year.
const p = run('custom', [1, 2, 3, 4, 5, 6]);
ok(/<h2>Savings vs Baseline<\/h2>/.test(p) && />Period</.test(p), 'custom: heading "Savings vs Baseline", column "Period"');
ok(!/Annual Savings|Quarterly|>Year<|>Quarter</.test(p), 'custom: no "Annual Savings", "Quarterly", "Year" or "Quarter" column');
ok(/January to June 2026 Actual Savings/.test(p), 'custom: the compensation row names the months');
ok(/\$900</.test(p), 'custom: projected cost $900 = $1,000 less the $100 target of its six months');
const names = (type, yms) => ctx._rptPeriodName({ period: { type, quarter: 3, year: 2026, yearMonths: yms } });
ok(names('quarterly', []) === 'Q3 2026', 'name of a quarter: ' + names('quarterly', []));
ok(names('custom', ['2026-05']) === 'May 2026', 'name of one month: ' + names('custom', ['2026-05']));
ok(names('custom', ['2026-11', '2026-12', '2027-01']) === 'November 2026 to January 2027', 'name over two years: ' + names('custom', ['2026-11', '2026-12', '2027-01']));
ok(names('annual', data('annual').period.yearMonths) === '2026' && names('annual', ['2026-01', '2026-02']) === 'January to February 2026', 'an annual report of a full year is the year, of two months the months');
console.log(fails ? 'FAILED ' + fails : 'ALL PASSED');
process.exit(fails ? 1 : 0);
