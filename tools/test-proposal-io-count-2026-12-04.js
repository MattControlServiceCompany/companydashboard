// tools/test-proposal-io-count-2026-12-04.js - the Compliance count of control points that are not in the BAS point list (the Other work table of the Service Proposal work pages) adds up from
// the Compliance cells of the type tables ("Add N control points to the BAS") (round-3 report check, 2026-12-04). Cause it guards against: the programming-only line printed no count,
// so 41 in the summary could not be rebuilt from the 9 points on the priced lines. Also: a line that names its count does not repeat it as "(qty N)".
// SYNTHETIC project. Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-io-count-2026-12-04.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('proposal-io-count');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof generateASHRAE36ProposalHTML === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const res = await page.evaluate(async () => {
      const ahu = (id, b, name, sub, p) => ({ id, building: b, category: 'ahu', subtype: sub, equipName: name, location: '', controllerType: 'Sample Controller', points: p });
      const vav = (id, b, name, p) => ({ id, building: b, category: 'vav', equipName: name, location: '', controllerType: 'Sample Controller', points: p });
      const p2 = { 'Supply Air Temp': '55 F', 'Return Air Temp': '72 F', 'Duct Static Pressure': '1' };
      const zone = { 'Zone Temp': '72.4 F', 'Zone Cooling Setpoint': '74', 'Zone Heating Setpoint': '70' };
      const rows = [];
      ['Alpha Hall', 'Beta Hall', 'Gamma Hall'].forEach((b, bi) => {
        for (let a = 1; a <= 3; a++) rows.push(ahu('a' + bi + a, b, 'AHU-' + bi + a, 'mz', p2));
        for (let v = 1; v <= 10; v++) rows.push(vav('v' + bi + '_' + v, b, 'VAV-' + bi + '_' + v, zone));
      });
      const pid = 900204;
      projects.push({ id: pid, name: 'Synthetic IO Count', client: 'Synthetic IO Count', type: 'K-12', start: '2025-01-01' });
      await sset('en_eqmatrix_' + pid, { rows, importedAt: null, buildings: ['Alpha Hall', 'Beta Hall', 'Gamma Hall'] });
      const d = collectASHRAE36Data(pid, '2026-12-03', null);
      const sec = {};
      (ASHRAE36_SECTIONS.proposal || []).forEach((s) => (sec[s.key] = s.defaultOn !== false));
      sec.costEstimate = true;
      const html = generateASHRAE36ProposalHTML(d, sec);
      const host = document.createElement('div');
      host.id = 'reportPages';
      host.innerHTML = html;
      document.body.appendChild(host);
      if (typeof _rptApplyMinFontFloor === 'function') _rptApplyMinFontFloor(host);
      const text = host.innerText;
      // the Compliance column of every type table (header Library | Equipment | Recommended | Compliance | Full Scope)
      let inside = 0;
      host.querySelectorAll('table').forEach((t) => {
        const heads = [...t.querySelectorAll('th')].map((h) => h.textContent.trim());
        const col = heads.length === 5 && heads[0] === 'Library' && heads[3] === 'Compliance' ? 3 : -1;
        if (col < 0) return;
        t.querySelectorAll('tr').forEach((tr) => {
          const cell = tr.querySelectorAll('td')[col];
          if (!cell) return;
          const re = /Add (\d+) control points? to the BAS/g;
          for (let m = re.exec(cell.textContent); m; m = re.exec(cell.textContent)) inside += parseInt(m[1], 10);
        });
      });
      const other = [...host.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim())).filter((c) => /^Control points that are not in the BAS point list/.test(c[0]))[0] || [];
      host.remove();
      return { text, inside, other };
    });
    const cell = res.other[2] || '';
    const m = /^(\d+)(?:: (\d+) priced as separate cost lines and (\d+) included in the device prices|, all included in the device prices|, each priced as a separate cost line)$/.exec(cell);
    ok(!!m, 'the Other work table names the Compliance count of control points: "' + cell + '"');
    const total = m ? parseInt(m[1], 10) : -1;
    const insideStated = m ? (m[3] !== undefined ? parseInt(m[3], 10) : /all included in the device prices/.test(cell) ? total : 0) : -1;
    ok(insideStated === res.inside, 'the points inside device lines (' + insideStated + ') add up from the "Add N control points to the BAS" lines of the Compliance column (' + res.inside + ')');
    const twice = res.text.split('\n').filter((l) => /^\d+ control points? not in the BAS point list.*\(qty \d+\)/.test(l));
    ok(twice.length === 0, 'no line repeats its count as (qty N): ' + twice.join(' | '));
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
