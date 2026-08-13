// The individual reviews behind a profile's score tile.
//
// One screen serves both directions (`?direction=received|given`) because the
// row is the same shape either way — stars, comment, the activity it came from,
// and the person at the OTHER end. Only the header wording and the empty state
// differ.
//
// Visibility is NOT decided here. `ratings_for_user` is SECURITY DEFINER and
// refuses someone else's `given` list outright, so a hand-typed URL gets an
// error, not a leak. This screen just renders whatever came back.
import { useCallback, useEffect, useState } from "react";
import { View, Text, ScrollView, Pressable, ActivityIndicator } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { Avatar } from "../../components/common/Avatar";
import { Stars } from "../../components/common/Stars";
import { api } from "../../services/api";
import type { RatingDirection, RatingEntry } from "../../services/types";
import { colors } from "../../constants/theme";

export default function RatingsScreen() {
  const { id, direction, name } = useLocalSearchParams<{
    id: string;
    direction?: string;
    name?: string;
  }>();
  // Anything but an explicit "given" is the public received list — a typo in
  // the URL should land on the harmless one.
  const dir: RatingDirection = direction === "given" ? "given" : "received";

  const [entries, setEntries] = useState<RatingEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const insets = useSafeAreaInsets();

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setError(null);
      setEntries(await api.listRatings(id, dir));
    } catch (e: any) {
      setEntries([]);
      setError(e?.message ?? "Couldn't load these ratings");
    }
  }, [id, dir]);

  useEffect(() => {
    load();
  }, [load]);

  // `name` is only passed when opening someone ELSE's profile, so its absence
  // is what marks this as your own list.
  const who = name?.trim() ?? "";
  const subject = who || "you";
  const title = dir === "received" ? "Ratings received" : "Ratings you gave";
  const subtitle =
    dir === "received"
      ? who
        ? `What people said about ${who}`
        : "What people said about you"
      : "Only you can see this list";

  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["top"]}>
      <View className="px-4 pt-2 pb-2 flex-row items-center border-b border-ink-line">
        <Pressable onPress={() => router.back()} className="p-1 mr-2">
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </Pressable>
        <View className="flex-1">
          <Text className="text-lg font-bold text-ink">{title}</Text>
          <Text className="text-[11px] text-ink-muted">{subtitle}</Text>
        </View>
      </View>

      {entries === null ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand} />
        </View>
      ) : (
        <ScrollView
          className="flex-1"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) }}
        >
          {error ? (
            <Text className="text-center text-sm text-ink-muted px-8 mt-12">{error}</Text>
          ) : entries.length === 0 ? (
            <View className="items-center px-8 mt-16">
              <Ionicons name="star-outline" size={40} color={colors.line} />
              <Text className="text-center text-sm text-ink-muted mt-3">
                {dir === "received"
                  ? "No ratings yet. They show up here after an activity wraps up."
                  : "You haven't rated anyone yet. Finished activities show a Rate button."}
              </Text>
            </View>
          ) : (
            entries.map((r) => (
              <RatingRow key={r.id} entry={r} direction={dir} subject={subject} />
            ))
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function RatingRow({
  entry,
  direction,
  subject,
}: {
  entry: RatingEntry;
  direction: RatingDirection;
  /** Who was rated — "you" on your own page, the owner's name on someone
   *  else's. Without this every row on a stranger's profile read "rated you". */
  subject: string;
}) {
  const comment = entry.comment?.trim();
  return (
    <View className="flex-row px-4 py-3 border-b border-ink-line">
      {/* The avatar goes to their public profile — a review means more when you
          can see who left it. */}
      <Pressable onPress={() => router.push(`/user/${entry.user.id}` as any)}>
        <Avatar uri={entry.user.avatarUrl} size={40} />
      </Pressable>
      <View className="flex-1 ml-3">
        <View className="flex-row items-center">
          <Text className="text-sm font-semibold text-ink flex-1" numberOfLines={1}>
            {entry.user.name}
          </Text>
          <Text className="text-[10px] text-ink-muted ml-2">{shortDate(entry.createdAt)}</Text>
        </View>
        <View className="flex-row items-center mt-0.5">
          <Stars value={entry.stars} size={12} />
          <Text className="text-[11px] text-ink-muted ml-2">
            {direction === "received" ? `rated ${subject}` : "you rated"} {entry.stars}.0
          </Text>
        </View>
        {comment ? (
          <Text className="text-sm text-ink mt-1.5 leading-5">{comment}</Text>
        ) : (
          <Text className="text-xs text-ink-muted mt-1.5 italic">No comment left</Text>
        )}
        {entry.postTitle ? (
          <Pressable
            onPress={() => router.push(`/order/${entry.orderId}` as any)}
            className="flex-row items-center mt-1.5 self-start"
          >
            <Ionicons name="calendar-outline" size={11} color={colors.inkMuted} />
            <Text className="text-[11px] text-ink-muted ml-1" numberOfLines={1}>
              {entry.postTitle}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
