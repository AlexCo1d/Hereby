// "Add to calendar" link for an upcoming activity.
//
// Renders nothing at all on desktop or for anything already past — see
// services/calendar.ts#canAddToCalendar for why it's phone-only. The confirming
// toast matters more than usual here: on web the handoff is a file download,
// which on some browsers is a silent notification-shade entry, so without a
// line of text the tap looks like it did nothing.
import { useCallback, useState } from "react";
import { View, Text, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { addToCalendar, canAddToCalendar, type CalendarEvent } from "../../services/calendar";
import { colors } from "../../constants/theme";

export function AddToCalendarButton({ event }: { event: CalendarEvent }) {
  const [done, setDone] = useState(false);

  const onPress = useCallback(async () => {
    await addToCalendar(event).catch(() => {});
    setDone(true);
  }, [event]);

  if (!canAddToCalendar()) return null;
  if (new Date(event.startAt).getTime() <= Date.now()) return null;

  return (
    <View className="self-start">
      <Pressable onPress={onPress} className="flex-row items-center mt-1.5" hitSlop={8}>
        <Ionicons name="calendar-outline" size={15} color={colors.brand} />
        <Text className="text-sm font-semibold ml-1" style={{ color: colors.brand }}>
          Add to calendar
        </Text>
      </Pressable>
      {done ? (
        <Text className="text-[11px] text-ink-muted mt-0.5 leading-4">
          Opened in your calendar app — check your downloads if it didn't appear.
        </Text>
      ) : null}
    </View>
  );
}
