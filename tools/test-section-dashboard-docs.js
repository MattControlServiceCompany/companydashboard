// tools/test-section-dashboard-docs.js: SECTION TEST S11 part B (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S11).
// Dashboard > Documents: Contracts template, Meetings (list, filters, editor, save, convert to minutes, history, delete, recurring auto-generate,
// the Word and PDF downloads), Approved Changes (add, edit, delete, import from a file, import from saved documents), Files, Presented.
// Part A (tools/test-section-dashboard-home-hours.js) holds Home, Dashboard overview, Contacts and Hours.
// Real UI in headless Chromium, synthetic data (tools/section-seed.js + tools/section-s11-common.js). Clock: Wednesday 2026-12-09 10:30, time runs.
//   Check 1 LOAD, 2 NUMBERS (screen = stored data), 3 NO-EDIT SAVE, 4 ONE EDIT, 5 RELOAD, 6 OUTPUTS (the Word and PDF are read back and compared to the screen
//   data; the file name equals meetingFileName), 7 UNDO SCOPE (delete, import).
//   Called directly (no screen for them): openAgreementReportModal is reached from the Equipment Matrix, not from this tab (open check only).
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-dashboard-docs.js
'use strict';
const fs = require('fs');
const path = require('path');
const c = require('./section-s11-common.js');
const { lib, REPO, ID } = c;
const h = c.harness('S11-B');
const { check, defect, note } = h;
const FIXED = new Date(2026, 11, 9, 10, 30, 0);
const TODAY = c.ymd(FIXED);
let openS = null;
const NODE_LIBS = process.env.NODE_PATH ? process.env.NODE_PATH.split(path.delimiter)[0] : path.join(REPO, 'node_modules');

async function docxText(buf) {
  const JSZip = require(path.join(NODE_LIBS, 'jszip'));
  const z = await JSZip.loadAsync(buf);
  const xml = await z.file('word/document.xml').async('string');
  return xml.replace(/<w:tab\/>/g, ' ').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");
}
async function pdfText(buf) {
  const pdfjs = await import('file:///' + path.join(NODE_LIBS, 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs').replace(/\\/g, '/'));
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, verbosity: 0 }).promise;
  let out = '';
  for (let i = 1; i <= doc.numPages; i++) { const pg = await doc.getPage(i); const tc = await pg.getTextContent(); out += tc.items.map((x) => x.str).join(' ') + '\n'; }
  return { text: out, pages: doc.numPages };
}

async function main() {
  const srv = await lib.startServer(REPO);
  const S = await lib.openApp('s11-b', REPO, srv.base);
  openS = S;
  const P = S.page;
  const tmpDir = path.join(process.env.CH_TMP_ROOT || path.join(REPO, 'tmp'), 's11b-files-' + Date.now());
  fs.mkdirSync(tmpDir, { recursive: true });
  try {
    await P.clock.install({ time: FIXED });
    await P.clock.resume();
    const backup = c.makeBackup({ now: FIXED });
    const recurDate = backup.__recurDate;
    await S.restore(backup);
    const u = c.ui(S, h);
    await u.init();
    await u.showApp();
    const dump0 = await S.dump();
    check(S.loadErrors.length === 0, 'LOAD: no console or page error during the page load (' + S.loadErrors.slice(0, 2).join(' | ') + ')');
    const A0 = dump0.en_projects[0];
    const proj = async (i) => (await S.dump()).en_projects[i];
    const dl = P.on.bind(P);
    void dl;

    // ======================================================================= DOCUMENTS sub-pills: LOAD, no write
    console.log('[S11-B] Documents');
    await u.openProject(ID.A);
    await u.section('docs');
    for (const sub of ['contracts', 'meetings', 'approved', 'files', 'presented']) {
      const r = await S.open('Documents ' + sub, (a) => renderDocsSubTab(a, 900201), sub);
      const body = await u.text('#ptab-docs-body-' + ID.A);
      check(r.ok && body && body.trim().length > 20 && !/undefined|NaN|\[object/.test(body), 'LOAD Documents ' + sub + ': no error, no data write, text drawn with no undefined/NaN' + (r.ok ? '' : ' | ' + lib.describe(r)));
    }
    // Files tab text
    {
      await u.docsPill('files');
      const t = await u.text('#ptab-docs-body-' + ID.A);
      note('Files sub-tab: ' + t.replace(/\s+/g, ' ').trim().slice(0, 120));
    }
    // Contracts: use generic template
    {
      await u.docsPill('contracts');
      const r = await u.act(async () => { await P.click('#tmplStatus-' + ID.A + ' button[onclick^="loadDefaultTemplatForProj"]'); });
      const st = await u.text('#tmplStatus-' + ID.A);
      check(!/No template loaded/.test(st) && await u.visible('#contractVarsCard-' + ID.A), 'Use Generic Template: the template status changes and the Contract Variables card shows (' + st.replace(/\s+/g, ' ').trim().slice(0, 60) + ')');
      note('Use Generic Template changed ' + JSON.stringify(r.paths));
      await P.fill('#cv-proj-' + ID.A + '-CLIENT_NAME', 'Test Client');
      await P.click('#contractVarsCard-' + ID.A + ' button[onclick^="generateProjContract"]');
      const contract = await u.text('#contractOut-' + ID.A);
      check(/\("Contractor"\) and Test Client \("Client"\)/.test(contract) && !/\[CLIENT_NAME\]/.test(contract), 'Generate Contract: the typed client name is in the contract text');
    }

    // ======================================================================= APPROVED CHANGES
    console.log('[S11-B] Approved Changes');
    await u.docsPill('approved');
    const acDel = async (id) => { await P.click('tr[data-acid="' + id + '"] button[onclick^="_acDelete"]'); await P.waitForSelector('#confirmModal.open'); await P.click('#confirmModal .modal-ftr button:text-is("Confirm")'); };
    const acRows = () => P.evaluate((pid) => [...document.querySelectorAll('#ptab-docs-body-' + pid + ' tbody tr')].map((r) => ({ id: +r.dataset.acid, f: Object.fromEntries([...r.querySelectorAll('.ac-inp')].map((i) => [i.dataset.field, i.value])) })), ID.A);
    const checkAc = async (label) => {
      const stored = (await proj(0)).approvedChanges || [];
      const rows = await acRows();
      const badge = await P.evaluate((pid) => { const b = [...document.querySelectorAll('#ptab-docs-body-' + pid + ' span')].find((s) => /^\d+$/.test(s.textContent.trim()) && s.previousSibling); return b ? +b.textContent : 0; }, ID.A);
      check(rows.length === stored.length && badge === stored.length && stored.every((s, i) => rows[i].id === s.id && ['building', 'equipment', 'proposedChange', 'existingState', 'approvalStatus'].every((k) => rows[i].f[k] === s[k]) && rows[i].f.completedDate === (s.completedDate || '').slice(0, 10)), label + ' NUMBERS Approved Changes: ' + stored.length + ' rows and the count badge ' + badge + ' equal the stored rows, field by field, in stored order');
    };
    await checkAc('Approved');
    {
      // the file name rule: an editor row blur with no change writes nothing that differs
      const r = await u.act(async () => { await P.click('tr[data-acid="7101"] input[data-field="building"]'); await P.click('tr[data-acid="7101"] input[data-field="equipment"]'); });
      u.expectNoChange('NO-EDIT blur of a cell', r);
      note('a cell blur calls _acSave even with no edit: it writes the whole en_projects key with an equal value (' + r.sameWrites + ' equal write)');
      const r2 = await u.act(async () => { await P.fill('tr[data-acid="7101"] input[data-field="equipment"]', 'AHU-1A'); await P.press('tr[data-acid="7101"] input[data-field="equipment"]', 'Tab'); });
      u.expectPaths('ONE EDIT approved change equipment', r2, ['en_projects [0].approvedChanges[0].equipment']);
      const r3 = await u.act(async () => { await P.selectOption('tr[data-acid="7102"] select[data-field="approvalStatus"]', 'Ok'); });
      u.expectPaths('ONE EDIT approved change status', r3, ['en_projects [0].approvedChanges[1].approvalStatus']);
      const r4 = await u.act(async () => { await P.fill('tr[data-acid="7102"] input[data-field="completedDate"]', '2026-12-01'); await P.evaluate(() => document.querySelector('tr[data-acid="7102"] input[data-field="completedDate"]').blur()); });
      u.expectPaths('ONE EDIT approved change completed date', r4, ['en_projects [0].approvedChanges[1].completedDate']);
      check(JSON.stringify((await proj(1))) === JSON.stringify(dump0.en_projects[1]) && JSON.stringify((await proj(2))) === JSON.stringify(dump0.en_projects[2]), 'projects B and C are byte-equal after the edits');
      await P.evaluate(() => { const p = projects[0]; p.approvedChanges[0].equipment = 'AHU-1'; p.approvedChanges[1].approvalStatus = 'Pending'; p.approvedChanges[1].completedDate = ''; sset('en_projects', projects); _renderDocsApproved(document.getElementById('ptab-docs-body-900201'), 900201); });
    }
    {
      // add row, then delete it (UNDO SCOPE)
      const r = await u.act(async () => { await P.click('#ptab-docs-body-' + ID.A + ' button[onclick^="_acAddRow"]'); });
      u.expectPaths('ONE EDIT + Add Row', r, ['en_projects [0].approvedChanges[2]']);
      const nr = (await proj(0)).approvedChanges[2];
      check(nr.approvalStatus === 'Pending' && nr.source === 'Manual' && nr.building === '' && Number.isSafeInteger(nr.id) && !isNaN(Date.parse(nr.importedAt)), 'the new row holds {Pending, source Manual, empty fields, numeric id, importedAt}');
      const before = (await proj(0)).approvedChanges.slice(0, 2);
      const r2 = await u.act(async () => { await acDel(nr.id); });
      const after = (await proj(0)).approvedChanges;
      check(after.length === 2 && JSON.stringify(after) === JSON.stringify(before) && r2.paths.every((x) => x.startsWith('en_projects [0].approvedChanges')), 'UNDO SCOPE delete row: only that row is gone, the other 2 are byte-equal; no other key changed');
      check(true, 'Approved Changes delete asks the site confirm box first (acDel clicks Confirm)');
    }
    // import from a file: the real file chooser
    const importCsv = (name, rows) => { const f = path.join(tmpDir, name); fs.writeFileSync(f, c.csvOf(rows)); return f; };
    const hdr = ['Building', 'Equipment', 'Proposed Change', 'Existing State', 'Status', 'Completed'];
    {
      const inj = '<u id="s11inj">x</u>';
      const f = importCsv('Synth changes approved by Tester.csv', [hdr, ['Synth Hall', 'RTU-5', 'Add lockout', 'None', 'Ok', '2026-05-06'], ['Synth Annex', inj, 'Reset', 'Fixed', 'No', ''], ['Synth Hall', 'VAV-3', 'Lower flow', '50', '', ''], ['', '', '', '', '', '']]);
      const before = (await proj(0)).approvedChanges;
      await u.showApp();
      const [chooser] = await Promise.all([P.waitForEvent('filechooser', { timeout: 10000 }), P.click('#ptab-docs-body-' + ID.A + ' button[onclick^="_acImportFile"]')]);
      await chooser.setFiles(f);
      await P.waitForSelector('#acImportModal', { timeout: 15000 });
      const pv = await P.evaluate(() => ({ rows: document.querySelectorAll('#acImportModal tbody tr').length, by: document.getElementById('acImpApprovedBy').value, src: document.querySelector('#acImportModal').innerText.match(/Source: (.*?) ·/)[1], count: document.querySelector('#acImportModal').innerText.match(/(\d+) rows found/)[1], injected: !!document.getElementById('s11inj') }));
      check(pv.rows === 3 && pv.count === '3' && pv.by === 'Tester' && pv.src === 'Synth changes approved by Tester.csv', 'import preview: 3 data rows (the empty row is skipped), "Approved By" read from the file name = Tester, source = the file name (' + JSON.stringify({ rows: pv.rows, by: pv.by }) + ')');
      check(!pv.injected, 'the import preview shows a spreadsheet cell as text: a cell holding <u id="s11inj">x</u> must not become an element (found ' + (pv.injected ? 'an element' : 'text') + ')');
      // Cancel writes nothing
      const rc = await u.act(async () => { await P.click('#acImportModal button.btn-ghost'); });
      u.expectNoChange('import Cancel', rc);
      // import again, unselect row 2, Import Selected
      const [chooser2] = await Promise.all([P.waitForEvent('filechooser', { timeout: 10000 }), P.click('#ptab-docs-body-' + ID.A + ' button[onclick^="_acImportFile"]')]);
      await chooser2.setFiles(f);
      await P.waitForSelector('#acImportModal', { timeout: 15000 });
      const r = await u.act(async () => { await P.uncheck('#acImportModal .ac-imp-cb[data-idx="1"]'); await P.click('#acImportModal button.btn-em'); }, 600);
      const after = (await proj(0)).approvedChanges;
      check(r.paths.length === 2 && r.paths.every((x) => /^en_projects \[0\]\.approvedChanges\[[23]\]$/.test(x)) && JSON.stringify(after.slice(0, 2)) === JSON.stringify(before), 'UNDO SCOPE import: 2 rows appended (the unchecked row is not), the 2 stored rows are byte-equal, no other path changed');
      const ids = after.map((x) => x.id);
      note('imported rows: ' + JSON.stringify(after.slice(2).map((x) => ({ e: x.equipment, st: x.approvalStatus, cd: x.completedDate, by: x.approvedBy, src: x.source }))));
      check(after.length === 4 && new Set(ids).size === 4 && after.slice(2).every((x) => x.approvedBy === 'Tester' && x.source === 'Synth changes approved by Tester.csv' && !isNaN(Date.parse(x.importedAt))) && after[2].equipment === 'RTU-5' && after[3].equipment === 'VAV-3' && after[3].approvalStatus === 'Pending', 'imported rows hold approvedBy Tester, source = file name, importedAt, a blank status becomes Pending, unique ids');
      check(after[2].completedDate === '2026-05-06', 'an imported completed date 2026-05-06 is stored as that date (found "' + after[2].completedDate + '", a spreadsheet day number)');
      // undo scope of the stored import: remove the two imported rows by the UI
      for (const id of after.slice(2).map((x) => x.id)) await u.act(async () => { await acDel(id); });
      check(JSON.stringify((await proj(0)).approvedChanges) === JSON.stringify(before), 'deleting the 2 imported rows returns the stored rows to their first values (byte-equal)');
      // a file with no usable header
      const f2 = importCsv('bad.csv', [['a', 'b'], ['1', '2']]);
      const [chooser3] = await Promise.all([P.waitForEvent('filechooser', { timeout: 10000 }), P.click('#ptab-docs-body-' + ID.A + ' button[onclick^="_acImportFile"]')]);
      await chooser3.setFiles(f2);
      // The page answers a file with no usable header with a toast; wait for that answer (a fixed sleep passed without proof).
      await P.waitForFunction(() => /Could not find column headers/.test((document.getElementById('toastMsg') || {}).textContent || ''), null, { timeout: 60000 });
      await u.quiet(300);
      check(!(await u.visible('#acImportModal')) && (await S.takeWrites()).data.length === 0, 'a file with no recognised column headers opens no preview and writes nothing');
    }
    {
      // from saved documents
      const before = (await proj(0)).approvedChanges;
      const r = await u.act(async () => { await P.click('#ptab-docs-body-' + ID.A + ' button[onclick^="_acImportFromSaved"]'); await P.waitForSelector('#acSavedDocsModal'); });
      const list = await P.evaluate(() => ({ n: document.querySelector('#acSavedDocsModal').innerText.match(/(\d+) spreadsheet/)[1], items: [...document.querySelectorAll('#acSavedDocsModal div[onclick^="_acLoadSavedDoc"]')].map((d) => d.textContent.trim()) }));
      check(!r.writes.length && list.n === '1' && list.items.length === 1 && /changes approved by Tester\.csv/.test(list.items[0]), 'From Saved Docs lists only the spreadsheets saved to this project (1: ' + list.items.join(', ') + '; the .pdf is not listed), writes nothing');
      await P.click('#acSavedDocsModal div[onclick^="_acLoadSavedDoc"]');
      const shown = await P.waitForSelector('#acImportModal', { timeout: 5000 }).then(() => true, () => false);
      check(shown, 'clicking a saved spreadsheet opens the import preview (real saved-document ids are text like "pb1786...": the click handler is written _acLoadSavedDoc(project,pb1786...) with no quotes and fails)');
      if (!shown) { await P.evaluate((pid) => _acLoadSavedDoc(pid, 'pbS11a'), ID.A); await P.waitForSelector('#acImportModal', { timeout: 15000 }); }
      const pv = await P.evaluate(() => ({ rows: document.querySelectorAll('#acImportModal tbody tr').length, by: document.getElementById('acImpApprovedBy').value }));
      check(pv.rows === 3 && pv.by === 'Tester', 'the saved CSV opens the same preview: 3 rows, Approved By Tester');
      const r2 = await u.act(async () => { await P.click('#acImportModal button.btn-em'); }, 600);
      check(r2.paths.length === 3 && r2.paths.every((x) => /^en_projects \[0\]\.approvedChanges\[[234]\]$/.test(x)), 'UNDO SCOPE import from saved: 3 rows appended, nothing else changed');
      for (const id of (await proj(0)).approvedChanges.slice(2).map((x) => x.id)) await u.act(async () => { await acDel(id); });
      check(JSON.stringify((await proj(0)).approvedChanges) === JSON.stringify(before), 'the 3 imported rows are removed again; stored rows byte-equal');
    }
    // empty state on project C
    {
      await u.openProject(ID.C);
      await u.section('docs');
      await u.docsPill('approved');
      check(/No approved changes yet/.test(await u.text('#ptab-docs-body-' + ID.C)), 'Approved Changes of a project with none shows the empty message');
      await u.docsPill('meetings');
      check(/No meetings yet/.test(await u.text('#mtg-list-' + ID.C)), 'Meetings of a project with none shows the empty message');
    }

    // ======================================================================= MEETINGS
    console.log('[S11-B] Meetings');
    await u.openProject(ID.A);
    await u.section('docs');
    await u.docsPill('meetings');
    const mtgRows = () => P.evaluate((pid) => [...document.querySelectorAll('#mtg-list-' + pid + ' .mtg-row')].map((r) => ({ date: r.querySelector('.mtg-date').textContent, badge: r.querySelector('.mtg-badge').textContent, title: r.querySelector('.mtg-title').textContent.trim(), actions: [...r.querySelectorAll('.mtg-actions button')].map((b) => b.textContent.trim()) })), ID.A);
    const fmtDate = (s) => new Date(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    {
      const stored = (await proj(0)).meetings.slice().sort((a, b) => new Date(b.date) - new Date(a.date));
      const rows = await mtgRows();
      check(rows.length === stored.length && stored.every((m, i) => rows[i].date === fmtDate(m.date) && rows[i].badge === (m.type === 'agenda' ? 'Agenda' : 'Minutes') && rows[i].title === m.projectNickname + ' — ' + m.sectionHeading && JSON.stringify(rows[i].actions) === JSON.stringify(m.type === 'agenda' ? ['Word', 'PDF', 'To Minutes', 'Delete'] : ['Word', 'PDF', 'Delete'])), 'NUMBERS Meetings list: ' + rows.length + ' rows, newest meeting first, date, badge, "nickname — heading" and the buttons of each row equal the stored meetings');
      for (const [f, n] of [['agenda', 2], ['minutes', 1], ['report', 0], ['all', 3]]) {
        const label = { agenda: 'Agendas', minutes: 'Minutes', report: 'Reports', all: 'All' }[f];
        const r = await u.act(async () => { await P.click('#ptab-docs-body-' + ID.A + ' .ptpill:text-is("' + label + '")'); });
        const k = (await mtgRows()).length;
        const empty = /No meetings yet/.test(await u.text('#mtg-list-' + ID.A));
        check(k === n && (n > 0 || empty) && !r.writes.length, 'filter ' + label + ': ' + k + ' rows (stored ' + n + (n ? '' : ', the empty message shows') + '), no data write');
      }
    }
    // recurring info on project B and its auto-made agenda
    {
      await u.openProject(ID.B);
      await u.section('docs');
      await u.docsPill('meetings');
      const info = await u.text('#mtg-recur-info-' + ID.B);
      const r0 = backup.en_projects[1].recurringMeetings[0];
      const nths = ['', '1st', '2nd', '3rd', '4th'], days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      check(info.indexOf('Every ' + nths[r0.nthWeek] + ' ' + days[r0.weekday] + ' at ' + r0.time) >= 0, 'NUMBERS recurring line "' + info.replace(/\s+/g, ' ').trim().slice(0, 60) + '" = the stored schedule');
      const m = (await proj(1)).meetings || [];
      check(m.length === 1 && m[0].type === 'agenda' && m[0].topics.length >= 1 && m[0].topics[m[0].topics.length - 1].text === 'Questions?' && Number.isSafeInteger(m[0].id), 'recurring auto-generate: the page load made one agenda with its closing topic (' + m[0].topics.length + ' topic; a manual New Agenda gets the full template topics) and a numeric id');
      check(m[0].date.slice(0, 10) === recurDate, 'the auto-made agenda of a meeting set for ' + recurDate + ' at 23:00 local time carries that date (found ' + m[0].date + ')');
      const id0 = m[0].id;
      await S.reload();
      await u.showApp();
      const m2 = (await proj(1)).meetings || [];
      const tk = (await S.dump()).en_tasks.filter((t) => /^Meeting:/.test(t.text) && t.projId === ID.B);
      check(m2.length === 1 && m2[0].id === id0 && tk.length === 1, 'RELOAD: the auto-made agenda is not made twice (1 agenda, same id; 1 meeting task for it)');
      check(JSON.stringify(m2[0]) === JSON.stringify(m[0]), 'RELOAD: the agenda is byte-equal to the one first made');
    }
    // the editor
    await u.openProject(ID.A);
    await u.section('docs');
    await u.docsPill('meetings');
    const edField = (id) => P.inputValue('#' + id);
    const rowSel = (id) => '#mtg-list-' + ID.A + ' .mtg-row[onclick="openMeetingEditor(' + ID.A + ',' + id + ')"]';
    const openRow = async (id) => { await P.click(rowSel(id) + ' .mtg-title'); await P.waitForSelector('#meetingModal.open'); await P.waitForTimeout(300); };
    const closeEd = async () => { await P.evaluate(() => closeMeetingModal()); };
    {
      await openRow(101);
      const f = { nick: await edField('mtg-nickname'), head: await edField('mtg-heading'), date: await edField('mtg-date'), title: await u.text('#meetingModalTitle'), conv: await u.visible('#mtgConvertBtn') };
      check(f.nick === 'Synth District A' && f.head === 'Energy Management Services Program' && f.date === '2026-11-10T09:00' && /Edit Meeting Agenda/.test(f.title) && f.conv, 'the editor shows the stored agenda 101 (' + JSON.stringify(f) + ') and the Convert to Minutes button');
      const tp = await P.evaluate(() => [...document.querySelectorAll('#meetingModalBody input[onchange^="mtgUpdateTopic"]')].map((i) => i.value));
      const ct = await P.evaluate(() => [...document.querySelectorAll('#meetingModalBody input[onchange^="mtgUpdateContact"]')].map((i) => i.value).filter((v) => v));
      check(tp.join('|') === 'Welcome|Budget review|Questions?' && ct.indexOf('Synth Csc One') >= 0 && ct.indexOf('Synth Client Two') >= 0, 'NUMBERS editor topics (' + tp.length + ') and contact names equal the stored agenda');
      const r = await u.act(async () => { await P.click('#meetingModalFtr button:text-is("Save")'); }, 500);
      const m = (await proj(0)).meetings.find((x) => x.id === 101);
      const m0 = A0.meetings.find((x) => x.id === 101);
      const diffKeys = Object.keys(m).filter((k) => JSON.stringify(m[k]) !== JSON.stringify(m0[k]));
      check(diffKeys.every((k) => k === 'updatedAt' || k === 'history') && JSON.stringify(m.history.slice(0, 1)) === JSON.stringify(m0.history) && m.history.length === 2 && m.history[1].action === 'edited', 'NO-EDIT SAVE agenda 101: only updatedAt and one new "edited" history entry change (' + diffKeys.join(', ') + ')');
      check(!(await u.visible('#meetingModal.open')), 'Save closes the editor');
      // ONE EDIT: heading
      await openRow(101);
      const r2 = await u.act(async () => { await P.fill('#mtg-heading', 'S11 heading'); await P.click('#meetingModalFtr button:text-is("Save")'); }, 500);
      const m2 = (await proj(0)).meetings.find((x) => x.id === 101);
      check(m2.sectionHeading === 'S11 heading' && Object.keys(m2).filter((k) => JSON.stringify(m2[k]) !== JSON.stringify(m[k])).sort().join() === 'history,sectionHeading,updatedAt' && r2.paths.every((x) => /^en_projects \[0\]\.meetings\[0\]/.test(x)), 'ONE EDIT heading: sectionHeading changes, history and updatedAt are stamped, no other field and no other meeting changes');
      check(JSON.stringify((await proj(1)).meetings) === JSON.stringify(dump0.en_projects[1].meetings.length ? (await proj(1)).meetings : []), 'project B meetings untouched');
      // topic edit: one topic text
      await openRow(101);
      const r3 = await u.act(async () => { await P.fill('#meetingModalBody input[onchange^="mtgUpdateTopic(1,"]', 'Budget review edited'); await P.dispatchEvent('#meetingModalBody input[onchange^="mtgUpdateTopic(1,"]', 'change'); await P.click('#meetingModalFtr button:text-is("Save")'); }, 500);
      const m3 = (await proj(0)).meetings.find((x) => x.id === 101);
      check(m3.topics[1].text === 'Budget review edited' && m3.topics[0].text === 'Welcome' && m3.topics.length === 3 && JSON.stringify(m3.topics[0]) === JSON.stringify(m.topics[0]), 'ONE EDIT topic: topic 2 changed, topics 1 and 3 byte-equal');
      void r3;
      // restore the heading and topic text
      await openRow(101);
      await P.fill('#mtg-heading', 'Energy Management Services Program');
      await P.fill('#meetingModalBody input[onchange^="mtgUpdateTopic(1,"]', 'Budget review');
      await P.dispatchEvent('#meetingModalBody input[onchange^="mtgUpdateTopic(1,"]', 'change');
      await P.click('#meetingModalFtr button:text-is("Save")');
      await P.waitForTimeout(300);
    }
    // history
    {
      await openRow(101);
      const n = (await proj(0)).meetings.find((x) => x.id === 101).history.length;
      const r = await u.act(async () => { await P.click('#meetingModalFtr button:has-text("History")'); await P.waitForSelector('#mtgHistoryModal.open'); });
      const items = await P.evaluate(() => [...document.querySelectorAll('#mtgHistoryBody .mtg-hist-item')].map((i) => i.querySelector('span').textContent));
      check(!r.writes.length && items.length === n && items[0] === 'edited' && items[items.length - 1] === 'created', 'History lists the ' + n + ' stored entries, newest first, no data write (' + items.join(', ') + ')');
      await P.evaluate(() => document.getElementById('mtgHistoryModal').classList.remove('open'));
      await closeEd();
    }
    // new agenda: defaults, save
    {
      await P.click('#ptab-docs-body-' + ID.A + ' .ptpill:text-is("All")');
      const tplBefore = await u.key('en_meetingTemplates');
      await P.click('#ptab-docs-body-' + ID.A + ' button:text-is("+ New Agenda")');
      await P.waitForSelector('#meetingModal.open');
      await P.waitForTimeout(300);
      const f = { nick: await edField('mtg-nickname'), date: await edField('mtg-date'), title: await u.text('#meetingModalTitle'), conv: await u.visible('#mtgConvertBtn') };
      const localNow = new Date(FIXED.getTime() + 60000); // the clock has run a little
      const wantDate = c.ymd(localNow) + 'T' + c.pad2(localNow.getHours()) + ':00';
      check(f.title === 'New Meeting Agenda' && !f.conv && f.nick === (A0.client || A0.name), 'the new agenda form: title, no Convert button, nickname = the project client (' + f.nick + ')');
      check(f.date === wantDate, 'a new agenda starts at the current hour in local time: expected ' + wantDate + ', the form shows ' + f.date + ' (the UTC time)');
      const ct = await P.evaluate(() => [...document.querySelectorAll('#meetingModalBody input[onchange^="mtgUpdateContact"][onchange*="\'name\'"]')].map((i) => i.value));
      note('new agenda contact names: ' + JSON.stringify(ct));
      const stored = (await proj(0)).contacts;
      const want = stored.map((x) => ((x.title ? x.title + ' ' : '') + x.first + ' ' + x.last).trim());
      check(want.every((nme) => ct.indexOf(nme) >= 0), 'NUMBERS the client contact table lists the project contacts: ' + want.join(', '));
      const tp = await P.evaluate(() => [...document.querySelectorAll('#meetingModalBody input[onchange^="mtgUpdateTopic"]')].map((i) => i.value));
      const tpl = await u.key('en_meetingTemplates');
      check(tpl && tp.length === tpl.defaultTopics.length && tp[tp.length - 1] === 'Questions?', 'NUMBERS the new agenda has the template topics (' + tp.length + ') ending in "Questions?"');
      check(tpl && tpl.defaultTopicsVersion === 2 && JSON.stringify(tpl) === JSON.stringify(tplBefore), 'the default template en_meetingTemplates (version 2) was stored by the page load (checkRecurringMeetings reads it) and opening the editor leaves it byte-equal');
      const r = await u.act(async () => { await P.fill('#mtg-date', '2026-12-20T14:30'); await P.click('#meetingModalFtr button:text-is("Save")'); }, 600);
      const A = await proj(0);
      const nm = A.meetings[A.meetings.length - 1];
      const tasks = (await S.dump()).en_tasks.filter((t) => /^Meeting:/.test(t.text) && t.projId === ID.A);
      check(A.meetings.length === 4 && nm.type === 'agenda' && nm.date === '2026-12-20T14:30' && nm.history.length === 1 && nm.history[0].action === 'created' && nm.createdAt && nm.linkedAgendaId === null, 'ONE EDIT new agenda: one meeting added {type agenda, date 2026-12-20T14:30, history "created"}');
      const wrongPaths = r.paths.filter((x) => !/^en_projects \[0\]\.meetings\[3\]/.test(x) && !/^en_tasks \[\d+\]$/.test(x));
      check(!wrongPaths.length && tasks.length === 1 && tasks[0].due === '2026-12-20', 'the save changed the new meeting and added its task "' + (tasks[0] && tasks[0].text) + '" due 2026-12-20; nothing else (extra: ' + JSON.stringify(wrongPaths) + ')');
      globalThis.__newMeeting = nm.id;
    }
    // delete the new meeting: Cancel then Confirm; the task stays
    {
      const id = globalThis.__newMeeting;
      const before = (await proj(0)).meetings;
      const r0 = await u.act(async () => { await P.click(rowSel(id) + ' button:text-is("Delete")'); await P.waitForSelector('#confirmModal.open'); await P.click('#confirmModal .modal-ftr button.btn-ghost'); });
      check(!r0.paths.length && !r0.writes.length, 'Delete asks "Delete this meeting?"; Cancel writes nothing');
      const r = await u.act(async () => { await P.click(rowSel(id) + ' button:text-is("Delete")'); await P.waitForSelector('#confirmModal.open'); await P.click('#confirmModal .modal-ftr button:text-is("Confirm")'); });
      const after = (await proj(0)).meetings;
      check(after.length === before.length - 1 && JSON.stringify(after) === JSON.stringify(before.filter((m) => m.id !== id)) && r.paths.every((x) => /^en_projects \[0\]\.meetings\[3\]/.test(x) || /^en_deleted_records/.test(x) || /^en_tasks \[\d+\]/.test(x)), 'UNDO SCOPE delete meeting: only that meeting (and its own task) is gone, the other 3 are byte-equal');
      const tk = (await S.dump()).en_tasks.filter((t) => /^Meeting:/.test(t.text) && t.projId === ID.A && t.due === '2026-12-20');
      check(tk.length === 0, 'deleting a meeting removes the task made for it (found ' + tk.length + ' task left: "' + (tk[0] && tk[0].text) + '" due ' + (tk[0] && tk[0].due) + ')');
    }
    // To Minutes from the list row
    {
      const before = (await proj(0)).meetings;
      const r = await u.act(async () => { await P.click(rowSel(102) + ' button:text-is("To Minutes")'); await P.waitForSelector('#meetingModal.open'); }, 600);
      const after = (await proj(0)).meetings;
      const mn = after[after.length - 1];
      const src = before.find((m) => m.id === 102);
      check(after.length === before.length + 1 && mn.type === 'minutes' && mn.linkedAgendaId === 102 && mn.date === src.date && JSON.stringify(mn.topics) === JSON.stringify(src.topics) && mn.history.length === 1 && mn.history[0].action === 'converted_from_agenda' && JSON.stringify(after.slice(0, before.length)) === JSON.stringify(before), 'ONE EDIT To Minutes (list row): a minutes copy of agenda 102 is added (linked to 102, same date and topics, history "converted_from_agenda"), the other meetings are byte-equal');
      check(/Edit Meeting Minutes/.test(await u.text('#meetingModalTitle')), 'the minutes editor opens');
      await closeEd();
      void r;
      // remove it
      await P.evaluate((pid) => { const p = projects.find((x) => x.id === pid); p.meetings = p.meetings.filter((m) => m.type !== 'minutes' || m.id === 103); sset('en_projects', projects); renderMeetingsList(pid); }, ID.A);
    }
    // To Minutes from the editor of the second agenda
    {
      await openRow(102);
      const before = (await proj(0)).meetings;
      await P.click('#mtgConvertBtn');
      await P.waitForTimeout(700);
      const after = (await proj(0)).meetings;
      const added = after.filter((m) => !before.some((b) => b.id === m.id));
      const editorOpen = await u.visible('#meetingModal.open');
      const title = editorOpen ? await u.text('#meetingModalTitle') : '(closed)';
      check(added.length === 1 && added[0].linkedAgendaId === 102 && editorOpen && /Minutes/.test(title), 'Convert to Minutes in the editor of agenda 102 makes minutes linked to 102 and opens them (found: the button saves the agenda and stops: ' + added.length + ' new meeting, editor ' + title + ')');
      await P.evaluate((pid) => { const p = projects.find((x) => x.id === pid); p.meetings = p.meetings.filter((m) => m.type !== 'minutes' || m.id === 103); sset('en_projects', projects); renderMeetingsList(pid); closeMeetingModal(); }, ID.A);
    }

    // ======================================================================= OUTPUTS (check 6)
    console.log('[S11-B] Downloads');
    {
      await u.openProject(ID.A);
      await u.section('docs');
      await u.docsPill('meetings');
      const m = (await proj(0)).meetings.find((x) => x.id === 101);
      const expectName = (ext) => P.evaluate((a) => meetingFileName(a.m, a.ext), { m, ext });
      await S.takeWrites();
      const word = await c.downloadOf(S, () => P.click(rowSel(101) + ' button[title="Download Word"]'), 40000);
      check(word.name === await expectName('.docx') && word.buf.length > 3000 && word.buf.slice(0, 2).toString() === 'PK', 'OUTPUT Word (list row): file "' + word.name + '" = meetingFileName(meeting, .docx) = "' + (await expectName('.docx')) + '", a zip of ' + word.buf.length + ' bytes');
      const wt = await docxText(word.buf);
      const need = [m.projectNickname, m.sectionHeading, 'Welcome', 'Budget review', 'Questions?', 'Synth sub a', 'Synth Csc One', 'Synth Client One', '555-0202', 'c2@example.test', 'Agenda'];
      const miss = need.filter((n) => wt.indexOf(n) < 0);
      check(!miss.length, 'OUTPUT Word text holds nickname, heading, every topic and sub-item, both contacts tables with phone and e-mail (missing: ' + JSON.stringify(miss) + ')');
      const d = new Date(m.date);
      const dateOk = wt.indexOf(String(d.getFullYear())) >= 0 && (wt.indexOf(d.toLocaleDateString('en-US', { month: 'long' })) >= 0 || wt.indexOf(d.toLocaleDateString('en-US', { month: 'short' })) >= 0);
      check(dateOk, 'OUTPUT Word shows the meeting date (month and year of ' + m.date + ')');
      const order = ['Welcome', 'Budget review', 'Questions?'].map((t) => wt.indexOf(t));
      check(order[0] < order[1] && order[1] < order[2], 'OUTPUT Word topics are in the stored order');
      const pdf = await c.downloadOf(S, () => P.click(rowSel(101) + ' button[title="Download PDF"]'), 40000);
      check(pdf.name === await expectName('.pdf') && pdf.buf.slice(0, 4).toString() === '%PDF', 'OUTPUT PDF (list row): file "' + pdf.name + '" = meetingFileName(meeting, .pdf), ' + pdf.buf.length + ' bytes');
      const pt = await pdfText(pdf.buf);
      const pnorm = pt.text.replace(/\s+/g, ' ');
      const pmiss = ['Synth District A', 'Welcome', 'Budget review', 'Questions?', 'Synth Csc One', 'Synth Client One', '555-0202', 'c2@example.test'].filter((n) => pnorm.indexOf(n) < 0);
      check(!pmiss.length && pt.pages >= 1, 'OUTPUT PDF text (' + pt.pages + ' page' + (pt.pages > 1 ? 's' : '') + ') holds the same nickname, topics and contacts (missing: ' + JSON.stringify(pmiss) + ')');
      // minutes row downloads
      const wm = await c.downloadOf(S, () => P.click(rowSel(103) + ' button[title="Download Word"]'), 40000);
      const m3 = (await proj(0)).meetings.find((x) => x.id === 103);
      check(wm.name === await P.evaluate((mm) => meetingFileName(mm, '.docx'), m3) && /Meeting Minutes 2026\.10\.13\.docx$/.test(wm.name), 'OUTPUT Word of the minutes: "' + wm.name + '" ends "Meeting Minutes 2026.10.13.docx"');
      // editor buttons (meetingFileFromEditor): the file is made from the editor fields, unsaved edits included
      await openRow(101);
      await P.fill('#mtg-nickname', 'Synth Unsaved Name');
      const we = await c.downloadOf(S, () => P.click('#meetingModalFtr button:text-is("Download Word")'), 40000);
      const wet = await docxText(we.buf);
      check(wet.indexOf('Synth Unsaved Name') >= 0 && /^Synth Unsaved Name - /.test(we.name), 'OUTPUT Word from the editor holds the unsaved nickname and the file name uses it ("' + we.name + '")');
      const pe = await c.downloadOf(S, () => P.click('#meetingModalFtr button:text-is("Download PDF")'), 40000);
      check((await pdfText(pe.buf)).text.indexOf('Synth Unsaved Name') >= 0 && /^Synth Unsaved Name - .*\.pdf$/.test(pe.name), 'OUTPUT PDF from the editor holds the unsaved nickname, file name "' + pe.name + '"');
      await closeEd();
      const w = await S.takeWrites();
      check(w.data.length === 0 && JSON.stringify((await proj(0)).meetings.find((x) => x.id === 101)) === JSON.stringify(m), 'the five downloads wrote no data and left the stored meeting 101 byte-equal (' + w.data.length + ' writes)');
    }
    {
      // preview frame of the editor is a blob document that shows the same nickname
      await openRow(101);
      await P.waitForTimeout(1500);
      const src = await P.evaluate(() => document.getElementById('mtgPreviewFrame').src);
      check(/^blob:/.test(src), 'the editor preview is a blob document (' + src.slice(0, 12) + '...)');
      await closeEd();
    }

    // ======================================================================= escaping of stored text (the same rule for every list)
    console.log('[S11-B] Stored text shown as text');
    {
      const inj = (id) => '<u id="' + id + '">x</u>';
      await P.evaluate((a) => {
        const p = projects[0];
        p.meetings[0].projectNickname = a.m;
        p.contacts[0].first = a.c;
        tasks.push({ id: 990001, text: a.t, due: a.d, projId: 900201, pri: 'normal', done: false });
        sset('en_projects', projects); sset('en_tasks', tasks);
      }, { m: inj('s11mtg'), c: inj('s11ct'), t: inj('s11task'), d: TODAY });
      await u.openProject(ID.A);
      await u.section('docs'); await u.docsPill('meetings');
      const inMtg = await P.evaluate(() => !!document.getElementById('s11mtg'));
      check(!inMtg, 'the Meetings list shows a stored nickname as text (found ' + (inMtg ? 'an element made from it' : 'text') + ')');
      await u.section('contacts');
      const inCt = await P.evaluate(() => !!document.getElementById('s11ct'));
      check(!inCt, 'the Contacts section shows a stored contact name as text (found ' + (inCt ? 'an element made from it' : 'text') + ')');
      await u.goHome();
      const inTask = await P.evaluate(() => !!document.getElementById('s11task'));
      check(!inTask, 'the Home task list shows a stored task text as text (found ' + (inTask ? 'an element made from it' : 'text') + ')');
      await P.evaluate(() => { tasks = tasks.filter((t) => t.id !== 990001); sset('en_tasks', tasks); });
    }

    // ======================================================================= Agreement report modal (opened as the Equipment Matrix opens it)
    {
      const r = await S.open('Agreement report modal', async () => { if (typeof openAgreementReportModal === 'function') openAgreementReportModal(900201); });
      note('openAgreementReportModal is reached from the Equipment Matrix, not from the Documents tab; called directly: ' + (r.ok ? 'no error, no data write' : lib.describe(r)));
      await P.evaluate(() => { document.querySelectorAll('.modal-bg.open').forEach((e) => e.classList.remove('open')); });
    }

    // ======================================================================= dead code
    note('no screen reaches saveRecurring/recurringModal (the modal has no body), openMtgTemplateSettings/saveMeetingTemplate (no button); recurring meetings are set from the agenda editor (covered by tools/test-save-keeps-values-medium1.js)');

    // RELOAD of the approved changes and meetings after all of the above
    await S.reload();
    await u.showApp();
    {
      const D = await S.dump();
      check(JSON.stringify(D.en_projects[0].approvedChanges) === JSON.stringify(A0.approvedChanges), 'RELOAD the approved changes are the stored first values (' + D.en_projects[0].approvedChanges.length + ' rows, byte-equal)');
      check(D.en_projects[0].meetings.length === 3 && D.en_projects[1].meetings.length === 1, 'RELOAD meetings: A has 3, B has its 1 auto-made agenda');
    }
    check(S.blockedRequests.length === 0, 'no request left the local server (' + S.blockedRequests.length + ' blocked' + (S.blockedRequests.length ? ': ' + S.blockedRequests.join(' | ') + ' || page state at the request: ' + S.fetchTrace.join(' | ') : '') + ')');
    const errs = S.errors.concat(S.pageErrors);
    check(errs.filter((e) => !/advisory/.test(e)).length === 0, 'no console or page error during the whole run (' + errs.slice(0, 2).join(' | ') + ')');
  } finally {
    await S.close().catch(() => {});
    srv.close();
    openS = null;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
  }
}

process.on('SIGTERM', async () => { try { if (openS) await openS.close(); } catch (e) {} process.exit(1); });
main().then(() => process.exit(h.done()), (e) => { console.log('FAIL: test crashed: ' + (e && e.stack || e)); h.done(); process.exit(1); });
