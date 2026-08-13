-- 0027 — make rating mutual, and make ratings readable.
--
-- THE BUG
-- `orders.reviewed` is a single boolean on a row that BOTH parties read. 0024
-- made it mean "this rater has rated everyone present", which is the right
-- question — but it's still one column, so it can only ever hold ONE person's
-- answer. Whoever rates first flips it, and the other side's "Rate" button
-- disappears before they ever touched it. That's the reported symptom: after one
-- person rates, the other only sees "Mark as done".
--
-- THE FIX
-- `reviewed` becomes viewer-relative, computed at read time from the ratings
-- actually on file for auth.uid(). There is no shared flag left to clobber, so
-- both sides carry their own independent rated/unrated state — including in a
-- group, where each member owes a rating to every other member who showed up.
--
-- `orders.reviewed` the COLUMN is left in place but is no longer read or
-- written; dropping it would need every historical version of orders_for_viewer
-- rewritten for no gain. See the comment planted on it below.
--
-- Also here:
--   • a `rating_received` notification, so being rated is something you find out
--     about rather than something you stumble on;
--   • `ratings_for_user`, so the profile's two score tiles can open into the
--     individual reviews behind them.

-- ─────────────────────────────────────────────────────────────────────────
-- (a) Per-viewer rating progress on an order.
--
-- Owed = everyone who was PRESENT on the post, minus yourself. A no-show is
-- handled by the no-show flow, and stars for someone you never met are noise.
-- Both are per (order, rater), which is exactly the grain `ratings` is unique
-- on, so they can't disagree with what's actually stored.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.fn_rateable_count(p_order_id uuid, p_user_id uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from (
    select o.provider_id as uid, o.checkin_provider as ci
      from public.orders o
      where o.post_id = (select post_id from public.orders where id = p_order_id)
        and o.status <> 'cancelled'
    union
    select o.customer_id, o.checkin_customer
      from public.orders o
      where o.post_id = (select post_id from public.orders where id = p_order_id)
        and o.status <> 'cancelled'
  ) roster
  where roster.uid <> p_user_id and public.fn_party_present(roster.ci);
$$;

create or replace function public.fn_rated_count(p_order_id uuid, p_user_id uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.ratings r
  where r.order_id = p_order_id and r.from_user_id = p_user_id;
$$;

-- WHO you've already rated, not just how many. The client walks a group one
-- person at a time; if it only knew the count it would restart at person 1 on
-- a re-open and hit the (order, from, to) unique constraint.
create or replace function public.fn_rated_user_ids(p_order_id uuid, p_user_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(r.to_user_id), '[]'::jsonb) from public.ratings r
  where r.order_id = p_order_id and r.from_user_id = p_user_id;
$$;

comment on column public.orders.reviewed is
  'Superseded by 0027. Rating completion is per-viewer and computed at read time '
  '(fn_rated_count >= fn_rateable_count); this column is stale and unread.';

-- ─────────────────────────────────────────────────────────────────────────
-- (b) orders_for_viewer — identical to 0017 except `reviewed` is now the
--     VIEWER's own answer, and the two counts behind it ship alongside so the
--     client can tell "rated everyone" apart from "nobody to rate" (an order
--     where nobody checked in has zero owed, and must not read as "Rated").
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.orders_for_viewer()
returns setof jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', o.id,
    'postId', o.post_id,
    'placedAt', o.placed_at,
    'postTitleSnapshot', o.post_title_snapshot,
    'startAt', o.start_at,
    'endAt', o.end_at,
    'status', o.status,
    'rateableCount', public.fn_rateable_count(o.id, auth.uid()),
    'myRatedCount', public.fn_rated_count(o.id, auth.uid()),
    'myRatedUserIds', public.fn_rated_user_ids(o.id, auth.uid()),
    'reviewed', public.fn_rateable_count(o.id, auth.uid()) > 0
                and public.fn_rated_count(o.id, auth.uid())
                    >= public.fn_rateable_count(o.id, auth.uid()),
    'isMyPost', (o.provider_id = auth.uid()),
    'counterpart', public.fn_user_json(cu.*),
    'joinedCount', (
      select count(*)::int from public.orders oc
      where oc.post_id = o.post_id and oc.status <> 'cancelled'
    ),
    'checkIn', jsonb_build_object(
      'self', case when o.provider_id = auth.uid() then o.checkin_provider else o.checkin_customer end,
      'counterpart', case when o.provider_id = auth.uid() then o.checkin_customer else o.checkin_provider end,
      'others', coalesce((
        select jsonb_agg(
                 jsonb_build_object(
                   'user', public.fn_user_json(ocu.*),
                   'checkIn', o2.checkin_customer
                 )
                 order by o2.placed_at
               )
        from public.orders o2
        join public.users ocu on ocu.id = o2.customer_id
        where o2.post_id = o.post_id
          and o2.id <> o.id
          and o2.customer_id <> auth.uid()
          and o2.customer_id <> cu.id
          and o2.customer_id <> o.provider_id
          and o2.status <> 'cancelled'
      ), '[]'::jsonb)
    ),
    'noShowSide', case
        when o.no_show_user_id is null then null
        when o.no_show_user_id = auth.uid() then 'self' else 'counterpart' end,
    'cancelledByUserId', o.cancelled_by_user_id,
    'autoCancelled', o.auto_cancelled,
    'cancelReason', o.cancel_reason,
    'feeAmountCents', o.fee_amount_cents,
    'feeChargedToUserId', o.fee_charged_to_user_id,
    'feeKind', o.fee_kind,
    'refundIssued', o.refund_issued,
    'refundAmountCents', o.refund_amount_cents,
    'feePolicyVersion', o.fee_policy_version,
    'paymentIntentId', o.payment_intent_id,
    'paymentStatus', o.payment_status,
    'chargedAmountCents', o.charged_amount_cents,
    'lastNudgeAt', o.last_nudge_at,
    'lastNudgeFrom', case
        when o.last_nudge_user_id is null then null
        when o.last_nudge_user_id = auth.uid() then 'self' else 'counterpart' end,
    'disputeOpenedAt', o.dispute_opened_at,
    'disputeOpenedByUserId', o.dispute_opened_by_user_id,
    'disputeReason', o.dispute_reason,
    'disputeEvidenceUrls', o.dispute_evidence_urls,
    'disputeResolvedAt', o.dispute_resolved_at,
    'disputeResolvedByUserId', o.dispute_resolved_by_user_id,
    'disputeResolution', o.dispute_resolution
  )
  from public.orders o
  join public.users cu
    on cu.id = case when o.provider_id = auth.uid() then o.customer_id else o.provider_id end
  where o.provider_id = auth.uid() or o.customer_id = auth.uid()
  order by o.start_at desc;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- (c) apply_rating — keeps the two aggregates, drops the `reviewed` write
--     (nothing reads it now), and tells the person they were rated.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.apply_rating() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_post uuid; v_title text;
begin
  update public.users u set
    rating_received = ((u.rating_received * u.rating_received_count) + new.stars) / (u.rating_received_count + 1),
    rating_received_count = u.rating_received_count + 1
    where u.id = new.to_user_id;
  -- The rater's PUBLIC "how generously do you rate" aggregate. Deliberately
  -- visible: it's what surfaces someone who scores everyone 1 star.
  update public.users u set
    rating_given = ((u.rating_given * u.rating_given_count) + new.stars) / (u.rating_given_count + 1),
    rating_given_count = u.rating_given_count + 1
    where u.id = new.from_user_id;

  select o.post_id, coalesce(p.title, o.post_title_snapshot) into v_post, v_title
    from public.orders o left join public.posts p on p.id = o.post_id
    where o.id = new.order_id;

  insert into public.notifications (user_id, kind, actor_id, post_id, order_id, excerpt)
  values (new.to_user_id, 'rating_received', new.from_user_id, v_post, new.order_id,
          case when nullif(btrim(coalesce(new.comment, '')), '') is null
               then 'Tap to see the score they left you'
               else 'Tap to read what they said' end);
  return new;
end; $$;

-- ─────────────────────────────────────────────────────────────────────────
-- (d) ratings_for_user — the individual reviews behind the two score tiles.
--
-- RLS on `ratings` stays participants-only; this is the one deliberate window
-- onto it, so the visibility rule lives in one readable place:
--
--   received — public. A reputation nobody can inspect isn't a reputation, and
--              the aggregate + count are already on every post card.
--   given    — self only. The aggregate stays public (that's the anti-abuse
--              signal), but surfacing the comments YOU wrote about named people
--              on your own page turns every review into a performance.
--
-- Not a hard secret either way: a review you gave shows up in its recipient's
-- public received list, which is the same bargain Airbnb-style reviews make.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.ratings_for_user(p_user_id uuid, p_direction text)
returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_direction not in ('received', 'given') then
    raise exception 'direction must be received or given';
  end if;
  if p_direction = 'given' and p_user_id <> auth.uid() then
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

-- ─────────────────────────────────────────────────────────────────────────
-- (e) fn_user_json gains the given-side aggregate, so a public profile can be
--     rendered from a User the client already holds instead of a second fetch.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.fn_user_json(u public.users)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'id', u.id, 'name', u.name, 'avatarUrl', u.avatar_url,
    'level', u.level, 'rating', u.rating_received,
    'ratingCount', u.rating_received_count,
    'ratingGiven', u.rating_given, 'ratingGivenCount', u.rating_given_count,
    'bio', u.bio,
    'eduVerified', u.edu_verified, 'interests', u.interest_ids
  );
$$;
