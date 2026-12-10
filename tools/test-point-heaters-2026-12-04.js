// tools/test-point-heaters-2026-12-04.js - heater points inside another program add no unit (Matt 2026-12-09: one BAS program = one unit).
// Cause it guards against: an earlier rule (2026-12-04) counted each heater named by the points of a zone, monitoring or baseboard program as an extra heater
// unit (JOCO: 441 units sent, 494 after it). Matt 2026-12-09: "It's 1 graphic page, 1 program, 1 logic page... we should just consider that 1 unit"; a total
// must not move with point mapping. SYNTHETIC project (no client data).
// Run: CH_TMP_ROOT=<scratch> node tools/test-point-heaters-2026-12-04.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('point-heaters');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof generateASHRAE36AuditHTML === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const res = await page.evaluate(async () => {
      let n = 0;
      const row = (b, category, name, pts) => ({ id: 'r' + ++n, building: b, category, equipName: name, location: '', controllerType: 'Sample Controller', points: Object.assign({}, pts), pointsRaw: Object.assign({}, pts) });
      const rows = [
        // Alpha: a heater row (2 units) and zone rows that hold heater points; CUH-20 is named by the heater row AND a zone row (one unit); UH2 is in two zone rows (one unit)
        row('Alpha Library', 'heater', 'Vestibule 1 | CUH-20 & -21', { 'Unit Heater 20 Enable': 'Off', 'Unit Heater 21 Enable': 'Off', 'Unit Heater 20 Amperage': '0' }),
        row('Alpha Library', 'monitoring', 'Room 112 | Zone 12', { 'Zone Temp': '71.9 F', 'CUH-18 Enable': 'Off', 'CUH-18 Status': 'Off', 'CUH-18 Amperage': '0', 'CUH-19 Enable': 'Off', 'CUH-A Disabled, Status Is On': 'Off', 'CUH-20 Status': 'Off' }),
        row('Alpha Library', 'monitoring', 'Room 101 | Zone 1', { 'Zone Temp': '73.2 F', 'CUH-7 & 8 Enable': 'Off', 'CUH-7 & 8 Status': 'Off', 'UH2 H-O-A': 'Auto' }),
        row('Alpha Library', 'monitoring', 'Room 123 | Zone 14', { 'Zone Temp': '71.4 F', 'UH2 H-O-A': 'Auto', 'UH3 H-O-A': 'Auto' }),
        // Beta: a monitoring program of two radiant heaters (enable, status, amperage, alarm of the same heater are one unit) and no heater row
        row('Beta Library', 'monitoring', 'Entry Heaters', { 'Radiant Heater 1 Enable': 'Off', 'Radiant Heater 1 Status': 'Off', 'Radiant Heater 1 Amperage': '0', 'Radiant Heater 1 Disabled, Status Is On': 'Off', 'Radiant Heater 2 Enable': 'Off', 'Radiant Heater 2 Status': 'Off', 'Zone Temp': '70 F' }),
        row('Beta Library', 'vav', 'Lobby | VAV-1', { 'Zone Temp': '72 F' }),
        // Gamma: baseboard zones; "Baseboard Heater 1 Status" and "Baseboard Heater 0-1.1 Amperage" are the same heater; "Baseboard Heaters Enable" and a bare "Baseboard Heater" name none
        row('Gamma Library', 'monitoring', 'Baseboard Zone 0-1', { 'Baseboard Heaters Enable': 'Off', 'Baseboard Heater 1 Status': 'Off', 'Baseboard Heater 2 Status': 'Off', 'Baseboard Heater 0-1.1 Amperage': '0', 'Baseboard Heater 0-1.2 Amperage': '0', 'Zone Temp': '70 F' }),
        row('Gamma Library', 'vav', 'Study | VAV-1', { 'Zone Temp': '72 F', 'Baseboard Heater': 'Off' }),
        // Delta: an air handler with a water heater point: no heater
        row('Delta Library', 'dhw', 'Domestic Hot Water', { 'Water Heater Status': 'Off', 'Supply Water Temperature': '120 F' }),
      ];
      const pid = 900207;
      projects.push({ id: pid, name: 'Synthetic Point Heaters', client: 'Synthetic Point Heaters', type: 'Library', start: '2025-01-01' });
      await sset('en_eqmatrix_' + pid, { rows, importedAt: null, buildings: ['Alpha Library', 'Beta Library', 'Gamma Library', 'Delta Library'] });
      const d = collectASHRAE36Data(pid, '2026-12-03', null);
      d._a36PictureMap = [];
      const html = generateASHRAE36AuditHTML(d, { cover: true, executive: true, costEstimate: true, building: true, setpointReview: true, pointInventory: true, detailed: true });
      const host = document.createElement('div');
      host.id = 'reportPages';
      host.innerHTML = html;
      document.body.appendChild(host);
      const text = host.innerText;
      host.remove();
      const heat = (name) => ((d.buildings.find((b) => b.name === name) || { unitCounts: {} }).unitCounts.heater || 0);
      const alphaText = (/Alpha Library has [^\n]*/.exec(text) || [''])[0];
      return { text, alphaText, alpha: heat('Alpha Library'), beta: heat('Beta Library'), gamma: heat('Gamma Library'), delta: heat('Delta Library') };
    });
    const t = res.text.replace(/[\u2011\u2010]/g, '-');
    ok(res.alpha === 1, 'Alpha: only the heater program counts, one unit (CUH-20 & -21 is one program); heater points in the zone programs add no unit: ' + res.alpha);
    ok(res.beta === 1 && res.gamma === 1 && res.delta === 0, 'Beta, Gamma: a program of its own heaters is ONE heater unit (rule R13), however many heater points it has; Delta: a water heater point adds none: ' + [res.beta, res.gamma, res.delta].join(','));
    ok(!/six heaters|10 heaters/.test(t), 'no text counts the point heaters as units');
    ok(!/BAS points on another unit/.test(t), 'no "points on another unit" note: there are no such units');
    ok(/Heaters\s+1\b/.test(t), 'Alpha building table row: Heaters 1');
    ok(/The (building automation system|BAS) sends the cabinet unit heater an on\/off command\./.test(res.text) && !/enables each heater/.test(res.text), 'Alpha: the heater row has an on/off command for each heater (Matt 2026-12-09 #1 principle: a point list)');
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
