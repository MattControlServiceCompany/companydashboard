// tools/section-seed.js: SYNTHETIC data for the section tests (tools/test-section-*.js, backlog 191c5db9, plan 12.1 a).
// No client names, no real addresses. It builds a flat backup object (the shape of a Site Data backup: key -> value, plus
// `_companyHubBackup: true`) that tools/section-test-lib.js restores through window.__siteUI.restoreData, as the gate does.
//   Project A (id 900201): CONTRACTED (sharedSavings, 60 percent). Customer cust_900201. Two buildings, four meters:
//       building bSynA: electric (with kW), gas, propane, water; building bSynB: electric + gas.
//       14 months of bills each (2025-01 to 2026-02). Baseline = 2025-01 to 2025-12. No meter is frozen in the plain seed;
//       buildBackup({ frozenOverlay: { <meterId>: <contractFrozen record> } }) stores records the app made earlier, so a test
//       can have one building frozen and one not.
//   Project B (id 900202): projected savings (fixedProject, no contract). 3 measures, one with a cost line. One building, one meter.
//   Project C (id 900203): empty (no contract, no utility data).
// Plus: matrix rows, pricing catalog and estimate, a budget, hours, tasks, a calendar config, BAS alarm rows, one EMS lead.
// Not seeded: BAS trend data (en_bas_<id>); its stored shape is too complex to fake. Reported as not covered by S0.
'use strict';

const IDS = { A: 900201, B: 900202, C: 900203 };
const CUST = { A: 'cust_900201', B: 'cust_900202', C: 'cust_900203' };
const BLDG = { A1: 'bSynA', A2: 'bSynB', B1: 'bSynC' };
const METER = { elec: 'mSynElecA', gas: 'mSynGasA', propane: 'mSynPropA', water: 'mSynWaterA', elecB: 'mSynElecB', gasB: 'mSynGasB', elecC: 'mSynElecC' };
const MONTHS = []; // 2025-01 .. 2026-02 (14 months)
for (let i = 0; i < 14; i++) MONTHS.push(i < 12 ? '2025-' + String(i + 1).padStart(2, '0') : '2026-' + String(i - 11).padStart(2, '0'));
const BASELINE_MONTHS = MONTHS.slice(0, 12);

const lastDay = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
const span = (ym) => ({ start: ym + '-01', end: ym + '-' + String(lastDay(ym)).padStart(2, '0'), numberOfDays: String(lastDay(ym)) });
// A seasonal curve: winter high (heating), summer high (cooling), made up.
const season = (ym, base, heat, cool) => {
  const m = +ym.slice(5, 7);
  const h = [1, 0.85, 0.6, 0.3, 0.05, 0, 0, 0, 0.05, 0.3, 0.65, 0.95][m - 1];
  const c = [0, 0, 0, 0.1, 0.4, 0.8, 1, 0.95, 0.5, 0.1, 0, 0][m - 1];
  const post = ym >= '2026-01' ? 0.92 : 1; // a little lower after the baseline year
  return Math.round((base + heat * h + cool * c) * post * 100) / 100;
};

function electricBill(meterId, ym, scale) {
  const kwh = season(ym, 40000 * scale, 12000 * scale, 30000 * scale);
  const kw = Math.round((150 + 0.002 * kwh) * 100) / 100;
  const kwhCharge = Math.round(kwh * 0.0521 * 100) / 100;
  const demandCharge = Math.round(kw * 6.1 * 100) / 100;
  const facCharge = Math.round(kw * 2.5 * 100) / 100;
  return Object.assign({ id: 'r' + meterId + ym, commodity: 'Electric', kwh, facKW: kw.toFixed(4), demandKW: kw.toFixed(4), billedKW: kw.toFixed(4), demandRate: 6.1, demandCharge: demandCharge.toFixed(2), facilitiesRate: 2.5, facilitiesCharge: facCharge.toFixed(2), ecaRate: 0.0171, customerCharge: '102.86', totalCost: Math.round((kwhCharge + demandCharge + facCharge + 102.86) * 100) / 100, utilityCompany: 'Synth Power Co', accountNumber: 'SYN-E-' + meterId }, span(ym));
}
function gasBill(meterId, ym, scale) {
  const therms = season(ym, 200 * scale, 2400 * scale, 0);
  const gasCharge = Math.round(therms * 0.79 * 100) / 100;
  return Object.assign({ id: 'r' + meterId + ym, commodity: 'Gas', therms, gasCharge, customerCharge: 23.33, totalCost: Math.round((gasCharge + 23.33) * 100) / 100, utilityCompany: 'Synth Gas Co', accountNumber: 'SYN-G-' + meterId }, span(ym));
}
function propaneBill(meterId, ym) {
  const gal = season(ym, 120, 900, 0);
  return Object.assign({ id: 'r' + meterId + ym, commodity: 'Propane', gallonsDelivered: gal, unitPrice: '1.6900', totalPropaneRate: '1.69000', totalCost: Math.round(gal * 1.69 * 100) / 100, utilityCompany: 'Synth Propane Co', accountNumber: 'SYN-P-' + meterId }, span(ym));
}
function waterBill(meterId, ym) {
  const usage = season(ym, 90000, 20000, 60000);
  const charge = Math.round((usage / 1000) * 8.9 * 100) / 100;
  return Object.assign({ id: 'r' + meterId + ym, commodity: 'Water', waterUsage: usage, waterCharge: charge, totalCost: Math.round((charge + 5.26) * 100) / 100, utilityCompany: 'Synth Water Co', accountNumber: 'SYN-W-' + meterId }, span(ym));
}
function meter(id, commodity, unit, bills, withBaseline, frozenOverlay) {
  const m = { id, commodity, provider: 'Synth ' + commodity + ' Co', account: 'SYN-' + id, meter: '', maddr: '1 Test St', billUnit: unit, displayUnit: unit, inclusive: true, bills };
  if (withBaseline) {
    m.baseline = { start: BASELINE_MONTHS[0], end: BASELINE_MONTHS[11], months: BASELINE_MONTHS.slice(), reg: null, overrides: {} };
    if (frozenOverlay && frozenOverlay[id]) m.baseline.contractFrozen = JSON.parse(JSON.stringify(frozenOverlay[id]));
  }
  return m;
}

// Calendar data for one project (added for tools/test-dash-sched-actions.js; used only when buildBackup({ calendar: { today } })).
// today = the Chicago calendar day of the run (YYYY-MM-DD). The project gets: a saved calendar copy with `todo` events on that day
// (each in its own building, each needing a WebCTRL change because the BAS schedule ends before the event) and one covered event, a space
// map that ties each event to a BAS program, and a saved BAS import at the start of that Chicago day (never later than the run itself: a Done mark made during the run must not be older than the import). All names are made up.
function calendarSeed(pid, cal) {
  const day = cal.today;
  const todo = cal.todo == null ? 4 : cal.todo;
  const iso = (h) => { // the local Chicago time h:00 on `day`, as an ISO string
    for (const off of ['-05:00', '-06:00']) {
      const t = new Date(day + 'T' + String(h).padStart(2, '0') + ':00:00' + off);
      const back = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(t);
      const g = (k) => back.find((x) => x.type === k).value;
      if (g('year') + '-' + g('month') + '-' + g('day') === day && +g('hour') === h) return t.toISOString();
    }
    throw new Error('no Chicago time for ' + day + ' ' + h);
  };
  const occ = (a, b) => [[0, a, 'unocc'], [a, b, 'occ'], [b, 0, 'unocc']];
  const names = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'];
  const events = {};
  const spaces = {};
  const rows = {};
  names.slice(0, todo).forEach((n, i) => {
    const loc = '/Test District/Test ' + n + ' Hall/Area 1';
    const prog = 'AHU-' + (i + 1) + ' - Room';
    events['syn-todo-' + i] = ['Game - ' + n + ' Room', iso(18), iso(21), 0, ''];
    spaces[(n + ' Room').toLowerCase()] = { space: n + ' Room', programs: [loc + '|' + prog], confirmed: true };
    rows[loc + '|' + prog] = occ(300, 1080); // occupied to 6:00 PM only: the 6 PM to 9 PM event is not covered
  });
  events['syn-covered'] = ['Meet - Omega Room', iso(9), iso(10), 0, ''];
  spaces['omega room'] = { space: 'Omega Room', programs: ['/Test District/Test Omega Hall/Area 1|AHU-9 - Room'], confirmed: true };
  rows['/Test District/Test Omega Hall/Area 1|AHU-9 - Room'] = occ(300, 960);
  return {
    ['en_cal_snap_' + pid]: { fetchedAt: day + 'T12:00:00.000Z', count: Object.keys(events).length, window: { from: day, to: day }, events },
    ['en_space_map_' + pid]: { spaces },
    ['en_bas_snap_' + pid]: { [day]: { importedAt: iso(0), rows } },
  };
}

function buildBackup(opts) {
  opts = opts || {};
  const fo = opts.frozenOverlay || null;
  const projA = {
    id: IDS.A, name: 'SYNTH Contracted', client: 'Synth District A', customerId: CUST.A, addr: '1 Test St, Test City, TS 66000', zip: '66000', type: 'K-12 School',
    status: 'active', phase: 'Energy Management Services', start: '2025-12-17', end: '2028-12-17', progress: 20, contacts: [{ name: 'Synth Contact', role: 'Owner', email: 'contact@example.test', phone: '' }],
    pm: '', tech: '', notes: '', scope: { buildingIds: [BLDG.A1, BLDG.A2], meterExcludeIds: [] }, contractType: 'sharedSavings', cscCompensation: 60, escalation: 3.5,
    baselineComparison: 'normalized', savingsData: { blRates: {}, measures: [] }, meetings: [], recurringMeetings: [], approvedChanges: [], districtCalendar: [],
    setpoints: [], calcCommodities: ['Electric', 'Gas', 'Propane', 'Water'], shownCommodities: ['Electric', 'Gas', 'Propane', 'Water'],
  };
  const costLine = { id: 'cl1', kind: 'thirdParty', label: 'Synth controls upgrade', vendor: 'Synth Vendor', amount: 12000, hours: null };
  const projB = {
    id: IDS.B, name: 'SYNTH Projected', client: 'Synth Library B', customerId: CUST.B, addr: '2 Test St, Test City, TS 66000', zip: '66000', type: 'Municipal / Government',
    status: 'planning', phase: 'Audit / Assessment', start: '2026-01-01', end: '2026-12-31', progress: 50, contacts: [], pm: '', tech: '', notes: '',
    scope: { buildingIds: [BLDG.B1], meterExcludeIds: [] }, contractType: 'fixedProject', cscCompensation: 0, escalation: null, baselineComparison: 'normalized',
    savingsData: {
      blRates: {},
      measures: [1, 2, 3].map((n) => ({ id: 'mSynMsr' + n, selected: true, msrNum: String(n), bldgId: BLDG.B1, desc: 'Synth measure ' + n, notes: '', sqft: 20000, costLines: n === 1 ? [costLine] : [],
        kwh: [1200, 1100, 900, 700, 800, 1500, 2000, 1900, 1200, 800, 900, 1100].map((x) => x * n), kw: [0, 0, 0, 0, 0, 5, 8, 8, 4, 0, 0, 0].map((x) => x * n),
        gas: [300, 250, 150, 60, 0, 0, 0, 0, 0, 50, 140, 280].map((x) => x * n), propane: Array(12).fill(0),
        rates: { kwSummer: 13.5, kwWinter: 9, kwhSummer: 0.0694, kwhWinter: 0.0597, thermRate: 0.79, gallonRate: 0 }, totalDollar: 0 })),
    },
    meetings: [], recurringMeetings: [], approvedChanges: [], districtCalendar: [], setpoints: [],
  };
  // projC has no savingsData and no districtCalendar (a project saved before those fields): opening pages must not attach empty ones (191c5db9).
  const projC = { id: IDS.C, name: 'SYNTH Empty', client: 'Synth Client C', customerId: CUST.C, addr: '', type: 'Other', status: 'planning', phase: 'Audit / Assessment', start: '', end: '', progress: 0, contacts: [], pm: '', tech: '', notes: '',
    scope: { buildingIds: [], meterExcludeIds: [] }, contractType: 'none', cscCompensation: 0, escalation: null, baselineComparison: 'normalized', meetings: [], recurringMeetings: [], approvedChanges: [], setpoints: [] };

  const utilA = { buildings: [
    { id: BLDG.A1, name: 'Synth Hall', addr: '1 Test St, Test City, TS 66000', zip: '66000', sqft: 60000, meters: [
      meter(METER.elec, 'Electric', 'kWh', MONTHS.map((ym) => electricBill(METER.elec, ym, 1)), true, fo),
      meter(METER.gas, 'Gas', 'Therms', MONTHS.map((ym) => gasBill(METER.gas, ym, 1)), true, fo),
      meter(METER.propane, 'Propane', 'Gallons', MONTHS.map((ym) => propaneBill(METER.propane, ym)), true, fo),
      meter(METER.water, 'Water', 'Gallons', MONTHS.map((ym) => waterBill(METER.water, ym)), true, fo) ] },
    { id: BLDG.A2, name: 'Synth Annex', addr: '2 Test St, Test City, TS 66000', zip: '66000', sqft: 20000, meters: [
      meter(METER.elecB, 'Electric', 'kWh', MONTHS.map((ym) => electricBill(METER.elecB, ym, 0.4)), true, fo),
      meter(METER.gasB, 'Gas', 'Therms', MONTHS.map((ym) => gasBill(METER.gasB, ym, 0.4)), true, fo) ] },
  ] };
  const utilB = { buildings: [{ id: BLDG.B1, name: 'Synth Library', addr: '3 Test St, Test City, TS 66000', zip: '66000', sqft: 20000, meters: [
    meter(METER.elecC, 'Electric', 'kWh', MONTHS.map((ym) => electricBill(METER.elecC, ym, 0.5)), false) ] }] };

  const catalog = {}; ['SYN-100', 'SYN-200', 'SYN-300'].forEach((sku, i) => (catalog[sku] = { net: 10 * (i + 1), desc: 'Synth part ' + sku, list: 40 * (i + 1), note: '', category: 'Synth Controllers', contract: null, computed_net: 10 * (i + 1) }));
  const mx = (id) => ({ id: 'Synth Hall||' + id, name: id, building: 'Synth Hall', floor: 'First Floor', type: 'VAV', checks: {}, points: {}, notes: '' });
  const out = {
    _companyHubBackup: true,
    en_customers: [{ id: CUST.A, name: 'Synth District A' }, { id: CUST.B, name: 'Synth Library B' }, { id: CUST.C, name: 'Synth Client C' }],
    en_projects: [projA, projB, projC],
    ['en_utility_' + CUST.A]: utilA,
    ['en_utility_' + CUST.B]: utilB,
    en_agreement_config_900201: { cscPct: 60, clientPct: 40, minimumSpend: 6250, templateType: 'oneTimeCost', effectiveDate: '2026-01-01', escalationRate: 3 },
    ['en_eqmatrix_' + IDS.A]: { rows: ['VAV-1', 'VAV-2', 'AHU-1'].map(mx).concat([Object.assign(mx('DOAS-1'), { category: 'vav', equipName: 'DOAS-1' })]), buildings: ['Synth Hall'], importedAt: '2026-01-05T00:00:00.000Z', totalBASPoints: 0 },
    en_pricing_catalog: catalog,
    en_pricing_config: { hourlyRate: 170, priceBasis: 'contract', contractPct: 0.4, fanFraction: 0.12, netMultiplier: 0.181, installLaborRate: 173 },
    en_pricing_meta: { filename: 'Synth Price List.csv', skuCount: 3, importedAt: '2026-01-05T00:00:00.000Z' },
    ['en_pricing_estimate_' + IDS.A]: { tier: 'recommended', rowToggles: {}, manualPrices: {}, qtyOverrides: {}, condensedTier: {} },
    ['en_pricing_budget_' + IDS.A]: { mode: 'recurring', amount: 6250, termMonths: 12, fitToBudget: false, denomination: 'monthly', fitExcludedIds: [] },
    ['en_budget_' + IDS.A]: { projId: String(IDS.A), budgets: [], fiscalYearStart: '07' },
    ['en_hours_' + IDS.A]: { projId: IDS.A, entries: [{ id: 'h1', date: '2026-01-12', hours: 2.5, who: 'Synth Tech', note: 'Synth entry' }] },
    en_tasks: [{ id: 900301, due: '2026-12-31', pri: 'normal', done: false, text: 'Synth task', projId: null }],
    ['en_cal_cfg_' + IDS.A]: { icsUrl: '', timezone: 'America/Chicago' },
    ['en_alarms_' + IDS.A]: { fileName: 'synth-alarms.csv', importedAt: '2026-01-05T00:00:00.000Z', rows: [0, 1, 2, 3].map((i) => ({ ts: '2026-01-0' + (i + 1) + 'T14:20:15.000Z', sNo: i + 1, state: i ? 'Alarm' : 'Normal', source: 'Synth Point ' + i, comment: '', building: i === 3 ? '(System)' : 'Synth Hall', category: 'HVAC Maintenance', duration: '-', location: '/Synth/Synth Hall/Point ' + i, description: 'Synth alarm ' + i, acknowledged: false, acknowledgedAt: null, acknowledgedBy: null })) },
    ems_leads_v1: [{ id: 'synthlead1', tags: [], stage: 'New', company: 'Synth Lead Co', activity: [], priority: 'Medium', buildings: [{ id: 'bsynlead1', zip: '', city: '', name: '', sqft: '', notes: '', state: '', address: '', buildingType: '' }], createdAt: '2026-01-05T00:00:00.000Z', updatedAt: '2026-01-05T00:00:00.000Z', clientType: '', cscContact: '', contactName: '', contactEmail: '', contactPhone: '' }],
  };
  // Synthetic weather for ZIP 66000 (HDD / CDD by month, 2024-01 to 2026-11), so the normalized views have an input.
  const wx = [];
  for (let y = 2024; y <= 2026; y++) for (let m = 1; m <= 12; m++) {
    const ym = y + '-' + String(m).padStart(2, '0');
    if (ym > '2026-11') break;
    wx.push({ ym, hdd: Math.round([800, 650, 450, 200, 50, 0, 0, 0, 40, 220, 480, 720][m - 1]), cdd: Math.round([0, 0, 5, 30, 120, 280, 380, 340, 150, 25, 0, 0][m - 1]), avgTemp: 50 });
  }
  out.en_wdd_66000 = wx;
  if (opts.calendar) Object.assign(out, calendarSeed(IDS.A, opts.calendar)); // opt-in: the plain seed is unchanged
  return out;
}

// addBillMonths(meter, year, months, factor): bills of one meter for more months of a year (months 1 to 12), made from the bills of 2025 with
// another use. All parts of a bill change together. A month that has a bill is left as it is.
function addBillMonths(meter, year, months, factor) {
  const usage = ['kwh', 'therms', 'gallonsDelivered', 'waterUsage', 'kwhCharge', 'gasCharge', 'waterCharge', 'totalCost', 'facKW', 'demandKW', 'billedKW', 'demandCharge', 'facilitiesCharge'];
  months.forEach((mo) => {
    const ym = year + '-' + String(mo).padStart(2, '0');
    if (meter.bills.some((b) => b.end.startsWith(ym))) return;
    const like = meter.bills.find((b) => b.end.startsWith('2025-' + String(mo).padStart(2, '0')));
    const last = new Date(Date.UTC(year, mo, 0)).getUTCDate();
    const bill = Object.assign({}, like, { id: 'r' + meter.id + ym, start: ym + '-01', end: ym + '-' + last, numberOfDays: String(last) });
    usage.forEach((f) => { if (bill[f] != null) bill[f] = typeof like[f] === 'string' ? (Number(like[f]) * factor).toFixed(4) : Math.round(like[f] * factor * 100) / 100; });
    meter.bills.push(bill);
  });
}

module.exports = { buildBackup, addBillMonths, IDS, CUST, BLDG, METER, MONTHS, BASELINE_MONTHS };
