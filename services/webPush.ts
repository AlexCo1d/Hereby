// Web Push subscription management — the OS-level half of Hereby's notifications.
//
// services/webNotify.ts raises a notification from an OPEN tab. This file is the
// other case, and the one people actually asked for: a notification that arrives
// in the phone's notification centre when the app isn't running at all. That
// needs a service worker (public/sw.js), a VAPID keypair, and a server that can
// push (supabase/functions/web-push).
//
// The platform matrix is the whole story here:
//   • desktop Chrome / Edge / Firefox, Android Chrome — works in a normal tab.
//   • iOS / iPadOS 16.4+ — works ONLY after "Add to Home Screen". Apple does not
//     expose PushManager in a Safari tab, and every iOS browser is WebKit
//     underneath, so iOS Chrome/Edge/Firefox share the limit. There is no
//     `beforeinstallprompt` on iOS either, so the app has to explain the steps
//     itself — hence the `needs_install` state, which is a real, expected,
//     non-error outcome rather than a failure.
//
// No-op off web, so callers don't branch.
import { Platform } from "react-native";
import { api } from "./api";

/** From `npx web-push generate-vapid-keys`. The PUBLIC half only — it's meant to
 *  ship to the client; the private half lives in the Edge Function's secrets. */
const VAPID_PUBLIC_KEY = process.env.EXPO_PUBLIC_VAPID_PUBLIC_KEY ?? "";

export type PushState =
  /** Not web, or a browser with no push support at all. Show nothing. */
  | "unsupported"
  /** iOS in a browser tab: capable, but only once added to the Home Screen. */
  | "needs_install"
  /** The user blocked notifications. Only they can undo it, in site settings. */
  | "blocked"
  /** Supported and available, not yet turned on. */
  | "off"
  /** Subscribed on this device. */
  | "on";

function isWeb(): boolean {
  return Platform.OS === "web" && typeof window !== "undefined";
}

/** The app is running as an installed PWA rather than in a browser tab. On iOS
 *  this is the difference between push working and push not existing. */
export function isStandalone(): boolean {
  if (!isWeb()) return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  // `navigator.standalone` is the iOS-only flag; display-mode covers everyone else.
  if (nav.standalone === true) return true;
  return window.matchMedia?.("(display-mode: standalone)").matches ?? false;
}

/** iOS/iPadOS, including iPadOS pretending to be a Mac (touch + Macintosh UA). */
export function isIOS(): boolean {
  if (!isWeb()) return false;
  const ua = window.navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  return /Macintosh/.test(ua) && (window.navigator.maxTouchPoints ?? 0) > 1;
}

function hasPushApi(): boolean {
  return (
    isWeb() &&
    "serviceWorker" in window.navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/** Where the OS-notification story stands on this exact device right now. */
export async function getPushState(): Promise<PushState> {
  if (!isWeb() || !VAPID_PUBLIC_KEY) return "unsupported";
  if (!hasPushApi()) {
    // An iPhone in a tab isn't unsupported, it's one step away — and telling
    // those users "your browser can't do this" would be both wrong and the end
    // of the conversation.
    return isIOS() && !isStandalone() ? "needs_install" : "unsupported";
  }
  if (window.Notification.permission === "denied") return "blocked";
  try {
    const reg = await window.navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    return sub ? "on" : "off";
  } catch {
    return "off";
  }
}

/** VAPID keys travel as base64url text; PushManager wants raw bytes. Backed by
 *  an explicit ArrayBuffer so the result is a `BufferSource` — a plain
 *  `new Uint8Array(n)` is typed over ArrayBufferLike, which the DOM types
 *  (correctly) won't accept. */
function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = window.atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** The browser hands back the encryption keys as ArrayBuffers; the server needs
 *  them as base64url strings. */
function b64url(buf: ArrayBuffer | null): string {
  if (!buf) return "";
  const bytes = new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return window.btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Turn OS notifications on for this device.
 *
 * MUST be called from inside a user gesture — Chrome and Safari both reject
 * `Notification.requestPermission()` outside one, silently in Chrome's case.
 *
 * Returns the resulting state rather than throwing, because every failure here
 * is something the UI needs to say differently ("open your site settings" vs
 * "add it to your Home Screen" vs "not on this browser").
 */
export async function enablePush(): Promise<PushState> {
  const state = await getPushState();
  if (state === "unsupported" || state === "needs_install" || state === "blocked") return state;

  try {
    const permission = await window.Notification.requestPermission();
    if (permission !== "granted") return permission === "denied" ? "blocked" : "off";

    // index.html registers the worker on load, but `ready` is what guarantees
    // it's active — subscribing against an installing worker throws.
    await window.navigator.serviceWorker.register("/sw.js").catch(() => {});
    const reg = await window.navigator.serviceWorker.ready;

    const existing = await reg.pushManager.getSubscription();
    const sub =
      existing ??
      (await reg.pushManager.subscribe({
        // Chrome refuses silent push outright; every notification we send is
        // one the user is meant to see anyway.
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      }));

    await api.savePushSubscription({
      endpoint: sub.endpoint,
      p256dh: b64url(sub.getKey("p256dh")),
      auth: b64url(sub.getKey("auth")),
      userAgent: window.navigator.userAgent,
    });
    return "on";
  } catch {
    return "off";
  }
}

/** Turn them off for this device only. Drops the browser subscription first so
 *  that even if the server row survives, nothing can be delivered. */
export async function disablePush(): Promise<PushState> {
  if (!hasPushApi()) return getPushState();
  try {
    const reg = await window.navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      const endpoint = sub.endpoint;
      await sub.unsubscribe().catch(() => {});
      await api.deletePushSubscription(endpoint).catch(() => {});
    }
  } catch {
    // Nothing to undo.
  }
  return "off";
}

/**
 * Re-assert an existing subscription on launch.
 *
 * Browsers rotate push endpoints on their own schedule, and a subscription made
 * while signed in as someone else would otherwise keep delivering that person's
 * notifications on a shared laptop. Cheap, silent, and never prompts — if the
 * user hasn't opted in there is nothing to sync.
 */
export async function syncPushSubscription(): Promise<void> {
  if (!hasPushApi()) return;
  if (window.Notification.permission !== "granted") return;
  try {
    const reg = await window.navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await api.savePushSubscription({
      endpoint: sub.endpoint,
      p256dh: b64url(sub.getKey("p256dh")),
      auth: b64url(sub.getKey("auth")),
      userAgent: window.navigator.userAgent,
    });
  } catch {
    // Offline / session not ready — the next launch tries again.
  }
}
