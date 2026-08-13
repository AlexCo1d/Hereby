// Remembers the URL the app was cold-opened at, so a deep link (e.g. the
// /order/[id] in a notification email) can be restored AFTER the user logs in.
//
// On web, a logged-out hit to a guarded route (order / provider / chat) is
// bounced to /login by the auth gate in app/_layout.tsx. Without this snapshot
// the intended destination is lost — the user lands on Discover and has to hunt
// for the order the email pointed at.
//
// The snapshot is taken at module-eval time (not inside a component), and this
// module is imported for its side effect at the top of the root layout, so it
// runs before Expo Router reconciles — and possibly rewrites — the URL.
const DEEP_LINK_RE = /^\/(order|provider|chat)\/[^/]+/;

let pending: string | null =
  typeof window !== "undefined" && DEEP_LINK_RE.test(window.location.pathname)
    ? window.location.pathname + window.location.search
    : null;

/** Return the captured deep-link path once, then forget it. */
export function takePendingDeepLink(): string | null {
  const p = pending;
  pending = null;
  return p;
}
