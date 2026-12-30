// app/sync-classification.js — the ONE classification map for every persisted key.
//
// Declares, for every key CompanyHub ever passes to DB.set()/DB.remove() (whether via
// the sset()/sget() wrappers in app/core.js or a direct DB.set() call), which of
// THREE buckets that key belongs to:
//   - 'synced'    — server-authoritative shared data (both users edit the same row).
//   - 'per-user'  — UI prefs/view/layout state that should follow the SIGNED-IN USER
//                   (namespaced client-side by their Entra oid — see classifyKey()).
//   - 'local-only' — never leaves this browser at all.
//
// Consumed by TWO call sites (do not fork this into two lists):
//   1. Phase 2a — the runtime `_shouldReplicate`/`isPerUser` guards inside app/db.js's
//      DB.set()/DB.remove() replication tail (app/db.js _shouldReplicate/_wireKey).
//   2. Phase 3  — migrate-seed.js's skip list when classifying keys out of a
//      siteBackup()/DB.getAll() export.
//
// Written per supabase-migration-plan-FINAL-2026-07-19.md §11 task 0.5, §1.3, §7,
// extended 2026-07-20 for the per-user-settings-sync feature (client-side key
// prefixing, no server/schema change — see app/db.js `_wireKey`).
//
// Works as a browser global (`window.SyncClassification`, matching the
// `const X = (() => {...})(); window.X = X;` pattern used by app/db.js) AND as a
// Node `require()`-able module for migrate-seed.js and test harnesses.

const SyncClassification = (() => {
  // ── Open question Q5/Q7 (plan §"Open questions", item 5) ──────────────────
  // Weather data (en_wdd_<zip>) SYNCS (M3, 2026-10-06). It also holds the weather
  // CSV a user uploads as a manual override, so two users must see the same
  // months or weather-normalized figures differ. The keys are small.
  const SYNC_WEATHER_CACHE = true;

  // ── SYNCED — server-authoritative, hydrated at load, CAS on write ─────────
  // Each entry is either an exact key or a prefix (dynamic-suffix key family).
  // `prefix: true` means "key.startsWith(pattern)".
  // The site event log (app/site-events.js chLog): one key per month, en_site_events_YYYY-MM, a list of events
  // {id, ts, email, host, version, page, event, detail}, newest first, at most EVENT_LOG_MAX per month. It syncs through
  // the same kv store as the other keys (merged by id when two tabs or users write the same month) but it is
  // diagnostic data, not client data: never in a backup, an export or a restore (isNeverBackupKey), never counted in the
  // sync status, never redrawn, and a failed write is dropped (app/db.js _enqueueWrite).
  const EVENT_LOG_PREFIX = 'en_site_events_';
  const EVENT_LOG_MAX = 2000;
  const SYNCED = [
    {
      pattern: EVENT_LOG_PREFIX,
      prefix: true,
      neverBackup: true,
      note: 'app/site-events.js: en_site_events_<YYYY-MM> = the site event log of that month (version swaps, page errors, sync and report events). Shared by both users, merged by id, newest EVENT_LOG_MAX kept. Diagnostic: never in a backup.',
    },
    {
      pattern: 'en_projects',
      prefix: false,
      note: 'array-of-project-objects, 69 write sites (core.js/calculators.js/csv-import.js/etc.)',
    },
    {
      pattern: 'en_utility_',
      prefix: true,
      note: 'per-project utility data en_utility_<pid> (utility-data.js).',
    },
    {
      pattern: 'en_bills_folder_',
      prefix: true,
      note: 'Bills to upload, the check of a bills folder, one key per project: { checkedAt, files: { <content hash>: { name, bills: [{ account, commodity, start, end, page, result }] } } } (utility-data.js billsFolderCheck). Shared so every signed-in user sees the file names.',
    },
    { pattern: 'en_pdf_bills', prefix: false, note: 'bill metadata list (bill-analysis.js), 13 write sites' },
    {
      pattern: 'en_eqmatrix_',
      prefix: true,
      note: 'equipment-matrix.js: en_eqmatrix_<pid> (data), _cols_<pid>, _cmaps_<pid>, _edits_<pid> — all 4 families share this one prefix',
    },
    {
      pattern: 'en_pricing_',
      prefix: true,
      note: 'pricing-estimator.js: catalog, config, meta, budget_<pid>, estimate_<pid>',
    },
    {
      pattern: 'en_report_history',
      prefix: true,
      note: 'TWO distinct literal forms found in the wild, both covered by this one prefix: the bare global key "en_report_history" (report-engine.js:6813/6830/6897) and the per-project "en_report_history_<projId>" (report-preview.js:555/565) — these are NOT the same key, but both are report-history data and both should sync.',
    },
    { pattern: 'en_report_templates_', prefix: true, note: 'report-engine.js: en_report_templates_<projId>' },
    {
      pattern: 'en_presented_savings',
      prefix: false,
      note: 'computations/savings.js: savings figures printed in a document presented to the client (one record per project + period, entered in app/presented-savings.js); shared by both users',
    },
    { pattern: 'en_agreement_', prefix: true, note: 'agreement-engine.js: config_<pid>, overrides_<pid>' },
    {
      pattern: 'en_customers',
      prefix: false,
      note: 'utility-data.js/energy-savings.js: customer list shared by both users; app/db.js has a union-merge entry for it (same pattern as en_projects/en_tasks)',
    },
    { pattern: 'en_tasks', prefix: false, note: 'core.js: 3 write sites, csv-import.js: 1' },
    {
      pattern: 'en_deleted_records',
      prefix: false,
      note: 'app/db.js deletion records (TOMBSTONE_KEY): the deletion stamp of every record removed from en_projects/en_customers/en_tasks/en_dc_events/ems_leads_v1 (no item copy; that stays local in ch_deleted_items), so a stale browser cannot bring it back. Shared by both users; merged by id, never overwritten.',
    },
    {
      pattern: 'en_dc_events',
      prefix: false,
      note: 'district-calendar.js — write at :144, CAS-tombstone delete at :514 per plan integration #1',
    },
    {
      pattern: 'en_bas_',
      prefix: true,
      note: 'bas-trends.js: en_bas_<pid>, en_bas_raw_<bldgKey>_<equipTag>, en_bas_faultstatus_<pid> — bas-schedules.js: en_bas_snap_<pid> (schedule copies by date), en_bas_hist_<pid> (import history, merged by id), en_bas_acthist_<pid> (schedule action history, own list, merged by id), en_bas_groups_<pid> (scheduling groups), report-engine.js: en_bas_schedhistory_<pid> (the BAS schedule history record the quarterly report prints), bas-audit-log.js: en_bas_auditevents_<pid> (the schedule and set point events read from audit logs, kept once each; the history is rebuilt from them), bas-backup.js: en_bas_backup_<pid> (the facts of the WebCTRL full backup of each server, with its date; the air handler links of the import are in en_bas_airsource_<pid>) — all sub-families share this one prefix',
    },
    { pattern: 'en_alarms_', prefix: true, note: 'bas-alarms.js: en_alarms_<pid>' },
    {
      pattern: 'en_audit_',
      prefix: true,
      note: 'facility-audit.js: en_audit_<pid> = findings the user added or imported plus the user edits to automatic findings. Set points are never stored here. Also holds .evidence = screenshot evidence per Still-need line (file names, note, who, when). Shared by both users.',
    },
    {
      pattern: 'en_auditseq_',
      prefix: true,
      note: 'report-engine.js _a36DetSequenceIds: en_auditseq_<pid> = { rows: [{ library, equipName, id, status, source }], updated }, the control sequences read from the WebCTRL control program pages (canonical ids, no setpoint values). Written by the Facility Audit tab (Import control sequences (CSV), app/audit-sequences.js) through the normal kv-sync write; the Detailed Audit Report System Descriptions read it. Shared by both users.',
    },
    {
      pattern: 'en_auditpics_',
      prefix: true,
      note: 'picture-folder.js: en_auditpics_<pid> = the index of the audit pictures kept in the site file store (pdf_blobs through pdf-sync, key pictures/<pid>/<sha256>): { files: { "<file name>": { key, sha256, size, mtime } }, updated }. Written by the audit report dialog (folder pick) and by _context/tools/2026-11-17-sync-audit-pictures.py. Separate from en_audit_<pid> (not matched by that prefix). Shared by both users.',
    },
    { pattern: 'en_hours_', prefix: true, note: 'hours.js: en_hours_<pid>' },
    {
      pattern: 'en_cal_',
      prefix: true,
      note: 'project-calendar.js: en_cal_cfg_<pid> (feed address), en_cal_snap_<pid> (last copy of the feed), en_cal_hist_<pid> (sync history, merged by id). Shared by both users.',
    },
    {
      pattern: 'en_building_models_',
      prefix: true,
      note: 'The building model page is in work on its own branch and is not in the site; the saved list stays protected here. en_building_models_<pid> = { "<model id>": { name, buildingId, building, fileName, key, sha256, size, addedAt, addedBy } }, the energy models of the buildings; the file itself is in the site file store (pdf_blobs through pdf-sync, key models/<pid>/<sha256>). Shared by all users, merged by model id.',
    },
    {
      pattern: 'en_space_map_',
      prefix: true,
      note: 'space-map.js: en_space_map_<pid> = which BAS programs serve each calendar space (or Off-site), confirmed by the user. Shared by both users.',
    },
    {
      pattern: 'en_sched_actions_',
      prefix: true,
      note: 'sched-actions.js: en_sched_actions_<pid> = the What needs to change list (one action per Not covered event: Open, Done by whom and when, or Closed). Shared by both users.',
    },
    {
      pattern: 'audit_estimate_config',
      prefix: false,
      note: 'audit-estimate.js: company-wide Audit Estimate assumptions (hoursPerEquip, hoursPerBuilding, hoursReport, matrixReviewHours, fullFacility.*, history) — no rate, no per-user data; both users need the same company defaults',
    },
    {
      pattern: 'bcr_result_',
      prefix: true,
      note: 'app/bill-corrections-review.js _bcrResultKey: bcr_result_<billId>_<scanId>__<field> — the saved result of each bill review check (the review work the user did, with the bill fingerprint). Shared by both users.',
    },
    { pattern: 'en_budget_', prefix: true, note: 'budget.js: en_budget_<pid>' },
    { pattern: 'en_meetingTemplates', prefix: false, note: 'csv-import.js: single global key' },
    { pattern: 'sv_saData', prefix: false, note: 'service-department.html service-agreement data' },
    { pattern: 'sv_staffData', prefix: false, note: 'service-department.html staff data' },
    { pattern: 'sv_dispatchData', prefix: false, note: 'service-department.html dispatch data' },
    {
      pattern: 'ems_leads_v1',
      prefix: false,
      note: 'EMS Leads list, shared by both users. Read/written only through app/ems-leads-store.js (DB.get/DB.set), used by the EMS Leads tab in energy-department.html. One-time migration of any old raw localStorage copy lives in that store.',
    },
    {
      pattern: 'ems_field_defs',
      prefix: false,
      note: 'EMS Leads custom field labels and custom fields (energy-department.html EMS Leads tab, via app/ems-leads-store.js). Shared so both users see the same columns.',
    },
    {
      pattern: 'ems_client_types',
      prefix: false,
      note: 'EMS Leads editable client-type list (energy-department.html EMS Leads tab, via app/ems-leads-store.js). Shared so both users see the same list.',
    },
    {
      pattern: 'en_wdd_',
      prefix: true,
      note: 'weather data and user-uploaded weather CSV overrides — gated by SYNC_WEATHER_CACHE toggle above (now true). See shouldReplicate().',
    },
    {
      pattern: 'en_utility_audit_log',
      prefix: false,
      note: 'AUDIT_LOG_KEY in utility-data.js — incidentally also matches the en_utility_ prefix above; listed explicitly for clarity. Audit trail of bill edits, valuable to share between users.',
    },
    {
      pattern: 'en_louisburg_facility_map',
      prefix: false,
      note: 'energy-savings.js _lbg_facilityLookup: user-filled map {account: facility name} used when a Louisburg bill is read. Shared so both users read bills the same way (M4).',
    },
    {
      pattern: 'en_value_corrections',
      prefix: false,
      note: 'csv-import.js:706 — manual value-correction audit log tied to utility data edits. Same class of data as en_utility_audit_log; both users should see it.',
    },
    {
      pattern: 'en_soo_settings',
      prefix: false,
      note: 'app/soo-generator.js sooSaveSettings — the choices of the Sequence of Operations generator. They change the document, so each user has the same ones.',
    },
    // ── FLAGGED, not guessed — see report for reasoning. No existing en_/ch_ prefix
    // convention covers these; classified SYNCED because their content is real
    // per-building analytical configuration (savings-projection / performance-chart
    // settings), the same class of data as en_budget_/en_pricing_. Confirm with Matt.
    {
      pattern: 'bldgsavproj_cfg_',
      prefix: true,
      note: 'FLAGGED: utility-data.js/energy-savings.js building savings-projection config, keyed by building id/name (no en_/ch_ prefix — pre-existing naming inconsistency, not fixed here). Recommend SYNCED; confirm with Matt.',
    },
    {
      pattern: 'bldgperf_cfg_',
      prefix: true,
      note: 'FLAGGED: utility-data.js/energy-savings.js building performance-chart config, keyed by building id/name (no en_/ch_ prefix — pre-existing naming inconsistency, not fixed here). Recommend SYNCED; confirm with Matt.',
    },
  ];

  // ── LOCAL-ONLY — deliberately never synced (not even per-user) ─────────────
  const LOCAL_ONLY = [
    {
      pattern: 'en_conflict_archive',
      prefix: false,
      note: 'reserved — not yet built (Phase 2b). Losing-value archive on 409, local-only by design.',
    },
    {
      pattern: '_claude_bill_dump',
      prefix: false,
      note: 'debug/dev-tooling scratch key, not user data — made explicit so it no longer hits the default-unclassified warn path.',
    },
    {
      pattern: '_debug_propane_bills',
      prefix: false,
      note: 'debug/dev-tooling scratch key, not user data — made explicit so it no longer hits the default-unclassified warn path.',
    },
    {
      pattern: 'bcr_pdftext_',
      prefix: true,
      note: 'app/bill-corrections-review.js _bcrPdfTextKey — page-text cache read from the bill PDFs; rebuilt from the PDFs on demand, large. Local-only.',
    },
  ];

  // ── CRITICAL — sync-engine-internal ch_ keys that MUST win over the ──────
  // blanket per-user ch_ rule below. These are the ENGINE'S OWN bookkeeping
  // (replica version map, offline retry queue, the on/off/shadow kill switch
  // itself) — NOT a per-user UI preference. If any of these were classified
  // 'per-user' instead of 'local-only', the engine would try to sync its own
  // queue/replica-state/kill-switch per-user, which is nonsensical and would
  // corrupt sync bookkeeping across devices/users. Checked BEFORE PER_USER in
  // classifyKey() — order matters. Enumerated by reading every ch_ entry that
  // was previously in LOCAL_ONLY/LOCAL_ONLY_OVERRIDES (this file, pre-2026-07-20)
  // plus ch_backend_mode (db.js's own mode flag, read directly via
  // localStorage — never routed through sset/DB.set today, excluded here
  // defensively in case that ever changes).
  // The ONE spelling of the per-key sync record prefix (db.js stamps, restore-merge, backup).
  const RV_PREFIX = 'ch_rv::';
  const PER_USER_CH_ENGINE_EXCLUSIONS = [
    {
      pattern: 'ch_sb_session',
      prefix: false,
      neverBackup: true,
      note: 'app/ch-auth.js SESSION_STORAGE_KEY (2026-10-06) — the Supabase access and refresh tokens, raw sessionStorage (per tab, handed to new tabs over a BroadcastChannel; since 2026-10-07 never localStorage). Never a sync key: in localStorage-fallback mode (no IndexedDB) db.js loads every localStorage key into its cache, and the first-connect upload would otherwise PUT it to the server as <uid>::ch_sb_session, and the identity-change sweep would remove it. Local-only, never in a backup (restore-merge NEVER list).',
    },
    {
      pattern: 'ch_user_local::',
      prefix: true,
      neverBackup: true,
      note: 'db.js _rawStashKey (2026-10-22) — the raw settings (theme, settings, view, order) a user had when they switched away, parked under a per-user LOCAL key (raw localStorage, never through DB.set). Local-only and never in a backup: it holds other users ids.',
    },
    {
      pattern: 'ch_replica_state',
      prefix: false,
      note: 'db.js REPLICA_STATE_KEY — per-key version-map bookkeeping (write-through via _rawSet, bypasses replication entirely). Engine-internal, must never sync at all, per-user or otherwise.',
    },
    {
      pattern: 'ch_sync_queue',
      prefix: false,
      note: 'db.js SYNC_QUEUE_KEY — durable offline-write retry queue (write-through via _rawSet, bypasses replication entirely). Engine-internal, must never sync at all.',
    },
    {
      pattern: 'ch_pdf_sync_queue',
      prefix: false,
      note: 'app/core.js PDF_QUEUE_KEY — the bill PDFs, pictures and trend files that wait to be sent. Only the browser that queued a file holds the file, so the list stays in that browser: a second browser of the same user would find no file and drop the entry for both.',
    },
    {
      pattern: 'ch_backend_mode',
      prefix: false,
      note: 'db.js _backendMode()/setBackendMode() — the off|shadow|on kill switch itself. Read/written directly via localStorage today (never through sset/DB.set), excluded here as defense-in-depth so it can never accidentally sync per-user if that ever changes.',
    },
    {
      pattern: 'ch_sync_base',
      prefix: false,
      note: 'db.js SYNC_BASE_KEY — the server value of each collection key at its synced version (merge base for the per-record three-way merge). Write-through via _rawSet. Engine-internal, must never sync at all.',
    },
    {
      pattern: RV_PREFIX,
      prefix: true,
      neverBackup: true,
      note: "db.js RV_PREFIX (2026-10-06) — one record per synced key: its version stamp and (collections) merge base. Replaces the whole-map ch_replica_state/ch_sync_base so one tab never overwrites another tab's stamps. Engine-internal, never syncs, never in a backup.",
    },
    {
      pattern: 'ch_deleted_items',
      prefix: false,
      note: 'db.js DELETED_ITEMS_KEY — full copy of items this browser removed from a collection, kept 90 days. Write-through via _rawSet. Engine-internal, local only.',
    },
    {
      pattern: 'ch_last_user',
      prefix: false,
      note: 'db.js LAST_USER_KEY (2026-10-06) — id/email of the user last signed in on this browser; owner tag for queued edits. Engine-internal, never syncs.',
    },
    {
      pattern: 'ch_local_identity',
      prefix: false,
      note: "per-user-settings-sync hardening (2026-07-26, Finding 2) — db.js LOCAL_IDENTITY_KEY, a durable marker of which signed-in identity this browser's per-user local state currently belongs to (write-through via _rawSet, bypasses replication entirely, same as ch_replica_state/ch_sync_queue above). Engine-internal bookkeeping, must never sync at all.",
    },
  ];

  // ── Explicit overrides — checked BEFORE the SYNCED prefix table above. ─────
  // These keys would otherwise incidentally match a SYNCED prefix (most of them
  // start with "en_utility_") but must not sync. Found by grepping every DB.set()/
  // DB.remove() call site directly (bypassing sset()) in addition to every sset()/
  // sget() literal — see the audit table in the implementer report for file:line.
  const LOCAL_ONLY_OVERRIDES = [
    {
      pattern: 'en_equipment',
      prefix: false,
      note: 'core.js:177 — sget-only, ZERO sset()/DB.set() write sites found anywhere in the codebase. Dead/never-written key; classified local-only defensively (safe default for a key that should never actually exist in storage).',
    },
    {
      pattern: 'en_em_rawStatsCollapsed',
      prefix: false,
      note: 'equipment-matrix.js:3890 — UI collapse-toggle state, not eqmatrix project data. Does not match en_eqmatrix_ prefix (different word: "en_em_").',
    },
    {
      pattern: 'en_pdf_file_',
      prefix: true,
      note: "PDF blob key — routed through the SEPARATE en_pdf_store IndexedDB via pdfStore()/pdfLoad()/pdfDelete() (core.js _pdfDB), not through DB.set()/kv-sync. Handled by the future pdf-sync.js blob mechanism (plan §6), never by this kv classification. One read-only sget() fallback exists at bill-analysis.js:14449 (plan's own §3 special case, flagged for Phase 2a.8 sweep) — excluded here so a stray multi-MB base64 PDF string can never be routed through the 6MB kv-sync Function body limit.",
    },
    {
      pattern: 'en_pdf_shared_',
      prefix: true,
      note: 'Same PDF-blob-store reasoning as en_pdf_file_ above (bill-analysis.js pdfKey construction).',
    },
  ];

  // ── PER-USER — UI prefs/view/layout state that should follow the SIGNED-IN ─
  // USER across devices/browsers, namespaced client-side to their Entra oid
  // (app/ch-auth.js getUserId()) so two users never clobber each other's prefs.
  // Client-side key-prefixing only — no server/schema change (app/db.js
  // `_wireKey()` prepends `${userId}::` to the key actually sent to the
  // backend; the LOCAL _cache/_replicaVersions stay keyed by the plain name
  // below, unchanged for every other reader in the app — see plan §"Approach").
  //
  // The `ch_` blanket below previously meant "local-only" (plan §1.3, pre-
  // 2026-07-20). It is now the PER-USER default for general UI prefs (theme,
  // activeView, sidebar/tab order, table col widths, etc.) — EXCEPT the
  // sync-engine's own bookkeeping keys, which PER_USER_CH_ENGINE_EXCLUSIONS
  // (checked first in classifyKey()) keeps local-only. Order matters — do not
  // reorder classifyKey()'s checks.
  const PER_USER = [
    {
      pattern: 'ch_',
      prefix: true,
      note: 'blanket rule — general ch_* UI prefs (theme, activeView, sidebar order, table col widths, etc.) follow the signed-in user. EXCLUDES ch_replica_state/ch_sync_queue/ch_backend_mode — see PER_USER_CH_ENGINE_EXCLUSIONS, checked before this rule in classifyKey().',
    },
    {
      pattern: 'en_bills_zoom_',
      prefix: true,
      note: 'bill-analysis.js UI zoom-level state, keyed per view. Pure UI state — follows the signed-in user (moved from LOCAL_ONLY 2026-07-20).',
    },
    {
      pattern: 'en_perf_zoom',
      prefix: false,
      note: 'performance-chart UI zoom-level state. Pure UI state — follows the signed-in user (moved from LOCAL_ONLY 2026-07-20).',
    },
    {
      pattern: 'en_sv_matrix_zoom_',
      prefix: true,
      note: 'savings-matrix UI zoom-level state, keyed per view. Pure UI state — follows the signed-in user (moved from LOCAL_ONLY 2026-07-20).',
    },
    {
      pattern: 'en_ecm_results_zoom',
      prefix: false,
      note: 'ecm-calculators.js — zoom level of the results table. UI state, like en_em_zoom.',
    },
    {
      pattern: 'en_em_zoom',
      prefix: false,
      note: 'equipment-matrix.js:4217 — UI zoom-level state. Follows the signed-in user (moved from LOCAL_ONLY_OVERRIDES 2026-07-20).',
    },
    {
      pattern: 'bills_view_state_',
      prefix: true,
      note: 'FLAGGED (pre-existing, see note history): utility-data.js:2685 — bills table UI view-state, keyed by meter id, no ch_/en_ prefix. Follows the signed-in user (moved from LOCAL_ONLY_OVERRIDES 2026-07-20).',
    },
    {
      pattern: 'bills_col_widths_',
      prefix: true,
      note: 'FLAGGED: utility-data.js:2844 (remove), :3520/:3593 (storageKey) — column-width UI state. Follows the signed-in user (moved from LOCAL_ONLY_OVERRIDES 2026-07-20).',
    },
    {
      pattern: 'ba_alarm_log_col_widths',
      prefix: false,
      note: 'FLAGGED: bas-alarms.js:767 (BA_COL_KEY) — column-width UI state, no en_/ch_ prefix. Follows the signed-in user (moved from LOCAL_ONLY_OVERRIDES 2026-07-20).',
    },
  ];

  /**
   * classifyKey(key) → 'synced' | 'per-user' | 'local-only'
   * The single 3-state classifier. shouldReplicate()/isPerUser() below are
   * both thin wrappers over this. Order matters:
   *   1. LOCAL_ONLY_OVERRIDES — explicit en_/en_utility_ overrides that would
   *      otherwise incidentally match a SYNCED prefix.
   *   2. PER_USER_CH_ENGINE_EXCLUSIONS — sync-engine-internal ch_ bookkeeping
   *      keys (replica state, sync queue, backend-mode kill switch). MUST be
   *      checked before the PER_USER blanket ch_ rule (step 4) or the engine
   *      would try to sync its own queue/replica-state/kill-switch per-user.
   *   3. LOCAL_ONLY — remaining explicit local-only keys (conflict archive,
   *      debug scratch).
   *   4. PER_USER — the ch_ blanket + explicit UI-state keys (zoom levels,
   *      column widths, view state).
   *   5. Weather cache — gated by the SYNC_WEATHER_CACHE toggle, not the
   *      SYNCED table.
   *   6. SYNCED table.
   *   7. Default: 'local-only'. An unrecognized key is never assumed safe to
   *      sync (in any form) — new keys must be added to this file explicitly.
   *      Logs a console.warn in the browser so an unclassified key is loud,
   *      not silent.
   */
  function classifyKey(key) {
    if (typeof key !== 'string' || !key) return 'local-only';

    for (const entry of LOCAL_ONLY_OVERRIDES) {
      if (_matches(key, entry)) return 'local-only';
    }
    for (const entry of PER_USER_CH_ENGINE_EXCLUSIONS) {
      if (_matches(key, entry)) return 'local-only';
    }
    for (const entry of LOCAL_ONLY) {
      if (_matches(key, entry)) return 'local-only';
    }
    for (const entry of PER_USER) {
      if (_matches(key, entry)) return 'per-user';
    }
    if (key.indexOf('en_wdd_') === 0) return SYNC_WEATHER_CACHE ? 'synced' : 'local-only';
    for (const entry of SYNCED) {
      if (entry.pattern === 'en_wdd_') continue; // handled above, not via the table
      if (_matches(key, entry)) return 'synced';
    }

    if (typeof console !== 'undefined' && console.warn) {
      console.warn('[SyncClassification] Unclassified key treated as LOCAL-ONLY (safe default):', key);
    }
    return 'local-only';
  }

  /**
   * shouldReplicate(key) → boolean
   * = classifyKey(key) !== 'local-only'. Kept as the existing public entry
   * point db.js/migrate-seed already call — behavior unchanged for the
   * synced/local-only split; now also true for 'per-user' keys (which DO
   * replicate, just namespaced — see app/db.js `_wireKey()`).
   */
  function shouldReplicate(key) {
    return classifyKey(key) !== 'local-only';
  }

  /** isPerUser(key) → boolean = classifyKey(key) === 'per-user'. */
  function isPerUser(key) {
    return classifyKey(key) === 'per-user';
  }

  function _matches(key, entry) {
    return entry.prefix ? key.indexOf(entry.pattern) === 0 : key === entry.pattern;
  }

  /**
   * classify(key) → 'synced' | 'local-only' — LEGACY 2-state view, kept for any
   * existing caller. Collapses 'per-user' into 'synced' (both replicate) —
   * new code that cares about the per-user distinction should call
   * classifyKey() directly, not this.
   */
  function classify(key) {
    return shouldReplicate(key) ? 'synced' : 'local-only';
  }

  /**
   * The ONE canonical JSON form of a value: keys sorted at every depth, an own
   * "__proto__" key dropped, then JSON.stringify. Mirrors kv-sync.js
   * sortKeysDeep/canonicalJSON exactly, so a hash of this text equals the
   * server's `hash` column. Every "same value?" compare and every hash in
   * app/db.js and app/restore-merge.js goes through this function.
   */
  function sortKeysDeep(value) {
    if (Array.isArray(value)) return value.map(sortKeysDeep);
    if (value && typeof value === 'object') {
      const out = {};
      Object.keys(value)
        .sort()
        .forEach((k) => {
          if (k === '__proto__') return; // never changes the prototype of `out`
          out[k] = sortKeysDeep(value[k]);
        });
      return out;
    }
    return value;
  }
  function canonicalJSON(value) {
    return JSON.stringify(sortKeysDeep(value));
  }

  /**
   * The ONE rule for "which audit-log entry is this": the entry's whole content in
   * canonical form. Called by app/db.js (sync merge) and app/restore-merge.js (restore).
   */
  function auditEntryId(entry) {
    if (!entry || typeof entry !== 'object') return undefined;
    return canonicalJSON(entry);
  }
  /** What an audit-log entry says, without its time and its user: two entries with the same value say the same (logUtilityAudit, app/utility-data.js). */
  function auditEntryFact(entry) {
    return auditEntryId(Object.assign({}, entry, { ts: null, changedBy: undefined }));
  }

  // Utility data (bills, meters, baselines, buildings): the ONE key rule, the ONE record-id rule and the ONE list of derived
  // meter caches (2026-12-03). Before this, app/db.js, app/restore-merge.js and the change history each held a copy.
  // The caches are recomputed on load; they never leave the app and never count as a change (app/change-history.js).
  const DERIVED_METER_FIELDS = ['_savingsCache', '_savingsCacheKey', '_reg', '_savingsByYM', '_unitSavByCalMo'];
  // en_utility_cust_<id> (live) and en_utility_<digits> (legacy). en_utility_audit_log and the other en_utility_ keys are NOT bill data.
  function isUtilityDataKey(key) {
    return typeof key === 'string' && /^en_utility_(cust_.+|\d+)$/.test(key);
  }
  // The identity of a record inside a list (building, meter, bill, project, customer): its `id` field.
  function recordId(item) {
    return item && item.id;
  }
  // The identity of a presented record (en_presented_savings): its project and its period, and for a removed mark the time of the removal
  // (a period can have a removed record and a new one). Called by the sync merge (app/db.js) and the restore.
  function presentedRecordId(record) {
    if (!record || record.projectId === undefined) return undefined;
    return [record.projectId, record.periodStart, record.periodEnd].concat(record.removedAt ? ['removed ' + record.removedAt] : []).join('|');
  }

  /**
   * The ONE list of auth/session keys that never go into a backup file and are never written by a
   * restore: the PER_USER_CH_ENGINE_EXCLUSIONS entries marked neverBackup. Called by siteBackup
   * (app/site-functions.js) and RestoreMerge.isEngineKey (app/restore-merge.js).
   */
  function isNeverBackupKey(key) {
    return PER_USER_CH_ENGINE_EXCLUSIONS.concat(SYNCED).some(
      (e) =>
        e.neverBackup === true &&
        (e.prefix ? typeof key === 'string' && key.indexOf(e.pattern) === 0 : e.pattern === key),
    );
  }

  /** isEventLogKey(key): the site event log month keys (see EVENT_LOG_PREFIX above). */
  function isEventLogKey(key) {
    return typeof key === 'string' && key.indexOf(EVENT_LOG_PREFIX) === 0;
  }
  /** capEventList(items): newest first (ts descending, stable), at most EVENT_LOG_MAX. The ONE cap rule, used by the writer and the merge. */
  function capEventList(items) {
    return (Array.isArray(items) ? items : [])
      .map((e, i) => ({ e, i }))
      .sort((a, b) => {
        const x = (a.e && a.e.ts) || '';
        const y = (b.e && b.e.ts) || '';
        return x < y ? 1 : x > y ? -1 : a.i - b.i;
      })
      .slice(0, EVENT_LOG_MAX)
      .map((o) => o.e);
  }

  return {
    canonicalJSON,
    isNeverBackupKey,
    isEventLogKey,
    capEventList,
    EVENT_LOG_PREFIX,
    EVENT_LOG_MAX,
    RV_PREFIX,
    SYNCED,
    LOCAL_ONLY,
    LOCAL_ONLY_OVERRIDES,
    PER_USER,
    PER_USER_CH_ENGINE_EXCLUSIONS,
    SYNC_WEATHER_CACHE,
    classifyKey,
    shouldReplicate,
    isPerUser,
    classify,
    auditEntryId,
    auditEntryFact,
    DERIVED_METER_FIELDS,
    isUtilityDataKey,
    recordId,
    presentedRecordId,
  };
})();

if (typeof window !== 'undefined') {
  window.SyncClassification = SyncClassification;
}
if (typeof module !== 'undefined') {
  module.exports = SyncClassification;
}
