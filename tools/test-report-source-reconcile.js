// tools/test-report-source-reconcile.js - the source-to-report guard of the Audit Report and the Service Proposal (backlog 3c32fa0a, Matt 2026-12-15).
// SYNTHETIC data only (two fake libraries, fake units), headless bundled Chromium, no network, no client name.
// It runs the checks of tools/lib/report-reconcile.js on a project built through the REAL pipeline (Equipment Matrix rows -> collectASHRAE36Data ->
// findings model -> buildCatalogRows -> price data -> Itemized List). Only the estimated savings are injected (there are no bills in a synthetic project):
// the hook builds one estimate for each option from the REAL priced rows, with two measures in two libraries and unequal overlap, so Savings by Measure
// and Savings by Library cannot both be met by a split of one side only.
// The test pins no dollar value and no count. It asserts the invariants:
//   A1 A2 A3 A5 A7  every Matrix gap is a finding or a review flag; every finding traces to a gap; the counts add up; no unproven gap printed as missing
//   P1 P2 P3 P4 P5 P8  every priced row is itemized; items add up to the library, option and Cost Summary totals; library and measure savings tie; one price per row; no silent fit fallback
//   X1 X2 X3        the Proposal restates the Audit (types, units per type, counts per library, readiness score)
//   F1              no "No charge"; every money cell has a "$"
// The ratchet and the mutations: tools/gate-no-silent-skip.js; the mutation table is in the report of backlog 3c32fa0a.
// Run: CH_TMP_ROOT=<scratch> node tools/test-report-source-reconcile.js   (exit 0 = all pass; APP_ROOT=<copy of the repo> grades that copy)
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(__dirname, 'launch-browser.js'));
const { reconcileInPage, formatResult } = require(path.join(__dirname, 'lib', 'report-reconcile.js'));
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};

(async () => {
  const ctx = await launchBrowser('report-source-reconcile');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof generateASHRAE36AuditHTML === 'function' && typeof _rptA36AppendixRows === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const PID = await page.evaluate(async () => {
      const PID = 900600;
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      const fans = { 'Supply Fan Status': 'On', 'Supply Fan Command': 'On' };
      const full = Object.assign({}, fans, { 'Supply Air Temp': '55.2 F', 'Return Air Temp': '72.1 F', 'Duct Static Pressure': '1.1 in H2O', 'Outside Air Temp': '61 F' });
      const zone = { 'Zone Temp': '72.4 F', 'Zone Cooling Setpoint': '74', 'Zone Heating Setpoint': '70' };
      const A = 'Alpha Library';
      const B = 'Beta Library';
      const rows = [
        mk('a1', A, 'ahu', 'AHU-1', full),
        mk('a2', A, 'ahu', 'AHU-2', { 'Supply Air Temp': '56 F' }),
        mk('a3', A, 'vav', 'VAV-101', zone),
        mk('a4', A, 'vav', 'VAV-102', zone),
        mk('a5', A, 'ef', 'EF-1', { 'Fan Status': 'On' }),
        mk('b1', B, 'ahu', 'AHU-3', full),
        mk('b2', B, 'vav', 'VAV-201', zone),
        mk('b3', B, 'ef', 'EF-2', { 'Fan Status': 'On' }),
        mk('b4', B, 'fpb', 'FPB-1', Object.assign({}, zone, { Fan: 'On' })),
      ];
      await sset('en_eqmatrix_' + PID, { rows, importedAt: null, buildings: [A, B] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      // The estimated savings of each option, built from the REAL priced rows. Two measures; library A holds most of measure one, library B most of measure two;
      // the library totals are skewed on purpose, so the split of the lines must meet both totals. Item weights are the savings of each item alone.
      window.__reconcileDataHook = function (d) {
        const sd = d._a36ProposalSummary;
        if (!sd || !sd.perTier) return;
        const libs = [A, B];
        const spread = (v) => new Array(12).fill(v / 12);
        sd.baseline = { libraries: libs.map((b) => ({ building: b, label: '2025', kwh: spread(120000), therms: spread(6000), cost: spread(30000) })) };
        sd.option = {};
        const options = [];
        ['compliance', 'recommended', 'full-scope'].forEach((key) => {
          const det = _rptA36OppDetail(sd, null, key, sd.tierTotals);
          const measureNames = ['Economizer', 'Demand control ventilation'];
          const weightOf = { Economizer: {}, 'Demand control ventilation': {} };
          const items = [];
          det.lines.forEach((ln, i) => {
            const row = ln.rows[0];
            if (!row) return;
            const name = measureNames[i % 2];
            const weight = row.building === A ? (i % 2 ? 100 : 300) : i % 2 ? 300 : 100;
            weightOf[name][row.building] = (weightOf[name][row.building] || 0) + weight;
            items.push({ rowIds: [row.id], building: row.building, label: name, key: name, price: 100, claimed: true, exempt: false, hasData: true, usd: { likely: weight } });
          });
          if (!items.length) return;
          const alone = items.reduce((s, it) => s + it.usd.likely, 0);
          const total = Math.round(alone * 0.8);
          const byLibrary = libs.map((b, j) => ({ building: b, total: Math.round(total * (j === 0 ? 0.7 : 0.3)) }));
          byLibrary[1].total = total - byLibrary[0].total;
          byLibrary.forEach((b) => { b.kwh12 = spread(b.total * 5); b.therms12 = spread(b.total / 4); b.usd12 = spread(b.total); });
          const est = { display: { likely: total, years: 5 }, total: { usd: { likely: total }, years: { likely: 5 } }, items, co2: [] };
          const T = {
            annual: { total },
            total: spread(total),
            overlap: spread(0),
            buildings: byLibrary,
            measures: measureNames.map((m) => {
              const alone2 = Object.keys(weightOf[m]).reduce((s, b) => s + weightOf[m][b], 0);
              return { label: m, total: alone2, usd12: spread(alone2) };
            }),
          };
          sd.option[key] = est;
          options.push({ key, name: key, est, T });
        });
        d._a36SavOptions = options;
      };
      return PID;
    });

    const result = await page.evaluate(reconcileInPage, { projId: PID, render: true });
    console.log(formatResult(result));
    result.checks.forEach((c) => ok(c.pass, c.id + ' ' + c.title));
    ok(result.notEvaluated.length === 0, 'every check was evaluated (not evaluated: ' + result.notEvaluated.map((n) => n.id + ' ' + n.reason).join('; ') + ')');
    // the fixture must hold something to check: a test that compares nothing proves nothing
    const stats = result.stats;
    ok(stats.units >= 8 && stats.missingPoints > 0 && stats.findings > 0, 'the fixture holds units, Matrix gaps and findings (units ' + stats.units + ', missing points ' + stats.missingPoints + ', findings ' + stats.findings + ')');
    ok(stats.reviewPoints > 0, 'the fixture holds a review point (a gap the raw names do not prove): ' + stats.reviewPoints);
    ok((stats.options || []).length === 3, 'the fixture prices all three options (' + (stats.options || []).join(',') + ')');
    ok(stats.moneyCellsChecked > 0, 'money cells were checked in the Proposal tables (' + stats.moneyCellsChecked + ')');
    // The unproven gaps (Matt 2026-12-15): the honest fixture holds supply fan status gaps of the zone units that the raw points do not prove. They are on the internal list and
    // count as accounted for (A1 passes). The mutation drops them from that list: A1 must then fail, so a gap that is neither a finding nor listed is still caught.
    ok(stats.unprovenListed > 0, 'the fixture holds gaps on the internal unproven list (' + stats.unprovenListed + ')');
    await page.evaluate(() => {
      window.__realUnprovenGaps = window._a36DetUnprovenGaps;
      window._a36DetUnprovenGaps = function (d) { return window.__realUnprovenGaps(d).filter((g) => g.key !== 'fanStatus'); };
    });
    let mutated;
    try {
      mutated = await page.evaluate(reconcileInPage, { projId: PID, render: false });
    } finally {
      await page.evaluate(() => { window._a36DetUnprovenGaps = window.__realUnprovenGaps; });
    }
    const a1 = mutated.checks.filter((c) => c.id === 'A1')[0];
    ok(a1 && !a1.pass && a1.violations.some((v) => v.key === 'fanStatus'), 'mutation: a gap dropped from the unproven list and not a finding fails A1 (' + (a1 ? a1.violations.length : 'no A1') + ' violations)');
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
