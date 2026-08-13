-- 0028 — close a NULL hole in 0027's `given` visibility check.
--
-- THE BUG
-- 0027 guarded the self-only list with:
--
--   if p_direction = 'given' and p_user_id <> auth.uid() then raise ...
--
-- For an ANONYMOUS caller auth.uid() is NULL, so `p_user_id <> auth.uid()` is
-- NULL — not TRUE — and the `if` never fires. The function is SECURITY DEFINER,
-- so it then happily returned any user's given-ratings list, comments and all,
-- to someone with no session at all. Reachable in practice: a shared activity
-- link renders read-only for anon and carries the host's user id.
--
-- THE FIX
-- `is distinct from`, which treats NULL as a difference rather than an unknown.
-- An anonymous caller is now never the owner of anything, which is correct.
create or replace function public.ratings_for_user(p_user_id uuid, p_direction text)
returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_direction not in ('received', 'given') then
    raise exception 'direction must be received or given';
  end if;
  -- `is distinct from` (not `<>`) so a null auth.uid() fails the ownership
  -- test instead of evaluating to null and falling through.
  if p_direction = 'given' and p_user_id is distinct from auth.uid() then
    raise exception 'You can only see the ratings you gave';
  end if;

  return query
    select jsonb_build_object(
      'id', r.id,
      'stars', r.stars,
      'comment', r.comment,
      'createdAt', r.created_at,
      'orderId', r.order_id,
      'postId', o.post_id,
      'postTitle', coalesce(p.title, o.post_title_snapshot),
      -- The person at the OTHER end: who rated you, or who you rated.
      'user', public.fn_user_json(u.*)
    )
    from public.ratings r
    join public.orders o on o.id = r.order_id
    left join public.posts p on p.id = o.post_id
    join public.users u
      on u.id = case when p_direction = 'received' then r.from_user_id else r.to_user_id end
    where (p_direction = 'received' and r.to_user_id = p_user_id)
       or (p_direction = 'given' and r.from_user_id = p_user_id)
    order by r.created_at desc;
end; $$;
