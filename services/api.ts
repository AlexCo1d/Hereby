// Single import point for data access. EXPO_PUBLIC_DATA_SOURCE selects the
// in-memory development backend or the production Supabase implementation.
import { mockApi } from "./mock";
import type {
  CancelReason,
  ChatThread,
  DiscoverFilter,
  Friend,
  FriendRequest,
  FriendState,
  LatLng,
  Message,
  Notification,
  Order,
  Post,
  PublicNote,
  PublicNoteReplyTo,
  Rating,
  RatingDirection,
  RatingEntry,
  UnreadCounts,
  User,
} from "./types";

export type HerebyApi = {
  // session
  getCurrentUser(): Promise<User>;

  // discover
  listPosts(filter?: DiscoverFilter): Promise<Post[]>;
  getPost(id: string): Promise<Post | null>;
  /** A post + its author, readable WITHOUT a session — this backs the
   *  shared-link landing page. Because it needs no auth it deliberately serves
   *  exactly one post by id (never a list) and only the author's public profile
   *  fields, so an anonymous caller can't enumerate the board. See 0025. */
  getPublicActivity(id: string): Promise<{ post: Post; author: User } | null>;
  createPost(input: Omit<Post, "id" | "postedAt">): Promise<Post>;
  /** Edit a post the signed-in user authored. Only mutable content fields are
   *  accepted (not id/authorId/postedAt/seatsTaken). Backend must reject if
   *  the caller isn't the author. */
  updatePost(
    id: string,
    patch: Partial<
      Pick<
        Post,
        | "kind"
        | "format"
        | "title"
        | "category"
        | "description"
        | "tags"
        | "priceCentsPerHour"
        | "priceMode"
        | "budgetCents"
        | "karmaPoints"
        | "tips"
        | "paymentNote"
        | "cancellationFeeCents"
        | "skillLevel"
        | "skillMode"
        | "seats"
        | "minToStart"
        | "startAt"
        | "latestStartAt"
        | "endAt"
        | "location"
        | "locationName"
        | "coverImageUrl"
      >
    >,
  ): Promise<Post>;

  /** The signed-in user's Karma Point balance. Spent one at a time on
   *  Partnering posts and earned back by turning up and helping. Read
   *  separately from the profile because it moves without the user editing
   *  anything — a cached copy in the auth store would go stale the moment
   *  someone else's order completes. */
  getKarmaBalance(): Promise<number>;

  // posts I authored ("My Post" tab). Each carries `seatsTaken` so the UI can
  // show "Waiting" (0 joined) vs "N joined". Auto-matching (Phase 4) will fill
  // these without the author doing anything.
  listMyPosts(): Promise<Post[]>;

  // orders ("My" tab)
  listMyOrders(): Promise<Order[]>;
  getOrder(id: string): Promise<Order | null>;
  /** Place an order on a post — used by the "I'll take that! / I can help /
   *  I'm in" buttons. Creates a PENDING request the post author must accept. */
  createOrder(input: { post: Post; takerUser: User }): Promise<Order>;
  /** Post author accepts a pending request → order becomes "upcoming". */
  acceptOrder(orderId: string): Promise<Order>;
  /** Decline a pending request (author rejects, or taker withdraws) →
   *  order is cancelled and the seat is freed. */
  declineOrder(orderId: string): Promise<Order>;
  /** Begin the viewer's own location check-in: flips their side to the
   *  transient `locating` state while the device queries GPS in the
   *  background. Pair with `resolveLocationCheckIn`. */
  startLocationCheckIn(orderId: string): Promise<Order>;
  /** Hand the device's GPS fix to the server, which decides. Inside
   *  `CHECK_IN_RADIUS_METERS` of the venue the viewer's side becomes
   *  `confirmed` (and manual check-in unlocks); outside it — or with a `null`
   *  coord, meaning the device couldn't get a fix at all — the side is put back
   *  to `pending` so the button is tappable again. Never throws for "too far":
   *  inspect the returned order to see which happened. The distance is measured
   *  server-side so a patched client can't simply claim it arrived. */
  resolveLocationCheckIn(orderId: string, coord: LatLng | null): Promise<Order>;
  /** After the viewer is present, vouch for another roster member (the
   *  counterpart or a group participant) who hasn't checked in yet. */
  manualCheckIn(orderId: string, targetUserId: string): Promise<Order>;
  /** Cancel an order before it starts (respects the 12-h policy at UI layer).
   *  Server marks a cancellation fee against the taker if within 3h of start. */
  cancelOrder(orderId: string, by: string, reason: CancelReason): Promise<Order>;
  /** Author scraps their whole post: cascade-cancels every live order (free,
   *  full refund) and notifies each participant the activity was cancelled. */
  cancelPost(postId: string): Promise<void>;
  /** Manually mark an order completed (used when "Done" is tapped after the end time). */
  completeOrder(orderId: string): Promise<Order>;
  /** Auto-finalize any order whose `endAt + 30min` has passed and which is
   *  still in upcoming/checking_in/in_progress. Returns the list of orders
   *  that were transitioned this run. Production replaces this with a server
   *  cron; in MVP we call it on app launch + My-tab focus + order screen
   *  open so the state stays fresh without a backend. */
  sweepAutoComplete(): Promise<Order[]>;
  /** Spec 0.6 — file a no-show appeal inside the 24h window. Server checks
   *  the window again on receive (don't trust client clock); rejects with
   *  a clear error after the window has closed. `evidenceUrls` is whatever
   *  the caller already uploaded to Supabase Storage (private bucket, RLS
   *  limits read to the two participants + moderators). MVP can pass []. */
  openDispute(input: {
    orderId: string;
    reason: string;
    evidenceUrls?: string[];
  }): Promise<Order>;
  rateOrder(orderId: string, rating: Omit<Rating, "createdAt" | "orderId">): Promise<void>;

  // chat — gated by orders (spec 0.9). Backend enforces; client only sees
  // threads it is allowed to see and can't open a thread it hasn't unlocked.
  listThreads(): Promise<ChatThread[]>;
  getThread(threadId: string): Promise<ChatThread | null>;
  listMessages(threadId: string): Promise<Message[]>;
  /** Open (or fetch existing) a 1:1 thread with another user, anchored to a
   *  post. Spec 0.9: for one_on_one posts the viewer must already have an
   *  order — otherwise this throws "place an order first". For activity /
   *  event posts, contacting the host pre-order IS allowed (asking about a
   *  public event isn't cold-DMing a stranger), so the thread opens. */
  openThreadWith(input: { withUserId: string; postId?: string }): Promise<ChatThread>;
  /** Open (or fetch existing) the single GROUP chat room for a group
   *  activity/event post. Every participant (host + all joiners) shares one
   *  room keyed by the post. Idempotent: creating twice returns the same room
   *  and adds the caller as a member. The caller must be the host or hold a
   *  non-cancelled order on the post. */
  openGroupThread(postId: string): Promise<ChatThread>;
  /** Persist a message. Backend re-checks thread access before writing.
   *  `imageUrl` (already uploaded via `uploadChatImage`) attaches a photo;
   *  `text` may be empty for an image-only message. */
  sendMessage(threadId: string, text: string, imageUrl?: string): Promise<Message>;
  /** Upload a picked image (local uri) for a chat message and return a URL the
   *  recipient can load. Mock returns the uri as-is; supabase uploads it to the
   *  `chat-images` Storage bucket and returns the public URL. */
  uploadChatImage(localUri: string): Promise<string>;
  /** Mark a thread's unread count to 0 (swipe action on the chat list). */
  markThreadRead(threadId: string): Promise<void>;
  /** Soft-delete a thread from the viewer's inbox (swipe action). The
   *  underlying messages persist server-side; this just hides it for the
   *  viewer, and it reappears if a new message / order arrives. */
  deleteThread(threadId: string): Promise<void>;

  /** "I'm here, where are you?" nudge. The receiver gets a push (Phase 2);
   *  in MVP they see an in-app banner next time they open the order. The
   *  server throttles to ≤ 1 ping per 5 min per order — the client should
   *  surface a polite "Already pinged recently" if a 429 comes back. */
  pingCounterpart(orderId: string): Promise<Order>;

  // public note — per-post OPEN Q&A (spec: replaces DMs on Discover so nobody
  // can cold-message the author). Anyone may read/append; saved with the post.
  /** All public-note messages for a post, oldest-first. */
  listPublicNotes(postId: string): Promise<PublicNote[]>;
  /** Append a message to a post's public note. Anyone signed in may post.
   *  `author` is the current viewer (from the auth store) so the note carries
   *  their real name/avatar; the supabase backend derives it from the session
   *  and ignores this hint. `replyTo` quotes an earlier note (long-press →
   *  reply); the quoted note's author then receives a `public_note_reply`
   *  notification. */
  addPublicNote(
    postId: string,
    text: string,
    author?: User,
    replyTo?: PublicNoteReplyTo,
  ): Promise<PublicNote>;

  // notifications — in-app inbox (currently public-note replies). Cross-user,
  // so the supabase backend fills these via a trigger; mock seeds a demo one.
  /** The viewer's notifications, newest-first. */
  listNotifications(): Promise<Notification[]>;
  /** Mark a single notification read (tapped through to its target). */
  markNotificationRead(id: string): Promise<void>;
  /** Mark every notification read (e.g. a "mark all" affordance). */
  markAllNotificationsRead(): Promise<void>;
  /** Remove a single notification from the viewer's inbox (swipe-to-delete). */
  deleteNotification(id: string): Promise<void>;
  /** One-tap declutter: remove every already-read notification for the viewer. */
  clearReadNotifications(): Promise<void>;
  /** Unread counts for the Message tab dot + the Chat/Notification sub-tab
   *  dots. Cheap enough to poll. */
  getUnreadCounts(): Promise<UnreadCounts>;

  // user lookup
  getUser(id: string): Promise<User | null>;
  /** The individual reviews behind a profile's two rating tiles.
   *
   *  `received` is public — a reputation nobody can inspect isn't a
   *  reputation. `given` is self-only and the SERVER enforces it (asking for
   *  someone else's given list throws), so this is not a UI-only rule. */
  listRatings(userId: string, direction: RatingDirection): Promise<RatingEntry[]>;

  // friends
  /** People you've completed an activity with and both confirmed check-in for.
   *  Sorted by name — this is an address book, not a feed. */
  listFriends(): Promise<Friend[]>;
  /** Incoming asks only. Outgoing ones show as "Requested" on that person's
   *  profile, which is all the tracking they warrant. */
  listFriendRequests(): Promise<FriendRequest[]>;
  /** Where the viewer stands with one person, for the profile button. */
  getFriendState(userId: string): Promise<FriendState>;
  /** Throws when you haven't actually shown up together. Returns the new state,
   *  which is `friends` (not `outgoing`) when their ask was already in flight. */
  sendFriendRequest(userId: string): Promise<FriendState>;
  acceptFriendRequest(userId: string): Promise<FriendState>;
  /** Also cancels your own outgoing ask. Silent — no notification either way. */
  declineFriendRequest(userId: string): Promise<FriendState>;
  removeFriend(userId: string): Promise<FriendState>;
  /** Drop a post's share blurb into each friend's 1-on-1 chat. Returns how many
   *  actually went out. */
  shareToFriends(postId: string, friendIds: string[]): Promise<number>;

  // push subscriptions
  /** Register this browser/device for OS-level notifications. Upserts on
   *  `endpoint`, so calling it on every launch is both safe and expected —
   *  push endpoints rotate, and a shared laptop can change hands. */
  savePushSubscription(sub: {
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent?: string;
  }): Promise<void>;
  /** Stop delivering to one device. Keyed by endpoint because that's the only
   *  handle the browser hands back to the client. */
  deletePushSubscription(endpoint: string): Promise<void>;
};

// Data-source switch. Default is the in-memory mock. Set
// EXPO_PUBLIC_DATA_SOURCE=supabase (and the SUPABASE_URL / ANON_KEY env vars)
// to run against the real backend defined in supabase/migrations.
//
// The supabase module is `require`d lazily so its createClient() call only
// evaluates when actually selected — in mock mode (the default) the supabase
// client is never instantiated, so missing env vars can't break the app.
function pickApi(): HerebyApi {
  if (process.env.EXPO_PUBLIC_DATA_SOURCE === "supabase") {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require("./supabase/api").supabaseApi as HerebyApi;
  }
  return mockApi;
}

export const api: HerebyApi = pickApi();
