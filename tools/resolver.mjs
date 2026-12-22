// The ChatGPT resolver step of the resolver order (make-round --chain 2).
//
// Claude and Gemini have each audited the same questions. ChatGPT then gets the questions, both
// sets of findings and the ICMAI material, in one chat, through the browser (no API). It rules every
// finding that is not a judgement call, corrects the questions, checks every question itself and
// fixes what it finds. What stays for the reviewer: the judgement calls (difficulty level, beyond
// the ICMAI material, Other) raised by any of the three models, and the points ChatGPT itself could
// not settle and marks for a CMA to check.
//
//   node tools/resolver.mjs --brief  --level Foundation --subject Accounting --chapter 6 --out <folder>
//       writes 1-brief.md, 2-questions.json, 3-findings.md and 4-icmai-material.txt to give to ChatGPT
//
//   node tools/resolver.mjs --intake <reply.json> --level Foundation --subject Accounting --chapter 6 [--dry]
//       checks the reply; if anything is wrong nothing is recorded. Otherwise it writes the corrected
//       questions, records ChatGPT's rulings (by: gpt), puts its own judgement points before the
//       reviewer, keeps the reply in the round, and marks the rounds as resolved.
//
//   node tools/resolver.mjs --intake <reply.json> --judgement-only --rounds <round> --level ... --subject ... --chapter ...
//       for a reply whose rulings and corrections were recorded by hand earlier: adds only ChatGPT's own
//       judgement points to that round, as open findings for the reviewer.
//
// --rounds a,b names the rounds to work on (default: the module's rounds made with --chain 2).
// After --intake: npm run validate, npm run build, and commit with "ChatGPT resolver" in the
// subject line (the Module review page reads that to show what ChatGPT changed).

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { arg, flag, itemChapterNo, parseChapter, DIFF, loadCases, loadItems, MODEL_NAME, readJson, readJsonl, ROUNDS, roundOrder, slug, today } from "./lib.mjs";
import { criteriaFor, latestCriteria } from "./criteria.mjs";
import { decisionId, readDecisions, writeDecisions } from "./decisions.mjs";
import { problemsOf } from "./checks.mjs";
import { pick as pickNames } from "./names.mjs";

// The reviewer's calls. ChatGPT never rules these and never changes a question for them.
export const JUDGEMENT = ["DIF-01", "SYL-01", "OTHER"];

const level = arg("level"), subject = arg("subject"), chapter = parseChapter(arg("level"), arg("subject"), arg("chapter", 0));
const brief = flag("brief"), intake = arg("intake"), dry = flag("dry");
if (!level || !subject || !chapter || (!brief && !intake)) {
  console.error('Needs --level, --subject, --chapter and either --brief --out <folder> or --intake <reply.json>.');
  process.exit(1);
}
const unit = `${slug(level)}-${slug(subject)}-ch${String(chapter).padStart(2, "0")}`;

// --- The module's questions and rounds -----------------------------------------------------------
const all = loadItems();
const inChapter = all.filter((it) => it.level === level && it.subject === subject && itemChapterNo(it) === chapter);
let active = inChapter.filter((it) => !it.dropped);
if (!active.length) { console.error("No questions in that module."); process.exit(1); }

let rounds;
if (arg("rounds")) rounds = String(arg("rounds")).split(",").map((r) => r.trim()).filter(Boolean);
else {
  const byPart = new Map();
  for (const r of readdirSync(ROUNDS).filter((d) => existsSync(join(ROUNDS, d, "manifest.json"))).sort(roundOrder)) {
    const m = readJson(join(ROUNDS, r, "manifest.json"));
    if (m.level !== level || m.subject !== subject || m.chapter_no !== chapter || m.chain !== 2 || m.supplement) continue;
    if (m.stage === "claude" || m.stage === "gemini") byPart.set(`${m.stage}|${m.part || 0}`, r);
  }
  rounds = [...byPart.values()].sort(roundOrder);
}
const R = rounds.map((r) => {
  const dir = join(ROUNDS, r);
  if (!existsSync(join(dir, "manifest.json"))) { console.error(`No round ${r}.`); process.exit(1); }
  const manifest = readJson(join(dir, "manifest.json"));
  const auditor = manifest.auditor || "claude";
  const ingested = existsSync(join(dir, `summary-${auditor}.json`));
  return { round: r, dir, manifest, auditor, ingested, decisions: readDecisions(join(dir, "decisions.md")) };
});
if (!R.length) { console.error("This module has no rounds made with --chain 2. Name the rounds with --rounds a,b to use other rounds."); process.exit(1); }
if (!arg("rounds")) {
  const notIn = R.filter((x) => !x.ingested);
  if (notIn.length) { console.error(`Not ready: ${notIn.map((x) => `${MODEL_NAME[x.auditor]}'s findings for ${x.round}`).join(" and ")} are not in yet.`); process.exit(1); }
  if (!R.some((x) => x.auditor === "gemini")) { console.error("Not ready: the Gemini round on the same questions has not been made (make-round --auditor gemini --chain 2)."); process.exit(1); }
}
// Supplement rounds (new questions added to a module whose other questions are already reviewed):
// ChatGPT sees and checks only the questions those rounds hold, not the whole module.
const supplementOnly = R.every((x) => x.manifest.supplement);
if (supplementOnly) {
  const ids = new Set(R.flatMap((x) => x.manifest.question_ids || []));
  active = active.filter((q) => ids.has(q.id));
  if (!active.length) { console.error("None of the supplement rounds' questions is active in the module."); process.exit(1); }
}
const openOf = (x) => [...x.decisions.values()].filter((d) => !d.decision);
const allOpen = R.flatMap((x) => openOf(x).map((d) => ({ ...d, round: x.round })));
const okCriteria = criteriaFor(latestCriteria(level), [subject]).map((c) => c.id).filter((id) => !JUDGEMENT.includes(id));
const prefixes = active.map((q) => q.id.split("-")[0]);
const idPrefix = `${[...new Set(prefixes)].sort((a, b) => prefixes.filter((p) => p === b).length - prefixes.filter((p) => p === a).length)[0]}-g-${String(chapter).padStart(2, "0")}-`;
const last = R[R.length - 1];
// Case studies (Final Paper 6): the facts the module's questions rest on, kept once per case.
const caseMap = loadCases();
const chapterCases = [...new Set(active.map((q) => q.case_id).filter(Boolean))].sort().map((id) => caseMap.get(id)).filter(Boolean);

// =================================================================================================
if (brief) {
  const out = arg("out");
  if (!out) { console.error("--brief needs --out <folder>."); process.exit(1); }
  mkdirSync(out, { recursive: true });

  writeFileSync(join(out, "2-questions.json"), JSON.stringify(active, null, 2) + "\n", "utf8");

  // Findings, round by round. Each model saw the options in its own shuffled order, so the letters
  // its findings use are printed with the question.
  const lines = [`# Findings on ${unit}`, "", "A finding is open when its \"decision:\" line is empty.", ""];
  for (const x of R) {
    const pack = new Map(readJsonl(join(x.dir, "pack", "full.jsonl")).map((q) => [q.item_id, q]));
    const found = new Map();
    const file = join(x.dir, "findings", `${x.auditor}.jsonl`);
    if (existsSync(file)) for (const r of readJsonl(file)) for (const f of r.findings || []) found.set(decisionId(r.item_id, f.criterion_id), f);
    lines.push(`## Round ${x.round}: ${MODEL_NAME[x.auditor]}'s findings`, "");
    const byQ = new Map();
    for (const d of x.decisions.values()) (byQ.get(d.item_id) || byQ.set(d.item_id, []).get(d.item_id)).push(d);
    if (!byQ.size) lines.push("No findings.", "");
    for (const [qid, ds] of byQ) {
      const p = pack.get(qid);
      lines.push(`### Question ${qid}`);
      if (p) lines.push(`Option letters ${MODEL_NAME[x.auditor]} saw: ${p.options.map((o) => `${o.label} = "${String(o.text).slice(0, 70)}"`).join("; ")}. Its key: ${p.marked_answer}.`);
      for (const d of ds) {
        const f = found.get(d.id) || {};
        lines.push("", `- finding_id: ${d.id}`, `  round: ${x.round}`, `  criterion: ${d.criterion_id}${JUDGEMENT.includes(d.criterion_id) ? " (judgement call: leave for the reviewer)" : ""}`, `  severity: ${d.severity}`, `  found: ${d.summary}`);
        if (f.evidence) lines.push(`  evidence: ${f.evidence}`);
        if (d.suggested_fix) lines.push(`  suggested fix: ${d.suggested_fix}`);
        lines.push(`  decision: ${d.decision}${d.decision ? ` (by ${d.by || "?"}${d.note ? `: ${d.note}` : ""})` : ""}`);
      }
      lines.push("");
    }
  }
  writeFileSync(join(out, "3-findings.md"), lines.join("\n"), "utf8");

  if (chapterCases.length) writeFileSync(join(out, "5-cases.json"), JSON.stringify(chapterCases, null, 2) + "\n", "utf8");
  let materialNote = "not available: say so in your reply and work from the law, standards and syllabus as you know them";
  if (chapterCases.length) materialNote = "ICMAI publishes no study material for this paper: it applies the other Final papers. Work from the law, standards and notifications applicable to the exam these questions are written for";
  else try {
    const { chapterMaterial } = await import("./material.mjs");
    const m = await chapterMaterial(level, subject, chapter);
    if (m?.text) { writeFileSync(join(out, "4-icmai-material.txt"), m.text, "utf8"); materialNote = "the authority; everything must agree with it"; }
  } catch { /* the brief says the material is missing */ }

  const models = [...new Set(R.map((x) => MODEL_NAME[x.auditor]))].join(" and ");
  const text = `# Resolver pass: CMA ${level} ${subject}, Module ${chapter}

You are the resolver for this MCQ bank, written for CMA ${level} students. ${models} have each audited the
same questions, separately. Nobody has ruled on their findings yet. You see everything:

- \`2-questions.json\`: the ${active.length} questions as they stand.
- \`3-findings.md\`: every finding, round by round (${R.map((x) => `\`${x.round}\` is ${MODEL_NAME[x.auditor]}'s`).join(", ")}).
  ${allOpen.length} findings are open. Each model saw the options in its own order: the letters its findings use
  are printed with each question.
${chapterCases.length ? `- \`5-cases.json\`: the ${chapterCases.length} case studies these questions belong to. Every question names its case in
  \`case_id\`; read a case in full before its questions. Every figure, date and fact a question, its options,
  solution and working use must agree with its case, and no question may depend on, or give away, the answer
  of another question of the same case.
- There is no \`4-icmai-material.txt\`: ${materialNote}.` : `- \`4-icmai-material.txt\`: the ICMAI ${level} study material for this module (${materialNote}).`}${supplementOnly ? `

These ${active.length} questions were added to the module later. The module's other questions have already been
reviewed and are not part of this pass: check and change only these ${active.length}, and add no new questions.` : ""}

## Your job

1. **Resolve every open finding**, with these exceptions, which you leave for the reviewer:
   - **Judgement calls:** ${JUDGEMENT.join(", ")} (difficulty level, beyond the ICMAI material, and Other). List each under
     \`left_for_reviewer\` with reason "judgement". Never change a question for one of these, and never change a
     question's \`difficulty\`.
   - **Points you cannot settle yourself:** only where you are genuinely unsure after checking the material
     (for example the material looks out of date against the current Act, standard or notification). List it
     under \`left_for_reviewer\` with reason "ca-verify" and give your view in \`note\`. Do not use this for
     findings you can decide.

   For every other open finding decide accept, reject or modify against the material, with a short reason,
   and make the correction in the question. The same finding id can appear in more than one round (it comes
   from question + criterion), so always give the \`round\` with the id. If both models raised the same point,
   resolve both entries the same way. A wrong answer key is yours to correct too: say so plainly in the reason.
   DIS-01 (a weak or easy-to-rule-out wrong option): one or two such options per question are acceptable, so
   reject these with that reason unless the option is factually wrong, a duplicate, or makes a second answer
   defensible.
2. **Do your own check** of all ${active.length} questions against the material: correct answer, only one defensible
   answer, a solution consistent with it, the step-by-step \`working\` (where a question has one) correct in every
   step and figure, complete, and arriving at exactly the keyed answer (a computing question with no \`working\` is a
   finding too), the right rule, treatment or section, figures recomputed, a clear stem
   with no give-away, real misconceptions, tags. Report each new problem under \`new_findings\` and correct it.
   Your own difficulty, syllabus or Other concerns go under \`judgement_findings\`; do not change the question
   for them.
3. **Change only what a finding asks for.** A question may appear in \`changed_questions\` only if an accepted or
   modified finding, or one of your \`new_findings\`, is about it. Leave every other question exactly as it is.
4. **Never reduce the question count.** If a question must go, write a replacement on the same concept.
5. **Originality:** every new or rewritten wording must be your own. No run of 7 or more consecutive words
   may match the ICMAI material, past papers, RTPs or MTPs. Exception: official definitions quoted from an Act, rule, Accounting Standard, Ind AS or Standard on Auditing, and fixed legal or technical phrases (for example \"true and fair view\", \"free from material misstatement, whether due to fraud or error\"), may and should use the exact official words.
   Do not reuse the material's illustrations, names or
   figures. When you write a new question or change a name, take names from this list (our own, least used
   first), not from the material: ${(() => { const p = pickNames(12); return `companies: ${p.companies.join("; ")}; people: ${p.people.join("; ")}`; })()}.
   Real names (court cases, regulators, government bodies, real companies) stay as they are.
6. **Don't give the answer away by form.** The correct option must not be clearly longer than the longest wrong
   option and must match the others in shape. The stem must not echo the correct option's key word. No
   "All/None/Both/Neither of these" options. Do not mention "the material" or "the module" in question text.${chapterCases.length ? `
7. **Case facts.** Where the right fix is in the case itself (a missing fact, figures that do not agree, a fact
   against the law), correct the case and list the FULL case object under \`changed_cases\`, same schema as
   \`5-cases.json\`, with \`id\`, \`level\`, \`subject\` and \`chapter\` unchanged. Change a case only where an accepted or
   modified finding, or one of your \`new_findings\`, on one of its questions asks for it, and check that every
   other question of that case still agrees with the corrected facts.` : ""}

## Output

Reply with ONE JSON object in a single \`\`\`json code block, with nothing after it:

\`\`\`
{
  "unit": "${unit}",
  "resolutions": [
    {"round": "${R.map((x) => x.round).join("|")}", "finding_id": "d-xxxxxx", "question_id": "...",
     "decision": "accept|reject|modify", "reason": "...", "material_ref": "section, heading or short location"}
  ],
  "left_for_reviewer": [ {"round": "...", "finding_id": "d-xxxxxx", "reason": "judgement|ca-verify", "note": "your view"} ],
  "new_findings": [
    {"question_id": "...", "criterion": "${okCriteria.join("|")}",
     "severity": "critical|major|minor", "problem": "...", "fix": "...", "material_ref": "..."}
  ],
  "judgement_findings": [
    {"question_id": "...", "criterion": "${JUDGEMENT.join("|")}", "severity": "major|minor", "problem": "...", "suggested": "..."}
  ],
  "changed_questions": [ <the FULL question object, same schema as 2-questions.json, for every question you changed> ],
  "replaced_questions": [ {"removed_id": "...", "reason": "...", "replacement": <FULL new question object>} ],
  "added_questions": [ {"reason": "concept with no or too few questions", "question": <FULL new question object>} ]${chapterCases.length ? `,
  "changed_cases": [ <the FULL case object, same schema as 5-cases.json, for every case you changed> ]` : ""}
}
\`\`\`

Rules for question objects: keep the schema and field names exactly as in \`2-questions.json\`. Keep \`id\`,
\`level\`, \`subject\`, \`chapter\` and \`difficulty\` unchanged for changed questions. Give a new question an id starting
\`${idPrefix}\`, with \`"source_file": "chatgpt-resolver"\`, \`"source_ref": null\` and
\`"review_status": "awaiting-ca-verification"\`. Exactly one correct option for \`answer_kind: "single"\`; every wrong
option has a \`misconception\` and a \`why\`. Every open finding appears exactly once, in \`resolutions\` or in
\`left_for_reviewer\`.
`;
  writeFileSync(join(out, "1-brief.md"), text, "utf8");
  mkdirSync(join(last.dir, "resolver"), { recursive: true });
  writeFileSync(join(last.dir, "resolver", "brief.md"), text, "utf8");
  console.log(`UNIT=${unit} ROUNDS=${R.map((x) => x.round).join(",")} QUESTIONS=${active.length} OPEN=${allOpen.length} JUDGEMENT=${allOpen.filter((d) => JUDGEMENT.includes(d.criterion_id)).length}`);
  console.log(`Files for ChatGPT in ${out}: 1-brief.md, 2-questions.json, 3-findings.md${existsSync(join(out, "4-icmai-material.txt")) ? ", 4-icmai-material.txt" : " (no ICMAI material found)"}${chapterCases.length ? ", 5-cases.json" : ""}`);
  process.exit(0);
}

// =================================================================================================
// Intake.
let reply;
try {
  const raw = readFileSync(intake, "utf8").replace(/^﻿/, "").replace(/\r/g, "").split("\n").filter((l) => !/^\s*```/.test(l)).join("\n");
  reply = JSON.parse(raw);
} catch (err) { console.error(`Rejected: the reply is not one valid JSON object. ${err.message}`); process.exit(1); }

const errors = [], warnings = [];
const list = (k) => (Array.isArray(reply[k]) ? reply[k] : (reply[k] === undefined ? [] : (errors.push(`${k} must be a list`), [])));
const resolutions = list("resolutions"), leftFor = list("left_for_reviewer"), newFindings = list("new_findings"), judgementFindings = list("judgement_findings");
const changed = list("changed_questions"), replaced = list("replaced_questions"), added = list("added_questions");
if (reply.unit && reply.unit !== unit) errors.push(`the reply is for ${reply.unit}, not ${unit}`);

// Every open finding exactly once.
const key = (round, id) => `${round}|${id}`;
const openKeys = new Map(allOpen.map((d) => [key(d.round, d.id), d]));
const answered = new Map();
for (const [kind, rows] of [["resolutions", resolutions], ["left_for_reviewer", leftFor]]) for (const r of rows) {
  const k = key(r.round, r.finding_id);
  if (!openKeys.has(k)) { errors.push(`${kind}: ${r.finding_id} in ${r.round} is not an open finding`); continue; }
  if (answered.has(k)) errors.push(`${r.finding_id} in ${r.round} is answered twice`);
  answered.set(k, kind);
  const d = openKeys.get(k);
  if (kind === "resolutions") {
    if (!["accept", "reject", "modify"].includes(r.decision)) errors.push(`${r.finding_id}: decision must be accept, reject or modify`);
    if (JUDGEMENT.includes(d.criterion_id)) errors.push(`${r.finding_id} (${d.criterion_id} on ${d.item_id}) is a judgement call: it must be left for the reviewer, not ruled`);
    if (!r.reason) errors.push(`${r.finding_id}: no reason given`);
  } else if (!["judgement", "ca-verify"].includes(r.reason)) errors.push(`${r.finding_id}: left_for_reviewer reason must be judgement or ca-verify`);
  else if (r.reason === "ca-verify" && !r.note) errors.push(`${r.finding_id}: a ca-verify point needs ChatGPT's view in note`);
}
const unanswered = [...openKeys.keys()].filter((k) => !answered.has(k));
if (unanswered.length) errors.push(`${unanswered.length} open finding(s) not answered, for example ${unanswered.slice(0, 3).join(", ")}`);

// Its own findings.
const activeById = new Map(active.map((q) => [q.id, q]));
for (const f of newFindings) {
  if (!activeById.has(f.question_id)) errors.push(`new_findings: unknown question ${f.question_id}`);
  if (!okCriteria.includes(f.criterion)) errors.push(`new_findings on ${f.question_id}: ${f.criterion} is ${JUDGEMENT.includes(f.criterion) ? "a judgement call and belongs under judgement_findings" : "not a criterion"}`);
  if (!f.problem) errors.push(`new_findings on ${f.question_id}: no problem stated`);
}
for (const f of judgementFindings) {
  if (!activeById.has(f.question_id)) errors.push(`judgement_findings: unknown question ${f.question_id}`);
  if (!JUDGEMENT.includes(f.criterion)) errors.push(`judgement_findings on ${f.question_id}: ${f.criterion} is not a judgement criterion`);
  if (!f.problem) errors.push(`judgement_findings on ${f.question_id}: no problem stated`);
}

if (flag("judgement-only")) {
  const bad = errors.filter((e) => e.startsWith("judgement_findings"));
  if (bad.length) { console.error(`Rejected: ${bad.length} problem(s).`); bad.forEach((e) => console.error(`  - ${e}`)); process.exit(1); }
  let addedN = 0;
  for (const f of judgementFindings) {
    const id = decisionId(f.question_id, f.criterion);
    const d = last.decisions.get(id);
    if (d && (d.auditors.includes("gpt") || d.summary.includes(f.problem))) continue;
    if (d) { d.auditors.push("gpt"); d.summary += ` — ChatGPT: ${f.problem}`; if (d.decision) continue; }
    else last.decisions.set(id, { id, item_id: f.question_id, criterion_id: f.criterion, severity: ["critical", "major", "minor"].includes(f.severity) ? f.severity : "minor", auditors: ["gpt"], summary: f.problem, decision: "", note: "", criteria: "", by: "", suggested_fix: f.suggested || "" });
    addedN++;
  }
  if (!dry) writeDecisions(join(last.dir, "decisions.md"), last.round, last.decisions);
  console.log(`${addedN} of ${judgementFindings.length} ChatGPT judgement point(s) ${dry ? "would be" : ""} put before the reviewer in ${last.round}.`);
  process.exit(0);
}

// Questions: changed only where a finding asks for it.
const reason = new Set([
  ...resolutions.filter((r) => r.decision === "accept" || r.decision === "modify").map((r) => openKeys.get(key(r.round, r.finding_id))?.item_id),
  ...newFindings.map((f) => f.question_id),
].filter(Boolean));
// Compared without regard to the order of the fields.
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
const clean = (q) => JSON.stringify(sorted(q));
const realChanges = [];
const seenChanged = new Set();
for (const q of changed) {
  const cur = q && activeById.get(q.id);
  if (!cur) { errors.push(`changed_questions: unknown question ${q?.id}`); continue; }
  if (seenChanged.has(q.id)) errors.push(`changed_questions: ${q.id} appears twice`);
  seenChanged.add(q.id);
  if (clean(cur) === clean(q)) continue; // sent back unchanged
  if (!reason.has(q.id)) errors.push(`${q.id} was changed, but no accepted finding and no new finding is about it`);
  for (const k of ["level", "subject", "chapter", "case_id"]) if (q[k] !== cur[k]) errors.push(`${q.id}: ${k} was changed`);
  if (q.difficulty !== cur.difficulty) errors.push(`${q.id}: difficulty was changed from ${DIFF[cur.difficulty]} to ${DIFF[q.difficulty] || q.difficulty}; difficulty is the reviewer's call`);
  for (const p of problemsOf(q)) errors.push(`${q.id}: ${p}`);
  realChanges.push(q);
}
const allIds = new Set(all.map((q) => q.id));
const newIds = new Set();
const checkNew = (q, where) => {
  if (!q || !q.id) { errors.push(`${where}: a new question has no id`); return; }
  if (allIds.has(q.id) || newIds.has(q.id)) errors.push(`${where}: id ${q.id} is already used`);
  newIds.add(q.id);
  if (q.level !== level || q.subject !== subject || !active.some((x) => x.chapter === q.chapter)) errors.push(`${where}: ${q.id} is not filed under this module`);
  if (chapterCases.length && !chapterCases.some((c) => c.id === q.case_id)) errors.push(`${where}: ${q.id} must name one of this module's cases in case_id`);
  for (const p of problemsOf(q)) errors.push(`${q.id}: ${p}`);
};
const removedIds = new Set();
for (const r of replaced) {
  if (!activeById.has(r.removed_id)) { errors.push(`replaced_questions: unknown question ${r.removed_id}`); continue; }
  if (removedIds.has(r.removed_id) || seenChanged.has(r.removed_id)) errors.push(`${r.removed_id} is replaced and also changed, or replaced twice`);
  removedIds.add(r.removed_id);
  if (!r.reason) errors.push(`replaced_questions: no reason for removing ${r.removed_id}`);
  checkNew(r.replacement, `replacement for ${r.removed_id}`);
}
for (const a of added) checkNew(a.question, "added_questions");
for (const id of reason) if (!realChanges.some((q) => q.id === id) && !removedIds.has(id)) warnings.push(`${id}: a finding was accepted or raised, but the question was not changed`);
if (active.length - removedIds.size + replaced.length + added.length < active.length) errors.push("the question count would go down");

// Case facts: changed only where a finding on one of the case's questions asks for it.
const changedCases = list("changed_cases");
const realCaseChanges = [];
for (const c of changedCases) {
  const cur = c && chapterCases.find((x) => x.id === c.id);
  if (!cur) { errors.push(`changed_cases: ${c?.id} is not one of this module's cases`); continue; }
  if (realCaseChanges.some((x) => x.id === c.id)) errors.push(`changed_cases: ${c.id} appears twice`);
  if (clean(cur) === clean(c)) continue;
  for (const k of ["level", "subject", "chapter"]) if (c[k] !== cur[k]) errors.push(`case ${c.id}: ${k} was changed`);
  if (!c.title || !Array.isArray(c.facts) || !c.facts.length) errors.push(`case ${c.id}: needs a title and facts`);
  for (const b of c.facts || []) {
    if (b.type === "table") { if (!Array.isArray(b.head) || !Array.isArray(b.rows) || b.rows.some((r) => !Array.isArray(r) || r.length !== b.head.length)) errors.push(`case ${c.id}: a table needs head and rows of the same length`); }
    else if (!b.text) errors.push(`case ${c.id}: a paragraph has no text`);
  }
  if (![...reason].some((id) => activeById.get(id)?.case_id === c.id)) errors.push(`case ${c.id} was changed, but no accepted finding and no new finding is about one of its questions`);
  realCaseChanges.push(c);
}

if (errors.length) {
  console.error(`Rejected: ${errors.length} problem(s). Nothing recorded.`);
  errors.slice(0, 40).forEach((e) => console.error(`  - ${e}`));
  console.error("Tell ChatGPT what was wrong, in the same chat, and ask for the whole JSON again.");
  process.exit(1);
}
const counts = {
  open: allOpen.length, ruled: resolutions.length,
  left_judgement: leftFor.filter((r) => r.reason === "judgement").length, left_ca_verify: leftFor.filter((r) => r.reason === "ca-verify").length,
  new_findings: newFindings.length, judgement_findings: judgementFindings.length,
  changed: realChanges.length, replaced: replaced.length, added: added.length,
  ...(chapterCases.length ? { cases_changed: realCaseChanges.length } : {}),
};
console.log(`ChatGPT on ${unit}: ruled ${counts.ruled} of ${counts.open} open finding(s); left ${counts.left_judgement} judgement call(s) and ${counts.left_ca_verify} for a CMA to check.`);
console.log(`Its own check: ${counts.new_findings} finding(s) fixed, ${counts.judgement_findings} judgement point(s) for the reviewer.`);
console.log(`Questions: ${counts.changed} changed, ${counts.replaced} replaced, ${counts.added} added (${active.length} -> ${active.length + counts.added} active).${chapterCases.length ? ` Cases: ${realCaseChanges.length} changed.` : ""}`);
warnings.forEach((w) => console.log(`  note: ${w}`));
if (dry) { console.log("Dry run: nothing recorded."); process.exit(0); }

// --- Record ----------------------------------------------------------------------------------------
// 1. The questions.
const byFile = new Map();
for (const it of inChapter) (byFile.get(it.__file) || byFile.set(it.__file, []).get(it.__file)).push(it);
const changedById = new Map(realChanges.map((q) => [q.id, q]));
// A new question goes into the file that holds its module.
const fileOf = (q) => active.find((x) => x.chapter === q.chapter).__file;
const incoming = [...replaced.map((r) => r.replacement), ...added.map((a) => a.question)];
for (const [file, items] of byFile) {
  const outItems = items.map((it) => {
    if (changedById.has(it.id)) return changedById.get(it.id);
    if (removedIds.has(it.id)) return { ...it, dropped: { reason: `Replaced by ChatGPT in its resolver pass: ${replaced.find((r) => r.removed_id === it.id).reason}`, by: "gpt", on: today() } };
    return it;
  });
  outItems.push(...incoming.filter((q) => fileOf(q) === file));
  // The module file holds only this module's questions; keep any others in the file as they are.
  const others = readJson(file).filter((q) => !items.some((it) => it.id === q.id));
  // Keep the file's own indentation, so the commit shows only the questions that changed.
  const indent = (readFileSync(file, "utf8").match(/^\[\r?\n([ \t]+)\{/) || [])[1] || "  ";
  writeFileSync(file, JSON.stringify([...outItems, ...others], null, indent) + "\n", "utf8");
}

// 1b. The case facts.
for (const file of new Set(realCaseChanges.map((c) => caseMap.get(c.id).__file))) {
  const indent = (readFileSync(file, "utf8").match(/^\[\r?\n([ \t]+)\{/) || [])[1] || "  ";
  const cs = readJson(file).map((c) => realCaseChanges.find((x) => x.id === c.id) || c);
  writeFileSync(file, JSON.stringify(cs, null, indent) + "\n", "utf8");
}

// 2. The rulings, and the points for the reviewer.
for (const x of R) {
  for (const r of resolutions.filter((r) => r.round === x.round)) {
    const d = x.decisions.get(r.finding_id);
    d.decision = r.decision; d.by = "gpt"; d.criteria = "";
    d.note = `ChatGPT resolver: ${r.reason}${r.material_ref ? ` (${r.material_ref})` : ""}`;
  }
  for (const r of leftFor.filter((r) => r.round === x.round && r.reason === "ca-verify")) {
    const d = x.decisions.get(r.finding_id);
    const add = `ChatGPT asks for a CMA check: ${r.note}`;
    if (!d.summary.includes(add)) d.summary += ` — ${add}`;
  }
}
for (const f of judgementFindings) {
  const id = decisionId(f.question_id, f.criterion);
  const d = last.decisions.get(id);
  const text = `ChatGPT: ${f.problem}`;
  if (d) {
    if (!d.auditors.includes("gpt")) d.auditors.push("gpt");
    if (!d.summary.includes(f.problem)) d.summary += ` — ${text}`;
    if (f.suggested && !d.suggested_fix) d.suggested_fix = f.suggested;
  } else {
    last.decisions.set(id, { id, item_id: f.question_id, criterion_id: f.criterion, severity: ["critical", "major", "minor"].includes(f.severity) ? f.severity : "minor", auditors: ["gpt"], summary: f.problem, decision: "", note: "", criteria: "", by: "", suggested_fix: f.suggested || "" });
  }
}
for (const x of R) writeDecisions(join(x.dir, "decisions.md"), x.round, x.decisions);

// 3. The reply, and the mark that ChatGPT has resolved these rounds.
mkdirSync(join(last.dir, "resolver"), { recursive: true });
writeFileSync(join(last.dir, "resolver", "reply.json"), JSON.stringify(reply, null, 2) + "\n", "utf8");
for (const x of R) writeFileSync(join(x.dir, "resolved.json"), JSON.stringify({ by: "gpt", on: today(), reply: `review/rounds/${last.round}/resolver/reply.json`, ...counts }, null, 2) + "\n", "utf8");
const stillOpen = R.reduce((n, x) => n + openOf(x).length, 0);
console.log(`Recorded. ${stillOpen} finding(s) now wait for the reviewer's ruling.`);
console.log(`Next: npm run validate -- --level ${level}; npm run build; commit with "ChatGPT resolver" in the subject line.`);
if (replaced.length || added.length) console.log(`New questions (${[...newIds].join(", ")}): check them with a supplement round: node tools/make-round.mjs --level ${level} --subject "${subject}" --chapter ${chapter} --ids ${[...newIds].join(",")} --supplement`);
