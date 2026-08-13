// The pair of score tiles at the top of a profile (spec 0.7), shared by the
// self view (app/profile) and the public view (app/user/[id]).
//
// Both tiles open the individual reviews behind the number — a score with no
// reviews under it is just an unexplained digit. What each one opens to is a
// deliberate privacy split, enforced server-side in `ratings_for_user`:
//
//   received — public. A reputation nobody can inspect isn't a reputation, and
//              the average is already on every post card anyway.
//   given    — self only. The AVERAGE stays public (that's the anti-abuse
//              signal that surfaces someone who rates everyone 1 star), but
//              the comments you wrote about named people are yours; putting
//              them on your own page turns every review into a performance.
//
// So on someone else's profile the given tile still shows its number, it just
// doesn't open. That's why `isSelf` gates the press and not the render.
import { View, Text, Pressable } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { Stars } from "../common/Stars";
import { colors } from "../../constants/theme";

type Props = {
  userId: string;
  received: number;
  receivedCount: number;
  given: number;
  givenCount: number;
  /** True when the viewer is looking at their own profile. */
  isSelf: boolean;
  /** Shown in the list screen's header ("Ratings for Maya"). */
  displayName?: string;
};

export function RatingTiles({
  userId,
  received,
  receivedCount,
  given,
  givenCount,
  isSelf,
  displayName,
}: Props) {
  const open = (direction: "received" | "given") =>
    router.push({
      pathname: "/ratings/[id]",
      params: { id: userId, direction, name: displayName ?? "" },
    } as any);

  return (
    <View className="flex-row mt-5 w-full" style={{ gap: 12 }}>
      <RatingTile
        label="Rating received"
        value={received}
        count={receivedCount}
        hint={isSelf ? "Average score others gave you" : "Average score others gave them"}
        onPress={receivedCount > 0 ? () => open("received") : undefined}
      />
      <RatingTile
        label="Rating given"
        value={given}
        count={givenCount}
        hint={
          isSelf
            ? "Public — how generously you rate others"
            : "Public average — the reviews stay private"
        }
        isPublic
        onPress={isSelf && givenCount > 0 ? () => open("given") : undefined}
      />
    </View>
  );
}

function RatingTile({
  label,
  value,
  count,
  hint,
  isPublic,
  onPress,
}: {
  label: string;
  value: number;
  count: number;
  hint: string;
  isPublic?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      className="flex-1 rounded-2xl p-3"
      style={({ pressed }) => ({
        backgroundColor: colors.surfaceSoft,
        opacity: pressed && onPress ? 0.7 : 1,
      })}
    >
      <View className="flex-row items-center justify-between">
        <Text className="text-xs font-semibold text-ink-muted">{label}</Text>
        {isPublic ? (
          <Text className="text-[9px] font-bold" style={{ color: colors.brand }}>
            PUBLIC
          </Text>
        ) : null}
      </View>
      <View className="flex-row items-baseline mt-1">
        <Text className="text-2xl font-bold text-ink">
          {count === 0 ? "—" : value.toFixed(2)}
        </Text>
        <Text className="text-xs text-ink-muted ml-2">({count})</Text>
        <View className="flex-1" />
        {/* Only drawn when the tile actually goes somewhere, so a dead tile
            never advertises a tap that does nothing. */}
        {onPress ? (
          <Ionicons name="chevron-forward" size={14} color={colors.inkMuted} />
        ) : null}
      </View>
      <Stars value={value} size={12} />
      <Text className="text-[10px] text-ink-muted mt-1 leading-3">{hint}</Text>
    </Pressable>
  );
}
