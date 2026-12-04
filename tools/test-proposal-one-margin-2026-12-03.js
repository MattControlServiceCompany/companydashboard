// tools/test-proposal-one-margin-2026-12-03.js - every page of the Service Proposal starts its text at the same left margin (backlog 941c54d2).
// Cause it guards against: a non-hero page wrapped its content in a 48px side-padded div INSIDE .rpt-body (which already pads 48px), so the text sat at 96px (72pt) while
// the other pages sat at 48px (36pt). The check reads the real left edge of the leftmost text of each page body in the full proposal on a SYNTHETIC project.
// Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-one-margin-2026-12-03.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('proposal-one-margin');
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
      const pid = 900202;
      projects.push({ id: pid, name: 'Synthetic Margin', client: 'Synthetic Margin', type: 'K-12', start: '2025-01-01' });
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
      const pages = [...host.querySelectorAll('.rpt-page')].map((pg) => {
        const pr = pg.getBoundingClientRect();
        const body = pg.querySelector('.rpt-body') || pg.querySelector('.rpt-hero-body');
        let left = Infinity;
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (!n.nodeValue.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          [...range.getClientRects()].forEach((r) => {
            if (r.width > 0 && r.height > 0) left = Math.min(left, r.left - pr.left);
          });
        }
        return { left: Math.round(left * 10) / 10, head: pg.innerText.trim().slice(0, 30).replace(/\s+/g, ' ') };
      });
      host.remove();
      return { pages };
    });
    console.log('left edge (px) per page:', res.pages.map((p) => p.left).join(' '));
    ok(res.pages.length >= 5, 'proposal has pages: ' + res.pages.length);
    // One margin = the .rpt-body side padding (48px = 36pt, 0.5in), read from the real geometry owner.
    const padX = await page.evaluate(() => _rptGeometry().padX);
    res.pages.forEach((p, i) => ok(Math.abs(p.left - padX) <= 0.6, 'page ' + (i + 1) + ' (' + p.head + '): text starts at ' + p.left + 'px, the one page margin is ' + padX + 'px'));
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
