// tools/test-proposal-io-count-2026-12-04.js - the Compliance summary count "N control points are not in the BAS point list" adds up from
// the printed Compliance detail lines (round-3 report check, 2026-12-04). Cause it guards against: the programming-only line printed no count,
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
      sec.complianceScope = true;
      sec.fullScope = true;
      sec.costEstimate = true;
      const html = generateASHRAE36ProposalHTML(d, sec);
      const host = document.createElement('div');
      host.id = 'reportPages';
      host.innerHTML = html;
      document.body.appendChild(host);
      if (typeof _rptApplyMinFontFloor === 'function') _rptApplyMinFontFloor(host);
      host.querySelectorAll('[id^="rpt-tier-detail-"]').forEach((p) => (p.style.display = 'block'));
      const text = host.innerText;
      host.remove();
      return { text };
    });
    const lines = res.text.split('\n');
    const sum = lines.find((l) => / control points? (is|are) not in the BAS point list and needs? programming only/.test(l)) || '';
    const n = parseInt(sum, 10);
    ok(n > 0, 'Compliance summary names a point count: "' + sum.slice(0, 90) + '"');
    const from = lines.findIndex((l) => l.startsWith('Install & Programming Detail, Compliance'));
    const to = lines.findIndex((l) => l.startsWith('Install & Programming Detail, Full Scope'));
    ok(from > 0 && to > from, 'Compliance detail section found (lines ' + from + '-' + to + ')');
    let total = 0;
    lines.slice(from, to).forEach((l) => {
      const re = /(\d+) control points? not in the BAS point list/g;
      for (let m = re.exec(l); m; m = re.exec(l)) total += parseInt(m[1], 10);
    });
    ok(total === n, 'Compliance detail lines add up to the summary: ' + total + ' = ' + n);
    const twice = lines.filter((l) => /^\d+ control points? not in the BAS point list.*\(qty \d+\)/.test(l));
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
