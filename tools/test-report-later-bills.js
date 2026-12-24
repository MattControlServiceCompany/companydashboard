// tools/test-report-later-bills.js: a report of a past period does not change when bills of later months arrive (backlog 17107fd3)
// or when the page is opened on a later day (backlog 1d5f9f5a: the contract year came from today's date).
// Real page, synthetic data (tools/section-seed.js), the clock of the page on March 5, 2027. Building A has bills for all of 2026. The same
// reports are built without and with bills of January and February 2027 (much higher use), and again on January 10, 2028, after the next
// anniversary of the contract (December 17). Every page must be the same text. All months of 2026 are contract year 1.
// A period of 14 months must show each January with its own use. Propane has no later bill: a delivery fills the tank for the days before
// it, so the method itself gives a part of a January delivery to December.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-report-later-bills.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, makeChecker, enter } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const { st, check } = makeChecker();
const A = seed.IDS.A;
const pad = (n) => String(n).padStart(2, '0');

// Bills of one meter for the months [first, last] of a year, made from the bills of 2025 with another use. All parts of the bill change together.
function addMonths(meter, year, months, factor) {
  const usage = ['kwh', 'therms', 'gallonsDelivered', 'waterUsage', 'kwhCharge', 'gasCharge', 'waterCharge', 'totalCost', 'facKW', 'demandKW', 'billedKW', 'demandCharge', 'facilitiesCharge'];
  months.forEach((mo) => {
    const ym = year + '-' + pad(mo);
    if (meter.bills.some((b) => b.end.startsWith(ym))) return;
    const like = meter.bills.find((b) => b.end.startsWith('2025-' + pad(mo)));
    const last = new Date(Date.UTC(year, mo, 0)).getUTCDate();
    const bill = Object.assign({}, like, { id: 'r' + meter.id + ym, start: ym + '-01', end: ym + '-' + last, numberOfDays: String(last) });
    usage.forEach((f) => { if (bill[f] != null) bill[f] = typeof like[f] === 'string' ? (Number(like[f]) * factor).toFixed(4) : Math.round(like[f] * factor * 100) / 100; });
    meter.bills.push(bill);
  });
}
const allMonths = (n) => Array.from({ length: n }, (x, i) => i + 1);

// In the page: the reports of the project as text, with a line break for each cell and block, and the values that charts keep in a title.
function buildReports([pid, requests]) {
  const out = {};
  requests.forEach(([name, type, choice]) => { // the same call as the Generate button (app/report-preview.js)
    const byYear = type === 'quarterly' || type === 'annual';
    const data = collectReportData(pid, null, byYear ? localISODate() : null, type, _rptSelectedPeriod(Object.assign({ reportType: type }, choice)), null);
    if (!data) { out[name] = null; return; }
    out[name] = {
      months: (data.period.yearMonths || []).join(),
      pages: generateReportHTML(data, {}).split('<div class="rpt-page').slice(1).map((h) => {
        const box = new DOMParser().parseFromString('<div class="rpt-page' + h, 'text/html').body;
        const title = box.querySelector('.rpt-pg-title');
        const marks = [...box.querySelectorAll('[title]')].map((e) => e.getAttribute('title') + ' ' + e.style.height);
        return { title: title ? title.textContent.trim() : '(no title)', text: box.textContent.replace(/\s+/g, ' ').trim() + '\n' + marks.join('\n') };
      }),
    };
  });
  return out;
}

async function run(srv) {
  const S = await lib.openApp('report-later-bills', REPO, srv.base);
  try {
    const P = S.page;
    const setClock = (day) => P.addInitScript((day) => { // the clock of the page; the last call wins
      const RealDate = (window.RealDate = window.RealDate || Date);
      const ahead = new RealDate(day + 'T10:00:00').getTime() - RealDate.now();
      window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + ahead); } static now() { return RealDate.now() + ahead; } };
    }, day);
    await setClock('2027-03-05');
    const makeBackup = (later) => {
      const backup = seed.buildBackup();
      const key = Object.keys(backup).find((k) => k.startsWith('en_utility_') && JSON.stringify(backup[k]).includes(seed.BLDG.A1));
      const buildings = backup[key].buildings || backup[key];
      buildings.forEach((b) => b.meters.forEach((m) => { addMonths(m, 2026, allMonths(12), 0.9); if (later && m.commodity !== 'Propane') addMonths(m, 2027, [1, 2], 1.7); }));
      const wx = backup.en_wdd_66000;
      ['2026-12', '2027-01', '2027-02'].forEach((ym) => { if (!wx.some((r) => r.ym === ym)) wx.push(Object.assign({}, wx.find((r) => r.ym === '2025-' + ym.slice(5)), { ym })); });
      return backup;
    };
    const requests = [1, 2, 3, 4].map((q) => ['Quarter ' + q + ' 2026', 'quarterly', { quarter: q, year: 2026 }]);
    requests.push(['Annual 2026', 'annual', { year: 2026 }], ['May to October 2026', 'custom', { startDate: '2026-05-01', endDate: '2026-10-31' }]);

    await S.restore(makeBackup(false)); await S.reload(); await enter(S);
    const before = await P.evaluate(buildReports, [A, requests]);
    await S.restore(makeBackup(true)); await S.reload(); await enter(S);
    const after = await P.evaluate(buildReports, [A, requests]);
    const nextYear = await P.evaluate(buildReports, [A, [['January to February 2027', 'custom', { startDate: '2027-01-01', endDate: '2027-02-28' }]]]);
    const contractYears = (report) => [...new Set(report.pages.map((pg) => pg.text).join(' ').match(/Year \d of \d/g))].join();
    check(contractYears(nextYear['January to February 2027']) === 'Year 2 of 3', 'a report of January and February 2027 is contract year 2 (' + contractYears(nextYear['January to February 2027']) + ')');
    const compare = (after, when) => requests.forEach(([name]) => {
      const b = before[name], a = after[name];
      check(!!b && b.pages.length > 3, name + ': the report has pages (' + (b && b.pages.length) + ', months ' + (b && b.months) + ')');
      if (!b || !a) return;
      check(contractYears(a) === 'Year 1 of 3', name + ': contract year 1 ' + when + ' (' + contractYears(a) + ')');
      check(a.months === b.months && a.pages.length === b.pages.length, name + ': the same months and page count ' + when + ' (' + a.pages.length + ')');
      const changed = [];
      b.pages.forEach((pg, i) => {
        const other = a.pages[i]; if (!other || other.text === pg.text) return;
        let k = 0; while (pg.text[k] === other.text[k]) k++;
        changed.push('page ' + (i + 1) + ' "' + pg.title + '": "' + pg.text.slice(Math.max(0, k - 50), k + 40) + '" became "' + other.text.slice(Math.max(0, k - 50), k + 40) + '"');
      });
      check(changed.length === 0, name + ': no page changes ' + when + (changed.length ? ' ' + changed.length + ' CHANGED ' + changed.slice(0, 3).join(' | ') : ''));
    });
    compare(after, 'with the bills of January and February 2027');

    // 14 months: the charts of the Electric and the Natural Gas pages hold each month with its own use
    const long = await P.evaluate((pid) => {
      const data = collectReportData(pid, null, null, 'custom', { startYm: '2026-01', endYm: '2027-02' }, null);
      const html = generateReportHTML(data, {});
      const box = new DOMParser().parseFromString(html, 'text/html').body;
      const own = (com) => { const m = {}; data.buildings.forEach((b) => ((b[com] && b[com].monthly) || []).forEach((x) => (m[x.month] = (m[x.month] || 0) + x.cur))); return data.period.yearMonths.map((ym) => Math.round(m[ym] || 0)); };
      // the pages of one fuel (a project with gas and propane prints both on one page, so the gas page is made here)
      const shown = (html, unit) => [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('[title^="Cur "]')].map((e) => e.getAttribute('title')).filter((t) => t.endsWith(' ' + unit)).map((t) => Number(t.replace(/[^\d.]/g, '')));
      return { months: data.period.yearMonths.length, sections: [...new Set([...box.querySelectorAll('[data-section]')].map((e) => e.getAttribute('data-section')))].join(), electric: own('electric'), shownElectric: shown(rptPageElectric(1, data), 'kWh'), gas: own('gas'), shownGas: shown(rptPageGas(1, data), 'Therms') };
    }, A);
    check(long.months === 14, '14 months from January 2026 to February 2027 (' + long.months + '; sections ' + long.sections + ')');
    check(long.electric[0] !== long.electric[12], 'the two Januaries have different use in the test data (' + long.electric[0] + ', ' + long.electric[12] + ')');
    check(long.electric.join() === long.shownElectric.join(), 'Electric page, 14 months: each bar is the use of its own month (' + long.shownElectric.join(' ') + ' / owner ' + long.electric.join(' ') + ')');
    check(long.gas.join() === long.shownGas.join(), 'Natural Gas page, 14 months: each bar is the use of its own month (' + long.shownGas.join(' ') + ' / owner ' + long.gas.join(' ') + ')');
    await setClock('2028-01-10'); await S.restore(makeBackup(false)); await S.reload(); await enter(S);
    compare(await P.evaluate(buildReports, [A, requests]), 'on January 10, 2028');
    const errs = S.loadErrors.concat(S.errors, S.pageErrors).filter((e) => !/Content Security Policy|Fetch API cannot load/.test(e));
    check(errs.length === 0, 'no console or page error in the run (' + errs.slice(0, 2).join(' | ') + ')');
  } finally { await S.close(); }
}
(async () => {
  const srv = await lib.startServer(REPO);
  try { await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {}); await run(srv); }
  catch (e) { st.failed++; console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e)); }
  finally { srv.close(); }
  console.log('[report later bills] ' + st.passed + ' passed, ' + st.failed + ' failed');
  process.exit(st.failed ? 1 : 0);
})();
