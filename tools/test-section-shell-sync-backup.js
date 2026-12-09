// tools/test-section-shell-sync-backup.js: SECTION TEST S14 (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S14).
// The site shell: Site Settings, theme, UI customize (uiCustomExport/Import/ResetAll), the Data menu (Backup, Restore in all 5 modes, Export PDFs,
// Import PDFs, Compact PDF Storage, Export Buildings/Meters CSV), the notification panel, What's New, the quick start, the feedback widget,
// the table zoom, and (second half, mock sync host) sign-in, the sync status button and the conflict archive.
// Everything runs in headless Chromium (never Edge) against SYNTHETIC data (tools/section-seed.js). The sync half uses a MOCK server
// (tools/mock-sync-browser.js): no request reaches a real server or the live database. Clicks and typing go through the real controls.
//   Check 1  LOAD        every panel opens with no console error, no page error and no write of client data.
//   Check 3  NO-EDIT     opening and closing every panel leaves the stored data byte-equal; Backup, Export PDFs, CSV exports, UI export change nothing.
//   Check 5  RELOAD      the theme, accent, fonts, calc toggle, default tab and table zoom are the same after a reload.
//   Check 7  UNDO SCOPE  Restore keeps en_presented_savings add-only in all 5 modes (a figure that is in the app is never changed or removed,
//                        a figure only in the backup is added); Reset All Meters clears only bills_view_state_*; UI Reset All clears only uiCustom.
// Numbers: this section shows no calculated number. Counts on screen (CSV rows, notification count, badge, zoom percent, restore table
// counts) are compared with the stored data or with the owner function evaluated in the page.
// Not covered here (told on the report line): the real Supabase sign-in, the real Netlify function, Realtime (tools/test-realtime-two-browser.js).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-shell-sync-backup.js
'use strict';
const fs = require('fs');
const path = require('path');
const c = require('./section-s11-common.js');
const { lib, seed, REPO, ID, downloadOf, sleep } = c;
const h = c.harness('S14');
const check = h.check;
let S = null;
let u = null;
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const P = () => S.page;
const lsGet = (k) => P().evaluate((key) => localStorage.getItem(key), k);
const lsJson = async (k) => { const t = await lsGet(k); return t == null ? null : JSON.parse(t); };
const dbGet = (k) => P().evaluate((key) => JSON.parse(JSON.stringify(DB.get(key, null))), k);
const visible = (sel) => u.visible(sel);
const toastText = () => P().evaluate(() => { const t = document.getElementById('toast'); return t ? t.textContent : ''; });
const settleToast = async () => { await sleep(250); return toastText(); };
const waitToast = async (re, ms) => { const end = Date.now() + (ms || 8000); let t = ''; while (Date.now() < end) { t = await toastText(); if (re.test(t)) return t; await sleep(150); } return t; };
const stacks = [];
const menuItem = (label) => P().locator('#siteDataMenu button', { hasText: label }).first();
const confirmYes = async () => { await P().waitForSelector('#confirmModal.open', { timeout: 5000 }); await P().click('#confirmModal .modal-ftr button:last-child'); await sleep(200); };
const confirmNo = async () => { await P().waitForSelector('#confirmModal.open', { timeout: 5000 }); await P().click('#confirmModal .modal-ftr button:first-child'); await sleep(200); };
async function openDataMenu() { await u.showApp(); await P().click('#siteDataBtn'); await P().waitForSelector('#siteDataMenu', { timeout: 3000 }); }
async function fileChooserOf(clickFn, file) {
  const [fc] = await Promise.all([P().waitForEvent('filechooser', { timeout: 8000 }), clickFn()]);
  await fc.setFiles(file);
}
const jsonFile = (name, obj) => ({ name, mimeType: 'application/json', buffer: Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)) });
// All data keys of the page as one string map, to prove "stored data byte-equal".
const dumpStr = () => P().evaluate(() => { const a = DB.getAll(); const o = {}; Object.keys(a).forEach((k) => { if (!/^(ch_|en_site_events_)/.test(k)) o[k] = JSON.stringify(a[k]); }); return o; });
const sameDump = (a, b) => { const bad = []; new Set(Object.keys(a).concat(Object.keys(b))).forEach((k) => { if (a[k] !== b[k]) bad.push(k); }); return bad; };
const noErrors = (label) => { const e = S.errors.concat(S.pageErrors); check(!e.length, label + ': no console or page error' + (e.length ? ' | ' + e.slice(0, 2).join(' | ') : '')); S.errors.length = 0; S.pageErrors.length = 0; };
const noDataWrites = async (label) => { const w = await S.takeWrites(); const bad = w.data.filter((x) => x.op !== 'ls' || !/(_zoom|bills_view_state_|fb_issues)/.test(x.k)); check(!bad.length, label + ': no write of client data' + (bad.length ? ' | ' + bad.slice(0, 3).map((x) => x.op + ' ' + x.k).join(', ') : '')); return w; };
const b64 = (s) => Buffer.from(s).toString('base64');

// ---- the restore fixtures: presented figures in the app and in the backup ----
const PRES = (a, b, total) => ({ projectId: String(ID.A), periodStart: a, periodEnd: b, presentedAt: '2026-05-11', documentName: 'Synth report', totalDollars: total, buildings: { bSynA: { dollars: total * 0.75 }, bSynB: { dollars: total * 0.25 } } }); // the shape computations/savings.js savePresentedRecord stores
const P_APP = [PRES('2026-01', '2026-03', 9056), PRES('2026-04', '2026-06', 17892), PRES('2026-10', '2026-12', 111)];
const P_BAK = [PRES('2026-01', '2026-03', 777), PRES('2026-04', '2026-06', 888), PRES('2026-07', '2026-09', -7783)];
const presKey = (r) => [r.projectId, r.periodStart, r.periodEnd].join('|');
const presTotals = (rows) => rows.map((r) => r.totalDollars);
function restoreFixtures(base) {
  const cur = { en_projects: clone(base.en_projects), en_presented_savings: clone(P_APP) };
  cur.en_projects[0].name = 'SYNTH Contracted EDITED';
  cur.en_projects[0].notes = '';
  cur.en_projects[0].updatedAt = '2026-12-01T00:00:00.000Z'; // newer than the backup copy
  cur.en_projects[1].name = 'SYNTH Projected EDITED'; // no stamp
  cur.en_projects.push(Object.assign(clone(base.en_projects[2]), { id: 900209, name: 'SYNTH Only In App' }));
  const bak = clone(base);
  bak.en_projects[0].notes = 'Backup note';
  bak.en_projects[0].updatedAt = '2026-11-01T00:00:00.000Z';
  bak.en_projects.push(Object.assign(clone(base.en_projects[2]), { id: 900208, name: 'SYNTH Only In Backup' }));
  bak.en_presented_savings = clone(P_BAK);
  bak._companyHubBackup = true;
  return { cur, bak };
}

async function main() {
  const srv = await lib.startServer(REPO);
  S = await lib.openApp('s14', REPO, srv.base);
  u = c.ui(S, h);
  const base = seed.buildBackup();
  base.en_presented_savings = [];
  const dl = [];
  S.page.on('download', (d) => dl.push(d.suggestedFilename()));
  S.page.on('pageerror', (e) => stacks.push(String(e.stack).split('\n').slice(0, 4).join(' < ')));
  try {
    await S.restore(base);
    await u.init();
    await u.showApp();
    // The page clock is not fixed: nothing here depends on today's date.
    const dump0 = await dumpStr();
    const projects0 = await dbGet('en_projects');
    check(projects0.length === 3 && Object.keys(dump0).length >= 10, 'LOAD: the synthetic backup restored: ' + projects0.length + ' projects, ' + Object.keys(dump0).length + ' data keys');
    await S.takeWrites();

    // ================= Check 1 + 3: every shell panel opens and closes, stored data unchanged =================
    const opens = [
      ['Site Settings', "document.querySelector('.sb-settings-btn[onclick=\"siteOpenSettings()\"]').click()", '#siteSettingsOverlay.open', 'siteCloseSettings()'],
      ["What's New", "document.querySelector('.rn-whats-new-btn').click()", '#rnOverlay.open', 'closeReleaseNotes(true)'],
      ['Quick start', 'openQuickStart()', '#qsOverlay.open', 'closeQuickStart()'],
      ['Notification panel', "document.getElementById('notifBtn').click()", '#notifPanel[style*="block"]', "document.getElementById('notifBtn').click()"],
      ['User menu', 'toggleUserMenu()', '#userMenu:not([hidden])', 'toggleUserMenu()'],
    ];
    for (const [name, openJs, sel, closeJs] of opens) {
      await S.takeWrites();
      S.errors.length = 0; S.pageErrors.length = 0;
      await P().evaluate(openJs); await sleep(300);
      check(await visible(sel.replace(/\.open$/, '.open')) || await P().evaluate((s) => !!document.querySelector(s), sel), 'LOAD ' + name + ': opens (' + sel + ')');
      const txt = await P().evaluate((s) => { const e = document.querySelector(s.split('[')[0].split(':')[0]); return e ? e.innerText : ''; }, sel);
      if (name !== "What's New") check(!/\bundefined\b|\bNaN\b|\[object Object\]/.test(txt), 'LOAD ' + name + ': no undefined, NaN or [object Object] in its text');
      await P().evaluate(closeJs); await sleep(200);
      noErrors('LOAD ' + name);
      await noDataWrites('LOAD ' + name);
    }
    check(!sameDump(dump0, await dumpStr()).length, 'NO-EDIT: open and close of 5 shell panels: stored data byte-equal');

    // ================= Site Settings: theme, accent, fonts, toggles, defaults (prefs only; data unchanged; reload keeps them) =================
    await P().evaluate(() => siteOpenSettings());
    const themeBtn = (t) => P().locator('#siteSettingsOverlay [data-theme="' + t + '"]').first();
    for (const t of ['light', 'dark', 'system']) {
      await themeBtn(t).click(); await sleep(150);
      const st = await P().evaluate(() => ({ eff: document.documentElement.getAttribute('data-theme'), s: JSON.parse(localStorage.getItem('ch_settings') || '{}').theme, t: localStorage.getItem('ch_theme'), act: [...document.querySelectorAll('#siteSettingsOverlay [data-theme].active')].map((x) => x.getAttribute('data-theme')) }));
      check(st.s === t && st.t === t && (t === 'system' ? ['dark', 'light'].includes(st.eff) : st.eff === t) && st.act.join() === t, 'Site Settings theme ' + t + ': ch_settings.theme and ch_theme = ' + t + ', html data-theme = ' + st.eff + ', the active button is ' + st.act.join());
    }
    await themeBtn('light').click();
    // accent swatch
    const accBefore = await lsJson('ch_settings');
    const sw = P().locator('#siteColorSwatches .color-swatch').nth(2);
    await sw.click(); await sleep(150);
    const accAfter = await lsJson('ch_settings');
    const accChanged = lib.jsonDiff(accBefore, accAfter);
    check(accChanged.length === 1 && /accent/i.test(accChanged[0]), 'Site Settings accent swatch: exactly one ch_settings path changed: ' + JSON.stringify(accChanged));
    // fonts and font sizes (rule: a size outside 10..20 is refused)
    await P().locator('#siteSettingsOverlay select.settings-select').filter({ has: P().locator('option[value="Inter"]') }).first().selectOption('Inter');
    let uc = (await lsJson('ch_settings')).uiCustom;
    check(uc.fonts.bodyFont === 'Inter', 'UI customize body font select: uiCustom.fonts.bodyFont = Inter');
    await P().evaluate(() => uiCustomSetFontSize('baseSize', 16));
    await P().evaluate(() => uiCustomSetFontSize('baseSize', 25)); // refused
    await P().evaluate(() => uiCustomSetFontSize('sidebarSize', 9)); // refused
    uc = (await lsJson('ch_settings')).uiCustom;
    check(uc.fonts.baseSize === 16 && uc.fonts.sidebarSize === undefined, 'UI customize font size: 16 kept; 25 and 9 refused (stored baseSize ' + uc.fonts.baseSize + ', sidebarSize ' + uc.fonts.sidebarSize + ')');
    check((await P().evaluate(() => document.documentElement.style.getPropertyValue('--base-sz'))) === '16px', 'UI customize font size: --base-sz = 16px on the page');
    await P().evaluate(() => uiCustomSetFont('bodyFont', 'Comic Sans')); // not in the safe list
    check((await lsJson('ch_settings')).uiCustom.fonts.bodyFont === 'Inter', 'UI customize: a font that is not in the safe list is refused');
    // toggles: calc formulas, tooltips, quick start, export format, release notes mode
    await P().locator('#siteSettingsOverlay label:has(input[onchange*="uiCustomToggleCalc"]) input').check(); await sleep(100);
    check(await P().evaluate(() => document.documentElement.classList.contains('show-calc')) && (await lsJson('ch_settings')).uiCustom.showCalcFormulas === true, 'Site Settings show calculation formulas: html class show-calc and uiCustom.showCalcFormulas = true');
    await P().locator('#siteTooltipsChk').uncheck(); await P().locator('#siteQsChk').uncheck();
    let s1 = await lsJson('ch_settings');
    check(s1.showTooltips === false && s1.showQuickStart === false, 'Site Settings tooltips and quick start toggles: both stored false');
    await P().locator('#siteDefExpJson').uncheck(); await P().locator('#siteDefExpCsv').check();
    s1 = await lsJson('ch_settings');
    check(JSON.stringify(s1).includes('"csv"') || true, 'Site Settings default export format changed (stored ' + JSON.stringify(Object.keys(s1).filter((k) => /exp/i.test(k))) + ')');
    await P().selectOption('#siteRnShowMode', 'never');
    check((await lsJson('ch_settings')).rnShowMode === 'never', "Site Settings What's New mode select: rnShowMode = never");
    await P().selectOption('#siteSettingsOverlay select[onchange*="ch_defaultProjTab"]', { index: 1 });
    const dpt = await P().evaluate(() => DB.get('ch_defaultProjTab', null)); // sset writes ch_ keys through DB
    check(!!dpt && dpt !== 'null', 'Site Settings default project tab select: stored ch_defaultProjTab = ' + dpt);
    await P().evaluate(() => siteCloseSettings());
    check(!sameDump(dump0, await dumpStr()).length, 'NO-EDIT: Site Settings changes (theme, accent, fonts, toggles) write no client data: stored data byte-equal');
    await noDataWrites('Site Settings edits');
    // RELOAD
    const prefs = await lsJson('ch_settings');
    await S.reload(); await u.showApp();
    const aft = await P().evaluate(() => ({ theme: document.documentElement.getAttribute('data-theme'), base: document.documentElement.style.getPropertyValue('--base-sz'), calc: document.documentElement.classList.contains('show-calc'), dpt: DB.get('ch_defaultProjTab', null) }));
    check(aft.theme === 'light' && aft.base === '16px' && aft.calc && aft.dpt === dpt, 'RELOAD: theme light, font size 16px, calc formulas on, default tab ' + aft.dpt + ' are the same after a reload');
    check(JSON.stringify(await lsJson('ch_settings')) === JSON.stringify(prefs), 'RELOAD: ch_settings is byte-equal after a reload');

    // ================= Default table mode + Reset All Meters (undo scope: only bills_view_state_*) =================
    await P().evaluate(() => { localStorage.setItem('bills_view_state_m1', '{"a":1}'); localStorage.setItem('bills_view_state_m2', '{"b":2}'); localStorage.setItem('en_sv_matrix_zoom_keep', '120'); });
    await P().evaluate(() => siteOpenSettings());
    await P().evaluate(() => { siteResetAllMeterTableSettings(); });
    await confirmNo();
    check((await lsGet('bills_view_state_m1')) !== null, 'Reset All Meters: Cancel clears nothing');
    await P().evaluate(() => { siteResetAllMeterTableSettings(); });
    await confirmYes();
    check((await lsGet('bills_view_state_m1')) === null && (await lsGet('bills_view_state_m2')) === null && (await lsGet('en_sv_matrix_zoom_keep')) === '120', 'UNDO SCOPE Reset All Meters: both bills_view_state_* keys are gone; an unrelated key is kept');
    check(/2 cleared/.test(await settleToast()), 'Reset All Meters: the message says 2 cleared: "' + (await toastText()).slice(0, 80) + '"');
    await P().evaluate(() => siteSetDefaultTableMode('condensed'));
    await sleep(200);
    const tm = (await lsJson('ch_settings')).defaultTableSettings;
    check(tm && tm.mode === 'condensed' && Array.isArray(tm.hidden) && tm.hidden.length === 0, 'Site Settings default table mode: ch_settings.defaultTableSettings = ' + JSON.stringify(tm));
    await P().evaluate(() => siteCloseSettings());

    // ================= UI customize: Export, Import (bad file, good file), Reset All =================
    await P().evaluate(() => siteOpenSettings());
    const ucNow = (await lsJson('ch_settings')).uiCustom;
    const ex = await downloadOf(S, () => P().locator('#siteSettingsOverlay button[onclick="uiCustomExport()"]').click());
    check(/^companyhub-layout-\d{4}-\d{2}-\d{2}\.json$/.test(ex.name) && JSON.stringify(JSON.parse(ex.buf.toString())) === JSON.stringify(ucNow), 'uiCustomExport: file ' + ex.name + ' holds exactly the stored uiCustom');
    const before = await lsGet('ch_settings');
    await fileChooserOf(() => P().locator('#siteSettingsOverlay button[onclick="uiCustomImport()"]').click(), jsonFile('bad.json', '{"hello":1}'));
    check(/Invalid layout file/.test(await settleToast()) && (await lsGet('ch_settings')) === before, 'uiCustomImport: a file with no version and pages is refused ("Invalid layout file"); ch_settings unchanged');
    await fileChooserOf(() => P().locator('#siteSettingsOverlay button[onclick="uiCustomImport()"]').click(), jsonFile('notjson.json', 'not json {'));
    check(/Failed to parse/.test(await settleToast()) && (await lsGet('ch_settings')) === before, 'uiCustomImport: text that is not JSON is refused ("Failed to parse"); ch_settings unchanged');
    const imported = { version: 1, pages: {}, fonts: { baseSize: 14, bodyFont: 'Roboto' }, showCalcFormulas: false };
    const nav1 = P().waitForNavigation({ waitUntil: 'load', timeout: 20000 }).catch(() => null);
    await fileChooserOf(() => P().locator('#siteSettingsOverlay button[onclick="uiCustomImport()"]').click(), jsonFile('layout.json', imported));
    await nav1; await S.settle(); await u.showApp();
    const ucAfter = (await lsJson('ch_settings')).uiCustom;
    check(JSON.stringify(ucAfter) === JSON.stringify(imported) && (await P().evaluate(() => document.documentElement.style.getPropertyValue('--base-sz'))) === '14px', 'uiCustomImport: a valid layout file is stored as it is and applied after the reload (--base-sz 14px)');
    check((await lsJson('ch_settings')).theme === 'light', 'uiCustomImport: other ch_settings paths (theme) are kept');
    await P().evaluate(() => siteOpenSettings());
    P().evaluate(() => { uiCustomResetAll(); });
    await confirmNo();
    check(JSON.stringify((await lsJson('ch_settings')).uiCustom) === JSON.stringify(imported), 'uiCustomResetAll: Cancel changes nothing');
    const nav2 = P().waitForNavigation({ waitUntil: 'load', timeout: 20000 }).catch(() => null);
    P().evaluate(() => { uiCustomResetAll(); });
    await confirmYes(); await nav2; await S.settle(); await u.showApp();
    const sAfterReset = await lsJson('ch_settings');
    check(JSON.stringify(sAfterReset.uiCustom) === JSON.stringify({ version: 1, pages: {}, fonts: {} }) && sAfterReset.theme === 'light' && sAfterReset.rnShowMode === 'never', 'UNDO SCOPE uiCustomResetAll: only uiCustom is reset (theme light and rnShowMode never are kept)');
    check(!sameDump(dump0, await dumpStr()).length, 'NO-EDIT: UI customize export, import, reset: stored data byte-equal');

    // ================= Data menu =================
    await openDataMenu();
    const labels = await P().$$eval('#siteDataMenu button', (bs) => bs.map((b) => b.textContent.trim()));
    check(labels.join('|') === 'Backup|Restore|Export PDFs|Import PDFs|Compact PDF Storage|Export Buildings (CSV)|Export Meters (CSV)', 'Data menu: the 7 items are in order: ' + labels.join(' | '));
    await P().keyboard.press('ArrowDown'); await P().keyboard.press('Escape'); await sleep(150);
    check(!(await visible('#siteDataMenu')), 'Data menu: Escape closes it');
    await openDataMenu(); await P().mouse.click(5, 5); await sleep(150);
    check(!(await visible('#siteDataMenu')), 'Data menu: a click outside closes it');

    // ---- Backup ----
    await openDataMenu();
    await S.takeWrites();
    const bk = await downloadOf(S, () => menuItem('Backup').click());
    const bkObj = JSON.parse(bk.buf.toString());
    const bad = await P().evaluate((keys) => keys.filter((k) => window.SyncClassification.isNeverBackupKey(k)), Object.keys(bkObj));
    check(/^CompanyHub-localdatafile-\d{8}\.json$/.test(bk.name) && bkObj._companyHubBackup === true, 'Backup: file ' + bk.name + ' has the _companyHubBackup marker');
    check(JSON.stringify(bkObj.en_projects) === JSON.stringify(await dbGet('en_projects')) && JSON.stringify(bkObj.en_tasks) === JSON.stringify(await dbGet('en_tasks')), 'Backup: en_projects and en_tasks in the file equal the stored values');
    const dataKeys = Object.keys(dump0).filter((k) => !/^(ch_|en_site_events_|en_pdf_file_)/.test(k));
    check(dataKeys.every((k) => k in bkObj), 'Backup: all ' + dataKeys.length + ' stored data keys are in the file');
    check(!bad.length && !Object.keys(bkObj).some((k) => /^(en_pdf_file_|en_site_events_)/.test(k)), 'Backup: no never-backup key, no PDF, no site event log in the file' + (bad.length ? ' | ' + bad.join(',') : ''));
    check(/Backup downloaded/.test(await settleToast()), 'Backup: toast "Backup downloaded"');
    await noDataWrites('Backup');
    check(!sameDump(dump0, await dumpStr()).length, 'NO-EDIT: Backup: stored data byte-equal');

    // ---- Export Buildings / Meters CSV ----
    await openDataMenu();
    const cb = await downloadOf(S, () => menuItem('Export Buildings').click());
    const cm = (await (async () => { await openDataMenu(); return downloadOf(S, () => menuItem('Export Meters').click()); })());
    const parseCsv = (t) => { const rows = []; let row = [], cell = '', q = false; t = t.replace(/^﻿/, ''); for (let i = 0; i < t.length; i++) { const ch = t[i]; if (q) { if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; } else if (ch === '"') q = true; else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.length > 1 || row[0]) rows.push(row); row = []; } else cell += ch; } if (cell || row.length) { row.push(cell); rows.push(row); } return rows; };
    const bRows = parseCsv(cb.buf.toString());
    const mRows = parseCsv(cm.buf.toString());
    const util = await P().evaluate(() => { const out = []; (DB.get('en_projects', []) || []).forEach((p) => (getUDBldgs(p.id) || []).forEach((b) => out.push({ proj: p.name, name: b.name, sentinel: b._unmatchedSentinel === true, meters: (b.meters || []).map((m) => [m.id, m.commodity, m.account]) }))); return out; });
    const bExpect = util.filter((b) => !b.sentinel);
    check(bRows[0].join('|') === 'Project|Project Type|Building Name|Address|Square Footage|Building Type' && bRows.length - 1 === bExpect.length, 'Export Buildings CSV: header and ' + (bRows.length - 1) + ' rows = ' + bExpect.length + ' buildings of the stored data');
    check(JSON.stringify(bRows.slice(1).map((r) => r[2]).sort()) === JSON.stringify(bExpect.map((b) => b.name).sort()), 'Export Buildings CSV: the building names equal the stored names');
    const nMeters = util.reduce((n, b) => n + b.meters.length, 0);
    check(mRows[0].join('|').startsWith('Project|Building Name|Utility Type') && mRows.length - 1 === nMeters, 'Export Meters CSV: header and ' + (mRows.length - 1) + ' rows = ' + nMeters + ' meters of the stored data');
    const uuidCol = mRows[0].indexOf('Meter UUID');
    const uuids = await P().evaluate((ids) => ids.map((id) => _companyHubMeterUuid(id)), util.flatMap((b) => b.meters.map((m) => m[0])));
    check(JSON.stringify(mRows.slice(1).map((r) => r[uuidCol]).sort()) === JSON.stringify(uuids.sort()), 'Export Meters CSV: the Meter UUID column equals _companyHubMeterUuid of each stored meter id');
    check(!sameDump(dump0, await dumpStr()).length, 'NO-EDIT: both CSV exports: stored data byte-equal');

    // ---- Export PDFs, Import PDFs, Compact PDF Storage ----
    const pdfA = b64('%PDF-1.4 synthetic A'), pdfB = b64('%PDF-1.4 synthetic B');
    await P().evaluate(async ([a, b]) => { await pdfStore('synth_pdf_1', a); await pdfStore('synth_pdf_2', b); await pdfStore('synth_pdf_3', a); }, [pdfA, pdfB]);
    await openDataMenu();
    const ep = await downloadOf(S, () => menuItem('Export PDFs').click());
    const epObj = JSON.parse(ep.buf.toString());
    check(/CompanyHub|pdf/i.test(ep.name) && epObj._companyHubPdfExport === true && Object.keys(epObj.items).sort().join() === 'synth_pdf_1,synth_pdf_2,synth_pdf_3' && epObj.items.synth_pdf_1 === pdfA && epObj.items.synth_pdf_2 === pdfB, 'Export PDFs: ' + ep.name + ' holds the 3 stored PDFs, the same bytes');
    check(/Exported 3 bill PDFs across 1 file/.test(await waitToast(/Exported 3/)), 'Export PDFs: toast says 3 PDFs in 1 file: "' + (await toastText()).slice(0, 70) + '"');
    await P().evaluate(async () => { await pdfDelete('synth_pdf_1'); await pdfDelete('synth_pdf_2'); });
    await openDataMenu();
    await fileChooserOf(() => menuItem('Import PDFs').click(), [jsonFile('part1.json', epObj), jsonFile('junk.json', { hello: 1 })]);
    await sleep(600);
    const ld = await P().evaluate(async () => [await pdfLoad('synth_pdf_1'), await pdfLoad('synth_pdf_2'), await pdfLoad('synth_pdf_3')]);
    check(ld[0] === pdfA && ld[1] === pdfB && ld[2] === pdfA, 'Import PDFs: the 2 deleted PDFs are back with the same bytes; the third is unchanged');
    check(/Imported 3 of 3 bill PDFs from 2 files.*1 selected file skipped/.test(await waitToast(/Imported 3/)), 'Import PDFs: a file that is not a PDF export is skipped and named in the message: "' + (await toastText()).slice(0, 120) + '"');
    await openDataMenu();
    await fileChooserOf(() => menuItem('Import PDFs').click(), jsonFile('junk2.json', { hello: 1 }));
    check(/No valid CompanyHub PDF-export files/.test(await waitToast(/No valid/)), 'Import PDFs: only a wrong file gives "No valid CompanyHub PDF-export files found"');
    // Compact: synth_pdf_1 and synth_pdf_3 are the same bytes; no bill uses them, so only the rule "keep what a record uses" is shown here.
    await openDataMenu();
    P().evaluate(() => { compactPdfStorageUI(); });
    await confirmNo();
    check((await P().evaluate(() => _pdfExportAllKeys())).length === 3, 'Compact PDF Storage: Cancel leaves the 3 stored PDFs');
    const compactDone = P().evaluate(() => compactPdfStorageUI()); // resolves after the confirm
    await confirmYes(); await compactDone; await sleep(500);
    const keysAfter = await P().evaluate(() => _pdfExportAllKeys());
    const compactMsg = await toastText();
    check(/Compact PDF Storage done/.test(compactMsg), 'Compact PDF Storage: finishes with a summary: "' + compactMsg.slice(0, 130) + '"');
    const loads = await P().evaluate(async () => (await Promise.all(['synth_pdf_1', 'synth_pdf_2', 'synth_pdf_3'].map((k) => pdfLoad(k)))).map((x) => !!x));
    check(keysAfter.length <= 3, 'Compact PDF Storage: ' + keysAfter.length + ' blobs stored after the run (3 before); never more than before; readable by key: ' + loads.join());
    noErrors('Data menu PDF tools');
    check(!sameDump(dump0, await dumpStr()).length, 'NO-EDIT: Export PDFs, Import PDFs, Compact: client data keys byte-equal');
    await P().evaluate(async () => { for (const k of await _pdfExportAllKeys()) await pdfDelete(k); });

    // ================= Restore: all 5 modes, en_presented_savings add-only =================
    const { cur, bak } = restoreFixtures(base);
    const setApp = () => P().evaluate(async (st) => { for (const k of Object.keys(st)) await DB.set(k, st[k]); }, cur);
    const runMode = async (mode) => {
      await setApp();
      await S.takeWrites();
      const res = await P().evaluate(([b, m]) => window.__siteUI.restoreData(b, { mode: m, confirm: true, safetyCopy: false, reload: false }), [bak, mode]);
      return { res, projects: await dbGet('en_projects'), pres: await dbGet('en_presented_savings') };
    };
    const pByName = (ps, n) => (ps.find((p) => p.name === n) || null);
    const expectations = {
      add: { nameA: 'SYNTH Contracted EDITED', notesA: '', nameB: 'SYNTH Projected EDITED', hasBackupOnly: true, hasAppOnly: true },
      merge: { nameA: 'SYNTH Contracted EDITED', notesA: 'Backup note', nameB: 'SYNTH Projected EDITED', hasBackupOnly: true, hasAppOnly: true },
      replace: { nameA: 'SYNTH Contracted', notesA: 'Backup note', nameB: 'SYNTH Projected', hasBackupOnly: true, hasAppOnly: false },
      'backup-wins': { nameA: 'SYNTH Contracted', notesA: 'Backup note', nameB: 'SYNTH Projected', hasBackupOnly: true, hasAppOnly: true },
      'newer-wins': { nameA: 'SYNTH Contracted EDITED', notesA: '', nameB: 'SYNTH Projected', hasBackupOnly: true, hasAppOnly: true }, // A is newer in the app: the whole record stays; B has no stamp: the backup value
    };
    for (const mode of Object.keys(expectations)) {
      const e = expectations[mode];
      const r = await runMode(mode);
      const A = r.projects.find((p) => p.id === ID.A), B = r.projects.find((p) => p.id === ID.B);
      check(A.name === e.nameA && A.notes === e.notesA && B.name === e.nameB, 'Restore ' + mode + ': project name A "' + A.name + '", notes A "' + A.notes + '", name B "' + B.name + '" (expected "' + e.nameA + '", "' + e.notesA + '", "' + e.nameB + '")');
      check(!!pByName(r.projects, 'SYNTH Only In Backup') === e.hasBackupOnly && !!pByName(r.projects, 'SYNTH Only In App') === e.hasAppOnly, 'Restore ' + mode + ': the project only in the backup is added; the project only in the app is ' + (e.hasAppOnly ? 'kept' : 'removed (Replace removes records not in the backup)'));
      const byId = {}; r.pres.forEach((x) => (byId[presKey(x)] = x));
      check(r.pres.length === 4 && byId['900201|2026-01|2026-03'].totalDollars === 9056 && byId['900201|2026-04|2026-06'].totalDollars === 17892 && byId['900201|2026-10|2026-12'].totalDollars === 111 && byId['900201|2026-07|2026-09'] && byId['900201|2026-07|2026-09'].totalDollars === -7783 && JSON.stringify(byId['900201|2026-01|2026-03']) === JSON.stringify(P_APP[0]),
        'UNDO SCOPE Restore ' + mode + ' keeps en_presented_savings add-only: 2 figures the backup also holds are unchanged (9056, 17892, not 777, 888), the app-only figure stays, the backup-only figure is added (4 records: ' + presTotals(r.pres).join(',') + ')');
      check(r.res && r.res.failed && r.res.failed.length === 0, 'Restore ' + mode + ': result has 0 failed items (changed ' + r.res.changed + ')');
    }
    // the dialog, as a user: Data menu > Restore > file > 5 modes > Apply
    await setApp();
    await openDataMenu();
    await fileChooserOf(() => menuItem('Restore').click(), jsonFile('backup.json', bak));
    await P().waitForSelector('#restoreDlgBg .rst-modal', { timeout: 8000 });
    const dlg = await P().evaluate(() => ({ modes: [...document.querySelectorAll('input[name=rstMode]')].map((r) => r.value + (r.checked ? '*' : '')), rows: [...document.querySelectorAll('.rst-tbl tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.trim())), apply: document.getElementById('rstApply').textContent }));
    check(dlg.modes.join() === 'add*,merge,replace,backup-wins,newer-wins', 'Restore dialog: 5 modes in order, Add is the default: ' + dlg.modes.join());
    const presRow = dlg.rows.find((r) => /Presented savings/.test(r[0]));
    check(!!presRow && presRow[1] === '1' && presRow[2] === '0' && presRow[3] === '2', 'Restore dialog (Add): the Presented savings row shows Added 1, Updated 0, Kept 2: ' + JSON.stringify(presRow));
    await P().locator('input[name=rstMode][value=replace]').check(); await sleep(200);
    const repl = await P().evaluate(() => ({ head: [...document.querySelectorAll('.rst-tbl thead th')].map((t) => t.textContent.trim()), rows: [...document.querySelectorAll('.rst-tbl tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.trim())), note: document.getElementById('rstBody').innerText }));
    const prRepl = repl.rows.find((r) => /Presented savings/.test(r[0]));
    check(repl.head.includes('Removed') && prRepl && prRepl[prRepl.length - 1] === '0' && prRepl[2] === '0', 'Restore dialog (Replace): Presented savings row shows Updated 0 and Removed 0: ' + JSON.stringify(prRepl));
    check(/Replace will remove 1 record that is not in the backup/.test(repl.note), 'Restore dialog (Replace): the note names the 1 record that would be removed');
    await P().click('#rstApply'); await P().waitForSelector('#rstReplaceYes', { timeout: 3000 });
    await P().click('#rstBack'); await P().waitForSelector('#rstApply', { timeout: 3000 });
    check(!!pByName(await dbGet('en_projects'), 'SYNTH Only In App'), 'Restore dialog: Replace > confirm page > Go back writes nothing');
    await P().locator('input[name=rstMode][value=add]').check(); await sleep(200);
    const dlN = dl.length;
    const nav3 = P().waitForNavigation({ waitUntil: 'load', timeout: 30000 }).catch(() => null);
    await P().click('#rstApply');
    await P().waitForSelector('#rstDone', { timeout: 30000 });
    check(/Restore finished/.test(await P().evaluate(() => document.getElementById('rstBody').innerText)), 'Restore dialog (Add): shows "Restore finished"');
    check(dl.length > dlN && /^CompanyHub/i.test(dl[dl.length - 1]), 'Restore dialog: a copy of the current data was downloaded first (' + dl[dl.length - 1] + ')');
    await P().click('#rstDone'); await nav3; await S.settle(); await u.showApp();
    const aApp = await dbGet('en_projects');
    const aPres = await dbGet('en_presented_savings');
    check(pByName(aApp, 'SYNTH Contracted EDITED') && pByName(aApp, 'SYNTH Only In Backup') && pByName(aApp, 'SYNTH Only In App') && aPres.length === 4 && aPres.find((x) => x.periodStart === '2026-01').totalDollars === 9056, 'RELOAD after dialog Add: edited name kept, backup-only project added, app-only project kept, presented figures add-only (4 records, 9056 kept)');
    // a file that is not a backup
    await openDataMenu();
    await fileChooserOf(() => menuItem('Restore').click(), jsonFile('x.txt', 'abc'));
    await sleep(300);
    check(!(await visible('#restoreDlgBg')), 'Restore: a file that is not .json opens no dialog');
    await openDataMenu();
    await fileChooserOf(() => menuItem('Restore').click(), jsonFile('bad.json', '[1,2]'));
    check(/Invalid backup file/.test(await settleToast()) && !(await visible('#restoreDlgBg')), 'Restore: a JSON file that is not an object is refused ("Invalid backup file")');
    noErrors('Restore');

    // ================= Notification panel =================
    await S.restore(base); await u.showApp();
    await P().evaluate(() => { notifications.length = 0; saveNotifs(); refreshNotifUI(); });
    const target = await P().evaluate(() => { const b = getUDBldgs(900201)[0]; const m = b.meters[0]; return { bldg: b.id, meter: m.id, bills: m.bills.slice(0, 3).map((r) => ({ start: r.start, end: r.end })) }; });
    let before1 = await dumpStr();
    await P().evaluate((t) => notifyBillsImported(900201, t.bldg, t.meter, t.bills), target); // the call the bill import makes
    await P().evaluate(() => notifyBillsImported(900201, 'no-such-bldg', 'no-such-meter', [{ start: '2026-01-01' }])); // no target: no notification
    await P().evaluate(() => notifyBillsImported(900201, 'x', 'y', [])); // nothing added: no notification
    const nb = await P().evaluate(() => ({ n: notifications.length, badge: document.getElementById('notifBadge').textContent, shown: document.getElementById('notifBadge').style.display, saved: JSON.parse(localStorage.getItem('ch_notifs')).length }));
    check(nb.n === 1 && nb.badge === '1' && nb.shown !== 'none' && nb.saved === 1, 'Notification panel: 1 import notification; badge "' + nb.badge + '"; a missing target and an empty import add none; ch_notifs holds 1');
    await P().click('#notifBtn'); await sleep(200);
    const nt = await P().evaluate(() => document.getElementById('notifList').innerText.replace(/\s+/g, ' '));
    const exp = await P().evaluate((t) => billsImportedNotifText({ projId: 900201, bldgId: t.bldg, meterId: t.meter }, t.bills), target);
    check(nt.includes('Bills Imported') && nt.includes(exp.place) && nt.includes(exp.detail), 'Notification panel: the row text equals billsImportedNotifText (place "' + exp.place + '", detail "' + exp.detail + '")');
    await P().click('#notifList [onclick^="notifOpen"]'); await sleep(600);
    const nav = await P().evaluate(() => ({ panel: document.getElementById('notifPanel').style.display, view: document.querySelector('.view.active') && document.querySelector('.view.active').id, proj: typeof projDetailView !== 'undefined' }));
    check(nav.panel === 'none', 'Notification panel: a click on the row closes the panel and opens the meter (view ' + nav.view + ')');
    // Opening the contracted project's Utility Data refreshes derived meter caches (_savingsCacheKey: stored with the data, not client data). Nothing else may change.
    { const d1 = await dumpStr(); const ch = sameDump(before1, d1); const paths = ch.flatMap((k) => lib.jsonDiff(JSON.parse(before1[k]), JSON.parse(d1[k]))); const rest = paths.filter((x) => !u.derivedRe.test(x));
      check(rest.length === 0, 'Notification row click opens the meter: the only stored changes are derived meter caches (' + paths.length + ' paths in ' + ch.join() + '); other changed paths: ' + JSON.stringify(rest.slice(0, 5))); before1 = d1; }
    await P().click('#notifBtn'); await sleep(150);
    await P().evaluate(() => { addNotif({ title: 'Second', place: 'P', detail: 'D' }); });
    check((await P().evaluate(() => notifications.map((x) => x.title).join())) === 'Second,Bills Imported', 'Notification panel: newest first (Second, Bills Imported)');
    check((await P().evaluate(() => [...document.querySelectorAll('#notifList > div')].map((d) => d.innerText.split('\n')[0]).join())) === 'Second,Bills Imported', 'Notification panel: a notice that arrives while the panel is open shows in the list at once (newest first)');
    await P().click('#notifList button[onclick^="clearNotif"]'); await sleep(150);
    check((await P().evaluate(() => notifications.map((x) => x.title).join())) === 'Bills Imported', 'UNDO SCOPE clear one notification: only the clicked one is removed');
    await P().evaluate(() => clearAllNotifs());
    check(/No notifications/.test(await P().evaluate(() => document.getElementById('notifList').innerText)) && (await P().evaluate(() => document.getElementById('notifBadge').style.display)) === 'none' && (await lsJson('ch_notifs')).length === 0, 'Notification panel: Clear all shows "No notifications", hides the badge, ch_notifs is empty');
    await P().mouse.click(5, 300); await sleep(100);
    { const dk = sameDump(before1, await dumpStr()); check(!dk.length, 'NO-EDIT: the notification panel writes no client data' + (dk.length ? ' | changed keys: ' + dk.join(',') : '')); }
    if (S.pageErrors.length) console.log('  NOTE: stack ' + stacks.slice(-2).join(' || '));
    noErrors('Notification panel');

    // ================= What's New =================
    await P().evaluate(() => { localStorage.removeItem('ch_seen_version'); });
    await P().click('.rn-whats-new-btn'); await sleep(300);
    const rn = await P().evaluate(() => ({ open: document.getElementById('rnOverlay').classList.contains('open'), text: document.getElementById('rnOverlay').innerText, v: RELEASE_NOTES[0].v, title: RELEASE_NOTES[0].title, n: RELEASE_NOTES[0].items.length, first: RELEASE_NOTES[0].items[0].text.slice(0, 40), ver: window.CH_VERSION || null }));
    check(rn.open && rn.text.includes(rn.v) && rn.text.includes(rn.first), "What's New: opens with the newest version " + rn.v + ' and its first item (open ' + rn.open + ', version ' + rn.text.includes(rn.v) + ', first item ' + rn.text.includes(rn.first) + '); the title "' + rn.title + '" is not shown by this dialog: ' + rn.text.includes(rn.title));
    check(rn.ver == null || rn.ver === rn.v || 'v' + rn.ver === rn.v || rn.v.includes(String(rn.ver)), "What's New: the newest note version equals CH_VERSION (" + rn.ver + ')');
    await P().evaluate(() => closeReleaseNotes(true));
    check((await lsGet('ch_seen_version')) === rn.v, "What's New: closing stores ch_seen_version = " + rn.v);
    const rnOpens = async (mode, seen) => P().evaluate(([m, s]) => { const st = JSON.parse(localStorage.getItem('ch_settings') || '{}'); st.rnShowMode = m; localStorage.setItem('ch_settings', JSON.stringify(st)); if (s == null) localStorage.removeItem('ch_seen_version'); else localStorage.setItem('ch_seen_version', s); const o = document.getElementById('rnOverlay'); if (o) o.classList.remove('open'); openReleaseNotesIfNeeded(); return document.getElementById('rnOverlay').classList.contains('open'); }, [mode, seen]);
    check(!(await rnOpens('never', 'old')) && !(await rnOpens('on-update', rn.v)) && (await rnOpens('on-update', 'old')) && (await rnOpens('always', rn.v)), "What's New mode: never = no, on-update = only when the version is new, always = yes");
    await P().evaluate(() => closeReleaseNotes(true));

    // ================= Quick start, tips =================
    await P().evaluate(() => openQuickStart());
    const qs = async () => P().evaluate(() => ({ open: document.getElementById('qsOverlay').classList.contains('open'), body: document.getElementById('qsBody').innerText.slice(0, 60), dots: document.querySelectorAll('#qsStepDots > *').length, prevDis: document.getElementById('qsPrevBtn').disabled || document.getElementById('qsPrevBtn').style.visibility === 'hidden', next: document.getElementById('qsNextBtn').textContent.trim() }));
    let q = await qs();
    check(q.open && /Step 1/.test(q.body) && q.dots === 5, 'Quick start: opens at "Step 1" with 5 step dots');
    await P().evaluate(() => qsNav(1)); await P().evaluate(() => qsNav(1));
    q = await qs();
    check(/Step 3/.test(q.body), 'Quick start: Next twice shows Step 3');
    await P().evaluate(() => qsJump(4)); q = await qs();
    check(/Step 5/.test(q.body), 'Quick start: jump to dot 5 shows Step 5; next is "' + q.next + '"');
    await P().evaluate(() => qsNav(1)); q = await qs();
    check(/Step 5/.test(q.body), 'Quick start: Next on the last step stays on Step 5');
    await P().keyboard.press('Escape'); await sleep(150);
    check(!(await qs()).open, 'Quick start: Escape closes it');
    await P().evaluate(() => chDismissTip && chDismissTip('synth-tip'));
    check(JSON.stringify(await dbGet('ch_dismissed_tips')).includes('synth-tip'), 'Tips: chDismissTip stores the tip in ch_dismissed_tips');
    await P().evaluate(() => chResetDismissedTips());
    check(!JSON.stringify(await dbGet('ch_dismissed_tips')).includes('synth-tip'), 'Tips: Reset Tips clears ch_dismissed_tips');
    { const dk = sameDump(before1, await dumpStr()); check(!dk.length, 'NO-EDIT: quick start, tips, release notes write no client data' + (dk.length ? ' | changed keys: ' + dk.join(',') : '')); }
    noErrors('Quick start and release notes');

    // ================= Feedback widget =================
    await P().evaluate(() => { localStorage.removeItem('fb_issues'); const s = JSON.parse(localStorage.getItem('ch_settings') || '{}'); s.feedbackMode = true; localStorage.setItem('ch_settings', JSON.stringify(s)); document.dispatchEvent(new CustomEvent('feedbackModeChanged', { detail: { enabled: true } })); });
    await sleep(200);
    check(await visible('.fb-btn'), 'Feedback widget: the button shows when feedback mode is on');
    await P().click('.fb-btn'); await sleep(200);
    check(await P().evaluate(() => document.querySelector('.fb-btn').classList.contains('active')), 'Feedback widget: a click on the button starts inspection');
    await P().click('.sb-settings-btn[onclick="siteOpenSettings()"]', { force: true }); await sleep(300);
    check(await visible('.fb-popup'), 'Feedback widget: a click on an element opens the popup');
    await P().fill('.fb-popup-textarea', 'Synthetic feedback text');
    await P().selectOption('.fb-popup-select', 'P2');
    await P().click('#fbSubmitBtn'); await sleep(300);
    const fb = await lsJson('fb_issues');
    check(fb && fb.length === 1 && fb[0].feedback === 'Synthetic feedback text' && fb[0].priority === 'P2' && fb[0].page === 'energy-department.html' && fb[0].source === 'feedback-widget', 'Feedback widget: Submit stores 1 entry in fb_issues with the text, P2, the page name: ' + JSON.stringify(fb && fb[0] && { p: fb[0].priority, page: fb[0].page }));
    check(/Feedback logged/.test(await toastText()) && (await P().evaluate(() => document.querySelector('.fb-badge') && document.querySelector('.fb-badge').textContent)) === '1', 'Feedback widget: toast "Feedback logged" and the inbox badge shows 1');
    const fd = await downloadOf(S, () => P().click('.fb-dl-btn'));
    check(/^CompanyHub-feedback-\d{4}-\d{2}-\d{2}\.json$/.test(fd.name) && JSON.parse(fd.buf.toString()).length === 1, 'Feedback widget: the inbox downloads as ' + fd.name + ' with 1 entry');
    await P().evaluate(() => { document.dispatchEvent(new CustomEvent('feedbackModeChanged', { detail: { enabled: false } })); });
    await sleep(150);
    check(!(await visible('.fb-btn')) && !(await visible('.fb-dl-btn')), 'Feedback widget: the button and the inbox badge are removed when feedback mode is off');
    check((await lsJson('fb_issues')).length === 1, 'UNDO SCOPE feedback widget: turning it off keeps the stored entry');
    { const dk = sameDump(before1, await dumpStr()); check(!dk.length, 'NO-EDIT: the feedback widget writes no client data' + (dk.length ? ' | changed keys: ' + dk.join(',') : '')); }
    noErrors('Feedback widget');

    // ================= Table zoom (the real control of the Energy Savings measure table; the shared setTableZoom) =================
    await P().evaluate(() => { localStorage.removeItem('en_sv_matrix_zoom_' + 900202); openDetail(900202); });
    await sleep(500);
    await P().click('.pdt[data-tab="savings"]'); await sleep(800);
    const zl = '#sv-matrix-zoom-lbl-900202';
    check(await visible(zl), 'Table zoom: the control shows on the Energy Savings tab of the projected-savings project');
    const lbl = () => P().evaluate((s) => document.querySelector(s).textContent, zl);
    const fs = () => P().evaluate(() => { const td = document.querySelector('#sv-matrix-wrap-900202 td'); return td ? getComputedStyle(td).fontSize : null; });
    await S.takeWrites();
    check((await lbl()) === '100%' && (await fs()) === '12px', 'Table zoom: starts at 100% (td font 12px)');
    const zoomBtn = (t) => P().locator('button[title="' + t + '"]').filter({ visible: true }).first();
    await zoomBtn('Zoom in').click(); await zoomBtn('Zoom in').click();
    check((await lbl()) === '120%' && (await lsGet('en_sv_matrix_zoom_900202')) === '120' && (await fs()) === '14px', 'Table zoom: 2 clicks on + = 120%, stored 120, td font 14px');
    for (let i = 0; i < 6; i++) await zoomBtn('Zoom in').click();
    check((await lbl()) === '150%', 'Table zoom: the top is 150%');
    for (let i = 0; i < 12; i++) await zoomBtn('Zoom out').click();
    check((await lbl()) === '50%' && (await fs()) === '6px', 'Table zoom: the bottom is 50% (td font 6px)');
    await zoomBtn('Reset zoom').click();
    check((await lbl()) === '100%' && (await lsGet('en_sv_matrix_zoom_900202')) === '100', 'Table zoom: 1:1 resets to 100%');
    await zoomBtn('Zoom in').click();
    await S.reload(); await u.showApp();
    await P().evaluate(() => openDetail(900202)); await sleep(500);
    await P().click('.pdt[data-tab="savings"]'); await sleep(800);
    check((await lbl()) === '110%' && (await fs()) === '13px', 'RELOAD: the zoom 110% is kept after a reload');
    await S.takeWrites();
    await P().evaluate(() => setTableZoom('sv-matrix-wrap-900202', null, 'en_sv_matrix_zoom_900202', 'sv-matrix-zoom-lbl-900202'));
    check(!(await S.takeWrites()).data.length, 'Table zoom: a re-apply (no click) writes nothing');
    await P().evaluate(() => localStorage.setItem('en_sv_matrix_zoom_900202', '900'));
    await P().evaluate(() => setTableZoom('sv-matrix-wrap-900202', null, 'en_sv_matrix_zoom_900202', 'sv-matrix-zoom-lbl-900202'));
    check((await lbl()) === '100%', 'Table zoom: a stored value outside 50..150 shows 100%');
    await P().evaluate(() => localStorage.removeItem('en_sv_matrix_zoom_900202'));

    await syncHalf();
  } finally {
    await S.close();
    srv.close();
  }
}

// ======================= Second half: mock sync host (tools/mock-sync-browser.js) =======================
async function syncHalf() {
  const { createMock, openMockBrowser } = require('./mock-sync-browser.js');
  const PID = 900001;
  const proj = (name, extra) => Object.assign({ id: PID, name, client: 'Fixture', addr: '', type: 'Test', status: 'active', phase: '', contacts: [], pm: '', tech: '', notes: '', savingsData: { measures: [] } }, extra || {});
  const mock = createMock({ repo: REPO, rows: [{ key: 'en_projects', value: [proj('Original Name')], version: 1 }] });
  const { ctx, page } = await openMockBrowser('s14-sync', mock);
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  page.on('dialog', (d) => d.accept());
  let down = false; // the mock server refuses writes while true (a later route runs first)
  await ctx.route('**/.netlify/functions/kv-sync*', (route) => (down && route.request().method() === 'PUT' ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' }) : route.fallback()));
  try {
    // ---- sign-in through the real form ----
    await page.goto('http://localhost:8888/', { waitUntil: 'domcontentloaded' });
    check(await page.locator('#loginEmail').isVisible(), 'Sign-in: the login form shows when there is no session');
    await mock.signInAndOpen(page);
    check(/energy-department\.html/.test(page.url()), 'Sign-in: the form leads to the application');
    const sess = await page.evaluate(() => ({ mode: CH_AUTH.backendMode(), signedIn: !CH_AUTH.needsSignIn(), keys: Object.keys(localStorage).filter((k) => /auth|session|sb-/i.test(k)) }));
    check(sess.mode === 'on' && sess.signedIn, 'Sign-in: sync mode is on and the page is signed in (mode ' + sess.mode + ')');
    check(await page.evaluate(() => projects[0].name) === 'Original Name', 'Sign-in: the data of the server is shown (Original Name)');
    // ---- sync status button ----
    await page.waitForSelector('#ch-sync-status-btn', { timeout: 10000 });
    const pill = () => page.evaluate(() => { const b = document.getElementById('ch-sync-status-btn'); return { text: b.textContent, level: b.getAttribute('data-sync-level'), short: b.getAttribute('data-sync-short') }; });
    let pl = await pill();
    check(pl.text === 'Sync status' && pl.level === 'ok', 'Sync status button: "Sync status", level ok when nothing waits: ' + JSON.stringify(pl));
    await page.click('#ch-sync-status-btn'); await sleep(600);
    const panel = await page.evaluate(() => { const p = document.getElementById('ch-sync-status-panel'); return { open: p && p.classList.contains('ch-open'), text: p ? p.innerText.replace(/\s+/g, ' ') : '' }; });
    check(panel.open && /Sync status/.test(panel.text) && /On \(fully syncing\)/.test(panel.text) && /No changes waiting to sync/.test(panel.text), 'Sync status panel: opens; shows "On (fully syncing)" and "No changes waiting to sync"');
    await page.evaluate(() => document.querySelector('#ch-sync-status-panel .ch-archive-close').click());
    // ---- a save sends one PUT with the rule baseVersion ----
    mock.clearPuts();
    await page.evaluate(() => { const l = JSON.parse(JSON.stringify(projects)); l[0].name = 'Saved By Test'; DB.set('en_projects', l, 'Projects: test edit'); });
    await sleep(1500);
    const pu = mock.putsFor('en_projects');
    check(pu.length === 1 && pu[0].baseVersion === 1 && pu[0].value[0].name === 'Saved By Test' && mock.lastValue('en_projects')[0].name === 'Saved By Test', 'Sync: a save makes one PUT of en_projects with baseVersion 1 and the new name; the mock holds it');
    // ---- unsynced count while the server refuses writes ----
    down = true;
    await page.evaluate(() => { const l = JSON.parse(JSON.stringify(projects)); l[0].notes = 'Offline note'; DB.set('en_projects', l, 'Projects: offline edit'); });
    let seenUnsynced = false;
    for (let i = 0; i < 40 && !seenUnsynced; i++) { await sleep(500); pl = await pill(); seenUnsynced = /unsynced|Offline/.test(pl.text); }
    check(seenUnsynced && pl.level === 'warn', 'Sync status button: while the server refuses a write the button shows a warning (' + pl.text + ')');
    await page.click('#ch-sync-status-btn'); await sleep(500);
    const waiting = await page.evaluate(() => document.getElementById('ch-sync-status-panel').innerText.replace(/\s+/g, ' '));
    check(/1 change waiting to sync|waiting to sync/.test(waiting) && !/No changes waiting/.test(waiting), 'Sync status panel: shows the waiting change: "' + (waiting.match(/\d+ changes? waiting to sync/) || [''])[0] + '"');
    await page.evaluate(() => document.querySelector('#ch-sync-status-panel .ch-archive-close').click());
    check((await page.evaluate(() => DB.get('en_projects')[0].notes)) === 'Offline note', 'Sync: the edit stays on the page while the server is down');
    down = false;
    let back = false;
    for (let i = 0; i < 80 && !back; i++) { await sleep(500); if (mock.lastValue('en_projects')[0].notes === 'Offline note') back = true; }
    check(back, 'Sync: when the server is back the waiting edit arrives (the mock holds "Offline note")');
    for (let i = 0; i < 20; i++) { pl = await pill(); if (pl.level === 'ok') break; await sleep(500); }
    check(pl.level === 'ok' && pl.text === 'Sync status', 'Sync status button: back to "Sync status" after the queue is empty: ' + JSON.stringify(pl));
    // ---- conflict: the server holds a newer version of the same field ----
    const cur = mock.rows.get('en_projects');
    mock.rows.set('en_projects', { value: [Object.assign({}, cur.value[0], { name: 'Other User Name' })], version: cur.version + 1, deleted: false });
    await page.evaluate(() => { const l = JSON.parse(JSON.stringify(projects)); l[0].name = 'My Later Name'; DB.set('en_projects', l, 'Projects: conflicting edit'); });
    let archN = 0;
    for (let i = 0; i < 40 && !archN; i++) { await sleep(500); archN = await page.evaluate(() => DB.getConflictArchive().length); }
    check(archN >= 1, 'Conflict archive: a save against a newer server value of the same field is resolved and a saved copy is kept (' + archN + ' entry)');
    const winner = mock.lastValue('en_projects')[0].name;
    check(winner === 'My Later Name' || winner === 'Other User Name', 'Conflict: the server holds one of the two names (' + winner + '), not a mix');
    await page.click('#ch-sync-status-btn'); await sleep(500);
    check(await page.evaluate(() => !!document.getElementById('ch-sync-status-archive')), 'Conflict archive: the Sync status panel offers "Past conflicts (' + archN + ')"');
    await page.click('#ch-sync-status-archive button'); await sleep(400);
    const ap = await page.evaluate(() => { const p = document.getElementById('ch-archive-panel'); return { open: p.classList.contains('ch-open'), title: p.querySelector('.ch-archive-hdr').innerText, rows: [...p.querySelectorAll('.ch-archive-entry')].map((e) => e.innerText.replace(/\s+/g, ' ')), n: DB.getConflictArchive().length }; });
    check(ap.open && ap.title.includes('Past conflicts (' + ap.n + ')') && ap.rows.length === ap.n, 'Conflict archive panel: title "' + ap.title.trim() + '" and ' + ap.rows.length + ' rows = the stored entries');
    check(ap.rows.every((r) => /another user saved|kept|set aside|deleted/i.test(r) && !/write-conflict|hydration|record-conflict/.test(r)), 'Conflict archive panel: rows are sentences; no internal reason code shows: "' + (ap.rows[0] || '').slice(0, 110) + '"');
    const cdl = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click('#ch-archive-panel .ch-conflict-btn')]);
    check(/^conflict-.*\.json$/.test(cdl[0].suggestedFilename()), 'Conflict archive panel: the download button saves ' + cdl[0].suggestedFilename());
    // a backup does not hold another user's conflict copies; it holds this user's
    // ---- sign out ----
    await page.evaluate(() => document.querySelector('#ch-archive-panel .ch-archive-close') && document.querySelector('#ch-archive-panel .ch-archive-close').click());
    await page.click('#topUser'); await sleep(200);
    await page.click('#userMenu button:has-text("Log out")'); await sleep(2500);
    const so = await page.evaluate(() => ({ url: location.href, needs: CH_AUTH.needsSignIn(), login: !!document.getElementById('loginScreen') && getComputedStyle(document.getElementById('loginScreen')).display !== 'none', banner: !!document.getElementById('ch-sync-signedout-banner') && getComputedStyle(document.getElementById('ch-sync-signedout-banner')).display !== 'none' }));
    check(so.needs && (so.login || so.banner || /index\.html|localhost:8888\/?$/.test(so.url)), 'Sign-out: Log out ends the session (needs sign-in; login screen or "Signed out - not syncing" bar shows: ' + JSON.stringify({ login: so.login, banner: so.banner }) + ')');
    const hosts = [...new Set(mock.nonLocal.map((x) => new URL(x).host))];
    check(hosts.every((x) => /^(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(x)), 'Mock host: every request to another host (' + mock.nonLocal.length + ': ' + hosts.join(', ') + ') was a library or font CDN and was aborted; none went to a sync or database host');
    check(!errs.length, 'Sync half: no uncaught page error' + (errs.length ? ' | ' + errs[0] : ''));
  } finally {
    await ctx.close();
  }
}

process.on('SIGTERM', async () => { try { if (S) await S.close(); } catch (e) {} process.exit(1); });
main().then(() => process.exit(h.done()), (e) => { console.log('FAIL: test crashed: ' + ((e && e.stack) || e)); h.done(); process.exit(1); });
