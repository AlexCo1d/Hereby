-- Stop public.users from being readable row-for-row by every logged-in student.
--
-- Until now the read policy was:
--     create policy users_read on public.users for select
--       using (auth.role() = 'authenticated');
-- Any authenticated session could select ANY row and ANY column of public.users.
-- The app only ever *asked* for a safe column list, but that is a client-side
-- convention, not a rule. The anon key ships inside the JS bundle, so a student
-- could take it plus their own JWT and hand-write
--     GET /rest/v1/users?select=email,center_lat,center_lng
-- walking away with every other student's email address and the centre of the
-- home area they drew during onboarding. That is the entire user base's real
-- location, and it is the single worst thing this schema could leak.
--
-- The fix has two halves:
--   1. `users` becomes self-only for SELECT — you can read your own row and
--      nothing else. That row is the only one that legitimately needs `email`,
--      `center_lat/lng`, `radius_miles` and `tag_levels` on the client.
--   2. Everything the UI shows about OTHER people moves to `public_profiles`,
--      a view that *cannot* return email or coordinates because it does not
--      select them. There is no column list to get wrong at the call site.
--
-- Every RPC that hands out other people's profiles (fn_user_json,
-- public_activity, notifications_for_viewer, friends_for_viewer,
-- threads_for_viewer, orders_for_viewer, ratings_for_user, ...) is SECURITY
-- DEFINER and already enumerates its columns, so none of them are affected by
-- the tighter policy — they never depended on the caller's access to `users`.

-- What another student is allowed to know about you: the display identity
-- (name/avatar/level), what you say about yourself (bio/interests), which
-- campus you are at, and your public reputation. Nothing contactable, nothing
-- geographic.
create or replace view public.public_profiles as
select
  u.id,
  u.name,
  u.avatar_url,
  u.level,
  u.bio,
  u.campus_id,
  u.edu_verified,
  u.interest_ids,
  u.rating_received,
  u.rating_received_count,
  u.rating_given,
  u.rating_given_count
from public.users u;

-- The view must run as its owner (postgres), NOT as the caller. With
-- security_invoker on, the self-only policy below would apply *through* the
-- view and it would return just your own row, which defeats the point. `off`
-- is the Postgres default; it is spelled out here because the whole design
-- depends on it.
alter view public.public_profiles set (security_invoker = off);

grant select on public.public_profiles to anon, authenticated;

drop policy if exists users_read on public.users;

create policy users_read_self on public.users
  for select using (id = auth.uid());

notify pgrst, 'reload schema';
