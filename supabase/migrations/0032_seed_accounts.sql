-- House ("seed") accounts.
--
-- At launch an empty map is worse than a quiet one, so we operate a handful of
-- real accounts ourselves to keep Discover/Radar populated. This table is the
-- ONLY record of which accounts those are.
--
-- Why a side table and not a `users.is_seed` column:
--   the client reads profiles with `select("*")` on public.users, so any column
--   added there ships to every device in the profile payload — a student with
--   devtools open would see `is_seed: true` on the accounts we are trying to
--   make indistinguishable. Keeping the marker out of `users` entirely means
--   there is nothing to leak, no matter how the app queries that table later.
--
-- RLS is enabled with NO policy, which in Postgres denies everything: `anon`
-- and `authenticated` get zero rows and cannot write. Only `service_role`
-- (which bypasses RLS, and is server-side only) can see or change it.
create table if not exists public.seed_accounts (
  user_id    uuid primary key references public.users(id) on delete cascade,
  -- Free-form operator note, e.g. which persona/campus this account plays.
  note       text,
  created_at timestamptz not null default now()
);

alter table public.seed_accounts enable row level security;

revoke all on public.seed_accounts from anon, authenticated;
