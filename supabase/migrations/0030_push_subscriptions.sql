-- 0030 — OS-level push notifications.
--
-- Until now the only signal a user got was the orange dot inside the app, plus
-- an email for the order-lifecycle kinds. Both fail in the same way: the dot
-- requires the app to already be open, and email is loud enough that people
-- mute it. This adds the third channel — a notification in the phone's own
-- notification centre — without touching either of the first two.
--
-- Transport is Web Push (RFC 8291/8292), which works today in desktop
-- Chrome/Edge/Firefox and Android Chrome from an ordinary tab, and on
-- iOS/iPadOS 16.4+ only when the site has been added to the Home Screen. That
-- last constraint is Apple's and cannot be worked around; the client shows an
-- "Add to Home Screen" card instead of a permission button when it detects it.
--
-- The table is deliberately transport-agnostic (`platform`, nullable
-- `p256dh`/`auth`) so that adding native APNs/FCM later means inserting rows
-- with platform='expo' and an Expo push token in `endpoint` — no schema change,
-- no second table, and one fan-out path in the Edge Function.

-- 1. schema ────────────────────────────────────────────────────────────────
create table if not exists public.push_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.users(id) on delete cascade,
  -- 'web' = Web Push endpoint + keys. 'expo' reserved for native push tokens.
  platform      text not null default 'web',
  -- Web Push: the push service URL the browser handed us. Expo: the token.
  -- Unique across the table: one physical device is one row, and if the device
  -- is later used by a different account the row MOVES rather than duplicating
  -- (see save_push_subscription) — otherwise a shared laptop would keep
  -- pushing the previous user's notifications to the current one.
  endpoint      text not null unique,
  -- Web Push encryption material. Null for native tokens.
  p256dh        text,
  auth          text,
  -- Only for telling two rows apart in a "your devices" list later.
  user_agent    text,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

-- Readable/removable by their owner so a "notifications are on for this device"
-- check and a manual disable both work client-side. Writes go through the RPC
-- below, which is the only thing that may set user_id.
drop policy if exists push_subscriptions_select_own on public.push_subscriptions;
create policy push_subscriptions_select_own on public.push_subscriptions
  for select using (user_id = auth.uid());

drop policy if exists push_subscriptions_delete_own on public.push_subscriptions;
create policy push_subscriptions_delete_own on public.push_subscriptions
  for delete using (user_id = auth.uid());

-- 2. register / unregister ──────────────────────────────────────────────────
-- Upsert on endpoint. Re-running with the same endpoint is the normal case:
-- the client calls this on every launch so `last_seen_at` stays fresh and a
-- subscription that silently moved accounts is corrected.
create or replace function public.save_push_subscription(
  p_endpoint   text,
  p_p256dh     text default null,
  p_auth       text default null,
  p_platform   text default 'web',
  p_user_agent text default null
) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if p_endpoint is null or length(p_endpoint) = 0 then
    raise exception 'Missing push endpoint';
  end if;

  insert into public.push_subscriptions
    (user_id, platform, endpoint, p256dh, auth, user_agent)
  values
    (auth.uid(), coalesce(p_platform, 'web'), p_endpoint, p_p256dh, p_auth, p_user_agent)
  on conflict (endpoint) do update set
    user_id      = auth.uid(),
    platform     = coalesce(excluded.platform, 'web'),
    p256dh       = excluded.p256dh,
    auth         = excluded.auth,
    user_agent   = coalesce(excluded.user_agent, push_subscriptions.user_agent),
    last_seen_at = now();
end; $$;

-- Unsubscribing is done by endpoint, not id: the browser gives the client back
-- its endpoint, never our row id.
create or replace function public.delete_push_subscription(p_endpoint text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  delete from public.push_subscriptions
   where endpoint = p_endpoint and user_id = auth.uid();
end; $$;

grant execute on function public.save_push_subscription(text, text, text, text, text) to authenticated;
grant execute on function public.delete_push_subscription(text) to authenticated;

-- 3. fan-out trigger ────────────────────────────────────────────────────────
-- Every notification row is worth a push — that IS the feature request: the
-- in-app dot is invisible to someone who isn't in the app. Unlike the email
-- trigger (0018) there is no kind filter, because a push is cheap and silent
-- in a way an email is not.
--
-- Fired async through pg_net and wrapped in a swallow-everything block: the
-- notification row is the source of truth and must never fail to commit because
-- a push service was slow.
create or replace function public.notify_push() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare v_url text; v_key text;
begin
  begin
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
    if v_url is null or v_key is null then return new; end if;
    -- Skip the round trip entirely when the recipient has no devices registered,
    -- which is most users on day one.
    if not exists (select 1 from public.push_subscriptions s where s.user_id = new.user_id) then
      return new;
    end if;
    perform net.http_post(
      url := v_url || '/functions/v1/web-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_key
      ),
      body := jsonb_build_object('notificationId', new.id)
    );
  exception when others then
    null;
  end;
  return new;
end; $$;

drop trigger if exists trg_notify_push on public.notifications;
create trigger trg_notify_push after insert on public.notifications
  for each row execute function public.notify_push();

-- 4. dead-subscription cleanup ──────────────────────────────────────────────
-- The push service answers 404/410 for an endpoint that no longer exists (the
-- user cleared site data, or uninstalled the PWA). The Edge Function has no
-- session, so it calls this with the service role to drop the row instead of
-- retrying forever.
create or replace function public.prune_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from public.push_subscriptions where endpoint = p_endpoint;
$$;
revoke execute on function public.prune_push_subscription(text) from public, anon, authenticated;
