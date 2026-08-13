// The "Friends" sub-tab of the Message screen.
//
// Two sections, in this order on purpose:
//   1. Requests — an ask that sits unanswered is the only thing here that
//      expires socially, so it goes above the list it would join.
//   2. Friends  — an address book, sorted by name. Not a feed: there is no
//      activity, no ordering by recency, nothing to scroll for novelty.
//
// Tapping a row opens the chat (creating the thread on first tap). Tapping the
// avatar goes to their profile instead — same split as everywhere else in the
// app, so the avatar is always "who is this" and the row is always "act on it".
import { useCallback, useState } from "react";
import { View, Text, ScrollView, Pressable, ActivityIndicator } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { Avatar } from "../common/Avatar";
import { Toast } from "../common/Toast";
import { api } from "../../services/api";
import type { Friend, FriendRequest } from "../../services/types";
import { colors } from "../../constants/theme";

export function FriendList({ onChanged }: { onChanged?: () => void }) {
  const [friends, setFriends] = useState<Friend[]>([]);
  const [requests, setRequests] = useState<FriendRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState({ message: "", token: 0 });
  const say = useCallback(
    (message: string) => setToast((t) => ({ message, token: t.token + 1 })),
    [],
  );

  const refresh = useCallback(async () => {
    const [f, r] = await Promise.all([api.listFriends(), api.listFriendRequests()]);
    setFriends(f);
    setRequests(r);
    setLoading(false);
    onChanged?.();
  }, [onChanged]);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  const settle = useCallback(
    async (userId: string, accept: boolean, name: string) => {
      setBusyId(userId);
      try {
        if (accept) {
          await api.acceptFriendRequest(userId);
          say(`${name} is now a friend`);
        } else {
          await api.declineFriendRequest(userId);
        }
        await refresh();
      } catch (e: any) {
        say(e?.message ?? "That didn't work");
      } finally {
        setBusyId(null);
      }
    },
    [refresh, say],
  );

  const openChat = useCallback(
    async (friend: Friend) => {
      // A friendship with no messages yet has no thread, so make one on the way in.
      if (friend.threadId) {
        router.push(`/chat/${friend.threadId}` as any);
        return;
      }
      setBusyId(friend.user.id);
      try {
        const t = await api.openThreadWith({ withUserId: friend.user.id });
        router.push(`/chat/${t.id}` as any);
      } catch (e: any) {
        say(e?.message ?? "Couldn't open that chat");
      } finally {
        setBusyId(null);
      }
    },
    [say],
  );

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center">
        <ActivityIndicator color={colors.brand} />
      </View>
    );
  }

  return (
    <View className="flex-1">
    <ScrollView className="flex-1">
      {requests.length > 0 ? (
        <>
          <SectionLabel text={`Requests (${requests.length})`} />
          {requests.map((r) => (
            <RequestRow
              key={r.user.id}
              request={r}
              busy={busyId === r.user.id}
              onAccept={() => settle(r.user.id, true, r.user.name)}
              onDecline={() => settle(r.user.id, false, r.user.name)}
            />
          ))}
        </>
      ) : null}

      {friends.length > 0 ? <SectionLabel text={`Friends (${friends.length})`} /> : null}
      {friends.map((f) => (
        <FriendRow
          key={f.user.id}
          friend={f}
          busy={busyId === f.user.id}
          onPress={() => openChat(f)}
        />
      ))}

      {friends.length === 0 && requests.length === 0 ? <EmptyState /> : null}
    </ScrollView>
      <Toast
        message={toast.message}
        token={toast.token}
        onHide={() => setToast((t) => ({ ...t, token: 0 }))}
      />
    </View>
  );
}

function SectionLabel({ text }: { text: string }) {
  return (
    <Text className="text-[11px] font-bold text-ink-muted px-5 pt-4 pb-1.5 uppercase tracking-wide">
      {text}
    </Text>
  );
}

function EmptyState() {
  return (
    <View className="items-center px-8 pt-16">
      <View
        style={{
          width: 64,
          height: 64,
          borderRadius: 32,
          backgroundColor: colors.surfaceSoft,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Ionicons name="people-outline" size={28} color={colors.inkMuted} />
      </View>
      <Text className="text-base font-bold text-ink mt-4">No friends yet</Text>
      <Text className="text-xs text-ink-muted mt-1.5 text-center leading-4">
        Finish an activity with someone and you'll both be able to add each other from their
        profile. Friends get a heads-up the moment you post something new.
      </Text>
    </View>
  );
}

function RequestRow({
  request,
  busy,
  onAccept,
  onDecline,
}: {
  request: FriendRequest;
  busy: boolean;
  onAccept: () => void;
  onDecline: () => void;
}) {
  return (
    <View className="flex-row px-5 py-3 border-b border-ink-line items-center bg-surface">
      <Avatar uri={request.user.avatarUrl} size={44} userId={request.user.id} />
      <View className="flex-1 ml-3 mr-2">
        <Text className="text-base font-semibold text-ink" numberOfLines={1}>
          {request.user.name}
        </Text>
        {/* The activity you met at. Without it an ask from someone whose name
            you half-remember is impossible to place. */}
        <Text className="text-xs text-ink-muted mt-0.5" numberOfLines={1}>
          {request.postTitle ? `You met at ${request.postTitle}` : "Wants to be friends"}
        </Text>
      </View>
      {busy ? (
        <ActivityIndicator color={colors.brand} />
      ) : (
        <View className="flex-row items-center" style={{ gap: 8 }}>
          <Pressable
            onPress={onDecline}
            hitSlop={6}
            style={({ pressed }) => ({
              paddingHorizontal: 12,
              paddingVertical: 7,
              borderRadius: 999,
              backgroundColor: colors.surfaceSoft,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text className="text-xs font-bold text-ink-muted">Ignore</Text>
          </Pressable>
          <Pressable
            onPress={onAccept}
            hitSlop={6}
            style={({ pressed }) => ({
              paddingHorizontal: 14,
              paddingVertical: 7,
              borderRadius: 999,
              backgroundColor: colors.brand,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Text className="text-xs font-bold text-white">Accept</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

function FriendRow({
  friend,
  busy,
  onPress,
}: {
  friend: Friend;
  busy: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      className="flex-row px-5 py-3 border-b border-ink-line items-center bg-surface"
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <Avatar uri={friend.user.avatarUrl} size={44} userId={friend.user.id} />
      <View className="flex-1 ml-3">
        <Text className="text-base font-semibold text-ink" numberOfLines={1}>
          {friend.user.name}
        </Text>
        <Text className="text-xs text-ink-muted mt-0.5" numberOfLines={1}>
          {friend.user.level ? `${friend.user.level} · ` : ""}
          {friend.user.ratingCount > 0
            ? `${friend.user.rating.toFixed(1)}★ (${friend.user.ratingCount})`
            : "No ratings yet"}
        </Text>
      </View>
      {busy ? (
        <ActivityIndicator color={colors.brand} />
      ) : (
        <Ionicons name="chatbubble-outline" size={18} color={colors.inkMuted} />
      )}
    </Pressable>
  );
}
