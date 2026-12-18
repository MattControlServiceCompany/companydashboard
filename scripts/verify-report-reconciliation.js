// verify-report-reconciliation.js
//
// The reconciliation gate for CompanyHub's client-facing reports (ASHRAE 36 Audit Report +
// Service Proposal). Built per the plan at
// AI/_context/plans/reports-completion-and-number-audit-2026-07-29.md, sections B-2/R-1.
//
// WHY THIS EXISTS (read before touching this file)
// --------------------------------------------------
// Three real defects shipped the same day (2026-07-29), all the same shape: a rendered number
// that does not reconcile with the row population behind it.
//   1. Priced scope never named   -- Recommended timeline truncated to 3 of 19 phases with
//      nothing telling the client the other phases existed (check (b) below).
//   2. Named scope never priced  -- the cover printed RAW per-equipment accumulators
//      (p.totalMissingHardwarePoints / p.totalNotReadySequences: 4,049 / 1,764) instead of the
//      PRICED, deduped catalog counts (1,291 / 1,285) that the tool actually quotes (check (c)).
//   3. A total summing a different population -- the cover's sequence sum used `phase===2`
//      instead of `phase===2 && seqKey`, silently folding 19 sensor-investigation LABOR rows in
//      as if they were G36 sequences (check (a)).
// All three were found by hand, one at a time. This script turns that hunt into a standing gate.
//
// THE INVARIANT (rewritten 2026-12-15, backlog 3c32fa0a)
// --------------------------------------------------
// Two universes, never one:
//   S = the SOURCE: the Equipment Matrix, as the audit reads it (collectASHRAE36Data -> buildings[].equipResults[]:
//       compliance.missingPoints, compliance.reviewPoints, seqReadiness). The Audit Report is a full BAS audit: it states every
//       gap of S. A gap with no price, no map entry or no hardware row is still a finding (never silently skipped).
//   U = the PRICED rows: buildCatalogRows(projId) and the option rows of _pricingComputeSummaryData. The Service Proposal
//       prices the gaps of S. U is checked AGAINST S and against the itemized list; U is never the source of an Audit finding.
// Until 2026-12-15 this gate made U the truth and forbade a figure that read compliance.missingPoints. That rule hid the defect it
// existed to find: the 12/10 Audit built its findings from priced rows, so a required gap with no price dropped out of the Audit and
// no check could see it. The checks of tools/lib/report-reconcile.js (run in the page by reconcileInPage) now hold, on top of the
// (a)/(b)/(c) checks below:
//   A  every Matrix gap of an audited unit is a finding or a review flag; every finding traces to a gap; the Audit counts equal the
//      sum of their parts; no gap is printed as missing when the raw points of the unit do not prove it;
//   P  every priced row is in the itemized list; the items add up to each library subtotal, to the option total and to the Cost Summary
//      price; the library savings equal Savings by Library; the line savings add up to Savings by Measure; one price for one row;
//   X  every Proposal value that restates an Audit fact (types, units per type, counts per library, readiness score) equals the Audit value;
//   F  no "No charge" and every money cell of the Proposal has a "$".
// A check that cannot run is "not evaluated" and FAILS here: nothing is skipped without a flag.
// The original rendered-figure checks (a)/(b)/(c) stay:
//   (a) every rendered total equals the sum of its rendered parts EXACTLY -- the SAME rounding applied to parts and to the total;
//   (b) U minus the union of all rendered predicates is either empty, or is itself rendered as a named, zero-dollar section
//       (e.g. "Future Work"/an exclusion note) -- no silent truncation;
//   (c) no Proposal figure reads a raw accumulator (p.totalMissingHardwarePoints, p.totalNotReadySequences) where a priced, deduped
//       counterpart (buildCatalogRows) exists. This rule is for the PROPOSAL only. The Audit reads the Matrix (S).
//
// HOW TO ADD A NEW FIGURE TO THE REGISTRY
// --------------------------------------------------
// 1. Find the render site in app/report-engine.js and read its comment for which predicate over
//    U it claims to implement (report-engine.js is full of these comments as of the 2026-07-29
//    reconciliation fixes -- read the nearest one before writing a new predicate).
// 2. In `gatherPageData()` below (the single page.evaluate call), compute the SAME predicate over
//    `catRows` (or the appropriate tier-builder's rows) using the REAL production function/filter
//    literal -- copy the exact boolean expression from the render site, never a re-derivation of
//    "what it probably should be." Add the resulting number(s) to the object gatherPageData
//    returns.
// 3. Extract the RENDERED number for the same figure from the actual generated HTML (regex or
//    DOM query against the injected container -- see the cover/per-building examples below).
// 4. Add ONE row to REGISTRY (below) with { id, doc, checkType: 'a'|'b'|'c', run(bundle) } that
//    compares the two and returns { pass, expected, actual, detail }.
// Forgetting step 4 is itself a gap -- the registry is the whole point: a figure with no
// registry row is a figure this gate does not protect.
//
// HARNESS OF RECORD
// --------------------------------------------------
// Headless Chromium (bundled Playwright Chromium, NEVER port 9222 / the user's live Edge) loads
// the REAL energy-department.html, restores the REAL Client D backup export through
// window.__siteUI.restoreData(data, {mode:'replace', confirm:true, safetyCopy:false}) (the real
// restore engine, programmatic entry without the preview dialog), then calls the REAL production
// functions in-page (buildCatalogRows, collectASHRAE36Data, generateASHRAE36AuditHTML,
// generateASHRAE36ProposalHTML, _pricingComputeSummaryData, _pricingProposalTermAndFuture,
// _rptA36PhaseSeqCategoryNames, ...) -- nothing in this file reimplements any report or pricing
// logic. The generated HTML is injected into a real (detached) DOM node on the live page so
// figures are extracted from an actual rendered DOM, not a string napkin-match.
//
// HARNESS TRAP (documented in the plan; handled below): the programmatic restoreData() triggers a delayed
// location.reload(). page.waitForNavigation({waitUntil:'load'}) is armed BEFORE setFiles() and
// awaited immediately after -- only then do we poll for DB-ready.
//
// USAGE
// --------------------------------------------------
//   node scripts/verify-report-reconciliation.js --app-url <file:///...energy-department.html> \
//     [--data <path to backup json>] [--proj <projId>] [--oracle <path to oracle json>] \
//     [--label <string tag printed in the report header>]
// 2026-12-05: --data is required (the gate passes its seed). No oracle file is read any more: every
// check compares two numbers the app produces NOW from the same data (a rendered figure against the
// owner function that computes it), so a check can fail on the seed. The audit project and the energy
// report project are chosen from the data by a rule (see pickProjects); a check with no eligible
// project FAILS.
//
// Exit code: 0 = clean pass, 1 = ANY (a)/(b)/(c) violation or harness error (gates a deploy).

'use strict';
const path = require('path');
const fs = require('fs');
const { reconcileInPage } = require('../tools/lib/report-reconcile.js');

// REPO_ROOT must resolve to the tree this script is actually running FROM (primary checkout
// or a git worktree), not a fixed path -- otherwise the gate silently grades a different tree
// than the one under test (backlog 53b15c49dc7ab28e). Derived from this script's own location:
// scripts/verify-report-reconciliation.js -> one level up is the repo root.
const REPO_ROOT = path.resolve(__dirname, '..');

// `git worktree add` checkouts do not get their own node_modules install (confirmed: none of
// the existing worktrees have one). Try resolving playwright from the tree we're
// actually grading first (so a worktree WITH its own install is honored); fall back to the
// primary checkout's shared install as a tooling dependency only. This fallback does NOT change
// which tree's app files get loaded/graded -- that is governed solely by REPO_ROOT above.
function resolvePlaywright(repoRoot) {
  try {
    return require(path.join(repoRoot, 'node_modules', 'playwright'));
  } catch (e) {
    try {
      return require('playwright'); // NODE_PATH from regression-gate.js (CH_PLAYWRIGHT_NODE_MODULES)
    } catch (e2) {
      /* fall through to the primary checkout */
    }
    const FALLBACK_PLAYWRIGHT_HOST = process.env.CH_PLAYWRIGHT_HOST_DIR;
    if (FALLBACK_PLAYWRIGHT_HOST && path.resolve(repoRoot) !== path.resolve(FALLBACK_PLAYWRIGHT_HOST)) {
      return require(path.join(FALLBACK_PLAYWRIGHT_HOST, 'node_modules', 'playwright'));
    }
    throw e;
  }
}
const { chromium } = resolvePlaywright(REPO_ROOT);

// ── CLI args ────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      out[key] = val;
    }
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));

const APP_URL = args['app-url'] || 'file:///' + REPO_ROOT.replace(/\\/g, '/') + '/energy-department.html';
const DATA_FILE = args.data;
const LABEL = args.label || APP_URL;

console.log('REPO_ROOT resolved to: ' + REPO_ROOT);
console.log('APP_URL: ' + APP_URL);

if (!DATA_FILE || !fs.existsSync(DATA_FILE)) {
  console.error('FATAL: --data <backup json> is required and must exist:', DATA_FILE);
  process.exit(1);
}

// ── Registry: each entry names ONE rendered figure + which invariant check it proves ───────────
// bundle is the object returned by gatherPageData() (see below). Every predicate here is a
// literal copy of the boolean expression at the cited render site -- not a re-derivation.
const REGISTRY = [
  {
    id: 'audit-cover-counts',
    doc: 'Audit cover',
    checkType: 'a',
    site: 'report-engine.js rptPageASHRAE36Cover (stat cards)',
    predicate: 'Audit = full BAS audit (2026-11-17): the cover states buildings and units audited, never priced device or sequence counts',
    run(b) {
      const c = b.coverStats;
      const pass = c['Buildings Assessed'] === b.totalBuildings && c['Units Audited'] === b.totalEquip + b.totalLighting &&
        !('Devices to Install' in c) && !('Sequences to Program' in c);
      return {
        pass,
        expected: { buildings: b.totalBuildings, units: b.totalEquip + b.totalLighting, pricedCards: 'none' },
        actual: c,
        compared: 'cover Buildings Assessed ' + c['Buildings Assessed'] + ' vs data ' + b.totalBuildings + '; cover Units Audited ' + c['Units Audited'] + ' vs data ' + (b.totalEquip + b.totalLighting),
      };
    },
  },
  {
    id: 'timeline-future-work-category-coverage',
    doc: 'Service Proposal (Phase table term categories + opt-in Cost Estimate timeline Future Work row)',
    checkType: 'b',
    // 2026-08-03 (Matt): the client-facing Future Work section was deleted from the proposal --
    // future categories are now named ONLY on the opt-in (default-OFF) Cost Estimate page's
    // internal timeline table (_rptA36RecommendedTimelineHTML's Future Work row), which this
    // script renders (all sections ON). The term/future key union below is that timeline's own
    // population, so the check still holds: every Recommended-tier category is named either in
    // the term schedule or on the internal timeline -- the default proposal intentionally shows
    // the term only.
    site: 'report-engine.js _pricingProposalTermAndFuture + _rptA36RecommendedTimelineHTML',
    predicate:
      // The plan's own invariant text (B-2): "timeline rows subset-of Recommended subset-of
      // U-derived" -- the Recommended tier (buildRecommendedRows) is a DECLARED, ranked/budgeted
      // subset of the full catalog U (buildCatalogRows); categories priced only in Compliance-
      // never-recommended or Full-Scope-only rows are legitimately outside the timeline's universe
      // and must NOT be flagged here (verified 2026-07-30: ahu_freeze_prot/hwp_staging/chwp_staging
      // exist in U but are absent from buildRecommendedRows entirely -- not a truncation, they were
      // never part of the ranked program). The coverage universe for THIS check is therefore
      // buildRecommendedRows' own seqKey set, not the full catalog's.
      'every distinct seqKey category present in buildRecommendedRows (phase===2 && seqKey) must be named in term categories UNION future-work categories',
    run(b) {
      const missing = b.recommendedSeqKeys.filter((k) => !b.namedSeqKeysInRender.includes(k));
      return {
        pass: missing.length === 0,
        compared: 'Recommended-tier categories ' + b.recommendedSeqKeys.length + ' vs those named in term or Future Work ' + (b.recommendedSeqKeys.length - missing.length),
        expected:
          'all ' +
          b.recommendedSeqKeys.length +
          ' Recommended-tier sequence categories named somewhere (term or Future Work)',
        actual: {
          namedCount: b.namedSeqKeysInRender.length,
          recommendedCount: b.recommendedSeqKeys.length,
          missingCategories: missing,
        },
      };
    },
  },
  {
    // INVERTED 2026-08-03 (was future-work-section-rendered-when-scope-exists): Matt does not
    // want Future Work shown in the Client D Service Proposal, so the whole client-facing Future Work
    // render path (standalone section, inline table row, Vision-page fallback) was DELETED from
    // report-engine.js. This check now guards the opposite invariant: the deleted section must
    // never come back. The opt-in Cost Estimate page's internal timeline keeps its Future Work
    // row and is excluded from the heading scan (see gatherPageData).
    id: 'future-work-absent-from-proposal-pages',
    doc: 'Service Proposal (schedule + Implementation Plan/Long-Term Vision pages)',
    checkType: 'b',
    site: 'report-engine.js _rptA36PhaseTableDerive / _rptA36VisionInnerHTML (Future Work path deleted 2026-08-03)',
    predicate:
      'the proposalPhaseTable and proposalVision sections must contain neither a "Future Work" heading nor the "Sequence categories addressed in future work:" list',
    run(b) {
      const pass = !b.proposalHasFutureWorkHeading && !b.proposalHasFutureWorkCategoryLine;
      return {
        pass,
        compared: 'Future Work headings/category lines found ' + ((b.proposalHasFutureWorkHeading ? 1 : 0) + (b.proposalHasFutureWorkCategoryLine ? 1 : 0)) + ' vs allowed 0',
        expected: 'no "Future Work" heading and no category line anywhere in the schedule/vision sections',
        actual: {
          headingPresent: b.proposalHasFutureWorkHeading,
          categoryLinePresent: b.proposalHasFutureWorkCategoryLine,
        },
      };
    },
  },
  {
    // 2026-09-10 the rule was: logo + wave on pages 1-2 only. Since v2026.11.06.242 (rptPage `_waveAll`,
    // report-engine.js) the energy report shows the wave on EVERY page and the logo only on hero (cover)
    // pages. This check was skipped on the old test data, so the old rule was never compared with the
    // app. 2026-12-05: it now runs on a project with Utility Data buildings and tests the current rule.
    id: 'letterhead-logo-on-cover-wave-on-every-page',
    doc: 'Energy department quarterly/annual report (generateReportHTML, all sections ON)',
    checkType: 'letterhead',
    site: 'report-engine.js rptPage() letterhead option / _waveAll',
    predicate: 'every .rpt-page carries the CSC footer wave; .csc-header-img appears on a page exactly when it is a .rpt-cover (hero) page; at least one cover page',
    run(b) {
      const lh = b.letterhead;
      // No eligible energy report project is a FAIL (2026-12-05): "not applicable" is not a pass.
      if (!lh || lh.noProject) {
        return { pass: false, compared: 'no project with Utility Data buildings and a report in this data', expected: 'one eligible energy report project', actual: lh };
      }
      if (!lh.perPage || lh.perPage.length < 3) {
        return { pass: false, compared: 'report pages generated ' + (lh.perPage ? lh.perPage.length : 0) + ' vs at least 3', expected: 'at least 3 pages', actual: lh.errors || lh };
      }
      const bad = [];
      lh.perPage.forEach((p) => {
        if (!p.hasWave) bad.push(Object.assign({ reason: 'page has no footer wave' }, p));
        if (p.hasLogo !== p.isCover) bad.push(Object.assign({ reason: 'logo present only on cover pages expected' }, p));
      });
      const covers = lh.perPage.filter((p) => p.isCover).length;
      const withLogo = lh.perPage.filter((p) => p.hasLogo).length;
      const withWave = lh.perPage.filter((p) => p.hasWave).length;
      if (covers < 1) bad.push({ reason: 'no cover page found' });
      return {
        pass: bad.length === 0,
        compared: 'pages with wave ' + withWave + ' vs pages ' + lh.pageCount + '; pages with logo ' + withLogo + ' vs cover pages ' + covers,
        expected: 'wave on all pages, logo only on cover pages',
        actual: bad,
      };
    },
  },
  {
    // 2026-12-05: replaces the informational oracle sanity numbers. The audit's composite / sensor
    // coverage / sequence readiness come from collectASHRAE36Data; the same scores come from the
    // public owner a36ComputeScores. Both must agree for the portfolio and for every building.
    id: 'audit-scores-match-score-owner',
    doc: 'Audit report scores (collectASHRAE36Data vs a36ComputeScores)',
    checkType: 'a',
    site: 'report-engine.js collectASHRAE36Data portfolio / a36ComputeScores',
    predicate: 'portfolio composite, pointPct, seqPct and the per-building composite equal a36ComputeScores',
    run(b) {
      const o = b.scoresOwner;
      if (!o) return { pass: false, compared: 'a36ComputeScores returned null', expected: 'scores', actual: null };
      const diffs = [];
      ['composite', 'pointPct', 'seqPct'].forEach((k) => {
        if (b.portfolioScores[k] !== o.portfolio[k]) diffs.push(k + ' ' + b.portfolioScores[k] + ' vs ' + o.portfolio[k]);
      });
      b.buildingScores.forEach((x) => {
        const ownerComposite = o.perBuildingComposite[x.name];
        if (ownerComposite !== x.composite) diffs.push('building ' + x.name + ' ' + x.composite + ' vs ' + ownerComposite);
      });
      if (b.buildingScores.length !== o.buildingCount) diffs.push('building count ' + b.buildingScores.length + ' vs ' + o.buildingCount);
      return {
        pass: diffs.length === 0,
        compared:
          'portfolio composite/sensor/sequence ' + b.portfolioScores.composite + '/' + b.portfolioScores.pointPct + '/' + b.portfolioScores.seqPct +
          ' vs owner ' + o.portfolio.composite + '/' + o.portfolio.pointPct + '/' + o.portfolio.seqPct +
          '; buildings ' + b.buildingScores.length + ' vs owner ' + o.buildingCount,
        expected: 'no differences',
        actual: diffs,
      };
    },
  },
  {
    id: 'timeline-phases-equal-term-plus-future',
    doc: 'Service Proposal timeline (_pricingProposalTermAndFuture)',
    checkType: 'a',
    site: 'pricing-estimator.js _pricingProposalTermAndFuture',
    predicate: 'timeline phases = term phases + future phases, and there is at least one phase',
    run(b) {
      const sum = b.termPhaseCount + b.futurePhaseCount;
      return {
        pass: b.tlPhaseCount !== null && b.tlPhaseCount > 0 && b.tlPhaseCount === sum,
        compared: 'timeline phases ' + b.tlPhaseCount + ' vs term ' + b.termPhaseCount + ' + future ' + b.futurePhaseCount + ' = ' + sum,
        expected: 'equal and > 0',
        actual: { tl: b.tlPhaseCount, term: b.termPhaseCount, future: b.futurePhaseCount },
      };
    },
  },
  // ── Source-to-report checks (tools/lib/report-reconcile.js), 2026-12-15 ──
  ...[
    ['A1', 'Audit', 'a', 'every Matrix missing point of an audited unit is a finding'],
    ['A2', 'Audit', 'a', 'every blocked or partial sequence of an audited unit is a finding'],
    ['A3', 'Audit', 'a', 'every finding traces back to a gap of the Matrix'],
    ['A5', 'Audit', 'a', 'the counts of the Audit equal the sum of their parts'],
    ['A7', 'Audit', 'a', 'no gap is printed as missing when the raw points do not prove it'],
    ['P1', 'Service Proposal', 'b', 'every priced row of an option is in its Itemized List'],
    ['P2', 'Service Proposal', 'a', 'items = library subtotals = option total = Cost Summary price'],
    ['P3', 'Service Proposal', 'a', 'library savings of the Itemized List = Savings by Library'],
    ['P4', 'Service Proposal', 'a', 'line savings = Savings by Measure'],
    ['P5', 'Service Proposal', 'a', 'one price for one row (line prices = workbook shares)'],
    ['P8', 'Service Proposal', 'a', 'the savings fit never falls back silently'],
    ['X1', 'Audit and Proposal', 'a', 'the types of the Proposal are the types of the Audit'],
    ['X2', 'Audit and Proposal', 'a', 'the counts per library of the Proposal are the Audit counts'],
    ['X3', 'Audit and Proposal', 'a', 'the readiness score of the Proposal is the Audit score'],
    ['F1', 'Service Proposal', 'a', 'no "No charge"; every money cell has a "$"'],
  ].map(([checkId, doc, checkType, predicate]) => ({
    id: 'reconcile-' + checkId,
    doc,
    checkType,
    site: 'tools/lib/report-reconcile.js ' + checkId,
    predicate,
    run(b) {
      const r = b.reconcile;
      const c = r && r.checks ? r.checks.filter((x) => x.id === checkId)[0] : null;
      if (!c) return { pass: false, compared: 'check ' + checkId + ' did not run', expected: 'a result', actual: r && r.checks ? r.checks.map((x) => x.id) : r };
      const open = (r.notEvaluated || []).filter((n) => n.id === checkId);
      const na = (r.notApplicable || []).filter((n) => n.id === checkId);
      return {
        pass: c.violations.length === 0 && open.length === 0,
        compared: checkId + ': ' + c.violations.length + ' violation(s), ' + open.length + ' not evaluated; units ' + r.stats.units + ', Matrix missing points ' + r.stats.missingPoints + ', review points ' + r.stats.reviewPoints + ', findings ' + r.stats.findings + (na.length ? '; NOT APPLICABLE: ' + na[0].reason : '') + '; options with savings ' + JSON.stringify(r.stats.savingsOptions) + ', priced options ' + JSON.stringify(r.stats.options),
        expected: 'no violation, evaluated',
        actual: c.violations.map((v) => v.message).concat(open.map((n) => 'NOT EVALUATED: ' + n.reason)),
      };
    },
  })),
];

// ── In-page data gathering (ONE evaluate call -- report-engine.js globals can go away after any
// UI navigation per verify-pricing-phases.js's own documented quirk, so nothing here calls
// openDetail() or clicks any tab; everything is a direct function call). ──────────────────────
async function gatherPageData(page, projId) {
  return page.evaluate((projId) => {
    const out = { errors: [] };
    try {
      const data = collectASHRAE36Data(projId);
      if (!data) throw new Error('collectASHRAE36Data returned null');
      const catRows = typeof buildCatalogRows === 'function' ? buildCatalogRows(projId) || [] : [];

      // U-level predicate sums (copy of the render sites' own filter literals)
      let uSensorTotal = 0,
        uSeqTotal = 0;
      const seqCatSet = {};
      catRows.forEach((r) => {
        if (r.phase === 1 && !r.ioOnly) {
          uSensorTotal += r.qty || 0;
        } else if (r.phase === 2 && r.seqKey) {
          uSeqTotal += r.qty || 0;
          seqCatSet[r.seqKey] = true;
        }
      });

      // Recommended tier's own seqKey universe -- the declared, ranked/budgeted subset of U that
      // the timeline (_pricingComputeRecommendedTimeline) is actually built from. See the
      // registry's timeline-future-work-category-coverage comment for why this must be the
      // universe for that check, not the full catalog.
      const recRows = typeof buildRecommendedRows === 'function' ? buildRecommendedRows(projId) || [] : [];
      const recSeqCatSet = {};
      recRows.forEach((r) => {
        if (r.phase === 2 && r.seqKey) recSeqCatSet[r.seqKey] = true;
      });
      out.recommendedSeqKeys = Object.keys(recSeqCatSet);

      out.uSensorTotal = uSensorTotal;
      out.uSeqTotal = uSeqTotal;
      out.seqCategoriesInU = Object.keys(seqCatSet);
      out.totalBuildings = data.portfolio.totalBuildings;
      out.totalEquip = data.portfolio.totalEquip;
      out.totalLighting = data.portfolio.totalLighting || 0; // lighting control units are audited units on the cover (_a36AuditUnitsTotal)
      out.composite = data.portfolio.composite;
      out.pointPct = data.portfolio.pointPct;
      out.seqPct = data.portfolio.seqPct;

      // Scores from the public owner (a36ComputeScores), compared with the ones collectASHRAE36Data returned.
      const ownerScores = typeof a36ComputeScores === 'function' ? a36ComputeScores(projId) : null;
      out.scoresOwner = ownerScores && {
        portfolio: { composite: ownerScores.portfolio.composite, pointPct: ownerScores.portfolio.pointPct, seqPct: ownerScores.portfolio.seqPct },
        buildingCount: Object.keys(ownerScores.perBuilding).length,
        perBuildingComposite: Object.keys(ownerScores.perBuilding).reduce((acc, name) => {
          acc[name] = ownerScores.perBuilding[name].composite;
          return acc;
        }, {}),
      };
      out.portfolioScores = { composite: data.portfolio.composite, pointPct: data.portfolio.pointPct, seqPct: data.portfolio.seqPct };
      out.buildingScores = (data.buildings || []).map((bd) => ({ name: bd.name, composite: bd.composite }));

      // Timeline term/future split -- the SAME single derivation A-1 introduced
      const termFuture =
        typeof _pricingProposalTermAndFuture === 'function' ? _pricingProposalTermAndFuture(projId) : null;
      const termPhases = (termFuture && termFuture.termPhases) || [];
      const futurePhases = (termFuture && termFuture.futurePhases) || [];
      out.termPhaseCount = termPhases.length;
      out.futurePhaseCount = futurePhases.length;
      out.tlPhaseCount = termFuture && termFuture.tl ? termFuture.tl.phases.length : null;

      let termCatNames = [];
      termPhases.forEach((p) => {
        termCatNames = termCatNames.concat(_rptA36PhaseSeqCategoryNames(p.rows || []));
      });
      const futureAllRows = futurePhases.reduce((acc, p) => acc.concat(p.rows || []), []);
      const futureCatNames = _rptA36PhaseSeqCategoryNames(futureAllRows);
      out.termCatNames = Array.from(new Set(termCatNames));
      out.futureCatNames = Array.from(new Set(futureCatNames));

      // key-level union (avoids any label-collision ambiguity in the (b) coverage check)
      const namedKeys = {};
      termPhases.forEach((p) =>
        (p.rows || []).forEach((r) => {
          if (r.phase === 2 && r.seqKey) namedKeys[r.seqKey] = true;
        }),
      );
      futureAllRows.forEach((r) => {
        if (r.phase === 2 && r.seqKey) namedKeys[r.seqKey] = true;
      });
      out.namedSeqKeysInRender = Object.keys(namedKeys);

      // ── Generate the REAL Audit report HTML (all sections ON) and inject into a real DOM node
      const auditSections = {};
      (ASHRAE36_SECTIONS.audit || []).forEach((s) => {
        auditSections[s.key] = true;
      });
      const auditHTML = generateASHRAE36AuditHTML(data, auditSections);
      const auditContainer = document.createElement('div');
      auditContainer.style.cssText = 'position:absolute;left:-99999px;top:0';
      auditContainer.innerHTML = auditHTML;
      document.body.appendChild(auditContainer);

      const coverEl = auditContainer.querySelector('[data-section="cover"]');
      const coverStats = {};
      if (coverEl) {
        coverEl.querySelectorAll('.rpt-a36-stat-card').forEach((card) => {
          const kids = card.children;
          if (kids.length >= 2) {
            const value = (kids[0].textContent || '').trim();
            const labelText = (kids[1].textContent || '').trim();
            const n = parseInt(value.replace(/,/g, ''), 10);
            coverStats[labelText] = isNaN(n) ? value : n;
          }
        });
      }
      out.coverStats = coverStats;

      document.body.removeChild(auditContainer);

      // ── Generate the REAL Proposal HTML (all sections ON, incl. opt-in Cost Estimate) ──
      const proposalSections = {};
      (ASHRAE36_SECTIONS.proposal || []).forEach((s) => {
        if (s.key === 'proposalItemizedOnly' || s.key === 'proposalScopeOnly') return; // the list-only boxes override every other box: the full Proposal has them off
        proposalSections[s.key] = true;
      });
      const proposalHTML = generateASHRAE36ProposalHTML(data, proposalSections);
      const propContainer = document.createElement('div');
      propContainer.style.cssText = 'position:absolute;left:-99999px;top:0';
      propContainer.innerHTML = proposalHTML;
      document.body.appendChild(propContainer);
      const proposalText = propContainer.textContent || '';

      // Future Work ABSENCE scan (2026-08-03, path deleted at Matt's direction): scoped to the
      // schedule + vision sections only -- the opt-in Cost Estimate page's internal timeline
      // legitimately keeps a "Future Work" row and must not trip this scan.
      const fwScopeText = Array.from(
        propContainer.querySelectorAll('[data-section="proposalPhaseTable"],[data-section="proposalVision"]'),
      )
        .map((el) => el.textContent || '')
        .join(' ');
      out.proposalHasFutureWorkHeading = /Future Work/.test(fwScopeText);
      out.proposalHasFutureWorkCategoryLine = /Sequence categories addressed in future work:/.test(proposalText);


      document.body.removeChild(propContainer);
    } catch (e) {
      out.errors.push(String((e && e.stack) || e));
    }
    return out;
  }, projId);
}

// ── Letterhead gate data gathering (2026-09-10, Q2 report fix punch-list item 2) ──────────────
// Generates the REAL energy-department quarterly/annual report (generateReportHTML, all sections
// ON incl. the default-off boardSummary section so both hero pages -- Board Executive Summary and
// Cover -- are present) into a real detached DOM node, exactly like gatherPageData() does for the
// ASHRAE Audit/Proposal above, and reads each .rpt-page's letterhead markup straight from the DOM.
async function gatherLetterheadData(page, projId) {
  return page.evaluate((projId) => {
    const out = { errors: [] };
    try {
      const sections = {};
      (typeof REPORT_SECTIONS !== 'undefined' ? REPORT_SECTIONS : []).forEach((s) => {
        sections[s.key] = true;
      });
      // collectReportData() needs Utility Data buildings (getUDBldgs). The caller (pickProjects) picks a
      // project that has them; a null result here is a failure, never a skip.
      const data = collectReportData(projId, null, null, 'quarterly');
      if (!data) throw new Error('collectReportData returned null for the picked energy report project');
      const html = generateReportHTML(data, sections);
      const container = document.createElement('div');
      container.style.cssText = 'position:absolute;left:-99999px;top:0';
      container.innerHTML = html;
      document.body.appendChild(container);
      const rptPages = Array.from(container.querySelectorAll('.rpt-page'));
      out.pageCount = rptPages.length;
      out.perPage = rptPages.map((pg, i) => ({
        index: i,
        isCover: pg.classList.contains('rpt-cover'),
        hasLogo: !!pg.querySelector('.csc-header-img'),
        hasWave: !!pg.querySelector('.rpt-footer img[alt="CSC Footer"]'),
      }));
      document.body.removeChild(container);
    } catch (e) {
      out.errors.push(String((e && e.stack) || e));
    }
    return out;
  }, projId);
}

// ── Run the checks + print a readable table ─────────────────────────────────────────────────
function runRegistry(bundle) {
  return REGISTRY.map((entry) => {
    let result;
    try {
      result = entry.run(bundle);
    } catch (e) {
      result = { pass: false, expected: 'no exception', actual: 'threw: ' + (e && e.message) };
    }
    return Object.assign({ id: entry.id, doc: entry.doc, checkType: entry.checkType, site: entry.site }, result);
  });
}

function printReport(label, results, bundle) {
  console.log('\n' + '='.repeat(100));
  console.log('RECONCILIATION GATE -- ' + label);
  console.log('='.repeat(100));
  console.log('Audit project ' + bundle.auditProjId + ' (rule: most equipment); energy report project ' + bundle.energyProjId + ' (rule: most Utility Data buildings)');
  console.log('-'.repeat(100));
  let anyFail = false;
  results.forEach((r) => {
    const status = r.pass ? 'PASS' : 'FAIL';
    if (!r.pass) anyFail = true;
    console.log('[' + status + '] (' + r.checkType + ') ' + r.id + '  --  ' + r.doc);
    console.log('        site: ' + r.site);
    console.log('        compared: ' + (r.compared || '(nothing recorded)'));
    if (!r.pass) {
      console.log('        expected: ' + JSON.stringify(r.expected));
      console.log('        actual:   ' + JSON.stringify(r.actual));
    }
  });
  console.log('-'.repeat(100));

  console.log('='.repeat(100) + '\n');
  return !anyFail;
}

// ── Project choice (2026-12-05): by rule from the data, never by client name ─────────────────
// Audit checks use the project with the most audited equipment (collectASHRAE36Data not null).
// Energy report checks use the project with the most Utility Data buildings whose collectReportData
// is not null. Ties go to the lowest id. No eligible project returns null and the check FAILS.
async function pickProjects(page) {
  return page.evaluate((forcedProj) => {
    const projects = DB.get('en_projects', []);
    const best = (scoreOf) => {
      let pick = null;
      projects.forEach((proj) => {
        let score = 0;
        try {
          score = scoreOf(proj.id);
        } catch (e) {
          score = 0;
        }
        if (score > 0 && (!pick || score > pick.score || (score === pick.score && String(proj.id) < String(pick.id)))) {
          pick = { id: proj.id, score };
        }
      });
      return pick && pick.id;
    };
    const forced = forcedProj ? projects.filter((proj) => String(proj.id) === String(forcedProj))[0] : null;
    if (forcedProj && !forced) throw new Error('--proj ' + forcedProj + ' is not a project of the data');
    return {
      audit: forced ? forced.id : best((id) => {
        const data = collectASHRAE36Data(id);
        return data ? data.portfolio.totalEquip + (data.portfolio.totalLighting || 0) : 0;
      }),
      energy: best((id) => {
        const buildingCount = getUDBldgs(id).length;
        return buildingCount && collectReportData(id, null, null, 'quarterly') ? buildingCount : 0;
      }),
    };
  }, args.proj && args.proj !== true ? args.proj : null);
}

// ── Main ─────────────────────────────────────────────────────────────────────────────────────
(async () => {
  const profileDir = require('../tools/tmp-root.js').tmpPath('verify-report-reconciliation-profile-' + Date.now());
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: true,
    viewport: { width: 1600, height: 1100 },
  });
  let exitCode = 1;
  try {
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('[pageerror]', e.message));

    await page.goto(APP_URL);
    await page.waitForTimeout(800);
    try {
      await page.click('text=Got it', { timeout: 1500 });
    } catch (e) {
      /* no intro modal, fine */
    }

    // Harness trap fix: arm the navigation wait BEFORE triggering the restore (the
    // programmatic restoreData() schedules a delayed location.reload()). Await it right
    // after the call returns, THEN poll for DB-ready -- never the other order.
    // Programmatic API: Replace into the empty profile, no preview dialog, no safety copy
    // (fixture data in a fresh profile).
    const navWait = page.waitForNavigation({ waitUntil: 'load' });
    const seed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    const seeded = await page.evaluate(
      (data) => window.__siteUI.restoreData(data, { mode: 'replace', confirm: true, safetyCopy: false }),
      seed,
    );
    console.log('Seed result: ' + JSON.stringify(seeded));
    await navWait;

    let ready = false;
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(400);
      const info = await page.evaluate(() => ({
        dbReady: typeof DB !== 'undefined' && DB.isReady(),
        pending: typeof DB !== 'undefined' && DB.hasPendingWrites(),
        projects: typeof DB !== 'undefined' ? DB.get('en_projects', []).length : -1,
      }));
      if (info.dbReady && !info.pending && info.projects > 0) {
        ready = true;
        break;
      }
    }
    if (!ready) throw new Error('DB did not settle after restore within timeout');

    const picked = await pickProjects(page);
    const bundle = picked.audit ? await gatherPageData(page, picked.audit) : { errors: [], noAuditProject: true };
    bundle.auditProjId = picked.audit;
    bundle.energyProjId = picked.energy;
    const letterhead = picked.energy ? await gatherLetterheadData(page, picked.energy) : { noProject: true, errors: [] };
    bundle.letterhead = letterhead;
    // Source-to-report checks (2026-12-15): one more in-page run on the same audit project.
    bundle.reconcile = picked.audit ? await page.evaluate(reconcileInPage, { projId: picked.audit, render: true }) : null;
    const harnessErrors = (bundle.errors || []).concat(letterhead.errors || []);
    if (harnessErrors.length) {
      console.error('HARNESS ERROR(S) inside page.evaluate:');
      harnessErrors.forEach((e) => console.error(e));
      exitCode = 1;
    } else {
      const results = runRegistry(bundle);
      const clean = printReport(LABEL, results, bundle);
      exitCode = clean ? 0 : 1;
    }
  } catch (e) {
    console.error('SCRIPT ERROR:', (e && e.stack) || e);
    exitCode = 1;
  } finally {
    await context.close();
    require('../tools/tmp-root.js').rmTmp(profileDir);
  }
  process.exit(exitCode);
})();
