// test-ocr-already-extracted-2026-12-14.js — PDF / OCR: a file that was extracted before shows a popup (synthetic data,
// headless Chromium). Real file input; the two extraction entry points are replaced by recorders.
//   1. New file: no popup, extraction starts, the extraction time is recorded.
//   2. Same file again, its bill saved on a meter: popup with file name, time, account, period, "Saved".
//      A second recorded bill that is not saved reads "Not saved".
//   3. Cancel: popup closes, extraction does not start. Extract again: extraction starts, time is updated.
//   4. A different file: no popup. A renamed copy of the first file (same content): popup.
//   5. Stored bills are not changed by any of this.
const fs = require('fs');
const path = require('path');
const { launchBrowser } = require('./launch-browser.js');
const REPO = path.resolve(__dirname, '..');
const SITE = 'file:///' + REPO.split(String.fromCharCode(92)).join('/') + '/energy-department.html';
let pass = 0;
const failures = [];
const ok = (c, l) => (c ? pass++ : failures.push(l));

const TMP = process.env.CH_TMP_ROOT || path.join(REPO, 'tmp-test-already-extracted');
fs.mkdirSync(TMP, { recursive: true });
const fileA = path.join(TMP, 'synthetic-bill-a.pdf');
const fileACopy = path.join(TMP, 'synthetic-bill-a-renamed.pdf');
const fileB = path.join(TMP, 'synthetic-bill-b.pdf');
fs.writeFileSync(fileA, '%PDF-1.4 synthetic file A ' + 'a'.repeat(200));
fs.writeFileSync(fileACopy, fs.readFileSync(fileA));
fs.writeFileSync(fileB, '%PDF-1.4 synthetic file B ' + 'b'.repeat(300));

function seed() {
  const P = { id: 990001, name: 'ZZ Synthetic Customer', customerId: 'cust_990001' };
  projects = projects.filter((p) => p.id !== P.id).concat([P]);
  sset('en_projects', projects);
  utilityData['cust_990001'] = {
    buildings: [
      {
        id: 'zb1',
        name: 'Synth Building',
        addr: '100 Test Ave',
        meters: [
          {
            id: 'zm1',
            commodity: 'Electric',
            account: 'TST-0001',
            bills: [{ id: 'zbill1', start: '2026-08-15', end: '2026-09-14', kwh: 1000, cost: 125 }],
          },
        ],
      },
    ],
  };
  window.__calls = [];
  window.processPDF = async (f) => window.__calls.push('single:' + f.name);
  window.startQueueExtraction = (fs2) => window.__calls.push('queue:' + fs2.length);
}

(async () => {
  const context = await launchBrowser('ocr-already-extracted');
  try {
    const page = await context.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(SITE);
    await page.waitForTimeout(2500);
    await page.evaluate(() => sv('pdf'));
    await page.waitForTimeout(300);
    await page.evaluate(seed);
    const storedBefore = await page.evaluate(() => JSON.stringify(utilityData['cust_990001']));
    const pick = async (file) => {
      await page.locator('#pdfInput').setInputFiles([]);
      await page.locator('#pdfInput').setInputFiles(file);
      await page.waitForTimeout(700);
    };
    const popup = () =>
      page.evaluate(() => {
        const m = document.getElementById('pdfRepeatModal');
        return m ? m.innerText : null;
      });
    const calls = () => page.evaluate(() => window.__calls.slice());
    const click = async (act) => {
      await page.locator('#pdfRepeatModal [data-repeat-act="' + act + '"]').click();
      await page.waitForTimeout(500);
    };

    // 1. new file
    await pick(fileA);
    ok((await popup()) === null, '1 new file: no popup');
    ok(JSON.stringify(await calls()) === '["single:synthetic-bill-a.pdf"]', '1 new file: extraction started ' + JSON.stringify(await calls()));
    const log1 = await page.evaluate(() => JSON.stringify(sget('ch_pdf_extract_log', {})));
    const rec1 = Object.values(JSON.parse(log1))[0];
    ok(rec1 && rec1.name === 'synthetic-bill-a.pdf' && !isNaN(Date.parse(rec1.at)), '1 extraction time recorded: ' + log1);

    // what extraction would record: one bill that is saved, one that is not
    const key = Object.keys(JSON.parse(log1))[0];
    await page.evaluate((k) => {
      const log = sget('ch_pdf_extract_log', {});
      log[k].bills = [
        { account: 'TST-0001', start: '08/15/2026', end: '09/14/2026', commodity: 'Electric', meter: '' },
        { account: 'TST-0001', start: '09/15/2026', end: '10/14/2026', commodity: 'Electric', meter: '' },
      ];
      log[k].at = '2026-12-01T15:30:00.000Z';
      return sset('ch_pdf_extract_log', log);
    }, key);

    // 2. same file again
    await page.evaluate(() => (window.__calls = []));
    await pick(fileA);
    const text = await popup();
    ok(text !== null, '2 repeat file: popup shows');
    ok(text && text.includes('synthetic-bill-a.pdf'), '2 popup has the file name');
    ok(text && /Dec 1, 2026/.test(text) && /\d{1,2}:\d{2}\s?(AM|PM)/.test(text), '2 popup has date and time: ' + text);
    ok(text && text.includes('TST-0001') && text.includes('2026-08-15') === false && text.includes('08/15/2026'), '2 popup has account and period');
    const statuses = await page.evaluate(() => [...document.querySelectorAll('#pdfRepeatModal tbody tr')].map((r) => r.cells[2].textContent));
    ok(JSON.stringify(statuses) === '["Saved","Not saved"]', '2 saved / not saved per bill: ' + JSON.stringify(statuses));
    ok((await calls()).length === 0, '2 extraction waits while the popup is open');

    // 3. cancel, then extract again
    await click('cancel');
    ok((await popup()) === null, '3 Cancel closes the popup');
    ok((await calls()).length === 0, '3 Cancel: extraction did not start');
    await pick(fileA);
    await click('again');
    ok((await popup()) === null, '3 Extract again closes the popup');
    ok(JSON.stringify(await calls()) === '["single:synthetic-bill-a.pdf"]', '3 Extract again: extraction started ' + JSON.stringify(await calls()));
    const at3 = await page.evaluate((k) => sget('ch_pdf_extract_log', {})[k].at, key);
    ok(at3 !== '2026-12-01T15:30:00.000Z', '3 extraction time updated');

    // 4. other file, renamed copy
    await page.evaluate(() => (window.__calls = []));
    await pick(fileB);
    ok((await popup()) === null, '4 different file: no popup');
    ok((await calls()).length === 1, '4 different file: extraction started');
    await page.evaluate(() => (window.__calls = []));
    await pick(fileACopy);
    const text4 = await popup();
    ok(text4 !== null && text4.includes('synthetic-bill-a-renamed.pdf'), '4 renamed copy (same content): popup with its name');
    await click('cancel');

    // 5. stored bills untouched
    const storedAfter = await page.evaluate(() => JSON.stringify(utilityData['cust_990001']));
    ok(storedBefore === storedAfter, '5 stored bills unchanged');
    ok(errs.length === 0, '5 no page errors: ' + errs.join(' | '));
  } finally {
    await context.close();
    for (const f of [fileA, fileACopy, fileB]) fs.rmSync(f, { force: true }); // the gate's temp-leak check: leave no file behind
  }
  console.log('PASS ' + pass + '  FAIL ' + failures.length);
  failures.forEach((f) => console.log('FAIL ' + f));
  process.exit(failures.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
