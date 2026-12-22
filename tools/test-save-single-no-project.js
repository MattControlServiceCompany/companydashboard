// Backlog f0daf620: a single bill saved with NO project chosen must still land on the meter whose account it matches.
// Synthetic data (shape of the failed save: electric, account on a meter of a project, period after the last stored bill).
// A bill whose account is on no meter stays in Saved Bills, and its message says in plain words what to do.
const path = require('path');
const { launchBrowser } = require('./launch-browser.js');
const REPO = path.resolve(__dirname, '..');
const SITE = 'file:///' + REPO.split(String.fromCharCode(92)).join('/') + '/energy-department.html';
let pass = 0;
const failures = [];
const ok = (c, l) => (c ? pass++ : failures.push(l));

(async () => {
  const context = await launchBrowser('save-single-no-project');
  try {
    await context.route(/^https?:/, (r) => r.abort());
    const page = await context.newPage();
    await page.addInitScript(() => {
      localStorage.setItem('ch_settings', JSON.stringify({ showQuickStart: false }));
      localStorage.setItem('ch_backend_mode', 'off');
      localStorage.setItem('ch_user', JSON.stringify({ name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false }));
    });
    await page.goto(SITE);
    await page.waitForTimeout(2500);
    await page.evaluate(() => sv('pdf'));
    const r = await page.evaluate(async () => {
      const P = { id: 990011, name: 'ZZ Synthetic District', customerId: 'cust_990011' };
      projects = projects.filter((p) => p.id !== P.id).concat([P]);
      utilityData['cust_990011'] = {
        buildings: [
          {
            id: 'zb1', name: 'Synth Middle', addr: '505 East Test Street, Testville, KS 66000',
            meters: [{ id: 'zm1', commodity: 'Electric', account: '123456789', maddr: '505 E Test',
              bills: [{ id: 'old1', start: '2026-07-29', end: '2026-08-27', kwh: '1000', totalCost: '100' }] }],
          },
        ],
      };
      await sset('en_pdf_bills', []);
      const bill = (acct) => ({
        UtilityCompany: 'Test Utility', Commodity: 'Electric', AccountNumber: acct, ServiceAddress: '505 E TEST TESTVILLE KS',
        BillingPeriodStart: '09/28/2026', BillingPeriodEnd: '10/27/2026', RateSchedule: '2LGSE',
        kWhConsumed: '72026.28', TotalCurrentCharges: '6000.00', CustomerName: 'SYNTH USD',
      });
      const out = {};
      pdfB64 = btoa('%PDF-1.4 synthetic one page file');
      out.matched = await _saveSinglePDFBill(bill('123456789'), null);
      out.meterBills = utilityData['cust_990011'].buildings[0].meters[0].bills.length;
      const landed = utilityData['cust_990011'].buildings[0].meters[0].bills.find((b) => b.id !== 'old1') || {};
      const record = (await sget('en_pdf_bills', [])).find((b) => b.AccountNumber === '123456789') || {};
      out.link = { row: landed.pdfKey, rowHas: landed.hasPDF, record: record.pdfKey, file: landed.pdfKey ? (await pdfLoad(landed.pdfKey)) === pdfB64 : false };
      out.matchedNeedsMeter = _saveResultNeedsMeter(out.matched);
      out.other = await _saveSinglePDFBill(bill('8000000002'), null);
      out.otherNeedsMeter = _saveResultNeedsMeter(out.other);
      out.otherText = _saveResultDest(out.other);
      return out;
    });
    ok(typeof r.matched === 'string' && /ZZ Synthetic District → Synth Middle → Electric/.test(r.matched), 'no project chosen: the bill lands on the meter of its account: ' + r.matched);
    ok(r.meterBills === 2, 'the meter has the new bill: ' + r.meterBills + ' bills');
    ok(/^en_pdf_shared_[0-9a-f]{16}$/.test(r.link.row || '') && r.link.rowHas === true && r.link.file === true, 'the meter row links the stored PDF: ' + JSON.stringify(r.link));
    ok(r.link.record === undefined || r.link.record === r.link.row, 'the Saved Bills record has the same PDF link: ' + JSON.stringify(r.link));
    ok(r.matchedNeedsMeter === false, 'a landed bill is not reported as needing a meter');
    ok(r.otherNeedsMeter === true, 'an account on no meter stays in Saved Bills: ' + r.other);
    ok(/saved in Saved Bills/.test(r.otherText) && /not on a meter yet/.test(r.otherText) && /choose its meter/.test(r.otherText) && !/Open the Saved Bills tab/.test(r.otherText), 'plain message: ' + r.otherText);
  } finally {
    await context.close();
  }
  console.log('test-save-single-no-project: ' + pass + ' passed, ' + failures.length + ' failed');
  failures.forEach((f) => console.log('  FAIL ' + f));
  process.exit(failures.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
