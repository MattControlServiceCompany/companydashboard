// test-2026-12-09-no-orphan-spill-page.js - backlog 6e6dd1c9 (Matt 2026-12-09: "Try to fix the blank pages").
// 1. The building page of the Audit Report: when the page does not fit with the full photo, a smaller photo (then smaller rings) fits it, so the last
//    rows and the total do not print alone on a next page. When no size fits, the head the page had comes back (no page is saved, so nothing shrinks).
// 2. The Opportunities Summary: the last page of the table holds at least A36_SUM_MIN_LAST_ROWS rows, no row is dropped, the order stays.
// Synthetic data, the real functions of the flow engine.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '../app/report-engine.js'), 'utf8');
function slice(a, b) {
  const s = src.indexOf(a);
  const e = src.indexOf(b, s + a.length);
  if (s < 0 || e < 0) throw new Error('not found: ' + a);
  return src.slice(s, e);
}
const sb = {};
vm.createContext(sb);
vm.runInContext(slice('var A36_DET_FIG_MIN_SCALE', '// Words of the listed page text'), sb);
vm.runInContext(slice('var A36_DET_TABLE_GAP_H', 'function _a36DetBody'), sb);
vm.runInContext(slice('function _a36AuditFitHead', 'function _a36AuditBuildingTokens'), sb);
vm.runInContext(slice('var A36_AUDIT_PHOTO_SCALE =', '// The first sentence of a text'), sb);
vm.runInContext(slice('var A36_SUM_MIN_LAST_ROWS', 'var A36_SUM_TD'), sb);
const paginate = vm.runInContext('_a36DetPaginate', sb);
const fitOrKeep = vm.runInContext('_a36AuditFitHeadOrKeep', sb);
const constants = vm.runInContext('({ sizes: A36_AUDIT_FIT_SIZES, summaryMin: A36_SUM_MIN_LAST_ROWS, slack: A36_AUDIT_MEASURE_SLACK_H })', sb);

let failed = 0;
const check = (condition, message) => {
  console.log((condition ? 'PASS ' : 'FAIL ') + message);
  if (!condition) failed++;
};

// The sizes go from the larger to the smaller photo, then the rings; the text size is never touched.
const sizes = constants.sizes;
let sortedDown = true;
for (let i = 1; i < sizes.length; i++) {
  if (sizes[i].photo > sizes[i - 1].photo || sizes[i].ring > sizes[i - 1].ring) sortedDown = false;
}
check(sortedDown && sizes[0].photo < 0.62, 'the fit sizes get smaller step by step and start below the normal photo (0.62)');
check(sizes.every((size) => size.ring >= 48), 'no ring is smaller than 48 px');
check(/var photoSteps = A36_AUDIT_FIT_SIZES\.map/.test(src) && /_a36AuditFitHeadOrKeep\(tokens, headAt, headNow\(\)\.length, photoSteps, strictBudget\)/.test(src) && /var strictBudget = budget - A36_AUDIT_MEASURE_SLACK_H/.test(src), 'the building page runs the sizes only after the older steps and the compact rows, against the budget without the measuring slack');
check(/compactRows\) return A36_AUDIT_TD\.replace\('padding:5px 8px', 'padding:1px 8px'\) \+ ';line-height:1\.2'/.test(src) && /compactRows = true;\s+var compact = buildTable\(\);\s+tokens\.splice[^;]*;\s+tableToks = compact;\s+var photoSteps/.test(src), 'the compact table rows (1 px padding, line height 1.2, same text size) come before the photo steps');
check(!/RPT_MIN_TEXT_PX\s*=\s*[0-9]/.test(slice('function _a36AuditFitHead', 'function _a36AuditBuildingTokens')), 'the fit rule does not touch the text size');

// A building page: band 50, head (photo 214 full size; the smaller sizes make it 180, 150), rings 150 (90 at the smallest), table = 36 + 10 + 30 per row.
const BUDGET = 900;
function build(rowCount, headHeights) {
  const tokens = [{ type: 'block', html: 'band', estH: 50, keepNext: true }];
  const headAt = tokens.length;
  const headToken = (photoHeight, ringHeight) => [
    { type: 'block', html: 'photo', estH: photoHeight, keepNext: true },
    { type: 'block', html: 'rings', estH: ringHeight, keepNext: true },
  ];
  const fullHead = headToken(214, 150);
  fullHead.forEach((token) => tokens.push(token));
  const tbl = { open: '<table>', theadH: 36, title: null, pageChunks: [], first: null };
  const rows = [];
  for (let i = 0; i < rowCount; i++) rows.push({ type: 'row', html: i === rowCount - 1 ? 'TOTAL' : 'row' + i, estH: 30, tbl });
  tbl.first = rows[0];
  rows.forEach((token, i) => {
    token.keepNext = i < rows.length - 1;
    tokens.push(token);
  });
  const steps = headHeights.map((heights) => () => headToken(heights[0], heights[1]));
  const fitted = fitOrKeep(tokens, headAt, 2, steps, BUDGET);
  return { tokens, fitted, rows, tbl };
}
const headHeightOf = (tokens) => tokens.filter((token) => token.html === 'photo' || token.html === 'rings').reduce((sum, token) => sum + token.estH, 0);
const smallerSteps = [[180, 150], [150, 150], [150, 90]];

// 414 + 46 + 30 * rows. 14 rows = 880 fits at once; 16 rows = 940: the 180 photo (-34) gives 906 (no), the 150 photo (-64) gives 876 (yes).
let r = build(16, smallerSteps);
check(r.fitted && headHeightOf(r.tokens) === 300 && paginate(r.tokens, BUDGET).length === 1, 'a table 40 px too long fits one page with the second smaller photo, no spill page');
// 18 rows = 1000: only the smallest rings help (-124: 876 fits).
r = build(18, smallerSteps);
check(r.fitted && headHeightOf(r.tokens) === 240 && paginate(r.tokens, BUDGET).length === 1, 'a table 100 px too long fits one page with the smaller photo and the smaller rings');
// 25 rows: no size fits: the head the page had comes back (photo 214, rings 150) and the page still runs on.
r = build(25, smallerSteps);
check(!r.fitted && headHeightOf(r.tokens) === 364 && r.tokens.filter((t) => t.html === 'photo')[0].estH === 214, 'when no size fits, the full head comes back');
check(r.tokens.filter((token) => token.tbl).length === 25 && r.tokens.map((token) => token.html).join('|').indexOf('row0|row1|row2') > -1, 'no row is dropped and the order is the same');

// The Opportunities Summary: 53 rows of 24 px, a page budget of 700.
function summary(minLastRows) {
  const tbl = { open: '<table>', theadH: 30, title: { html: () => '', h: 40 }, pageChunks: [], first: null };
  if (minLastRows) tbl.minLastRows = minLastRows;
  const rows = [];
  for (let i = 0; i < 53; i++) rows.push({ type: 'row', html: 'r' + i, estH: 24, tbl, lib: 'Opportunities Summary' });
  tbl.first = rows[0];
  return paginate(rows, 700);
}
const plain = summary(0);
const lastRowsPlain = plain[plain.length - 1].length;
check(lastRowsPlain <= 3, 'the test table ends with ' + lastRowsPlain + ' rows alone on its last page without the minimum (the case that was found)');
const kept = summary(constants.summaryMin);
const lastRowsKept = kept[kept.length - 1].length;
check(kept.length === plain.length && lastRowsKept >= constants.summaryMin, 'with the minimum the last page holds ' + lastRowsKept + ' rows and the page count stays ' + kept.length);
const flat = [].concat.apply([], kept).map((token) => token.html);
check(flat.length === 53 && flat.every((html, i) => html === 'r' + i), 'all 53 rows print once, in order');
check(/sumToks\[0\]\.tbl\.minLastRows = A36_SUM_MIN_LAST_ROWS/.test(src), 'the Opportunities Summary sets the minimum on its table');

console.log(failed ? failed + ' FAILED' : 'ALL PASS');
process.exit(failed ? 1 : 0);
