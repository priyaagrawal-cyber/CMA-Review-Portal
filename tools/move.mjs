// Move a question to another module of the same subject, asked by a reviewer on To rule
// (the "Move to another module" button). Only the place changes: the question keeps its id,
// text, options, answer, solution and difficulty; its section, module and unit become the new
// module's (the unit is cleared: units belong to the old module), and moved_from records where
// it was. It gets a new number in its new module (tools/numbers.mjs); the old number is retired.
//
// Its open findings stay open and are ruled on the To rule page of the module it now sits in:
// they belong to the rounds of the module it came from (its "origin"), and build-site.mjs shows
// them in the new module for as long as those rounds are the origin module's current stage.
// The origin module's stage still counts them, so it finishes once they are ruled.
//
// Records live in review/moves.json, one entry per question id:
//   { from: {level, subject, chapter}, to: {level, subject, chapter}, by, on, reason }
// "from" is the origin: a question moved twice keeps its first module there. Moving it back to
// its origin removes the entry (the question is an ordinary question of that module again).
//
//   node tools/move.mjs --id <id> --to "<Level>|<Subject>|<Module>" --by <reviewer> [--reason "..."]
//   node tools/move.mjs --list
// Run validate.mjs and commit afterwards.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { arg, chapterKey, flag, loadItems, readJson, ROOT, today } from "./lib.mjs";
import { readRelocations } from "./relocate.mjs";

export const MOVES = join(ROOT, "review", "moves.json");
export const readMoves = () => (existsSync(MOVES) ? readJson(MOVES) : {});
const writeMoves = (m) => writeFileSync(MOVES, JSON.stringify(m, null, 2) + "\n", "utf8");
const keyOf = (w) => `${w.level}|${w.subject}|${w.chapter}`;
export const moveFromKey = (m) => keyOf(m.from);
const readArr = (f) => JSON.parse(readFileSync(f, "utf8"));
// Keep the file's own indentation (some module files use one space), so the commit shows only the move.
const writeArr = (f, a) => {
  const indent = (/^\[\r?\n( +)/.exec(readFileSync(f, "utf8")) || [, "  "])[1].length;
  writeFileSync(f, JSON.stringify(a, null, indent) + "\n", "utf8");
};

export function moveQuestion(id, toKey, by, reason = "", items = loadItems(), moves = readMoves()) {
  const it = items.find((q) => q.id === id);
  if (!it) throw new Error(`Unknown question ${id}`);
  if (it.dropped) throw new Error(`${id} has left the question bank`);
  const rel = readRelocations()[id];
  if (rel && rel.status === "pending") throw new Error(`${id} was moved by Claude and is waiting for that move to be accepted or rejected on Reviewed`);
  const fromKey = chapterKey(it);
  if (toKey === fromKey) throw new Error(`${id} is in that module already`);
  const target = items.find((q) => chapterKey(q) === toKey);
  if (!target) throw new Error(`Unknown module: ${toKey}`);
  if (target.level !== it.level || target.subject !== it.subject) throw new Error("A question can only be moved to another module of the same subject");
  if (target.__file === it.__file) throw new Error(`${id} is in that module already`);

  const src = readArr(it.__file);
  const i = src.findIndex((q) => q.id === id);
  const [q] = src.splice(i, 1);
  const here = { level: q.level, subject: q.subject, section: q.section ?? null, chapter: q.chapter, unit: q.unit ?? null };
  const moved = { ...q, section: target.section ?? null, chapter: target.chapter, unit: null,
    moved_from: { ...here, index: i, on: today(), by, reason, kind: "move", ...(q.moved_from ? { previous: q.moved_from } : {}) } };
  const dst = readArr(target.__file);
  dst.push(moved);
  writeArr(it.__file, src);
  writeArr(target.__file, dst);

  const origin = moves[id]?.from || { level: it.level, subject: it.subject, chapter: it.chapter };
  const to = { level: target.level, subject: target.subject, chapter: target.chapter };
  if (keyOf(origin) === toKey) delete moves[id];
  else moves[id] = { from: origin, to, by, on: today(), reason };
  writeMoves(moves);
  return { from: it.chapter, to: target.chapter };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (flag("list")) {
    for (const [id, m] of Object.entries(readMoves())) console.log(`${id}  ${keyOf(m.from)} → ${keyOf(m.to)}  (${m.by}, ${m.on})`);
    process.exit(0);
  }
  const id = arg("id"), to = arg("to"), by = arg("by");
  if (!id || !to || !by) { console.error('Need --id <id> --to "<Level>|<Subject>|<Module>" --by <id>'); process.exit(1); }
  try {
    const r = moveQuestion(id, to, by, arg("reason") || "");
    console.log(`Moved ${id} from ${r.from} to ${r.to}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
