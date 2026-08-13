/**
 * Hereby landing build.
 *
 *  src/  ──►  dist/                      normal multi-file site (Netlify publish dir)
 *         ──►  dist/index.standalone.html  everything inlined, for hosts that only
 *                                          accept a single file (Namecheap Website
 *                                          Builder). Upload it together with gallery/.
 */
import { readFile, writeFile, rm, mkdir, cp } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "src");
const dist = join(root, "dist");

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await cp(src, dist, { recursive: true });

const [html, css, js] = await Promise.all([
  readFile(join(src, "index.html"), "utf8"),
  readFile(join(src, "styles.css"), "utf8"),
  readFile(join(src, "main.js"), "utf8"),
]);

const standalone = html
  .replace('<link rel="stylesheet" href="styles.css" />', `<style>\n${css}</style>`)
  .replace('<script src="main.js"></script>', `<script>\n${js}</script>`);

await writeFile(join(dist, "index.standalone.html"), standalone);

console.log(`built dist/ (standalone: ${(standalone.length / 1024).toFixed(1)} kB)`);
