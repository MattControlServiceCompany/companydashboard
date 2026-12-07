// tools/test-a36-effect-text.js: the Effect column of the Opportunities Summary of the Audit Report names the fact only (Matt 2026-12-03):
// a missing point names the point, a sequence names the sequence, no printed effect or impact states an inferred result. SYNTHETIC rows only.
// Run: CH_TMP_ROOT=<scratch> node tools/test-a36-effect-text.js   (exit 0 = all pass)
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
(async () => {
  const ctx = await launchBrowser('a36-effect-text');
  let fails = 0;
  const ok = (c, m) => {
    if (!c) fails++;
    console.log((c ? 'PASS ' : 'FAIL ') + m);
  };
  const errs = [];
  try {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app|localhost/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof a36LightingFacts === 'function' && typeof collectASHRAE36Data === 'function' && typeof _a36DetSummaryTokens === 'function', null, { timeout: 30000 });
    const r = await page.evaluate(() => {
      const PID = 'synthetic-effect-text';
      const mk = (id, bld, name, cat, pts) => ({ id, building: bld, location: '', equipName: name, equipType: name, category: cat, subtype: '', points: Object.assign({}, pts), pointsRaw: Object.assign({}, pts), checks: {}, schema: 2, bacnetLocation: '' });
      const ahuPts = { 'Supply Air Temp': '55', 'Return Air Temp': '72', 'Supply Fan Status': 'On', 'Supply Fan Speed': '60' };
      const zone = { Schedule: 'On', 'Occupied Control Mode': 'Auto', 'Unoccupied Control Mode': 'Auto', 'Occupancy Sensor Status': 'On', 'Load 1-3 CMD': '2', relayXXX: '0' };
      const rows = [
        mk('a1', 'Alpha Hall', 'AHU-1', 'ahu', ahuPts),
        mk('a2', 'Alpha Hall', 'AHU-2', 'ahu', ahuPts),
        mk('a3', 'Alpha Hall', 'AHU-3', 'ahu', ahuPts),
        mk('v1', 'Alpha Hall', 'VAV-1', 'vav', { 'Zone Temp': '70', 'Damper Position': '40' }),
        mk('l3', 'Alpha Hall', 'Exterior Lighting', 'lighting', { Schedule: 'On', 'Load 1 CMD': '1' }),
        mk('l7', 'Alpha Hall', 'LZ-01 Lobby', 'lighting', { Schedule: 'On', relayXXX: '0' }),
      ];
      const store = { rows: rows, importedAt: null, buildings: [] };
      const realLoad = emLoadMatrix;
      window.emLoadMatrix = (pid) => (pid === PID ? store : realLoad(pid));
      const d = collectASHRAE36Data(PID);
      const cx = _a36DetContext(d);
      const list = cx.model.findings;
      const toks = _a36DetSummaryTokens(cx, 5);
      const cells = toks.filter((t) => t.type === 'row').map((t) => {
        const tr = document.createElement('table');
        tr.innerHTML = '<tbody>' + t.html + '</tbody>';
        return Array.from(tr.querySelectorAll('td')).map((td) => td.textContent.trim());
      });
      const inferred = /\b(save|saves|saving|reduc|less|cut|cuts|lower|lowers|freeb|slow|slows|waste|wasted|efficien|avoid|prevent|only when|run only|matched to)/i;
      const allPhrases = []
        .concat(A36_DET_OVERRIDE.map((o) => o.effect), [A36_TERM_STD_EFFECT])
        .concat(list.map((f) => f.effect));
      return {
        gapEffectFields: Object.keys(ASHRAE36_GAP_DESCRIPTIONS).filter((k) => ASHRAE36_GAP_DESCRIPTIONS[k].effect),
        inferred: allPhrases.filter((x) => !x || inferred.test(String(x))),
        overrideMissing: A36_DET_OVERRIDE.filter((o) => !o.effect).map((o) => o.key),
        seqPlainInferred: Object.keys(ASHRAE36_SEQUENCE_PLAIN).filter((k) => /\b(reduce|reduces|save|saves|less energy|wasting|waste)\b/i.test(ASHRAE36_SEQUENCE_PLAIN[k])),
        keys: list.map((f) => [f.kind, f.key, f.effect, f.label, f.impact || '']),
        cells: cells,
      };
    });
    ok(r.gapEffectFields.length === 0, 'ASHRAE36_GAP_DESCRIPTIONS holds no effect text (facts only, Matt 2026-12-03): ' + r.gapEffectFields.join(','));
    ok(r.overrideMissing.length === 0, 'every override of A36_DET_OVERRIDE has an effect phrase');
    ok(r.inferred.length === 0, 'no printed effect phrase states an inferred result: ' + JSON.stringify(r.inferred));
    ok(r.seqPlainInferred.length === 0, 'the sequence descriptions state no effect on energy: ' + r.seqPlainInferred.join(','));
    ok(r.keys.length > 0 && r.keys.every((k) => k[2]), 'every opportunity of the model has an effect phrase');
    ok(r.keys.filter((k) => k[0] === 'seq').every((k) => k[2] === 'Control sequence'), 'a sequence names its kind: ' + JSON.stringify(r.keys.filter((k) => k[0] === 'seq').map((k) => k[2])));
    ok(r.keys.filter((k) => k[0] === 'sensor').every((k) => k[2] === 'Missing point'), 'a missing point states the fact: ' + JSON.stringify(r.keys.filter((k) => k[0] === 'sensor').map((k) => k[2])));
    ok(r.keys.filter((k) => k[4] && k[0] === 'sensor').every((k) => /^This point is required for /.test(k[4])), 'an Impact line states only what the point is required for: ' + JSON.stringify(r.keys.filter((k) => k[4] && k[0] === 'sensor' && !/^This point is required for /.test(k[4])).map((k) => k[4])));
    const eff = (kind, key) => r.keys.filter((k) => k[0] === kind && (key === null || k[1] === key)).map((k) => k[2]);
    ok(eff('building', 'powerMeter').join() === 'Missing meter', 'the power meter: ' + eff('building', 'powerMeter').join());
    ok(eff('sensor', null).length > 0, 'a missing point opportunity exists in the synthetic project: ' + JSON.stringify(eff('sensor', null)));
    ok(r.cells.length === r.keys.length && r.cells.every((c) => c.length === 5 && c[4]), 'every Opportunities Summary row prints its phrase in the Effect cell');
    ok(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  } finally {
    await ctx.close();
  }
  console.log(fails ? 'FAILED ' + fails : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
