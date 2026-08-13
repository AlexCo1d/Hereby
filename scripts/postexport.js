// Post-export patch for the web build. Run after `expo export -p web`.
//
// Things the export doesn't do for us (and that get wiped every rebuild):
//   1. Viewport meta — the default lacks `maximum-scale=1, user-scalable=no`,
//      so mobile browsers auto-zoom the whole page when an input is focused and
//      never zoom back out. (`app/+html.tsx` only applies with output:"static";
//      this app uses the default "single" output, so we patch the HTML here.)
//   2. Netlify SPA fallback — `dist/_redirects` so deep links resolve.
//   3. Open Graph / Twitter card meta, so a shared link renders as a card in
//      Messages / WhatsApp / Slack instead of the bare domain line it showed
//      before.
//   4. PWA head tags + service-worker registration. public/manifest.json and
//      public/sw.js are copied verbatim by the exporter, but nothing links to
//      them, and Web Push needs both.
const fs = require("fs");
const path = require("path");

const dist = path.join(__dirname, "..", "dist");
const indexPath = path.join(dist, "index.html");

let html = fs.readFileSync(indexPath, "utf8");
const wanted =
  '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, shrink-to-fit=no" />';
html = html.replace(/<meta name="viewport"[^>]*>/, wanted);

// Link-preview card. These are deliberately generic: crawlers fetch the URL
// without running JS, and this is a single-page export, so /provider/<id> gets
// served this exact same HTML — per-activity titles would need server-side
// rendering. A generic card that explains the app still beats no card, which is
// what a recipient saw before.
const ORIGIN = process.env.EXPO_PUBLIC_WEB_ORIGIN || "https://herebyhub.com";
const OG_DESC =
  "Someone nearby is looking for people to join them. Open the link to see the activity, the time, and who's going.";
const og = `
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Hereby" />
    <meta property="og:title" content="Join me on Hereby" />
    <meta property="og:description" content="${OG_DESC}" />
    <meta property="og:image" content="${ORIGIN}/og.png" />
    <meta property="og:image:alt" content="Hereby" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="Join me on Hereby" />
    <meta name="twitter:description" content="${OG_DESC}" />
    <meta name="twitter:image" content="${ORIGIN}/og.png" />
    <meta name="description" content="${OG_DESC}" />`;
// Idempotent: re-running on an already-patched file must not stack duplicates.
if (!html.includes('property="og:title"')) {
  html = html.replace("</title>", `</title>${og}`);
}

// PWA head tags. The manifest is what makes "Add to Home Screen" produce a
// standalone app rather than a bookmark — and on iOS 16.4+ that installed state
// is the ONLY way Web Push is delivered at all, so this is load-bearing for
// notifications, not decoration. iOS reads apple-touch-icon for the home screen
// icon; it ignores the manifest's icons array for that purpose.
const pwa = `
    <link rel="manifest" href="/manifest.json" />
    <meta name="theme-color" content="#FF6B35" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="default" />
    <meta name="apple-mobile-web-app-title" content="Hereby" />`;
if (!html.includes('rel="manifest"')) {
  html = html.replace("</title>", `</title>${pwa}`);
}

// Service-worker registration. Inline (not a bundle module) so it runs on first
// paint regardless of how the JS chunk loads, and so a browser without SW
// support just skips it. Registration is idempotent — the browser dedupes by
// scope+script URL, and only re-installs when /sw.js actually changed.
const swReg = `<script>
      if ("serviceWorker" in navigator) {
        window.addEventListener("load", function () {
          navigator.serviceWorker.register("/sw.js").catch(function () {
            // Blocked by a private-mode/enterprise policy. Push is off; the
            // in-app red dots are unaffected, so there is nothing to tell the user.
          });
        });
      }
    </script>`;
if (!html.includes('serviceWorker.register')) {
  html = html.replace("</body>", `  ${swReg}\n  </body>`);
}

fs.writeFileSync(indexPath, html);

// Crawlers can't resolve the content-hashed asset paths, so the card image
// lives at a fixed URL of its own.
fs.copyFileSync(path.join(__dirname, "..", "assets", "icon.png"), path.join(dist, "og.png"));

fs.writeFileSync(path.join(dist, "_redirects"), "/*    /index.html   200\n");

console.log(
  "postexport: patched viewport + og + pwa meta, registered sw, copied og.png, wrote _redirects",
);
