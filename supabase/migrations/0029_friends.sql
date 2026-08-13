-- 0029_friends.sql — a mutual friend graph, gated on having actually met.
--
-- WHY THIS EXISTS
-- Hereby's whole anti-spam posture is "you can only talk to people you have a
-- shared order with". That's right for cold contact but wrong for the people you
-- already spent an afternoon with: when you post your next game you want to tell
-- *them* first, and today the only way is to remember their name and dig the old
-- thread out of the inbox. Friends is that shortlist.
--
-- ELIGIBILITY (deliberately narrow)
-- You may ask someone to be friends only if there is a post you were BOTH
-- confirmed present at and which completed. That is exactly the population that
-- can rate each other, so the rule needs no separate explanation in the UI: if
-- you could rate them, you can friend them. It also means a no-show can never
-- turn into a contact, which is the whole point of the check-in flow.
--
-- SHAPE
--   friendships     — one row per PAIR, canonically ordered (lo < hi) so the
--                     relation is symmetric by construction and can't drift.
--   friend_requests — directional and pending-only. Accepting deletes the row
--                     and inserts the friendship; there is no `status` column
--                     because a settled request has nothing left to say.
--
-- Neither table is writable directly: RLS grants SELECT to the two people
-- involved and nothing else. Every mutation goes through a SECURITY DEFINER RPC
-- that re-checks eligibility, so a hand-rolled REST call can't manufacture a
-- friendship with a stranger.

-- ─────────────────────────────────────────────────────────────────────────
-- (a) Tables
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.friendships (
  user_lo    uuid not null references public.users(id) on delete cascade,
  user_hi    uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_lo, user_hi),
  -- Canonical ordering. Without this you can store (a,b) AND (b,a) and every
  -- lookup has to check both directions forever.
  constraint friendships_ordered check (user_lo < user_hi)
);
create index if not exists friendships_hi_idx on public.friendships (user_hi);

create table if not exists public.friend_requests (
  from_user_id uuid not null references public.users(id) on delete cascade,
  to_user_id   uuid not null references public.users(id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (from_user_id, to_user_id),
  constraint friend_requests_not_self check (from_user_id <> to_user_id)
);
create index if not exists friend_requests_to_idx on public.friend_requests (to_user_id);

alter table public.friendships enable row level security;
alter table public.friend_requests enable row level security;

drop policy if exists friendships_read on public.friendships;
create policy friendships_read on public.friendships for select
  using (user_lo = auth.uid() or user_hi = auth.uid());

drop policy if exists friend_requests_read on public.friend_requests;
create policy friend_requests_read on public.friend_requests for select
  using (from_user_id = auth.uid() or to_user_id = auth.uid());

-- No insert/update/delete policies on purpose: the RPCs below are SECURITY
-- DEFINER and are the only writers.

-- ─────────────────────────────────────────────────────────────────────────
-- (b) Eligibility — "did we actually show up to the same thing?"
-- ─────────────────────────────────────────────────────────────────────────

-- A group activity is stored as one order row per joiner, so presence has to be
-- asked per-post rather than per-order: the two joiners in a 6-person game have
-- no order in common, only a post.
create or replace function public.fn_present_on_post(p_post_id uuid, p_user_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.orders o
    where o.post_id = p_post_id
      and o.status = 'completed'
      and ((o.provider_id = p_user_id and public.fn_party_present(o.checkin_provider))
        or (o.customer_id = p_user_id and public.fn_party_present(o.checkin_customer)))
  );
$$;

-- The most recent activity both of them turned up for, or null if they've never
-- met. One function answers two questions: "may I ask this person?" (not null)
-- and "which activity do I cite in the ask?" (the id itself) — the friend
-- request notification needs a post_id anyway, since notifications.post_id is
-- NOT NULL, and "from Baseball Game" is better context than a bare name.
create or replace function public.fn_shared_post(p_a uuid, p_b uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select o.post_id
  from public.orders o
  where (o.provider_id = p_a or o.customer_id = p_a)
    and o.status = 'completed'
    and public.fn_present_on_post(o.post_id, p_a)
    and public.fn_present_on_post(o.post_id, p_b)
  order by o.end_at desc
  limit 1;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- (c) State machine, as one value the client can switch on
-- ─────────────────────────────────────────────────────────────────────────
-- self      — that's you
-- friends   — settled
-- outgoing  — you asked, waiting on them
-- incoming  — they asked, your move
-- eligible  — you've met; the Add button is live
-- locked    — you haven't met; the button explains why it's off
create or replace function public.friendship_state(p_user_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when auth.uid() is null or p_user_id is null then 'locked'
    when p_user_id = auth.uid() then 'self'
    when exists (select 1 from public.friendships f
                 where f.user_lo = least(auth.uid(), p_user_id)
                   and f.user_hi = greatest(auth.uid(), p_user_id)) then 'friends'
    when exists (select 1 from public.friend_requests r
                 where r.from_user_id = auth.uid() and r.to_user_id = p_user_id) then 'outgoing'
    when exists (select 1 from public.friend_requests r
                 where r.from_user_id = p_user_id and r.to_user_id = auth.uid()) then 'incoming'
    when public.fn_shared_post(auth.uid(), p_user_id) is not null then 'eligible'
    else 'locked'
  end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- (d) Mutations
-- ─────────────────────────────────────────────────────────────────────────

-- Defined before send_friend_request because that one calls this when the ask
-- crosses an existing ask in flight.
create or replace function public.accept_friend_request(p_user_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid(); v_post uuid; v_hit int;
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  delete from public.friend_requests
   where from_user_id = p_user_id and to_user_id = v_me;
  get diagnostics v_hit = row_count;
  if v_hit = 0 then raise exception 'That friend request is no longer pending'; end if;

  insert into public.friendships (user_lo, user_hi)
  values (least(v_me, p_user_id), greatest(v_me, p_user_id))
  on conflict do nothing;

  v_post := public.fn_shared_post(v_me, p_user_id);
  if v_post is not null then
    insert into public.notifications (user_id, kind, actor_id, post_id, excerpt)
    values (p_user_id, 'friend_accepted', v_me, v_post,
            'You can message each other any time now');
  end if;
  return public.friendship_state(p_user_id);
end; $$;

create or replace function public.send_friend_request(p_user_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid(); v_post uuid;
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  if p_user_id is null or p_user_id = v_me then
    raise exception 'You cannot add yourself';
  end if;
  -- Idempotent: tapping twice is a no-op, not an error.
  if exists (select 1 from public.friendships f
             where f.user_lo = least(v_me, p_user_id)
               and f.user_hi = greatest(v_me, p_user_id)) then
    return 'friends';
  end if;

  v_post := public.fn_shared_post(v_me, p_user_id);
  if v_post is null then
    raise exception 'You can only add people you have shown up with';
  end if;

  -- They already asked us. Treating this tap as the accept saves a pointless
  -- round trip and prevents two pending rows aimed at each other.
  if exists (select 1 from public.friend_requests r
             where r.from_user_id = p_user_id and r.to_user_id = v_me) then
    return public.accept_friend_request(p_user_id);
  end if;

  insert into public.friend_requests (from_user_id, to_user_id)
  values (v_me, p_user_id)
  on conflict do nothing;

  insert into public.notifications (user_id, kind, actor_id, post_id, excerpt)
  values (p_user_id, 'friend_request', v_me, v_post,
          'Tap to accept and stay in touch');
  return 'outgoing';
end; $$;

-- Declining is silent by design — no notification. Being turned down is not
-- something anyone needs pushed to their phone.
create or replace function public.decline_friend_request(p_user_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  delete from public.friend_requests
   where (from_user_id = p_user_id and to_user_id = v_me)
      or (from_user_id = v_me and to_user_id = p_user_id);  -- also cancels your own ask
  return public.friendship_state(p_user_id);
end; $$;

create or replace function public.remove_friend(p_user_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  delete from public.friendships
   where user_lo = least(v_me, p_user_id) and user_hi = greatest(v_me, p_user_id);
  -- The existing chat thread is left alone: removing a friend shouldn't delete
  -- conversation history, and they can still reach each other via a shared order.
  return public.friendship_state(p_user_id);
end; $$;

-- ─────────────────────────────────────────────────────────────────────────
-- (e) Reads
-- ─────────────────────────────────────────────────────────────────────────
-- `threadId` is included so the friend list can jump straight into an existing
-- conversation instead of round-tripping through open_thread_with first.
create or replace function public.friends_for_viewer()
returns setof jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'user', public.fn_user_json(u.*),
    'since', f.created_at,
    'threadId', t.id
  )
  from public.friendships f
  join public.users u
    on u.id = case when f.user_lo = auth.uid() then f.user_hi else f.user_lo end
  left join public.threads t
    on t.is_group = false
   and t.user_a = least(auth.uid(), u.id)
   and t.user_b = greatest(auth.uid(), u.id)
  where auth.uid() in (f.user_lo, f.user_hi)
  order by u.name;
$$;

-- Incoming asks only. Your own outgoing asks are not a list anyone needs to
-- manage — they show as "Requested" on that person's profile and that's enough.
create or replace function public.friend_requests_for_viewer()
returns setof jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'user', public.fn_user_json(u.*),
    'createdAt', r.created_at,
    'postTitle', coalesce(p.title, '')
  )
  from public.friend_requests r
  join public.users u on u.id = r.from_user_id
  left join public.posts p on p.id = public.fn_shared_post(r.from_user_id, auth.uid())
  where r.to_user_id = auth.uid()
  order by r.created_at desc;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- (f) Mark friend threads in the inbox
-- ─────────────────────────────────────────────────────────────────────────
-- create-or-replace of 0017. Only change: the 1-on-1 branch gains `isFriend`.
-- Group rooms don't get one — a room is not a person.
create or replace function public.threads_for_viewer()
returns setof jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', t.id,
    'counterpart', public.fn_user_json(cu.*),
    'lastMessage', t.last_message,
    'lastMessageAt', t.last_message_at,
    'isGroup', false,
    'isFriend', exists (
      select 1 from public.friendships f
      where f.user_lo = least(auth.uid(), cu.id)
        and f.user_hi = greatest(auth.uid(), cu.id)
    ),
    'unread', (
      select count(*) from public.messages m
      where m.thread_id = t.id
        and m.from_user_id <> auth.uid()
        and m.sent_at > coalesce(tr.last_read_at, 'epoch'::timestamptz)
    ),
    'linkedOrderIds', coalesce((
      select array_agg(o.id) from public.orders o
      where (o.provider_id = t.user_a and o.customer_id = t.user_b)
         or (o.provider_id = t.user_b and o.customer_id = t.user_a)
    ), '{}')
  )
  from public.threads t
  join public.users cu on cu.id = case when t.user_a = auth.uid() then t.user_b else t.user_a end
  left join public.thread_reads tr on tr.thread_id = t.id and tr.user_id = auth.uid()
  where t.is_group = false
    and (t.user_a = auth.uid() or t.user_b = auth.uid())
    and coalesce(tr.deleted, false) = false

  union all

  select jsonb_build_object(
    'id', t.id,
    'counterpart', public.fn_user_json(host.*),
    'lastMessage', t.last_message,
    'lastMessageAt', t.last_message_at,
    'isGroup', true,
    'title', coalesce(t.title, 'Group activity'),
    'members', coalesce((
      select jsonb_agg(public.fn_user_json(mu.*) order by
               case when mu.id = t.user_a then 0 else 1 end, gm.joined_at)
      from public.group_thread_members gm
      join public.users mu on mu.id = gm.user_id
      where gm.thread_id = t.id and gm.user_id <> auth.uid()
    ), '[]'::jsonb),
    'unread', (
      select count(*) from public.messages m
      where m.thread_id = t.id
        and m.from_user_id <> auth.uid()
        and m.sent_at > coalesce(tr.last_read_at, 'epoch'::timestamptz)
    ),
    'linkedOrderIds', coalesce((
      select array_agg(o.id) from public.orders o
      where o.post_id = t.post_id
        and (o.customer_id = auth.uid() or o.provider_id = auth.uid())
        and o.status <> 'cancelled'
    ), '{}')
  )
  from public.threads t
  join public.group_thread_members gm0 on gm0.thread_id = t.id and gm0.user_id = auth.uid()
  join public.users host on host.id = t.user_a
  left join public.thread_reads tr on tr.thread_id = t.id and tr.user_id = auth.uid()
  where t.is_group = true
    and coalesce(tr.deleted, false) = false

  order by 1;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- (g) Friends may DM without a shared order
-- ─────────────────────────────────────────────────────────────────────────
-- create-or-replace of 0002. That version created a thread with anyone, leaving
-- the "chat unlocks with an order" rule enforced only in the client — which is
-- to say, not enforced. Now the rule lives here: you need a shared non-cancelled
-- order OR a friendship. Friends are the deliberate new door.
create or replace function public.open_thread_with(p_with uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare a uuid; b uuid; tid uuid; v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  if p_with = v_me then raise exception 'Cannot open a thread with yourself'; end if;

  if not exists (
        select 1 from public.friendships f
        where f.user_lo = least(v_me, p_with) and f.user_hi = greatest(v_me, p_with))
     and not exists (
        select 1 from public.orders o
        where o.status <> 'cancelled'
          and ((o.provider_id = v_me and o.customer_id = p_with)
            or (o.provider_id = p_with and o.customer_id = v_me)))
  then
    raise exception 'Chat unlocks once you have joined something together';
  end if;

  a := least(v_me, p_with); b := greatest(v_me, p_with);
  select id into tid from public.threads where user_a = a and user_b = b and is_group = false;
  if tid is null then
    insert into public.threads (user_a, user_b) values (a, b) returning id into tid;
  end if;
  update public.thread_reads set deleted = false where thread_id = tid and user_id = v_me;
  return tid;
end; $$;
