-- Narrow 0033: `public_profiles` is for signed-in students only.
--
-- 0033 granted select to `anon` as well, on the assumption that shared-link
-- visitors need it. They do not — the signed-out path in app/provider/[id].tsx
-- goes through the `public_activity` RPC (migration 0025), which is SECURITY
-- DEFINER and builds the author object itself. Every caller of api.getUser()
-- sits behind a session.
--
-- Leaving the grant in place would have meant anyone holding the anon key —
-- which ships in the JS bundle, so: anyone — could page through
-- /rest/v1/public_profiles and walk off with the complete student directory
-- (names, photos, bios, campus) without ever creating an account. Requiring a
-- session does not make scraping impossible, but it puts a .edu address and an
-- audit trail in front of it.
revoke select on public.public_profiles from anon;

notify pgrst, 'reload schema';
