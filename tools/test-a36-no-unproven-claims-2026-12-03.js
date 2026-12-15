// tools/test-a36-no-unproven-claims-2026-12-03.js - the report makes no "lacks" claim a raw point contradicts, and prints no cause or effect the data does not prove.
// SYNTHETIC project, headless bundled Chromium. Run: CH_TMP_ROOT=<scratch> node tools/test-a36-no-unproven-claims-2026-12-03.js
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
// Rule 2: the generator source holds none of these effect or cause sentences.
const src = fs.readFileSync(path.join(ROOT, 'app', 'report-engine.js'), 'utf8');
for (const [label, re] of [
  ['"runs at full speed all the time"', /runs at full speed all the time/],
  ['"no variable frequency drive" in a sentence', /' no variable frequency drive on '/],
  ['"cannot run as the standard writes"', /cannot run as the standard writes/],
  ['"most clients prefer"', /most clients prefer/],
  ['"lights stay on in empty rooms"', /lights stay on in empty rooms/],
  ['"the standard sequence cannot run as written"', /the standard sequence cannot run as written/],
]) ok(!re.test(src), 'rule 2: the generator has no ' + label);
(async () => {
  const ctx = await launchBrowser('a36-no-unproven');
  try {
    const page = await ctx.newPage();
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof collectASHRAE36Data === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const out = await page.evaluate(async () => {
      const PID = 900002;
      const projects = JSON.parse(localStorage.getItem('en_projects') || '[]');
      const ahu = (id, name, pts) => ({ id, building: 'Gamma Library', category: 'ahu', equipName: name, location: '', controllerType: 'Sample Controller', points: pts, pointsRaw: pts });
      const base = { 'Supply Air Temp': '55 F', 'Return Air Temp': '72 F', 'Duct Static Pressure': '1.1 in H2O', 'Outside Air Temp': '61 F' };
      const rows = [
        // "Supply Fan Percentage" may be a fan enable or speed point: a possible match, so the report must not say the unit lacks the supply fan enable
        ahu('r1', 'AHU-1', Object.assign({}, base, { 'Supply Fan Percentage': '40' })),
        ahu('r2', 'AHU-2', base),
      ];
      projects.push({ id: PID, name: 'Synthetic Check District', client: 'Synthetic', type: 'K-12', start: '2025-01-01' });
      await DB.set('en_eqmatrix_' + PID, { rows, importedAt: null, buildings: ['Gamma Library'] });
      const d = collectASHRAE36Data(PID, '2026-12-03', null);
      const eq = d.buildings[0].equipResults;
      const missingKeys = (n) => eq.find((e) => e.name === n).compliance.missingPoints.map((m) => m.categoryKey);
      const scoreRows = {};
      const maps = typeof emLoadCustomMappings === 'function' ? emLoadCustomMappings(PID) : [];
      a36ScoreBuilding(PID, rows, maps, (row, terms) => {
        scoreRows[row.equipName] = { required: terms.ptsRequired, matched: terms.ptsMatched, missing: terms.result.missingPoints.length, held: (terms.result.heldBackPoints || []).length };
      });
      // The Service Proposal builds its scope and price rows from the same data (buildFullScopeRows): AHU-1 must not appear as lacking the supply fan enable.
      const proposalRows = buildFullScopeRows(PID);
      const proposalText = JSON.stringify(proposalRows);
      const sfEnableRows = (proposalRows || []).filter((r) => /_sfEnable_/.test(String(r.id)) || /supply fan (enable|start|command)/i.test(String(r.item)));
      const sfEnableUnits = sfEnableRows.map((r) => JSON.stringify(r)).join(' ');
      return { a1: missingKeys('AHU-1'), a2: missingKeys('AHU-2'), checks: d.pointChecks, scoreRows, proposalRowCount: (proposalRows || []).length, sfEnableUnits, proposalNamesAhu1: sfEnableRows.some((r) => r.qty >= 2 || /AHU-1/.test(String(r.equipment))), sfEnableItems: sfEnableRows.map((r) => r.item + ' (' + r.equipment + ')') };
    });
    const ahu1Held = out.checks.contradicted.filter((c) => /AHU-1/.test(c.unit));
    ok(ahu1Held.some((c) => c.key === 'sfEnable' && c.candidates.indexOf('Supply Fan Percentage') > -1), 'rule 1: the unit with a "Supply Fan Percentage" point is listed as a held-back claim for the supply fan enable');
    ok(out.a1.indexOf('sfEnable') === -1, 'rule 1: a "lacks the supply fan enable" claim is not made for the unit with a possible matching raw point (' + out.a1.join(',') + ')');
    ok(out.a2.indexOf('sfEnable') > -1, 'rule 1: a unit with no such point keeps its own result (' + out.a2.join(',') + ')');
    // Ruling 1: a held-back claim does not lower the score. Required - matched = the printed missing count.
    for (const name of ['AHU-1', 'AHU-2']) {
      const r = out.scoreRows[name];
      ok(r.required - r.matched === r.missing, 'ruling 1: ' + name + ' score gap (' + (r.required - r.matched) + ') equals the printed missing count (' + r.missing + ')');
    }
    ok(out.scoreRows['AHU-1'].held > 0, 'ruling 1: the held-back claim of AHU-1 is recorded (' + out.scoreRows['AHU-1'].held + ')');
    // Proposal data (Manager 2026-12-03): the Service Proposal rows are built from the same data and make no "lacks" claim a raw point contradicts.
    ok(out.proposalRowCount > 0, 'proposal: the Proposal scope rows are built (' + out.proposalRowCount + ' rows)');
    ok(!out.proposalNamesAhu1, 'proposal: no Proposal row says AHU-1 lacks the supply fan enable');
    console.log('INFO Proposal rows for the supply fan enable: ' + (JSON.stringify(out.sfEnableItems) || 'none'));
    // Manager 2026-12-07 (number audit 4b3b5df5): the exterior unit is judged by its own points; a photocell point on an interior unit does not answer for it (replaces the 2026-12-03 rule).
    const photo = await page.evaluate(() => {
      const mk = (id, name, pts) => ({ id, building: 'Delta Hall', location: '', equipName: name, equipType: name, category: 'lighting', subtype: '', points: Object.assign({}, pts), pointsRaw: Object.assign({}, pts) });
      const ext = mk('x1', 'Exterior Lighting', { Schedule: 'On', 'Load 1 CMD': '1' });
      const zone = mk('x2', '[LZ.28] Reading Room 114', { Schedule: 'On', 'Occupied Control Mode': 'Auto', 'Exterior Photocell': '1', 'Load 1 CMD': '1' });
      const extOwn = mk('x3', 'Exterior Lighting', { Schedule: 'On', 'Load 1 CMD': '1', 'Exterior Photocell': '1' });
      const zonePlain = mk('x4', '[LZ.29] Reading Room 115', { Schedule: 'On', 'Occupied Control Mode': 'Auto', Photocell: '1', 'Load 1 CMD': '1' });
      const plainZone = a36LightingFacts([ext, zonePlain]);
      const withZone = a36LightingFacts([ext, zone]);
      const alone = a36LightingFacts([ext]);
      const own = a36LightingFacts([extOwn, zone]);
      return { withZone: withZone.opps.map((o) => o.key), alone: alone.opps.map((o) => o.key), own: own.opps.map((o) => o.key), plainZone: plainZone.opps.map((o) => o.key), withZoneNames: withZone.opps.filter((o) => o.key === 'lightingPhotocell').map((o) => o.names.join(',')) };
    });
    // Manager 2026-12-14 (photocell review 9be2cdc0): a point named "Exterior Photocell" on ANY unit of the library stops the photocell opportunity; a plain photocell point on an interior unit still does not.
    ok(photo.withZone.indexOf('lightingPhotocell') === -1, 'photocell: an "Exterior Photocell" point on another (interior) unit of the library stops the photocell opportunity (' + photo.withZone.join(',') + ')');
    ok(photo.plainZone.indexOf('lightingPhotocell') > -1 && photo.withZoneNames.length === 0, 'photocell: a photocell point not named exterior on an interior unit does not answer for the exterior unit, the claim stays (' + photo.plainZone.join(',') + ')');
    ok(photo.own.indexOf('lightingPhotocell') === -1, 'photocell: an exterior unit with its own photocell point has no claim (' + photo.own.join(',') + ')');
    ok(photo.alone.indexOf('lightingPhotocell') > -1, 'photocell: with no photocell point in the building the claim stays (' + photo.alone.join(',') + ')');
  } finally {
    await ctx.close();
  }
  console.log(fails ? '\n' + fails + ' FAILED' : '\nAll passed');
  process.exit(fails ? 1 : 0);
})();
