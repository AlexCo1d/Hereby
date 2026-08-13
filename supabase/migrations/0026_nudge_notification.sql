-- 0026 — make "Remind them" actually reach the other person.
--
-- `ping_counterpart` (0002) only stamped orders.last_nudge_at. The receiver saw
-- nothing unless they happened to be sitting on the order screen AND reloaded,
-- because that banner is driven by reading the order back. So the button was,
-- from the user's side, a no-op: "目前没有 notification, 不会有提示".
--
-- Fix: also write a row into `notifications`, the inbox the client already
-- polls every 15s for the Message-tab badge. On web that poll now also raises a
-- browser Notification (services/webNotify.ts) — the closest thing to a push we
-- can do without a service worker and VAPID keys.
--
-- Group activities: a group post has one order per joiner, all sharing the same
-- host. Pinging from the host's side should reach the joiner on THAT order only
-- (that's who the button names), so this stays strictly per-order — no fan-out.

create or replace function public.ping_counterpart(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  v_target uuid;
  v_sender public.users;
  v_title text;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if auth.uid() not in (o.provider_id, o.customer_id) then raise exception 'Not a participant'; end if;
  if o.last_nudge_at is not null and now() - o.last_nudge_at < interval '5 minutes' then
    raise exception 'Already pinged recently. Try again in a few minutes.'; end if;

  update public.orders set last_nudge_at = now(), last_nudge_user_id = auth.uid() where id = p_order_id;

  v_target := case when auth.uid() = o.provider_id then o.customer_id else o.provider_id end;
  select * into v_sender from public.users where id = auth.uid();
  select title into v_title from public.posts where id = o.post_id;

  insert into public.notifications (user_id, kind, actor_id, post_id, order_id, excerpt)
  values (v_target, 'nudge', auth.uid(), o.post_id, o.id,
          coalesce(v_sender.name, 'They') || ' is at ' ||
          coalesce(v_title, o.post_title_snapshot, 'the venue') ||
          ' waiting for you · check in when you arrive');
end; $$;
