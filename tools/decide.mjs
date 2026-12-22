// Record the Academic Lead's ruling on one or more findings without editing decisions.md by hand.
//
//   node tools/decide.mjs --round foundation-accounting-ch06-r1 --id d-831b57 --decision accept --by radhika [--note "..."] [--criteria "..."]
//   node tools/decide.mjs --round <round> --id d-831b57,d-10eaa0 --decision accept --by radhika
//   node tools/decide.mjs --round <round> --all-open --decision accept --by radhika      (accept everything still open)
//   node tools/decide.mjs --round <round> --id d-831b57,d-10eaa0 --only-open --decision reject --by radhika --note "..."
//                                                                       (skip any of those ids already ruled; used by bulk buttons)
//   node tools/decide.mjs --round <round> --list                                          (print the open ones)
//   node tools/decide.mjs --round <round> --reopen --all [--by priya]                       (clear rulings so they are open again)
//   node tools/decide.mjs --round <round> --reopen --id d-831b57
//
// It only fills the decision, note, criteria and by lines of the matching block; nothing else in the file changes.
// The ruling is recorded, not applied: "Apply the accepted decisions for <chapter>" makes the edits.
// Accepting SYL-01 ("beyond the ICMAI material") also rules the question's other open findings
// "defer" (not fixed at this level); reopening that SYL-01 reopens them.
// A ruling on a difficulty finding (DIF-01) also rules the same finding still open in other
// unapplied rounds (several models raising it are shown as one card); --no-siblings turns this off.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ROUNDS, arg, flag } from "./lib.mjs";
import { BEYOND, deferBeyondIcai, deferralsOf, readDecisions, writeDecisions } from "./decisions.mjs";

const round = arg("round");
if (!round) { console.error("Need --round <round>"); process.exit(1); }
const path = join(ROUNDS, round, "decisions.md");
if (!existsSync(path)) { console.error(`No decisions.md for round ${round}`); process.exit(1); }

const decisions = readDecisions(path);

// The same difficulty finding (same decision id = same question + DIF-01) raised by several models
// sits open in several rounds; the portal shows it as one card, so one ruling settles every copy
// still open in a round whose fixes are not applied yet (owner, 28 Nov 2026). --no-siblings turns it off.
const SAME_RULING = (r) => `Same ruling as in ${r}: one card for the difficulty finding several models raised.`;
const siblingsOf = (ids, open) => {
  if (flag("no-siblings")) return [];
  const want = new Set(ids.filter((id) => decisions.get(id)?.criterion_id === "DIF-01"));
  if (!want.size) return [];
  const out = [];
  for (const r of readdirSync(ROUNDS)) {
    if (r === round) continue;
    const p = join(ROUNDS, r, "decisions.md");
    if (!existsSync(p) || existsSync(join(ROUNDS, r, "applied.json"))) continue;
    const ds = readDecisions(p);
    const hit = [...want].map((id) => ds.get(id)).filter((d) => d && d.criterion_id === "DIF-01" && open(d));
    if (hit.length) out.push({ r, p, ds, hit });
  }
  return out;
};

if (flag("list")) {
  const open = [...decisions.values()].filter((d) => !d.decision);
  console.log(`${open.length} open of ${decisions.size} in ${round}`);
  for (const d of open) console.log(`  ${d.id}  ${d.item_id}  ${d.criterion_id}  ${d.severity}  ${d.summary.slice(0, 90)}`);
  process.exit(0);
}

if (flag("reopen")) {
  if (existsSync(join(ROUNDS, round, "applied.json"))) { console.error("This round's fixes are already applied; reopen is refused. Make a new round instead."); process.exit(1); }
  const who = arg("by");
  const pick = flag("all") ? [...decisions.values()].filter((d) => d.decision && (!who || d.by === who)) : (arg("id") || "").split(",").map((x) => decisions.get(x.trim())).filter(Boolean);
  // Reopening a "beyond the ICMAI material" acceptance reopens the findings it deferred.
  for (const d of deferralsOf(decisions, pick.map((d) => d.id))) if (!pick.includes(d)) pick.push(d);
  for (const d of pick) { d.decision = ""; d.note = ""; d.criteria = ""; d.by = ""; }
  const { total, open } = writeDecisions(path, round, decisions);
  let also = 0;
  for (const { r, p, ds, hit } of siblingsOf(pick.map((d) => d.id), (d) => d.decision && (d.note || "").startsWith(SAME_RULING(round)))) {
    for (const d of hit) { d.decision = ""; d.note = ""; d.criteria = ""; d.by = ""; also++; }
    writeDecisions(p, r, ds);
  }
  if (also) console.log(`Also reopened ${also} copy(ies) of the same difficulty finding in other rounds.`);
  console.log(`Reopened ${pick.length} ruling(s) in ${round}. ${open} of ${total} open.`);
  process.exit(0);
}

const decision = (arg("decision") || "").toLowerCase();
// "remove": the reviewer asks to take the question out of the question bank. It rules the
// question's open findings, so the question moves to Reviewed, where the removal is approved
// (the question is then dropped) or the question is kept (the "remove" rulings are reopened).
if (!["accept", "reject", "modify", "remove"].includes(decision)) { console.error("Need --decision accept|reject|modify|remove"); process.exit(1); }
const by = arg("by");
if (!by) { console.error("Need --by <reviewer id>"); process.exit(1); }
const note = arg("note") || "";
const criteria = arg("criteria") || "";
if (decision === "modify" && !note) { console.error("A modify ruling needs --note saying what to do instead"); process.exit(1); }
if (decision === "remove" && !note) { console.error("A remove ruling needs --note giving the reason"); process.exit(1); }

let ids;
if (flag("all-open")) ids = [...decisions.values()].filter((d) => !d.decision).map((d) => d.id);
else ids = (arg("id") || "").split(",").map((s) => s.trim()).filter(Boolean);
if (!ids.length) { console.error("Need --id d-xxxxxx[,d-yyyyyy] or --all-open"); process.exit(1); }

const missing = ids.filter((id) => !decisions.has(id));
if (missing.length) { console.error(`Not in this round: ${missing.join(", ")}`); process.exit(1); }
if (flag("only-open")) {
  ids = ids.filter((id) => !decisions.get(id).decision);
  if (!ids.length) { const { total, open } = writeDecisions(path, round, decisions); console.log(`0 ruling(s) recorded: all already ruled.\n${open} of ${total} still open.`); process.exit(0); }
}

// Accepting "beyond the ICMAI material" (SYL-01) on a question defers its other open findings at
// this level, including any in the same batch (e.g. "accept all"): they are not fixed here.
const beyondItems = decision === "accept" ? new Set(ids.map((id) => decisions.get(id)).filter((d) => d.criterion_id === BEYOND).map((d) => d.item_id)) : new Set();
ids = ids.filter((id) => { const d = decisions.get(id); return !(beyondItems.has(d.item_id) && d.criterion_id !== BEYOND && !d.decision); });
for (const id of ids) {
  const d = decisions.get(id);
  d.decision = decision;
  d.by = by;
  if (note) d.note = note;
  if (criteria) d.criteria = criteria;
}
const deferred = beyondItems.size ? deferBeyondIcai(decisions, by, beyondItems) : [];
const { total, open } = writeDecisions(path, round, decisions);
console.log(`${ids.length} ruling(s) recorded as "${decision}" by ${by} in ${round}: ${ids.join(", ")}`);
for (const { r, p, ds, hit } of siblingsOf(ids, (d) => !d.decision)) {
  for (const d of hit) { d.decision = decision; d.by = by; d.note = `${SAME_RULING(round)}${note ? " " + note : ""}`; if (criteria) d.criteria = criteria; }
  writeDecisions(p, r, ds);
  console.log(`Same ruling recorded in ${r} for the same difficulty finding: ${hit.map((d) => d.id).join(", ")}`);
}
if (deferred.length) console.log(`Deferred ${deferred.length} other finding(s) on question(s) beyond the ICMAI material: ${deferred.join(", ")}`);
console.log(`${open} of ${total} still open. Next: "Apply the accepted decisions for the module" when the open count is 0, or when you want the accepted ones applied now.`);
