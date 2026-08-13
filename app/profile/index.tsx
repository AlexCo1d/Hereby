import { useCallback, useEffect, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  Pressable,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { RatingTiles } from "../../components/profile/RatingTiles";
import { InterestPicker } from "../../components/common/InterestPicker";
import { AvatarNameEditor } from "../../components/common/AvatarNameEditor";
import { Toast } from "../../components/common/Toast";
import { useAuth } from "../../stores/auth";
import {
  disablePush,
  enablePush,
  getPushState,
  type PushState,
} from "../../services/webPush";
import { colors } from "../../constants/theme";

export default function ProfileScreen() {
  const user = useAuth((s) => s.user);
  const updateProfile = useAuth((s) => s.updateProfile);
  const addCustomTag = useAuth((s) => s.addCustomTag);
  const removeCustomTag = useAuth((s) => s.removeCustomTag);
  const setTagLevel = useAuth((s) => s.setTagLevel);
  const tagLevels = useAuth((s) => s.user?.tagLevels ?? {});
  const logout = useAuth((s) => s.logout);
  const insets = useSafeAreaInsets();

  const [bioDraft, setBioDraft] = useState(user?.bio ?? "");
  const [nameDraft, setNameDraft] = useState(user?.name ?? "");
  const [avatarDraft, setAvatarDraft] = useState(user?.avatarUrl ?? "");
  const [selectedInterests, setSelectedInterests] = useState<Set<string>>(
    new Set(user?.interestIds ?? []),
  );
  // Bumped on each successful save so the "Saved" toast replays.
  const [savedToken, setSavedToken] = useState(0);

  // OS-level notifications for THIS device. The card in the Notification tab is
  // the discovery path; this row is the permanent one, and the only place to
  // turn them back off.
  const [push, setPush] = useState<PushState>("unsupported");
  useEffect(() => {
    getPushState().then(setPush);
  }, []);
  const onTogglePush = useCallback(async () => {
    setPush(push === "on" ? await disablePush() : await enablePush());
  }, [push]);

  if (!user) {
    return (
      <SafeAreaView className="flex-1 bg-surface" edges={["top"]}>
        <Text className="text-center mt-12 text-ink-muted">Not signed in</Text>
      </SafeAreaView>
    );
  }

  const toggleInterest = (id: string) => {
    const next = new Set(selectedInterests);
    next.has(id) ? next.delete(id) : next.add(id);
    setSelectedInterests(next);
  };

  const save = () => {
    if (nameDraft.trim().length < 2) {
      Alert.alert("Add a name", "Enter a display name (at least 2 characters).");
      return;
    }
    updateProfile({
      name: nameDraft.trim(),
      avatarUrl: avatarDraft,
      bio: bioDraft,
      interestIds: Array.from(selectedInterests),
    });
    setSavedToken((n) => n + 1);
  };

  const onLogout = () => {
    // Skip the native confirm dialog on web (which doesn't render Alert
    // buttons), but still gate native with a confirmation.
    const doIt = () => {
      logout();
      router.replace("/(auth)/login" as any);
    };
    if (typeof window !== "undefined" && (window as any).confirm) {
      if ((window as any).confirm("Log out of Hereby?")) doIt();
    } else {
      Alert.alert("Log out", "Are you sure?", [
        { text: "Cancel", style: "cancel" },
        { text: "Log out", style: "destructive", onPress: doIt },
      ]);
    }
  };

  const verified = user.mode === "verified";

  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["top"]}>
      {/* Header */}
      <View className="px-4 pt-2 pb-2 flex-row items-center border-b border-ink-line">
        <Pressable onPress={() => router.back()} className="p-1 mr-2">
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </Pressable>
        <Text className="text-lg font-bold text-ink flex-1">Profile</Text>
        <Pressable onPress={save} className="px-3 py-1">
          <Text className="text-brand font-semibold">Save</Text>
        </Pressable>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 40 }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {/* Identity card — editable avatar + name */}
        <View className="items-center pt-6 pb-4 px-5">
          <AvatarNameEditor
            name={nameDraft}
            avatarUrl={avatarDraft}
            seed={user.email || user.id}
            userId={user.id}
            onChangeName={setNameDraft}
            onChangeAvatar={setAvatarDraft}
          />

          <View className="flex-row items-center mt-3">
            {verified ? (
              <View className="flex-row items-center bg-brand-100 rounded-full px-2 py-0.5">
                <Ionicons name="shield-checkmark" size={12} color={colors.brand} />
                <Text className="text-[10px] font-semibold ml-1" style={{ color: colors.brand }}>
                  .edu verified
                </Text>
              </View>
            ) : (
              <View className="flex-row items-center bg-surface-soft rounded-full px-2 py-0.5">
                <Ionicons name="eye-outline" size={12} color={colors.inkMuted} />
                <Text className="text-[10px] font-semibold ml-1 text-ink-muted">browse-only</Text>
              </View>
            )}
          </View>
          <Text className="text-xs text-ink-muted mt-1">{user.email}</Text>

          {/* Two rating scores per spec 0.7. Both tap through to the reviews
              behind the number (see components/profile/RatingTiles). */}
          <RatingTiles
            userId={user.id}
            received={user.ratingReceived}
            receivedCount={user.ratingReceivedCount}
            given={user.ratingGiven}
            givenCount={user.ratingGivenCount}
            isSelf
          />
        </View>

        {/* Bio */}
        <Section title="Bio">
          <TextInput
            multiline
            value={bioDraft}
            onChangeText={setBioDraft}
            placeholder="A few words about you — what you're into, what level you play at, etc."
            placeholderTextColor={colors.inkMuted}
            className="text-ink text-sm"
            style={{
              minHeight: 80,
              textAlignVertical: "top",
              backgroundColor: colors.surfaceSoft,
              borderRadius: 12,
              padding: 12,
            }}
          />
        </Section>

        {/* Interests + custom tags — unified manager (same as onboarding).
            Interests are committed on Save; custom tags persist immediately. */}
        <Section
          title="Interests & tags"
          subtitle="Tap to toggle interests. These power who you get matched with."
        >
          <InterestPicker
            compact
            selectedInterestIds={Array.from(selectedInterests)}
            onToggleInterest={toggleInterest}
            customTags={user.customTags}
            onAddCustomTag={addCustomTag}
            onRemoveCustomTag={removeCustomTag}
            tagLevels={tagLevels}
            onSetTagLevel={setTagLevel}
          />
        </Section>

        {/* Account */}
        <Section title="Account">
          <Row
            icon="location-outline"
            label={`Local area: ${user.radiusMiles} mi radius`}
            onPress={() => router.push("/settings/area" as any)}
          />
          <Row icon="school-outline" label={`Campus: ${user.campusId.toUpperCase()}`} />
          {/* Hidden where there's nothing to offer — a browser with no push
              support, or an iPhone still in a tab (which gets step-by-step
              install instructions in the Notification tab instead). */}
          {push === "on" || push === "off" ? (
            <Row
              icon={push === "on" ? "notifications" : "notifications-off-outline"}
              label={
                push === "on"
                  ? "Notifications on for this device"
                  : "Turn on notifications for this device"
              }
              onPress={onTogglePush}
            />
          ) : null}
          <Row icon="log-out-outline" label="Log out" danger onPress={onLogout} />
        </Section>
      </ScrollView>
      </KeyboardAvoidingView>

      {savedToken > 0 ? (
        <Toast message="Saved" token={savedToken} onHide={() => setSavedToken(0)} />
      ) : null}
    </SafeAreaView>
  );
}

function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <View className="px-5 pt-5">
      <Text className="text-base font-bold text-ink">{title}</Text>
      {subtitle ? <Text className="text-xs text-ink-muted mt-1 mb-2">{subtitle}</Text> : null}
      <View className="mt-2">{children}</View>
    </View>
  );
}

function Row({
  icon,
  label,
  danger,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  danger?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      className="flex-row items-center py-3 border-b border-ink-line"
    >
      <Ionicons name={icon} size={18} color={danger ? "#E5484D" : colors.ink} />
      <Text className={`ml-3 text-sm ${danger ? "text-red-500" : "text-ink"}`}>{label}</Text>
      <View className="flex-1" />
      {onPress ? <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} /> : null}
    </Pressable>
  );
}
