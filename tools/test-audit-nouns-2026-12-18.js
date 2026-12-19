// tools/test-audit-nouns-2026-12-18.js - the Audit Report (Simple and Detailed) and the Service Proposal say library / libraries when every site is a library, else building / buildings,
// with the singular for one (2026-12-18, Matt: a library client reads "library"); the schedule column of the setpoint table has no internal data words; every row label of the
// Work by Opportunity Type table is in sentence case.
// SYNTHETIC project (fake names), headless bundled Chromium (never Edge). Run: CH_TMP_ROOT=<scratch> node tools/test-audit-nouns-2026-12-18.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('audit-nouns', { viewport: { width: 1920, height: 1080 } });
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof generateASHRAE36AuditHTML === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    let pid = 920000;
    const make = async (kind, count, detailed) => {
      pid++;
      return page.evaluate(async (a) => {
        const full = { 'Supply Air Temp': '55.2 °F', 'Return Air Temp': '72.1 °F', 'Duct Static Pressure': '1.1 in H2O', 'Outside Air Temp': '61 °F' };
        const zone = { 'Zone Temp': '72.4 °F', 'Zone Cooling Setpoint': '74', 'Zone Heating Setpoint': '70' };
        const rows = [];
        const names = [];
        for (let i = 1; i <= a.count; i++) {
          const name = 'Sample ' + a.kind + ' ' + i;
          names.push(name);
          rows.push({ id: 'a' + i, building: name, category: 'ahu', equipName: 'AHU-1', location: '', controllerType: 'Sample Controller', points: full });
          rows.push({ id: 'v' + i, building: name, category: 'vav', equipName: 'VAV-101', location: '', controllerType: 'Sample Controller', points: zone });
        }
        projects.push({ id: a.pid, name: 'Synthetic Client', client: 'Synthetic Client', type: 'K-12', start: '2025-01-01' });
        await sset('en_eqmatrix_' + a.pid, { rows: rows, importedAt: null, buildings: names });
        await sset('en_audit_' + a.pid, { findings: [], edits: {}, evidence: {} });
        const data = collectASHRAE36Data(a.pid, '2026-12-18', null);
        const html = generateASHRAE36AuditHTML(data, { cover: true, executive: true, costEstimate: true, building: true, setpointReview: true, detailed: a.detailed });
        const host = document.createElement('div');
        host.innerHTML = html;
        const text = host.textContent.replace(/\s+/g, ' ');
        return text;
      }, { pid, kind, count, detailed });
    };
    // The words of the client's sites that must read "library" when every site is a library, and "building" otherwise. The generic sequence texts (a physical building in "what the building needs")
    // and the equipment names "building automation system", "building power meter" are not site words and stay.
    for (const detailed of [false, true]) {
      const style = detailed ? 'Detailed' : 'Simple';
      for (const count of [1, 3]) {
        const lib = await make('Library', count, detailed);
        ok(new RegExp(count + ' ?' + (count === 1 ? 'Library' : 'Libraries') + ' Assessed').test(lib) && !/Buildings? Assessed/.test(lib), style + ' audit, ' + count + ' library site(s): cover card "' + count + ' Library/Libraries Assessed"');
        ok(/Library Readiness/.test(lib) && !/Building Readiness/.test(lib), style + ' audit, ' + count + ' library site(s): "Library Readiness", not "Building Readiness"');
        ok(!/Per-Building/.test(lib), style + ' audit, ' + count + ' library site(s): no "Per-Building"');
        ok(!/(of|in) each building|building averages|building is in use|the building lacks|at building level|for this building/i.test(lib), style + ' audit, ' + count + ' library site(s): no site "building" phrase');
        const sch = await make('School', count, detailed);
        ok(/Building Readiness/.test(sch) && !/Library Readiness/.test(sch), style + ' audit, ' + count + ' school site(s): "Building Readiness"');
        ok(!/\blibrar(y|ies)\b/i.test(sch.replace(/library names/gi, '')), style + ' audit, ' + count + ' school site(s): no "library"');
      }
    }
    // the sentences with a count (Simple setpoint review): "1 library" / "3 libraries"
    const one = await make('Library', 1, false);
    const three = await make('Library', 3, false);
    ok(/\b1 library\b/.test(one) && !/\b1 libraries\b/.test(one), 'Simple audit, one library: "1 library"');
    ok(/\b3 libraries \|/.test(three), 'Simple audit, three libraries: "3 libraries |"');
    ok(/each library with the Control Service Company/.test(three) && /library averages/.test(three) && /while the library is in use/.test(three), 'Simple audit: the setpoint review text says each library, library averages, while the library is in use');
    // the schedule column of the setpoint table (Simple)
    const simple = await make('Library', 3, false);
    ok(!/as imported|no times in the schedule data/.test(simple), 'Simple setpoint table: no "as imported", no "no times in the schedule data"');
    // sentence case of the row labels
    const cases = await page.evaluate(() => ['Supply Air Temperature Reset', 'Occupancy-Based Ventilation', 'Return Air Enthalpy point missing', 'Zone setpoints differ from standard', 'Room CO2 sensors', 'Supply fan VFDs', 'Damper Position Control (Outdoor/Return Air Actuators) point missing', 'ASHRAE 36 sequences'].map(_rptA36SentenceCase));
    ok(cases.join(' | ') === 'Supply air temperature reset | Occupancy-based ventilation | Return air enthalpy point missing | Zone setpoints differ from standard | Room CO2 sensors | Supply fan VFDs | Damper position control (outdoor/return air actuators) point missing | ASHRAE 36 sequences', 'sentence case keeps acronyms: ' + cases.join(' | '));
    ok(errs.length === 0, 'no page errors ' + errs.slice(0, 2).join('|'));
  } catch (e) {
    console.log('FAIL exception: ' + (e && e.stack ? e.stack : e));
    fails++;
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
