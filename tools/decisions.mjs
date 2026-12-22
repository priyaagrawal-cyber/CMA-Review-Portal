// Read and write a round's decisions.md, the file the Academic Lead rules in.
//
//   ### d-5f0276 · boe-discount-contingent · ACC-04 · major · claude, gpt
//   The solution says the contingent liability is shown in the balance sheet.
//   - decision: accept
//   - note: Standard disclosure point.
//   - criteria: none
//   - by: radhika
//
// One block per question and criterion, however many auditors raised it.
// Blocks are matched by their d- id, so re-ingesting keeps what was written.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { hash } from "./lib.mjs";

export const decisionId = (itemId, criterionId) => `d-${hash(`${itemId}|${criterionId}`).slice(0, 6)}`;

// Beyond the ICMAI material. Once SYL-01 ("beyond the ICMAI material") is accepted on a question,
// its other findings are not fixed at this level: they are ruled "defer" with this note, and are
// to be fixed by the checker if the question moves to Intermediate or Final. "defer" counts as
// ruled, is not applied by apply-decisions (which applies accept and modify only) and, not being a
// reject, still counts against the question.
export const BEYOND = "SYL-01";
export const DEFER_NOTE = "Deferred: the question is beyond the ICMAI material at this level (SYL-01 accepted). Fix this if the question moves to Intermediate or Final.";
const isDeferral = (d) => /^defer/i.test(d.decision) && d.note.startsWith("Deferred: the question is beyond");

// Defer the open findings on every question in `items` (default: questions in this file with
// SYL-01 accepted). Returns the ids deferred.
export function deferBeyondIcai(decisions, by, items) {
  const beyond = items || new Set([...decisions.values()].filter((d) => d.criterion_id === BEYOND && /^accept/i.test(d.decision)).map((d) => d.item_id));
  const out = [];
  for (const d of decisions.values()) {
    if (d.decision || d.criterion_id === BEYOND || !beyond.has(d.item_id)) continue;
    d.decision = "defer"; d.note = DEFER_NOTE; d.by = by; d.criteria = "";
    out.push(d.id);
  }
  return out;
}
// The deferrals that hang on these SYL-01 rulings, so reopening SYL-01 reopens them too.
export function deferralsOf(decisions, syl01Ids) {
  const items = new Set(syl01Ids.map((id) => decisions.get(id)).filter((d) => d && d.criterion_id === BEYOND).map((d) => d.item_id));
  return [...decisions.values()].filter((d) => items.has(d.item_id) && isDeferral(d));
}

export function parseDecisions(md) {
  const out = new Map();
  const blocks = md.split(/^###\s+/m).slice(1);
  for (const b of blocks) {
    const [headLine, ...rest] = b.split("\n");
    const head = headLine.split("·").map((s) => s.trim());
    if (head.length < 5) continue;
    const d = {
      id: head[0], item_id: head[1], criterion_id: head[2], severity: head[3],
      auditors: head[4].split(",").map((s) => s.trim()).filter(Boolean),
      summary: "", decision: "", note: "", criteria: "", by: "", suggested_fix: "",
    };
    const summary = [];
    for (const line of rest) {
      const f = /^-\s*(decision|note|criteria|by|suggested)\s*:\s*(.*)$/.exec(line.trim());
      if (f) d[f[1] === "suggested" ? "suggested_fix" : f[1]] = f[2].trim();
      else if (line.trim() && !line.startsWith("#")) summary.push(line.trim());
    }
    d.summary = summary.join(" ");
    out.set(d.id, d);
  }
  return out;
}

export function readDecisions(path) {
  return existsSync(path) ? parseDecisions(readFileSync(path, "utf8")) : new Map();
}

const ORDER = { critical: 0, major: 1, minor: 2 };

export function writeDecisions(path, round, decisions) {
  const list = [...decisions.values()].sort((a, b) =>
    (a.decision ? 1 : 0) - (b.decision ? 1 : 0) || ORDER[a.severity] - ORDER[b.severity] || a.item_id.localeCompare(b.item_id));
  const open = list.filter((d) => !d.decision).length;
  const lines = [
    `# Decisions · ${round}`,
    "",
    `${list.length} finding(s), ${open} open. Fill in "decision" (accept, reject or modify), "note" and "by". Put any change the criteria need on the "criteria" line.`,
    "",
  ];
  for (const d of list) {
    lines.push(`### ${d.id} · ${d.item_id} · ${d.criterion_id} · ${d.severity} · ${d.auditors.join(", ")}`);
    lines.push(d.summary);
    if (d.suggested_fix) lines.push(`- suggested: ${d.suggested_fix}`);
    lines.push(`- decision: ${d.decision}`);
    lines.push(`- note: ${d.note}`);
    lines.push(`- criteria: ${d.criteria}`);
    lines.push(`- by: ${d.by}`);
    lines.push("");
  }
  writeFileSync(path, lines.join("\n"), "utf8");
  return { total: list.length, open };
}
