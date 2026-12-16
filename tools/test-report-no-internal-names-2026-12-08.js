// tools/test-report-no-internal-names-2026-12-08.js - client reports never name an internal site part (backlog 0f3f952a).
// Renders the Audit Report (Simple and Detailed), the Service Proposal and the Audit Proposal through the real dialog path,
// from a SYNTHETIC project that has a meter row (so the "points in all" sentence prints), and fails on any internal name in the page text.
// Headless bundled Chromium. Run: CH_TMP_ROOT=<scratch> node tools/test-report-no-internal-names-2026-12-08.js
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
// Internal parts of the site. A client never sees these (Matt 2026-12-08).
const FORBIDDEN = [
  /equipment matrix/i, /energy savings tab/i, /cost estimate tab/i, /utility data tab/i, /on the utility data/i, /hvac load estimate/i,
  /project settings/i, /calc(ulation)? templates?/i, /companyhub/i, /\bthe site\b/i, /\bmatrix rows?\b/i, /set points (&|&amp;|and) schedules tab/i, /utility data/i, /tab/i,
  /\b(en|em)_[a-z]+_\d+/i, /\bemPointTotal\b/, /\bpointInventory\b/,
];
(async () => {
  const ctx = await launchBrowser('report-no-internal-names');
  try {
    const page = await ctx.newPage();
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof collectASHRAE36Data === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const out = await page.evaluate(async () => {
      const PID = 900003;
      const projects = JSON.parse(localStorage.getItem('en_projects') || '[]');
      const pts = (n) => {
        const o = {};
        for (let i = 0; i < n; i++) o['Point ' + i] = String(i);
        return o;
      };
      const ahuPts = Object.assign({ 'Supply Air Temp': '55 F', 'Return Air Temp': '72 F', 'Duct Static Pressure': '1.1 in H2O', 'Outside Air Temp': '61 F' }, pts(6));
      const row = (id, building, cat, name, p) => ({ id, building, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: p });
      const rows = [
        row('r1', 'Gamma Library', 'ahu', 'AHU-1', ahuPts),
        row('r2', 'Gamma Library', 'ahu', 'AHU-2', ahuPts),
        row('r3', 'Gamma Library', 'meter', 'Main Electric Meter', pts(40)),
      ];
      projects.push({ id: PID, name: 'Synthetic Check Libraries', client: 'Synthetic', type: 'Library', start: '2025-01-01' });
      localStorage.setItem('en_projects', JSON.stringify(projects));
      await DB.set('en_eqmatrix_' + PID, { rows, importedAt: null, buildings: ['Gamma Library'] });
      const text = () => document.getElementById('reportPages').innerText;
      const res = { inv: collectASHRAE36Data(PID, '2026-12-08', null).pointInventory };
      const run = async (type, style) => {
        openASHRAE36ReportModal(PID, type, true);
        const modal = document.getElementById('ashrae36ReportModal');
        // every section on, except the two list-only exports (proposalScopeOnly, proposalItemizedOnly: v472/v473 modes that override the other boxes and print the list alone)
        modal.querySelectorAll('.a36SecCheck').forEach((c) => { c.checked = !/^proposal(ScopeOnly|ItemizedOnly)$/.test(c.dataset.key); });
        const r = modal.querySelector('input[name="a36Style"][value="' + style + '"]');
        if (r) { r.checked = true; if (window._a36StyleChanged) _a36StyleChanged(); }
        generateASHRAE36Preview();
        await new Promise((r2) => setTimeout(r2, 1500));
        return text();
      };
      res.auditDetailed = await run('audit', 'detailed');
      res.auditSimple = await run('audit', 'simple');
      res.proposal = await run('proposal', 'simple');
      generateAuditProposalPreview(PID, 'bas');
      res.auditProposal = text();
      return res;
    });
    console.log('INFO inventory ' + JSON.stringify(out.inv));
    for (const k of ['auditDetailed', 'auditSimple', 'proposal', 'auditProposal']) {
      ok(out[k].length > 500, k + ': rendered (' + out[k].length + ' characters)');
      for (const re of FORBIDDEN) {
        const m = out[k].match(re);
        ok(!m, k + ': no ' + re + (m ? ' (found: "' + out[k].slice(Math.max(0, m.index - 60), m.index + 80).replace(/\s+/g, ' ') + '")' : ''));
      }
    }
    // Other report pages with client text (Matt 2026-12-08): the BAS Set Points page (no data and with data) and the Observations page of a building with no bills.
    const other = await page.evaluate(() => {
      const res = {};
      const tryRun = (k, f) => { try { const v = f(); res[k] = String(v && v.html !== undefined ? v.html : v).replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&'); } catch (e) { res[k] = 'ERROR ' + e.message; } };
      tryRun('setPointsEmpty', () => rptPageSetPoints(1, { project: { name: 'Synthetic', client: 'Synthetic' }, setpoints: [], buildings: [] }));
      tryRun('setPointsData', () => rptPageSetPoints(1, { project: { name: 'Synthetic', client: 'Synthetic' }, setpoints: [{ buildingId: 'b1', building: 'Alpha', viewMode: 'average', zones: [], occHeat: 70, occCool: 75 }], buildings: [{ id: 'b1', name: 'Alpha' }] }));
      tryRun('noBills', () => rptPageObservations(1, { project: { name: 'Synthetic', client: 'Synthetic' }, period: { label: 'Q1 2030', quarter: 1 }, totals: { savings: 0 }, contract: null, buildings: [{ id: 'b1', name: 'Alpha', status: 'no_data', savings: 0, meters: [] }], summary: {}, _rptSynthetic: true }));
      return res;
    });
    for (const k of Object.keys(other)) {
      console.log('INFO ' + k + ': ' + other[k].replace(/\s+/g, ' ').slice(0, 200));
      ok(!/^ERROR/.test(other[k]), k + ': rendered without error');
      for (const re of FORBIDDEN) ok(!re.test(other[k]), k + ': no ' + re);
    }
    ok(/No BAS data has been uploaded for this project/.test(other.setPointsEmpty) && /Source: BAS export uploaded for this project/.test(other.setPointsData), 'set points page: plain words, no tab name');
    console.log('INFO noBills has the plain sentence: ' + /have been received/.test(other.noBills));
    ok(/hold [\d,]+ point entries in all\. The other [\d,]+ are on items that are not units of the audit/.test(out.auditDetailed), 'auditDetailed: the points-in-all sentence is printed in plain words');
  } finally {
    await ctx.close();
  }
  console.log(fails ? '\n' + fails + ' FAILED' : '\nAll passed');
  process.exit(fails ? 1 : 0);
})();
