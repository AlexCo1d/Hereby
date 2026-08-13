-- 0022 — Flexible start window.
--
-- An author who is free "all afternoon" shouldn't have to pick one rigid slot.
-- `latest_start_at` is the LAST moment the activity may begin; `start_at` stays
-- the earliest. When it is set, `end_at` is measured from latest_start_at
-- (end = latest_start_at + duration), so the row's [start_at, end_at] interval
-- still covers everything the author is available for and every existing
-- time-window filter keeps working untouched.
--
-- NULL = fixed start, which is every row written before this migration.

alter table public.posts
  add column if not exists latest_start_at timestamptz;

-- Same calendar day is enforced client-side (the picker only offers that day);
-- the invariant the backend must not violate is simply "later than the start".
do $$ begin
  alter table public.posts add constraint posts_latest_start_after_start
    check (latest_start_at is null or latest_start_at > start_at);
exception when duplicate_object then null; end $$;
