// tools/test-proposal-one-saving-2026-12-15.js - the Service Proposal shows ONE saving for each measure, and the Scope of Work tables come from the priced Full Scope rows
// (Manager 2026-12-15). SYNTHETIC values only, no client names; headless bundled Chromium, no network.
// Rules checked:
//   A. Each Itemized work row (Recommended and Full Scope) shows the value that Savings by Measure shows for the same measure (an override reads its "Override: ..." row);
//      the Full Scope "Demand control ventilation" row = the measure + the room CO2 sensors; the rows add up to the option total; the years column is the price over that saving;
//      the Order of Work step savings are the sums of the Itemized line savings and add up to the option total; the code has one function for the saving of a line (_rptSavLineValues).
//   B. Scope of Work: Hardware and Sensors = the kinds of Devices by Kind with the same counts (the sum is the Full Scope devices), then the controller points that need no new hardware
//      as "N points" (never counted as devices); BAS Sequence Programming = every sequence of the priced Full Scope rows with its count (the sum is the Full Scope sequences);
//      every Purpose cell is 6 words or fewer.
//   C. A folded program (the minimum outdoor air under the supply air temperature reset) is a line of its own in every option.
//   E. (round 5, 2026-12-15) one alignment rule (money right, every other value centered, _rptA36CellAlign); Full Scope shows at least the largest value of a measure in Recommended or
//      Compliance (_rptSavMeasureColumns); a line with no estimate prints a dash and is listed under Other work (_rptSavLineClaims); disabled economizers use the economizer item;
//      folded programs follow their root in the membership rule.
//   D. (round 4, 2026-12-15) Compliance = the missing Guideline 36 devices + the programming of the sequence each device serves (the pairing rule of the Recommended units,
//      _pricingPairHwSeq), taken from the same priced catalog rows as Full Scope; Compliance has savings and a payback from the one path (_rptSavLineValues, Savings by Measure,
//      Savings by Library, Monthly Savings); no "$0" / "None" special case; every cost, saving and payback header reads "Estimated ...".
// Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-one-saving-2026-12-15.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('proposal-one-saving');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _rptA36TypeWorkModel === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const out = await page.evaluate(async () => {
      const PID = 900462;
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      const eq = [mk('a1', 'Alpha Library', 'ahu', 'AHU-A', { 'Supply Air Temp': '55.2 F' }), mk('b1', 'Beta Library', 'ahu', 'AHU-B', { 'Supply Air Temp': '55.2 F' })];
      await sset('en_eqmatrix_' + PID, { rows: eq, importedAt: null, buildings: ['Alpha Library', 'Beta Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      const A = 'Alpha Library';
      const B = 'Beta Library';
      const res = {};
      const tot = (g, p1, p2) => ({ grand: g, phase1: p1, phase2: p2, method: 'workbook' });
      const seqRow = (id, b, key, qty, total, extra) => Object.assign({ id: id, building: b, phase: 2, seqKey: key, oppKey: key, item: key, qty: qty, lineTotal: total }, extra || {});
      const opp = (key, b) => ({ key: key, bName: b, lib: b, label: 'Sequence ' + key, kind: 'seq', n: 1 });
      const item = (id, b, label, likely, extra) => Object.assign({ rowIds: [id], building: b, label: label, price: 100, claimed: true, exempt: false, hasData: true, usd: { likely: likely } }, extra || {});

      // One library pair. Alone, the items of Recommended add up to 1000; the option has 900 (the overlap), and the measures hold 540 + 270 + 90.
      const recRows = [seqRow('r1', A, 'ahu_economizer', 2, 1000), seqRow('r2', A, 'zoneSetpoints', 1, 500), seqRow('r3', B, 'ahu_economizer', 1, 250), seqRow('r4', A, 'demandCtrl', 3, 750)];
      const fullRows = recRows.concat([seqRow('r5', A, 'vav_dcv', 4, 400)]);
      const opps = [opp('ahu_economizer', A), opp('zoneSetpoints', A), opp('ahu_economizer', B), opp('demandCtrl', A), opp('vav_dcv', A)];
      const recItems = [item('r1', A, 'Economizer', 400), item('r2', A, 'Zone setpoints differ from standard', 300), item('r3', B, 'Economizer', 200), item('r4', A, 'Demand control ventilation', 100)];
      const fullItems = recItems.concat([item('r5', A, 'Demand control ventilation', 250, { key: 'vav_dcv', exempt: true, claimed: false })]);
      const recEst = { display: { likely: 900, years: 5 }, total: { usd: { likely: 900 }, years: { likely: 5 } }, items: recItems, co2: [] };
      const fullEst = { display: { likely: 1140, years: 5 }, total: { usd: { likely: 1140 }, years: { likely: 5 } }, items: fullItems, co2: [{ building: A, hasData: true, usd: { likely: 250 } }] };
      const sd = {
        buildings: [], optional: {}, roomCo2: null, notNow: [], recommendedNone: false,
        perTier: { recommended: JSON.parse(JSON.stringify(recRows)), compliance: [], 'full-scope': JSON.parse(JSON.stringify(fullRows)) },
        opps: opps,
        tierTotals: { recommended: tot(2500, 1700, 800), compliance: tot(0, 0, 0), 'full-scope': tot(3000, 2000, 1000) },
        baseline: { libraries: [{ building: A, label: '2025' }, { building: B, label: '2025' }] },
        option: { recommended: recEst, compliance: { display: { likely: 0, years: 0 } }, 'full-scope': fullEst },
        optionalCo2: {},
      };
      const Trec = { annual: { total: 900 }, buildings: [], measures: [{ label: 'Economizer', total: 540 }, { label: 'Zone setpoints differ from standard', total: 270 }, { label: 'Demand control ventilation', total: 90 }] };
      const Tfull = { annual: { total: 1140 }, buildings: [], measures: [{ label: 'Economizer', total: 540 }, { label: 'Zone setpoints differ from standard', total: 270 }, { label: 'Demand control ventilation', total: 90 }, { label: 'Room CO2 sensors: occupancy-based ventilation (3 rooms)', total: 240 }] };
      const mkD = () => {
        const d = collectASHRAE36Data(PID, '2026-12-15', null);
        d._a36ProposalSummary = JSON.parse(JSON.stringify(sd));
        d._a36SavOptions = [{ key: 'recommended', name: 'Recommended', est: recEst, T: Trec }, { key: 'full-scope', name: 'Full Scope', est: fullEst, T: Tfull }];
        d._a36ShowSavings = true;
        delete d._a36TierCostCache;
        delete d._a36Scope;
        return d;
      };
      const parseToken = (tok) => {
        const host = document.createElement('div');
        host.innerHTML = _rptA36WorkPartHTML(tok, tok.rowsHtml, '', true);
        return {
          title: (host.querySelector('div') || {}).textContent || '',
          rows: [...host.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim())),
        };
      };
      const money = (s) => (/^-?\$[\d,]+$/.test(s) ? parseInt(s.replace(/[$,]/g, ''), 10) : null);

      // A. the Itemized tables against Savings by Measure
      const d = mkD();
      const measureTok = parseToken(_rptSavMeasureToken(_rptSavOptions(d, d._a36ProposalSummary)));
      const byMeasure = {};
      measureTok.rows.forEach((r) => {
        byMeasure[r[0]] = { rec: money(r[1]), full: money(r[2]) };
      });
      res.byMeasure = byMeasure;
      const itemized = parseToken0(rptPageASHRAE36ProposalPricing(1, d, { itemized: true, tokens: true }));
      function parseToken0(tokens) {
        return tokens.map(parseToken);
      }
      const tableOf = (label) => (itemized.filter((p) => p.title.indexOf('Cost and Savings by Measure, ' + label) === 0)[0] || { rows: [] }).rows;
      const workRows = (label) => tableOf(label).filter((r) => r.length > 1 && r[0] !== 'Option total' && !/BAS point list/.test(r[0]));
      res.rec = workRows('Recommended').map((r) => ({ work: r[0], price: money(r[3]), sav: money(r[4]), years: r[5] }));
      res.full = workRows('Full Scope').map((r) => ({ work: r[0], price: money(r[3]), sav: money(r[4]), years: r[5] }));
      res.recTotal = (tableOf('Recommended').filter((r) => r[0] === 'Option total')[0] || [])[4];
      res.fullTotal = (tableOf('Full Scope').filter((r) => r[0] === 'Option total')[0] || [])[4];
      res.lineSav = { recommended: _rptA36ItemizedLines(d, 'recommended').lines.map((l) => l.savings), 'full-scope': _rptA36ItemizedLines(d, 'full-scope').lines.map((l) => l.savings) };
      res.lineSrc = String(_rptA36ItemizedLines);
      res.tableSrc = String(rptPageASHRAE36ProposalPricing);
      res.orderSrc = String(_rptA36OrderOfWorkSteps);
      res.valuesSrc = String(_rptSavLineValues);
      res.byLibrarySrc = String(_rptSavLineValuesByLibrary);
      res.appendixSrc = String(_rptA36AppendixRows) + String(_rptA36AppendixLineEntries) + String(_rptA36AppendixTableParts) + String(_rptA36AppendixPages);

      // the Order of Work: steps over the same lines, their savings are the sums of the line savings
      const stub = { plan: window._rptA36RecommendedStepPlan, units: window._rptA36PhaseUnits, kind: window._rptA36OrderKind };
      try {
        window._rptA36OrderKind = (key) => (key === 'zoneSetpoints' ? 'zone' : key === 'check' ? 'check' : 'plant');
        window._rptA36RecommendedStepPlan = () => ({ tl: {}, steps: ['check', 'plant', 'zone'].map((k) => ({ kind: k, groups: [] })), allRows: [], stepCount: 3 });
        window._rptA36PhaseUnits = (rs) => rs.map((r) => ({ rows: [r], building: r.building }));
        const dd = mkD();
        const order = _rptA36OrderOfWorkSteps(dd);
        const lines = _rptA36ItemizedLines(dd, 'recommended').lines;
        res.order = order ? order.steps.map((s) => ({ kind: s.kind, savings: s.savings })) : null;
        res.orderTotal = order ? order.total.savings : null;
        res.expectStep = {
          zone: lines.filter((l) => l.work === 'Zone setpoints differ from standard').reduce((s, l) => s + (l.savings || 0), 0),
          plant: lines.filter((l) => l.work !== 'Zone setpoints differ from standard').reduce((s, l) => s + (l.savings || 0), 0),
        };
      } finally {
        window._rptA36RecommendedStepPlan = stub.plan;
        window._rptA36PhaseUnits = stub.units;
        window._rptA36OrderKind = stub.kind;
      }

      // C. a folded program (the minimum outdoor air under the supply air temperature reset) is a line of its own in every option (Manager 2026-12-15)
      const realList = window._a36OpportunityList;
      try {
        const satOpp = { n: 1, lib: A, bName: A, key: 'ahu_sat_reset', kind: 'seq', issueShort: 'Supply air temperature reset', foldedKeys: ['ahu_min_oa'], affected: [], groupLabel: 'Group', units: 1, effect: 'x' };
        window._a36OpportunityList = () => [satOpp];
        const dev = { id: 'd1', building: A, phase: 1, qty: 3, item: 'Discharge Air Temperature Sensors', deviceLabel: 'Discharge Air Temperature Sensors', _pointKey: 'sat', oppKey: 'ahu_sat_reset', lineTotal: 300 };
        const satRow = seqRow('t1', A, 'ahu_sat_reset', 3, 600);
        const minRow = seqRow('m1', A, 'ahu_min_oa', 3, 300);
        const foldD = collectASHRAE36Data(PID, '2026-12-15', null);
        foldD._a36ProposalSummary = {
          buildings: [], optional: {}, roomCo2: null, notNow: [], recommendedNone: false,
          perTier: { recommended: [JSON.parse(JSON.stringify(minRow))], compliance: [JSON.parse(JSON.stringify(dev))], 'full-scope': [dev, satRow, minRow].map((r) => JSON.parse(JSON.stringify(r))) },
          opps: [satOpp], tierTotals: { recommended: tot(300, 0, 300), compliance: tot(300, 300, 0), 'full-scope': tot(1200, 300, 900) }, baseline: { libraries: [] }, option: {}, optionalCo2: {},
        };
        foldD._a36ShowSavings = false;
        const fullLines = _rptA36ItemizedLines(foldD, 'full-scope').lines;
        const recLines = _rptA36ItemizedLines(foldD, 'recommended').lines;
        res.fold = {
          full: fullLines.map((l) => ({ work: l.work, qty: l.qty, price: l.price, rows: l.rows.map((r) => r.id).join(','), typeNo: l.typeNo })),
          rec: recLines.map((l) => ({ work: l.work, qty: l.qty, price: l.price, rows: l.rows.map((r) => r.id).join(',') })),
          nameRule: typeof _rptA36FoldedWorkName === 'function' ? _rptA36FoldedWorkName(satOpp, [minRow]) + '|' + _rptA36FoldedWorkName(satOpp, [satRow]) : null,
          src: String(_rptA36ItemizedLines) + String(_rptA36OppDetail),
        };
      } finally {
        window._a36OpportunityList = realList;
      }

      // D1. the real pricing rows of a synthetic project: Compliance holds the devices and the sequences they serve (same rows as Full Scope)
      {
        const PID2 = 900464;
        projects.push({ id: PID2, name: 'Synthetic Library District Two', client: 'Synthetic Library District Two', type: 'K-12', start: '2025-01-01' });
        const eq2 = [mk('c1', A, 'ahu', 'AHU-A', { 'Supply Air Temp': '55.2 F' }), mk('c2', A, 'ahu', 'AHU-B', { 'Supply Air Temp': '55.2 F', 'Supply Fan Status': 'On' })];
        await sset('en_eqmatrix_' + PID2, { rows: eq2, importedAt: null, buildings: [A] });
        await sset('en_audit_' + PID2, { findings: [], edits: {}, evidence: {} });
        const catRows = buildCatalogRows(PID2);
        const compRows = _pricingComplianceRowsAll(PID2);
        const fullRows = _pricingFullScopeRowsAll(PID2);
        const fullById = {};
        fullRows.forEach((r) => { fullById[r._baseId] = r; });
        res.comp = {
          hwCat: catRows.filter((r) => r.phase === 1).map((r) => r.id),
          hwComp: compRows.filter((r) => r.phase === 1).map((r) => r.id),
          seqComp: compRows.filter((r) => r.phase === 2).map((r) => (r.seqKey + ':' + r._hwGroup)),
          seqCatReady: catRows.filter((r) => r.phase === 2 && r._hwGroup === 'ready').map((r) => r.seqKey),
          sameAsFull: compRows.filter((r) => r.phase === 2).every((r) => fullById[r.id] && fullById[r.id].lineTotal === r.lineTotal && fullById[r.id].qty === r.qty),
          src: String(_pricingComplianceRowsAll),
          textSrc: String(_pricingOptionEstimateText) + String(_pricingOptionTopLineText),
        };
      }

      // D2. a Compliance option with a saving: the report tables
      {
        const devC = { id: 'c1', building: A, phase: 1, qty: 2, item: 'Duct Static Pressure Sensors', deviceLabel: 'Duct Static Pressure Sensors', _pointKey: 'dsp', lineTotal: 200 };
        const compRows2 = [devC, seqRow('c2', A, 'ahu_economizer', 2, 600)];
        const compItems = [item('c2', A, 'Economizer', 200, { rowIds: ['c2', 'c1'] })];
        const compEst = { display: { likely: 200, years: 4 }, total: { usd: { likely: 200 }, years: { likely: 4 } }, items: compItems, co2: [] };
        const Tcomp = { annual: { total: 200 }, buildings: [], measures: [{ label: 'Economizer', total: 200 }] };
        const dC = mkD();
        dC._a36ProposalSummary.perTier.compliance = JSON.parse(JSON.stringify(compRows2));
        dC._a36ProposalSummary.tierTotals.compliance = tot(800, 200, 600);
        dC._a36ProposalSummary.option.compliance = compEst;
        dC._a36SavOptions = [dC._a36SavOptions[0], { key: 'compliance', name: 'Compliance', est: compEst, T: Tcomp }, dC._a36SavOptions[1]];
        delete dC._a36TierCostCache;
        const itC = parseToken0(rptPageASHRAE36ProposalPricing(1, dC, { itemized: true, tokens: true }));
        const compTable = itC.filter((p) => p.title.indexOf('Cost and Savings by Measure, Compliance') === 0)[0] || { rows: [] };
        const compMeasure = parseToken(_rptSavMeasureToken(_rptSavOptions(dC, dC._a36ProposalSummary)));
        const host = document.createElement('div');
        host.innerHTML = _rptA36CostSummaryHTML(dC, '');
        const csRows = [...host.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim()));
        const heads = (tok) => tok.headers.slice();
        res.compD = {
          itemRows: compTable.rows,
          measureRows: compMeasure.rows,
          measureHeads: heads(_rptSavMeasureToken(_rptSavOptions(dC, dC._a36ProposalSummary))),
          costRows: csRows,
          costHeads: [...host.querySelectorAll('thead th')].map((c) => c.textContent.trim()),
          lineSav: _rptA36ItemizedLines(dC, 'compliance').lines.map((l) => l.savings),
          itemizedHeads: [...new Set(itC.map((p) => p.title))].length,
          itemHeadCells: (() => { const t = rptPageASHRAE36ProposalPricing(1, dC, { itemized: true, tokens: true })[1]; return t.headers.slice(); })(),
          monthlyHeads: (() => { try { return _rptSavMonthlyToken({ key: 'compliance', name: 'Compliance', est: compEst, T: { annual: { total: 200 }, buildings: [{ building: A, kwh12: new Array(12).fill(1), therms12: new Array(12).fill(0), usd12: new Array(12).fill(1) }], measures: [], total: new Array(12).fill(1) } }, { libraries: [{ building: A, label: '2025', kwh: new Array(12).fill(10), therms: new Array(12).fill(1), cost: new Array(12).fill(5) }] })[0].rowsHtml.map((r) => r.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().split(' ')[0]); } catch (e) { return 'ERR ' + e.message; } })(),
          costSrc: String(_rptA36CostSummaryHTML) + String(_rptA36CostSummaryHTML),
          lineSrc: String(_rptA36ItemizedLines),
          tableSrc: String(rptPageASHRAE36ProposalPricing),
          consts: [_RPT_A36_HEAD_COST, _RPT_A36_HEAD_SAVINGS, _RPT_A36_HEAD_YEARS],
          libHeads: _rptSavLibraryToken([{ key: 'compliance', name: 'Compliance', est: compEst, T: { annual: { total: 200 }, buildings: [{ building: A, total: 200, kwh12: new Array(12).fill(1), therms12: new Array(12).fill(0), usd12: new Array(12).fill(1) }], measures: [], total: new Array(12).fill(1) } }], { libraries: [{ building: A, label: '2025', kwh: new Array(12).fill(10), therms: new Array(12).fill(1), cost: new Array(12).fill(5) }] }, dC).headers,
        };
      }

      // E. round 5
      {
        const row = _rptA36Row(['Text', '5', '$1,250', '\u2014', '3.0', '$0'], { right: [1, 2, 3, 4, 5] });
        const host = document.createElement('div');
        host.innerHTML = '<table><tbody>' + row + '</tbody></table>';
        const aligns = [...host.querySelectorAll('td')].map((c) => c.style.textAlign);
        const meas = (key, total, list) => ({ key: key, name: key, T: { annual: { total: total }, measures: list.map((x) => ({ label: x[0], total: x[1] })) } });
        const mc = _rptSavMeasureColumns([meas('recommended', 100, [['Alpha measure', 100]]), meas('compliance', 200, [['Alpha measure', 150], ['Beta measure', 50]]), meas('full-scope', 400, [['Alpha measure', 120], ['Beta measure', 60], ['Gamma measure', 80]])]);
        const at = (name) => mc.labels.indexOf(name);
        const claimsD = collectASHRAE36Data(PID, '2026-12-15', null);
        const lines = [{ rows: [{ id: 'x1' }] }, { rows: [{ id: 'x2' }] }];
        const est = { total: { usd: { likely: 50 } }, items: [{ rowIds: ['x1'], hasData: true, usd: { likely: 50 } }, { rowIds: ['x2'], hasData: false }], co2: [] };
        res.round5 = {
          aligns: aligns,
          measCols: mc.columns,
          measAt: ['Alpha measure', 'Beta measure', 'Gamma measure'].map(at),
          claims: _rptSavLineClaims({ option: { x: est } }, 'x', lines),
          noOption: _rptSavLineClaims({ option: {} }, 'x', lines),
          reasons: _rptSavLineReasons({ option: { x: Object.assign({}, est, { items: [est.items[0], Object.assign({ reason: 'No billed demand.' }, est.items[1])] }) } }, 'x', lines),
          reasonsNoOption: _rptSavLineReasons({ option: {} }, 'x', lines),
          dashCells: _rptA36ItemizedSavingsCells(null),
          src: String(_pricingOptionSavingsEstimateUncached) + '\n' + String(_pricingApplyEstimateMembership) + '\n' + String(buildOpportunityLaborRows),
          itemSrc: String(rptPageASHRAE36ProposalPricing) + String(_rptA36OrderOfWorkSteps) + String(_rptA36ItemizedLines),
          libSrc: String(_rptSavLibraryToken),
          overrideNames: ['supply air temperature', 'duct static pressure', 'hot water differential pressure', 'chilled water differential pressure', 'hot water supply'].map((p) => _rptA36MeasureShortName('Remove the manual override on the ' + p + ' setpoint')),
        };
      }

      // B. the Scope of Work tables
      const hw = (id, key, label, qty, extra) => Object.assign({ id: id, building: A, phase: 1, qty: qty, _pointKey: key, deviceLabel: label, item: label, lineTotal: 100 }, extra || {});
      const scopeFull = [
        hw('h1', 'mat', 'Duct Temperature Sensors', 8),
        hw('h2', 'discFlow', 'Zone Controllers', 10),
        hw('h3', 'co2_zone_standalone', 'Carbon Dioxide Sensors in Rooms', 192),
        hw('h4', 'oaDampCmd', 'Outdoor/Return Air Damper Actuators', 15, { ioOnly: true, lineTotal: 0 }),
        hw('h5', 'termFanStatus', 'Terminal Fan Status', 12, { ioOnly: true, lineTotal: 0 }),
        hw('h6', 'coolSP', 'Cool Setpoint', 7, { ioOnly: true, lineTotal: 0 }),
        hw('h7', 'fdd', 'Equipment Fault Reports', 1, { isFddAddon: true }),
        seqRow('s1', A, 'ahu_economizer', 7, 100),
        seqRow('s2', A, 'ahu_sat_reset', 9, 100),
        seqRow('s3', A, 'demandCtrl', 4, 100),
        seqRow('s4', B, 'vav_dcv', 192, 100),
        { id: 'u1', building: A, phase: 2, qty: 202, item: 'Terminal Unit Program Upgrade', lineTotal: 100 },
      ];
      const scopeD = collectASHRAE36Data(PID, '2026-12-15', null);
      scopeD._a36ProposalSummary = { buildings: [], optional: {}, roomCo2: null, notNow: [], recommendedNone: false, perTier: { recommended: [scopeFull[0], scopeFull[7]], compliance: [], 'full-scope': JSON.parse(JSON.stringify(scopeFull)) }, opps: [], tierTotals: {}, optionalCo2: {} };
      scopeD._a36ShowSavings = false;
      const tokens = _rptA36ScopeOfWorkBlocks(scopeD);
      const cells = (tok) => {
        const host = document.createElement('div');
        host.innerHTML = '<table><tbody>' + tok.rowsHtml.join('') + '</tbody></table>';
        return [...host.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim()));
      };
      res.scopeTitles = tokens.map((t) => t.head(''));
      res.hardware = cells(tokens[0]);
      res.sequences = cells(tokens[1]);
      res.points = tokens[2] ? cells(tokens[2]) : [];
      res.pointHeads = tokens[2] ? tokens[2].headers : [];
      res.counts = _a36CountRows(_rptA36TierRowsOn(scopeD, 'full-scope'));
      res.kindFull = _rptA36DevicesByKindRows(scopeD).map((r) => [...new DOMParser().parseFromString('<table><tbody>' + r + '</tbody></table>', 'text/html').querySelectorAll('td')].map((c) => c.textContent.trim()));
      res.facts = { sequences: _rptA36TierScopeFacts(scopeD, 'full-scope').sequences, devices: _rptA36TierScopeFacts(scopeD, 'full-scope').devices };
      const words = (s) => String(s).split(/\s+/).filter(Boolean).length;
      res.purposeWords = [].concat(
        Object.keys(A36_SCOPE_PURPOSE_DEVICE).map((k) => words(A36_SCOPE_PURPOSE_DEVICE[k])),
        Object.keys(A36_SCOPE_POINT_PLAIN).map((k) => words(A36_SCOPE_POINT_PLAIN[k].purpose)),
        Object.keys(A36_SCOPE_PURPOSE_SEQUENCE).map((k) => words(A36_SCOPE_PURPOSE_SEQUENCE[k])),
        [words(A36_SCOPE_PURPOSE_FALLBACK)],
      );
      res.printedPurposeWords = res.hardware.concat(res.sequences, res.points).filter((r) => r.length === 3 && !/^Total /.test(r[0])).map((r) => words(r[2]));
      res.seqKeysWithoutPurpose = Object.keys(A36_SCOPE_PROGRAM).filter((k) => typeof EM_SEQUENCE_DEFS !== 'undefined' && EM_SEQUENCE_DEFS.some((s) => s.key === k) && !A36_SCOPE_PURPOSE_SEQUENCE[k]);
      return res;
    });

    // ── A ──
    const rowOf = (list, name) => list.filter((r) => r.work === name)[0] || {};
    ok(out.byMeasure['Economizer'] && out.byMeasure['Economizer'].rec === 540 && out.byMeasure['Room CO2 sensors'] && out.byMeasure['Room CO2 sensors'].full === 240, 'A. the Savings by Measure table of the fixture: ' + JSON.stringify(out.byMeasure));
    ok(rowOf(out.rec, 'Economizer').sav === out.byMeasure['Economizer'].rec && rowOf(out.rec, 'Zone setpoints differ from standard').sav === out.byMeasure['Zone setpoints differ from standard'].rec && rowOf(out.rec, 'Occupancy-based ventilation (air handling units)').sav === out.byMeasure['Demand control ventilation'].rec, 'A. Recommended: each Itemized row shows the value of Savings by Measure: ' + JSON.stringify(out.rec));
    ok(rowOf(out.full, 'Economizer').sav === out.byMeasure['Economizer'].full && rowOf(out.full, 'Zone setpoints differ from standard').sav === out.byMeasure['Zone setpoints differ from standard'].full, 'A. Full Scope: Economizer and Zone setpoints show the value of Savings by Measure: ' + JSON.stringify(out.full));
    ok(rowOf(out.full, 'Occupancy-based ventilation (air handling units)').sav === out.byMeasure['Demand control ventilation'].full && rowOf(out.full, 'Occupancy-based ventilation (zone terminals)').sav === out.byMeasure['Room CO2 sensors'].full, 'A. Full Scope: the air handler row = its measure and the zone terminal row = the room CO2 sensors measure (two kinds of work, Matt 2026-12-15): ' + JSON.stringify(out.full));
    ok(out.rec.reduce((s, r) => s + (r.sav || 0), 0) === 900 && out.recTotal === '$900', 'A. the Recommended rows add up to the option total $900: ' + out.recTotal);
    ok(out.full.reduce((s, r) => s + (r.sav || 0), 0) === 1140 && out.fullTotal === '$1,140', 'A. the Full Scope rows add up to the option total $1,140: ' + out.fullTotal);
    ok(out.rec.concat(out.full).every((r) => (r.sav > 0 && r.price > 0 ? r.years === (r.price / r.sav).toFixed(1) : true)), 'A. the years of a row = its price over its saving (one decimal): ' + JSON.stringify(out.rec.concat(out.full).map((r) => [r.price, r.sav, r.years])));
    ok(out.lineSav.recommended.reduce((s, v) => s + (v || 0), 0) === 900 && out.lineSav['full-scope'].reduce((s, v) => s + (v || 0), 0) === 1140, 'A. the line savings of _rptA36ItemizedLines add up to the option totals: ' + JSON.stringify(out.lineSav));
    ok(out.order && out.order.filter((s) => s.kind === 'zone')[0].savings === out.expectStep.zone && out.order.filter((s) => s.kind === 'plant')[0].savings === out.expectStep.plant, 'A. the Order of Work step savings = the sum of the Itemized line savings of the step: ' + JSON.stringify(out.order) + ' vs ' + JSON.stringify(out.expectStep));
    ok(out.order && out.order.reduce((s, x) => s + (x.savings || 0), 0) === out.orderTotal && out.orderTotal === 900, 'A. the Order of Work steps add up to the option saving $900: ' + out.orderTotal);
    ok(/_rptSavLineValues/.test(out.lineSrc) && !/_pricingLineSavings\(/.test(out.lineSrc + out.tableSrc + out.orderSrc) && !/_rptSavLibraryColumn|_rptSavShares/.test(out.tableSrc + out.orderSrc) && /_rptSavLibraryColumn/.test(out.valuesSrc + out.byLibrarySrc) && !/_rptSavLibraryColumn/.test(out.appendixSrc), 'A. one function gives the saving of a line (_rptSavLineValues, fitted to the measure values and to the library values of _rptSavLibraryColumn); the Itemized builder, the appendix and the Order of Work only read line.savings');

    // ── C ──
    const fl = out.fold.full;
    ok(fl.length === 2 && fl[0].work === 'Supply air temperature reset' && fl[1].work === 'Minimum outdoor air' && fl[0].typeNo === fl[1].typeNo, 'C. Full Scope: the folded program is its own line under the root line: ' + JSON.stringify(fl));
    ok(fl.length === 2 && fl[0].qty === 3 && fl[1].qty === 3 && fl[0].rows === 'd1,t1' && fl[1].rows === 'm1', 'C. the root line holds its own rows only (quantity 3), the folded line its own (quantity 3): ' + JSON.stringify(fl));
    ok(fl.length === 2 && fl[0].price + fl[1].price === 1200 && fl[1].price === 300, 'C. the two prices add up to the old line price 1,200 (shared by the hourly price of the rows): ' + JSON.stringify(fl.map((l) => l.price)));
    ok(out.fold.rec.length === 1 && out.fold.rec[0].work === 'Minimum outdoor air' && out.fold.rec[0].rows === 'm1', 'C. Recommended (no root rows) prints the same line: ' + JSON.stringify(out.fold.rec));
    ok(out.fold.nameRule === 'Minimum outdoor air|' && /_rptA36FoldedWorkName/.test(out.fold.src), 'C. one rule names the folded program (_rptA36FoldedWorkName), used by the line builder and by the Itemized lines: ' + out.fold.nameRule);

    // ── D ──
    const D = out.comp;
    ok(D.hwComp.length === D.hwCat.length && D.hwCat.every((id) => D.hwComp.indexOf(id) >= 0), 'D. Compliance keeps every missing device (' + D.hwCat.length + ' device rows)');
    ok(['ahu_dsp_reset:gap', 'ahu_economizer:gap', 'ahu_min_oa:gap', 'demandCtrl:gap'].every((k) => D.seqComp.indexOf(k) >= 0), 'D. Compliance holds the sequence each device serves (duct static pressure sensor -> duct static pressure reset, mixed and outdoor air sensors -> economizer, damper actuator -> minimum outdoor air, return air CO2 sensor -> demand control ventilation): ' + JSON.stringify(D.seqComp));
    ok(D.seqCatReady.length > 0 && D.seqCatReady.every((k) => D.seqComp.every((s) => s.indexOf(k + ':ready') < 0)), 'D. a sequence whose devices exist already (ready group) is not in Compliance: ' + JSON.stringify(D.seqCatReady));
    ok(D.sameAsFull, 'D. each Compliance sequence row is the same priced row as the Full Scope row of the same id (same quantity and price)');
    ok(/_pricingPairHwSeq/.test(D.src), 'D. the pairing rule is the one of the Recommended units (_pricingPairHwSeq)');
    ok(!/No energy savings claimed/.test(D.textSrc), 'D. the Cost Estimate texts have no Compliance "no energy savings" special case');
    const cd = out.compD;
    const cItem = cd.itemRows.filter((r) => r[0] === 'Economizer')[0] || [];
    ok(cd.itemRows.some((r) => r[0] === 'Duct static pressure sensors' && r[4] === '\u2014' && r[5] === '\u2014'), 'D. a device line with no estimate prints a dash for savings and payback (Manager 2026-12-15): ' + JSON.stringify(cd.itemRows));
    ok(cItem.length === 6 && cItem[4] === '$200' && cItem[5] === (600 / 200).toFixed(1) && cd.itemRows.some((r) => r[0] === 'Option total' && r[4] === '$200'), 'D. Itemized Compliance has the savings and payback columns: ' + JSON.stringify(cd.itemRows));
    ok(cd.measureHeads.join('|') === 'Measure|Recommended|Compliance|Full Scope' && cd.measureRows.some((r) => r[0] === 'Economizer' && r[2] === '$200'), 'D. Savings by Measure has a Compliance column: ' + JSON.stringify(cd.measureHeads));
    const cCost = cd.costRows.filter((r) => r[0] === 'Compliance')[0] || [];
    ok(cCost.length === 5 && cCost[3] === '$200' && cCost[4] === '4.0', 'D. the Cost Summary row of Compliance has its estimated savings and payback: ' + JSON.stringify(cCost));
    ok(cd.lineSav.reduce((s, v) => s + (v || 0), 0) === 200, 'D. the Compliance line savings come from _rptSavLineValues and add up to the option saving: ' + JSON.stringify(cd.lineSav));
    ok(!/'None'|'\$0'/.test(cd.costSrc) && !/'compliance'/.test(cd.lineSrc.replace(/key === 'compliance'/g, '')) && !/c\.key !== 'compliance'/.test(cd.tableSrc), 'D. no "$0" / "None" Compliance special case remains in the Cost Summary, the line builder or the Itemized tables');
    ok(cd.consts.join('|') === 'Estimated cost ($)|Estimated savings ($/yr)|Estimated payback (years)' && cd.costHeads.join('|') === 'Option|Includes|' + cd.consts.join('|'), 'D. the Cost Summary headers are Estimated cost, Estimated savings, Estimated payback: ' + cd.costHeads.join('|'));
    ok(cd.itemHeadCells.join('|') === 'Work|Libraries|Quantity|' + cd.consts.join('|'), 'D. the Itemized headers are the same three: ' + cd.itemHeadCells.join('|'));
    ok(cd.libHeads.indexOf('Estimated savings ($/yr)') >= 0 && Array.isArray(cd.monthlyHeads) && cd.monthlyHeads.indexOf('Estimated') >= 0, 'D. Savings by Library and Monthly Savings read the Estimated savings headers: ' + JSON.stringify(cd.libHeads) + ' / ' + JSON.stringify(cd.monthlyHeads));

    // ── E ──
    const E = out.round5;
    ok(E.aligns.join('|') === 'left|center|right|center|center|right', 'E. one alignment rule: money right (a $0 cost too), every other value (count, dash, years) centered, text left: ' + E.aligns.join('|'));
    const [aA, bA, gA] = E.measAt;
    ok(E.measCols[2][aA] >= E.measCols[1][aA] && E.measCols[2][aA] >= E.measCols[0][aA] && E.measCols[2][bA] >= E.measCols[1][bA], 'E. Full Scope shows at least the largest value of a measure in Recommended or Compliance: ' + JSON.stringify(E.measCols));
    ok(E.measCols.every((col, i) => col.reduce((s, v) => s + (v || 0), 0) === [100, 200, 400][i]), 'E. every column still adds up to the option total');
    ok(E.claims && E.claims[0] === true && E.claims[1] === false && E.noOption === null, 'E. _rptSavLineClaims: a line with an estimate is true, a line with none is false, an option with no estimate gives null: ' + JSON.stringify(E.claims));
    ok(E.dashCells.savings === '\u2014' && E.dashCells.years === '\u2014', 'E. a line with no estimate prints a dash for savings and payback, never $0');
    ok(/econDisabledQty/.test(E.src) && /ahu_economizer/.test(E.src) && /foldedKeysOf/.test(E.src), 'E. the disabled economizers are an economizer item (msEconomizer, key ahu_economizer) and the membership rule removes folded programs with their root');
    ok(/noClaim/.test(E.itemSrc), 'E. the Itemized tables and the Order of Work read line.noClaim');
    ok(E.reasons && E.reasons[0] === null && E.reasons[1] === 'No billed demand.' && E.reasonsNoOption === null, 'E. _rptSavLineReasons: the stored reason of a line with no estimate (Other work text), null for a line with an estimate and for an option with no estimate: ' + JSON.stringify(E.reasons));
    ok(/noClaimReason/.test(E.itemSrc), 'E. the Itemized table prints the reason of a line with no estimate under Other work');
    // F. round 6 (2026-12-15): one row for each measure; no two lines of one name; Savings by Library dash; demand limiting owner
    ok(E.overrideNames.join('|') === 'Manual override|Manual override|Manual override|Manual override|Manual override', 'F. an override is the Audit type 7, Manual override, never part of the sequence it frees (Matt 2026-12-15): ' + E.overrideNames.join('|'));
    ok(/'Sequence disabled'/.test(E.itemSrc), 'F. every disabled sequence is the Audit type 8, "Sequence disabled" (Matt 2026-12-15)');
    ok(/noSaving/.test(E.libSrc) && !/_fmtUSD\(c\.usd\[r\]\)\)/.test(E.libSrc.replace(/noSaving \? _RPT_A36_DASH : _fmtUSD\(c\.usd\[r\]\)/, '')), 'F. Savings by Library: a library with work and no saving shows a dash in the savings and percent columns');

    // ── B ──
    ok(out.scopeTitles.length === 3 && /Scope of Work: Hardware and Sensors/.test(out.scopeTitles[0]) && /Scope of Work: BAS Sequence Programming/.test(out.scopeTitles[1]) && /Scope of Work: Controller Points/.test(out.scopeTitles[2]), 'B. three Scope of Work tables: Hardware and Sensors, BAS Sequence Programming, Controller Points: ' + JSON.stringify(out.scopeTitles.map((t) => t.replace(/<[^>]+>/g, ''))));
    const num = (s) => parseInt(String(s).replace(/,/g, ''), 10) || 0;
    const devRows = out.hardware.filter((r) => /devices?$/.test(r[1]) && r[0] !== 'Total devices');
    const pointRows = out.points.filter((r) => /points?$/.test(r[1]));
    ok(devRows.reduce((s, r) => s + num(r[1]), 0) === out.counts.sensors && out.counts.sensors === 210, 'B. the device rows add up to the Full Scope devices (210): ' + JSON.stringify(devRows.map((r) => r.slice(0, 2))));
    const kindRowsFull = out.kindFull.filter((c) => c.length === 4 && c[0] !== 'Total devices');
    ok(devRows.length === kindRowsFull.length && devRows.every((r) => kindRowsFull.some((k) => k[0] === r[0] && num(k[3]) === num(r[1]))), 'B. every device row has the name and the Full Scope count of its Devices by Kind row: ' + JSON.stringify(kindRowsFull.map((k) => [k[0], k[3]])));
    ok(out.hardware.some((r) => r[0] === 'Total devices' && num(r[1]) === out.counts.sensors) && out.facts.devices === out.counts.sensors, 'B. the Total devices row is the count of _a36CountRows: ' + out.counts.sensors);
    ok(pointRows.length === 1 && pointRows.some((r) => num(r[1]) === 15) && !out.points.some((r) => /terminal fan status/i.test(r[0])) && !out.points.some((r) => /setpoint|^Total/i.test(r[0])) && out.pointHeads.join('|') === 'Point|Scope|Purpose' && !out.hardware.some((r) => /points?$/.test(r[1])), 'B. the controller points are rows of "N points" (15; the 12 terminal fan status points are on the unproven list, never a $0 point of the scope, Matt 2026-12-15) in their own table Point | Scope | Purpose, with no total row, never in the Hardware table; the setpoint points are not listed: ' + JSON.stringify(out.points));
    const seqRows = out.sequences.filter((r) => /sequences?$/.test(r[1]) && !/^Total /.test(r[0]));
    ok(seqRows.reduce((s, r) => s + num(r[1]), 0) === out.counts.sequences && out.counts.sequences === out.facts.sequences && out.counts.sequences === 212, 'B. the sequence rows add up to the Full Scope sequences (212, the Sequences column of Work by Opportunity Type): ' + JSON.stringify(seqRows.map((r) => r.slice(0, 2))));
    ok(seqRows.some((r) => r[0] === 'Occupancy-based ventilation (zone terminals)' && num(r[1]) === 192) && seqRows.some((r) => r[0] === 'Occupancy-based ventilation (air handling units)' && num(r[1]) === 4) && out.sequences.some((r) => r[0] === 'Total sequences' && num(r[1]) === 212), 'B. the air handler and the zone terminal work are two rows (4 and 192); the Total sequences row is 212');
    ok(out.printedPurposeWords.length > 0 && out.printedPurposeWords.every((n) => n >= 1 && n <= 6) && out.purposeWords.every((n) => n >= 1 && n <= 6), 'B. every Purpose cell is 6 words or fewer: ' + JSON.stringify(out.printedPurposeWords));
    ok(out.seqKeysWithoutPurpose.length === 0, 'B. every sequence of EM_SEQUENCE_DEFS has a Purpose: missing ' + JSON.stringify(out.seqKeysWithoutPurpose));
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
