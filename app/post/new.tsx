// Compose a Post.
//   • Kind (Offering / Looking for) and Format (one-on-one / activity / event)
//     are both explicit choices — format is NOT derived from the seat count.
//   • Category is free text and is the primary term matched against people's
//     tags/interests; free-form tags widen the search surface.
//   • Start time uses a real OS date+time picker (with HTML datetime-local on
//     web), not preset chips.
//   • Duration is a slider in 15-min increments up to 4h.
//   • Seats is a +/- stepper, shown only for group formats.
//   • Location supports both pan-the-map and a Nominatim text search.
//   • Matching mode is gone — both auto and manual paths are always allowed
//     by the system; the UX detail of "who approves who" is handled later in
//     the order flow, not at post time.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  ScrollView,
  Pressable,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Modal,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import Slider from "@react-native-community/slider";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { Button } from "../../components/common/Button";
import { NumberStepper } from "../../components/common/NumberStepper";
import {
  DateTimeWheels,
  TimeWheels,
  earliestStart,
  hasFlexRoom,
} from "../../components/common/DateTimeWheels";
import { AddressAutocomplete } from "../../components/common/AddressAutocomplete";
import { LocateButton } from "../../components/common/LocateButton";
import { OSMMap } from "../../components/map/OSMMap";
import { ClusterPanel } from "../../components/post/ClusterPanel";
import { ShareToFriendsSheet } from "../../components/post/ShareToFriendsSheet";
import { reverseGeocode } from "../../services/geocode";

import { api } from "../../services/api";
import { notify } from "../../services/notify";
import { useAuth } from "../../stores/auth";
import { usePostDraft, type DraftSlot, type PostDraft } from "../../stores/postDraft";
import { UCF_CENTER, INTERESTS } from "../../services/mock/data";
import { categoryVisual } from "../../services/categoryVisuals";
import type {
  LatLng,
  Post,
  User,
  PostKind,
  PostFormat,
  PostSkillMode,
  PriceMode,
  TipKind,
} from "../../services/types";
import {
  KARMA_COIN,
  KARMA_COLOR,
  MAX_POST_TAGS,
  PAID_TAG_COLOR,
  PAYMENT_DISCLAIMER,
  SKILL_LEVELS,
  TIP_OPTIONS,
  describeSkillRequirement,
  formatDuration,
  isPostIncoming,
  isPostStarted,
  karmaPointsFor,
  karmaPointsLabel,
  postDurationMins,
  postKindMeta,
  resolvePriceMode,
  tipMeta,
} from "../../services/types";
import { colors } from "../../constants/theme";

// Cap the title so it renders in full on a compact Discover card row. Longer
// context belongs in the (optional) description.
const TITLE_MAX = 60;

// Default start: an hour out, but never before the wheels' own floor (now+10min
// snapped up to the next 15). earliestStart() also handles the 6 AM–10 PM
// window, so a late-night compose opens on tomorrow morning.
function defaultStart() {
  const floor = earliestStart();
  const hourOut = earliestStart(Date.now() + 60 * 60 * 1000);
  return hourOut.getTime() > floor.getTime() ? hourOut : floor;
}

// The default latest-start when flexibility is switched on: 2h of leeway, or
// whatever room is left before the 10 PM cap.
function defaultLatestStart(start: Date): Date {
  const wanted = new Date(start.getTime() + 2 * 60 * 60 * 1000);
  const capped = new Date(start);
  capped.setHours(22, 0, 0, 0);
  return wanted.getTime() < capped.getTime() ? wanted : capped;
}

function fmtClock(d: Date): string {
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

// ── Pre-publish recommendations ───────────────────────────────────────────
// Before a post goes live we show what already exists nearby that would scratch
// the same itch — often joining someone beats waiting for takers.
const RECO_COUNT = 5;

const norm = (s: string) => s.trim().toLowerCase();

function distanceMiles(a: LatLng, b: LatLng): number {
  const R = 3958.8;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** How close another post's subject is to the one being composed, 0–1. An exact
 *  category hit leads, then a category that appears in the other side's tags,
 *  then plain tag overlap (Jaccard). 0 ⇒ unrelated, never recommended — this is
 *  the "同类别" gate. Graded on purpose: the backend's own tag term is binary,
 *  which can't tell "Tennis + doubles" from merely "Tennis". */
function topicScore(mine: { category: string; tags: string[] }, other: Post): number {
  const myCat = norm(mine.category);
  const myTags = new Set(mine.tags.map(norm).filter(Boolean));
  const theirCat = norm(other.category ?? "");
  const theirTags = new Set((other.tags ?? []).map(norm).filter(Boolean));

  let base = 0;
  if (myCat && myCat === theirCat) base = 1;
  else if ((myCat && theirTags.has(myCat)) || (theirCat && myTags.has(theirCat))) base = 0.7;

  let shared = 0;
  myTags.forEach((t) => {
    if (theirTags.has(t)) shared += 1;
  });
  const union = new Set([...myTags, ...theirTags]).size;
  const jaccard = union > 0 ? shared / union : 0;

  // With a category hit the tag overlap only refines the ranking; without one
  // it's the sole evidence the two posts are about the same thing.
  return Math.min(1, base > 0 ? base * 0.8 + jaccard * 0.2 : jaccard);
}

/** Offer ↔ seek is the pairing that actually produces an order; two offers
 *  rarely help each other. "Partner" wants another partner post. */
function kindFit(mine: PostKind, other: PostKind): number {
  if (mine === "partner" || other === "partner") return mine === other ? 1 : 0.6;
  return mine === other ? 0.3 : 1;
}

export default function NewPostScreen() {
  const insets = useSafeAreaInsets();
  const { height: winHeight } = useWindowDimensions();
  const user = useAuth((s) => s.user);
  // When `editPostId` is present we're editing an existing post: prefill the
  // form from it and PATCH on submit instead of creating.
  const { editPostId, mode } = useLocalSearchParams<{ editPostId?: string; mode?: string }>();
  const isEditing = !!editPostId;
  // Events tab enters with ?mode=event: the post is locked to the `event` format,
  // the kind picker (offer / seek / partner) is hidden because the creator is
  // always the host, and it surfaces in the Events tab. Discover's "+" enters
  // WITHOUT this → only one-on-one / group formats are offered there.
  const eventMode = mode === "event";
  const defaultCenter = {
    lat: user?.centerLat ?? UCF_CENTER.lat,
    lng: user?.centerLng ?? UCF_CENTER.lng,
  };
  const radiusMiles = user?.radiusMiles ?? 5;

  // Spec 0.1 — dual-role accounts. Default "offer" because that's the more
  // common starting point (host running an activity); flipping to "seek"
  // turns the post into "I'm looking for someone to do X with me".
  const [kind, setKind] = useState<PostKind>("offer");
  // Format is explicit now (not seat-count derived). Changing it adjusts the
  // seats stepper: one_on_one locks to 1, group formats default to 2.
  const [format, setFormat] = useState<PostFormat>(eventMode ? "event" : "one_on_one");
  // Free-text activity category (e.g. "Tennis", "Study group"). It's the
  // primary matching term — it feeds the post's search surface and is matched
  // against people's tags/interests. No fixed list; the user types their own,
  // but we suggest from the shared interest universe so categories line up with
  // the tags people actually carry (better matching).
  const [category, setCategory] = useState("");
  const categorySuggestions = useMemo(() => {
    const q = category.trim().toLowerCase();
    if (!q) return [];
    const out: string[] = [];
    for (const t of INTERESTS) {
      if (t.label.toLowerCase() === q) continue; // already an exact match — hide
      if (t.label.toLowerCase().includes(q)) out.push(t.label);
      if (out.length >= 6) break;
    }
    return out;
  }, [category]);
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState("");
  const [title, setTitle] = useState("");

  const addTag = () => {
    const clean = tagDraft.trim();
    if (!clean) return;
    if (tags.length >= MAX_POST_TAGS) {
      notify("That's enough tags", `You can add up to ${MAX_POST_TAGS}.`);
      return;
    }
    // Case-insensitive de-dupe.
    if (tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setTagDraft("");
      return;
    }
    setTags([...tags, clean]);
    setTagDraft("");
  };
  const removeTag = (t: string) => setTags(tags.filter((x) => x !== t));
  // Skill-level matching requirement (spec: leveled-tag matching). "any" = no
  // requirement; otherwise skillLevel + mode (exact / min = up-compatible /
  // max = down-compatible).
  const [skillMode, setSkillMode] = useState<PostSkillMode>("any");
  const [skillLevel, setSkillLevel] = useState(2);
  const [desc, setDesc] = useState("");
  const [startAt, setStartAt] = useState<Date>(defaultStart);
  const [durationMins, setDurationMins] = useState(60);
  // Flexible start window: the author is free anywhere between startAt and
  // latestStartAt. `endAt` is then measured from the LATEST start so the post's
  // interval covers the whole window.
  const [flexible, setFlexible] = useState(false);
  const [latestStartAt, setLatestStartAt] = useState<Date>(() => defaultLatestStart(defaultStart()));
  const [seats, setSeats] = useState(eventMode ? 2 : 1);
  // Minimum headcount for a group activity to go ahead. Drives the 3h-before
  // "start decision" email to the author (enough joined → auto-good; short →
  // author confirms or free-cancels). Only meaningful for group formats.
  const [minToStart, setMinToStart] = useState(2);
  // Money follows the KIND rather than being asked again: Partnering is paid in
  // Karma, Offering quotes an hourly rate, Looking-for names a budget. There is
  // no separate money-mode picker any more — having both made it possible to
  // publish a "Partnering" post with a $40/hr rate, which is a contradiction.
  const [priceMode, setPriceMode] = useState<PriceMode>(() => postKindMeta("offer").defaultPriceMode);
  const [priceText, setPriceText] = useState("");
  const [budgetText, setBudgetText] = useState("");
  const [feeText, setFeeText] = useState("0");
  /** Mode A extras: optional real-world thank-yous on top of the locked base point. */
  const [tips, setTips] = useState<TipKind[]>([]);
  const [tipsOpen, setTipsOpen] = useState(false);
  /** Mode B extra: how the two of them intend to settle up. */
  const [paymentNote, setPaymentNote] = useState("");
  /** The author's Karma balance, so the composer can say what posting costs and
   *  refuse before the backend has to. Null until loaded. */
  const [karmaBalance, setKarmaBalance] = useState<number | null>(null);

  const [location, setLocation] = useState(defaultCenter);
  const [locationLabel, setLocationLabel] = useState("Pinned on map");
  const [recenterToken, setRecenterToken] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  // Similar posts shown before publishing (see `review`). Null = not reviewing.
  const [suggestions, setSuggestions] = useState<Post[] | null>(null);
  const [suggestionAuthors, setSuggestionAuthors] = useState<Record<string, User>>({});
  const [reviewing, setReviewing] = useState(false);
  /** Set once a new post is live, to offer "tell your friends" before leaving
   *  the composer. Null for edits and for authors with no friends yet. */
  const [postedId, setPostedId] = useState<string | null>(null);

  // ── Draft persistence ────────────────────────────────────────────────────
  // Everything typed here survives closing the composer and is only dropped
  // once the post actually lands in the backend. Editing an existing post is
  // NOT drafted — that form is owned by the post it's editing.
  const draftSlot: DraftSlot = eventMode ? "event" : "post";
  const [draftLoaded, setDraftLoaded] = useState(false);
  useEffect(() => {
    if (isEditing) {
      setDraftLoaded(true);
      return;
    }
    const apply = () => {
      const d = usePostDraft.getState().drafts[draftSlot];
      if (d) {
        setKind(d.kind);
        setFormat(d.format);
        setCategory(d.category);
        setTags(d.tags);
        setTitle(d.title);
        setDesc(d.desc);
        setSkillMode(d.skillMode);
        setSkillLevel(d.skillLevel);
        // A stale draft can point at a time that's now in the past; the wheels
        // clamp it back onto the grid on their first render.
        setStartAt(new Date(d.startAt));
        setDurationMins(d.durationMins);
        setFlexible(d.flexible);
        setLatestStartAt(new Date(d.latestStartAt));
        setSeats(d.seats);
        setMinToStart(d.minToStart);
        setPriceMode(d.priceMode);
        setPriceText(d.priceText);
        setBudgetText(d.budgetText);
        setFeeText(d.feeText);
        setTips(d.tips ?? []);
        setPaymentNote(d.paymentNote ?? "");
        setLocation(d.location);
        setLocationLabel(d.locationLabel);
        setRecenterToken((n) => n + 1);
      }
      setDraftLoaded(true);
    };
    if (usePostDraft.persist.hasHydrated()) {
      apply();
      return;
    }
    return usePostDraft.persist.onFinishHydration(apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Throttle map pan → state so rapid gestures don't thrash. While the pin is
  // moving we only track coordinates (label reads a transient "Locating…"); the
  // costly reverse-geocode fires ONCE the pin settles (no new center for 700ms),
  // per the spec "拖动然后停下来的时候才找街道地址，移动的时候不用".
  const pendingRef = useRef<{ lat: number; lng: number } | null>(null);
  const settleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Monotonic id so a slow earlier reverse response can't overwrite a newer one.
  const reverseReqRef = useRef(0);
  useEffect(() => {
    const id = setInterval(() => {
      if (pendingRef.current) {
        const c = pendingRef.current;
        pendingRef.current = null;
        setLocation(c);
        setLocationLabel("Locating…");
        // Re-arm the settle timer on every flush: only the LAST one (the pin at
        // rest) survives to actually resolve the street address.
        if (settleRef.current) clearTimeout(settleRef.current);
        settleRef.current = setTimeout(async () => {
          const myReq = ++reverseReqRef.current;
          const label = await reverseGeocode(c);
          if (myReq !== reverseReqRef.current) return;
          setLocationLabel(label ?? "Pinned on map");
        }, 700);
      }
    }, 120);
    return () => {
      clearInterval(id);
      if (settleRef.current) clearTimeout(settleRef.current);
    };
  }, []);

  // Edit mode: load the post once and hydrate every field.
  useEffect(() => {
    if (!editPostId) return;
    (async () => {
      const p = await api.getPost(editPostId);
      if (!p) return;
      setKind(p.kind);
      setFormat(p.format);
      setCategory(p.category);
      setTags(p.tags ?? []);
      setSkillMode(p.skillMode ?? "any");
      if (p.skillLevel) setSkillLevel(p.skillLevel);
      setTitle(p.title);
      setDesc(p.description ?? "");
      const s = new Date(p.startAt);
      setStartAt(s);
      setDurationMins(postDurationMins(p));
      setFlexible(!!p.latestStartAt);
      setLatestStartAt(p.latestStartAt ? new Date(p.latestStartAt) : defaultLatestStart(s));
      setSeats(p.seats);
      setMinToStart(Math.min(Math.max(p.minToStart ?? 2, 2), Math.max(p.seats, 2)));
      const mode = resolvePriceMode(p);
      setPriceMode(mode);
      setPriceText(p.priceCentsPerHour > 0 ? String(p.priceCentsPerHour / 100) : "");
      setBudgetText(p.budgetCents ? String(p.budgetCents / 100) : "");
      setFeeText(String((p.cancellationFeeCents ?? 0) / 100));
      setLocation(p.location);
      setLocationLabel(p.locationName ?? "Pinned on map");
      setRecenterToken((n) => n + 1);
    })();
  }, [editPostId]);

  // Picking a kind nudges the money mode to that kind's natural default
  // The kind IS the money model: partner → Karma, offer → hourly rate,
  // seek → budget. Nothing else to reconcile afterwards.
  const onChangeKind = (next: PostKind) => {
    setKind(next);
    setPriceMode(postKindMeta(next).defaultPriceMode);
  };

  const isKarma = priceMode === "karma";
  const karmaCost = karmaPointsFor(tips);
  const toggleTip = (t: TipKind) =>
    setTips((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));

  // What posting will cost, fetched once. Only Karma posts spend anything, but
  // the number is cheap and the author may switch kinds mid-compose.
  useEffect(() => {
    let alive = true;
    api
      .getKarmaBalance()
      .then((n) => alive && setKarmaBalance(n))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Switching format keeps seats consistent: 1v1 is always a single slot;
  // activity/event need at least 2 (and default there if coming from 1v1).
  const onChangeFormat = (next: PostFormat) => {
    setFormat(next);
    if (next === "one_on_one") setSeats(1);
    else if (seats < 2) setSeats(2);
  };

  // Keep the "minimum to start" within [2, seats] as the seat cap changes so
  // the author can never require more people than the activity can hold.
  const onChangeSeats = (next: number) => {
    setSeats(next);
    if (minToStart > next) setMinToStart(next);
  };

  // Is there room after `startAt` (before the 10 PM cap) for a flexible window?
  // If not, the option is hidden and any stale flag is dropped on submit.
  const flexRoom = hasFlexRoom(startAt);
  const flexOn = flexible && flexRoom;

  const draft: PostDraft = {
    kind,
    format,
    category,
    tags,
    title,
    desc,
    skillMode,
    skillLevel,
    startAt: startAt.toISOString(),
    durationMins,
    flexible,
    latestStartAt: latestStartAt.toISOString(),
    seats,
    minToStart,
    priceMode,
    priceText,
    budgetText,
    feeText,
    tips,
    paymentNote,
    location,
    locationLabel,
  };
  // Debounced so dragging the map pin (which republishes `location` a few times
  // a second) doesn't hammer AsyncStorage. `publishedRef` stops a debounce that
  // was already in flight when Post was tapped from resurrecting the draft we
  // just cleared.
  const publishedRef = useRef(false);
  const draftJson = JSON.stringify(draft);
  useEffect(() => {
    if (!draftLoaded || isEditing || publishedRef.current) return;
    const id = setTimeout(() => {
      if (publishedRef.current) return;
      usePostDraft.getState().saveDraft(draftSlot, JSON.parse(draftJson));
    }, 400);
    return () => clearTimeout(id);
  }, [draftJson, draftLoaded, isEditing, draftSlot]);

  // A flexible post's end is measured from the LATEST start, so the stored
  // interval spans everything the author is available for.
  const endAt = new Date(
    (flexOn ? latestStartAt : startAt).getTime() + durationMins * 60_000,
  );

  // "Post" doesn't publish — it first looks for what already exists nearby that
  // would satisfy the same need (see the review overlay). Editing skips this:
  // the post is already live, so recommending alternatives makes no sense.
  const submit = async () => {
    if (!title.trim()) {
      notify("Please add a title");
      return;
    }
    if (!category.trim()) {
      notify("Please add a category", "The category is what we match people on.");
      return;
    }
    if (flexOn && latestStartAt.getTime() <= startAt.getTime()) {
      notify(
        "Check the start window",
        "The latest start has to be after the earliest start. Adjust it or turn off the flexible window.",
      );
      return;
    }
    if (!user) return;
    if (isEditing) {
      await publish();
      return;
    }
    setSubmitting(true);
    try {
      const similar = await findSimilar();
      if (similar.length === 0) {
        await publish();
        return;
      }
      const authors: Record<string, User> = {};
      for (const p of similar) {
        if (authors[p.authorId]) continue;
        const u = await api.getUser(p.authorId);
        if (u) authors[p.authorId] = u;
      }
      setSuggestions(similar);
      setSuggestionAuthors(authors);
      setReviewing(true);
    } catch {
      // The recommender is a nicety, not a gate — if it can't run, honour what
      // the tap actually asked for and publish.
      await publish();
    } finally {
      setSubmitting(false);
    }
  };

  /** Open posts in the viewer's area whose time window overlaps this one and
   *  which are about the same thing, ranked on topic + distance + kind fit. */
  const findSimilar = async (): Promise<Post[]> => {
    if (!user) return [];
    const list = await api.listPosts({
      center: location,
      radiusMiles,
      excludeAuthorId: user.id,
      windowStart: startAt.toISOString(),
      windowEnd: endAt.toISOString(),
      formats: format === "one_on_one" ? ["one_on_one"] : ["activity", "event"],
    });
    const now = Date.now();
    const mine = { category, tags };
    return list
      .filter((p) => {
        if (isPostStarted(p, now)) return false;
        if (isPostIncoming(p)) return false; // 1v1 already spoken for
        if (p.status && p.status !== "open") return false;
        return (p.seatsTaken ?? 0) < (p.seats ?? 1);
      })
      .map((p) => {
        const topic = topicScore(mine, p);
        const near = Math.exp(-distanceMiles(p.location, location) / radiusMiles);
        return { p, topic, score: 0.5 * topic + 0.3 * near + 0.2 * kindFit(kind, p.kind) };
      })
      .filter((x) => x.topic > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, RECO_COUNT)
      .map((x) => x.p);
  };

  const publish = async () => {
    if (!user) return;
    try {
      setSubmitting(true);
      // Convert display dollars → integer cents at the boundary. The rest
      // of the app (and backend) only ever speaks cents. Which amount is
      // meaningful depends on the money mode: "paid" carries an hourly rate,
      // "budget" carries a total, free/split carry none.
      const priceCents =
        priceMode === "paid" ? Math.round((parseFloat(priceText.trim()) || 0) * 100) : 0;
      const budgetCents =
        priceMode === "budget" ? Math.round((parseFloat(budgetText.trim()) || 0) * 100) : 0;
      const feeCents = Math.round((parseFloat(feeText) || 0) * 100);
      const content = {
        kind,
        format,
        title: title.trim(),
        category,
        tags: tags.length > 0 ? tags : undefined,
        skillMode,
        skillLevel: skillMode === "any" ? undefined : skillLevel,
        description: desc.trim() || undefined,
        priceMode,
        priceCentsPerHour: priceCents,
        budgetCents,
        // Karma fields only carry meaning in Mode A; Mode B writes them empty
        // so an edit that switches modes can't leave a stale reward behind.
        karmaPoints: isKarma ? karmaCost : 0,
        tips: isKarma ? tips : [],
        paymentNote: isKarma ? undefined : paymentNote.trim() || undefined,
        cancellationFeeCents: feeCents,
        seats,
        // 1-on-1 posts always need exactly the single taker; group posts carry
        // the author's chosen minimum. Clamped to the seat cap for safety.
        minToStart: format === "one_on_one" ? 1 : Math.min(minToStart, seats),
        startAt: startAt.toISOString(),
        latestStartAt: flexOn ? latestStartAt.toISOString() : undefined,
        endAt: endAt.toISOString(),
        location,
        locationName: locationLabel,
      };
      if (isEditing && editPostId) {
        await api.updatePost(editPostId, content);
      } else {
        const created = await api.createPost({ authorId: user.id, ...content });
        // The draft exists only to survive an abandoned compose — now that the
        // post is really in the backend, drop it.
        publishedRef.current = true;
        usePostDraft.getState().clearDraft(draftSlot);
        // Just-posted is the one moment someone is willing to tell people, so
        // offer the friend list here instead of making them find the post again.
        // Only when they actually have friends — a sheet that says "no friends
        // yet" is a tax on every post for everyone who hasn't made one.
        const friends = await api.listFriends().catch(() => []);
        if (friends.length > 0) {
          setReviewing(false);
          setPostedId(created.id);
          return;
        }
      }
      setReviewing(false);
      router.back();
    } catch (e: any) {
      // Surface the real backend error — a swallowed "Please try again" made it
      // impossible to tell whether the post failed on validation, RLS, or the
      // network. Prefer the Supabase/PostgREST message when present.
      const msg =
        e?.message || e?.error_description || e?.details || "Please try again.";
      notify(isEditing ? "Couldn't save" : "Couldn't post", String(msg));
    } finally {
      setSubmitting(false);
    }
  };


  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View className="px-4 pt-2 pb-2 flex-row items-center border-b border-ink-line">
          <Pressable onPress={() => router.back()} className="p-1 mr-2">
            <Ionicons name="close" size={24} color={colors.ink} />
          </Pressable>
          <Text className="text-lg font-bold text-ink flex-1">
            {isEditing ? "Edit Post" : eventMode ? "New Event" : "New Post"}
          </Text>
          <Pressable
            onPress={submit}
            disabled={submitting}
            className="px-3 py-1"
            style={{ opacity: submitting ? 0.5 : 1 }}
          >
            {submitting ? (
              <ActivityIndicator color={colors.brand} />
            ) : (
              <Text className="text-brand font-semibold">{isEditing ? "Save" : "Post"}</Text>
            )}
          </Pressable>
        </View>

        <ScrollView
          className="flex-1 px-5"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 24 }}
          keyboardShouldPersistTaps="handled"
          // Swipe down anywhere on the form to dismiss the keyboard (there's
          // no hardware "Done" for the multiline Description / Title fields).
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
        >
          {/* Kind — spec 0.1: dual-role accounts, now three-way. Stacked rows
              (not side-by-side) so each intent's blurb reads clearly and the
              accent colour matches the chip shown later on the map. Hidden for
              events: an event has no offer/seek/partner intent — the creator is
              simply the host. */}
          {!eventMode ? (
            <>
              <FieldLabel>I am…</FieldLabel>
              <View style={{ gap: 8 }}>
                {(["offer", "seek", "partner"] as PostKind[]).map((k) => {
                  const meta = postKindMeta(k);
                  const active = kind === k;
                  return (
                    <Pressable
                      key={k}
                      onPress={() => onChangeKind(k)}
                      className="flex-row items-center"
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        borderWidth: 1.5,
                        borderColor: active ? meta.color : colors.line,
                        backgroundColor: active ? meta.color + "14" : colors.surface,
                      }}
                    >
                      <View
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 17,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: active ? meta.color : colors.surfaceSoft,
                        }}
                      >
                        <Ionicons
                          name={meta.icon as any}
                          size={17}
                          color={active ? "white" : colors.inkMuted}
                        />
                      </View>
                      <View className="flex-1 ml-3">
                        <Text
                          className="font-bold text-sm"
                          style={{ color: active ? meta.color : colors.ink }}
                        >
                          {meta.label}
                        </Text>
                        <Text className="text-[11px] text-ink-muted mt-0.5 leading-4">
                          {meta.blurb}
                        </Text>
                      </View>
                      {active ? (
                        <Ionicons name="checkmark-circle" size={18} color={meta.color} />
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}

          {/* Format — explicit, not seat-derived. In event mode the format is
              fixed to "event" (entry point is the Events tab), so we show a
              static host banner instead of the selector. In discover mode only
              one_on_one + group are offered; events live on the Events tab. */}
          {eventMode ? (
            <View
              className="flex-row items-center mt-1 rounded-2xl border p-3"
              style={{
                gap: 10,
                borderColor: colors.brand,
                backgroundColor: "rgba(255,107,53,0.08)",
              }}
            >
              <Ionicons name="calendar-outline" size={22} color={colors.brand} />
              <View style={{ flex: 1 }}>
                <Text className="font-bold text-sm" style={{ color: colors.ink }}>
                  Event
                </Text>
                <Text className="text-[11px] text-ink-muted mt-0.5 leading-4">
                  You&apos;re the host — attendees join directly. Appears in Events.
                </Text>
              </View>
            </View>
          ) : (
            <>
              <FieldLabel>Format</FieldLabel>
              <View className="flex-row" style={{ gap: 8 }}>
                {(
                  [
                    { value: "one_on_one", label: "One-on-one", icon: "person-outline" },
                    { value: "activity", label: "Group", icon: "people-outline" },
                  ] as { value: PostFormat; label: string; icon: keyof typeof Ionicons.glyphMap }[]
                ).map((opt) => {
                  const active = format === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      onPress={() => onChangeFormat(opt.value)}
                      style={{
                        flex: 1,
                        paddingVertical: 10,
                        borderRadius: 12,
                        borderWidth: 1.5,
                        borderColor: active ? colors.brand : colors.line,
                        backgroundColor: active ? "rgba(255,107,53,0.08)" : colors.surface,
                        alignItems: "center",
                      }}
                    >
                      <Ionicons name={opt.icon} size={18} color={active ? colors.brand : colors.ink} />
                      <Text
                        className="text-xs font-bold mt-1"
                        style={{ color: active ? colors.brand : colors.ink }}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text className="text-[11px] text-ink-muted mt-1.5 leading-4">
                {format === "one_on_one"
                  ? "Just you and one other person."
                  : "A casual group thing — pickup game, study group, a Costco run."}
              </Text>
            </>
          )}

          {/* Category — free text with type-ahead suggestions from the shared
              interest universe. Type your own or tap a suggestion. This is the
              primary term matched against people's tags/interests. */}
          <FieldLabel>Category</FieldLabel>
          <Input
            value={category}
            onChangeText={setCategory}
            placeholder="What's the activity? e.g. Tennis, Study group, Coding"
          />
          {categorySuggestions.length > 0 ? (
            <View
              className="mt-2 rounded-2xl overflow-hidden border"
              style={{ borderColor: colors.line, backgroundColor: colors.surface }}
            >
              {categorySuggestions.map((label, i) => (
                <Pressable
                  key={label}
                  onPress={() => setCategory(label)}
                  className="flex-row items-center px-4 py-2.5"
                  style={{
                    borderBottomWidth: i < categorySuggestions.length - 1 ? 1 : 0,
                    borderColor: colors.line,
                  }}
                >
                  <Text style={{ fontSize: 16 }}>{categoryVisual({ category: label }).emoji}</Text>
                  <Text className="text-sm text-ink ml-2 flex-1">{label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <Text className="text-[11px] text-ink-muted mt-1.5 leading-4">
            This is what we match against people's interests — keep it short and clear.
          </Text>

          {/* Free-form tags — the primary search surface. Up to MAX_POST_TAGS. */}
          <View className="flex-row items-center justify-between mt-5 mb-2">
            <Text className="text-sm font-semibold text-ink">Tags</Text>
            <Text className="text-xs text-ink-muted">
              {tags.length}/{MAX_POST_TAGS}
            </Text>
          </View>
          {tags.length > 0 ? (
            <View className="flex-row flex-wrap mb-2" style={{ gap: 8 }}>
              {tags.map((t) => (
                <View
                  key={t}
                  className="flex-row items-center bg-brand rounded-full pl-3 pr-1 py-1"
                >
                  <Text className="text-white text-sm font-medium">{t}</Text>
                  <Pressable
                    onPress={() => removeTag(t)}
                    hitSlop={8}
                    style={{
                      width: 20,
                      height: 20,
                      marginLeft: 4,
                      borderRadius: 10,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: "rgba(255,255,255,0.25)",
                    }}
                  >
                    <Ionicons name="close" size={13} color="white" />
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
          <View
            className="flex-row items-center bg-surface-soft rounded-full pl-4 pr-1"
            style={{ height: 44 }}
          >
            <TextInput
              value={tagDraft}
              onChangeText={setTagDraft}
              placeholder="Add a tag — e.g. 2.5 level, doubles, evenings"
              placeholderTextColor={colors.inkMuted}
              onSubmitEditing={addTag}
              returnKeyType="done"
              editable={tags.length < MAX_POST_TAGS}
              style={{ flex: 1, height: 44, paddingVertical: 0, color: colors.ink, fontSize: 14 }}
            />
            <Pressable
              onPress={addTag}
              className="ml-2 rounded-full bg-brand items-center justify-center"
              style={{ width: 36, height: 36 }}
            >
              <Ionicons name="add" size={20} color="white" />
            </Pressable>
          </View>
          <Text className="text-[11px] text-ink-muted mt-1.5 leading-4">
            Tags power search — add what people might look for: level, style, time of day, language.
          </Text>

          {/* Skill level requirement — who can join, by ability. */}
          <FieldLabel>Skill level</FieldLabel>
          <View className="flex-row" style={{ gap: 6 }}>
            {(
              [
                { value: "any", label: "Any" },
                { value: "exact", label: "Exactly" },
                { value: "min", label: "At least" },
                { value: "max", label: "At most" },
              ] as { value: PostSkillMode; label: string }[]
            ).map((opt) => {
              const active = skillMode === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => setSkillMode(opt.value)}
                  style={{
                    flex: 1,
                    paddingVertical: 9,
                    borderRadius: 10,
                    borderWidth: 1.5,
                    borderColor: active ? colors.brand : colors.line,
                    backgroundColor: active ? "rgba(255,107,53,0.08)" : colors.surface,
                    alignItems: "center",
                  }}
                >
                  <Text
                    className="text-xs font-bold"
                    style={{ color: active ? colors.brand : colors.ink }}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {skillMode !== "any" ? (
            <View className="mt-3">
              <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                {SKILL_LEVELS.map((l, i) => {
                  const bg = [colors.brand, colors.accentYellow, colors.accentBlue, colors.accentPurple][i];
                  const fg = i === 1 ? "#3D2E00" : "#FFFFFF";
                  const on = skillLevel === l.level;
                  return (
                    <Pressable
                      key={l.level}
                      onPress={() => setSkillLevel(l.level)}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        backgroundColor: bg,
                        borderRadius: 999,
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderWidth: on ? 2 : 0,
                        borderColor: "#FFFFFF",
                        opacity: on ? 1 : 0.9,
                      }}
                    >
                      <Text style={{ color: fg, fontWeight: "700", fontSize: 12 }}>
                        {l.level}. {l.label}
                      </Text>
                      {on ? (
                        <Ionicons name="checkmark-circle" size={15} color={fg} style={{ marginLeft: 6 }} />
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
              <Text className="text-[11px] mt-2 leading-4" style={{ color: colors.brand, fontWeight: "600" }}>
                {describeSkillRequirement({ skillLevel, skillMode })} can join.
              </Text>
            </View>
          ) : (
            <Text className="text-[11px] text-ink-muted mt-1.5 leading-4">
              Anyone can join, whatever their level. Pick a requirement to match by ability.
            </Text>
          )}

          {/* Title — REQUIRED and length-capped. It's the headline shown on the
              Discover cards, so it must be present and short enough to render in
              full on a compact row. */}
          <View className="flex-row items-center justify-between mt-5 mb-2">
            <Text className="text-sm font-semibold text-ink">
              Title <Text style={{ color: colors.brand }}>*</Text>
            </Text>
            <Text className="text-xs text-ink-muted">
              {title.length}/{TITLE_MAX}
            </Text>
          </View>
          <Input
            value={title}
            onChangeText={setTitle}
            placeholder="e.g. Looking for a 3.0 tennis hitting partner"
            maxLength={TITLE_MAX}
          />

          {/* Description — OPTIONAL. Can be skipped entirely. */}
          <FieldLabel>Description (optional)</FieldLabel>
          <Input
            value={desc}
            onChangeText={setDesc}
            placeholder="Optional — level, what you're working on, any notes…"
            multiline
          />

          {/* Date + Time — day / hour / minute wheels, bounded to 6 AM–10 PM. */}
          <FieldLabel>Starts</FieldLabel>
          <DateTimeWheels value={startAt} onChange={setStartAt} />

          {/* Duration slider */}
          <View className="flex-row items-center justify-between mt-5 mb-1">
            <Text className="text-sm font-semibold text-ink">Duration</Text>
            <Text className="text-sm font-bold text-brand">
              {durationMins >= 60
                ? `${Math.floor(durationMins / 60)}h${durationMins % 60 ? ` ${durationMins % 60}m` : ""}`
                : `${durationMins} min`}
            </Text>
          </View>
          <Slider
            minimumValue={15}
            maximumValue={240}
            step={15}
            value={durationMins}
            minimumTrackTintColor={colors.brand}
            maximumTrackTintColor={colors.line}
            thumbTintColor={colors.brand}
            onValueChange={setDurationMins}
          />

          {/* Flexible start window — for "I'm free all afternoon". Checking it
              reveals an hour/minute wheel (same day as the start) for the
              LATEST the activity may begin, and the sentence below spells the
              whole window out so there's nothing to infer. */}
          {flexRoom ? (
            <>
              <Pressable
                onPress={() => setFlexible((v) => !v)}
                className="flex-row items-center mt-4"
                style={{ gap: 10 }}
              >
                <View
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 6,
                    borderWidth: 2,
                    borderColor: flexible ? colors.brand : colors.line,
                    backgroundColor: flexible ? colors.brand : "transparent",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {flexible ? <Ionicons name="checkmark" size={15} color="white" /> : null}
                </View>
                <Text className="text-sm font-semibold text-ink flex-1">
                  I have a flexible start time
                </Text>
              </Pressable>

              {flexible ? (
                <>
                  <Text className="text-[11px] text-ink-muted mt-1.5 mb-2 leading-4">
                    Latest you could start — takers pick any time in the window.
                  </Text>
                  <TimeWheels value={latestStartAt} onChange={setLatestStartAt} after={startAt} />
                  <View
                    className="mt-3 rounded-xl px-3 py-2.5"
                    style={{ backgroundColor: colors.brandSoft }}
                  >
                    <Text className="text-[12px] leading-4" style={{ color: colors.brand, fontWeight: "600" }}>
                      This activity&apos;s earliest start time is {fmtClock(startAt)}, latest start
                      time is {fmtClock(latestStartAt)}, and it lasts {formatDuration(durationMins)}.
                    </Text>
                    <Text className="text-[11px] text-ink-muted mt-1 leading-4">
                      Wraps up by {fmtClock(new Date(latestStartAt.getTime() + durationMins * 60_000))} at
                      the latest.
                    </Text>
                  </View>
                </>
              ) : (
                <Text className="text-[11px] text-ink-muted mt-1.5 leading-4">
                  Free for a stretch rather than one exact slot? Tick this and give a latest start
                  time.
                </Text>
              )}
            </>
          ) : null}

          {/* Where — autocomplete search + map pin. The precise lat/lng is
              what we store; the label is for display. Pan the map for fine
              adjustment after picking. */}
          <FieldLabel>Where</FieldLabel>
          <View className="mb-2">
            <AddressAutocomplete
              near={location}
              value={locationLabel === "Pinned on map" ? undefined : locationLabel}
              placeholder="Address, place, or ZIP"
              onSelect={(hit) => {
                setLocation({ lat: hit.lat, lng: hit.lng });
                setLocationLabel(hit.label);
                setRecenterToken((n) => n + 1);
              }}
            />
          </View>
          <View
            style={{
              height: 200,
              borderRadius: 12,
              overflow: "hidden",
              position: "relative",
            }}
          >
            <OSMMap
              center={location}
              spanDeg={0.02}
              onRegionChange={(c) => {
                pendingRef.current = c;
              }}
              recenterToken={recenterToken}
            />
            {/* Fixed center pin overlay */}
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Ionicons name="location" size={28} color={colors.brand} />
            </View>
            {/* Jump the pin to the user's current GPS position. */}
            <LocateButton
              bottom={10}
              onLocate={(c) => {
                setLocation(c);
                setLocationLabel("Current location");
                setRecenterToken((n) => n + 1);
              }}
            />
          </View>
          <Text className="text-[11px] text-ink-muted mt-1">
            Drag the map to fine-tune — the pin's exact spot is what we save.
          </Text>

          {/* Seats — only shown for group formats. One-on-one is implicitly
              a single slot, so we hide the stepper entirely. */}
          {format !== "one_on_one" ? (
            <>
              <FieldLabel>Spots</FieldLabel>
              <View className="flex-row items-center">
                <NumberStepper value={seats} onChange={onChangeSeats} min={2} max={50} suffix="people" />
                <Text className="ml-3 text-xs text-brand font-semibold">
                  {format === "event" ? "How many can attend" : "Group — appears in Discover"}
                </Text>
              </View>

              {/* Minimum headcount needed to go ahead. 3h before start we email
                  the author: enough joined → good to go; short → confirm or
                  free-cancel. Capped at the seat count. */}
              <FieldLabel>Minimum to start</FieldLabel>
              <NumberStepper
                value={minToStart}
                onChange={setMinToStart}
                min={2}
                max={seats}
                suffix="people"
              />
              <Text className="text-[11px] text-ink-muted mt-1">
                If fewer than this join by 3 hours before, we'll ask you to confirm
                or cancel the activity for free.
              </Text>
            </>
          ) : null}

          {/* Reward — decided by the kind above, not asked again.
              Mode A (Partnering): Karma Points, the neighbourly default.
              Mode B (Offering / Looking for): real dollars, settled between the
              two people with Hereby taking nothing. */}
          <FieldLabel>{isKarma ? "Reward" : "Rate"}</FieldLabel>

          {isKarma ? (
            <>
              {/* The base point is locked on purpose: a variable "how much is
                  helping worth" field turns every small favour into a
                  negotiation, which is exactly what Karma exists to avoid. */}
              <View
                className="flex-row items-center rounded-2xl px-3.5 py-3"
                style={{ backgroundColor: KARMA_COLOR + "14" }}
              >
                <Text style={{ fontSize: 20 }}>{KARMA_COIN}</Text>
                <View className="flex-1 ml-2.5">
                  <Text className="text-sm font-bold" style={{ color: KARMA_COLOR }}>
                    {karmaPointsLabel(karmaCost)} Karma
                  </Text>
                  <Text className="text-[11px] text-ink-muted mt-0.5 leading-4">
                    Deducted when you post, and paid to whoever shows up and helps.
                  </Text>
                </View>
                <Ionicons name="lock-closed" size={14} color={KARMA_COLOR} />
              </View>

              {karmaBalance != null ? (
                <Text
                  className="text-[11px] mt-1.5"
                  style={{ color: karmaBalance < karmaCost ? "#E5484D" : colors.inkMuted }}
                >
                  {karmaBalance < karmaCost
                    ? `You have ${karmaBalance} — help someone out to earn more before posting this.`
                    : `Balance: ${karmaBalance} Karma`}
                </Text>
              ) : null}

              {/* Optional real-world thank-you. Collapsed by default so the
                  common case (just the point) stays a single glance. */}
              <Pressable
                onPress={() => setTipsOpen((v) => !v)}
                className="flex-row items-center mt-3"
                hitSlop={6}
              >
                <Ionicons
                  name={tipsOpen ? "chevron-down" : "chevron-forward"}
                  size={14}
                  color={colors.brand}
                />
                <Text className="text-xs font-semibold ml-1" style={{ color: colors.brand }}>
                  Add a thank-you (optional)
                </Text>
                {!tipsOpen && tips.length > 0 ? (
                  <Text className="text-xs ml-2">
                    {tips.map((t) => tipMeta(t)?.emoji ?? "").join(" ")}
                  </Text>
                ) : null}
              </Pressable>

              {tipsOpen ? (
                <View className="flex-row flex-wrap mt-2" style={{ gap: 8 }}>
                  {TIP_OPTIONS.map((opt) => {
                    const active = tips.includes(opt.value);
                    return (
                      <Pressable
                        key={opt.value}
                        onPress={() => toggleTip(opt.value)}
                        className="flex-row items-center"
                        style={{
                          paddingVertical: 7,
                          paddingHorizontal: 11,
                          borderRadius: 999,
                          borderWidth: 1.5,
                          borderColor: active ? KARMA_COLOR : colors.line,
                          backgroundColor: active ? KARMA_COLOR + "14" : colors.surface,
                        }}
                      >
                        <Text style={{ fontSize: 14 }}>{opt.emoji}</Text>
                        <Text
                          className="ml-1.5 text-xs font-semibold"
                          style={{ color: active ? KARMA_COLOR : colors.ink }}
                        >
                          {opt.label}
                          {opt.bonusPoints > 0 ? ` +${opt.bonusPoints}` : ""}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
            </>
          ) : (
            <>
              {priceMode === "budget" ? (
                <>
                  <Text className="text-xs text-ink-muted mb-1">Willing to pay ($ total)</Text>
                  <Input
                    value={budgetText}
                    onChangeText={setBudgetText}
                    placeholder="e.g. 50"
                    keyboardType="numeric"
                  />
                </>
              ) : (
                <>
                  <Text className="text-xs text-ink-muted mb-1">Asking price ($ / hour)</Text>
                  <Input
                    value={priceText}
                    onChangeText={setPriceText}
                    placeholder="e.g. 20"
                    keyboardType="numeric"
                  />
                </>
              )}

              <Text className="text-xs text-ink-muted mt-3 mb-1">Payment note (optional)</Text>
              <Input
                value={paymentNote}
                onChangeText={setPaymentNote}
                placeholder="e.g. Venmo / Zelle upon completion"
              />

              {/* Not fine print — the whole reason people can name a price here
                  at all is that Hereby never becomes the payment processor. */}
              <View
                className="flex-row items-start rounded-xl px-3 py-2.5 mt-2.5"
                style={{ backgroundColor: PAID_TAG_COLOR + "12" }}
              >
                <Ionicons name="information-circle-outline" size={14} color={PAID_TAG_COLOR} />
                <Text
                  className="text-[11px] ml-1.5 flex-1 leading-4"
                  style={{ color: PAID_TAG_COLOR }}
                >
                  {PAYMENT_DISCLAIMER}
                </Text>
              </View>
            </>
          )}

          {/* Cancellation fee — kept separate from the money expectation. */}
          <FieldLabel>Cancellation fee ($)</FieldLabel>
          <Input
            value={feeText}
            onChangeText={setFeeText}
            placeholder="0"
            keyboardType="numeric"
          />
          <Text className="text-[11px] text-ink-muted mt-2 leading-4">
            All fees are $0 during pilot. 12 h free cancellation; later cancellations charge the
            canceler; weather-related cancellations don't charge anyone.
          </Text>
        </ScrollView>

        <View className="px-5 py-3 border-t border-ink-line">
          <Button
            label={submitting ? (isEditing ? "Saving…" : "Posting…") : isEditing ? "Save changes" : "Post"}
            onPress={submit}
            loading={submitting}
          />
        </View>
      </KeyboardAvoidingView>

      {/* Pre-publish review — what already exists nearby that would scratch the
          same itch. Rendered over the composer (not as a route) so every field
          stays mounted: backing out leaves the form exactly as it was. */}
      <Modal
        visible={reviewing && !!suggestions}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setReviewing(false)}
      >
        <SafeAreaView className="flex-1 bg-surface-soft" edges={["top", "bottom"]}>
          <View className="px-4 pt-2 pb-2 flex-row items-center border-b border-ink-line bg-surface">
            <Pressable onPress={() => setReviewing(false)} className="p-1 mr-2">
              <Ionicons name="chevron-back" size={24} color={colors.ink} />
            </Pressable>
            <View className="flex-1">
              <Text className="text-lg font-bold text-ink">Before you post</Text>
              <Text className="text-[11px] text-ink-muted">
                These are happening near you in the same window.
              </Text>
            </View>
          </View>

          <View className="flex-1 px-4 pt-3">
            <ClusterPanel
              posts={suggestions ?? []}
              users={suggestionAuthors}
              title={`${suggestions?.length ?? 0} similar nearby`}
              onClose={() => setReviewing(false)}
              maxHeight={winHeight}
              // Joining one of these instead: the composer steps aside and the
              // draft stays put, so it can be finished or published later.
              onOrderPlaced={() => {
                setReviewing(false);
                router.replace("/(tabs)/discover" as any);
              }}
            />
          </View>

          <View className="px-5 py-3 border-t border-ink-line bg-surface">
            <Button
              label={submitting ? "Posting…" : "None of these — post mine"}
              onPress={publish}
              loading={submitting}
            />
            <Text className="text-[11px] text-ink-muted mt-2 text-center leading-4">
              Or open one above and take it — your draft stays saved either way.
            </Text>
          </View>
        </SafeAreaView>
      </Modal>

      {/* The post is already live at this point — this is a bonus, not a step.
          Closing it (scrim, X, or after sending) leaves the composer either way. */}
      <ShareToFriendsSheet
        visible={!!postedId}
        postId={postedId ?? ""}
        onClose={() => {
          setPostedId(null);
          router.back();
        }}
        onSent={() => {}}
      />
    </SafeAreaView>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <Text className="text-sm font-semibold text-ink mt-5 mb-2">{children}</Text>;
}

function Input(props: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "numeric" | "email-address";
  multiline?: boolean;
  maxLength?: number;
}) {
  return (
    <TextInput
      value={props.value}
      onChangeText={props.onChangeText}
      placeholder={props.placeholder}
      placeholderTextColor={colors.inkMuted}
      keyboardType={props.keyboardType ?? "default"}
      multiline={props.multiline}
      maxLength={props.maxLength}
      style={{
        backgroundColor: colors.surfaceSoft,
        borderRadius: 12,
        paddingHorizontal: 16,
        paddingVertical: props.multiline ? 12 : 0,
        height: props.multiline ? undefined : 48,
        minHeight: props.multiline ? 96 : undefined,
        color: colors.ink,
        fontSize: 14,
        textAlignVertical: props.multiline ? "top" : "center",
      }}
    />
  );
}
