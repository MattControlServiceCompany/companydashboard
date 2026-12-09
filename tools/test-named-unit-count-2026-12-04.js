// tools/test-named-unit-count-2026-12-04.js - the Audit Report counts the UNITS an equipment row names, not the rows (round-4 report check, 2026-12-04).
// Cause it guards against: a heater row "UH-1 & UH-2" is two heaters; the overview, the type paragraph, the building table and the summary totals counted one.
// One owner of the count: emNamedUnitCount (equipment-matrix.js). Same-prefix tags joined by "&" count; another type, a room list or anything unclear is one.
// SYNTHETIC project. Run: CH_TMP_ROOT=<scratch> node tools/test-named-unit-count-2026-12-04.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('named-unit-count');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof generateASHRAE36AuditHTML === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const res = await page.evaluate(async () => {
      const row = (id, b, category, name, p) => ({ id, building: b, category, equipName: name, location: '', controllerType: 'Sample Controller', points: p || { 'Unit Heater Status': 'Off', 'Zone Temp': '70 F' } });
      const rows = [
        row('h1', 'Alpha Library', 'heater', 'UH-1 & UH-2'),
        row('h2', 'Alpha Library', 'heater', 'UH-3'),
        row('h3', 'Beta Library', 'heater', 'Entry 1 | CUH-20 & -21'),
        row('v1', 'Gamma Library', 'vav', 'Study 115/116/108/107', { 'Zone Temp': '72.4 F', 'Zone Cooling Setpoint': '74', 'Zone Heating Setpoint': '70' }),
        row('v2', 'Gamma Library', 'vav', 'Women 120 / Men 119', { 'Zone Temp': '72.4 F', 'Zone Cooling Setpoint': '74', 'Zone Heating Setpoint': '70' }),
      ];
      const pid = 900205;
      projects.push({ id: pid, name: 'Synthetic Named Units', client: 'Synthetic Named Units', type: 'Library', start: '2025-01-01' });
      await sset('en_eqmatrix_' + pid, { rows, importedAt: null, buildings: ['Alpha Library', 'Beta Library', 'Gamma Library'] });
      const d = collectASHRAE36Data(pid, '2026-12-03', null);
      d._a36PictureMap = [];
      const html = generateASHRAE36AuditHTML(d, { cover: true, executive: true, costEstimate: true, building: true, setpointReview: true, pointInventory: true, detailed: true });
      const host = document.createElement('div');
      host.id = 'reportPages';
      host.innerHTML = html;
      document.body.appendChild(host);
      const text = host.innerText;
      host.remove();
      const counts = (typeof emNamedUnitCount !== 'function' ? [] : ['UH-1 & UH-2', 'UH-3', 'CUH-20 & -21', 'CUH-20 & CUH-21', 'UH-1 and UH-2', 'UH-1 & CUH-2', 'AHU-1 & ERV-1', 'Study 115/116/108/107', 'Women 120 / Men 119', 'AHU-1 / AHU-2 / ERV-1', 'UH-1, UH-2 & UH-3'].map((n) => n + '=' + emNamedUnitCount(n)));
      return { text, counts, total: d.portfolio.totalEquip, rowsTotal: d.buildings.reduce((s, b) => s + b.equipCount, 0), unitCounts: d.buildings.map((b) => b.unitCounts) };
    });
    const t = res.text.replace(/[\u2011\u2010]/g, '-');
    const has = (re) => (re.exec(t) || [])[0] || '';
    ok(res.counts.join(' ') === 'UH-1 & UH-2=2 UH-3=1 CUH-20 & -21=2 CUH-20 & CUH-21=2 UH-1 and UH-2=2 UH-1 & CUH-2=1 AHU-1 & ERV-1=1 Study 115/116/108/107=1 Women 120 / Men 119=1 AHU-1 / AHU-2 / ERV-1=1 UH-1, UH-2 & UH-3=1', 'emNamedUnitCount of the name forms: ' + res.counts.join(' | '));
    ok(/has points for three heaters \(UH-1 & UH-2, UH-3\)/.test(t), 'overview: "has points for three heaters (UH-1 & UH-2, UH-3)" (Matt 2026-12-09 #1 principle: points, not "controls"): ' + has(/Alpha Library has points for[^.]*\./));
    ok(/Alpha Library has three heaters\./.test(t), 'type paragraph: "Alpha Library has three heaters." ' + has(/Alpha Library has [a-z]+ heaters?\./));
    const alphaPara = has(/Alpha Library has three heaters[.][^\n]*/);
    ok(!/The heater\b/.test(alphaPara) && !/one heater\b/.test(alphaPara), 'type paragraph of three heaters says no "The heater" or "one heater": ' + alphaPara.slice(0, 160));
    ok(/Beta Library has two heaters\./.test(t), 'shorthand "CUH-20 & -21": "Beta Library has two heaters." ' + has(/Beta Library has [a-z]+ heaters?\./));
    ok(/two VAV terminal units|two variable air volume terminal units|two [^.,]*terminal units/.test(t.split('Gamma Library has points for')[1] || ''), 'room slash names stay one unit each (two terminal units)');
    ok(res.total === 3 + 2 + 2 && res.rowsTotal === 5, 'summary total counts units, rows stay the score weight: totalEquip ' + res.total + ' (rows ' + res.rowsTotal + ')');
    ok(/Control Service Company reviewed 7 pieces of equipment/.test(t), 'executive summary: "reviewed 7 pieces of equipment": ' + has(/reviewed [^.]*pieces of equipment/));
    ok(/\b5 heaters\b/.test(t), 'executive summary names 5 heaters: ' + has(/[^.]*\b\d+ heaters\b[^.]*\./));
    const alpha = /Heaters\s+3\b/.test(t) && /Heaters\s+2\b/.test(t);
    ok(alpha, 'building tables: Alpha 3 heaters, Beta 2 heaters');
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
