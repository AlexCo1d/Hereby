-- 0024 — rate everyone who showed up, not just the host.
--
-- A group activity is stored as one order per joiner, and until now the rating
-- flow only ever rated `order.counterpart` — which for a joiner is the host.
-- So in a 6-person pickup game, five people rated the organiser and nobody
-- rated each other. Two things blocked fixing that on the client alone:
--
--   (a) `ratings` had `unique (order_id, from_user_id)`, i.e. one rating per
--       rater per order. Rating three teammates on the same order violated it.
--   (b) `apply_rating` set `orders.reviewed = true` on the FIRST insert, which
--       hides the "Rate" button, so the remaining teammates could never be
--       rated even if (a) were lifted.
--
-- Ratings are still capped at one per (rater, ratee, order), so nobody can pile
-- extra stars on the same person.

alter table public.ratings drop constraint if exists ratings_order_id_from_user_id_key;
alter table public.ratings
  add constraint ratings_order_from_to_key unique (order_id, from_user_id, to_user_id);

-- 0001's insert policy only checked that the RATER was on the order; the ratee
-- was unconstrained, which was harmless while the client always sent
-- `order.counterpart` but is now a hole worth closing: the target must be
-- someone who showed up on the same post, and never yourself.
drop policy if exists ratings_insert on public.ratings;
create policy ratings_insert on public.ratings for insert
  with check (
    from_user_id = auth.uid()
    and to_user_id <> auth.uid()
    and exists (
      select 1 from public.orders o
      where o.id = order_id and (o.provider_id = auth.uid() or o.customer_id = auth.uid())
        and exists (
          select 1 from public.orders o2
          where o2.post_id = o.post_id and o2.status <> 'cancelled'
            and ((o2.provider_id = to_user_id and public.fn_party_present(o2.checkin_provider))
              or (o2.customer_id = to_user_id and public.fn_party_present(o2.checkin_customer)))
        )
    )
  );

-- reviewed now means "this rater has rated every participant who showed up".
-- Only people who were actually CONFIRMED present are owed a rating: a no-show
-- is already handled by the no-show flow, and stars for someone you never met
-- would be noise.
create or replace function public.apply_rating() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_post uuid; v_author uuid; v_owed int; v_done int;
begin
  -- recipient inbound aggregate
  update public.users u set
    rating_received = ((u.rating_received * u.rating_received_count) + new.stars) / (u.rating_received_count + 1),
    rating_received_count = u.rating_received_count + 1
    where u.id = new.to_user_id;
  -- rater's PUBLIC given aggregate
  update public.users u set
    rating_given = ((u.rating_given * u.rating_given_count) + new.stars) / (u.rating_given_count + 1),
    rating_given_count = u.rating_given_count + 1
    where u.id = new.from_user_id;

  select o.post_id, p.author_id into v_post, v_author
    from public.orders o join public.posts p on p.id = o.post_id
    where o.id = new.order_id;

  -- Everyone present on the post except the rater themselves.
  select count(*)::int into v_owed from (
    select o.provider_id as uid, o.checkin_provider as ci
      from public.orders o where o.post_id = v_post and o.status <> 'cancelled'
    union
    select o.customer_id, o.checkin_customer
      from public.orders o where o.post_id = v_post and o.status <> 'cancelled'
  ) roster
  where roster.uid <> new.from_user_id and public.fn_party_present(roster.ci);

  select count(*)::int into v_done from public.ratings r
    where r.order_id = new.order_id and r.from_user_id = new.from_user_id;

  update public.orders set reviewed = (v_done >= v_owed) where id = new.order_id;
  return new;
end; $$;
