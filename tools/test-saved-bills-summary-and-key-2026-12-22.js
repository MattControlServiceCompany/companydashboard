/**
 * test-saved-bills-summary-and-key-2026-12-22.js (backlog 2ec9cb32)
 * 1 A summary page (_notABill) never reaches en_pdf_bills: _saveSinglePDFBill refuses it before any write,
 *   _applyDupUpdate refuses it, _confirmGatedBillsForSave does not confirm it, saveQueuedBills counts it as
 *   skipped with the one sentence and never sends it to a save function.
 * 2 _savedBillContentKey: two sites of one transport statement (same account, period, total) are two bills;
 *   the same bill twice is one record.
 * Loads the REAL functions from app/bill-analysis.js into a Node vm. SYNTHETIC data only.
 * Usage: node tools/test-saved-bills-summary-and-key-2026-12-22.js
 */
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const { fnSource } = require('./bill-flags-sandbox.js');
const SRC = 'app/bill-analysis.js';
let fails = 0;
const check = (name, ok, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + detail));
  if (!ok) fails++;
};
const J = (x) => JSON.stringify(x);

const calls = { sset: [], saveMeter: 0, dupUpdate: 0, saveSingle: 0, summary: null, toast: [] };
const ctx = {
  console: { log() {}, warn() {}, error() {} },
  window: {},
  document: { getElementById: () => null },
  sget: () => [],
  sset: async (k, v) => calls.sset.push(k),
  showToast: (t) => calls.toast.push(t),
  _showSaveSummary: (entries) => (calls.summary = entries),
  renderQueueResults() {},
  renderMultiBillUI() {},
  renderPDFFields() {},
  _mbReviewLive: () => false,
  _ensureBatchPdfStored: async () => {},
  _saveBillToMatchedMeter: () => (calls.saveMeter++, 'dest'),
  _saveResultNeedsMeter: () => false,
  _saveResultDest: () => '',
  _handValuesKeptText: () => '',
  _isWeakDup: () => false,
  findMeterMatch: () => null,
  projects: [],
  pdfB64: null,
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'lib/bill-row.js'), 'utf8').split('\n').filter((l) => /BILL_SUMMARY_PAGE_TEXT =/.test(l)).join('\n'), ctx);
const names = ['_billPeriodLabel', '_summaryPageEntry', '_savedBillContentKey', '_findIdenticalUnassignedSavedBill', '_saveSinglePDFBill', '_applyDupUpdate', '_confirmGatedBillsForSave', 'saveQueuedBills'];
// the real functions; the save primitives under them are test doubles that count calls
vm.runInContext('const _saveInFlightByBill = new WeakMap(); const _billLandedOnMeter = new WeakSet(); var _saveSinglePDFBillCore = async () => { __calls.saveSingle++; return true; };', Object.assign(ctx, { __calls: calls }));
const ASYNC = ['_applyDupUpdate', 'saveQueuedBills'];
vm.runInContext(names.map((n) => (ASYNC.includes(n) ? 'async ' : '') + fnSource(SRC, n)).join('\n'), ctx);
const TEXT = vm.runInContext('BILL_SUMMARY_PAGE_TEXT', ctx);

(async () => {
  const summary = { UtilityCompany: 'Example Gas', AccountNumber: '5000001', _notABill: true, _gateTripped: true, _gateReasons: ['Summary page, not a bill'] };
  // 1a the single save refuses before any write
  let err = null;
  try {
    await ctx._saveSinglePDFBill(summary, 1);
  } catch (e) {
    err = e;
  }
  check('1a _saveSinglePDFBill rejects a summary page with the one sentence', err && err.message === TEXT, J(err && err.message));
  check('1a nothing is written and the core is not reached', calls.sset.length === 0 && calls.saveSingle === 0, J(calls));
  // 1b _applyDupUpdate
  err = null;
  try {
    await ctx._applyDupUpdate(0, summary, { locationType: 'saved', savedBillId: 'x' });
  } catch (e) {
    err = e;
  }
  check('1b _applyDupUpdate rejects a summary page', err && err.message === TEXT, J(err && err.message));
  // 1c Save Anyway does not confirm a summary page
  const gated = { UtilityCompany: 'Example Gas', _gateTripped: true };
  ctx.window._pdfMultiBills = [summary, gated];
  ctx._confirmGatedBillsForSave();
  check('1c Save Anyway confirms the held bill and not the summary page', gated._gateOverrideConfirmed === true && !summary._gateOverrideConfirmed, J([gated._gateOverrideConfirmed, summary._gateOverrideConfirmed]));
  // 1d the queue: a ticked summary page is skipped with the sentence, no save function is called
  const normal = { UtilityCompany: 'Example Gas', AccountNumber: '5000002', BillingPeriodStart: '01/01/2026', BillingPeriodEnd: '01/31/2026' };
  ctx.window._pdfQueue = { results: [{ pdfB64: null, bills: [summary, normal] }], batchProjId: 1 };
  ctx.window._pdfQueueRows = [
    { checked: true, bill: summary, resultIdx: 0, billIdx: 0, result: { pdfB64: null } },
    { checked: true, bill: normal, resultIdx: 0, billIdx: 1, result: { pdfB64: null } },
  ];
  calls.sset.length = 0;
  calls.saveSingle = 0;
  await ctx.saveQueuedBills();
  const entry = (calls.summary || []).find((e) => e.destination === TEXT);
  check('1d the queue lists the summary page as skipped with the sentence', entry && entry.status === 'skipped', J(calls.summary));
  check('1d the summary page is never sent to a save function; the normal bill is', calls.saveSingle === 1 && calls.dupUpdate === 0 && calls.saveMeter === 0, J(calls));
  check('1d the message names the summary page and does not say failed', calls.toast.some((t) => /1 summary page not saved/.test(t)) && !calls.toast.some((t) => /failed/.test(t)), J(calls.toast));

  // 2 the content key
  const siteA = { AccountNumber: '7000001', BillingPeriodStart: '01/01/2026', BillingPeriodEnd: '01/31/2026', TotalCurrentCharges: '285.50', kWhConsumed: '', MeterNumber: 'M-1', ServiceAddress: '1 TEST RD' };
  const siteB = { ...siteA, MeterNumber: 'M-2', ServiceAddress: '2 TEST RD' };
  const same = (x, y) => J(ctx._savedBillContentKey(x)) === J(ctx._savedBillContentKey(y));
  check('2 two sites with the same account, period and total have different keys', !same(siteA, siteB), J(ctx._savedBillContentKey(siteA)));
  check('2 the same bill twice has one key', same(siteA, { ...siteA }), '');
  let list = [];
  for (let i = 0; i < 27; i++) {
    const found = ctx._findIdenticalUnassignedSavedBill(list, { ...siteA });
    if (!found) list.push({ id: 'pb' + i, projId: null, ...siteA });
  }
  check('2 the same bill 27 times gives one record', list.length === 1, String(list.length));
  const foundB = ctx._findIdenticalUnassignedSavedBill(list, siteB);
  check('2 the second site is not found as the first', foundB === null, J(foundB));
  console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
