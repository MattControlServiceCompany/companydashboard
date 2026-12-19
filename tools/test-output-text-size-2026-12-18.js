// tools/test-output-text-size-2026-12-18.js - text of the client outputs (2026-12-18, Matt: all text of a client report is one size, at least 10 pt).
// Guards: (a) the sentence of the Service Proposal summary names "the building" / "the building needs" for one building, and "the 3 buildings" / "the buildings need" for three (_a36BuildingCountPhrase);
// (b) the note under Work by Opportunity Type names the sensor checks when a Sensor check row is present, and keeps the old text when none is;
// (c) no text of the Work by Opportunity Type and Work by Building tables (the former dense tables) has a computed size below the 10 pt floor (RPT_MIN_TEXT_PX), and no table has the rpt-mp-dense class;
// (d) the text layer of the PDF takes the CSS font size of the text (app/report-pdf.js reads fontPx).
// SYNTHETIC data only. Run: CH_TMP_ROOT=<short scratch folder> node tools/test-output-text-size-2026-12-18.js   (exit 0 = all pass)
'use strict';
const fs = require('fs');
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
  const ctx = await launchBrowser('output-text-size');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _rptA36WorkByTypeTokens === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const res = await page.evaluate(() => {
      const names = ['_a36AuditFindingInfo', '_a36ConsolidatedCounts', '_rptA36TypeWorkModel', '_rptA36TierScopeFacts', '_rptA36TierCostData', '_rptA36CostSummaryHTML', '_rptA36ProposalSummaryData', '_pricingGetEstimate', '_rptA36OppDetail', '_a36OpportunityList'];
      const real = {};
      names.forEach((n) => (real[n] = window[n]));
      const plain = (html) => new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html').body.textContent;
      try {
        // (a) the summary sentences
        window._a36AuditFindingInfo = () => null;
        window._a36ConsolidatedCounts = () => ({ sensors: 84, sequences: 5 });
        window._rptA36TypeWorkModel = () => null;
        window._rptA36TierScopeFacts = () => ({ devices: 84, sequences: 5, updates: 0 });
        window._rptA36TierCostData = () => ({ roomCo2: null });
        window._rptA36CostSummaryHTML = () => '';
        const summary = (count, bName, scopeOnly) => {
          const buildings = [];
          for (let i = 0; i < count; i++) buildings.push({ name: bName + ' ' + (i + 1) });
          const d = { project: { id: 900219, name: 'Synthetic' }, portfolio: { totalBuildings: count, composite: 80 }, buildings, _a36CoverBodyOnly: true, _a36ScopeOnly: !!scopeOnly };
          return plain(rptPageASHRAE36ProposalCover(1, d));
        };
        const words = {
          oneSchool: summary(1, 'Alpha School'),
          threeSchool: summary(3, 'Alpha School'),
          oneLibrary: summary(1, 'Alpha Library'),
          threeLibrary: summary(3, 'Alpha Library'),
          oneScope: summary(1, 'Alpha School', true),
          threeScope: summary(3, 'Alpha School', true),
        };
        // (b) the note and (c) the tables
        window._rptA36TypeWorkModel = real._rptA36TypeWorkModel;
        window._rptA36TierScopeFacts = real._rptA36TierScopeFacts;
        window._a36AuditFindingInfo = real._a36AuditFindingInfo;
        const make = (withCheck) => {
          const opp = (n, lib, key, kind, issue) => ({ n, lib, bName: lib, key, kind, issueShort: issue, affected: [], groupLabel: 'Building-wide', units: 1, effect: 'x' });
          const zone = opp(1, 'Alpha School', 'zoneSetpoints', 'seq', 'Zone setpoints differ from standard');
          const fault = opp(2, 'Alpha School', 'deficiency', 'deficiency', 'AHU-7 Area A: Zone Air Temperature sensor reads 0.0, a value outside the possible range.');
          const zoneRow = { building: 'Alpha School', phase: 2, oppKey: 'zoneSetpoints', qty: 4, item: 'Zone setpoints' };
          const checkRow = { building: 'Alpha School', phase: 2, isSensorCheck: true, qty: 2, item: 'Sensor check (labor only)', oppLabel: fault.issueShort };
          const line = (o, rows) => ({ opp: o, item: o.lib + ': ' + o.issueShort, desc: '', qty: 1, devices: [], rows, progQty: 0, ioQty: 0, lineTotal: 100 });
          const lines = [line(zone, [zoneRow])].concat(withCheck ? [line(fault, [checkRow])] : []);
          const allRows = [zoneRow].concat(withCheck ? [checkRow] : []);
          const detail = { recommended: { lines, included: [] }, compliance: { lines: [], included: [] }, 'full-scope': { lines, included: [] } };
          window._a36OpportunityList = () => (withCheck ? [zone, fault] : [zone]);
          window._rptA36ProposalSummaryData = () => ({ perTier: { recommended: allRows, compliance: [], 'full-scope': allRows }, tierTotals: {}, optionalCo2: {}, optionalRepl: { qty: 0 }, notNow: [] });
          window._rptA36TierCostData = () => ({ tiers: [], roomCo2: null, optionalCo2: {} });
          window._pricingGetEstimate = () => null;
          window._rptA36OppDetail = (sd, est, key) => detail[key];
          const d = { project: { id: 900220, name: 'Synthetic' }, portfolio: { totalBuildings: 1 }, buildings: [{ name: 'Alpha School' }], _a36ShowSavings: false };
          const tokens = _rptA36WorkByTypeTokens(d);
          return { tokens, note: tokens.filter((t) => t.key === 'typeNote').map((t) => t.html.replace(/<[^>]*>/g, '')).join(' ') };
        };
        const withCheck = make(true);
        const withoutCheck = make(false);
        const box = document.createElement('div');
        box.style.cssText = 'width:720px;font-size:10px';
        document.body.appendChild(box);
        let tableCount = 0;
        const smallText = [];
        withCheck.tokens.concat(withoutCheck.tokens).forEach((t) => {
          if (t.type !== 'table') return;
          box.innerHTML = _rptA36WorkPartHTML(t, t.rowsHtml, '', true);
          _rptApplyMinFontFloor(box);
          tableCount += box.querySelectorAll('table').length;
          if (box.querySelector('.rpt-mp-dense')) smallText.push('dense class in ' + t.key);
          const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
          let node;
          while ((node = walker.nextNode())) {
            if (!node.nodeValue.trim()) continue;
            const px = parseFloat(getComputedStyle(node.parentElement).fontSize);
            if (px < RPT_MIN_TEXT_PX - 0.005) smallText.push(t.key + ': ' + px + 'px: ' + node.nodeValue.trim().slice(0, 30));
          }
        });
        box.remove();
        return { words, noteWith: withCheck.note, noteWithout: withoutCheck.note, tableCount, smallText, floorPx: RPT_MIN_TEXT_PX };
      } finally {
        names.forEach((n) => (window[n] = real[n]));
      }
    });
    // (a)
    const w = res.words;
    ok(/at the building in this assessment\./.test(w.oneSchool) && !/\b1 building/.test(w.oneSchool), '(a) one building: "at the building in this assessment", no "1 building"');
    ok(/the building needs 84 devices installed/.test(w.oneSchool), '(a) one building: "the building needs 84 devices installed"');
    ok(/at the 3 buildings in this assessment\./.test(w.threeSchool) && /the buildings need 84 devices installed/.test(w.threeSchool), '(a) three buildings: "the 3 buildings", "the buildings need"');
    ok(/at the library in this assessment\./.test(w.oneLibrary) && /the library needs 84 devices installed/.test(w.oneLibrary), '(a) one library: "the library", "the library needs"');
    ok(/at the 3 libraries in this assessment\./.test(w.threeLibrary) && /the libraries need 84 devices installed/.test(w.threeLibrary), '(a) three libraries: "the 3 libraries", "the libraries need"');
    ok(/at the building\. A device/.test(w.oneScope) && /at the 3 buildings\. A device/.test(w.threeScope), '(a) scope-only summary: "at the building." and "at the 3 buildings."');
    // (b)
    ok(res.noteWith === 'Program changes: changes to existing programming (zone setpoints) and sensor checks (labor only).', '(b) with a sensor check row the note names the checks: ' + res.noteWith);
    ok(res.noteWithout === 'Program changes: changes to existing programming (zone setpoints).', '(b) with no sensor check row the note is the old text: ' + res.noteWithout);
    // (c)
    ok(res.tableCount >= 2, '(c) the type table and the building table were rendered (' + res.tableCount + ' tables)');
    ok(res.smallText.length === 0, '(c) no text below the floor of ' + res.floorPx + 'px (10 pt): ' + JSON.stringify(res.smallText.slice(0, 5)));
    // (d)
    const pdfSource = fs.readFileSync(path.join(ROOT, 'app', 'report-pdf.js'), 'utf8');
    ok(/sizePt = Math\.max\(2, wd\.fontPx \* RPT_PDF_PT_PER_PX\)/.test(pdfSource) && !/wd\.h \/ 1\.15/.test(pdfSource), '(d) the PDF text layer size is the CSS font size of the text');
    ok(errs.length === 0, 'no page errors: ' + errs.slice(0, 2).join(' | '));
  } catch (e) {
    console.log('FAIL exception: ' + (e && e.stack ? e.stack : e));
    fails++;
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
