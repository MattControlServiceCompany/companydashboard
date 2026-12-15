// OCR values space, open on Bill 1, Create meter on the bar. Synthetic data only.
const fs = require('fs');
const vm = require('vm');
const sb = require('./ocr-sandbox.js')();
let bad = 0;
const ok = (c, l) => { if (!c) { bad++; console.error('FAIL ' + l); } else console.log('PASS ' + l); };
const run = (c) => vm.runInContext(c, sb);
const src = fs.readFileSync(__dirname + '/../app/bill-analysis.js', 'utf8');

// #2: a file not open yet opens on Bill 1, even when an old index is left over; a pick stays within the file.
const rq = src.slice(src.indexOf('function renderQueueResults'), src.indexOf('function selectQueueFile'));
ok(/_pdfOpenedFor !== activeResult/.test(rq) && /_mbBillIdxAtNo\(1\)/.test(rq), 'queue view opens a new file on Bill 1');
ok(!/_pdfMultiIdx = window\._pdfMultiIdx \|\| 0/.test(rq), 'queue view does not keep the old index for a new file');
ok(/_pdfOpenedFor = null/.test(src.slice(src.indexOf('function selectQueueFile'), src.indexOf('function _fmtShortDate'))), 'switching file resets the open rule');

// #1 and #3 with 3 synthetic bills in 3 buildings; bills 2 and 3 have no building.
sb.window._pdfMultiBills = [{ AccountNumber: 'TST-0001', Commodity: 'Gas' }, { AccountNumber: 'TST-0002', Commodity: 'Water' }, { AccountNumber: 'TST-0003', Commodity: 'Water' }];
run('_mbRowOrder = {0:1,1:2,2:3}; _mbRowTargets = {}; _mbRowState = {}');
const nav = { multiAcct: true, idx: 0, bills: sb.window._pdfMultiBills, periods: [{ i: 0, lbl: 'p0' }, { i: 1, lbl: 'p1' }, { i: 2, lbl: 'p2' }], monthOf: {}, groups: [
  { acct: 'TST-0001', name: 'Bldg One', review: 0, types: [{ comm: 'Gas', idxs: [0] }] },
  { acct: 'TST-0002', name: 'Bldg Two', review: 0, types: [{ comm: 'Water', idxs: [1] }] },
  { acct: 'TST-0003', name: 'Bldg Three', review: 1, types: [{ comm: 'Water', idxs: [2] }] },
  { acct: 'TST-0004', name: 'Bldg Four', review: 0, types: [{ comm: 'Water', idxs: [] }] }] };
sb.window._pdfBuildingTab = 'TST-0001';
// The rail lists every bill (the rail model, _pdfRailModel): each one shows, with a bill open or not; no collapsed list, no toggle.
const cards = (h) => (h.match(/class="pdf-rail-row /g) || []).length;
run('_pdfBuildingName = function(b,a){ return "Bldg "+a; }; _pdfSaveKind = function(){ return "multiacct"; }; _mbReviewLive = function(){ return true; }; _mbBillSaveState = function(){ return "new"; }; _pdfDestIssue = function(){ return null; };');
sb.window._pdfBillWarnings = [{}, {}, { warnings: [{ level: 'error', message: 'Total is missing' }] }];
let h = sb.get('_pdfRailRowsHtml')(sb.get('_pdfRailModel')(nav));
ok(cards(h) === 3, 'all 3 bills listed (' + cards(h) + ')');
ok(!/Show all|Show fewer|pdf-bldgs-toggle/.test(h), 'no show-all / show-fewer toggle');
ok(/pdf-rail-row st-check/.test(h) && (h.match(/st-check/g) || []).length === 1, 'the bill with an issue is marked Check');
ok(/pdf-rail-row [^"]*sel/.test(h), 'selected bill is marked');
h = sb.get('_pdfRailRowsHtml')(sb.get('_pdfRailModel')(Object.assign({}, nav, { bills: [nav.bills[0]], periods: [nav.periods[0]] })));
ok(cards(h) === 1, 'one bill: one row');
ok(!/_pdfBldgsAll|_pdfToggleBldgs/.test(src), 'collapsed-list flag and toggle are removed from the code');

// #3: bar link plus Create meter button for no-building; no button for other issues.
run('_pdfDestIssue = function(b){ return b.AccountNumber === "TST-0001" ? null : { kind: "no-building", text: "No matching building or meter" }; }; _mbReviewLive = function(){ return true; }; _pdfBuildingName = function(b,a){ return "Bldg "+a; }; _buildDestCell = function(){ return "PICK"; };');
const bar = sb.get('_mbReviewBarHtml')();
ok((bar.match(/>Create building \+ meter</g) || []).length === 2, 'bar line has a Create meter button for each no-building bill');
ok(/onclick="_mbCreateForRow\(1\)"/.test(bar) && /onclick="_mbCreateForRow\(2\)"/.test(bar), 'button runs _mbCreateForRow (same function as the bill box)');
const box = sb.get('_pdfStatusCardHtml')(1).html;
ok(/onclick="_pdfClosePop\(\);_mbCreateForRow\(1\)"/.test(box), 'status card primary button runs the same function');
const gi = src.slice(src.indexOf('function _mbGoToIssue'), src.indexOf('window._mbGoToIssue'));
ok(/block: 'start'/.test(gi) && /kind === 'dest'/.test(gi), 'issue link scrolls the bill box top into view');
// ready bill: ONE primary button, and the Saves-to line under the sentence
const ready = sb.get('_pdfStatusCardHtml')(0).html;
ok(!/id="pdfPrimaryBtn"/.test(ready) && />Save this bill</.test(ready) && /class="pdf-card-dest"><div class="pdf-dest-line">/.test(ready), 'multi-building card: Save this bill is secondary (Save All is the one primary) and the Saves-to line shows');
process.exit(bad ? 1 : 0);
