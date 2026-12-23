// tools/test-report-page-packing.js - the quarterly report packs the pages after the core pages (Matt 2026-11-06):
// a group starts a new page, units flow onto a page while they fit, no page of a group is left part empty when the next
// unit would have fit, every page body stays in the budget, and an unchecked section leaves no empty page.
// SYNTHETIC data, headless bundled Chromium. Run: CH_TMP_ROOT=<scratch> node tools/test-report-page-packing.js
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
(async () => {
  const ctx = await launchBrowser('report-page-packing');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _rptQuarterReportHTML === 'function' && typeof REPORT_SECTIONS !== 'undefined', null, { timeout: 30000 });
    const res = await page.evaluate(() => {
      const yms = ['2026-07', '2026-08', '2026-09'];
      const mon = (ym, sav) => ({ month: ym, bl: 1000, cur: 1100, blCost: 900, curCost: 800, savings: sav, kwhBl: 1000, kwhCur: 1100, kwBl: 10, kwCur: 11 });
      const com = (k) => ({
        monthly: yms.map((ym, i) => mon(ym, 10 + i)),
        kwhBl: 3000, kwhCur: 3300, kwBl: 30, kwCur: 33, thermsBl: 3000, thermsCur: 3300, galBl: 3000, galCur: 3300,
        costBl: 2700, costCur: 2400, costSaved: 33, kwCostSaved: 3,
      });
      const bld = (name) => ({
        id: name, name, sqft: 100000, status: 'on_track', savings: 33, savingsPct: 3, blCost: 8100, curCost: 7200, type: 'K-12 School',
        commodities: ['Electric', 'Gas', 'Propane'],
        electric: com(), gas: com(), propane: com(),
        eui: { baseline: 41.1, current: 31.1, cbecs: 48.5 }, euiQ: { baseline: 10, current: 11 },
        euiWindow: { first: '2026-01', last: '2026-09', months: 9 }, meterDetails: [], baselineMaps: { elecByMo: {}, gasByMo: {}, propaneByMo: {}, waterByMo: {} }, blMonths: [],
      });
      const d = {
        period: { type: 'quarterly', quarter: 3, year: 2026, label: 'Q3 2026', yearMonths: yms, start: '2026-07', end: '2026-09' },
        project: { id: 'p1', client: 'Test School District', name: 'Test Project', sqft: 200000, blStart: '2025-01', blEnd: '2025-12' },
        contract: { quarterlyTargets: [1111, 1111, 1111, 1111], quarterlyActuals: [1111, 1111, 1111], currentYear: 1, years: 3, hasCsc: true, cscPct: 60, clientPct: 40, escalation: 3, actualsThroughQuarter: 3 },
        totals: { savings: 99, blCost: 16200, curCost: 14400, kwhBl: 6000, kwhCur: 6600, thermsBl: 6000, thermsCur: 6600, propaneBl: 6000, propaneCur: 6600, euiBaseline: 41.1, euiCurrent: 31.1, euiBaselineQ: 10, euiCurrentQ: 11, euiPeriodLabel: 'Jan 2026 to Sep 2026', weatherWaiting: [] },
        buildings: ['Building A', 'Building B', 'Building C', 'Building D', 'Building E', 'Building F'].map(bld),
        weather: { monthly: [], totals: { cddBl: 0, cddCur: 0 } },
        rawBills: [{ bid: 'Building A', building: 'Building A', commodity: 'Electric', account: 'ZZ9', ym: '2026-07', kwh: 1100, amount: 800, kw: 11 }], approvedChanges: [{ completedDate: '2026-08-01', building: 'Building A', proposedChange: 'Set point change', approvedBy: 'Test', source: 'Change Order' }],
      };
      // Stubs for the two inputs the synthetic data does not carry: a meter table per building, and a quarter the contract does
      // not bill (the Year-to-Date table must close its Savings column to the last row).
      const origSummary = window.rptPageBuildingSummary;
      const meterRows = (nm) => '<table class="rpt-table"><thead><tr><th>Month</th><th>kWh</th></tr></thead><tbody>' + ['Jul', 'Aug', 'Sep'].map((m) => '<tr><td>' + m + '</td><td>1</td></tr>').join('') + '</tbody></table>';
      window.rptPageBuildingSummary = function (n, dd, b) {
        const r = origSummary.apply(this, arguments);
        r.meterPerfHTML = '<div style="margin-top:8px"><div>Meter Performance - ' + b.name + '</div>' + meterRows(b.name) + meterRows(b.name) + '</div>';
        return r;
      };
      window.billableSavingsWithPresented = function () {
        return { total: 26948 };
      };
      window.savingsNotBilledWithPresented = function () {
        return { shortfall: 6495.54, presented: -2710 };
      };
      const on = {};
      REPORT_SECTIONS.forEach((s) => (on[s.key] = true));
      const groupOf = {};
      REPORT_SECTIONS.forEach((s) => (groupOf[s.key] = s.group));
      const analyse = (opts) => {
        const html = _rptQuarterReportHTML(d, opts);
        const host = document.createElement('div');
        host.style.cssText = 'position:absolute;left:-9999px;top:0;width:816px';
        host.innerHTML = html;
        document.body.appendChild(host);
        const pages = [...host.querySelectorAll('.rpt-page')].map((p) => {
          const body = p.querySelector('.rpt-body');
          const subs = body ? [...body.children].filter((c) => c.hasAttribute('data-subsection')) : [];
          return {
            title: (p.querySelector('.rpt-pg-title') || {}).textContent || '',
            keys: subs.map((c) => c.getAttribute('data-subsection')),
            h: body ? _rptQMeasureH(body.innerHTML) : 0,
            firstUnitH: subs.length ? _rptQMeasureH(subs[0].outerHTML) : 0,
            bodyHtml: body ? body.innerHTML : '',
            firstHtml: subs.length ? subs[0].outerHTML : '',
            empty: body ? body.textContent.trim() === '' : false,
          };
        });
        const allH2 = [...host.querySelectorAll('h2')];
        const pageOf = (el) => [...host.querySelectorAll('.rpt-page')].indexOf(el.closest('.rpt-page'));
        // Building summaries: the Monthly Use heading sits in one block with the Savings table and the EUI table.
        const sumBlocks = allH2.filter((h) => /^Monthly Use/.test(h.textContent)).map((h) => {
          const k = h.closest('[data-unit="keep"]');
          return !!(k && [...k.querySelectorAll('h2')].some((x) => /^Savings,/.test(x.textContent)) && /Site EUI, /.test(k.textContent));
        });
        // Meter blocks: the section heading is on the page of the first meter table, ahead of it.
        const mBlocks = [...host.querySelectorAll('[data-unit="keep"]')].filter((k) => /Meter Performance -/.test(k.textContent));
        let meterHeadOk = false;
        let meterHeadCount = 0;
        if (mBlocks.length) {
          const pg = mBlocks[0].closest('.rpt-page');
          const t = (pg.querySelector('.rpt-pg-title') || {}).textContent || '';
          const h = [...pg.querySelectorAll('h2')].find((x) => /^(?:\d+\. )?Meter Performance \(All Buildings\)/.test(x.textContent));
          meterHeadOk = /^(?:\d+\. )?Meter Performance \(All Buildings\)/.test(t) || !!(h && h.compareDocumentPosition(mBlocks[0]) & Node.DOCUMENT_POSITION_FOLLOWING);
          meterHeadCount = [...host.querySelectorAll('.rpt-pg-title')].filter((x) => /^(?:\d+\. )?Meter Performance \(All Buildings\)/.test(x.textContent)).length + allH2.filter((x) => /^(?:\d+\. )?Meter Performance \(All Buildings\)/.test(x.textContent) && !(x.closest('.rpt-page').querySelector('.rpt-pg-title') || {}).textContent.replace(/^\d+\. /, '').startsWith('Meter Performance (All')).length;
        }
        // Header units never split: the billed kW headers of the electricity table hold "kW" on a line of its own.
        const elecH2 = allH2.find((h) => /^Electricity by Building/.test(h.textContent));
        const kwLines = [];
        if (elecH2) {
          let el = elecH2.nextElementSibling;
          while (el && el.tagName !== 'TABLE') el = el.nextElementSibling;
          if (el) el.querySelectorAll('th').forEach((th) => th.innerHTML.split(/<br\s*\/?>/i).forEach((ln) => { if (/(^|[^A-Za-z])kW$/.test(ln.replace(/<[^>]*>/g, ""))) kwLines.push(ln.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/ /g, ' ')); }));
        }
        // Year-to-Date: the Savings column adds to the last row.
        let ytd = null;
        host.querySelectorAll('table').forEach((t) => {
          const hs = [...t.querySelectorAll('th')].map((x) => x.textContent);
          if (!hs.some((h) => /^Savings measured/.test(h)) || !hs.some((h) => /^Month/.test(h))) return;
          const num = (tr) => {
            const c = tr.cells[tr.cells.length - 1].textContent.replace(/[\s$,]/g, '').replace(/−/g, '-');
            return Number(c);
          };
          const trs = [...t.querySelectorAll('tbody tr')];
          const ti = trs.findIndex((tr) => /^Total/.test(tr.cells[0].textContent));
          const mi = trs.findIndex((tr) => /^Measured /.test(tr.cells[0].textContent));
          const last = trs[ti];
          ytd = { sum: trs.slice(0, mi >= 0 ? mi : ti).reduce((a, tr) => a + num(tr), 0), last: num(last), labels: trs.map((tr) => tr.cells[0].textContent) };
        });
        const sumH = allH2.filter((h) => /^Monthly Use/.test(h.textContent)).map((h) => _rptQMeasureH(h.closest('[data-unit="keep"]').outerHTML));
        host.remove();
        return { sumH, pages, html, sumBlocks, mBlocks: mBlocks.length, meterHeadOk, meterHeadCount, kwLines, ytd, sumPages: allH2.filter((h) => /^Monthly Use/.test(h.textContent)).map(pageOf) };
      };
      const r = analyse(on);
      const packed = r.pages.filter((p) => p.keys.length);
      const out = { count: r.pages.length, budget: RPT_Q_PAGE_BODY_PX, mixed: [], over: [], waste: [], low: [], unmade: [], pageNums: [] };
      packed.forEach((p, i) => {
        const g = new Set(p.keys.map((k) => groupOf[k]));
        if (g.size > 1) out.mixed.push(i);
        if (p.h > RPT_Q_PAGE_BODY_PX) out.over.push(i);
        const nx = packed[i + 1];
        // Matt 2026-12-18 (all text at least 10 pt, never shrunk to fit): a report with no presented record packs the Financial Summary and Savings Performance
        // with the flow packer and each starts its own page (flowStrict), and the pages between them are not packed pages. A "(continued)" page may then be
        // under half full or leave room: the next page belongs to the next section, not to the same flow.
        const secOf = (k) => REPORT_SECTIONS.find((s) => s.key === k) || {};
        const nextOwn = nx && (secOf(nx.keys[0]).flowStrict || secOf(nx.keys[0]).ownPage || secOf(p.keys[p.keys.length - 1]).flowStrict);
        if (nx && !nextOwn && groupOf[nx.keys[0]] === groupOf[p.keys[0]]) {
          // The packer measures the page and the unit together (margins collapse) and adds the heading of the unit (lead) when the unit
          // follows other units; the check measures them together and keeps 8px for that heading.
          if (_rptQMeasureH(p.bodyHtml + (/^(<div[^>]*>)?<h[1-6][ >]/.test(nx.firstHtml) ? '' : '<h2>' + nx.title + '</h2>') + nx.firstHtml) <= RPT_Q_PAGE_BODY_PX - 8) out.waste.push(p.title + ' then ' + nx.title);
          if (p.h < RPT_Q_PAGE_BODY_PX / 2) out.low.push(p.title + ' ' + Math.round(p.h));
        }
      });
      const total = (r.html.match(/Page \d+ of (\d+)/) || [])[1];
      out.total = Number(total);
      out.pageNums = [...r.html.matchAll(/Page (\d+) of \d+/g)].map((m) => Number(m[1]));
      out.packedCount = packed.length;
      out.titles = packed.map((p) => p.title);
      // unchecking a section removes its blocks and leaves no empty page
      REPORT_SECTIONS.filter((s) => s.flow).forEach((s) => {
        const o2 = Object.assign({}, on);
        o2[s.key] = false;
        const a = analyse(o2);
        const still = a.pages.some((p) => p.keys.indexOf(s.key) >= 0);
        if (still || a.pages.some((p) => p.empty)) out.unmade.push(s.key);
      });
      // two buildings: the meter section opens on the page that holds the last summary, so it needs its own heading there
      const savedBlds = d.buildings;
      d.buildings = savedBlds.slice(0, 2);
      const r2 = analyse(on);
      d.buildings = savedBlds;
      out.meterHead2 = r2.meterHeadOk && r2.meterHeadCount === 1;
      out.sumBlocks = r.sumBlocks;
      out.sumPages = r.sumPages;
      out.sumH = r.sumH;
      out.mBlocks = r.mBlocks;
      out.meterHeadOk = r.meterHeadOk;
      out.meterHeadCount = r.meterHeadCount;
      out.kwLines = r.kwLines;
      out.ytd = r.ytd;
      out.coreFirst = r.pages.slice(0, 7).map((p) => p.title);
      // Appendix B opens its own page: a short Appendix A page leaves room, and Appendix B content must still start under an "Appendix B" title.
      {
        const origA = window._rptQMethodPage;
        const origB = window._rptQAppendixBPages;
        window._rptQMethodPage = (n, dd, f, letter) => rptPage(n, 'Appendix ' + letter + ': How Savings Are Measured', '<h2>Method</h2><ul><li>short method line</li></ul>', { data: dd, letterhead: false, label: 'Page ' + n + ' - Method' });
        window._rptQAppendixBPages = (n, dd, f, letter) => ({
          html: rptPage(n, 'Appendix ' + letter + ': Baseline Calculation', '<h2>Marker Building</h2><table class="rpt-table"><thead><tr><th>Month</th><th>kWh</th></tr></thead><tbody><tr><td>Jan</td><td>1</td></tr></tbody></table>', { data: dd, letterhead: false, label: 'Page ' + n + ' - Appendix ' + letter }),
          pageCount: 1,
        });
        const ra = analyse(on);
        window._rptQMethodPage = origA;
        window._rptQAppendixBPages = origB;
        out.appB = ra.pages.filter((p) => p.bodyHtml.indexOf('Marker Building') >= 0).map((p) => p.title);
        out.appATitles = ra.pages.filter((p) => /^Appendix A/.test(p.title)).map((p) => p.title + ' | ' + (p.bodyHtml.indexOf('short method line') >= 0 ? 'method' : '') + (p.bodyHtml.indexOf('Marker Building') >= 0 ? ' MARKER' : ''));
      }
      // Appendix A prints no blank placeholder: a sentence whose value is missing is left out; a project with the data prints it.
      {
        const methodText = (dd) => {
          const host = document.createElement('div');
          host.innerHTML = _rptQMethodPage(30, dd, _rptQFacts(dd), 'A');
          return host.textContent.replace(/\s+/g, ' ');
        };
        out.fullText = methodText(d);
        const blank = JSON.parse(JSON.stringify(d));
        blank.project.blStart = '—';
        blank.project.blEnd = '—';
        blank.contract = { quarterlyTargets: [0, 0, 0, 0], quarterlyActuals: [], currentYear: 1, years: 3, cscPct: null, clientPct: null, escalation: 0 };
        out.blankText = methodText(blank);
      }
      return out;
    });
    console.log(JSON.stringify({ count: res.count, packed: res.packedCount, titles: res.titles }));
    ok(res.packedCount > 0 && res.count < 7 + res.packedCount + 2, 'pages after the core pages are packed (' + res.packedCount + ' packed pages)');
    ok(res.mixed.length === 0, 'a page never mixes two sidebar groups: ' + res.mixed.join(','));
    ok(res.over.length === 0, 'every packed page body is inside the budget ' + res.budget + 'px: ' + res.over.join(','));
    ok(res.waste.length === 0, 'no page leaves room for the first block of the next page of its group: ' + res.waste.join(' | '));
    ok(res.low.length === 0, 'no page that is not the last of its group is under half full: ' + res.low.join(' | '));
    ok(res.unmade.length === 0, 'unchecking a section removes its blocks and leaves no empty page: ' + res.unmade.join(','));
    ok(res.sumBlocks.length === 6 && res.sumBlocks.every(Boolean), 'each building summary (Savings, Monthly Use, EUI tables) is one block: ' + res.sumBlocks.join(','));
    {
      const perPage = {};
      res.sumPages.forEach((pg) => (perPage[pg] = (perPage[pg] || 0) + 1));
      const counts = Object.values(perPage);
      // At 10 pt a 3-fuel summary is taller: one or two to a page (Matt 2026-12-18, never shrink to fit), all six summaries on the pages, none split.
      ok(counts.reduce((a, b) => a + b, 0) === 6 && counts.every((c) => c >= 1 && c <= 2), 'six 3-fuel building summaries sit one or two to a page: ' + JSON.stringify(perPage));
    }
    console.log('summary block heights (px): ' + JSON.stringify(res.sumH) + ', page body budget ' + res.budget);
    ok(res.mBlocks === 6 && res.meterHeadOk && res.meterHeadCount === 1, 'the Meter Performance heading is on the page of the first meter block, once: blocks ' + res.mBlocks + ', ok ' + res.meterHeadOk + ', count ' + res.meterHeadCount);
    ok(res.meterHead2, 'the Meter Performance heading precedes the first meter block when it follows a building summary on the page');
    ok(res.kwLines.length > 0 && res.kwLines.every((l) => l !== 'kW'), 'no billed kW header leaves the unit alone on a line: ' + JSON.stringify(res.kwLines));
    ok(res.ytd && res.ytd.sum === res.ytd.last && res.ytd.labels.some((l) => /^Difference \(measured minus billed\)/.test(l)), 'the Year-to-Date Savings column adds to its Total row: ' + JSON.stringify(res.ytd));
    ok(res.pageNums.every((n, i) => n === i + 1) && res.pageNums.length === res.total, 'the page numbers run 1 to ' + res.total);
    ok(res.appB.length === 1 && /^Appendix B/.test(res.appB[0]), 'Appendix B content starts under an "Appendix B" page title: ' + JSON.stringify(res.appB));
    ok(res.appATitles.length === 1 && res.appATitles[0].indexOf('MARKER') < 0, 'no Appendix A page carries Appendix B content: ' + JSON.stringify(res.appATitles));
    ok(/Baseline model\. A weather model is fitted to the use of each electricity and gas meter from 2025-01 through 2025-12\./.test(res.fullText) && /contract target, \$4,444, is the sum of the four quarterly allocated targets; later years escalate it 3% a year/.test(res.fullText) && /Control Service Company \(60%\) and District share \(40%\) split it\./.test(res.fullText), 'Appendix A with the data prints its bullets: baseline model, contract totals, share');
    ok(!/from\s+(—|-)?\s*through/.test(res.blankText) && res.blankText.indexOf('Baseline model') < 0, 'no "from — through —" baseline bullet when the baseline period is missing');
    ok(res.blankText.indexOf('Contract totals') < 0 && !/\$0/.test(res.blankText) && !/escalate it/.test(res.blankText), 'no contract-target bullet ($0, escalate) when the contract has no targets');
    ok(!/\(%\)|Control Service Company \(/.test(res.blankText) && res.blankText.indexOf('split it') < 0, 'no "(%) ... split it" sentence when there is no CSC or client share');
    ok(!/Contract period:\s*\.|Contract time elapsed:\s*\./.test(res.blankText) && res.blankText.indexOf('Contract period') < 0, 'no empty "Contract period: ." bullet');
    ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs[0] : ''));
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error('ERR', e);
  process.exit(1);
});
