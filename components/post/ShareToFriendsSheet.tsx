// "Send to friends" — the in-app half of sharing a post.
//
// The existing Share button hands the link to the OS share sheet, which is the
// right tool for people who aren't on Hereby. This is for the ones who are, and
// specifically for the ones you've already done something with: they're the
// most likely to say yes and the hardest to reach, because finding an old chat
// thread by memory is worse than not bothering.
//
// Multi-select on purpose. The whole value is telling five people at once; a
// one-at-a-time flow would just be the chat inbox with extra steps.
import { useCallback, useEffect, useState } from "react";
import { View, Text, Pressable, ScrollView, Modal, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Avatar } from "../common/Avatar";
import { api } from "../../services/api";
import type { Friend } from "../../services/types";
import { colors } from "../../constants/theme";

type Props = {
  visible: boolean;
  postId: string;
  onClose: () => void;
  /** Called with how many messages actually went out, so the host screen can
   *  raise its own toast in its own wording. */
  onSent: (count: number) => void;
};

export function ShareToFriendsSheet({ visible, postId, onClose, onSent }: Props) {
  const [friends, setFriends] = useState<Friend[]>([]);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!visible) return;
    // Reset per open: a selection carried over from last time would send to
    // people the user has since forgotten they ticked.
    setPicked(new Set());
    setLoading(true);
    api
      .listFriends()
      .then(setFriends)
      .catch(() => setFriends([]))
      .finally(() => setLoading(false));
  }, [visible, postId]);

  const toggle = useCallback((id: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const send = useCallback(async () => {
    if (picked.size === 0 || sending) return;
    setSending(true);
    try {
      const count = await api.shareToFriends(postId, [...picked]);
      onSent(count);
      onClose();
    } catch {
      onSent(0);
      onClose();
    } finally {
      setSending(false);
    }
  }, [picked, postId, sending, onSent, onClose]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      {/* Scrim. Tapping it is the expected way out of a sheet. */}
      <Pressable
        style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.35)" }}
        onPress={onClose}
      />
      <View
        style={{
          backgroundColor: colors.surface,
          borderTopLeftRadius: 20,
          borderTopRightRadius: 20,
          paddingBottom: 28,
          maxHeight: "70%",
        }}
      >
        <View className="items-center pt-2.5 pb-1">
          <View
            style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: colors.line }}
          />
        </View>
        <View className="flex-row items-center justify-between px-5 pt-2 pb-3 border-b border-ink-line">
          <View className="flex-1">
            <Text className="text-lg font-bold text-ink">Send to friends</Text>
            <Text className="text-xs text-ink-muted mt-0.5">
              They'll get it as a message, with the link
            </Text>
          </View>
          <Pressable onPress={onClose} hitSlop={8} className="p-1">
            <Ionicons name="close" size={22} color={colors.inkMuted} />
          </Pressable>
        </View>

        {loading ? (
          <View className="py-12 items-center">
            <ActivityIndicator color={colors.brand} />
          </View>
        ) : friends.length === 0 ? (
          <View className="items-center px-8 py-10">
            <Ionicons name="people-outline" size={32} color={colors.line} />
            <Text className="text-sm font-bold text-ink mt-3">No friends yet</Text>
            <Text className="text-xs text-ink-muted mt-1.5 text-center leading-4">
              Finish an activity with someone and you can add each other from their profile.
              Then they'll show up here.
            </Text>
          </View>
        ) : (
          <ScrollView>
            {friends.map((f) => {
              const on = picked.has(f.user.id);
              return (
                <Pressable
                  key={f.user.id}
                  onPress={() => toggle(f.user.id)}
                  className="flex-row items-center px-5 py-2.5 border-b border-ink-line"
                  style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
                >
                  <Avatar uri={f.user.avatarUrl} size={40} />
                  <Text className="flex-1 ml-3 text-base font-semibold text-ink" numberOfLines={1}>
                    {f.user.name}
                  </Text>
                  <View
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 11,
                      borderWidth: on ? 0 : 1.5,
                      borderColor: colors.line,
                      backgroundColor: on ? colors.brand : "transparent",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    {on ? <Ionicons name="checkmark" size={14} color="white" /> : null}
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {friends.length > 0 ? (
          <View className="px-5 pt-3">
            <Pressable
              onPress={send}
              disabled={picked.size === 0 || sending}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                paddingVertical: 13,
                borderRadius: 999,
                backgroundColor: colors.brand,
                opacity: picked.size === 0 ? 0.4 : pressed ? 0.85 : 1,
              })}
            >
              {sending ? (
                <ActivityIndicator color="white" size="small" />
              ) : (
                <>
                  <Ionicons name="paper-plane" size={16} color="white" />
                  <Text className="text-white font-bold text-sm ml-2">
                    {picked.size === 0
                      ? "Pick someone"
                      : `Send to ${picked.size} ${picked.size === 1 ? "friend" : "friends"}`}
                  </Text>
                </>
              )}
            </Pressable>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}
