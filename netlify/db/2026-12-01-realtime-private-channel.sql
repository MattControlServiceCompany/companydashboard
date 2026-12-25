-- 2026-12-01  CompanyHub: private Realtime channel 'ch-data' (change notices, no data)
-- APPLIED to the live Supabase project in December 2026. This file is the record of it; it can run again without harm.
--
-- WHY A TABLE: kv-sync decides who may use the site with the Netlify env var AUTHORIZED_USERS (a comma list of emails).
-- A database policy cannot read a Netlify env var. The smallest safe equivalent is ONE small table with the same emails,
-- read by ONE security-definer function. The policy calls that function. The table is closed to every browser role.
--
-- WHAT IS PROTECTED: the notice has only {key, version, deleted}. No value. Still, a key name can show client or
-- project ids, so only the same people who may read the manifest may receive it.
--
-- WHO MAY RECEIVE: a signed-in user (role 'authenticated', verified JWT) whose email claim is in ch_authorized_users.
-- 'anon' (the public publishable key that every page has) can NEVER receive 'ch-data'.
-- WHO MAY SEND: nobody from a browser. No INSERT policy exists, so a browser cannot post to realtime.messages.
-- kv-sync sends with the secret key (service role), which skips these policies.
--
-- KEEP IN SYNC: when AUTHORIZED_USERS changes in Netlify, run the same change in this table (see the comment block at
-- the end). A user missing from the table only loses live notices; the data path (kv-sync) still decides access.
-- REALTIME SETTING: in the Supabase dashboard, Realtime Settings, "Allow public access" must be OFF for private
-- channels to be enforced (default on new projects is OFF; check it). The client joins with private:true, so a
-- join to 'ch-data' without a passing policy is refused by the server.

-- ============================== APPLY ==============================
begin;

create table if not exists public.ch_authorized_users (
  email text primary key check (email = lower(email))
);
alter table public.ch_authorized_users enable row level security;
-- No policy on purpose: with RLS on and no policy, anon and authenticated read nothing. Only the function below
-- (security definer, owned by postgres) and the service role can read it.
revoke all on public.ch_authorized_users from anon, authenticated;
-- The live project lets the service role read this table (checked 2026-12-25). A new project needs the grant: tables get none by themselves.
grant select, insert, delete on public.ch_authorized_users to service_role;

create or replace function public.ch_is_authorized()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.ch_authorized_users u
    where u.email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.ch_is_authorized() from public, anon;
grant execute on function public.ch_is_authorized() to authenticated;

-- Receive policy: only on topic 'ch-data', only broadcast messages, only an authorized signed-in user.
drop policy if exists "ch_data_receive_authorized" on realtime.messages;
create policy "ch_data_receive_authorized"
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and (select realtime.topic()) = 'ch-data'
    and public.ch_is_authorized()
  );

-- Fill the list from the Netlify AUTHORIZED_USERS value (lower case). Replace the placeholders with the real emails.
-- insert into public.ch_authorized_users (email) values ('<email-1>'), ('<email-2>') on conflict do nothing;

commit;

-- ============================== CHECKS (run after APPLY; read only) ==============================
-- 1. select count(*) from public.ch_authorized_users;                    -- equals the number of emails in AUTHORIZED_USERS
-- 2. select policyname, cmd, roles from pg_policies where schemaname='realtime' and tablename='messages';
-- 2b. NO INSERT policy for ch-data (browsers must not send). Must return ZERO rows. Any row = a browser can post: drop that policy.
--     select policyname, cmd, roles, with_check from pg_policies where schemaname='realtime' and tablename='messages' and cmd in ('INSERT','ALL');
--     The apply block above creates only ONE policy, for SELECT (grep: 'create policy' appears once, 'for select'). Also check the Supabase
--     dashboard Realtime Policies page for a broad pre-existing policy (for example 'allow all authenticated') that would also allow it.
-- 3. As anon (publishable key), join topic 'ch-data' with private:true: must be refused.
-- 4. As an allowed account, join 'ch-data' with its access token: must be accepted (phx_reply status ok).
-- 5. As a signed-in account NOT in the table: must be refused.

-- ============================== ADD / REMOVE A USER ==============================
-- insert into public.ch_authorized_users (email) values ('<new-email>') on conflict do nothing;
-- delete from public.ch_authorized_users where email = '<removed-email>';

-- ============================== ROLLBACK (run to undo everything above) ==============================
-- begin;
-- drop policy if exists "ch_data_receive_authorized" on realtime.messages;
-- drop function if exists public.ch_is_authorized();
-- drop table if exists public.ch_authorized_users;
-- commit;
-- After rollback no browser can join 'ch-data' (a private channel with no policy refuses everyone). The site keeps
-- working: tabs then see other users' changes only at page load and when the browser comes back online.
