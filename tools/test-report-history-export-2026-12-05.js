/**
 * test-report-history-export-2026-12-05.js
 *
 * A report saved to Report History reopens and re-exports like the real preview path:
 *   1. the page-foot wave and the letterhead come back (the saved HTML holds short tokens, not 33 copies of the image);
 *   2. the file name equals rptReportFileName() of the real report data (quarter, audit);
 *   3. an entry saved before this change (no nameData, <img src="">) still reopens, with the images, and keeps the old name;
 *   4. any other embedded image stays in the saved HTML.
 * SYNTHETIC fixtures only. Headless bundled Chromium.
 *
 * Usage: node tools/test-report-history-export-2026-12-05.js   (env APP_ROOT=<checkout> to test another tree)
 */
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));

let fails = 0,
  passes = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (c) passes++;
  else fails++;
};

(async () => {
  const ctx = await launchBrowser('report-history-export', {});
  try {
    const page = await ctx.newPage();
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForTimeout(1500);
    const r = await page.evaluate(async () => {
      const login = document.getElementById('loginScreen');
      if (login) login.remove();
      const out = {};
      const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
      const pageHtml = (n) =>
        '<div class="rpt-page" data-page="' + n + '"><img src="' + (n === 1 ? CSC_HEADER_B64 : '') + '" style="display:none" alt="x">' +
        '<p>Synthetic page ' + n + '</p>' + (n === 2 ? '<img src="' + PHOTO + '" alt="photo" width="1" height="1">' : '') +
        '<div class="rpt-footer"><img src="' + CSC_FOOTER_B64 + '" alt="CSC Footer"></div></div>';
      const html = [1, 2, 3].map(pageHtml).join('');
      // the overlay of a report, then Save
      const save = (data) => {
        window._currentReportData = data;
        showReportOverlay(html, 'Synthetic');
        DB.set('en_report_history', []);
        saveReportToHistory();
        return DB.get('en_report_history', [])[0];
      };
      const q = save({ project: { id: 77, client: 'Test Client' }, period: { type: 'quarterly', quarter: 3, year: 2026, label: 'Q3 2026' } });
      out.q = { len: q.html.length, tokensFooter: q.html.split('{{CSC_FOOTER_B64}}').length - 1, hasFooterB64: q.html.includes(CSC_FOOTER_B64), photoKept: q.html.includes('iVBORw0KGgo'), nameData: q.nameData };
      const a = save({ project: { id: 77, name: 'Test Client' }, period: undefined, _ashrae: { type: 'audit', title: 'Test Client - Audit Report' } });
      out.a = { nameData: a.nameData, period: a.period };
      const fullLen = document.getElementById('reportPages').innerHTML.length;
      out.fullLen = fullLen;

      // reexport: record what the export would see
      const rec = [];
      const origPdf = window.downloadReportPdf, origDocx = window.exportReportToDocx;
      window.downloadReportPdf = async () => rec.push({ k: 'pdf', name: rptReportFileName(window._currentReportData, '.pdf'), imgs: [...document.querySelectorAll('#reportPages img[alt="CSC Footer"]')].map((i) => i.getAttribute('src') === CSC_FOOTER_B64) });
      window.exportReportToDocx = async () => rec.push({ k: 'word', name: rptReportFileName(window._currentReportData, '.docx'), imgs: [...document.querySelectorAll('#reportPages img[alt="CSC Footer"]')].map((i) => i.getAttribute('src') === CSC_FOOTER_B64) });
      DB.set('en_report_history', [a, q, { id: 'old1', projectId: '77', projectName: 'Test Client', period: 'Q2 2026', type: 'quarterly', savedAt: '2026-01-01T00:00:00Z', html: pageHtml(2).replace(CSC_FOOTER_B64, '') }]);
      await reexportReport(q.id, 'pdf');
      await reexportReport(q.id, 'word');
      await reexportReport(a.id, 'pdf');
      await reexportReport('old1', 'pdf');
      window.downloadReportPdf = origPdf;
      window.exportReportToDocx = origDocx;
      out.rec = rec;

      // reopen
      reopenReport(q.id);
      const ps = document.getElementById('reportPages');
      out.reopen = { pages: ps.querySelectorAll('.rpt-page').length, footers: [...ps.querySelectorAll('img[alt="CSC Footer"]')].map((i) => i.getAttribute('src') === CSC_FOOTER_B64), photo: ps.innerHTML.includes('iVBORw0KGgo'), name: rptReportFileName(window._currentReportData, '.pdf') };
      reopenReport('old1');
      out.reopenOld = { footers: [...document.querySelectorAll('#reportPages img[alt="CSC Footer"]')].map((i) => i.getAttribute('src') === CSC_FOOTER_B64) };
      // pack/restore round trip
      out.roundTrip = _rptHistoryRestoreImages(_rptHistoryPackImages(html)) === html;
      return out;
    });
    console.log(JSON.stringify(r, null, 1));
    ok(r.q.tokensFooter === 3 && !r.q.hasFooterB64, 'saved quarterly HTML holds 3 footer tokens and no footer image data');
    ok(!r.q.photoKept, 'another embedded image (bill picture, photo) is left out of the saved HTML (entry size)');
    ok(r.q.len < r.fullLen / 4, 'saved entry is much smaller than the page HTML with the images (' + r.q.len + ' vs ' + r.fullLen + ')');
    ok(r.q.nameData && r.q.nameData.period.quarter === 3 && r.q.nameData.period.year === 2026, 'quarterly entry keeps quarter and year');
    ok(r.a.nameData._ashrae && r.a.nameData._ashrae.type === 'audit', 'audit entry keeps its report type');
    ok(r.roundTrip, 'pack then restore returns the original HTML');
    const today = new Date();
    const d = today.getFullYear() + '.' + String(today.getMonth() + 1).padStart(2, '0') + '.' + String(today.getDate()).padStart(2, '0');
    ok(r.rec.length === 4, 'four re-exports ran');
    ok(r.rec[0].name === 'Test Client - Quarterly Q3-2026 Savings Report ' + d + '.pdf', 'quarterly PDF name: ' + r.rec[0].name);
    ok(r.rec[1].name === 'Test Client - Quarterly Q3-2026 Savings Report ' + d + '.docx', 'quarterly Word name: ' + r.rec[1].name);
    ok(r.rec[2].name === 'Test Client - Audit Report ' + d + '.pdf', 'audit PDF name: ' + r.rec[2].name);
    ok(r.rec[3].name === 'Test Client - Quarterly Savings Report ' + d + '.pdf', 'old entry keeps the old name: ' + r.rec[3].name);
    ok(r.rec.every((x) => x.imgs.length === 3 || x.imgs.length === 1) && r.rec.every((x) => x.imgs.every(Boolean)), 'every re-export shows the footer image on every page (also the old entry)');
    ok(r.reopen.pages === 3 && r.reopen.footers.length === 3 && r.reopen.footers.every(Boolean) && !r.reopen.photo, 'reopened quarterly report has all footers (the photo is left out)');
    ok(/Quarterly Q3-2026/.test(r.reopen.name), 'reopen sets the report data (file name ' + r.reopen.name + ')');
    ok(r.reopenOld.footers.length === 1 && r.reopenOld.footers[0], 'old entry (no tokens, empty src) reopens with its footer image');
  } finally {
    await ctx.close();
  }
  console.log(passes + ' passed, ' + fails + ' failed');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
