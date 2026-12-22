// List the word "chapter" still standing in quoted text after a port, to spot page text the rules missed.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import * as acorn from "acorn";
const walk = (d) => readdirSync(d).flatMap((e) => { const p = join(d, e); return statSync(p).isDirectory() ? walk(p) : [p]; });
const seen = new Map();
for (const f of [...walk("tools"), ...walk("server")].filter((f) => /\.(mjs|js)$/.test(f))) {
  const src = readFileSync(f, "utf8");
  for (const t of acorn.tokenizer(src, { ecmaVersion: "latest", sourceType: "module", allowHashBang: true })) {
    if (t.type.label !== "string" && t.type.label !== "template") continue;
    const s = src.slice(t.start, t.end);
    for (const m of s.matchAll(/\b[Cc]hapters?\b/g)) {
      const k = (s.slice(Math.max(0, m.index - 1), m.index) + "【" + m[0] + "】" + s.slice(m.index + m[0].length, m.index + m[0].length + 2)).replace(/\n/g, "⏎");
      if (!seen.has(k)) seen.set(k, { n: 0, eg: `${f.replace(/\\/g, "/")}: ${s.slice(Math.max(0, m.index - 40), m.index + 50).replace(/\n/g, "⏎")}` });
      seen.get(k).n++;
    }
  }
}
for (const [k, v] of [...seen].sort((a, b) => b[1].n - a[1].n)) console.log(String(v.n).padStart(4), k.padEnd(18), v.eg);
