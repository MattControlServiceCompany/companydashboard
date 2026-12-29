'use strict';
// The user list is the table public.ch_authorized_users (netlify/lib/auth.js): a user is added or removed with no deploy.
// No network: global fetch is an in-memory fake of the table; jose is stubbed.
const assert = require('assert');
const Module = require('module');
process.env.SUPABASE_URL = 'https://example.invalid';
process.env.SUPABASE_SECRET_KEY = 'test-key';
process.env.AUTHORIZED_USERS = 'old-setting@example.invalid'; // the old Netlify setting must have no effect
let tokenEmail = '';
const origLoad = Module._load;
Module._load = function (req, ...a) {
  if (req === 'jose') return { jwtVerify: async () => ({ payload: { email: tokenEmail } }), createRemoteJWKSet: () => ({}) };
  return origLoad.call(this, req, ...a);
};
const { verifyAuth, AuthError } = require('./netlify/lib/auth.js');

const table = new Set(['first@example.invalid']);
let tableStatus = 200;
let reads = 0;
global.fetch = async (url, opts) => {
  const u = new URL(url);
  assert.strictEqual(u.pathname, '/rest/v1/ch_authorized_users');
  assert.strictEqual(opts.headers.apikey, 'test-key');
  reads++;
  const email = u.searchParams.get('email').replace(/^eq\./, '');
  return { ok: tableStatus < 300, status: tableStatus, json: async () => (table.has(email) ? [{ email }] : []) };
};
let now = 1000000;
Date.now = () => now;
const ask = (email) => {
  tokenEmail = email;
  return verifyAuth({ headers: { authorization: 'Bearer fake' } }).then((r) => r.email, (e) => (e instanceof AuthError ? e.statusCode : 'Error: ' + e.message));
};
(async () => {
  assert.strictEqual(await ask('First@Example.invalid'), 'first@example.invalid', 'a user of the table has access, capital letters or not');
  assert.strictEqual(await ask('old-setting@example.invalid'), 403, 'the old Netlify setting gives no access');
  assert.strictEqual(await ask('new+person@example.invalid'), 403, 'a person who is not in the table has no access');
  table.add('new+person@example.invalid');
  assert.strictEqual(await ask('new+person@example.invalid'), 'new+person@example.invalid', 'a new user has access at once');
  const before = reads;
  await ask('first@example.invalid');
  assert.strictEqual(reads, before, 'the table is not read again within one minute');
  table.delete('first@example.invalid');
  now += 60 * 1000;
  assert.strictEqual(await ask('first@example.invalid'), 403, 'a removed user has no access after one minute');
  tableStatus = 503;
  assert.strictEqual(await ask('first@example.invalid'), 'Error: user list read failed: 503', 'a table that cannot be read is no refusal, and no access');
  console.log('PASS user list: 7 checks');
})().catch((e) => { console.log('FAIL ' + e.message); process.exit(1); });
