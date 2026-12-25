// tools/test-section-utility-bill-edit-b.js: SECTION TEST S3, part b (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md
// 12.2 row S3). Part a (test-section-utility-bill-edit-a.js): the Edit Billing Period dialog. Shared code: tools/section-s3-common.js.
// Actions here: the bill detail panel (showBillSplitPanel, saveBillSplitPanel), Value Correction Mode (submitValueCorrection), Estimate missing
// period (estimateMissingPeriod), Delete (deleteBillRow, check 7 UNDO SCOPE), the Audit log modal (openAuditLogModal, closeAuditLogModal,
// clearAuditLog), RELOAD of those edits, and the real-data pass (read-only; counts only; argv[2] or CH_GATE_DATA).
// Real UI in headless Chromium, synthetic data (tools/section-seed.js + two gas meters, tools/section-s3-common.js buildBackup).
// Not duplicated: tools/test-utility-save-roundtrip.js (kWh value correction through a mock sync server), tools/test-bill-save-keeps-values.js (vm),
// tools/test-estimated-bill-rows.js (unit), tools/test-meter-import-xss-dom.js (audit log modal opens).
// Not covered here: the Saved Bills panel of the project tab (core.js 4511-5031) needs saved PDF bills (en_pdf_bills); it is a separate row.
// 6 OUTPUTS: this section has no download. Where no UI exists the test calls udSelectProj/Bldg/Meter, as S0 does; enterApp() closes the sign-in overlay.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-utility-bill-edit-b.js [backup.json]
// APP_ROOT=<tree> runs the test against another copy of the app. CH_S3_NO_REAL=1 skips the real-data pass.
'use strict';
const fs = require('fs');
const path = require('path');
const C = require('./section-s3-common.js');
const { lib, seed, sleep, clone, billPath, esc, fmtList, act, enter, gotoMeter, tableFactsInPage, factMismatches, facts, rowBtn, openEdit, saveEdit, closeModal, confirmYes, rid, keyed, CASES, UTIL, AUDIT } = C;

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
const SYNTH_ONLY = process.env.CH_S3_NO_REAL === '1';
const T0 = Date.now();
const { st, check } = C.makeChecker();
const PID = seed.IDS.A;
const cases = CASES;
const E = (name) => CASES.find((c) => c.name === name);

async function syntheticRun(srv) {
  console.log('[S3b] synthetic data (tools/section-seed.js + two gas meters)');
  const S = await lib.openApp('s3b-synth', REPO, srv.base);
  try {
    await S.restore(C.buildBackup());
    await enter(S);
    const derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    const edited = [];
    await S.takeWrites();
    // ======================== bill detail panel (click the row): showBillSplitPanel / saveBillSplitPanel
    console.log('[S3] bill detail panel (saveBillSplitPanel)');
    const panelOpen = async (c, id) => {
      await gotoMeter(S, PID, c.bldg, c.mid);
      const cell = S.page.locator('#billsBodyTbl tr[data-bill-start] >> visible=true').filter({ has: S.page.locator('button[onclick="openBillModal(\'' + c.mid + "','" + id + '\')"]') }).first().locator('td.lbl').first();
      await cell.click();
      await S.page.locator('button:has-text("Save Changes") >> visible=true').first().waitFor({ timeout: 8000 });
    };
    const panelSave = async () => { await S.page.locator('button:has-text("Save Changes") >> visible=true').first().click(); await sleep(300); };
    for (const name of ['electric with kW', 'gas Therms', 'gas CCF', 'propane', 'water']) {
      const c = E(name);
      const id = rid(c.mid, '2025-05');
      await panelOpen(c, id);
      const r = await act(S, derivedRe, panelSave);
      check(r.util.length === 0, c.name + ' detail panel: open + Save Changes with no edit changes no bill data (saveBillSplitPanel writes every field as trimmed text). Changed ' + r.util.length + ': ' + fmtList(r.util));
    }
    let panelEdited = null;
    // one edit in the panel: gas Therms usage; the canonical therms must follow (savings read therms first, resolveGasUsageTherms)
    {
      const c = E('gas Therms');
      const id = rid(c.mid, '2025-05');
      await panelOpen(c, id);
      await S.page.locator('#bsp-naturalGasTherms').fill('1234');
      const r = await act(S, derivedRe, panelSave);
      const bp = billPath(c.bldg, c.mid, id);
      const strays = r.util.filter((p) => !new RegExp('^' + bp.replace(/\./g, '\\.') + '\\.(naturalGasTherms|therms|_userCorrected.*)$').test(p));
      check(strays.length === 0 && r.util.some((p) => p === bp + '.naturalGasTherms'), 'gas Therms detail panel, one edit: only naturalGasTherms (and therms) changed. Changed: ' + fmtList(r.util));
      const bill = r.ka[c.bldg].meters[c.mid].bills[id];
      const owner = await S.page.evaluate((b) => resolveGasUsageTherms(b), bill);
      const thermsBefore = r.kb[c.bldg].meters[c.mid].bills[id].therms;
      check(r.util.includes(bp + '.therms') && String(bill.naturalGasTherms) === '1234' && String(bill.therms) === '1234' && owner === 1234, 'S3-D2 fixed: typed 1234 in the panel: stored naturalGasTherms ' + JSON.stringify(bill.naturalGasTherms) + ' and therms ' + JSON.stringify(bill.therms) + ' (before ' + JSON.stringify(thermsBefore) + ') are equal, resolveGasUsageTherms ' + owner);
      check(r.auditAdded === 1 && r.auditNew[0].action === 'edit' && !!bill._userCorrected.naturalGasTherms, 'gas Therms detail panel, one edit: one history entry "edit" and the mark of a hand correction (added ' + r.auditAdded + ')');
      panelEdited = { c, id };
      // a text that is no number, and a start date taken away: refused, nothing changes
      for (const [key, text] of [['naturalGasTherms', '12,5'], ['start', '']]) {
        await panelOpen(c, id);
        await S.page.locator('#bsp-' + key).fill(text);
        const bad = await act(S, derivedRe, panelSave);
        check(bad.util.length === 0 && bad.auditAdded === 0, 'gas Therms detail panel: ' + key + ' = "' + text + '" is refused, nothing changed. Changed: ' + fmtList(bad.util));
      }
    }

    // ======================== Value Correction Mode, every commodity
    console.log('[S3] value correction mode');
    for (const [name, field, val, rowYm] of [['electric with kW', 'kwh', '51000', '2025-04'], ['gas Therms', 'naturalGasTherms', '1500', '2025-04'], ['gas CCF', 'naturalGasCCF', '650', '2025-04'], ['propane', 'gallonsDelivered', '300', '2025-04'], ['water', 'waterUsage', '95000', '2025-04']]) {
      const c = E(name);
      const id = rid(c.mid, rowYm);
      await gotoMeter(S, PID, c.bldg, c.mid);
      await S.page.locator('#vcm-toggle >> visible=true').first().click();
      const cellSel = '#billsBodyTbl td[data-vcm-field="' + field + '"][data-vcm-rowid="' + id + '"] >> visible=true';
      const cellCount = await S.page.locator(cellSel).count();
      check(cellCount === 1, c.name + ': value correction cell ' + field + ' of ' + rowYm + ' exists (' + cellCount + ')');
      if (cellCount !== 1) continue;
      // cancel changes nothing
      await S.page.locator(cellSel).first().click();
      let r = await act(S, derivedRe, async () => { await S.page.locator('#vcm-popover button').first().click(); });
      check(r.util.length === 0 && r.others.length === 0 && r.corrAdded === 0 && r.auditAdded === 0, c.name + ' value correction: open the popover and Cancel changes nothing');
      // save with the value as shown changes nothing
      await S.page.locator(cellSel).first().click();
      const shownVal = await S.page.locator('#vcm-input').inputValue();
      const storedVal = r.kb[c.bldg].meters[c.mid].bills[id][field];
      r = await act(S, derivedRe, async () => { await S.page.locator('#vcm-popover button').last().click(); });
      check(r.util.length === 0 && r.corrAdded === 0 && r.auditAdded === 0, c.name + ' value correction: Save with the value left as shown (' + JSON.stringify(shownVal) + '; stored ' + JSON.stringify(storedVal) + ') changes nothing. Changed: ' + fmtList(r.util) + ' corrections +' + r.corrAdded + ' audit +' + r.auditAdded);
      // one correction
      await S.page.locator(cellSel).first().click();
      await S.page.locator('#vcm-input').fill(val);
      await S.page.locator('#vcm-note').fill('Check  note, #9');
      r = await act(S, derivedRe, async () => { await S.page.locator('#vcm-popover button').last().click(); });
      const bp = billPath(c.bldg, c.mid, id);
      const fields = c.name.startsWith('gas') ? '(' + field + '|therms)' : field; // the therms that every calculation reads follow a gas correction
      const strays = r.util.filter((p) => !new RegExp('^' + bp.replace(/\./g, '\\.') + '\\.(' + fields + '|_userCorrected(\\.' + fields + '(\\.(original|at))?)?)$').test(p));
      if (c.name === 'gas Therms') check(Number(r.ka[c.bldg].meters[c.mid].bills[id].therms) === Number(val), c.name + ' value correction: the stored therms = the corrected usage ' + val);
      check(strays.length === 0 && r.util.some((p) => p === bp + '.' + field), c.name + ' value correction: only ' + field + ' changed (+ _userCorrected). Changed: ' + fmtList(r.util));
      check(r.ka[c.bldg].meters[c.mid].bills[id][field] === Number(val), c.name + ' value correction: stored ' + field + ' = the number ' + val + ' (' + JSON.stringify(r.ka[c.bldg].meters[c.mid].bills[id][field]) + ')');
      check(r.corrAdded === 1 && r.corrNew[0] && r.corrNew[0].billId === id && r.corrNew[0].note === 'Check  note, #9' && r.corrNew[0].correctedValue === Number(val), c.name + ' value correction: one en_value_corrections row for this bill with the note kept (added ' + r.corrAdded + ')');
      check(r.auditAdded === 1 && r.auditNew[0].action === 'correction', c.name + ' value correction: one audit entry "correction" (added ' + r.auditAdded + ')');
      check(r.others.length === 0, c.name + ' value correction: no other data key changed');
      const f = await facts(S, c.mid, id);
      check(factMismatches(f).length === 0, c.name + ' value correction: the table equals the owners after the correction (' + fmtList(factMismatches(f)) + ')');
      edited.push({ c, id, key: field, vcm: true, shown: val });
      await S.page.locator('#vcm-toggle >> visible=true').first().click(); // leave the mode
    }

    // ======================== Estimate missing period (gap of July 2025 in electric, gas, water; propane has no estimate)
    console.log('[S3] estimate missing period');
    for (const [name, field] of [['electric with kW', 'kwh'], ['gas Therms', 'naturalGasTherms'], ['water', 'waterUsage']]) {
      const c = E(name);
      await gotoMeter(S, PID, c.bldg, c.mid);
      const btn = S.page.locator('button[onclick^="estimateMissingPeriod(\'' + c.mid + '\'"] >> visible=true').first();
      check((await btn.count()) === 1, c.name + ': the gap row has an Estimate button');
      const onclick = await btn.getAttribute('onclick');
      const [, gs, ge] = /estimateMissingPeriod\('[^']+','([^']+)','([^']+)'\)/.exec(onclick);
      const exp = await S.page.evaluate((a) => {
        const b = getUDBldg(udSelProjId, udSelBldgId);
        const m = b.meters.find((x) => x.id === a.mid);
        const sorted = m.bills.slice().sort((x, y) => _parseISO(x.start) - _parseISO(y.start));
        const prev = sorted.find((x) => x.end === a.gs), next = sorted.find((x) => x.start === a.ge);
        const owner = _computeMissingPeriodEstimate(prev, next, m.commodity, m.inclusive !== false, a.gs, a.ge, m.bills);
        const incl = m.inclusive !== false;
        const pd = calcDays(prev.start, prev.end, incl), nd = calcDays(next.start, next.end, incl), gd = calcDays(a.gs, a.ge, incl);
        const pu = m.commodity === 'Electric' ? parseFloat(prev.kwh) : m.commodity === 'Gas' ? resolveGasUsageTherms(prev) : parseFloat(prev.waterUsage);
        const nu = m.commodity === 'Electric' ? parseFloat(next.kwh) : m.commodity === 'Gas' ? resolveGasUsageTherms(next) : parseFloat(next.waterUsage);
        return { owner: { estUsage: owner.estUsage, estCost: owner.estCost, field: owner.field, error: owner.error }, pd, nd, gd, pu, nu, dp: owner.estDp, prevStart: prev.start, nextEnd: next.end, nextPrev: next.previouslyBilled || '' };
      }, { mid: c.mid, gs, ge });
      const own = (((exp.pu + exp.nu) / (exp.pd + exp.nd)) * exp.gd).toFixed(exp.dp);
      check(!exp.owner.error && exp.owner.estUsage === own, c.name + ': owner estimate ' + exp.owner.estUsage + ' = day-weighted average (' + exp.pu + ' + ' + exp.nu + ') / (' + exp.pd + ' + ' + exp.nd + ' days) x ' + exp.gd + ' gap days = ' + own);
      const r = await act(S, derivedRe, async () => { await btn.click(); await confirmYes(S); await sleep(400); });
      const bp = billPath(c.bldg, c.mid, '');
      const added = Object.keys(r.ka[c.bldg].meters[c.mid].bills).filter((k) => !(k in r.kb[c.bldg].meters[c.mid].bills));
      const gone = Object.keys(r.kb[c.bldg].meters[c.mid].bills).filter((k) => !(k in r.ka[c.bldg].meters[c.mid].bills));
      check(added.length === 1 && gone.length === 0, c.name + ': Estimate adds exactly one bill and removes none (added ' + added.length + ', removed ' + gone.length + ')');
      const est = added.length ? r.ka[c.bldg].meters[c.mid].bills[added[0]] : {};
      const otherPaths = r.util.filter((p) => added.length === 0 || p.indexOf(bp + added[0]) !== 0);
      check(otherPaths.length === 0, c.name + ': Estimate changes no other bill or field (other changed paths: ' + fmtList(otherPaths) + ')');
      check(est.estimated === true && est.start === gs && est.end === ge && String(est[exp.owner.field]) === exp.owner.estUsage, c.name + ': the new row is marked estimated, spans ' + gs + ' to ' + ge + ' and stores ' + exp.owner.field + ' ' + JSON.stringify(est[exp.owner.field]) + ' (owner ' + exp.owner.estUsage + ')');
      if (c.kind === 'Electric') check(est.totalCost === exp.nextPrev && exp.nextPrev === '5000.00', c.name + ': total cost = the next bill Previously Billed (' + JSON.stringify(est.totalCost) + ')');
      else check(est.totalCost === undefined && exp.owner.estCost === null, c.name + ': no cost is invented when the next bill prints no Previously Billed (' + JSON.stringify(est.totalCost) + ')');
      check(r.auditAdded === 1 && r.auditNew[0].action === 'add' && r.auditNew[0].source === 'estimate', c.name + ': one audit entry "add" from source estimate (added ' + r.auditAdded + ')');
      check(r.others.length === 0, c.name + ': Estimate changes no other data key');
      const gapGone = await S.page.locator('tr.ud-bill-gap-row[data-gap-later="' + ge + '"] >> visible=true').count();
      check(gapGone === 0, c.name + ': the gap row is gone after the estimate');
      // delete of the estimate is covered below (undo scope); keep it for the delete step
      c.estId = added[0];
    }
    {
      const c = E('propane');
      await gotoMeter(S, PID, c.bldg, c.mid);
      const n = await S.page.locator('button[onclick^="estimateMissingPeriod(\'' + c.mid + '\'"] >> visible=true').count();
      check(n === 0, 'propane: no Estimate button (delivery based, no estimate) (' + n + ' buttons)');
    }

    // ======================== CHECK 7 UNDO SCOPE: delete one bill per commodity; only that bill leaves
    console.log('[S3] 7 UNDO SCOPE, delete');
    for (const c of cases) {
      await gotoMeter(S, PID, c.bldg, c.mid);
      const id = rid(c.mid, '2025-06');
      const del = rowBtn(S, 'deleteBillRow', c.mid, id);
      // cancel first: nothing changes
      let r = await act(S, derivedRe, async () => { await del.click(); await S.page.waitForSelector('#confirmModal.open'); await S.page.locator('#confirmModal .modal-ftr button').first().click(); });
      check(r.util.length === 0 && r.auditAdded === 0, c.name + ' delete ' + id + ': Cancel in the confirm dialog changes nothing');
      r = await act(S, derivedRe, async () => { await del.click(); await confirmYes(S); await sleep(300); });
      const gone = Object.keys(r.kb[c.bldg].meters[c.mid].bills).filter((k) => !(k in r.ka[c.bldg].meters[c.mid].bills));
      const outside = r.util.filter((p) => p.indexOf(billPath(c.bldg, c.mid, id)) !== 0);
      check(gone.length === 1 && gone[0] === id && outside.length === 0, c.name + ' delete ' + id + ': only that bill leaves (removed ' + gone.join(',') + '; paths changed outside the bill: ' + fmtList(outside) + ')');
      check(r.others.length === 0, c.name + ' delete: no other data key changed (' + r.others.map((d) => d.key).join(', ') + ')');
      check(r.auditAdded === 1 && r.auditNew[0].action === 'delete', c.name + ' delete: one audit entry "delete" (added ' + r.auditAdded + ')');
      // the estimate row created above can be deleted like any bill
      if (c.estId) {
        const eb = rowBtn(S, 'deleteBillRow', c.mid, c.estId);
        if (await eb.count()) {
          r = await act(S, derivedRe, async () => { await eb.click(); await confirmYes(S); await sleep(300); });
          const g2 = Object.keys(r.kb[c.bldg].meters[c.mid].bills).filter((k) => !(k in r.ka[c.bldg].meters[c.mid].bills));
          check(g2.length === 1 && g2[0] === c.estId && r.util.every((p) => p.indexOf(billPath(c.bldg, c.mid, c.estId)) === 0), c.name + ' delete of the estimated row: only that row leaves');
        } else check(false, c.name + ' the estimated row has a Delete button');
      }
    }

    // ======================== CHECK 5 RELOAD shows the value corrections, and the deletes stay
    console.log('[S3b] 5 RELOAD');
    await S.reload();
    await enter(S);
    for (const e of edited) {
      await gotoMeter(S, PID, e.c.bldg, e.c.mid);
      const cell = await S.page.locator('#billsBodyTbl td[data-vcm-field="' + e.key + '"][data-vcm-rowid="' + e.id + '"] >> visible=true').first().innerText();
      check(Number(cell.replace(/[$,\u2605\u25cf\s]/g, '')) === Number(e.shown), e.c.name + ' reload: the table shows the corrected ' + e.key + ' ' + e.shown + ' (' + JSON.stringify(cell) + ')');
    }
    {
      const { c, id } = panelEdited;
      await gotoMeter(S, PID, c.bldg, c.mid);
      const rb = await S.page.evaluate((a) => { const b = getUDBldg(udSelProjId, udSelBldgId).meters.find((x) => x.id === a.mid).bills.find((x) => x.id === a.id); return { t: b.therms, n: b.naturalGasTherms, owner: resolveGasUsageTherms(b) }; }, { mid: c.mid, id });
      check(rb.owner === 1234 && String(rb.t) === '1234' && String(rb.n) === '1234', 'S3-D2 reload: the panel edit is still stored: therms ' + JSON.stringify(rb.t) + ', naturalGasTherms ' + JSON.stringify(rb.n) + ', resolveGasUsageTherms ' + rb.owner);
    }
    for (const c of cases) {
      await gotoMeter(S, PID, c.bldg, c.mid);
      const gone = await S.page.locator('button[onclick="openBillModal(\'' + c.mid + "','" + rid(c.mid, '2025-06') + '\')"] >> visible=true').count();
      check(gone === 0, c.name + ' reload: the deleted June 2025 bill stays gone (' + gone + ' rows)');
      const f = await facts(S, c.mid, c.id);
      check(factMismatches(f).length === 0, c.name + ' reload: the table equals the owners (' + fmtList(factMismatches(f)) + ')');
    }

    // ======================== Audit log modal: open, close, Clear (cancel, then confirm)
    console.log('[S3b] audit log modal');
    {
      const wantRows = await S.page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '[]').length, AUDIT).catch(() => -1);
      const btn = S.page.locator('button[onclick="openAuditLogModal()"] >> visible=true').first();
      check((await btn.count()) === 1, 'audit log: the History button is on the Utility Data page');
      let r = await act(S, derivedRe, async () => { await btn.click(); await S.page.waitForSelector('#auditLogModal.open'); });
      const rows = await S.page.locator('#auditLogBody tbody tr').count();
      const logLen = (await S.dump())[Object.keys(await S.dump()).find((k) => C.bare(k) === AUDIT)];
      check(r.util.length === 0 && r.others.length === 0 && r.auditAdded === 0 && r.corrAdded === 0, 'audit log: opening the modal writes nothing');
      check(rows === (logLen || []).length && rows > 0, 'audit log: the modal lists one row for each stored entry (' + rows + ' rows, ' + (logLen || []).length + ' stored)');
      void wantRows;
      const actions = await S.page.evaluate(() => [...document.querySelectorAll('#auditLogBody tbody tr td:nth-child(2)')].map((t) => t.innerText.trim()));
      check(actions.some((a) => /Added/.test(a)) && actions.some((a) => /Deleted/.test(a)) && actions.some((a) => /Corrected/.test(a)) && !actions.includes('correction'), 'audit log: the modal shows the estimate (add), delete and value-correction entries (plain label, not the raw word "correction") of this run (' + [...new Set(actions)].join(', ') + ')');
      r = await act(S, derivedRe, async () => { await S.page.locator('#auditLogModal button[onclick="closeAuditLogModal()"] >> visible=true').first().click(); });
      check((await S.page.locator('#auditLogModal.open').count()) === 0 && r.auditAdded === 0, 'audit log: Close hides the modal and writes nothing');
      await btn.click();
      await S.page.waitForSelector('#auditLogModal.open');
      const clear = S.page.locator('#auditLogModal button[onclick="clearAuditLog()"] >> visible=true').first();
      r = await act(S, derivedRe, async () => { await clear.click(); await S.page.waitForSelector('#confirmModal.open'); await S.page.locator('#confirmModal .modal-ftr button').first().click({ timeout: 5000 }); });
      check(r.auditAdded === 0 && r.util.length === 0, 'audit log: Clear then Cancel keeps every entry');
      r = await act(S, derivedRe, async () => { await clear.click(); await confirmYes(S); await sleep(300); });
      const after = (await S.dump())[Object.keys(await S.dump()).find((k) => C.bare(k) === AUDIT)];
      check(r.util.length === 0 && r.others.length === 0 && (after || []).length === 0, 'audit log: Clear then Confirm empties only the audit log (utility data paths changed ' + r.util.length + ', other keys ' + r.others.length + ', entries left ' + (after || []).length + ')');
    }

    check(S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, '1 LOAD: no console or page error in the synthetic run (' + S.loadErrors.concat(S.errors, S.pageErrors).slice(0, 3).join(' | ') + ')');
  } finally {
    await S.close();
  }
}

// ---- real data: read-only, counts only. Checks 1, 2 (owners), 3 (open + Save with no edit) in a throwaway profile ----
async function realRun(srv) {
  console.log('[S3] real-data mode (read-only; counts only): ' + path.basename(REAL));
  const S = await lib.openApp('s3-real', REPO, srv.base);
  try {
    const data = JSON.parse(fs.readFileSync(REAL, 'utf8'));
    await S.restore(data);
    await enter(S);
    const derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    await S.takeWrites();
    const gate = !process.argv[2]; // the gate run is the short run
    // Pick, per commodity, the bills of the first meters found (project, building, meter ids stay in the page).
    const picks = await S.page.evaluate((limit) => {
      const out = { Electric: [], Gas: [], Propane: [], Water: [] };
      DB.get('en_projects', []).forEach((p) => {
        (typeof getUDBldgs === 'function' ? getUDBldgs(p.id) : []).forEach((b) => (b.meters || []).forEach((m) => {
          if (!out[m.commodity] || !(m.bills || []).length) return;
          if (out[m.commodity].length >= limit.meters) return;
          out[m.commodity].push({ p: p.id, b: b.id, m: m.id, ids: [m.bills[0].id, m.bills[m.bills.length - 1].id].filter((x, i, a) => a.indexOf(x) === i) });
        }));
      });
      return out;
    }, { meters: gate ? 1 : 3 });
    const counts = { meters: 0, bills: 0, mismatches: 0, noEditSaves: 0 };
    const snaps = [];
    for (const comm of Object.keys(picks)) {
      for (const pk of picks[comm]) {
        counts.meters++;
        await S.page.evaluate(() => sv('utility', document.querySelector('.s-item[onclick*="\'utility\'"]')));
        await S.page.evaluate((a) => { udSelectProj(a.p); udSelectBldg(a.b); udSelectMeter(a.m); }, pk);
        await sleep(700);
        for (const id of pk.ids) {
          counts.bills++;
          const f = await S.page.evaluate(tableFactsInPage, { mid: pk.m, id });
          const bad = factMismatches(f);
          if (bad.length) { counts.mismatches++; console.log('  FAIL: real data ' + comm + ' bill: ' + bad.join(' | ')); }
          const btn = rowBtn(S, 'openBillModal', pk.m, id);
          if (!(await btn.count())) continue;
          await S.snapshot('realBefore');
          await openEdit(S, pk.m, id);
          await saveEdit(S);
          await sleep(500);
          await S.snapshot('realAfter');
          counts.noEditSaves++;
          const d = (await S.diffSnapshots('realBefore', 'realAfter', derivedRe)).map((x) => x.key.replace(/^[0-9a-f-]{36}::/, '').replace(/_\d{6,}.*$/, '_<id>') + ' ' + x.paths.slice(0, 2).join('; '));
          const dataDiffs = d.filter((x) => !/^en_utility_audit_log/.test(x));
          const auditOnly = d.length - dataDiffs.length;
          if (dataDiffs.length) console.log('  FAIL: real data ' + comm + ' no-edit Save changed: ' + dataDiffs.slice(0, 3).join(' | '));
          check(dataDiffs.length === 0, 'real data ' + comm + ': open + Save with no edit changes no bill data (1 bill)');
          check(auditOnly === 0, 'DEFECT? real data ' + comm + ': open + Save with no edit adds no audit entry (' + auditOnly + ' audit key change)');
          snaps.push(comm);
        }
      }
    }
    console.log('[S3] real data: ' + counts.meters + ' meters, ' + counts.bills + ' bills opened, ' + counts.noEditSaves + ' no-edit saves; commodities ' + JSON.stringify(Object.fromEntries(Object.keys(picks).map((k) => [k, picks[k].length]))));
    check(counts.mismatches === 0, 'real data: every opened bill row equals its owners (days, month, rate, total): ' + counts.mismatches + ' mismatches in ' + counts.bills + ' bills');
    check(S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, 'real data: no console or page error (' + S.loadErrors.concat(S.errors, S.pageErrors).length + ')');
  } finally {
    await S.close();
  }
}

(async () => {
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await syntheticRun(srv);
    if (REAL && !SYNTH_ONLY) await realRun(srv);
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
  }
  console.log('[S3b] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
