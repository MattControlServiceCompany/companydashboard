// tools/test-report-outline-2026-12-18.js - the outline of every page-based report (backlog 70ecb5c4, Matt 2026-12-18): numbered sections, lettered appendices in print
// order and a contents page on page 2 of every output over 5 pages. SYNTHETIC data (tools/lib/report-outline-fixtures.js), headless bundled Chromium, no network.
// Rules checked:
//   1. The owner of the outline (_rptSectionLabel, _rptSubLabel, _rptFindingLabel, _rptAppendixLetter, _rptAppendixLabel): "1.", "2.1", "2.3.4", A..Z then AA, "Appendix B."
//      (a presented report keeps "Appendix B:").
//   2. For each output in scope (Audit Simple, Audit Detailed, Service Proposal with its appendices, Quarterly report): the sections are numbered 1, 2, 3 ... in print order, the
//      appendices are lettered A, B, C ... in print order and come after every section; the contents page is page 2 only when the output has more than 5 pages (and is then
//      never page 1 or page 3); every contents row equals its heading (label and title) and its page number is the page that holds the heading ("Page N of M" of that page).
//   3. Exempt or small outputs: no contents page (an output of 5 pages or fewer; the itemized list alone keeps "Appendix B.").
//   4. The Detailed Audit finding numbers (N.3.k) belong to a chapter N that has the sub-heading N.3 (one owner of the labels).
//   5. Appendix letters have no gap when an appendix is off (Quarterly report with Appendix A off).
//   6. A presented report (d.printed) is frozen: no label, no contents page, "Appendix A:" with a colon, and its html is byte-equal to the html before this change (hash).
//   7. The preview: a section switched off or on rewrites the numbers, the contents rows and their pages (never stale); 5 pages or fewer shown hide the contents.
//   8. The real Download PDF: the PDF page of every contents entry holds the heading and "Page N of M" (pdftotext); the page count is the M of the contents pages.
//   9. The real Download Word: the contents page lists the numbers and titles and NO page number (the Word pages are not the PDF pages; never a wrong number).
// Run: CH_TMP_ROOT=<scratch> node tools/test-report-outline-2026-12-18.js   (exit 0 = all pass). Needs pdftotext and pdfinfo on PATH (rules 8 skipped with a notice when missing).
'use strict';
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { spawnSync } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
const FIX = require('./lib/report-outline-fixtures.js');
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};

// The html of the presented reports before this change (hash of the html of the synthetic report with d.printed): the frozen outputs stay byte-equal.
// Print the current values with OUTLINE_PRINT_GOLD=1 (run it on the tree you want to pin).
// 2026-12-25: the fixture holds January to September; both values were computed with the code of v2026.12.24.509 (before the change of the closing lines).
const GOLD = { q3Presented: '34a87b2f9845d', q1Presented: '1f221d2f66c1b3' };

const BROWSER_HELPERS = `
window.__hash = function (str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
};
// The outline of a list of .rpt-page elements: the headings (marked data-rpt-h), the contents rows and the page of each. live = the open preview (only the shown pages count).
window.__analysePages = function (pages, live) {
  const shown = (el) => {
    for (let n = el; n && n.id !== 'rptPreviewPages' && n !== document.body && n.nodeType === 1; n = n.parentNode) if (n.style && n.style.display === 'none') return false;
    return true;
  };
  const list = live ? pages.filter(shown) : pages;
  const footer = (p) => {
    const m = /Page (\\d+) of (\\d+)/.exec((p.querySelector('.rpt-pg-footer-pagenum') || {}).textContent || '');
    return m ? [Number(m[1]), Number(m[2])] : null;
  };
  const heads = [];
  const subs = [];
  const rows = [];
  const tocIdx = [];
  list.forEach((p, i) => {
    if (p.getAttribute('data-section') === 'toc') {
      tocIdx.push(i);
      p.querySelectorAll('.rpt-toc-table tr').forEach((tr) => {
        const no = tr.children[0].querySelector('.rpt-no');
        rows.push({ kind: tr.getAttribute('data-rpt-toc-kind'), label: no.textContent, title: tr.children[0].textContent.replace(no.textContent, '').trim(), page: Number(tr.children[1] ? tr.children[1].textContent : NaN) });
      });
      return;
    }
    p.querySelectorAll('[data-rpt-h]').forEach((h) => {
      if (live && !shown(h)) return;
      const no = h.querySelector('.rpt-no');
      const rec = { kind: h.getAttribute('data-rpt-h'), label: no ? no.textContent : '', title: _rptOutlineTitleText(h.innerHTML), page: footer(p) ? footer(p)[0] : i + 1, idx: i };
      (rec.kind === '2' ? subs : heads).push(rec);
    });
  });
  return { total: list.length, tocIdx, heads, subs, rows, footerTotals: list.map((p) => (footer(p) || [0, 0])[1]) };
};
window.__analyse = function (html) {
  const host = document.createElement('div');
  host.innerHTML = html;
  return window.__analysePages([...host.querySelectorAll('.rpt-page')], false);
};
`;

// the checks that every output in scope must pass
function check(name, a, expectToc) {
  const sections = a.heads.filter((h) => h.kind === '1');
  const apps = a.heads.filter((h) => h.kind === 'app');
  ok(sections.length + apps.length > 0, name + ': has headings (' + sections.length + ' sections, ' + apps.length + ' appendices, ' + a.total + ' pages)');
  ok(sections.every((h, i) => h.label === i + 1 + '.'), name + ': sections are numbered 1., 2., 3. in print order: ' + sections.map((h) => h.label).join(' '));
  const letters = apps.map((h) => h.label);
  ok(apps.every((h, i) => h.label === 'Appendix ' + String.fromCharCode(65 + i) + '.'), name + ': appendices are lettered A., B., C. in print order: ' + letters.join(' | '));
  const lastSection = sections.length ? sections[sections.length - 1].idx : -1;
  ok(apps.every((h) => h.idx >= lastSection), name + ': every appendix comes after the last section');
  if (expectToc) {
    ok(a.tocIdx.length >= 1 && a.tocIdx[0] === 1 && a.tocIdx.every((v, i) => v === 1 + i), name + ': the contents is page 2 (and its own continuation pages), never page 1 or the page after them: ' + a.tocIdx.join(','));
    ok(a.total - a.tocIdx.length >= 6, name + ': the output has more than 5 content pages (' + (a.total - a.tocIdx.length) + ')');
    ok(a.rows.length === sections.length + apps.length && a.rows.every((r, i) => r.label === a.heads[i].label && r.title === a.heads[i].title), name + ': every contents row equals its heading (label and title), in order (' + a.rows.length + ' rows)');
    ok(a.rows.every((r, i) => r.page === a.heads[i].page && r.page === a.heads[i].idx + 1), name + ': the page of every contents row is the page of its heading (Page N of M): ' + a.rows.map((r) => r.page).join(','));
    ok(a.footerTotals.every((m) => m === a.total), name + ': "Page N of M" has M = ' + a.total + ' on every page');
  } else {
    ok(a.tocIdx.length === 0, name + ': no contents page (' + a.total + ' pages)');
  }
}

(async () => {
  const ctx = await launchBrowser('report-outline', { acceptDownloads: true });
  const tmp = require('./tmp-root').mkTmpDir('rpt-outline-');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => d.dismiss());
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof generateASHRAE36AuditHTML === 'function' && typeof _rptQuarterReportHTML === 'function' && typeof _rptA36AppendixRows === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    await page.addScriptTag({ content: BROWSER_HELPERS + '\n' + FIX.audit + '\n' + FIX.proposalSavings + '\n' + FIX.proposalItemized + '\n' + FIX.quarterly });

    // ---- 6. frozen: the presented reports (d.printed) keep their html, byte for byte ----
    const frozen = await page.evaluate(() => {
      const f = __qFixture();
      const q3 = generateReportHTML(Object.assign({}, f.d, { printed: {}, printedLayout: 'quarterly-2026-11' }), f.on);
      let q1;
      try {
        q1 = generateReportHTML(Object.assign({}, f.d, { printed: {} }), f.on);
      } catch (e) {
        q1 = 'ERROR ' + e.message;
      }
      return { q3: { hash: __hash(q3), len: q3.length, toc: /data-section="toc"/.test(q3), spans: /rpt-no/.test(q3), marks: /data-rpt-(h|cont|toc)/.test(q3), colon: /rpt-pg-title">Appendix [A-D]:/.test(q3), dot: /rpt-pg-title">Appendix [A-D]\./.test(q3), pages: (q3.match(/class="rpt-page/g) || []).length }, q1: { hash: __hash(q1), len: q1.length, toc: /data-section="toc"/.test(q1), spans: /rpt-no/.test(q1), marks: /data-rpt-(h|cont|toc)/.test(q1), colon: /rpt-pg-title">Appendix [A-D]:/.test(q1), dot: /rpt-pg-title">Appendix [A-D]\./.test(q1), pages: (q1.match(/class="rpt-page/g) || []).length, error: /^ERROR/.test(q1) ? q1 : '' } };
    });
    if (process.env.OUTLINE_PRINT_GOLD) {
      console.log('GOLD ' + JSON.stringify({ q3Presented: frozen.q3.hash, q1Presented: frozen.q1.hash }) + ' ' + JSON.stringify(frozen));
      return;
    }
    ok(!frozen.q3.toc && !frozen.q3.spans && !frozen.q3.marks && frozen.q3.dot === false, '6. presented Q3 layout: no contents page, no label, no mark, no "Appendix X." (' + frozen.q3.pages + ' pages)');
    ok(frozen.q3.colon === true, '6. presented Q3 layout keeps "Appendix A:" with a colon');
    ok(frozen.q3.hash === GOLD.q3Presented, '6. presented Q3 layout html is byte-equal to the html before the change (hash ' + frozen.q3.hash + ')');
    ok(!frozen.q1.error, '6. presented earlier layout (Q1, Q2 look) renders' + (frozen.q1.error ? ': ' + frozen.q1.error : ''));
    ok(!frozen.q1.toc && !frozen.q1.spans && !frozen.q1.marks && frozen.q1.dot === false, '6. presented earlier layout: no contents page, no label, no mark (' + frozen.q1.pages + ' pages)');
    ok(frozen.q1.hash === GOLD.q1Presented, '6. presented earlier layout html is byte-equal to the html before the change (hash ' + frozen.q1.hash + ')');

    // ---- 1. the owner ----
    const owner = await page.evaluate(() => ({
      letters: [0, 1, 25, 26, 27, 51, 52, 701, 702].map(_rptAppendixLetter),
      sec: _rptSectionLabel(3),
      sub: _rptSubLabel(3, 1),
      finding: _rptFindingLabel(3, 3, 2),
      app: _rptAppendixLabel('B', {}),
      appPresented: _rptAppendixLabel('B', { printed: {} }),
      title: _rptAppendixTitle('C', 'Weather Data', {}),
    }));
    ok(owner.letters.join(',') === 'A,B,Z,AA,AB,AZ,BA,ZZ,AAA', '1. appendix letters A..Z then AA: ' + owner.letters.join(','));
    ok(owner.sec === '3.' && owner.sub === '3.1' && owner.finding === '3.3.2', '1. section "3.", subsection "3.1", finding "3.3.2" (never deeper)');
    ok(owner.app === 'Appendix B.' && owner.appPresented === 'Appendix B:' && owner.title === 'Appendix C. Weather Data', '1. appendix label "Appendix B." (a presented report keeps "Appendix B:"), title "Appendix C. Weather Data"');

    // ---- 2. Audit Simple (more than 5 pages) and (5 pages or fewer) ----
    const audit = await page.evaluate(async () => {
      const PID = await __aSeed();
      const data = collectASHRAE36Data(PID, '2026-11-10', null);
      const all = { cover: true, executive: true, costEstimate: true, building: true, setpointReview: true, pointInventory: true };
      const simple = generateASHRAE36AuditHTML(data, all);
      const small = generateASHRAE36AuditHTML(collectASHRAE36Data(PID, '2026-11-10', null), { cover: true, executive: true, costEstimate: false, building: false, setpointReview: false, pointInventory: false });
      const detailed = generateASHRAE36AuditHTML(collectASHRAE36Data(PID, '2026-11-10', null), Object.assign({}, all, { detailed: true }));
      // the finding numbers printed in the pages (N.3.k)
      const host = document.createElement('div');
      host.innerHTML = detailed;
      const findingLabels = [...new Set((host.textContent.match(/\b\d+\.3\.\d+\b/g) || []))];
      return { simple: __analyse(simple), small: __analyse(small), detailed: __analyse(detailed), detailedSubs: __analyse(detailed).subs, findingLabels, simpleHtml: simple, detailedHtml: detailed };
    });
    check('Audit Simple', audit.simple, true);
    ok(audit.simple.heads.filter((h) => h.kind === 'app').map((h) => h.title).join('|') === 'Setpoint Programming Review|Point Inventory Completeness', 'Audit Simple: the Setpoint Programming Review and the Point Inventory are the appendices A and B (D4)');
    check('Audit Simple, 2 pages', audit.small, false);
    ok(audit.small.heads.length === 1 && audit.small.heads[0].label === '1.' && audit.small.heads[0].title === 'Executive Summary', 'Audit Simple, 2 pages: the Executive Summary is section 1 (numbered although there is no contents)');
    check('Audit Detailed', audit.detailed, true);
    ok(audit.detailed.heads.filter((h) => h.kind === 'app').length === 1 && audit.detailed.heads.filter((h) => h.kind === 'app')[0].title === 'Setpoint Programming Review', 'Audit Detailed: one appendix, the Setpoint Programming Review (Appendix A.)');
    const secNos = audit.detailed.heads.filter((h) => h.kind === '1').map((h) => h.label.replace('.', ''));
    const subLabels = audit.detailed.subs.map((s) => s.label);
    // the page prints a finding as "k." under its "N.3" heading (the full N.3.k label is only the finding's data number, from _rptFindingLabel)
    ok(subLabels.length > 0 && subLabels.every((l) => /^\d+\.[123]$/.test(l)) && subLabels.filter((l) => /\.3$/.test(l)).every((l) => secNos.indexOf(l.split('.')[0]) >= 0), '4. every N.3 sub-heading (' + subLabels.filter((l) => /\.3$/.test(l)).join(', ') + ') belongs to a numbered chapter N');
    ok(audit.detailed.subs.every((s) => /^\d+\.[123]$/.test(s.label)), 'Audit Detailed: the sub-headings are N.1, N.2, N.3 (never deeper than N.M): ' + subLabels.join(' '));

    // ---- 2. Service Proposal ----
    const prop = await page.evaluate(async () => {
      const sSav = await __pSeed();
      const dSav = sSav.mkD();
      const savings = generateASHRAE36ProposalHTML(dSav, sSav.sections(true));
      const dI = await __iSeed();
      const sec = {};
      (ASHRAE36_SECTIONS.proposal || []).forEach((x) => (sec[x.key] = x.defaultOn !== false));
      sec.costEstimate = true;
      sec.costEstimateItemized = true;
      sec.costEstimateSavings = false;
      sec.costEstimateMonthlySavings = false;
      sec.proposalScope = true;
      const itemized = generateASHRAE36ProposalHTML(dI, sec);
      const listOnly = generateASHRAE36ProposalHTML(await __iSeed(), Object.assign({}, sec, { proposalItemizedOnly: true }));
      const plain = generateASHRAE36ProposalHTML(await __iSeed(), Object.assign({}, sec, { costEstimate: false, costEstimateItemized: false, proposalScope: false }));
      return { savings: __analyse(savings), itemized: __analyse(itemized), listOnly: __analyse(listOnly), plain: __analyse(plain) };
    });
    check('Proposal with savings tables (4 pages)', prop.savings, false);
    ok(prop.savings.heads.filter((h) => h.kind === 'app').map((h) => h.title).join('|') === 'Savings by Measure|Savings by Library|Monthly Savings: Recommended|Monthly Savings: Full Scope', 'Proposal: Savings by Measure, Savings by Library and the Monthly Savings tables are the appendices A to D (supplemental)');
    ok(prop.savings.heads.filter((h) => h.kind === '1').every((h) => !/^Savings by|^Monthly Savings/.test(h.title)), 'Proposal: no savings calculation table is a body section');
    check('Proposal with itemized tables and lists', prop.itemized, true);
    ok(prop.itemized.heads.filter((h) => h.kind === 'app').length === 6 && prop.itemized.heads.filter((h) => h.kind === 'app').slice(3).every((h) => /^Itemized List, /.test(h.title)), 'Proposal: the itemized tables then the Itemized List appendices are lettered in order A to F: ' + prop.itemized.heads.filter((h) => h.kind === 'app').map((h) => h.label + ' ' + h.title).join(' | '));
    ok(prop.itemized.total - prop.itemized.tocIdx.length <= 10, 'Proposal: the content pages (the contents page is not counted) stay at 10 or fewer: ' + (prop.itemized.total - prop.itemized.tocIdx.length));
    ok(prop.listOnly.tocIdx.length === 0 && prop.listOnly.heads.length === 1 && prop.listOnly.heads[0].label === 'Appendix B.' && prop.listOnly.heads[0].title === 'Itemized List, Full Scope', 'D5: the itemized list alone is "Appendix B. Itemized List, Full Scope" (period; Matt 2026-12-15 asked for B), no contents page');
    ok(prop.plain.tocIdx.length === 0, 'Proposal of 5 pages or fewer: no contents page (' + prop.plain.total + ' pages)');

    // ---- 2 and 5. Quarterly report ----
    const quarterly = await page.evaluate(() => {
      const f = __qFixture();
      const full = _rptQuarterReportHTML(f.d, f.on);
      const noA = _rptQuarterReportHTML(f.d, Object.assign({}, f.on, { appendixA: false }));
      const few = _rptQuarterReportHTML(f.d, { appendixD: false, appendixC: false, appendixB: false, appendixA: false, environmentalImpact: false, approvedChanges: false, buildingSummaries: false, electricDetail: false, gasDetail: false, propaneDetail: false, euiBenchmarking: false, yearToDate: false, contractProjection: false, meterPerformance: false, setpoints: false, observations: false, savingsPerformance: false });
      return { full: __analyse(full), noA: __analyse(noA), few: __analyse(few) };
    });
    check('Quarterly report', quarterly.full, true);
    check('Quarterly report with Appendix A off', quarterly.noA, true);
    ok(quarterly.noA.heads.filter((h) => h.kind === 'app')[0].label === 'Appendix A.' && quarterly.noA.heads.filter((h) => h.kind === 'app')[0].title === 'Baseline Calculation', '5. Appendix A off: the next appendix is "Appendix A." (no gap in the letters)');
    ok(quarterly.few.tocIdx.length === 0, 'Quarterly report with few sections (' + quarterly.few.total + ' pages): no contents page');

    // ---- 7. preview: a section switched off or on rewrites the outline ----
    const preview = await page.evaluate(async () => {
      const f = __qFixture();
      const secs = {};
      REPORT_SECTIONS.forEach((s) => (secs[s.key] = true));
      const html = generateReportHTML(f.d, secs);
      window._currentReportData = f.d;
      _showPreview({ reportType: 'quarterly', clientName: 'Test Client', periodLabel: 'Q3 2026' }, html);
      const live = () => __analysePages([...document.querySelectorAll('#rptPreviewPages .rpt-page')], true);
      const out = { open: live() };
      _setSectionVisible('appendixA', false);
      out.appA = live();
      _setSectionVisible('financial', false);
      out.financial = live();
      // leave 5 pages or fewer shown
      REPORT_SECTIONS.forEach((s) => {
        if (['cover', 'savingsPerformance', 'environmentalImpact'].indexOf(s.key) < 0) _setSectionVisible(s.key, false);
      });
      out.few = live();
      REPORT_SECTIONS.forEach((s) => _setSectionVisible(s.key, true));
      out.back = live();
      return out;
    });
    check('Preview, all sections', preview.open, true);
    ok(preview.appA.heads.filter((h) => h.kind === 'app')[0].label === 'Appendix A.' && !preview.appA.heads.some((h) => /How Savings Are Measured/.test(h.title)) && !preview.appA.rows.some((r) => /How Savings Are Measured/.test(r.title)), '7. Appendix A switched off: the next appendix becomes "Appendix A." in the page and in the contents, and the switched-off title is gone from the contents');
    check('Preview, Appendix A off', preview.appA, true);
    check('Preview, Appendix A and Financial Summary off', preview.financial, true);
    ok(preview.financial.heads.filter((h) => h.kind === '1').every((h, i) => h.label === i + 1 + '.') && !preview.financial.rows.some((r) => /Financial Summary/.test(r.title)), '7. Financial Summary switched off: the sections are renumbered without a gap and the contents lost its row');
    ok(preview.few.total <= 5 && preview.few.tocIdx.length === 0, '7. 5 pages or fewer shown: the contents page is hidden (' + preview.few.total + ' pages shown)');
    check('Preview, all sections back on', preview.back, true);

    // ---- 8 and 9. the real Download PDF and Download Word ----
    const hasPdf = !spawnSync('pdfinfo', ['-v'], { encoding: 'utf8' }).error;
    async function download(clickFn) {
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 180000 }), clickFn()]);
      const f = path.join(tmp, dl.suggestedFilename());
      await dl.saveAs(f);
      await page.waitForFunction(() => !window._rptPdfBusy, null, { timeout: 60000 });
      return f;
    }
    async function docxLines(f) {
      const b64 = fs.readFileSync(f).toString('base64');
      return page.evaluate(async (data) => {
        const z = await JSZip.loadAsync(data, { base64: true });
        const xml = await z.file('word/document.xml').async('string');
        return xml.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').split('\n').map((t) => t.trim());
      }, b64);
    }
    async function outputs(name, openFn, toolbar) {
      await page.evaluate(openFn);
      await page.waitForTimeout(600);
      const sel = toolbar.indexOf('#rptPreview') === 0 ? '#rptPreviewPages .rpt-page' : '#reportPages .rpt-page';
      await page.evaluate(() => {
        const login = document.getElementById('loginScreen');
        if (login) login.remove();
      });
      const a = await page.evaluate((s) => __analysePages([...document.querySelectorAll(s)], true), sel);
      check(name + ' (open in the site)', a, true);
      // Word
      const docx = await download(() => page.locator(toolbar, { hasText: 'Download Word' }).click());
      const lines = await docxLines(docx);
      const missing = a.rows.filter((r) => lines.indexOf(r.label + ' ' + r.title) < 0);
      ok(a.rows.length > 0 && missing.length === 0, '9. ' + name + ' Word: the contents lists every number and title (' + a.rows.length + ' rows)' + (missing.length ? ': missing ' + JSON.stringify(missing.slice(0, 3)) : ''));
      const withNumber = a.rows.filter((r) => {
        const at = lines.indexOf(r.label + ' ' + r.title);
        return at >= 0 && (lines[at + 1] === String(r.page) || new RegExp('^' + (r.label + ' ' + r.title).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\d+$').test(lines[at]));
      });
      ok(withNumber.length === 0, '9. ' + name + ' Word: the contents rows carry no page number (the Word pages are not the PDF pages): ' + withNumber.length + ' rows with a number');
      // PDF
      if (!hasPdf) {
        console.log('NOTICE pdfinfo/pdftotext not on PATH: rule 8 skipped for ' + name);
        return;
      }
      const pdf = await download(() => page.locator(toolbar, { hasText: 'Download PDF' }).click());
      const pages = Number((/Pages:\s+(\d+)/.exec(spawnSync('pdfinfo', [pdf], { encoding: 'utf8' }).stdout || '') || [0, 0])[1]);
      ok(pages === a.total, '8. ' + name + ' PDF: the PDF has ' + pages + ' pages = the "of M" of the pages (' + a.total + ')');
      const norm = (t) => t.replace(/\s+/g, '').replace(/[‐-―−]/g, '-');
      const bad = [];
      a.rows.forEach((r) => {
        const txt = spawnSync('pdftotext', ['-f', String(r.page), '-l', String(r.page), '-layout', pdf, '-'], { encoding: 'utf8' }).stdout || '';
        const n = norm(txt);
        if (n.indexOf(norm(r.label + r.title)) < 0 || n.indexOf(norm('Page ' + r.page + ' of ' + pages)) < 0) bad.push(r.label + ' ' + r.title + ' (p' + r.page + ')');
      });
      ok(bad.length === 0, '8. ' + name + ' PDF: the PDF page of every contents entry holds its heading and "Page N of M" (' + a.rows.length + ' entries)' + (bad.length ? ': ' + bad.slice(0, 3).join('; ') : ''));
      const tocText = spawnSync('pdftotext', ['-f', '2', '-l', '2', '-layout', pdf, '-'], { encoding: 'utf8' }).stdout || '';
      ok(/Contents/.test(tocText) && a.rows.every((r) => new RegExp('\\b' + r.page + '\\s*$', 'm').test(tocText)), '8. ' + name + ' PDF: page 2 of the PDF is the contents with the page numbers');
    }
    await outputs(
      'Quarterly report',
      () => {
        const f = __qFixture();
        const secs = {};
        REPORT_SECTIONS.forEach((s) => (secs[s.key] = true));
        window._currentReportData = f.d;
        document.getElementById('reportOverlay').style.display = 'none';
        _showPreview({ reportType: 'quarterly', clientName: 'Test Client', periodLabel: 'Q3 2026' }, generateReportHTML(f.d, secs));
      },
      '#rptPreviewToolbar button',
    );
    await page.evaluate(() => {
      document.getElementById('reportPreviewContainer').style.display = 'none';
    });
    await outputs(
      'Audit Simple',
      async () => {
        const data = collectASHRAE36Data(900001, '2026-11-10', null);
        window._currentReportData = data;
        showReportOverlay(generateASHRAE36AuditHTML(data, { cover: true, executive: true, costEstimate: true, building: true, setpointReview: true, pointInventory: true }), 'Audit');
      },
      '#reportOverlay .rpt-toolbar-btn',
    );

    ok(errs.length === 0, 'no page errors: ' + errs.slice(0, 2).join(' | '));
  } finally {
    await ctx.close();
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch (e) {
      /* the launcher removes the profile; the temp folder is under CH_TMP_ROOT */
    }
  }
  console.log(fails ? '=== FAILED: ' + fails + ' ===' : '=== report outline: all passed ===');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
