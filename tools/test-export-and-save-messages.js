/**
 * test-export-and-save-messages.js
 *
 * A message must say what was done (rule: never skip without a message).
 *  1. Word export: a gauge, bar or chart that did not become a picture is in the LAST message of the export.
 *  2. Report History: the message of Save names the report that leaves the list, and says when pictures are not in the copy.
 *  3. Import of bill PDF files: a PDF that the store could not write is counted as failed.
 * The real functions of the app run here with stubs. SYNTHETIC data only. Usage: node tools/test-export-and-save-messages.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { fnSource } = require('./bill-flags-sandbox.js');
const ROOT = path.join(__dirname, '..');
const report = fs.readFileSync(path.join(ROOT, 'app', 'report-engine.js'), 'utf8').split('\r').join('');
let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) passed++;
  else {
    failed++;
    console.log('FAIL: ' + name + (detail === undefined ? '' : ' -> ' + JSON.stringify(detail)));
  }
}

function makeContext(extra) {
  const toasts = [];
  const context = Object.assign({ toasts, console: { log() {}, warn() {}, error() {} }, showToast: (...args) => toasts.push(args) }, extra);
  context.window = context;
  vm.createContext(context);
  return context;
}

async function wordExport() {
  // A page copy with 3 drawings of each kind. A pass takes a drawing out when its picture is in; `failures` = drawings that a pass leaves.
  const makePage = (failures) => {
    const left = { gauges: 3, bars: 3, charts: 3 };
    const copy = {
      setAttribute() {},
      querySelectorAll: (selector) => (selector === 'svg, [data-rpt-scorebar]' ? new Array(left.gauges + left.bars + left.charts).fill({}) : []),
    };
    const pass = (kind) => () => void (left[kind] = failures[kind] || 0);
    return { page: { getClientRects: () => [1], cloneNode: () => copy, querySelectorAll: () => [] }, pass };
  };
  for (const [kind, flags] of [['quarterly report', {}], ['Audit Report', { _ashrae: { type: 'audit' } }]]) {
    for (const [failures, expected] of [[{}, ''], [{ charts: 1 }, 'but 1 chart could'], [{ gauges: 1, bars: 1, charts: 2 }, 'but 4 charts could']]) {
      const { page, pass } = makePage(failures);
      const log = [];
      const c = makeContext({
        _currentReportData: Object.assign({ project: { id: 1 } }, flags),
        chLog: (event, detail) => log.push(detail),
        chReportKind: () => ({}),
        _rptReportExportPages: () => ({ pages: [page] }),
        _docxStampLiveStyles() {},
        _docxRasterizeVisualBlocks: async () => {},
        _docxTranslatePages: () => ({ xml: '', images: [], numIds: [] }),
        _docxAssemble: async () => {},
        _rptFooterLabelText: () => '',
        rptReportFileName: () => 'x.docx',
        _rptRasterizeGaugeRingsForDocx: async () => pass('gauges')(),
        _rptSwapScoreBarsForPng: pass('bars'),
        _rptSwapBoardChartsForPng: async () => pass('charts')(),
        _rptSwapAuditChartsForPng: async () => pass('charts')(),
      });
      vm.runInContext(fnSource('app/report-engine.js', '_rptDrawingsWithoutPicture') + '\nasync ' + fnSource('app/report-engine.js', 'exportReportToDocx'), c);
      await c.exportReportToDocx();
      const [text, type, stay] = c.toasts[c.toasts.length - 1];
      const count = Object.values(failures).reduce((sum, n) => sum + n, 0);
      check(kind + ', ' + count + ' without a picture: the site event log has the count', log.length === 1 && log[0].ok === true && log[0].chartsWithoutPicture === count, log);
      if (expected) check(kind + ', ' + count + ' without a picture: the last message says it and stays', text.includes(expected) && type === 'error' && stay === 0, c.toasts);
      else check(kind + ': every drawing is a picture', text === 'Word document generated ✓' && type === undefined, c.toasts);
    }
  }
}

function reportHistory() {
  const store = {};
  const c = makeContext({
    CSC_FOOTER_B64: 'data:image/png;base64,FOOT',
    CSC_HEADER_B64: 'data:image/png;base64,HEAD',
    DB: { get: (key, empty) => store[key] || empty, set: (key, value) => (store[key] = JSON.parse(JSON.stringify(value))) },
    document: { getElementById: () => ({ innerHTML: c.pageHtml }) },
    pageHtml: '<div><img src="data:image/png;base64,FOOT"></div>',
  });
  const start = report.indexOf('const REPORT_HISTORY_FOOTER_TOKEN');
  const end = report.indexOf('// The project the History window lists now');
  vm.runInContext(report.slice(start, end), c);
  const save = (quarter, projectId) => {
    c._currentReportData = { project: { id: projectId || 1, client: 'Client' }, period: { type: 'quarterly', label: quarter } };
    c.saveReportToHistory();
    return c.toasts[c.toasts.length - 1];
  };
  check('a save with nothing to tell', save('Q1 2030')[0] === 'Report saved to history ✓', c.toasts);
  store.en_report_history[0].savedAt = '2030-04-05T18:00:00.000Z';
  save('Q2 2030');
  save('Q3 2030');
  save('Q3 2030', 2);
  const [text, , time] = save('Q4 2030');
  check('the message names the report that leaves the list', /3 newest reports of a project\. Removed: Q1 2030 Quarterly \(saved Apr 5, 2030\)\./.test(text) && time >= 10000, text);
  check('only the oldest report of this project left the list', store.en_report_history.map((h) => h.projectId + ' ' + h.period).join(', ') === '1 Q4 2030, 2 Q3 2030, 1 Q3 2030, 1 Q2 2030', store.en_report_history.map((h) => h.period));
  c.pageHtml += '<img src="data:image/jpeg;base64,PHOTO">';
  check('the message says that a photo is not in the copy', /Photos and bill pictures are not in the saved copy\./.test(save('Q4 2030', 3)[0]) && !/PHOTO/.test(store.en_report_history[0].html), c.toasts[c.toasts.length - 1]);
}

async function pdfImport() {
  const run = async (storeResult) => {
    const c = makeContext({ pdfStore: async (id) => storeResult(id) });
    vm.runInContext('async ' + fnSource('app/site-functions.js', 'processPdfImportFiles'), c);
    await c.processPdfImportFiles([{ name: 'a.json', text: async () => JSON.stringify({ _companyHubPdfExport: true, items: { p1: 'x', p2: 'y', p3: 'z' } }) }]);
    return c.toasts[c.toasts.length - 1];
  };
  const good = await run(() => true);
  check('every PDF written', /^Imported 3 of 3 bill PDFs/.test(good[0]) && good[1] === undefined, good);
  const bad = await run((id) => id === 'p2');
  check('a PDF that the store did not write is counted', /^Imported 1 of 3 bill PDFs.* 2 failed to write\.$/.test(bad[0]) && bad[1] === 'error', bad);
}

(async () => {
  await wordExport();
  reportHistory();
  await pdfImport();
  console.log('test-export-and-save-messages: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
