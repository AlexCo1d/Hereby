// Maps a post's category/tags to a visual identity:
//   • `icon`  — a clean Ionicon name, used on the Discover map marker.
//   • `image` — a stock cover photo, used as the Events card fallback when a
//               post has no coverImageUrl of its own.
// One source of truth so Discover and Events stay consistent, and every post
// gets a sensible picture/icon even without an uploaded cover.
import { Ionicons } from "@expo/vector-icons";

type IconName = keyof typeof Ionicons.glyphMap;

// `color` is the map-marker accent — each activity gets a distinct hue so the
// Discover map reads at a glance (basketball orange, tennis green, swim cyan…).
// `emoji` is a font-independent glyph used on the web map (where the Ionicons
// icon font may not be available) so every pin still reads at a glance.
type Visual = { icon: IconName; image: string; color: string; emoji: string };

// Keyed by lowercase keyword found in the category or any tag. Order matters:
// the first rule whose keyword matches wins.
const RULES: { match: string[]; icon: IconName; image: string; color: string; emoji: string }[] = [
  { match: ["basketball"], icon: "basketball", color: "#E8622C", emoji: "🏀", image: "https://images.unsplash.com/photo-1546519638-68e109498ffc?w=600" },
  { match: ["tennis"], icon: "tennisball", color: "#7BB661", emoji: "🎾", image: "https://images.unsplash.com/photo-1554068865-24cecd4e34b8?w=600" },
  { match: ["soccer", "football"], icon: "football", color: "#2F80ED", emoji: "⚽", image: "https://images.unsplash.com/photo-1508098682722-e99c43a406b2?w=600" },
  { match: ["baseball"], icon: "baseball", color: "#C0392B", emoji: "⚾", image: "https://images.unsplash.com/photo-1508344928928-7165b67de128?w=600" },
  { match: ["swim", "swimming", "pool", "diving"], icon: "water", color: "#1FA2C4", emoji: "🏊", image: "https://images.unsplash.com/photo-1560090995-01632a28895b?w=600" },
  { match: ["volleyball"], icon: "ellipse", color: "#F2994A", emoji: "🏐", image: "https://images.unsplash.com/photo-1612872087720-bb876e2e67d1?w=600" },
  { match: ["pickleball"], icon: "tennisball", color: "#16A085", emoji: "🏓", image: "https://images.unsplash.com/photo-1626224583764-f87db24ac4ea?w=600" },
  { match: ["run", "running", "jog", "track"], icon: "walk", color: "#EB5757", emoji: "🏃", image: "https://images.unsplash.com/photo-1502224562085-639556652f33?w=600" },
  { match: ["badminton", "ping pong", "pingpong", "golf"], icon: "tennisball", color: "#11998E", emoji: "🏸", image: "https://images.unsplash.com/photo-1544551763-46a013bb70d5?w=600" },
  { match: ["gym", "workout", "fitness", "weight", "lifting"], icon: "barbell", color: "#8E44AD", emoji: "🏋️", image: "https://images.unsplash.com/photo-1534438327276-14e5300c3a48?w=600" },
  { match: ["yoga", "pilates", "stretch"], icon: "body", color: "#D96BA0", emoji: "🧘", image: "https://images.unsplash.com/photo-1544367567-0f2fcb009e0b?w=600" },
  { match: ["cycling", "cycle", "biking", "bike"], icon: "bicycle", color: "#27AE60", emoji: "🚴", image: "https://images.unsplash.com/photo-1485965120184-e220f721d03e?w=600" },
  { match: ["hiking", "hike", "trail"], icon: "trail-sign", color: "#6B8E23", emoji: "🥾", image: "https://images.unsplash.com/photo-1551632811-561732d1e306?w=600" },
  { match: ["climbing", "climb", "bouldering"], icon: "trending-up", color: "#A0522D", emoji: "🧗", image: "https://images.unsplash.com/photo-1522163182402-834f871fd851?w=600" },
  { match: ["frisbee", "ultimate", "disc"], icon: "disc", color: "#16A085", emoji: "🥏", image: "https://images.unsplash.com/photo-1591491634026-77cd4e6d3b6a?w=600" },
  { match: ["martial", "karate", "judo", "boxing", "taekwondo"], icon: "hand-left", color: "#C0392B", emoji: "🥋", image: "https://images.unsplash.com/photo-1555597673-b21d5c935865?w=600" },
  { match: ["dance", "dancing", "salsa", "hiphop"], icon: "musical-notes", color: "#E84393", emoji: "💃", image: "https://images.unsplash.com/photo-1504609773096-104ff2c73ba4?w=600" },
  { match: ["coding", "python", "cs", "programming", "hackathon"], icon: "code-slash", color: "#4B6584", emoji: "💻", image: "https://images.unsplash.com/photo-1526379095098-d400fd0bf935?w=600" },
  { match: ["photography", "photo", "camera"], icon: "camera", color: "#34495E", emoji: "📷", image: "https://images.unsplash.com/photo-1452587925148-ce544e77e70d?w=600" },
  { match: ["baking", "bake", "pastry"], icon: "cafe", color: "#E67E22", emoji: "🧁", image: "https://images.unsplash.com/photo-1509440159596-0249088772ff?w=600" },
  { match: ["cooking", "cook", "culinary"], icon: "flame", color: "#E67E22", emoji: "👨‍🍳", image: "https://images.unsplash.com/photo-1556910103-1c02745aae4d?w=600" },
  { match: ["singing", "sing", "vocal", "choir"], icon: "mic", color: "#9B59B6", emoji: "🎤", image: "https://images.unsplash.com/photo-1516280440614-37939bbacd81?w=600" },
  { match: ["knitting", "knit", "crochet", "sewing"], icon: "cut", color: "#D35400", emoji: "🧶", image: "https://images.unsplash.com/photo-1584992236310-6edddc08acff?w=600" },
  { match: ["calligraphy", "lettering"], icon: "brush", color: "#6C5CE7", emoji: "🖌️", image: "https://images.unsplash.com/photo-1595853035070-59a39fe84de3?w=600" },
  { match: ["guitar", "piano", "violin", "music"], icon: "musical-notes", color: "#9B59B6", emoji: "🎵", image: "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600" },
  { match: ["painting", "pottery", "art"], icon: "color-palette", color: "#D35400", emoji: "🎨", image: "https://images.unsplash.com/photo-1513364776144-60967b0f800f?w=600" },
  { match: ["coffee", "coffee chat", "coffeechat"], icon: "cafe", color: "#A0522D", emoji: "☕", image: "https://images.unsplash.com/photo-1447933601403-0c6688de566e?w=600" },
  { match: ["board game", "boardgame", "board games", "tabletop"], icon: "dice", color: "#8E44AD", emoji: "🎲", image: "https://images.unsplash.com/photo-1610890716171-6b1bb98ffd09?w=600" },
  { match: ["chess"], icon: "extension-puzzle", color: "#34495E", emoji: "♟️", image: "https://images.unsplash.com/photo-1529699211952-734e80c4d42b?w=600" },
  { match: ["gaming", "video game", "video games", "esports"], icon: "game-controller", color: "#6C5CE7", emoji: "🎮", image: "https://images.unsplash.com/photo-1542751371-adc38448a05e?w=600" },
  { match: ["movie", "film", "cinema"], icon: "film", color: "#2C3E50", emoji: "🎬", image: "https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=600" },
  { match: ["karaoke", "ktv"], icon: "mic", color: "#E84393", emoji: "🎤", image: "https://images.unsplash.com/photo-1516280440614-37939bbacd81?w=600" },
  { match: ["trivia", "quiz"], icon: "help-circle", color: "#2D9CDB", emoji: "🧠", image: "https://images.unsplash.com/photo-1606092195730-5d7b9af1efc5?w=600" },
  { match: ["book club", "bookclub", "reading", "book"], icon: "book", color: "#16A085", emoji: "📖", image: "https://images.unsplash.com/photo-1512820790803-83ca734da794?w=600" },
  { match: ["escape room", "escaperoom", "escape"], icon: "key", color: "#E67E22", emoji: "🗝️", image: "https://images.unsplash.com/photo-1586165368502-1bad197a6461?w=600" },
  { match: ["picnic", "potluck"], icon: "basket", color: "#F2994A", emoji: "🧺", image: "https://images.unsplash.com/photo-1526401281623-3d888e2f6b0e?w=600" },
  { match: ["resume", "cv", "cover letter"], icon: "document-text", color: "#2F80ED", emoji: "📄", image: "https://images.unsplash.com/photo-1586281380349-632531db7ed4?w=600" },
  { match: ["interview", "mock interview"], icon: "chatbubbles", color: "#2D9CDB", emoji: "🤝", image: "https://images.unsplash.com/photo-1521737604893-d14cc237f11d?w=600" },
  { match: ["research", "lab", "thesis"], icon: "flask", color: "#2F80ED", emoji: "🔬", image: "https://images.unsplash.com/photo-1532094349884-543bc11b234d?w=600" },
  { match: ["startup", "founder", "entrepreneur", "pitch"], icon: "rocket", color: "#EB5757", emoji: "🚀", image: "https://images.unsplash.com/photo-1519389950473-47ba0277781c?w=600" },
  { match: ["spanish", "japanese", "chinese", "french", "korean", "portuguese", "german", "italian", "arabic", "language"], icon: "language", color: "#2D9CDB", emoji: "🗣️", image: "https://images.unsplash.com/photo-1546410531-bb4caa6b424d?w=600" },
  { match: ["study", "academic", "eecs", "workshop", "seminar"], icon: "school", color: "#2F80ED", emoji: "📚", image: "https://images.unsplash.com/photo-1523240795612-9a054b0db644?w=600" },
  { match: ["volunteer", "service", "food bank"], icon: "heart", color: "#EB5757", emoji: "❤️", image: "https://images.unsplash.com/photo-1518837695005-2083093ee35b?w=600" },
  { match: ["brunch", "social", "networking", "foodie", "dining", "food"], icon: "restaurant", color: "#F2994A", emoji: "🍽️", image: "https://images.unsplash.com/photo-1559925393-8be0ec4767c8?w=600" },
];

const DEFAULT: Visual = {
  icon: "pricetag",
  color: "#6B7280",
  emoji: "📍",
  image: "https://images.unsplash.com/photo-1529156069898-49953e39b3ac?w=600",
};

/** Resolve a post's visual identity from its category + tags. */
export function categoryVisual(p: { category?: string; tags?: string[] }): Visual {
  const hay = [p.category ?? "", ...(p.tags ?? [])].join(" ").toLowerCase();
  for (const r of RULES) {
    if (r.match.some((kw) => hay.includes(kw))) return { icon: r.icon, image: r.image, color: r.color, emoji: r.emoji };
  }
  return DEFAULT;
}
