// "Turn on notifications" — the one piece of UI the whole push subsystem exists
// for, and the only place the platform's limitations become the user's problem.
//
// Three shapes, decided entirely by services/webPush.ts#getPushState:
//   • off            → a button. Permission MUST be requested inside a user
//                      gesture, so it has to be a button; there is no way to
//                      ask silently.
//   • needs_install  → iPhone in a browser tab. Not an error: Apple only
//                      delivers Web Push to a site that's been added to the
//                      Home Screen, so this shows the three taps that get there.
//   • blocked        → the user said no once. Only site settings can undo it,
//                      so this states that plainly instead of offering a button
//                      that would silently do nothing.
// `on` and `unsupported` render nothing at all — the first needs no action and
// the second has none available.
import { useCallback, useEffect, useState } from "react";
import { View, Text, Pressable, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import {
  enablePush,
  getPushState,
  isIOS,
  type PushState,
} from "../../services/webPush";
import { colors } from "../../constants/theme";

/** Dismissed for this session only. Deliberately not persisted: someone who
 *  swipes it away today and later wonders why they missed a check-in should get
 *  the offer again, and the card disappears permanently the moment they say yes. */
let dismissed = false;

export function PushOptInCard() {
  const [state, setState] = useState<PushState>("unsupported");
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(dismissed);

  useEffect(() => {
    getPushState().then(setState);
  }, []);

  const onEnable = useCallback(async () => {
    setBusy(true);
    // Called straight from onPress with no await before it — Chrome and Safari
    // both reject a permission prompt that isn't inside the gesture.
    setState(await enablePush());
    setBusy(false);
  }, []);

  const close = useCallback(() => {
    dismissed = true;
    setHidden(true);
  }, []);

  if (hidden) return null;
  if (state === "on" || state === "unsupported") return null;

  const ios = isIOS();

  return (
    <View
      className="mx-4 mt-3 mb-1 rounded-2xl px-4 py-3.5"
      style={{ backgroundColor: "rgba(255,107,53,0.09)" }}
    >
      <View className="flex-row items-start">
        <Ionicons name="notifications" size={18} color={colors.brand} />
        <View className="flex-1 ml-2.5">
          <Text className="text-sm font-bold text-ink">
            {state === "blocked"
              ? "Notifications are blocked"
              : state === "needs_install"
                ? "Get these on your Home Screen"
                : "Get notified outside the app"}
          </Text>
          <Text className="text-xs text-ink-muted mt-1 leading-4">
            {state === "blocked"
              ? "You turned these off for Hereby. Only your browser can turn them back on — open the padlock in the address bar and allow notifications."
              : state === "needs_install"
                ? "Apple only sends notifications to apps on your Home Screen. Add Hereby once and requests, confirmations and check-in reminders arrive like any other app's."
                : "Requests, confirmations and check-in reminders show up in your notification centre — even when Hereby isn't open."}
          </Text>

          {state === "needs_install" ? (
            <View className="mt-2.5">
              <Step n={1} text={ios ? "Tap the Share button in Safari" : "Open your browser menu"} />
              <Step n={2} text="Choose “Add to Home Screen”" />
              <Step n={3} text="Open Hereby from your Home Screen, then come back here" />
            </View>
          ) : state === "off" ? (
            <Pressable
              onPress={onEnable}
              disabled={busy}
              style={({ pressed }) => ({
                alignSelf: "flex-start",
                flexDirection: "row",
                alignItems: "center",
                marginTop: 10,
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 999,
                backgroundColor: colors.brand,
                opacity: pressed ? 0.85 : 1,
              })}
            >
              {busy ? (
                <ActivityIndicator color="white" size="small" />
              ) : (
                <>
                  <Ionicons name="notifications-outline" size={14} color="white" />
                  <Text className="text-white text-xs font-bold ml-1.5">Turn on</Text>
                </>
              )}
            </Pressable>
          ) : null}
        </View>
        <Pressable onPress={close} hitSlop={10} className="p-0.5">
          <Ionicons name="close" size={16} color={colors.inkMuted} />
        </Pressable>
      </View>
    </View>
  );
}

function Step({ n, text }: { n: number; text: string }) {
  return (
    <View className="flex-row items-center mt-1">
      <View
        style={{
          width: 16,
          height: 16,
          borderRadius: 8,
          backgroundColor: colors.brand,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ color: "white", fontSize: 9, fontWeight: "700" }}>{n}</Text>
      </View>
      <Text className="text-xs text-ink ml-2 flex-1 leading-4">{text}</Text>
    </View>
  );
}
