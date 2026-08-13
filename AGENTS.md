# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v54.0.0/ before writing any code.

# Mandatory master-document update

`README.md` is the single current product and engineering master document.

Every App functionality change must update `README.md` in the same change set.
This includes adding, changing, or removing user-visible behavior, workflows,
validation, permissions, notifications, pricing/Karma rules, order lifecycle,
check-in behavior, API behavior, or database behavior.

Before treating a functionality change as complete:

1. Update the relevant current-state section in `README.md`.
2. Update the Feature source index if ownership or entry points changed.
3. Append a dated row to the Feature change log that describes the behavior
   change and links to every principal code file involved.
4. Link the new Supabase migration when schema, RLS, RPC, trigger, or Edge
   Function behavior changes. Deployed migrations are append-only.

Do not submit or commit a functionality change that changes code without the
matching `README.md` update. Pure refactors, formatting, tests, build tooling,
and documentation-only edits do not require a Feature change log entry unless
they alter runtime behavior.
