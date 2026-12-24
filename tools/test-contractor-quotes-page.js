/**
 * test-contractor-quotes-page.js  (2026-12-23, backlog 1734799a step 1)
 * Real page, synthetic project (tools/section-seed.js, project B, measure 1 holds one contractor line). Headless Chromium.
 *   - Energy Savings > measure > Financials: type a quote in the real inputs; the problems go away one by one.
 *   - Reload: the same values. The totals, net cost and payback of the measure stay the same before and after the quote fields.
 *   - Cost Estimate tab: the column "Contractor quote" shows the open items, then "Complete".
 *   - No sideways scroll of the page at 1920 and 1366. Pictures of both widths when CH_QUOTE_PICS names a folder.
 * Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-contractor-quotes-page.js
 */
'use strict';
const path = require('path');
const lib = require('./section-test-lib.js');
const seed = require('./section-seed.js');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const PICS = process.env.CH_QUOTE_PICS || ''; // empty: no pictures
const picture = (S, name) => (PICS ? S.page.screenshot({ path: path.join(PICS, name) }) : null);
let passed = 0;
let failed = 0;
const check = (cond, msg) => {
  if (cond) passed++;
  else failed++;
  console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
};
const PID = seed.IDS.B;
const MID = 'mSynMsr1';
const detSel = '#sv-detail-' + MID;
const quoteRow = detSel + ' tr.sv-quote-row';

async function openTab(S, tab) {
  await S.page.evaluate((id) => { if (String(window._activeProjId) !== String(id)) openDetail(id); }, PID);
  await S.page.waitForTimeout(350);
  await S.page.click('#pdTabBar button[data-tab="' + tab + '"]');
  await S.page.waitForTimeout(900);
}
async function openFinancials(S) {
  await openTab(S, 'savings');
  if (!(await S.page.isVisible(detSel))) {
    await S.page.click('#sv-dtog-' + MID);
    await S.page.waitForTimeout(150);
  }
}
const problemsText = (S) => S.page.locator(quoteRow + ' .sv-quote-problems').first().innerText();
async function typeInto(S, selector, text) {
  await S.page.fill(selector, String(text));
  await S.page.press(selector, 'Tab');
  await S.page.waitForTimeout(200);
}
const money = (S) =>
  S.page.evaluate(({ id, m }) => {
    const meas = getProjSavingsData(id).measures.find((x) => x.id === m);
    return JSON.stringify(msrCostSummary(id, meas));
  }, { id: PID, m: MID });
const inputByLabel = (label) => quoteRow + ' label:has-text("' + label + '") input';
async function noSideScroll(S, tag) {
  const w = await S.page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  check(w.sw <= w.cw + 1, tag + ': the page has no sideways scroll (' + w.sw + ' <= ' + w.cw + ')');
}

async function run() {
  const srv = await lib.startServer(REPO);
  const S = await lib.openApp('contractor-quotes', REPO, srv.base);
  try {
    // The app shows its sign-in page until a user is set (the demo user, as the other browser tests do)
    await S.page.addInitScript(() => {
      const u = JSON.stringify({ name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false });
      try { localStorage.setItem('ch_user', u); sessionStorage.setItem('ch_user', u); } catch (e) { /* ignore */ }
    });
    await S.restore(seed.buildBackup());
    await openFinancials(S);
    check((await S.page.locator(quoteRow).count()) === 1, 'one contractor line: one quote row under the cost lines');
    const labels = await S.page.locator(quoteRow + ' label').allInnerTexts();
    check(['Quote number', 'Quote date', 'Valid until', 'Expected life (years)', 'Scope of work'].every((l, i) => (labels[i] || '').trim().startsWith(l)), 'the quote inputs are labeled: ' + labels.map((l) => l.trim()).join(' | '));
    check((await S.page.locator(detSel + ' th:has-text("Contractor or vendor")').count()) === 1, 'the cost line table has the column "Contractor or vendor"');

    const moneyBefore = await money(S);
    check((await problemsText(S)) === 'No quote number. No quote date. No valid until date. No expected life.', 'start: the four open items are shown (' + (await problemsText(S)) + ')');

    await typeInto(S, inputByLabel('Quote number'), 'Q-100');
    check((await problemsText(S)) === 'No quote date. No valid until date. No expected life.', 'quote number typed: that sentence is gone');
    await typeInto(S, inputByLabel('Quote date'), '2026-12-01');
    check((await problemsText(S)) === 'No valid until date. No expected life.', 'quote date typed: that sentence is gone');
    await typeInto(S, inputByLabel('Valid until'), '2020-01-31');
    check((await problemsText(S)) === 'Quote ended 2020-01-31. No expected life.', 'valid until in the past: "Quote ended 2020-01-31"');
    await typeInto(S, inputByLabel('Valid until'), '2099-01-31');
    check((await problemsText(S)) === 'No expected life.', 'valid until in the future: the sentence is gone');
    await typeInto(S, inputByLabel('Expected life (years)'), '15');
    await typeInto(S, inputByLabel('Scope of work'), 'Replace fan motors');
    check((await problemsText(S)) === 'Contractor quote complete.', 'all fields typed: "Contractor quote complete."');
    check((await money(S)) === moneyBefore, 'totals, net cost and payback of the measure are the same after the quote fields');

    // stored on the line
    const stored = await S.page.evaluate((id) => getProjSavingsData(id).measures[0].costLines[0], PID);
    check(stored.quoteNumber === 'Q-100' && stored.quoteDate === '2026-12-01' && stored.validUntil === '2099-01-31' && stored.lifeYears === 15 && stored.scope === 'Replace fan motors', 'stored on the cost line: ' + JSON.stringify([stored.quoteNumber, stored.quoteDate, stored.validUntil, stored.lifeYears, stored.scope]));

    // reload: same values
    await S.reload();
    await openFinancials(S);
    const values = await S.page.evaluate((sel) => Array.from(document.querySelectorAll(sel + ' input')).map((i) => i.value), quoteRow);
    check(JSON.stringify(values) === JSON.stringify(['Q-100', '2026-12-01', '2099-01-31', '15', 'Replace fan motors']), 'after reload the inputs show the same values: ' + values.join(' | '));
    check((await problemsText(S)) === 'Contractor quote complete.', 'after reload: still complete');
    check((await money(S)) === moneyBefore, 'after reload: totals, net cost and payback unchanged');

    // Cost Estimate tab
    await openTab(S, 'cost-estimate');
    const cell = await S.page.evaluate((pid) => {
      const tbl = document.querySelector('#pricing-measure-cost-' + pid + ' table');
      if (!tbl) return null;
      const heads = Array.from(tbl.querySelectorAll('thead th')).map((t) => t.textContent.trim());
      const col = heads.indexOf('Contractor quote');
      const rows = Array.from(tbl.querySelectorAll('tbody tr')).map((r) => (r.children[col] ? r.children[col].textContent.trim() : ''));
      return { heads, col, rows };
    }, PID);
    check(cell && cell.col >= 0, 'Cost Estimate roll-up has the column "Contractor quote"');
    check(cell && cell.rows[0] === 'Complete' && cell.rows[1] === '\u2014' && cell.rows[2] === '\u2014', 'column values: ' + (cell && JSON.stringify(cell.rows)));

    // clear a field: the column shows the open item and the sentence
    await openFinancials(S);
    await typeInto(S, inputByLabel('Quote number'), '');
    await openTab(S, 'cost-estimate');
    const open = await S.page.evaluate((pid) => {
      const tbl = document.querySelector('#pricing-measure-cost-' + pid + ' table');
      const col = Array.from(tbl.querySelectorAll('thead th')).findIndex((t) => t.textContent.trim() === 'Contractor quote');
      const c = tbl.querySelector('tbody tr').children[col];
      return { text: c.textContent.trim(), title: c.getAttribute('title') };
    }, PID);
    check(open.text === '1 item missing' + 'No quote number.' && open.title === 'No quote number.', 'one open item: "1 item missing" with the sentence in the cell and in the title (' + JSON.stringify(open) + ')');
    // pictures and the sideways scroll at 1920 and 1366 (the quote number is empty: one open item)
    for (const width of [1920, 1366]) {
      await S.page.setViewportSize({ width, height: width === 1920 ? 1080 : 768 });
      await S.page.waitForTimeout(400);
      await openFinancials(S);
      await S.page.locator(quoteRow).first().scrollIntoViewIfNeeded();
      await picture(S, '2026-12-23-quote-financials-' + width + '-open.png');
      await noSideScroll(S, width + ' Financials');
      await openTab(S, 'cost-estimate');
      await S.page.locator('#pricing-measure-cost-' + PID).scrollIntoViewIfNeeded();
      await picture(S, '2026-12-23-quote-estimate-' + width + '-open.png');
      await noSideScroll(S, width + ' Cost Estimate');
    }
    check(S.pageErrors.length === 0, 'no page error' + (S.pageErrors.length ? ': ' + S.pageErrors.join('; ') : ''));
  } catch (e) {
    failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    await S.close();
    srv.close();
  }
  console.log('[contractor-quotes-page] ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}
run();
