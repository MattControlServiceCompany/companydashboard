// tools/test-audit-complete-2026-12-15.js - the Audit Report is complete (Matt 2026-12-15: nothing is ever silently skipped; the Audit never depends on prices).
// SYNTHETIC values only, no client names; headless bundled Chromium, no network. Checked against the SOURCE (the Equipment Matrix units: each unit's
// compliance.missingPoints and seqReadiness), never against the findings themselves:
//   1. Every required missing point and every blocked or partial sequence of every audited unit appears in the findings of its library.
//      A point with no PRICE_POINT_MAP entry, a point that needs only programming on the existing controller (ioOnly), and a zone unit with no setpoint
//      points (monitoring-only) all appear.
//   2. The findings do not depend on prices: with no price catalog and with every PRICE_POINT_MAP entry removed, the findings are the same.
//   3. A required point with no PRICE_POINT_MAP entry becomes a priced-scope row flagged "price needed" (noSku, priceNeeded, no price, no total).
//   4. The Word export counts the audit charts that do not convert (_rptSwapAuditChartsForPng returns failed) instead of an empty catch.
// Run: CH_TMP_ROOT=<scratch> node tools/test-audit-complete-2026-12-15.js   (exit 0 = all pass)
'use strict';
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};

// 4. source check (no browser)
const src = fs.readFileSync(path.join(ROOT, 'app', 'report-engine.js'), 'utf8');
const swapStart = src.indexOf('async function _rptSwapAuditChartsForPng');
const swapBody = src.slice(swapStart, src.indexOf('Word: rasterize', swapStart) > 0 ? src.indexOf('exportReportToDocx', swapStart) : swapStart + 1500);
ok(swapStart > 0 && !/catch \(e\) \{\}/.test(swapBody) && /failed/.test(swapBody), 'chart swap: a chart that does not convert is counted (no empty catch)');
ok(/const chartsWithoutPicture = _rptDrawingsWithoutPicture\(pageEls\)/.test(src), 'chart swap: the Word export reports the count (tools/test-export-and-save-messages.js runs it)');

(async () => {
  const ctx = await launchBrowser('audit-complete');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _a36DetContext === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const out = await page.evaluate(async () => {
      const PID = 900470;
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      const A = 'Alpha Library';
      const B = 'Beta Library';
      const rows = [
        // an air handler with one point: almost every required point is missing (priced hardware, ioOnly points and sequences)
        mk('a1', A, 'ahu', 'AHU-A', { 'Supply Air Temp': '55.2 F' }),
        // an exhaust fan with no fan status (ioOnly, no hardware)
        mk('a2', A, 'ef', 'EF-A', { 'Exhaust Fan Command': 'On' }),
        // a fan-powered terminal with no fan status (ioOnly)
        mk('a3', A, 'fpb', 'FPB-A', { 'Zone Temp': '71 F', 'Zone Cooling Setpoint': '74 F', 'Zone Heating Setpoint': '70 F' }),
        // a cooling tower with no sump level (a required point with no PRICE_POINT_MAP entry)
        mk('a4', A, 'ct', 'CT-A', { 'Cooling Tower Fan Speed': '40 %' }),
        // a VAV with no cooling and no heating setpoint: monitoring-only, left out of the priced scope
        mk('b1', B, 'vav', 'VAV-MON-1', { 'Zone Temp': '72 F' }),
        mk('b2', B, 'vav', 'VAV-MON-2', { 'Zone Temp': '72 F' }),
        // a VAV with both setpoints: priced
        mk('b3', B, 'vav', 'VAV-OK-1', { 'Zone Temp': '72 F', 'Zone Cooling Setpoint': '74 F', 'Zone Heating Setpoint': '70 F' }),
        // a furnace and a zone unit (required points with no PRICE_POINT_MAP entry)
        mk('b4', B, 'furnace', 'FURN-B', { 'Zone Temp': '70 F', 'Zone Cooling Setpoint': '74 F', 'Zone Heating Setpoint': '70 F' }),
        mk('b5', B, 'zone', 'ZONE-B', { 'Zone Temp': '70 F', 'Zone Cooling Setpoint': '74 F', 'Zone Heating Setpoint': '70 F' }),
      ];
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: [A, B] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });

      // The ORACLE reads the units (the source), not the findings.
      const collect = () => {
        const d = collectASHRAE36Data(PID, '2026-12-15', null);
        delete d._a36AuditCtx;
        delete d._a36CatalogRowsCache;
        return d;
      };
      const hasKey = (f, k) => f.key === k || (f.foldedKeys || []).indexOf(k) > -1;
      const check = (d) => {
        const model = _a36DetContext(d).model;
        const F = model.findings;
        const unproven = model.unproven || [];
        const res = { missingGaps: [], gaps: 0, findings: F.length, units: 0, sig: F.map((f) => [f.lib, f.kind, f.key, f.units, (f.affected || []).join(';')].join('|')).sort(), monUnits: [], pointKeys: {} };
        const named = (lib, unit, pred) => F.some((f) => f.lib === lib && pred(f) && (f.affected || []).indexOf(unit) > -1);
        const building = (lib, pred) => F.some((f) => f.lib === lib && !(f.affected || []).length && pred(f)); // the outdoor air point is one building-wide finding
        d.buildings.forEach((b) => {
          const lib = _a36DisplayName(b);
          b.equipResults.forEach((eq) => {
            if (_pricingIsMonitoringOnlyZoneUnit(eq)) {
              // Matt 2026-12-18: a monitoring-only zone unit is in the inventory and in no opportunity: no finding names it; the building fact counts it (model.libs[].monitoringOnly)
              res.monUnits.push(eq.name);
              if (F.some((f) => f.lib === lib && (f.kind === 'sensor' || f.kind === 'seq') && (f.affected || []).indexOf(eq.name) > -1)) res.monInFindings = (res.monInFindings || []).concat([eq.name]);
              if (!model.libs.some((l) => _a36DisplayName(l.b) === lib && l.monitoringOnly.indexOf(eq.name) > -1)) res.monNotCounted = (res.monNotCounted || []).concat([eq.name]);
              return;
            }
            ((eq.compliance && eq.compliance.missingPoints) || []).forEach((mp) => {
              const k = mp.categoryKey;
              res.gaps++;
              if (A36_DET_UNPROVEN_GAPS[k]) {
                // not proven by the raw points: no finding, but never dropped: it is on the internal list with its related points and the screen that proves it
                if (!unproven.some((u) => u.lib === lib && u.unit === eq.name && u.key === k && Array.isArray(u.unitPoints) && u.screen)) res.missingGaps.push(lib + ' | ' + eq.name + ' | unproven point ' + k + ' is not on the internal list');
                res.unprovenSeen = (res.unprovenSeen || 0) + 1;
                res.noFinding = (res.noFinding || 0) + (F.some((f) => f.lib === lib && f.kind === 'sensor' && f.key === k) ? 1 : 0);
                return;
              }
              res.pointKeys[k] = (res.pointKeys[k] || 0) + 1;
              const pred = (f) => (f.kind === 'sensor' && (hasKey(f, k) || _a36DetMissingCats(f.key).indexOf(k) > -1 || (f.foldedKeys || []).some((fk) => _a36DetMissingCats(fk).indexOf(k) > -1))) || (f.missingKeys || []).indexOf(k) > -1 || (/^co2/.test(f.key) && k === 'co2');
              const yes = named(lib, eq.name, pred) || ((k === 'oat' || k === 'oaWetBulb') && building(lib, (f) => hasKey(f, k))) || (k === 'zoneTemp' && named(lib, eq.name, (f) => /^co2/.test(f.key)));
              if (!yes) res.missingGaps.push(lib + ' | ' + eq.name + ' | point ' + k);
            });
            Object.keys(eq.seqReadiness || {}).forEach((sk) => {
              const st = eq.seqReadiness[sk] && eq.seqReadiness[sk].status;
              if (st !== 'blocked' && st !== 'partial') return;
              res.gaps++;
              if (!named(_a36DisplayName(b), eq.name, (f) => hasKey(f, sk) || (sk === 'vav_dcv' && f.key === 'vav_dcv'))) res.missingGaps.push(lib + ' | ' + eq.name + ' | sequence ' + sk);
            });
          });
        });
        res.units = _a36AuditFindingInfo(d).units;
        return res;
      };

      const base = check(collect());
      const keysOf = (d) => d.buildings.reduce((o, b) => { b.equipResults.forEach((eq) => (eq.compliance.missingPoints || []).forEach((mp) => (o[mp.categoryKey] = true))); return o; }, {});
      const keys = keysOf(collect());

      // 2. no price catalog and no PRICE_POINT_MAP entry: the same findings
      const savedCat = await sget('en_pricing_catalog', null);
      await sset('en_pricing_catalog', null);
      const noCatalog = check(collect());
      const savedMap = {};
      // the entries that buildCatalogRows reads by name for its combined sensors stay; every other entry goes
      const KEEP = ['damperPositionControl', 'co2_zone', 'co2_zone_standalone', 'zoneTemp'];
      Object.keys(PRICE_POINT_MAP).forEach((k) => { if (KEEP.indexOf(k) > -1) return; savedMap[k] = PRICE_POINT_MAP[k]; delete PRICE_POINT_MAP[k]; });
      let noMap;
      let rowsNoMap;
      try {
        noMap = check(collect());
        rowsNoMap = buildCatalogRows(PID).filter((r) => r.phase === 1 && !r.ioOnly && KEEP.indexOf(r._pointKey) === -1).map((r) => ({ key: r._pointKey, noSku: r.noSku, priceNeeded: r.priceNeeded, lineTotal: r.lineTotal, qty: r.qty }));
      } finally {
        Object.keys(savedMap).forEach((k) => (PRICE_POINT_MAP[k] = savedMap[k]));
      }
      if (savedCat) await sset('en_pricing_catalog', savedCat);

      // 3. the rows of the real map for the points that have no entry
      const catRows = buildCatalogRows(PID).filter((r) => r.phase === 1);
      const unmapped = ['sumpLevel', 'clgStage', 'gasHeat', 'zoneDamper'].filter((k) => keys[k]).map((k) => {
        const r = catRows.filter((x) => x._pointKey === k)[0];
        return { key: k, row: r ? { noSku: r.noSku, priceNeeded: r.priceNeeded, lineTotal: r.lineTotal, sku: r.sku, item: r.item, qty: r.qty } : null };
      });
      const finds = _a36DetContext(collect()).model.findings;
      const listed = _a36DetContext(collect()).model.unproven;
      return { unprovenSeen: base.unprovenSeen || 0, noFinding: base.noFinding || 0, listedN: listed.length, listedKeys: Object.keys(listed.reduce((o, u) => { o[u.key] = 1; return o; }, {})), base: { missingGaps: base.missingGaps, gaps: base.gaps, findings: base.findings, units: base.units, monUnits: base.monUnits, monInFindings: base.monInFindings || [], monNotCounted: base.monNotCounted || [] }, noCatalog: { missingGaps: noCatalog.missingGaps, sig: noCatalog.sig }, noMap: { missingGaps: noMap.missingGaps, sig: noMap.sig, rows: rowsNoMap.length, allFlagged: rowsNoMap.filter((r) => r.priceNeeded && r.noSku && r.lineTotal === null).length }, baseSig: base.sig, keys: Object.keys(keys), unmapped: unmapped, findKeys: finds.map((f) => f.lib + '|' + f.key + '|' + (f.affected || []).join(';')) };
    });

    console.log('units checked gaps: ' + out.base.gaps + ', findings: ' + out.base.findings + ', units: ' + out.base.units + ', missing keys: ' + out.keys.join(','));
    ok(out.base.gaps > 20, 'the synthetic fixture raises many gaps (' + out.base.gaps + ')');
    ok(out.base.monUnits.length >= 2, 'the fixture has monitoring-only zone units (' + out.base.monUnits.join(', ') + ')');
    ok(out.base.missingGaps.length === 0, 'every required missing point and every sequence gap of every unit is in the findings' + (out.base.missingGaps.length ? ' | MISSING: ' + out.base.missingGaps.join(' ; ') : ''));
    ['sumpLevel', 'fanStatus', 'termFanStatus', 'coolSP'].forEach((k) => ok(out.keys.indexOf(k) > -1, 'the fixture has the gap ' + k));
    ok(out.findKeys.some((s) => /sumpLevel/.test(s) && /CT-A/.test(s)), 'a point with no PRICE_POINT_MAP entry (sump level) is a finding');
    ok(out.unprovenSeen >= 3 && out.noFinding === 0 && out.listedN >= out.unprovenSeen, 'a point the raw points do not prove (terminal fan status, fan status) is no finding and is on the internal list (' + out.unprovenSeen + ' gaps, ' + out.listedN + ' listed: ' + out.listedKeys.join(',') + ')');
    ok(!out.findKeys.some((s) => /VAV-MON-1|VAV-MON-2/.test(s)), 'the monitoring-only zone units are in no sensor or sequence opportunity (Matt 2026-12-18)');
    ok(out.base.monInFindings.length === 0 && out.base.monNotCounted.length === 0, 'every monitoring-only zone unit is counted by the building fact (model.libs[].monitoringOnly) and named by no opportunity (' + out.base.monInFindings.concat(out.base.monNotCounted).join(', ') + ')');
    ok(out.noCatalog.missingGaps.length === 0 && out.noCatalog.sig.join('\n') === out.baseSig.join('\n'), 'no price catalog: the same findings');
    ok(out.noMap.missingGaps.length === 0 && out.noMap.sig.join('\n') === out.baseSig.join('\n'), 'no PRICE_POINT_MAP entry at all: the same findings');
    ok(out.noMap.rows > 0 && out.noMap.allFlagged === out.noMap.rows, 'almost no PRICE_POINT_MAP entry: every required point is still a priced-scope row flagged price needed (' + out.noMap.allFlagged + ' of ' + out.noMap.rows + ')');
    out.unmapped.forEach((u) => ok(u.row && u.row.noSku && u.row.priceNeeded && u.row.lineTotal === null && !u.row.sku, 'the required point ' + u.key + ' has no map entry: it is a row flagged price needed, no price (qty ' + (u.row && u.row.qty) + ')'));
    ok(out.unmapped.length >= 2, 'the fixture raises at least two points with no map entry (' + out.unmapped.map((u) => u.key).join(', ') + ')');
    ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAIL' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.log('ERR', e);
  process.exit(1);
});
