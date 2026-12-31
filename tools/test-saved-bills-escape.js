/**
 * test-saved-bills-escape.js
 *
 * The two saved bill lists (the Saved Bills window, renderSavedBills, and the Saved Bills panel of a project, renderProjSavedBills)
 * show text that was read from a PDF (customer, account, address, supplier, dates, file name). That text must show as text and never
 * become markup. Runs the real functions in a Node vm with a stub page. SYNTHETIC data only.
 * Usage: node tools/test-saved-bills-escape.js
 */
const vm = require('vm');
const { fnSource, constSource } = require('./bill-flags-sandbox.js');
const formatting = require('../lib/formatting.js');
let fails = 0;
const check = (name, ok, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + detail));
  if (!ok) fails++;
};
const EVIL = '<img src=x onerror=alert(1)>"\'';
const bill = (id, extra) =>
  Object.assign(
    { id, savedAt: '2026-01-05T10:00:00Z', CustomerName: 'Cust ' + EVIL, AccountNumber: 'Acct ' + EVIL, ServiceAddress: 'Addr ' + EVIL, UtilityCompany: 'Supplier ' + EVIL, Commodity: 'Gas ' + EVIL, BillingPeriodStart: '2026-01-01', BillingPeriodEnd: EVIL, TotalCurrentCharges: '10.00', _sourceFile: 'C:/x/file ' + EVIL + '.pdf' },
    extra,
  );
function run(bills, grouped) {
  const els = { savedBillsList: { innerHTML: '' }, 'ptab-savedbills-body-1': { innerHTML: '' } };
  const ctx = vm.createContext({
    console,
    window: {},
    document: { getElementById: (id) => els[id] || null },
    projects: [{ id: 1, name: 'P' }],
    sget: (key, fallback) => (key === 'en_pdf_bills' ? bills : fallback),
    getUDBldgs: () => [{ id: 'b1', name: 'Hall ' + EVIL, meters: [{ id: 'm1', commodity: 'Gas', provider: 'Prov ' + EVIL, account: '1' }] }],
    _sweepPdfLsFallback() {},
    updateBillCountBadge() {},
    billHasPdf: () => false,
    parseBillNumber: formatting.parseBillNumber || ((v) => Number(v)),
    _escHtml: formatting._escHtml,
  });
  vm.runInContext('const _sbGroupState = {}; const _sbSortState = {};', ctx);
  vm.runInContext(['_sbSortBills', '_groupSavedBills', 'renderProjSavedBills'].map((n) => fnSource('app/core.js', n)).join('\n'), ctx);
  vm.runInContext(fnSource('app/bill-analysis.js', 'renderSavedBills'), ctx);
  if (grouped === false) vm.runInContext('_sbGroupState[1] = false;', ctx);
  vm.runInContext('renderSavedBills(); renderProjSavedBills(1);', ctx);
  return { window: els.savedBillsList.innerHTML, panel: els['ptab-savedbills-body-1'].innerHTML };
}
const one = run([bill('a')], false);
const many = run([bill('a'), bill('b', { BillingPeriodStart: '2026-02-01' })]);
[
  ['window, one bill', one.window],
  ['window, grouped', many.window],
  ['project panel, table', one.panel],
  ['project panel, grouped', many.panel],
].forEach(([name, html]) => {
  check(name + ': the bill shows', html.includes('&lt;img src=x onerror'), html.slice(0, 200));
  check(name + ': no markup from the PDF text', !/<img/i.test(html), (html.match(/.{60}<img.{40}/i) || [''])[0]);
});
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
