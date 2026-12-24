/**
 * test-save-keeps-values-project-ems.js (backlog 191c5db9)
 *
 * Rule: a save writes ONLY what the user changed. Same class as the v415 Edit Billing Period fix
 * (tools/test-bill-save-keeps-values.js).
 *   C1-C4  Project modal (app/energy-savings.js editProj / saveProject)
 *   D1-D3  EMS Leads drawer (energy-department.html emsOpenDrawer/emsSaveDrawer and
 *          ems-leads.html openDrawer/saveDrawerChanges), plus EmsLeadsStore.changedFields
 * Real app code in a vm sandbox. Form inputs are test doubles that behave like the browser: a number input
 * refuses text such as "$12,000", a date input refuses a non-ISO date, a select with no matching option
 * shows "". Synthetic data only.
 *
 * Usage: node tools/test-save-keeps-values-project-ems.js
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const clone = (o) => JSON.parse(JSON.stringify(o));

let failures = 0;
let passes = 0;
function check(name, ok, detail) {
  if (ok) {
    passes++;
    console.log('PASS ' + name);
  } else {
    failures++;
    console.log('FAIL ' + name + (detail ? ' -- ' + detail : ''));
  }
}
function deepEq(a, b) {
  try {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
    return true;
  } catch (e) {
    return false;
  }
}
function diffKeys(a, b) {
  const keys = new Set(Object.keys(a).concat(Object.keys(b)));
  return [...keys].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

// ---- browser-like input doubles
function makeInput(kind, options) {
  let v = '';
  const opts = options ? options.map((o) => ({ value: o })) : [];
  const attrs = {};
  const el = {
    style: {},
    classList: { add() {}, remove() {}, contains: () => false },
    dataset: {},
    textContent: '',
    disabled: false,
    tagName: kind === 'select' ? 'SELECT' : 'INPUT',
    type: kind === 'date' ? 'date' : kind === 'number' ? 'number' : 'text',
    nextElementSibling: null,
    setAttribute: (k, x) => (attrs[k] = x),
    hasAttribute: (k) => k in attrs,
    remove() {
      if (el._owner) el._owner.removeOpt(el);
      if (el._noteOf) el._noteOf.nextElementSibling = null;
    },
    // select with appendChild(option) and option[data-stored-extra] lookup
    appendChild(o) {
      o._owner = el;
      opts.push(o);
    },
    removeOpt(o) {
      opts.splice(opts.indexOf(o), 1);
    },
    querySelectorAll: () => opts.filter((o) => o.hasAttribute && o.hasAttribute('data-stored-extra')),
    insertAdjacentElement(where, n) {
      n._noteOf = el;
      el.nextElementSibling = n;
    },
  };
  Object.defineProperty(el, 'value', {
    get: () => v,
    set: (x) => {
      x = x == null ? '' : String(x);
      if (kind === 'number') v = /^\s*-?(\d+\.?\d*|\.\d+)\s*$/.test(x) ? x : '';
      else if (kind === 'date') v = /^\d{4}-\d\d-\d\d$/.test(x) ? x : '';
      else if (kind === 'select') v = opts.some((o) => o.value === x) ? x : '';
      else v = x;
    },
  });
  return el;
}

// =====================================================================================
// PROJECT MODAL
// =====================================================================================
const MP_SPEC = {
  name: ['text'],
  client: ['text'],
  addr: ['text'],
  zip: ['text'],
  type: ['select', ['K-12 School', 'Office', 'Hospital']],
  sqft: ['text'], // hidden input in the page
  coolType: ['text'],
  coolEff: ['text'],
  coolEffUnit: ['text'],
  heatType: ['text'],
  heatEff: ['text'],
  heatEffUnit: ['text'],
  status: ['select', ['planning', 'active', 'complete']],
  phase: ['select', ['', 'Design', 'Start-Up & Testing']],
  pm: ['text'],
  tech: ['text'],
  sa: ['text'],
  contract: ['number'],
  savings: ['number'],
  baselineComparison: ['select', ['normalized', 'actual']],
  escalation: ['number'],
  contractType: ['select', ['', 'sharedSavings', 'fixedProject', 'none']],
  cscCompensation: ['number'],
  start: ['date'],
  end: ['date'],
  progress: ['number'],
  priority: ['select', ['low', 'normal', 'high']],
  tags: ['text'],
};

function makeProjectSandbox() {
  const dom = {};
  Object.keys(MP_SPEC).forEach((k) => (dom['mp-' + k] = makeInput(MP_SPEC[k][0], MP_SPEC[k][1])));
  ['mp-edit-id', 'mp-customer-new', 'mp-baselineDesc', 'projModal', 'projModalTitle', 'mp-notes-editor', 'projDetailView'].forEach(
    (id) => (dom[id] = makeInput('text')),
  );
  dom['projDetailView'].style.display = 'none';
  const sandbox = {
    document: {
      getElementById: (id) => dom[id] || null,
      addEventListener() {},
      createElement: () => makeInput('text'),
      querySelectorAll: () => [],
      querySelector: () => null,
      body: makeInput('text'),
    },
    console: { log() {}, warn() {}, error() {} },
    navigator: { userAgent: 'node' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setInterval: () => 0,
    clearInterval() {},
    setTimeout: () => 0,
    clearTimeout() {},
    requestAnimationFrame: () => 0,
    addEventListener() {},
    fetch: () => Promise.reject(new Error('no network in test')),
  };
  sandbox.window = sandbox;
  sandbox.__dom = dom;
  vm.createContext(sandbox);
  ['lib/formatting.js', 'computations/csc.js', 'app/energy-savings.js', 'app/core.js'].forEach((f) => {
    try {
      vm.runInContext(read(f), sandbox, { filename: path.basename(f) });
    } catch (e) {
      throw new Error('load failed ' + f + ': ' + e.message);
    }
  });
  vm.runInContext(
    `
    var __store = { en_customers: [{ id: 'cust_1', name: 'Example School District' }] };
    var __writes = [];
    var __cfg = {};
    var __bldgs = [{ id: 'b1', name: 'Bldg One' }, { id: 'b2', name: 'Bldg Two' }];
    sget = function (k, fb) { return __store[k] !== undefined ? __store[k] : fb; };
    sset = function (k, v) { __store[k] = v; __writes.push(k); return Promise.resolve(); };
    DB = { get: function (k, fb) { return __cfg[k] !== undefined ? __cfg[k] : fb; }, set: function (k, v) { __cfg[k] = v; __writes.push(k); } };
    calcAutoProgress = function () { return 60; };
    showToast = function () {};
    renderModalContacts = function () {};
    refreshCustomerDropdown = function () {};
    renderMpBuildingsChecklist = function () {};
    _mpAutofillPopulateSourceDropdown = function () {};
    renderProjTable = function () {};
    renderSidebarFolders = function () {};
    refreshProjDropdowns = function () {};
    updateHomeStats = function () {};
    renderDetail = function () {};
    getUDBldgs = function () { return __bldgs; };
    `,
    sandbox,
  );
  return sandbox;
}

function storedProject() {
  return {
    id: 101,
    name: 'Example Project',
    customerId: 'cust_1',
    client: 'Example School District',
    scope: { buildingIds: ['b1'], meterExcludeIds: [] },
    addr: ' 100 Example Rd ',
    zip: '66000',
    type: 'Custom Facility Type', // not an option of the select
    sqft: 12345.5,
    coolType: 'Chiller',
    heatType: 'Boiler',
    coolEff: 0.62,
    coolEffUnit: 'kW/Ton',
    heatEff: 0,
    heatEffUnit: 'AFUE',
    status: 'active',
    phase: 'Commissioning', // legacy value the page maps for display
    pm: 'Pat Example',
    tech: 'Tech Example',
    sa: 'SA999',
    contacts: [{ id: 'c1', title: 'Mgr', first: 'Sam', last: 'Sample', phone: '555-0100', email: 'sam@example.test' }],
    contact: 'Sam Sample',
    phone: '555-0100',
    email: 'sam@example.test',
    contract: 125000.75,
    savings: 18000.5,
    baselineComparison: 'actual',
    escalation: 0,
    contractType: 'legacyUnknownType', // not an option, getProjectContract gives null
    cscCompensation: 12.5,
    start: '2026-01-15',
    end: '2026-12-31',
    progress: 20, // below the auto value 60
    priority: 'high',
    notes: '<p>Stored note</p>',
    tags: 'bas, example',
  };
}

function openEdit(sb, proj) {
  sb.__proj = clone(proj);
  vm.runInContext(
    '__store.en_projects = [__proj]; projects = __store.en_projects; __writes.length = 0; __cfg = {}; _mpSelectedCustomerId = __proj.customerId; _mpPendingCustomerName = "";' +
      '_mpBuildingsChecklistState = { buildingIds: (__proj.scope||{}).buildingIds || [], meterExcludeIds: [] };',
    sb,
  );
  vm.runInContext('editProj(101)', sb);
}
function setIn(sb, key, val) {
  sb.__dom['mp-' + key].value = val;
}
function save(sb) {
  vm.runInContext('saveProject()', sb);
  return {
    proj: clone(vm.runInContext('projects.find(function (p) { return p.id === 101; })', sb)),
    writes: clone(vm.runInContext('__writes', sb)),
    cfg: clone(vm.runInContext('__cfg', sb)),
  };
}

(function projectTests() {
  const before = storedProject();

  // C1 open and Save with no edit
  {
    const sb = makeProjectSandbox();
    openEdit(sb, before);
    const r = save(sb);
    check('C1 no edit: project deep-equals before', deepEq(r.proj, before), 'changed: ' + diffKeys(r.proj, before).join(','));
    check(
      'C1 no edit: no bldgperf_cfg_*/bldgsavproj_cfg_* write',
      !r.writes.some((w) => /^bldg(perf|savproj)_cfg_/.test(w)) && Object.keys(r.cfg).length === 0,
      JSON.stringify(r.writes),
    );
    check('C1 escalation 0 stays 0 (number)', r.proj.escalation === 0);
    check('C1 sqft keeps the decimal', r.proj.sqft === 12345.5);
    check('C1 progress stays 20 (auto 60 not stored)', r.proj.progress === 20);
    check('C1 unknown contractType, type and phase kept', r.proj.contractType === 'legacyUnknownType' && r.proj.type === 'Custom Facility Type' && r.proj.phase === 'Commissioning');
  }
  // C1b a project with sparse fields (keys absent) stays sparse
  {
    const sparse = { id: 101, name: 'Sparse Project', customerId: 'cust_1', client: 'Old Cached Name' };
    const sb = makeProjectSandbox();
    openEdit(sb, sparse);
    const r = save(sb);
    check('C1b sparse project: deep-equals before (client cache not overwritten)', deepEq(r.proj, sparse), 'changed: ' + diffKeys(r.proj, sparse).join(','));
  }
  // C2 name only
  {
    const sb = makeProjectSandbox();
    openEdit(sb, before);
    setIn(sb, 'name', '  Renamed Project  ');
    const r = save(sb);
    const d = diffKeys(r.proj, before);
    check('C2 name only: only name changes', d.length === 1 && d[0] === 'name' && r.proj.name === 'Renamed Project', 'changed: ' + d.join(','));
    check('C2 no cfg write', Object.keys(r.cfg).length === 0);
  }
  // C2b progress changed by the user
  {
    const sb = makeProjectSandbox();
    openEdit(sb, before);
    setIn(sb, 'progress', '75');
    const r = save(sb);
    const d = diffKeys(r.proj, before);
    check('C2b progress input changed: only progress changes, stored as 75', d.length === 1 && d[0] === 'progress' && r.proj.progress === 75, 'changed: ' + d.join(','));
  }
  // C3 escalation changed
  {
    const sb = makeProjectSandbox();
    openEdit(sb, before);
    setIn(sb, 'escalation', '3.5');
    const r = save(sb);
    const d = diffKeys(r.proj, before);
    check('C3 escalation changed: only escalation changes', d.length === 1 && d[0] === 'escalation' && r.proj.escalation === 3.5, 'changed: ' + d.join(','));
    check(
      'C3 cfg escPct rewritten for every building as today',
      ['b1', 'b2'].every((b) => r.cfg['bldgperf_cfg_' + b] && r.cfg['bldgperf_cfg_' + b].escPct === 3.5 && r.cfg['bldgsavproj_cfg_' + b] && r.cfg['bldgsavproj_cfg_' + b].escPct === 3.5),
      JSON.stringify(r.cfg),
    );
  }
  // C3b escalation 0 typed over a blank escalation stores 0 and propagates 0
  {
    const noEsc = Object.assign(storedProject(), { escalation: null });
    const sb = makeProjectSandbox();
    openEdit(sb, noEsc);
    setIn(sb, 'escalation', '0');
    const r = save(sb);
    check('C3b typing 0 stores 0 (not null)', r.proj.escalation === 0 && r.cfg['bldgperf_cfg_b1'] && r.cfg['bldgperf_cfg_b1'].escPct === 0, JSON.stringify(r.proj.escalation));
  }
  // C4 new project
  {
    const sb = makeProjectSandbox();
    vm.runInContext('projects = []; __store.en_projects = projects; __writes.length = 0; openProjModal(); _mpSelectedCustomerId = "cust_1";', sb);
    setIn(sb, 'name', 'Brand New');
    setIn(sb, 'sqft', '5000.9');
    setIn(sb, 'contract', '1000');
    setIn(sb, 'escalation', '2');
    setIn(sb, 'progress', '5');
    vm.runInContext('saveProject()', sb);
    const np = clone(vm.runInContext('projects[0]', sb));
    check(
      'C4 new project saved with every field as before',
      np && np.name === 'Brand New' && np.sqft === 5000 && np.contract === 1000 && np.escalation === 2 && np.progress === 5 && np.client === 'Example School District' && np.customerId === 'cust_1' && np.heatEff === 0 && np.status === 'planning' && np.priority === 'normal' && np.baselineComparison === 'normalized' && Array.isArray(np.contacts) && np.scope && Array.isArray(np.scope.buildingIds) && 'contractType' in np === true || (np && !('contractType' in np)),
      JSON.stringify(np),
    );
    check('C4 new project with escalation still propagates cfg', vm.runInContext('(__cfg["bldgperf_cfg_b1"] || {}).escPct', sb) === 2);
  }
})();

// =====================================================================================
// EMS LEADS DRAWER
// =====================================================================================
const LEAD_FIELDS = {
  company: ['text'],
  stage: ['select', ['', 'New', 'Qualified', 'Proposal']],
  priority: ['select', ['', 'low', 'medium', 'high']],
  clientType: ['select', ['', 'School', 'Retail']],
  cscContact: ['text'],
  cscEngineer: ['text'],
  saNum: ['text'],
  webctrlVersion: ['text'],
  renewalDate: ['date'],
  type: ['select', ['', 'BAS', 'Audit']],
  annualValue: ['text'], // text input, inputmode decimal: shows the stored text
  contactName: ['text'],
  contactTitle: ['text'],
  contactPhone: ['text'],
  contactEmail: ['text'],
  nextActionDate: ['date'],
  lastContact: ['date'],
  nextAction: ['text'],
  notes: ['text'],
  tags: ['text'],
  address: ['text'],
  city: ['text'],
  state: ['text'],
  zip: ['text'],
  buildingType: ['select', ['', 'Office', 'School / K-12']],
  buildingSqft: ['text'],
};

function sliceBetween(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  const b = src.indexOf(endMarker, a);
  if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? startMarker : endMarker));
  return src.slice(a, b);
}

function leadFixture() {
  return {
    id: 'L1',
    company: 'Example Co',
    stage: 'Won Back', // no option
    priority: 'high',
    clientType: 'School',
    cscContact: 'Pat',
    annualValue: '$12,000', // a number input cannot show this
    contactName: 'Sam Sample',
    contactEmail: 'sam@example.test',
    renewalDate: 'sometime in spring', // unparseable
    nextActionDate: '3/5/2027', // parseable, not ISO
    lastContact: '2026-10-02',
    nextAction: 'Call back',
    notes: 'Stored note',
    tags: ['a', 'b'],
    'SA #': 'SA-777', // legacy key, shown as saNum
    'WebCTRL Version': '8.5',
    buildingType: 'Warehouse', // no option (ems-leads.html)
    buildingSqft: '1,200', // number input cannot show (ems-leads.html)
    address: '1 Example St',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeLeadSandbox(page) {
  const dom = {};
  const prefix = page === 'ems-leads' ? 'd-' : 'ed-';
  Object.keys(LEAD_FIELDS).filter((k) => !(page !== 'ems-leads' && ['notes', 'address', 'city', 'state', 'zip', 'buildingType', 'buildingSqft'].indexOf(k) >= 0)).forEach((k) => (dom[prefix + k] = makeInput(LEAD_FIELDS[k][0], LEAD_FIELDS[k][1])));
  ['emsDrawerTitle', 'drawerTitle', 'emsDrawerOverlay', 'emsLeadDrawer', 'drawerOverlay', 'leadDrawer', 'emsAIOutput', 'aiOutput'].forEach((id) => (dom[id] = makeInput('text')));
  const sandbox = {
    document: {
      getElementById: (id) => dom[id] || null,
      querySelectorAll: () => [],
      querySelector: () => null,
      createElement: (tag) => makeInput(tag === 'option' ? 'text' : 'text'),
    },
    console: { log() {}, warn() {}, error() {} },
    window: null,
  };
  sandbox.window = sandbox;
  sandbox.__dom = dom;
  vm.createContext(sandbox);
  vm.runInContext(read('lib/date-helpers.js'), sandbox);
  vm.runInContext(read('app/ems-leads-store.js').replace(/^const EmsLeadsStore/m, 'var EmsLeadsStore'), sandbox);
  if (page === 'ems-leads') {
    const src = read('ems-leads.html');
    vm.runInContext(
      `var leads = [], activeLeadId = null, __saves = 0;
       function save() { __saves++; } function renderAll() {} function renderActivityLog() {} function switchDTab() {}
       function showToast() {}
       ` + sliceBetween(src, 'function openDrawer(id)', 'function onStageChange'),
      sandbox,
    );
  } else {
    const src = read('energy-department.html');
    vm.runInContext(
      `var emsLeads = [], emsActiveId = null, __saves = 0;
       function emsSave() { __saves++; } function emsRenderAll() {} function emsRenderActivity() {} function emsRenderExtraFields() {}
       function emsRenderBuildings() {} function emsSaveBuildingsFromDOM() { return false; } function emsClientTypeOptions() { return ''; }
       function emsDTab() {} function showToast() {}
       `,
      sandbox,
    );
    // pattern consts, date helpers, drawer functions: real source text from the page
    const sa = src.indexOf('const SA_PATTERNS');
    const rdStart = src.indexOf('const RD_PATTERNS');
    const rdm = { index: rdStart, 0: src.slice(rdStart, src.indexOf('};', rdStart) + 2) };
    const patterns = src.slice(sa, rdm.index + rdm[0].length);
    vm.runInContext(patterns, sandbox);
    const dates = sliceBetween(src, 'function emsParseRawDate', 'function emsOverdue');
    vm.runInContext(dates, sandbox);
    const known = sliceBetween(src, 'const EMS_KNOWN_KEYS', 'window.emsOpenDrawer');
    vm.runInContext(known, sandbox);
    const drawer = sliceBetween(src, 'window.emsOpenDrawer = function', 'function emsRenderExtraFields');
    vm.runInContext(drawer, sandbox);
  }
  return sandbox;
}

function leadRun(page, mutate, override) {
  const sb = makeLeadSandbox(page);
  const orig = Object.assign(leadFixture(), override || {});
  sb.__lead = clone(orig);
  const openFn = page === 'ems-leads' ? 'openDrawer' : 'window.emsOpenDrawer';
  const saveFn = page === 'ems-leads' ? 'saveDrawerChanges' : 'window.emsSaveDrawer';
  const listVar = page === 'ems-leads' ? 'leads' : 'emsLeads';
  const idVar = page === 'ems-leads' ? 'activeLeadId' : 'emsActiveId';
  vm.runInContext(`${listVar} = [__lead]; ${idVar} = null; __saves = 0;`, sb);
  vm.runInContext(`${openFn}('L1')`, sb);
  const afterOpen = clone(sb.__lead);
  if (mutate) mutate(sb.__dom, page === 'ems-leads' ? 'd-' : 'ed-');
  vm.runInContext(`${saveFn}()`, sb);
  return { orig, afterOpen, after: clone(sb.__lead), saves: vm.runInContext('__saves', sb), dom: sb.__dom };
}

['ems-leads', 'energy-department'].forEach((page) => {
  // opening changes nothing stored
  {
    const r = leadRun(page, null);
    check('D0 ' + page + ': opening the drawer changes nothing stored', deepEq(r.afterOpen, r.orig), 'changed: ' + diffKeys(r.afterOpen, r.orig).join(','));
    check('D1 ' + page + ': open + Save with no edit: lead deep-equals before', deepEq(r.after, r.orig), 'changed: ' + diffKeys(r.after, r.orig).join(','));
    check('D1 ' + page + ': annualValue "$12,000" kept', r.after.annualValue === '$12,000');
    const pf = page === 'ems-leads' ? 'd-' : 'ed-';
    check('D1s ' + page + ': drawer SHOWS stage "Won Back"', r.dom[pf + 'stage'].value === 'Won Back', JSON.stringify(r.dom[pf + 'stage'].value));
    check('D1s ' + page + ': drawer SHOWS annualValue "$12,000"', r.dom[pf + 'annualValue'].value === '$12,000', JSON.stringify(r.dom[pf + 'annualValue'].value));
    if (page === 'ems-leads') {
      check('D1s ems-leads: drawer SHOWS buildingType "Warehouse" and buildingSqft "1,200"', r.dom['d-buildingType'].value === 'Warehouse' && r.dom['d-buildingSqft'].value === '1,200');
    }
    // ems-leads.html has no renewal date input: its unparseable-date case is nextActionDate
    const dateField = page === 'ems-leads' ? 'nextActionDate' : 'renewalDate';
    const rd = leadRun(page, null, page === 'ems-leads' ? { nextActionDate: 'sometime in spring' } : null);
    const note = rd.dom[pf + dateField].nextElementSibling;
    check('D1s ' + page + ': unparseable date shows "Stored: sometime in spring"', !!note && note.textContent === 'Stored: sometime in spring', note && note.textContent);
    check('D1s ' + page + ': unparseable date, Save no edit writes nothing', deepEq(rd.after, rd.orig) && rd.saves === 0);
    check('D1s ' + page + ': parseable date has no note', !r.dom[pf + 'lastContact'].nextElementSibling);
    const rp = leadRun(page, null, { priority: 'Urgent' });
    check('D1s ' + page + ': off-list priority "Urgent" shown, Save no edit writes nothing', rp.dom[pf + 'priority'].value === 'Urgent' && deepEq(rp.after, rp.orig) && rp.saves === 0, 'saves ' + rp.saves);
    check('D1s ' + page + ': Save no edit writes nothing (no save call)', r.saves === 0, 'saves ' + r.saves);
    // one edit writes only that field, also next to a shown extra option
    const re = leadRun(page, (dom, p) => (dom[p + 'stage'].value = 'Won'), { priority: 'Urgent' });
    const de = diffKeys(re.after, re.orig).filter((k) => k !== 'updatedAt');
    check('D1s ' + page + ': one edit (stage) writes only stage', de.length === 1 && de[0] === 'stage', 'changed: ' + de.join(','));
    const src = read('app/ems-leads-store.js');
    const helper = src.slice(src.indexOf('function showStoredValue'), src.indexOf('return { KEYS'));
    check('D1s showStoredValue builds stored text with textContent, never innerHTML', /textContent/.test(helper) && !/innerHTML/.test(helper));
    check('D1 ' + page + ': unparseable date and no-option stage/priority kept', r.after.renewalDate === 'sometime in spring' && r.after.stage === 'Won Back');
  }
  // D2 nextAction only
  {
    const r = leadRun(page, (dom, p) => (dom[p + 'nextAction'].value = 'Send proposal'));
    const d = diffKeys(r.after, r.orig).filter((k) => k !== 'updatedAt');
    check('D2 ' + page + ': nextAction only changes', d.length === 1 && d[0] === 'nextAction' && r.after.nextAction === 'Send proposal', 'changed: ' + d.join(','));
    check('D2 ' + page + ': updatedAt stamped and saved once', r.after.updatedAt !== r.orig.updatedAt && r.saves === 1, 'saves ' + r.saves);
  }
  // D3 annualValue typed
  {
    const r = leadRun(page, (dom, p) => (dom[p + 'annualValue'].value = '5000'));
    const d = diffKeys(r.after, r.orig).filter((k) => k !== 'updatedAt');
    check('D3 ' + page + ': annualValue 5000 stored as the form string "5000"', d.length === 1 && r.after.annualValue === '5000', 'changed: ' + d.join(',') + ' value ' + JSON.stringify(r.after.annualValue));
  }
  // tags changed
  {
    const r = leadRun(page, (dom, p) => (dom[p + 'tags'].value = 'x, y ,'));
    check('D4 ' + page + ': tags edit stored as trimmed array', deepEq(r.after.tags, ['x', 'y']));
  }
});
{
  // energy-department only: legacy keys are shown but not copied; notes
  const r = leadRun('energy-department', null);
  check('D5 energy-department: legacy "SA #" key still there, saNum not created', r.after['SA #'] === 'SA-777' && !('saNum' in r.after) && !('webctrlVersion' in r.after));
  const r2 = leadRun('energy-department', (dom) => (dom['ed-saNum'].value = 'SA-888'));
  check('D5b energy-department: saNum typed by user is stored', r2.after.saNum === 'SA-888');
  check('D5c energy-department: parseable non-ISO date shown ISO, stored unchanged', r.after.nextActionDate === '3/5/2027' && r.dom['ed-nextActionDate'].value === '2027-03-05', r.dom['ed-nextActionDate'].value);
}
{
  const S = require(path.join(root, 'app', 'ems-leads-store.js'));
  const out = S.changedFields({ a: '1', b: '2' }, { a: '1', b: '3', c: 'x' });
  check('D6 EmsLeadsStore.changedFields returns only differing keys', deepEq(out, { b: '3', c: 'x' }));
  check('D6b changedFields with no initial treats all as changed', deepEq(S.changedFields(null, { a: '1' }), { a: '1' }));
}

console.log('\n' + passes + ' passed, ' + failures + ' failed');
process.exit(failures ? 1 : 0);
