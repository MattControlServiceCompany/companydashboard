// The PDF / OCR multi-bill view: ONE saved-state function (_mbBillSaveState) read by the head, the pills, the footer,
// the chip and Save All; pills and bill numbers in PDF page order; two pills with one name show the account; the compare
// covers the water, sewer, stormwater and gas fields. Synthetic data only (node vm sandbox, no browser).
const vm = require('vm');
const sb = require('./ocr-sandbox.js')();
let bad = 0;
const ok = (c, l) => { if (!c) { bad++; console.error('FAIL ' + l); } else console.log('PASS ' + l); };
const run = (code) => vm.runInContext(code, sb);
run('findMeterMatch = function () { return null; };'); // no stored buildings in this sandbox
const mk = (acct, page, extra) =>
  Object.assign({ AccountNumber: acct, Commodity: 'Electric', BillingPeriodStart: '01/01/2026', BillingPeriodEnd: '01/31/2026', _pageStart: page }, extra || {});

// ---- 1. state: new / saved / changed / saved-now / skipped / held
sb.window._pdfMultiBills = [mk('A', 1), mk('B', 2), mk('C', 3), mk('D', 4), mk('E', 5), mk('F', 6)];
sb.window._pdfDupMap = {
  1: { diffFields: [], action: null },
  2: { diffFields: [{ key: 'kWhConsumed' }, { key: 'WaterCharge' }], action: null },
};
run('_mbRowState = {}; _mbRowTargets = {}; _mbInitFor = window._pdfMultiBills;');
sb.window._pdfMultiBills[3]._mbSaved = true;
run('_mbRowState[4] = { checked: true, skipped: true };');
sb.window._pdfMultiBills[5]._gateTripped = true;
const st = sb.get('_mbBillSaveState');
ok(st(0) === 'new', 'no stored bill is new: ' + st(0));
ok(st(1) === 'saved', 'stored, same values is saved: ' + st(1));
ok(st(2) === 'changed', 'stored, file differs is changed: ' + st(2));
ok(st(3) === 'saved-now', 'saved from this screen is saved-now: ' + st(3));
ok(st(4) === 'skipped', 'skipped by the user is skipped: ' + st(4));
ok(st(5) === 'held', 'gate tripped is held: ' + st(5));
ok(sb.get('_mbBillDiffCount')(2) === 2 && sb.get('_mbBillDiffCount')(1) === 0, 'differing value count of a changed bill');
// The words of a state are the rail words (_pdfBillRailState) and the card sentence (_pdfBillView): see the card checks below.
const c = sb.get('_mbSaveCounts')();
ok(c.total === 6 && c.saved === 2 && c.changed === 1 && c.fresh === 1 && c.skipped === 1 && c.held === 1, 'counts from the one state: ' + JSON.stringify(c));

// ---- 2. Save All counts only new and changed; More actions also act on saved
run('_mbRowState = {}; _mbRowTargets = {};');
for (let i = 0; i < 6; i++) run('_mbRowTargets[' + i + '] = { meter: { id: "m' + i + '" }, matchType: "identity" }; _mbRowState[' + i + '] = { checked: true, skipped: false };');
run('_mbRowState[4].skipped = true;');
const save = sb.get('_mbClassifyRows')();
ok(JSON.stringify(save.toSave) === '[0]', 'Save All saves new bills only (not saved, changed, saved-now, skipped): ' + JSON.stringify(save.toSave));
ok(JSON.stringify(save.gated) === '[5]', 'a checked held bill still blocks: ' + JSON.stringify(save.gated));
const forced = sb.get('_mbClassifyRows')('overwrite');
ok(forced.toSave.indexOf(1) >= 0 && forced.toSave.indexOf(2) >= 0 && forced.toSave.indexOf(0) >= 0 && forced.toSave.indexOf(3) < 0, 'Overwrite / Merge / Attach also act on saved and changed bills: ' + JSON.stringify(forced.toSave));
// 18 saved bills: nothing to save, button disabled and reads "Nothing to save"
sb.window._pdfMultiBills = [];
sb.window._pdfDupMap = {};
for (let i = 0; i < 18; i++) { sb.window._pdfMultiBills.push(mk('S' + (i % 3), i + 1, { BillingPeriodStart: '0' + ((i % 9) + 1) + '/01/2026' })); sb.window._pdfDupMap[i] = { diffFields: [], action: null }; }
run('_mbRowState = {}; _mbRowTargets = {}; _mbInitFor = window._pdfMultiBills; _mbRowOrder = {};');
for (let i = 0; i < 18; i++) run('_mbRowTargets[' + i + '] = { meter: { id: "m" }, matchType: "identity" }; _mbRowState[' + i + '] = { checked: false, skipped: false };');
const sum = sb.get('_mbReviewSummary')();
ok(sum.toSave === 0 && sum.disabled === true && sum.saved === 18 && sum.changed === 0, 'all saved: 0 to save, disabled: ' + JSON.stringify({ t: sum.toSave, d: sum.disabled, s: sum.saved }));
const bar = sb.get('_mbReviewBarHtml')();
ok(/18 bills · 18 saved · 0 changed · 0 to save/.test(bar), 'footer counts: ' + bar.replace(/<[^>]+>/g, '|').slice(0, 120));
ok(/disabled[^>]*>Nothing to save</.test(bar), 'button reads Nothing to save and is disabled');

// ---- 3. page order: pills and bill numbers
const bills = [
  mk('RK', 5, { ServiceAddress: 'x' }),
  mk('MT', 3),
  mk('BM', 1),            // first page of the file, last in the alphabet of nothing: must be the first pill
  mk('BM', 2, { Commodity: 'Water' }),
  mk('MS', 4),
];
const rank = sb.get('_pdfAcctRank')(bills);
ok(rank.BM === 0 && rank.MT === 1 && rank.MS === 2 && rank.RK === 3, 'account rank follows the first PDF page: ' + JSON.stringify(rank));
const groups = sb.get('_pdfGroupBills')(bills, [], true);
ok(groups.map((g) => g.acct).join(',') === 'BM,MT,MS,RK', 'pills follow PDF page order: ' + groups.map((g) => g.acct).join(','));
ok(groups[0].acct === 'BM', 'the account whose bills start on page 1 is the first pill');
// a bill with no page keeps its place by first appearance, after the paged ones
const loose = [mk('Z', null), mk('Y', 7), mk('X', null)];
ok(sb.get('_pdfGroupBills')(loose, [], true).map((g) => g.acct).join(',') === 'Y,Z,X', 'bills without a page go last, in order of appearance');
// bill numbers (Previous / Next) use the same order
sb.window._pdfMultiBills = bills;
sb.window._pdfDupMap = {};
run('_mbInitFor = null;');
run('_mbInitReview();');
const nos = bills.map((b, i) => sb.get('_mbBillNo')(i));
// building BM first (page 1; its water bill ranks before electric, the utility order of the pills), then MT, MS, RK
ok(nos.join(',') === '5,3,2,1,4', 'bill numbers follow the pill order: ' + nos.join(','));

// ---- 4. two pills with one name show the account number
const dupName = [mk('09-009002-00', 1, { ServiceAddress: '' }), mk('09-009003-00', 2, { ServiceAddress: '' })];
run('_pdfBuildingName = function () { return "Unmatched Bills"; };');
const dupGroups = sb.get('_pdfGroupBills')(dupName, [], true);
const nav = { multiAcct: true, idx: 0, bills: dupName, groups: dupGroups, periods: [{ i: 0, lbl: 'p0' }, { i: 1, lbl: 'p1' }], monthOf: { 0: 'Jan 2026', 1: 'Jan 2026' } };
sb.window._pdfMultiBills = dupName;
sb.__orig = { kind: sb.get('_pdfSaveKind'), state: sb.get('_mbBillSaveState'), dest: sb.get('_pdfDestIssue') };
run('_pdfSaveKind = function(){ return "multiacct"; }; _mbBillSaveState = function(){ return "new"; }; _pdfDestIssue = function(){ return null; };');
const pills = sb.get('_pdfRailRowsHtml')(sb.get('_pdfRailModel')(nav));
ok(/pdf-rail-grp" role="presentation">Unmatched Bills · 09-009002-00</.test(pills) && /pdf-rail-grp" role="presentation">Unmatched Bills · 09-009003-00</.test(pills), 'two Unmatched Bills groups in the rail show their account number');
const one = sb.get('_pdfRailRowsHtml')(sb.get('_pdfRailModel')(Object.assign({}, nav, { bills: [dupName[0]], periods: [nav.periods[0]] })));
ok(/pdf-rail-grp" role="presentation">Unmatched Bills</.test(one), 'a single group shows the name only');
run('_pdfSaveKind = __orig.kind; _mbBillSaveState = __orig.state; _pdfDestIssue = __orig.dest;'); // the stubs above are for this section only

// ---- 5. the compare covers water, sewer, stormwater and gas
const diff = sb.get('_buildDiffFields');
const stored = { start: '2026-01-01', end: '2026-01-31', waterCharge: '10.00', sewerCharge: '5.00', stormWaterCharge: '4.00', gasCharge: '20.00', fuelAdjustment: '1.00', waterUsage: '3000', sewerUsage: '3000', waterProtectionFee: '0.50' };
const keys = (ext) => diff(ext, stored).map((d) => d.key).join(',');
ok(keys({ WaterCharge: '10.00', SewerCharge: '5.00', StormWaterCharge: '4.00', GasCharge: '20.00', FuelAdjustment: '1.00', WaterUsage: '3000', SewerUsage: '3000', WaterProtectionFee: '0.50' }) === '', 'same line charges are not a difference');
ok(keys({ WaterCharge: '11.00' }) === 'WaterCharge', 'a changed water charge is a difference');
ok(keys({ SewerCharge: '6.00', StormWaterCharge: '5.00' }) === 'SewerCharge,StormWaterCharge', 'sewer and stormwater charges are compared');
ok(keys({ GasCharge: '21.00', FuelAdjustment: '2.00' }) === 'GasCharge,FuelAdjustment', 'gas charge and fuel adjustment are compared');
ok(keys({ WaterUsage: '4000', SewerUsage: '4000', WaterProtectionFee: '0.75' }) === 'WaterUsage,WaterProtectionFee,SewerUsage', 'usage and protection fee are compared: ' + keys({ WaterUsage: '4000', SewerUsage: '4000', WaterProtectionFee: '0.75' }));
const labels = sb.get('_DUP_FIELD_LABELS');
ok(['WaterCharge', 'WaterUsage', 'SewerCharge', 'SewerUsage', 'StormWaterCharge', 'WaterProtectionFee', 'GasCharge', 'FuelAdjustment'].every((k) => labels[k]), 'every added field has a label');

// ---- 6. the Save All confirm says what happens
const words = sb.get('_mbOverwriteWords');
ok(/only fills empty saved fields/.test(words(2, 'merge')) && /Overwrite all/.test(words(2, 'merge')), 'Merge all confirm: fills blanks only, points to Overwrite all');
const confSrc = require('fs').readFileSync(__dirname + '/../app/bill-analysis.js', 'utf8');
ok(/if \(action === 'merge' \|\| action === 'overwrite'\) \{\s+const nChange/.test(confSrc), 'Save All asks no confirm about changed bills: it never saves them');
ok(/replaces the saved values/.test(words(2, 'overwrite')), 'Overwrite all confirm: replaces the saved values');
ok(words(1, 'save').startsWith('1 saved bill has') && words(5, 'save').startsWith('5 saved bills have'), 'confirm count words');


// ---- 7. a changed bill is not in Save All: its head has Update saved bill and Keep saved values
{
  run('billMonth = function (b) { return b.start.slice(0, 7); };'); // the sandbox does not load computations/normalization.js
  const b2 = [mk('A', 1), mk('B', 2), mk('C', 3)];
  sb.window._pdfMultiBills = b2;
  sb.window._pdfDupMap = { 1: { diffFields: [{ key: 'WaterCharge' }], action: null }, 2: { diffFields: [], action: null } };
  run('_mbInitFor = null; _mbRowOrder = {}; _mbRowState = {}; _mbRowTargets = {};');
  run('_mbInitReview();');
  for (let i = 0; i < 3; i++) run('_mbRowTargets[' + i + '] = { meter: { id: "m' + i + '" }, proj: { name: "P" }, bldg: { id: "b", name: "B" }, matchType: "identity" };');
  const box = sb.get('_pdfStatusCardHtml')(1).html;
  ok(/1 value differs from the saved bill\./.test(box) && /Update saved bill/.test(box) && /Keep saved values/.test(box), 'changed bill card: 1 value differs from the saved bill + both buttons');
  ok(/_mbSaveRowClick\(1,'overwrite'\)/.test(box), 'Update saved bill overwrites this one bill');
  ok((box.match(/id="pdfPrimaryBtn"/g) || []).length === 1 && /id="pdfPrimaryBtn"[^>]*onclick="_pdfClosePop\(\);_mbSaveRowClick\(1,'overwrite'\)/.test(box), 'Update saved bill is the one primary button');
  ok(!/Include in Save All/.test(box), 'a changed bill has no Include in Save All box');
  ok(sb.get('_mbRowState')[1].checked === false && sb.get('_mbRowState')[2].checked === false, 'saved and changed bills start unchecked');
  run('_mbRowState[0].checked = true;'); // a new bill with an identity match starts checked (findMeterMatch is stubbed here)
  const bar2 = sb.get('_mbReviewBarHtml')().replace(/<[^>]+>/g, '|');
  ok(/3 bills \u00b7 1 saved \u00b7 1 changed \u2013 review \u00b7 1 to save/.test(bar2), 'footer: ' + bar2.slice(0, 100));
  sb.get('_mbKeepSavedValues')(1);
  ok(sb.get('_mbBillSaveState')(1) === 'saved', 'Keep saved values makes the bill saved for this session');
  ok(!/Update saved bill/.test(sb.get('_pdfStatusCardHtml')(1).html), 'after Keep the update button is gone');
}

// ---- 8. queue mode: the dup entry of a bill is read through _pdfDupView (local index -> flat index)
{
  const fileA = [mk('Q1', 1), mk('Q2', 2)];
  const fileB = [mk('Q3', 1), mk('Q4', 2)];
  sb.window._pdfQueue = { results: [{ bills: fileA }, { bills: fileB }] };
  sb.window._pdfMultiBills = fileB; // the file on screen: local 0,1 = flat 2,3
  sb.window._pdfDupMap = { 0: { diffFields: [], action: null }, 2: { diffFields: [{ key: 'WaterCharge' }], action: 'skip' } };
  run('_mbInitFor = null; _mbRowOrder = {}; _mbRowState = {}; _mbRowTargets = {};');
  run('_mbInitReview();');
  ok(sb.get('_mbDupEntry')(0) === sb.window._pdfDupMap[2], 'local bill 0 of file 2 reads flat entry 2 (not entry 0)');
  ok(sb.get('_mbDupEntry')(1) === null, 'local bill 1 has no stored bill (flat 3)');
  ok(sb.get('_pdfDestIssue')(fileB[0]) === null, '_pdfDestIssue: the skipped duplicate of file 2 has no destination issue');
  ok(sb.get('_pdfDestIssue')(fileB[1]) !== null, '_pdfDestIssue: bill without a match still has its issue (flat 0 entry is not read)');
  let res = null;
  sb.get('_mbSaveOneBill')(0).then((r) => { res = r; });
  // the skip check is synchronous before the first await
  setImmediate(() => {
    ok(res && res.status === 'skipped', '_mbSaveOneBill: reads the skip action through the same entry: ' + JSON.stringify(res));
    sb.window._pdfQueue = null;
    finish();
  });
}
// ---- 9. every save path re-reads the stored bills (one dup map for all views)
{
  const src9 = require('fs').readFileSync(__dirname + '/../app/bill-analysis.js', 'utf8');
  const body = (name) => { const a = src9.indexOf('async function ' + name + '('); const rest = src9.slice(a + 10); const m = rest.search(/\n(async )?function /); return src9.slice(a, a + 10 + (m < 0 ? rest.length : m)); };
  ok(/_mbRebuildDupMap\(\)/.test(body('savePDFAllBills')), 'savePDFAllBills re-reads the stored bills after it saves');
  ok(/_mbRebuildDupMap\(\)/.test(body('_dupBulkAction')), '_dupBulkAction re-reads the stored bills after it saves');
  ok(/_mbRebuildDupMap\(\)/.test(body('confirmMultiBuildingSave')) && /_mbRebuildDupMap\(\)/.test(src9.slice(src9.indexOf('async function _mbSaveRowClick'), src9.indexOf('window._mbSaveRowClick'))), 'Save All and Save this bill re-read the stored bills');
}
function finish() {
  process.exit(bad ? 1 : 0);
}
