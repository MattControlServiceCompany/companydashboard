// tools/test-named-unit-count-2026-12-04.js - one BAS program (equipment row) is one unit, whatever its name names (Matt 2026-12-09).
// Cause it guards against: the 2026-12-04 rule counted "UH-1 & UH-2" as two heaters; Matt 2026-12-09: "It's 1 graphic page, 1 program, 1 logic page...
// we should just consider that 1 unit". A unit total must not move with how a program is named or its points are mapped.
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
      return { text, total: d.portfolio.totalEquip, rowsTotal: d.buildings.reduce((s, b) => s + b.equipCount, 0), unitCounts: d.buildings.map((b) => b.unitCounts) };
    });
    const t = res.text.replace(/[\u2011\u2010]/g, '-');
    const has = (re) => (re.exec(t) || [])[0] || '';
    ok(/includes two unit heaters \(UH-1 & UH-2, UH-3\)/.test(t), 'overview: two heater programs = two heaters: ' + has(/Alpha Library includes[^.]*\./));
    ok(/Alpha Library has two unit heaters\./.test(t), 'type paragraph (Matt 2026-12-10: the heater type): "Alpha Library has two unit heaters." ' + has(/Alpha Library has [a-z]+ heaters?\./));
    ok(/Beta Library has one cabinet unit heater\./.test(t) && !/Beta Library has two/.test(t), 'one program "CUH-20 & -21" is one heater: ' + has(/Beta Library has [a-z]+ heaters?\./));
    ok(/two VAV terminal units|two variable air volume terminal units|two [^.,]*terminal units/.test(t.split('Gamma Library includes')[1] || ''), 'room slash names stay one unit each (two terminal units)');
    ok(res.total === 5 && res.rowsTotal === 5, 'the unit total equals the programs (rows): totalEquip ' + res.total + ' (rows ' + res.rowsTotal + ')');
    ok(/Control Service Company reviewed (five|5) pieces of equipment/.test(t), 'executive summary: five pieces of equipment: ' + has(/reviewed [^.]*pieces of equipment/));
    ok(/Heaters\s+2\b/.test(t) && /Heaters\s+1\b/.test(t), 'building tables: Alpha 2 heaters, Beta 1 heater');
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
