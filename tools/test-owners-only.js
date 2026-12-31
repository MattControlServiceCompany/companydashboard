// tools/test-owners-only.js - UR-D1 (Matt 2026-12-30, "Owners only"). SYNTHETIC data only; no network (fetch is an in-memory fake, jose is stubbed).
//   1 server: the user list is read with select=*; is_owner true = owner; a table with no is_owner column (owner list not set up) still lets everyone sign in and everyone is an owner (nothing refused until the SQL is run);
//     verifyAuth returns isOwner; the kv-sync manifest answer carries the header x-ch-is-owner
//   2 page: CH_AUTH.isOwner is false until the server said so (and while signed out), the reason says why, requireOwner refuses, setOwner(true) opens it,
//     another user never inherits it; a host with no server is its own owner
//   3 every owner-only function refuses a user who is not an owner, and goes on for an owner
// Run: node tools/test-owners-only.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(REPO, f), 'utf8');
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; console.log('  PASS: ' + m); };

// ---- 1 server ----
process.env.SUPABASE_URL = 'https://example.invalid';
process.env.SUPABASE_SECRET_KEY = 'test-key';
let tokenEmail = '';
const origLoad = Module._load;
Module._load = function (req, ...a) {
  if (req === 'jose') return { jwtVerify: async () => ({ payload: { email: tokenEmail } }), createRemoteJWKSet: () => ({}) };
  return origLoad.call(this, req, ...a);
};
const { verifyAuth, AuthError } = require('../netlify/lib/auth.js');
let rows = [{ email: 'boss@example.invalid', is_owner: true }, { email: 'staff@example.invalid', is_owner: false }];
let lastUrl = '';
global.fetch = async (url) => {
  lastUrl = String(url);
  if (/ch_authorized_users/.test(lastUrl)) {
    const email = new URL(lastUrl).searchParams.get('email').replace(/^eq\./, '');
    return { ok: true, status: 200, json: async () => rows.filter((r) => r.email === email) };
  }
  if (/\/rest\/v1\/kv\?/.test(lastUrl)) return { ok: true, status: 200, headers: { get: () => '0/0' }, json: async () => [] };
  return { ok: true, status: 200, json: async () => [] };
};
const now0 = Date.now;
(async () => {
  tokenEmail = 'boss@example.invalid';
  const boss = await verifyAuth({ headers: { authorization: 'Bearer fake' } });
  ok(/select=\*/.test(lastUrl) && boss.isOwner === true, 'the user list is read with select=* and an owner row gives isOwner true');
  tokenEmail = 'staff@example.invalid';
  ok((await verifyAuth({ headers: { authorization: 'Bearer fake' } })).isOwner === false, 'a listed user with is_owner false is not an owner');
  rows = [{ email: 'old@example.invalid' }]; // a table that has no column is_owner yet
  tokenEmail = 'old@example.invalid';
  ok((await verifyAuth({ headers: { authorization: 'Bearer fake' } })).isOwner === true, 'a table with no is_owner column: the user signs in, and is an owner (the owner list is not set up, all works as before)');
  tokenEmail = 'stranger@example.invalid';
  ok(await verifyAuth({ headers: { authorization: 'Bearer fake' } }).then(() => false, (e) => e instanceof AuthError && e.statusCode === 403), 'a user who is not listed is refused (403)');
  const { handler } = require('../netlify/functions/kv-sync.js');
  rows = [{ email: 'boss2@example.invalid', is_owner: true }, { email: 'staff2@example.invalid', is_owner: false }];
  tokenEmail = 'boss2@example.invalid';
  const m1 = await handler({ httpMethod: 'GET', headers: { authorization: 'Bearer fake' }, queryStringParameters: { manifest: '1' } });
  tokenEmail = 'staff2@example.invalid';
  const m2 = await handler({ httpMethod: 'GET', headers: { authorization: 'Bearer fake' }, queryStringParameters: { manifest: '1' } });
  ok(m1.statusCode === 200 && m1.headers['x-ch-is-owner'] === '1' && m2.statusCode === 200 && m2.headers['x-ch-is-owner'] === '0', 'the manifest answer carries x-ch-is-owner: 1 for an owner, 0 for another user');

  // ---- 2 page: the real ch-auth.js ----
  const fakeStorage = (o) => ({ getItem: (k) => (k in o ? o[k] : null), setItem: (k, v) => { o[k] = String(v); }, removeItem: (k) => { delete o[k]; } });
  function loadAuth(host, userId, doc) {
    const store = { ch_sb_session: JSON.stringify({ access_token: ['fake', 'a'].join('-'), refresh_token: ['fake', 'r'].join('-'), expires_at: Math.floor(now0() / 1000) + 3600, user_id: userId, email: userId + '@example.invalid' }) };
    const win = { addEventListener() {}, dispatchEvent() {}, showToast: (m) => { win.toasts.push(m); }, toasts: [] };
    const sandbox = { document: doc, window: win, location: { hostname: host.split(':')[0], port: host.split(':')[1] || '' }, localStorage: fakeStorage({}), sessionStorage: fakeStorage(store), navigator: {}, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, Promise, Date, Math, JSON, Error, Number, CustomEvent: function (t, i) { this.type = t; this.detail = i && i.detail; }, fetch: () => new Promise(() => {}) };
    vm.createContext(sandbox);
    vm.runInContext(read('app/ch-auth.js'), sandbox);
    return { A: win.CH_AUTH, win, store };
  }
  const live = loadAuth('localhost:8888', 'u1');
  ok(live.A.isOwner() === false, 'live site: not an owner before the server has answered');
  ok(live.A.requireOwner('Delete a project') === false && /Delete a project: Only an owner can do this/.test(live.win.toasts[0]) && /has not told this page yet/.test(live.win.toasts[0]), 'requireOwner refuses, names the action, and says why while the answer is not there');
  live.A.setOwner(false);
  ok(live.A.isOwner() === false && live.A.requireOwner('x') === false && live.win.toasts[1] === 'x: Only an owner can do this', 'the server said "not an owner": the plain reason "Only an owner can do this"');
  ok(/ data-owner-only="1" disabled/.test(live.A.ownerOnlyAttrs()) && !/title=/.test(live.A.ownerOnlyAttrs()), 'a button of a user who is not an owner is drawn disabled and keeps its own title (the attributes have no title)');
  live.A.setOwner(true);
  ok(live.A.isOwner() === true && live.A.requireOwner('x') === true && !/disabled/.test(live.A.ownerOnlyAttrs()), 'the server said "owner": allowed, button enabled');
  // The own title of a button: kept for an owner, replaced by the reason for another user, given back when the owner answer arrives (UR-D1 review item 4).
  const mkEl = (title, drawn) => { const at = { 'data-owner-only': '1' }; if (drawn) at['data-owner-drawn'] = '1'; const ELREF = { disabled: !!drawn, title, getAttribute: (k) => (k in at ? at[k] : null), setAttribute: (k, v) => { at[k] = String(v); }, removeAttribute: (k) => { delete at[k]; if (k === 'title') ELREF.title = ''; } }; return ELREF; };
  const els = [mkEl('Delete this project', true), mkEl('', true), mkEl('Own text', false)];
  const doc = { addEventListener() {}, querySelectorAll: () => els };
  const live2 = loadAuth('localhost:8888', 'u1', doc);
  live2.A.setOwner(false);
  ok(els[0].disabled && els[0].title === 'Only an owner can do this' && els[2].title === 'Only an owner can do this', 'not an owner: the marked controls are disabled and say why');
  live2.A.setOwner(true);
  ok(!els[0].disabled && els[0].title === 'Delete this project' && !els[1].disabled && els[1].title === '' && !els[2].disabled && els[2].title === 'Own text', 'an owner: the button keeps (gets back) its own title and is enabled');
  const els2 = [mkEl('Drawn before the answer', true)];
  const live3 = loadAuth('localhost:8888', 'u1', { addEventListener() {}, querySelectorAll: () => els2 });
  live3.A.setOwner(true);
  ok(!els2[0].disabled && els2[0].title === 'Drawn before the answer', 'a button drawn disabled before the owner answer keeps its own title when the owner answer comes');
  const local = loadAuth('localhost', 'u1');
  ok(local.A.isOwner() === true, 'a host with no server (local copy of one person) is its own owner');

  // ---- 3 each owner-only function ----
  const asyncOf = { deleteAllSavedBills: 1, udUpdateBaselines: 1, deleteProj: 1, distCalDeleteAll: 1, deleteAllBills: 1, clearAuditLog: 1, deleteMeter: 1, _restoreStart: 1 };
  const cases = [
    ['app/energy-savings.js', 'deleteProj', [1], 'Delete a project'],
    ['app/equipment-matrix.js', 'emClearAllData', [1], 'Clear all Equipment Matrix data'],
    ['app/equipment-matrix.js', 'emDeleteAllRows', [1], 'Delete all equipment data'],
    ['app/graphics-setpoints.js', 'spDeleteAllZones', [1, 'b'], 'Delete all zones'],
    ['app/district-calendar.js', 'distCalDeleteAll', [1], 'Delete all calendar events'],
    ['app/csv-import.js', 'deleteAllBills', ['m1', 1, 'b'], 'Clear all bills of a meter'],
    ['app/utility-data.js', 'clearAuditLog', [], 'Clear the history'],
    ['app/site-functions.js', '_restoreStart', [{}], 'Restore from a backup file'],
    ['app/csv-import.js', 'deleteMeter', ['m1', 1, 'b'], 'Delete a meter that has a contract baseline', { contract: true }],
    ['app/core.js', 'updateProjPerfSetting', [1, 'escalation', 3.5], 'Change a contract field'],
    ['app/bill-analysis.js', 'deleteAllSavedBills', [1], 'Delete all saved bills', { bills: true }],
    ['app/utility-data.js', 'udUpdateBaselines', ['b|m1'], 'Replace a contract baseline'],
  ];
  const { fnSource } = require('./bill-flags-sandbox.js');
  async function run(file, name, args, owner, opt) {
    const calls = { toast: [], owner: [], other: 0 };
    const sb = {
      console, Promise, JSON, Array, Object, String, Number, Math, Date,
      CH_AUTH: { requireOwner: (t) => { calls.owner.push(t); return owner; }, isOwner: () => owner },
      showToast: () => {}, confirm: () => { calls.other++; return false; }, confirmAsync: async () => { calls.other++; return false; },
      projects: [{ id: 1, name: 'P', districtCalendar: [{}] }], sset: () => { calls.other++; }, sget: () => (opt && opt.bills ? [{ id: 1 }] : []), udSelProjId: 1, udSelBldgId: 'b',
      getUDBldg: () => ({ name: 'B', meters: [{ id: 'm1', bills: [{}], baseline: opt && opt.contract ? { contractFrozen: true } : {} }, { id: 'm2', bills: [{}], baseline: {} }] }),
      meterLabel: () => 'M', getUDBldgs: () => [], DB: { get: () => ({}), set: () => {} },
    };
    sb.window = sb;
    vm.createContext(sb);
    vm.runInContext((asyncOf[name] ? 'async ' : '') + fnSource(file, name), sb);
    let threw = null;
    try { await sb[name](...args); } catch (e) { threw = e; }
    return { calls, threw };
  }
  for (const [file, name, args, text, opt] of cases) {
    const no = await run(file, name, args, false, opt);
    ok(no.calls.owner.length === 1 && no.calls.owner[0] === text && no.calls.other === 0 && !no.threw, name + ': a user who is not an owner is refused with "' + text + '" and nothing else runs' + (no.threw ? ' (threw ' + no.threw.message + ')' : ''));
    const yes = await run(file, name, args, true, opt);
    ok(yes.calls.owner.length === 1 && (yes.calls.other > 0 || yes.threw || name === 'updateProjPerfSetting' || name === '_restoreStart'), name + ': an owner goes past the check');
  }
  // siteRestore (review item 3): a refusal returns the result shape of a restore that did nothing, never undefined
  {
    const sb = { window: { CH_AUTH: { requireOwner: () => false } }, console };
    vm.createContext(sb);
    vm.runInContext(fnSource('app/site-functions.js', 'siteRestore') + '; globalThis.__r = siteRestore({ en_x: 1 }, {});', sb);
    ok(sb.__r && sb.__r.refused === true && sb.__r.changed === 0 && sb.__r.failed === 0, 'siteRestore: a refusal returns { sent, failed, localDone, changed: 0, refused: true }, not undefined');
  }
  // emsDeleteAllLeads is written inside energy-department.html: its guard and its button mark are in the source
  {
    const html = read('energy-department.html');
    const at = html.indexOf('window.emsDeleteAllLeads = async function');
    ok(at > 0 && /requireOwner\('Delete all leads'\)/.test(html.slice(at, at + 300)), 'emsDeleteAllLeads: guarded with requireOwner');
    ok(/data-owner-only="1"\s+onclick="emsDeleteAllLeads\(\)"/.test(html) && /data-owner-only="1"\s+onclick="deleteAllSavedBills\(\)"/.test(html), 'the Delete All Leads and Delete All saved bills buttons are marked owner-only');
  }
  // a meter with no contract baseline stays open to each user
  const open = await run('app/csv-import.js', 'deleteMeter', ['m2', 1, 'b'], false, { contract: true });
  ok(open.calls.owner.length === 0 && open.calls.other >= 1, 'deleteMeter: a meter with no contract baseline is not owner-only (the question is asked)');
  // another contract-less field of the project stays open
  const openField = await run('app/core.js', 'updateProjPerfSetting', [1, 'showPreBaselineYears', true], false);
  ok(openField.calls.owner.length === 0, 'updateProjPerfSetting: a field that is not a contract field is not owner-only');
  console.log('test-owners-only: ' + passed + ' passed, 0 failed');
  process.exit(0);
})().catch((e) => { console.log('FAIL ' + (e && e.stack ? e.stack : e)); process.exit(1); });
