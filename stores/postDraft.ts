// Persisted scratchpad for the post composer.
//
// Closing the composer (the X, a back gesture, an app kill) must not throw away
// what someone typed — the draft is only dropped once the post actually reaches
// the backend. Two independent slots because Discover's "+" and the Events
// tab's "+" compose different things and shouldn't overwrite each other.
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";

import type { PostKind, PostFormat, PostSkillMode, PriceMode, TipKind } from "../services/types";
import type { LatLng } from "../services/types";

export type PostDraft = {
  kind: PostKind;
  format: PostFormat;
  category: string;
  tags: string[];
  title: string;
  desc: string;
  skillMode: PostSkillMode;
  skillLevel: number;
  /** ISO. Re-clamped by the wheels if it has gone stale. */
  startAt: string;
  durationMins: number;
  flexible: boolean;
  latestStartAt: string;
  seats: number;
  minToStart: number;
  priceMode: PriceMode;
  priceText: string;
  budgetText: string;
  feeText: string;
  /** Optional — drafts saved before Karma existed simply don't have these. */
  tips?: TipKind[];
  paymentNote?: string;
  location: LatLng;
  locationLabel: string;
};

export type DraftSlot = "post" | "event";

type State = {
  drafts: Partial<Record<DraftSlot, PostDraft>>;
  saveDraft: (slot: DraftSlot, draft: PostDraft) => void;
  clearDraft: (slot: DraftSlot) => void;
};

export const usePostDraft = create<State>()(
  persist(
    (set) => ({
      drafts: {},
      saveDraft: (slot, draft) => set((s) => ({ drafts: { ...s.drafts, [slot]: draft } })),
      clearDraft: (slot) =>
        set((s) => {
          const next = { ...s.drafts };
          delete next[slot];
          return { drafts: next };
        }),
    }),
    {
      name: "hereby.postDraft",
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({ drafts: s.drafts }),
    },
  ),
);
