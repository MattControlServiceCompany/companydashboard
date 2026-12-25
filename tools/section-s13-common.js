// tools/section-s13-common.js: shared code of SECTION TEST S13 (Reports; backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S13).
// Used by
//   tools/test-section-reports-a.js     Quarterly report: builder dialog, preview, templates, Mark as presented round trip, Download Word and PDF
//   tools/test-section-reports-b.js     Report History: Save, open, re-export, delete (both screens); Audit Report, Service Proposal, Utility Audit
//   tools/test-section-reports-real.js  read-only pass on a real backup (counts only)
// It builds on tools/section-test-lib.js (server, browser, write recorder, snapshots), tools/section-seed.js (the synthetic backup) and
// tools/section-s11-common.js (test counters, page helpers, download helper); nothing is copied from them. All data is synthetic, no client names.
'use strict';
const fs = require('fs');
const path = require('path');
const c11 = require('./section-s11-common.js');
const { lib, REPO, ID, seed } = c11;

const NODE_LIBS = process.env.NODE_PATH ? process.env.NODE_PATH.split(path.delimiter)[0] : path.join(REPO, 'node_modules');

// The synthetic backup of S13: the plain seed plus a March 2026 bill on every meter of the contracted project, so Q1 2026 has bills in all
// three months (the seed stops at 2026-02). A report is not built while a bill is missing (reportMissingInputs).
function makeBackup(opts) {
  opts = opts || {};
  const b = seed.buildBackup();
  b['en_utility_' + seed.CUST.A].buildings.forEach((bl) => bl.meters.forEach((m) => {
    const feb = m.bills[m.bills.length - 1];
    const mar = JSON.parse(JSON.stringify(feb));
    mar.id = feb.id.replace('2026-02', '2026-03');
    mar.start = '2026-03-01';
    mar.end = '2026-03-31';
    mar.numberOfDays = '31';
    m.bills.push(mar);
  }));
  if (opts.history) b.en_report_history = opts.history;
  return b;
}

// ---- reading the downloaded files back ----
async function docxText(buf) {
  const JSZip = require(path.join(NODE_LIBS, 'jszip'));
  const z = await JSZip.loadAsync(buf);
  const xml = await z.file('word/document.xml').async('string');
  const text = xml.replace(/<w:tab\/>/g, ' ').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");
  return { text, files: Object.keys(z.files) };
}
async function pdfText(buf) {
  const pdfjs = await import('file:///' + path.join(NODE_LIBS, 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs').split(path.sep).join('/'));
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, verbosity: 0 }).promise;
  let out = '';
  const pageTexts = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const pg = await doc.getPage(i);
    const tc = await pg.getTextContent();
    pageTexts.push(tc.items.map((x) => x.str).join(' '));
    out += pageTexts[i - 1] + '\n';
  }
  return { text: out, pages: doc.numPages, pageTexts };
}
// pageNumberProblems(pdf): pdf = the result of pdfText. Every page of a report prints its own number once: page 3 of 12 says "Page 3 of 12". Two numbers on a page = two pages printed
// on top of each other; no number, or a wrong total = a page printed twice or lost.
function pageNumberProblems(pdf) {
  return pdf.pageTexts.map((text, i) => {
    const printed = (text.replace(/\s+/g, ' ').match(/Page \d+ of \d+/g) || []).join(' and ');
    const known = 'Page ' + (i + 1) + ' of ' + pdf.pages;
    return printed === known ? '' : 'PDF page ' + (i + 1) + ' prints "' + (printed || 'no page number') + '", known "' + known + '"';
  }).filter(Boolean);
}

// The figures of a text: dollar amounts, numbers with a thousands comma or a decimal point, percents. Sign and "$" are kept off, so a minus sign
// drawn as a different character cannot make a difference. Small whole numbers (page numbers, years, counts) are left out on purpose.
const FIGURE_RE = /\$?\d[\d,]*(?:\.\d+)?%?/g;
function figures(text) {
  const out = new Set();
  (String(text).match(FIGURE_RE) || []).forEach((t) => {
    const bare = t.replace(/^\$/, '');
    if (/[,.%]/.test(bare) || t.charAt(0) === '$') out.add(bare.replace(/%$/, '%'));
  });
  return out;
}
// Figures of `screen` that are not in `output`: the list (empty = every figure on screen is in the file).
function missingFigures(screen, output) {
  const o = figures(output);
  return [...figures(screen)].filter((f) => !o.has(f));
}

// ---- in the page: the text of the report pages that are on screen now ----
// root: '#rptPreviewPages' (the preview) or '#reportPages' (the overlay). Pages hidden by the section list are left out.
// skipSvg: leave out chart text (the Word file carries the charts as pictures).
// skipVisual: also leave out the text of a chart box (.rpt-chart-box): the Word writer draws it as a picture (docx-writer.js _DOCX_VISUAL_SELECTORS).
function pageTextInPage(args) {
  const pages = [...document.querySelectorAll(args.root + ' .rpt-page')].filter((p) => {
    for (let e = p; e && e.id !== args.root.slice(1); e = e.parentElement) if (e.style && e.style.display === 'none') return false;
    return true;
  });
  const texts = pages.map((p) => {
    const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    const parts = [];
    let n;
    while ((n = w.nextNode())) {
      const el = n.parentElement;
      if (!el || (args.skipSvg && el.closest('svg')) || (args.skipVisual && el.closest('.rpt-chart-box')) || el.closest('script,style')) continue;
      const t = n.textContent.replace(/\s+/g, ' ').trim();
      if (t) parts.push(t);
    }
    return parts.join(' ');
  });
  return { n: pages.length, texts };
}

// ---- the page helpers of the Reports section ----
function rpt(S, h) {
  const u = c11.ui(S, h);
  const P = S.page;
  const r = {};
  const prompts = [];
  let promptAnswer = null;
  // c11.ui accepts every dialog; a prompt needs an answer. Dialog 'accept' with a text: the later handler wins only if it is the one to act first,
  // so the prompt answer is set before the click and read here through a window flag instead (see r.answerPrompt).
  r.u = u;
  r.prompts = prompts;
  r.answerPrompt = (t) => { promptAnswer = t; };
  P.removeAllListeners('dialog');
  P.on('dialog', (d) => {
    u.dialogs.push(d.type() + ': ' + d.message());
    if (d.type() === 'prompt') {
      prompts.push(d.message());
      return u.dialogMode_ === 'dismiss' ? d.dismiss() : d.accept(promptAnswer == null ? d.defaultValue() : promptAnswer);
    }
    return u.dialogMode_ === 'dismiss' ? d.dismiss() : d.accept();
  });
  r.dialogMode = (m) => { u.dialogMode_ = m; };
  // Dashboard > Documents > Meetings of a project: it holds Generate Report and Report History
  r.openMeetings = async (pid) => {
    await u.openProject(pid);
    await u.section('docs');
    await u.docsPill('meetings');
    await P.waitForSelector('#ptab-docs-body-' + pid + ' button:has-text("Generate Report")', { timeout: 10000 });
  };
  r.openBuilder = async (pid) => {
    await P.click('#ptab-docs-body-' + pid + ' button:has-text("Generate Report")');
    await P.waitForSelector('#reportGenModal.open', { timeout: 10000 });
  };
  r.pickPeriod = async (year, quarter) => {
    await P.selectOption('#rptV2Type', 'quarterly');
    await P.selectOption('#rptV2Year', String(year));
    await P.selectOption('#rptV2Quarter', String(quarter));
    await P.waitForTimeout(300);
  };
  r.generate = async () => {
    await P.click('#reportGenModal button:has-text("Generate Preview")');
    await P.waitForSelector('#reportPreviewContainer', { state: 'visible', timeout: 60000 });
    await P.waitForTimeout(1200);
  };
  r.closePreview = async () => {
    await P.evaluate(() => closeReportPreview());
    await P.waitForTimeout(250);
  };
  r.screen = (root, skipSvg, skipVisual) => P.evaluate(pageTextInPage, { root, skipSvg: !!skipSvg, skipVisual: !!skipVisual });
  // The real Download buttons. busy: wait until the shared exporters are idle first (a second click is ignored while one runs).
  r.download = async (btnSel, label) => {
    await P.waitForFunction(() => !window._rptPdfBusy && !window._scorecardBusy, null, { timeout: 60000 });
    const [dl] = await Promise.all([P.waitForEvent('download', { timeout: 150000 }), P.locator(btnSel, { hasText: label }).first().click()]);
    const buf = fs.readFileSync(await dl.path());
    return { name: dl.suggestedFilename(), buf };
  };
  return r;
}

module.exports = { REPO, ID, lib, seed, NODE_LIBS, harness: c11.harness, ui: c11.ui, makeBackup, docxText, pdfText, pageNumberProblems, figures, missingFigures, pageTextInPage, rpt, ymd: c11.ymd, stripUid: c11.stripUid };
