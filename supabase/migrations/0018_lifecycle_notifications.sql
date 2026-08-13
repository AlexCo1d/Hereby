-- 0018 — lifecycle notifications + cancellation flow + minimum-to-start.
--
-- Adds the notification/email touchpoints the product now requires, on top of
-- the group-activity backend (0017). Nothing here changes the 1-on-1 join or
-- group direct-join mechanics; it layers on WHO gets told WHAT, WHEN:
--
--   1. min_to_start — a group activity's author sets the minimum headcount for
--      the activity to actually go ahead. Drives the 3h "enough / not enough"
--      decision email. 1-on-1 posts ignore it (a lone accepted taker = go).
--   2. accept_order  → EMAIL the taker "your request was accepted".
--   3. group post goes FULL → set it 'matched' (client greys out Join) and
--      IN-APP notify every participant "the activity is full". (No email.)
--   4. cancel_order  → a participant leaving within 3h of start is marked for a
--      cancellation fee (post.cancellation_fee_cents; Stripe capture is Phase 2,
--      so this only RECORDS the charge) and EMAILs the author. Outside 3h it's a
--      free cancel. Freeing a seat re-opens a full group post.
--   5. cancel_post   → the author scraps the whole post: cascade-cancel every
--      live order and EMAIL every participant "the activity was cancelled".
--   6. finalize_overdue_orders (the pg_cron heartbeat) gains two time-based
--      sweeps: 3h-before → EMAIL the author a go/no-go decision; 30min-before →
--      EMAIL every participant that check-in is open.
--   7. pg_cron is (re)scheduled to run the heartbeat every 5 minutes.
--
-- notifications.kind is free text (0011), so new kinds need no enum change. The
-- email trigger (0012, generalised below) fires for the EMAIL kinds and skips
-- the in-app-only ones (group_full, public_note_reply).

-- 1. schema ────────────────────────────────────────────────────────────────
alter table public.posts
  add column if not exists min_to_start int not null default 1;
alter table public.posts
  add column if not exists start_decision_notified boolean not null default false;
alter table public.posts
  add column if not exists checkin_reminded boolean not null default false;

alter table public.orders
  add column if not exists checkin_reminded boolean not null default false;

-- 2. accept_order — 1-on-1 author accepts → confirm + EMAIL the taker ─────────
-- Supersedes 0012. Only a pending request can be accepted. On accept the order
-- becomes 'upcoming', a single-seat post locks to 'matched', and the taker gets
-- an 'order_accepted' notification (which the trigger turns into an email).
create or replace function public.accept_order(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_order public.orders; v_host public.users;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if v_order.provider_id <> auth.uid() then raise exception 'Only the post author can accept.'; end if;
  if v_order.status <> 'pending' then raise exception 'This request is no longer pending.'; end if;

  update public.orders set status = 'upcoming' where id = p_order_id;
  update public.posts set status = 'matched' where id = v_order.post_id;

  select * into v_host from public.users where id = auth.uid();
  insert into public.notifications (user_id, kind, actor_id, post_id, order_id, excerpt)
  values (v_order.customer_id, 'order_accepted', auth.uid(), v_order.post_id, v_order.id,
          coalesce(v_host.name,'The host') || ' accepted your request · you''re confirmed');
end; $$;

-- 3. place_order — group join that FILLS the post closes it + notifies all ────
-- Supersedes 0017. 1-on-1 branch and group direct-join are byte-for-byte 0017;
-- the only addition is: after a group join, if the post is now full, flip it to
-- 'matched' (Join greys out) and drop an in-app 'group_full' notification to
-- every participant (host + all joiners). group_full is IN-APP ONLY.
create or replace function public.place_order(p_post_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_post    public.posts;
  v_taken   int;
  v_order   uuid;
  v_taker   public.users;
  v_isgroup boolean;
begin
  select * into v_post from public.posts where id = p_post_id for update;
  if not found then raise exception 'Post not found'; end if;
  if v_post.author_id = auth.uid() then raise exception 'Cannot order your own post'; end if;
  if v_post.status in ('cancelled','completed') then raise exception 'This post is closed.'; end if;

  v_isgroup := (v_post.format <> 'one_on_one' and v_post.seats > 1);

  select coalesce(seats_taken, 0) into v_taken from public.post_seats_taken where post_id = p_post_id;
  if coalesce(v_taken, 0) >= v_post.seats then
    if v_post.seats = 1 and v_post.status = 'pending' then
      raise exception 'Someone already requested this — waiting on the author.';
    end if;
    raise exception 'This post is already full.';
  end if;

  if v_isgroup then
    -- DIRECT JOIN: confirmed immediately.
    insert into public.orders (post_id, provider_id, customer_id, post_title_snapshot,
                               start_at, end_at, status, payment_status, fee_policy_version)
    values (v_post.id, v_post.author_id, auth.uid(), v_post.title,
            v_post.start_at, v_post.end_at, 'upcoming',
            (case when v_post.price_cents_per_hour > 0 then 'authorized' else 'not_required' end)::payment_status,
            '0.mvp')
    returning id into v_order;

    -- Did that fill the last seat? If so, close the post and tell everyone.
    select coalesce(seats_taken, 0) into v_taken from public.post_seats_taken where post_id = p_post_id;
    if v_taken >= v_post.seats then
      update public.posts set status = 'matched' where id = v_post.id and status = 'open';
      -- IN-APP notify every participant (host + each joiner). actor = host.
      insert into public.notifications (user_id, kind, actor_id, post_id, order_id, excerpt)
      select uid, 'group_full', v_post.author_id, v_post.id, v_order,
             v_post.title || ' is now full'
      from (
        select v_post.author_id as uid
        union
        select o.customer_id from public.orders o
        where o.post_id = v_post.id and o.status <> 'cancelled'
      ) parties;
    end if;
    return v_order;
  end if;

  -- 1-ON-1: born pending; lock the single-seat post; notify the author. (0017)
  insert into public.orders (post_id, provider_id, customer_id, post_title_snapshot,
                             start_at, end_at, status, payment_status, fee_policy_version)
  values (v_post.id, v_post.author_id, auth.uid(), v_post.title,
          v_post.start_at, v_post.end_at, 'pending',
          (case when v_post.price_cents_per_hour > 0 then 'authorized' else 'not_required' end)::payment_status,
          '0.mvp')
  returning id into v_order;

  if v_post.seats = 1 then
    update public.posts set status = 'pending' where id = v_post.id;
  end if;

  select * into v_taker from public.users where id = auth.uid();
  insert into public.notifications (user_id, kind, actor_id, post_id, order_id, excerpt)
  values (v_post.author_id, 'order_request', auth.uid(), v_post.id, v_order,
          coalesce(v_taker.name,'Someone') || ' wants to join · tap to accept or decline');

  return v_order;
end; $$;

-- 4. cancel_order — a participant leaves. Fee if within 3h; free otherwise ────
-- Only the taker (customer) side calls this; the author uses cancel_post. A
-- cancel inside CHECK_IN/3h window records a cancellation fee against the taker
-- (post.cancellation_fee_cents — Stripe capture deferred to Phase 2) and EMAILs
-- the author. Freeing a seat re-opens a full group post so it can refill.
create or replace function public.cancel_order(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders; v_post public.posts; v_taker public.users;
  v_within3h boolean; v_fee int;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if v_order.customer_id <> auth.uid() then raise exception 'Not your order.'; end if;
  if v_order.status in ('cancelled','completed','no_show') then
    raise exception 'This order is already closed.';
  end if;

  select * into v_post from public.posts where id = v_order.post_id;
  v_within3h := now() >= v_order.start_at - interval '3 hours';
  v_fee := coalesce(v_post.cancellation_fee_cents, 0);

  if v_within3h and v_fee > 0 then
    -- MARK the fee (no real capture yet). Author is told a fee applies.
    update public.orders set
      status = 'cancelled', cancelled_by_user_id = auth.uid(), auto_cancelled = false,
      cancel_reason = 'other', fee_kind = 'cancellation',
      fee_amount_cents = v_fee, fee_charged_to_user_id = auth.uid(),
      refund_issued = false, refund_amount_cents = 0
      where id = p_order_id;
  else
    -- Free cancel (outside 3h, or no fee configured): full refund of any auth.
    update public.orders set
      status = 'cancelled', cancelled_by_user_id = auth.uid(), auto_cancelled = false,
      cancel_reason = 'other', fee_amount_cents = 0,
      refund_issued = true, refund_amount_cents = 0,
      payment_status = case when payment_status = 'authorized' then 'refunded' else payment_status end
      where id = p_order_id;
  end if;

  -- A freed seat re-opens the post (single-seat pending/matched OR a full group).
  update public.posts set status = 'open'
    where id = v_post.id and status in ('pending','matched');

  -- EMAIL the author. Within-3h copy notes the fee; outside is a plain heads-up.
  select * into v_taker from public.users where id = auth.uid();
  insert into public.notifications (user_id, kind, actor_id, post_id, order_id, excerpt)
  values (v_post.author_id, 'order_cancelled', auth.uid(), v_post.id, v_order.id,
          coalesce(v_taker.name,'Someone') || ' cancelled'
          || case when v_within3h and v_fee > 0 then ' · a cancellation fee applies' else '' end);
end; $$;

-- 5. cancel_post — author scraps the whole post. Free; cascades to all ────────
create or replace function public.cancel_post(p_post_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_post public.posts; r record;
begin
  select * into v_post from public.posts where id = p_post_id for update;
  if not found then raise exception 'Post not found'; end if;
  if v_post.author_id <> auth.uid() then raise exception 'Only the author can cancel this post.'; end if;
  if v_post.status in ('cancelled','completed') then raise exception 'This post is already closed.'; end if;

  -- Cancel every live order and email each affected participant.
  for r in
    select * from public.orders
    where post_id = p_post_id and status not in ('cancelled','completed','no_show')
  loop
    update public.orders set
      status = 'cancelled', cancelled_by_user_id = auth.uid(), auto_cancelled = false,
      cancel_reason = 'other', fee_amount_cents = 0,
      refund_issued = true, refund_amount_cents = 0,
      payment_status = case when payment_status = 'authorized' then 'refunded' else payment_status end
      where id = r.id;
    insert into public.notifications (user_id, kind, actor_id, post_id, order_id, excerpt)
    values (r.customer_id, 'post_cancelled', auth.uid(), p_post_id, r.id,
            v_post.title || ' was cancelled by the host');
  end loop;

  update public.posts set status = 'cancelled' where id = p_post_id;
end; $$;

-- 6. finalize_overdue_orders — add the two time-based email sweeps ────────────
-- Supersedes 0015. Steps (a)/(b)/(c) are copied verbatim; (d) and (e) are new.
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

  -- (c) Retire expired orderless posts (unchanged from 0015).
  for r in
    select p.id from public.posts p
    where p.status in ('open','pending','matched')
      and now() > p.end_at
      and not exists (select 1 from public.orders o where o.post_id = p.id)
  loop
    update public.posts set status = 'cancelled' where id = r.id;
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

-- 7. Generalise the email trigger to fire for every EMAIL kind ────────────────
-- Supersedes 0012. Fires an async POST to the Edge Function for the kinds that
-- should email; in-app-only kinds (group_full, public_note_reply) are skipped.
-- The function itself renders per-kind copy and mails notifications.user_id.
create or replace function public.notify_order_request_email() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare v_url text; v_key text;
begin
  if new.kind not in ('order_request','order_accepted','start_decision',
                      'checkin_open','order_cancelled','post_cancelled') then
    return new;
  end if;
  begin
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
    if v_url is null or v_key is null then return new; end if;
    perform net.http_post(
      url := v_url || '/functions/v1/notify-order-request',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_key
      ),
      body := jsonb_build_object('notificationId', new.id, 'orderId', new.order_id)
    );
  exception when others then
    null;
  end;
  return new;
end; $$;

-- Trigger name unchanged (0012). Re-assert in case this migration runs clean.
drop trigger if exists trg_notify_order_request_email on public.notifications;
create trigger trg_notify_order_request_email after insert on public.notifications
  for each row execute function public.notify_order_request_email();

-- 8. pg_cron heartbeat — run the finalizer every 5 minutes ────────────────────
-- Idempotent: unschedule any prior job of the same name, then (re)create it.
create extension if not exists pg_cron;
do $$
begin
  perform cron.unschedule('finalize-overdue-orders');
exception when others then null;
end $$;
select cron.schedule('finalize-overdue-orders', '*/5 * * * *',
  $$ select public.finalize_overdue_orders(); $$);
