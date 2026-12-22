// Where a question that is beyond the ICMAI material of its level belongs.
//
// When SYL-01 ("beyond the ICMAI material") is accepted on a Foundation question, Claude checks
// whether it belongs to Intermediate or Final and suggests a subject and module, or "none".
// A reviewer then approves (or picks another place). On approval the question moves from its
// module file into the target level's module file, keeping its id; with "none" it is dropped,
// so it is in no question bank (dropped questions keep their record; nothing is deleted).
//
// Suggestions and outcomes live in review/placements.json, one entry per question id:
//   { from: {level, subject, chapter}, suggested: {level, subject, chapter} | null, reason,
//     by, on, status: "suggested" | "moved" | "dropped", decided_by, decided_on, to }

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chapterKey, LEVELS, loadItems, readJson, ROOT, today } from "./lib.mjs";

export const PLACEMENTS = join(ROOT, "review", "placements.json");
export const DROP_REASON = "Beyond the ICMAI material at Foundation, Intermediate and Final: in no question bank";

export const readPlacements = () => (existsSync(PLACEMENTS) ? readJson(PLACEMENTS) : {});
export const writePlacements = (p) => writeFileSync(PLACEMENTS, JSON.stringify(p, null, 2) + "\n", "utf8");

// The modules a question can move to: every module of the levels above its own, in order.
export function targetChapters(fromLevel, items = loadItems()) {
  const above = LEVELS.slice(LEVELS.indexOf(fromLevel) + 1);
  const seen = new Map();
  for (const it of items) {
    if (!above.includes(it.level)) continue;
    const k = chapterKey(it);
    if (!seen.has(k)) seen.set(k, { level: it.level, subject: it.subject, chapter: it.chapter, section: it.section ?? null, file: it.__file });
  }
  const no = (c) => Number(/(?:Module|Chapter)\s+(\d+)/i.exec(c)?.[1] || 0);
  return [...seen.values()].sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || a.subject.localeCompare(b.subject) || String(a.section || "").localeCompare(String(b.section || "")) || no(a.chapter) - no(b.chapter));
}

const same = (a, b) => a && b && a.level === b.level && a.subject === b.subject && a.chapter === b.chapter;
const where = (it) => ({ level: it.level, subject: it.subject, chapter: it.chapter });

// Record a suggestion (from Claude through the API, from Claude Code, or by a person).
export function suggest(id, to, reason, by, items = loadItems()) {
  const it = items.find((q) => q.id === id);
  if (!it) throw new Error(`Unknown question ${id}`);
  if (to && !targetChapters(it.level, items).some((c) => same(c, to))) throw new Error(`Not a ${LEVELS.slice(LEVELS.indexOf(it.level) + 1).join(" or ")} module: ${to.level} | ${to.subject} | ${to.chapter}`);
  const all = readPlacements();
  if (all[id] && all[id].status !== "suggested") throw new Error(`${id} is already ${all[id].status}`);
  all[id] = { from: where(it), suggested: to ? where(to) : null, reason: String(reason || "").trim(), by, on: today(), status: "suggested" };
  writePlacements(all);
  return all[id];
}

// Remove a question from the question bank after a reviewer's request was approved. It is dropped,
// not deleted: the record stays in its module file with the reason, who asked and who approved.
export function removeQuestion(id, reason, requestedBy, by, items = loadItems()) {
  const it = items.find((q) => q.id === id);
  if (!it) throw new Error(`Unknown question ${id}`);
  if (it.dropped) throw new Error(`${id} is dropped already`);
  const arr = JSON.parse(readFileSync(it.__file, "utf8"));
  const i = arr.findIndex((q) => q.id === id);
  arr[i] = { ...arr[i], dropped: { reason: `Removed from the question bank: ${String(reason || "").trim() || "no reason given"}`, kind: "removed", requested_by: requestedBy || by, by, on: today() } };
  writeFileSync(it.__file, JSON.stringify(arr, null, 2) + "\n", "utf8");
  return [it.__file];
}

// Carry out a placement: move the question to `to`, or drop it when `to` is null.
// Returns the files touched, for the caller to validate and commit.
export function place(id, to, by, items = loadItems()) {
  const it = items.find((q) => q.id === id);
  if (!it) throw new Error(`Unknown question ${id}`);
  if (it.dropped) throw new Error(`${id} is dropped already`);
  const all = readPlacements();
  if (all[id] && all[id].status !== "suggested") throw new Error(`${id} is already ${all[id].status}${all[id].to ? ` to ${all[id].to.level} | ${all[id].to.subject} | ${all[id].to.chapter}` : ""}`);
  const rec = all[id] || { from: where(it), suggested: undefined, reason: "", by, on: today() };
  const src = it.__file;
  const srcArr = JSON.parse(readFileSync(src, "utf8"));
  const i = srcArr.findIndex((q) => q.id === id);
  if (to === null) {
    srcArr[i] = { ...srcArr[i], dropped: { reason: DROP_REASON, by, on: today() } };
    writeFileSync(src, JSON.stringify(srcArr, null, 2) + "\n", "utf8");
    all[id] = { ...rec, status: "dropped", to: null, decided_by: by, decided_on: today() };
    writePlacements(all);
    return [src];
  }
  const target = targetChapters(it.level, items).find((c) => same(c, to));
  if (!target) throw new Error(`Not a module above ${it.level}: ${to.level} | ${to.subject} | ${to.chapter}`);
  const [q] = srcArr.splice(i, 1);
  const moved = { ...q, level: target.level, subject: target.subject, section: target.section, chapter: target.chapter, unit: null,
    moved_from: { ...where(q), on: today(), by, reason: "Beyond the ICMAI material of its level" } };
  const dstArr = JSON.parse(readFileSync(target.file, "utf8"));
  dstArr.push(moved);
  writeFileSync(src, JSON.stringify(srcArr, null, 2) + "\n", "utf8");
  writeFileSync(target.file, JSON.stringify(dstArr, null, 2) + "\n", "utf8");
  all[id] = { ...rec, status: "moved", to: where(target), decided_by: by, decided_on: today() };
  writePlacements(all);
  return [src, target.file];
}
