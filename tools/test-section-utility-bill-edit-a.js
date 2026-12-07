// tools/test-section-utility-bill-edit-a.js: SECTION TEST S3, part a: the Edit Billing Period dialog (backlog 191c5db9,
// plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S3). Part b (test-section-utility-bill-edit-b.js): bill detail panel,
// Value Correction Mode, Estimate missing period, Delete, real-data pass. Shared code: tools/section-s3-common.js.
// Real UI in headless Chromium, synthetic data (tools/section-seed.js + two gas meters, tools/section-s3-common.js buildBackup).
// Actions here: openBillModal, saveBillRow, billAutoSum, _billRecalcRow. Commodities: electric with kW, gas Therms, gas CCF, gas Mcf, propane, water.
// Checks (map 12.1): 2 NUMBERS (days, month, rates, total shown in the Bills table equal their owner functions evaluated in the page: calcDays U8,
//   billMonth U1, getStoredRate / getStoredKwRate R2, sumElectricComponentCharges R9, resolveGasUsageTherms), 3 NO-EDIT SAVE (no bill field changes,
//   no audit entry), 4 ONE EDIT (exactly that field plus its allowed extras, typed through the dialog), 5 RELOAD (the dialog shows each edit),
//   1 LOAD (no console or page error). 6 OUTPUTS: this section has no download.
// Not duplicated: tools/test-utility-save-roundtrip.js (electric, gas Therms, water through a mock sync server; Add Period, move, kWh correction),
// tools/test-bill-save-keeps-values.js (vm). This file adds propane, gas CCF and Mcf, derived-field owners, audit entry, one store for all commodities.
// Where no UI exists the test calls the page's own select functions (udSelectProj/Bldg/Meter), as S0 does. One test-only step: the sign-in
// overlay is closed with enterApp() (the Continue as Demo button does the same).
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-utility-bill-edit-a.js
// APP_ROOT=<tree> runs the test against another copy of the app.
'use strict';
const path = require('path');
const C = require('./section-s3-common.js');
const { lib, seed, sleep, clone, billPath, esc, fmtList, act, factMismatches, facts, openEdit, saveEdit, modalOpen, fillBill, inputVal, closeModal, CASES } = C;

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = C.makeChecker();
const PID = seed.IDS.A;

// One dialog edit: open, type into one input, save; the stored change must be exactly `field` plus the allowed extras.
async function oneEdit(S, derivedRe, c, key, typed, field, stored, label, extra) {
  await openEdit(S, c.mid, c.id);
  await fillBill(S, key, typed);
  const r = await act(S, derivedRe, () => saveEdit(S));
  const bp = billPath(c.bldg, c.mid, c.id);
  const allowed = new RegExp('^' + esc(bp) + '\\.(' + [field, '_userCorrected(\\.[A-Za-z0-9]+(\\.(original|at))?)?'].concat(extra || []).join('|') + ')$');
  const strays = r.util.filter((p) => !allowed.test(p));
  check(strays.length === 0 && r.util.includes(bp + '.' + field), label + ': one edit changes only ' + field + ' (+ _userCorrected' + (extra && extra.length ? ', ' + extra.join(', ') : '') + '). Changed: ' + fmtList(r.util));
  const bill = r.ka[c.bldg].meters[c.mid].bills[c.id];
  check(String(bill[field]) === stored, label + ': stored ' + field + ' = ' + JSON.stringify(bill[field]) + ' (expected ' + JSON.stringify(stored) + ')');
  check(r.others.length === 0, label + ': no other data key changed (' + r.others.map((d) => d.key.replace(/_\d{6,}.*$/, '_<id>')).join(', ') + ')');
  check(r.auditAdded === 1 && r.auditNew[0].action === 'edit' && (r.auditNew[0].changes || []).some((x) => x.field === field), label + ': one audit entry "edit" that names ' + field + ' (added ' + r.auditAdded + ')');
  check(!!(bill._userCorrected && bill._userCorrected[field]), label + ': ' + field + ' is marked user-corrected');
  return r;
}

(async () => {
  const srv = await lib.startServer(REPO);
  let S;
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    S = await lib.openApp('s3a-synth', REPO, srv.base);
    await S.restore(C.buildBackup());
    await C.enter(S);
    const derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    const E = (name) => CASES.find((c) => c.name === name);
    const edited = [];

    // ================ 2 NUMBERS and 3 NO-EDIT SAVE, every commodity (first and last bill of each meter)
    console.log('[S3a] 2 NUMBERS and 3 NO-EDIT SAVE, every commodity');
    for (const c of CASES) {
      await C.gotoMeter(S, PID, c.bldg, c.mid);
      const billIds = await S.page.evaluate((a) => getUDBldg(udSelProjId, udSelBldgId).meters.find((m) => m.id === a.mid).bills.map((b) => b.id), { mid: c.mid });
      let bad = [];
      for (const id of billIds) bad = bad.concat(factMismatches(await facts(S, c.mid, id)).map((x) => id + ' ' + x));
      check(bad.length === 0, c.name + ': all ' + billIds.length + ' bill rows equal their owners (days = calcDays U8, month = billMonth U1, rate = getStoredRate / getStoredKwRate R2, total = stored)' + (bad.length ? ' ' + fmtList(bad) : ''));
      for (const id of [billIds[0], billIds[billIds.length - 1]]) {
        await openEdit(S, c.mid, id);
        const r = await act(S, derivedRe, () => saveEdit(S));
        check(!(await modalOpen(S)), c.name + ' ' + id + ': the dialog closed after Save');
        check(r.util.length === 0 && r.others.length === 0, c.name + ' ' + id + ': open + Save with no edit changes nothing. Changed: ' + fmtList(r.util) + ' other keys: ' + r.others.map((d) => d.key).join(','));
        check(r.auditAdded === 0, 'DEFECT: ' + c.name + ' ' + id + ': open + Save with no edit adds no audit entry (added ' + r.auditAdded + (r.auditNew[0] ? ': action ' + r.auditNew[0].action + ', changes ' + JSON.stringify(r.auditNew[0].changes) : '') + ')');
      }
    }

    // ================ Mcf dialog: the usage shown against the usage stored
    {
      const c = E('gas Mcf');
      await C.gotoMeter(S, PID, c.bldg, c.mid);
      await openEdit(S, c.mid, c.id);
      const stored = clone((await S.dump())[Object.keys(await S.dump()).find((k) => C.bare(k) === C.UTIL)].buildings.find((b) => b.id === c.bldg).meters.find((m) => m.id === c.mid).bills.find((b) => b.id === c.id));
      const shown = { therms: (await S.page.locator('#bl-naturalGasTherms').count()) ? await inputVal(S, 'naturalGasTherms') : null, ccf: (await S.page.locator('#bl-naturalGasCCF').count()) ? await inputVal(S, 'naturalGasCCF') : null };
      const f = await facts(S, c.mid, c.id);
      console.log('  info: Mcf bill stores naturalGasMCF=' + stored.naturalGasMCF + ' therms=' + stored.therms + '; dialog usage inputs ' + JSON.stringify(shown) + '; table usage cell ' + JSON.stringify(f.total ? 'present' : 'none'));
      check(shown.therms === '1,640' && shown.ccf === null, 'S3-D1 fixed: the gas Mcf bill (stores naturalGasMCF ' + stored.naturalGasMCF + ' and therms ' + stored.therms + ') shows its stored therms ' + JSON.stringify(shown.therms) + ' in the Therms input and no empty CCF input (' + JSON.stringify(shown) + ')');
      const rn = await act(S, derivedRe, () => saveEdit(S));
      check(rn.util.length === 0 && rn.others.length === 0 && rn.auditAdded === 0, 'S3-D1: the gas Mcf bill, open + Save with no edit changes nothing. Changed: ' + fmtList(rn.util) + ' other keys: ' + rn.others.map((d) => d.key).join(',') + ' audit +' + rn.auditAdded);
      await closeModal(S);
    }

    // ================ 4 ONE EDIT, every commodity
    console.log('[S3a] 4 ONE EDIT through the dialog');
    {
      const c = E('electric with kW');
      await C.gotoMeter(S, PID, c.bldg, c.mid);
      await oneEdit(S, derivedRe, c, 'demandCharge', '$1,500.00', 'demandCharge', '1500.00', 'electric demand charge');
      edited.push({ c, key: 'demandCharge', shown: '$1,500.00' });
      let f = await facts(S, c.mid, c.id);
      let bad = factMismatches(f);
      check(bad.length === 0, 'electric after the demand edit: the Bills table equals the owners (kW rate shown ' + f.rate.kw + ', owner getStoredKwRate ' + f.owners.kwRate + ')' + (bad.length ? ' ' + bad.join(' | ') : ''));
      // _billRecalcRow and billAutoSum on the open dialog
      await openEdit(S, c.mid, c.id);
      await fillBill(S, 'facilitiesCharge', '$700.00');
      const rateShown = await S.page.evaluate(() => document.querySelector('.ef-charge-row[data-charge-key="FacilitiesCharge"] .bl-rate-input').value);
      const qty = await inputVal(S, 'facKW');
      const dp = await S.page.evaluate(() => +document.querySelector('.ef-charge-row[data-charge-key="FacilitiesCharge"]').getAttribute('data-rate-dp'));
      const expectRate = '$' + (700 / Number(qty.replace(/,/g, ''))).toFixed(dp) + '/kW';
      check(rateShown === expectRate, '_billRecalcRow: facilities rate shown ' + rateShown + ' = $700.00 / ' + qty + ' kW at ' + dp + ' decimals (' + expectRate + ')');
      await S.page.locator('#billModal button[onclick="billAutoSum()"]').click();
      await sleep(200);
      const sums = await S.page.evaluate(() => {
        const parsed = {};
        let own = 0;
        document.querySelectorAll('.ef-charge-row[data-charge-key]').forEach((r) => {
          const ck = r.getAttribute('data-charge-key');
          if (ck === 'TotalCurrentCharges') return;
          const inp = r.querySelector('.bl-charge-input');
          const v = inp ? parseBillNumberOrZero(inp.value) : 0;
          parsed[ck] = v;
          own += v;
        });
        return { total: document.getElementById('bl-totalCost').value, own: Math.round(own * 100) / 100, r9: sumElectricComponentCharges(parsed), run: (document.querySelector('.ef-charge-row[data-charge-key="TotalCurrentCharges"] .ef-running') || {}).textContent };
      });
      const totalNum = Number(String(sums.total).replace(/[$,]/g, ''));
      check(Math.abs(totalNum - sums.own) < 0.005, 'billAutoSum: Total ' + sums.total + ' = sum of the charge lines ' + sums.own);
      check(Math.abs(totalNum - sums.r9) < 0.005, 'billAutoSum equals the owner sumElectricComponentCharges (R9): Total ' + sums.total + ' owner ' + sums.r9);
      check(/✓/.test(sums.run || ''), 'billAutoSum: the running total shows the match mark (' + sums.run + ')');
      const rr = await act(S, derivedRe, () => saveEdit(S));
      const bp = billPath(c.bldg, c.mid, c.id);
      const okAuto = rr.util.every((p) => new RegExp('^' + esc(bp) + '\\.(facilitiesCharge|totalCost|_userCorrected.*)$').test(p));
      check(okAuto && rr.util.includes(bp + '.totalCost') && rr.util.includes(bp + '.facilitiesCharge'), 'billAutoSum + facilities edit: only facilitiesCharge and totalCost changed (+ _userCorrected). Changed: ' + fmtList(rr.util));
      check(Math.abs(Number(rr.ka[c.bldg].meters[c.mid].bills[c.id].totalCost) - sums.r9) < 0.005, 'billAutoSum: stored totalCost ' + rr.ka[c.bldg].meters[c.mid].bills[c.id].totalCost + ' equals R9 ' + sums.r9);
      edited.push({ c, key: 'facilitiesCharge', shown: '$700.00' }, { c, key: 'totalCost', shown: sums.total });
      await oneEdit(S, derivedRe, c, 'end', '2025-03-30', 'end', '2025-03-30', 'electric end date');
      f = await facts(S, c.mid, c.id);
      bad = factMismatches(f);
      check(bad.length === 0 && f.days === '30', 'electric end date edit: days shown ' + f.days + ' = calcDays ' + f.owners.days + ' (U8); month ' + f.month + ' = billMonth ' + f.owners.month + ' (U1)' + (bad.length ? ' ' + bad.join(' | ') : ''));
      edited.push({ c, key: 'end', shown: '2025-03-30' });
      await oneEdit(S, derivedRe, c, 'rateSchedule', 'GS  2, #7', 'rateSchedule', 'GS  2, #7', 'electric text field');
      edited.push({ c, key: 'rateSchedule', shown: 'GS  2, #7' });
    }
    {
      const c = E('gas Therms');
      await C.gotoMeter(S, PID, c.bldg, c.mid);
      const r = await oneEdit(S, derivedRe, c, 'naturalGasTherms', '1,000', 'naturalGasTherms', '1000', 'gas Therms usage', ['therms']);
      const owner = await S.page.evaluate(() => resolveGasUsageTherms({ naturalGasTherms: '1000' }));
      const bill = r.ka[c.bldg].meters[c.mid].bills[c.id];
      check(Number(bill.therms) === owner && owner === 1000, 'gas Therms: stored therms ' + bill.therms + ' = owner resolveGasUsageTherms ' + owner);
      edited.push({ c, key: 'naturalGasTherms', shown: '1,000' });
      const f = await facts(S, c.mid, c.id);
      check(factMismatches(f).length === 0, 'gas Therms after the edit: table equals the owners (gas rate shown ' + f.rate.gas + ', owner ' + f.owners.gasRate + ') ' + fmtList(factMismatches(f)));
      await oneEdit(S, derivedRe, c, 'gasCharge', '$900.00', 'gasCharge', '900.00', 'gas Therms charge');
      edited.push({ c, key: 'gasCharge', shown: '$900.00' });
      const g = await facts(S, c.mid, c.id);
      check(factMismatches(g).length === 0 && g.rate.gas === '$0.90000', 'gas Therms after the charge edit: rate shown ' + g.rate.gas + ' = getStoredRate ' + g.owners.gasRate + ' ($900.00 / 1,000 therms) ' + fmtList(factMismatches(g)));
    }
    {
      const c = E('gas CCF');
      await C.gotoMeter(S, PID, c.bldg, c.mid);
      const r = await oneEdit(S, derivedRe, c, 'naturalGasCCF', '500', 'naturalGasCCF', '500', 'gas CCF usage', ['therms']);
      const owner = await S.page.evaluate(() => resolveGasUsageTherms({ naturalGasCCF: '500' }));
      const bill = r.ka[c.bldg].meters[c.mid].bills[c.id];
      check(Number(bill.therms) === owner && Math.abs(owner - 500 * 1.037) < 1e-6, 'gas CCF: stored therms ' + bill.therms + ' = owner resolveGasUsageTherms ' + owner + ' (500 CCF x 1.037)');
      edited.push({ c, key: 'naturalGasCCF', shown: '500' });
      const f = await facts(S, c.mid, c.id);
      check(factMismatches(f).length === 0, 'gas CCF after the edit: table equals the owners (gas rate shown ' + f.rate.gas + ', owner ' + f.owners.gasRate + ') ' + fmtList(factMismatches(f)));
      await openEdit(S, c.mid, c.id);
      await fillBill(S, 'gasCharge', '$850.00');
      const rs = await S.page.evaluate(() => document.querySelector('.ef-charge-row[data-charge-key="GasCharge"] .bl-rate-input').value);
      check(rs === '$' + (850 / 500).toFixed(5) + '/CCF', '_billRecalcRow gas CCF: rate shown ' + rs + ' = $850.00 / 500 CCF');
      await closeModal(S);
      await oneEdit(S, derivedRe, c, 'gasCharge', '$850.00', 'gasCharge', '850.00', 'gas CCF charge');
      edited.push({ c, key: 'gasCharge', shown: '$850.00' });
    }
    {
      const c = E('gas Mcf');
      await C.gotoMeter(S, PID, c.bldg, c.mid);
      await oneEdit(S, derivedRe, c, 'gasCharge', '$800.00', 'gasCharge', '800.00', 'gas Mcf charge');
      edited.push({ c, key: 'gasCharge', shown: '$800.00' });
      const rm = await oneEdit(S, derivedRe, c, 'naturalGasTherms', '1,700', 'naturalGasTherms', '1700', 'gas Mcf usage (Therms input)', ['therms']);
      const billM = rm.ka[c.bldg].meters[c.mid].bills[c.id];
      const ownerM = await S.page.evaluate((b) => resolveGasUsageTherms(b), billM);
      check(ownerM === 1700 && String(billM.therms) === '1700' && billM.naturalGasMCF === rm.kb[c.bldg].meters[c.mid].bills[c.id].naturalGasMCF, 'gas Mcf: stored therms ' + billM.therms + ', resolveGasUsageTherms ' + ownerM + ' (expected 1700), naturalGasMCF unchanged ' + billM.naturalGasMCF);
      edited.push({ c, key: 'naturalGasTherms', shown: '1,700' });
    }
    {
      const c = E('propane');
      await C.gotoMeter(S, PID, c.bldg, c.mid);
      await oneEdit(S, derivedRe, c, 'gallonsDelivered', '700', 'gallonsDelivered', '700', 'propane gallons');
      edited.push({ c, key: 'gallonsDelivered', shown: '700' });
      const f = await facts(S, c.mid, c.id);
      check(factMismatches(f).length === 0, 'propane after the gallons edit: total $/gal shown ' + f.rate.propane + ' = owner getStoredRate (all-in total / gallons, R2) ' + f.owners.propaneRate + ' ' + fmtList(factMismatches(f)));
      await oneEdit(S, derivedRe, c, 'totalCost', '$1,400.00', 'totalCost', '1400.00', 'propane total');
      edited.push({ c, key: 'totalCost', shown: '$1,400.00' });
      const g = await facts(S, c.mid, c.id);
      check(factMismatches(g).length === 0 && g.rate.propane === '$2.00000', 'propane after the total edit: rate shown ' + g.rate.propane + ' = $1,400.00 / 700 gal ' + fmtList(factMismatches(g)));
      const r = await oneEdit(S, derivedRe, c, 'deliveryDate', '2025-03-15', 'deliveryDate', '2025-03-15', 'propane delivery date');
      const bl = r.ka[c.bldg].meters[c.mid].bills[c.id];
      console.log('  info: after the propane Delivery Date edit start is ' + bl.start + ' and end ' + bl.end + ' (billMonth reads start and end, the dialog has no start or end input for propane)');
      edited.push({ c, key: 'deliveryDate', shown: '2025-03-15' });
    }
    {
      const c = E('water');
      await C.gotoMeter(S, PID, c.bldg, c.mid);
      await oneEdit(S, derivedRe, c, 'waterUsage', '110,000', 'waterUsage', '110000', 'water usage');
      edited.push({ c, key: 'waterUsage', shown: '110,000' });
      const f = await facts(S, c.mid, c.id);
      check(factMismatches(f).length === 0, 'water after the usage edit: table equals the owners (water rate shown ' + f.rate.water + ', owner ' + f.owners.waterRate + ') ' + fmtList(factMismatches(f)));
      await oneEdit(S, derivedRe, c, 'waterCharge', '$990.00', 'waterCharge', '990.00', 'water charge');
      edited.push({ c, key: 'waterCharge', shown: '$990.00' });
      const g = await facts(S, c.mid, c.id);
      check(factMismatches(g).length === 0 && g.rate.water === '$0.00900', 'water after the charge edit: rate shown ' + g.rate.water + ' = $990.00 / 110,000 gal (getStoredRate ' + g.owners.waterRate + ') ' + fmtList(factMismatches(g)));
    }

    // ================ 5 RELOAD: the dialog shows every edit, the table still equals the owners
    console.log('[S3a] 5 RELOAD');
    await S.reload();
    await C.enter(S);
    let lastMeter = '';
    for (const e of edited) {
      if (lastMeter !== e.c.mid) { await C.gotoMeter(S, PID, e.c.bldg, e.c.mid); lastMeter = e.c.mid; }
      await openEdit(S, e.c.mid, e.c.id);
      const sh = await inputVal(S, e.key);
      check(sh === e.shown, e.c.name + ' reload: the dialog shows the edited ' + e.key + ' ' + JSON.stringify(e.shown) + ' (' + JSON.stringify(sh) + ')');
      await closeModal(S);
    }
    for (const c of CASES) {
      await C.gotoMeter(S, PID, c.bldg, c.mid);
      const bad = factMismatches(await facts(S, c.mid, c.id));
      check(bad.length === 0, c.name + ' reload: the edited bill row equals the owners ' + fmtList(bad));
    }
    check(S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, '1 LOAD: no console or page error in the run (' + S.loadErrors.concat(S.errors, S.pageErrors).slice(0, 3).join(' | ') + ')');
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    if (S) await S.close();
    srv.close();
  }
  console.log('[S3a] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
