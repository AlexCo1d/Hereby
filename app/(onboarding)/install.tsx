// Final onboarding step: put Hereby on the Home Screen, and turn on the
// notifications that only exist once it's there.
//
// This is the last screen before the app proper, and it's here rather than
// buried in settings for one reason: Hereby is time-and-place bound. A join
// request answered six hours late is a missed pickup game. On iOS, Web Push
// simply does not exist outside an installed PWA — so "install" isn't a nice
// extra, it's the prerequisite for the product working at all.
//
// Nothing here is mandatory. `finishOnboarding` is called by every exit path
// (install, skip, or the auto-skip when there's nothing to ask for), because
// flipping that flag unmounts this whole route group — so it has to be the very
// last thing any path does.
import { useCallback, useEffect, useState } from "react";
import { View, Text, ScrollView, Pressable, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { Button } from "../../components/common/Button";
import { colors } from "../../constants/theme";
import { takePendingDeepLink } from "../../services/deepLink";
import {
  canPromptInstall,
  installSteps,
  installTarget,
  promptInstall,
  type InstallTarget,
} from "../../services/pwaInstall";
import { enablePush, getPushState, type PushState } from "../../services/webPush";
import { useAuth } from "../../stores/auth";

export default function InstallScreen() {
  const { interests, radius } = useLocalSearchParams<{ interests?: string; radius?: string }>();
  const finishOnboarding = useAuth((s) => s.finishOnboarding);

  const [target, setTarget] = useState<InstallTarget>("none");
  const [push, setPush] = useState<PushState>("unsupported");
  const [oneTap, setOneTap] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);

  const done = useCallback(() => {
    finishOnboarding({
      interestIds: interests ? interests.split(",").filter(Boolean) : [],
      radiusMiles: Number(radius) || 5,
    });
    // Someone who signed up from a shared activity link lands back on it.
    router.replace((takePendingDeepLink() ?? "/(tabs)/discover") as any);
  }, [finishOnboarding, interests, radius]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const t = installTarget();
      const p = await getPushState();
      if (!alive) return;
      // Already installed and already subscribed — or a browser that can do
      // neither. Don't make people tap through a screen with nothing to offer.
      if (t === "none" && (p === "on" || p === "unsupported")) {
        done();
        return;
      }
      setTarget(t);
      setPush(p);
      setOneTap(canPromptInstall());
      setReady(true);
    })();
    return () => {
      alive = false;
    };
  }, [done]);

  const onInstall = useCallback(async () => {
    setBusy(true);
    const installed = await promptInstall();
    if (installed) setTarget("none");
    setOneTap(canPromptInstall());
    setBusy(false);
  }, []);

  const onEnablePush = useCallback(async () => {
    setBusy(true);
    // Straight from the gesture — Chrome and Safari both drop a permission
    // request that isn't inside one.
    setPush(await enablePush());
    setBusy(false);
  }, []);

  if (!ready) {
    return (
      <SafeAreaView className="flex-1 bg-surface items-center justify-center">
        <ActivityIndicator color={colors.brand} />
      </SafeAreaView>
    );
  }

  const steps = installSteps(target);
  const showInstall = target !== "none";

  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["top", "bottom"]}>
      <View className="px-5 pt-3 pb-4 bg-brand">
        <Text className="text-xl font-bold text-white">One last thing</Text>
        <Text className="text-xs text-white/90 mt-1 leading-4">
          Hereby runs on things happening near you in the next few hours. Put it on your Home Screen
          so you hear about them in time.
        </Text>
      </View>

      <ScrollView className="flex-1 px-5" contentContainerStyle={{ paddingBottom: 24 }}>
        {showInstall ? (
          <Card
            icon="phone-portrait-outline"
            title="Add Hereby to your Home Screen"
            body={
              target === "ios"
                ? "It opens full-screen, without the browser bars — and it's the only way iPhone will deliver notifications to you."
                : "It opens in its own window and launches like any other app. No app store, no download."
            }
          >
            {oneTap ? (
              <ActionButton
                icon="download-outline"
                label="Install Hereby"
                busy={busy}
                onPress={onInstall}
              />
            ) : (
              <View className="mt-2.5">
                {steps.map((s, i) => (
                  <Step key={i} n={i + 1} text={s} />
                ))}
              </View>
            )}
          </Card>
        ) : null}

        {push === "on" ? (
          <Card
            icon="checkmark-circle-outline"
            title="Notifications are on"
            body="Requests, confirmations and check-in reminders will reach you even when Hereby isn't open."
          />
        ) : push === "blocked" ? (
          <Card
            icon="notifications-off-outline"
            title="Notifications are blocked"
            body="You've turned these off for Hereby in this browser. Open the padlock in the address bar and allow notifications — only your browser can undo it."
          />
        ) : push === "needs_install" ? (
          <Card
            icon="notifications-outline"
            title="Then turn on notifications"
            body="Once Hereby is on your Home Screen, open it from there and you'll be asked to allow notifications. Tap Allow — that's what puts requests and check-in reminders in your notification centre."
          >
            <View className="mt-2.5">
              <Step n={1} text="Open Hereby from your Home Screen" />
              <Step n={2} text="Tap “Allow” when it asks about notifications" />
              <Step n={3} text="You can change this later in Profile → Notifications" />
            </View>
          </Card>
        ) : push === "off" ? (
          <Card
            icon="notifications-outline"
            title="Turn on notifications"
            body="Join requests, confirmations and check-in reminders land in your notification centre — even when Hereby isn't open. Nothing else, ever."
          >
            <ActionButton
              icon="notifications-outline"
              label="Turn on notifications"
              busy={busy}
              onPress={onEnablePush}
            />
          </Card>
        ) : null}

        <Text className="text-[11px] text-ink-muted mt-4 leading-4">
          You can do both of these later from Profile → Notifications.
        </Text>
      </ScrollView>

      <View className="px-5 py-4">
        <View className="flex-row items-center justify-end mb-2">
          <Pressable onPress={done}>
            <Text className="text-ink-muted text-sm">Skip for now</Text>
          </Pressable>
        </View>
        <Button label="Start exploring" variant="primary" onPress={done} />
      </View>
    </SafeAreaView>
  );
}

function Card({
  icon,
  title,
  body,
  children,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  body: string;
  children?: React.ReactNode;
}) {
  return (
    <View
      className="mt-4 rounded-2xl px-4 py-3.5"
      style={{ backgroundColor: "rgba(255,107,53,0.09)" }}
    >
      <View className="flex-row items-start">
        <Ionicons name={icon} size={18} color={colors.brand} />
        <View className="flex-1 ml-2.5">
          <Text className="text-sm font-bold text-ink">{title}</Text>
          <Text className="text-xs text-ink-muted mt-1 leading-4">{body}</Text>
          {children}
        </View>
      </View>
    </View>
  );
}

function ActionButton({
  icon,
  label,
  busy,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  label: string;
  busy: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      style={({ pressed }) => ({
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        marginTop: 10,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 999,
        backgroundColor: colors.brand,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      {busy ? (
        <ActivityIndicator color="white" size="small" />
      ) : (
        <>
          <Ionicons name={icon} size={14} color="white" />
          <Text className="text-white text-xs font-bold ml-1.5">{label}</Text>
        </>
      )}
    </Pressable>
  );
}

function Step({ n, text }: { n: number; text: string }) {
  return (
    <View className="flex-row items-center mt-1.5">
      <View
        style={{
          width: 18,
          height: 18,
          borderRadius: 9,
          backgroundColor: colors.brand,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ color: "white", fontSize: 10, fontWeight: "700" }}>{n}</Text>
      </View>
      <Text className="text-xs text-ink ml-2 flex-1 leading-4">{text}</Text>
    </View>
  );
}
