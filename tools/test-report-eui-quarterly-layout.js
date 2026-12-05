// test-report-eui-quarterly-layout.js - two EUI defects of the quarterly layout of a presented record (synthetic data).
// A: the printed 'usage summary' site_eui cell of the quarterly layout is the QUARTER EUI; it must not replace the annualized
//    year-to-date totals (totals.euiBaseline / euiCurrent) that the benchmark page "All buildings" row prints. The earlier
//    presented look (record without the layout field) keeps the overlay.
// B: the EUI change % of a building is computed from the two EUI values (_rptEuiPct): + is a rise in use. No stored change cell is needed.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
let fails = 0;
function ok(c, m) { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; }
const engine = fs.readFileSync(path.join(root, 'app/report-engine.js'), 'utf8');
const printedSrc = fs.readFileSync(path.join(root, 'app/report-printed.js'), 'utf8');
function grab(name, src) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  let j = src.indexOf('{', src.indexOf(')', i)), depth = 0;
  for (; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}' && --depth === 0) break; }
  return src.slice(i, j + 1);
}
const ctx = { console, getPresentedPrintedValue: (cells, s, r, c, m, col) => cells[[s, r, c, m, col].join('|')] };
vm.createContext(ctx);
['_rptUnpresentedQuarter', '_rptEuiPct'].forEach((n) => vm.runInContext(grab(n, engine), ctx));
['_rptPV', '_rptPVn', '_rptPresentedLook', 'rptApplyPrintedToData'].forEach((n) => { const b = grab(n, printedSrc); ok(b.length > 0, n + ' exists'); vm.runInContext(b, ctx); });

function data(layout) {
  return {
    period: { type: 'quarterly', quarter: 3 },
    printedLayout: layout,
    printed: { 'usage summary|baseline|||site_eui': 8.87, 'usage summary|current|||site_eui': 9.54 },
    buildings: [],
    totals: { euiBaseline: 42.91, euiCurrent: 38.27, euiBaselineQ: 8.87, euiCurrentQ: 9.54 },
    project: { sqft: 1 },
    contract: { quarterlyTargets: [0, 0, 0, 0] },
    pollution: { pollutants: {}, equivalents: {}, inputs: {} },
  };
}
// A
const q = ctx.rptApplyPrintedToData(data('quarterly-2026-11'));
ok(q.totals.euiBaseline === 42.91 && q.totals.euiCurrent === 38.27, 'quarterly layout: annualized EUI totals (benchmark "All buildings" row) are not replaced by the printed quarter EUI');
ok(q.totals.euiBaselineQ === 8.87 && q.totals.euiCurrentQ === 9.54, 'quarterly layout: the quarter EUI totals stay (page 4 prints 8.87 / 9.54)');
const o = ctx.rptApplyPrintedToData(data(null));
ok(o.totals.euiBaseline === 8.87 && o.totals.euiCurrent === 9.54, 'earlier presented look (no layout field): the printed EUI still overlays the totals (as before)');
// the benchmark row reads the annualized totals
const bench = grab('_rptQBenchmarkPage', engine);
ok(/tBl = d\.totals\.euiBaseline/.test(bench) && !/euiBaselineQ/.test(bench), 'benchmark page "All buildings" row reads totals.euiBaseline / euiCurrent (annualized), not the quarter fields');
// B: sign convention: + = use rose (red), - = use fell (green)
const pairs = [[8.72, 9.59, 10.0], [12.73, 13.08, 2.7], [8.25, 7.04, -14.7], [5.59, 6.9, 23.4], [6.8, 9.13, 34.3], [5.45, 6.39, 17.2]];
pairs.forEach((p) => ok(Number(ctx._rptEuiPct(p[0], p[1]).toFixed(1)) === p[2], 'EUI change ' + p[0] + ' -> ' + p[1] + ' = ' + p[2] + '%'));
ok(/_rptEuiPct\(_pBlEui, _pCurEui\)/.test(engine), 'the quarterly layout computes the building EUI change from the two EUI values');

console.log(fails ? fails + ' FAILED' : 'ALL PASS');
process.exit(fails ? 1 : 0);
