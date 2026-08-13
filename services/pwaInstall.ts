// "Add Hereby to your Home Screen" — the install half of the notification story.
//
// services/webPush.ts can tell you that push needs an install (`needs_install`);
// this file is what actually gets someone there. Two very different paths:
//
//   • Chromium (Android Chrome, desktop Chrome/Edge) fires `beforeinstallprompt`
//     and hands over a deferred prompt we can trigger from a button. It fires
//     once, early, before any screen has mounted — so this module registers its
//     listener as an import side effect from app/_layout.tsx, not from the
//     screen that eventually needs it.
//   • Everyone else (all of iOS, Firefox, desktop Safari) has no such API. The
//     only honest thing to do is name the exact menu item to tap, which differs
//     per browser, hence installSteps().
import { Platform } from "react-native";
import { isIOS, isStandalone } from "./webPush";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let deferred: InstallPromptEvent | null = null;

if (Platform.OS === "web" && typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    // Suppressing the default keeps Chrome's own mini-infobar from competing
    // with the onboarding step that's about to ask the same thing.
    e.preventDefault();
    deferred = e as InstallPromptEvent;
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
  });
}

/** True when we can install with one tap instead of reciting menu steps. */
export function canPromptInstall(): boolean {
  return deferred !== null;
}

/** Fire Chromium's native install dialog. Must run inside a user gesture.
 *  Resolves true if the app was installed. */
export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  const e = deferred;
  // Single-use: Chrome refuses a second prompt() on the same event.
  deferred = null;
  try {
    await e.prompt();
    const { outcome } = await e.userChoice;
    return outcome === "accepted";
  } catch {
    return false;
  }
}

export type InstallTarget = "ios" | "android" | "desktop" | "none";

/** Which set of instructions this device needs, or "none" when it's already
 *  installed / isn't a browser at all. */
export function installTarget(): InstallTarget {
  if (Platform.OS !== "web" || typeof window === "undefined") return "none";
  if (isStandalone()) return "none";
  if (isIOS()) return "ios";
  const ua = window.navigator.userAgent;
  if (/Android/.test(ua)) return "android";
  return "desktop";
}

/** The literal taps, in order. Named menu items only — "use your browser menu"
 *  is the kind of instruction people give up on. */
export function installSteps(target: InstallTarget): string[] {
  switch (target) {
    case "ios":
      return [
        "Tap the Share button at the bottom of Safari (the square with an arrow)",
        "Scroll down and tap “Add to Home Screen”",
        "Tap “Add”, then open Hereby from your Home Screen",
      ];
    case "android":
      return [
        "Tap the ⋮ menu in the top-right of Chrome",
        "Tap “Add to Home screen” (or “Install app”)",
        "Confirm, then open Hereby from your Home screen",
      ];
    default:
      return [
        "Click the install icon at the right of the address bar",
        "Or open the ⋮ menu and choose “Install Hereby”",
        "Hereby then opens in its own window, like any other app",
      ];
  }
}
