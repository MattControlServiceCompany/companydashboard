// tools/test-proposal-one-saving-2026-12-15.js - the Service Proposal shows ONE saving for each measure, and the Scope of Work tables come from the priced Full Scope rows
// (Manager 2026-12-15). SYNTHETIC values only, no client names; headless bundled Chromium, no network.
// Rules checked:
//   A. Each Itemized work row (Recommended and Full Scope) shows the value that Savings by Measure shows for the same measure (an override reads its "Override: ..." row);
//      the Full Scope "Demand control ventilation" row = the measure + the room CO2 sensors; the rows add up to the option total; the years column is the price over that saving;
//      the Order of Work step savings are the sums of the Itemized line savings and add up to the option total; the code has one function for the saving of a line (_rptSavLineValues).
//   B. Scope of Work: Hardware and Sensors = the kinds of Devices by Kind with the same counts (the sum is the Full Scope devices), then the controller points that need no new hardware
//      as "N points" (never counted as devices); BAS Sequence Programming = every sequence of the priced Full Scope rows with its count (the sum is the Full Scope sequences);
//      every Purpose cell is 6 words or fewer.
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
      const recItems = [item('r1', A, 'Economizer', 400), item('r2', A, 'Zone setpoints', 300), item('r3', B, 'Economizer', 200), item('r4', A, 'Demand control ventilation', 100)];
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
      const Trec = { annual: { total: 900 }, buildings: [], measures: [{ label: 'Economizer', total: 540 }, { label: 'Zone setpoints', total: 270 }, { label: 'Demand control ventilation', total: 90 }] };
      const Tfull = { annual: { total: 1140 }, buildings: [], measures: [{ label: 'Economizer', total: 540 }, { label: 'Zone setpoints', total: 270 }, { label: 'Demand control ventilation', total: 90 }, { label: 'Room CO2 sensors: occupancy-based ventilation (3 rooms)', total: 240 }] };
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
      const tableOf = (label) => (itemized.filter((p) => p.title.indexOf('Itemized Measures, ' + label) === 0)[0] || { rows: [] }).rows;
      const workRows = (label) => tableOf(label).filter((r) => r.length > 1 && r[1] !== 'Option total' && !/BAS point list/.test(r[1]));
      res.rec = workRows('Recommended').map((r) => ({ work: r[1], price: money(r[4]), sav: money(r[5]), years: r[6] }));
      res.full = workRows('Full Scope').map((r) => ({ work: r[1], price: money(r[4]), sav: money(r[5]), years: r[6] }));
      res.recTotal = (tableOf('Recommended').filter((r) => r[1] === 'Option total')[0] || [])[5];
      res.fullTotal = (tableOf('Full Scope').filter((r) => r[1] === 'Option total')[0] || [])[5];
      res.lineSav = { recommended: _rptA36ItemizedLines(d, 'recommended').lines.map((l) => l.savings), 'full-scope': _rptA36ItemizedLines(d, 'full-scope').lines.map((l) => l.savings) };
      res.lineSrc = String(_rptA36ItemizedLines);
      res.tableSrc = String(rptPageASHRAE36ProposalPricing);
      res.orderSrc = String(_rptA36OrderOfWorkSteps);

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
          zone: lines.filter((l) => l.work === 'Zone setpoints').reduce((s, l) => s + (l.savings || 0), 0),
          plant: lines.filter((l) => l.work !== 'Zone setpoints').reduce((s, l) => s + (l.savings || 0), 0),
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

      // B. the Scope of Work tables
      const hw = (id, key, label, qty, extra) => Object.assign({ id: id, building: A, phase: 1, qty: qty, _pointKey: key, deviceLabel: label, item: label, lineTotal: 100 }, extra || {});
      const scopeFull = [
        hw('h1', 'mat', 'Duct Temperature Sensors', 8),
        hw('h2', 'discFlow', 'Zone Controllers', 10),
        hw('h3', 'co2_zone_standalone', 'Carbon Dioxide Sensors in Rooms', 192),
        hw('h4', 'raDampCmd', 'Outdoor/Return Air Damper Actuators', 15, { ioOnly: true, lineTotal: 0 }),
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
    ok(rowOf(out.rec, 'Economizer').sav === out.byMeasure['Economizer'].rec && rowOf(out.rec, 'Zone setpoints').sav === out.byMeasure['Zone setpoints'].rec && rowOf(out.rec, 'Demand control ventilation').sav === out.byMeasure['Demand control ventilation'].rec, 'A. Recommended: each Itemized row shows the value of Savings by Measure: ' + JSON.stringify(out.rec));
    ok(rowOf(out.full, 'Economizer').sav === out.byMeasure['Economizer'].full && rowOf(out.full, 'Zone setpoints').sav === out.byMeasure['Zone setpoints'].full, 'A. Full Scope: Economizer and Zone setpoints show the value of Savings by Measure: ' + JSON.stringify(out.full));
    ok(rowOf(out.full, 'Demand control ventilation').sav === out.byMeasure['Demand control ventilation'].full + out.byMeasure['Room CO2 sensors'].full, 'A. Full Scope: the Demand control ventilation row = the measure + the room CO2 sensors (' + out.byMeasure['Demand control ventilation'].full + ' + ' + out.byMeasure['Room CO2 sensors'].full + '): ' + JSON.stringify(rowOf(out.full, 'Demand control ventilation')));
    ok(out.rec.reduce((s, r) => s + (r.sav || 0), 0) === 900 && out.recTotal === '$900', 'A. the Recommended rows add up to the option total $900: ' + out.recTotal);
    ok(out.full.reduce((s, r) => s + (r.sav || 0), 0) === 1140 && out.fullTotal === '$1,140', 'A. the Full Scope rows add up to the option total $1,140: ' + out.fullTotal);
    ok(out.rec.concat(out.full).every((r) => (r.sav > 0 && r.price > 0 ? r.years === (r.price / r.sav).toFixed(1) : true)), 'A. the years of a row = its price over its saving (one decimal): ' + JSON.stringify(out.rec.concat(out.full).map((r) => [r.price, r.sav, r.years])));
    ok(out.lineSav.recommended.reduce((s, v) => s + (v || 0), 0) === 900 && out.lineSav['full-scope'].reduce((s, v) => s + (v || 0), 0) === 1140, 'A. the line savings of _rptA36ItemizedLines add up to the option totals: ' + JSON.stringify(out.lineSav));
    ok(out.order && out.order.filter((s) => s.kind === 'zone')[0].savings === out.expectStep.zone && out.order.filter((s) => s.kind === 'plant')[0].savings === out.expectStep.plant, 'A. the Order of Work step savings = the sum of the Itemized line savings of the step: ' + JSON.stringify(out.order) + ' vs ' + JSON.stringify(out.expectStep));
    ok(out.order && out.order.reduce((s, x) => s + (x.savings || 0), 0) === out.orderTotal && out.orderTotal === 900, 'A. the Order of Work steps add up to the option saving $900: ' + out.orderTotal);
    ok(/_rptSavLineValues/.test(out.lineSrc) && !/_pricingLineSavings\(/.test(out.lineSrc + out.tableSrc + out.orderSrc) && !/_rptSavLibraryColumn|_rptSavShares/.test(out.tableSrc + out.orderSrc), 'A. one function gives the saving of a line (_rptSavLineValues); the Itemized builder and the Order of Work only read line.savings');

    // ── C ──
    const fl = out.fold.full;
    ok(fl.length === 2 && fl[0].work === 'Supply air temperature reset' && fl[1].work === 'Minimum outdoor air' && fl[0].typeNo === fl[1].typeNo, 'C. Full Scope: the folded program is its own line under the root line: ' + JSON.stringify(fl));
    ok(fl.length === 2 && fl[0].qty === 3 && fl[1].qty === 3 && fl[0].rows === 'd1,t1' && fl[1].rows === 'm1', 'C. the root line holds its own rows only (quantity 3), the folded line its own (quantity 3): ' + JSON.stringify(fl));
    ok(fl.length === 2 && fl[0].price + fl[1].price === 1200 && fl[1].price === 300, 'C. the two prices add up to the old line price 1,200 (shared by the hourly price of the rows): ' + JSON.stringify(fl.map((l) => l.price)));
    ok(out.fold.rec.length === 1 && out.fold.rec[0].work === 'Minimum outdoor air' && out.fold.rec[0].rows === 'm1', 'C. Recommended (no root rows) prints the same line: ' + JSON.stringify(out.fold.rec));
    ok(out.fold.nameRule === 'Minimum outdoor air|' && /_rptA36FoldedWorkName/.test(out.fold.src), 'C. one rule names the folded program (_rptA36FoldedWorkName), used by the line builder and by the Itemized lines: ' + out.fold.nameRule);

    // ── B ──
    ok(out.scopeTitles.length === 3 && /Scope of Work: Hardware and Sensors/.test(out.scopeTitles[0]) && /Scope of Work: BAS Sequence Programming/.test(out.scopeTitles[1]) && /Scope of Work: Controller Points/.test(out.scopeTitles[2]), 'B. three Scope of Work tables: Hardware and Sensors, BAS Sequence Programming, Controller Points: ' + JSON.stringify(out.scopeTitles.map((t) => t.replace(/<[^>]+>/g, ''))));
    const num = (s) => parseInt(String(s).replace(/,/g, ''), 10) || 0;
    const devRows = out.hardware.filter((r) => /devices?$/.test(r[1]) && r[0] !== 'Total devices');
    const pointRows = out.points.filter((r) => /points?$/.test(r[1]));
    ok(devRows.reduce((s, r) => s + num(r[1]), 0) === out.counts.sensors && out.counts.sensors === 210, 'B. the device rows add up to the Full Scope devices (210): ' + JSON.stringify(devRows.map((r) => r.slice(0, 2))));
    const kindRowsFull = out.kindFull.filter((c) => c.length === 4 && c[0] !== 'Total devices');
    ok(devRows.length === kindRowsFull.length && devRows.every((r) => kindRowsFull.some((k) => k[0] === r[0] && num(k[3]) === num(r[1]))), 'B. every device row has the name and the Full Scope count of its Devices by Kind row: ' + JSON.stringify(kindRowsFull.map((k) => [k[0], k[3]])));
    ok(out.hardware.some((r) => r[0] === 'Total devices' && num(r[1]) === out.counts.sensors) && out.facts.devices === out.counts.sensors, 'B. the Total devices row is the count of _a36CountRows: ' + out.counts.sensors);
    ok(pointRows.length === 2 && pointRows.some((r) => num(r[1]) === 15) && pointRows.some((r) => num(r[1]) === 12) && !out.points.some((r) => /setpoint|^Total/i.test(r[0])) && out.pointHeads.join('|') === 'Point|Scope|Purpose' && !out.hardware.some((r) => /points?$/.test(r[1])), 'B. the controller points are rows of "N points" (15 and 12) in their own table Point | Scope | Purpose, with no total row, never in the Hardware table; the setpoint points are not listed: ' + JSON.stringify(out.points));
    const seqRows = out.sequences.filter((r) => /sequences?$/.test(r[1]) && !/^Total /.test(r[0]));
    ok(seqRows.reduce((s, r) => s + num(r[1]), 0) === out.counts.sequences && out.counts.sequences === out.facts.sequences && out.counts.sequences === 212, 'B. the sequence rows add up to the Full Scope sequences (212, the Sequences column of Work by Opportunity Type): ' + JSON.stringify(seqRows.map((r) => r.slice(0, 2))));
    ok(seqRows.some((r) => r[0] === 'Demand control ventilation' && num(r[1]) === 196) && out.sequences.some((r) => r[0] === 'Total sequences' && num(r[1]) === 212), 'B. the air handler and zone terminal work of one name is one row (196); the Total sequences row is 212');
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
