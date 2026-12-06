/**
 * test-save-keeps-values-calcs.js (backlog 191c5db9)
 *
 * The Solar calculator Save (solarSaveInputs) and the BAS calculator Save (bcSaveInputs, also run by the
 * Heating Source change) write ONLY what the user changed. Real app code in headless Chromium against the local
 * file; SYNTHETIC data only (no client data, no network).
 *
 *  E1 Solar: open with a stored solarCalc (a 0 override, ecaThreshold 0, empty cells), Save with no edit:
 *     p.solarCalc is identical, and no bill value the page only showed became an override.
 *  E2 change one override cell: only that cell changes (a changed scalar: only that scalar).
 *  E3 a stored 0 override shows 0 on open (not the bill value).
 *  E4 Solar results for unchanged inputs do not move after Save and re-open.
 *  F1 BAS: open with a stored basCalc (zeros included), Save with no edit: identical.
 *  F2 change Heating Source: only heatSrc changes (the page's "user touched" list gets heatSrc, nothing else).
 *  F3 change one number field: only it changes.
 *  F4 BAS results for unchanged inputs do not move.
 *  Rate card shows saved rates on re-open; live calc does not rewrite p.solarArrays; Save writes only changed array cells.
 *  First Save with nothing stored (Solar and BAS) stores the shown values once; later Saves only changed fields.
 *
 * Usage: set CH_TMP_ROOT to a scratch folder, then  node tools/test-save-keeps-values-calcs.js
 * To run the same checks against another calculators.js (for example the old one), set
 * CALC_JS_OVERRIDE=<path to that file>; the page then loads it in place of app/calculators.js.
 */
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
let pass = 0,
  fail = 0;
const ok = (c, m) => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL: ' + m);
  }
};

const { launchBrowser } = require('./launch-browser.js');
const SITE = 'file:///' + root.split(String.fromCharCode(92)).join('/') + '/energy-department.html';
const PID = 999781;

const SOLAR_STORED = {
  selectedMeter: '',
  arrayKw: 120,
  costPerWatt: 2.25,
  taxCredit: 0,
  netMeterMax: 150,
  interconnect: 'btm',
  minDemandKw: 0,
  billingKw: 0,
  savingsPct: 5,
  summerChange: '5/31',
  winterChange: '9/30',
  ecaThreshold: 0,
  rateScheduleName: '2LGSF',
  production: [900, 0, 1300, 1500, 1700, 1800, 1750, 1600, 1400, 1100, 800, 700],
  franchisePct: 0,
  franchiseFeeDecimal: 0.05263,
  custCharge: 99.5,
  facRate: 1.25,
  demandSum: 5.5,
  demandWin: 3.5,
  nmDemandSum: 9.8,
  nmDemandWin: 1.3,
  onPeakSum: 0.11,
  onPeakWin: 0.07,
  offPeakSum: 0.06,
  offPeakWin: 0.04,
  tier1Sum: 0.085,
  tier1Win: 0.045,
  tier2Sum: 0.053,
  tier2Win: 0.027,
  tier3Sum: 0.054,
  tier3Win: 0.023,
  overProdSum: 0.03,
  overProdWin: 0.03,
  renewPart: 0,
  newRenewPart: 0,
  ecaRate: 0.03,
  eerRate: 0,
  ptsRate: 0,
  tdcRate: 0,
  // Feb (index 1) saved override 0; March (index 2) saved 2222; the other months have no override (null).
  blOverrides: { kwh: [null, 0, 2222, null, null, null, null, null, null, null, null, null] },
};

// Synthetic electric meter with a bill in January to November (December has no bill: empty cells).
function syntheticBldgs() {
  const bills = [];
  for (let mi = 0; mi < 11; mi++) {
    const mm = String(mi + 1).padStart(2, '0');
    bills.push({ id: 'b' + mi, start: '2025-' + mm + '-10', kwh: 1000 + mi * 100, totalCost: 900 + mi * 10, billedKW: 40 + mi, facKW: 30 + mi });
  }
  return [{ id: 'bldgS', name: 'Synthetic Building', meters: [{ id: 'mS', type: 'electric', name: 'Meter', bills }] }];
}

const BAS_STORED = {
  sqft: 48000,
  heatSrc: 4,
  vrfPct: 0,
  coolEff: 0,
  afue: 0.92,
  elecCOP: 0,
  city: null, // set from the first listed city in the page
  exCoolOcc: 0,
  exCoolUnocc: 86,
  exHeatOcc: 71,
  exHeatUnocc: 0,
  exOAShutoff: 'no',
  exMfOn: 0,
  exMfOff: 23,
  exSatOn: 0,
  exSatOff: 0,
  exSunOn: 0,
  exSunOff: 0,
  newCoolOcc: 75,
  newCoolUnocc: 87,
  newHeatOcc: 68,
  newHeatUnocc: 55,
  newOAShutoff: 'yes',
  newMfOn: 7,
  newMfOff: 18,
  newSatOn: 0,
  newSatOff: 0,
  newSunOn: 0,
  newSunOff: 0,
  calCoolKwh: 0,
  calHeatKwh: 12345,
  calHeatGas: 0,
  peakStart: 13,
  peakEnd: 19,
  humRatioSP: 0,
  showRebate: false,
  weatherOverride: null,
  humidityOverride: null,
  __userTouched: ['sqft'],
};

(async () => {
  const context = await launchBrowser('calcsaves', { viewport: { width: 1600, height: 900 } });
  try {
    const page = await context.newPage();
    if (process.env.CALC_JS_OVERRIDE) {
      const body = fs.readFileSync(process.env.CALC_JS_OVERRIDE, 'utf8');
      await context.route(/\/app\/calculators\.js/, (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body }));
    }
    const seed = {
      en_projects: [{ id: PID, name: 'SYNTH CALC', client: 'Synth', customerId: 'cust_' + PID, status: 'active', scope: { buildingIds: [], meterExcludeIds: [] }, savingsData: { measures: [] }, solarArrays: [], solarCalc: {} }],
      en_customers: [{ id: 'cust_' + PID, name: 'Synth Customer' }],
      ch_settings: { showQuickStart: false },
      ch_theme: 'dark',
      ch_activeView: 'projects',
      ch_user: { name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false },
    };
    await context.addInitScript((d) => {
      if (!window.localStorage.getItem('__seeded')) {
        for (const k in d) window.localStorage.setItem(k, JSON.stringify(d[k]));
        window.localStorage.setItem('__seeded', '1');
      }
    }, seed);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(SITE);
    await page.waitForTimeout(2500);

    // ---------- SOLAR ----------
    const solarOpen = (stored, arrays) =>
      page.evaluate(
        ([pid, st, bldgs, arrs]) => {
          window.getUDBldgs = () => bldgs; // synthetic meter bills (Section A pre-fill source)
          let h = document.getElementById('ptab-savings');
          if (!h) {
            h = document.createElement('div');
            h.id = 'ptab-savings';
            document.body.appendChild(h);
          }
          const p = projects.find((x) => x.id === pid);
          p.solarCalc = JSON.parse(JSON.stringify(st));
          p.solarArrays = JSON.parse(JSON.stringify(arrs || []));
          _calcTemplateContext = { projId: pid, returnTo: 'ptab' };
          openSolarCalc(pid);
        },
        [PID, stored, syntheticBldgs(), arrays],
      );
    const solarState = () => page.evaluate((pid) => JSON.stringify(projects.find((x) => x.id === pid).solarCalc), PID).then(JSON.parse);
    const solarResults = async () => {
      await page.waitForTimeout(500);
      return page.evaluate(() => (document.getElementById('sc-summary')?.innerText || '') + '||' + (document.getElementById('sc-results')?.innerText || ''));
    };
    const cell = (key, mi) => page.evaluate(([k, i]) => document.querySelector('.sc-bl-' + k + '[data-mi="' + i + '"]').value, [key, mi]);

    await solarOpen(SOLAR_STORED);
    const before = await solarState();
    const resBefore = await solarResults();
    ok(resBefore.length > 40, 'solar results are on the page');
    // E3
    ok((await cell('kwh', 1)) === '0', 'E3 stored 0 override shows 0 (shows ' + (await cell('kwh', 1)) + ')');
    ok((await cell('kwh', 2)) === '2222', 'E3 stored 2222 override shows 2222');
    ok((await cell('kwh', 3)) === '1300', 'E3 month with no override shows the bill value 1300 (shows ' + (await cell('kwh', 3)) + ')');
    ok((await cell('kwh', 11)) === '', 'E3 month with no bill and no override is empty');
    // E1
    await page.evaluate((pid) => solarSaveInputs(pid), PID);
    const after = await solarState();
    ok(JSON.stringify(after) === JSON.stringify(before), 'E1 Save with no edit leaves p.solarCalc identical');
    ok(after.ecaThreshold === 0 && after.billingKw === 0 && after.taxCredit === 0 && after.minDemandKw === 0, 'E1 stored 0 values stay 0 (ecaThreshold, billingKw, taxCredit, minDemandKw)');
    ok(JSON.stringify(after.blOverrides) === JSON.stringify(before.blOverrides), 'E1 blOverrides identical');
    ok(Object.keys(after.blOverrides).join() === 'kwh', 'E1 no other column became an override (' + Object.keys(after.blOverrides).join() + ')');
    ok((after.blOverrides.kwh || []).filter((v) => v !== null && v !== undefined).length === 2, 'E1 only the 2 stored kWh overrides exist');
    // E4
    await solarOpen(after);
    ok((await solarResults()) === resBefore, 'E4 solar results are the same after Save and re-open');

    // E2: one override cell
    await solarOpen(SOLAR_STORED);
    await page.evaluate(() => {
      const i = document.querySelector('.sc-bl-kwh[data-mi="4"]');
      i.value = '4321';
      i.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.evaluate((pid) => solarSaveInputs(pid), PID);
    const e2 = await solarState();
    const expectE2 = JSON.parse(JSON.stringify(SOLAR_STORED));
    expectE2.blOverrides.kwh[4] = 4321;
    ok(JSON.stringify(e2) === JSON.stringify(expectE2), 'E2 only the changed override cell changed (kWh month 5 = 4321)');
    // E2b: one scalar
    await solarOpen(SOLAR_STORED);
    await page.evaluate(() => {
      const i = document.getElementById('sc-taxCredit');
      i.value = '26';
      i.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.evaluate((pid) => solarSaveInputs(pid), PID);
    const e2b = await solarState();
    const expectE2b = JSON.parse(JSON.stringify(SOLAR_STORED));
    expectE2b.taxCredit = 26;
    ok(JSON.stringify(e2b) === JSON.stringify(expectE2b), 'E2b only the changed scalar changed (taxCredit 26); ecaThreshold stays 0');
    // E2c: a user types a number into an empty cell: that cell, only that cell
    await solarOpen(SOLAR_STORED);
    await page.evaluate(() => {
      const i = document.querySelector('.sc-bl-billAmt[data-mi="11"]');
      i.value = '777';
      i.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.evaluate((pid) => solarSaveInputs(pid), PID);
    const e2c = await solarState();
    ok(Object.keys(e2c.blOverrides).sort().join() === 'billAmt,kwh' && e2c.blOverrides.billAmt[11] === 777, 'E2c typing in an empty cell stores only that cell');
    // First Save of a calculator with nothing stored: shown values are stored once (Add as Measure reads them),
    // and still no bill value becomes an override.
    await solarOpen({});
    await page.evaluate((pid) => solarSaveInputs(pid), PID);
    const first = await solarState();
    ok(first.arrayKw === 115 && first.costPerWatt === 2.5 && first.ecaThreshold === 18813.204, 'first Save with nothing stored takes the shown first-open values');
    ok(first.blOverrides === undefined, 'first Save stores no bill value as an override');

    // Rate card: the saved rates show on re-open; a changed rate round-trips; Save with no edit keeps them.
    await solarOpen(SOLAR_STORED);
    const rateVal = (id) => page.evaluate((i) => document.getElementById(i).value, id);
    ok((await rateVal('sc-custCharge')) === '99.5' && (await rateVal('sc-onPeakSum')) === '0.11' && (await rateVal('sc-facRate')) === '1.25', 'rate card shows the saved rates on open (custCharge ' + (await rateVal('sc-custCharge')) + ')');
    await page.evaluate(() => {
      const i = document.getElementById('sc-custCharge');
      i.value = '111.25';
      i.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.evaluate((pid) => solarSaveInputs(pid), PID);
    const rs = await solarState();
    ok(rs.custCharge === 111.25 && JSON.stringify({ ...rs, custCharge: 99.5 }) === JSON.stringify(SOLAR_STORED), 'a changed rate is stored, nothing else changes');
    await solarOpen(rs);
    ok((await rateVal('sc-custCharge')) === '111.25', 'the changed rate shows after re-open');
    await page.evaluate((pid) => solarSaveInputs(pid), PID);
    ok(JSON.stringify(await solarState()) === JSON.stringify(rs), 'Save with no edit keeps the changed rate');

    // Arrays: live calc does not rewrite p.solarArrays; Save with no edit keeps them; one changed array cell changes only that cell.
    const ARR = [{ id: 'saT', name: 'Array T', kw: 100, simKw: 0, source: 'manual', production: [900, 0, 1300, 1500, 1700, 1800, 1750, 1600, 1400, 1100, 800, 700] }];
    const arrState = () => page.evaluate((pid) => JSON.stringify(projects.find((x) => x.id === pid).solarArrays), PID);
    await solarOpen(SOLAR_STORED, ARR);
    await solarResults(); // live calc has run
    const a0 = await arrState();
    ok(a0 === JSON.stringify(ARR), 'live calc leaves p.solarArrays as stored (no capFactor added, simKw 0 kept)');
    await page.evaluate((pid) => solarSaveInputs(pid), PID);
    ok((await arrState()) === JSON.stringify(ARR), 'Save with no edit keeps p.solarArrays identical');
    await solarOpen(SOLAR_STORED, ARR);
    await page.evaluate(() => {
      const i = document.querySelector('.sc-arr-prod[data-ai="0"][data-mi="1"]');
      i.value = '555';
      i.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await solarResults();
    ok((await arrState()) === JSON.stringify(ARR), 'typing in an array cell does not change the stored arrays before Save');
    await page.evaluate((pid) => solarSaveInputs(pid), PID);
    const expArr = JSON.parse(JSON.stringify(ARR));
    expArr[0].production[1] = 555;
    ok((await arrState()) === JSON.stringify(expArr), 'Save writes only the changed array cell');

    // ---------- BAS ----------
    const basOpen = (stored) =>
      page.evaluate(
        ([pid, st]) => {
          let h = document.getElementById('ptab-savings');
          if (!h) {
            h = document.createElement('div');
            h.id = 'ptab-savings';
            document.body.appendChild(h);
          }
          const p = projects.find((x) => x.id === pid);
          p.basCalc = JSON.parse(JSON.stringify(st));
          if (p.basCalc.city == null) p.basCalc.city = BAS_CITIES[0].id;
          _calcTemplateContext = { projId: pid, returnTo: 'ptab' };
          openBASCalc(pid);
        },
        [PID, stored],
      );
    const basState = () => page.evaluate((pid) => JSON.stringify(projects.find((x) => x.id === pid).basCalc), PID).then(JSON.parse);
    const basResults = async () => {
      await page.waitForTimeout(700);
      return page.evaluate(() => (document.getElementById('bc-summary')?.innerText || '') + '||' + (document.getElementById('bc-results')?.innerText || ''));
    };
    const diffKeys = (a, b) => Object.keys({ ...a, ...b }).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));

    await basOpen(BAS_STORED);
    const bBefore = await basState();
    const bResBefore = await basResults();
    ok(bResBefore.length > 40, 'BAS results are on the page');
    await page.evaluate((pid) => bcSaveInputs(pid), PID);
    const bAfter = await basState();
    ok(diffKeys(bBefore, bAfter).length === 0, 'F1 Save with no edit leaves p.basCalc identical (changed: ' + diffKeys(bBefore, bAfter).join() + ')');
    ok(bAfter.coolEff === 0 && bAfter.calHeatGas === 0 && bAfter.humRatioSP === 0 && bAfter.exCoolOcc === 0 && bAfter.elecCOP === 0, 'F1 stored 0 values stay 0');
    await basOpen(bAfter);
    ok((await basResults()) === bResBefore, 'F4 BAS results are the same after Save and re-open');

    // F2 Heating Source change
    await basOpen(BAS_STORED);
    await page.evaluate(() => {
      const s = document.getElementById('bc-heatSrc');
      s.value = '3';
      s.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(500);
    const f2 = await basState();
    const f2d = diffKeys(bBefore, f2);
    ok(f2d.filter((k) => k !== '__userTouched').join() === 'heatSrc' && f2.heatSrc === 3, 'F2 Heating Source change writes only heatSrc (changed: ' + f2d.join() + ')');
    ok(JSON.stringify(f2.__userTouched) === JSON.stringify(['sqft', 'heatSrc']), 'F2 the user-touched list gets heatSrc only');

    // F3 one number field
    await basOpen(BAS_STORED);
    await page.evaluate(() => {
      const i = document.getElementById('bc-sqft');
      i.value = '51000';
      i.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.evaluate((pid) => bcSaveInputs(pid), PID);
    const f3 = await basState();
    ok(diffKeys(bBefore, f3).join() === 'sqft' && f3.sqft === 51000, 'F3 only the changed number field changed (changed: ' + diffKeys(bBefore, f3).join() + ')');
    // F3b: the user clears a stored number: stored 0
    await basOpen(BAS_STORED);
    await page.evaluate(() => {
      const i = document.getElementById('bc-calHeatKwh');
      i.value = '';
      i.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.evaluate((pid) => bcSaveInputs(pid), PID);
    const f3b = await basState();
    ok(diffKeys(bBefore, f3b).filter((k) => k !== '__userTouched').join() === 'calHeatKwh' && f3b.calHeatKwh === 0, 'F3b a cleared field is stored as 0, nothing else changes');
    // Nothing stored: the first Save stores what the page shows (so Add as Measure has sqft and city); a second Save with no edit changes nothing.
    await basOpen({});
    await page.evaluate((pid) => {
      projects.find((x) => x.id === pid).basCalc = {};
      bcSaveInputs(pid);
    }, PID);
    const none = await basState();
    ok(['sqft', 'heatSrc', 'city', 'exCoolOcc', 'newMfOff'].every((k) => none[k] !== undefined) && none.weatherOverride === undefined, 'first Save with nothing stored stores the shown values (keys: ' + Object.keys(none).length + ')');
    await page.evaluate((pid) => bcSaveInputs(pid), PID);
    ok(JSON.stringify(await basState()) === JSON.stringify(none), 'a second Save with no edit changes nothing');

    ok(errors.length === 0, 'no page errors: ' + errors.join(' | '));
  } finally {
    await context.close();
  }
  console.log('test-save-keeps-values-calcs: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
