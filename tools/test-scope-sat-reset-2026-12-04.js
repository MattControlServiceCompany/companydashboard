// tools/test-scope-sat-reset-2026-12-04.js - the Recommended scope lists every control sequence that the cost lines price (2026-12-04).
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
    await page.waitForFunction(() => typeof _rptA36RecommendedScope === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const res = await page.evaluate(() => {
      const real = { sd: window._rptA36ProposalSummaryData, est: window._pricingGetEstimate, det: window._rptA36OppDetail };
      try {
        window._rptA36ProposalSummaryData = () => ({ perTier: { recommended: [{}] }, opps: [] });
        window._pricingGetEstimate = () => null;
        const sat = (id, qty) => ({ id, phase: 2, seqKey: 'ahu_sat_reset', qty, ioOnly: false });
        const dev = (id, qty) => ({ id, phase: 1, qty, ioOnly: false });
        window._rptA36OppDetail = () => ({
          included: [],
          lines: [
            // Alpha: a sequence opportunity on two air handlers (the seq branch)
            { opp: { lib: 'Alpha Library', kind: 'seq', key: 'ahu_sat_reset', affected: ['AHU-1', 'AHU-2'], groupLabel: 'Single Zone Air Handling Unit', units: 2 }, rows: [sat('a1', 2)], devices: [], progQty: 2 },
            // Beta: a sensor/point opportunity on two air handlers: two fan drives AND the supply air temperature reset row that comes with them
            { opp: { lib: 'Beta Library', kind: 'sensor', key: 'sfSpeedCmd', affected: ['Main East', 'Main West'], groupLabel: 'Single Zone Air Handling Unit', units: 2 }, rows: [dev('b1', 2), sat('b2', 2)], devices: [{ label: 'Supply Fan Variable Speed Drives', qty: 2 }], progQty: 2 },
          ],
        });
        const d = { project: { id: 900209 }, portfolio: {}, buildings: [] };
        const scope = _rptA36RecommendedScope(d);
        const beta = scope.libs.filter((l) => l.name === 'Beta Library')[0];
        const prog = scope.programs.filter((p) => p.key === 'ahu_sat_reset')[0];
        const rows = [].concat.apply([], [[{ phase: 2, seqKey: 'ahu_sat_reset', qty: 2 }], [{ phase: 1, qty: 2 }, { phase: 2, seqKey: 'ahu_sat_reset', qty: 2 }]]);
        return { betaText: beta.lines.map((l) => l.text).join(' | '), progText: prog && prog.text, progQty: prog && prog.qty, progLibs: prog && prog.libs, counted: _a36CountRows(rows).sequences };
      } finally {
        window._rptA36ProposalSummaryData = real.sd;
        window._pricingGetEstimate = real.est;
        window._rptA36OppDetail = real.det;
      }
    });
    ok(res.counted === 4, 'the cover rule (_a36CountRows) counts 4 control sequences in the two lines: ' + res.counted);
    ok(res.progQty === 4 && res.progLibs === 2, 'the program list counts the same 4 air handlers in 2 libraries: ' + res.progText);
    ok(/Main East and Main West[^|]*Install: 2 supply fan variable speed drives\. Program: supply air temperature reset\./.test(res.betaText), 'the library line of the device line lists the sequence: ' + res.betaText);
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
