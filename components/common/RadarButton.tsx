import { Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "../../constants/theme";

type Props = { active: boolean; onPress?: () => void; bottom?: number };

/**
 * The radar FAB on Discover — same size as the "+" post button, sits between it
 * and the locate button. Inactive = white disc with an orange radar glyph;
 * active = colours swap (orange disc, white glyph) to signal "radar mode on".
 * Tapping toggles the nearby-match radar (see DiscoverScreen).
 */
export function RadarButton({ active, onPress, bottom = 20 }: Props) {
  return (
    <Pressable
      onPress={onPress}
      style={{
        position: "absolute",
        right: 20,
        bottom,
        width: 56,
        height: 56,
        borderRadius: 28,
        backgroundColor: active ? colors.brand : "white",
        borderWidth: active ? 0 : 1,
        borderColor: colors.line,
        alignItems: "center",
        justifyContent: "center",
        shadowColor: active ? colors.brand : "#000",
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: active ? 0.35 : 0.2,
        shadowRadius: 8,
        elevation: 6,
      }}
    >
      <Ionicons name="radio-outline" size={28} color={active ? "white" : colors.brand} />
    </Pressable>
  );
}
