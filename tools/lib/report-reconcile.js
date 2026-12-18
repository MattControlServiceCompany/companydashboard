// tools/lib/report-reconcile.js - the source-to-report reconciliation checks of the Audit Report and the Service Proposal (backlog 3c32fa0a, Matt 2026-12-15:
// "Build the framework so we do not have errors anymore").
//
// ONE implementation of the checks. Two callers: tools/test-report-source-reconcile.js (synthetic data, runs in the gate) and
// scripts/verify-report-reconciliation.js (real data, given with --data). Both run reconcileInPage inside the real app page (page.evaluate).
// The checks call only real site functions and compute no saving and no price. They compare a number the report prints with the source it must come from.
//
// THE SOURCE is the Equipment Matrix (collectASHRAE36Data -> equipResults[].compliance.missingPoints / reviewPoints, seqReadiness), never the priced rows:
//   A  Audit:    every missing point and every blocked or partial sequence of an audited unit is named by a finding;
//                every finding traces back to a gap; the counts of the Audit equal the sum of their parts;
//                no gap is printed as missing when the raw points of the unit do not prove it (an independent evidence table below).
//   P  Proposal: every priced row is in the Itemized List; the items add up to each library subtotal, to the option total and to the Cost Summary price;
//                the library savings equal Savings by Library; the measure savings equal Savings by Measure; the savings fit never falls back silently.
//   X  Both:     each value the Proposal restates from the Audit (types, units per type, counts per library, readiness score) equals the Audit value.
//   F  Format:   no "No charge"; every money cell of a money column of the Proposal has a "$".
// A check that cannot run reports "not evaluated" with its reason. The gate treats that as a failure: nothing is skipped without a flag.
//
// Use: await page.evaluate(reconcileInPage, { projId, render: true }); then formatResult(result).
// A test may set window.__reconcileDataHook = function (d) {...} in the page: it runs once on the report data after the price data is read, before the P checks
// (the synthetic test injects the estimated savings there). The real-data gate never sets it.
'use strict';

// Runs inside the app page. Everything it needs is declared inside it (Playwright sends the source text of this function).
function reconcileInPage(opts) {
  var projId = opts.projId;
  var TIERS = ['compliance', 'recommended', 'full-scope'];
  var result = { checks: [], notEvaluated: [], notApplicable: [], stats: {} };
  var norm = function (s) { return _a36DetNorm(s); };
  var sum = function (list) { return list.reduce(function (x, y) { return x + y; }, 0); };
  var violation = function (library, unit, key, message) { return { library: library || '', unit: unit || '', key: key || '', message: message }; };
  function notEvaluated(id, reason) { result.notEvaluated.push({ id: id, reason: reason }); }
  function notApplicable(id, reason) { result.notApplicable.push({ id: id, reason: reason }); }
  function check(id, title, fn) {
    var c = { id: id, title: title, violations: [] };
    try {
      fn(function (v) { c.violations.push(v); });
    } catch (e) {
      c.violations.push(violation('', '', '', id + '-ERROR the check threw: ' + ((e && e.stack) || e)));
    }
    c.pass = c.violations.length === 0;
    result.checks.push(c);
  }

  // ---- the data of the report, built by the real owners ----
  var d = collectASHRAE36Data(projId, opts.reportDate || '2026-12-15', null);
  if (!d) {
    result.checks.push({ id: 'DATA', title: 'report data', pass: false, violations: [violation('', '', '', 'DATA collectASHRAE36Data returned null for project ' + projId)] });
    return result;
  }
  var ctx = d._a36AuditCtx || (d._a36AuditCtx = _a36DetContext(d));
  var findings = ctx.model.findings;
  var rowsById = ctx.rowsById || {};
  d._a36ShowSavings = true;
  var sd = _rptA36ProposalSummaryData(d);
  if (typeof window.__reconcileDataHook === 'function') window.__reconcileDataHook(d);
  // the printed Proposal, rendered once (opts.render): the readiness score check and the money cell check read it
  var proposalHolder = null;
  if (opts.render) {
    var sections = {};
    (ASHRAE36_SECTIONS.proposal || []).forEach(function (s) { if (s.key !== 'proposalItemizedOnly' && s.key !== 'proposalScopeOnly') sections[s.key] = true; }); // the two list-only boxes override every other box (generateASHRAE36ProposalHTML): the full Proposal has them off
    proposalHolder = document.createElement('div');
    proposalHolder.innerHTML = generateASHRAE36ProposalHTML(d, sections);
  }
  var libNameOf = function (b) { return _a36DisplayName(b); };
  var rawNamesOf = function (eq) {
    var row = rowsById[eq.id];
    var pts = row ? row.pointsRaw || row.points : null;
    return pts ? Object.keys(pts) : [];
  };
  var unitsOfAudit = [];
  d.buildings.forEach(function (b) {
    (b.equipResults || []).forEach(function (eq) { unitsOfAudit.push({ lib: libNameOf(b), eq: eq }); });
  });
  result.stats.libraries = d.buildings.length;
  result.stats.units = unitsOfAudit.length;
  result.stats.findings = findings.length;
  result.stats.missingPoints = sum(unitsOfAudit.map(function (u) { return ((u.eq.compliance && u.eq.compliance.missingPoints) || []).length; }));
  result.stats.reviewPoints = sum(unitsOfAudit.map(function (u) { return ((u.eq.compliance && u.eq.compliance.reviewPoints) || []).length; }));

  // the point keys a finding stands for: a point finding names its categories, a sequence finding the points the sequence lacks
  // (a point finding can also hold the points of a sequence that folded into it as a repeated cause: f.missingKeys)
  var pointKeysOf = function (f) {
    var own = f.kind === 'sensor' ? _a36DetMissingCats(f.key) : [];
    return own.concat(f.missingKeys || []);
  };
  // The gaps the raw points do not prove (ctx.model.unproven = _a36DetUnprovenGaps, Matt 2026-12-15): never a finding, never priced, never dropped. A1 and A2 accept a gap that is on
  // this list (it is accounted for, with its evidence: the related raw points and the screen that proves it) and still fail a gap that is neither a finding nor on the list.
  var unprovenList = ctx.model.unproven || [];
  var unprovenEntry = function (lib, eq, key) {
    return unprovenList.filter(function (g) { return g.lib === lib && norm(g.unit) === norm(eq.name || 'Unknown') && g.key === key; })[0] || null;
  };
  result.stats.unprovenListed = unprovenList.length;
  // Matt 2026-12-18: a monitoring-only zone unit (no cooling and no heating setpoint point: a local thermostat) is in the inventory of the Audit and in no opportunity. The one rule is
  // _pricingIsMonitoringOnlyZoneUnit; the building page states the count (lib.monitoringOnly). A1 and A2 accept its gaps as accounted for, with the count in the stats.
  var isMonitoringOnly = function (eq) { return typeof _pricingIsMonitoringOnlyZoneUnit === 'function' && _pricingIsMonitoringOnlyZoneUnit(eq); };
  result.stats.monitoringOnlyUnits = unitsOfAudit.filter(function (u) { return isMonitoringOnly(u.eq); }).length;
  var namesUnit = function (f, eq) {
    return (f.affected || []).some(function (name) { return norm(name) === norm(eq.name || 'Unknown'); });
  };

  // ======================= A: the Audit reads the Matrix =======================
  check('A1', 'every missing point of an audited unit is named by a finding', function (add) {
    unitsOfAudit.forEach(function (u) {
      if (isMonitoringOnly(u.eq)) return; // accounted for: inventory + monitoring-only fact, no opportunity (Matt 2026-12-18)
      ((u.eq.compliance && u.eq.compliance.missingPoints) || []).forEach(function (mp) {
        var named = findings.some(function (f) {
          if (f.lib !== u.lib) return false;
          if (f.kind !== 'sensor' && f.kind !== 'seq') return false;
          if (pointKeysOf(f).indexOf(mp.categoryKey) < 0) return false;
          return namesUnit(f, u.eq) || !(f.affected || []).length; // a finding of the whole library names no unit
        });
        if (!named && unprovenEntry(u.lib, u.eq, mp.categoryKey)) return; // on the internal unproven list: accounted for, not a violation
        if (!named) add(violation(u.lib, u.eq.name, mp.categoryKey, 'AUDIT-COMPLETE ' + u.lib + ' / ' + u.eq.name + ': required point ' + mp.categoryKey + ' (' + mp.categoryLabel + ') is missing in the Matrix. No finding and no review flag names it.'));
      });
    });
  });
  check('A2', 'every blocked or partial sequence of an audited unit is named by a finding', function (add) {
    unitsOfAudit.forEach(function (u) {
      if (isMonitoringOnly(u.eq)) return; // accounted for: inventory + monitoring-only fact, no opportunity (Matt 2026-12-18)
      var sr = u.eq.seqReadiness || {};
      Object.keys(sr).forEach(function (seqKey) {
        if (sr[seqKey].status !== 'blocked' && sr[seqKey].status !== 'partial') return;
        var named = findings.some(function (f) {
          if (f.lib !== u.lib || (f.kind !== 'seq' && f.kind !== 'sensor')) return false; // a sequence that folded into a point finding (repeated cause) is named by it
          if (f.key !== seqKey && (f.foldedKeys || []).indexOf(seqKey) < 0) return false;
          return namesUnit(f, u.eq);
        });
        // a sequence that lacks only points of the unproven list is accounted for by that list
        var lacks = sr[seqKey].missingCats || [];
        if (!named && lacks.length && lacks.every(function (c) { return !!unprovenEntry(u.lib, u.eq, c); })) return;
        if (!named) add(violation(u.lib, u.eq.name, seqKey, 'AUDIT-COMPLETE-SEQ ' + u.lib + ' / ' + u.eq.name + ': sequence ' + seqKey + ' is ' + sr[seqKey].status + '. No finding names it.'));
      });
    });
  });
  check('A3', 'every finding traces back to a gap of the Matrix', function (add) {
    var untraced = {};
    findings.forEach(function (f) {
      if (f.kind !== 'sensor' && f.kind !== 'seq') {
        untraced[f.kind] = (untraced[f.kind] || 0) + 1;
        return;
      }
      var group = d.buildings.filter(function (b) { return libNameOf(b) === f.lib; })[0];
      (f.affected || []).forEach(function (name) {
        var eq = group ? (group.equipResults || []).filter(function (e) { return norm(e.name || 'Unknown') === norm(name); })[0] : null;
        var hasGap;
        if (!eq) hasGap = false;
        else if (f.kind === 'sensor') hasGap = _a36DetUnitMissing(eq, f.key).length > 0;
        else {
          var sr = eq.seqReadiness || {};
          hasGap = [f.key].concat(f.foldedKeys || []).some(function (k) { return sr[k] && (sr[k].status === 'blocked' || sr[k].status === 'partial'); });
        }
        if (!hasGap) add(violation(f.lib, name, f.key, 'AUDIT-TRACE finding No. ' + f.n + ' "' + (f.headline || f.label) + '" names ' + name + '. The Matrix shows no such gap.'));
      });
    });
    result.stats.findingsNotTraced = untraced; // building-wide kinds (power meter, schedules, setpoints): no unit gap to trace; counted here, never dropped
  });
  check('A5', 'the counts of the Audit equal the sum of their parts', function (add) {
    var info = _a36AuditFindingInfo(d);
    if (!info) {
      add(violation('', '', '', 'AUDIT-COUNT _a36AuditFindingInfo returned null: the findings model failed.'));
      return;
    }
    var typeNumbers = {};
    findings.forEach(function (f) { typeNumbers[f.n] = true; });
    if (info.total !== findings.length) add(violation('', '', '', 'AUDIT-COUNT findings: info ' + info.total + ', model ' + findings.length + '.'));
    if (sum(Object.keys(info.byLib).map(function (k) { return info.byLib[k]; })) !== info.total) add(violation('', '', '', 'AUDIT-COUNT findings by library add up to ' + sum(Object.keys(info.byLib).map(function (k) { return info.byLib[k]; })) + ', total ' + info.total + '.'));
    if (info.types !== Object.keys(typeNumbers).length) add(violation('', '', '', 'AUDIT-COUNT opportunity types: info ' + info.types + ', distinct numbers ' + Object.keys(typeNumbers).length + '.'));
    var perLibraryUnits = sum(d.buildings.map(function (b) { return _a36AuditAffectedUnitTotal(_a36AuditAffectedUnits(findings, libNameOf(b))); }));
    if (perLibraryUnits !== info.units) add(violation('', '', '', 'AUDIT-COUNT units: the libraries add up to ' + perLibraryUnits + ', the total is ' + info.units + '.'));
    result.stats.auditInfo = { total: info.total, types: info.types, units: info.units };
  });
  // A7: independent evidence table. The site decides "unproven" in emUnprovenGapReason; this table is the check's own copy, so a change of that function cannot hide itself.
  var EVIDENCE = [
    { key: 'termFanStatus', raw: /^fan$/i, why: 'one bare "Fan" point: its name does not say command or status' },
    { key: 'raDampCmd', raw: /economizer (damper|position)|outside air damper|outdoor air damper/i, why: 'an economizer or outdoor air damper output can move both dampers through a linkage' },
    { key: 'hwPumpEnable', raw: /hot water pump.*(speed|h-o-a|vfd)|hwp-?\d.*(speed|enable)/i, why: 'the pump has a speed or hand-off-auto point' },
    { key: 'pchwpEnable', raw: /chilled water pump.*(speed|h-o-a|vfd)|chwp-?\d.*(speed|enable)/i, why: 'the pump has a speed, VFD or hand-off-auto point' },
    { key: 'fanStatus', category: 'ef', raw: /associated equipment running/i, why: 'the "Associated Equipment Running" point may prove the fan' },
  ];
  check('A7', 'no gap is printed as missing when the raw points of the unit do not prove it', function (add) {
    unitsOfAudit.forEach(function (u) {
      var raw = rawNamesOf(u.eq);
      ((u.eq.compliance && u.eq.compliance.missingPoints) || []).forEach(function (mp) {
        EVIDENCE.forEach(function (rule) {
          if (rule.key !== mp.categoryKey || (rule.category && rule.category !== u.eq.category)) return;
          var hit = raw.filter(function (n) { return rule.raw.test(String(n).trim()); })[0];
          if (hit) add(violation(u.lib, u.eq.name, mp.categoryKey, 'AUDIT-EVIDENCE ' + u.lib + ' / ' + u.eq.name + ': ' + mp.categoryKey + ' is printed as missing. Raw point "' + hit + '" is of the same device (' + rule.why + '). The state must be review.'));
        });
      });
    });
  });

  // ======================= P: the Proposal reads the priced rows and the owners =======================
  var tierData = _rptA36TierCostData(d);
  var priceOfTier = {};
  tierData.tiers.forEach(function (t) { priceOfTier[t.key] = t.total; });
  var toggles = (typeof _pricingGetEstimate === 'function' && (_pricingGetEstimate(d.project.id) || {}).rowToggles) || {};
  var libsOfBaseline = sd && sd.baseline && sd.baseline.libraries ? sd.baseline.libraries : null;
  var options = [];
  try {
    options = _rptSavOptions(d, sd).filter(function (o) { return !!(o.T && o.T.measures && o.T.annual); });
  } catch (e) {
    notEvaluated('P3', 'the savings options could not be read: ' + e.message);
  }
  var optionOf = function (key) { return options.filter(function (o) { return o.key === key; })[0]; };
  var activeTiers = TIERS.filter(function (k) { return priceOfTier[k] !== undefined && priceOfTier[k] !== null; });
  result.stats.options = activeTiers;
  if (!sd) notEvaluated('P1', 'no price data for the project (_rptA36ProposalSummaryData returned null)');

  // P8 first: it records every fit that returns null while it builds the itemized lines (the caches are cleared for it)
  var fitFailures = [];
  var realFit = window._rptSavLineValuesByLibrary;
  if (sd && typeof realFit === 'function') {
    window._rptSavLineValuesByLibrary = function () {
      var out = realFit.apply(this, arguments);
      if (out === null || out === undefined) fitFailures.push(arguments[2] && arguments[2].key);
      return out;
    };
    try {
      delete d._a36ItemizedLines;
      delete d._a36AppendixRows;
      activeTiers.forEach(function (k) { _rptA36ItemizedLines(d, k); });
    } finally {
      window._rptSavLineValuesByLibrary = realFit;
    }
  }
  check('P8', 'the line savings fit the library totals and the measure totals (no silent fallback)', function (add) {
    activeTiers.forEach(function (k) {
      if (optionOf(k) && fitFailures.length) add(violation('', '', k, 'PROP-FIT ' + k + ': the line savings do not fit the library totals (the fit returned null; the old measure split would print).'));
    });
    if (fitFailures.length) result.stats.fitFailures = fitFailures.length;
  });

  check('P1', 'every priced row of an option is in its Itemized List', function (add) {
    if (!sd) return;
    activeTiers.forEach(function (k) {
      var lines = _rptA36ItemizedLines(d, k);
      var inList = {};
      ((lines && lines.lines) || []).forEach(function (l) { (l.rows || []).forEach(function (r) { inList[r._baseId || r.id] = true; }); });
      var items = _rptA36AppendixRows(d, k) || [];
      ((sd.perTier && sd.perTier[k]) || []).forEach(function (r) {
        if (toggles[r._baseId || r.id] === false || !(r.lineTotal > 0)) return;
        if (!inList[r._baseId || r.id]) add(violation(rptBuildingDisplayName(r.building), '', r.id, 'PROP-ITEMS ' + k + ': row ' + r.id + ' "' + (r.item || r._pointKey || r.seqKey) + '" (' + rptBuildingDisplayName(r.building) + ') is priced ($' + Math.round(r.lineTotal) + ') and not in the Itemized List.'));
      });
      if (!items.length && ((sd.perTier && sd.perTier[k]) || []).length) add(violation('', '', k, 'PROP-ITEMS ' + k + ': the option has priced rows and the Itemized List has no item.'));
    });
    var opt = sd.optionalCo2 || {};
    Object.keys(opt).forEach(function (tier) {
      var rows = _rptA36AppendixOptionalRows(d);
      if (opt[tier] && opt[tier].price > 0 && !(rows && rows.items && rows.items.length)) add(violation('', '', tier, 'PROP-OPTIONAL ' + tier + ': price $' + opt[tier].price + ' printed for the optional room CO2 sensors, 0 itemized rows.'));
    });
  });
  check('P2', 'the items add up to the library subtotals, to the option total and to the Cost Summary price', function (add) {
    activeTiers.forEach(function (k) {
      var items = _rptA36AppendixRows(d, k) || [];
      var lines = _rptA36ItemizedLines(d, k);
      var itemSum = sum(items.map(function (it) { return it.price; }));
      var lineSum = lines ? sum(lines.lines.map(function (l) { return l.price; })) : null;
      var byLib = {};
      items.forEach(function (it) { byLib[it.library] = (byLib[it.library] || 0) + it.price; });
      var libSum = sum(Object.keys(byLib).map(function (n) { return byLib[n]; }));
      var costPrice = priceOfTier[k];
      var footed = _rptA36FootOf(sd.tierTotals[k]);
      var subtotalR = lines ? lines.subtotalR : null;
      if (itemSum !== lineSum) add(violation('', '', k, 'PROP-TOTAL ' + k + ': the items add up to $' + itemSum + ', the lines to $' + lineSum + '.'));
      if (libSum !== itemSum) add(violation('', '', k, 'PROP-TOTAL ' + k + ': the library subtotals add up to $' + libSum + ', the items to $' + itemSum + '.'));
      if (subtotalR !== null && subtotalR !== undefined && itemSum !== subtotalR) add(violation('', '', k, 'PROP-TOTAL ' + k + ': the items add up to $' + itemSum + ', the option subtotal is $' + subtotalR + '.'));
      if (footed && subtotalR !== null && subtotalR !== undefined && Math.abs(footed.totalR - subtotalR) > 0 && Math.abs(footed.totalR - costPrice) > 0) add(violation('', '', k, 'PROP-TOTAL ' + k + ': the Cost Summary price is $' + costPrice + ', the footed total is $' + footed.totalR + '.'));
      if (costPrice !== itemSum && footed && footed.p1r + footed.p2r !== itemSum) add(violation('', '', k, 'PROP-TOTAL ' + k + ': the Cost Summary price is $' + costPrice + ', the Itemized List total is $' + itemSum + ' (the footed hardware and programming add up to $' + (footed.p1r + footed.p2r) + ').'));
    });
  });
  // Savings checks need an estimate with a monthly table. No option has an estimate: the Proposal prints no savings, the checks do not apply (listed, not failed).
  // An option has an estimate but no monthly table: the Proposal prints savings the checks cannot read, so they are not evaluated (a failure).
  var estimatedOptions = TIERS.filter(function (k) {
    var est = sd && sd.option ? sd.option[k] : null;
    return !!(est && est.items && est.display && est.display.likely > 0);
  });
  result.stats.savingsOptions = options.map(function (o) { return o.key; });
  ['P3', 'P4'].forEach(function (id) {
    if (options.length) return;
    if (estimatedOptions.length) notEvaluated(id, 'an option has an estimated saving but no monthly table (' + estimatedOptions.join(', ') + ')');
    else notApplicable(id, 'no option has an estimated saving: the Proposal prints no savings');
  });
  check('P3', 'the library savings of the Itemized List equal Savings by Library', function (add) {
    activeTiers.forEach(function (k) {
      var o = optionOf(k);
      if (!o) return;
      if (!libsOfBaseline || !libsOfBaseline.length) {
        notEvaluated('P3', k + ': the project has no baseline libraries (sd.baseline), so Savings by Library has no values');
        return;
      }
      var column = _rptSavLibraryColumn(d, o, libsOfBaseline);
      var items = _rptA36AppendixRows(d, k) || [];
      var itemSaving = {};
      items.forEach(function (it) { if (it.savings !== null && it.savings !== undefined) itemSaving[it.library] = (itemSaving[it.library] || 0) + it.savings; });
      libsOfBaseline.forEach(function (lib, j) {
        var name = rptBuildingDisplayName(lib.building);
        var owner = column.usd[j];
        var shown = itemSaving[name] === undefined ? null : itemSaving[name];
        if ((owner === null ? 0 : owner) !== (shown === null ? 0 : shown)) add(violation(name, '', k, 'PROP-LIB-SAVINGS ' + k + ' / ' + name + ': the Itemized List subtotal is ' + (shown === null ? 'a dash' : '$' + shown) + ', Savings by Library is ' + (owner === null ? 'a dash' : '$' + owner) + '.'));
      });
    });
  });
  check('P4', 'the line savings add up to Savings by Measure', function (add) {
    if (!options.length) return;
    var measures = _rptSavMeasureColumns(options);
    options.forEach(function (o, i) {
      var k = o.key;
      var column = measures.columns[i];
      var total = Math.round(o.T.annual.total);
      var columnSum = sum(column.map(function (v) { return v === null || v === undefined ? 0 : v; }));
      var lines = _rptA36ItemizedLines(d, k);
      var lineSum = lines ? sum(lines.lines.map(function (l) { return l.noClaim ? 0 : l.savings || 0; })) : null;
      if (columnSum !== total) add(violation('', '', k, 'PROP-MEASURE-SAVINGS ' + k + ': the measures of Savings by Measure add up to $' + columnSum + ', the option saving is $' + total + '.'));
      if (lineSum !== null && lineSum !== total) add(violation('', '', k, 'PROP-MEASURE-SAVINGS ' + k + ': the line savings add up to $' + lineSum + ', the option saving is $' + total + '.'));
      // a measure whose lines hold no other measure: its lines add up to its cell exactly
      var est = sd.option[k];
      var lineOfRow = {};
      ((lines && lines.lines) || []).forEach(function (line, li) { line.rows.forEach(function (r) { if (lineOfRow[r.id] === undefined) lineOfRow[r.id] = li; }); });
      var measuresOfLine = {};
      ((est && est.items) || []).forEach(function (it) {
        if (it.exempt || !it.hasData || !it.rowIds || !it.rowIds.length) return;
        var at = lineOfRow[it.rowIds[0]];
        if (at === undefined) return;
        // the measure of an item is named as _rptSavLineValues names it (app/report-savings-steps.js): the items of the disabled sequences are "Sequence disabled", never the Economizer
        // they carry as a label (single-source-of-truth note: that rule is in the owner as a literal, there is no exported name function to call)
        (measuresOfLine[at] = measuresOfLine[at] || {})[/^opp_disabledSequences/.test(it.rowIds[0]) ? 'Sequence disabled' : _rptA36MeasureShortName(it.label || it.key || '')] = true;
      });
      measures.labels.forEach(function (name, r) {
        var cell = column[r];
        if (cell === null || cell === undefined) return;
        var holders = Object.keys(measuresOfLine).filter(function (li) { return measuresOfLine[li][name]; });
        if (!holders.length || !holders.every(function (li) { return Object.keys(measuresOfLine[li]).length === 1; })) return;
        var lineTotal = sum(holders.map(function (li) { return lines.lines[li].savings || 0; }));
        if (lineTotal !== cell) add(violation('', '', k, 'PROP-MEASURE-SAVINGS ' + k + ' / ' + name + ': the lines add up to $' + lineTotal + ', Savings by Measure shows $' + cell + '.'));
      });
    });
  });
  check('P5', 'one price for one row: the line prices equal the workbook shares of their rows', function (add) {
    activeTiers.forEach(function (k) {
      var tt = sd.tierTotals[k];
      var lines = _rptA36ItemizedLines(d, k);
      if (!tt || !tt.rowShares || !lines) {
        if (tt && tt.method === 'workbook') notEvaluated('P5', k + ': the workbook tier has no row shares');
        return;
      }
      var perLibrary = {};
      lines.lines.forEach(function (l) {
        var b = l.building || '';
        var rec = perLibrary[b] || (perLibrary[b] = { price: 0, shares: 0, count: 0 });
        rec.price += l.price;
        rec.count++;
        l.rows.forEach(function (r) { var s = tt.rowShares[r._baseId || r.id]; rec.shares += s === undefined || s === null ? r.lineTotal || 0 : s; });
      });
      var sharesAll = sum(Object.keys(perLibrary).map(function (b) { return perLibrary[b].shares; }));
      var priceAll = sum(Object.keys(perLibrary).map(function (b) { return perLibrary[b].price; }));
      var scale = sharesAll > 0 ? priceAll / sharesAll : 1;
      Object.keys(perLibrary).forEach(function (b) {
        var rec = perLibrary[b];
        var expected = rec.shares * scale;
        if (Math.abs(rec.price - expected) > rec.count + 1) add(violation(rptBuildingDisplayName(b), '', k, 'PROP-ROW-PRICE ' + k + ' / ' + rptBuildingDisplayName(b) + ': the lines print $' + rec.price + ', the workbook shares of their rows give $' + Math.round(expected) + '.'));
      });
    });
  });

  // ======================= X: the Proposal restates the Audit =======================
  check('X1', 'the opportunity types of the Proposal are the types of the Audit', function (add) {
    var model = _rptA36TypeWorkModel(d);
    if (!model) {
      notEvaluated('X1', 'no priced work, so no type model');
      return;
    }
    var byNumber = {};
    findings.forEach(function (f) { (byNumber[f.n] = byNumber[f.n] || []).push(f); });
    var auditNumbers = Object.keys(byNumber).map(Number).sort(function (a, b) { return a - b; });
    var proposalNumbers = model.types.map(function (t) { return t.n; });
    if (auditNumbers.join(',') !== proposalNumbers.join(',')) add(violation('', '', '', 'PROP-AUDIT-TYPES the Audit has ' + auditNumbers.length + ' types (' + auditNumbers.join(',') + '), the Proposal has ' + proposalNumbers.length + ' (' + proposalNumbers.join(',') + ').'));
    var info = _a36AuditFindingInfo(d);
    if (info && model.types.length !== info.types) add(violation('', '', '', 'PROP-AUDIT-TYPES the Proposal lists ' + model.types.length + ' types, the Audit says ' + info.types + '.'));
    model.types.forEach(function (type) {
      var fs = byNumber[type.n] || [];
      var auditLibs = fs.map(function (f) { return f.lib; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).sort().join('|');
      var proposalLibs = type.libs.slice().sort().join('|');
      if (auditLibs !== proposalLibs) add(violation('', '', 'type ' + type.n, 'PROP-AUDIT-TYPE-LIBS type ' + type.n + ' "' + type.name + '": the Audit names ' + (auditLibs || 'no library') + ', the Proposal names ' + (proposalLibs || 'no library') + '.'));
      // units per type: the units the Audit names for the type, against the units of the opportunities the Proposal holds for it
      var auditUnits = {};
      fs.forEach(function (f) { (f.affected || []).forEach(function (u) { auditUnits[f.lib + '|' + norm(u)] = true; }); });
      var proposalUnits = {};
      // one cost line of the Proposal holds the priced rows of a library and key for ALL groups of a type (one row of 9 units when two groups of an air handler type lack the same point); its opp is the
      // finding of the first group only. The units of a line are the units of every finding of the type with the same library and key.
      type.rows.forEach(function (row) {
        fs.forEach(function (f) {
          if (row.opp && f.lib === row.opp.lib && f.key === row.opp.key) (f.affected || []).forEach(function (u) { proposalUnits[row.lib + '|' + norm(u)] = true; });
        });
      });
      if (Object.keys(auditUnits).length !== Object.keys(proposalUnits).length) add(violation('', '', 'type ' + type.n, 'PROP-AUDIT-TYPE-UNITS type ' + type.n + ' "' + type.name + '": the Audit names ' + Object.keys(auditUnits).length + ' units, the Proposal rows name ' + Object.keys(proposalUnits).length + '.'));
    });
  });
  check('X2', 'the counts of each library in the Proposal are the counts of the Audit', function (add) {
    var model = _rptA36TypeWorkModel(d);
    if (!model) return;
    d.buildings.forEach(function (b) {
      var name = libNameOf(b);
      var auditTypes = {};
      findings.forEach(function (f) { if (f.lib === name) auditTypes[f.n] = true; });
      var proposalTypes = model.types.filter(function (t) { return t.libs.indexOf(name) >= 0; }).length;
      if (Object.keys(auditTypes).length !== proposalTypes) add(violation(name, '', '', 'PROP-AUDIT-LIB-COUNT ' + name + ': the Audit has ' + Object.keys(auditTypes).length + ' opportunity types, the Proposal has ' + proposalTypes + '.'));
    });
  });
  check('X3', 'the readiness score of the Proposal is the score of the Audit', function (add) {
    var owner = a36ComputeScores(projId);
    if (!owner) {
      add(violation('', '', '', 'READINESS a36ComputeScores returned null.'));
      return;
    }
    if (d.portfolio.composite !== owner.portfolio.composite) add(violation('', '', '', 'READINESS the report data holds ' + d.portfolio.composite + '%, the score owner gives ' + owner.portfolio.composite + '%.'));
    if (!proposalHolder) {
      notEvaluated('X3', 'printed readiness score not read (render is off)');
      return;
    }
    var match = /readiness score is\s*(\d+)\s*%/i.exec(proposalHolder.textContent || '');
    if (!match) add(violation('', '', '', 'READINESS the Proposal prints no readiness score.'));
    else if (Number(match[1]) !== owner.portfolio.composite) add(violation('', '', '', 'READINESS the Proposal prints ' + match[1] + '%, the Audit score is ' + owner.portfolio.composite + '%.'));
  });
  if (proposalHolder) result.checks.push(moneyFormat(proposalHolder, Array.prototype.slice.call(proposalHolder.querySelectorAll('table')), proposalHolder.textContent || ''));
  else notEvaluated('F1', 'the Proposal was not rendered (render is off)');
  function moneyFormat(holder, tables, text) {
    var c = { id: 'F1', title: 'no "No charge"; every money cell has a "$"', violations: [] };
    if (/No charge/i.test(text)) c.violations.push(violation('', '', '', 'PROP-MONEY-CELL the Proposal prints "No charge". A zero price prints as $0.'));
    var MONEY_HEAD = /\(\$\)|\$\/yr|\bcost\b|\bprice\b|\bsaving/i;
    var NOT_MONEY = /%|payback|kwh|therm|year|\bqty\b|quantity|measure|count|share/i;
    var MONEY_CELL = /^-?\$[\d,]+(\.\d{2})?$/;
    var DASH = /^(—|–|-|)$/;
    var checked = 0;
    var unaligned = 0;
    tables.forEach(function (table) {
      var headRows = Array.prototype.slice.call(table.querySelectorAll('tr')).filter(function (tr) { return tr.querySelector('th'); });
      var head = headRows[headRows.length - 1];
      if (!head) return;
      var heads = Array.prototype.slice.call(head.children).map(function (th) { return (th.textContent || '').replace(/\s+/g, ' ').trim(); });
      var title = '';
      var prev = table.previousElementSibling;
      if (prev) title = (prev.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      Array.prototype.slice.call(table.querySelectorAll('tr')).forEach(function (tr) {
        if (tr.querySelector('th')) return;
        var cells = Array.prototype.slice.call(tr.children);
        if (cells.length !== heads.length) {
          unaligned++;
          return;
        }
        cells.forEach(function (td, i) {
          if (i === 0 || !MONEY_HEAD.test(heads[i]) || NOT_MONEY.test(heads[i])) return;
          checked++;
          var cellText = (td.textContent || '').replace(/\s+/g, ' ').trim();
          if (!MONEY_CELL.test(cellText) && !DASH.test(cellText)) c.violations.push(violation('', '', heads[i], 'PROP-MONEY-CELL table "' + title + '" row "' + (cells[0].textContent || '').trim().slice(0, 40) + '" column "' + heads[i] + '": "' + cellText + '" is not a money value with "$".'));
        });
      });
    });
    result.stats.moneyCellsChecked = checked;
    result.stats.moneyRowsUnaligned = unaligned;
    result.stats.proposalTables = tables.length;
    if (!checked) notEvaluated('F1', 'no money cell found in the Proposal tables');
    c.pass = c.violations.length === 0;
    return c;
  }
  return result;
}

// The text of a result for a person: one line for each check, the failures under it, the checks not evaluated at the end.
function formatResult(result) {
  var lines = [];
  result.checks.forEach(function (c) {
    lines.push((c.pass ? 'PASS ' : 'FAIL ') + c.id + '  ' + c.title + (c.pass ? '' : '  (' + c.violations.length + ')'));
    c.violations.slice(0, 40).forEach(function (v) { lines.push('       ' + v.message); });
    if (c.violations.length > 40) lines.push('       ... and ' + (c.violations.length - 40) + ' more');
  });
  (result.notApplicable || []).forEach(function (n) { lines.push('NOT APPLICABLE ' + n.id + ': ' + n.reason); });
  (result.notEvaluated || []).forEach(function (n) { lines.push('NOT EVALUATED ' + n.id + ': ' + n.reason); });
  return lines.join('\n');
}

module.exports = { reconcileInPage: reconcileInPage, formatResult: formatResult };
