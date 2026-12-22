// Structure checks. Run after any edit; takes seconds and costs nothing.
//
//   node tools/validate.mjs
//   node tools/validate.mjs --level Foundation
//
// This catches broken files and rule breaks. It cannot tell whether an answer
// is academically right. That is what the audit rounds are for.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { arg, loadItems, loadCases, ROOT } from "./lib.mjs";
import { problemsOf } from "./checks.mjs";
import { nameNotes } from "./names.mjs";
import { oddNotes } from "./odd-one-out.mjs";

// A broken file must name itself, so check each one parses before loading all.
function checkParse(dir) {
  let bad = 0;
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) bad += checkParse(p);
    else if (e.endsWith(".json")) {
      try {
        JSON.parse(readFileSync(p, "utf8"));
      } catch (err) {
        console.log(`  BROKEN FILE  ${relative(ROOT, p)}\n               ${err.message}`);
        bad++;
      }
    }
  }
  return bad;
}
if (checkParse(join(ROOT, "content"))) process.exit(1);

// --level Foundation checks one level only. Levels not yet under review may
// still hold in-progress batches that fail these rules.
const level = arg("level");
const items = loadItems().filter((it) => !level || it.level === level);
const ids = new Map();
let failed = 0;
let dropped = 0;
for (const it of items) {
  ids.set(it.id, (ids.get(it.id) || 0) + 1);
  if (it.dropped) {
    // A dropped question keeps its record and reason but is not checked further.
    dropped++;
    if (!it.dropped.reason || !it.dropped.by || !it.dropped.on) {
      failed++;
      console.log(`  FAIL  ${it.id}  dropped without reason, by and on`);
    }
    continue;
  }
  const p = problemsOf(it);
  if (p.length) {
    failed++;
    console.log(`  FAIL  ${it.id}  [${relative(ROOT, it.__file)}]`);
    for (const x of p) console.log(`        - ${x}`);
  }
}
for (const [id, n] of ids) {
  if (n > 1) {
    failed++;
    console.log(`  FAIL  ${id} is used by ${n} items`);
  }
}

// Case studies: every question that names a case must find it, and every case must be whole.
const cases = loadCases();
const perCase = new Map();
for (const it of items) {
  if (it.case_id === undefined || it.dropped) continue;
  const c = cases.get(it.case_id);
  if (!c) { failed++; console.log(`  FAIL  ${it.id}  case_id "${it.case_id}" has no case study under cases/`); continue; }
  if (c.level !== it.level || c.subject !== it.subject || c.chapter !== it.chapter) { failed++; console.log(`  FAIL  ${it.id}  is not in the level, subject and module of its case ${c.id}`); }
  perCase.set(c.id, (perCase.get(c.id) || 0) + 1);
}
for (const c of cases.values()) {
  if (level && c.level !== level) continue;
  const e = [];
  for (const k of ["id", "level", "subject", "chapter", "title"]) if (!c[k]) e.push(`missing ${k}`);
  if (!Array.isArray(c.facts) || !c.facts.length) e.push("facts must be a list of para and table blocks");
  else c.facts.forEach((b, i) => {
    if (b.type === "para") { if (!b.text) e.push(`facts block ${i + 1}: para needs text`); }
    else if (b.type === "table") {
      if (!Array.isArray(b.head) || !b.head.length || !Array.isArray(b.rows) || !b.rows.length) e.push(`facts block ${i + 1}: table needs head and rows`);
      else if (b.rows.some((r) => !Array.isArray(r) || r.length !== b.head.length)) e.push(`facts block ${i + 1}: every table row needs ${b.head.length} cells`);
    } else e.push(`facts block ${i + 1}: unknown type "${b.type}"`);
  });
  if (!perCase.get(c.id)) e.push("no question uses this case");
  if (e.length) { failed++; console.log(`  FAIL  case ${c.id}  [${relative(ROOT, c.__file)}]`); for (const x of e) console.log(`        - ${x}`); }
}

// Names: a new question should not use a name the institutes use (names/institute-names.json).
// A note only, never a failure: nothing is held up. Swap the name for one from `node tools/names.mjs --pick`.
const nameNotesFound = nameNotes(items);
for (const x of nameNotesFound) console.log(`  NOTE  ${x.id}  uses an institute's name: ${x.phrases.join("; ")}`);

// The answer must not be the odd one out (DIS-04). A note only, and only for questions written after the rule.
const oddFound = oddNotes(items);
for (const x of oddFound) console.log(`  NOTE  ${x.id}  the answer alone opens with a different ${x.kind} from the three wrong options`);

console.log(failed ? `\n${failed} problem(s) in ${items.length} items.` : `All ${items.length} items valid.`);
if (nameNotesFound.length) console.log(`${nameNotesFound.length} question(s) use an institute's name (a note, not a failure). New names: node tools/names.mjs --pick`);
if (oddFound.length) console.log(`${oddFound.length} question(s) where the answer is the odd one out (a note, not a failure). Write one more option in the answer's form.`);
process.exit(failed ? 1 : 0);
