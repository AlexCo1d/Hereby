// Start-time pickers built on WheelPicker.
//   • DateTimeWheels — Day / Hour / Minute, used for a post's earliest start.
//   • TimeWheels — Hour / Minute only, used for the flexible latest start
//     (which always sits on the same calendar day as the earliest start).
//
// Both are bounded: hours live in the 6 AM–10 PM activity window, minutes snap
// to 15, and nothing before `minStart` is offered. For DateTimeWheels the floor
// is EARLIEST_LEAD_MINS from now rounded UP to the next 15-minute mark, so a
// past (or about-to-be-past) start can never be picked. For TimeWheels the
// floor is the earliest start itself, so latest > earliest is guaranteed by the
// wheel rather than by a validation message.
import { useEffect, useMemo } from "react";
import { View, Text } from "react-native";
import { WheelPicker, WHEEL_ITEM_HEIGHT, WHEEL_VISIBLE_ROWS, type WheelItem } from "./WheelPicker";
import { colors } from "../../constants/theme";

const EARLIEST_HOUR = 6; // 6 AM — earliest a post may start
const LATEST_HOUR = 22; // 10 PM — latest a post may start (cap)
const MINUTE_STEP = 15;
const DAY_MS = 86400000;
/** Lead time before the first selectable slot — you can't post for "right now". */
const EARLIEST_LEAD_MINS = 10;
const DAYS_AHEAD = 7;

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * The earliest moment a post may start: now + EARLIEST_LEAD_MINS, rounded up to
 * the next 15-minute mark, then pushed into the 6 AM–10 PM window (a floor past
 * 10 PM rolls to 6 AM the next day).
 */
export function earliestStart(now: number = Date.now()): Date {
  const d = new Date(now + EARLIEST_LEAD_MINS * 60_000);
  d.setSeconds(0, 0);
  // setMinutes(60) rolls the hour over on its own.
  d.setMinutes(Math.ceil(d.getMinutes() / MINUTE_STEP) * MINUTE_STEP, 0, 0);
  if (d.getHours() < EARLIEST_HOUR) {
    d.setHours(EARLIEST_HOUR, 0, 0, 0);
  } else if (d.getHours() > LATEST_HOUR || (d.getHours() === LATEST_HOUR && d.getMinutes() > 0)) {
    d.setTime(startOfDay(d.getTime() + DAY_MS));
    d.setHours(EARLIEST_HOUR, 0, 0, 0);
  }
  return d;
}

function hourLabel(h: number): string {
  const ap = h < 12 ? "AM" : "PM";
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh} ${ap}`;
}

/** Day wheel: DAYS_AHEAD days starting at the floor's day (Today / Tomorrow / MM/DD). */
function dayItems(floor: Date): WheelItem[] {
  const base = startOfDay(floor.getTime());
  const today = startOfDay(Date.now());
  const out: WheelItem[] = [];
  for (let off = 0; off < DAYS_AHEAD; off++) {
    const d = new Date(base + off * DAY_MS);
    const fromToday = Math.round((startOfDay(d.getTime()) - today) / DAY_MS);
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const label = fromToday === 0 ? "Today" : fromToday === 1 ? "Tomorrow" : `${mm}/${dd}`;
    // Value is the absolute start-of-day so callers never have to know which
    // day index the wheel happens to begin at.
    out.push({ label, value: startOfDay(d.getTime()) });
  }
  return out;
}

/** Hours available on `day`, never earlier than the floor when day === floor's day. */
function hourItems(day: number, floor: Date): WheelItem[] {
  const sameDay = day === startOfDay(floor.getTime());
  // At the floor's own hour there is still a valid slot only if a 15-min mark
  // remains in it; earliestStart() already guarantees one, so >= is correct.
  const from = sameDay ? Math.max(EARLIEST_HOUR, floor.getHours()) : EARLIEST_HOUR;
  const out: WheelItem[] = [];
  for (let h = from; h <= LATEST_HOUR; h++) out.push({ label: hourLabel(h), value: h });
  return out;
}

/** 00/15/30/45, minus anything before the floor; at the 10 PM cap only :00. */
function minuteItems(day: number, hour: number, floor: Date): WheelItem[] {
  const atFloorHour = day === startOfDay(floor.getTime()) && hour === floor.getHours();
  const from = atFloorHour ? floor.getMinutes() : 0;
  const max = hour >= LATEST_HOUR ? 0 : 60 - MINUTE_STEP;
  const out: WheelItem[] = [];
  for (let m = from; m <= max; m += MINUTE_STEP) out.push({ label: String(m).padStart(2, "0"), value: m });
  return out;
}

/** Snap an arbitrary Date onto the wheels' grid, never below the floor. */
function clampToGrid(value: Date, floor: Date): { day: number; hour: number; minute: number } {
  const t = Math.max(value.getTime(), floor.getTime());
  const days = dayItems(floor);
  const wanted = startOfDay(t);
  const day = days.some((d) => d.value === wanted) ? wanted : days[days.length - 1].value;
  const hours = hourItems(day, floor);
  const rawHour = new Date(t).getHours();
  const hour = hours.some((h) => h.value === rawHour)
    ? rawHour
    : rawHour < hours[0].value
      ? hours[0].value
      : hours[hours.length - 1].value;
  const mins = minuteItems(day, hour, floor);
  const rawMinute = Math.round(new Date(t).getMinutes() / MINUTE_STEP) * MINUTE_STEP;
  const minute = mins.some((m) => m.value === rawMinute)
    ? rawMinute
    : rawMinute < mins[0].value
      ? mins[0].value
      : mins[mins.length - 1].value;
  return { day, hour, minute };
}

function compose(day: number, hour: number, minute: number): Date {
  const d = new Date(day);
  d.setHours(hour, minute, 0, 0);
  return d;
}

function WheelFrame({ headers, children }: { headers: string[]; children: React.ReactNode }) {
  const wheelHeight = WHEEL_ITEM_HEIGHT * WHEEL_VISIBLE_ROWS;
  const bandTop = Math.floor(WHEEL_VISIBLE_ROWS / 2) * WHEEL_ITEM_HEIGHT;
  return (
    <View>
      <View style={{ flexDirection: "row", justifyContent: "space-around", marginBottom: 4 }}>
        {headers.map((t) => (
          <Text
            key={t}
            style={{ fontSize: 12, fontWeight: "700", color: colors.inkMuted, letterSpacing: 0.3 }}
          >
            {t.toUpperCase()}
          </Text>
        ))}
      </View>
      <View style={{ height: wheelHeight }}>
        {/* Centre highlight band, shared by all wheels. */}
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: bandTop,
            height: WHEEL_ITEM_HEIGHT,
            borderTopWidth: 1,
            borderBottomWidth: 1,
            borderColor: colors.line,
            backgroundColor: colors.brandSoft,
            borderRadius: 8,
          }}
        />
        <View style={{ flexDirection: "row", justifyContent: "space-around" }}>{children}</View>
      </View>
    </View>
  );
}

/**
 * Day / Hour / Minute. Controlled by `value`; every scroll composes a new Date.
 * `floor` defaults to earliestStart() and is re-derived per render so a form
 * left open past its own floor still can't submit a stale time.
 */
export function DateTimeWheels({
  value,
  onChange,
  floor,
}: {
  value: Date;
  onChange: (d: Date) => void;
  floor?: Date;
}) {
  const min = useMemo(() => floor ?? earliestStart(), [floor]);
  const days = useMemo(() => dayItems(min), [min]);
  const { day, hour, minute } = clampToGrid(value, min);
  const hours = hourItems(day, min);
  const minutes = minuteItems(day, hour, min);

  // If `value` sat outside the grid (stale draft, crossed the floor), normalise
  // the form state once so it matches what the wheels show.
  useEffect(() => {
    const composed = compose(day, hour, minute);
    if (composed.getTime() !== value.getTime()) onChange(composed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, hour, minute]);

  const setDay = (i: number) => {
    const d = days[i].value;
    const { hour: h, minute: m } = clampToGrid(compose(d, hour, minute), min);
    onChange(compose(d, h, m));
  };
  const setHour = (i: number) => {
    const h = hours[i].value;
    const opts = minuteItems(day, h, min);
    const m = opts.some((x) => x.value === minute) ? minute : opts[0].value;
    onChange(compose(day, h, m));
  };
  const setMinute = (i: number) => onChange(compose(day, hour, minutes[i].value));

  return (
    <WheelFrame headers={["Day", "Hour", "Min"]}>
      <WheelPicker
        items={days}
        selectedIndex={Math.max(0, days.findIndex((d) => d.value === day))}
        onChange={setDay}
        width={110}
      />
      <WheelPicker
        items={hours}
        selectedIndex={Math.max(0, hours.findIndex((h) => h.value === hour))}
        onChange={setHour}
        width={90}
      />
      <WheelPicker
        items={minutes}
        selectedIndex={Math.max(0, minutes.findIndex((m) => m.value === minute))}
        onChange={setMinute}
        width={90}
      />
    </WheelFrame>
  );
}

/**
 * Hour / Minute only, pinned to `after`'s calendar day and to slots strictly
 * later than `after`. Used for the flexible latest-start window.
 */
export function TimeWheels({
  value,
  onChange,
  after,
}: {
  value: Date;
  onChange: (d: Date) => void;
  after: Date;
}) {
  // One step past `after` is the first legal latest-start — equal times would
  // mean "no flexibility at all", which is what leaving the box unchecked says.
  const min = useMemo(() => new Date(after.getTime() + MINUTE_STEP * 60_000), [after]);
  const day = startOfDay(after.getTime());
  const hours = hourItems(day, min);
  const hour = hours.some((h) => h.value === value.getHours())
    ? value.getHours()
    : value.getHours() < hours[0].value
      ? hours[0].value
      : hours[hours.length - 1].value;
  const minutes = minuteItems(day, hour, min);
  const snapped = Math.round(value.getMinutes() / MINUTE_STEP) * MINUTE_STEP;
  const minute = minutes.some((m) => m.value === snapped)
    ? snapped
    : snapped < minutes[0].value
      ? minutes[0].value
      : minutes[minutes.length - 1].value;

  useEffect(() => {
    const composed = compose(day, hour, minute);
    if (composed.getTime() !== value.getTime()) onChange(composed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, hour, minute]);

  const setHour = (i: number) => {
    const h = hours[i].value;
    const opts = minuteItems(day, h, min);
    const m = opts.some((x) => x.value === minute) ? minute : opts[0].value;
    onChange(compose(day, h, m));
  };

  return (
    <WheelFrame headers={["Hour", "Min"]}>
      <WheelPicker
        items={hours}
        selectedIndex={Math.max(0, hours.findIndex((h) => h.value === hour))}
        onChange={setHour}
        width={110}
      />
      <WheelPicker
        items={minutes}
        selectedIndex={Math.max(0, minutes.findIndex((m) => m.value === minute))}
        onChange={(i) => onChange(compose(day, hour, minutes[i].value))}
        width={110}
      />
    </WheelFrame>
  );
}

/** True when `after` leaves a later 15-min slot on its own day (10 PM cap). */
export function hasFlexRoom(after: Date): boolean {
  const min = new Date(after.getTime() + MINUTE_STEP * 60_000);
  if (startOfDay(min.getTime()) !== startOfDay(after.getTime())) return false;
  // 10 PM is the cap and only :00 is valid there, so 22:15 leaves no room.
  return min.getHours() < LATEST_HOUR || (min.getHours() === LATEST_HOUR && min.getMinutes() === 0);
}
