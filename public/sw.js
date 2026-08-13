/* Hereby service worker — push notifications ONLY.
 *
 * Deliberately does NOT cache anything and has NO `fetch` handler. Expo's docs
 * warn that service workers cause unexpected behaviour on web, and every one of
 * those problems comes from a SW serving stale bundles. This one exists for a
 * single reason: a browser will not deliver Web Push to a page, only to a
 * service worker, so there has to be one. It handles `push` and
 * `notificationclick` and nothing else, which means it can never serve a stale
 * asset because it never serves an asset.
 *
 * Lives in public/, which Expo copies verbatim into dist/ — so it is served from
 * /sw.js, i.e. the root scope. A SW can only control pages at or below its own
 * path, so this file must stay at the root.
 */

// Take over immediately rather than waiting for every tab to close. A push
// subscription is registered against the active worker; leaving an old one in
// charge after a deploy means pushes land in code we just replaced.
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

/** The server sends JSON; older/none-payload pushes fall back to something
 *  truthful rather than crashing the handler (a throw here shows the browser's
 *  own "This site has been updated in the background" notice, which is worse
 *  than a generic Hereby one). */
function parse(event) {
  try {
    const data = event.data ? event.data.json() : {};
    return {
      title: data.title || "Hereby",
      body: data.body || "",
      tag: data.tag || undefined,
      url: data.url || "/",
    };
  } catch {
    return { title: "Hereby", body: "", tag: undefined, url: "/" };
  }
}

self.addEventListener("push", (event) => {
  const n = parse(event);
  event.waitUntil(
    self.registration.showNotification(n.title, {
      body: n.body,
      // Collapses repeats about the same subject: a second ping for one order
      // replaces the first instead of stacking a column of them.
      tag: n.tag,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      // Where notificationclick should go. `data` is the only channel between
      // the two events.
      data: { url: n.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      // Reuse an open Hereby tab if there is one — opening a second copy of a
      // single-page app loses whatever the user had on screen, and on an
      // installed iOS PWA there is only ever one window anyway.
      for (const client of all) {
        if (new URL(client.url).origin === self.location.origin) {
          await client.focus();
          if ("navigate" in client) {
            try {
              await client.navigate(url);
            } catch {
              // Cross-origin or detached — the focus already did the useful part.
            }
          }
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
