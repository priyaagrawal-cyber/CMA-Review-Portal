// Print the accepted and modified rulings of a module's current rounds that still need an edit,
// each with the question as it stands. Rulings the reviewer already made in the question
// ("Already changed directly in the question ...") are counted and skipped.
//
//   node tools/browser/fixes-to-apply.mjs --subject Accounting --chapter 4 [--level Foundation]
//
// Run "npm run ledger" first: it reads dist/ledger.json. Run from the repository root.
import { arg, ROOT } from "../lib.mjs";
process.chdir(ROOT);
import { readFileSync, existsSync } from "node:fs";
const { readDecisions, BEYOND } = await import("../decisions.mjs");
const { loadItems } = await import("../lib.mjs");
const L = JSON.parse(readFileSync("dist/ledger.json", "utf8"));
const no = Number(arg("chapter")), subject = arg("subject"), level = arg("level", "Foundation");
const ch = L.chapters.find((c) => c.level === level && c.subject === subject && c.chapter_no === no);
if (!ch) { console.error("Needs --subject and --chapter of an existing module"); process.exit(1); }
const items = new Map(loadItems().map((q) => [q.id, q]));
let n = 0, skipped = 0;
for (const r of ch.current_rounds) {
  if (existsSync(`review/rounds/${r}/applied.json`)) { console.log(`## ${r}: already applied`); continue; }
  const all = [...readDecisions(`review/rounds/${r}/decisions.md`).values()];
  const beyond = new Set(all.filter((d) => d.criterion_id === BEYOND && /^accept/i.test(d.decision)).map((d) => d.item_id));
  const removing = new Set(all.filter((d) => /^remove/i.test(d.decision)).map((d) => d.item_id));
  const ds = all.filter((d) => /^(accept|modify)/i.test(d.decision) && !beyond.has(d.item_id) && !removing.has(d.item_id));
  const pack = new Map(readFileSync(`review/rounds/${r}/pack/full.jsonl`, "utf8").trim().split("\n").map(JSON.parse).map((q) => [q.item_id, q]));
  console.log(`## ${r}: ${ds.length} accepted/modified`);
  for (const d of ds) {
    if (/^Already changed directly in the question/.test(d.note || "")) { skipped++; continue; }
    n++;
    const q = items.get(d.item_id); const p = pack.get(d.item_id);
    console.log(`\n### ${d.item_id} · ${d.criterion_id} · ${d.decision} · ${d.id}`);
    console.log(`FINDING: ${d.summary}`);
    console.log(`FIX: ${d.suggested_fix || "(none)"}`);
    if (d.note) console.log(`NOTE: ${d.note}`);
    if (!q) { console.log("(question not in active bank)"); continue; }
    console.log(`NOW: diff=${q.difficulty} concept_id=${q.concept_id} concept=${q.concept} unit=${q.unit}`);
    console.log(`STEM: ${q.stem}`);
    q.options.forEach((o, i) => console.log(` [${i}]${o.correct ? "*" : " "} ${o.text} || why: ${o.why}${o.misconception ? ` || mis: ${o.misconception}` : ""}`));
    console.log(`SOL: ${q.solution}`);
    if (p?.options) console.log(`PACK LETTERS: ${p.options.map((o) => `${o.label}=${String(o.text).slice(0, 40)}`).join(" | ")}`);
  }
}
console.log(`\n${n} to edit, ${skipped} already changed by the reviewer`);
