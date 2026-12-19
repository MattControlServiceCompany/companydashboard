// tools/test-proposal-itemized-appendix-2026-12-15.js - the Appendix: Itemized List of the Service Proposal (Manager 2026-12-15, v468). SYNTHETIC values only, no client names;
// headless bundled Chromium, no network. Rules checked:
//   1. each option has ONE row for each distinct item of each library (compact invoice form, Manager 2026-12-15): Item | Quantity | Unit cost ($) | Estimated cost ($) | Estimated savings ($/yr), no Unit column;
//      the quantity is the count of the item at the library (the sum of its priced rows);
//   2. the items of each option add up to the option price (_rptA36TierCostData total) to the dollar, and the savings of the items add up to the line savings (_rptSavLineValues);
//   3. the appendix pages: one section for each option, each on a new page, titled "Appendix <letter>. Itemized List, <Option>", a heading row and a subtotal row for each library and the option total row;
//   4. the grouped tables are titled "Cost and Savings by Measure, <Option>" (no "Itemized Measures" title).
// Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-itemized-appendix-2026-12-15.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('proposal-itemized-appendix');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _rptA36AppendixRows === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const out = await page.evaluate(async () => {
      const PID = 900468;
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      const eq = [mk('a1', 'Alpha Library', 'ahu', 'AHU-A', { 'Supply Air Temp': '55.2 F' }), mk('b1', 'Beta Library', 'ahu', 'AHU-B', { 'Supply Air Temp': '55.2 F' })];
      await sset('en_eqmatrix_' + PID, { rows: eq, importedAt: null, buildings: ['Alpha Library', 'Beta Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      const A = 'Alpha Library';
      const B = 'Beta Library';
      const tot = (g, p1, p2) => ({ grand: g, phase1: p1, phase2: p2, method: 'workbook' });
      const seqRow = (id, b, key, qty, total, names) => ({ id: id, building: b, phase: 2, seqKey: key, oppKey: key, item: key, qty: qty, lineTotal: total, unitNames: names });
      const opp = (key, b, n) => ({ key: key, bName: b, lib: b, label: 'Sequence ' + key, kind: 'seq', n: n });
      const rows = [
        seqRow('r1', A, 'ahu_economizer', 2, 1000, ['AHU-1', 'AHU-2']),
        seqRow('r2', A, 'vav_dcv', 3, 300, ['VAV-1', 'VAV-2', 'VAV-3']),
        seqRow('r3', B, 'ahu_economizer', 1, 250, ['AHU-9']),
        { id: 'h1', building: B, phase: 1, item: 'Duct temperature sensor', qty: 3, lineTotal: 450, _pointKey: 'sat', equipment: '3 Air Handling Units', unitQtys: [{ unit: 'AHU-9', qty: 2 }, { unit: 'AHU-8', qty: 1 }] },
      ];
      const opps = [opp('ahu_economizer', A, 12), opp('vav_dcv', A, 2), opp('ahu_economizer', B, 12)];
      const item = (id, b, label, likely) => ({ rowIds: [id], building: b, label: label, price: 100, claimed: true, exempt: false, hasData: true, usd: { likely: likely } });
      const items = [item('r1', A, 'Economizer', 400), item('r2', A, 'Demand control ventilation', 100), item('r3', B, 'Economizer', 200)];
      const est = { display: { likely: 700, years: 5 }, total: { usd: { likely: 700 }, years: { likely: 5 } }, items: items, co2: [] };
      const sd = {
        buildings: [], optional: {}, roomCo2: null, notNow: [], recommendedNone: false,
        perTier: { recommended: JSON.parse(JSON.stringify(rows)), compliance: JSON.parse(JSON.stringify(rows)), 'full-scope': JSON.parse(JSON.stringify(rows)) },
        opps: opps,
        tierTotals: { recommended: tot(2000, 450, 1550), compliance: tot(2000, 450, 1550), 'full-scope': tot(2000, 450, 1550) },
        baseline: { libraries: [{ building: A, label: '2025' }, { building: B, label: '2025' }] },
        option: { recommended: est, compliance: est, 'full-scope': est },
        optionalCo2: {},
      };
      const T = { annual: { total: 700 }, buildings: [{ building: A, total: 500 }, { building: B, total: 200 }], measures: [{ label: 'Economizer', total: 600 }, { label: 'Demand control ventilation', total: 100 }] };
      const d = collectASHRAE36Data(PID, '2026-12-15', null);
      d._a36ProposalSummary = JSON.parse(JSON.stringify(sd));
      d._a36SavOptions = ['recommended', 'compliance', 'full-scope'].map((k) => ({ key: k, name: k, est: est, T: T }));
      d._a36ShowSavings = true;
      delete d._a36TierCostCache;
      delete d._a36Scope;
      const res = { options: {} };
      ['recommended', 'compliance', 'full-scope'].forEach((k) => {
        const list = _rptA36AppendixRows(d, k) || [];
        const lines = _rptA36ItemizedLines(d, k);
        res.options[k] = {
          n: list.length,
          price: list.reduce((s, r) => s + r.price, 0),
          linePrice: lines ? lines.lines.reduce((s, l) => s + l.price, 0) : null,
          savings: list.reduce((s, r) => s + (r.savings || 0), 0),
          lineSavings: lines ? lines.lines.reduce((s, l) => s + (l.noClaim ? 0 : l.savings || 0), 0) : null,
          allHaveLibrary: list.length > 0 && list.every((r) => r.library && r.item),
          noUnitField: list.every((r) => r.unit === undefined),
          qtySum: list.reduce((s, r) => s + r.qty, 0),
          distinct: new Set(list.map((r) => r.library + '|' + r.item)).size,
          unitCostOk: list.every((r) => r.qty > 0 && Math.abs(r.unitCost * r.qty - r.price) < 1e-6),
          items: list.map((r) => r.library + '|' + r.item + '|' + r.qty),
        };
      });
      // the letters are written by the owner of the outline (_rptFinishPages, backlog 70ecb5c4), in print order
      const pages = _rptFinishPages(_rptA36AppendixPages(20, d).join('\n'), { data: d, toc: false }).split(/(?=<div class="rpt-pl">)/);
      res.pageCount = pages.length;
      res.pageText = pages.map((p) => (document.createElement('div'), p.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')));
      const plain = (p) => p.replace(/<[^>]+>/g, ''); // the label is a span inside the heading
      res.pageBreaks = pages.map((p) => /Appendix [A-D]\. Itemized List, (Recommended|Compliance|Full Scope)/.exec(plain(p))[1]);
      res.pageLetters = pages.map((p) => /Appendix ([A-D])\. Itemized List/.exec(plain(p))[1]);
      const tok = rptPageASHRAE36ProposalPricing(1, d, { itemized: true });
      res.groupedTitles = (tok || []).map((p) => String(p).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).join(' ');
      return res;
    });

    Object.keys(out.options).forEach((k) => {
      const o = out.options[k];
      ok(o.n > 0 && o.allHaveLibrary && o.noUnitField, k + ': every row has a library and an item, and no unit (' + o.n + ' rows)');
      ok(o.distinct === o.n, k + ': one row for each distinct item of a library (no double line items): ' + o.distinct + ' = ' + o.n);
      ok(o.unitCostOk, k + ': unit cost x quantity = the cost of the item (the true unit price)');
      ok(o.price === o.linePrice && o.price > 0, k + ': the rows add up to the option price (' + o.price + ' = ' + o.linePrice + ')');
      ok(o.savings === o.lineSavings, k + ': the savings of the rows add up to the line savings (' + o.savings + ' = ' + o.lineSavings + ')');
      ok(o.qtySum === 9, k + ': the quantity of an item is the count of its priced rows (2+3+1+3 = 9): ' + o.qtySum);
      ok(o.items.indexOf('Alpha Library|Economizer|2') >= 0 && o.items.indexOf('Alpha Library|Occupancy-based ventilation (zone terminals)|3') >= 0 && o.items.indexOf('Beta Library|Duct temperature sensor|3') >= 0, k + ': the items with their quantities: ' + o.items.join(', '));
    });
    ok(out.pageCount >= 3 && ['Compliance', 'Recommended', 'Full Scope'].every((n) => out.pageBreaks.indexOf(n) >= 0), 'the appendix has one section for each option, each on its own page: ' + out.pageBreaks.join(','));
    ok(out.pageLetters.join('') === 'ABC', 'the appendices are lettered A, B, C in print order, with a period: ' + out.pageLetters.join(','));
    const allText = out.pageText.join(' ');
    ok(/Alpha Library subtotal/.test(allText) && !/Option total/.test(allText), 'the appendix has the library subtotal rows and no option total row (Matt 2026-12-15)');
    ok(/Item\s+Quantity\s+Unit cost \(\$\)\s+Estimated cost \(\$\)\s+Estimated savings \(\$\/yr\)/.test(allText) && !/\bUnit\s+Item\b/.test(allText) && !/No charge/.test(allText), 'the columns are Item | Quantity | Unit cost ($) | Estimated cost ($) | Estimated savings ($/yr); no Unit column');
    ok(!/Itemized Measures/.test(out.groupedTitles) && /Cost and Savings by Measure/.test(out.groupedTitles), 'the grouped tables are titled Cost and Savings by Measure');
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
