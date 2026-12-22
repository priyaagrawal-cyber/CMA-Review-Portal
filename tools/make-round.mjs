// Build an audit round. The same pack goes to every auditor, so results compare.
//
// Module round, the normal way of working:
//   node tools/make-round.mjs --level Foundation --subject Accounting --chapter 6                    (Claude stage)
//   node tools/make-round.mjs --level Foundation --subject Accounting --chapter 6 --auditor gemini   (Gemini stage)
//   node tools/make-round.mjs --level Foundation --subject Accounting --chapter 6 --auditor gpt      (ChatGPT stage)
//
// Questions added to a module after its stage began (for example replacements):
//   node tools/make-round.mjs --level Foundation --subject Accounting --chapter 6 --ids a,b,c --supplement
// --suffix edition --purpose "..." names it <chapter>-edition-rN instead of -new and records why
// (tools/edition-check.mjs: questions flagged by the edition cross-check).
// A supplement round holds only those questions. It does not change the module's stage; while its
// findings are open or its fixes unapplied it sits beside the current round(s), so its findings
// are ruled on the To rule tab with the rest.
//
// The models work one after another: each round is for one model, built from the questions as
// they stand after the previous stage's fixes. A Claude round made after the GPT stage is the
// optional last pass ("Re-given to Claude").
//
// Sample round across a level, for pilots:
//   node tools/make-round.mjs --round pilot-02 --level Foundation --per-subject 20 --canaries 8
//
// A module round is named from the module and numbered, so a module audited
// twice has two rounds side by side. A module with more than --max questions
// (default 150) is split into parts, each its own round.
//
// Study material: the module's ICMAI files are read from the Drive copy if it
// exists, else fetched from ICMAI, and cached in materials/cache/. The text goes
// to material/material.txt inside the round. Both folders are ignored by Git.
//
// Canaries: a few real questions are replaced by a copy with one fault planted.
// They keep their real IDs, so nothing marks them out. The key sits outside
// pack/, which is the only folder an auditor sees.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  activeItems, arg, itemChapterNo, parseChapter, flag, DIFF, hash, jsonl, makeRng, readJson, ROOT, ROUNDS, shuffle, slug, today,
} from "./lib.mjs";
import { loadCases } from "./lib.mjs";
import { criteriaFor, latestCriteria } from "./criteria.mjs";
import { chapterMaterial } from "./material.mjs";

const level = arg("level");
const subject = arg("subject");
const chapter = arg("chapter") ? parseChapter(level, subject, arg("chapter")) || null : null;
if (!level || (subject && !chapter) || (!subject && chapter)) {
  console.error("Needs --level, and for a module round --subject and --chapter too.");
  process.exit(1);
}
const chapterMode = Boolean(subject && chapter);
const MAX = Number(arg("max", 150));
const auditor = arg("auditor", "claude");
if (!["claude", "gemini", "gpt"].includes(auditor)) {
  console.error("--auditor must be claude, gemini or gpt.");
  process.exit(1);
}

// --chain 2: the resolver order. Claude and Gemini each audit the same questions (no ruling in
// between), then ChatGPT resolves both sets of findings (tools/resolver.mjs). There is no ChatGPT round.
const chain = Number(arg("chain", 1));
if (![1, 2].includes(chain)) { console.error("--chain must be 1 or 2."); process.exit(1); }
if (chain === 2 && auditor === "gpt") { console.error("In the resolver order ChatGPT has no round of its own: it resolves the findings (node tools/resolver.mjs --brief ...)."); process.exit(1); }

const items = activeItems();
const sameSubject = items.filter((it) => it.level === level && (!subject || it.subject === subject));
const onlyIds = arg("ids") ? new Set(String(arg("ids")).split(",").map((x) => x.trim()).filter(Boolean)) : null;
const supplement = flag("supplement");
if (supplement && (!chapterMode || !onlyIds)) { console.error("--supplement needs a module and --ids."); process.exit(1); }
const pool = (chapterMode ? sameSubject.filter((it) => itemChapterNo(it) === chapter) : sameSubject).filter((it) => !onlyIds || onlyIds.has(it.id));
if (!pool.length) {
  console.error("No questions match.");
  process.exit(1);
}
mkdirSync(ROUNDS, { recursive: true });
const criteria = latestCriteria(level);

// --- Which rounds to make ---------------------------------------------------
const parts = [];
if (chapterMode) {
  const base = `${slug(level)}-${slug(subject)}-ch${String(chapter).padStart(2, "0")}${supplement ? `-${slug(arg("suffix", "new"))}` : ""}`;
  const n = Math.ceil(pool.length / MAX);
  const ordered = [...pool];
  for (let i = 0; i < n; i++) {
    const name = n > 1 ? `${base}-p${i + 1}` : base;
    const r = readdirSync(ROUNDS).filter((d) => new RegExp(`^${name}-r\\d+$`).test(d)).length + 1;
    parts.push({ round: `${name}-r${r}`, picked: ordered.slice(Math.round((i * pool.length) / n), Math.round(((i + 1) * pool.length) / n)) });
  }
} else {
  const round = arg("round");
  if (!round) {
    console.error("A sample round needs --round <name>.");
    process.exit(1);
  }
  const rng = makeRng(round);
  const perSubject = Number(arg("per-subject", 0));
  const bySubject = new Map();
  for (const it of pool) (bySubject.get(it.subject) || bySubject.set(it.subject, []).get(it.subject)).push(it);
  const picked = [];
  for (const list of bySubject.values()) {
    // Spread across modules so a sample is not bunched in one place.
    const byChapter = new Map();
    for (const it of shuffle(list, rng)) (byChapter.get(it.chapter) || byChapter.set(it.chapter, []).get(it.chapter)).push(it);
    const lists = shuffle([...byChapter.values()], rng);
    const take = perSubject || list.length;
    const out = [];
    while (out.length < take && lists.some((l) => l.length)) for (const l of lists) if (l.length && out.length < take) out.push(l.shift());
    picked.push(...out);
  }
  parts.push({ round, picked });
}

// --- Study material (once per module; see material.mjs) ---------------------
const material = chapterMode ? await chapterMaterial(level, subject, chapter) : null;

// --- Canaries ---------------------------------------------------------------
// Each kind is a fault that really happens, planted gently enough to pass for
// an ordinary question. The planted copy replaces the original in the pack.
const KINDS = chapterMode
  ? ["key_swap", "difficulty_shift", "foreign_question", "solution_swap", "why_swap"]
  : ["key_swap", "difficulty_shift", "chapter_swap", "solution_swap"];

function plant(host, kind, rng, picked) {
  const it = structuredClone(host);
  const others = picked.filter((p) => p.id !== it.id);
  if (kind === "key_swap") {
    const a = it.options.find((o) => o.correct);
    const wrongs = it.options.filter((o) => !o.correct);
    const b = wrongs[Math.floor(rng() * wrongs.length)];
    [a.why, b.why] = [b.why, a.why];
    a.correct = false;
    b.correct = true;
    a.misconception = b.misconception;
    delete b.misconception;
  } else if (kind === "difficulty_shift") {
    it.difficulty = it.difficulty === 2 ? (rng() < 0.5 ? 1 : 3) : 2;
  } else if (kind === "chapter_swap") {
    const other = sameSubject.find((p) => p.chapter !== it.chapter);
    Object.assign(it, { chapter: other.chapter, concept: other.concept, concept_id: other.concept_id });
  } else if (kind === "foreign_question") {
    // A question from another module of the same paper, filed under this one,
    // with an ID in the style of this module's IDs.
    const foreign = structuredClone(shuffle(sameSubject.filter((p) => itemChapterNo(p) !== chapter), rng)[0]);
    const prefixes = picked.map((p) => p.id.split("-")[0]);
    const prefix = prefixes.sort((x, y) => prefixes.filter((v) => v === y).length - prefixes.filter((v) => v === x).length)[0];
    const tail = foreign.id.split("-").slice(1).join("-") || foreign.id;
    let id = `${prefix}-${tail}`;
    while (items.some((p) => p.id === id)) id += "-2";
    return Object.assign(foreign, { id, chapter: it.chapter, unit: it.unit, concept_id: it.concept_id, concept: it.concept, __replaces: host.id });
  } else if (kind === "solution_swap") {
    it.solution = shuffle(others, rng)[0].solution;
  } else if (kind === "why_swap") {
    const wrongs = it.options.filter((o) => !o.correct);
    [wrongs[0].why, wrongs[1].why] = [wrongs[1].why, wrongs[0].why];
  }
  return it;
}

// --- Which stage of the review order this round is ---------------------------------
function stageName() {
  if (!chapterMode) return null;
  if (auditor !== "claude") return auditor;
  const earlier = readdirSync(ROUNDS).filter((d) => existsSync(join(ROUNDS, d, "manifest.json"))).map((d) => readJson(join(ROUNDS, d, "manifest.json")))
    .filter((m) => m.level === level && m.subject === subject && m.chapter_no === chapter);
  return earlier.some((m) => m.auditor === "gpt") ? "claude-final" : "claude";
}

// --- Write each round -------------------------------------------------------
const parameters = readJson(join(ROOT, "schema", "master-columns.json")).audit_parameters;
const basePrompt = readFileSync(join(ROOT, "prompts", "audit-mcq.md"), "utf8");
const materialNote = readFileSync(join(ROOT, "prompts", "material-note.md"), "utf8");

for (const part of parts) {
  const rng = makeRng(arg("seed", part.round));
  // No planted faults unless asked for with --canaries N (owner decision, 11 Nov 2026: the packs carry only real questions).
  const canaryCount = Number(arg("canaries", 0));
  const planted = [];
  const key = [];
  const hosts = shuffle(part.picked, rng);
  for (let i = 0; planted.length < canaryCount && i < hosts.length; i++) {
    const kind = KINDS[planted.length % KINDS.length];
    const host = hosts[i];
    if (kind === "why_swap" && host.options.filter((o) => !o.correct).length < 2) continue;
    if (kind === "key_swap" && host.options.filter((o) => !o.correct).length < 1) continue;
    const p = plant(host, kind, rng, part.picked);
    planted.push(p);
    key.push({ item_id: p.id, kind, replaces: host.id, original_difficulty: kind === "difficulty_shift" ? DIFF[host.difficulty] : undefined });
  }
  const replaced = new Set(key.map((k) => k.replaces));
  let all = shuffle([...part.picked.filter((p) => !replaced.has(p.id)), ...planted], rng);
  // Case-study questions stay together, case by case (shuffled within a case), so an auditor reads a case once.
  if (all.some((it) => it.case_id)) { const ord = [...new Set(all.map((it) => it.case_id || ""))].sort(); all = all.slice().sort((x, y) => ord.indexOf(x.case_id || "") - ord.indexOf(y.case_id || "")); }
  const subjects = [...new Set(all.map((it) => it.subject))].sort();

  const LABELS = ["A", "B", "C", "D", "E", "F"];
  const blind = [];
  const full = [];
  for (const it of all) {
    // Master files put the right answer first; shuffling here hides position.
    const options = shuffle(it.options, rng).map((o, i) => ({ label: LABELS[i], ...o }));
    blind.push({ item_id: it.id, level: it.level, subject: it.subject, ...(it.case_id ? { case_id: it.case_id } : {}), stem: it.stem, options: options.map((o) => ({ label: o.label, text: o.text })) });
    full.push({
      item_id: it.id, level: it.level, subject: it.subject, section: it.section, chapter: it.chapter, unit: it.unit,
      concept_id: it.concept_id, concept: it.concept, difficulty: DIFF[it.difficulty], stem: it.stem, options,
      marked_answer: options.filter((o) => o.correct).map((o) => o.label).join(","), solution: it.solution, source_ref: it.source_ref,
      // The step-by-step working students see (owner, 26 Nov 2026): an auditor checks it like the solution.
      ...(it.working ? { working: it.working } : {}),
      // A case-study question: the facts it rests on are in pack/cases.json under this id.
      ...(it.case_id ? { case_id: it.case_id, paper: it.paper } : {}),
    });
  }

  const dir = join(ROUNDS, part.round);
  mkdirSync(join(dir, "pack"), { recursive: true });
  mkdirSync(join(dir, "findings"), { recursive: true });
  let prompt = basePrompt;
  if (material?.text) {
    mkdirSync(join(dir, "material"), { recursive: true });
    writeFileSync(join(dir, "material", "material.txt"), material.text, "utf8");
    prompt = prompt.replace("## Work in this order.", materialNote + "\n## Work in this order.");
  }
  prompt += "\n**What each parameter means**\n" + Object.entries(parameters).map(([k, v]) => `- ${k}: ${v}`).join("\n") + "\n";
  // Case studies: the facts go into the pack once, and the brief says how to read them.
  const caseIds = [...new Set(all.map((it) => it.case_id).filter(Boolean))];
  if (caseIds.length) {
    const cases = loadCases();
    const used = caseIds.map((id) => cases.get(id)).filter(Boolean).map(({ id, title, industry, facts }) => ({ id, title, industry, facts }));
    writeFileSync(join(dir, "pack", "cases.json"), JSON.stringify(used, null, 1) + "\n", "utf8");
    prompt += "\n**Case studies**\nThese questions belong to case studies. The facts of each case are in cases.json; every question names its case in `case_id`. Read a case in full before its questions, in both passes. A question is answered from its case together with the law and standards: a stem \"stands alone\" when it is clear once the case is read. Also check that every figure, date and fact a question, its options, solution and working use agrees with the case; that the question cannot be answered without the case; and that no question depends on, or gives away, the answer of another question of the same case. If the case itself is wrong (figures that do not agree, a fact against the law), raise the finding on the first question it affects and say it is about the case facts.\n";
  }
  writeFileSync(join(dir, "pack", "blind.jsonl"), jsonl(blind), "utf8");
  writeFileSync(join(dir, "pack", "full.jsonl"), jsonl(full), "utf8");
  writeFileSync(join(dir, "pack", "criteria.json"), JSON.stringify({ version: criteria.version, criteria: criteriaFor(criteria, subjects) }, null, 2) + "\n", "utf8");
  writeFileSync(join(dir, "pack", "prompt.md"), prompt, "utf8");
  writeFileSync(join(dir, "canary-key.json"), JSON.stringify(key, null, 2) + "\n", "utf8");
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    round: part.round, level, subject: subject || null, chapter: chapterMode ? pool[0].chapter : null, chapter_no: chapter,
    part: parts.length > 1 ? parts.indexOf(part) + 1 : null, parts: parts.length > 1 ? parts.length : null,
    auditor, stage: stageName(), ...(chain === 2 ? { chain: 2 } : {}), ...(supplement ? { supplement: true } : {}), ...(arg("purpose") ? { purpose: String(arg("purpose")) } : {}),
    created_on: today(), criteria_version: criteria.version, questions: full.length, canaries: planted.length,
    question_ids: part.picked.map((p) => p.id), subjects, material: material?.note || null, pack_hash: hash(jsonl(full)),
  }, null, 2) + "\n", "utf8");
  console.log(`Round ${part.round} (${auditor}): ${full.length} questions (${planted.length} with a planted fault), criteria v${criteria.version}.`);
}
if (material) console.log(`Material: ${material.note}`);
console.log(`An auditor may see pack/ and material/ only. Stage them with: node tools/stage-pack.mjs --round <round>`);
