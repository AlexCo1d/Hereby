// A round "use my current location" button, meant to float bottom-right over a
// map. Reads one GPS fix and hands the coords back.
import { useState } from "react";
import { Pressable, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "../../constants/theme";
import { notify } from "../../services/notify";
import { getOneFix, GeoError } from "../../services/geo";

type Props = {
  onLocate: (coord: { lat: number; lng: number }) => void;
  /** Distance from the bottom edge (to clear sliders / CTAs). Default 16. */
  bottom?: number;
  /** Distance from the right edge. Default 14; override to align over a
   *  wider FAB column (e.g. the Discover radar/+ stack). */
  right?: number;
};

export function LocateButton({ onLocate, bottom = 16, right = 14 }: Props) {
  const [busy, setBusy] = useState(false);

  // NOT async, and `getOneFix()` is called before any await: on web the browser
  // only honours a geolocation request issued synchronously from the gesture.
  const locate = () => {
    if (busy) return;
    setBusy(true);
    getOneFix()
      .then(onLocate)
      .catch((e: unknown) => {
        const code = e instanceof GeoError ? e.code : "unavailable";
        notify(
          "Couldn't get location",
          code === "unsupported"
            ? "This browser can't share your location. Search or pan the map instead."
            : code === "denied"
              ? "Allow location access for this site, then try again. On Windows, also check that Location services are turned on."
              : "Location timed out. Make sure location services are on, or search / pan the map instead.",
        );
      })
      .finally(() => setBusy(false));
  };

  return (
    <Pressable
      onPress={locate}
      disabled={busy}
      style={{
        position: "absolute",
        right,
        bottom,
        width: 44,
        height: 44,
        borderRadius: 22,
        backgroundColor: "white",
        alignItems: "center",
        justifyContent: "center",
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.18,
        shadowRadius: 6,
        elevation: 5,
        borderWidth: 1,
        borderColor: colors.line,
      }}
    >
      {busy ? (
        <ActivityIndicator size="small" color={colors.brand} />
      ) : (
        <Ionicons name="locate" size={22} color={colors.brand} />
      )}
    </Pressable>
  );
}
