// tools/test-baseline-calculation-view.js - SYNTHETIC data only (fake ids, no client names).
// Run: node tools/test-baseline-calculation-view.js [screenshotDir]   (set CH_TMP_ROOT to a short path)
// The Baseline calculation view (app/baseline-calc-view.js) READS the stored frozen record and CALLS the owner functions.
// It must show: the per-month values of contractFrozenMoMap / contractBaselineMonthValues exactly; totals equal to the numbers the
// site shows (getMeterBaselineTotals, _udBuildingAllBaseline, getProjectBaselineTotals); no weather step for a water meter;
// no write when it opens; and no handler injection from an id that holds quotes or </script>.
'use strict';
const path = require('path');
const { launchBrowser } = require('./launch-browser.js');
const REPO = path.join(__dirname, '..');
const SITE = 'file:///' + REPO.split(path.sep).join('/') + '/energy-department.html';
const OUT = process.argv[2] || '';
const PID = 999777;
const CID = 'cust_' + PID;
let pass = 0;
const failures = [];
const ok = (c, l) => (c ? pass++ : failures.push(l));
const eq = (a, e, l) => ok(a === e, l + ': expected ' + JSON.stringify(e) + ', got ' + JSON.stringify(a));

(async () => {
  const requests = [];
  const ctx = await launchBrowser('bcv', { viewport: { width: 1920, height: 1080 } });
  try {
    const page = await ctx.newPage();
    page.on('request', (r) => {
      if (!/^file:|^data:|^blob:/.test(r.url())) requests.push(r.method() + ' ' + r.url());
    });
    const seed = {
      en_projects: [
        { id: PID, name: 'SYNTH BASELINE VIEW', client: 'Synth', customerId: CID, status: 'active', contractType: 'fixedProject', sa: 'SA-TEST', scope: { buildingIds: [], meterExcludeIds: [] }, savingsData: { measures: [] } },
      ],
      en_customers: [{ id: CID, name: 'Synth Customer' }],
      ch_settings: { showQuickStart: false },
      ch_theme: 'dark',
      ch_activeView: 'projects',
      ch_user: { name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false },
    };
    await ctx.addInitScript((d) => {
      if (!window.localStorage.getItem('__seeded')) {
        for (const k in d) window.localStorage.setItem(k, JSON.stringify(d[k]));
        window.localStorage.setItem('__seeded', '1');
      }
    }, seed);
    await page.goto(SITE);
    await page.waitForTimeout(2500);

    // build the synthetic customer data in memory (nothing saved), the weather cache, the baselines and the frozen records
    const setup = await page.evaluate(
      ({ PID, CID }) => {
        const p2 = (n) => String(n).padStart(2, '0');
        const ld = (y, m) => new Date(y, m, 0).getDate();
        const CDD = [0, 0, 5, 20, 80, 200, 300, 280, 120, 30, 5, 0];
        const HDD = [900, 700, 500, 250, 80, 5, 0, 0, 60, 250, 500, 800];
        const wxRows = [];
        const wxBy = {};
        [2025, 2026].forEach((y) => {
          for (let m = 1; m <= 12; m++) {
            const r = { ym: y + '-' + p2(m), hdd: HDD[m - 1], cdd: CDD[m - 1] + (y === 2026 ? 7 : 0), avgTemp: 55 };
            wxRows.push(r);
            wxBy[r.ym] = r;
          }
        });
        wddSaveCache('00001', wxRows);
        const bill = (y, m, extra) => Object.assign({ id: 'bl' + y + m + Math.random(), start: y + '-' + p2(m) + '-01', end: y + '-' + p2(m) + '-' + p2(ld(y, m)) }, extra);
        const elecBills = [];
        const gasBills = [];
        const waterBills = [];
        [2025, 2026].forEach((y) => {
          for (let m = 1; m <= 12; m++) {
            if (y === 2026 && m > 9) break;
            const cdd = CDD[m - 1];
            const hdd = HDD[m - 1];
            const kwh = 8000 + 10 * cdd + (y === 2026 ? 300 : 0);
            elecBills.push(bill(y, m, { kwh, demandKW: 50 + 0.1 * cdd, billedKW: 60 + 0.1 * cdd, totalCost: kwh * 0.1 + 400, kwhCost: kwh * 0.07, demandCharge: 300 }));
            const th = 200 + 1.5 * hdd + (y === 2026 ? 40 : 0);
            gasBills.push(bill(y, m, { therms: th, totalCost: th * 0.9 + 15, gasCharge: th * 0.8 }));
            waterBills.push(bill(y, m, { waterUsage: 120 + m, cost: 300 + m, totalCost: 300 + m }));
          }
        });
        const months = Array.from({ length: 12 }, (_, i) => '2025-' + p2(i + 1));
        const mk = (id, commodity, bills) => ({ id, name: id, commodity, inclusive: true, bills, baseline: { months } });
        const meters = [mk('mElec', 'Electric', elecBills), mk('mGas', 'Gas', gasBills), mk('mWater', 'Water', waterBills)];
        // the injection building: ids that hold quotes and a closing script tag
        const evilBid = 'b"x\'><img src=x onerror=window.__pwned=1></script>';
        const evilMid = 'm"y\'><img src=x onerror=window.__pwned=2></script>';
        const evilMeter = mk(evilMid, 'Gas', gasBills.map((b) => Object.assign({}, b, { id: 'e' + b.id })));
        evilMeter.name = 'Evil meter';
        utilityData[CID] = {
          buildings: [
            { id: 'bMain', name: 'Synth Hall', sqft: 10000, zip: '00001', meters },
            { id: evilBid, name: 'Synth Annex', sqft: 5000, zip: '00001', meters: [evilMeter] },
            { id: 'bNoWx', name: 'Synth Shed', sqft: 1000, meters: [mk('mSewer', 'Sewer', waterBills.map((b) => ({ id: 's' + b.id, start: b.start, end: b.end, sewerUsage: b.waterUsage, cost: b.cost, totalCost: b.totalCost })))] },
          ],
        };
        const ps = sget('en_projects', []);
        ps.forEach((pr) => {
          if (String(pr.id) === String(PID)) pr.scope = { buildingIds: ['bMain', evilBid, 'bNoWx'], meterExcludeIds: [] };
        });
        sset('en_projects', ps);
        projects.forEach((pr) => {
          if (String(pr.id) === String(PID)) pr.scope = { buildingIds: ['bMain', evilBid, 'bNoWx'], meterExcludeIds: [] };
        });
        udSelProjId = PID;
        udSelBldgId = 'bMain';
        projects.length || (window.__noProjects = true);
        getUDBldgs(PID).forEach((b) =>
          b.meters.forEach((m) => {
            const bills = m.bills.slice().sort((a, c) => (a.start < c.start ? -1 : 1));
            const rows = getNormRows(m, bills, true, m.commodity === 'Water' ? null : wxBy, PID).filter((r) => months.includes(r.ym));
            m.baseline.reg = m.commodity === 'Water' ? null : computeMeterRegression(rows);
            getMeterSavings(m, bills, true, PID, b.id); // freezes the record
          }),
        );
        return { evilBid, evilMid, frozen: getUDBldgs(PID).map((b) => b.meters.map((m) => !!getContractFrozenBaseline(m))) };
      },
      { PID, CID },
    );
    ok(setup.frozen.flat().length === 5 && setup.frozen.flat().every(Boolean), 'setup: every synthetic meter has a stored frozen record: ' + JSON.stringify(setup.frozen));

    // 1. model values equal the owner reads, exactly
    const modelCheck = await page.evaluate(
      ({ PID }) => {
        const out = [];
        const pm = baselineCalcProjectModel(PID);
        pm.buildings.forEach((bm) =>
          bm.meters.forEach((mm) => {
            const m = mm.effMeter;
            const fz = getContractFrozenBaseline(m);
            const map = contractFrozenMoMap(m, []);
            mm.rows.forEach((row) => {
              const direct = contractBaselineMonthValues(fz, row.mo);
              const e = (map.elecByMo || {})[row.mo];
              const g = (map.gasByMo || {})[row.mo];
              const w = (map.waterByMo || {})[row.mo];
              out.push({
                meter: mm.meterName,
                mo: row.mo,
                sameUse: row.stored.use === direct.use,
                sameCost: row.stored.cost === direct.cost,
                samePred: row.stored.use === direct.use,
                // the baseline use of a month is the normalized use (Matt 2026-12-01): kwhPredicted / thermsPredicted / kgalDate (water, no weather fit)
                mapUse: e ? e.kwhPredicted : g ? g.thermsPredicted : w ? (w.kgalDate != null ? w.kgalDate : w.kgal) : null,
                mapPred: e ? e.kwhPredicted : g ? g.thermsPredicted : w ? (w.kgalDate != null ? w.kgalDate : w.kgal) : null,
                // the baseline cost comes from the owner baselineMonthValues, never from the billed total
                mapCost: baselineMonthValues(map, row.mo, fz.kw && fz.kw.actualByCalMo ? fz.kw.actualByCalMo[String(row.mo + 1).padStart(2, '0')] : null).cost,
                use: row.stored.use,
                pred: row.stored.use,
                cost: row.stored.cost,
                modelMatch: row.modelMatch,
                weatherDriven: mm.weatherDriven,
                kwMatch: row.kwTerm ? Math.abs(row.kwTerm.recheck - row.kwTerm.stored) < 0.005 : null,
              });
            });
          }),
        );
        return out;
      },
      { PID },
    );
    if (process.env.BCV_DEBUG) console.log(JSON.stringify(await page.evaluate(({PID}) => { const pm = baselineCalcProjectModel(PID); return pm.buildings.map(b => [b.name, b.meters.map(m => [m.meterName, m.months.length, m.rows.length, m.frozen, m.bills.length])]); }, {PID})));
    ok(modelCheck.length >= 36, 'model rows exist for every meter-month: ' + modelCheck.length);
    modelCheck.forEach((r) => {
      const t = r.meter + ' month ' + r.mo;
      ok(r.sameUse && r.sameCost && r.samePred, t + ': view value is the contractBaselineMonthValues value');
      ok(r.mapUse === r.use && r.mapCost === r.cost && r.mapPred === r.pred, t + ': equals the stored moMapWx value (use ' + r.use + ' vs ' + r.mapUse + ', cost ' + r.cost + ' vs ' + r.mapCost + ')');
      if (r.weatherDriven) ok(r.modelMatch === true, t + ': formula with the stored coefficients and degree days gives the stored normalized use');
      if (r.kwMatch != null) ok(r.kwMatch === true, t + ': kW formula gives the stored baseline kW');
    });

    // 2. totals equal what the site shows
    const totals = await page.evaluate(
      ({ PID }) => {
        const pm = baselineCalcProjectModel(PID);
        const near = (a, b) => Math.abs(a - b) < 0.01;
        const bm = pm.buildings.map((b) => ({ ownerCost: b.owner.cost, cost: b.total.cost }));
        const mt = pm.buildings.flatMap((b) => b.meters.map((m) => ({ n: m.meterName, ok: near(m.total.cost, m.owner.cost) && near(m.total.use, m.commodity === 'Electric' ? m.owner.kwh : m.commodity === 'Gas' ? m.owner.therms : m.owner.kgal) })));
        return { A: pm.defA, B: pm.defB, bm, mt, header: getProjectBaselineTotals(PID), sum: pm.defA.cost };
      },
      { PID },
    );
    ok(totals.mt.every((x) => x.ok), 'every meter total equals getMeterBaselineTotals: ' + JSON.stringify(totals.mt));
    ok(totals.bm.every((x) => Math.abs(x.cost - x.ownerCost) < 0.01), 'every building total equals _udBuildingAllBaseline');
    ok(Math.abs(totals.A.cost - totals.A.ownerCost) < 0.01, 'project definition A cost equals the All Buildings total: ' + totals.A.cost + ' vs ' + totals.A.ownerCost);
    ok(Math.abs(totals.B.cost - totals.header.cost) < 0.01, 'project definition B cost equals getProjectBaselineTotals().cost: ' + totals.B.cost + ' vs ' + totals.header.cost);
    ok(totals.B.cost > 0, 'project baseline cost is not zero');

    // 3. opening the view writes nothing
    const snapshot = () =>
      page.evaluate(() => JSON.stringify({ ls: Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)]), ud: JSON.stringify(utilityData, (k, v) => (k.charAt(0) === '_' ? undefined : v)) }));
    await page.evaluate(({ PID }) => { openDetail(PID); sPTab('utility', document.querySelector('.pdt[data-tab="utility"]')); }, { PID });
    await page.waitForTimeout(800);
    // the project entry: Utility Data > Project Baseline panel
    await page.evaluate(({ PID }) => toggleProjDetailPanel(PID, 'baseline'), { PID });
    await page.waitForTimeout(1200);
    const before = await snapshot();
    const reqBefore = requests.length;
    const entry = page.locator('#pd-proj-panel-content-' + PID + ' [data-bc-action="open"]');
    eq(await entry.count(), 1, 'the Project Baseline panel has one Show calculation button');
    await entry.click();
    await page.waitForTimeout(800);
    const projText = await page.locator('#pd-proj-panel-content-' + PID + ' #blCalcPanel').innerText();
    ok(/Project totals and the numbers the site shows/.test(projText), 'the project view opens from the button');
    ok(!/MISMATCH/.test(projText), 'the project view on the page shows no MISMATCH');
    eq((await snapshot()) === before, true, 'opening the project view changes no stored data');
    eq(requests.length - reqBefore, 0, 'opening the project view makes no network request: ' + requests.slice(reqBefore).join(','));
    if (OUT) await page.screenshot({ path: path.join(OUT, '2026-12-01-bcv-page-project.png'), fullPage: true });
    await page.evaluate(({ PID }) => toggleProjDetailPanel(PID, 'baseline'), { PID });
    // the meter entry: Utility Data > a meter > Baseline tab
    await page.evaluate(() => udSelectBldg('bMain'));
    await page.waitForTimeout(800);
    await page.locator('#ptab-utility').getByText(/^electric$/i).first().click();
    await page.waitForTimeout(600);
    await page.locator('#ptab-utility [onclick*="maSetTab(\'baseline\'"]').first().click();
    await page.waitForTimeout(1200);
    const meterEntries = await page.locator('#ptab-utility [data-bc-action="open"]:visible').count();
    ok(meterEntries >= 1, 'the meter Baseline tab has a Show calculation button (found ' + meterEntries + ')');
    if (meterEntries) {
      const before2 = await snapshot();
      const reqBefore2 = requests.length;
      await page.locator('#ptab-utility [data-bc-action="open"]:visible').first().click();
      await page.waitForTimeout(800);
      const mt = await page.locator('#ptab-utility #blCalcPanel:visible').innerText();
      ok(/1\. The record/.test(mt) && /7\. Savings link/.test(mt), 'the meter view shows steps 1 to 7');
      eq((await snapshot()) === before2, true, 'opening the meter view changes no stored data');
      eq(requests.length - reqBefore2, 0, 'opening the meter view makes no network request');
      if (OUT) await page.screenshot({ path: path.join(OUT, '2026-12-01-bcv-page-meter.png'), fullPage: true });
    }
    const mainHtml = await page.evaluate(({ PID }) => {
      blCalcState = { open: true, pid: PID, bid: null, mid: null, ym: null };
      return renderBaselineCalcPanel();
    }, { PID });
    ok(mainHtml.indexOf('MISMATCH') < 0, 'project view shows no MISMATCH on synthetic data');
    ok(/Match/.test(mainHtml), 'project view shows Match marks');
    const waterHtml = await page.evaluate(({ PID }) => {
      blCalcState = { open: true, pid: PID, bid: 'bMain', mid: 'mWater', ym: null };
      return renderBaselineCalcPanel();
    }, { PID });
    ok(/No weather adjustment applies to this meter/.test(waterHtml), 'water meter has no weather fit: the stored baseline use is the date-normalized use of the bills');
    ok(!/HDD fit|CDD fit|Dual fit|Degree days come from/.test(waterHtml), 'water meter shows no weather fit step');
    const sewerHtml = await page.evaluate(({ PID }) => {
      blCalcState = { open: true, pid: PID, bid: 'bNoWx', mid: 'mSewer', ym: null };
      return renderBaselineCalcPanel();
    }, { PID });
    ok(/No weather adjustment applies to this meter/.test(sewerHtml), 'sewer meter with no weather says no weather adjustment applies');
    ok(!/HDD fit|CDD fit|Dual fit|Degree days come from|differs from billed use/i.test(sewerHtml), 'sewer meter shows no weather step');
    const elecHtml = await page.evaluate(({ PID }) => {
      blCalcState = { open: true, pid: PID, bid: 'bMain', mid: 'mElec', ym: '2026-07' };
      return renderBaselineCalcPanel();
    }, { PID });
    ok(/CDD fit/.test(elecHtml) && /Actual kW/.test(elecHtml), 'electric meter shows the CDD fit and the kW fit');
    ok(/Savings = \(baseline use/.test(elecHtml), 'electric meter shows the savings link for a chosen month');

    // a meter with NO stored record (in memory only, restored): the view shows the degree days the owner (getMeterBaselineMonths) used, and a bill with no total cost shows "-" and "missing on the bill", never $0.00
    const unfrozen = await page.evaluate(({ PID }) => {
      const meter = getUDBldgs(PID).find((x) => x.id === 'bMain').meters.find((x) => x.id === 'mElec');
      const savedRec = meter.baseline.contractFrozen;
      const savedBills = meter.bills;
      delete meter.baseline.contractFrozen;
      meter.bills = savedBills.map((x) => Object.assign({}, x));
      const stub = meter.bills.find((x) => x.start === '2025-06-01');
      delete stub.totalCost;
      delete stub.demandKW;
      delete stub.billedKW;
      try {
        const wx = getWeatherForBuilding(PID, 'bMain').byYm;
        const sorted = meter.bills.slice().sort((a, c) => (a.start < c.start ? -1 : 1));
        const base = getMeterBaselineMonths(meter, sorted, true, 'fixed', wx);
        const ownerJul = base.rows.find((r) => r.ym === '2025-07');
        blCalcState = { open: true, pid: PID, bid: 'bMain', mid: 'mElec', ym: null };
        const html = renderBaselineCalcPanel();
        const pm = baselineCalcProjectModel(PID);
        const mm = pm.buildings.find((x) => x.b.id === 'bMain').meters.find((x) => x.effMeter.id === 'mElec');
        const jul = mm.rows.find((r) => r.mo === 6).perYear.find((p) => p.ym === '2025-07');
        const noCost = html.match(/missing on the bill/g);
        return { ownerCdd: ownerJul.cdd, viewCdd: jul.cdd, viewHdd: jul.hdd, ownerHdd: ownerJul.hdd, missing: noCost ? noCost.length : 0, zeroUsd: /\$0\.00\s*<\/td>[^]*?2025-06/.test(html), hasStubRow: html.indexOf('2025-06-01') >= 0 };
      } finally {
        meter.baseline.contractFrozen = savedRec;
        meter.bills = savedBills;
      }
    }, { PID });
    ok(unfrozen.ownerCdd > 0 && unfrozen.viewCdd === unfrozen.ownerCdd && unfrozen.viewHdd === unfrozen.ownerHdd, 'the view shows the degree days the owner used (' + unfrozen.viewCdd + ' vs ' + unfrozen.ownerCdd + ')');
    ok(unfrozen.missing === 1 && unfrozen.hasStubRow, 'a bill with no total cost shows "missing on the bill" once: ' + unfrozen.missing);

    // no stored record and no stored fit: the view uses the fit the owner used (getMeterBaselineMonths .fit); each month's model value equals the owner's predicted use; step 3 names the fit
    const liveFit = await page.evaluate(({ PID }) => {
      const meter = getUDBldgs(PID).find((x) => x.id === 'bMain').meters.find((x) => x.id === 'mElec');
      const savedRec = meter.baseline.contractFrozen;
      const savedReg = meter.baseline.reg;
      delete meter.baseline.contractFrozen;
      meter.baseline.reg = null;
      try {
        const wx = getWeatherForBuilding(PID, 'bMain').byYm;
        const sorted = meter.bills.slice().sort((a, c) => (a.start < c.start ? -1 : 1));
        const base = getMeterBaselineMonths(meter, sorted, true, 'fixed', wx);
        blCalcState = { open: true, pid: PID, bid: 'bMain', mid: 'mElec', ym: null };
        const html = renderBaselineCalcPanel();
        const mm = baselineCalcProjectModel(PID).buildings.find((x) => x.b.id === 'bMain').meters.find((x) => x.effMeter.id === 'mElec');
        const diffs = [];
        let n = 0;
        mm.rows.forEach((r) => r.perYear.forEach((p) => {
          const owner = base.map.elecByMo[r.mo].kwhPredicted;
          n++;
          if (p.modelValue == null || Math.abs(p.modelValue - owner) > 0.01) diffs.push([p.ym, p.modelValue, owner]);
        }));
        return { hasFit: !!(base.fit && base.fit.cdd), n, diffs, named: /CDD fit/.test(html) && /Intercept/.test(html), noMonthText: /No month has the degree days/.test(html) };
      } finally {
        meter.baseline.contractFrozen = savedRec;
        meter.baseline.reg = savedReg;
      }
    }, { PID });
    ok(liveFit.hasFit && liveFit.n === 12 && liveFit.diffs.length === 0, 'no stored record, no stored fit: every month model value equals the owner predicted use: ' + JSON.stringify(liveFit.diffs.slice(0, 2)));
    ok(liveFit.named && !liveFit.noMonthText, 'step 3 names the live fit');
    // the baseline is frozen: with no stored fit, bills after the baseline period change no baseline month (the fit uses the baseline-period rows only)
    const frozenByLater = await page.evaluate(({ PID }) => {
      const meter = getUDBldgs(PID).find((x) => x.id === 'bMain').meters.find((x) => x.id === 'mElec');
      const savedRec = meter.baseline.contractFrozen;
      const savedReg = meter.baseline.reg;
      const savedBills = meter.bills;
      delete meter.baseline.contractFrozen;
      meter.baseline.reg = null;
      try {
        const wx = getWeatherForBuilding(PID, 'bMain').byYm;
        const run = (bills) => getMeterBaselineMonths(meter, bills.slice().sort((a, c) => (a.start < c.start ? -1 : 1)), true, 'fixed', wx);
        const before = run(savedBills);
        const later = savedBills.map((x) => (x.start >= '2026-01-01' ? Object.assign({}, x, { kwh: x.kwh * 3, totalCost: x.totalCost * 3 }) : x));
        const after = run(later);
        const fewMonths = meter.baseline.months;
        meter.baseline.months = fewMonths.slice(0, 2);
        const few = run(savedBills);
        meter.baseline.months = fewMonths;
        let diffs = 0;
        for (let mo = 0; mo < 12; mo++) if (before.byMo[mo].use !== after.byMo[mo].use || before.byMo[mo].cost !== after.byMo[mo].cost) diffs++;
        return { diffs, hasFit: !!before.fit, fitSame: JSON.stringify(before.fit) === JSON.stringify(after.fit), fewFit: few ? few.fit : 'none' };
      } finally {
        meter.baseline.contractFrozen = savedRec;
        meter.baseline.reg = savedReg;
        meter.bills = savedBills;
      }
    }, { PID });
    ok(frozenByLater.hasFit && frozenByLater.fitSame && frozenByLater.diffs === 0, 'no stored fit: post-baseline bills change no baseline month use or cost and not the fit: ' + JSON.stringify(frozenByLater));
    ok(frozenByLater.fewFit === null || frozenByLater.fewFit === 'none', 'fewer baseline rows than the fit needs: no fit (no fall back to all rows): ' + JSON.stringify(frozenByLater.fewFit));
    // the expected use of a reporting month is the BASELINE model at that month's weather; more reporting bills do not change it
    const expected = await page.evaluate(({ PID }) => {
      const meter = getUDBldgs(PID).find((x) => x.id === 'bMain').meters.find((x) => x.id === 'mElec');
      const savedRec = meter.baseline.contractFrozen;
      const savedReg = meter.baseline.reg;
      const savedBills = meter.bills;
      delete meter.baseline.contractFrozen;
      meter.baseline.reg = null;
      try {
        const wx = getWeatherForBuilding(PID, 'bMain').byYm;
        const rowsOf = (bills) => getNormRows(meter, bills.slice().sort((a, c) => (a.start < c.start ? -1 : 1)), true, wx, PID);
        const rows = rowsOf(savedBills);
        const fit = computeMeterRegression(rows.filter((r) => r.isBaseline));
        const reporting = rows.filter((r) => !r.isBaseline && r.regrBaseline != null);
        const diffs = reporting.filter((r) => Math.abs(r.regrBaseline - regressionBaseline(r, fit, 'Electric', getProjectNormBasis(PID))) > 0.001).map((r) => r.ym);
        const later = savedBills.map((x) => (x.start >= '2026-01-01' ? Object.assign({}, x, { kwh: x.kwh * 3 }) : x)).concat([{ id: 'extra1', start: '2026-10-01', end: '2026-10-31', kwh: 99999, totalCost: 9999 }]);
        const rows2 = rowsOf(later);
        const moved = reporting.filter((r) => { const r2 = rows2.find((x) => x.ym === r.ym); return !r2 || r2.regrBaseline !== r.regrBaseline; }).map((r) => r.ym);
        return { n: reporting.length, diffs, moved };
      } finally {
        meter.baseline.contractFrozen = savedRec;
        meter.baseline.reg = savedReg;
        meter.bills = savedBills;
      }
    }, { PID });
    ok(expected.n >= 5 && expected.diffs.length === 0, 'reporting month expected use equals the baseline fit at that month weather (' + expected.n + ' months): ' + JSON.stringify(expected.diffs));
    ok(expected.moved.length === 0, 'more reporting bills do not change the expected use of any reporting month: ' + JSON.stringify(expected.moved));
    // a weather meter with no fit at all: step 3 says so
    const noFit = await page.evaluate(({ PID }) => {
      const b = getUDBldgs(PID).find((x) => x.id === 'bNoWx');
      const src = getUDBldgs(PID).find((x) => x.id === 'bMain').meters.find((x) => x.id === 'mElec');
      const m = { id: 'mNoFit', name: 'mNoFit', commodity: 'Electric', inclusive: true, bills: src.bills.map((x) => Object.assign({}, x, { id: 'nf' + x.id })), baseline: { months: src.baseline.months.slice() } };
      b.meters.push(m);
      try {
        const sorted = m.bills.slice().sort((a, c) => (a.start < c.start ? -1 : 1));
        const base = getMeterBaselineMonths(m, sorted, true, 'fixed', null);
        blCalcState = { open: true, pid: PID, bid: 'bNoWx', mid: 'mNoFit', ym: null };
        const html = renderBaselineCalcPanel();
        return { fit: base ? base.fit : 'nobase', says: /No weather fit:/.test(html), noMonthText: /No month has the degree days/.test(html), named: /CDD fit|HDD fit|Dual fit/.test(html) };
      } finally {
        b.meters.pop();
      }
    }, { PID });
    ok(noFit.noMonthText === false && ((noFit.says && !noFit.named) || (noFit.named && !noFit.says)), 'a meter with or without a fit never shows the old "No month has" text; says: ' + JSON.stringify(noFit));

    // a month the user typed (m.baseline.overrides): the stored value is that number; the view says MANUAL OVERRIDE, not MISMATCH (in memory only, restored)
    const overrideHtml = await page.evaluate(({ PID }) => {
      const meter = getUDBldgs(PID).find((x) => x.id === 'bMain').meters.find((x) => x.id === 'mElec');
      const rec = meter.baseline.contractFrozen;
      const oldOverrides = meter.baseline.overrides;
      const oldValue = rec.moMapWx.elecByMo[0].kwhPredicted;
      meter.baseline.overrides = { '2025-01': 12345 };
      rec.moMapWx.elecByMo[0].kwhPredicted = 12345;
      blCalcState = { open: true, pid: PID, bid: 'bMain', mid: 'mElec', ym: null };
      const html = renderBaselineCalcPanel();
      meter.baseline.overrides = oldOverrides;
      if (oldOverrides === undefined) delete meter.baseline.overrides;
      rec.moMapWx.elecByMo[0].kwhPredicted = oldValue;
      return html;
    }, { PID });
    ok(/MANUAL OVERRIDE/.test(overrideHtml) && /12,345/.test(overrideHtml), 'a month with a typed value says MANUAL OVERRIDE and shows the typed number');

    // 4. handler injection: ids with quotes and </script> reach the state as plain text and run no code
    await page.evaluate(() => { window.__pwned = 0; });
    const inj = await page.evaluate(
      ({ PID, evilBid, evilMid }) => {
        blCalcState = { open: false, pid: null, bid: null, mid: null, ym: null };
        const box = document.createElement('div');
        box.id = 'injBox';
        box.innerHTML = renderBaselineCalcEntry(PID, evilBid, evilMid);
        document.body.appendChild(box);
        const btn = box.querySelector('[data-bc-action="open"]');
        const sameIds = btn.dataset.bid === evilBid && btn.dataset.mid === evilMid && btn.dataset.pid === String(PID);
        const hasInline = !!box.querySelector('[onclick],[onchange]');
        btn.click();
        const st = { bid: blCalcState.bid, mid: blCalcState.mid };
        const host = box.querySelector('[data-bc-host]');
        const panelHtml = host.innerHTML;
        const sel = host.querySelector('[data-bc-action="building"]');
        const hasInlineAfter = !!host.querySelector('[onclick],[onchange]');
        const injected = !!host.querySelector('img[src="x"]');
        const meterSel = host.querySelector('[data-bc-action="meter"]');
        const meterSelBid = meterSel ? meterSel.dataset.bid : null;
        if (sel) {
          sel.value = evilBid;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        const st2 = { bid: blCalcState.bid, mid: blCalcState.mid };
        box.remove();
        return { sameIds, hasInline, st, hasInlineAfter, injected, meterSelBid, st2, pwned: window.__pwned, panelOpen: panelHtml.length > 100 };
      },
      { PID, evilBid: setup.evilBid, evilMid: setup.evilMid },
    );
    await page.waitForTimeout(300);
    eq(inj.sameIds, true, 'the entry button carries the exact ids in data- attributes');
    eq(inj.hasInline, false, 'the entry has no inline onclick or onchange');
    eq(inj.st.bid, setup.evilBid, 'a click reads the building id from dataset (plain text)');
    eq(inj.st.mid, setup.evilMid, 'a click reads the meter id from dataset (plain text)');
    eq(inj.hasInlineAfter, false, 'the panel has no inline onclick or onchange');
    eq(inj.injected, false, 'no element was injected through an id');
    eq(inj.st2.bid, setup.evilBid, 'a select change reads the id from the value');
    eq(await page.evaluate(() => window.__pwned), 0, 'no injected code ran');

    // 4b. stored record fields with HTML in them render as text (version, reason, code version, a month key)
    const stored = await page.evaluate(
      ({ PID, evilBid, evilMid }) => {
        const bad = '<img src=x onerror=window.__pwned=3>"' + "'";
        const m = getUDBldgs(PID).find((b) => b.id === evilBid).meters.find((x) => x.id === evilMid);
        const fz = getContractFrozenBaseline(m);
        const badMonth = '2025-13"><img src=x onerror=window.__pwned=4>';
        fz.version = bad;
        fz.codeVersion = bad;
        fz.reason = bad;
        fz.history[0].reason = bad;
        fz.history[0].version = bad;
        fz.months.push(badMonth);
        m.baseline.months.push(badMonth);
        blCalcState = { open: true, pid: PID, bid: evilBid, mid: evilMid, ym: null };
        const box = document.createElement('div');
        box.innerHTML = renderBaselineCalcPanel();
        document.body.appendChild(box);
        const res = {
          img: !!box.querySelector('img'),
          text: box.innerText.indexOf('<img src=x onerror=window.__pwned=3>') >= 0,
          flagged: /not a month/.test(box.innerText),
          badMonthShown: box.innerText.indexOf('2025-13') >= 0,
          pwned: window.__pwned,
        };
        box.remove();
        fz.months.pop();
        m.baseline.months.pop();
        return res;
      },
      { PID, evilBid: setup.evilBid, evilMid: setup.evilMid },
    );
    eq(stored.img, false, 'stored fields with <img onerror> create no element');
    eq(stored.text, true, 'stored fields with HTML show as text');
    eq(stored.flagged, true, 'a stored month that is not YYYY-MM is flagged');
    eq(stored.badMonthShown, false, 'a stored month that is not YYYY-MM is not shown');
    eq(stored.pwned, 0, 'no stored value ran code');

    // 5. screenshots (optional): the real page, the panel as an element picture
    if (OUT) {
      await page.evaluate(({ PID }) => { blCalcState.open = false; toggleProjDetailPanel(PID, 'baseline'); }, { PID });
      for (const vp of [{ width: 1920, height: 1080 }, { width: 1366, height: 768 }]) {
        await page.setViewportSize(vp);
        const tag = vp.width + 'x' + vp.height;
        await page.evaluate(({ PID }) => { blCalcState.open = false; const c = document.getElementById('pd-proj-panel-content-' + PID); if (!c || c.style.display === 'none') toggleProjDetailPanel(PID, 'baseline'); }, { PID });
        await page.waitForTimeout(800);
        const panelLoc = () => page.locator('#pd-proj-panel-content-' + PID + ' #blCalcPanel');
        // the panel is taller than the window: the window gets the height of the panel (same width), then the panel is pictured
        const fullShot = async (name) => {
          const h = await page.evaluate((id) => document.getElementById('blCalcPanel') ? document.querySelector('#pd-proj-panel-content-' + id + ' #blCalcPanel').scrollHeight : 0, PID);
          await page.setViewportSize({ width: vp.width, height: Math.min(8000, h + 400) });
          await page.waitForTimeout(300);
          await panelLoc().screenshot({ path: path.join(OUT, name) });
          await page.setViewportSize(vp);
        };
        await page.locator('#pd-proj-panel-content-' + PID + ' [data-bc-action="open"]').click();
        await page.waitForTimeout(500);
        await fullShot('2026-12-01-bcv-project-' + tag + '.png');
        await page.locator('#pd-proj-panel-content-' + PID + ' [data-bc-action="building"]').selectOption('bMain');
        await page.waitForTimeout(300);
        await page.locator('#pd-proj-panel-content-' + PID + ' [data-bc-action="meter"]').selectOption('mElec');
        await page.waitForTimeout(300);
        await page.locator('#pd-proj-panel-content-' + PID + ' [data-bc-action="month"]').selectOption('2026-07');
        await page.waitForTimeout(300);
        await fullShot('2026-12-01-bcv-electric-' + tag + '.png');
        await page.locator('#pd-proj-panel-content-' + PID + ' [data-bc-action="meter"]').selectOption('mGas');
        await page.waitForTimeout(300);
        await fullShot('2026-12-01-bcv-gas-' + tag + '.png');
        await page.locator('#pd-proj-panel-content-' + PID + ' [data-bc-action="meter"]').selectOption('mWater');
        await page.waitForTimeout(300);
        await fullShot('2026-12-01-bcv-water-' + tag + '.png');
      }
    }
  } finally {
    await ctx.close();
  }
  console.log(failures.length ? failures.join('\n') : '');
  console.log('baseline calculation view: ' + pass + ' passed, ' + failures.length + ' failed');
  process.exit(failures.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
