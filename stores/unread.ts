// Unread badge state for the Message tab and its Notification / Chat sub-tabs.
//
// Holds the two counts driving the orange dots. `refresh()` re-reads them from
// the api (cheap enough to poll). Screens call refresh() after they mark
// something read; the tab layout polls on an interval so a cross-user event
// (someone replies to your note, someone pings you from the venue) lights the
// dot without a manual reload.
//
// The same poll is also where OS-level notifications come from on the web: when
// the unread count climbs we look at what actually arrived and raise a browser
// notification for it. There's no push infrastructure, so this only works while
// a tab is open — see services/webNotify.ts.
import { create } from "zustand";
import { api } from "../services/api";
import { notificationPredicate } from "../services/types";
import { canWebNotify, showWebNotification } from "../services/webNotify";

type UnreadState = {
  /** Number of chat threads with unread messages. */
  chat: number;
  /** Number of unread notifications. */
  notifications: number;
  refresh: () => Promise<void>;
};

/** Notification ids we've already raised an OS popup for. */
const announced = new Set<string>();
/** False until the first successful read. The first read only SEEDS `announced`
 *  — otherwise opening the app with five old unread items would fire five
 *  popups for things the user already knows about. */
let primed = false;

const ORDER_KINDS = new Set(["order_request", "order_accepted", "checkin_open", "order_cancelled", "nudge"]);

async function announceNew(): Promise<void> {
  let list;
  try {
    list = await api.listNotifications();
  } catch {
    return;
  }
  // Oldest first, so a burst arrives in the order it happened.
  const unread = list.filter((n) => !n.read).reverse();
  for (const n of unread) {
    if (announced.has(n.id)) continue;
    announced.add(n.id);
    if (!primed) continue;
    // Same two lines the in-app row and the OS push show, in the same order:
    // who + what on top, where + detail underneath. `postTitle` is a server-side
    // join and comes back empty for a post that's since been deleted, so the
    // second line falls back to the excerpt alone rather than reading
    // "undefined · …".
    showWebNotification(`${n.actor.name} ${notificationPredicate(n.kind)}`, {
      body: n.postTitle ? `${n.postTitle} · ${n.excerpt}` : n.excerpt,
      tag: n.id,
      href:
        n.kind === "rating_received"
          ? `/ratings/${n.userId}?direction=received`
          : n.kind === "friend_request"
            ? "/chat?tab=friends"
            : n.kind === "friend_accepted"
              ? `/user/${n.actor.id}`
              : ORDER_KINDS.has(n.kind) && n.orderId
                ? `/order/${n.orderId}`
                : `/provider/${n.postId}`,
    });
  }
  primed = true;
}

export const useUnread = create<UnreadState>((set, get) => ({
  chat: 0,
  notifications: 0,
  refresh: async () => {
    try {
      const c = await api.getUnreadCounts();
      const grew = c.notifications > get().notifications;
      set({ chat: c.chat, notifications: c.notifications });
      // Only pay for the extra fetch when there's something new to describe (or
      // on the very first read, which just seeds the seen-set).
      if (canWebNotify() && (grew || !primed)) await announceNew();
    } catch {
      // Transient (offline / auth not ready) — keep the last known counts.
    }
  },
}));
