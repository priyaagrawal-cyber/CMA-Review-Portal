// Relocations: Claude checks a question on To rule and finds it belongs elsewhere. It moves at once
// to another Foundation module, or to Intermediate or Final, or, if no CMA level teaches it, it is
// removed from the question bank. A reviewer then accepts or rejects the change on the Reviewed tab
// of the question's original module; Reject puts the question back exactly as it was.
//
// While the original module's current stage lasts, that module stays the question's review home:
// its open findings stay on that module's To rule page for the checker to accept, reject or modify.
// Accepting a removal closes the removed question's open findings (deferred, with a note).
//
// Records live in review/relocations.json, one entry per question id:
//   { from: {level, subject, chapter}, to: {level, subject, chapter} | null, reason, by, on,
//     status: "pending" | "accepted" | "rejected", decided_by, decided_on }
//
//   node tools/relocate.mjs --apply verdicts.jsonl --by claude-code   (lines: {id, verdict, to, reason})
//   node tools/relocate.mjs --accept <id> --by <reviewer>
//   node tools/relocate.mjs --reject <id> --by <reviewer>
//   node tools/relocate.mjs --list
// Run validate.mjs and commit afterwards.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { arg, chapterKey, flag, loadItems, readJson, ROOT, ROUNDS, today } from "./lib.mjs";
import { readDecisions, writeDecisions } from "./decisions.mjs";

export const RELOCATIONS = join(ROOT, "review", "relocations.json");
export const readRelocations = () => (existsSync(RELOCATIONS) ? readJson(RELOCATIONS) : {});
const writeRelocations = (r) => writeFileSync(RELOCATIONS, JSON.stringify(r, null, 2) + "\n", "utf8");
export const REMOVED_REASON = "Removed from the question bank by Claude: no CMA level teaches it";

const where = (q) => ({ level: q.level, subject: q.subject, chapter: q.chapter });
const keyOf = (w) => `${w.level}|${w.subject}|${w.chapter}`;
const readArr = (f) => JSON.parse(readFileSync(f, "utf8"));
const writeArr = (f, a) => writeFileSync(f, JSON.stringify(a, null, 2) + "\n", "utf8");

// The module a question is reviewed in: its original module while a relocation stands.
export function homeKey(it, rel = readRelocations()) {
  const r = rel[it.id];
  return r && r.status !== "rejected" ? keyOf(r.from) : chapterKey(it);
}

// Every module, with the file its questions live in.
function chapterFiles(items) {
  const m = new Map();
  for (const it of items) { const k = chapterKey(it); if (!m.has(k)) m.set(k, { level: it.level, subject: it.subject, section: it.section ?? null, chapter: it.chapter, file: it.__file }); }
  return m;
}
const parseTo = (s) => { const [level, subject, ...rest] = String(s).split("|"); return { level, subject, chapter: rest.join("|") }; };

// Move (to = {level, subject, chapter}) or remove (to = null) a question, and record it as pending.
export function relocate(id, to, reason, by, items = loadItems(), rel = readRelocations()) {
  const it = items.find((q) => q.id === id);
  if (!it) throw new Error(`Unknown question ${id}`);
  if (it.dropped) throw new Error(`${id} is dropped already`);
  if (rel[id] && rel[id].status === "pending") throw new Error(`${id} has a relocation waiting already`);
  const from = where(it);
  const arr = readArr(it.__file);
  const i = arr.findIndex((q) => q.id === id);
  if (to === null) {
    arr[i] = { ...arr[i], dropped: { reason: REMOVED_REASON, kind: "relocate", detail: reason, by, on: today() } };
    writeArr(it.__file, arr);
  } else {
    const target = chapterFiles(items).get(keyOf(to));
    if (!target) throw new Error(`Unknown module: ${keyOf(to)}`);
    if (target.file === it.__file) throw new Error(`${id} is in ${keyOf(to)} already`);
    const [q] = arr.splice(i, 1);
    const moved = { ...q, level: target.level, subject: target.subject, section: target.section, chapter: target.chapter, unit: null,
      moved_from: { ...from, section: q.section ?? null, unit: q.unit ?? null, index: i, on: today(), by, reason, kind: "relocate" } };
    const dst = readArr(target.file);
    dst.push(moved);
    writeArr(it.__file, arr);
    writeArr(target.file, dst);
  }
  rel[id] = { from, to: to && { level: to.level, subject: to.subject, chapter: to.chapter }, reason, by, on: today(), status: "pending" };
  // Its open findings are closed (deferred), so it leaves To rule for Reviewed; Reject reopens them.
  setFindings(id, from, (d) => !d.decision, (d) => { d.decision = "defer"; d.note = `${MOVED_NOTE} ${to ? `${to.level} | ${to.subject} | ${to.chapter}` : "out of the question bank"}; checked again there.`; d.by = by; d.criteria = ""; });
  return rel;
}
export const MOVED_NOTE = "Closed when Claude moved the question:";

function setFindings(id, from, pick, change) {
  const closed = [];
  for (const round of homeRounds(from)) {
    const p = join(ROUNDS, round, "decisions.md");
    if (!existsSync(p)) continue;
    const ds = readDecisions(p);
    let n = 0;
    for (const d of ds.values()) if (d.item_id === id && pick(d)) { change(d); n++; closed.push(d.id); }
    if (n) writeDecisions(p, round, ds);
  }
  return closed;
}
const reopenMoved = (id, from) => setFindings(id, from, (d) => d.decision === "defer" && /^(Closed when Claude moved|Removed from the question bank)/.test(d.note || ""), (d) => { d.decision = ""; d.note = ""; d.by = ""; });

// The open findings of a question in its home module's current rounds (from the ledger).
function homeRounds(from) {
  const L = existsSync(join(ROOT, "dist", "ledger.json")) ? readJson(join(ROOT, "dist", "ledger.json")) : null;
  return L?.chapters.find((c) => c.key === keyOf(from))?.current_rounds || [];
}

export function accept(id, by, rel = readRelocations()) {
  const r = rel[id];
  if (!r || r.status !== "pending") throw new Error(`${id} has no relocation waiting`);
  // An accepted removal closes the question's open findings: there is nothing left to fix.
  const closed = [];
  if (r.to === null) for (const round of homeRounds(r.from)) {
    const p = join(ROUNDS, round, "decisions.md");
    if (!existsSync(p)) continue;
    const ds = readDecisions(p);
    let n = 0;
    for (const d of ds.values()) if (d.item_id === id && !d.decision) { d.decision = "defer"; d.note = `Removed from the question bank (accepted by ${by}).`; d.by = by; d.criteria = ""; n++; closed.push(d.id); }
    if (n) writeDecisions(p, round, ds);
  }
  rel[id] = { ...r, status: "accepted", decided_by: by, decided_on: today() };
  return { rel, closed };
}

// Reject: put the question back where it was (or back in the question bank).
export function reject(id, by, items = loadItems(), rel = readRelocations()) {
  const r = rel[id];
  if (!r || r.status === "rejected") throw new Error(`${id} has no relocation to reject`);
  const it = items.find((q) => q.id === id);
  if (!it) throw new Error(`Unknown question ${id}`);
  reopenMoved(id, r.from); // the findings closed by the move (or by an accepted removal) are open again
  if (r.to === null) {
    const arr = readArr(it.__file);
    const i = arr.findIndex((q) => q.id === id);
    const { dropped, ...rest } = arr[i];
    arr[i] = rest;
    writeArr(it.__file, arr);
  } else {
    const home = chapterFiles(items).get(keyOf(r.from));
    if (!home) throw new Error(`The original module is gone: ${keyOf(r.from)}`);
    const arr = readArr(it.__file);
    const i = arr.findIndex((q) => q.id === id);
    const [q] = arr.splice(i, 1);
    const { moved_from: mf, ...rest } = q;
    const back = { ...rest, level: r.from.level, subject: r.from.subject, section: mf?.section ?? home.section, chapter: r.from.chapter, unit: mf?.unit ?? null };
    const dst = readArr(home.file);
    dst.splice(Math.min(mf?.index ?? dst.length, dst.length), 0, back);
    writeArr(it.__file, arr);
    writeArr(home.file, dst);
  }
  rel[id] = { ...r, status: "rejected", decided_by: by, decided_on: today() };
  return rel;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const by = arg("by");
  if (flag("list")) {
    for (const [id, r] of Object.entries(readRelocations())) console.log(`${id}  ${r.status}  ${keyOf(r.from)} → ${r.to ? keyOf(r.to) : "removed"}`);
    process.exit(0);
  }
  if (!by) { console.error("Need --by <id>"); process.exit(1); }
  if (arg("apply")) {
    const lines = readFileSync(arg("apply"), "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
    const items = loadItems();
    let rel = readRelocations(), moved = 0, removed = 0;
    for (const v of lines) {
      if (v.verdict === "stay") continue;
      const to = v.verdict === "remove" ? null : parseTo(v.to);
      rel = relocate(v.id, to, v.reason || "", by, items, rel);
      // Keep the in-memory list in step with the files for the next question.
      const fresh = loadItems(); items.length = 0; items.push(...fresh);
      to ? moved++ : removed++;
    }
    writeRelocations(rel);
    console.log(`Moved ${moved}, removed ${removed}, of ${lines.length} checked.`);
  } else if (arg("accept")) {
    const { rel, closed } = accept(arg("accept"), by);
    writeRelocations(rel);
    console.log(`Accepted the relocation of ${arg("accept")}${closed.length ? `; closed ${closed.length} open finding(s)` : ""}`);
  } else if (arg("reject")) {
    writeRelocations(reject(arg("reject"), by));
    console.log(`Rejected the relocation of ${arg("reject")}: it is back where it was`);
  } else { console.error("Give --apply, --accept, --reject or --list"); process.exit(1); }
}
