-- ============================================================
-- kv_changes - the permanent, append-only change history (backlog item 3ce20579, 2026-12-03).
-- NOT APPLIED by any code. Run this file once in the Supabase SQL editor (production step: needs the owner's go-ahead).
-- Rollback: drop table public.kv_changes;  (nothing else depends on it)
--
-- One row per changed field (op 'changed'), per added or removed record (op 'added' / 'removed', with a snapshot), or per
-- whole-key event ('key-created', 'key-deleted', 'key-bulk'). Written by netlify/functions/kv-sync.js handlePut AFTER the kv
-- write has landed, from app/change-history.js. Never trimmed: kv-sync's kv_history retention does not touch this table, and
-- the service role has no UPDATE and no DELETE grant (append-only).
-- V1 tracks the utility data keys (bills, meters, baselines, buildings).
-- A kv version with no row here is a save that changed nothing that counts, or a change that could not be recorded
-- (kv.version rises by 1 on every write).
-- ============================================================
create table if not exists public.kv_changes (
  id            bigint generated always as identity primary key,
  key           text not null,          -- kv key
  version       bigint not null,        -- kv version AFTER the write
  record_path   text not null,          -- e.g. buildings/b1/meters/m1/bills/r1 ; '' = the whole key
  record_label  text,                   -- display name (building name, bill period)
  op            text not null,          -- added | changed | removed | key-created | key-deleted | key-bulk
  field         text,                   -- dotted field; null for added / removed / key events
  old_value     jsonb,                  -- removed: the old snapshot
  new_value     jsonb,                  -- added: the new snapshot
  changed_by    text not null,          -- verified account email (server-assigned)
  source        text,                   -- the save cause sent by the page
  changed_at    timestamptz not null default now()
);

-- A retry of the same write cannot add its rows twice.
create unique index if not exists kv_changes_write_uidx
  on public.kv_changes (key, version, record_path, coalesce(field, ''));
create index if not exists kv_changes_record_idx
  on public.kv_changes (key, record_path, changed_at);

alter table public.kv_changes enable row level security;
-- (Deliberately no `create policy` statements: service_role only, same reasoning as public.kv.)

-- Supabase default privileges give every role ALL on a new public table, so revoke first; then service_role gets select and
-- insert only (no update, no delete, no truncate). anon and authenticated get nothing.
revoke all on public.kv_changes from public, anon, authenticated, service_role;
revoke all on sequence public.kv_changes_id_seq from public, anon, authenticated, service_role;
grant select, insert on public.kv_changes to service_role;
grant usage, select on sequence public.kv_changes_id_seq to service_role;
