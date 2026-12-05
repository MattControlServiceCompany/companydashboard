// tools/test-bas-point-count-one-rule.js - the site has ONE rule for the BAS point count: distinct WebCTRL paths per row (emRowPointCount).
// A unit is the sum over its source rows (emUnitPointCount). The Audit cover and Executive Summary (pointInventory.totalOnUnits) and the Point Inventory
// total (pointInventory.totalAll) read that rule, so they agree with the Equipment Matrix total (emPointTotal). SYNTHETIC rows, headless bundled Chromium.
// Run: CH_TMP_ROOT=<scratch> node tools/test-bas-point-count-one-rule.js   (exit 0 = all pass)
'use strict';
const fs = require('fs');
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
  const ctx = await launchBrowser('point-count-one-rule');
  try {
    const page = await ctx.newPage();
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof collectASHRAE36Data === 'function' && typeof emUnitPointCount === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const out = await page.evaluate(async () => {
      const PID = 900011;
      const projects = JSON.parse(localStorage.getItem('en_projects') || '[]');
      let n = 0;
      // names: list of point names; paths: list of WebCTRL paths (omit for a row imported before paths were kept)
      const mk = (category, name, names, paths, extra) => {
        const raw = {};
        names.forEach((p) => (raw[p] = '1'));
        const row = Object.assign({ id: 'p' + ++n, building: 'Alpha Hall', category, subtype: '', equipName: name, equipType: name, location: '', bacnetLocation: '', controllerType: 'Sample Controller', points: Object.assign({}, raw), pointsRaw: raw }, extra || {});
        if (paths) row.pointPaths = paths;
        return row;
      };
      const rows = [
        // twin: a name and its ANI twin are two paths, two points
        mk('ahu', 'AHU-1', ['Supply Air Temperature', 'Supply Air Temperature ANI', 'Return Air Temperature'], ['#ahu1/sat', '#ahu1/sat_ani', '#ahu1/rat']),
        // same-name merge: two rows of one unit with the same names on different paths
        mk('ahu', 'AHU-2', ['Supply Fan Status', 'Supply Air Temperature'], ['#ahu2a/sf', '#ahu2a/sat']),
        mk('ahu', 'AHU-2', ['Supply Fan Status', 'Supply Air Temperature'], ['#ahu2b/sf', '#ahu2b/sat']),
        // plant fold: the plant manager and a stack share the name "Demand Level" on different paths
        mk('chwp', 'Chilled Water Plant Manager', ['Demand Level', 'Chiller 1 Status'], ['#plant/dl', '#plant/ch1']),
        mk('chwp', 'Chilled Water Stack A', ['Demand Level', 'Chiller 2 Status'], ['#stackA/dl', '#stackA/ch2']),
        // no paths (imported before paths were kept): the names are counted, as emRowPointCount does
        mk('vav', 'VAV-1', ['Zone Temperature', 'Damper Position', 'Airflow'], null),
        // a lighting unit (audited, not scored)
        mk('lighting', 'Lighting Panel 1', ['Lighting Schedule', 'Lighting Relay 1'], ['#lt1/sched', '#lt1/relay']),
        // a row the audit does not score (sensor): in the Matrix total, not on the units
        mk('sensor', 'Outside Air Sensor', ['Outside Air Temperature', 'Outside Air Humidity'], ['#oa/t', '#oa/h']),
      ];
      projects.push({ id: PID, name: 'Synthetic Count District', client: 'Synthetic', type: 'Library', start: '2025-01-01' });
      await DB.set('en_eqmatrix_' + PID, { rows, importedAt: null, buildings: ['Alpha Hall'] });
      const stored = emLoadMatrix(PID).rows;
      const units = a36AuditableRows(stored.filter((r) => r.category !== 'lighting' && r.category !== 'sensor'));
      const byName = {};
      units.forEach((u) => (byName[u.equipName] = emUnitPointCount(u)));
      const merged = units.find((u) => u.equipName === 'AHU-2');
      const plant = units.find((u) => u.equipName === 'Chilled Water Plant Manager');
      const d = collectASHRAE36Data(PID, '2026-12-05', null);
      return {
        byName,
        mergedMapNames: Object.keys(merged.pointsRaw).length,
        plantMapNames: Object.keys(plant.pointsRaw).length,
        mergedSrc: (merged.srcRows || []).length,
        plantSrc: (plant.srcRows || []).length,
        unitCount: units.length,
        onUnits: d.pointInventory.totalOnUnits,
        all: d.pointInventory.totalAll,
        buildingTotal: d.pointInventory.byBuilding.map((b) => b.total),
        matrixTotal: emPointTotal(stored).total,
        auditedRowsTotal: emPointTotal(stored.filter((r) => r.category !== 'sensor')).total,
        oldFnGone: typeof _a36BasPointCount === 'undefined' && typeof emComputeAuditStats === 'undefined',
      };
    });
    ok(out.byName['AHU-1'] === 3, 'the twin ANI path is its own point (AHU-1: 2 twin paths + 1 = 3 points): ' + out.byName['AHU-1']);
    ok(out.mergedSrc === 2 && out.byName['AHU-2'] === 4 && out.mergedMapNames === 2, 'same-name merge keeps every source row: 4 points although the merged names are ' + out.mergedMapNames + ': ' + out.byName['AHU-2']);
    ok(out.plantSrc === 2 && out.byName['Chilled Water Plant Manager'] === 4 && out.plantMapNames === 3, 'plant fold keeps every source path: 4 points although the folded names are ' + out.plantMapNames + ': ' + out.byName['Chilled Water Plant Manager']);
    ok(out.byName['VAV-1'] === 3, 'a row with no pointPaths falls back to emRowPointCount (its 3 names): ' + out.byName['VAV-1']);
    ok(out.onUnits === 3 + 4 + 4 + 3 + 2, 'cover and Executive Summary figure = audited units (3+4+4+3) + lighting (2) = 16: ' + out.onUnits);
    ok(out.onUnits === out.auditedRowsTotal, 'cover = the Matrix total of the rows the audit counts (' + out.auditedRowsTotal + ')');
    ok(out.matrixTotal === out.onUnits + 2 && out.all === out.matrixTotal, 'Point Inventory total = Matrix total (' + out.all + ' = ' + out.matrixTotal + '), the cover plus the 2 points of the non-audited row');
    ok(out.buildingTotal.length === 1 && out.buildingTotal[0] === out.matrixTotal, 'the building line of the Point Inventory = the Matrix total: ' + JSON.stringify(out.buildingTotal));
    ok(out.oldFnGone === true, '_a36BasPointCount and emComputeAuditStats are gone');
    const src = fs.readFileSync(path.join(ROOT, 'app', 'report-engine.js'), 'utf8');
    ok(!/ANI\|BNI\|ANO\|BNO/.test(src), 'no twin-collapse rule left in the report code');
  } finally {
    await ctx.close();
  }
  console.log(fails ? '\n' + fails + ' FAILED' : '\nAll passed');
  process.exit(fails ? 1 : 0);
})();
