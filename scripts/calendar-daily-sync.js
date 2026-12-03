#!/usr/bin/env node
// scripts/calendar-daily-sync.js
//
// The PC runner of the daily calendar update. It is the BACKUP of the Netlify scheduled function (netlify/functions/calendar-daily-sync.mjs):
// both run the SAME code, netlify/functions/lib/calendar/daily-sync-core.js (feed read, compare, save the new copy, the history record,
// the schedule actions and en_cal_check_<pid>). This file holds only what is PC-only: the command line, the local-copy store and the backup rule.
// Backup rule (decision CAL-1): a real run syncs a project only when its en_cal_check_<pid> is older than 20 hours (the Netlify function
// writes it every day). `--force` ignores the rule. A dry run never skips.
// It runs every day on the office PC (Windows Task Scheduler), with no page open; the runner outside this repo gives the
// database credentials in the environment.
//
// Env (names only): SUPABASE_URL, SUPABASE_SECRET_KEY. Never printed.
// Usage:
//   node scripts/calendar-daily-sync.js                 read the feed and save the changes (skips a project read within 20 hours)
//   node scripts/calendar-daily-sync.js --force         same, but ignore the 20 hour rule
//   node scripts/calendar-daily-sync.js --dry-run       do everything except the writes; print the plan (still reads the database)
//   node scripts/calendar-daily-sync.js --data-file <backup.json> --pull-info <pull-info.json>
//                                                       read a LOCAL copy instead of the database (always a dry run)
// Exit code: 0 done (or no change), 1 a feed or database error, 2 a version conflict that stayed after one retry.
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const core = require('../netlify/functions/lib/calendar/daily-sync-core.js');

const { remoteStore, ConflictError, WRITER, BACKUP_MIN_AGE_HOURS } = core;

// A local backup (flat { key: value } JSON) and its pull-info file (versions). Read only.
function fileStore(dataFile, infoFile) {
  const data = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  const ver = {};
  if (infoFile) JSON.parse(fs.readFileSync(infoFile, 'utf8')).rows.forEach((r) => (ver[r.key] = r.version));
  return {
    writable: false,
    async listFeedKeys() {
      return Object.keys(data).filter((k) => /^en_cal_cfg_.+/.test(k));
    },
    async read(keys) {
      const out = {};
      keys.forEach((k) => {
        if (data[k] !== undefined) out[k] = { key: k, value: data[k], version: ver[k] || 1, deleted: false };
      });
      return out;
    },
    async apply() {
      throw new Error('a local copy is read only');
    },
  };
}

// The feed read is the ESM module the Netlify function uses (the same buildSnapshot).
async function run(opts) {
  const o = Object.assign({}, opts);
  if (!o.buildSnapshot) o.buildSnapshot = (await import(pathToFileURL(path.join(__dirname, '../netlify/functions/lib/calendar/snapshot.mjs')).href)).buildSnapshot;
  return core.run(o);
}

async function main() {
  const a = process.argv.slice(2);
  const arg = (n) => (a.indexOf(n) >= 0 ? a[a.indexOf(n) + 1] : null);
  const dataFile = arg('--data-file');
  let store;
  if (dataFile) store = fileStore(dataFile, arg('--pull-info'));
  else {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) {
      console.log('SUPABASE_URL and SUPABASE_SECRET_KEY must be set.'); // names only
      process.exit(1);
    }
    store = remoteStore(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, fetch);
  }
  const r = await run({ store, dryRun: a.includes('--dry-run') || !!dataFile, skipIfReadWithinHours: a.includes('--force') ? 0 : BACKUP_MIN_AGE_HOURS });
  process.exit(r.exitCode);
}

module.exports = { run, remoteStore, fileStore, ConflictError, WRITER, BACKUP_MIN_AGE_HOURS };
if (require.main === module) {
  main().catch((e) => {
    console.log('FAILED: ' + (e && e.message)); // no secret and no feed address in this text
    process.exit(1);
  });
}
