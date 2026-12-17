// tools/test-report-pass3-fixes-2026-12-04.js - claim check pass 3 fixes (2026-12-04). SYNTHETIC names only, headless bundled Chromium.
//   1. The terminal standard sentence says how many programs the audit read, and that the others were not read.
//   2. The schedule opportunity counts heating and cooling units only (an exhaust fan is not one).
//   3. A dedicated outdoor air unit with DX points has no coil valve gap (Full Scope prices no coil valve actuator for it).
//   4. An exhaust fan program: a point named for another fan is not a point of this fan.
//   5. The airflow measurement Impact text of a dual-duct group does not say "variable air volume".
//   6. A secondary pump point is not priced on a plant whose points show no secondary pump (and is priced when they do).
// Run: CH_TMP_ROOT=<scratch> node tools/test-report-pass3-fixes-2026-12-04.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('pass3-fixes');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof generateASHRAE36AuditHTML === 'function' && typeof buildFullScopeRows === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const r = await page.evaluate(async () => {
      const out = {};
      // 1. terminal standard text
      const key = A36_TERM_STD[0].key;
      const items = (n) => Array.from({ length: n }, (_, i) => ({ name: 'T-' + i, category: 'vav', lacks: [key] }));
      out.tsSomeT = _a36TerminalStandardText({ total: 20, read: 5, otherProgram: 15, items: items(5) }); out.tsSome = out.tsSomeT.headline;
      out.tsNoPgmT = _a36TerminalStandardText({ total: 20, read: 5, otherProgram: 0, items: items(5) });
      out.tsAllT = _a36TerminalStandardText({ total: 5, read: 5, items: items(5) }); out.tsAll = out.tsAllT.headline;
      out.tsOneT = _a36TerminalStandardText({ total: 4, read: 1, otherProgram: 3, items: items(1) }); out.tsOne = out.tsOneT.headline;
      // 4. exhaust fan config
      const fanPts = { Schedule: 'On', 'Exhaust Fan 1 Status': 'On', 'Exhaust Fan 2 Enable': 'On', 'Exhaust Fan 2 Amperage': '3', 'Exhaust Fan 1 Disabled, Status Is On': 'Off', 'Exhaust Fan 1 Runtime Hours Exceeded': 'Off' };
      out.efSecond = emExhaustFanConfig(fanPts, 'EF-2');
      out.efFirst = emExhaustFanConfig({ 'Exhaust Fan 1 Status': 'On', 'Exhaust Fan 1 Amperage': '3' }, 'EF-1');
      out.efNoNumber = emExhaustFanConfig({ 'Exhaust Fan 1 Status': 'On' }, 'Roof Fan');
      // 4b. the fan sentences name the fans that show a fact
      out.efNamed = [0, 1, 2].map((k) => _a36DetFactSentences(['reports its run status and electrical current', k === 2 ? 'reports its run status and electrical current' : 'reports its electrical current', k === 1 ? '' : 'reports its electrical current'].slice(0, 3), { one: 'The exhaust fan', each: 'Each exhaust fan' }, 'exhaust fan', ['EF-1', 'EF-2', 'EF-3']).join(' | '));
      out.efNoNames = _a36DetFactSentences(['reports its run status', ''], { one: 'The exhaust fan', each: 'Each exhaust fan' }, 'exhaust fan').join(' | ');
      // synthetic project
      const PID = 900003;
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', points: p });
      const ddPts = {};
      ['Setpoint', 'schedule', 'Zone Temp', 'Cooling PID', 'Heating PID', 'Zone Damper', 'Zone Status', 'Demand Level', 'Air Source Mode', 'Air Source Status', 'Air Source Minimum', 'Supply Temperature', 'Zone Damper / open', 'Cooling PID / Input', 'Heating PID / Input', 'Zone Damper / close', 'Low Zone Temperature', 'Set Point Adjustment', 'Cooling PID / PID out', 'Heating PID / PID out', 'High Zone Temperature', 'Primary Air Source Run', 'Virtual Zone Temperature', 'Air Source Hot Deck Supply Temp', 'Primary Air Source Cool Request', 'Primary Air Source Heat Request'].forEach((n) => (ddPts[n] = '1'));
      const rows = [
        mk('a1', 'Alpha Library', 'ahu', 'AHU-1', { 'Supply Air Temp': '55 F', 'Duct Static Pressure': '1.1 in H2O' }),
        mk('a2', 'Alpha Library', 'ef', 'EF-1', { Schedule: 'On', 'Fan Status': 'On' }),
        mk('a3', 'Alpha Library', 'doas', 'DOAS-1', { 'Supply Air Temp': '55 F', 'DX Heat Status': 'On', 'Active DX Heating Capacity': '10', 'Active DX Cooling Status': 'On' }),
        mk('a4', 'Alpha Library', 'ddvav', 'DDZ-1', Object.assign({}, ddPts)),
        mk('a5', 'Alpha Library', 'ddvav', 'DDZ-2', Object.assign({}, ddPts)),
        mk('a6', 'Alpha Library', 'chwp', 'Chilled Water Plant', { 'Chiller 1 Status': 'On', 'Chiller 1 Enable': 'On', 'Chilled Water Pump 1 VFD Status': 'On', 'Chilled Water Pump 1 VFD Enable': 'On', 'Chilled Water Loop Supply Temperature': '44 F' }),
        mk('b1', 'Beta Library', 'chwp', 'Chilled Water Plant', { 'Chiller 1 Status': 'On', 'Chiller 1 Enable': 'On', 'Secondary Pump 1 Runtime Hours Exceeded': 'Off', 'Chilled Water Loop Supply Temperature': '44 F' }),
      ];
      const allDay = { startMin: 0, stopMin: 0, startStr: '0:00', stopStr: '0:00', rawText: 'Occupied from 12:00 AM to 12:00 AM' };
      rows[0].existingSchedule = allDay;
      rows[1].existingSchedule = allDay;
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: ['Alpha Library', 'Beta Library'] });
      const d = collectASHRAE36Data(PID, '2026-12-03', null);
      // the priced gap row of the airflow sensor on the two dual-duct terminals (the shape buildCatalogRows gives it)
      const realRows = _a36ScopedCatalogRows;
      const flowRow = { id: 'hw_Alpha Library_discFlow__ddvav_1', building: 'Alpha Library', category: 'ddvav', item: 'Terminal Airflow Sensor', type: 'Controller', equipment: '2 Dual-Duct Terminals', qty: 2, lineTotal: 0, phase: 1, _pointKey: 'discFlow', g36Section: '§5.6.5' };
      window._a36ScopedCatalogRows = () => realRows(d).concat([flowRow]);
      let c;
      try {
        c = _a36DetContext(d);
      } finally {
        window._a36ScopedCatalogRows = realRows;
      }
      // 2. schedule finding
      const sched = c.model.findings.find((f) => f.key === 'schedules');
      out.sched = sched ? { units: sched.units, total: sched.total, headline: sched.headline, affected: sched.affected } : null;
      // 5. airflow impact on dual-duct units
      const flow = c.model.findings.find((f) => f.key === 'discFlow' && /dual/i.test(f.groupLabel || ''));
      out.flowImpact = flow ? flow.impact : null;
      out.flowGroups = c.model.findings.map((f) => f.groupLabel + '/' + f.key);
      // 3 and 6. the Full Scope rows (no beyond-compliance point rows: buildOptionalPointRows is removed)
      const priced = buildFullScopeRows(PID);
      out.doasValves = priced.filter((p) => p.category === 'doas' && /Valve/.test(p.item || p._pointKey || '')).map((p) => p._pointKey);
      out.schwp = priced.filter((p) => /^schwp/.test(p._pointKey || '')).map((p) => p.building + ':' + p._pointKey);
      return out;
    });

    // 1
    // Matt 2026-12-09: never "read", "checked" or a sample word; a unit with no known sequence is never counted as lacking a feature.
    ok(/^Of the 20 terminal units, five have no /.test(r.tsSome) && /The other 15 terminal units have a different setup on the building automation system\./.test(r.tsSomeT.otherNote) && !/control program/.test(r.tsSomeT.impact) && !/read|checked|sampl|recommend/i.test(r.tsSome + ' ' + r.tsSomeT.impact), 'terminal standard: 5 of 20 known -> headline counts the 5, Impact says the other 15 have different programs: ' + r.tsSome + ' // ' + r.tsSomeT.impact);
    ok(!/control program/.test(r.tsNoPgmT.impact + r.tsNoPgmT.otherNote), 'terminal standard: units without a point list of their own get no program sentence: ' + r.tsNoPgmT.impact);
    ok(/^The terminal units have /.test(r.tsAll) && !/control program/.test(r.tsAllT.impact + r.tsAllT.otherNote), 'terminal standard: all known -> no program sentence: ' + r.tsAll);
    ok(/^Of the four terminal units, one has no /.test(r.tsOne) && /The other three terminal units have a different setup on the building automation system\./.test(r.tsOneT.otherNote) && !/recommend/.test(r.tsOneT.impact), 'terminal standard: 1 of 4 known -> singular, words for counts: ' + r.tsOne + ' // ' + r.tsOneT.impact);
    // 2
    ok(r.sched && r.sched.units === 1 && r.sched.total === 1 && r.sched.headline.indexOf('The scheduled heating and cooling unit runs around the clock.') === 0 && /EF-1 also runs around the clock\.$/.test(r.sched.headline) && r.sched.affected.join() === 'AHU-1,EF-1', 'schedules: the exhaust fan is not in the heating and cooling count (1 of 1) but has its own sentence and stays an affected unit: ' + JSON.stringify(r.sched));
    // 3
    ok(r.doasValves.length === 0, 'DOAS with DX points: no coil valve priced: ' + JSON.stringify(r.doasValves));
    // 4
    ok(r.efSecond.enable && r.efSecond.current && r.efSecond.status && r.efSecond.failureAlarm && r.efSecond.runtimeAlarm, 'EF-2 (review fix A3, 2026-12-09): in a program that holds one fan, the points named Exhaust Fan 1 belong to that fan: ' + JSON.stringify(r.efSecond));
    ok(r.efFirst.status && r.efFirst.current, 'EF-1: its own points count: ' + JSON.stringify(r.efFirst));
    ok(r.efNoNumber.status, 'a fan with no number in its name keeps every point: ' + JSON.stringify(r.efNoNumber));
    ok(r.efNamed[1] === 'EF-1 reports its run status and electrical current. | EF-2 reports its electrical current.', 'fans named, one each: ' + r.efNamed[1]);
    ok(r.efNamed[0] === 'EF-1 reports its run status and electrical current. | EF-2 and EF-3 report their electrical current.', 'two fans with the same fact: plural verb and their: ' + r.efNamed[0]);
    ok(r.efNoNames === 'One of the two exhaust fans reports its run status.', 'no names given: the counted form is unchanged: ' + r.efNoNames);
    // 5
    ok(r.flowImpact && /dual-duct/.test(r.flowImpact) && !/variable air volume|VAV/i.test(r.flowImpact), 'dual-duct airflow Impact has no "variable air volume": ' + r.flowImpact);
    // 6
    ok(r.schwp.length === 0, 'Full Scope holds no secondary pump point row (a beyond-compliance point is no opportunity, Manager 2026-12-15): ' + JSON.stringify(r.schwp));
    ok(!r.schwp.some((s) => /^Alpha/.test(s)), 'no secondary pump point priced on the plant with no secondary pump point: ' + JSON.stringify(r.schwp));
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
