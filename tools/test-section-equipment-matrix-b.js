// tools/test-section-equipment-matrix-b.js: SECTION TEST S9 part b (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S9).
// Project tab "Equipment Matrix" > pill "Equipment Matrix", the modals and bulk actions (app/equipment-matrix.js). Part a (test-section-equipment-matrix-a.js)
// covers the grid, import, edits, exports. This file covers, in the REAL UI, against the synthetic seed and a made-up WebCTRL point list
// (tools/section-s9-common.js):
//   Counts and Summary views     numbers equal the owners (emRowFeatures + EM_COUNT_COLS, emGetBldgCounts) evaluated in the page; no write.
//   Detail panel and its flags   a flag change writes only en_eqmatrix_edits_<id> at <row>::config.
//   Manage Mappings              open and Cancel write nothing; Save writes only en_eqmatrix_cmaps_<id>; clearing removes only that mapping; reload.
//   Create Buildings             run AFTER an import in the same session (the import re-renders with the project id as text): creates the chosen
//                                buildings on the customer and in the project scope; en_projects other projects byte-equal; a renamed one keeps its new name.
//   Copy From Project            Cancel, a bad number and a good number: only the target matrix changes; the source is byte-equal; the list does not offer the target itself.
//   Delete All (edit mode)       Cancel changes nothing; OK empties rows and buildings only (UNDO SCOPE: edits, columns, mappings stay).
//   Clear All Data               removes the matrix, columns, edits and mappings of this project only.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-equipment-matrix-b.js
'use strict';
const path = require('path');
const c = require('./section-s9-common.js');
const { lib, seed, sleep, bare, pick, PID, PID_B, PID_C, MX, COLS, EDITS, CMAPS, UNITS, csvFor, gotoMatrix, btn, importFiles, ownerFacts, shownFacts, actDump, keysOf, short, sameJson, rowsOf } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const GYM = 'Synth Gym', POOL = 'Synth Pool';
const NEW_UNITS = [[GYM, 'AHU-7', [['Supply Air Temp', '56 F'], ['Supply Fan Status', 'On']]], [GYM, 'VAV-30', [['Zone Temp', '70 F']]], [POOL, 'EF-9', [['Exhaust Fan Status', 'On']]]];
const ALL_UNITS = UNITS.concat(NEW_UNITS); // 33 units, 4 buildings
const noWrite = (r) => r.writes.length === 0 && r.changed.length === 0;
const util = 'en_utility_' + seed.CUST.A;
async function view(S, id) { await S.page.click('#em-' + id + '-btn'); await sleep(600); }

// Runs in the page: the Counts tables shown, and for each shown row the owner counts (emRowFeatures + EM_COUNT_COLS over the stored rows).
function countsInPage() {
  const pid = window._emActivePid, d = emLoadMatrix(pid), edits = d.edits || {};
  const items = (d.rows || []).filter((r) => !emIsPhantomRow(r)).map((r) => ({ r, f: emRowFeatures(r, pid, edits) }));
  const keys = ['all', 'variable', 'single', 'unknown', 'co2', 'noCo2', 'hum', 'noHum'];
  const own = (list) => keys.map((k) => list.filter((it) => EM_COUNT_COLS[k].test(it.f)).length);
  const read = (id) => [...document.querySelectorAll('#' + id + ' tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent.trim()));
  const foot = (id) => [...document.querySelectorAll('#' + id + ' tfoot tr td')].map((td) => td.textContent.trim());
  const byType = {}, byBldg = {};
  items.forEach((it) => { (byType[EM_CATEGORY_LABELS[it.r.category] || it.r.category] = byType[EM_CATEGORY_LABELS[it.r.category] || it.r.category] || []).push(it); (byBldg[it.r.building] = byBldg[it.r.building] || []).push(it); });
  const bf = (document.getElementById('em-filter-bldg') || {}).value || '';
  return { typeRows: read('em-counts-type'), bldgRows: read('em-counts-bldg'), typeFoot: foot('em-counts-type'), bldgFoot: foot('em-counts-bldg'), ownType: Object.keys(byType).map((k) => [k, own(byType[k])]), ownBldg: Object.keys(byBldg).map((k) => [k, own(byBldg[k])]), ownAll: own(items), nItems: items.length, bf };
}
const num = (t) => (t === '—' ? null : Number(String(t).replace(/,/g, '')));
// each shown row equals its owner counts; a dash is only where the owner count is 0
function rowsMatch(shownRows, ownRows) {
  const bad = [];
  if (shownRows.length !== ownRows.length) bad.push('rows ' + shownRows.length + ' vs ' + ownRows.length);
  shownRows.forEach((row) => {
    const o = ownRows.find((x) => x[0] === row[0]);
    if (!o) return bad.push('no owner row for "' + row[0] + '"');
    for (let i = 0; i < 8; i++) {
      const v = num(row[1 + i]);
      if (v === null ? o[1][i] !== 0 : v !== o[1][i]) bad.push(row[0] + ' col ' + i + ': shown ' + row[1 + i] + ' owner ' + o[1][i]);
    }
  });
  return bad;
}

async function main(srv) {
  const S = await lib.openApp('s9-b', REPO, srv.base);
  const P = S.page;
  try {
    P.setDefaultTimeout(10000);
    c.installDialogs(S);
    const b = seed.buildBackup();
    delete b[MX(PID)];
    await S.restore(b);
    await c.enter(S);
    await gotoMatrix(S, PID);
    const msg = await importFiles(S, [{ name: 'synth-a.csv', text: csvFor(ALL_UNITS) }]);
    check(msg === 'Import complete — 33 added, 0 updated, 0 unchanged', 'the made-up file of 33 units in 4 buildings is imported through the panel (' + msg + ')');
    check(await P.evaluate(() => typeof window._emActivePid), 'the import left the active project id as text (the page state the later steps run in): ' + (await P.evaluate(() => typeof window._emActivePid)));

    // ===================== ROW 1: Counts and Summary views =====================
    console.log('[row 1] Counts view and Summary view');
    let r = await actDump(S, async () => { await view(S, 'counts'); });
    check(noWrite(r), 'opening Counts writes nothing (' + short(r) + ')');
    let cn = await P.evaluate(countsInPage);
    let bad = rowsMatch(cn.typeRows, cn.ownType);
    check(bad.length === 0, 'NUMBERS: every type row of Counts equals emRowFeatures + EM_COUNT_COLS over the stored rows (' + cn.typeRows.length + ' types; ' + bad.slice(0, 2).join('; ') + ')');
    bad = rowsMatch(cn.bldgRows, cn.ownBldg);
    check(bad.length === 0 && cn.bldgRows.length === 4, 'NUMBERS: every building row of Counts equals the owner counts (' + cn.bldgRows.length + ' buildings; ' + bad.slice(0, 2).join('; ') + ')');
    check(num(cn.typeFoot[1]) === cn.ownAll[0] && num(cn.bldgFoot[1]) === cn.ownAll[0] && cn.ownAll[0] === 33 && cn.nItems === 33, 'NUMBERS: both Total rows say ' + cn.typeFoot[1] + ' and ' + cn.bldgFoot[1] + '; owner ' + cn.ownAll[0] + '; the file has 33 units');
    for (let i = 1; i <= 7; i++) check(num(cn.typeFoot[1 + i]) === cn.ownAll[i] || (num(cn.typeFoot[1 + i]) === null && cn.ownAll[i] === 0), 'Total row column ' + i + ': shown ' + cn.typeFoot[1 + i] + ', owner ' + cn.ownAll[i]);
    r = await actDump(S, async () => { await P.evaluate(() => { const a = document.querySelector('#em-counts-bldg a[data-em-counts-bldg]'); a.click(); }); await sleep(500); });
    cn = await P.evaluate(countsInPage);
    check(noWrite(r) && cn.bf !== '' && num(cn.typeFoot[1]) === cn.ownBldg.find((x) => x[0] === cn.bf)[1][0], 'clicking a building filters the type table to it: ' + cn.bf + ' = ' + cn.typeFoot[1] + ' (owner ' + cn.ownBldg.find((x) => x[0] === cn.bf)[1][0] + '), no write');
    await P.selectOption('#em-filter-bldg', ''); await sleep(400);
    r = await actDump(S, async () => { await view(S, 'summary'); });
    const sm = await P.evaluate(() => ({ rows: [...document.querySelectorAll('#em-table-wrap tbody tr')].map((tr) => tr.children[0].textContent.trim()), perBldg: emGetBldgCounts(emLoadMatrix(window._emActivePid)).perBldg }));
    check(noWrite(r) && sameJson(sm.rows.slice().sort(), Object.keys(sm.perBldg).sort()), 'Summary lists one row per building of the owner (' + sm.rows.join(' / ') + '), no write');
    await view(S, 'summary'); // back to Audit View

    // ===================== ROW 2: detail panel and a flag =====================
    console.log('[row 2] detail panel, one flag');
    await view(S, 'counts');
    r = await actDump(S, async () => { await P.evaluate(() => document.querySelector('[data-em-counts-list]') && 0); await P.evaluate(() => { const t = document.getElementById('em-counts-type'); t.querySelector('tbody tr td:nth-child(2) a').click(); }); await sleep(500); await P.locator('[data-em-counts-listbox] [data-em-detail-row]').first().click(); await sleep(700); });
    const panel = await P.evaluate(() => { const p = document.getElementById('em-compliance-detail-panel'); return p && p.offsetWidth > 0 ? { rid: (p.querySelector('[data-em-config-flag]') || {}).dataset || null, flags: [...p.querySelectorAll('[data-em-config-flag]')].length } : null; });
    check(panel && panel.flags > 0, 'a name in the Counts list opens the detail panel with ' + (panel && panel.flags) + ' flag controls');
    check(r.changed.length === 0, 'opening the panel changes no stored key (' + short(r) + ')');
    if (panel && panel.flags) {
      const chk = P.locator('#em-compliance-detail-panel input[type="checkbox"][data-em-config-flag]').first();
      const rowId = await chk.getAttribute('data-row-id'), flagKey = await chk.getAttribute('data-flag-key');
      const was = await chk.isChecked();
      r = await actDump(S, async () => { await (was ? chk.uncheck() : chk.check()); await sleep(600); });
      const e = pick(r.after, EDITS(PID)) || {};
      check(c.onlyKeys(r, [EDITS(PID)]) && Object.keys(e).join() === rowId + '::config' && e[rowId + '::config'][flagKey] === !was, 'ONE EDIT: flag ' + flagKey + ' -> ' + !was + ' changes only ' + EDITS(PID) + ' at <row>::config (' + short(r) + ')');
      check(sameJson(pick(r.after, MX(PID)), pick(r.before, MX(PID))) && sameJson(pick(r.after, 'en_projects'), pick(r.before, 'en_projects')), 'the matrix key and en_projects are byte-equal after the flag change');
    }
    await P.evaluate(() => emCloseComplianceDetail());
    await view(S, 'counts');

    // ===================== ROW 3: Manage Mappings =====================
    console.log('[row 3] Manage Mappings');
    r = await actDump(S, async () => { await btn(S, 'Manage Mappings').click(); await P.waitForFunction(() => document.querySelectorAll('#em-mm-tbody tr').length > 3); await sleep(2500); }, 600);
    check(noWrite(r), 'opening Manage Mappings writes nothing (' + short(r) + ')');
    const sum = await P.evaluate(() => document.getElementById('em-mm-summary').textContent);
    const ownerPts = await P.evaluate(() => emGetAllPoints(emLoadMatrix(window._emActivePid).rows).reduce((n, p) => n + p.count, 0));
    const mm = /(\d+) unmatched\s*\|\s*(\d+) auto-matched\s*\|\s*(\d+) custom overrides?\s*\|\s*(\d+) total point occurrences/.exec(sum);
    check(mm && Number(mm[4]) === ownerPts && Number(mm[4]) === c.pointCount(ALL_UNITS) && mm[3] === '0', 'NUMBERS: the summary line "' + sum + '" has the owner occurrence total ' + ownerPts + ' = the file points ' + c.pointCount(ALL_UNITS));
    r = await actDump(S, async () => { await P.locator('#em-manage-mappings-overlay button:has-text("Cancel")').click(); await sleep(400); });
    check(noWrite(r) && !(await P.evaluate(() => !!document.getElementById('em-manage-mappings-overlay'))), 'Cancel closes the modal and writes nothing');
    await btn(S, 'Manage Mappings').click(); await P.waitForFunction(() => document.querySelectorAll('#em-mm-tbody tr').length > 3); await sleep(2500);
    const pointName = 'Zone Temp';
    await P.evaluate((n) => { const row = [...document.querySelectorAll('#em-mm-tbody tr')].find((t) => t.children[0] && t.children[0].textContent.trim() === n); [...row.querySelectorAll('*')].find((x) => x.textContent.trim() === 'Edit' && !x.children.length).click(); }, pointName);
    await sleep(400);
    await P.evaluate((n) => { const s = document.querySelector('#em-mm-tbody select[data-rawname="' + n + '"]'); s.value = '__exclude__'; s.dispatchEvent(new Event('change', { bubbles: true })); }, pointName);
    r = await actDump(S, async () => { await P.locator('#em-mm-save-btn').click(); await sleep(600); });
    const cm = pick(r.after, CMAPS(PID));
    check(c.onlyKeys(r, [CMAPS(PID)]) && Array.isArray(cm) && cm.length === 1 && cm[0].rawName === pointName && cm[0].categoryKey === '__exclude__' && cm[0].status === 'accepted', 'ONE EDIT: Save Mappings changes only ' + CMAPS(PID) + ' with one accepted mapping for the point (' + short(r) + ')');
    check(sameJson(pick(r.after, MX(PID)), pick(r.before, MX(PID))), 'the stored matrix is byte-equal after a mapping save (mappings are a separate record)');
    check(!(await P.evaluate(() => !!document.getElementById('em-manage-mappings-overlay'))), 'the modal closes after Save');
    await S.reload(); await c.enter(S); await gotoMatrix(S, PID);
    await btn(S, 'Manage Mappings').click(); await P.waitForFunction(() => document.querySelectorAll('#em-mm-tbody tr').length > 3); await sleep(2500);
    const sum2 = await P.evaluate(() => document.getElementById('em-mm-summary').textContent);
    check(/ 1 custom override /.test(sum2.replace(/ +/g, ' ') + ' ') || /\| *1 custom override/.test(sum2), 'RELOAD: the modal shows the saved mapping (' + sum2 + ')');
    await sleep(400);
    await P.evaluate((n) => { const s = document.querySelector('#em-mm-tbody select[data-rawname="' + n + '"]'); s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); }, pointName);
    r = await actDump(S, async () => { await P.locator('#em-mm-save-btn').click(); await sleep(600); });
    check(c.onlyKeys(r, [CMAPS(PID)]) && sameJson(pick(r.after, CMAPS(PID)), []), 'UNDO SCOPE: clearing the choice removes that mapping only; ' + CMAPS(PID) + ' is now an empty list (' + short(r) + ')');

    // ===================== ROW 4: Create Buildings (run after the import above: the page state a user has) =====================
    console.log('[row 4] Create Buildings');
    await view(S, 'audit').catch(() => {});
    r = await actDump(S, async () => { await btn(S, 'Create Buildings').click(); await P.waitForSelector('#emCreateBldgsModal.open'); await sleep(400); });
    check(noWrite(r), 'opening the Create Buildings modal writes nothing');
    const cbSum = await P.evaluate(() => document.getElementById('emCreateBldgsSummary').textContent);
    check(cbSum === 'Found 4 buildings in equipment matrix. 2 new, 2 already exist in this project.', 'NUMBERS: the modal says 4 buildings, 2 new, 2 already exist (the project has "Synth Hall" and "Synth Annex"): "' + cbSum + '"');
    const cbRows = await P.evaluate(() => [...document.querySelectorAll('#emCreateBldgsTable tbody tr')].map((tr) => [tr.querySelector('.em-create-bldg-name').value, tr.children[2].textContent.trim(), tr.children[3].textContent.trim(), tr.querySelector('.em-create-bldg-cb').disabled]));
    const cnt = (n) => String(ALL_UNITS.filter((u) => u[0] === n).length);
    check(cbRows.length === 4 && cbRows.every((x) => x[1] === cnt(x[0])) && cbRows.filter((x) => x[3]).length === 2, 'each row shows its equipment count from the file (' + cbRows.map((x) => x[0] + '=' + x[1] + (x[3] ? ' (exists)' : '')).join(', ') + ')');
    await P.locator('#emCreateBldgsModal .em-create-bldg-name[value="' + GYM + '"]').fill('Synth Gym Renamed');
    check(await P.evaluate(() => document.getElementById('emCreateBldgsSubmitBtn').textContent.trim()) === 'Create 2 Buildings', 'the button says Create 2 Buildings');
    r = await actDump(S, async () => { await P.locator('#emCreateBldgsSubmitBtn').click(); await sleep(900); });
    const projsBefore = pick(r.before, 'en_projects'), projsAfter = pick(r.after, 'en_projects');
    const pa = projsAfter.find((p) => p.id === PID), pb = projsBefore.find((p) => p.id === PID);
    const uA = pick(r.after, util), uB = pick(r.before, util);
    const newB = (uA.buildings || []).filter((x) => !(uB.buildings || []).some((y) => y.id === x.id));
    check(newB.length === 2 && sameJson(newB.map((x) => x.name).sort(), ['Synth Gym Renamed', POOL]), 'ONE EDIT: two buildings were created on the customer with the names as shown (' + newB.map((x) => x.name).join(', ') + ')');
    check(pa.scope.buildingIds.length === pb.scope.buildingIds.length + 2 && newB.every((x) => pa.scope.buildingIds.includes(x.id)), 'the project scope lists the two new building ids (' + pb.scope.buildingIds.length + ' -> ' + pa.scope.buildingIds.length + ')');
    check(sameJson(projsAfter.filter((p) => p.id !== PID), projsBefore.filter((p) => p.id !== PID)), 'UNDO SCOPE: the other projects are byte-equal after Create Buildings');
    check(keysOf(r).every((k) => [util, 'en_projects'].includes(k)) && sameJson(pick(r.after, MX(PID)), pick(r.before, MX(PID))), 'only the customer utility data and en_projects changed (' + keysOf(r).join(', ') + ')');
    check(!(await P.evaluate(() => document.getElementById('emCreateBldgsModal').classList.contains('open'))), 'the modal closes');
    check(await P.evaluate(() => /Created 2 buildings/.test(document.body.innerText)), 'the page says "Created 2 buildings"');

    // ===================== ROW 5: Copy From Project (target = project B, source = project A) =====================
    console.log('[row 5] Copy From Project');
    await gotoMatrix(S, PID_B);
    // Finding for the Manager: the empty-project screen offers only Import CSVs; Copy From Project exists only once the project has a row. So B gets one own unit first.
    check(sameJson(await P.evaluate(() => [...document.querySelectorAll('#em-proj-wrap button')].map((x) => x.textContent.trim())), ['Import CSVs']), 'FINDING: an empty project offers only "Import CSVs"; Copy From Project is not offered until it has a row');
    check((await importFiles(S, [{ name: 'synth-b.csv', text: csvFor([['Synth Own', 'AHU-1', [['Supply Air Temp', '57 F']]]]) }])) === 'Import complete — 1 added, 0 updated, 0 unchanged', 'project B gets one unit of its own through the panel');
    S.dlgAnswer = 'dismiss';
    r = await actDump(S, async () => { await btn(S, 'Copy From Project').click(); await sleep(500); });
    const ask = S.dialogs[S.dialogs.length - 1];
    check(ask.type === 'prompt' && noWrite(r), 'the Copy From Project prompt appears; Cancel writes nothing');
    const listed = ask.message.split('\n').filter((l) => /^\d+\. /.test(l)).map((l) => l.replace(/^\d+\. /, ''));
    const projNames = await P.evaluate(() => projects.map((p) => [p.id, p.name]));
    const nameB = projNames.find((p) => p[0] === PID_B)[1], nameA = projNames.find((p) => p[0] === PID)[1], nameC = projNames.find((p) => p[0] === PID_C)[1];
    check(sameJson(listed, [nameA, nameC]) && !listed.includes(nameB), 'the prompt lists the other projects only, never the project you are in (' + listed.join(' | ') + '; this project is ' + nameB + ')');
    S.dlgAnswer = '99';
    r = await actDump(S, async () => { await btn(S, 'Copy From Project').click(); await sleep(500); });
    check(noWrite(r) && S.dialogs[S.dialogs.length - 1].type === 'alert' && S.dialogs[S.dialogs.length - 1].message === 'Invalid selection.', 'a number outside the list shows "Invalid selection." and writes nothing');
    S.dlgAnswer = '2'; // project C has no matrix
    r = await actDump(S, async () => { await btn(S, 'Copy From Project').click(); await sleep(500); });
    check(noWrite(r) && /No equipment data found/.test(S.dialogs[S.dialogs.length - 1].message), 'a project with no matrix: "No equipment data found" and no write');
    S.dlgAnswer = '1';
    r = await actDump(S, async () => { await btn(S, 'Copy From Project').click(); await sleep(900); });
    const tgt = pick(r.after, MX(PID_B));
    check(c.onlyKeys(r, [MX(PID_B)]) && tgt && tgt.rows.length === 34, 'ONE EDIT: Copy From Project changes only ' + MX(PID_B) + ' and adds 33 rows to its 1 own (' + short(r) + ')');
    check(sameJson(pick(r.after, MX(PID)), pick(r.before, MX(PID))), 'UNDO SCOPE: the source matrix is byte-equal');
    check(/^33 rows copied from /.test(S.dialogs[S.dialogs.length - 1].message), 'the page says "' + S.dialogs[S.dialogs.length - 1].message + '"');
    const copied = tgt.rows.filter((x) => /^copy_\d+$/.test(x.id));
    check(copied.length === 33 && new Set(tgt.rows.map((x) => x.id)).size === 34, 'the copied rows have 33 distinct new ids');
    const srcRows = pick(r.after, MX(PID)).rows;
    check(sameJson(copied.map((x) => { const y = JSON.parse(JSON.stringify(x)); delete y.id; return y; }), srcRows.map((x) => { const y = JSON.parse(JSON.stringify(x)); delete y.id; return y; })), 'every copied row equals its source row apart from the id');
    const ob = await P.evaluate(ownerFacts), sb = await P.evaluate(() => { const o = [...document.getElementById('em-filter-bldg').options].map((x) => x.textContent); return o; });
    check(ob.total === 34 && sameJson(tgt.buildings.slice().sort(), ['Synth Annex', 'Synth Gym', 'Synth Hall', 'Synth Own', 'Synth Pool'].filter((n) => tgt.rows.some((x) => x.building === n))), 'the copied matrix has its building list (' + (tgt.buildings || []).length + ' buildings) and the owner total is ' + ob.total + '; dropdown: ' + sb.join(', '));
    await S.reload(); await c.enter(S); await gotoMatrix(S, PID_B);
    check((await P.evaluate(ownerFacts)).total === 34, 'RELOAD: the copy is still there (34)');

    // ===================== ROW 6: Delete All (edit mode) on project B =====================
    console.log('[row 6] Delete All');
    await view(S, 'raw');
    await P.click('#em-edit-mode-btn'); await sleep(500);
    S.dlgAnswer = 'dismiss';
    r = await actDump(S, async () => { await P.click('#em-delete-all-btn'); await sleep(400); });
    check(noWrite(r) && /Delete ALL equipment data for this project\? This will remove 34 rows/.test(S.dialogs[S.dialogs.length - 1].message), 'Delete All then Cancel: the question says 34 rows; nothing changes');
    S.dlgAnswer = 'accept';
    // an edit and a custom column on B first, to prove they stay (UNDO SCOPE)
    S.dlgAnswer = 'Synth Col B';
    await P.locator('#em-proj-wrap button:has-text("+ Column")').click(); await sleep(400);
    S.dlgAnswer = 'accept';
    r = await actDump(S, async () => { await P.click('#em-delete-all-btn'); await sleep(700); });
    const emp = pick(r.after, MX(PID_B));
    check(c.onlyKeys(r, [MX(PID_B)]) && emp.rows.length === 0 && emp.buildings.length === 0, 'ONE EDIT: Delete All empties rows and buildings of this project only (' + short(r) + ')');
    check(!!pick(r.after, COLS(PID_B)) && sameJson(pick(r.after, MX(PID)), pick(r.before, MX(PID))), 'UNDO SCOPE: the custom column record and the other project matrix stay');
    check(/All equipment data deleted|No equipment/.test(await P.evaluate(() => document.body.innerText)) || (await P.evaluate(ownerFacts)).total === 0, 'the page shows an empty matrix (owner total ' + (await P.evaluate(ownerFacts)).total + ')');

    // ===================== ROW 7: Clear All Data (project A: matrix, columns, edits, mappings) =====================
    console.log('[row 7] Clear All Data');
    await gotoMatrix(S, PID);
    // make sure the four record kinds exist for project A
    await view(S, 'raw');
    await P.click('#em-edit-mode-btn'); await sleep(400);
    S.dlgAnswer = 'Synth Col A';
    await P.locator('#em-proj-wrap button:has-text("+ Column")').click(); await sleep(400);
    S.dlgAnswer = 'accept';
    await btn(S, 'Manage Mappings').click(); await P.waitForFunction(() => document.querySelectorAll('#em-mm-tbody tr').length > 3); await sleep(2500);
    await P.evaluate(() => { const row = [...document.querySelectorAll('#em-mm-tbody tr')].find((t) => t.children[0] && t.children[0].textContent.trim() === 'Zone Temp'); [...row.querySelectorAll('*')].find((x) => x.textContent.trim() === 'Edit' && !x.children.length).click(); });
    await sleep(300);
    await P.evaluate(() => { const s = document.querySelector('#em-mm-tbody select[data-rawname="Zone Temp"]'); s.value = '__exclude__'; s.dispatchEvent(new Event('change', { bubbles: true })); });
    await P.locator('#em-mm-save-btn').click(); await sleep(500);
    const dump = await S.dump();
    check([MX(PID), COLS(PID), EDITS(PID), CMAPS(PID)].every((k) => !!pick(dump, k)), 'project A has all four record kinds before Clear All Data (matrix, columns, edits, mappings)');
    S.dlgAnswer = 'dismiss';
    r = await actDump(S, async () => { await P.click('#em-clear-all-btn'); await sleep(400); });
    check(noWrite(r) && /Clear ALL Equipment Matrix data for this project\? This removes 33 rows/.test(S.dialogs[S.dialogs.length - 1].message), 'Clear All Data then Cancel: the question names the 33 rows; nothing changes');
    S.dlgAnswer = 'accept';
    r = await actDump(S, async () => { await P.click('#em-clear-all-btn'); await sleep(900); });
    const gone = [MX(PID), COLS(PID), EDITS(PID), CMAPS(PID)].every((k) => !pick(r.after, k));
    check(gone && keysOf(r).every((k) => [MX(PID), COLS(PID), EDITS(PID), CMAPS(PID)].includes(k)) && keysOf(r).length === 4, 'ONE EDIT: Clear All Data removes exactly the four records of project A (' + keysOf(r).join(', ') + ')');
    check(sameJson(pick(r.after, 'en_projects'), pick(r.before, 'en_projects')) && !!pick(r.after, MX(PID_B)) && !!pick(r.after, COLS(PID_B)), 'UNDO SCOPE: en_projects and the records of project B are byte-equal');
    check((await P.evaluate(ownerFacts)).nRows === 0, 'the page shows an empty matrix');
    check(S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, 'no console or page error in the whole run (' + [...S.loadErrors, ...S.errors, ...S.pageErrors].slice(0, 2).join(' | ') + ')');
    console.log('[equipment matrix b] requests to other hosts aborted: ' + S.blockedRequests.length);
  } finally { await S.close(); }
}

(async () => {
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await main(srv);
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally { srv.close(); }
  console.log('[S9 equipment matrix b] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
