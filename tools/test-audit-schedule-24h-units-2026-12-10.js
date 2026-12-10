// tools/test-audit-schedule-24h-units-2026-12-10.js: Appendix A schedule cell names the 24-hour units it leaves out of a timed average (2026-12-10).
//   Lenexa: 27 zones run 6:00 AM-9:00 PM and FCU-1 runs 24 hours (raw Effective Schedule export). The cell printed only "6:00 AM-9:00 PM";
//   it now prints "6:00 AM–9:00 PM" and "FCU-1: 24 hours". A building whose zones all run 24 hours still prints "24 hours" alone.
// SYNTHETIC names only. Run: CH_TMP_ROOT=<scratch> node tools/test-audit-schedule-24h-units-2026-12-10.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('audit-schedule-24h');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof generateASHRAE36AuditHTML === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const PID = await page.evaluate(async () => {
      const PID = 701210;
      const sp = { 'Zone Temp': '71', 'Setpoint / Heating Occupied Setpoint': '70', 'Setpoint / Cooling Occupied Setpoint': '74', 'Setpoint / Heating Unoccupied Setpoint': '60', 'Setpoint / Cooling Unoccupied Setpoint': '85' };
      const sch = (a, b) => ({ startMin: a, stopMin: b, rawText: 'x' });
      const row = (id, b, name, cat, s) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: sp, pointsRaw: sp, existingSchedule: s, existingScheduleImportedAt: '2026-11-10' });
      const rows = [
        row('v1', 'Alpha Library', 'VAV-101', 'vav', sch(360, 1260)),
        row('v2', 'Alpha Library', 'VAV-102', 'vav', sch(360, 1260)),
        row('f1', 'Alpha Library', 'FCU-1', 'fcu', sch(0, 0)),
        row('w1', 'Beta Library', 'VAV-201', 'vav', sch(0, 0)),
        row('w2', 'Beta Library', 'VAV-202', 'vav', sch(0, 0)),
      ];
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: ['Alpha Library', 'Beta Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      return PID;
    });
    const r = await page.evaluate((PID) => {
      const d = collectASHRAE36Data(PID, '2026-12-10', null);
      const rows = _a36SetpointBuildingRows(d).buildingRows;
      const html = generateASHRAE36AuditHTML(d, { cover: true, executive: true, setpointReview: true, detailed: true });
      const text = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html').body.textContent.replace(/\s+/g, ' ');
      window.__t = text; return { units: rows.map((b) => b.name + ':' + (b.eschAllDayUnits || []).join('+')), text };
    }, PID);
    ok(r.units.join('|') === 'Alpha Library:FCU-1|Beta Library:', 'rows: the 24-hour unit left out of the timed average is kept by name; an all-24-hour building has none: ' + r.units.join('|'));
    ok(/6:00 AM–9:00 PM ?FCU[-‑]1: 24 hours/.test(r.text), 'Appendix A: the Alpha cell prints the timed average and "FCU-1: 24 hours"');
    ok(/Beta Library.{0,200}24 hours/.test(r.text) && !/VAV[-‑]201(, | and )VAV[-‑]202: 24 hours/.test(r.text), 'Appendix A: the all-24-hour building prints "24 hours" with no unit list');
    ok(errs.length === 0, 'no page error: ' + errs.slice(0, 2).join(' | '));
  } finally {
    await ctx.close();
  }
  console.log(fails ? 'FAILURES: ' + fails : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
