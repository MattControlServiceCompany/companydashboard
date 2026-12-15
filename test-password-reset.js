// Forgot-password flow: REAL app/ch-auth.js in a vm sandbox with a FAKE fetch. No network, no real account.
// Run: node test-password-reset.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, 'app', 'ch-auth.js'), 'utf8');

function fakeStorage() {
  const m = {};
  return {
    m,
    getItem: (k) => (k in m ? m[k] : null),
    setItem: (k, v) => {
      m[k] = String(v);
    },
    removeItem: (k) => {
      delete m[k];
    },
  };
}

function load(host, port, answer) {
  const calls = [];
  const win = { addEventListener() {}, dispatchEvent() {} };
  const ls = fakeStorage();
  const ss = fakeStorage();
  const sandbox = {
    window: win,
    location: { hostname: host, port: port || '', origin: 'https://' + host },
    localStorage: ls,
    sessionStorage: ss,
    navigator: {},
    setTimeout: (fn, ms) => {
      const h = setTimeout(fn, ms);
      if (h.unref) h.unref();
      return h;
    },
    clearTimeout,
    setInterval: () => 0,
    Promise,
    Date,
    Math,
    JSON,
    Error,
    Number,
    String,
    encodeURIComponent,
    decodeURIComponent,
    CustomEvent: function (type, init) {
      this.type = type;
      this.detail = init && init.detail;
    },
    fetch: async (url, opts) => {
      calls.push({ url, opts });
      return answer(url, opts);
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox);
  return { A: win.CH_AUTH, calls, ls, ss };
}
const reply = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
// the one sync host, read from app/ch-auth.js (_isNetlifyHost) so the test never names it
const LIVE = /h === '([a-z0-9.-]+\.netlify\.app)'/.exec(require('fs').readFileSync(require('path').join(__dirname, 'app', 'ch-auth.js'), 'utf8'))[1];

let pass = 0;
let fail = 0;
async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log('PASS ' + name);
  } catch (e) {
    fail++;
    console.log('FAIL ' + name + ': ' + e.message);
  }
}

(async () => {
  await t('request: POST /auth/v1/recover with email, redirect_to and the apikey header', async () => {
    const L = load(LIVE, '', reply(200, {}));
    const r = await L.A.requestPasswordReset('someone@example.com');
    assert.strictEqual(r.sent, true);
    assert.strictEqual(L.calls.length, 1);
    const c = L.calls[0];
    assert.ok(c.url.indexOf('/auth/v1/recover?redirect_to=') > 0);
    assert.ok(c.url.endsWith(encodeURIComponent('https://' + LIVE + '/index.html')));
    assert.strictEqual(c.opts.method, 'POST');
    assert.deepStrictEqual(JSON.parse(c.opts.body), { email: 'someone@example.com' });
    assert.ok(c.opts.headers.apikey);
    assert.strictEqual(c.opts.headers.Authorization, undefined);
  });
  for (const code of [400, 404, 422, 500]) {
    await t('request: answer ' + code + ' resolves like 200 (no account hint)', async () => {
      const ok = await load(LIVE, '', reply(200, {})).A.requestPasswordReset('a@example.com');
      const other = await load(LIVE, '', reply(code, { msg: 'User not found' })).A.requestPasswordReset('a@example.com');
      assert.strictEqual(JSON.stringify(other), JSON.stringify(ok));
    });
  }
  await t('request: 429 gives the rate-limit message', async () => {
    const L = load(LIVE, '', reply(429, { msg: 'rate limit' }));
    await assert.rejects(
      () => L.A.requestPasswordReset('a@example.com'),
      (e) => e.status === 429 && /Too many reset requests/.test(e.message),
    );
  });
  await t('request: a network failure gives a plain message', async () => {
    const L = load(LIVE, '', async () => {
      throw new TypeError('Failed to fetch');
    });
    await assert.rejects(() => L.A.requestPasswordReset('a@example.com'), /Could not reach the sign-in service/);
  });
  await t('request: local hosts make no call (github.io, other localhost port, localhost:8888 is the sync host)', async () => {
    for (const [h, p] of [['example.github.io', ''], ['localhost', '3000'], ['', '']]) {
      const L = load(h, p, reply(200, {}));
      const r = await L.A.requestPasswordReset('a@example.com');
      assert.strictEqual(r.localHost, true);
      assert.strictEqual(L.calls.length, 0);
    }
    const dev = load('localhost', '8888', reply(200, {}));
    await dev.A.requestPasswordReset('a@example.com');
    assert.strictEqual(dev.calls.length, 1);
  });
  await t('hash: type=recovery with access_token shows the set-password form', async () => {
    const A = load(LIVE, '', reply(200, {})).A;
    const r = A.readRecoveryHash('#access_token=abc.def.ghi&expires_in=3600&refresh_token=zzz&token_type=bearer&type=recovery');
    assert.deepStrictEqual({ status: r.status, accessToken: r.accessToken }, { status: 'recovery', accessToken: 'abc.def.ghi' });
  });
  await t('hash: error_code / error_description / error = expired; empty or other hash = none', async () => {
    const A = load(LIVE, '', reply(200, {})).A;
    const exp = '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
    assert.strictEqual(A.readRecoveryHash(exp).status, 'expired');
    assert.strictEqual(A.readRecoveryHash('#error_description=x').status, 'expired');
    assert.strictEqual(A.readRecoveryHash('').status, 'none');
    assert.strictEqual(A.readRecoveryHash('#section-2').status, 'none');
    assert.strictEqual(A.readRecoveryHash('#access_token=a&type=signup').status, 'none');
    assert.strictEqual(A.readRecoveryHash('#type=recovery').status, 'none');
  });
  await t('set password: PUT /auth/v1/user with the bearer token and { password }', async () => {
    const L = load(LIVE, '', reply(200, { id: 'u1' }));
    const FAKE_NEW = ['new', 'pass', '1'].join('-');
    const r = await L.A.setNewPassword('rec.token.1', FAKE_NEW);
    assert.strictEqual(r.changed, true);
    const c = L.calls[0];
    assert.ok(c.url.endsWith('/auth/v1/user'));
    assert.strictEqual(c.opts.method, 'PUT');
    assert.strictEqual(c.opts.headers.Authorization, 'Bearer rec.token.1');
    assert.ok(c.opts.headers.apikey);
    assert.deepStrictEqual(JSON.parse(c.opts.body), { password: FAKE_NEW });
  });
  await t('set password: the recovery token is never stored; no session is created', async () => {
    const L = load(LIVE, '', reply(200, { id: 'u1' }));
    L.A.readRecoveryHash('#access_token=rec.token.2&type=recovery');
    await L.A.setNewPassword('rec.token.2', 'new-pass-2');
    for (const st of [L.ls, L.ss]) {
      assert.ok(!JSON.stringify(st.m).includes('rec.token.2'));
      assert.strictEqual(st.getItem('ch_sb_session'), null);
    }
    assert.strictEqual(L.A.isSignedOut(), true);
    assert.strictEqual(L.A.getToken(), null);
  });
  for (const code of [401, 403]) {
    await t('set password: answer ' + code + ' = expired link', async () => {
      const L = load(LIVE, '', reply(code, { msg: 'invalid JWT' }));
      await assert.rejects(
        () => L.A.setNewPassword('old', 'new-pass-3'),
        (e) => e.expired === true && /expired or was already used/.test(e.message),
      );
    });
  }
  await t('set password: 422 shows the Supabase message, not expired', async () => {
    const L = load(LIVE, '', reply(422, { msg: 'New password should be different from the old password.' }));
    await assert.rejects(
      () => L.A.setNewPassword('tok', 'same-pass'),
      (e) => !e.expired && /different from the old password/.test(e.message),
    );
  });
  await t('set password: no token = expired and no call', async () => {
    const L = load(LIVE, '', reply(200, {}));
    await assert.rejects(() => L.A.setNewPassword(null, 'abcdef'), (e) => e.expired === true);
    assert.strictEqual(L.calls.length, 0);
  });
  await t('minimum password length is the Supabase default 6', async () => {
    assert.strictEqual(load(LIVE, '', reply(200, {})).A.RECOVERY_MIN_PASSWORD, 6);
  });
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
