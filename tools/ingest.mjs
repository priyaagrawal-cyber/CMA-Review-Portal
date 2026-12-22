// Check an auditor's output and record it: a summary, the planted-fault score,
// and the round's decisions.md for the Academic Lead to rule in.
//
//   node tools/ingest.mjs --round <round> --auditor claude --from "<path to claude.jsonl>"
//   node tools/ingest.mjs --round <round> --auditor gpt        (reads findings/gpt.jsonl)
//
// Bad output is rejected rather than half-loaded, so counts stay trustworthy.
// Decisions already written are kept; a finding raised by a second auditor
// joins the existing block for that question and criterion.

import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { arg, MODEL_NAME, readJson, readJsonl, ROOT, ROUNDS } from "./lib.mjs";
import { BEYOND, decisionId, deferBeyondIcai, readDecisions, writeDecisions } from "./decisions.mjs";

const round = arg("round");
const auditor = arg("auditor");
if (!round || !auditor || !existsSync(join(ROUNDS, round))) {
  console.error("Needs --round <round> --auditor <id> [--from <file>]");
  process.exit(1);
}
const dir = join(ROUNDS, round);
const manifest = readJson(join(dir, "manifest.json"));
// Each round belongs to one model in the review order. Old rounds (before 3 Nov 2026) name none.
if (manifest.auditor && manifest.auditor !== auditor) {
  console.error(`Rejected: ${round} is the ${manifest.auditor} stage of this module, not ${auditor}. Make a round for ${auditor} first (make-round --auditor ${auditor}).`);
  process.exit(1);
}
const target = join(dir, "findings", `${auditor}.jsonl`);
const from = arg("from");
if (from) {
  // Browser copies often arrive inside code fences (several, if joined from "continue" pieces); drop them.
  const raw = readFileSync(from, "utf8").replace(/^﻿/, "").replace(/\r/g, "").split("\n").filter((l) => !/^\s*```/.test(l)).join("\n");
  writeFileSync(target, raw.trim() + "\n", "utf8");
} else if (!existsSync(target)) {
  console.error(`No file at ${target}. Save the auditor's output there or pass --from.`);
  process.exit(1);
}

const pack = new Map(readJsonl(join(dir, "pack", "full.jsonl")).map((r) => [r.item_id, r]));
const criteria = new Set(readJson(join(dir, "pack", "criteria.json")).criteria.map((c) => c.id));
const parameters = new Set(Object.keys(readJson(join(ROOT, "schema", "master-columns.json")).audit_parameters));
const SEVERITY = new Set(["critical", "major", "minor"]);
const CONFIDENCE = new Set(["high", "medium", "low"]);

let rows;
try {
  rows = readJsonl(target);
} catch (err) {
  console.error(`Rejected ${auditor}: a line is not valid JSON. ${err.message}`);
  process.exit(1);
}
const chapterRecord = rows.find((r) => r.item_id === "__chapter__") || { observations: [], criteria_feedback: "" };
rows = rows.filter((r) => r.item_id !== "__chapter__");

const errors = [];
const seen = new Set();
for (const r of rows) {
  if (!pack.has(r.item_id)) { errors.push(`unknown item ${r.item_id}`); continue; }
  if (seen.has(r.item_id)) errors.push(`two records for ${r.item_id}`);
  seen.add(r.item_id);
  const labels = pack.get(r.item_id).options.map((o) => o.label);
  if (!labels.includes(r.blind_answer)) errors.push(`${r.item_id}: blind answer "${r.blind_answer}" is not an option`);
  if (!Array.isArray(r.findings)) { errors.push(`${r.item_id}: findings must be a list`); continue; }
  for (const f of r.findings) {
    if (!criteria.has(f.criterion_id)) errors.push(`${r.item_id}: unknown criterion ${f.criterion_id}`);
    if (!parameters.has(f.parameter)) errors.push(`${r.item_id}: unknown parameter ${f.parameter}`);
    if (!SEVERITY.has(f.severity)) errors.push(`${r.item_id}: bad severity ${f.severity}`);
    if (!CONFIDENCE.has(f.confidence)) errors.push(`${r.item_id}: bad confidence ${f.confidence}`);
    if (!f.summary) errors.push(`${r.item_id}: finding without a summary`);
  }
}
const missing = [...pack.keys()].filter((id) => !seen.has(id));
if (missing.length) errors.push(`${missing.length} item(s) not reviewed, for example ${missing.slice(0, 3).join(", ")}`);
if (errors.length) {
  console.error(`Rejected ${auditor}: ${errors.length} problem(s). Nothing recorded.`);
  errors.slice(0, 30).forEach((e) => console.error(`  - ${e}`));
  if (errors.some((e) => e.startsWith("unknown item"))) {
    console.error("This reply names questions that are not in the current pack, so it was made from an older download. Open the pack again, download fresh files, and run them in a new chat.");
  }
  process.exit(1);
}

// --- Planted faults ---------------------------------------------------------
const has = (r, ...p) => r.findings.some((f) => p.includes(f.parameter));
const CAUGHT = {
  key_swap: (r) => r.blind_answer !== pack.get(r.item_id).marked_answer || has(r, "correct_answer", "solution", "explanations"),
  difficulty_shift: (r) => has(r, "difficulty"),
  difficulty_flip: (r) => has(r, "difficulty"),
  chapter_swap: (r) => has(r, "chapter_unit", "concept_tag"),
  foreign_question: (r) => has(r, "chapter_unit", "concept_tag", "syllabus_fit"),
  solution_swap: (r) => has(r, "solution", "explanations"),
  why_swap: (r) => has(r, "explanations", "distractors"),
};
const byId = new Map(rows.map((r) => [r.item_id, r]));
const canaries = readJson(join(dir, "canary-key.json")).map((c) => ({ ...c, caught: Boolean(byId.get(c.item_id) && CAUGHT[c.kind]?.(byId.get(c.item_id))) }));
const canaryIds = new Set(canaries.map((c) => c.item_id));

// --- Decisions --------------------------------------------------------------
const path = join(dir, "decisions.md");
const decisions = readDecisions(path);
const RANK = { critical: 0, major: 1, minor: 2 };
// Rulings already given on the same question and criterion, in an earlier round of this module
// by the same model under the same criteria version, carry forward: she rules once per model.
// A later model that raises a finding the Academic Lead already rejected at an earlier model's
// stage (same question, same criterion, any category) does not ask for the ruling twice (agreed
// with the owner, 18 Nov 2026): her conclusion stands, and the finding is rejected at once with a
// note. It appears on Reviewed, where "Change ruling" opens it again.
// Not closed: a finding she accepted or modified earlier (the question was changed since, so the
// later model is speaking about the corrected question), and any critical finding. Those stay
// open, and To rule shows the earlier ruling beside them. Exception: a difficulty finding (DIF-01)
// she ruled in any way is closed too, because the label she set is her final call (owner, 22 Nov 2026).
const prior = new Map();
const resolvedEarlier = new Map();
if (manifest.subject && manifest.chapter_no) {
  for (const other of readdirSync(ROUNDS).filter((r) => r !== round && existsSync(join(ROUNDS, r, "manifest.json")))) {
    const om = readJson(join(ROUNDS, other, "manifest.json"));
    if (om.level !== manifest.level || om.subject !== manifest.subject || om.chapter_no !== manifest.chapter_no) continue;
    if (om.criteria_version !== manifest.criteria_version || om.created_on > manifest.created_on) continue;
    if ((om.auditor || "claude") !== auditor) {
      if (om.created_on <= manifest.created_on) for (const d of readDecisions(join(ROUNDS, other, "decisions.md")).values()) {
        if (!/^(accept|modify|reject)/i.test(d.decision) || d.by === "auto") continue;
        const had = resolvedEarlier.get(d.id);
        if (!had || had.on <= om.created_on) resolvedEarlier.set(d.id, { ...d, from: other, on: om.created_on, model: MODEL_NAME[om.auditor || "claude"] });
      }
      continue;
    }
    for (const d of readDecisions(join(ROUNDS, other, "decisions.md")).values()) if (d.decision) prior.set(d.id, { ...d, from: other });
  }
}
let carried = 0, same = 0;
for (const r of rows) {
  if (canaryIds.has(r.item_id)) continue; // planted faults are not real findings
  for (const f of r.findings) {
    const id = decisionId(r.item_id, f.criterion_id);
    const d = decisions.get(id) || {
      id, item_id: r.item_id, criterion_id: f.criterion_id, severity: f.severity, auditors: [],
      summary: "", decision: "", note: "", criteria: "", by: "", suggested_fix: "",
    };
    if (!d.auditors.includes(auditor)) d.auditors.push(auditor);
    if (RANK[f.severity] < RANK[d.severity]) d.severity = f.severity;
    const tag = d.auditors.length > 1 ? `${auditor}: ` : "";
    if (!d.summary) d.summary = f.summary;
    else if (!d.summary.includes(f.summary)) d.summary += ` — ${tag}${f.summary}`;
    if (f.suggested_fix && !d.suggested_fix) d.suggested_fix = f.suggested_fix;
    if (!d.decision && prior.has(id)) {
      const p = prior.get(id);
      d.decision = p.decision; d.by = p.by; d.criteria = p.criteria;
      d.note = `carried from ${p.from}${p.note ? `: ${p.note}` : ""}`;
      carried++;
    }
    if (!d.decision && d.severity !== "critical" && resolvedEarlier.has(id)) {
      const p = resolvedEarlier.get(id);
      if (/^reject/i.test(p.decision)) {
        d.decision = "reject"; d.by = "auto"; d.criteria = "";
        d.note = `Same finding, already rejected at the ${p.model} stage (${p.from}) by ${p.by || "?"}${p.note ? `: ${p.note}` : ""}. Marked resolved here too.`;
        same++;
      } else if (d.criterion_id === "DIF-01") {
        // A difficulty label the Academic Lead has already set (accepted or modified) is her final
        // call: a later model disagreeing with that label does not reopen it (owner, 22 Nov 2026).
        d.decision = "reject"; d.by = "auto"; d.criteria = "";
        d.note = `Difficulty already ruled at the ${p.model} stage (${p.from}) by ${p.by || "?"} (${p.decision}); that ruling stands. Marked resolved here too.`;
        same++;
      }
    }
    decisions.set(id, d);
  }
}
// A question already accepted as beyond the ICMAI material, in this round or any earlier round of
// the module by any model, is not fixed at this level: its new findings are deferred at once.
const beyond = new Set([...decisions.values()].filter((d) => d.criterion_id === BEYOND && /^accept/i.test(d.decision)).map((d) => d.item_id));
if (manifest.subject && manifest.chapter_no) {
  for (const other of readdirSync(ROUNDS).filter((r) => r !== round && existsSync(join(ROUNDS, r, "manifest.json")))) {
    const om = readJson(join(ROUNDS, other, "manifest.json"));
    if (om.level !== manifest.level || om.subject !== manifest.subject || om.chapter_no !== manifest.chapter_no || om.created_on > manifest.created_on) continue;
    for (const d of readDecisions(join(ROUNDS, other, "decisions.md")).values()) if (d.criterion_id === BEYOND && /^accept/i.test(d.decision)) beyond.add(d.item_id);
  }
}
const deferred = beyond.size ? deferBeyondIcai(decisions, "auto", beyond) : [];
const written = writeDecisions(path, round, decisions);

// --- Summary ----------------------------------------------------------------
const real = rows.filter((r) => !canaryIds.has(r.item_id));
const disagree = real.filter((r) => r.blind_answer !== pack.get(r.item_id).marked_answer).map((r) => r.item_id);
const bySev = { critical: 0, major: 0, minor: 0 };
for (const r of real) for (const f of r.findings) bySev[f.severity]++;
writeFileSync(join(dir, `summary-${auditor}.json`), JSON.stringify({
  auditor, round, ingested_on: new Date().toISOString().slice(0, 10),
  reviewed: real.length, findings: Object.values(bySev).reduce((a, b) => a + b, 0), by_severity: bySev,
  blind_disagreements: disagree, canaries,
  observations: chapterRecord.observations || [],
  criteria_feedback: [
    ...(chapterRecord.criteria_feedback ? [{ item_id: "__chapter__", text: chapterRecord.criteria_feedback }] : []),
    ...rows.filter((r) => r.criteria_feedback).map((r) => ({ item_id: r.item_id, text: r.criteria_feedback })),
  ],
}, null, 2) + "\n", "utf8");

console.log(`${auditor} on ${round}: ${real.length} real questions, ${bySev.critical} critical, ${bySev.major} major, ${bySev.minor} minor.`);
console.log(`Blind answer differs from our key on ${disagree.length} question(s)${disagree.length ? `: ${disagree.join(", ")}` : ""}.`);
if (canaries.length) console.log(`Planted faults caught: ${canaries.filter((c) => c.caught).length} of ${canaries.length}.`);
console.log(`Decisions: ${written.total} finding(s), ${written.open} open${carried ? `, ${carried} ruling(s) carried from earlier rounds` : ""}${same ? `, ${same} closed as the same finding already rejected at an earlier model's stage` : ""}${deferred.length ? `, ${deferred.length} deferred (question beyond the ICMAI material)` : ""}, in review/rounds/${round}/decisions.md`);
