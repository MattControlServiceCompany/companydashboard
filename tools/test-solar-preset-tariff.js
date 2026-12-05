/**
 * test-solar-preset-tariff.js
 * The solar calculator's default "2LGSF" rate preset must read its energy, demand and facilities rates
 * from the one published tariff table (PUBLISHED_ELECTRIC_RATES in computations/rates.js), not from a copy.
 *  1. Static: _scApplyPreset and _scBuildRateCard hold no numeric literal for those fields.
 *  2. Browser (headless, local copy): the rate inputs after a schedule change, and on first open,
 *     equal the table field by field. SYNTHETIC data only.
 * Usage: node tools/test-solar-preset-tariff.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL: ' + m); } };

const ratesSrc = fs.readFileSync(path.join(root, 'computations/rates.js'), 'utf8');
const sb = {};
vm.createContext(sb);
vm.runInContext(ratesSrc + '\nthis.__T = PUBLISHED_ELECTRIC_RATES;', sb);
const T = sb.__T['2LGSF'];
ok(T && T.onPkSu > 0, 'table has 2LGSF');

// preset field -> table field
const MAP = { onPeakSum: 'onPkSu', onPeakWin: 'onPkWi', offPeakSum: 'offPkSu', offPeakWin: 'offPkWi', demandSum: 'demSu', demandWin: 'demWi', facRate: 'facil' };

// 1. Static: no numeric literal for these fields in the 2LGSF preset or in the rate-card first-open defaults
const src = fs.readFileSync(path.join(root, 'app/calculators.js'), 'utf8');
const a = src.indexOf('function _scApplyPreset');
const preset2LGSF = src.slice(src.indexOf("'2LGSF': {", a), src.indexOf("'2MGAEW': {", a));
const bStart = src.indexOf('function _scBuildRateCard');
const rateCard = src.slice(bStart, src.indexOf('/* ── Preset applicator', bStart));
Object.keys(MAP).forEach((f) => {
  ok(!new RegExp('(^|[^A-Za-z])' + f + ': *[0-9]').test(preset2LGSF), '2LGSF preset has no numeric literal for ' + f);
  ok(rateCard.includes("pf('sc-" + f + "', defaultPreset." + f + ')'), 'rate card first-open value of ' + f + ' comes from the preset reader');
});
ok(preset2LGSF.includes("..." + "_scPublishedPresetFields('2LGSF')"), '2LGSF preset spreads the table reader');
ok(src.includes('PUBLISHED_ELECTRIC_RATES[code]'), 'reader uses PUBLISHED_ELECTRIC_RATES');

// 2. Browser
const { launchBrowser } = require('./launch-browser.js');
const SITE = 'file:///' + root.split(String.fromCharCode(92)).join('/') + '/energy-department.html';
const PID = 999778;
(async () => {
  const context = await launchBrowser('solarpreset', { viewport: { width: 1600, height: 900 } });
  try {
    const page = await context.newPage();
    const seed = {
      en_projects: [{ id: PID, name: 'SYNTH SOLAR', client: 'Synth', customerId: 'cust_' + PID, status: 'active', scope: { buildingIds: [], meterExcludeIds: [] }, savingsData: { measures: [] }, solarArrays: [], solarCalc: {} }],
      en_customers: [{ id: 'cust_' + PID, name: 'Synth Customer' }],
      ch_settings: { showQuickStart: false }, ch_theme: 'dark', ch_activeView: 'projects',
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
    const read = (switchAway) =>
      page.evaluate(([pid, away]) => {
        let h = document.getElementById('ptab-savings');
        if (!h) { h = document.createElement('div'); h.id = 'ptab-savings'; document.body.appendChild(h); }
        _calcTemplateContext = { projId: pid, returnTo: 'ptab' };
        openSolarCalc(pid);
        const sel = document.getElementById('sc-rateSchedule');
        if (away) {
          sel.value = '2MGAEW'; sel.dispatchEvent(new Event('change'));
          sel.value = '2LGSF'; sel.dispatchEvent(new Event('change'));
        }
        const out = { schedule: sel.value };
        ['onPeakSum', 'onPeakWin', 'offPeakSum', 'offPeakWin', 'demandSum', 'demandWin', 'facRate', 'custCharge'].forEach((f) => (out[f] = parseFloat(document.getElementById('sc-' + f).value)));
        return out;
      }, [PID, switchAway]);
    const first = await read(false);
    const switched = await read(true);
    // Corrected presets: each value equals its own verified source (source cell in the key comment)
    const readSched = (code) =>
      page.evaluate(([pid, c]) => {
        const sel = document.getElementById('sc-rateSchedule'); // the calculator is still open from the reads above
        sel.value = c; sel.dispatchEvent(new Event('change'));
        const out = {};
        ['custCharge', 'onPeakSum', 'onPeakWin', 'offPeakSum', 'offPeakWin', 'tier1Sum', 'tier1Win', 'franchisePct'].forEach((f) => (out[f] = parseFloat(document.getElementById('sc-' + f).value)));
        return out;
      }, [PID, code]);
    const SRC = {
      // LGS customer charge, docket 23-EKCE-775-RTS eff. 2023-12-21 (published-rates findings line 21)
      '2LGSF': { custCharge: 102.86 },
      // Solar Calc template 2026.03.27, tab 'LPW - 2MGAEW': T12, V12, T13, V13
      '2MGAEW': { onPeakSum: 0.10304, onPeakWin: 0.03723, offPeakSum: 0.05734, offPeakWin: 0.03266 },
      // tab 'LPW Array 2 - 2SGSE': T12, V12, T13, V13
      '2SGSE': { onPeakSum: 0.2879, onPeakWin: 0.08566, offPeakSum: 0.12139, offPeakWin: 0.05666 },
    };
    for (const code of Object.keys(SRC)) {
      const got = await readSched(code);
      Object.entries(SRC[code]).forEach(([f, v]) => ok(got[f] === v, code + ' ' + f + ' ' + got[f] + ' equals source ' + v));
    }
    const sg = await readSched('2SGSE');
    ok(sg.tier1Sum === 0.13675 && sg.tier1Win === 0.10884, '2SGSE solar tier 1 unchanged (tab T16, V16)');
    ok(first.schedule === '2LGSF', 'default schedule stays 2LGSF');
    ok(first.custCharge === 102.86, 'first open custCharge ' + first.custCharge + ' equals 102.86');
    Object.entries(MAP).forEach(([f, t]) => {
      ok(first[f] === T[t], 'first open ' + f + ' ' + first[f] + ' equals table ' + t + ' ' + T[t]);
      ok(switched[f] === T[t], 'after schedule change ' + f + ' ' + switched[f] + ' equals table ' + t + ' ' + T[t]);
    });
    ok(errors.length === 0, 'no page errors: ' + errors.join(' | '));
  } finally {
    await context.close();
  }
  console.log('test-solar-preset-tariff: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
