// tools/test-report-period-words.js: an annual, custom or to-date report names its own months and compares with the target of its own months
// (backlog 5dc4c5cd). Before: a custom report was titled "Quarterly" and "2026 Annual", compared ten months with the target of twelve on one
// page and with the target of the first quarter on another, and a project with no contract printed "Year 1 of 3 of the savings contract".
// Real page, synthetic data (tools/section-seed.js). The expected target is the sum of the month targets of the selected measures
// (getBldgMeasureSavingsByMo, the owner) over the months of the report.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-report-period-words.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, makeChecker, enter } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const { st, check } = makeChecker();
const A = seed.IDS.A;
const monthsTo = (n) => Array.from({ length: n }, (x, i) => i + 1);

// Project A with bills of 2026 up to a month, with or without measures (= a target), and a contract type.
function makeBackup(lastMonth, withTarget, contractType) {
  const backup = seed.buildBackup();
  const project = backup.en_projects.find((p) => p.id === A);
  const measuresOfB = backup.en_projects.find((p) => p.id === seed.IDS.B).savingsData.measures;
  project.contractType = contractType;
  if (withTarget) project.savingsData.measures = [seed.BLDG.A1, seed.BLDG.A2].map((bldgId, i) => Object.assign({}, measuresOfB[i], { id: 'mWord' + i, bldgId, costLines: [] }));
  backup['en_utility_' + seed.CUST.A].buildings.forEach((b) => b.meters.forEach((m) => seed.addBillMonths(m, 2026, monthsTo(lastMonth), 0.9)));
  const wx = backup.en_wdd_66000;
  if (!wx.some((r) => r.ym === '2026-12')) wx.push(Object.assign({}, wx.find((r) => r.ym === '2025-12'), { ym: '2026-12' }));
  return backup;
}

// In the page: one report as the text of its pages, and the values it was built from.
function buildReport([pid, type, choice]) {
  const byYear = type === 'quarterly' || type === 'annual'; // the same call as the Generate button (app/report-preview.js)
  const data = collectReportData(pid, null, byYear ? localISODate() : null, type, _rptSelectedPeriod(Object.assign({ reportType: type }, choice)), null);
  const html = generateReportHTML(data, { boardSummary: true });
  const usd = (text) => Number(text.replace(/[^\d.-]/g, '').replace(/^-*/, (s) => (s ? '-' : '')));
  const months = data.period.yearMonths;
  let ownerTarget = 0;
  data.buildings.forEach((b) => { const byMonth = getBldgMeasureSavingsByMo(pid, b.id); if (byMonth) months.forEach((ym) => (ownerTarget += byMonth[Number(ym.slice(5)) - 1])); });
  const pages = html.split('<div class="rpt-page').slice(1).map((h) => {
    const box = new DOMParser().parseFromString('<div class="rpt-page' + h, 'text/html').body;
    box.querySelectorAll('td, th, div, p, h2, h3, li, tr, text').forEach((e) => e.append(' '));
    const title = box.querySelector('.rpt-pg-title');
    const portfolio = [...box.querySelectorAll('tr')].find((tr) => /Total Portfolio|^\s*Total/.test(tr.textContent) && /Projected\s*Cost/.test(tr.closest('table').textContent));
    const broken = h.replace(/data:image[^"')]*/g, '').match(/<[^>]*(?:NaN|undefined)[^>]*>/);
    return { broken: broken ? broken[0].slice(0, 200) : '', title: title ? title.textContent.trim() : '', section: box.firstElementChild.getAttribute('data-section') || '', text: box.textContent.replace(/\s+/g, ' ').trim(),
      totals: portfolio ? [...portfolio.children].map((td) => td.textContent).filter((t) => t.includes('$')).map(usd) : null };
  });
  const projection = _rptContractProjection(data);
  return { months, label: data.period.label, pages, ownerTarget, periodTarget: data.contract.periodTarget, target: _fmtUSD(ownerTarget, '$0'), savings: _fmtUSD(data.totals.savings, '$0'), baselineCost: data.totals.blCost,
    actuals: data.contract.quarterlyActuals, actualsThrough: data.contract.actualsThroughQuarter, quarterTargets: data.contract.quarterlyTargets, annualTarget: data.contract.annualTarget,
    yearOne: projection.years[0].savings, leftOut: data.leftOutSections || [] };
}

// The pages that speak about the period. The appendices and the projection page keep their own "Annual" and "Quarterly" columns.
const WORD_SECTIONS = ['boardSummary', 'cover', 'financial', 'savingsPerformance', 'environmental', 'observations', 'approvedChanges'];
const wordPages = (r) => r.pages.filter((p) => WORD_SECTIONS.includes(p.section) || /^(Financial Summary|Savings Performance|Environmental Impact|Observations|Approved)/.test(p.title));
function found(pages, re, allowed) {
  const hits = [];
  pages.forEach((p) => { let text = p.text; (allowed || []).forEach((a) => (text = text.replace(a, ''))); const m = text.match(re); if (m) hits.push((p.title || p.section) + ': "' + text.slice(Math.max(0, m.index - 40), m.index + 40) + '"'); });
  return hits;
}
const none = (hits, what) => check(hits.length === 0, what + (hits.length ? ' FOUND ' + hits.slice(0, 3).join(' | ') : ''));

async function run(srv) {
  const S = await lib.openApp('report-period-words', REPO, srv.base);
  try {
    const P = S.page;
    const report = async (type, choice) => {
      const r = await P.evaluate(buildReport, [A, type, choice || {}]);
      none(found(r.pages, /undefined|NaN|\bnull\b/).concat(r.pages.filter((p) => p.broken).map((p) => (p.title || p.section) + ' ' + p.broken)), type + ' report, ' + r.label + ': no broken value');
      return r;
    };
    const load = async (...how) => { await S.restore(makeBackup(...how)); await S.reload(); await enter(S); };
    await P.addInitScript(() => { // the clock of the page: January 20, 2027
      const RealDate = Date, ahead = new RealDate('2027-01-20T10:00:00').getTime() - RealDate.now();
      window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + ahead); } static now() { return RealDate.now() + ahead; } };
    });
    const partYear = (r, name, periodName) => {
      const pages = wordPages(r), cover = r.pages.find((p) => p.section === 'cover'), all = r.pages.map((p) => p.text).join(' ');
      check(pages.length >= 6, name + ': the pages are found (' + pages.map((p) => p.title || p.section).join(', ') + ')');
      check(r.ownerTarget > 0 && Math.abs(r.periodTarget - r.ownerTarget) < 0.01, name + ': the target is the sum of its ' + r.months.length + ' months (' + r.target + ')');
      check(cover.text.includes(periodName + ' Target') && cover.text.includes(r.target), name + ': the cover prints "' + periodName + ' Target" ' + r.target);
      const fin = r.pages.find((p) => p.totals);
      check(!!fin && Math.abs(fin.totals[0] - fin.totals[1] - r.ownerTarget) <= 1, name + ': Financial Summary: baseline cost less projected cost is the same target (' + (fin && fin.totals.slice(0, 2).join(' - ')) + ')');
      const projection = r.pages.find((p) => p.section === 'contractProjection');
      check(projection.text.includes(periodName + ' vs Target') && projection.text.includes(r.target), name + ': the projection page compares the same months with the same target');
      none(found(pages, /quarter|\bQ[1-4]\b/i, [/Quarterly Savings — Dollars Saved by Quarter.*/]), name + ': no quarter in the words');
      none(found(pages, /annual(?!ized)|full reporting-year/i, [/with a cumulative annual target of \$[\d,]+/, /Annual Energy Management Services Report/, /2026 Annual Report/g]), name + ': no "annual" for a part of a year');
      none(found(pages, /Projected vs Actual|Projected Baseline|verified cost avoidance|likely (?:increased|reduced)|Continue current operating strategy|Energy Reduced|Observations & Recommendations/), name + ': no wrong chart name, no guess and no standard advice');
      check(/Savings use the rates of the report month/.test(r.pages.find((p) => /Financial Summary$/.test(p.title)).text), name + ': Financial Summary says how savings are calculated');
      check(/Electricity Use Change/.test(cover.text) && /Monthly Cost: Baseline vs Actual/.test(all), name + ': the gauge and the chart have the name of what they show');
      check(!/Upcoming Scheduled Changes|2nd Monday|Next Quarter|review meeting/.test(all), name + ': no empty table, no meeting or labor hours that the data does not hold');
    };

    await load(10, true, 'sharedSavings');
    const ten = await report('custom', { startDate: '2026-01-01', endDate: '2026-10-31' });
    partYear(ten, 'January to October', 'January to October 2026');
    check(ten.actualsThrough === 3 && ten.actuals.every((v) => v !== null), 'January to October: three quarters are complete, the fourth has started (' + ten.actuals.map((v) => v && Math.round(v)).join() + ')');
    const expected = ten.actuals[0] + ten.actuals[1] + ten.actuals[2] + ten.quarterTargets[3];
    check(Math.abs(ten.yearOne - expected) <= 2, 'January to October: contract year 1 = three measured quarters and the target of the fourth (' + ten.yearOne.toFixed(2) + ' = ' + expected.toFixed(2) + ')');
    const may = await report('custom', { startDate: '2026-05-01', endDate: '2026-05-31' });
    check(may.label === 'May 2026', 'one month: the label is "May 2026" (' + may.label + ')');
    partYear(may, 'One month', 'May 2026');
    check(may.actualsThrough === 1 && may.actuals[0] !== null && Math.abs(may.yearOne - may.actuals[0] - may.quarterTargets[1] - may.quarterTargets[2] - may.quarterTargets[3]) <= 2, 'one month: contract year 1 = the measured first quarter and three targets');
    partYear(await report('cumulative'), 'Cumulative', 'January to October 2026');
    partYear(await report('annual', { year: 2026 }), 'Annual report with ten months', 'January to October 2026');

    await load(12, true, 'sharedSavings');
    const year = await report('annual', { year: 2026 });
    const cover = year.pages.find((p) => p.section === 'cover').text;
    check(year.months.length === 12 && Math.abs(year.periodTarget - year.annualTarget) < 0.01, 'full year: the target is the annual target (' + year.target + ')');
    check(cover.includes('2026 Annual Target') && cover.includes('Annual Energy Management Services Report') && cover.includes(year.target), 'full year: the cover says Annual');
    check(year.actualsThrough === 4 && Math.abs(year.yearOne - year.actuals.reduce((s, v) => s + v, 0)) <= 2, 'full year: contract year 1 is the four measured quarters');
    none(found(wordPages(year), /quarterly (?!savings)|next quarter/i), 'full year: no quarterly wording');

    await load(10, false, 'sharedSavings');
    const noTarget = await report('custom', { startDate: '2026-01-01', endDate: '2026-10-31' });
    none(found(noTarget.pages, /\btargets?\b|projected cost/i), 'no target: no target in the report');
    check(!noTarget.pages.some((p) => p.section === 'contractProjection') && noTarget.leftOut.includes('Contract Projection'), 'no target: the projection page is left out and the site names it');
    check(noTarget.pages.find((p) => p.section === 'cover').text.includes(noTarget.savings), 'no target: the cover prints the savings (' + noTarget.savings + ')');

    await load(10, false, 'none');
    const CONTRACT = /contract|agreement/i, FACT = [/this project has no Service Agreement on file, so contracted savings are not calculated for this building/g, /(?:This project has )?No Service Agreement on File(?:, so savings are not calculated)?/gi, /under the Agreement/g];
    const FALSE_ZERO = /savings (?:measured )?were \$0|\$0 in verified|measured savings of \$0|electricity 0 kWh|\$0 ?(?:Q3 2026 Savings|January to October 2026 (?:Actual )?Savings)/i;
    const noContract = await report('custom', { startDate: '2026-01-01', endDate: '2026-10-31' });
    none(found(noContract.pages, CONTRACT, FACT), 'no contract, custom report: no contract year, period or term');
    none(found(noContract.pages, FALSE_ZERO), 'no contract, custom report: savings that are not calculated are not stated as $0');
    check(/savings are not calculated/.test(noContract.pages.find((p) => p.section === 'cover').text), 'no contract, custom report: the cover says that savings are not calculated');
    const board = noContract.pages.find((p) => p.section === 'boardSummary').text, costs = noContract.pages.find((p) => /Financial Summary$/.test(p.title)).text;
    check(/Period Energy Cost/.test(board) && !/Period Savings|Avoided|No monthly savings/.test(board), 'no contract, custom report: the board page shows the energy cost, no savings and no emissions avoided');
    check(!/\$0(?![\d.])/.test(costs), 'no contract, custom report: no "$0" savings in the Financial Summary (' + (costs.match(/.{30}\$0(?![\d.]).{0,20}/) || [''])[0] + ')');
    const quarter = await report('quarterly', { quarter: 3, year: 2026 });
    none(found(quarter.pages, CONTRACT, FACT), 'no contract, quarterly report: no contract year, period or page');
    none(found(quarter.pages, FALSE_ZERO), 'no contract, quarterly report: savings that are not calculated are not stated as $0');
    check(quarter.leftOut.includes('Contract Projection'), 'no contract, quarterly report: the site names the page that is left out');

    const errs = S.loadErrors.concat(S.errors, S.pageErrors).filter((e) => !/Content Security Policy|Fetch API cannot load/.test(e));
    check(errs.length === 0, 'no console or page error in the run (' + errs.slice(0, 2).join(' | ') + ')');
  } finally { await S.close(); }
}
(async () => {
  const srv = await lib.startServer(REPO);
  try { await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {}); await run(srv); }
  catch (e) { st.failed++; console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e)); }
  finally { srv.close(); }
  console.log('[report period words] ' + st.passed + ' passed, ' + st.failed + ' failed');
  process.exit(st.failed ? 1 : 0);
})();
