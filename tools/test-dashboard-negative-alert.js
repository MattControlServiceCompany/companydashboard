// tools/test-dashboard-negative-alert.js -- Matt 2026-12-01: the Dashboard lists every building whose savings for the latest month
// with bills are negative, with the measured reasons. Synthetic data only (no client names, no real ids). The real app runs in
// headless Chromium and the real getMeterSavings computes the savings; nothing is stubbed.
// Data: baseline 2025 (every meter 10,000 kWh / 100 kW a month at $0.08 per kWh and $5 per kW; gas 100 therms at $1.00).
//   Neg Hall   2026-03: 12,000 kWh and 120 kW (kWh -$160, kW -$100) and gas 150 therms (-$50). Schedule record: longer hours, set points.
//   Neg Plain  2026-03: 11,000 kWh and 100 kW (kWh -$80, kW $0). No weather, no schedule, no flagged bill.
//   Pos Hall   2026-03: 9,000 kWh and 90 kW (positive).
// Checks:
//  A  Neg Hall and Neg Plain are listed; Pos Hall is not
//  B  Neg Hall: month, savings and the term split equal the owner's rows (getMeterSavings) and the hand figures (-$310; kWh -$160, kW -$100, therms -$50, gallons $0)
//  C  per meter: baseline use, actual use and % over equal the owner's rows
//  D  the kW driver shows for Neg Hall (120 kW now, 100 kW baseline) and not for Neg Plain (kW equal)
//  E  Neg Hall shows the occupied-hours and set-point drivers (the report's own owner); Neg Plain shows the "No measured cause" sentence; Neg Hall does not
//  F  dashWeatherAboveBaseline: a month above the highest baseline CDD/HDD is listed with both numbers; a month at or below it, or with no weather, is not
//  G  opening the Dashboard writes nothing (no localStorage / sessionStorage write during initDashboardTab)
//  H  each meter row has the Utility Data link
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
        scope: { buildingIds: ['bNeg', 'bPlain', 'bPos'], meterExcludeIds: [] }, savingsData: { measures: [] },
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
    await page.waitForFunction(() => typeof initDashboardTab === 'function' && typeof dashNegativeMonthAlerts === 'function' && window.CH_AUTH, null, { timeout: 60000 });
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
          const ym = Object.keys(res.byYM).sort().pop();
          const row = res.rows.find((r) => r.ym === ym);
          return { id: m.id, ym, sav: res.byYM[ym], row };
        });
      });
      return out;
    }, PID);
    const dom = await page.evaluate(() => {
      const blocks = {};
      document.querySelectorAll('.dash-neg-bldg').forEach((el) => {
        blocks[el.dataset.bldg] = {
          text: el.textContent.replace(/\s+/g, ' ').trim(),
          perf: Object.fromEntries(Array.from(el.querySelectorAll('.dash-neg-meter')).map((mt) => [mt.dataset.meter, {
            heads: Array.from(mt.querySelectorAll('thead th')).map((c) => c.textContent.replace(/\s+/g, ' ').trim()),
            cells: Array.from(mt.querySelectorAll('tbody tr')[0].children).map((c) => c.textContent.replace(/\s+/g, ' ').trim()),
            nRows: mt.querySelectorAll('tbody tr').length,
          }])),
          buttons: el.querySelectorAll('button[data-dash-src]').length,
          total: (el.querySelector('.dash-building-total') || { textContent: '' }).textContent,
        };
      });
      const card = document.querySelector('[id^="dash-neg-alert-"]');
      return { blocks, cardText: card ? card.textContent.replace(/\s+/g, ' ') : '', cardFirst: card ? card === card.parentElement.firstElementChild && card.parentElement.id.indexOf('dash-perf-') === 0 : false };
    });
    const usd = (v) => (v < 0 ? '−' : '') + '$' + Math.round(Math.abs(v)).toLocaleString();

    // A
    check(!!dom.blocks.bNeg && !!dom.blocks.bPlain && !dom.blocks.bPos, 'A listed: ' + Object.keys(dom.blocks).join(', ') + ' (Neg Hall and Neg Plain yes, Pos Hall no)');
    check(dom.cardFirst, 'A the alert is the first card of the Dashboard');
    const neg = dom.blocks.bNeg || { text: '', perf: {} };
    // B: owner values and hand figures
    const ownerSavNeg = owner.bNeg.reduce((s, m) => s + m.sav, 0);
    check(Math.abs(ownerSavNeg - -310) < 0.01, 'B owner (getMeterSavings) savings of Neg Hall 2026-03 = -310 (got ' + ownerSavNeg + ')');
    check(neg.text.indexOf('March 2026 savings ' + usd(ownerSavNeg)) >= 0, 'B Neg Hall header: "March 2026 savings ' + usd(ownerSavNeg) + '" (got ' + neg.text.slice(0, 60) + ')');
    const e = owner.bNeg.find((m) => m.id === 'mNegE').row, g = owner.bNeg.find((m) => m.id === 'mNegG').row;
    const terms = 'kWh ' + usd(e.kwhCostSav) + ' · kW ' + usd(e.kwCostSav) + ' · therms ' + usd(g.unitCostSav) + ' · gallons $0';
    check(neg.text.indexOf(terms) >= 0, 'B term split equals the owner rows: "' + terms + '"');
    check(Math.round(e.kwhCostSav) === -160 && Math.round(e.kwCostSav) === -100 && Math.round(g.unitCostSav) === -50, 'B hand figures kWh -160, kW -100, therms -50 (owner: ' + [e.kwhCostSav, e.kwCostSav, g.unitCostSav].map((v) => v.toFixed(2)).join(', ') + ')');
    // C: the Meter Performance table of the month (the owner's table, lib/perf-table.js) is drawn for each meter; its printed arithmetic
    // (baseline - actual) x rate = $ is checked to the cent, and each printed $ equals the owner row (getMeterSavings).
    const numOf = (t) => Number(String(t).replace(/[−]/g, '-').replace(/[^0-9.\-]/g, ''));
    const colOf = (perf, head) => perf.cells[perf.heads.indexOf(head)];
    const cent = (v) => Math.round(v * 100) / 100;
    const ePerf = (neg.perf || {}).mNegE, gPerf = (neg.perf || {}).mNegG;
    check(!!ePerf && !!gPerf && ePerf.nRows === 2, 'C one Meter Performance table per meter, one month row plus the table total (got ' + Object.keys(neg.perf || {}).join(', ') + ')');
    const kwhSaved = (numOf(colOf(ePerf, 'Baseline kWh')) - numOf(colOf(ePerf, 'Actual kWh'))) * numOf(colOf(ePerf, 'Actual $/kWh'));
    check(cent(kwhSaved) === numOf(colOf(ePerf, 'kWh Savings ($)')) && cent(kwhSaved) === cent(e.kwhCostSav), 'C kWh: (10,000 - 12,000) x $0.08000 = ' + cent(kwhSaved) + ' equals the printed ' + colOf(ePerf, 'kWh Savings ($)') + ' and the owner ' + cent(e.kwhCostSav));
    const kwSaved = (numOf(colOf(ePerf, 'Baseline kW')) - numOf(colOf(ePerf, 'Actual kW'))) * numOf(colOf(ePerf, 'Actual $/kW'));
    check(cent(kwSaved) === numOf(colOf(ePerf, 'kW Savings ($)')) && cent(kwSaved) === cent(e.kwCostSav), 'C kW: (100 - 120) x $5.0000 = ' + cent(kwSaved) + ' equals the printed ' + colOf(ePerf, 'kW Savings ($)') + ' and the owner ' + cent(e.kwCostSav));
    check(cent(numOf(colOf(ePerf, 'kWh Savings ($)')) + numOf(colOf(ePerf, 'kW Savings ($)'))) === numOf(colOf(ePerf, 'Total Savings ($)')) && numOf(colOf(ePerf, 'Total Savings ($)')) === cent(owner.bNeg.find((m) => m.id === 'mNegE').sav), 'C meter total = kWh $ + kW $ = printed ' + colOf(ePerf, 'Total Savings ($)') + ' = owner');
    const thermSaved = (numOf(colOf(gPerf, 'Baseline Therms')) - numOf(colOf(gPerf, 'Actual Therms'))) * numOf(colOf(gPerf, 'Actual $/Therm'));
    check(cent(thermSaved) === numOf(colOf(gPerf, 'Therm Savings ($)')) && cent(thermSaved) === cent(g.unitCostSav), 'C therms: (100 - 150) x $1.0000 = ' + cent(thermSaved) + ' equals the printed ' + colOf(gPerf, 'Therm Savings ($)') + ' and the owner ' + cent(g.unitCostSav));
    const ownerBldg = cent(owner.bNeg.reduce((sum, m) => sum + m.sav, 0));
    const printedTotal = /= (−?\$[\d,.]+) \(the sum/.exec(neg.total);
    check(printedTotal && numOf(printedTotal[1]) === ownerBldg && cent(owner.bNeg.map((m) => cent(m.sav)).reduce((x, y) => x + y, 0)) === ownerBldg, 'C building total line: sum of the meter totals = ' + ownerBldg + ' (got ' + neg.total.slice(0, 90) + ')');
    // D
    check(/Actual kW above the baseline kW, Neg Hall Electric: 120 kW now, 100 kW in the baseline/.test(neg.text), 'D kW driver shown for Neg Hall');
    const plain = dom.blocks.bPlain || { text: '', perf: {} };
    check(!/Actual kW above the baseline kW/.test(plain.text), 'D no kW driver for Neg Plain (kW 100 = baseline 100)');
    // E
    check(/Occupied hours per week above the baseline schedule: 60 hours now, 40 hours in the baseline/.test(neg.text), 'E hours driver (60 vs 40 hours per week; text: ' + (neg.text.match(/Occupied hours[^.]*./) || [''])[0] + ')');
    check(/Set points changed from the baseline \(heating \/ cooling\): 70 \/ 75 °F in the baseline, 72 \/ 73 °F in March 2026/.test(neg.text), 'E set point driver');
    check(!/No measured cause found/.test(neg.text), 'E Neg Hall (drivers met) does not say "No measured cause"');
    check(/No measured cause found in bills, weather or schedules\. Check the BAS trend data for this building\./.test(plain.text), 'E Neg Plain says "No measured cause found in bills, weather or schedules. Check the BAS trend data for this building."');
    check(plain.text.indexOf('March 2026 savings −$80') >= 0 && plain.text.indexOf('kWh −$80 · kW $0 · therms $0 · gallons $0') >= 0, 'E Neg Plain savings -$80, kWh -$80, kW $0');
    // F
    const fr = await page.evaluate(() => {
      const wx = { '2025-06': { cdd: 300, hdd: 0 }, '2025-07': { cdd: 400, hdd: 0 }, '2025-01': { cdd: 0, hdd: 900 }, '2026-07': { cdd: 450, hdd: 0 }, '2026-08': { cdd: 400, hdd: 0 }, '2026-01': { cdd: 0, hdd: 950 }, '2026-02': { cdd: 0, hdd: 800 } };
      const bl = ['2025-06', '2025-07', '2025-01'];
      return { above: dashWeatherAboveBaseline(wx, bl, '2026-07'), equal: dashWeatherAboveBaseline(wx, bl, '2026-08'), hdd: dashWeatherAboveBaseline(wx, bl, '2026-01'), below: dashWeatherAboveBaseline(wx, bl, '2026-02'), none: dashWeatherAboveBaseline(wx, bl, '2026-09'), noWx: dashWeatherAboveBaseline(null, bl, '2026-07') };
    });
    check(fr.above.length === 1 && fr.above[0].metric === 'CDD' && fr.above[0].value === 450 && fr.above[0].max === 400, 'F CDD 450 above the baseline maximum 400 is listed with both numbers');
    check(fr.equal.length === 0 && fr.below.length === 0 && fr.none.length === 0 && fr.noWx.length === 0, 'F a month at or below the baseline maximum, with no weather, or no weather source is not listed');
    check(fr.hdd.length === 1 && fr.hdd[0].metric === 'HDD' && fr.hdd[0].value === 950 && fr.hdd[0].max === 900, 'F HDD 950 above the baseline maximum 900 is listed');
    // H
    check(dom.blocks.bNeg && dom.blocks.bNeg.buttons === 4 && dom.blocks.bPlain.buttons === 2, 'H every meter has its Meter Performance and bills links (data attributes) (Neg Hall ' + (dom.blocks.bNeg && dom.blocks.bNeg.buttons) + ', Neg Plain ' + (dom.blocks.bPlain && dom.blocks.bPlain.buttons) + ')');
    // Source: the alert reads the owners (no second implementation)
    const core = fs.readFileSync(path.join(ROOT, 'app', 'core.js'), 'utf8');
    check(/buildMeterPerfTableHTML\(m\.meterObj/.test(core) && !/function dashFormula/.test(core) && !/data-dash-src[^`]*onclick=/.test(core), 'source: the month calculation is the Meter Performance table (buildMeterPerfTableHTML); no second formula renderer; links use data attributes, no inline handler');
    check(/_rptQHoursRows\(data\)/.test(core) && /_rptQLongerHours\(data\)/.test(core) && /computeMeterFlagSummary\(meter, bldg\)/.test(core) && /getWeatherForBuilding\(projId, bldg\.id\)/.test(core), 'source: hours, bill flags and weather come from their owner functions');
  } finally {
    await ctx.close();
    srv.close();
  }
  console.log(fails ? fails + ' FAIL(s)' : 'PASS: dashboard negative-month alert');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('  CRASH ' + e.stack); process.exit(1); });
