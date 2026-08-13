// The one pill that says what a post is worth, wherever a post is shown.
//
// Two shapes matter, and they're deliberately different so you can tell them
// apart across a list without reading:
//   • Karma  — gold coin + points + the thank-you emoji.  🪙 1 Pt + ☕
//   • Paid   — a warm caramel tag with real dollars.      💵 $20/hr • Venmo
// Everything else (legacy free / split / budget rows) falls back to the plain
// `moneyBadge` colours, which is all those modes ever had.
//
// Centralised because the same tag appears on the cluster row, My Posts, the
// Events list and the detail header — four places that used to each roll their
// own <Ionicons + label> and would have drifted the moment Karma landed.
import { View, Text } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import type { Post } from "../../services/types";
import {
  KARMA_COIN,
  KARMA_COLOR,
  PAID_TAG_COLOR,
  karmaPointsFor,
  karmaPointsLabel,
  moneyBadge,
  paymentMethodShort,
  resolvePriceMode,
  tipMeta,
} from "../../services/types";

type Props = {
  post: Pick<
    Post,
    | "priceMode"
    | "priceCentsPerHour"
    | "budgetCents"
    | "karmaPoints"
    | "tips"
    | "paymentNote"
  >;
  /** `md` is the detail header; `sm` is every card. */
  size?: "sm" | "md";
};

function fmtDollars(cents: number): string {
  const d = cents / 100;
  return Number.isInteger(d) ? String(d) : d.toFixed(2);
}

export function MoneyTag({ post, size = "sm" }: Props) {
  const mode = resolvePriceMode(post);
  const big = size === "md";
  const fontSize = big ? 13 : 11.5;

  if (mode === "karma") {
    const points = post.karmaPoints ?? karmaPointsFor(post.tips);
    // Only the physical thank-yous get an emoji of their own — "extra points"
    // is already expressed by the number being bigger than 1.
    const extras = (post.tips ?? [])
      .map((t) => tipMeta(t))
      .filter((t) => t && t.bonusPoints === 0)
      .map((t) => t!.emoji);
    return (
      <Pill color={KARMA_COLOR} big={big}>
        <Text style={{ fontSize, fontWeight: "700", color: KARMA_COLOR }}>
          {KARMA_COIN} {karmaPointsLabel(points)}
          {extras.length > 0 ? ` + ${extras.join(" ")}` : ""}
        </Text>
      </Pill>
    );
  }

  if (mode === "paid" || mode === "budget") {
    const amount =
      mode === "paid"
        ? post.priceCentsPerHour > 0
          ? `$${fmtDollars(post.priceCentsPerHour)}/hr`
          : "Free"
        : post.budgetCents
          ? `Up to $${fmtDollars(post.budgetCents)}`
          : "Open budget";
    const via = paymentMethodShort(post.paymentNote);
    return (
      <Pill color={PAID_TAG_COLOR} big={big}>
        <Text style={{ fontSize, fontWeight: "700", color: PAID_TAG_COLOR }}>
          💵 {amount}
          {via ? ` • ${via}` : ""}
        </Text>
      </Pill>
    );
  }

  const badge = moneyBadge(post);
  return (
    <Pill color={badge.color} big={big}>
      <Ionicons name={badge.icon as any} size={big ? 14 : 12} color={badge.color} />
      <Text style={{ fontSize, fontWeight: "700", color: badge.color, marginLeft: 4 }}>
        {badge.label}
      </Text>
    </Pill>
  );
}

function Pill({
  color,
  big,
  children,
}: {
  color: string;
  big: boolean;
  children: React.ReactNode;
}) {
  return (
    <View
      className="flex-row items-center rounded-full"
      style={{
        // A 12%-alpha wash of the accent: enough to read as a tag, never enough
        // to fight the card's own white.
        backgroundColor: color + "1F",
        paddingHorizontal: big ? 10 : 8,
        paddingVertical: big ? 4 : 2,
      }}
    >
      {children}
    </View>
  );
}
