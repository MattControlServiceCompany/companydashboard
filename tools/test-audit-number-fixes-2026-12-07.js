// tools/test-audit-number-fixes-2026-12-07.js: guard tests for the three errors the number audit of the Audit Report confirmed (backlog 4b3b5df5, 2026-12-07).
//   1. The heater enable point accepts "Heating Enable"; a heater that has it is not counted as lacking the enable relay point (the count is of heaters).
//   2. "Occupied setpoints differ on N zones" counts against the company standard the sentence names (70/74), with one owner
//      (emSetpointsDifferFromStandard); a mechanical room has limits of its own and is never counted.
//   3. The carbon dioxide sentence says "need a carbon dioxide sensor and do not have one" (the counts are of the units that need one).
// SYNTHETIC names only. Run: CH_TMP_ROOT=<scratch> node tools/test-audit-number-fixes-2026-12-07.js   (exit 0 = all pass)
'use strict';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
const RE = fs.readFileSync(path.join(ROOT, 'app', 'report-engine.js'), 'utf8');
const EM = fs.readFileSync(path.join(ROOT, 'app', 'equipment-matrix.js'), 'utf8');
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};

(async () => {
  const ctx = await launchBrowser('audit-number-fixes');
  try {
    // ---- source rules ----
    ok(!/ have no carbon dioxide sensor\.'/.test(RE) && !/' has' : ' have'\) \+ ' no carbon dioxide \(CO2\) sensor/.test(RE), 'FIX 3: the old "have no carbon dioxide sensor" claim is gone from the source');
    ok((EM.match(/function emSetpointsDifferFromStandard/g) || []).length === 1 && (RE.match(/emSetpointsDifferFromStandard\(/g) || []).length === 2, 'FIX 2: one owner function of the setpoint comparison, two callers in the report (zones and single-zone units)');
    ok(!/var devOcc = _devKeys|var devUnocc = _devKeys|hasUnackDeviation/.test(RE), 'FIX 2: the report no longer takes the occupied or unoccupied count from the ASHRAE 36 deviation keys');
    ok(!/EM_SP_STANDARD_OCC|occHeat: 70, occCool: 74/.test(RE), 'FIX 2: the report holds no second copy of the standard values (EM_SP_DEFAULTS is the one table)');

    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof generateASHRAE36AuditHTML === 'function' && typeof emComputeCompliance === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    // ---- FIX 1: the point rule ----
    const r1 = await page.evaluate(() => {
      const enableDef = EM_POINT_CATEGORIES.heater.find((d) => d.key === 'enable');
      const hit = (n) => enableDef.patterns.some((re) => re.test(n));
      const compl = (id, pts) => emComputeCompliance({ id: id, building: 'Alpha Library', category: 'heater', equipName: id, points: pts, pointsRaw: pts });
      const miss = (c) => c.missingPoints.map((m) => m.categoryKey);
      return {
        heating: hit('Heating Enable'),
        heat: hit('Heat Enable'),
        fan: hit('Supply Fan Enable'),
        valve: hit('Heating Valve Signal'),
        valveStatus: hit('Heating Valve Status'),
        notRequest: hit('Heat Request'),
        notSource: hit('Heating Source Run'),
        notEnableLimit: hit('Heating Lockout Setpoint'),
        withHeating: miss(compl('p1', { 'Zone Temp': '70', 'Heating Enable': 'On' })),
        withNone: miss(compl('p2', { 'Zone Temp': '70', 'Heat Request': 'Off', 'Unit Heater 1 Amperage': '2' })),
        withStatus: miss(compl('p3', { 'Unit Heater 1 Status': 'On', 'Unit Heater 1 Amperage': '2' })),
      };
    });
    ok(r1.heating && r1.heat && r1.fan, 'FIX 1: the enable rule matches "Heating Enable", "Heat Enable", "Supply Fan Enable"');
    ok(r1.valve, 'FIX 1: the heating valve command ("Heating Valve Signal") is the enable of a hot water heater (2026-12-29: 15 fintubes with only a valve were counted as lacking an enable)');
    ok(!r1.valveStatus && !r1.notRequest && !r1.notSource && !r1.notEnableLimit, 'FIX 1: it does not match "Heating Valve Status", "Heat Request", "Heating Source Run", "Heating Lockout Setpoint"');
    ok(r1.withHeating.indexOf('enable') === -1 && r1.withStatus.indexOf('enable') === -1 && r1.withNone.indexOf('enable') > -1, 'FIX 1: a heater with "Heating Enable" or a status point is not missing the enable point; one with only a request and an amperage is: ' + JSON.stringify([r1.withHeating, r1.withStatus, r1.withNone]));

    // ---- synthetic project ----
    const PID = await page.evaluate(async () => {
      const PID = 700707;
      const sp = (h, c, uh, uc) => ({ 'Zone Temp': '71', 'Setpoint / Heating Occupied Setpoint': String(h), 'Setpoint / Cooling Occupied Setpoint': String(c), 'Setpoint / Heating Unoccupied Setpoint': String(uh), 'Setpoint / Cooling Unoccupied Setpoint': String(uc) });
      const row = (id, name, cat, p) => ({ id, building: 'Alpha Library', category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: p });
      const rows = [
        row('a1', 'AHU-1', 'ahu', { 'Supply Air Temp': '55.2 °F' }),
        row('a2', 'AHU-2', 'ahu', { 'Supply Air Temp': '55.2 °F' }),
        row('a3', 'AHU-3', 'ahu', { 'Supply Air Temp': '55.2 °F', 'Return Air CO2': '600 ppm' }),
        row('v1', 'VAV-101', 'vav', sp(70, 74, 55, 85)), // on the occupied standard; unoccupied 55/85
        row('v2', 'VAV-102', 'vav', sp(70, 75, 55, 85)), // inside the ASHRAE 36 band (70/75 +-1), not the standard: counts
        row('v3', 'VAV-103', 'vav', sp(68, 74, 60, 90)), // occupied differs; unoccupied 60/90 is the ASHRAE 36 default, not the standard
        row('v4', 'Electrical Room VAV-104', 'vav', sp(65, 85, 50, 95)), // a mechanical or electrical room: limits of its own, never counted
        row('h1', 'UH-1 & UH-2', 'heater', { 'Zone Temp': '60', 'Heat Request': 'Off', 'Unit Heater 1 Amperage': '2', 'Unit Heater 2 Amperage': '2' }), // one program (one unit, Matt 2026-12-09), no enable or status point
        row('h2', 'Perimeter Heat A', 'heater', { 'Zone Temp': '60', 'Heating Enable': 'On' }),
        row('h3', 'UH-5', 'heater', { 'Zone Temp': '60', 'Unit Heater 1 Status': 'On' }),
      ];
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: ['Alpha Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      return PID;
    });
    const r2 = await page.evaluate((PID) => {
      const d = collectASHRAE36Data(PID, '2026-12-07', null);
      const sb = _a36SetpointBuildingRows(d).buildingRows[0];
      const sel = { cover: true, executive: true, costEstimate: true, setpointReview: true, pointInventory: true, detailed: true };
      const text = new DOMParser().parseFromString('<div>' + generateASHRAE36AuditHTML(d, sel) + '</div>', 'text/html').body.textContent.replace(/\s+/g, ' ');
      const simple = new DOMParser().parseFromString('<div>' + generateASHRAE36AuditHTML(d, { cover: true, executive: true, costEstimate: true, building: true, setpointReview: true, pointInventory: true }) + '</div>', 'text/html').body.textContent.replace(/\s+/g, ' ');
      const heater = d.buildings[0].equipResults.filter((e) => e.category === 'heater').map((e) => e.name + ':' + e.unitCount + ':' + e.compliance.missingPoints.map((m) => m.categoryKey).join('+'));
      const vavs = d.buildings[0].equipResults.filter((e) => e.category === 'vav');
      const occFlags = vavs.map((e) => e.name + '=' + e.spDiff.occ);
      const rec = vavs[0].recommended;
      const unoccFlags = vavs.map((e) => e.name + '=' + e.spDiff.unocc + '/' + e.spDiff.judged);
      const roomsOut = sb.roomsNotJudged;
      return { rec, unoccFlags, roomsOut, anyN: sb.deviatorCount, occ: sb.deviatorOccCount, unocc: sb.deviatorUnoccCount, total: sb.totalZones, devCount: sb.deviatorCount, kinds: _a36SetpointKindsText(sb), text, simple, dcv: d.portfolio.dcv, heater, occFlags };
    }, PID);

    // ---- FIX 2 ----
    ok(r2.occFlags.join(',') === 'VAV-101=false,VAV-102=true,VAV-103=true,Electrical Room VAV-104=false', 'FIX 2: against 70/74, VAV-102 (70/75) and VAV-103 (68/74) differ; VAV-101 does not; the electrical room is not counted: ' + r2.occFlags.join(','));
    ok(r2.unoccFlags.join(',') === 'VAV-101=false/true,VAV-102=false/true,VAV-103=true/true,Electrical Room VAV-104=false/false', 'FIX 2b: against the recommended unoccupied pair ' + r2.rec.unoccHeat + '/' + r2.rec.unoccCool + ' (not 60/90), only VAV-103 (60/90) differs; the room is not judged: ' + r2.unoccFlags.join(','));
    ok(r2.unocc === 1 && r2.total === 3 && r2.roomsOut === 1 && r2.anyN === 2, 'FIX 2b: "N of M" = zones where occupied or unoccupied differs, M = zones judged: ' + r2.anyN + ' of ' + r2.total + ', rooms left out ' + r2.roomsOut + ', unoccupied ' + r2.unocc);
    ok(!/leave out one mechanical/.test(r2.text) && !/leave out one mechanical/.test(r2.simple), 'FIX 2b: the report prints no sentence about rooms left out (Matt 2026-12-10)');
    ok(r2.occ === 2 && r2.total === 3, 'FIX 2: Appendix A counts 2 of 3 judged zones with different occupied setpoints (the ASHRAE 36 band would have counted 1 comfort zone and the room): ' + r2.occ + ' of ' + r2.total);
    ok(r2.devCount >= r2.occ && r2.devCount >= r2.unocc, 'FIX 2: "N of M differ" is never less than the occupied or the unoccupied count (' + r2.devCount + ')');
    ok(/Occupied setpoints differ on two zones; unoccupied setpoints differ on one zone\./.test(r2.kinds), 'FIX 2: the sentence prints the counts: ' + r2.kinds);
    ok(/Occupied setpoints differ on two zones/.test(r2.text), 'FIX 2: the chapter text prints "Occupied setpoints differ on two zones"');
    ok(/2 of 3 zones differ from the standard setpoints/.test(r2.simple), 'FIX 2: the Simple report Status cell prints the same count');

    // ---- FIX 1 in the report: the count is of heaters ----
    ok(r2.heater.join('|') === 'UH-1 & UH-2:1:enable|Perimeter Heat A:1:|UH-5:1:', 'FIX 1: only the row with no enable or status point is missing the enable point: ' + r2.heater.join('|'));
    const m = r2.text.match(/(\w+) of the (\w+) unit heaters? (?:lack|has|have|lacks)[^.]*\./); // Matt 2026-12-10: heaters are grouped by type (UH-1 & UH-2 and UH-5 are the two unit heaters)
    ok(!!m && /^one$/i.test(m[1]) && m[2] === 'two', 'FIX 1: one program = one heater: one of the two unit heaters (UH-1 & UH-2): ' + (m ? m[0] : 'no sentence'));

    // ---- FIX 3 ----
    ok(r2.dcv.totalAHU === 3 && r2.dcv.ahuMissingCO2 === 2, 'FIX 3 setup: 2 of 3 air handlers have no CO2 point: ' + JSON.stringify(r2.dcv));
    ok(/air handling units? need a carbon dioxide \(CO2\) sensor and do not have one/.test(r2.text) && !/have no carbon dioxide \(CO2\) sensor/.test(r2.text), 'FIX 3: the Detailed Executive Summary says "need a carbon dioxide (CO2) sensor and do not have one"');
    ok(/2 of 3 air handlers and \d+ of \d+ zones need a carbon dioxide sensor and do not have one/.test(r2.simple), 'FIX 3: the Simple callout says "need a carbon dioxide sensor and do not have one"');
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
