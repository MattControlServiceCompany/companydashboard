// test-report-q3-pinned-pages.js - printed cells of a presented quarterly record for the report pages that otherwise show current math
// (synthetic data only). Cells: 'baseline data' (Building Baseline Data cost cells), 'fuel detail' (fuel pages: building and meter rows),
// 'ytd trend' (Year-to-Date Monthly Trend months). A report with no such cell is unchanged.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
let fails = 0;
function ok(c, m) { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; }
const engine = fs.readFileSync(path.join(root, 'app/report-engine.js'), 'utf8');
const printedSrc = fs.readFileSync(path.join(root, 'app/report-printed.js'), 'utf8');
const fmtSrc = fs.readFileSync(path.join(root, 'lib/formatting.js'), 'utf8');
function grab(name, src) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  let j = src.indexOf('{', src.indexOf(')', i)), depth = 0;
  for (; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}' && --depth === 0) break; }
  return src.slice(i, j + 1);
}
function between(src, from, to) {
  const i = src.indexOf(from), j = src.indexOf(to, i);
  return src.slice(i, j);
}
const ctx = { console, WeakMap, getPresentedPrintedValue: (cells, s, r, c, m, col) => (Object.prototype.hasOwnProperty.call(cells, [s, r, c, m, col].join('|')) ? cells[[s, r, c, m, col].join('|')] : undefined) };
vm.createContext(ctx);
vm.runInContext(grab('_rptApportion', fmtSrc), ctx);
['_rptUnpresentedQuarter', '_rptShown', '_rptShownCompute'].forEach((n) => { const b = grab(n, engine); ok(b.length > 0, n + ' exists'); vm.runInContext(b, ctx); });
vm.runInContext(between(engine, 'var _RPT_SHOWN_FUELS', 'var _rptShownMemo'), ctx);
vm.runInContext('var _rptShownMemo = null;', ctx);
['_rptPV', '_rptPVn'].forEach((n) => vm.runInContext(grab(n, printedSrc), ctx));
vm.runInContext(between(printedSrc, 'var _RPT_PRINTED_BL_COLS', 'function rptApplyPrintedBaselineCells'), ctx);
vm.runInContext(grab('rptApplyPrintedBaselineCells', printedSrc), ctx);

// ---- A: Building Baseline Data cells
const heads = ['Month', 'Normalized kWh', 'Electric Cost', 'Normalized therms', 'Billed therms', 'Average $/Therm', 'Gas Cost', 'Total Utility'];
const mk = () => {
  const rows = [];
  ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].forEach((m) => rows.push([m, '10', '$1.00', '5', '3', '$0.500', '$2.00', '$3.00']));
  rows.push(['TOTAL', '120', '$12.00', '60', '36', '$0.500', '$24.00', '$36.00']);
  return rows;
};
{
  const rows = mk();
  const d = { printed: { 'baseline data|b1||Jan|electric_cost': 9661.01, 'baseline data|b1||Total|electric_cost': 175090.4, 'baseline data|b1||Feb|avg_per_therm': 0.798, 'baseline data|b1||Jun|gas_cost': '\u2014', 'baseline data|b1||Jun|billed_therms': '\u2014', 'baseline data|b1||Dec|total_utility': 14005.15, 'baseline data|b2||Jan|electric_cost': 1 } };
  ctx.rptApplyPrintedBaselineCells(d, 'b1', heads, rows);
  ok(rows[0][2] === '$9,661.01', 'electric cost of Jan prints the cell with 2 decimals and $ ($9,661.01), got ' + rows[0][2]);
  ok(rows[12][2] === '$175,090.40', 'Total row reads the Total cell, got ' + rows[12][2]);
  ok(rows[1][5] === '$0.798', '$/therm prints 3 decimals, got ' + rows[1][5]);
  ok(rows[5][6] === '\u2014' && rows[5][4] === '\u2014', 'a printed dash prints as a dash (gas cost, billed therms)');
  ok(rows[11][7] === '$14,005.15', 'total utility of Dec, got ' + rows[11][7]);
  ok(rows[2][2] === '$1.00' && rows[0][6] === '$2.00' && rows[0][1] === '10', 'a cell with no printed figure keeps the table text; other columns untouched');
  const other = mk(); ctx.rptApplyPrintedBaselineCells(d, 'b3', heads, other);
  ok(JSON.stringify(other) === JSON.stringify(mk()), 'a building with no cells is unchanged');
  const none = mk(); ctx.rptApplyPrintedBaselineCells({}, 'b1', heads, none); ctx.rptApplyPrintedBaselineCells(null, 'b1', heads, none);
  ok(JSON.stringify(none) === JSON.stringify(mk()), 'a report with no printed record is unchanged');
}

// ---- B: fuel costs of a building
function fuelData(printed) {
  const month = (ym, bl, cur) => ({ month: ym, bl: bl, cur: cur });
  return {
    period: { type: 'quarterly', quarter: 3, yearMonths: ['2026-07'] },
    printedLayout: 'quarterly-2026-11',
    printed: printed,
    rawBills: [{ building: 'B One', commodity: 'Electric', ym: '2026-07', amount: 1000 }, { building: 'B One', commodity: 'Gas', ym: '2026-07', amount: 100 }],
    buildings: [{
      id: 'b1', name: 'B One', blCost: 700, curCost: 800,
      electric: { kwhBl: 10, kwhCur: 11, kwBl: 1, kwCur: 1, costBl: 600, monthly: [month('2026-07', 10, 11)] },
      gas: { thermsBl: 5, thermsCur: 4, costBl: 100, monthly: [month('2026-07', 5, 4)] },
      propane: { galBl: 0, galCur: 0, costBl: 0, monthly: [] },
    }],
  };
}
{
  const pinned = fuelData({ 'fuel detail|b1|electric||baseline_cost': 600, 'fuel detail|b1|gas||baseline_cost': 100, 'fuel detail|b1|electric||actual_cost': 700, 'fuel detail|b1|gas||actual_cost': 100 });
  const s = ctx._rptShown(pinned);
  ok(s.cost.cur.b1.electric === 700 && s.cost.cur.b1.gas === 100 && s.cost.bl.b1.electric === 600 && s.cost.bl.b1.gas === 100, 'printed fuel cells are the fuel costs of the building');
  ok(s.cost.cur.b1.propane === 0 && s.cost.bl.b1.propane === 0, 'a fuel with no use gets no cost forced into it from the printed total (propane is 0, not negative)');
  ok(s.cost.cur.b1.total === 800, 'the building total stays the printed building total (' + s.cost.cur.b1.total + ')');
  const free = ctx._rptShown(fuelData(null));
  const sum = free.cost.cur.b1.electric + free.cost.cur.b1.gas + free.cost.cur.b1.propane;
  ok(free.cost.cur.b1.total === 800, 'a presented record with no fuel cell keeps the earlier rule (building total ' + free.cost.cur.b1.total + ')');
  ok(sum === 800, 'with no fuel cell the fuels still add to the building total, as in the earlier code (' + sum + ')');
}

// ---- C: the pages read the cells (source checks)
ok(/rptApplyPrintedBaselineCells\(d, b\.id, heads, rows\)/.test(engine), 'the Baseline Data page of the report applies the printed cells');
ok(/'baseline data', b\.id, '', '', 'cost_per_sqft'/.test(engine), 'the Baseline Data page reads the printed cost per area');
ok(/printedTarget/.test(grab('_rptQBillGroups', engine)) && /'fuel detail'/.test(grab('_rptQBillGroups', engine)), 'the meter rows follow the printed fuel actual cost');
const fuelPage = grab('_rptQFuelDetailPages', engine);
ok(/_rptPVn\(d, 'fuel detail', b\.id, kind, '', 'use_change_pct'/.test(fuelPage), 'the fuel page building rows read the printed use change %');
ok(/totCh = _rptQChangePctTd\(exBl >= 10/.test(fuelPage), 'the fuel page total row use change % stays computed');
// the use change cell: a printed value wins, no cell keeps the computed one, a printed negative keeps its sign
{
  const f = (printed, fb) => ctx._rptPVn({ printed }, 'fuel detail', 'b1', 'gas', '', 'use_change_pct', fb);
  ok(f({ 'fuel detail|b1|gas||use_change_pct': -61.0 }, -61.05) === -61.0, 'printed use change -61.0 wins over the computed -61.05');
  ok(f({}, -61.05) === -61.05, 'no cell: the computed use change');
  ok(f({ 'fuel detail|b1|gas||use_change_pct': -97.4 }, null) === -97.4, 'a printed use change shows where the computed one is blank');
}
const ytd = grab('rptPageYearToDate', engine);
ok(/'ytd trend'/.test(ytd) && /!_rptPresentedLook\(d\)/.test(ytd), 'the Year-to-Date table reads the ytd trend cells in the quarterly layout only (the earlier presented look keeps its own path)');
console.log(fails ? fails + ' FAILED' : 'ALL PASS');
process.exit(fails ? 1 : 0);
