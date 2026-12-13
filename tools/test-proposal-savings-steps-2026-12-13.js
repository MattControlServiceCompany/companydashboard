// tools/test-proposal-savings-steps-2026-12-13.js - the savings section of the Service Proposal with the full calculation steps
// (app/report-savings-steps.js, Matt 2026-12-13). SYNTHETIC values only; headless bundled Chromium; no network.
// The owners are called for real (msEstimate, psRollUp, psMonthlyTable, psDollars); the pages only print what they return. Rules tested:
//   1. For 2 measures (Economizer, Exterior lighting photocell) the printed Steps table equals msEstimate's steps (names, calculation text, result) and the
//      printed Inputs table equals its inputs (names, values).
//   2. The printed dollars = quantity x the rate of the building: "N kWh x $R/kWh = $D" (the quantity times the printed rate = the printed dollars to a dollar,
//      and the dollars = psDollars of the owner).
//   3. The option total printed (Savings by Library total rows, the Payback row) equals the estimate of the option (summaryData.option[tier]).
//   4. Sums: the library totals add up to the option yearly savings; the 12 months of each library add up to its yearly dollars.
//   5. No "Low", "Likely", "High" or range text; no file name, code name or stored key in the printed text.
//   6. A measure with no estimate prints its reason (no zero); the room CO2 line prints quantities and dollars from its own owner.
//   7. Box OFF: the proposal (generateASHRAE36ProposalHTML) has none of the section.
// Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-savings-steps-2026-12-13.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('proposal-savings-steps');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof rptPagesProposalSavings === 'function' && typeof msEstimate === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const out = await page.evaluate(async () => {
      const PID = 900972;
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      const mkRow = (id, b, cat, name, p) => ({ id: id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      await sset('en_eqmatrix_' + PID, { rows: [mkRow('a1', 'Alpha Library', 'ahu', 'AHU-A', { 'Supply Air Temp': '55.2 F' })], importedAt: null, buildings: ['Alpha Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      // The building of the owners (the fixture of tools/test-measure-savings.js): 30,000 ft2, gas heat, 2 air handlers, 20 terminal units.
      const B = {
        sqft: 30000, heatFuel: 'gas', reheatFuel: 'gas', reheatFuelSource: { level: 'bill', text: 'synthetic' }, afue: 0.82, cop: 3.5, heatBalanceF: 55,
        counts: { ahu: 2, box: 20, hasVav: true }, fanUnits: [], fanCapKwh: null,
        base: { cool: 150000, heatEl: 0, heatGas: 6000 },
        bins: [{ t: 32.5, hours: 1000 }, { t: 47.5, hours: 1000 }, { t: 57.5, hours: 1000 }, { t: 62.5, hours: 500 }, { t: 67.5, hours: 500 }, { t: 77.5, hours: 500 }],
        window: { start: 8, stop: 18, level: 'default', source: 'synthetic' }, heatTargetF: 70, coolTargetF: 72, weatherCity: 4,
      };
      const unitCost = { elec: 0.1234567, gas: 1.234567 };
      const mk = (key, label, rowId, qty) => {
        const est = msEstimate(key, B, qty);
        return {
          key: key, building: 'Alpha Library', label: label, qty: qty, price: 5000, claimed: true, exempt: false, unit: false, hasData: !!est && !est.none,
          years: null, over: false, kwh: { likely: est.likely.kwh }, therms: { likely: est.likely.therms }, usd: { likely: psDollars(est.likely.kwh, est.likely.therms, unitCost) },
          rowIds: [rowId], inputs: { likely: est.likely.inputs }, steps: { likely: est.likely.steps }, reason: est.reason || null, ms: est, bldOk: true, unitCost: unitCost, useLabel: '2025', hwGroup: null,
        };
      };
      const items = [mk('ahu_economizer', 'Economizer', 'r1', 3000), mk('lightingPhotocell', 'Exterior lighting photocell', 'r2', 2)];
      // A measure with no formula (an override with no estimate): prints its reason.
      items.push({ key: 'hwOverride', building: 'Alpha Library', label: 'Hot water reset overridden', qty: 1, price: 0, claimed: true, exempt: false, hasData: false, kwh: { likely: 0 }, therms: { likely: 0 }, usd: { likely: 0 }, rowIds: ['r3'], inputs: null, steps: null, reason: 'No boiler type is on file, so no saving is claimed.', ms: null, unitCost: unitCost });
      const rolled = psRollUp(items, { totalPrice: 25000, external: [] });
      // The room CO2 line of the library (its own owner).
      const co2 = { co2: true, building: 'Alpha Library', hasData: true, kwh: { likely: 1000 }, therms: { likely: 100 }, usd: { likely: psDollars(1000, 100, unitCost) }, rooms: 2, useLabel: '2025' };
      const rolled2 = psRollUp(items.concat([co2]), { totalPrice: 25000, external: [] });
      const mkEst = (r, co2Rows) => ({ claims: r.claims, complete: r.complete, year: '2025', items: items, co2: co2Rows, buildings: r.buildings, total: r.total, display: r.display });
      const estRec = mkEst(rolled, []);
      const estFull = mkEst(rolled2, [co2]);
      const rowOf = (id, key) => ({ id: id, building: 'Alpha Library', phase: 2, seqKey: key, oppKey: key, item: key, qty: 1, lineTotal: 1000 });
      const rows = [rowOf('r1', 'ahu_economizer'), rowOf('r2', 'lightingPhotocell'), rowOf('r3', 'hwOverride')];
      const opps = [
        { key: 'ahu_economizer', bName: 'Alpha Library', lib: 'Alpha Library', label: 'Economizer', kind: 'seq', n: 12 },
        { key: 'lightingPhotocell', bName: 'Alpha Library', lib: 'Alpha Library', label: 'Exterior lighting photocell', kind: 'seq', n: 10 },
        { key: 'hwOverride', bName: 'Alpha Library', lib: 'Alpha Library', label: 'Hot water reset overridden', kind: 'seq', n: 7 },
      ];
      const sd = { buildings: [], optional: {}, perTier: { recommended: rows, compliance: [], 'full-scope': rows }, roomCo2: null, opps: opps, notNow: [], recommendedNone: false, tierTotals: {}, option: { recommended: estRec, 'full-scope': estFull }, optionalCo2: {} };
      // The monthly owner, fed by hand-made bill months (kWh and therms of each calendar month, the cost of each month).
      const kwhUse = [14000, 12000, 9000, 8000, 9000, 12000, 15000, 14000, 11000, 9000, 10000, 13000];
      const thermsUse = [1200, 1000, 700, 400, 200, 100, 80, 80, 150, 400, 800, 1100];
      window.svMonthlyEstimatedSavings = (pid, est) => psMonthlyTable(est, () => ({ label: '2025', kwh: kwhUse, therms: thermsUse, cost: kwhUse.map((v, i) => v * 0.12 + thermsUse[i] * 1.2) }));
      window.psBuildingRates = () => ({ use: { electricCost: 123456, kwh: 1000000, gasCost: 6789, therms: 5500, hasGas: true }, elec: unitCost.elec, gas: unitCost.gas });
      const d = collectASHRAE36Data(PID, '2026-12-13', null);
      d._a36ProposalSummary = sd;
      delete d._a36TierCostCache;
      d._a36ShowSavings = true;
      d._a36ShowMonthly = true;
      const pages = rptPagesProposalSavings(1, d);
      const res = { nPages: pages.length, pages: pages.map((p) => p) };
      // Parse the printed tables.
      const holder = document.createElement('div');
      holder.innerHTML = pages.join('\n');
      const tables = [];
      [...holder.querySelectorAll('table')].forEach((t) => {
        const cap = t.previousElementSibling;
        const caption = (cap ? cap.textContent : '').replace(/ \(\d+ of \d+\)$/, '');
        const rows = [...t.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent));
        const last = tables[tables.length - 1];
        if (last && last.caption === caption && cap && / \(\d+ of \d+\)$/.test(cap.textContent)) last.rows = last.rows.concat(rows); // the parts of a split table
        else tables.push({ caption: caption, head: [...t.querySelectorAll('thead th')].map((x) => x.textContent), rows: rows });
      });
      res.tables = tables;
      res.text = holder.textContent.replace(/\s+/g, ' ');
      res.owner = {
        econ: { steps: items[0].ms.likely.steps.map((s) => ({ name: s.name, numeric: s.numeric, formula: s.formula, value: s.value, unit: s.unit })), inputs: items[0].ms.likely.inputs.map((i) => ({ name: i.name, value: i.value })), kwh: items[0].kwh.likely, usd: items[0].usd.likely },
        photo: { steps: items[1].ms.likely.steps.map((s) => ({ name: s.name, numeric: s.numeric, formula: s.formula, value: s.value, unit: s.unit })), inputs: items[1].ms.likely.inputs.map((i) => ({ name: i.name, value: i.value })), kwh: items[1].kwh.likely, usd: items[1].usd.likely },
        calcNums: items[0].ms.likely.steps.map((s) => calcNum(s.value)),
        recTotal: estRec.total.usd.likely, fullTotal: estFull.total.usd.likely, recPrice: estRec.total.price, fullPrice: estFull.total.price,
        recYears: estRec.total.years.likely, fullYears: estFull.total.years.likely, recBuilding: rolled.buildings[0].usd.likely, fullBuilding: rolled2.buildings[0].usd.likely,
        co2Usd: co2.usd.likely, unitCost: unitCost,
        T: (() => { const T = svMonthlyEstimatedSavings(PID, estRec); return { annual: T.annual, usd12: T.buildings[0].usd12 }; })(),
      };
      // Box OFF and ON in the whole proposal.
      const render = (flag) => generateASHRAE36ProposalHTML(Object.assign(collectASHRAE36Data(PID, '2026-12-13', null), { _a36ProposalSummary: JSON.parse(JSON.stringify({ buildings: [], optional: {}, perTier: { recommended: [], compliance: [], 'full-scope': [] }, roomCo2: null, opps: [], notNow: [], recommendedNone: false, tierTotals: {}, option: {}, optionalCo2: {} })) }), { costEstimate: true, costEstimateSavings: flag });
      res.offHtml = render(false).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      return res;
    });

    const norm = (s) => String(s).replace(/[°\s\/]/g, '').replace(/ft²/g, 'ft2');
    const T = out.tables;
    const find = (cap, head0) => T.filter((t) => t.caption.indexOf(cap) >= 0 && t.head[0] === head0);
    const stepsOf = (label) => T.filter((t) => t.caption.indexOf(label + ': Steps') >= 0 && t.head[0] === 'Step').reduce((a, t) => a.concat(t.rows), []);
    const inputsOf = (label) => T.filter((t) => t.caption.indexOf(label + ': Inputs') >= 0 && t.head[0] === 'Input').reduce((a, t) => a.concat(t.rows), []);
    // 1. steps and inputs equal the owner
    ['econ', 'photo'].forEach((k) => {
      const label = k === 'econ' ? 'Economizer' : 'Exterior lighting photocell';
      const steps = stepsOf('Alpha Library: ' + label).filter((r, i, a) => a.indexOf(r) === i);
      const own = out.owner[k].steps;
      // the same table is printed once in the section (the worked example may print one more copy): compare the first block
      const printed = steps.slice(0, own.length);
      ok(printed.length === own.length && own.every((s, i) => printed[i][0] === s.name && norm(printed[i][1]) === norm(s.numeric || s.formula) && norm(printed[i][2]).indexOf(norm(calcNumOf(s.value))) === 0), label + ': the printed steps equal the msEstimate steps (' + own.length + ' steps: name, calculation text, result)');
      const ins = inputsOf('Alpha Library: ' + label);
      ok(ins.length === out.owner[k].inputs.length && out.owner[k].inputs.every((i, n) => ins[n][0] === i.name && norm(ins[n][1]) === norm(typeof i.value === 'number' ? numText(i.value) : i.value)), label + ': the printed inputs equal the msEstimate inputs (' + ins.length + ' inputs)');
    });
    function calcNumOf(v) { return numText(v); }
    function numText(v) {
      // calcNum of lib/calc-trace.js: >= 100 whole, 10 to 100 one decimal, 1 to 10 two decimals, below 1 four decimals
      const a = Math.abs(v);
      const d = a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 4;
      return v.toLocaleString('en-US', { maximumFractionDigits: d });
    }
    // 2. dollars = quantity x rate
    const rateRe = /^([\d,]+\.\d) (kWh|therms) x \$([\d.]+)\/(?:kWh|therm) = \$([\d,]+\.\d\d)$/;
    const sumRe = /^\$([\d,]+\.\d\d) \+ \$([\d,]+\.\d\d) = \$([\d,]+\.\d\d)$/;
    let sums = 0;
    let badSums = 0;
    let checked = 0;
    let bad = 0;
    T.filter((t) => t.head[0] === 'Result' && t.head[1] === 'Calculation with the real values').forEach((t) => {
      t.rows.forEach((r) => {
        const s = sumRe.exec(r[1]);
        if (s) {
          sums++;
          const n = (x) => Math.round(parseFloat(x.replace(/,/g, '')) * 100);
          if (n(s[1]) + n(s[2]) !== n(s[3])) badSums++;
        }
        const m = rateRe.exec(r[1]);
        if (!m) return;
        checked++;
        const q = parseFloat(m[1].replace(/,/g, ''));
        const rate = parseFloat(m[3]);
        const usd = parseFloat(m[4].replace(/,/g, ''));
        if (Math.abs(q * rate - usd) > 0.05 * rate + q * 0.0000005 + 0.005) bad++; // the quantity prints to 0.1, the rate to 6 decimals
      });
    });
    ok(checked >= 6 && bad === 0, 'every printed "N kWh x $R/kWh = $D" and "N therms x $R/therm = $D" line: quantity x rate = dollars to the cent of the printed quantity (' + checked + ' lines)');
    ok(sums >= 3 && badSums === 0, 'every "$E + $G = $T" line adds up exactly in cents (' + sums + ' lines, ' + badSums + ' wrong)');
    const econRes = T.filter((t) => t.caption.indexOf('Alpha Library: Economizer: Result') >= 0)[0];
    ok(econRes && econRes.rows.some((r) => r[0] === 'Measure alone, dollars' && r[2] === '$' + Math.round(out.owner.econ.usd).toLocaleString('en-US') + '/yr'), 'the Economizer dollars printed = psDollars of the owner ($' + Math.round(out.owner.econ.usd) + ')');
    // 3. option totals
    const libTables = T.filter((t) => t.caption.indexOf('Savings by Library: ') === 0 && t.head[0] === 'Library');
    const usdOf = (s) => parseFloat(String(s).replace(/[^\d.-]/g, '')) * (String(s).indexOf('-') >= 0 ? -1 : 1);
    const libTotalsOf = (name) => {
      const t = libTables.filter((x) => x.caption === 'Savings by Library: ' + name)[0];
      return t ? t.rows.filter((r) => r[1] === 'Library total (after the overlap)').map((r) => usdOf(r[4])) : [];
    };
    const recTotals = libTotalsOf('Recommended');
    const fullTotals = libTotalsOf('Full Scope');
    ok(recTotals.length === 1 && Math.abs(recTotals[0] - out.owner.recTotal) <= 0.5, 'Recommended: the library total printed = the option estimate (summaryData.option): ' + recTotals + ' vs ' + out.owner.recTotal.toFixed(2));
    ok(fullTotals.length === 1 && Math.abs(fullTotals[0] - out.owner.fullTotal) <= 0.5, 'Full Scope: the library total printed = the option estimate: ' + fullTotals + ' vs ' + out.owner.fullTotal.toFixed(2));
    const pay = T.filter((t) => t.caption === 'Payback of each option')[0];
    const payRow = (name) => (pay ? pay.rows.filter((r) => r[0] === name)[0] : null);
    const wantPay = (price, usd, years) => '$' + Math.round(price).toLocaleString('en-US') + ' / $' + Math.round(usd).toLocaleString('en-US') + ' = ' + years.toFixed(2) + ' years';
    ok(payRow('Recommended') && payRow('Recommended')[3].indexOf(wantPay(out.owner.recPrice, out.owner.recTotal, out.owner.recYears)) === 0, 'Recommended payback line = cost / savings per year = years of psRollUp: ' + (payRow('Recommended') || [])[3]);
    ok(payRow('Full Scope') && payRow('Full Scope')[3].indexOf(wantPay(out.owner.fullPrice, out.owner.fullTotal, out.owner.fullYears)) === 0, 'Full Scope payback line = cost / savings per year = years of psRollUp: ' + (payRow('Full Scope') || [])[3]);
    // 4. sums
    if (process.env.DUMP) console.log(JSON.stringify(T.map((t) => [t.caption, t.head[0], t.rows.length])));
    const fullTable = libTables.filter((t) => t.caption === 'Savings by Library: Full Scope')[0];
    const lines = fullTable.rows.filter((r) => /^(Overlap adjustment|Room CO2|Library total)/.test(r[1]) || (r[1] !== undefined && /^[A-Z]/.test(r[1]) && !/Utility cost/.test(r[1])));
    const sumRows = fullTable.rows.filter((r) => r[1] !== 'Library total (after the overlap)' && !/^Utility cost/.test(r[1])).reduce((s, r) => s + usdOf(r[4]), 0);
    ok(Math.abs(sumRows - out.owner.fullTotal) <= 1.5, 'Full Scope: the measures + overlap adjustment + room CO2 rows add up to the library total (' + sumRows + ' vs ' + out.owner.fullTotal.toFixed(2) + ')');
    const monthTables = T.filter((t) => t.head[0] === 'Month' && t.caption.indexOf('Recommended: ') === 0);
    const months = monthTables[0].rows.slice(0, 12).map((r) => usdOf(r[7]));
    ok(months.length === 12 && Math.abs(months.reduce((a, b) => a + b, 0) - out.owner.T.annual.total) <= 6.5, 'the 12 months add up to the yearly total of the library (rounded months, +-$0.5 each): ' + months.reduce((a, b) => a + b, 0) + ' vs ' + out.owner.T.annual.total.toFixed(2));
    ok(Math.abs(usdOf(monthTables[0].rows[12][7]) - Math.round(out.owner.T.annual.total)) <= 1, 'the Year row of the month table = the yearly total of the monthly owner');
    // 5. no range text, no code names
    ok(!/\b(Low|Likely|High)\b|\brange\b/.test(out.text), 'no Low, Likely, High or range text in the section');
    ok(!/\.js\b|[a-z0-9]+_[a-z0-9_]+|[A-Z][A-Z0-9]+_[A-Z0-9_]+|\b[a-z]+[A-Z][a-z]+[A-Za-z]*\(/.test(out.text.replace(/CO2/g, 'CO')), 'no file name, code name or stored key in the section: ' + (out.text.match(/.{0,30}(\.js\b|[a-z0-9]+_[a-z0-9_]+).{0,30}/) || [''])[0]);
    // 6. no estimate prints its reason; room CO2
    ok(/No saving is estimated for this measure: No boiler type is on file, so no saving is claimed\./.test(out.text), 'a measure with no estimate prints its reason');
    const co2Res = T.filter((t) => t.caption.indexOf('Alpha Library: Room CO2 sensors: occupancy-based ventilation: Result') >= 0)[0];
    ok(co2Res && co2Res.rows.some((r) => r[0] === 'Measure alone, dollars' && r[2] === '$' + Math.round(out.owner.co2Usd).toLocaleString('en-US') + '/yr'), 'the room CO2 line prints the dollars of its own owner');
    // headings, grouping by type
    const order = ['No. 7: ', 'No. 10: ', 'No. 12: '].map((h) => out.text.indexOf(h));
    ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], 'the steps are grouped by the Audit opportunity type number, in number order (7, 10, 12)');
    ok(out.nPages >= 4, 'the section has pages: ' + out.nPages);
    // 7. box OFF
    ok(!/How the Savings Are Estimated|Savings Calculation Steps|Savings by Library|How the Months Are Split/.test(out.offHtml), 'box OFF: none of the section in the proposal');
    ok(errs.length === 0, 'no page errors: ' + errs.slice(0, 2).join(' | '));
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'all passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
