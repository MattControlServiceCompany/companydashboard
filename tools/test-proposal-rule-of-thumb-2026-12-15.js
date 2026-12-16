// tools/test-proposal-rule-of-thumb-2026-12-15.js - the rule-of-thumb checks of the Service Proposal options dialog (backlog 5c12806d, Matt 2026-12-15).
// SYNTHETIC values only, no client names; headless bundled Chromium, no network. Rules checked:
//   1. the dialog of the Service Proposal shows the block "Rule-of-thumb checks" with the right math for known inputs (price, sq ft, $/sq ft, hours, $/hour, hours/1,000 sq ft);
//   2. each value has its formula with the real inputs in the title text; a library with no area shows "No area"; the Audit Report dialog has no block;
//   3. the Service Proposal made with every section on has no "Rule-of-thumb" text;
//   4. opening the dialog writes no data key (no localStorage write, no sset call).
// Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-rule-of-thumb-2026-12-15.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('proposal-rule-of-thumb');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _a36RuleOfThumbData === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const out = await page.evaluate(async () => {
      const PID = 900470;
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      const eq = [mk('a1', 'Alpha Library', 'ahu', 'AHU-A', { 'Supply Air Temp': '55.2 F' }), mk('b1', 'Beta Library', 'ahu', 'AHU-B', { 'Supply Air Temp': '55.2 F' }), mk('c1', 'Gamma Library', 'ahu', 'AHU-C', { 'Supply Air Temp': '55.2 F' })];
      await sset('en_eqmatrix_' + PID, { rows: eq, importedAt: null, buildings: ['Alpha Library', 'Beta Library', 'Gamma Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      // Utility buildings with a floor area (Gamma has none).
      const ub = getUDProj(PID).buildings;
      ub.push({ id: 'ub-a', name: 'Alpha Library', sqft: 10000, meters: [] }, { id: 'ub-b', name: 'Beta Library', sqft: 20000, meters: [] }, { id: 'ub-c', name: 'Gamma Library', meters: [] });
      // Known tier totals: workbook tasks of 10 + 20 + 5 = 35 hours.
      const wb = { tasks: [{ id: 'install_per_point', hours: 10 }, { id: 'bas_programming', hours: 20 }, { id: 'sensor_investigation', hours: 5 }] };
      const tt = (g, p1, p2, withWb) => Object.assign({ grand: g, phase1: p1, phase2: p2, method: 'workbook' }, withWb ? { workbook: wb } : {});
      const sd = {
        buildings: [
          { building: 'Alpha Library', tiers: { compliance: { total: 3000 }, recommended: { total: 6000 }, 'full-scope': { total: 9000 } } },
          { building: 'Beta Library', tiers: { compliance: { total: 0 }, recommended: { total: 4000 }, 'full-scope': { total: 11000 } } },
          { building: 'Gamma Library', tiers: { compliance: { total: 0 }, recommended: { total: 0 }, 'full-scope': { total: 500 } } },
        ],
        tierTotals: { compliance: tt(3000, 1000, 2000, true), recommended: tt(10000, 4000, 6000, true), 'full-scope': tt(20500, 8000, 12500, true) },
        perTier: { compliance: [], recommended: [], 'full-scope': [] },
        optional: {}, option: {}, notNow: [], recommendedNone: false, baseline: { libraries: [] },
      };
      const realCompute = window._pricingComputeSummaryData;
      window._pricingComputeSummaryData = () => JSON.parse(JSON.stringify(sd));
      const res = {};
      const keys = [];
      const lsSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k) { keys.push(k); return lsSet.apply(this, arguments); };
      const realSset = window.sset;
      window.sset = function (k) { keys.push('sset:' + k); return realSset.apply(this, arguments); };
      openASHRAE36ReportModal(PID, 'proposal');
      await new Promise((r) => setTimeout(r, 400));
      res.writes = keys.slice();
      window.sset = realSset;
      Storage.prototype.setItem = lsSet;
      const box = document.getElementById('a36RuleOfThumbBox');
      res.boxText = box ? box.innerText : null;
      const rows = box ? Array.from(box.querySelectorAll('#a36RuleOfThumbOptions tbody tr')).map((tr) => Array.from(tr.children).map((c) => ({ t: c.textContent.trim(), title: c.getAttribute('title') || '' }))) : [];
      res.rows = rows;
      const lrows = box ? Array.from(box.querySelectorAll('#a36RuleOfThumbLibs tbody tr')).map((tr) => Array.from(tr.children).map((c) => c.textContent.trim())) : [];
      res.libRows = lrows;
      // The Audit Report dialog has no block.
      openASHRAE36ReportModal(PID, 'audit');
      await new Promise((r) => setTimeout(r, 200));
      res.auditHasBox = !!document.getElementById('a36RuleOfThumbBox');
      // The proposal made with every section on has no such text.
      const d = collectASHRAE36Data(PID, '2026-12-15', null);
      d._a36ProposalSummary = JSON.parse(JSON.stringify(sd));
      const all = {};
      // every section of the proposal, but not the two list-only exports (proposalScopeOnly, proposalItemizedOnly: v472/v473 modes that override the other boxes and print the list alone)
      ASHRAE36_SECTIONS.proposal.forEach((s) => { all[s.key] = !/^proposal(ScopeOnly|ItemizedOnly)$/.test(s.key); });
      let html = '';
      try { html = generateASHRAE36ProposalHTML(d, all); } catch (e) { res.genError = String(e.message); }
      res.htmlLen = html.length;
      res.htmlHasRot = /rule-of-thumb/i.test(html) || /a36RuleOfThumb/.test(html);
      window._pricingComputeSummaryData = realCompute;
      return res;
    });

    const r = out.rows;
    ok(out.boxText && /Rule-of-thumb checks/.test(out.boxText), 'the Service Proposal dialog shows the Rule-of-thumb checks block');
    ok(r.length === 3, 'three option rows: ' + r.length);
    const cells = (i) => r[i].map((c) => c.t);
    // Compliance: price $3,000 (footed to $100), Alpha only: 10,000 sq ft; 35 hours.
    ok(JSON.stringify(cells(0)) === JSON.stringify(['Compliance', '$3,000', '10,000', '$0.30', '35.0', '$85.71', '3.50']), 'Compliance math: ' + cells(0).join(' | '));
    ok(r[0][3].title === '$3,000 / 10,000 sq ft' && r[0][5].title === '$3,000 / 35.0 hours' && /35\.0 hours \/ 10,000 sq ft x 1,000/.test(r[0][6].title), 'Compliance formulas in the titles: ' + r[0][3].title + ' ; ' + r[0][5].title + ' ; ' + r[0][6].title);
    // Recommended: $10,000; Alpha + Beta = 30,000 sq ft.
    ok(JSON.stringify(cells(1)) === JSON.stringify(['Recommended', '$10,000', '30,000', '$0.33', '35.0', '$285.71', '1.17']), 'Recommended math: ' + cells(1).join(' | '));
    // Full Scope: Gamma has no area: the price keeps the work, the area counts Alpha + Beta, and a star flags it.
    ok(cells(2)[2] === '30,000' && cells(2)[3] === '$0.68 *' && /Gamma Library/.test(r[2][3].title) && cells(2)[6] === '1.17 *', 'Full Scope with a library of no area is flagged: ' + cells(2).join(' | '));
    ok(out.libRows.length === 1 + 2 + 3 && out.libRows.some((x) => x[0] === 'Full Scope' && x[1] === 'Gamma Library' && x[3] === 'No area' && x[4] === 'No area'), 'one row for each library with priced work; Gamma shows No area (' + out.libRows.length + ' rows)');
    ok(out.libRows.some((x) => x[0] === 'Recommended' && x[1] === 'Beta Library' && x[2] === '$4,000' && x[3] === '20,000' && x[4] === '$0.20'), 'library row math: Beta Recommended $4,000 / 20,000 = $0.20');
    ok(!out.auditHasBox, 'the Audit Report dialog has no rule-of-thumb block');
    ok(!out.genError && out.htmlLen > 1000, 'the proposal was made with every section on (' + out.htmlLen + ' characters' + (out.genError ? ', error ' + out.genError : '') + ')');
    ok(out.htmlHasRot === false, 'the proposal HTML has no "Rule-of-thumb" text');
    ok(out.writes.length === 0, 'opening the dialog writes no data key: ' + JSON.stringify(out.writes));
    ok(errs.length === 0, 'no page errors: ' + errs.slice(0, 2).join(' | '));
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
