// tools/test-report-q3-presented-look-2026-12-05.js - the presented look of a quarterly report in the 'quarterly-2026-11' layout.
// SYNTHETIC data only. Run: node tools/test-report-q3-presented-look-2026-12-05.js
//   1. A quarterly page carries data-q-fit; showReportOverlay (Report History open and re-export) skips _rptApplyMinFontFloor for
//      such a page and keeps it for every other report (ASHRAE 36, proposal, board summary, agreement ...).
//   2. A presented record in that layout prints the Appendix A cost terms as the Final PDF of 2026-11-09 printed them; a
//      report with no record keeps the full terms; a record with no layout (Q1, Q2 2026) is not read by this layout.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; console.log('  ok   ' + msg); } else { failed++; console.log('  FAIL ' + msg); }
}
const src = fs.readFileSync(path.join(REPO, 'app/report-engine.js'), 'utf8').replace(/\r\n/g, '\n');
function fn(name) {
  const i = src.indexOf('\nfunction ' + name + '(');
  if (i < 0) throw new Error('no function ' + name);
  const j = src.indexOf('\n}\n', i);
  return src.slice(i + 1, j + 3);
}

// 1. showReportOverlay and the quarterly page marker
const calls = [];
const mkEl = () => ({
  style: {}, textContent: '', _html: '',
  set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html; },
  querySelector(sel) { return sel === '.rpt-page[data-q-fit]' && /<div class="rpt-page[^"]*" data-q-fit="1"/.test(this._html) ? {} : null; },
});
const els = { reportPages: mkEl(), reportOverlayTitle: mkEl(), reportOverlay: mkEl(), rptSaveBtn: mkEl(), rptXlsxBtn: mkEl() };
const box = {
  document: { getElementById: (id) => els[id] || null, body: { style: {} } },
  window: {}, _rptInjectUiPassOverrides() {}, _rptApplyMinFontFloor(el) { calls.push(el); },
};
vm.createContext(box);
vm.runInContext(fn('showReportOverlay'), box);
box.showReportOverlay('<div class="rpt-page" data-page="1">other report</div>', 'x');
assert(calls.length === 1, 'a report with no data-q-fit page gets the font floor (ASHRAE 36, proposal, board summary ... unchanged)');
box.showReportOverlay('<div class="rpt-page" data-q-fit="1" data-page="1">quarterly</div><div class="rpt-page" data-q-fit="1" data-page="2">q</div>', 'x');
assert(calls.length === 1, 'a quarterly page (data-q-fit) gets no font floor: reopen and re-export print as the preview prints');

const qSrc = fn('_rptQuarterReportHTML');
assert(qSrc.indexOf('data-q-fit="1"') > qSrc.indexOf('_rptQThSameCase(_rptQNoBreakMinus('), '_rptQuarterReportHTML marks every page it returns, as its last step');
const pagesIn = '<div class="rpt-pl">Page 1</div><div class="rpt-page" data-page="1" data-section="cover">a</div><div class="rpt-page rpt-cover" data-page="2">b</div>';
const marked = pagesIn.replace(/<div class="rpt-page([^"]*)"/g, '<div class="rpt-page$1" data-q-fit="1"');
assert((marked.match(/data-q-fit="1"/g) || []).length === 2 && marked.replace(/ data-q-fit="1"/g, '') === pagesIn, 'the marker is the only change to the page HTML (strip it: byte-equal)');
assert(src.split('data-q-fit').length - 1 === 4, 'data-q-fit appears in report-engine.js in 4 places only (marker, its comment, overlay check, its comment)');
['app/report-preview.js', 'app/report-pdf.js', 'app/agreement-engine.js'].forEach((f) => {
  if (fs.existsSync(path.join(REPO, f))) assert(!/data-q-fit/.test(fs.readFileSync(path.join(REPO, f), 'utf8')), f + ' does not read the marker');
});

// 2. the Appendix A cost terms
const ctx = vm.createContext({ WX_DD_BASE_F: 65, getCostBasisLabel: (b) => 'label-' + b, _escHtml: (s) => String(s), _rptKwActual: () => true });
vm.runInContext(fn('_rptUnpresentedQuarter') + fn('_rptHasValue') + fn('_rptNoTarget') + fn('_rptClientShareName') + fn('_rptPropaneUseWord') + fn('_rptQHasCom') + fn('_rptBaselineYear') + fn('_rptQTerms'), ctx);
const T = (d) => vm.runInContext('_rptQTerms', ctx)(d);
const base = { project: { client: 'Test School District' }, period: { type: 'quarterly', year: 2026 }, contract: { cscPct: 60, clientPct: 40, annualTarget: 2000 }, costBasis: 'energy' };
const rec = Object.assign({}, base, { printed: { x: 1 }, printedLayout: 'quarterly-2026-11' });
const t1 = T(rec);
assert(t1.baselineCost === 'Baseline cost is the sum of the energy charges billed for the same months of 2025.', 'record in the layout: baseline cost term as the Final printed it');
assert(t1.actualCost === 'Actual cost is the same sum for 2026.', 'record in the layout: actual cost term as the Final printed it');
const t2 = T(base);
assert(/^Baseline cost is the baseline use and kW at the rates of the same months of 2025\. Cost counts energy, kW and fixed charges/.test(t2.baselineCost), 'no record (Q4 and later): full baseline cost term kept');
assert(/^Actual cost is the same sum for 2026, on the same charges \(label-energy\)\.$/.test(t2.actualCost), 'no record: full actual cost term kept');
const t3 = T(Object.assign({}, base, { printed: { x: 1 }, printedLayout: null }));
assert(/on the same charges/.test(t3.actualCost) && /Cost counts/.test(t3.baselineCost), 'a record with no layout (Q1, Q2) is not read by the layout switch: terms unchanged');
// units: a presented report says "propane delivered", an unpresented one "propane" (2026-12-23, the propane words).
const keys = Object.keys(t1).filter((k) => k !== 'baselineCost' && k !== 'actualCost' && k !== 'units');
assert(keys.every((k) => t1[k] === t2[k]), 'every other term is equal with and without a record (' + keys.length + ' terms)');
assert(/printedCostTerms = !!\(d && d\.printed && _rptUnpresentedQuarter\(d\)\)/.test(fn('_rptQTerms')), 'the record test reuses _rptUnpresentedQuarter (no second layout test)');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
