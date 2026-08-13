// The "you are here" marker for the native map: a bright core that breathes
// inside a halo that keeps rippling outwards.
//
// Native only in practice — the web map draws Leaflet DivIcons from raw HTML
// (see `mePinHtml` in OSMMap.web.tsx) because RN's Animated can't reach inside
// one. Keep the two looks in step when either changes.
import { useEffect, useRef } from "react";
import { Animated, Easing, View } from "react-native";

import { colors } from "../../constants/theme";

/** Matches ME_BOX in OSMMap.web.tsx — the halo's widest frame. */
const BOX = 46;
const CORE = 16;
const GLOW = 26;

export function MeDot() {
  // One driver for both loops so the halo and the core stay in phase.
  const t = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(t, {
        toValue: 1,
        duration: 2200,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [t]);

  const haloScale = t.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] });
  const haloOpacity = t.interpolate({
    inputRange: [0, 0.7, 1],
    outputRange: [0.55, 0, 0],
  });
  const coreScale = t.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [1, 1.14, 1],
  });

  return (
    <View style={{ width: BOX, height: BOX, alignItems: "center", justifyContent: "center" }}>
      <Animated.View
        style={{
          position: "absolute",
          width: BOX,
          height: BOX,
          borderRadius: BOX / 2,
          backgroundColor: colors.accentBlue,
          opacity: haloOpacity,
          transform: [{ scale: haloScale }],
        }}
      />
      <View
        style={{
          position: "absolute",
          width: GLOW,
          height: GLOW,
          borderRadius: GLOW / 2,
          backgroundColor: colors.accentBlue,
          opacity: 0.22,
        }}
      />
      <Animated.View
        style={{
          position: "absolute",
          width: CORE,
          height: CORE,
          borderRadius: CORE / 2,
          backgroundColor: colors.accentBlue,
          borderWidth: 3,
          borderColor: "white",
          shadowColor: "#000",
          shadowOpacity: 0.4,
          shadowRadius: 5,
          shadowOffset: { width: 0, height: 1 },
          elevation: 5,
          transform: [{ scale: coreScale }],
        }}
      />
    </View>
  );
}
