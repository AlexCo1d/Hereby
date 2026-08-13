import { router } from "expo-router";

/**
 * Back navigation that survives a cold deep-link open.
 *
 * `router.back()` is a no-op when the current screen is the FIRST entry in the
 * history stack — which is exactly what happens when a screen is opened straight
 * from an email link (e.g. /order/[id]). The back chevron then looks dead. Fall
 * back to a home route so there's always somewhere to go.
 */
export function goBack(fallback = "/(tabs)/discover") {
  if (router.canGoBack()) router.back();
  else router.replace(fallback as any);
}
