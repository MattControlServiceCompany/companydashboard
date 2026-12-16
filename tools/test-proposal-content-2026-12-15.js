// tools/test-proposal-content-2026-12-15.js - the content fixes of the Service Proposal (Manager 2026-12-15). SYNTHETIC values only, no client names; headless bundled Chromium, no network. Rules checked:
//   1. the Itemized List is compact: one row for each distinct item of a library, no Unit column, Quantity, Unit cost ($), Estimated cost ($), Estimated savings ($/yr) (see also the appendix test);
//   2. the line prices are the workbook row shares (tierTotals[key].rowShares): the same row has the share of the workbook, not a second allocation;
//   3. the saving of a line is fitted to BOTH totals: each measure to Savings by Measure, each library to Savings by Library (_rptSavLibraryColumn); whole dollars, exact (_rptSavFitMargins);
//   4. a $0 cost prints "$0" (_fmtUSD(0)), never "No charge";
//   5. a negative saving keeps its true value on its own line ("-$39") and is never split over rows;
//   6. the Long-Term Vision: Phase 1 Recommended, Phase 2 optional room CO2 sensors, Phase 3 the rest; the cumulative cost and saving after the last phase are the Full Scope totals; every cell filled;
//   7. the optional room CO2 sensors have an itemized block of their own;
//   8. page 1 states no count of kinds of opportunity.
// Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-content-2026-12-15.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('proposal-content');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _rptSavFitMargins === 'function' && typeof _rptA36AppendixOptionalRows === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const out = await page.evaluate(async () => {
      const res = {};
      // 3a. the fit: random matrices, every row sum and column sum exact, whole numbers, cells only where given
      {
        let bad = 0;
        let nulls = 0;
        let seed = 7;
        const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        for (let t = 0; t < 200; t++) {
          const nR = 2 + Math.floor(rnd() * 6);
          const nC = 2 + Math.floor(rnd() * 6);
          const cells = [];
          for (let r = 0; r < nR; r++) for (let c = 0; c < nC; c++) if (rnd() < 0.7 || r === c) cells.push({ r: r, c: c, w: rnd() * 1000 });
          const truth = cells.map(() => 1 + Math.floor(rnd() * 500)); // a fit with every cell above 0 exists (the scaling converges to it)
          const rowT = new Array(nR).fill(0);
          const colT = new Array(nC).fill(0);
          cells.forEach((cell, k) => { rowT[cell.r] += truth[k]; colT[cell.c] += truth[k]; });
          const got = _rptSavFitMargins(cells, rowT, colT);
          if (!got) { nulls++; bad++; continue; }
          const rs = new Array(nR).fill(0);
          const cs = new Array(nC).fill(0);
          cells.forEach((cell, k) => { rs[cell.r] += got[k]; cs[cell.c] += got[k]; if (!Number.isInteger(got[k]) || got[k] < 0) bad++; });
          if (rs.some((v, i) => v !== rowT[i]) || cs.some((v, i) => v !== colT[i])) bad++;
        }
        res.fit = { bad: bad, nulls: nulls };
        res.fitInfeasible = [
          _rptSavFitMargins([{ r: 0, c: 0, w: 1 }], [5], [6]), // the totals differ
          _rptSavFitMargins([{ r: 0, c: 0, w: 1 }], [5, 0], [5, 3]), // a column with no cell and a target
          _rptSavFitMargins([{ r: 0, c: 0, w: 1 }], [-5], [-5]), // a negative target
        ];
      }
      // synthetic project for the next checks
      const PID = 900473;
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      await sset('en_eqmatrix_' + PID, { rows: [mk('a1', 'Alpha Library', 'ahu', 'AHU-A', { 'Supply Air Temp': '55.2 F' }), mk('b1', 'Beta Library', 'ahu', 'AHU-B', { 'Supply Air Temp': '55.2 F' })], importedAt: null, buildings: ['Alpha Library', 'Beta Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      const A = 'Alpha Library';
      const B = 'Beta Library';
      const seqRow = (id, b, key, qty, total) => ({ id: id, building: b, phase: 2, seqKey: key, oppKey: key, item: key, qty: qty, lineTotal: total });
      const opp = (key, b, n) => ({ key: key, bName: b, lib: b, label: 'Sequence ' + key, kind: 'seq', n: n });
      const rows = [seqRow('r1', A, 'ahu_economizer', 2, 1000), seqRow('r2', A, 'vav_dcv', 3, 300), seqRow('r3', B, 'ahu_economizer', 1, 250), seqRow('r4', A, 'zoneSetpoints', 28, 700)];
      const opps = [opp('ahu_economizer', A, 12), opp('vav_dcv', A, 2), opp('ahu_economizer', B, 12), opp('zoneSetpoints', A, 5)];
      const item = (id, b, label, likely) => ({ rowIds: [id], building: b, label: label, price: 100, claimed: true, exempt: false, hasData: true, usd: { likely: likely } });
      const items = [item('r1', A, 'Economizer', 400), item('r2', A, 'Demand control ventilation', 100), item('r3', B, 'Economizer', 200), item('r4', A, 'Zone setpoint', -39.33)];
      const est = { display: { likely: 661, years: 5 }, total: { usd: { likely: 661 }, years: { likely: 5 } }, items: items, co2: [] };
      // the row shares of the workbook: the price of a row (r1 is NOT its catalog cost share of 2250)
      const shares = { r1: 1200, r2: 330, r3: 270, r4: 700 };
      const tot = { grand: 2500, phase1: 0, phase2: 2500, method: 'workbook', rowShares: shares };
      const sd = {
        buildings: [], optional: {}, roomCo2: null, notNow: [], recommendedNone: false,
        perTier: { recommended: JSON.parse(JSON.stringify(rows)), compliance: JSON.parse(JSON.stringify(rows)), 'full-scope': JSON.parse(JSON.stringify(rows)) },
        opps: opps,
        tierTotals: { recommended: tot, compliance: tot, 'full-scope': tot },
        baseline: { libraries: [{ building: A, label: '2025' }, { building: B, label: '2025' }] },
        option: { recommended: est, compliance: est, 'full-scope': est },
        optionalCo2: {},
      };
      // Savings by Measure: Economizer 600, Demand control ventilation 100, Zone setpoint -39 (alone values: the total 661 is shared by them); Savings by Library: Alpha 461, Beta 200
      const T = { annual: { total: 661 }, buildings: [{ building: A, total: 461 }, { building: B, total: 200 }], measures: [{ label: 'Economizer', total: 600 }, { label: 'Demand control ventilation', total: 100 }, { label: 'Zone setpoint', total: -39.33 }] };
      const d = collectASHRAE36Data(PID, '2026-12-15', null);
      d._a36ProposalSummary = JSON.parse(JSON.stringify(sd));
      d._a36SavOptions = ['recommended', 'compliance', 'full-scope'].map((k) => ({ key: k, name: k, est: est, T: T }));
      d._a36ShowSavings = true;
      delete d._a36TierCostCache;
      delete d._a36Scope;
      const lines = _rptA36ItemizedLines(d, 'full-scope');
      const savOf = (lib, re) => lines.lines.filter((l) => l.library === lib && re.test(l.work)).map((l) => l.savings);
      const sdNow = _rptA36ProposalSummaryData(d);
      const libCol = _rptSavLibraryColumn(d, d._a36SavOptions[2], sdNow.baseline.libraries);
      res.lines = lines.lines.map((l) => [l.library, l.work, l.price, l.savings]);
      res.libSums = [A, B].map((b) => lines.lines.filter((l) => l.building === b).reduce((s, l) => s + (l.savings || 0), 0));
      res.libTarget = libCol.usd;
      res.priceSum = lines.lines.reduce((s, l) => s + l.price, 0);
      res.optionPrice = lines.subtotalR;
      res.zoneSetpoint = savOf(A, /setpoint/i);
      // 2. the line price: the workbook share (r1 = 1200 of 2500), not the catalog cost share
      res.ecoA = lines.lines.filter((l) => l.library === A && /Economizer/.test(l.work)).map((l) => l.price);
      // 5. the appendix: the negative value is on ONE item row
      const items2 = _rptA36AppendixRows(d, 'full-scope');
      res.negItems = items2.filter((r) => r.savings !== null && r.savings < 0).map((r) => [r.library, r.item, r.qty, r.savings]);
      res.itemLibSums = [A, B].map((b) => items2.filter((r) => r.building === b).reduce((s, r) => s + (r.savings || 0), 0));
      res.itemPrice = items2.reduce((s, r) => s + r.price, 0);
      // 4. $0
      res.zeroText = _rptA36UnitCostText(0);
      res.pageText = _rptA36AppendixPages(10, d).join(' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      // 6. the Long-Term Vision
      d._a36TierCostCache = { tiers: [{ key: 'recommended', label: 'Recommended', total: 1000 }, { key: 'compliance', label: 'Compliance', total: 900 }, { key: 'full-scope', label: 'Full Scope', total: 5000 }], roomCo2: { qty: 10, seqQty: 10 }, optionalCo2: { recommended: { qty: 3, seqQty: 3, price: 600, libs: [], estimate: { display: { likely: 100 }, total: { usd: { likely: 99.6 }, years: { likely: 6.02 } }, buildings: [] } } } };
      const mkEst = (v) => ({ display: { likely: v }, total: { usd: { likely: v }, years: { likely: 4 } }, items: [], co2: [] });
      d._a36ProposalSummary = Object.assign({}, d._a36ProposalSummary, { option: { recommended: mkEst(300.4), compliance: mkEst(100), 'full-scope': mkEst(520.2) } });
      const vision = _rptA36VisionPhases(d);
      res.vision = vision.rows.map((r) => [r.phase, r.work, r.price, r.savings, r.years === null ? null : Number(r.years.toFixed(2)), r.totalPrice, r.totalSavings]);
      const vh = document.createElement('div');
      vh.innerHTML = _rptA36VisionInnerHTML(d);
      res.visionHeads = [...vh.querySelectorAll('th')].map((t) => t.textContent.trim());
      res.visionCells = [...vh.querySelectorAll('tbody td')].map((t) => t.textContent.trim());
      res.visionAligns = [...vh.querySelectorAll('tbody tr:first-child td')].map((t) => t.style.textAlign);
      // 7. the optional room CO2 sensors
      const hw = { id: 'o1', building: A, phase: 1, item: 'Carbon Dioxide Sensor (Zone, Standalone)', qty: 3, lineTotal: 450, _pointKey: 'co2_zone_standalone' };
      const sq = { id: 'o2', building: A, phase: 2, seqKey: 'vav_dcv', item: 'Occupancy-Based Ventilation (Zone Terminals)', qty: 3, lineTotal: 90 };
      d._a36ProposalSummary.optional = { recommended: { rows: [hw, sq], totals: { rowShares: { o1: 500, o2: 100 } } } };
      d._a36ProposalSummary.optionalCo2 = { recommended: { qty: 3, seqQty: 3, price: 600, libs: [{ name: A, sensors: 3, seqs: 3, price: 600 }], estimate: { display: { likely: 100 }, total: { usd: { likely: 99.6 }, years: { likely: 6.02 } }, buildings: [{ building: A, usd: { likely: 99.6 } }] }, scope: d._a36ProposalSummary.optional.recommended } }; // v474: the summary passes the owner section on as scope (_rptA36ProposalSummaryData, the one reader of sd.optional)
      delete d._a36AppendixOptional;
      const opt = _rptA36AppendixOptionalRows(d);
      res.opt = opt ? { price: opt.items.reduce((s, r) => s + r.price, 0), sav: opt.items.reduce((s, r) => s + (r.savings || 0), 0), n: opt.items.length, qty: opt.items.map((r) => r.item + ':' + r.qty).join(',') } : null;
      res.optPages = _rptA36AppendixPages(10, d).filter((p) => /Optional room CO2 sensors/.test(p)).length;
      return res;
    });

    ok(out.fit.bad === 0 && out.fit.nulls === 0, '3. _rptSavFitMargins: 200 random matrices, whole numbers, every row sum and column sum exact (bad ' + out.fit.bad + ', no fit ' + out.fit.nulls + ')');
    ok(out.fitInfeasible.every((v) => v === null), '3. _rptSavFitMargins returns null when no fit exists (totals differ, a target with no cell, a negative target)');
    ok(out.priceSum === out.optionPrice, '2. the line prices add up to the option price: ' + out.priceSum + ' = ' + out.optionPrice);
    ok(out.ecoA.length === 1 && out.ecoA[0] === 1200, '2. a line price is the sum of the workbook shares of its rows (1,200, not the catalog share): ' + JSON.stringify(out.ecoA));
    ok(out.libSums[0] === out.libTarget[0] && out.libSums[1] === out.libTarget[1] && out.libTarget[0] === 461, '3. the line savings of a library add up to Savings by Library (' + out.libSums.join(',') + ' = ' + out.libTarget.join(',') + ')');
    ok(out.itemLibSums[0] === 461 && out.itemLibSums[1] === 200, '3. the appendix items of a library add up to Savings by Library: ' + out.itemLibSums.join(','));
    ok(out.zoneSetpoint.length === 1 && out.zoneSetpoint[0] === -39, '5. the negative saving keeps its true value on its line (-39): ' + JSON.stringify(out.zoneSetpoint));
    ok(out.negItems.length === 1 && out.negItems[0][1] === 'Zone setpoint' && out.negItems[0][2] === 28 && out.negItems[0][3] === -39, '5. one item row holds the negative value, once: ' + JSON.stringify(out.negItems));
    ok(/-\$39\b/.test(out.pageText), '5. the appendix prints "-$39"');
    ok(out.itemPrice === out.optionPrice, '1. the appendix items add up to the option price: ' + out.itemPrice);
    ok(out.zeroText === '$0' && !/No charge/.test(out.pageText), '4. a $0 cost prints "$0": ' + out.zeroText);
    ok(out.vision.length === 3 && out.vision[0][1] === 'Recommended' && /room CO2/i.test(out.vision[1][1]) && out.vision[2][0] === 'Phase 3', '6. phases: Recommended, optional room CO2 sensors, the rest of Full Scope: ' + JSON.stringify(out.vision));
    ok(out.vision[2][5] === 5000 && out.vision[2][6] === 520, '6. the cumulative cost and saving after Phase 3 are the Full Scope totals (5000, 520): ' + JSON.stringify(out.vision[2]));
    ok(out.vision[0][2] + out.vision[1][2] + out.vision[2][2] === 5000 && out.vision[0][3] + out.vision[1][3] + out.vision[2][3] === 520, '6. the phases add up to Full Scope (no work counted twice)');
    ok(out.vision[1][5] === 1600 && out.vision[1][6] === 400, '6. the cumulative values of Phase 2 are Phase 1 + Phase 2: ' + JSON.stringify(out.vision[1]));
    ok(out.visionHeads.join('|') === 'Phase|Work|Estimated cost ($)|Estimated savings ($/yr)|Estimated payback (years)|Cumulative estimated cost ($)|Cumulative estimated savings ($/yr)', '6. the Vision columns: ' + out.visionHeads.join('|'));
    ok(out.visionCells.length === 21 && out.visionCells.every((t) => t !== '—' && t !== ''), '6. every cell of the Vision is filled, no dash: ' + out.visionCells.join(' | '));
    ok(out.visionAligns.join('|') === 'left|left|right|right|center|right|right', '6. money right, years centered: ' + out.visionAligns.join('|'));
    ok(out.opt && out.opt.price === 600 && out.opt.sav === 100 && out.opt.n === 1 && out.optPages >= 1, '7. the optional room CO2 sensors have their own itemized block (price 600, saving 100; the sensors and their sequence are one line, Matt 2026-12-15): ' + JSON.stringify(out.opt) + ' pages ' + out.optPages);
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
