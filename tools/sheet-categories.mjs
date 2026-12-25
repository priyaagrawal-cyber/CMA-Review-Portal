// Formula, Section Sheets & Glossaries: each line in one of three categories (22 Dec 2026), so a reviewer can
// see all the formulas, all the sections or all the explanations of a module or paper together.
//   formula   a calculation (=, ÷, ×, √, Σ, + or − between quantities) or a journal entry (Dr. ... To ...)
//   section   Sections, Acts, Rules, Articles, Schedules, clause numbers like 2(68), and the
//             Accounting and Auditing Standards (AS, Ind AS, SA, SQC, SRE, SAE, SRS, ICDS, CARO)
//   glossary  every other line: terms, definitions, concepts and their explanations; all Key terms
// The sheets themselves (review/features/sheets/, copied in by tools/import-features.mjs) are never
// changed: the category is worked out when the portal is built. Lines the rules get wrong are set in
// review/features/sheet-categories.json, which the import never touches:
//   { "<Level>|p<P>c<N>": { "<the line's first column, as on the sheet>": "formula"|"section"|"glossary" } }
// A line is found by its first column (Term, Item), so a correction holds when lines are added or moved.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const CATS = ["formula", "section", "glossary"];
export const plain = (s) => String(s == null ? "" : s).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
export const norm = (s) => plain(s).toLowerCase();

// A legal provision named at the start of the line's first column (or of a pair's either side).
const LAW = new RegExp([
  String.raw`\b(Sections?|Sec\.|Rules?|Articles?|Regulations?|Clauses?|Paras?|Paragraphs?|Order)\s*\(?[0-9IVXL]+`,
  String.raw`\bSchedule\s+[IVXL0-9]+\b`, String.raw`\b(Schedule|Table)\s+[A-Z]\b.*\bSchedule\b`,
  String.raw`\bAct,?\s+(of\s+)?\d{4}\b`, String.raw`\b[A-Z][A-Za-z()]*\s+Act\b`, String.raw`\bCode,\s+\d{4}\b`,
  String.raw`^\s*\d+[A-Z]{0,3}(\(\w{1,5}\))+`, String.raw`^\s*\d+[A-Z]{0,3}(\s*(,|and|to|&)\s*\d+[A-Z]{0,3}(\(\w{1,5}\))*)+\s*$`, String.raw`^\s*(?!(19|20)\d\d\s*$)\d+[A-Z]{0,3}\s*$`,
  String.raw`^\s*Sections?\b`, String.raw`^\s*\d{1,3}[A-Z]{0,3}(\(\w{1,5}\))*\s*:`,
].join("|"));
const STD = /\b(Ind\s?AS|AS|SA|SQC|SRE|SAE|SRS|ICDS|CARO)\s?\d+|\bCARO\b|\bIndian Accounting Standard\b|\bStandards? on (Auditing|Quality)\b/;
const isSection = (s) => { const t = plain(s); return LAW.test(t) || STD.test(t); };

// A calculation or a journal entry.
const ENTRY = /\bDr\.?(\s|$).*\bTo\b|\bTo\b.*\bCr\.?\b|\bA\/c\s+Dr\b/;
const OPS = /[÷×√Σ∑]|\^|\d\s*[x*]\s*\d|\s[−+-]\s|\b(less|plus|minus|divided by|multiplied by|times)\b/;
// Short ordinary words, so that "the", "its" or "set" next to "=" are not read as symbols like ad, bc, nCr.
const WORD3 = new Set("an,of,to,by,or,and,for,in,on,is,be,as,at,if,no,so,up,the,its,are,not,any,all,one,two,set,new,old,net,end,use,law,tax,day,way,per,out,can,may,has,was,who,how,but,nil,low,top,key,few,our,own,his,her".split(","));
const PCT =/\bper\s+cent\s+of\b|\d\s*%\s*(of|×|on)\b/;
function isFormula(s) {
  const t = plain(s);
  if (!t) return false;
  if (ENTRY.test(t)) return true;
  if (/[÷×√Σ∑]/.test(t)) return true;
  // "=" is a formula when a symbol stands next to it (MV = PT, AC = C(x) / x, r = Ke), or when it is
  // a calculation in words (Inventory value = Lower of cost and NRV). It only explains a meaning when
  // the words after it are a description ("Book-keeping = recording phase", "Audit = reasonable
  // assurance. Review = limited assurance").
  if (/=/.test(t)) {
    const sym = (w) => !!w && (/[()\/∩∪⟹⟺∫{}²³ⁿ′]/.test(w) || /^[b-zα-ωΔμσβ]\d*$/.test(w) || /^[A-Z]{1,5}[a-z]{0,2}\d*$/.test(w) || /^\d/.test(w) || /!$/.test(w) || (/^[A-Za-z]{2,3}$/.test(w) && !WORD3.has(w.toLowerCase())));
    const parts = t.split("=");
    for (let i = 0; i < parts.length - 1; i++) {
      const before = parts[i].trim().split(/\s+/).pop(), after = parts[i + 1].trim().split(/\s+/)[0];
      if (sym(before) || sym(after)) return true;
    }
    if (OPS.test(t) || /\d/.test(t)) return true;
    const many = parts.length > 2 && /\s·\s|;\s|\.\s+[A-Z]/.test(t);
    const desc = parts.slice(1).some((x) => /^[a-z'"]/.test(x.trim()));
    if (!many && !desc) return true;
  }
  // + or − between terms: a formula when the line is short; a long sentence joins a list with "+".
  if (/\s[−+]\s|\s-\s(?=[A-Z(])/.test(t) && t.split(/\s+/).length <= 14 && !/[.;]\s/.test(t)) return true;
  if (/\s\/\s/.test(t) && /\d|\(/.test(t) && t.split(/\s+/).length <= 12) return true;
  if (PCT.test(t) && t.split(/\s+/).length <= 12) return true;
  return false;
}

// "+" alone often only joins a list ("Going concern + Accrual + Consistency"): not a formula when the
// line's name says it is a list or a concept (three..., types, advantages, conditions, ...).
const LIST = /^\s*(\(?[ivx]+\)|\d+\.\s|two\b|three\b|four\b|five\b|six\b|seven\b|twin\b)|\b(types?|kinds?|advantages?|merits?|limitations?|drawbacks?|benefits?|features?|objectives?|methods?|approaches|techniques|classifications?|categories|parties|uses|needs|conditions?|preconditions|criteria|factors|components|aspects|principles|parameters|characteristics|assumptions|stages|functions|applications|similarities|issues|forms|structure|format|participants|vehicles|instruments|constraints|significance|indicators|drivers|results|measures|policies|areas|risks|requirements|contains|recognises|recognition|why|how|when|use of|power|settlement|matching|audits|exposure|systems)\b/i;
const plusOnly = (s) => { const t = plain(s); return /\s\+\s/.test(t) && !/[−=÷×√Σ∑^\d]|\s-\s|\bDr\b/.test(t); };

export function classify(first, second) {
  if (isSection(first)) return "section";
  if (plusOnly(second) && LIST.test(plain(first))) return "glossary";
  if (isFormula(second) || isFormula(first)) return "formula";
  if (isSection(second) && plain(second).length <= 40) return "section";
  return "glossary";
}

const readJson = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : d);
let FIX = null;
export function corrections(root) {
  if (FIX) return FIX;
  const raw = readJson(join(root, "review", "features", "sheet-categories.json"), {});
  FIX = {};
  for (const [ch, lines] of Object.entries(raw)) {
    if (ch.startsWith("_")) continue;
    FIX[ch] = {};
    for (const [k, c] of Object.entries(lines)) if (CATS.includes(c)) FIX[ch][norm(k)] = c;
  }
  return FIX;
}

// The category of every line of one module's sheet, by the line's code on the sheet:
// rows "U<unit>-R<n>", pairs "P<n>", terms "T<n>" (always glossary). Also the counts.
export function sheetCategories(root, level, key, d) {
  const fix = corrections(root)[`${level}|${key}`] || {};
  const at = (first, second) => fix[norm(first)] || classify(first, second);
  const lines = {}, n = { formula: 0, section: 0, glossary: 0 };
  for (const u of d.units || []) (u.rows || []).forEach((r, i) => { const c = at(r.k, r.f); lines[`U${u.no}-R${i + 1}`] = c; n[c]++; });
  (d.pairs || []).forEach((p, i) => { const c = at(p.a, p.b); lines[`P${i + 1}`] = c; n[c]++; });
  (d.terms || []).forEach((t, i) => { const c = fix[norm(t.t)] || "glossary"; lines[`T${i + 1}`] = c; n[c]++; });
  return { lines, n };
}
