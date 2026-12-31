/* ══════════════════════════════════════════════════════
         UTILITY DATA TOOL
         Data model (2026-09-24, Customer/Multi-Project):
         utilityData = {
           [customerId]: {
             buildings: [
               { id, name, addr, sqft, meters: [
                 { id, commodity, provider, account, meter, maddr, inclusive,
                   bills: [ { id, start, end, days, ...commodity fields } ]
                 }
               ]}
             ]
           }
         }
         Buildings/meters/bills are keyed by CUSTOMER (en_customers), not by
         project. A project (en_projects) has project.customerId (FK) and
         project.scope = { buildingIds: [...], meterExcludeIds: [...] } —
         which of the customer's buildings/meters this one project picked.
         meter.baselineInclude no longer exists — see isBaselineExcluded().
         ONE ACCESSOR MODULE: every read/write of buildings/meters/bills
         outside this file MUST go through getUDBldgs/getUDBldg/getUDMeter/
         getCustomerBuildings/getUDBldgByCustomer/getProjectsForBuilding/
         addUDBldg/unscopeBuilding/isBaselineExcluded/setBaselineExcluded —
         never utilityData[...]/getUDProj(...).buildings/raw en_utility_
         storage directly. Enforced by tools/gate-utility-data-single-accessor.js.
      ══════════════════════════════════════════════════════ */

let utilityData = {};
let udSelProjId = null;
let udSelBldgId = null;
let udSelMeterId = null; // for bill modal
let udBillEditId = null;
let _meterInclusive = true;
const _openMeterIds = new Set(); // tracks which meter cards are expanded
let _vcmActive = false; // Value Correction Mode toggle state (Update a3a423eb)
let _vcmKeyHandler = null; // module-level ref so Cancel/Save can remove it

// Phase 0.1 (2026-07-19): pid -> last-written serialized JSON snapshot, used by
// saveUtilityData() to skip re-writing projects whose data hasn't changed since
// the last save. Seeded from disk in loadUtilityData() so the very first save
// after page load is already dirty-only. A pid with no entry here is always
// treated as dirty (new project — must never be stranded unwritten).
let _lastSavedSnapshot = {};

// Cross-project write fix (2026-08-05): saveUtilityData() used to iterate every
// loaded project on every call. `utilityData` is one shared in-memory object
// holding ALL projects (loadUtilityData() eagerly loads every project up
// front), so a single-project edit swept the whole map — the Phase 0.1
// snapshot compare above was meant to filter that down to "changed" projects
// only, but transient render-time cache field churn on OTHER projects
// (portfolio/summary views calling getMeterSavings()/getNormRows(), which
// stamp m._savingsCache/_reg/etc.) could still produce a real (if content-
// equivalent) write to an unrelated project's en_utility_<pid> key on a
// shared backend. Fixed at the source: saveUtilityData() now takes an
// explicit target pid (or array of pids) and, by default, scopes to
// `udSelProjId` — the project actually being edited — never the full map.
// Reserved for the handful of legitimate multi-project batch callers
// (repairs at page load, multi-account PDF/CSV imports spanning several
// projects in one user action) that must intentionally still be allowed to
// write more than one project's key in a single call.
const SAVE_ALL_PROJECTS = Symbol('saveAllProjects');

// d2fe8e5e: tracks the most recently rendered Bills pane so the debounced
// window resize listener below can re-run column layout in-place (no
// reload) instead of leaving stale column widths/sticky offsets after the
// window shrinks. Guarded so the listener is registered exactly once
// across the module's lifetime, never once-per-render.
let _lastBillsRenderCtx = null;
let _billsResizeTimer = null;
if (!window._billsResizeListenerAdded) {
  window._billsResizeListenerAdded = true;
  window.addEventListener('resize', () => {
    clearTimeout(_billsResizeTimer);
    _billsResizeTimer = setTimeout(() => {
      if (_lastBillsRenderCtx && document.body.contains(_lastBillsRenderCtx.pane)) {
        _recomputeBillsColLayout(_lastBillsRenderCtx.pane, _lastBillsRenderCtx.m, _lastBillsRenderCtx.cols);
      }
    }, 200);
  });
}

// Backend mode on the sync host (signed in, server on). The GitHub site and a signed-out page are
// never in it: they run the code exactly as before 2026-10-21 (no waiting for a pull). The ONE test for "the new sync-safety behavior applies".
function _backendOn() {
  return typeof window !== 'undefined' && !!window.CH_AUTH && window.CH_AUTH.backendMode() === 'on';
}
// May this page generate migration, heal and backfill writes now? In backend mode only after a full pull
// of the server data for this sign-in (DB.hasFullPull, app/db.js): before that the cache can be empty or
// partial and any value built from it must not reach the server. Everywhere else: always.
function _loadWritesAllowed() {
  return !_backendOn() || (typeof DB !== 'undefined' && typeof DB.hasFullPull === 'function' && DB.hasFullPull());
}

// ── duplicate check begin ──────────────────────────────────────────────
// Read-only duplicate check. Runs ONLY from saveUtilityData, and ONLY for
// meters whose bill count grew since the last seed/save (a PDF/OCR save, CSV
// import, manual add). It never runs on load, and never merges, deletes or
// saves anything. It reports with one console.info line.
//  Duplicate BILL (same meter): same period start+end AND same total AND same
//    usage, or the same source PDF (pdfKey) AND page. Matching dates alone is
//    not a duplicate; two different bills can share a period.
//  Duplicate METER (same building): same non-blank meter number + commodity,
//    or same account + same service address + same rate. Account + commodity
//    alone is never enough. Blank values never match each other.
let _meterBillCounts = null; // null until seeded at end of load: saves during load never run the check
const _dupNorm = (s) => (s == null ? '' : String(s)).replace(/[\s\-]/g, '').toLowerCase();
// 775f3d5f: cost and usage are saved as numbers now, older rows hold text ("306.50", "1,200.50").
// Compare them through the shared parseBillNumber so both forms give one key.
const _dupNum = (v) => {
  const n = parseBillNumber(v);
  return n === null ? _dupNorm(v) : String(n);
};
function _seedMeterBillCounts(data) {
  _meterBillCounts = {};
  for (const cid of Object.keys(data || {}))
    for (const b of (data[cid] && data[cid].buildings) || [])
      for (const m of b.meters || []) _meterBillCounts[m.id] = (m.bills || []).length;
}
function _meterRate(m) {
  const bills = m.bills || [];
  for (let i = bills.length - 1; i >= 0; i--) if (_dupNorm(bills[i].rateSchedule)) return _dupNorm(bills[i].rateSchedule);
  return '';
}
function _sameMeterIdentity(a, b) {
  if (_dupNorm(a.meter) && _dupNorm(a.meter) === _dupNorm(b.meter) && _dupNorm(a.commodity) === _dupNorm(b.commodity))
    return true;
  if (_dupNorm(a.meter) && _dupNorm(b.meter)) return false; // both numbers present and different
  const acct = _dupNorm(a.account),
    addr = _dupNorm(a.maddr),
    rate = _meterRate(a);
  return !!(acct && addr && rate && acct === _dupNorm(b.account) && addr === _dupNorm(b.maddr) && rate === _meterRate(b));
}
function _dupBillKeys(bl) {
  const keys = [];
  if (bl.pdfKey && bl.pdfPageStart) keys.push('pdf|' + bl.pdfKey + '|' + bl.pdfPageStart);
  if (bl.start && bl.end && _dupNum(bl.totalCost) !== '')
    keys.push(['p', bl.start, bl.end, _dupNum(bl.totalCost), _dupNum(bl.kwh), _dupNum(bl.naturalGasTherms)].join('|'));
  return keys;
}
// Returns report lines for meters whose bill count grew in this customer's data. Updates counts.
function _collectDuplicateCandidates(cdata) {
  const lines = [];
  if (!_meterBillCounts) return lines;
  for (const bldg of (cdata && cdata.buildings) || []) {
    const meters = bldg.meters || [];
    const touched = meters.filter((m) => (m.bills || []).length > (_meterBillCounts[m.id] || 0));
    for (const m of meters) _meterBillCounts[m.id] = (m.bills || []).length;
    for (const m of touched) {
      const seen = {};
      let dupBills = 0;
      for (const bl of m.bills || []) {
        const keys = _dupBillKeys(bl);
        if (keys.some((k) => seen[k])) dupBills++;
        keys.forEach((k) => (seen[k] = true));
      }
      if (dupBills) lines.push((bldg.name || bldg.id) + ' meter ' + m.id + ': ' + dupBills + ' possible duplicate bill(s)');
      for (const o of meters) {
        if (o === m || (touched.includes(o) && meters.indexOf(o) < meters.indexOf(m))) continue;
        if (_sameMeterIdentity(m, o)) lines.push((bldg.name || bldg.id) + ' meters ' + m.id + ' + ' + o.id + ': possible duplicate meter');
      }
    }
  }
  return lines;
}
// ── duplicate check end ────────────────────────────────────────────────

// True after a load that skipped its write-producing steps (no full pull yet in backend mode).
let _loadWritesDeferred = false;
if (typeof window !== 'undefined' && window.addEventListener) {
  // The full pull finished: run the whole load again, this time with its migrations, heals and backfills.
  window.addEventListener('dbFullPull', function () {
    if (!_loadWritesDeferred) return;
    _loadWritesDeferred = false;
    loadUtilityData();
  });
}
function loadUtilityData(readOnly) {
  _meterBillCounts = null;
  if (readOnly || !_loadWritesAllowed()) {
    // readOnly (a remote refresh): read the blobs as they are, keep the current objects, write nothing.
    // Backend mode, no full pull yet (offline start from a cache): the same read; the dbFullPull listener
    // above repeats the load with all its write steps.
    if (!readOnly) _loadWritesDeferred = true;
    const fresh = {};
    sget('en_customers', []).forEach(function (c) {
      const d = sget('en_utility_' + c.id, null);
      if (d) fresh[c.id] = d;
    });
    if (readOnly) {
      utilityData = chReconcile(utilityData, fresh);
    } else {
      utilityData = {};
      Object.assign(utilityData, fresh);
    }
    Object.keys(fresh).forEach(function (id) {
      _lastSavedSnapshot[id] = JSON.stringify(fresh[id]);
    });
    return;
  }
  utilityData = {};
  // Load each CUSTOMER's blob from its own key (renamed from per-project — buildings/
  // meters/bills are now shared across every project under the same customer).
  sget('en_customers', []).forEach(function (c) {
    const d = sget('en_utility_' + c.id, null);
    if (d) {
      utilityData[c.id] = d;
      // Seed the dirty-check snapshot from the on-disk value (Phase 0.1) so
      // the first saveUtilityData() call after load doesn't rewrite every customer.
      _lastSavedSnapshot[c.id] = JSON.stringify(d);
    }
  });
  // Heal meters whose commodity got blanked by the mm-commodity dropdown bug
  // (2026-09-14, fix/meter-commodity-sewer-stormwater — see dashboardlogic.md).
  // Self-deactivating: only touches meters with commodity blank/missing, so
  // once healed there are no blanks left and this is a permanent no-op —
  // no version flag needed. Fills only when the meter's own bill rows
  // unanimously agree on exactly one non-blank, non-'Unknown' commodity;
  // never touches a meter that already has a commodity.
  let _commodityHealed = 0;
  for (const pid of Object.keys(utilityData)) {
    const ud = utilityData[pid];
    for (const b of ud.buildings || []) {
      for (const mt of b.meters || []) {
        if (mt.commodity) continue; // never overwrite an existing value
        const bills = mt.bills || [];
        if (!bills.length) continue; // no evidence -> leave blank
        const vals = new Set(bills.map((bl) => bl.commodity || ''));
        if (vals.size !== 1) continue; // disagreement -> leave blank
        const only = [...vals][0];
        if (!only || only === 'Unknown') continue; // no guessing
        mt.commodity = only;
        _commodityHealed++;
      }
    }
  }
  if (_commodityHealed > 0) {
    saveUtilityData(SAVE_ALL_PROJECTS, 'a repair at page load: a blank meter commodity filled from its bills'); // heal touches multiple projects' meters
    console.log('[commodity heal] Restored commodity on ' + _commodityHealed + ' meter(s) from bill row evidence');
  }
  // Read-chain correction (2026-10-14): repair start/end reads the PDF reader misread, by the one rule
  // correctMeterReadChain (computations/bill-flags.js). Self-deactivating: a repaired bill matches its chain, so a
  // second load changes nothing. The original value stays on the bill in _auto_corrected_<field>.
  let _readChainFixed = 0;
  for (const pid of Object.keys(utilityData)) {
    for (const b of utilityData[pid].buildings || []) {
      for (const mt of b.meters || []) _readChainFixed += correctMeterReadChain(mt);
    }
  }
  if (_readChainFixed > 0) {
    saveUtilityData(SAVE_ALL_PROJECTS, 'a repair at page load: meter reads corrected by the read chain'); // only customers whose bills changed are rewritten (dirty check)
    console.log('[read-chain correction] Repaired the meter reads of ' + _readChainFixed + ' bill(s)');
  }
  // Stored-bill repair from the bill's own PDF page (app/auto-repair.js, 2026-10-15). Never inline: it starts after the
  // page has painted, reads one PDF at a time and saves after each one.
  if (typeof scheduleAutoRepair === 'function') scheduleAutoRepair();
  // (2026-10-05 duplicate-bill-fields audit step 5: the three one-time rate backfills that used to
  // run here — en_utility_rates_backfilled_v2, en_utility_gas_mmbtu_rate_fixed_v1/v2 — are gone.
  // Rates are not stored any more; getStoredRate / getStoredKwRate compute them on every read.)
  // Facilities kW backfill + facKWCost sync (2026-09-23, Facilities kW single-source fix,
  // cold-review Q3; re-armed 2026-09-25 — see below): repair Electric bills whose facKW is
  // null/missing and/or whose Facilities kW Cost sits under only ONE of
  // facilitiesCharge/facKWCost. Same backfillFacilitiesKW() core the CSV import path uses
  // (app/csv-import.js) — never invents a number (see that function's fill order) and never
  // overwrites a value that is already present on either field, so a bill another user
  // already fixed on the shared Supabase backend is left untouched; saveUtilityData()'s own
  // per-project dirty check (see its comment above) means a project this pass didn't
  // actually change is never rewritten, so this migration cannot sync a stale value back up
  // over a good one.
  // 2026-09-25: removed the former one-shot `en_utility_facKW_backfilled_v1` DB gate. That
  // gate permanently marked this migration "done" the first time any Electric bills existed,
  // regardless of whether every bill actually got filled. When the fill algorithm below was
  // corrected (charge/known-rate first, 12-month rolling peak second — replacing an
  // old rolling-peak-only pass that could not fill a bill until its meter had a full trailing
  // year of history), any browser whose gate had already latched under the old algorithm
  // never got to run the corrected one (Client B Spring Middle: 12 of 13 bills stuck blank
  // — see 2026-09-25-facilities-kw-rearm/2026-09-25-dashboardlogic-entry.md). Because
  // backfillFacilitiesKW() never overwrites a real value (see its own "never overwrite"
  // check) and saveUtilityData() only writes a project whose serialized content actually
  // changed, running this pass unconditionally on every load is exactly as safe as the old
  // gated version and self-heals if the algorithm is ever corrected again.
  {
    let facKWFilled = 0;
    for (const pid of Object.keys(utilityData)) {
      const ud = utilityData[pid];
      for (const b of ud.buildings || []) {
        for (const mt of b.meters || []) {
          if (mt.commodity !== 'Electric' || !mt.bills || !mt.bills.length) continue;
          // (The facKWCost <-> facilitiesCharge copy sync that used to run here is gone, 2026-10-05
          // audit step 7: facilitiesCharge is the one written name, getBillFacKWCost reads both.)
          // facKW backfill — same fill order as CSV import (charge/known-rate, then a full
          // 12-month rolling peak, then leave blank + flag). typeof-guarded: this file loads
          // before app/csv-import.js in script order, but loadUtilityData() only runs after
          // every page script has parsed, so backfillFacilitiesKW is always defined by call time.
          if (typeof backfillFacilitiesKW === 'function') {
            facKWFilled += backfillFacilitiesKW(mt.bills);
          }
        }
      }
    }
    if (facKWFilled > 0) {
      saveUtilityData(SAVE_ALL_PROJECTS, 'a repair at page load: Facilities kW filled on bills'); // touches every loaded project; dirty-checked per project
      console.log('[Facilities kW backfill] Filled facKW on ' + facKWFilled + ' bill(s)');
    }
  }
  // Duplicate check does NOT run on load; only seed the bill counts it compares against.
  _seedMeterBillCounts(utilityData);
  // Auto-inherit baselines: any meter with bills but no baseline gets
  // the majority baseline from same-commodity meters in the same project
  for (const pid of Object.keys(utilityData)) {
    const _inheritedN = _inheritBaselinesForProject(pid);
    // Trust indicator: surface the silent auto-inherit so it's not a surprise.
    // saveBaseline() already toasts its own inherit count when the user clicks
    // Save Baseline — this is the ONLY place the automatic on-load inherit
    // (guarded so it can never re-fire for a meter that already has any
    // baseline, see _inheritBaselinesForProject) gets reported to the user.
    if (_inheritedN > 0 && typeof showToast === 'function') {
      const _names = _lastInheritDetails
        .slice(0, 3)
        .map((d) => d.meterName + (d.sourceMeterName ? ' (from ' + d.sourceMeterName + ')' : ''))
        .join(', ');
      const _more = _lastInheritDetails.length > 3 ? ' +' + (_lastInheritDetails.length - 3) + ' more' : '';
      showToast(
        'Baseline range auto-copied for ' +
          _inheritedN +
          ' meter' +
          (_inheritedN !== 1 ? 's' : '') +
          ': ' +
          _names +
          _more +
          ' — not frozen; Save Baseline to lock it.',
      );
    }
  }
  // Contract baseline freeze (computations/savings.js freezeContractBaselines): every meter of a contracted project
  // gets its baseline stored once; bill edits never move it. Saved only when something was written.
  if (typeof freezeContractBaselines === 'function' && freezeContractBaselines() > 0)
    saveUtilityData(SAVE_ALL_PROJECTS, 'a repair at page load: contract baseline stored');
  // Self-heal (app/bill-analysis.js _pdfBillsSelfHealMissingKeys): repair any
  // en_pdf_bills record left with hasPDF:true but no pdfKey by the
  // confirmMultiBuildingSave review-diversion bug — utilityData is fully
  // populated above so sibling lookup has everything it needs. Fire-and-forget
  // (never blocks page load); window._pdfBillsSelfHealPromise is exposed so
  // tests/tools can await completion before reading en_pdf_bills back.
  if (typeof _pdfBillsSelfHealMissingKeys === 'function') {
    window._pdfBillsSelfHealPromise = _pdfBillsSelfHealMissingKeys().catch((e) => {
      console.warn('[pdfBillsSelfHeal] self-heal pass failed:', e);
    });
  }
  // Estimate missing period (feat/estimate-missing-period, 2026-09-25): drop any estimated bill
  // whose period is now also covered by a real bill (see _replaceEstimatesWithRealBills, app/csv-import.js).
  if (typeof _replaceEstimatesWithRealBills === 'function') _replaceEstimatesWithRealBills();
  // Monthly weather refresh (computations/weather-refresh.js). Every page load, whatever the sign-in state.
  if (typeof wddRefreshAllProjectsWeather === 'function') wddRefreshAllProjectsWeather();
}

function saveUtilityData(pid, why) {
  // Write each project to its own localStorage key — but only projects whose
  // serialized content actually changed since the last save (Phase 0.1,
  // 2026-07-19: this used to unconditionally rewrite EVERY loaded project on
  // EVERY call; under per-key CAS that manufactures spurious 409 conflicts
  // the moment two users are on). Dirty detection is a snapshot/hash compare
  // done entirely inside this function.
  //
  // Cross-project write fix (2026-08-05): even with the dirty check above,
  // sweeping every loaded project on every call left a structural hole — any
  // in-memory cache churn on an untouched project could still trigger a real
  // (if content-equivalent) write to that project's key. saveUtilityData()
  // now scopes to an explicit target:
  //   saveUtilityData()               -> only the active project (udSelProjId)
  //   saveUtilityData(pid)             -> only that one project
  //   saveUtilityData([pid1, pid2])    -> only those specific projects
  //   saveUtilityData(pid, why) -> `why` is a label for the Sync status panel when the save has no person behind it (a repair at page load): see DB.set.
  //   saveUtilityData(SAVE_ALL_PROJECTS) -> every loaded project (repairs at page load only). A record that a read made
  //     in memory (getUDProj of an unknown id) and that holds no building is not written.
  // Customer/Multi-Project: utilityData is now keyed by customerId, not projId — this
  // resolves every project-id-shaped argument (the ~100 existing call sites across the
  // app all still pass a project id, unchanged) to its customer id before touching
  // utilityData[...]. Already-a-customerId arguments (new code) pass through unchanged
  // via _resolveCustomerId's fallback.
  const targetCids =
    pid === SAVE_ALL_PROJECTS
      ? Object.keys(utilityData).filter((c) => _lastSavedSnapshot[c] || (utilityData[c].buildings || []).length) // already customer ids
      : Array.isArray(pid)
        ? pid.map(_resolveCustomerId).filter((c) => c != null && utilityData[c])
        : [_resolveCustomerId(pid != null ? pid : udSelProjId)].filter((c) => c != null && utilityData[c]);
  const _dupLines = [];
  targetCids.forEach(function (pid) {
    _dupLines.push(..._collectDuplicateCandidates(utilityData[pid]));
    // Strip transient, runtime-only computed fields before persisting so a stale cache can never
    // be written to disk again (bcbc84e0). These are rebuilt on next render by getMeterSavings()/
    // getNormRows() — safe to delete from the live in-memory objects.
    (utilityData[pid].buildings || []).forEach(function (b) {
      (b.meters || []).forEach(function (m) {
        DB.DERIVED_METER_FIELDS.forEach(function (f) {
          delete m[f];
        });
      });
    });
    const _serialized = JSON.stringify(utilityData[pid]);
    // No snapshot entry (new project) OR content changed — write it. Otherwise skip.
    if (_lastSavedSnapshot[pid] === _serialized) return;
    sset(_utilityStorageKey(pid), utilityData[pid], undefined, why);
    _lastSavedSnapshot[pid] = _serialized;
  });
  if (_dupLines.length) console.info('[duplicate check] ' + _dupLines.join('; ') + ' (nothing merged or deleted)');
  _refreshBldgPerfIfVisible();
  udScheduleBadgeRefresh();
}

function _inheritBaselinesForProject(projId) {
  const bldgs = getUDBldgs(projId);
  const allBaselines = [];
  bldgs.forEach((b) =>
    (b.meters || []).forEach((m) => {
      if (m.baseline && m.baseline.months && m.baseline.months.length > 0)
        allBaselines.push({
          commodity: m.commodity,
          months: m.baseline.months,
          meterName: meterLabel(m),
        });
    }),
  );
  if (!allBaselines.length) return 0;
  let count = 0;
  // Trust-indicator toast (display-only): stash which meters were auto-inherited
  // and from which sibling so the caller (loadUtilityData) can surface a
  // non-blocking notice. Reset on every call — does NOT change what gets
  // written to m.baseline below.
  const inheritedDetails = [];
  bldgs.forEach((b) =>
    (b.meters || []).forEach((m) => {
      if (m.baseline && m.baseline.months && m.baseline.months.length > 0) return;
      if (!m.bills || !m.bills.length) return;
      const sameCommodity = allBaselines.filter((c) => c.commodity === m.commodity);
      const pool = sameCommodity.length ? sameCommodity : allBaselines;
      const counts = {};
      pool.forEach((c) => {
        const key = c.months.slice().sort().join(',');
        counts[key] = counts[key] || { months: c.months, n: 0, sourceMeterName: c.meterName };
        counts[key].n++;
      });
      const best = Object.values(counts).sort((a, b) => b.n - a.n)[0];
      if (best) {
        m.baseline = { months: [...best.months], reg: null };
        count++;
        inheritedDetails.push({ meterName: meterLabel(m), sourceMeterName: best.sourceMeterName });
      }
    }),
  );
  if (count > 0) saveUtilityData(projId); // scope to the project this inherit ran for, not the active tab
  _lastInheritDetails = inheritedDetails;
  return count;
}
// Module-level scratch used only to pass display detail out of
// _inheritBaselinesForProject() to its auto-load caller for the toast below —
// saveBaseline()'s own call to this function does not read it (it already
// shows its own inherited-count toast).
let _lastInheritDetails = [];

// ── Trust indicator: frozen vs live baseline (display-only) ────────────────
// A meter's baseline is "frozen" iff m.baseline.reg holds valid coefficients
// for the meter's commodity. This mirrors the EXACT validity check
// getNormRows() uses to decide whether to use the frozen regression instead
// of a live one (computations/normalization.js, "frozenRegValid", ~line 617).
// Kept as one shared helper so the Baseline-tab pill, the meter-chip badge,
// and the building header badge can never disagree with each other.
// Read-only — never call this to decide what gets written to m.baseline.
function isBaselineFrozen(m) {
  const reg = m && m.baseline ? m.baseline.reg : null;
  if (!reg) return false;
  const isElecMeter = m.commodity === 'Electric';
  return !!((isElecMeter && reg.cdd) || (!isElecMeter && reg.hdd));
}

// P0 35105124(a): the binary frozen/not-frozen check above collapses two very
// different "not frozen" causes into one look, which is what made Client A's
// badges look like a bug when they were actually truthfully reporting two
// distinct, legitimate conditions (see docs/dashboardlogic.md entry for this
// fix, and investigation.md for the reproduction). Classifies a meter's
// baseline into one of four trust states, read-only, built entirely on top of
// isBaselineFrozen() so it can never disagree with it:
//   'frozen'     — isBaselineFrozen() true: valid HDD/CDD coefficients saved.
//   'no-weather' — a regression WAS computed (m.baseline.reg is a real object
//                  from computeMeterRegression(), which per computations/
//                  regression.js:191 always returns {hdd,cdd,dual} and never
//                  bare null) but it has null hdd/cdd/dual sub-fields because
//                  no usable weather data existed at compute time. Fixable by
//                  uploading weather for the building's ZIP and re-saving.
//   'inherited'  — no regression was ever computed for this meter: m.baseline
//                  .reg is the bare literal `null`. This is the fingerprint
//                  _inheritBaselinesForProject() writes (:371-414) when it
//                  silently copies a sibling meter's date range on page load,
//                  but it is also written by two bulk-apply branches in
//                  saveBaselineToAllProjectMeters() (~:6266, ~:6279 — "no
//                  bills yet" / "not enough matching months") which set
//                  `start` while leaving `reg: null` literally. Classifying
//                  on `reg` alone (not `start`) keeps all reg===null writers
//                  in the same bucket instead of misreading the bulk-apply
//                  cases as "no-weather", which would tell the user to
//                  upload weather data for a problem weather can't fix (see
//                  stages/35105124/review.md checklist item 1). Fixable by
//                  opening this meter's own Baseline tab and clicking Save
//                  Baseline for the first time (or ensuring enough
//                  overlapping bill months exist for the bulk-apply case).
//   'none'       — no baseline object at all (or an empty one).
function getBaselineTrustState(m) {
  const bl = m && m.baseline;
  if (!bl || !bl.months || !bl.months.length) return 'none';
  if (isBaselineFrozen(m)) return 'frozen';
  if (bl.reg == null) return 'inherited';
  return 'no-weather';
}

/* ══════════════════════════════════════════════════════
               UTILITY DATA AUDIT LOG
               Every change to saved bill data runs through logUtilityAudit so the
               History modal can surface WHO changed WHAT and WHEN. Stored in its
               own localStorage key so the entry list doesn't bloat the project
               records. Hard cap at 500 entries: the oldest note of the automatic
               PDF check is dropped first, then the oldest entry.
            ══════════════════════════════════════════════════════ */
const AUDIT_LOG_KEY = 'en_utility_audit_log';
const AUDIT_LOG_MAX = 500;

// The automatic PDF check (app/auto-repair.js) runs in the browser of every user and finds the same thing again: its note is
// written once. An entry of a value that it changed (pdf_reread) is always written.
function _auditNoteIsKnown(log, entry) {
  if (entry.source !== 'auto-repair' || entry.action === 'pdf_reread') return false;
  const fact = SyncClassification.auditEntryFact(entry);
  return log.some(
    (old) => old.action === entry.action && old.meterId === entry.meterId && old.period === entry.period && SyncClassification.auditEntryFact(old) === fact,
  );
}
// A full log: the notes of the automatic check leave first, so the entries of the users stay as long as possible.
function _auditCutToLimit(log) {
  while (log.length > AUDIT_LOG_MAX) {
    const oldestNote = log.map((entry) => entry.action).lastIndexOf('pdf_reread_held');
    log.splice(oldestNote > 0 ? oldestNote : log.length - 1, 1);
  }
}

function logUtilityAudit(entry) {
  try {
    const log = sget(AUDIT_LOG_KEY, []) || [];
    const full = {
      ts: new Date().toISOString(),
      action: entry.action || 'unknown',
      projId: entry.projId || null,
      projName: entry.projName || '',
      bldgId: entry.bldgId || null,
      bldgName: entry.bldgName || '',
      meterId: entry.meterId || null,
      meterLabel: entry.meterLabel || '',
      period: entry.period || '',
      source: entry.source || 'manual',
      changedBy: entry.source === 'auto-repair' ? 'Automatic check' : currentUserName(),
      changes: entry.changes || null,
      note: entry.note || '',
    };
    if (!_auditNoteIsKnown(log, full)) {
      log.unshift(full);
      _auditCutToLimit(log);
      sset(AUDIT_LOG_KEY, log);
    }
  } catch (e) {
    console.warn('audit log write failed', e);
  }
}

function _auditCtxFromIds(projId, bldgId, meterId) {
  const p = projects.find((x) => x.id === projId);
  const b = getUDBldg(projId, bldgId);
  const m = b?.meters?.find((mm) => mm.id === meterId);
  return {
    projId,
    projName: p?.name || '',
    bldgId,
    bldgName: b?.name || '',
    meterId,
    meterLabel: m ? meterLabel(m) : '',
  };
}

function _auditPeriodLabel(row) {
  if (!row) return '';
  if (row.start && row.end) return row.start + ' to ' + row.end;
  if (row.BillingPeriodStart && row.BillingPeriodEnd) return row.BillingPeriodStart + ' to ' + row.BillingPeriodEnd;
  return '';
}

/* ── VALUE CORRECTION MODE (Update a3a423eb) ──
   Toggle a per-session flag that turns the bills table into an edit surface.
   When active, clicking any numeric cell opens a popover to enter a
   corrected value with an optional reason note. The original value is
   preserved on row._userCorrected[field] for audit trail. */
function toggleValueCorrectionMode() {
  _vcmActive = !_vcmActive;
  var btn = document.getElementById('vcm-toggle');
  if (btn) btn.classList.toggle('active', _vcmActive);
  var tbl = document.getElementById('billsBodyTbl');
  if (tbl) tbl.classList.toggle('vcm-active', _vcmActive);
}
window.toggleValueCorrectionMode = toggleValueCorrectionMode;

function showVCMPopover(td) {
  // Remove any stale keydown handler from a previous open popover
  if (_vcmKeyHandler) {
    document.removeEventListener('keydown', _vcmKeyHandler);
    _vcmKeyHandler = null;
  }
  var existing = document.getElementById('vcm-popover');
  if (existing) existing.remove();
  var field = td.dataset.vcmField;
  var rowId = td.dataset.vcmRowid;
  var mid = td.dataset.vcmMid;
  // Strip display formatting to get a raw number for the input default value
  var currentText = td.textContent.trim();
  var currentVal = currentText.replace(/[$,%\s★]/g, '').replace(/,/g, '') || '';
  var pop = document.createElement('div');
  pop.id = 'vcm-popover';
  pop.innerHTML =
    '<div class="vcm-pop-title">Correct Value</div>' +
    '<div class="vcm-pop-current">Current: ' +
    currentText +
    '</div>' +
    '<input id="vcm-input" type="number" step="any" placeholder="Corrected value" value="' +
    currentVal +
    '">' +
    '<input id="vcm-note" type="text" placeholder="Reason (optional)">' +
    '<div class="vcm-pop-btns">' +
    '<button onclick="_vcmCancelPopover()">Cancel</button>' +
    '<button onclick="submitValueCorrection(\'' +
    mid +
    "','" +
    rowId +
    "','" +
    field +
    "'," +
    "parseFloat(document.getElementById('vcm-input').value)," +
    "document.getElementById('vcm-note').value)\">Save</button>" +
    '</div>';
  var rect = td.getBoundingClientRect();
  pop.style.top = rect.bottom + window.scrollY + 4 + 'px';
  pop.style.left = rect.left + window.scrollX + 'px';
  document.body.appendChild(pop);
  var inp = document.getElementById('vcm-input');
  if (inp) inp.focus();
  // Close on Escape — store in module-level var so Cancel/Save can remove it
  _vcmKeyHandler = function (e) {
    if (e.key === 'Escape') {
      _vcmCancelPopover();
    }
  };
  document.addEventListener('keydown', _vcmKeyHandler);
}
window.showVCMPopover = showVCMPopover;

// Shared cancel helper — removes the keydown listener and the popover DOM node.
// Called by Cancel button (inline onclick) and Escape handler.
function _vcmCancelPopover() {
  if (_vcmKeyHandler) {
    document.removeEventListener('keydown', _vcmKeyHandler);
    _vcmKeyHandler = null;
  }
  var p = document.getElementById('vcm-popover');
  if (p) p.remove();
}
window._vcmCancelPopover = _vcmCancelPopover;

function _auditDiffBillFields(before, after) {
  if (!before || !after) return null;
  const diffs = [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const k of keys) {
    if (k.startsWith('_') || k === 'id') continue;
    const bv = before[k];
    const av = after[k];
    if (String(bv ?? '') !== String(av ?? '')) {
      diffs.push({ field: k, from: bv, to: av });
    }
  }
  return diffs.length ? diffs : null;
}

// The "Details" of one entry of the Utility Data History, in words: the field labels and number formats of the bill windows (_billHistoryLabel,
// _billHistoryFormat in app/csv-import.js). changes = [{ field, from, to }], [{ field, stored, read, reason }] (a second reading of the PDF whose value
// was not used), or { field: { from, to } } (a second reading that filled the row). An entry that only lists bills shows its note.
const _AUDIT_PDF_LINK_FIELD = /^(?:hasPDF|fromPDF|pdfKey|pdfBillId|pdfPageStart|pdfPageEnd)$/;
function _auditDetailsText(entry) {
  const commodity = String(entry.meterLabel || '').split(' ')[0];
  const shown = (field, value) => (value === null || value === undefined || value === '' ? '—' : _billHistoryFormat(commodity, field, value));
  const changes = Array.isArray(entry.changes)
    ? entry.changes
    : Object.entries(entry.changes || {}).map(([field, change]) => Object.assign({ field }, change));
  const parts = [];
  let pdfLinkChanged = false;
  changes.forEach((change) => {
    if (!change || !change.field) return;
    if (_AUDIT_PDF_LINK_FIELD.test(change.field)) {
      pdfLinkChanged = true;
      return;
    }
    const label = _billHistoryLabel(commodity, change.field);
    if ('stored' in change || 'read' in change) {
      parts.push(label + ': kept ' + shown(change.field, change.stored) + ', the PDF reading gave ' + shown(change.field, change.read) + (change.reason ? ' (' + change.reason + ')' : ''));
    } else {
      parts.push(label + ': ' + shown(change.field, change.from) + ' → ' + shown(change.field, change.to));
    }
  });
  if (pdfLinkChanged) parts.push('Link to the PDF changed');
  return parts.length ? parts.join('; ') : String(entry.note || '').replace(/^totalCost=/, 'Total cost $');
}

function openAuditLogModal() {
  const log = sget(AUDIT_LOG_KEY, []) || [];
  const body = document.getElementById('auditLogBody');
  if (!log.length) {
    body.innerHTML =
      '<div style="text-align:center;color:var(--text3);padding:40px">No history entries yet. Changes to billing data will appear here.</div>';
  } else {
    const actionLabels = {
      add: '➕ Added',
      edit: '✏️ Edited',
      delete: '🗑️ Deleted',
      delete_all: '🗑️ Cleared All',
      delete_meter: '🗑️ Meter Deleted',
      extract: '📄 Extracted',
      move: '↗️ Moved',
      correction: '✏️ Corrected',
      pdf_reread: '📄 Read again',
      pdf_reread_held: '📄 Read again, value kept',
      pdf_duplicate_rows: '📄 Same page in 2 rows',
      pdf_bill_missing: '📄 Bill without a row',
    };
    const rows = log
      .map((e) => {
        const dt = new Date(e.ts);
        const timeStr =
          dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) +
          ' ' +
          dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
        const details = _auditDetailsText(e);
        return (
          '<tr>' +
          '<td style="padding:4px 8px;white-space:nowrap;color:var(--text3);font-size:11px">' +
          timeStr +
          '</td>' +
          '<td style="padding:4px 8px;white-space:nowrap;max-width:160px;overflow:hidden;text-overflow:ellipsis" title="' +
          _escHtml(e.changedBy || '') +
          '">' +
          _escHtml(e.changedBy || '—') +
          '</td>' +
          '<td style="padding:4px 8px;min-width:96px">' +
          _escHtml(actionLabels[e.action] || e.action) +
          '</td>' +
          '<td style="padding:4px 8px;min-width:96px;overflow-wrap:anywhere">' +
          _escHtml(e.projName || '') +
          '</td>' +
          '<td style="padding:4px 8px;min-width:70px;overflow-wrap:anywhere">' +
          _escHtml(e.meterLabel || '') +
          '</td>' +
          '<td style="padding:4px 8px;font-family:var(--mono);font-size:11px;min-width:104px">' +
          _escHtml(e.period || '') +
          '</td>' +
          '<td style="padding:4px 8px;font-size:11px;color:var(--text2);overflow-wrap:anywhere;min-width:220px">' +
          _escHtml(details) +
          '</td>' +
          '</tr>'
        );
      })
      .join('');
    body.innerHTML =
      '<table class="dtbl" style="width:100%;font-size:12px"><thead><tr><th>Time</th><th>Changed by</th><th>Action</th><th>Project</th><th>Meter</th><th>Period</th><th>Details</th></tr></thead><tbody>' +
      rows +
      '</tbody></table>';
  }
  document.getElementById('auditLogModal').classList.add('open');
}
function closeAuditLogModal() {
  document.getElementById('auditLogModal').classList.remove('open');
}
async function clearAuditLog() {
  if (window.CH_AUTH && !CH_AUTH.requireOwner('Clear the history')) return; // UR-D1: owners only
  if (!(await confirmAsync('Clear all history entries? This cannot be undone.'))) return;
  sset(AUDIT_LOG_KEY, []);
  openAuditLogModal();
  showToast('History cleared');
}

// Customer/Multi-Project accessor module (2026-09-24). These are the ONLY functions
// allowed to touch utilityData[...] directly outside a one-time migration -- enforced by
// tools/gate-utility-data-single-accessor.js. `pid` below always means a PROJECT id;
// `customerId` always means an en_customers id.

// The storage key of one customer's utility data (buildings, meters, bills): en_utility_<customerId>. The page that shows a bill's
// change history needs the same key (kv_changes is keyed by it).
function _utilityStorageKey(customerId) {
  return 'en_utility_' + customerId;
}

// Resolves a project id to its customer id. Also tolerant of already being handed a
// customer id (no matching project found) -- several call sites (saveUtilityData,
// getUDProj itself) are reused by both old project-id callers and new customer-id-aware
// code, so this keeps every existing call site working with zero edits.
function _resolveCustomerId(pid) {
  if (pid == null) return pid;
  const proj = (sget('en_projects', []) || []).find((p) => String(p.id) === String(pid));
  if (proj) return proj.customerId || 'cust_' + proj.id;
  return pid; // already a customerId, or an unknown id -- auto-vivify same as before
}

// Raw, unfiltered customer blob (auto-vivifies). Internal helper -- external callers
// should use getUDBldgs/getUDBldg/getUDMeter (scope-filtered) or getCustomerBuildings
// (explicitly unfiltered, customer-keyed) instead of calling this directly.
function getUDProj(pid) {
  const cid = _resolveCustomerId(pid);
  if (cid == null) return { buildings: [] }; // no project selected: an empty record that nothing stores
  return (utilityData[cid] || (utilityData[cid] = { buildings: [] }), utilityData[cid]);
}

// THE chokepoint. Returns only the buildings THIS PROJECT has picked
// (project.scope.buildingIds). Missing/absent scope = "all buildings the customer
// has" (never zero -- legacy safety net for a record not yet through the self-heal).
// A present, explicitly empty scope.buildingIds ([]) means a brand-new project the
// user hasn't checked anything into yet, and correctly returns nothing.
function getUDBldgs(pid) {
  const proj = (sget('en_projects', []) || []).find((p) => String(p.id) === String(pid));
  const all = getUDProj(pid).buildings;
  if (!proj || !proj.scope || !Array.isArray(proj.scope.buildingIds)) return all;
  const ids = new Set(proj.scope.buildingIds);
  return all.filter((b) => ids.has(b.id));
}

// The customer's FULL building list, unfiltered by any one project's scope. The only
// production entry point for the unfiltered array -- for the picker UI, the Utility
// Data tab's customer-level management view, and the Equipment Matrix create-buildings
// bridge. Works before a project has an id (it never needed one).
function getCustomerBuildings(customerId) {
  if (customerId == null) return [];
  return (utilityData[customerId] || (utilityData[customerId] = { buildings: [] })).buildings;
}

// projectEmissionsState(projId, building): the state of the emission factors (emissionsStateCode, computations/pollution.js) from the
// building (when given), the project and the buildings of the project, in this order. '' = not known.
function projectEmissionsState(projId, building) {
  const project = (sget('en_projects', []) || []).find((p) => String(p.id) === String(projId));
  return emissionsStateCode([building, project].filter(Boolean).concat(getUDBldgs(projId)));
}

// Every project under `customerId` that has `bldgId` in its own scope.buildingIds --
// used by the 6 cross-project functions inside this file (Export modal, Bills-settings,
// Export-All-CSV) that legitimately need "once per project," and nowhere else.
function getProjectsForBuilding(customerId, bldgId) {
  return (sget('en_projects', []) || []).filter(
    (p) => p.customerId === customerId && ((p.scope && p.scope.buildingIds) || []).includes(bldgId),
  );
}

// BLOCKER C fix: walks `projectsList` once per unique CUSTOMER, not once per project.
// Calls fn(building, representativeProj, customerId) exactly once per real building the
// customer has, regardless of how many of that customer's projects are in `projectsList`.
// Replaces the naive `for (const proj of projects) { getUDProj(proj.id).buildings }`
// pattern (OCR/PDF bill-matching's cross-project candidate scans in bill-analysis.js),
// which — now that buildings are shared — found the SAME building once per sharing
// project, confusing near-tie/uniqueness checks and double-counting historical bills.
// representativeProj is whichever of the customer's projects already has the building in
// its own scope.buildingIds (so writes/UI attribution land somewhere meaningful); if no
// project has it scoped yet, falls back to the first project encountered for that
// customer (the building is a real, valid customer building — just not yet picked by
// any project — never an error, per BLOCKER A fix point 6 / BLOCKER C fix point 3).
function forEachCustomerBuilding(projectsList, fn) {
  const seen = new Set();
  (projectsList || []).forEach((proj) => {
    const cid = proj.customerId || 'cust_' + proj.id;
    if (seen.has(cid)) return;
    seen.add(cid);
    getCustomerBuildings(cid).forEach((bldg) => {
      const owners = getProjectsForBuilding(cid, bldg.id);
      fn(bldg, owners[0] || proj, cid);
    });
  });
}

// Write a building onto the customer's list (never raw-index utilityData[customerId]
// at the call site). Used by Add Building / Import Building List / the EM create-
// buildings bridge -- callers must ALSO push the new id onto the creating project's
// own scope.buildingIds (see BLOCKER A fix point 3 / Write-site fix), which this
// function does not do since it doesn't know which project is "creating."
function addUDBldg(customerId, bldg) {
  const proj = getUDProj(customerId); // tolerant: customerId already resolves as-is
  proj.buildings = proj.buildings || [];
  fillEmptyZipFromAddress(bldg);
  proj.buildings.push(bldg);
  return bldg;
}

// zipFromAddressText(text): the 5 digit ZIP at the end of an address text ("1 Main St, Town, KS 66001" or "... 66001-1234"), or ''.
// A longer run of digits is not a ZIP. The ONE reader of a ZIP out of an address text.
function zipFromAddressText(text) {
  const found = String(text == null ? '' : text).trim().match(/[^\d](\d{5})(?:-\d{4})?$/);
  return found ? found[1] : '';
}
// fillEmptyZipFromAddress(bldg): when the building has no ZIP and its address text ends in one, store it. A ZIP that is there is never
// written over. Returns true when it filled the field. Every path that makes a building or saves its address calls it
// (addUDBldg, saveBuilding); saved buildings are not changed until their next save.
function fillEmptyZipFromAddress(bldg) {
  if (!bldg || String(bldg.zip == null ? '' : bldg.zip).trim()) return false;
  const zip = zipFromAddressText(bldg.addr);
  if (!zip) return false;
  bldg.zip = zip;
  return true;
}

// Removes `bldgId` from `pid`'s OWN scope.buildingIds only ("unscope," not delete --
// the building/meters/bills stay in utilityData[customerId] untouched, so any other
// project sharing the customer is unaffected). A true destructive delete is a
// separate, explicitly-named customer-level action gated on zero remaining projects.
function unscopeBuilding(pid, bldgId) {
  const projects = sget('en_projects', []) || [];
  const proj = projects.find((p) => String(p.id) === String(pid));
  if (!proj || !proj.scope || !Array.isArray(proj.scope.buildingIds)) return;
  proj.scope.buildingIds = proj.scope.buildingIds.filter((id) => id !== bldgId);
  sset('en_projects', projects);
}

function getUDBldgByCustomer(customerId, bldgId) {
  return getCustomerBuildings(customerId).find((b) => b.id === bldgId);
}

// The ONE test for the per-customer "Unmatched Bills" bucket: it holds bills not yet matched to a building and is
// never a building of the project (LBG-2). The Dashboard count and the Building Performance table both use it.
function isUnmatchedSentinelBldg(b) {
  return !!b && b._unmatchedSentinel === true;
}

// Buildings the project counts: in scope and not excluded (every calc-commodity meter excluded via
// isBaselineExcluded() drops the building, like a maintenance-only building). Square footage is NOT a test here, so a
// first building with no sqft still counts. The Dashboard building count and sf total use this list.
// Do NOT repoint getUDBldgs() itself -- management/data-entry screens must keep showing ALL in-scope buildings.
function getIncludedBldgs(pid) {
  return getUDBldgs(pid).filter((b) => {
    if (isUnmatchedSentinelBldg(b)) return false; // the Unmatched Bills bucket is not a building (LBG-2)
    const calc = (b.meters || []).filter((m) => isCalcCommodity(pid, m.commodity));
    return !(calc.length && calc.every((m) => isBaselineExcluded(pid, m.id)));
  });
}
// The ONE building count for a project (defects D08/D12/D13/D15, 2026-11-16). listed = every building the project holds
// (what the Dashboard table lists, never the Unmatched Bills bucket); inBaseline = getIncludedBldgs, the ones the baseline
// totals count. The Dashboard header, the Projected Savings panel and the Utility page all read it; none counts on its own.
// withBaselineMeters = the listed buildings that have at least one meter counted in the baseline (a calculated commodity, not
// left out). A building with no meter yet is listed and in inBaseline (it counts for area), but it has nothing in the baseline:
// the Dashboard header says "N in baseline" with this number.
function getProjectBuildingCounts(pid) {
  return {
    listed: getUDBldgs(pid).filter((b) => !isUnmatchedSentinelBldg(b)).length,
    inBaseline: getIncludedBldgs(pid).length,
    withBaselineMeters: getUDBldgs(pid).filter(
      (b) => !isUnmatchedSentinelBldg(b) && (b.meters || []).some((m) => isCalcCommodity(pid, m.commodity) && !isBaselineExcluded(pid, m.id)),
    ).length,
  };
}
// getBuildingAllBillsCost(pid, b) - the total cost of every bill of the building's meters that count in the baseline: the "Total Cost,
// all bills" figure shown when no baseline is set. The project header and the Dashboard rows both read it.
function getBuildingAllBillsCost(pid, b) {
  let total = 0;
  const basis = getProjectCostBasis(pid);
  (b.meters || []).forEach((m) => {
    if (isBaselineExcluded(pid, m.id) || !isCalcCommodity(pid, m.commodity)) return;
    (m.bills || []).forEach((bill) => {
      total += getBillChargesCost(bill, m.commodity, basis); // the ONE actual cost of a bill (computations/normalization.js), as every cost beside a baseline
    });
  });
  return total;
}
// Baseline/EUI-eligible buildings: the included buildings that also have sqft (EUI-chart parity,
// graphics-setpoints.js:1606). Used by getProjectBaselineTotals and the baseline cost sums, not the count.
function getBaselineEligibleBldgs(pid) {
  return getIncludedBldgs(pid).filter((b) => parseInt(b.sqft || 0) > 0);
}
// Project baseline totals and Baseline Site EUI: ONE function (2026-10-29). The project header and the
// Energy Graphics "Baseline Site EUI" card both call it. Included buildings only (getBaselineEligibleBldgs),
// included meters only, whole-bill BILLED totals from getMeterBaselineTotals (no weather argument),
// annualized over the distinct baseline months by computeBaselineEUI, over the same buildings' sqft.
// getProjectBaselineMeters(pid) - the meters getProjectBaselineTotals adds up, as [{b, m}]: included meters of the
// baseline-eligible buildings with a calculated commodity. The Baseline calculation view (app/baseline-calc-view.js) lists the same meters.
function getProjectBaselineMeters(pid, bid) {
  const out = [];
  getBaselineEligibleBldgs(pid).forEach((b) =>
    (bid != null && b.id !== bid ? [] : b.meters || []).forEach((m) => {
      if (isBaselineExcluded(pid, m.id)) return;
      if (!isCalcCommodity(pid, m.commodity)) return;
      out.push({ b, m });
    }),
  );
  return out;
}
// getProjectBaselineTotals(pid, bid) - with a building id it returns the same totals for that one building (Energy Graphics Benchmarking row).
function getProjectBaselineTotals(pid, bid) {
  const bldgs = getBaselineEligibleBldgs(pid).filter((b) => bid == null || b.id === bid);
  const sqft = bldgs.reduce((s, b) => s + parseInt(b.sqft || 0), 0);
  const out = { sqft, cost: 0, kwh: 0, therms: 0, gallons: 0, monthCount: 0, kBtu: 0, eui: 0 };
  const monthSet = new Set();
  getProjectBaselineMeters(pid, bid).forEach(({ b, m }) => {
    const bl = m.baseline;
    if (bl && bl.months) bl.months.forEach((ym) => monthSet.add(ym));
    const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
    const t = getMeterBaselineTotals(m, bills, m.inclusive !== false, getProjectCostBasis(pid), getWeatherForBuilding(pid, b.id).byYm);
    out.cost += t.cost;
    if (m.commodity === 'Gas') out.therms += t.therms;
    else if (m.commodity === 'Propane') out.gallons += t.gallons;
    else out.kwh += t.kwh;
  });
  out.monthCount = monthSet.size || 12;
  // The first and last baseline month ('YYYY-MM') so a label can say which period the baseline covers (display only).
  const _blYMs = Array.from(monthSet).sort();
  out.firstYM = _blYMs.length ? _blYMs[0] : null;
  out.lastYM = _blYMs.length ? _blYMs[_blYMs.length - 1] : null;
  out.kBtu = computeKBtu(out.kwh, out.therms, out.gallons);
  out.eui = computeBaselineEUI(out.kBtu, out.monthCount, sqft);
  return out;
}
function getUDBldg(pid, bid) {
  return getUDBldgs(pid).find((b) => b.id === bid);
}
function getUDMeter(pid, bid, mid) {
  const b = getUDBldg(pid, bid);
  return b ? b.meters.find((m) => m.id === mid) : null;
}

// buildingMonthUse(pid, bid) - THE one month-use owner: every Electric, Gas and Propane meter of the building, split over the calendar months by DAYS.
// The split is getNormRows (computations/normalization.js, U5): a bill that spans several months (an annual bill) is shared over its months by days,
// propane by normalizePropaneDeliveries. Rows with zeroFill are left out. No bill is put into one month by its date (the old billMonth sum put an
// annual bill into ONE month; backlog b12d1e77). The cost of a month is the bill amount (totalCost, else TotalCurrentCharges, else
// TotalAmountDue) shared by the same day shares: the cost basis of the old month sum is unchanged, so the gas and electric $/unit are unchanged.
// Returns null (no building) or { b, meters, byYM, commodities } where byYM is ym -> { kwh, therms, gal, cost (bill amount by day shares; propane: the owner row cost),
// elecCost, gasCost, n: {commodity: meter rows of the month}, est (rows with an estimated bill), bills (rows), partial, longBill (a bill of over 62 days reaches the month),
// long (Electric and Gas rows of such a bill: { fuel, key (meter and bill), days (days of the bill in the month), use, cost }; buildingAnnualMonths reshapes them) }.
// partial = true when an Electric or Gas row of the month covers less than 90% of the month (getNormRows `partial`: the current month, a gap):
// _udMonthComplete treats such a month as not complete. Propane never sets it.
// The result is kept per building (buildingMonthUse._cache) with a key made of every input of the calculation: the meters' ids, commodities, inclusive flags and
// bills (the whole bill record). An edit to any bill, meter or flag changes the key, so the next call computes again; nothing is cleared by hand.
// The calculation reads no weather (getNormRows gets null: weather only feeds the regression, never the use). Callers must not change the result.
function buildingMonthUse(pid, bid) {
  const b = getUDBldg(pid, bid);
  if (!b) return null;
  const meters = (b.meters || []).filter((m) => m.commodity === 'Electric' || m.commodity === 'Gas' || m.commodity === 'Propane');
  const key = JSON.stringify([b.sqft, meters.map((m) => [m.id, m.commodity, m.inclusive, m.bills || []])]);
  const cacheKey = String(pid) + '|' + String(bid);
  const cache = buildingMonthUse._cache || (buildingMonthUse._cache = new Map());
  const hit = cache.get(cacheKey);
  if (hit && hit.key === key && hit.b === b) return hit.value;
  const value = _udComputeMonthUse(pid, b, meters);
  cache.set(cacheKey, { key: key, b: b, value: value });
  return value;
}
function _udComputeMonthUse(pid, b, meters) {
  const byYM = {};
  meters.forEach((m) => {
    const bills = (m.bills || []).filter((bill) => bill.start).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
    if (!bills.length) return;
    const savedReg = m._reg;
    const rows = getNormRows(m, bills, m.inclusive !== false, null, pid);
    m._reg = savedReg; // getNormRows sets m._reg; it must not clobber the report's regression
    // Cost of a month: the SAME bill amount the old month sum used (totalCost, else TotalCurrentCharges, else TotalAmountDue), shared over the calendar months
    // of the bill by the SAME day shares getNormRows gives its usage (_nmMonthDays). Not row.cost (that is a Gas Charge for gas). Propane: the cost the
    // owner normalizePropaneDeliveries splits with its gallons (row.cost).
    const costByYm = {};
    const longBillYm = {}; // months a bill of over 62 days (an annual bill) reaches
    // ym -> the part of EACH bill in that month: { key (the bill), long (over 62 days), days (days of the bill in the month), use and cost (the bill by the same day share) }.
    // Two bills can share a month (an annual bill that ends mid-month and the next bill): each long bill keeps only its own part, so buildingAnnualMonths
    // reshapes each annual bill by weather apart. The use parts are scaled to the row use of getNormRows.
    const billPartsOf = {};
    if (m.commodity !== 'Propane') {
      bills.forEach((bill) => {
        if (!bill.end) return;
        const monthDays = _nmMonthDays(bill.start, bill.end);
        if (!monthDays) return;
        const amount = parseBillNumberOrZero(bill.totalCost) || parseBillNumberOrZero(bill.TotalCurrentCharges) || parseBillNumberOrZero(bill.TotalAmountDue);
        const spanned = Object.values(monthDays).reduce((a, d) => a + d, 0) || 1;
        const billUse = m.commodity === 'Gas' ? resolveGasUsageTherms(bill) : parseBillNumberOrZero(bill.kwh) || parseBillNumberOrZero(bill.usage);
        const key = String(m.id) + '|' + bill.start + '|' + bill.end;
        Object.entries(monthDays).forEach(([ym, d]) => {
          if (spanned > LONG_BILL_DAYS) longBillYm[ym] = true;
          (billPartsOf[ym] = billPartsOf[ym] || []).push({ key: key, long: spanned > LONG_BILL_DAYS, days: d, use: (billUse * d) / spanned, cost: (amount * d) / spanned });
        });
        Object.entries(monthDays).forEach(([ym, d]) => (costByYm[ym] = (costByYm[ym] || 0) + (amount * d) / spanned));
      });
    }
    rows.forEach((r) => {
      if (r.zeroFill) return;
      const u = (byYM[r.ym] = byYM[r.ym] || { kwh: 0, therms: 0, gal: 0, cost: 0, elecCost: 0, gasCost: 0, n: {}, est: 0, bills: 0, partial: false });
      const use = r.usage || 0;
      const cost = m.commodity === 'Propane' ? r.cost || 0 : costByYm[r.ym] || 0;
      if (m.commodity === 'Gas') u.therms += use;
      else if (m.commodity === 'Propane') u.gal += use;
      else u.kwh += use;
      u.cost += cost;
      if (m.commodity === 'Electric') u.elecCost += cost; // the electric and the gas dollars apart (the blended rate of a fuel = its cost / its use)
      else if (m.commodity === 'Gas') u.gasCost += cost;
      u.n[m.commodity] = (u.n[m.commodity] || 0) + 1;
      if (longBillYm[r.ym]) {
        u.longBill = true;
        if (m.commodity === 'Electric' || m.commodity === 'Gas') {
          const parts = billPartsOf[r.ym] || [];
          const partUse = parts.reduce((a, p) => a + p.use, 0);
          const scale = partUse > 0 ? use / partUse : 0;
          parts.forEach((p) => {
            if (p.long) (u.long = u.long || []).push({ fuel: m.commodity, key: p.key, days: p.days, use: p.use * scale, cost: p.cost });
          });
        }
      }
      u.bills++;
      if (r.estimated) u.est++;
      if (m.commodity !== 'Propane' && r.partial) u.partial = true;
    });
  });
  const commodities = [...new Set(meters.filter((m) => (m.bills || []).length).map((m) => m.commodity))];
  return { b: b, meters: meters, byYM: byYM, commodities: commodities };
}
// buildingUseByYear(pid, bid) - the use of every complete calendar year of a building: [{ year, kwh, therms (null with no gas meter), gal (propane), cost, hasGas,
// kBtu (computeKBtu, the same as buildingAnnualUse), eui (computePeriodEUI of the year over the floor area on file; null with no floor area) }],
// oldest first. A year is complete when each commodity the building has holds a bill in all 12 months (same month rule as buildingAnnualUse).
// The monthly values may be estimated splits of an annual total: only the yearly sums are meant for display.
function buildingUseByYear(pid, bid) {
  const mu = buildingMonthUse(pid, bid);
  if (!mu) return [];
  const hasGas = mu.commodities.includes('Gas');
  const sqft = parseBillNumberOrZero(mu.b.sqft);
  const years = [...new Set(Object.keys(mu.byYM).map((ym) => ym.slice(0, 4)))].sort();
  const out = [];
  years.forEach((y) => {
    const win = presentedMonthRange(y + '-01', y + '-12');
    if (!win.every((ym) => _udMonthComplete(mu.byYM, ym, mu.commodities))) return;
    const sum = win.reduce((a, ym) => ({ kwh: a.kwh + mu.byYM[ym].kwh, therms: a.therms + mu.byYM[ym].therms, gal: a.gal + mu.byYM[ym].gal, cost: a.cost + mu.byYM[ym].cost }), { kwh: 0, therms: 0, gal: 0, cost: 0 });
    const kBtu = computeKBtu(sum.kwh, hasGas ? sum.therms : 0, sum.gal);
    out.push({ year: Number(y), kwh: sum.kwh, therms: hasGas ? sum.therms : null, gal: sum.gal, cost: sum.cost, hasGas: hasGas, kBtu: kBtu, eui: sqft > 0 ? computePeriodEUI(kBtu, 12, sqft) : null });
  });
  return out;
}
// _udMonthComplete(byYM, ym, commodities): true when month ym has a row of every metered fuel of the building (Electric, Gas; buildingMonthUse day split)
// and no Electric or Gas row of it covers under 90% of the month (m.partial). Propane is
// bought by delivery, not billed each month (2026-11-19: a school with 3 propane deliveries had no annual use at all), so it never makes a
// month incomplete; its gallons are summed over the months of the window.
function _udMonthComplete(byYM, ym, commodities) {
  const m = byYM[ym];
  if (!m) return false;
  if (m.partial) return false; // an Electric or Gas row covers under 90% of the month (getNormRows partial)
  const monthly = commodities.filter((c) => c !== 'Propane');
  return monthly.every((c) => m.n[c]);
}
// _udAnnualWindow(mu): the newest 12 complete bill months of a buildingMonthUse result: { win (12 year-months, oldest first), endMonth } or null.
// The ONE window rule: buildingAnnualUse and buildingAnnualMonths both read it.
function _udAnnualWindow(mu) {
  const byYM = mu.byYM;
  const commodities = mu.commodities;
  const yms = Object.keys(byYM).sort().filter((ym) => _udMonthComplete(byYM, ym, commodities));
  if (!yms.length) return null;
  const endMonth = yms[yms.length - 1];
  const win = presentedMonthRange(addMonth(endMonth, -11), endMonth);
  if (!win.every((ym) => _udMonthComplete(byYM, ym, commodities))) return null;
  return { win: win, endMonth: endMonth };
}
// buildingAnnualMonths(pid, bid) - the use and the cost of each CALENDAR month (January to December) inside the window of buildingAnnualUse
// (the newest 12 complete bill months; each calendar month is in it once): { label (as buildingAnnualUse), kwh[12], therms[12], cost[12] }, or null with no window.
// The Service Proposal monthly savings split a yearly saving by these months (computations/project-savings.js psMonthlyTable).
function buildingAnnualMonths(pid, bid) {
  const mu = buildingMonthUse(pid, bid);
  const w = mu ? _udAnnualWindow(mu) : null;
  const u = w ? buildingAnnualUse(pid, bid) : null;
  if (!u) return null;
  const out = { label: u.label, kwh: new Array(12).fill(0), therms: new Array(12).fill(0), cost: new Array(12).fill(0), monthsFrom: null };
  w.win.forEach((ym) => {
    if (mu.byYM[ym].longBill) out.monthsFrom = 'annual bills split by days'; // a bill of over 62 days is shared over its months by days (getNormRows)
    const mo = Number(ym.slice(5, 7)) - 1;
    out.kwh[mo] = mu.byYM[ym].kwh;
    out.therms[mo] = mu.byYM[ym].therms;
    out.cost[mo] = mu.byYM[ym].cost;
  });
  _udReshapeLongBills(pid, bid, mu, w.win, out);
  return out;
}
// buildingMonthDemand(pid, bid): the demand of each CALENDAR month (January to December) inside the window of buildingAnnualMonths: { months: 12 x { kw, charge } } or null when no month holds
// a kW with a demand rate. kw = the Actual kW of the month, getMonthSavingsKw (computations/rates.js); charge = kW x the $/kW of the month, getMonthKwRate, added over the electric meters of the
// building. The demand limiting estimate (computations/measure-savings.js msPowerMeter) reads it. No bill holds a kW in some libraries (annual totals): null, so no saving is claimed.
function buildingMonthDemand(pid, bid) {
  const mu = buildingMonthUse(pid, bid);
  const w = mu ? _udAnnualWindow(mu) : null;
  const b = w ? getUDBldg(pid, bid) : null;
  if (!b) return null;
  const months = [];
  for (let i = 0; i < 12; i++) months.push({ kw: 0, charge: 0 });
  (b.meters || []).forEach((m) => {
    if (m.commodity !== 'Electric') return;
    const bills = (m.bills || []).filter((bill) => bill.start);
    w.win.forEach((ym) => {
      const bfr = bills.filter((bill) => billMonth(bill, bills) === ym);
      if (!bfr.length) return;
      const kw = getMonthSavingsKw(bfr);
      const mo = Number(ym.slice(5, 7)) - 1;
      months[mo].kw += kw;
      months[mo].charge += kw * getMonthKwRate(bfr);
    });
  });
  return months.some((mo) => mo.charge > 0) ? { months: months } : null;
}
// _udReshapeLongBills(pid, bid, mu, win, out): the 12-month SHAPE of an annual bill (Matt 2026-11-10: "weather and date normalize the annual data so we have
// monthly data"). buildingMonthUse shares an annual bill over its months by DAYS (a flat shape; EUI and every total read that). For the monthly savings split
// the months of each such bill (Electric and Gas rows in mu.byYM[ym].long, inside the window) are reshaped by msWeatherMonthShare (computations/measure-savings.js,
// the pooled library model: days, CDD, HDD base 60 F, with the degree days of getWeatherForBuilding): the use and the cost of the bill inside the window
// keep their total, so the year, the EUI and the cost stay exactly as buildingAnnualUse. A bill whose months lack weather stays flat (days). out.monthsFrom is
// 'annual bills, monthly share by weather' when every long bill was reshaped, else 'annual bills split by days'. Changes out in place.
function _udReshapeLongBills(pid, bid, mu, win, out) {
  const groups = {};
  win.forEach((ym) => {
    (mu.byYM[ym].long || []).forEach((e) => {
      const g = (groups[e.key] = groups[e.key] || { fuel: e.fuel, rows: [] });
      g.rows.push({ ym: ym, mo: Number(ym.slice(5, 7)) - 1, days: e.days, use: e.use, cost: e.cost });
    });
  });
  const keys = Object.keys(groups);
  if (!keys.length) return;
  const wx = getWeatherForBuilding(pid, bid).byYm;
  let all = true;
  keys.forEach((key) => {
    const g = groups[key];
    const months = g.rows.map((r) => {
      const wm = wx && wx[r.ym];
      return { days: r.days, monthDays: new Date(Number(r.ym.slice(0, 4)), Number(r.ym.slice(5, 7)), 0).getDate(), hdd: wm ? wm.hdd : NaN, cdd: wm ? wm.cdd : NaN };
    });
    const share = msWeatherMonthShare(g.fuel === 'Electric' ? 'elec' : 'gas', months);
    if (!share) {
      all = false;
      return;
    }
    const totUse = g.rows.reduce((a, r) => a + r.use, 0);
    const totCost = g.rows.reduce((a, r) => a + r.cost, 0);
    const useArr = g.fuel === 'Electric' ? out.kwh : out.therms;
    g.rows.forEach((r, i) => {
      useArr[r.mo] += totUse * share[i] - r.use;
      out.cost[r.mo] += totCost * share[i] - r.cost;
    });
  });
  out.monthsFrom = all ? 'annual bills, monthly share by weather' : 'annual bills split by days';
}
// buildingAnnualUse(pid, bid) - THE one answer to "how much energy did this building use in its newest 12 complete bill months".
// For REPORTING use (Audit Report building pages and the utility comparison page): it reads every Electric, Gas and Propane meter of the
// building directly and ignores project.scope.meterExcludeIds (that exclusion is for the savings baseline, not for what the building used).
// Month of a bill = billMonth (the one month rule). The window ends at the newest month with a bill of every metered fuel (_udMonthComplete;
// 2026-11-19: a gas bill one month behind the electric bill no longer erases the year) and holds 12 months in a row; each of the 12 months must
// be complete, else null (no partial-year figure). Propane deliveries in the window are summed. Returns null with no data.
// Returns { months: 12, startMonth, endMonth ('YYYY-MM'), label ('2025' for Jan to Dec of one year, else 'Jun 2024 to May 2025'), kwh, therms (null
// when the building has no gas meter), propaneGal, cost ($ of the bill totals), electricCost and gasCost (the $ of the electric and of the gas bills; gasCost null
// with no gas meter; the blended rate of a fuel = its cost / its use), sqft, kBtu (computeKBtu), eui (computePeriodEUI; null with no sqft),
// costPerSqft (null with no sqft), hasGas, estimatedMonthly (true when every bill of the window is an estimate: only the annual total is valid) }.
function buildingAnnualUse(pid, bid) {
  const mu = buildingMonthUse(pid, bid);
  if (!mu) return null;
  const b = mu.b;
  const byYM = mu.byYM;
  const commodities = mu.commodities;
  const w = _udAnnualWindow(mu);
  if (!w) return null;
  const endMonth = w.endMonth;
  const win = w.win;
  const sum = win.reduce(
    (a, ym) => ({ kwh: a.kwh + byYM[ym].kwh, therms: a.therms + byYM[ym].therms, gal: a.gal + byYM[ym].gal, cost: a.cost + byYM[ym].cost, elecCost: a.elecCost + byYM[ym].elecCost, gasCost: a.gasCost + byYM[ym].gasCost, est: a.est + byYM[ym].est, bills: a.bills + byYM[ym].bills }),
    { kwh: 0, therms: 0, gal: 0, cost: 0, elecCost: 0, gasCost: 0, est: 0, bills: 0 },
  );
  const hasGas = commodities.includes('Gas');
  const sqft = parseBillNumberOrZero(b.sqft);
  const kBtu = computeKBtu(sum.kwh, hasGas ? sum.therms : 0, sum.gal);
  const startMonth = win[0];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const ymLong = (ym) => MON[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(0, 4);
  return {
    months: 12,
    startMonth: startMonth,
    endMonth: endMonth,
    label: startMonth.slice(5) === '01' ? startMonth.slice(0, 4) : ymLong(startMonth) + ' to ' + ymLong(endMonth),
    kwh: sum.kwh,
    therms: hasGas ? sum.therms : null,
    propaneGal: sum.gal,
    cost: sum.cost,
    electricCost: sum.elecCost,
    gasCost: hasGas ? sum.gasCost : null,
    sqft: sqft,
    kBtu: kBtu,
    eui: sqft > 0 ? computePeriodEUI(kBtu, 12, sqft) : null,
    costPerSqft: sqft > 0 ? sum.cost / sqft : null,
    hasGas: hasGas,
    estimatedMonthly: sum.bills > 0 && sum.est === sum.bills,
  };
}

// bldgsAnnualUse(pid, bldgs) - buildingAnnualUse summed over the given buildings (the thin multi-building sum; every Energy Graphics, scorecard and project
// reader of a building group uses it). A building with no complete 12-month window adds nothing. Returns null when no building has a window.
// { kwh, therms (gas meters only), gal, cost, kBtu (the sum of the kBtu of buildingAnnualUse), sqft (floor area of the buildings that have a window), buildings (with a window),
// of (given), eui (computePeriodEUI over the summed kBtu and area; null with no area), perBuilding: [{ b, use }] }.
function bldgsAnnualUse(pid, bldgs) {
  const sum = { kwh: 0, therms: 0, gal: 0, cost: 0, kBtu: 0, sqft: 0, buildings: 0, of: bldgs.length, eui: null, perBuilding: [] };
  bldgs.forEach((b) => {
    const u = buildingAnnualUse(pid, b.id);
    if (!u) return;
    sum.kwh += u.kwh;
    sum.therms += u.therms || 0;
    sum.gal += u.propaneGal || 0;
    sum.cost += u.cost;
    sum.kBtu += u.kBtu;
    sum.sqft += u.sqft;
    sum.buildings++;
    sum.perBuilding.push({ b: b, use: u });
  });
  if (!sum.buildings) return null;
  sum.eui = sum.sqft > 0 ? computePeriodEUI(sum.kBtu, 12, sum.sqft) : null;
  return sum;
}
// projectAnnualUse(pid) - the annual use of a project: bldgsAnnualUse over the buildings of the Dashboard list (getBaselineEligibleBldgs).
// The Dashboard project card (core.js _updateCompactHdrBaseline) reads it; it is the one project sum of the owner (Claude, 2026-12-08, D21).
function projectAnnualUse(pid) {
  return bldgsAnnualUse(pid, getBaselineEligibleBldgs(pid));
}

// BLOCKER 1 fix: one helper, zero raw meter.baselineInclude reads left in the codebase
// (the field itself no longer exists; the old per-project migration was removed 2026-12-02).
// Successor is per-PROJECT, stored in project.scope.meterExcludeIds -- the same meter can
// be excluded in one project's baseline and included in another's.
function isBaselineExcluded(pid, meterId) {
  const proj = (sget('en_projects', []) || []).find((p) => String(p.id) === String(pid));
  if (!proj || !proj.scope || !Array.isArray(proj.scope.meterExcludeIds)) return false;
  return proj.scope.meterExcludeIds.includes(meterId);
}
function setBaselineExcluded(pid, meterId, excluded) {
  const projects = sget('en_projects', []) || [];
  const proj = projects.find((p) => String(p.id) === String(pid));
  if (!proj) return;
  // Already in the asked state: nothing to write (en_projects is not rewritten, no scope is created).
  const _listNow = proj.scope && Array.isArray(proj.scope.meterExcludeIds) ? proj.scope.meterExcludeIds : [];
  if (!excluded === (_listNow.indexOf(meterId) === -1)) return;
  proj.scope = proj.scope || { buildingIds: [], meterExcludeIds: [] };
  if (!Array.isArray(proj.scope.meterExcludeIds)) proj.scope.meterExcludeIds = [];
  const idx = proj.scope.meterExcludeIds.indexOf(meterId);
  if (excluded && idx === -1) proj.scope.meterExcludeIds.push(meterId);
  else if (!excluded && idx !== -1) proj.scope.meterExcludeIds.splice(idx, 1);
  sset('en_projects', projects);
}

const UNIT_REGISTRY = {
  Electric: {
    usage: ['kWh', 'MWh', 'BTU', 'MMBtu'],
    demand: ['kW', 'MW'],
    defaultUsage: 'kWh',
    defaultDemand: 'kW',
  },
  Gas: {
    usage: ['Therms', 'CCF', 'MCF', 'DTh', 'BTU', 'MMBtu'],
    demand: [],
    defaultUsage: 'Therms',
    defaultDemand: null,
  },
  Water: {
    usage: ['Gallons', 'kGal', 'CCF'],
    demand: [],
    defaultUsage: 'Gallons',
    defaultDemand: null,
  },
  Propane: {
    usage: ['Gallons', 'Therms', 'BTU', 'MMBtu'],
    demand: [],
    defaultUsage: 'Gallons',
    defaultDemand: null,
  },
  Steam: {
    usage: ['Therms', 'Mlb', 'BTU', 'MMBtu'],
    demand: [],
    defaultUsage: 'Therms',
    defaultDemand: null,
  },
};

// Menu text for units whose short name is ambiguous. Steam bills write Mlb for THOUSAND pounds (M = 1,000, as in MCF).
const UNIT_LABELS = { Mlb: 'thousand lb (Mlb)' };
function unitLabel(u) {
  return UNIT_LABELS[u] || u;
}

const UNIT_TO_BASE = {
  Therms: { base: 'Therms', factor: 1 },
  CCF: { base: 'Therms', factor: 1.037 },
  MCF: { base: 'Therms', factor: 10.37 },
  DTh: { base: 'Therms', factor: THERMS_PER_MMBTU },
  Mlb: { base: 'Therms', factor: THERMS_PER_THOUSAND_LB_DISTRICT_STEAM }, // thousand lb of district steam (computations/physics.js)
  kWh: { base: 'kWh', factor: 1 },
  MWh: { base: 'kWh', factor: 1000 },
  kW: { base: 'kW', factor: 1 },
  MW: { base: 'kW', factor: 1000 },
  Gallons: { base: 'Gallons', factor: 1 },
  kGal: { base: 'Gallons', factor: 1000 },
};

const UNIT_TO_BASE_BY_COMMODITY = {
  BTU: {
    Gas: { base: 'Therms', factor: THERMS_PER_BTU },
    Electric: { base: 'kWh', factor: KWH_PER_BTU },
    Propane: { base: 'Therms', factor: THERMS_PER_BTU },
    Steam: { base: 'Therms', factor: THERMS_PER_BTU },
  },
  MMBtu: {
    Gas: { base: 'Therms', factor: THERMS_PER_MMBTU },
    Electric: { base: 'kWh', factor: KWH_PER_MMBTU },
    Propane: { base: 'Therms', factor: THERMS_PER_MMBTU },
    Steam: { base: 'Therms', factor: THERMS_PER_MMBTU },
  },
  CCF: { Water: { base: 'Gallons', factor: 748.05 } },
  Gallons: { Propane: { base: 'Therms', factor: THERMS_PER_GAL_PROPANE } }, // computations/physics.js
};

function _unitInfo(unit, commodity) {
  const byCom = UNIT_TO_BASE_BY_COMMODITY[unit];
  if (byCom && commodity && byCom[commodity]) return byCom[commodity];
  return UNIT_TO_BASE[unit] || null;
}

function convertUnit(value, fromUnit, toUnit, commodity) {
  if (!fromUnit || !toUnit || fromUnit === toUnit) return value;
  const v = parseFloat(value);
  if (isNaN(v)) return value;
  const from = _unitInfo(fromUnit, commodity);
  const to = _unitInfo(toUnit, commodity);
  if (!from || !to || from.base !== to.base) return value;
  return (v * from.factor) / to.factor;
}

function getMeterBillUnit(m) {
  if (m.billUnit) return m.billUnit;
  const reg = UNIT_REGISTRY[m.commodity];
  return reg ? reg.defaultUsage : 'kWh';
}

function getMeterDisplayUnit(m) {
  if (m.displayUnit) return m.displayUnit;
  // Check project-level default display unit
  if (m.commodity && udSelProjId) {
    const proj = projects.find((p) => p.id === udSelProjId);
    if (proj?.defaultDisplayUnits?.[m.commodity]) return proj.defaultDisplayUnits[m.commodity];
  }
  return getMeterBillUnit(m);
}

function convertBillValue(value, m) {
  return convertUnit(value, getMeterBillUnit(m), getMeterDisplayUnit(m), m.commodity);
}

// Bill schema keys that represent energy/usage quantities eligible for
// unit conversion (e.g. kWh→MWh, CCF→Therms). Demand, meter reads,
// multipliers, and currency fields are NOT converted here.
const _BILL_USAGE_KEYS = new Set([
  'kwh',
  'onPeakKwh',
  'offPeakKwh', // Electric usage
  'naturalGasTherms',
  'naturalGasCCF', // Gas usage
  'waterUsage', // Water usage
  'sewerUsage', // Sewer usage
  'gallonsDelivered', // Propane usage
]);

// Returns true when conversion is active for this meter (display unit
// differs from the bill/storage unit).
function _isConversionActive(m) {
  return getMeterBillUnit(m) !== getMeterDisplayUnit(m);
}

/* ── COMMODITY HELPERS ── */
function commodityPill(c) {
  const map = {
    Electric: 'ud-meter-elec',
    Gas: 'ud-meter-gas',
    Water: 'ud-meter-water',
    Sewer: 'ud-meter-sewer',
    Stormwater: 'ud-meter-storm',
    Steam: 'ud-meter-steam',
    Propane: 'ud-meter-propane',
  };
  return `<span class="ud-meter-pill ${map[c] || 'ud-meter-elec'}">${c || '—'}</span>`;
}
function meterLabel(m) {
  // Fix (2026-09-25, bill-panel-followup, case 3): a meter missing its
  // account/meter number used to print the placeholder dash anyway
  // ("Account — · Meter —"), which reads as a filled-in-but-blank value.
  // Omit the empty parts instead of showing them with a placeholder.
  const parts = [m.commodity];
  if (m.account) parts.push('Account ' + m.account);
  if (m.meter) parts.push('Meter ' + m.meter);
  return parts.join(' · ');
}
// Normalize date strings to ISO YYYY-MM-DD.
// KGS bills give dates as MM-DD-YY (e.g. "01-19-26" = Jan 19 2026).
// The old code treated the first pair as YY (year), producing invalid dates like "2001-19-26".
// Fix: if already YYYY-MM-DD pass through; otherwise treat as MM-DD-YY → YYYY-MM-DD.
function _fixISO(d) {
  if (!d || typeof d !== 'string') return d;
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d; // already ISO
  const m = d.match(/^(\d{2})-(\d{2})-(\d{2})$/); // MM-DD-YY
  if (m) return '20' + m[3] + '-' + m[1] + '-' + m[2];
  return d;
}
function _parseISO(d) {
  return new Date(_fixISO(d) + 'T12:00:00');
}

// The ONE day-count function (WP-08). Whole days from start to end.
//   inclusive=true  -> both dates count (end - start + 1)   [the meter "Inclusive" toggle]
//   inclusive=false -> read-to-read (end - start)           [the meter "Exclusive" toggle; bill extraction]
// Accepts ISO / MM-DD-YY strings, M/D/YY(YY) strings (extractor dates) and Date objects. All dates
// are read as LOCAL calendar dates (local noon), so DST and time zone never move the count.
// Returns '' when a date is missing. Callers pass the toggle; there is no default.
function calcDays(start, end, inclusive) {
  if (!start || !end) return '';
  const toISO = (x) => {
    if (Object.prototype.toString.call(x) === '[object Date]') {
      if (isNaN(x)) return '';
      return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
    }
    const sl = typeof x === 'string' && x.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
    return sl ? (sl[3].length === 2 ? '20' + sl[3] : sl[3]) + '-' + sl[1].padStart(2, '0') + '-' + sl[2].padStart(2, '0') : x;
  };
  const s = _parseISO(toISO(start)),
    e = _parseISO(toISO(end));
  const diff = Math.round((e - s) / (1000 * 60 * 60 * 24));
  return inclusive ? diff + 1 : diff;
}

/* ── RENDER LEFT NAV: Projects + Buildings drill-down ── */
function viewProjectFromUtility() {
  if (!udSelProjId) return;
  const p = projects.find((x) => x.id === udSelProjId);
  if (!p) return;
  sv('projects', document.querySelector('.s-item[onclick*="projects"]'));
  setTimeout(() => {
    openDetail(p.id);
  }, 100);
}

// The ONE baseline chip of a meter pill: one plain chip per state, each with a one-sentence hover. Never a warning symbol.
// States: excluded by the user (isBaselineExcluded) -> not in baseline; else getBaselineTrustState (locked, live regression,
// saved without weather, nothing saved).
function udMeterBaselineChipHtml(projId, m) {
  let text, hover, color, bg;
  if (isBaselineExcluded(projId, m.id)) {
    text = 'Not in baseline';
    hover = 'This meter is left out of the baseline and of performance and savings totals. You set this on the meter.';
    color = 'var(--text3)';
    bg = 'var(--s3)';
  } else {
    const st = getBaselineTrustState(m);
    if (st === 'frozen') {
      text = 'Baseline locked';
      hover = 'The baseline is saved and locked. New bills do not change it.';
      color = 'var(--violet)';
      bg = 'rgba(139,92,246,.15)';
    } else if (st === 'inherited') {
      text = 'Baseline not locked';
      hover = 'The baseline months are saved but not locked. New bills can change the result. Open Baseline and click Save to lock it.';
      color = 'var(--em2)';
      bg = 'rgba(56,189,248,.15)';
    } else if (st === 'no-weather') {
      text = 'No weather in baseline';
      hover = 'The baseline months are saved, but no weather data was available, so weather is not used. Upload weather data and save the baseline again.';
      color = 'var(--text2)';
      bg = 'var(--s3)';
    } else {
      text = 'Baseline not set';
      hover = 'This meter counts in the baseline, but no baseline months are saved yet.';
      color = 'var(--text2)';
      bg = 'var(--s3)';
    }
  }
  return (
    '<span class="ud-bl-chip" style="font-size:9px;font-weight:600;color:' + color + ';background:' + bg +
    ';padding:1px 4px;border-radius:3px;margin-left:2px;white-space:nowrap" title="' + _escHtml(hover) + '">' +
    _escHtml(text) + '</span>'
  );
}
// The ONE building-row baseline count: meters that count in the baseline (not excluded) and have baseline months saved.
// Used by the Utility Data list (renderUDProjList) and the project tab (renderProjUDBldgNav in app/core.js).
function udBuildingBaselineChipHtml(projId, b) {
  const blMeters = (b.meters || []).filter((m) => !isBaselineExcluded(projId, m.id));
  const n = blMeters.length;
  if (!n) return '';
  const set = blMeters.filter((m) => m.baseline && Array.isArray(m.baseline.months) && m.baseline.months.length).length;
  const color = set === n ? 'var(--green)' : set > 0 ? 'var(--amber)' : 'var(--text3)';
  const hover =
    set + ' of ' + n + ' meter' + (n === 1 ? ' that counts' : 's that count') + ' in the baseline ' + (set === 1 ? 'has' : 'have') + ' baseline months saved.';
  return '<span class="ud-bl-count" style="color:' + color + ';font-size:10px" title="' + _escHtml(hover) + '">' + set + ' of ' + n + ' baselined</span>';
}
// The ONE flagged-bill badge (meter pill, building row, project row). summary = a computeMeterFlagSummary /
// computeBuildingFlagSummary / computeProjectFlagSummary result; so every badge shows the banner's count.
// goto = optional { pid, bldgId, meterId }: the badge then opens that meter on the Bills tab when clicked.
function udFlagBadgeHtml(summary, goto) {
  if (!summary || !(summary.flaggedBills > 0)) return '';
  const hover = billFlagHoverText(summary) + (goto ? '. Click to open the first flagged bill.' : '');
  const click = goto
    ? ' onclick="udGoToFlagged(event,' +
      _escHtml(JSON.stringify(goto.pid)) +
      ',' +
      _escHtml(JSON.stringify(goto.bldgId)) +
      ',' +
      _escHtml(JSON.stringify(goto.meterId)) +
      (goto.embed ? ',true' : '') +
      ')"'
    : '';
  return (
    '<span class="ud-flag-badge" style="font-size:10px;font-weight:700;color:var(--amber);background:rgba(245,158,11,.12);padding:1px 4px;border-radius:3px;margin-left:2px;flex-shrink:0;white-space:nowrap' +
    (goto ? ';cursor:pointer' : '') +
    '" title="' +
    _escHtml(hover) +
    '"' +
    click +
    '>⚠ ' +
    summary.flaggedBills +
    '</span>'
  );
}
// Click on a building or project badge: open the first flagged meter on its Bills tab (the banner lists the reasons).
// embed=true: the badge is in the sidebar Projects list or the project's Utility Data tab; open it inside that project.
function udGoToFlagged(evt, pid, bldgId, meterId, embed) {
  if (evt) evt.stopPropagation();
  if (embed) {
    if (String(window._activeProjId) !== String(pid) || !document.getElementById('proj-ud-body-' + pid)) {
      openDetail(pid);
    }
    const tabBtn = document.querySelector('.pdt[data-tab="utility"]');
    if (!document.getElementById('proj-ud-body-' + pid) || !document.getElementById('ptab-utility').classList.contains('active')) sPTab('utility', tabBtn);
    projUDSelectBldg(pid, bldgId);
    const body = document.getElementById('proj-ud-body-' + pid);
    if (body) {
      const prevProj = udSelProjId;
      udSelectMeter(meterId, body);
      udSelProjId = prevProj;
    }
    return;
  }
  if (udSelProjId !== pid) udSelectProj(pid);
  udSelectBldg(bldgId);
  udSelectMeter(meterId);
}
// The gap text (building row, meter pill, Projects table). gaps = computeMeterGaps / computeBuildingGaps /
// computeProjectGaps result; each gap carries .baseline (set once in computeMeterGaps). A gap is NOT a warning: plain text,
// never a badge, never orange or red, never counted in any warning count. A baseline gap is near-black and semibold,
// any other gap is muted grey. Baseline gaps are listed first: "2 baseline gaps · 3 other gaps".
// kind: 'bldg' | 'pill' | 'proj'. 'proj' (Projects list) shows ONLY baseline gaps and nothing when there are none.
// A pill is one meter, so its words are "1 baseline gap" or "1 gap". goto = { pid, bldgId, meterId, embed, later }:
// a click opens that meter on the Bills tab at the gap.
function udGapTextHtml(gaps, goto, kind) {
  if (!gaps || !gaps.length) return '';
  const base = gaps.filter((g) => g.baseline);
  const other = gaps.filter((g) => !g.baseline);
  const range = (g) =>
    g.days + ' day' + (g.days !== 1 ? 's' : '') + ' missing ' + fmtDate(g.earlier) + ' – ' + fmtDate(g.later) +
    (g.baseline ? ', in baseline' : ', not in baseline');
  const part = (list, isBase) => {
    if (!list.length) return '';
    const shown = list.slice(0, 3).map(range);
    if (list.length > 3) shown.push('and ' + (list.length - 3) + ' more');
    const g0 = list[0];
    const gt = goto && (kind === 'pill' ? { meterId: g0.meterId || goto.meterId, later: g0.later } : Object.assign({}, goto, { meterId: g0.meterId || goto.meterId, later: g0.later }));
    const hover = shown.join('; ') + (gt ? '. Click to open the Bills tab at the gap.' : '');
    const n = list.length;
    const label = n + ' ' + (isBase ? 'baseline ' : kind === 'bldg' || kind === 'proj' ? 'other ' : '') + 'gap' + (n !== 1 ? 's' : '');
    let click = '';
    if (gt && kind === 'pill') {
      click = ' onclick="udGoToGapFromPill(event,' + _escHtml(JSON.stringify(gt.meterId)) + ',' + _escHtml(JSON.stringify(gt.later)) + ',this)"';
    } else if (gt) {
      click =
        ' onclick="udGoToGap(event,' + _escHtml(JSON.stringify(gt.pid)) + ',' + _escHtml(JSON.stringify(gt.bldgId)) + ',' +
        _escHtml(JSON.stringify(gt.meterId)) + ',' + (gt.embed ? 'true' : 'false') + ',' + _escHtml(JSON.stringify(gt.later)) + ')"';
    }
    return '<span class="ud-gap-txt' + (isBase ? ' ud-gap-base' : '') + (gt ? ' ud-gap-txt-click' : '') + '" title="' + _escHtml(hover) + '"' + click + '>' + _escHtml(label) + '</span>';
  };
  // Pill (one meter): all gaps share one flag, so the words are "baseline gap(s)" or "gap(s)".
  if (kind === 'pill') return part(base, true) || part(other, false);
  if (kind === 'proj') return part(base, true);
  return [part(base, true), part(other, false)].filter(Boolean).join(' · ');
}
// Scroll the open Bills table to the gap row that ends at the given date (the first gap row when not found).
function udScrollToGapRow(later) {
  const rows = Array.from(document.querySelectorAll('.ud-bill-gap-row'));
  const row = rows.find((r) => r.getAttribute('data-gap-later') === later) || rows[0];
  if (row && row.scrollIntoView) row.scrollIntoView({ block: 'center' });
}
function udGoToGap(evt, pid, bldgId, meterId, embed, later) {
  udGoToFlagged(evt, pid, bldgId, meterId, embed);
  udScrollToGapRow(later);
}
// Open a meter on its Bills tab (project, Utility Data tab, building, meter) and scroll to the bill row that starts on `start`.
function udGoToMeterBills(pid, bldgId, meterId, start) {
  udGoToFlagged(null, pid, bldgId, meterId, true);
  const row = start && document.querySelector('tr[data-bill-start="' + start + '"]');
  if (row && row.scrollIntoView) row.scrollIntoView({ block: 'center' });
}
function udGoToGapFromPill(evt, meterId, later, el) {
  if (evt) evt.stopPropagation();
  udSelectMeter(meterId, el);
  udScrollToGapRow(later);
}
// "Bills to upload" on the PDF / OCR page, under the drop zone: the missing bills of the baseline meters of one project. The rows come
// from projectBillsToUpload (computations/report-data.js), the ONE list of missing bills. One row per bill: a bill with several
// utilities (same building, account and dates) is one row.
let _pdfUploadProjId = null; // the project chosen in the list; else the project opened last
function billsToUploadRows(projId) {
  const t = new Date();
  const today = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
  const byBill = new Map();
  projectBillsToUpload(projId, today).filter((r) => r.inBaseline).forEach((r) => {
    const key = [r.bldgId, r.account || r.meterId, r.kind, r.from, r.to].join('|');
    if (byBill.has(key)) byBill.get(key).utilities.push(r.commodity);
    else byBill.set(key, Object.assign({}, r, { utilities: [r.commodity] }));
  });
  return [...byBill.values()];
}
// The "Service dates" text of a row of the list.
function billsToUploadDates(r) {
  // The end date of a bill that has not come yet is not known: only its first day shows.
  return r.kind === 'gap' ? fmtDate(r.from) + ' to ' + fmtDate(r.to) : 'From ' + fmtDate(r.from);
}
// The accounts of the meters of a project: [{ account, bldgId, bldgName, commodity, baseline }].
function billsToUploadAccounts(projId) {
  const out = [];
  (getUDBldgs(projId) || []).forEach((b) => {
    if (!b || b._unmatchedSentinel === true) return;
    (b.meters || []).forEach((m) => {
      if (m.account) out.push({ account: m.account, bldgId: b.id, bldgName: b.name || 'Unnamed', commodity: m.commodity || '', baseline: !isBaselineExcluded(projId, m.id) });
    });
  });
  return out;
}
// True when a bill period (bs to be) and the dates of a missing bill (from to to) share at least 3 days.
function billsToUploadOverlap(bs, be, from, to) {
  return !!bs && !!be && !!from && !!to && calcDays(bs > from ? bs : from, be < to ? be : to, false) >= 3;
}
// The list with the result of the folder check (pure). rows = billsToUploadRows; folder = the check of the project with each bill's
// result already judged by the duplicate check, or null; accounts = billsToUploadAccounts. Returns the rows to draw:
// { bldgName, utilities, account, dates, fileText, found }. A row of `rows` takes the file of the unsaved folder bill that covers its
// dates. With no such file: a file that holds a bill of the same account and dates and has a page with no readable text says so (the
// only proof the reader has); else "Not in the folder" once every file to look at was read, "Not found yet" before. A folder bill
// that is not saved, on the account of a baseline meter and in no row yet, is a row of its own; a file the reader could not read is a
// row with "Could not be read". A bill outside the baseline gives no row.
function billsToUploadWithFolder(rows, folder, accounts) {
  const shown = rows.map((r) => ({ bldgName: r.bldgName, utilities: r.utilities, account: r.account || 'Not set', dates: billsToUploadDates(r), r: r, fileText: 'Folder not checked', found: false }));
  if (!folder || !folder.checkedAt) return shown;
  const open = [];
  const unread = [];
  const overlap = billsToUploadOverlap;
  const files = Object.keys(folder.files || {}).map((h) => folder.files[h]).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  files.forEach((f) => {
    (f.bills || []).forEach((b) => {
      const item = { b: b, fileText: f.name + (b.page != null ? ', page ' + b.page : '') };
      if (b.result === 'failed') unread.push(item);
      else if (b.result === 'read' || b.result === 'held') open.push(item);
    });
  });
  const keyOf = (b) => [String(b.account || '').replace(/[\s\-]/g, '').replace(/^0+/, '').toLowerCase(), b.start, b.end].join('|');
  const baseline = (accounts || []).filter((a) => a.baseline);
  const used = new Set();
  shown.forEach((s) => {
    const r = s.r;
    const hit = open.find((o) => _acctFuzzyMatch(o.b.account, r.account) && overlap(o.b.start, o.b.end, r.from, r.to));
    if (hit) {
      s.fileText = hit.fileText;
      s.found = true;
      used.add(keyOf(hit.b));
      return;
    }
    // The proof: the file holds a bill of the same building (any of its accounts) for the same dates, and one of its pages has no text.
    const siblings = (accounts || []).filter((a) => a.bldgId === r.bldgId);
    const blankFile = files.find((f) => (f.blank || []).length && (f.bills || []).some((b) => siblings.some((a) => _acctFuzzyMatch(b.account, a.account)) && overlap(b.start, b.end, r.from, r.to)));
    // A file that holds only a SAVED bill of the same account and dates holds the other meter of the account.
    const otherFile = files.find((f) => (f.bills || []).some((b) => _acctFuzzyMatch(b.account, r.account) && overlap(b.start, b.end, r.from, r.to)));
    s.fileText = blankFile
      ? blankFile.name + ', page' + (blankFile.blank.length > 1 ? 's ' : ' ') + blankFile.blank.join(', ') + ' of ' + blankFile.pages + ' has no readable text'
      : otherFile ? otherFile.name + ' has only the other meter of this account'
      : folder.complete ? 'Not in the folder' : 'Not found yet';
  });
  const extra = [];
  open.forEach((o) => {
    const acct = baseline.find((a) => _acctFuzzyMatch(o.b.account, a.account));
    if (!acct || used.has(keyOf(o.b))) return;
    used.add(keyOf(o.b));
    extra.push({ bldgName: acct.bldgName, utilities: [acct.commodity || o.b.commodity], account: acct.account, dates: fmtDate(o.b.start) + ' to ' + fmtDate(o.b.end), fileText: o.fileText, found: true });
  });
  unread.forEach((o) => {
    const acct = baseline.find((a) => _acctFuzzyMatch(o.b.account, a.account));
    if (o.b.account && !acct) return;
    extra.push({ bldgName: acct ? acct.bldgName : 'Not known', utilities: [acct ? acct.commodity : 'Not known'], account: acct ? acct.account : 'Not known', dates: 'Could not be read', fileText: o.fileText, found: true });
  });
  return shown.concat(extra);
}
function billsToUploadHtml(projList, projId, rows, folder, folderBusy, reading) {
  const options = projList
    .map((p) => '<option value="' + _escHtml(String(p.id)) + '"' + (String(p.id) === String(projId) ? ' selected' : '') + '>' + _escHtml(p.name) + '</option>')
    .join('');
  const head =
    '<div class="ud-upl-head"><span class="ud-upl-title">Bills to upload (' + rows.length + ')</span>' +
    '<select class="fs" aria-label="Project" onchange="renderBillsToUpload(this.value)">' + options + '</select>' +
    '<button type="button" class="btn btn-ghost" id="pdfUploadFolderBtn" onclick="billsFolderPick()"' + (folderBusy ? ' disabled' : '') + '>' +
    _escHtml(folderBusy || 'Check bills folder') + '</button></div>';
  // How far the folder was read, and the choice to read the older files.
  const scope = folder && folder.scope;
  const note = reading
    ? '<div class="ud-upl-note">Reading ' + _escHtml(reading) + '</div>'
    : scope
    ? '<div class="ud-upl-note">' + (Number(scope.read) === 1 ? '1 file was read.' : (Number(scope.read) || 0) + ' files were read.') +
      (scope.since ? ' Files older than ' + _escHtml(fmtDate(scope.since)) + ' were not read. <button type="button" class="btn btn-ghost" onclick="billsFolderPick(true)"' + (folderBusy ? ' disabled' : '') + '>Check older files too</button>' : '') + '</div>'
    : '';
  if (!rows.length) return head + note + '<div>No baseline bills are missing.</div>';
  return (
    head +
    note +
    '<div class="ud-upl-outer"><table class="ud-upl-tbl"><thead><tr><th>Building</th><th>Utility</th><th>Account</th><th>Service dates</th><th>File</th></tr></thead><tbody>' +
    rows
      .map(
        (r) =>
          '<tr><td>' + _escHtml(r.bldgName) + '</td><td>' + _escHtml(r.utilities.join(', ')) + '</td><td>' + _escHtml(r.account) + '</td><td>' +
          _escHtml(r.dates) + '</td><td>' + _escHtml(r.fileText) + '</td></tr>',
      )
      .join('') +
    '</tbody></table></div>'
  );
}
// The stored folder check of a project (the key is in app/sync-classification.js, so every signed-in user sees it).
function billsToUploadFolderKey(projId) {
  return 'en_bills_folder_' + projId;
}
// The check that the page shows: the one that runs now (so each result shows as soon as it is found), else the stored one.
function billsToUploadFolderRecord(projId) {
  return _uplCheckState && String(_uplCheckState.projId) === String(projId) ? _uplCheckState.rec : sget(billsToUploadFolderKey(projId), null);
}
// The check with each unsaved bill judged again now by the ONE duplicate check (_pdfBillsSavedState), so a bill that
// was saved after the check is 'saved' and gives no row.
async function billsToUploadFolderState(rec) {
  if (!rec || !rec.files) return null;
  const list = [];
  Object.keys(rec.files).forEach((h) => (rec.files[h].bills || []).forEach((b) => {
    if (b.result === 'read' || b.result === 'held') list.push(b);
  }));
  const saved = list.length ? await _pdfBillsSavedState(list.map((b) => ({ account: b.account, start: b.start, end: b.end, commodity: b.commodity, meter: '' }))) : [];
  const flag = new Map(list.map((b, i) => [b, saved[i]]));
  const copy = Object.assign({}, rec, { files: {} });
  Object.keys(rec.files).forEach((h) => {
    copy.files[h] = Object.assign({}, rec.files[h], { bills: (rec.files[h].bills || []).map((b) => (flag.get(b) ? Object.assign({}, b, { result: 'saved' }) : b)) });
  });
  return copy;
}
let _uplDrawToken = 0; // a newer draw makes an older one stop
let _uplCheckState = null; // while a folder check runs: { projId, text, rec }
let _uplLastFiles = null; // the files of the last folder that was chosen (for "Check older files too")
async function renderBillsToUpload(chosenId) {
  const box = document.getElementById('pdfUploadList');
  if (!box) return;
  if (chosenId) _pdfUploadProjId = chosenId;
  const wanted = String(_pdfUploadProjId || window._activeProjId || '');
  const proj = projects.find((p) => String(p.id) === wanted) || projects[0];
  if (!proj) {
    box.innerHTML = '';
    return;
  }
  const token = ++_uplDrawToken;
  const stored = billsToUploadFolderRecord(proj.id);
  const folder = stored ? await billsToUploadFolderState(stored) : null;
  if (token !== _uplDrawToken) return;
  const rows = billsToUploadWithFolder(billsToUploadRows(proj.id), folder, billsToUploadAccounts(proj.id));
  box.innerHTML = billsToUploadHtml(projects, proj.id, rows, folder, _uplCheckState && String(_uplCheckState.projId) === String(proj.id) ? _uplCheckState.text : '', _uplCheckState && _uplCheckState.reading);
}
// The button "Check bills folder" (and "Check older files too"): the user picks the folder (subfolders included; Firefox has no other way).
let _uplPickOlder = false;
function billsFolderPick(olderToo) {
  if (_uplCheckState) return;
  _uplPickOlder = !!olderToo;
  if (olderToo && _uplLastFiles) {
    billsFolderCheck(_uplLastFiles, true);
    return;
  }
  let input = document.getElementById('pdfUploadFolderInput');
  if (!input) {
    input = document.createElement('input');
    input.type = 'file';
    input.id = 'pdfUploadFolderInput';
    input.setAttribute('webkitdirectory', '');
    input.multiple = true;
    input.style.display = 'none';
    input.addEventListener('change', () => {
      const files = Array.from(input.files || []);
      input.value = '';
      billsFolderCheck(files, _uplPickOlder);
    });
    document.body.appendChild(input);
  }
  input.click();
}
// What one PDF of the folder holds: { name, modified, read, pages, blank, bills: [{ account, commodity, start, end, page, result }] }.
// A file the site knows with all its bills saved is not read. Else the EXISTING reader reads it (text layer first, OCR only for a page
// with no text layer) and the ONE duplicate check judges each bill. `pages` and `blank` (the pages with no readable text) come from the
// reader's own page callback. The reader sets page state (the window._pdf* values): they are put back, so nothing on the page, in the
// queue or in the saved data changes.
async function billsFolderReadFile(file, hash, rows, accounts) {
  const entry = { name: file.name, modified: file.lastModified || 0, bills: [] };
  const prior = await _pdfPriorExtraction(hash);
  // Skipped when all its bills are saved, unless it holds a bill of a missing one's building and dates (its pages must be looked at).
  const near = (prior ? prior.rows : []).some((pr) => (rows || []).some((r) => (accounts || []).some((a) => a.bldgId === r.bldgId && _acctFuzzyMatch(pr.account, a.account)) && billsToUploadOverlap(toIsoDate(pr.start), toIsoDate(pr.end), r.from, r.to)));
  if (prior && prior.rows.length && !near && prior.rows.every((r) => r.saved || r.result === 'not a bill')) return entry;
  entry.read = true;
  const keep = {};
  Object.keys(window).filter((k) => k.indexOf('_pdf') === 0).forEach((k) => (keep[k] = window[k]));
  const textOf = new Map();
  try {
    const out = await extractBillsFromPdfBytes(new Uint8Array(await file.arrayBuffer()), {
      gates: true,
      onPageText: (i, text, n) => {
        entry.pages = n;
        textOf.set(i + 1, String(text || '').trim().length);
      },
    });
    entry.blank = [...textOf.keys()].filter((p) => textOf.get(p) < 20).sort((a, b) => a - b);
    if (!entry.blank.length) delete entry.blank;
    // A page with no account number is a rate document or an example, not a bill (the reader marks both 'failed'): no row.
    const found = out.bills.filter((b) => b && _pdfExtractionResultOf(b).result !== 'not a bill' && !(_pdfExtractionResultOf(b).result === 'failed' && !b.AccountNumber));
    const open = found.filter((b) => _pdfExtractionResultOf(b).result !== 'failed');
    const saved = open.length
      ? await _pdfBillsSavedState(open.map((b) => ({ account: b.AccountNumber, start: b.BillingPeriodStart, end: b.BillingPeriodEnd || b.DeliveryDate, commodity: b.Commodity, meter: b.MeterNumber })))
      : [];
    entry.bills = found.map((b) => {
      const i = open.indexOf(b);
      return {
        account: b.AccountNumber || '',
        commodity: b.Commodity || '',
        start: toIsoDate(b.BillingPeriodStart || b.DeliveryDate) || '',
        end: toIsoDate(b.BillingPeriodEnd || b.DeliveryDate) || '',
        page: _pdfBillPage(b),
        result: i >= 0 && saved[i] ? 'saved' : _pdfExtractionResultOf(b).result,
      };
    });
  } catch (e) {
    entry.bills = [{ account: '', commodity: '', start: '', end: '', page: null, result: 'failed' }];
  } finally {
    Object.keys(window).filter((k) => k.indexOf('_pdf') === 0 && !(k in keep)).forEach((k) => delete window[k]);
    Object.keys(keep).forEach((k) => (window[k] = keep[k]));
  }
  return entry;
}
// The check of a folder for the project of the list. Not every file is read: only files saved on or after the first day of the oldest
// missing bill, newest first, and only until each missing bill has a file (olderToo reads the older files as well). A file with a
// content hash that the stored check already holds is not read again. Each result shows at once. The button shows "Checking 3 of 12";
// the page stays usable.
async function billsFolderCheck(files, olderToo) {
  const proj = projects.find((p) => String(p.id) === String(_pdfUploadProjId || window._activeProjId || '')) || projects[0];
  const pdfs = files.filter((f) => /\.pdf$/i.test(f.name));
  if (!proj || !pdfs.length || _uplCheckState) return;
  _uplLastFiles = files;
  const accounts = billsToUploadAccounts(proj.id);
  const rows = billsToUploadRows(proj.id);
  const since = olderToo || !rows.length ? '' : rows.map((r) => r.from).sort()[0];
  const sinceMs = since ? new Date(since + 'T00:00:00').getTime() : 0;
  const cands = pdfs.filter((f) => !sinceMs || f.lastModified >= sinceMs).sort((a, b) => b.lastModified - a.lastModified);
  const key = billsToUploadFolderKey(proj.id);
  const old = sget(key, null);
  const names = new Set(pdfs.map((f) => f.name));
  const rec = { checkedAt: new Date().toISOString(), complete: false, scope: { read: 0, since: since }, files: {} };
  Object.keys((old && old.files) || {}).forEach((h) => {
    if (names.has(old.files[h].name)) rec.files[h] = old.files[h]; // a file that left the folder leaves the check
  });
  _uplCheckState = { projId: proj.id, text: 'Checking 0 of ' + cands.length, rec: rec };
  const countRead = () => Object.keys(rec.files).filter((h) => rec.files[h].read).length;
  try {
    for (let i = 0; i < cands.length; i++) {
      const folder = await billsToUploadFolderState(rec);
      if (billsToUploadWithFolder(rows, folder, accounts).filter((r) => r.r).every((r) => r.found)) break; // each missing bill has a file
      _uplCheckState.text = 'Checking ' + (i + 1) + ' of ' + cands.length;
      const btn = document.getElementById('pdfUploadFolderBtn');
      if (btn) {
        btn.textContent = _uplCheckState.text;
        btn.disabled = true;
      }
      const hash = (await _pdfFileKey(cands[i])) || cands[i].name + '|' + cands[i].size;
      if (!rec.files[hash]) {
        _uplCheckState.reading = cands[i].name; // shown before the read starts
        await renderBillsToUpload();
        rec.files[hash] = await billsFolderReadFile(cands[i], hash, rows, accounts);
        _uplCheckState.reading = '';
        rec.scope.read = countRead();
        await sset(key, rec); // a closed or crashed tab keeps the files already read
      }
      rec.scope.read = countRead();
      await renderBillsToUpload();
    }
    rec.complete = true;
  } finally {
    rec.scope.read = countRead();
    try {
      await sset(key, rec);
    } finally {
      _uplCheckState = null;
      renderBillsToUpload();
    }
  }
}
// Bills change (edit, import, delete) -> saveUtilityData -> the badges in the left list are drawn again.
let _udBadgeRefreshTimer = null;
function udScheduleBadgeRefresh() {
  if (_udBadgeRefreshTimer || typeof document === 'undefined') return;
  _udBadgeRefreshTimer = setTimeout(() => {
    _udBadgeRefreshTimer = null;
    if (document.getElementById('udNavList') && typeof renderUDProjList === 'function') renderUDProjList();
    if (typeof renderSidebarFolders === 'function') renderSidebarFolders();
    udRefreshMeterPills();
    renderBillsToUpload();
    if (typeof renderProjUDBldgNav === 'function') {
      document.querySelectorAll('[id^="proj-ud-bldg-nav-"]').forEach((n) => {
        const pid = n.id.replace('proj-ud-bldg-nav-', '');
        renderProjUDBldgNav(pid);
      });
    }
  }, 0);
}

// Draw the meter pills again in every open Utility Data view (standalone and project tab) for its selected building.
function udRefreshMeterPills() {
  const prevProj = udSelProjId;
  const prevBldg = udSelBldgId;
  const prevWrap = window._udActiveWrap;
  try {
    document.querySelectorAll('.ma-meter-pills').forEach((el) => {
      const wrap = el.closest('[id^="proj-ud-body-"]') || el.closest('#udDetailWrap');
      if (!wrap) return;
      const em = wrap.id.match(/^proj-ud-body-(\d+)$/);
      if (em) {
        udSelProjId = Number(em[1]);
        udSelBldgId = projUDSelBldg[udSelProjId] || udSelBldgId;
      } else {
        udSelProjId = prevProj;
        udSelBldgId = prevBldg;
      }
      const b = getUDBldg(udSelProjId, udSelBldgId);
      if (!b) return;
      const meters = (b.meters || []).filter((m) => isShownCommodity(udSelProjId, m.commodity));
      const curMid = _getActiveMid(wrap);
      if (!meters.length || !meters.find((m) => m.id === curMid)) return; // renderUDDetail handles these cases
      window._udActiveWrap = wrap;
      el.innerHTML = udMeterPillsHtml(meters, b, curMid);
    });
  } finally {
    udSelProjId = prevProj;
    udSelBldgId = prevBldg;
    window._udActiveWrap = prevWrap;
  }
}

function renderUDProjList() {
  const el = document.getElementById('udNavList');
  if (!el) return;
  if (!projects.length) {
    el.innerHTML = '<div class="ud-empty"><div class="ud-empty-ico">📁</div>No projects yet</div>';
    return;
  }
  let html = '';
  projects.forEach((p) => {
    const bldgs = getUDBldgs(p.id);
    const projActive = p.id === udSelProjId ? ' active' : '';
    // Flagged BILLS in this project: the ONE shared flag function (computations/bill-flags.js).
    const _pFlags = computeProjectFlagSummary(bldgs, (m) => isBaselineExcluded(p.id, m.id));
    const _pBadge = udFlagBadgeHtml(
      _pFlags,
      _pFlags.firstFlagged && { pid: p.id, bldgId: _pFlags.firstFlagged.bldgId, meterId: _pFlags.firstFlagged.meterId },
    );
    html += `<div class="ud-nav-proj-item${projActive}" onclick="udSelectProj(${p.id})">
            <span style="font-size:14px;flex-shrink:0">${getFacilityIcon(p.type)}</span>
            <span class="ud-nav-proj-name" title="${_escHtml(p.name)}">${_escHtml(p.name)}</span>
            ${_pBadge}
            ${bldgs.length ? `<span class="ud-nav-proj-count" title="${bldgs.length} building${bldgs.length === 1 ? '' : 's'}">${bldgs.length}</span>` : ''}
          </div>`;
    // If this project is selected, show its buildings inline underneath
    if (p.id === udSelProjId) {
      if (!bldgs.length) {
        html += `<div style="padding:6px 14px 0 30px;font-size:11px;color:var(--text3)">No buildings</div>`;
      } else {
        const _noZipCt = bldgs.filter((b) => !_weatherZipFor(p.id, b.id)).length;
        if (_noZipCt)
          html += `<div class="ud-nav-bldg-meta" style="padding:6px 14px 0 30px;color:var(--warn)">${_noZipCt} building${_noZipCt === 1 ? ' has' : 's have'} no ZIP code: weather cannot load</div>`;
        bldgs.forEach((b) => {
          const _totalMCount = (b.meters || []).length;
          const blBadge = udBuildingBaselineChipHtml(p.id, b);
          // Flagged BILLS in this building: the ONE shared flag function (computations/bill-flags.js).
          const _bFlags = _pFlags.byBuilding[b.id]; // computeProjectFlagSummary above ran computeBuildingFlagSummary(b)
          const flagBadge = udFlagBadgeHtml(
            _bFlags,
            _bFlags.firstFlaggedMeterId !== null && { pid: p.id, bldgId: b.id, meterId: _bFlags.firstFlaggedMeterId },
          );
          const _bGaps = computeBuildingGaps(b, (m) => isBaselineExcluded(p.id, m.id));
          const gapChip = udGapTextHtml(_bGaps, _bGaps.length && { pid: p.id, bldgId: b.id, meterId: _bGaps[0].meterId, later: _bGaps[0].later }, 'bldg');
          const bldgActive = b.id === udSelBldgId ? ' active' : '';
          html += `<div class="ud-nav-bldg-item${bldgActive}" onclick="udSelectBldg('${b.id}')">
                  <div style="flex:1;min-width:0">
                    <div class="ud-nav-bldg-name" title="${_escHtml(b.name)}">${_escHtml(b.name)}</div>
                    <div class="ud-nav-bldg-meta">${b.sqft ? Number(b.sqft).toLocaleString() + ' sf · ' : ''}${_totalMCount} meter${_totalMCount !== 1 ? 's' : ''} ${blBadge}${flagBadge ? ' ' + flagBadge : ''}${gapChip ? ' · ' + gapChip : ''}</div>
                  </div>
                  <div class="ud-nav-bldg-actions">
                    <button class="btn btn-ghost btn-sm" style="padding:1px 5px;font-size:11px" onclick="event.stopPropagation();openBldgModal('${b.id}')" title="Edit">✏️</button>
                    <button class="btn-del" onclick="event.stopPropagation();deleteBuilding('${b.id}')" title="Delete">✕</button>
                  </div>
                </div>`;
        });
      }
      html += bldgAddImportButtonsHTML(p.id);
    }
  });
  el.innerHTML = html;
}

let _udProjPanel = null; // 'baseline'|'savproj'|'perf'|null
const _ppYearByProj = {}; // the year of the project Performance panel (the list "Savings year", shown from the second year with savings on); empty = the newest year

function udSelectProj(pid) {
  udSelProjId = pid;
  window._activeProjId = pid;
  udSelBldgId = null;
  udActiveMid = null;
  _udProjPanel = null;
  saveUDSession();
  renderUDProjList();
  renderUDDetail();
  // Show project panel bar
  const bar = document.getElementById('udProjPanelBar');
  const barTitle = document.getElementById('udProjPanelBarTitle');
  const p = projects.find((x) => x.id === pid);
  if (bar) {
    bar.style.display = 'flex';
  }
  if (barTitle && p) barTitle.textContent = p.name;
}

function udSelectBldg(bid) {
  if (udSelBldgId !== bid) _openMeterIds.clear();
  udSelBldgId = bid;
  udActiveMid = null;
  saveUDSession();
  // Fire-and-forget: append missing weather months for every ZIP of this project (computations/weather-refresh.js)
  wddRefreshProjectWeather(udSelProjId);
  // Close any open project panel
  if (_udProjPanel) {
    _udProjPanel = null;
    const content = document.getElementById('udProjPanelContent');
    if (content) {
      content.style.display = 'none';
      content.innerHTML = '';
    }
    const wrap = document.getElementById('udDetailWrap');
    if (wrap) wrap.style.display = '';
    [
      'ud-proj-baseline-btn',
      'ud-proj-savproj-btn',
      'ud-proj-perf-btn',
      'ud-proj-compare-btn',
      'ud-proj-audit-btn',
    ].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) {
        btn.style.borderColor = '';
        btn.style.color = '';
      }
    });
  }
  saveUDSession();
  renderUDProjList();
  renderUDDetail();
}

function toggleUDProjPanel(key) {
  _udProjPanel = _udProjPanel === key ? null : key;
  const map = {
    baseline: 'ud-proj-baseline-btn',
    savproj: 'ud-proj-savproj-btn',
    perf: 'ud-proj-perf-btn',
    compare: 'ud-proj-compare-btn',
    audit: 'ud-proj-audit-btn',
  };
  Object.entries(map).forEach(([k, id]) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.style.borderColor = _udProjPanel === k ? 'var(--em)' : '';
    btn.style.color = _udProjPanel === k ? 'var(--em)' : '';
  });
  const content = document.getElementById('udProjPanelContent');
  const wrap = document.getElementById('udDetailWrap');
  const bldgHdr = document.getElementById('udDetailHdr');
  if (!content) return;
  if (!_udProjPanel) {
    // Close: restore normal meter view
    content.style.display = 'none';
    content.innerHTML = '';
    if (wrap) wrap.style.display = '';
    if (bldgHdr && udSelBldgId) bldgHdr.style.display = 'flex';
    return;
  }
  // Open: hide meter wrap and building header, show panel full-height
  if (wrap) wrap.style.display = 'none';
  if (bldgHdr) bldgHdr.style.display = 'none';
  content.style.display = 'block';
  content.style.maxHeight = 'none';
  content.style.overflowY = 'auto';
  content.innerHTML = '<div style="padding:20px;font-size:12px;color:var(--text2)">Aggregating project data...</div>';
  requestAnimationFrame(() => renderUDProjAggPanel(content));
}

// Display formatters shared by more than one pane of this file (2026-12-02, audit N-H10): each was a local copy, identical text, in
// the Baseline Data pane (renderBuildingStatsPane) and the Meter Data pane (renderMeterDataPane), or in both baseline pill builders.
const _udFmtCurrency = (v, d = 2) =>
  v != null ? '$' + v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
const _udFmtCurrency5 = (v) =>
  v != null ? '$' + v.toLocaleString('en-US', { minimumFractionDigits: 5, maximumFractionDigits: 5 }) : '—';
// 4 decimals, null or NaN shows as a dash
const _udFmtNumber4 = (v) =>
  v == null || isNaN(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
// $#,##0.00 - cost
const _udFmtCostCell = (v) =>
  v == null || isNaN(v)
    ? '—'
    : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// $#,##0.00000 - kWh rate (5 decimal)
const _udFmtRate5 = (v) =>
  v == null || isNaN(v)
    ? '—'
    : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 5, maximumFractionDigits: 5 });
// $#,##0.000 - kW rate (3 decimal)
const _udFmtRate3 = (v) =>
  v == null || isNaN(v)
    ? '—'
    : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
// % with 1 decimal
const _udFmtPct1 = (v) =>
  v == null || isNaN(v)
    ? '—'
    : (v * 100).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
const _udTd = (v, cls = '') => `<td${cls ? ' class="' + cls + '"' : ''}>${v}</td>`;
const _udFmtDollarChart = (v) => '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const _udFmtRatePill = (v) => (v != null ? '$' + v.toFixed(v < 0.1 ? 5 : 4) : null);
const _udFmtKwRatePill = (v) => (v != null ? '$' + v.toFixed(2) : null);
function _udBaselineSpan(rows) {
  return rows.length ? rows[0].label + ' to ' + rows[rows.length - 1].label : 'No baseline';
}

function aggBaseMoMapForBldgs(bldgs, basis, projId) {
  const moBase = {};
  for (let i = 0; i < 12; i++) moBase[i] = 0;
  const pid = projId != null ? projId : udSelProjId;
  bldgs.forEach((b) => {
    const wxByYm = getWeatherForBuilding(pid, b.id).byYm; // the building weather, the same rows every reader gets
    (b.meters || []).forEach((m) => {
      // The meters the savings count (computations/savings.js:1254): in the baseline and in a calculated commodity.
      if (isBaselineExcluded(pid, m.id) || !isCalcCommodity(pid, m.commodity)) return;
      const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
      const incl = m.inclusive !== false;
      const bl = m.baseline;
      if (!bl || !bl.months || bl.months.length < 3) return;
      const savedReg = m._reg;
      const base = getMeterBaselineMonths(m, bills, incl, basis, wxByYm); // the ONE owner of the baseline cost of a meter-month
      m._reg = savedReg; // restore — aggBaseMoMapForBldgs must not clobber the report's regression
      if (!base) return;
      for (let mo = 0; mo < 12; mo++) moBase[mo] += (base.byMo[mo] || {}).cost || 0;
    });
  });
  return moBase;
}

/* ─────────────────────────────────────────────────────────────
   "All Buildings" Project Baseline section (2026-09-22) — lists EVERY
   building in the project, including buildings whose meters are all
   baselineInclude:false and buildings with no bills at all. Every number
   comes from getMeterBaselineTotals()/buildMoMap (computations/
   normalization.js, the single source of truth) — no independent summing
   math is introduced here, only aggregation of already-canonical per-meter
   totals. baselineInclude:false excludes a meter from SAVINGS only — it
   never hides the meter or building from this view.
   ───────────────────────────────────────────────────────────── */
const _UD_AB_MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// First non-empty meter baseline (>=3 months) found across the project — used
// as the fallback baseline period for a meter that has no baseline of its own,
// per the task spec: "if the meter has its own months, use those [otherwise]
// compute their baseline ... over the project's baseline months".
function _udProjBaselineMonthsFallback(bldgs) {
  for (const b of bldgs) {
    for (const m of b.meters || []) {
      if (m.baseline && m.baseline.months && m.baseline.months.length >= 3) return m.baseline.months;
    }
  }
  return null;
}

// Per-meter baseline totals for the All Buildings panel. Always calls
// getMeterBaselineTotals() — the single source of truth — either against the
// meter's own baseline.months, or (if it has none) a shallow clone carrying
// the project's fallback months, never a hand-rolled sum.
function _udMeterBaselineForAllBldgs(m, projectMonths, weatherByYm, projId) {
  const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
  const incl = m.inclusive !== false;
  const ownMonths = !!(m.baseline && m.baseline.months && m.baseline.months.length >= 3);
  const usedProjectMonths = !ownMonths && !!projectMonths;
  const effMeter =
    ownMonths || !usedProjectMonths
      ? m
      : Object.assign({}, m, { baseline: Object.assign({}, m.baseline, { months: projectMonths }) });
  const costBasis = getProjectCostBasis(projId); // the meter's own project, never the project selected on screen
  const totals = getMeterBaselineTotals(effMeter, bills, incl, costBasis, weatherByYm);
  const effMonths = ownMonths ? m.baseline.months.slice() : usedProjectMonths ? projectMonths.slice() : [];
  let moMap = null;
  // the ONE owner path: getMeterBaselineMonths builds (or reads the stored) map and the norm rows; no second buildMoMap here
  const base = bills.length && effMonths.length ? getMeterBaselineMonths(effMeter, bills, incl, costBasis, weatherByYm) : null;
  if (base) moMap = getMeterBaselineMap(effMeter, base.map, costBasis); // the baseline use and cost of each month
  return {
    m,
    effMeter,
    bills,
    incl,
    totals,
    moMap,
    base,
    effMonths,
    ownMonths,
    usedProjectMonths,
    hasBills: bills.length > 0,
    hasBaseline: !!(m.baseline && m.baseline.months && m.baseline.months.length >= 3),
    included: !isBaselineExcluded(udSelProjId, m.id),
    trust: getBaselineTrustState(m),
  };
}

function _udBuildingSavingsStatus(meterDetails) {
  if (!meterDetails.length || !meterDetails.some((d) => d.hasBills)) return { included: false, reason: 'no bills' };
  if (!meterDetails.some((d) => d.included)) return { included: false, reason: 'excluded on Utility Data' };
  if (!meterDetails.some((d) => d.included && d.hasBaseline)) return { included: false, reason: 'no baseline months' };
  return { included: true, reason: null };
}

// P0 35105124 fast-follow (2026-09-24): only meters actually counted in
// savings (d.included, per isBaselineExcluded()) gate this badge — mirrors
// the building-header "X of Y meters frozen" badge's own rule (line ~3230
// above: "Y is meters that actually have bill data -- the only ones
// baselines apply to"). Before this fix, ANY meter with a baseline.months
// array counted here, including meters excluded from savings (Water/Sewer/
// Stormwater submeters, stray zero-usage duplicate meters) that were never
// explicitly saved and never will be, since they don't drive any displayed
// number. One such excluded meter permanently pinned the whole building at
// "Auto-inherited — not frozen" even after every meter that actually feeds
// the Project Baseline $ totals was explicitly saved and frozen -- this is
// the repro Matt reported: Client A's High School and Middle School showed
// "Not Frozen" here while their Electric/Gas meters were already frozen
// (confirmed both by the per-meter chips on this same panel and by the
// building-header badge, which already excluded these meters correctly).
function _udBuildingFreezeState(meterDetails) {
  const withBaseline = meterDetails.filter((d) => d.hasBaseline && d.included);
  if (!withBaseline.length) return 'No baseline';
  return withBaseline.every((d) => d.trust === 'frozen') ? 'Frozen' : 'Auto-inherited — not frozen';
}

function _udFmtPeriodLabel(meterDetails) {
  const monthSets = meterDetails.map((d) => d.effMonths).filter((mm) => mm && mm.length);
  if (!monthSets.length) return null;
  const fmt = (ym) => {
    const p = ym.split('-');
    return _UD_AB_MN[parseInt(p[1], 10) - 1] + ' ' + p[0];
  };
  const flat = []
    .concat(...monthSets)
    .slice()
    .sort();
  const distinct = new Set(monthSets.map((mm) => mm.slice().sort().join(',')));
  return { label: fmt(flat[0]) + ' – ' + fmt(flat[flat.length - 1]), mixed: distinct.size > 1 };
}

// Aggregates one building's meters (included AND excluded) into row totals.
// Commodity sums are plain reduces over each meter's already-canonical
// getMeterBaselineTotals() output — not a new baseline computation.
function _udBuildingAllBaseline(b, projectMonths, projId) {
  // projId = the building's project: its weather and cost setting (never the project selected on screen)
  const meterDetails = (b.meters || []).map((m) => _udMeterBaselineForAllBldgs(m, projectMonths, getWeatherForBuilding(projId, b.id).byYm, projId));
  const isElec = (d) => d.m.commodity === 'Electric';
  const isGas = (d) => d.m.commodity === 'Gas';
  const isProp = (d) => d.m.commodity === 'Propane';
  const kwh = meterDetails.filter(isElec).reduce((s, d) => s + (d.totals.kwh || 0), 0);
  const kw = meterDetails.filter(isElec).reduce((s, d) => s + (d.totals.billedKW || 0), 0);
  const therms = meterDetails.filter(isGas).reduce((s, d) => s + (d.totals.therms || 0), 0);
  const gallons = meterDetails.filter(isProp).reduce((s, d) => s + (d.totals.gallons || 0), 0);
  const cost = meterDetails.reduce((s, d) => s + (d.totals.cost || 0), 0);
  const monthCount = meterDetails.reduce((mx, d) => Math.max(mx, d.totals.months || 0), 0) || 12;
  const kBtu = computeKBtu(kwh, therms, gallons);
  const sqft = parseFloat(b.sqft) || 0;
  const eui = sqft > 0 && kBtu > 0 ? computeBaselineEUI(kBtu, monthCount, sqft) : 0;
  return {
    b,
    meterDetails,
    kwh,
    kw,
    therms,
    cost,
    eui,
    status: _udBuildingSavingsStatus(meterDetails),
    freeze: _udBuildingFreezeState(meterDetails),
    period: _udFmtPeriodLabel(meterDetails),
    hasAnyBills: meterDetails.some((d) => d.hasBills),
  };
}

// Expand/collapse for the All Buildings table — a building row reveals its
// meter rows; a meter row reveals its 12 baseline-month rows. Both levels
// share this one toggle keyed by a data-udab-toggle id.
function _udToggleAllBldgRow(id) {
  document.querySelectorAll('[data-udab-toggle="' + id + '"]').forEach((r) => {
    r.style.display = r.style.display === 'none' ? '' : 'none';
  });
}

function _udMeterMonthRowsHtml(d, mrid) {
  if (!d.moMap || !d.effMonths || !d.effMonths.length) return '';
  const $f = (v, dd = 2) =>
    v != null
      ? '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dd, maximumFractionDigits: dd })
      : '—';
  const $n = (v, dd = 0) =>
    v != null ? v.toLocaleString('en-US', { minimumFractionDigits: dd, maximumFractionDigits: dd }) : '—';
  return d.effMonths
    .slice()
    .sort()
    .map((ym) => {
      const p = ym.split('-');
      const moIdx = parseInt(p[1], 10) - 1;
      const e = d.moMap.elecByMo[moIdx],
        g = d.moMap.gasByMo[moIdx];
      const cost = e ? e.totalCost : g ? g.cost : null;
      return `<tr data-udab-toggle="${mrid}" style="display:none">
        <td style="padding:4px 10px 4px 46px;font-size:11px;color:var(--text2);border-bottom:1px solid var(--border)">${_UD_AB_MN[moIdx]} ${p[0]}</td>
        <td style="padding:4px 10px;text-align:right;font-family:var(--mono);font-size:11px;color:var(--em2);border-bottom:1px solid var(--border)">${e ? $n(e.kwh) : ''}</td>
        <td style="padding:4px 10px;text-align:right;font-family:var(--mono);font-size:11px;border-bottom:1px solid var(--border)">${e ? $n(e.billedKW, 1) : ''}</td>
        <td style="padding:4px 10px;text-align:right;font-family:var(--mono);font-size:11px;color:var(--warn);border-bottom:1px solid var(--border)">${g ? $n(g.therms) : ''}</td>
        <td style="padding:4px 10px;text-align:right;font-family:var(--mono);font-size:11px;border-bottom:1px solid var(--border)" colspan="4">${$f(cost)}</td>
      </tr>`;
    })
    .join('');
}

function _udRenderAllBuildingsBaselineSection(rows, allTotals, includedTotals) {
  const $f = (v, d = 0) =>
    v != null ? '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
  const $n = (v, d = 0) =>
    v != null ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
  const th =
    'position:sticky;top:0;z-index:var(--z-sticky-head);padding:6px 10px;text-align:right;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:var(--text2);background:var(--s1);border:1px solid var(--border2);white-space:nowrap';
  const thL = th.replace('text-align:right', 'text-align:left');
  const td = (color = 'var(--text)') =>
    `padding:6px 10px;text-align:right;font-family:var(--mono);font-size:12px;color:${color};border:1px solid var(--border);white-space:nowrap`;

  const bldgRowsHtml = rows
    .map((r, i) => {
      const rid = 'udab' + i;
      const statusColor = r.status.included ? 'var(--em)' : 'var(--text2)';
      const statusText = _escHtml(
        r.status.included
          ? 'Included in savings'
          : 'Not included in savings' + (r.status.reason ? ' (' + r.status.reason + ')' : ''),
      );
      const periodTxt = _escHtml(r.hasAnyBills && r.period ? r.period.label + (r.period.mixed ? ' (mixed)' : '') : '—');
      const meterRows = r.meterDetails
        .map((d, j) => {
          const mrid = rid + '-m' + j;
          const mLabel = _escHtml(
            (d.m.name || d.m.id || d.m.commodity || 'Meter') +
              ' — ' +
              (d.m.commodity || '') +
              (d.usedProjectMonths ? ' (using project baseline period)' : ''),
          );
          const mStatusTxt = _escHtml(d.included ? 'Included in savings' : 'Excluded on Utility Data');
          const mFreezeTxt = _escHtml(
            d.trust === 'frozen' ? 'Frozen' : d.hasBaseline ? 'Auto-inherited — not frozen' : 'No baseline',
          );
          const monthsHtml = _udMeterMonthRowsHtml(d, mrid);
          return `<tr data-udab-toggle="${rid}" style="display:none">
            <td colspan="9" style="padding:0;border:1px solid var(--border)">
              <table style="width:100%;border-collapse:collapse;font-size:11px">
                <tr style="cursor:pointer" onclick="_udToggleAllBldgRow('${mrid}')">
                  <td style="padding:5px 10px 5px 28px;font-weight:600;border-bottom:1px solid var(--border)">▸ ${mLabel}</td>
                  <td style="padding:5px 10px;text-align:right;font-family:var(--mono);color:var(--em2);border-bottom:1px solid var(--border)">${d.m.commodity === 'Electric' ? $n(d.hasBills ? d.totals.kwh : null) : ''}</td>
                  <td style="padding:5px 10px;text-align:right;font-family:var(--mono);border-bottom:1px solid var(--border)">${d.m.commodity === 'Electric' ? $n(d.hasBills ? d.totals.billedKW : null, 1) : ''}</td>
                  <td style="padding:5px 10px;text-align:right;font-family:var(--mono);color:var(--warn);border-bottom:1px solid var(--border)">${d.m.commodity === 'Gas' ? $n(d.hasBills ? d.totals.therms : null) : ''}</td>
                  <td style="padding:5px 10px;text-align:right;font-family:var(--mono);border-bottom:1px solid var(--border)">${$f(d.hasBills ? d.totals.cost : null, 2)}</td>
                  <td style="padding:5px 10px;border-bottom:1px solid var(--border)"></td>
                  <td style="padding:5px 10px;font-size:11px;color:var(--text2);border-bottom:1px solid var(--border)">${mStatusTxt}</td>
                  <td style="padding:5px 10px;font-size:11px;color:var(--text2);border-bottom:1px solid var(--border)" colspan="2">${mFreezeTxt}</td>
                </tr>
                ${monthsHtml}
              </table>
            </td>
          </tr>`;
        })
        .join('');
      const bldgNameTxt = _escHtml(r.b.name || 'Building');
      const noBillsTxt = _escHtml('No bills loaded');
      const freezeTxt = _escHtml(r.hasAnyBills ? r.freeze : 'No baseline');
      return `<tr style="cursor:pointer" onclick="_udToggleAllBldgRow('${rid}')">
          <td style="padding:6px 10px;font-size:12px;font-weight:700;border:1px solid var(--border);background:var(--s2)">▸ ${bldgNameTxt}</td>
          <td style="${td()}">${periodTxt}</td>
          <td style="${td('var(--em2)')}">${$n(r.hasAnyBills ? r.kwh : null)}</td>
          <td style="${td()}">${$n(r.hasAnyBills ? r.kw : null, 1)}</td>
          <td style="${td('var(--warn)')}">${$n(r.hasAnyBills ? r.therms : null)}</td>
          <td style="${td()}">${$f(r.hasAnyBills ? r.cost : null, 2)}</td>
          <td style="${td('var(--violet)')}">${$n(r.hasAnyBills && r.eui ? r.eui : null, 1)}</td>
          <td style="padding:6px 10px;text-align:left;font-size:11px;color:${statusColor};border:1px solid var(--border)">${r.hasAnyBills ? statusText : noBillsTxt}</td>
          <td style="padding:6px 10px;text-align:left;font-size:11px;color:var(--text2);border:1px solid var(--border)">${freezeTxt}</td>
        </tr>${meterRows}`;
    })
    .join('');

  return `
    <div style="padding:16px 18px 4px;font-size:13px;font-weight:800;font-family:var(--head);color:var(--em);border-top:1px solid var(--border);margin-top:6px">📋 All Buildings — Project Baseline</div>
    <div style="padding:0 18px 8px;font-size:11px;color:var(--text2)">Every building in this project, including buildings not counted in savings. Click a row to expand meters, click a meter to expand its baseline months.</div>
    <div style="overflow-x:auto;padding:0 18px 20px;max-height:520px;overflow-y:auto"><table style="border-collapse:collapse;width:100%;font-size:12px">
      <thead><tr>
        <th style="${thL}">Building</th>
        <th style="${th}">Baseline Period</th>
        <th style="${th}">kWh</th>
        <th style="${th}">kW Total</th>
        <th style="${th}">Therms</th>
        <th style="${th}">Total Cost</th>
        <th style="${th}">Energy Use Intensity (kBtu/sf/Year)</th>
        <th style="${thL}">Savings Status</th>
        <th style="${thL}">Baseline Freeze</th>
      </tr></thead>
      <tbody>${bldgRowsHtml}</tbody>
      <tfoot>
        <tr style="background:var(--s1)">
          <td colspan="2" style="padding:6px 10px;font-size:12px;font-weight:700;border:1px solid var(--border)">All Buildings</td>
          <td style="${td('var(--em2)')};font-weight:700">${$n(allTotals.kwh)}</td>
          <td style="${td()};font-weight:700">${$n(allTotals.kw, 1)}</td>
          <td style="${td('var(--warn)')};font-weight:700">${$n(allTotals.therms)}</td>
          <td style="${td()};font-weight:700">${$f(allTotals.cost, 2)}</td>
          <td colspan="3" style="border:1px solid var(--border)"></td>
        </tr>
        <tr style="background:var(--s1)">
          <td colspan="2" style="padding:6px 10px;font-size:12px;font-weight:700;color:var(--em);border:1px solid var(--border)">Included in Savings</td>
          <td style="${td('var(--em2)')};font-weight:700">${$n(includedTotals.kwh)}</td>
          <td style="${td()};font-weight:700">${$n(includedTotals.kw, 1)}</td>
          <td style="${td('var(--warn)')};font-weight:700">${$n(includedTotals.therms)}</td>
          <td style="${td()};font-weight:700">${$f(includedTotals.cost, 2)}</td>
          <td colspan="3" style="border:1px solid var(--border)"></td>
        </tr>
      </tfoot>
    </table></div>`;
}

function renderUDProjAggPanel(content) {
  const bldgs = getUDBldgs(udSelProjId) || [];
  const projMeta = projects.find((p) => p.id === udSelProjId);
  const projName = projMeta?.name || 'Project';
  const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const $f = (v, d = 0) =>
    v != null ? '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
  const $n = (v, d = 0) =>
    v != null ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';

  if (!bldgs.length) {
    content.innerHTML =
      '<div style="padding:20px;font-size:13px;color:var(--text2)">No buildings in this project yet.</div>';
    return;
  }

  const allMeters = [];
  let totalSqft = 0;
  bldgs.forEach((b) => {
    totalSqft += parseFloat(b.sqft || 0);
    (b.meters || []).forEach((m) => {
      if (isBaselineExcluded(udSelProjId, m.id) || !isCalcCommodity(udSelProjId, m.commodity)) return; // the meters the savings count
      const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
      allMeters.push({
        m,
        bills,
        incl: m.inclusive !== false,
        bldg: b,
        isElec: m.commodity === 'Electric',
        isGas: m.commodity === 'Gas',
      });
    });
  });

  // Delegate to top-level helper
  function aggBaseMoMap() {
    return aggBaseMoMapForBldgs(bldgs, getProjectCostBasis(udSelProjId), udSelProjId);
  }

  const thS =
    'padding:6px 10px;text-align:right;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:var(--text2);background:var(--s1);border:1px solid var(--border2);white-space:nowrap';

  if (_udProjPanel === 'baseline') {
    const elecByMo = {},
      gasByMo = {},
      propaneByMo = {};
    for (let i = 0; i < 12; i++) {
      elecByMo[i] = { kwh: 0, totalCost: 0 };
      gasByMo[i] = { therms: 0, cost: 0 };
      propaneByMo[i] = { gallons: 0, cost: 0 };
    }
    allMeters.forEach(({ m, bills, incl, isElec, isGas, bldg }) => {
      const bl = m.baseline;
      if (!bl || !bl.months || bl.months.length < 3) return;
      const base = getMeterBaselineMonths(m, bills, incl, getProjectCostBasis(udSelProjId), getWeatherForBuilding(udSelProjId, bldg.id).byYm); // the ONE owner of the baseline use and cost of a meter-month
      if (!base) return;
      for (let mo = 0; mo < 12; mo++) {
        const v = base.byMo[mo];
        if (!v) continue;
        if (isElec) {
          elecByMo[mo].kwh += v.use;
          elecByMo[mo].totalCost += v.cost;
        }
        if (isGas) {
          gasByMo[mo].therms += v.use;
          gasByMo[mo].cost += v.cost;
        }
        if (m.commodity === 'Propane') {
          propaneByMo[mo].gallons += v.use;
          propaneByMo[mo].cost += v.cost;
        }
      }
    });
    const annKwh = Object.values(elecByMo).reduce((s, v) => s + v.kwh, 0);
    const annElecCost = Object.values(elecByMo).reduce((s, v) => s + v.totalCost, 0);
    const annTherms = Object.values(gasByMo).reduce((s, v) => s + v.therms, 0);
    const annGasCost = Object.values(gasByMo).reduce((s, v) => s + v.cost, 0);
    const annPropGal = Object.values(propaneByMo).reduce((s, v) => s + v.gallons, 0);
    const annPropCost = Object.values(propaneByMo).reduce((s, v) => s + v.cost, 0);
    const annTotal = annElecCost + annGasCost + annPropCost;
    const kwhRate = annKwh > 0 ? annElecCost / annKwh : 0;
    const thermRate = annTherms > 0 ? annGasCost / annTherms : 0;
    const annKbtu = computeKBtu(annKwh, annTherms, annPropGal);
    const eui = totalSqft > 0 ? annKbtu / totalSqft : 0;
    const tdS = (color = 'var(--text)') =>
      `padding:6px 10px;text-align:right;font-family:var(--mono);font-size:12px;color:${color};border:1px solid var(--border);white-space:nowrap`;
    // Month rows use the same commodities as the Annual row: a project with a propane meter gets Propane gal/$ columns (D-04).
    const _hasPropane = allMeters.some((x) => x.m.commodity === 'Propane');
    const rows = MN.map((mn, mo) => {
      const e = elecByMo[mo],
        g = gasByMo[mo],
        pr = propaneByMo[mo];
      return `<tr><td style="padding:6px 10px;font-size:12px;font-weight:600;border:1px solid var(--border);background:var(--s2)">${mn}</td>
              <td style="${tdS('var(--em2)')}">${$n(e.kwh, 0)}</td><td style="${tdS()}">${$f(e.totalCost, 2)}</td>
              <td style="${tdS('var(--warn)')}">${$n(g.therms, 0)}</td><td style="${tdS()}">${$f(g.cost, 2)}</td>
              ${_hasPropane ? `<td style="${tdS('var(--violet)')}">${$n(pr.gallons, 0)}</td><td style="${tdS()}">${$f(pr.cost, 2)}</td>` : ''}
              <td style="${tdS('var(--em)')}">${$f(e.totalCost + g.cost + pr.cost, 2)}</td></tr>`;
    }).join('');

    // All Buildings — every building in the project, including buildings with no
    // bills or entirely baselineInclude:false meters (2026-09-22). Totals row
    // "Included in Savings" reuses annKwh/annTherms/annTotal computed above (the
    // existing, unchanged, included-only scope) so it can never diverge from the
    // header strip / report / Energy Graphics numbers.
    const _udProjMonthsFallback = _udProjBaselineMonthsFallback(bldgs);
    const _udAllBldgRows = bldgs.map((b) => _udBuildingAllBaseline(b, _udProjMonthsFallback, udSelProjId));
    const _udAllTotals = {
      kwh: _udAllBldgRows.reduce((s, r) => s + (r.kwh || 0), 0),
      kw: _udAllBldgRows.reduce((s, r) => s + (r.kw || 0), 0),
      therms: _udAllBldgRows.reduce((s, r) => s + (r.therms || 0), 0),
      cost: _udAllBldgRows.reduce((s, r) => s + (r.cost || 0), 0),
    };
    const _udIncludedKW = allMeters
      .filter((x) => x.isElec)
      .reduce((s, x) => s + (getMeterBaselineTotals(x.m, x.bills, x.incl).billedKW || 0), 0);
    const _udIncludedTotals = { kwh: annKwh, therms: annTherms, cost: annTotal, kw: _udIncludedKW };
    const allBuildingsSectionHtml = _udRenderAllBuildingsBaselineSection(
      _udAllBldgRows,
      _udAllTotals,
      _udIncludedTotals,
    );

    content.innerHTML = `
            <div style="padding:14px 18px;background:var(--s2);border-bottom:1px solid var(--border)">
              <div style="font-size:14px;font-weight:800;font-family:var(--head);color:var(--em);margin-bottom:10px">📊 ${projName} — Project Baseline</div>
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px">
                ${totalSqft ? `<div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Total Sq Ft</div><div style="font-size:15px;font-weight:800">${$n(totalSqft)}</div></div>` : ''}
                <div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Annual kWh</div><div style="font-size:15px;font-weight:800;color:var(--em2)">${$n(annKwh)}</div></div>
                <div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Annual Therms</div><div style="font-size:15px;font-weight:800;color:var(--warn)">${$n(annTherms)}</div></div>
                <div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Electric Cost per Year</div><div style="font-size:15px;font-weight:800;color:var(--em2)">${$f(annElecCost)}</div></div>
                <div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Gas Cost per Year</div><div style="font-size:15px;font-weight:800;color:var(--warn)">${$f(annGasCost)}</div></div>
                <div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Total Utility Cost per Year</div><div style="font-size:15px;font-weight:800;color:var(--em)">${$f(annTotal)}</div></div>
                ${kwhRate ? `<div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Average $/kWh</div><div style="font-size:15px;font-weight:800">${$f(kwhRate, 4)}</div></div>` : ''}
                ${thermRate ? `<div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Average $/Therm</div><div style="font-size:15px;font-weight:800">${$f(thermRate, 2)}</div></div>` : ''}
                ${eui ? `<div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Site Energy Use Intensity</div><div style="font-size:15px;font-weight:800;color:var(--violet)">${$n(eui, 1)} <span style="font-size:10px;font-weight:400">kBtu/ft² per year</span></div></div>` : ''}
              </div>
            </div>
            <div style="padding:10px 18px 0">${renderBaselineChangeNotice(_udBlChangedMeters(udSelProjId, null))}${renderBaselineCalcEntry(udSelProjId, null, null)}</div>
            <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:12px">
              <thead><tr style="background:var(--s1)"><th style="${thS};text-align:left">Month</th>
                <th style="${thS}">kWh</th><th style="${thS}">Electric $</th><th style="${thS}">Therms</th><th style="${thS}">Gas $</th>${_hasPropane ? `<th style="${thS}">Propane gal</th><th style="${thS}">Propane $</th>` : ''}<th style="${thS}">Total $</th></tr></thead>
              <tbody>${rows}</tbody>
              <tfoot><tr style="background:var(--s1)">
                <td style="padding:6px 10px;font-size:12px;font-weight:700;border:1px solid var(--border)">Annual</td>
                <td style="${tdS('var(--em2)')};font-weight:700">${$n(annKwh)}</td><td style="${tdS()};font-weight:700">${$f(annElecCost, 2)}</td>
                <td style="${tdS('var(--warn)')};font-weight:700">${$n(annTherms)}</td><td style="${tdS()};font-weight:700">${$f(annGasCost, 2)}</td>
                ${_hasPropane ? `<td style="${tdS('var(--violet)')};font-weight:700">${$n(annPropGal)}</td><td style="${tdS()};font-weight:700">${$f(annPropCost, 2)}</td>` : ''}
                <td style="${tdS('var(--em)')};font-weight:700">${$f(annTotal, 2)}</td>
              </tr></tfoot>
            </table></div>
            <div style="padding:16px 18px 10px;font-size:12px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.5px">Monthly Utility Cost</div>
            <div style="padding:0 18px 20px;height:280px;position:relative"><canvas id="projBaselineChart"></canvas></div>
            ${allBuildingsSectionHtml}`;
    requestAnimationFrame(() => {
      const elecVals = MN.map((_, mo) => elecByMo[mo]?.totalCost || 0);
      const gasVals = MN.map((_, mo) => gasByMo[mo]?.cost || 0);
      const cv = document.getElementById('projBaselineChart');
      if (!cv) return;
      if (_maCharts['projBaselineChart']) _maCharts['projBaselineChart'].destroy();
      _maCharts['projBaselineChart'] = new Chart(cv, {
        type: 'bar',
        data: {
          labels: MN,
          datasets: [
            { label: 'Electric $', data: elecVals, backgroundColor: 'rgba(14,165,233,.7)', stack: 's' },
            { label: 'Gas $', data: gasVals, backgroundColor: 'rgba(245,158,11,.7)', stack: 's' },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: {
              display: true,
              position: 'top',
              labels: { color: SharedCharts.textColor(), font: { size: 11 }, boxWidth: 14, padding: 14 },
            },
            tooltip: {
              callbacks: {
                label: (ctx) =>
                  ' ' +
                  ctx.dataset.label +
                  ': $' +
                  ctx.parsed.y.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                footer: (items) =>
                  'Total: $' +
                  items
                    .reduce((s, i) => s + i.parsed.y, 0)
                    .toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
              },
            },
          },
          scales: {
            x: {
              stacked: true,
              ticks: { color: SharedCharts.textColor(), font: { size: 11 } },
              grid: { color: 'rgba(255,255,255,.08)' },
            },
            y: {
              stacked: true,
              ticks: {
                color: SharedCharts.textColor(),
                font: { size: 10 },
                callback: (v) => '$' + v.toLocaleString('en-US', { maximumFractionDigits: 0 }),
              },
              grid: { color: 'rgba(255,255,255,.10)' },
              title: { display: true, text: 'Cost ($)', color: SharedCharts.textColor(), font: { size: 11 } },
            },
          },
        },
      });
    });
  } else if (_udProjPanel === 'savproj') {
    const moBase = aggBaseMoMap();
    const annBase = Object.values(moBase).reduce((s, v) => s + v, 0);

    // Compute actual monthly projected savings from measures only (skip excluded buildings)
    const projSavByMo = Array(12).fill(0);
    let _msrBldgCount = 0;
    bldgs.forEach((b) => {
      const _bMeters = b.meters || [];
      if (_bMeters.length > 0 && _bMeters.every((m) => isBaselineExcluded(udSelProjId, m.id))) return;
      const msrSav = getBldgMeasureSavingsByMo(udSelProjId, b.id);
      if (msrSav) {
        _msrBldgCount++;
        msrSav.forEach((v, mo) => {
          projSavByMo[mo] += v;
        });
      }
    });
    const annProjSav = projSavByMo.reduce((s, v) => s + v, 0);
    const avgSavPct = annBase > 0 ? annProjSav / annBase : 0;
    const _bCounts = getProjectBuildingCounts(udSelProjId); // the one building count (same as the Dashboard header)
    const _srcLabel =
      _msrBldgCount > 0
        ? '<div style="font-size:10px;color:var(--accent);margin-top:2px">\u{1F4CA} Source: Energy Savings Measures (' +
          _msrBldgCount +
          ' of ' +
          _bCounts.listed +
          ' building' +
          (_bCounts.listed !== 1 ? 's' : '') +
          ' have measures)</div>'
        : '<div style="font-size:10px;color:var(--text3);margin-top:2px">\u{1F4CA} No measures configured</div>';

    const tdN = (v, color = 'var(--text)') =>
      `<td style="padding:6px 10px;text-align:right;font-family:var(--mono);font-size:12px;color:${color};border:1px solid var(--border);white-space:nowrap">${$f(v, 2)}</td>`;
    const rows = MN.map((mn, mo) => {
      const base = moBase[mo] || 0;
      const sav = projSavByMo[mo];
      return `<tr><td style="padding:6px 10px;font-size:12px;font-weight:600;border:1px solid var(--border);background:var(--s2)">${mn}</td>${tdN(base)}${tdN(base - sav)}${tdN(sav, 'var(--em)')}</tr>`;
    }).join('');
    content.innerHTML = `
            <div style="padding:14px 18px;background:var(--s2);border-bottom:1px solid var(--border)">
              <div style="font-size:14px;font-weight:800;font-family:var(--head);color:var(--em);margin-bottom:4px">📈 ${projName} — Projected Savings</div>
              ${_srcLabel}
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;margin-top:8px">
                <div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Annual Baseline</div><div style="font-size:15px;font-weight:800">${$f(annBase)}</div></div>
                <div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Projected Savings</div><div style="font-size:15px;font-weight:800;color:var(--em)">${$f(annProjSav)}</div><div style="font-size:11px;color:var(--text2);margin-top:2px">${(avgSavPct * 100).toFixed(1)}% of baseline</div></div>
                <div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Projected Spend</div><div style="font-size:15px;font-weight:800;color:var(--em2)">${$f(annBase - annProjSav)}</div></div>
                <div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Buildings</div><div style="font-size:15px;font-weight:800">${_bCounts.listed}</div></div>
              </div>
            </div>
            <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:12px">
              <thead><tr style="background:var(--s1)"><th style="${thS};text-align:left">Month</th>
                <th style="${thS}">Baseline $</th><th style="${thS}">Projected Spend $</th><th style="${thS}">Projected Savings $</th></tr></thead>
              <tbody>${rows}</tbody>
              <tfoot><tr style="background:var(--s1)">
                <td style="padding:6px 10px;font-size:12px;font-weight:700;border:1px solid var(--border)">Annual</td>
                ${tdN(annBase)}${tdN(annBase - annProjSav)}${tdN(annProjSav, 'var(--em)')}
              </tr></tfoot>
            </table></div>
            <div style="padding:16px 18px 10px;font-size:12px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.5px">Monthly Projected Savings</div>
            <div style="padding:0 18px 20px;height:280px;position:relative"><canvas id="projSavProjChart"></canvas></div>`;
    requestAnimationFrame(() => {
      const savVals = MN.map((_, mo) => projSavByMo[mo]);
      const spendVals = MN.map((_, mo) => (moBase[mo] || 0) - projSavByMo[mo]);
      const cv = document.getElementById('projSavProjChart');
      if (!cv) return;
      if (_maCharts['projSavProjChart']) _maCharts['projSavProjChart'].destroy();
      _maCharts['projSavProjChart'] = new Chart(cv, {
        type: 'bar',
        data: {
          labels: MN,
          datasets: [
            { label: 'Projected Spend $', data: spendVals, backgroundColor: 'rgba(14,165,233,.6)', stack: 's' },
            { label: 'Projected Savings $', data: savVals, backgroundColor: 'rgba(0,212,170,.75)', stack: 's' },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: {
              display: true,
              position: 'top',
              labels: { color: SharedCharts.textColor(), font: { size: 11 }, boxWidth: 14, padding: 14 },
            },
            tooltip: {
              callbacks: {
                label: (ctx) =>
                  ' ' +
                  ctx.dataset.label +
                  ': $' +
                  ctx.parsed.y.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
              },
            },
          },
          scales: {
            x: {
              stacked: true,
              ticks: { color: SharedCharts.textColor(), font: { size: 11 } },
              grid: { color: 'rgba(255,255,255,.08)' },
            },
            y: {
              stacked: true,
              ticks: {
                color: SharedCharts.textColor(),
                font: { size: 10 },
                callback: (v) => '$' + v.toLocaleString('en-US', { maximumFractionDigits: 0 }),
              },
              grid: { color: 'rgba(255,255,255,.10)' },
              title: { display: true, text: 'Cost ($)', color: SharedCharts.textColor(), font: { size: 11 } },
            },
          },
        },
      });
    });
  } else if (_udProjPanel === 'perf') {
    const moBase = aggBaseMoMap();
    const annBase = Object.values(moBase).reduce((s, v) => s + v, 0);

    // Compute actual monthly projected savings from measures (with % fallback)
    // 2026-09-15 (SA-gate fix): the % fallback below never checked the project's `sa`
    // (Service Agreement #). Same gate as getMeterSavings/getBldgMeasureSavingsByMo —
    // no contract means no projected savings.
    const _hasContract = projHasContract(udSelProjId);
    const _perfProjSavByMo = Array(12).fill(0);
    bldgs.forEach((b) => {
      const msrSav = getBldgMeasureSavingsByMo(udSelProjId, b.id);
      if (msrSav) {
        msrSav.forEach((v, mo) => {
          _perfProjSavByMo[mo] += v;
        });
      } else if (_hasContract) {
        const savPct = getBspCfg(b).savingsPct / 100; // one reader
        const bMoBase = aggBaseMoMapForBldgs([b], getProjectCostBasis(udSelProjId), udSelProjId);
        for (let mo = 0; mo < 12; mo++) _perfProjSavByMo[mo] += (bMoBase[mo] || 0) * savPct;
      }
    });
    const annProjSav = _perfProjSavByMo.reduce((s, v) => s + v, 0);
    const avgSavPct = annBase > 0 ? annProjSav / annBase : 0;
    const _ppSavByBldgYM = {}; // current savings by building and month
    // a67db8ce: same rate-incomplete rollup as the Building Performance pane — see the
    // matching comment in renderBldgPerfPane above for the byYM===0 "false zero" gate.
    const _ppIncomplete = [];
    allMeters.forEach(({ m, bills, incl, bldg }) => {
      const bl = m.baseline;
      if (!bl || !bl.months || bl.months.length < 3) return;
      const _ppSavResult = getMeterSavings(m, bills, incl, udSelProjId, bldg.id);
      const _ppB = (_ppSavByBldgYM[bldg.id] = _ppSavByBldgYM[bldg.id] || {});
      Object.entries(_ppSavResult.byYM).forEach(([ym, v]) => {
        _ppB[ym] = (_ppB[ym] || 0) + v;
      });
      Object.entries(_ppSavResult.incompleteYM || {}).forEach(([ym, info]) => {
        if (info.weather) return; // waiting for weather: shown as "Waiting for weather data", not as a rate warning
        if (_ppSavResult.byYM[ym] === 0)
          _ppIncomplete.push({ bldg: bldg.name || bldg.id, meter: m.name || m.id, ym, reason: info.reason });
      });
    });
    const _ppIncompleteHTML = _ppIncomplete.length
      ? '<div style="margin-bottom:14px;padding:10px 14px;background:rgba(230,126,34,0.12);border:1px solid var(--warn,#e67e22);border-radius:8px;font-size:12px;color:var(--warn,#e67e22)">' +
        '<strong>⚠ ' +
        _ppIncomplete.length +
        ' month' +
        (_ppIncomplete.length !== 1 ? 's' : '') +
        ' excluded from savings — data incomplete:</strong><ul style="margin:6px 0 0 18px;padding:0">' +
        _ppIncomplete
          .map((x) => '<li>' + _escHtml(x.bldg) + ' / ' + _escHtml(x.meter) + ' — ' + _escHtml(x.ym) + ' (' + _escHtml(x.reason) + ')</li>')
          .join('') +
        '</ul></div>'
      : '';
    const _ppAllYms = Array.from(new Set(Object.values(_ppSavByBldgYM).flatMap((o) => Object.keys(o)))).sort();
    const hasActual = _ppAllYms.length > 0;
    // The cards, the month table and the chart show one year (monthsOfOneYear); the quarter list below has every year.
    const _ppYear = monthsOfOneYear(_ppAllYms, _ppYearByProj[udSelProjId]);
    const _ppYearWord = _ppYear.years.length > 1 ? ' ' + _ppYear.year : '';
    const actSavByMo = {};
    Object.values(_ppSavByBldgYM).forEach((savByYm) => {
      _ppYear.yms.forEach((ym) => {
        const mo = Number(ym.slice(5, 7)) - 1;
        if (savByYm[ym] != null) actSavByMo[mo] = (actSavByMo[mo] || 0) + savByYm[ym];
      });
    });
    // A period presented to the client uses the presented figure (computations/savings.js).
    const _ppAnnB = hasActual ? billableSavingsWithPresented(udSelProjId, _ppYear.yms, _ppSavByBldgYM) : null;
    const annActSav = _ppAnnB ? _ppAnnB.total : null;
    const annActMeas = _ppAnnB ? _ppAnnB.measured : null; // before the $0 floor
    // A quarter with a month that has no weather yet has no savings figure, so every month of that quarter
    // is shown as waiting (weatherWaitingQuarters, computations/savings.js). The annual total leaves the quarter out.
    const _ppWaitQ = hasActual ? weatherWaitingQuarters(udSelProjId, _ppAllYms) : {};
    const _ppWaitYms = _ppYear.yms.filter((y) => _ppWaitQ[quarterKeyOfYM(y)]);
    const _ppWaitMo = new Set(_ppWaitYms.map((y) => Number(y.slice(5, 7)) - 1));
    const _ppWaitQtrs = Array.from(new Set(_ppWaitYms.map(quarterKeyOfYM)));
    const _ppWaitNote = _ppWaitQtrs.length
      ? `<div style="font-size:11px;color:var(--text2);margin-top:2px">Does not include ${_ppWaitQtrs
          .sort()
          .map((q) => _escHtml(q.slice(5) + ' ' + q.slice(0, 4)))
          .join(', ')}: waiting for weather data (${_escHtml(weatherWaitingLabel(weatherWaitingMonths(udSelProjId, _ppYear.yms)))})</div>`
      : '';
    const actPct = annBase > 0 && annActSav != null ? (annActSav / annBase) * 100 : null;
    const actPctMeas = annBase > 0 && annActMeas != null ? (annActMeas / annBase) * 100 : null; // before the $0 floor
    const _ppPctFmt = (n) => n.toFixed(1) + '%';
    const _ppAnnShown = annActSav != null ? savingsFlooredShown(annActMeas, annActSav, 0, (n) => $f(n), 'var(--em)', 'var(--danger)', 'var(--text)') : null;
    const _ppPctShown = actPct != null ? savingsFlooredShown(actPctMeas, actPct, 1, _ppPctFmt, 'var(--em)', 'var(--danger)', 'var(--text)') : null;
    // Compare actual vs projected for only the months that have actual data (YTD)
    // Same months on both sides: months in a waiting quarter are left out of the projected side too.
    const actMonths = Object.keys(actSavByMo).map(Number).filter((mo) => !_ppWaitMo.has(mo));
    const ytdProjSav = actMonths.reduce((s, mo) => s + _perfProjSavByMo[mo], 0);
    const ytdDiff = annActSav != null ? annActSav - ytdProjSav : null;
    const tdV = (v, color, meas) => {
      if (v == null)
        return `<td style="padding:6px 10px;text-align:right;font-family:var(--mono);font-size:12px;color:var(--text3);border:1px solid var(--border)">—</td>`;
      const sh = savingsFlooredShown(meas == null ? v : meas, v, 2, (n) => $f(n, 2), 'var(--em)', 'var(--danger)', 'var(--text)');
      return `<td style="padding:6px 10px;text-align:right;font-family:var(--mono);font-size:12px;color:${color || sh.color};border:1px solid var(--border);white-space:nowrap">${sh.text}</td>`;
    };
    const rows = MN.map((mn, mo) => {
      const base = moBase[mo] || 0;
      const act = actSavByMo[mo] != null ? actSavByMo[mo] : null;
      const waiting = _ppWaitMo.has(mo);
      const pct = !waiting && act != null && base > 0 ? (act / base) * 100 : null;
      return `<tr><td style="padding:6px 10px;font-size:12px;font-weight:600;border:1px solid var(--border);background:var(--s2)">${mn}</td>
              ${waiting ? `<td style="padding:6px 10px;text-align:right;font-size:12px;color:var(--text2);border:1px solid var(--border);white-space:nowrap">Waiting for weather data</td>` : tdV(act)}
              <td style="padding:6px 10px;text-align:right;font-family:var(--mono);font-size:12px;color:${pct == null ? 'var(--text3)' : savingsSignColor(pct, 1, 'var(--em)', 'var(--danger)', 'var(--text)')};border:1px solid var(--border)">${pct != null ? savingsSign(pct, 1, true) + Math.abs(pct).toFixed(1) + '%' : '—'}</td>
            </tr>`;
    }).join('');
    // Calendar quarters with all 3 months of savings and no month waiting for weather, newest first.
    const _ppQtrs = Array.from(new Set(_ppAllYms.map(quarterKeyOfYM)))
      .filter((q) => !_ppWaitQ[q] && _ppAllYms.filter((y) => quarterKeyOfYM(y) === q).length === 3)
      .sort()
      .reverse();
    content.innerHTML = `
            <div style="padding:14px 18px;background:var(--s2);border-bottom:1px solid var(--border)">
              <div style="font-size:14px;font-weight:800;font-family:var(--head);color:var(--em);margin-bottom:10px">💡 ${projName} — Performance</div>
              ${_ppIncompleteHTML}
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px">
                <div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Annual Baseline</div><div style="font-size:15px;font-weight:800">${$f(annBase)}</div></div>
                ${hasActual ? `<div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Current Savings${_ppYearWord}</div><div style="font-size:15px;font-weight:800;color:${_ppAnnShown.color}">${_ppAnnShown.text}</div>${_ppWaitNote}${actPct != null ? `<div style="font-size:11px;color:var(--text2);margin-top:2px">${_ppPctShown.text}</div>` : ''}</div>` : ''}
                <div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Projected Savings</div><div style="font-size:13px;font-weight:600;color:var(--text2)">${$f(annProjSav)}</div><div style="font-size:10px;color:var(--text3);margin-top:2px">${(avgSavPct * 100).toFixed(1)}%</div></div>
                ${hasActual && ytdDiff != null ? `<div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">vs Projected${_ppYearWord} (${actMonths.length} ${actMonths.length === 1 ? 'month' : 'months'} YTD)</div><div style="font-size:15px;font-weight:800;color:${savingsSignColor(ytdDiff, 0, 'var(--em)', 'var(--danger)', 'var(--text)')}">${savingsSign(ytdDiff, 0)}${$f(Math.abs(ytdDiff))}</div><div style="font-size:11px;color:var(--text2);margin-top:2px">${ytdDiff >= 0 ? '▲ Above' : '▼ Below'} target</div></div>` : ''}
              </div>
            </div>
            <div style="padding:12px 18px;font-size:12px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;display:${_ppYearWord ? 'flex' : 'none'};gap:10px;align-items:center">Savings year
              <select id="pp-year-sel" style="font-family:var(--mono);font-size:12px;color:var(--text);background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:4px 8px">${_ppYear.years.map((year) => `<option value="${year}"${year === _ppYear.year ? ' selected' : ''}>${year}</option>`).join('')}</select></div>
            <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:12px">
              <thead><tr style="background:var(--s1)"><th style="${thS};text-align:left">Month</th>
                <th style="${thS}">Current Savings $</th><th style="${thS}">% of Baseline</th></tr></thead>
              <tbody>${rows}</tbody>
              <tfoot><tr style="background:var(--s1)">
                <td style="padding:6px 10px;font-size:12px;font-weight:700;border:1px solid var(--border)">Annual${_ppYearWord}</td>
                ${tdV(hasActual ? annActSav : null, null, annActMeas)}
                <td style="padding:6px 10px;text-align:right;font-family:var(--mono);font-size:12px;color:${_ppPctShown ? _ppPctShown.color : 'var(--text3)'};font-weight:700;border:1px solid var(--border)">${_ppPctShown ? _ppPctShown.text : '—'}</td>
              </tr></tfoot>
            </table></div>
            <div style="padding:16px 18px 10px;font-size:12px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;display:${_ppQtrs.length ? 'flex' : 'none'};gap:10px;align-items:center">Quarter Savings by Building
              <select id="pp-qtr-sel" style="font-family:var(--mono);font-size:12px;color:var(--text);background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:4px 8px">${_ppQtrs.map((q) => `<option value="${q}">${_escHtml(q.slice(5) + ' ' + q.slice(0, 4))}</option>`).join('')}</select></div>
            <div id="pp-qtr-body" style="overflow-x:auto;padding:0 18px 10px"></div>
            <div style="padding:16px 18px 10px;font-size:12px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.5px">Monthly Savings${_ppYearWord}: Projected vs Current</div>
            <div style="padding:0 18px 20px;height:280px;position:relative"><canvas id="projPerfChart"></canvas></div>
            ${savingsMethodsHtml(udSelProjId)}`;
    // Quarter section: one row per building (its savings for the quarter, the sum of the monthly values above), the
    // quarter total (billableSavingsWithPresented), and the total of only the positive building rows (sumPositiveSavings).
    const _ppRenderQtr = () => {
      const sel = document.getElementById('pp-qtr-sel');
      const body = document.getElementById('pp-qtr-body');
      if (!sel || !body) return;
      const yms = _ppAllYms.filter((y) => quarterKeyOfYM(y) === sel.value);
      const cell = (v, bold, meas) => {
        const sh = savingsFlooredShown(meas == null ? v : meas, v, 2, (n) => $f(n, 2), 'var(--em)', 'var(--danger)', 'var(--text)');
        return `<td style="padding:6px 10px;text-align:right;font-family:var(--mono);font-size:12px;border:1px solid var(--border);white-space:nowrap;color:${sh.color}${bold ? ';font-weight:700' : ''}">${sh.text}</td>`;
      };
      const lbl = 'padding:6px 10px;font-size:12px;font-weight:700;border:1px solid var(--border)';
      const bRows = bldgs
        .filter((b) => _ppSavByBldgYM[b.id])
        .map((b) => ({ name: b.name || b.id, v: yms.reduce((t, y) => t + (_ppSavByBldgYM[b.id][y] || 0), 0) }));
      const _qB = billableSavingsWithPresented(udSelProjId, yms, _ppSavByBldgYM);
      const tot = _qB.total;
      body.innerHTML = `<table id="pp-qtr-table" style="border-collapse:collapse;width:100%;font-size:12px"><thead><tr style="background:var(--s1)"><th style="${thS};text-align:left">Building</th><th style="${thS}">Savings $</th></tr></thead><tbody>${bRows
        .map((r) => `<tr><td style="${lbl};font-weight:600;background:var(--s2)">${_escHtml(r.name)}</td>${cell(r.v)}</tr>`)
        .join('')}</tbody><tfoot><tr style="background:var(--s1)"><td style="${lbl}">Total (billable, not below $0)</td>${cell(tot, true, _qB.measured)}</tr><tr id="pp-qtr-pos-row" style="background:var(--s1)"><td style="${lbl}">Total of positive savings only</td>${cell(sumPositiveSavings(bRows.map((r) => r.v)), true)}</tr></tfoot></table>`;
    };
    document.getElementById('pp-qtr-sel')?.addEventListener('change', _ppRenderQtr);
    const _ppProjId = udSelProjId;
    document.getElementById('pp-year-sel')?.addEventListener('change', (e) => {
      _ppYearByProj[_ppProjId] = e.target.value;
      renderUDProjAggPanel(content);
    });
    _ppRenderQtr();
    requestAnimationFrame(() => {
      const projVals = MN.map((_, mo) => _perfProjSavByMo[mo]);
      const actVals = MN.map((_, mo) => (actSavByMo[mo] != null && !_ppWaitMo.has(mo) ? actSavByMo[mo] : null));
      const cv = document.getElementById('projPerfChart');
      if (!cv) return;
      if (_maCharts['projPerfChart']) _maCharts['projPerfChart'].destroy();
      _maCharts['projPerfChart'] = new Chart(cv, {
        type: 'bar',
        data: {
          labels: MN,
          datasets: [
            {
              label: 'Projected Savings $',
              data: projVals,
              backgroundColor: 'rgba(139,92,246,.35)',
              borderColor: 'rgba(139,92,246,.8)',
              borderWidth: 1,
            },
            {
              label: 'Current Savings $',
              data: actVals,
              backgroundColor: 'rgba(59,130,246,.75)',
              borderColor: 'rgba(59,130,246,1)',
              borderWidth: 1,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: {
              display: true,
              position: 'top',
              labels: { color: SharedCharts.textColor(), font: { size: 11 }, boxWidth: 14, padding: 14 },
            },
            tooltip: {
              callbacks: {
                label: (ctx) =>
                  ctx.parsed.y != null
                    ? ' ' +
                      ctx.dataset.label +
                      ': ' +
                      (savingsSign(ctx.parsed.y, 2) === '+' ? '+' : savingsSign(ctx.parsed.y, 2) ? '-' : '') +
                      ' $' +
                      Math.abs(ctx.parsed.y).toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })
                    : null,
              },
            },
          },
          scales: {
            x: {
              ticks: { color: SharedCharts.textColor(), font: { size: 11 } },
              grid: { color: 'rgba(255,255,255,.08)' },
            },
            y: {
              ticks: {
                color: SharedCharts.textColor(),
                font: { size: 10 },
                callback: (v) => '$' + v.toLocaleString('en-US', { maximumFractionDigits: 0 }),
              },
              grid: { color: 'rgba(255,255,255,.10)' },
              title: { display: true, text: 'Savings ($)', color: SharedCharts.textColor(), font: { size: 11 } },
            },
          },
        },
      });
    });
  } else if (_udProjPanel === 'compare') {
    renderBldgComparisonPanel(content, bldgs, projName, udSelProjId);
  } else if (_udProjPanel === 'audit') {
    renderUtilityAuditPanel(content, bldgs, projName, udSelProjId);
  }
}

// ── BUILDING COMPARISON RADAR CHART ──────────────────────────────────────────
// Renders a radar (spider) chart comparing all buildings in a project on 6
// normalised performance metrics:
//   EUI, Cost/sqft, Savings%, Load Factor, ENERGY STAR score, Demand Intensity
//
// Normalisation: each metric is scaled to 0–100 where 100 = best.
//   Lower-is-better metrics (EUI, cost/sqft, demand intensity) are inverted:
//   score = 100 × (1 − value / max_in_project)
//   Higher-is-better metrics (savings%, load factor, ENERGY STAR) are scaled
//   directly to 0–100.
//
// Tooltips show the raw (un-normalised) actual value for each building/axis.
// Building selector checkboxes let the user toggle buildings on/off.
function renderBldgComparisonPanel(content, bldgs, projName, projId) {
  // ── Colour palette — 8 distinct colours, cycling if >8 buildings ──
  const PALETTE = [
    'rgba(59,130,246,1)', // blue
    'rgba(249,115,22,1)', // orange
    'rgba(16,185,129,1)', // green
    'rgba(139,92,246,1)', // violet
    'rgba(244,63,94,1)', // rose
    'rgba(20,184,166,1)', // teal
    'rgba(234,179,8,1)', // yellow
    'rgba(168,85,247,1)', // purple
  ];
  const AXES = ['Energy Use Intensity', 'Cost per Square Foot', 'Savings %', 'Load Factor', 'ENERGY STAR', 'Demand per Square Foot'];

  if (!bldgs.length) {
    content.innerHTML =
      '<div style="padding:20px;font-size:13px;color:var(--text2)">No buildings in this project yet.</div>';
    return;
  }

  // ── Gather raw metrics per building ──────────────────────────────────────
  const rawMetrics = bldgs.map((b) => {
    const sqft = parseFloat(b.sqft || 0);
    const meters = b.meters || []; // use, cost, load factor and demand: every meter (the exclusion is for the savings baseline only, as in buildingAnnualUse)

    // Collect trailing-12-month bills per commodity
    let totalCost = 0,
      kwh12 = 0,
      gas12 = 0,
      prop12 = 0;
    let peakKW = 0;
    let loadFactorSum = 0,
      loadFactorCount = 0;

    const now = new Date();
    const cutoffYm = (() => {
      const d = new Date(now.getFullYear(), now.getMonth() - 12, 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    })();

    meters.forEach((m) => {
      const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
      const incl = m.inclusive !== false;
      const isElec = m.commodity === 'Electric';
      const isGas = m.commodity === 'Gas';
      const isProp = m.commodity === 'Propane';

      // Use getNormRows to get trailing-12-month normalised rows
      const allRows = bills.length ? getNormRows(m, bills, incl, getWeatherForBuilding(projId, b.id).byYm, projId) : [];
      // trailing 12 months — exclude propane's explicit zero-fill rows
      // (2026-09-10 guard) so they don't displace real months out of the
      // window (a zero-fill row has no bill behind it; letting it occupy a
      // trailing-12 slot silently drops a real historical month instead).
      const t12 = allRows.filter((r) => !r.zeroFill).slice(-12);
      t12.forEach((r) => {
        totalCost += r.cost || 0;
        if (isElec) {
          kwh12 += r.usage || 0;
          // load factor: kWh / (demandKW × 24 × days)
          const rowBills = bills.filter((b2) => billMonth(b2, bills) === r.ym);
          rowBills.forEach((bill) => {
            const kw = parseBillNumberOrZero(bill.demandKW || 0);
            const days = parseFloat(bill.days || 30);
            if (kw > 0 && days > 0 && r.usage > 0) {
              const lf = eaLoadFactor(r.usage, kw, 24 * days);
              if (lf > 0 && lf <= 1.5) {
                loadFactorSum += lf;
                loadFactorCount++;
              }
            }
            const demKW = parseBillNumberOrZero(bill.demandKW || 0);
            if (demKW > peakKW) peakKW = demKW;
          });
        }
        if (isGas) gas12 += r.usage || 0;
        if (isProp) prop12 += r.usage || 0;
      });
    });

    // EUI — site kBtu/sqft/yr (rolling 12 months annualised)
    const siteKBtu = computeKBtu(kwh12, gas12, prop12);
    const eui = sqft > 0 && siteKBtu > 0 ? computePeriodEUI(siteKBtu, 12, sqft) : null;

    // Cost / sqft — annual
    const costPerSqft = sqft > 0 && totalCost > 0 ? totalCost / sqft : null;

    // Savings % — aggregate across all meters with baselines
    let totalBlCost = 0;
    const _radarSavByYM = {};
    meters.forEach((m) => {
      if (isBaselineExcluded(projId, m.id)) return; // savings: only the meters of the baseline
      const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
      const incl = m.inclusive !== false;
      const bl = m.baseline;
      if (!bl || !bl.months || bl.months.length < 3) return;
      if (!isCalcCommodity(projId, m.commodity)) return; // the meters the savings count (computations/savings.js:1254)
      const savResult = getMeterSavings(m, bills, incl, projId, b.id);
      Object.entries(savResult.byYM || {}).forEach(([ym, v]) => {
        _radarSavByYM[ym] = (_radarSavByYM[ym] || 0) + v;
      });
      // Baseline cost: average monthly × 12
      const base = getMeterBaselineMonths(m, bills, incl, getProjectCostBasis(projId), getWeatherForBuilding(projId, b.id).byYm); // the ONE owner of the baseline cost of a meter-month
      if (base) for (let mo = 0; mo < 12; mo++) totalBlCost += (base.byMo[mo] || {}).cost || 0;
    });
    // A period presented to the client uses the presented figure (computations/savings.js).
    const totalActSav = billableSavingsWithPresented(projId, Object.keys(_radarSavByYM).sort(), {
      [b.id]: _radarSavByYM,
    }).byBldg[b.id];
    const savingsPct = totalBlCost > 0 ? (totalActSav / totalBlCost) * 100 : null;

    // Load factor — average of trailing-12 monthly values
    const loadFactor = loadFactorCount > 0 ? loadFactorSum / loadFactorCount : null;

    // ENERGY STAR estimate (computations/eui.js energyStarEstimate): ranked against the building type (the building's own type, else the project type; no default).
    // Only a ranked estimate is a radar axis value; a dash with its reason is shown in the table and tooltip.
    const _radarProject = (sget('en_projects', []) || []).find((x) => String(x.id) === String(projId));
    const estar = energyStarEstimate(
      { kwh: kwh12, therms: gas12, propaneGal: prop12, sqft },
      b.type || (_radarProject && _radarProject.type) || '',
    );
    const energyStar = estar.kind === 'score' ? estar.score : null;

    // Demand intensity — peak kW / sqft
    const demandIntensity = sqft > 0 && peakKW > 0 ? peakKW / sqft : null;

    return {
      name: b.name || 'Building',
      sqft,
      eui,
      costPerSqft,
      savingsPct,
      loadFactor,
      energyStar,
      estar,
      demandIntensity,
    };
  });

  // ── Normalise to 0–100 per axis ───────────────────────────────────────────
  function maxOf(key) {
    const vals = rawMetrics.map((r) => r[key]).filter((v) => v != null && isFinite(v));
    return vals.length ? Math.max(...vals) : 1;
  }
  function minOf(key) {
    const vals = rawMetrics.map((r) => r[key]).filter((v) => v != null && isFinite(v));
    return vals.length ? Math.min(...vals) : 0;
  }

  const maxEui = maxOf('eui') || 1;
  const maxCost = maxOf('costPerSqft') || 1;
  const maxDemI = maxOf('demandIntensity') || 1;
  const maxLF = maxOf('loadFactor') || 1;

  function norm(raw, key) {
    if (raw == null || !isFinite(raw)) return 0;
    switch (key) {
      case 'eui':
        return Math.max(0, Math.min(100, 100 * (1 - raw / maxEui)));
      case 'costPerSqft':
        return Math.max(0, Math.min(100, 100 * (1 - raw / maxCost)));
      case 'savingsPct':
        return Math.max(0, Math.min(100, raw)); // already 0–100
      case 'loadFactor':
        return Math.max(0, Math.min(100, raw * 100)); // 0–1 → 0–100
      case 'energyStar':
        return Math.max(0, Math.min(100, raw)); // already 1–99
      case 'demandIntensity':
        return Math.max(0, Math.min(100, 100 * (1 - raw / maxDemI)));
      default:
        return 0;
    }
  }

  const datasets = rawMetrics.map((r, i) => {
    const color = PALETTE[i % PALETTE.length];
    const fill = color.replace('1)', '0.18)');
    return {
      label: r.name,
      data: [
        norm(r.eui, 'eui'),
        norm(r.costPerSqft, 'costPerSqft'),
        norm(r.savingsPct, 'savingsPct'),
        norm(r.loadFactor, 'loadFactor'),
        norm(r.energyStar, 'energyStar'),
        norm(r.demandIntensity, 'demandIntensity'),
      ],
      borderColor: color,
      backgroundColor: fill,
      pointBackgroundColor: color,
      pointBorderColor: '#1a2130',
      pointRadius: 5,
      borderWidth: 2,
      _raw: r, // store raw for tooltips
    };
  });

  // ── Build selector HTML ───────────────────────────────────────────────────
  const selectorRows = rawMetrics
    .map((r, i) => {
      const color = PALETTE[i % PALETTE.length];
      const fmtEui = r.eui != null ? r.eui.toFixed(1) + ' kBtu/sf' : '—';
      const fmtCost = r.costPerSqft != null ? '$' + r.costPerSqft.toFixed(2) + '/sf' : '—';
      const fmtSav = r.savingsPct != null ? savingsSign(r.savingsPct, 1) + r.savingsPct.toFixed(1) + '%' : '—';
      const fmtLF = r.loadFactor != null ? (r.loadFactor * 100).toFixed(0) + '%' : '—';
      const fmtES = r.estar.headline;
      const titleES = _escHtml(r.estar.hover || r.estar.sub);
      const fmtDem = r.demandIntensity != null ? r.demandIntensity.toFixed(4) + ' kW/sf' : '—';
      return `<tr>
      <td style="padding:5px 8px">
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
          <input type="checkbox" data-bldg-idx="${i}" checked
            style="accent-color:${color};width:14px;height:14px">
          <span style="display:inline-block;width:12px;height:12px;border-radius:2px;background:${color};flex-shrink:0"></span>
          <span style="font-size:12px;font-weight:600;color:var(--text)">${_escHtml(r.name)}</span>
        </label>
      </td>
      <td style="padding:5px 5px;font-size:11px;font-family:var(--mono);color:var(--text2);text-align:right">${fmtEui}</td>
      <td style="padding:5px 5px;font-size:11px;font-family:var(--mono);color:var(--text2);text-align:right">${fmtCost}</td>
      <td style="padding:5px 5px;font-size:11px;font-family:var(--mono);color:${r.savingsPct != null ? savingsSignColor(r.savingsPct, 1, 'var(--em)', 'var(--danger)', 'var(--text)') : 'var(--danger)'};text-align:right">${fmtSav}</td>
      <td style="padding:5px 5px;font-size:11px;font-family:var(--mono);color:var(--text2);text-align:right">${fmtLF}</td>
      <td style="padding:5px 5px;font-size:11px;font-family:var(--mono);color:var(--text2);text-align:right" title="${titleES}">${fmtES}</td>
      <td style="padding:5px 5px;font-size:11px;font-family:var(--mono);color:var(--text2);text-align:right">${fmtDem}</td>
    </tr>`;
    })
    .join('');

  const thS2 =
    'padding:5px 5px;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.3px;color:var(--text2);background:var(--s1);border-bottom:1px solid var(--border);text-align:right;white-space:normal;line-height:1.25;vertical-align:bottom';

  content.innerHTML = `
    <div style="padding:14px 18px 10px;background:var(--s2);border-bottom:1px solid var(--border)">
      <div style="font-size:14px;font-weight:800;font-family:var(--head);color:var(--em);margin-bottom:4px">🕸 ${projName} — Building Comparison</div>
      <div style="font-size:11px;color:var(--text3)">Radar chart — all axes normalised 0–100 (100 = best). Hover for actual values.</div>
    </div>
    <div style="display:flex;gap:0;flex-wrap:wrap">
      <div style="flex:1 1 280px;min-width:280px;padding:18px 14px 18px 18px">
        <div style="position:relative;height:380px"><canvas id="bldgCompareRadarChart"></canvas></div>
      </div>
      <div style="flex:2 1 560px;min-width:0;padding:14px 12px;border-left:1px solid var(--border);overflow-x:auto">
        <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:var(--text2);margin-bottom:8px">Select / Deselect Buildings</div>
        <table style="border-collapse:collapse;width:100%">
          <thead><tr>
            <th style="${thS2.replace('text-align:right', 'text-align:left')}">Building</th>
            <th style="${thS2}">Energy Use Intensity</th>
            <th style="${thS2}">$ per Square Foot</th>
            <th style="${thS2}">Savings</th>
            <th style="${thS2}">Load Factor</th>
            <th style="${thS2}">ENERGY STAR estimate</th>
            <th style="${thS2}">Demand per Square Foot</th>
          </tr></thead>
          <tbody id="bldgCompareRows">${selectorRows}</tbody>
        </table>
        <div style="margin-top:10px;font-size:10px;color:var(--text3);line-height:1.5">
          Energy Use Intensity: lower is better &nbsp;|&nbsp; $ per square foot: lower is better &nbsp;|&nbsp; Savings: higher is better<br>
          Load Factor: higher is better &nbsp;|&nbsp; ENERGY STAR estimate: higher is better (a dash means no estimate; hover the cell for the reason) &nbsp;|&nbsp; Demand per square foot: lower is better
        </div>
      </div>
    </div>`;

  const _radarLabelLines = (name) => {
    const w = name.split(' ');
    const half = Math.ceil(w.length / 2);
    return w.length < 3 ? name : [w.slice(0, half).join(' '), w.slice(half).join(' ')];
  };
  // ── Render radar chart ────────────────────────────────────────────────────
  requestAnimationFrame(() => {
    const cv = document.getElementById('bldgCompareRadarChart');
    if (!cv) return;
    if (_maCharts['bldgCompareRadar']) _maCharts['bldgCompareRadar'].destroy();
    _maCharts['bldgCompareRadar'] = new Chart(cv, {
      type: 'radar',
      data: { labels: AXES, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { left: 22, right: 22 } }, // the names at the sides need this space in a narrow box
        animation: { duration: 400 },
        scales: {
          r: {
            min: 0,
            max: 100,
            ticks: {
              stepSize: 25,
              color: SharedCharts.textColor(),
              font: { size: 9 },
              backdropColor: 'transparent',
            },
            grid: { color: 'rgba(255,255,255,.1)' },
            angleLines: { color: 'rgba(255,255,255,.15)' },
            // two lines for a long name ("Demand per" / "Square Foot"), so no label is cut at the side of the box
            pointLabels: { color: SharedCharts.textColor(), font: { size: 12, weight: '600' }, callback: _radarLabelLines },
          },
        },
        plugins: {
          legend: { display: false }, // the table beside the chart shows the color of each building
          tooltip: {
            callbacks: {
              label(ctx) {
                const raw = ctx.dataset._raw;
                if (!raw) return ctx.dataset.label + ': ' + ctx.parsed.r.toFixed(0);
                const axis = AXES[ctx.dataIndex];
                let actual = '—';
                switch (axis) {
                  case 'Energy Use Intensity':
                    actual = raw.eui != null ? raw.eui.toFixed(1) + ' kBtu/ft² per year' : '—';
                    break;
                  case 'Cost per Square Foot':
                    actual = raw.costPerSqft != null ? '$' + raw.costPerSqft.toFixed(2) + '/sf' : '—';
                    break;
                  case 'Savings %':
                    actual = raw.savingsPct != null ? raw.savingsPct.toFixed(1) + '%' : '—';
                    break;
                  case 'Load Factor':
                    actual = raw.loadFactor != null ? (raw.loadFactor * 100).toFixed(0) + '%' : '—';
                    break;
                  case 'ENERGY STAR':
                    actual = raw.estar.kind === 'score' ? raw.estar.headline : '— (' + raw.estar.sub + ')';
                    break;
                  case 'Demand per Square Foot':
                    actual = raw.demandIntensity != null ? raw.demandIntensity.toFixed(4) + ' kW/sf' : '—';
                    break;
                }
                return (
                  ' ' + ctx.dataset.label + ' — ' + axis + ': ' + actual + ' (score ' + ctx.parsed.r.toFixed(0) + ')'
                );
              },
            },
          },
        },
      },
    });

    // ── Checkbox toggling ─────────────────────────────────────────────────
    const tbody = document.getElementById('bldgCompareRows');
    if (tbody) {
      tbody.addEventListener('change', (e) => {
        const cb = e.target;
        if (!cb || cb.type !== 'checkbox') return;
        const idx = parseInt(cb.dataset.bldgIdx);
        const chart = _maCharts['bldgCompareRadar'];
        if (!chart) return;
        const meta = chart.getDatasetMeta(idx);
        meta.hidden = !cb.checked;
        chart.update();
      });
    }
  });
}

// _auditCoverage(b, names): what one yearly amount of the audit is made of, read from collectUtilityAuditData.
// { noMeter: true } when the building has no meter of the one commodity named; otherwise { note, title }, both '' when nothing is missing.
// note = the smallest "N of 12 months" of the commodities (months with a bill of any meter); with 12 months, "Gap in X of Y meters"
// when meters miss months of their own; else "Holds older months" when the amount reaches back before the 12 months; title = the missing months of
// each commodity, the meters that miss months and the older months in the amount (title text, escape it).
function _auditCoverage(b, names) {
  const label = { Electric: 'Electric', Gas: 'Gas', Propane: 'Propane', Water: 'Water', Sewer: 'Sewer', Stormwater: 'Stormwater', Steam: 'Steam' };
  if (names.length === 1 && !b.commodities[names[0]].meters) return { noMeter: true, note: '', title: '' };
  let fewestMonths = 12,
    gapMeters = 0,
    allMeters = 0,
    holdsOlder = false;
  const parts = [];
  const monthsText = (list) => list.map(_presentedMonthLabel).join(', ');
  names.forEach((name) => {
    const cov = b.commodities[name].coverage;
    if (!cov) return;
    allMeters += b.commodities[name].meters;
    if (cov.months < 12) {
      fewestMonths = Math.min(fewestMonths, cov.months);
      parts.push(label[name] + ': ' + (cov.missing.length ? 'missing ' + monthsText(cov.missing) : 'no bill months'));
    }
    cov.gaps.forEach((gap) => {
      gapMeters++;
      const onMeter = gap.meter ? ' on meter ' + gap.meter : ' on one meter';
      parts.push(label[name] + ': ' + (gap.noBills ? 'no bills' : 'missing ' + monthsText(gap.missing)) + onMeter);
    });
    if (cov.older.length) {
      holdsOlder = true;
      parts.push(label[name] + ': the amount also holds ' + monthsText(cov.older));
    }
  });
  const note = fewestMonths < 12 ? fewestMonths + ' of 12 months' : gapMeters ? 'Gap in ' + gapMeters + ' of ' + allMeters + ' meters' : holdsOlder ? 'Holds older months' : '';
  return { noMeter: false, note, title: parts.join('. ') };
}

// ── UTILITY AUDIT / EUI REPORT PANEL ─────────────────────────────────────────
// v1 (2026-09-06): per-building annual spend-by-commodity + campus roll-up, and
// per-building EUI where sq ft exists, from the app's own loaded utility data.
// Data comes entirely from collectUtilityAuditData() (computations/report-data.js) —
// this function is display-only. See docs/dashboardlogic.md for the flagging rules.
function renderUtilityAuditPanel(content, bldgs, projName, projId) {
  const $f = (v, d = 0) =>
    v != null ? '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
  const $n = (v, d = 0) =>
    v != null ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';

  if (!bldgs.length) {
    content.innerHTML =
      '<div style="padding:20px;font-size:13px;color:var(--text2)">No buildings in this project yet.</div>';
    return;
  }

  const data = collectUtilityAuditData(projId, null);
  if (!data) {
    content.innerHTML =
      '<div style="padding:20px;font-size:13px;color:var(--text2)">Could not build audit data for this project.</div>';
    return;
  }

  const thS =
    'padding:6px 10px;text-align:right;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:var(--text2);background:var(--s1);border:1px solid var(--border2);white-space:nowrap';
  const tdS = (color = 'var(--text)') =>
    `padding:6px 10px;text-align:right;font-family:var(--mono);font-size:12px;color:${color};border:1px solid var(--border);white-space:nowrap`;

  const noSqftList = data.campus.flags.noSqft;
  const noMeterList = data.campus.flags.noMeter;
  const missingMonthsList = data.campus.flags.missingMonths;

  const rows = data.buildings
    .map((b) => {
      const e = b.commodities.Electric,
        g = b.commodities.Gas,
        pr = b.commodities.Propane;
      const wsss =
        (b.commodities.Water.cost || 0) +
        (b.commodities.Sewer.cost || 0) +
        (b.commodities.Stormwater.cost || 0) +
        (b.commodities.Steam.cost || 0);
      const noMeter = !b.hasMeter;
      const euiCell = !b.hasSqft ? '— (no square feet)' : noMeter ? '— (no meter data)' : b.eui != null ? $n(b.eui, 1) : '—';
      const flags = [];
      if (!b.hasSqft) flags.push('No Sq Ft');
      if (noMeter) flags.push('No Meter Data');
      // One amount cell: the value, or "No electric meter" when the building has none of that commodity, and under the
      // value "N of 12 months" when months are missing, or the gap or older months note of _auditCoverage (the title names the months).
      const amountCell = (color, valueHtml, names, noMeterText, extraStyle) => {
        if (noMeter) return `<td style="${tdS(color)}${extraStyle || ''}">— (no meter)</td>`;
        const cov = _auditCoverage(b, names);
        if (cov.noMeter) return `<td style="${tdS(color)}">${noMeterText}</td>`;
        return `<td style="${tdS(color)}${extraStyle || ''}"${cov.title ? ` title="${_escHtml(cov.title)}"` : ''}>${valueHtml}${cov.note ? `<div style="font-size:10px;font-weight:600;color:var(--warn)">${cov.note}</div>` : ''}</td>`;
      };
      return `<tr>
              <td style="padding:6px 10px;font-size:12px;font-weight:600;border:1px solid var(--border);background:var(--s2)">${_escHtml(b.name)}</td>
              <td style="${tdS()}">${b.hasSqft ? $n(b.sqft) : '— (no square feet)'}</td>
              ${amountCell('var(--em2)', `${$n(e.kwh, 0)} / ${$f(e.cost, 0)}`, ['Electric'], 'No electric meter')}
              ${amountCell('var(--warn)', `${$n(g.therms, 0)} / ${$f(g.cost, 0)}`, ['Gas'], 'No gas meter')}
              ${amountCell('var(--text)', `${$n(pr.gal, 0)} / ${$f(pr.cost, 0)}`, ['Propane'], 'No propane meter')}
              ${amountCell('var(--text)', $f(wsss, 0), ['Water', 'Sewer', 'Stormwater', 'Steam'], '')}
              ${amountCell('var(--em)', $f(b.totalCost, 0), Object.keys(b.commodities), '', ';font-weight:700')}
              <td style="${tdS('var(--violet)')}">${euiCell}</td>
              <td style="padding:6px 10px;font-size:11px;border:1px solid var(--border);color:var(--text2)">${flags.join(', ')}</td>
            </tr>`;
    })
    .join('');

  const totRow = `<tr style="background:var(--s1)">
          <td style="padding:6px 10px;font-size:12px;font-weight:700;border:1px solid var(--border)">Campus Total</td>
          <td style="${tdS()};font-weight:700">${$n(data.campus.totalSqft)}</td>
          <td style="${tdS()}"></td>
          <td style="${tdS()}"></td>
          <td style="${tdS()}"></td>
          <td style="${tdS()}"></td>
          <td style="${tdS('var(--em)')};font-weight:700"${missingMonthsList.length ? ` title="${_escHtml(missingMonthsList.join(', '))}"` : ''}>${$f(data.campus.totalCost, 0)}${missingMonthsList.length ? `<div style="font-size:10px;font-weight:600;color:var(--warn)">${missingMonthsList.length} building${missingMonthsList.length === 1 ? '' : 's'} with missing months</div>` : ''}</td>
          <td style="${tdS('var(--violet)')};font-weight:700">${data.campus.campusEUI != null ? $n(data.campus.campusEUI, 1) : '—'}</td>
          <td></td>
        </tr>`;

  const footnotes = `
        ${
          noSqftList.length
            ? `<div style="padding:8px 18px 0;font-size:11px;color:var(--text2)">⚠ ${noSqftList.length} of ${data.buildings.length} buildings excluded from campus EUI — no square footage on file: ${noSqftList.map(_escHtml).join(', ')}</div>`
            : ''
        }
        ${
          noMeterList.length
            ? `<div style="padding:4px 18px 8px;font-size:11px;color:var(--text2)">⚠ ${noMeterList.length} of ${data.buildings.length} buildings have no meter/bill data on file: ${noMeterList.map(_escHtml).join(', ')}</div>`
            : ''
        }`;

  content.innerHTML = `
        <div style="padding:14px 18px;background:var(--s2);border-bottom:1px solid var(--border)">
          <div style="font-size:14px;font-weight:800;font-family:var(--head);color:var(--em);margin-bottom:10px">🧾 ${_escHtml(projName)} — Utility Audit / Energy Use Intensity Report</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px">
            ${data.campus.totalSqft ? `<div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Campus Sq Ft</div><div style="font-size:15px;font-weight:800">${$n(data.campus.totalSqft)}</div></div>` : ''}
            <div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Total Annual Spend</div><div style="font-size:15px;font-weight:800;color:var(--em)">${$f(data.campus.totalCost)}</div></div>
            ${data.campus.campusEUI != null ? `<div style="background:var(--s1);border:1px solid var(--border);border-radius:7px;padding:8px 11px"><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px">Campus Blended Energy Use Intensity</div><div style="font-size:15px;font-weight:800;color:var(--violet)">${$n(data.campus.campusEUI, 1)} <span style="font-size:10px;font-weight:400">kBtu/ft² per year</span></div></div>` : ''}
          </div>
        </div>
        <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:12px">
          <thead><tr style="background:var(--s1)"><th style="${thS};text-align:left">Building</th>
            <th style="${thS}">Sq Ft</th><th style="${thS}">Electric (kWh / $)</th><th style="${thS}">Gas (Therms / $)</th>
            <th style="${thS}">Propane (Gal / $)</th><th style="${thS}">Water/Sewer/Steam/Storm $</th>
            <th style="${thS}">Total Spend</th><th style="${thS}">Site Energy Use Intensity</th><th style="${thS};text-align:left">Flags</th></tr></thead>
          <tbody>${rows}${totRow}</tbody>
        </table></div>
        ${footnotes}
        <div style="padding:16px 18px 20px">
          <button class="btn btn-primary btn-sm" onclick="downloadUtilityAudit(${projId}, 'word')">Download Word</button>
          <button class="btn btn-primary btn-sm" onclick="downloadUtilityAudit(${projId}, 'pdf')">Download PDF</button>
        </div>`;
}

/* ── RENDER RIGHT DETAIL: Building header + Meters ── */
/* ── ACTIVE METER WORKSPACE STATE ── */
let udActiveMid = null;
const _udActiveMids = {}; // per-container active meter: keyed by wrap element id

function _getActiveMid(wrap) {
  if (!wrap || wrap === document.getElementById('udDetailWrap')) return udActiveMid;
  return _udActiveMids[wrap.id] !== undefined ? _udActiveMids[wrap.id] : udActiveMid;
}
function _setActiveMid(wrap, mid) {
  if (!wrap || wrap === document.getElementById('udDetailWrap')) {
    udActiveMid = mid;
    return;
  }
  _udActiveMids[wrap.id] = mid;
}
let udActiveTab = 'bills';
let udNormMetric = 'total'; // 'perday' | 'total' | 'weather'  (chart Y-axis in Norm tab) — default monthly
let udNormChartVis = true; // chart visible in Norm tab
let udBlChartVis = true; // chart visible in Baseline tab
let udBlMetric = 'total'; // 'perday' | 'total' — baseline chart metric, default monthly
let udBlOverlay = false; // overlay raw bill data on baseline chart
let _perfMetric = 'total'; // 'perday' | 'total' — perf chart metric, default monthly
let _perfOverlay = false; // overlay raw bill data on perf chart
let _perfChartVis = true; // perf chart visible
let _perfWeatherMode = 'actual'; // 'actual' | 'normal' — weather mode for expected usage (Update a1f2b3c4)
let _regressionPanelVis = false; // show/hide regression coefficients panel in Norm tab
let _maCharts = {};

// The meter pills (one per meter, with the flagged-bill badge) and the Add Meter pill. renderUDDetail draws them;
// udRefreshMeterPills draws them again when bills change, so a pill never shows an old count.
function udMeterPillsHtml(meters, b, _curMid) {
  return (
    meters
      .map((m) => {
        const active = m.id === _curMid;
        const bcount = (m.bills || []).length;
        // Flagged BILLS on this meter: the ONE shared flag function (computations/bill-flags.js).
        const _mFlags = computeMeterFlagSummary(m, b);
        const _pClsMap = {
          Electric: ' elec-pill',
          Gas: ' gas-pill',
          Water: ' water-pill',
          Sewer: ' sewer-pill',
          Stormwater: ' storm-pill',
        };
        const _pCls = _pClsMap[m.commodity] || '';
        const _pTxtMap = {
          Electric: '#7dd8ff',
          Gas: '#ffb040',
          Water: '#38bdf8',
          Sewer: '#a78bfa',
          Stormwater: '#9ca3af',
        };
        const _pTxt = _pTxtMap[m.commodity] || 'var(--text2)';
        const _blTag = udMeterBaselineChipHtml(udSelProjId, m);
        const _flagTag = udFlagBadgeHtml(_mFlags);
        const _mGaps = computeMeterGaps(m, !isBaselineExcluded(udSelProjId, m.id));
        const _gapTag = udGapTextHtml(_mGaps, _mGaps.length && { meterId: m.id, later: _mGaps[0].later }, 'pill');
        return (
          '<button class="ma-meter-pill' +
          _pCls +
          (active ? ' active' : '') +
          '" onclick="udSelectMeter(\'' +
          m.id +
          '\',this)">' +
          commodityPill(m.commodity) +
          (m.provider
            ? '<span style="font-size:9px;color:var(--text3);max-width:80px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
              _escHtml(m.provider.replace(/City of /i, '').replace(/ Company$/i, '')) +
              '</span>'
            : '') +
          '<span style="font-size:11px;color:var(--text3)">' +
          bcount +
          ' bill' +
          (bcount !== 1 ? 's' : '') +
          (_gapTag ? ' · ' + _gapTag : '') +
          '</span>' +
          _blTag +
          _flagTag +
          '</button>'
        );
      })
      .join('') +
    // Add Meter pill sits directly after the existing meter pills so users don't
    // have to hunt for the add button in the header bar.
    '<button class="ma-meter-pill ma-add-meter-pill" onclick="openMeterModal(null,\'' +
    udSelProjId +
    "','" +
    udSelBldgId +
    '\')" title="Add a new meter to this building">' +
    '<span style="font-size:14px;font-weight:700;color:var(--em)">+</span>' +
    '<span style="font-size:12px;font-weight:600;color:var(--em)">Add Meter</span>' +
    '</button>'
  );
}

function renderUDDetail(targetWrap) {
  const wrap = targetWrap || document.getElementById('udDetailWrap');
  window._udActiveWrap = wrap; // always track which wrap is being rendered into
  const hdr = targetWrap ? null : document.getElementById('udDetailHdr');
  const hdrTitle = targetWrap ? null : document.getElementById('udDetailHdrTitle');
  const hdrSub = targetWrap ? null : document.getElementById('udDetailHdrSub');
  if (!wrap) return;
  window._udSelBldgId = udSelBldgId;

  if (!udSelBldgId || !udSelProjId) {
    if (hdr) hdr.style.display = 'none';
    const bar = document.getElementById('udProjPanelBar');
    if (bar && !udSelProjId) bar.style.display = 'none';
    wrap.innerHTML = udSelProjId
      ? '<div class="ud-empty"><div class="ud-empty-ico">🏢</div><div>Select a building from the left to view meters</div></div>'
      : '<div class="ud-empty"><div class="ud-empty-ico">📁</div><div>Select a project and building<br>from the left to view meters</div></div>';
    return;
  }
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) {
    wrap.innerHTML = '<div class="ud-empty">Building not found</div>';
    return;
  }

  if (hdr) hdr.style.display = 'flex';
  if (hdrTitle) hdrTitle.textContent = b.name;
  // Baseline + BAS Savings Report button (2026-09-22): shown for a building with a full-year
  // baseline or saved setpoint options, flagged ⚠ while any report input is missing — the
  // visibility/flag logic lives with the report (wdUpdateReportButton, report-engine-woodland.js).
  if (typeof wdUpdateReportButton === 'function') wdUpdateReportButton(udSelProjId, b.id);
  _bldgStatsPanelVis = false;
  _bldgPerfPanelVis = false;
  _bldgSavProjPanelVis = false;
  const bsBtn = document.getElementById('ud-bldg-stats-btn');
  if (bsBtn) {
    bsBtn.style.borderColor = '';
    bsBtn.style.color = '';
  }
  const bpBtn = document.getElementById('ud-bldg-perf-btn');
  if (bpBtn) {
    bpBtn.style.borderColor = '';
    bpBtn.style.color = '';
  }
  const spBtn = document.getElementById('ud-bldg-savproj-btn');
  if (spBtn) {
    spBtn.style.borderColor = '';
    spBtn.style.color = '';
  }
  if (hdrSub) {
    const parts = [];
    if (b.addr) parts.push('<span>📍 ' + _escHtml(b.addr) + '</span>');
    if (b.zip) parts.push('<span>📮 ' + _escHtml(b.zip) + '</span>');
    if (b.sqft) parts.push('<span>📐 ' + Number(b.sqft).toLocaleString() + ' sq ft</span>');
    if (!_weatherZipFor(udSelProjId, b.id))
      parts.push('<span style="color:var(--warn)">No ZIP code: weather cannot load</span>');
    const meters = b.meters || [];
    parts.push('<span>⚡ ' + meters.length + ' meter' + (meters.length !== 1 ? 's' : '') + '</span>');
    // Trust indicator (building-level summary): "X of Y meters frozen" — Y is
    // meters that actually have bill data (the only ones baselines apply to),
    // X is how many of those have a FROZEN (locked, isBaselineFrozen()) baseline.
    // Reuses the same shared flag as the meter-chip badge and Baseline-tab pill —
    // display-only, reads existing data, no new storage.
    // P0 35105124(a): the compact count keeps its original "X of Y frozen" text
    // (space here is tight), but the tooltip now breaks out the two different
    // NOT-frozen causes via getBaselineTrustState() so hovering explains WHY,
    // matching the wording used on the chip and Baseline-tab pill.
    const _metersWithBills = meters.filter((mm) => (mm.bills || []).length > 0);
    if (_metersWithBills.length > 0) {
      const _frozenCt = _metersWithBills.filter((mm) => isBaselineFrozen(mm)).length;
      const _noWeatherCt = _metersWithBills.filter((mm) => getBaselineTrustState(mm) === 'no-weather').length;
      const _inheritedCt = _metersWithBills.filter((mm) => getBaselineTrustState(mm) === 'inherited').length;
      const _frozenAll = _frozenCt === _metersWithBills.length;
      const _frozenColor = _frozenAll ? 'var(--violet)' : _frozenCt === 0 ? 'var(--warn)' : 'var(--text2)';
      const _frozenIco = _frozenAll ? '🔒' : _frozenCt === 0 ? '⚠️' : '🔒';
      const _breakdown = [];
      if (_frozenCt) _breakdown.push('🔒 ' + _frozenCt + ' frozen');
      if (_noWeatherCt)
        _breakdown.push('⚠ ' + _noWeatherCt + ' saved without weather data — re-save after uploading weather');
      if (_inheritedCt)
        _breakdown.push('🔗 ' + _inheritedCt + ' auto-inherited — not frozen; open Baseline and Save to freeze');
      const _title =
        'Meters with a frozen (locked) baseline, out of meters that have bill data' +
        (_breakdown.length ? ' — ' + _breakdown.join(' · ') : '');
      parts.push(
        '<span style="color:' +
          _frozenColor +
          '" title="' +
          _title.replace(/"/g, '&quot;') +
          '">' +
          _frozenIco +
          ' ' +
          _frozenCt +
          ' of ' +
          _metersWithBills.length +
          ' meters frozen</span>',
      );
    }
    hdrSub.innerHTML = parts.join('');
  }

  const meters = (b.meters || []).filter((m) => isShownCommodity(udSelProjId, m.commodity));
  if (!meters.length) {
    wrap.innerHTML =
      '<div class="ud-empty"><div class="ud-empty-ico">⚡</div><div>No meters yet.<br><button class="btn btn-em btn-sm" style="margin-top:12px" onclick="openMeterModal(null,\'' +
      udSelProjId +
      "','" +
      udSelBldgId +
      '\')">+ Add Meter</button></div></div>';
    return;
  }

  // Use per-container active mid so standalone and embed don't share state
  let _curMid = _getActiveMid(wrap);
  if (!_curMid || !meters.find((m) => m.id === _curMid)) {
    _curMid = meters[0].id;
    _setActiveMid(wrap, _curMid);
  }
  if (wrap === document.getElementById('udDetailWrap')) udActiveMid = _curMid;
  else udActiveMid = _curMid; // temporarily set global so renderMeterWorkspace works

  const pills = udMeterPillsHtml(meters, b, _curMid);

  wrap.innerHTML =
    '<div class="ma-meter-bar">' +
    '<div class="ma-meter-pills">' +
    pills +
    '</div>' +
    '<div style="display:flex;gap:6px;flex-shrink:0">' +
    '<button class="btn btn-ghost btn-sm" onclick="openAuditLogModal()" title="View change history">📋 History</button>' +
    '<button class="btn btn-ghost btn-sm" onclick="openMeterModal(\'' +
    udActiveMid +
    "','" +
    udSelProjId +
    "','" +
    udSelBldgId +
    '\')" title="Edit this meter: name, account, commodity, units">✏️ Edit</button>' +
    '<span style="display:flex;gap:6px;margin-left:14px;padding-left:14px;border-left:1px solid var(--border2)" title="Destructive actions: each one asks you to confirm first">' +
    '<button class="btn btn-ghost btn-sm"' + (window.CH_AUTH ? CH_AUTH.ownerOnlyAttrs() : '') + ' style="color:var(--danger);border-color:var(--danger)" onclick="deleteAllBills(\'' +
    udActiveMid +
    "','" +
    udSelProjId +
    "','" +
    udSelBldgId +
    '\')" title="Delete all bills in this meter (asks you to confirm first)">🗑 Clear Bills</button>' +
    '<button class="btn-del"' + (((meters.find((x) => x.id === _curMid) || {}).baseline || {}).contractFrozen && window.CH_AUTH ? CH_AUTH.ownerOnlyAttrs() : '') + ' onclick="deleteMeter(\'' +
    udActiveMid +
    "','" +
    udSelProjId +
    "','" +
    udSelBldgId +
    '\')" title="Delete this meter and its bills (asks you to confirm first)">✕</button>' +
    '</span>' +
    '</div>' +
    '</div>' +
    '<div id="maMeterWorkspace"></div>';

  renderMeterWorkspace();
}

function _resolveEmbedContext(el) {
  // When called from a Projects-embed meter/tab, set the correct proj/bldg context
  if (!el) return null;
  const ws = el.closest('[id^="proj-ud-body"]') || el.closest('#udDetailWrap');
  if (!ws) return null;
  window._udActiveWrap = ws;
  const m = ws.id && ws.id.match(/^proj-ud-body-(\d+)$/);
  if (m) {
    const pid = Number(m[1]);
    udSelProjId = pid;
    udSelBldgId = projUDSelBldg[pid] || udSelBldgId;
  }
  return ws;
}
function udSelectMeter(mid, el) {
  const ws = _resolveEmbedContext(el);
  if (ws) _setActiveMid(ws, mid);
  udActiveMid = mid;
  udActiveTab = 'bills';
  _bldgStatsPanelVis = false;
  _bldgPerfPanelVis = false;
  _bldgSavProjPanelVis = false;
  saveUDSession();
  const isEmbed = window._udActiveWrap && window._udActiveWrap !== document.getElementById('udDetailWrap');
  renderUDDetail(isEmbed ? window._udActiveWrap : undefined);
}
function maSetTab(tab, el) {
  udActiveTab = tab;
  saveUDSession();
  _resolveEmbedContext(el);
  renderMeterWorkspace();
}

let _bldgStatsPanelVis = false;
let _bldgPerfPanelVis = false;
let _bldgSavProjPanelVis = false;

function toggleBldgStatsPanel() {
  _bldgStatsPanelVis = !_bldgStatsPanelVis;
  _bldgPerfPanelVis = false;
  const btn = document.getElementById('ud-bldg-stats-btn');
  if (btn) {
    btn.style.borderColor = _bldgStatsPanelVis ? 'var(--em)' : '';
    btn.style.color = _bldgStatsPanelVis ? 'var(--em)' : '';
  }
  const pbtn = document.getElementById('ud-bldg-perf-btn');
  if (pbtn) {
    pbtn.style.borderColor = '';
    pbtn.style.color = '';
  }
  if (_bldgStatsPanelVis) {
    const wrap = document.getElementById('udDetailWrap');
    if (!wrap) return;
    const b = getUDBldg(udSelProjId, udSelBldgId);
    if (!b) return;
    wrap.style.cssText = 'display:flex;flex-direction:column;min-height:0;min-width:0;overflow:hidden;';
    wrap.innerHTML =
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;padding:12px 16px 0;flex-shrink:0">' +
      '<button class="btn btn-ghost btn-sm" onclick="toggleBldgStatsPanel()">← Back to Meters</button>' +
      '</div>' +
      '<div id="bldgStatsPaneInner" style="padding:0 16px 16px;overflow-y:auto;flex:1;min-height:0"></div>';
    renderBuildingStatsPane(document.getElementById('bldgStatsPaneInner'), b);
  } else {
    renderUDDetail();
  }
}

function toggleBldgPerfPanel() {
  _bldgPerfPanelVis = !_bldgPerfPanelVis;
  _bldgStatsPanelVis = false;
  _bldgSavProjPanelVis = false;
  const pbtn = document.getElementById('ud-bldg-perf-btn');
  if (pbtn) {
    pbtn.style.borderColor = _bldgPerfPanelVis ? 'var(--em)' : '';
    pbtn.style.color = _bldgPerfPanelVis ? 'var(--em)' : '';
  }
  const sbtn = document.getElementById('ud-bldg-stats-btn');
  if (sbtn) {
    sbtn.style.borderColor = '';
    sbtn.style.color = '';
  }
  const spbtn = document.getElementById('ud-bldg-savproj-btn');
  if (spbtn) {
    spbtn.style.borderColor = '';
    spbtn.style.color = '';
  }
  if (_bldgPerfPanelVis) {
    const wrap = document.getElementById('udDetailWrap');
    if (!wrap) return;
    const b = getUDBldg(udSelProjId, udSelBldgId);
    if (!b) return;
    wrap.style.cssText = 'display:flex;flex-direction:column;min-height:0;min-width:0;overflow:hidden;';
    wrap.innerHTML =
      '<div style="display:flex;align-items:center;gap:8px;padding:12px 16px 0;flex-shrink:0">' +
      '<button class="btn btn-ghost btn-sm" onclick="toggleBldgPerfPanel()">← Back to Meters</button>' +
      '</div>' +
      '<div id="bldgPerfPaneInner" style="padding:0 16px 16px;overflow-y:auto;flex:1;min-height:0"></div>';
    renderBldgPerfPane(document.getElementById('bldgPerfPaneInner'), b);
    bpRecalc(); // the results table is filled by bpRecalc once the pane is in the page (same as the project-tab path, core.js toggleProjUDPanel)
  } else {
    renderUDDetail();
  }
}

function toggleBldgSavProjPanel() {
  _bldgSavProjPanelVis = !_bldgSavProjPanelVis;
  _bldgStatsPanelVis = false;
  _bldgPerfPanelVis = false;
  const spbtn = document.getElementById('ud-bldg-savproj-btn');
  if (spbtn) {
    spbtn.style.borderColor = _bldgSavProjPanelVis ? 'var(--em)' : '';
    spbtn.style.color = _bldgSavProjPanelVis ? 'var(--em)' : '';
  }
  const sbtn = document.getElementById('ud-bldg-stats-btn');
  if (sbtn) {
    sbtn.style.borderColor = '';
    sbtn.style.color = '';
  }
  const pbtn = document.getElementById('ud-bldg-perf-btn');
  if (pbtn) {
    pbtn.style.borderColor = '';
    pbtn.style.color = '';
  }
  if (_bldgSavProjPanelVis) {
    const wrap = document.getElementById('udDetailWrap');
    if (!wrap) return;
    const b = getUDBldg(udSelProjId, udSelBldgId);
    if (!b) return;
    wrap.style.cssText = 'display:flex;flex-direction:column;min-height:0;min-width:0;overflow:hidden;';
    wrap.innerHTML =
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;padding:12px 16px 0;flex-shrink:0">' +
      '<button class="btn btn-ghost btn-sm" onclick="toggleBldgSavProjPanel()">← Back to Meters</button>' +
      '</div>' +
      '<div id="bldgSavProjPaneInner" style="padding:0 16px 16px;overflow-y:auto;flex:1;min-height:0"></div>';
    const _b3 = getUDBldg(udSelProjId, udSelBldgId);
    if (_b3) {
      try {
        const _k = 'bldgsavproj_cfg_' + (_b3.id || _b3.name);
        const _c = DB.get(_k, {});
        if ('moBase' in _c) {
          delete _c.moBase;
          DB.set(_k, _c);
        }
      } catch (e) {}
    }
    renderBldgSavProjPane(document.getElementById('bldgSavProjPaneInner'), b);
  } else {
    renderUDDetail();
  }
}

function renderMeterWorkspace() {
  const _wrap = window._udActiveWrap || document.getElementById('udDetailWrap');
  const ws = _wrap ? _wrap.querySelector('#maMeterWorkspace') : document.getElementById('maMeterWorkspace');
  if (!ws) return;
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) return;
  const m = b.meters.find((m) => m.id === udActiveMid);
  if (!m) return;
  const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
  const incl = m.inclusive !== false;

  const tabs = [
    { id: 'bills', label: '📋 Bills' },
    { id: 'norm', label: '🌡️ Normalized' },
    { id: 'baseline', label: '📊 Baseline' },
    { id: 'stats', label: '📈 Meter Data' },
    { id: 'perf', label: '💡 Meter Performance' },
    { id: 'pipeline', label: '🔀 Data Pipeline' },
  ];

  ws.innerHTML =
    '<div class="ma-tabs">' +
    tabs
      .map(
        (t) =>
          '<button class="ma-tab' +
          (t.id === udActiveTab ? ' active' : '') +
          '" onclick="maSetTab(\'' +
          t.id +
          '\',this)">' +
          t.label +
          '</button>',
      )
      .join('') +
    '</div>' +
    '<div id="maPane" style="padding:18px 20px;overflow-y:auto;"></div>';

  const pane = ws.querySelector('#maPane') || document.getElementById('maPane');
  // Fix 2026-09-13 (scrollbar-bounded-flex, ui-standards.md "Scroll rules — canonical
  // panel pattern"): #maPane is CSS-bounded (flex:1;min-height:0;overflow-y:auto — see
  // the #maPane rule in energy-department.html) and #maMeterWorkspace is overflow:hidden,
  // so #maPane is ALWAYS the correct height on every render with no JS measurement.
  // The bills tab still needs its OWN nested scroll region one level deeper
  // (.bills-scroll-body, inside .ud-bill-tbl's split header/body table layout) — for
  // that tab #maPane itself must not scroll, so it gets overflow:hidden here instead
  // and stays a flex column so its .bills-thead-wrap / .bills-scroll-body children lay
  // out top-to-bottom with the scroll region flexed to fill the remainder.
  // min-width:0 is mandatory alongside min-height:0 on both this pane and
  // .bills-scroll-body so the table can shrink below its intrinsic content width and
  // show a horizontal scrollbar instead of pushing the whole column wider than
  // .ud-layout can accommodate.
  if (udActiveTab === 'bills') {
    pane.style.cssText = 'display:flex;flex-direction:column;min-height:0;min-width:0;overflow:hidden;flex:1;';
  } else {
    pane.style.cssText = 'display:block;padding:18px 20px;overflow-y:auto;flex:1;min-height:0;';
  }
  if (udActiveTab === 'bills') renderBillsPane(pane, m, bills, incl);
  if (udActiveTab === 'norm') renderNormPane(pane, m, bills, incl);
  if (udActiveTab === 'baseline') renderBaselinePane(pane, m, bills, incl);
  if (udActiveTab === 'stats') renderMeterDataPane(pane, m, bills, incl);
  if (udActiveTab === 'perf') renderPerfPane(pane, m, bills, incl);
  if (udActiveTab === 'pipeline') renderPipelinePane(pane, m, bills, incl);
}

/* ══════════════════════════════════════════
         BILLS TAB
      ══════════════════════════════════════════ */
// billMonth, detectGap → moved to computations/normalization.js

// ── CONDENSED VIEW CATEGORIES (Update 90) ──
// In condensed view, the Bills data table collapses the per-line charge
// columns into aggregate "category" columns (kWh Cost, kW Cost, Other
// Charges, etc.) for an at-a-glance total breakdown. Detailed view keeps
// the full BILL_SCHEMA column set. Per-meter preference stored in
// DB['bills_view_state_' + meterId].
//
// Each entry: { label, type, w, compute?, key? }
//  - compute(row) returns the value to display
//  - key is an alternative — read row[key] directly (for totalCost)

/* ─────────────────────────────────────────────────────────────
   _gasUsageDisplay(r, unit) / _effectiveGasBillUnit(m)  (2026-09-22)
   BUG: the Bills table's Gas usage columns read their own single field
   directly (e.g. Usage (MMBtu) only read r.naturalGasMMbtu) with no
   fallback, so a bill whose usage was captured in a DIFFERENT gas field
   — e.g. a CSV-imported bill that only ever wrote naturalGasTherms (see
   v869/computations/savings.js resolveGasUsageTherms) — rendered blank
   even though real usage data existed on the row. v869 fixed this for
   the SAVINGS calc only; this is the matching DISPLAY fix, reusing the
   exact same resolver (single source of truth for gas usage fallback).

   _gasUsageDisplay(r, unit) resolves a bill's usage in Therms basis via
   resolveGasUsageTherms(r), then converts into whichever unit the
   caller's column represents. Display-only — never writes to `r`.

   _effectiveGasBillUnit(m) — getMeterBillUnit(m) trusts the meter's
   stored billUnit blindly, picking exactly one usage column to show.
   Some meters carry MIXED-source bill history (part CSV-imported —
   Therms only — part OCR'd from a provider PDF — MMBtu/CCF native),
   so the configured billUnit's own field can be the SPARSER one. When
   more of a meter's own bills carry real native data in Therms than in
   the meter's configured unit, Therms is the better-evidenced "as
   billed" unit for this meter's actual history — show that column
   instead of a column that's mostly empty. Meters with no such gap
   (the overwhelming majority — pure OCR or pure CSV sourcing) are
   unaffected: the comparison only flips when Therms coverage is
   strictly greater.
───────────────────────────────────────────────────────────── */
function _gasUsageDisplay(r, unit) {
  // null = no usage on the bill (missing, shows as a dash); a real 0 stays 0.
  const thermsBasis = resolveGasUsageThermsOrNull(r || {});
  if (thermsBasis === null) return null;
  if (unit === 'MMBtu') return thermsBasis / 10;
  if (unit === 'CCF') return convertUnit(thermsBasis, 'Therms', 'CCF', 'Gas');
  return thermsBasis; // Therms
}
function _effectiveGasBillUnit(m) {
  const configured = getMeterBillUnit(m);
  const bills = (m && m.bills) || [];
  if (!bills.length) return configured;
  const nativeCount = (field) => bills.filter((b) => parseBillNumber(b[field]) > 0).length;
  const nTherms = Math.max(nativeCount('therms'), nativeCount('naturalGasTherms'));
  const nForConfigured =
    configured === 'MMBtu'
      ? nativeCount('naturalGasMMbtu')
      : configured === 'CCF'
        ? nativeCount('naturalGasCCF')
        : nTherms; // Therms/MCF/DTh/BTU-configured meters compare against themselves — never overridden
  return nTherms > nForConfigured ? 'Therms' : configured;
}

const CONDENSED_CATEGORIES = {
  Electric: [
    { label: 'Usage (kWh)', type: 'number', w: 110, compute: (r) => parseBillNumber(r.kwh) },
    {
      label: 'kWh Cost $',
      type: 'currency',
      w: 100,
      compute: (r) => getBillKwhCost(r),
    },
    {
      // Blended kWh rate — prefer stored rate from bill, fall back to computation
      label: 'kWh Rate $/kWh',
      type: 'rate',
      w: 110,
      compute: (r) => {
        const stored = getStoredRate(r, 'kwh');
        if (stored > 0) return stored;
        const cost = getBillKwhCost(r);
        const kwh = parseBillNumber(r.kwh);
        return kwh > 0 ? cost / kwh : 0;
      },
    },
    { label: 'Actual kW', type: 'number', w: 90, compute: (r) => parseBillNumber(r.demandKW) },
    { label: 'Billed kW', type: 'number', w: 90, compute: (r) => parseBillNumber(r.billedKW) },
    { label: 'Facilities kW', type: 'number', w: 100, compute: (r) => parseBillNumber(r.facKW) },
    {
      label: 'kW Cost $',
      type: 'currency',
      w: 100,
      // getBillFacKWCost (computations/rates.js) — the ONE accessor for Facilities kW Cost
      // (2026-09-23 single-source fix); never read r.facKWCost/r.facilitiesCharge directly.
      compute: (r) => getBillKwCost(r) + getBillFacKWCost(r),
    },
    {
      // Blended kW rate — SSOT getStoredKwRate() (computations/rates.js): stored
      // totalKwRate -> granular charge fields (demandCharge+tdcCharge+facilitiesCharge)
      // -> legacy kwCost+facKWCost. Bills, Meter Performance, and the savings engine all
      // call this same function so the three surfaces can never diverge (2026-09-10).
      label: 'kW Rate $/kW',
      type: 'rate',
      w: 110,
      compute: (r) => (typeof getStoredKwRate === 'function' ? getStoredKwRate(r) : 0),
    },
    {
      label: 'Other Charges $',
      type: 'currency',
      w: 120,
      // getBillOtherCost + getBillTaxCost (computations/rates.js): every line that is not energy,
      // demand or facilities. One formula for this cell and for every roll-up that reads it.
      compute: (r) => getBillOtherCost(r) + getBillTaxCost(r),
    },
    { label: 'Total Cost $', type: 'currency', w: 110, key: 'totalCost' },
  ],
  Gas: [
    { label: 'Usage (CCF)', type: 'number', w: 100, gasUnit: 'CCF', compute: (r) => _gasUsageDisplay(r, 'CCF') },
    {
      label: 'Usage (Therms)',
      type: 'number',
      w: 110,
      gasUnit: 'Therms',
      compute: (r) => _gasUsageDisplay(r, 'Therms'),
    },
    {
      label: 'Usage (MMBtu)',
      type: 'number',
      w: 110,
      gasUnit: 'MMBtu',
      compute: (r) => _gasUsageDisplay(r, 'MMBtu'),
    },
    {
      label: 'Gas Cost $',
      type: 'currency',
      w: 100,
      compute: (r) => parseBillNumber(r.gasCharge) + parseBillNumber(r.fuelAdjustment),
    },
    { label: 'Total Cost $', type: 'currency', w: 110, key: 'totalCost' },
  ],
  Water: [
    { label: 'Usage (gal)', type: 'number', w: 100, compute: (r) => parseBillNumber(r.waterUsage) },
    {
      label: 'Water Cost $',
      type: 'currency',
      w: 110,
      compute: (r) => parseBillNumber(r.waterCharge) + parseBillNumber(r.waterProtectionFee),
    },
    { label: 'Total Cost $', type: 'currency', w: 110, key: 'totalCost' },
  ],
  Sewer: [
    { label: 'Usage (gal)', type: 'number', w: 100, compute: (r) => parseBillNumber(r.sewerUsage) },
    { label: 'Sewer Cost $', type: 'currency', w: 110, compute: (r) => parseBillNumber(r.sewerCharge) },
    { label: 'Total Cost $', type: 'currency', w: 110, key: 'totalCost' },
  ],
  Stormwater: [
    { label: 'Stormwater Cost $', type: 'currency', w: 130, compute: (r) => parseBillNumber(r.stormWaterCharge) },
    { label: 'Total Cost $', type: 'currency', w: 110, key: 'totalCost' },
  ],
  Propane: [
    { label: 'Usage (Gal)', type: 'number', w: 100, compute: (r) => parseBillNumber(r.gallonsDelivered) },
    { label: 'Unit Price $', type: 'currency', w: 100, compute: (r) => parseBillNumber(r.unitPrice) },
    {
      label: 'Subtotal $',
      type: 'currency',
      w: 100,
      compute: (r) => parseBillNumber(r.subtotal),
    },
    { label: 'Tax $', type: 'currency', w: 90, compute: (r) => parseBillNumber(r.tax) },
    { label: 'Total Cost $', type: 'currency', w: 110, key: 'totalCost' },
  ],
};
function _billsTableViewState(mid) {
  // Default sort: newest first (descending). This is the ONE shared default
  // for the Bills table — sortAsc is only true when the user has explicitly
  // chosen ascending (via toggleBillsTableSort). Missing/undefined sortAsc
  // means no explicit user choice was ever saved, so it falls back to the
  // newest-first default rather than assuming ascending.
  try {
    const s = DB.get('bills_view_state_' + mid);
    if (s && typeof s === 'object') {
      return {
        mode: s.mode === 'condensed' ? 'condensed' : 'detailed',
        hidden: Array.isArray(s.hidden) ? s.hidden : [],
        sortAsc: s.sortAsc === true, // default descending (newest first)
      };
    }
  } catch (e) {}
  try {
    const s = JSON.parse(localStorage.getItem('ch_settings') || '{}');
    if (s.defaultTableSettings && typeof s.defaultTableSettings === 'object') {
      const d = s.defaultTableSettings;
      return {
        mode: d.mode === 'condensed' ? 'condensed' : 'detailed',
        hidden: Array.isArray(d.hidden) ? d.hidden : [],
        sortAsc: false,
      };
    }
  } catch (e) {}
  return { mode: 'detailed', hidden: [], sortAsc: false };
}
function toggleBillsTableSort(mid, evt) {
  const state = _billsTableViewState(mid);
  state.sortAsc = !state.sortAsc;
  _saveBillsTableViewState(mid, state);
  // Resolve the correct _udActiveWrap from the clicked element so embedded
  // project views find the right workspace (fixes stale tempDiv reference).
  if (evt && evt.target) _resolveEmbedContext(evt.target);
  udActiveMid = mid;
  if (typeof renderMeterWorkspace === 'function') renderMeterWorkspace();
}
function _saveBillsTableViewState(mid, state) {
  try {
    DB.set('bills_view_state_' + mid, state);
  } catch (e) {}
}

// Build the Bills-table Settings modal body for a given meter. Shows a
// Detailed/Condensed view toggle, then a checkbox list of every
// togglable column for that commodity + mode.
function openBillsTableSettings(mid) {
  // Resolve meter — search across all projects/buildings since the
  // sticky-header context may not be fully in scope (safer than relying
  // on udSelProjId/udSelBldgId for this popup).
  // BLOCKER C fix (section 2e): customer-deduplicated walk so a building shared by 2+
  // projects is scanned once, not once per sharing project.
  let meter = null;
  forEachCustomerBuilding(projects || [], (bl) => {
    if (meter) return;
    for (const mm of bl.meters || []) {
      if (mm.id === mid) {
        meter = mm;
        break;
      }
    }
  });
  if (!meter) return;
  const state = _billsTableViewState(mid);
  // Togglable columns depend on mode.
  let items;
  if (state.mode === 'condensed' && CONDENSED_CATEGORIES[meter.commodity]) {
    // For Gas meters, only list the usage column that matches the meter's bill unit
    // so the settings modal doesn't offer a toggle for a column that won't appear.
    const _settingsBillUnit = meter.commodity === 'Gas' ? getMeterBillUnit(meter) : null;
    items = CONDENSED_CATEGORIES[meter.commodity]
      .filter((c) => {
        if ((_settingsBillUnit === 'CCF' || _settingsBillUnit === 'MMBtu') && c.gasUnit === 'Therms') return false;
        if (_settingsBillUnit !== 'CCF' && _settingsBillUnit && c.gasUnit === 'CCF') return false;
        if (_settingsBillUnit !== 'MMBtu' && c.gasUnit === 'MMBtu') return false;
        return true;
      })
      .map((c) => ({
        key: c.label,
        label: c.label,
      }));
  } else {
    const SKIP = new Set([
      'start',
      'end',
      'numberOfDays',
      'utilityCompany',
      'customerName',
      'serviceAddress',
      'accountNumber',
      'meterNumber',
    ]);
    // For Gas meters in detailed mode, only list the usage column matching the
    // meter's bill unit so the settings modal doesn't show a toggle for a column
    // that won't appear in the table.
    const _detailSettingsBillUnit = meter.commodity === 'Gas' ? getMeterBillUnit(meter) : null;
    items = _billSchemaFor(meter.commodity)
      .filter((e) => {
        if (e.section || SKIP.has(e.key)) return false;
        if (_detailSettingsBillUnit && e.gasUnit === 'CCF' && _detailSettingsBillUnit !== 'CCF') return false;
        if (
          _detailSettingsBillUnit &&
          e.gasUnit === 'Therms' &&
          (_detailSettingsBillUnit === 'CCF' || _detailSettingsBillUnit === 'MMBtu')
        )
          return false;
        if (_detailSettingsBillUnit && e.gasUnit === 'MMBtu' && _detailSettingsBillUnit !== 'MMBtu') return false;
        return true;
      })
      .map((e) => ({ key: e.key, label: e.label }));
  }
  const hiddenSet = new Set(state.hidden || []);
  const viewToggle = `
                <div class="bts-view-toggle">
                  <button class="bts-view-btn${state.mode === 'detailed' ? ' sel' : ''}" onclick="setBillsTableViewMode('${mid}','detailed')">Detailed</button>
                  <button class="bts-view-btn${state.mode === 'condensed' ? ' sel' : ''}" onclick="setBillsTableViewMode('${mid}','condensed')">Condensed</button>
                </div>
                <div class="bts-section-hdr">
                  Columns shown (${state.mode === 'condensed' ? 'condensed categories' : 'detailed fields'})
                </div>`;
  const rowsHtml = items
    .map(
      (it) =>
        `<label class="bts-row">
                      <input type="checkbox" data-key="${String(it.key).replace(/"/g, '&quot;')}" ${hiddenSet.has(it.key) ? '' : 'checked'}>
                      <span>${it.label}</span>
                    </label>`,
    )
    .join('');
  // Dynamic modal overlay — uses the site's existing .modal-bg/.modal
  // pattern so styling matches the rest of the app. Built on open,
  // destroyed on close to avoid stale state.
  const existing = document.getElementById('billsTableSettingsModal');
  if (existing) existing.remove();
  const overlay = document.createElement('div');
  overlay.id = 'billsTableSettingsModal';
  overlay.className = 'modal-bg open';
  overlay.style.zIndex = '10000';
  overlay.setAttribute('onclick', 'if (event.target === this) closeBillsTableSettings();');
  overlay.innerHTML = `
                <div class="modal" style="width:480px;min-width:360px;max-height:80vh">
                  <div class="modal-hdr">
                    <span class="modal-title">⚙ Bills Table Settings</span>
                    <button class="modal-x" onclick="closeBillsTableSettings()">✕</button>
                  </div>
                  <div class="modal-body bts-modal-body" data-meter-id="${mid}">
                    ${viewToggle}
                    <div class="bts-rows-wrap">${rowsHtml}</div>
                  </div>
                  <div class="modal-ftr" style="align-items:center">
                    <button class="btn btn-ghost" onclick="resetBillsColumnWidths('${mid}')" title="Clear saved column widths so columns auto-fit to content">Reset Column Widths</button>
                    <div style="margin-left:auto;display:flex;gap:8px">
                      <button class="btn btn-ghost" onclick="closeBillsTableSettings()">Cancel</button>
                      <button class="btn btn-em" onclick="saveBillsTableSettings('${mid}')">Save</button>
                    </div>
                  </div>
                </div>`;
  document.body.appendChild(overlay);
}
function closeBillsTableSettings() {
  const el = document.getElementById('billsTableSettingsModal');
  if (el) el.remove();
}
// Called when the user clicks Detailed or Condensed inside the modal.
// We persist the mode change immediately and re-open the modal with the
// new mode's column list, so the user can fine-tune hidden columns
// against the view they're actually going to see.
function setBillsTableViewMode(mid, mode) {
  const state = _billsTableViewState(mid);
  state.mode = mode === 'condensed' ? 'condensed' : 'detailed';
  // Reset hidden list when switching modes — the key namespaces differ
  // (detailed uses schema keys, condensed uses category labels).
  state.hidden = [];
  _saveBillsTableViewState(mid, state);
  openBillsTableSettings(mid);
}
function saveBillsTableSettings(mid) {
  const body = document.querySelector('#billsTableSettingsModal .bts-modal-body');
  if (!body) return;
  const state = _billsTableViewState(mid);
  const hidden = [];
  body.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    if (!cb.checked) hidden.push(cb.getAttribute('data-key'));
  });
  state.hidden = hidden;
  _saveBillsTableViewState(mid, state);
  closeBillsTableSettings();
  // Re-render the meter's bills pane so the new column set shows.
  if (typeof renderMeterWorkspace === 'function') renderMeterWorkspace();
}

// Reset saved column widths for a meter's bills table so auto-fit recalculates
// on next render. Clears the bills_col_widths_<mid> DB key, closes
// the settings modal, and re-renders the workspace.
function resetBillsColumnWidths(mid) {
  DB.remove('bills_col_widths_' + mid);
  closeBillsTableSettings();
  if (typeof renderMeterWorkspace === 'function') renderMeterWorkspace();
}

function renderBillsPane(pane, m, bills, incl) {
  // Show the dock and period strip again in case a batch run hid them
  if (!window._pdfQueue) _pdfSetQueueBusy(false);

  const isElec = m.commodity === 'Electric';
  const isGas = m.commodity === 'Gas';

  const normInfoTip = `<span style="position:relative;display:inline-block">
          <button class="norm-info-btn" onclick="toggleNormTip(this)" title="How is Normalized Month calculated?">ℹ️</button>
          <div class="norm-info-tooltip" id="normInfoTip-${m.id}">
            <strong>Normalized Month</strong><br>
            Each billing period is assigned to the calendar month that contains the majority of its billing days.
            For example, a bill from Jan 18 – Feb 17 spans more days in January, so it maps to <em>Jan</em>.
            This ensures each month in the Normalized and Baseline tabs represents a consistent calendar month
            without gaps or duplicates, regardless of when the utility reads the meter.
          </div>
        </span>`;

  // ── Sort direction (Update 122; default flipped 2026-09-23) ──
  // Read from viewState (bills_view_state_<mid>). Default descending (newest first).
  // toggleBillsTableSort() flips and re-renders; a saved per-meter choice always wins.
  const viewState = _billsTableViewState(m.id);
  const sortAsc = viewState.sortAsc !== false;
  // bills arrives pre-sorted ascending from renderMeterWorkspace; reverse if descending.
  if (!sortAsc) bills = bills.slice().reverse();
  const sortArrow = sortAsc ? ' ↑' : ' ↓';
  const sortTitle = sortAsc
    ? 'Sorted oldest first — click to sort newest first'
    : 'Sorted newest first — click to sort oldest first';

  // ── Column definitions (Update 82, revised in Update 90) ──
  // Base columns (#, Norm. Month, Start, End, Days) come first. Norm. Month,
  // Start, and End are sticky-frozen to the left edge so they stay visible
  // during horizontal scroll. # is the leftmost non-sticky row-number column
  // (Fix 3113c062). Then commodity-dependent columns (detailed OR condensed —
  // see Update 90 view mode). Action column last, with a gear button
  // that opens the per-meter table settings modal.
  const COL_BASE = [
    // Fix 3113c062: row-number column — sticky so its 32px width is included
    // in the cumulative left offset before Normalized Month. Narrow, non-resizable.
    { h: '#', a: '', w: 32, minW: 32, sticky: true },
    {
      h:
        `<span style="cursor:pointer;user-select:none" onclick="toggleBillsTableSort('${m.id}',event)" title="${sortTitle}">Normalized Month${sortArrow}</span> ` +
        normInfoTip,
      a: 'lbl',
      w: 150,
      minW: 140,
      sticky: true,
    },
    // Start/End widths must fit "12/31/2026" (10 chars) at the tabular
    // font — 105px minimum so saved resize widths can't clip dates.
    { h: 'Start', a: 'lbl', w: 105, minW: 105, sticky: true },
    { h: 'End', a: 'lbl', w: 105, minW: 105, sticky: true },
    { h: 'Days', a: '', w: 50 },
  ];
  // Fields whose value is already reflected in the base columns, or
  // whose text shape makes them unfit for a table cell. Kept in the
  // modal + schema so the user can still edit them; just hidden from
  // the table.
  const TABLE_SKIP_KEYS = new Set([
    'start',
    'end',
    'numberOfDays',
    'utilityCompany',
    'customerName',
    'serviceAddress',
    'accountNumber',
    'meterNumber',
    'deliveryDate',
  ]);
  const hiddenSet = new Set(viewState.hidden || []);
  // Condensed view: use CONDENSED_CATEGORIES[commodity] (falls back to
  // the detailed schema if no category map exists). Hidden toggles still
  // apply (user can hide individual category columns if desired).
  // Detailed view: use the full BILL_SCHEMA column set minus skips + hidden.
  // Total Cost gets rightSticky:true (Update 93) so it stays pinned to the
  // right edge alongside the Actions column.
  let COL_FIELDS;
  if (viewState.mode === 'condensed' && CONDENSED_CATEGORIES[m.commodity]) {
    // For Gas meters, only show the usage column that matches the meter's bill unit.
    // Bills store usage in either naturalGasCCF or naturalGasTherms depending on
    // what the utility actually bills in — show only the relevant column, not both.
    // _effectiveGasBillUnit (2026-09-22) overrides getMeterBillUnit's configured
    // unit when a meter's own bills actually carry MORE native data in Therms —
    // see its doc comment above CONDENSED_CATEGORIES.
    const billUnit = isGas ? _effectiveGasBillUnit(m) : null;
    COL_FIELDS = CONDENSED_CATEGORIES[m.commodity]
      .filter((c) => {
        if (isGas && c.gasUnit === 'CCF' && billUnit !== 'CCF') return false;
        if (isGas && c.gasUnit === 'Therms' && (billUnit === 'CCF' || billUnit === 'MMBtu')) return false;
        if (isGas && c.gasUnit === 'MMBtu' && billUnit !== 'MMBtu') return false;
        return !hiddenSet.has(c.label);
      })
      .map((c) => ({
        h: c.label,
        a: c.type === 'text' || c.type === 'date' ? 'lbl' : '',
        w: c.w || 100,
        k: c.label,
        category: c,
        rightSticky: c.key === 'totalCost',
      }));
  } else {
    // For Gas meters in detailed view, only show the usage column that matches
    // the meter's bill unit (Therms or CCF) — both exist in BILL_SCHEMA.Gas so
    // we filter out the one that doesn't apply. _effectiveGasBillUnit (2026-09-22)
    // — see doc comment above CONDENSED_CATEGORIES.
    const _detailBillUnit = isGas ? _effectiveGasBillUnit(m) : null;
    const schemaForTable = _billSchemaFor(m.commodity).filter((e) => {
      if (e.section) return false;
      if (TABLE_SKIP_KEYS.has(e.key)) return false;
      if (hiddenSet.has(e.key)) return false;
      if (isGas && e.gasUnit === 'CCF' && _detailBillUnit !== 'CCF') return false;
      if (isGas && e.gasUnit === 'Therms' && (_detailBillUnit === 'CCF' || _detailBillUnit === 'MMBtu')) return false;
      if (isGas && e.gasUnit === 'MMBtu' && _detailBillUnit !== 'MMBtu') return false;
      return true;
    });
    // The gas rate cell is getStoredRate(bill, 'gas') = gas charge / therms (resolveGasUsageTherms), so it is always $/Therm,
    // whatever unit the meter shows its usage in (Therms, CCF, Mcf, MMBtu).
    COL_FIELDS = schemaForTable.map((e) => ({
      h: e.key === 'totalGasRate' && isGas ? 'Total $/Therm Rate' : e.label + (e.type === 'currency' ? ' $' : ''),
      a: e.type === 'text' || e.type === 'date' ? 'lbl' : '',
      w: _billColumnWidth(e),
      k: e.key,
      entry: e,
      rightSticky: e.key === 'totalCost',
    }));
  }
  // When unit conversion is active, annotate usage column headers with
  // a tooltip showing the original bill unit (Task 3).
  if (_isConversionActive(m)) {
    const billUnit = getMeterBillUnit(m);
    const dispUnit = getMeterDisplayUnit(m);
    const convTip = `Converted from ${billUnit} to ${dispUnit}`;
    COL_FIELDS.forEach((c) => {
      const isUsageCol = c.entry
        ? _BILL_USAGE_KEYS.has(c.entry.key)
        : c.category &&
          c.category.type === 'number' &&
          /kwh|ccf|therm|usage|gallon/i.test(c.category.label) &&
          !/kw\b|rate|\$/i.test(c.category.label);
      if (isUsageCol) {
        c.h = `<span title="${convTip}">${c.h} ⇄</span>`;
      }
    });
  }
  // Action/settings column: gear icon + "Table Settings" label, full
  // cell is clickable (resize handle is a sibling div so clicks on the
  // 5px right edge still resize without triggering the modal).
  const COL_ACTION = [
    {
      h: `<div class="bts-header-btn" onclick="openBillsTableSettings('${m.id}')" title="Table Settings">
                        <span class="bts-icon">⚙</span>
                        <span class="bts-label">Table Settings</span>
                      </div>`,
      a: 'td-actions',
      w: 100,
      rightSticky: true,
    },
  ];
  const cols = [...COL_BASE, ...COL_FIELDS, ...COL_ACTION];

  const tblHead =
    `<thead><tr>` +
    cols
      .map((c, i) => {
        const classes = [c.a];
        if (c.sticky) classes.push('sticky-col');
        if (c.rightSticky) classes.push('sticky-col-right');
        return `<th class="${classes.filter(Boolean).join(' ')}" data-col="${i}">${c.h}<div class="col-resize-handle" data-col="${i}"></div></th>`;
      })
      .join('') +
    `</tr></thead>`;

  const colgroup = '';

  // ── Bill flags: the ONE shared flag function (computations/bill-flags.js). The banner, the meter pill,
  // the building badge, the Review Bill Corrections panel and the data-quality score all call it.
  const billFlagSummary = computeMeterFlagSummary(m, getUDBldg(udSelProjId, udSelBldgId));
  const billFlags = billFlagSummary.perBill;

  // Build rows with gap detection + outlier highlighting
  let tblBody = '';
  // Build a dynamic field→column-index map from the cols array so flag
  // icons land on the right column even after Update 82 added new
  // commodity-aware columns. Column 0 = #, 1 = Norm Month, 2 = Start,
  // 3 = End, 4 = Days; field columns start at 5. `days` is always base column 4.
  // (Shifted by 1 from pre-Fix-3113c062 values due to new # column at index 0.)
  const fieldColMap = { days: 4 };
  cols.forEach((c, i) => {
    if (c.k) fieldColMap[c.k] = i;
  });
  const isPropaneMeter = (m.commodity || '').toLowerCase() === 'propane';
  // Gaps from the shared finder. Ascending view: the gap row sits above the bill that starts at g.later.
  // Descending view: above the bill that ends at g.earlier (the displayed-previous row is the later bill).
  const _meterGaps = computeMeterGaps(m, !isBaselineExcluded(udSelProjId, m.id));
  const _gapForRow = (r) => _meterGaps.find((g) => (sortAsc ? r.start === g.later : r.end === g.earlier));
  bills.forEach((row, idx) => {
    if (idx > 0 && !isPropaneMeter) {
      // When sorted descending, the "previous" row in the display is chronologically later.
      // Swap prevEnd/curStart so gap detection always sees the earlier bill's end and
      // the later bill's start — same logic as ascending, just from the other direction.
      let prevEnd = sortAsc ? bills[idx - 1].end : row.end;
      let curStart = sortAsc ? row.start : bills[idx - 1].start;
      // Bug #17: Track whether we walked past empty-date rows to find a valid end date.
      // When true, the gap message will note that a row with missing dates was found.
      // Only walk backward in ascending mode — in descending mode prevEnd/curStart were
      // already swapped to chronological order, so the iteration direction differs.
      let _gapSkippedEmptyRows = false;
      if (sortAsc && (!prevEnd || !curStart)) {
        let pi = idx - 1;
        while (pi >= 0 && !bills[pi].end) {
          pi--;
          _gapSkippedEmptyRows = true;
        }
        prevEnd = pi >= 0 ? bills[pi].end : null;
      }
      // Bug #26: Detect overlap (prevEnd > curStart by more than 3 days) before gap check.
      // Overlap and gap are mutually exclusive — if periods overlap, the "days" column
      // may flag as out-of-norm but that doesn't tell the user WHY. Show a specific
      // overlap warning in amber (distinct from the red gap warning) so the issue is clear.
      if (prevEnd && curStart && calcDays(curStart, prevEnd, false) > 3) {
        const overlapDays = calcDays(curStart, prevEnd, false);
        tblBody += `<tr class="ud-bill-overlap-row"><td colspan="${cols.length}"><div class="ud-bill-overlap-msg">⚠ Overlapping billing periods — ${overlapDays} day${overlapDays !== 1 ? 's' : ''} of overlap between ${fmtDate(curStart)} and ${fmtDate(prevEnd)} (check for duplicate or incorrect dates)</div></td></tr>`;
      } else if (_gapForRow(row)) {
        // ONE gap finder: the pair and the day count come from computeMeterGaps (same result the
        // gap chips use). Earlier/later are already in chronological order.
        const _g = _gapForRow(row);
        const gapEarlier = _g.earlier;
        const gapLater = _g.later;
        // 2026-09-25 (estimate-row day-count fix, d5b815dc): use the site's one shared
        // day-count function (calcDays, respects the Inclusive/Exclusive "Day calc" toggle)
        // instead of a raw ms-diff, so this line always matches the "Estimate missing period"
        // row's day count below (estimateMissingPeriod / csv-import.js already uses calcDays).
        // The raw diff undercounts by 1 in Inclusive mode (the site's default) since it never
        // added the +1 for the shared boundary day — calcDays's number is the correct one.
        const gapDays = _g.days;
        const gapMonths = Math.round(gapDays / 30);
        // Bug #17: If we skipped over empty-date rows to find the valid end date, add a note
        // so the user knows there's a row with missing dates adjacent to this gap.
        const _emptyRowNote = _gapSkippedEmptyRows
          ? ' · ⚠ A row above has missing dates — delete it and re-extract the source PDF'
          : '';
        // General "Estimate missing period" action (feat/estimate-missing-period, 2026-09-25,
        // replaces the one-meter Client C High June-2025 special case that used to live here):
        // any meter's real gap (detectGap already excludes 1-3 day month-boundary/read-date
        // artifacts — same threshold the "Gap in data" message above already uses) gets a button
        // that estimates the missing period's usage from the day-weighted average daily usage of
        // the bill right before and right after the gap. Usage estimated, per Matt's 2026-09-25
        // decision, extended 2026-09-29: total cost is filled ONLY from the next bill's actual
        // "Previously Billed" value (never estimated); demand is never estimated. See estimateMissingPeriod().
        // Deliberately NOT class="btn-edit" — `.ud-bill-tbl .btn-edit` (this row lives inside the
        // Bills table) fixes that class to a 24x24 icon-only square for the ✏️/✕ row buttons,
        // which clipped this button's text down to a sliver. Inline styles instead, sized for
        // real text content; flex-shrink:0 + white-space:nowrap keep it from being compressed in
        // the wide (horizontally-scrolled) .ud-bill-gap-msg flex row.
        const estimateBtn = `<button style="margin-left:10px;padding:2px 10px;flex-shrink:0;white-space:nowrap;width:auto;height:auto;border:1px solid var(--em);border-radius:5px;background:transparent;color:var(--em);font-size:11px;font-weight:600;cursor:pointer;font-family:var(--font)" onclick="estimateMissingPeriod('${m.id}','${gapEarlier}','${gapLater}')" title="Estimate this period's usage from the day-weighted average of the surrounding bills">➕ Estimate missing period</button>`;
        tblBody += `<tr class="ud-bill-gap-row" data-gap-later="${_escHtml(gapLater)}"><td colspan="${cols.length}"><div class="ud-bill-gap-msg"><span style="flex-shrink:0;white-space:nowrap">⚠️ Gap in data — ${gapMonths > 1 ? '~' + gapMonths + ' months (' : ''}${gapDays} day${gapDays !== 1 ? 's' : ''}${gapMonths > 1 ? ')' : ''} missing between ${fmtDate(gapEarlier)} and ${fmtDate(gapLater)}${_emptyRowNote}</span>${estimateBtn}</div></td></tr>`;
      }
    }
    // Flags for this row come from the shared summary (dismissed flags are already removed).
    const flags = billFlags[row.id] || [];
    let rowHtml = renderBillRow(row, m, incl, bills, cols, idx + 1);
    // Meter change and charge part indicators (icons only — onclick stays as showBillSplitPanel from renderBillRow)
    if (row.Meter1_ReadStart) {
      rowHtml = rowHtml.replace(
        /(<td class="norm-mon-cell[^"]*"[^>]*>)/,
        '$1<span title="Meter change: this bill has more than one meter line (Meter 1 and Meter 2 reads), for example when a meter was replaced. Click the row to see each line." style="font-size:10px;margin-right:3px;cursor:help">⚡</span>',
      );
    }
    // Fix 8dade129: removed 💲 emoji injection from the Normalized Month cell —
    // the dollar-sign icon was misleading in a date column. Charge-parts detail
    // is still accessible via the row click → split panel.
    // Add amber background and colored flag badges for flagged rows
    // Only a bill with a COUNTED flag (BILL_COUNTED_FLAG_RULES: what changes usage, cost or dates) gets the amber tint
    // and the dots. A bill whose flags are all outside that list shows no warning text.
    const _rowCounted = flags.some((f) => BILL_COUNTED_FLAG_RULES.includes(f.rule));
    if (_rowCounted) {
      const _flagTitle = _escHtml(billRowHoverText(billFlagLabel(row, bills, idx), flags)); // same text as the banner
      // If the <tr> already has a class attribute, append to it; otherwise insert a new one
      if (/(<tr[^>]*)\sclass="/.test(rowHtml)) {
        rowHtml = rowHtml.replace(/(<tr[^>]*\sclass=")/, '$1bill-flagged ');
        rowHtml = rowHtml.replace(/(<tr)(\s)/, (m0, t, sp) => t + ' title="' + _flagTitle + '"' + sp);
      } else {
        rowHtml = rowHtml.replace(/(<tr)([ >])/, (m0, t, sp) => t + ' class="bill-flagged" title="' + _flagTitle + '"' + sp);
      }
      flags.forEach((f) => {
        if (f.field == null || fieldColMap[f.field] == null) return;
        const colIdx = fieldColMap[f.field];
        const _warnTip = f.label + ': ' + f.message;
        // Use red dot for errors, amber for warnings
        const _dotColor = f.severity === 'error' ? 'var(--danger,#ef4444)' : 'var(--amber)';
        // Click a dot to dismiss that one flag (stored by rule id; other flags on the bill stay)
        const _dismissAttr = ` onclick="event.stopPropagation();dismissBillFlag('${udSelProjId}','${udSelBldgId}','${m.id}','${row.id}','${f.dismissId}','');return false;"`;
        const _dismissTip = ' Click to dismiss.';
        let tdCount = 0;
        rowHtml = rowHtml.replace(/<td([^>]*)>/g, (match, attrs) => {
          tdCount++;
          if (tdCount === colIdx + 1) {
            return `<td${attrs}><span title="${(_warnTip + _dismissTip).replace(/"/g, '&quot;')}" style="cursor:pointer;color:${_dotColor};font-size:10px;margin-right:3px;user-select:none"${_dismissAttr}>●</span>`;
          }
          return match;
        });
      });
    }
    // BAS Analysis button — shown when BAS trend data exists for this building
    // during the bill's date range.  Calls btOpenBillCorrelation in bas-trends.js.
    if (
      row.start &&
      row.end &&
      udSelBldgId &&
      typeof btHasBASDataForPeriod === 'function' &&
      btHasBASDataForPeriod(udSelProjId, udSelBldgId, row.start, row.end)
    ) {
      const _basOnClick = `event.stopPropagation();btOpenBillCorrelation('${udSelProjId}','${udSelBldgId}','${row.start}','${row.end}');return false;`;
      const _basBtn =
        `<button class="btn-edit" onclick="${_basOnClick}" title="View BAS trend analysis for this billing period" ` +
        `style="color:var(--green);font-size:11px;padding:2px 5px;">&#128200;</button>`;
      rowHtml = rowHtml.replace(/(<td class="td-actions[^"]*"[^>]*>)/, '$1' + _basBtn);
    }
    tblBody += rowHtml;
    if (row.Meter1_ReadStart) {
      const mtrId = 'meter-detail-' + row.id;
      const fmtMtr = (v) => {
        if (!v) return '—';
        const n = parseBillNumber(v);
        return n === null ? v : n.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
      };
      const mtrDetail =
        '<tr id="' +
        mtrId +
        '" style="display:none" class="meter-detail-row">' +
        '<td colspan="' +
        cols.length +
        '" style="padding:6px 12px;background:var(--s2)">' +
        '<table style="width:auto;border-collapse:collapse;font-size:12px;margin:2px 0">' +
        '<tr style="color:var(--text2);font-weight:600">' +
        '<td style="padding:2px 10px">Meter</td>' +
        '<td style="padding:2px 10px">Read Start</td>' +
        '<td style="padding:2px 10px">Read End</td>' +
        '<td style="padding:2px 10px">Start Read</td>' +
        '<td style="padding:2px 10px">End Read</td>' +
        '<td style="padding:2px 10px">Difference</td>' +
        '<td style="padding:2px 10px">Multiplier</td>' +
        '<td style="padding:2px 10px">kWh Used</td>' +
        '<td style="padding:2px 10px">KW Used</td>' +
        '<td style="padding:2px 10px">RKVA Used</td>' +
        '</tr>' +
        '<tr>' +
        '<td style="padding:2px 10px;font-weight:600">1</td>' +
        '<td style="padding:2px 10px">' +
        (row.Meter1_ReadStart || '—') +
        '</td>' +
        '<td style="padding:2px 10px">' +
        (row.Meter1_ReadEnd || '—') +
        '</td>' +
        '<td style="padding:2px 10px">' +
        fmtMtr(row.Meter1_StartRead) +
        '</td>' +
        '<td style="padding:2px 10px">' +
        fmtMtr(row.Meter1_EndRead) +
        '</td>' +
        '<td style="padding:2px 10px">' +
        fmtMtr(row.Meter1_ReadDiff) +
        '</td>' +
        '<td style="padding:2px 10px">' +
        fmtMtr(row.Meter1_Multiplier) +
        '</td>' +
        '<td style="padding:2px 10px">' +
        fmtMtr(row.Meter1_kWh) +
        '</td>' +
        '<td style="padding:2px 10px">' +
        fmtMtr(row.Meter1_KW) +
        '</td>' +
        '<td style="padding:2px 10px">' +
        fmtMtr(row.Meter1_RKVA) +
        '</td>' +
        '</tr>' +
        '<tr>' +
        '<td style="padding:2px 10px;font-weight:600">2</td>' +
        '<td style="padding:2px 10px">' +
        (row.Meter2_ReadStart || '—') +
        '</td>' +
        '<td style="padding:2px 10px">' +
        (row.Meter2_ReadEnd || '—') +
        '</td>' +
        '<td style="padding:2px 10px">' +
        fmtMtr(row.Meter2_StartRead) +
        '</td>' +
        '<td style="padding:2px 10px">' +
        fmtMtr(row.Meter2_EndRead) +
        '</td>' +
        '<td style="padding:2px 10px">' +
        fmtMtr(row.Meter2_ReadDiff) +
        '</td>' +
        '<td style="padding:2px 10px">' +
        fmtMtr(row.Meter2_Multiplier) +
        '</td>' +
        '<td style="padding:2px 10px">' +
        fmtMtr(row.Meter2_kWh) +
        '</td>' +
        '<td style="padding:2px 10px">' +
        fmtMtr(row.Meter2_KW) +
        '</td>' +
        '<td style="padding:2px 10px">' +
        fmtMtr(row.Meter2_RKVA) +
        '</td>' +
        '</tr>' +
        '</table></td></tr>';
      tblBody += mtrDetail;
    }
    if (row._chargeParts && Object.keys(row._chargeParts).length) {
      const cpId = 'charge-detail-' + row.id;
      let cpRows = '';
      for (const [chargeField, parts] of Object.entries(row._chargeParts)) {
        const label = chargeField
          .replace(/([A-Z])/g, ' $1')
          .replace(/^ /, '')
          .replace(/Charge$/, '')
          .trim();
        cpRows +=
          '<tr style="color:var(--text2);font-weight:600"><td colspan="5" style="padding:4px 10px;border-top:1px solid var(--border)">' +
          label +
          '</td></tr>';
        parts.forEach((p, i) => {
          const fmtAmt =
            p.charge != null
              ? '$' +
                parseFloat(p.charge).toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })
              : '—';
          const fmtQty =
            p.qty != null
              ? parseFloat(p.qty).toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })
              : '—';
          const fmtRate =
            p.rate != null
              ? '$' + parseFloat(p.rate).toLocaleString('en-US', { minimumFractionDigits: 6, maximumFractionDigits: 6 })
              : '—';
          cpRows +=
            '<tr><td style="padding:2px 10px;color:var(--text3)">' +
            (p.season === 'Sum' ? 'Summer' : p.season === 'Win' ? 'Winter' : '(' + (i + 1) + ')') +
            '</td><td style="padding:2px 10px;font-family:var(--mono)">' +
            fmtQty +
            '</td><td style="padding:2px 10px;font-family:var(--mono)">' +
            fmtRate +
            '</td><td style="padding:2px 10px;color:var(--text3)">' +
            (p.unit || '') +
            '</td><td style="padding:2px 10px;font-family:var(--mono);font-weight:600">' +
            fmtAmt +
            '</td></tr>';
        });
      }
      tblBody +=
        '<tr id="' +
        cpId +
        '" style="display:none" class="charge-detail-row"><td colspan="' +
        cols.length +
        '" style="padding:6px 12px;background:var(--s2)"><table style="width:auto;border-collapse:collapse;font-size:12px;margin:2px 0"><tr style="color:var(--text2);font-weight:600;font-size:10px"><td style="padding:2px 10px">#</td><td style="padding:2px 10px">Quantity</td><td style="padding:2px 10px">Rate</td><td style="padding:2px 10px">Unit</td><td style="padding:2px 10px">Amount</td></tr>' +
        cpRows +
        '</table></td></tr>';
    }
  });
  // Empty terminator row with visible borders (Update 90) — gives the
  // table a clean bottom edge instead of blending into the scroll area.
  if (bills.length > 0) {
    tblBody +=
      '<tr class="ud-bill-empty-row">' +
      cols
        .map((c, i) => {
          const classes = [];
          if (c.sticky) classes.push('sticky-col');
          if (c.rightSticky) classes.push('sticky-col-right');
          const classAttr = classes.length ? ' class="' + classes.join(' ') + '"' : '';
          const dataAttr =
            (c.sticky ? ' data-sticky="' + i + '"' : '') + (c.rightSticky ? ' data-sticky-right="' + i + '"' : '');
          return '<td' + classAttr + dataAttr + '>&nbsp;</td>';
        })
        .join('') +
      '</tr>';
  }

  if (bills.length === 0) {
    pane.innerHTML =
      '<div class="ma-csv-drop" onclick="openCsvImportForMeter(\'' +
      m.id +
      '\')" ondragover="event.preventDefault();this.classList.add(\'drag\')" ondragleave="this.classList.remove(\'drag\')" ondrop="udMeterDropHandler(event,\'' +
      m.id +
      '\')">' +
      '<div class="ma-csv-drop-title">📥 Drop CSV or PDF or click to import bill data</div>' +
      '<div class="ma-csv-drop-sub">CSV: one row per billing period · PDF: routes to PDF extraction</div>' +
      '</div>';
    return;
  }

  // Meter number fallback (item 5a, 2026-09-23): m.meter is the meter-level field, but some
  // meters were created before a meter number was ever entered — the bills themselves usually
  // carry one in bill.meterNumber (set at import/extraction time). Fall back to the most common
  // non-empty bill.meterNumber across this meter's bills so the header isn't a bare '—' when
  // the data actually has it; never writes m.meter, display-only.
  const _bfMeterNo =
    m.meter ||
    (function () {
      const counts = {};
      (bills || []).forEach((b) => {
        const v = (b.meterNumber || '').toString().trim();
        if (v) counts[v] = (counts[v] || 0) + 1;
      });
      let best = '',
        bestN = 0;
      for (const k in counts) {
        if (counts[k] > bestN) {
          best = k;
          bestN = counts[k];
        }
      }
      return best;
    })();
  // Sticky header (frozen) — billing count + controls
  const stickyHdrInner =
    '<div class="bills-sticky-left">' +
    '<div class="bills-sticky-title" title="' +
    bills.length +
    ' Billing Period' +
    (bills.length !== 1 ? 's' : '') +
    (bills.length ? ' · ' + getDateRange(bills) : '') +
    '">' +
    bills.length +
    ' Billing Period' +
    (bills.length !== 1 ? 's' : '') +
    (bills.length ? ' · ' + getDateRange(bills) : '') +
    ' </div>' +
    '<div class="bills-sticky-sub" title="Account: ' +
    _escHtml(m.account || '—') +
    ' · Meter: ' +
    _escHtml(_bfMeterNo || '—') +
    '">Account: ' +
    _escHtml(m.account || '—') +
    ' · Meter: ' +
    _escHtml(_bfMeterNo || '—') +
    '</div>' +
    '</div>' +
    '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
    '<button class="btn btn-ghost btn-sm" onclick="openCsvImportForMeter(\'' +
    m.id +
    '\')">📥 Import more periods via CSV</button>' +
    '<button class="btn btn-ghost btn-sm" onclick="openPDFImportFromBills(\'' +
    m.id +
    '\')">📄 Import via PDF</button>' +
    '<button class="btn btn-ghost btn-sm" title="Attach PDF files to billing periods you already have. Nothing is read from the PDF." onclick="openAttachBillPdfs(\'' +
    m.id +
    '\')">📎 Attach bill PDFs</button>' +
    '<div class="ud-incl-toggle">' +
    '<span style="font-size:11px;color:var(--text2)" title="How the Days column counts a billing period: with or without the end day">Day calculation:</span>' +
    '<button class="ud-incl-btn' +
    (incl ? ' sel' : '') +
    '" title="Inclusive: count the start and end day (Aug 27 to Sep 28 = 33 days)" onclick="setMeterIncl(\'' +
    m.id +
    '\',true)">Inclusive</button>' +
    '<button class="ud-incl-btn' +
    (!incl ? ' sel' : '') +
    '" title="Exclusive: count the start day only (Aug 27 to Sep 28 = 32 days)" onclick="setMeterIncl(\'' +
    m.id +
    '\',false)">Exclusive</button>' +
    '</div>' +
    '<button class="btn btn-ghost btn-sm" onclick="openExportModal(\'meter\',\'' +
    m.id +
    '\')" title="Export this meter\'s billing data">📤 Export</button>' +
    '<button class="btn btn-em btn-sm" onclick="openBillModal(\'' +
    m.id +
    '\')">+ Add Period</button>' +
    '<button id="vcm-toggle" class="btn btn-ghost btn-sm' +
    (_vcmActive ? ' active' : '') +
    '" onclick="toggleValueCorrectionMode()" title="Value Correction Mode — click numeric cells to correct values">✏️ Correct</button>' +
    (typeof tableZoomControlHTML === 'function'
      ? tableZoomControlHTML('maPane', 'en_bills_zoom_' + m.id, 'bills-zoom-lbl-' + m.id)
      : '') +
    '</div>';

  // Flag banner
  // d2fe8e5e (reopened): this banner sits between .bills-sticky-hdr and
  // .bills-thead-wrap. The avail-height calc in renderMeterWorkspace used to sum
  // fixed sibling offsetHeights and never accounted for this banner (or margins on
  // any sibling), so on any meter with flagged billing periods the .bills-scroll-body
  // maxHeight cap came out too tall — pushing the horizontal scrollbar past the
  // bottom edge of #maMeterWorkspace's clip boundary (only reachable by scrolling
  // the workspace itself). Fixed by switching that calc to a getBoundingClientRect
  // measurement, which accounts for this banner automatically — no class hook needed.
  // Each flagged bill's label and plain-language reason, listed inside the banner so no hover is needed. The text
  // comes from billFlagLine (computations/bill-flags.js), the same function the row hover uses.
  const flagReasonLines =
    billFlagSummary.flaggedBills > 0
      ? bills
          .map((r, i) => ({ r, i }))
          .filter((x) => billFlagSummary.countedPerBill[x.r.id])
          .map(
            (x) =>
              '<div class="bill-flag-reason" style="padding:1px 0;color:var(--text);font-weight:400">' +
              _escHtml(billFlagLine(billFlagLabel(x.r, bills, x.i), billFlagSummary.countedPerBill[x.r.id])) +
              '</div>',
          )
          .join('')
      : '';
  // No preamble: the banner is the reason lines themselves, one per flagged bill.
  const flagBanner =
    billFlagSummary.flaggedBills > 0
      ? '<div id="billFlagBanner" style="padding:8px 14px;background:var(--amber-dim);border:1px solid rgba(245,158,11,.25);border-radius:6px;margin:8px 14px;font-size:12px;color:var(--amber);font-weight:500;display:flex;align-items:flex-start;gap:8px">' +
        '<span>⚠</span>' +
        '<div class="bill-banner-list">' +
        flagReasonLines +
        '</div></div>'
      : '';

  // Layout: info bar (fixed) + header table (fixed) + scrolling body table
  // Single scrollable container — thead frozen via split-table, auto column sizing
  // d2fe8e5e: seed `width:auto` BEFORE first paint, overriding .ud-bill-tbl's own
  // `width:100%` CSS. This is deliberately NOT a `table-layout:fixed` + colgroup
  // seed (tried first, reverted — see note below) — the browser's native
  // auto-layout pass must still run once so real per-column content width
  // (including any row past the first, since auto-layout shares one measured
  // width across every cell in a column) can be captured; forcing fixed-layout
  // before that first measurement would permanently lock every column at its
  // seed value, since table-layout:fixed cells report their column's assigned
  // width via getBoundingClientRect() regardless of actual content length —
  // silently clipping any real content that needs more room than the seed
  // hint (violates "never hide values"). `width:100%` alone was the actual bug
  // (stretch-to-fill an oversized #maPane before any JS runs); removing just
  // that, and leaving layout auto, gives the RAF measurement in
  // _recomputeBillsColLayout a true, unstretched content-driven width to read
  // — exactly what it needs before growing/flooring/freezing it via colgroup.
  pane.innerHTML =
    '<div class="bills-sticky-hdr">' +
    stickyHdrInner +
    '</div>' +
    flagBanner +
    '<div class="bills-thead-wrap" id="billsTheadWrap" style="overflow-x:auto;flex-shrink:0;">' +
    '<table class="ud-bill-tbl" id="billsHdrTbl" style="width:auto">' +
    tblHead +
    '</table>' +
    '</div>' +
    '<div class="bills-scroll-body" id="billsScrollBody">' +
    '<table class="ud-bill-tbl" id="billsBodyTbl" style="width:auto">' +
    '<tbody>' +
    tblBody +
    '</tbody>' +
    '</table>' +
    '</div>';

  // Apply persisted zoom to bills table (restores stored zoom level on every bills tab open)
  if (typeof setTableZoom === 'function') {
    requestAnimationFrame(function () {
      setTableZoom('maPane', null, 'en_bills_zoom_' + m.id, 'bills-zoom-lbl-' + m.id);
    });
  }

  // VCM delegated click listener (Update a3a423eb) — single handler on the body table
  // so it survives re-renders and doesn't leak multiple listeners
  var vcmBodyTbl = pane.querySelector('#billsBodyTbl');
  if (vcmBodyTbl) {
    if (vcmBodyTbl._vcmHandler) vcmBodyTbl.removeEventListener('click', vcmBodyTbl._vcmHandler, true);
    vcmBodyTbl._vcmHandler = function (e) {
      if (!_vcmActive) return;
      var td = e.target.closest('td[data-vcm-field]');
      if (!td) return;
      e.stopPropagation(); // prevent row click (showBillSplitPanel)
      showVCMPopover(td);
    };
    // Capture phase: the row's own onclick (showBillSplitPanel) is on a <tr> BELOW this table, so a bubble-phase stop is too late.
    vcmBodyTbl.addEventListener('click', vcmBodyTbl._vcmHandler, true);
    // Re-apply vcm-active class if mode was already on when table re-rendered
    if (_vcmActive) vcmBodyTbl.classList.add('vcm-active');
  }

  // d2fe8e5e: track latest render context so the module-level debounced
  // resize listener (declared near the top of this file) can re-run column
  // layout after a live window resize, with no full re-render/reload needed.
  _lastBillsRenderCtx = { pane, m, cols };

  // After browser auto-sizes body table, copy column widths to header table so they align
  requestAnimationFrame(() => {
    _recomputeBillsColLayout(pane, m, cols);

    const hdrTbl = pane.querySelector('#billsHdrTbl');
    const bodyTbl = pane.querySelector('#billsBodyTbl');
    const theadWrap = pane.querySelector('#billsTheadWrap');
    const scrollBody = pane.querySelector('#billsScrollBody');
    if (!hdrTbl || !bodyTbl || !scrollBody || !theadWrap) return;

    const storageKey = `bills_col_widths_${m.id}`;

    // Sync horizontal scroll. The body is the ONE scroller; the header only follows it (ad15ae76).
    // The header wrap is overflow-x:hidden (energy-department.html), so a wheel or trackpad swipe over
    // the header can no longer scroll it alone and slide the headers away from the cells. The swipe is
    // forwarded to the body instead, and the body's scroll event moves the header.
    scrollBody.addEventListener(
      'scroll',
      () => {
        theadWrap.scrollLeft = scrollBody.scrollLeft;
      },
      { passive: true },
    );
    theadWrap.addEventListener(
      'wheel',
      (e) => {
        const dx = e.deltaX || (e.shiftKey ? e.deltaY : 0);
        if (dx) {
          scrollBody.scrollLeft += dx;
          e.preventDefault();
        }
      },
      { passive: false },
    );

    // ── Column resize drag — each column resizes independently, saves to DB ──
    let _resizing = null;
    pane.addEventListener('mousedown', (e) => {
      const handle = e.target.closest('.col-resize-handle');
      if (!handle) return;
      e.preventDefault();
      const colIdx = parseInt(handle.dataset.col);
      const hdrTh = hdrTbl.querySelector(`th[data-col="${colIdx}"]`);
      if (!hdrTh) return;
      handle.classList.add('dragging');
      document.body.style.cursor = 'col-resize';
      _resizing = { colIdx, startX: e.clientX, startW: hdrTh.getBoundingClientRect().width, handle };
    });
    document.addEventListener(
      'mousemove',
      (e) => {
        if (!_resizing) return;
        const newW = Math.max(40, _resizing.startW + (e.clientX - _resizing.startX));
        [hdrTbl, bodyTbl].forEach((tbl) => {
          const col = tbl.querySelector(`colgroup col:nth-child(${_resizing.colIdx + 1})`);
          if (col) {
            col.style.width = newW + 'px';
          }
        });
        const allCols = Array.from(hdrTbl.querySelectorAll('colgroup col'));
        const totalW = allCols.reduce((s, c) => s + parseInt(c.style.width || 0), 0);
        hdrTbl.style.width = totalW + 'px';
        bodyTbl.style.width = totalW + 'px';
      },
      { passive: true },
    );
    document.addEventListener('mouseup', () => {
      if (!_resizing) return;
      _resizing.handle.classList.remove('dragging');
      document.body.style.cursor = '';
      // Save widths to DB
      const currentWidths = Array.from(hdrTbl.querySelectorAll('colgroup col')).map((c) =>
        parseInt(c.style.width || 0),
      );
      try {
        DB.set(storageKey, currentWidths);
      } catch (e) {}
      _resizing = null;
    });
  });
}

// d2fe8e5e: column-width measurement + colgroup/sticky-offset apply logic,
// extracted from renderBillsPane's initial-render RAF into a named,
// re-callable function so the initial render and the debounced resize
// listener (module-level, near the top of this file) share one source of
// truth. A hard reload was already proven (by investigation) to always
// recompute correctly at any given window size — calling this same function
// again on resize makes an in-place resize behave identically, with no
// separate "resize case" to get wrong.
function _recomputeBillsColLayout(pane, m, cols) {
  const hdrTbl = pane.querySelector('#billsHdrTbl');
  const bodyTbl = pane.querySelector('#billsBodyTbl');
  const theadWrap = pane.querySelector('#billsTheadWrap');
  const scrollBody = pane.querySelector('#billsScrollBody');
  if (!hdrTbl || !bodyTbl || !scrollBody || !theadWrap) return;

  const storageKey = `bills_col_widths_${m.id}`;

  // Load saved widths, falling back to measured natural widths
  const firstRow = bodyTbl.querySelector('tbody tr:first-child');
  if (!firstRow) return;
  const rawWidths = Array.from(firstRow.querySelectorAll('td')).map((td) => td.getBoundingClientRect().width);
  if (!rawWidths.length) return;
  // Update b7e542eb: also measure header cell widths (in their own auto-layout
  // table) so that header text (e.g. "RATE SCHEDULE") sets the minimum — the
  // column can't be narrower than its header even if data values are short.
  const hdrRow = hdrTbl.querySelector('thead tr');
  const hdrWidths = hdrRow
    ? Array.from(hdrRow.querySelectorAll('th')).map((th) => th.getBoundingClientRect().width)
    : [];

  let savedWidths = null;
  try {
    const s = DB.get(storageKey);
    if (s) savedWidths = s;
  } catch (e) {}
  // Update 97: `minW` on a col is a hard floor that saved widths can't
  // undercut — ensures date columns (and any other structurally-wide
  // fields) can't be shrunk below readability by a stale resize save.
  // Update b7e542eb: removed `cols[i]?.w || 0` from the max calculation
  // so columns use their natural browser-measured content width instead
  // of being forced to the defined `w` default. This lets narrower
  // columns (Rate Schedule, Table Settings, etc.) shrink to fit their
  // actual content and frees up visible space for more data columns.
  // Column width = max(body cell, header cell, minW floor) — never the
  // arbitrary `w` hint that was padding columns wider than necessary.
  const widths = rawWidths.map((w, i) => {
    const floor = Math.max(40, cols[i]?.minW || 0);
    if (savedWidths && savedWidths[i]) return Math.max(floor, savedWidths[i]);
    const hdrW = hdrWidths[i] || 0;
    return Math.max(Math.ceil(w), Math.ceil(hdrW), floor);
  });

  function applyWidths(ws) {
    const cg = '<colgroup>' + ws.map((w) => `<col style="width:${w}px">`).join('') + '</colgroup>';
    // Remove existing colgroups first
    hdrTbl.querySelectorAll('colgroup').forEach((c) => c.remove());
    bodyTbl.querySelectorAll('colgroup').forEach((c) => c.remove());
    hdrTbl.insertAdjacentHTML('afterbegin', cg);
    bodyTbl.insertAdjacentHTML('afterbegin', cg);
    hdrTbl.style.tableLayout = 'fixed';
    bodyTbl.style.tableLayout = 'fixed';
    const totalW = ws.reduce((s, w) => s + w, 0);
    hdrTbl.style.width = totalW + 'px';
    bodyTbl.style.width = totalW + 'px';
    // Left-sticky columns (Update 90): compute cumulative left
    // offsets for cols flagged `sticky: true` (Norm Month / Start /
    // End) and apply them to every matching header + body cell.
    let cumLeft = 0;
    for (let i = 0; i < cols.length; i++) {
      if (!cols[i].sticky) continue;
      const w = ws[i];
      const hdrCell = hdrTbl.querySelector(`th[data-col="${i}"]`);
      if (hdrCell) hdrCell.style.left = cumLeft + 'px';
      bodyTbl.querySelectorAll(`td[data-sticky="${i}"]`).forEach((td) => {
        td.style.left = cumLeft + 'px';
      });
      cumLeft += w || 0;
    }
    // Right-sticky columns (Update 93): iterate BACKWARDS from the
    // last col, accumulating from the right edge. cols flagged
    // `rightSticky: true` (Total Cost + Actions) get their `right`
    // style set so they pin to the right edge during horizontal scroll.
    let cumRight = 0;
    for (let i = cols.length - 1; i >= 0; i--) {
      if (!cols[i].rightSticky) continue;
      const w = ws[i];
      const hdrCell = hdrTbl.querySelector(`th[data-col="${i}"]`);
      if (hdrCell) hdrCell.style.right = cumRight + 'px';
      bodyTbl.querySelectorAll(`td[data-sticky-right="${i}"]`).forEach((td) => {
        td.style.right = cumRight + 'px';
      });
      cumRight += w || 0;
    }
  }

  applyWidths(widths);
  // ad15ae76: a body that shows a classic vertical scrollbar (WebKit, Firefox on some systems) is narrower than the
  // header, so the right-pinned columns (Total, Table Settings) sat that many pixels off. Give the header the
  // same gutter so both scrollports have the same width.
  theadWrap.style.marginRight = scrollBody.offsetWidth - scrollBody.clientWidth + 'px';
}

function toggleUdNav(layoutId) {
  const layout = document.getElementById(layoutId);
  if (!layout) return;
  const isCollapsed = layout.classList.toggle('nav-collapsed');
  // Flip the arrow and the tooltip/aria-label on the collapse tab so the control always
  // describes the action it will perform next (fix/buildings-panel-expand, 2026-07-14).
  const tab = layout.querySelector('.ud-collapse-tab');
  if (tab) {
    tab.textContent = isCollapsed ? '▶' : '◀';
    const label = isCollapsed ? 'Show buildings' : 'Hide buildings';
    tab.title = label;
    tab.setAttribute('aria-label', label);
  }
}

function toggleNormTip(btn) {
  // Find the tooltip sibling
  const tip = btn.parentElement.querySelector('.norm-info-tooltip');
  if (!tip) return;
  const showing = tip.style.display === 'block';
  // Close all open tips first
  document.querySelectorAll('.norm-info-tooltip').forEach((t) => (t.style.display = 'none'));
  if (!showing) {
    tip.style.display = 'block';
  }
  // Close on outside click
  if (!showing) {
    setTimeout(() => {
      document.addEventListener('click', function h(e) {
        if (!btn.parentElement.contains(e.target)) {
          tip.style.display = 'none';
          document.removeEventListener('click', h);
        }
      });
    }, 10);
  }
}

function getDateRange(bills) {
  if (!bills.length) return '';
  const sorted = bills.slice().sort((a, b) => _parseISO(a.start) - _parseISO(b.start));
  return fmtMon(sorted[0].start) + ' – ' + fmtMon(sorted[sorted.length - 1].end || sorted[sorted.length - 1].start);
}
function fmtMon(d) {
  if (!d) return '?';
  const dt = new Date(d + 'T12:00:00');
  return dt.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}
function fmtDate(d) {
  if (!d || d === 'null' || d === 'undefined') return '?';
  const dt = _parseISO(d);
  if (isNaN(dt)) return '?';
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return mm + '/' + dd + '/' + dt.getFullYear();
}

/* ══════════════════════════════════════════
         NORMALIZED TAB
      ══════════════════════════════════════════ */
// buildMoMap, normalizePropaneDeliveries, getNormRows
// → canonical source: computations/normalization.js (inline copies removed)

// Returns {byYm: {YYYY-MM: {hdd,cdd,avgTemp}}, cache: [...], zip: string}
function _weatherZipFor(projId, bldgId) {
  const pid = projId || udSelProjId;
  const bid = bldgId || udSelBldgId;
  const b = getUDBldg(pid, bid);
  const _projRec = (typeof projects !== 'undefined' ? projects : []).find((p) => String(p.id) === String(pid));
  return b?.zip || _projRec?.zip || '';
}
// Short text that changes when the stored weather months change (count, newest month, degree-day total).
// Not memoized: weather months can be replaced in place at the same length, and the pass over the stored months is cheap.
function getWeatherFingerprint(projId, bldgId) {
  const zip = _weatherZipFor(projId, bldgId);
  if (!zip) return '0__0';
  const cache = wddLoadCache(zip);
  if (!cache.length) return '0__0';
  const byYm = {};
  cache.forEach((r) => {
    byYm[r.ym] = r;
  });
  const keys = Object.keys(byYm).sort();
  const fp =
    keys.length +
    '_' +
    (keys[keys.length - 1] || '') +
    '_' +
    Math.round(keys.reduce((t, k) => t + (Number(byYm[k].hdd) || 0) + (Number(byYm[k].cdd) || 0), 0));
  return fp;
}
function getWeatherForBuilding(projId, bldgId) {
  const zip = _weatherZipFor(projId, bldgId);
  if (!zip) return { byYm: null, cache: [], zip: '' };
  const cache = wddLoadCache(zip);
  if (!cache.length) return { byYm: null, cache: [], zip };
  const byYm = {};
  cache.forEach((r) => {
    byYm[r.ym] = r;
  });
  return { byYm, cache, zip };
}

// olsRegressionDual, olsRegression, computeMeterRegression, regressionBaseline
// → moved to computations/regression.js

function setNormMetric(metric) {
  udNormMetric = metric;
  saveUDSession();
  renderMeterWorkspace();
}
function toggleNormChart() {
  udNormChartVis = !udNormChartVis;
  saveUDSession();
  renderMeterWorkspace();
}
function toggleBlChart() {
  udBlChartVis = !udBlChartVis;
  saveUDSession();
  renderMeterWorkspace();
}
function toggleBlOverlay() {
  udBlOverlay = !udBlOverlay;
  saveUDSession();
  renderMeterWorkspace();
}
function setBlMetric(m) {
  udBlMetric = m;
  saveUDSession();
  renderMeterWorkspace();
}
function setPerfMetric(m) {
  _perfMetric = m;
  saveUDSession();
  renderMeterWorkspace();
}
function togglePerfOverlay() {
  _perfOverlay = !_perfOverlay;
  saveUDSession();
  renderMeterWorkspace();
}
function togglePerfChart() {
  _perfChartVis = !_perfChartVis;
  saveUDSession();
  renderMeterWorkspace();
}
function setPerfWeatherMode(mode) {
  _perfWeatherMode = mode;
  saveUDSession();
  renderMeterWorkspace();
}
function toggleRegressionPanel() {
  _regressionPanelVis = !_regressionPanelVis;
  saveUDSession();
  renderMeterWorkspace();
}

function exportRegrCSV(mid) {
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) return;
  const m = b.meters.find((m) => m.id === mid);
  if (!m) return;
  const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
  const incl = m.inclusive !== false;
  const { byYm: weatherByYm } = getWeatherForBuilding();
  const rows = getNormRows(m, bills, incl, weatherByYm, udSelProjId);
  const isElec = m.commodity === 'Electric';
  const unit = getMeterDisplayUnit(m);
  const ddLabel = isElec ? 'CDD' : 'HDD';
  const reg = m._reg;
  const rawReg = isElec ? reg?.cdd : reg?.hdd;
  const normBasis = getProjectNormBasis(udSelProjId); // the one reader (project record)

  const pts = rows.filter((r) => !r.partial && (isElec ? r.cdd != null : r.hdd != null) && r.normDays > 0);
  const lines = [
    [
      'Month',
      'Normalized Days',
      unit,
      ddLabel,
      unit + '/Day',
      ddLabel + '/Day',
      'Fit Raw (' + unit + ')',
      'Fit Adjusted (' + unit + ')',
      'Raw Intercept',
      'Bias',
      'Adjusted Intercept',
      'Slope',
    ].join(','),
    ...pts.map((r) => {
      const dd = isElec ? r.cdd : r.hdd;
      const nDays = normBasis === 'calendar' ? r.normDays : r.days;
      const kwhDay = r.usage / nDays;
      const ddDay = dd / nDays;
      const fitRaw = rawReg ? rawReg.interceptRaw * nDays + rawReg.slope * dd : '';
      const fitAdj = rawReg ? rawReg.intercept * nDays + rawReg.slope * dd : '';
      return [
        r.label,
        nDays,
        r.usage.toFixed(2),
        dd.toFixed(2),
        kwhDay.toFixed(6),
        ddDay.toFixed(6),
        fitRaw !== '' ? fitRaw.toFixed(2) : '',
        fitAdj !== '' ? fitAdj.toFixed(2) : '',
        rawReg ? rawReg.interceptRaw.toFixed(6) : '',
        rawReg ? rawReg.bias.toFixed(6) : '',
        rawReg ? rawReg.intercept.toFixed(6) : '',
        rawReg ? rawReg.slope.toFixed(6) : '',
      ].join(',');
    }),
    // Summary row
    [
      'TOTALS',
      pts.reduce((s, r) => s + (normBasis === 'calendar' ? r.normDays : r.days), 0),
      pts.reduce((s, r) => s + r.usage, 0).toFixed(2),
      pts.reduce((s, r) => s + (isElec ? r.cdd : r.hdd), 0).toFixed(2),
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
    ].join(','),
  ];
  const csv = lines.join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (m.name || 'meter') + '_regression_data.csv';
  a.click();
}

/* ============================================================
 * Export Utility Data modal — JSON / CSV with per-export
 * scope tree + field checklist. Opened from three places:
 *   1. Bills sticky header (meter hint → pre-check that meter)
 *   2. .ud-detail-hdr      (building hint → udSelProj/udSelBldg)
 *   3. proj-ud-detail-hdr  (building hint → projUDSelBldg[pid])
 * Settings modal exposes defaults only; per-export checkboxes
 * override. See dashboardlogic Update 78.
 * ============================================================ */
function openExportModal(hint, targetId) {
  if (!document.getElementById('exportDataModal')) _buildExportModalDOM();
  const modal = document.getElementById('exportDataModal');
  modal.classList.add('open');

  let preProjId = null,
    preBldgId = null,
    preMeterId = null;
  if (hint === 'meter' && targetId) {
    preMeterId = targetId;
    const projs = sget('en_projects', []) || [];
    for (let i = 0; i < projs.length && !preBldgId; i++) {
      const p = projs[i];
      const bldgs = getUDBldgs(p.id) || [];
      for (let j = 0; j < bldgs.length; j++) {
        if ((bldgs[j].meters || []).find((m) => m.id === targetId)) {
          preProjId = p.id;
          preBldgId = bldgs[j].id;
          break;
        }
      }
    }
  } else if (hint === 'building' && targetId) {
    preProjId = targetId;
    if (typeof projUDSelBldg !== 'undefined' && projUDSelBldg[targetId]) {
      preBldgId = projUDSelBldg[targetId];
    }
  } else if (hint === 'building' && !targetId) {
    if (typeof udSelProjId !== 'undefined') preProjId = udSelProjId;
    if (typeof udSelBldgId !== 'undefined') preBldgId = udSelBldgId;
  }

  _renderExportScopeTree(preProjId, preBldgId, preMeterId);

  // Format defaults from ch_settings
  let defFmt = { json: true, csv: false };
  try {
    const s = JSON.parse(localStorage.getItem('ch_settings') || '{}');
    if (s && s.defaultExportFormat && typeof s.defaultExportFormat === 'object') {
      defFmt.json = s.defaultExportFormat.json !== false;
      defFmt.csv = !!s.defaultExportFormat.csv;
    }
  } catch (e) {}
  const cbJ = document.getElementById('exportFmtJson');
  const cbC = document.getElementById('exportFmtCsv');
  if (cbJ) cbJ.checked = defFmt.json;
  if (cbC) cbC.checked = defFmt.csv;
}

function closeExportModal() {
  const m = document.getElementById('exportDataModal');
  if (m) m.classList.remove('open');
}

function _buildExportModalDOM() {
  const el = document.createElement('div');
  el.id = 'exportDataModal';
  el.className = 'modal-bg';
  el.onclick = function (e) {
    if (e.target === el) closeExportModal();
  };
  el.innerHTML =
    '<div class="modal" style="width:820px;max-width:96vw">' +
    '<div class="modal-hdr">' +
    '<span class="modal-title">📤 Export Utility Data</span>' +
    '<button class="modal-x" onclick="closeExportModal()">&#10005;</button>' +
    '</div>' +
    '<div class="modal-body" style="display:flex;flex-direction:column;gap:16px">' +
    // Scope
    '<div>' +
    '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.8px;color:var(--text3);margin-bottom:8px">What to export</div>' +
    '<div style="display:flex;gap:8px;margin-bottom:8px">' +
    '<button class="btn btn-ghost btn-sm" onclick="_exportScopeSelectAll()">Select all</button>' +
    '<button class="btn btn-ghost btn-sm" onclick="_exportScopeSelectNone()">Select none</button>' +
    '</div>' +
    '<div id="exportScopeTree" style="max-height:220px;overflow-y:auto;border:1px solid var(--border);border-radius:6px;padding:8px;background:var(--s1);font-size:12px"></div>' +
    '</div>' +
    // Fields
    '<div>' +
    '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">' +
    '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.8px;color:var(--text3)">Fields to include</div>' +
    '<div id="exportFieldsCount" style="font-size:11px;color:var(--text2)"></div>' +
    '</div>' +
    '<div style="display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap">' +
    '<button class="btn btn-ghost btn-sm" onclick="_exportFieldsSelectAll()">All</button>' +
    '<button class="btn btn-ghost btn-sm" onclick="_exportFieldsSelectNone()">None</button>' +
    '<button class="btn btn-ghost btn-sm" onclick="_exportFieldsExcludeDebug()">Exclude debug flags</button>' +
    '</div>' +
    '<div id="exportFieldsList" style="max-height:240px;overflow-y:auto;border:1px solid var(--border);border-radius:6px;padding:8px;background:var(--s1);font-size:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:4px 12px"></div>' +
    '</div>' +
    // Format
    '<div>' +
    '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.8px;color:var(--text3);margin-bottom:8px">Format</div>' +
    '<div style="display:flex;gap:16px;align-items:center;font-size:13px;flex-wrap:wrap">' +
    '<label style="display:flex;align-items:center;gap:6px;cursor:pointer">' +
    '<input type="checkbox" id="exportFmtJson" checked> JSON' +
    '</label>' +
    '<label style="display:flex;align-items:center;gap:6px;cursor:pointer">' +
    '<input type="checkbox" id="exportFmtCsv"> CSV' +
    '</label>' +
    '<span style="font-size:11px;color:var(--text3);margin-left:auto">Default set in Settings → Default Export Format</span>' +
    '</div>' +
    '</div>' +
    // Footer
    '</div>' + // modal-body
    '<div class="modal-ftr">' +
    '<button class="btn btn-ghost btn-sm" onclick="closeExportModal()">Cancel</button>' +
    '<button class="btn btn-em btn-sm" id="exportDoBtn" onclick="_doExport()">💾 Download</button>' +
    '</div>' +
    '</div>'; // modal
  document.body.appendChild(el);
}

// Export scope: project → building → meter, rendered by the shared scope tree
// (app/scope-tree.js — the same component the Generate Report and ASHRAE 36 modals use).
// Pre-check rules are unchanged: the hinted meter, else the hinted building's meters, else the
// hinted project's meters. Parent rows derive checked/partial from their children.
function _renderExportScopeTree(preProjId, preBldgId, preMeterId) {
  const tree = document.getElementById('exportScopeTree');
  if (!tree) return;
  const projs = sget('en_projects', []) || [];

  const nodes = [];
  projs.forEach(function (p) {
    const bldgs = getUDBldgs(p.id) || [];
    const projChecked = !!(preProjId && String(p.id) === String(preProjId));
    const bldgNodes = [];
    bldgs.forEach(function (b) {
      const meters = (b.meters || []).filter(function (m) {
        return (m.bills || []).length;
      });
      if (!meters.length) return;
      const bldgChecked = preBldgId ? String(b.id) === String(preBldgId) : projChecked;
      bldgNodes.push({
        id: b.id,
        kind: 'bldg',
        label: '🏢 ' + (b.name || 'Building ' + b.id),
        checked: bldgChecked,
        attrs: { pid: p.id },
        children: meters.map(function (m) {
          const billCount = (m.bills || []).length;
          const icon =
            m.commodity === 'Gas'
              ? '🔥'
              : m.commodity === 'Water'
                ? '💧'
                : m.commodity === 'Steam'
                  ? '♨️'
                  : m.commodity === 'Propane'
                    ? '🛢️'
                    : '⚡';
          return {
            id: m.id,
            kind: 'meter',
            label: icon + ' ' + meterLabel(m),
            sub: billCount + ' bill' + (billCount !== 1 ? 's' : ''),
            checked: preMeterId ? String(m.id) === String(preMeterId) : bldgChecked,
            attrs: { pid: p.id, bid: b.id },
          };
        }),
      });
    });
    if (!bldgNodes.length) return;
    nodes.push({
      id: p.id,
      kind: 'proj',
      label: '📁 ' + (p.name || 'Project ' + p.id),
      checked: projChecked,
      children: bldgNodes,
    });
  });
  tree.innerHTML = nodes.length
    ? scopeTreeHTML(nodes, { onChange: '_refreshExportFieldsList' })
    : '<div style="color:var(--text3);padding:8px">No bills found in any project.</div>';
  scopeTreeSync(tree);
  _refreshExportFieldsList();
}

function _exportScopeSelectAll() {
  scopeTreeSetAll(document.getElementById('exportScopeTree'), true);
  _refreshExportFieldsList();
}
function _exportScopeSelectNone() {
  scopeTreeSetAll(document.getElementById('exportScopeTree'), false);
  _refreshExportFieldsList();
}

function _getExportSelectedBills() {
  const projs = sget('en_projects', []) || [];
  const selected = [];
  document.querySelectorAll('#exportScopeTree .st-cb[data-kind="meter"]:checked').forEach(function (cb) {
    const pid = cb.getAttribute('data-pid');
    const bid = cb.getAttribute('data-bid');
    const mid = cb.getAttribute('data-id'); // app/scope-tree.js writes the node id as data-id (data-mid never existed: Export sent 0 bills)
    const p = projs.find(function (x) {
      return String(x.id) === String(pid);
    });
    if (!p) return;
    const b = getUDBldg(p.id, bid);
    if (!b) return;
    const m = (b.meters || []).find(function (x) {
      return String(x.id) === String(mid);
    });
    if (!m) return;
    (m.bills || []).forEach(function (bill) {
      selected.push({
        projectName: p.name || '',
        projectId: p.id,
        buildingName: b.name || '',
        buildingId: b.id,
        meterName: meterLabel(m),
        meterId: m.id,
        meterAccount: m.account || '',
        meterNumber: m.meter || '',
        meterCommodity: m.commodity || '',
        bill: bill,
      });
    });
  });
  return selected;
}

function _refreshExportFieldsList() {
  const selectedBills = _getExportSelectedBills();
  const keys = {};
  selectedBills.forEach(function (entry) {
    Object.keys(entry.bill || {}).forEach(function (k) {
      keys[k] = true;
    });
  });
  const meta = [
    'projectName',
    'projectId',
    'buildingName',
    'buildingId',
    'meterName',
    'meterId',
    'meterAccount',
    'meterNumber',
    'meterCommodity',
  ];
  const billKeys = Object.keys(keys).sort();
  const list = document.getElementById('exportFieldsList');
  if (!list) return;

  const prior = {};
  list.querySelectorAll('input[type=checkbox]').forEach(function (cb) {
    prior[cb.getAttribute('data-field')] = cb.checked;
  });

  let html = '';
  meta.forEach(function (k) {
    const checked = prior[k] === false ? '' : 'checked';
    html +=
      '<label style="display:flex;align-items:center;gap:6px;cursor:pointer;color:var(--text2)">' +
      '<input type="checkbox" data-field="' +
      k +
      '" data-meta="1" ' +
      checked +
      '> ' +
      '<span>' +
      k +
      '</span>' +
      '</label>';
  });
  billKeys.forEach(function (k) {
    const isDebug = k.charAt(0) === '_';
    const checked = prior[k] === false ? '' : 'checked';
    html +=
      '<label style="display:flex;align-items:center;gap:6px;cursor:pointer' +
      (isDebug ? ';color:var(--text3)' : '') +
      '">' +
      '<input type="checkbox" data-field="' +
      k +
      '" ' +
      (isDebug ? 'data-debug="1" ' : '') +
      checked +
      '> ' +
      '<span>' +
      k +
      (isDebug ? ' <em style="font-size:10px;color:var(--text3)">(debug)</em>' : '') +
      '</span>' +
      '</label>';
  });
  if (!html) {
    html =
      '<div style="color:var(--text3);padding:8px;grid-column:1/-1">Select at least one meter above to see fields.</div>';
  }
  list.innerHTML = html;

  const count = document.getElementById('exportFieldsCount');
  if (count) {
    const total = meta.length + billKeys.length;
    count.textContent =
      selectedBills.length +
      ' bill' +
      (selectedBills.length !== 1 ? 's' : '') +
      ' · ' +
      total +
      ' field' +
      (total !== 1 ? 's' : '');
  }
}

function _exportFieldsSelectAll() {
  document.querySelectorAll('#exportFieldsList input[type=checkbox]').forEach(function (cb) {
    cb.checked = true;
  });
}
function _exportFieldsSelectNone() {
  document.querySelectorAll('#exportFieldsList input[type=checkbox]').forEach(function (cb) {
    cb.checked = false;
  });
}
function _exportFieldsExcludeDebug() {
  document.querySelectorAll('#exportFieldsList input[type=checkbox]').forEach(function (cb) {
    if (cb.getAttribute('data-debug') === '1') cb.checked = false;
    else cb.checked = true;
  });
}

function _doExport() {
  const selectedBills = _getExportSelectedBills();
  if (!selectedBills.length) {
    showToast('Select at least one meter to export.');
    return;
  }
  const wantJson = document.getElementById('exportFmtJson').checked;
  const wantCsv = document.getElementById('exportFmtCsv').checked;
  if (!wantJson && !wantCsv) {
    showToast('Pick at least one format: JSON or CSV.');
    return;
  }
  const fieldCbs = Array.from(document.querySelectorAll('#exportFieldsList input[type=checkbox]:checked'));
  if (!fieldCbs.length) {
    showToast('Select at least one field to export.');
    return;
  }
  const metaFields = [];
  const billFields = [];
  fieldCbs.forEach(function (cb) {
    const f = cb.getAttribute('data-field');
    if (cb.getAttribute('data-meta') === '1') metaFields.push(f);
    else billFields.push(f);
  });

  const rows = selectedBills.map(function (entry) {
    const row = {};
    metaFields.forEach(function (f) {
      row[f] = entry[f];
    });
    billFields.forEach(function (f) {
      row[f] = entry.bill && Object.prototype.hasOwnProperty.call(entry.bill, f) ? entry.bill[f] : null;
    });
    return row;
  });

  const baseName = _getExportFilename(selectedBills);

  if (wantJson) {
    const payload = {
      exportedAt: new Date().toISOString(),
      rowCount: rows.length,
      fields: metaFields.concat(billFields),
      rows: rows,
    };
    _exportTriggerDownload(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      baseName + '.json',
    );
  }
  if (wantCsv) {
    const headers = metaFields.concat(billFields);
    const csvLines = [headers.join(',')].concat(
      rows.map(function (r) {
        return headers
          .map(function (h) {
            return csvCell(r[h] !== null && typeof r[h] === 'object' ? JSON.stringify(r[h]) : r[h]);
          })
          .join(',');
      }),
    );
    _exportTriggerDownload(new Blob([csvLines.join('\r\n')], { type: 'text/csv' }), baseName + '.csv');
  }
  showToast('Exported ' + rows.length + ' bill' + (rows.length !== 1 ? 's' : '') + '.');
  closeExportModal();
}

function _exportTriggerDownload(blob, filename) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 3000);
}

/* ============================================================
 * All-projects CSV export — Buildings / Meters inventory.
 * Iterates en_projects + en_utility_<projId> across every project
 * (live data, via sget so it reads IndexedDB/localStorage the same
 * way the rest of the app does). Reuses _exportTriggerDownload for
 * the actual file download — no new download mechanism.
 * ============================================================ */
// US state 2-letter codes (incl. DC) — used only to force-uppercase a state
// token inside an exported address string. Never mutates stored data.
const _US_STATE_CODES = new Set([
  'AL',
  'AK',
  'AZ',
  'AR',
  'CA',
  'CO',
  'CT',
  'DE',
  'FL',
  'GA',
  'HI',
  'ID',
  'IL',
  'IN',
  'IA',
  'KS',
  'KY',
  'LA',
  'ME',
  'MD',
  'MA',
  'MI',
  'MN',
  'MS',
  'MO',
  'MT',
  'NE',
  'NV',
  'NH',
  'NJ',
  'NM',
  'NY',
  'NC',
  'ND',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VT',
  'VA',
  'WA',
  'WV',
  'WI',
  'WY',
  'DC',
]);

function _titleCaseWord(w) {
  if (!w) return w;
  if (w.charAt(0) === '#') return w; // unit tokens like #101 — left intact
  const bare = w.replace(/[.,]/g, '');
  if (bare.length === 2 && _US_STATE_CODES.has(bare.toUpperCase())) return w.toUpperCase();
  const ord = w.match(/^(\d+)(st|nd|rd|th)$/i); // 6TH -> 6th, 1ST -> 1st, etc.
  if (ord) return ord[1] + ord[2].toLowerCase();
  return w.replace(/[A-Za-z]+/g, function (chunk) {
    return chunk.charAt(0).toUpperCase() + chunk.slice(1).toLowerCase();
  });
}

// Export-only formatting helper. Never writes back to stored data — only
// applied to values as they are placed into a CSV row.
function _titleCaseAddress(str) {
  if (!str) return '';
  return String(str)
    .split(/(\s+)/)
    .map(function (tok) {
      return /^\s+$/.test(tok) ? tok : _titleCaseWord(tok);
    })
    .join('');
}

// Folds street + city + state + zip into one address string for export.
// "123 Main St, Independence, MO 64050" — missing parts are dropped cleanly
// (no stray commas). Title-casing is applied by the caller on the result.
function _composeFullAddress(street, city, state, zip) {
  const street_ = (street || '').trim();
  const city_ = (city || '').trim();
  const state_ = (state || '').trim();
  const zip_ = (zip || '').trim();
  // A street that already ends with the ZIP, state or city (a full address) does not get that part again.
  // Checked from the right (ZIP, then state, then city) so a city word inside the street name ("Park Ave") never counts.
  let rest = street_.toLowerCase();
  const endsWith = (part) => {
    const p = part.toLowerCase();
    if (!p || !rest.endsWith(p) || (rest.length > p.length && /[a-z0-9]/.test(rest.charAt(rest.length - p.length - 1)))) return false;
    rest = rest.slice(0, rest.length - p.length).replace(/[\s,]+$/, '');
    return true;
  };
  const hasZip = endsWith(zip_);
  const hasState = endsWith(state_);
  const hasCity = endsWith(city_);
  let cityStateZip = hasCity ? '' : city_;
  if (state_ && !hasState) cityStateZip = cityStateZip ? cityStateZip + ', ' + state_ : state_;
  if (zip_ && !hasZip) cityStateZip = cityStateZip ? cityStateZip + ' ' + zip_ : zip_;
  if (street_ && cityStateZip) return street_ + ', ' + cityStateZip;
  return street_ || cityStateZip;
}

function exportAllBuildingsCSV() {
  const projs = sget('en_projects', []) || [];
  const headers = ['Project', 'Project Type', 'Building Name', 'Address', 'Square Footage', 'Building Type'];
  const bldgRows = [];
  projs.forEach(function (p) {
    const bldgs = getUDBldgs(p.id) || [];
    bldgs.forEach(function (b) {
      if (b._unmatchedSentinel === true) return; // skip Unmatched Bills sentinel bucket
      const addrRaw = b.addr !== undefined && b.addr !== null ? b.addr : b.address;
      const sqft = b.sqft !== undefined && b.sqft !== null ? b.sqft : '';
      const fullAddr = _titleCaseAddress(_composeFullAddress(addrRaw, b.city, b.state, b.zip));
      bldgRows.push({
        projName: p.name || '',
        bldgName: b.name || '',
        cells: [p.name, p.type || '', b.name, fullAddr, sqft, b.type || ''],
      });
    });
  });
  bldgRows.sort(function (a, b) {
    return a.projName.localeCompare(b.projName) || a.bldgName.localeCompare(b.bldgName);
  });
  const rows = [headers.map((header) => csvCell(header)).join(',')].concat(
    bldgRows.map(function (r) {
      return r.cells.map((cell) => csvCell(cell)).join(',');
    }),
  );
  _exportTriggerDownload(new Blob([rows.join('\r\n')], { type: 'text/csv' }), 'companyhub-buildings-export.csv');
  if (typeof showToast === 'function')
    showToast('Exported ' + bldgRows.length + ' building' + (bldgRows.length !== 1 ? 's' : '') + '.');
}

/* ------------------------------------------------------------------------
 * Deterministic UUID v5 (RFC 4122, SHA-1 based) for the Meter UUID export
 * column. No npm dependency — this is a no-build static app — so SHA-1 is
 * implemented inline. Matches Python's
 *   uuid.uuid5(uuid.uuid5(uuid.NAMESPACE_URL, "companyhub:meter"), str(m.id))
 * byte-for-byte (cross-checked against the reference generator). Given the
 * same m.id, this always produces the same UUID on any device — it is NOT
 * random. ------------------------------------------------------------- */
function _sha1Bytes(bytes) {
  function rotl(n, s) {
    return ((n << s) | (n >>> (32 - s))) >>> 0;
  }
  const ml = bytes.length * 8;
  const withOne = new Uint8Array((bytes.length + 9 + 63) & ~63);
  withOne.set(bytes);
  withOne[bytes.length] = 0x80;
  const dv = new DataView(withOne.buffer);
  const lenOffset = withOne.length - 8;
  dv.setUint32(lenOffset, Math.floor(ml / 0x100000000), false);
  dv.setUint32(lenOffset + 4, ml >>> 0, false);

  let h0 = 0x67452301,
    h1 = 0xefcdab89,
    h2 = 0x98badcfe,
    h3 = 0x10325476,
    h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  for (let chunk = 0; chunk < withOne.length; chunk += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(chunk + i * 4, false);
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let a = h0,
      b = h1,
      c = h2,
      d = h3,
      e = h4;
    for (let i = 0; i < 80; i++) {
      let f, k;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }
  const out = new Uint8Array(20);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, h0, false);
  outDv.setUint32(4, h1, false);
  outDv.setUint32(8, h2, false);
  outDv.setUint32(12, h3, false);
  outDv.setUint32(16, h4, false);
  return out;
}
function _uuidToBytes(uuid) {
  const hex = uuid.replace(/-/g, '');
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  return bytes;
}
function _bytesToUuid(bytes) {
  const hex = Array.from(bytes)
    .map(function (b) {
      return b.toString(16).padStart(2, '0');
    })
    .join('');
  return (
    hex.substr(0, 8) +
    '-' +
    hex.substr(8, 4) +
    '-' +
    hex.substr(12, 4) +
    '-' +
    hex.substr(16, 4) +
    '-' +
    hex.substr(20, 12)
  );
}
function _uuidv5FromBytes(name, namespaceBytes) {
  const nameBytes = new TextEncoder().encode(String(name));
  const combined = new Uint8Array(namespaceBytes.length + nameBytes.length);
  combined.set(namespaceBytes, 0);
  combined.set(nameBytes, namespaceBytes.length);
  const hash = _sha1Bytes(combined);
  const b = hash.slice(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50; // version 5
  b[8] = (b[8] & 0x3f) | 0x80; // variant RFC 4122
  return _bytesToUuid(b);
}
// uuid.NAMESPACE_URL, then "companyhub:meter" derives the app-specific
// meter namespace, matching the reference generator's uuidv5.URL usage.
const _UUID_NAMESPACE_URL_BYTES = _uuidToBytes('6ba7b811-9dad-11d1-80b4-00c04fd430c8');
const _METER_UUID_NAMESPACE = _uuidv5FromBytes('companyhub:meter', _UUID_NAMESPACE_URL_BYTES);
const _METER_UUID_NAMESPACE_BYTES = _uuidToBytes(_METER_UUID_NAMESPACE);
function _companyHubMeterUuid(id) {
  if (id === undefined || id === null || id === '') return '';
  return _uuidv5FromBytes(String(id), _METER_UUID_NAMESPACE_BYTES);
}

function exportAllMetersCSV() {
  const headers = [
    'Project',
    'Building Name',
    'Utility Type',
    'Utility Provider',
    'Meter Description',
    'Account Number',
    'Meter Number',
    'Active',
    'Meter UUID',
    'Included in Baseline',
  ];
  const meterRows = [];
  // BLOCKER C fix point 5: walk CUSTOMERS (getCustomerBuildings), not projects/raw
  // en_utility_<projId> storage (stale after the customer-blob rename) — then re-expand
  // to one row per project via getProjectsForBuilding, since a per-project CSV export is
  // this function's actual job (unlike bill-matching, "once per project" is correct here).
  (sget('en_customers', []) || []).forEach(function (c) {
    getCustomerBuildings(c.id).forEach(function (b) {
      if (b._unmatchedSentinel === true) return; // skip Unmatched Bills sentinel bucket
      const owningProjs = getProjectsForBuilding(c.id, b.id);
      owningProjs.forEach(function (p) {
        (b.meters || []).forEach(function (m) {
          const active = m.active !== false ? 'Active' : 'Inactive';
          const inBaseline = isBaselineExcluded(p.id, m.id) ? 'Excluded' : 'Included';
          const description = [b.name || '', m.commodity || '', _titleCaseAddress(m.maddr), active].join(' - ');
          const utilTypeLabel = m.commodity === 'Gas' ? 'Natural Gas' : m.commodity;
          meterRows.push({
            projName: p.name || '',
            bldgName: b.name || '',
            utilType: m.commodity || '',
            provider: m.provider || '',
            cells: [
              p.name,
              b.name,
              utilTypeLabel,
              m.provider,
              description,
              m.account,
              m.meter,
              active,
              _companyHubMeterUuid(m.id),
              inBaseline,
            ],
          });
        });
      });
    });
  });
  meterRows.sort(function (a, b) {
    return (
      a.projName.localeCompare(b.projName) ||
      a.bldgName.localeCompare(b.bldgName) ||
      a.utilType.localeCompare(b.utilType) ||
      a.provider.localeCompare(b.provider)
    );
  });
  const rows = [headers.map((header) => csvCell(header)).join(',')].concat(
    meterRows.map(function (r) {
      return r.cells.map((cell) => csvCell(cell)).join(',');
    }),
  );
  _exportTriggerDownload(new Blob([rows.join('\r\n')], { type: 'text/csv' }), 'companyhub-meters-export.csv');
  if (typeof showToast === 'function')
    showToast('Exported ' + meterRows.length + ' meter' + (meterRows.length !== 1 ? 's' : '') + '.');
}

/* Derive a human-friendly base filename from the current selection.
 * Degrades by scope level: single meter → Project_Building_Commodity_<Mtr|Acct>id_date,
 * single building → Project_Building_date, single project → Project_date,
 * multi-project → utility-data-export_date. Prefers meter number over account. */
function _getExportFilename(selectedBills) {
  const projIds = new Set();
  const bldgIds = new Set();
  const meterIds = new Set();
  let first = null;
  selectedBills.forEach(function (e) {
    projIds.add(e.projectId);
    bldgIds.add(e.buildingId);
    meterIds.add(e.meterId);
    if (!first) first = e;
  });
  const sanitize = function (s) {
    return String(s || '')
      .replace(/[^\w\-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
  };
  const today = new Date();
  const dateStr =
    today.getFullYear() +
    '-' +
    String(today.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(today.getDate()).padStart(2, '0');
  if (!first) return 'utility-data-export_' + dateStr;

  if (meterIds.size === 1) {
    const parts = [];
    if (first.projectName) parts.push(sanitize(first.projectName));
    if (first.buildingName) parts.push(sanitize(first.buildingName));
    if (first.meterCommodity) parts.push(sanitize(first.meterCommodity));
    // Prefer meter number over account number
    if (first.meterNumber) {
      parts.push('Mtr' + sanitize(first.meterNumber));
    } else if (first.meterAccount) {
      parts.push('Acct' + sanitize(first.meterAccount));
    }
    parts.push(dateStr);
    return parts.join('_');
  }
  if (bldgIds.size === 1) {
    const parts = [];
    if (first.projectName) parts.push(sanitize(first.projectName));
    if (first.buildingName) parts.push(sanitize(first.buildingName));
    parts.push(dateStr);
    return parts.join('_');
  }
  if (projIds.size === 1) {
    const parts = [];
    if (first.projectName) parts.push(sanitize(first.projectName));
    parts.push(dateStr);
    return parts.join('_');
  }
  return 'utility-data-export_' + dateStr;
}

function setProjectNormBasis(pid, basis) {
  // Field relocation (2026-09-24): normBasis lives on the project record, not the
  // shared customer blob — it's a per-project setting, not a customer/building fact.
  const projects_ = sget('en_projects', []) || [];
  const proj = projects_.find((p) => String(p.id) === String(pid));
  if (proj) {
    proj.normBasis = basis;
    sset('en_projects', projects_);
  }
  renderMeterWorkspace();
}

// setProjectCostBasis(pid, basis) - saves the project setting "Bill credits in cost" ('fixed' | 'billed') on the project record (en_projects),
// the same path as normBasis. getProjectCostBasis (computations/normalization.js) is the ONE reader.
function setProjectCostBasis(pid, basis) {
  const projects_ = sget('en_projects', []) || [];
  const proj = projects_.find((p) => String(p.id) === String(pid));
  if (proj) {
    proj.costBasis = basis === 'billed' ? 'billed' : 'fixed';
    sset('en_projects', projects_);
  }
  renderMeterWorkspace();
}

function renderNormPane(pane, m, bills, incl) {
  try {
    if (!bills.length) {
      pane.innerHTML =
        '<div class="ud-empty"><div class="ud-empty-ico">🌡️</div><div>Add bill data in the Bills tab first</div></div>';
      return;
    }
    const unit = getMeterDisplayUnit(m);
    const isElec = m.commodity === 'Electric',
      isGas = m.commodity === 'Gas';
    const { byYm: weatherByYm } = getWeatherForBuilding();
    const rows = getNormRows(m, bills, incl, weatherByYm, udSelProjId); // also sets m._reg
    const hasWeather = rows.some((r) => r.hdd != null || r.cdd != null);
    const hasRegr = rows.some((r) => r.regrBaseline != null);
    const weatherDDLabel = isElec ? 'CDD' : 'HDD';

    // Project-level normalization basis
    const normBasis = getProjectNormBasis(udSelProjId); // the one reader (project record)

    // Resolve effective metric
    const metric = udNormMetric === 'weather' && !hasWeather ? 'total' : udNormMetric;

    // ── EUI ──
    const b2 = getUDBldg(udSelProjId, udSelBldgId);
    const sqft = parseInt(b2?.sqft) || 0;
    const hasEUI = isElec && sqft > 0;

    // ── Stats ──
    // 2026-09-10 (zero-fill guard): totalUsage/totalCost sum ALL displayed
    // rows (summing a propane zero-fill row's {0,0} is a harmless no-op), but
    // every AVERAGE or trailing-window stat below must use statRows (rows
    // minus zero-fill) — dividing by rows.length or windowing with slice(-12)
    // would otherwise dilute the average / displace real months with
    // no-delivery-yet months that have real weather (hdd) but 0 usage.
    const statRows = rows.filter((r) => !r.zeroFill);
    const totalUsage = rows.reduce((s, r) => s + r.usage, 0);
    const totalCost = rows.reduce((s, r) => s + r.cost, 0);
    const avgPerDay = statRows.length ? statRows.reduce((s, r) => s + r.usagePerDay, 0) / statRows.length : 0;
    const wRows = statRows.filter((r) => r.weatherNorm != null);
    const avgWeather = wRows.length ? wRows.reduce((s, r) => s + r.weatherNorm, 0) / wRows.length : null;
    const avgMonthly = statRows.length ? statRows.reduce((s, r) => s + r.usage, 0) / statRows.length : 0;
    const avgEuiPerMo = hasEUI ? avgMonthly / sqft : null;
    const last12 = statRows.slice(-12);
    const rolling12kWh = last12.reduce((s, r) => s + r.usage, 0);
    const rolling12EUI = hasEUI && last12.length === 12 ? computeKBtu(rolling12kWh, 0, 0) / sqft : null;
    // Avg regression baseline
    const rRows = rows.filter((r) => r.regrBaseline != null);
    const avgRegrBl = rRows.length ? rRows.reduce((s, r) => s + r.regrBaseline, 0) / rRows.length : null;

    const statVal =
      metric === 'weather' && avgWeather != null
        ? avgWeather.toFixed(3)
        : metric === 'total'
          ? avgMonthly.toLocaleString(undefined, { maximumFractionDigits: 0 })
          : avgPerDay.toFixed(1);
    const statUnit =
      metric === 'weather' && avgWeather != null
        ? unit + '/' + weatherDDLabel + ' average'
        : metric === 'total'
          ? unit + ' per month average'
          : unit + '/day average';
    const statLbl =
      metric === 'weather'
        ? 'Weather-Normalized Average (' + weatherDDLabel + ')'
        : metric === 'total'
          ? 'Average Monthly ' + unit
          : unit + '/Day Average';

    // ── Compact stats strip ──
    const statsHTML =
      '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">' +
      blPill(totalUsage.toLocaleString(undefined, { maximumFractionDigits: 0 }) + ' ' + unit, 'Total') +
      blPill(statVal + ' ' + statUnit.split(' ')[0], statLbl) +
      (hasRegr && avgRegrBl != null
        ? blPill(
            avgRegrBl.toLocaleString(undefined, { maximumFractionDigits: 0 }) + ' ' + unit + ' per month',
            'Normalized Baseline Average',
            'var(--violet)',
          )
        : '') +
      blPill('$' + totalCost.toLocaleString(undefined, { maximumFractionDigits: 0 }), 'Total Cost', 'var(--em2)') +
      blPill(rows.length + (rows.length === 1 ? ' month' : ' months'), 'Data Points') +
      (hasEUI && rolling12EUI != null
        ? blPill(rolling12EUI.toFixed(1) + ' kBtu/ft² per year', '12-Month Site Energy Use Intensity', 'var(--warn)')
        : '') +
      '</div>';

    // ── Normalization basis toggle (project-level) ──
    const basisBar =
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;padding:8px 12px;background:var(--s3);border:1px solid var(--border);border-radius:7px;flex-wrap:wrap">' +
      '<span style="font-size:11px;font-weight:600;color:var(--text2)">📐 Period Basis:</span>' +
      '<span style="font-size:11px;color:var(--text3)">Applied to all meters in this project —</span>' +
      '<button class="ud-incl-btn' +
      (normBasis === 'calendar' ? ' sel' : '') +
      '" onclick="setProjectNormBasis(\'' +
      udSelProjId +
      "','calendar')\">📅 Calendar Month Days</button>" +
      '<button class="ud-incl-btn' +
      (normBasis === 'actual' ? ' sel' : '') +
      '" onclick="setProjectNormBasis(\'' +
      udSelProjId +
      "','actual')\">📋 Actual Bill Days</button>" +
      '<span style="font-size:11px;color:var(--text3);flex:1">' +
      (normBasis === 'calendar'
        ? 'Normalizes to the actual calendar-month day count (e.g. Jan=31, Feb=28). Standard industry method.'
        : 'Uses the prorated billing days actually assigned to each calendar month.') +
      '</span>' +
      '</div>';

    // ── Bill credits in cost (project-level) ──
    const costBasisNow = getProjectCostBasis(udSelProjId);
    const costBar =
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;padding:8px 12px;background:var(--s3);border:1px solid var(--border);border-radius:7px;flex-wrap:wrap">' +
      '<span style="font-size:11px;font-weight:600;color:var(--text2)">Bill credits in cost:</span>' +
      '<button class="ud-incl-btn' +
      (costBasisNow === 'fixed' ? ' sel' : '') +
      '" onclick="setProjectCostBasis(\'' +
      udSelProjId +
      "','fixed')\">Left out (fixed charges only)</button>" +
      '<button class="ud-incl-btn' +
      (costBasisNow === 'billed' ? ' sel' : '') +
      '" onclick="setProjectCostBasis(\'' +
      udSelProjId +
      "','billed')\">Included as billed</button>" +
      '<span style="font-size:11px;color:var(--text3);flex:1">' +
      (costBasisNow === 'billed'
        ? 'Baseline cost and actual cost count every charge on the bill: credits and the franchise fee included. Savings do not change.'
        : 'Baseline cost and actual cost count energy, kW and fixed charges (customer charge, rKVA). Solar and fuel credits and the franchise fee are left out. Savings do not change.') +
      '</span>' +
      '</div>';

    // ── Regression panel ──
    const reg = m._reg || {};
    const _isFrozenReg = !!(m.baseline && m.baseline.reg);
    let regrPanel = '';
    if (_regressionPanelVis) {
      const fmtQual = (r) => {
        if (!r) return '<span style="color:var(--text3)">insufficient data</span>';
        if (r.r2 >= 0.85) return '<span style="color:var(--em)">Strong (R²≥0.85)</span>';
        if (r.r2 >= 0.65) return '<span style="color:var(--amber)">Moderate (R²≥0.65)</span>';
        return '<span style="color:var(--red)">Weak (R²&lt;0.65)</span>';
      };
      const fmtRow = (label, ddLabel, r) =>
        r
          ? '<tr>' +
            '<td class="mono">' +
            label +
            '</td>' +
            '<td class="mono">' +
            r.interceptRaw.toFixed(3) +
            '</td>' +
            '<td class="mono" style="color:' +
            (r.bias >= 0 ? 'var(--em)' : 'var(--danger)') +
            '">' +
            (r.bias >= 0 ? '+' : '') +
            r.bias.toFixed(3) +
            '</td>' +
            '<td class="mono" style="color:var(--violet);font-weight:600">' +
            r.intercept.toFixed(3) +
            '</td>' +
            '<td class="mono">' +
            r.slope.toFixed(4) +
            ' × ' +
            ddLabel +
            '/day</td>' +
            '<td class="mono">' +
            r.n +
            '</td>' +
            '<td class="mono">' +
            r.r2.toFixed(3) +
            '</td>' +
            '<td>' +
            fmtQual(r) +
            '</td>' +
            '</tr>'
          : '<tr><td class="mono">' +
            label +
            '</td><td colspan="3" style="color:var(--text3);font-size:11px">— insufficient data (need ≥3 months with non-zero ' +
            ddLabel +
            ')</td></tr>';
      const ddUsed = isElec ? 'CDD (primary) / HDD (fallback)' : 'HDD (primary) / CDD (fallback)';
      // Build regression input data table for Excel comparison
      const cddPtsDebug = rows.filter((r) => !r.partial && r.cdd != null && r.normDays > 0);
      const hddPtsDebug = rows.filter((r) => !r.partial && r.hdd != null && r.normDays > 0);
      const debugPts = isElec ? cddPtsDebug : hddPtsDebug;
      const ddLabel2 = isElec ? 'CDD' : 'HDD';
      const rawReg = isElec ? reg.cdd : reg.hdd;

      // Build full row list — included rows + excluded rows with reason
      const allDebugRows = rows.map((r) => {
        const dd = isElec ? r.cdd : r.hdd;
        const included = debugPts.includes(r);
        let excludeReason = '';
        if (!included) {
          if (r.partial) excludeReason = '⚠ partial (' + r.days + '/' + r.normDays + ' days)';
          else if (dd == null) excludeReason = 'no ' + ddLabel2 + ' data';
          else excludeReason = 'excluded';
        }
        const nDays = normBasis === 'calendar' ? r.normDays : r.days;
        const kwhPerDay = r.usage / nDays;
        const ddPerDay = dd != null ? dd / nDays : null;
        const fitLine = included && rawReg ? rawReg.interceptRaw * nDays + rawReg.slope * dd : null;
        const adjFit = included && rawReg ? rawReg.intercept * nDays + rawReg.slope * dd : null;
        return {
          label: r.label,
          normDays: nDays,
          calDays: r.normDays,
          usage: r.usage,
          days: r.days,
          dd,
          kwhPerDay,
          ddPerDay,
          fitLine,
          adjFit,
          included,
          excludeReason,
        };
      });

      const sumFitRaw = allDebugRows.filter((r) => r.included).reduce((s, r) => s + (r.fitLine || 0), 0);
      const sumFitAdj = allDebugRows.filter((r) => r.included).reduce((s, r) => s + (r.adjFit || 0), 0);
      const sumActual = allDebugRows.filter((r) => r.included).reduce((s, r) => s + r.usage, 0);
      const sumNormDays = allDebugRows.filter((r) => r.included).reduce((s, r) => s + r.normDays, 0);

      const debugCsvId = 'regrCsvData_' + m.id;
      const debugTableId = 'regrDebugTable_' + m.id;

      const debugTableRows = allDebugRows
        .map((r) => {
          const rowStyle = r.included ? '' : ' style="font-style:italic"';
          return (
            '<tr' +
            rowStyle +
            '>' +
            '<td class="mono">' +
            r.label +
            '</td>' +
            '<td class="mono">' +
            r.normDays +
            ' <span style="color:var(--text3);font-size:10px">(' +
            (normBasis === 'calendar' ? 'bill:' + r.days : 'cal:' + r.calDays) +
            ')</span></td>' +
            '<td class="mono">' +
            r.usage.toLocaleString(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 4 }) +
            '</td>' +
            '<td class="mono">' +
            (r.dd != null ? r.dd.toFixed(1) : '—') +
            '</td>' +
            (r.included
              ? '<td class="mono" style="color:var(--em2)">' +
                r.kwhPerDay.toFixed(4) +
                '</td>' +
                '<td class="mono" style="color:var(--em2)">' +
                r.ddPerDay.toFixed(4) +
                '</td>' +
                '<td class="mono">' +
                (r.fitLine != null ? r.fitLine.toFixed(1) : '—') +
                '</td>' +
                '<td class="mono" style="color:var(--violet)">' +
                (r.adjFit != null ? r.adjFit.toFixed(1) : '—') +
                '</td>' +
                '<td></td>'
              : '<td colspan="4" style="color:var(--text3);font-size:11px">excluded — ' +
                r.excludeReason +
                '</td>' +
                '<td></td>') +
            '</tr>'
          );
        })
        .join('');

      regrPanel =
        '<div style="background:var(--s2);border:1px solid var(--border);border-radius:8px;padding:14px 16px;margin-bottom:12px">' +
        '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2);margin-bottom:8px">📈 Regression Model — ' +
        unit +
        '/Day ~ DD/Day' +
        (_isFrozenReg
          ? ' &nbsp;<span style="font-size:10px;padding:1px 6px;border-radius:3px;background:var(--violet);color:#fff;letter-spacing:0">🔒 FROZEN</span>'
          : ' &nbsp;<span style="font-size:10px;padding:1px 6px;border-radius:3px;background:var(--em2);color:#fff;letter-spacing:0">⚡ LIVE</span>') +
        '</div>' +
        '<div style="font-size:11px;color:var(--text3);margin-bottom:10px">' +
        'OLS fit: <strong>usage/day = intercept + slope × (DD/day)</strong> — using calendar days per month as denominator.<br>' +
        'Bias correction: <strong>(ΣfitLine − ΣactualKwh) / ΣcalendarDays</strong> subtracted from intercept, forcing total predicted kWh = total actual kWh over training months.<br>' +
        'To replicate in Excel: use calendar days per month (not billing period days) as your day denominator for both kWh/day and DD/day columns.<br>' +
        'Baseline/month = corrected intercept × normDays + slope × DD_month &nbsp;·&nbsp; ' +
        'DD used: <strong>' +
        ddUsed +
        '</strong> &nbsp;·&nbsp; Basis: <strong>' +
        (normBasis === 'calendar' ? 'Calendar days' : 'Actual bill days') +
        '</strong>' +
        '</div>' +
        '<div style="overflow-x:auto">' +
        '<table class="ma-tbl" style="margin-bottom:8px">' +
        '<thead><tr><th>Model</th><th>Raw Intercept</th><th>Bias Correction</th><th style="color:var(--violet)">Adjusted Intercept</th><th>Slope</th><th>n</th><th>R²</th><th>Fit</th></tr></thead>' +
        '<tbody>' +
        fmtRow('HDD model', 'HDD', reg.hdd) +
        fmtRow('CDD model', 'CDD', reg.cdd) +
        '</tbody>' +
        '</table>' +
        '</div>' +
        (!reg.hdd && !reg.cdd
          ? '<div style="font-size:11px;color:var(--warn);padding:6px 0">⚠️ No regression computed — upload weather data with at least 3 months of non-zero degree days.</div>'
          : '') +
        // Regression input data table
        '<div style="margin-top:12px">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">' +
        '<div style="font-size:11px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.5px">Regression Input Data (' +
        ddLabel2 +
        ' model — ' +
        allDebugRows.length +
        ' rows)</div>' +
        '<button class="btn btn-ghost btn-sm" onclick="exportRegrCSV(\'' +
        m.id +
        '\')">⬇ Export CSV</button>' +
        '</div>' +
        '<div style="overflow-x:auto;border:1px solid var(--border);border-radius:7px;max-height:280px;overflow-y:auto">' +
        '<table class="ma-tbl" id="' +
        debugTableId +
        '">' +
        '<thead><tr>' +
        '<th>Month</th>' +
        '<th>Calendar Days</th>' +
        '<th>' +
        unit +
        '</th>' +
        '<th>' +
        ddLabel2 +
        '</th>' +
        '<th style="color:var(--em2)">' +
        unit +
        '/Day</th>' +
        '<th style="color:var(--em2)">' +
        ddLabel2 +
        '/Day</th>' +
        '<th>Fit (raw)</th>' +
        '<th style="color:var(--violet)">Fit (adjusted)</th>' +
        '</tr></thead>' +
        '<tbody>' +
        debugTableRows +
        '</tbody>' +
        '<tfoot style="background:var(--s1);font-weight:700">' +
        '<tr>' +
        '<td class="mono">Σ / Check</td>' +
        '<td class="mono">' +
        sumNormDays +
        '</td>' +
        '<td class="mono">' +
        sumActual.toLocaleString(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 4 }) +
        '</td>' +
        '<td></td><td></td><td></td>' +
        '<td class="mono' +
        (Math.abs(sumFitRaw - sumActual) > 1 ? ' style="color:var(--warn)"' : '') +
        '">' +
        sumFitRaw.toFixed(1) +
        '</td>' +
        '<td class="mono" style="color:var(--violet)">' +
        sumFitAdj.toFixed(1) +
        '</td>' +
        '</tr>' +
        '</tfoot>' +
        '</table>' +
        '</div>' +
        '<div style="font-size:10px;color:var(--text3);margin-top:5px">' +
        'Σ Fit (adjusted) should equal Σ ' +
        unit +
        ' after bias correction. ' +
        'Highlighted ' +
        unit +
        '/Day and ' +
        ddLabel2 +
        '/Day columns = exact x/y values fed to INTERCEPT() and SLOPE() in Excel.' +
        '</div>' +
        '<textarea id="' +
        debugCsvId +
        '" style="display:none"></textarea>' +
        '</div>' +
        '</div>';
    }

    // ── Control bar ──
    const chartBtnLabel = udNormChartVis ? '📉 Hide Chart' : '📊 Show Chart';
    const warnDisabled = !hasWeather ? ' style="cursor:not-allowed" disabled' : '';
    const warnTip = !hasWeather
      ? '<span style="font-size:11px;color:var(--text3);margin-left:4px">Upload weather CSV to enable</span>'
      : '';
    const weatherBtnLabel = isElec ? '🌡️ CDD Normalized' : '🌡️ HDD Normalized';
    const controlBar =
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap;border-bottom:1px solid var(--border);padding-bottom:10px">' +
      '<button class="ud-incl-btn" onclick="toggleNormChart()" style="background:var(--s3);border-color:var(--border2);color:var(--text2)">' +
      chartBtnLabel +
      '</button>' +
      '<div style="width:1px;height:20px;background:var(--border);margin:0 2px"></div>' +
      '<span style="font-size:11px;color:var(--text2)">Chart:</span>' +
      '<button class="ud-incl-btn' +
      (metric === 'total' ? ' sel' : '') +
      '" onclick="setNormMetric(\'total\')">' +
      unit +
      '/Month</button>' +
      '<button class="ud-incl-btn' +
      (metric === 'perday' ? ' sel' : '') +
      '" onclick="setNormMetric(\'perday\')">' +
      unit +
      '/Day</button>' +
      '<button class="ud-incl-btn' +
      (metric === 'weather' ? ' sel' : '') +
      '"' +
      warnDisabled +
      ' onclick="setNormMetric(\'weather\')">' +
      weatherBtnLabel +
      '</button>' +
      warnTip +
      '</div>';

    // Regression toggle — its own clearly visible row
    const regrToggleRow =
      '<div style="margin-bottom:12px">' +
      '<button onclick="toggleRegressionPanel()" style="' +
      'width:100%;display:flex;align-items:center;justify-content:space-between;' +
      'padding:9px 14px;border-radius:7px;cursor:pointer;font-size:12px;font-weight:600;' +
      'background:' +
      (_regressionPanelVis ? 'var(--violet-dim)' : 'var(--s3)') +
      ';' +
      'border:1px solid ' +
      (_regressionPanelVis ? 'rgba(139,92,246,0.4)' : 'var(--border)') +
      ';' +
      'color:' +
      (_regressionPanelVis ? 'var(--violet)' : 'var(--text2)') +
      ';' +
      '">' +
      '<span>📈 Normalized Baseline Model — Regression Coefficients' +
      (hasRegr
        ? " · <span style='color:var(--em);font-size:11px'>✓ Active</span>" +
          (reg.dual
            ? " · <span style='color:var(--violet);font-size:11px'>Model: HDD + CDD</span>"
            : reg.hdd && reg.cdd
              ? " · <span style='color:var(--violet);font-size:11px'>Model: " +
                (isElec ? 'CDD primary / HDD fallback' : 'HDD primary / CDD fallback') +
                '</span>'
              : reg.hdd
                ? " · <span style='color:var(--violet);font-size:11px'>Model: HDD only</span>"
                : reg.cdd
                  ? " · <span style='color:var(--violet);font-size:11px'>Model: CDD only</span>"
                  : '')
        : " · <span style='color:var(--text3);font-size:11px'>Upload weather to enable</span>") +
      '</span>' +
      '<span style="font-size:11px;color:var(--text3)">' +
      (_regressionPanelVis ? '▲ Hide' : '▼ Show') +
      '</span>' +
      '</button>' +
      '</div>';

    // ── Weather upload row ──
    const bldgZip = b2?.zip || '';
    const wddCacheArr = bldgZip ? wddLoadCache(bldgZip) : [];
    const wddBtn =
      '<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap">' +
      '<button class="btn btn-ghost btn-sm" onclick="openWddModal(\'' +
      m.id +
      '\')">' +
      '🌡️ Upload Weather CSV' +
      (bldgZip ? ' — ZIP ' + _escHtml(bldgZip) : '') +
      '</button>' +
      (!bldgZip
        ? '<span style="font-size:11px;color:var(--warn)">Add ZIP in Edit Building to enable weather data</span>'
        : '') +
      '<span style="font-size:11px;color:var(--em);flex:1;min-width:0">' +
      (wddCacheArr.length
        ? '✓ ' + wddCacheArr.length + ' months loaded from ZIP ' + _escHtml(bldgZip) + ' — applied to all meters'
        : bldgZip
          ? '<span style="color:var(--text3)">No weather data yet — upload CSV to enable regression normalization</span>'
          : '') +
      '</span>' +
      '</div>';

    // Bill months newer than the newest stored weather month: say so plainly (wxPendingNotice, one text rule).
    const _wxPendingTxt = weatherByYm
      ? wxPendingNotice(
          wxPendingMonths(
            Object.values(weatherByYm),
            rows.filter((r) => !r.partial).map((r) => r.ym),
          ),
          (ym) => fmtMon(ym + '-01'),
        )
      : '';
    const wddNotice =
      _wxPendingTxt && hasWeather
        ? '<div style="background:var(--s2);border:1px solid var(--border);border-radius:7px;padding:9px 13px;margin-bottom:12px;font-size:12px;color:var(--text)">' +
          _escHtml(_wxPendingTxt) +
          '.</div>'
        : udNormMetric === 'weather' && !hasWeather
        ? '<div style="background:var(--warn-dim);border:1px solid rgba(245,158,11,.25);border-radius:7px;padding:9px 13px;margin-bottom:12px;font-size:12px;color:var(--warn)">' +
          '⚠️ No ' +
          weatherDDLabel +
          ' data loaded — showing ' +
          unit +
          '/Month instead. Upload a weather CSV above.</div>'
        : '';

    // ── Helpers ──
    const fmtWeather = (v) => (v == null ? '—' : v);
    const fmtTemp = (v) => (v == null ? '—' : v > 0 ? v.toFixed(1) + '°' : '0°');

    // ── Chart label ──
    const chartLabel =
      metric === 'weather'
        ? unit + '/' + weatherDDLabel + ' — Weather Normalized'
        : metric === 'total'
          ? hasRegr
            ? `Normalized ${unit} vs Actual ${unit}`
            : unit + '/Month'
          : unit + '/Day';

    // ── Table col header ──
    const normColHdr =
      metric === 'weather' ? unit + '/' + weatherDDLabel : metric === 'total' ? unit + ' per Month' : unit + '/Day';

    // ── Table rows ──
    const tblRows = rows
      .map((r) => {
        const normVal =
          metric === 'weather'
            ? r.weatherNorm != null
              ? r.weatherNorm.toFixed(3)
              : '—'
            : metric === 'total'
              ? r.usage.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })
              : r.usagePerDay.toFixed(2);
        const normColor = metric === 'weather' ? 'var(--em2)' : 'var(--em)';
        const euiCell = hasEUI ? `<td class="mono" style="color:var(--text3)">${(r.usage / sqft).toFixed(4)}</td>` : '';
        // Regression baseline cell — show normDays used
        const regrCell = hasRegr
          ? `<td class="mono" style="color:var(--violet)">${r.regrBaseline != null ? r.regrBaseline.toLocaleString(undefined, { maximumFractionDigits: 0 }) : '—'}</td>
               <td class="mono" style="color:var(--text3);font-size:10px">${r.normDays}</td>`
          : '';
        const hddCell = weatherByYm
          ? `<td class="mono" style="color:var(--text2)">${fmtWeather(r.hdd)}</td>`
          : `<td><input type="number" placeholder="—" value="${r.hdd != null ? r.hdd : ''}"
                  onchange="updateBillWeather('${m.id}','${r.id}','hdd',this.value)"
                  style="width:65px;font-family:var(--mono);font-size:12px;background:var(--s3);border:1px solid var(--border);border-radius:4px;padding:3px 6px;color:var(--text);outline:none"></td>`;
        const cddCell = weatherByYm
          ? `<td class="mono" style="color:var(--text2)">${fmtWeather(r.cdd)}</td>`
          : `<td><input type="number" placeholder="—" value="${r.cdd != null ? r.cdd : ''}"
                  onchange="updateBillWeather('${m.id}','${r.id}','cdd',this.value)"
                  style="width:65px;font-family:var(--mono);font-size:12px;background:var(--s3);border:1px solid var(--border);border-radius:4px;padding:3px 6px;color:var(--text);outline:none"></td>`;
        return `<tr class="${r.isBaseline ? 'baseline-row' : ''}">
            <td class="lbl">${r.label}${r.estimated ? ' <span title="This month includes a computed kWh estimate — no real bill was on file for part of it. See the Bills tab for the assumption." style="font-size:9px;font-weight:700;text-transform:uppercase;background:var(--amber-dim,rgba(245,158,11,.15));color:var(--amber,#f59e0b);border:1px solid rgba(245,158,11,.35);border-radius:4px;padding:1px 5px;cursor:help">Estimated</span>' : ''}</td>
            <td class="mono">${r.days}</td>
            ${hddCell}${cddCell}
            <td class="mono" style="color:var(--text2)">${fmtTemp(r.avgTemp)}</td>
            <td class="mono" style="color:var(--em2)">${r.weatherNorm != null ? r.weatherNorm.toFixed(3) : '—'}</td>
            ${regrCell}${euiCell}
            <td class="mono">${r.cost != null && r.cost !== '' ? '$' + r.cost.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}</td>
            ${r.isBaseline ? '<td><span style="font-size:10px;background:var(--em-dim);color:var(--em);border:1px solid rgba(0,212,170,.2);border-radius:4px;padding:1px 6px">BL</span></td>' : '<td></td>'}
          </tr>`;
      })
      .join('');

    // ── Chart section ──
    const chartSection = udNormChartVis
      ? '<div style="margin-bottom:16px">' +
        '<div class="chart-title" style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2);margin-bottom:8px">' +
        chartLabel +
        '</div>' +
        '<div class="ma-chart-wrap" style="padding:12px"><canvas id="normChart"></canvas></div>' +
        '</div>'
      : '';

    // ── Table section ──
    const euiHdr = hasEUI ? '<th>kWh per Square Foot</th>' : '';
    const regrHdrs = hasRegr
      ? '<th style="color:var(--violet)" title="Weather-normalized usage — primary output when regression is active">Normalized Baseline</th><th style="color:var(--text3);font-size:10px">Normalized Days</th>'
      : '';
    const tableSection =
      '<div>' +
      '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2);margin-bottom:8px">' +
      (hasRegr ? 'Monthly Normalized Baseline + Calculation Data' : 'Monthly Usage + Weather Data') +
      '</div>' +
      '<div style="overflow-x:auto;border:1px solid var(--border);border-radius:8px;max-height:340px;overflow-y:auto">' +
      '<table class="ma-tbl">' +
      '<thead><tr><th class="lbl">Month</th><th class="num">Days</th><th class="num">HDD (base ' + WX_DD_BASE_F + '°F)</th><th class="num">CDD (base ' + WX_DD_BASE_F + '°F)</th><th class="num">Average °F</th><th class="num">' +
      unit +
      '/' +
      weatherDDLabel +
      '</th>' +
      regrHdrs +
      euiHdr +
      '<th class="num">Cost</th><th></th></tr></thead>' +
      '<tbody>' +
      tblRows +
      '</tbody>' +
      '</table>' +
      '</div>' +
      '</div>';

    pane.innerHTML =
      statsHTML + basisBar + costBar + controlBar + regrToggleRow + wddBtn + wddNotice + regrPanel + chartSection + tableSection;

    if (udNormChartVis) {
      setTimeout(() => {
        drawNormChart('normChart', rows, unit, metric, weatherDDLabel, bills, incl);
      }, 120);
    }
  } catch (e) {
    pane.innerHTML =
      '<div style="padding:20px;color:var(--danger);font-family:var(--mono);font-size:12px;white-space:pre-wrap">⚠️ Render error in Normalized tab:\n' +
      e.stack +
      '</div>';
  }
}

function blPill(val, lbl, color) {
  return (
    '<div style="display:flex;flex-direction:column;background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:4px 10px;min-width:0">' +
    '<span style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:.4px;white-space:nowrap">' +
    lbl +
    '</span>' +
    '<span style="font-size:12px;font-weight:700;color:' +
    (color || 'var(--text)') +
    ';white-space:nowrap">' +
    val +
    '</span>' +
    '</div>'
  );
}

function drawNormChart(canvasId, rows, unit, metric, weatherDDLabel, bills, incl) {
  weatherDDLabel = weatherDDLabel || 'DD';
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  if (_maCharts[canvasId]) {
    _maCharts[canvasId].destroy();
  }
  const isElec = unit === 'kWh';
  const isGasU = unit === 'Therms';
  const isPropaneU = unit === 'Gallons';
  const labels = rows.map((r) => r.label);
  const blColor = rows.map((r) => (r.isBaseline ? 'rgba(0,212,170,0.85)' : 'rgba(100,160,255,0.75)'));
  const hasRegr = rows.some((r) => r.regrBaseline != null);

  let yLabel, tooltipFmt;
  if (metric === 'weather') {
    yLabel = unit + '/' + weatherDDLabel;
    tooltipFmt = (v) => (v != null ? v.toFixed(3) + ' ' + unit + '/' + weatherDDLabel : 'No data');
  } else if (metric === 'total') {
    yLabel = unit + '/Month';
    tooltipFmt = (v) => (v != null ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) + ' ' + unit : '—');
  } else {
    yLabel = unit + '/Day';
    tooltipFmt = (v) => (v != null ? v.toFixed(2) + ' ' + unit + '/day' : '—');
  }

  const datasets = [];

  if (metric === 'weather') {
    // Weather-normalized: single bar series, no raw bills
    const weatherData = rows.map((r) => (r.weatherNorm != null ? +r.weatherNorm.toFixed(3) : null));
    datasets.push({
      label: yLabel,
      data: weatherData,
      backgroundColor: blColor,
      borderColor: blColor.map((c) => c.replace('0.75', '1').replace('0.85', '1')),
      borderWidth: 1,
      borderRadius: 3,
      order: 2,
    });
  } else {
    // Non-weather metrics: bars = Normalized Baseline (when available), line = Raw Bills
    if (hasRegr) {
      const regrData = rows.map((r) => {
        if (r.regrBaseline == null) return null;
        if (metric === 'total') return +r.regrBaseline.toFixed(0);
        return r.normDays > 0 ? +(r.regrBaseline / r.normDays).toFixed(2) : null;
      });
      datasets.push({
        label: 'Normalized Baseline',
        data: regrData,
        backgroundColor: blColor,
        borderColor: blColor.map((c) => c.replace('0.75', '1').replace('0.85', '1')),
        borderWidth: 1,
        borderRadius: 3,
        order: 2,
      });
    } else {
      // No regression yet — fall back to prorated usage bars until weather model is built
      const fallbackData =
        metric === 'total' ? rows.map((r) => +r.usage.toFixed(0)) : rows.map((r) => +r.usagePerDay.toFixed(2));
      datasets.push({
        label: yLabel + ' (Prorated)',
        data: fallbackData,
        backgroundColor: blColor,
        borderColor: blColor.map((c) => c.replace('0.75', '1').replace('0.85', '1')),
        borderWidth: 1,
        borderRadius: 3,
        order: 2,
      });
    }
    // Raw Bills line (amber) — always shown when bills available
    if (bills && bills.length) {
      const billByYm = {};
      bills.forEach((b) => {
        if (!b.start || !b.end) return;
        const ym = billMonth(b, bills);
        const usage = isElec
          ? parseBillNumberOrZero(b.kwh) || 0
          : isGasU
            ? resolveGasUsageTherms(b)
            : isPropaneU
              ? parseBillNumberOrZero(b.gallonsDelivered) || parseBillNumberOrZero(b.kwh) || 0
              : parseBillNumberOrZero(b.usage) || 0; // Bug #139: propane uses gallonsDelivered
        const days = Math.max(1, parseInt(calcDays(b.start, b.end, incl)) || 1);
        if (!billByYm[ym] || usage > 0) billByYm[ym] = { usage, days, perDay: +(usage / days).toFixed(2) };
      });
      datasets.push({
        label: unit + '/Month (Raw Bills)',
        data: rows.map((r) => {
          const bd = billByYm[r.ym];
          return bd ? (metric === 'total' ? +bd.usage.toFixed(0) : bd.perDay) : null;
        }),
        type: 'line',
        borderColor: 'rgba(245,158,11,0.85)',
        backgroundColor: 'rgba(245,158,11,0.12)',
        borderWidth: 2,
        pointRadius: 3,
        pointBackgroundColor: 'rgba(245,158,11,1)',
        tension: 0.3,
        fill: false,
        order: 1,
      });
    }
  }

  const showLegend = metric !== 'weather';
  _maCharts[canvasId] = new Chart(canvas, {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: {
          display: showLegend,
          labels: { color: SharedCharts.textColor(), font: { size: 10 }, boxWidth: 12, padding: 10 },
        },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const v = ctx.parsed.y;
              if (ctx.dataset.label === 'Normalized Baseline')
                return (
                  'Normalized Baseline: ' +
                  (metric === 'total' ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : v.toFixed(2)) +
                  ' ' +
                  yLabel
                );
              return ctx.dataset.label + ': ' + tooltipFmt(v);
            },
          },
        },
      },
      scales: {
        x: { ticks: { font: { size: 10 }, maxRotation: 45 }, grid: { color: 'rgba(255,255,255,0.10)' } },
        y: {
          ticks: { font: { size: 10 } },
          grid: { color: 'rgba(255,255,255,0.06)' },
          title: { display: true, text: yLabel, font: { size: 10 } },
        },
      },
    },
  });
}

function updateBillWeather(mid, rowId, field, val) {
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) return;
  const m = b.meters.find((m) => m.id === mid);
  if (!m) return;
  const row = m.bills.find((r) => r.id === rowId);
  if (!row) return;
  row[field] = parseFloat(val) || 0;
  saveUtilityData();
  // Don't re-render — user is editing inline, just save
}

/* ══════════════════════════════════════════
         WEATHER DATA — CSV Upload
         User uploads CSV: month, year, hdd, cdd, avg_temp
         Cached by ZIP in DB (en_wdd_{ZIP}).
      ══════════════════════════════════════════ */

let _wddMid = null;
let _wddParsed = [];

function wddCacheKey(zip) {
  return 'en_wdd_' + zip.replace(/\s/g, '');
}
function wddLoadCache(zip) {
  try {
    return DB.get(wddCacheKey(zip)) || [];
  } catch (e) {
    return [];
  }
}
function wddSaveCache(zip, rows) {
  try {
    DB.set(wddCacheKey(zip), rows);
  } catch (e) {}
}
// Automatic weather refresh (Matt, 2026-10-27). Called on page load (loadUtilityData), when a building opens
// (udSelectBldg), and when a building ZIP is saved or imported (app/csv-import.js).
// For each distinct ZIP of the project's buildings (and the project's own ZIP) whose newest stored month is
// older than last calendar month, computations/weather-refresh.js fetches the missing months straight from
// the weather source (browser, CORS open: no Netlify function) and they are appended to en_wdd_<zip>.
// Stored months are never changed; a month the source has not published stays absent.
// Throttle: each ZIP is asked at most once per calendar day when the source answers (stamp ch_wdd_try_<zip>, a
// local-only key), so a month the source has not published yet is asked for again the next day. A failed request
// clears the stamp (wddRefreshZips), so it does not block the rest of the day.
function _wddTriedToday(zip, now) {
  const day = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  const key = 'ch_wdd_try_' + zip;
  try {
    if (localStorage.getItem(key) === day) return true;
    localStorage.setItem(key, day);
  } catch (e) {}
  return false;
}
async function wddRefreshProjectWeather(pid) {
  const proj = (typeof projects !== 'undefined' ? projects : []).find((p) => String(p.id) === String(pid));
  return wddRefreshZips(wxProjectZips(proj, getUDBldgs(pid)));
}
// Runs at the end of loadUtilityData (every page load, signed in or not): every ZIP of every project's buildings.
// Each ZIP is tried once per day; wxRefreshZip makes no call when the newest stored month is the last
// complete month. No timers, no polling.
function wddRefreshAllProjectsWeather() {
  const list = sget('en_projects', []) || [];
  const zips = new Set();
  list.forEach((p) => {
    if (p && p.id != null) wxProjectZips(p, getUDBldgs(p.id)).forEach((z) => zips.add(z));
  });
  return wddRefreshZips(Array.from(zips));
}
async function wddRefreshZips(allZips) {
  const zips = allZips.filter((z) => !_wddTriedToday(z, new Date()));
  let changed = false;
  for (const zip of zips) {
    try {
      const res = await wxRefreshZip(zip, {
        loadFn: wddLoadCache,
        saveFn: wddSaveCache,
        fetchFn: (url) => fetch(url),
        now: new Date(),
      });
      if (res && res.added.length) changed = true;
    } catch (e) {
      // Stored months stay as they are. A ZIP the source has no station for is an answer: keep today's stamp.
      // A failed request (network or HTTP error) is not: clear the stamp so the next page load tries again.
      if (!/^no station for ZIP/.test(String((e && e.message) || ''))) {
        try {
          localStorage.removeItem('ch_wdd_try_' + zip);
        } catch (e2) {}
      }
    }
  }
  if (changed && typeof renderMeterWorkspace === 'function') renderMeterWorkspace();
}
function wddSetStatus(msg, color) {
  const el = document.getElementById('wddStatus');
  if (el) {
    el.textContent = msg;
    el.style.color = color || 'var(--text2)';
  }
}

function openWddModal(mid) {
  _wddMid = mid;
  _wddParsed = [];
  const b = getUDBldg(udSelProjId, udSelBldgId);
  const zip = b?.zip || '';
  document.getElementById('wddPreview').style.display = 'none';
  document.getElementById('wddApplyBtn').style.display = 'none';
  document.getElementById('wddDropLabel').textContent = '📁 Drop CSV or click to upload';
  document.getElementById('wddDropZone').classList.remove('drag');
  if (!zip) {
    wddSetStatus('⚠️ No ZIP code set — edit this building to add one.', 'var(--warn)');
  } else {
    const cache = wddLoadCache(zip);
    const latest = cache.length ? cache.slice().sort((a, b) => b.ym.localeCompare(a.ym))[0].ym : null;
    if (latest) {
      wddSetStatus(
        '✓ ' +
          cache.length +
          ' months cached through ' +
          fmtMon(latest + '-01') +
          '. Upload a CSV to add or update months.',
        'var(--em)',
      );
      _wddParsed = cache;
      wddShowPreview(cache);
    } else {
      wddSetStatus('ZIP: ' + zip + ' — no weather data yet. Upload a CSV to get started.');
    }
  }
  document.getElementById('wddModal').classList.add('open');
}
function closeWddModal() {
  document.getElementById('wddModal').classList.remove('open');
  _wddMid = null;
  _wddParsed = [];
}

function wddHandleDrop(e) {
  e.preventDefault();
  document.getElementById('wddDropZone').classList.remove('drag');
  const file = e.dataTransfer.files[0];
  if (!file) return;
  wddHandleFile(file);
}
function wddHandleFile(file) {
  if (!file) return;
  document.getElementById('wddDropLabel').textContent = '✓ ' + file.name;
  const reader = new FileReader();
  reader.onload = (ev) => wddParseCSV(ev.target.result);
  reader.readAsText(file);
}

function wddParseCSV(text) {
  const MONTHS = {
    january: 1,
    february: 2,
    march: 3,
    april: 4,
    may: 5,
    june: 6,
    july: 7,
    august: 8,
    september: 9,
    october: 10,
    november: 11,
    december: 12,
    jan: 1,
    feb: 2,
    mar: 3,
    apr: 4,
    jun: 6,
    jul: 7,
    aug: 8,
    sep: 9,
    oct: 10,
    nov: 11,
    dec: 12,
  };
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l);
  if (!lines.length) {
    wddSetStatus('⚠️ File is empty.', 'var(--warn)');
    return;
  }

  // Detect header row
  const firstCells = lines[0].split(/,|\t/).map((c) =>
    c
      .trim()
      .toLowerCase()
      .replace(/[^a-z_]/g, ''),
  );
  const hasHeader = firstCells.some((c) => c.includes('month') || c.includes('hdd') || c.includes('year'));
  const dataLines = hasHeader ? lines.slice(1) : lines;

  // Map column positions
  let iMo = 0,
    iYr = 1,
    iHdd = 2,
    iCdd = 3,
    iTmp = 4;
  if (hasHeader) {
    firstCells.forEach((c, i) => {
      if (c.includes('month')) iMo = i;
      else if (c.includes('year')) iYr = i;
      else if (c.includes('hdd')) iHdd = i;
      else if (c.includes('cdd')) iCdd = i;
      else if (c.includes('avg') || c.includes('temp') || c.includes('mean')) iTmp = i;
    });
  }

  const results = [];
  let skipped = 0;
  dataLines.forEach((line) => {
    const cells = line.split(/,|\t/).map((c) => c.trim().replace(/"/g, ''));
    if (cells.length < 3) {
      skipped++;
      return;
    }
    const moRaw = (cells[iMo] || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    let mo = parseInt(moRaw);
    if (isNaN(mo)) mo = MONTHS[moRaw] || MONTHS[moRaw.slice(0, 3)] || 0;
    if (!mo || mo < 1 || mo > 12) {
      skipped++;
      return;
    }
    const yr = parseInt(cells[iYr] || 0);
    if (yr < 1990 || yr > 2100) {
      skipped++;
      return;
    }
    const ym = yr + '-' + String(mo).padStart(2, '0');
    const hdd = parseFloat(cells[iHdd]) || 0;
    const cdd = parseFloat(cells[iCdd]) || 0;
    const avgTemp = iTmp < cells.length ? parseFloat(cells[iTmp]) || 0 : 0;
    results.push({ ym, hdd, cdd, avgTemp });
  });

  if (!results.length) {
    wddSetStatus('⚠️ No valid rows found. Expected columns: month, year, hdd, cdd, avg_temp.', 'var(--warn)');
    return;
  }

  // Merge into ZIP cache
  const b = getUDBldg(udSelProjId, udSelBldgId);
  const zip = b?.zip || '';
  const cache = zip ? wddLoadCache(zip).slice() : []; // a copy: DB.get returns the stored array itself, and the merge below must not change it
  const cachedYms = new Set(cache.map((r) => r.ym));
  let added = 0,
    updated = 0;
  results.forEach((r) => {
    if (cachedYms.has(r.ym)) {
      const idx = cache.findIndex((c) => c.ym === r.ym);
      if (idx >= 0) {
        cache[idx] = r;
        updated++;
      }
    } else {
      cache.push(r);
      cachedYms.add(r.ym);
      added++;
    }
  });
  cache.sort((a, b) => a.ym.localeCompare(b.ym));
  // Nothing is stored here: wddApplyParsed ("Save N Months") stores _wddParsed; Cancel (closeWddModal) drops it.
  _wddParsed = cache;
  const skipNote = skipped ? ' (' + skipped + ' rows skipped)' : '';
  wddSetStatus(
    '✓ Parsed ' + results.length + ' months — ' + added + ' new, ' + updated + ' updated' + skipNote + '.',
    'var(--em)',
  );
  wddShowPreview(cache);
}

function wddShowPreview(rows) {
  const tbl = document.getElementById('wddPreviewTbl');
  const preview = document.getElementById('wddPreview');
  const applyBtn = document.getElementById('wddApplyBtn');
  if (!rows || !rows.length) {
    preview.style.display = 'none';
    applyBtn.style.display = 'none';
    return;
  }
  tbl.innerHTML =
    '<thead><tr><th>Month</th><th>HDD (base ' + WX_DD_BASE_F + '°F)</th><th>CDD (base ' + WX_DD_BASE_F + '°F)</th><th>Average °F</th></tr></thead>' +
    '<tbody>' +
    rows
      .map(
        (r) => `
            <tr>
              <td class="mono">${fmtMon(r.ym + '-01')}</td>
              <td class="mono">${r.hdd != null ? r.hdd : '—'}</td>
              <td class="mono">${r.cdd != null ? r.cdd : '—'}</td>
              <td class="mono">${r.avgTemp ? r.avgTemp + '°' : '—'}</td>
            </tr>`,
      )
      .join('') +
    '</tbody>';
  preview.style.display = '';
  applyBtn.style.display = '';
  applyBtn.textContent = '✓ Save ' + rows.length + ' Months of Weather Data for ZIP';
}

function wddApplyParsed() {
  if (!_wddParsed.length) return;
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) return;
  const zip = b?.zip || '';
  // Save weather data to ZIP cache — getNormRows now reads from this cache directly
  if (zip) wddSaveCache(zip, _wddParsed);
  const monthCount = _wddParsed.length; // closeWddModal() empties _wddParsed
  closeWddModal();
  showToast('Weather data saved — ' + monthCount + ' months loaded for ZIP ' + zip + ' ✓');
  if (udActiveTab === 'norm') renderMeterWorkspace();
}
/* ══════════════════════════════════════════
         BASELINE TAB
      ══════════════════════════════════════════ */
// _udBaselinePillsHtml(pills): the ONE template for the Baseline stat pills. Every pill label and value is
// bill, meter or user text (units, excluded-bill labels), so both go through _escHtml.
function _udBaselinePillsHtml(pills) {
  return (
    '<div style="display:flex;flex-wrap:wrap;gap:6px;padding:8px 0">' +
    pills
      .map(
        (p) => `<div style="display:flex;flex-direction:column;background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:5px 10px;min-width:0${p.wrap ? ';max-width:100%' : ''}">
              <span style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;white-space:nowrap">${_escHtml(p.lbl)}</span>
              <span style="font-size:12px;font-weight:700;color:${p.color || 'var(--text)'};white-space:${p.wrap ? 'normal' : 'nowrap'}">${_escHtml(p.v)}</span>
            </div>`,
      )
      .join('') +
    '</div>'
  );
}

// _udBaselineRatePills(m): the Baseline stat pill rates. No rate math here: they are the values of the ONE owner
// (computeSeasonalBldgRates, computations/rates.js) for this meter. Commodities the owner does not price get none.
function _udBaselineRatePills(m) {
  const own = computeSeasonalBldgRates(udSelProjId, udSelBldgId, m.id);
  const sets = {
    Electric: { unit: 'kWh', all: own.kwhRate, summer: own.kwhSummer, winter: own.kwhWinter },
    Gas: { unit: 'Therm', all: own.thermRate },
    Propane: { unit: 'gal', all: own.gallonRate },
    Water: { unit: own.waterUnit, all: own.waterRate },
    Sewer: { unit: own.sewerUnit, all: own.sewerRate },
    Stormwater: { unit: own.stormwaterUnit, all: own.stormwaterRate },
  };
  const c = sets[m.commodity];
  if (!c) return { unit: '', all: null, summer: null, winter: null, kwSummer: null, kwWinter: null, excluded: '' };
  const pos = (v) => (v > 0 && c.unit ? v : null);
  return {
    unit: c.unit,
    all: pos(c.all),
    summer: pos(c.summer),
    winter: pos(c.winter),
    kwSummer: m.commodity === 'Electric' ? pos(own.kwSummer) : null,
    kwWinter: m.commodity === 'Electric' ? pos(own.kwWinter) : null,
    // The baseline bills the owner left out of these rates (a usage / charge mismatch): '2 bills excluded: Nov 2025, Dec 2025'.
    excluded: formatExcludedBillsLabel(own.excluded),
  };
}

// ── Frozen contract baseline: change notice, "Update baseline" and history (owners: computations/savings.js
// compareContractBaselineInputs, describeContractBaselineUpdate, updateContractBaseline; this is only the page) ──
let udBlHistoryOpen = false;

function _udBlFmt(v, digits) {
  return v == null || !isFinite(v) ? '-' : v.toLocaleString(undefined, { maximumFractionDigits: digits == null ? 0 : digits });
}

// The frozen record + changes of the open meter, or null (not a contracted meter / nothing stored).
function _udBlFreezeState(m, bills, incl, weatherByYm, projId) {
  const fz = typeof getContractFrozenBaseline === 'function' ? getContractFrozenBaseline(m) : null;
  if (!fz || !fz.history || !fz.history.length) return null;
  return { fz, diffs: compareContractBaselineInputs(m, bills, incl, weatherByYm, projId) };
}

function _udBlWhatChanged(diffs) {
  const t = diffs.map((d) => d.text);
  const uniq = t.filter((x, i) => t.indexOf(x) === i);
  return uniq.length > 6 ? uniq.slice(0, 6).join(', ') + ' and ' + (uniq.length - 6) + ' more' : uniq.join(', ');
}

// renderBaselineHistoryPanel(m, fz) - the Baseline history table (every version of the stored record, changes from the Original marked).
// ONE renderer: the Baseline tab (renderBaselineFreezeBar) and the Baseline calculation view (app/baseline-calc-view.js) both call it.
function renderBaselineHistoryPanel(m, fz) {
  const unit = getMeterDisplayUnit(m);
  const dateOf = (iso) => _escHtml(String(iso || '').slice(0, 10));
  const vers = fz.history;
  const cell = (v, mo) => contractBaselineMonthValues(v, mo, getProjectCostBasis(udSelProjId));
  const isElec = m.commodity === 'Electric';
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const th =
    'padding:6px 10px;text-align:right;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:var(--text2);background:var(--s1);border-right:1px solid var(--border);border-bottom:1px solid var(--border2)';
  const td = 'padding:5px 10px;text-align:right;border-right:1px solid var(--border);border-bottom:1px solid var(--border)';
  const colsPer = isElec ? 3 : 2;
  let head1 = '<th style="' + th + ';text-align:left" rowspan="2">Month</th>';
  let head2 = '';
  vers.forEach((v, i) => {
    head1 +=
      '<th style="' +
      th +
      ';text-align:center" colspan="' +
      colsPer +
      '" title="' +
      _escHtml(v.reason || '') +
      '">' +
      (i === 0 ? 'Original' : 'Version ' + (i + 1)) +
      '<br><span style="font-weight:400;text-transform:none">' +
      dateOf(v.frozenAt) +
      '</span></th>';
    head2 +=
      '<th style="' + th + '">' + unit + '</th>' + (isElec ? '<th style="' + th + '">kW</th>' : '') + '<th style="' + th + '">$</th>';
  });
  let body = '';
  for (let mo = 0; mo < 12; mo++) {
    const cells = vers.map((v) => cell(v, mo));
    if (cells.every((c) => c.use == null && c.kw == null && c.cost == null)) continue;
    body += '<tr><td style="' + td + ';text-align:left;color:var(--text2)">' + MON[mo] + '</td>';
    cells.forEach((c, i) => {
      const o = cells[0];
      const chg = (a, b, tol) => i > 0 && ((a == null) !== (b == null) || (a != null && Math.abs(a - b) > tol));
      const mark = (changed) => (changed ? ';background:var(--warn-dim);color:var(--warn);font-weight:700' : '');
      body += '<td style="' + td + mark(chg(o.use, c.use, 0.5)) + '">' + _udBlFmt(c.use) + '</td>';
      if (isElec) body += '<td style="' + td + mark(chg(o.kw, c.kw, 0.05)) + '">' + _udBlFmt(c.kw, 1) + '</td>';
      body += '<td style="' + td + mark(chg(o.cost, c.cost, 0.5)) + '">$' + _udBlFmt(c.cost) + '</td>';
    });
    body += '</tr>';
  }
  const reasons = vers
    .map(
      (v, i) =>
        '<div style="margin-top:4px"><strong>' +
        (i === 0 ? 'Original' : 'Version ' + (i + 1)) +
        '</strong> ' +
        _escHtml(String(v.frozenAt || '').slice(0, 10) + ' - ' + (v.reason || '')) +
        '</div>',
    )
    .join('');
  return (
    '<div id="blHistoryPanel" style="margin-bottom:12px">' +
    '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2);margin-bottom:6px">Baseline history - every version is kept; changes from the Original are marked</div>' +
    '<div class="ch-tbl-outer" style="overflow-x:auto"><table class="ch-tbl" style="border-collapse:separate;border-spacing:0;width:100%;font-size:12px"><thead><tr>' +
    head1 +
    '</tr><tr>' +
    head2 +
    '</tr></thead><tbody>' +
    body +
    '</tbody></table></div>' +
    '<div style="font-size:11px;color:var(--text3);margin-top:6px">' +
    reasons +
    '</div></div>'
  );

}

// HTML of the version line, the amber notice and the history table for the Baseline tab ('' for a meter with no frozen record).
function renderBaselineFreezeBar(m, bills, incl, weatherByYm) {
  const st = _udBlFreezeState(m, bills, incl, weatherByYm, udSelProjId);
  if (!st) return '';
  const { fz, diffs } = st;
  const dateOf = (iso) => _escHtml(String(iso || '').slice(0, 10));
  let html =
    '<div id="blFreezeBar" style="display:flex;align-items:center;gap:10px;margin-bottom:10px;padding:6px 10px;background:var(--s3);border:1px solid var(--border);border-radius:5px;font-size:11px;color:var(--text2);flex-wrap:wrap">' +
    '<span>🔒 Baseline frozen <strong>' +
    dateOf(fz.frozenAt) +
    '</strong> (version ' +
    fz.history.length +
    ')</span>' +
    '<button class="ud-incl-btn' +
    (udBlHistoryOpen ? ' sel' : '') +
    '" onclick="udToggleBaselineHistory()">Baseline history</button></div>';
  html += renderBaselineChangeNotice(diffs.length ? [{ b: getUDBldg(udSelProjId, udSelBldgId), m, fz, diffs }] : []);
  if (udBlHistoryOpen) html += renderBaselineHistoryPanel(m, fz);
  return html;
}

function udToggleBaselineHistory() {
  udBlHistoryOpen = !udBlHistoryOpen;
  renderMeterWorkspace();
}

// The meters of a contracted project (one building, or all when bldgId is null) whose baseline-year data changed after the freeze.
function _udBlChangedMeters(projId, bldgId) {
  const out = [];
  if (typeof projHasContract !== 'function' || !projHasContract(projId)) return out;
  getUDBldgs(projId).forEach((b) => {
    if (bldgId && b.id !== bldgId) return;
    const wx = getWeatherForBuilding(projId, b.id).byYm;
    (b.meters || []).forEach((m) => {
      const bills = (m.bills || []).slice().sort((x, y) => _parseISO(x.start) - _parseISO(y.start));
      const st = _udBlFreezeState(m, bills, m.inclusive !== false, wx, projId);
      if (st && st.diffs.length) out.push({ b, m, bills, incl: m.inclusive !== false, wx, fz: st.fz, diffs: st.diffs });
    });
  });
  return out;
}

// THE amber notice + "Update baseline" button, used by the meter Baseline tab (one item) and the Project Baseline panel (all items).
function renderBaselineChangeNotice(items) {
  if (!items.length) return '';
  const dateOf = (iso) => String(iso || '').slice(0, 10);
  const keys = items.map((it) => it.b.id + '|' + it.m.id).join(',');
  const what =
    items.length === 1
      ? _udBlWhatChanged(items[0].diffs)
      : _udBlWhatChanged([].concat(...items.map((it) => it.diffs))) + ' (' + items.length + ' meters)';
  const when = items.length === 1 ? ' on <strong>' + dateOf(items[0].fz.frozenAt) + '</strong>' : '';
  return (
    '<div id="blFreezeNotice" style="display:flex;align-items:center;gap:12px;margin:0 0 10px;padding:10px 12px;background:var(--warn-dim);border:1px solid var(--warn);border-radius:6px;font-size:12px;color:var(--text);flex-wrap:wrap">' +
    '<span style="flex:1;min-width:260px">The baseline-year data changed after the baseline was frozen' +
    when +
    ': ' +
    _escHtml(what) +
    '. The baseline still uses the frozen values.</span>' +
    '<button class="ud-incl-btn sel"' + (window.CH_AUTH ? CH_AUTH.ownerOnlyAttrs() : '') + ' onclick="udUpdateBaselines(\'' +
    keys +
    '\')">Update baseline' +
    (items.length > 1 ? ' (' + items.length + ' meters)' : '') +
    '</button></div>'
  );
}

// "Update baseline": warns, and only on Confirm saves a new version of each meter (updateContractBaseline). Cancel changes nothing.
async function udUpdateBaselines(keys) {
  if (window.CH_AUTH && !CH_AUTH.requireOwner('Replace a contract baseline')) return; // UR-D1: owners only (this replaces the frozen contract baseline)
  const wanted = String(keys).split(',');
  const items = _udBlChangedMeters(udSelProjId, null).filter((it) => wanted.includes(it.b.id + '|' + it.m.id));
  if (!items.length) return;
  const usd = (v) => (v < 0 ? '-$' : '$') + Math.abs(Math.round(v)).toLocaleString();
  const diff = (x, y, tol) => (x == null) !== (y == null) || (x != null && Math.abs(x - y) > tol);
  const sections = items.map((it) => {
    const what = _udBlWhatChanged(it.diffs);
    const unit = getMeterDisplayUnit(it.m);
    const upd = describeContractBaselineUpdate(it.m, it.bills, it.incl, it.wx, udSelProjId);
    const q = describeContractBaselineQuarters(it.m, it.bills, it.incl, it.wx, udSelProjId, it.b.id);
    it.what = what;
    it.presented = q.presented;
    const monthLines = upd.rows.map((r) => {
      const parts = [];
      if (diff(r.old.use, r.new.use, 0.5)) parts.push(_udBlFmt(r.old.use) + ' to ' + _udBlFmt(r.new.use) + ' ' + unit);
      if (it.m.commodity === 'Electric' && diff(r.old.kw, r.new.kw, 0.05))
        parts.push(_udBlFmt(r.old.kw, 1) + ' to ' + _udBlFmt(r.new.kw, 1) + ' kW');
      if (diff(r.old.cost, r.new.cost, 0.5)) parts.push('$' + _udBlFmt(r.old.cost) + ' to $' + _udBlFmt(r.new.cost));
      return '  ' + r.label + ': ' + parts.join(', ');
    });
    const qLines = q.changed.map((c) => '  ' + c.label + ': ' + usd(c.old) + ' now, ' + usd(c.new) + ' after the update');
    return (
      (it.b.name || 'Building') +
      ' ' +
      it.m.commodity +
      '\nWhat changed in the baseline-year data: ' +
      what +
      '.\nBaseline months that change (old to new):\n' +
      (monthLines.length ? monthLines.join('\n') : '  none') +
      (upd.regChanged ? '\nThe weather fit (slope and intercept) of this meter also changes.' : '') +
      '\nEffect on the savings of this meter, by quarter (not presented):\n' +
      (qLines.length ? qLines.join('\n') : '  none') +
      (q.presented.length ? '\nKeeps the presented figure (no change): ' + q.presented.join(', ') : '')
    );
  });
  const msg =
    'Update the baseline of ' +
    items.length +
    ' meter' +
    (items.length === 1 ? '' : 's') +
    '?\n\nThe baseline is frozen. It changes only if you confirm.\n\n' +
    sections.join('\n\n') +
    '\n\nThe frozen baseline stays in Baseline history as the Original. Cancel changes nothing.';
  const msgEl = document.getElementById('confirmModalMsg');
  const msgBox = msgEl ? msgEl.closest('.modal') : null;
  if (msgEl) msgEl.style.whiteSpace = 'pre-line';
  if (msgBox) msgBox.style.width = '640px';
  const ok = await confirmAsync(msg);
  if (msgEl) msgEl.style.whiteSpace = '';
  if (msgBox) msgBox.style.width = '';
  if (!ok) return;
  const who = (typeof currentUser !== 'undefined' && currentUser && (currentUser.name || currentUser.email)) || 'unknown user';
  let done = 0;
  items.forEach((it) => {
    if (updateContractBaseline(it.m, it.bills, it.incl, it.wx, who, it.what, udSelProjId)) {
      delete it.m._savingsCache;
      delete it.m._savingsCacheKey;
      done++;
    }
  });
  if (!done) {
    showToast('Baseline not updated', 'warn');
    return;
  }
  saveUtilityData();
  showToast('Baseline updated for ' + done + ' meter' + (done === 1 ? '' : 's') + '. The Original stays in Baseline history.');
  renderUDDetail();
}

function renderBaselinePane(pane, m, bills, incl) {
  if (bills.length < 3) {
    pane.innerHTML =
      '<div class="ud-empty"><div class="ud-empty-ico">📊</div><div>Add at least 3 months of bill data to set a baseline</div></div>';
    return;
  }
  const isElec = m.commodity === 'Electric';
  const unit = getMeterDisplayUnit(m);
  const { byYm: weatherByYm } = getWeatherForBuilding();
  const rows = getNormRows(m, bills, incl, weatherByYm, udSelProjId);
  const bl = m.baseline || null;

  const blMonths = bl && bl.months ? bl.months : [];
  const blRows = rows.filter((r) => blMonths.includes(r.ym));
  const hasBl = blRows.length >= 3;

  // Summary stats
  const b3 = getUDBldg(udSelProjId, udSelBldgId);
  const sqftBl = parseInt(b3?.sqft) || 0;
  const hasEUI_bl = m.commodity === 'Electric' && sqftBl > 0;
  const normBasis_bl = getProjectNormBasis(udSelProjId);
  let blStatsInner = '';
  if (hasBl) {
    const avg = blRows.reduce((s, r) => s + r.usagePerDay, 0) / blRows.length;
    const avgMo = blRows.reduce((s, r) => s + r.usage, 0) / blRows.length;
    const total = blRows.reduce((s, r) => s + r.usage, 0);
    const cost = blRows.reduce((s, r) => s + r.cost, 0);
    // Reg.BL and Avg CDD/HDD: the stored record when the meter has one (baselineStatPills, computations/savings.js)
    const { avgRegrBl, avgDd: avgHDD } = baselineStatPills(m, blRows, isElec);
    const blEUI = hasEUI_bl ? (computeKBtu(total / blRows.length, 0, 0) * 12) / sqftBl : null;

    // Rates: the owner's values for this meter (no rate math in the pill).
    const rp = _udBaselineRatePills(m);
    const summerRate = rp.summer;
    const winterRate = rp.winter;
    const avgRatePerUnit = rp.all;
    const summerKwRate = rp.kwSummer;
    const winterKwRate = rp.kwWinter;


    // Build compact pill strip
    const pills = [
      { v: blRows.length + (blRows.length === 1 ? ' month' : ' months'), lbl: 'Period' },
      { v: avgMo.toLocaleString(undefined, { maximumFractionDigits: 0 }) + ' ' + unit + ' per month', lbl: 'Average Use' },
      { v: avg.toFixed(1) + ' ' + unit + '/day', lbl: 'Average per Day' },
      avgRegrBl != null
        ? {
            v: avgRegrBl.toLocaleString(undefined, { maximumFractionDigits: 0 }) + ' ' + unit + ' per month',
            lbl: 'Normalized Baseline',
            color: 'var(--violet)',
          }
        : null,
      cost > 0 ? { v: '$' + cost.toLocaleString(undefined, { maximumFractionDigits: 0 }), lbl: 'Total Cost' } : null,
      avgHDD != null
        ? { v: avgHDD.toFixed(0) + (isElec ? ' CDD' : ' HDD'), lbl: 'Average ' + (isElec ? 'CDD' : 'HDD') }
        : null,
      blEUI != null ? { v: blEUI.toFixed(1) + ' kBtu/ft² per year', lbl: 'Site Energy Use Intensity' } : null,
      avgRatePerUnit != null
        ? { v: _udFmtRatePill(avgRatePerUnit) + '/' + rp.unit, lbl: 'Blended Rate', color: 'var(--em2)' }
        : null,
      // #96: Propane has no seasonal pricing — skip summer/winter rate pills
      summerRate != null && m.commodity !== 'Propane'
        ? { v: _udFmtRatePill(summerRate) + '/' + rp.unit, lbl: '☀️ Summer Rate', color: 'var(--warn)' }
        : null,
      winterRate != null && m.commodity !== 'Propane'
        ? { v: _udFmtRatePill(winterRate) + '/' + rp.unit, lbl: '❄️ Winter Rate', color: 'var(--em)' }
        : null,
      summerKwRate != null ? { v: _udFmtKwRatePill(summerKwRate) + '/kW', lbl: '☀️ Summer $/kW', color: 'var(--warn)' } : null,
      winterKwRate != null ? { v: _udFmtKwRatePill(winterKwRate) + '/kW', lbl: '❄️ Winter $/kW', color: 'var(--em)' } : null,
      rp.excluded ? { v: rp.excluded, lbl: 'Left out of the rates above', wrap: true } : null,
      // #101 / P0 35105124(a): Regression model type indicator. Uses the shared
      // getBaselineTrustState() classifier (built on isBaselineFrozen()) so this
      // pill can never disagree with the meter-chip badge or the building header
      // badge, and distinguishes WHY a baseline isn't frozen instead of a single
      // generic "Not frozen" message.
      (() => {
        const _blState = getBaselineTrustState(m);
        const _isFrozen = _blState === 'frozen';
        if (_blState === 'no-weather') {
          return {
            v: 'Not frozen',
            lbl: '⚠️ Saved without weather data — re-save after uploading weather',
            color: 'var(--warn)',
          };
        }
        if (_blState === 'inherited') {
          return {
            v: 'Not frozen',
            lbl: '🔗 Auto-inherited — not frozen; open Baseline and Save to freeze',
            color: 'var(--em2)',
          };
        }
        const _blReg = _isFrozen ? bl.reg : m._reg;
        if (!_blReg) return null;
        let _modelLabel, _modelColor;
        if (_blReg.dual) {
          _modelLabel = 'Dual (HDD+CDD)';
          _modelColor = 'var(--violet)';
        } else if (_blReg.cdd && _blReg.hdd) {
          _modelLabel = 'CDD + HDD';
          _modelColor = 'var(--violet)';
        } else if (_blReg.cdd) {
          _modelLabel = 'CDD only';
          _modelColor = 'var(--warn)';
        } else if (_blReg.hdd) {
          _modelLabel = 'HDD only';
          _modelColor = 'var(--em2)';
        } else {
          return null;
        }
        return { v: _modelLabel, lbl: _isFrozen ? '🔒 Frozen Model' : '⚡ Live Model', color: _modelColor };
      })(),
    ].filter(Boolean);

    blStatsInner =
      _udBaselinePillsHtml(pills);
  } else {
    // Fix the dead "no baseline" state: previously this whole block (blStatsInner)
    // stayed '' and the pill strip never rendered at all for a meter with no
    // usable baseline (bl missing, OR bl exists but <3 overlapping bill rows) —
    // the user saw blank space with no frozen/live indicator whatsoever. Show an
    // explicit one-pill indicator instead, reusing the same pill markup/colors.
    // P0 35105124(a): even in this "insufficient overlapping bill rows" branch,
    // still distinguish the three trust states rather than lumping every bl-truthy
    // case under one generic "Not frozen" message.
    const _blState2 = getBaselineTrustState(m);
    let _liveLbl, _liveColor;
    if (_blState2 === 'frozen') {
      _liveLbl = '🔒 Frozen — insufficient overlapping bill data to show stats';
      _liveColor = 'var(--violet)';
    } else if (_blState2 === 'no-weather') {
      _liveLbl = '⚠️ Saved without weather data — re-save after uploading weather';
      _liveColor = 'var(--warn)';
    } else if (_blState2 === 'inherited') {
      _liveLbl = '🔗 Auto-inherited — not frozen; open Baseline and Save to freeze';
      _liveColor = 'var(--em2)';
    } else {
      _liveLbl = '⚡ Live — recomputes on load / not frozen';
      _liveColor = 'var(--em2)';
    }
    blStatsInner =
      '<div style="display:flex;flex-wrap:wrap;gap:6px;padding:8px 0">' +
      '<div style="display:flex;flex-direction:column;background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:5px 10px;min-width:0">' +
      '<span style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;white-space:nowrap">Model</span>' +
      '<span style="font-size:12px;font-weight:700;color:' +
      _liveColor +
      ';white-space:nowrap">' +
      _liveLbl +
      '</span>' +
      '</div>' +
      '</div>';
  }

  // Month checkboxes
  const rowChecks = rows
    .map((r) => {
      const checked = blMonths.includes(r.ym);
      const hddNote =
        (isElec ? r.cdd : r.hdd) != null ? ' · ' + (isElec ? r.cdd : r.hdd) + (isElec ? ' CDD' : ' HDD') : '';
      const dispUsage = r.regrBaseline != null ? r.regrBaseline : r.usage;
      const dispPerDay = r.regrBaseline != null && r.normDays > 0 ? r.regrBaseline / r.normDays : r.usagePerDay;
      const normTag =
        r.regrBaseline != null ? ' <span style="font-size:9px;color:var(--violet)">(normalized)</span>' : '';
      return (
        '<label class="bl-period-row" style="cursor:pointer">' +
        '<input type="checkbox" value="' +
        r.ym +
        '" ' +
        (checked ? 'checked' : '') +
        ' onchange="updateBaselineRange(\'' +
        m.id +
        '\')" style="accent-color:var(--em);width:14px;height:14px;flex-shrink:0">' +
        '<div style="flex:1;min-width:0">' +
        '<div style="font-size:12px;font-weight:600;color:var(--text)">' +
        r.label +
        (r.estimated
          ? ' <span title="This month includes a computed kWh estimate — no real bill was on file for part of it. See the Bills tab for the assumption." style="font-size:9px;font-weight:700;text-transform:uppercase;background:var(--amber-dim,rgba(245,158,11,.15));color:var(--amber,#f59e0b);border:1px solid rgba(245,158,11,.35);border-radius:4px;padding:1px 5px;cursor:help">Estimated</span>'
          : '') +
        '</div>' +
        '<div style="font-size:11px;color:var(--text2)">' +
        dispUsage.toLocaleString(undefined, { maximumFractionDigits: 0 }) +
        ' ' +
        unit +
        normTag +
        ' · ' +
        dispPerDay.toFixed(1) +
        '/day' +
        hddNote +
        '</div>' +
        '</div>' +
        (checked
          ? '<span class="bl-badge" style="font-size:10px;background:var(--em-dim);color:var(--em);border:1px solid rgba(0,212,170,.2);border-radius:4px;padding:2px 7px">✓ Baseline</span>'
          : '') +
        '</label>'
      );
    })
    .join('');

  // Chart control bar
  const hasRegrBl = rows.some((r) => r.regrBaseline != null);
  const chartBtnLabel = udBlChartVis ? '📉 Hide Chart' : '📊 Show Chart';
  const blChartLabel =
    (udBlMetric === 'total' ? unit + '/Month — Baseline Highlighted' : unit + '/Day — Baseline Highlighted') +
    (udBlOverlay ? ' + Raw Bills' : '') +
    (hasRegrBl ? ' + Normalized Baseline' : '');
  const blControlBar =
    '<div style="display:flex;align-items:center;gap:8px;margin-bottom:12px;flex-wrap:wrap;border-bottom:1px solid var(--border);padding-bottom:10px">' +
    '<button class="ud-incl-btn" onclick="toggleBlChart()" style="background:var(--s3);border-color:var(--border2);color:var(--text2)">' +
    chartBtnLabel +
    '</button>' +
    '<div style="width:1px;height:20px;background:var(--border);margin:0 2px"></div>' +
    '<span style="font-size:11px;color:var(--text2)">Metric:</span>' +
    '<button class="ud-incl-btn' +
    (udBlMetric === 'total' ? ' sel' : '') +
    '" onclick="setBlMetric(\'total\')">' +
    unit +
    '/Month</button>' +
    '<button class="ud-incl-btn' +
    (udBlMetric === 'perday' ? ' sel' : '') +
    '" onclick="setBlMetric(\'perday\')">' +
    unit +
    '/Day</button>' +
    (udBlChartVis
      ? '<div style="width:1px;height:20px;background:var(--border);margin:0 2px"></div>' +
        '<span style="font-size:11px;color:var(--text2)">Overlay:</span>' +
        '<button class="ud-incl-btn' +
        (udBlOverlay ? ' sel' : '') +
        '" onclick="toggleBlOverlay()">📋 Raw Bills</button>'
      : '') +
    '</div>';

  // Chart section
  const chartSection = udBlChartVis
    ? '<div style="margin-bottom:14px">' +
      '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2);margin-bottom:8px">' +
      blChartLabel +
      '</div>' +
      '<div class="ma-chart-wrap"><canvas id="blChart"></canvas></div>' +
      '</div>'
    : '';

  // Normalization basis note
  const basisNote =
    '<div style="font-size:11px;color:var(--text3);margin-bottom:10px;padding:6px 10px;background:var(--s3);border-radius:5px;border:1px solid var(--border)">' +
    '📐 Period basis: <strong>' +
    (normBasis_bl === 'calendar' ? 'Calendar month days' : 'Actual bill days') +
    '</strong> — change in Normalized tab</div>';

  // ── kW demand chart (electric only, baseline months) ──
  const isElecBl = m.commodity === 'Electric';
  let kwChartSection = '';
  const kwByYm = {};
  const _blKwNormByYm = {};
  if (isElecBl && hasBl) {
    blRows.forEach((r) => {
      const bfr = bills.filter((b) => billMonth(b, bills) === r.ym);
      // Actual kW of the month = the one kW of a month (getMonthSavingsKw, rates.js); the second line is the Billed kW the bill prints
      const demKW = getMonthSavingsKw(bfr);
      const bilKW = getMonthBilledKwPrinted(bfr);
      if (demKW > 0 || bilKW > 0) kwByYm[r.ym] = { label: r.label, demKW, bilKW };
    });

    // ── CDD regression for normalized kW baseline line: the ONE kW fit (regression.js) ──
    Object.assign(_blKwNormByYm, computeKwCddRegression(blRows, blRows, bills, incl, getContractFrozenKw(m)));

    if (Object.keys(kwByYm).length) {
      kwChartSection =
        '<div style="margin-bottom:14px">' +
        '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2);margin-bottom:8px">kW Demand — Baseline Period</div>' +
        '<div class="ma-chart-wrap" style="height:220px"><canvas id="blKwChart" style="height:188px"></canvas></div>' +
        '</div>';
    }
  }

  // ── Baseline validation warnings ──
  let blWarnings = '';
  if (hasBl) {
    const warns = [];
    // 1. Check < 12 months
    if (blRows.length < 12) {
      warns.push(
        '⚠ Only ' +
          blRows.length +
          ' month' +
          (blRows.length !== 1 ? 's' : '') +
          ' selected. A minimum of 12 consecutive months is recommended for a reliable baseline.',
      );
    }
    // 2. Check for gaps (non-concurrent months)
    const sortedYms = blRows.map((r) => r.ym).sort();
    for (let gi = 1; gi < sortedYms.length; gi++) {
      const [py, pm] = sortedYms[gi - 1].split('-').map(Number);
      const [cy, cm] = sortedYms[gi].split('-').map(Number);
      const expected = pm === 12 ? py + 1 + '-01' : py + '-' + (pm + 1 < 10 ? '0' : '') + (pm + 1);
      if (sortedYms[gi] !== expected) {
        warns.push(
          '⚠ Gap detected between ' +
            sortedYms[gi - 1] +
            ' and ' +
            sortedYms[gi] +
            '. Baseline months should be consecutive for accurate regression analysis.',
        );
        break;
      }
    }
    if (warns.length) {
      blWarnings =
        '<div style="margin-bottom:10px">' +
        warns
          .map(
            (w) =>
              '<div style="font-size:12px;color:var(--amber);background:var(--amber-dim);border:1px solid rgba(245,158,11,.25);border-radius:6px;padding:8px 12px;margin-bottom:6px;font-weight:500">' +
              w +
              '</div>',
          )
          .join('') +
        '</div>';
    }
  }

  pane.innerHTML =
    // ── Control bar ──
    blControlBar +
    basisNote +
    renderBaselineFreezeBar(m, bills, incl, weatherByYm) +
    renderBaselineCalcEntry(udSelProjId, udSelBldgId, m.id) +
    // ── Baseline validation warnings ──
    blWarnings +
    // ── Compact stats strip ──
    '<div id="blStatsWrap" style="margin-bottom:10px">' +
    blStatsInner +
    '</div>' +
    // ── kWh Chart ──
    chartSection +
    // ── kW Demand Chart ──
    kwChartSection +
    // ── Period selector (collapsible) ──
    '<div style="border:1px solid var(--border);border-radius:8px;overflow:hidden;margin-top:6px">' +
    '<button onclick="toggleBlPeriodPanel()" id="blPeriodToggleBtn" style="' +
    'width:100%;display:flex;align-items:center;justify-content:space-between;' +
    'padding:9px 14px;background:var(--s3);border:none;cursor:pointer;' +
    'font-size:12px;font-weight:600;color:var(--text2);font-family:var(--font)">' +
    '<span>📅 Baseline Period — ' +
    (hasBl ? blRows.length + ' months selected' : 'No months selected') +
    '</span>' +
    '<span id="blPeriodArrow" style="font-size:11px;color:var(--text3)">▼ Expand</span>' +
    '</button>' +
    '<div id="blPeriodPanel" style="display:none;padding:12px 14px;border-top:1px solid var(--border)">' +
    '<div style="font-size:11px;color:var(--text3);margin-bottom:8px">Check months to include in baseline. Typical baseline is 12–36 months.</div>' +
    '<div id="blPeriodList" style="max-height:320px;overflow-y:auto;margin-bottom:10px">' +
    rowChecks +
    '</div>' +
    '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
    '<button class="btn btn-ghost btn-sm" onclick="blSelectAll(\'' +
    m.id +
    '\',true)">Select All</button>' +
    '<button class="btn btn-ghost btn-sm" onclick="blSelectAll(\'' +
    m.id +
    '\',false)">Clear</button>' +
    '<button id="blSaveBtn" class="btn btn-em btn-sm" style="margin-left:auto' +
    (hasBl ? '' : ';display:none') +
    '" onclick="saveBaseline(\'' +
    m.id +
    '\')">✅ Save' +
    (hasBl ? ' (' + blRows.length + ' months)' : '') +
    '</button>' +
    '<button class="btn btn-ghost btn-sm" style="' +
    (hasBl ? '' : 'display:none;') +
    'font-size:11px" onclick="saveBaselineToAllMeters(\'' +
    m.id +
    '\')" title="Apply this baseline period to all other meters in this building">📋 Apply to All Meters</button>' +
    '<button class="btn btn-ghost btn-sm" style="' +
    (hasBl ? '' : 'display:none;') +
    'font-size:11px;color:var(--accent)" onclick="saveBaselineToAllProjectMeters(\'' +
    m.id +
    '\')" title="Apply this baseline period to every meter across ALL buildings in this project">📋 Apply to All in Project</button>' +
    '</div>' +
    '</div>' +
    '</div>';

  // Attach baseline save button tooltip (deferred so DOM is ready)
  requestAnimationFrame(attachBaselineSaveTip);

  if (udBlChartVis) {
    requestAnimationFrame(() => {
      drawBlChart('blChart', blRows, unit, bills, incl, udBlOverlay, udBlMetric);
    });
  }
  // Draw kW demand chart if applicable
  if (isElecBl && hasBl && kwChartSection) {
    requestAnimationFrame(() => {
      const kwCanvas = document.getElementById('blKwChart');
      if (!kwCanvas) return;
      if (_maCharts['blKwChart']) {
        _maCharts['blKwChart'].destroy();
      }
      const kwEntries = blRows.map((r) => kwByYm[r.ym]).filter(Boolean);
      const kwLabels = kwEntries.map((e) => e.label);
      const hasBilKW = kwEntries.some((e) => e.bilKW > 0 && Math.abs(e.bilKW - e.demKW) > 0.5);
      const datasets = [];
      datasets.push({
        label: 'Actual kW',
        data: kwEntries.map((e) => +e.demKW.toFixed(1)),
        backgroundColor: 'rgba(100,180,255,0.75)',
        borderColor: 'rgba(100,180,255,1)',
        borderWidth: 1,
        borderRadius: 3,
      });
      if (hasBilKW) {
        datasets.push({
          label: 'Billed kW (as printed)',
          data: kwEntries.map((e) => +e.bilKW.toFixed(1)),
          backgroundColor: 'rgba(147,210,255,0.55)',
          borderColor: 'rgba(147,210,255,1)',
          borderWidth: 1,
          borderRadius: 3,
        });
      }
      const _hasBlNormKw = Object.keys(_blKwNormByYm).length > 0;
      if (_hasBlNormKw) {
        const kwEntriesYm = blRows.filter((r) => kwByYm[r.ym]).map((r) => r.ym);
        datasets.push({
          label: 'Normalized kW Baseline',
          type: 'line',
          data: kwEntriesYm.map((ym) => {
            const v = _blKwNormByYm[ym];
            return v != null ? +v.toFixed(1) : null;
          }),
          borderColor: 'rgba(139,92,246,0.9)',
          backgroundColor: 'transparent',
          pointBackgroundColor: 'rgba(139,92,246,1)',
          borderWidth: 2,
          borderDash: [5, 4],
          pointRadius: 3,
          tension: 0.3,
          order: 0,
        });
      }
      _maCharts['blKwChart'] = new Chart(kwCanvas, {
        type: 'bar',
        data: { labels: kwLabels, datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: {
              display: hasBilKW || _hasBlNormKw,
              position: 'top',
              labels: { color: SharedCharts.textColor(), font: { size: 11 }, boxWidth: 12, padding: 12 },
            },
            tooltip: {
              callbacks: {
                label: (ctx) =>
                  ' ' +
                  ctx.dataset.label +
                  ': ' +
                  ctx.parsed.y.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 }) +
                  ' kW',
              },
            },
          },
          scales: {
            x: {
              ticks: { color: SharedCharts.textColor(), font: { size: 11 } },
              grid: { color: 'rgba(255,255,255,0.10)' },
            },
            y: {
              beginAtZero: true,
              ticks: { color: SharedCharts.textColor(), font: { size: 10 } },
              grid: { color: 'rgba(255,255,255,0.12)' },
              title: { display: true, text: 'kW', color: SharedCharts.textColor(), font: { size: 11 } },
            },
          },
        },
      });
    });
  }
}

function toggleBlPeriodPanel() {
  const panel = document.getElementById('blPeriodPanel');
  const arrow = document.getElementById('blPeriodArrow');
  if (!panel) return;
  const open = panel.style.display === 'none';
  panel.style.display = open ? '' : 'none';
  if (arrow) arrow.textContent = open ? '▲ Collapse' : '▼ Expand';
}

function updateBaselineRange(mid) {
  const checked = [...document.querySelectorAll('#blPeriodList input[type=checkbox]:checked')]
    .map((c) => c.value)
    .sort();
  if (checked.length < 1) return;
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) return;
  const m = b.meters.find((m) => m.id === mid);
  if (!m) return;
  if (_contractMonthsLocked(m, udSelProjId, checked)) {
    showToast(CONTRACT_MONTHS_LOCKED_MSG, 'warn');
    renderMeterWorkspace(); // the check boxes show the stored months again
    return;
  }
  m.baseline = { ...(m.baseline || {}), start: checked[0], end: checked[checked.length - 1], months: checked };
  saveUtilityData();
  // Update stats + chart in-place without re-rendering the checkbox list (preserves scroll)
  refreshBaselineStats(mid);
}

function refreshBaselineStats(mid) {
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) return;
  const m = b.meters.find((m) => m.id === mid);
  if (!m) return;
  const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
  const incl = m.inclusive !== false;
  const isElec = m.commodity === 'Electric';
  const unit = getMeterDisplayUnit(m);
  const { byYm: weatherByYm } = getWeatherForBuilding();
  const rows = getNormRows(m, bills, incl, weatherByYm, udSelProjId);
  const bl = m.baseline;
  const blRows = bl && bl.months ? rows.filter((r) => bl.months.includes(r.ym)) : [];
  const hasBl = blRows.length >= 3;

  // Update label badges on checkboxes
  document.querySelectorAll('#blPeriodList .bl-period-row').forEach((label) => {
    const cb = label.querySelector('input[type=checkbox]');
    let badge = label.querySelector('.bl-badge');
    if (cb.checked) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'bl-badge';
        badge.style.cssText =
          'font-size:10px;background:var(--em-dim);color:var(--em);border:1px solid rgba(0,212,170,.2);border-radius:4px;padding:2px 7px';
        label.appendChild(badge);
      }
      badge.textContent = '✓ Baseline';
    } else {
      if (badge) badge.remove();
    }
  });

  // Update stats
  const b4 = getUDBldg(udSelProjId, udSelBldgId);
  const sqftR = parseInt(b4?.sqft) || 0;
  const hasEUI_r = m.commodity === 'Electric' && sqftR > 0;
  const statsEl = document.getElementById('blStatsWrap');
  const blMonths2 = bl && bl.months ? bl.months : [];
  if (statsEl && hasBl) {
    const avg = blRows.reduce((s, r) => s + r.usagePerDay, 0) / blRows.length;
    const avgMo = blRows.reduce((s, r) => s + r.usage, 0) / blRows.length;
    const total = blRows.reduce((s, r) => s + r.usage, 0);
    const cost = blRows.reduce((s, r) => s + r.cost, 0);
    const { avgRegrBl, avgDd: avgHDD } = baselineStatPills(m, blRows, isElec);
    const blEUI = hasEUI_r ? (computeKBtu(total / blRows.length, 0, 0) * 12) / sqftR : null;

    // Rates: the owner's values for this meter (no rate math in the pill).
    const rp2 = _udBaselineRatePills(m);
    const summerRate = rp2.summer;
    const winterRate = rp2.winter;
    const avgRatePerUnit = rp2.all;
    const summerKwRate = rp2.kwSummer;
    const winterKwRate = rp2.kwWinter;
    const unit2 = getMeterDisplayUnit(m);

    const pills = [
      { v: blRows.length + (blRows.length === 1 ? ' month' : ' months'), lbl: 'Period' },
      { v: avgMo.toLocaleString(undefined, { maximumFractionDigits: 0 }) + ' ' + unit2 + ' per month', lbl: 'Average Use' },
      { v: avg.toFixed(1) + ' ' + unit2 + '/day', lbl: 'Average per Day' },
      avgRegrBl != null
        ? {
            v: avgRegrBl.toLocaleString(undefined, { maximumFractionDigits: 0 }) + ' ' + unit2 + ' per month',
            lbl: 'Normalized Baseline',
            color: 'var(--violet)',
          }
        : null,
      cost > 0 ? { v: '$' + cost.toLocaleString(undefined, { maximumFractionDigits: 0 }), lbl: 'Total Cost' } : null,
      avgHDD != null
        ? { v: avgHDD.toFixed(0) + (isElec ? ' CDD' : ' HDD'), lbl: 'Average ' + (isElec ? 'CDD' : 'HDD') }
        : null,
      blEUI != null ? { v: blEUI.toFixed(1) + ' kBtu/ft² per year', lbl: 'Site Energy Use Intensity' } : null,
      avgRatePerUnit != null
        ? { v: _udFmtRatePill(avgRatePerUnit) + '/' + rp2.unit, lbl: 'Blended Rate', color: 'var(--em2)' }
        : null,
      // #96: Propane has no seasonal pricing — skip summer/winter rate pills
      summerRate != null && m.commodity !== 'Propane'
        ? { v: _udFmtRatePill(summerRate) + '/' + rp2.unit, lbl: '☀️ Summer Rate', color: 'var(--warn)' }
        : null,
      winterRate != null && m.commodity !== 'Propane'
        ? { v: _udFmtRatePill(winterRate) + '/' + rp2.unit, lbl: '❄️ Winter Rate', color: 'var(--em)' }
        : null,
      summerKwRate != null ? { v: _udFmtKwRatePill(summerKwRate) + '/kW', lbl: '☀️ Summer $/kW', color: 'var(--warn)' } : null,
      winterKwRate != null ? { v: _udFmtKwRatePill(winterKwRate) + '/kW', lbl: '❄️ Winter $/kW', color: 'var(--em)' } : null,
      rp2.excluded ? { v: rp2.excluded, lbl: 'Left out of the rates above', wrap: true } : null,
    ].filter(Boolean);

    statsEl.innerHTML =
      _udBaselinePillsHtml(pills);
  }

  // Redraw chart with current metric/overlay state
  if (udBlChartVis) {
    requestAnimationFrame(() => {
      drawBlChart('blChart', blRows, unit, bills, incl, udBlOverlay, udBlMetric);
    });
  }

  // Update save button and period toggle label
  const saveBtn = document.getElementById('blSaveBtn');
  if (saveBtn) {
    if (hasBl) {
      saveBtn.style.display = '';
      saveBtn.textContent = '✅ Save (' + (bl.months || []).length + ' months)';
    } else saveBtn.style.display = 'none';
  }
  const toggleBtn = document.getElementById('blPeriodToggleBtn');
  if (toggleBtn) {
    const spanEl = toggleBtn.querySelector('span:first-child');
    if (spanEl)
      spanEl.textContent =
        '📅 Baseline Period — ' + (hasBl ? blRows.length + ' months selected' : 'No months selected');
  }
}

function blSelectAll(mid, sel) {
  document.querySelectorAll('#blPeriodList input[type=checkbox]').forEach((cb) => (cb.checked = sel));
  updateBaselineRange(mid);
}

// Shared writer for every baseline-freeze call site (saveBaseline,
// saveBaselineToAllMeters, saveBaselineToAllProjectMeters). Freezing a
// baseline recomputes start/end/months/reg but must never discard any other
// user-entered baseline field -- most importantly manual `overrides` (read by
// getNormRows(), computations/normalization.js:620-623, which takes
// precedence over any reg, frozen or not) and Site G Propane-style
// `costSavOverrides` (read by savings.js). A bare `m.baseline = {start,end,
// months,reg}` silently wiped both keys on re-save -- this was P1 bug
// cc5a30f6, and it is what destroyed Matt's certified Client A baselines on
// HS Electric and CG Propane between the 2026-06-05 and 2026-06-22 backups.
// Spreading the existing object first keeps every key that isn't one of the
// four explicitly being recomputed here.
function _freezeBaselineFields(m, start, end, months, reg) {
  if (_contractMonthsLocked(m, udSelProjId, months)) return false;
  m.baseline = { ...(m.baseline || {}), start, end, months, reg };
  return true;
}

// _contractMonthsLocked(m, projId, months) - true when the meter belongs to a contracted project, has a stored contract baseline
// (m.baseline.contractFrozen) and `months` differs from its stored months. Such a change would make getContractFrozenBaseline
// (computations/normalization.js) return null, and the next savings read (freezeContractBaseline) would write a new first version
// and drop the stored record and its history without a confirm. The contract baseline never changes without the owner's approval,
// so the month list of a frozen contract meter cannot change here.
function _contractMonthsLocked(m, projId, months) {
  const fz = m && m.baseline && m.baseline.contractFrozen;
  if (!fz || !Array.isArray(fz.months) || !Array.isArray(months)) return false;
  if (typeof projHasContract !== 'function' || !projHasContract(projId)) return false;
  return fz.months.slice().sort().join() !== months.slice().sort().join();
}
const CONTRACT_MONTHS_LOCKED_MSG = 'This contract baseline is frozen. Its months cannot change.';

function saveBaseline(mid) {
  const checked = [...document.querySelectorAll('#blPeriodList input[type=checkbox]:checked')]
    .map((c) => c.value)
    .sort();
  if (checked.length < 3) {
    showToast('Select at least 3 months');
    return;
  }
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) return;
  const m = b.meters.find((m) => m.id === mid);
  if (!m) return;

  // Compute frozen regression from baseline-period rows ONLY and store it
  // This prevents post-baseline bills from ever changing the baseline model
  const { byYm: weatherByYm, zip: _blZip } = getWeatherForBuilding();
  const allRows = getNormRows(
    m,
    (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start)),
    m.inclusive !== false,
    weatherByYm,
    udSelProjId,
  );
  const blOnlyRows = allRows.filter((r) => checked.includes(r.ym));
  const frozenReg = computeMeterRegression(blOnlyRows);

  if (!_freezeBaselineFields(m, checked[0], checked[checked.length - 1], checked, frozenReg)) {
    showToast(CONTRACT_MONTHS_LOCKED_MSG, 'warn');
    return;
  }
  saveUtilityData();
  const _blInherited = _inheritBaselinesForProject(udSelProjId);
  // P0 35105124(b): computeMeterRegression() can legitimately return a real
  // {hdd,cdd,dual} object with every sub-field null when no weather data was
  // available for this row set at save time (weatherByYm null — building/
  // project has no ZIP set, or that ZIP has no weather cache uploaded yet; see
  // getWeatherForBuilding() ~:3591). The save above still happens — this never
  // blocks the user — but the plain "Baseline saved ✓" success toast would be
  // misleading in that case, since isBaselineFrozen() will immediately report
  // this meter as NOT frozen right after. Reuses the same canonical
  // isBaselineFrozen() check the badges use so this warning can never disagree
  // with what the badge shows a moment later.
  if (!isBaselineFrozen(m)) {
    showToast(
      'Baseline saved WITHOUT weather regression — badge will show Not Frozen. ' +
        (_blZip ? 'Upload weather data for ZIP ' + _blZip : 'Set the building ZIP and upload weather data') +
        ' and re-save to freeze.',
      'warn',
    );
  } else {
    showToast(
      'Baseline saved — ' +
        checked.length +
        ' months' +
        (_blInherited ? ' · ' + _blInherited + ' other meter' + (_blInherited !== 1 ? 's' : '') + ' inherited' : '') +
        ' ✓',
    );
  }
}

function saveBaselineToAllMeters(sourceMid) {
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) return;
  const srcMeter = b.meters.find((m) => m.id === sourceMid);
  if (!srcMeter || !srcMeter.baseline || !srcMeter.baseline.months || srcMeter.baseline.months.length < 3) {
    showToast('Save a baseline on this meter first');
    return;
  }
  const blMonths = srcMeter.baseline.months;
  const otherMeters = b.meters.filter((m) => m.id !== sourceMid && (m.bills || []).length > 0);
  if (!otherMeters.length) {
    showToast('No other meters with bills in this building');
    return;
  }
  const { byYm: weatherByYm } = getWeatherForBuilding();
  let count = 0;
  otherMeters.forEach((m) => {
    const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
    const allRows = getNormRows(m, bills, m.inclusive !== false, weatherByYm, udSelProjId);
    const validMonths = blMonths.filter((ym) => allRows.some((r) => r.ym === ym));
    if (validMonths.length < 3) return;
    const blOnlyRows = allRows.filter((r) => validMonths.includes(r.ym));
    const frozenReg = computeMeterRegression(blOnlyRows);
    if (_freezeBaselineFields(m, validMonths[0], validMonths[validMonths.length - 1], validMonths, frozenReg)) count++;
  });
  if (count === 0) {
    showToast('No other meters had enough matching months (need 3+) or their contract baseline is frozen');
    return;
  }
  saveUtilityData();
  showToast('Baseline applied to ' + count + ' other meter' + (count !== 1 ? 's' : '') + ' ✓');
}

function saveBaselineToAllProjectMeters(sourceMid) {
  const srcBldg = getUDBldg(udSelProjId, udSelBldgId);
  if (!srcBldg) return;
  const srcMeter = srcBldg.meters.find((m) => m.id === sourceMid);
  if (!srcMeter || !srcMeter.baseline || !srcMeter.baseline.months || srcMeter.baseline.months.length < 3) {
    showToast('Save a baseline on this meter first');
    return;
  }
  const blMonths = srcMeter.baseline.months;
  const allBldgs = getUDBldgs(udSelProjId);
  if (!allBldgs || !allBldgs.length) {
    showToast('No buildings in this project');
    return;
  }
  let count = 0;
  let skipped = 0;
  allBldgs.forEach((b) => {
    // Get weather data for this building's ZIP
    const zip = b.zip || '';
    let weatherByYm = null;
    if (zip) {
      const cache = wddLoadCache(zip);
      if (cache.length) {
        weatherByYm = {};
        cache.forEach((r) => {
          weatherByYm[r.ym] = r;
        });
      }
    }
    (b.meters || []).forEach((m) => {
      if (m.id === sourceMid) return; // skip source meter
      const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
      if (!bills.length) {
        // No bills — still set baseline months so it's ready when data arrives
        if (_freezeBaselineFields(m, blMonths[0], blMonths[blMonths.length - 1], blMonths.slice(), null)) count++;
        return;
      }
      const allRows = getNormRows(m, bills, m.inclusive !== false, weatherByYm, udSelProjId);
      const validMonths = blMonths.filter((ym) => allRows.some((r) => r.ym === ym));
      if (validMonths.length < 3) {
        // Not enough matching bill data — still set the baseline months
        if (_freezeBaselineFields(m, blMonths[0], blMonths[blMonths.length - 1], blMonths.slice(), null)) {
          count++;
          skipped++;
        }
        return;
      }
      const blOnlyRows = allRows.filter((r) => validMonths.includes(r.ym));
      const frozenReg = computeMeterRegression(blOnlyRows);
      if (_freezeBaselineFields(m, validMonths[0], validMonths[validMonths.length - 1], validMonths, frozenReg)) count++;
    });
  });
  if (count === 0) {
    showToast('No other meters found in this project');
    return;
  }
  saveUtilityData();
  let msg = 'Baseline applied to ' + count + ' meter' + (count !== 1 ? 's' : '') + ' across all buildings ✓';
  if (skipped > 0) {
    msg += ' (' + skipped + ' without enough bill data)';
  }
  showToast(msg);
}

function drawBlChart(canvasId, rows, unit, bills, incl, showOverlay, metric) {
  metric = metric || 'total';
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  if (_maCharts[canvasId]) {
    _maCharts[canvasId].destroy();
  }
  const isElec = unit === 'kWh';
  const isGasU = unit === 'Therms';
  const isPropaneBl = unit === 'Gallons';
  const isTotal = metric === 'total';
  const yLabel = isTotal ? unit + '/Month' : unit + '/Day';
  const MON_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // ── Month-average if >12 baseline months selected ──
  // Group by calendar month (0-11), average regrBaseline/usage/normDays across years
  let chartRows;
  if (rows.length > 12) {
    const byMo = {}; // 0-11
    rows.forEach((r) => {
      const mo = parseInt(r.ym.split('-')[1]) - 1;
      if (!byMo[mo]) byMo[mo] = { regrVals: [], usageVals: [], normDaysVals: [], costs: [], label: MON_SHORT[mo], mo };
      if (r.regrBaseline != null) byMo[mo].regrVals.push(r.regrBaseline);
      byMo[mo].usageVals.push(r.usage);
      byMo[mo].normDaysVals.push(r.normDays || 30);
      byMo[mo].costs.push(r.cost || 0);
    });
    const avg = (arr) => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null);
    chartRows = Object.values(byMo)
      .sort((a, b) => a.mo - b.mo)
      .map((g) => ({
        label: g.label,
        ym: null, // averaged — no single ym
        regrBaseline: g.regrVals.length ? avg(g.regrVals) : null,
        usage: avg(g.usageVals) || 0,
        normDays: avg(g.normDaysVals) || 30,
        cost: avg(g.costs) || 0,
        isBaseline: true,
      }));
  } else {
    chartRows = rows;
  }

  const labels = chartRows.map((r) => r.label);
  const barColor = 'rgba(0,212,170,0.85)';
  const barBorder = 'rgba(0,212,170,1)';
  const hasRegr = chartRows.some((r) => r.regrBaseline != null);

  // Bars = Normalized Baseline (regrBaseline); fallback to prorated usage if no model yet
  const barData = chartRows.map((r) => {
    if (hasRegr) {
      if (r.regrBaseline == null) return null;
      return isTotal ? +r.regrBaseline.toFixed(0) : +(r.regrBaseline / (r.normDays || 30)).toFixed(2);
    }
    return isTotal ? +r.usage.toFixed(0) : +(r.usage / (r.normDays || 30)).toFixed(2);
  });
  const barLabel = hasRegr ? 'Normalized Baseline' : yLabel + ' (Prorated)';

  const datasets = [
    {
      label: barLabel,
      data: barData,
      backgroundColor: barColor,
      borderColor: barBorder,
      borderWidth: 1,
      borderRadius: 3,
      order: 2,
    },
  ];

  // Raw bill overlay (amber) — always shown on Baseline chart
  if (bills && bills.length) {
    const billByYm = {};
    bills.forEach((b) => {
      if (!b.start || !b.end) return;
      const ym = billMonth(b, bills);
      const usage = isElec
        ? parseBillNumberOrZero(b.kwh) || 0
        : isGasU
          ? resolveGasUsageTherms(b)
          : isPropaneBl
            ? parseBillNumberOrZero(b.gallonsDelivered) || parseBillNumberOrZero(b.kwh) || 0
            : parseBillNumberOrZero(b.usage) || 0;
      const days = Math.max(1, parseInt(calcDays(b.start, b.end, incl)) || 1);
      if (!billByYm[ym] || usage > 0) billByYm[ym] = { usage, days, perDay: +(usage / days).toFixed(2) };
    });

    let rawData;
    if (rows.length > 12) {
      // Average raw bills by calendar month to match averaged bars
      const rawByMo = {};
      Object.entries(billByYm).forEach(([ym, bd]) => {
        const mo = parseInt(ym.split('-')[1]) - 1;
        if (!rawByMo[mo]) rawByMo[mo] = [];
        rawByMo[mo].push(isTotal ? +bd.usage.toFixed(0) : bd.perDay);
      });
      const avgMo = (arr) => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null);
      rawData = chartRows.map((r) => {
        const mo = MON_SHORT.indexOf(r.label);
        return rawByMo[mo] ? avgMo(rawByMo[mo]) : null;
      });
    } else {
      rawData = chartRows.map((r) => {
        const bd = billByYm[r.ym];
        return bd ? (isTotal ? +bd.usage.toFixed(0) : bd.perDay) : null;
      });
    }

    datasets.push({
      label: unit + '/Month (Raw Bills)',
      data: rawData,
      type: 'line',
      borderColor: 'rgba(245,158,11,0.85)',
      backgroundColor: 'rgba(245,158,11,0.12)',
      borderWidth: 2,
      pointRadius: 3,
      pointBackgroundColor: 'rgba(245,158,11,1)',
      tension: 0.3,
      fill: false,
      order: 1,
    });
  }

  _maCharts[canvasId] = new Chart(canvas, {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: {
          display: true,
          labels: { color: SharedCharts.textColor(), font: { size: 10 }, boxWidth: 12, padding: 10 },
        },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const v = ctx.parsed.y;
              return v != null
                ? ctx.dataset.label +
                    ': ' +
                    (isTotal ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : v.toFixed(2)) +
                    ' ' +
                    yLabel
                : '—';
            },
          },
        },
      },
      scales: {
        x: { ticks: { font: { size: 10 }, maxRotation: 45 }, grid: { color: 'rgba(255,255,255,0.10)' } },
        y: {
          ticks: { font: { size: 10 } },
          grid: { color: 'rgba(255,255,255,0.06)' },
          title: { display: true, text: yLabel, font: { size: 10 } },
        },
      },
    },
  });
}

/* ══════════════════════════════════════════
         PERFORMANCE TAB
      ══════════════════════════════════════════ */
/* ══════════════════════════════════════════
         BUILDING BASELINE DATA — spreadsheet-style report matching Excel layout
      ══════════════════════════════════════════ */
function renderBuildingStatsPane(pane, b) {
  if (!b) {
    pane.innerHTML = '<div class="ud-empty">No building selected</div>';
    return;
  }

  // The meters of the table: every shown meter of the building, except the ones marked "Not in baseline" (the rule of the project
  // Baseline panel). When every meter is marked, the table shows them all and says so.
  const shownMeters = (b.meters || []).filter((m) => isShownCommodity(udSelProjId, m.commodity));
  const inBaseline = shownMeters.filter((m) => !isBaselineExcluded(udSelProjId, m.id));
  const meters = inBaseline.length ? inBaseline : shownMeters;
  const withBills = shownMeters.filter((m) => (m.bills || []).length);
  const leftOut = withBills.filter((m) => !meters.includes(m));
  const noColumn = withBills.filter((m) => meters.includes(m) && !['Electric', 'Gas', 'Water', 'Propane'].includes(m.commodity)); // sewer and others
  const { byYm: weatherByYm } = getWeatherForBuilding(udSelProjId, b.id); // the building weather, the same rows every reader gets
  const sqft = parseInt(b.sqft) || 0;
  const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const costBasis = getProjectCostBasis(udSelProjId);
  const noOwnMonths = []; // the meters with bills and no baseline months
  const noBillMonth = []; // the meters whose bills cover several months each (an annual bill): use, but no cost of one month

  // One fuel of the building: its meters, the rows of their baseline months, and the baseline (use, kW, cost) of all of them added by
  // calendar month (getMeterBaselineMap and sumMeterMonthMaps, computations/normalization.js).
  function fuelMonths(commodity, mapKey) {
    const list = meters.filter((m) => m.commodity === commodity);
    const rows = [];
    const maps = list.map((m) => {
      const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
      const incl = m.inclusive !== false;
      const allRows = bills.length ? getNormRows(m, bills, incl, weatherByYm, udSelProjId) : [];
      const blMonths = (m.baseline && m.baseline.months) || [];
      let meterRows = allRows.filter((r) => blMonths.includes(r.ym));
      if (meterRows.length < 3 && allRows.length) {
        // No baseline of its own yet: the last 12 months. Not the filled-in months of a delivery fuel (zeroFill).
        meterRows = allRows.filter((r) => !r.zeroFill).slice(-12);
        noOwnMonths.push(m);
      }
      rows.push(...meterRows);
      if (!meterRows.length) return {};
      const map = getMeterBaselineMap(m, buildMoMap(m, meterRows, bills, incl), costBasis);
      const shownYms = new Set(meterRows.map((r) => r.ym));
      const reaching = bills.filter((x) => x.start && x.end && Object.keys(_nmMonthDays(x.start, x.end) || {}).some((ym) => shownYms.has(ym)));
      if (reaching.length && reaching.every((x) => calcDays(x.start, x.end, incl) > LONG_BILL_DAYS)) {
        // buildMoMap puts a whole bill in ONE month, so the cost of an annual bill is in no month or in the wrong one: leave it out and say so
        noBillMonth.push(m);
        Object.values(map[mapKey] || {}).forEach((month) => Object.assign(month, { kwCost: 0, facKWCost: 0, energyCost: 0, totalCost: 0, cost: 0 }));
      }
      return map;
    });
    rows.sort((a, c) => (a.ym < c.ym ? -1 : a.ym > c.ym ? 1 : 0));
    // hasCost = false: no meter of this fuel has a cost for a month. The table then shows a dash, never $0.00.
    return { list, rows, byMo: sumMeterMonthMaps(maps, mapKey), hasCost: list.some((m) => !noBillMonth.includes(m)) };
  }
  const elec = fuelMonths('Electric', 'elecByMo');
  const gas = fuelMonths('Gas', 'gasByMo');
  const water = fuelMonths('Water', 'waterByMo');
  const propane = fuelMonths('Propane', 'propaneByMo');
  const hasElec = elec.list.length > 0, hasGas = gas.list.length > 0, hasWater = water.list.length > 0, hasPropane = propane.list.length > 0;
  const elecByMo = elec.byMo, gasByMo = gas.byMo, waterByMo = water.byMo, propaneByMo = propane.byMo;
  const providersOf = (fuel) => _escHtml([...new Set(fuel.list.map((m) => m.provider || m.name || '—'))].join(', ')) + (fuel.list.length > 1 ? ' (' + fuel.list.length + ' meters)' : '');
  const meterNames = (list) => list.map((m) => { const name = m.name || m.account || m.meter || ''; return name.includes(m.commodity) ? name : (m.commodity + ' ' + name).trim(); }).join(', ');
  const inTable = withBills.filter((m) => meters.includes(m));
  const isAll = (list) => list.length > 1 && inTable.every((m) => list.includes(m) || noColumn.includes(m));
  const nameOrCount = (list) => (list.length > 4 ? list.length + ' meters' : meterNames(list));
  const meterNote = [
    inBaseline.length ? '' : 'No meter of this building is in the savings baseline. The table shows all its meters.',
    leftOut.length ? 'Not in the baseline, not in this table: ' + meterNames(leftOut) + '.' : '',
    noOwnMonths.length ? (isAll(noOwnMonths) ? 'No meter has baseline months' : 'No baseline months are set for ' + nameOrCount(noOwnMonths)) + ': the table shows the last 12 months.' : '',
    noBillMonth.length ? 'One bill covers several months for ' + (isAll(noBillMonth) ? 'each meter' : nameOrCount(noBillMonth)) + ': the table shows the use of each month, but no cost.' : '',
    noColumn.length ? 'No column in this table: ' + meterNames(noColumn) + '.' : '',
  ].filter(Boolean).join(' ');

  // ── All 12 months present in baseline (use sorted unique months across all commodities) ──
  const allMoKeys = Array.from(
    new Set([
      ...Object.keys(elecByMo),
      ...Object.keys(gasByMo),
      ...Object.keys(waterByMo),
      ...Object.keys(propaneByMo),
    ]),
  )
    .map(Number)
    .sort((a, c) => a - c);
  const moList = allMoKeys.length ? allMoKeys : Array.from({ length: 12 }, (_, i) => i);

  // ── Totals ──
  const totE = moList.reduce(
    (s, mo) => ({
      kwh: s.kwh + (elecByMo[mo]?.kwh || 0),
      demandKW: s.demandKW + (elecByMo[mo]?.demandKW || 0),
      billedKW: s.billedKW + (elecByMo[mo]?.billedKW || 0),
      facKW: s.facKW + (elecByMo[mo]?.facKW || 0),
      kwCost: s.kwCost + (elecByMo[mo]?.kwCost || 0),
      facKWCost: s.facKWCost + (elecByMo[mo]?.facKWCost || 0),
      energyCost: s.energyCost + (elecByMo[mo]?.energyCost || 0),
      totalCost: s.totalCost + (elecByMo[mo]?.totalCost || 0),
    }),
    { kwh: 0, demandKW: 0, billedKW: 0, facKW: 0, kwCost: 0, facKWCost: 0, energyCost: 0, totalCost: 0 },
  );
  totE.avgDemandKW = moList.length ? totE.demandKW / moList.length : 0;
  totE.avgBilledKW = moList.length ? totE.billedKW / moList.length : 0;
  totE.avgFacKW = moList.length ? totE.facKW / moList.length : 0;
  totE.totalKWCost = totE.kwCost + totE.facKWCost;
  totE.costPerKwh = totE.kwh > 0 ? totE.energyCost / totE.kwh : 0;
  // Cost/BilledKW and Cost/FacKW totals = avg of months with positive values
  const _bilKWMos = moList.filter(
    (mo) => elecByMo[mo] && (elecByMo[mo].billedKW || 0) > 0 && (elecByMo[mo].kwCost || 0) > 0,
  );
  const _facKWMos = moList.filter(
    (mo) => elecByMo[mo] && (elecByMo[mo].facKW || 0) > 0 && (elecByMo[mo].facKWCost || 0) > 0,
  );
  const _totKWMos = moList.filter(
    (mo) =>
      elecByMo[mo] &&
      (elecByMo[mo].billedKW || 0) > 0 &&
      (elecByMo[mo].kwCost || 0) + (elecByMo[mo].facKWCost || 0) > 0,
  );
  totE.costPerBilledKW = _bilKWMos.length
    ? _bilKWMos.reduce((s, mo) => s + elecByMo[mo].kwCost / elecByMo[mo].billedKW, 0) / _bilKWMos.length
    : null;
  totE.costPerFacKW = _facKWMos.length
    ? _facKWMos.reduce((s, mo) => s + elecByMo[mo].facKWCost / elecByMo[mo].facKW, 0) / _facKWMos.length
    : null;
  totE.costPerTotKW = _totKWMos.length
    ? _totKWMos.reduce((s, mo) => s + (elecByMo[mo].kwCost + elecByMo[mo].facKWCost) / elecByMo[mo].billedKW, 0) /
      _totKWMos.length
    : null;
  // Load factor and min hours totals
  const _lfMos = moList.filter(
    (mo) => elecByMo[mo] && elecByMo[mo].demandKW > 0 && elecByMo[mo].normDays > 0 && elecByMo[mo].kwh > 0,
  );
  totE.loadFactor = _lfMos.length
    ? _lfMos.reduce((s, mo) => s + eaLoadFactor(elecByMo[mo].kwh, elecByMo[mo].demandKW, 24 * elecByMo[mo].normDays), 0) /
      _lfMos.length
    : null;
  const _mhMos = moList.filter((mo) => elecByMo[mo] && elecByMo[mo].demandKW > 0 && elecByMo[mo].kwh > 0);
  totE.minHours = _mhMos.reduce((s, mo) => s + elecByMo[mo].kwh / elecByMo[mo].demandKW, 0);

  const totG = {
    therms: moList.reduce((s, mo) => s + (gasByMo[mo]?.therms || 0), 0),
    cost: moList.reduce((s, mo) => s + (gasByMo[mo]?.cost || 0), 0),
  };
  totG.costPerTherm = totG.therms > 0 ? totG.cost / totG.therms : 0;

  const totW = {
    kgal: moList.reduce((s, mo) => s + (waterByMo[mo]?.kgal || 0), 0),
    cost: moList.reduce((s, mo) => s + (waterByMo[mo]?.cost || 0), 0),
  };

  const totP = {
    gallons: moList.reduce((s, mo) => s + (propaneByMo[mo]?.gallons || 0), 0),
    cost: moList.reduce((s, mo) => s + (propaneByMo[mo]?.cost || 0), 0),
  };
  totP.costPerGal = totP.gallons > 0 ? totP.cost / totP.gallons : 0;

  const totUtility = totE.totalCost + totG.cost + totW.cost + totP.cost;
  const hasAnyCost = [elec, gas, water, propane].some((fuel) => fuel.list.length && fuel.hasCost);

  // ── Summary bar computations ──
  const kwhPerSf = sqft > 0 ? totE.kwh / sqft : null;
  const utilityCostPerSf = sqft > 0 && hasAnyCost ? totUtility / sqft : null;
  const avgWattsPerSf = sqft > 0 && totE.avgDemandKW > 0 ? (totE.avgDemandKW * 1000) / sqft : null;
  const elecDolPerSf = sqft > 0 && totE.energyCost > 0 ? totE.energyCost / sqft : null;
  const thermPerSf = sqft > 0 && totG.therms > 0 ? totG.therms / sqft : null;
  const totalKbtuPerSf = sqft > 0 ? computeKBtu(totE.kwh, totG.therms, totP.gallons) / sqft : null;
  const utilityCostPerYear = hasAnyCost ? totUtility : null;

  // Seasonal rates: the ONE owner (computeSeasonalBldgRates: baseline-period bills, Jun-Sep summer, Oct-May winter)
  const _seasonRates = computeSeasonalBldgRates(udSelProjId, b.id);
  const sumKwhRate = _seasonRates.kwhSummer || null;
  const winKwhRate = _seasonRates.kwhWinter || null;
  const sumKwRate = _seasonRates.kwSummer || null;
  const winKwRate = _seasonRates.kwWinter || null;
  const gasPerTherm = totG.therms > 0 && gas.hasCost ? totG.cost / totG.therms : null;

  // Hours operated (from building field or blank)
  const hoursOperated = parseInt(b.hoursOperated) || null;

  // ── CSS for this panel ──
  const css = `
          .bbd-wrap{font-family:var(--font);font-size:11px;color:var(--text);padding:4px 0 20px}
          .bbd-title{text-align:center;font-size:15px;font-weight:800;color:#f0c040;letter-spacing:.06em;padding:8px 0 12px;text-transform:uppercase}
          .bbd-bl-tbl{border-collapse:collapse;font-size:10.5px}
          .bbd-bl-tbl td,.bbd-bl-tbl th{border:1px solid rgba(255,255,255,0.20);padding:3px 10px;white-space:nowrap;color:#ffffff}
          .bbd-bl-tbl th{background:rgba(255,255,255,0.08);color:#ffffff;font-weight:700;font-size:10px;text-transform:uppercase;letter-spacing:.4px}
          .bbd-bl-tbl .bl-green{background:#0d3320;color:#4fffaa;font-weight:700;border-color:#1a5535}

          .bbd-summary{background:#0d1525;border:1px solid rgba(255,255,255,0.12);border-radius:9px;padding:12px 16px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:0;row-gap:10px}
          .bbd-sum-cell{display:flex;flex-direction:column;gap:3px;padding:8px 14px;border-right:1px solid rgba(255,255,255,0.07);flex:1;min-width:90px}
          .bbd-sum-cell:last-child{border-right:none}
          .bbd-sum-lbl{font-size:9.5px;color:#ffffff;text-transform:uppercase;letter-spacing:.5px;font-weight:700;white-space:normal;overflow-wrap:break-word}
          .bbd-sum-val{font-size:15px;font-weight:800;color:#ffffff;font-family:var(--mono);line-height:1.1}
          .bbd-sum-val.c-blue{color:#60b8ff}
          .bbd-sum-val.c-orange{color:#ffb040}
          .bbd-sum-val.c-green{color:#40e8a0}
          .bbd-sum-val.c-teal{color:#40d8d0}
          .bbd-sum-val.c-violet{color:#b090ff}

          .bbd-rate-block{display:flex;flex-direction:column;gap:3px;margin-top:1px}
          .bbd-rate-row{display:flex;gap:5px;align-items:baseline}
          .bbd-rate-season{font-size:9px;color:#ffffff;font-weight:700;text-transform:uppercase;width:38px;flex-shrink:0;letter-spacing:.3px}
          .bbd-rate-val{font-size:12px;font-weight:700;font-family:var(--mono);color:#ffffff}

          .bbd-tbl-wrap{overflow-x:auto;margin-bottom:16px;border:1px solid rgba(255,255,255,0.1);border-radius:9px;background:#080e1c}
          .bbd-tbl{border-collapse:collapse;width:100%;font-size:11px;table-layout:auto}
          .bbd-tbl th{font-weight:700;padding:6px 9px;text-align:center;border:1px solid rgba(255,255,255,0.12);white-space:nowrap;font-size:10px;letter-spacing:.2px}
          .bbd-tbl th.mo-hdr{background:#0d1830;color:#ffffff;text-align:left;padding-left:12px;font-size:11px}
          .bbd-tbl th.e-hdr{background:#0a1e38;color:#7dd8ff;border-color:rgba(100,180,255,0.15)}
          .bbd-tbl th.g-hdr{background:#221508;color:#ffb040;border-color:rgba(255,160,50,0.2)}
          .bbd-tbl th.w-hdr{background:#081e18;color:#40e8a0;border-color:rgba(50,220,140,0.2)}
          .bbd-tbl th.u-hdr{background:#150d2a;color:#c090ff;border-color:rgba(180,120,255,0.2);vertical-align:middle}
          .bbd-tbl td{padding:5px 9px;text-align:center;border:1px solid rgba(255,255,255,0.10);font-family:var(--mono);font-size:11px;white-space:nowrap;color:#ffffff}
          .bbd-tbl td.mo{text-align:left;font-family:var(--font);font-weight:700;color:#ffffff;background:#0d1830;padding-left:12px}
          .bbd-tbl tbody tr:hover td{background:rgba(100,160,255,0.07)}
          .bbd-tbl tbody tr:hover td.mo{background:#0d1830}
          .bbd-tbl tr.total-row td{border-top:2px solid rgba(255,255,255,0.18);font-weight:800;background:#0d1830;color:#ffffff;font-size:11.5px}
          .bbd-tbl tr.total-row td.mo{color:#ffffff;background:#0d1830}
          .bbd-tbl td.total-util{background:#150d2a;color:#c090ff;font-weight:700;border-left:2px solid rgba(180,120,255,0.3)}
          .bbd-tbl tr.total-row td.total-util{background:#1a0f35;color:#d8a8ff}

          [data-theme='light'] .bbd-summary{background:var(--s2);border-color:var(--border)}
          [data-theme='light'] .bbd-sum-cell{border-right-color:var(--border)}
          [data-theme='light'] .bbd-sum-lbl{color:var(--text2)}
          [data-theme='light'] .bbd-sum-val{color:var(--text)}
          [data-theme='light'] .bbd-sum-val.c-blue{color:#1d6eaf}
          [data-theme='light'] .bbd-sum-val.c-orange{color:#a05a00}
          [data-theme='light'] .bbd-sum-val.c-green{color:#1a7a4a}
          [data-theme='light'] .bbd-sum-val.c-teal{color:#0a6a6a}
          [data-theme='light'] .bbd-sum-val.c-violet{color:#5a2fa0}
          [data-theme='light'] .bbd-rate-season{color:var(--text3)}
          [data-theme='light'] .bbd-rate-val{color:var(--text)}
          [data-theme='light'] .bbd-title{color:var(--em)}
          [data-theme='light'] .bbd-tbl-wrap{background:var(--s2);border-color:var(--border)}
          [data-theme='light'] .bbd-tbl th{color:var(--text)}
          [data-theme='light'] .bbd-tbl th.mo-hdr{background:var(--s1);color:var(--text2)}
          [data-theme='light'] .bbd-tbl th.e-hdr{background:#c5d9f0;color:#1a4060;border-color:#a0c0e0}
          [data-theme='light'] .bbd-tbl th.g-hdr{background:#f0e4cc;color:#7a4a00;border-color:#d0b070}
          [data-theme='light'] .bbd-tbl th.w-hdr{background:#c5e8d5;color:#1a5c35;border-color:#80c5a0}
          [data-theme='light'] .bbd-tbl th.u-hdr{background:#ddd0f0;color:#4a1a80;border-color:#b090d8}
          [data-theme='light'] .bbd-tbl td{color:var(--text);border-color:var(--border)}
          [data-theme='light'] .bbd-tbl td.mo{background:var(--s3);color:var(--text2)}
          [data-theme='light'] .bbd-tbl tbody tr:hover td{background:rgba(0,0,0,0.03)}
          [data-theme='light'] .bbd-tbl tbody tr:hover td.mo{background:var(--s3)}
          [data-theme='light'] .bbd-tbl tr.total-row td{background:var(--s1);color:var(--text);border-top-color:var(--border2)}
          [data-theme='light'] .bbd-tbl tr.total-row td.mo{background:var(--s1)}
          [data-theme='light'] .bbd-tbl td.total-util{background:#e8dcf8;color:#4a1a80;border-left-color:#c090e0}
          [data-theme='light'] .bbd-tbl tr.total-row td.total-util{background:#ddd0f0;color:#3a1068}
          [data-theme='light'] .bbd-bl-tbl td,[data-theme='light'] .bbd-bl-tbl th{border-color:var(--border);color:var(--text)}
          [data-theme='light'] .bbd-bl-tbl th{background:var(--s1);color:var(--text2)}
          [data-theme='light'] .bbd-bl-tbl .bl-green{background:#c5ecd8;color:#1a5c35;border-color:#80c0a0}
        `;

  // ── Month row builder ──
  function moRow(mo, isTotal) {
    const e = elecByMo[mo] || {};
    const g = gasByMo[mo] || {};
    const w = waterByMo[mo] || {};
    const costOf = (fuel, total, month) => (!fuel.hasCost ? null : isTotal ? total : month != null ? month : null);
    const moLabel = isTotal ? 'TOTAL' : MONTHS_SHORT[mo];

    // #,##0 — whole number
    const n0 = (v) =>
      v == null || isNaN(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });

    const kwh = isTotal ? totE.kwh : e.kwh != null ? e.kwh : null;
    const demKW = isTotal ? totE.demandKW : e.demandKW != null ? e.demandKW : null;
    const bilKW = isTotal ? totE.billedKW : e.billedKW != null ? e.billedKW : null;
    const facKW = isTotal ? totE.facKW : e.facKW != null ? e.facKW : null;
    const kwCost = costOf(elec, totE.kwCost, e.kwCost);
    const facKWCost = costOf(elec, totE.facKWCost, e.facKWCost);
    const totKWCost = kwCost != null || facKWCost != null ? (kwCost || 0) + (facKWCost || 0) : null;
    const engCost = costOf(elec, totE.energyCost, e.energyCost);
    const eCost = costOf(elec, totE.totalCost, e.totalCost);
    const normDays = isTotal ? null : e.normDays || null;

    // Rates
    const costKwh = kwh != null && kwh > 0 && engCost != null ? engCost / kwh : null;
    const costBilKW = isTotal
      ? totE.costPerBilledKW
      : bilKW != null && bilKW > 0 && kwCost != null && kwCost > 0
        ? kwCost / bilKW
        : null;
    const costFacKW = isTotal
      ? totE.costPerFacKW
      : facKW != null && facKW > 0 && facKWCost != null && facKWCost > 0
        ? facKWCost / facKW
        : null;
    const costTotKW = isTotal
      ? totE.costPerTotKW
      : bilKW != null && bilKW > 0 && totKWCost != null && totKWCost > 0
        ? totKWCost / bilKW
        : null;

    // Load Factor = kWh / (demandKW × 24 × normDays)
    const loadFactor = isTotal
      ? totE.loadFactor
      : kwh != null && kwh > 0 && demKW != null && demKW > 0 && normDays > 0
        ? eaLoadFactor(kwh, demKW, 24 * normDays)
        : null;
    // Min Hours = kWh / demandKW — total = sum of column
    const minHours = isTotal
      ? totE.minHours
      : kwh != null && kwh > 0 && demKW != null && demKW > 0
        ? kwh / demKW
        : null;

    const therms = isTotal ? totG.therms : g.therms != null ? g.therms : null;
    const gCost = costOf(gas, totG.cost, g.cost);
    const cPerTherm = therms != null && therms > 0 && gCost != null ? gCost / therms : null;

    const kgal = isTotal ? totW.kgal : w.kgal != null ? w.kgal : null;
    const wCost = costOf(water, totW.cost, w.cost);
    const cPerKgal = kgal != null && kgal > 0 && wCost != null ? wCost / kgal : null;

    const pp = propaneByMo[mo] || {};
    const pGal = isTotal ? totP.gallons : pp.gallons != null ? pp.gallons : null;
    const pCost = costOf(propane, totP.cost, pp.cost);
    const cPerGal = pGal != null && pGal > 0 && pCost != null ? pCost / pGal : null;

    const totalUtil = hasAnyCost ? (eCost || 0) + (gCost || 0) + (wCost || 0) + (pCost || 0) : null;

    return `<tr${isTotal ? ' class="total-row"' : ''}>
            ${_udTd(moLabel, 'mo')}
            ${
              hasElec
                ? `
              ${_udTd(_udFmtNumber4(kwh))} ${_udTd(_udFmtNumber4(demKW))} ${_udTd(_udFmtNumber4(bilKW))} ${_udTd(_udFmtNumber4(facKW))}
              ${_udTd(_udFmtCostCell(kwCost))} ${_udTd(_udFmtCostCell(facKWCost))} ${_udTd(_udFmtCostCell(totKWCost))} ${_udTd(_udFmtCostCell(engCost))} ${_udTd(_udFmtCostCell(eCost))}
              ${_udTd(_udFmtRate5(costKwh))} ${_udTd(_udFmtRate3(costBilKW))} ${_udTd(_udFmtRate3(costFacKW))} ${_udTd(_udFmtRate3(costTotKW))}
              ${_udTd(_udFmtPct1(loadFactor))} ${_udTd(_udFmtNumber4(minHours))}
            `
                : ''
            }
            ${hasGas ? `${_udTd(_udFmtNumber4(therms))} ${_udTd(_udFmtCostCell(gCost))} ${_udTd(_udFmtRate5(cPerTherm))}` : ''}
            ${hasWater ? `${_udTd(_udFmtNumber4(kgal))} ${_udTd(_udFmtCostCell(wCost))} ${_udTd(_udFmtRate5(cPerKgal))}` : ''}
            ${hasPropane ? `${_udTd(_udFmtNumber4(pGal))} ${_udTd(_udFmtCostCell(pCost))} ${_udTd(_udFmtRate5(cPerGal))}` : ''}
            ${_udTd(_udFmtCostCell(totalUtil), 'total-util')}</tr>`;
  }
  const moRows = moList.map((mo) => moRow(mo, false)).join('');

  // ── No data state ──
  if (!hasElec && !hasGas && !hasWater && !hasPropane) {
    pane.innerHTML =
      '<div class="ud-empty"><div class="ud-empty-ico">📊</div><div>No meter data yet.<br>Add bills to meters to see baseline data.</div></div>';
    return;
  }

  pane.innerHTML = `
          <style>${css}</style>
          <div class="bbd-wrap">
            <div class="bbd-title">Baseline Data</div>

            <!-- Meta row: baseline years + providers + units -->
            <div style="display:flex;flex-wrap:wrap;gap:12px 28px;margin-bottom:14px;align-items:start;background:var(--s3);border:1px solid var(--border);border-radius:9px;padding:14px 18px">
              <!-- Baseline Years -->
              <div style="max-width:100%;overflow-x:auto">
                <div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px">Data Baseline Years</div>
                <table class="bbd-bl-tbl">
                  <tr>
                    ${hasElec ? '<th>Electricity</th>' : ''}
                    ${hasGas ? '<th>Heating Fuel</th>' : ''}
                    ${hasWater ? '<th>Water</th>' : ''}
                    ${hasPropane ? '<th>Propane</th>' : ''}
                  </tr>
                  <tr>
                    ${hasElec ? `<td class="bl-green">${_udBaselineSpan(elec.rows)}</td>` : ''}
                    ${hasGas ? `<td class="bl-green">${_udBaselineSpan(gas.rows)}</td>` : ''}
                    ${hasWater ? `<td class="bl-green">${_udBaselineSpan(water.rows)}</td>` : ''}
                    ${hasPropane ? `<td class="bl-green">${_udBaselineSpan(propane.rows)}</td>` : ''}
                  </tr>
                </table>
              </div>
              <!-- Providers -->
              <div style="flex:1 1 240px">
                <div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px">Utility Providers</div>
                ${hasElec ? `<div style="font-size:11.5px;margin-bottom:3px;color:var(--text2)">Electric Company: <span style="color:var(--text);font-weight:700">${providersOf(elec)}</span></div>` : ''}
                ${hasGas ? `<div style="font-size:11.5px;margin-bottom:3px;color:var(--text2)">Heating Fuel Company: <span style="color:var(--text);font-weight:700">${providersOf(gas)}</span></div>` : ''}
                ${hasWater ? `<div style="font-size:11.5px;margin-bottom:3px;color:var(--text2)">Water Company: <span style="color:var(--text);font-weight:700">${providersOf(water)}</span></div>` : ''}
                ${hasPropane ? `<div style="font-size:11.5px;color:var(--text2)">Propane Company: <span style="color:var(--text);font-weight:700">${providersOf(propane)}</span></div>` : ''}
              </div>
              <!-- Units -->
              <div>
                <div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px">Utility Units</div>
                ${hasElec ? `<div style="font-size:11.5px;margin-bottom:3px;color:var(--text2)">Electricity <span style="color:#7dd8ff;font-weight:800;margin-left:8px;font-size:12px">kWh</span></div>` : ''}
                ${hasGas ? `<div style="font-size:11.5px;margin-bottom:3px;color:var(--text2)">Heating Fuel <span style="color:#ffb040;font-weight:800;margin-left:8px;font-size:12px">Therm</span></div>` : ''}
                ${hasWater ? `<div style="font-size:11.5px;margin-bottom:3px;color:var(--text2)">Water <span style="color:#40e8a0;font-weight:800;margin-left:8px;font-size:12px">kGal</span></div>` : ''}
                ${hasPropane ? `<div style="font-size:11.5px;color:var(--text2)">Propane <span style="color:#ffb040;font-weight:800;margin-left:8px;font-size:12px">Gallon</span></div>` : ''}
              </div>
              ${meterNote ? `<div class="bbd-meter-note" style="flex:1 0 100%;font-size:12px;color:var(--text)">${_escHtml(meterNote)}</div>` : ''}
            </div>

            <!-- Summary bar -->
            <div class="bbd-summary">
              ${sqft > 0 ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">Square Feet</div><div class="bbd-sum-val">${sqft.toLocaleString()}</div></div>` : ''}
              ${kwhPerSf != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">kWh / sf</div><div class="bbd-sum-val c-blue">${kwhPerSf.toFixed(2)}</div></div>` : ''}
              ${utilityCostPerSf != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">Utility Cost / sf</div><div class="bbd-sum-val c-green">${_udFmtCurrency(utilityCostPerSf)}</div></div>` : ''}
              ${hoursOperated != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">Hours Operated</div><div class="bbd-sum-val">${hoursOperated.toLocaleString()}</div></div>` : ''}
              ${avgWattsPerSf != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">Average Watts per Square Foot</div><div class="bbd-sum-val c-blue">${avgWattsPerSf.toFixed(2)}</div></div>` : ''}
              <div class="bbd-sum-cell" style="min-width:110px">
                <div class="bbd-sum-lbl">$ / kWh Rate</div>
                <div class="bbd-rate-block">
                  <div class="bbd-rate-row"><span class="bbd-rate-season">☀ Sum</span><span class="bbd-rate-val c-orange" style="font-size:13px;font-weight:800">${sumKwhRate ? _udFmtCurrency5(sumKwhRate) : '—'}</span></div>
                  <div class="bbd-rate-row"><span class="bbd-rate-season">❄ Win</span><span class="bbd-rate-val c-blue" style="font-size:13px;font-weight:800">${winKwhRate ? _udFmtCurrency5(winKwhRate) : '—'}</span></div>
                </div>
              </div>
              <div class="bbd-sum-cell" style="min-width:110px">
                <div class="bbd-sum-lbl">$ / kW Rate</div>
                <div class="bbd-rate-block">
                  <div class="bbd-rate-row"><span class="bbd-rate-season">☀ Sum</span><span class="bbd-rate-val c-orange" style="font-size:13px;font-weight:800">${sumKwRate ? '$' + sumKwRate.toFixed(3) : '—'}</span></div>
                  <div class="bbd-rate-row"><span class="bbd-rate-season">❄ Win</span><span class="bbd-rate-val c-blue" style="font-size:13px;font-weight:800">${winKwRate ? '$' + winKwRate.toFixed(3) : '—'}</span></div>
                </div>
              </div>
              ${thermPerSf != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">Therm / sf</div><div class="bbd-sum-val c-orange">${thermPerSf.toFixed(3)}</div></div>` : ''}
              ${gasPerTherm != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">Gas $ / Therm</div><div class="bbd-sum-val c-orange">${_udFmtCurrency(gasPerTherm)}</div></div>` : ''}
              ${totalKbtuPerSf != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">Total kBtu / sf</div><div class="bbd-sum-val c-violet">${totalKbtuPerSf.toFixed(2)}</div></div>` : ''}
              <div class="bbd-sum-cell"><div class="bbd-sum-lbl">Utility Costs / Year</div><div class="bbd-sum-val c-green">${utilityCostPerYear == null ? '—' : _udFmtCurrency(utilityCostPerYear, 0)}</div></div>
            </div>

            <!-- Main data table -->
            <div class="bbd-tbl-wrap">
              <table class="bbd-tbl">
                <thead>
                  <tr>
                    <th rowspan="2" class="mo-hdr" style="vertical-align:middle;min-width:52px">Month</th>
                    ${hasElec ? `<th colspan="15" class="e-hdr" style="font-size:12px;padding:7px 8px;letter-spacing:.8px">ELECTRICITY</th>` : ''}
                    ${hasGas ? `<th colspan="3" class="g-hdr" style="font-size:12px;padding:7px 8px;letter-spacing:.8px">HEATING FUEL</th>` : ''}
                    ${hasWater ? `<th colspan="3" class="w-hdr" style="font-size:12px;padding:7px 8px;letter-spacing:.8px">WATER</th>` : ''}
                    ${hasPropane ? `<th colspan="3" class="g-hdr" style="font-size:12px;padding:7px 8px;letter-spacing:.8px;background:#2a1508">PROPANE</th>` : ''}
                    <th rowspan="2" class="u-hdr" style="vertical-align:middle;min-width:96px;font-size:10px;line-height:1.5;padding:6px 8px">Total<br>Utility<br>Costs</th>
                  </tr>
                  <tr>
                    ${
                      hasElec
                        ? `
                      <th class="e-hdr" title="Normalized Baseline kWh — regression-predicted usage for this calendar month">Normalized kWh</th>
                      <th class="e-hdr">Actual kW</th>
                      <th class="e-hdr">Billed<br>kW</th>
                      <th class="e-hdr">Facilities kW</th>
                      <th class="e-hdr">Billed kW<br>Cost</th>
                      <th class="e-hdr">Facilities kW<br>Cost</th>
                      <th class="e-hdr">Total kW<br>Cost</th>
                      <th class="e-hdr">Energy<br>Cost</th>
                      <th class="e-hdr">Electric<br>Cost</th>
                      <th class="e-hdr">Cost/<br>kWh</th>
                      <th class="e-hdr">Cost/<br>Billed kW</th>
                      <th class="e-hdr">Cost/<br>Facilities kW</th>
                      <th class="e-hdr">Cost/<br>Total kW</th>
                      <th class="e-hdr">% Load<br>Factor</th>
                      <th class="e-hdr">Min<br>Hours</th>
                    `
                        : ''
                    }
                    ${
                      hasGas
                        ? `
                      <th class="g-hdr" title="Normalized Baseline Therms — regression-predicted usage for this calendar month">Normalized Therms</th>
                      <th class="g-hdr">Gas Cost</th>
                      <th class="g-hdr">Cost/<br>Therm</th>
                    `
                        : ''
                    }
                    ${
                      hasWater
                        ? `
                      <th class="w-hdr" title="Normalized Baseline kGal — regression-predicted usage for this calendar month">Normalized kGal</th>
                      <th class="w-hdr">Water<br>Cost</th>
                      <th class="w-hdr">Cost/<br>kGal</th>
                    `
                        : ''
                    }
                    ${
                      hasPropane
                        ? `
                      <th class="g-hdr" style="background:#2a1508" title="Normalized Baseline Gallons">Gallons</th>
                      <th class="g-hdr" style="background:#2a1508">Propane<br>Cost</th>
                      <th class="g-hdr" style="background:#2a1508">Cost/<br>Gal</th>
                    `
                        : ''
                    }
                  </tr>
                </thead>
                <tbody>
                  ${moRows}
                </tbody>
                <tfoot>
                  ${moRow(null, true)}
                </tfoot>
              </table>
            </div>

            <!-- Monthly Cost Chart -->
            ${hasAnyCost ? `<div style="margin-top:18px;background:var(--s3);border:1px solid var(--border);border-radius:9px;padding:16px 18px">
              <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.7px;color:var(--text2);margin-bottom:12px;text-align:center">Dollars Spent Monthly By Utility Type</div>
              <div style="position:relative;height:320px"><canvas id="bbdCostChart"></canvas></div>
            </div>` : ''}

          </div>`;

  // ── Draw monthly cost stacked bar chart ──
  requestAnimationFrame(() => {
    const canvas = document.getElementById('bbdCostChart');
    if (!canvas) return;
    if (_maCharts['bbdCostChart']) {
      _maCharts['bbdCostChart'].destroy();
    }
    const MONTHS_S = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const labels = moList.map((mo) => MONTHS_S[mo]);

    const datasets = [];

    // kWh Energy Cost (electric energy charge — no demand)
    if (hasElec) {
      datasets.push({
        label: 'kWh Electric Cost',
        data: moList.map((mo) => +(elecByMo[mo]?.energyCost || 0).toFixed(2)),
        backgroundColor: 'rgba(100,180,255,0.85)',
        borderColor: 'rgba(100,180,255,1)',
        borderWidth: 0,
        stack: 'cost',
      });
      // kW Demand Cost (Billed kW Cost + Facilities kW Cost)
      datasets.push({
        label: 'kW Electric Demand Cost',
        data: moList.map((mo) => +((elecByMo[mo]?.kwCost || 0) + (elecByMo[mo]?.facKWCost || 0)).toFixed(2)),
        backgroundColor: 'rgba(147,210,255,0.85)',
        borderColor: 'rgba(147,210,255,1)',
        borderWidth: 0,
        stack: 'cost',
      });
    }
    if (hasGas) {
      datasets.push({
        label: 'Gas Cost',
        data: moList.map((mo) => +(gasByMo[mo]?.cost || 0).toFixed(2)),
        backgroundColor: 'rgba(245,130,30,0.9)',
        borderColor: 'rgba(245,130,30,1)',
        borderWidth: 0,
        stack: 'cost',
      });
    }
    if (hasWater) {
      datasets.push({
        label: 'Water Cost',
        data: moList.map((mo) => +(waterByMo[mo]?.cost || 0).toFixed(2)),
        backgroundColor: 'rgba(50,220,140,0.8)',
        borderColor: 'rgba(50,220,140,1)',
        borderWidth: 0,
        stack: 'cost',
      });
    }
    if (hasPropane) {
      datasets.push({
        label: 'Propane Cost',
        data: moList.map((mo) => +(propaneByMo[mo]?.cost || 0).toFixed(2)),
        backgroundColor: 'rgba(190,140,255,0.85)',
        borderColor: 'rgba(190,140,255,1)',
        borderWidth: 0,
        stack: 'cost',
      });
    }

    _maCharts['bbdCostChart'] = new Chart(canvas, {
      type: 'bar',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            display: true,
            position: 'top',
            labels: { color: SharedCharts.textColor(), font: { size: 11 }, boxWidth: 14, padding: 14 },
          },
          tooltip: {
            callbacks: {
              label: (ctx) => (ctx.parsed.y > 0 ? ' ' + ctx.dataset.label + ': ' + _udFmtDollarChart(ctx.parsed.y) : null),
              footer: (items) => {
                const total = items.reduce((s, i) => s + i.parsed.y, 0);
                return total > 0 ? 'Total Utility Cost: ' + _udFmtDollarChart(total) : '';
              },
            },
          },
        },
        scales: {
          x: {
            stacked: true,
            ticks: { color: SharedCharts.textColor(), font: { size: 11 } },
            grid: { color: 'rgba(255,255,255,0.10)' },
          },
          y: {
            stacked: true,
            ticks: {
              color: SharedCharts.textColor(),
              font: { size: 10 },
              callback: (v) => '$' + v.toLocaleString('en-US', { maximumFractionDigits: 0 }),
            },
            grid: { color: 'rgba(255,255,255,0.12)' },
            title: { display: true, text: 'Dollars Spent', color: SharedCharts.textColor(), font: { size: 11 } },
          },
        },
      },
    });
  });
}

let _perfYearFilter = 'all'; // 'all' | '1' | '2' | '3' ...

function renderMeterDataPane(pane, m, bills, incl) {
  const isElec = m.commodity === 'Electric';
  const isGas = m.commodity === 'Gas';
  const isPropane = m.commodity === 'Propane';
  const isWater = !isElec && !isGas && !isPropane;
  const { byYm: weatherByYm } = getWeatherForBuilding();
  const bldg = getUDBldg(udSelProjId, udSelBldgId);
  const sqft = parseInt(bldg?.sqft) || 0;
  const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // ── Helpers (same as Baseline Data) ──

  // ── Get baseline rows (same logic as renderBuildingStatsPane getBlRows) ──
  // NOTE: getNormRows must run BEFORE computeMeterQualityScore so that m._reg is
  // populated when the scorer checks it for the R² component (fix for backlog 67cb827d).
  const sortedBills = (bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
  const allRows = sortedBills.length ? getNormRows(m, sortedBills, incl, weatherByYm, udSelProjId) : [];

  // ── Data quality score ── (after getNormRows so m._reg is available)
  const _dqScore = typeof computeMeterQualityScore === 'function' ? computeMeterQualityScore(m, bldg) : null;
  const _dqBadgeData = _dqScore ? getMeterQualityBadge(_dqScore.score) : null;
  const bl = m.baseline || null;
  const blMonths = bl && bl.months ? bl.months : [];
  const blRowsFull = allRows.filter((r) => blMonths.includes(r.ym));
  // 2026-09-10 (zero-fill guard): trailing-12 fallback must skip propane's
  // explicit zero-fill rows — same fix as the Building Comparison radar.
  const blRows = blRowsFull.length >= 3 ? blRowsFull : allRows.filter((r) => !r.zeroFill).slice(-12);

  if (!blRows.length) {
    pane.innerHTML =
      '<div class="ud-empty"><div class="ud-empty-ico">📈</div><div>No baseline data yet.<br>Go to the Baseline tab to select baseline months.</div></div>';
    return;
  }


  // ── Build month-keyed maps (shared helper — same result as Meter Data table) ──
  const { elecByMo, gasByMo, waterByMo, propaneByMo } = getMeterBaselineMap(m, buildMoMap(m, blRows, sortedBills, incl), getProjectCostBasis(udSelProjId)); // the baseline use, kW and cost of each month

  const allMoKeys = Array.from(
    new Set([
      ...Object.keys(elecByMo),
      ...Object.keys(gasByMo),
      ...Object.keys(waterByMo),
      ...Object.keys(propaneByMo),
    ]),
  )
    .map(Number)
    .sort((a, c) => a - c);
  const moList = allMoKeys.length ? allMoKeys : Array.from({ length: 12 }, (_, i) => i);

  // ── Totals (same logic as Baseline Data) ──
  const totE = moList.reduce(
    (s, mo) => ({
      kwh: s.kwh + (elecByMo[mo]?.kwh || 0),
      demandKW: s.demandKW + (elecByMo[mo]?.demandKW || 0),
      billedKW: s.billedKW + (elecByMo[mo]?.billedKW || 0),
      facKW: s.facKW + (elecByMo[mo]?.facKW || 0),
      kwCost: s.kwCost + (elecByMo[mo]?.kwCost || 0),
      facKWCost: s.facKWCost + (elecByMo[mo]?.facKWCost || 0),
      energyCost: s.energyCost + (elecByMo[mo]?.energyCost || 0),
      totalCost: s.totalCost + (elecByMo[mo]?.totalCost || 0),
    }),
    { kwh: 0, demandKW: 0, billedKW: 0, facKW: 0, kwCost: 0, facKWCost: 0, energyCost: 0, totalCost: 0 },
  );
  totE.avgDemandKW = moList.length ? totE.demandKW / moList.length : 0;
  totE.avgBilledKW = moList.length ? totE.billedKW / moList.length : 0;
  totE.avgFacKW = moList.length ? totE.facKW / moList.length : 0;
  totE.totalKWCost = totE.kwCost + totE.facKWCost;
  totE.costPerKwh = totE.kwh > 0 ? totE.energyCost / totE.kwh : 0;
  const _bilKWMos = moList.filter(
    (mo) => elecByMo[mo] && (elecByMo[mo].billedKW || 0) > 0 && (elecByMo[mo].kwCost || 0) > 0,
  );
  const _facKWMos = moList.filter(
    (mo) => elecByMo[mo] && (elecByMo[mo].facKW || 0) > 0 && (elecByMo[mo].facKWCost || 0) > 0,
  );
  const _totKWMos = moList.filter(
    (mo) =>
      elecByMo[mo] &&
      (elecByMo[mo].billedKW || 0) > 0 &&
      (elecByMo[mo].kwCost || 0) + (elecByMo[mo].facKWCost || 0) > 0,
  );
  totE.costPerBilledKW = _bilKWMos.length
    ? _bilKWMos.reduce((s, mo) => s + elecByMo[mo].kwCost / elecByMo[mo].billedKW, 0) / _bilKWMos.length
    : null;
  totE.costPerFacKW = _facKWMos.length
    ? _facKWMos.reduce((s, mo) => s + elecByMo[mo].facKWCost / elecByMo[mo].facKW, 0) / _facKWMos.length
    : null;
  totE.costPerTotKW = _totKWMos.length
    ? _totKWMos.reduce((s, mo) => s + (elecByMo[mo].kwCost + elecByMo[mo].facKWCost) / elecByMo[mo].billedKW, 0) /
      _totKWMos.length
    : null;
  const _lfMos = moList.filter(
    (mo) => elecByMo[mo] && elecByMo[mo].demandKW > 0 && elecByMo[mo].normDays > 0 && elecByMo[mo].kwh > 0,
  );
  totE.loadFactor = _lfMos.length
    ? _lfMos.reduce((s, mo) => s + eaLoadFactor(elecByMo[mo].kwh, elecByMo[mo].demandKW, 24 * elecByMo[mo].normDays), 0) /
      _lfMos.length
    : null;
  const _mhMos = moList.filter((mo) => elecByMo[mo] && elecByMo[mo].demandKW > 0 && elecByMo[mo].kwh > 0);
  totE.minHours = _mhMos.reduce((s, mo) => s + elecByMo[mo].kwh / elecByMo[mo].demandKW, 0);

  const totG = {
    therms: moList.reduce((s, mo) => s + (gasByMo[mo]?.therms || 0), 0),
    cost: moList.reduce((s, mo) => s + (gasByMo[mo]?.cost || 0), 0),
  };
  totG.costPerTherm = totG.therms > 0 ? totG.cost / totG.therms : 0;

  const totW = {
    kgal: moList.reduce((s, mo) => s + (waterByMo[mo]?.kgal || 0), 0),
    cost: moList.reduce((s, mo) => s + (waterByMo[mo]?.cost || 0), 0),
  };
  const totW_costPerKgal = totW.kgal > 0 ? totW.cost / totW.kgal : null;

  const totP = {
    gallons: moList.reduce((s, mo) => s + (propaneByMo[mo]?.gallons || 0), 0),
    cost: moList.reduce((s, mo) => s + (propaneByMo[mo]?.cost || 0), 0),
  };
  const totP_costPerGal = totP.gallons > 0 ? totP.cost / totP.gallons : null;

  const totCost = totE.totalCost + totG.cost + totW.cost + totP.cost;

  // ── Summary bar computations ──
  const kwhPerSf = isElec && sqft > 0 ? totE.kwh / sqft : null;
  const totalUtilityCostPerSf = sqft > 0 ? totCost / sqft : null;
  const costPerSf = totalUtilityCostPerSf;
  const avgWattsPerSf = isElec && sqft > 0 && totE.avgDemandKW > 0 ? (totE.avgDemandKW * 1000) / sqft : null;
  const elecDolPerSf = isElec && sqft > 0 ? totE.energyCost / sqft : null;
  const thermPerSf = isGas && sqft > 0 && totG.therms > 0 ? totG.therms / sqft : null;
  const kbtuPerSf = sqft > 0 ? computeKBtu(totE.kwh, totG.therms, totP.gallons) / sqft : null;
  const hoursOperated = parseInt(bldg?.hoursOperated) || null;

  // Seasonal rates (electric only): the ONE owner (computeSeasonalBldgRates: baseline-period bills, Jun-Sep summer, Oct-May winter)
  const _seasonRates = isElec ? computeSeasonalBldgRates(udSelProjId, udSelBldgId) : null;
  const sumKwhRate = _seasonRates ? _seasonRates.kwhSummer || null : null;
  const winKwhRate = _seasonRates ? _seasonRates.kwhWinter || null : null;
  const sumKwRate = _seasonRates ? _seasonRates.kwSummer || null : null;
  const winKwRate = _seasonRates ? _seasonRates.kwWinter || null : null;
  const gasPerTherm = isGas && totG.therms > 0 ? totG.cost / totG.therms : null;

  // ── Row builder (same logic as Baseline Data moRow) ──
  function moRow(mo, isTotal) {
    const e = elecByMo[mo] || {};
    const g = gasByMo[mo] || {};
    const w = waterByMo[mo] || {};
    const moLabel = isTotal ? 'TOTAL' : MONTHS_SHORT[mo];

    const kwh = isTotal ? totE.kwh : e.kwh != null ? e.kwh : null;
    const demKW = isTotal ? totE.demandKW : e.demandKW != null ? e.demandKW : null;
    const bilKW = isTotal ? totE.billedKW : e.billedKW != null ? e.billedKW : null;
    const facKW = isTotal ? totE.facKW : e.facKW != null ? e.facKW : null;
    const kwCost = isTotal ? totE.kwCost : e.kwCost != null ? e.kwCost : null;
    const facKWCost = isTotal ? totE.facKWCost : e.facKWCost != null ? e.facKWCost : null;
    const totKWCost = kwCost != null || facKWCost != null ? (kwCost || 0) + (facKWCost || 0) : null;
    const engCost = isTotal ? totE.energyCost : e.energyCost != null ? e.energyCost : null;
    const eCost = isTotal ? totE.totalCost : e.totalCost != null ? e.totalCost : null;
    const normDays = isTotal ? null : e.normDays || null;
    const costKwh = kwh != null && kwh > 0 && engCost != null ? engCost / kwh : null;
    const costBilKW = isTotal
      ? totE.costPerBilledKW
      : bilKW && bilKW > 0 && kwCost && kwCost > 0
        ? kwCost / bilKW
        : null;
    const costFacKW = isTotal
      ? totE.costPerFacKW
      : facKW && facKW > 0 && facKWCost && facKWCost > 0
        ? facKWCost / facKW
        : null;
    const costTotKW = isTotal
      ? totE.costPerTotKW
      : bilKW && bilKW > 0 && totKWCost && totKWCost > 0
        ? totKWCost / bilKW
        : null;
    const loadFactor = isTotal
      ? totE.loadFactor
      : kwh && kwh > 0 && demKW && demKW > 0 && normDays > 0
        ? eaLoadFactor(kwh, demKW, 24 * normDays)
        : null;
    const minHours = isTotal ? totE.minHours : kwh && kwh > 0 && demKW && demKW > 0 ? kwh / demKW : null;

    const therms = isTotal ? totG.therms : g.therms != null ? g.therms : null;
    const gCost = isTotal ? totG.cost : g.cost != null ? g.cost : null;
    const cPerTherm = therms != null && therms > 0 && gCost != null ? gCost / therms : null;

    const kgal = isTotal ? totW.kgal : w.kgal != null ? w.kgal : null;
    const wCost = isTotal ? totW.cost : w.cost != null ? w.cost : null;
    const cPerKgal = kgal != null && kgal > 0 && wCost != null ? wCost / kgal : null;

    const p = propaneByMo[mo] || {};
    const gallons = isTotal ? totP.gallons : p.gallons != null ? p.gallons : null;
    const pCost = isTotal ? totP.cost : p.cost != null ? p.cost : null;
    const cPerGal = gallons != null && gallons > 0 && pCost != null ? pCost / gallons : null;

    return `<tr${isTotal ? ' class="total-row"' : ''}>
            ${_udTd(moLabel, 'mo')}
            ${
              isElec
                ? `
              ${_udTd(_udFmtNumber4(kwh))} ${_udTd(_udFmtNumber4(demKW))} ${_udTd(_udFmtNumber4(bilKW))} ${_udTd(_udFmtNumber4(facKW))}
              ${_udTd(_udFmtCostCell(kwCost))} ${_udTd(_udFmtCostCell(facKWCost))} ${_udTd(_udFmtCostCell(totKWCost))} ${_udTd(_udFmtCostCell(engCost))} ${_udTd(_udFmtCostCell(eCost))}
              ${_udTd(_udFmtRate5(costKwh))} ${_udTd(_udFmtRate3(costBilKW))} ${_udTd(_udFmtRate3(costFacKW))} ${_udTd(_udFmtRate3(costTotKW))}
              ${_udTd(_udFmtPct1(loadFactor))} ${_udTd(_udFmtNumber4(minHours))}
            `
                : ''
            }
            ${isGas ? `${_udTd(_udFmtNumber4(therms))} ${_udTd(_udFmtCostCell(gCost))} ${_udTd(_udFmtRate5(cPerTherm))}` : ''}
            ${isWater ? `${_udTd(_udFmtNumber4(kgal))} ${_udTd(_udFmtCostCell(wCost))} ${_udTd(_udFmtRate5(cPerKgal))}` : ''}
            ${isPropane ? `${_udTd(_udFmtNumber4(gallons))} ${_udTd(_udFmtCostCell(pCost))} ${_udTd(_udFmtRate5(cPerGal))}` : ''}
          </tr>`;
  }
  const moRows = moList.map((mo) => moRow(mo, false)).join('');

  // ── Build HTML ──
  pane.innerHTML = `
          <style>
            .bbd-wrap{font-family:var(--font);font-size:11px;color:var(--text);padding:4px 0 20px}
            .bbd-title{text-align:center;font-size:15px;font-weight:800;color:#f0c040;letter-spacing:.06em;padding:8px 0 12px;text-transform:uppercase}
            .bbd-bl-tbl{border-collapse:collapse;font-size:10.5px}
            .bbd-bl-tbl td,.bbd-bl-tbl th{border:1px solid rgba(255,255,255,0.20);padding:3px 10px;white-space:nowrap;color:#ffffff}
            .bbd-bl-tbl th{background:rgba(255,255,255,0.08);color:#ffffff;font-weight:700;font-size:10px;text-transform:uppercase;letter-spacing:.4px}
            .bbd-bl-tbl .bl-green{background:#0d3320;color:#4fffaa;font-weight:700;border-color:#1a5535}
            .bbd-summary{background:#0d1525;border:1px solid rgba(255,255,255,0.12);border-radius:9px;padding:12px 16px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:0;row-gap:10px}
            .bbd-sum-cell{display:flex;flex-direction:column;gap:3px;padding:8px 14px;border-right:1px solid rgba(255,255,255,0.07);flex:1;min-width:90px}
            .bbd-sum-cell:last-child{border-right:none}
            .bbd-sum-lbl{font-size:9.5px;color:var(--mdd-lbl-color,#8ab0d0);text-transform:uppercase;letter-spacing:.5px;font-weight:700;white-space:normal;overflow-wrap:break-word}
            .bbd-sum-val{font-size:15px;font-weight:800;color:#ffffff;font-family:var(--mono);line-height:1.1}
            .bbd-sum-val.c-blue{color:#60b8ff} .bbd-sum-val.c-orange{color:#ffb040}
            .bbd-sum-val.c-green{color:#40e8a0} .bbd-sum-val.c-violet{color:#b090ff}
            .bbd-rate-block{display:flex;flex-direction:column;gap:3px;margin-top:1px}
            .bbd-rate-row{display:flex;gap:5px;align-items:baseline}
            .bbd-rate-season{font-size:9px;color:#ffffff;font-weight:700;text-transform:uppercase;width:38px;flex-shrink:0;letter-spacing:.3px}
            .bbd-rate-val{font-size:12px;font-weight:700;font-family:var(--mono);color:#ffffff}
            .bbd-tbl-wrap{overflow-x:auto;margin-bottom:16px;border:1px solid rgba(255,255,255,0.1);border-radius:9px;background:#080e1c}
            .bbd-tbl{border-collapse:collapse;width:100%;font-size:11px;table-layout:auto}
            .bbd-tbl th{font-weight:700;padding:6px 9px;text-align:center;border:1px solid rgba(255,255,255,0.12);white-space:nowrap;font-size:10px;letter-spacing:.2px}
            .bbd-tbl th.mo-hdr{background:#0d1830;color:#ffffff;text-align:left;padding-left:12px;font-size:11px}
            .bbd-tbl th.e-hdr{background:#0a1e38;color:#7dd8ff;border-color:rgba(100,180,255,0.15)}
            .bbd-tbl th.g-hdr{background:#221508;color:#ffb040;border-color:rgba(255,160,50,0.2)}
            .bbd-tbl th.w-hdr{background:#081e18;color:#40e8a0;border-color:rgba(50,220,140,0.2)}
            .bbd-tbl td{padding:5px 9px;text-align:center;border:1px solid rgba(255,255,255,0.10);font-family:var(--mono);font-size:11px;white-space:nowrap;color:#ffffff}
            .bbd-tbl td.mo{text-align:left;font-family:var(--font);font-weight:700;color:#ffffff;background:#0d1830;padding-left:12px}
            .bbd-tbl tbody tr:hover td{background:rgba(100,160,255,0.07)}
            .bbd-tbl tbody tr:hover td.mo{background:#0d1830}
            .bbd-tbl tr.total-row td{border-top:2px solid rgba(255,255,255,0.18);font-weight:800;background:#0d1830;color:#ffffff;font-size:11.5px}
            .bbd-tbl tr.total-row td.mo{color:#ffffff;background:#0d1830}

            [data-theme='light'] .bbd-summary{background:var(--s2);border-color:var(--border)}
            [data-theme='light'] .bbd-sum-cell{border-right-color:var(--border)}
            [data-theme='light'] .bbd-sum-lbl{color:var(--text2)}
            [data-theme='light'] .bbd-sum-val{color:var(--text)}
            [data-theme='light'] .bbd-sum-val.c-blue{color:#1d6eaf}
            [data-theme='light'] .bbd-sum-val.c-orange{color:#a05a00}
            [data-theme='light'] .bbd-sum-val.c-green{color:#1a7a4a}
            [data-theme='light'] .bbd-sum-val.c-violet{color:#5a2fa0}
            [data-theme='light'] .bbd-rate-season{color:var(--text3)}
            [data-theme='light'] .bbd-rate-val{color:var(--text)}
            [data-theme='light'] .bbd-title{color:var(--em)}
            [data-theme='light'] .bbd-tbl-wrap{background:var(--s2);border-color:var(--border)}
            [data-theme='light'] .bbd-tbl th{color:var(--text)}
            [data-theme='light'] .bbd-tbl th.mo-hdr{background:var(--s1);color:var(--text2)}
            [data-theme='light'] .bbd-tbl th.e-hdr{background:#c5d9f0;color:#1a4060;border-color:#a0c0e0}
            [data-theme='light'] .bbd-tbl th.g-hdr{background:#f0e4cc;color:#7a4a00;border-color:#d0b070}
            [data-theme='light'] .bbd-tbl th.w-hdr{background:#c5e8d5;color:#1a5c35;border-color:#80c5a0}
            [data-theme='light'] .bbd-tbl td{color:var(--text);border-color:var(--border)}
            [data-theme='light'] .bbd-tbl td.mo{background:var(--s3);color:var(--text2)}
            [data-theme='light'] .bbd-tbl tbody tr:hover td{background:rgba(0,0,0,0.03)}
            [data-theme='light'] .bbd-tbl tbody tr:hover td.mo{background:var(--s3)}
            [data-theme='light'] .bbd-tbl tr.total-row td{background:var(--s1);color:var(--text);border-top-color:var(--border2)}
            [data-theme='light'] .bbd-tbl tr.total-row td.mo{background:var(--s1)}
            [data-theme='light'] .bbd-bl-tbl td,[data-theme='light'] .bbd-bl-tbl th{border-color:var(--border);color:var(--text)}
            [data-theme='light'] .bbd-bl-tbl th{background:var(--s1);color:var(--text2)}
            [data-theme='light'] .bbd-bl-tbl .bl-green{background:#c5ecd8;color:#1a5c35;border-color:#80c0a0}
          </style>
          <div class="bbd-wrap" style="--mdd-lbl-color:${isElec ? '#6ab0e8' : isGas ? '#d08030' : isPropane ? '#d08030' : '#40c8a0'}">
            <div class="bbd-title">Meter Data</div>

            <!-- Data Quality Score Card -->
            ${
              _dqScore
                ? `<div style="background:var(--s3);border:1px solid var(--border);border-radius:9px;padding:12px 16px;margin-bottom:14px;display:flex;align-items:center;gap:16px;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:10px;flex-shrink:0">
                <div>
                  <div style="font-size:18px;font-weight:800;color:${_dqBadgeData.textColor};background:${_dqBadgeData.bgColor};font-family:var(--mono);line-height:1.3;padding:2px 14px;border-radius:10px">${_dqBadgeData.label}</div>
                  <div style="font-size:9.5px;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;font-weight:700;margin-top:2px">Data Quality</div>
                </div>
              </div>
              <div style="display:flex;gap:12px;flex-wrap:wrap;flex:1">
                ${['dataMonths', 'baselineR2', 'gaps', 'fieldCompleteness', 'flags']
                  .map((key) => {
                    const comp = _dqScore.components[key];
                    const labels = {
                      dataMonths: 'History',
                      baselineR2: 'R²',
                      gaps: 'Gaps',
                      fieldCompleteness: 'Fields',
                      flags: 'Flags',
                    };
                    const full = comp.points >= comp.max;
                    // R² component: show the actual 0-1 statistic as the primary value,
                    // not a points score. The points still feed the composite total internally.
                    if (key === 'baselineR2') {
                      const r2v = comp.r2Val;
                      const r2Str = r2v != null ? r2v.toFixed(2) : '—';
                      const r2Color =
                        r2v == null
                          ? '#6a90b0'
                          : r2v >= 0.85
                            ? '#22c55e'
                            : r2v >= 0.65
                              ? 'var(--amber,#f59e0b)'
                              : 'var(--danger,#ef4444)';
                      const r2Tooltip = `R² measures how well the baseline regression fits the data (0–1). Higher is better; 0.85+ is strong.`;
                      return `<div style="display:flex;flex-direction:column;gap:2px;min-width:56px" title="${r2Tooltip}">
                  <div style="font-size:9px;color:var(--text2);text-transform:uppercase;letter-spacing:.4px;font-weight:700">${labels[key]}</div>
                  <div style="font-size:13px;font-weight:800;color:${r2Color};font-family:var(--mono)">${r2Str}</div>
                  <div style="font-size:9px;color:var(--text3)">${r2v != null ? (r2v >= 0.85 ? 'strong fit' : r2v >= 0.65 ? 'moderate fit' : 'weak fit') : 'no baseline'}</div>
                </div>`;
                    }
                    const rv = comp.rawValue;
                    const rm = comp.rawMax;
                    const displayValue = key === 'dataMonths' ? rv + ' months' : String(rv);
                    const hint =
                      key === 'dataMonths'
                        ? 'more = better'
                        : key === 'gaps'
                          ? '0 = no gaps'
                          : key === 'fieldCompleteness'
                            ? 'more = better'
                            : '0 = none';
                    const tileColor =
                      key === 'dataMonths'
                        ? rv >= 24
                          ? '#22c55e'
                          : rv >= 12
                            ? 'var(--amber,#f59e0b)'
                            : 'var(--danger,#ef4444)'
                        : key === 'gaps'
                          ? rv === 0
                            ? '#22c55e'
                            : rv <= 2
                              ? 'var(--amber,#f59e0b)'
                              : 'var(--danger,#ef4444)'
                          : key === 'fieldCompleteness'
                            ? rv >= rm
                              ? '#22c55e'
                              : rv >= rm - 2
                                ? 'var(--amber,#f59e0b)'
                                : 'var(--danger,#ef4444)'
                            : rv === 0
                              ? '#22c55e'
                              : rv <= 3
                                ? 'var(--amber,#f59e0b)'
                                : 'var(--danger,#ef4444)';
                    const tileTooltip =
                      key === 'dataMonths'
                        ? 'Months of billing history. More is better; 24+ months is ideal.'
                        : key === 'gaps'
                          ? 'Gaps larger than 45 days between consecutive bills. Zero is ideal.'
                          : key === 'fieldCompleteness'
                            ? 'Populated fields in the last 3 bills (start, end, cost, usage). Higher is better.'
                            : 'Active (non-dismissed) data flags on any bill. Zero is ideal.';
                    return `<div style="display:flex;flex-direction:column;gap:2px;min-width:56px" title="${tileTooltip}">
                  <div style="font-size:9px;color:var(--text2);text-transform:uppercase;letter-spacing:.4px;font-weight:700">${labels[key]}</div>
                  <div style="font-size:13px;font-weight:800;color:${tileColor};font-family:var(--mono)">${displayValue}</div>
                  <div style="font-size:9px;color:var(--text3)">${hint}</div>
                </div>`;
                  })
                  .join('')}
              </div>
            </div>`
                : ''
            }

            <!-- Meta row -->
            <div style="display:grid;grid-template-columns:auto 1fr auto;gap:12px 28px;margin-bottom:14px;align-items:start;background:var(--s3);border:1px solid var(--border);border-radius:9px;padding:14px 18px">
              <div>
                <div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px">Data Baseline Years</div>
                <table class="bbd-bl-tbl">
                  <tr><th>${isElec ? 'Electricity' : isGas ? 'Heating Fuel' : isPropane ? 'Propane' : 'Water'}</th></tr>
                  <tr><td class="bl-green">${_udBaselineSpan(blRows)}</td></tr>
                </table>
              </div>
              <div>
                <div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px">Utility Provider</div>
                <div style="font-size:11.5px;color:var(--text2)">${isElec ? 'Electric' : isGas ? 'Heating Fuel' : isPropane ? 'Propane' : 'Water'} Company <span style="color:var(--text);font-weight:700">${_escHtml(m.provider || m.name || '—')}</span></div>
              </div>
              <div>
                <div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px">Utility Units</div>
                <div style="font-size:11.5px;color:var(--text2)">${isElec ? 'Electricity' : ''}${isGas ? 'Heating Fuel' : ''}${isPropane ? 'Propane' : ''}${isWater ? 'Water' : ''} <span style="color:${isElec ? '#7dd8ff' : isGas ? '#ffb040' : isPropane ? '#ffb040' : '#40e8a0'};font-weight:800;margin-left:8px;font-size:12px">${getMeterDisplayUnit(m)}</span></div>
              </div>
            </div>

            <!-- Summary bar -->
            <div class="bbd-summary">
              ${sqft > 0 ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">Square Feet</div><div class="bbd-sum-val">${sqft.toLocaleString()}</div></div>` : ''}
              ${kwhPerSf != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">kWh / sf</div><div class="bbd-sum-val c-blue">${kwhPerSf.toFixed(2)}</div></div>` : ''}
              ${costPerSf != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">${isElec ? 'Electric Energy' : isGas ? 'Gas' : isPropane ? 'Propane' : 'Utility'} Cost / sf</div><div class="bbd-sum-val c-green">${_udFmtCurrency(costPerSf)}</div></div>` : ''}
              ${hoursOperated != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">Hours Operated</div><div class="bbd-sum-val">${hoursOperated.toLocaleString()}</div></div>` : ''}
              ${avgWattsPerSf != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">Average Watts per Square Foot</div><div class="bbd-sum-val c-blue">${avgWattsPerSf.toFixed(2)}</div></div>` : ''}
              ${elecDolPerSf != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">Electric $ / sf</div><div class="bbd-sum-val c-orange">${_udFmtCurrency(elecDolPerSf)}</div></div>` : ''}
              ${
                isElec
                  ? `
              <div class="bbd-sum-cell" style="min-width:110px">
                <div class="bbd-sum-lbl">$ / kWh Rate</div>
                <div class="bbd-rate-block">
                  <div class="bbd-rate-row"><span class="bbd-rate-season">☀ Sum</span><span class="bbd-rate-val c-orange" style="font-size:13px;font-weight:800">${sumKwhRate ? _udFmtCurrency5(sumKwhRate) : '—'}</span></div>
                  <div class="bbd-rate-row"><span class="bbd-rate-season">❄ Win</span><span class="bbd-rate-val c-blue" style="font-size:13px;font-weight:800">${winKwhRate ? _udFmtCurrency5(winKwhRate) : '—'}</span></div>
                </div>
              </div>
              <div class="bbd-sum-cell" style="min-width:110px">
                <div class="bbd-sum-lbl">$ / kW Rate</div>
                <div class="bbd-rate-block">
                  <div class="bbd-rate-row"><span class="bbd-rate-season">☀ Sum</span><span class="bbd-rate-val c-orange" style="font-size:13px;font-weight:800">${sumKwRate ? '$' + sumKwRate.toFixed(3) : '—'}</span></div>
                  <div class="bbd-rate-row"><span class="bbd-rate-season">❄ Win</span><span class="bbd-rate-val c-blue" style="font-size:13px;font-weight:800">${winKwRate ? '$' + winKwRate.toFixed(3) : '—'}</span></div>
                </div>
              </div>`
                  : ''
              }
              ${thermPerSf != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">Therm / sf</div><div class="bbd-sum-val c-orange">${thermPerSf.toFixed(3)}</div></div>` : ''}
              ${gasPerTherm != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">Gas $ / Therm</div><div class="bbd-sum-val c-orange">${_udFmtCurrency(gasPerTherm)}</div></div>` : ''}
              ${isPropane && totP_costPerGal != null ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">Propane $ / Gal</div><div class="bbd-sum-val c-orange">${_udFmtCurrency(totP_costPerGal)}</div></div>` : ''}
              ${kbtuPerSf != null && (isElec || isGas) ? `<div class="bbd-sum-cell"><div class="bbd-sum-lbl">kBtu / sf</div><div class="bbd-sum-val c-violet">${kbtuPerSf.toFixed(2)}</div></div>` : ''}
              <div class="bbd-sum-cell"><div class="bbd-sum-lbl">${isElec ? 'Electric' : isGas ? 'Gas' : isPropane ? 'Propane' : 'Utility'} Costs / Year</div><div class="bbd-sum-val c-green">${_udFmtCurrency(totCost, 0)}</div></div>
            </div>

            <!-- Main data table -->
            <div class="bbd-tbl-wrap">
              <table class="bbd-tbl">
                <thead>
                  <tr>
                    <th rowspan="2" class="mo-hdr" style="vertical-align:middle;min-width:52px">Month</th>
                    ${isElec ? `<th colspan="15" class="e-hdr" style="font-size:12px;padding:7px 8px;letter-spacing:.8px">ELECTRICITY</th>` : ''}
                    ${isGas ? `<th colspan="3" class="g-hdr" style="font-size:12px;padding:7px 8px;letter-spacing:.8px">HEATING FUEL</th>` : ''}
                    ${isWater ? `<th colspan="3" class="w-hdr" style="font-size:12px;padding:7px 8px;letter-spacing:.8px">WATER</th>` : ''}
                    ${isPropane ? `<th colspan="3" class="g-hdr" style="font-size:12px;padding:7px 8px;letter-spacing:.8px">PROPANE</th>` : ''}
                  </tr>
                  <tr>
                    ${
                      isElec
                        ? `
                      <th class="e-hdr" title="Normalized Baseline kWh">Normalized kWh</th>
                      <th class="e-hdr">Actual kW</th><th class="e-hdr">Billed<br>kW</th><th class="e-hdr">Facilities kW</th>
                      <th class="e-hdr">Billed kW<br>Cost</th><th class="e-hdr">Facilities kW<br>Cost</th><th class="e-hdr">Total kW<br>Cost</th>
                      <th class="e-hdr">Energy<br>Cost</th><th class="e-hdr">Electric<br>Cost</th>
                      <th class="e-hdr">Cost/<br>kWh</th><th class="e-hdr">Cost/<br>Billed kW</th>
                      <th class="e-hdr">Cost/<br>Facilities kW</th><th class="e-hdr">Cost/<br>Total kW</th>
                      <th class="e-hdr">% Load<br>Factor</th><th class="e-hdr">Min<br>Hours</th>
                    `
                        : ''
                    }
                    ${
                      isGas
                        ? `
                      <th class="g-hdr" title="Normalized Baseline Therms">Normalized Therms</th>
                      <th class="g-hdr">Gas Cost</th><th class="g-hdr">Cost/<br>Therm</th>
                    `
                        : ''
                    }
                    ${
                      isWater
                        ? `
                      <th class="w-hdr" title="Normalized Baseline kGal">Normalized kGal</th>
                      <th class="w-hdr">Water<br>Cost</th><th class="w-hdr">Cost/<br>kGal</th>
                    `
                        : ''
                    }
                    ${
                      isPropane
                        ? `
                      <th class="g-hdr" title="Normalized Baseline Gallons">Normalized Gallons</th>
                      <th class="g-hdr">Propane<br>Cost</th><th class="g-hdr">Cost/<br>Gallon</th>
                    `
                        : ''
                    }
                  </tr>
                </thead>
                <tbody>${moRows}</tbody>
                <tfoot>${moRow(null, true)}</tfoot>
              </table>
            </div>

            <!-- Monthly Cost Chart -->
            <div style="margin-top:18px;background:var(--s3);border:1px solid var(--border);border-radius:9px;padding:16px 18px">
              <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.7px;color:var(--text2);margin-bottom:12px;text-align:center">Dollars Spent Monthly By Utility Type</div>
              <div style="position:relative;height:300px"><canvas id="mddCostChart"></canvas></div>
            </div>

            ${
              isElec
                ? `
            <!-- Load Factor Trend Chart -->
            <div style="margin-top:18px;background:var(--s3);border:1px solid var(--border);border-radius:9px;padding:16px 18px">
              <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.7px;color:var(--text2);margin-bottom:4px;text-align:center">Monthly Load Factor %</div>
              <div style="font-size:10px;color:var(--text3);text-align:center;margin-bottom:12px">kWh ÷ (Actual kW × 24 × Normalized Days)</div>
              <div style="position:relative;height:260px"><canvas id="mddLoadFactorChart"></canvas></div>
            </div>

            <!-- Minimum Hours Chart -->
            <div style="margin-top:18px;background:var(--s3);border:1px solid var(--border);border-radius:9px;padding:16px 18px">
              <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.7px;color:var(--text2);margin-bottom:4px;text-align:center">Monthly Minimum Hours</div>
              <div style="font-size:10px;color:var(--text3);text-align:center;margin-bottom:12px">kWh ÷ Actual kW — hours demand would need to run at peak to deliver actual kWh</div>
              <div style="position:relative;height:260px"><canvas id="mddMinHoursChart"></canvas></div>
            </div>
            `
                : ''
            }

          </div>`;

  // ── Draw chart ──
  requestAnimationFrame(() => {
    const canvas = document.getElementById('mddCostChart');
    if (!canvas) return;
    if (_maCharts['mddCostChart']) {
      _maCharts['mddCostChart'].destroy();
    }
    const MONTHS_S = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const labels = moList.map((mo) => MONTHS_S[mo]);
    const datasets = [];

    if (isElec) {
      datasets.push({
        label: 'kWh Electric Cost',
        data: moList.map((mo) => +(elecByMo[mo]?.energyCost || 0).toFixed(2)),
        backgroundColor: 'rgba(100,180,255,0.85)',
        borderColor: 'rgba(100,180,255,1)',
        borderWidth: 0,
        stack: 'cost',
      });
      datasets.push({
        label: 'kW Electric Demand Cost',
        data: moList.map((mo) => +((elecByMo[mo]?.kwCost || 0) + (elecByMo[mo]?.facKWCost || 0)).toFixed(2)),
        backgroundColor: 'rgba(147,210,255,0.85)',
        borderColor: 'rgba(147,210,255,1)',
        borderWidth: 0,
        stack: 'cost',
      });
    }
    if (isGas) {
      datasets.push({
        label: 'Gas Cost',
        data: moList.map((mo) => +(gasByMo[mo]?.cost || 0).toFixed(2)),
        backgroundColor: 'rgba(245,130,30,0.9)',
        borderColor: 'rgba(245,130,30,1)',
        borderWidth: 0,
        stack: 'cost',
      });
    }
    if (isWater) {
      datasets.push({
        label: 'Water Cost',
        data: moList.map((mo) => +(waterByMo[mo]?.cost || 0).toFixed(2)),
        backgroundColor: 'rgba(50,220,140,0.8)',
        borderColor: 'rgba(50,220,140,1)',
        borderWidth: 0,
        stack: 'cost',
      });
    }
    if (isPropane) {
      datasets.push({
        label: 'Propane Cost',
        data: moList.map((mo) => +(propaneByMo[mo]?.cost || 0).toFixed(2)),
        backgroundColor: 'rgba(245,130,30,0.9)',
        borderColor: 'rgba(245,130,30,1)',
        borderWidth: 0,
        stack: 'cost',
      });
    }

    _maCharts['mddCostChart'] = new Chart(canvas, {
      type: 'bar',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            display: true,
            position: 'top',
            labels: { color: SharedCharts.textColor(), font: { size: 11 }, boxWidth: 14, padding: 14 },
          },
          tooltip: {
            callbacks: {
              label: (ctx) => (ctx.parsed.y > 0 ? ' ' + ctx.dataset.label + ': ' + _udFmtDollarChart(ctx.parsed.y) : null),
              footer: (items) => {
                const t = items.reduce((s, i) => s + i.parsed.y, 0);
                return t > 0 ? 'Total: ' + _udFmtDollarChart(t) : '';
              },
            },
          },
        },
        scales: {
          x: {
            stacked: true,
            ticks: { color: SharedCharts.textColor(), font: { size: 11 } },
            grid: { color: 'rgba(255,255,255,0.10)' },
          },
          y: {
            stacked: true,
            ticks: {
              color: SharedCharts.textColor(),
              font: { size: 10 },
              callback: (v) => '$' + v.toLocaleString('en-US', { maximumFractionDigits: 0 }),
            },
            grid: { color: 'rgba(255,255,255,0.12)' },
            title: { display: true, text: 'Dollars Spent', color: SharedCharts.textColor(), font: { size: 11 } },
          },
        },
      },
    });
  });

  // ── Draw Load Factor chart (electric only) ──
  if (isElec) {
    requestAnimationFrame(() => {
      const lfCanvas = document.getElementById('mddLoadFactorChart');
      if (!lfCanvas) return;
      if (_maCharts['mddLoadFactorChart']) {
        _maCharts['mddLoadFactorChart'].destroy();
      }
      const MONTHS_S = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const lfLabels = moList.map((mo) => MONTHS_S[mo]);
      const lfData = moList.map((mo) => {
        const e = elecByMo[mo];
        if (!e || !e.demandKW || e.demandKW <= 0 || !e.normDays || e.normDays <= 0 || !e.kwh || e.kwh <= 0) return null;
        return +(eaLoadFactor(e.kwh, e.demandKW, 24 * e.normDays) * 100).toFixed(2);
      });

      _maCharts['mddLoadFactorChart'] = new Chart(lfCanvas, {
        type: 'bar',
        data: {
          labels: lfLabels,
          datasets: [
            {
              label: 'Load Factor %',
              data: lfData,
              backgroundColor: 'rgba(147,100,255,0.75)',
              borderColor: 'rgba(147,100,255,1)',
              borderWidth: 1,
              borderRadius: 3,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: {
              display: false,
            },
            tooltip: {
              callbacks: {
                label: (ctx) => (ctx.parsed.y != null ? ' Load Factor: ' + ctx.parsed.y.toFixed(2) + '%' : null),
              },
            },
          },
          scales: {
            x: {
              ticks: { color: SharedCharts.textColor(), font: { size: 10 } },
              grid: { color: 'rgba(255,255,255,0.10)' },
            },
            y: {
              beginAtZero: true,
              max: 100,
              ticks: {
                color: SharedCharts.textColor(),
                font: { size: 10 },
                callback: (v) => v + '%',
              },
              grid: { color: 'rgba(255,255,255,0.12)' },
              title: {
                display: true,
                text: 'Load Factor %',
                color: SharedCharts.textColor(),
                font: { size: 11 },
              },
            },
          },
        },
      });
    });
  }

  // ── Draw Minimum Hours chart (electric only) ──
  if (isElec) {
    requestAnimationFrame(() => {
      const mhCanvas = document.getElementById('mddMinHoursChart');
      if (!mhCanvas) return;
      if (_maCharts['mddMinHoursChart']) {
        _maCharts['mddMinHoursChart'].destroy();
      }
      const MONTHS_S = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const mhLabels = moList.map((mo) => MONTHS_S[mo]);
      const mhData = moList.map((mo) => {
        const e = elecByMo[mo];
        if (!e || !e.demandKW || e.demandKW <= 0 || !e.kwh || e.kwh <= 0) return null;
        return +(e.kwh / e.demandKW).toFixed(2);
      });

      _maCharts['mddMinHoursChart'] = new Chart(mhCanvas, {
        type: 'bar',
        data: {
          labels: mhLabels,
          datasets: [
            {
              label: 'Min Hours',
              data: mhData,
              backgroundColor: 'rgba(100,220,160,0.75)',
              borderColor: 'rgba(100,220,160,1)',
              borderWidth: 1,
              borderRadius: 3,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: {
              display: false,
            },
            tooltip: {
              callbacks: {
                label: (ctx) => (ctx.parsed.y != null ? ' Min Hours: ' + ctx.parsed.y.toFixed(2) + ' hours' : null),
              },
            },
          },
          scales: {
            x: {
              ticks: { color: SharedCharts.textColor(), font: { size: 10 } },
              grid: { color: 'rgba(255,255,255,0.10)' },
            },
            y: {
              beginAtZero: true,
              ticks: {
                color: SharedCharts.textColor(),
                font: { size: 10 },
                callback: (v) => v + ' hours',
              },
              grid: { color: 'rgba(255,255,255,0.12)' },
              title: {
                display: true,
                text: 'Hours',
                color: SharedCharts.textColor(),
                font: { size: 11 },
              },
            },
          },
        },
      });
    });
  }
}

/* ══════════════════════════════════════════════
         BUILDING-LEVEL PERFORMANCE PANE
         Calls renderPerfPane for each meter — exact
         same data pipeline as the meter Performance tab
      ══════════════════════════════════════════════ */
let _bpBaselineByCalMo = null;
let _bpActualSavingsByYM = null; // {YYYY-MM: savings} of the pane's building
let _bpYear = ''; // the year of the monthly view (the list "Savings year", shown from the second year with savings on); '' = the newest year
let _bpBldgId = null;
// Actual savings for a set of months: a period presented to the client uses the presented figure
// (totalSavingsWithPresented, computations/savings.js); every other month is the current value.
function _bpActSavFor(yms) {
  const byYM = _bpActualSavingsByYM || {};
  return billableSavingsWithPresented(_bpPane.projId, yms, { [_bpBldgId]: byYM }).byBldg[_bpBldgId];
}
let _bpFirstSavingsYearStart = null; // January of the first year with savings: Year 1 Q1 of the quarterly view is January to March, like its baseline months
let _bpMsrSavByMo = null; // measure-based monthly savings for Building Performance (null = use savPct fallback)
let _bspBaselineByCalMo = null;
let _bspMsrSavByMo = null; // measure-based monthly savings for Building Savings Projection (null = use savPct fallback)
// The building and project of the pane on screen. renderProjUDBody restores udSelProjId/udSelBldgId
// right after render, so the input handlers (bpSave, bspSave, recalc) must not read those globals.
let _bpPane = null; // { b, projId } of the Building Performance pane
let _bspPane = null; // { b, projId } of the Savings Projection pane

// The baseline cost per calendar month (0-11) of one building for its two panels (Building Performance, Building Savings Projection): the
// ONE owner (aggBaseMoMapForBldgs), the same figures as Energy Graphics and the project panels (Matt 2026-12-01: no other figure is a baseline).
function _bldgBaselineByCalMo(b, projId) {
  const byMo = aggBaseMoMapForBldgs([b], getProjectCostBasis(projId), projId);
  return Array.from({ length: 12 }, (_, mo) => byMo[mo] || 0);
}
// The text of a building whose baseline is $0. A building can have baseline months and no meter in the savings baseline: the text says which.
function _bldgNoBaselineHtml(b, lastStep) {
  const leftOut = (b.meters || []).some((m) => m.baseline && (m.baseline.months || []).length >= 3);
  const title = leftOut ? 'No meter of this building is in the savings baseline' : 'No baseline data yet';
  const text = leftOut
    ? 'Its meters are marked "Not in baseline", or the project does not calculate savings for their utility. The Baseline Data panel shows their use and cost.'
    : `To see results, you need to:<br>
              1. Add utility bills to at least one meter (Utility Data tab)<br>
              2. Set baseline months on each meter (click a meter, then the Baseline tab)${lastStep ? '<br>' + lastStep : ''}`;
  return `
          <div style="background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:16px 20px;margin-bottom:18px">
            <div style="font-size:13px;font-weight:700;color:var(--em);margin-bottom:6px">${title}</div>
            <div style="font-size:12px;color:var(--text2);line-height:1.6">
              ${text}
            </div>
          </div>`;
}

function renderBldgPerfPane(pane, b) {
  _bpPane = { b, projId: udSelProjId };
  if (!b) {
    pane.innerHTML = '<div class="ud-empty">No building selected</div>';
    return;
  }

  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // ── Baseline spend per calendar month ──
  _bpBaselineByCalMo = _bldgBaselineByCalMo(b, _bpPane.projId);

  // ── Projected spend per calendar month — from BSP saved config ──
  const savPct = getBspCfg(b).savingsPct / 100; // one reader
  _bpMsrSavByMo = getBldgMeasureSavingsByMo(udSelProjId, b.id);

  // ── Actual savings per calendar month ──
  // Sum Total Cost Savings from each meter's Performance tab (same values shown there)
  const actualSavingsByYM = {}; // keyed by YYYY-MM: a calendar month of two years never adds up
  // a67db8ce (2026-09-09 savings-integrity investigation): months where a meter's displayed
  // savings is a false $0 because the rate could not be resolved — collected here so the
  // Building Performance pane can show one visible warning naming every affected meter/month
  // instead of the total silently absorbing it. Only surfaced when the meter's own monthly
  // total really is $0 (byYM[ym] === 0) — a month with a real partial dollar figure from one
  // working rate is not a false zero and is left alone.
  const _bpIncomplete = [];
  (b.meters || []).forEach((m) => {
    if (isBaselineExcluded(udSelProjId, m.id)) return;
    if (!(m.baseline?.months?.length >= 3)) return;
    const mbills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
    const mincl = m.inclusive !== false;
    const _mSavResult = getMeterSavings(m, mbills, mincl, udSelProjId, b.id);
    Object.entries(_mSavResult.byYM).forEach(([ym, v]) => {
      actualSavingsByYM[ym] = (actualSavingsByYM[ym] || 0) + v;
    });
    Object.entries(_mSavResult.incompleteYM || {}).forEach(([ym, info]) => {
      if (info.weather) return; // waiting for weather: shown as "Waiting for weather data", not as a rate warning
      if (_mSavResult.byYM[ym] === 0) _bpIncomplete.push({ meter: m.name || m.id, ym, reason: info.reason });
    });
  });
  const _bpIncompleteHTML = _bpIncomplete.length
    ? '<div style="margin-bottom:14px;padding:10px 14px;background:rgba(230,126,34,0.12);border:1px solid var(--warn,#e67e22);border-radius:8px;font-size:12px;color:var(--warn,#e67e22)">' +
      '<strong>⚠ ' +
      _bpIncomplete.length +
      ' month' +
      (_bpIncomplete.length !== 1 ? 's' : '') +
      ' excluded from savings — data incomplete:</strong><ul style="margin:6px 0 0 18px;padding:0">' +
      _bpIncomplete.map((x) => '<li>' + _escHtml(x.meter) + ' — ' + _escHtml(x.ym) + ' (' + _escHtml(x.reason) + ')</li>').join('') +
      '</ul></div>'
    : '';
  _bpActualSavingsByYM = actualSavingsByYM;
  _bpBldgId = b.id;
  const _ymKeys = Object.keys(actualSavingsByYM).sort();
  _bpFirstSavingsYearStart = _ymKeys.length > 0 ? _ymKeys[0].slice(0, 4) + '-01' : null;
  _bpYear = '';
  const _bpYears = monthsOfOneYear(_ymKeys, _bpYear);

  // ── Saved settings ──
  const storeKey = 'bldgperf_cfg_' + (b.id || b.name);
  const cfg = DB.get(storeKey, {});
  const defCscMode = cfg.cscMode ?? 'pct'; // 'pct' or 'fixed'
  // CSC share: read from getProjectContract (Project Settings), shown read-only below
  const projMeta = projects.find((p) => p.id === udSelProjId);
  const defCscPct = getProjectContract(projMeta).cscPct ?? 0;
  const _showCsc = getProjectContract(projMeta).cscPct !== null; // fixed project / no contract: no CSC rows
  const defCscFixed = cfg.cscFixed ?? 500;
  const defYears = cfg.years ?? 3;
  // Fall back to project-level escalation if building has no custom override
  const defEscPct = cfg._customEsc ? cfg.escPct : (projMeta?.escalation ?? cfg.escPct ?? 3);
  const defView = cfg.view ?? 'monthly';

  // Sync global view/mode state from saved config so bpRecalc uses correct values
  _bpView = defView;
  _bpMode = defCscMode;

  const _bpMsrCount = _bpMsrSavByMo
    ? (projects.find((x) => x.id === udSelProjId)?.savingsData?.measures || []).filter(
        (m) => m.bldgId === b.id && m.selected !== false,
      ).length
    : 0;
  const _bpSourceLabel = _bpMsrSavByMo
    ? '<div style="font-size:10px;color:var(--accent);margin-top:2px">\u{1F4CA} Source: Energy Savings Measures (' +
      _bpMsrCount +
      ' measure' +
      (_bpMsrCount !== 1 ? 's' : '') +
      ')</div>'
    : '<div style="font-size:10px;color:var(--text3);margin-top:2px">\u{1F4CA} Source: Savings %</div>';

  pane.innerHTML = `
          <div style="margin-bottom:14px">
            <div style="font-size:16px;font-weight:800;font-family:var(--head);letter-spacing:-.01em">💡 ${_escHtml(b.name)} — Building Performance</div>
            <div style="font-size:12px;color:var(--text2);margin-top:3px">Baseline of the meters in the savings baseline · projected values from Building Savings Projection settings</div>
            ${_bpSourceLabel}
          </div>
          ${_bpIncompleteHTML}

          <!-- Controls -->
          <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin-bottom:18px;background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:13px 16px">
            <!-- CSC mode toggle -->
            <div style="display:${_showCsc ? 'flex' : 'none'};flex-direction:column;gap:4px">
              <label style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px">CSC Compensation Mode</label>
              <div style="display:flex;gap:4px">
                <button id="bp-mode-pct" onclick="bpSetMode('pct')"
                  style="font-family:var(--font);font-size:11px;font-weight:600;padding:5px 10px;border-radius:5px;border:1px solid var(--border);cursor:pointer;background:${defCscMode === 'pct' ? 'var(--em)' : 'transparent'};color:${defCscMode === 'pct' ? '#05080f' : 'var(--text2)'}">% of Current Savings</button>
                <button id="bp-mode-fixed" onclick="bpSetMode('fixed')"
                  style="font-family:var(--font);font-size:11px;font-weight:600;padding:5px 10px;border-radius:5px;border:1px solid var(--border);cursor:pointer;background:${defCscMode === 'fixed' ? 'var(--em)' : 'transparent'};color:${defCscMode === 'fixed' ? '#05080f' : 'var(--text2)'}">Fixed Monthly Cost</button>
              </div>
            </div>
            <!-- CSC % input (shown in pct mode) -->
            <div id="bp-csc-pct-wrap" style="display:${_showCsc && defCscMode === 'pct' ? 'flex' : 'none'};flex-direction:column;gap:4px">
              <label style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px">CSC Compensation %</label>
              <input id="bp-cscpct" type="number" value="${defCscPct}" min="0" max="100" step="0.1" readonly title="Set in Project Settings"
                style="width:80px;font-family:var(--mono);font-size:13px;color:var(--em);background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:5px 8px;outline:none">
            </div>
            <!-- Fixed $ input (shown in fixed mode) -->
            <div id="bp-csc-fixed-wrap" style="display:${_showCsc && defCscMode === 'fixed' ? 'flex' : 'none'};flex-direction:column;gap:4px">
              <label style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px">Fixed Monthly Cost $</label>
              <input id="bp-cscfixed" type="number" value="${defCscFixed}" min="0" step="1" oninput="bpChanged()"
                style="width:100px;font-family:var(--mono);font-size:13px;color:var(--em);background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:5px 8px;outline:none">
            </div>
            <!-- Years -->
            <div style="display:flex;flex-direction:column;gap:4px">
              <label style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px">Years</label>
              <select id="bp-years" onchange="bpChanged()" style="font-family:var(--mono);font-size:13px;color:var(--text);background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:5px 8px;outline:none">
                ${[1, 2, 3, 4, 5].map((y) => `<option value="${y}"${y === defYears ? ' selected' : ''}>${y} Year${y > 1 ? 's' : ''}</option>`).join('')}
              </select>
            </div>
            <!-- Escalation rate -->
            <div style="display:flex;flex-direction:column;gap:4px">
              <label style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px">Utility Escalation %/Year</label>
              <input id="bp-escpct" type="number" value="${defEscPct}" min="0" max="20" step="0.1" oninput="bpChanged()"
                style="width:80px;font-family:var(--mono);font-size:13px;color:var(--em);background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:5px 8px;outline:none">
            </div>
            <!-- View -->
            <div style="display:flex;flex-direction:column;gap:4px">
              <label style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px">View</label>
              <div style="display:flex;gap:4px">
                <button id="bp-v-monthly" onclick="bpSetView('monthly')"
                  style="font-family:var(--font);font-size:11px;font-weight:600;padding:5px 10px;border-radius:5px;border:1px solid var(--border);cursor:pointer;background:${defView === 'monthly' ? 'var(--em)' : 'transparent'};color:${defView === 'monthly' ? '#05080f' : 'var(--text2)'}">Monthly</button>
                <button id="bp-v-quarterly" onclick="bpSetView('quarterly')"
                  style="font-family:var(--font);font-size:11px;font-weight:600;padding:5px 10px;border-radius:5px;border:1px solid var(--border);cursor:pointer;background:${defView === 'quarterly' ? 'var(--em)' : 'transparent'};color:${defView === 'quarterly' ? '#05080f' : 'var(--text2)'}">Quarterly</button>
              </div>
            </div>
            <!-- Savings year (monthly view, from the second year with savings on) -->
            <div id="bp-year-wrap" style="display:none;flex-direction:column;gap:4px">
              <label for="bp-year" style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px">Savings year</label>
              <select id="bp-year" onchange="_bpYear = this.value; bpRecalc()" style="font-family:var(--mono);font-size:13px;color:var(--text);background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:5px 8px">
                ${_bpYears.years.map((year) => `<option value="${year}"${year === _bpYears.year ? ' selected' : ''}>${year}</option>`).join('')}
              </select>
            </div>
            <button onclick="bpApplyToAllBuildings()" style="font-family:var(--font);font-size:11px;font-weight:600;padding:7px 12px;border-radius:7px;border:1px solid var(--border);cursor:pointer;background:var(--s3);color:var(--text2);align-self:flex-end" title="Apply these settings to all buildings in this project">📋 Apply to All Buildings</button>
          </div>

          <!-- Results -->
          <div id="bp-results"></div>`;

  // Caller (line 13819) handles bpRecalc() after DOM append
}

let _bpView = 'monthly';
let _bpMode = 'pct';

function bpSetView(v) {
  _bpView = v;
  ['monthly', 'quarterly'].forEach((vv) => {
    const btn = document.getElementById('bp-v-' + vv);
    if (!btn) return;
    btn.style.background = vv === v ? 'var(--em)' : 'transparent';
    btn.style.color = vv === v ? '#05080f' : 'var(--text2)';
  });
  bpChanged();
}

function bpSetMode(m) {
  _bpMode = m;
  ['pct', 'fixed'].forEach((mm) => {
    const btn = document.getElementById('bp-mode-' + mm);
    if (!btn) return;
    btn.style.background = mm === m ? 'var(--em)' : 'transparent';
    btn.style.color = mm === m ? '#05080f' : 'var(--text2)';
  });
  const pw = document.getElementById('bp-csc-pct-wrap');
  const fw = document.getElementById('bp-csc-fixed-wrap');
  if (pw) pw.style.display = m === 'pct' ? 'flex' : 'none';
  if (fw) fw.style.display = m === 'fixed' ? 'flex' : 'none';
  bpChanged();
}

function bpApplyToAllBuildings() {
  const cscMode = _bpMode;
  const cscPct = parseFloat(document.getElementById('bp-cscpct')?.value || 0);
  const cscFixed = parseFloat(document.getElementById('bp-cscfixed')?.value || 0);
  const years = parseInt(document.getElementById('bp-years')?.value || 3);
  const escPct = parseFloat(document.getElementById('bp-escpct')?.value || 0);
  const bldgs = getUDBldgs(_bpPane ? _bpPane.projId : null);
  if (!bldgs.length) return;
  const settings = { cscMode, cscFixed, years, escPct, _customEsc: true };
  let count = 0;
  bldgs.forEach((b) => {
    const key = 'bldgperf_cfg_' + (b.id || b.name);
    try {
      const existing = DB.get(key, {});
      DB.set(key, { ...existing, ...settings });
      count++;
    } catch (e) {}
  });
  showToast(
    'Applied settings to ' +
      count +
      ' building' +
      (count !== 1 ? 's' : '') +
      ' (CSC ' +
      (cscMode === 'pct' ? cscPct + '%' : '$' + cscFixed + ' per month') +
      ', ' +
      years +
      (years === 1 ? ' year, ' : ' years, ') +
      escPct +
      '% esc)',
    'success',
  );
}

// Saves the Building Performance settings from the pane fields. Called from the
// user's edits only (inputs, view and mode buttons), never from render: opening
// the pane writes nothing. Fields the pane does not edit are kept.
function bpSave() {
  const b = _bpPane && _bpPane.b;
  if (!b || !document.getElementById('bp-escpct')) return;
  const storeKey = 'bldgperf_cfg_' + (b.id || b.name);
  const escPctIn = parseFloat(document.getElementById('bp-escpct')?.value || 0);
  const _projEsc = projects.find((p) => p.id === _bpPane.projId)?.escalation ?? 3;
  const cfg = Object.assign({}, DB.get(storeKey, {}), {
    cscMode: _bpMode,
    cscFixed: parseFloat(document.getElementById('bp-cscfixed')?.value || 0),
    years: parseInt(document.getElementById('bp-years')?.value || 3),
    escPct: escPctIn,
    view: _bpView,
  });
  delete cfg.moBase;
  cfg._customEsc = escPctIn !== _projEsc ? true : undefined;
  DB.set(storeKey, cfg);
}
function bpChanged() {
  bpSave();
  bpRecalc();
}

function bpRecalc() {
  const cscMode = _bpMode;
  const _projId = _bpPane ? _bpPane.projId : null;
  const _showCsc = getProjectContract(projects.find((p) => p.id === _projId)).cscPct !== null;
  const cscPct = parseFloat(document.getElementById('bp-cscpct')?.value || 0) / 100;
  const cscFixed = parseFloat(document.getElementById('bp-cscfixed')?.value || 0);
  const years = parseInt(document.getElementById('bp-years')?.value || 3);
  const escPct = parseFloat(document.getElementById('bp-escpct')?.value || 0) / 100;
  const view = _bpView;
  const moBase = _bpBaselineByCalMo || Array(12).fill(0);
  const annBase = moBase.reduce((s, v) => s + v, 0);

  const b = _bpPane ? _bpPane.b : null; // the pane's building; settings are saved by bpSave (user edits only)

  // Projected spend from the Savings Projection settings (one reader: getBspCfg)
  const savPct = (b ? getBspCfg(b, projects.find((p) => p.id === _projId)).savingsPct : 0) / 100;
  const _msrSavByMo = _bpMsrSavByMo;
  const _useMeasures = !!_msrSavByMo;
  // 2026-09-15 (SA-gate fix): the manual "savings %" projection fallback (used when no
  // measures exist) never checked the project's `sa` (Service Agreement #). Same gate as
  // getMeterSavings/getBldgMeasureSavingsByMo — no contract means no projected savings.
  const _hasContract = projHasContract(_projId);

  // Current savings: the monthly view shows one year (monthsOfOneYear), the quarterly view every year with savings.
  const allYms = Object.keys(_bpActualSavingsByYM || {}).sort();
  const hasActual = allYms.length > 0;
  const savYear = monthsOfOneYear(allYms, _bpYear);
  const shownYms = view === 'monthly' ? savYear.yms : allYms;
  const shownYears = view === 'monthly' ? 1 : Math.max(1, savYear.years.length);
  const yearWord = view === 'monthly' && savYear.years.length > 1 ? ' ' + savYear.year : '';
  const actByMo = {};
  savYear.yms.forEach((ym) => (actByMo[Number(ym.slice(5, 7)) - 1] = _bpActualSavingsByYM[ym]));
  const yearWrap = document.getElementById('bp-year-wrap');
  if (yearWrap) yearWrap.style.display = yearWord ? 'flex' : 'none';

  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const $f = (v) =>
    v != null ? '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
  const $fc = (v) => (v != null ? (v < 0 ? '-' : '') + $f(v) : '—');
  const $cs = (v, force) => {
    if (v == null && !force) return '<span style="color:var(--text3)">—</span>';
    if (v == null) v = 0;
    const c = savingsSignColor(v, 2, 'var(--em)', 'var(--danger)', 'var(--text)');
    return `<span style="color:${c}">${savingsSign(v, 2, true)}${$f(v)}</span>`;
  };

  // Build columns
  let cols = [];
  if (view === 'monthly') {
    for (let mo = 0; mo < 12; mo++) cols.push({ label: MONTH_NAMES[mo], mo });
    cols.push({ label: 'Total', isTotal: true });
  } else {
    // Quarterly view: Year 1 is the calendar year of the first savings, so each quarter holds the same three calendar months as its
    // baseline, and Year 2 Q1 holds other months than Year 1 Q1.
    const firstYm = _bpFirstSavingsYearStart;
    for (let yr = 0; yr < years; yr++) {
      for (let q = 0; q < 4; q++) {
        const calMos = [q * 3, q * 3 + 1, q * 3 + 2]; // calendar month indices (for baseline)
        const offset = yr * 12 + q * 3;
        // Compute the actual YYYY-MM strings this quarter represents
        const yms = firstYm ? [addMonth(firstYm, offset), addMonth(firstYm, offset + 1), addMonth(firstYm, offset + 2)] : null;
        cols.push({ label: `Y${yr + 1} Q${q + 1}`, mos: calMos, yms, yr });
      }
    }
    cols.push({ label: 'Total', isTotal: true });
  }

  function colBaseQ(col) {
    if (col.isTotal) {
      let tot = 0;
      for (let yr = 0; yr < years; yr++) tot += annBase * Math.pow(1 + escPct, yr);
      return tot;
    }
    if (col.mos) {
      const factor = Math.pow(1 + escPct, col.yr || 0);
      return col.mos.reduce((s, mo) => s + moBase[mo], 0) * factor;
    }
    return (moBase[col.mo] || 0) * Math.pow(1 + escPct, col.yr || 0);
  }
  function getBase(col) {
    if (view === 'monthly') return col.isTotal ? annBase : moBase[col.mo] || 0;
    return colBaseQ(col);
  }
  const getProjSav = (col) => {
    if (_useMeasures) {
      if (col.isTotal) return _msrSavByMo.reduce((s, v) => s + v, 0);
      if (col.mo !== undefined) return _msrSavByMo[col.mo] || 0;
      if (col.mos) return col.mos.reduce((s, mo) => s + (_msrSavByMo[mo] || 0), 0);
      return 0;
    }
    return _hasContract ? getBase(col) * savPct : 0;
  };
  // Months with no weather yet block their quarter: no savings figure (weatherWaitingMonths, computations/savings.js).
  const _bpWaitYms = hasActual ? weatherWaitingMonths(_projId, shownYms) : [];
  const _bpWaitMo = new Set(_bpWaitYms.map((y) => Number(y.slice(5, 7)) - 1));
  function colWaiting(col) {
    if (!hasActual || col.isTotal) return false;
    if (col.yms) return weatherWaitingMonths(_projId, col.yms.filter(Boolean)).length > 0;
    return col.mo !== undefined && _bpWaitMo.has(col.mo);
  }
  const _bpWaitCell = (isLast) =>
    `<td title="Waiting for weather data" style="padding:7px 10px;text-align:right;font-size:12px;color:var(--text2);border:1px solid var(--border);background:${isLast ? 'var(--s1)' : 'transparent'};white-space:nowrap">Waiting for weather</td>`;
  function getActSav(col) {
    if (!hasActual) return null;
    if (colWaiting(col)) return null;
    if (col.isTotal) {
      return _bpActSavFor(shownYms);
    }
    if (col.yms) {
      // Quarterly view: use YYYY-MM keyed data so Year 2 Q1 != Year 1 Q1
      const actByYM2 = _bpActualSavingsByYM || {};
      const ymsWithData = col.yms.filter((ym) => ym && ym in actByYM2);
      if (ymsWithData.length === 0) return null;
      if (ymsWithData.length < col.yms.length) return null; // partial or future quarter
      return _bpActSavFor(col.yms);
    }
    if (col.mos) {
      // Fallback for monthly-style quarters (no YM anchor available)
      const monthsWithData = col.mos.filter((mo) => mo in actByMo);
      if (monthsWithData.length === 0) return null;
      if (monthsWithData.length < col.mos.length) return null;
      return col.mos.reduce((s, mo) => s + actByMo[mo], 0);
    }
    return actByMo[col.mo] ?? null;
  }
  function getCscVal(col) {
    const act = getActSav(col);
    if (act == null) return null;
    // fixed mode: fixed per month × number of months in col
    const nMos = col.isTotal ? (view === 'monthly' ? 12 : 12 * years) : col.mos ? col.mos.length : 1;
    return computeCscSplit(act, cscPct * 100, cscMode, cscFixed, nMos).csc; // the ONE CSC split (computations/csc.js): no share of a negative quarter
  }
  function getCliVal(col) {
    const act = getActSav(col);
    const csc = getCscVal(col);
    if (act == null || csc == null) return null;
    return act - csc;
  }

  // Row definitions
  const annActSav = hasActual ? _bpActSavFor(shownYms) : null;
  const annProjSav = _useMeasures ? _msrSavByMo.reduce((s, v) => s + v, 0) : _hasContract ? annBase * savPct : 0;
  const projPct = annBase > 0 ? ((annProjSav / annBase) * 100).toFixed(0) + '%' : null;
  const actPct = hasActual && annBase > 0 ? ((annActSav / (annBase * shownYears)) * 100).toFixed(1) + '%' : null;

  const thS =
    'padding:7px 10px;text-align:right;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:var(--text2);background:var(--s1);border:1px solid var(--border2);white-space:nowrap';
  const colHdrs = cols.map((c) => `<th style="${thS}">${c.label}</th>`).join('');

  let yearHdr = '';
  if (view === 'quarterly') {
    yearHdr = '<tr style="background:var(--s1)"><th style="border:1px solid var(--border2)"></th>';
    for (let yr = 0; yr < years; yr++)
      yearHdr += `<th colspan="4" style="text-align:center;padding:5px;font-size:11px;font-weight:700;color:var(--text);border:1px solid var(--border2);border-bottom:2px solid var(--em)">Year ${yr + 1}</th>`;
    yearHdr +=
      '<th style="border:1px solid var(--border2)"></th><th style="border:1px solid var(--border2)"></th></tr>';
  }

  // Row builder — % col now AFTER Total col
  const tdS = (color, isLast) =>
    `padding:7px 10px;text-align:right;font-family:var(--mono);font-size:12px;color:${color};font-weight:${isLast ? '700' : '400'};border:1px solid var(--border);background:${isLast ? 'var(--s1)' : 'transparent'};white-space:nowrap`;

  function makeRow(label, color, colFn, pctFn) {
    const cells = cols
      .map((col, i) => {
        const isLast = i === cols.length - 1;
        if (colWaiting(col)) return _bpWaitCell(isLast);
        const v = colFn(col);
        const disp = v == null ? '<span style="color:var(--text3)">—</span>' : $cs(v);
        return `<td style="${tdS(v == null ? 'var(--text3)' : savingsSignColor(v, 2, 'var(--em)', 'var(--danger)', 'var(--text)'), isLast)}">${disp}</td>`;
      })
      .join('');
    const pctLabel = typeof pctFn === 'function' ? pctFn() : pctFn;
    const pctCell =
      pctLabel != null
        ? `<td style="padding:7px 10px;text-align:center;font-family:var(--mono);font-size:12px;color:${color};font-weight:700;border:1px solid var(--border)">${pctLabel}</td>`
        : `<td style="border:1px solid var(--border)"></td>`;
    return `<tr><td style="padding:7px 12px;font-size:12px;font-weight:600;color:${color};white-space:nowrap;border:1px solid var(--border);background:var(--s1)">${label}</td>${cells}${pctCell}</tr>`;
  }

  function makeRegRow(label, color, colFn, pctLabel, waitAware) {
    const cells = cols
      .map((col, i) => {
        const isLast = i === cols.length - 1;
        if (waitAware && colWaiting(col)) return _bpWaitCell(isLast);
        const v = colFn(col);
        return `<td style="${tdS(isLast ? color : 'var(--text)', isLast)}">${$fc(v)}</td>`;
      })
      .join('');
    const pctCell =
      pctLabel != null
        ? `<td style="padding:7px 10px;text-align:center;font-family:var(--mono);font-size:12px;color:${color};font-weight:700;border:1px solid var(--border)">${pctLabel}</td>`
        : `<td style="border:1px solid var(--border)"></td>`;
    return `<tr><td style="padding:7px 12px;font-size:12px;font-weight:600;color:${color};white-space:nowrap;border:1px solid var(--border);background:var(--s1)">${label}</td>${cells}${pctCell}</tr>`;
  }

  // Actual Utility Savings % row: per-month actual savings / per-month baseline
  function makeActPctRow() {
    if (!hasActual) return '';
    const cells = cols
      .map((col, i) => {
        const isLast = i === cols.length - 1;
        if (colWaiting(col)) return _bpWaitCell(isLast);
        const act = getActSav(col);
        const base = getBase(col);
        const pct = act != null && base > 0 ? (act / base) * 100 : null;
        const disp =
          pct == null
            ? '<span style="color:var(--text3)">—</span>'
            : `<span style="color:${savingsSignColor(pct, 1, 'var(--em)', 'var(--danger)', 'var(--text)')}">${savingsSign(pct, 1, true)}${Math.abs(pct).toFixed(1)}%</span>`;
        return `<td style="padding:7px 10px;text-align:right;font-family:var(--mono);font-size:12px;border:1px solid var(--border);background:${isLast ? 'var(--s1)' : 'transparent'};white-space:nowrap">${disp}</td>`;
      })
      .join('');
    return `<tr><td style="padding:7px 12px;font-size:12px;font-weight:600;color:var(--text2);white-space:nowrap;border:1px solid var(--border);background:var(--s1)">Actual Utility Savings $ %</td>${cells}<td style="border:1px solid var(--border)"></td></tr>`;
  }

  const tableRows =
    makeRegRow('Baseline Utility Spend $', 'var(--text)', (col) => getBase(col), null) +
    makeRegRow('Projected Utility Spend $', 'var(--sky)', (col) => getBase(col) - getProjSav(col), null) +
    makeRegRow('Projected Utility Savings $', 'var(--em)', (col) => getProjSav(col), projPct) +
    (hasActual
      ? makeRegRow(
          'Actual Utility Spend $',
          'var(--text)',
          (col) => {
            const sav = getActSav(col);
            return sav != null ? getBase(col) - sav : null;
          },
          null,
          true,
        )
      : '') +
    (hasActual
      ? makeRow(
          'Actual Utility Savings $',
          savingsSignColor(annActSav, 2, 'var(--em)', 'var(--danger)', 'var(--text)'),
          (col) => getActSav(col),
          actPct,
        )
      : '') +
    makeActPctRow() +
    (hasActual && _showCsc
      ? makeRow(
          'Client Utility Savings $',
          '#22c55e',
          (col) => getCliVal(col),
          cscMode === 'pct' ? (100 - cscPct * 100).toFixed(0) + '%' : null,
        )
      : '') +
    (hasActual && _showCsc
      ? makeRow(
          'CSC Utility Compensation $',
          'var(--em2)',
          (col) => getCscVal(col),
          cscMode === 'pct' ? (cscPct * 100).toFixed(0) + '%' : null,
        )
      : '');

  // Chart data — use projected spend, client savings, csc compensation
  const chartCols = cols.filter((c) => !c.isTotal);
  const chartLabels = JSON.stringify(chartCols.map((c) => c.label));
  const projSpendVals = JSON.stringify(chartCols.map((col) => getBase(col) - getProjSav(col)));
  const cliVals = JSON.stringify(chartCols.map((col) => (hasActual ? Math.max(0, getCliVal(col) || 0) : 0)));
  const cscVals = JSON.stringify(chartCols.map((col) => (hasActual ? Math.max(0, getCscVal(col) || 0) : 0)));
  // CSC cumulative
  let cum = 0;
  const cumVals = JSON.stringify(
    chartCols.map((col) => {
      cum += hasActual ? Math.max(0, getCscVal(col) || 0) : 0;
      return cum;
    }),
  );
  const showLine = view === 'quarterly';

  const annCsc = hasActual ? getCscVal({ isTotal: true }) || 0 : 0;
  const annCli = hasActual ? getCliVal({ isTotal: true }) || 0 : 0;

  const res = document.getElementById('bp-results');
  if (!res) return;
  res.innerHTML = `
          <!-- Summary stats (click any card to see formula) -->
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-bottom:18px">
            <div style="background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:12px 14px;cursor:pointer" onclick="showFormula(_fml('Annual Baseline','Sum of all meter baseline costs across 12 calendar months','${$f(annBase)}','<div style=\\'font-size:11px;color:var(--text2)\\'>Source: Meter Data → Normalized tab → regression-predicted costs for each baseline month</div>'),event)">
              <div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;font-weight:700;margin-bottom:4px">Annual Baseline <span style="font-size:9px;color:var(--em)">ℹ️</span></div>
              <div style="font-size:18px;font-weight:800;font-family:var(--head)">${$f(annBase)}</div>
            </div>
            <div style="background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:12px 14px;cursor:pointer" onclick="showFormula(_fml('Projected Savings','${_useMeasures ? 'Sum of Energy Savings Measures' : 'Annual Baseline × Savings %'}','${_useMeasures ? $f(annProjSav) : $f(annBase) + ' × ' + (savPct * 100).toFixed(1) + '% = ' + $f(annProjSav)}','<div style=\\'font-size:11px;color:var(--text2)\\'>${_useMeasures ? 'Source: Energy Savings Measures' : 'Savings %: from Building Savings Projection settings'}</div>'),event)">
              <div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;font-weight:700;margin-bottom:4px">Projected Savings <span style="font-size:9px;color:var(--em)">ℹ️</span></div>
              <div style="font-size:18px;font-weight:800;font-family:var(--head);color:var(--em)">${$f(annProjSav)}</div>
              <div style="font-size:11px;color:var(--text2);margin-top:2px">${projPct || ''} of baseline</div>
            </div>
            ${
              hasActual
                ? `
            <div style="background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:12px 14px;cursor:pointer" onclick="showFormula(_fml('Current Savings','Sum of (Baseline − Actual) × Rate for each meter per month','${$f(annActSav)}','<div style=\\'font-size:11px;color:var(--text2)\\'>Source: each meter\\'s Performance tab calculates monthly savings from regression baseline vs actual bills</div>'),event)">
              <div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;font-weight:700;margin-bottom:4px">Current Savings${yearWord} <span style="font-size:9px;color:var(--em)">ℹ️</span></div>
              <div style="font-size:18px;font-weight:800;font-family:var(--head);color:${savingsSignColor(annActSav, 2, 'var(--em)', 'var(--danger)', 'var(--text)')}">${savingsSign(annActSav, 2, true)}${$f(annActSav)}</div>
              <div style="font-size:11px;color:var(--text2);margin-top:2px">${actPct || ''} of baseline</div>
              ${_bpWaitYms.length ? `<div style="font-size:11px;color:var(--text2);margin-top:2px">Does not include ${_escHtml(weatherWaitingLabel(_bpWaitYms))}: waiting for weather data</div>` : ''}
            </div>
            ${_showCsc ? `
            <div style="background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:12px 14px;cursor:pointer" onclick="showFormula(_fml('CSC Compensation','${cscMode === 'pct' ? 'Current Savings × CSC %' : 'Fixed Monthly × 12'}','${cscMode === 'pct' ? $f(annActSav) + ' × ' + (cscPct * 100).toFixed(1) + '% = ' + $f(annCsc) : '$' + cscFixed.toFixed(2) + ' per month × 12 = ' + $f(annCsc)}','<div style=\\'font-size:11px;color:var(--text2)\\'>Mode: ${cscMode === 'pct' ? 'Percentage of Current Savings' : 'Fixed Monthly Cost'}</div>'),event)">
              <div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;font-weight:700;margin-bottom:4px">CSC Compensation <span style="font-size:9px;color:var(--em)">ℹ️</span></div>
              <div style="font-size:18px;font-weight:800;font-family:var(--head);color:var(--em2)">${$f(annCsc)}</div>
            </div>
            <div style="background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:12px 14px;cursor:pointer" onclick="showFormula(_fml('Client Savings','Current Savings − CSC Compensation','${$f(annActSav)} − ${$f(annCsc)} = ${$f(annCli)}','<div style=\\'font-size:11px;color:var(--text2)\\'>This is what the client keeps after CSC compensation</div>'),event)">
              <div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;font-weight:700;margin-bottom:4px">Client Savings <span style="font-size:9px;color:var(--em)">ℹ️</span></div>
              <div style="font-size:18px;font-weight:800;font-family:var(--head);color:var(--green)">${$f(annCli)}</div>
            </div>` : ''}
`
                : ''
            }
          </div>

          ${
            annBase === 0
              ? _bldgNoBaselineHtml(b, '3. Add post-baseline bills so actual savings can be calculated')
              : !hasActual
                ? `
          <div style="background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:16px 20px;margin-bottom:18px">
            <div style="font-size:13px;font-weight:700;color:var(--em);margin-bottom:6px">Baseline set — waiting for post-baseline bills</div>
            <div style="font-size:12px;color:var(--text2);line-height:1.6">
              The annual baseline is ${$f(annBase)}. Once you add utility bills for months after the baseline period,
              actual savings will appear here automatically.
            </div>
          </div>`
                : ''
          }

          <!-- Data table -->
          ${
            hasActual
              ? `<div style="overflow-x:auto;margin-bottom:20px;border:1px solid var(--border);border-radius:8px">
            <table style="border-collapse:collapse;width:100%;font-size:12px">
              <thead>
                ${yearHdr}
                <tr style="background:var(--s1)">
                  <th style="padding:7px 12px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:var(--text2);border:1px solid var(--border2)"></th>
                  ${colHdrs}
                  <th style="padding:7px 10px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:var(--text2);border:1px solid var(--border2)">%</th>
                </tr>
              </thead>
              <tbody>${tableRows}</tbody>
            </table>
          </div>`
              : ''
          }

          <!-- Chart -->
          ${
            hasActual
              ? `<div style="background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:16px">
            <canvas id="bpChart" height="90"></canvas>
          </div>`
              : ''
          }`;

  requestAnimationFrame(() => {
    const ctx = document.getElementById('bpChart');
    if (!ctx) return;
    if (ctx._chart) ctx._chart.destroy();
    const datasets = [
      {
        label: 'Projected Utility Spend $',
        data: JSON.parse(projSpendVals),
        backgroundColor: 'rgba(34,197,94,0.75)',
        stack: 's',
      },
      ...(!_showCsc ? [] : [{
        label: 'Client Utility Savings $',
        data: JSON.parse(cliVals),
        backgroundColor: 'rgba(20,184,166,0.85)',
        stack: 's',
      },
      {
        label: 'CSC Utility Compensation $',
        data: JSON.parse(cscVals),
        backgroundColor: 'rgba(59,130,246,0.85)',
        stack: 's',
      }]),
    ];
    if (showLine && _showCsc)
      datasets.push({
        label: 'CSC Cumulative $',
        data: JSON.parse(cumVals),
        type: 'line',
        borderColor: '#f97316',
        backgroundColor: 'transparent',
        borderWidth: 2.5,
        pointRadius: 3,
        pointBackgroundColor: '#f97316',
        tension: 0.35,
        stack: undefined,
        yAxisID: 'y',
      });
    ctx._chart = new Chart(ctx, {
      type: 'bar',
      data: { labels: JSON.parse(chartLabels), datasets },
      options: {
        responsive: true,
        plugins: { legend: { labels: { color: SharedCharts.textColor(), font: { size: 11 } } } },
        scales: {
          x: { ticks: { color: SharedCharts.textColor(), font: { size: 10 } }, grid: { color: 'rgba(255,255,255,.04)' } },
          y: {
            ticks: { color: SharedCharts.textColor(), font: { size: 10 }, callback: (v) => '$' + v.toLocaleString() },
            grid: { color: 'rgba(255,255,255,.06)' },
            stacked: true,
          },
        },
      },
    });
  });
}

function renderBldgSavProjPane(pane, b) {
  _bspPane = { b, projId: udSelProjId };
  if (!b) {
    pane.innerHTML = '<div class="ud-empty">No building selected</div>';
    return;
  }

  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const $f = (v) => '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  // ── Saved settings ──
  const projMeta2 = projects.find((p) => p.id === udSelProjId);
  const cfg = getBspCfg(b, projMeta2); // stored values with the defaults filled in (one reader)
  const defSavingsPct = cfg.savingsPct;
  const defClientPct = cfg.clientPct;
  // CSC share: read from getProjectContract (Project Settings), shown read-only below
  const defCscPct = getProjectContract(projMeta2).cscPct ?? 0;
  const _showCsc = getProjectContract(projMeta2).cscPct !== null;
  const defYears = cfg.years;
  const defEscPct = cfg.escPct;
  const defView = cfg.view;

  // Sync global view state from saved config so bspRecalc uses correct values
  _bspView = defView;

  // Store for use by bspRecalc (called outside this function)
  _bspBaselineByCalMo = _bldgBaselineByCalMo(b, _bspPane.projId);
  _bspMsrSavByMo = getBldgMeasureSavingsByMo(udSelProjId, b.id);
  const moBase = _bspBaselineByCalMo;

  // ── Source indicator ──
  const _bspMsrCount = _bspMsrSavByMo
    ? (projects.find((x) => x.id === udSelProjId)?.savingsData?.measures || []).filter(
        (m) => m.bldgId === b.id && m.selected !== false,
      ).length
    : 0;
  const _bspSourceLabel = _bspMsrSavByMo
    ? '<div style="font-size:10px;color:var(--accent);margin-top:2px">\u{1F4CA} Source: Energy Savings Measures (' +
      _bspMsrCount +
      ' measure' +
      (_bspMsrCount !== 1 ? 's' : '') +
      ')</div>'
    : '<div style="font-size:10px;color:var(--text3);margin-top:2px">\u{1F4CA} Source: Savings %</div>';

  // ── Render UI ──
  pane.innerHTML = `
          <div style="margin-bottom:16px;display:flex;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;gap:12px">
            <div>
              <div style="font-size:16px;font-weight:800;font-family:var(--head);letter-spacing:-.01em">📈 ${_escHtml(b.name)} — Building Savings Projection</div>
              <div style="font-size:12px;color:var(--text2);margin-top:3px">Baseline of the meters in the savings baseline · adjust percentages and years below</div>
              ${_bspSourceLabel}
            </div>
          </div>

          <!-- Controls -->
          <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin-bottom:18px;background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:13px 16px">
            <div style="display:flex;flex-direction:column;gap:4px">
              <label style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px">Projected Savings %</label>
              <input id="bsp-savpct" type="number" value="${defSavingsPct}" min="0" max="100" step="0.1" oninput="bspChanged()"
                style="width:80px;font-family:var(--mono);font-size:13px;color:var(--em);background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:5px 8px;outline:none">
            </div>
            <div style="display:${_showCsc ? 'flex' : 'none'};flex-direction:column;gap:4px">
              <label style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px">Client Savings %</label>
              <input id="bsp-clipct" type="number" value="${defClientPct}" min="0" max="100" step="0.1" oninput="bspChanged()"
                style="width:80px;font-family:var(--mono);font-size:13px;color:var(--em);background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:5px 8px;outline:none">
            </div>
            <div style="display:${_showCsc ? 'flex' : 'none'};flex-direction:column;gap:4px">
              <label style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px">CSC Compensation %</label>
              <input id="bsp-cscpct" type="number" value="${defCscPct}" min="0" max="100" step="0.1" readonly title="Set in Project Settings"
                style="width:80px;font-family:var(--mono);font-size:13px;color:var(--em);background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:5px 8px;outline:none">
            </div>
            <div style="display:flex;flex-direction:column;gap:4px">
              <label style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px">Years</label>
              <select id="bsp-years" onchange="bspChanged()" style="font-family:var(--mono);font-size:13px;color:var(--text);background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:5px 8px;outline:none">
                ${[1, 2, 3, 4, 5].map((y) => `<option value="${y}"${y === defYears ? ' selected' : ''}>${y} Year${y > 1 ? 's' : ''}</option>`).join('')}
              </select>
            </div>
            <div style="display:flex;flex-direction:column;gap:4px">
              <label style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px">Utility Escalation %/Year</label>
              <input id="bsp-escpct" type="number" value="${defEscPct}" min="0" max="20" step="0.1" oninput="bspChanged()"
                style="width:80px;font-family:var(--mono);font-size:13px;color:var(--em);background:var(--s3);border:1px solid var(--border);border-radius:6px;padding:5px 8px;outline:none">
            </div>
            <div style="display:flex;flex-direction:column;gap:4px">
              <label style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.6px">View</label>
              <div style="display:flex;gap:4px">
                <button id="bsp-v-monthly" onclick="bspSetView('monthly')"
                  style="font-family:var(--font);font-size:11px;font-weight:600;padding:5px 10px;border-radius:5px;border:1px solid var(--border);cursor:pointer;background:${defView === 'monthly' ? 'var(--em)' : 'transparent'};color:${defView === 'monthly' ? '#05080f' : 'var(--text2)'}">Monthly</button>
                <button id="bsp-v-quarterly" onclick="bspSetView('quarterly')"
                  style="font-family:var(--font);font-size:11px;font-weight:600;padding:5px 10px;border-radius:5px;border:1px solid var(--border);cursor:pointer;background:${defView === 'quarterly' ? 'var(--em)' : 'transparent'};color:${defView === 'quarterly' ? '#05080f' : 'var(--text2)'}">Quarterly</button>
              </div>
            </div>
            <button onclick="bspChanged()" style="font-family:var(--font);font-size:12px;font-weight:700;padding:7px 16px;border-radius:7px;border:none;cursor:pointer;background:var(--em);color: #000000;align-self:flex-end">⚡ Recalculate</button>
          </div>


          <!-- Results -->
          <div id="bsp-results"></div>`;

  // Defer recalc until after caller appends pane to DOM
  setTimeout(() => bspRecalc(), 0);
}

// The ONE reader of a building's Savings Projection settings: the stored values
// with the pane's defaults filled in. The pane, bpRecalc (projected spend) and
// the savings-% fallbacks all read through it; nothing is saved just to read.
// _udRoundEsc(v) - an escalation %/year at the precision the input allows (step 0.1): 3.5000000000000004 reads and saves as 3.5.
function _udRoundEsc(v) {
  const n = parseFloat(v);
  return isFinite(n) ? Math.round(n * 10) / 10 : n;
}
function getBspCfg(b, proj) {
  const cfg = DB.get('bldgsavproj_cfg_' + (b.id || b.name), {});
  const projMeta = proj || projects.find((p) => p.id === udSelProjId);
  return {
    savingsPct: cfg.savingsPct ?? 11,
    clientPct: cfg.clientPct ?? 5,
    years: cfg.years ?? 3,
    escPct: _udRoundEsc(cfg._customEsc ? cfg.escPct : (projMeta?.escalation ?? cfg.escPct ?? 3)),
    view: cfg.view ?? 'monthly',
  };
}

// Current view state
let _bspView = 'monthly';
function bspSetView(v) {
  _bspView = v;
  ['monthly', 'quarterly'].forEach((vv) => {
    const btn = document.getElementById('bsp-v-' + vv);
    if (!btn) return;
    btn.style.background = vv === v ? 'var(--em)' : 'transparent';
    btn.style.color = vv === v ? '#05080f' : 'var(--text2)';
  });
  bspChanged();
}

// Saves the Savings Projection settings from the pane fields. Called from the
// user's edits only (inputs, Recalculate, view buttons), never from render:
// opening the pane writes nothing. Stored fields the pane does not edit
// (cscPct, _customCsc) are kept. Percent fields are stored as typed, with no
// /100 then *100 round trip (that wrote 3.5000000000000004).
function bspSave() {
  if (!document.getElementById('bsp-savpct')) return;
  const b = _bspPane && _bspPane.b;
  if (!b) return;
  const storeKey = 'bldgsavproj_cfg_' + (b.id || b.name);
  const escPctIn = _udRoundEsc(document.getElementById('bsp-escpct').value ?? 0); // the rounded value is what is stored
  const _projEsc = projects.find((p) => p.id === _bspPane.projId)?.escalation ?? 3;
  const cfg = Object.assign({}, DB.get(storeKey, {}), {
    savingsPct: parseFloat(document.getElementById('bsp-savpct').value ?? 0),
    clientPct: parseFloat(document.getElementById('bsp-clipct').value ?? 0),
    years: parseInt(document.getElementById('bsp-years').value ?? 3),
    escPct: escPctIn,
    view: _bspView,
  });
  delete cfg.moBase;
  cfg._customEsc = escPctIn !== _projEsc ? true : undefined;
  DB.set(storeKey, cfg);
}
function bspChanged() {
  bspSave();
  bspRecalc();
}

function bspRecalc() {
  // Guard: skip if DOM inputs don't exist yet (prevents corrupting localStorage with zeros)
  if (!document.getElementById('bsp-savpct')) return;
  const savPct = parseFloat(document.getElementById('bsp-savpct').value ?? 0) / 100;
  const _projId = _bspPane ? _bspPane.projId : null;
  const _showCsc = getProjectContract(projects.find((p) => p.id === _projId)).cscPct !== null;
  const cliPct = parseFloat(document.getElementById('bsp-clipct').value ?? 0) / 100;
  const cscPct = parseFloat(document.getElementById('bsp-cscpct').value ?? 0) / 100;
  const years = parseInt(document.getElementById('bsp-years').value ?? 3);
  const escPct = parseFloat(document.getElementById('bsp-escpct').value ?? 0) / 100;
  const view = _bspView;
  const moBase = _bspBaselineByCalMo || Array(12).fill(0);
  const annBase = moBase.reduce((s, v) => s + v, 0);

  const b = _bspPane ? _bspPane.b : null; // the pane's building; settings are saved by bspSave (user edits only)

  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const $f = (v) => '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const $fc = (v) => (v < 0 ? '-' : '') + $f(v);

  // Build column definitions
  let cols = [];
  if (view === 'monthly') {
    for (let mo = 0; mo < 12; mo++) cols.push({ label: MONTH_NAMES[mo], mo, yr: 0 });
    cols.push({ label: 'Total', isTotal: true, yr: 0 });
  } else {
    // Quarterly per year
    for (let yr = 0; yr < years; yr++) {
      for (let q = 0; q < 4; q++) {
        const mos = [q * 3, q * 3 + 1, q * 3 + 2];
        cols.push({ label: `Y${yr + 1} Q${q + 1}`, mos, yr });
      }
    }
    cols.push({ label: 'Total', isTotal: true });
  }

  // Compute per-column values
  function colBase(col) {
    if (col.isTotal) return cols.filter((c) => !c.isTotal).reduce((s, c) => s + colBase(c), 0);
    if (col.mos) return col.mos.reduce((s, mo) => s + moBase[mo], 0) * Math.pow(1 + escPct, col.yr || 0); // escalate per year
    if (col.mo !== undefined) return moBase[col.mo];
    return 0;
  }
  // For quarterly, each year repeats the monthly baseline escalated by escPct per year
  function colBaseQ(col) {
    if (col.isTotal) {
      let tot = 0;
      for (let yr = 0; yr < years; yr++) tot += annBase * Math.pow(1 + escPct, yr);
      return tot;
    }
    if (col.mos) {
      const factor = Math.pow(1 + escPct, col.yr || 0);
      return col.mos.reduce((s, mo) => s + moBase[mo], 0) * factor;
    }
    return (moBase[col.mo] || 0) * Math.pow(1 + escPct, col.yr || 0);
  }

  // Measure-based savings (if available)
  const _msrSav = _bspMsrSavByMo;
  const _useM = !!_msrSav;
  // 2026-09-15 (SA-gate fix): the manual "savings %" projection fallback (used when no
  // measures exist) never checked the project's `sa` (Service Agreement #). Same gate as
  // getMeterSavings/getBldgMeasureSavingsByMo — no contract means no projected savings.
  const _hasContract = projHasContract(_projId);
  function bspGetProjSav(col) {
    // The TOTAL is the sum of every period the table shows (all chosen years in the quarterly view), so the table cell and the
    // "Total Projected Savings" card (both read this row) never differ from the sum of the cells.
    if (col.isTotal) return cols.filter((c) => !c.isTotal).reduce((s, c) => s + bspGetProjSav(c), 0);
    if (_useM) {
      if (col.mo !== undefined) return _msrSav[col.mo] || 0;
      if (col.mos) return col.mos.reduce((s, mo) => s + (_msrSav[mo] || 0), 0);
      return 0;
    }
    if (!_hasContract) return 0;
    const base = view === 'monthly' ? moBase[col.mo] : colBaseQ(col);
    return base * savPct;
  }

  const rows = (_showCsc ? ['baseline', 'projected', 'savings', 'client', 'csc'] : ['baseline', 'projected', 'savings']).map((key) => {
    const vals = cols.map((col) => {
      const base = view === 'monthly' ? (col.isTotal ? annBase : moBase[col.mo]) : colBaseQ(col);
      const projSav = bspGetProjSav(col);
      switch (key) {
        case 'baseline':
          return base;
        case 'projected':
          return Math.max(0, base - projSav);
        case 'savings':
          return projSav;
        case 'client':
          // 2026-09-15 (SA-gate fix): compensation cannot exist without a contract.
          return _hasContract ? base * cliPct : 0;
        case 'csc':
          return _hasContract ? base * cscPct : 0;
      }
    });
    const labels = {
      baseline: 'Total Baseline Utility Spend $',
      projected: 'New Projected Utility Spend $',
      savings: 'Total Projected Utility Savings $',
      client: 'Client Projected Utility Savings $',
      csc: 'CSC Projected Utility Compensation $',
    };
    const pcts = {
      savings: (savPct * 100).toFixed(0) + '%',
      client: (cliPct * 100).toFixed(0) + '%',
      csc: (cscPct * 100).toFixed(0) + '%',
    };
    const colors = {
      baseline: 'var(--text)',
      projected: 'var(--text)',
      savings: 'var(--em)',
      client: '#22c55e',
      csc: 'var(--em2)',
    };
    return { key, label: labels[key], vals, pct: pcts[key], color: colors[key] };
  });

  // CSC cumulative (for quarterly view line chart)
  const cscRow = rows.find((r) => r.key === 'csc');
  let cumulative = 0;
  const cumulativeVals = (cscRow ? cscRow.vals : []).slice(0, -1).map((v) => { // no CSC row (fixed project, no contract): no line
    cumulative += v;
    return cumulative;
  });

  // Total column savings %
  const totalBase = rows[0].vals[rows[0].vals.length - 1];
  const totalSav = rows[2].vals[rows[2].vals.length - 1];
  const totalPct = totalBase > 0 ? ((totalSav / totalBase) * 100).toFixed(0) + '%' : '—';

  // ── Table HTML ──
  const colHdrs = cols
    .map(
      (c) =>
        `<th style="padding:7px 10px;text-align:right;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:var(--text2);background:var(--s1);border:1px solid var(--border2);white-space:nowrap">${c.label}</th>`,
    )
    .join('');

  // Year group headers for quarterly
  let yearHdr = '';
  if (view === 'quarterly') {
    yearHdr =
      '<tr style="background:var(--s1)"><th style="border:1px solid var(--border2)"></th><th style="border:1px solid var(--border2)"></th>';
    for (let yr = 0; yr < years; yr++) {
      yearHdr += `<th colspan="4" style="text-align:center;padding:5px;font-size:11px;font-weight:700;color:var(--text);border:1px solid var(--border2);border-bottom:2px solid var(--em)">Year ${yr + 1}</th>`;
    }
    yearHdr += '<th style="border:1px solid var(--border2)"></th></tr>';
  }

  const tableRows = rows
    .map((r) => {
      const cells = r.vals
        .map((v, i) => {
          const isLast = i === r.vals.length - 1;
          return `<td style="padding:7px 10px;text-align:right;font-family:var(--mono);font-size:12px;color:${isLast ? r.color : 'var(--text)'};font-weight:${isLast ? '700' : '400'};border:1px solid var(--border);background:${isLast ? 'var(--s1)' : 'transparent'};white-space:nowrap">${$fc(v)}</td>`;
        })
        .join('');
      const pctCell = r.pct
        ? `<td style="padding:7px 10px;text-align:center;font-family:var(--mono);font-size:12px;color:${r.color};font-weight:700;border:1px solid var(--border)">${r.pct}</td>`
        : '<td style="border:1px solid var(--border)"></td>';
      return `<tr>
            <td style="padding:7px 12px;font-size:12px;font-weight:600;color:${r.color};white-space:nowrap;border:1px solid var(--border);background:var(--s1)">${r.label}</td>
            ${cells}${pctCell}
          </tr>`;
    })
    .join('');

  // ── Chart data ──
  const chartCols = cols.filter((c) => !c.isTotal);
  const chartLabels = JSON.stringify(chartCols.map((c) => c.label));
  const projVals = JSON.stringify(chartCols.map((_, i) => rows[1].vals[i]));
  const cliVals = JSON.stringify(chartCols.map((_, i) => _showCsc ? rows[3].vals[i] : 0));
  const cscVals = JSON.stringify(chartCols.map((_, i) => _showCsc ? rows[4].vals[i] : 0));
  const cumVals = JSON.stringify(cumulativeVals);
  const showLine = view === 'quarterly';

  const res = document.getElementById('bsp-results');
  if (!res) return;
  res.innerHTML = `
          <!-- Summary stats -->
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-bottom:18px">
            <div style="background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:12px 14px">
              <div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;font-weight:700;margin-bottom:4px">Annual Baseline</div>
              <div style="font-size:18px;font-weight:800;font-family:var(--head);color:var(--text)">${$f(annBase)}</div>
            </div>
            <div style="background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:12px 14px">
              <div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;font-weight:700;margin-bottom:4px">Annual Projected Spend</div>
              <div style="font-size:18px;font-weight:800;font-family:var(--head);color:var(--text)">${$f(annBase - (_useM ? _msrSav.reduce((s, v) => s + v, 0) : _hasContract ? annBase * savPct : 0))}</div>
            </div>
            <div style="background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:12px 14px">
              <div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;font-weight:700;margin-bottom:4px">Total Projected Savings</div>
              <div style="font-size:18px;font-weight:800;font-family:var(--head);color:var(--em)">${$f(totalSav)}</div>
              <div style="font-size:11px;color:var(--text2);margin-top:2px">${totalPct} of baseline · ${years} year${years > 1 ? 's' : ''}</div>
            </div>
            ${_showCsc ? `
            <div style="background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:12px 14px">
              <div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;font-weight:700;margin-bottom:4px">CSC Cumulative</div>
              <div style="font-size:18px;font-weight:800;font-family:var(--head);color:var(--em2)">${$f(_hasContract ? annBase * cscPct * years : 0)}</div>
              <div style="font-size:11px;color:var(--text2);margin-top:2px">over ${years} year${years > 1 ? 's' : ''}</div>
            </div>
            ` : ''}
          </div>
          ${annBase === 0 ? _bldgNoBaselineHtml(b) : ''}

          <!-- Data table -->
          <div style="overflow-x:auto;margin-bottom:20px;border:1px solid var(--border);border-radius:8px">
            <table style="border-collapse:collapse;width:100%;font-size:12px">
              <thead>
                ${yearHdr}
                <tr style="background:var(--s1)">
                  <th style="padding:7px 12px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:var(--text2);border:1px solid var(--border2)"></th>
                  ${colHdrs}
                  <th style="padding:7px 10px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:var(--text2);border:1px solid var(--border2)">Savings %</th>
                </tr>
              </thead>
              <tbody>${tableRows}</tbody>
            </table>
          </div>

          <!-- Chart -->
          <div style="background:var(--s2);border:1px solid var(--border);border-radius:9px;padding:16px">
            <canvas id="bspChart" height="90"></canvas>
          </div>`;

  // Draw chart with Chart.js
  requestAnimationFrame(() => {
    const ctx = document.getElementById('bspChart');
    if (!ctx) return;
    if (ctx._chart) ctx._chart.destroy();
    const datasets = [
      {
        label: 'New Projected Utility Spend $',
        data: JSON.parse(projVals),
        backgroundColor: 'rgba(34,197,94,0.75)',
        stack: 's',
      },
      ...(!_showCsc ? [] : [{
        label: 'Client Projected Utility Savings $',
        data: JSON.parse(cliVals),
        backgroundColor: 'rgba(20,184,166,0.85)',
        stack: 's',
      },
      {
        label: 'CSC Projected Utility Compensation $',
        data: JSON.parse(cscVals),
        backgroundColor: 'rgba(59,130,246,0.85)',
        stack: 's',
      }]),
    ];
    if (showLine && _showCsc) {
      datasets.push({
        label: 'CSC Projected Cumulative Total $',
        data: JSON.parse(cumVals),
        type: 'line',
        borderColor: '#f97316',
        backgroundColor: 'transparent',
        borderWidth: 2.5,
        pointRadius: 3,
        pointBackgroundColor: '#f97316',
        tension: 0.35,
        stack: undefined,
        yAxisID: 'y',
      });
    }
    ctx._chart = new Chart(ctx, {
      type: 'bar',
      data: { labels: JSON.parse(chartLabels), datasets },
      options: {
        responsive: true,
        plugins: { legend: { labels: { color: SharedCharts.textColor(), font: { size: 11 } } } },
        scales: {
          x: { ticks: { color: SharedCharts.textColor(), font: { size: 10 } }, grid: { color: 'rgba(255,255,255,.04)' } },
          y: {
            ticks: { color: SharedCharts.textColor(), font: { size: 10 }, callback: (v) => '$' + v.toLocaleString() },
            grid: { color: 'rgba(255,255,255,.06)' },
            stacked: true,
          },
        },
      },
    });
  });
}

// getMeterSavings, getBuildingSavingsByYM, getProjectSavingsByYM → computations/savings.js

function renderPerfPane(pane, m, bills, incl) {
  const bl = m.baseline;
  if (!bl || !bl.months || bl.months.length < 3) {
    pane.innerHTML =
      '<div class="ud-empty"><div class="ud-empty-ico">💡</div><div>Set a baseline in the Baseline tab first.<br><button class="btn btn-em btn-sm" style="margin-top:12px" onclick="maSetTab(\'baseline\')">Go to Baseline →</button></div></div>';
    return;
  }
  const unit = getMeterDisplayUnit(m);
  const isElec = m.commodity === 'Electric';
  const { byYm: weatherByYm, cache: _wddCache } = getWeatherForBuilding();
  const allRows = getNormRows(m, bills, incl, weatherByYm, udSelProjId); // sets m._reg, fills regrBaseline
  const blStart = bl.months.slice().sort()[0];
  const blEnd = bl.months.slice().sort()[bl.months.length - 1];

  // EUI
  const bldg5 = getUDBldg(udSelProjId, udSelBldgId);
  const sqft5 = parseInt(bldg5?.sqft) || 0;
  const hasEUI_p = isElec && sqft5 > 0;

  // Normalization basis
  const normBasis_p = getProjectNormBasis(udSelProjId);

  // ── Long-term Normal Weather (Update a1f2b3c4) ──────────────────────────────
  // Compute multi-year average HDD/CDD per calendar month from the full weather cache.
  // Used when _perfWeatherMode === 'normal' to replace actual monthly HDD/CDD in
  // expected-usage calculations. The regression coefficients are NEVER changed here —
  // only the X values (HDD/CDD) fed into the regression prediction change.
  const _ltNormals =
    typeof computeLongTermNormals === 'function' && _wddCache && _wddCache.length
      ? computeLongTermNormals(_wddCache)
      : null;
  const _useNormalWeather = _perfWeatherMode === 'normal' && _ltNormals != null;

  // When normal weather mode is active, build a version of allRows where each row's
  // hdd/cdd is replaced by the long-term average for that calendar month, and
  // regrBaseline is recomputed with the same frozen regression coefficients.
  // This does NOT change the regression fit — only the prediction inputs change.
  const _effectiveRows = (() => {
    if (!_useNormalWeather) return allRows;
    return allRows.map((r) => {
      const mo = r.ym.split('-')[1]; // '01'–'12'
      const norm = _ltNormals[mo];
      if (!norm) return r;
      const patchedRow = Object.assign({}, r, {
        hdd: norm.hdd,
        cdd: norm.cdd,
      });
      const regToUse = m._reg || null;
      patchedRow.regrBaseline = regToUse
        ? regressionBaseline(patchedRow, regToUse, m.commodity, normBasis_p)
        : r.regrBaseline;
      return patchedRow;
    });
  })();

  // Use _effectiveRows for all calculations — actual usage (r.usage) is identical between
  // allRows and _effectiveRows; only hdd/cdd/regrBaseline differ in normal weather mode.
  const truePostRows = _effectiveRows.filter((r) => r.ym > blEnd);
  const blRows = _effectiveRows.filter((r) => bl.months.includes(r.ym));
  // Actual-weather baseline rows — always from allRows regardless of weather mode.
  // Used for regression fitting (regression is always fit on actual weather data).
  const _blRowsActual = allRows.filter((r) => bl.months.includes(r.ym));

  // Baseline averages (simple fallback when no regression)
  const blAvgDay = blRows.length ? blRows.reduce((s, r) => s + r.usagePerDay, 0) / blRows.length : 0;
  const blAvgMo = blRows.length ? blRows.reduce((s, r) => s + r.usage, 0) / blRows.length : 0;
  const hasRegr_p = _effectiveRows.some((r) => r.regrBaseline != null);

  // Use shared buildMoMap — same authoritative source as Meter Data table
  const isPropane_p = m.commodity === 'Propane';
  const { elecByMo: _eMo, gasByMo: _gMo, waterByMo: _wMo, propaneByMo: _pMo } = buildMoMap(m, blRows, bills, incl);
  const _moMap = isElec ? _eMo : m.commodity === 'Gas' ? _gMo : isPropane_p ? _pMo : _wMo;
  const meterDataByMo = {};
  Object.entries(_moMap).forEach(([mo, v]) => {
    meterDataByMo[mo] = {
      // Expected/savings-comparison usage — regression-predicted, not the whole-bill billed
      // figure (2026-09-22 single-source-of-truth rewrite: buildMoMap's kwh/therms are now the
      // billed usage; the predicted value lives under kwhPredicted/thermsPredicted).
      usage: isElec ? v.kwhPredicted : m.commodity === 'Gas' ? v.thermsPredicted : isPropane_p ? v.gallons : v.kgal,
      energyCost: isElec ? v.energyCost : 0,
      gasCost: m.commodity === 'Gas' || isPropane_p ? v.cost : 0,
      totalCost: v.totalCost ?? v.cost,
    };
  });
  const blByCalMo = Object.fromEntries(Object.entries(meterDataByMo).map(([mo, v]) => [mo, v.usage]));
  const blKwhCostByCalMo = Object.fromEntries(Object.entries(meterDataByMo).map(([mo, v]) => [mo, v.energyCost]));
  const blThermCostByCalMo = Object.fromEntries(Object.entries(meterDataByMo).map(([mo, v]) => [mo, v.gasCost]));
  const blTotalCostByCalMo = Object.fromEntries(Object.entries(meterDataByMo).map(([mo, v]) => [mo, v.totalCost]));
  // Per-calendar-month baseline kW from buildMoMap (seasonal, not flat average)
  const blDemKWByCalMo = {};
  if (isElec) {
    Object.entries(_eMo).forEach(([mo, v]) => {
      blDemKWByCalMo[mo] = getBillSavingsKw(v);
    });
  }

  // kW regression: predict Expected kW from weather (CDD) instead of
  // using raw baseline kW per calendar month. This normalizes demand
  // for weather so the kW savings reflect efficiency, not temperature.
  // Always fit on actual-weather CDD (_blRowsActual) regardless of weather mode.
  // The ONE kW fit (computations/regression.js computeKwCddRegression, billed kW): the same
  // Expected kW the savings engine and the Meter Performance table use. _effectiveRows so the
  // line reflects normal-weather CDD when that mode is active.
  const _kwNormByYm =
    isElec && hasRegr_p ? computeKwCddRegression(_blRowsActual, _effectiveRows, bills, incl, getContractFrozenKw(m, !!_useNormalWeather)) : {};

  // Year filter
  const maxYears = Math.max(1, Math.ceil(truePostRows.length / 12));
  const yearOptions = ['all', ...Array.from({ length: maxYears }, (_, i) => String(i + 1))];
  // Filter out genuinely-incomplete months (no complete billing cycle yet) so they don't
  // skew the display. Uses incompleteCycle rather than the raw partial flag so a complete
  // bill that merely straddles a calendar-month boundary (water/sewer irregular cycles)
  // stays in — see computations/normalization.js getNormRows() for the distinction.
  const fullPostRows = truePostRows.filter((r) => !r.incompleteCycle);
  let filteredPostRows = fullPostRows;
  if (_perfYearFilter !== 'all') {
    const n = parseInt(_perfYearFilter);
    filteredPostRows = fullPostRows.slice(0, n * 12);
  }

  // ── Raw bill usage by norm-month for all commodities ──
  const rawUsageByYm = {};
  if (isPropane_p) {
    // For propane, "raw usage" per month is the HDD-normalized gallons
    // already computed by getNormRows → normalizePropaneDeliveries.
    allRows.forEach((r) => {
      rawUsageByYm[r.ym] = r.usage;
    });
  } else {
    bills.forEach((b) => {
      const ym = billMonth(b, bills);
      if (!ym) return;
      const val = isElec ? parseBillNumberOrZero(b.kwh || 0) : m.commodity === 'Gas' ? resolveGasUsageTherms(b) : parseBillNumberOrZero(b.therms || b.usage || b.kwh || 0);
      rawUsageByYm[ym] = (rawUsageByYm[ym] || 0) + val;
    });
  }

  // Stats — use raw bill totals for actual, regression for expected.
  // 2026-09-10 (zero-fill guard): stats use statsRows (filteredPostRows minus
  // propane's explicit zero-fill months) — NOT filteredPostRows itself, which
  // stays unfiltered because it also feeds filterYMs below (the Meter
  // Performance table must still display every zero-fill row). Without this,
  // a zero-fill row's real Baseline vs its 0 Actual would fabricate "Post-BL
  // Avg" and "Reduction %" pill values for months nothing has been measured
  // on yet (the dollar Cost Delta pill is unaffected — it already sums the
  // per-row Savings ($) column, which lib/perf-table.js zeroes for these rows).
  // Expected usage per month is expectedUsageForMonth (computations/savings.js), the one rule the savings
  // and the reports use (the contract method). An Electric month without the CDD its kW fit needs is left out of these stats.
  const _expCtx = { blByCalMo, blAvg: blAvgMo, kwWeatherNeeded: isElec && !(!_useNormalWeather && getContractFrozenKw(m) && getContractFrozenKw(m).normByYm) && Object.keys(_kwNormByYm).length > 0 };
  const _expByYm = {};
  filteredPostRows.forEach((r) => {
    _expByYm[r.ym] = expectedUsageForMonth(r, _expCtx);
  });
  const statsRows = filteredPostRows.filter((r) => !r.zeroFill && !_expByYm[r.ym].weatherMissing);
  const postRawMos = statsRows.map((r) => (rawUsageByYm[r.ym] != null ? rawUsageByYm[r.ym] : r.usage));
  const postAvgMo = postRawMos.length ? postRawMos.reduce((s, v) => s + v, 0) / postRawMos.length : 0;
  const postAvgDay = statsRows.length
    ? statsRows.reduce((s, r) => {
        const raw = rawUsageByYm[r.ym] != null ? rawUsageByYm[r.ym] : r.usage;
        return s + (r.normDays > 0 ? raw / r.normDays : r.usagePerDay);
      }, 0) / statsRows.length
    : 0;

  // Expected usage: baseline normalized value for matching calendar month
  const totalExpected = statsRows.reduce((s, r) => s + _expByYm[r.ym].usage, 0);
  const totalActual = postRawMos.reduce((s, v) => s + v, 0);
  const totalSavings = totalExpected - totalActual;
  const savPct = totalExpected > 0 ? (totalSavings / totalExpected) * 100 : 0;

  // savCost, statsHTML, and quarterly pills are built AFTER per-row savings
  // pre-computation (see below the column visibility flags) so the Cost Delta
  // pill is guaranteed to equal the sum of the Total Savings column.

  const last12post = truePostRows.filter((r) => !r.zeroFill).slice(-12);
  const rolling12kWh = last12post.reduce((s, r) => s + (rawUsageByYm[r.ym] != null ? rawUsageByYm[r.ym] : r.usage), 0);
  const rolling12EUI = hasEUI_p && last12post.length === 12 ? computeKBtu(rolling12kWh, 0, 0) / sqft5 : null;
  const blEUI = hasEUI_p && blRows.length ? (computeKBtu(blAvgMo, 0, 0) * 12) / sqft5 : null;

  // Avg regression baseline for baseline period (for display)
  const blRegrRows = blRows.filter((r) => r.regrBaseline != null);
  const blRegrAvgMo = blRegrRows.length ? blRegrRows.reduce((s, r) => s + r.regrBaseline, 0) / blRegrRows.length : null;

  // Year filter pills
  const yearPills =
    '<div class="perf-year-pills">' +
    '<span style="font-size:11px;color:var(--text2);align-self:center;margin-right:4px">View Post-Baseline:</span>' +
    yearOptions
      .map(
        (y) =>
          '<button class="perf-year-pill' +
          (_perfYearFilter === y ? ' sel' : '') +
          '" onclick="setPerfYearFilter(\'' +
          m.id +
          "','" +
          y +
          '\')">' +
          (y === 'all' ? 'All' : y + ' Year' + (parseInt(y) > 1 ? 's' : '')) +
          '</button>',
      )
      .join('') +
    '</div>';

  // Chart control bar
  const perfChartBtn = _perfChartVis ? '📉 Hide Chart' : '📊 Show Chart';
  const perfChartLabel =
    (_perfMetric === 'total'
      ? hasRegr_p
        ? `Normalized ${unit} vs Actual ${unit}`
        : unit + '/Month vs Baseline'
      : hasRegr_p
        ? `Normalized ${unit}/Day vs Actual`
        : unit + '/Day vs Baseline') + (_perfOverlay ? ' + Raw Bills' : '');
  const perfControlBar =
    '<div style="display:flex;align-items:center;gap:8px;margin-bottom:12px;flex-wrap:wrap;border-bottom:1px solid var(--border);padding-bottom:10px">' +
    '<button class="ud-incl-btn" onclick="togglePerfChart()" style="background:var(--s3);border-color:var(--border2);color:var(--text2)">' +
    perfChartBtn +
    '</button>' +
    '<div style="width:1px;height:20px;background:var(--border);margin:0 2px"></div>' +
    '<span style="font-size:11px;color:var(--text2)">Metric:</span>' +
    '<button class="ud-incl-btn' +
    (_perfMetric === 'total' ? ' sel' : '') +
    '" onclick="setPerfMetric(\'total\')">' +
    unit +
    '/Month</button>' +
    '<button class="ud-incl-btn' +
    (_perfMetric === 'perday' ? ' sel' : '') +
    '" onclick="setPerfMetric(\'perday\')">' +
    unit +
    '/Day</button>' +
    (_perfChartVis
      ? '<div style="width:1px;height:20px;background:var(--border);margin:0 2px"></div>' +
        '<span style="font-size:11px;color:var(--text2)">Overlay:</span>' +
        '<button class="ud-incl-btn' +
        (_perfOverlay ? ' sel' : '') +
        '" onclick="togglePerfOverlay()">📋 Raw Bills</button>'
      : '') +
    '</div>';

  // Normalization basis note
  const basisNote_p =
    '<div style="font-size:11px;color:var(--text3);margin-bottom:10px;padding:6px 10px;background:var(--s3);border-radius:5px;border:1px solid var(--border)">' +
    '📐 Period basis: <strong>' +
    (normBasis_p === 'calendar' ? 'Calendar month days' : 'Actual bill days') +
    '</strong> · ' +
    (hasRegr_p
      ? '✅ Normalized Baseline active — expected usage calculated per-month using weather model'
      : '⚠️ No regression — using simple baseline average as expected. Upload weather data to enable.') +
    ' · Change in Normalized tab</div>';

  // ── Weather mode toggle (Update a1f2b3c4) ──────────────────────────────────
  // Shown only when regression is active and long-term normals are available (≥3 complete years).
  // Switching to Normal Weather replaces actual monthly HDD/CDD with long-term averages
  // in the expected-usage computation. Regression coefficients do not change.
  const weatherModeBar = (() => {
    if (!hasRegr_p) return '';
    const disabledNote = !_ltNormals
      ? '<span style="font-size:11px;color:var(--text3);margin-left:8px">' +
        'Normal Weather unavailable — need ≥3 complete years of weather data' +
        '</span>'
      : _useNormalWeather
        ? '<span style="font-size:11px;color:var(--violet);margin-left:8px">' +
          '☁ Using long-term average HDD/CDD · Savings are weather-independent' +
          '</span>'
        : '';
    return (
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap">' +
      '<span style="font-size:11px;color:var(--text2)">Weather Baseline:</span>' +
      '<button class="ud-incl-btn' +
      (_perfWeatherMode === 'actual' ? ' sel' : '') +
      '" onclick="setPerfWeatherMode(\'actual\')" title="Use actual monthly HDD/CDD for expected usage">Actual Weather</button>' +
      '<button class="ud-incl-btn' +
      (_perfWeatherMode === 'normal' ? ' sel' : '') +
      (!_ltNormals ? ' disabled' : '') +
      '" onclick="' +
      (_ltNormals ? "setPerfWeatherMode('normal')" : '') +
      '" title="Use long-term average HDD/CDD for expected usage (weather-normalized savings)"' +
      (!_ltNormals ? ' style="cursor:not-allowed"' : '') +
      '>Normal Weather</button>' +
      disabledNote +
      '</div>'
    );
  })();

  // Chart rows: era-tagged
  const postYmCutoff =
    _perfYearFilter === 'all'
      ? null
      : filteredPostRows.length
        ? filteredPostRows[filteredPostRows.length - 1].ym
        : null;
  // Chart rows: use _effectiveRows so the regression baseline line reflects normal-weather
  // expected values when Normal Weather mode is active. Actual usage bars come from row.usage
  // which is unchanged between allRows and _effectiveRows.
  const chartRows = _effectiveRows
    .filter(
      (r) =>
        r.ym < blStart ||
        bl.months.includes(r.ym) ||
        r.ym <= blEnd ||
        _perfYearFilter === 'all' ||
        r.ym <= postYmCutoff,
    )
    .map((r) => ({ ...r, era: bl.months.includes(r.ym) ? 'baseline' : r.ym < blStart ? 'pre' : 'post' }));
  const barColors = chartRows.map((r) =>
    r.era === 'baseline'
      ? 'rgba(0,212,170,0.8)'
      : r.era === 'pre'
        ? 'rgba(120,130,160,0.35)'
        : 'rgba(100,160,255,0.75)',
  );

  // ── Build demand data by norm-month for post-BL kW table ──
  const perfDemByYm = {};
  if (isElec) {
    filteredPostRows.forEach((r) => {
      const bfr = bills.filter((b) => billMonth(b, bills) === r.ym);
      if (!bfr.length) return;
      const n = bfr.length;
      const actualKwh = bfr.reduce((s, b) => s + parseBillNumberOrZero(b.kwh || 0), 0);
      const kwCostAmt = bfr.reduce((s, b) => s + getBillKwCost(b), 0);
      // getBillFacKWCost (computations/rates.js) — the ONE accessor for Facilities kW Cost
      // (2026-09-23 single-source fix); never read b.facKWCost/facilitiesCharge directly.
      const facKWCostAmt = bfr.reduce((s, b) => s + getBillFacKWCost(b), 0);
      const kwhCostAmt = bfr.reduce((s, b) => s + getBillKwhCost(b), 0);
      // energyCost mirrors Meter Data "Energy Cost" = totalCost - kwCost
      const totalBillCost = bfr.reduce((s, b) => s + parseBillNumberOrZero(b.totalCost || 0), 0);
      const energyCostAmt = totalBillCost - kwCostAmt - facKWCostAmt;
      // The kW and the $/kW the savings use for this month (getMonthSavingsKw, getMonthKwRate: computations/rates.js).
      const bilKW = getMonthSavingsKw(bfr);
      const _storedKwhRate = getMonthBillRate(bfr, 'kwh');
      const _storedKwRate = getMonthKwRate(bfr);
      perfDemByYm[r.ym] = {
        demKW: bfr.length ? Math.max(...bfr.map((b) => parseBillNumberOrZero(b.demandKW || 0))) : 0,
        bilKW,
        kwCost: kwCostAmt,
        facKWCost: facKWCostAmt,
        kwhCostAmt,
        energyCostAmt,
        totalBillCost,
        kwhRate: _storedKwhRate,
        kwRate: _storedKwRate,
      };
    });
  }

  // Gas/Propane: per-month actual cost from raw bills (or normalized rows for propane)
  const gasCostByYm = {};
  if (!isElec) {
    if (isPropane_p) {
      filteredPostRows.forEach((r) => {
        const bfr = bills.filter((b) => billMonth(b, bills) === r.ym);
        const actGallons = r.usage;
        const actCost = r.cost;
        const _storedRate = bfr.length ? getStoredRate(bfr[0], 'propane') : 0;
        if (actGallons > 0)
          gasCostByYm[r.ym] = {
            thermCostAmt: actCost,
            totalBillCost: actCost,
            thermRate: _storedRate,
          };
      });
    } else {
      filteredPostRows.forEach((r) => {
        const bfr = bills.filter((b) => billMonth(b, bills) === r.ym);
        if (!bfr.length) return;
        const actualTherms = bfr.reduce((s, b) => s + resolveGasUsageTherms(b), 0);
        // getBillGasCost (computations/rates.js) — the ONE gas cost accessor (visible Gas Charge).
        const thermCostAmt = bfr.reduce((s, b) => s + getBillGasCost(b), 0);
        const totalGasCost = thermCostAmt;
        const _storedGasRate = getMonthBillRate(bfr, 'gas');
        if (actualTherms > 0)
          gasCostByYm[r.ym] = {
            thermCostAmt,
            totalBillCost: totalGasCost,
            thermRate: _storedGasRate,
          };
      });
    }
  }

  // ── Demand Analytics (electric only) — trailing 24 months from all bills ──
  // Build per-norm-month demand data from all bills (not just post-BL filtered rows)
  const _demAnalytics = (() => {
    if (!isElec) return null;
    // Collect all sorted norm-months from allRows
    const allYms = allRows.map((r) => r.ym).sort();
    // Sort bills and build per-ym map
    const sortedBills = (bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
    const byYm = {};
    sortedBills.forEach((b) => {
      const ym = billMonth(b, sortedBills);
      if (!ym) return;
      if (!byYm[ym]) {
        byYm[ym] = {
          demandKW: 0,
          billedKW: 0,
          facKW: 0,
          demandCharge: 0,
          facilitiesCharge: 0,
          tdcCharge: 0,
          onPeakCost: 0,
          offPeakCost: 0,
          ecaCharge: 0,
          eerCharge: 0,
          ptsCharge: 0,
          kwCost: 0,
          facKWCost: 0,
          kwhCost: 0,
          customerCharge: 0,
          rkvaCharge: 0,
          taxExemptDelivery: 0,
          billOffset: 0,
          franchiseFee: 0,
          totalCost: 0,
          kwh: 0,
          normDays: 0,
          count: 0,
          hasGranular: false,
        };
      }
      const e = byYm[ym];
      // kW: take max across bills in same period
      e.demandKW = Math.max(e.demandKW, parseBillNumber(b.demandKW));
      e.billedKW = Math.max(e.billedKW, parseBillNumber(b.billedKW || b.demandKW));
      e.facKW = Math.max(e.facKW, parseBillNumber(b.facKW));
      // Granular charge fields
      e.demandCharge += parseBillNumber(b.demandCharge);
      e.facilitiesCharge += getBillFacKWCost(b);
      e.tdcCharge += parseBillNumber(b.tdcCharge);
      e.onPeakCost += parseBillNumber(b.onPeakCost);
      e.offPeakCost += parseBillNumber(b.offPeakCost);
      e.ecaCharge += parseBillNumber(b.ecaCharge);
      e.eerCharge += parseBillNumber(b.eerCharge);
      e.ptsCharge += parseBillNumber(b.ptsCharge);
      // Fallback aggregate fields
      e.kwCost += getBillKwCost(b);
      e.facKWCost += getBillFacKWCost(b);
      e.kwhCost += getBillKwhCost(b);
      e.customerCharge += parseBillNumber(b.customerCharge);
      e.rkvaCharge += parseBillNumber(b.rkvaCharge);
      e.taxExemptDelivery += parseBillNumber(b.taxExemptDelivery);
      e.billOffset += parseBillNumber(b.billOffset);
      e.franchiseFee += parseBillNumber(b.franchiseFee);
      e.totalCost += parseBillNumber(b.totalCost);
      e.kwh += parseBillNumber(b.kwh);
      // normDays: take from matching norm row
      const nr = allRows.find((r) => r.ym === ym);
      if (nr) e.normDays = nr.normDays || 30;
      e.count++;
      if (parseBillNumber(b.demandCharge) > 0 || parseBillNumber(b.onPeakCost) > 0 || parseBillNumber(b.facilitiesCharge) > 0) e.hasGranular = true;
    });

    // Sorted ym list — trailing 24 months with data
    const yms = Object.keys(byYm).sort();
    const trailing24 = yms.slice(-24);
    const trailing12 = yms.slice(-12);

    if (!trailing12.length) return null;

    // Per-month computed values
    const months = trailing24.map((ym) => {
      const e = byYm[ym];

      // Cost breakdown — prefer granular, fall back to aggregates
      const demandCost = e.hasGranular ? e.demandCharge + e.tdcCharge : e.kwCost;
      const facilitiesCost = e.hasGranular ? e.facilitiesCharge : e.facKWCost;
      const energyCost = e.hasGranular
        ? e.onPeakCost + e.offPeakCost + e.ecaCharge + e.eerCharge + e.ptsCharge
        : e.kwhCost || e.totalCost - e.kwCost - e.facKWCost - e.customerCharge - e.rkvaCharge - e.franchiseFee;
      const fixedCost =
        e.customerCharge + e.rkvaCharge + e.taxExemptDelivery + e.franchiseFee + (e.billOffset < 0 ? e.billOffset : 0); // bill offset can be negative credit
      const totalKwCost = demandCost + facilitiesCost;
      const totalBill = e.totalCost > 0 ? e.totalCost : totalKwCost + energyCost + fixedCost;

      // Load factor
      const lf = e.demandKW > 0 && e.normDays > 0 && e.kwh > 0 ? eaLoadFactor(e.kwh, e.demandKW, 24 * e.normDays) : null;

      // Effective demand rate per kW (for ratchet cost calculation)
      const effDemRate =
        e.billedKW > 0 && e.kwCost > 0
          ? e.kwCost / e.billedKW
          : e.billedKW > 0 && demandCost > 0
            ? demandCost / e.billedKW
            : 0;

      // Ratchet cost: extra billed above actual demand
      const ratchetGap = e.billedKW > e.demandKW ? e.billedKW - e.demandKW : 0;
      const ratchetCost = ratchetGap > 0 && effDemRate > 0 ? ratchetGap * effDemRate : 0;

      // Month label
      const [yr, mo] = ym.split('-');
      const label =
        ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][parseInt(mo) - 1] +
        ' ' +
        yr.slice(2);

      return {
        ym,
        label,
        hasGranular: e.hasGranular,
        demandKW: e.demandKW,
        billedKW: e.billedKW,
        facKW: e.facKW,
        demandCost,
        facilitiesCost,
        energyCost,
        fixedCost,
        totalKwCost,
        totalBill,
        loadFactor: lf,
        effDemRate,
        ratchetCost,
        ratchetGap,
        kwh: e.kwh,
        normDays: e.normDays,
      };
    });

    const t12months = months.filter((m) => trailing12.includes(m.ym));

    // KPI calculations — trailing 12 months
    const t12withBill = t12months.filter((m) => m.totalBill > 0);
    const demandPct = t12withBill.length
      ? t12withBill.reduce((s, m) => s + m.totalKwCost / m.totalBill, 0) / t12withBill.length
      : null;

    const peakKW = t12months.length ? Math.max(...t12months.map((m) => m.demandKW).filter((v) => v > 0)) : null;
    const peakMo = peakKW != null ? t12months.find((m) => m.demandKW === peakKW) : null;

    const lfMos = t12months.filter((m) => m.loadFactor != null && m.loadFactor > 0 && m.loadFactor <= 1.5);
    const avgLoadFactor = lfMos.length ? lfMos.reduce((s, m) => s + m.loadFactor, 0) / lfMos.length : null;

    const annualRatchet = t12months.reduce((s, m) => s + m.ratchetCost, 0);

    // Insight strings
    const insights = [];
    if (demandPct != null && demandPct > 0) {
      const pctStr = (demandPct * 100).toFixed(0) + '%';
      if (demandPct >= 0.4) {
        insights.push(
          'Demand charges represent <strong>' +
            pctStr +
            '</strong> of the electric bill. For most commercial buildings, reducing peak demand is more cost-effective than reducing total energy use alone.',
        );
      } else {
        insights.push('Demand charges represent <strong>' + pctStr + '</strong> of the electric bill.');
      }
    }
    if (annualRatchet > 100 && peakMo) {
      insights.push(
        'An estimated <strong>$' +
          annualRatchet.toLocaleString('en-US', { maximumFractionDigits: 0 }) +
          ' per year</strong> in ratchet charges — billing demand exceeds metered demand in months where the ratchet clause is active. The summer peak sets a demand floor for the following 11 months.',
      );
    }
    if (avgLoadFactor != null && avgLoadFactor < 0.3) {
      insights.push(
        'Average load factor of <strong>' +
          (avgLoadFactor * 100).toFixed(0) +
          '%</strong> indicates highly concentrated usage — typical of buildings where HVAC equipment starts simultaneously. Staggered equipment start sequences can reduce peak demand by 10–20% without reducing total energy use.',
      );
    } else if (avgLoadFactor != null && avgLoadFactor < 0.4) {
      insights.push(
        'Average load factor of <strong>' +
          (avgLoadFactor * 100).toFixed(0) +
          '%</strong>. A load factor below 33% is a signal of concentrated morning startup peaks. Well-managed commercial buildings typically reach 50%+.',
      );
    }
    const hasAnyRatchet = t12months.some((m) => m.ratchetGap > 5);
    if (hasAnyRatchet && !insights.some((s) => s.includes('ratchet'))) {
      const ratchetMos = t12months.filter((m) => m.ratchetGap > 5);
      insights.push(
        'Billed demand exceeds metered demand in <strong>' +
          ratchetMos.length +
          ' of the last 12 months</strong> — the utility ratchet clause is active. Reducing peak summer demand saves money immediately and reduces the ratchet floor for the following year.',
      );
    }

    return {
      months, // trailing 24 months
      t12months, // trailing 12 months
      demandPct,
      peakKW,
      peakMo,
      avgLoadFactor,
      annualRatchet,
      insights,
      hasGranular: months.some((m) => m.hasGranular),
    };
  })();

  // ── Column visibility flags — computed ONCE, used by both headers and rows ──
  const hasKwData = isElec && Object.keys(perfDemByYm).length > 0;
  const hasBilKW =
    hasKwData &&
    filteredPostRows.some((r) => {
      const d = perfDemByYm[r.ym];
      return d && d.bilKW > 0 && Math.abs(d.bilKW - d.demKW) > 0.5;
    });
  const hasKwCost =
    hasKwData &&
    filteredPostRows.some((r) => {
      const d = perfDemByYm[r.ym];
      return d && (d.kwCost || 0) + (d.facKWCost || 0) > 0;
    });
  const hasKwhCostSav =
    isElec &&
    filteredPostRows.some((r) => {
      const d = perfDemByYm[r.ym];
      return d && d.kwhRate > 0;
    });
  const hasExpKW = hasKwData && Object.values(blDemKWByCalMo).some((v) => v > 0);
  const hasKwCostSav = hasKwCost && hasExpKW;
  const hasTotalCostSav = hasKwhCostSav || hasKwCostSav;
  const hasGasCostSav = !isElec && Object.keys(gasCostByYm).length > 0;

  // Use shared renderer for table and per-row savings (single source of truth).
  // Pass effectiveRows so the table uses normal-weather baselines when _useNormalWeather is active.
  const _perfResult = buildMeterPerfTableHTML(m, bills, incl, {
    mode: 'tab',
    projId: udSelProjId,
    bldgId: udSelBldgId,
    filterYMs: filteredPostRows.length ? filteredPostRows.map((r) => r.ym) : truePostRows.map((r) => r.ym),
    effectiveRows: _useNormalWeather ? _effectiveRows : null,
  });
  const _perfRowSavings = (_perfResult.rows || []).map((r) => ({
    ym: r.ym,
    savings: r.savings,
    kwhSaved: r.sav,
    kwhCostSav: r.kwhCostSav || 0,
    kwCostSav: r.kwCostSav || 0,
    thermCostSav: r.thermCostSav || 0,
  }));

  // Cost Delta = exact sum of the Total Savings ($) column values
  const savCost = _perfRowSavings.length ? _perfRowSavings.reduce((s, d) => s + d.savings, 0) : null;

  // Quarterly savings: current quarter first, fall back to most recent quarter with data
  const _qtrSavings = (() => {
    if (!_perfRowSavings.length) return { total: null, projected: null, monthsWithData: 0, label: '', waiting: [] };
    const _qtrMonths = (y, q) => [0, 1, 2].map((i) => y + '-' + String(q * 3 + i + 1).padStart(2, '0'));
    const _qtrLabel = (q) => ['Q1', 'Q2', 'Q3', 'Q4'][q];
    const now = new Date();
    const curY = now.getFullYear();
    const curQ = Math.floor(now.getMonth() / 3);
    // Try current quarter first
    let qMonths = _qtrMonths(curY, curQ);
    let qtrRows = _perfRowSavings.filter((d) => qMonths.includes(d.ym));
    let label = _qtrLabel(curQ) + ' ' + curY;
    // If no data in current quarter, find most recent quarter with data
    if (!qtrRows.length) {
      const sortedYms = _perfRowSavings.map((d) => d.ym).sort();
      const lastYm = sortedYms[sortedYms.length - 1];
      const [ly, lm] = lastYm.split('-').map(Number);
      const lastQ = Math.floor((lm - 1) / 3);
      qMonths = _qtrMonths(ly, lastQ);
      qtrRows = _perfRowSavings.filter((d) => qMonths.includes(d.ym));
      label = _qtrLabel(lastQ) + ' ' + ly;
    }
    const qtrTotal = qtrRows.reduce((s, d) => s + d.savings, 0);
    const monthsWithData = qtrRows.length;
    const projected = monthsWithData > 0 && monthsWithData < 3 ? (qtrTotal / monthsWithData) * 3 : null;
    return {
      total: monthsWithData > 0 ? qtrTotal : null,
      projected,
      monthsWithData,
      label,
      waiting: weatherWaitingMonths(udSelProjId, qMonths),
    };
  })();

  // ── Stats pills (built AFTER savings pre-computation) ──
  const _savFmtPill = (v) =>
    ({ '+': '−', '−': '+', '': '' }[savingsSign(v, 0)]) + ' $' + Math.abs(v).toLocaleString(undefined, { maximumFractionDigits: 0 });
  const statsHTML =
    '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">' +
    blPill(blAvgMo.toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' ' + unit + ' per month', 'Baseline Average') +
    (blRegrAvgMo != null
      ? blPill(
          blRegrAvgMo.toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' ' + unit + ' per month',
          'Normalized Baseline Average',
          'var(--violet)',
        )
      : '') +
    blPill(postAvgMo.toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' ' + unit + ' per month', 'Post-Baseline Average') +
    blPill(
      savingsSign(savPct, 1) + Math.abs(savPct).toFixed(1) + '%',
      savingsSign(savPct, 1) === '−' ? 'Increase' : 'Reduction',
      savingsSignColor(savPct, 1, 'var(--em)', 'var(--danger)', 'var(--text)'),
    ) +
    (savCost !== null ? blPill(_savFmtPill(savCost), 'Cost Delta', savingsSignColor(savCost, 0, 'var(--em)', 'var(--danger)', 'var(--text)')) : '') +
    (_qtrSavings.total !== null && _qtrSavings.waiting.length
      ? blPill(savingsOrWaiting(_qtrSavings.waiting, 0), _qtrSavings.label + ' Savings', 'var(--text2)')
      : _qtrSavings.total !== null
      ? blPill(
          _savFmtPill(_qtrSavings.total),
          _qtrSavings.label + ' Savings (' + _qtrSavings.monthsWithData + ' of 3 months)',
          savingsSignColor(_qtrSavings.total, 0, 'var(--em)', 'var(--danger)', 'var(--text)'),
        )
      : '') +
    (_qtrSavings.projected !== null && _qtrSavings.monthsWithData < 3 && !_qtrSavings.waiting.length
      ? blPill(_savFmtPill(_qtrSavings.projected), 'Projected ' + _qtrSavings.label + ' Savings', 'var(--warn)')
      : '') +
    (blEUI != null ? blPill(blEUI.toFixed(1) + ' kBtu/ft² per year', 'Baseline Site Energy Use Intensity') : '') +
    (rolling12EUI != null
      ? blPill(rolling12EUI.toFixed(1) + ' kBtu/ft² per year', '12-Month Site Energy Use Intensity', 'var(--warn)')
      : '') +
    '</div>';

  // -- Table HTML from shared renderer (rows, sum row, headers all handled by buildMeterPerfTableHTML) --

  // ── kW demand map for all chartRows (electric only) ──
  const perfKwByYm = {};
  if (isElec) {
    chartRows.forEach((r) => {
      const bfr = bills.filter((b) => billMonth(b, bills) === r.ym);
      // Actual kW of the month = the one kW of a month (getMonthSavingsKw, rates.js); the second line is the Billed kW the bill prints
      const demKW = getMonthSavingsKw(bfr);
      const bilKW = getMonthBilledKwPrinted(bfr);
      if (demKW > 0 || bilKW > 0) perfKwByYm[r.ym] = { demKW, bilKW, era: r.era };
    });
  }
  const hasPerfKwData = Object.keys(perfKwByYm).length > 0;

  // ── Anomaly detection ──
  // computeAnomalyScores / detectRateChanges / getBaseloadTrend are defined in
  // computations/anomaly-detection.js, loaded before this file.
  const _anomalyScoreMap =
    typeof computeAnomalyScores === 'function' ? computeAnomalyScores(m, allRows, blRows, bills, incl) : {};
  const _anomalyRateMap = typeof detectRateChanges === 'function' ? detectRateChanges(m, bills, incl) : {};
  const _anomalyBaseloadTrend = typeof getBaseloadTrend === 'function' ? getBaseloadTrend(m, allRows, blRows) : null;
  const anomalySection =
    typeof anomalyAlertHTML === 'function' && filteredPostRows.length
      ? '<div style="margin-bottom:14px">' +
        '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2);margin-bottom:8px">Anomaly Detection</div>' +
        anomalyAlertHTML(_anomalyScoreMap, _anomalyRateMap, _anomalyBaseloadTrend, unit) +
        '</div>'
      : '';

  const chartSection = _perfChartVis
    ? '<div>' +
      '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2);margin-bottom:8px">' +
      perfChartLabel +
      '</div>' +
      '<div class="ma-chart-wrap"><canvas id="perfChart"></canvas></div>' +
      '<div style="display:flex;gap:10px;margin-top:8px;font-size:11px;color:var(--text2);flex-wrap:wrap">' +
      '<span style="display:flex;align-items:center;gap:4px"><span style="width:10px;height:10px;background:rgba(120,130,160,0.45);border-radius:2px;display:inline-block"></span>Pre-Baseline (Actual)</span>' +
      '<span style="display:flex;align-items:center;gap:4px"><span style="width:10px;height:10px;background:rgba(0,212,170,0.8);border-radius:2px;display:inline-block"></span>Baseline (Actual)</span>' +
      '<span style="display:flex;align-items:center;gap:4px"><span style="width:10px;height:10px;background:rgba(100,160,255,0.75);border-radius:2px;display:inline-block"></span>Post-Baseline (Actual)</span>' +
      (hasRegr_p
        ? '<span style="display:flex;align-items:center;gap:4px"><span style="width:10px;height:3px;background:rgba(142,68,173,0.9);border-radius:1px;display:inline-block"></span>Baseline (Normalized)</span>'
        : '<span style="display:flex;align-items:center;gap:4px"><span style="width:10px;height:3px;background:var(--warn);border-radius:1px;display:inline-block"></span>Baseline Average</span>') +
      '</div>' +
      (isElec && hasPerfKwData
        ? '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2);margin:16px 0 8px">Actual kW Demand — All Periods</div>' +
          '<div class="ma-chart-wrap" style="height:280px"><canvas id="perfKwChart"></canvas></div>'
        : '') +
      '</div>'
    : '<div></div>';

  // ── Demand Analytics HTML section ──
  const demandSection = (() => {
    if (!_demAnalytics) return '';
    const da = _demAnalytics;
    const nc = (v) => (v != null ? '$' + Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 0 }) : '—');
    const n1 = (v) => (v != null ? v.toLocaleString('en-US', { maximumFractionDigits: 1 }) : '—');
    const pct = (v) => (v != null ? (v * 100).toFixed(0) + '%' : '—');

    // KPI card helper
    const kpiCard = (label, value, sub, accentColor) =>
      '<div style="background:var(--s3);border:1px solid var(--border);border-radius:8px;padding:12px 14px;min-width:120px;flex:1">' +
      '<div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">' +
      label +
      '</div>' +
      '<div style="font-size:20px;font-weight:800;color:' +
      (accentColor || 'var(--text)') +
      ';font-family:var(--mono,monospace);line-height:1.1">' +
      value +
      '</div>' +
      (sub ? '<div style="font-size:10px;color:var(--text3);margin-top:3px">' + sub + '</div>' : '') +
      '</div>';

    // KPI values
    const demPctColor =
      da.demandPct == null
        ? 'var(--text)'
        : da.demandPct >= 0.4
          ? 'var(--warn)'
          : da.demandPct < 0.3
            ? 'var(--em)'
            : 'var(--text)';
    const lfColor =
      da.avgLoadFactor == null
        ? 'var(--text)'
        : da.avgLoadFactor >= 0.4
          ? 'var(--em)'
          : da.avgLoadFactor >= 0.3
            ? 'var(--warn)'
            : 'var(--danger)';
    const ratchetColor = da.annualRatchet > 100 ? 'var(--warn)' : 'var(--text)';
    const peakSub = da.peakMo ? 'in ' + da.peakMo.label : 'trailing 12 months';

    const kpiRow =
      '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px">' +
      kpiCard('Demand % of Bill', da.demandPct != null ? pct(da.demandPct) : '—', 'trailing 12-month average', demPctColor) +
      kpiCard('Peak Demand', da.peakKW != null ? n1(da.peakKW) + ' kW' : '—', peakSub, 'var(--text)') +
      kpiCard(
        'Average Load Factor',
        da.avgLoadFactor != null ? pct(da.avgLoadFactor) : '—',
        'trailing 12-month average',
        lfColor,
      ) +
      kpiCard(
        'Estimated Ratchet Cost',
        da.annualRatchet > 0 ? nc(da.annualRatchet) + ' per year' : '$0',
        'billed − metered × rate',
        ratchetColor,
      ) +
      '</div>';

    // Granular data note
    const granularNote = !da.hasGranular
      ? '<div style="font-size:11px;color:var(--text3);background:var(--s3);border:1px solid var(--border);border-radius:5px;padding:6px 10px;margin-bottom:12px">' +
        'Note: Detailed demand breakdown not available — bills do not have granular charge fields (demandCharge, facilitiesCharge). Showing totals from kwCost/facKWCost.' +
        '</div>'
      : '';

    // Insight callouts
    const insightHTML = da.insights.length
      ? '<div style="display:flex;flex-direction:column;gap:6px;margin-bottom:14px">' +
        da.insights
          .map(
            (txt) =>
              '<div style="font-size:12px;color:var(--text2);background:var(--s3);border-left:3px solid var(--em);border-radius:0 5px 5px 0;padding:7px 10px;line-height:1.5">' +
              txt +
              '</div>',
          )
          .join('') +
        '</div>'
      : '';

    // Chart canvases
    const chartCanvases =
      '<div style="display:grid;grid-template-columns:1fr;gap:16px">' +
      '<div>' +
      '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2);margin-bottom:6px">Cost Breakdown by Month</div>' +
      '<div style="font-size:10px;color:var(--text3);margin-bottom:6px">Demand (kW charges + TDC) · Facilities · Energy · Fixed</div>' +
      '<div class="ma-chart-wrap" style="height:220px"><canvas id="demCostChart"></canvas></div>' +
      '</div>' +
      '<div>' +
      '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2);margin-bottom:6px">Peak Demand Trend</div>' +
      '<div style="font-size:10px;color:var(--text3);margin-bottom:6px">Metered kW · Billed kW (ratchet floor) · Facilities kW (12-month rolling peak)</div>' +
      '<div class="ma-chart-wrap" style="height:220px"><canvas id="demTrendChart"></canvas></div>' +
      '</div>' +
      '<div>' +
      '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2);margin-bottom:6px">Load Factor Trend</div>' +
      '<div style="font-size:10px;color:var(--text3);margin-bottom:6px">kWh ÷ (Actual metered kW × 24 × days) — not billed/ratchet kW · dashed lines: 33% typical school · 50% target</div>' +
      '<div class="ma-chart-wrap" style="height:180px"><canvas id="demLFChart"></canvas></div>' +
      '</div>' +
      '<div>' +
      '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2);margin-bottom:6px">Minimum Hours</div>' +
      '<div style="font-size:10px;color:var(--text3);margin-bottom:6px">kWh ÷ Actual kW — hours demand would need to run at peak to deliver actual energy</div>' +
      '<div class="ma-chart-wrap" style="height:180px"><canvas id="demMinHoursChart"></canvas></div>' +
      '</div>' +
      '</div>';

    return (
      '<div style="margin-top:20px;border-top:1px solid var(--border);padding-top:16px">' +
      '<div style="font-size:13px;font-weight:800;font-family:var(--head);letter-spacing:-.01em;margin-bottom:12px;color:var(--text)">Demand Charge Analysis</div>' +
      granularNote +
      kpiRow +
      insightHTML +
      chartCanvases +
      '</div>'
    );
  })();

  pane.innerHTML =
    '<div style="margin-bottom:14px"><div style="font-size:16px;font-weight:800;font-family:var(--head);letter-spacing:-.01em">⚡ ' +
    (m.name || 'Meter') +
    ' — Meter Performance</div></div>' +
    statsHTML +
    basisNote_p +
    weatherModeBar +
    yearPills +
    '<div style="margin-bottom:14px">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px;margin-bottom:4px">' +
    '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2)">Post-Baseline Monthly vs Baseline</div>' +
    (filteredPostRows.length && _perfResult.html && typeof tableZoomControlHTML === 'function'
      ? tableZoomControlHTML('perf-table-wrap', 'en_perf_zoom', 'perf-zoom-lbl')
      : '') +
    '</div>' +
    '<div style="font-size:11px;color:var(--text3);margin-bottom:8px">' +
    (hasRegr_p
      ? 'Baseline = weather-normalized calendar month value · <span style="color:var(--violet)">🔬 R</span> = regression-derived'
      : 'Baseline = calendar month normalized value (simple average)') +
    '</div>' +
    (filteredPostRows.length && _perfResult.html
      ? _perfResult.html
      : '<div style="font-size:12px;color:var(--text3);padding:20px;text-align:center">No post-baseline data yet — add billing periods after <strong>' +
        fmtMon(blEnd + '-01') +
        '</strong></div>') +
    '</div>' +
    anomalySection +
    perfControlBar +
    chartSection +
    demandSection;

  // Apply persisted zoom to perf table (restores stored zoom level on every tab open)
  if (filteredPostRows.length && _perfResult.html && typeof setTableZoom === 'function') {
    requestAnimationFrame(function () {
      setTableZoom('perf-table-wrap', null, 'en_perf_zoom', 'perf-zoom-lbl');
    });
  }

  if (_perfChartVis) {
    requestAnimationFrame(() => {
      drawPerfChart(
        'perfChart',
        chartRows,
        blAvgDay,
        blAvgMo,
        barColors,
        unit,
        bills,
        incl,
        _perfMetric,
        _perfOverlay,
        _anomalyScoreMap,
      );
    });
    if (isElec && hasPerfKwData) {
      requestAnimationFrame(() => {
        const kwCanvas = document.getElementById('perfKwChart');
        if (!kwCanvas) return;
        if (_maCharts['perfKwChart']) {
          _maCharts['perfKwChart'].destroy();
        }
        const kwLabels = chartRows.map((r) => r.label);
        const kwColors = chartRows.map((r) =>
          r.era === 'baseline'
            ? 'rgba(0,212,170,0.8)'
            : r.era === 'pre'
              ? 'rgba(120,130,160,0.35)'
              : 'rgba(100,160,255,0.75)',
        );
        const hasBilKW2 = chartRows.some((r) => {
          const d = perfKwByYm[r.ym];
          return d && d.bilKW > 0 && Math.abs(d.bilKW - d.demKW) > 0.5;
        });
        const kwDatasets = [
          {
            label: 'Actual kW',
            data: chartRows.map((r) => {
              const d = perfKwByYm[r.ym];
              return d ? +d.demKW.toFixed(1) : null;
            }),
            backgroundColor: kwColors,
            borderColor: kwColors.map((c) => c.replace(/[\d.]+\)$/, '1)')),
            borderWidth: 1,
            borderRadius: 3,
          },
        ];
        if (hasBilKW2) {
          kwDatasets.push({
            label: 'Billed kW (as printed)',
            type: 'line',
            data: chartRows.map((r) => {
              const d = perfKwByYm[r.ym];
              return d && d.bilKW > 0 ? +d.bilKW.toFixed(1) : null;
            }),
            borderColor: 'rgba(255,200,80,0.85)',
            backgroundColor: 'transparent',
            pointBackgroundColor: 'rgba(255,200,80,0.9)',
            borderWidth: 2,
            pointRadius: 3,
            tension: 0.3,
          });
        }
        if (Object.keys(_kwNormByYm).length > 0) {
          kwDatasets.push({
            label: 'Baseline kW',
            type: 'line',
            data: chartRows.map((r) => {
              const v = _kwNormByYm[r.ym];
              return v != null ? +v.toFixed(1) : null;
            }),
            borderColor: 'rgba(139,92,246,0.9)',
            backgroundColor: 'transparent',
            pointBackgroundColor: 'rgba(139,92,246,1)',
            borderWidth: 2,
            borderDash: [5, 4],
            pointRadius: 3,
            tension: 0.3,
            order: 0,
          });
        }
        const _hasExpKw = Object.keys(_kwNormByYm).length > 0;
        _maCharts['perfKwChart'] = new Chart(kwCanvas, {
          type: 'bar',
          data: { labels: kwLabels, datasets: kwDatasets },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
              legend: {
                display: hasBilKW2 || _hasExpKw,
                position: 'top',
                labels: { color: SharedCharts.textColor(), font: { size: 11 }, boxWidth: 12, padding: 12 },
              },
              tooltip: {
                callbacks: {
                  label: (ctx) =>
                    ctx.parsed.y != null
                      ? ' ' +
                        ctx.dataset.label +
                        ': ' +
                        ctx.parsed.y.toLocaleString('en-US', {
                          minimumFractionDigits: 4,
                          maximumFractionDigits: 4,
                        }) +
                        ' kW'
                      : null,
                },
              },
            },
            scales: {
              x: {
                ticks: { color: SharedCharts.textColor(), font: { size: 10 }, maxRotation: 45 },
                grid: { color: 'rgba(255,255,255,0.10)' },
              },
              y: {
                beginAtZero: true,
                ticks: { color: SharedCharts.textColor(), font: { size: 10 } },
                grid: { color: 'rgba(255,255,255,0.12)' },
                title: { display: true, text: 'kW', color: SharedCharts.textColor(), font: { size: 11 } },
              },
            },
          },
        });
      });
    }
  }

  // ── Demand Analytics Charts ──
  if (_demAnalytics && _demAnalytics.months.length > 0) {
    requestAnimationFrame(() => {
      if (typeof drawDemandCostChart === 'function') drawDemandCostChart('demCostChart', _demAnalytics.months);
    });
    requestAnimationFrame(() => {
      if (typeof drawDemandTrendChart === 'function') drawDemandTrendChart('demTrendChart', _demAnalytics.months);
    });
    requestAnimationFrame(() => {
      if (typeof drawLoadFactorChart === 'function') drawLoadFactorChart('demLFChart', _demAnalytics.months);
    });
    requestAnimationFrame(() => {
      if (typeof drawMinimumHoursChart === 'function') drawMinimumHoursChart('demMinHoursChart', _demAnalytics.months);
    });
  }
}

function setPerfYearFilter(mid, val) {
  _perfYearFilter = val;
  const b = getUDBldg(udSelProjId, udSelBldgId);
  if (!b) return;
  const m = b.meters.find((m) => m.id === mid);
  if (!m) return;
  const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
  const incl = m.inclusive !== false;
  const _aw2 = window._udActiveWrap || document.getElementById('udDetailWrap');
  const pane = (_aw2 ? _aw2.querySelector('#maPane') : null) || document.getElementById('maPane');
  if (!pane) return;
  renderPerfPane(pane, m, bills, incl);
}

function drawPerfChart(canvasId, rows, blAvgDay, blAvgMo, colors, unit, bills, incl, metric, showOverlay, scoreMap) {
  metric = metric || 'total';
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  if (_maCharts[canvasId]) {
    _maCharts[canvasId].destroy();
  }
  const isElecB = unit === 'kWh';
  const isGasB = unit === 'Therms';
  const isPropaneB = unit === 'Gallons'; // Bug #139: propane detection
  const labels = rows.map((r) => r.label);
  const isTotal = metric === 'total';
  const mainData = isTotal ? rows.map((r) => +r.usage.toFixed(0)) : rows.map((r) => +r.usagePerDay.toFixed(2));
  const blRef = isTotal ? +blAvgMo.toFixed(0) : +blAvgDay.toFixed(2);
  const yLabel = isTotal ? unit + '/Month' : unit + '/Day';
  const hasRegr = rows.some((r) => r.regrBaseline != null);

  // Bars = Actual usage; Baseline shown as a line (purple when regression active)
  const blLineData = hasRegr
    ? rows.map((r) =>
        r.regrBaseline == null
          ? null
          : isTotal
            ? +r.regrBaseline.toFixed(0)
            : +(r.regrBaseline / r.normDays).toFixed(2),
      )
    : rows.map(() => blRef);

  // Build actual usage by norm-month from raw bills
  const billByYmMain = {};
  if (bills && bills.length) {
    bills.forEach((b) => {
      if (!b.start || !b.end) return;
      const ym = billMonth(b, bills);
      const usage = isElecB
        ? parseBillNumberOrZero(b.kwh) || 0
        : isGasB
          ? resolveGasUsageTherms(b)
          : isPropaneB
            ? parseBillNumberOrZero(b.gallonsDelivered) || parseBillNumberOrZero(b.kwh) || 0 // Bug #139: propane uses gallonsDelivered
            : parseBillNumberOrZero(b.usage) || 0;
      const days = Math.max(1, parseInt(calcDays(b.start, b.end, incl)) || 1);
      if (!billByYmMain[ym] || usage > 0) billByYmMain[ym] = { usage, days };
    });
  }

  // Actual kWh bars (era-colored)
  const datasets = [
    {
      label: 'Actual ' + unit,
      data: rows.map((r) => {
        const bd = billByYmMain[r.ym];
        return bd ? (isTotal ? +bd.usage.toFixed(0) : +(bd.usage / bd.days).toFixed(2)) : null;
      }),
      backgroundColor: colors,
      borderColor: colors.map((c) => c.replace(/[\d.]+\)$/, '1)')),
      borderWidth: 1,
      borderRadius: 3,
      order: 3,
    },
  ];

  // Baseline line — purple when regression active, amber dashed when fallback avg
  datasets.push({
    label: hasRegr ? 'Baseline ' + unit : 'Baseline Average',
    data: blLineData,
    type: 'line',
    borderColor: hasRegr ? 'rgba(142,68,173,0.9)' : 'rgba(245,158,11,0.9)',
    backgroundColor: 'transparent',
    borderWidth: 2,
    borderDash: [5, 4],
    pointRadius: hasRegr ? 3 : 0,
    pointBackgroundColor: hasRegr ? 'rgba(142,68,173,1)' : undefined,
    tension: 0.3,
    fill: false,
    order: 1,
  });

  _maCharts[canvasId] = new Chart(canvas, {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: true,
          labels: { color: SharedCharts.textColor(), font: { size: 10 }, boxWidth: 12, padding: 10 },
        },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const v = ctx.parsed.y;
              if (v == null) return null;
              if (ctx.dataset.label === 'Baseline Average')
                return ' Baseline average: ' + (isTotal ? v.toFixed(0) : v.toFixed(2)) + ' ' + yLabel;
              if (ctx.dataset.label.startsWith('Baseline ') || ctx.dataset.label.startsWith('Actual '))
                return (
                  ' ' +
                  ctx.dataset.label +
                  ': ' +
                  (isTotal ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : v.toFixed(2)) +
                  ' ' +
                  yLabel
                );
              const era = rows[ctx.dataIndex]?.era;
              const tag = era === 'pre' ? 'Pre-Baseline' : era === 'baseline' ? 'Baseline' : 'Post-Baseline';
              return (
                ' ' +
                (era ? tag : ctx.dataset.label) +
                ': ' +
                (isTotal ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : v.toFixed(2)) +
                ' ' +
                yLabel
              );
            },
          },
        },
      },
      scales: {
        x: { ticks: { font: { size: 10 }, maxRotation: 45 }, grid: { color: 'rgba(255,255,255,0.10)' } },
        y: {
          ticks: { font: { size: 10 } },
          grid: { color: 'rgba(255,255,255,0.06)' },
          title: { display: true, text: yLabel, font: { size: 10 } },
        },
      },
    },
  });
}

/* ══════════════════════════════════════════
   DEMAND ANALYTICS CHARTS
   All three receive the `bills` array from
   _demAnalytics.months — each element has:
     label, demandKW, billedKW, facKW,
     demandCost, facilitiesCost, energyCost,
     fixedCost, loadFactor, normDays, kwh
   ══════════════════════════════════════════ */

function drawDemandCostChart(canvasId, bills) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  if (_maCharts[canvasId]) {
    _maCharts[canvasId].destroy();
  }

  const labels = bills.map((b) => b.label);

  // Stacked cost breakdown datasets
  const datasets = [
    {
      label: 'Demand Charge',
      data: bills.map((b) => +(b.demandCost || 0).toFixed(2)),
      backgroundColor: 'rgba(100,160,255,0.80)',
      borderColor: 'rgba(100,160,255,1)',
      borderWidth: 1,
      stack: 'cost',
    },
    {
      label: 'Facilities Charge',
      data: bills.map((b) => +(b.facilitiesCost || 0).toFixed(2)),
      backgroundColor: 'rgba(139,92,246,0.75)',
      borderColor: 'rgba(139,92,246,1)',
      borderWidth: 1,
      stack: 'cost',
    },
    {
      label: 'Energy Charge',
      data: bills.map((b) => +(b.energyCost || 0).toFixed(2)),
      backgroundColor: 'rgba(0,212,170,0.72)',
      borderColor: 'rgba(0,212,170,1)',
      borderWidth: 1,
      stack: 'cost',
    },
    {
      label: 'Fixed Charges',
      data: bills.map((b) => +(b.fixedCost || 0).toFixed(2)),
      backgroundColor: 'rgba(245,158,11,0.72)',
      borderColor: 'rgba(245,158,11,1)',
      borderWidth: 1,
      stack: 'cost',
    },
  ];

  _maCharts[canvasId] = new Chart(canvas, {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: true,
          position: 'top',
          labels: { color: SharedCharts.textColor(), font: { size: 10 }, boxWidth: 12, padding: 10 },
        },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const v = ctx.parsed.y;
              if (v == null || v === 0) return null;
              return (
                ' ' +
                ctx.dataset.label +
                ': $' +
                v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })
              );
            },
          },
        },
      },
      scales: {
        x: {
          stacked: true,
          ticks: { color: SharedCharts.textColor(), font: { size: 10 }, maxRotation: 45 },
          grid: { color: 'rgba(255,255,255,0.10)' },
        },
        y: {
          stacked: true,
          beginAtZero: true,
          ticks: {
            color: SharedCharts.textColor(),
            font: { size: 10 },
            callback: (v) => '$' + v.toLocaleString('en-US', { maximumFractionDigits: 0 }),
          },
          grid: { color: 'rgba(255,255,255,0.06)' },
          title: { display: true, text: 'Cost ($)', color: SharedCharts.textColor(), font: { size: 10 } },
        },
      },
    },
  });
}

function drawDemandTrendChart(canvasId, bills) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  if (_maCharts[canvasId]) {
    _maCharts[canvasId].destroy();
  }

  const labels = bills.map((b) => b.label);
  const hasActual = bills.some((b) => (b.demandKW || 0) > 0);
  const hasBilled = bills.some((b) => (b.billedKW || 0) > 0);
  const hasFac = bills.some((b) => (b.facKW || 0) > 0);

  const datasets = [];

  if (hasActual) {
    datasets.push({
      label: 'Actual kW',
      data: bills.map((b) => (b.demandKW > 0 ? +b.demandKW.toFixed(1) : null)),
      borderColor: 'rgba(100,160,255,0.9)',
      backgroundColor: 'rgba(100,160,255,0.15)',
      borderWidth: 2,
      pointRadius: 3,
      pointBackgroundColor: 'rgba(100,160,255,1)',
      tension: 0.3,
      fill: false,
    });
  }

  if (hasBilled) {
    datasets.push({
      label: 'Billed kW',
      data: bills.map((b) => (b.billedKW > 0 ? +b.billedKW.toFixed(1) : null)),
      borderColor: 'rgba(245,158,11,0.9)',
      backgroundColor: 'transparent',
      borderWidth: 2,
      borderDash: [5, 4],
      pointRadius: 3,
      pointBackgroundColor: 'rgba(245,158,11,1)',
      tension: 0.3,
      fill: false,
    });
  }

  if (hasFac) {
    datasets.push({
      label: 'Facilities kW',
      data: bills.map((b) => (b.facKW > 0 ? +b.facKW.toFixed(1) : null)),
      borderColor: 'rgba(139,92,246,0.9)',
      backgroundColor: 'transparent',
      borderWidth: 2,
      borderDash: [3, 3],
      pointRadius: 3,
      pointBackgroundColor: 'rgba(139,92,246,1)',
      tension: 0.3,
      fill: false,
    });
  }

  _maCharts[canvasId] = new Chart(canvas, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: datasets.length > 1,
          position: 'top',
          labels: { color: SharedCharts.textColor(), font: { size: 10 }, boxWidth: 12, padding: 10 },
        },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const v = ctx.parsed.y;
              if (v == null) return null;
              return ' ' + ctx.dataset.label + ': ' + v.toFixed(1) + ' kW';
            },
          },
        },
      },
      scales: {
        x: {
          ticks: { color: SharedCharts.textColor(), font: { size: 10 }, maxRotation: 45 },
          grid: { color: 'rgba(255,255,255,0.10)' },
        },
        y: {
          beginAtZero: false,
          ticks: { color: SharedCharts.textColor(), font: { size: 10 } },
          grid: { color: 'rgba(255,255,255,0.06)' },
          title: { display: true, text: 'kW', color: SharedCharts.textColor(), font: { size: 10 } },
        },
      },
    },
  });
}

function drawLoadFactorChart(canvasId, bills) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  if (_maCharts[canvasId]) {
    _maCharts[canvasId].destroy();
  }

  const labels = bills.map((b) => b.label);

  // Load factor = kWh / (demandKW x 24 x days); already computed as b.loadFactor
  // Color-code bars: green >0.5, yellow 0.3-0.5, red <0.3
  const data = bills.map((b) => (b.loadFactor != null ? +b.loadFactor.toFixed(3) : null));
  const colors = data.map((v) => {
    if (v == null) return 'rgba(120,130,150,0.4)';
    if (v >= 0.5) return 'rgba(0,212,170,0.80)';
    if (v >= 0.3) return 'rgba(245,158,11,0.80)';
    return 'rgba(239,68,68,0.80)';
  });
  const borderColors = colors.map((c) => c.replace('0.80)', '1)').replace('0.4)', '1)'));

  _maCharts[canvasId] = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Load Factor',
          data,
          backgroundColor: colors,
          borderColor: borderColors,
          borderWidth: 1,
          borderRadius: 3,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const v = ctx.parsed.y;
              if (v == null) return null;
              const pct = (v * 100).toFixed(1) + '%';
              const grade = v >= 0.5 ? 'Good' : v >= 0.3 ? 'Fair' : 'Poor';
              return ' Load Factor: ' + pct + ' (' + grade + ')';
            },
          },
        },
      },
      scales: {
        x: {
          ticks: { color: SharedCharts.textColor(), font: { size: 10 }, maxRotation: 45 },
          grid: { color: 'rgba(255,255,255,0.10)' },
        },
        y: {
          beginAtZero: true,
          min: 0,
          ticks: {
            color: SharedCharts.textColor(),
            font: { size: 10 },
            callback: (v) => (v * 100).toFixed(0) + '%',
          },
          grid: { color: 'rgba(255,255,255,0.06)' },
          title: { display: true, text: 'Load Factor %', color: SharedCharts.textColor(), font: { size: 10 } },
        },
      },
    },
  });
}

function drawMinimumHoursChart(canvasId, bills) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  if (_maCharts[canvasId]) {
    _maCharts[canvasId].destroy();
  }

  const labels = bills.map((b) => b.label);

  // Minimum Hours = kWh ÷ Actual kW — hours demand would need to run at peak to deliver actual energy
  const data = bills.map((b) => (b.demandKW > 0 && b.kwh > 0 ? +(b.kwh / b.demandKW).toFixed(2) : null));

  _maCharts[canvasId] = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Minimum Hours',
          data,
          backgroundColor: 'rgba(100,220,160,0.75)',
          borderColor: 'rgba(100,220,160,1)',
          borderWidth: 1,
          borderRadius: 3,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const v = ctx.parsed.y;
              if (v == null) return null;
              return ' Min Hours: ' + v.toFixed(1) + ' hours';
            },
          },
        },
      },
      scales: {
        x: {
          ticks: { color: SharedCharts.textColor(), font: { size: 10 }, maxRotation: 45 },
          grid: { color: 'rgba(255,255,255,0.10)' },
        },
        y: {
          beginAtZero: true,
          ticks: {
            color: SharedCharts.textColor(),
            font: { size: 10 },
            callback: (v) => v + ' hours',
          },
          grid: { color: 'rgba(255,255,255,0.06)' },
          title: { display: true, text: 'Hours', color: SharedCharts.textColor(), font: { size: 10 } },
        },
      },
    },
  });
}
