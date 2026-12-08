// tools/test-2026-12-08-point-check-before-report.js - the point check runs when the report dialog opens (not after the report), the points decide a plant type,
// and the site decides what its own points settle. SYNTHETIC rows only (no client names, no account ids). Headless bundled Chromium.
// Run: CH_TMP_ROOT=<scratch> node tools/test-2026-12-08-point-check-before-report.js   (NODE_PATH = the Playwright copy)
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
const src = fs.readFileSync(path.join(ROOT, 'app', 'report-engine.js'), 'utf8');
ok(!/_a36ShowPointCheckPanel|a36PointCheckPanel/.test(src), 'rule 1: the panel that opened over the finished report is gone');
(async () => {
  const ctx = await launchBrowser('point-check-before');
  try {
    const page = await ctx.newPage();
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof collectASHRAE36Data === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const out = await page.evaluate(async () => {
      const PID = 900007;
      const projects = JSON.parse(localStorage.getItem('en_projects') || '[]');
      const B = 'Alpha Hall';
      const mk = (id, name, cat, pts) => ({ id, building: B, category: cat, equipName: name, equipType: name, location: '', controllerType: 'Sample Controller', points: pts, pointsRaw: pts });
      const ahuBase = { 'Supply Air Temp': '55 F', 'Return Air Temp': '72 F', 'Duct Static Pressure': '1.1 in H2O', 'Outside Air Temp': '61 F' };
      const rows = [
        // class (i): the points show a hot water plant, a chilled water plant, domestic hot water
        mk('p1', 'Hot Water System - A', 'plumbing', { 'System Supply': '150', 'Boiler 1 Enable': 'On', 'Boiler 1 Status': 'On', 'Heat Request 1': '1' }),
        mk('p2', 'Chilled Water System - A', 'controls', { 'System Supply': '45', 'Chiller 1 Enable': 'On', 'Chiller 1 Status': 'On', 'Chilled Water Pump 1 Status': 'On' }),
        mk('p3', 'Hot Water Pump Room', 'plumbing', { 'Domestic Hot Water Pump Enable': 'On', 'Domestic Hot Water Pump Status': 'On', 'Domestic Hot Water Pump Amperage': '3 A' }),
        // the name only: no plant points, no conflict, stays plumbing
        mk('p4', 'Hot Water Tank Notes', 'plumbing', { Status: 'On' }),
        // CO2: AHU-1 has a limit AND an alarm (decided); AHU-2 has a limit only (open); AHU-3 has the zone sensor
        mk('a1', 'AHU-1', 'ahu', Object.assign({}, ahuBase, { 'CO2 Max': '850.0', 'High Carbon Dioxide Level': 'Normal' })),
        mk('a2', 'AHU-2', 'ahu', Object.assign({}, ahuBase, { 'CO2 Max': '850.0' })),
        mk('a3', 'AHU-3', 'ahu', Object.assign({}, ahuBase, { 'Return Air CO2': '600 ppm' })),
        // points the new rules type (SCR, EI, availability, rotation, lead, operating code, bare Fan) and one point nothing types
        mk('f1', 'FPB-1', 'fpb', { 'Zone Temp': '71 F', 'Heating SCR': '?', 'EI Weighting': '?', 'Fan': '?', 'Zzq Blorp Xv': 'qq' }),
        mk('c1', 'Chilled Water Pump Panel', 'chwp', { 'Secondary CHW Pump 1 Availability': '?', 'Rotation Day: Secondary Chilled Water Pumps': '?', 'Lead System': 'Sys 2', 'S1 Oper Code': 'System Fault', 'Chilled Water Supply Temperature': '44 F', 'Chiller 1 Status': 'On' }),
      ];
      projects.push({ id: PID, name: 'Synthetic Check Project', client: 'Synthetic', type: 'K-12', start: '2025-01-01' });
      localStorage.setItem('en_projects', JSON.stringify(projects));
      await DB.set('en_eqmatrix_' + PID, { rows, importedAt: null, buildings: [B] });
      const view = emLoadMatrix(PID).rows;
      const cat = (id) => view.find((r) => r.id === id).category;
      const stored = DB.get('en_eqmatrix_' + PID).rows;
      const storedCat = (id) => stored.find((r) => r.id === id).category;
      const d = collectASHRAE36Data(PID, '2026-12-08', null);
      const review = a36PointCheckReview(d.pointChecks);
      const classify = (n, v) => emClassifyPoint(n, v).measure;
      // the dialog
      const mod = document.getElementById('ashrae36ReportModal');
      openASHRAE36ReportModal(PID, 'audit');
      await new Promise((r) => setTimeout(r, 1500));
      const box = document.getElementById('a36PointCheckBox');
      const summary = (document.getElementById('a36PointCheckSummary') || {}).textContent || '';
      const boxText = box ? box.textContent : '';
      const link = box ? box.querySelector('a[data-id]') : null;
      const genBtn = [...mod.querySelectorAll('.modal-ftr .btn')].find((b) => /Generate/.test(b.textContent));
      const boxBeforeFooter = box && genBtn && !!(box.compareDocumentPosition(genBtn) & Node.DOCUMENT_POSITION_FOLLOWING);
      generateASHRAE36Preview();
      await new Promise((r) => setTimeout(r, 1500));
      return {
        cats: ['p1', 'p2', 'p3', 'p4'].map(cat), storedCats: ['p1', 'p2', 'p3', 'p4'].map(storedCat),
        byName: view.find((r) => r.id === 'p1').categoryByName,
        conflicts: d.pointChecks.conflicts.map((c) => ({ id: c.rowId, resolved: c.resolved, reason: c.reason })),
        contradicted: d.pointChecks.contradicted.map((c) => ({ id: c.rowId, key: c.key, decided: c.decided })),
        untyped: d.pointChecks.untyped.map((c) => ({ id: c.rowId, names: c.names })),
        reviewText: review.text, decidedText: review.decidedText, openKinds: review.open.map((i) => i.kind),
        classes: { scr: classify('Heating SCR', '?'), ei: classify('EI Weighting', '?'), fan: classify('Fan', '?'), avail: classify('Secondary CHW Pump 1 Availability', '?'), rot: classify('Rotation Day: Secondary Chilled Water Pumps', '?'), lead: classify('Lead System', 'Sys 2'), code: classify('S1 Oper Code', 'System Fault'), fanOn: classify('Fan', 'On'), temp: classify('Supply Air Temperature', '60 F'), junk: classify('Zzq Blorp Xv', 'qq') },
        summary, boxText, hasLink: !!link, boxBeforeFooter, modalOpenAfterGenerate: mod.classList.contains('open'),
        panelAfter: !!document.getElementById('a36PointCheckPanel'), overlay: !!document.getElementById('reportPages'),
        singular: a36PointCheckReview({ contradicted: [], conflicts: [], untyped: [{ unit: 'X | Y', building: 'X', rowId: 1, names: ['n'], count: 1 }] }).text,
        none: a36PointCheckReview({ contradicted: [], conflicts: [], untyped: [] }).text,
      };
    });
    ok(out.cats.join() === 'hwp,chwp,dhw,plumbing', 'rule A: the points decide the type of the row: ' + out.cats.join());
    ok(out.storedCats.join() === 'plumbing,controls,plumbing,plumbing', 'rule A: the stored rows keep their name type (' + out.storedCats.join() + ')');
    ok(out.byName === 'plumbing', 'rule A: the view row keeps the name type for the review');
    ok(out.conflicts.length === 3 && out.conflicts.every((c) => c.resolved && c.reason), 'rule B: three name-vs-points differences, each decided by the points with a reason');
    ok(!out.conflicts.some((c) => c.id === 'p4'), 'rule B: a name with no plant points makes no difference');
    ok(out.contradicted.some((c) => c.id === 'a1' && c.key === 'co2' && c.decided), 'rule C: a CO2 limit and a CO2 alarm on the unit settle the CO2 question');
    ok(out.contradicted.some((c) => c.id === 'a2' && c.key === 'co2' && !c.decided), 'rule C: a CO2 limit alone stays an open question');
    ok(out.untyped.length === 1 && out.untyped[0].id === 'f1' && out.untyped[0].names.join() === 'Zzq Blorp Xv', 'rule D: only the point nothing types is left untyped (' + JSON.stringify(out.untyped) + ')');
    ok(out.classes.scr === 'command' && out.classes.ei === 'mode' && out.classes.fan === 'status' && out.classes.avail === 'mode' && out.classes.rot === 'mode' && out.classes.lead === 'mode' && out.classes.code === 'mode', 'rule D: SCR, EI, bare fan, availability, rotation, lead and operating code are typed (' + JSON.stringify(out.classes) + ')');
    ok(out.classes.fanOn === 'status' && out.classes.temp === 'temperature' && out.classes.junk === 'unclassified', 'rule D: a point that already had a type keeps it');
    ok(out.openKinds.slice().sort().join() === 'sensor,untyped', 'summary: only the open question and the untyped point count (' + out.openKinds.join() + ')');
    ok(out.reviewText === '2 items need review: 1 sensor claim held back, 1 unit with points no type fits.', 'summary text: ' + out.reviewText);
    ok(out.decidedText === '4 items were decided by the points. They do not need review.', 'decided text: ' + out.decidedText);
    ok(out.singular === '1 item needs review: 1 unit with points no type fits.' && out.none === 'No item needs review.', 'summary text: singular and none');
    ok(out.summary === out.reviewText, 'dialog: the summary above Generate is the same text (' + out.summary + ')');
    ok(out.hasLink && out.boxBeforeFooter, 'dialog: each item has a link to the Equipment Matrix and the box is above Generate');
    ok(out.overlay && !out.panelAfter, 'generate: the report opens and no panel is put over it');
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
