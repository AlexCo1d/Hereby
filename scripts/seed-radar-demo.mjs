// Post near-term activities as the house accounts, around every real account
// that has a local area set, so Discover/Radar is never empty.
//   node scripts/seed-radar-demo.mjs [--dry]
//
// The three authors below are the personas registered in `public.seed_accounts`
// (migration 0032). Nothing about a seeded post says "seeded" — the titles,
// descriptions and authors have to read as ordinary student posts, because
// students see them. The only record of what is house-run is seed_accounts,
// which is service_role-only. If you need to find seeded posts later, join
// posts.author_id against that table; do NOT add a marker to the post itself.
//
// Re-running is safe: every run first deletes the open posts these accounts
// still have. Before that guard existed the script was run three times and
// left three identical copies of every post in production.
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";

function readEnv(file) {
  try {
    return Object.fromEntries(
      readFileSync(new URL(file, import.meta.url), "utf8")
        .split("\n")
        .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
        .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
    );
  } catch {
    return {};
  }
}
const env = { ...readEnv("../.env"), ...readEnv("../.env.admin.local") };

const sb = createClient(env.EXPO_PUBLIC_SUPABASE_URL, env.EXPO_PUBLIC_SUPABASE_ANON_KEY);

// Since migration 0033, `public.users` is self-only for select — a normal
// session sees exactly one row, its own. Finding which real accounts have set
// a local area therefore needs a role that bypasses RLS. This client is used
// for that ONE read; the posts are still inserted through `sb` as each persona
// so the author_id = auth.uid() policy stays honest.
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
if (!serviceKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY missing — see .env.admin.local");
const admin = createClient(env.EXPO_PUBLIC_SUPABASE_URL, serviceKey, {
  auth: { persistSession: false },
});

const SEEDERS = [
  { email: "a.rivera@ucf.edu", name: "Alex Rivera" },
  { email: "mia.chen@ucf.edu", name: "Mia Chen" },
  { email: "j.park@ucf.edu", name: "Jordan Park" },
];

async function auth({ email, name }) {
  const password = `dev-${email}`;
  let res = await sb.auth.signInWithPassword({ email, password });
  if (res.error) {
    res = await sb.auth.signUp({ email, password, options: { data: { name } } });
    if (res.error) throw res.error;
    if (!res.data.session) throw new Error("Confirm email is ON — turn it off in Supabase Auth");
  }
  return res.data.user.id;
}

// Offset a lat/lng by a distance (miles) at a bearing (degrees).
function offset(lat, lng, miles, bearingDeg) {
  const dLat = miles / 69;
  const dLng = miles / (69 * Math.cos((lat * Math.PI) / 180));
  const b = (bearingDeg * Math.PI) / 180;
  return { lat: lat + dLat * Math.cos(b), lng: lng + dLng * Math.sin(b) };
}

const TEMPLATES = [
  { title: "Hitting session at the courts", category: "Sports", format: "one_on_one", kind: "offer", seats: 1, place: "Rec Center Courts", inMin: 45, mins: 90,
    desc: "Got a court booked and my usual partner bailed. Any level is fine, I just want the reps. I have spare balls." },
  { title: "Pickup game — need a few more", category: "Sports", format: "activity", kind: "offer", seats: 6, place: "North Field", inMin: 80, mins: 120,
    desc: "We are four so far and need a couple more to make it worth it. Casual, no one is keeping score that seriously." },
  { title: "Study grind, bring your laptop", category: "Study", format: "activity", kind: "offer", seats: 4, place: "Main Library, 3rd floor", inMin: 60, mins: 120,
    desc: "Quiet co-working, not a tutoring thing. I focus way better with people around. Grabbing the big table near the windows." },
  { title: "Coffee + language swap", category: "Language", format: "one_on_one", kind: "offer", seats: 1, place: "Corner Cafe", inMin: 100, mins: 60,
    desc: "Half hour in English, half hour in Mandarin. I am not a teacher, just want the practice. Coffee is on me." },
  { title: "Evening run, easy pace", category: "Fitness", format: "activity", kind: "offer", seats: 5, place: "Riverside Loop", inMin: 130, mins: 60,
    desc: "Around 3 miles, conversational pace, nobody gets dropped. Meeting at the trailhead sign." },
  { title: "Looking for a practice partner", category: "Sports", format: "one_on_one", kind: "seek", seats: 1, place: "Indoor Courts", inMin: 150, mins: 90,
    desc: "Trying to get consistent about playing twice a week. Would rather find one regular person than a new stranger every time." },
];

const dry = process.argv.includes("--dry");

// 1. Who are we seeding around? Service-role read: see the `admin` client above.
const scoutId = await auth(SEEDERS[0]);
const { data: people, error: readErr } = await admin
  .from("users")
  .select("id, name, email, interest_ids, custom_tags, radius_miles, center_lat, center_lng");
if (readErr) throw readErr;

const seederEmails = new Set(SEEDERS.map((s) => s.email));
const targets = people.filter(
  (u) => u.center_lat != null && u.center_lng != null && !seederEmails.has(u.email),
);

console.log(`accounts: ${people.length}, targets with a local area: ${targets.length}`);
for (const t of targets) {
  console.log(`  - ${t.email ?? t.name} @ ${t.center_lat.toFixed(4)},${t.center_lng.toFixed(4)} r=${t.radius_miles}mi tags=${[...(t.interest_ids || []), ...(t.custom_tags || [])].join("|") || "(none)"}`);
}
if (dry) process.exit(0);
if (!targets.length) {
  console.log("Nothing to seed — no account has a local area yet.");
  process.exit(0);
}

// 2. Sign in the other seeders so posts come from a few different authors.
const seederIds = [scoutId];
for (const s of SEEDERS.slice(1)) seederIds.push(await auth(s));

// 3. Clear out whatever these accounts still have open, so a re-run refreshes
// the board instead of stacking another copy on top of it. Only `open` posts
// are touched: anything a real student already joined has moved past `open`
// and must survive.
for (let i = 0; i < SEEDERS.length; i++) {
  await auth(SEEDERS[i]);
  const { error } = await sb.from("posts").delete().eq("author_id", seederIds[i]).eq("status", "open");
  if (error) throw error;
}

let made = 0;
for (const t of targets) {
  const tags = [...(t.interest_ids || []), ...(t.custom_tags || [])];
  const radius = Math.min(Number(t.radius_miles) || 5, 5);
  for (let i = 0; i < TEMPLATES.length; i++) {
    const tpl = TEMPLATES[i];
    // Re-auth as the author of this post so RLS (author_id = auth.uid()) passes.
    const seeder = SEEDERS[i % SEEDERS.length];
    const authorId = await auth(seeder);
    const at = offset(t.center_lat, t.center_lng, radius * (0.15 + 0.12 * i), i * 61);
    const start = new Date(Date.now() + tpl.inMin * 60_000);
    const end = new Date(start.getTime() + tpl.mins * 60_000);
    // Give every post at least one of the viewer's tags — the match score's
    // tag term is binary, so a post with no overlap scores 0 and the radar
    // (threshold 0.02) would drop it.
    const postTags = tags.length ? [tags[i % tags.length], ...tags.slice(0, 2)] : [tpl.category.toLowerCase()];
    const { error } = await sb.from("posts").insert({
      author_id: authorId,
      kind: tpl.kind,
      format: tpl.format,
      status: "open",
      title: tpl.title,
      category: tpl.category,
      description: tpl.desc,
      tags: [...new Set(postTags)],
      price_cents_per_hour: 0,
      seats: tpl.seats,
      start_at: start.toISOString(),
      end_at: end.toISOString(),
      lat: at.lat,
      lng: at.lng,
      location_name: tpl.place,
    });
    if (error) throw error;
    made++;
    console.log(`  + ${tpl.title} — starts in ${tpl.inMin}min @ ${tpl.place}`);
  }
}
console.log(`\nSeeded ${made} posts.`);
