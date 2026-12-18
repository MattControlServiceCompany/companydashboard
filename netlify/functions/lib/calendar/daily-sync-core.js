// netlify/functions/lib/calendar/daily-sync-core.js
//
// The ONE implementation of the daily calendar update. Two callers run it:
//   - the Netlify scheduled function  netlify/functions/calendar-daily-sync.mjs  (daily, no PC needed)
//   - the PC runner                   scripts/calendar-daily-sync.js            (backup; also --dry-run and --data-file)
// For every project with a calendar feed it does what "Sync now" does (District Calendar tab): reads the feed, compares it with
// the saved copy, and saves the new copy, the history record, the schedule actions and en_cal_check_<pid>.
//
// Nothing here decides what to save:
//   feed read           ./snapshot.mjs                    buildSnapshot (the same code as calendar-fetch); the caller passes it in
//   what to save        computations/calendar-sync.js     CalendarSync.plan (the same code as the page's Sync now)
//   comparison          app/calendar-diff.js              CalendarDiff.diffSnapshots
//   actions             computations/sched-actions.js     SchedActions.buildInput, persistPlan
//   hash                netlify/lib/kv-hash.js            the same hash kv-sync writes
//
// Env (names only, read by the callers, never printed): SUPABASE_URL, SUPABASE_SECRET_KEY.
'use strict';

const CalendarDiff = require('../../../../app/calendar-diff.js');
const BasAuditLog = require('../../../../app/bas-audit-log.js');
const SchedActions = require('../../../../computations/sched-actions.js');
const CalendarSync = require('../../../../computations/calendar-sync.js');
const { canonicalJSON, sha256Hex } = require('../../../lib/kv-hash.js');

const WRITER = 'daily-calendar-sync';
// Keys read for one project. Always: the feed address, the saved copy, the last-check row.
const READ_KINDS = ['en_cal_cfg_', 'en_cal_snap_', 'en_cal_check_'];
// Read only when the feed changed (what the plan and the actions check read). On a no-change day they are not fetched (egress).
const CHANGE_KINDS = ['en_cal_hist_', 'en_sched_actions_', 'en_bas_acthist_', 'en_space_map_', 'en_bas_snap_', 'en_bas_groups_', 'en_bas_auditevents_', 'en_eqmatrix_'];

class ConflictError extends Error {}

const sha = (value) => sha256Hex(canonicalJSON(value));

// PC backup rule (CAL-1): the PC runner syncs only when the last read of the feed (en_cal_check_<pid>.at) is older than this.
const BACKUP_MIN_AGE_HOURS = 20;

// True when the feed was read less than `hours` ago. No check row, or an unreadable time, is NOT fresh (the sync runs).
function isFresh(checkRow, nowMs, hours) {
  const at = checkRow && !checkRow.deleted && checkRow.value ? Date.parse(checkRow.value.at) : NaN;
  return Number.isFinite(at) && nowMs - at < hours * 3600000 && nowMs - at >= -3600000; // a time more than 1 h ahead of now is a clock error: not fresh
}

// --- the stores: the database (PostgREST), or a local copy (read only) ---------------------------
function remoteStore(url, secret, fetchImpl) {
  const base = String(url).replace(/\/+$/, '').replace(/\/rest\/v1$/, '') + '/rest/v1/';
  const hdr = (extra) => Object.assign({ apikey: secret, Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' }, extra || {});
  async function call(method, rel, body, extra) {
    const res = await fetchImpl(base + rel, { method, headers: hdr(extra), body: body === undefined ? undefined : JSON.stringify(body) });
    return res;
  }
  async function getRows(rel) {
    const res = await call('GET', rel);
    if (!res.ok) throw new Error('database read failed (' + res.status + ')');
    return res.json();
  }
  return {
    writable: true,
    async listFeedKeys() {
      const rows = await getRows('kv?key=like.en_cal_cfg_*&deleted=eq.false&select=key');
      return rows.map((r) => r.key).filter((k) => /^en_cal_cfg_.+/.test(k));
    },
    // keys -> { key: row } for the rows that exist
    // `columns` (optional) narrows the columns; the version check before a write asks for key,version only (no value).
    async read(keys, columns) {
      const rows = await getRows('kv?key=in.(' + keys.map(encodeURIComponent).join(',') + ')&select=' + (columns || 'key,value,version,hash,deleted,updated_by'));
      return Object.fromEntries(rows.map((r) => [r.key, r]));
    },
    // Writes every key of `writes` ({key: value}) against the rows read (`rows`). Each key: history row, then a version-checked write.
    // Throws ConflictError when a version moved. Never overwrites a newer row.
    async apply(writes, rows) {
      const keys = Object.keys(writes);
      const now = await this.read(keys, 'key,version');
      for (const k of keys) {
        const have = rows[k] ? rows[k].version : null;
        const cur = now[k] ? now[k].version : null;
        if (have !== cur) throw new ConflictError('version of ' + k + ' moved');
      }
      const out = {};
      for (const k of keys) {
        const row = rows[k];
        const value = writes[k];
        const at = new Date().toISOString();
        if (!row) {
          const res = await call('POST', 'kv', [{ key: k, value, version: 1, hash: sha(value), deleted: false, updated_by: WRITER, updated_at: at }], { Prefer: 'return=minimal' });
          if (res.status === 409) throw new ConflictError('key ' + k + ' was created by someone else');
          if (!res.ok) throw new Error('database insert failed (' + res.status + ')');
          out[k] = 1;
          continue;
        }
        // The replaced copy first, as kv-sync does (one history row for each key and version).
        const have = await getRows('kv_history?key=eq.' + encodeURIComponent(k) + '&version=eq.' + row.version + '&select=id&limit=1');
        if (!have.length) {
          const h = await call('POST', 'kv_history', [{ key: k, value: row.value, version: row.version, updated_by: row.updated_by, replaced_at: at }], { Prefer: 'return=minimal' });
          if (!h.ok) throw new Error('history write failed (' + h.status + '): nothing was written for ' + k);
        }
        const res = await call(
          'PATCH',
          'kv?key=eq.' + encodeURIComponent(k) + '&version=eq.' + row.version + '&select=key,version',
          { value, hash: sha(value), deleted: false, version: row.version + 1, updated_by: WRITER, updated_at: at },
          { Prefer: 'return=representation' }, // the row count decides the conflict; select=key,version keeps the value out of the response
        );
        if (!res.ok) throw new Error('database update failed (' + res.status + ')');
        const patched = await res.json();
        if (!Array.isArray(patched) || patched.length !== 1) throw new ConflictError('version of ' + k + ' moved during the write');
        out[k] = row.version + 1;
      }
      return out;
    },
  };
}

// --- one project ---------------------------------------------------------------------------------
function makeIo(rows, getProjects, pid, nowIso) {
  const get = (key, fb) => (rows[key] && !rows[key].deleted && rows[key].value !== undefined ? rows[key].value : fb);
  const cfg = get('en_cal_cfg_' + pid, null);
  const tz = (cfg && cfg.timezone) || 'America/Chicago';
  return {
    get,
    matrixRows: (p) => (get('en_eqmatrix_' + p, null) || {}).rows || [],
    manualRows: (p) => {
      const proj = getProjects().find((x) => String(x && x.id) === String(p));
      return CalendarDiff.manualRows((proj && proj.districtCalendar) || [], tz);
    },
    auditList: (store) => BasAuditLog.changeList(store, {}),
    now: nowIso,
  };
}

const newId = (prefix) => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

async function loadProject(store, pid) {
  return { rows: await store.read(READ_KINDS.map((k) => k + pid)) };
}

// The rest of the keys, merged into `rows` (same object, so the io built on it sees them).
async function loadChangeKeys(store, pid, rows) {
  Object.assign(rows, await store.read(CHANGE_KINDS.map((k) => k + pid).concat(['en_projects'])));
}

function projectsOf(rows) {
  const proj = rows.en_projects && !rows.en_projects.deleted ? rows.en_projects.value : [];
  return Array.isArray(proj) ? proj : [];
}

async function syncProject(store, pid, ctx) {
  const { log, now, dryRun, buildSnapshot, fetchImpl, skipIfReadWithinHours } = ctx;
  const first = await loadProject(store, pid);
  const cfgRow = first.rows['en_cal_cfg_' + pid];
  const cfg = cfgRow && !cfgRow.deleted ? cfgRow.value : null;
  if (!cfg || !cfg.icsUrl) return { pid, status: 'skipped' };
  // Backup rule: a real run (not a dry run) leaves the project alone when the feed was read recently. No feed read, no write.
  if (skipIfReadWithinHours && !dryRun && store.writable && isFresh(first.rows['en_cal_check_' + pid], now.getTime(), skipIfReadWithinHours)) {
    log('project ' + pid + ': the feed was read less than ' + skipIfReadWithinHours + ' hours ago (' + first.rows['en_cal_check_' + pid].value.at + '). Nothing to do.');
    return { pid, status: 'fresh' };
  }
  let snap;
  try {
    snap = CalendarSync.savedCopy(await buildSnapshot({ icsUrl: cfg.icsUrl, timezone: cfg.timezone }, { fetchImpl, now }));
  } catch (e) {
    // Fixed text only: the feed address is a secret link and must not reach the log.
    log('project ' + pid + ': the calendar feed could not be read (' + (e && e.name) + '). Nothing was written.');
    return { pid, status: 'feed-error' };
  }
  for (let attempt = 1; attempt <= 2; attempt++) {
    const { rows } = attempt === 1 ? first : await loadProject(store, pid);
    const io = makeIo(rows, () => projectsOf(rows), pid, now.toISOString());
    const old = io.get('en_cal_snap_' + pid, null);
    // en_cal_check_<pid>: when this update last read the feed. Small, written every run, so the page's stale warning
    // (CalendarDiff.isStale) stays quiet on days with no change in the feed.
    const checkKey = 'en_cal_check_' + pid;
    const checkVal = { at: snap.fetchedAt, by: WRITER, count: snap.count };
    const change = CalendarSync.hasChange(old, snap);
    if (change) await loadChangeKeys(store, pid, rows);
    const plan = change ? CalendarSync.plan({ pid, snap, io, ids: { hist: newId('calh_'), act: newId('bash_') } }) : { writes: {}, counts: { added: 0, removed: 0, changed: 0 }, first: false };
    plan.writes = Object.assign({}, plan.writes, { [checkKey]: checkVal });
    const keys = Object.keys(plan.writes);
    const lines = keys.map((k) => '  ' + k + ': v' + (rows[k] ? rows[k].version + ' -> v' + (rows[k].version + 1) : 'none -> v1') + ', ' + Buffer.byteLength(JSON.stringify(plan.writes[k])) + ' bytes');
    const c = plan.counts;
    const what = !change ? 'no change, ' + snap.count + ' events; last-check time only' : plan.first ? 'first copy, ' + snap.count + ' events' : c.added + ' added, ' + c.removed + ' removed, ' + c.changed + ' changed, ' + snap.count + ' events';
    if (dryRun || !store.writable) {
      log('project ' + pid + ': DRY RUN, would write ' + keys.length + ' keys (' + what + ')\n' + lines.join('\n'));
      return { pid, status: 'dry-run', counts: c, keys, count: snap.count, writes: plan.writes };
    }
    try {
      const versions = await store.apply(plan.writes, rows);
      // Read back: the row must hold exactly what was planned, with the new version and hash.
      const back = await store.read(keys);
      for (const k of keys) {
        const r = back[k];
        if (!r || r.version !== versions[k] || r.hash !== sha(plan.writes[k]) || canonicalJSON(r.value) !== canonicalJSON(plan.writes[k])) {
          log('project ' + pid + ': READ-BACK FAILED for ' + k);
          return { pid, status: 'readback-failed' };
        }
      }
      log('project ' + pid + ': wrote ' + keys.length + ' keys (' + what + '), read back OK\n' + lines.join('\n'));
      return { pid, status: change ? 'written' : 'no-change', counts: c, keys, count: snap.count };
    } catch (e) {
      if (!(e instanceof ConflictError)) throw e;
      log('project ' + pid + ': ' + e.message + (attempt === 1 ? '. Read again and try once more.' : '. Stopped. Nothing newer was overwritten.'));
      if (attempt === 2) return { pid, status: 'conflict' };
    }
  }
  return { pid, status: 'conflict' };
}

async function run(opts) {
  const o = Object.assign({ log: console.log, now: new Date(), dryRun: false, fetchImpl: fetch }, opts);
  if (typeof o.buildSnapshot !== 'function') throw new Error('run: buildSnapshot is required');
  const keys = await o.store.listFeedKeys();
  const results = [];
  for (const key of keys) results.push(await syncProject(o.store, key.slice('en_cal_cfg_'.length), o));
  if (!keys.length) o.log('No project has a calendar feed. Nothing to do.');
  const bad = results.some((r) => r.status === 'feed-error' || r.status === 'readback-failed');
  const conflict = results.some((r) => r.status === 'conflict');
  return { results, exitCode: conflict ? 2 : bad ? 1 : 0 };
}

module.exports = { run, remoteStore, ConflictError, WRITER, BACKUP_MIN_AGE_HOURS, isFresh };
