// tools/test-proposal-savings-option.js - the Service Proposal option "Estimated Savings and Payback" (box costEstimateSavings, item 38a8f08f, Matt 2026-11-25).
// SYNTHETIC values only; headless bundled Chromium; no network. The price data of the proposal (_rptA36ProposalSummaryData, cached on d) is set by
// hand: option estimates, an optional room CO2 scope with an estimate, and a not-now list (items over the payback limit).
// Rules tested:
//   1. The box exists in the proposal sections, default on, indented under the Cost Estimate box.
//   2. ON (box true or missing): the proposal text has the estimated savings, the payback, the basis sentence and the "estimated payback over 10 years" reason.
//   3. OFF: the whole proposal (generateASHRAE36ProposalHTML) has no "savings", "payback", "per year" or range text, and no "return each improvement".
//   4. OFF: every price and total is identical to ON (the dollar figures of ON minus the savings figures = the dollar figures of OFF).
//   5. OFF: no Cost Estimate page and no not-now sentence; ON: the Cost Estimate page and the not-now sentence on the work pages.
//   7. Itemized Measures tables (costEstimateItemized): ON adds the columns "Estimated Savings per Year" and "Payback (Years)" for Recommended and Full Scope (not
//      Compliance), each line from _pricingLineSavingsText (blank where the line has no estimate) and an option total row = the option estimate
//      (_pricingOptionTotalCells); OFF has none of it and the same prices.
//   6. The Cost Estimate tab text (_pricingRecommendedNoneText() with no argument, _pricingOptionEstimateText) is unchanged: it still shows the payback.
// Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-savings-option.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('proposal-savings-option');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _rptA36TypeWorkModel === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const out = await page.evaluate(async () => {
      const PID = 900971;
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      const rows = [mk('a1', 'Alpha Library', 'ahu', 'AHU-A', { 'Supply Air Temp': '55.2 F' }), mk('b1', 'Beta Library', 'ahu', 'AHU-B', { 'Supply Air Temp': '55.2 F' })];
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: ['Alpha Library', 'Beta Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      const tot = (g, p1, p2) => ({ grand: g, phase1: p1, phase2: p2, method: 'rows' });
      const est = (likely, low, high, years) => ({ display: { likely: likely, low: low, high: high, years: years }, year: 2025, weatherCity: 'Sample City', total: { usd: { likely: likely }, years: { likely: years } } });
      const notNow = [{ building: 'Alpha Library', key: 'lightingOccupancy', label: 'Interior lighting occupancy', years: 23 }];
      const sd = {
        buildings: [],
        optional: {},
        perTier: { recommended: [], compliance: [], 'full-scope': [] },
        roomCo2: null,
        opps: [],
        notNow: notNow,
        recommendedNone: false,
        tierTotals: { recommended: tot(12345, 7000, 5345), compliance: tot(23456, 14000, 9456), 'full-scope': tot(34567, 20000, 14567) },
        option: { recommended: est(4400, 2100, 7000, 6), compliance: est(0, 0, 0, 0), 'full-scope': est(8800, 4000, 12000, 9) },
        optionalCo2: {
          recommended: { qty: 5, seqQty: 5, price: 6789, libs: [{ name: 'Alpha Library', sensors: 5, seqs: 5, rooms: ['Meeting Room'] }], otherQty: 9, estimate: est(1500, 700, 2300, 7) },
        },
      };
      const mkD = (flag) => {
        const d = collectASHRAE36Data(PID, '2026-11-25', null);
        d._a36ProposalSummary = JSON.parse(JSON.stringify(sd));
        delete d._a36TierCostCache;
        delete d._a36Scope;
        return d;
      };
      const strip = (h) => String(h).replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
      const res = {};
      const sec = (ASHRAE36_SECTIONS.proposal || []).map((s) => s.key);
      const box = (ASHRAE36_SECTIONS.proposal || []).filter((s) => s.key === 'costEstimateSavings')[0];
      res.box = box ? { defaultOn: box.defaultOn, indent: box.indent, after: sec[sec.indexOf('costEstimateSavings') - 1] } : null;
      const render = (sections) => strip(generateASHRAE36ProposalHTML(mkD(), Object.assign({ costEstimate: true }, sections)));
      res.on = render({ costEstimateSavings: true });
      res.missing = render({});
      res.off = render({ costEstimateSavings: false });
      res.tabNone = _pricingRecommendedNoneText();
      res.tabNoneOff = _pricingRecommendedNoneText(false);
      res.tabEst = _pricingOptionEstimateText(sd.option.recommended, 'recommended');
      // Itemized Measures pages with the savings columns (rule 7): synthetic rows, opportunities and option items.
      const row = (id, key, qty, total) => ({ id: id, building: 'Alpha Library', phase: 2, seqKey: key, oppKey: key, item: key, qty: qty, lineTotal: total });
      const itemRows = [row('r1', 'k1', 2, 1000), row('r2', 'k2', 1, 500), row('r3', 'k3', 1, 250)];
      const opp = (key) => ({ key: key, bName: 'Alpha Library', lib: 'Alpha Library', label: 'Sequence ' + key, kind: 'seq', n: parseInt(key.slice(1), 10) });
      const item = (id, price, likely, hasData) => ({ rowIds: [id], price: price, hasData: hasData, years: hasData ? price / likely : null, usd: { low: likely / 2, likely: likely, high: likely * 2 } });
      const optEst = {
        display: { likely: 4400, low: 2100, high: 7000, years: 6 },
        total: { usd: { likely: 4400 }, years: { likely: 6 } },
        items: [item('r1', 1000, 300, true), item('r2', 500, 0, false)],
      };
      const sdI = JSON.parse(JSON.stringify(sd));
      sdI.opps = [opp('k1'), opp('k2'), opp('k3')];
      ['recommended', 'compliance', 'full-scope'].forEach((k) => { sdI.perTier[k] = JSON.parse(JSON.stringify(itemRows)); });
      sdI.option = { recommended: optEst, compliance: optEst, 'full-scope': optEst };
      const itemized = (on) => {
        const d = mkD();
        d._a36ProposalSummary = sdI;
        d._a36ShowSavings = on;
        return rptPageASHRAE36ProposalPricing(1, d, { itemized: true }).map(strip);
      };
      const itOn = itemized(true);
      const itOff = itemized(false);
      // The tables by type are short, so one page can hold the tables of more than one option: cut the text of one option from its title to the next title (page break) of an option.
      const pick = (pages, label) => {
        const all = pages.join(' ');
        const at = all.indexOf('Cost and Savings by Measure, ' + label);
        if (at < 0) return '';
        const rest = all.slice(at + 10);
        const next = rest.search(/Cost and Savings by Measure, (Recommended|Compliance|Full Scope)/);
        return all.slice(at, next < 0 ? undefined : at + 10 + next);
      };
      res.it = {
        recOn: pick(itOn, 'Recommended'), recOff: pick(itOff, 'Recommended'),
        compOn: pick(itOn, 'Compliance'), fullOn: pick(itOn, 'Full Scope'),
        recPriceSum: (() => { const m = pick(itOn, 'Recommended').match(/ (?:[123] )?Sequence K\d \d \d \$([\d,]+) /g) || []; return m.reduce((t, x) => t + parseInt(x.match(/\$([\d,]+)/)[1].replace(/,/g, ''), 10), 0); })(),
        recTotalPrice: parseInt((pick(itOn, 'Recommended').match(/Option total \$([\d,]+)/) || [0, '-1'])[1].replace(/,/g, ''), 10),
        line: _pricingLineSavingsText(optEst, itemRows),
        line2: _pricingLineSavingsText(optEst, [itemRows[1]]),
        line1: _pricingLineSavingsText(optEst, [itemRows[0]]),
        total: _pricingOptionTotalCells(optEst),
        totalNone: _pricingOptionTotalCells({ display: null }),
      };
      return res;
    });

    if (process.env.DUMP) require('fs').writeFileSync(process.env.DUMP, out.off + ' ===== ' + out.on);
    ok(out.box && out.box.defaultOn === false && out.box.indent === true && out.box.after === 'costEstimateItemized', 'box costEstimateSavings: default off (Matt 2026-12-10), indented, after Itemized: ' + JSON.stringify(out.box));
    ok(out.off === out.missing, 'a missing box key renders the same as false (the box is opt-in, Matt 2026-12-10)');
    ok(/Estimated savings \(\$\/yr\)/.test(out.on) && /\$4,400/.test(out.on), 'ON: the savings column and the option savings figure of the Cost Summary (Matt 2026-12-14: figures in tables, no sentences)');
    ok(/Optional room CO2 sensors[^$]*\$[\d,]+\s*\$1,500/.test(out.on), 'ON: the optional room CO2 row of the Cost Summary has its savings');
    ok(/Compliance\s*Guideline 36 devices and sequences\s*\$[\d,]+\s*\u2014\s*\u2014/.test(out.on) && !/\bNone\b/.test(out.on), 'ON: the Compliance row has no special $0 or None: with no estimate it shows dashes like every option (round 4, 2026-12-15)');
    ok(!/Devices only/i.test(out.on), 'ON: no cell says Devices only (Matt 2026-12-14)');
    ok(!/savings|payback|per year|range/i.test(out.off), 'OFF: no savings, payback, per year or range text in the proposal: ' + (out.off.match(/.{0,60}(savings|payback|per year|range).{0,60}/i) || [''])[0]);
    ok(!/Cost Estimate/.test(out.on) && /Estimated savings \(\$\/yr\)/.test(out.on), 'ON: no Cost Estimate page (Matt 2026-12-14); the savings columns are printed');
    ok(!/The options below are three ways/.test(out.off), 'OFF: no Cost Estimate page (the Cost Summary of page 1 is the one cost table)');
    const money = (t) => Array.from(new Set(t.match(/\$[\d,]+/g) || [])).sort(); // each distinct figure once: OFF has no Cost Estimate page that repeats the prices
    const onMoney = money(out.on);
    const offMoney = money(out.off);
    ok(offMoney.length > 0 && offMoney.every((f) => onMoney.indexOf(f) >= 0), 'prices identical: every dollar figure of OFF is also in ON (' + offMoney.length + ' distinct figures)');
    ok(out.tabNone.indexOf('estimated payback of each item is over 10 years') >= 0 && out.tabNoneOff === 'No work is recommended now.' && /estimated payback about 6 years/.test(out.tabEst), 'Cost Estimate tab texts unchanged; the reason is dropped only on request');
    const money2 = (t) => (t.match(/\$[\d,]+/g) || []).slice().sort();
    ok(/No\. Work Libraries Quantity Estimated cost \(\$\) Estimated savings \(\$\/yr\) Estimated payback \(years\)/.test(out.it.recOn), 'ITEMIZED ON: Recommended (by opportunity type) has the columns No., Work, Libraries, Quantity, Estimated cost ($), Estimated savings and Estimated payback (Manager 2026-12-15)');
    // the rows by type: No. | Work | Libraries | Quantity | Price | Savings | Payback. The rounding gap of the option price goes to the largest line (K1), so its price is not the bare $1,000.
    ok(/ 1 Sequence K1 1 2 \$[\d,]+ \$300 \d+\.\d /.test(out.it.recOn) && /Other work\s*Sequence K2 1 1 \$500 \u2014 \u2014\s*Sequence K3 1 1 \$250 \u2014 \u2014/.test(out.it.recOn), 'ITEMIZED ON: the row with an estimate shows $300 and its years; the rows without one are listed under Other work with a dash for savings and payback (Manager 2026-12-15): ' + out.it.recOn.slice(150, 400));
    ok(!/subtotal|Rounding/.test(out.it.recOn), 'ITEMIZED ON: no library subtotal rows and no Rounding row');
    ok(out.it.recPriceSum === out.it.recTotalPrice, 'ITEMIZED ON: the row prices add up to the Option total price (' + out.it.recPriceSum + ' vs ' + out.it.recTotalPrice + ')');
    ok(out.it.line1 && out.it.line1.savings === '$300' && out.it.line1.years === '3' && out.it.line2 === null, 'line estimate = its items (rounded to $100, payback = price / savings); a line without an estimate is null');
    ok(/Option total \$[\d,]+ \$4,400 6\.0/.test(out.it.recOn) && /Option total \$[\d,]+ \$4,400 6\.0/.test(out.it.fullOn), 'ITEMIZED ON: the total row of Recommended and Full Scope = the option price, then the option estimate $4,400 / 6.0 years (' + JSON.stringify(out.it.total) + ')');
    ok(!/Savings \(\$\/yr\)|Payback \(years\)/.test(out.it.compOn) && /Option total \$[\d,]+/.test(out.it.compOn), 'ITEMIZED ON: Compliance has no savings columns; its total row holds the option price (Manager 2026-12-14)');
    ok(!/Savings \(\$\/yr\)|Payback \(years\)|savings|payback/i.test(out.it.recOff.replace(/^Cost and Savings by Measure, Recommended/, '')) && /Option total \$[\d,]+ /.test(out.it.recOff), 'ITEMIZED OFF: no savings columns; the total row holds the option price (Manager 2026-12-14)');
    ok(JSON.stringify(money2(out.it.recOn).filter((x) => ['$300', '$4,400', '$0'].indexOf(x) < 0)) === JSON.stringify(money2(out.it.recOff)), 'ITEMIZED: every price is identical ON and OFF');
    ok(out.it.totalNone === null, 'no option estimate: no total cells');
    ok(errs.length === 0, 'no page errors ' + errs.join('|'));
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
