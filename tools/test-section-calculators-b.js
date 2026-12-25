// SECTION TEST S8 part b (backlog 191c5db9, map 12.2 row S8): Calc Templates catalog and the ECM calculators (launchCalcTemplate), Solar (solarSaveInputs,
// solarAddArray, solarAddAsMeasure, solarApplyToMeasure), BAS calculator (bcSaveInputs, weather and humidity CSV, bcAddAsMeasure, bcApplyToMeasure) + the
// real-data pass of Solar and BAS. Shared code: tools/section-s8-calculators-core.js (checks 1 to 5 are described there). Part a is test-section-calculators-a.js.
// Real headless Chromium, the real buttons and fields, SYNTHETIC data. The weather CSV is made here (no weather host is used).
// Already covered elsewhere and not repeated: test-solar-matches-workbook (Solar results = the workbook), test-solar-preset-tariff (rate card presets),
// test-save-keeps-values-calcs (Save logic on a vm-free page with direct calls), test-bas-calc-acceptance, test-bas-calc-heating-oa-net, test-bas-calc-measure-kw.
// This file drives the same actions through the real screen and checks the stored paths, the owners and the Energy Savings row.
'use strict';
const path = require('path');
const fs = require('fs');
const C = require('./section-s8-calculators-core.js');
const { check, note, act, L, showDiff, only, clean, usd0, near, openTab, dump, PB, LIB, MB } = C;

// Two files run this code so each stays under 150 s: test-section-calculators-b.js (ECM templates), -c.js (Solar, BAS) and -d.js (the real-data pass of Solar, BAS and one ECM calculator).
const GROUP = process.env.CH_S8B_GROUP || 'ecm';
const PI = 1; // index of project B in en_projects
const MP = '[' + PI + '].savingsData.measures';
const DEFS = [8995, 9972, 12436, 13663, 17115, 17595, 17494, 16258, 14113, 12341, 9096, 7063]; // the Solar page's default production (workbook), kWh

const sumArr = (a) => a.reduce((s, v) => s + v, 0);
async function openCatalog(S, pid, fromMeasure) {
  await openTab(S, pid, 'savings');
  if (fromMeasure) await S.page.click('button[onclick^="openCalcForMeasure(' + pid + ",'" + fromMeasure + "'\"]");
  else await L(S, 'button:has-text("Calculation Templates")').click();
  await S.page.waitForTimeout(400);
}
async function launch(S, tid) {
  await S.page.click('button.card[onclick*="launchCalcTemplate(\'' + tid + '\'"]');
  await S.page.waitForTimeout(900);
}
const backToSavings = async (S) => { await L(S, 'button:has-text("Back to Savings")').click(); await S.page.waitForTimeout(500); };
const saveBtn = (S, fnName) => L(S, 'button[onclick^="' + fnName + '"]');
const setField = async (S, sel, v) => { await S.page.fill(sel, String(v)); await S.page.press(sel, 'Tab'); await S.page.waitForTimeout(250); };

// ---- page side owners
function measureOwnersInPage(a) {
  const sd = getProjSavingsData(a.pid);
  const m = sd.measures.find((x) => x.id === a.mid);
  const own = msrAnnualSavings(a.pid, m);
  const calc = calcMeasureDollars(m, measureRatesNow(a.pid, m)).total;
  const cell = document.getElementById('sv-pg-total-' + a.mid);
  const sel = sd.measures.filter((x) => x.selected !== false);
  const foot = document.querySelector('#ptab-savings .sv-foot-total');
  return { own, calc, stored: m.totalDollar, row: cell ? cell.textContent.trim() : null, foot: foot ? foot.textContent.trim() : null, total: projMatrixSavings(a.pid, sel).total, m: JSON.parse(JSON.stringify(m)) };
}
function solarOwnersInPage(pid) {
  const p = projects.find((x) => x.id === pid);
  const sc = p.solarCalc || {};
  const kw = solarCostSizeKw(sc.arrayKw, sc.interconnect, sc.netMeterMax);
  return { kwh: solarMeasureKwh(p, sc), lines: JSON.parse(JSON.stringify(solarCostLines(kw, sc.costPerWatt, sc.taxCredit))), sc: JSON.parse(JSON.stringify(sc)) };
}
function solarScreenInPage() {
  const t = (document.getElementById('sc-summary') || {}).innerText || '';
  const g = (re) => { const m = re.exec(t); return m ? m[1] : null; };
  const gv = (id) => parseFloat((document.getElementById(id) || {}).value) || 0;
  const cost = measureCostTotals({ costLines: solarCostLines(solarCostSizeKw(gv('sc-arrayKw'), document.getElementById('sc-interconnect').value === 'btm' ? 'btm' : 'nm', gv('sc-netMeterMax')), gv('sc-costPerWatt'), gv('sc-taxCredit')) }, 0);
  return { sysCost: g(/SYSTEM COST\s*\n\s*(\$[\d,]+)/), credit: g(/TAX CREDIT\s*\n\s*(\$[\d,]+)/), after: g(/AFTER CREDIT\s*\n\s*(\$[\d,]+)/), exp: { sys: '$' + Math.round(cost.gross).toLocaleString(), credit: '$' + Math.round(cost.incentive).toLocaleString(), after: '$' + Math.round(cost.gross - cost.incentive).toLocaleString() }, prodTotal: (document.getElementById('sc-prod-total') || {}).textContent, text: t.length };
}
function basOwnersInPage(pid) {
  const p = projects.find((x) => x.id === pid);
  const r = p._bcResults;
  if (!r) return null;
  const arr = _bcMeasureArrays(r);
  return { arr, annKwh: r.annTotalKwh, kpi: (document.getElementById('bc-kpi-kwh') || {}).textContent, kpiGas: (document.getElementById('bc-kpi-gas') || {}).textContent, annGas: r.annHeatGasSav, kwSum: arr.kw.reduce((s, v) => s + v, 0) };
}

// ================================================================ ECM templates (Calc Templates catalog)
async function ecmRun(S) {
  const page = S.page;
  console.log('[S8b] Calc Templates and the ECM calculators (project B, building with electric bills)');
  await C.fresh(S, C.prepBackup());
  S.errors.length = 0; S.pageErrors.length = 0;
  await S.takeWrites();
  await openCatalog(S, PB);
  const w = await S.takeWrites();
  check(w.data.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, '1 LOAD Calc Templates: opening the catalog writes nothing, no error (' + w.data.map((x) => x.k).join(',') + S.errors.concat(S.pageErrors).join('|') + ')');
  const ids = await page.evaluate(() => Object.keys(ECM_TEMPLATES));
  const cards = await page.evaluate(() => [...document.querySelectorAll('button.card[onclick*="launchCalcTemplate"]')].map((b) => /launchCalcTemplate\('([^']+)'/.exec(b.getAttribute('onclick'))[1]));
  check(cards.length === ids.length && ids.every((i) => cards.includes(i)) && ids.includes('solar') && ids.includes('bas'), '2 NUMBERS the catalog shows ' + cards.length + ' cards = the ' + ids.length + ' ECM_TEMPLATES entries (the owner list), solar and bas included');
  let firstBuilds = null;
  let nCalc = 0, nValueOk = 0;
  for (const tid of ids.filter((i) => i !== 'solar' && i !== 'bas')) {
    const pre = await S.takeWrites();
    S.errors.length = 0; S.pageErrors.length = 0;
    await launch(S, tid);
    await page.selectOption('#ecm-bldg-select', LIB);
    await page.waitForTimeout(400);
    await page.click('#ecm-calc-btn');
    await page.waitForTimeout(300);
    const r = await page.evaluate(({ tid, pid, bid }) => {
      const t = ECM_TEMPLATES[tid];
      const inputs = {};
      t.inputs.forEach((inp) => {
        if (inp.type === 'fan_units' || inp.type === 'fan_confirm') return;
        const el = document.getElementById('ecm-inp-' + inp.id);
        if (el) inputs[inp.id] = inp.type === 'number' ? parseFloat(el.value) : el.value;
      });
      const num = (s) => parseFloat(String(s).replace(/,/g, ''));
      const res = calculateEcm(tid, inputs, { projId: pid, buildingId: bid });
      const shown = {};
      document.querySelectorAll('#ecm-results-table-wrap tr.ecm-result-row').forEach((tr, i) => { shown[t.outputs[i].id] = tr.children[1].textContent.trim(); });
      const bad = [];
      t.outputs.forEach((o2) => { const v = res[o2.id]; if (typeof v === 'number') { if (!(Math.abs(num(shown[o2.id]) - v) <= 0.0006 + Math.abs(v) * 1e-9)) bad.push(o2.id + ' ' + shown[o2.id] + ' vs ' + v); } else if (v != null && String(shown[o2.id]) !== String(v)) bad.push(o2.id + ' ' + shown[o2.id] + ' vs ' + v); });
      const built = ecmBuildMeasure(pid, bid, tid, inputs, res);
      const valEl = document.getElementById('ecm-savings-value');
      let valueOk = null;
      if (built.ok) { const d = ecmMeasureDollars(pid, built.measure); valueOk = valEl && valEl.textContent.trim() === (d > 0 ? '$' + Math.round(d).toLocaleString() + ' per year' : 'No baseline bill rates yet'); }
      const addBtn = document.getElementById('ecm-add-measure-btn');
      return { rows: Object.keys(shown).length, nOut: t.outputs.length, bad, builtOk: built.ok, valueOk, addEnabled: !!addBtn && !addBtn.disabled, title: (document.querySelector('#ecm-calc-form-wrap h2') || {}).textContent };
    }, { tid, pid: PB, bid: LIB });
    const wr = await S.takeWrites();
    nCalc++;
    if (r.valueOk !== false) nValueOk++;
    check(r.rows === r.nOut && r.bad.length === 0 && wr.data.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0 && r.valueOk !== false, '2 NUMBERS template ' + tid + ': ' + r.nOut + ' result rows = owner calculateEcm' + (r.builtOk ? ', Savings value = ecmMeasureDollars' : ', no measure can be built (' + (r.addEnabled ? '' : 'Add disabled') + ')') + '; Calculate writes nothing' + (r.bad.length ? ' [' + r.bad.slice(0, 2).join('; ') + ']' : '') + (wr.data.length ? ' [wrote ' + wr.data.map((x) => x.k).join(',') + ']' : '') + (S.errors.concat(S.pageErrors).length ? ' [' + S.errors.concat(S.pageErrors)[0] + ']' : ''));
    if (r.builtOk && r.addEnabled && !firstBuilds) firstBuilds = tid;
    if (tid !== firstBuilds) { await page.click('#ecm-back-btn'); await page.waitForTimeout(250); }
    else break; // stay on this template for the Save / Add actions below
  }
  check(!!firstBuilds, '1 LOAD at least one template builds a measure for the synthetic building (' + firstBuilds + ')');
  // remaining templates (after the first that builds): open, Calculate, same checks
  const rest = ids.filter((i) => i !== 'solar' && i !== 'bas');
  const doneBefore = rest.indexOf(firstBuilds);
  // ---- Save to Project (stores p.ecms), then Add as Savings Measure, on firstBuilds
  const notes = 'S8 note';
  await page.fill('#ecm-save-notes', notes);
  let r = await act(S, () => page.click('#ecm-save-to-proj-btn'));
  let bad = only(r.diff, 'en_projects', (p) => new RegExp('^\\[' + PI + '\\]\\.ecms(\\[0\\].*)?$').test(p));
  check(!bad && r.errs.length === 0, '4 ONE EDIT Save to Project stores one record in en_projects[' + PI + '].ecms (' + (bad || showDiff(r.diff)) + ')');
  let st = await dump(S);
  const rec = st.en_projects[PI].ecms;
  check(rec.length === 1 && rec[0].templateId === firstBuilds && rec[0].buildingId === LIB && rec[0].notes === notes && rec[0].outputs && Object.keys(rec[0].inputs).length > 0, '4 ONE EDIT the record holds the template ' + firstBuilds + ', the building, the note and ' + Object.keys(rec[0].inputs).length + ' inputs');
  const ownerOut = await page.evaluate(({ tid, pid, bid, o }) => { const res = calculateEcm(tid, Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.value])), { projId: pid, buildingId: bid }); return JSON.stringify(res) === JSON.stringify(JSON.parse(JSON.stringify(res))) ? res : null; }, { tid: firstBuilds, pid: PB, bid: LIB, o: rec[0].inputs });
  check(ownerOut && JSON.stringify(rec[0].outputs) === JSON.stringify(JSON.parse(JSON.stringify(ownerOut))), '2 NUMBERS the stored outputs equal calculateEcm run again on the stored inputs');
  // second Save to Project replaces the record of the same template and building (no second record)
  await sleep2(page);
  r = await act(S, async () => { await page.evaluate(() => { const b = document.getElementById('ecm-save-to-proj-btn'); b.disabled = false; b.click(); }); });
  st = await dump(S);
  check(st.en_projects[PI].ecms.length === 1 && !only(r.diff, 'en_projects', (p) => /^\[1\]\.ecms\[0\]\.(id|savedAt)$/.test(p)), '3 NO-EDIT a second Save to Project replaces the record: still one record, only its id and savedAt differ (' + showDiff(r.diff) + ')');
  // Add as Savings Measure
  const before = st.en_projects[PI].savingsData.measures;
  r = await act(S, () => page.click('#ecm-add-measure-btn'), 900);
  const bad2 = r.diff.filter((x) => clean(x.key) !== 'en_projects').map((x) => clean(x.key)).join(',');
  const stA = await dump(S);
  const after = stA.en_projects[PI].savingsData.measures;
  check(!bad2 && after.length === before.length + 1 && JSON.stringify(after.slice(0, before.length).map((m) => m.id)) === JSON.stringify(before.map((m) => m.id)), '4 ONE EDIT Add as Savings Measure appends one measure (' + before.length + ' -> ' + after.length + ') and writes only en_projects ' + bad2);
  const nm = after[after.length - 1];
  const paths = r.diff.flatMap((x) => x.paths.map(stripVal2));
  const touchedOld = paths.filter((p) => new RegExp('^\\[1\\]\\.savingsData\\.measures\\[[0-2]\\]').test(p));
  check(nm.source === 'ecm_' + firstBuilds && nm.bldgId === LIB && nm.msrNum === '4', '4 ONE EDIT the new measure has source ecm_' + firstBuilds + ', the chosen building and number 4');
  note('Add as Savings Measure also re-runs the matrix price (_svRecalcFrom): paths of the three older measures that changed: ' + (touchedOld.length ? touchedOld.slice(0, 4).join('; ') : 'none') + ' (owner-rate follow paths are not listed by the library)');
  const mo = await page.evaluate(measureOwnersInPage, { pid: PB, mid: nm.id }).catch(() => null);
  await openTab(S, PB, 'savings');
  const mo2 = await page.evaluate(measureOwnersInPage, { pid: PB, mid: nm.id });
  check(mo2.row === usd0(mo2.own) && near(mo2.own, mo2.calc, 0.005) && mo2.foot === usd0(mo2.total), '2 NUMBERS Energy Savings row of the new measure ' + mo2.row + ' = owner msrAnnualSavings ' + usd0(mo2.own) + ' = calcMeasureDollars ' + mo2.calc.toFixed(2) + '; footer ' + mo2.foot + ' = projMatrixSavings ' + usd0(mo2.total));
  await S.reload();
  st = await dump(S);
  check(st.en_projects[PI].ecms.length === 1 && st.en_projects[PI].savingsData.measures.length === 4, '5 RELOAD the saved record and the new measure are still stored');
  // the remaining templates (the loop stopped at the first that builds)
  let n2 = 0;
  for (const tid of rest.slice(doneBefore + 1)) {
    await openCatalog(S, PB);
    S.errors.length = 0; S.pageErrors.length = 0;
    await launch(S, tid);
    await page.selectOption('#ecm-bldg-select', LIB);
    await page.waitForTimeout(300);
    await S.takeWrites();
    await page.click('#ecm-calc-btn');
    await page.waitForTimeout(250);
    const wr = await S.takeWrites();
    const okShown = await page.evaluate(({ tid }) => { const t = ECM_TEMPLATES[tid]; return document.querySelectorAll('#ecm-results-table-wrap tr.ecm-result-row').length === t.outputs.length; }, { tid });
    n2++;
    check(okShown && wr.data.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, '1 LOAD template ' + tid + ': Calculate shows all result rows and writes nothing' + (S.errors.concat(S.pageErrors).length ? ' [' + S.errors.concat(S.pageErrors)[0] + ']' : ''));
  }
  note('ECM templates driven: ' + (nCalc + n2) + ' of ' + rest.length + ' (the 15 ECM calculators); Solar and BAS are in their own groups');
}
const sleep2 = (page) => page.waitForTimeout(20);
const stripVal2 = (p) => String(p).replace(/: .*$/, '');

// ================================================================ Solar
async function solarRun(S) {
  const page = S.page;
  console.log('[S8b] Solar calculator (project B)');
  await C.fresh(S, C.prepBackup());
  S.errors.length = 0; S.pageErrors.length = 0;
  await S.takeWrites();
  await openCatalog(S, PB);
  await launch(S, 'solar');
  const w = await S.takeWrites();
  check(w.data.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, '1 LOAD Solar opens with nothing stored: no write, no error (' + w.data.map((x) => x.k).join(',') + ')');
  check((await C.paneProblems(S)).length === 0, '1 LOAD Solar: no error text on the page');
  let sc = await page.evaluate(solarScreenInPage);
  check(sc.sysCost === sc.exp.sys && sc.credit === sc.exp.credit && sc.after === sc.exp.after, '2 NUMBERS Solar System cost ' + sc.sysCost + ', Tax credit ' + sc.credit + ', After credit ' + sc.after + ' = owner solarCostLines + measureCostTotals ' + JSON.stringify(sc.exp));
  check(sc.prodTotal === sumArr(DEFS).toLocaleString(), '2 NUMBERS Solar annual production ' + sc.prodTotal + ' = the sum of the default monthly row ' + sumArr(DEFS).toLocaleString());
  check((await page.evaluate(() => document.querySelectorAll('.sc-bl-kwh').length)) === 12, '1 LOAD the baseline table has 12 month rows');
  const baseKwh = await page.evaluate(() => [...document.querySelectorAll('.sc-bl-kwh')].map((e) => e.value).join(','));
  const ownerBase = await page.evaluate((id) => _solarGetBaselineBills(projects.find((x) => x.id === id), '').kwh.map((v) => String(v)).join(','), PB);
  const seedKwh = (() => { const m = C.seed.buildBackup()['en_utility_' + C.seed.CUST.B].buildings[0].meters[0]; return m.bills.filter((b) => b.start < '2026').map((b) => b.kwh); })();
  check(baseKwh === ownerBase, '2 NUMBERS baseline kWh column ' + baseKwh.slice(0, 40) + '... = owner _solarGetBaselineBills (which month a bill belongs to is billMonth, the one month rule)');
  const baseArr = baseKwh.split(',').map(Number);

  // 3 NO-EDIT: first Save stores the shown values once
  let r = await act(S, () => saveBtn(S, 'solarSaveInputs').click());
  let bad = only(r.diff, 'en_projects', (p) => p === '[1].solarCalc');
  check(!bad && r.errs.length === 0, '3 NO-EDIT first Save (nothing stored): only en_projects[1].solarCalc is added (' + (bad || showDiff(r.diff)) + ')');
  let stt = await dump(S);
  let scs = stt.en_projects[PI].solarCalc;
  check(scs.arrayKw === 115 && scs.costPerWatt === 2.5 && scs.taxCredit === 30 && scs.netMeterMax === 150 && scs.interconnect === 'nm' && scs.blOverrides === undefined && JSON.stringify(scs.production) === JSON.stringify(DEFS), '3 NO-EDIT the stored first-open values are the shown ones (115 kW, $2.5/W, 30 percent credit, net metering, default production); no bill value became an override');
  r = await act(S, () => saveBtn(S, 'solarSaveInputs').click());
  check(r.diff.length === 0 && r.errs.length === 0, '3 NO-EDIT second Save with no edit: the stored data is unchanged (' + showDiff(r.diff) + ')');
  // 4 ONE EDIT
  await setField(S, '#sc-taxCredit', '26');
  r = await act(S, () => saveBtn(S, 'solarSaveInputs').click());
  bad = only(r.diff, 'en_projects', (p) => p === '[1].solarCalc.taxCredit');
  check(!bad, '4 ONE EDIT tax credit 26: exactly en_projects[1].solarCalc.taxCredit changes (' + (bad || showDiff(r.diff)) + ')');
  await setField(S, '.sc-bl-kwh[data-mi="3"]', '5000');
  r = await act(S, () => saveBtn(S, 'solarSaveInputs').click());
  bad = only(r.diff, 'en_projects', (p) => p === '[1].solarCalc.blOverrides');
  check(!bad, '4 ONE EDIT one baseline kWh cell typed: exactly en_projects[1].solarCalc.blOverrides is added (' + (bad || showDiff(r.diff)) + ')');
  stt = await dump(S);
  check(JSON.stringify(stt.en_projects[PI].solarCalc.blOverrides) === JSON.stringify({ kwh: [null, null, null, 5000] }), '4 ONE EDIT the override holds only that cell (' + JSON.stringify(stt.en_projects[PI].solarCalc.blOverrides) + ')');
  await setField(S, '.sc-bl-kwh[data-mi="5"]', '6000');
  r = await act(S, () => saveBtn(S, 'solarSaveInputs').click());
  bad = only(r.diff, 'en_projects', (p) => /^\[1\]\.solarCalc\.blOverrides\.kwh\[\d+\]$/.test(p));
  check(!bad, '4 ONE EDIT a second cell: only blOverrides.kwh cells change (' + (bad || showDiff(r.diff)) + ')');
  // rate card: one rate
  await setField(S, '#sc-custCharge', '111.25');
  r = await act(S, () => saveBtn(S, 'solarSaveInputs').click());
  bad = only(r.diff, 'en_projects', (p) => p === '[1].solarCalc.custCharge');
  check(!bad, '4 ONE EDIT rate card customer charge 111.25: exactly solarCalc.custCharge (' + (bad || showDiff(r.diff)) + ')');
  // 5 RELOAD
  await S.reload();
  await openCatalog(S, PB);
  await launch(S, 'solar');
  const rl = await page.evaluate(() => ({ tax: document.getElementById('sc-taxCredit').value, c3: document.querySelector('.sc-bl-kwh[data-mi="3"]').value, c5: document.querySelector('.sc-bl-kwh[data-mi="5"]').value, c4: document.querySelector('.sc-bl-kwh[data-mi="4"]').value, cc: document.getElementById('sc-custCharge').value }));
  check(rl.tax === '26' && rl.c3 === '5000' && rl.c5 === '6000' && rl.c4 !== '' && rl.cc === '111.25', '5 RELOAD the page shows tax credit 26, kWh cells 5000 and 6000, customer charge 111.25 (' + JSON.stringify(rl) + ')');
  // derived numbers follow the typed cell
  const totKwh = await page.evaluate(() => document.getElementById('sc-bl-tot-kwh').textContent.trim());
  check(totKwh === (sumArr(baseArr) - baseArr[3] - baseArr[5] + 5000 + 6000).toLocaleString(), '2 NUMBERS baseline kWh total ' + totKwh + ' = the 12 bills with the two typed cells');
  // arrays: add, edit kW, edit one production cell
  r = await act(S, () => L(S, 'button:has-text("+ Add Array")').click(), 700);
  bad = only(r.diff, 'en_projects', (p) => p === '[1].solarArrays');
  check(!bad, '4 ONE EDIT + Add Array: exactly en_projects[1].solarArrays is added (' + (bad || showDiff(r.diff)) + ')');
  stt = await dump(S);
  check(stt.en_projects[PI].solarArrays.length === 1 && stt.en_projects[PI].solarArrays[0].kw === 115 && stt.en_projects[PI].solarArrays[0].simKw === 115 && JSON.stringify(stt.en_projects[PI].solarArrays[0].production) === JSON.stringify(DEFS), '4 ONE EDIT the new array is 115 kW with the default production, simulated size 115 kW');
  await setField(S, '.sc-arr-kw[data-ai="0"]', '50');
  r = await act(S, () => saveBtn(S, 'solarSaveInputs').click());
  bad = only(r.diff, 'en_projects', (p) => p === '[1].solarArrays[0].kw');
  check(!bad, '4 ONE EDIT array size 50 kW: exactly solarArrays[0].kw (' + (bad || showDiff(r.diff)) + ')');
  await setField(S, '.sc-arr-prod[data-ai="0"][data-mi="2"]', '1000');
  r = await act(S, () => saveBtn(S, 'solarSaveInputs').click());
  bad = only(r.diff, 'en_projects', (p) => p === '[1].solarArrays[0].production[2]');
  check(!bad, '4 ONE EDIT one production cell: exactly solarArrays[0].production[2] (' + (bad || showDiff(r.diff)) + ')');
  const sh = await page.evaluate((pid) => { const p = projects.find((x) => x.id === pid); const t = document.querySelector('.sc-arr-scaledtotal[data-ai="0"]').textContent.replace(/,/g, ''); return { shown: +t, owner: Math.round(solarArrayScaledProduction(p.solarArrays[0]).reduce((s2, v) => s2 + Math.round(v), 0)), sum: solarMonthlyProduction(p).reduce((s2, v) => s2 + Math.round(v), 0) }; }, PB);
  check(Math.abs(sh.shown - sh.owner) <= 12 && Math.abs(sh.shown - sh.sum) <= 12, '2 NUMBERS array Scaled kWh total ' + sh.shown + ' = owner solarArrayScaledProduction ' + sh.owner + ' and solarMonthlyProduction ' + sh.sum + ' (within monthly rounding)');
  // Add as New Measure
  const msrBefore = (await dump(S)).en_projects[PI].savingsData.measures;
  r = await act(S, () => saveBtn(S, 'solarAddAsMeasure').click(), 1000);
  bad = only(r.diff, 'en_projects', (p) => /^\[1\]\.savingsData\.measures\[3\]/.test(p));
  check(!bad && r.errs.length === 0, '4 ONE EDIT Add as New Measure appends only measure 4 (' + (bad || showDiff(r.diff)) + ')');
  stt = await dump(S);
  const nm = stt.en_projects[PI].savingsData.measures[3];
  const ow = await page.evaluate(solarOwnersInPage, PB);
  check(JSON.stringify(nm.kwh) === JSON.stringify(ow.kwh) && JSON.stringify(nm.costLines.map((l) => [l.kind, l.amount, l.label])) === JSON.stringify(ow.lines.map((l) => [l.kind, l.amount, l.label])) && nm.source === 'solar', '2 NUMBERS the new measure kWh ' + sumArr(nm.kwh).toLocaleString() + ' and its ' + nm.costLines.length + ' cost lines = owner solarMeasureKwh and solarCostLines');
  check(near(nm.costLines[0].amount, 115 * 1000 * 2.5, 0.001) && near(nm.costLines[1].amount, 115 * 1000 * 2.5 * 0.26, 0.001), '2 NUMBERS system cost line $' + nm.costLines[0].amount + ' = stored Total Array Size 115 kW x 1000 x $2.5/W; credit line $' + nm.costLines[1].amount + ' = 26 percent of it (stored tax credit)');
  note('S8-O1 observation: the cost lines use the Total Array Size field (115 kW) while the kWh use the arrays (50 kW, ' + sumArr(nm.kwh).toLocaleString() + ' kWh); the field and the arrays are separate inputs, so a user can price a different size than the production row. Reported, not changed.');
  const mo = await page.evaluate(measureOwnersInPage, { pid: PB, mid: nm.id });
  check(mo.row === usd0(mo.own) && near(mo.own, mo.calc, 0.005) && mo.foot === usd0(mo.total), '2 NUMBERS Energy Savings row of the Solar measure ' + mo.row + ' = owner msrAnnualSavings ' + usd0(mo.own) + ' (calcMeasureDollars ' + mo.calc.toFixed(2) + '); footer ' + mo.foot + ' = projMatrixSavings ' + usd0(mo.total));
  // Apply to Measure (measure 2)
  const preApply = await dump(S);
  await openCatalog(S, PB, MB[1]);
  await launch(S, 'solar');
  r = await act(S, () => L(S, 'button:has-text("Apply to Measure #2")').click(), 900);
  const p2 = '[1].savingsData.measures[1]';
  bad = only(r.diff, 'en_projects', (p) => p.startsWith(p2 + '.'));
  check(!bad && r.errs.length === 0, '4 ONE EDIT Apply to Measure #2 changes only measure 2 (' + (bad || showDiff(r.diff)) + ')');
  const mo2 = await page.evaluate(measureOwnersInPage, { pid: PB, mid: MB[1] });
  const ow2 = await page.evaluate(solarOwnersInPage, PB);
  check(JSON.stringify(mo2.m.kwh) === JSON.stringify(ow2.kwh) && mo2.m.source === 'solar' && near(mo2.m.totalDollar, mo2.calc, 0.005) && mo2.m.desc === 'Synth measure 2' && mo2.m.kw.join() === preApply.en_projects[PI].savingsData.measures[1].kw.join(), '2 NUMBERS measure 2 kWh = owner solarMeasureKwh, saved dollars ' + mo2.m.totalDollar + ' = owner calcMeasureDollars ' + mo2.calc.toFixed(2) + '; description and kW kept');
  await openTab(S, PB, 'savings');
  const mo3 = await page.evaluate(measureOwnersInPage, { pid: PB, mid: MB[1] });
  check(mo3.row === usd0(mo3.own), '2 NUMBERS Energy Savings row of measure 2 ' + mo3.row + ' = owner msrAnnualSavings ' + usd0(mo3.own));

  // S8-D1 (fixed): a stored 0 in Tax Credit, Array Cost ($/W) or Net Metering Max shows as 0 and the page prices from it (it showed 30 / 2.5 / 150 before).
  await openCatalog(S, PB);
  await launch(S, 'solar');
  await setField(S, '#sc-taxCredit', '0');
  await setField(S, '#sc-netMeterMax', '0');
  await act(S, () => saveBtn(S, 'solarSaveInputs').click());
  const stored0 = (await dump(S)).en_projects[PI].solarCalc;
  await openCatalog(S, PB);
  await launch(S, 'solar');
  const shown0 = await page.evaluate(() => ({ tax: document.getElementById('sc-taxCredit').value, nm: document.getElementById('sc-netMeterMax').value }));
  const credit0 = await page.evaluate(solarScreenInPage);
  const own0 = await page.evaluate(solarOwnersInPage, PB);
  check(stored0.taxCredit === 0 && stored0.netMeterMax === 0 && shown0.tax === '0' && shown0.nm === '0', '2 NUMBERS stored Tax Credit 0 and Net Metering Max 0 show as 0 and 0 (' + JSON.stringify(shown0) + ')');
  check(credit0.credit === '$0' && credit0.credit === credit0.exp.credit && !own0.lines.some((l) => l.kind === 'incentive'), '2 NUMBERS with a stored Tax Credit of 0 the page shows Tax credit ' + credit0.credit + ' = owner solarCostLines + measureCostTotals (' + credit0.exp.credit + '); the owner builds no incentive line (' + own0.lines.length + ' line)');
  const baseDollars0 = await page.evaluate((pid) => { const p = projects.find((x) => x.id === pid); return solarCostSizeKw(p.solarCalc.arrayKw, p.solarCalc.interconnect, p.solarCalc.netMeterMax); }, PB);
  check(baseDollars0 === 115, '2 NUMBERS Net Metering Max 0 means no limit: the priced size is the whole array ' + baseDollars0 + ' kW (owner solarCostSizeKw)');
  check(S.errors.length === 0 && S.pageErrors.length === 0, '1 LOAD no console or page error in the Solar run (' + S.errors.concat(S.pageErrors).slice(0, 2).join(' | ') + ')');
}

// ================================================================ BAS calculator
function weatherCsv(bins) {
  const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const lines = ['label,tempMid,x,month,' + Array.from({ length: 24 }, (_, h) => 'h' + h).join(',')];
  mo.forEach((m, mi) => bins.forEach((b, bi) => lines.push(['bin', b, '', m].concat(Array.from({ length: 24 }, (_, h) => ((mi * 7 + bi * 3 + h) % 5))).join(','))));
  return lines.join('\n');
}
async function basRun(S) {
  const page = S.page;
  console.log('[S8b] BAS calculator (project B; weather CSV made here)');
  await C.fresh(S, C.prepBackup());
  S.errors.length = 0; S.pageErrors.length = 0;
  await S.takeWrites();
  await openCatalog(S, PB);
  await launch(S, 'bas');
  const w = await S.takeWrites();
  check(w.data.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, '1 LOAD BAS opens with nothing stored: no write, no error (' + w.data.map((x) => x.k).join(',') + ')');
  check((await C.paneProblems(S)).length === 0, '1 LOAD BAS: no error text on the page');
  await page.waitForTimeout(600);
  const o0 = await page.evaluate(basOwnersInPage, PB);
  const noSqft = await page.evaluate(() => ({ kpi: document.getElementById('bc-kpi-kwh').textContent, msg: document.getElementById('bc-results').innerText.slice(0, 80) }));
  check(o0 === null && noSqft.kpi === '—' && /Enter building square footage/.test(noSqft.msg), '2 NUMBERS BAS with no square feet: no result, Annual kWh shows "' + noSqft.kpi + '" and the page asks for the square footage (owner _bcResults is empty)');
  const bins = await page.evaluate(() => BAS_TEMP_BINS.slice());
  // weather CSV with nothing stored: creates only basCalc.weatherOverride
  const csv = weatherCsv(bins);
  let r = await act(S, () => page.setInputFiles('#bc-weatherUpload', { name: 'synth-weather.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }), 1200);
  let bad = only(r.diff, 'en_projects', (p) => p === '[1].basCalc');
  check(!bad && r.errs.length === 0, '4 ONE EDIT Temperature CSV with nothing stored: only en_projects[1].basCalc is added (' + (bad || showDiff(r.diff)) + ')');
  let stt = await dump(S);
  check(Object.keys(stt.en_projects[PI].basCalc).join() === 'weatherOverride' && stt.en_projects[PI].basCalc.weatherOverride.rowsParsed === bins.length * 12 && stt.en_projects[PI].basCalc.weatherOverride.cityName === 'synth-weather.csv', '4 ONE EDIT the stored basCalc holds only weatherOverride with ' + stt.en_projects[PI].basCalc.weatherOverride.rowsParsed + ' parsed rows (' + bins.length + ' bins x 12 months)');
  const status = await page.evaluate(() => document.getElementById('bc-weatherStatus').textContent);
  check(status === 'Weather: uploaded data (' + bins.length * 12 + ' rows)', '2 NUMBERS weather status "' + status + '" = parsed row count');
  await page.waitForTimeout(500);
  const o1 = await page.evaluate(basOwnersInPage, PB);
  check(o1 === null, '2 NUMBERS BAS after the weather upload, still no square feet: no result (the weather alone gives none)');
  // 3 NO-EDIT: the first Save stores the shown values; the uploaded weather stays
  r = await act(S, () => saveBtn(S, 'bcSaveInputs').click());
  bad = only(r.diff, 'en_projects', (p) => /^\[1\]\.basCalc\.[A-Za-z]+$/.test(p));
  check(!bad && r.errs.length === 0, '3 NO-EDIT first Save (only the weather stored): adds the shown fields of en_projects[1].basCalc and nothing outside it (' + (bad || showDiff(r.diff).slice(0, 160)) + ')');
  stt = await dump(S);
  const bs = stt.en_projects[PI].basCalc;
  check(bs.weatherOverride && bs.weatherOverride.rowsParsed === bins.length * 12 && bs.humidityOverride === undefined && bs.sqft !== undefined && bs.city !== undefined, '3 NO-EDIT the uploaded weather is kept and the first-open values are stored (' + Object.keys(bs).length + ' keys)');
  r = await act(S, () => saveBtn(S, 'bcSaveInputs').click());
  check(r.diff.length === 0, '3 NO-EDIT second Save with no edit: the stored data is unchanged (' + showDiff(r.diff) + ')');
  // 4 ONE EDIT
  await setField(S, '#bc-sqft', '51000');
  r = await act(S, () => saveBtn(S, 'bcSaveInputs').click());
  bad = only(r.diff, 'en_projects', (p) => /^\[1\]\.basCalc\.(sqft|__userTouched(\[\d+\])?)$/.test(p));
  check(!bad && r.diff.some((x) => x.paths.some((p) => /basCalc\.sqft:/.test(p))), '4 ONE EDIT square feet 51000: exactly basCalc.sqft (and the user-touched marker) change (' + (bad || showDiff(r.diff)) + ')');
  const o2 = await page.evaluate(basOwnersInPage, PB);
  check(o2 && o2.kpi === Math.round(o2.annKwh).toLocaleString() + ' kWh' && o2.annKwh > 0, '2 NUMBERS BAS with 51000 sq ft and the uploaded weather: Annual kWh ' + (o2 && o2.kpi) + ' = owner results ' + (o2 && Math.round(o2.annKwh).toLocaleString()));
  await page.selectOption('#bc-heatSrc', '3');
  await page.waitForTimeout(700);
  stt = await dump(S);
  const hs = stt.en_projects[PI].basCalc;
  check(hs.heatSrc === 3 && hs.sqft === 51000, '4 ONE EDIT the Heating Source change saves itself: heatSrc 3 stored, sqft kept');
  r = await act(S, () => page.setInputFiles('#bc-humidityUpload', { name: 'synth-humidity.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }), 1000);
  bad = only(r.diff, 'en_projects', (p) => p === '[1].basCalc.humidityOverride');
  check(!bad, '4 ONE EDIT Humidity CSV: exactly basCalc.humidityOverride is added (' + (bad || showDiff(r.diff)) + ')');
  // Clear: the Clear button
  r = await act(S, () => L(S, 'button:has-text("Clear")').click(), 900);
  bad = only(r.diff, 'en_projects', (p) => /^\[1\]\.basCalc\.(weatherOverride|humidityOverride)(\..+)?$/.test(p) || /^\[1\]\._bcResults(\..+)?$/.test(p)); // _bcResults is the page's result cache, kept in the project and rebuilt on every calculation
  stt = await dump(S);
  check(!bad && stt.en_projects[PI].basCalc.weatherOverride === null && stt.en_projects[PI].basCalc.humidityOverride === null && stt.en_projects[PI].basCalc.sqft === 51000, '4 ONE EDIT Clear sets both uploads to null and nothing else (' + (bad || showDiff(r.diff).slice(0, 100)) + ')');
  // a CSV with too few rows is refused and writes nothing
  r = await act(S, () => page.setInputFiles('#bc-weatherUpload', { name: 'short.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') }), 700);
  check(r.diff.length === 0 && r.errs.length === 0, '3 NO-EDIT a too-short weather CSV is refused and writes nothing (' + showDiff(r.diff) + ')');
  // 5 RELOAD
  await S.reload();
  await openCatalog(S, PB);
  await launch(S, 'bas');
  const rl = await page.evaluate(() => ({ sqft: document.getElementById('bc-sqft').value, heat: document.getElementById('bc-heatSrc').value, st: document.getElementById('bc-weatherStatus').textContent }));
  check(rl.sqft === '51000' && rl.heat === '3' && /typical-year/.test(rl.st), '5 RELOAD the page shows 51000 sq ft, heating source 3 and the typical-year weather again (' + JSON.stringify(rl) + ')');
  // Add as New Measure
  await page.waitForTimeout(500);
  r = await act(S, () => saveBtn(S, 'bcAddAsMeasure').click(), 1000);
  bad = only(r.diff, 'en_projects', (p) => /^\[1\]\.savingsData\.measures\[3\]/.test(p));
  check(!bad && r.errs.length === 0, '4 ONE EDIT Add as New Measure appends only measure 4 (' + (bad || showDiff(r.diff)) + ')');
  stt = await dump(S);
  const nm = stt.en_projects[PI].savingsData.measures[3];
  const bo = await page.evaluate(basOwnersInPage, PB);
  check(JSON.stringify([nm.kwh, nm.kw, nm.gas]) === JSON.stringify([bo.arr.kwh, bo.arr.kw, bo.arr.gas]) && nm.source === 'bas' && /^BAS HVAC Optimization — .+ — 51000 sf$/.test(nm.desc), '2 NUMBERS the new measure kWh ' + sumArr(nm.kwh).toLocaleString() + ', kW and gas = owner _bcMeasureArrays of the page results; description "' + nm.desc + '"');
  const mo = await page.evaluate(measureOwnersInPage, { pid: PB, mid: nm.id });
  check(mo.row === usd0(mo.own) && near(mo.own, mo.calc, 0.005) && mo.foot === usd0(mo.total), '2 NUMBERS Energy Savings row of the BAS measure ' + mo.row + ' = owner msrAnnualSavings ' + usd0(mo.own) + ' (calcMeasureDollars ' + mo.calc.toFixed(2) + '); footer ' + mo.foot + ' = projMatrixSavings ' + usd0(mo.total));
  // Apply to Measure #3, opened from the measure row (the measure's building fills the page)
  await openCatalog(S, PB, MB[2]);
  await launch(S, 'bas');
  await page.waitForTimeout(700);
  const fill = await page.evaluate(([pid, lib]) => ({ sqft: document.getElementById('bc-sqft').value, bsq: String(getUDBldg(pid, lib).sqft) }), [PB, LIB]);
  check(fill.sqft === '51000' && fill.bsq === '20000', '2 NUMBERS opened from a measure row, Building Square Feet ' + fill.sqft + ' keeps the value the user typed (51000) and does not take the building sqft ' + fill.bsq + ' (a user value is never overwritten; autofill itself is covered by test-calc-autofill.js)');
  r = await act(S, () => L(S, 'button:has-text("Apply to Measure #3")').click(), 900);
  bad = only(r.diff, 'en_projects', (p) => p.startsWith('[1].savingsData.measures[2].') || /^\[1\]\.basCalc/.test(p) || /^\[1\]\._bcResults/.test(p));
  check(!bad && r.errs.length === 0, '4 ONE EDIT Apply to Measure #3 changes only measure 3 (and the stored BAS fields the page filled) (' + (bad || showDiff(r.diff).slice(0, 200)) + ')');
  const mo3 = await page.evaluate(measureOwnersInPage, { pid: PB, mid: MB[2] });
  const bo3 = await page.evaluate(basOwnersInPage, PB);
  check(JSON.stringify([mo3.m.kwh, mo3.m.kw, mo3.m.gas]) === JSON.stringify([bo3.arr.kwh, bo3.arr.kw, bo3.arr.gas]) && near(mo3.m.totalDollar, mo3.calc, 0.005) && mo3.m.source === 'bas', '2 NUMBERS measure 3 arrays = owner _bcMeasureArrays; saved dollars ' + mo3.m.totalDollar + ' = owner calcMeasureDollars ' + mo3.calc.toFixed(2));
  await openTab(S, PB, 'savings');
  const mo4 = await page.evaluate(measureOwnersInPage, { pid: PB, mid: MB[2] });
  check(mo4.row === usd0(mo4.own), '2 NUMBERS Energy Savings row of measure 3 ' + mo4.row + ' = owner msrAnnualSavings ' + usd0(mo4.own));

  // S8-D2 (not a defect, recorded): the BAS calculation reads a Cooling Efficiency of 0 as the default 0.86 (app/calculators.js _bcGv('bc-coolEff') || 0.86; same for
  // AFUE, Electric COP and Humidity Setpoint), so the field shows the value the calculation really uses. 0 is not a valid input for these four fields: the field is left as is.
  await openCatalog(S, PB);
  await launch(S, 'bas');
  await setField(S, '#bc-coolEff', '0');
  await act(S, () => saveBtn(S, 'bcSaveInputs').click());
  const c0 = (await dump(S)).en_projects[PI].basCalc.coolEff;
  await openCatalog(S, PB);
  await launch(S, 'bas');
  const cShown = await page.evaluate(() => document.getElementById('bc-coolEff').value);
  await page.waitForTimeout(500);
  const kpiShown = await page.evaluate(() => document.getElementById('bc-kpi-kwh').textContent);
  await setField(S, '#bc-coolEff', '0');
  await page.waitForTimeout(600);
  const kpiTyped0 = await page.evaluate(() => document.getElementById('bc-kpi-kwh').textContent);
  check(kpiShown !== '—' && kpiShown === kpiTyped0, '2 NUMBERS BAS Annual kWh with Cooling Efficiency shown 0.86 (' + kpiShown + ') = with 0 typed (' + kpiTyped0 + '): the calculation reads 0 as 0.86');
  check(c0 === 0 && cShown === '0.86', '2 NUMBERS BAS stored Cooling Efficiency 0 (' + c0 + ') shows ' + cShown + ' = the 0.86 the calculation uses for a 0 (0 is not a valid efficiency)');
  check(S.errors.length === 0 && S.pageErrors.length === 0, '1 LOAD no console or page error in the BAS run (' + S.errors.concat(S.pageErrors).slice(0, 2).join(' | ') + ')');
}

// ---------------------------------------------------------------- real-data pass, part b: Solar and BAS open + no-edit Save (read-only; counts only)
async function calcReal(srv) {
  console.log('[S8b] real-data mode (throwaway profile; counts only): ' + path.basename(C.REAL));
  const S = await C.newApp('s8b-real', srv);
  try {
    const data = JSON.parse(fs.readFileSync(C.REAL, 'utf8'));
    await C.fresh(S, data);
    const ids = await S.page.evaluate(() => DB.get('en_projects', []).map((p) => p.id));
    const c = { projects: ids.length, solarStored: 0, solarFirst: 0, solarOk: 0, solarBad: 0, basStored: 0, basFirst: 0, basOk: 0, basBad: 0, storedFieldAdds: 0, ecmOpened: 0, ecmBad: 0 };
    const why = [];
    for (const pid of ids) {
      for (const kind of ['solar', 'bas']) {
        const pre = await S.page.evaluate(([id, k]) => { const p = projects.find((x) => x.id === id); return !!(k === 'solar' ? p.solarCalc : p.basCalc); }, [pid, kind]);
        await S.takeWrites();
        S.errors.length = 0; S.pageErrors.length = 0;
        try {
          await openCatalog(S, pid);
          await launch(S, kind);
        } catch (e) { why.push(kind + ' did not open (project ' + pid + '): ' + String(e.message).replace(/\s+/g, ' ').slice(0, 400)); c[kind + 'Bad']++; continue; }
        const wOpen = await S.takeWrites();
        const openOk = wOpen.data.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0;
        let r = await act(S, () => saveBtn(S, kind === 'solar' ? 'solarSaveInputs' : 'bcSaveInputs').click());
        let ok = openOk;
        // A stored calculator saved before a field existed gets that missing field (undefined -> its shown value) on a Save; any other change is a failure.
        if (pre) { c[kind + 'Stored']++; const onlyAdds = r.diff.every((x) => x.paths.every((p2) => /: undefined -> /.test(p2))); if (r.diff.length && onlyAdds) c.storedFieldAdds += r.diff.reduce((n2, x) => n2 + x.paths.length, 0); ok = ok && (r.diff.length === 0 || onlyAdds); if (r.diff.length && !onlyAdds) why.push(kind + ' stored, Save changed ' + showDiff(r.diff).slice(0, 110)); }
        else { c[kind + 'First']++; ok = ok && r.diff.every((x) => /^en_projects$/.test(clean(x.key)) && x.paths.every((p2) => new RegExp('^\\[\\d+\\]\\.' + (kind === 'solar' ? 'solarCalc' : 'basCalc') + '(\\.[A-Za-z]+)?:?').test(p2))); r = await act(S, () => saveBtn(S, kind === 'solar' ? 'solarSaveInputs' : 'bcSaveInputs').click()); ok = ok && r.diff.length === 0; if (!ok) why.push(kind + ' first Save: ' + showDiff(r.diff).slice(0, 110)); }
        if (!openOk) why.push(kind + ' open: ' + wOpen.data.map((x) => clean(x.k)).join(',') + S.errors.concat(S.pageErrors).join('|').slice(0, 80));
        c[kind + (ok ? 'Ok' : 'Bad')]++;
      }
    }
    // the ECM calculators: open one template of the first project that has a building, Calculate, no write
    const withB = await S.page.evaluate(() => { for (const p of DB.get('en_projects', [])) { const b = (getUDBldgs(p.id) || []).filter((x) => !isUnmatchedSentinelBldg(x))[0]; if (b) return { pid: p.id, bid: b.id }; } return null; });
    if (withB) {
      await S.takeWrites();
      S.errors.length = 0; S.pageErrors.length = 0;
      await openCatalog(S, withB.pid);
      await launch(S, 'pump_vfd');
      await S.page.selectOption('#ecm-bldg-select', withB.bid);
      await S.page.waitForTimeout(400);
      await S.page.click('#ecm-calc-btn');
      await S.page.waitForTimeout(300);
      const w2 = await S.takeWrites();
      c.ecmOpened = 1;
      if (w2.data.length || S.errors.length || S.pageErrors.length) { c.ecmBad = 1; why.push('ecm: ' + w2.data.map((x) => clean(x.k)).join(',') + S.errors.concat(S.pageErrors).join('|').slice(0, 80)); }
    }
    console.log('[S8b] real data: ' + JSON.stringify(c));
    check(c.projects > 0, 'real data: ' + c.projects + ' projects opened');
    check(c.solarBad === 0 && c.basBad === 0 && c.ecmBad === 0, 'real data: Solar (' + c.solarStored + ' stored, ' + c.solarFirst + ' first) and BAS (' + c.basStored + ' stored, ' + c.basFirst + ' first) open without a write; a no-edit Save changes nothing on a stored calculator and only its own key on a first Save, second Save nothing; one ECM calculator calculates without a write (' + why.slice(0, 3).join(' | ') + ')');
    check(S.loadErrors.length === 0, 'real data: no error while the data loaded (' + S.loadErrors.length + ')');
    note('real data: ' + S.blockedRequests.length + ' request(s) to other hosts blocked (no live weather or network used)');
  } finally {
    await S.close();
  }
}

(async () => {
  const srv = await C.lib.startServer(C.REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(C.REPO, 'energy-department.html'), path.join(C.REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    if (/ecm|solar|bas/.test(GROUP)) {
      const S = await C.newApp('s8b-synth', srv);
      try {
        if (GROUP.includes('ecm')) await ecmRun(S);
        if (GROUP.includes('solar')) await solarRun(S);
        if (GROUP.includes('bas')) await basRun(S);
        check(S.loadErrors.length === 0, '1 LOAD no error while the synthetic pages loaded (' + S.loadErrors.slice(0, 2).join(' | ') + ')');
      } finally { await S.close(); }
    }
    if (GROUP.includes('real') && C.REAL && !C.SYNTH_ONLY) await calcReal(srv);
  } catch (e) {
    check(false, 'test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
  }
  const n = C.counts();
  console.log('[S8' + (GROUP === 'real' ? 'd' : GROUP.includes('bas') ? 'c' : 'b') + '] ' + n.passed + ' passed, ' + n.failed + ' failed, ' + Math.round((Date.now() - C.T0) / 1000) + ' s');
  process.exit(n.failed ? 1 : 0);
})();
