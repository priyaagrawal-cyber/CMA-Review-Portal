// Set a module's Status by hand: the drop-down on the tracker does the same.
//
//   node tools/status.mjs --level Foundation --subject Accounting --chapter 6 --set "Gemini Generated" --by radhika
//   node tools/status.mjs --level Foundation --subject Accounting --chapter 6 --clear        (back to automatic)
//   node tools/status.mjs --list                                                              (every module's status)
//
// The tools move the status forward by themselves as each step finishes. A status set by hand
// holds until the module's next step changes (a new round, findings arriving, rulings finished
// or fixes applied); then the automatic status takes over again. Kept in review/status.json.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { arg, flag, parseChapter, ROOT, STATUSES } from "./lib.mjs";
import { buildLedger } from "./ledger.mjs";

const path = join(ROOT, "review", "status.json");
const store = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
const L = buildLedger();

if (flag("list")) {
  for (const ch of L.chapters.filter((c) => c.active)) console.log(`${ch.subject} ${ch.chapter_no}: ${ch.status}${ch.status_manual ? ` (set by ${ch.status_manual.by})` : ""} · next: ${ch.next.text}`);
  process.exit(0);
}

const level = arg("level", "Foundation");
const subject = arg("subject");
const no = parseChapter(level, subject, arg("chapter"));
const key = arg("key");
const ch = key ? L.chapters.find((c) => c.key === key) : L.chapters.find((c) => c.level === level && c.subject === subject && c.chapter_no === no);
if (!ch) { console.error("No such module. Give --level, --subject and --chapter, or --key."); process.exit(1); }

if (flag("clear")) {
  delete store[ch.key];
} else {
  const status = arg("set");
  if (!STATUSES.includes(status)) { console.error(`--set must be one of: ${STATUSES.join(", ")}`); process.exit(1); }
  const by = arg("by");
  if (!by) { console.error("Need --by <id>"); process.exit(1); }
  store[ch.key] = { status, by, on: new Date().toISOString().slice(0, 16).replace("T", " "), signature: ch.status_signature };
}
const sorted = Object.fromEntries(Object.entries(store).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(path, JSON.stringify(sorted, null, 2) + "\n", "utf8");
console.log(`${ch.subject} ${ch.chapter_no}: ${flag("clear") ? `automatic again (${ch.status_auto})` : `status set to "${store[ch.key].status}"`}.`);
