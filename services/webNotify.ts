// Desktop/OS-level notifications on the web, via the browser Notification API.
//
// Scope, honestly stated: this only fires while a Hereby tab is OPEN. Real
// background push needs a service worker + VAPID keys + a server that can push,
// none of which exist yet. But "I'm at the venue, where are you?" is exactly the
// moment the other person has the tab open on their phone or laptop, and today
// that ping produces no visible signal at all — the in-app banner is only seen
// if they happen to be on the order screen and reload.
//
// No-op off web, so callers don't have to branch.
import { Platform } from "react-native";

type NotifyCtor = {
  new (title: string, options?: { body?: string; icon?: string; tag?: string }): {
    onclick: ((this: unknown, ev: unknown) => void) | null;
    close: () => void;
  };
  permission: "default" | "granted" | "denied";
  requestPermission: () => Promise<"default" | "granted" | "denied">;
};

function ctor(): NotifyCtor | null {
  if (Platform.OS !== "web") return null;
  if (typeof window === "undefined") return null;
  const N = (window as unknown as { Notification?: NotifyCtor }).Notification;
  // Also absent on iOS Safari outside an installed PWA.
  return typeof N === "function" ? N : null;
}

/** True once the user has granted permission (so callers can decide whether to
 *  bother with an in-app fallback). */
export function canWebNotify(): boolean {
  return ctor()?.permission === "granted";
}

/**
 * Ask for permission, at most once per page load.
 *
 * MUST be called from inside a user gesture: Chrome and Edge silently reject
 * `requestPermission()` outside one, and Chrome additionally auto-denies on
 * sites the user has ignored before. Resolves false rather than throwing when
 * the API is missing or the user says no.
 */
let asked = false;
export async function ensureWebNotifyPermission(): Promise<boolean> {
  const N = ctor();
  if (!N) return false;
  if (N.permission === "granted") return true;
  if (N.permission === "denied") return false;
  if (asked) return false;
  asked = true;
  try {
    return (await N.requestPermission()) === "granted";
  } catch {
    return false;
  }
}

/**
 * Raise one OS notification. `tag` collapses repeats of the same subject
 * (a second ping for the same order replaces the first instead of stacking).
 * `href` is opened when the user clicks it.
 *
 * Returns false when nothing was shown, so the caller can fall back to an
 * in-app toast.
 */
export function showWebNotification(
  title: string,
  opts: { body?: string; tag?: string; href?: string } = {},
): boolean {
  const N = ctor();
  if (!N || N.permission !== "granted") return false;
  try {
    const n = new N(title, {
      body: opts.body,
      tag: opts.tag,
      icon: "/favicon.ico",
    });
    n.onclick = () => {
      try {
        window.focus();
        if (opts.href) window.location.assign(opts.href);
      } catch {
        // Popup blockers / detached windows — the notification itself was the point.
      }
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}
