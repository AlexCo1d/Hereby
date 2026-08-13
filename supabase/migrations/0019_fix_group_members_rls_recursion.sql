-- 0019 — Fix infinite recursion in group_thread_members RLS.
--
-- 0017 shipped this SELECT policy on group_thread_members:
--
--   using (user_id = auth.uid()
--     or exists (select 1 from public.group_thread_members m
--                where m.thread_id = group_thread_members.thread_id
--                  and m.user_id = auth.uid()));
--
-- The OR-EXISTS branch queries group_thread_members from within that table's own
-- SELECT policy, so Postgres re-evaluates the policy on the sub-select and bails
-- with 42P17 "infinite recursion detected in policy". Because threads_group_rw
-- and messages_group_rw both sub-select group_thread_members, the recursion
-- propagated into ALL chat reads/writes — including 1-on-1 threads, whose message
-- queries still evaluate the (permissive) group policy — so every send/list 500'd.
--
-- A member only ever needs to read their OWN membership rows here (the "is this
-- person in the room?" checks in threads_group_rw / messages_group_rw already
-- filter by m.user_id = auth.uid(), so they resolve against just the caller's
-- own rows). Dropping the recursive branch removes the cycle without narrowing
-- any real access.

drop policy if exists group_thread_members_read on public.group_thread_members;
create policy group_thread_members_read on public.group_thread_members for select
  using (user_id = auth.uid());
