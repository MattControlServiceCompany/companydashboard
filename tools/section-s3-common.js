// tools/section-s3-common.js: shared code of the two S3 section tests (tools/test-section-utility-bill-edit-a.js and -b.js, backlog 191c5db9,
// plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S3). Not a test (the gate runs only tools/test-*.js).
// It holds: the S3 seed (the section seed plus two gas meters and a gap), stored-data helpers keyed by id, the page-side reader of what the
// Bills table shows with the owner values next to it, and dialog helpers. It computes no savings, rate, day count or month: every owner
// (calcDays U8, billMonth U1, getStoredRate / getStoredKwRate R2, resolveGasUsageTherms) is called in the page.
'use strict';
const lib = require('./section-test-lib.js');
const seed = require('./section-seed.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const A = seed.CUST.A;
const UTIL = 'en_utility_' + A;
const AUDIT = 'en_utility_audit_log';
const CORR = 'en_value_corrections';
const M = Object.assign({}, seed.METER, { gasCcf: 'mS3GasCcf', gasMcf: 'mS3GasMcf' });
const bare = (k) => String(k).replace(/^[0-9a-f-]{36}::/, '');
const rid = (mid, ym) => 'r' + mid + ym;

// The synthetic backup: tools/section-seed.js plus
//  - gas in CCF (naturalGasCCF + canonical therms) and gas in Mcf (naturalGasMCF + therms, the CSV shape) in the second building
//  - gas Therms bills from August 2025 on keep naturalGasTherms as well as therms (the PDF save shape); earlier bills keep therms only
//  - July 2025 removed from electric, gas, propane and water of the first building (a gap), and the August electric bill prints Previously Billed
function buildBackup() {
  const b = seed.buildBackup();
  const util = b[UTIL];
  const hall = util.buildings.find((x) => x.id === seed.BLDG.A1);
  const annex = util.buildings.find((x) => x.id === seed.BLDG.A2);
  const gasA = hall.meters.find((m) => m.id === M.gas);
  const ccf = clone(gasA);
  ccf.id = M.gasCcf; ccf.billUnit = 'CCF'; ccf.displayUnit = 'CCF'; ccf.account = 'SYN-' + M.gasCcf;
  ccf.bills = ccf.bills.map((bl) => {
    const c = Math.round((Number(bl.therms) / 1.037) * 10) / 10;
    const o = Object.assign({}, bl, { id: rid(M.gasCcf, bl.start.slice(0, 7)), naturalGasCCF: c, therms: Math.round(c * 1.037 * 1e6) / 1e6 });
    delete o.naturalGasTherms;
    return o;
  });
  const mcf = clone(gasA);
  mcf.id = M.gasMcf; mcf.billUnit = 'MCF'; mcf.displayUnit = 'MCF'; mcf.account = 'SYN-' + M.gasMcf;
  mcf.bills = mcf.bills.map((bl) => {
    const m3 = Math.round((Number(bl.therms) / 10) * 1000) / 1000;
    const o = Object.assign({}, bl, { id: rid(M.gasMcf, bl.start.slice(0, 7)), naturalGasMCF: m3, therms: Math.round(m3 * 10 * 1e6) / 1e6 });
    delete o.naturalGasTherms;
    return o;
  });
  annex.meters.push(ccf, mcf);
  gasA.bills.forEach((bl) => { if (bl.start.slice(0, 7) >= '2025-08') bl.naturalGasTherms = bl.therms; });
  [M.elec, M.gas, M.propane, M.water].forEach((id) => {
    const m = hall.meters.find((x) => x.id === id);
    m.bills = m.bills.filter((bl) => bl.start.slice(0, 7) !== '2025-07');
  });
  hall.meters.find((x) => x.id === M.elec).bills.find((bl) => bl.start === '2025-08-01').previouslyBilled = '5000.00';
  return b;
}

// Stored data keyed by id (building, meter, bill) so a removed bill is not a shift of array indexes.
function keyed(util) {
  const out = {};
  ((util && util.buildings) || []).forEach((b) => {
    const bo = Object.assign({}, b, { meters: {} });
    (b.meters || []).forEach((m) => {
      const mo = Object.assign({}, m, { bills: {} });
      (m.bills || []).forEach((bl) => (mo.bills[bl.id] = bl));
      bo.meters[m.id] = mo;
    });
    out[b.id] = bo;
  });
  return out;
}
const pick = (dump, key) => dump[Object.keys(dump).find((k) => bare(k) === key)];
// One action: dump the store, run fn, dump again. util = changed id-keyed paths of the customer data; others = other changed keys except
// the audit log and the correction log (which have their own counts).
async function act(S, derivedRe, fn, settleMs) {
  await S.takeWrites();
  const before = await S.dump();
  await fn();
  await sleep(settleMs || 450);
  const after = await S.dump();
  const w = await S.takeWrites();
  const util = lib.jsonDiff(keyed(pick(before, UTIL)), keyed(pick(after, UTIL))).filter((p) => !derivedRe.test(p));
  const others = lib.diffDumps(before, after, derivedRe).filter((d) => ![UTIL, AUDIT, CORR].includes(bare(d.key)));
  const lb = pick(before, AUDIT) || [], la = pick(after, AUDIT) || [];
  const cb = pick(before, CORR) || [], ca = pick(after, CORR) || [];
  return {
    util, others, writes: w.data,
    auditAdded: la.length - lb.length, auditNew: la.slice(0, Math.max(0, la.length - lb.length)),
    corrAdded: ca.length - cb.length, corrNew: ca.slice(Math.max(0, cb.length)),
    kb: keyed(pick(before, UTIL)), ka: keyed(pick(after, UTIL)),
  };
}
const billPath = (bid, mid, id) => bid + '.meters.' + mid + '.bills.' + id;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fmtList = (l) => (l.length ? l.slice(0, 5).join('; ') + (l.length > 5 ? ' (+' + (l.length - 5) + ' more)' : '') : '(none)');

async function enter(S) {
  await S.page.evaluate(() => { currentUser = { name: 'Demo User', email: 'demo@example.com', initials: 'DU', isReal: false }; enterApp(); });
  await sleep(1600);
  await S.page.evaluate(() => typeof closeQuickStart === 'function' && document.getElementById('qsOverlay') && closeQuickStart());
}
async function gotoMeter(S, projId, bldgId, mid) {
  await S.page.evaluate(() => sv('utility', document.querySelector('.s-item[onclick*="\'utility\'"]')));
  await S.page.evaluate((a) => { udSelectProj(a.p); udSelectBldg(a.b); udSelectMeter(a.m); }, { p: projId, b: bldgId, m: mid });
  await S.page.waitForSelector('#billsBodyTbl tr[data-bill-start]', { state: 'attached', timeout: 15000 });
  await sleep(250);
}
// Runs in the page: everything the Bills table shows for one bill and, next to it, the owner values.
function tableFactsInPage(a) {
  const b = getUDBldg(udSelProjId, udSelBldgId);
  const m = b.meters.find((x) => x.id === a.mid);
  const row = m.bills.find((x) => x.id === a.id);
  if (!row) return { missing: true };
  const incl = m.inclusive !== false;
  const tr = [...document.querySelectorAll('#billsBodyTbl tr[data-bill-start="' + row.start + '"]')].filter((t) => t.offsetParent !== null)[0];
  if (!tr) return { noRow: true };
  const heads = [...document.querySelectorAll('#billsHdrTbl th')].map((t) => t.innerText.replace(/\s+/g, ' ').trim().toUpperCase());
  const cells = [...tr.children].map((c) => c.innerText.replace(/\s+/g, ' ').trim());
  if (heads.length !== cells.length) return { headMismatch: heads.length + ' headers, ' + cells.length + ' cells' };
  const cell = (re) => { const i = heads.findIndex((h) => re.test(h)); return i < 0 ? null : cells[i]; };
  const rateText = (v, dp) => (v > 0 ? '$' + v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }) : '—');
  const owners = {
    days: String(calcDays(row.start, row.end, incl)),
    month: billMonth(row, m.bills),
    kwhRate: rateText(getStoredRate(row, 'kwh'), 5),
    kwRate: rateText(getStoredKwRate(row), 3),
    gasRate: rateText(getStoredRate(row, 'gas'), 5),
    propaneRate: rateText(getStoredRate(row, 'propane'), 5),
    waterRate: rateText(getStoredRate(row, 'water'), 5),
    total: parseBillNumber(row.totalCost),
  };
  const rate = { kwh: cell(/^TOTAL \$\/KWH RATE/), kw: cell(/^TOTAL \$\/KW RATE/), gas: cell(/^TOTAL \$\/(THERMS|CCF|MCF)/), propane: cell(/^TOTAL \$\/GAL RATE/), water: cell(/^TOTAL \$\/GAL RATE/) };
  return { days: cell(/^DAYS$/), month: cells[1], rate, total: cell(/^TOTAL CURRENT CHARGES/), owners, commodity: m.commodity };
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function factMismatches(f) {
  const bad = [];
  if (f.missing || f.noRow) return ['row not found in the table'];
  if (f.headMismatch) return ['table header and row differ: ' + f.headMismatch];
  const o = f.owners;
  if (f.days !== o.days) bad.push('days shown ' + f.days + ' owner calcDays ' + o.days);
  const ym = o.month;
  if (ym && !(f.month || '').startsWith(MON[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4))) bad.push('month shown ' + f.month + ' owner billMonth ' + ym);
  const pairs = { Electric: [['kwh', 'kwhRate'], ['kw', 'kwRate']], Gas: [['gas', 'gasRate']], Propane: [['propane', 'propaneRate']], Water: [['water', 'waterRate']] }[f.commodity] || [];
  pairs.forEach(([shown, own]) => { if (f.rate[shown] !== o[own]) bad.push(shown + ' rate shown ' + f.rate[shown] + ' owner ' + o[own]); });
  const totShown = String(f.total || '').replace(/[●★$,\s]/g, '');
  if (o.total !== null && !(Math.abs(Number(totShown) - o.total) < 0.005)) bad.push('total shown ' + f.total + ' stored ' + o.total);
  return bad;
}
const facts = (S, mid, id) => S.page.evaluate(tableFactsInPage, { mid, id });

const rowBtn = (S, fn, ...ids) => S.page.locator('button[onclick="' + fn + '(' + ids.map((i) => "'" + i + "'").join(',') + ')"] >> visible=true').first();
async function openEdit(S, mid, id) {
  await rowBtn(S, 'openBillModal', mid, id).click();
  await S.page.waitForSelector('#billModal.open', { timeout: 8000 });
  await sleep(350);
}
const saveEdit = async (S) => { await S.page.locator('#billModal button[onclick="saveBillRow()"]').click(); await sleep(250); };
const modalOpen = (S) => S.page.evaluate(() => document.getElementById('billModal').classList.contains('open'));
const fillBill = async (S, key, text) => {
  const el = S.page.locator('#bl-' + key).first();
  await el.click();
  await el.fill(text);
  await el.blur();
};
const inputVal = (S, key) => S.page.locator('#bl-' + key).first().inputValue();
const closeModal = (S) => S.page.evaluate(() => { if (document.getElementById('billModal').classList.contains('open')) closeBillModal(); });
const confirmYes = async (S) => {
  await S.page.waitForSelector('#confirmModal.open', { timeout: 8000 });
  await S.page.locator('#confirmModal .modal-ftr button').last().click();
};
const CASES = [
  { name: 'electric with kW', bldg: seed.BLDG.A1, mid: M.elec, kind: 'Electric' },
  { name: 'gas Therms', bldg: seed.BLDG.A1, mid: M.gas, kind: 'Gas' },
  { name: 'gas CCF', bldg: seed.BLDG.A2, mid: M.gasCcf, kind: 'Gas' },
  { name: 'gas Mcf', bldg: seed.BLDG.A2, mid: M.gasMcf, kind: 'Gas' },
  { name: 'propane', bldg: seed.BLDG.A1, mid: M.propane, kind: 'Propane' },
  { name: 'water', bldg: seed.BLDG.A1, mid: M.water, kind: 'Water' },
].map((c) => Object.assign(c, { id: rid(c.mid, '2025-03') }));

// KNOWN DEFECTS of S3 (method questions: Matt decides, so the tests do not fix them). A known-defect check asserts the EXACT current wrong
// behavior and passes; any other behavior FAILS with CHANGED so the check is then removed and the correct behavior asserted.
const KNOWN_DEFECTS = {
  'S3-D1': 'a gas bill that stores only naturalGasMCF (Mcf) shows no usage in Edit Billing Period (the dialog has no Mcf input and no therms fallback)',
  'S3-D2': 'detail panel: typing Therms stores naturalGasTherms but the canonical therms stays unchanged, and resolveGasUsageTherms reads therms first',
};
function knownDefect(check, id, stillWrong, detail) {
  if (stillWrong) {
    console.log('KNOWN DEFECT ' + id + ': ' + KNOWN_DEFECTS[id]);
    check(true, 'KNOWN DEFECT ' + id + ' still present as recorded (' + detail + ')');
  } else {
    check(false, 'CHANGED: ' + id + ' ' + KNOWN_DEFECTS[id] + ' is no longer true (' + detail + '); remove the known-defect check and assert the correct behavior');
  }
}

// A test file's pass/fail counter and printer
function makeChecker() {
  const st = { passed: 0, failed: 0 };
  const check = (cond, msg) => {
    if (cond) st.passed++;
    else st.failed++;
    console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
  };
  return { st, check };
}

module.exports = { lib, seed, sleep, clone, A, UTIL, AUDIT, CORR, M, bare, rid, buildBackup, keyed, pick, act, billPath, esc, fmtList, enter, gotoMeter, tableFactsInPage, factMismatches, facts, rowBtn, openEdit, saveEdit, modalOpen, fillBill, inputVal, closeModal, confirmYes, CASES, makeChecker, KNOWN_DEFECTS, knownDefect };
