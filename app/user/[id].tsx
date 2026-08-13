// Someone else's profile — where tapping an avatar lands.
//
// Read-only counterpart to app/profile/index.tsx (which is the editable self
// view). Everything here is already public: it's the same `User` shape that
// rides along on posts, orders and chat threads, so there's nothing exposed
// that a post card didn't already show. The one addition is the pair of score
// tiles, and the received list they open into.
//
// Viewing your OWN id redirects to the editable profile rather than rendering
// a second, worse copy of it.
import { useCallback, useEffect, useState } from "react";
import { View, Text, ScrollView, Pressable, ActivityIndicator } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { Avatar } from "../../components/common/Avatar";
import { RatingTiles } from "../../components/profile/RatingTiles";
import { Tag } from "../../components/common/Tag";
import { Toast } from "../../components/common/Toast";
import { api } from "../../services/api";
import { INTERESTS } from "../../services/mock/data";
import type { FriendState, User } from "../../services/types";
import { useAuth } from "../../stores/auth";
import { colors } from "../../constants/theme";

export default function PublicProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const meId = useAuth((s) => s.user?.id);
  const insets = useSafeAreaInsets();

  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [friendState, setFriendState] = useState<FriendState>("locked");
  const [friendBusy, setFriendBusy] = useState(false);
  const [toast, setToast] = useState({ message: "", token: 0 });
  const say = (message: string) => setToast((t) => ({ message, token: t.token + 1 }));

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const [u, state] = await Promise.all([
        api.getUser(id),
        api.getFriendState(id).catch(() => "locked" as FriendState),
      ]);
      setUser(u);
      setFriendState(state);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const onFriendPress = async () => {
    if (!id || friendBusy) return;
    setFriendBusy(true);
    try {
      if (friendState === "eligible") {
        const next = await api.sendFriendRequest(id);
        setFriendState(next);
        say(next === "friends" ? "You're friends now" : "Request sent");
      } else if (friendState === "incoming") {
        setFriendState(await api.acceptFriendRequest(id));
        say("You're friends now");
      } else if (friendState === "outgoing") {
        setFriendState(await api.declineFriendRequest(id));
        say("Request cancelled");
      } else if (friendState === "friends") {
        // Straight into the conversation — that's what the friendship is for.
        const t = await api.openThreadWith({ withUserId: id });
        router.push(`/chat/${t.id}` as any);
      }
    } catch (e: any) {
      say(e?.message ?? "That didn't work");
    } finally {
      setFriendBusy(false);
    }
  };

  // Your own avatar should open the page you can actually edit.
  if (id && meId && id === meId) return <Redirect href="/profile" />;

  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["top"]}>
      <View className="px-4 pt-2 pb-2 flex-row items-center border-b border-ink-line">
        <Pressable onPress={() => router.back()} className="p-1 mr-2">
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </Pressable>
        <Text className="text-lg font-bold text-ink flex-1" numberOfLines={1}>
          {user?.name ?? "Profile"}
        </Text>
      </View>

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand} />
        </View>
      ) : !user ? (
        <View className="items-center px-8 mt-16">
          <Ionicons name="person-outline" size={40} color={colors.line} />
          <Text className="text-center text-sm text-ink-muted mt-3">
            This account isn't available.
          </Text>
        </View>
      ) : (
        <ScrollView
          className="flex-1"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 24 }}
        >
          <View className="items-center pt-6 pb-4 px-5">
            <Avatar uri={user.avatarUrl} size={88} ring />
            <Text className="text-xl font-bold text-ink mt-3">{user.name}</Text>

            <View className="flex-row items-center mt-2" style={{ gap: 6 }}>
              {user.eduVerified ? (
                <View className="flex-row items-center bg-brand-100 rounded-full px-2 py-0.5">
                  <Ionicons name="shield-checkmark" size={12} color={colors.brand} />
                  <Text
                    className="text-[10px] font-semibold ml-1"
                    style={{ color: colors.brand }}
                  >
                    .edu verified
                  </Text>
                </View>
              ) : null}
              {user.level ? (
                <View className="bg-surface-soft rounded-full px-2 py-0.5">
                  <Text className="text-[10px] font-semibold text-ink-muted">{user.level}</Text>
                </View>
              ) : null}
            </View>

            <FriendButton state={friendState} busy={friendBusy} onPress={onFriendPress} />

            <RatingTiles
              userId={user.id}
              received={user.rating}
              receivedCount={user.ratingCount}
              given={user.ratingGiven ?? 0}
              givenCount={user.ratingGivenCount ?? 0}
              isSelf={false}
              displayName={user.name}
            />
          </View>

          {user.bio?.trim() ? (
            <View className="px-5 pt-4">
              <Text className="text-base font-bold text-ink">About</Text>
              <Text className="text-sm text-ink mt-2 leading-5">{user.bio}</Text>
            </View>
          ) : null}

          {user.interests.length > 0 ? (
            <View className="px-5 pt-5">
              <Text className="text-base font-bold text-ink">Interests</Text>
              <View className="flex-row flex-wrap mt-2" style={{ gap: 6 }}>
                {user.interests.map((tagId) => (
                  <Tag key={tagId} label={labelFor(tagId)} size="sm" />
                ))}
              </View>
            </View>
          ) : null}
        </ScrollView>
      )}
      <Toast
        message={toast.message}
        token={toast.token}
        onHide={() => setToast((t) => ({ ...t, token: 0 }))}
      />
    </SafeAreaView>
  );
}

/**
 * One button, five states. The `locked` state deliberately RENDERS rather than
 * hiding: a missing button reads as a missing feature, while a disabled one
 * with the reason on it teaches the rule ("you have to actually show up
 * together first") at the only moment anyone cares about it.
 */
function FriendButton({
  state,
  busy,
  onPress,
}: {
  state: FriendState;
  busy: boolean;
  onPress: () => void;
}) {
  if (state === "self") return null;

  const config: Record<
    Exclude<FriendState, "self">,
    { label: string; icon: keyof typeof Ionicons.glyphMap; solid: boolean; hint?: string }
  > = {
    eligible: { label: "Add friend", icon: "person-add", solid: true },
    incoming: { label: "Accept friend request", icon: "person-add", solid: true },
    outgoing: { label: "Requested", icon: "time-outline", solid: false },
    friends: { label: "Message", icon: "chatbubble-outline", solid: false },
    locked: {
      label: "Add friend",
      icon: "lock-closed-outline",
      solid: false,
      hint: "You can add each other once you've finished an activity together and both checked in.",
    },
  };
  const c = config[state];
  const disabled = state === "locked" || busy;

  return (
    <View className="w-full items-center mt-4">
      <Pressable
        onPress={onPress}
        disabled={disabled}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          alignSelf: "stretch",
          paddingVertical: 11,
          borderRadius: 999,
          backgroundColor: c.solid ? colors.brand : colors.surfaceSoft,
          borderWidth: c.solid ? 0 : 1,
          borderColor: colors.line,
          opacity: state === "locked" ? 0.55 : pressed ? 0.8 : 1,
        })}
      >
        {busy ? (
          <ActivityIndicator color={c.solid ? "white" : colors.ink} size="small" />
        ) : (
          <>
            <Ionicons name={c.icon} size={16} color={c.solid ? "white" : colors.ink} />
            <Text
              className="text-sm font-bold ml-1.5"
              style={{ color: c.solid ? "white" : colors.ink }}
            >
              {c.label}
            </Text>
          </>
        )}
      </Pressable>
      {c.hint ? (
        <Text className="text-[10px] text-ink-muted mt-1.5 text-center leading-3">{c.hint}</Text>
      ) : null}
      {state === "friends" ? (
        <Text className="text-[10px] text-ink-muted mt-1.5 text-center leading-3">
          Friends · they'll be in your share list when you post
        </Text>
      ) : null}
    </View>
  );
}

/** Interest ids come back raw; the catalog holds the human label. An id we
 *  don't recognise (a custom tag from another build) falls back to itself
 *  rather than rendering an empty chip. */
function labelFor(id: string): string {
  return INTERESTS.find((t) => t.id === id)?.label ?? id;
}
