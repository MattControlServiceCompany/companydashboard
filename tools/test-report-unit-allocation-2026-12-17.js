// tools/test-report-unit-allocation-2026-12-17.js - the cost lines of the Proposal name every unit that lacks a priced point or sequence (backlog 3c32fa0a).
// _a36DetScopedWork gives each priced row to the groups of a category by the units that really lack the point or sequence; the rows of one point
// or sequence share the units (a row does not use again the units of an earlier row), and a group whose units lack it is named even when the quantity
// of the rows is smaller. The quantity of every row stays the same. SYNTHETIC units only, headless bundled Chromium.
// Run: CH_TMP_ROOT=<scratch> node tools/test-report-unit-allocation-2026-12-17.js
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
  const ctx = await launchBrowser('report-unit-allocation');
  try {
    const page = await ctx.newPage();
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _a36DetScopedWork === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const out = await page.evaluate(() => {
      // Library "Test Library": one category (ahu) with two groups: a single-zone group (units S1) and a variable air volume group (units V1, V2, V3).
      const unit = (name, missingKeys, seqKeys) => {
        const seqReadiness = {};
        seqKeys.forEach((k) => {
          seqReadiness[k] = { status: 'blocked', missingCats: [] };
        });
        return { name, category: 'ahu', compliance: { missingPoints: missingKeys.map((k) => ({ categoryKey: k, categoryLabel: k })), naPoints: [] }, seqReadiness };
      };
      const single = { category: 'ahu', label: 'Single Zone Air Handling Unit', singleZone: true, units: [unit('S1', ['sfSpeedCmd'], ['ahu_economizer'])] };
      const vav = { category: 'ahu', label: 'Variable Air Volume Air Handling Unit', units: [unit('V1', ['sfSpeedCmd', 'oaDampCmd', 'raDampCmd'], ['ahu_economizer']), unit('V2', ['sfSpeedCmd'], ['ahu_economizer']), unit('V3', ['sfSpeedCmd'], [])] };
      const b = { name: 'Test Library' };
      const rows = [
        // priced point row: quantity 1 for 3 units that lack it (the priced quantity is less than the units)
        { building: 'Test Library', category: 'ahu', item: 'Fan speed command', qty: 1, phase: 1, _pointKey: 'sfSpeedCmd' },
        // one unit (V1) lacks both damper actuators: two devices, one unit; the single-zone group (first) lacks none
        { building: 'Test Library', category: 'ahu', item: 'Damper position control', qty: 2, phase: 1, _pointKey: 'damperPositionControl' },
        // two priced rows of one sequence, quantity 1 each (3 units lack it: S1, V1, V2); the old split gave both rows to the first group
        { building: 'Test Library', item: 'Economizer', qty: 1, phase: 2, seqKey: 'ahu_economizer', categoryQty: { ahu: 1 } },
        { building: 'Test Library', item: 'Economizer', qty: 1, phase: 2, seqKey: 'ahu_economizer', categoryQty: { ahu: 1 } },
      ];
      const d = { project: { id: 1 }, buildings: [b], _a36CatalogRowsCache: rows };
      const work = _a36DetScopedWork(d, b, [single, vav]);
      const named = (gi, kind, key) => work.byGroup[gi][kind].filter((w) => (w.row._pointKey || w.row.seqKey) === key).length;
      const qtyOf = (kind, key) => work.byGroup.reduce((sum, bg) => sum + bg[kind].filter((w) => (w.row._pointKey || w.row.seqKey) === key).reduce((s, w) => s + w.qty, 0), 0);
      return {
        pointSingle: named(0, 'sensors', 'sfSpeedCmd'),
        pointVav: named(1, 'sensors', 'sfSpeedCmd'),
        seqSingle: named(0, 'seqs', 'ahu_economizer'),
        seqVav: named(1, 'seqs', 'ahu_economizer'),
        damperSingle: named(0, 'sensors', 'damperPositionControl'),
        damperVavQty: work.byGroup[1].sensors.filter((w) => w.row._pointKey === 'damperPositionControl').map((w) => w.qty).join(','),
        pointQty: qtyOf('sensors', 'sfSpeedCmd'),
        seqQty: qtyOf('seqs', 'ahu_economizer'),
        auditOnlyRows: work.sensors.concat(work.seqs).filter((r) => r.auditOnly).length,
      };
    });
    console.log(JSON.stringify(out));
    ok(out.pointSingle > 0, 'the single-zone group that lacks the priced point is named on a cost line');
    ok(out.pointVav > 0, 'the variable air volume group that lacks the priced point is named on a cost line (quantity 1 for 4 units)');
    ok(out.seqSingle > 0, 'the single-zone group that lacks the sequence is named on a cost line');
    ok(out.seqVav > 0, 'the variable air volume group that lacks the sequence is named on a cost line (the two rows share the 3 units)');
    ok(out.damperSingle === 0, 'the group with no missing damper actuator is not named (no opportunity without a unit), got ' + out.damperSingle);
    ok(out.damperVavQty === '2', 'the group of the unit that lacks two damper actuators gets both devices, got ' + out.damperVavQty);
    ok(out.pointQty === 1, 'the quantity of the point row is unchanged (1), got ' + out.pointQty);
    ok(out.seqQty === 2, 'the quantity of the sequence rows is unchanged (1 + 1 = 2), got ' + out.seqQty);
  } finally {
    await ctx.close();
  }
  if (fails) {
    console.log(fails + ' FAILED');
    process.exit(1);
  }
  console.log('ALL PASSED');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
