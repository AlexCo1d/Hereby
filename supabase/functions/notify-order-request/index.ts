// notify-order-request — sends Hereby's transactional lifecycle emails.
//
// Fired best-effort by the trg_notify_order_request_email trigger (migrations
// 0012/0018) via pg_net, with body { notificationId, orderId }. It looks up the
// notification's recipient (user_id) + actor + post, renders per-kind copy
// (order_request / order_accepted / start_decision / checkin_open /
// order_cancelled / post_cancelled), and sends one email through Resend. It is
// intentionally forgiving: any missing config or lookup miss returns 200 with a
// "skipped" note so the DB trigger (which ignores the response anyway) and the
// in-app notification — the real source of truth — are never disturbed.
//
// Deploy separately from the web bundle:
//   npx supabase functions deploy notify-order-request
// Required secrets (npx supabase secrets set ...):
//   • SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (auto-injected in the platform)
//   • RESEND_API_KEY  — Resend API key
//   • ORDER_EMAIL_FROM (optional) — verified From address; defaults below
//   • APP_BASE_URL (optional) — used to deep-link the email button

import { createClient } from "jsr:@supabase/supabase-js@2";

const FROM = Deno.env.get("ORDER_EMAIL_FROM") ?? "Hereby <notify@hereby.app>";
const APP_BASE_URL = Deno.env.get("APP_BASE_URL") ?? "https://herebyhub.com";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let payload: { notificationId?: string; orderId?: string };
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const { notificationId, orderId } = payload;
  if (!notificationId) return json({ skipped: "no notificationId" });

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ skipped: "missing service config" });
  if (!RESEND_API_KEY) return json({ skipped: "missing RESEND_API_KEY" });

  const admin = createClient(url, serviceKey);

  // The notification row carries recipient (user_id), actor (taker), and post.
  const { data: n, error: nErr } = await admin
    .from("notifications")
    .select("user_id, actor_id, post_id, order_id, kind")
    .eq("id", notificationId)
    .maybeSingle();
  if (nErr || !n) return json({ skipped: "notification not found" });
  // Kinds this function emails. In-app-only kinds (group_full, public_note_reply)
  // never reach here because the DB trigger doesn't POST for them, but we guard
  // anyway so a stray call is a harmless 200.
  const EMAIL_KINDS = new Set([
    "order_request", "order_accepted", "start_decision",
    "checkin_open", "order_cancelled", "post_cancelled",
  ]);
  if (!EMAIL_KINDS.has(n.kind)) return json({ skipped: `not an email kind: ${n.kind}` });

  // Recipient email lives in auth.users; name/post come from the app tables.
  const [{ data: authUser }, { data: actor }, { data: post }] = await Promise.all([
    admin.auth.admin.getUserById(n.user_id),
    admin.from("users").select("name").eq("id", n.actor_id).maybeSingle(),
    admin.from("posts").select("title, order_no").eq("id", n.post_id).maybeSingle(),
  ]);

  const to = authUser?.user?.email;
  if (!to) return json({ skipped: "recipient has no email" });

  const actorName = actor?.name ?? "Someone";
  const postTitle = post?.title ?? "your post";
  const orderNo = post?.order_no ? `#${post.order_no}` : "";
  // Order-scoped mails deep-link to the order; post-scoped ones to the post.
  const orderLink = (orderId ?? n.order_id)
    ? `${APP_BASE_URL}/order/${orderId ?? n.order_id}`
    : APP_BASE_URL;
  // Post-scoped mails deep-link to the post detail screen, whose route is
  // /provider/[id] (there is no /post/[id] route — that path 404s).
  const postLink = n.post_id ? `${APP_BASE_URL}/provider/${n.post_id}` : APP_BASE_URL;

  // Per-kind copy. `heading`/`body` are HTML-safe (values are app-controlled
  // names/titles). `cta` is the button label + destination.
  type Mail = { subject: string; heading: string; body: string; cta: string; href: string };
  const mail: Mail = (() => {
    switch (n.kind) {
      case "order_accepted":
        return {
          subject: `${actorName} accepted your request`,
          heading: `You're confirmed for ${postTitle}`,
          body: `<strong>${actorName}</strong> accepted your request to join <strong>${postTitle}</strong>. It's now on your schedule — check-in opens 30 minutes before the start time.`,
          cta: "View booking", href: orderLink,
        };
      case "start_decision":
        return {
          subject: `${postTitle} starts in about 3 hours`,
          heading: `${postTitle} ${orderNo} starts in ~3h`,
          body: `Your activity starts in about 3 hours. If enough people have joined, you're all set — otherwise you can confirm it anyway or cancel it for free from the post page.`,
          cta: "Review activity", href: postLink,
        };
      case "checkin_open":
        return {
          subject: `Check-in is open for ${postTitle}`,
          heading: `Check-in is open for ${postTitle}`,
          body: `Your activity starts in 30 minutes and check-in is now open. Head to the venue and tap Location to check yourself in.`,
          cta: "Check in", href: orderLink,
        };
      case "order_cancelled":
        return {
          subject: `${actorName} cancelled on ${postTitle}`,
          heading: `A participant cancelled`,
          body: `<strong>${actorName}</strong> cancelled their spot on <strong>${postTitle}</strong>. If this happened within 3 hours of the start time, a cancellation fee applies to them.`,
          cta: "View post", href: postLink,
        };
      case "post_cancelled":
        return {
          subject: `${postTitle} was cancelled`,
          heading: `${postTitle} was cancelled`,
          body: `The host cancelled <strong>${postTitle}</strong>. You have not been charged. Sorry for the change of plans!`,
          cta: "Find another", href: APP_BASE_URL,
        };
      case "order_request":
      default:
        return {
          subject: `${actorName} wants to join ${postTitle}`,
          heading: `New request on your post ${orderNo}`,
          body: `<strong>${actorName}</strong> wants to join <strong>${postTitle}</strong>. You have 3 hours to accept or decline — after that it's automatically declined and your post re-opens.`,
          cta: "Review request", href: orderLink,
        };
    }
  })();

  const { subject } = mail;
  const html = `
    <div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px">
      <h2 style="margin:0 0 8px">${mail.heading}</h2>
      <p style="color:#444;font-size:15px;line-height:1.5;margin:0 0 16px">
        ${mail.body}
      </p>
      <a href="${mail.href}"
         style="display:inline-block;background:#F26A21;color:#fff;text-decoration:none;
                padding:12px 20px;border-radius:10px;font-weight:600;font-size:15px">
        ${mail.cta}
      </a>
      <p style="color:#999;font-size:12px;margin-top:24px">
        You're receiving this because of activity on a Hereby post you're part of.
      </p>
    </div>`;

  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${RESEND_API_KEY}`,
    },
    body: JSON.stringify({ from: FROM, to, subject, html }),
  });

  if (!resp.ok) {
    const detail = await resp.text();
    return json({ error: "resend failed", status: resp.status, detail }, 502);
  }
  return json({ sent: true, to });
});
