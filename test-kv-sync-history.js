'use strict';
// Synthetic test: kv-sync.js keeps the previous value in kv_history on every changing write.
// No network: global fetch is an in-memory fake of the Supabase REST calls; jose is stubbed.
const assert = require('assert');
const Module = require('module');
process.env.SUPABASE_URL = 'https://example.invalid';
process.env.SUPABASE_SECRET_KEY = 'test-key';
let currentEmail = 'tester@example.invalid'; // the verified email of the next request (the history tests use two users)
const origLoad = Module._load;
Module._load = function (req, ...a) {
  if (req === 'jose') return { jwtVerify: async () => ({ payload: { email: currentEmail } }), createRemoteJWKSet: () => ({}) };
  return origLoad.call(this, req, ...a);
};
const { handler } = require('./netlify/functions/kv-sync.js');

const db = { kv: [], kv_history: [], kv_changes: [], nextId: 1 };
const calls = []; // every Supabase REST request: { table, method }
const kvWrites = []; // every write to table kv: { method, prefer, select, respBytes } (egress check, E1)
let changesInsertFails = false;
let failReads = false; // the database answers the read of a kv row with an error
const ROW_LIMIT = 1000; // PostgREST answers at most this many rows per request
const jr = (status, body, range) => ({ ok: status < 300, status, headers: new Headers(range ? { 'content-range': range } : {}), json: async () => body, text: async () => JSON.stringify(body) });
global.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  if (u.pathname === '/realtime/v1/api/broadcast') return jr(202, {}); // the change notice (test-realtime-sync.js checks it)
  const table = u.pathname.split('/').pop();
  if (table === 'ch_authorized_users') return jr(200, [{ email: currentEmail }]); // the user list
  const m = (opts.method || 'GET').toUpperCase();
  calls.push({ table, method: m });
  // kv_changes is append-only: any request that is not a read or an insert is a defect (criterion 7).
  if (table === 'kv_changes' && m !== 'GET' && m !== 'POST') throw new Error('kv_changes is append-only: ' + m);
  const q = (n) => u.searchParams.get(n);
  const eq = (n) => (q(n) || '').replace(/^eq\./, '');
  let rows = db[table];
  const match = (r) => ['key', 'version', 'record_path'].every((c) => q(c) === null || !/^eq\./.test(q(c)) || String(r[c]) === eq(c));
  if (m === 'GET') {
    if (table === 'kv' && failReads) return jr(503, { message: 'timeout' });
    let out = rows.filter(match);
    const inList = /^in\.\((.*)\)$/.exec(q('key') || '');
    if (inList) out = rows.filter((r) => JSON.parse('[' + inList[1] + ']').includes(r.key)); // like PostgREST: quoted, " and \\ escaped
    const total = out.length;
    if (q('order') === 'changed_at.desc,id.desc') out = out.slice().sort((a, b) => b.id - a.id);
    if (q('order') === 'replaced_at.desc') out = out.slice().sort((a, b) => b.replaced_at.localeCompare(a.replaced_at));
    if (q('offset')) out = out.slice(Number(q('offset')));
    out = out.slice(0, Math.min(ROW_LIMIT, Number(q('limit') || ROW_LIMIT)));
    if (q('select') && q('select') !== '*') out = out.map((r) => Object.fromEntries(q('select').split(',').map((c) => [c, r[c]]))); // like PostgREST: only the selected columns
    return jr(200, JSON.parse(JSON.stringify(out)), /count=exact/.test((opts.headers || {}).Prefer) ? '0-' + (out.length - 1) + '/' + total : '');
  }
  if (m === 'POST') {
    if (table === 'kv_changes' && changesInsertFails) return jr(500, {});
    const body = JSON.parse(opts.body);
    for (const r of body) {
      if (table === 'kv_history') r.id = db.nextId++;
      if (table === 'kv_changes') { r.id = db.nextId++; r.changed_at = new Date().toISOString(); }
      rows.push(r);
    }
    if (table === 'kv') kvWrites.push({ method: m, prefer: (opts.headers || {}).Prefer, select: q('select'), respBytes: (opts.headers || {}).Prefer === 'return=minimal' ? 0 : JSON.stringify(body).length });
    return (opts.headers || {}).Prefer === 'return=minimal' ? jr(201, undefined) : jr(201, body); // like PostgREST: no body for return=minimal
  }
  if (m === 'PATCH') {
    const hit = rows.filter(match);
    hit.forEach((r) => Object.assign(r, JSON.parse(opts.body)));
    let out = JSON.parse(JSON.stringify(hit));
    if (q('select')) out = out.map((r) => Object.fromEntries(q('select').split(',').map((c) => [c, r[c]]))); // like PostgREST: only the selected columns
    if (table === 'kv') kvWrites.push({ method: m, prefer: (opts.headers || {}).Prefer, select: q('select'), respBytes: JSON.stringify(out).length, hasValue: out.some((r) => 'value' in r) });
    return jr(200, out);
  }
  if (m === 'DELETE') {
    const idq = q('id'); const rq = q('replaced_at');
    db[table] = rows.filter((r) => {
      if (idq && idq.startsWith('in.(')) return !idq.slice(4, -1).split(',').includes(String(r.id));
      if (rq && rq.startsWith('lt.')) return !(r.replaced_at < rq.slice(3));
      return true;
    });
    return jr(204, []);
  }
  throw new Error('unexpected ' + m + ' ' + url);
};

const put = (body) => handler({ httpMethod: 'PUT', headers: { authorization: 'Bearer fake' }, body: JSON.stringify(body) });
const get = (k) => handler({ httpMethod: 'GET', headers: { authorization: 'Bearer fake' }, queryStringParameters: { key: k } });
const hist = (k) => db.kv_history.filter((r) => r.key === k);
(async () => {
  const K = 'en_fake_proj_1';
  let r = await put({ key: K, value: { a: 1 }, baseVersion: null });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(hist(K).length, 0, 'a new key has no previous value');

  r = await put({ key: K, value: { a: 2 }, baseVersion: 1 });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(hist(K).length, 1, 'normal PUT keeps the previous value');
  assert.deepStrictEqual(hist(K)[0].value, { a: 1 });
  assert.strictEqual(hist(K)[0].version, 1);
  assert.strictEqual(hist(K)[0].updated_by, 'tester@example.invalid · unknown (old page)', 'history copies the stored writer text');
  assert.ok(hist(K)[0].replaced_at);

  // save cause: stored in updated_by as "<account> . <cause>", no new column; a missing cause never fails the save
  r = await put({ key: K + '-c', value: { a: 1 }, baseVersion: null, cause: 'Projects: Save' });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(db.kv.find((x) => x.key === K + '-c').updated_by, 'tester@example.invalid · Projects: Save');
  assert.ok(!('updated_cause' in db.kv.find((x) => x.key === K + '-c')), 'no new column is written');
  r = await put({ key: K + '-c', value: { a: 2 }, baseVersion: 1, cause: 'auto: test' });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(hist(K + '-c')[0].updated_by, 'tester@example.invalid · Projects: Save', 'history keeps the cause of the replaced version');
  r = await put({ key: K + '-c', value: { a: 3 }, baseVersion: 2, cause: 12345 });
  assert.strictEqual(r.statusCode, 200, 'a non-text cause is not refused');
  r = await get(K + '-c');
  const g = JSON.parse(r.body);
  assert.strictEqual(g.updatedBy, 'tester@example.invalid', 'GET returns the plain account in updatedBy');
  assert.strictEqual(g.updatedCause, 'unknown (old page)');
  r = await put({ key: K + '-c', value: { a: 4 }, baseVersion: 1, cause: 'x' });
  assert.strictEqual(r.statusCode, 409);
  assert.strictEqual(JSON.parse(r.body).current.updatedBy, 'tester@example.invalid', 'the 409 body returns the plain account');

  r = await put({ key: K, value: { a: 2 }, baseVersion: 2 });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(hist(K).length, 1, 'equal value adds no history row');

  r = await put({ key: K, value: { a: 2 }, baseVersion: 1 });
  assert.strictEqual(r.statusCode, 409);
  assert.strictEqual(hist(K).length, 1, 'stale write adds no row');

  // E1 egress: the insert and the PATCH never get the stored value back; the browser reply keeps its fields
  {
    const big = { text: 'x'.repeat(5000) };
    kvWrites.length = 0;
    const ins = await put({ key: K + '-e', value: big, baseVersion: null });
    assert.strictEqual(ins.statusCode, 200);
    assert.deepStrictEqual(Object.keys(JSON.parse(ins.body)).sort(), ['deleted', 'hash', 'version'], 'insert reply fields unchanged');
    const upd = await put({ key: K + '-e', value: { text: 'y'.repeat(5000) }, baseVersion: 1 });
    assert.strictEqual(upd.statusCode, 200);
    assert.deepStrictEqual(Object.keys(JSON.parse(upd.body)).sort(), ['deleted', 'hash', 'version'], 'update reply fields unchanged');
    const stale = await put({ key: K + '-e', value: { text: 'z' }, baseVersion: 1 });
    assert.strictEqual(stale.statusCode, 409, 'conflict (0 rows patched) still 409');
    const insW = kvWrites.filter((w) => w.method === 'POST');
    const patW = kvWrites.filter((w) => w.method === 'PATCH');
    assert.strictEqual(insW.length, 1);
    assert.strictEqual(insW[0].prefer, 'return=minimal', 'E1 insert uses return=minimal');
    assert.strictEqual(patW.length, 2);
    assert.ok(patW.every((w) => w.select === 'key,version' && !w.hasValue && w.respBytes < 200), 'E1 PATCH selects key,version only, no value in the response');
    console.log('PASS E1 kv insert is return=minimal; PATCH response is key,version only (' + patW.map((w) => w.respBytes).join('/') + ' bytes); 409 unchanged');
  }

  // a failed read of the current row: no write without a restore copy, and never "the record is not there"
  {
    const F = K + '-f';
    await put({ key: F, value: { a: 1 }, baseVersion: null });
    const writesBefore = kvWrites.length;
    failReads = true;
    const refused = await put({ key: F, value: { a: 2 }, baseVersion: 1 });
    const read = await get(F);
    failReads = false;
    assert.strictEqual(refused.statusCode, 500, 'the write is refused');
    assert.strictEqual(kvWrites.length, writesBefore, 'no write was sent');
    assert.deepStrictEqual(db.kv.find((x) => x.key === F).value, { a: 1 }, 'the stored value did not change');
    assert.strictEqual(read.statusCode, 500, 'a read error is not 404 "not found"');
    const again = await put({ key: F, value: { a: 2 }, baseVersion: 1 });
    assert.strictEqual(again.statusCode, 200, 'the page sends it again: stored');
    assert.deepStrictEqual(hist(F).map((x) => x.value), [{ a: 1 }], 'and the previous value is kept');
    for (const bad of ['1', 1.5, '1&key=neq.x', {}]) assert.strictEqual((await put({ key: F, value: { a: 3 }, baseVersion: bad })).statusCode, 400, 'baseVersion ' + JSON.stringify(bad) + ' is refused');
    console.log('PASS a failed row read refuses the write and is not "not found"; a version that is not a whole number is refused');
  }
  // the list of all records holds every record, also past the row limit of one database answer
  {
    const reads = (query) => handler({ httpMethod: 'GET', headers: { authorization: 'Bearer fake' }, queryStringParameters: query });
    const had = db.kv.length;
    for (let i = 0; i < 2100; i++) db.kv.push({ key: 'en_many_' + i, version: 1, hash: 'h', deleted: false, value: i });
    const list = await reads({ manifest: '1' });
    assert.strictEqual(list.statusCode, 200);
    assert.strictEqual(new Set(JSON.parse(list.body).map((x) => x.key)).size, had + 2100, 'each record once');
    failReads = true;
    assert.strictEqual((await reads({ manifest: '1' })).statusCode, 502, 'a list that cannot be read is an error, never a short list');
    failReads = false;
    db.kv.length = had;
    db.kv.push({ key: 'odd"&key=\\x', version: 1, hash: 'h', deleted: false, value: 7 });
    assert.deepStrictEqual(JSON.parse((await reads({ keys: 'odd"&key=\\x,' + K })).body).map((x) => x.key).sort(), [K, 'odd"&key=\\x'].sort(), 'a key with special characters is read as it is');
    db.kv.length = had;
    console.log('PASS the record list reads every page; a key with special characters is read as it is');
  }

  r = await put({ key: K, deleted: true, baseVersion: 3 });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(hist(K).length, 2, 'delete keeps the previous value');
  assert.deepStrictEqual(hist(K)[1].value, { a: 2 });

  // history insert fails -> write refused, row unchanged
  const realFetch = global.fetch;
  global.fetch = async (u, o) => (String(u).includes('/kv_history') && o && o.method === 'POST' ? jr(500, {}) : realFetch(u, o));
  const before = JSON.stringify(db.kv);
  r = await put({ key: K, value: { a: 9 }, baseVersion: 4 });
  global.fetch = realFetch;
  assert.strictEqual(r.statusCode, 502);
  assert.strictEqual(JSON.stringify(db.kv), before, 'refused write leaves the row alone');

  // retention: count cap 20, size cap 5, age cap 30 days
  const day = 86400000;
  db.kv_history.length = 0;
  for (let i = 0; i < 25; i++) db.kv_history.push({ id: db.nextId++, key: K, value: { i }, version: 100 + i, updated_by: 'x', replaced_at: new Date(Date.now() - (i + 1) * 1000).toISOString() });
  db.kv_history.push({ id: db.nextId++, key: 'en_fake_other', value: {}, version: 1, updated_by: 'x', replaced_at: new Date(Date.now() - 40 * day).toISOString() });
  const cur = db.kv.find((x) => x.key === K);
  r = await put({ key: K, value: { a: 10 }, baseVersion: cur.version });
  assert.strictEqual(r.statusCode, 200);
  assert.ok(hist(K).length <= 20, 'count cap: ' + hist(K).length);
  assert.strictEqual(hist('en_fake_other').length, 0, 'age cap removes rows older than 30 days');

  const L = 'en_fake_large';
  const big = { blob: 'x'.repeat(1100000) };
  await put({ key: L, value: big, baseVersion: null });
  for (let i = 0; i < 8; i++) {
    const v = db.kv.find((x) => x.key === L).version;
    await put({ key: L, value: Object.assign({ n: i }, big), baseVersion: v });
  }
  assert.strictEqual(hist(L).length, 5, 'large value keeps 5: ' + hist(L).length);
  // Trim requests: none when no snapshot row was inserted, some when one was.
  const trimCalls = [];
  const f0 = global.fetch;
  global.fetch = async (u, o = {}) => {
    const m = (o.method || 'GET').toUpperCase();
    if (String(u).includes('/kv_history') && (m === 'DELETE' || String(u).includes('offset='))) trimCalls.push(m + ' ' + u);
    return f0(u, o);
  };
  const T = 'en_fake_trim';
  await put({ key: T, value: { a: 1 }, baseVersion: null });
  assert.strictEqual(trimCalls.length, 0, 'new key: zero trim requests');
  await put({ key: T, value: { a: 1 }, baseVersion: 1 });
  assert.strictEqual(trimCalls.length, 0, 'equal value: zero trim requests');
  await put({ key: T, value: { a: 2 }, baseVersion: 2 });
  assert.ok(trimCalls.length >= 2, 'snapshot inserted: trim runs, got ' + trimCalls.length);
  global.fetch = f0;

  // Size cap counts UTF-8 bytes: 400000 x 3-byte chars = 1.2 MB bytes, 400000 chars.
  const M = 'en_fake_multibyte';
  const wide = { t: '€'.repeat(400000) };
  await put({ key: M, value: wide, baseVersion: null });
  for (let i = 0; i < 8; i++) {
    const v = db.kv.find((x) => x.key === M).version;
    await put({ key: M, value: Object.assign({ n: i }, wide), baseVersion: v });
  }
  assert.strictEqual(hist(M).length, 5, 'multibyte value counted in bytes, keeps 5: ' + hist(M).length);

  // ===================================================================================================================
  // Permanent change history (kv_changes, 2026-12-03, item 3ce20579). Synthetic bills only.
  // ===================================================================================================================
  const ChangeHistory = require('./app/change-history.js');
  const SyncClassification = require('./app/sync-classification.js');
  const UK = 'en_utility_cust_1'; // a bill key
  const bill = (id, extra) => Object.assign({ id, start: '2026-01-01', end: '2026-01-31', kwh: '1000', totalCost: '150.00' }, extra);
  const util = (bills, meterExtra) => ({ buildings: [{ id: 'b1', name: 'Main', meters: [Object.assign({ id: 'm1', label: 'Meter A', baseline: { start: '2025-01', end: '2025-12' }, bills }, meterExtra)] }] });
  const BILL1 = 'buildings/b1/meters/m1/bills/r1';
  const changes = (key) => db.kv_changes.filter((r) => r.key === (key || UK));
  const verOf = (key) => db.kv.find((x) => x.key === key).version;
  const save = (key, value, cause, email) => { currentEmail = email || 'tester@example.invalid'; return put({ key, value, baseVersion: verOf(key), cause }); };
  const check = (name, fn) => { fn(); console.log('PASS ' + name); };
  const errors = [];
  const realError = console.error;
  console.error = (...a) => { errors.push(a.join(' ')); };

  await put({ key: UK, value: util([bill('r1'), bill('r2', { kwh: '2000' })]), baseVersion: null, cause: 'Utility Data: first upload' });
  check('H0 a new bill key writes one key-created row, no per-record rows', () => {
    assert.strictEqual(changes().length, 1);
    assert.strictEqual(changes()[0].op, 'key-created');
    assert.strictEqual(changes()[0].version, 1);
  });

  // 1. one field edit = one 'changed' row with every column
  r = await save(UK, util([bill('r1', { kwh: '1500' }), bill('r2', { kwh: '2000' })]), 'Utility Data: edit bill', 'userb@example.invalid');
  assert.strictEqual(r.statusCode, 200);
  check('H1 a bill field edit by user B writes ONE changed row with key, version, path, field, old, new, verified email and cause', () => {
    const rows = changes().filter((x) => x.op === 'changed');
    assert.strictEqual(rows.length, 1);
    assert.deepStrictEqual(
      { key: rows[0].key, version: rows[0].version, record_path: rows[0].record_path, field: rows[0].field, old_value: rows[0].old_value, new_value: rows[0].new_value, changed_by: rows[0].changed_by, source: rows[0].source },
      { key: UK, version: 2, record_path: BILL1, field: 'kwh', old_value: '1000', new_value: '1500', changed_by: 'userb@example.invalid', source: 'Utility Data: edit bill' },
    );
    assert.strictEqual(rows[0].record_label, '2026-01-01 to 2026-01-31');
  });

  // 2. same value, derived, "_" fields, stamps, numeric spelling: 0 rows, no POST
  const baseline = changes().length;
  const postsBefore = calls.filter((c) => c.table === 'kv_changes' && c.method === 'POST').length;
  const noisy = util([bill('r1', { kwh: '1500', _flags: ['x'], _chargeParts: [1], updatedAt: 'now', totalCost: '150.0' }), bill('r2', { kwh: 2000 })], { _savingsCache: { a: 1 }, _reg: 5 });
  await save(UK, util([bill('r1', { kwh: '1500' }), bill('r2', { kwh: '2000' })]), 'x');
  r = await save(UK, noisy, 'Utility Data: recalc');
  check('H2 a save that changes only derived, "_" or stamp fields or a number spelling writes 0 rows and makes no insert', () => {
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(changes().length, baseline);
    assert.strictEqual(calls.filter((c) => c.table === 'kv_changes' && c.method === 'POST').length, postsBefore);
  });
  r = await save(UK, noisy, 'same again');
  check('H2b saving the identical value again writes 0 rows', () => assert.strictEqual(changes().length, baseline));

  // 3. add and delete a bill
  r = await save(UK, util([bill('r1', { kwh: '1500' }), bill('r2', { kwh: '2000' }), bill('r3', { kwh: '3000', _flags: ['z'] })]), 'Utility Data: add bill');
  const addedRows = changes().filter((x) => x.op === 'added');
  check('H3a adding a bill writes ONE added row with a snapshot (no "_" fields)', () => {
    assert.strictEqual(addedRows.length, 1);
    assert.strictEqual(addedRows[0].record_path, 'buildings/b1/meters/m1/bills/r3');
    assert.strictEqual(addedRows[0].new_value.kwh, '3000');
    assert.ok(!('_flags' in addedRows[0].new_value));
    assert.strictEqual(addedRows[0].old_value, null);
  });
  r = await save(UK, util([bill('r1', { kwh: '1500' }), bill('r2', { kwh: '2000' })]), 'Utility Data: delete bill');
  check('H3b deleting a bill writes ONE removed row with the old snapshot', () => {
    const rows = changes().filter((x) => x.op === 'removed');
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].old_value.kwh, '3000');
    assert.strictEqual(rows[0].new_value, null);
  });

  // 4. 409 then the merged re-send: only the sender's net change
  const staleVersion = verOf(UK);
  await save(UK, util([bill('r1', { kwh: '1500' }), bill('r2', { kwh: '2222' })]), 'Utility Data: edit bill', 'userb@example.invalid'); // B moves the key on
  const rowsBeforeConflict = changes().length;
  currentEmail = 'tester@example.invalid';
  r = await put({ key: UK, value: util([bill('r1', { kwh: '1600' }), bill('r2', { kwh: '2000' })]), baseVersion: staleVersion, cause: 'Utility Data: edit bill' });
  check('H4a a 409 writes no rows', () => {
    assert.strictEqual(r.statusCode, 409);
    assert.strictEqual(changes().length, rowsBeforeConflict);
  });
  r = await put({ key: UK, value: util([bill('r1', { kwh: '1600' }), bill('r2', { kwh: '2222' })]), baseVersion: verOf(UK), cause: 'Sync conflict: merged both versions' });
  check('H4b the merged re-send writes only the sender\'s net change (r1 kwh), not B\'s r2 change again', () => {
    const rows = changes().slice(rowsBeforeConflict);
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(rows.length, 1);
    assert.deepStrictEqual([rows[0].record_path, rows[0].field, rows[0].old_value, rows[0].new_value, rows[0].changed_by, rows[0].source], [BILL1, 'kwh', '1500', '1600', 'tester@example.invalid', 'Sync conflict: merged both versions']);
  });

  // 5. call counts: the same save of an untracked key and of a bill key make the same requests, except one kv_changes POST
  const countFor = async (key, v1, v2) => {
    await put({ key, value: v1, baseVersion: null, cause: 'c' });
    calls.length = 0;
    await put({ key, value: v2, baseVersion: 1, cause: 'c' });
    return calls.filter((c) => c.table !== 'kv_changes').map((c) => c.method + ' ' + c.table).join(',') + '|' + calls.filter((c) => c.table === 'kv_changes').length;
  };
  const untracked = await countFor('en_fake_count_plain', { a: 1 }, { a: 2 });
  const tracked = await countFor('en_utility_cust_count', util([bill('r1')]), util([bill('r1', { kwh: '9' })]));
  const trackedNoChange = await countFor('en_utility_cust_count2', util([bill('r1')]), util([bill('r1', { _flags: [1] })]));
  check('H5 requests per save are unchanged; kv_changes POST is +1 for a write with changes and 0 without', () => {
    assert.strictEqual(untracked.split('|')[0], tracked.split('|')[0], untracked + ' vs ' + tracked);
    assert.strictEqual(untracked.split('|')[1], '0');
    assert.strictEqual(tracked.split('|')[1], '1');
    assert.strictEqual(trackedNoChange.split('|')[1], '0');
  });

  // 6. insert failure after the PATCH
  const h6 = await (async () => {
    const k = 'en_utility_cust_fail';
    await put({ key: k, value: util([bill('r1')]), baseVersion: null, cause: 'c' });
    const ok = await put({ key: k, value: util([bill('r1', { kwh: '1' })]), baseVersion: 1, cause: 'c' });
    changesInsertFails = true;
    errors.length = 0;
    const failed = await put({ key: k, value: util([bill('r1', { kwh: '2' })]), baseVersion: 2, cause: 'c' });
    changesInsertFails = false;
    return { ok, failed, stored: db.kv.find((x) => x.key === k) };
  })();
  check('H6 an insert failure after the PATCH: same 200 response as without history, value stored, error logged with key and version', () => {
    assert.strictEqual(h6.failed.statusCode, 200);
    assert.strictEqual(h6.failed.body, JSON.stringify({ version: 3, hash: h6.stored.hash, deleted: false }));
    assert.deepStrictEqual(Object.keys(JSON.parse(h6.failed.body)), Object.keys(JSON.parse(h6.ok.body)));
    assert.strictEqual(h6.stored.version, 3);
    assert.strictEqual(h6.stored.value.buildings[0].meters[0].bills[0].kwh, '2');
    assert.ok(errors.some((e) => /change history insert failed/.test(e) && /en_utility_cust_fail/.test(e) && /version 3/.test(e)), errors.join(' | '));
  });

  console.error = realError;

  // 7. the kv_history trim never touches kv_changes (the fake throws on any DELETE or PATCH of kv_changes)
  const T7 = 'en_utility_cust_trim';
  await put({ key: T7, value: util([bill('r1')]), baseVersion: null, cause: 'c' });
  db.kv_changes.push({ id: db.nextId++, key: T7, version: 0, record_path: 'old', op: 'changed', field: 'f', old_value: 1, new_value: 2, changed_by: 'x', source: 's', changed_at: new Date(Date.now() - 400 * day).toISOString() });
  for (let i = 0; i < 25; i++) await put({ key: T7, value: util([bill('r1', { kwh: String(i) })]), baseVersion: i + 1, cause: 'c' });
  check('H7 25 saves trim kv_history to 20 rows and delete no kv_changes row (one 400-day-old row stays)', () => {
    assert.ok(hist(T7).length <= 20);
    assert.strictEqual(changes(T7).filter((x) => x.op === 'changed' && x.record_path !== 'old').length, 25, 'one row per save: ' + changes(T7).length);
    assert.ok(changes(T7).some((x) => x.record_path === 'old'));
    assert.ok(!calls.some((c) => c.table === 'kv_changes' && (c.method === 'DELETE' || c.method === 'PATCH')));
  });

  // 8. cap: over MAX records in one write = one summary row
  const CAP = ChangeHistory.MAX_CHANGED_RECORDS_PER_WRITE;
  const K8 = 'en_utility_cust_bulk';
  const many = (n, kwh) => util(Array.from({ length: n }, (_, i) => bill('r' + i, { kwh })));
  await put({ key: K8, value: many(CAP + 50, '1'), baseVersion: null, cause: 'c' });
  await put({ key: K8, value: many(CAP + 50, '2'), baseVersion: 1, cause: 'Restore from backup' });
  check('H8a more than ' + CAP + ' changed records in one write writes ONE key-bulk summary row', () => {
    const rows = changes(K8).filter((x) => x.version === 2);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].op, 'key-bulk');
    assert.strictEqual(rows[0].new_value.changedRecords, CAP + 50);
    assert.strictEqual(rows[0].source, 'Restore from backup');
  });
  const K8b = 'en_utility_cust_bulk_edge';
  await put({ key: K8b, value: many(CAP, '1'), baseVersion: null, cause: 'c' });
  await put({ key: K8b, value: many(CAP, '2'), baseVersion: 1, cause: 'c' });
  check('H8b exactly ' + CAP + ' changed records are listed one by one (the cap is "more than")', () => {
    const rows = changes(K8b).filter((x) => x.version === 2);
    assert.strictEqual(rows.length, CAP);
    assert.ok(rows.every((x) => x.op === 'changed'));
  });

  // 10. keys outside V1: 0 rows (and the value is never read by the diff)
  const outside = ['en_utility_audit_log', 'en_projects', 'en_cal_cfg_1', 'en_pdf_bills', 'en_agreement_config_1', 'en_utility_rates_backfilled_v2', 'en_fake_x'];
  for (const k of outside) {
    await put({ key: k, value: [{ id: 1, a: 1 }], baseVersion: null, cause: 'c' });
    await put({ key: k, value: [{ id: 1, a: 2 }], baseVersion: 1, cause: 'c' });
    await put({ key: k, deleted: true, baseVersion: 2, cause: 'c' });
  }
  check('H10a keys outside the bill keys write 0 rows (created, changed and deleted)', () => {
    outside.forEach((k) => assert.strictEqual(changes(k).length, 0, k));
  });
  check('H10b the diff reads no value of an untracked key (a value that throws on any access is never touched)', () => {
    const trap = new Proxy({}, { get() { throw new Error('value was read'); }, ownKeys() { throw new Error('value was read'); } });
    assert.deepStrictEqual(ChangeHistory.diffChanges('en_cal_cfg_1', trap, trap), []);
    assert.deepStrictEqual(ChangeHistory.buildRows({ key: 'en_projects', version: 2, kind: 'write', oldValue: trap, newValue: trap, changedBy: 'x', source: 's' }), []);
  });
  check('H10c the tracked keys are exactly en_utility_cust_<id> and en_utility_<digits>', () => {
    ['en_utility_cust_1', 'en_utility_cust_new_17', 'en_utility_123'].forEach((k) => assert.ok(ChangeHistory.isTrackedKey(k), k));
    ['en_utility_audit_log', 'en_utility_', 'en_utilityData', 'u1::en_utility_cust_1', 'en_utility_cust_', 'en_utility_12a'].forEach((k) => assert.ok(!ChangeHistory.isTrackedKey(k), k));
  });

  // 11. id rules
  check('H11 lists without ids are one value; duplicate ids fall back to one value (no wrong rows); ids match as text', () => {
    const diff = (a, b) => ChangeHistory.diffChanges(UK, a, b);
    const noIds = diff({ buildings: [{ id: 'b1', meters: [{ id: 'm1', setpoints: [{ n: 1 }, { n: 2 }] }] }] }, { buildings: [{ id: 'b1', meters: [{ id: 'm1', setpoints: [{ n: 1 }, { n: 3 }] }] }] });
    assert.strictEqual(noIds.length, 1);
    assert.strictEqual(noIds[0].field, 'setpoints');
    assert.strictEqual(noIds[0].recordPath, 'buildings/b1/meters/m1');
    const dup = diff(util([bill('r1'), bill('r1', { kwh: '5' })]), util([bill('r1'), bill('r1', { kwh: '6' })]));
    assert.strictEqual(dup.length, 1, JSON.stringify(dup));
    assert.strictEqual(dup[0].field, 'bills');
    assert.ok(!dup.some((x) => x.op === 'added' || x.op === 'removed'));
    const asText = diff(util([bill(7, { kwh: '1' })]), util([bill('7', { kwh: '2' })]));
    assert.deepStrictEqual(asText.map((x) => x.field), ['kwh']);
    const flat = diff(util([]), util([], { baseline: { start: '2025-02', end: '2025-12' } }));
    assert.deepStrictEqual(flat.map((x) => x.field), ['baseline.start']);
    assert.strictEqual(diff(util([bill('r1', { kwh: '75912.3040' })]), util([bill('r1', { kwh: 75912.304 })])).length, 0);
    assert.strictEqual(diff(util([bill('r1', { note: '' })]), util([bill('r1')])).length, 0);
    const big = diff(util([bill('r1', { x: 'a' })]), util([bill('r1', { x: 'b'.repeat(ChangeHistory.MAX_VALUE_CHARS + 10) })]));
    assert.strictEqual(big.length, 1);
    const built = ChangeHistory.buildRows({ key: UK, version: 2, kind: 'write', oldValue: util([bill('r1', { x: 'a' })]), newValue: util([bill('r1', { x: 'b'.repeat(ChangeHistory.MAX_VALUE_CHARS + 10) })]), changedBy: 'u', source: 's' });
    assert.strictEqual(built[0].new_value.truncated, true, 'a value over the cap is replaced by a placeholder');
  });

  // tombstone
  await put({ key: UK, deleted: true, baseVersion: verOf(UK), cause: 'Utility Data: delete' });
  check('H12 a tombstone of a bill key writes one key-deleted row', () => {
    const rows = changes().filter((x) => x.op === 'key-deleted');
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].changed_by, 'tester@example.invalid');
  });

  // GET ?history=
  const hget = (key, record) => handler({ httpMethod: 'GET', headers: { authorization: 'Bearer fake' }, queryStringParameters: { history: key, record } });
  const rowsFor = JSON.parse((await hget(UK, BILL1)).body).rows;
  check('H13 GET ?history=<key>&record=<path> returns the rows of that record, oldest first', () => {
    assert.deepStrictEqual(rowsFor.map((x) => [x.field, x.old_value, x.new_value]), [['kwh', '1000', '1500'], ['kwh', '1500', '1600']]);
    assert.ok(rowsFor.every((x) => x.record_path === BILL1));
    assert.deepStrictEqual(rowsFor.map((x) => x.version), rowsFor.map((x) => x.version).slice().sort((a, b) => a - b));
  });
  {
    const many = 'b/many';
    for (let i = 0; i < 1005; i++) db.kv_changes.push({ id: db.nextId++, key: UK, record_path: many, version: i, field: 'kwh', changed_at: '2026-01-01T00:00:00Z' });
    const got = JSON.parse((await hget(UK, many)).body).rows;
    assert.deepStrictEqual([got.length, got[0].version, got[got.length - 1].version], [1000, 5, 1004], 'the newest 1,000 rows, oldest first');
  }
  const bad1 = await hget('en_projects', 'x');
  const bad2 = await handler({ httpMethod: 'GET', headers: { authorization: 'Bearer fake' }, queryStringParameters: { history: UK } });
  assert.strictEqual(bad1.statusCode, 400);
  assert.strictEqual(bad2.statusCode, 400);
  const noAuth = await handler({ httpMethod: 'GET', headers: {}, queryStringParameters: { history: UK, record: BILL1 } });
  assert.strictEqual(noAuth.statusCode, 401, 'no token: refused before any read');
  // GET ?copy= : the merge base of a large key (app/db.js _serverCopyAt)
  const copyOf = (key, version) => handler({ httpMethod: 'GET', headers: { authorization: 'Bearer fake' }, queryStringParameters: { copy: key, version } });
  await put({ key: 'en_eqmatrix_900', value: { rows: [{ id: 'u1' }] }, baseVersion: null });
  await put({ key: 'en_eqmatrix_900', value: { rows: [{ id: 'u1' }, { id: 'u2' }] }, baseVersion: 1 });
  const first = await copyOf('en_eqmatrix_900', '1');
  assert.deepStrictEqual([first.statusCode, JSON.parse(first.body)], [200, { found: true, value: { rows: [{ id: 'u1' }] } }], 'the value that the second save replaced');
  assert.deepStrictEqual(JSON.parse((await copyOf('en_eqmatrix_900', '2')).body), { found: false }, 'the present version is not an older copy');
  assert.deepStrictEqual(JSON.parse((await copyOf('en_eqmatrix_901', '1')).body), { found: false });
  for (const bad of ['', 'x', '1.5', undefined]) assert.strictEqual((await copyOf('en_eqmatrix_900', bad)).statusCode, 400, 'version ' + bad);
  const copyNoAuth = await handler({ httpMethod: 'GET', headers: {}, queryStringParameters: { copy: 'en_eqmatrix_900', version: '1' } });
  assert.strictEqual(copyNoAuth.statusCode, 401, 'no token: refused before any read');
  console.log('PASS H14 GET ?copy=<key>&version=<n> gives the replaced value; refuses a bad version (400) and a request with no token (401)');

  {
    // GET ?keys= : the page writes "who saved the value that was replaced" from this answer (app/db.js, a save that waited)
    currentEmail = 'userb@example.invalid';
    await put({ key: 'en_batch_writer', value: { n: 1 }, baseVersion: null, cause: 'Test: edit' });
    currentEmail = 'tester@example.invalid';
    const [row] = JSON.parse((await handler({ httpMethod: 'GET', headers: { authorization: 'Bearer fake' }, queryStringParameters: { keys: 'en_batch_writer' } })).body);
    assert.deepStrictEqual([row.value, row.version, row.deleted, row.updatedBy], [{ n: 1 }, 1, false, 'userb@example.invalid']);
    assert.ok(Date.parse(row.updatedAt) > 0, 'the time of the save');
    console.log('PASS H15 GET ?keys= gives the account and the time of the last save of each value');
  }

  console.log('PASS H13b the history route refuses an untracked key (400), a missing record (400) and a request with no token (401)');

  console.log('kv-sync history: all tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
