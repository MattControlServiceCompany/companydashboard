// tools/test-dashboard-projection-table.js -- Matt 2026-12-01: the Dashboard Building Performance table compares the projected
// savings with the actual savings for exactly the same months, says in plain words what that means, shows the Baseline icon only for
// the meters that count in the savings, and shows every $ with its calculation. Synthetic data only. The real app runs in headless
// Chromium; getMeterSavings is the real owner (not stubbed). Only the projected measure savings are stubbed (getBldgMeasureSavingsByMo).
// Data: baseline = 2025 (every electric meter 10,000 kWh / 100 kW a month, $0.08 per kWh, $5 per kW). Months with savings: 2026-01..03.
//   Neg Hall   Q1 savings below $0            projected 100 a month
//   Pos Hall   Q1 savings above its share     projected 40 a month; one extra electric meter left out of the savings (icon stays green)
//   Slow Hall  Q1 savings below its share     projected 100 a month; the February and April bills are missing (icon amber, names meter and month)
//   April is billed by Neg Hall and Pos Hall only, so the period ends in March (the last month with every bill) and April is still flagged for Slow Hall
//   No Base    a meter with no baseline       (icon red, names the meter)
// Checks:
//  A  the column headers and the row under them name the period in plain words
//  B  projected = the project's projected savings of the same months shared by allocateTargetByBaselineCost; the column adds up to the total
//  C  actual = the owner's savings (getMeterSavings) of the same months; difference = actual - projected; percent of projected; every column adds up
//  D  status words: negative "Using more energy than baseline: -$N", behind "$N behind projection", ahead "$N ahead of projection"; no old words, no rule text
//  E  every $ of Projected, Actual and Difference opens its calculation (real values; Meter Performance table of each meter; links)
//  F  the Baseline icon: green with excluded meters only, amber for a missing month (meter and month named), red for no baseline; label "N of M savings meters"
//  G  no legend sentence under the table; source checks (one owner for each value)
// Run: CH_TMP_ROOT=<short scratch dir> node tools/test-dashboard-projection-table.js   Exit 1 on any FAIL.
'use strict';
const path = require('path');
const fs = require('fs');
const http = require('http');
const ROOT = path.join(__dirname, '..');
const { fastNet } = require(path.join(ROOT, 'tools', 'pdf-test-net.js'));
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
const PID = 999000557;
let fails = 0;
const ok = (m) => console.log('  ok   ' + m);
const fail = (m) => { fails++; console.log('  FAIL ' + m); };
const check = (c, m) => (c ? ok(m) : fail(m));

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]);
  if (p === '/') p = '/energy-department.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(path.normalize(ROOT)) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});

(async () => {
  await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}/`;
  const ctx = await launchBrowser('dash-projection', { viewport: { width: 1920, height: 1080 } });
  try {
    await fastNet(ctx);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log('  PAGEERR ' + e.message));
    await page.route(/\/\.netlify\/|supabase\.|netlify\.app/i, (r) => r.abort());
    await ctx.addInitScript((a) => {
      if (localStorage.getItem('__seeded')) return;
      localStorage.setItem('__seeded', '1');
      const cid = 'cust_' + a.pid;
      localStorage.setItem('en_projects', JSON.stringify([{
        id: a.pid, name: 'SYNTHETIC', client: 'S', customerId: cid, addr: '', type: 'Test', status: 'active', phase: '', contacts: [],
        baselineComparison: 'normalized', contractType: 'fixedProject', start: '2025-12-17', end: '2028-12-17',
        scope: { buildingIds: ['bNeg', 'bPos', 'bSlow', 'bNoBase'], meterExcludeIds: ['mPosX'] }, savingsData: { measures: [] },
      }]));
      localStorage.setItem('en_customers', JSON.stringify([{ id: cid, name: 'Synth Customer' }]));
      const ymLast = (ym) => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate();
      const elecBill = (id, ym, kwh, kw) => ({
        id: id + ym, start: ym + '-01', end: ym + '-' + String(ymLast(ym)).padStart(2, '0'),
        kwh: String(kwh), totalCost: String(kwh * 0.08 + kw * 5), kwhCost: String(kwh * 0.08), totalKwhRate: '0.08000',
        demandKW: String(kw), billedKW: String(kw), kwCost: String(kw * 5), totalKwRate: '5.00000',
      });
      const blMonths = []; for (let i = 1; i <= 12; i++) blMonths.push('2025-' + String(i).padStart(2, '0'));
      const elec = (id, name, post, noBaseline, noHistory) => {
        const bills = noHistory ? [] : blMonths.map((ym) => elecBill(id, ym, 10000, 100));
        post.forEach((p) => bills.push(elecBill(id, p[0], p[1], p[2])));
        const m = { id, name, commodity: 'Electric', provider: 'Syn', account: id, inclusive: true, bills };
        if (!noBaseline) m.baseline = { months: blMonths.slice() };
        return m;
      };
      localStorage.setItem('en_utility_' + cid, JSON.stringify({ buildings: [
        { id: 'bNeg', name: 'Neg Hall', sqft: 10000, meters: [elec('mNegE', 'Neg Hall Electric', [['2026-01', 9000, 95], ['2026-02', 9500, 100], ['2026-03', 12000, 120], ['2026-04', 10000, 100]])] },
        { id: 'bPos', name: 'Pos Hall', sqft: 6000, meters: [
          elec('mPosE', 'Pos Hall Electric', [['2026-01', 9500, 95], ['2026-02', 9500, 95], ['2026-03', 9000, 90], ['2026-04', 10000, 100]]),
          elec('mPosX', 'Pos Hall Spare', [['2026-01', 100, 1]]),
        ] },
        { id: 'bSlow', name: 'Slow Hall', sqft: 8000, meters: [elec('mSlowE', 'Slow Hall Electric', [['2026-01', 9900, 100], ['2026-03', 9900, 100]])] },
        { id: 'bNoBase', name: 'No Base Hall', sqft: 4000, meters: [elec('mNoBaseE', 'No Base Electric', [['2026-01', 9000, 90]], true, true)] },
      ] }));
      localStorage.setItem('ch_settings', JSON.stringify({ showQuickStart: false, rnShowMode: 'never' }));
      const u = JSON.stringify({ name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false });
      localStorage.setItem('ch_user', u);
      sessionStorage.setItem('ch_user', u);
    }, { pid: PID });
    await page.goto(base + 'energy-department.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof initDashboardTab === 'function' && typeof dashBuildingProjections === 'function' && window.CH_AUTH, null, { timeout: 60000 });
    await page.waitForTimeout(1500);
    // The projected measure savings of each building per calendar month (the rest of the page is the real code).
    await page.evaluate(() => {
      const perMonth = { bNeg: 100, bPos: 40, bSlow: 100 };
      window.getBldgMeasureSavingsByMo = (projId, bldgId) => (perMonth[bldgId] ? Array(12).fill(perMonth[bldgId]) : null);
    });
    await page.evaluate((id) => openDetail(id), PID);
    await page.waitForTimeout(1200);
    await page.evaluate(() => { const b = Array.from(document.querySelectorAll('#pdTabBar button[data-tab]')).find((x) => x.dataset.tab === 'dashboard'); if (b) sPTab('dashboard', b); });
    await page.evaluate((id) => initDashboardTab(id), PID);
    await page.waitForTimeout(800);

    const owner = await page.evaluate((id) => {
      const months = ['2026-01', '2026-02', '2026-03'];
      const out = { actual: {}, blAnnual: {}, projectedMonthly: { bNeg: 100, bPos: 40, bSlow: 100 } };
      getUDBldgs(id).forEach((b) => {
        let sum = 0;
        (b.meters || []).forEach((m) => {
          if (isBaselineExcluded(id, m.id)) return;
          const bills = (m.bills || []).slice().sort((x, y) => String(x.start).localeCompare(String(y.start)));
          const res = getMeterSavings(m, bills, m.inclusive !== false, id, b.id);
          months.forEach((ym) => (sum += res.byYM[ym] || 0));
        });
        out.actual[b.id] = sum;
        out.blAnnual[b.id] = 0;
      });
      return out;
    }, PID);
    const dom = await page.evaluate(() => {
      const card = document.getElementById('dash-bp-' + document.querySelector('[id^="dash-bp-"]').id.replace('dash-bp-', ''));
      const t = card.querySelector('table');
      const headRows = Array.from(t.querySelectorAll('thead tr')).map((r) => Array.from(r.children).map((c) => ({ t: c.textContent.replace(/[↕↑↓]/g, '').replace(/\s+/g, ' ').trim(), span: c.colSpan })));
      const rows = {};
      t.querySelectorAll(':scope > tbody > tr:not([data-bp-detail])').forEach((r) => {
        const cells = Array.from(r.children);
        rows[cells[1].textContent.trim()] = cells.map((c) => ({ t: c.textContent.replace(/\s+/g, ' ').trim(), title: c.getAttribute('title') || '' }));
      });
      const foot = Array.from(t.querySelectorAll('tfoot td')).map((c) => c.textContent.replace(/\s+/g, ' ').trim());
      return { headRows, rows, foot, cardText: card.textContent.replace(/\s+/g, ' ') };
    });
    const hdr = dom.headRows[0].map((c) => c.t);
    const col = (name) => hdr.indexOf(name);
    const money = (s) => { const n = Number(String(s).replace(/[^0-9.]/g, '')); return /[−-]/.test(String(s).replace(/[0-9$,.\s]/g, '')) ? -n : n; };
    const names = ['Neg Hall', 'Pos Hall', 'Slow Hall'];

    // A
    const group = dom.headRows[1].map((c) => c.t).join(' | ');
    check(dom.headRows[1].some((c) => c.span === 4 && c.t === 'Jan 2026 – Mar 2026 (last month with every bill)'), 'A Projected, Actual, Difference and % of projected sit under "Jan 2026 – Mar 2026 (last month with every bill)": April is billed by two meters only (row: ' + group + ')');
    check(['Projected $', 'Actual $', 'Difference $', '% of projected', '% of baseline', 'Status'].every((h) => hdr.includes(h)), 'A columns Projected $, Actual $, Difference $, % of projected, % of baseline, Status (' + hdr.join(' | ') + ')');
    check(/bills Jan 26 – Mar 26/.test(group) && /baseline months/.test(group) && /last 12 months/.test(group), 'A every other period column names its months too');
    const widthOk = dom.headRows[1].reduce((s, c) => s + c.span, 0) === dom.headRows[0].length;
    check(widthOk, 'A the period row has one cell for each column (' + dom.headRows[1].reduce((s, c) => s + c.span, 0) + ' of ' + dom.headRows[0].length + ')');

    // B, C
    const iPr = col('Projected $'), iAc = col('Actual $'), iDf = col('Difference $'), iPc = col('% of projected'), iSt = col('Status');
    const alloc = await page.evaluate(() => {
      // Expected: the same rule, hand-fed with the baseline cost of each building (12 months of 10,000 kWh and 100 kW).
      const period = 3 * (100 + 40 + 100);
      const costs = [12 * (800 + 500), 12 * (800 + 500), 12 * (800 + 500)];
      return { period, shares: allocateTargetByBaselineCost(period, costs) };
    });
    const exp = { 'Neg Hall': alloc.shares[0], 'Pos Hall': alloc.shares[1], 'Slow Hall': alloc.shares[2] };
    names.forEach((n) => {
      const r = dom.rows[n];
      check(r && money(r[iPr].t) === exp[n], 'B ' + n + ' projected ' + exp[n] + ' (the 3-month projection ' + alloc.period + ' shared by baseline cost; got ' + (r && r[iPr].t) + ')');
    });
    const sumCol = (i) => names.reduce((s, n) => s + money(dom.rows[n][i].t), 0);
    check(money(dom.foot[iPr]) === sumCol(iPr) && sumCol(iPr) === alloc.period, 'B projected total ' + alloc.period + ' = sum of the rows (got ' + dom.foot[iPr] + ')');
    names.forEach((n) => {
      const r = dom.rows[n];
      const act = Math.round(owner.actual[{ 'Neg Hall': 'bNeg', 'Pos Hall': 'bPos', 'Slow Hall': 'bSlow' }[n]]);
      check(money(r[iAc].t) === act, 'C ' + n + ' actual = the owner savings of Jan-Mar 2026 ' + act + ' (got ' + r[iAc].t + ')');
      check(money(r[iDf].t) === act - exp[n], 'C ' + n + ' difference = actual - projected = ' + (act - exp[n]) + ' (got ' + r[iDf].t + ')');
      const pct = exp[n] > 0 ? (act / exp[n]) * 100 : null;
      check(r[iPc].t === (pct == null ? '—' : pct.toFixed(1) + '%'), 'C ' + n + ' % of projected = ' + (pct == null ? '—' : pct.toFixed(1) + '%') + ' (got ' + r[iPc].t + ')');
    });
    const unshown = Math.round(owner.actual.bNoBase || 0);
    check(money(dom.foot[iAc]) === sumCol(iAc) + unshown, 'C actual total = the owner project total = the rows + the building without a baseline row (' + dom.foot[iAc] + ' vs ' + (sumCol(iAc) + unshown) + ')');
    check(money(dom.foot[iDf]) === money(dom.foot[iAc]) - money(dom.foot[iPr]), 'C difference total = sum of the rows = actual - projected (' + dom.foot[iDf] + ')');

    // D
    const stNeg = dom.rows['Neg Hall'][iSt].t;
    const negAbs = Math.abs(Math.round(owner.actual.bNeg));
    check(stNeg === 'Using more energy than baseline: −$' + negAbs.toLocaleString(), 'D negative savings: "Using more energy than baseline: −$' + negAbs + '" (got ' + stNeg + ')');
    const posAct = Math.round(owner.actual.bPos), slowAct = Math.round(owner.actual.bSlow);
    check(dom.rows['Pos Hall'][iSt].t === '$' + (posAct - exp['Pos Hall']).toLocaleString() + ' ahead of projection', 'D Pos Hall: "$' + (posAct - exp['Pos Hall']) + ' ahead of projection" (got ' + dom.rows['Pos Hall'][iSt].t + ')');
    check(dom.rows['Slow Hall'][iSt].t === '$' + (exp['Slow Hall'] - slowAct).toLocaleString() + ' behind projection', 'D Slow Hall: "$' + (exp['Slow Hall'] - slowAct) + ' behind projection" (got ' + dom.rows['Slow Hall'][iSt].t + ')');
    check(!/Over Budget|On Track|Below Target|share of the project target|80%/.test(dom.cardText) && dom.rows['Neg Hall'][iSt].title.indexOf('Actual') === 0 && /\d/.test(dom.rows['Neg Hall'][iSt].title), 'D no old status words, no rule text in the hover; the status hover states the figures (' + dom.rows['Neg Hall'][iSt].title + ')');
    const st = await page.evaluate(() => [
      dashProjectionStatus(-0.4, 100).text, dashProjectionStatus(100, 100).text, dashProjectionStatus(0, 0).text, dashProjectionStatus(50, 0).text,
      dashProjectionStatus(1500, 1000).text, dashProjectionStatus(500, 1234).text,
    ]);
    check(st[0] === 'On projection' || /behind/.test(st[0]), 'D a loss that shows as $0 is not called negative (got ' + st[0] + ')');
    check(st[1] === 'On projection' && st[2] === 'No savings yet' && st[3] === '$50 saved, no projection entered' && st[4] === '$500 ahead of projection' && st[5] === '$734 behind projection', 'D status words for the other cases (' + st.join(' / ') + ')');

    // E: open the calculation of Neg Hall (the click on its Actual $)
    await page.evaluate(() => { document.querySelector('a[data-bp-formula="bNeg"]').click(); });
    await page.waitForTimeout(400);
    const det = await page.evaluate(() => {
      const row = document.querySelector('tr[data-bp-detail="bNeg"]');
      return {
        hidden: row.hidden, text: row.textContent.replace(/\s+/g, ' '), meters: row.querySelectorAll('.bp-meter').length,
        tables: row.querySelectorAll('.bp-meter table').length, buttons: row.querySelectorAll('button[data-dash-src]').length, inline: row.querySelectorAll('[onclick]').length,
      };
    });
    check(!det.hidden && det.meters === 1 && det.tables === 1, 'E clicking a $ opens the calculation row with the Meter Performance table of each meter (' + det.meters + ' meter, ' + det.tables + ' table)');
    const sumCents = owner.actual.bNeg;
    const centsText = (v) => (Math.round(v * 100) < 0 ? '−' : '') + '$' + Math.abs(Math.round(v * 100) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    check(det.text.indexOf('Neg Hall Electric ' + centsText(sumCents)) >= 0 && det.text.indexOf('= ' + centsText(sumCents)) >= 0, 'E the Actual line prints the owner meter total ' + centsText(sumCents));
    check(/Projected \$\d+ \(Jan 2026 – Mar 2026 \(last month with every bill\)\)/.test(det.text) && det.text.indexOf('Jan 2026 $240.00 + Feb 2026 $240.00 + Mar 2026 $240.00') >= 0, 'E the Projected line lists the projected savings of each month of the period');
    check(/× \$\d[\d,]* ÷ \$\d[\d,]* = \$\d+/.test(det.text) && /Difference [−$]/.test(det.text) && /% of projected/.test(det.text), 'E the share, the difference and the percent are shown with their values');
    check(det.buttons === 2 && det.inline === 0, 'E the meter has its Meter Performance and bills links as data attributes (' + det.buttons + ' buttons, ' + det.inline + ' inline handlers)');
    await page.evaluate(() => { document.querySelector('a[data-bp-formula="bNeg"]').click(); });
    check(await page.evaluate(() => document.querySelector('tr[data-bp-detail="bNeg"]').hidden), 'E a second click closes it');

    // F: the Baseline icon
    const iBl = col('Baseline');
    const bl = (n) => dom.rows[n][iBl];
    check(/✓ all bills in/.test(bl('Pos Hall').t) && /1 savings meter\b/.test(bl('Pos Hall').t) && !/of/.test(bl('Pos Hall').t) && /1 other meter not in savings: Pos Hall Spare/.test(bl('Pos Hall').title), 'F Pos Hall: the meter left out of the savings never changes the icon: "✓ all bills in", "1 savings meter", hover names the other meter (' + bl('Pos Hall').t + ' | ' + bl('Pos Hall').title.replace(/\n/g, ' / ') + ')');
    check(/✓ all bills in/.test(bl('Neg Hall').t) && /1 savings meter/.test(bl('Neg Hall').t), 'F Neg Hall: green although April is billed by it alone of its own meters (' + bl('Neg Hall').t + ')');
    check(/⚠ Slow Hall Electric \(Electric\): Feb 2026 bill not entered \(\+1 more\)/.test(bl('Slow Hall').t) && /Slow Hall Electric \(Electric\): Feb 2026 bill not entered, Apr 2026 bill not entered/.test(bl('Slow Hall').title), 'F Slow Hall: amber, text and hover name the meter and the months, the month after the period included (' + bl('Slow Hall').t + ' | ' + bl('Slow Hall').title.replace(/\n/g, ' / ') + ')');
    check(/✕ No Base Electric \(Electric\): no baseline/.test(bl('No Base Hall').t), 'F No Base Hall: red, names the meter (' + bl('No Base Hall').t + ')');
    const colors = await page.evaluate(() => {
      const out = {};
      document.querySelectorAll('#dash-bp-' + document.querySelector('[id^="dash-bp-"]').id.replace('dash-bp-', '') + ' table.bp-tbl > tbody > tr:not([data-bp-detail])').forEach((r) => {
        const sp = r.children[3].querySelector('span');
        out[r.children[1].textContent.trim()] = sp ? sp.style.color : '';
      });
      return out;
    });
    check(colors['Pos Hall'] === 'var(--green)' && colors['Slow Hall'] === 'var(--amber)' && colors['No Base Hall'] === 'var(--danger)', 'F icon colours green / amber / red (' + JSON.stringify(colors) + ')');
    const cases = await page.evaluate((pid) => {
      const bldg = { id: 'x', meters: [{ id: 'mPosX', commodity: 'Electric', name: 'Spare', bills: [] }] };
      return {
        excludedOnly: dashBaselineStatus(pid, bldg, { missingByMeter: {} }).state,
        period: dashBillPeriod(pid, '2026-01'),
      };
    }, PID);
    check(cases.excludedOnly === 'none', 'F a building whose only meter is left out of the savings is not orange or red (state ' + cases.excludedOnly + ')');
    check(cases.period.yms.join() === '2026-01,2026-02,2026-03' && cases.period.nextYM === '2026-04', 'F the period ends in the last month with every bill (Mar 2026; got ' + cases.period.yms.join() + ')');
    check(!Object.values(cases.period.missingByMeter).some((l) => l.indexOf('2026-05') >= 0) && (cases.period.missingByMeter.mSlowE || []).join() === '2026-02,2026-04', 'F a month nobody has billed (May) is not missing; the month after the period is, for the meter that lacks it (Slow: ' + (cases.period.missingByMeter.mSlowE || []).join() + ')');

    // H: a presented Q1 record whose printed building dollars add up to $1 below its totalDollars (rounding): the Total row is the owner total
    const presented = await page.evaluate(async (pid) => {
      const b = { bNeg: Math.round(-115), bPos: 260, bSlow: 16 };
      const rec = { projectId: pid, periodStart: '2026-01', periodEnd: '2026-03', presentedAt: '2026-04-05T00:00:00Z', totalDollars: Object.values(b).reduce((x, y) => x + y, 0) + 1, buildings: {} };
      Object.keys(b).forEach((id) => (rec.buildings[id] = { dollars: b[id] }));
      sset('en_presented_savings', [rec]);
      initDashboardTab(pid);
      await new Promise((r) => setTimeout(r, 800));
      const t = Array.from(document.querySelectorAll('table.bp-tbl')).find((x) => x.querySelectorAll('tbody tr').length);
      const heads = Array.from(t.querySelectorAll('thead tr:first-child th')).map((c) => c.textContent.replace(/[↕↑↓]/g, '').trim());
      const foot = Array.from(t.querySelectorAll('tfoot td')).map((c) => c.textContent.replace(/\s+/g, ' ').trim());
      const rows = Array.from(t.querySelectorAll('tbody tr:not([data-bp-detail])')).map((r) => Array.from(r.children).map((c) => c.textContent.replace(/\s+/g, ' ').trim()));
      const note = (document.querySelector('.bp-total-note') || {}).textContent || '';
      return { heads, foot, rows, note, total: rec.totalDollars };
    }, PID);
    const hA = presented.heads.indexOf('Actual $'), hP = presented.heads.indexOf('Projected $'), hD = presented.heads.indexOf('Difference $');
    const rowsAct = presented.rows.reduce((sum, r) => sum + money(r[hA]), 0);
    check(money(presented.foot[hA]) === presented.total + unshown && presented.total === rowsAct + 1, 'H Total Actual = the owner total ' + (presented.total + unshown) + ' (the presented total + the building without a baseline row), one dollar above the rows + that building (' + rowsAct + '; got ' + presented.foot[hA] + ')');
    check(money(presented.foot[hD]) === presented.total + unshown - money(presented.foot[hP]), 'H Total Difference uses the owner total (' + presented.foot[hD] + ')');
    check(presented.note.indexOf('Presented quarters use the rounded figures printed in the client report, so the building rows can differ from the total by rounding.') >= 0 && !/above|\$1 /.test(presented.note.split('rounding.')[0].slice(-120).replace('Presented quarters use the rounded figures printed in the client report, so the building rows can differ from the total by ','')), 'H the note under the table names the rounding, with no dollar amount for it (got "' + presented.note + '")');
    await page.evaluate(() => sset('en_presented_savings', []));

    // G
    check(!/Baseline column:|Hover a status/.test(dom.cardText), 'G no legend sentence under the table');
    const core = fs.readFileSync(path.join(ROOT, 'app', 'core.js'), 'utf8');
    check(/dashBillPeriod\(projId, earliestSavYM/.test(core) && /allocateTargetByBaselineCost\(periodProjected/.test(core) && /billableSavingsWithPresented/.test(core) && /getReportCoverage\(projId/.test(core) && /_rptMeterEligible\(projId, m\)/.test(core), 'G source: shares from allocateTargetByBaselineCost, missing months from getReportCoverage, savings meters from _rptMeterEligible');
    check(/buildMeterPerfTableHTML\(meter, bills/.test(core), 'G source: the calculation of each meter is buildMeterPerfTableHTML (no second formula renderer)');
  } finally {
    await ctx.close();
    srv.close();
  }
  console.log(fails ? 'FAIL: ' + fails : 'PASS: dashboard projection table');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('  CRASH ' + e.stack); process.exit(1); });
