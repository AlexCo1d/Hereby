// "Add to calendar" for an upcoming activity.
//
// Deliberately dependency-free: expo-calendar would mean a native rebuild and a
// calendar-write permission prompt, for something both platforms already solve.
//
//   • Web (which is where Hereby actually runs): hand the browser a .ics file.
//     iOS Safari opens it straight into Calendar.app, Android Chrome offers
//     "open with Calendar", desktop drops it in Downloads where a double-click
//     imports it. One format, every platform.
//   • Native: no download folder to speak of, so open Google Calendar's event
//     template URL instead and let the OS route it to the app.
//
// Phone-only by request — nobody adds a pickup game to a desktop calendar from
// the machine they're not carrying — hence canAddToCalendar().
import { Linking, Platform } from "react-native";

export type CalendarEvent = {
  title: string;
  /** Free text. Newlines are fine; they're escaped on the way out. */
  description?: string;
  location?: string;
  /** ISO strings. */
  startAt: string;
  endAt: string;
  /** Deep link back into Hereby, appended to the description. */
  url?: string;
};

/** Phones only: iOS, Android, or any native build. Desktop browsers get nothing
 *  because the answer there is "not the device you'll have on you". */
export function canAddToCalendar(): boolean {
  if (Platform.OS === "ios" || Platform.OS === "android") return true;
  if (Platform.OS !== "web" || typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { maxTouchPoints?: number };
  const ua = nav.userAgent;
  if (/Android|iPhone|iPad|iPod/.test(ua)) return true;
  // iPadOS reports itself as a Mac; touch points are the only tell.
  return /Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1;
}

/** ICS wants UTC basic format: 20260801T143000Z. */
function icsStamp(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** RFC 5545 §3.3.11: escape \ ; , and turn real newlines into literal \n. */
function icsText(s: string): string {
  return s.replace(/([\\;,])/g, "\\$1").replace(/\r?\n/g, "\\n");
}

function buildIcs(e: CalendarEvent): string {
  const body = [e.description, e.url].filter(Boolean).join("\n\n");
  // CRLF line endings are not optional — Outlook and Calendar.app both reject
  // bare LF files.
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Hereby//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${Date.now()}-${Math.random().toString(36).slice(2)}@hereby`,
    `DTSTAMP:${icsStamp(new Date().toISOString())}`,
    `DTSTART:${icsStamp(e.startAt)}`,
    `DTEND:${icsStamp(e.endAt)}`,
    `SUMMARY:${icsText(e.title)}`,
    ...(body ? [`DESCRIPTION:${icsText(body)}`] : []),
    ...(e.location ? [`LOCATION:${icsText(e.location)}`] : []),
    "BEGIN:VALARM",
    "TRIGGER:-PT30M",
    "ACTION:DISPLAY",
    "DESCRIPTION:Reminder",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
}

function googleCalendarUrl(e: CalendarEvent): string {
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: e.title,
    dates: `${icsStamp(e.startAt)}/${icsStamp(e.endAt)}`,
    details: [e.description, e.url].filter(Boolean).join("\n\n"),
    location: e.location ?? "",
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

/** Hand the event to the OS. Resolves once it's been dispatched — there's no
 *  way to learn whether the user actually saved it. */
export async function addToCalendar(e: CalendarEvent): Promise<void> {
  if (Platform.OS !== "web") {
    await Linking.openURL(googleCalendarUrl(e));
    return;
  }
  const blob = new Blob([buildIcs(e)], { type: "text/calendar;charset=utf-8" });
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = `${e.title.replace(/[^\w\s-]/g, "").trim() || "hereby-event"}.ics`;
  // Safari ignores a link that was never in the document.
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Revoking immediately races Safari's own fetch of the blob.
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
