// tools/test-baseline-every-meter.js: a baseline table of a building adds EVERY meter of a fuel (backlog 75a58a2f).
// The Baseline panel of a building (project tab > Utility Data) took the first meter of a fuel; the report data kept the last one. Real page,
// synthetic data (tools/section-seed.js): building 1 gets a second electric, gas and water meter and a third gas meter that is not in the
// baseline. Every expected value is the sum of the owner of one meter (getMeterBaselineMonths), called in the page.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-baseline-every-meter.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, makeChecker, enter } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const { st, check } = makeChecker();
const A = seed.IDS.A, B1 = seed.BLDG.A1;
const FUELS = ['Electric', 'Gas', 'Water', 'Propane'];
const money = (t) => Number(String(t).replace(/−/g, '-').replace(/[$,\s]/g, ''));

// A second meter of a fuel: a copy of the first one with other bill ids and half the use and the cost.
function addMeter(building, commodity, id, name) {
  const first = building.meters.find((m) => m.commodity === commodity);
  if (!first) return false;
  const fields = ['kwh', 'therms', 'waterUsage', 'kwhCharge', 'gasCharge', 'waterCharge', 'totalCost', 'facKW', 'demandKW', 'billedKW', 'demandCharge', 'facilitiesCharge'];
  const copy = JSON.parse(JSON.stringify(first));
  copy.id = id; copy.name = name; copy.account = '999000'; copy.meter = id; copy.provider = 'Second ' + commodity + ' Company';
  copy.bills.forEach((b, i) => { b.id = id + '-' + i; fields.forEach((f) => { if (b[f] != null) b[f] = Number(b[f]) / 2; }); });
  building.meters.push(copy);
  return true;
}

// In the page: the baseline of each fuel of the building, by calendar month, from the owner of one meter.
function ownerMonths([pid, bid, fuels]) {
  const b = getUDBldgs(pid).find((x) => x.id === bid), wx = getWeatherForBuilding(pid, bid).byYm, basis = getProjectCostBasis(pid);
  const out = {};
  fuels.forEach((fuel) => {
    const list = b.meters.filter((m) => m.commodity === fuel && !isBaselineExcluded(pid, m.id));
    out[fuel] = { meters: list.length, use: Array(12).fill(0), cost: Array(12).fill(0) };
    list.forEach((m) => {
      const bills = m.bills.slice().sort((x, y) => _parseISO(x.start) - _parseISO(y.start));
      const base = getMeterBaselineMonths(m, bills, m.inclusive !== false, basis, wx);
      for (let mo = 0; mo < 12; mo++) { const v = (base && base.byMo[mo]) || {}; out[fuel].use[mo] += v.use || 0; out[fuel].cost[mo] += v.cost || 0; }
    });
  });
  return out;
}
const near = (a, b, tol) => a.length === 12 && a.every((v, i) => Math.abs(v - b[i]) <= tol);
const sum = (list) => list.reduce((s, v) => s + v, 0);

async function run(srv) {
  const S = await lib.openApp('baseline-every-meter', REPO, srv.base);
  try {
    const P = S.page;
    const makeBackup = (excludeAll, yearBill) => {
      const backup = seed.buildBackup();
      const key = Object.keys(backup).find((k) => k.startsWith('en_utility_') && JSON.stringify(backup[k]).includes(B1));
      const building = (backup[key].buildings || backup[key]).find((b) => b.id === B1);
      const made = [addMeter(building, 'Electric', 'mElec2', 'Kitchen electric'), addMeter(building, 'Gas', 'mGas2', 'Kitchen gas'), addMeter(building, 'Water', 'mWater2', 'Garden water'), addMeter(building, 'Gas', 'mGas3', 'Garage gas')];
      const project = backup.en_projects.find((p) => String(p.id) === String(A));
      project.scope = Object.assign({ buildingIds: [] }, project.scope, { meterExcludeIds: excludeAll ? building.meters.map((m) => m.id) : ['mGas3'] });
      if (yearBill) building.meters.forEach((m) => { // one bill for the whole year
        const bill = { id: m.id + '-year', start: '2025-01-01', end: '2025-12-31', totalCost: 12000 };
        if (m.commodity === 'Electric') bill.kwh = 120000; else if (m.commodity === 'Gas') { bill.therms = 6000; bill.gasCharge = 12000; } else { bill.waterUsage = 1200; bill.waterCharge = 12000; }
        m.bills = yearBill === 'electric' && m.commodity !== 'Electric' ? m.bills : [bill];
      });
      check(made.every(Boolean), 'the test data has a second meter of electric, gas and water (' + building.meters.map((m) => m.commodity).join() + ')');
      return backup;
    };
    const openPanel = async () => {
      await P.evaluate((id) => { projUDSelPanel[id] = null; openDetail(id); }, A); await sleep(400);
      await P.click('#pdTabBar button[data-tab="utility"]'); await sleep(300);
      await P.click('[onclick*="projUDSelectBldg"][onclick*="' + B1 + '"]'); await sleep(300);
      await P.click('button[onclick="toggleProjUDPanel(\'' + A + '\',\'baseline\')"]'); await sleep(900);
      return P.evaluate(() => {
        const table = document.querySelector('.bbd-tbl'), note = document.querySelector('.bbd-meter-note');
        const chart = typeof _maCharts !== 'undefined' && _maCharts.bbdCostChart;
        return {
          hasChart: !!document.getElementById('bbdCostChart'), summary: [...document.querySelectorAll('.bbd-sum-cell')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()),
          heads: [...table.tHead.rows[1].cells].map((x) => x.textContent.trim()),
          rows: [...table.tBodies[0].rows, ...table.tFoot.rows].map((r) => [...r.cells].map((x) => x.textContent.trim())),
          note: note ? note.textContent.trim() : '', text: document.querySelector('.bbd-wrap').textContent.replace(/\s+/g, ' '),
          chart: chart ? chart.data.datasets.map((d) => [d.label, d.data.reduce((s, v) => s + v, 0)]) : [],
        };
      });
    };

    await S.restore(makeBackup(false)); await S.reload(); await enter(S);
    const owner = await P.evaluate(ownerMonths, [A, B1, FUELS]);
    check(owner.Electric.meters === 2 && owner.Gas.meters === 2 && owner.Water.meters === 2, 'the baseline of the building has two meters of electric, gas and water (' + FUELS.map((f) => owner[f].meters).join() + ')');
    const panel = await openPanel();
    const column = (head) => { const i = panel.heads.indexOf(head) + 1; return i ? panel.rows.map((r) => money(r[i])) : []; };
    const checkColumn = (head, months, tol) => {
      const shown = column(head);
      check(near(shown.slice(0, 12), months, tol) && Math.abs(shown[12] - sum(months)) <= tol * 12, 'Baseline panel, column ' + head + ': 12 months and the total are the sum of all meters (' + shown[12] + ', owner ' + sum(months).toFixed(2) + ')');
    };
    checkColumn('Normalized kWh', owner.Electric.use, 0.51);
    checkColumn('Normalized Therms', owner.Gas.use, 0.51);
    checkColumn('Gas Cost', owner.Gas.cost, 0.51);
    checkColumn('Normalized kGal', owner.Water.use, 0.51);
    checkColumn('ElectricCost', owner.Electric.cost, 0.51);
    const last = panel.rows[12], total = money(last[last.length - 1]);
    check(Math.abs(total - sum(FUELS.map((f) => sum(owner[f].cost)))) <= 1, 'Baseline panel: Total Utility Costs is the sum of every column (' + total + ')');
    check(/Garage gas/.test(panel.note) && /Not in the baseline/.test(panel.note) && !/Kitchen/.test(panel.note), 'the panel names the meter that is not in the baseline (' + panel.note + ')');
    check(/Second Gas Company/.test(panel.text) && /\(2 meters\)/.test(panel.text), 'the panel names each company and the count of meters');
    check(Math.abs(sum(panel.chart.map((x) => x[1])) - sum(FUELS.map((f) => (f === 'Electric' ? 0 : sum(owner[f].cost)))) - sum(panel.chart.filter((x) => /Electric/.test(x[0])).map((x) => x[1]))) <= 1, 'the chart holds the gas, water and propane cost of all meters (' + panel.chart.map((x) => x[0] + ' ' + x[1].toFixed(0)).join(', ') + ')');

    // the data of a report and of the HVAC load page
    const other = await P.evaluate(([pid, bid]) => {
      const list = (map, field) => Array.from({ length: 12 }, (x, mo) => ((map[mo] || {})[field]) || 0);
      const data = collectReportData(pid, null, '2026-02-28', 'custom', { startYm: '2026-01', endYm: '2026-02' }, null);
      const maps = data.buildings.find((x) => x.id === bid).baselineMaps;
      const load = _hvlMonthlyBaseline(pid, getUDBldgs(pid).find((x) => x.id === bid));
      return { kwh: list(maps.elecByMo, 'kwh'), therms: list(maps.gasByMo, 'therms'), gasCost: list(maps.gasByMo, 'cost'), loadKwh: list(load.eByMo, 'kwh'), loadTherms: list(load.gByMo, 'therms') };
    }, [A, B1]);
    check(near(other.kwh, owner.Electric.use, 0.01) && near(other.therms, owner.Gas.use, 0.01) && near(other.gasCost, owner.Gas.cost, 0.01), 'the report data holds the sum of all meters (' + [other.kwh, other.therms].map((x) => sum(x).toFixed(1)).join(', ') + ')');
    check(sum(other.loadKwh) > 0 && sum(other.loadTherms) > 0, 'the HVAC load page still reads the months of all meters (' + sum(other.loadKwh).toFixed(0) + ' kWh, ' + sum(other.loadTherms).toFixed(0) + ' therms)');

    // no meter in the baseline: all meters are shown and the panel says so
    await S.restore(makeBackup(true)); await S.reload(); await enter(S);
    const none = await openPanel();
    check(/No meter of this building is in the savings baseline/.test(none.note), 'no meter in the baseline: the panel says so (' + none.note + ')');
    check(money(none.rows[12][none.heads.indexOf('Normalized Therms') + 1]) > sum(owner.Gas.use), 'and it shows all three gas meters (' + none.rows[12][none.heads.indexOf('Normalized Therms') + 1] + ')');

    // one bill for a whole year: use for each month, a dash and the reason in place of a cost (never $0.00)
    await S.restore(makeBackup(false, 'all')); await S.reload(); await enter(S);
    const year = await openPanel(), yearRow = year.rows[12], cell = (panelRow, head) => panelRow[year.heads.indexOf(head) + 1];
    check(money(cell(yearRow, 'Normalized kWh')) > 200000, 'one bill for the year: the use is shown (' + cell(yearRow, 'Normalized kWh') + ' kWh)');
    check(year.rows.every((row) => ['Energy Cost', 'EnergyCost', 'Gas Cost'].filter((h) => year.heads.includes(h)).every((h) => cell(row, h) === '—') && row[row.length - 1] === '—'), 'no cost cell shows $0.00 (' + yearRow[yearRow.length - 1] + ')');
    check(/One bill covers several months for/.test(year.note) && /but no cost/.test(year.note), 'the panel says why (' + year.note + ')');
    check(!year.hasChart && year.summary.some((x) => /Utility Costs \/ Year ?—/.test(x)), 'no empty cost chart, and the cost of the year is a dash (' + year.summary.slice(-1) + ')');
    await S.restore(makeBackup(false, 'electric')); await S.reload(); await enter(S);
    const mixed = await openPanel(), mixedRow = mixed.rows[12];
    check(mixedRow[mixed.heads.indexOf('ElectricCost') + 1] === '—' && Math.abs(money(mixedRow[mixed.heads.indexOf('Gas Cost') + 1]) - sum(owner.Gas.cost)) <= 6, 'only the electric bill covers a year: gas keeps its cost (' + mixedRow[mixed.heads.indexOf('Gas Cost') + 1] + ')');
    check(/One bill covers several months for Electric/.test(mixed.note) && !/several months for[^:]*Gas/.test(mixed.note) && mixed.hasChart, 'and the note names only the electric meters (' + mixed.note + ')');
    // a meter with no baseline months: the last 12 months, and the panel says so
    await S.restore(makeBackup(false)); await S.reload(); await enter(S);
    await P.evaluate(([pid, bid]) => { delete getUDBldg(pid, bid).meters.find((m) => m.id === 'mGas2').baseline; }, [A, B1]);
    const later = await openPanel();
    check(/No baseline months are set for Gas Kitchen gas: the table shows the last 12 months\./.test(later.note), 'a meter with no baseline months is named (' + later.note + ')');
    const errs = S.loadErrors.concat(S.errors, S.pageErrors).filter((e) => !/Content Security Policy|Fetch API cannot load/.test(e));
    check(errs.length === 0, 'no console or page error in the run (' + errs.slice(0, 2).join(' | ') + ')');
  } finally { await S.close(); }
}
(async () => {
  const srv = await lib.startServer(REPO);
  try { await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {}); await run(srv); }
  catch (e) { st.failed++; console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e)); }
  finally { srv.close(); }
  console.log('[baseline every meter] ' + st.passed + ' passed, ' + st.failed + ' failed');
  process.exit(st.failed ? 1 : 0);
})();
