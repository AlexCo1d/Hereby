// web-push — turns a `notifications` row into an OS-level push notification.
//
// Fired best-effort by the trg_notify_push trigger (migration 0030) via pg_net,
// with body { notificationId }. It reads the notification, renders the same two
// lines the in-app row shows (name + predicate on top, post title + excerpt
// below), and fans it out to every push subscription the recipient has
// registered.
//
// Transport is the Web Push protocol, so this reaches:
//   • desktop Chrome / Edge / Firefox and Android Chrome — from an ordinary tab
//   • iOS / iPadOS 16.4+ — ONLY once the site is on the Home Screen. Apple does
//     not expose PushManager in a plain Safari tab, and every iOS browser is
//     WebKit underneath, so Chrome-on-iPhone has the same limit.
// Native APNs/FCM would slot in here as a second branch on `platform`; the
// subscription table is already shaped for it.
//
// Like the email function, this is intentionally forgiving: any missing config
// or lookup miss returns 200 with a "skipped" note. The in-app notification is
// the source of truth and must never be held up by a push service.
//
// Deploy separately from the web bundle:
//   npx supabase functions deploy web-push
// Required secrets (npx supabase secrets set ...):
//   • SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (auto-injected in the platform)
//   • VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY — from `npx web-push generate-vapid-keys`
//   • VAPID_SUBJECT (optional) — MUST be exactly "mailto:you@domain" or
//     "https://host". Apple's push service rejects anything else with a 403
//     BadJwtToken, which is the usual reason Chrome works and iPhone doesn't.
//   • APP_BASE_URL (optional) — origin used to build the click-through link

import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const APP_BASE_URL = Deno.env.get("APP_BASE_URL") ?? "https://herebyhub.com";
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY");
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY");
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") ?? "mailto:notify@hereby.app";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** The short phrase that follows the actor's name. Kept byte-identical to
 *  components/message/NotificationList.tsx#describeKind — a push that words
 *  things differently from the row it links to reads as two separate events. */
function predicate(kind: string): string {
  switch (kind) {
    case "order_request": return "wants to join your post";
    case "order_accepted": return "accepted your request";
    case "group_full": return "— your activity is full";
    case "start_decision": return "— time to confirm your activity";
    case "checkin_open": return "— check-in is open";
    case "nudge": return "is at the venue waiting for you";
    case "rating_received": return "rated you for your activity";
    case "friend_request": return "wants to be friends";
    case "friend_accepted": return "accepted your friend request";
    case "order_cancelled": return "cancelled their spot";
    case "post_cancelled": return "cancelled the activity";
    case "public_note_reply": return "replied to your note";
    default: return "left a note on your post";
  }
}

const ORDER_KINDS = new Set([
  "order_request",
  "order_accepted",
  "checkin_open",
  "order_cancelled",
  "nudge",
]);

/** Where a tap should land. Mirrors stores/unread.ts and NotificationList. */
function hrefFor(n: {
  kind: string;
  user_id: string;
  actor_id: string | null;
  post_id: string | null;
  order_id: string | null;
  note_id: string | null;
}): string {
  if (n.kind === "rating_received") return `/ratings/${n.user_id}?direction=received`;
  if (n.kind === "friend_request") return "/chat?tab=friends";
  if (n.kind === "friend_accepted") return `/user/${n.actor_id}`;
  if (ORDER_KINDS.has(n.kind) && n.order_id) return `/order/${n.order_id}`;
  if (n.note_id) return `/provider/${n.post_id}?note=${n.note_id}`;
  return `/provider/${n.post_id}`;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let payload: { notificationId?: string };
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const { notificationId } = payload;
  if (!notificationId) return json({ skipped: "no notificationId" });

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ skipped: "missing service config" });
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return json({ skipped: "missing VAPID keys" });

  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

  const admin = createClient(url, serviceKey);

  const { data: n, error: nErr } = await admin
    .from("notifications")
    .select("id, user_id, kind, actor_id, post_id, order_id, note_id, excerpt")
    .eq("id", notificationId)
    .maybeSingle();
  if (nErr || !n) return json({ skipped: "notification not found" });

  const { data: subs } = await admin
    .from("push_subscriptions")
    .select("endpoint, p256dh, auth, platform")
    .eq("user_id", n.user_id);
  if (!subs || subs.length === 0) return json({ skipped: "no subscriptions" });

  // Two extra reads only once we know there's somewhere to send it.
  const [{ data: actor }, { data: post }] = await Promise.all([
    n.actor_id
      ? admin.from("users").select("name").eq("id", n.actor_id).maybeSingle()
      : Promise.resolve({ data: null }),
    n.post_id
      ? admin.from("posts").select("title").eq("id", n.post_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const who = actor?.name ?? "Someone";
  const title = `${who} ${predicate(n.kind)}`;
  // `post.title` is null for a post that's since been deleted — a body reading
  // "undefined · …" is worse than just the excerpt.
  const body = post?.title ? `${post.title} · ${n.excerpt ?? ""}`.trim() : (n.excerpt ?? "");
  const notification = {
    title,
    body,
    // Collapse repeats about the same subject rather than stacking them.
    tag: n.order_id ?? n.post_id ?? n.id,
    url: APP_BASE_URL + hrefFor(n),
  };

  const results = await Promise.allSettled(
    subs
      .filter((s) => s.platform === "web" && s.p256dh && s.auth)
      .map((s) =>
        webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh!, auth: s.auth! } },
          JSON.stringify(notification),
          { TTL: 60 * 60 * 12 },
        ),
      ),
  );

  // 404/410 means the browser threw the subscription away (site data cleared,
  // PWA deleted). Drop the row instead of pushing at a dead endpoint forever.
  let sent = 0;
  const dead: string[] = [];
  const web = subs.filter((s) => s.platform === "web" && s.p256dh && s.auth);
  results.forEach((r, i) => {
    if (r.status === "fulfilled") {
      sent += 1;
      return;
    }
    const code = (r.reason as { statusCode?: number })?.statusCode;
    if (code === 404 || code === 410) dead.push(web[i].endpoint);
    else console.error("push failed", code, String(r.reason));
  });
  for (const endpoint of dead) {
    await admin.rpc("prune_push_subscription", { p_endpoint: endpoint });
  }

  return json({ sent, pruned: dead.length, of: web.length });
});
