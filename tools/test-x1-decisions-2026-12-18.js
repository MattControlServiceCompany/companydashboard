// tools/test-x1-decisions-2026-12-18.js - decision C-2026-12-17-1 (Matt 2026-12-18). SYNTHETIC values only, headless bundled Chromium, no network.
//   1. A monitoring-only zone unit (no cooling and no heating setpoint point) stays in the unit inventory and is in NO opportunity of any type;
//      the building page states the count once ("N zone units are monitoring only: the building automation system has no cooling or heating setpoint for them.").
//   2. A reported deficiency (out-of-range sensor) gets one "Sensor check (labor only)" line in every option: 1 hour for each sensor at the project rate, no part cost,
//      mapped to the opportunity type the Audit uses. The label says check (no "repair", no "replace").
//   3. The optional "Sensor replacement, if the check finds it failed (optional)" lines are in no option total; a sensor with no catalog price is listed in the price check.
//   4. The lighting schedule opportunity has a labor line: SCHEDULE_HOURS_EACH (0.5 h) for each lighting unit.
//   5. The outdoor and return air damper actuator rows map to the Audit opportunity damperPositionControl (the Audit alias _a36DetGapKey).
//   6. The pass memo of collectASHRAE36Data: one build in one pass, the shared object is not changed by the readers, a write during the pass is not kept.
//   7. The Service Proposal dialog lists every item with no price and keeps Generate off; with every item priced or off, the Proposal text has no "Price needed", "$0" or "TBD".
// Run: CH_TMP_ROOT=<scratch> node tools/test-x1-decisions-2026-12-18.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('x1-decisions');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _a36DetContext === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const out = await page.evaluate(async () => {
      const PID = 900471;
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      const A = 'Alpha Library';
      const B = 'Beta Library';
      const rows = [
        mk('a1', A, 'ahu', 'AHU-A', { 'Supply Air Temp': '55.2 F' }),
        mk('b1', B, 'vav', 'VAV-MON-1', { 'Zone Temp': '72 F' }),
        mk('b2', B, 'vav', 'VAV-MON-2', { 'Zone Temp': '72 F' }),
        mk('b3', B, 'vav', 'VAV-OK-1', { 'Zone Temp': '72 F', 'Zone Cooling Setpoint': '74 F', 'Zone Heating Setpoint': '70 F' }),
      ];
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: [A, B] });
      const def = (id, building, equipment, issue) => ({ id, deficiency: true, building, equipment, issue, status: '', notes: '' });
      await sset('en_audit_' + PID, {
        findings: [
          def('d1', A, 'AHU-A', 'Carbon Dioxide sensor reads 0.0, a value outside the possible range.'),
          def('d2', B, 'VAV-OK-1', 'Discharge Airflow sensor reads -9.25, a value outside the normal range.'),
        ],
        edits: {},
        evidence: {},
      });
      // a price catalog for the parts of the two sensors (list prices; the contract price is COST_CONTRACT_PCT of list)
      const catalog = {};
      ['N1-DCD10-D-BB-LED-A', 'OF253A-E2'].forEach((s) => (catalog[s] = { list: 1000, net: 600 }));
      await sset('en_pricing_catalog', catalog);
      const res = {};
      const rate = _pricingGetConfig().hourlyRate || COST_LABOR_RATE_DEFAULT;
      res.rate = rate;
      const collect = () => {
        const d = collectASHRAE36Data(PID, '2026-12-18', null);
        delete d._a36AuditCtx;
        delete d._a36CatalogRowsCache;
        return d;
      };

      // ---- 1. monitoring-only units ----
      const d = collect();
      const model = _a36DetContext(d).model;
      const libB = model.libs.find((l) => _a36DisplayName(l.b) === B);
      res.monCounted = libB.monitoringOnly.slice().sort();
      res.monGroupUnits = libB.groups.reduce((n, g) => n + g.units.filter((u) => /MON/.test(u.name)).length, 0); // the units stay in the inventory groups
      res.monInOpp = model.findings.filter((f) => (f.kind === 'sensor' || f.kind === 'seq') && (f.affected || []).some((n) => /MON/.test(n))).map((f) => f.key);
      res.factText = _a36DetMonitoringFact(2);
      res.fact1 = _a36DetMonitoringFact(1);
      res.fact0 = _a36DetMonitoringFact(0);
      const textOf = (h) => new DOMParser().parseFromString('<div>' + h + '</div>', 'text/html').body.textContent.replace(/\s+/g, ' ');
      const countOf = (t) => (t.match(/zone units? (is|are) monitoring only: the building automation system has no cooling or heating setpoint for (it|them)\./g) || []).length;
      const detText = textOf(generateASHRAE36AuditHTML(collect(), { cover: true, executive: true, detailed: true })); // the Detailed Audit Report: the System Overview of the library
      const simpleText = textOf(generateASHRAE36AuditHTML(collect(), { cover: true, executive: true, building: true })); // the Simple report: the building page
      res.factOnPage = /2 zone units are monitoring only: the building automation system has no cooling or heating setpoint for them\./.test(detText) && /2 zone units are monitoring only: the building automation system has no cooling or heating setpoint for them\./.test(simpleText);
      res.factCount = countOf(detText);
      res.factCountSimple = countOf(simpleText);

      // ---- 2. the sensor check ----
      const checks = buildSensorCheckRows(PID);
      res.checks = checks.map((r) => ({ b: r.building, item: r.item, qty: r.qty, hrs: r.hrsPerUnit, total: r.lineTotal, parts: r.partsLineTotal === undefined ? null : r.partsLineTotal, label: r.oppLabel }));
      const oppList = _a36OpportunityList(collect());
      res.checkMap = checks.map((r) => { const o = _pricingRowOpportunity(r, oppList.filter((x) => x.bName === r.building)); return o ? o.label : null; });
      const tierIds = {};
      ['compliance', 'recommended', 'full-scope'].forEach((t) => {
        tierIds[t] = _pricingTierRowsSplit(PID, t).base.filter((r) => r.isSensorCheck).length;
      });
      res.checkInTier = tierIds;
      res.checkTypes = checks.map((r) => r.type);

      // ---- 3. the optional replacement ----
      const est = _pricingGetEstimate(PID);
      const repl = _pricingOptionalSensorReplacement(PID, est);
      res.repl = repl.rows.map((r) => ({ item: r.item, key: r._pointKey, sku: r.sku, total: r.lineTotal, priceNeeded: r.priceNeeded, parts: r.partsLineTotal }));
      const built = _pricingBuildTierTotals(PID, est);
      res.replInTier = Object.keys(built.perTier).reduce((n, t) => n + built.perTier[t].filter((r) => r.isSensorReplacement || /^opt_sensrep_/.test(r.id)).length, 0);
      res.replGrand = repl.totals && repl.totals.grand;
      res.optionalExposed = !!_pricingComputeSummaryData(PID, est).optionalSensorReplacement;

      // ---- 4. the lighting schedule line (the opportunity list is stubbed; the row builder is the real one) ----
      const realList = window._a36OpportunityList;
      window._a36OpportunityList = () => [{ bName: A, lib: A, key: 'lightingSchedule', kind: 'schedule', label: 'No schedule on lighting units', units: 4, affected: ['L1', 'L2', 'L3', 'L4'], missingKeys: [] }];
      try {
        res.light = buildOpportunityLaborRows(PID).filter((r) => r.oppKey === 'lightingSchedule').map((r) => ({ qty: r.qty, hrs: r.hrsPerUnit, total: r.lineTotal }));
        res.lightConst = SCHEDULE_HOURS_EACH;
      } finally {
        window._a36OpportunityList = realList;
      }

      // ---- 5. the damper mapping ----
      const O = (key, kind) => ({ bName: 'Lib', lib: 'Lib', key, kind, label: key, units: 1, affected: [], missingKeys: [] });
      const dampKey = (pk) => { const o = _pricingRowOpportunity({ id: 'hw_x_' + pk + '__io__ahu_1', phase: 1, _pointKey: pk, building: 'Lib' }, [O('damperPositionControl', 'sensor')]); return o ? o.key : null; };
      res.damper = { oa: dampKey('oaDampCmd'), ra: dampKey('raDampCmd') };
      res.damperAlias = _a36DetGapKey({}, 'oaDampCmd', {});

      // ---- 6. the pass memo ----
      const realBuild = window.collectASHRAE36DataBuild;
      let builds = 0;
      window.collectASHRAE36DataBuild = function () { builds++; return realBuild.apply(this, arguments); };
      const snap = (o) => JSON.stringify(o, (k, v) => (k === '_a36AuditCtx' || k === '_a36CatalogRowsCache' ? undefined : v));
      try {
        builds = 0;
        const memo = {};
        a36WithCollectMemo(PID, () => {
          const a = collectASHRAE36Data(PID, '2026-12-18', null);
          const a2 = collectASHRAE36Data(PID, '2026-12-18', null);
          memo.same = a === a2;
          memo.buildsOnePass = builds;
          const before = snap(a);
          _pricingBuildTierTotals(PID, _pricingGetEstimate(PID)); // readers inside the pass
          _pricingOptionalSensorReplacement(PID, _pricingGetEstimate(PID));
          memo.unchanged = snap(a) === before;
          const buildsBeforeWrite = builds;
          DB.set('x1_decisions_memo_probe', { n: Date.now() }); // a write during the pass
          const b = collectASHRAE36Data(PID, '2026-12-18', null);
          memo.writeNotKept = b !== a && builds > buildsBeforeWrite;
        });
        builds = 0;
        collectASHRAE36Data(PID, '2026-12-18', null);
        collectASHRAE36Data(PID, '2026-12-18', null);
        memo.outsidePass = builds; // no memo outside a pass: two builds
        res.memo = memo;
      } finally {
        window.collectASHRAE36DataBuild = realBuild;
      }

      // ---- 7. the price check ----
      const modalOpen = async (type) => {
        document.getElementById('loginScreen') && document.getElementById('loginScreen').remove();
        openASHRAE36ReportModal(PID, type);
        await new Promise((r) => setTimeout(r, 1200));
        return { disabled: document.getElementById('a36GenerateBtn').disabled, summary: (document.getElementById('a36PriceCheckSummary') || {}).textContent || '', list: (document.getElementById('a36PriceCheckList') || {}).textContent || '' };
      };
      const unpricedNow = _pricingUnpricedItems(PID);
      res.unpricedBefore = unpricedNow.map((i) => i.item + '|' + i.building);
      res.dialogBefore = await modalOpen('proposal');
      // a sensor with no catalog price is in the list, never printed: remove the catalog price of the discharge airflow part
      const cat2 = JSON.parse(JSON.stringify(catalog));
      delete cat2['OF253A-E2'];
      await sset('en_pricing_catalog', cat2);
      res.replNoPrice = _pricingOptionalSensorReplacement(PID, _pricingGetEstimate(PID)).rows.filter((r) => r._pointKey === 'discFlow').map((r) => ({ total: r.lineTotal, needed: r.priceNeeded }));
      res.unpricedNoCat = _pricingUnpricedItems(PID).filter((i) => /(Sensor|Zone controller) replacement/.test(i.item)).length;
      await sset('en_pricing_catalog', catalog);
      // turn off every item with no price (the user's other way out), then generate
      const est2 = _pricingGetEstimate(PID);
      _pricingUnpricedItems(PID).forEach((i) => (est2.rowToggles[i.id] = false));
      _pricingSetEstimate(PID, est2);
      res.dialogAfter = await modalOpen('proposal');
      res.unpricedAfter = _pricingUnpricedItems(PID).length;
      // any phase: a labor row (phase 2) and a hardware row (phase 1) with no price are both pending rows of the totals; only the phase 1 row counts in pendingPriceCount
      const synth = [
        { id: 'syn_p1', phase: 1, qty: 1, sku: 'NOT-IN-CATALOG', lineTotal: null, item: 'Synthetic part', building: 'B' },
        { id: 'syn_p2', phase: 2, qty: 1, lineTotal: null, item: 'Synthetic labor', building: 'B' },
        { id: 'syn_ok', phase: 2, qty: 1, lineTotal: 170, item: 'Synthetic priced labor', building: 'B' },
      ];
      const synTot = _pricingComputeTotals(synth, { rowToggles: {}, manualPrices: {} }, PID);
      res.anyPhase = { ids: synTot.pendingRows.map((r) => r.id), count: synTot.pendingPriceCount };
      // no catalog imported: one item, Generate off
      await sset('en_pricing_catalog', {});
      res.noCatItems = _pricingUnpricedItems(PID).map((i) => i.item);
      res.noCatDialog = await modalOpen('proposal');
      await sset('en_pricing_catalog', catalog);
      const dd = collectASHRAE36Data(PID, '2026-12-18', null);
      const sections = {};
      (ASHRAE36_SECTIONS.proposal || []).forEach((s) => { if (s.key !== 'proposalItemizedOnly' && s.key !== 'proposalScopeOnly') sections[s.key] = true; });
      const ph = generateASHRAE36ProposalHTML(dd, sections);
      const pt = new DOMParser().parseFromString('<div>' + ph + '</div>', 'text/html').body.textContent.replace(/\s+/g, ' ');
      res.proposalLen = pt.length;
      res.bad = { priceNeeded: /price needed/i.test(pt), zero: /\$0(?![\d,.])/.test(pt), tbd: /\bTBD\b/.test(pt), noCharge: /no charge/i.test(pt) };
      res.optRowOnPage = /Optional sensor replacement/.test(pt);
      const costData = _rptA36TierCostData(dd);
      const apRows = _rptA36AppendixReplacementRows(dd);
      const apText = _rptA36AppendixPages(1, dd).map((h) => new DOMParser().parseFromString('<div>' + h + '</div>', 'text/html').body.textContent.replace(/\s+/g, ' ')).join(' ');
      res.replProposal = {
        price: costData.optionalRepl && costData.optionalRepl.price,
        itemSum: apRows ? apRows.items.reduce((n, i) => n + i.price, 0) : null,
        itemCount: apRows ? apRows.items.length : 0,
        summaryRow: /Optional sensor replacement\s*(\d+ sensors?(, \d+ zone controllers?)?|\d+ zone controllers?), if a check finds one failed\s*\$[\d,]+/.test(pt), // the parts priced are named (Manager 2026-12-18)
        appendixTitle: /Itemized List, Optional sensor replacement/.test(apText),
        appendixBad: /price needed|\bTBD\b|\$0(?![\d,.])/i.test(apText),
      };
      return res;
    });

    ok(errs.length === 0, 'no page errors: ' + errs.join(' | '));
    // 1
    ok(JSON.stringify(out.monCounted) === '["VAV-MON-1","VAV-MON-2"]' && out.monGroupUnits === 2, '1: the two monitoring-only units stay in the unit inventory and are counted once by the building fact (' + out.monCounted.join(',') + ', ' + out.monGroupUnits + ' in groups)');
    ok(out.monInOpp.length === 0, '1: a monitoring-only unit is in no sensor or sequence opportunity (' + out.monInOpp.join(',') + ')');
    ok(out.factText === '2 zone units are monitoring only: the building automation system has no cooling or heating setpoint for them.' && out.fact1 === '1 zone unit is monitoring only: the building automation system has no cooling or heating setpoint for it.' && out.fact0 === '', '1: the fact line states the count: ' + out.factText);
    ok(out.factOnPage && out.factCount === 1 && out.factCountSimple === 1, '1: the Audit Report states the fact once per library: Detailed System Overview (' + out.factCount + '), Simple building page (' + out.factCountSimple + ')');
    // 2
    ok(out.checks.length === 2 && out.checks.every((r) => r.qty === 1 && r.hrs === 1 && r.total === out.rate && r.parts === null), '2: two sensor check lines, 1 hour each at $' + out.rate + '/h, no part cost');
    ok(out.checks.every((r) => /^Sensor check \(labor only\)$/.test(r.item) && !/repair|replace/i.test(r.item)), '2: the label says check only: ' + (out.checks[0] && out.checks[0].item));
    ok(out.checkMap.length === 2 && out.checkMap.every((l, i) => l && l === out.checks[i].label), '2: each check line maps to the Audit opportunity of its own issue text');
    ok(out.checkInTier.compliance === 2 && out.checkInTier.recommended === 2 && out.checkInTier['full-scope'] === 2, '2: the check is in every option: ' + JSON.stringify(out.checkInTier));
    // 3
    ok(out.repl.length === 2 && out.repl.every((r) => /optional/.test(r.item) && (r.key === 'discFlow' || r.key === 'primaryFlow' ? /^Zone controller replacement \(built-in airflow sensor\), if the check finds it failed/ : /^Sensor replacement, if the check finds it failed/).test(r.item) && r.total > 0 && !r.priceNeeded), '3: the optional replacement lines are priced from the catalog and say optional (' + out.repl.map((r) => r.key + ' $' + r.total).join(', ') + ')');
    ok(out.replInTier === 0 && out.optionalExposed, '3: the replacement lines are in no option total');
    ok(out.replNoPrice.length === 1 && out.replNoPrice[0].total === null && out.replNoPrice[0].needed === true && out.unpricedNoCat >= 1, '3: a sensor with no catalog price is flagged, never $0, and is in the price check list');
    // 4
    ok(out.light.length === 1 && out.light[0].qty === 4 && out.light[0].hrs === out.lightConst && out.lightConst === 0.5 && out.light[0].total === 4 * 0.5 * out.rate, '4: the lighting schedule line is 0.5 h for each of 4 units: ' + JSON.stringify(out.light));
    // 5
    ok(out.damper.oa === 'damperPositionControl' && out.damper.ra === 'damperPositionControl' && out.damperAlias === 'damperPositionControl', '5: the outdoor and return air damper rows map to damperPositionControl: ' + JSON.stringify(out.damper));
    // 6
    ok(out.memo.same && out.memo.buildsOnePass === 1, '6: one pass builds the audit data once (' + out.memo.buildsOnePass + ')');
    ok(out.memo.unchanged, '6: the readers do not change the shared object');
    ok(out.memo.writeNotKept, '6: a write during the pass is not kept');
    ok(out.memo.outsidePass === 2, '6: outside a pass every read builds (' + out.memo.outsidePass + ')');
    // 7
    ok(out.dialogBefore.disabled === true && /no price/.test(out.dialogBefore.summary) && out.unpricedBefore.length > 0 && out.dialogBefore.list.length > 0, '7: with unpriced items, Generate is off and the list shows them (' + out.unpricedBefore.length + ' items): ' + out.dialogBefore.summary);
    ok(JSON.stringify(out.anyPhase.ids) === '["syn_p1","syn_p2"]' && out.anyPhase.count === 1, '7: the price check lists an included row of ANY phase with no price (a labor row too); pendingPriceCount keeps counting phase 1 only (' + out.anyPhase.ids.join(',') + ', ' + out.anyPhase.count + ')');
    ok(JSON.stringify(out.noCatItems) === '["No price catalog imported"]' && out.noCatDialog.disabled === true && /No price catalog imported/.test(out.noCatDialog.list), '7: with no price catalog the list is the one item "No price catalog imported" and Generate stays off (' + out.noCatItems.join('|') + ')');
    ok(out.dialogAfter.disabled === false && out.unpricedAfter === 0 && /Every item has a price/.test(out.dialogAfter.summary), '7: with every item priced or turned off, Generate is on');
    ok(out.proposalLen > 500 && !out.bad.priceNeeded && !out.bad.zero && !out.bad.tbd && !out.bad.noCharge, '7: the Proposal text has no "Price needed", "$0", "TBD" or "No charge" ' + JSON.stringify(out.bad));
    ok(out.checkTypes.length > 0 && out.checkTypes.every((t) => t === 'Check (labor)'), '5: the check row type column says Check (labor), never Programming (' + out.checkTypes.join(',') + ')');
    ok(out.replProposal.price > 0 && out.replProposal.itemCount > 0 && out.replProposal.itemSum === Math.round(out.replProposal.price) && out.replProposal.summaryRow, '3: the Proposal shows the optional replacement price in the Cost Summary and the Itemized rows add up to it (' + JSON.stringify(out.replProposal) + ')');
    ok(out.replProposal.appendixTitle && !out.replProposal.appendixBad, '3: the Itemized List has the Optional sensor replacement section, no Price needed, TBD or $0');
    ok(out.optRowOnPage, '7: the optional sensor replacement is named in the Proposal');
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAIL' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.log('ERR', e);
  process.exit(1);
});
