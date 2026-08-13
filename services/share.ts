// Sharing an activity as a link.
//
// The link points at the ordinary detail route, which is deliberately NOT
// behind the auth guard (see app/_layout.tsx): a recipient who isn't signed in
// still sees the full activity read-only, with a prompt to sign up before they
// can join. That keeps one screen as the single source of truth instead of a
// second "public" copy that would drift.
import { Platform, Share } from "react-native";

/** Where a shared link should point when the app can't read it off the page
 *  (i.e. on native). Overridable so a preview/staging deploy shares its own
 *  origin rather than production's. */
const WEB_ORIGIN = process.env.EXPO_PUBLIC_WEB_ORIGIN ?? "https://herebyhub.com";

/** What actually happened, so the caller can word its own feedback. */
export type ShareOutcome =
  /** Handed to the OS/browser share sheet — the user takes it from there. */
  | "shared"
  /** No share sheet available, so the URL went to the clipboard instead. */
  | "copied"
  /** Neither worked; the caller should show the URL so it can be copied by hand. */
  | "failed";

export function activityUrl(postId: string): string {
  const origin =
    Platform.OS === "web" && typeof window !== "undefined"
      ? window.location.origin
      : WEB_ORIGIN;
  return `${origin}/provider/${postId}`;
}

// Sharing used to send a bare URL, so a recipient saw nothing but
// "Hereby / herebyhub.com" in their Messages thread and had to open the
// link to find out what it even was. These lines give the message a voice and
// say what's being asked, so the link is the *proof* rather than the whole pitch.
//
// Written to survive being read out of context by someone who has never heard of
// the app: no in-jokes, no assumed knowledge, one clear ask each. Kept short —
// iMessage/WhatsApp put a link preview card directly under the text, so a long
// paragraph just pushes the card off-screen.

/** Sharing your OWN post — you're recruiting, so these ask for company. */
const MINE_TEMPLATES = [
  "Need some backup for my latest post on Hereby! Who's free to jump in and save the day? 🚀👇",
  "Just posted this on Hereby and I could really use one more person. Any takers? 🙌👇",
  "Putting this out there on Hereby — one spot open, first to claim it wins 👇",
  "Made a plan on Hereby but it's no fun solo. Come through? 🎯👇",
  "Looking for a partner in crime for this one on Hereby. You in? 😄👇",
  "Hereby post is live — I'll be there either way, but it's better with you 👇",
] as const;

/** Sharing SOMEONE ELSE'S post — you're passing on a find, not recruiting. */
const THEIRS_TEMPLATES = [
  "Found this on Hereby and instantly thought of you. Worth a look 👀👇",
  "Someone near campus is looking for people for this — might be your thing 👇",
  "This popped up on Hereby and there's still room. Go grab it 🏃👇",
  "Spotted on Hereby — seems like exactly your kind of plan 👇",
  "Not mine, but this one on Hereby looks too good to leave empty 👇",
] as const;

/** Pick a line from `list`, keyed on the post id so the same activity always
 *  shares with the same wording. Re-sharing the same thing twice with different
 *  copy reads like a bot; it should read like a person repeating themselves. */
function pickTemplate(list: readonly string[], postId: string): string {
  let h = 0;
  for (let i = 0; i < postId.length; i++) h = (h * 31 + postId.charCodeAt(i)) >>> 0;
  return list[h % list.length];
}

/** The full message body: one line of copy, then the link on its own line —
 *  which is what makes chat apps render the link-preview card underneath. */
export function shareMessage(postId: string, isMine: boolean): string {
  const line = pickTemplate(isMine ? MINE_TEMPLATES : THEIRS_TEMPLATES, postId);
  return `${line}\n${activityUrl(postId)}`;
}

/** Share an activity. Resolves with what happened rather than throwing, since
 *  every outcome here is a normal one the UI has to report differently.
 *
 *  `isMine` only picks which set of copy to use — recruiting for your own post
 *  reads very differently from forwarding someone else's. */
export async function shareActivity(
  postId: string,
  title: string,
  isMine = false,
): Promise<ShareOutcome> {
  const url = activityUrl(postId);
  const message = shareMessage(postId, isMine);

  if (Platform.OS !== "web") {
    try {
      // On iOS `message` is ignored when `url` is set, so the URL is left out of
      // the options and carried inside the message text instead — that way the
      // copy survives on iOS and Android alike.
      await Share.share({ message, title });
      return "shared";
    } catch {
      return "failed";
    }
  }

  // navigator.share exists on mobile browsers and recent desktop Safari/Edge.
  // It rejects on cancel, which is not a failure worth reporting.
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator) : undefined;
  if (nav?.share) {
    try {
      // `text` + `url` as separate fields: targets that render a preview card
      // (Messages, WhatsApp) want the URL identified, and they place the text
      // above it — which is the layout we're after anyway.
      await nav.share({ title, text: shareMessage(postId, isMine).split("\n")[0], url });
      return "shared";
    } catch {
      return "shared";
    }
  }
  // Desktop Chrome/Edge have no share sheet, so the clipboard IS the share.
  // Copy the whole message, not just the URL — otherwise pasting into a chat
  // reproduces exactly the bare-link problem this copy exists to fix.
  return (await copyText(message)) ? "copied" : "failed";
}

/** Clipboard write with the two fallbacks web needs:
 *  `navigator.clipboard` is unavailable outside a secure context and rejects
 *  inside an iframe (our own preview included); the hidden-textarea +
 *  execCommand route still works there, but only during a user gesture. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to execCommand
  }
  if (typeof document === "undefined") return false;
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
