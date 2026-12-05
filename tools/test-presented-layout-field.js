// test-presented-layout-field.js - a presented record names the layout it was printed in (synthetic data).
// A record with layout 'quarterly-2026-11' keeps the quarterly layout (and the quarterly look); a record with no layout
// field keeps the earlier presented layout. A report with no record is in the quarterly layout. One reader: _rptUnpresentedQuarter.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
let fails = 0;
function ok(c, m) { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; }
const src = fs.readFileSync(path.join(root, 'app/report-engine.js'), 'utf8');
function grab(name, src) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  let j = src.indexOf('{', src.indexOf(')', i)), depth = 0;
  for (; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}' && --depth === 0) break; }
  return src.slice(i, j + 1);
}
const printedSrc = fs.readFileSync(path.join(root, 'app/report-printed.js'), 'utf8');
const LAYOUT_ID = 'quarterly-2026-11';
const ctx = { console, getPresentedNotice: () => 'NOTICE' };
vm.createContext(ctx);
['_rptUnpresentedQuarter', '_rptPresentedLook', '_rptPresentedNoticeOf'].forEach((n) => {
  const body = grab(n, n === '_rptUnpresentedQuarter' ? src : printedSrc);
  ok(body.length > 0, n + ' exists');
  vm.runInContext(body, ctx);
});

const LAYOUT = LAYOUT_ID;
const cells = { 'building table|Total Portfolio|||baseline_cost': 1 };
const quarterly = { period: { type: 'quarterly' }, project: { id: 1 } };
const noRecord = Object.assign({}, quarterly, { printed: null, printedLayout: null });
const oldRecord = Object.assign({}, quarterly, { printed: cells, printedLayout: null }); // Q1, Q2: no layout field
const newRecord = Object.assign({}, quarterly, { printed: cells, printedLayout: LAYOUT }); // the Q3 record
const annualRecord = { period: { type: 'annual' }, project: { id: 1 }, printed: cells, printedLayout: null };
const annualNone = { period: { type: 'annual' }, project: { id: 1 }, printed: null, printedLayout: null };

ok(ctx._rptUnpresentedQuarter(noRecord) === true, 'no record: quarterly layout');
ok(ctx._rptUnpresentedQuarter(oldRecord) === false, 'record without layout field: earlier presented layout');
ok(ctx._rptUnpresentedQuarter(newRecord) === true, 'record with the layout field: quarterly layout');
ok(ctx._rptUnpresentedQuarter(annualRecord) === false && ctx._rptUnpresentedQuarter(annualNone) === false, 'annual report: never the quarterly layout');
ok(ctx._rptUnpresentedQuarter(Object.assign({}, newRecord, { printedLayout: 'other' })) === false, 'a layout id the code does not know: earlier presented layout');

ok(ctx._rptPresentedLook(noRecord) === false, 'no record: no presented look');
ok(ctx._rptPresentedLook(oldRecord) === true, 'record without layout field: presented look');
ok(ctx._rptPresentedLook(newRecord) === false, 'record with the layout field: quarterly look (no presented wording)');
ok(ctx._rptPresentedLook(annualRecord) === true, 'annual report with a record: presented look (as before)');

ok(ctx._rptPresentedNoticeOf(noRecord, ['2026-07']) === 'NOTICE', 'no record: the notice function is asked (as before)');
ok(ctx._rptPresentedNoticeOf(oldRecord, ['2026-07']) === 'NOTICE', 'record without layout field: notice shown (as before)');
ok(ctx._rptPresentedNoticeOf(newRecord, ['2026-07']) === '', 'record with the layout field: no notice line (the layout was printed without one)');
ok(ctx._rptPresentedNoticeOf(annualRecord, ['2026-01']) === 'NOTICE', 'annual report: notice shown (as before)');

// The data object carries the layout of its record, read in one place.
ok(/printedLayout: \(getPresentedRecordFor\(projId, _reportYMsSorted\) \|\| \{\}\)\.layout \|\| null/.test(src), 'collectReportData copies record.layout to d.printedLayout');
ok(src.split(LAYOUT_ID).length === 3 && printedSrc.indexOf(LAYOUT_ID) < 0, 'the layout id appears in one function only (plus its comment): no second switch');

console.log(fails ? fails + ' FAILED' : 'ALL PASS');
process.exit(fails ? 1 : 0);
