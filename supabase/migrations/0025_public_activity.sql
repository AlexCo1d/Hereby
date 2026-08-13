-- 0025 — let a shared activity link open for someone who has no account.
--
-- Sharing sends people to /provider/<post_id>, and the product decision is that
-- a visitor sees the FULL detail read-only (time, place, host, seats) with a
-- prompt to sign up before they can join. 0001's policies block that outright:
--
--   posts_read → using (auth.role() = 'authenticated')
--   users_read → using (auth.role() = 'authenticated')
--
-- The tempting fix — add `anon` to those two policies — would also hand any
-- unauthenticated client the entire post board and every user profile in one
-- query. So the policies stay closed and this migration adds ONE narrow read
-- instead: a SECURITY DEFINER function that returns a single post plus its
-- author's public fields, and only to a caller who already knows the post's
-- uuid (i.e. someone who was given the link).
--
-- Author fields are enumerated by hand rather than `to_jsonb(u)` so `email`,
-- `center_lat/lng` and `radius_miles` can never leak into the anonymous
-- payload — a future column added to `users` stays private by default.

create or replace function public.public_activity(p_post_id uuid)
returns jsonb
language sql security definer stable set search_path = public as $$
  select jsonb_build_object(
    'post', to_jsonb(p) || jsonb_build_object(
      'seats_taken', coalesce(st.seats_taken, 0)
    ),
    'author', jsonb_build_object(
      'id', u.id,
      'name', u.name,
      'avatar_url', u.avatar_url,
      'level', u.level,
      'bio', u.bio,
      'edu_verified', u.edu_verified,
      'interest_ids', u.interest_ids,
      'rating_received', u.rating_received,
      'rating_received_count', u.rating_received_count
    )
  )
  from public.posts p
  join public.users u on u.id = p.author_id
  left join public.post_seats_taken st on st.post_id = p.id
  where p.id = p_post_id;
$$;

-- `anon` is the role a client without a session uses; `authenticated` is granted
-- too so the app can take the same path either way when convenient.
grant execute on function public.public_activity(uuid) to anon, authenticated;
