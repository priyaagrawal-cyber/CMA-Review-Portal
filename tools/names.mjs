// Names in questions. Our questions never use a name the institutes (ICAI, ICMAI, ICSI, ...) use in
// their study material; they take names from our own pool, least used first, for variety.
//
//   node tools/names.mjs --pick [n]        print n company names and n person names to use (default 10)
//   node tools/names.mjs --check [--all]   list questions that use an institute name (new questions only,
//                                          or --all for every question). Never holds anything up.
//   node tools/names.mjs --build [--text-dir <dir>]
//                                          rebuild names/institute-names.json from the study-material PDFs in
//                                          materials/cache. Run ONLY when new material is added (a new edition,
//                                          or ICMAI / ICSI material). Not part of any push.
//
// Files: names/institute-names.json (names to avoid), names/pool.json (our names),
// names/real-names.json (real cases, bodies and companies: allowed, they must match),
// names/existing-matches.json (questions written before the rule, 8 Dec 2026; not listed again).
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT, arg, flag, loadItems } from "./lib.mjs";

const DIR = join(ROOT, "names");
const read = (f, d) => (existsSync(join(DIR, f)) ? JSON.parse(readFileSync(join(DIR, f), "utf8")) : d);
const write = (f, v) => writeFileSync(join(DIR, f), JSON.stringify(v, null, 1) + "\n");

// ---- how a name is recognised in text
const SUFFIX = "(?:Pvt\\.? Ltd\\.?|Private Limited|Ltd\\.?|Limited|LLP|(?:&|and) (?:Co\\.?|Company|Sons|Bros\\.?|Associates|Partners)|Brothers|Associates|Enterprises|Traders|Industries|Corporation|Corp\\.?|Inc\\.?|Mills|Motors|Exports|Agencies|Stores|HUF|Textiles|Pharma|Foods|Steels?|Cements?|Infra|Solutions|Technologies|Infotech|Logistics|Retail|Agro|Co\\.)";
const WORD = "[A-Z][A-Za-z'\\-]+";
const COMPANY = new RegExp(`\\b((?:${WORD}\\s){0,3}${WORD})\\s${SUFFIX}(?![A-Za-z])`, "g");
const PERSON = new RegExp(`\\b(?:Mr|Mrs|Ms|Shri|Smt|Miss|CA|CS|CMA|M\\/s)\\.?\\s(${WORD}(?:\\s${WORD})?)`, "g");
// Words that are not names even when capitalised before a suffix.
const NOT_NAME = new Set(("The A An In On Of For To By And Or If Its Their This That Each Every Which What Under From With As At When Both All Any " +
  "Since Also Is Are Was Were Rs Section Schedule India Indian Bharat Hindustan Reserve State Central National Union Federal World Public Private " +
  "Scheduled Co-operative Cooperative Commercial Regional Foreign Small Payments Housing Investment Development Mutual Charitable Religious " +
  "Registered Unregistered Listed Unlisted Holding Holdings Subsidiary Associate Joint One Government Nidhi Sole Partnership Company Limited " +
  "Liability Producer Statutory Asset Infrastructure Real Alternative Venture Unit Export Import Universal Payment Specified Credit Local Urban " +
  "Rural Primary District Municipal Port Steel Steels Textile Textiles Motors Power Sugar Cement Cements Infra Tech Industries Bank Logistics " +
  "Engineering Capital Metals Minerals Tools Cables Agro Petrochemicals Udyog Pharma Foods Exports Trading General United Global New Old Big " +
  "Electricals Electronics Chemicals Plastics Paper Mills Builders Construction Construction Finance Financial Insurance Assurance Securities " +
  "Shipping Airlines Airways Hotels Hospital Hospitals Healthcare Software Systems Services Solutions Technologies Infotech Retail Fashion " +
  "Auto Automobiles Tyres Rubber Glass Cotton Silk Jute Spinning Weaving Dairy Breweries Distilleries Beverages Gas Oil Petroleum Energy " +
  "Mining Coal Iron Copper Zinc Aluminium Fertilisers Fertilizers Seeds Tea Coffee Spices Jewellers Gems Diamonds Realty Estates Properties " +
  "Developers Projects Ventures Investments Leasing Credits Traders Enterprises Agencies Stores Brothers Bros Sons Co Corporation Trust Society " +
  "Club Fund Account Accounts Cash Profit Loss Capital Sales Purchases Debtors Creditors Provision Salaries Customer Amount Discount Allowed " +
  "Received Mr Mrs Ms Dr Shri Smt Miss Sir Madam Partner Partners Director Directors Auditor Auditors Assessee Commissioner Officer Board " +
  "Court Tribunal Supreme High Council Institute Chartered Accountants Cost Secretaries Act Rules Para Note Notes Table Illustration Example " +
  "Question Answer Solution Case Study Test Your Knowledge Pvt Inc Corp Corpn Ltd").split(/\s+/));
const isNameWord = (w) => /^[A-Z][a-z'\-]{2,}$/.test(w) && !NOT_NAME.has(w);
const wordsOf = (name) => name.split(/\s+/).map((w) => w.replace(/['’]s$/i, "")).filter(isNameWord);

function namesIn(text) {
  const out = [];
  for (const m of text.matchAll(COMPANY)) for (const w of wordsOf(m[1])) out.push({ w, as: m[0] });
  for (const m of text.matchAll(PERSON)) for (const w of wordsOf(m[1])) out.push({ w, as: m[0] });
  return out;
}

// ---- a question's own text (not its source note, which cites ICMAI on purpose)
const SKIP = new Set(["id", "source_ref", "source_file", "review_status", "concept_id", "attempts", "format", "level", "subject",
  "section", "chapter", "unit", "concept", "question_type", "answer_kind", "misconception", "dropped", "moved_from"]);
function textOf(q) {
  const out = [];
  (function walk(v, k) {
    if (k && SKIP.has(k)) return;
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => walk(x));
    else if (v && typeof v === "object") for (const [kk, vv] of Object.entries(v)) walk(vv, kk);
  })(q);
  return out.join(" \n ").replace(/\s+/g, " ");
}

// ---- the check (used by validate.mjs: notes only, never a failure)
let AVOID = null, REAL = null, EXISTING = null;
function load() {
  if (AVOID) return;
  AVOID = new Map(read("institute-names.json", { names: [] }).names.map((n) => [n.word, n]));
  REAL = new Set(read("real-names.json", { words: [] }).words);
  EXISTING = new Set(read("existing-matches.json", { ids: [] }).ids);
}
export function institutePhrases(q) {
  load();
  const hits = new Map();
  for (const { w, as } of namesIn(textOf(q))) if (AVOID.has(w) && !REAL.has(w)) hits.set(as, AVOID.get(w));
  return [...hits.entries()].map(([as, n]) => `"${as}" (${n.word} is used by ${n.used_by.join(", ")}, e.g. "${n.example}")`);
}
export function nameNotes(items, { all = false } = {}) {
  load();
  const notes = [];
  for (const q of items) {
    if (q.dropped || (!all && EXISTING.has(q.id))) continue;
    const p = institutePhrases(q);
    if (p.length) notes.push({ id: q.id, phrases: p });
  }
  return notes;
}

// ---- pick: least-used names from our pool
export function pick(n) {
  const pool = read("pool.json", null);
  if (!pool) throw new Error("names/pool.json is missing");
  load();
  const items = loadItems().filter((q) => !q.dropped);
  const all = items.map(textOf).join(" \n ");
  const uses = (name) => {
    const core = name.replace(/^(Mr|Mrs|Ms)\.\s/, "");
    return (all.match(new RegExp(`\\b${core.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g")) || []).length;
  };
  const ok = (name) => !wordsOf(name.replace(/^(Mr|Mrs|Ms)\.\s/, "")).some((w) => AVOID.has(w) && !REAL.has(w));
  const choose = (list) => list.filter(ok).map((x) => ({ x, u: uses(x), r: Math.random() }))
    .sort((a, b) => a.u - b.u || a.r - b.r).slice(0, n).map((o) => o.x);
  return { companies: choose(pool.companies), people: choose(pool.people) };
}

// ---- build: the list of names the institutes use, from the study-material PDFs
async function build() {
  const cache = join(ROOT, "materials", "cache");
  const textDir = arg("text-dir");
  const index = JSON.parse(readFileSync(join(ROOT, "materials", "index.json"), "utf8"));
  const instituteOf = (file) => (index.institutes?.[file]) || "ICMAI"; // ICAI / ICSI files: add them to materials/index.json "institutes"
  const files = textDir ? readdirSync(textDir).filter((f) => f.endsWith(".txt")) : readdirSync(cache).filter((f) => f.endsWith(".pdf"));
  const { PDFParse } = textDir ? {} : await import("pdf-parse");
  const found = new Map(); // word -> {count, example, used_by:Set}
  const lower = new Map(); // lowercase word counts, to drop ordinary words used as names
  let done = 0;
  for (const f of files) {
    let text;
    if (textDir) text = readFileSync(join(textDir, f), "utf8");
    else { const p = new PDFParse({ data: readFileSync(join(cache, f)) }); text = (await p.getText()).text; await p.destroy(); }
    text = text.replace(/\s+/g, " ");
    const inst = instituteOf(f.replace(/\.txt$/, ".pdf"));
    for (const m of text.matchAll(/\b[a-z][a-z'\-]{2,}\b/g)) lower.set(m[0], (lower.get(m[0]) || 0) + 1);
    for (const { w, as } of namesIn(text)) {
      const r = found.get(w) || { count: 0, example: as, used_by: new Set() };
      r.count++; r.used_by.add(inst); found.set(w, r);
    }
    if (++done % 50 === 0) console.log(`  ${done}/${files.length} files`);
  }
  // A capitalised word that is also common in lower case is an ordinary word, not a name ("Royal", "Prime").
  const names = [...found.entries()].filter(([w]) => (lower.get(w.toLowerCase()) || 0) < 5)
    .map(([word, r]) => ({ word, count: r.count, example: r.example, used_by: [...r.used_by].sort() }))
    .sort((a, b) => a.word.localeCompare(b.word));
  const sources = {};
  for (const f of files) { const i = instituteOf(f.replace(/\.txt$/, ".pdf")); sources[i] = (sources[i] || 0) + 1; }
  write("institute-names.json", {
    note: "Name words the institutes use in their study material (company names and titled person names). Our questions do not use them, except real names in real-names.json. Rebuilt with: node tools/names.mjs --build (only when new study material is added).",
    built_on: new Date().toISOString().slice(0, 10), sources, count: names.length, names,
  });
  console.log(`names/institute-names.json: ${names.length} name words from ${files.length} files (${Object.entries(sources).map(([k, v]) => `${k} ${v}`).join(", ")}).`);
}

// ---- command line
const isMain = process.argv[1] && process.argv[1].replace(/\\/g, "/").endsWith("tools/names.mjs");
if (isMain) {
  if (flag("build")) await build();
  else if (flag("pick")) {
    const n = Number(process.argv[process.argv.indexOf("--pick") + 1]) || 10;
    const p = pick(n);
    console.log(`Companies: ${p.companies.join("; ")}\nPeople: ${p.people.join("; ")}`);
  } else if (flag("check") || flag("mark-existing")) {
    const notes = nameNotes(loadItems(), { all: flag("all") || flag("mark-existing") });
    if (flag("mark-existing")) {
      write("existing-matches.json", { note: "Questions written before the names rule (8 Dec 2026) that use a name an institute also uses. Left as they are; not listed by the check.", on: new Date().toISOString().slice(0, 10), ids: notes.map((x) => x.id).sort() });
      console.log(`names/existing-matches.json: ${notes.length} questions.`);
    } else {
      for (const x of notes) console.log(`  NAME  ${x.id}: ${x.phrases.join("; ")}`);
      console.log(notes.length ? `${notes.length} question(s) use an institute's name. Swap it for one from: node tools/names.mjs --pick` : "No question uses an institute's name.");
    }
  } else console.log("Use --pick [n], --check [--all] or --build. See the top of tools/names.mjs.");
}
