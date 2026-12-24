// tools/test-savings-year-tables.js: a savings table by calendar month (January to December) holds ONE year (backlog 11dfa080).
// From month 13 with savings on, the tables added January of two years and compared the sum with one baseline January. Real page, synthetic
// data (tools/section-seed.js), the clock of the page on two days: one year with savings, and February of the next year (two Januaries).
// It also checks the baseline of the two building panels (backlog a5a00ab4): the one owner, not a sum of bill costs.
// Tables: Energy Graphics > Performance Verification (building and project), Utility Data > project Performance, building Performance.
// Every expected value comes from the savings owners (getBuildingSavingsByYM, billableSavingsWithPresented), called in the page.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-savings-year-tables.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, makeChecker, enter } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const { st, check } = makeChecker();
const A = seed.IDS.A, B1 = seed.BLDG.A1, B2 = seed.BLDG.A2;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const money = (t) => (/^\s*(—|)\s*$/.test(String(t)) ? null : Number(String(t).replace(/−/g, '-').replace(/[$,%\s+]/g, '')));
const same = (shown, owner, tolerance) => (shown == null ? owner == null : owner != null && Math.abs(shown - owner) <= (tolerance || 0.0051));

// The page clock: a fixed day, set before the scripts of the page run (window.RealDate keeps the browser's own clock).
const setDay = (P, day) =>
  P.addInitScript((d) => {
    const RealDate = (window.RealDate = window.RealDate || Date);
    const ahead = new RealDate(d + 'T10:00:00').getTime() - RealDate.now();
    window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + ahead); } static now() { return RealDate.now() + ahead; } };
  }, day);

// In the page: the owner values per building and for the project, by year.
function ownerValues(pid) {
  const byBldg = {};
  getUDBldgs(pid).forEach((b) => (byBldg[b.id] = getBuildingSavingsByYM(b, pid)));
  const yms = [...new Set(Object.values(byBldg).flatMap((x) => Object.keys(x)))].sort();
  const years = [...new Set(yms.map((y) => y.slice(0, 4)))].sort().reverse();
  const out = { yms, years, year: {}, all: billableSavingsWithPresented(pid, yms, byBldg).byBldg };
  const basis = getProjectCostBasis(pid);
  const baseOf = (list) => { const m = aggBaseMoMapForBldgs(list, basis, pid); return Array.from({ length: 12 }, (x, i) => m[i] || 0); };
  out.base = { project: baseOf(getUDBldgs(pid)) };
  getUDBldgs(pid).forEach((b) => (out.base[b.id] = baseOf([b])));
  years.forEach((year) => {
    const list = yms.filter((y) => y.startsWith(year));
    const bill = billableSavingsWithPresented(pid, list, byBldg);
    const months = { project: {} };
    Object.keys(byBldg).forEach((id) => { months[id] = {}; list.forEach((y) => { if (byBldg[id][y] == null) return; const mo = +y.slice(5) - 1; months[id][mo] = byBldg[id][y]; months.project[mo] = (months.project[mo] || 0) + byBldg[id][y]; }); });
    out.year[year] = { months, total: Object.assign({ project: bill.total }, bill.byBldg) };
  });
  return out;
}
// In the page: the cell text of the first table after (or in) an element.
const tableIn = (P, selector, heading) => P.evaluate(([sel, head]) => {
  const root = document.querySelector(sel); if (!root) return null;
  const table = [...root.querySelectorAll('table')].find((t) => { const box = t.parentElement.previousElementSibling; return !head || (box && box.textContent.includes(head)); });
  if (!table) return null;
  const title = table.parentElement.previousElementSibling;
  return { title: title ? title.textContent.trim() : '', rows: [...table.rows].map((r) => [...r.cells].map((x) => x.textContent.trim())) };
}, [selector, heading || '']);
// savCol and pctCol: the columns of the savings and the percent. own = months, total, base of the owner.
function checkMonthTable(label, t, savCol, pctCol, months, total, base, yearWord) {
  if (!t) { check(false, label + ': the table is on the page'); return; }
  const annualBase = base.reduce((s, v) => s + v, 0);
  const wrong = [];
  MONTHS.forEach((mn, mo) => {
    const r = t.rows.find((x) => x[0] === mn); if (!r) { wrong.push(mn + ' no row'); return; }
    if (!same(money(r[savCol]), months[mo] == null ? null : months[mo])) wrong.push(mn + ' ' + r[savCol] + ' owner ' + months[mo]);
    if (months[mo] != null && base[mo] > 0 && !same(money(r[pctCol]), (months[mo] / base[mo]) * 100, 0.051)) wrong.push(mn + ' ' + r[pctCol] + ' owner ' + ((months[mo] / base[mo]) * 100).toFixed(2) + '%');
  });
  const annual = t.rows.find((x) => /^Annual/.test(x[0]));
  if (!annual || annual[0] !== 'Annual' + yearWord) wrong.push('last row ' + (annual && annual[0]));
  else if (!same(money(annual[savCol]), total) || !same(money(annual[pctCol]), (total / annualBase) * 100, 0.051)) wrong.push('Annual ' + annual[savCol] + ' ' + annual[pctCol] + ' owner ' + total + ' ' + ((total / annualBase) * 100).toFixed(2) + '%');
  check(wrong.length === 0, label + ': the 12 month rows and "Annual' + yearWord + '" are the owner values of one year (' + (annual && annual[savCol]) + ', ' + (annual && annual[pctCol]) + ')' + (wrong.length ? ' WRONG ' + wrong.slice(0, 3).join(' | ') : ''));
}
const isShown = (P, sel) => P.evaluate((s) => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0; }, sel);
const optionsOf = (P, sel) => P.evaluate((s) => { const e = document.querySelector(s); return e ? [...e.options].map((o) => o.value).join() + ' > ' + e.value : 'no list'; }, sel);

async function openVerify(P) {
  await P.evaluate((id) => openDetail(id), A); await sleep(400);
  await P.click('#pdTabBar button[data-tab="energygfx"]'); await sleep(2500);
  await P.evaluate((id) => { if (document.getElementById('egfx-perfverify-body-' + id).style.display !== 'block') egfxTogglePerfVerify(id); }, A); await sleep(800);
}
async function openProjectPanel(P) {
  await P.evaluate(() => sv('utility', document.querySelector(`.s-item[onclick*="'utility'"]`)));
  await P.evaluate((id) => udSelectProj(id), A); await sleep(300);
  await P.evaluate(() => { if (_udProjPanel !== 'perf') toggleUDProjPanel('perf'); }); await sleep(900);
}
async function openBuildingPane(P, bldgId, panel) {
  await P.evaluate((id) => { projUDSelPanel[id] = null; openDetail(id); }, A); await sleep(400);
  await P.click('#pdTabBar button[data-tab="utility"]'); await sleep(300);
  await P.click('[onclick*="projUDSelectBldg"][onclick*="' + (bldgId || B1) + '"]'); await sleep(300);
  await P.click('button[onclick="toggleProjUDPanel(\'' + A + '\',\'' + (panel || 'perf') + '\')"]'); await sleep(600);
}
// The "Annual Baseline" card and the 12 baseline cells of a building panel (res = the id of its results box).
const paneBaseline = (P, res, rowName) => P.evaluate(([id, name]) => {
  const box = document.getElementById(id); if (!box) return null;
  const head = [...box.querySelectorAll('div')].find((x) => /^Annual Baseline/.test(x.textContent.trim()) && x.children.length <= 1);
  const tr = [...box.querySelectorAll('tr')].find((r) => r.cells[0] && r.cells[0].textContent.trim() === name);
  return { card: head && head.nextElementSibling.textContent.trim(), row: tr ? [...tr.cells].slice(1, 13).map((x) => x.textContent.trim()) : [], text: box.innerText };
}, [res, rowName]);
const paneRow = (P, name) => P.evaluate((n) => { const tr = [...document.querySelectorAll('#bp-results tr')].find((r) => r.cells[0] && r.cells[0].textContent.trim() === n); return tr ? [...tr.cells].map((x) => x.textContent.trim()) : null; }, name);
const paneCard = (P) => P.evaluate(() => { const d = [...document.querySelectorAll('#bp-results div')].find((x) => /^Current Savings/.test(x.textContent.trim()) && x.children.length === 1); return d ? { title: d.firstChild.textContent.trim(), value: d.nextElementSibling.textContent.trim(), sub: d.nextElementSibling.nextElementSibling.textContent.trim() } : null; });

async function run(srv) {
  const S = await lib.openApp('savyear', REPO, srv.base);
  const P = S.page;
  try {
    const backup = seed.buildBackup();
    await setDay(P, '2026-11-20');
    await S.restore(backup); await S.reload(); await enter(S);
    const helper = await P.evaluate(() => {
      const yms = ['2026-11', '2026-01', '2027-01', '2026-02'];
      const f = (list, want) => { const r = monthsOfOneYear(list, want); return r.years.join('/') + ' ' + r.year + ' ' + r.yms.join(); };
      return [f(yms), f(yms, '2026'), f(yms, 2026), f(yms, '2028'), f([], 2027)];
    });
    check(JSON.stringify(helper) === JSON.stringify(['2027/2026 2027 2027-01', '2027/2026 2026 2026-01,2026-02,2026-11', '2027/2026 2026 2026-01,2026-02,2026-11', '2027/2026 2027 2027-01', ' 2027 ']), 'monthsOfOneYear: the wanted year, else the newest; months sorted; an empty list keeps the wanted year (' + helper.join(' | ') + ')');
    const one = await P.evaluate(ownerValues, A);
    // a presented quarter with its own figure: the first quarter of the year, $100 above the calculated value
    const q1 = await P.evaluate((a) => { const o = {}; getUDBldgs(a.p).forEach((b) => { const s = getBuildingSavingsByYM(b, a.p); o[b.id] = { dollars: Math.round((['01', '02', '03'].reduce((t, m) => t + (s[a.y + '-' + m] || 0), 0) + 100) * 100) / 100 }; }); return o; }, { p: A, y: one.years[0] });
    backup.en_presented_savings = [{ projectId: String(A), periodStart: one.years[0] + '-01', periodEnd: one.years[0] + '-03', presentedAt: one.years[0] + '-04-20T10:00:00.000Z', documentName: 'Synth Q1.pdf', totalDollars: Object.values(q1).reduce((t, x) => t + x.dollars, 0), buildings: q1 }];
    await S.restore(backup); await S.reload(); await enter(S);

    console.log('ONE YEAR WITH SAVINGS');
    const own1 = await P.evaluate(ownerValues, A);
    const y1 = own1.years[0];
    check(own1.years.length === 1 && own1.yms.length >= 9, 'the seed has one year with savings on November 20 (' + own1.yms.join() + ')');
    await openVerify(P);
    check((await optionsOf(P, '#pv-year-' + A)) === 'no list', 'Performance Verification: no year list with one year');
    checkMonthTable('Verification, project', await tableIn(P, '#egfx-perfverify-content-' + A, 'Project Performance Total'), 2, 3, own1.year[y1].months.project, own1.year[y1].total.project, own1.base.project, '');
    checkMonthTable('Verification, building 1', await tableIn(P, '#pv-bldg-body-' + A + '-' + B1, 'Building Performance'), 3, 4, own1.year[y1].months[B1], own1.year[y1].total[B1], own1.base[B1], '');
    await openProjectPanel(P);
    check(!(await isShown(P, '#pp-year-sel')), 'project Performance: no year list with one year');
    checkMonthTable('project Performance', await tableIn(P, '#udProjPanelContent'), 1, 2, own1.year[y1].months.project, own1.year[y1].total.project, own1.base.project, '');
    await openBuildingPane(P);
    check(!(await isShown(P, '#bp-year')), 'building Performance: no year list with one year');
    const card1 = await paneCard(P);
    check(card1 && card1.title === 'Current Savings' && same(money(card1.value), own1.year[y1].total[B1]), 'building Performance: Current Savings ' + (card1 && card1.value) + ' = the owner with the presented quarter');
    await P.selectOption('#bp-years', '2'); await sleep(300);
    const card1b = await paneCard(P);
    check(card1b && card1b.value === card1.value, 'building Performance in the project tab: a change of a setting keeps the presented quarter (' + (card1b && card1b.value) + ')');

    console.log('ONE BASELINE');
    for (const [panel, res, rowName] of [['perf', 'bp-results', 'Baseline Utility Spend $'], ['savproj', 'bsp-results', 'Total Baseline Utility Spend $']]) {
      let sum = 0;
      for (const id of [B1, B2]) {
        await openBuildingPane(P, id, panel);
        const own = own1.base[id], got = await paneBaseline(P, res, rowName);
        sum += got ? money(got.card) : 0;
        check(got && same(money(got.card), own.reduce((t, v) => t + v, 0)) && got.row.length === 12 && got.row.every((v, mo) => same(money(v) || 0, own[mo])), 'building panel ' + panel + ' of ' + id + ': the baseline of the year and of each month is the one owner aggBaseMoMapForBldgs (' + (got && got.card) + ')');
      }
      check(same(sum, own1.base.project.reduce((t, v) => t + v, 0), 0.011), 'panel ' + panel + ': the buildings add up to the baseline of the project (' + sum.toFixed(2) + ')');
    }
    await P.evaluate((a) => getUDBldg(a.p, a.b).meters.forEach((m) => setBaselineExcluded(a.p, m.id, true)), { p: A, b: B2 });
    for (const [panel, res] of [['perf', 'bp-results'], ['savproj', 'bsp-results']]) {
      await openBuildingPane(P, B2, panel);
      const got = await paneBaseline(P, res, '');
      check(got && same(money(got.card), 0) && /No meter of this building is in the savings baseline/.test(got.text) && !/you need to/.test(got.text), 'panel ' + panel + ': a building with no meter in the savings baseline says so');
    }
    await P.evaluate((a) => getUDBldg(a.p, a.b).meters.forEach((m) => setBaselineExcluded(a.p, m.id, false)), { p: A, b: B2 });

    console.log('TWO YEARS WITH SAVINGS');
    const y2 = String(+y1 + 1);
    await setDay(P, y2 + '-02-03');
    await S.reload(); await enter(S);
    const own2 = await P.evaluate(ownerValues, A);
    check(own2.years.join() === y2 + ',' + y1 && own2.yms.includes(y1 + '-01') && own2.yms.includes(y2 + '-01'), 'on February 3 both years have savings in January (' + own2.years.join() + ', ' + own2.yms.length + ' months)');
    const projName = await P.evaluate((id) => projects.find((p) => p.id === id).name, A);
    await openVerify(P);
    check((await optionsOf(P, '#pv-year-' + A)) === y2 + ',' + y1 + ' > ' + y2, 'Performance Verification: the year list opens on ' + y2);
    await P.evaluate((a) => _pvToggleBldg(a.p, a.b), { p: A, b: B1 });
    const chevron = () => P.evaluate((a) => document.getElementById('pv-bldg-body-' + a.p + '-' + a.b).style.display + ' ' + document.getElementById('pv-bldg-chev-' + a.p + '-' + a.b).textContent, { p: A, b: B1 });
    check((await chevron()) === 'block ▼', 'Performance Verification: an open building has the arrow down (' + (await chevron()) + ')');
    for (const year of [y2, y1]) {
      if (year === y1) { await P.selectOption('#pv-year-' + A, y1); await sleep(500); }
      const T = await tableIn(P, '#egfx-perfverify-content-' + A, 'Project Performance Total');
      check(T && T.title.endsWith(' ' + projName + ' — Project Performance Total ' + year), 'Verification: the title names the year (' + (T && T.title) + ')');
      checkMonthTable('Verification, project ' + year, T, 2, 3, own2.year[year].months.project, own2.year[year].total.project, own2.base.project, ' ' + year);
      checkMonthTable('Verification, building 1 ' + year, await tableIn(P, '#pv-bldg-body-' + A + '-' + B1, 'Building Performance'), 3, 4, own2.year[year].months[B1], own2.year[year].total[B1], own2.base[B1], ' ' + year);
    }
    check((await chevron()) === 'block ▼', 'Performance Verification: the open building stays open after a change of the year');

    await openProjectPanel(P);
    check((await isShown(P, '#pp-year-sel')) && (await optionsOf(P, '#pp-year-sel')) === y2 + ',' + y1 + ' > ' + y2, 'project Performance: the year list opens on ' + y2);
    const quarters = await optionsOf(P, '#pp-qtr-sel');
    for (const year of [y2, y1]) {
      if (year === y1) { await P.selectOption('#pp-year-sel', y1); await sleep(700); }
      checkMonthTable('project Performance ' + year, await tableIn(P, '#udProjPanelContent'), 1, 2, own2.year[year].months.project, own2.year[year].total.project, own2.base.project, ' ' + year);
      const bars = await P.evaluate(() => Chart.getChart(document.getElementById('projPerfChart')).data.datasets[1].data.reduce((t, v) => t + (v || 0), 0));
      check(same(bars, Object.values(own2.year[year].months.project).reduce((t, v) => t + v, 0), 0.01), 'project Performance: the chart has the bars of ' + year + ' (sum ' + bars.toFixed(2) + ')');
      check((await optionsOf(P, '#pp-qtr-sel')) === quarters, 'project Performance: the quarter list keeps every year (' + quarters + ')');
    }

    await openBuildingPane(P);
    check((await isShown(P, '#bp-year')) && (await optionsOf(P, '#bp-year')) === y2 + ',' + y1 + ' > ' + y2, 'building Performance: the year list opens on ' + y2);
    const baseB1 = own2.base[B1].reduce((s, v) => s + v, 0);
    const writes0 = await S.takeWrites();
    for (const year of [y2, y1]) {
      if (year === y1) { await P.selectOption('#bp-year', y1); await sleep(300); }
      const r = await paneRow(P, 'Actual Utility Savings $'); const o = own2.year[year];
      const wrong = r ? MONTHS.filter((mn, mo) => !same(money(r[mo + 1]), o.months[B1][mo] == null ? null : o.months[B1][mo])) : ['no row'];
      check(r && !wrong.length && same(money(r[13]), o.total[B1]), 'building Performance ' + year + ': 12 months and Total ' + (r && r[13]) + ' are the owner values' + (wrong.length ? ' WRONG ' + wrong.join() : ''));
      const card = await paneCard(P);
      check(card && card.title === 'Current Savings ' + year && same(money(card.value), o.total[B1]) && card.sub.startsWith(((o.total[B1] / baseB1) * 100).toFixed(1) + '%'), 'building Performance ' + year + ': the card names the year (' + (card && card.title + ' ' + card.value + ' ' + card.sub) + ')');
    }
    const writes = await S.takeWrites();
    check(writes.data.length === 0, 'the year list writes nothing (' + writes0.data.length + ' before, ' + writes.data.length + ' after)');
    await P.click('#bp-v-quarterly'); await sleep(300);
    check(!(await isShown(P, '#bp-year')), 'building Performance, quarterly view: no year list, the columns name the years');
    const cardQ = await paneCard(P);
    check(cardQ && cardQ.title === 'Current Savings' && same(money(cardQ.value), own2.all[B1]) && cardQ.sub.startsWith(((own2.all[B1] / (baseB1 * 2)) * 100).toFixed(1) + '%'), 'building Performance, quarterly view: savings of two years beside the baseline of two years (' + (cardQ && cardQ.value + ' ' + cardQ.sub) + ')');

    console.log('SAVINGS THAT START IN APRIL');
    await P.evaluate((from) => { const owner = getMeterSavings; window.getMeterSavings = (...a) => { const r = owner(...a); return Object.assign({}, r, { byYM: Object.fromEntries(Object.entries(r.byYM).filter(([ym]) => ym >= from)) }); }; }, y1 + '-04');
    await openBuildingPane(P); // drawn again from the changed savings
    const heads = await P.evaluate(() => { const r = [...document.querySelectorAll('#bp-results tr')].find((x) => [...x.cells].some((y) => y.textContent.trim() === 'Y1 Q1')); return r ? [...r.cells].map((x) => x.textContent.trim()) : []; });
    const q2 = heads.indexOf('Y1 Q2'), savings = await paneRow(P, 'Actual Utility Savings $'), baseline = await paneRow(P, 'Baseline Utility Spend $');
    const q2Own = await P.evaluate((a) => billableSavingsWithPresented(a.p, [a.y + '-04', a.y + '-05', a.y + '-06'], { [a.b]: getBuildingSavingsByYM(getUDBldg(a.p, a.b), a.p) }).byBldg[a.b], { p: A, b: B1, y: y1 });
    const q2Base = own2.base[B1].slice(3, 6).reduce((s, v) => s + v, 0);
    check(q2 > 0 && savings && money(savings[q2 - 1]) === null && same(money(savings[q2]), q2Own) && same(money(baseline[q2]), q2Base, 0.02), 'savings of April to June stand in Year 1 Q2, beside the baseline of April to June (Q1 ' + (savings && savings[q2 - 1]) + ', Q2 ' + (savings && savings[q2]) + ' owner ' + q2Own + ', baseline ' + (baseline && baseline[q2]) + ' owner ' + q2Base.toFixed(2) + ')');
    const errs = S.loadErrors.concat(S.errors, S.pageErrors).filter((e) => !/Content Security Policy|Fetch API cannot load/.test(e));
    check(errs.length === 0, 'no console or page error in the run (' + errs.slice(0, 2).join(' | ') + ')');
  } finally { await S.close(); }
}
(async () => {
  const srv = await lib.startServer(REPO);
  try { await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {}); await run(srv); }
  catch (e) { st.failed++; console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e)); }
  finally { srv.close(); }
  console.log('[savings year tables] ' + st.passed + ' passed, ' + st.failed + ' failed');
  process.exit(st.failed ? 1 : 0);
})();
