import { useEffect, useRef } from "react";
import { Animated, Easing, View } from "react-native";
import { colors } from "../../constants/theme";

/**
 * A sonar-style radar overlay: concentric rings expand outward from the centre
 * and fade, staggered so there's always a wave in flight. Purely decorative —
 * `pointerEvents="none"` so the map underneath stays interactive. Mounted while
 * Discover is in radar mode; unmounting stops the loops.
 */
export function RadarSweep({ size = 280 }: { size?: number }) {
  const RINGS = 3;
  const vals = useRef(Array.from({ length: RINGS }, () => new Animated.Value(0))).current;

  useEffect(() => {
    const loops = vals.map((v) =>
      Animated.loop(
        Animated.timing(v, {
          toValue: 1,
          duration: 2000,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
      ),
    );
    // Stagger the start of each ring so the waves are evenly spaced in time.
    const timers = loops.map((l, i) => setTimeout(() => l.start(), i * 660));
    return () => {
      timers.forEach(clearTimeout);
      loops.forEach((l) => l.stop());
    };
  }, [vals]);

  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {vals.map((v, i) => (
        <Animated.View
          key={i}
          style={{
            position: "absolute",
            width: size,
            height: size,
            borderRadius: size / 2,
            borderWidth: 2,
            borderColor: colors.brand,
            backgroundColor: "rgba(255,107,53,0.06)",
            opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] }),
            transform: [
              { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.15, 1] }) },
            ],
          }}
        />
      ))}
      {/* Steady centre dot — the radar's origin. */}
      <View
        style={{
          width: 14,
          height: 14,
          borderRadius: 7,
          backgroundColor: colors.brand,
          borderWidth: 2,
          borderColor: "white",
        }}
      />
    </View>
  );
}
