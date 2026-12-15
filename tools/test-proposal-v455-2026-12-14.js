// tools/test-proposal-v455-2026-12-14.js - the Service Proposal fixes of the critique (Manager 2026-12-14). SYNTHETIC values only, no client names.
// Rules checked (headless bundled Chromium, no network):
//   2. Work by Opportunity Type and Work by Library have the columns Devices, Sequences and Updates for Recommended and Full Scope (Compliance: Devices and Sequences); every column
//      adds up to its Total row; the control points not in the BAS point list and the fault report are in no count column.
//   3. The Order of Work step prices are the sums of the whole-dollar prices of the Itemized lines of each step; they add up to the option price.
//   4. The Itemized savings of an option add up to the Option total; the lines of a library add up to its subtotal, which is its value of Savings by Library.
//   5. The Itemized tables: the Option total row holds the option price, a subtotal row closes each library, the control points not in the BAS point list are ONE line
//      "All libraries", the title has no "(1 of N)" counter.
//   6. The building name "Springhill" prints as "Spring Hill" (one rule of rptBuildingDisplayName).
//   7. Section order: Long-Term Vision, Order of Work, Devices by Kind, Work by Opportunity Type, Work by Library, Savings by Measure, Savings by Library, Itemized, Monthly Savings.
// Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-v455-2026-12-14.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('proposal-v455');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _rptA36TypeWorkModel === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const out = await page.evaluate(async () => {
      const res = {};
      // 6. the building name
      res.names = ['Springhill Branch', 'Springhill', 'Spring Hill Branch', 'Hillspring Branch'].map(rptBuildingDisplayName);

      const parseTable = (html) => {
        const host = document.createElement('div');
        host.innerHTML = html;
        const t = host.querySelector('table');
        const headRows = [...t.querySelectorAll('thead tr')];
        return {
          heads: [...headRows[headRows.length - 1].querySelectorAll('th')].map((c) => c.textContent.trim()),
          body: [...t.querySelectorAll('tbody tr')].map((tr) => ({ kind: tr.getAttribute('data-kind') || '', cells: [...tr.children].map((c) => c.textContent.trim()) })),
        };
      };
      const num = (s) => (/^[\d,]+$/.test(s) ? parseInt(s.replace(/,/g, ''), 10) : 0);

      // ── 2. the work tables ─────────────────────────────────────────────────────────────────────────────────────────────────
      const real = { sd: window._rptA36ProposalSummaryData, est: window._pricingGetEstimate, det: window._rptA36OppDetail, list: window._a36OpportunityList, tcd: window._rptA36TierCostData };
      try {
        const opp = (n, lib, key, kind, issue) => ({ n, lib, bName: lib, key, kind, issueShort: issue, affected: [], groupLabel: 'Building-wide', units: 1, effect: 'x' });
        const oppList = [opp(1, 'Alpha Library', 'econ', 'seq', 'Economizer'), opp(2, 'Beta Library', 'zoneSetpoints', 'setpoint', 'Zone setpoints'), opp(3, 'Beta Library', 'econ', 'seq', 'Economizer')];
        const rA = { id: 'ra', building: 'Alpha Library', phase: 1, qty: 3, item: 'Duct Temperature Sensors' };
        const rS = { id: 'rs', building: 'Alpha Library', phase: 2, seqKey: 'econ', qty: 2, item: 'Economizer' };
        const rU = { id: 'ru', building: 'Beta Library', phase: 2, qty: 5, item: 'Zone setpoints' };
        const rU2 = { id: 'ru2', building: 'Beta Library', phase: 2, qty: 7, item: 'Zone setpoints' };
        const rIo = { id: 'rio', building: 'Beta Library', phase: 1, ioOnly: true, qty: 4, item: 'Control points' };
        const rC = { id: 'rc', building: 'Alpha Library', phase: 1, qty: 2, item: 'Duct Temperature Sensors' };
        const rIoC = { id: 'rioc', building: 'Beta Library', phase: 1, ioOnly: true, qty: 3, item: 'Control points' };
        const rFdd = { id: 'rf', building: 'WebCTRL System', phase: 1, isFddAddon: true, qty: 1, item: 'Equipment fault reports' };
        const perTier = { recommended: [rA, rS, rU, rIo], compliance: [rC, rIoC], 'full-scope': [rA, rS, rU, rU2, rIo, rFdd] };
        const line = (o, rows) => ({ opp: o, item: o.lib + ': ' + o.issueShort, desc: '', qty: 1, devices: [], rows, progQty: 0, ioQty: 0, lineTotal: 100 });
        const detail = {
          recommended: { lines: [line(oppList[0], [rA, rS]), line(oppList[1], [rU])], included: [{ item: '4 control points not in the BAS point list (programming only)', qty: 4, lineTotal: 0, rows: [rIo] }] },
          compliance: { lines: [line(oppList[0], [rC])], included: [{ item: '3 control points not in the BAS point list (programming only)', qty: 3, lineTotal: 0, rows: [rIoC] }] },
          'full-scope': { lines: [line(oppList[0], [rA, rS]), line(oppList[1], [rU, rU2])], included: [{ item: '4 control points not in the BAS point list (programming only)', qty: 4, lineTotal: 0, rows: [rIo] }, { item: 'Equipment fault reports', qty: 1, lineTotal: 10, rows: [rFdd] }] },
        };
        window._a36OpportunityList = () => oppList;
        window._rptA36ProposalSummaryData = () => ({ perTier, tierTotals: {}, optionalCo2: {}, notNow: [], opps: oppList });
        window._rptA36TierCostData = () => ({ tiers: [], roomCo2: null, optionalCo2: {} });
        window._pricingGetEstimate = () => null;
        window._rptA36OppDetail = (sd, est, key) => detail[key];
        const d = { project: { id: 900455, name: 'Synthetic' }, portfolio: { totalBuildings: 2 }, buildings: [], _a36ShowSavings: false };
        const tokens = _rptA36WorkByTypeTokens(d);
        res.tokenKeys = tokens.map((t) => t.key);
        const typeTok = tokens.filter((t) => t.key === 'type')[0];
        const libTok = tokens.filter((t) => t.key === 'library')[0];
        const typeT = parseTable(_rptA36WorkPartHTML(typeTok, typeTok.rowsHtml, '', true));
        const libT = parseTable(_rptA36WorkPartHTML(libTok, libTok.rowsHtml, '', true));
        const sums = (t, first) => {
          const cols = t.heads.length; // the count columns (the last row of the header)
          const rows = t.body.filter((r) => r.kind === '');
          const total = t.body.filter((r) => r.kind === 'total')[0];
          const out = [];
          for (let c = 0; c < cols; c++) out.push({ rows: rows.reduce((s, r) => s + num(r.cells[first + c]), 0), total: num(total.cells[first + c]), head: t.heads[c] });
          return out;
        };
        res.typeHeads = typeT.heads;
        res.libHeads = libT.heads;
        res.typeSums = sums(typeT, 2);
        res.libSums = sums(libT, 1);
        res.typeNames = typeT.body.map((r) => r.cells[1]);
        res.libNames = libT.body.map((r) => r.cells[0]);
        res.typeText = typeT.body.map((r) => r.cells.join('|')).join('\n');
        res.totalRec = typeT.body.filter((r) => r.kind === 'total')[0].cells.join('|');
      } finally {
        window._rptA36ProposalSummaryData = real.sd;
        window._pricingGetEstimate = real.est;
        window._rptA36OppDetail = real.det;
        window._a36OpportunityList = real.list;
        window._rptA36TierCostData = real.tcd;
      }
      return res;
    });

    ok(out.names[0] === 'Spring Hill Branch' && out.names[1] === 'Spring Hill' && out.names[2] === 'Spring Hill Branch' && out.names[3] === 'Hillspring Branch', '6. "Springhill" prints as "Spring Hill", other names stay: ' + out.names.join(' / '));
    ok(JSON.stringify(out.tokenKeys) === '["type","library"]' || JSON.stringify(out.tokenKeys) === '["kind","type","library"]', '7. the scope tokens come in the order Devices by Kind, Work by Opportunity Type, Work by Library: ' + out.tokenKeys.join(','));
    ok(JSON.stringify(out.typeHeads) === JSON.stringify(['Devices', 'Sequences', 'Updates', 'Devices', 'Sequences', 'Devices', 'Sequences', 'Updates']), '2. Work by Opportunity Type: Recommended and Full Scope have Updates, Compliance has Devices and Sequences: ' + out.typeHeads.join(','));
    ok(JSON.stringify(out.libHeads) === JSON.stringify(['Devices', 'Sequences', 'Updates', 'Devices', 'Sequences', 'Devices', 'Sequences', 'Updates']), '2. Work by Library has the same columns: ' + out.libHeads.join(','));
    ok(out.typeSums.every((s) => s.rows === s.total), '2. every column of Work by Opportunity Type adds up to its Total: ' + JSON.stringify(out.typeSums));
    ok(out.libSums.every((s) => s.rows === s.total), '2. every column of Work by Library adds up to its Total: ' + JSON.stringify(out.libSums));
    ok(out.totalRec === '|Total|3|2|5|2|—|3|2|12', '2. Recommended 3 devices, 2 sequences, 5 updates; Compliance 2 devices; Full Scope 3, 2, 12: ' + out.totalRec);
    ok(out.typeNames.every((n) => !/BAS points|control points/i.test(n)) && out.typeNames.some((n) => /^Equipment fault reports \(1 report\)$/.test(n)), '2. no BAS points row; the fault report row says its unit in the Work cell: ' + out.typeNames.join(' / '));
    ok(!/\d+ (points?|reports?|updated|removed|enabled|checked|programs?)\b/.test(out.typeText.replace(/\(1 report\)/, '')), '2. no number cell holds a unit word: ' + out.typeText.replace(/\n/g, ' ; ').slice(0, 300));

    // ── 3, 4, 5, 7: the Itemized tables and the Order of Work ─────────────────────────────────────────────────────────────────
    const out2 = await page.evaluate(async () => {
      const PID = 900456;
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      const rows = [mk('a1', 'Alpha Library', 'ahu', 'AHU-A', { 'Supply Air Temp': '55.2 F' }), mk('b1', 'Beta Library', 'ahu', 'AHU-B', { 'Supply Air Temp': '55.2 F' })];
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: ['Alpha Library', 'Beta Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      const tot = (g, p1, p2) => ({ grand: g, phase1: p1, phase2: p2, method: 'workbook' });
      const row = (id, b, key, qty, total, extra) => Object.assign({ id: id, building: b, phase: 2, seqKey: key, oppKey: key, item: key, qty: qty, lineTotal: total }, extra || {});
      const io = (id, b, qty) => ({ id: id, building: b, phase: 1, ioOnly: true, qty: qty, item: 'Control point', lineTotal: 0 });
      const A = 'Alpha Library';
      const B = 'Beta Library';
      const base = [row('r1', A, 'k1', 2, 1000), row('r2', A, 'k2', 1, 500), row('r3', B, 'k3', 1, 250), row('r4', B, 'k4', 3, 750), io('i1', A, 2), io('i2', B, 3)];
      const opp = (key, b) => ({ key: key, bName: b, lib: b, label: 'Sequence ' + key, kind: 'seq', n: 1 });
      const item = (id, price, likely) => ({ rowIds: [id], price: price, hasData: true, years: price / likely, usd: { low: likely / 2, likely: likely, high: likely * 2 } });
      // Alone: A 400 + 300 = 700 (library value 600); B 200 + 100 = 300 (library value 300). Option total 900.
      const optEst = {
        display: { likely: 900, low: 400, high: 1800, years: 5 },
        total: { usd: { likely: 900 }, years: { likely: 5 } },
        items: [item('r1', 1000, 400), item('r2', 500, 300), item('r3', 250, 200), item('r4', 750, 100)],
      };
      const sd = {
        buildings: [], optional: {}, roomCo2: null, notNow: [], recommendedNone: false,
        perTier: { recommended: JSON.parse(JSON.stringify(base)), compliance: JSON.parse(JSON.stringify(base)), 'full-scope': JSON.parse(JSON.stringify(base)) },
        opps: [opp('k1', A), opp('k2', A), opp('k3', B), opp('k4', B)],
        tierTotals: { recommended: tot(2500, 1700, 800), compliance: tot(2500, 1700, 800), 'full-scope': tot(2500, 1700, 800) },
        baseline: { libraries: [{ building: A, label: '2025' }, { building: B, label: '2025' }] },
        option: { recommended: optEst, compliance: { display: { likely: 0, years: 0 } }, 'full-scope': optEst },
        optionalCo2: {},
      };
      const T = { annual: { total: 900 }, buildings: [{ building: A, total: 600 }, { building: B, total: 300 }] };
      const mkD = () => {
        const d = collectASHRAE36Data(PID, '2026-12-14', null);
        d._a36ProposalSummary = JSON.parse(JSON.stringify(sd));
        d._a36SavOptions = [{ key: 'recommended', name: 'Recommended', est: optEst, T: T }, { key: 'full-scope', name: 'Full Scope', est: optEst, T: T }];
        d._a36ShowSavings = true;
        delete d._a36TierCostCache;
        delete d._a36Scope;
        return d;
      };
      const strip = (h) => String(h).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      const parse = (pages) => {
        const host = document.createElement('div');
        host.innerHTML = pages.join('');
        return [...host.querySelectorAll('.rpt-page')].map((pg) => ({
          title: (pg.querySelector('div[style*="font-weight:700"]') || {}).textContent || '',
          rows: [...pg.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim())),
        }));
      };
      const res = {};
      const d = mkD();
      const pages = parse(rptPageASHRAE36ProposalPricing(1, d, { itemized: true }));
      res.titles = pages.map((p) => p.title);
      const tableOf = (label) => pages.filter((p) => p.title.indexOf('Itemized Measures, ' + label) >= 0).reduce((all, p) => all.concat(p.rows), []);
      const money = (s) => (/^-?\$[\d,]+$/.test(s) ? parseInt(s.replace(/[$,]/g, ''), 10) : null);
      const summarize = (label) => {
        const t = tableOf(label);
        const lines = t.filter((r) => r[0] !== '' && !/ subtotal$/.test(r[0]) && r[0] !== 'Option total' && r[0] !== 'Rounding');
        const subs = t.filter((r) => / subtotal$/.test(r[0]));
        const total = t.filter((r) => r[0] === 'Option total')[0];
        return { t, lines, subs, total };
      };
      const rec = summarize('Recommended');
      res.rec = {
        linePrice: rec.lines.reduce((s, r) => s + (money(r[3]) || 0), 0),
        lineSav: rec.lines.reduce((s, r) => s + (money(r[4]) || 0), 0),
        subs: rec.subs.map((r) => r.slice(0, 5)), // the label cell runs over two columns: [label, quantity, price, savings, payback]
        total: rec.total,
        bas: rec.t.filter((r) => /BAS point list/.test(r[1])),
        header: pages[0].rows.length,
        alphaSav: rec.lines.filter((r) => r[0] === A).reduce((s, r) => s + (money(r[4]) || 0), 0),
        betaSav: rec.lines.filter((r) => r[0] === B).reduce((s, r) => s + (money(r[4]) || 0), 0),
      };
      const comp = summarize('Compliance');
      res.comp = { total: comp.total, cols: comp.total.length, bas: comp.t.filter((r) => /BAS point list/.test(r[1])) };
      res.optionPrice = _rptA36TierCostData(d).tiers.map((t) => t.key + ':' + t.total).join(',');

      // 3. the Order of Work: two steps (check, plant) over the same lines; the step prices are the sums of the Itemized line prices.
      const lines = _rptA36ItemizedLines(d, 'recommended');
      res.lines = lines.lines.map((l) => ({ library: l.library, work: l.work, price: l.price, ids: l.rows.map((r) => r.id).join(',') }));
      const stub = { plan: window._rptA36RecommendedStepPlan, units: window._rptA36PhaseUnits };
      try {
        window._rptA36RecommendedStepPlan = () => ({ tl: {}, steps: [{ kind: 'check', groups: [] }, { kind: 'plant', groups: [] }], allRows: [], stepCount: 2 });
        window._rptA36PhaseUnits = (rs) => rs.map((r) => ({ rows: [r], building: r.building }));
        const dd = mkD();
        const order = _rptA36OrderOfWorkSteps(dd);
        res.order = order ? { prices: order.steps.map((s) => s.price), total: order.total.price } : null;
        res.orderSrc = String(_rptA36OrderOfWorkSteps);
      } finally {
        window._rptA36RecommendedStepPlan = stub.plan;
        window._rptA36PhaseUnits = stub.units;
      }
      return res;
    });

    ok(out2.titles.every((t) => !/\(\d+ of \d+\)/.test(t)) && out2.titles.some((t) => t === 'Cost Estimate: Itemized Measures, Recommended'), '5. the Itemized titles name the option only, no counter: ' + out2.titles.join(' | '));
    ok(out2.rec.total && /^\$[\d,]+$/.test(out2.rec.total[3]) && out2.rec.total[4] === '$900', '5. the Option total row holds the option price and the option savings: ' + JSON.stringify(out2.rec.total));
    ok(out2.comp.total && /^\$[\d,]+$/.test(out2.comp.total[3]) && out2.comp.cols === 4, '5. Compliance (no savings columns) has an Option total row with the option price: ' + JSON.stringify(out2.comp.total));
    ok(out2.rec.subs.length === 2 && out2.rec.subs[0][0] === 'Alpha Library subtotal' && out2.rec.subs[1][0] === 'Beta Library subtotal', '5. a subtotal row closes each library: ' + JSON.stringify(out2.rec.subs));
    ok(out2.rec.subs[0][3] === '$600' && out2.rec.subs[1][3] === '$300', '4. the library subtotal savings are the library values of Savings by Library ($600, $300, not the $700 and $300 of the lines alone): ' + JSON.stringify(out2.rec.subs));
    ok(out2.rec.alphaSav === 600 && out2.rec.betaSav === 300 && out2.rec.lineSav === 900, '4. the Savings of the lines add up to the library subtotals and to the option total $900: ' + out2.rec.alphaSav + ' + ' + out2.rec.betaSav + ' = ' + out2.rec.lineSav);
    ok(out2.rec.bas.length === 1 && out2.rec.bas[0][0] === 'All libraries' && out2.rec.bas[0][1] === 'BAS point list cleanup' && out2.rec.bas[0][2] === '5' && out2.rec.bas[0][3] === 'No charge', '5. the control points not in the BAS point list are ONE line "All libraries" with the total points (2 + 3) and "No charge": ' + JSON.stringify(out2.rec.bas));
    ok(out2.comp.bas.length === 1, '5. one BAS point line in Compliance as well: ' + JSON.stringify(out2.comp.bas));
    const stepSum = out2.order ? out2.order.prices.reduce((s, v) => s + v, 0) : -1;
    const planted = out2.lines.reduce((s, l) => s + (l.price > 0 ? Math.round(l.price) : 0), 0);
    ok(!!out2.order && stepSum === out2.order.total && stepSum >= planted, '3. the step prices add up to the option price (' + JSON.stringify(out2.order) + ', lines ' + planted + ')');
    ok(out2.order && out2.order.prices[1] === planted + (out2.order.total - planted) && out2.order.prices[0] === 0, '3. all the Itemized lines are in the plant step; the check step prices $0: ' + JSON.stringify(out2.order));
    ok(!/rowShares/.test(out2.orderSrc) && /_rptA36ItemizedLines/.test(out2.orderSrc), '3. the Order of Work reads the prices from _rptA36ItemizedLines (the one owner), not from its own share of the workbook');

    // ── 7. the order of the sections of the proposal ─────────────────────────────────────────────────────────────────────────
    const out3 = await page.evaluate(() => {
      const src = String(generateASHRAE36ProposalHTML);
      const at = (s) => src.indexOf(s);
      return { vision: at('_rptA36VisionBlocks'), order: at("_rptA36BlockToken(_orderHtml"), kind: at("_scopeToken('kind')"), measure: at('_savingsParts.measure'), pricing: at('rptPageASHRAE36ProposalPricing('), monthly: at('_savingsParts.monthly.length') };
    });
    ok(out3.vision > 0 && out3.vision < out3.order && out3.order < out3.kind && out3.kind < out3.measure && out3.measure < out3.pricing && out3.pricing < out3.monthly, '7. section order in generateASHRAE36ProposalHTML: Vision, Order of Work, Devices by Kind, Work by Type, Work by Library, Savings by Measure and Library, Itemized, Monthly: ' + JSON.stringify(out3));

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
