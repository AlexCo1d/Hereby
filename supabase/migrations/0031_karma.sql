-- 0031 — Karma Points.
--
-- "Partnering" posts (the neighbourly-help mode) no longer carry a dollar
-- figure at all; they cost the author Karma to publish and pay that Karma to
-- whoever actually turns up. Cash never touches the platform, so this is the
-- only balance Hereby has any business tracking.
--
-- The two money-bearing modes (Offering / Looking for) are untouched: they keep
-- price_cents_per_hour / budget_cents and simply gain a free-text payment_note
-- ("Venmo after the session") that the client renders next to a $0-fee
-- disclaimer.
--
-- Known gap, deliberate: cancelling or expiring a karma post does NOT refund
-- the author. Matches the mock adapter; revisit if it turns out to bite.

-- 1. Columns ----------------------------------------------------------------
alter table public.users
  add column if not exists karma integer not null default 10;

alter table public.posts
  add column if not exists karma_points integer not null default 0,
  add column if not exists tips         text[]  not null default '{}',
  add column if not exists payment_note text;

-- Backfill: every existing partner post becomes a 1-point karma post.
update public.posts
   set price_mode = 'karma',
       karma_points = greatest(karma_points, 1),
       price_cents_per_hour = 0
 where kind = 'partner'
   and (price_mode is distinct from 'karma');

-- 2. Ledger — one row per credit, so replays can't mint points --------------
create table if not exists public.karma_ledger (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null unique references public.orders(id) on delete cascade,
  user_id    uuid not null references public.users(id) on delete cascade,
  points     integer not null,
  created_at timestamptz not null default now()
);
create index if not exists karma_ledger_user_idx on public.karma_ledger (user_id, created_at desc);

alter table public.karma_ledger enable row level security;

-- Read-only to its owner; only the security-definer trigger below writes.
drop policy if exists karma_ledger_read on public.karma_ledger;
create policy karma_ledger_read on public.karma_ledger for select
  using (user_id = auth.uid());

-- 3. Charge the author at publish time --------------------------------------
-- Charging on publish (rather than on completion) is what makes the balance a
-- real constraint — you can't flood the radar with asks you never intend to
-- honour.
create or replace function public.fn_charge_karma_on_post()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_balance integer;
begin
  if new.price_mode is distinct from 'karma' or coalesce(new.karma_points, 0) <= 0 then
    return new;
  end if;
  select karma into v_balance from public.users where id = new.author_id for update;
  if coalesce(v_balance, 0) < new.karma_points then
    raise exception 'Not enough Karma — this post costs % and you have %.',
      new.karma_points, coalesce(v_balance, 0);
  end if;
  update public.users set karma = karma - new.karma_points where id = new.author_id;
  return new;
end; $$;

drop trigger if exists trg_charge_karma_on_post on public.posts;
create trigger trg_charge_karma_on_post
  before insert on public.posts
  for each row execute function public.fn_charge_karma_on_post();

-- 4. Pay the helper when the order completes --------------------------------
-- A trigger rather than an edit to complete_order(), because three separate
-- paths land an order in 'completed' (manual complete, the overdue sweeper,
-- and group finalization) and they should all pay out identically.
create or replace function public.fn_release_karma_on_complete()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_author uuid; v_points integer; v_mode text; v_helper uuid;
begin
  if new.status <> 'completed' or old.status = 'completed' then
    return new;
  end if;
  select author_id, karma_points, price_mode
    into v_author, v_points, v_mode
    from public.posts where id = new.post_id;
  if v_mode is distinct from 'karma' or coalesce(v_points, 0) <= 0 then
    return new;
  end if;
  v_helper := case when new.provider_id = v_author then new.customer_id else new.provider_id end;
  if v_helper is null or v_helper = v_author then
    return new;
  end if;
  insert into public.karma_ledger (order_id, user_id, points)
    values (new.id, v_helper, v_points)
    on conflict (order_id) do nothing;
  if found then
    update public.users set karma = karma + v_points where id = v_helper;
  end if;
  return new;
end; $$;

drop trigger if exists trg_release_karma_on_complete on public.orders;
create trigger trg_release_karma_on_complete
  after update of status on public.orders
  for each row execute function public.fn_release_karma_on_complete();
