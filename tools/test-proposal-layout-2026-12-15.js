// tools/test-proposal-layout-2026-12-15.js - layout rules of the Service Proposal tables (Manager 2026-12-15). SYNTHETIC values only, no client names; headless bundled Chromium, no network.
//   1. Appendix: Itemized List: no header cell is wider than its column (the "Estimated savings ($/yr)" header stays inside the table border), the table fits the page width, and the library
//      name of a row stays on one line (the row is as high as a row of the unit text, not a wrapped library name).
//   2. A group header row ("Other work", data-kind="sub") never ends a page of a split table: it moves with its first rows (_rptA36PagesFromTokens), for every position of the header row.

// Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-layout-2026-12-15.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('proposal-layout');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _rptA36AppendixRows === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const out = await page.evaluate(async () => {
      const PID = 900472;
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      const eq = [mk('a1', 'Northwest Central Library', 'ahu', 'AHU-A', { 'Supply Air Temp': '55.2 F' }), mk('b1', 'Beta Library', 'ahu', 'AHU-B', { 'Supply Air Temp': '55.2 F' })];
      await sset('en_eqmatrix_' + PID, { rows: eq, importedAt: null, buildings: ['Northwest Central Library', 'Beta Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      const A = 'Northwest Central Library';
      const B = 'Beta Library';
      const tot = (g, p1, p2) => ({ grand: g, phase1: p1, phase2: p2, method: 'workbook' });
      const seqRow = (id, b, key, qty, total, names) => ({ id: id, building: b, phase: 2, seqKey: key, oppKey: key, item: key, qty: qty, lineTotal: total, unitNames: names });
      const opp = (key, b, n) => ({ key: key, bName: b, lib: b, label: 'Sequence ' + key, kind: 'seq', n: n });
      const rows = [
        seqRow('r1', A, 'ahu_economizer', 2, 1000, ['AHU-1', 'AHU-2']),
        seqRow('r2', A, 'vav_dcv', 3, 300, ['VAV-1', 'VAV-2', 'VAV-3']),
        seqRow('r3', B, 'ahu_economizer', 1, 250, ['AHU-9']),
        { id: 'h1', building: B, phase: 1, item: 'Duct temperature sensor', qty: 3, lineTotal: 450, _pointKey: 'sat', equipment: '3 Air Handling Units', unitQtys: [{ unit: 'AHU-9', qty: 2 }, { unit: 'AHU-8', qty: 1 }] },
      ];
      const opps = [opp('ahu_economizer', A, 12), opp('vav_dcv', A, 2), opp('ahu_economizer', B, 12)];
      const item = (id, b, label, likely) => ({ rowIds: [id], building: b, label: label, price: 100, claimed: true, exempt: false, hasData: true, usd: { likely: likely } });
      const items = [item('r1', A, 'Economizer', 400), item('r2', A, 'Demand control ventilation', 100), item('r3', B, 'Economizer', 200)];
      const est = { display: { likely: 700, years: 5 }, total: { usd: { likely: 700 }, years: { likely: 5 } }, items: items, co2: [] };
      const sd = {
        buildings: [], optional: {}, roomCo2: null, notNow: [], recommendedNone: false,
        perTier: { recommended: JSON.parse(JSON.stringify(rows)), compliance: JSON.parse(JSON.stringify(rows)), 'full-scope': JSON.parse(JSON.stringify(rows)) },
        opps: opps,
        tierTotals: { recommended: tot(2000, 450, 1550), compliance: tot(2000, 450, 1550), 'full-scope': tot(2000, 450, 1550) },
        baseline: { libraries: [{ building: A, label: '2025' }, { building: B, label: '2025' }] },
        option: { recommended: est, compliance: est, 'full-scope': est },
        optionalCo2: {},
      };
      const T = { annual: { total: 700 }, buildings: [], measures: [{ label: 'Economizer', total: 600 }, { label: 'Demand control ventilation', total: 100 }] };
      const d = collectASHRAE36Data(PID, '2026-12-15', null);
      d._a36ProposalSummary = JSON.parse(JSON.stringify(sd));
      d._a36SavOptions = ['recommended', 'compliance', 'full-scope'].map((k) => ({ key: k, name: k, est: est, T: T }));
      d._a36ShowSavings = true;
      delete d._a36TierCostCache;
      delete d._a36Scope;
      const pages = _rptA36AppendixPages(20, d);
      const host = document.createElement('div');
      host.id = 'reportPages';
      host.innerHTML = pages.join('');
      document.body.appendChild(host);
      const res = { appendix: { pages: pages.length, overflowHeads: [], wide: [], libraryWrapped: 0, rows: 0 }, group: [] };
      host.querySelectorAll('.rpt-page').forEach((pg) => {
        const table = pg.querySelector('table');
        const body = pg.querySelector('.rpt-body') || pg;
        if (table.getBoundingClientRect().right > body.getBoundingClientRect().right + 1) res.appendix.wide.push(Math.round(table.getBoundingClientRect().right - body.getBoundingClientRect().right));
        table.querySelectorAll('thead th').forEach((th) => {
          // the widest word of the header against the room inside the cell (a word cannot wrap, so a word wider than the room runs past the cell border)
          const cs = getComputedStyle(th);
          const ctx2 = document.createElement('canvas').getContext('2d');
          ctx2.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
          const room = th.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
          const widest = Math.max.apply(null, th.textContent.trim().split(/\s+/).map((w) => ctx2.measureText(w).width));
          if (th.scrollWidth > th.clientWidth || widest > room) res.appendix.overflowHeads.push(th.textContent.trim() + ' word ' + Math.round(widest) + ' > room ' + Math.round(room));
        });
        table.querySelectorAll('tbody tr').forEach((tr) => {
          const td = tr.children[0];
          if (!td || tr.dataset.kind === 'total') return; // the subtotal rows (bold library name) count too
          res.appendix.rows++;
          const lh = parseFloat(getComputedStyle(td).lineHeight) || parseFloat(getComputedStyle(td).fontSize) * 1.3;
          const range = document.createRange();
          range.selectNodeContents(td);
          if (range.getBoundingClientRect().height > lh * 1.6) res.appendix.libraryWrapped++;
        });
      });
      host.remove();
      // 2. a group header row never ends a page of a split table
      const mkRow = (i, sub) => (sub ? _rptA36SubRow('Group', 3) : _rptA36Row(['No ' + i, 'Work row ' + i, '$' + i], { right: [2] }));
      for (let at = 12; at <= 46; at++) {
        const rows = [];
        for (let i = 0; i < 70; i++) rows.push(mkRow(i, i === at));
        const tok = _rptA36WorkTableToken(function (label) { return '<div>Synthetic table' + label + '</div>'; }, [20, 60, 20], ['No.', 'Work', 'Cost'], rows);
        const built = _rptA36PagesFromTokens(1, d, [tok], [], 'Synthetic');
        const bad = [];
        built.forEach((html, n) => {
          const el = document.createElement('div');
          el.innerHTML = html;
          const trs = el.querySelectorAll('tbody tr');
          if (trs.length && trs[trs.length - 1].getAttribute('data-kind') === 'sub') bad.push(n + 1);
        });
        res.group.push({ at: at, pages: built.length, bad: bad });
      }
      return res;
    });
    ok(out.appendix.pages >= 3 && out.appendix.rows > 0, 'appendix pages built (' + out.appendix.pages + ' pages, ' + out.appendix.rows + ' rows)');
    ok(out.appendix.overflowHeads.length === 0, 'no appendix header cell is wider than its column: ' + out.appendix.overflowHeads.join(' | '));
    ok(out.appendix.wide.length === 0, 'the appendix table stays inside the page body: ' + out.appendix.wide.join(','));
    ok(out.appendix.libraryWrapped === 0, 'the first cell (item name, library heading, subtotal) of every appendix row is on one line (' + out.appendix.libraryWrapped + ' wrapped of ' + out.appendix.rows + ')');
    const split = out.group.filter((g) => g.pages > 1);
    ok(split.length > 5, 'the synthetic table splits across pages for most header positions (' + split.length + ' of ' + out.group.length + ')');
    ok(out.group.every((g) => g.bad.length === 0), 'no page of a split table ends with a group header row: ' + JSON.stringify(out.group.filter((g) => g.bad.length)));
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
