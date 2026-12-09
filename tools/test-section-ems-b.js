// tools/test-section-ems-b.js: SECTION TEST S15 part b (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md row S15): the stand-alone ems-leads.html.
// Same checks as part a where the page has the feature (NUMBERS, table, drag, drawer, activity, AI, new lead, import CSV, Export CSV, delete) plus the check that the page text
// has no broken characters. It has no client types, field editor, Raw Data table or Delete All (listed as copy differences). Synthetic leads (tools/section-s15-common.js).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-ems-b.js
'use strict';
const s15 = require('./section-s15-common.js');
const { DIFFS, ED, KEY, LEADS, NOW, REPO, SA, actDump, backupWith, bare, FKEY, TKEY, check, clone, closeDrawer, closeMigrate, common, confirmAction, diffNote, download, dragTo, emsPart, enter, errText, exportAndDelete, fmtK, fs, idx, installDialogs, leadsOf, lib, makeChecker, mk, noErr, noWrite, numbers, onlyIn, openDrawer, openEd, openFn, openSa, parseCsv, path, pick, quiet, reloadFn, run, rx, seed, setVal, short, sleep, st, tableChecks, val } = s15;
async function main(base) {
  const S = await lib.openApp('s15-sa', REPO, base);
  const P = S.page;
  try {
    P.setDefaultTimeout(10000);
    installDialogs(S);
    await S.restore(backupWith());
    console.log('[ems-leads.html] LOAD');
    let r = await actDump(S, async () => { await openSa(S, base); });
    check(quiet(r) && JSON.stringify(leadsOf(r.after)) === JSON.stringify(LEADS), 'opening the page writes no ems_* key and leaves the old-format leads byte-equal (' + short(r) + ')');
    r = await actDump(S, async () => { await reloadFn(S, SA); });
    check(quiet(r) && JSON.stringify(leadsOf(r.after)) === JSON.stringify(LEADS), 'a reload writes no ems_* key (' + short(r) + ')');
    r = await actDump(S, async () => { for (const v of ['followups', 'analytics', 'pipeline']) { await P.evaluate((x) => switchView(x, document.querySelectorAll('.ntab')[['pipeline', 'table', 'followups', 'analytics'].indexOf(x)]), v); await sleep(200); } });
    check(noWrite(r), 'switching between Pipeline, Follow-ups and Analytics writes nothing');
    // old-format date "3/5/2027" is shown as a date (display only; stored text unchanged)
    const shownDates = await P.evaluate(() => ({ card: document.querySelector('.lead-card[data-lead-id="syn1"]').textContent, bad: /Invalid Date/.test(document.body.innerText) }));
    check(/Mar 5, 2027/.test(shownDates.card) && !shownDates.bad, 'the old date "3/5/2027" shows as "Mar 5, 2027" on the card, not "Invalid Date" (' + shownDates.card.replace(/\s+/g, ' ').slice(-40) + ')');
    await P.evaluate(() => { const x = JSON.parse(JSON.stringify(DB.get('ems_leads_v1'))); x[0].nextActionDate = '3/5/2020'; x[0].lastContact = '11/2/2025'; window.__t = x; });
    r = await actDump(S, async () => { await P.evaluate(() => { leads = JSON.parse(JSON.stringify(window.__t)); renderAll(); switchView('table', document.querySelectorAll('.ntab')[1]); }); await sleep(200); });
    const tdates = await P.evaluate(() => { const t = document.querySelector('#tableBody tr[data-lead-id="syn1"]'); return { cells: [...t.children].slice(-2).map((c) => c.textContent.trim()), red: t.children[6].style.color, fu: (document.querySelector('#followupStats') || { textContent: '' }).textContent.replace(/\s+/g, ' ') }; });
    check(noWrite(r) && tdates.cells[0] === 'Mar 5, 2020' && tdates.cells[1] === 'Nov 2, 2025' && /danger/.test(tdates.red) && /Overdue ?1/.test(tdates.fu), 'table shows the old-format dates "3/5/2020" and "11/2/2025" as "' + tdates.cells.join('" and "') + '", the past next-action date is red, Follow-ups counts it Overdue (' + tdates.fu.slice(0, 50) + ')');
    await reloadFn(S, SA);
    // mojibake in the visible text
    const bad = await P.evaluate(() => (document.body.innerText.match(/[ÂÃâ][^\s\w]{0,2}|[Ââ][\u0080-¿œšž†•€™]+/g) || []).slice(0, 5));
    check(bad.length === 0, 'the page text has no broken characters such as "Â·" or "â†•" (' + JSON.stringify(bad) + ')');
    await common(S, SA);
    // import CSV (stand-alone copy: add every row, no merge, no field editor)
    console.log('[ems-leads.html] import CSV');
    await P.evaluate(() => openImportModal());
    const csv = 'Customer,City,Status,Annual Value\r\nTheta Import Co,Oakdale,qualifying,9000\r\n,Nowhere,,\r\nTheta Import Co,Pinecrest,bogus,1000\r\n';
    r = await actDump(S, async () => { await setVal(S, '#csvPaste', csv); await sleep(350); });
    check(noWrite(r) && /Found 3 rows and 4 columns/.test(await P.evaluate(() => document.getElementById('csvParseStatus').textContent)), 'pasting a CSV shows "Found 3 rows and 4 columns" and writes nothing');
    await P.evaluate(() => { const s = [...document.querySelectorAll('#mapBody select')]; s[2].value = 'stage'; });
    const before = leadsOf(await S.dump());
    r = await actDump(S, async () => { await P.locator('#importBtn').click(); await sleep(500); });
    const L = leadsOf(r.after);
    const th = L.filter((l) => l.company === 'Theta Import Co');
    check(onlyIn(r, KEY, /^\[\d+\]/) && L.length === before.length + 2 && th.length === 2 && th[0].stage === 'Qualifying' && th[1].stage === 'Prospect' && JSON.stringify(L.slice(0, before.length)) === JSON.stringify(before), 'import CSV: 2 leads are added (no merge, the blank-company row is skipped); "qualifying" becomes Qualifying, "bogus" becomes Prospect; the old leads are byte-equal');
    diffNote('Import CSV: energy-department.html merges rows of one company into buildings, has duplicate modes (merge/skip/separate), a field editor with custom fields and stores dates as ISO; ems-leads.html adds every row as its own lead, has none of these, and stores dates as typed.');
    await numbers(S, SA, 'ems-leads.html NUMBERS after the import');
    await exportAndDelete(S, SA);
    for (const [what, sel] of [['client types', '[onclick*="ClientType"]'], ['field editor', '[onclick*="FieldEditor"]'], ['Raw Data table', '[onclick*="RawTable"]'], ['Delete All', '[onclick*="DeleteAll"]'], ['client type column', '#etableClientType, #d-clientType']]) if ((await P.locator(sel).count()) === 0) diffNote('ems-leads.html has no ' + what + '; energy-department.html has it.');
    check(noErr(S), 'no console or page error in the ems-leads.html run (' + errText(S) + ')');
  } finally { await S.close(); }
}
run('S15 ems b (ems-leads.html)', main);
