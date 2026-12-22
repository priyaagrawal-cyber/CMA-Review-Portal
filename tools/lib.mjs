// Shared helpers. No dependencies, so a reviewer needs only Node and VS Code.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// REVIEW_ROOT: the preview portal runs these tools from its own code against a copy of the live
// repository's data (server/run.mjs with PORTAL_PREVIEW=1).
export const ROOT = process.env.REVIEW_ROOT || join(dirname(fileURLToPath(import.meta.url)), "..");
export const ROUNDS = join(ROOT, "review", "rounds");
export const LEVELS = ["Foundation", "Intermediate", "Final"];
export const DIFF = { 1: "Easy", 2: "Medium", 3: "Hard" };

export function arg(name, fallback = null) {
  let i = process.argv.indexOf(`--${name}`);
  if (i < 0 && name === "chapter") i = process.argv.indexOf("--module"); // ICMAI's word for a module
  return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
}
export const flag = (name) => process.argv.includes(`--${name}`);

export const slug = (s) =>
  String(s).toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const chapterNo = (chapter) => Number(/(?:Module|Chapter)\s+(\d+)/i.exec(chapter || "")?.[1]) || 0;

// Papers whose ICMAI sections each start again at Module 1 (Taxation Section B, GST, opens with
// its own "Module 1"). The questions keep ICMAI's numbering; the review tools give the later
// sections a running number so every module has its own: Taxation GST Module 1 is module 10
// here. --chapter also takes the ICMAI form, section letter then number: B1, II3.
export const SECTION_OFFSET = {};
// ICMAI's own name for each section or part of those papers, as its latest edition prints it
// (checked on the BoS Knowledge Portal, 9 Dec 2026). Shown beside the module wherever modules are
// listed, because two modules of one paper can both be "Module 1".
export const SECTION_NAMES = {
  "Foundation|Fundamentals of Business Laws and Business Communication|A": ["Section A", "Fundamentals of Business Laws"],
  "Foundation|Fundamentals of Business Laws and Business Communication|B": ["Section B", "Business Communication"],
  "Foundation|Fundamentals of Financial and Cost Accounting|A": ["Section A", "Fundamentals of Financial Accounting"],
  "Foundation|Fundamentals of Financial and Cost Accounting|B": ["Section B", "Fundamentals of Cost Accounting"],
  "Foundation|Fundamentals of Business Mathematics and Statistics|A": ["Section A", "Fundamentals of Business Mathematics"],
  "Foundation|Fundamentals of Business Mathematics and Statistics|B": ["Section B", "Fundamentals of Business Statistics"],
  "Foundation|Fundamentals of Business Economics and Management|A": ["Section A", "Fundamentals of Business Economics"],
  "Foundation|Fundamentals of Business Economics and Management|B": ["Section B", "Fundamentals of Management"],
};
/** { short: "Section A", full: "Section A: Financial Management" } for a sectioned paper, else null. */
export const sectionLabel = (level, subject, section) => {
  const n = SECTION_NAMES[`${level}|${subject}|${section}`];
  return n ? { short: n[0], full: `${n[0]}: ${n[1]}` } : null;
};
export const sectionOffset = (level, subject, section) => SECTION_OFFSET[`${level}|${subject}|${section}`] || 0;
/** The review number of an item's module: ICMAI's number, plus the offset of its section. */
export const itemChapterNo = (it) => chapterNo(it.chapter) + sectionOffset(it.level, it.subject, it.section);
/** Read a --chapter value: "10", or the ICMAI form "B1" / "II 3". Returns the review number, or 0. */
export function parseChapter(level, subject, value) {
  const m = /^\s*([A-Z]+)?\s*-?\s*(\d+)\s*$/i.exec(String(value ?? ""));
  if (!m) return 0;
  return Number(m[2]) + (m[1] ? sectionOffset(level, subject, m[1].toUpperCase()) : 0);
}
export const chapterLabel = (chapter) => String(chapter || "").replace(/^(?:Module|Chapter)\s+\d+\s*[:.-]?\s*/i, "");

export const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
export const readJsonl = (p) =>
  readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
export const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

export const hash = (x) =>
  createHash("sha256").update(typeof x === "string" ? x : JSON.stringify(x)).digest("hex").slice(0, 12);

// A question's fingerprint, without the loader's bookkeeping: a "Checked by CMA" mark records it,
// so a later edit to the question shows as "edited since the CMA check".
export const questionHash = (q) => hash({ ...q });

export const today = () => new Date().toISOString().slice(0, 10);

/** A repeatable random generator, so a round can be rebuilt from its seed. */
export function makeRng(seed) {
  let h = parseInt(hash(seed).slice(0, 8), 16);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(list, rng) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const e of readdirSync(dir).sort()) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (e.endsWith(".json") && e !== "BASELINE.json") out.push(p);
  }
  return out;
}

/** Every question, including dropped ones, tagged with the file it lives in. */
export function loadItems() {
  const items = [];
  for (const file of walk(join(ROOT, "content"))) {
    for (const it of readJson(file)) {
      Object.defineProperty(it, "__file", { value: file, enumerable: false });
      items.push(it);
    }
  }
  return items;
}

// --- Case studies -------------------------------------------------------------------
// A case-study paper (Final Paper 6, Integrated Business Solutions) asks several questions on one
// set of case facts. The facts are kept once, in cases/<level>/<subject>/<chapter file>.json, and
// each question names its case in `case_id`. They are kept outside content/ because every file
// under content/ is a list of questions.
//
//   { "id": "ibs27-s01-c1", "level": "Final", "subject": "...", "chapter": "Module 1: ...",
//     "title": "...", "industry": "...", "facts": [ { "type": "para", "text": "..." },
//     { "type": "table", "caption": "...", "head": [...], "align": ["l","r"], "rows": [[...]] } ] }
export const CASES = join(ROOT, "cases");
/** Every case study, by id. */
export function loadCases() {
  const map = new Map();
  for (const file of walk(CASES)) {
    for (const c of readJson(file)) {
      Object.defineProperty(c, "__file", { value: file, enumerable: false });
      map.set(c.id, c);
    }
  }
  return map;
}
/** The facts of a case as plain text, for a model or a copy button. */
export function caseText(c) {
  const out = [`CASE STUDY: ${c.title}`, ""];
  for (const b of c.facts || []) {
    if (b.type === "table") {
      if (b.caption) out.push(b.caption);
      out.push(b.head.join(" | "));
      for (const r of b.rows) out.push(r.join(" | "));
      out.push("");
    } else out.push(b.text, "");
  }
  return out.join("\n").trim();
}

/** Questions still in play. A dropped question keeps its record but leaves the set. */
export const activeItems = () => loadItems().filter((it) => !it.dropped);

export const chapterKey = (it) => `${it.level}|${it.subject}|${it.chapter}`;

export function listRounds() {
  if (!existsSync(ROUNDS)) return [];
  return readdirSync(ROUNDS).filter((d) => existsSync(join(ROUNDS, d, "manifest.json"))).sort();
}

export const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const csvCell = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// --- The review order ---------------------------------------------------------------
// Each module goes through the models one after another, never side by side. Every stage
// is its own round: the model audits the questions as they stand, the Academic Lead rules,
// the accepted fixes are applied, and only then does the next model see the corrected set.
export const PIPELINE = ["claude", "gemini", "gpt", "claude-final"];
export const AUDITOR_OF = { claude: "claude", gemini: "gemini", gpt: "gpt", "claude-final": "claude" };
export const MODEL_NAME = { claude: "Claude", gemini: "Gemini", gpt: "ChatGPT" };

// The Status drop-down on the tracker, in order. "Generated" means that model's findings are
// ready for the Academic Lead; "Audited" means she has ruled and the fixes are applied.
export const STATUSES = [
  "Not started",
  "Claude Generated", "Claude Audited",
  "Gemini Generated", "Gemini Audited",
  "GPT Generated", "GPT Audited",
  "Re-given to Claude",
];

/** Round names end in -r<n>; compare them by number so r10 comes after r9. */
export const roundOrder = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
