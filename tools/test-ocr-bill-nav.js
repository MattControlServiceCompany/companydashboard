// Item #12: the multi-account view opens on Bill 1 and has Previous / Next.
const fs = require('fs');
const sb = require('./ocr-sandbox.js')();
let bad = 0;
const ok = (c, l) => { if (!c) { bad++; console.error('FAIL ' + l); } else console.log('PASS ' + l); };
// 3 synthetic bills; the bill numbers (rows order) are set as the review would set them.
sb.window._pdfMultiBills = [{ AccountNumber: 'TST-0003' }, { AccountNumber: 'TST-0001' }, { AccountNumber: 'TST-0002' }];
sb.vm = require('vm');
require('vm').runInContext('_mbRowOrder = {0:3,1:1,2:2}', sb);
ok(sb.get('_mbBillIdxAtNo')(1) === 1 && sb.get('_mbBillIdxAtNo')(3) === 0 && sb.get('_mbBillIdxAtNo')(9) === -1, 'bill number to index');
// The compact bill row (Previous / Next, drawn by _pdfRenderRailCompact from the rail model): the first bill has no Previous, the last has no Next.
const compact = (selNo) => {
  const box = { innerHTML: '' };
  sb.document.getElementById = (id) => (id === 'pdfRailCompact' ? box : null);
  const rows = [1, 2, 3].map((no) => ({ i: no - 1, no, group: 'B', label: 'Electric', cls: 'new', word: 'Ready', sel: no === selNo }));
  sb.get('_pdfRenderRailCompact')({}, { rows });
  return box.innerHTML;
};
const first = compact(1), last = compact(3), mid = compact(2);
ok(/<button[^>]*disabled>Previous</.test(first) && !/<button[^>]*disabled>Next</.test(first), 'first bill: Previous off, Next on');
ok(/<button[^>]*disabled>Next</.test(last) && !/<button[^>]*disabled>Previous</.test(last), 'last bill: Next off, Previous on');
ok(!/disabled/.test(mid), 'middle bill: both on');
// stepping goes to the neighbour by bill number
let went = null;
sb.selectMultiBill = (i) => (went = i);
require('vm').runInContext('selectMultiBill = function(i){ globalThis.__w = i; }; _pdfCommOf = function(){return "x"};', sb);
sb.get('_mbStepBill')(1, 1);
ok(sb.__w === 2 || (sb.window && sb.__w === 2) || require('vm').runInContext('globalThis.__w', sb) === 2, 'Next from Bill 1 opens Bill 2');
const src = fs.readFileSync(__dirname + '/../app/bill-analysis.js', 'utf8');
ok(/_mbBillIdxAtNo\(1\)/.test(src), 'extraction opens on Bill 1');
process.exit(bad ? 1 : 0);
