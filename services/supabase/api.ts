// Supabase implementation of HerebyApi. Mirrors the mock's behaviour but
// against the schema in supabase/migrations/0001_init.sql. Activated by
// EXPO_PUBLIC_DATA_SOURCE=supabase (see services/api.ts).
//
// Status: FRAMEWORK. Read paths and the order/post RPCs are wired; a few
// methods are marked TODO where they depend on Edge Functions (Stripe,
// nudges) or tables not yet exercised. Each TODO names exactly what's left.
import { supabase } from "./client";
import type { HerebyApi } from "../api";
import { shareMessage } from "../share";
import type {
  CancelReason,
  ChatThread,
  DiscoverFilter,
  Friend,
  FriendRequest,
  FriendState,
  Message,
  Notification,
  Order,
  Post,
  PublicNote,
  PublicNoteReplyTo,
  Rating,
  RatingEntry,
  UnreadCounts,
  User,
} from "../types";

// ── row → domain mappers ──────────────────────────────────────────────────
// Exactly the columns `rowToUser` reads, and only ever applied to your OWN row
// on `public.users` — since migration 0033 that is the only row the policy
// lets a session select. Other people's profiles come from the
// `public_profiles` view, which omits `email` and `center_lat`/`center_lng` at
// the schema level, so no call site can ask for them even by accident.
const USER_COLUMNS =
  "id,name,avatar_url,level,bio,edu_verified,interest_ids," +
  "rating_received,rating_received_count,rating_given,rating_given_count";

function rowToUser(r: any): User {
  return {
    id: r.id,
    name: r.name,
    avatarUrl: r.avatar_url ?? "",
    level: r.level ?? undefined,
    rating: Number(r.rating_received ?? 0),
    ratingCount: r.rating_received_count ?? 0,
    ratingGiven: Number(r.rating_given ?? 0),
    ratingGivenCount: r.rating_given_count ?? 0,
    bio: r.bio ?? undefined,
    eduVerified: !!r.edu_verified,
    interests: r.interest_ids ?? [],
  };
}

function rowToPost(r: any): Post {
  return {
    id: r.id,
    authorId: r.author_id,
    kind: r.kind,
    format: r.format,
    title: r.title,
    category: r.category,
    description: r.description ?? undefined,
    tags: r.tags ?? [],
    priceCentsPerHour: r.price_cents_per_hour ?? 0,
    priceMode: r.price_mode ?? undefined,
    budgetCents: r.budget_cents ?? 0,
    karmaPoints: r.karma_points ?? 0,
    tips: r.tips ?? undefined,
    paymentNote: r.payment_note ?? undefined,
    cancellationFeeCents: r.cancellation_fee_cents ?? 0,
    skillLevel: r.skill_level ?? undefined,
    skillMode: r.skill_mode ?? undefined,
    seats: r.seats,
    minToStart: r.min_to_start ?? 1,
    seatsTaken: r.seats_taken ?? 0,
    startAt: r.start_at,
    latestStartAt: r.latest_start_at ?? undefined,
    endAt: r.end_at,
    location: { lat: r.lat, lng: r.lng },
    locationName: r.location_name ?? undefined,
    badges: r.badges ?? [],
    commentsCount: r.comments_count ?? 0,
    postedAt: r.posted_at,
    coverImageUrl: r.cover_image_url ?? undefined,
    matchScore: r.match_score ?? undefined,
    orderNo: r.order_no ?? undefined,
    status: r.status ?? undefined,
    pendingRounds: r.pending_rounds ?? 0,
  };
}

// The orders_for_viewer() RPC already returns camelCase JSON matching `Order`,
// so order rows pass through unchanged.
const rowToOrder = (r: any): Order => r as Order;

function postToInsert(input: Omit<Post, "id" | "postedAt">) {
  return {
    author_id: input.authorId,
    kind: input.kind,
    format: input.format,
    title: input.title,
    category: input.category,
    description: input.description ?? null,
    tags: input.tags ?? [],
    price_cents_per_hour: input.priceCentsPerHour,
    price_mode: input.priceMode ?? null,
    budget_cents: input.budgetCents ?? 0,
    karma_points: input.karmaPoints ?? 0,
    tips: input.tips ?? [],
    payment_note: input.paymentNote ?? null,
    cancellation_fee_cents: input.cancellationFeeCents ?? 0,
    skill_level: input.skillLevel ?? null,
    skill_mode: input.skillMode ?? "any",
    seats: input.seats,
    min_to_start: input.minToStart ?? 1,
    start_at: input.startAt,
    latest_start_at: input.latestStartAt ?? null,
    end_at: input.endAt,
    lat: input.location.lat,
    lng: input.location.lng,
    location_name: input.locationName ?? null,
    badges: input.badges ?? [],
    cover_image_url: input.coverImageUrl ?? null,
  };
}

async function uid(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new Error("Not authenticated");
  return data.user.id;
}

export const supabaseApi: HerebyApi = {
  async getCurrentUser() {
    const id = await uid();
    const { data, error } = await supabase.from("users").select(USER_COLUMNS).eq("id", id).single();
    if (error) throw error;
    return rowToUser(data);
  },

  async listPosts(filter?: DiscoverFilter) {
    // Server-side ranking + seatsTaken via RPC (see list_posts_for_viewer in a
    // follow-up migration). Until that RPC exists, fall back to a table query.
    const { data, error } = await supabase.rpc("list_posts_for_viewer", {
      p_filter: filter ?? {},
    });
    if (error) throw error;
    return (data as any[]).map(rowToPost);
  },
  async getPost(id) {
    const { data, error } = await supabase
      .from("posts")
      .select("*, post_seats_taken(seats_taken)")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return rowToPost({ ...data, seats_taken: data.post_seats_taken?.seats_taken ?? 0 });
  },
  async getPublicActivity(id) {
    // 0025: a SECURITY DEFINER read granted to `anon`, because posts_read and
    // users_read both require an authenticated role.
    const { data, error } = await supabase.rpc("public_activity", { p_post_id: id });
    if (error) throw error;
    if (!data) return null;
    const payload = data as { post: any; author: any };
    return { post: rowToPost(payload.post), author: rowToUser(payload.author) };
  },
  async createPost(input) {
    const { data, error } = await supabase.from("posts").insert(postToInsert(input)).select().single();
    if (error) throw error;
    return rowToPost(data);
  },
  async updatePost(id, patch) {
    const row: Record<string, any> = {};
    if (patch.kind !== undefined) row.kind = patch.kind;
    if (patch.format !== undefined) row.format = patch.format;
    if (patch.title !== undefined) row.title = patch.title;
    if (patch.category !== undefined) row.category = patch.category;
    if (patch.description !== undefined) row.description = patch.description;
    if (patch.tags !== undefined) row.tags = patch.tags;
    if (patch.priceCentsPerHour !== undefined) row.price_cents_per_hour = patch.priceCentsPerHour;
    if (patch.priceMode !== undefined) row.price_mode = patch.priceMode;
    if (patch.budgetCents !== undefined) row.budget_cents = patch.budgetCents;
    if (patch.karmaPoints !== undefined) row.karma_points = patch.karmaPoints;
    if (patch.tips !== undefined) row.tips = patch.tips ?? [];
    if (patch.paymentNote !== undefined) row.payment_note = patch.paymentNote ?? null;
    if (patch.cancellationFeeCents !== undefined) row.cancellation_fee_cents = patch.cancellationFeeCents;
    if (patch.skillLevel !== undefined) row.skill_level = patch.skillLevel;
    if (patch.skillMode !== undefined) row.skill_mode = patch.skillMode;
    if (patch.seats !== undefined) row.seats = patch.seats;
    if (patch.minToStart !== undefined) row.min_to_start = patch.minToStart;
    if (patch.startAt !== undefined) row.start_at = patch.startAt;
    if (patch.latestStartAt !== undefined) row.latest_start_at = patch.latestStartAt ?? null;
    if (patch.endAt !== undefined) row.end_at = patch.endAt;
    if (patch.location !== undefined) {
      row.lat = patch.location.lat;
      row.lng = patch.location.lng;
    }
    if (patch.locationName !== undefined) row.location_name = patch.locationName;
    if (patch.coverImageUrl !== undefined) row.cover_image_url = patch.coverImageUrl;
    const { data, error } = await supabase.from("posts").update(row).eq("id", id).select().single();
    if (error) throw error;
    return rowToPost(data);
  },
  async getKarmaBalance() {
    const id = await uid();
    const { data, error } = await supabase.from("users").select("karma").eq("id", id).single();
    if (error) throw error;
    return data?.karma ?? 0;
  },
  async listMyPosts() {
    const id = await uid();
    const { data, error } = await supabase
      .from("posts")
      .select("*, post_seats_taken(seats_taken)")
      .eq("author_id", id)
      .order("posted_at", { ascending: false });
    if (error) throw error;
    return (data as any[]).map((d) =>
      rowToPost({ ...d, seats_taken: d.post_seats_taken?.seats_taken ?? 0 }),
    );
  },

  async listMyOrders() {
    const { data, error } = await supabase.rpc("orders_for_viewer");
    if (error) throw error;
    return (data as any[]).map(rowToOrder);
  },
  async getOrder(id) {
    const { data, error } = await supabase.rpc("orders_for_viewer");
    if (error) throw error;
    return (data as any[]).map(rowToOrder).find((o) => o.id === id) ?? null;
  },
  async createOrder({ post }) {
    const { data: orderId, error } = await supabase.rpc("place_order", { p_post_id: post.id });
    if (error) throw error;
    const created = await this.getOrder(orderId as string);
    if (!created) throw new Error("Order created but not retrievable");
    return created;
  },
  async acceptOrder(orderId) {
    // TODO(migration): accept_order(p_order_id) flips pending → upcoming and
    // enforces that only the post author may accept (RLS / auth.uid()).
    const { error } = await supabase.rpc("accept_order", { p_order_id: orderId });
    if (error) throw error;
    const o = await this.getOrder(orderId);
    if (!o) throw new Error("Order not found");
    return o;
  },
  async declineOrder(orderId) {
    // TODO(migration): decline_order(p_order_id) cancels a pending request and
    // frees the seat.
    const { error } = await supabase.rpc("decline_order", { p_order_id: orderId });
    if (error) throw error;
    const o = await this.getOrder(orderId);
    if (!o) throw new Error("Order not found");
    return o;
  },
  async startLocationCheckIn(orderId) {
    // 0023: sets the caller's party to `locating` while the device reads GPS.
    const { error } = await supabase.rpc("start_location_check_in", {
      p_order_id: orderId,
    });
    if (error) throw error;
    const o = await this.getOrder(orderId);
    if (!o) throw new Error("Order not found");
    return o;
  },
  async resolveLocationCheckIn(orderId, coord) {
    // 0023: the server does the haversine itself and either confirms the caller
    // or resets them to `pending`. We only hand over the raw fix — the distance
    // check must not be trusted to the client.
    const { error } = await supabase.rpc("resolve_location_check_in", {
      p_order_id: orderId,
      p_lat: coord?.lat ?? null,
      p_lng: coord?.lng ?? null,
    });
    if (error) throw error;
    const o = await this.getOrder(orderId);
    if (!o) throw new Error("Order not found");
    return o;
  },
  async manualCheckIn(orderId, targetUserId: string) {
    // 0023: lets a present member vouch for another roster member. The server
    // enforces that the caller has already checked themselves in.
    const { error } = await supabase.rpc("manual_check_in", {
      p_order_id: orderId,
      p_target_user_id: targetUserId,
    });
    if (error) throw error;
    const o = await this.getOrder(orderId);
    if (!o) throw new Error("Order not found");
    return o;
  },
  async cancelOrder(orderId, _by, _reason: CancelReason) {
    // The server derives the reason + cancellation-fee marking itself (a cancel
    // within 3h of start records post.cancellation_fee_cents against the taker),
    // so `by`/`reason` are ignored here — kept for the shared interface / mock.
    const { error } = await supabase.rpc("cancel_order", { p_order_id: orderId });
    if (error) throw error;
    const o = await this.getOrder(orderId);
    if (!o) throw new Error("Order not found");
    return o;
  },
  async cancelPost(postId) {
    // Author scraps the whole post: cascade-cancels every live order and emails
    // each participant. Free (no fee). Server enforces author-only via auth.uid().
    const { error } = await supabase.rpc("cancel_post", { p_post_id: postId });
    if (error) throw error;
  },
  async completeOrder(orderId) {
    const { error } = await supabase.rpc("complete_order", { p_order_id: orderId });
    if (error) throw error;
    const o = await this.getOrder(orderId);
    if (!o) throw new Error("Order not found");
    return o;
  },
  async sweepAutoComplete() {
    // No-op on the server data source — pg_cron runs finalize_overdue_orders().
    // Kept so the client's heartbeat calls are harmless after the switch.
    return [];
  },
  async openDispute({ orderId, reason, evidenceUrls }) {
    const { error } = await supabase.rpc("open_dispute", {
      p_order_id: orderId,
      p_reason: reason,
      p_evidence_urls: evidenceUrls ?? [],
    });
    if (error) throw error;
    const o = await this.getOrder(orderId);
    if (!o) throw new Error("Order not found");
    return o;
  },
  async rateOrder(orderId, rating: Omit<Rating, "createdAt" | "orderId">) {
    const { error } = await supabase.from("ratings").insert({
      order_id: orderId,
      from_user_id: rating.fromUserId,
      to_user_id: rating.toUserId,
      stars: rating.stars,
      comment: rating.comment ?? null,
    });
    if (error) throw error;
  },
  async pingCounterpart(orderId) {
    // TODO(Phase 2): Edge Function stamps last_nudge_* + sends APNs/FCM push.
    const { error } = await supabase.rpc("ping_counterpart", { p_order_id: orderId });
    if (error) throw error;
    const o = await this.getOrder(orderId);
    if (!o) throw new Error("Order not found");
    return o;
  },

  // ── chat ────────────────────────────────────────────────────────────────
  async listThreads() {
    const { data, error } = await supabase.rpc("threads_for_viewer");
    if (error) throw error;
    return data as ChatThread[];
  },
  async getThread(threadId) {
    const threads = await this.listThreads();
    return threads.find((t) => t.id === threadId) ?? null;
  },
  async openThreadWith({ withUserId }) {
    const { data, error } = await supabase.rpc("open_thread_with", { p_with: withUserId });
    if (error) throw error;
    const t = await this.getThread(data as string);
    if (!t) throw new Error("Thread not found");
    return t;
  },
  async openGroupThread(postId) {
    // get-or-create the post's single group room + add caller as a member.
    const { data, error } = await supabase.rpc("open_group_thread", { p_post: postId });
    if (error) throw error;
    const t = await this.getThread(data as string);
    if (!t) throw new Error("Group thread not found");
    return t;
  },
  async listMessages(threadId) {
    const { data, error } = await supabase
      .from("messages")
      .select("*")
      .eq("thread_id", threadId)
      .order("sent_at", { ascending: true });
    if (error) throw error;
    return (data as any[]).map((m) => ({
      id: m.id,
      threadId: m.thread_id,
      fromUserId: m.from_user_id,
      text: m.text ?? "",
      imageUrl: m.image_url ?? undefined,
      sentAt: m.sent_at,
    })) as Message[];
  },
  async sendMessage(threadId, text, imageUrl) {
    const trimmed = text.trim();
    if (!trimmed && !imageUrl) throw new Error("Empty message");
    const id = await uid();
    const { data, error } = await supabase
      .from("messages")
      .insert({
        thread_id: threadId,
        from_user_id: id,
        text: trimmed,
        image_url: imageUrl ?? null,
      })
      .select()
      .single();
    if (error) throw error;
    // Image-only messages show a camera glyph in the inbox preview.
    await supabase
      .from("threads")
      .update({
        last_message: trimmed || "📷 Photo",
        last_message_at: new Date().toISOString(),
      })
      .eq("id", threadId);
    return {
      id: data.id,
      threadId: data.thread_id,
      fromUserId: data.from_user_id,
      text: data.text ?? "",
      imageUrl: data.image_url ?? undefined,
      sentAt: data.sent_at,
    };
  },
  async uploadChatImage(localUri) {
    const id = await uid();
    // Fetch the picked file into a blob, then upload to the public bucket.
    const resp = await fetch(localUri);
    const blob = await resp.blob();
    const ext = (blob.type && blob.type.split("/")[1]) || "jpg";
    const path = `${id}/${Date.now()}.${ext}`;
    const { error } = await supabase.storage
      .from("chat-images")
      .upload(path, blob, { contentType: blob.type || "image/jpeg", upsert: false });
    if (error) throw error;
    const { data } = supabase.storage.from("chat-images").getPublicUrl(path);
    return data.publicUrl;
  },
  async markThreadRead(threadId) {
    const id = await uid();
    const { error } = await supabase
      .from("thread_reads")
      .upsert({ thread_id: threadId, user_id: id, last_read_at: new Date().toISOString() });
    if (error) throw error;
  },
  async deleteThread(threadId) {
    const id = await uid();
    const { error } = await supabase
      .from("thread_reads")
      .upsert({ thread_id: threadId, user_id: id, deleted: true });
    if (error) throw error;
  },

  async listPublicNotes(postId) {
    const { data, error } = await supabase
      .from("post_notes")
      // `public_profiles`, not `users`: this embed runs for every note author
      // on the thread, i.e. always other people. `*` is safe here precisely
      // because the view has no email/coordinate columns to return.
      .select("*, author:public_profiles!post_notes_author_id_fkey(*)")
      .eq("post_id", postId)
      .order("created_at", { ascending: true });
    if (error) throw error;
    const rows = (data ?? []) as any[];
    // Reconstruct each note's `replyTo` from the sibling it points at — avoids a
    // PostgREST self-join. Notes load oldest-first, and a reply always follows
    // its parent, so the parent is already in this same result set.
    const byId = new Map(rows.map((r) => [r.id, r]));
    return rows.map((r) => {
      const parent = r.reply_to_note_id ? byId.get(r.reply_to_note_id) : undefined;
      const replyTo: PublicNoteReplyTo | undefined = parent
        ? {
            noteId: parent.id,
            authorId: parent.author_id,
            authorName: parent.author?.name ?? "",
            excerpt: (parent.text ?? "").slice(0, 80),
          }
        : undefined;
      const note: PublicNote = {
        id: r.id,
        postId: r.post_id,
        author: rowToUser(r.author),
        text: r.text,
        sentAt: r.created_at,
        ...(replyTo ? { replyTo } : {}),
      };
      return note;
    });
  },
  async addPublicNote(postId, text, _author, replyTo) {
    // The author is derived from the authenticated session, so the client hint
    // (_author) is ignored here. The reply notification is fired server-side by
    // the trg_notify_note_reply trigger (migration 0011).
    const authorId = await uid();
    const { data, error } = await supabase
      .from("post_notes")
      .insert({
        post_id: postId,
        author_id: authorId,
        text,
        reply_to_note_id: replyTo?.noteId ?? null,
      })
      .select("*, author:public_profiles!post_notes_author_id_fkey(*)")
      .single();
    if (error) throw error;
    return {
      id: data.id,
      postId: data.post_id,
      author: rowToUser(data.author),
      text: data.text,
      sentAt: data.created_at,
      ...(replyTo ? { replyTo } : {}),
    };
  },

  // ── notifications ─────────────────────────────────────────────────────────
  async listNotifications() {
    const { data, error } = await supabase.rpc("notifications_for_viewer");
    if (error) throw error;
    return (data as Notification[]) ?? [];
  },
  async markNotificationRead(id) {
    const { error } = await supabase
      .from("notifications")
      .update({ read: true })
      .eq("id", id);
    if (error) throw error;
  },
  async markAllNotificationsRead() {
    const me = await uid();
    const { error } = await supabase
      .from("notifications")
      .update({ read: true })
      .eq("user_id", me)
      .eq("read", false);
    if (error) throw error;
  },
  async deleteNotification(id) {
    // RLS (notifications_read/…): a user can only delete their own rows. Add a
    // delete policy in the migration so this is permitted.
    const { error } = await supabase.from("notifications").delete().eq("id", id);
    if (error) throw error;
  },
  async clearReadNotifications() {
    const me = await uid();
    const { error } = await supabase
      .from("notifications")
      .delete()
      .eq("user_id", me)
      .eq("read", true);
    if (error) throw error;
  },
  async getUnreadCounts() {
    const { data, error } = await supabase.rpc("get_unread_counts");
    if (error) throw error;
    return data as UnreadCounts;
  },

  async getUser(id) {
    // Someone else's profile — must come from the view, not `users`.
    const { data, error } = await supabase
      .from("public_profiles")
      .select(USER_COLUMNS)
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToUser(data) : null;
  },
  async listRatings(userId, direction) {
    // ratings_for_user is SECURITY DEFINER and does the visibility check
    // itself — asking for someone else's `given` list raises there, not here.
    const { data, error } = await supabase.rpc("ratings_for_user", {
      p_user_id: userId,
      p_direction: direction,
    });
    if (error) throw error;
    // Already camelCase, and `user` is fn_user_json (the same shape rowToUser
    // produces), so this passes straight through like orders_for_viewer.
    return (data as any[]) as RatingEntry[];
  },

  // ── friends ──────────────────────────────────────────────────────────────
  // Every mutation is a SECURITY DEFINER RPC that re-checks eligibility, so
  // there is nothing to validate here — a thrown Postgres error IS the answer.
  async listFriends() {
    const { data, error } = await supabase.rpc("friends_for_viewer");
    if (error) throw error;
    // `user` is fn_user_json, already the shape rowToUser produces.
    return (data as any[]) as Friend[];
  },
  async listFriendRequests() {
    const { data, error } = await supabase.rpc("friend_requests_for_viewer");
    if (error) throw error;
    return (data as any[]) as FriendRequest[];
  },
  async getFriendState(userId) {
    const { data, error } = await supabase.rpc("friendship_state", { p_user_id: userId });
    if (error) throw error;
    return data as FriendState;
  },
  async sendFriendRequest(userId) {
    const { data, error } = await supabase.rpc("send_friend_request", { p_user_id: userId });
    if (error) throw error;
    return data as FriendState;
  },
  async acceptFriendRequest(userId) {
    const { data, error } = await supabase.rpc("accept_friend_request", { p_user_id: userId });
    if (error) throw error;
    return data as FriendState;
  },
  async declineFriendRequest(userId) {
    const { data, error } = await supabase.rpc("decline_friend_request", { p_user_id: userId });
    if (error) throw error;
    return data as FriendState;
  },
  async removeFriend(userId) {
    const { data, error } = await supabase.rpc("remove_friend", { p_user_id: userId });
    if (error) throw error;
    return data as FriendState;
  },
  async shareToFriends(postId, friendIds) {
    if (friendIds.length === 0) return 0;
    const me = await uid();
    const { data: post } = await supabase
      .from("posts")
      .select("author_id")
      .eq("id", postId)
      .maybeSingle();
    const body = shareMessage(postId, post?.author_id === me);
    // Sequential, not Promise.all: open_thread_with is a get-or-create, and
    // firing several at once for the same pair races on the unique(user_a,
    // user_b) constraint. A share list is a handful of people, not a mailing.
    let sent = 0;
    for (const friendId of friendIds) {
      try {
        const thread = await this.openThreadWith({ withUserId: friendId });
        await this.sendMessage(thread.id, body);
        sent++;
      } catch {
        // One blocked/removed friend shouldn't sink the whole send. The count
        // the caller reports is what actually landed.
      }
    }
    return sent;
  },

  // ── push subscriptions ───────────────────────────────────────────────────
  async savePushSubscription(sub) {
    const { error } = await supabase.rpc("save_push_subscription", {
      p_endpoint: sub.endpoint,
      p_p256dh: sub.p256dh,
      p_auth: sub.auth,
      p_platform: "web",
      p_user_agent: sub.userAgent ?? null,
    });
    if (error) throw error;
  },
  async deletePushSubscription(endpoint) {
    const { error } = await supabase.rpc("delete_push_subscription", {
      p_endpoint: endpoint,
    });
    if (error) throw error;
  },
};
