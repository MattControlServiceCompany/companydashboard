// tools/test-equipment-matrix-layout-2026-12-30.js - the Equipment Matrix page: the scrollable table is the main part (Matt 2026-12-30).
// Real headless Chromium, the real site files, SYNTHETIC rows made at run time (no client data). Checks:
//   1 SPACE   everything between the sub tabs and the first table row is at most 90 px (1920 and 1366) or 130 px (963); the table takes 85 % / 80 % of the rest, in every view
//   2 SCROLL  one scroll area (the table); the header row stays fixed after a scroll; no sideways page scroll
//   3 TREE    no tree beside the table in Audit, Raw, Summary, Counts, Sequence; the tree in Checklist; the unit button of a filter without a tree
//   4 MENUS   Import, Manage, Export, Reports: the items, open by click and by ArrowDown, Escape, click outside, one menu open at a time; every item does its job
//   5 LINE 2  the facts, the scope note and the point-type sentence as hover text, the Point check button opens over the table without moving it
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-equipment-matrix-layout-2026-12-30.js
'use strict';
const path = require('path');
const c = require('./section-s9-common.js');
const { lib, seed, sleep, PID, MX, gotoMatrix } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const SHOT_DIR = process.env.LAYOUT_SHOT_DIR || '';
const BASE = '/Synth District/';
const row = (building, name, area, category) => ({ id: building + '||' + name, name, building, equipName: name, bacnetLocation: BASE + building + '/' + area, category: category || 'vav', floor: '1', type: '', checks: {}, points: {}, notes: '' });
function rows() {
  const out = [];
  ['Synth Hall', 'Synth Annex', 'Synth Gym'].forEach((b) => {
    for (let i = 1; i <= 30; i++) out.push(row(b, 'VAV-' + i, 'Area ' + (1 + (i % 3)), i % 7 === 0 ? 'ahu' : 'vav'));
  });
  return out;
}
const SIZES = [[1920, 930, 90, 0.85], [1366, 768, 90, 0.85], [963, 930, 130, 0.8]];
const VIEWS = ['audit', 'raw', 'checklist', 'summary', 'counts', 'sequence'];
const measure = () => {
  const wrap = document.getElementById('em-table-wrap');
  const bar = document.querySelector('#ptab-eq-matrix .ptab-subbar');
  const barBottom = bar.getBoundingClientRect().bottom;
  const wr = wrap.getBoundingClientRect();
  const space = window.innerHeight - barBottom;
  const tree = document.getElementById('em-tree');
  const scrolls = [...document.querySelectorAll('#em-proj-wrap *')].filter((e) => e.getBoundingClientRect().height > 0 && !e.closest('details:not([open])') && !e.closest('#em-tree') && /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1 && e.id !== 'em-table-wrap' && !wrap.contains(e)).map((e) => e.id || e.className);
  return { above: wr.top - barBottom, share: wr.height / space, treeShown: !!(tree && !tree.hidden && tree.getBoundingClientRect().width > 0), docX: document.documentElement.scrollWidth - document.documentElement.clientWidth, scrolls, wrapScrolls: getComputedStyle(wrap).overflowY };
};
const labelsOf = (S, id) => S.page.evaluate((i) => [...document.querySelectorAll('#' + i + ' [role=menuitem]')].map((b) => b.textContent.trim()), id);
const menuOpen = (S, id) => S.page.evaluate((i) => !!document.getElementById(i), id);

async function main(srv) {
  const S = await lib.openApp('layout', REPO, srv.base);
  S.page.setDefaultTimeout(15000);
  c.installDialogs(S);
  const backup = seed.buildBackup();
  const data = rows();
  backup[MX(PID)] = { rows: data, buildings: ['Synth Hall', 'Synth Annex', 'Synth Gym'], importedAt: '2026-01-05T00:00:00.000Z', totalBASPoints: 0, deletedRows: [{ id: 'x1', building: 'Synth Hall', equipName: 'Old-1', webctrlDeleted: { date: '2026-01-01' } }, { id: 'x2', building: 'Synth Hall', equipName: 'Old-2', webctrlDeleted: { date: '2026-01-02' } }] };
  await S.restore(backup);
  await S.page.setViewportSize({ width: 1920, height: 930 });
  await c.enter(S);
  await gotoMatrix(S, PID);
  try {
    // ---------- 1, 2, 3: space, scroll, tree in every view at the three sizes ----------
    for (const [w, h, maxAbove, minShare] of SIZES) {
      await S.page.setViewportSize({ width: w, height: h });
      await sleep(400);
      for (const v of VIEWS) {
        await S.page.click('#em-' + v + '-btn');
        await sleep(900);
        const m = await S.page.evaluate(measure);
        const tag = w + 'x' + h + ' ' + v;
        check(m.above <= maxAbove, '1: ' + tag + ': ' + Math.round(m.above) + ' px between the sub tabs and the first table row (at most ' + maxAbove + ')');
        check(m.share >= minShare, '1: ' + tag + ': the table has ' + Math.round(m.share * 100) + ' % of the space (at least ' + minShare * 100 + ' %)');
        check(m.docX <= 0, '2: ' + tag + ': no sideways page scroll');
        if (v !== 'sequence') check(m.scrolls.length === 0, '2: ' + tag + ': no other scroll area above or beside the table (' + m.scrolls.join(', ') + ')');
        if (v === 'checklist') check(w >= 1500 ? m.treeShown : true, '3: ' + tag + ': the tree stands beside the table in Checklist (shown from 1500 px)');
        else check(!m.treeShown, '3: ' + tag + ': no tree in ' + v);
        if (SHOT_DIR) await S.page.screenshot({ path: path.join(SHOT_DIR, '2026-12-30-layout-' + v + '-' + w + 'x' + h + '.png') });
      }
    }
    await S.page.setViewportSize({ width: 1920, height: 930 });
    await S.page.click('#em-audit-btn');
    await sleep(800);
    check((await S.page.evaluate(() => getComputedStyle(document.getElementById('em-tree-toggle')).display)) === 'none', '3: the Hide tree button is not on the page in Audit');
    check((await S.page.evaluate(() => !document.getElementById('em-scope-note'))), '3: the old scope note line is gone');
    // header row fixed after a scroll
    const fixed = await S.page.evaluate(async () => {
      const wrap = document.getElementById('em-table-wrap');
      wrap.scrollTop = 300;
      await new Promise((r) => setTimeout(r, 200));
      const th = wrap.querySelector('thead th');
      return { top: th.getBoundingClientRect().top - wrap.getBoundingClientRect().top, scrolled: wrap.scrollTop };
    });
    check(fixed.scrolled > 0 && Math.abs(fixed.top) <= 2, '2: after a scroll of ' + Math.round(fixed.scrolled) + ' px the header row is still at the top of the table (' + Math.round(fixed.top) + ' px)');
    await S.page.evaluate(() => { document.getElementById('em-table-wrap').scrollTop = 0; });
    // Checklist: the tree is there and its click filters; Audit: a unit filter shows the button that ends it
    await S.page.click('#em-checklist-btn');
    await sleep(800);
    check(await S.page.evaluate(() => { const t = document.getElementById('em-tree'); return !t.hidden && t.getBoundingClientRect().width > 0; }), '3: Checklist shows the tree');
    check((await S.page.evaluate(() => getComputedStyle(document.getElementById('em-tree-toggle')).display)) !== 'none', '3: Checklist shows the Hide tree button');
    await S.page.click('#em-audit-btn');
    await sleep(600);
    await S.page.evaluate((id) => { emTreeUnits(emLoadMatrix(window._emActivePid).rows); emTreeSelect({ id: 'u:' + id, kind: 'unit', unitKey: id }); }, 'Synth Hall||VAV-3');
    await sleep(600);
    const chip = await S.page.evaluate(() => { const b = document.getElementById('em-tree-chip'); return { shown: getComputedStyle(b).display !== 'none', text: b.textContent, rows: document.querySelectorAll('#em-table-wrap tbody tr').length }; });
    check(chip.shown && /VAV-3/.test(chip.text) && chip.rows === 1, '3: a unit filter in Audit shows the button "' + chip.text + '" and one row (' + chip.rows + ')');
    await S.page.click('#em-tree-chip');
    await sleep(700);
    const chipAfter = await S.page.evaluate(() => ({ shown: getComputedStyle(document.getElementById('em-tree-chip')).display !== 'none', rows: document.querySelectorAll('#em-table-wrap tbody tr').length }));
    check(!chipAfter.shown && chipAfter.rows === 30, '3: the button ends the unit filter: the 30 rows of the building show again (' + chipAfter.rows + ')');
    await S.page.selectOption('#em-filter-bldg', '');
    await sleep(600);

    // ---------- 5: line 2 ----------
    const facts = await S.page.evaluate(() => { const b = document.getElementById('em-stats-bar'); return { text: b.textContent, titles: [...b.querySelectorAll('.em-fact')].map((e) => e.title) }; });
    check(/3\s*buildings/.test(facts.text) && /90\s*equipment/.test(facts.text), '5: line 2 states the buildings and programs (' + facts.text.slice(0, 120).replace(/\s+/g, ' ') + ')');
    check(facts.titles.some((t) => /Includes every imported control program/.test(t)), '5: the scope note is the hover text of the programs fact');
    check(facts.titles.some((t) => /point types/.test(t)), '5: the point-type sentence is the hover text of the points fact');
    await sleep(900);
    const before = await S.page.evaluate(() => document.getElementById('em-table-wrap').getBoundingClientRect().top);
    await S.page.click('#em-point-check > summary');
    await sleep(400);
    const pc = await S.page.evaluate(() => { const b = document.querySelector('#em-point-check .em-pop-body').getBoundingClientRect(); return { top: b.top, h: b.height, wrapTop: document.getElementById('em-table-wrap').getBoundingClientRect().top, text: document.getElementById('em-point-check').textContent.length }; });
    check(Math.abs(pc.wrapTop - before) < 1 && pc.h > 20 && pc.top < pc.wrapTop + 5, '5: the Point check opens over the table and does not move it (table top ' + Math.round(before) + ' -> ' + Math.round(pc.wrapTop) + ')');
    if (SHOT_DIR) await S.page.screenshot({ path: path.join(SHOT_DIR, '2026-12-30-layout-pointcheck-open.png') });
    await S.page.click('#em-point-check > summary');
    // the two boxes: Search filters the table, Where is it? lists places
    await S.page.fill('#rl-search', 'VAV-3');
    await sleep(500);
    check(await S.page.evaluate(() => document.getElementById('rl-results').style.display !== 'none' && document.getElementById('em-table-wrap').style.display === 'none'), '5: Where is it? still lists the places in place of the table');
    await S.page.fill('#rl-search', '');
    await sleep(300);

    // ---------- 4: menus ----------
    const EXPECT = {
      Import: ['Import CSVs', 'Re-Import CSVs', 'Schedules: import on Calendar', 'Copy From Project'],
      Manage: ['Add Row', 'Add Column', 'Manage Mappings', 'Create Buildings', 'Deleted in WebCTRL (2)', 'Clear All Data'],
      Export: ['Export CSV', 'Export Setpoints & Schedules'],
      Reports: ['Audit Report', 'Service Proposal', 'Energy Services Agreement'],
    };
    for (const name of Object.keys(EXPECT)) {
      const btn = '#em' + name + 'Btn';
      const menu = 'em' + name + 'Menu';
      await S.page.click(btn);
      await sleep(200);
      check(JSON.stringify(await labelsOf(S, menu)) === JSON.stringify(EXPECT[name]), '4: ' + name + ' menu items: ' + (await labelsOf(S, menu)).join(' | '));
      check((await S.page.getAttribute(btn, 'aria-expanded')) === 'true' && (await S.page.evaluate(() => document.activeElement.getAttribute('role'))) === 'menuitem', '4: ' + name + ': opens, aria-expanded, focus on the first item');
      const rect = await S.page.evaluate((i) => { const r = document.getElementById(i).getBoundingClientRect(); const t = document.getElementById('em-table-wrap').getBoundingClientRect(); return { top: r.top, tableTop: t.top }; }, menu);
      check(rect.top < rect.tableTop + 200, '4: ' + name + ': the menu opens at the top, over the table');
      if (SHOT_DIR) await S.page.screenshot({ path: path.join(SHOT_DIR, '2026-12-30-layout-menu-' + name + '.png') });
      await S.page.keyboard.press('ArrowDown');
      check((await S.page.evaluate(() => document.activeElement.textContent.trim())) === EXPECT[name][1], '4: ' + name + ': ArrowDown moves to the second item');
      await S.page.keyboard.press('Escape');
      await sleep(150);
      check(!(await menuOpen(S, menu)) && (await S.page.evaluate((b) => document.activeElement.id === b, btn.slice(1))), '4: ' + name + ': Escape closes it and the focus returns to the button');
      await S.page.click(btn);
      await sleep(150);
      await S.page.mouse.click(700, 600);
      await sleep(150);
      check(!(await menuOpen(S, menu)), '4: ' + name + ': a click outside closes it');
      await S.page.focus(btn);
      await S.page.keyboard.press('ArrowDown');
      await sleep(150);
      check(await menuOpen(S, menu), '4: ' + name + ': ArrowDown on the button opens it');
      await S.page.keyboard.press('Escape');
      await sleep(100);
    }
    await S.page.click('#emImportBtn');
    await S.page.click('#emManageBtn');
    await sleep(150);
    check(!(await menuOpen(S, 'emImportMenu')) && (await menuOpen(S, 'emManageMenu')), '4: one menu at a time');
    await S.page.keyboard.press('Escape');

    // every item does its job
    const pick = async (name, label) => { await S.page.click('#em' + name + 'Btn'); await sleep(150); await S.page.locator('#em' + name + 'Menu [role=menuitem]').filter({ hasText: label }).first().click(); await sleep(500); };
    const exists = (sel) => S.page.evaluate((s) => !!document.querySelector(s), sel);
    await pick('Import', 'Import CSVs');
    check(await exists('#em-upload-modal-backdrop'), '4: Import > Import CSVs opens the import window');
    await S.page.evaluate(() => emCloseUploadModal(null, 'merge'));
    await pick('Import', 'Re-Import CSVs');
    check(await exists('#em-upload-modal-backdrop'), '4: Import > Re-Import CSVs opens the import window');
    await S.page.evaluate(() => emCloseUploadModal(null, 'reimport'));
    S.dlgAnswer = 'dismiss';
    let n0 = S.dialogs.length;
    await pick('Import', 'Copy From Project');
    const toastText = await S.page.evaluate(() => [...document.querySelectorAll('.toast, #toast, [class*=toast]')].map((e) => e.textContent).join(' '));
    check(S.dialogs.length > n0 || toastText.length > 0, '4: Import > Copy From Project asks which project (' + (S.dialogs.slice(n0).map((d) => d.type).join(',') || 'toast') + ')');
    n0 = S.dialogs.length;
    await pick('Manage', 'Add Column');
    check(S.dialogs.length > n0 && S.dialogs[S.dialogs.length - 1].type === 'prompt', '4: Manage > Add Column asks for the column name');
    n0 = S.dialogs.length;
    await pick('Manage', 'Clear All Data');
    check(S.dialogs.length > n0 && S.dialogs[S.dialogs.length - 1].type === 'confirm', '4: Manage > Clear All Data asks to confirm');
    check((await S.page.evaluate(() => emLoadMatrix(window._emActivePid).rows.length)) === 90, '4: ... and the rows are still there after the confirm was dismissed');
    await pick('Manage', 'Manage Mappings');
    check(await exists('#em-manage-mappings-overlay'), '4: Manage > Manage Mappings opens the mappings window');
    await S.page.evaluate(() => document.getElementById('em-manage-mappings-overlay').remove());
    await pick('Manage', 'Create Buildings');
    check(await exists('#emCreateBldgsModal.open'), '4: Manage > Create Buildings opens its window');
    await S.page.evaluate(() => emCloseCreateBldgsModal());
    await pick('Manage', 'Deleted in WebCTRL');
    check(await exists('#bk-dialog'), '4: Manage > Deleted in WebCTRL (2) opens the list');
    await S.page.click('#bk-dialog [data-bk-cancel]');
    await pick('Export', 'Export Setpoints');
    check(await exists('#em-sp-export-modal'), '4: Export > Export Setpoints & Schedules opens its window');
    await S.page.evaluate(() => document.getElementById('em-sp-export-modal').remove());
    const dl = await c.download(S, async () => { await S.page.click('#emExportBtn'); await sleep(150); await S.page.locator('#emExportMenu [role=menuitem]').filter({ hasText: 'Export CSV' }).first().click(); });
    check(/\.csv$/i.test(dl.name) && dl.buf.length > 100, '4: Export > Export CSV downloads a file (' + dl.name + ', ' + dl.buf.length + ' bytes)');
    await pick('Reports', 'Audit Report');
    check(await S.page.evaluate(() => document.getElementById('ashrae36ReportModal').classList.contains('open') && /Audit Report/.test(document.getElementById('ashrae36ReportModal').querySelector('.modal-title').textContent)), '4: Reports > Audit Report opens the Audit Report window');
    await S.page.evaluate(() => document.getElementById('ashrae36ReportModal').classList.remove('open'));
    await pick('Reports', 'Service Proposal');
    check(await S.page.evaluate(() => /Service Proposal/.test(document.getElementById('ashrae36ReportModal').querySelector('.modal-title').textContent) && document.getElementById('ashrae36ReportModal').classList.contains('open')), '4: Reports > Service Proposal opens the Service Proposal window');
    await S.page.evaluate(() => document.getElementById('ashrae36ReportModal').classList.remove('open'));
    await pick('Reports', 'Energy Services Agreement');
    check(await S.page.evaluate(() => document.getElementById('agreementReportModal').classList.contains('open')), '4: Reports > Energy Services Agreement opens its window');
    await S.page.evaluate(() => document.getElementById('agreementReportModal').classList.remove('open'));
    const rowsBefore = await S.page.evaluate(() => emLoadMatrix(window._emActivePid).rows.length);
    await pick('Manage', 'Add Row');
    check((await S.page.evaluate(() => emLoadMatrix(window._emActivePid).rows.length)) === rowsBefore + 1, '4: Manage > Add Row adds one row');
    await pick('Import', 'Schedules: import on Calendar');
    check(await S.page.evaluate(() => document.querySelector('.pdt[data-tab="district"]').classList.contains('active')), '4: Import > Schedules: import on Calendar goes to the Calendar tab');
    check(S.pageErrors.length === 0, '5: no page error (' + S.pageErrors.length + ')');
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
  console.log('[equipment matrix layout] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
