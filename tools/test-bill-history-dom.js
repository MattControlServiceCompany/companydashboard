// test-bill-history-dom.js (2026-12-03, item 3ce20579): the History section of the real Edit Billing Period window.
// Synthetic data, headless bundled Chromium, file:// copy of the site. The kv-sync history route is answered by this test (no network).
// Checks: the request names the bill key and the bill path; "Value when history began" first, then each change in time order with
// user and time; an added bill shows its snapshot; a bill with no rows gets a plain sentence; a failed read gets a plain sentence;
// all text escaped; no horizontal overflow in the section; a new bill (no row yet) has no History section.
// Run: CH_TMP_ROOT=<scratch dir> node tools/test-bill-history-dom.js [screenshotDir]
const path = require('path');
const { launchBrowser } = require('./launch-browser.js');
const REPO = path.resolve(__dirname, '..');
const SITE = 'file:///' + REPO.split(path.sep).join('/') + '/energy-department.html';
const SHOTS = process.argv[2] || '';
const PID = 999000444;
const CID = 'cust_' + PID;
const seed = {
  en_projects: [{ id: PID, name: 'SYNTH PROJECT', client: 'Synth', customerId: CID, status: 'active', scope: { buildingIds: ['bSyn1'], meterExcludeIds: [] }, savingsData: { measures: [] } }],
  en_customers: [{ id: CID, name: 'Synth Customer' }],
  ['en_utility_' + CID]: {
    buildings: [
      {
        id: 'bSyn1',
        name: 'Synth Hall',
        addr: '1 Test St',
        meters: [
          {
            id: 'mElec1',
            commodity: 'Electric',
            provider: 'SynElectric',
            account: '1000200030',
            bills: [
              { id: 'rChanged', start: '2026-08-06', end: '2026-09-05', kwh: 1500, totalCost: 150 },
              { id: 'rNone', start: '2026-09-06', end: '2026-10-05', kwh: 1000, totalCost: 100 },
              { id: 'rAdded', start: '2026-10-06', end: '2026-11-05', kwh: 2000, totalCost: 200 },
              {
                id: 'rCorr',
                start: '2026-07-06',
                end: '2026-08-05',
                kwh: 1100,
                totalCost: 110,
                startRead: 500,
                _auto_corrected_startRead: { original: '5000', corrected: 500, reason: 'Re-read from the PDF <u>page</u>' },
                _userCorrected_kwh: { original: 900, corrected: 1100, ts: '1790000000000', by: 'c@example.invalid' },
              },
              { id: 'rFail', start: '2026-11-06', end: '2026-12-05', kwh: 900, totalCost: 90 },
            ],
          },
        ],
      },
    ],
  },
  en_pdf_bills: [],
  ch_settings: { showQuickStart: false },
  ch_theme: 'dark',
  ch_activeView: 'projects',
  ch_user: { name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false },
};
const row = (o) => Object.assign({ op: 'changed', version: 2, changed_by: 'a@example.invalid', source: 'Utility Data: edit bill', changed_at: '2026-11-20T15:04:00Z' }, o);
const ROWS = {
  rChanged: [
    row({ field: 'kwh', old_value: '1000', new_value: '1200', changed_at: '2026-11-20T15:04:00Z' }),
    row({ field: 'totalCost', old_value: '100', new_value: '120', changed_by: 'b<i>x@example.invalid', source: 'Utility Data: edit <b>bill</b>', changed_at: '2026-11-21T09:30:00Z' }),
    row({ field: 'kwh', old_value: '1200', new_value: '1500', changed_by: 'b@example.invalid', source: 'Sync conflict: merged both versions', changed_at: '2026-11-22T10:00:00Z' }),
  ],
  rNone: [],
  rAdded: [row({ op: 'added', field: null, old_value: null, new_value: { id: 'rAdded', start: '2026-10-06', end: '2026-11-05', kwh: '2000', totalCost: '200', account: '1000200030' }, source: 'PDF import' })],
};
let pass = 0;
const failures = [];
const ok = (c, l) => (c ? pass++ : failures.push(l));

(async () => {
  const ctx = await launchBrowser('bill-history', { viewport: { width: 1920, height: 1080 } });
  try {
    const page = await ctx.newPage();
    const errs = [];
    const requests = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    // Chromium blocks fetch from a file:// page to the Function URL before any route sees it, so the page's fetch is wrapped:
    // history requests are answered here and logged; every other request passes through untouched.
    await page.exposeFunction('__historyRequest', (key, record) => {
      requests.push({ key, record });
      const id = record.split('/').pop();
      return id === 'rFail' ? { status: 500, body: { error: 'x' } } : { status: 200, body: { rows: ROWS[id] || [] } };
    });
    await page.addInitScript(() => {
      const realFetch = window.fetch;
      window.fetch = async function (url, opts) {
        const u = String(url);
        const m = /kv-sync\?history=([^&]*)&record=(.*)$/.exec(u);
        if (!m) return realFetch.apply(this, arguments);
        const answer = await window.__historyRequest(decodeURIComponent(m[1]), decodeURIComponent(m[2]));
        return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
      };
    });
    await page.addInitScript((d) => {
      if (window.sessionStorage.getItem('seeded')) return;
      window.sessionStorage.setItem('seeded', '1');
      for (const k in d) window.localStorage.setItem(k, JSON.stringify(d[k]));
    }, seed);
    await page.goto(SITE);
    await page.waitForTimeout(2500);
    const open = async (billId) => {
      await page.evaluate(
        ([pid, id]) => {
          loadUtilityData();
          udSelProjId = pid;
          udSelBldgId = 'bSyn1';
          openBillModal('mElec1', id);
        },
        [PID, billId],
      );
      await page.waitForTimeout(500);
      return page.evaluate(() => {
        const el = document.getElementById('billHistoryBody');
        return el ? { html: el.innerHTML, text: el.innerText, over: el.scrollWidth > el.clientWidth + 1 } : null;
      });
    };
    // 1. changed bill
    let r = await open('rChanged');
    ok(r && /Value when history began/.test(r.text), '1: shows "Value when history began": ' + (r && r.text));
    ok(requests[0] && requests[0].key === 'en_utility_' + CID && requests[0].record === 'buildings/bSyn1/meters/mElec1/bills/rChanged', '1: request key and path: ' + JSON.stringify(requests[0]));
    ok(r && r.text.indexOf('Value when history began') < r.text.indexOf('Changes'), '1: began first, then Changes');
    const t = r ? r.text : '';
    ok(t.indexOf('a@example.invalid') < t.indexOf('Sync conflict') && t.indexOf('b<i>x@example.invalid') < t.indexOf('b@example.invalid'), '1: changes in time order with user: ' + t);
    ok(/Nov 20, 2026/.test(t) && /Nov 22, 2026/.test(t), '1: each change shows its date');
    ok(r && !/<i>|<b>bill/.test(r.html), '1: user and source text is escaped');
    ok(/b<i>x@example\.invalid/.test(t) && /edit <b>bill<\/b>/.test(t), '1: escaped text is shown as text');
    ok(/\$100\.00/.test(t) && /\$120\.00/.test(t) && /1,200/.test(t), '1: currency and number formats: ' + t);
    ok(r && !r.over, '1: no horizontal overflow in the section');
    if (SHOTS) {
      for (const w of [1920, 1366]) {
        await page.setViewportSize({ width: w, height: 1000 });
        await page.waitForTimeout(300);
        await page.evaluate(() => document.getElementById('billHistoryBody').scrollIntoView({ block: 'center' }));
        await page.screenshot({ path: path.join(SHOTS, '2026-12-03-bill-history-changed-' + w + '.png') });
      }
      await page.setViewportSize({ width: 1920, height: 1080 });
    }
    // 2. no rows
    r = await open('rNone');
    ok(r && /No changes have been recorded for this bill since change history began\./.test(r.text) && !/Correction recorded/.test(r.text), '2: plain sentence only, when no corrections and no history: ' + (r && r.text));
    // 3. added bill
    r = await open('rAdded');
    ok(r && /Added: original values/.test(r.text) && /Added by a@example\.invalid/.test(r.text) && !/Value when history began/.test(r.text), '3: added snapshot first: ' + (r && r.text));
    ok(r && /2,000/.test(r.text) && /\$200\.00/.test(r.text), '3: snapshot values formatted');
    if (SHOTS) {
      await page.evaluate(() => document.getElementById('billHistoryBody').scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: path.join(SHOTS, '2026-12-03-bill-history-added-1920.png') });
    }
    // 3b. old corrections stored on the bill (no recorded rows): both reasons shown, plain label, escaped
    r = await open('rCorr');
    ok(r && /Correction recorded on the bill \(before change history\)/.test(r.text), '3b: plain label for corrections on the bill: ' + (r && r.text));
    ok(r && /Start Read/.test(r.text) && /Re-read from the PDF <u>page<\/u>/.test(r.text) && !/<u>page/.test(r.html), '3b: automatic correction shows its reason, escaped: ' + (r && r.text));
    ok(r && /Changed by a user \(c@example\.invalid\)/.test(r.text) && /2026-/.test(r.text) && /900/.test(r.text) && /1,100/.test(r.text), '3b: user correction shows who, date and values: ' + (r && r.text));
    ok(r && /5,000/.test(r.text) && /Original value/i.test(r.text), '3b: original value shown');
    ok(r && /No changes have been recorded for this bill/.test(r.text), '3b: recorded history is still empty for it');
    if (SHOTS) {
      await page.evaluate(() => document.getElementById('billHistoryBody').scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: path.join(SHOTS, '2026-12-03-bill-history-corrections-1920.png') });
    }
    // 4. failed read
    r = await open('rFail');
    ok(r && /Change history could not be loaded/.test(r.text), '4: plain sentence when the read fails: ' + (r && r.text));
    // 5. a new bill has no history section
    await page.evaluate((pid) => {
      udSelProjId = pid;
      udSelBldgId = 'bSyn1';
      openBillModal('mElec1', null);
    }, PID);
    await page.waitForTimeout(300);
    ok(await page.evaluate(() => !document.getElementById('billHistoryBody')), '5: a new bill (not saved yet) has no History section');
    ok(errs.length === 0, 'page errors: ' + errs.join(' | '));
  } finally {
    await ctx.close();
  }
  console.log(pass + ' passed, ' + failures.length + ' failed');
  failures.forEach((f) => console.log('FAIL ' + f));
  process.exit(failures.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
