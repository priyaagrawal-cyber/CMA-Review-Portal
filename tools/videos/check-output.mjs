// Check what a reviewing agent wrote, before it is taken in. The agent runs this itself and
// fixes its file until it says OK; ingest.mjs runs the same checks again.
//
//   node tools/videos/check-output.mjs review <video folder>     review.json
//   node tools/videos/check-output.mjs check  <video folder>     check.json
//   node tools/videos/check-output.mjs pick   <lesson folder>    pick.json

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const VERDICTS = ["suitable", "suitable with gaps", "not suitable"];
const TYPES = ["full teaching of the lesson", "one-shot revision", "question practice", "short tip or trick", "one part of a series", "several lessons in one video", "other"];
const TIME = /^\d{1,2}:\d{2}:\d{2}$/;

const read = (p) => JSON.parse(readFileSync(p, "utf8").replace(/^﻿/, ""));
const isStr = (v, min = 0) => typeof v === "string" && v.trim().length >= min;
const isList = (v) => Array.isArray(v);

function points(list, name, bad) {
  if (!isList(list)) return bad.push(`${name} must be a list`);
  list.forEach((p, i) => {
    if (!p || typeof p !== "object") return bad.push(`${name}[${i}] must be an object`);
    if (!TIME.test(p.at || "")) bad.push(`${name}[${i}].at must be a time like 0:41:05`);
    if (!isStr(p.said, 5)) bad.push(`${name}[${i}].said is empty`);
    if (!isStr(p.concern, 5)) bad.push(`${name}[${i}].concern is empty`);
  });
}
function strings(list, name, bad) {
  if (!isList(list)) return bad.push(`${name} must be a list`);
  list.forEach((s, i) => { if (!isStr(s, 3)) bad.push(`${name}[${i}] must be a sentence`); });
}

export function checkReview(dir) {
  const bad = [];
  const file = join(dir, "review.json");
  if (!existsSync(file)) return ["review.json is not there"];
  let r, d;
  try { r = read(file); } catch (e) { return [`review.json is not valid JSON: ${e.message}`]; }
  try { d = read(join(dir, "details.json")); } catch { return ["details.json could not be read"]; }
  const parts = readdirSync(dir).filter((f) => /^transcript-\d+\.txt$/.test(f)).length;
  if (r.video_id !== d.id) bad.push(`video_id must be "${d.id}"`);
  if (r.parts_read !== parts) bad.push(`parts_read is ${r.parts_read} but the video has ${parts} transcript part(s): read them all`);
  if (!["yes", "partly", "no"].includes(r.relates_to_lesson)) bad.push("relates_to_lesson must be yes, partly or no");
  for (const k of ["relates_reason", "made_for", "language", "recency_note", "pace_note"]) if (!isStr(r[k], 3)) bad.push(`${k} is empty`);
  for (const k of ["series_note", "not_teaching_note", "depends_on"]) if (typeof r[k] !== "string") bad.push(`${k} must be text (may be empty)`);
  if (typeof r.right_course !== "boolean") bad.push("right_course must be true or false");
  if (!TYPES.includes(r.lecture_type)) bad.push(`lecture_type must be one of: ${TYPES.join(" | ")}`);
  if (!r.lesson_part || !TIME.test(r.lesson_part.from || "") || !TIME.test(r.lesson_part.to || "")) bad.push("lesson_part needs from and to as times like 0:02:10");
  if (!isList(r.concepts) || !r.concepts.length) bad.push("concepts must list the lesson's concepts");
  else r.concepts.forEach((c, i) => {
    if (!isStr(c.concept, 3)) bad.push(`concepts[${i}].concept is empty`);
    if (!["covered", "partly covered", "not covered"].includes(c.status)) bad.push(`concepts[${i}].status must be covered, partly covered or not covered`);
    if (c.status !== "not covered" && !TIME.test(c.at || "")) bad.push(`concepts[${i}].at must be a time like 0:12:40`);
    if (typeof c.minutes !== "number" || c.minutes < 0) bad.push(`concepts[${i}].minutes must be a number`);
  });
  strings(r.missing, "missing", bad);
  strings(r.beyond_material, "beyond_material", bad);
  strings(r.strengths, "strengths", bad);
  points(r.points_to_check, "points_to_check", bad);
  if (typeof r.not_teaching_percent !== "number" || r.not_teaching_percent < 0 || r.not_teaching_percent > 100) bad.push("not_teaching_percent must be a number from 0 to 100");
  if (!["good", "usable", "poor"].includes(r.caption_quality)) bad.push("caption_quality must be good, usable or poor");
  if (!["concise", "mixed", "slow"].includes(r.pace)) bad.push("pace must be concise, mixed or slow");
  if (!VERDICTS.includes(r.verdict)) bad.push(`verdict must be one of: ${VERDICTS.join(" | ")}`);
  if (!isStr(r.remark, 60)) bad.push("remark must be 2 to 4 sentences");
  if (!["high", "medium", "low"].includes(r.confidence)) bad.push("confidence must be high, medium or low");
  return bad;
}

export function checkCheck(dir) {
  const bad = [];
  const file = join(dir, "check.json");
  if (!existsSync(file)) return ["check.json is not there"];
  let c, d;
  try { c = read(file); } catch (e) { return [`check.json is not valid JSON: ${e.message}`]; }
  try { d = read(join(dir, "details.json")); } catch { return ["details.json could not be read"]; }
  if (c.video_id !== d.id) bad.push(`video_id must be "${d.id}"`);
  if (!isList(c.checks) || !c.checks.length) bad.push("checks must list what you examined");
  else c.checks.forEach((k, i) => {
    if (!["point to check", "missing", "covered", "other"].includes(k.kind)) bad.push(`checks[${i}].kind must be point to check, missing, covered or other`);
    if (!["confirmed", "overturned", "unclear"].includes(k.result)) bad.push(`checks[${i}].result must be confirmed, overturned or unclear`);
    if (!isStr(k.claim, 3)) bad.push(`checks[${i}].claim is empty`);
    if (!isStr(k.evidence, 3)) bad.push(`checks[${i}].evidence is empty`);
  });
  strings(c.missing, "missing", bad);
  points(c.points_to_check, "points_to_check", bad);
  if (!VERDICTS.includes(c.verdict)) bad.push(`verdict must be one of: ${VERDICTS.join(" | ")}`);
  if (!isStr(c.remark, 60)) bad.push("remark must be 2 to 4 sentences");
  if (!isStr(c.changed, 3)) bad.push("changed must say what you changed, or 'nothing'");
  return bad;
}

/** The ids of a lesson's videos that have a review. */
export function reviewedIds(lessonDir) {
  const vdir = join(lessonDir, "videos");
  if (!existsSync(vdir)) return [];
  return readdirSync(vdir).filter((d) => existsSync(join(vdir, d, "review.json"))).map((d) => {
    try { return read(join(vdir, d, "details.json")).id; } catch { return null; }
  }).filter(Boolean);
}

export function checkPick(dir) {
  const bad = [];
  const file = join(dir, "pick.json");
  if (!existsSync(file)) return ["pick.json is not there"];
  let p;
  try { p = read(file); } catch (e) { return [`pick.json is not valid JSON: ${e.message}`]; }
  const ids = reviewedIds(dir);
  if (!isList(p.ranking) || !p.ranking.length) bad.push("ranking must list the reviewed videos");
  else {
    const seen = p.ranking.map((r) => r.video_id);
    for (const id of ids) if (seen.filter((s) => s === id).length !== 1) bad.push(`ranking must contain video ${id} once`);
    for (const s of seen) if (!ids.includes(s)) bad.push(`ranking has ${s}, which is not a reviewed video of this lesson`);
    p.ranking.forEach((r, i) => {
      if (r.rank !== i + 1) bad.push(`ranking[${i}].rank must be ${i + 1}`);
      if (!VERDICTS.includes(r.verdict)) bad.push(`ranking[${i}].verdict must be one of: ${VERDICTS.join(" | ")}`);
      if (!isStr(r.one_line, 10)) bad.push(`ranking[${i}].one_line is empty`);
    });
  }
  if (!ids.includes(p.best_video_id)) bad.push("best_video_id must be one of the reviewed videos");
  if (!isStr(p.best_reason, 20)) bad.push("best_reason is empty");
  if (!["yes, the best video alone", "yes, with a second video", "no"].includes(p.covers_whole_lesson)) bad.push('covers_whole_lesson must be "yes, the best video alone", "yes, with a second video" or "no"');
  if (p.second_video_id && !ids.includes(p.second_video_id)) bad.push("second_video_id must be a reviewed video, or empty");
  strings(p.not_covered_by_any, "not_covered_by_any", bad);
  if (!isStr(p.lesson_remark, 80)) bad.push("lesson_remark must be 3 to 5 sentences");
  return bad;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [kind, dir, nth] = process.argv.slice(2);
  // "folder <lesson folder> <n>": print the folder of the lesson's n-th video, so nobody copies folder names by hand.
  if (kind === "folder") {
    let list = [];
    try { list = read(join(dir, "lesson.json")).candidates; } catch { /* reported below */ }
    const c = list[Number(nth) - 1];
    if (!c) {
      console.error(`No video number ${nth} in ${dir}`);
      process.exit(2);
    }
    console.log(join(dir, "videos", c.dir).replace(/\\/g, "/"));
    process.exit(0);
  }
  const run = { review: checkReview, check: checkCheck, pick: checkPick }[kind];
  if (!run || !dir) {
    console.error("Use: check-output.mjs review|check|pick <folder>");
    process.exit(2);
  }
  const bad = run(dir);
  if (bad.length) {
    console.log(`${bad.length} problem(s):\n- ${bad.join("\n- ")}`);
    process.exit(1);
  }
  console.log("OK");
}
