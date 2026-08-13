-- 0023 — real GPS check-in, and the check-in schema the client has actually
-- been using since the redesign.
--
-- Background. 0001 modelled check-in as three independent channels per party:
--   {"location":"pending","qr":"pending","peer":"pending"}
-- and "present" meant "any channel confirmed". The client dropped QR and peer
-- check-in long ago and now uses a single lifecycle per party (see
-- services/types.ts `PartyCheckIn`):
--   {"status":"pending"|"locating"|"confirmed", "method":..., "byUserId":...}
-- Meanwhile `services/supabase/api.ts` has been calling three RPCs that were
-- never written — start_location_check_in, resolve_location_check_in,
-- manual_check_in — so check-in threw at runtime against a real backend.
--
-- This migration closes both gaps and makes the geofence real:
--   (a) rewrites the two jsonb columns (+ defaults) into the PartyCheckIn shape,
--   (b) rewrites fn_party_present, and repoints complete_order and
--       finalize_overdue_orders, which still read ->>'qr' / ->>'peer',
--   (c) adds the three missing RPCs, with the distance measured HERE from the
--       post's coordinates — the client only forwards its raw GPS fix, so a
--       patched client cannot claim it arrived,
--   (d) drops 0002's advance_check_in / reset_check_in, which write the old
--       channel shape and would now corrupt a party's state,
--   (e) writes the host's presence across EVERY order on the post. A group
--       activity is stored as one order per joiner, each carrying its own copy
--       of checkin_provider for the same host; without this the host checking
--       in on one order left every other joiner seeing them as absent.

-- ─────────────────────────────────────────────────────────────────────────
-- (a) Schema — migrate existing rows, then swap the defaults.
-- ─────────────────────────────────────────────────────────────────────────

-- Legacy readers are still live at this point, so translate first. Any party
-- that had confirmed ANY channel is carried over as confirmed-by-location;
-- everything else (including a mid-flight 'locating') resets to pending, which
-- is the safe direction: it can be re-tapped.
update public.orders set
  checkin_provider = case
    when checkin_provider->>'location' = 'confirmed'
      or checkin_provider->>'qr' = 'confirmed'
      or checkin_provider->>'peer' = 'confirmed'
    then '{"status":"confirmed","method":"location"}'::jsonb
    else '{"status":"pending"}'::jsonb end,
  checkin_customer = case
    when checkin_customer->>'location' = 'confirmed'
      or checkin_customer->>'qr' = 'confirmed'
      or checkin_customer->>'peer' = 'confirmed'
    then '{"status":"confirmed","method":"location"}'::jsonb
    else '{"status":"pending"}'::jsonb end
where not (checkin_provider ? 'status') or not (checkin_customer ? 'status');

alter table public.orders
  alter column checkin_provider set default '{"status":"pending"}'::jsonb,
  alter column checkin_customer set default '{"status":"pending"}'::jsonb;

-- ─────────────────────────────────────────────────────────────────────────
-- (b) Presence, and the geofence radius.
-- ─────────────────────────────────────────────────────────────────────────

-- Mirrors CHECK_IN_RADIUS_METERS in services/types.ts — change both together.
-- Generous on purpose: consumer GPS drifts tens of metres indoors and a "venue"
-- is often a whole field or building.
create or replace function public.fn_check_in_radius_meters()
returns double precision language sql immutable as $$ select 150::double precision $$;

create or replace function public.fn_party_present(p jsonb)
returns boolean language sql immutable as $$
  select p->>'status' = 'confirmed';
$$;

-- Promote every order on the post whose two sides are now both present. Only
-- promotes — a confirmation must never demote a sibling order that was already
-- in progress.
create or replace function public.fn_refresh_post_check_in_status(p_post_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.orders set status = 'in_progress'
  where post_id = p_post_id
    and status in ('upcoming','checking_in')
    and public.fn_party_present(checkin_provider)
    and public.fn_party_present(checkin_customer);
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- (d) Retire the channel-shaped writers before anything can call them.
-- ─────────────────────────────────────────────────────────────────────────
drop function if exists public.advance_check_in(uuid, text);
drop function if exists public.reset_check_in(uuid, text);

-- ─────────────────────────────────────────────────────────────────────────
-- Internal: write one party's PartyCheckIn.
--
-- p_target is the user whose side is being written. Writing the post's author
-- fans out to every order on the post (see (e) in the header); writing a joiner
-- touches only their own order.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.fn_write_party_check_in(
  p_post_id uuid, p_target uuid, p_state jsonb
) returns void language plpgsql security definer set search_path = public as $$
declare v_author uuid;
begin
  select author_id into v_author from public.posts where id = p_post_id;
  if p_target = v_author then
    update public.orders set checkin_provider = p_state
      where post_id = p_post_id and status <> 'cancelled';
  else
    update public.orders set checkin_customer = p_state
      where post_id = p_post_id and customer_id = p_target and status <> 'cancelled';
  end if;
end; $$;

-- Which PartyCheckIn belongs to p_user on this post?
create or replace function public.fn_read_party_check_in(p_post_id uuid, p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_author uuid; v_state jsonb;
begin
  select author_id into v_author from public.posts where id = p_post_id;
  if p_user = v_author then
    select checkin_provider into v_state from public.orders
      where post_id = p_post_id and status <> 'cancelled' limit 1;
  else
    select checkin_customer into v_state from public.orders
      where post_id = p_post_id and customer_id = p_user and status <> 'cancelled' limit 1;
  end if;
  return v_state;
end; $$;

-- ─────────────────────────────────────────────────────────────────────────
-- (c1) start_location_check_in — flip the caller to the transient `locating`
-- state so their button reacts immediately while the device reads GPS.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.start_location_check_in(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if auth.uid() not in (o.provider_id, o.customer_id) then
    raise exception 'Not a participant'; end if;
  if o.status not in ('upcoming','checking_in','in_progress') then
    raise exception 'This activity is not open for check-in.'; end if;
  -- Don't stomp on a party who is already confirmed.
  if public.fn_party_present(public.fn_read_party_check_in(o.post_id, auth.uid())) then
    return; end if;

  perform public.fn_write_party_check_in(
    o.post_id, auth.uid(), '{"status":"locating","method":"location"}'::jsonb);
  update public.orders set status = 'checking_in'
    where post_id = o.post_id and status = 'upcoming';
end; $$;

-- ─────────────────────────────────────────────────────────────────────────
-- (c2) resolve_location_check_in — the geofence.
--
-- Deliberately does NOT raise when the caller is too far away (or hands over a
-- null fix because the device couldn't get one): it resets them to `pending` so
-- the button is tappable again, and the client detects the outcome by reading
-- the order back. Raising would roll back the reset inside the same
-- transaction and leave the party stuck on `locating`.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.resolve_location_check_in(
  p_order_id uuid,
  p_lat double precision default null,
  p_lng double precision default null
) returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; p public.posts; v_meters double precision;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if auth.uid() not in (o.provider_id, o.customer_id) then
    raise exception 'Not a participant'; end if;
  if public.fn_party_present(public.fn_read_party_check_in(o.post_id, auth.uid())) then
    return; end if;

  select * into p from public.posts where id = o.post_id;

  if p_lat is null or p_lng is null or p.id is null then
    v_meters := 'infinity';
  else
    v_meters := public.fn_distance_miles(p_lat, p_lng, p.lat, p.lng) * 1609.344;
  end if;

  if v_meters > public.fn_check_in_radius_meters() then
    perform public.fn_write_party_check_in(
      o.post_id, auth.uid(), '{"status":"pending"}'::jsonb);
    return;
  end if;

  perform public.fn_write_party_check_in(
    o.post_id, auth.uid(), '{"status":"confirmed","method":"location"}'::jsonb);
  perform public.fn_refresh_post_check_in_status(o.post_id);
end; $$;

-- ─────────────────────────────────────────────────────────────────────────
-- (c3) manual_check_in — vouch for someone who's here but can't tap.
--
-- The offline / dead-GPS fallback. Gated on the caller already being present:
-- otherwise anyone could mark a whole roster in from their sofa.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.manual_check_in(p_order_id uuid, p_target_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; v_author uuid; v_on_roster bool;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if auth.uid() not in (o.provider_id, o.customer_id) then
    raise exception 'Not a participant'; end if;
  if o.status not in ('upcoming','checking_in','in_progress') then
    raise exception 'This activity is not open for check-in.'; end if;
  if not public.fn_party_present(public.fn_read_party_check_in(o.post_id, auth.uid())) then
    raise exception 'Check yourself in first before helping others.'; end if;

  select author_id into v_author from public.posts where id = o.post_id;
  v_on_roster := p_target_user_id = v_author or exists (
    select 1 from public.orders o2
    where o2.post_id = o.post_id and o2.customer_id = p_target_user_id
      and o2.status <> 'cancelled');
  if not v_on_roster then raise exception 'That person is not on this activity.'; end if;

  perform public.fn_write_party_check_in(
    o.post_id, p_target_user_id,
    jsonb_build_object('status','confirmed','method','manual','byUserId', auth.uid()));
  perform public.fn_refresh_post_check_in_status(o.post_id);
end; $$;

-- ─────────────────────────────────────────────────────────────────────────
-- (b cont.) Repoint the two finalizers that still read the old channels.
-- Bodies are otherwise verbatim copies of 0002 / 0020.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.complete_order(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; sp bool; cp bool;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  sp := public.fn_party_present(o.checkin_provider);
  cp := public.fn_party_present(o.checkin_customer);

  if sp and cp then
    update public.orders set status='completed', no_show_user_id=null, fee_amount_cents=0,
      fee_kind=null, fee_charged_to_user_id=null,
      payment_status = case when payment_status='authorized' then 'captured' else payment_status end
      where id=p_order_id;
  elsif sp and not cp then
    update public.orders set status='no_show', no_show_user_id=o.customer_id,
      fee_kind='no_show', fee_charged_to_user_id=o.customer_id, fee_amount_cents=0 where id=p_order_id;
  elsif cp and not sp then
    update public.orders set status='no_show', no_show_user_id=o.provider_id,
      fee_kind='no_show', fee_charged_to_user_id=o.provider_id, fee_amount_cents=0 where id=p_order_id;
  else
    update public.orders set status='cancelled', auto_cancelled=true, cancel_reason='mutual_no_show',
      refund_issued=true, refund_amount_cents=0,
      payment_status = case when payment_status='authorized' then 'refunded' else payment_status end
      where id=p_order_id;
  end if;
end; $$;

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

  -- (b) Finalize past-end active orders. CHANGED in 0023: presence now comes
  --     from fn_party_present (PartyCheckIn) instead of the dead qr/peer keys,
  --     which had made every party look absent under the new shape.
  for r in
    select * from public.orders
    where status in ('upcoming','checking_in','in_progress')
      and now() > end_at + interval '30 minutes'
  loop
    self_there  := public.fn_party_present(r.checkin_provider);
    other_there := public.fn_party_present(r.checkin_customer);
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

  -- (c) Retire expired orderless posts as `expired` (0020).
  for r in
    select p.id from public.posts p
    where p.status in ('open','pending','matched')
      and now() > p.end_at
      and not exists (select 1 from public.orders o where o.post_id = p.id)
  loop
    update public.posts set status = 'expired' where id = r.id;
    v_count := v_count + 1;
  end loop;

  -- (d) 3h-before author go/no-go, once per group post (0018).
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

  -- (e) 30min-before check-in reminder to every participant (0018).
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
