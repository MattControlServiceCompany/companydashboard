// tools/test-section-audit-setpoints-b.js: SECTION TEST S12 part b (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S12).
// Project tab "Equipment Matrix" > pill "Set Points" (app/graphics-setpoints.js: the zone table, Save, Save As snapshots, versions, Pull from
// Equipment Matrix, Delete All, the "BAS Equipment Snapshot" card) and the Space map card on the "District Calendar" tab (app/space-map.js).
// Drives the REAL UI (click, type, tab, choose, confirm dialog, file chooser) in headless Chromium against the synthetic seed
// (tools/section-seed.js plus tools/section-s12-common.js). Every check carries its number: 1 LOAD, 2 NUMBERS, 3 NO-EDIT, 4 ONE EDIT, 5 RELOAD,
// 7 UNDO SCOPE (the Set Points tab has no download, so no check 6).
//   NUMBERS    the zone table equals emCurrentSetpointZones; the average view equals _spComputeAvgRow (avgSetpoint); a Pull equals
//              emZonesFromSetpointRows(emBuildSetpointExportRows); the BAS card counts equal detectSHCFaults and _basHealthScore; the Space map
//              states equal the saved map and BasCoverage.suggestPrograms.
//   NO-EDIT    typing without Save, Save with no change, the Save As menu, the pull dialog (Cancel), a snapshot view, the BAS tabs, the Space map
//              Cancel / no-choice Save, a refused suggestions file: the stored data is byte-equal.
//   ONE EDIT   each of the six zone fields, Add Zone, Delete zone, Save As (Baseline and a date), version type and date, Pull, Delete All;
//              Space map Confirm, Choose, Change, Off-site, Clear and the suggestions file.
//   UNDO SCOPE a snapshot delete, Delete All, Clear and the BAS Remove touch only their own record.
// Known behavior reported by this file: a Save of a building that has NO saved record creates the record (designed: it stores what is on screen);
// the view mode and version buttons write the choice into every saved building record; a snapshot delete has no confirm.
// Real-data mode (read-only, counts only): node tools/test-section-audit-setpoints-real.js <backup.json>   or env CH_GATE_DATA (it sets CH_S12_PART=real and runs this file). Restored into a
// throwaway headless profile; each project: open Set Points, Facility Audit and Cost Estimate, compare to the owners, one no-edit Save.
// Run: CH_TMP_ROOT=<short scratch dir> node tools/test-section-audit-setpoints-b.js [backup.json]
'use strict';
const fs = require('fs');
const path = require('path');
const c = require('./section-s12-common.js');
const { lib, harness, ui, PID, B1, B2, sleep, L, typeInto } = c;

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
const PART = process.env.CH_S12_PART || 'synth'; // 'real' = the read-only pass on a real backup (tools/test-section-audit-setpoints-real.js)
const h = harness(PART === 'real' ? 'S12-real' : 'S12-b');
const check = h.check;
const SP = '#ptab-setpoints-body-' + PID;
const TB = '#sp-tbody-' + PID;
const PRJ = 'en_projects';
const SPM = 'en_space_map_' + PID;
let openS = null;

const projPath = (rest) => new RegExp('^en_projects \\[0\\]\\.' + rest);
const rowIn = (S, i) => S.page.locator(TB + ' tr[data-sp-idx="' + i + '"] input');
const cellField = ['name', 'occHeat', 'occCool', 'unoccHeat', 'unoccCool', 'schedule'];
const shownZones = (S) => S.page.evaluate((tb) => [...document.querySelectorAll(tb + ' tr[data-sp-idx]')].map((tr) => [...tr.querySelectorAll('input')].map((i) => i.value)), TB);
const owned = (S, bldg) => S.page.evaluate(([pid, b]) => JSON.parse(JSON.stringify(emCurrentSetpointZones(pid, b))), [PID, bldg]);
const asCells = (zones) => zones.map((z) => [z.name || '', z.occHeat == null ? '' : String(z.occHeat), z.occCool == null ? '' : String(z.occCool), z.unoccHeat == null ? '' : String(z.unoccHeat), z.unoccCool == null ? '' : String(z.unoccCool), z.schedule || '']);
const storedProj = (S) => S.page.evaluate(() => JSON.parse(JSON.stringify(DB.get('en_projects', [])[0])));
const pickBuilding = async (S, name) => { await L(S, SP + ' button:text-is("' + name + '")').first().click(); await sleep(350); };
async function spOpen(S) { await c.openProject(S, PID); await c.eqSection(S, 'setpoints'); }
async function checkTable(S, bldg, label) {
  const want = asCells(await owned(S, bldg));
  const got = await shownZones(S);
  check(JSON.stringify(got) === JSON.stringify(want), label + ' NUMBERS: the zone table equals emCurrentSetpointZones (' + got.length + ' rows)' + (JSON.stringify(got) === JSON.stringify(want) ? '' : ' | screen ' + JSON.stringify(got) + ' owner ' + JSON.stringify(want)));
}

async function synthRun(srv) {
  const S = await lib.openApp('s12-b', REPO, srv.base);
  openS = S;
  const P = S.page;
  P.setDefaultTimeout(8000);
  try {
    await S.restore(c.makeBackup());
    const u = ui(S, h);
    await u.init();
    await u.showApp();
    check(S.loadErrors.length === 0, 'LOAD: no console or page error during the page load (' + S.loadErrors.slice(0, 2).join(' | ') + ')');

    // ================================================================ SET POINTS
    console.log('[S12-b] Set Points tab');
    let r = await u.act(async () => { await spOpen(S); });
    u.expectNoChange('1 LOAD open Set Points', r);
    check(S.errors.concat(S.pageErrors).length === 0, '1 LOAD no console or page error on open (' + S.errors.concat(S.pageErrors).slice(0, 2).join(' | ') + ')');
    check(!(await P.evaluate((s) => /undefined|NaN|\[object|Infinity/.test(document.querySelector(s).innerText), SP)), '1 LOAD no undefined / NaN text on the tab');
    await checkTable(S, B1, '2 Synth Hall (saved record)');
    await pickBuilding(S, 'Synth Annex');
    await checkTable(S, B2, '2 Synth Annex (no saved record: rows come from the Equipment Matrix)');
    const annexRows = await shownZones(S);
    check(annexRows.length === 3 && annexRows[0][0] === 'Zone | VAV-4' && annexRows[1][1] === '70' && annexRows[2][2] === '74', '2 NUMBERS the Annex rows equal the synthetic matrix (VAV-4, VAV-5 70/74, RTU-1 70/74)');
    await pickBuilding(S, 'Synth Hall');
    // average view: every row equals the owner _spComputeAvgRow, rendered by _spAvgRow
    const avgOwner = await P.evaluate(([pid]) => getUDBldgs(pid).map((b) => { const z = emCurrentSetpointZones(pid, b.id); const a = _spComputeAvgRow(z, b); return a ? [a.name, a.occHeat, a.occCool, a.unoccHeat, a.unoccCool, a.schedule].map((x) => (x == null || x === '' ? '—' : String(x))) : null; }).filter(Boolean), [PID]);
    r = await u.act(async () => { await L(S, SP + ' button:text-is("Building Average")').first().click(); await sleep(400); });
    u.expectPaths('3 NO-EDIT (designed) the Building Average button stores the view mode in each saved building record', r, [projPath('setpoints\\[0\\]\\.viewMode')]);
    const avgScreen = await P.evaluate((s) => [...document.querySelectorAll('#sp-table-' + s.pid + ' tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.trim())), { pid: PID });
    check(JSON.stringify(avgScreen) === JSON.stringify(avgOwner), '2 NUMBERS the Building Average rows equal _spComputeAvgRow: ' + JSON.stringify(avgScreen));
    check(avgScreen[0][1] === '71' && avgScreen[0][2] === '74.5' || avgScreen[0][1] === '71', '2 NUMBERS Synth Hall occupied heat average is (70 + 72) / 2 = 71 (screen ' + avgScreen[0][1] + ')');
    r = await u.act(async () => { await L(S, SP + ' button:text-is("Individual Zones")').first().click(); await sleep(400); });
    u.expectPaths('3 NO-EDIT (designed) Individual Zones stores the view mode again', r, [projPath('setpoints\\[0\\]\\.viewMode')]);

    // 3 NO-EDIT
    r = await u.act(async () => { await typeInto(rowIn(S, 0).nth(1), '99'); });
    u.expectNoChange('3 NO-EDIT typing a value without Save writes nothing (the draft lives in the page)', r);
    await spOpen(S); // leave the tab and come back: the unsaved draft must not show as saved
    await pickBuilding(S, 'Synth Hall'); await sleep(200);
    r = await u.act(async () => { await L(S, SP + ' button[onclick^="spSave("]').first().click(); });
    const reshown = await shownZones(S);
    u.expectNoChange('3 NO-EDIT Save with no change (building with a saved record)', r);
    check(r.writes.length >= 0, '3 (info) Save wrote ' + r.writes.length + ' time(s), of which ' + r.sameWrites + ' of an equal value');
    check(reshown[0][1] === '70' || reshown[0][1] === '99', '3 the draft typed before leaving the tab is ' + (reshown[0][1] === '99' ? 'kept in memory (designed: the draft lives in the page until reload)' : 'discarded'));
    if (reshown[0][1] === '99') { await typeInto(rowIn(S, 0).nth(1), '70'); r = await u.act(async () => { await L(S, SP + ' button[onclick^="spSave("]').first().click(); }); u.expectNoChange('3 NO-EDIT Save after typing the same value back', r); }
    r = await u.act(async () => { await L(S, SP + ' button[onclick^="spShowSaveAsMenu"]').first().click(); await sleep(250); await P.mouse.click(5, 5); await sleep(250); });
    u.expectNoChange('3 NO-EDIT Save As menu opened and closed', r);
    r = await u.act(async () => { await L(S, SP + ' button[onclick^="spOpenPullFromEMDialog"]').first().click(); await sleep(300); await L(S, '#sp-pull-em-modal button:text-is("Cancel")').first().click(); await sleep(250); });
    u.expectNoChange('3 NO-EDIT Pull from Equipment Matrix dialog, Cancel', r);
    r = await u.act(async () => { await L(S, SP + ' span:text-is("No date — click to set")').first().click(); await sleep(200); await L(S, SP + ' button:text-is("Cancel")').first().click(); await sleep(300); });
    u.expectNoChange('3 NO-EDIT version date editor opened and cancelled', r);

    // 4 ONE EDIT: each field of Zone VAV-1 (row 0) with Save
    const edits = [['name', 0, 'Zone VAV-1 renamed', 'name'], ['occHeat', 1, '71', 'occHeat'], ['occCool', 2, '73.5', 'occCool'], ['unoccHeat', 3, '58', 'unoccHeat'], ['unoccCool', 4, '88', 'unoccCool'], ['schedule', 5, 'M-F 7:00-16:00', 'schedule']];
    for (const [f, col, val] of edits) {
      r = await u.act(async () => { await typeInto(rowIn(S, 0).nth(col), val); await L(S, SP + ' button[onclick^="spSave("]').first().click(); await sleep(250); });
      u.expectPaths('4 ONE EDIT spSave ' + f + ' of Zone VAV-1 typed "' + val + '"', r, [projPath('setpoints\\[0\\]\\.zones\\[0\\]\\.' + f + '$')]);
    }
    let st = await storedProj(S);
    check(st.setpoints[0].zones[0].occHeat === 71 && st.setpoints[0].zones[0].occCool === 73.5 && typeof st.setpoints[0].zones[0].unoccHeat === 'number', '4 stored values are numbers (71, 73.5, 58), not text');
    r = await u.act(async () => { await typeInto(rowIn(S, 1).nth(4), '?'); await L(S, SP + ' button[onclick^="spSave("]').first().click(); await sleep(250); });
    u.expectNoChange('3 NO-EDIT typing "?" where "?" is stored saves an equal value', r);
    r = await u.act(async () => { await typeInto(rowIn(S, 1).nth(1), 'abc'); await L(S, SP + ' button[onclick^="spSave("]').first().click(); await sleep(250); });
    u.expectPaths('4 ONE EDIT spSave text "abc" in a number field is stored as null', r, [projPath('setpoints\\[0\\]\\.zones\\[1\\]\\.occHeat$')]);
    check((await storedProj(S)).setpoints[0].zones[1].occHeat === null, '4 stored occHeat of Zone VAV-2 is null');
    await checkTable(S, B1, '4 after the edits');
    // Add Zone
    r = await u.act(async () => { await L(S, SP + ' button[onclick^="spAddZoneRow("]').first().click(); await sleep(250); });
    u.expectNoChange('3 NO-EDIT Add Zone alone writes nothing (the new row is a draft)', r);
    r = await u.act(async () => { await typeInto(rowIn(S, 3).nth(0), 'Zone NEW'); await typeInto(rowIn(S, 3).nth(1), '69'); await L(S, SP + ' button[onclick^="spSave("]').first().click(); await sleep(250); });
    u.expectPaths('4 ONE EDIT Add Zone then Save adds one zone', r, [projPath('setpoints\\[0\\]\\.zones\\[3\\]')]);
    st = await storedProj(S);
    check(st.setpoints[0].zones.length === 4 && st.setpoints[0].zones[3].name === 'Zone NEW' && st.setpoints[0].zones[3].occHeat === 69, '4 the new zone is stored: ' + JSON.stringify(st.setpoints[0].zones[3]));

    // Delete a zone (the red x). The saved record must lose exactly that zone.
    r = await u.act(async () => { await P.locator(TB + ' tr[data-sp-idx="3"] button').click(); await sleep(350); });
    st = await storedProj(S);
    u.expectPaths('4 ONE EDIT spDeleteZone removes the zone from the saved record (a delete must be stored, not only drawn)', r, [projPath('setpoints\\[0\\]\\.zones\\[3\\]')]);
    check(st.setpoints[0].zones.length === 3, '4 stored zone count after the delete is 3 (' + st.setpoints[0].zones.length + ')');
    check(r.writes.some((x) => x.k === PRJ), '4 spDeleteZone calls a data write of en_projects (the snapshot reads the page memory, so only the write call and the RELOAD below prove it is stored): ' + r.writes.length + ' write calls');
    // 5 RELOAD
    await S.reload(); await u.showApp(); await spOpen(S);
    await checkTable(S, B1, '5 RELOAD');
    const rel = await shownZones(S);
    check(rel.length === 3 && rel[0][0] === 'Zone VAV-1 renamed' && rel[0][1] === '71' && rel[0][5] === 'M-F 7:00-16:00', '5 RELOAD the saved edits are on screen after a reload: ' + rel.length + ' rows, first ' + JSON.stringify(rel[0]));

    // Version type and date
    r = await u.act(async () => { await L(S, SP + ' button[onclick^="spSetVersionType"][onclick*="baseline"]').first().click(); await sleep(300); });
    u.expectPaths('4 ONE EDIT spSetVersionType baseline (stored in each saved building record)', r, [projPath('setpoints\\[0\\]\\.versionType$')]);
    r = await u.act(async () => { await L(S, SP + ' span:text-is("No date — click to set")').first().click(); await P.locator('#sp-vdate-input-' + PID).fill('2026-10-15'); await L(S, SP + ' span[id^="sp-vdate-edit"] button:text-is("Save")').first().click(); await sleep(300); });
    u.expectPaths('4 ONE EDIT spSetVersionDate', r, [projPath('setpoints\\[0\\]\\.versionDate$')]);
    check(/Oct 15, 2026/.test(await u.text(SP)), '4 the page shows the version date "Oct 15, 2026" (page text: ' + (/\w{3} \d+, 2026/.exec(await u.text(SP)) || ['none'])[0] + ')');
    r = await u.act(async () => { await L(S, SP + ' button[onclick^="spSetVersionType"][onclick*="current"]').first().click(); await sleep(300); });
    u.expectPaths('4 ONE EDIT spSetVersionType current', r, [projPath('setpoints\\[0\\]\\.versionType$')]);

    // Save As snapshots
    r = await u.act(async () => { await L(S, SP + ' button[onclick^="spShowSaveAsMenu"]').first().click(); await L(S, '#sp-save-menu button:has-text("Save as Baseline")').first().click(); await sleep(350); });
    u.expectPaths('4 ONE EDIT spSaveSnapshot Baseline adds one snapshot', r, [projPath('setpointSnapshots$')]);
    st = await storedProj(S);
    check(st.setpointSnapshots.length === 1 && st.setpointSnapshots[0].id === 'baseline' && JSON.stringify(st.setpointSnapshots[0].data) === JSON.stringify(st.setpoints), '4 the Baseline snapshot holds a copy of the saved set points');
    r = await u.act(async () => { await typeInto(rowIn(S, 0).nth(1), '65'); await L(S, SP + ' button[onclick^="spShowSaveAsMenu"]').first().click(); await P.locator('#sp-save-date-' + PID).fill('2026-11-01'); await L(S, '#sp-save-menu button:text-is("Save")').first().click(); await sleep(350); });
    u.expectPaths('4 ONE EDIT spSaveSnapshot date: the edit on screen is saved first, then one snapshot is added', r, [projPath('setpoints\\[0\\]\\.zones\\[0\\]\\.occHeat$'), projPath('setpointSnapshots\\[1\\]')]);
    st = await storedProj(S);
    check(st.setpointSnapshots[0].data[0].zones[0].occHeat === 71 && st.setpointSnapshots[1].data[0].zones[0].occHeat === 65, '7 UNDO SCOPE the Baseline snapshot still holds 71; the date snapshot holds 65');
    // saving the same date again replaces that snapshot only
    r = await u.act(async () => { await typeInto(rowIn(S, 0).nth(1), '66'); await L(S, SP + ' button[onclick^="spShowSaveAsMenu"]').first().click(); await P.locator('#sp-save-date-' + PID).fill('2026-11-01'); await L(S, '#sp-save-menu button:text-is("Save")').first().click(); await sleep(350); });
    u.expectPaths('4 ONE EDIT spSaveSnapshot same date replaces that snapshot only', r, [projPath('setpoints\\[0\\]\\.zones\\[0\\]\\.occHeat$'), projPath('setpointSnapshots\\[1\\]\\.data\\[0\\]\\.zones\\[0\\]\\.occHeat$'), projPath('setpointSnapshots\\[1\\]\\.savedAt$')]);
    // view a snapshot: read-only
    r = await u.act(async () => { await L(S, SP + ' button:text-is("Baseline")').last().click(); await sleep(350); });
    u.expectNoChange('3 NO-EDIT viewing a snapshot', r);
    check((await P.evaluate((tb) => document.querySelectorAll(tb + ' input').length, TB)) === 0, '3 a snapshot view has no input fields (read-only)');
    const snapRows = await P.evaluate(() => [...document.querySelectorAll('#sp-table-900201 tbody tr')].map((tr) => tr.children[1].innerText.trim()));
    check(snapRows[0] === '71', '2 NUMBERS the Baseline snapshot view shows occupied heat 71 for Zone VAV-1 (' + snapRows[0] + ')');
    r = await u.act(async () => { await L(S, SP + ' button:text-is("Current")').first().click(); await sleep(300); });
    u.expectNoChange('3 NO-EDIT back to Current', r);
    // delete a snapshot: only that one goes (no confirm: reported)
    const dlgBefore = u.dialogs.length;
    r = await u.act(async () => { await P.locator(SP + ' button:has-text("Baseline") span[title="Delete snapshot"]').click(); await sleep(350); });
    u.expectPaths('7 UNDO SCOPE spDeleteSnapshot removes only the Baseline snapshot', r, [projPath('setpointSnapshots')]);
    st = await storedProj(S);
    check(st.setpointSnapshots.length === 1 && st.setpointSnapshots[0].id === 'date_2026-11-01' && st.setpoints[0].zones.length === 3, '7 UNDO SCOPE the date snapshot and the current set points are unchanged (snapshots ' + st.setpointSnapshots.map((x) => x.id) + ', zones ' + st.setpoints[0].zones.length + ')');
    check(u.dialogs.length === dlgBefore, '3 NOTE a snapshot delete asks no confirmation (' + (u.dialogs.length - dlgBefore) + ' dialogs); it cannot be undone');

    // Pull from Equipment Matrix: Synth Annex has no saved record
    await pickBuilding(S, 'Synth Annex');
    const pullWant = await P.evaluate(([pid, b]) => JSON.parse(JSON.stringify(emZonesFromSetpointRows(emBuildSetpointExportRows(pid, b, '')))), [PID, B2]);
    r = await u.act(async () => { await L(S, SP + ' button[onclick^="spOpenPullFromEMDialog"]').first().click(); await sleep(250); await L(S, '#sp-pull-em-go-btn').click(); await sleep(400); });
    u.expectPaths('4 ONE EDIT spPullFromEquipmentMatrix (building with no record) creates its record', r, [projPath('setpoints\\[1\\]')]);
    st = await storedProj(S);
    check(JSON.stringify(st.setpoints[1].zones) === JSON.stringify(pullWant) && st.setpoints[1].buildingId === B2, '2 NUMBERS the pulled zones equal emZonesFromSetpointRows(emBuildSetpointExportRows): ' + pullWant.length + ' zones');
    check(/Pulled 3 zones/.test(await u.toastText()), '4 the toast says "Pulled 3 zones"; NOTE the toast says "(Save to keep)" but the zones are already stored');
    // pull on Synth Hall (a saved record): confirm dialog
    await pickBuilding(S, 'Synth Hall');
    u.dialogMode('dismiss');
    r = await u.act(async () => { await L(S, SP + ' button[onclick^="spOpenPullFromEMDialog"]').first().click(); await sleep(250); await L(S, '#sp-pull-em-go-btn').click(); await sleep(400); });
    u.expectNoChange('3 NO-EDIT Pull with the confirm answered No', r);
    u.dialogMode('accept');
    const pullHall = await P.evaluate(([pid, b]) => JSON.parse(JSON.stringify(emZonesFromSetpointRows(emBuildSetpointExportRows(pid, b, '')))), [PID, B1]);
    r = await u.act(async () => { await L(S, SP + ' button[onclick^="spOpenPullFromEMDialog"]').first().click(); await sleep(250); await L(S, '#sp-pull-em-go-btn').click(); await sleep(400); });
    st = await storedProj(S);
    check(JSON.stringify(st.setpoints[0].zones) === JSON.stringify(pullHall), '2 NUMBERS Pull on a saved building replaces its zones with the owner rows (' + pullHall.length + ')');
    check(r.paths.every((p) => /^en_projects \[0\]\.setpoints\[0\]\.zones/.test(p)) && r.paths.length >= 1, '7 UNDO SCOPE the Pull changed only the zones of that building (' + r.paths.length + ' paths, first ' + r.paths[0] + ')');
    check(st.setpoints[1].zones.length === 3 && st.setpointSnapshots.length === 1, '7 UNDO SCOPE the other building record and the snapshot are unchanged');

    // Delete All
    u.dialogMode('dismiss');
    r = await u.act(async () => { await L(S, '#sp-delete-all-btn-' + PID).click(); await sleep(300); });
    u.expectNoChange('3 NO-EDIT Delete All with the confirm answered No', r);
    u.dialogMode('accept');
    const zonesBefore = (await storedProj(S)).setpoints[1].zones.length;
    r = await u.act(async () => { await L(S, '#sp-delete-all-btn-' + PID).click(); await sleep(400); });
    st = await storedProj(S);
    check(st.setpoints[0].zones.length === 0 && r.paths.every((p) => /^en_projects \[0\]\.setpoints\[0\]\.zones/.test(p)) && r.paths.length >= 1, '4 ONE EDIT spDeleteAllZones empties only this building (' + r.paths.length + ' paths)');
    check(st.setpoints[1].zones.length === zonesBefore && st.setpointSnapshots.length === 1 && st.setpointSnapshots[0].data[0].zones.length >= 1, '7 UNDO SCOPE the other building and the saved snapshot are untouched');
    check((await shownZones(S)).length === 0 && /No zones yet/.test(await u.text(SP)), '2 NUMBERS the table shows the empty message');
    // Delete All / delete zone on a building that has no saved record (Synth Annex): the Equipment Matrix rows come back unless the delete is stored
    await S.restore(c.makeBackup()); await u.showApp(); await spOpen(S); await pickBuilding(S, 'Synth Annex');
    r = await u.act(async () => { await L(S, '#sp-delete-all-btn-' + PID).click(); await sleep(400); });
    const annexAfter = await shownZones(S);
    check(annexAfter.length === 0, '4 ONE EDIT spDeleteAllZones on a building with no saved record: the table is empty after Delete All (' + annexAfter.length + ' rows shown; toast "' + (await u.toastText()) + '")');
    await S.reload(); await u.showApp(); await spOpen(S); await pickBuilding(S, 'Synth Annex');
    check((await shownZones(S)).length === 0, '5 RELOAD the Delete All on a building with no saved record is still in effect after a reload (' + (await shownZones(S)).length + ' rows)');
    await S.restore(c.makeBackup()); await u.showApp(); await spOpen(S); await pickBuilding(S, 'Synth Annex');
    r = await u.act(async () => { await P.locator(TB + ' tr[data-sp-idx="0"] button').click(); await sleep(350); });
    const annexDel = await shownZones(S);
    check(annexDel.length === 2, '4 spDeleteZone on a building with no saved record: 2 zones left on screen (' + annexDel.length + ')');
    await S.reload(); await u.showApp(); await spOpen(S); await pickBuilding(S, 'Synth Annex');
    check((await shownZones(S)).length === 2, '5 RELOAD the deleted zone stays deleted after a reload (' + (await shownZones(S)).length + ' rows)');
    // Save with no edit on a building without a record: creates the record (designed)
    await S.restore(c.makeBackup()); await u.showApp(); await spOpen(S); await pickBuilding(S, 'Synth Annex');
    r = await u.act(async () => { await L(S, SP + ' button[onclick^="spSave("]').first().click(); await sleep(350); });
    u.expectPaths('3 NOTE (designed) Save with no edit on a building with no record stores what is on screen: one record is created', r, [projPath('setpoints\\[1\\]')]);
    st = await storedProj(S);
    check(JSON.stringify(st.setpoints[1].zones) === JSON.stringify(await P.evaluate(([pid, b]) => JSON.parse(JSON.stringify(emZonesFromSetpointRows(emBuildSetpointExportRows(pid, b, '')))), [PID, B2])), '2 NUMBERS the created record equals the Equipment Matrix rows that were on screen');

    // ================================================================ BAS EQUIPMENT SNAPSHOT card
    console.log('[S12-b] BAS Equipment Snapshot card');
    await S.restore(c.makeBackup()); await u.showApp();
    r = await u.act(async () => { await spOpen(S); });
    u.expectNoChange('1 LOAD open Set Points with the BAS snapshot card', r);
    const bas = async () => P.evaluate((pid) => {
      const p = DB.get('en_projects', []).find((x) => String(x.id) === String(pid));
      const snaps = _basGetSnapshots(p);
      const snap = _basGetActiveSnap(pid, snaps);
      const faults = detectSHCFaults(snap.rows);
      const card = [...document.querySelectorAll('#ptab-setpoints-body-' + pid + ' .card')].find((d) => /BAS Equipment Snapshot/.test(d.innerText));
      const tabs = [...card.querySelectorAll('.bas-tab')].map((b) => b.innerText.trim());
      return { id: snap.id, rows: snap.rows.length, faults: faults.length, score: _basHealthScore(faults.length, snap.rows.length), tabs, head: card.querySelector('.card-title').innerText.replace(/\s+/g, ' '), dataRows: card.querySelectorAll('#bas-table-wrap-' + pid + ' tbody tr').length, snaps: snaps.length };
    }, PID);
    let b = await bas();
    check(b.id === 'bs2' && b.tabs[0] === 'Data (' + b.rows + ' rows)' && b.dataRows === b.rows, '2 NUMBERS the card opens on the newest snapshot; "Data (' + b.rows + ' rows)" equals the rows (' + b.dataRows + ' shown)');
    check((b.faults === 0 ? b.tabs[2] === 'Fault Detection' : b.tabs[2].indexOf(String(b.faults)) >= 0) && new RegExp(String(b.score) + '%').test(b.head), '2 NUMBERS the fault tab and health badge equal detectSHCFaults (' + b.faults + ') and _basHealthScore (' + b.score + '%): ' + b.head + ' / ' + b.tabs[2]);
    const cardText = await P.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
    check(/Snapshot: Dec 1, 2026/.test(cardText) && /Nov 20, 2026 \(3 zones\)/.test(cardText), '2 NUMBERS the snapshot dates shown are the stored calendar days (2026-12-01 and 2026-11-20), not a day earlier');
    r = await u.act(async () => { await P.selectOption('select[onchange*="spBASSelectSnap"]', 'bs1'); await sleep(450); });
    u.expectNoChange('3 NO-EDIT choosing the other snapshot', r);
    b = await bas();
    check(b.id === 'bs1' && b.rows === 3 && b.faults === 1 && b.score === 67 && /67%/.test(b.head) && /1/.test(b.tabs[2]), '2 NUMBERS the older snapshot has 3 rows, 1 heat-and-cool-together fault, health 67% (' + b.rows + ', ' + b.faults + ', ' + b.score + '%)');
    r = await u.act(async () => {
      await P.selectOption('select[data-ch-filter]', 'Synth Annex'); await sleep(250);
      await L(S, '.bas-tab:has-text("Building Analysis")').first().click(); await sleep(250);
      await L(S, '.bas-tab:has-text("Fault")').first().click(); await sleep(250);
    });
    u.expectNoChange('3 NO-EDIT building filter, Building Analysis tab, Fault Detection tab', r);
    check((await P.evaluate(() => document.querySelectorAll('#bas-table-wrap-900201 tbody tr').length)) === 1, '2 NUMBERS the Synth Annex filter shows 1 row of the 3');
    const faultText = await P.evaluate(() => document.getElementById('bas-panel-faults-900201').innerText.replace(/\s+/g, ' '));
    check(/1 of 3 zones with SHC faults/.test(faultText) && /Room 101/.test(faultText), '2 NUMBERS the Fault Detection panel says "1 of 3 zones with SHC faults" and lists Room 101');
    r = await u.act(async () => { await L(S, SP + ' button:text-is("Remove")').first().click(); await sleep(450); });
    u.expectPaths('7 UNDO SCOPE spClearBASSnapshot removes only the chosen snapshot', r, [projPath('basSnapshots\\[0\\]')]);
    st = await storedProj(S);
    check(st.basSnapshots.length === 1 && st.basSnapshots[0].id === 'bs2' && st.setpoints.length === 1, '7 the other snapshot and the set points are unchanged');
    b = await bas();
    check(b.id === 'bs2' && b.snaps === 1, '5 the card now shows the remaining snapshot (' + b.id + ')');
    r = await u.act(async () => { await L(S, SP + ' button:text-is("Remove")').first().click(); await sleep(450); });
    u.expectPaths('7 UNDO SCOPE removing the last snapshot removes the key basSnapshots', r, [projPath('basSnapshots')]);
    check(!(await P.evaluate(() => /BAS Equipment Snapshot/.test(document.body.innerText))), '5 the card is gone when no snapshot is left');

    // ================================================================ SPACE MAP
    console.log('[S12-b] Space map');
    await S.restore(c.makeBackup()); await u.showApp(); await c.openProject(S, PID);
    r = await u.act(async () => { await c.calendarTab(S); });
    u.expectNoChange('1 LOAD open the District Calendar tab with the Space map', r);
    const spm = () => P.evaluate((pid) => {
      const e = document.getElementById('space-panel-' + pid);
      const rows = [...e.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim()));
      const map = DB.get('en_space_map_' + pid, null) || { spaces: {} };
      const snaps = DB.get('en_bas_snap_' + pid, {});
      const newest = Object.keys(snaps).filter(BasDiff.isDate).sort().pop();
      const keys = Object.keys(snaps[newest].rows).filter((k) => !BasCoverage.isUnchecked(BasDiff.splitKey(k).program.replace(/ #\d+$/, '')));
      const want = rows.map((r2) => { const ent = map.spaces[BasCoverage.spaceKey(r2[0])]; return ent && ent.confirmed ? (ent.offsite ? 'Confirmed' : 'Confirmed') : (ent && ent.programs && ent.programs.length) || BasCoverage.suggestPrograms(r2[0], keys).length ? 'Suggested' : 'Not mapped'; });
      return { sum: (e.querySelector('.pcal-sum') || {}).innerText, rows, want, msg: (document.getElementById('spm-msg-' + pid) || {}).innerText };
    }, PID);
    let m = await spm();
    check(m.rows.every((row, i) => row[3] === m.want[i]), '2 NUMBERS every space status equals the saved map and BasCoverage.suggestPrograms: ' + m.rows.map((x) => x[0] + '=' + x[3]).join(', '));
    const nC = m.rows.filter((x) => x[3] === 'Confirmed').length, nS = m.rows.filter((x) => x[3] === 'Suggested').length;
    check(m.sum === nC + ' confirmed, ' + nS + ' suggested, ' + (m.rows.length - nC - nS) + ' not mapped, of ' + m.rows.length + ' spaces in the upcoming events.', '2 NUMBERS the summary line equals the row states: ' + m.sum);
    const rowIdx = (name) => m.rows.findIndex((x) => x[0] === name);
    const act = (name, label) => L(S, '#space-panel-' + PID + ' tbody tr:has-text("' + name + '") button:text-is("' + label + '")').first();
    // NO-EDIT: Choose then Cancel, Choose then Save with nothing chosen
    r = await u.act(async () => { await act('Tau Room', 'Choose').click(); await sleep(300); await L(S, '#space-panel-' + PID + ' button:text-is("Cancel")').first().click(); await sleep(300); });
    u.expectNoChange('3 NO-EDIT Choose then Cancel', r);
    r = await u.act(async () => { await act('Tau Room', 'Choose').click(); await sleep(300); await L(S, '#space-panel-' + PID + ' button:text-is("Save and confirm")').first().click(); await sleep(300); });
    u.expectNoChange('3 NO-EDIT Save and confirm with no program chosen is refused', r);
    check(/Choose at least one program/.test(await P.evaluate(() => document.getElementById('spm-msg-900201').innerText)), '3 the refusal message says "Choose at least one program, or choose Off-site."');
    await L(S, '#space-panel-' + PID + ' button:text-is("Cancel")').first().click(); await sleep(250);
    // Confirm a suggestion
    const sugWant = await P.evaluate((pid) => { const snaps = DB.get('en_bas_snap_' + pid, {}); const n = Object.keys(snaps).filter(BasDiff.isDate).sort().pop(); return BasCoverage.suggestPrograms('TSH Gym', Object.keys(snaps[n].rows).filter((k) => !BasCoverage.isUnchecked(BasDiff.splitKey(k).program.replace(/ #\d+$/, '')))); }, PID);
    r = await u.act(async () => { await act('TSH Gym', 'Confirm').click(); await sleep(500); });
    u.expectPaths('4 ONE EDIT spmAct confirm writes one space entry', r, [SPM + ' spaces["tsh gym"] (added)'].map((x) => new RegExp('^' + SPM + ' spaces\\.tsh gym')));
    let map = await P.evaluate((k) => JSON.parse(JSON.stringify(DB.get(k, null))), SPM);
    check(JSON.stringify(map.spaces['tsh gym'].programs) === JSON.stringify(sugWant) && map.spaces['tsh gym'].confirmed === true && map.spaces['tsh gym'].offsite === false, '2 NUMBERS the confirmed programs equal BasCoverage.suggestPrograms (' + sugWant.length + ')');
    check(Object.keys(map.spaces).length === 4, '7 UNDO SCOPE the three earlier entries are unchanged (4 entries now)');
    m = await spm();
    check(m.rows[rowIdx('TSH Gym')][3] === 'Confirmed', '2 the row now says Confirmed; summary "' + m.sum + '"');
    // Choose (Tau): search and pick
    r = await u.act(async () => { await act('Tau Room', 'Choose').click(); await sleep(300); await P.locator('#spm-q-' + PID).fill('Other Wing'); await sleep(250); await P.locator('#spm-list-' + PID + ' input[type=checkbox]').first().check(); await sleep(250); });
    u.expectNoChange('3 NO-EDIT searching and ticking a program writes nothing until Save', r);
    r = await u.act(async () => { await L(S, '#space-panel-' + PID + ' button:text-is("Save and confirm")').first().click(); await sleep(500); });
    u.expectPaths('4 ONE EDIT spmSave writes one space entry', r, [new RegExp('^' + SPM + ' spaces\\.tau room')]);
    map = await P.evaluate((k) => JSON.parse(JSON.stringify(DB.get(k, null))), SPM);
    check(map.spaces['tau room'].programs.length === 1 && /AHU-8 - Other Wing/.test(map.spaces['tau room'].programs[0]) && map.spaces['tau room'].confirmed === true, '4 Tau Room holds the one program chosen: ' + JSON.stringify(map.spaces['tau room'].programs));
    // Change: untick, tick another
    r = await u.act(async () => { await act('Tau Room', 'Change').click(); await sleep(300); await P.locator('#spm-list-' + PID + ' input[type=checkbox]').first().uncheck(); await sleep(200); await P.locator('#spm-q-' + PID).fill('Gym'); await sleep(250); await P.locator('#spm-list-' + PID + ' input[type=checkbox]').first().check(); await sleep(200); await L(S, '#space-panel-' + PID + ' button:text-is("Save and confirm")').first().click(); await sleep(500); });
    u.expectPaths('4 ONE EDIT spmSave on Change rewrites only that space programs', r, [new RegExp('^' + SPM + ' spaces\\.tau room\\.(programs|at)')]);
    check(/AHU-7 - Gym/.test(((await P.evaluate((k) => DB.get(k, null), SPM)).spaces['tau room'].programs || [''])[0]), '4 the program of Tau Room is now the Gym program');
    // Off-site
    r = await u.act(async () => { await act('Alpha Room', 'Change').click(); await sleep(200); await L(S, '#space-panel-' + PID + ' button:text-is("Cancel")').first().click(); await sleep(250); });
    u.expectNoChange('3 NO-EDIT Change then Cancel on a confirmed space', r);
    // Clear
    r = await u.act(async () => { await act('Beta Room', 'Clear').click(); await sleep(500); });
    u.expectPaths('7 UNDO SCOPE spmAct clear removes only that space', r, [new RegExp('^' + SPM + ' spaces\\.beta room')]);
    map = await P.evaluate((k) => JSON.parse(JSON.stringify(DB.get(k, null))), SPM);
    check(!map.spaces['beta room'] && !!map.spaces['alpha room'] && !!map.spaces['omega room'] && !!map.spaces['tau room'], '7 the other confirmed spaces are unchanged');
    m = await spm();
    check(/Beta Room/.test(JSON.stringify(m.rows)) && m.rows[rowIdx('Beta Room')][3] !== 'Confirmed', '2 NUMBERS Beta Room is no longer Confirmed (' + m.rows[rowIdx('Beta Room')][3] + '); summary "' + m.sum + '"');
    // Off-site on Beta (now not confirmed)
    r = await u.act(async () => { await act('Beta Room', 'Off-site').click(); await sleep(500); });
    u.expectPaths('4 ONE EDIT spmAct off writes one space entry', r, [new RegExp('^' + SPM + ' spaces\\.beta room')]);
    check((await P.evaluate((k) => DB.get(k, null), SPM)).spaces['beta room'].offsite === true && /Off-site/.test((await spm()).rows[rowIdx('Beta Room')][2]), '4 Beta Room is stored off-site and shows "Off-site (no BAS action)"');
    // suggestions file
    const keyOf = await P.evaluate((pid) => { const s = DB.get('en_bas_snap_' + pid, {}); const n = Object.keys(s).filter(BasDiff.isDate).sort().pop(); return Object.keys(s[n].rows)[0]; }, PID);
    const loc = keyOf.split('|')[0], prog = keyOf.split('|')[1];
    const csv = 'calendar_space,bas_location,bas_program,confirmed\n"Alpha Room","' + loc + '","' + prog.replace(/"/g, '""') + '",yes\n"New Space","' + loc + '","' + prog.replace(/"/g, '""') + '",no\n';
    r = await u.act(async () => { await P.setInputFiles('#spm-file-' + PID, { name: 'sug.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }); await sleep(700); });
    u.expectPaths('4 ONE EDIT spmPick (suggestions file) adds the new space and keeps the confirmed one', r, [new RegExp('^' + SPM + ' spaces\\.new space')]);
    check(/kept/.test((await spm()).msg) && /1 space read from the file; 1 you already confirmed were kept\./.test((await spm()).msg), '4 the message says "' + (await spm()).msg + '"');
    r = await u.act(async () => { await P.setInputFiles('#spm-file-' + PID, { name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') }); await sleep(600); });
    u.expectNoChange('3 NO-EDIT a suggestions file without the columns is refused', r);
    check(/needs the columns calendar_space and bas_program/.test((await spm()).msg), '3 the message says the file needs the columns calendar_space and bas_program');
    // 5 RELOAD
    const before = await spm();
    await S.reload(); await u.showApp(); await c.openProject(S, PID); await c.calendarTab(S);
    const after = await spm();
    check(JSON.stringify(before.rows) === JSON.stringify(after.rows) && before.sum === after.sum, '5 RELOAD the Space map rows and the summary are the same after a reload: ' + after.sum);

    check(S.blockedRequests.length === 0, 'no request left the local server (' + S.blockedRequests.length + ' blocked)');
    const errs = S.errors.concat(S.pageErrors);
    check(errs.length === 0, 'no console or page error during the whole run (' + errs.slice(0, 2).join(' | ') + ')');
  } finally {
    await S.close().catch(() => {});
    openS = null;
  }
}

// ---------------------------------------------------------------- real-data pass (read-only, counts only)
async function realRun(srv) {
  console.log('[S12-b] real-data mode (read-only; counts only): ' + path.basename(REAL));
  const S = await lib.openApp('s12-real', REPO, srv.base);
  openS = S;
  const P = S.page;
  try {
    await P.addInitScript(() => { if (!localStorage.getItem('ch_user')) localStorage.setItem('ch_user', JSON.stringify({ name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false })); });
    await S.restore(JSON.parse(fs.readFileSync(REAL, 'utf8')));
    await S.takeWrites();
    const projs = await P.evaluate(() => DB.get('en_projects', []).map((p) => p.id));
    const cn = { projects: projs.length, setpointOpens: 0, zoneTablesChecked: 0, zoneRows: 0, auditOpens: 0, auditCoverageChecked: 0, auditSelfHeal: 0, estimateChecked: 0, basCards: 0, noEditSaves: 0 };
    let pi = 0;
    for (const pid of projs) {
      pi++;
      const e = await S.open('real P' + pi + ' set points', (id) => { openDetail(id); const r = projTabResolve('setpoints'); sPTab(r.tab, null, 'setpoints'); }, pid, { waitMs: 800 });
      cn.setpointOpens++;
      check(e.ok, 'real data P' + pi + ' 1 LOAD Set Points (' + (e.ok ? 'ok' : lib.describe(e)) + ')');
      const info = await P.evaluate((id) => {
        const bl = getUDBldgs(id);
        const act = (window._spActiveBldg && window._spActiveBldg[id]) || (bl[0] && bl[0].id);
        if (!bl.length) return { n: 0 };
        const want = emCurrentSetpointZones(id, act).map((z) => [z.name || '', z.occHeat == null ? '' : String(z.occHeat), z.occCool == null ? '' : String(z.occCool), z.unoccHeat == null ? '' : String(z.unoccHeat), z.unoccCool == null ? '' : String(z.unoccCool), z.schedule || '']);
        const got = [...document.querySelectorAll('#sp-tbody-' + id + ' tr[data-sp-idx]')].map((tr) => [...tr.querySelectorAll('input')].map((i) => i.value));
        const p = DB.get('en_projects', []).find((x) => String(x.id) === String(id));
        const hasRec = !!(p.setpoints || []).find((r) => r.buildingId === act);
        return { n: bl.length, ok: JSON.stringify(got) === JSON.stringify(want), rows: got.length, hasRec, act };
      }, pid);
      if (info.n) {
        cn.zoneTablesChecked++; cn.zoneRows += info.rows;
        check(info.ok, 'real data P' + pi + ' 2 NUMBERS the zone table equals emCurrentSetpointZones (' + info.rows + ' rows)');
        if (info.hasRec) {
          await S.snapshot('pre' + pi); await S.takeWrites();
          await P.evaluate(([id, b]) => spSave(id, b), [pid, info.act]);
          await P.waitForTimeout(300);
          const w = await S.takeWrites();
          await S.snapshot('post' + pi);
          const dd = await S.diffSnapshots('pre' + pi, 'post' + pi);
          cn.noEditSaves++;
          const onlyNull = dd.length > 0 && dd.every((x) => /^en_projects/.test(x.key) && x.paths.every((q) => /: undefined -> (null null|string "")$/.test(q))); // Save writes null where an older zone has no value stored (a missing field)
          if (onlyNull) cn.nullFill = (cn.nullFill || 0) + dd.reduce((n, x) => n + x.paths.length, 0);
          check(dd.length === 0 || onlyNull, 'real data P' + pi + ' 3 NO-EDIT Save with no edit: nothing stored changed' + (!onlyNull && dd.length ? ' | not a null-fill: ' + dd.map((x) => x.paths.filter((q) => !/: undefined -> (null null|string "")$/.test(q)).slice(0, 3).join(';').replace(/\d{6,}/g, '<id>')).join(' | ') : '') + (onlyNull ? ' except a missing value written as null or an empty text (NOTE, ' + dd.reduce((n, x) => n + x.paths.length, 0) + ' fields)' : '') + ' (' + dd.length + ' keys, ' + w.data.length + ' write calls)' + (dd.length ? ' changed: ' + dd.map((x) => x.key.replace(/\d{6,}/g, '<id>') + ' ' + x.paths.slice(0, 4).join(';')).join(' | ') : ''));
        }
      }
      const hasBas = await P.evaluate((id) => { const p = DB.get('en_projects', []).find((x) => String(x.id) === String(id)); const s = _basGetSnapshots(p); if (!s.length) return null; const sn = _basGetActiveSnap(id, s); const f = detectSHCFaults(sn.rows); const card = [...document.querySelectorAll('.card')].find((d) => d.querySelector('.card-title') && /BAS Equipment Snapshot/.test(d.querySelector('.card-title').innerText)); const t = card ? card.querySelector('.card-title').innerText : ''; const hs = _basHealthScore(f.length, sn.rows.length); return { ok: !!card && card.innerText.indexOf('Data (' + sn.rows.length + ' rows)') >= 0 && (hs === null || t.indexOf(hs + '%') >= 0), card: !!card, rows: sn.rows.length, dataTab: !!card && card.innerText.indexOf('Data (' + sn.rows.length + ' rows)') >= 0, hs: hs, badge: t.replace(/[^0-9% ]/g, '').trim() }; }, pid);
      if (hasBas) { cn.basCards++; check(hasBas.ok, 'real data P' + pi + ' 2 NUMBERS the BAS snapshot card counts equal the owners (card ' + hasBas.card + ', rows ' + hasBas.rows + ', data tab ' + hasBas.dataTab + ', score ' + hasBas.hs + ', badge "' + hasBas.badge + '")'); }
      // Facility Audit
      const a = await S.open('real P' + pi + ' facility audit', (id) => { openDetail(id); const r = projTabResolve('facility-audit'); sPTab(r.tab, null, 'facility-audit'); }, pid, { waitMs: 800 });
      cn.auditOpens++;
      const heal = a.writes.length && a.writes.every((x) => x.k === 'en_audit_' + pid);
      if (heal) cn.auditSelfHeal++;
      check(!a.thrown && !a.errors.length && !a.pane.length && (a.writes.length === 0 || heal), 'real data P' + pi + ' 1 LOAD Facility Audit (' + (a.writes.length === 0 || heal ? 'ok' + (heal ? ', designed clean-up write of en_audit' : '') : lib.describe(a)) + ')');
      const cov = await P.evaluate((id) => { const m = emLoadMatrix(id); if (!m || !m.rows || !m.rows.length) return null; const o = auditComputeCoverage(m.rows, faLoad(id).evidence); const t = (document.querySelector('#ptab-facility-audit-body-' + id) || {}).innerText || ''; return { ok: t.indexOf(o.pct + '% covered') >= 0 && t.indexOf('Still need (' + o.stillNeed.length + ')') >= 0, all: faAllFindings(id).length }; }, pid);
      if (cov) { cn.auditCoverageChecked++; check(cov.ok, 'real data P' + pi + ' 2 NUMBERS the coverage figure and the Still-need count equal auditComputeCoverage'); }
      // Audit estimate
      const est = await P.evaluate((id) => {
        const out = [];
        ['bas', 'full'].forEach((type) => { try { const b = auditEstComputeBreakdown(id, type); if (b) out.push({ type, total: b.totalCost, hours: b.totalHours, finite: isFinite(b.totalCost) && isFinite(b.totalHours) && b.rows.every((r) => isFinite(r.cost) && isFinite(r.hours)) }); } catch (e) { out.push({ type, err: String(e.message).slice(0, 80) }); } });
        return out;
      }, pid);
      est.forEach((x) => { cn.estimateChecked++; check(!x.err && x.finite, 'real data P' + pi + ' 2 NUMBERS auditEstComputeBreakdown(' + x.type + ') gives finite hours and cost' + (x.err ? ' (error ' + x.err + ')' : '')); });
      const eo = await S.open('real P' + pi + ' audit estimate', (id) => { openDetail(id); const r = projTabResolve('estimate'); sPTab(r.tab, null, 'estimate'); }, pid, { waitMs: 800 });
      check(eo.ok || eo.writes.every((x) => /^en_pricing_est_type_/.test(x.k)), 'real data P' + pi + ' 1 LOAD Cost Estimate (' + (eo.ok ? 'ok' : lib.describe(eo)) + ')');
    }
    await P.waitForTimeout(1200);
    const late = await S.takeWrites();
    check(late.data.length === 0, 'real data: no data write after the passes settled (' + late.data.length + ')');
    check(S.loadErrors.length === 0, 'real data: no console or page error during the page load (' + S.loadErrors.length + ')');
    console.log('[S12-b] real data counts: ' + JSON.stringify(cn));
  } finally { await S.close().catch(() => {}); openS = null; }
}

process.on('SIGTERM', async () => { try { if (openS) await openS.close(); } catch (e) {} process.exit(1); });
(async () => {
  const srv = await lib.startServer(REPO);
  try {
    if (PART === 'real') {
      if (REAL) await realRun(srv);
      else console.log('  NOTE: no real-data backup (argument or CH_GATE_DATA): real-data part skipped');
    } else await synthRun(srv);
  } finally { srv.close(); }
})().then(() => process.exit(h.done()), (e) => { console.log('FAIL: test crashed: ' + (e && e.stack || e)); h.done(); process.exit(1); });
void sleep;
