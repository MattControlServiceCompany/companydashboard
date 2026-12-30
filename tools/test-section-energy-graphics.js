// tools/test-section-energy-graphics.js: SECTION TEST S18 (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md row S18).
// Real UI actions in headless Chromium on synthetic data (tools/section-seed.js). Mostly read-only.
//   Energy Graphics tab of project A (app/graphics-setpoints.js egfxRefresh): EUI, ENERGY STAR, Projected and Current Savings cards, commodity cards,
//   Performance Verification (Meter Performance tables of lib/perf-table.js), trend chart (egfxRedrawTrendChart), Export (egfxExport),
//   building scorecard (app/scorecard.js, scorecardDownload: Download Word and Download PDF).
// Checks: LOAD (open writes nothing), NUMBERS (every shown number equals its owner called in the page: S1 getMeterSavings, S2 getBuildingSavingsByYM / billableSavingsWithPresented,
//   E2 computeBaselineEUI / computeRolling12EUI / computeKBtu, getProjectBaselineTotals, getBldgMeasureSavingsByMo; the Meter Performance table equals S1 per month),
//   OUTPUTS (CSV and Word and PDF files equal the screen). The test never computes a savings term, a rate or a baseline itself.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-energy-graphics.js
'use strict';
const path = require('path');
const fs = require('fs');
const { execFileSync, spawnSync } = require('child_process');
const HAS_PDFTOTEXT = !spawnSync('pdftotext', ['-v']).error; // the same skip rule as tools/test-report-pdf-text-digits.js
const c = require('./section-s10-common.js');
const { lib, seed, sleep, clone, bare, makeChecker, enter, actDump, short, parseCsv } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = makeChecker();
const A = seed.IDS.A, B1 = seed.BLDG.A1, B2 = seed.BLDG.A2;
const YEARS = { [B1]: [[2022, 900000, 40000, 70000, 5000, 95], [2023, 880000, 38000, 69000, 4900, 92], [2024, 860000, 36500, 68000, 4800, 90]], [B2]: [[2023, 300000, 9000, 24000, 1500, 70], [2024, 290000, 8500, 23000, 1450, 68]] };
const bench = (id, sq) => YEARS[id].map(([year, elecKwh, gasCcf, elecCost, gasCost, euiSite]) => ({ year, elecKwh, gasCcf, elecCost, gasCost, euiSite, sqft: sq }));
const near = (a, b, d) => Math.abs(a - b) <= (d == null ? 0.0051 : d);
const isAnnual = (row) => /^Annual( \d{4})?$/.test(row[0]); // the year is named from the second year with savings on
const money = (t) => Number(String(t).replace(/\u2212/g, '-').replace(/[$,%\s+]/g, '')); // the table prints a true minus sign (U+2212)

// backup: plain seed (no measures) or seed + measures on project A building 1 + a yearly trend on both buildings
function backup(extra) {
  const b = seed.buildBackup();
  if (extra) {
    b.en_projects[0].savingsData.measures = clone(b.en_projects[1].savingsData.measures).map((m) => Object.assign(m, { bldgId: B1 }));
    const util = b['en_utility_' + seed.CUST.A];
    util.buildings[0].annualBenchmarks = bench(B1, 60000);
    util.buildings[1].annualBenchmarks = bench(B2, 20000);
  }
  return b;
}
// runs in the page: what the tab shows, next to the owner values
function factsInPage(pid) {
  // The year of the savings cards: this year, or the newest year with savings when this year has none yet (January).
  const savYears = [...new Set(Object.keys(getProjectSavingsByYM(pid)).map((ym) => ym.slice(0, 4)))].sort();
  const thisYear = String(new Date().getFullYear());
  const yr = !savYears.length || savYears.includes(thisYear) ? thisYear : savYears[savYears.length - 1];
  const T = (id) => { const e = document.getElementById('egfx-' + id + '-' + pid); return e ? e.textContent.trim().replace(/\s+/g, ' ') : null; };
  const bl = getUDBldgs(pid);
  const sqft = bl.reduce((s, b) => s + parseInt(b.sqft || 0), 0);
  const per = {}; const byBldgYm = {}; const unitsYr = { kwh: 0, kw: 0, therms: 0, gallons: 0 }; const dolYr = { Electric: 0, Gas: 0, Propane: 0 };
  const eligible = [];
  bl.forEach((b) => (b.meters || []).forEach((m) => {
    if (isBaselineExcluded(pid, m.id) || !isCalcCommodity(pid, m.commodity) || !m.baseline || !m.baseline.months || m.baseline.months.length < 3) return;
    const bills = (m.bills || []).slice().sort((a, x) => (a.start || '').localeCompare(x.start || ''));
    const r = getMeterSavings(m, bills, m.inclusive !== false, pid, b.id);
    eligible.push({ m, b });
    per[m.id] = r.rows.map((x) => ({ ym: x.ym, sav: x.savings }));
    Object.entries(r.byYM).forEach(([ym, v]) => { (byBldgYm[b.id] = byBldgYm[b.id] || {})[ym] = (byBldgYm[b.id][ym] || 0) + v; if (ym.startsWith(yr) && dolYr[m.commodity] !== undefined) dolYr[m.commodity] += v; });
    Object.entries(r.unitsByYM).forEach(([ym, u]) => { if (!ym.startsWith(yr)) return; ['kwh', 'kw', 'therms', 'gallons'].forEach((k) => (unitsYr[k] += u[k] || 0)); });
  }));
  const yms = Object.keys(byBldgYm).flatMap((k) => Object.keys(byBldgYm[k])).filter((y) => y.startsWith(yr)).filter((y, i, a) => a.indexOf(y) === i).sort();
  const bill = billableSavingsWithPresented(pid, yms, byBldgYm);
  const s2 = getProjectSavingsByYM(pid); // S2 roll-up of the same rows
  const s2All = Object.values(s2).reduce((s, v) => s + v, 0);
  const s2Year = Object.entries(s2).reduce((s, [ym, v]) => s + (ym.startsWith(yr) ? v : 0), 0); // the months of the savings cards
  // rolling 12: the newest 12 complete bill months of each building, a multi-month bill split by days (buildingAnnualUse via bldgsAnnualUse, the one reader the card, the scorecard and the table share), kBtu by computeKBtu, EUI by computeRolling12EUI
  const l12 = bldgsAnnualUse(pid, bl.filter((b) => parseInt(b.sqft || 0) > 0)); const s = l12 ? { kwh: l12.kwh, th: l12.therms, gal: l12.gal } : { kwh: 0, th: 0, gal: 0 };
  const cur12 = l12 ? computeRolling12EUI(computeKBtu(s.kwh, s.th, s.gal), 12, l12.sqft) : 0;
  const ann = l12 ? 1 : 0;
  // ENERGY STAR estimate: energyStarEstimate (computations/eui.js, the one owner), ranked against the type of each building (its own type, else the project type)
  const projType = ((sget('en_projects', []) || []).find((x) => String(x.id) === String(pid)) || {}).type || '';
  const score = energyStarEstimate({ kwh: s.kwh * ann, therms: s.th * ann, propaneGal: s.gal * ann, sqft: l12 ? l12.sqft : 0 }, l12 ? l12.perBuilding.map((pb) => pb.b.type || projType || '') : []).headline; // energy and area of the same buildings (those with a 12-month window)
  let proj = 0, projHas = false;
  bl.forEach((b) => { const ms = getBldgMeasureSavingsByMo(pid, b.id); if (ms) { projHas = true; proj += ms.reduce((a, v) => a + v, 0); } });
  const order = []; const CO = ['Electric', 'Gas', 'Propane', 'Water', 'Sewer', 'Stormwater']; // table order of egfxRenderPerfVerify
  bl.forEach((b) => (b.meters || []).slice().sort((a, x) => CO.indexOf(a.commodity) - CO.indexOf(x.commodity)).forEach((m) => { if (eligible.some((e) => e.m === m) && per[m.id].length) order.push(m.id); })); // a meter with no row has no table
  const base = getProjectBaselineTotals(pid);
  let blNoWater = 0; // baseline cost of the Electric, Gas and Propane meters: getMeterBaselineTotals (the owner behind getProjectBaselineTotals)
  eligible.forEach(({ m, b }) => { if (m.commodity === 'Water') return; blNoWater += getMeterBaselineTotals(m, (m.bills || []).slice().sort((a, x) => (a.start || '').localeCompare(x.start || '')), m.inclusive !== false, getProjectCostBasis(pid), getWeatherForBuilding(pid, b.id).byYm).cost; });
  const cards = {}; [...document.querySelectorAll('#egfx-commodity-savings-' + pid + ' .card')].forEach((e) => (cards[e.children[0].textContent.trim()] = [e.children[1].textContent.trim(), e.children[2].textContent.trim()]));
  return { shown: { blEui: T('blEui'), curEui: T('curEui'), curEuiSub: T('curEuiSub'), estar: T('estarScore'), estarSub: T('estarScoreSub'), projSav: T('projSav'), projSub: T('projSavSub'), curSav: T('curSav'), curSub: T('curSavSub'), detail: T('eui-detail'), cards },
    own: { bldg: bl.map((b) => ({ id: b.id, name: b.name, base: getProjectBaselineTotals(pid, b.id).cost, sav: Object.entries(getBuildingSavingsByYM(b, pid)).reduce((a, [ym, v]) => a + (ym.startsWith(yr) ? v : 0), 0) })), order, blEui: base.eui, blCost: base.cost, blNoWater, cur12, l12: l12.length, score, billTotal: bill.total, billMeasured: bill.measured, s2All, s2Year, unitsYr, dolYr, proj, projHas, byBldgYm, perMeter: per, yms } };
}
const fmtN = (v) => (Math.round(v) < 0 ? '−' : '') + Math.round(Math.abs(v)).toLocaleString('en-US'); // a loss has its minus sign
const fmtD = (v) => '$' + Math.round(Math.abs(v)).toLocaleString('en-US');

async function openTab(S, pid) {
  await S.page.evaluate((id) => { openDetail(id); document.querySelector('.pdt[data-tab="energygfx"]').click(); }, pid);
  await sleep(2500);
}
async function main(base) {
  const S = await lib.openApp('s18', REPO, base);
  const P = S.page;
  const tmp = require('./tmp-root.js').mkTmpDir('s18-dl-');
  try {
    P.setDefaultTimeout(15000);
    // ---------- run 1: no measures ----------
    await S.restore(backup(false)); await enter(S);
    console.log('LOAD');
    await S.takeWrites();
    const rec = await S.open('open Energy Graphics tab', (id) => { openDetail(id); document.querySelector('.pdt[data-tab="energygfx"]').click(); }, A, { waitMs: 2500 });
    check(rec.ok, 'opening the Energy Graphics tab: no error, no data write, no error text (' + (rec.ok ? 'ok' : JSON.stringify(rec).slice(0, 200)) + ')');
    const f0 = await P.evaluate(factsInPage, A);
    check(f0.shown.projSav === '—' && /measures/i.test(f0.shown.projSub) && !/set savings %/i.test(f0.shown.projSub) && f0.own.projHas === false, 'LABEL: with no measure the Projected Savings card is a dash and says what is missing (measures), not "set savings %" (' + f0.shown.projSub + ')');
    // ---------- run 2: measures + trend data ----------
    await S.restore(backup(true)); await enter(S);
    await openTab(S, A);
    let f = await P.evaluate(factsInPage, A);
    const { shown: sh, own } = f;
    console.log('NUMBERS');
    check(sh.blEui === own.blEui.toFixed(1), 'Baseline EUI card ' + sh.blEui + ' = getProjectBaselineTotals().eui ' + own.blEui.toFixed(1) + ' (the project header owner)');
    check(sh.curEui === own.cur12.toFixed(1) && /12 months/.test(sh.curEuiSub), 'Rolling 12-month EUI card ' + sh.curEui + ' = computeRolling12EUI of the latest 12 bill months ' + own.cur12.toFixed(1) + ' (' + sh.curEuiSub + ')');
    check(sh.estar === own.score, 'ENERGY STAR card ' + sh.estar + ' = energyStarEstimate(source Energy Use Intensity of the rolling 12 months, type of the buildings).headline ' + own.score);
    check(/\d+ of \d+ buildings with 12 months of bills/.test(sh.estarSub || '') && /estimate/.test(sh.estarSub || ''), 'ENERGY STAR card sub line names the estimate and the buildings counted: ' + sh.estarSub);
    check(new RegExp('12-Month: ' + own.cur12.toFixed(1) + ' kBtu/ft²').test(sh.detail) && new RegExp('vs baseline ' + own.blEui.toFixed(1)).test(sh.detail), 'EUI detail row: 12-Month value and its baseline equal the two cards (' + sh.detail.slice(0, 160) + ')');
    check(own.projHas && sh.projSav === fmtD(own.proj) && sh.projSub === (own.proj / own.blNoWater * 100).toFixed(1) + '% projected', 'Projected Savings card ' + sh.projSav + ' = sum of getBldgMeasureSavingsByMo ' + fmtD(own.proj) + '; label ' + sh.projSub + ' = measures / baseline cost of the Electric, Gas, Propane meters ' + own.blNoWater.toFixed(2));
    check(sh.curSav === (own.billTotal < 0 ? '-' : '') + fmtD(own.billTotal) && near(own.billTotal, own.s2Year, 0.01), 'Current Savings card ' + sh.curSav + ' = billableSavingsWithPresented ' + own.billTotal.toFixed(2) + ' = getProjectSavingsByYM of ' + own.yms.length + ' months ' + own.s2Year.toFixed(2));
    const pct = (own.billTotal / own.blNoWater * 100).toFixed(1);
    check(sh.curSub.replace(/^\d{4} \(\d{4} has no month with savings yet\): /, '').startsWith(pct + '% actual savings'), 'Current Savings percent ' + sh.curSub.slice(0, 30) + ' = savings / baseline cost of the Electric, Gas, Propane meters (getMeterBaselineTotals) = ' + pct + '%');
    const ce = sh.cards;
    check(ce['kWh Saved'] && ce['kWh Saved'][0] === fmtN(own.unitsYr.kwh) && ce['kWh Saved'][1] === fmtD(own.dolYr.Electric) && ce['Therms Saved'][0] === fmtN(own.unitsYr.therms) && ce['Therms Saved'][1] === fmtD(own.dolYr.Gas)
      && ce['Gallons Saved'][0] === fmtN(own.unitsYr.gallons) && ce['Gallons Saved'][1] === fmtD(own.dolYr.Propane) && ce['Peak kW Reduced'][0] === fmtN(own.unitsYr.kw),
      'commodity cards equal the S1 sums of getMeterSavings (kWh ' + (ce['kWh Saved'] || []).join(' ') + ', therms ' + (ce['Therms Saved'] || []).join(' ') + ', gal ' + (ce['Gallons Saved'] || []).join(' ') + ', kW ' + (ce['Peak kW Reduced'] || [])[0] + ')');
    check(near(own.dolYr.Electric + own.dolYr.Gas + own.dolYr.Propane, own.billTotal, 0.01), 'the three commodity dollars add up to Current Savings (no quarter is floored in this data)');
    // ---------- Performance Verification = Meter Performance table ----------
    await P.evaluate((id) => egfxTogglePerfVerify(id), A); await sleep(1200);
    await P.evaluate(() => document.querySelectorAll('[id^="pv-bldg-body-"]').forEach((e) => (e.style.display = 'block')));
    const pv = await P.evaluate((pid) => {
      const out = [];
      document.querySelectorAll('#egfx-perfverify-content-' + pid + ' table').forEach((t) => {
        let e = t; while (e && !/Meter Performance$/.test((e.children[0] || {}).textContent || '')) e = e.parentElement; const lab = e ? e.children[0].textContent : t.parentElement.children[0].textContent;
        const rows = [...t.querySelectorAll('tr')].map((tr) => [...tr.children].map((x) => x.textContent.trim()));
        out.push({ lab, rows });
      });
      return out;
    }, A);
    const meterTabs = pv.filter((t) => /Meter Performance$/.test(t.lab));
    const projTab = pv.find((t) => t.rows[0] && t.rows[0].some((x) => /^total savings/i.test(x)) && t.rows.some(isAnnual));
    const bldTabs = pv.filter((t) => t.rows[0] && t.rows[0].some((x) => /^actual savings/i.test(x)) && t.rows.some(isAnnual));
    const meters = await P.evaluate((pid) => { const o = []; getUDBldgs(pid).forEach((b) => b.meters.forEach((m) => o.push({ id: m.id, name: m.name || 'Meter', comm: m.commodity }))); return o; }, A);
    let mism = [], tables = 0;
    meterTabs.forEach((t, ti) => {
      const mt = { id: own.order[ti] }; if (!mt.id) return;
      tables++;
      const rows = own.perMeter[mt.id] || [];
      let tot = 0, n = 0;
      t.rows.forEach((r) => {
        const last = money(r[r.length - 1]) || 0; // a dash is 0 (water has no savings)
        const ow = rows.find((o) => /^[A-Z][a-z]{2} \d{4}$/.test(r[0]) && r[0] === ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+o.ym.slice(5) - 1] + ' ' + o.ym.slice(0, 4));
        if (ow) { n++; tot += ow.sav; if (!near(last, ow.sav)) mism.push(mt.id + ' ' + r[0] + ' shown ' + r[r.length - 1] + ' owner ' + ow.sav.toFixed(2)); }
      });
      const tr = t.rows.find((r) => r[0] === 'Total');
      if (tr && !near(money(tr[tr.length - 1]) || 0, tot)) mism.push(mt.id + ' Total shown ' + tr[tr.length - 1] + ' owner ' + tot.toFixed(2));
    });
    check(tables >= 5 && mism.length === 0, 'Meter Performance tables (' + tables + ' meters): each month and each Total equals the S1 row savings of getMeterSavings' + (mism.length ? ' MISMATCH ' + mism.slice(0, 3).join(' | ') : ''));
    const ph = projTab ? projTab.rows[0].map((x) => x.toUpperCase()) : [], ci = (n) => ph.findIndex((x) => x.startsWith(n));
    const aRow = projTab && projTab.rows.find(isAnnual); 
    const annual = aRow ? [aRow[0], aRow[ci('BASELINE')], aRow[ci('TOTAL SAVINGS')], aRow[ci('%')]] : null;
    check(!!annual && near(money(annual[2]), own.s2Year) && sh.curSav === fmtD(money(annual[2])), 'Project Performance Total, Annual savings ' + (annual && annual[2]) + ' = getProjectSavingsByYM of the year of the cards ' + own.s2Year.toFixed(2) + ' = Current Savings card');
    const bcol = (t, n) => t.rows[0].findIndex((x) => x.toUpperCase().startsWith(n));
    const bm = bldTabs.map((t, i) => { const a = t.rows.find(isAnnual); return { sav: money(a[bcol(t, 'ACTUAL')]), base: money(a[bcol(t, 'BASELINE')]), o: own.bldg[i] }; });
    check(bm.length === 2 && bm.every((x) => near(x.sav || 0, x.o.sav)), 'Building Performance tables: Annual actual savings equal getBuildingSavingsByYM per building (' + bm.map((x) => x.sav + ' / ' + x.o.sav.toFixed(2)).join(', ') + ')');
    check(bm.length === 2 && bm.every((x) => near(x.base, x.o.base)) && !!annual && near(bm.reduce((q, x) => q + x.base, 0), money(annual[1])), 'Building Performance tables: Annual baseline cost equals getProjectBaselineTotals(pid, bldg).cost per building (' + bm.map((x) => x.base + ' / ' + x.o.base.toFixed(2)).join(', ') + ') and the building tables add up to the Project Performance Total baseline cost ' + (annual && annual[1]));
    check(near(bm.reduce((q, x) => q + x.o.base, 0), own.blCost) && !!annual && near(money(annual[1]), own.blCost), 'Project Performance Total baseline cost ' + (annual && annual[1]) + ' = getProjectBaselineTotals().cost ' + own.blCost.toFixed(2) + ' = sum of the owner values of the buildings')
    if (annual) console.log('  INFO: percent on two screens. Current Savings card ' + sh.curSub.split(' ')[0] + ' uses baseline cost ' + own.blNoWater.toFixed(2) + ' (Electric, Gas, Propane); Performance Total table ' + annual[3] + ' uses baseline cost ' + annual[1] + ' (all meters with a baseline, water too). Reported, not changed (S14 denominators, registry C12).');
    // NO-EDIT (check 3): Refresh and the tab round trip store nothing
    const rf = await actDump(S, async () => { await P.locator('button[onclick^="egfxRefresh"]').click(); await sleep(2000); }, 600);
    check(rf.changed.length === 0 && rf.writes.length === 0, 'Refresh writes nothing (' + short(rf) + ')');
    // ---------- trend chart ----------
    console.log('TREND CHART');
    await P.evaluate(() => { window.__tr = []; const o = SharedCharts.renderAnnualTrendChart; SharedCharts.renderAnnualTrendChart = function (id, d, x) { window.__tr.push({ id, d: JSON.parse(JSON.stringify(d)) }); return o.apply(this, arguments); }; });
    const trend = async (metric, mode) => { await P.evaluate(() => (window.__tr = [])); await P.selectOption('#egfx-trend-metric-' + A, metric); await P.selectOption('#egfx-trend-mode-' + A, mode); await sleep(300); return P.evaluate(() => window.__tr[window.__tr.length - 1]); };
    const therm = (ccf) => P.evaluate((v) => convertUnit(v, 'CCF', 'Therms', 'Gas'), ccf); // owner of the unit table
    const expTotal = async (get) => { const ys = [2022, 2023, 2024]; const out = []; for (const y of ys) { let s = 0, any = false; for (const id of [B1, B2]) { const r = YEARS[id].find((q) => q[0] === y); if (r) { s += await get(r); any = true; } } out.push(any ? s : null); } return out; };
    let t = await trend('kwh', 'perBldg');
    check(t && t.d.years.join() === '2022,2023,2024' && t.d.series.length === 2 && t.d.series[0].data.join() === '900000,880000,860000' && t.d.series[1].data.join() === ',300000,290000' && t.d.unit === 'kWh', 'trend Electric (kWh), Per Building: years 2022-2024 and each building series equal the stored yearly values (' + JSON.stringify(t && t.d.series.map((s) => s.data)) + ')');
    t = await trend('therms', 'perBldg');
    const th0 = await therm(40000);
    check(t && near(t.d.series[0].data[0], th0, 1e-6) && t.d.unit === 'therms', 'trend Gas (Therms): 40,000 CCF = ' + th0 + ' therms through convertUnit (the unit owner)');
    t = await trend('kwh', 'total');
    check(t && t.d.series.length === 1 && t.d.series[0].data.join() === (await expTotal(async (r) => r[1])).join(), 'trend Portfolio Total (kWh): sum of both buildings per year (' + JSON.stringify(t && t.d.series[0].data) + ')');
    t = await trend('cost', 'total');
    check(t && t.d.series[0].data.join() === (await expTotal(async (r) => r[3] + r[4])).join(), 'trend Portfolio Total cost: electric + gas cost per year (' + JSON.stringify(t && t.d.series[0].data) + ')');
    t = await trend('eui', 'perBldg');
    check(t && t.d.series[0].data.join() === '95,92,90' && t.d.series[1].data.join() === ',70,68', 'trend Site EUI per building equals the stored euiSite');
    t = await trend('eui', 'total');
    check(t && near(t.d.series[0].data[1], (92 * 60000 + 70 * 20000) / 80000, 1e-9) && near(t.d.series[0].data[0], 95, 1e-9), 'trend Site EUI, Portfolio: floor-area weighted (2023: ' + (t && t.d.series[0].data[1]) + '), not a sum of two EUI values');
    // ---------- Export (egfxExport) ----------
    console.log('OUTPUTS');
    const shownNow = await P.evaluate((pid) => { const T = (id) => document.getElementById('egfx-' + id + '-' + pid).textContent.trim(); const tb = document.querySelector('#egfx-charts-' + pid + ' table[data-egfx-export="annual"]'); return { k: ['blEui', 'curEui', 'estarScore', 'projSav', 'curSav'].map(T), rows: [...tb.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('th,td')].map((x) => x.textContent.trim())), name: projects.find((x) => x.id === pid).name }; }, A);
    let r = await actDump(S, async () => {
      const [dl] = await Promise.all([P.waitForEvent('download', { timeout: 30000 }), P.locator('button[onclick^="egfxExport"]').click()]);
      S.csvName = dl.suggestedFilename(); await dl.saveAs(path.join(tmp, 'eg.csv'));
    }, 600);
    const csv = parseCsv(fs.readFileSync(path.join(tmp, 'eg.csv'), 'utf8').replace(/^﻿/, ''));
    const kp = csv.filter((x) => x.length === 2 && x[0] !== 'KPI').slice(0, 5).map((x) => x[1]);
    const at = csv.findIndex((x) => x[0] === 'Annual Summary by Year');
    const body = csv.slice(at + 1).filter((x) => x.length > 1);
    check(r.changed.length === 0 && r.writes.length === 0 && /^energy-graphics-SYNTH-Contracted-\d{4}-\d{2}-\d{2}\.csv$/.test(S.csvName), 'Export writes nothing and saves ' + S.csvName);
    check(kp.join('|') === shownNow.k.join('|'), 'Export CSV: the five KPI values equal the five cards (' + kp.join(' | ') + ')');
    check(at > 0 && body.length === shownNow.rows.length && body.every((x, i) => x.join('|') === shownNow.rows[i].join('|')), 'Export CSV: the Annual Summary by Year rows equal the table on screen (' + body.length + ' rows)');
    // ---------- scorecard ----------
    console.log('SCORECARD');
    await P.evaluate((a) => { const h = document.createElement('div'); h.id = 'scHost'; document.body.appendChild(h); renderBuildingScorecardPane(h, getUDBldgs(a.p).find((b) => b.id === a.b), a.p); }, { p: A, b: B1 });
    const sc = await P.evaluate((a) => {
      const root = document.querySelector('#scHost .sc-root'); const txt = root.innerText.replace(/\s+/g, ' ');
      const b = getUDBldgs(a.p).find((x) => x.id === a.b);
      const sav = getBuildingSavingsByYM(b, a.p); const yms = Object.keys(sav).sort();
      const tot = billableSavingsWithPresented(a.p, yms.slice(-12), { [b.id]: sav }).byBldg[b.id]; // S2 owner of the building total
      return { txt, tot, n: yms.length, name: b.name };
    }, { p: A, b: B1 });
    const m = new RegExp('Savings, ' + (sc.n >= 12 ? 'last 12 months' : 'months to date') + ' \\(this building\\): (\\$[\\d,]+)').exec(sc.txt);
    check(!!m && m[1] === fmtD(sc.tot) && /\$\d+k Savings/.test(sc.txt), 'scorecard savings ' + (m && m[1]) + ' = billableSavingsWithPresented over getBuildingSavingsByYM ' + fmtD(sc.tot) + ' (' + sc.n + ' months)');
    const dl = async (label, ext) => { const [d] = await Promise.all([P.waitForEvent('download', { timeout: 90000 }), P.locator('#scHost button', { hasText: label }).click()]); const f = path.join(tmp, 'sc.' + ext); await d.saveAs(f); await P.waitForFunction(() => !window._scorecardBusy && !window._rptPdfBusy); return { f, name: d.suggestedFilename() }; };
    const w = await dl('Download Word', 'docx');
    const docx = await P.evaluate(async (b64) => { const z = await JSZip.loadAsync(b64, { base64: true }); const x = await z.file('word/document.xml').async('string'); return x.replace(/<\/w:p>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' '); }, fs.readFileSync(w.f).toString('base64'));
    const pd = await dl('Download PDF', 'pdf');
    let pdfTxt = ''; try { pdfTxt = execFileSync('pdftotext', ['-layout', path.join(tmp, 'sc.pdf'), '-'], { encoding: 'utf8' }).replace(/\s+/g, ' '); } catch (e) { pdfTxt = ''; }
    const tok = { es: /(\d+) ESTIMATE/.exec(sc.txt), sav: /(\$\d+k) Savings/.exec(sc.txt), eui: /(\d+) Energy Use Intensity/.exec(sc.txt), lf: /(\d+%) Load Factor/.exec(sc.txt), cps: /(\$[\d.]+) Cost per Square Foot/.exec(sc.txt), cars: /(\d+) cars removed/.exec(sc.txt), trees: /(\d+) trees planted/.exec(sc.txt) };
    const gauges = await P.evaluate(async (b64) => { const z = await JSZip.loadAsync(b64, { base64: true }); return Object.keys(z.files).filter((n) => /^word\/media\/image1\d\d\.png$/.test(n)).length; }, fs.readFileSync(w.f).toString('base64'));
    check(/\.docx$/.test(w.name) && Object.values(tok).every(Boolean) && [m[1], sc.name, tok.cars[1] + 'cars removed', tok.trees[1] + 'trees planted'].every((k) => docx.includes(k)) && !docx.includes('Download Word') && gauges >= 4, 'scorecard Download Word (' + w.name + '): the building name, the savings ' + m[1] + ', cars ' + tok.cars[1] + ' and trees ' + tok.trees[1] + ' equal the screen; no button text; ' + gauges + ' gauge pictures (the KPI numbers are inside the pictures: not read)');
    if (!HAS_PDFTOTEXT) console.log('  SKIP scorecard PDF text check: pdftotext is not installed'); else check(/\.pdf$/.test(pd.name) && pdfTxt.length > 100 && [tok.es[1], tok.sav[1], tok.eui[1], tok.lf[1], tok.cps[1], m[1].slice(0, 0) || sc.name].every((k) => pdfTxt.includes(k)) && !pdfTxt.includes('Download Word'), 'scorecard Download PDF (' + pd.name + '): ES score ' + tok.es[1] + ', savings ' + tok.sav[1] + ', EUI ' + tok.eui[1] + ', load factor ' + tok.lf[1] + ', cost/sqft ' + tok.cps[1] + ' and the building name equal the screen (text layer ' + pdfTxt.length + ' chars)');
    // owner value of the scorecard EUI: buildingAnnualUse (the one reader of the newest 12 complete bill months), computeKBtu, computeRolling12EUI
    const ownEui = await P.evaluate((a) => {
      const b = getUDBldgs(a.p).find((x) => x.id === a.b); const u = buildingAnnualUse(a.p, b.id);
      const sav = Object.keys(getBuildingSavingsByYM(b, a.p)).length;
      return { eui: u ? computeRolling12EUI(computeKBtu(u.kwh, u.therms || 0, u.propaneGal), u.months, parseInt(b.sqft || 0)) : 0, months: u ? u.months : 0, savMonths: sav };
    }, { p: A, b: B1 });
    check(!!tok.eui && tok.eui[1] === String(Math.round(ownEui.eui)), 'scorecard EUI on screen ' + (tok.eui && tok.eui[1]) + ' = computeRolling12EUI of the newest ' + ownEui.months + ' complete bill months ' + ownEui.eui.toFixed(2) + ' (the savings months are ' + ownEui.savMonths + '; the Energy Graphics project card shows ' + sh.curEui + ')');
    if (HAS_PDFTOTEXT) check(pdfTxt.includes(String(Math.round(ownEui.eui))) && !!tok.eui && pdfTxt.includes(tok.eui[1] + ' ') , 'scorecard Download PDF text holds the owner EUI ' + Math.round(ownEui.eui) + ' (Download Word draws the same on-screen gauge in a picture: the number is not readable as text, so it is checked by the screen value)');
    check(await P.evaluate(() => !document.querySelector('#scHost .sc-root').classList.contains('sc-export') && !window._scorecardBusy), 'scorecard: export look removed and the busy flag cleared after both downloads');
    // YEAR CHANGE: in a year with no month with savings yet, the cards and the chart keep the newest year with savings and name it (before: a dash, "no post-baseline data yet", $0 cards, no chart)
    console.log('YEAR CHANGE');
    const setClock = (year, month, day) => P.evaluate((d) => { // the clock of the page (the reload below sets it back)
      const RealDate = (window.RealDate = window.RealDate || Date);
      const ahead = new RealDate(d[0], d[1] - 1, d[2], 10).getTime() - RealDate.now();
      window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + ahead); } static now() { return RealDate.now() + ahead; } };
    }, [year, month, day]);
    await setClock(await P.evaluate((pid) => Number(getUDBldgs(pid).flatMap((b) => b.meters.filter((m) => m.commodity === 'Electric').flatMap((m) => m.bills.map((x) => x.end || ''))).sort().pop().slice(0, 4)), A), 12, 28); // the year of the newest electric bill
    // a year with more electricity than the baseline (three times the billed kWh, in memory only; the reload below sets it back): the card shows the minus sign
    await P.evaluate((a) => { getUDBldgs(a.p).forEach((b) => b.meters.filter((m) => m.commodity === 'Electric').forEach((m) => m.bills.forEach((x) => { if ((x.start || '').slice(0, 7) > m.baseline.months.slice().sort().pop()) x.kwh = Number(x.kwh) * 3; }))); getUDBldgs(a.p).forEach((b) => b.meters.forEach((m) => DB.DERIVED_METER_FIELDS.forEach((field) => delete m[field]))); /* as a save does */ egfxRefresh(a.p); }, { p: A });
    await sleep(2500);
    const loss = await P.evaluate(factsInPage, A);
    check(loss.own.unitsYr.kwh < -1 && loss.shown.cards['kWh Saved'][0] === fmtN(loss.own.unitsYr.kwh) && loss.shown.cards['kWh Saved'][0].startsWith('−'), 'more kWh than the baseline: the card shows ' + loss.shown.cards['kWh Saved'][0] + ' = ' + fmtN(loss.own.unitsYr.kwh) + ' with its minus sign');
    const newestYear = await P.evaluate((pid) => Object.keys(getProjectSavingsByYM(pid)).sort().pop().slice(0, 4), A);
    await setClock(+newestYear + 1, 1, 2); // January 2 of the year after the newest savings
    await P.evaluate((pid) => egfxRefresh(pid), A); await sleep(2500);
    const january = await P.evaluate(factsInPage, A); // the owner values of the same day (the finished December has its propane credit then)
    const januaryPage = await P.evaluate((pid) => {
      const el = document.getElementById('egfx-savChart-' + pid); const c = el && Chart.getChart(el);
      return { note: document.getElementById('egfx-commodity-savings-' + pid).lastElementChild.textContent, legend: c ? c.data.datasets[1].label : 'no chart', bars: c ? c.data.datasets[1].data.reduce((t, v) => t + (v || 0), 0) : 0 };
    }, A);
    check(january.own.billTotal > 0 && january.shown.curSav === fmtD(january.own.billTotal) && january.shown.cards['kWh Saved'][1] === fmtD(january.own.dolYr.Electric), 'January ' + (+newestYear + 1) + ': Current Savings ' + january.shown.curSav + ' = billableSavingsWithPresented of ' + newestYear + ' ' + january.own.billTotal.toFixed(2));
    check(january.shown.curSub.startsWith(newestYear + ' (' + (+newestYear + 1) + ' has no month with savings yet): ') && januaryPage.note.startsWith('Commodity cards (' + newestYear + '):') && januaryPage.legend === 'Current Savings $ (' + newestYear + ')', 'January: the card, the note and the chart legend name the year (' + january.shown.curSub.slice(0, 48) + ')');
    check(near(januaryPage.bars, january.own.s2Year, 0.01), 'January: the savings chart has the bars of ' + newestYear + ' (sum ' + januaryPage.bars.toFixed(2) + ')');
    // RELOAD (check 5): after a page reload the same numbers show
    await S.reload(); await enter(S); await openTab(S, A);
    const f2 = (await P.evaluate(factsInPage, A)).shown;
    check(f2.curSav === sh.curSav && f2.blEui === sh.blEui && f2.curEui === sh.curEui && f2.projSav === sh.projSav && JSON.stringify(f2.cards) === JSON.stringify(sh.cards), 'RELOAD: after a reload the cards show the same values (' + f2.curSav + ', ' + f2.blEui + ', ' + f2.curEui + ', ' + f2.projSav + ')');
    // ---------- LAYOUT: the Benchmarking and Quarterly Savings tables fit the page width, no sideways scroll, every column kept ----------
    console.log('LAYOUT');
    const vp0 = P.viewportSize();
    for (const w of [1366, 1920]) {
      await P.setViewportSize({ width: w, height: 900 }); await sleep(600);
      const fit = await P.evaluate((pid) => {
        const out = {};
        for (const [k, re] of [['bench', /Current Site EUI/i], ['quarterly', /Baseline Therms|Baseline kWh/i]]) {
          const t = [...document.querySelectorAll('#egfx-pre-pollcalc-' + pid + ' table.dtbl, #egfx-charts-' + pid + ' table.dtbl')].find((x) => re.test(x.textContent));
          out[k] = t ? { sw: t.scrollWidth, cw: t.parentElement.clientWidth, psw: t.parentElement.scrollWidth, ths: [...t.querySelectorAll('thead th')].map((h) => h.textContent.trim()) } : null;
        }
        return out;
      }, A);
      check(!!fit.bench && fit.bench.sw <= fit.bench.cw && fit.bench.psw <= fit.bench.cw, 'LAYOUT ' + w + ': Benchmarking table scrollWidth ' + (fit.bench && fit.bench.sw) + ' <= container ' + (fit.bench && fit.bench.cw));
      check(!!fit.bench && fit.bench.ths.length === 12 && ['Building', 'Type', 'Square Feet', 'Baseline Site EUI', 'Current Site EUI', 'CBECS Median', 'vs CBECS', 'Percentile', 'EnergyStar', '$/ft²', 'Trend'].every((h) => fit.bench.ths.includes(h)), 'LAYOUT ' + w + ': Benchmarking table keeps all 12 columns (' + (fit.bench && fit.bench.ths.length) + ')');
      if (fit.quarterly) {
        check(fit.quarterly.sw <= fit.quarterly.cw && fit.quarterly.psw <= fit.quarterly.cw, 'LAYOUT ' + w + ': Quarterly Savings table scrollWidth ' + fit.quarterly.sw + ' <= container ' + fit.quarterly.cw);
        check(['Year', 'Quarter', 'Baseline Cost', 'Actual Cost', 'Savings', 'Savings %'].every((h) => fit.quarterly.ths.includes(h)), 'LAYOUT ' + w + ': Quarterly Savings table keeps its cost, Savings and Savings % columns (' + fit.quarterly.ths.length + ')');
      }
    }
    await P.setViewportSize(vp0);
    // ---------- ANNUAL BILLS: a bill that spans 12 months counts as 12 months ----------
    console.log('ANNUAL BILLS');
    const ann = await P.evaluate(async (a) => {
      const yrs = [2022, 2023, 2024, 2025]; const kwhOf = (i) => 1000000 + 100000 * i, thOf = (i) => 20000 + 1000 * i;
      const mk = (comm, id, f) => ({ id, name: comm + ' annual', commodity: comm, inclusive: true, baseline: { months: Array.from({ length: 12 }, (x, k) => '2022-' + String(k + 1).padStart(2, '0')) }, bills: yrs.map((y, i) => Object.assign({ id: id + y, start: y + '-01-01', end: y + '-12-31' }, f(i))) });
      const synth = (id) => ({ id, name: 'Annual Hall', sqft: 20000, zip: '66000', meters: [mk('Electric', id + 'e', (i) => ({ kwh: kwhOf(i), totalCost: 90000 })), mk('Gas', id + 'g', (i) => ({ therms: thOf(i), totalCost: 20000 }))] });
      // every building of the project gets annual bills in memory only (nothing is saved); the scorecard, the card and the table read them
      const bl = getUDBldgs(a.p); const sq = bl.reduce((q, b) => q + parseInt(b.sqft || 0), 0);
      const saved = bl.map((b) => b.meters); bl.forEach((b) => { b.meters = synth(b.id).meters; });
      const u0 = buildingAnnualUse(a.p, bl[0].id); const ms = u0 ? presentedMonthRange(u0.startMonth, u0.endMonth) : [];
      const expect = computeKBtu(kwhOf(3), thOf(3), 0) / parseInt(bl[0].sqft); // the latest annual bill (2025) over the floor area
      const host = document.createElement('div'); document.body.appendChild(host); renderBuildingScorecardPane(host, bl[0], a.p);
      const t = host.innerText.replace(/\s+/g, ' '); host.remove();
      egfxRefresh(a.p); await new Promise((r) => setTimeout(r, 2500));
      const card = document.getElementById('egfx-curEui-' + a.p).textContent.trim(); const sub = document.getElementById('egfx-curEuiSub-' + a.p).textContent.trim();
      const tb = [...document.querySelectorAll('#egfx-pre-pollcalc-' + a.p + ' table.dtbl, #egfx-charts-' + a.p + ' table.dtbl')].find((t) => /Current Site EUI/.test(t.textContent)); const tbRows = tb ? [...tb.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((x) => x.textContent.trim())) : [];
      bl.forEach((b, i) => (b.meters = saved[i]));
      return { months: ms.length, yms: ms, expect, scEui: (/(\d+) Energy Use Intensity/.exec(t) || [])[1], card, sub, cardExpect: computeKBtu(kwhOf(3), thOf(3), 0) * bl.length / sq, tbRows, nB: bl.length, perB: bl.map((b) => [b.name, (computeKBtu(kwhOf(3), thOf(3), 0) / parseInt(b.sqft)).toFixed(1)]) };
    }, { p: A });
    check(ann.months === 12 && ann.yms[0] === '2025-01' && ann.yms[11] === '2025-12', 'annual bills 2022-2025: buildingAnnualUse gives the 12 months of the latest annual bill (' + ann.yms[0] + ' to ' + ann.yms[ann.yms.length - 1] + ', ' + ann.months + ' months)');
    check(ann.scEui === String(Math.round(ann.expect)), 'annual bills: scorecard EUI ' + ann.scEui + ' = latest annual kBtu / floor area ' + ann.expect.toFixed(2));
    check(ann.card === ann.cardExpect.toFixed(1) && /12 months/.test(ann.sub), 'annual bills: Energy Graphics rolling 12-month EUI card ' + ann.card + ' (' + ann.sub + ') = latest annual kBtu / floor area ' + ann.cardExpect.toFixed(1));
    check(ann.tbRows.length === ann.nB && ann.perB.every(([n, v]) => (ann.tbRows.find((r) => r[1] === n) || [])[5] === v), 'annual bills: Benchmarking table Current Site EUI of every building (' + ann.tbRows.map((r) => r[1] + ' ' + r[5]).join(', ') + ') = the latest annual kBtu / floor area of that building (' + ann.perB.map((x) => x.join(' ')).join(', ') + '; buildingAnnualUse, the scorecard owner)');
    const errs = S.loadErrors.concat(S.errors, S.pageErrors).filter((e) => !/Content Security Policy|Fetch API cannot load/.test(e));
    check(errs.length === 0, 'no console or page error in the run (' + errs.slice(0, 2).join(' | ') + ')');
  } finally { await S.close(); require('./tmp-root.js').rmTmp(tmp); }
}
(async () => {
  const srv = await lib.startServer(REPO);
  try { await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {}); await main(srv.base); }
  catch (e) { st.failed++; console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e)); }
  finally { srv.close(); }
  console.log('[S18 energy graphics] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
