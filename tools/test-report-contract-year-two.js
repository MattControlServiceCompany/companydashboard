// tools/test-report-contract-year-two.js: a report of the second contract year (backlog 93038563).
// Before: the projection printed the target of year 1 as if it was saved, the chart lost the savings of year 1, "Savings billed to date" left out
// year 1 with no word on it, and the report called 2026 the baseline year, because it took "the year before the report". The baseline is 2025.
// Real page, synthetic data (tools/section-seed.js), the clock of the page on April 20, 2027. Building A has bills for 2026 and January to March 2027.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-report-contract-year-two.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, makeChecker, enter } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const { st, check } = makeChecker();
const A = seed.IDS.A;
const monthsTo = (n) => Array.from({ length: n }, (x, i) => i + 1);

function makeBackup() {
  const backup = seed.buildBackup();
  const measuresOfB = backup.en_projects.find((p) => p.id === seed.IDS.B).savingsData.measures;
  const project = backup.en_projects.find((p) => p.id === A);
  project.savingsData.measures = [seed.BLDG.A1, seed.BLDG.A2].map((bldgId, i) => Object.assign({}, measuresOfB[i], { id: 'mYearTwo' + i, bldgId, costLines: [] }));
  backup['en_utility_' + seed.CUST.A].buildings.forEach((b) => b.meters.forEach((m) => { seed.addBillMonths(m, 2026, monthsTo(12), 0.9); seed.addBillMonths(m, 2027, monthsTo(3), 0.8); }));
  const wx = backup.en_wdd_66000;
  ['2026-12', '2027-01', '2027-02', '2027-03'].forEach((ym) => { if (!wx.some((r) => r.ym === ym)) wx.push(Object.assign({}, wx.find((r) => r.ym === '2025-' + ym.slice(5)), { ym })); });
  return backup;
}

// In the page: one report as text (a space after each cell and block) and the values it was built from.
function buildReport([pid, type, choice]) {
  const byYear = type === 'quarterly' || type === 'annual'; // the same call as the Generate button (app/report-preview.js)
  const data = collectReportData(pid, null, byYear ? localISODate() : null, type, _rptSelectedPeriod(Object.assign({ reportType: type }, choice)), null);
  const textOf = (html) => {
    const box = new DOMParser().parseFromString(html, 'text/html').body;
    box.querySelectorAll('td, th, div, p, h2, h3, li, tr, text').forEach((e) => e.append(' '));
    return box.textContent.replace(/\s+/g, ' ').trim();
  };
  const projection = _rptContractProjection(data);
  const byMonth = Array(12).fill(0);
  data.buildings.forEach((b) => (getBldgMeasureSavingsByMo(pid, b.id) || []).forEach((v, i) => (byMonth[i] += v)));
  return {
    text: textOf(generateReportHTML(data, {})),
    projectionPage: textOf(rptPageContractProjection(1, data)),
    baselineMonths: [...new Set(data.buildings.flatMap((b) => b.blMonths || []))].sort(),
    baselineWeather: (data.weather.monthly || []).filter((w) => w.month.startsWith('2025-0')).slice(0, 3).map((w) => Math.round(w.hddBl)),
    currentYear: data.contract.currentYear, pastYearActuals: data.contract.pastYearActuals || [], actuals: data.contract.quarterlyActuals, quarterTargets: data.contract.quarterlyTargets,
    ownerQuarterTarget: byMonth[0] + byMonth[1] + byMonth[2], rows: projection.years.map((y) => ({ year: y.year, savings: y.savings, past: !!y.past, usd: _fmtUSD(y.savings, '$0') })), total: projection.totalSavings,
    billedAll: _fmtUSD((data.contract.pastYearActuals || []).reduce((s, v) => s + v, 0) + _rptBilledToDate(data.contract, 1), '$0'),
  };
}
const around = (text, re) => { const m = text.match(re); return m ? '"' + text.slice(Math.max(0, m.index - 60), m.index + 60) + '"' : ''; };

async function run(srv) {
  const S = await lib.openApp('report-contract-year-two', REPO, srv.base);
  try {
    await S.page.addInitScript(() => { // the clock of the page: April 20, 2027
      const RealDate = Date, ahead = new RealDate('2027-04-20T10:00:00').getTime() - RealDate.now();
      window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + ahead); } static now() { return RealDate.now() + ahead; } };
    });
    await S.restore(makeBackup()); await S.reload(); await enter(S);
    const report = (type, choice) => S.page.evaluate(buildReport, [A, type, choice]);
    const yearOne = await report('annual', { year: 2026 });
    const billedYearOne = yearOne.actuals.reduce((s, v) => s + v, 0);
    check(yearOne.currentYear === 1 && yearOne.pastYearActuals.length === 0 && billedYearOne > 0, 'annual report 2026: contract year 1, no earlier year, savings billed ' + Math.round(billedYearOne));
    check(!/in contract year/.test(yearOne.text), 'annual report 2026: "to date" needs no year');

    for (const [name, type, choice] of [['Quarter 1 2027', 'quarterly', { quarter: 1, year: 2027 }], ['January to March 2027', 'custom', { startDate: '2027-01-01', endDate: '2027-03-31' }]]) {
      const r = await report(type, choice);
      check(r.currentYear === 2, name + ': contract year 2');
      check(r.pastYearActuals.length === 1 && Math.abs(r.pastYearActuals[0] - billedYearOne) < 0.01, name + ': the savings of year 1 are the four billed quarters of 2026 (' + r.pastYearActuals.map(Math.round) + ')');
      check(r.rows[0].past && Math.abs(r.rows[0].savings - billedYearOne) <= 1 && !r.rows[1].past && !r.rows[2].past, name + ': projection row of year 1 = savings billed, not the target');
      check(Math.abs(r.rows[1].savings - (r.actuals[0] + r.quarterTargets[1] + r.quarterTargets[2] + r.quarterTargets[3])) <= 1, name + ': projection row of year 2 = the measured quarter and three targets');
      check(r.total === r.rows.reduce((s, y) => s + y.savings, 0), name + ': the total is the sum of the rows');
      check(/Year 1 ?\(savings billed\)/.test(r.projectionPage) && r.projectionPage.includes(r.rows[0].usd), name + ': the page says "savings billed" for year 1 and prints ' + r.rows[0].usd);
      check(r.projectionPage.includes(r.billedAll), name + ': the chart point holds year 1 and the first quarter of year 2 (' + r.billedAll + ')');
      check(Math.abs(r.quarterTargets[0] - r.ownerQuarterTarget * 1.035) < 0.01, name + ': the quarterly target is the sum of its month targets x 1.035 (decision CT-D1: contract year 2 is escalated 3.5%)');
      check(r.baselineMonths.every((ym) => ym.startsWith('2025-')) && r.baselineMonths.length === 12, name + ': the baseline of the test data is 2025');
      const wrongYear = /baseline[^.]{0,40}\b2026\b|\b2026 (?:baseline|use in the same month|weather|rates|bills)|degree days (?:of|\() ?2026/i;
      check(!wrongYear.test(r.text), name + ': 2026 is never called the baseline year ' + around(r.text, wrongYear));
      check(!/undefined|NaN/.test(r.text), name + ': no broken value ' + around(r.text, /undefined|NaN/));
      if (type !== 'quarterly') continue;
      const toDate = r.text.match(/Savings billed to date(?! in contract year 2)/);
      check(/Savings billed to date in contract year 2/.test(r.text) && !toDate, name + ': "to date" names the contract year ' + (toDate ? around(r.text, /Savings billed to date(?! in contract year 2)/) : ''));
      check(/Baseline EUI, ?same months of 2025/.test(r.text) && /Actual EUI, ?Apr\s2026– ?Mar\s2027/.test(r.text) && /the use of April 2026 through March 2027 × 12/.test(r.text), name + ': the energy use intensity names its own months, April 2026 to March 2027 ' + around(r.text, /Actual EUI,/));
      check(/2025/.test(r.text) && r.baselineWeather.length === 3 && r.baselineWeather.every((days) => days > 0 && r.text.includes(days.toLocaleString('en-US'))), name + ': the weather table prints the baseline degree days (' + r.baselineWeather + ')');
    }
    const errs = S.loadErrors.concat(S.errors, S.pageErrors).filter((e) => !/Content Security Policy|Fetch API cannot load/.test(e));
    check(errs.length === 0, 'no console or page error in the run (' + errs.slice(0, 2).join(' | ') + ')');
  } finally { await S.close(); }
}
(async () => {
  const srv = await lib.startServer(REPO);
  try { await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {}); await run(srv); }
  catch (e) { st.failed++; console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e)); }
  finally { srv.close(); }
  console.log('[report contract year two] ' + st.passed + ' passed, ' + st.failed + ' failed');
  process.exit(st.failed ? 1 : 0);
})();
