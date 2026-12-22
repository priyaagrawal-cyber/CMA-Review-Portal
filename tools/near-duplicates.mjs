// Find concept items that are close to another in the same subject: rephrased
// questions, or the same problem with different numbers. Agreed October 2026:
// every question must be unique, and numeric variants do not count.
//
//   node tools/near-duplicates.mjs [--level Foundation] [--min 0.7] [--list]
//
// Compares stems word by word (Jaccard similarity), with figures replaced by a
// placeholder so that only the numbers differing still counts as the same
// question, and the last sentence (what is actually asked) must match too. It
// only reports: similar stems can test different points, so a
// person decides which pairs to rewrite. Pairs a person has read and kept on purpose
// (same setup, different rule or outcome) are listed with the reason in
// review/near-duplicates-kept.json and not reported again; --all shows them too.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { activeItems, readJson, ROOT } from "./lib.mjs";
const loadConcepts = async () => activeItems();
const KEPT_FILE = join(ROOT, "review", "near-duplicates-kept.json");
const kept = new Set((existsSync(KEPT_FILE) ? readJson(KEPT_FILE).pairs : []).map((p) => [p.a, p.b].sort().join("|")));

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const level = arg("level", null);
const MIN = Number(arg("min", 0.7));
const list = process.argv.includes("--list");
const showKept = process.argv.includes("--all");
let skipped = 0;

const STOP = new Set("a an the of to in on at by for with from is are was were be what which who how when does do it its this that and or as under".split(" "));
const words = (s) =>
  new Set(
    s.toLowerCase()
      .replace(/(rs|₹)\s*[\d,.]+( lakh| crore)?/g, " # ")
      .replace(/\d[\d,.]*%?/g, " # ")
      .replace(/[^a-z#]+/g, " ")
      .split(" ")
      .filter((w) => w && !STOP.has(w))
  );

const caseOf = (id) => (id.match(/^(.*-case-\d+)-[a-e]$/) || [])[1];

const items = (await loadConcepts()).filter((i) => !level || i.level === level);
const bySubject = new Map();
for (const it of items) {
  const k = `${it.level} ${it.subject}`;
  if (!bySubject.has(k)) bySubject.set(k, []);
  bySubject.get(k).push({ id: it.id, stem: it.stem, chapter: it.chapter, w: words(it.stem), ask: words(it.stem.split(/(?<=[.?:])\s+/).filter(Boolean).at(-1)) });
}

let total = 0;
for (const [k, arr] of bySubject) {
  const pairs = [];
  // Index by word, so only stems sharing a word are compared.
  const index = new Map();
  arr.forEach((it, n) => { for (const w of it.w) { if (!index.has(w)) index.set(w, []); index.get(w).push(n); } });
  const seen = new Set();
  for (const posting of index.values()) {
    if (posting.length > 400) continue; // too common to be useful
    for (let i = 0; i < posting.length; i++) for (let j = i + 1; j < posting.length; j++) {
      const key = posting[i] * 100000 + posting[j];
      if (seen.has(key)) continue;
      seen.add(key);
      const a = arr[posting[i]], b = arr[posting[j]];
      if (a.w.size < 5 || b.w.size < 5) continue; // short stems match by accident
      if (caseOf(a.id) && caseOf(a.id) === caseOf(b.id)) continue; // one case study shares its scenario
      if (!showKept && kept.has([a.id, b.id].sort().join("|"))) { skipped++; continue; }
      let common = 0;
      for (const w of a.w) if (b.w.has(w)) common++;
      const sim = common / (a.w.size + b.w.size - common);
      if (sim < MIN) continue;
      // Same data but a different question is a set of steps, not a repeat.
      let askCommon = 0;
      for (const w of a.ask) if (b.ask.has(w)) askCommon++;
      if (askCommon / (a.ask.size + b.ask.size - askCommon || 1) < 0.6) continue;
      pairs.push({ sim, a, b });
    }
  }
  total += pairs.length;
  console.log(`${k}: ${arr.length} concept items, ${pairs.length} close pair(s)`);
  if (list) for (const p of pairs.sort((x, y) => y.sim - x.sim)) {
    console.log(`  ${p.sim.toFixed(2)}  ${p.a.id}  |  ${p.b.id}\n        ${p.a.stem.slice(0, 110)}\n        ${p.b.stem.slice(0, 110)}`);
  }
}
console.log(`\n${total} close pair(s) at similarity ${MIN} or above${skipped ? ` (${skipped} kept on purpose, not shown: review/near-duplicates-kept.json)` : ""}.`);
