// After a build: list the word "chapter" still shown to people in the built pages (text and
// tooltips), leaving out program names in links, scripts and attributes that are not shown.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
const walk = (d) => readdirSync(d).flatMap((e) => { const p = join(d, e); return statSync(p).isDirectory() ? walk(p) : [p]; });
const seen = new Map();
for (const f of walk("dist").filter((f) => f.endsWith(".html"))) {
  let h = readFileSync(f, "utf8").replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " ");
  const shown = [];
  h = h.replace(/<[^>]+>/g, (tag) => { for (const m of tag.matchAll(/\b(title|placeholder|aria-label|alt|value|content)="([^"]*)"/g)) shown.push(m[2]); return "\n"; });
  for (const t of [...h.split("\n"), ...shown]) for (const m of t.matchAll(/\b[Cc]hapters?\b/g)) {
    const k = t.slice(Math.max(0, m.index - 45), m.index + 50).trim();
    if (!seen.has(k)) seen.set(k, f.replace(/\\/g, "/"));
  }
}
for (const [k, f] of seen) console.log(`${f}: ${k}`);
console.log(`${seen.size} place(s).`);
