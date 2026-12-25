// tools/test-dashboard-negative-alert.js -- Matt 2026-12-01: the Dashboard opens with a short "Latest month" card: one row per building with
// savings meters for the newest month with bills (Building | Savings $ | Main reason | Bills), worst first, a row opens that building's first meter on
// Meter Performance. Synthetic data only (no client names, no real ids). The real app runs in headless Chromium and the real getMeterSavings computes
// the savings; nothing is stubbed.
// Data: baseline 2025 (every meter 10,000 kWh / 100 kW a month at $0.08 per kWh and $5 per kW; gas 100 therms at $1.00). Latest month = 2026-03.
//   Neg Hall   2026-03: 12,000 kWh and 120 kW (kWh -$160, kW -$100) and gas 150 therms (-$50). Schedule record: longer hours, set points.
//   Neg Plain  2026-03: 11,000 kWh and 100 kW (kWh -$80, kW $0). No weather, no schedule, no flagged bill.
//   Part Hall  2026-03: electric 9,500 kWh and 95 kW (positive); the gas meter has bills to February only (March not entered).
//   Pos Hall   2026-03: 9,000 kWh and 90 kW (kWh +$80, kW +$50).
// Checks:
//  A  the card, its columns, one row per building with savings meters (positive too), worst first, first card of the Dashboard, no embedded table, no footnotes
//  B  Savings $ equal the owner's rows (getMeterSavings) and the hand figures
//  C  Main cause = the terms ranked by dollars (largest loss first, top cause plus one more, one driver); a positive row shows its largest gain; the hover has everything
//  D  Bills: check mark, "Gas Mar not entered" with "partial: electric only"
//  E  a row click and the building name open the first meter on Meter Performance
//  F  dashWeatherAboveBaseline; G weather and set point drivers in the cause; opening the Dashboard writes nothing (check G above)
// Run: CH_TMP_ROOT=<short scratch dir> node tools/test-dashboard-negative-alert.js   Exit 1 on any FAIL.
'use strict';
const path = require('path');
const fs = require('fs');
const http = require('http');
const ROOT = path.join(__dirname, '..');
const { fastNet } = require(path.join(ROOT, 'tools', 'pdf-test-net.js'));
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
const PID = 999000556;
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
  const ctx = await launchBrowser('dash-neg-alert', { viewport: { width: 1920, height: 1080 } });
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
        scope: { buildingIds: ['bNeg', 'bPlain', 'bPart', 'bPos'], meterExcludeIds: [] }, savingsData: { measures: [] },
      }]));
      localStorage.setItem('en_customers', JSON.stringify([{ id: cid, name: 'Synth Customer' }]));
      const ymLast = (ym) => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate();
      const elecBill = (id, ym, kwh, kw) => ({
        id: id + ym, start: ym + '-01', end: ym + '-' + String(ymLast(ym)).padStart(2, '0'),
        kwh: String(kwh), totalCost: String(kwh * 0.08 + kw * 5), kwhCost: String(kwh * 0.08), totalKwhRate: '0.08000',
        demandKW: String(kw), billedKW: String(kw), kwCost: String(kw * 5), totalKwRate: '5.00000',
      });
      const gasBill = (id, ym, therms) => ({
        id: id + ym, start: ym + '-01', end: ym + '-' + String(ymLast(ym)).padStart(2, '0'),
        naturalGasTherms: String(therms), gasCharge: String(therms), totalGasRate: '1.00000', totalCost: String(therms),
      });
      const blMonths = []; for (let i = 1; i <= 12; i++) blMonths.push('2025-' + String(i).padStart(2, '0'));
      const elec = (id, name, post) => {
        const bills = blMonths.map((ym) => elecBill(id, ym, 10000, 100));
        post.forEach((p) => bills.push(elecBill(id, p[0], p[1], p[2])));
        return { id, name, commodity: 'Electric', provider: 'Syn', account: id, inclusive: true, bills, baseline: { months: blMonths.slice() } };
      };
      const gas = (id, name, post) => {
        const bills = blMonths.map((ym) => gasBill(id, ym, 100));
        post.forEach((p) => bills.push(gasBill(id, p[0], p[1])));
        return { id, name, commodity: 'Gas', provider: 'Syn', account: id, inclusive: true, bills, baseline: { months: blMonths.slice() } };
      };
      localStorage.setItem('en_utility_' + cid, JSON.stringify({ buildings: [
        { id: 'bNeg', name: 'Neg Hall', sqft: 10000, meters: [
          elec('mNegE', 'Neg Hall Electric', [['2026-01', 9000, 95], ['2026-02', 9500, 100], ['2026-03', 12000, 120]]),
          gas('mNegG', 'Neg Hall Gas', [['2026-01', 90], ['2026-02', 95], ['2026-03', 150]]),
        ] },
        { id: 'bPlain', name: 'Neg Plain', sqft: 8000, meters: [elec('mPlainE', 'Neg Plain Electric', [['2026-01', 9500, 100], ['2026-02', 9800, 100], ['2026-03', 11000, 100]])] },
        { id: 'bPart', name: 'Part Hall', sqft: 7000, meters: [elec('mPartE', 'Part Hall Electric', [['2026-01', 9800, 98], ['2026-02', 9900, 99], ['2026-03', 9500, 95]]), gas('mPartG', 'Part Hall Gas', [['2026-01', 95], ['2026-02', 98]])] },
        { id: 'bPos', name: 'Pos Hall', sqft: 6000, meters: [elec('mPosE', 'Pos Hall Electric', [['2026-01', 9500, 95], ['2026-02', 9500, 95], ['2026-03', 9000, 90]])] },
      ] }));
      // BAS schedule record of Neg Hall only: baseline 40 occupied hours a week, 60 from 2026-02-01; set points raised.
      localStorage.setItem('en_bas_schedhistory_' + a.pid, JSON.stringify({ buildings: [{
        building: 'Neg Hall',
        baselineWeekday: [{ text: 'Mon-Fri 7:00 to 15:00', kind: 'baseline' }],
        weekday: [{ text: 'Mon-Fri 6:00 to 18:00', from: '2026-02-01' }],
        weekend: [],
        setPoints: [{ text: 'heating 70, cooling 75', kind: 'baseline' }, { text: 'heating 72, cooling 73', from: '2026-02-01' }],
      }] }));
      localStorage.setItem('ch_settings', JSON.stringify({ showQuickStart: false, rnShowMode: 'never' }));
      const u = JSON.stringify({ name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false });
      localStorage.setItem('ch_user', u);
      sessionStorage.setItem('ch_user', u);
    }, { pid: PID });
    await page.goto(base + 'energy-department.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof initDashboardTab === 'function' && typeof dashLatestMonthRows === 'function' && window.CH_AUTH, null, { timeout: 60000 });
    await page.waitForTimeout(1500);
    await page.evaluate((id) => openDetail(id), PID);
    await page.waitForTimeout(1200);
    await page.evaluate(() => { const b = Array.from(document.querySelectorAll('#pdTabBar button[data-tab]')).find((x) => x.dataset.tab === 'dashboard'); if (b) sPTab('dashboard', b); });
    await page.evaluate((id) => initDashboardTab(id), PID);
    await page.waitForTimeout(800);
    // G: a second open, with every storage write logged.
    const writes = await page.evaluate((id) => {
      const log = [];
      const sProto = Storage.prototype;
      const origSet = sProto.setItem, origRemove = sProto.removeItem, origClear = sProto.clear;
      sProto.setItem = function (k) { log.push('set ' + k); return origSet.apply(this, arguments); };
      sProto.removeItem = function (k) { log.push('remove ' + k); return origRemove.apply(this, arguments); };
      sProto.clear = function () { log.push('clear'); return origClear.apply(this, arguments); };
      try { initDashboardTab(id); } finally { sProto.setItem = origSet; sProto.removeItem = origRemove; sProto.clear = origClear; }
      return log;
    }, PID);
    check(writes.length === 0, 'G opening the Dashboard writes nothing (writes: ' + JSON.stringify(writes) + ')');

    const owner = await page.evaluate((id) => {
      const out = {};
      getUDBldgs(id).forEach((b) => {
        out[b.id] = (b.meters || []).map((m) => {
          const bills = (m.bills || []).slice().sort((x, y) => String(x.start).localeCompare(String(y.start)));
          const res = getMeterSavings(m, bills, m.inclusive !== false, id, b.id);
          const row = res.rows.find((r) => r.ym === '2026-03');
          return { id: m.id, sav: row ? res.byYM['2026-03'] : null, row };
        });
      });
      return out;
    }, PID);
    const dom = await page.evaluate(() => {
      const card = document.querySelector('[id^="dash-latest-"]');
      const rows = {};
      card.querySelectorAll('tr.dash-latest-row').forEach((r) => {
        const c = r.children;
        rows[r.dataset.bldg] = {
          name: c[0].textContent.trim(), savings: c[1].textContent.trim(), cause: c[2].textContent.replace(/\s+/g, ' ').trim(), causeTitle: c[2].title,
          bills: c[3].textContent.trim(), billsTitle: c[3].title, meter: r.dataset.meter, tab: r.dataset.tab, proj: r.dataset.proj,
        };
      });
      return {
        title: card.querySelector('.card-title').textContent.trim(),
        heads: Array.from(card.querySelectorAll('thead th')).map((c) => c.textContent.trim()),
        order: Array.from(card.querySelectorAll('tr.dash-latest-row')).map((r) => r.dataset.bldg),
        rows, nTables: card.querySelectorAll('table').length, nPerf: card.querySelectorAll('.dash-neg-meter, [id^="dash-neg-perf"]').length,
        text: card.textContent.replace(/\s+/g, ' '),
        first: card === card.parentElement.firstElementChild && card.parentElement.id.indexOf('dash-perf-') === 0,
        calendarBelow: (() => { const perf = card.parentElement; const g = document.querySelector('.dash-grid'); return !!g && !!(perf.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING) && g.getBoundingClientRect().top >= perf.getBoundingClientRect().bottom - 1; })(),
        noSideScroll: card.scrollWidth <= card.clientWidth,
      };
    });
    const usd = (v) => (v < 0 ? '−' : '') + '$' + Math.round(Math.abs(v)).toLocaleString();
    const sumOf = (id) => owner[id].reduce((s, m) => s + (m.sav || 0), 0);

    // A: the card, one row per building with savings meters, worst first
    check(dom.title === 'March 2026: savings by building', 'A card title "March 2026: savings by building" (got "' + dom.title + '")');
    check(dom.heads.join('|') === 'Building|Savings $|Main reason|Bills', 'A columns Building | Savings $ | Main reason | Bills (got ' + dom.heads.join('|') + ')');
    check(Object.keys(dom.rows).sort().join() === 'bNeg,bPart,bPlain,bPos', 'A one row per building with savings meters, positive ones too (got ' + Object.keys(dom.rows).sort().join() + ')');
    check(dom.order.join() === 'bNeg,bPlain,bPart,bPos', 'A rows are sorted worst first (got ' + dom.order.join() + ')');
    check(dom.first && dom.calendarBelow, 'A the card is the first card of the Dashboard; the calendar / Notes / Tasks row sits below the cards');
    check(dom.nTables === 1 && dom.nPerf === 0 && !/Baseline kWh|Actual \$\/kWh|Meter Performance table/.test(dom.text), 'A no embedded Meter Performance table (tables in the card: ' + dom.nTables + ')');
    check(!/Baseline year data is excluded|the sum of the meter totals above|Negative savings:/.test(dom.text), 'A no repeated footnotes, no building-total sentence');
    // B: owner values
    const ownerNeg = sumOf('bNeg');
    check(Math.abs(ownerNeg - -310) < 0.01, 'B owner (getMeterSavings) savings of Neg Hall 2026-03 = -310 (got ' + ownerNeg + ')');
    check(dom.rows.bNeg.savings === usd(ownerNeg), 'B Neg Hall Savings $ = ' + usd(ownerNeg) + ' (got ' + dom.rows.bNeg.savings + ')');
    check(dom.rows.bPlain.savings === usd(sumOf('bPlain')) && dom.rows.bPos.savings === usd(sumOf('bPos')) && dom.rows.bPart.savings === usd(sumOf('bPart')), 'B the other rows equal the owner rows (' + ['bPlain', 'bPos', 'bPart'].map((k) => dom.rows[k].savings + '/' + usd(sumOf(k))).join(', ') + ')');
    const e = owner.bNeg.find((m) => m.id === 'mNegE').row, g = owner.bNeg.find((m) => m.id === 'mNegG').row;
    check(Math.round(e.kwhCostSav) === -160 && Math.round(e.kwCostSav) === -100 && Math.round(g.unitCostSav) === -50, 'B hand figures kWh -160, kW -100, therms -50 (owner: ' + [e.kwhCostSav, e.kwCostSav, g.unitCostSav].map((v) => v.toFixed(2)).join(', ') + ')');
    // C: the main cause, terms ranked by dollars (largest loss first), top cause plus one more
    check(dom.rows.bNeg.cause === 'Electric kWh −$160: 12,000 kWh vs 10,000 kWh baseline; occupied hours 60 vs 40 per week · Electric kW −$100: 120 kW vs 100 kW baseline', 'C Neg Hall cause = kWh first (largest loss) with its hours driver, then kW; therms (third) not shown (got "' + dom.rows.bNeg.cause + '")');
    check(dom.rows.bPlain.cause === 'Electric kWh −$80: 11,000 kWh vs 10,000 kWh baseline', 'C Neg Plain cause = kWh only (kW is $0); no driver exists (got "' + dom.rows.bPlain.cause + '")');
    check(dom.rows.bPos.cause === 'Electric kWh +$80: 9,000 kWh vs 10,000 kWh baseline', 'C a positive row shows its largest gain only (got "' + dom.rows.bPos.cause + '")');
    check(!/set points/.test(dom.rows.bNeg.cause) && /Heating set points 72\/73 vs 70\/75 in the baseline/.test(dom.rows.bNeg.causeTitle) && /Cooling set points/.test(dom.rows.bNeg.causeTitle), 'C a set point line is not in the one-line cause when its term is not the top loss; the hover has it (title: ' + dom.rows.bNeg.causeTitle.replace(/\n/g, ' / ') + ')');
    check(/Actual kW above the baseline kW, Neg Hall Electric: 120 kW now, 100 kW in the baseline/.test(dom.rows.bNeg.causeTitle) && /Schedule: occupied hours 60 vs 40 per week/.test(dom.rows.bNeg.causeTitle) && /Gas −\$50: 150 therms vs 100 therms baseline/.test(dom.rows.bNeg.causeTitle), 'C the hover lists every term and driver (kW driver, schedule, therms)');
    check(!/Actual kW above/.test(dom.rows.bPlain.causeTitle), 'C no kW driver for Neg Plain (kW 100 = baseline 100)');
    // D: bills
    check(dom.rows.bNeg.bills === '✓' && dom.rows.bPlain.bills === '✓' && dom.rows.bPos.bills === '✓', 'D every savings meter has its March bill: "✓" (got ' + ['bNeg', 'bPlain', 'bPos'].map((k) => dom.rows[k].bills).join(' ') + ')');
    check(dom.rows.bPart.bills === '⚠ Gas Mar not entered' && /Part Hall Gas: March 2026 bill not entered/.test(dom.rows.bPart.billsTitle), 'D Part Hall lacks the gas March bill: "⚠ Gas Mar not entered", the hover names the meter (got "' + dom.rows.bPart.bills + '")');
    check(/^partial: electric only; /.test(dom.rows.bPart.cause), 'D the row then reads "partial: electric only" (got "' + dom.rows.bPart.cause + '")');
    // E: the row is the link to Meter Performance
    const nav = await page.evaluate(() => {
      const calls = [];
      const orig = window.dashOpenMeterSource;
      window.dashOpenMeterSource = (...a) => calls.push(a);
      document.querySelector('tr.dash-latest-row[data-bldg="bNeg"]').click();
      document.querySelector('tr.dash-latest-row[data-bldg="bNeg"] a').click();
      window.dashOpenMeterSource = orig;
      return calls;
    });
    check(dom.rows.bNeg.tab === 'perf' && dom.rows.bNeg.meter === 'mNegE' && nav.length === 2 && nav[0][2] === 'mNegE' && nav[0][3] === 'perf', 'E a row click and the building name open the first meter on its Meter Performance tab (calls: ' + JSON.stringify(nav) + ')');
    // F: dashWeatherAboveBaseline unchanged
    const fr = await page.evaluate(() => {
      const wx = { '2025-06': { cdd: 300, hdd: 0 }, '2025-07': { cdd: 400, hdd: 0 }, '2025-01': { cdd: 0, hdd: 900 }, '2026-07': { cdd: 450, hdd: 0 }, '2026-08': { cdd: 400, hdd: 0 }, '2026-01': { cdd: 0, hdd: 950 }, '2026-02': { cdd: 0, hdd: 800 } };
      const bl = ['2025-06', '2025-07', '2025-01'];
      return { above: dashWeatherAboveBaseline(wx, bl, '2026-07'), equal: dashWeatherAboveBaseline(wx, bl, '2026-08'), hdd: dashWeatherAboveBaseline(wx, bl, '2026-01'), below: dashWeatherAboveBaseline(wx, bl, '2026-02'), none: dashWeatherAboveBaseline(wx, bl, '2026-09'), noWx: dashWeatherAboveBaseline(null, bl, '2026-07') };
    });
    check(fr.above.length === 1 && fr.above[0].metric === 'CDD' && fr.above[0].value === 450 && fr.above[0].max === 400, 'F CDD 450 above the baseline maximum 400 is listed with both numbers');
    check(fr.equal.length === 0 && fr.below.length === 0 && fr.none.length === 0 && fr.noWx.length === 0, 'F a month at or below the baseline maximum, with no weather, or no weather source is not listed');
    check(fr.hdd.length === 1 && fr.hdd[0].metric === 'HDD' && fr.hdd[0].value === 950 && fr.hdd[0].max === 900, 'F HDD 950 above the baseline maximum 900 is listed');
    // G: a weather driver shows (instead of hours) for a row without a schedule record when the cooling degree days are above the baseline: the pure cause builder
    const cause = await page.evaluate(() => {
      const base = { savings: -100, terms: { kwh: -100, kw: 0, therms: 0, gal: 0 }, anyPinned: false, hasMonth: true, missing: [], meters: [{ commodity: 'Electric', actualUse: 11000, baselineUse: 10000, baselineKW: null, actualKW: null }], drivers: { kw: [], weather: [{ metric: 'CDD', value: 450, max: 400 }], schedule: null, bills: [] } };
      const sp = JSON.parse(JSON.stringify(base)); sp.drivers.weather = []; sp.drivers.schedule = { hours: null, setPoints: { base: { h: 70, c: 75 }, month: { hMin: 70, hMax: 70, cMin: 73, cMax: 75 } } };
      const spHeat = JSON.parse(JSON.stringify(sp)); spHeat.terms = { kwh: 0, kw: 0, therms: -100, gal: 0 }; spHeat.meters = [{ commodity: 'Gas', actualUse: 150, baselineUse: 100 }];
      return { weather: dashLatestMonthCause(base).text, cooling: dashLatestMonthCause(sp).text, heatNoRaise: dashLatestMonthCause(spHeat).text };
    });
    check(cause.weather === 'Electric kWh −$100: 11,000 kWh vs 10,000 kWh baseline; CDD 450 vs 400 highest in the baseline', 'G weather driver: CDD 450 vs 400 (got "' + cause.weather + '")');
    check(cause.cooling === 'Electric kWh −$100: 11,000 kWh vs 10,000 kWh baseline; set points 70/73 vs 70/75 in the baseline', 'G a cooling set point line shows when kWh is the loss and the cooling set point is lower (got "' + cause.cooling + '")');
    check(cause.heatNoRaise === 'Gas −$100: 150 therms vs 100 therms baseline', 'G no set point line when the heating set point did not rise and therms is the loss (got "' + cause.heatNoRaise + '")');
    // Source: the card reads the owners (no second implementation, no embedded table)
    const core = fs.readFileSync(path.join(ROOT, 'app', 'core.js'), 'utf8');
    const latestSrc = core.slice(core.indexOf('function dashBuildingLatestYM'), core.indexOf('// ── Savings Waterfall Chart'));
    check(!/buildMeterPerfTableHTML\(/.test(latestSrc) && !/function dashFormula/.test(core) && !/data-dash-src[^`]*onclick=/.test(core), 'source: the Latest month card embeds no Meter Performance table; no second formula renderer; links use data attributes');
    check(/_rptQHoursRows\(data\)/.test(core) && /_rptQLongerHours\(data\)/.test(core) && /computeMeterFlagSummary\(meter, bldg\)/.test(core) && /getWeatherForBuilding\(projId, bldg\.id\)/.test(core), 'source: hours, bill flags and weather come from their owner functions');
  } finally {
    await ctx.close();
    srv.close();
  }
  console.log(fails ? fails + ' FAIL(s)' : 'PASS: dashboard negative-month alert');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('  CRASH ' + e.stack); process.exit(1); });
