// The answer must not be the odd one out (owner's rule, 10 Dec 2026; criterion DIS-04 from v0.2).
//
// A script can only see the plain cases: the three wrong options open with the same word (or the
// same amount) and the answer opens differently. Those get a NOTE from `npm run validate`, never a
// failure. The rest of DIS-04 (same wording further in, the only two-part option) is for the auditors.
//
// Questions that already had the pattern when the rule was made are listed in
// review/odd-one-out-existing.json and are left as they are (Foundation and Intermediate are not
// rechecked; at Final only the Hard ones were corrected). So the note speaks only about new work.
//
//   node tools/odd-one-out.mjs --list            every question with the pattern, existing ones too
//   node tools/odd-one-out.mjs --mark-existing   rewrite the list of existing ones (owner only)

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadItems, ROOT } from "./lib.mjs";

const FILE = join(ROOT, "review", "odd-one-out-existing.json");
const SKIP = new Set("a an the of to in on for and or is are be as by at it its with from that this".split(" "));

const words = (t) => String(t).toLowerCase().replace(/₹|rs\.?/g, " ").match(/\d[\d,.]*%?|[a-z][a-z'-]+/g) || [];
const firstWord = (t) => words(t).find((w) => !SKIP.has(w)) || "";
const firstNumber = (t) => /\d[\d,.]*/.exec(String(t))?.[0] || null;

/** "word" or "amount" when the answer alone opens differently from three alike wrong options; else null. */
export function oddOneOut(q) {
  const o = q.options;
  if (!Array.isArray(o) || o.length !== 4 || o.filter((x) => x.correct).length !== 1) return null;
  const c = o.findIndex((x) => x.correct);
  const alone = (key) => {
    const k = o.map((x) => key(x.text));
    if (k.some((x) => x === null || x === "")) return false;
    const wrong = k.filter((_, i) => i !== c);
    return wrong.every((x) => x === wrong[0]) && k[c] !== wrong[0];
  };
  if (alone(firstWord)) return "word";
  if (alone(firstNumber)) return "amount";
  return null;
}

export function oddNotes(items, { all = false } = {}) {
  const existing = new Set(!all && existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")).ids : []);
  const notes = [];
  for (const q of items) {
    if (q.dropped || existing.has(q.id)) continue;
    const kind = oddOneOut(q);
    if (kind) notes.push({ id: q.id, kind });
  }
  return notes;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const notes = oddNotes(loadItems(), { all: true });
  if (process.argv.includes("--mark-existing")) {
    writeFileSync(FILE, JSON.stringify({ note: "Questions whose answer opened differently from three alike wrong options when the rule was made (10 Dec 2026). Left as they are; validate stays silent about them.", marked_on: new Date().toISOString().slice(0, 10), ids: notes.map((n) => n.id).sort() }, null, 2) + "\n", "utf8");
    console.log(`${notes.length} existing question(s) listed in review/odd-one-out-existing.json.`);
  } else {
    for (const n of notes) console.log(`${n.id}  (${n.kind})`);
    console.log(`${notes.length} question(s) where the answer alone opens differently.`);
  }
}
