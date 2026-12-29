'use strict';
// Synthetic test: pdf-sync.js compares a same-size re-PUT with the sha256 stored at upload (object metadata), not a download.
// An old object with no stored hash still gets the download compare. No network: fetch is an in-memory fake of Supabase Storage; jose is stubbed.
const assert = require('assert');
const crypto = require('crypto');
const Module = require('module');
process.env.SUPABASE_URL = 'https://example.invalid';
process.env.SUPABASE_SECRET_KEY = 'test-key';
const origLoad = Module._load;
Module._load = function (req, ...a) {
  if (req === 'jose') return { jwtVerify: async () => ({ payload: { email: 'tester@example.invalid' } }), createRemoteJWKSet: () => ({}) };
  return origLoad.call(this, req, ...a);
};
const { handler } = require('./netlify/functions/pdf-sync.js');

const store = new Map(); // object path -> { buf, meta }
let reqs = []; // { method, kind: 'upload'|'range'|'full'|'info', path, metaHeader }
const resp = (status, body, headers) => ({
  ok: status < 300,
  status,
  headers: { get: (h) => (headers || {})[h.toLowerCase()] || null },
  arrayBuffer: async () => { const b = body || Buffer.alloc(0); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); },
  json: async () => body,
  text: async () => (Buffer.isBuffer(body) ? body.toString() : JSON.stringify(body || {})),
});
global.fetch = async (url, opts = {}) => {
  const u = new URL(String(url));
  const m = (opts.method || 'GET').toUpperCase();
  if (u.pathname === '/rest/v1/ch_authorized_users') return resp(200, [{ email: 'tester@example.invalid' }]); // the user list
  const info = /^\/storage\/v1\/object\/info\/pdf_blobs\/(.+)$/.exec(u.pathname);
  const obj = /^\/storage\/v1\/object\/pdf_blobs\/(.+)$/.exec(u.pathname);
  if (info) {
    reqs.push({ method: m, kind: 'info', path: info[1] });
    const o = store.get(info[1]);
    if (!o) return resp(404, { error: 'not_found' });
    return resp(200, { name: info[1], size: o.buf.length, user_metadata: o.meta || null });
  }
  if (obj && m === 'POST') {
    const path = obj[1];
    const h = opts.headers || {};
    reqs.push({ method: m, kind: 'upload', path, metaHeader: h['x-metadata'] });
    if (store.has(path) && h['x-upsert'] !== 'true') return resp(409, { error: 'Duplicate' });
    store.set(path, { buf: Buffer.from(opts.body), meta: h['x-metadata'] ? JSON.parse(Buffer.from(h['x-metadata'], 'base64').toString()) : undefined });
    return resp(200, {});
  }
  if (obj && m === 'GET') {
    const path = obj[1];
    const o = store.get(path);
    const range = (opts.headers || {}).Range;
    reqs.push({ method: m, kind: range ? 'range' : 'full', path });
    if (!o) return resp(404, { error: 'not_found' });
    if (range) {
      const [a, b] = range.replace('bytes=', '').split('-').map(Number);
      return resp(206, o.buf.slice(a, b + 1), { 'content-range': `bytes ${a}-${Math.min(b, o.buf.length - 1)}/${o.buf.length}` });
    }
    return resp(200, o.buf);
  }
  if (m === 'DELETE') return resp(200, {});
  throw new Error('unexpected ' + m + ' ' + url);
};

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const put = (buf, key) => handler({ httpMethod: 'PUT', headers: { authorization: 'Bearer fake' }, body: JSON.stringify({ key, base64: buf.toString('base64'), sha256: sha(buf) }) });
const fulls = () => reqs.filter((r) => r.kind === 'full').length;
let pass = 0;
const check = async (name, fn) => { reqs = []; await fn(); pass++; console.log('PASS ' + name); };

(async () => {
  const A = Buffer.from('%PDF-synthetic-A-0123456789');
  const B = Buffer.from('%PDF-synthetic-B-0123456789'); // same size, other bytes
  assert.strictEqual(A.length, B.length);

  await check('P1 a new object is uploaded with its sha256 as object metadata', async () => {
    const r = await put(A, 'doc-one');
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(JSON.parse(r.body).noop, false);
    const up = reqs.find((x) => x.kind === 'upload');
    assert.ok(up.metaHeader, 'x-metadata header sent');
    assert.deepStrictEqual(JSON.parse(Buffer.from(up.metaHeader, 'base64').toString()), { sha256: sha(A) });
  });

  await check('P2 same bytes again: noop 200 with NO full download', async () => {
    const r = await put(A, 'doc-one');
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(JSON.parse(r.body).noop, true);
    assert.strictEqual(fulls(), 0, 'no full GET of the object');
  });

  await check('P3 same size, other bytes: 409 with NO full download', async () => {
    const r = await put(B, 'doc-one');
    assert.strictEqual(r.statusCode, 409);
    assert.strictEqual(fulls(), 0, 'no full GET of the object');
  });

  await check('P4 other size: 409 with no info read and no full download', async () => {
    const r = await put(Buffer.concat([A, Buffer.from('x')]), 'doc-one');
    assert.strictEqual(r.statusCode, 409);
    assert.strictEqual(fulls(), 0);
    assert.strictEqual(reqs.filter((x) => x.kind === 'info').length, 0);
  });

  store.set('doc-old', { buf: Buffer.from(A) }); // an old object: no stored hash
  await check('P5 old object without a stored hash, same bytes: noop 200 by the download compare', async () => {
    const r = await put(A, 'doc-old');
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(JSON.parse(r.body).noop, true);
    assert.strictEqual(fulls(), 1, 'one full GET (fallback)');
  });

  await check('P6 old object without a stored hash, same size other bytes: 409 by the download compare', async () => {
    const r = await put(B, 'doc-old');
    assert.strictEqual(r.statusCode, 409);
    assert.strictEqual(fulls(), 1);
  });

  await check('P7 a key that leaves the store folder or cuts the address is refused before any storage request', async () => {
    const get = (key) => handler({ httpMethod: 'GET', headers: { authorization: 'Bearer fake' }, queryStringParameters: { key } });
    for (const key of ['../other/x', 'a/../../b', 'a/%2E%2E/b', 'a%2Fb', 'a/./b', '/a', 'a//b', 'a?b', 'a#b', 'a b', 'a%', { a: 1 }]) {
      assert.strictEqual((await put(A, key)).statusCode, 400, 'PUT ' + JSON.stringify(key));
      assert.strictEqual((await get(key)).statusCode, 400, 'GET ' + JSON.stringify(key));
    }
    const chunk = await handler({ httpMethod: 'PUT', headers: { authorization: 'Bearer fake' }, body: JSON.stringify({ key: 'doc-x', uploadId: '..', chunkIndex: 0, totalChunks: 2, chunkBase64: 'AA==', finalSha256: 'x' }) });
    assert.strictEqual(chunk.statusCode, 400, 'the upload id is a part of the address too');
    assert.strictEqual(reqs.length, 0);
  });

  await check('P8 each kind of key that the app writes is accepted', async () => {
    for (const key of ['en_pdf_shared_0123456789abcdef', 'en_pdf_file_r1_28', 'pictures/1/abc', 'trend/1/b1/Air%20Handler%201/abc', 'backup/server_5Fone/abc'])
      assert.strictEqual((await put(A, key)).statusCode, 200, key);
  });

  console.log('pdf-sync stored hash: ' + pass + ' passed');
})().catch((e) => { console.error(e); process.exit(1); });
