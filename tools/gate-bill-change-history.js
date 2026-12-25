/**
 * gate-bill-change-history.js
 *
 * Gate: the Change history section of the Edit Billing Period window (the one History view, ChangeHistory.renderHtml in
 * app/change-history.js, with the bill labels and formats of _billHistoryHtml in app/csv-import.js). SYNTHETIC values only.
 * Rewritten 2026-12-03 (item 3ce20579): the section now shows kv_changes rows (who, when), not _auto_corrected_/_userCorrected_ records.
 *
 * Fails when:
 *   1. a bill with no recorded rows shows no plain sentence (or the sentence is missing the bill noun)
 *   2. a label, source, user or text value is not escaped
 *   3. a number is not formatted like the form fields (_billFmtNumber), or a currency like _billFmtCurrency
 *   4. a value with no schema label gets a split-letter label ("k Wh Consumed") instead of the schema label
 *   5. the order is not: "Value when history began" (or the added snapshot) first, then each change in time order with user and time
 *   6. "Value when history began" is shown for an added bill, or the original is called the PDF extraction
 *   7. the old section (_billChangeHistory, _billChangeHistoryHtml, _readCorrectionRecords) still exists anywhere in app/
 *
 * Usage: node tools/gate-bill-change-history.js [repo-root]
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..');
const rd = (f) => fs.readFileSync(path.join(REPO, f), 'utf8').split(String.fromCharCode(13)).join('');
const grab = (src, re) => {
  const m = re.exec(src);
  if (!m) throw new Error('source not found: ' + re);
  return m[0];
};
const ci = rd('app/csv-import.js');
const code = [
  rd('lib/formatting.js'),
  rd('lib/bill-row.js'),
  "function _billSchemaFor(){ return [{key:'kwh',label:'kWh Consumed',type:'number',pdfKey:'kWhConsumed'},{key:'totalCost',label:'Total',type:'currency',pdfKey:'TotalCurrentCharges'}]; }",
  grab(ci, /function _billFmtCurrency[\s\S]*?\n\}\n/),
  grab(ci, /function _billFmtNumber[\s\S]*?\n\}\n/),
  grab(ci, /function _billHistoryLabel[\s\S]*?\n\}\n/),
  grab(ci, /function _billHistoryFormat[\s\S]*?\n\}\n/),
  grab(ci, /function _billHistoryHtml[\s\S]*?\n\}\n/),
].join('\n');
const ctx = vm.createContext({ console, ChangeHistory: require(path.join(REPO, 'app', 'change-history.js')) });
vm.runInContext(code, ctx);
const html = (rows) => vm.runInContext('_billHistoryHtml', ctx)(rows, 'Electric');
const problems = [];
const row = (o) => Object.assign({ op: 'changed', changed_by: 'a@example.invalid', changed_at: '2026-03-02T15:04:00Z', source: 'Utility Data: edit bill' }, o);

const empty = html([]);
if (!/Change history/.test(empty) || !/No changes have been recorded for this bill/.test(empty)) problems.push('1: no plain sentence for a bill with no rows: ' + empty);

const h = html([
  row({ field: 'kwh', old_value: '1234567', new_value: '9876', changed_at: '2026-03-02T15:04:00Z' }),
  row({ field: 'totalCost', old_value: '1234.5', new_value: '<i>n/a</i>', changed_by: 'x<b>y@example.invalid', source: 'src<u>1</u>', changed_at: '2026-04-05T15:04:00Z' }),
  row({ field: 'Odd_Field', old_value: 1, new_value: 2, changed_at: '2026-04-06T15:04:00Z' }),
  row({ field: 'kWhConsumed', old_value: '5', new_value: '6', changed_at: '2026-04-07T15:04:00Z' }),
]);
if (/<i>|<\/i>|<b>y|<u>/.test(h)) problems.push('2: a value, user or source is not escaped');
if (!/1,234,567/.test(h) || !/9,876/.test(h)) problems.push('3: kWh not formatted as a number');
if (!/\$1,234\.50/.test(h) || !/&lt;i&gt;n\/a&lt;\/i&gt;/.test(h)) problems.push('3: currency not formatted or text not kept as escaped text');
if (!/kWh Consumed/.test(h) || /k Wh/.test(h)) problems.push('4: label for kwh / kWhConsumed is not the schema label');
if (!/Odd Field|Odd_Field/.test(h)) problems.push('4: a field with no schema entry has no label');
const iBegan = h.indexOf('Value when history began');
const iChanges = h.indexOf('>Changes<');
const inChanges = iChanges < 0 ? '' : h.slice(iChanges);
if (iBegan < 0 || iChanges < 0 || !(iBegan < iChanges)) problems.push('5: "Value when history began" does not come first');
const at = (text) => inChanges.indexOf(text);
if (!(at('9,876') >= 0 && at('9,876') < at('x&lt;b&gt;y@example.invalid') && at('x&lt;b&gt;y@example.invalid') < at('Odd') && at('Odd') < at('>6<'))) problems.push('5: changes are not in time order');
if (!/Mar 2, 2026/.test(h) || !/a@example\.invalid/.test(h)) problems.push('5: a change shows no user or time');
if (/PDF/i.test(h)) problems.push('6: the original is described with the PDF extraction');

const added = html([row({ op: 'added', field: null, old_value: null, new_value: { id: 'r1', kwh: '2000', note: 'n<b>', totalCost: '50' } })]);
if (/Value when history began/.test(added)) problems.push('6: an added bill shows "Value when history began"');
if (!/Added: original values/.test(added) || !/2,000/.test(added)) problems.push('6: an added bill does not show its snapshot');
if (/n<b>/.test(added)) problems.push('2: a snapshot value is not escaped');

// 8: corrections stored on the bill (old _auto_corrected_ / _userCorrected_ records) keep every fact: label, values, reason, user, date
const billRow = { kwh: 1100, startRead: 500, _auto_corrected_startRead: { original: '5000', corrected: 500, reason: 'Re-read <u>x</u>' }, _userCorrected_kwh: { original: 900, corrected: 1100, ts: '1790000000000', by: 'c@example.invalid' } };
const withCorr = vm.runInContext('_billHistoryHtml', ctx)([], 'Electric', billRow);
if (!/Correction recorded on the bill \(before change history\)/.test(withCorr)) problems.push('8: no plain label for corrections stored on the bill');
if (!/Start Read/.test(withCorr) || !/5,000/.test(withCorr) || !/Re-read &lt;u&gt;x&lt;\/u&gt;/.test(withCorr) || /<u>x/.test(withCorr)) problems.push('8: an automatic correction lost its label, value or (escaped) reason');
if (!/Changed by a user \(c@example\.invalid\)/.test(withCorr) || !/2026-/.test(withCorr)) problems.push('8: a user correction lost its user or date');
if (/Correction recorded/.test(vm.runInContext('_billHistoryHtml', ctx)([], 'Electric', { kwh: 5 }))) problems.push('8: a bill with no corrections shows the corrections label');
const failed = vm.runInContext('_billHistoryHtml', ctx)([], 'Electric', billRow, true);
if (!/Correction recorded on the bill/.test(failed) || !/could not be loaded/.test(failed) || /No changes have been recorded/.test(failed)) problems.push('8: a failed history read must still show the corrections, then the failure sentence (not the empty sentence)');

// 7: the old display must be gone (no compatibility path)
const gone = fs
  .readdirSync(path.join(REPO, 'app'))
  .filter((f) => /\.js$/.test(f))
  .filter((f) => /_billChangeHistory|_readCorrectionRecords|_READ_CORRECTION_LABELS/.test(rd('app/' + f)));
if (gone.length) problems.push('7: the old bill change history still exists in ' + gone.join(', '));

if (problems.length) {
  console.error('gate-bill-change-history FAIL\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log('gate-bill-change-history PASS');
