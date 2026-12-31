// tools/test-six-decisions-reports.js: three report decisions of 2026-12-30 (CT-D1, RB-D1, GP-D1). Real page, synthetic data (tools/section-seed.js).
//   CT-D1  the quarterly target, the target of the period (and so Savings vs Target) of contract year 2 = the year 1 target x 1.035; year 1 unchanged
//   RB-D1  the Regression Model appendix of a report with no presented record has no Actual and no Saved column and no Total row
//   GP-D1  the Goal % of the Building Summary = the share of the contract target of the building (the number of the status and the Projected Cost);
//          a project with no target has no Goal % column
// The clock of the page is April 20, 2027 (contract year 2 = 2027; the contract of the seed starts December 17, 2025, escalation 3.5).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-six-decisions-reports.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, makeChecker, enter } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const { st, check } = makeChecker();
const A = seed.IDS.A;
const monthsTo = (n) => Array.from({ length: n }, (x, i) => i + 1);

function makeBackup(withMeasures) {
  const backup = seed.buildBackup();
  const measuresOfB = backup.en_projects.find((p) => p.id === seed.IDS.B).savingsData.measures;
  const project = backup.en_projects.find((p) => p.id === A);
  project.savingsData.measures = withMeasures ? [seed.BLDG.A1, seed.BLDG.A2].map((bldgId, i) => Object.assign({}, measuresOfB[i], { id: 'mSix' + i, bldgId, costLines: [] })) : [];
  backup['en_utility_' + seed.CUST.A].buildings.forEach((b) => b.meters.forEach((m) => { seed.addBillMonths(m, 2026, monthsTo(12), 0.9); seed.addBillMonths(m, 2027, monthsTo(3), 0.8); }));
  const wx = backup.en_wdd_66000;
  ['2026-12', '2027-01', '2027-02', '2027-03'].forEach((ym) => { if (!wx.some((r) => r.ym === ym)) wx.push(Object.assign({}, wx.find((r) => r.ym === '2025-' + ym.slice(5)), { ym })); });
  return backup;
}

function build([pid, type, choice]) {
  const byYear = type === 'quarterly' || type === 'annual';
  const data = collectReportData(pid, null, byYear ? localISODate() : null, type, _rptSelectedPeriod(Object.assign({ reportType: type }, choice)), null);
  const textOf = (html) => {
    const box = new DOMParser().parseFromString(html, 'text/html').body;
    box.querySelectorAll('td, th, div, p, h2, h3, li, tr, text').forEach((e) => e.append(' '));
    return box.textContent.replace(/\s+/g, ' ').trim();
  };
  const byMonth = Array(12).fill(0);
  data.buildings.forEach((b) => (getBldgMeasureSavingsByMo(pid, b.id) || []).forEach((v, i) => (byMonth[i] += v)));
  const b0 = data.buildings[0];
  const appendix = rptPageAppendixBaseline(1, data, 'B', {});
  let coverText = '';
  try { const cv = rptPageCover(1, data); coverText = textOf(typeof cv === 'string' ? cv : cv.html); } catch (e) { coverText = 'ERR ' + e.message; }
  const summary = b0 ? rptPageBuildingSummary(1, data, b0, {}).html : '';
  return {
    coverText, byMonth, quarterTargets: data.contract.quarterlyTargets, periodTarget: data.contract.periodTarget, annualTarget: data.contract.annualTarget, currentYear: data.contract.currentYear,
    appendixHtml: appendix.html, appendixText: textOf(appendix.html),
    summaryText: textOf(summary), summaryHasGoal: /Goal %/.test(summary),
    buildingTarget: b0 ? _rptBuildingTarget(data, b0) : 0, buildingBl: b0 ? b0.blCost : 0, oldGoal: b0 ? b0.targetPct || 10 : 0, noTarget: _rptNoTarget(data),
    resultKey: b0 ? _rptResultOf(b0, data).key : '',
  };
}
const near = (a, b) => Math.abs(a - b) < 0.01;

async function run(srv) {
  const S = await lib.openApp('six-decisions-reports', REPO, srv.base);
  try {
    await S.page.addInitScript(() => {
      const RealDate = Date, ahead = new RealDate('2027-04-20T10:00:00').getTime() - RealDate.now();
      window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + ahead); } static now() { return RealDate.now() + ahead; } };
    });
    await S.restore(makeBackup(true)); await S.reload(); await enter(S);
    const report = (type, choice) => S.page.evaluate(build, [A, type, choice]);
    const y1 = await report('annual', { year: 2026 });
    const q = (m, i) => m[i * 3] + m[i * 3 + 1] + m[i * 3 + 2];
    check(y1.currentYear === 1 && [0, 1, 2, 3].every((i) => near(y1.quarterTargets[i], q(y1.byMonth, i))), 'CT-D1 contract year 1 (2026): the four quarterly targets are the month targets, unchanged');
    check(near(y1.periodTarget, y1.byMonth.reduce((s, v) => s + v, 0)), 'CT-D1 contract year 1: the target of the period is unchanged');
    const q1 = await report('quarterly', { quarter: 1, year: 2027 });
    check(q1.currentYear === 2 && [0, 1, 2, 3].every((i) => near(q1.quarterTargets[i], q(q1.byMonth, i) * 1.035)), 'CT-D1 contract year 2 (2027): each quarterly target = the year 1 target x 1.035 (' + q1.quarterTargets.map(Math.round) + ' from ' + [0, 1, 2, 3].map((i) => Math.round(q(q1.byMonth, i))) + ')');
    check(near(q1.periodTarget, q(q1.byMonth, 0) * 1.035), 'CT-D1 contract year 2: the target of the quarter period = Q1 target x 1.035');
    const q26 = await report('quarterly', { quarter: 1, year: 2026 });
    const tgtText = (t) => (/cumulative annual target of \$([\d,]+)/.exec(t.coverText) || [])[1];
    const sumQ = (t) => Math.round(t.quarterTargets.reduce((s, v) => s + v, 0)).toLocaleString('en-US');
    check(tgtText(q26) === undefined || tgtText(q26) === Math.round(q26.annualTarget).toLocaleString('en-US'), 'CT-D1 a year 1 report that prints the finding prints the year 1 annual target (' + tgtText(q26) + ')');
    check(tgtText(q1) === sumQ(q1) && tgtText(q1) !== Math.round(q1.annualTarget).toLocaleString('en-US'), 'CT-D1 a year 2 report prints the target of year 2 (the four escalated quarterly targets, ' + tgtText(q1) + '), not the year 1 amount');
    check(near(q1.annualTarget, q1.byMonth.reduce((s, v) => s + v, 0)), 'CT-D1 annualTarget stays the year 1 base (the contract projection escalates it once)');
    const cu = await report('custom', { startDate: '2027-01-01', endDate: '2027-03-31' });
    check(near(cu.periodTarget, q(cu.byMonth, 0) * 1.035), 'CT-D1 a custom period of 2027: its target is escalated too');

    check(/Predicted/.test(y1.appendixText) && y1.appendixHtml.includes('<table'), 'RB-D1 the appendix prints its tables');
    check(!/>Actual</.test(y1.appendixHtml.replace(/<br>/g, '<')) && !/Actual/.test(y1.appendixText) && !/Saved/.test(y1.appendixText), 'RB-D1 the appendix has no Actual and no Saved');
    check(!/rpt-tot/.test(y1.appendixHtml), 'RB-D1 the appendix has no Total row (it needs Actual and Saved)');
    const qr = await report('quarterly', { quarter: 1, year: 2026 });
    check(/Actual/.test(qr.appendixText) && /Saved/.test(qr.appendixText), 'RB-D1 a quarterly report keeps its Actual and Saved columns (the decision is for annual and custom reports)');

    check(y1.summaryHasGoal && y1.buildingTarget > 0 && y1.buildingBl > 0, 'GP-D1 the building summary has a Goal % column (the project has a target)');
    const goal = ((y1.buildingTarget / y1.buildingBl) * 100).toFixed(1) + '%';
    check(y1.summaryText.includes(goal) && goal !== y1.oldGoal.toFixed(1) + '%', 'GP-D1 Goal % = building target ' + Math.round(y1.buildingTarget) + ' / baseline cost ' + Math.round(y1.buildingBl) + ' = ' + goal + ' (was ' + y1.oldGoal.toFixed(1) + '%)');

    await S.restore(makeBackup(false)); await S.reload(); await enter(S);
    const none = await report('annual', { year: 2026 });
    check(none.noTarget && !none.summaryHasGoal && none.summaryText.length > 0, 'GP-D1 a project with no target prints no Goal % column');
    const errs = S.loadErrors.concat(S.errors, S.pageErrors).filter((e) => !/Content Security Policy|Fetch API cannot load/.test(e));
    check(errs.length === 0, 'no console or page error (' + errs.slice(0, 2).join(' | ') + ')');
  } finally { await S.close(); }
}
(async () => {
  const srv = await lib.startServer(REPO);
  try { await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {}); await run(srv); }
  catch (e) { st.failed++; console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e)); }
  finally { srv.close(); }
  console.log('[six decisions reports] ' + st.passed + ' passed, ' + st.failed + ' failed');
  process.exit(st.failed ? 1 : 0);
})();
