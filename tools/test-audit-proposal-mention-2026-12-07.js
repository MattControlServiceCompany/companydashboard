// tools/test-audit-proposal-mention-2026-12-07.js - M-13 (the Audit Report option that names the Service Proposal) and M-23 (portfolio scores = summed counts).
// Run: CH_TMP_ROOT=<scratch> node tools/test-audit-proposal-mention-2026-12-07.js   (headless bundled Chromium, file://, synthetic data)
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
let fails = 0;
let passes = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (c) passes++;
  else fails++;
};
const A = 991201;

(async () => {
  const ctx = await launchBrowser('audit-proposal-mention');
  try {
    const page = await ctx.newPage();
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof openASHRAE36ReportModal === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    // M-23: the portfolio gauges are the summed counts (never an average of the building percentages).
    const sc = await page.evaluate(() => ({
      two: a36PortfolioScores([
        { ptsRequired: 10, ptsMatched: 10, seqRequired: 0, seqMatched: 0 },
        { ptsRequired: 10, ptsMatched: 1, seqRequired: 10, seqMatched: 2 },
      ]),
      none: a36PortfolioScores([{ ptsRequired: 4, ptsMatched: 2, seqRequired: 0, seqMatched: 0 }]),
      empty: a36PortfolioScores([]),
    }));
    ok(sc.two.pointPct === 55 && sc.two.seqPct === 20 && sc.two.composite === 43, 'M-23: 11 of 20 sensors = 55, 2 of 10 sequences = 20, 13 of 30 overall = 43: ' + JSON.stringify(sc.two));
    ok(sc.none.seqPct === null && sc.none.pointPct === 50, 'M-23: no sequence anywhere = None apply (null), sensors 2 of 4 = 50: ' + JSON.stringify(sc.none));
    ok(sc.empty.composite === 0 && sc.empty.pointPct === 0 && sc.empty.seqPct === null, 'M-23: no building = 0, 0, null');

    // M-13: the option is a normal audit dialog box, default on.
    const opt = await page.evaluate(() => {
      const def = (ASHRAE36_SECTIONS.audit || []).filter((s) => s.key === 'proposalMention')[0];
      openASHRAE36ReportModal(991201, 'audit', true);
      const cb = document.querySelector('.a36SecCheck[data-key="proposalMention"]');
      return { def: !!def && def.defaultOn === true, box: !!cb && cb.checked, label: cb ? cb.parentElement.textContent.trim() : '' };
    });
    ok(opt.def && opt.box, 'M-13: the audit dialog has the box "' + opt.label + '", checked by default');
    const prop = await page.evaluate(() => (ASHRAE36_SECTIONS.proposal || []).some((s) => s.key === 'proposalMention'));
    ok(!prop, 'M-13: the Service Proposal dialog does not have the box');

    // Saved dialog without the key: included, and opening writes nothing. Saved false: off after reopen.
    const mem = await page.evaluate(async (A) => {
      projects.push({ id: A, name: 'Synthetic One', client: 'Synthetic One', type: 'K-12', start: '2025-01-01' });
      await DB.set('en_eqmatrix_' + A, { rows: [{ id: 'a1', building: 'Alpha', category: 'ahu', equipName: 'AHU-1', location: '', points: { 'Supply Air Temp': '55 °F' } }], buildings: [] });
      const d = faLoad(A);
      d.reportDialog = { audit: { style: 'simple', buildings: ['Alpha'], knownBuildings: ['Alpha'], sections: { cover: true, executive: true } } };
      faSave(A, d);
      const before = JSON.stringify(faLoad(A).reportDialog);
      openASHRAE36ReportModal(A, 'audit');
      const cb = document.querySelector('.a36SecCheck[data-key="proposalMention"]');
      const out = { checked: cb.checked, unchanged: JSON.stringify(faLoad(A).reportDialog) === before, hasKey: 'proposalMention' in faLoad(A).reportDialog.audit.sections };
      cb.click(); // the user turns it off: it saves at once
      const off = faLoad(A).reportDialog.audit.sections.proposalMention;
      openASHRAE36ReportModal(A, 'audit');
      out.offSaved = off === false;
      out.offReopen = document.querySelector('.a36SecCheck[data-key="proposalMention"]').checked === false;
      return out;
    }, A);
    ok(mem.checked === true, 'M-13: a saved dialog with no value for the box opens with it included');
    ok(mem.unchanged && !mem.hasKey, 'M-13: opening the dialog without an edit writes nothing');
    ok(mem.offSaved && mem.offReopen, 'M-13: turning it off is saved and is still off when the dialog opens again');

    // The sentence: on = named with the count, off = gone and the paragraph still ends complete.
    const txt = await page.evaluate(() => {
      const real = window._rptA36OppCounts;
      window._rptA36OppCounts = () => ({ total: 5, fullScope: 3, recommended: 3 });
      const on = _a36RecommendedCoverText({ _a36NameProposal: true });
      const dflt = _a36RecommendedCoverText({});
      const off = _a36RecommendedCoverText({ _a36NameProposal: false });
      window._rptA36OppCounts = real;
      return { on, dflt, off };
    });
    ok(/Service Proposal that follows this audit recommends work on 3 of them\.$/.test(txt.on) && txt.dflt === txt.on, 'M-13: on (and no value) names the Service Proposal with the Recommended count: ' + txt.on.trim());
    ok(txt.off === '', 'M-13: off removes the sentence');
    const gen = await page.evaluate(() => {
      const src = generateASHRAE36AuditHTML.toString();
      return { sets: /_a36NameProposal\s*=\s*s\.proposalMention\s*!==\s*false/.test(src) };
    });
    ok(gen.sets, 'M-13: the audit generator reads the option (missing value = included)');
    console.log(passes + ' passed, ' + fails + ' failed');
  } finally {
    await ctx.close();
  }
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
