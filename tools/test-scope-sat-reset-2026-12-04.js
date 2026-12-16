// tools/test-scope-sat-reset-2026-12-04.js - the work by type lists every control sequence that the cost lines price (2026-12-04).
// Cause it guards against: a line that holds devices AND a control sequence row (a supply fan speed command that comes with supply air temperature reset) put
// its devices in the scope but left its sequence out, so the program list said "7 air handlers in 3 libraries" while the cover and the prices counted 9 in 4.
// The scope reads the same rows as _a36CountRows (phase 2 rows with a sequence key). SYNTHETIC lines (the priced detail is stubbed). Run:
// CH_TMP_ROOT=<scratch> node tools/test-scope-sat-reset-2026-12-04.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('scope-sat-reset');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _rptA36TypeWorkModel === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const res = await page.evaluate(() => {
      const real = { sd: window._rptA36ProposalSummaryData, est: window._pricingGetEstimate, det: window._rptA36OppDetail, list: window._a36OpportunityList };
      try {
        window._rptA36ProposalSummaryData = () => ({ perTier: { recommended: [{}] }, opps: [] });
        window._pricingGetEstimate = () => null;
        const sat = (id, qty) => ({ id, phase: 2, seqKey: 'ahu_sat_reset', qty, ioOnly: false });
        const dev = (id, qty) => ({ id, phase: 1, qty, ioOnly: false });
        // one detail object for every option: the model joins the lines of the three options by the opportunity object (v472 reads the options lowest cost first, so a new object for each call split every line into rows of one option)
        const detail = {
          included: [],
          lines: [
            // Alpha: a sequence opportunity on two air handlers (the seq branch)
            { opp: { n: 1, lib: 'Alpha Library', kind: 'seq', key: 'ahu_sat_reset', affected: ['AHU-1', 'AHU-2'], groupLabel: 'Single Zone Air Handling Unit', units: 2 }, rows: [sat('a1', 2)], devices: [], progQty: 2 },
            // Beta: a sensor/point opportunity on two air handlers: two fan drives AND the supply air temperature reset row that comes with them
            { opp: { n: 1, lib: 'Beta Library', kind: 'sensor', key: 'sfSpeedCmd', affected: ['Main East', 'Main West'], groupLabel: 'Single Zone Air Handling Unit', units: 2 }, rows: [dev('b1', 2), sat('b2', 2)], devices: [{ label: 'Supply Fan Variable Speed Drives', qty: 2 }], progQty: 2 },
          ],
        };
        window._rptA36OppDetail = () => detail;
        window._a36OpportunityList = () => [
          { n: 1, lib: 'Alpha Library', key: 'ahu_sat_reset', kind: 'seq', affected: ['AHU-1', 'AHU-2'], groupLabel: 'Single Zone Air Handling Unit', units: 2, issueShort: 'Supply Air Temperature Reset', effect: 'Control sequence' },
          { n: 1, lib: 'Beta Library', key: 'sfSpeedCmd', kind: 'sensor', affected: ['Main East', 'Main West'], groupLabel: 'Single Zone Air Handling Unit', units: 2, issueShort: 'Supply Air Temperature Reset', effect: 'Control sequence' },
        ];
        const d = { project: { id: 900209 }, portfolio: {}, buildings: [] };
        const model = _rptA36TypeWorkModel(d);
        const type = model.types[0];
        const recRows = [].concat.apply([], model.types.map((t) => t.rows.filter((r) => r.lines.recommended).map((r) => r.lines.recommended.rows)));
        const betaRow = type.rows.filter((r) => r.lib === 'Beta Library')[0];
        return { betaSequences: _a36CountRows(betaRow.lines.recommended.rows).sequences, nLibs: new Set(type.rows.map((r) => r.lib)).size, counted: _a36CountRows([].concat.apply([], recRows)).sequences };
      } finally {
        window._rptA36ProposalSummaryData = real.sd;
        window._pricingGetEstimate = real.est;
        window._rptA36OppDetail = real.det;
        window._a36OpportunityList = real.list;
      }
    });
    ok(res.counted === 4, 'the cover rule (_a36CountRows) counts 4 control sequences in the two lines: ' + res.counted);
    ok(res.nLibs === 2 && res.betaSequences === 2, 'the device line (Beta) holds its sequence rows as well as the sequence line (Alpha): ' + res.betaSequences + ' sequences in ' + res.nLibs + ' libraries (the Work by Library table counts them with _a36CountRows)');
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
