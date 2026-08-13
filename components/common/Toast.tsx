// Transient confirmation pill ("Saved") that fades itself out. Preferred over
// Alert.alert for success feedback: an alert needs a tap to dismiss and, on
// web, blocks the page.
import { useEffect, useRef } from "react";
import { Animated, Easing, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "../../constants/theme";

type Props = {
  message: string;
  /** Bumped by the caller each time the toast should show. */
  token: number;
  onHide: () => void;
  durationMs?: number;
  /** Defaults to a checkmark. Pass e.g. "information-circle" when the toast
   *  reports something that isn't a success. */
  icon?: keyof typeof Ionicons.glyphMap;
};

export function Toast({
  message,
  token,
  onHide,
  durationMs = 1600,
  icon = "checkmark-circle",
}: Props) {
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!token) return;
    anim.setValue(0);
    const seq = Animated.sequence([
      Animated.timing(anim, { toValue: 1, duration: 180, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.delay(durationMs),
      Animated.timing(anim, { toValue: 0, duration: 240, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]);
    seq.start(({ finished }) => {
      if (finished) onHide();
    });
    return () => seq.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <View
      pointerEvents="none"
      // Anchored to the bottom: a top pill would land on top of the screen's
      // header title and its Save button.
      style={{ position: "absolute", bottom: 0, left: 0, right: 0, alignItems: "center" }}
    >
      <Animated.View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          marginBottom: 28,
          paddingHorizontal: 14,
          paddingVertical: 9,
          borderRadius: 999,
          backgroundColor: colors.ink,
          opacity: anim,
          transform: [
            { translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) },
          ],
        }}
      >
        <Ionicons name={icon} size={16} color="white" />
        <Text style={{ color: "white", fontSize: 13, fontWeight: "600" }}>{message}</Text>
      </Animated.View>
    </View>
  );
}
