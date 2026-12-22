import { workingProblems } from "./working.mjs";
import { readFileSync } from "node:fs";
// The structure rules for one question. Used by validate.mjs for the whole bank, and by the
// portal to check a single edited question without re-validating every file.
//
// This catches rule breaks. It cannot tell whether an answer is academically right.

const SLACK = 2;
const ITEM_RATIO = 1.5;
const VAGUE = /\b(all|none|both|neither) of (the )?(above|these)\b/i;

// The exam attempts a question can be tagged with (review/attempts.json).
let ATTEMPTS = [];
try { ATTEMPTS = JSON.parse(readFileSync(new URL("../review/attempts.json", import.meta.url), "utf8")).attempts.map((a) => a.name); } catch { ATTEMPTS = []; }

export function problemsOf(it) {
  const e = [];
  if (Array.isArray(it.attempts)) for (const a of it.attempts) if (ATTEMPTS.length && !ATTEMPTS.includes(a)) e.push(`unknown attempt "${a}" (the names are in review/attempts.json)`);
  for (const k of ["id", "level", "subject", "chapter", "concept", "stem", "solution"]) {
    if (!it[k]) e.push(`missing ${k}`);
  }
  if (![1, 2, 3].includes(it.difficulty)) e.push("difficulty must be 1, 2 or 3");
  // Which exam attempts the question applies to. No field means every attempt.
  if (it.attempts !== undefined && !(Array.isArray(it.attempts) && it.attempts.length && it.attempts.every((x) => typeof x === "string" && x.trim()))) e.push("attempts must be a list of attempt names (leave the field out for all attempts)");
  const opts = it.options || [];
  if (it.question_type === "concept-mcq" && opts.length !== 4) e.push(`has ${opts.length} options, needs 4`);
  const correct = opts.filter((o) => o.correct);
  if (it.answer_kind === "single" && correct.length !== 1) e.push(`has ${correct.length} correct options, needs 1`);
  const seen = new Set();
  for (const o of opts) {
    if (!o.text) e.push("option without text");
    if (!o.why) e.push(`no why on: ${String(o.text).slice(0, 40)}`);
    if (!o.correct && !o.misconception) e.push(`no misconception on: ${String(o.text).slice(0, 40)}`);
    if (VAGUE.test(o.text || "")) e.push(`all/none of the above: ${o.text}`);
    const key = String(o.text).trim().toLowerCase();
    if (seen.has(key)) e.push(`duplicate option: ${o.text}`);
    seen.add(key);
  }
  if (it.answer_kind === "single" && correct.length === 1 && opts.length > 1) {
    const c = correct[0].text.length;
    const wrong = opts.filter((o) => !o.correct).map((o) => o.text.length);
    const avg = wrong.reduce((a, b) => a + b, 0) / wrong.length;
    if (c > Math.max(...wrong) + SLACK && c >= avg * ITEM_RATIO) e.push("correct option stands out by length");
  }
  e.push(...workingProblems(it));
  return e;
}
