// tools/section-s15-common.js: shared code of the S15 section tests (tools/test-section-ems-a.js = energy-department.html EMS view, tools/test-section-ems-b.js = ems-leads.html;
// backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md row S15 and side finding 4). Not a test (the gate runs only tools/test-*.js).
// It holds the synthetic leads, the selectors of the two code copies (ED, SA), the checks both copies share (NUMBERS, table, drag, drawer, activity, AI, new lead,
// export CSV, delete) and the runner. The two pages are two copies of one rule: nothing is merged here; a difference the test sees prints "[copy difference]".
// Synthetic leads only. Every expected value is counted from the stored leads in the page's own store, not from the page output.
'use strict';
const path = require('path');
const fs = require('fs');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, clone, bare, pick, makeChecker, enter, actDump, short, parseCsv } = c;
const { mkTmpDir, rmTmp } = require('./tmp-root.js');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = makeChecker();
const KEY = 'ems_leads_v1', FKEY = 'ems_field_defs', TKEY = 'ems_client_types';
const DIFFS = [];
const diffNote = (s) => { DIFFS.push(s); console.log('  [copy difference] ' + s); };

// Synthetic leads. They carry _origIdx (as an import makes them), so one edit does not stamp the other leads. L1 has old-format values on purpose.
const NOW = '2026-01-05T00:00:00.000Z';
const mk = (i, company, stage, pri, val, extra) => Object.assign({ id: 'syn' + i, company, stage, priority: pri, annualValue: val, cscContact: i % 2 ? 'Rep One' : 'Rep Two', tags: [], activity: [], buildings: [], createdAt: NOW, updatedAt: NOW, _origIdx: i - 1 }, extra || {});
const LEADS = [
  mk(1, 'Alpha Test Co', 'Prospect', 'High', '12000', { clientType: 'School', nextActionDate: '3/5/2027', nextAction: 'Call', buildings: [{ id: 'bsyn1', name: 'Main', address: '1 Test St', city: 'Testville', state: 'Not Connected', zip: '', sqft: '', notes: '', buildingType: '' }] }),
  mk(2, 'Beta Test Co', 'Qualifying', 'Medium', '30000', { 'SA #': 'SA-77' }),
  mk(3, 'Gamma Test Co', 'Proposal', 'Low', '5000'),
  mk(4, 'Delta Test Co', 'Won', 'High', '8000'),
  mk(5, 'Epsilon, "Q" Test Co', 'Lost', 'Low', ''),
];
const ED = { name: 'energy-department.html', stages: ['Prospect', 'Qualifying', 'Proposal', 'Won', 'Lost'], p: 'ed-', n: 'enl-', body: '#estage-', stats: '#emsStatsRow', sb: '#esb-count-', sbAll: '#esb-count-all', tbody: '#emsTableBody', drawer: '#emsLeadDrawer', save: 'button[onclick="emsSaveDrawer()"]', del: 'button[onclick="emsDeleteLead()"]', act: '#emsActNote', actBtn: 'button[onclick="emsAddActivity()"]', ai: '#emsAIOutput', newBtn: 'button[onclick="emsOpenNew()"]', newSave: 'button[onclick="emsSaveNew()"]', newModal: '#emsNewModal', tableTab: '.ems-ntab:has-text("All Leads")', tableSearch: '#etableSearch', tableStage: '#etableStage', sortSel: 'th[data-sort-col="%"]', exportBtn: '#eview-table button[onclick="emsExportCSV()"]', pipeTab: '.ems-ntab:has-text("Pipeline")' };
const SA = { name: 'ems-leads.html', stages: ['Prospect', 'Contacted', 'Qualifying', 'Proposal', 'Negotiating', 'Won', 'Lost', 'On Hold'], p: 'd-', n: 'nl-', body: '#stage-', stats: '#statsRow', sb: '#sb-count-', sbAll: '#sb-count-all', tbody: '#tableBody', drawer: '#leadDrawer', save: 'button[onclick="saveDrawerChanges()"]', del: 'button[onclick="deleteCurrentLead()"]', act: '#actNote', actBtn: 'button[onclick="addActivity()"]', ai: '#aiOutput', newBtn: 'button[onclick="openNewLeadModal()"]', newSave: 'button[onclick="saveNewLead()"]', newModal: '#newLeadModal', tableTab: '.ntab:has-text("All Leads")', tableSearch: '#tableSearch', tableStage: '#tableStage', sortSel: 'th[onclick="sortTable(\'%\')"]', exportBtn: '#view-table button[onclick="exportCSV()"]', pipeTab: '.ntab:has-text("Pipeline")' };
const fmtK = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1000 ? (n / 1000).toFixed(0) + 'K' : n.toLocaleString());
const val = (l) => +l.annualValue || 0;
const leadsOf = (d) => pick(d, KEY) || [];
const emsPart = (r) => ({ writes: r.writes.filter((w) => /ems_/.test(w.k)), changed: r.changed.filter((x) => /ems_/.test(x.key)) });
const quiet = (r) => { const e = emsPart(r); return e.writes.length === 0 && e.changed.length === 0; };
const noWrite = (r) => r.writes.length === 0 && r.changed.length === 0;
// exactly one key changed, and every changed path matches re
const onlyIn = (r, key, re) => r.changed.length === 1 && bare(r.changed[0].key) === key && r.changed[0].paths.length > 0 && r.changed[0].paths.every((p) => re.test(p));
// A delete stores the lead list and one tombstone per deleted lead (en_deleted_records, the sync layer's record of a delete): exactly these two keys change.
const deletedOnly = (r, ids) => { const k = r.changed.map((x) => bare(x.key)).sort(); const t = r.changed.find((x) => bare(x.key) === 'en_deleted_records'); return JSON.stringify(k) === JSON.stringify([KEY, 'en_deleted_records']) && !!t && ids.every((id) => JSON.stringify(pick(r.after, 'en_deleted_records') || {}).indexOf('"' + id + '"') >= 0); };
const noErr = (S) => S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0;
const errText = (S) => [...S.loadErrors, ...S.errors, ...S.pageErrors].slice(0, 2).join(' | ');

function backupWith(extra) {
  const b = seed.buildBackup();
  b[KEY] = clone(LEADS);
  return Object.assign(b, extra || {});
}
async function download(S, clickFn) {
  const dir = mkTmpDir('s15-dl-');
  try {
    const [dl] = await Promise.all([S.page.waitForEvent('download', { timeout: 20000 }), clickFn()]);
    const f = path.join(dir, 'x.dl');
    await dl.saveAs(f);
    return { name: dl.suggestedFilename(), text: fs.readFileSync(f, 'utf8') };
  } finally { rmTmp(dir); }
}
function installDialogs(S) {
  S.dialogs = [];
  S.dlgAnswer = 'accept';
  S.page.on('dialog', (d) => { S.dialogs.push(d.type() + ': ' + d.message()); return S.dlgAnswer === 'dismiss' ? d.dismiss() : d.accept(); });
}
// confirm: the ED page asks with its own modal (confirmAsync); the stand-alone page uses window.confirm (handled by installDialogs).
async function confirmAction(S, A, clickFn, answer) {
  if (A === SA) { S.dlgAnswer = answer ? 'accept' : 'dismiss'; await clickFn(); await sleep(400); S.dlgAnswer = 'accept'; return; }
  await clickFn();
  await S.page.waitForSelector('#confirmModal.open', { timeout: 5000 });
  await S.page.locator('#confirmModal .modal-ftr button:has-text("' + (answer ? 'Confirm' : 'Cancel') + '")').click();
  await sleep(400);
}
async function openEd(S) {
  await enter(S);
  await S.page.evaluate(() => sv('ems', document.querySelector('.s-item[onclick*="\'ems\'"]')));
  await S.page.waitForSelector('#emsPipeline .stage-col', { timeout: 15000 });
  await sleep(300);
}
async function openSa(S, base) {
  await S.page.goto(base + '/ems-leads.html', { waitUntil: 'load' });
  await S.settle();
  await S.page.waitForSelector('#pipeline .stage-col', { timeout: 15000 });
  await sleep(300);
}
const openFn = (S, A, base) => (A === ED ? openEd(S) : openSa(S, base));
const reloadFn = async (S, A) => { await S.reload(); if (A === ED) { await enter(S); await S.page.evaluate(() => sv('ems', document.querySelector('.s-item[onclick*="\'ems\'"]'))); await S.page.waitForSelector('#emsPipeline .stage-col'); } else await S.page.waitForSelector('#pipeline .stage-col'); await sleep(300); };
const closeMigrate = (S) => S.page.evaluate(() => { const m = document.getElementById('emsMigrateModal'); if (m) m.remove(); return !!m; });
const setVal = (S, sel, v) => S.page.evaluate((a) => { const e = document.querySelector(a.sel); e.value = a.v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, { sel, v });
const openDrawer = async (S, A, id) => { await S.page.locator('#' + (A === ED ? 'emsPipeline' : 'pipeline') + ' .lead-card[data-lead-id="' + id + '"]').click(); await S.page.waitForSelector(A.drawer + '.open'); await sleep(250); };
const closeDrawer = async (S, A) => { await S.page.evaluate((a) => (a === 'ED' ? emsCloseDrawer() : closeDrawer()), A === ED ? 'ED' : 'SA'); await sleep(150); };
async function idx(S, id) { return leadsOf(await S.dump()).findIndex((l) => l.id === id); }
const rx = (i, ...f) => new RegExp('^\\[' + i + '\\]\\.(' + f.join('|') + ')$');

// NUMBERS: what the pipeline, stat cards, sidebar and table show equals what is stored.
async function numbers(S, A, label) {
  const leads = leadsOf(await S.dump());
  const sh = await S.page.evaluate((a) => ({
    cols: a.stages.map((s) => { const b = document.querySelector(a.body + s.replace(' ', '-')); return { s, hdr: b ? b.parentElement.querySelector('.stage-count').textContent.replace(/\s+/g, ' ').trim() : null, cards: b ? b.querySelectorAll('.lead-card').length : -1 }; }),
    stats: [...document.querySelectorAll(a.stats + ' .stat')].map((e) => e.querySelector('.stat-val').textContent.trim()),
    sbAll: document.querySelector(a.sbAll).textContent.trim(),
    sb: a.stages.map((s) => { const e = document.querySelector(a.sb + s.toLowerCase().replace(' ', '-')); return e ? e.textContent.trim() : null; }),
    rows: [...document.querySelectorAll(a.tbody + ' tr[data-lead-id]')].map((t) => t.dataset.leadId),
  }), { stages: A.stages, body: A.body, stats: A.stats, sbAll: A.sbAll, sb: A.sb, tbody: A.tbody });
  const okCols = sh.cols.every((x) => { const ls = leads.filter((l) => l.stage === x.s); const sum = ls.reduce((s, l) => s + val(l), 0); return x.cards === ls.length && x.hdr === ls.length + (sum > 0 ? ' · $' + fmtK(sum) : ''); });
  check(okCols, label + ': every stage column shows the count and sum of the stored leads (' + sh.cols.map((x) => x.s + ' ' + x.hdr).join('; ') + ')');
  const totalVal = leads.filter((l) => l.stage !== 'Lost').reduce((s, l) => s + val(l), 0), wonVal = leads.filter((l) => l.stage === 'Won').reduce((s, l) => s + val(l), 0);
  check(sh.stats[0] === String(leads.length) && sh.stats[1] === '$' + fmtK(totalVal) && sh.stats[2] === '$' + fmtK(wonVal), label + ': stat cards Total ' + sh.stats[0] + ', Pipeline ' + sh.stats[1] + ', Won ' + sh.stats[2] + ' equal the stored leads (' + leads.length + ', $' + fmtK(totalVal) + ', $' + fmtK(wonVal) + ')');
  check(sh.sbAll === String(leads.length) && A.stages.every((s, i) => sh.sb[i] === null || sh.sb[i] === String(leads.filter((l) => l.stage === s).length)), label + ': sidebar counts equal the stored leads (' + sh.sbAll + ' / ' + sh.sb.join(',') + ')');
  return sh;
}
// Table: open the All Leads tab, filters and sorts write nothing, row sets equal the stored leads
async function tableChecks(S, A) {
  await S.page.click(A.tableTab);
  await sleep(250);
  const leads = leadsOf(await S.dump());
  let rows = await S.page.evaluate((s) => [...document.querySelectorAll(s + ' tr[data-lead-id]')].map((t) => t.dataset.leadId), A.tbody);
  check(rows.length === leads.length && leads.every((l) => rows.includes(l.id)), A.name + ' table: one row per stored lead (' + rows.length + ' of ' + leads.length + ')');
  let r = await actDump(S, async () => { await setVal(S, A.tableSearch, 'beta'); await sleep(250); });
  rows = await S.page.evaluate((s) => [...document.querySelectorAll(s + ' tr[data-lead-id]')].map((t) => t.dataset.leadId), A.tbody);
  check(noWrite(r) && rows.length === 1 && rows[0] === 'syn2', A.name + ' table: search "beta" shows only Beta Test Co and writes nothing (' + rows.join(',') + ')');
  await setVal(S, A.tableSearch, '');
  r = await actDump(S, async () => { await S.page.selectOption(A.tableStage, 'Won'); await sleep(250); });
  rows = await S.page.evaluate((s) => [...document.querySelectorAll(s + ' tr[data-lead-id]')].map((t) => t.dataset.leadId), A.tbody);
  check(noWrite(r) && rows.length === leads.filter((l) => l.stage === 'Won').length, A.name + ' table: stage filter Won shows ' + rows.length + ' row(s) and writes nothing');
  await S.page.selectOption(A.tableStage, '');
  r = await actDump(S, async () => { await S.page.click(A.sortSel.replace('%', 'company')); await sleep(200); if (A === ED) { await S.page.click(A.sortSel.replace('%', 'company')); await sleep(200); } });
  const names = await S.page.evaluate((s) => [...document.querySelectorAll(s + ' tr[data-lead-id] .td-company')].map((t) => t.textContent.trim()), A.tbody);
  const want = names.slice().sort((a, b) => b.localeCompare(a));
  check(noWrite(r) && JSON.stringify(names) === JSON.stringify(want), A.name + ' table: Company sorts descending (ems-leads.html starts ascending, energy-department.html starts unsorted: 1 or 2 clicks) and writes nothing');
  await S.page.click(A.pipeTab);
  await sleep(200);
}
// Drag a card to another stage column
async function dragTo(S, A, id, stage) {
  const card = S.page.locator('.lead-card[data-lead-id="' + id + '"]');
  await card.dragTo(S.page.locator(A.body + stage.replace(' ', '-')));
  await sleep(500);
}
// Shared actions of both copies. Returns nothing; every check is recorded.
async function common(S, A) {
  const P = S.page;
  console.log('[' + A.name + '] pipeline, table, drawer, activity, AI, new lead');
  await numbers(S, A, A.name + ' NUMBERS (seed)');
  await tableChecks(S, A);
  // drag: Proposal -> Won
  let i3 = await idx(S, 'syn3');
  let r = await actDump(S, async () => { await dragTo(S, A, 'syn3', 'Won'); });
  check(onlyIn(r, KEY, rx(i3, 'stage', 'updatedAt')) && leadsOf(r.after)[i3].stage === 'Won', A.name + ' drag Gamma to Won: only stage and updatedAt of that lead change (' + short(r) + ')');
  await numbers(S, A, A.name + ' NUMBERS after the drag');
  r = await actDump(S, async () => { await dragTo(S, A, 'syn3', 'Won'); });
  check(noWrite(r), A.name + ' drag a card to the stage it is already in writes nothing (' + short(r) + ')');
  // drawer: open, Save with no edit
  const i1 = await idx(S, 'syn1');
  r = await actDump(S, async () => { await openDrawer(S, A, 'syn1'); });
  check(noWrite(r), A.name + ' opening the drawer writes nothing');
  const shown = await P.evaluate((a) => ({ company: document.getElementById(a.p + 'company').value, date: document.getElementById(a.p + 'nextActionDate').value, note: (document.getElementById(a.p + 'nextActionDate').nextElementSibling || {}).textContent || '' }), { p: A.p });
  check(shown.company === 'Alpha Test Co' && /^(2027-03-05|)$/.test(shown.date), A.name + ' the drawer shows the stored company and date as "' + shown.date + '" (stored text "3/5/2027"' + (shown.note ? '; note "' + shown.note + '"' : '') + ')');
  r = await actDump(S, async () => { await P.locator(A.save).click(); await sleep(300); });
  check(noWrite(r), A.name + ' NO-EDIT SAVE: Save with nothing changed leaves every stored key byte-equal; old date "3/5/2027" stays (' + short(r) + ')');
  // one edit
  r = await actDump(S, async () => { await setVal(S, '#' + A.p + 'company', 'Alpha Renamed Co'); await P.locator(A.save).click(); await sleep(300); });
  check(onlyIn(r, KEY, rx(i1, 'company', 'updatedAt')) && leadsOf(r.after)[i1].nextActionDate === '3/5/2027', A.name + ' ONE EDIT: company changes; only company and updatedAt differ; the old date is untouched (' + short(r) + ')');
  // activity
  await P.locator(A.drawer + ' .dtab:has-text("Activity")').click();
  r = await actDump(S, async () => { await setVal(S, A.act, 'Spoke to the contact'); await P.locator(A.actBtn).click(); await sleep(300); });
  const l1 = leadsOf(r.after)[i1];
  check(onlyIn(r, KEY, rx(i1, 'activity\\[0\\]\\.(text|time|color)', 'lastContact', 'updatedAt', 'activity\\[0\\]')) && l1.activity.length === 1 && l1.activity[0].text === 'Spoke to the contact', A.name + ' activity: one activity entry and lastContact/updatedAt change, nothing else (' + short(r) + ')');
  // AI tools: fixed text, no request, no write without an edit
  await P.locator(A.drawer + ' .dtab:has-text("' + (A === ED ? 'Tools' : 'AI Tools') + '")').click();
  r = await actDump(S, async () => { await P.locator(A.drawer + ' .ai-tool-btn').first().click(); await sleep(400); });
  const aiText = await P.evaluate((s) => document.querySelector(s).textContent.trim(), A.ai);
  check(noWrite(r) && /not available/.test(aiText) && S.blockedRequests.length === 0, A.name + ' AI tool (no backend, mocked by design): shows "' + aiText.slice(0, 40) + '...", no request, no write (blocked requests ' + S.blockedRequests.length + (S.blockedRequests.length ? ': ' + S.blockedRequests.join(' | ') : '') + ') ' + short(r));
  if (A === ED) {
    r = await actDump(S, async () => { await setVal(S, '#ed-priority', 'Low'); await P.locator(A.drawer + ' .ai-tool-btn').first().click(); await sleep(400); });
    check(onlyIn(r, KEY, rx(i1, 'priority', 'updatedAt')), 'energy-department.html AI tool saves the open drawer first (emsRunAI calls emsSaveDrawer): a pending priority edit is stored (' + short(r) + ')');
    diffNote('AI tool: energy-department.html (emsRunAI) first saves the open drawer; ems-leads.html (runAITool) only prints the text and saves nothing.');
  } else {
    r = await actDump(S, async () => { await setVal(S, '#d-priority', 'Low'); await P.locator(A.drawer + ' .ai-tool-btn').first().click(); await sleep(400); });
    check(noWrite(r), 'ems-leads.html AI tool does not save a pending drawer edit (' + short(r) + ')');
    await P.locator(A.save).click();
    await sleep(300);
  }
  await closeDrawer(S, A);
  // reload
  await reloadFn(S, A);
  const after = leadsOf(await S.dump());
  check(after[i1].company === 'Alpha Renamed Co' && after[i1].priority === 'Low' && after[i1].activity.length === 1, A.name + ' RELOAD: the edits are stored after a reload');
  const cardName = await P.evaluate((a) => { const e = document.querySelector('.lead-card[data-lead-id="syn1"]'); return e ? e.textContent : ''; }, A);
  check(/Alpha Renamed Co/.test(cardName), A.name + ' RELOAD: the pipeline card shows the new company');
  // new lead
  await P.locator(A.newBtn).first().click();
  r = await actDump(S, async () => { await P.locator(A.newSave).click(); await sleep(300); });
  check(noWrite(r) && (await P.evaluate((s) => document.querySelector(s).classList.contains('open'), A.newModal)), A.name + ' new lead with no company: nothing is stored and the form stays open');
  await setVal(S, '#' + A.n + 'company', 'Zeta New Co');
  await setVal(S, '#' + A.n + 'value', '7500');
  await setVal(S, '#' + A.n + 'city', 'Newtown');
  const nBefore = leadsOf(await S.dump()).length;
  r = await actDump(S, async () => { await P.locator(A.newSave).click(); await sleep(400); });
  const nl = leadsOf(r.after)[nBefore];
  check(onlyIn(r, KEY, new RegExp('^\\[' + nBefore + '\\]')) && leadsOf(r.after).length === nBefore + 1 && nl.company === 'Zeta New Co' && nl.annualValue === '7500' && nl.city === 'Newtown' && nl.stage && nl.priority, A.name + ' new lead: one lead is added at the end with the typed values; the other leads are byte-equal (' + short(r) + ')');
  await numbers(S, A, A.name + ' NUMBERS after the new lead');
}
// Export CSV (OUTPUTS) and delete (UNDO SCOPE)
async function exportAndDelete(S, A) {
  const P = S.page;
  console.log('[' + A.name + '] export CSV, delete');
  await P.click(A.tableTab);
  await sleep(200);
  const leads = leadsOf(await S.dump());
  const dl = await download(S, () => P.locator(A.exportBtn).click());
  const rows = parseCsv(dl.text.replace(/^﻿/, '')).filter((x) => x.length > 1);
  const H = rows[0];
  const col = (n) => H.indexOf(n);
  check(/^EMS-Leads-\d{4}-\d\d-\d\d\.csv$/.test(dl.name) && rows.length === leads.length + 1, A.name + ' export: file ' + dl.name + ' has a header and one row per stored lead (' + (rows.length - 1) + ' of ' + leads.length + ')');
  const okRows = leads.every((l, k) => { const x = rows[k + 1]; return x[col('Company')] === l.company && x[col('Stage')] === l.stage && x[col('Priority')] === l.priority && x[col('Annual Value')] === (l.annualValue || '') && x[col('City')] === (l.city || ''); });
  check(okRows, A.name + ' export: Company, Stage, Priority, Annual Value and City of every row equal the stored lead (the company with a comma and quotes survives)');
  const a1 = leads.find((l) => l.id === 'syn1');
  const nad = rows[leads.indexOf(a1) + 1][col('Next Action Date')];
  if (A === ED) check(nad === '2027-03-05', 'energy-department.html export writes the old date "3/5/2027" as ISO "' + nad + '"');
  else { check(nad === '3/5/2027', 'ems-leads.html export writes the stored date text unchanged "' + nad + '"'); diffNote('Export CSV dates: energy-department.html writes ISO (emsToISODate); ems-leads.html writes the stored text (a "3/5/2027" stays "3/5/2027").'); }
  const r0 = await actDump(S, async () => { await sleep(100); });
  check(noWrite(r0), A.name + ' export wrote nothing');
  // delete one: Cancel then Confirm
  await P.click(A.pipeTab);
  await openDrawer(S, A, 'syn4');
  let r = await actDump(S, async () => { await confirmAction(S, A, () => P.locator(A.del).click(), false); });
  check(noWrite(r), A.name + ' UNDO SCOPE: delete with Cancel changes nothing');
  const before = leadsOf(await S.dump());
  r = await actDump(S, async () => { await confirmAction(S, A, () => P.locator(A.del).click(), true); });
  const afterL = leadsOf(r.after);
  check(deletedOnly(r, ['syn4']) && afterL.length === before.length - 1 && !afterL.some((l) => l.id === 'syn4') && JSON.stringify(afterL) === JSON.stringify(before.filter((l) => l.id !== 'syn4')), A.name + ' UNDO SCOPE: delete with Confirm removes only Delta Test Co (one en_deleted_records tombstone); every other lead is byte-equal (' + before.length + ' -> ' + afterL.length + ') ' + short(r));
  check(!(await P.evaluate((s) => document.querySelector(s).classList.contains('open'), A.drawer)), A.name + ' the drawer closes after the delete');
  await numbers(S, A, A.name + ' NUMBERS after the delete');
  if (A === SA) diffNote('Delete one lead: energy-department.html asks with its own modal (confirmAsync); ems-leads.html asks with window.confirm.');
}

// Runs one copy's test: server, CDN prefetch, the test body, the summary line. label: 'S15 ems a'
async function run(label, main) {
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'ems-leads.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await main(srv.base);
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally { srv.close(); }
  console.log('[' + label + '] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s, ' + DIFFS.length + ' copy differences listed');
  process.exit(st.failed ? 1 : 0);
}

module.exports = { deletedOnly, FKEY, TKEY, DIFFS, ED, KEY, LEADS, NOW, REPO, SA, actDump, backupWith, bare, c, check, clone, closeDrawer, closeMigrate, common, confirmAction, diffNote, download, dragTo, emsPart, enter, errText, exportAndDelete, fmtK, fs, idx, installDialogs, leadsOf, lib, makeChecker, mk, noErr, noWrite, numbers, onlyIn, openDrawer, openEd, openFn, openSa, parseCsv, path, pick, quiet, reloadFn, run, rx, seed, setVal, short, sleep, st, tableChecks, val };
