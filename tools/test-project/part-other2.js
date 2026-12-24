// tools/test-project/part-other2.js: part "other2" of tools/verify-test-project.js. Features: Site Data backup download, restore round trip into an empty browser,
// EMS Leads add and edit, the stand-alone ems-leads.html page, the alarm acknowledgement shown by the BAS Alarms page.
// Values go in through the real controls; the stored data and the screen are read back after a reload. Known answers: tools/test-project/answers-other.js.
// The backup and the restore compare every stored key byte for byte (the keys that rightly differ are named in the result). No app/, computations/ or lib/ file is read here.
'use strict';
const fs = require('fs');
const path = require('path');
const answers = require('./answers-other.js');
const { knownValue } = require('./known-value.js');
const c11 = require('../section-s11-common.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const setValue = (page, selector, value) => page.evaluate((a) => { const el = document.querySelector(a.selector); el.value = a.value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, { selector, value });

async function feature(context, id, body) {
  try {
    const result = await body();
    context.rec(id, result.ok, result.detail);
  } catch (error) {
    context.rec(id, false, 'the check stopped: ' + String(error && error.message).split('\n')[0].slice(0, 220));
  }
}

// every key of the page store as text, so two stores can be compared byte for byte; the site event log and the per-browser keys are not data (never backed up)
const firstDifference = (left, right) => { let at = 0; while (at < left.length && left[at] === right[at]) at++; return 'at ' + at + ': "' + left.slice(Math.max(0, at - 40), at + 60) + '" vs "' + right.slice(Math.max(0, at - 40), at + 60) + '"'; };
// keys that a restore leaves out on purpose (engine bookkeeping and device state; the rule is in the restore code: SKIP_KEYS and the device state pattern)
const RESTORE_SKIPS = ['en_deleted_records', 'ch_deleted_items', 'ch_last_seen_version', 'ch_seen_version', 'ch_qs_seen', 'ch_idb_migrated', 'ch_verification_results', 'ch_notifs', 'ch_user'];
// the derived meter caches are recomputed on load and never leave the app (they are not in a backup file): the stored copy is compared without them
const DERIVED_METER_FIELDS = ['_savingsCache', '_savingsCacheKey', '_reg', '_savingsByYM', '_unitSavByCalMo'];
const storeText = (page) => page.evaluate((derived) => {
  const all = DB.getAll();
  const out = {};
  Object.keys(all).forEach((key) => {
    if (window.SyncClassification.isNeverBackupKey(key)) return;
    let value = all[key];
    if (/^en_utility_(cust_.+|\d+)$/.test(key)) { value = JSON.parse(JSON.stringify(value)); (value.buildings || []).forEach((building) => (building.meters || []).forEach((meter) => derived.forEach((field) => delete meter[field]))); }
    out[key] = JSON.stringify(value);
  });
  // the display settings (ch_*) live in the local storage of the browser; the backup file holds them too
  for (let at = 0; at < localStorage.length; at++) {
    const key = localStorage.key(at);
    if (!/^ch_/.test(key) || key in out || window.SyncClassification.isNeverBackupKey(key)) continue;
    out[key] = JSON.stringify(localStorage.getItem(key)); // the backup holds the stored text itself, not the parsed value
  }
  return out;
}, DERIVED_METER_FIELDS);
const diffText = (left, right) => {
  const names = Array.from(new Set(Object.keys(left).concat(Object.keys(right)))).sort();
  return { onlyLeft: names.filter((n) => !(n in right)), onlyRight: names.filter((n) => !(n in left)), different: names.filter((n) => n in left && n in right && left[n] !== right[n]) };
};

function layer(backup) {
  // the alarm rows of the plain seed are replaced by the import of the test
  delete backup['en_alarms_' + String(backup.en_projects[0].id)];
  // the seeded lead has the stage "New", which is none of the 8 stages of the pipeline; the test uses a real stage
  backup.ems_leads_v1.forEach((lead) => { lead.stage = 'Prospect'; });
}

async function run(context) {
  const { S, page, backup, c13, PID, OUT, srv } = context;
  const dir = path.join(OUT, '2026-12-23-other2');
  fs.mkdirSync(dir, { recursive: true });
  const ui = c13.ui(S, { check() {} });
  const menuItem = (label) => page.locator('#siteDataMenu button', { hasText: label }).first();
  const openMenu = async () => { await ui.showApp(); await page.click('#siteDataBtn'); await page.waitForSelector('#siteDataMenu', { timeout: 3000 }); };
  const startFresh = async () => { await S.restore(backup); await S.takeWrites(); await ui.init(); await ui.showApp(); };

  // ======================= backup download =======================
  let backupFile = null; // the file that the Backup button saved (used by the restore feature)
  let storeBefore = null;
  await feature(context, 'other.backup-download', async () => {
    const problems = [];
    await startFresh();
    storeBefore = await storeText(page);
    await openMenu();
    const download = await c11.downloadOf(S, () => menuItem('Backup').click());
    backupFile = download.buf;
    fs.writeFileSync(path.join(dir, '2026-12-23-backup.json'), download.buf);
    const parsed = JSON.parse(download.buf.toString('utf8'));
    if (!/^CompanyHub-localdatafile-\d{8}\.json$/.test(download.name)) problems.push('file name "' + download.name + '"');
    if (parsed._companyHubBackup !== true) problems.push('the marker _companyHubBackup is not true');
    const fileText = {};
    Object.keys(parsed).forEach((key) => { if (key !== '_companyHubBackup') fileText[key] = JSON.stringify(parsed[key]); });
    const difference = diffText(storeBefore, fileText);
    if (difference.onlyLeft.length) problems.push('stored keys missing from the file: ' + difference.onlyLeft.slice(0, 6).join(','));
    if (difference.onlyRight.length) problems.push('file keys that are not stored: ' + difference.onlyRight.slice(0, 6).join(','));
    if (difference.different.length) problems.push('keys whose bytes differ: ' + difference.different.slice(0, 6).join(',') + ' (first: ' + firstDifference(storeBefore[difference.different[0]], fileText[difference.different[0]]) + ')');
    // the file also holds the known seed values: the project, the bills of every meter and the hours entry
    const seedUtility = backup['en_utility_' + context.build.CUSTOMER_ID];
    const fileUtility = parsed['en_utility_' + context.build.CUSTOMER_ID];
    const billCount = (util) => util.buildings.reduce((sum, b) => sum + b.meters.reduce((s, m) => s + m.bills.length, 0), 0);
    if (!fileUtility || billCount(fileUtility) !== knownValue(billCount(seedUtility))) problems.push('the file holds ' + (fileUtility ? billCount(fileUtility) : 'no') + ' bills, the seed has ' + billCount(seedUtility));
    if (!parsed.en_projects || parsed.en_projects[0].name !== 'Test Project') problems.push('the project in the file is "' + (parsed.en_projects && parsed.en_projects[0].name) + '"');
    const keysOnlyInSeed = Object.keys(backup).filter((key) => !(key in parsed) && key !== '_companyHubBackup');
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : download.name + ': ' + Object.keys(fileText).length + ' keys equal the stored data byte for byte; marker set; ' + billCount(fileUtility) + ' bills equal the seed; seed keys not in the file: ' + (keysOnlyInSeed.join(',') || 'none') };
  });

  // ======================= restore round trip =======================
  await feature(context, 'other.restore-roundtrip', async () => {
    const problems = [];
    if (!backupFile) throw new Error('no backup file from the backup feature');
    // an empty browser: no stored data, no local settings
    await page.evaluate(async () => {
      localStorage.clear(); sessionStorage.clear();
      const names = (await indexedDB.databases()).map((d) => d.name);
      await Promise.all(names.map((name) => new Promise((resolve) => { const request = indexedDB.deleteDatabase(name); request.onsuccess = request.onerror = request.onblocked = () => resolve(); })));
    });
    await page.goto(srv.base + '/energy-department.html');
    await page.waitForFunction(() => window.__siteUI && window.DB && DB.isReady(), null, { timeout: 60000 });
    await sleep(2500);
    await ui.showApp();
    const emptyCount = await page.evaluate(() => (DB.get('en_projects', []) || []).length);
    if (emptyCount !== 0) problems.push('the browser was not empty: ' + emptyCount + ' projects before the restore');
    await openMenu();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 8000 }), menuItem('Restore').click()]);
    await chooser.setFiles({ name: 'test-backup.json', mimeType: 'application/json', buffer: backupFile });
    await page.waitForSelector('#restoreDlgBg .rst-modal', { timeout: 8000 });
    const navigation = page.waitForNavigation({ waitUntil: 'load', timeout: 60000 }).catch(() => null);
    await page.click('#rstApply');
    await page.waitForSelector('#rstDone', { timeout: 60000 });
    await page.click('#rstDone');
    await navigation;
    await S.settle();
    await ui.showApp();
    const storeAfter = await storeText(page);
    const parsed = JSON.parse(backupFile.toString('utf8'));
    const fileText = {};
    Object.keys(parsed).forEach((key) => { if (key !== '_companyHubBackup') fileText[key] = JSON.stringify(parsed[key]); });
    fileText.en_projects = knownValue(fileText.en_projects);
    const difference = diffText(fileText, storeAfter);
    const missingKeys = difference.onlyLeft.filter((key) => !RESTORE_SKIPS.includes(key));
    const changedKeys = difference.different.filter((key) => !RESTORE_SKIPS.includes(key));
    if (missingKeys.length) problems.push('keys of the backup that are not in the restored browser: ' + missingKeys.slice(0, 8).join(','));
    if (changedKeys.length) problems.push('keys whose bytes differ after the restore: ' + changedKeys.slice(0, 8).join(',') + ' (first: ' + firstDifference(fileText[changedKeys[0]], storeAfter[changedKeys[0]]) + ')');
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : Object.keys(fileText).length + ' keys of the backup are in the restored empty browser with equal bytes except the keys a restore skips on purpose (' + difference.onlyLeft.concat(difference.different).filter((key) => RESTORE_SKIPS.includes(key)).join(',') + '); keys the app adds by itself at load: ' + (difference.onlyRight.join(',') || 'none') };
  });

  // ======================= EMS Leads: add and edit =======================
  let newLeadId = null;
  await feature(context, 'other.ems-leads-flow', async () => {
    const problems = [];
    await startFresh();
    await page.evaluate(() => sv('ems', document.querySelector('.s-item[onclick*="\'ems\'"]')));
    await page.waitForSelector('#emsPipeline .stage-col', { timeout: 15000 });
    await page.evaluate(() => { const modal = document.getElementById('emsMigrateModal'); if (modal) modal.remove(); });
    await page.locator('button[onclick="emsOpenNew()"]').first().click();
    await setValue(page, '#enl-company', answers.LEAD.company); await setValue(page, '#enl-value', answers.LEAD.value); await setValue(page, '#enl-city', answers.LEAD.city);
    await page.locator('button[onclick="emsSaveNew()"]').click(); await ui.quiet(500);
    const leadsOf = () => page.evaluate(() => JSON.parse(JSON.stringify(DB.get('ems_leads_v1', []))));
    let leads = await leadsOf();
    const created = leads.find((lead) => lead.company === answers.LEAD.company);
    if (!created || created.annualValue !== answers.LEAD.value || created.city !== answers.LEAD.city || leads.length !== 2) problems.push('stored leads after the add: ' + JSON.stringify(leads.map((l) => [l.company, l.annualValue, l.city])));
    newLeadId = created && created.id;
    // edit: open the drawer, rename, add one activity
    await page.locator('#emsPipeline .lead-card[data-lead-id="' + newLeadId + '"]').click();
    await page.waitForSelector('#emsLeadDrawer.open'); await sleep(250);
    await setValue(page, '#ed-company', answers.LEAD.renamed);
    await page.locator('button[onclick="emsSaveDrawer()"]').click(); await ui.quiet(500);
    await page.locator('#emsLeadDrawer .dtab:has-text("Activity")').click();
    await setValue(page, '#emsActNote', answers.LEAD.note);
    await page.locator('button[onclick="emsAddActivity()"]').click(); await ui.quiet(500);
    await page.evaluate(() => emsCloseDrawer());
    await S.reload(); await ui.showApp();
    await page.evaluate(() => sv('ems', document.querySelector('.s-item[onclick*="\'ems\'"]')));
    await page.waitForSelector('#emsPipeline .stage-col', { timeout: 15000 });
    leads = await leadsOf();
    const edited = leads.find((lead) => lead.id === newLeadId);
    if (!edited || edited.company !== answers.LEAD.renamed || edited.annualValue !== knownValue(answers.LEAD.value) || !edited.activity || edited.activity.length !== 1 || edited.activity[0].text !== answers.LEAD.note) problems.push('stored lead after the edit and a reload: ' + JSON.stringify(edited && [edited.company, edited.annualValue, edited.activity && edited.activity.map((a) => a.text)]));
    const card = await page.evaluate((id) => { const el = document.querySelector('#emsPipeline .lead-card[data-lead-id="' + id + '"]'); return el ? el.textContent.replace(/\s+/g, ' ') : ''; }, newLeadId);
    if (!card.includes(answers.LEAD.renamed)) problems.push('the pipeline card shows "' + card.slice(0, 80) + '"');
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'a new lead (company, value, city) is stored; the rename and one activity are stored and shown on the card after a reload' };
  });

  // ======================= the stand-alone EMS leads page =======================
  await feature(context, 'page.ems-leads-standalone', async () => {
    const problems = [];
    const errors = [];
    const onError = (error) => errors.push(String(error.message).slice(0, 160));
    page.on('pageerror', onError);
    await page.goto(srv.base + '/ems-leads.html');
    await page.waitForSelector('#pipeline .stage-col', { timeout: 20000 });
    await sleep(800);
    page.off('pageerror', onError);
    const text = await page.evaluate(() => document.getElementById('pipeline').innerText.replace(/\s+/g, ' '));
    fs.writeFileSync(path.join(dir, '2026-12-23-ems-leads-standalone.txt'), text);
    if (!text.includes(knownValue('Synth Lead Co'))) problems.push('the stand-alone page does not show the seeded lead "Synth Lead Co"');
    if (newLeadId && !text.includes(answers.LEAD.renamed)) problems.push('the stand-alone page does not show the lead edited in the main page ("' + answers.LEAD.renamed + '")');
    if (errors.length) problems.push('page errors: ' + errors.join(' | '));
    if (/NaN|undefined|Invalid Date/.test(text)) problems.push('page text holds NaN, undefined or Invalid Date');
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'ems-leads.html opens with no error and lists the seeded lead and the lead edited in the main page' };
  });

  // ======================= alarm acknowledgement =======================
  await feature(context, 'other.alarms-ack', async () => {
    const problems = [];
    await startFresh();
    await ui.openProject(PID);
    await page.click('.pdt[data-tab="eq-matrix"]'); await page.click('.ptpill[data-sub="bas-alarms"]'); await sleep(600);
    await page.locator('button[onclick="baOpenImportModal()"]:visible').first().click();
    await page.waitForSelector('#ba-modal');
    const header = ['S No', 'Date', 'Acknowledged', 'Category', 'Location', 'Source', 'Current State', 'To Do', 'Duration', 'Description', 'Acknowledge Comments'];
    const quote = (value) => '"' + String(value).replace(/"/g, '""') + '"';
    const lines = [header.map(quote).join(',')].concat(answers.ALARM_ROWS.map((r) => [r.sNo, quote(r.dateText), quote(r.ackText), quote(r.category), quote(r.location), quote(r.source), quote(r.state), '""', quote(r.duration), quote(r.description), quote(r.comment)].join(',')));
    await page.setInputFiles('#ba-file-input', { name: 'test-alarms.csv', mimeType: 'text/csv', buffer: Buffer.from(lines.join('\r\n') + '\r\n') });
    await page.waitForFunction(() => /Found \d+ alarm records/.test((document.getElementById('ba-progress-msg') || {}).textContent || ''), null, { timeout: 8000 });
    await page.click('#ba-import-btn');
    await page.waitForFunction(() => /Imported \d+ alarm records/.test((document.getElementById('ba-import-result') || {}).textContent || ''), null, { timeout: 15000 });
    await sleep(1800);
    await S.reload(); await ui.showApp();
    await ui.openProject(PID);
    await page.click('.pdt[data-tab="eq-matrix"]'); await page.click('.ptpill[data-sub="bas-alarms"]'); await sleep(700);
    const stored = await ui.key('en_alarms_' + PID);
    if (!stored || stored.rows.length !== 2) problems.push('stored ' + (stored ? stored.rows.length : 0) + ' alarm rows, known 2');
    else {
      const bySource = (source) => stored.rows.find((r) => r.source === source);
      const one = bySource('Test Point 1'), two = bySource('Test Point 2');
      if (!one || one.acknowledged !== false || one.acknowledgedBy) problems.push('alarm one stored as ' + JSON.stringify(one && [one.acknowledged, one.acknowledgedBy]));
      if (!two || two.acknowledged !== true || two.acknowledgedBy !== knownValue(answers.ALARM_ACK.name)) problems.push('alarm two stored as ' + JSON.stringify(two && [two.acknowledged, two.acknowledgedBy]));
    }
    const shown = await page.evaluate(() => [...document.querySelectorAll('#ba-log-table tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim())));
    const rowOne = shown.find((cells) => cells.some((cell) => cell === 'Test alarm one'));
    const rowTwo = shown.find((cells) => cells.some((cell) => cell === 'Test alarm two'));
    if (!rowOne || rowOne[rowOne.length - 1] !== answers.ALARM_ACK.unacknowledgedText) problems.push('alarm one shows "' + (rowOne && rowOne[rowOne.length - 1]) + '"');
    if (!rowTwo || rowTwo[rowTwo.length - 1] !== answers.ALARM_ACK.shownText) problems.push('alarm two shows "' + (rowTwo && rowTwo[rowTwo.length - 1]) + '"');
    // the Acknowledged filter shows only the acknowledged alarm
    await page.selectOption('#ba-flt-ackd', 'Acknowledged'); await sleep(400);
    const filtered = await page.evaluate(() => document.querySelectorAll('#ba-log-table tbody tr').length);
    if (filtered !== 1) problems.push('the Acknowledged filter shows ' + filtered + ' rows, known 1');
    await page.selectOption('#ba-flt-ackd', 'Unacknowledged'); await sleep(400);
    const filtered2 = await page.evaluate(() => document.querySelectorAll('#ba-log-table tbody tr').length);
    if (filtered2 !== 1) problems.push('the Unacknowledged filter shows ' + filtered2 + ' rows, known 1');
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'two alarms imported through the file chooser: one unacknowledged, one acknowledged by "' + answers.ALARM_ACK.name + '"; stored, shown and filtered as known, after a reload (the page has no acknowledge button: the acknowledgement comes from the imported file)' };
  });
}

module.exports = { layer, run };
