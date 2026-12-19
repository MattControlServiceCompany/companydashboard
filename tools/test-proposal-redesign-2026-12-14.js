// tools/test-proposal-redesign-2026-12-14.js - the Service Proposal as tables (Matt 2026-12-14, backlog 58472441). SYNTHETIC values only, no client names.
// Rules checked (headless bundled Chromium, a project with 12 libraries and the savings box on):
//   1. 10 pages at most.
//   2. Every money value starts with "$" (or "-$"); a cell under a money header ("($)", "($/yr)") is money or a dash.
//   3. No table cell holds more than 6 words.
//   4. No calculation steps, assumptions, terms, worked example, method or month-split section; no text under a heading except the Executive Summary and the Long-Term Vision.
//   5. Savings box off: no savings, payback or "$/yr" text.
//   6. The monthly tables tie out: the 12 months add up to the Year row (kWh, therms, cost, HVAC, savings), and the Year savings equals the Cost Summary savings of the option.
//   7. svMonthlyHvacLoad lays the yearly HVAC load over the months: the 12 months add up to the yearly load (kWh and therms).
//   8. The Cost Estimate tab prints the same optional room CO2 saving as the proposal (the estimate of _pricingComputeSummaryData, after the overlap).
// Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-redesign-2026-12-14.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('proposal-redesign');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _rptA36TypeWorkModel === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const out = await page.evaluate(async () => {
      const PID = 900981;
      projects.push({ id: PID, name: 'Synthetic Library Group', client: 'Synthetic Library Group', type: 'K-12', start: '2025-01-01' });
      const names = [];
      for (let i = 1; i <= 12; i++) names.push('Library ' + String.fromCharCode(64 + i));
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      const rows = names.map((b, i) => mk('a' + i, b, 'ahu', 'AHU-' + i, { 'Supply Air Temp': '55.2 F' }));
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: names });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      const tot = (g, p1, p2) => ({ grand: g, phase1: p1, phase2: p2, method: 'rows' });
      const hours = (v) => Array.from({ length: 12 }, (x, m) => v + m * 10);
      const hvacOf = (list) => {
        const o = {};
        list.forEach((n, i) => { o[n] = { cool: 1000 + i, heatEl: 500, heatGas: 300 + i, fan: 200, heatHours: hours(100 + i), coolHours: hours(50) }; });
        return o;
      };
      const arr = (f) => Array.from({ length: 12 }, (x, m) => f(m));
      const tableOf = (list, scale) => {
        const buildings = list.map((n, i) => ({
          building: n,
          useKwh12: arr((m) => 30000 + i * 100 + m * 50),
          useTherms12: arr((m) => 1000 + i * 10 + m),
          cost12: arr((m) => 3000 + i * 10 + m),
          kwh12: arr((m) => (400 + i + m) * scale),
          therms12: arr((m) => (50 + i + m) * scale),
          usd12: arr((m) => (100.4 + i + m) * scale),
          thermsFrom: null,
        }));
        buildings.forEach((b) => { b.total = b.usd12.reduce((a, v) => a + v, 0); });
        const sum12 = (pick) => arr((m) => buildings.reduce((a, b) => a + pick(b)[m], 0));
        const total = sum12((b) => b.usd12);
        const cost = sum12((b) => b.cost12);
        const annualTotal = total.reduce((a, v) => a + v, 0);
        const annualCost = cost.reduce((a, v) => a + v, 0);
        return {
          buildings, measures: [{ label: 'Economizer', total: annualTotal + 100, usd12: total }], overlap: arr((m) => -100 / 12), total, cost, projected: cost,
          share: arr((m) => total[m] / cost[m]), annual: { total: annualTotal, estimate: annualTotal, cost: annualCost, share: annualTotal / annualCost }, year: 2025,
        };
      };
      const estOf = (list, scale) => {
        const T = tableOf(list, scale);
        return {
          est: {
            display: { likely: Math.round(T.annual.total / 100) * 100, low: 1, high: 2, years: 5 }, year: 2025, weatherCity: 'Sample City', items: [], buildings: [],
            total: { price: 50000, usd: { likely: T.annual.total }, kwh: { likely: 1 }, therms: { likely: 1 }, years: { likely: 5.43 } },
          },
          T,
        };
      };
      // The ONE baseline: every library with utility data (the 12 libraries of Full Scope and a 13th that is in no option), the same in both options.
      const allNames = names.concat(['Library M']);
      const baseline = {
        libraries: allNames.map((n, i) => ({
          building: n, label: '2025', kwh: arr((m) => 30000 + i * 100 + m * 50), therms: arr((m) => 1000 + i * 10 + m), cost: arr((m) => 3000 + i * 10 + m), hvac: hvacOf(allNames)[n],
        })),
      };
      const rec = estOf(names.slice(0, 9), 1);
      const full = estOf(names, 1.5);
      const sd = {
        buildings: [], optional: {}, perTier: { recommended: [], compliance: [], 'full-scope': [] }, roomCo2: null, opps: [], notNow: [], recommendedNone: false,
        tierTotals: { recommended: tot(89755, 46555, 43200), compliance: tot(78000, 78000, 0), 'full-scope': tot(353257, 288960, 64297) },
        baseline,
        option: { recommended: rec.est, compliance: { display: { likely: 0, years: 0 } }, 'full-scope': full.est },
        optionalCo2: { recommended: { qty: 5, seqQty: 5, price: 6789, libs: [{ name: 'Library A', sensors: 5, seqs: 5, rooms: ['Room'] }], otherQty: 0, estimate: { display: { likely: 1500, years: 4 }, total: { usd: { likely: 1500 }, years: { likely: 4.6 } } } } },
      };
      const real = { mon: window.svMonthlyEstimatedSavings };
      window.svMonthlyEstimatedSavings = (pid, est) => (est === rec.est ? rec.T : est === full.est ? full.T : null);
      const mkD = () => {
        const d = collectASHRAE36Data(PID, '2026-12-14', null);
        d._a36ProposalSummary = JSON.parse(JSON.stringify(sd));
        d._a36ProposalSummary.baseline = baseline;
        d._a36ProposalSummary.option.recommended = rec.est;
        d._a36ProposalSummary.option['full-scope'] = full.est;
        delete d._a36TierCostCache;
        delete d._a36Scope;
        return d;
      };
      const sections = (on) => {
        const s = {};
        (ASHRAE36_SECTIONS.proposal || []).forEach((x) => (s[x.key] = x.defaultOn !== false));
        s.costEstimate = true;
        s.costEstimateSavings = on;
        s.costEstimateMonthlySavings = true;
        return s;
      };
      const parse = (html) => {
        const host = document.createElement('div');
        host.innerHTML = html;
        const tables = [...host.querySelectorAll('table')].map((t) => {
          // the heading without its outline label ("3. Work by Library", "Appendix A. Savings by Measure": backlog 70ecb5c4)
          const head = (t.closest('div') && t.previousElementSibling ? t.previousElementSibling.textContent : '').trim().replace(/^(?:Appendix [A-Z]+\.|\d+\.\d+|\d+\.)\s+/, '');
          // a grouped header has two rows: the cells that span both rows (rowspan) come first, then the cells of the last row
          const headRows = [...t.querySelectorAll('thead tr')];
          const stand = headRows.length > 1 ? [...headRows[0].querySelectorAll('th[rowspan]')].map((c) => c.textContent.trim()) : [];
          const heads = stand.concat([...headRows[headRows.length - 1].querySelectorAll('th')].map((c) => c.textContent.trim()));
          const body = [...t.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim()));
          const pg = t.closest('.rpt-page');
          return { head, heads, body, page: pg ? [...host.querySelectorAll('.rpt-page')].indexOf(pg) : -1 };
        });
        // the contents page (page 2 of a report over 5 pages) is not counted in the 5 to 10 pages (Manager 2026-12-18, D1)
        return { pages: [...host.querySelectorAll('.rpt-page')].filter((p) => p.getAttribute('data-section') !== 'toc').length, tables, text: host.textContent.replace(/\s+/g, ' ') };
      };
      const on = parse(generateASHRAE36ProposalHTML(mkD(), sections(true)));
      const off = parse(generateASHRAE36ProposalHTML(mkD(), sections(false)));
      // At 10 pt each option has two Monthly Savings tables (January to June, then July to December with the Year); the checks below read one 14-column table of each option made from the two halves.
      const monthlyHalves = on.tables.filter((t) => /^Monthly Savings: /.test(t.head));
      const monthly = [];
      for (let k = 0; k + 1 < monthlyHalves.length; k += 2) {
        const a = monthlyHalves[k];
        const b = monthlyHalves[k + 1];
        monthly.push({ head: a.head.replace(/, January to June$/, ''), heads: a.heads.concat(b.heads.slice(1)), body: a.body.map((r, i) => r.concat(b.body[i].slice(1))), halves: [a.head, b.head] });
      }
      // 7. svMonthlyHvacLoad
      const hvacMap = hvacOf(allNames);
      const h = svMonthlyHvacLoad(hvacMap, allNames);
      const list = allNames;
      const wantKwh = list.reduce((a, n) => a + hvacMap[n].cool + hvacMap[n].heatEl + hvacMap[n].fan, 0);
      const wantTherms = list.reduce((a, n) => a + hvacMap[n].heatGas, 0);
      const hvacOut = { kwh: h.kwh12.reduce((a, v) => a + v, 0), therms: h.therms12.reduce((a, v) => a + v, 0), wantKwh, wantTherms, noWeather: svMonthlyHvacLoad({ 'Library A': { cool: 5, heatEl: 0, heatGas: 0, fan: 0, heatHours: null, coolHours: null } }, ['Library A']) };
      // 8. the Cost Estimate tab
      const realSummary = window._pricingComputeSummaryData;
      const realOwn = window._pricingZoneCo2SavingsEstimate;
      window._pricingComputeSummaryData = () => ({ optional: { recommended: { estimate: { display: { likely: 7700, years: 5 }, year: 2025, weatherCity: 'Sample City', yearlyBills: null } } } });
      window._pricingZoneCo2SavingsEstimate = () => ({ display: { likely: 1100, years: 9 }, year: 2025, weatherCity: 'Sample City', yearlyBills: null });
      let tab = '';
      try {
        const raw = [
          { id: 'o1', building: 'Library A', item: 'CO2 sensor', equipment: 'Room 1', phase: 1, qty: 2, lineTotal: 100, hasPrice: true },
          { id: 'o2', building: 'Library A', item: 'Occupancy ventilation', equipment: 'Room 1', phase: 2, qty: 2, lineTotal: 50, hasPrice: true },
        ];
        tab = _pricingOptionalZoneCo2HTML(PID, raw, [], 'recommended').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      } finally {
        window._pricingComputeSummaryData = realSummary;
        window._pricingZoneCo2SavingsEstimate = realOwn;
        window.svMonthlyEstimatedSavings = real.mon;
      }
      return { on, off, monthly, hvacOut, tab };
    });

    ok(out.on.pages >= 1 && out.on.pages <= 10, '1. the proposal with savings has ' + out.on.pages + ' pages (10 at most)');
    const cells = [];
    out.on.tables.forEach((t) => {
      t.body.forEach((r) => r.forEach((c, i) => cells.push({ c, head: i === 0 ? '' : t.heads[i] || '', table: t.head }))); // column 0 holds the row names
    });
    const moneyHead = (h) => /\(\$\)|\(\$\/yr\)/.test(h);
    const badMoney = cells.filter((x) => (/\$/.test(x.c) && !/^-?\$[\d,]+$/.test(x.c) && !/ \(\$\)$/.test(x.c)) || (moneyHead(x.head) && !/^(-?\$[\d,]+|—|Devices only)$/.test(x.c))); // a row name of the monthly table ends with ($); Compliance says Devices only (Manager 2026-12-14)
    ok(cells.length > 50 && badMoney.length === 0, '2. every money cell starts with "$" or "-$" (' + cells.length + ' cells): ' + JSON.stringify(badMoney.slice(0, 4)));
    const longCells = cells.filter((x) => x.c.split(/\s+/).filter(Boolean).length > 6);
    ok(longCells.length === 0, '3. no cell holds more than 6 words: ' + JSON.stringify(longCells.slice(0, 3)));
    const banned = /Method|Assumption|Terms|Worked example|Step \d: |How the Savings|Month split|Appendix(?! [A-Z]\.)|overlap rule|weather model/i;
    const heads = out.on.tables.map((t) => t.head).join(' | ');
    ok(!banned.test(heads) && !banned.test(out.on.text.replace(/Step \d/g, '')), '4. no steps, assumptions, terms, worked example or month-split section: ' + heads);
    ok(out.on.tables.every((t) => !/^Cost Estimate/.test(t.head)), '4b. no Cost Estimate page or table (Matt 2026-12-14)');
    ok(out.monthly.length === 2 && out.monthly.every((t) => !/\(\d+ of \d+\)/.test(t.head)), '4c. each Monthly Savings table is whole (never split over two pages); the two share a page when both fit (checked on the real render)');
    const libTotal = out.on.tables.filter((t) => /^Work by Library/.test(t.head)).pop();
    ok(libTotal && libTotal.body[libTotal.body.length - 1].slice(1).every((c) => c === '\u2014'), '4d. a Total cell with nothing counted prints a dash, never 0: ' + (libTotal && libTotal.body[libTotal.body.length - 1].join('|')));
    ok(out.on.tables.some((t) => t.head === 'Savings by Measure') && !out.on.tables.some((t) => /each alone/.test(t.head)), '4e. the measure table is titled "Savings by Measure" (Matt 2026-12-14 review 5)');
    const measTab = out.on.tables.filter((t) => t.head === 'Savings by Measure')[0];
    const mcol = (name) => (measTab ? measTab.heads.findIndex((h) => new RegExp(name, 'i').test(h)) : -1);
    const moneyOf = (c) => (/^-?\$[\d,]+$/.test(c) ? Number(c.replace(/[$,]/g, '')) : null);
    const measPairs = measTab ? measTab.body.map((r) => [moneyOf(r[mcol('Recommended')] || ''), moneyOf(r[mcol('Full Scope')] || '')]).filter((x) => x[0] !== null && x[1] !== null) : [];
    ok(measPairs.length > 0 && measPairs.every((x) => x[1] >= x[0]), '4f. in Savings by Measure no measure shows less in Full Scope than in Recommended (Manager 2026-12-14): ' + JSON.stringify(measPairs) + ' ' + (measTab ? measTab.heads.join('|') : 'no table'));
    // 4g. a measure whose Full Scope value alone is below its overlapped Recommended share: with a plain share of each total it would drop; it must not (synthetic measures).
    const shareRows = await page.evaluate(() => {
      const T = (measures, total) => ({ measures: measures.map((m) => ({ label: m[0], total: m[1] })), annual: { total } });
      const token = _rptSavMeasureToken([
        { key: 'recommended', name: 'Recommended', T: T([['Economizer', 1000], ['Zone setpoints', 100]], 1000) },
        { key: 'full-scope', name: 'Full Scope', T: T([['Economizer', 1200], ['Zone setpoints', 900]], 1500) },
      ]);
      const host = document.createElement('div');
      host.innerHTML = _rptA36WorkPartHTML(token, token.rowsHtml, '', true);
      return [...host.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim()));
    });
    const sMoney = (c) => Number(String(c).replace(/[$,]/g, ''));
    const sMeasures = shareRows.filter((r) => r[0] !== 'Total');
    const sTotal = shareRows.filter((r) => r[0] === 'Total')[0];
    ok(sMeasures.length === 2 && sMeasures.every((r) => sMoney(r[2]) >= sMoney(r[1])), '4g. no measure is below its Recommended value in Full Scope, even when its Full Scope value alone gets a smaller share of the larger total: ' + JSON.stringify(shareRows));
    ok(sTotal && sMeasures.reduce((a, r) => a + sMoney(r[1]), 0) === sMoney(sTotal[1]) && sMeasures.reduce((a, r) => a + sMoney(r[2]), 0) === sMoney(sTotal[2]), '4g. the measure rows still add up to the Total of each column: ' + JSON.stringify(sTotal));
    ok(!/\$\/yr|Payback|Savings/i.test(out.off.text), '5. savings box off: no savings, payback or "$/yr" text');
    const num = (s) => Number(String(s).replace(/[$,]/g, '')) || 0;
    ok(out.monthly.length === 2, '6. one monthly table for each option with savings: ' + out.monthly.length);
    // The monthly tables are transposed (Manager 2026-12-14): columns Month label, Jan..Dec, Year; rows = 3 block rows and the values:
    // 0 Baseline, 1 kWh, 2 Therms, 3 Cost ($), 4 HVAC estimate, 5 kWh, 6 Therms, 7 Saving, 8 kWh saved, 9 Therms saved, 10 Savings ($), 11 Savings (%)
    out.monthly.forEach((t) => {
      const yearCol = 13;
      const sumOk = [1, 2, 3, 5, 6, 8, 9, 10].every((r) => {
        const row = t.body[r];
        let s = 0;
        for (let m = 1; m <= 12; m++) s += num(row[m]);
        return Math.abs(s - num(row[yearCol])) < 0.5;
      });
      ok(t.body.length === 12 && t.heads[yearCol] === 'Year' && t.heads[1] === 'Jan' && t.heads[12] === 'Dec' && sumOk, '6. ' + t.head + ': the 12 months add up to the Year column in every row: ' + t.body[10].join(' | '));
    });
    const summary = out.on.tables.filter((t) => t.head === 'Cost Summary')[0];
    const recRow = summary && summary.body.filter((r) => r[0] === 'Recommended')[0];
    ok(recRow && recRow[3] === out.monthly[0].body[10][13], '6. the Year savings of the monthly table is the savings of the Cost Summary: ' + (recRow && recRow[3]) + ' / ' + out.monthly[0].body[10][13]);
    ok(Math.abs(out.hvacOut.kwh - out.hvacOut.wantKwh) < 1e-6 && Math.abs(out.hvacOut.therms - out.hvacOut.wantTherms) < 1e-6 && out.hvacOut.noWeather === null, '7. svMonthlyHvacLoad: the 12 months add up to the yearly load (' + out.hvacOut.kwh + ' kWh, ' + out.hvacOut.therms + ' therms); null without hours');
    const baseCols = (t) => t.body.slice(0, 7).map((r) => r.join('|'));
    ok(out.monthly.length === 2 && JSON.stringify(baseCols(out.monthly[0])) === JSON.stringify(baseCols(out.monthly[1])), '9. the baseline columns (kWh, therms, cost, HVAC kWh, HVAC therms) are the same in both monthly tables (ONE baseline of all libraries)');
    const libTable = out.on.tables.filter((t) => t.head === 'Savings by Library')[0];
    const libRows = libTable ? libTable.body.slice(0, -1) : [];
    ok(libRows.length === 13 && libRows.every((r) => /^\$[\d,]+$/.test(r[1])), '10. Savings by Library has a row and a utility cost for every library with utility data (13): ' + libRows.length);
    ok(libTable && libTable.body[libTable.body.length - 1][1] === out.monthly[0].body[3][13] && libTable.body[libTable.body.length - 1][1] === out.monthly[1].body[3][13], '11. the library utility cost total is the Year baseline cost of both monthly tables: ' + (libTable && libTable.body[libTable.body.length - 1][1]) + ' / ' + out.monthly[0].body[3][13]);
    ok(libRows.some((r) => r[0] === 'Library M' && r[2] === '\u2014' && r[4] === '\u2014'), '12. a library in no option shows its utility cost and a dash for savings');
    ok(out.on.tables.every((t) => t.head !== 'Estimated Savings'), '13. no Estimated Savings table (the Cost Summary has the price, savings and payback)');
    ok(/\$7,700/.test(out.tab) && !/\$1,100/.test(out.tab), '8. the Cost Estimate tab prints the estimate of the summary data (after the overlap), not its own: ' + out.tab.slice(out.tab.indexOf('estimated'), out.tab.indexOf('estimated') + 80));
    ok(errs.length === 0, 'no page errors ' + errs.join('|'));
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
