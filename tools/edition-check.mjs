// Edition cross-check (owner, 14 Dec 2026): a one-time exception to the review cycle, for the
// Foundation modules that changed in the ICMAI August 2026 edition (May 2027 onwards). Their
// questions were already reviewed and ruled, so they are not rewritten. ChatGPT, in the browser,
// reads every question of the module against the NEW edition and says whether it is still right
// and still in the syllabus, and lists the topics the new edition adds that no question covers.
// Flagged questions go to the reviewer (replace or keep) as findings in a supplement round; the
// gap topics are kept for writing new questions. ChatGPT changes nothing itself.
//
//   node tools/edition-check.mjs --brief  --subject "Business Laws" --chapter 2 [--part 1] --out <folder>
//       writes 1-brief.md, 2-questions.json, 3-edition-changes.md and 4-icmai-material.txt
//   node tools/edition-check.mjs --intake <reply.json> --subject "Business Laws" --chapter 2 [--part 1] [--dry]
//       checks the reply (nothing is recorded if anything is wrong), keeps it in
//       review/editions/<edition>/crosscheck/, and puts the flagged questions before the reviewer
//   node tools/edition-check.mjs --status
//
// --edition defaults to foundation-may-2027 (review/editions/<edition>/meta.json names the level).
// The modules to check are the ones whose units carry real changes in that edition's register.
// A module of more than 140 questions is split into parts of equal size.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { arg, flag, itemChapterNo, loadItems, readJson, readJsonl, ROOT, ROUNDS, slug, today } from "./lib.mjs";

const edition = arg("edition", "foundation-may-2027");
const EDIR = join(ROOT, "review", "editions", edition);
if (!existsSync(join(EDIR, "meta.json"))) { console.error(`No edition register at ${EDIR}.`); process.exit(1); }
const meta = readJson(join(EDIR, "meta.json"));
const level = meta.level;
const CDIR = join(EDIR, "crosscheck");
const MAXQ = 140;
const VERDICTS = ["ok", "edit-needed", "wrong-in-new", "out-in-new"];

// --- The register: real changes per module ------------------------------------------------------
const units = readdirSync(EDIR).filter((f) => f.endsWith(".json") && f !== "meta.json").flatMap((f) => readJson(join(EDIR, f)).units || []);
const unitChapter = (u) => { const m = /^(.*)-ch(\d+)/.exec(u.unit_id); return m ? { s: m[1], ch: Number(m[2]) } : null; };
const changedChapters = () => {
  const out = new Map();
  for (const u of units) {
    const c = unitChapter(u);
    if (!c || !(u.real_changes || []).length) continue;
    out.set(`${c.s}|${c.ch}`, c);
  }
  return [...out.values()];
};

const all = loadItems();
const subjects = [...new Set(all.filter((i) => i.level === level).map((i) => i.subject))];
const subjectOf = (s) => subjects.find((x) => slug(x) === s);
const chapterQs = (subject, ch) => all.filter((i) => i.level === level && i.subject === subject && itemChapterNo(i) === ch && !i.dropped);
const partsOf = (qs) => {
  const n = Math.max(1, Math.ceil(qs.length / MAXQ));
  return Array.from({ length: n }, (_, i) => qs.slice(Math.round((i * qs.length) / n), Math.round(((i + 1) * qs.length) / n)));
};
const unitName = (subject, ch, part, nParts) => `${slug(level)}-${slug(subject)}-ch${String(ch).padStart(2, "0")}${nParts > 1 ? `-p${part}` : ""}`;

// --- Status -------------------------------------------------------------------------------------
if (flag("status")) {
  let total = 0, done = 0;
  for (const c of changedChapters()) {
    const subject = subjectOf(c.s);
    const qs = chapterQs(subject, c.ch), parts = partsOf(qs);
    parts.forEach((p, i) => {
      const u = unitName(subject, c.ch, i + 1, parts.length);
      const f = join(CDIR, `${u}.json`);
      const r = existsSync(f) ? readJson(f) : null;
      total += p.length; if (r) done += p.length;
      console.log(`${u.padEnd(44)} ${String(p.length).padStart(4)} Qs  ${r ? `done ${r.checked_on}: ${r.flagged} flagged, ${r.gaps} gap topic(s)${r.round ? `, round ${r.round}` : ""}` : "to do"}`);
    });
  }
  console.log(`${done} of ${total} questions checked.`);
  process.exit(0);
}

// --- One module (part) -------------------------------------------------------------------------
const subject = arg("subject"), chapter = Number(arg("chapter", 0)), partNo = Number(arg("part", 1));
if (!subject || !chapter || (!flag("brief") && !arg("intake"))) {
  console.error('Needs --subject, --chapter and either --brief --out <folder> or --intake <reply.json>, or --status.');
  process.exit(1);
}
const qsAll = chapterQs(subject, chapter);
if (!qsAll.length) { console.error("No questions in that module."); process.exit(1); }
const parts = partsOf(qsAll);
if (partNo < 1 || partNo > parts.length) { console.error(`This module has ${parts.length} part(s).`); process.exit(1); }
const qs = parts[partNo - 1];
const unit = unitName(subject, chapter, partNo, parts.length);
const chUnits = units.filter((u) => { const c = unitChapter(u); return c && c.s === slug(subject) && c.ch === chapter; });

if (flag("brief")) {
  const out = arg("out");
  if (!out) { console.error("--brief needs --out <folder>."); process.exit(1); }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "2-questions.json"), JSON.stringify(qs, null, 2) + "\n", "utf8");

  const lines = [`# What changed in ${subject}, Module ${chapter}`, "", `A program compared the text of the two ICMAI editions unit by unit; the real changes it found are below, each with the questions that were checked against it on ${meta.compared_on}. This is a starting point, not the whole story: read the new edition yourself.`, ""];
  for (const u of chUnits) {
    lines.push(`## ${u.title} (${u.unit_id})`, "", `Assessment: ${u.assessment}.`, "");
    for (const c of u.real_changes || []) {
      lines.push(`### ${c.where}`, `- Old edition: ${c.old}`, `- New edition: ${c.new}`, `- What changed: ${c.what_changed}`);
      for (const q of c.questions || []) lines.push(`  - ${q.id}: ${q.verdict}. ${q.reason}`);
      lines.push("");
    }
    if ((u.new_topics || []).length) lines.push("New topics noted:", ...u.new_topics.map((t) => `- ${typeof t === "string" ? t : JSON.stringify(t)}`), "");
    if ((u.minor_changes || []).length) lines.push(`Minor changes (wording, examples, numbering): ${u.minor_changes.length}.`, "");
  }
  const points = (meta.ca_checks || []).filter((p) => p.where.startsWith(`${subject} ch ${chapter} `) || p.where.startsWith(`${subject} ch ${chapter},`));
  if (points.length) lines.push("## Points already sent to a CMA", "", ...points.map((p) => `- ${p.where}: ${p.point}`), "");
  writeFileSync(join(out, "3-edition-changes.md"), lines.join("\n"), "utf8");

  let material = false;
  try {
    const { chapterMaterial } = await import("./material.mjs");
    const m = await chapterMaterial(level, subject, chapter);
    if (m?.text) { writeFileSync(join(out, "4-icmai-material.txt"), m.text, "utf8"); material = m.note; }
  } catch { /* the brief works without it, but the run should not go ahead */ }
  if (!material) { console.error("The new edition's material could not be read. Do not run this pack."); process.exit(1); }

  const text = `# Edition check: CMA ${level} ${subject}, Module ${chapter}${parts.length > 1 ? `, part ${partNo} of ${parts.length}` : ""}

ICMAI has published a new edition of the study material: ${meta.edition}. Our MCQ bank for CMA ${level} was
written and reviewed against the previous edition (${meta.previous}). Every question here has already
been audited by three AI models and ruled by a CMA, so this is NOT a full audit: style, difficulty,
distractor quality and wording have been settled and must not be raised again.

Your only questions, for each of the ${qs.length} questions in \`2-questions.json\`:
**Is it still right under the new edition, and is its topic still in the new edition?**

Files:
- \`2-questions.json\`: the ${qs.length} questions, with their keyed answer (\`correct: true\`), solution and the why
  of every option.
- \`3-edition-changes.md\`: the real changes a comparison of the two editions found in this module, and the
  questions already checked against them. A starting point only: read the new edition yourself.
- \`4-icmai-material.txt\`: the NEW edition's text for this module. It is the authority.

## For every question, give one verdict

- \`ok\`: still right in every part (key, solution, every why, every figure, rule, section, name and date) and its
  topic is in the new edition.
- \`edit-needed\`: the keyed answer is still right, but the stem, an option, a why or the solution states something
  the new edition has changed (an old Act or code name, a renumbered section, an old rate, limit, date or term).
  A wording fix is enough.
- \`wrong-in-new\`: under the new edition the keyed answer is wrong, or a second option becomes defensible, or a
  figure, rule or treatment the question depends on has changed.
- \`out-in-new\`: the topic has left this module in the new edition (and is not elsewhere in the syllabus).

Judge only against what the new edition changed. A question the new edition does not touch is \`ok\` even if you
would have written it differently. If you are genuinely unsure after reading the material (for example the new
edition looks out of date or contradicts itself), give your best verdict and add the point to \`ca_points\`.

## Gap topics

List the topics the new edition **adds or substantially changes** in this module that no question in
\`2-questions.json\` tests. For each: where it is in the new edition, why it is examinable, and how many questions
it deserves (1 to 4). Do not list topics that were already in the previous edition.${parts.length > 1 ? ` This file holds part ${partNo} of
${parts.length} of the module's questions; list gaps only for topics none of these questions touch, and say in \`note\` that
the other parts may cover them.` : ""}

## Output

Reply with ONE JSON object in a single \`\`\`json code block, with nothing after it. Every question id in
\`2-questions.json\` appears exactly once in \`checked\`. For \`ok\`, give only the id and the verdict.

\`\`\`
{
  "unit": "${unit}",
  "checked": [
    {"id": "...", "verdict": "ok"},
    {"id": "...", "verdict": "edit-needed|wrong-in-new|out-in-new", "severity": "critical|major|minor",
     "reason": "what is wrong under the new edition", "new_edition_says": "short paraphrase, your own words",
     "material_ref": "heading or paragraph in the new edition", "fix": "what should change, or: replace the question"}
  ],
  "gaps": [ {"topic": "...", "material_ref": "...", "why": "...", "questions": 2} ],
  "ca_points": [ {"id": "question id or empty", "point": "..."} ],
  "note": "anything else, in under 60 words"
}
\`\`\`

Severity: \`critical\` when the keyed answer is wrong under the new edition, \`major\` when a fact, figure or rule in
the question is wrong but the key stands, \`minor\` for an outdated name or reference only. Write in your own words:
no run of 7 or more words copied from the material.
`;
  writeFileSync(join(out, "1-brief.md"), text, "utf8");
  console.log(`UNIT=${unit} QUESTIONS=${qs.length} PART=${partNo}/${parts.length} REAL_CHANGES=${chUnits.reduce((a, u) => a + (u.real_changes || []).length, 0)}`);
  console.log(`Files for ChatGPT in ${out}: 1-brief.md, 2-questions.json, 3-edition-changes.md, 4-icmai-material.txt (${material})`);
  process.exit(0);
}

// --- Intake ---------------------------------------------------------------------------------------
const intake = arg("intake"), dry = flag("dry");
let reply;
try {
  const raw = readFileSync(intake, "utf8").replace(/^﻿/, "").replace(/\r/g, "").split("\n").filter((l) => !/^\s*```/.test(l)).join("\n");
  reply = JSON.parse(raw);
} catch (err) { console.error(`Rejected: the reply is not one valid JSON object. ${err.message}`); process.exit(1); }
const errors = [];
if (reply.unit && reply.unit !== unit) errors.push(`the reply is for ${reply.unit}, not ${unit}`);
const checked = Array.isArray(reply.checked) ? reply.checked : (errors.push("checked must be a list"), []);
const gaps = Array.isArray(reply.gaps) ? reply.gaps : [];
const caPoints = Array.isArray(reply.ca_points) ? reply.ca_points : [];
const ids = new Set(qs.map((q) => q.id));
const seen = new Set();
for (const c of checked) {
  if (!ids.has(c.id)) { errors.push(`unknown question ${c.id}`); continue; }
  if (seen.has(c.id)) errors.push(`${c.id} appears twice`);
  seen.add(c.id);
  if (!VERDICTS.includes(c.verdict)) errors.push(`${c.id}: bad verdict ${c.verdict}`);
  if (c.verdict !== "ok") {
    if (!c.reason) errors.push(`${c.id}: no reason`);
    if (!["critical", "major", "minor"].includes(c.severity)) errors.push(`${c.id}: bad severity ${c.severity}`);
  }
}
const missing = [...ids].filter((id) => !seen.has(id));
if (missing.length) errors.push(`${missing.length} question(s) not checked, for example ${missing.slice(0, 3).join(", ")}`);
if (errors.length) {
  console.error(`Rejected: ${errors.length} problem(s). Nothing recorded.`);
  errors.slice(0, 30).forEach((e) => console.error(`  - ${e}`));
  process.exit(1);
}
const flagged = checked.filter((c) => c.verdict !== "ok");
// A CMA point that names one of these questions goes to the reviewer too, as an OTHER finding
// (a judgement for the reviewer; the question is not flagged as wrong for it).
const caById = new Map();
for (const p of caPoints) if (p && ids.has(String(p.id || "").trim())) (caById.get(p.id.trim()) || caById.set(p.id.trim(), []).get(p.id.trim())).push(String(p.point || ""));
const toReviewer = [...new Set([...flagged.map((c) => c.id), ...caById.keys()])];
const count = (v) => checked.filter((c) => c.verdict === v).length;
console.log(`${unit}: ${checked.length} checked. ok ${count("ok")}, edit-needed ${count("edit-needed")}, wrong-in-new ${count("wrong-in-new")}, out-in-new ${count("out-in-new")}. Gap topics: ${gaps.length}. CMA points: ${caPoints.length}.`);
if (dry) process.exit(0);

// The flagged questions go before the reviewer as findings in a supplement round of their own.
let round = null;
if (toReviewer.length) {
  const before = new Set(readdirSync(ROUNDS));
  execFileSync(process.execPath, [join(ROOT, "tools", "make-round.mjs"), "--level", level, "--subject", subject, "--chapter", String(chapter),
    "--ids", toReviewer.join(","), "--supplement", "--suffix", "edition", "--auditor", "gpt", "--max", "1000",
    "--purpose", `Edition check: questions ChatGPT flagged against the ${meta.edition}. Replace the question or keep it; CMA points to confirm.`], { stdio: "inherit" });
  round = readdirSync(ROUNDS).find((d) => !before.has(d));
  if (!round) { console.error("The round was not made."); process.exit(1); }
  const pack = readJsonl(join(ROUNDS, round, "pack", "full.jsonl"));
  const byId = new Map(flagged.map((c) => [c.id, c]));
  const CRIT = { "edit-needed": ["CUR-01", "currency"], "wrong-in-new": ["CUR-01", "currency"], "out-in-new": ["SYL-01", "syllabus_fit"] };
  const rows = pack.map((p) => {
    const c = byId.get(p.item_id);
    const findings = [];
    if (c) {
      const [criterion_id, parameter] = CRIT[c.verdict];
      const label = { "edit-needed": "Needs a wording fix", "wrong-in-new": "Wrong under the new edition", "out-in-new": "Topic left the new edition" }[c.verdict];
      findings.push({
        criterion_id, parameter, severity: c.severity, confidence: "high",
        summary: `Edition check (${meta.new_attempts.join(", ")}): ${label}. ${c.reason}`,
        evidence: [c.new_edition_says && `New edition: ${c.new_edition_says}`, c.material_ref && `Where: ${c.material_ref}`].filter(Boolean).join(" "),
        suggested_fix: `${c.fix || "Replace the question."} Reviewer: replace the question or keep it.`,
      });
    }
    const cp = caById.get(p.item_id);
    if (cp) findings.push({
      criterion_id: "OTHER", parameter: "conceptual_accuracy", severity: "minor", confidence: "medium",
      summary: `Edition check, point for a CMA to confirm: ${cp.join(" ")}`,
      evidence: `ChatGPT kept the question ${c ? "flagged as above" : "as right under the new edition"}; it raises this for a CMA.`,
      suggested_fix: "Confirm, then keep the question or correct it.",
    });
    return {
      item_id: p.item_id, blind_answer: String(p.marked_answer).split(",")[0], blind_confidence: "high",
      findings, criteria_feedback: "",
    };
  });
  mkdirSync(join(ROUNDS, round, "findings"), { recursive: true });
  writeFileSync(join(ROUNDS, round, "findings", "gpt.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
  execFileSync(process.execPath, [join(ROOT, "tools", "ingest.mjs"), "--round", round, "--auditor", "gpt"], { stdio: "inherit" });
}

mkdirSync(CDIR, { recursive: true });
writeFileSync(join(CDIR, `${unit}.json`), JSON.stringify({
  unit, level, subject, chapter, part: parts.length > 1 ? partNo : null, edition: meta.edition, checked_on: today(),
  model: "ChatGPT, in the browser", questions: qs.length, flagged: flagged.length, ca_points: caPoints.length, to_reviewer: toReviewer.length, gaps: gaps.length, round,
  counts: Object.fromEntries(VERDICTS.map((v) => [v, count(v)])), reply,
}, null, 2) + "\n", "utf8");
console.log(`Kept: review/editions/${edition}/crosscheck/${unit}.json${round ? `; ${toReviewer.length} question(s) for the reviewer are in round ${round}, on To rule.` : "; nothing for the reviewer."}`);
console.log(`Then: npm run validate, npm run build, and commit "Edition check: ${level} ${subject} ch ${chapter}${parts.length > 1 ? ` part ${partNo}` : ""} (ChatGPT)".`);
