// tools/test-bsp-total-2026-12-03.js - SYNTHETIC values only. Pins the Building Savings Projection TOTAL (bspRecalc, app/utility-data.js):
// the TOTAL cell of "Total Projected Utility Savings $" and the "Total Projected Savings" card equal the sum of the period cells the
// table shows (all chosen years, quarterly view; the 12 months, monthly view). With measure savings and 3 years the total was Year 1 only.
// Run: node tools/test-bsp-total-2026-12-03.js (exit 0 = pass)
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'utility-data.js'), 'utf8').replace(/\u0000/g, '');
const a = src.indexOf('function bspRecalc(');
assert.ok(a >= 0, 'bspRecalc found');
const fnText = src.slice(a, a + /\r?\n}\r?\n/.exec(src.slice(a)).index + 3);
let n = 0;
const ok = (m) => { n++; console.log('PASS ' + m); };
const money = (t) => Number(t.replace(/[$,]/g, ''));

function run(view, years, msrSav, escPct) {
  const res = { innerHTML: '' };
  const vals = { 'bsp-savpct': '10', 'bsp-clipct': '40', 'bsp-cscpct': '60', 'bsp-years': String(years), 'bsp-escpct': String(escPct) };
  const sb = {
    document: { getElementById: (id) => (id === 'bsp-results' ? res : id in vals ? { value: vals[id] } : null) },
    projects: [{ id: 1 }],
    getProjectContract: () => ({ cscPct: 60 }),
    projHasContract: () => true,
    _bspPane: { b: { id: 'b1' }, projId: 1 },
    _bspView: view,
    _bspBaselineByCalMo: Array.from({ length: 12 }, (_, i) => 1000 + i * 10),
    _bspMsrSavByMo: msrSav,
    requestAnimationFrame: () => {},
  };
  vm.createContext(sb);
  vm.runInContext(fnText + '\nbspRecalc();', sb);
  const html = res.innerHTML; if (!html) throw new Error("no output");
  const rowCells = (label) => {
    const at = html.indexOf(label + '</td>');
    assert.ok(at >= 0, label + ' row found');
    const m = [null, html.slice(at, html.indexOf('</tr>', at))];
    return [...m[1].matchAll(/>(-?\$[\d,]+\.\d\d)<\/td>/g)].map((x) => money(x[1]));
  };
  const card = /Total Projected Savings<\/div>\s*<div[^>]*>\$([\d,.]+)<\/div>\s*<div[^>]*>(\d+%|—) of baseline/.exec(html);
  return { sav: rowCells('Total Projected Utility Savings $'), base: rowCells('Total Baseline Utility Spend $'), cardSav: money('$' + card[1]), cardPct: card[2] };
}
const sum = (xs) => xs.reduce((s, v) => s + v, 0);
const near = (x, y, m) => assert.ok(Math.abs(x - y) < 0.011, m + ': ' + x + ' vs ' + y);
const measures = Array.from({ length: 12 }, (_, i) => 200 + i * 5);

// quarterly, 3 years, measure savings (the case that showed Year 1 only)
{
  const r = run('quarterly', 3, measures, 3);
  assert.strictEqual(r.sav.length, 13, '12 quarter cells + total');
  near(r.sav[12], sum(r.sav.slice(0, 12)), 'quarterly total = sum of 12 cells');
  near(r.cardSav, r.sav[12], 'card = total cell');
  near(r.sav[12], 3 * sum(measures), 'measure savings repeat each year: 3 x Year 1');
  near(r.base[12], sum(r.base.slice(0, 12)), 'baseline total = sum of its cells');
  assert.strictEqual(r.cardPct, ((r.cardSav / r.base[12]) * 100).toFixed(0) + '%', 'card percent uses the baseline total');
  ok('quarterly, 3 years, measure savings: TOTAL and card = sum of the 12 quarter cells (' + r.sav[12] + ')');
}
// quarterly, 1 year and 2 years
for (const yrs of [1, 2]) {
  const r = run('quarterly', yrs, measures, 0);
  near(r.sav[r.sav.length - 1], sum(r.sav.slice(0, -1)), yrs + ' yr total = sum of cells');
  near(r.cardSav, r.sav[r.sav.length - 1], yrs + ' yr card = total');
  ok('quarterly, ' + yrs + ' year(s): TOTAL = sum of cells');
}
// quarterly, no measures (percent fallback) with escalation
{
  const r = run('quarterly', 3, null, 3);
  near(r.sav[12], sum(r.sav.slice(0, 12)), 'fallback total = sum of cells');
  near(r.cardSav, r.sav[12], 'fallback card = total');
  ok('quarterly, savings-percent fallback, escalation 3%: TOTAL = sum of cells');
}
// monthly: 12 months, total = sum of them, card = total
for (const m of [measures, null]) {
  const r = run('monthly', 3, m, 3);
  assert.strictEqual(r.sav.length, 13);
  near(r.sav[12], sum(r.sav.slice(0, 12)), 'monthly total = sum of 12 months');
  near(r.cardSav, r.sav[12], 'monthly card = total');
  ok('monthly (' + (m ? 'measures' : 'percent') + '): TOTAL = sum of the 12 months, card = TOTAL');
}
console.log('\n' + n + ' checks passed');
