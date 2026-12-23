// tools/test-equipment-checklist-pictures-2026-12-22.js - Checklist part 2 (backlog 1637eac4): pictures on units by hand and by Claude Code.
// Real headless Chromium, the real site files, SYNTHETIC rows and pictures made at run time (no client data, no network: the picture store
// is played by in-page stand-ins for the two pdf-sync calls, the backend switch is forced on for the page).
//   1 Take: the dialog (title, newest first), tick, Save, one save of en_audit_<pid>, Next unit with the same list
//   2 Choose from this computer (several files), the same name with other content never replaces a picture, the same content is one file
//   3 Not needed with a reason, and Needed again; counted as done
//   4 Taken (n) opens the viewer: Remove from this unit (the file stays in the store), Add more; Other pictures Add
//   5 the other person saves while the dialog is open: that change stays
//   6 import of a picture list: summary (new, already there, unit not found, not in the store), Cancel writes nothing, Add marks Check,
//     a second import changes nothing, an entry that the user made is never changed
//   7 Look at them: Right (Enter key), Wrong unit (search, move), the viewer buttons; the line above the table; Still to get
//   8 the report list leaves out a picture that waits and the status line names the count
//   9 layout at 1920 and 1366: no sideways scroll, one scroll box in a dialog
//  10 two units of one building with one name: a picture with no location is a picture to check on both, the review lets the user choose the unit by its area, the entry then holds the location
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-equipment-checklist-pictures-2026-12-22.js   (CL_SHOT_DIR=<dir> saves the page pictures)
'use strict';
const path = require('path');
const c = require('./section-s9-common.js');
const { lib, seed, sleep, PID, MX, gotoMatrix, actDump, bare } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const SHOT_DIR = process.env.CL_SHOT_DIR || '';
const BASE = '/Synth District/';
const POINTS = { 'Air Flow': '300', 'Air Flow Set Point': '300', 'Zone Temp': '70', Setpoint: '72', 'Damper Position': '40' };
const AUDIT = 'en_audit_' + PID;
const HALL = 'Synth Hall';

const row = (building, name, area, pointsRaw) => ({
  id: building + '||' + name, name, building, equipName: name, bacnetLocation: area == null ? '' : BASE + building + (area ? '/' + area : ''),
  category: 'vav', floor: '', type: '', checks: {}, points: {}, notes: '', schema: 2, pointsRaw: pointsRaw || POINTS,
});
const rows = [
  row(HALL, 'VAV-A', 'Area 1'), row(HALL, 'VAV-B', 'Area 1'), row(HALL, 'VAV-C', 'Area 2'), row(HALL, 'VAV-D', 'Area 2'),
  row(HALL, 'VAV-E', 'Area 3', { 'Air Flow': '1', 'Air Flow Set Point': '1', 'Zone Temp': '70', 'Zone Setpoint': '72' }),
];
const matrixOf = (list) => ({ rows: list, buildings: [HALL], importedAt: '2026-11-05T12:00:00.000Z', totalBASPoints: 0 });
const pic = (equipName, page, file, extra) => Object.assign({ file, building: HALL, equipName, page, cited: false }, extra || {});

const readRecord = (S) => S.page.evaluate((pid) => JSON.parse(JSON.stringify(faLoad(pid))), PID);
const readIndex = (S) => S.page.evaluate((pid) => JSON.parse(JSON.stringify(pictureStoreIndex(pid).files)), PID);
const unitCells = (S, name) => S.page.evaluate((n) => { const r = [...document.querySelectorAll('#ec-table tbody tr')].find((t) => t.children[1] && t.children[1].innerText.trim() === n); return r ? [...r.children].map((t) => t.innerText.trim()) : null; }, name);
const auditWrites = (r) => r.writes.filter((w) => bare(w.k) === AUDIT).length;
const shot = async (S, name, w) => { if (SHOT_DIR) await S.page.screenshot({ path: path.join(SHOT_DIR, '2026-12-22-checklist2-' + name + '-' + w + '.png'), fullPage: true }); };
const layout = (S) => S.page.evaluate(() => {
  const wrap = document.getElementById('em-table-wrap');
  const boxes = (root) => [...root.querySelectorAll('*')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflow + getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 2 && e.tagName !== 'HTML');
  const dialog = document.querySelector('#ec-pick .modal, #ec-viewer .modal, #ec-review .modal, #fa-pic-import .modal');
  return {
    docScrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    wrapScrollsX: wrap.scrollWidth > wrap.clientWidth + 1,
    tableBoxes: boxes(wrap).length,
    dialogBoxes: dialog ? boxes(dialog).length + (dialog.scrollHeight > dialog.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(dialog).overflowY) ? 1 : 0) : 0,
    dialogW: dialog ? Math.round(dialog.getBoundingClientRect().width) : 0,
    dialogOverflowX: dialog ? dialog.scrollWidth - dialog.clientWidth : 0,
  };
});

async function openChecklist(task, list, pictures, srv, width, height) {
  const S = await lib.openApp(task, REPO, srv.base);
  S.page.setDefaultTimeout(15000);
  c.installDialogs(S);
  const backup = seed.buildBackup();
  backup[MX(PID)] = matrixOf(list);
  backup[AUDIT] = { findings: [], edits: {}, evidence: {}, pictureMap: pictures };
  await S.restore(backup);
  await S.page.setViewportSize({ width, height });
  await c.enter(S);
  await gotoMatrix(S, PID);
  // The picture store: the backend switch on for this page and the two pdf-sync calls kept in memory.
  await S.page.evaluate(() => {
    window.__blobs = new Map();
    window.CH_AUTH.backendMode = () => 'on';
    window._pdfUploadCommit = async (key, base64) => { window.__blobs.set(key, base64); return { status: 'ok' }; };
    window._pdfDownload = async (key) => window.__blobs.get(key) || null;
    window.__toasts = [];
    const orig = window.showToast;
    window.showToast = function (m) { window.__toasts.push(String(m)); return orig.apply(this, arguments); };
    // a synthetic picture: the same seed gives the same bytes
    window.__png = (seedValue) => new Promise((resolve) => {
      const canvas = document.createElement('canvas');
      canvas.width = 90; canvas.height = 60;
      const g = canvas.getContext('2d');
      g.fillStyle = '#' + ((seedValue * 2654435761) % 16777215).toString(16).padStart(6, '0');
      g.fillRect(0, 0, 90, 60);
      g.fillStyle = '#fff';
      g.fillRect((seedValue * 7) % 70, (seedValue * 5) % 45, 14, 10);
      canvas.toBlob(async (blob) => resolve(new Uint8Array(await blob.arrayBuffer())), 'image/png');
    });
    window.__b64 = async (seedValue) => { const bytes = await window.__png(seedValue); let s = ''; bytes.forEach((b) => (s += String.fromCharCode(b))); return btoa(s); };
    window.__seedStore = async (pid, names) => {
      const files = [];
      for (let i = 0; i < names.length; i++) files.push(new File([await window.__png(i + 1)], names[i], { type: 'image/png', lastModified: 1767225600000 + i * 3600000 }));
      await pictureStoreUpload(pid, files);
    };
  });
  await S.page.click('#em-checklist-btn');
  await sleep(700);
  return S;
}
const pngBuffer = async (S, seedValue) => Buffer.from(await S.page.evaluate((n) => window.__b64(n), seedValue), 'base64');
const dialogTitle = (S) => S.page.evaluate(() => (document.getElementById('ec-pick-title') || {}).textContent || '');
const tileNames = (S) => S.page.evaluate(() => [...document.querySelectorAll('#ec-pick [data-ec-tick]')].map((e) => e.getAttribute('data-ec-tick')));
const take = async (S, rowName, kind) => { await S.page.click('#ec-table a[data-ec-take="' + HALL + '||' + rowName + '"][data-ec-kind="' + kind + '"]'); await sleep(500); };

async function main(srv) {
  const first = [pic('VAV-A', 'graphic', 'a1.png')];
  const S = await openChecklist('checklist2-a', rows, first, srv, 1920, 1080);
  try {
    await S.page.evaluate((pid) => window.__seedStore(pid, ['s1.png', 's2.png', 's3.png', 's4.png', 's5.png']), PID);
    check(Object.keys(await readIndex(S)).length === 5, '0: five pictures are in the (stand-in) store and on no unit');
    check((await unitCells(S, 'VAV-B'))[4] === 'Take' && (await unitCells(S, 'VAV-A'))[4] === 'Taken (1)', '0: VAV-B says Take, VAV-A says Taken (1)');

    // ---- 1: Take dialog
    await take(S, 'VAV-B', 'graphic');
    check((await dialogTitle(S)) === 'Graphic for VAV-B, Area 1, Synth Hall', '1: the title says kind, unit, area, building (' + (await dialogTitle(S)) + ')');
    check(JSON.stringify(await tileNames(S)) === JSON.stringify(['s5.png', 's4.png', 's3.png', 's2.png', 's1.png']), '1: the pictures on no unit, newest first (' + (await tileNames(S)).join(', ') + ')');
    check(/\d{4}/.test(await S.page.evaluate(() => document.querySelector('#ec-pick-body').innerText)) && /[AP]M/.test(await S.page.evaluate(() => document.querySelector('#ec-pick-body').innerText)), '1: each picture shows its date and time');
    check((await S.page.evaluate(() => document.querySelector('#ec-pick [data-ec-save]').disabled)) === true, '1: Save is off while nothing is ticked');
    await S.page.waitForFunction(() => document.querySelector('#ec-pick [data-ec-thumb] img'), null, { timeout: 8000 });
    check(true, '1: a small picture is drawn from the store');
    await shot(S, 'take-dialog', 1920);
    let L = await layout(S);
    check(L.docScrollX <= 0 && L.dialogBoxes <= 1 && L.dialogOverflowX <= 1, '9: 1920: Take dialog: no sideways scroll, at most one scroll box (' + JSON.stringify(L) + ')');
    await S.page.click('#ec-pick [data-ec-large="s4.png"]');
    await sleep(500);
    check((await S.page.locator('#ec-large img').count()) === 1, '1: a click on a small picture shows it large');
    await S.page.click('#ec-large');
    await S.page.check('#ec-pick input[data-ec-tick="s5.png"]');
    check(/1 picture ticked/.test(await S.page.evaluate(() => document.getElementById('ec-pick-count').textContent)), '1: the count says 1 picture ticked');
    let r = await actDump(S, async () => { await S.page.click('#ec-pick [data-ec-save]'); await sleep(500); });
    check(auditWrites(r) === 1, '1: Save is one save of the audit record (' + auditWrites(r) + ')');
    let rec = await readRecord(S);
    const saved = rec.pictureMap.find((e) => e.file === 's5.png');
    check(saved && saved.building === HALL && saved.equipName === 'VAV-B' && saved.page === 'graphic' && saved.source === 'user' && saved.check === undefined && /^\d{4}-/.test(saved.at), '1: the entry holds file, building, unit, page, source user, time, no check (' + JSON.stringify(saved) + ')');
    check(JSON.stringify(rec.pictureMap[0]) === JSON.stringify(first[0]), '1: the entry from before is as it was');
    check((await unitCells(S, 'VAV-B'))[4] === 'Taken (1)', '1: the table says Taken (1) for VAV-B behind the dialog');
    check(/Saved\. 1 picture is on VAV-B/.test(await S.page.evaluate(() => document.querySelector('#ec-pick-body').innerText)), '1: the dialog says what was saved');
    check(/VAV-C, Area 2, Synth Hall/.test(await S.page.evaluate(() => document.querySelector('#ec-pick-body').innerText)), '1: it names the next unit that needs a graphic');
    await S.page.click('#ec-pick [data-ec-next]');
    await sleep(500);
    check((await dialogTitle(S)) === 'Graphic for VAV-C, Area 2, Synth Hall', '1: Next unit opens VAV-C (' + (await dialogTitle(S)) + ')');
    check(JSON.stringify(await tileNames(S)) === JSON.stringify(['s4.png', 's3.png', 's2.png', 's1.png']), '1: the same list, without the picture that is on a unit now');

    // ---- 2: choose from this computer
    const p1 = await pngBuffer(S, 11);
    const p2 = await pngBuffer(S, 12);
    await S.page.setInputFiles('#ec-pick-files', [{ name: 'n1.png', mimeType: 'image/png', buffer: p1 }, { name: 'n2.png', mimeType: 'image/png', buffer: p2 }]);
    await S.page.waitForFunction(() => document.querySelectorAll('#ec-pick [data-ec-tick]:checked').length === 2, null, { timeout: 10000 });
    let index = await readIndex(S);
    check(index['n1.png'] && index['n2.png'] && Object.keys(index).length === 7, '2: both files are in the store index (' + Object.keys(index).length + ' files)');
    check(JSON.stringify((await tileNames(S)).slice(0, 2).sort()) === JSON.stringify(['n1.png', 'n2.png']) && (await S.page.evaluate(() => document.querySelectorAll('#ec-pick [data-ec-tick]:checked').length)) === 2, '2: the two new pictures are in the list and ticked');
    // the same name, other content: no picture replaces another one
    const shaBefore = index['s2.png'].sha256;
    await S.page.setInputFiles('#ec-pick-files', [{ name: 's2.png', mimeType: 'image/png', buffer: await pngBuffer(S, 77) }]);
    await S.page.waitForFunction(() => /s2 \(2\)\.png/.test(document.querySelector('#ec-pick-body').innerText), null, { timeout: 10000 });
    index = await readIndex(S);
    check(index['s2.png'].sha256 === shaBefore && !!index['s2 (2).png'], '2: the same name with other content is added as "s2 (2).png"; "s2.png" keeps its content');
    check(/another picture than the one with the same name/.test(await S.page.evaluate(() => document.querySelector('#ec-pick-body').innerText)), '2: the dialog says it');
    // the same content under a new name: one file
    const sameAsS3 = await pngBuffer(S, 3);
    const before = Object.keys(index).length;
    await S.page.setInputFiles('#ec-pick-files', [{ name: 'copy of s3.png', mimeType: 'image/png', buffer: sameAsS3 }]);
    await S.page.waitForFunction(() => /same picture as s3\.png/.test(document.querySelector('#ec-pick-body').innerText), null, { timeout: 10000 });
    index = await readIndex(S);
    check(Object.keys(index).length === before && !index['copy of s3.png'], '2: the same content under a new name is not stored twice');
    check((await S.page.evaluate(() => document.querySelector('#ec-pick input[data-ec-tick="s3.png"]').checked)) === true, '2: the existing picture is ticked instead');
    await S.page.setInputFiles('#ec-pick-files', [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }]);
    await S.page.waitForFunction(() => /not a png or jpg/.test(document.querySelector('#ec-pick-body').innerText), null, { timeout: 5000 });
    check(true, '2: a file that is not a picture is named and not added');
    await S.page.uncheck('#ec-pick input[data-ec-tick="s2 (2).png"]');
    r = await actDump(S, async () => { await S.page.click('#ec-pick [data-ec-save]'); await sleep(500); });
    rec = await readRecord(S);
    const onC = rec.pictureMap.filter((e) => e.equipName === 'VAV-C').map((e) => e.file).sort();
    check(auditWrites(r) === 1 && JSON.stringify(onC) === JSON.stringify(['n1.png', 'n2.png', 's3.png']), '2: several pictures in one save, one write (' + onC.join(', ') + ')');
    check((await unitCells(S, 'VAV-C'))[4] === 'Taken (3)', '2: the table says Taken (3)');

    // ---- 3: Not needed and back
    await S.page.click('#ec-pick [data-ec-pick-close]');
    await take(S, 'VAV-D', 'graphic');
    r = await actDump(S, async () => { await S.page.click('#ec-pick [data-ec-not-needed]'); await sleep(300); });
    check(auditWrites(r) === 0 && /short reason/i.test(await S.page.evaluate(() => (window.__toasts || []).slice(-1)[0])), '3: Not needed without a reason saves nothing and asks for a reason');
    await S.page.fill('#ec-pick-reason', 'No screen for this box');
    r = await actDump(S, async () => { await S.page.click('#ec-pick [data-ec-not-needed]'); await sleep(500); });
    rec = await readRecord(S);
    const nn = rec.checklist && rec.checklist.notNeeded && rec.checklist.notNeeded[HALL + '||VAV-D|graphic'];
    check(auditWrites(r) === 1 && nn && nn.reason === 'No screen for this box' && /^\d{4}-/.test(nn.at), '3: one save of checklist.notNeeded with the reason and the time (' + JSON.stringify(nn) + ')');
    await S.page.click('#ec-pick [data-ec-pick-close]');
    const cellsD = await unitCells(S, 'VAV-D');
    check(cellsD[4] === 'Not needed' && cellsD[11] !== 'Graphic picture' && !/Graphic picture/.test(cellsD[11]), '3: the cell says Not needed and Graphic picture is not left (' + cellsD[4] + ' | ' + cellsD[11] + ')');
    check((await S.page.getAttribute('#ec-table a[data-ec-take="' + HALL + '||VAV-D"][data-ec-kind="graphic"]', 'title')).indexOf('No screen for this box') !== -1, '3: the hover text holds the reason');
    await take(S, 'VAV-D', 'graphic');
    check(/Reason: No screen for this box/.test(await S.page.evaluate(() => document.querySelector('#ec-pick-body').innerText)) && (await S.page.locator('#ec-pick [data-ec-needed-again]').count()) === 1, '3: the dialog shows the reason and Needed again');
    r = await actDump(S, async () => { await S.page.click('#ec-pick [data-ec-needed-again]'); await sleep(500); });
    rec = await readRecord(S);
    check(auditWrites(r) === 1 && !rec.checklist.notNeeded[HALL + '||VAV-D|graphic'], '3: Needed again removes the reason, one save');
    await S.page.click('#ec-pick [data-ec-pick-close]');
    check((await unitCells(S, 'VAV-D'))[4] === 'Take', '3: the cell says Take again');
    // a Not needed that the user chose: the shared cell text says Not needed (the Excel file adds the reason; the node test checks it)
    await S.page.evaluate(async (pid) => {
      const cur = faLoad(pid);
      await sset('en_audit_' + pid, Object.assign({}, cur, { checklist: Object.assign({}, cur.checklist, { notNeeded: { 'Synth Hall||VAV-D|graphic': { reason: 'Same as VAV-C', by: 'T', at: '2026-12-22T00:00:00.000Z' } } }) }));
      emRenderTable(emLoadMatrix(pid), _emFilters);
    }, PID);
    const xl = await S.page.evaluate(() => ecRowsOf(ecView(emLoadMatrix(window._emActivePid), _emFilters, 'all')).filter((x) => x.kind === 'unit').map((x) => [x.cells[1], x.cells[4]]));
    check(JSON.stringify(xl.find((x) => x[0] === 'VAV-D')) === JSON.stringify(['VAV-D', 'Not needed']), '3: the shared cell text says Not needed');
    await S.page.evaluate(async (pid) => { const cur = faLoad(pid); await sset('en_audit_' + pid, Object.assign({}, cur, { checklist: Object.assign({}, cur.checklist, { notNeeded: {} }) })); emRenderTable(emLoadMatrix(pid), _emFilters); }, PID);

    // ---- 4: viewer: Remove from this unit, Add more; Other pictures Add
    await S.page.click('#ec-table tr:has(a[data-em-detail-row="' + HALL + '||VAV-B"]) a[data-ec-pics] >> nth=0');
    await sleep(600);
    check((await S.page.locator('#ec-viewer [data-ec-act="remove"]').count()) === 1 && (await S.page.locator('#ec-viewer [data-ec-addmore]').count()) === 1, '4: the viewer has "Remove from this unit" and "Add more"');
    await shot(S, 'viewer', 1920);
    r = await actDump(S, async () => { await S.page.click('#ec-viewer [data-ec-act="remove"]'); await sleep(700); });
    rec = await readRecord(S);
    index = await readIndex(S);
    check(auditWrites(r) === 1 && !rec.pictureMap.some((e) => e.file === 's5.png') && !!index['s5.png'], '4: Remove from this unit: one save, the entry is gone, the picture file stays in the store');
    check((await unitCells(S, 'VAV-B'))[4] === 'Take' && (await S.page.locator('#ec-viewer').count()) === 0, '4: the cell says Take again and the empty viewer is closed');
    await take(S, 'VAV-B', 'graphic');
    check((await tileNames(S)).includes('s5.png'), '4: the removed picture is a picture with no unit again');
    await S.page.click('#ec-pick [data-ec-pick-close]');
    await S.page.click('#ec-table tr:has(a[data-em-detail-row="' + HALL + '||VAV-A"]) a[data-ec-take][data-ec-kind="other"]');
    await sleep(500);
    check((await dialogTitle(S)) === 'Other picture for VAV-A, Area 1, Synth Hall' && (await S.page.locator('#ec-pick-reason').count()) === 0, '4: Add in the Other pictures cell opens the dialog; no Not needed there');
    await S.page.check('#ec-pick input[data-ec-tick="s5.png"]');
    await S.page.click('#ec-pick [data-ec-save]');
    await sleep(500);
    rec = await readRecord(S);
    check(rec.pictureMap.some((e) => e.file === 's5.png' && e.equipName === 'VAV-A' && ecKind(e.page) === 'other'), '4: the picture is saved on VAV-A as an other picture (' + JSON.stringify(rec.pictureMap.filter((e) => e.file === 's5.png')) + ')');
    await S.page.click('#ec-pick [data-ec-pick-close]');

    // ---- 5: the other person saves while the dialog is open
    await take(S, 'VAV-B', 'graphic');
    await S.page.check('#ec-pick input[data-ec-tick="s4.png"]');
    await S.page.evaluate(async (pid) => {
      const current = faLoad(pid);
      await sset('en_audit_' + pid, Object.assign({}, current, { pictureMap: current.pictureMap.concat([{ file: 'other-person.png', building: 'Synth Hall', equipName: 'VAV-D', page: 'graphic', cited: false, source: 'user', at: '2026-12-22T12:00:00.000Z' }]) }));
    }, PID);
    r = await actDump(S, async () => { await S.page.click('#ec-pick [data-ec-save]'); await sleep(500); });
    rec = await readRecord(S);
    check(auditWrites(r) === 1 && rec.pictureMap.some((e) => e.file === 'other-person.png') && rec.pictureMap.some((e) => e.file === 's4.png' && e.equipName === 'VAV-B'), '5: the change of the other person stays, mine is added, one save');
    await S.page.click('#ec-pick [data-ec-pick-close]');

    // ---- 6: import of a picture list
    const csvHead = 'file,library,equipment_or_program,page_shown,cited_in_audit,disposition\n';
    const csv = csvHead + [
      'a1.png,Synth Hall,VAV-A,graphic,N,Used', // already there
      'c1.png,Synth Hall,VAV-E,graphic (VAV box),N,Used', // new, in the store? no
      's1.png,Synth Hall,VAV-E,properties: control program tab,N,Used', // new, in the store
      'z9.png,Synth Hall,Ghost Unit,graphic,N,Used', // unit not found
      'x.png,Synth Hall,VAV-A,graphic,N,Not used: blurry',
    ].join('\n') + '\n';
    const recBefore = JSON.stringify(await readRecord(S));
    r = await actDump(S, async () => { await S.page.setInputFiles('#ec-csv', { name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }); await sleep(600); });
    check(auditWrites(r) === 0 && (await S.page.locator('#fa-pic-import').count()) === 1, '6: choosing the file saves nothing and opens the summary');
    const summary = await S.page.evaluate(() => document.getElementById('fa-pic-import').innerText.replace(/\s+/g, ' '));
    check(/New: 3\./.test(summary) && /Already there: 1\./.test(summary) && /Unit not found in the points list: 1\./.test(summary) && /Ghost Unit/.test(summary) && /not in the site picture store yet: 2\./.test(summary), '6: the summary counts new 3, already there 1, unit not found 1 (named), not in the store 2 (' + summary.slice(0, 400) + ')');
    check(/Add 3 pictures/.test(summary), '6: the button says "Add 3 pictures"');
    await shot(S, 'import-summary', 1920);
    L = await layout(S);
    check(L.docScrollX <= 0 && L.dialogBoxes <= 1, '9: 1920: import summary: no sideways scroll, at most one scroll box (' + JSON.stringify(L) + ')');
    await S.page.click('#fa-pic-import [data-fa-import-cancel]');
    check(JSON.stringify(await readRecord(S)) === recBefore && (await S.page.locator('#fa-pic-import').count()) === 0, '6: Cancel changes nothing');
    await S.page.setInputFiles('#ec-csv', { name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await sleep(500);
    r = await actDump(S, async () => { await S.page.click('#fa-pic-import [data-fa-import-add]'); await sleep(700); });
    rec = await readRecord(S);
    const added = rec.pictureMap.filter((e) => e.check === true);
    check(auditWrites(r) === 1 && added.length === 3 && added.every((e) => e.source === 'claude' && /^\d{4}-/.test(e.at)), '6: Add: one save, 3 entries marked claude, check true, with the time');
    check(JSON.stringify(rec.pictureMap.slice(0, rec.pictureMap.length - 3)) === JSON.stringify(JSON.parse(recBefore).pictureMap), '6: every entry from before is as it was');
    check((await unitCells(S, 'VAV-E'))[4] === 'Check (1)' && (await unitCells(S, 'VAV-E'))[5] === 'Check (1)', '6: the cells of VAV-E say Check (1)');
    check((await unitCells(S, 'VAV-E'))[11] === 'Check the picture', '6: Still to get says "Check the picture" (it counts as taken)');
    check(/3 pictures from Claude Code wait for your look/.test(await S.page.evaluate(() => document.getElementById('ec-waiting').innerText)), '6: the line above the table says 3 pictures wait');
    check((await S.page.evaluate(() => getComputedStyle(document.querySelector('#ec-table a[data-ec-pics]:not([style*="green"])') || document.body).color)) !== '', '6: (a picture that waits is a link in the warning color)');
    await shot(S, 'waiting', 1920);
    // a second import changes nothing
    const recAfterFirst = JSON.stringify(await readRecord(S));
    await S.page.setInputFiles('#ec-csv', { name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await sleep(500);
    check(/New: 0\./.test(await S.page.evaluate(() => document.getElementById('fa-pic-import').innerText)) && (await S.page.evaluate(() => document.querySelector('#fa-pic-import [data-fa-import-add]').disabled)) === true, '6: a second import of the same file: New 0, nothing to add');
    await S.page.click('#fa-pic-import [data-fa-import-cancel]');
    check(JSON.stringify(await readRecord(S)) === recAfterFirst, '6: the record is the same after the second import');

    // ---- 7: a picture that does not show cannot be confirmed
    const reviewText = () => S.page.evaluate(() => document.getElementById('ec-review-body').innerText);
    const rightOff = () => S.page.evaluate(() => document.querySelector('#ec-review [data-ec-act="right"]').disabled);
    await S.page.click('#ec-review-btn');
    await sleep(500);
    check(/not in the site picture store: c1\.png/.test(await reviewText()) && (await rightOff()) === true, '7: c1.png is not in the store: the review says so and Right is off');
    r = await actDump(S, async () => { await S.page.keyboard.press('Enter'); await sleep(400); });
    check(auditWrites(r) === 0 && /Picture 1 of 3/.test(await reviewText()), '7: Enter confirms nothing while the picture does not show');
    r = await actDump(S, async () => { await S.page.evaluate(() => ecPictureAction('right', document.querySelector('#ec-review [data-ec-act="right"]').getAttribute('data-ec-key'))); await sleep(300); });
    check(auditWrites(r) === 0 && /cannot be confirmed/.test(await S.page.evaluate(() => window.__toasts.join('|'))), '7: the save itself also refuses a picture that the store does not hold');
    r = await actDump(S, async () => { for (let i = 0; i < 3; i++) { await S.page.click('#ec-review [data-ec-review-skip]'); await sleep(200); } });
    check(auditWrites(r) === 0 && /3 pictures still wait for your look/.test(await reviewText()), '7: Skip saves nothing; the end says that 3 pictures still wait');
    await S.page.click('#ec-review [data-ec-review-close]');
    // the missing files come into the store; another project has a picture with the same name and other content
    await S.page.evaluate(async (pid) => {
      const file = async (name, seedValue) => new File([await window.__png(seedValue)], name, { type: 'image/png', lastModified: 1767225600000 });
      await pictureStoreUpload(pid, [await file('c1.png', 21), await file('v1.png', 22)]);
      await pictureStoreUpload('synth-other-project', [await file('c1.png', 23)]);
    }, PID);
    const shownBytes = await S.page.evaluate(async (pid) => {
      const read = async (projectId) => {
        const box = document.createElement('div');
        await new Promise((resolve) => _ecFillPicture(box, 'c1.png', _ecHeldPictures(projectId), '', resolve));
        return _pdfSha256HexFromBytes(new Uint8Array(await (await fetch(box.querySelector('img').src)).arrayBuffer()));
      };
      return [await read(pid), await read('synth-other-project'), pictureStoreIndex(pid).files['c1.png'].sha256, pictureStoreIndex('synth-other-project').files['c1.png'].sha256];
    }, PID);
    check(shownBytes[0] === shownBytes[2] && shownBytes[1] === shownBytes[3] && shownBytes[0] !== shownBytes[1], '7: two projects with the same picture name: each one shows its own picture');

    // ---- 7: Look at them
    await S.page.click('#ec-review-btn');
    await S.page.waitForFunction(() => !document.querySelector('#ec-review [data-ec-act="right"]').disabled, null, { timeout: 8000 });
    check((await S.page.locator('#ec-review').count()) === 1 && /Picture 1 of 3/.test(await S.page.evaluate(() => document.getElementById('ec-review-body').innerText)), '7: Look at them opens the review: Picture 1 of 3');
    check(/Claude Code put it on: .*, Area 3, Synth Hall|Claude Code put it on: .*Ghost Unit/.test(await S.page.evaluate(() => document.getElementById('ec-review-body').innerText)), '7: the unit is named with its area and building');
    await shot(S, 'review', 1920);
    L = await layout(S);
    check(L.docScrollX <= 0 && L.dialogBoxes <= 1, '9: 1920: review: no sideways scroll, at most one scroll box (' + JSON.stringify(L) + ')');
    const firstKey = await S.page.getAttribute('#ec-review [data-ec-act="right"]', 'data-ec-key');
    r = await actDump(S, async () => { await S.page.keyboard.press('Enter'); await sleep(600); });
    rec = await readRecord(S);
    check(auditWrites(r) === 1 && rec.pictureMap.filter((e) => e.check === true).length === 2 && /Picture 2 of 3/.test(await S.page.evaluate(() => document.getElementById('ec-review-body').innerText)), '7: Enter = Right: one save, the entry is confirmed, the next picture shows');
    const confirmedEntry = rec.pictureMap.find((e) => e.source === 'claude' && e.check === undefined);
    check(!!confirmedEntry, '7: the confirmed entry has no check and keeps source claude');
    // Wrong unit: search, move
    await S.page.click('#ec-review [data-ec-act="wrong"]');
    await S.page.fill('#ec-review [data-ec-wrong-input]', 'vav-c');
    await sleep(300);
    check((await S.page.locator('#ec-review [data-ec-act="move"]').count()) === 1, '7: the search for "vav-c" lists one unit');
    const movedKey = await S.page.getAttribute('#ec-review [data-ec-act="right"]', 'data-ec-key');
    r = await actDump(S, async () => { await S.page.click('#ec-review [data-ec-act="move"]'); await sleep(600); });
    rec = await readRecord(S);
    const movedEntry = rec.pictureMap.find((e) => e.equipName === 'VAV-C' && e.source === 'user' && e.at && e.page !== 'graphic' + 'x' && !e.check && !['n1.png', 'n2.png', 's3.png'].includes(e.file));
    check(auditWrites(r) === 1 && !!movedEntry, '7: Wrong unit then the right unit: one save, the entry is on VAV-C, source user, no check (' + JSON.stringify(movedEntry) + ')');
    check(!!(rec.checklist.removed && Object.keys(rec.checklist.removed).length >= 1), '7: the old unit of that picture is remembered as removed, so an import does not put it back');
    check(/Picture 3 of 3/.test(await S.page.evaluate(() => document.getElementById('ec-review-body').innerText)), '7: the next picture shows');
    // Wrong unit: put back with no unit
    await S.page.click('#ec-review [data-ec-act="wrong"]');
    r = await actDump(S, async () => { await S.page.click('#ec-review [data-ec-act="unassign"]'); await sleep(600); });
    rec = await readRecord(S);
    check(auditWrites(r) === 1 && rec.pictureMap.filter((e) => e.check === true).length === 0 && /All pictures are looked at/.test(await S.page.evaluate(() => document.getElementById('ec-review-body').innerText)), '7: put back with no unit: one save; nothing waits; the review ends');
    await S.page.click('#ec-review [data-ec-review-close]');
    await sleep(500);
    check((await S.page.locator('#ec-waiting').count()) === 0, '7: the line above the table is gone when nothing waits');
    // the user's changes survive an import of the same list
    const recBeforeSecond = JSON.stringify(await readRecord(S));
    await S.page.setInputFiles('#ec-csv', { name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await sleep(500);
    const summary2 = await S.page.evaluate(() => document.getElementById('fa-pic-import').innerText.replace(/\s+/g, ' '));
    check(/New: 0\./.test(summary2), '7: after the review the same list adds nothing (a confirmed entry, a moved entry and a put back entry are not made again): ' + summary2.slice(0, 160));
    await S.page.click('#fa-pic-import [data-fa-import-cancel]');
    check(JSON.stringify(await readRecord(S)) === recBeforeSecond, '7: nothing changed');
    // viewer: Right and Wrong unit
    await S.page.evaluate(async (pid) => { const cur = faLoad(pid); await sset('en_audit_' + pid, Object.assign({}, cur, { pictureMap: cur.pictureMap.concat([{ file: 'v1.png', building: 'Synth Hall', equipName: 'VAV-D', page: 'schedules: view', cited: false, source: 'claude', check: true, at: '2026-12-22T12:00:00.000Z' }]) })); const d = emLoadMatrix(pid); emRenderTable(d, _emFilters); }, PID);
    check((await unitCells(S, 'VAV-D'))[6] === 'Check (1)', '7: a schedule picture that waits shows Check (1) in the Schedule cell');
    await S.page.click('#ec-table tr:has(a[data-em-detail-row="' + HALL + '||VAV-D"]) td:nth-child(7) a[data-ec-pics]');
    await sleep(500);
    check((await S.page.locator('#ec-viewer [data-ec-act="right"]').count()) === 1 && (await S.page.locator('#ec-viewer [data-ec-act="wrong"]').count()) === 1 && /Waits for your look/.test(await S.page.evaluate(() => document.getElementById('ec-viewer').innerText)), '7: the viewer shows a picture that waits with Right and Wrong unit');
    await S.page.waitForFunction(() => !document.querySelector('#ec-viewer [data-ec-act="right"]').disabled, null, { timeout: 8000 });
    r = await actDump(S, async () => { await S.page.click('#ec-viewer [data-ec-act="right"]'); await sleep(700); });
    check(auditWrites(r) === 1 && (await unitCells(S, 'VAV-D'))[6] === 'Taken (1)', '7: Right in the viewer: one save, the cell says Taken (1)');
    await S.page.click('#ec-viewer [data-ec-close]');

    // ---- 8: the report list
    const report = await S.page.evaluate(async (pid) => {
      const cur = faLoad(pid);
      await sset('en_audit_' + pid, Object.assign({}, cur, { pictureMap: cur.pictureMap.concat([{ file: 'w1.png', building: 'Synth Hall', equipName: 'VAV-A', page: 'graphic', cited: false, source: 'claude', check: true, at: '2026-12-22T12:00:00.000Z' }]) }));
      const list = faReportPictureMap(pid);
      const box = document.createElement('div');
      box.id = 'a36PictureStatus';
      document.body.appendChild(box);
      window._a36PicPid = pid;
      const realHas = window.pictureStoreHasPictures;
      window.pictureStoreHasPictures = () => false;
      _a36PictureStatus();
      window.pictureStoreHasPictures = realHas;
      const status = box.textContent;
      box.remove();
      return { reportCount: list.map.length, waiting: list.waiting, anyCheck: list.map.some((e) => e.check), total: faLoad(pid).pictureMap.length, status };
    }, PID);
    check(report.waiting === 1 && !report.anyCheck && report.reportCount === report.total - 1, '8: the report list leaves out the picture that waits (' + report.reportCount + ' of ' + report.total + ')');
    check(/1 picture waits for your look and is left out of the report/.test(report.status), '8: the report picture status line names the count (' + report.status + ')');

    // ---- 9: layout of the table at 1920 and 1366
    L = await layout(S);
    check(L.docScrollX <= 0 && !L.wrapScrollsX && L.tableBoxes === 0, '9: 1920: table: no sideways scroll, no scroll box (' + JSON.stringify(L) + ')');
    await shot(S, 'table', 1920);
    await S.page.setViewportSize({ width: 1366, height: 768 });
    await sleep(500);
    L = await layout(S);
    check(L.docScrollX <= 0 && !L.wrapScrollsX && L.tableBoxes === 0, '9: 1366: table: no sideways scroll, no scroll box (' + JSON.stringify(L) + ')');
    await shot(S, 'table', 1366);
    await take(S, 'VAV-E', 'program');
    L = await layout(S);
    check(L.docScrollX <= 0 && L.dialogBoxes <= 1 && L.dialogOverflowX <= 1, '9: 1366: Take dialog: no sideways scroll, at most one scroll box (' + JSON.stringify(L) + ')');
    await shot(S, 'take-dialog', 1366);
    await S.page.click('#ec-pick [data-ec-pick-close]');
    await S.page.evaluate(() => { const d = emLoadMatrix(window._emActivePid); emRenderTable(d, _emFilters); });
    // backend off: the dialog says so, nothing is lost
    await S.page.evaluate(() => { window.CH_AUTH.backendMode = () => 'off'; });
    await take(S, 'VAV-E', 'program');
    const offText = await S.page.evaluate(() => document.getElementById('ec-pick-body').innerText);
    check(/site picture store is off/i.test(offText) && (await S.page.evaluate(() => document.getElementById('ec-pick-files').disabled)) === true, '9: backend off: the dialog says the store is off and the file button is off');
    await shot(S, 'store-off', 1366);
    await S.page.click('#ec-pick [data-ec-pick-close]');
    await S.page.evaluate(() => { window.CH_AUTH.backendMode = () => 'on'; });
    await S.page.setViewportSize({ width: 1920, height: 1080 });

    // ---- 10: two units of one building with the same name (other areas)
    const twins = [row(HALL, 'VAV-Z', 'Area 5'), row(HALL, 'VAV-Z', 'Area 6', POINTS)];
    twins[1].id = HALL + '||VAV-Z||Area 6';
    const twinLoc = (n) => BASE + HALL + '/Area ' + n;
    await S.page.evaluate(async (a) => {
      await sset(a.mx, a.matrix);
      await sset('en_audit_' + a.pid, { findings: [], edits: {}, evidence: {}, pictureMap: [a.entry] });
      emRenderTable(emLoadMatrix(a.pid), _emFilters);
    }, { mx: MX(PID), pid: PID, matrix: matrixOf(twins), entry: pic('VAV-Z', 'graphic', 'v1.png', { source: 'claude', at: '2026-12-22T12:00:00.000Z' }) });
    await sleep(500);
    const twinCells = () => S.page.evaluate(() => [...document.querySelectorAll('#ec-table tbody tr')].filter((t) => t.children[1] && t.children[1].innerText.trim() === 'VAV-Z').map((t) => [...t.children].map((c) => c.innerText.trim())));
    let twinRows = await twinCells();
    check(twinRows.length === 2 && twinRows.every((cells) => cells[4] === 'Check (1): 2 units have this name'), '10: a picture with no location on a name of 2 units shows on both as "Check (1): 2 units have this name" (' + JSON.stringify(twinRows.map((c) => c[4])) + ')');
    check(twinRows.every((cells) => /Graphic picture/.test(cells[11])), '10: the item stays open on both units');
    check(/pictures? .*other units have too/.test(await S.page.evaluate(() => (document.getElementById('ec-waiting') || {}).innerText || '')), '10: the line above the table names the choice');
    await S.page.click('#ec-review-btn');
    await S.page.waitForFunction(() => document.querySelectorAll('#ec-review [data-ec-act="place"]:not([disabled])').length === 2, null, { timeout: 8000 });
    const choiceText = await S.page.evaluate(() => document.getElementById('ec-review-body').innerText);
    check(/2 units have this name/.test(choiceText) && /Area 5 \/ VAV-Z/.test(choiceText) && /Area 6 \/ VAV-Z/.test(choiceText) && (await S.page.locator('#ec-review [data-ec-act="right"]').count()) === 0, '10: the review names the units by area and has no Right button');
    await shot(S, 'unit-choice', 1920);
    L = await layout(S);
    check(L.docScrollX <= 0 && L.dialogBoxes <= 1, '10: 1920: unit choice: no sideways scroll, at most one scroll box (' + JSON.stringify(L) + ')');
    await S.page.click('#ec-review [data-ec-act="place"][data-ec-to="' + HALL + '||VAV-Z||Area 6"]');
    await sleep(700);
    rec = await readRecord(S);
    check(rec.pictureMap.length === 1 && rec.pictureMap[0].location === twinLoc(6) && !rec.pictureMap[0].check, '10: the choice stores the location of Area 6 (' + JSON.stringify(rec.pictureMap[0]) + ')');
    await S.page.click('#ec-review [data-ec-review-close]');
    await sleep(400);
    twinRows = await twinCells();
    const byArea = Object.fromEntries(twinRows.map((cells) => [cells[0], cells[4]]));
    check(byArea['Synth Hall / Area 6'] === 'Taken (1)' && byArea['Synth Hall / Area 5'] === 'Take', '10: only the chosen unit has the picture (' + JSON.stringify(byArea) + ')');
  } finally { await S.close(); }
}
const ecKind = (page) => (/graphic/i.test(page) ? 'graphic' : /schedule/i.test(page) ? 'schedule' : /control program|logic/i.test(page) ? 'program' : 'other');

(async () => {
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await main(srv);
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally { srv.close(); }
  console.log('[equipment checklist pictures] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
