// After a build: check that every script inside the built pages still reads as a program, and
// count any CA wording left in the pages.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import * as acorn from "acorn";
const walk = (d) => readdirSync(d).flatMap((e) => { const p = join(d, e); return statSync(p).isDirectory() ? walk(p) : [p]; });
let pages = 0, scripts = 0, bad = 0;
const words = new Map();
for (const f of walk("dist").filter((f) => f.endsWith(".html"))) {
  pages++;
  const h = readFileSync(f, "utf8");
  for (const m of h.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc=/.test(m[1]) || /type="application\/json"/.test(m[1]) || !m[2].trim()) continue;
    scripts++;
    try { acorn.parse(m[2], { ecmaVersion: "latest", sourceType: "script" }); }
    catch (e) { bad++; console.log(`BAD SCRIPT in ${f}: ${e.message}: …${m[2].slice(Math.max(0, e.pos - 60), e.pos + 40)}…`); }
  }
  if (!f.endsWith("help.html") && !f.endsWith("criteria.html")) for (const m of h.matchAll(/\bICAI\b|\bCA\b|Chartered/g)) words.set(m[0], (words.get(m[0]) || 0) + 1);
}
console.log(`${pages} page(s), ${scripts} script(s) read, ${bad} broken. CA wording outside Help and Criteria: ${[...words].map(([w, n]) => `${w} ${n}`).join(", ") || "none"}.`);
