// One-shot GPS reads, shared by the map's "locate me" button and check-in.
//
// The web path is deliberately NOT written with async/await before the
// `navigator.geolocation` call. Safari/iOS (and Edge) only honour a geolocation
// request that is issued synchronously from a user gesture; awaiting anything
// first — even expo-location's permission check — drops out of the gesture and
// the request silently never fires. `getOneFix` is therefore a plain function
// returning a promise, and callers must invoke it directly in the press
// handler, not after an `await`.
import { Platform } from "react-native";
import * as Location from "expo-location";
import type { LatLng } from "./types";

/** Why a fix couldn't be taken, so callers can word their own message. */
export type GeoErrorCode =
  /** No geolocation support at all (old browser, or a locked-down webview). */
  | "unsupported"
  /** The user (or OS/browser settings) refused. */
  | "denied"
  /** Timed out, or the OS has no position to give. */
  | "unavailable";

export class GeoError extends Error {
  code: GeoErrorCode;
  constructor(code: GeoErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

const WEB_OPTS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 10000,
  maximumAge: 0,
};

export function getOneFix(): Promise<LatLng> {
  if (Platform.OS === "web") {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return Promise.reject(
        new GeoError("unsupported", "This browser can't share your location."),
      );
    }
    // navigator.geolocation raises the browser's own permission prompt, so
    // there's no separate permission step on web.
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        (err) =>
          reject(
            new GeoError(
              err.code === err.PERMISSION_DENIED ? "denied" : "unavailable",
              err.message || "Location unavailable.",
            ),
          ),
        WEB_OPTS,
      );
    });
  }
  return nativeFix();
}

async function nativeFix(): Promise<LatLng> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== "granted") {
    throw new GeoError("denied", "Location permission was not granted.");
  }
  // High (≈10 m) rather than Balanced (≈100 m): the check-in geofence is 150 m,
  // so a 100 m error budget could reject someone standing at the venue.
  const pos = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.High,
  });
  return { lat: pos.coords.latitude, lng: pos.coords.longitude };
}
