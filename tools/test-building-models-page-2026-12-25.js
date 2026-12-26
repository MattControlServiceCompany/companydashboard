// tools/test-building-models-page-2026-12-25.js - the window "Building models" on the real page (app/building-model.js, backlog 9e86fb1a). Headless Chromium,
// the real site files, SYNTHETIC data. The shared file store is a list in this program (tools/section-s9-common.js installFileStore).
//   1 the button and the empty window   2 a user who is not signed in   3 what is refused   4 a model is added: one file, one save for all users
//   5 the model opens and runs, with no access to the site   6 no sideways scroll at 1920, 1366 and 963
//   7 ANOTHER user on ANOTHER computer opens the same model   8 Remove asks first, on top of the window
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-building-models-page-2026-12-25.js
'use strict';
const path = require('path');
const c = require('./section-s9-common.js');
const { lib, seed, sleep, PID, gotoMatrix, actDump } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const { st, check } = c.makeChecker();
const SHOTS = process.env.CH_SHOTS || ''; // a folder for the pictures of the look; no pictures when it is not set
const KEY = 'en_building_models_' + PID;
const BOX = '#building-models-dialog';
const PAGE = '#building-model-page';
const store = { files: new Map(), puts: [], failAfter: Infinity };
// The page of a model: its script draws a text and tries to read the site that holds the frame.
const MODEL = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Test model, version 1</title></head><body><p id="drawn">empty</p><p id="reach">empty</p><script>' +
  "document.getElementById('drawn').textContent='77 zones';try{document.getElementById('reach').textContent='read '+parent.document.title}catch(error){document.getElementById('reach').textContent='closed'}" +
  '</scr' + 'ipt></body></html>';
const fileOf = (name, text) => ({ name, mimeType: 'text/html', buffer: Buffer.from(text) });
const rows = (S) => S.page.evaluate((box) => [...document.querySelectorAll(box + ' tbody tr')].map((row) => [...row.children].slice(0, 4).map((cell) => cell.textContent.trim())), BOX);
const lineText = (S) => S.page.evaluate(() => (document.getElementById('bm-line') || {}).textContent || '');
const savesOf = (action) => action.writes.map((write) => String(write.k).replace(/^.*::/, ''));

async function openPage(name, srv, data) {
  const S = await lib.openApp(name, REPO, srv.base);
  S.page.setDefaultTimeout(20000);
  c.installDialogs(S);
  await S.restore(data);
  await S.page.setViewportSize({ width: 1920, height: 1080 });
  await c.enter(S);
  await c.installFileStore(S, store);
  await gotoMatrix(S, PID);
  await sleep(800);
  return S;
}
async function openWindow(S) {
  await S.page.click('#em-proj-wrap [data-bm-window]');
  await S.page.waitForSelector(BOX);
}
/** Opens the first model of the list and gives the texts of its page. */
async function openFirstModel(S) {
  await S.page.click(BOX + ' [data-bm-open]');
  await S.page.waitForSelector(PAGE + ' iframe');
  const frame = S.page.frameLocator(PAGE + ' iframe');
  await frame.locator('#reach', { hasText: /read|closed/ }).waitFor({ timeout: 20000 });
  return { drawn: await frame.locator('#drawn').textContent(), reach: await frame.locator('#reach').textContent() };
}

async function main(srv) {
  const S = await openPage('building-models', srv, seed.buildBackup());
  const buildings = await S.page.evaluate((pid) => getUDBldgs(pid).map((building) => ({ id: String(building.id), name: building.name })), PID);

  console.log('[1 the window]');
  const opened = await actDump(S, () => openWindow(S));
  check(opened.writes.length === 0, '1: opening the window writes nothing (' + opened.writes.length + ' writes)');
  check(/no building model yet/.test(await S.page.innerText(BOX)), '1: a project with no model says so');

  console.log('[2 not signed in]');
  await c.signedIn(S, false);
  await S.page.click(BOX + ' [data-bm-close]');
  await openWindow(S);
  check(/Sign in first/.test(await S.page.innerText(BOX)) && !(await S.page.$(BOX + ' [data-bm-add]')), '2: the window says to sign in and has no button to add a model');
  await c.signedIn(S, true);
  await S.page.click(BOX + ' [data-bm-close]');
  await openWindow(S);

  console.log('[3 what is refused]');
  if (buildings.length > 1) {
    await S.page.click(BOX + ' [data-bm-add]');
    check((await lineText(S)) === 'Choose the building first.', '3: a model needs a building (' + (await lineText(S)) + ')');
  }
  const building = buildings[buildings.length - 1];
  await S.page.selectOption('#bm-building', building.id);
  const refused = await actDump(S, async () => {
    await S.page.setInputFiles('#bm-file', fileOf('points.html', 'a,b,c'));
    await S.page.waitForFunction(() => /not an HTML page/.test((document.getElementById('bm-line') || {}).textContent || ''));
  });
  check(refused.writes.length === 0 && store.puts.length === 0, '3: a file that is no page is refused: nothing sent, nothing saved');
  check((await S.page.inputValue('#bm-building')) === building.id, '3: the chosen building stays chosen');
  store.failAfter = 0;
  const stopped = await actDump(S, async () => {
    await S.page.setInputFiles('#bm-file', fileOf('model.html', MODEL));
    await S.page.waitForFunction(() => /was not added/.test((document.getElementById('bm-line') || {}).textContent || ''));
  });
  store.failAfter = Infinity;
  check(stopped.writes.length === 0 && (await rows(S)).length === 0, '3: with a store that does not answer, the list stays as it is');

  console.log('[4 a model is added]');
  const added = await actDump(S, async () => {
    await S.page.setInputFiles('#bm-file', fileOf('model.html', MODEL));
    await S.page.waitForSelector(BOX + ' [data-bm-open]');
    await sleep(600);
  });
  const record = await S.page.evaluate((key) => sget(key, null), KEY);
  const model = Object.values(record || {})[0] || {};
  check(store.puts.length === 1 && store.puts[0] === 'models/' + PID + '/' + model.sha256, '4: one file goes to the shared store (' + store.puts.join(', ') + ')');
  check(JSON.stringify(savesOf(added)) === JSON.stringify([KEY]), '4: one save, of the list of the models (' + savesOf(added).join(', ') + ')');
  const unsent = await S.page.evaluate(() => DB.getLocalOnlyKeys().map((key) => key.replace(/^.*::/, '')));
  check(unsent.indexOf(KEY) === -1, '4: the save goes to all users');
  const list = await rows(S);
  check(list.length === 1 && list[0][0] === building.name && list[0][1] === 'Test model, version 1' && /\d{4}$/.test(list[0][2]), '4: the list has the building, the name and the date (' + JSON.stringify(list) + ')');
  await S.page.setInputFiles('#bm-file', fileOf('model.html', MODEL));
  await sleep(1200);
  check((await rows(S)).length === 1, '4: the same file a second time is one model');

  console.log('[5 the model opens]');
  const seen = await openFirstModel(S);
  check(seen.drawn === '77 zones', '5: the page of the model runs (' + seen.drawn + ')');
  check(seen.reach === 'closed', '5: the page of the model cannot read the site (' + seen.reach + ')');
  await S.page.click(PAGE + ' [data-bm-page-close]');
  check(!(await S.page.$(PAGE)) && !!(await S.page.$(BOX)), '5: Close goes back to the list');

  console.log('[6 the sizes]');
  for (const [width, height] of [[1920, 1080], [1366, 768], [963, 900]]) {
    await S.page.setViewportSize({ width, height });
    await sleep(300);
    const over = await S.page.evaluate((box) => { const body = document.querySelector(box + ' .modal-body'); return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, box: body.scrollWidth - body.clientWidth }; }, BOX);
    check(over.page <= 0 && over.box <= 0, '6: ' + width + ': no sideways scroll (' + JSON.stringify(over) + ')');
    if (SHOTS) await S.page.screenshot({ path: path.join(SHOTS, 'building-models-' + width + '.png') });
  }
  await S.page.setViewportSize({ width: 1920, height: 1080 });
  check(S.pageErrors.length === 0, '0: no page error (' + S.pageErrors.slice(0, 2).join(' | ') + ')');
  const data = await S.dump();
  await S.close();
  await secondUser(srv, data);
}

async function secondUser(srv, data) {
  console.log('[7 another user, another computer]');
  const S = await openPage('building-models-second', srv, data);
  await openWindow(S);
  check((await rows(S)).length === 1, '7: the list of the other user has the model');
  const seen = await openFirstModel(S);
  check(seen.drawn === '77 zones', '7: the model opens there (' + seen.drawn + ')');
  await S.page.click(PAGE + ' [data-bm-page-close]');

  console.log('[8 Remove]');
  const button = '#confirmModal .modal-ftr .btn';
  const onTop = () => S.page.evaluate((selector) => { const held = document.querySelector(selector); const at = held.getBoundingClientRect(); return document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2) === held; }, button);
  await S.page.click(BOX + ' [data-bm-remove]');
  await S.page.waitForSelector('#confirmModal.open');
  check(await onTop(), '8: the question is on top of the window');
  await S.page.click('#confirmModal .modal-ftr .btn-ghost');
  await sleep(300);
  check((await rows(S)).length === 1, '8: Cancel keeps the model');
  const removed = await actDump(S, async () => {
    await S.page.click(BOX + ' [data-bm-remove]');
    await S.page.waitForSelector('#confirmModal.open');
    await S.page.click('#confirmModal .modal-ftr .btn:not(.btn-ghost)');
    await S.page.waitForFunction((box) => !document.querySelector(box + ' [data-bm-open]'), BOX);
    await sleep(500);
  });
  check(JSON.stringify(savesOf(removed)) === JSON.stringify([KEY]) && store.files.size === 1, '8: Confirm takes the model out of the list; the stored file stays');
  check(S.pageErrors.length === 0, '8: no page error (' + S.pageErrors.slice(0, 2).join(' | ') + ')');
  await S.close();
}

(async () => {
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await main(srv);
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
  }
  console.log('[building models page] ' + st.passed + ' passed, ' + st.failed + ' failed');
  process.exit(st.failed ? 1 : 0);
})();
