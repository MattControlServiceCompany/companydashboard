// tools/lib/report-outline-fixtures.js - SYNTHETIC fixtures of tools/test-report-outline-2026-12-18.js (backlog 70ecb5c4). Each export is the source text of one
// browser-side function (the page evaluates it): audit = __aSeed (two libraries, synthetic names), proposalSavings = __pSeed (12 libraries, savings tables),
// proposalItemized = __iSeed (itemized priced rows), quarterly = __qFixture (a Q3 report of 6 buildings). The values are copies of the fixtures of
// test-a36-detailed-report.js, test-proposal-redesign-2026-12-14.js, test-proposal-itemized-appendix-2026-12-15.js and test-report-page-packing.js. No client data.
'use strict';
exports.audit = `async function __aSeed(){
      const PID = 900001;
      const pts = (extra) => Object.assign({}, extra);
      const ahu = (id, b, name, p) => ({ id, building: b, category: 'ahu', equipName: name, location: '', controllerType: 'Sample Controller', points: p });
      const vav = (id, b, name, p) => ({ id, building: b, category: 'vav', equipName: name, location: '', controllerType: 'Sample Controller', points: p });
      const full = { 'Supply Air Temp': '55.2 °F', 'Return Air Temp': '72.1 °F', 'Duct Static Pressure': '1.1 in H2O', 'Outside Air Temp': '61 °F' };
      const noRat = { 'Supply Air Temp': '56.0 °F', 'Duct Static Pressure': '1.0 in H2O' };
      const zone = { 'Zone Temp': '72.4 °F', 'Zone Cooling Setpoint': '74', 'Zone Heating Setpoint': '70' };
      const rows = [
        ahu('r1', 'Alpha Library', 'AHU-1', pts(Object.assign({}, full, { 'Demand Level': '0.0', 'Heat Source Supply': '167.0' }))),
        ahu('r2', 'Alpha Library', 'AHU-2', pts(noRat)),
        vav('r3', 'Alpha Library', 'VAV-101', pts(zone)),
        vav('r4', 'Alpha Library', 'VAV-102', pts(zone)),
        vav('r5', 'Alpha Library', 'VAV-103', pts({ 'Zone Temp': '71.9 °F' })),
        { id: 'r6', building: 'Alpha Library', category: 'ef', equipName: 'EF-1', location: '', points: { 'Fan Status': 'On' } },
        ahu('r7', 'Beta Library', 'AHU-3', pts(full)),
        vav('r8', 'Beta Library', 'VAV-201', pts(zone)),
      ];
      const occ = (a, b, sm, em) => ({ startMin: sm, stopMin: em, startStr: '', stopStr: '', rawText: 'Unoccupied from 12:00 AM to ' + a + '\\nOccupied from ' + a + ' to ' + b + '\\nUnoccupied from ' + b + ' to 12:00 AM' });
      rows[2].existingSchedule = occ('6:00 AM', '9:00 PM', 360, 1260);
      rows[3].existingSchedule = occ('7:00 AM', '6:00 PM', 420, 1080);
      rows[7].existingSchedule = { startMin: 0, stopMin: 0, startStr: '0:00', stopStr: '0:00', rawText: 'Occupied from 12:00 AM to 12:00 AM' }; // BAS all-day schedule: start 0, stop 0
      rows[4].existingSchedule = { rawText: 'Unoccupied from 12:00 AM to 12:00 AM' }; // no occupied period: not counted
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: ['Alpha Library', 'Beta Library'] });
      await sset('en_audit_' + PID, {
        findings: [
          { id: 'u1', rowId: 'r1', building: 'Alpha Library', equipment: 'AHU-1', type: 'AHU', issueType: 'Deficiency', issue: 'Fan runs at night', change: 'Add an occupancy schedule', how: '', picture: '', pictureLink: '', notes: '', needsMod: '', measureId: null, hours: 4, cost: 900, status: 'Open', deficiency: true, cscList: false },
        ],
        edits: {},
        evidence: {},
      });
      return PID;
}`;

exports.proposalSavings = `async function __pSeed(){
      const PID = 900981;
      projects.push({ id: PID, name: 'Synthetic Library Group', client: 'Synthetic Library Group', type: 'K-12', start: '2025-01-01' });
      const names = [];
      for (let i = 1; i <= 12; i++) names.push('Library ' + String.fromCharCode(64 + i));
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      const rows = names.map((b, i) => mk('a' + i, b, 'ahu', 'AHU-' + i, { 'Supply Air Temp': '55.2 F' }));
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: names });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      const tot = (g, p1, p2) => ({ grand: g, phase1: p1, phase2: p2, method: 'rows' });
      const hours = (v) => Array.from({ length: 12 }, (x, m) => v + m * 10);
      const hvacOf = (list) => {
        const o = {};
        list.forEach((n, i) => { o[n] = { cool: 1000 + i, heatEl: 500, heatGas: 300 + i, fan: 200, heatHours: hours(100 + i), coolHours: hours(50) }; });
        return o;
      };
      const arr = (f) => Array.from({ length: 12 }, (x, m) => f(m));
      const tableOf = (list, scale) => {
        const buildings = list.map((n, i) => ({
          building: n,
          useKwh12: arr((m) => 30000 + i * 100 + m * 50),
          useTherms12: arr((m) => 1000 + i * 10 + m),
          cost12: arr((m) => 3000 + i * 10 + m),
          kwh12: arr((m) => (400 + i + m) * scale),
          therms12: arr((m) => (50 + i + m) * scale),
          usd12: arr((m) => (100.4 + i + m) * scale),
          thermsFrom: null,
        }));
        buildings.forEach((b) => { b.total = b.usd12.reduce((a, v) => a + v, 0); });
        const sum12 = (pick) => arr((m) => buildings.reduce((a, b) => a + pick(b)[m], 0));
        const total = sum12((b) => b.usd12);
        const cost = sum12((b) => b.cost12);
        const annualTotal = total.reduce((a, v) => a + v, 0);
        const annualCost = cost.reduce((a, v) => a + v, 0);
        return {
          buildings, measures: [{ label: 'Economizer', total: annualTotal + 100, usd12: total }], overlap: arr((m) => -100 / 12), total, cost, projected: cost,
          share: arr((m) => total[m] / cost[m]), annual: { total: annualTotal, estimate: annualTotal, cost: annualCost, share: annualTotal / annualCost }, year: 2025,
        };
      };
      const estOf = (list, scale) => {
        const T = tableOf(list, scale);
        return {
          est: {
            display: { likely: Math.round(T.annual.total / 100) * 100, low: 1, high: 2, years: 5 }, year: 2025, weatherCity: 'Sample City', items: [], buildings: [],
            total: { price: 50000, usd: { likely: T.annual.total }, kwh: { likely: 1 }, therms: { likely: 1 }, years: { likely: 5.43 } },
          },
          T,
        };
      };
      // The ONE baseline: every library with utility data (the 12 libraries of Full Scope and a 13th that is in no option), the same in both options.
      const allNames = names.concat(['Library M']);
      const baseline = {
        libraries: allNames.map((n, i) => ({
          building: n, label: '2025', kwh: arr((m) => 30000 + i * 100 + m * 50), therms: arr((m) => 1000 + i * 10 + m), cost: arr((m) => 3000 + i * 10 + m), hvac: hvacOf(allNames)[n],
        })),
      };
      const rec = estOf(names.slice(0, 9), 1);
      const full = estOf(names, 1.5);
      const sd = {
        buildings: [], optional: {}, perTier: { recommended: [], compliance: [], 'full-scope': [] }, roomCo2: null, opps: [], notNow: [], recommendedNone: false,
        tierTotals: { recommended: tot(89755, 46555, 43200), compliance: tot(78000, 78000, 0), 'full-scope': tot(353257, 288960, 64297) },
        baseline,
        option: { recommended: rec.est, compliance: { display: { likely: 0, years: 0 } }, 'full-scope': full.est },
        optionalCo2: { recommended: { qty: 5, seqQty: 5, price: 6789, libs: [{ name: 'Library A', sensors: 5, seqs: 5, rooms: ['Room'] }], otherQty: 0, estimate: { display: { likely: 1500, years: 4 }, total: { usd: { likely: 1500 }, years: { likely: 4.6 } } } } },
      };
      const real = { mon: window.svMonthlyEstimatedSavings };
      window.svMonthlyEstimatedSavings = (pid, est) => (est === rec.est ? rec.T : est === full.est ? full.T : null);
      const mkD = () => {
        const d = collectASHRAE36Data(PID, '2026-12-14', null);
        d._a36ProposalSummary = JSON.parse(JSON.stringify(sd));
        d._a36ProposalSummary.baseline = baseline;
        d._a36ProposalSummary.option.recommended = rec.est;
        d._a36ProposalSummary.option['full-scope'] = full.est;
        delete d._a36TierCostCache;
        delete d._a36Scope;
        return d;
      };
      const sections = (on) => {
        const s = {};
        (ASHRAE36_SECTIONS.proposal || []).forEach((x) => (s[x.key] = x.defaultOn !== false));
        s.costEstimate = true;
        s.costEstimateSavings = on;
        s.costEstimateMonthlySavings = true;
        return s;
      };
return { mkD, sections };
}`;

exports.proposalItemized = `async function __iSeed(){
      const PID = 900468;
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      const eq = [mk('a1', 'Alpha Library', 'ahu', 'AHU-A', { 'Supply Air Temp': '55.2 F' }), mk('b1', 'Beta Library', 'ahu', 'AHU-B', { 'Supply Air Temp': '55.2 F' })];
      await sset('en_eqmatrix_' + PID, { rows: eq, importedAt: null, buildings: ['Alpha Library', 'Beta Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      const A = 'Alpha Library';
      const B = 'Beta Library';
      const tot = (g, p1, p2) => ({ grand: g, phase1: p1, phase2: p2, method: 'workbook' });
      const seqRow = (id, b, key, qty, total, names) => ({ id: id, building: b, phase: 2, seqKey: key, oppKey: key, item: key, qty: qty, lineTotal: total, unitNames: names });
      const opp = (key, b, n) => ({ key: key, bName: b, lib: b, label: 'Sequence ' + key, kind: 'seq', n: n });
      const rows = [
        seqRow('r1', A, 'ahu_economizer', 2, 1000, ['AHU-1', 'AHU-2']),
        seqRow('r2', A, 'vav_dcv', 3, 300, ['VAV-1', 'VAV-2', 'VAV-3']),
        seqRow('r3', B, 'ahu_economizer', 1, 250, ['AHU-9']),
        { id: 'h1', building: B, phase: 1, item: 'Duct temperature sensor', qty: 3, lineTotal: 450, _pointKey: 'sat', equipment: '3 Air Handling Units', unitQtys: [{ unit: 'AHU-9', qty: 2 }, { unit: 'AHU-8', qty: 1 }] },
      ];
      const opps = [opp('ahu_economizer', A, 12), opp('vav_dcv', A, 2), opp('ahu_economizer', B, 12)];
      const item = (id, b, label, likely) => ({ rowIds: [id], building: b, label: label, price: 100, claimed: true, exempt: false, hasData: true, usd: { likely: likely } });
      const items = [item('r1', A, 'Economizer', 400), item('r2', A, 'Demand control ventilation', 100), item('r3', B, 'Economizer', 200)];
      const est = { display: { likely: 700, years: 5 }, total: { usd: { likely: 700 }, years: { likely: 5 } }, items: items, co2: [] };
      const sd = {
        buildings: [], optional: {}, roomCo2: null, notNow: [], recommendedNone: false,
        perTier: { recommended: JSON.parse(JSON.stringify(rows)), compliance: JSON.parse(JSON.stringify(rows)), 'full-scope': JSON.parse(JSON.stringify(rows)) },
        opps: opps,
        tierTotals: { recommended: tot(2000, 450, 1550), compliance: tot(2000, 450, 1550), 'full-scope': tot(2000, 450, 1550) },
        baseline: { libraries: [{ building: A, label: '2025' }, { building: B, label: '2025' }] },
        option: { recommended: est, compliance: est, 'full-scope': est },
        optionalCo2: {},
      };
      const T = { annual: { total: 700 }, buildings: [{ building: A, total: 500 }, { building: B, total: 200 }], measures: [{ label: 'Economizer', total: 600 }, { label: 'Demand control ventilation', total: 100 }] };
      const d = collectASHRAE36Data(PID, '2026-12-15', null);
      d._a36ProposalSummary = JSON.parse(JSON.stringify(sd));
      d._a36SavOptions = ['recommended', 'compliance', 'full-scope'].map((k) => ({ key: k, name: k, est: est, T: T }));
      d._a36ShowSavings = true;
      delete d._a36TierCostCache;
      delete d._a36Scope;
return d;
}`;

// Synthetic quarterly report data (browser-side function source). Used by scratch dumps; the same fixture is inlined in tools/test-report-outline-2026-12-18.js
exports.quarterly = `
function __qFixture(opts) {
  opts = opts || {};
  const yms = ['2026-07', '2026-08', '2026-09'];
  // A real report holds every month of the year up to its last month: the Year-to-Date table reads them all.
  const yearYms = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].concat(yms);
  const mon = (ym, sav) => ({ month: ym, bl: 1000, cur: 1100, blCost: 900, curCost: 800, savings: sav, kwhBl: 1000, kwhCur: 1100, kwBl: 10, kwCur: 11 });
  const com = (k) => ({
    monthly: yearYms.map((ym, i) => mon(ym, 4 + i)),
    kwhBl: 3000, kwhCur: 3300, kwBl: 30, kwCur: 33, thermsBl: 3000, thermsCur: 3300, galBl: 3000, galCur: 3300,
    costBl: 2700, costCur: 2400, costSaved: 33, kwCostSaved: 3,
  });
  const bld = (name) => ({
    id: name, name, sqft: 100000, status: 'on_track', savings: 33, savingsPct: 3, blCost: 8100, curCost: 7200, type: 'K-12 School',
    commodities: ['Electric', 'Gas', 'Propane'],
    electric: com(), gas: com(), propane: com(),
    eui: { baseline: 41.1, current: 31.1, cbecs: 48.5 }, euiQ: { baseline: 10, current: 11 },
    euiWindow: { first: '2026-01', last: '2026-09', months: 9 }, meterDetails: [], baselineMaps: { elecByMo: {}, gasByMo: {}, propaneByMo: {}, waterByMo: {} }, blMonths: [],
  });
  const d = {
    period: { type: 'quarterly', quarter: 3, year: 2026, label: 'Q3 2026', yearMonths: yms, start: '2026-07', end: '2026-09' },
    project: { id: 'p1', client: 'Test Client', name: 'Test Project', sqft: 200000, blStart: '2025-01', blEnd: '2025-12' },
    contract: { quarterlyTargets: [1111, 1111, 1111, 1111], quarterlyActuals: [1111, 1111, 1111], currentYear: 1, years: 3, hasCsc: true, cscPct: 60, clientPct: 40, escalation: 3, actualsThroughQuarter: 3 },
    totals: { savings: 99, savingsPct: 3, blCost: 16200, curCost: 14400, kwhBl: 6000, kwhCur: 6600, thermsBl: 6000, thermsCur: 6600, propaneBl: 6000, propaneCur: 6600, euiBaseline: 41.1, euiCurrent: 31.1, euiBaselineQ: 10, euiCurrentQ: 11, euiPeriodLabel: 'Jan 2026 to Sep 2026', weatherWaiting: [] },
    buildings: ['Building A', 'Building B', 'Building C', 'Building D', 'Building E', 'Building F'].map(bld),
    weather: { monthly: [], totals: { cddBl: 0, cddCur: 0 } },
    rawBills: [{ bid: 'Building A', building: 'Building A', commodity: 'Electric', account: 'ZZ9', ym: '2026-07', kwh: 1100, amount: 800, kw: 11 }], approvedChanges: [{ completedDate: '2026-08-01', building: 'Building A', proposedChange: 'Set point change', approvedBy: 'Test', source: 'Change Order' }],
  };
  const origSummary = window.rptPageBuildingSummary;
  const meterRows = (nm) => '<table class="rpt-table"><thead><tr><th>Month</th><th>kWh</th></tr></thead><tbody>' + ['Jul', 'Aug', 'Sep'].map((m) => '<tr><td>' + m + '</td><td>1</td></tr>').join('') + '</tbody></table>';
  if (!window.__qStubbed) {
    window.__qStubbed = true;
    window.rptPageBuildingSummary = function (n, dd, b) {
      const r = origSummary.apply(this, arguments);
      r.meterPerfHTML = '<div style="margin-top:8px"><div>Meter Performance - ' + b.name + '</div>' + meterRows(b.name) + meterRows(b.name) + '</div>';
      return r;
    };
    // Q1 and Q2 are presented and billed; Q3 is a loss quarter, billed at $0. Each answer follows the months that are asked for.
    const billedOfQuarter = { 1: 9056, 2: 17892, 3: 0 };
    const quarterOf = (ym) => Math.ceil(Number(ym.slice(5, 7)) / 3);
    const quartersOf = (askedYms) => [...new Set(askedYms.map(quarterOf))];
    window.billableSavingsWithPresented = (projId, askedYms) => ({ total: quartersOf(askedYms).reduce((sum, q) => sum + billedOfQuarter[q], 0) });
    window.savingsNotBilledWithPresented = (projId, askedYms) => ({ shortfall: quartersOf(askedYms).includes(3) ? 6495.54 : 0, presented: -2710 });
    window.getPresentedRecordFor = (projId, askedYms) => (quartersOf(askedYms).includes(3) ? null : { projId });
  }
  const on = {};
  REPORT_SECTIONS.forEach((s) => (on[s.key] = true));
  on.appendixD = true;
  return { d, on };
}
`;
