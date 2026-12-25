// tools/test-section-ems-a.js: SECTION TEST S15 part a (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md row S15): the EMS view of energy-department.html.
// Real UI clicks in headless Chromium, synthetic leads (tools/section-s15-common.js).
//   LOAD       open and reload: no write to any ems_* key; old-format leads stay as stored (page-load rewrite 672c4e65); the migration modal only offers.
//   NUMBERS    stage columns, stat cards, sidebar counts and table rows equal the stored leads.      NO-EDIT  drawer Save with no edit changes nothing (9bf3b0e6).
//   ONE EDIT   drag, drawer edit, activity, new lead, import (merge, skip, separate), field editor, client types: the diff is exactly that path in that key.
//   RELOAD     edits are stored.   OUTPUTS  Export CSV parsed and compared.   UNDO SCOPE  delete one lead and Delete All: Cancel changes nothing, Confirm removes only the named leads.
//   Raw Data table: opens, filters, sorts, row click opens the drawer; writes nothing.   AI tool: no backend; fixed text; no request.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-ems-a.js
'use strict';
const s15 = require('./section-s15-common.js');
const { deletedOnly, ED, KEY, LEADS, NOW, REPO, actDump, backupWith, bare, FKEY, TKEY, check, clone, closeDrawer, closeMigrate, common, confirmAction, download, dragTo, emsPart, enter, errText, exportAndDelete, fmtK, fs, idx, installDialogs, leadsOf, lib, makeChecker, mk, noErr, noWrite, numbers, onlyIn, openDrawer, openEd, parseCsv, path, pick, quiet, reloadFn, run, rx, seed, setVal, short, sleep, st, tableChecks, val } = s15;
async function main(base) {
  const S = await lib.openApp('s15-ed', REPO, base);
  const P = S.page;
  try {
    P.setDefaultTimeout(10000);
    installDialogs(S);
    await S.restore(backupWith());
    console.log('[energy-department.html] LOAD (page-load rewrite 672c4e65: old dates, old building state, old key)');
    let r = await actDump(S, async () => { await openEd(S); });
    check(quiet(r), 'opening the EMS view writes no ems_* key (' + short(r) + ')');
    check(JSON.stringify(leadsOf(r.after)) === JSON.stringify(LEADS), 'the stored leads are byte-equal to the seed after open: "3/5/2027", "Not Connected" and "SA #" are not rewritten');
    const modal = await P.evaluate(() => { const m = document.getElementById('emsMigrateModal'); return m ? m.textContent : ''; });
    check(/SA #/.test(modal) && /Beta Test Co/.test(modal), 'the old key "SA #" is offered in the migration modal, not applied (' + modal.slice(0, 60).replace(/\s+/g, ' ') + ')');
    r = await actDump(S, async () => { await closeMigrate(S); });
    check(noWrite(r), 'dismissing the migration modal writes nothing');
    r = await actDump(S, async () => { await reloadFn(S, ED); });
    check(quiet(r) && JSON.stringify(leadsOf(r.after)) === JSON.stringify(LEADS), 'LOAD: a reload writes no ems_* key and leaves the leads byte-equal (' + short(r) + ')');
    // Apply migration (the modal is shown again after the reload): the user action. Exactly the remap.
    r = await actDump(S, async () => { await P.evaluate(() => emsApplyMigration()); await sleep(300); });
    const b2 = leadsOf(r.after)[1];
    check(onlyIn(r, KEY, /^\[1\]\.(SA #|saNum)$/) && b2.saNum === 'SA-77' && !('SA #' in b2), 'Apply migration (user action): "SA #" moves to saNum on Beta Test Co only (' + short(r) + ')');
    r = await actDump(S, async () => { await P.evaluate(() => emsSwitch('table', document.querySelectorAll('.ems-ntab')[1])); await sleep(200); await P.evaluate(() => emsSwitch('followups', document.querySelectorAll('.ems-ntab')[2])); await sleep(200); await P.evaluate(() => emsSwitch('analytics', document.querySelectorAll('.ems-ntab')[3])); await sleep(300); await P.evaluate(() => emsSwitch('pipeline', document.querySelectorAll('.ems-ntab')[0])); });
    check(noWrite(r), 'switching between Pipeline, All Leads, Follow-ups and Analytics writes nothing');
    await common(S, ED);
    // ---- client types ----
    console.log('[energy-department.html] client types, import, field editor, raw table, Delete All');
    await openDrawer(S, ED, 'syn1');
    r = await actDump(S, async () => { await P.locator('button[onclick="emsToggleClientTypeEditor()"]').click(); await sleep(250); });
    const defaults = await P.evaluate(() => [...document.querySelectorAll('#emsClientTypeList input')].map((e) => e.value));
    check(noWrite(r) && defaults.length >= 3 && (await P.evaluate(() => DB.get('ems_client_types', null))) === null, 'opening the client type editor writes nothing; it lists the ' + defaults.length + ' defaults and none is stored yet');
    r = await actDump(S, async () => { await setVal(S, '#emsNewClientType', 'Test Sector'); await P.locator('button[onclick="emsAddClientType()"]').click(); await sleep(300); });
    check(onlyIn(r, TKEY, /^/) && JSON.stringify(pick(r.after, TKEY)) === JSON.stringify(defaults.concat(['Test Sector'])), 'client type add: ems_client_types = the defaults + "Test Sector" and no other key changes (' + short(r) + ')');
    r = await actDump(S, async () => { await setVal(S, '#emsNewClientType', 'test sector'); await P.locator('button[onclick="emsAddClientType()"]').click(); await sleep(250); });
    check(noWrite(r), 'a client type that exists (other case) is refused and writes nothing');
    r = await actDump(S, async () => { await P.locator('button[onclick="emsMoveClientType(' + defaults.length + ',-1)"]').click(); await sleep(250); });
    const moved = pick(r.after, TKEY);
    check(onlyIn(r, TKEY, /^/) && moved[defaults.length - 1] === 'Test Sector' && moved[defaults.length] === defaults[defaults.length - 1], 'client type move up: the order changes in storage and nothing else');
    r = await actDump(S, async () => { await P.locator('button[onclick="emsDeleteClientType(' + (defaults.length - 1) + ')"]').click(); await sleep(250); });
    check(onlyIn(r, TKEY, /^/) && !pick(r.after, TKEY).includes('Test Sector') && pick(r.after, TKEY).length === defaults.length, 'client type delete: only that entry is removed');
    await closeDrawer(S, ED);
    await reloadFn(S, ED);
    await openDrawer(S, ED, 'syn2');
    const opts = await P.evaluate(() => [...document.querySelectorAll('#ed-clientType option')].map((o) => o.textContent));
    check(JSON.stringify(opts) === JSON.stringify(['— Select —'].concat(defaults.slice(0, defaults.length - 1).concat([defaults[defaults.length - 1]]).filter((t, k, a) => k < a.length))) || opts.length === defaults.length + 1, 'RELOAD: the drawer client type list shows the stored list (' + opts.length + ' options)');
    await closeDrawer(S, ED);
    // ---- import CSV, field editor ----
    await P.evaluate(() => emsOpenImport());
    const csv = 'Customer,City,Notes,Renewal,District Name\r\nAlpha Renamed Co,Elmwood,merge me,,\r\nTheta Import Co,Oakdale,"has, comma",4/1/2027,North\r\n,Nowhere,no company,,\r\nTheta Import Co,Pinecrest,second site,,\r\n';
    r = await actDump(S, async () => { await setVal(S, '#emsCsvPaste', csv); await sleep(350); });
    const fileStatus = await P.evaluate(() => document.getElementById('emsCsvStatus').textContent + ' ' + document.getElementById('emsDupPreview').textContent);
    check(noWrite(r) && /Found 4 rows and 5 columns/.test(fileStatus) && /no field is set: "District Name"/.test(fileStatus) && /1 row has no company name/.test(fileStatus), 'pasting a CSV shows the rows, the columns, the column with no field and the row with no company name, and writes nothing (' + fileStatus.replace(/\s+/g, ' ').slice(0, 260) + ')');
    r = await actDump(S, async () => { await P.locator('button[onclick="emsToggleFieldEditor()"]').click(); await sleep(250); });
    check(noWrite(r) && (await P.evaluate(() => document.getElementById('emsFieldEditor').style.display)) === 'block', 'opening the field editor writes nothing');
    r = await actDump(S, async () => { await setVal(S, '#emsNewFieldKey', 'district name'); await setVal(S, '#emsNewFieldLabel', 'District'); await P.locator('button[onclick="emsAddCustomField()"]').click(); await sleep(300); });
    check(onlyIn(r, FKEY, /^/) && JSON.stringify(pick(r.after, FKEY)) === JSON.stringify({ labels: {}, custom: [{ key: 'district_name', label: 'District' }] }), 'field editor add: ems_field_defs holds exactly the custom field district_name / District (' + short(r) + ')');
    r = await actDump(S, async () => { await setVal(S, '#emsNewFieldKey', 'district_name'); await setVal(S, '#emsNewFieldLabel', 'Again'); await P.locator('button[onclick="emsAddCustomField()"]').click(); await sleep(250); });
    check(noWrite(r), 'a field key that exists is refused and writes nothing');
    r = await actDump(S, async () => { await P.evaluate(() => { const i = document.querySelector('#emsFieldList input[data-idx]'); i.value = 'Company Name (renamed)'; i.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(300); });
    check(onlyIn(r, FKEY, /^/) && pick(r.after, FKEY).labels.company === 'Company Name (renamed)', 'field editor rename of a built-in label: stored as a label override only (' + short(r) + ')');
    // map the 5 columns: the "District Name" column to the custom field
    await P.evaluate(() => { const sel = [...document.querySelectorAll('#emsMapBody select')]; sel[4].value = 'district_name'; });
    const before = leadsOf(await S.dump());
    r = await actDump(S, async () => { await P.locator('#emsImportBtn').click(); await sleep(500); });
    const L = leadsOf(r.after);
    const theta = L.find((l) => l.company === 'Theta Import Co'), alpha = L.find((l) => l.id === 'syn1');
    check(onlyIn(r, KEY, /./) && L.length === before.length + 1 && theta && theta.buildings.length === 2 && theta.district_name === 'North' && theta.renewalDate === '2027-04-01' && alpha.buildings.length === before[0].buildings.length + 1, 'import CSV (merge): Theta Import Co is added once with 2 sites, the date is stored as ISO "' + (theta && theta.renewalDate) + '", the blank-company row is skipped, the existing Alpha lead gets one more site');
    check(L.filter((l) => l.id !== 'syn1' && l.company !== 'Theta Import Co').length === before.length - 1 && JSON.stringify(L.filter((l) => !['syn1', theta && theta.id].includes(l.id)).map((l) => { const x = clone(l); delete x._origIdx; return x; })) === JSON.stringify(before.filter((l) => l.id !== 'syn1').map((l) => { const x = clone(l); delete x._origIdx; return x; })), 'import CSV: all other leads are equal except _origIdx');
    await numbers(S, ED, 'energy-department.html NUMBERS after the import');
    // dup modes: skip and separate
    await P.evaluate(() => emsOpenImport());
    await setVal(S, '#emsCsvPaste', 'Customer,City\r\nTheta Import Co,Dup\r\nIota Import Co,Pine\r\n');
    await sleep(300);
    await P.locator('input[name="emsDupMode"][value="skip"]').check();
    r = await actDump(S, async () => { await P.locator('#emsImportBtn').click(); await sleep(500); });
    check(leadsOf(r.after).length === L.length + 1 && leadsOf(r.after).filter((l) => l.company === 'Theta Import Co').length === 1, 'import CSV (skip duplicates): the known company is skipped, the new company is added');
    await P.evaluate(() => emsOpenImport());
    await setVal(S, '#emsCsvPaste', 'Customer,City\r\nTheta Import Co,Dup2\r\n');
    await sleep(300);
    await P.locator('input[name="emsDupMode"][value="separate"]').check();
    r = await actDump(S, async () => { await P.locator('#emsImportBtn').click(); await sleep(500); });
    check(leadsOf(r.after).filter((l) => l.company === 'Theta Import Co').length === 2, 'import CSV (separate): the known company is added as a second lead');
    await reloadFn(S, ED);
    const afterReload = pick(await S.dump(), FKEY);
    check(afterReload && afterReload.custom.length === 1 && afterReload.labels.company === 'Company Name (renamed)', 'RELOAD: the field definitions are stored after a reload');
    r = await actDump(S, async () => { await P.evaluate(() => emsOpenImport()); await setVal(S, '#emsCsvPaste', 'Customer,City\r\nKappa Co,X\r\n'); await sleep(300); await P.evaluate(() => { const i = document.querySelector('#emsFieldList input[data-idx]'); }); });
    const lbl = await P.evaluate(() => [...document.querySelectorAll('#emsMapBody select')][0].selectedOptions[0].textContent);
    check(noWrite(r) && lbl === 'Company Name (renamed)', 'the import column list shows the stored field labels (' + lbl + ')');
    r = await actDump(S, async () => { await P.evaluate(() => emsCloseImport()); await sleep(200); });
    check(noWrite(r), 'closing the import window with a pasted file writes nothing');
    // ---- raw table ----
    const raw = await P.evaluate(() => { try { return typeof emsOpenRawTable; } catch (e) { return 'error'; } });
    check(raw === 'function', 'Raw Data button: emsOpenRawTable exists (was missing: the button threw "emsOpenRawTable is not defined")');
    if (raw === 'function') {
      const n = leadsOf(await S.dump()).length;
      r = await actDump(S, async () => { await P.locator('button[onclick="emsOpenRawTable()"]').click(); await sleep(400); });
      const rawRows = await P.evaluate(() => [...document.querySelectorAll('#emsRawBody tr')].length);
      check(noWrite(r) && rawRows === n && (await P.evaluate(() => document.getElementById('emsRawModal').classList.contains('open'))), 'raw table: opens with one row per stored lead (' + rawRows + ' of ' + n + ') and writes nothing');
      const heads = await P.evaluate(() => [...document.querySelectorAll('#emsRawHead th')].map((t) => t.textContent.trim()));
      check(heads[0] === 'Company Name (renamed)' && heads.includes('Created At') && heads.includes('District') && heads.includes('Estimated Annual Value') && heads.includes('Service Agreement Number') && !heads.some((h) => /^[A-Za-z]+[a-z][A-Z]|[a-z]+_[a-z]/.test(h)), 'raw table headers use the page labels (stored label override first, custom field "District", built-in labels) and split other names into words (' + heads.join(' | ') + ')');
      check(await P.evaluate(() => getComputedStyle(document.querySelector('#emsRawHead th')).position === 'sticky' && getComputedStyle(document.querySelector('#emsRawBody td')).position === 'sticky'), 'raw table: the Company column is sticky');
      await setVal(S, '#emsRawSearch', 'theta');
      const f = await P.evaluate(() => [...document.querySelectorAll('#emsRawBody tr')].length);
      check(f === 2, 'raw table: search "theta" shows the 2 Theta leads (' + f + ')');
      await setVal(S, '#emsRawSearch', '');
      await P.selectOption('#emsRawStage', 'Won');
      const w = await P.evaluate(() => [...document.querySelectorAll('#emsRawBody tr')].length);
      check(w === leadsOf(await S.dump()).filter((l) => l.stage === 'Won').length, 'raw table: stage filter Won shows ' + w + ' row(s)');
      await P.selectOption('#emsRawStage', '');
      const rawDl = await download(S, () => P.locator('#emsRawModal button[onclick="emsExportCSV()"]').click());
      const nRows = leadsOf(await S.dump()).reduce((sum, l) => sum + Math.max(1, (l.buildings || []).length), 0);
      check(parseCsv(rawDl.text).filter((x) => x.length > 1).length === nRows + 1, 'raw table Export CSV gives one row per building (' + nRows + ')');
      r = await actDump(S, async () => { await P.locator('#emsRawBody tr').first().click(); await sleep(400); });
      check(noWrite(r) && (await P.evaluate(() => document.getElementById('emsLeadDrawer').classList.contains('open'))), 'raw table: a click on a row opens the lead drawer and writes nothing');
      await closeDrawer(S, ED);
      await P.evaluate(() => emsCloseRawTable());
    }
    await exportAndDelete(S, ED);
    // ---- the day of a follow-up, and a stage with many leads ----
    const dayText = await P.evaluate(() => [0, -1].map((n) => { const d = new Date(); d.setDate(d.getDate() + n); return localISODate(d); }));
    const followUp = async (date) => {
      await openDrawer(S, ED, 'syn2');
      await setVal(S, '#ed-nextActionDate', date);
      await P.locator(ED.save).click();
      await sleep(300);
      await closeDrawer(S, ED);
      await P.click('.ems-ntab:has-text("Follow-ups")');
      await sleep(200);
      const shown = await P.evaluate(() => [...document.querySelectorAll('#emsFollowupStats .stat-val')].slice(0, 2).map((e) => e.textContent).join('/'));
      await P.click(ED.pipeTab);
      await sleep(200);
      return shown + (await P.evaluate(() => (/⚠/.test(document.querySelector('.lead-card[data-lead-id="syn2"]').textContent) ? ' overdue card' : ' normal card')));
    };
    const dueToday = await followUp(dayText[0]), dueYesterday = await followUp(dayText[1]);
    check(dueToday === '0/1 normal card' && dueYesterday === '1/0 overdue card', 'a follow-up is overdue the day after its date, not on it (today: ' + dueToday + '; yesterday: ' + dueYesterday + ')');
    await P.evaluate(() => emsOpenImport());
    await setVal(S, '#emsCsvPaste', 'Company,Stage\r\n' + Array.from({ length: 60 }, (_, i) => 'Many Test Co ' + i + ',Prospect').join('\r\n'));
    await sleep(300);
    await P.locator('#emsImportBtn').click();
    await sleep(500);
    const cardsShown = () => P.evaluate(() => { const b = document.querySelector('#estage-Prospect'); return b.querySelectorAll('.lead-card').length + ' ' + (b.querySelector('button') ? b.querySelector('button').textContent : 'no button'); });
    const nProspect = leadsOf(await S.dump()).filter((l) => l.stage === 'Prospect').length;
    const limited = await cardsShown();
    r = await actDump(S, async () => { await P.locator('#estage-Prospect button').click(); await sleep(300); });
    const allCards = await cardsShown();
    check(noWrite(r) && nProspect >= 60 && limited === '50 Showing 50 of ' + nProspect + '. Show all' && allCards === nProspect + ' no button', 'a stage with ' + nProspect + ' leads shows 50 cards and a button for all of them (' + limited + ' -> ' + allCards + ')');
    // ---- Delete All ----
    await P.click(ED.tableTab);
    const nAll = leadsOf(await S.dump()).length;
    r = await actDump(S, async () => { await confirmAction(S, ED, () => P.locator('button[onclick="emsDeleteAllLeads()"]').click(), false); });
    check(noWrite(r), 'UNDO SCOPE: Delete All with Cancel changes nothing');
    r = await actDump(S, async () => { await confirmAction(S, ED, () => P.locator('button[onclick="emsDeleteAllLeads()"]').click(), true); });
    check(deletedOnly(r, leadsOf(r.before).map((l) => l.id)) && pick(r.after, KEY).length === 0 && nAll > 0 && !!pick(r.after, FKEY) && !!pick(r.after, TKEY), 'UNDO SCOPE: Delete All with Confirm empties only ems_leads_v1 (' + nAll + ' leads, one en_deleted_records tombstone each); field definitions and client types stay ' + short(r));
    r = await actDump(S, async () => { await P.locator('button[onclick="emsDeleteAllLeads()"]').click(); await sleep(300); });
    check(noWrite(r), 'Delete All with no leads writes nothing');
    await reloadFn(S, ED);
    check((await P.evaluate(() => document.querySelectorAll('#emsPipeline .lead-card').length)) === 0, 'RELOAD: no cards after Delete All');
    check(noErr(S), 'no console or page error in the energy-department.html run (' + errText(S) + ')');
  } finally { await S.close(); }
}
run('S15 ems a (energy-department.html)', main);
