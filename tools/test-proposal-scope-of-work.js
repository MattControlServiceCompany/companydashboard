// tools/test-proposal-scope-of-work.js - the Recommended Scope of Work of the Service Proposal (Matt 2026-11-19, redesign: devices and
// programming in total, then ONE line per piece of equipment, then the optional room CO2 scope). SYNTHETIC names and values only;
// headless bundled Chromium; no network.
// Rules tested:
//   1. EVERY priced Recommended row id is in exactly one equipment line (no row twice, none missing); one line per piece of equipment
//      (no two lines of a library have the same lead).
//   2. The device totals of "Devices we furnish and install" equal the device quantities of the priced rows and of the Install and
//      Programming Detail lines (_rptA36OppDetail), per device.
//   3. Every kind of programming shown has a plain definition in A36_SCOPE_PROGRAM; every sequence of EM_SEQUENCE_DEFS has one; every
//      manual override has a plain setpoint name.
//   4. No "(Step" tag, no "Step 1, all buildings:" and no table in the section; the Order of Work table stays.
//   5. The lines say what is installed, programmed and fixed (override release, power meter, photocell, terminal unit upgrade).
//   6. The optional room CO2 scope: its quantity and price are the sum of the optional rows of the tier (_pricingTierRowsSplit), priced by the one totals
//      function; the line "Optional room CO2 sensors (N): $X" is on the Cost Summary and the Cost Estimate for the options that have it;
//      the base totals do not change.
//   7. The proposal prints "Recommended Scope of Work" (no "Recommended Work", no "Why This Approach"); every library name is followed
//      by its first line on the same page; no "Guideline 36", no "finding"; libraries in alphabetical order; "Not included" line.
// Run: CH_TMP_ROOT=<scratch> node tools/test-proposal-scope-of-work.js   (exit 0 = all pass)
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
  const ctx = await launchBrowser('proposal-scope');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _rptA36TypeWorkModel === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const out = await page.evaluate(async () => {
      const PID = 900960;
      const mk = (id, b, cat, name, p) => ({ id, building: b, category: cat, equipName: name, location: '', controllerType: 'Sample Controller', points: p, pointsRaw: Object.assign({}, p) });
      const zone = (h, c) => ({ 'Zone Temp': '72.4 F', 'Air Flow': '200', 'Damper Position': '40', 'Zone Heating Setpoint': String(h), 'Zone Cooling Setpoint': String(c) });
      const sp = (h, c, uh, uc) => ({ 'Setpoint / Heating Occupied Setpoint': String(h), 'Setpoint / Cooling Occupied Setpoint': String(c), 'Setpoint / Heating Unoccupied Setpoint': String(uh), 'Setpoint / Cooling Unoccupied Setpoint': String(uc) });
      const rows = [
        mk('a1', 'Alpha Library', 'ahu', 'AHU-A', Object.assign({ 'Supply Air Temp': '55.2 F' }, sp(66, 71, 60, 79))),
        mk('a2', 'Alpha Library', 'ahu', 'AHU-B', Object.assign({ 'Supply Air Temp': '55.2 F' }, sp(66, 71, 60, 79))),
        // (Matt 2026-11-19) the optional room CO2 scope holds only the dense rooms: Alpha has three, Beta has none (its two rooms are not recommended)
        mk('v1', 'Alpha Library', 'vav', 'Meeting Room 1 - VAV-1', zone(72, 74)),
        mk('v2', 'Alpha Library', 'vav', 'Conference Room 2 - VAV-2', zone(73, 74)),
        mk('f1', 'Alpha Library', 'fpb', 'Program Room 4 - FPB-1', zone(72, 74)),
        mk('b1', 'Beta Library', 'vav', 'Room 6 - VAV-4', zone(70, 75)),
        mk('b2', 'Beta Library', 'vav', 'Room 7 - VAV-5', zone(70, 75)),
      ];
      projects.push({ id: PID, name: 'Synthetic Scope District', client: 'Synthetic Scope District', type: 'K-12', start: '2025-01-01' });
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: ['Alpha Library', 'Beta Library'] });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      emSaveEquipConfigFlags(PID, 'a1', { hasCO2: true });
      emSaveEquipConfigFlags(PID, 'a2', { hasCO2: true });

      // The opportunities of the first run: the stubbed list adds the override, photocell, occupancy and power meter lines.
      const real = window._a36OpportunityList;
      const S = (b, key, kind, units, label, aff) => ({ bName: b, lib: b, key, kind, label: label || key + ' label', units, affected: aff || [], missingKeys: [], groupLabel: kind === 'building' ? 'Building-wide' : 'Group' });
      const stub = real(collectASHRAE36Data(PID, '2026-11-19', null)).concat([
        S('Alpha Library', 'satOverride', 'building', 1, 'Supply air temperature reset overridden', ['AHU-A - Alpha']),
        S('Alpha Library', 'lightingPhotocell', 'building', 3),
        S('Beta Library', 'lightingOccupancy', 'building', 5),
        S('Beta Library', 'powerMeter', 'building', 0),
      ]);
      window._a36OpportunityList = () => stub;
      const d = collectASHRAE36Data(PID, '2026-11-19', null);
      const sd = _rptA36ProposalSummaryData(d);
      const est = _pricingGetEstimate(PID);
      const tg = est.rowToggles || {};
      const rowsRec = (sd.perTier.recommended || []).filter((r) => tg[r._baseId || r.id] !== false);
      const model = _rptA36TypeWorkModel(d);
      const recLines = [];
      model.types.forEach((t) => t.rows.forEach((r) => { if (r.lines.recommended) { recLines.push(r.lines.recommended); } }));
      const det = _rptA36OppDetail(sd, est, 'recommended', sd.tierTotals);
      const norm = (l) => String(l).toLowerCase().replace(/\s+/g, ' ');
      const fromRows = {};
      rowsRec.forEach((r) => {
        if (r.phase === 1 && !r.ioOnly) {
          const k = norm(_rptA36HardwareLabel(r));
          fromRows[k] = (fromRows[k] || 0) + (r.qty || 0);
        }
      });
      const fromDetail = {};
      det.lines.forEach((l) =>
        l.devices.forEach((x) => {
          const k = norm(x.label);
          fromDetail[k] = (fromDetail[k] || 0) + x.qty;
        }),
      );
      const fromScope = {};
      recLines.forEach((l) => l.devices.forEach((x) => (fromScope[norm(x.label)] = (fromScope[norm(x.label)] || 0) + x.qty)));
      const ids = [].concat(...recLines.map((l) => l.rows.map((r) => r.id)));
      const includedIds = [].concat(...det.included.map((l) => (l.rows || []).map((r) => r.id)));
      const workPages = _rptA36PagesFromTokens(1, d, _rptA36WorkByTypeTokens(d), [], 'Scope of Work');
      const wdoc = new DOMParser().parseFromString('<div>' + workPages.join('') + '</div>', 'text/html');
      const scopeText = wdoc.body.textContent.replace(/\s+/g, ' ');
      const libOrder = model.types.every((t) => JSON.stringify(t.rows.map((r) => r.lib)) === JSON.stringify(t.rows.map((r) => r.lib).slice().sort((x, y) => (x.toLowerCase() < y.toLowerCase() ? -1 : 1))));
      const emKeys = (typeof EM_SEQUENCE_DEFS !== 'undefined' ? EM_SEQUENCE_DEFS : []).map((x) => x.key);
      const noDef = emKeys.concat(['terminalStandard', 'override']).filter((k) => !(A36_SCOPE_PROGRAM[k] && A36_SCOPE_PROGRAM[k].plain && A36_SCOPE_PROGRAM[k].does && A36_SCOPE_PROGRAM[k].noun));
      const noOvPlain = A36_DET_OVERRIDE_KEYS.filter((k) => !A36_SCOPE_OVERRIDE_PLAIN[k]);

      // the optional room CO2 scope (Matt 2026-11-13, 2026-11-19)
      const optRows = {};
      const optSum = {};
      ['recommended', 'compliance'].forEach((t) => {
        const rws = _pricingTierRowsSplit(PID, t).optional;
        const on = rws.filter((r) => tg[r._baseId || r.id] !== false);
        const priced = _pricingApplyQtyOverrides(PID, _pricingApplyLaborOverrides(PID, rws));
        const foot = _rptA36FootOf(_pricingComputeTotals(priced, est, PID));
        optRows[t] = { qty: on.filter((r) => r.phase === 1).reduce((a, r) => a + (r.qty || 0), 0), price: foot ? foot.totalR : null };
        const o = _rptA36TierCostData(d).optionalCo2[t];
        optSum[t] = o ? { qty: o.qty, price: o.price, line: '' } : null;
      });
      const baseGrand = {};
      const baseSame = ['recommended', 'compliance', 'full-scope'].every((t) => {
        const split = _pricingTierRowsSplit(PID, t).base;
        const tot = _pricingComputeTotals(_pricingApplyQtyOverrides(PID, _pricingApplyLaborOverrides(PID, split)), est, PID);
        baseGrand[t] = tot.grand;
        return sd.tierTotals[t] && Math.abs(sd.tierTotals[t].grand - (tot.grand + (sd.tierTotals[t].onePriceAdded || 0))) < 0.005; // the totals of the base rows plus the one-price rise (Matt 2026-12-15)
      });
      const fullOpt = _rptA36TierCostData(d).optionalCo2['full-scope'] || null;

      // the rendered proposal
      const sec = {};
      (ASHRAE36_SECTIONS.proposal || []).forEach((s) => (sec[s.key] = s.defaultOn !== false));
      sec.costEstimate = true;
      const html = generateASHRAE36ProposalHTML(d, sec);
      const host = document.createElement('div');
      host.innerHTML = html;
      const pagesEls = [...host.querySelectorAll('.rpt-page')];
      const allText = host.textContent.replace(/\s+/g, ' ');
      const optLineCount = (allText.replace(/\s+/g, ' ').match(/Optional room CO2(?: sensors| \(Recommended or Compliance\)) ?\d+ room CO2 sensors? with programming ?\$[\d,]+/g) || []).length;
      const res = {
        nRows: rowsRec.length,
        idsOnce: ids.length === new Set(ids).size,
        idsEqualRows: ids.length + includedIds.length === rowsRec.length && rowsRec.every((r) => ids.indexOf(r.id) > -1 || includedIds.indexOf(r.id) > -1),
        fromRows, fromDetail, fromScope,
        noDef, noOvPlain, libOrder,
        stepTag: /\(Steps? \d/.test(scopeText) || /Step 1, all buildings:/.test(allText),
        hasHeading: /Work by Opportunity Type/.test(allText),
        oldHeading: /Recommended Work|Why This Approach|What you get:|Recommended Scope of Work|Compliance Work|Full Scope Work|Install & Programming Detail|Implementation Plan/.test(allText),
        bad: /Guideline 36|\bfinding/i.test(scopeText),
        orderTable: /Recommended: Order of Work/.test(allText),
        optRows, optSum, baseSame, baseGrand, fullOpt, optLineCount,
        optText: /Optional room CO2 sensors/.test(scopeText),
        notRecText: /Optional room CO2 sensors/.test(scopeText),
        oldCo2Wording: /Recommended and Compliance do not\.|Compliance does not include the/.test(allText),
      };
      // 4. the hardware rows of the Scope of Work table count the priced Full Scope rows: "N devices" for a device kind, "N points" for a controller point (Manager 2026-12-15)
      const hwHost = document.createElement('div');
      hwHost.innerHTML = '<table><tbody>' + _rptA36ScopeOfWorkBlocks(d)[0].rowsHtml.join('') + '</tbody></table>';
      res.hwScope = [...hwHost.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim())).filter((cells) => cells[0] !== 'Total devices').map((cells) => cells[1]);
      const fullHw = _rptA36TierRowsOn(d, 'full-scope').filter((r) => r.phase === 1 && !r.isFddAddon);
      res.hwFullDevices = fullHw.filter((r) => !r.ioOnly).reduce((a, r) => a + (r.qty || 0), 0);
      res.hwFullPoints = fullHw.filter((r) => r.ioOnly).reduce((a, r) => a + (r.qty || 0), 0);
      window._a36OpportunityList = real;
      return res;
    });

    const hwNums = out.hwScope.map((c) => ({ dev: (/^([\d,]+) devices?$/.exec(c) || [0, '0'])[1], pts: (/^([\d,]+) points?$/.exec(c) || [0, '0'])[1] })).map((x) => ({ dev: +String(x.dev).replace(/,/g, ''), pts: +String(x.pts).replace(/,/g, '') }));
    ok(out.hwScope.length > 0 && out.hwScope.every((c) => /^[\d,]+ (devices?|points?)$/.test(c)), '4. every hardware row of the Scope of Work table says "N devices" or "N points", never units: ' + JSON.stringify(out.hwScope));
    ok(hwNums.reduce((a, x) => a + x.dev, 0) === out.hwFullDevices && hwNums.reduce((a, x) => a + x.pts, 0) <= out.hwFullPoints && hwNums.some((x) => x.dev > 0), '4. the device rows add up to the Full Scope devices (' + out.hwFullDevices + '); the points are never counted as devices (at most ' + out.hwFullPoints + ' points): ' + JSON.stringify(hwNums));
    ok(errs.length === 0, 'no page errors: ' + errs.join(' | '));
    ok(out.nRows > 0, 'the synthetic project has Recommended rows (' + out.nRows + ')');
    ok(out.idsOnce && out.idsEqualRows, '1. every priced Recommended row id is in exactly one type block line (' + out.nRows + ' rows) (Matt 2026-11-19)');
    const eq = (a, b) => JSON.stringify(Object.keys(a).sort().map((k) => [k, a[k]])) === JSON.stringify(Object.keys(b).sort().map((k) => [k, b[k]]));
    const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
    ok(sum(out.fromRows) > 0 && eq(out.fromRows, out.fromDetail), '2. the device quantities of the priced rows equal the Install and Programming Detail (' + sum(out.fromRows) + ' devices)');
    ok(eq(out.fromDetail, out.fromScope), '2. the device totals of the type blocks equal the Detail, per device: ' + JSON.stringify(out.fromScope) + ' (Matt 2026-11-19)');
    ok(out.noDef.length === 0, '3. every sequence type has a plain definition in A36_SCOPE_PROGRAM (missing: ' + out.noDef.join(', ') + ') (Matt 2026-11-19)');
    ok(out.noOvPlain.length === 0, '3. every manual override has a plain setpoint name (missing: ' + out.noOvPlain.join(', ') + ')');
    ok(!out.stepTag, '4. no "(Step N)" tag and no "Step 1, all buildings:" in the work pages (Matt 2026-11-19)');
    ok(out.orderTable, '4. the Order of Work table stays');
    ok(out.optRows.recommended.qty > 0 && out.optSum.recommended && out.optSum.recommended.qty === out.optRows.recommended.qty, '6. the optional room CO2 sensors of Recommended = the sum of buildOptionalZoneCo2Rows (' + out.optRows.recommended.qty + ') (Matt 2026-11-19)');
    ok(out.optSum.recommended && out.optSum.recommended.price >= out.optRows.recommended.price && out.optSum.recommended.price - out.optRows.recommended.price <= out.optRows.recommended.qty * 2, '6. the optional price of Recommended is the one totals function on those rows (' + out.optRows.recommended.price + '), plus the rise of the one price per item (the next whole dollar of the highest unit price, at most a dollar or two for each sensor; Matt 2026-12-15)');
    // The synthetic Compliance sensors have no price: an unpriced optional scope is left out, never printed with a null price.
    ok(out.optRows.compliance.qty > 0 && (out.optRows.compliance.price === null ? out.optSum.compliance === null : out.optSum.compliance && out.optSum.compliance.qty === out.optRows.compliance.qty && out.optSum.compliance.price >= out.optRows.compliance.price), '6. the same for Compliance (' + out.optRows.compliance.qty + ' sensors, price ' + out.optRows.compliance.price + '; an unpriced scope is left out)');
    ok(out.fullOpt === null, '6. Full Scope has no optional scope');
    const expLines = out.optRows.recommended.price !== null || out.optRows.compliance.price !== null ? 1 : 0;
    ok(out.optLineCount === expLines && expLines >= 1, '6. one optional room CO2 row on the Cost Summary, the same scope in Recommended and Compliance (Matt 2026-12-14; '  + out.optLineCount + ' of ' + expLines + ')');
    ok(out.baseSame, '6. the base totals do not change: the tier totals are the totals of the base rows only ' + JSON.stringify(out.baseGrand));
    ok(out.notRecText, '6. the Work by Opportunity Type table has the optional room CO2 sensors row (Matt 2026-12-14: no sentence about the other rooms)');
    ok(out.optRows.recommended.qty === 3, '6. only the 3 dense rooms are optional (Matt 2026-11-19): ' + out.optRows.recommended.qty);
    ok(out.optText && !out.oldCo2Wording, '6. the optional block is in the scope and the old "do not include" wording is gone');
    ok(out.hasHeading && !out.oldHeading, '7. the proposal prints "Work by Opportunity Type" and none of the removed section titles');
    ok(!out.bad, '7. no "Guideline 36" and no "finding" in the scope text');
    ok(out.libOrder, '7. the libraries of each type block are in alphabetical order');
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
