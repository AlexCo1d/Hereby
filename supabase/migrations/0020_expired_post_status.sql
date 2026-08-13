-- 0020 — give orderless-expired posts their own `expired` status.
--
-- Until now, a post whose agreed end time passed WITHOUT ever producing an order
-- (nobody joined) was auto-closed as `cancelled` — sharing a bucket with posts
-- the author deliberately cancelled. That conflated two very different outcomes
-- in History and in the author's record. This migration introduces a distinct
-- `expired` terminal status and points finalize_overdue_orders loop (c) at it.
--
-- The `posts.status` column is a free-text/varchar (no DB enum in 0001), so no
-- type alter is needed — we only change what the cron writes. Discover/Events
-- already hide these posts via list_posts_for_viewer's `start_at > now()`
-- predicate (0016), so that RPC is intentionally left untouched.
--
-- create-or-replace copying 0018's finalize_overdue_orders body verbatim; the
-- ONLY change is loop (c): `status = 'expired'` instead of `'cancelled'`.

create or replace function public.finalize_overdue_orders()
returns int language plpgsql security definer set search_path = public as $$
declare v_count int := 0; r record;
  self_there bool; other_there bool; v_rounds int; v_joined int; v_enough bool;
begin
  -- (a) Default-reject pending requests the author left unanswered > 3h.
  for r in
    select * from public.orders
    where status = 'pending' and now() > placed_at + interval '3 hours'
  loop
    update public.orders set
      status = 'cancelled', auto_cancelled = true, cancel_reason = 'author_no_response',
      fee_amount_cents = 0, refund_issued = true, refund_amount_cents = 0,
      payment_status = case when payment_status = 'authorized' then 'refunded' else payment_status end
      where id = r.id;
    update public.posts set pending_rounds = pending_rounds + 1
      where id = r.post_id returning pending_rounds into v_rounds;
    if v_rounds >= 2 then
      update public.posts set status = 'cancelled' where id = r.post_id;
      update public.users set rating_received = greatest(0, rating_received - 0.001)
        where id = r.provider_id;
    else
      update public.posts set status = 'open' where id = r.post_id;
    end if;
    v_count := v_count + 1;
  end loop;

  -- (b) Finalize past-end active orders (unchanged from 0001).
  for r in
    select * from public.orders
    where status in ('upcoming','checking_in','in_progress')
      and now() > end_at + interval '30 minutes'
  loop
    self_there  := (r.checkin_provider->>'location'='confirmed'
                    or r.checkin_provider->>'qr'='confirmed'
                    or r.checkin_provider->>'peer'='confirmed');
    other_there := (r.checkin_customer->>'location'='confirmed'
                    or r.checkin_customer->>'qr'='confirmed'
                    or r.checkin_customer->>'peer'='confirmed');
    if self_there and other_there then
      update public.orders set status='completed',
        payment_status = case when payment_status='authorized' then 'captured' else payment_status end
        where id=r.id;
    elsif self_there and not other_there then
      update public.orders set status='no_show', no_show_user_id=r.customer_id,
        fee_kind='no_show', fee_charged_to_user_id=r.customer_id, fee_amount_cents=0 where id=r.id;
    elsif other_there and not self_there then
      update public.orders set status='no_show', no_show_user_id=r.provider_id,
        fee_kind='no_show', fee_charged_to_user_id=r.provider_id, fee_amount_cents=0 where id=r.id;
    else
      update public.orders set status='cancelled', auto_cancelled=true,
        cancel_reason='mutual_no_show', refund_issued=true, refund_amount_cents=0,
        payment_status = case when payment_status='authorized' then 'refunded' else payment_status end
        where id=r.id;
    end if;
    v_count := v_count + 1;
  end loop;

  -- (c) Retire expired orderless posts. CHANGED in 0020: these close as
  --     `expired` (nobody ever joined), NOT `cancelled` (a deliberate act).
  for r in
    select p.id from public.posts p
    where p.status in ('open','pending','matched')
      and now() > p.end_at
      and not exists (select 1 from public.orders o where o.post_id = p.id)
  loop
    update public.posts set status = 'expired' where id = r.id;
    v_count := v_count + 1;
  end loop;

  -- (d) 3h-before author go/no-go: once per GROUP post, when start_at is within
  --     3h and it hasn't been sent. "Enough" = joined >= min_to_start. The email
  --     copy differs (all set vs. needs-a-decision); recipient is the author.
  for r in
    select p.* from public.posts p
    where p.format <> 'one_on_one' and p.seats > 1
      and p.status in ('open','matched')
      and not p.start_decision_notified
      and now() >= p.start_at - interval '3 hours'
      and now() < p.start_at
  loop
    select count(*)::int into v_joined from public.orders o
      where o.post_id = r.id and o.status <> 'cancelled';
    v_enough := v_joined >= r.min_to_start;
    insert into public.notifications (user_id, kind, actor_id, post_id, order_id, excerpt)
    values (r.author_id, 'start_decision', r.author_id, r.id, null,
            case when v_enough
                 then r.title || ' starts in ~3h · ' || v_joined || ' joined, you''re good to go'
                 else r.title || ' starts in ~3h · only ' || v_joined || ' joined — confirm or cancel' end);
    update public.posts set start_decision_notified = true where id = r.id;
    v_count := v_count + 1;
  end loop;

  -- (e) 30min-before check-in reminder to every participant. Per-order for each
  --     customer (dedup via orders.checkin_reminded) plus once for the host per
  --     post (dedup via posts.checkin_reminded). Only active, near-start orders.
  for r in
    select o.*, p.title as post_title from public.orders o
    join public.posts p on p.id = o.post_id
    where o.status in ('upcoming','checking_in')
      and not o.checkin_reminded
      and now() >= o.start_at - interval '30 minutes'
      and now() < o.start_at
  loop
    insert into public.notifications (user_id, kind, actor_id, post_id, order_id, excerpt)
    values (r.customer_id, 'checkin_open', r.provider_id, r.post_id, r.id,
            'Check-in is open for ' || r.post_title || ' · head over and check in');
    update public.orders set checkin_reminded = true where id = r.id;
    v_count := v_count + 1;
  end loop;

  -- Host side of (e): one reminder per post whose start is within 30min.
  for r in
    select distinct p.* from public.posts p
    join public.orders o on o.post_id = p.id and o.status in ('upcoming','checking_in')
    where not p.checkin_reminded
      and now() >= p.start_at - interval '30 minutes'
      and now() < p.start_at
  loop
    insert into public.notifications (user_id, kind, actor_id, post_id, order_id, excerpt)
    values (r.author_id, 'checkin_open', r.author_id, r.id, null,
            'Check-in is open for ' || r.title || ' · head over and check in');
    update public.posts set checkin_reminded = true where id = r.id;
    v_count := v_count + 1;
  end loop;

  return v_count;
end; $$;
