// tools/test-contractor-work-proposal.js - CQ-D1 (backlog 1734799a step 2, Matt 2026-12-30: "Add CSC markup"): the Contractor Work block of the Service Proposal.
// Real page, synthetic data (tools/section-seed.js, project A with measures that hold a contractor quote). SYNTHETIC values only.
//   1 client price = quote + 10% overhead, then 30% profit on (quote + overhead): a quote of $10,000 gives $14,300; the percentages come from the Cost Estimate (auditEstEffectivePct)
//   2 two quotes of the same measure: the highest client price
//   3 the Proposal prints the block "Contractor Work" with the client price, the savings and the payback (the one payback, simplePayback): no contractor name, no quote number,
//     no quote price, no overhead or profit, no "Price needed"
//   4 the totals of the options are equal with and without the quote
//   5 a quote with a problem is an item of the Price check (Generate stays off); a project with no quote has no block, no item, no box in the dialog
//   6 the site shows the formula with the real values
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-contractor-work-proposal.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, makeChecker, enter } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const { st, check } = makeChecker();
const A = seed.IDS.A;

function makeBackup() {
  const backup = seed.buildBackup();
  const measuresOfB = backup.en_projects.find((p) => p.id === seed.IDS.B).savingsData.measures;
  const project = backup.en_projects.find((p) => p.id === A);
  const quote = (id, amount) => ({ id, kind: 'thirdParty', label: 'Synth fan drives', vendor: 'Synth Vendor Name', quoteNumber: 'SYN-QUOTE-77', quoteDate: '2026-12-01', validUntil: '2027-12-31', lifeYears: 15, scope: 'Synth scope words', amount, hours: null, note: '' });
  project.savingsData = { blRates: {}, measures: [Object.assign({}, measuresOfB[0], { id: 'mCw1', bldgId: seed.BLDG.A1, desc: 'Synth fan drives', costLines: [quote('q1', 10000)] }), Object.assign({}, measuresOfB[1], { id: 'mCw2', bldgId: seed.BLDG.A2, desc: 'Synth lighting', costLines: [] })] };
  return backup;
}

function inPage() {
  const PID = 900201;
  const textOf = (html) => {
    const box = new DOMParser().parseFromString(html, 'text/html').body;
    box.querySelectorAll('td, th, div, p, h2, h3, li, tr').forEach((e) => e.append(' '));
    return box.textContent.replace(/\s+/g, ' ').trim();
  };
  const sd = () => getProjSavingsData(PID);
  const proposal = () => {
    const d = collectASHRAE36Data(PID, '2026-12-31', null);
    return generateASHRAE36ProposalHTML(d, { proposalCover: true, proposalPhaseTable: true, proposalVision: true });
  };
  const totals = () => JSON.stringify(_pricingComputeSummaryData(PID, _pricingGetEstimate(PID)).tierTotals);
  const out = {};
  out.pure = quoteClientPrice(10000, 0.1, 0.3);
  out.pct = projContractorWork(PID).pct;
  out.totalsWithout = (() => { const m = sd().measures[0]; const keep = m.costLines; m.costLines = []; const t = totals(); m.costLines = keep; return t; })();
  out.htmlWithout = (() => { const m = sd().measures[0]; const keep = m.costLines; m.costLines = []; const h = proposal(); m.costLines = keep; return textOf(h); })();
  out.totalsWith = totals();
  const work = projContractorWork(PID);
  out.work = work;
  const m1 = sd().measures[0];
  out.expected = simplePayback(14300, 0, msrAnnualSavings(PID, m1));
  out.summary = msrCostSummary(PID, m1);
  out.summary2 = msrCostSummary(PID, sd().measures[1]); // no quote: unchanged
  out.card = projCostSummary(PID, [m1]);
  out.rollup = typeof _pricingMeasureCostRollupHTML === 'function' ? _pricingMeasureCostRollupHTML(PID) : '';
  out.text = textOf(proposal());
  out.dialogBoxWith = typeof projQuoteItems === 'function' && projQuoteItems(PID).length;
  out.formulaText = _msrClientPriceText(PID, m1.costLines[0]);
  out.siteHtml = _msrFinancialsInner(PID, m1);
  // two quotes of the same work: the highest price
  m1.costLines.push(Object.assign({}, m1.costLines[0], { id: 'q2', amount: 12000 }));
  out.two = projContractorWork(PID).rows.map((r) => r.client);
  // a problem: the second quote has ended
  m1.costLines[1].validUntil = '2020-01-01';
  out.items = a36PriceCheckItems(PID, { contractorWork: true }).filter((i) => i.isQuote).map((i) => i.item);
  out.itemsBoxOff = a36PriceCheckItems(PID, { contractorWork: false }).filter((i) => i.isQuote).length;
  out.itemsScopeOnly = a36PriceCheckItems(PID, { contractorWork: true, proposalScopeOnly: true }).filter((i) => i.isQuote).length;
  const real = document.getElementById('ashrae36ReportModal'); if (real) real.remove(); // the closed real dialog has no boxes: a stand-in with the one box
  const modal = document.createElement('div'); modal.id = 'ashrae36ReportModal'; modal._a36ProjId = PID;
  modal.innerHTML = '<input type="checkbox" class="a36SecCheck" data-key="contractorWork" checked>'; document.body.appendChild(modal);
  let box = document.getElementById('a36PriceCheckBox');
  if (!box) { box = document.createElement('div'); box.id = 'a36PriceCheckBox'; document.body.appendChild(box); }
  let btn = document.getElementById('a36GenerateBtn');
  if (!btn) { btn = document.createElement('button'); btn.id = 'a36GenerateBtn'; document.body.appendChild(btn); }
  a36PriceCheckFill(PID);
  out.fill = { disabled: btn.disabled, text: box.textContent };
  modal.querySelector('input').checked = false; // the box is turned off: the check is read again and Generate is free
  a36PriceCheckFill(PID);
  out.fillBoxOff = { disabled: btn.disabled, text: box.textContent };
  modal.querySelector('input').checked = true;
  // no quote at all: no block, no item
  m1.costLines = [];
  out.noQuote = { rows: projContractorWork(PID).rows.length, items: a36PriceCheckItems(PID).filter((i) => i.isQuote).length, text: textOf(proposal()) };
  return out;
}

async function run(srv) {
  const S = await lib.openApp('contractor-work-proposal', REPO, srv.base);
  try {
    await S.restore(makeBackup()); await S.reload(); await enter(S);
    const r = await S.page.evaluate(inPage);
    check(r.pure.client === 14300 && r.pure.overhead === 1000 && r.pure.profit === 3300, '1 a quote of $10,000 gives $14,300 (overhead 1,000, profit 3,300)');
    check(r.pct.overhead === 0.1 && r.pct.profit === 0.3, '1 the percentages are those of the Cost Estimate (10% and 30%)');
    check(r.work.rows.length === 1 && r.work.rows[0].client === 14300 && r.work.rows[0].quote === 10000, '1 the block has one row, the client price 14,300 (quote 10,000)');
    check(r.two.length === 1 && r.two[0] === 17160, '2 two quotes of one measure: the highest client price (12,000 x 1.43 = 17,160)');
    check(/Contractor Work/.test(r.text) && r.text.includes('$14,300'), '3 the Proposal prints "Contractor Work" and $14,300');
    check(r.expected.years !== null && r.text.includes(r.expected.years.toFixed(1)), '3 the payback printed is the one payback of the client price (' + (r.expected.years && r.expected.years.toFixed(1)) + ' years)');
    check(!/Synth Vendor Name|SYN-QUOTE-77|\$10,000|\$1,000\b|\$3,300|overhead|profit|Price needed|Synth scope words/i.test(r.text), '3 no vendor, quote number, quote price, overhead, profit or "Price needed" in the client file');
    check(r.summary.gross === 10000 && r.summary.clientGross === 14300 && r.summary.net === 14300 && Math.abs(r.summary.years - r.work.rows[0].years) < 1e-9, '6 one payback: the Financials net cost and payback use the client price ($14,300, ' + (r.summary.years && r.summary.years.toFixed(2)) + ' years = the client page); the lines total stays our cost ($10,000)');
    check(Math.abs(r.card.years - r.work.rows[0].years) < 1e-9 && r.card.clientGross === 14300 && /Client cost/.test(r.rollup), '6 the Selected Measures card and the Cost Estimate roll-up use the same client cost');
    check(r.summary2.clientGross === r.summary2.gross, '6 a measure with no quote: client cost = total cost (nothing changes)');
    check(r.totalsWith === r.totalsWithout, '4 the totals of the options are equal with and without the quote');
    check(!/Contractor Work/.test(r.htmlWithout) && !/Contractor Work/.test(r.noQuote.text), '5 a project with no quote has no block');
    check(r.noQuote.rows === 0 && r.noQuote.items === 0, '5 a project with no quote has no row and no Price check item');
    check(r.items.length === 1 && /Quote ended 2020-01-01/.test(r.items[0]), '5 a quote that ended is an item of the Price check: ' + r.items[0]);
    check(r.itemsBoxOff === 0 && r.itemsScopeOnly === 0, '5 with the Contractor Work box off (or a scope-only proposal) a quote problem is not an item of the check');
    check(!/contractor quote/.test(r.fillBoxOff.text) && /contractor quote/.test(r.fill.text), '5 the box turned off: the check is read again and the quote sentence and item are gone (the seed has one other unpriced item, so Generate stays off for that reason only)');
    check(r.fill.disabled === true && /contractor quote has a problem/.test(r.fill.text), '5 the Price check keeps Generate off and says which quote: ' + r.fill.text.slice(0, 200));
    check(/Client price: quote \$10,000 \+ overhead \$1,000 \(10% of the quote\) \+ profit \$3,300 \(30% of \$11,000\) = \$14,300/.test(r.formulaText) && r.siteHtml.includes('sv-quote-client-price'), '6 the site shows the formula with the real values');
    const errs = S.loadErrors.concat(S.errors, S.pageErrors).filter((e) => !/Content Security Policy|Fetch API cannot load/.test(e));
    check(errs.length === 0, 'no console or page error (' + errs.slice(0, 2).join(' | ') + ')');
  } finally { await S.close(); }
}
(async () => {
  const srv = await lib.startServer(REPO);
  try { await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {}); await run(srv); }
  catch (e) { st.failed++; console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e)); }
  finally { srv.close(); }
  console.log('[contractor work proposal] ' + st.passed + ' passed, ' + st.failed + ' failed');
  process.exit(st.failed ? 1 : 0);
})();
