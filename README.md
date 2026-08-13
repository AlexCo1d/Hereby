# Hereby

Hereby is a web-first campus activity and mutual-help marketplace. Students can
find nearby people, publish something they want to do, join an activity, check
in, chat, rate one another, and reconnect as friends.

This file is the single current product and engineering master document. It
must stay synchronized with domain types, the `HerebyApi` interface, and
ordered Supabase migrations; a mismatch between this document and runtime
behavior is a defect.

## Product mission and goal

Hereby helps campus students turn nearby intent into real-world activity. A
student should be able to open the App, see something useful or interesting
happening nearby, join or publish it with minimal coordination, verify that the
meeting happened, and decide whether to reconnect with the people involved.

The target user is a verified college student looking for one of three things:

- a Partner for a shared activity, represented by Karma rather than cash;
- an Offer from someone willing to help at an hourly rate; or
- a Seek request with a total cash budget for the requested help.

The product goal is a trustworthy local loop, not an engagement feed:

1. Make nearby opportunities visible at the moment they are actionable.
2. Reduce the work required to organize, confirm, and attend an activity.
3. Build trust through campus identity, explicit acceptance, GPS/manual
   presence, mutual ratings, privacy boundaries, and completed-activity
   friendship rules.
4. Support both social participation and practical mutual help without taking
   custody of cash in the MVP.
5. Deliver a reproducible Web/PWA launch beta while keeping the same Expo
   codebase ready for iOS and Android validation.

Success for the launch beta means two independent users can complete the whole
journey safely: authenticate, onboard, discover or publish, request and accept,
communicate, check in, complete, rate, and reconnect. The items in Known launch
blockers must be resolved and covered by multi-account tests before the product
is treated as production-ready.

## Product boundaries

- Hereby is not a general social-media feed or a cold-DM network. Discovery is
  organized around nearby posts with a real time, place, and intent.
- Hereby does not process or escrow cash in the MVP. Offer and Seek prices are
  coordination terms; users settle cash directly.
- Public activity links are read-only. Authentication and the applicable
  capability rules are required before a visitor can act.
- The Landing explains the product and sends people to the App; it does not
  implement authentication, activity, order, or payment behavior itself.

## End-to-end product logic

The primary product loop is:

```text
visitor
  -> email OTP and session
  -> profile, interests, and local area
  -> discover/search/Radar or publish a post
  -> request to join
  -> host accepts and an order/roster is established
  -> participants coordinate through chat and notifications
  -> GPS or permitted manual check-in verifies attendance
  -> lifecycle finalizes the activity or records cancellation/no-show/dispute
  -> eligible participants rate one another
  -> completed and present participants may become friends and reconnect
```

The main state and value rules are:

- A post combines `kind` (`partner | offer | seek`) with `format`
  (`one_on_one | activity | event`). Kind controls value semantics; format
  controls participation semantics.
- Joining creates a pending request. Acceptance establishes the relationship
  that unlocks participant chat and later attendance/rating behavior.
- Posts and orders advance through explicit server-owned lifecycle states;
  clients render those states and call RPCs rather than inventing transitions.
- Check-in is constrained by time, distance, role, and roster rules. Current
  group-consistency gaps are documented below and must not be assumed fixed.
- Clean Partner completion transfers Karma. Offer and Seek cash is not moved by
  Hereby. Cancellation/refund behavior must follow the documented lifecycle.
- Ratings are tied to eligible completed participation. Friendship requires a
  completed shared activity with both users present.
- Notifications, public notes, sharing, Web Push, calendar export, and PWA
  installation support the core loop; they do not replace its permission and
  lifecycle checks.

## Implementation logic

The UI is separated from storage and server behavior by one interface:

```text
Expo Router screens and reusable components
  -> services/api.ts
     -> services/mock/       local deterministic development backend
     -> services/supabase/   production HerebyApi implementation
        -> Supabase Auth, RLS tables/views, RPCs, Storage, and Edge Functions
```

- Screens import the selected `HerebyApi` only through `services/api.ts`. The
  mock and Supabase adapters must remain behaviorally aligned.
- `services/types.ts` defines shared domain and wire types. Viewer-relative
  data must be recomputed per authenticated user rather than cached globally.
- Security-critical validation, authorization, state transitions, check-in,
  ratings, privacy, and value transfer belong in Postgres/RPC/RLS logic, not
  only in client controls.
- Supabase migrations are ordered and append-only. A deployed migration is
  never edited to change production behavior; a new migration supersedes it.
- Web and native share product logic but use platform-specific maps: Leaflet on
  Web and `react-native-maps` on iOS/Android, both with OSM tiles.
- The Landing is a separate framework-free static build under `landing/`. The
  Expo Web/PWA output and Landing output deploy independently.

## Current status

The app is a launch beta, not a completed production release. The main product
surface is the Expo Web/PWA build; the same codebase also targets iOS and
Android. The Events route exists but is hidden from the first-release tab bar.

Implemented:

- Email OTP authentication, `.edu` capability rules, session restore, and
  profile/onboarding flows.
- Local-area map, OSM/Nominatim geocoding, search facets, clustering, and Radar
  matching for nearby open posts starting in the next three hours.
- Offer, Seek, and Partner posts across one-on-one, activity, and event formats.
- Tags, per-tag skill levels, skill requirements, flexible start windows,
  seats, minimum-to-start, editing, and local drafts.
- Pending/accept order flow, group rosters, cancellation, expiration, disputes,
  no-show handling, and automatic finalization.
- Server-validated 150 m GPS check-in plus manual teammate check-in.
- One-on-one/group chat, public notes, notifications, mutual/group ratings,
  friends, and sharing posts to friends.
- Anonymous read-only activity share links and authenticated deep-link return.
- Web Push, PWA installation guidance, and add-to-calendar links.
- Karma for Partner posts; hourly rates for Offers; total budgets for Seeks.
- Supabase RLS/RPC backend, public-profile privacy boundary, and private house
  account markers for cold-start content.
- Static Hereby marketing Landing at `landing.herebyhub.com`, with product
  story, Radar explanation, current App screenshots, and CTA links to the App.

## Feature source index

Every current feature must have an owner path here. Links identify the
principal entry points, not every supporting component.

| Feature | Current behavior | Principal code and database sources |
| --- | --- | --- |
| Authentication and onboarding | Email OTP, session restore, profile, interests, area, and install flow | [Login](<app/(auth)/login.tsx>), [verification](<app/(auth)/verify.tsx>), [auth state](stores/auth.ts), [onboarding](<app/(onboarding)/profile.tsx>), [Supabase API](services/supabase/api.ts) |
| Discovery, map, and Radar | Nearby posts, search/filter facets, clustering, location, and three-hour Radar matches | [Discover screen](<app/(tabs)/discover.tsx>), [Web map](components/map/OSMMap.web.tsx), [native map](components/map/OSMMap.native.tsx), [geolocation](services/geo.ts), [Radar UI](components/common/RadarButton.tsx) |
| Publishing and editing posts | Partner, Offer, and Seek posts with format, tags, skills, time windows, capacity, and drafts | [Post editor](app/post/new.tsx), [draft state](stores/postDraft.ts), [domain types](services/types.ts), [post/price fields](supabase/migrations/0010_post_notes_and_price_fields.sql), [Partner kind](supabase/migrations/0021_add_partner_post_kind.sql), [flexible windows](supabase/migrations/0022_flexible_start_window.sql) |
| Orders and lifecycle | Request, accept, roster, cancel, expire, dispute, no-show, and finalize flows | [Order screen](app/order/[id].tsx), [My activity screen](<app/(tabs)/my.tsx>), [API contract](services/types.ts), [pending flow](supabase/migrations/0012_order_pending_flow.sql), [group activities](supabase/migrations/0017_group_activities.sql), [lifecycle notifications](supabase/migrations/0018_lifecycle_notifications.sql) |
| Check-in | Server-validated 150 m GPS check-in and manual teammate check-in | [Check-in UI](components/post/CheckInCard.tsx), [order screen](app/order/[id].tsx), [check-in RPCs](supabase/migrations/0023_real_check_in.sql) |
| Chat, public notes, and notifications | Order/friend chat, public post notes and replies, inbox notifications, and reminders | [Chat inbox](components/message/ChatInbox.tsx), [conversation](app/chat/[id].tsx), [public notes](components/post/PublicNoteSheet.tsx), [notifications](components/message/NotificationList.tsx), [note schema](supabase/migrations/0010_post_notes_and_price_fields.sql), [reminder RPC](supabase/migrations/0026_nudge_notification.sql) |
| Ratings | Mutual one-on-one and group ratings with public received details and private given details | [Rating UI](components/post/RatingModal.tsx), [rating profile](app/ratings/[id].tsx), [group ratings](supabase/migrations/0024_group_ratings.sql), [mutual ratings](supabase/migrations/0027_mutual_rating.sql), [null-safe aggregate](supabase/migrations/0028_ratings_given_null_safe.sql) |
| Friends and activity sharing | Friend relationships, sharing posts to friends, and anonymous read-only public activity links | [Friend list](components/message/FriendList.tsx), [share sheet](components/post/ShareToFriendsSheet.tsx), [deep links](services/deepLink.ts), [public activity RPC](supabase/migrations/0025_public_activity.sql), [friend schema/RPCs](supabase/migrations/0029_friends.sql) |
| Web Push and PWA | Push subscription/dispatch, install guidance, service worker, and calendar export | [Push opt-in](components/common/PushOptInCard.tsx), [Web Push client](services/webPush.ts), [service worker](public/sw.js), [push migration](supabase/migrations/0030_push_subscriptions.sql), [push Edge Function](supabase/functions/web-push/index.ts), [calendar service](services/calendar.ts) |
| Pricing and Karma | Partner posts use Karma, Offers use hourly cash rate, Seeks use total cash budget | [Domain types](services/types.ts), [post editor](app/post/new.tsx), [Karma migration](supabase/migrations/0031_karma.sql) |
| Backend boundary and privacy | UI selects mock or Supabase through one API boundary; profiles and seed identities use restricted views/tables | [API selector](services/api.ts), [mock API](services/mock/index.ts), [Supabase API](services/supabase/api.ts), [seed accounts](supabase/migrations/0032_seed_accounts.sql), [public profiles](supabase/migrations/0033_public_profiles.sql), [authenticated privacy](supabase/migrations/0034_public_profiles_authenticated_only.sql) |
| Marketing Landing | Static marketing site at `landing.herebyhub.com`; CTA links open the App at `herebyhub.com` | [Landing HTML](landing/src/index.html), [styles](landing/src/styles.css), [interactions/config](landing/src/main.js), [build](landing/build.mjs), [Netlify configuration](landing/netlify.toml) |

## Locked current behavior

- `Post.kind` is `partner | offer | seek`.
  - Partner: costs at least 1 Karma at publish time and pays the helper after a
    clean completion.
  - Offer: hourly cash rate.
  - Seek: total cash budget.
  - Cash is settled directly between users; Hereby charges $0 in the MVP.
- `Post.format` is `one_on_one | activity | event`. Never infer format from the
  seat count.
- Chat requires a shared non-cancelled order or an accepted friendship.
  Strangers use public notes instead of cold DMs.
- Friends must have completed an activity together and both been present.
- Shared activity links show full read-only details to signed-out visitors;
  acting still requires authentication.
- Received rating details are public. Given rating details are visible only to
  their author, while the aggregate “rating given” score remains public.
- Web maps use Leaflet to render OpenStreetMap tiles. Native maps use
  `react-native-maps` with the same OSM tile source.

## Known launch blockers

Do not treat these as completed:

1. Group check-in still has server consistency gaps: late joiners do not
   reliably inherit the host check-in, joining lacks a strict time gate, and
   server `in_progress` semantics differ from the client’s all-roster rule.
   Related manual-check-in fan-out, duplicate group-rating, and
   `min_to_start` enforcement also need correction.
2. Karma is not refunded when a post is cancelled or expires.
3. Native APNs/FCM push is only reserved in the schema; current push is Web/PWA.
4. Background GPS/BLE check-in, dispute moderation/evidence management, and
   production-grade payment processing are not implemented.
5. There is no automated test suite or CI yet. Multi-account Supabase/RLS and
   physical-device verification remain mandatory before launch.

## Feature documentation rule

Every functionality change must update this document in the same change set:

1. Edit the relevant current-state description above.
2. Update the Feature source index when the owning files change.
3. Append one dated entry to the Feature change log below. Describe what a user
   can now observe, and link the principal implementation files and migration.
4. Move resolved items out of Known launch blockers; add newly discovered
   incomplete behavior there instead of presenting it as finished.

Changes are not functionally complete until code and this document agree. See
[`AGENTS.md`](AGENTS.md) for the repository-wide enforcement rule.

## Feature change log

Keep this table chronological and append new entries at the bottom. Do not use
it for formatting-only, dependency-only, or documentation-only maintenance
that leaves App behavior unchanged.

| Date | User-visible functionality change | Status | Code and database links |
| --- | --- | --- | --- |
| 2026-08-11 | Established the launch-beta functionality baseline represented by the Current status and Feature source index sections. No runtime behavior changed in this documentation cleanup. | Baseline | [API boundary](services/api.ts), [domain/API types](services/types.ts), [Supabase API](services/supabase/api.ts), [ordered migrations](supabase/migrations/) |
| 2026-08-13 | Added the current Hereby marketing Landing source and assets to the main repository, preserving its product story, gallery, Radar sections, and App CTA. | Baseline | [Landing HTML](landing/src/index.html), [styles](landing/src/styles.css), [interactions/config](landing/src/main.js), [build](landing/build.mjs) |

## Stack

- Expo SDK 54, React Native 0.81, React 19, React Native Web 0.21
- Expo Router 6 and TypeScript 5.9
- NativeWind/Tailwind and Zustand/AsyncStorage
- Supabase Auth, Postgres, RLS, RPCs, Storage, and Deno Edge Functions
- OSM tiles; Leaflet on Web; `react-native-maps` on iOS/Android
- Framework-free HTML/CSS/JavaScript for the marketing Landing
- Netlify for the exported Web/PWA build and the Landing site

Write Expo code against the exact SDK 54 documentation linked from
`AGENTS.md`.

## Repository map

```text
app/                       Expo Router screens
components/                reusable UI, map, message, and post components
constants/                 shared visual tokens
landing/                   static marketing site and its independent build
.nvmrc                     verified Node version for local development
.gitattributes             cross-platform LF and binary-file rules
services/api.ts            UI-to-data boundary (`HerebyApi`)
services/mock/             in-memory development/reference backend
services/supabase/         production `HerebyApi` implementation
services/types.ts          domain and wire types
stores/                    auth, unread, and draft state
supabase/migrations/       ordered schema/RPC history (0001–0034)
supabase/functions/        notify-order-request and web-push Edge Functions
public/                    PWA manifest, service worker, and stable icons
scripts/                   export patch, deploy, icon, and seed utilities
```

UI code imports only `services/api.ts`; it must not import a backend adapter
directly. The mock and Supabase implementations must stay behaviorally aligned.

## Environment

Copy `.env.example` to `.env`. Never commit `.env` or any `*.local` file.

```dotenv
EXPO_PUBLIC_DATA_SOURCE=mock|supabase
EXPO_PUBLIC_SUPABASE_URL=
EXPO_PUBLIC_SUPABASE_ANON_KEY=
EXPO_PUBLIC_VAPID_PUBLIC_KEY=
```

- The publishable Supabase key is expected in the client and must be protected
  by RLS. Never place a secret/service-role key in an `EXPO_PUBLIC_*` variable.
- Local mock overrides belong in `.env.development.local`.
- Operator-only scripts may read `SUPABASE_SERVICE_ROLE_KEY` from
  `.env.admin.local`; that file is ignored and must never ship with the app.
- `EXPO_PUBLIC_ALLOW_ANY_EMAIL` and `EXPO_PUBLIC_DEV_LOGIN` are development-only
  flags and must remain off in production exports.

## macOS development handoff

The repository is configured to clone cleanly onto a case-insensitive or
case-sensitive macOS filesystem. Source files and shell scripts are stored with
LF line endings, binary assets are excluded from normalization, and there are
no case-colliding paths or committed machine-local environment files.

Prerequisites:

- macOS with Xcode and Xcode Command Line Tools when running the iOS simulator.
- Homebrew and `nvm` (or another Node version manager).
- CocoaPods when Expo needs to generate or install native iOS dependencies.

From a fresh clone:

```bash
git clone https://github.com/AlexCo1d/Hereby.git
cd Hereby
nvm install
nvm use
npm ci
cp .env.example .env
npm run typecheck
npx expo-doctor
npm run web
# or, after Xcode is installed:
npm run ios
```

Fill `.env` only when using the Supabase backend; the default mock backend can
start without credentials. Do not copy another developer's `.env`,
`.env.admin.local`, `.expo`, `node_modules`, `dist`, `ios`, or `android`
directories. They are machine-specific or generated locally.

The project uses Expo managed generation: `ios/` and `android/` are deliberately
ignored. If a native project is needed, generate it on the target Mac with
`npx expo prebuild --clean`, then run `npx pod-install` before opening Xcode.
Do not commit generated native folders unless the project intentionally moves
away from this managed workflow.

## Run and verify

```powershell
npm ci
npm run web
npm run typecheck
npm run check:unused
npm run build:web
npm run build:landing
```

Use `npm run android` for Android. iOS native testing requires macOS/Xcode or an
EAS build. Always rebuild with `--clear` after environment changes; Expo public
environment variables are inlined into the bundle and Metro caches transforms.

The Web build command exports to `dist/`, applies the mobile viewport/SEO/PWA
patch, and writes the Netlify SPA fallback.

## Landing website

The marketing site lives in `landing/` and builds independently from the Expo
App. It has no runtime dependencies or framework. Its canonical public URL is
`https://landing.herebyhub.com/`, and CTA links are configured in
[`landing/src/main.js`](landing/src/main.js) to open `https://herebyhub.com`.

```bash
npm run dev:landing
npm run build:landing
npm run preview:landing
```

The build copies `landing/src/` into `landing/dist/` and also creates an
inlined `index.standalone.html`. The generated `dist/`, Netlify machine state,
and local tooling caches are ignored. Deploy the Landing from its own directory
so its nested Netlify configuration is selected:

```bash
cd landing
npm run build
npx netlify deploy --dir=dist --prod
```

## Supabase and deployment

Migrations are append-only and currently run from `0001` through `0034`:

```powershell
npx supabase migration list
npx supabase db push
npx supabase functions deploy notify-order-request --project-ref <project-ref>
npx supabase functions deploy web-push --project-ref <project-ref>
```

`scripts/deploy.sh` pushes pending migrations, creates a production Supabase
Web build, patches `dist/`, and deploys the linked Netlify app. Edge Functions
and their secrets are deployed separately; verify them before releasing code
that depends on them.

Production verification must include two independent accounts and cover OTP,
onboarding, RLS, publish/join/accept, GPS/manual check-in, mutual/group ratings,
friend requests, sharing, and Web Push.

## Data safety

- Never commit database exports such as `users.json`, `posts.json`, or
  `orders.json`; they can contain email, location, and relationship data.
- Other users’ private rows are self-only in `public.users`. Public profile UI
  reads `public_profiles` or a narrowly scoped `SECURITY DEFINER` RPC.
- House-account identity lives only in the service-role-only `seed_accounts`
  table. Never expose a seed flag on profiles or posts.
- Money is integer cents in storage and transport.
- Viewer-relative order/check-in fields must not be cached across users.
