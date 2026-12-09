// tools/test-point-heaters-2026-12-04.js - heater units are counted from the heater POINTS of every row, not only from rows of category heater (2026-12-04).
// Cause it guards against: a zone row (category monitoring) that holds "CUH-18 Enable / Status" and a baseboard program that holds "Baseboard Heater 0-1.1 Amperage"
// are heaters of the building, but the report counted only rows of category heater, so the building text, the cover and the executive summary said too few heaters.
// One owner of the count: emPointHeaterUnits (equipment-matrix.js), added to unitCounts.heater by collectASHRAE36Data. SYNTHETIC project (no client data).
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
      const names = (name) => ((d.buildings.find((b) => b.name === name) || {}).pointHeaterUnits || []).map((u) => u.name).join(', ');
      const alphaText = (/Alpha Library has [^\n]*/.exec(text) || [''])[0];
      return { text, alphaText, alpha: heat('Alpha Library'), beta: heat('Beta Library'), gamma: heat('Gamma Library'), delta: heat('Delta Library'), alphaNames: names('Alpha Library'), betaNames: names('Beta Library'), gammaNames: names('Gamma Library') };
    });
    const t = res.text.replace(/[\u2011\u2010]/g, '-');
    ok(res.alpha === 2 + 4, 'Alpha: heater row (CUH-20, CUH-21) plus CUH-18, CUH-19, CUH-7, CUH-8 = 6 heaters (CUH-20 not counted twice; UH2 and UH3 have only a hand-off-auto point: no heater): ' + res.alpha + ' [' + res.alphaNames + ']');
    ok(res.beta === 2, 'Beta: two radiant heaters, each with enable, status, amperage, alarm = 2: ' + res.beta + ' [' + res.betaNames + ']');
    ok(res.gamma === 2, 'Gamma: two baseboard heaters (status 1,2 = amperage 0-1.1, 0-1.2); "Baseboard Heaters Enable" and a bare "Baseboard Heater" name none = 2: ' + res.gamma + ' [' + res.gammaNames + ']');
    ok(res.delta === 0, 'Delta: a water heater point is no heater: ' + res.delta);
    ok(/Alpha Library has six heaters\./.test(t), 'building paragraph says "Alpha Library has six heaters.": ' + ((/Alpha Library has [^.]*\./.exec(t) || [])[0] || ''));
    ok(/Alpha Library has points for [^.]*six heaters/.test(t), 'overview sentence says six heaters (Matt 2026-12-09 #1 principle: points, not "controls"): ' + ((/Alpha Library has points for[^.]*\./.exec(t) || [])[0] || ''));
    ok(/Beta Library has points for [^.]*two heaters \(Radiant Heater 1, Radiant Heater 2\)/.test(t), 'Beta overview names two heaters: ' + ((/Beta Library has points for[^.]*\./.exec(t) || [])[0] || ''));
    ok(/\b10 heaters\b/.test(t), 'executive summary counts 10 heaters (6 + 2 + 2): ' + ((/[^.]*\b\d+ heaters\b[^.]*\./.exec(t) || [])[0] || '').slice(0, 220));
    ok(/Heaters\s+6\b/.test(t), 'Alpha building table row: Heaters 6');
    ok(/Each heater has an enable point\./.test(res.text) && !/enables each heater/.test(res.text), 'Alpha: all six heaters have an enable point (own tag, or the heater row); Matt 2026-12-09 #1 principle: a point list, not "enables"');
    ok(/Heaters\s+6\b[^\n]*4 heaters have their BAS points on another unit and are not scored/.test(t), 'Alpha table line says the 4 point heaters are not scored: ' + ((/Heaters\s+6[^\n]*/.exec(t) || [])[0] || ''));
    ok(/Heaters\s+2\b[^\n]*2 heaters have their BAS points on another unit and are not scored/.test(t), 'Beta/Gamma (only point heaters): the line says they are not scored: ' + ((/Heaters\s+2[^\n]*/.exec(t) || [])[0] || ''));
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
