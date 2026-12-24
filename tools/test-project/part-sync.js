// tools/test-project/part-sync.js: part "sync" of tools/verify-test-project.js. Features: the login page (index.html) and the sync user interface (app/sync-ui.js).
// Both run ONLY against a mock server on this computer (tools/mock-sync-browser.js): the Supabase sign-in is a stub, /.netlify/functions/kv-sync is an in-memory key table that
// follows the compare-and-set rule, every other host is aborted. No real login, no real password, no real server. This part must run LAST of all parts: the mock takes over the
// routes of the browser context (the page of the other parts would no longer reach its own test server).
// Known answers: the typed fake e-mail, the fake password, and the project names typed below. This file does not read app/, computations/ or lib/ files.
'use strict';
const path = require('path');
const { createMock } = require('../mock-sync-browser.js');
const { knownValue } = require('./known-value.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const APP_ROOT = process.env.APP_ROOT || path.join(__dirname, '..', '..');
// the mock accepts any text, so the typed password is random at each run: no password text is in this file
const FAKE = { email: 'fixture@example.com', password: require('crypto').randomBytes(8).toString('hex'), projectId: 900001 };

async function feature(context, id, body) {
  try {
    const result = await body();
    context.rec(id, result.ok, result.detail);
  } catch (error) {
    context.rec(id, false, 'the check stopped: ' + String(error && error.message).split('\n')[0].slice(0, 220));
  }
}
const projectRow = (name, extra) => Object.assign({ id: FAKE.projectId, name, client: 'Test Client', addr: '', type: 'Test', status: 'active', phase: '', contacts: [], pm: '', tech: '', notes: '', savingsData: { measures: [] } }, extra || {});

async function run(context) {
  const { S } = context;
  const mock = createMock({ repo: APP_ROOT, rows: [{ key: 'en_projects', value: [projectRow('Original Name')], version: 1 }] });
  await mock.install(S.ctx);
  const page = await S.ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error).slice(0, 160)));
  page.on('dialog', (dialog) => dialog.accept());
  let tokenMode = 'ok'; // 'ok' = the stub accepts, 'refuse' = the stub answers like a wrong password
  let serverDown = false;
  await page.route(/supabase\.co/, (route) => {
    if (tokenMode === 'refuse' && /\/token/.test(route.request().url())) return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid login credentials', code: 400, msg: 'Invalid login credentials' }) });
    return route.fallback();
  });
  await page.route('**/.netlify/functions/kv-sync*', (route) => (serverDown && route.request().method() === 'PUT' ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' }) : route.fallback()));

  // ======================= login page =======================
  await feature(context, 'page.login', async () => {
    const problems = [];
    await page.goto('http://localhost:8888/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#loginForm', { timeout: 15000 });
    const states = await page.evaluate(() => ({
      emailVisible: !!document.getElementById('loginEmail') && document.getElementById('loginEmail').offsetParent !== null,
      passwordType: document.getElementById('loginPassword') && document.getElementById('loginPassword').type,
      button: document.getElementById('loginSubmitBtn').textContent.trim(),
      sub: document.getElementById('loginSub').textContent.trim(),
      errorShown: getComputedStyle(document.getElementById('loginError')).display !== 'none',
      forgot: document.getElementById('forgotLink').textContent.trim(),
      forgotPanelShown: getComputedStyle(document.getElementById('forgotPanel')).display !== 'none',
    }));
    if (!states.emailVisible || states.passwordType !== 'password') problems.push('the e-mail box or the password box is missing: ' + JSON.stringify(states));
    if (states.button !== knownValue('Sign In')) problems.push('the button says "' + states.button + '", known "Sign In"');
    if (!/email and password/i.test(states.sub)) problems.push('the sub-title says "' + states.sub + '"');
    if (states.errorShown) problems.push('an error text shows before anything was typed');
    if (states.forgot !== 'Forgot password?' || states.forgotPanelShown) problems.push('forgot link "' + states.forgot + '", panel shown ' + states.forgotPanelShown);
    // the wrong-password state: the stub refuses; the page shows an error text and gives the button back
    tokenMode = 'refuse';
    await page.fill('#loginEmail', FAKE.email);
    await page.fill('#loginPassword', FAKE.password);
    await page.click('#loginSubmitBtn');
    await page.waitForFunction(() => getComputedStyle(document.getElementById('loginError')).display !== 'none', null, { timeout: 15000 });
    const refused = await page.evaluate(() => ({ error: document.getElementById('loginError').textContent.trim(), button: document.getElementById('loginSubmitBtn').textContent.trim(), disabled: document.getElementById('loginSubmitBtn').disabled, url: location.pathname }));
    if (!refused.error || /undefined|\[object|NaN/.test(refused.error)) problems.push('the error text after a refused sign-in is "' + refused.error + '"');
    if (refused.button !== 'Sign In' || refused.disabled) problems.push('after the refusal the button is "' + refused.button + '", disabled ' + refused.disabled);
    if (/energy-department/.test(refused.url)) problems.push('the page left the login page after a refused sign-in');
    // the forgot panel opens
    await page.click('#forgotLink'); await sleep(300);
    const forgot = await page.evaluate(() => ({ panel: getComputedStyle(document.getElementById('forgotPanel')).display !== 'none' }));
    if (!forgot.panel) problems.push('the Forgot password? link does not open its panel');
    // success: the stub accepts; the page goes to the application
    tokenMode = 'ok';
    await page.goto('http://localhost:8888/', { waitUntil: 'domcontentloaded' });
    await page.fill('#loginEmail', FAKE.email);
    await page.fill('#loginPassword', FAKE.password);
    await page.press('#loginPassword', 'Enter');
    await page.waitForURL('**/energy-department.html', { timeout: 60000 });
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'the form shows e-mail, password and "Sign In"; a refused sign-in shows "' + refused.error + '" and frees the button; Forgot password? opens its panel; an accepted sign-in goes to the application (mock server only)' };
  });

  // ======================= sync UI =======================
  await feature(context, 'other.sync', async () => {
    const problems = [];
    await page.waitForFunction(() => window.DB && DB.isReady() && typeof projects !== 'undefined' && projects.length > 0, null, { timeout: 90000 });
    await sleep(2500);
    await page.evaluate(() => typeof closeQuickStart === 'function' && closeQuickStart());
    const session = await page.evaluate(() => ({ mode: CH_AUTH.backendMode(), signedIn: !CH_AUTH.needsSignIn(), name: projects[0].name }));
    if (session.mode !== 'on' || !session.signedIn) problems.push('sync mode ' + session.mode + ', signed in ' + session.signedIn);
    if (session.name !== 'Original Name') problems.push('the data of the mock server shows as "' + session.name + '", known "Original Name"');
    await page.waitForSelector('#ch-sync-status-btn', { timeout: 10000 });
    const pill = () => page.evaluate(() => { const b = document.getElementById('ch-sync-status-btn'); return { text: b.textContent, level: b.getAttribute('data-sync-level') }; });
    let state = await pill();
    if (state.text !== 'Sync status' || state.level !== 'ok') problems.push('the sync button at rest: ' + JSON.stringify(state));
    await page.click('#ch-sync-status-btn'); await sleep(600);
    const panel = await page.evaluate(() => { const el = document.getElementById('ch-sync-status-panel'); return { open: !!el && el.classList.contains('ch-open'), text: el ? el.innerText.replace(/\s+/g, ' ') : '' }; });
    if (!panel.open || !/On \(fully syncing\)/.test(panel.text) || !/No changes waiting to sync/.test(panel.text)) problems.push('the sync panel text: "' + panel.text.slice(0, 120) + '"');
    await page.evaluate(() => document.querySelector('#ch-sync-status-panel .ch-archive-close').click());
    // a save sends one PUT with the known base version
    mock.clearPuts();
    await page.evaluate(() => { const list = JSON.parse(JSON.stringify(projects)); list[0].name = 'Saved By Test'; DB.set('en_projects', list, 'Projects: test edit'); });
    await sleep(1500);
    const puts = mock.putsFor('en_projects');
    if (puts.length !== 1 || puts[0].baseVersion !== knownValue(1) || puts[0].value[0].name !== 'Saved By Test') problems.push('a save made ' + puts.length + ' PUT(s): ' + JSON.stringify(puts.map((p) => [p.baseVersion, p.value && p.value[0].name])));
    if (mock.lastValue('en_projects')[0].name !== 'Saved By Test') problems.push('the mock server holds "' + mock.lastValue('en_projects')[0].name + '"');
    // the server refuses writes: the button warns, the panel counts the waiting change, the edit stays on the page
    serverDown = true;
    await page.evaluate(() => { const list = JSON.parse(JSON.stringify(projects)); list[0].notes = 'Offline note'; DB.set('en_projects', list, 'Projects: offline edit'); });
    let warned = false;
    for (let i = 0; i < 40 && !warned; i++) { await sleep(500); state = await pill(); warned = /unsynced|Offline/.test(state.text); }
    if (!warned || state.level !== 'warn') problems.push('while the server refuses a write the button shows ' + JSON.stringify(state));
    await page.click('#ch-sync-status-btn'); await sleep(500);
    const waiting = await page.evaluate(() => document.getElementById('ch-sync-status-panel').innerText.replace(/\s+/g, ' '));
    if (!/waiting to sync/.test(waiting) || /No changes waiting/.test(waiting)) problems.push('the panel while down: "' + waiting.slice(0, 140) + '"');
    await page.evaluate(() => document.querySelector('#ch-sync-status-panel .ch-archive-close').click());
    if ((await page.evaluate(() => DB.get('en_projects')[0].notes)) !== 'Offline note') problems.push('the edit is not kept on the page while the server is down');
    // the server returns: the waiting edit arrives and the button is back to "Sync status"
    serverDown = false;
    let arrived = false;
    for (let i = 0; i < 80 && !arrived; i++) { await sleep(500); arrived = mock.lastValue('en_projects')[0].notes === 'Offline note'; }
    if (!arrived) problems.push('the waiting edit did not reach the mock server after it came back');
    for (let i = 0; i < 20; i++) { state = await pill(); if (state.level === 'ok') break; await sleep(500); }
    if (state.level !== 'ok' || state.text !== 'Sync status') problems.push('after the queue is empty the button shows ' + JSON.stringify(state));
    // a newer value on the server for the same field: the page keeps a conflict copy and the server holds one of the two names
    const current = mock.rows.get('en_projects');
    mock.rows.set('en_projects', { value: [Object.assign({}, current.value[0], { name: 'Other User Name' })], version: current.version + 1, deleted: false });
    await page.evaluate(() => { const list = JSON.parse(JSON.stringify(projects)); list[0].name = 'My Later Name'; DB.set('en_projects', list, 'Projects: conflicting edit'); });
    let archived = 0;
    for (let i = 0; i < 40 && !archived; i++) { await sleep(500); archived = await page.evaluate(() => DB.getConflictArchive().length); }
    if (archived < 1) problems.push('a save against a newer server value left no conflict copy');
    const winner = mock.lastValue('en_projects')[0].name;
    if (winner !== 'My Later Name' && winner !== 'Other User Name') problems.push('the server holds "' + winner + '" after the conflict');
    const hosts = Array.from(new Set(mock.nonLocal.map((url) => new URL(url).host)));
    if (!hosts.every((host) => /^(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(host))) problems.push('a request went to another host: ' + hosts.join(','));
    if (pageErrors.length) problems.push('page errors: ' + pageErrors.slice(0, 2).join(' | '));
    return { ok: problems.length === 0, detail: problems.length ? problems.join(' ; ') : 'against the mock: sync on, one PUT with base version 1 per save, a warning and a waiting count while the server is down, the waiting edit arrives after it returns, a conflict keeps a copy (' + archived + ' entry); only library hosts were contacted (aborted)' };
  });
}

module.exports = { run };
