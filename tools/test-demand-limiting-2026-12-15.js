// tools/test-demand-limiting-2026-12-15.js - the building power meter has a demand limiting estimate (Manager 2026-12-15, Matt: "Building Power Meters gives us the ability to do demand
// limiting ... how is that not a savings?"). SYNTHETIC bills, no client names; headless bundled Chromium, no network.
// Rule: per building and month, billed kW (getMonthSavingsKw) x 0.05 x demand rate (getMonthKwRate), added over the 12 baseline months (computations/measure-savings.js msPowerMeter,
//       source LBNL-3643E). A building with no billed kW or no demand rate has no estimate (hasData false, the line stays a dash).
// Hand values: Test Hall, 2025, billed kW 100 in Jan..Dec + month index (100, 101, ... 111), demand rate $12 per kW: sum(kW x 12) = 12 x 1,266 x 12 / 12 = 15,192; x 0.05 = $759.60.
// Run: CH_TMP_ROOT=<scratch> node tools/test-demand-limiting-2026-12-15.js   (exit 0 = all pass)
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};

(async () => {
  const ctx = await launchBrowser('demand-limiting');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof msPowerMeter === 'function' && typeof buildingMonthDemand === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const out = await page.evaluate(() => {
      const mkBills = (withKw) =>
        Array.from({ length: 12 }, (_, i) => {
          const m = String(i + 1).padStart(2, '0');
          const last = new Date(2025, i + 1, 0).getDate();
          const bill = { id: 'b' + i, start: '2025-' + m + '-01', end: '2025-' + m + '-' + String(last).padStart(2, '0'), days: last, kwh: 10000, totalCost: 1200 };
          if (withKw) {
            bill.billedKW = String(100 + i);
            bill.demandKW = String(100 + i);
            bill.totalKwRate = '12';
          }
          return bill;
        });
      const bld = (withKw) => ({ id: 'tb', name: 'Test Hall', type: '', sqft: 20000, meters: [{ id: 'm1', commodity: 'Electric', inclusive: true, bills: mkBills(withKw) }] });
      const saved = getUDBldg;
      let current = bld(true);
      getUDBldg = () => current; // the synthetic building
      const res = {};
      try {
        res.withKw = buildingMonthDemand(1, 'tb');
        current = bld(false);
        buildingMonthUse._cache = new Map();
        res.noKw = buildingMonthDemand(1, 'tb');
      } finally {
        getUDBldg = saved;
        buildingMonthUse._cache = new Map();
      }
      // the estimate, the roll-up and the monthly table from the demand months
      const B = { demand: res.withKw };
      const e = msEstimate('powerMeter', B, 1);
      res.est = e && e.likely ? { usd: e.likely.demandUsd, kwh: e.likely.kwh, therms: e.likely.therms, months: e.likely.demandUsd12.length } : e;
      res.noEst = msEstimate('powerMeter', { demand: null }, 1);
      const item = { key: 'powerMeter', building: 'Test Hall', price: 5000, claimed: true, exempt: false, hasData: true, ms: e, bldOk: true, unitCost: { elec: 0.1, gas: 0 }, useLabel: '2025', label: 'Test Hall: Building power meter' };
      const roll = psRollUp([item], { totalPrice: 5000, external: [] });
      res.roll = { usd: roll.total.usd.likely, years: roll.total.years.likely, display: roll.display };
      const est = { items: [{ key: 'powerMeter', building: 'Test Hall', label: item.label, claimed: true, exempt: false, hasData: true, kwh: { likely: 0 }, therms: { likely: 0 }, unitCost: item.unitCost, ms: e }], co2: [], buildings: roll.buildings, total: roll.total };
      const T = psMonthlyTable(est, () => ({ label: '2025', kwh: new Array(12).fill(10000), therms: new Array(12).fill(0), cost: new Array(12).fill(1200) }));
      res.monthly = { complete: T.complete, reason: T.reason, annual: T.annual && T.annual.total, janLine: T.lines[0] && T.lines[0].usd12[0], measures: T.measures.map((m) => [m.label, m.total]) };
      res.srcMs = String(MS_OWNERS.powerMeter.fn);
      return res;
    });
    ok(out.withKw && out.withKw.months.length === 12 && Math.abs(out.withKw.months[0].charge - 1200) < 1e-6 && out.withKw.months[11].kw === 111, 'buildingMonthDemand: 12 months of billed kW and kW x rate (Jan 100 kW x $12 = $1,200): ' + JSON.stringify(out.withKw && out.withKw.months[0]));
    ok(out.noKw === null, 'bills with no billed kW give no demand months');
    ok(out.est && Math.abs(out.est.usd - 759.6) < 0.01 && out.est.kwh === 0 && out.est.therms === 0 && out.est.months === 12, 'msPowerMeter: 15,192 x 0.05 = $759.60 a year, no kWh or therms: ' + JSON.stringify(out.est));
    ok(out.noEst && out.noEst.none === true, 'a building with no billed kW or no demand rate has no estimate (the line stays a dash)');
    ok(Math.abs(out.roll.usd - 759.6) < 0.01 && Math.abs(out.roll.years - 5000 / 759.6) < 1e-6, 'psRollUp adds the demand dollars: $759.60, payback = $5,000 / $759.60 = ' + out.roll.years.toFixed(3) + ' years');
    ok(out.monthly.complete === true && Math.abs(out.monthly.annual - 759.6) < 0.01 && Math.abs(out.monthly.janLine - 60) < 1e-6, 'psMonthlyTable: the 12 months add up to the option estimate; January = 100 kW x $12 x 0.05 = $60: ' + JSON.stringify(out.monthly));
    ok(/msPowerMeter/.test(out.srcMs), 'MS_OWNERS.powerMeter is msPowerMeter (the one owner)');
    ok(errs.length === 0, 'no page errors ' + errs.slice(0, 2).join(' | '));
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
