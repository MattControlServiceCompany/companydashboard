// tools/test-proposal-by-type-2026-12-13.js - the Service Proposal lists the priced work by opportunity type, with the type numbers of the Audit Report (2026-12-13).
// Guards: (1) the type number and name of a block are the Audit's (f.n of _a36OpportunityList; the Issue cell, _a36DetSummaryIssue); (2) every cost line of every option
// is in exactly one type block; (3) the quantities of a block add up to the quantities of the cost lines of the option (_rptA36OppDetail), and every quantity prints;
// (4) a type with no priced work is named in the sentence under the overview and has no block; (5) with the box off the pages carry no "saving" or "payback" text.
// SYNTHETIC lines (the priced detail is stubbed); no client data. Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-by-type-2026-12-13.js   (exit 0 = all pass)
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
(async () => {
  const ctx = await launchBrowser('proposal-by-type');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _rptA36TypeWorkModel === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    const res = await page.evaluate(() => {
      const real = { sd: window._rptA36ProposalSummaryData, est: window._pricingGetEstimate, det: window._rptA36OppDetail, list: window._a36OpportunityList, tcd: window._rptA36TierCostData };
      try {
        // Audit opportunities: n = the type number of the Audit (same number in every library), issueShort = the Issue cell of the Opportunities Summary.
        const opp = (n, lib, key, kind, issue, extra) => Object.assign({ n, lib, bName: lib, key, kind, issueShort: issue, affected: [], groupLabel: 'Building-wide', units: 1, effect: 'x' }, extra || {});
        const oppList = [
          opp(1, 'Alpha Library', 'hwp_pump_dp_reset', 'seq', 'Hot Water Pump Differential Pressure Reset', { affected: ['Hot Water System - Alpha'], groupLabel: 'Hot Water Plant' }),
          opp(1, 'Beta Library', 'hwp_pump_dp_reset', 'seq', 'Hot Water Pump Differential Pressure Reset', { affected: ['Hot Water System - Beta'], groupLabel: 'Hot Water Plant' }),
          opp(2, 'Alpha Library', 'powerMeter', 'building', 'No building power meter'),
          opp(3, 'Alpha Library', 'spOverride', 'building', 'Cold deck setpoint override', { affected: ['RTU-1', 'RTU-2'], units: 2, effect: 'Manual override' }),
          opp(3, 'Beta Library', 'hwOverride', 'building', 'Hot water supply setpoint override', { affected: ['Hot Water System - Beta'], effect: 'Manual override' }),
          opp(4, 'Beta Library', 'zoneSetpoints', 'setpoint', 'Zone setpoints differ from standard'),
        ];
        // the priced rows of a line: the devices (phase 1) and the programming (phase 2) it holds, so that its row in the table counts them (a row with no count in any column does not print, 2026-12-18)
        const rowsOf = (o, devices, extra) => devices.map((x) => ({ phase: 1, qty: x.qty, building: o.lib })).concat(extra && extra.progQty ? [{ phase: 2, qty: extra.progQty, building: o.lib }] : []);
        const line = (o, item, desc, qty, devices, extra) => Object.assign({ opp: o, item: o.lib + ': ' + item, desc, qty, devices, rows: rowsOf(o, devices, extra), progQty: 0, ioQty: 0, lineTotal: 100 }, extra || {});
        const dev = (label, qty) => ({ label, qty });
        const detail = {
          recommended: {
            lines: [
              line(oppList[1], 'Hot water pump pressure reset', 'Devices: 1 Differential Pressure Sensor. Programming: Hot water pump pressure reset.', 1, [dev('Differential Pressure Sensors', 1)], { progQty: 1 }),
              line(oppList[2], 'Building power meter', 'Devices: 1 Building Power Meter.', 1, [dev('Building Power Meters', 1)]),
              line(oppList[3], 'Remove the manual override on the duct static pressure setpoint', '', 2, [], { progQty: 2 }),
            ],
            included: [],
          },
          compliance: { lines: [line(oppList[0], 'Hot water pump pressure reset', 'Devices: 1 Differential Pressure Sensor.', 1, [dev('Differential Pressure Sensors', 1)]), line(oppList[1], 'Hot water pump pressure reset', 'Devices: 1 Differential Pressure Sensor.', 1, [dev('Differential Pressure Sensors', 1)])], included: [] },
          'full-scope': {
            lines: [
              line(oppList[0], 'Hot water pump pressure reset', 'Devices: 1 Differential Pressure Sensor. Programming: Hot water pump pressure reset.', 1, [dev('Differential Pressure Sensors', 1)], { progQty: 1 }),
              line(oppList[1], 'Hot water pump pressure reset', 'Devices: 1 Differential Pressure Sensor. Programming: Hot water pump pressure reset.', 1, [dev('Differential Pressure Sensors', 1)], { progQty: 1 }),
              line(oppList[2], 'Building power meter', 'Devices: 1 Building Power Meter.', 1, [dev('Building Power Meters', 1)]),
              line(oppList[3], 'Remove the manual override on the duct static pressure setpoint', '', 2, [], { progQty: 2 }),
              line(oppList[4], 'Remove the manual override on the hot water supply setpoint', '', 1, [], { progQty: 1 }),
            ],
            included: [{ item: 'Equipment Fault Reports', qty: 1, lineTotal: 10, rows: [{ building: 'Alpha Library', phase: 1 }] }, { item: 'Probe <b>x</b> & Co', qty: 2, lineTotal: 10, rows: [{ building: 'Alpha Library', phase: 1, qty: 2 }] }],
          },
        };
        window._a36OpportunityList = () => oppList;
        window._rptA36ProposalSummaryData = () => ({ perTier: { recommended: [{}], compliance: [{}], 'full-scope': [{}] }, tierTotals: {}, optionalCo2: {}, notNow: [] });
        window._rptA36TierCostData = () => ({ tiers: [], roomCo2: null, optionalCo2: {} });
        window._pricingGetEstimate = () => null;
        window._rptA36OppDetail = (sd, est, key) => detail[key];
        const d = { project: { id: 900213, name: 'Synthetic' }, portfolio: { totalBuildings: 2 }, buildings: [{ name: 'Alpha Library' }, { name: 'Beta Library' }], _a36ShowSavings: false };
        const model = _rptA36TypeWorkModel(d);
        const pageList = _rptA36PagesFromTokens(2, d, _rptA36WorkByTypeTokens(d), [], 'Scope of Work');
        const html = pageList.join('');
        const text = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html').body.textContent;
        const sums = {};
        const lineCounts = {};
        ['recommended', 'compliance', 'full-scope'].forEach((k) => {
          sums[k] = { model: 0, detail: 0 };
          lineCounts[k] = { model: 0, detail: detail[k].lines.length };
          model.types.forEach((t) =>
            t.rows.forEach((r) => {
              if (r.lines[k]) {
                sums[k].model += r.lines[k].qty;
                lineCounts[k].model++;
              }
            }),
          );
          detail[k].lines.forEach((l) => (sums[k].detail += l.qty));
        });
        const lineHits = {}; // how many type blocks hold each cost line
        ['recommended', 'compliance', 'full-scope'].forEach((k) =>
          detail[k].lines.forEach((l) => {
            const key = k + '|' + l.item;
            lineHits[key] = model.types.filter((t) => t.rows.some((r) => r.lines[k] === l)).length;
          }),
        );
        return {
          types: model.types.map((t) => ({ n: t.n, name: t.name, rows: t.rows.length, libs: t.libs.length })),
          auditNumbers: Array.from(new Set(oppList.map((o) => o.n))).sort((a, b) => a - b),
          sums,
          lineCounts,
          lineHits,
          text,
          html,
          nameOcc: _rptA36TypeName(['Occupancy-Based Ventilation (Zone Terminals)', 'Occupancy-Based Ventilation (Air Handling Units)']),
          nameOv: _rptA36TypeName(['Cold deck setpoint override', 'Chilled water differential pressure setpoint override', 'Duct static pressure setpoint override'], ['Manual override']),
          nameTwo: _rptA36TypeName(['Occupancy-Based Ventilation (Zone Terminals)', 'Occupancy-Based Ventilation (Air Handling Units)'], ['Control sequence']),
          planCompliance: _rptA36TierPlain('compliance', false),
          count: _a36CountRows([{ phase: 1, qty: 2 }, { phase: 1, qty: 1, isFddAddon: true }, { phase: 1, qty: 5, ioOnly: true }, { phase: 2, seqKey: 'x', qty: 3 }]),
          nameOne: _rptA36TypeName(['Economizer']),
          pages: pageList.length,
        };
      } finally {
        window._rptA36ProposalSummaryData = real.sd;
        window._pricingGetEstimate = real.est;
        window._rptA36OppDetail = real.det;
        window._a36OpportunityList = real.list;
        window._rptA36TierCostData = real.tcd;
      }
    });
    ok(JSON.stringify(res.types.map((t) => t.n)) === JSON.stringify(res.auditNumbers), 'the types are the Audit numbers ' + res.auditNumbers.join(',') + ' in number order (all the types of the Audit, Matt 2026-12-14): ' + res.types.map((t) => t.n).join(','));
    ok(res.types[0].name === 'Hot water pump differential pressure reset' && res.types[1].name === 'No building power meter', 'the type name is the one name of its work (sentence case; the Issue wording of the Audit where no program has a name): ' + res.types.slice(0, 2).map((t) => t.name).join(' / '));
    ok(res.nameOcc === 'Occupancy-Based Ventilation', 'issue texts that differ only by a bracket take the common name: ' + res.nameOcc);
        ok(res.nameOne === 'Economizer', 'one issue text is the name');
    ok(res.nameOv === 'Manual override', 'differing issue names with one Audit Type word (Manual override) take that word: ' + res.nameOv);
    ok(res.nameTwo === 'Occupancy-Based Ventilation', 'the general Type word "Control sequence" is not a name: ' + res.nameTwo);
    ok(res.types.find((t) => t.n === 3).name === 'Manual override', 'the type block of the overrides is named by the Audit Type word');
    ok(res.planCompliance === 'Guideline 36 devices and sequences' && res.planCompliance.split(' ').length <= 6, 'C: the Compliance description names the devices and the sequences they serve (round 4, 2026-12-15): ' + res.planCompliance);
    ok(res.count.sensors === 2 && res.count.sequences === 3, 'D: a device count skips the fault report add-on and the io-only points: ' + JSON.stringify(res.count));
    ok(Object.keys(res.lineHits).length === 10 && Object.keys(res.lineHits).every((k) => res.lineHits[k] === 1), 'each of the 10 cost lines is in exactly one type block: ' + JSON.stringify(res.lineHits));
    ok(['recommended', 'compliance', 'full-scope'].every((k) => res.lineCounts[k].model === res.lineCounts[k].detail), 'the lines of each option in the blocks = the lines of the option: ' + JSON.stringify(res.lineCounts));
    ok(['recommended', 'compliance', 'full-scope'].every((k) => res.sums[k].model === res.sums[k].detail), 'the quantities of each option add up to the cost lines: ' + JSON.stringify(res.sums));
    ok(!!res.types.find((t) => t.n === 4), 'the setpoint type is in the Service Proposal (Manager 2026-12-14: all the types of the Audit are in)');
    ok(!/No\. 4  Zone/.test(res.text), 'no block for the unpriced type');
    ok(!/cold deck/.test(res.text) && /Manual override/.test(res.text), 'the override type is a row of the Work by Opportunity Type table; the old cold deck wording is not printed (Matt 2026-12-14: no sentences in the tables)');
    ok(/Work by Opportunity Type/.test(res.text) && /Work by Library/.test(res.text), 'the type and library scope tables are printed (Matt 2026-12-14: tables, not sentences)');
    ok(!/Devices:|Programming:|Control Points not|[A-Z][a-z]+ [A-Z][a-z]+ Sensor/.test(res.text.replace(/No\. \d[^]*?(?=Library)/g, '')), 'no Devices:/Programming: labels and no Title Case device names in the cells');
    ok(res.html.indexOf('<b>x</b>') < 0 && res.text.indexOf('<b>x</b>') >= 0, 'a name with markup never prints as markup (every cell is escaped: the markup shows as text)');
    ok(/\u2014/.test(res.text), 'a count table prints a dash for no work');
    ok(!/Not included/.test(res.text), 'the count tables print a dash, never the words Not included');
    ok(!/saving|payback/i.test(res.text), 'no saving or payback text with the box off');
    ok(!/CO₂/.test(res.text), 'no subscript CO2 in the work pages');
    ok(res.pages >= 1, 'the work pages build: ' + res.pages);
    ok(errs.length === 0, 'no page errors: ' + errs.slice(0, 2).join(' | '));
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
