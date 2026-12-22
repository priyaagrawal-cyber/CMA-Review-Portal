// Fixed question numbers, module by module (owner, 15 Dec 2026).
//
// Every question gets a number in its module once, and keeps it: Q8 is Q8 on the module page,
// on To rule, on Reviewed, in every list, download and copy button. The register is
// review/numbers/<chapter page name>.jsonl, one line per question: {"id":"...","no":8}.
//
//   - The first numbering follows the module's order at the time, so the Q1, Q2... reviewers
//     already saw stay the same.
//   - A new question gets the next free number in its module (a replacement is a new question,
//     so it gets a new number too).
//   - A question that leaves the module (removed, dropped, moved) keeps its line: its number is
//     retired and never given to another question. A question moved to another module gets a
//     new number there.
//
// build-site.mjs calls assignNumbers() on every build, on a laptop and on the hosted portal, so a
// new question is numbered the moment it appears. The register only ever grows by lines added at
// the end, and .gitattributes merges these files with merge=union, so two copies that numbered
// questions at the same time join without a conflict. If that ever gives one number to two
// questions, the line that comes first keeps it and the other question gets the next free number.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib.mjs";

export const NUMBERS_DIR = join(ROOT, "review", "numbers");

function readRegister(file) {
  const out = [];
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { const r = JSON.parse(line); if (r && typeof r.id === "string" && Number.isInteger(r.no) && r.no > 0) out.push(r); } catch { /* a broken line is skipped and rewritten */ }
  }
  return out;
}

// modules: [{ name, ids }] — name is the module's page name (e.g. foundation-accounting-ch05),
// ids the questions now in the module, in the module's order.
// Returns Map name -> Map id -> no, for every id in the register (current and retired).
export function assignNumbers(chapters, { write = true } = {}) {
  const all = new Map();
  for (const { name, ids } of chapters) {
    const file = join(NUMBERS_DIR, `${name}.jsonl`);
    const raw = readRegister(file);
    const byId = new Map(), used = new Set();
    let clean = raw.length === 0 || readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).length === raw.length;
    for (const r of raw) {
      if (byId.has(r.id)) { clean = false; continue; }   // the same question twice: the first line wins
      if (used.has(r.no)) { clean = false; continue; }   // one number twice: the first line keeps it
      byId.set(r.id, r.no); used.add(r.no);
    }
    let next = used.size ? Math.max(...used) + 1 : 1;
    const added = [];
    for (const id of ids) {
      if (byId.has(id)) continue;
      byId.set(id, next); used.add(next); added.push({ id, no: next }); next++;
    }
    if (write && (added.length || !clean)) {
      mkdirSync(NUMBERS_DIR, { recursive: true });
      if (clean) appendFileSync(file, added.map((r) => JSON.stringify(r) + "\n").join(""), "utf8");
      else writeFileSync(file, [...byId].map(([id, no]) => JSON.stringify({ id, no }) + "\n").join(""), "utf8");
    }
    all.set(name, byId);
  }
  return all;
}
