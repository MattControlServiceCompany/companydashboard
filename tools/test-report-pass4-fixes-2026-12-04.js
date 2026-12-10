// tools/test-report-pass4-fixes-2026-12-04.js - report pass 4 fixes (2026-12-04). SYNTHETIC names only, headless bundled Chromium.
//   1. The zones sentence of the Executive Summary says why its count is lower than the zone terminal unit count: offline units are not counted.
//   2. A bracketed BAS id at the start of a unit name does not print (the one display-name function, _a36DetEquipName); other names are unchanged.
//   3. The scope line of the Service Proposal says "overrides" when more than one override is removed.
//   4. A last page that is mostly empty takes whole runs from the page before it (_a36DetBalanceTail); nothing is dropped or reordered.
// Run: CH_TMP_ROOT=<scratch> node tools/test-report-pass4-fixes-2026-12-04.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('pass4-fixes');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _a36DetEquipName === 'function' && typeof _a36DetBalanceTail === 'function' && typeof _rptA36RecommendedScope === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const r = await page.evaluate(async () => {
      const out = {};
      // 2. names
      out.n1 = _a36DetEquipName('[LZ.28] Kid Collection 114');
      out.n2 = _a36DetEquipName('[LZ.07][EXT] Exterior Lights');
      out.n3 = _a36DetEquipName('[LZ.01]');
      out.n4 = _a36DetEquipName('Room | VAV-1');
      out.n5 = _a36DetEquipName('Plain Unit [x] tail');
      out.n6 = _a36DetEquipName('[A.1] Room - VAV-2');
      out.n7 = _a36DetEquipName('AHU-1');
      out.lightName = a36LightingUnits([{ id: 'l1', category: 'lighting', equipName: '[LZ.28] Hall 1', pointsRaw: { 'Lights Relay': 'On', Schedule: 'On' } }]).map((u) => u.name).join();

      // 1. the zones sentence
      const realRows = window._a36SetpointBuildingRows;
      const mkD = () => ({
        buildings: [{ name: 'Alpha Library' }, { name: 'Beta Library' }],
        portfolio: { totalBuildings: 2 },
        _a36AuditCtx: { model: { findings: [{ kind: 'setpoint', units: 5, lib: 'Alpha Library' }, { kind: 'setpoint', units: 4, lib: 'Beta Library' }] } },
      });
      const withLeft = (left) => {
        window._a36SetpointBuildingRows = () => ({ buildingRows: [], leftOut: left, zoneTotals: {} });
        try {
          return _a36ExecSetpointScheduleSentences(mkD()).setpoints;
        } finally {
          window._a36SetpointBuildingRows = realRows;
        }
      };
      out.s0 = withLeft({});
      out.s1 = withLeft({ 'Alpha Library': [{ name: 'T-1', offline: true }, { name: 'T-2', offline: false }] });
      out.s2 = withLeft({ 'Alpha Library': [{ name: 'T-1', offline: true }], 'Beta Library': [{ name: 'T-3', offline: true }] });

      // 3. override plural
      const PID = 900961;
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      const rows = [mk('a1', 'Alpha Library', 'ahu', 'AHU-A', { 'Supply Air Temp': '55.2 F' }), mk('a2', 'Alpha Library', 'ahu', 'AHU-B', { 'Supply Air Temp': '55.2 F' }), mk('b1', 'Beta Library', 'ahu', 'AHU-C', { 'Supply Air Temp': '55.2 F' })];
      projects.push({ id: PID, name: 'Synthetic Pass Four District', client: 'Synthetic Pass Four District', type: 'K-12', start: '2025-01-01' });
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: ['Alpha Library', 'Beta Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      const real = window._a36OpportunityList;
      const S = (b, key, kind, units, label, aff) => ({ bName: b, lib: b, key, kind, label: label || key + ' label', units, affected: aff || [], missingKeys: [], groupLabel: kind === 'building' ? 'Building-wide' : 'Group' });
      const stub = real(collectASHRAE36Data(PID, '2026-12-04', null)).concat([
        S('Alpha Library', 'satOverride', 'building', 2, 'Supply air temperature reset overridden', ['AHU-A - Alpha', 'AHU-B - Alpha']),
        S('Beta Library', 'satOverride', 'building', 1, 'Supply air temperature reset overridden', ['AHU-C - Beta']),
      ]);
      window._a36OpportunityList = () => stub;
      try {
        const scope = _rptA36RecommendedScope(collectASHRAE36Data(PID, '2026-12-04', null));
        out.scope = [];
        scope.libs.forEach((L) => L.lines.forEach((ln) => out.scope.push(L.name + ' :: ' + ln.text)));
      } finally {
        window._a36OpportunityList = real;
      }

      // 4. balancing a short last page
      const tk = (id, h, keepNext, extra) => Object.assign({ id: id, estH: h, keepNext: !!keepNext, html: id }, extra || {});
      const prev = [tk('title', 100, false, { chapterStart: true }), tk('p1', 200), tk('p2', 200), tk('h', 30, true), tk('item1', 60)];
      const tail = [tk('item2', 60)];
      const chunks = [prev.slice(), tail.slice()];
      _a36DetBalanceTail(chunks, 700);
      out.balIds = chunks.map((c) => c.map((t) => t.id).join(','));
      // a table row or a figure in the run stops the move; a full-enough tail is left alone
      const c2 = [[tk('t0', 100), tk('r1', 30, false, { tbl: {} })], [tk('x', 20)]];
      _a36DetBalanceTail(c2, 700);
      out.balTbl = c2.map((c) => c.length).join(',');
      const c3 = [[tk('a', 100), tk('b', 200)], [tk('c', 400)]];
      _a36DetBalanceTail(c3, 700);
      out.balFull = c3.map((c) => c.length).join(',');
      return out;
    });

    // 2
    ok(r.n1 === 'Kid Collection 114', 'a leading bracketed id does not print: ' + r.n1);
    ok(r.n2 === 'Exterior Lights', 'two bracketed ids at the start do not print: ' + r.n2);
    ok(r.n3 === '[LZ.01]', 'a name that is only a bracketed id stays: ' + r.n3);
    ok(r.n4 === 'VAV-1 (Room)', 'the Room | TAG rule is unchanged: ' + r.n4);
    ok(r.n5 === 'Plain Unit [x] tail', 'brackets inside a name stay: ' + r.n5);
    ok(r.n6 === 'VAV-2 (Room)', 'the id is removed before the Room - TAG rule: ' + r.n6);
    ok(r.n7 === 'AHU-1', 'a plain name is unchanged: ' + r.n7);
    ok(r.lightName === 'Hall 1', 'the lighting unit name uses the one display-name function: ' + r.lightName);
    // 1
    ok(/nine zones have setpoints that differ from these\.$/.test(r.s0) && !/offline/.test(r.s0), 'no offline unit: the sentence is unchanged: ' + r.s0);
    ok(/nine zones \(not counted: one terminal unit has no setpoint values in the point list\) have setpoints that differ from these\.$/.test(r.s1), 'one offline unit is named as the reason (an online left-out unit is not counted): ' + r.s1);
    ok(/nine zones \(not counted: two terminal units have no setpoint values in the point lists\) have /.test(r.s2), 'the offline units of every library are counted: ' + r.s2);
    // 3
    ok(r.scope.some((t) => /^Alpha Library :: .*Fix: remove the manual overrides on the supply air temperature setpoint\.$/.test(t)), 'two overrides on one line: "overrides": ' + JSON.stringify(r.scope));
    ok(r.scope.some((t) => /^Beta Library :: .*Fix: remove the manual override on the supply air temperature setpoint\.$/.test(t)), 'one override: "override": ' + JSON.stringify(r.scope));
    // 4
    ok(r.balIds[0] === 'title,p1,p2' && r.balIds[1] === 'h,item1,item2', 'the last run (heading with its item) moves whole, in order: ' + r.balIds.join(' | '));
    ok(r.balTbl === '2,1', 'a run with a table row does not move: ' + r.balTbl);
    ok(r.balFull === '2,1', 'a last page that is already half full is left alone: ' + r.balFull);
    ok(errs.length === 0, 'no page errors ' + errs.slice(0, 2).join('|'));
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
