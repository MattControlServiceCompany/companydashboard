// tools/test-section-project-modal-settings.js: SECTION TEST S7 (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2).
// New / Edit project (openProjModal, editProj, saveProject), deleteProj, the Project Settings tab (toggleProjCommodityShown,
// toggleProjCommodityCalc, updateProjPerfSetting), the Utility Data period and cost basis toggles (setProjectNormBasis,
// setProjectCostBasis), the customer dropdown and the project list. Everything is driven through the real UI (click, fill,
// select) in headless Chromium against synthetic data (tools/section-seed.js). These are Matt's methods: the test checks them
// as they are and changes nothing.
//   Check 3  NO-EDIT SAVE: open Edit, press Save, change nothing: the stored data is byte-equal. Run on four projects, one of
//            them built from odd values (number zero, blank number, unparseable date, text with ends spaces, a select value with no
//            option, a legacy contact string, a text in a number field).
//   Check 4  ONE EDIT: change one input; the diff is exactly that JSON path of en_projects (and, for escalation, the building
//            settings the modal writes); every other project and every other key is byte-equal.
//   Check 5  RELOAD: after a reload the editor shows the edited values and a Save with no edit still changes nothing.
//   Check 2  NUMBERS: the CSC percent and split shown in the Building Performance pane equal getProjectContract (F1) and
//            computeCscSplit (F2), to the cent; the project list and the Settings tab equal the stored project.
//   Check 7  UNDO SCOPE (deleteProj): Cancel changes nothing; Delete removes only that project, only its bills lose projId.
// Real data (read-only, counts only): node tools/test-section-project-modal-settings.js <backup.json>  or env CH_GATE_DATA:
//   open every project's editor and Save with no edit (check 3), and compare the Settings tab to the stored project.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-project-modal-settings.js [backup.json]
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./section-test-lib.js');
const seed = require('./section-seed.js');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
const SYNTH_ONLY = process.env.CH_S7_NO_REAL === '1';
const T0 = Date.now();
let passed = 0;
let failed = 0;
const check = (cond, msg) => {
  if (cond) passed++;
  else failed++;
  console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
};
// A defect of the site: the check is expected to fail until the site code is fixed. Same count as a failure.
const defect = (cond, msg) => check(cond, (cond ? '' : 'DEFECT ') + msg);
const note = (msg) => console.log('  NOTE: ' + msg);

const ID = { A: seed.IDS.A, B: seed.IDS.B, C: seed.IDS.C, D: 900204 };
const IDX = { A: 0, B: 1, C: 2, D: 3 }; // index in en_projects
const stripUid = (k) => String(k).replace(/^[0-9a-f-]{36}::/, '');
const pathOf = (s) => String(s).split(': ')[0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The synthetic backup of tools/section-seed.js plus (added here, not in the seed): project D with odd stored values, and bills
// saved per project (en_pdf_bills) for the delete scope.
function makeBackup() {
  const b = seed.buildBackup();
  b.en_projects.push({
    id: ID.D, name: 'SYNTH Odd ', client: 'Synth Client C', customerId: seed.CUST.C, addr: '9  Odd   St', zip: '', type: 'Odd Type',
    status: 'planning', phase: 'Commissioning', start: '3/5/2027', end: '2027-03-05', progress: 20, sqft: 12345.7, contract: '$12,000',
    savings: 18000.5, escalation: 0, cscCompensation: 0, contractType: 'bogus', tags: ' a, b ', sa: '', notes: '<p>Odd notes</p>',
    contacts: [], contact: 'Legacy Person', phone: '555-0100', email: 'legacy@example.test', pm: '', tech: '',
    scope: { buildingIds: [], meterExcludeIds: [] }, meetings: [], recurringMeetings: [], approvedChanges: [], setpoints: [],
  });
  const bill = (id, projId) => ({ id, projId, fileName: id + '.pdf', commodity: 'Electric', start: '2026-01-01', end: '2026-01-31', total: 100 });
  b.en_pdf_bills = [bill('pb1', ID.A), bill('pb2', ID.A), bill('pb3', ID.B), bill('pb4', ID.C), bill('pb5', null), bill('pb6', ID.D)];
  return b;
}

async function syntheticRun(srv) {
  console.log('[S7] synthetic data (tools/section-seed.js + one odd project)');
  const S = await lib.openApp('s7-synth', REPO, srv.base);
  const P = S.page;
  try {
    await S.restore(makeBackup());
    const derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    let n = 0;
    const snap = async () => { const name = 'x' + ++n; await S.snapshot(name); return name; };
    const diff = async (a, b) => S.diffSnapshots(a, b, derivedRe);
    const flat = (ds) => ds.flatMap((d) => d.paths.map((p) => stripUid(d.key) + ' ' + pathOf(p)));
    const projectsNow = () => P.evaluate(() => JSON.parse(JSON.stringify(DB.get('en_projects', []))));
    // The sign-in cover hides the app in this local copy (no session). Showing it is a class change only; no data is touched.
    const showApp = () => P.evaluate(() => { const a = document.getElementById('app'); if (a) a.classList.add('visible'); const l = document.getElementById('loginScreen'); if (l) l.style.display = 'none'; });
    const goProjects = async () => {
      await showApp();
      await P.evaluate(() => { if (document.getElementById('projDetailView') && getComputedStyle(document.getElementById('projDetailView')).display !== 'none' && typeof showList === 'function') showList(); });
      await P.evaluate(() => sv('projects', document.querySelector('.s-item[onclick*="\'projects\'"]')));
      await P.waitForSelector('#projTableBody tr', { timeout: 10000 });
    };
    const openEdit = async (id) => {
      await goProjects();
      await P.click('#projTableBody button[onclick*="editProj(' + id + ')"]');
      await P.waitForSelector('#projModal.open', { timeout: 5000 });
      await P.waitForTimeout(150);
    };
    const modalOpen = () => P.evaluate(() => document.getElementById('projModal').classList.contains('open'));
    const save = async () => {
      await P.click('#projModal button[onclick="saveProject()"]');
      await P.waitForTimeout(450);
    };
    const setField = async (key, val) => {
      const sel = '#mp-' + key;
      const isSelect = await P.$eval(sel, (e) => e.tagName === 'SELECT');
      if (isSelect) await P.selectOption(sel, String(val));
      else await P.fill(sel, String(val));
    };
    // expectations: strings are exact "key path", RegExp tested on it. Every changed path must match one; every expectation must match one.
    const matchExp = (got, expect) => ({
      extra: got.filter((g) => !expect.some((e) => (e instanceof RegExp ? e.test(g) : e === g))),
      missing: expect.filter((e) => !got.some((g) => (e instanceof RegExp ? e.test(g) : e === g))),
    });
    // One edit through the editor: apply(), Save, compare the diff with the expected paths.
    const oneEdit = async (label, id, apply, expect, valueCheck) => {
      await openEdit(id);
      await apply();
      const a = await snap();
      await S.takeWrites();
      await save();
      const w = await S.takeWrites();
      const b = await snap();
      const d = await diff(a, b);
      const got = flat(d);
      const m = matchExp(got, expect);
      check(!(await modalOpen()) && !m.extra.length && !m.missing.length, 'ONE EDIT ' + label + ': changed paths = ' + JSON.stringify(expect.map(String)) + (m.extra.length || m.missing.length ? ' | extra: ' + JSON.stringify(m.extra) + ' missing: ' + JSON.stringify(m.missing) : ' (' + got.length + ' path' + (got.length === 1 ? '' : 's') + ')'));
      if (valueCheck) {
        const pr = (await projectsNow())[IDX[Object.keys(ID).find((k) => ID[k] === id)]];
        check(valueCheck(pr), 'ONE EDIT ' + label + ': stored value is right (' + JSON.stringify(valueCheck.show ? valueCheck.show(pr) : '') + ')');
      }
      return { d, w };
    };
    const vc = (field, expected) => { const f = (pr) => JSON.stringify(pr[field]) === JSON.stringify(expected); f.show = (pr) => pr[field]; return f; };

    // ---------------------------------------------------------------- LOAD (check 1)
    check(S.loadErrors.length === 0, 'LOAD: no console or page error during the page load (' + S.loadErrors.slice(0, 2).join(' | ') + ')');
    {
      const st = await P.evaluate(() => ({ n: DB.get('en_projects', []).length, rows: document.querySelectorAll('#projTableBody tr').length }));
      note('projects stored: ' + st.n);
    }

    // ---------------------------------------------------------------- project list (NUMBERS)
    const listMatchesStore = async (label) => {
      await goProjects();
      const res = await P.evaluate(() => {
        const ps = DB.get('en_projects', []);
        const rows = [...document.querySelectorAll('#projTableBody tr')].map((r) => r.innerText.replace(/\s+/g, ' ').trim());
        const SL = { planning: 'Planning', active: 'Active', onhold: 'On Hold', complete: 'Complete' };
        const bad = [];
        if (rows.length !== ps.length) bad.push('rows ' + rows.length + ' vs projects ' + ps.length);
        ps.forEach((p, i) => {
          const t = rows[i] || '';
          if (!t.includes(String(p.name).trim())) bad.push('name ' + i);
          if (p.client && !t.includes(p.client)) bad.push('client ' + i);
          if (SL[p.status] && !t.toLowerCase().includes(SL[p.status].toLowerCase())) bad.push('status ' + i);
        });
        return { n: ps.length, bad };
      });
      check(res.bad.length === 0, 'PROJECT LIST ' + label + ': ' + res.n + ' rows equal the stored projects (name, client, status)' + (res.bad.length ? ' | ' + res.bad.join('; ') : ''));
    };
    await listMatchesStore('after load');

    // ---------------------------------------------------------------- check 3: no-edit save on every field type
    console.log('[S7] check 3: open Edit, Save with no change');
    for (const k of ['A', 'B', 'C', 'D']) {
      await openEdit(ID[k]);
      const a = await snap();
      await S.takeWrites();
      await save();
      const w = await S.takeWrites();
      const b = await snap();
      const d = await diff(a, b);
      check(!(await modalOpen()) && d.length === 0, 'NO-EDIT SAVE project ' + k + (k === 'D' ? ' (odd values: zero, blank, bad date, spaces, no-option select, legacy contact)' : '') + ': stored data unchanged' + (d.length ? ' | ' + d.map((x) => x.key + ' ' + x.paths.join('; ')).join(' | ') : ''));
      note('project ' + k + ' no-edit Save wrote ' + w.data.map((x) => x.k + (x.same ? '(same value)' : '(changed)')).join(', '));
    }
    // Cancel
    {
      await openEdit(ID.A);
      await setField('name', 'SYNTH typed then cancelled');
      const a = await snap();
      await P.click('#projModal .modal-ftr button:has-text("Cancel")');
      await P.waitForTimeout(200);
      const b = await snap();
      check((await diff(a, b)).length === 0 && !(await modalOpen()), 'CANCEL after typing: nothing stored, modal closed');
    }

    // ---------------------------------------------------------------- numbers: contract percent and split (F1, F2)
    // Building Performance pane of project A (real clicks): the CSC percent and each month of the CSC and client rows.
    const perfPane = async (id) => {
      await showApp();
      await P.evaluate((pid) => openDetail(pid), id);
      await P.evaluate(() => sPTab('utility', document.querySelector('#pdTabBar button[data-tab="utility"]')));
      await P.evaluate((pid) => projUDSelectBldg(pid, 'bSynA'), id);
      await P.waitForTimeout(200);
      const btn = 'button:visible:has-text("Building Performance")';
      const has = await P.$(btn);
      if (!has) return false;
      if (await P.$('#bp-cscpct, #bp-results')) { await P.click(btn); await P.waitForTimeout(150); }
      await P.click(btn);
      await P.waitForTimeout(700);
      return true;
    };
    const readSplit = (id) => P.evaluate((pid) => {
      const p = DB.get('en_projects', []).find((x) => x.id === pid);
      const c = getProjectContract(p);
      const rows = {};
      document.querySelectorAll('#bp-results tr').forEach((r) => {
        const cells = [...r.children].map((x) => x.innerText.replace(/\s+/g, ' ').trim());
        if (cells[0] && !rows[cells[0]]) rows[cells[0]] = cells.slice(1);
      });
      const num = (t) => (/^[-$\d.,()]+$/.test(String(t).replace(/\s/g, '')) && /\d/.test(t) ? parseFloat(String(t).replace(/[$,\s]/g, '').replace(/^\((.*)\)$/, '-$1')) : null);
      const act = (rows['Actual Utility Savings $'] || []).map(num);
      const cscRow = (rows['CSC Utility Compensation $'] || []).map(num);
      const cliRow = (rows['Client Utility Savings $'] || []).map(num);
      const pctInput = document.getElementById('bp-cscpct');
      const out = { cscPctOwner: c.cscPct, clientPctOwner: c.clientPct, hasCscRows: !!rows['CSC Utility Compensation $'], inputVal: pctInput ? parseFloat(pctInput.value) : null, cscLast: (rows['CSC Utility Compensation $'] || []).slice(-1)[0] || '', cliLast: (rows['Client Utility Savings $'] || []).slice(-1)[0] || '', cells: [] };
      const nCells = Math.max(act.length, cscRow.length, cliRow.length);
      for (let i = 0; i < nCells; i++) {
        const a = act[i];
        if (a == null || isNaN(a) || cscRow[i] == null || cliRow[i] == null) continue; // a "—" month, or the % cell
        const sp = computeCscSplit(a, c.cscPct, 'pct', 500, 1); // F2 owner
        out.cells.push({ i, act: a, csc: cscRow[i], cli: cliRow[i], ownerCsc: Math.round(sp.csc * 100) / 100, ownerCli: Math.round((a - sp.csc) * 100) / 100 });
      }
      return out;
    }, id);
    const checkSplit = async (label, expectPct) => {
      const ok = await perfPane(ID.A);
      if (!ok) { check(false, 'NUMBERS ' + label + ': the Building Performance button was not found'); return; }
      const r = await readSplit(ID.A);
      if (expectPct == null) {
        check(r.cscPctOwner === null && !r.hasCscRows, 'NUMBERS ' + label + ': getProjectContract.cscPct is null and the pane shows no CSC rows (rows shown: ' + r.hasCscRows + ')');
        return;
      }
      check(r.cscPctOwner === expectPct && r.inputVal === r.cscPctOwner && r.clientPctOwner === 100 - expectPct, 'NUMBERS ' + label + ': CSC percent shown (' + r.inputVal + ') = getProjectContract (F1) ' + r.cscPctOwner + ', client ' + r.clientPctOwner);
      const badCells = r.cells.filter((c) => Math.abs(c.csc - c.ownerCsc) > 0.0101 || Math.abs(c.cli - c.ownerCli) > 0.0101 || Math.abs(c.csc + c.cli - c.act) > 0.0101);
      check(r.cells.length >= 6 && badCells.length === 0, 'NUMBERS ' + label + ': ' + r.cells.length + ' CSC and client cells = computeCscSplit (F2) to the cent (the page splits the unrounded savings, the test the shown savings: one cent of display rounding allowed; the two cells add up to the shown savings)' + (badCells.length ? ' | ' + JSON.stringify(badCells.slice(0, 2)) : ''));
      check(r.cscLast === expectPct.toFixed(0) + '%', 'NUMBERS ' + label + ': the CSC row ends with the percent ' + expectPct.toFixed(0) + '% (the page rounds the share to a whole percent; stored ' + expectPct + '; shows "' + r.cscLast + '")');
    };
    await checkSplit('contract 60% at start', 60);

    // ---------------------------------------------------------------- check 4: one edit at a time, project A (index 0)
    console.log('[S7] check 4: one edit at a time (project A)');
    const A = (f) => 'en_projects [0].' + f;
    const ESC_CFG = /^bldg(perf|savproj)_cfg_bSyn[AB] /; // the building settings the modal writes when escalation changes
    await oneEdit('name text', ID.A, () => setField('name', 'SYNTH Contracted B'), [A('name')], vc('name', 'SYNTH Contracted B'));
    await listMatchesStore('after rename');
    await oneEdit('address text', ID.A, () => setField('addr', '5 New St'), [A('addr')], vc('addr', '5 New St'));
    await oneEdit('zip text', ID.A, () => setField('zip', '66001'), [A('zip')], vc('zip', '66001'));
    await oneEdit('type select', ID.A, () => setField('type', 'Retail'), [A('type')], vc('type', 'Retail'));
    await oneEdit('status select', ID.A, () => setField('status', 'onhold'), [A('status')], vc('status', 'onhold'));
    await listMatchesStore('after status change');
    await oneEdit('phase select', ID.A, () => setField('phase', 'Closeout'), [A('phase')], vc('phase', 'Closeout'));
    await oneEdit('project manager text', ID.A, () => setField('pm', 'P Manager'), [A('pm')], vc('pm', 'P Manager'));
    await oneEdit('technician text', ID.A, () => setField('tech', 'T Tech'), [A('tech')], vc('tech', 'T Tech'));
    await oneEdit('service agreement text', ID.A, () => setField('sa', 'SA-1'), [A('sa')], vc('sa', 'SA-1'));
    await oneEdit('contract value number', ID.A, () => setField('contract', '125000'), [A('contract')], vc('contract', 125000));
    await oneEdit('contract value blank (number -> blank)', ID.A, () => setField('contract', ''), [A('contract')], vc('contract', 0));
    await oneEdit('savings per year number', ID.A, () => setField('savings', '18000.5'), [A('savings')], vc('savings', 18000.5));
    await oneEdit('baseline comparison select', ID.A, () => setField('baselineComparison', 'actual'), [A('baselineComparison')], vc('baselineComparison', 'actual'));
    await oneEdit('escalation number', ID.A, () => setField('escalation', '4.2'), [A('escalation'), ESC_CFG], vc('escalation', 4.2));
    await oneEdit('escalation blank (number -> blank)', ID.A, () => setField('escalation', ''), [A('escalation')], vc('escalation', null));
    await oneEdit('escalation zero (blank -> 0)', ID.A, () => setField('escalation', '0'), [A('escalation'), ESC_CFG], vc('escalation', 0));
    await oneEdit('start date', ID.A, () => setField('start', '2026-02-03'), [A('start')], vc('start', '2026-02-03'));
    await oneEdit('end date', ID.A, () => setField('end', '2027-03-04'), [A('end')], vc('end', '2027-03-04'));
    await oneEdit('start date cleared (date -> blank)', ID.A, () => setField('start', ''), [A('start')], vc('start', ''));
    await oneEdit('progress number', ID.A, () => setField('progress', '45'), [A('progress')], vc('progress', 45));
    await oneEdit('progress zero', ID.A, () => setField('progress', '0'), [A('progress')], vc('progress', 0));
    await oneEdit('priority select', ID.A, () => setField('priority', 'high'), [A('priority')], vc('priority', 'high'));
    await oneEdit('tags text', ID.A, () => setField('tags', 'x, y'), [A('tags')], vc('tags', 'x, y'));
    // notes (rich text editor, or plain text when the editor library is not loaded)
    {
      const hasQuill = !!(await P.$('#mp-notes-editor .ql-editor'));
      await oneEdit('notes text', ID.A, async () => {
        if (hasQuill) { await P.click('#mp-notes-editor .ql-editor'); await P.keyboard.type('Synth note'); }
        else await P.evaluate(() => { document.getElementById('mp-notes-editor').textContent = 'Synth note'; });
      }, [A('notes')], Object.assign((pr) => /Synth(&nbsp;| )note/.test(String(pr.notes || '')), { show: (pr) => pr.notes }));
    }
    await oneEdit('CSC percent number (shared savings)', ID.A, () => setField('cscCompensation', '55.5'), [A('cscCompensation')], vc('cscCompensation', 55.5));
    await checkSplit('after the modal changed the percent to 55.5', 55.5);
    await oneEdit('contract type -> fixedProject', ID.A, () => setField('contractType', 'fixedProject'), [A('contractType')], vc('contractType', 'fixedProject'));
    {
      await openEdit(ID.A);
      const dis = await P.$eval('#mp-cscCompensation', (e) => e.disabled);
      await P.click('#projModal .modal-ftr button:has-text("Cancel")');
      check(dis === true, 'the CSC percent input is disabled when the contract type is not shared savings');
    }
    await checkSplit('after contract type fixedProject', null);
    await oneEdit('contract type -> sharedSavings', ID.A, () => setField('contractType', 'sharedSavings'), [A('contractType')], vc('contractType', 'sharedSavings'));
    await checkSplit('after contract type sharedSavings again (percent kept 55.5)', 55.5);
    // typing the same value again changes nothing (number, text with spaces, date, zero)
    {
      const cur = (await projectsNow())[IDX.A];
      for (const [key, val] of [['name', ' ' + cur.name + ' '], ['escalation', '0.0'], ['end', cur.end], ['progress', '0'], ['cscCompensation', '55.50']]) {
        await openEdit(ID.A);
        await setField(key, val);
        const a = await snap();
        await save();
        const d = await diff(a, await snap());
        check(d.length === 0, 'RE-TYPED SAME VALUE ' + key + ' ("' + val + '"): stored data unchanged' + (d.length ? ' | ' + flat(d).join('; ') : ''));
      }
    }
    // building scope (checklist) then the customer dropdown
    {
      await openEdit(ID.A);
      const boxes = await P.$$eval('#mp-buildings-checklist .mp-bldg-cb', (els) => els.map((e) => ({ b: e.getAttribute('data-bldg'), on: e.checked })));
      check(boxes.length === 2 && boxes.every((x) => x.on), 'BUILDING CONFIG: the checklist shows the customer\'s buildings, both checked (' + boxes.length + ' shown)');
      await P.click('#mp-buildings-checklist .mp-bldg-cb[data-bldg="bSynB"]');
      const a = await snap();
      await save();
      const got = flat(await diff(a, await snap()));
      const m = matchExp(got, [/^en_projects \[0\]\.scope\./]);
      check(!m.extra.length && !m.missing.length, 'ONE EDIT building unchecked: only scope paths of project A changed ' + JSON.stringify(got));
      const pr = (await projectsNow())[IDX.A];
      check(JSON.stringify(pr.scope.buildingIds) === '["bSynA"]', 'ONE EDIT building unchecked: scope.buildingIds = ["bSynA"] (stored ' + JSON.stringify(pr.scope.buildingIds) + ')');
    }
    {
      // a meter excluded in the checklist
      await openEdit(ID.A);
      await P.click('#mp-buildings-checklist .mp-bldg-meter-cb[data-meter="mSynGasA"]');
      const a = await snap();
      await save();
      const got = flat(await diff(a, await snap()));
      const m = matchExp(got, [/^en_projects \[0\]\.scope\.meterExcludeIds/]);
      check(!m.extra.length && !m.missing.length, 'ONE EDIT meter excluded: only scope.meterExcludeIds of project A changed ' + JSON.stringify(got));
      const pr = (await projectsNow())[IDX.A];
      check(JSON.stringify(pr.scope.meterExcludeIds) === '["mSynGasA"]', 'ONE EDIT meter excluded: stored ' + JSON.stringify(pr.scope.meterExcludeIds));
    }
    // customer dropdown
    {
      await openEdit(ID.A);
      const opts = await P.$$eval('#mp-customer option', (els) => els.map((e) => ({ v: e.value, t: e.textContent, sel: e.selected })));
      const cust = await P.evaluate(() => DB.get('en_customers', []).map((c) => ({ id: c.id, name: c.name })));
      check(opts.length === cust.length + 2 && cust.every((c) => opts.some((o) => o.v === c.id && o.t === c.name)) && opts.some((o) => o.v === '__new__'), 'CUSTOMER DROPDOWN: lists the ' + cust.length + ' stored customers, a blank line and "+ New customer" (' + opts.length + ' options)');
      check(opts.find((o) => o.sel).v === seed.CUST.A, 'CUSTOMER DROPDOWN: shows the project\'s own customer');
      await P.selectOption('#mp-customer', seed.CUST.B);
      const nb = await P.$$eval('#mp-buildings-checklist .mp-bldg-cb', (els) => els.length);
      const exp = await P.evaluate((c) => getCustomerBuildings(c).length, seed.CUST.B);
      check(nb === exp, 'CUSTOMER DROPDOWN: choosing another customer shows that customer\'s ' + exp + ' building(s) (' + nb + ' shown)');
      const a = await snap();
      await save();
      const got = flat(await diff(a, await snap()));
      const m = matchExp(got, [A('customerId'), A('client'), /^en_projects \[0\]\.scope\./]);
      check(!m.extra.length && !m.missing.length, 'ONE EDIT customer: only customerId, client and scope of project A changed ' + JSON.stringify(got));
      const pr = (await projectsNow())[IDX.A];
      check(pr.customerId === seed.CUST.B && pr.client === 'Synth Library B', 'ONE EDIT customer: stored customerId and client name follow the choice (' + pr.customerId + ', ' + pr.client + ')');
    }
    {
      // back to the first customer: the folder of the project follows; then Save does not touch other projects
      await openEdit(ID.A);
      await P.selectOption('#mp-customer', seed.CUST.A);
      await P.click('#mp-buildings-checklist .mp-bldg-cb[data-bldg="bSynA"]');
      await P.click('#mp-buildings-checklist .mp-bldg-cb[data-bldg="bSynB"]');
      await save();
      const pr = (await projectsNow())[IDX.A];
      check(pr.customerId === seed.CUST.A && JSON.stringify(pr.scope.buildingIds) === '["bSynA","bSynB"]', 'customer set back to the first customer with both buildings (' + pr.customerId + ' ' + JSON.stringify(pr.scope.buildingIds) + ')');
    }

    // ---------------------------------------------------------------- odd project D: one edit keeps every odd value
    {
      const before = (await projectsNow())[IDX.D];
      await oneEdit('project D phone-like text edit (pm), odd values kept', ID.D, () => setField('pm', 'Odd PM'), ['en_projects [3].pm'], (pr) => {
        const keep = ['name', 'addr', 'type', 'phase', 'start', 'end', 'sqft', 'contract', 'escalation', 'contractType', 'tags', 'contact', 'phone', 'email', 'status', 'savings'];
        return keep.every((k) => JSON.stringify(pr[k]) === JSON.stringify(before[k]));
      });
    }

    // ---------------------------------------------------------------- check 5: reload shows the edits; Save with no edit still changes nothing
    console.log('[S7] check 5: reload');
    const storedBefore = await projectsNow();
    await S.reload();
    const storedAfter = await projectsNow();
    check(JSON.stringify(storedBefore) === JSON.stringify(storedAfter), 'RELOAD: en_projects after the reload equals the stored value before it (byte equal)');
    {
      await openEdit(ID.A);
      const shown = await P.evaluate(() => {
        const o = {};
        ['name', 'addr', 'zip', 'type', 'status', 'phase', 'pm', 'tech', 'sa', 'contract', 'savings', 'baselineComparison', 'escalation', 'contractType', 'cscCompensation', 'start', 'end', 'progress', 'priority', 'tags'].forEach((k) => (o[k] = document.getElementById('mp-' + k).value));
        o.progressOwner = String(projectProgress(DB.get('en_projects', [])[0]));
        return o;
      });
      const pr = storedAfter[IDX.A];
      const want = (k) => (k === 'escalation' && pr[k] === 0 ? '0' : pr[k] || '');
      const bad = Object.keys(shown).filter((k) => k !== 'progress' && k !== 'progressOwner' && String(shown[k]) !== String(want(k)));
      check(bad.length === 0, 'RELOAD: the editor shows the stored value of every field (name, address, ..., escalation, contract type, percent, dates, priority, tags)' + (bad.length ? ' | differ: ' + bad.map((k) => k + ' shows "' + shown[k] + '" stored "' + want(k) + '"').join('; ') : ''));
      check(shown.progress === (shown.progressOwner === '0' ? '' : shown.progressOwner), 'RELOAD: the progress shown (' + shown.progress + ') = projectProgress owner (' + shown.progressOwner + ')');
      check(shown.name === 'SYNTH Contracted B' && shown.escalation === '0' && shown.cscCompensation === '55.5' && shown.contractType === 'sharedSavings' && shown.baselineComparison === 'actual', 'RELOAD: the edits of the last steps are shown (name, escalation 0, percent 55.5, shared savings, actual comparison)');
      const a = await snap();
      await save();
      const d = await diff(a, await snap());
      check(d.length === 0, 'RELOAD then NO-EDIT SAVE: stored data unchanged' + (d.length ? ' | ' + flat(d).join('; ') : ''));
    }
    await checkSplit('after reload', 55.5);
    await listMatchesStore('after reload');

    // ---------------------------------------------------------------- NEW project, customer dropdown "+ New customer", Cancel
    console.log('[S7] new project');
    await goProjects();
    {
      // Cancel with a typed new customer leaves nothing behind
      await P.click('button[onclick="openProjModal()"]:visible');
      await P.waitForSelector('#projModal.open');
      await setField('name', 'SYNTH New Cancelled');
      await P.selectOption('#mp-customer', '__new__');
      const shownNew = await P.$eval('#mp-customer-new', (e) => e.style.display !== 'none');
      await P.fill('#mp-customer-new', 'Synth Brand New Customer');
      const a = await snap();
      await P.click('#projModal .modal-ftr button:has-text("Cancel")');
      const d = await diff(a, await snap());
      check(shownNew && d.length === 0, 'NEW + Cancel with a typed new customer: the name box shows, nothing is stored (' + d.length + ' keys changed)');
    }
    {
      // refusals: no name, no customer, duplicate name: nothing written
      await P.click('button[onclick="openProjModal()"]:visible');
      await P.waitForSelector('#projModal.open');
      let a = await snap();
      await P.click('#projModal button[onclick="saveProject()"]');
      await P.waitForTimeout(250);
      check((await diff(a, await snap())).length === 0 && (await modalOpen()), 'NEW without a name: refused, nothing stored, modal stays open');
      await setField('name', 'SYNTH New One');
      await P.click('#projModal button[onclick="saveProject()"]');
      await P.waitForTimeout(250);
      check((await diff(a, await snap())).length === 0 && (await modalOpen()), 'NEW without a customer: refused, nothing stored');
      await P.selectOption('#mp-customer', seed.CUST.C);
      await setField('name', 'SYNTH Contracted B');
      await P.click('#projModal button[onclick="saveProject()"]');
      await P.waitForTimeout(250);
      check((await diff(a, await snap())).length === 0 && (await modalOpen()), 'NEW with a name that exists: refused, nothing stored');
      await P.click('#projModal .modal-ftr button:has-text("Cancel")');
    }
    {
      // a valid new project with a new customer typed in the modal
      await P.click('button[onclick="openProjModal()"]:visible');
      await P.waitForSelector('#projModal.open');
      await setField('name', 'SYNTH New One');
      await P.selectOption('#mp-customer', '__new__');
      await P.fill('#mp-customer-new', 'Synth Brand New Customer');
      await setField('contractType', 'sharedSavings');
      await setField('cscCompensation', '40');
      await setField('escalation', '2.5');
      await setField('start', '2026-04-01');
      await setField('type', 'Retail');
      const a = await snap();
      await save();
      const dd = await diff(a, await snap());
      const got = flat(dd);
      const m = matchExp(got, [/^en_projects \[4\]/, /^en_customers \[3\]/, /^bldg(perf|savproj)_cfg_/]);
      check(!m.extra.length, 'NEW project: the only changes are the new element [4] of en_projects and the new customer row (paths: ' + got.length + ')' + (m.extra.length ? ' | other: ' + JSON.stringify(m.extra) : ''));
      const ps = await projectsNow();
      const cs = await P.evaluate(() => DB.get('en_customers', []));
      const np = ps[4];
      check(ps.length === 5 && np && np.name === 'SYNTH New One' && np.contractType === 'sharedSavings' && np.cscCompensation === 40 && np.escalation === 2.5 && np.start === '2026-04-01' && np.type === 'Retail', 'NEW project: stored with every typed value (contract type, percent 40, escalation 2.5, start, type)');
      check(cs.length === 4 && np && np.customerId === cs[3].id && cs[3].name === 'Synth Brand New Customer' && np.client === 'Synth Brand New Customer', 'NEW project: the new customer row exists and the project points to it (' + cs.length + ' customers)');
      check(JSON.stringify(ps.slice(0, 3)) === JSON.stringify(storedAfter.slice(0, 3)), 'NEW project: projects A, B and C keep their stored values (byte equal)');
      const c = await P.evaluate((id) => { const p = DB.get('en_projects', []).find((x) => x.id === id); const o = getProjectContract(p); return { pct: o.cscPct, client: o.clientPct }; }, np.id);
      check(c.pct === 40 && c.client === 60, 'NEW project: getProjectContract (F1) gives 40 / 60 (' + c.pct + ' / ' + c.client + ')');
    }
    await listMatchesStore('after the new project');
    {
      // a new project with an existing customer, nothing else typed: only the customer link and defaults
      await P.click('button[onclick="openProjModal()"]:visible');
      await P.waitForSelector('#projModal.open');
      await setField('name', 'SYNTH New Two');
      await P.selectOption('#mp-customer', seed.CUST.B);
      const a = await snap();
      await save();
      const got = flat(await diff(a, await snap()));
      const m = matchExp(got, [/^en_projects \[5\]/]);
      check(!m.extra.length && got.length > 0, 'NEW project with an existing customer: only element [5] of en_projects is added (no new customer row)' + (m.extra.length ? ' | other: ' + JSON.stringify(m.extra) : ''));
    }

    // ---------------------------------------------------------------- Project Settings tab
    console.log('[S7] Project Settings tab');
    const openSettings = async (id) => {
      await showApp();
      await P.evaluate((pid) => openDetail(pid), id);
      await P.click('#pdTabBar button[data-tab="settings"]');
      await P.waitForSelector('#ptab-settings-commodities-' + id, { state: 'visible', timeout: 5000 });
      await P.waitForTimeout(150);
    };
    const settingsEdit = async (label, id, action, expect, valueCheck) => {
      await openSettings(id);
      const a = await snap();
      await S.takeWrites();
      await action();
      await P.waitForTimeout(350);
      const w = await S.takeWrites();
      const b = await snap();
      const got = flat(await diff(a, b));
      const m = matchExp(got, expect);
      check(!m.extra.length && !m.missing.length, 'SETTINGS ' + label + ': changed paths = ' + JSON.stringify(expect.map(String)) + (m.extra.length || m.missing.length ? ' | extra: ' + JSON.stringify(m.extra) + ' missing: ' + JSON.stringify(m.missing) : ''));
      if (valueCheck) {
        const idx = (await projectsNow()).findIndex((p) => p.id === id);
        const pr = (await projectsNow())[idx];
        check(valueCheck(pr), 'SETTINGS ' + label + ': stored value is right (' + JSON.stringify(valueCheck.show ? valueCheck.show(pr) : '') + ')');
      }
      return w;
    };
    const cbIdx = (commodity, col) => P.evaluate((c) => ALL_COMMODITIES.indexOf(c), commodity).then((i) => i * 2 + col);
    const commodityOwner = (id) => P.evaluate((pid) => ALL_COMMODITIES.map((c) => ({ c, shown: isShownCommodity(pid, c), calc: isCalcCommodity(pid, c) })), id);
    const commodityBoxes = (id) => P.$$eval('#ptab-settings-commodities-' + id + ' input[type=checkbox]', (els) => els.map((e) => e.checked));
    const equalBoxes = async (id, label) => {
      const own = await commodityOwner(id);
      const boxes = await commodityBoxes(id);
      const bad = own.filter((o, i) => boxes[i * 2] !== o.shown || boxes[i * 2 + 1] !== o.calc).map((o) => o.c);
      check(boxes.length === own.length * 2 && bad.length === 0, 'SETTINGS NUMBERS ' + label + ': the ' + boxes.length + ' commodity boxes = isShownCommodity / isCalcCommodity' + (bad.length ? ' | differ: ' + bad.join(',') : ''));
    };
    await openSettings(ID.A);
    await equalBoxes(ID.A, 'project A at open');
    await settingsEdit('Gas Show off (A)', ID.A, async () => P.locator('#ptab-settings-commodities-' + ID.A + ' input[type=checkbox]').nth(await cbIdx('Gas', 0)).click(), [/^en_projects \[0\]\.shownCommodities/], (pr) => !pr.shownCommodities.includes('Gas') && pr.shownCommodities.includes('Electric'));
    await equalBoxes(ID.A, 'project A after Gas Show off');
    await settingsEdit('Gas Calculations off (A)', ID.A, async () => P.locator('#ptab-settings-commodities-' + ID.A + ' input[type=checkbox]').nth(await cbIdx('Gas', 1)).click(), [/^en_projects \[0\]\.calcCommodities/], (pr) => !pr.calcCommodities.includes('Gas') && pr.calcCommodities.includes('Electric'));
    await settingsEdit('Steam Show on (A)', ID.A, async () => P.locator('#ptab-settings-commodities-' + ID.A + ' input[type=checkbox]').nth(await cbIdx('Steam', 0)).click(), [/^en_projects \[0\]\.shownCommodities/], (pr) => pr.shownCommodities.includes('Steam'));
    await settingsEdit('Gas Show back on (A)', ID.A, async () => P.locator('#ptab-settings-commodities-' + ID.A + ' input[type=checkbox]').nth(await cbIdx('Gas', 0)).click(), [/^en_projects \[0\]\.shownCommodities/], (pr) => pr.shownCommodities.includes('Gas'));
    await settingsEdit('Gas Calculations back on (A)', ID.A, async () => P.locator('#ptab-settings-commodities-' + ID.A + ' input[type=checkbox]').nth(await cbIdx('Gas', 1)).click(), [/^en_projects \[0\]\.calcCommodities/], (pr) => pr.calcCommodities.includes('Gas'));
    // project B has no arrays stored: the first click stores the whole list minus the one switched off
    await openSettings(ID.B);
    await equalBoxes(ID.B, 'project B (no arrays stored: all on)');
    await settingsEdit('Electric Show off (B, no array stored yet)', ID.B, async () => P.locator('#ptab-settings-commodities-' + ID.B + ' input[type=checkbox]').nth(0).click(), [/^en_projects \[1\]\.shownCommodities/], (pr) => Array.isArray(pr.shownCommodities) && pr.shownCommodities.length === 6 && !pr.shownCommodities.includes('Electric'));
    await equalBoxes(ID.B, 'project B after Electric Show off');
    await settingsEdit('Electric Calculations off (B)', ID.B, async () => P.locator('#ptab-settings-commodities-' + ID.B + ' input[type=checkbox]').nth(1).click(), [/^en_projects \[1\]\.calcCommodities/], (pr) => Array.isArray(pr.calcCommodities) && pr.calcCommodities.length === 6);
    await settingsEdit('Electric Show and Calculations back on (B)', ID.B, async () => { await P.locator('#ptab-settings-commodities-' + ID.B + ' input[type=checkbox]').nth(0).click(); await P.locator('#ptab-settings-commodities-' + ID.B + ' input[type=checkbox]').nth(1).click(); }, [/^en_projects \[1\]\.(shown|calc)Commodities/], (pr) => pr.shownCommodities.length === 7 && pr.calcCommodities.length === 7);

    // Performance settings of project A
    const psSel = (id) => '#ptab-settings .card:has-text("Performance Settings")';
    const cscInput = () => P.locator('#ptab-settings input[type=number][max="100"]').first();
    await openSettings(ID.A);
    {
      const st = await P.evaluate((pid) => { const p = DB.get('en_projects', []).find((x) => x.id === pid); const c = getProjectContract(p); return { pct: c.cscPct, type: c.type, stored: p.cscCompensation }; }, ID.A);
      const shown = await P.evaluate(() => { const l = [...document.querySelectorAll('#ptab-settings label')].find((x) => x.querySelector('input[type=number][max="100"]')); const i = l && l.querySelector('input'); return i ? { v: parseFloat(i.value), dis: i.disabled } : null; });
      check(shown && shown.v === st.pct && shown.dis === (st.type !== 'sharedSavings'), 'SETTINGS NUMBERS: the CSC percent input (' + (shown && shown.v) + ') = getProjectContract (F1) ' + st.pct + '; enabled only for shared savings');
    }
    await settingsEdit('contract years select', ID.A, () => P.selectOption('#ptab-settings select:has(option[value="10"])', '5'), ['en_projects [0].contractYears'], vc('contractYears', 5));
    await settingsEdit('escalation number', ID.A, async () => { const i = P.locator('#ptab-settings input[type=number][max="20"]').first(); await i.fill('4.5'); await i.press('Tab'); }, ['en_projects [0].escalation', ESC_CFG], vc('escalation', 4.5));
    await settingsEdit('show pre-baseline years box', ID.A, () => P.locator('#ptab-settings label:has-text("pre-baseline") input').click(), ['en_projects [0].showPreBaselineYears'], vc('showPreBaselineYears', true));
    await settingsEdit('Electric usage unit select', ID.A, () => P.selectOption('#ptab-settings label:has-text("Electric Usage Unit") select', 'MWh'), [/^en_projects \[0\]\.defaultDisplayUnits/], (pr) => pr.defaultDisplayUnits && pr.defaultDisplayUnits.Electric === 'MWh');
    await settingsEdit('CSC percent number', ID.A, async () => { const i = P.locator('#ptab-settings input[type=number][max="100"]').first(); await i.fill('48'); await i.press('Tab'); }, ['en_projects [0].cscCompensation'], vc('cscCompensation', 48));
    await checkSplit('after the Settings tab changed the percent to 48', 48);
    await settingsEdit('CSC percent blank (number -> 0)', ID.A, async () => { const i = P.locator('#ptab-settings input[type=number][max="100"]').first(); await i.fill(''); await i.press('Tab'); }, ['en_projects [0].cscCompensation'], vc('cscCompensation', 0));
    {
      await openSettings(ID.A);
      const r = await P.evaluate((pid) => { const c = getProjectContract(DB.get('en_projects', []).find((x) => x.id === pid)); return { needs: c.needsPct, pct: c.cscPct, msg: /Enter the CSC share/.test(document.getElementById('ptab-settings').innerText) }; }, ID.A);
      check(r.needs === true && r.pct === null && r.msg, 'SETTINGS NUMBERS: percent 0 on a shared savings project: getProjectContract.needsPct (F1) is true and the page asks for the share');
    }
    await settingsEdit('CSC percent back to 60', ID.A, async () => { const i = P.locator('#ptab-settings input[type=number][max="100"]').first(); await i.fill('60'); await i.press('Tab'); }, ['en_projects [0].cscCompensation'], vc('cscCompensation', 60));
    await checkSplit('after the Settings tab set the percent back to 60', 60);
    await settingsEdit('contract type Not set (select -> blank)', ID.A, () => P.selectOption('#ps-contractType-' + ID.A, ''), ['en_projects [0].contractType']);
    {
      const r = await P.evaluate((pid) => { const c = getProjectContract(DB.get('en_projects', []).find((x) => x.id === pid)); const i = document.querySelector('#ptab-settings input[type=number][max="100"]'); return { type: c.type, has: c.hasContract, dis: i.disabled }; }, ID.A);
      check(r.type === null && r.has === false && r.dis === true, 'SETTINGS NUMBERS: contract type Not set: getProjectContract type null, no contract, CSC input disabled');
    }
    await settingsEdit('contract type Shared savings', ID.A, () => P.selectOption('#ps-contractType-' + ID.A, 'sharedSavings'), ['en_projects [0].contractType'], vc('contractType', 'sharedSavings'));
    await checkSplit('after the Settings tab set shared savings again', 60);
    // The escalation of the Settings tab also moves the building settings. The modal writes them with DB.set; the Settings tab writes them with raw localStorage.
    {
      const cfg = await P.evaluate(() => ({ db: DB.get('bldgperf_cfg_bSynA', null), ls: localStorage.getItem('bldgperf_cfg_bSynA') }));
      defect(cfg.db && cfg.db.escPct === 4.5, 'SETTINGS escalation 4.5: the building setting bldgperf_cfg_bSynA read through DB.get has escPct 4.5, as after the modal save (DB.get shows ' + JSON.stringify(cfg.db) + '; raw localStorage holds ' + cfg.ls + ') [app/core.js:4262 updateProjPerfSetting writes localStorage, the reader app/utility-data.js:9652 uses DB.get]');
    }

    // ---------------------------------------------------------------- period basis and cost basis (Utility Data workspace of the project)
    console.log('[S7] period basis and bill credits toggles');
    {
      await showApp();
      await P.evaluate((pid) => openDetail(pid), ID.A);
      await P.evaluate(() => sPTab('utility', document.querySelector('#pdTabBar button[data-tab="utility"]')));
      await P.evaluate((pid) => projUDSelectBldg(pid, 'bSynA'), ID.A);
      await P.click('#proj-ud-body-' + ID.A + ' button.ma-meter-pill:visible >> nth=0');
      await P.click('#proj-ud-body-' + ID.A + ' button.ma-tab:visible:has-text("Normalized")');
      await P.waitForTimeout(500);
      const selected = () => P.evaluate((pid) => ({ norm: getProjectNormBasis(pid), cost: getProjectCostBasis(pid), selNorm: [...document.querySelectorAll('button.ud-incl-btn.sel')].map((b) => b.innerText.trim()).filter((t) => /Calendar|Actual Bill/.test(t)), selCost: [...document.querySelectorAll('button.ud-incl-btn.sel')].map((b) => b.innerText.trim()).filter((t) => /Left out|Included/.test(t)) }), ID.A);
      let s = await selected();
      check(s.norm === 'calendar' && s.selNorm.length === 1 && /Calendar/.test(s.selNorm[0]) && s.cost === 'fixed' && /Left out/.test(s.selCost[0] || ''), 'BASIS NUMBERS: the selected buttons (' + s.selNorm + ' / ' + s.selCost + ') = getProjectNormBasis ' + s.norm + ' and getProjectCostBasis ' + s.cost);
      const clickBtn = (text) => P.click('#proj-ud-body-' + ID.A + ' button.ud-incl-btn:visible:has-text("' + text + '")');
      let a = await snap();
      await clickBtn('Actual Bill Days');
      await P.waitForTimeout(400);
      let got = flat(await diff(a, await snap()));
      let m = matchExp(got, ['en_projects [0].normBasis']);
      defect(!m.extra.length && !m.missing.length, 'BASIS click "Actual Bill Days": changed paths = ["en_projects [0].normBasis"] (got ' + JSON.stringify(got) + ') [app/utility-data.js:5860 setProjectNormBasis compares p.id === pid; the button passes the id as a string]');
      s = await selected();
      defect(s.norm === 'actual' && /Actual/.test(s.selNorm[0] || ''), 'BASIS NUMBERS after the click: getProjectNormBasis = ' + s.norm + ', selected button = ' + s.selNorm);
      a = await snap();
      await clickBtn('Included as billed');
      await P.waitForTimeout(400);
      got = flat(await diff(a, await snap()));
      m = matchExp(got, ['en_projects [0].costBasis']);
      check(!m.extra.length && !m.missing.length, 'BASIS click "Included as billed": changed paths = ["en_projects [0].costBasis"] (got ' + JSON.stringify(got) + ')');
      s = await selected();
      check(s.cost === 'billed' && /Included/.test(s.selCost[0] || ''), 'BASIS NUMBERS after the click: getProjectCostBasis = ' + s.cost + ', selected button = ' + s.selCost);
      a = await snap();
      await clickBtn('Left out');
      await P.waitForTimeout(400);
      got = flat(await diff(a, await snap()));
      check(got.length === 1 && got[0] === 'en_projects [0].costBasis', 'BASIS click "Left out": only costBasis changed (' + JSON.stringify(got) + ')');
      await S.reload();
      s = await P.evaluate((pid) => ({ norm: getProjectNormBasis(pid), cost: getProjectCostBasis(pid) }), ID.A);
      check(s.cost === 'fixed', 'BASIS RELOAD: cost basis after the reload = fixed (' + s.cost + ')');
    }

    // ---------------------------------------------------------------- check 7: deleteProj
    console.log('[S7] deleteProj');
    await S.restore(makeBackup());
    {
      await goProjects();
      const delBtn = (id) => '#projTableBody button.btn-del[onclick*="deleteProj(' + id + ')"]';
      const confirmBtns = async (yes) => {
        await P.waitForSelector('#confirmModal.open', { timeout: 4000 });
        if (yes) await P.click('#confirmModal .modal-ftr button:not(.btn-ghost)');
        else await P.click('#confirmModal .modal-ftr button.btn-ghost');
        await P.waitForTimeout(450);
      };
      // Cancel the delete
      let before = await S.dump();
      await P.click(delBtn(ID.B));
      await confirmBtns(false);
      let after = await S.dump();
      let d = lib.diffDumps(before, after, derivedRe);
      check(d.length === 0, 'DELETE then Cancel in the confirm box: nothing changes (' + d.length + ' keys changed)');
      // Delete project B
      before = await S.dump();
      await P.click(delBtn(ID.B));
      await confirmBtns(true);
      after = await S.dump();
      d = lib.diffDumps(before, after, derivedRe);
      check(d.every((x) => x.key === 'en_projects' || x.key === 'en_pdf_bills' || x.key === 'en_deleted_records') && d.length === 3, 'DELETE project B: only en_projects, en_pdf_bills and the deletion records (en_deleted_records, the sync tombstone list) change (' + d.map((x) => x.key).join(', ') + ')');
      const expectedProjects = before.en_projects.filter((p) => p.id !== ID.B);
      check(JSON.stringify(after.en_projects) === JSON.stringify(expectedProjects), 'DELETE project B: en_projects = the stored list without B, every other project byte-equal (' + after.en_projects.length + ' left)');
      const expectedBills = before.en_pdf_bills.map((b) => (b.projId === ID.B ? Object.assign({}, b, { projId: null }) : b));
      check(JSON.stringify(after.en_pdf_bills) === JSON.stringify(expectedBills), 'DELETE project B: only the bill of B lost its project id; the bills of A, C, D and the unassigned bill are byte-equal (' + after.en_pdf_bills.length + ' bills)');
      // Delete project A (has customer data, matrix, hours, budget, alarms, estimate)
      before = await S.dump();
      await P.click(delBtn(ID.A));
      await confirmBtns(true);
      after = await S.dump();
      d = lib.diffDumps(before, after, derivedRe);
      check(d.every((x) => x.key === 'en_projects' || x.key === 'en_pdf_bills' || x.key === 'en_deleted_records') && d.length === 3, 'DELETE project A: only en_projects, en_pdf_bills and the deletion records (en_deleted_records, the sync tombstone list) change (' + d.map((x) => x.key).join(', ') + ')');
      check(JSON.stringify(after.en_projects) === JSON.stringify(before.en_projects.filter((p) => p.id !== ID.A)), 'DELETE project A: en_projects = the stored list without A (' + after.en_projects.length + ' left)');
      const orphan = Object.keys(after).filter((k) => new RegExp('_' + ID.A + '$').test(k));
      note('after deleting project A, ' + orphan.length + ' keys named for its id stay stored (' + orphan.map((k) => k.replace(String(ID.A), '<id>')).join(', ') + '): deleteProj removes the project record only');
      await listMatchesStore('after both deletes');
      await S.reload();
      const left = await projectsNow();
      check(left.length === 2 && left.every((p) => p.id !== ID.A && p.id !== ID.B), 'DELETE RELOAD: the two remaining projects stay after a reload (' + left.length + ')');
    }
    check(S.loadErrors.length === 0, 'no console or page error during any page load (' + S.loadErrors.slice(0, 2).join(' | ') + ')');
    const stray = S.errors.concat(S.pageErrors);
    check(stray.length === 0, 'no console or page error between the steps (' + stray.slice(0, 2).join(' | ') + ')');
    console.log('[S7] requests to other hosts aborted: ' + S.blockedRequests.length);
  } finally {
    await S.close();
  }
}

// Real data, read-only copy in a throwaway profile: check 3 on every project, and the Settings tab against the stored project.
async function realRun(srv) {
  console.log('[S7] real-data mode (read-only; counts only): ' + path.basename(REAL));
  const S = await lib.openApp('s7-real', REPO, srv.base);
  const P = S.page;
  try {
    await S.restore(JSON.parse(fs.readFileSync(REAL, 'utf8')));
    const derivedRe = lib.derivedPathRe(await S.derivedMeterFields());
    const ids = await P.evaluate(() => DB.get('en_projects', []).map((p) => p.id));
    console.log('[S7] real data: ' + ids.length + ' projects');
    let n = 0;
    let bad = 0;
    let settingsBad = 0;
    let badShown = [];
    for (const id of ids) {
      await P.evaluate(() => { const a = document.getElementById('app'); if (a) a.classList.add('visible'); const l = document.getElementById('loginScreen'); if (l) l.style.display = 'none'; });
      await P.evaluate(() => { if (document.getElementById('projDetailView') && getComputedStyle(document.getElementById('projDetailView')).display !== 'none') showList(); });
      await P.evaluate(() => sv('projects', document.querySelector('.s-item[onclick*="\'projects\'"]')));
      await P.waitForSelector('#projTableBody tr', { timeout: 10000 });
      await S.snapshot('r' + n);
      await P.click('#projTableBody button[onclick*="editProj(' + id + ')"]');
      await P.waitForSelector('#projModal.open', { timeout: 5000 });
      await P.click('#projModal button[onclick="saveProject()"]');
      await P.waitForTimeout(450);
      await S.snapshot('s' + n);
      const d = await S.diffSnapshots('r' + n, 's' + n, derivedRe);
      if (d.length) { bad++; badShown.push(d.map((x) => x.key.replace(/_?\d{6,}.*$/, '_<id>') + ' ' + x.paths.slice(0, 2).join('; ')).join(' | ')); }
      // Settings tab equals the stored project
      await P.evaluate((pid) => openDetail(pid), id);
      await P.click('#pdTabBar button[data-tab="settings"]');
      await P.waitForTimeout(200);
      const r = await P.evaluate((pid) => {
        const p = DB.get('en_projects', []).find((x) => x.id === pid);
        const c = getProjectContract(p);
        const l = [...document.querySelectorAll('#ptab-settings label')].find((x) => x.querySelector('input[type=number][max="100"]'));
        const i = l && l.querySelector('input');
        const boxes = [...document.querySelectorAll('#ptab-settings-commodities-' + pid + ' input[type=checkbox]')].map((e) => e.checked);
        const own = ALL_COMMODITIES.flatMap((cm) => [isShownCommodity(pid, cm), isCalcCommodity(pid, cm)]);
        return { pctOk: !!i && parseFloat(i.value) === (parseFloat(p.cscCompensation) || 0) && i.disabled === (c.type !== 'sharedSavings'), boxesOk: JSON.stringify(boxes) === JSON.stringify(own) };
      }, id);
      if (!r.pctOk || !r.boxesOk) settingsBad++;
      n++;
    }
    check(bad === 0, 'real data: open Edit and Save with no change on ' + ids.length + ' projects: ' + bad + ' changed stored data' + (bad ? ' | ' + badShown.join(' || ') : ''));
    check(settingsBad === 0, 'real data: the Settings tab (CSC percent and enabled state = getProjectContract; commodity boxes = isShownCommodity / isCalcCommodity) equals the stored project on ' + ids.length + ' projects (' + settingsBad + ' differ)');
    check(S.loadErrors.length === 0, 'real data: no console or page error during the page load (' + S.loadErrors.length + ')');
  } finally {
    await S.close();
  }
}

(async () => {
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await syntheticRun(srv);
    if (REAL && !SYNTH_ONLY) await realRun(srv);
  } catch (e) {
    failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
  }
  console.log('[S7] ' + passed + ' passed, ' + failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(failed ? 1 : 0);
})();
