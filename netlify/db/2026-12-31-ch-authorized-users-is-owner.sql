-- ============================================================
-- Owner flag on the user list (UR-D1, backlog 8c33fbf8, Matt 2026-12-30: "Owners only").
-- NOT APPLIED by any code. Run the APPLY block once in the Supabase SQL editor (production step: needs the owner's go-ahead).
-- The site works before and after: netlify/lib/auth.js reads the row with select=*. A table WITHOUT this column means the owner list is not set up:
-- every user is an owner and nothing is refused. The rule starts when this SQL is run.
-- Only an owner can: delete a project; clear a whole page; replace all data from a backup file; change contract fields;
-- remove a presented mark; delete a meter that has a contract baseline.
-- ============================================================

-- ============================== APPLY (ONE block: run both statements together) ==============================
-- Both lines must run together: a table with the column and no owner refuses everyone. Put your own sign-in email (lower case) in place of the placeholder.
alter table public.ch_authorized_users add column if not exists is_owner boolean not null default false;
update public.ch_authorized_users set is_owner = true where email = '<your sign-in email>';

-- ============================== SET ANOTHER OWNER (replace the placeholder; lower case) ==============================
-- update public.ch_authorized_users set is_owner = true where email = '<owner-email>';

-- ============================== REMOVE AN OWNER ==============================
-- update public.ch_authorized_users set is_owner = false where email = '<owner-email>';

-- ============================== CHECK (read only) ==============================
-- select email, is_owner from public.ch_authorized_users order by email;     -- at least one row with is_owner = true
-- A change of the flag is live for the person within one minute (the server keeps the row for 60 seconds), and the page
-- reads it with the next manifest request.

-- ============================== ROLLBACK ==============================
-- alter table public.ch_authorized_users drop column if exists is_owner;
