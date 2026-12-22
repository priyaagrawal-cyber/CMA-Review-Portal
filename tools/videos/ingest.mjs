// Take the reviewers' output from the working folders (var/videos/, not in Git) into the record
// that is kept in Git: videos/<course>/reviews/<level>/<paper>.json. Transcripts are not copied:
// only the video's details, the remarks and the lesson's ranking.
//
//   node tools/videos/ingest.mjs --level CSEET [--paper 2] [--lesson 3]
//
// A file that fails the checks in check-output.mjs is reported and left out; nothing else is lost.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { arg, findLevel, findPaper, lessonDir, loadReviews, loadSyllabus, readJson, reviewsPath, today, writeJson } from "./lib.mjs";
import { checkCheck, checkPick, checkReview } from "./check-output.mjs";

const COURSE = "cs";

const PASS = new Set(["suitable", "suitable with gaps"]);

function lessonRecord(level, paper, lesson, before) {
  const dir = lessonDir(COURSE, level, paper, lesson);
  if (!existsSync(join(dir, "lesson.json"))) return null;
  const staged = readJson(join(dir, "lesson.json"));
  const problems = [];
  const videos = staged.candidates.map((c) => {
    const vdir = join(dir, "videos", c.dir);
    let review = null, check = null;
    if (existsSync(join(vdir, "review.json"))) {
      const bad = checkReview(vdir);
      if (bad.length) problems.push(`${c.id} review.json: ${bad.slice(0, 3).join("; ")}`);
      else review = readJson(join(vdir, "review.json"));
    }
    if (review && existsSync(join(vdir, "check.json"))) {
      const bad = checkCheck(vdir);
      if (bad.length) problems.push(`${c.id} check.json: ${bad.slice(0, 3).join("; ")}`);
      else check = readJson(join(vdir, "check.json"));
    }
    // What the sheet shows: the second reviewer's version where there is one.
    const final = review ? {
      verdict: check?.verdict || review.verdict,
      remark: check?.remark || review.remark,
      missing: check?.missing || review.missing,
      points_to_check: check?.points_to_check || review.points_to_check,
      checked: Boolean(check),
      passed: PASS.has(check?.verdict || review.verdict),
    } : null;
    return {
      id: c.id,
      url: c.url,
      title: c.title,
      channel: c.channel,
      published: c.published,
      age_months: c.age_months,
      within_age: c.within_age,
      length: c.length,
      seconds: c.seconds,
      views: c.views,
      language: c.language,
      plays_on_other_sites: c.plays_on_other_sites,
      found_rank: c.rank,
      ...(c.given ? { given: true } : {}),
      ...(c.cautions ? { cautions: c.cautions } : {}),
      final,
      review: review ? {
        relates_to_lesson: review.relates_to_lesson,
        made_for: review.made_for,
        right_course: review.right_course,
        lecture_type: review.lecture_type,
        series_note: review.series_note,
        language: review.language,
        lesson_part: review.lesson_part,
        concepts: review.concepts,
        beyond_material: review.beyond_material,
        not_teaching_percent: review.not_teaching_percent,
        not_teaching_note: review.not_teaching_note,
        depends_on: review.depends_on,
        recency_note: review.recency_note,
        caption_quality: review.caption_quality,
        pace: review.pace,
        pace_note: review.pace_note,
        strengths: review.strengths,
        confidence: review.confidence,
        first_verdict: review.verdict,
      } : null,
      check: check ? { changed: check.changed, overturned: check.checks.filter((k) => k.result === "overturned").length, examined: check.checks.length } : null,
    };
  });
  let pick = null;
  if (existsSync(join(dir, "pick.json"))) {
    const bad = checkPick(dir);
    if (bad.length) problems.push(`pick.json: ${bad.slice(0, 3).join("; ")}`);
    else pick = readJson(join(dir, "pick.json"));
  }
  return {
    record: {
      title: lesson.title,
      staged_on: staged.staged_on,
      taken_on: today(),
      searches: staged.searches,
      videos_found: staged.videos_found,
      videos,
      set_aside: staged.set_aside,
      pick,
      decisions: before?.decisions || {},
    },
    problems,
  };
}

try {
  const syllabus = loadSyllabus(COURSE);
  const level = findLevel(syllabus, arg("level"));
  if (!level) throw new Error(`Needs --level: one of ${syllabus.levels.map((l) => l.level).join(", ")}.`);
  const papers = arg("paper") ? [findPaper(level, arg("paper"))] : level.papers.filter((p) => !p.replaced_by);
  if (papers.some((p) => !p)) throw new Error(`No paper "${arg("paper")}" in ${level.level}.`);
  let lessons = 0, reviewed = 0, passed = 0, listed = 0;
  const all = [];
  for (const paper of papers) {
    const reviews = loadReviews(COURSE, level, paper);
    let touched = false;
    for (const lesson of paper.lessons) {
      if (arg("lesson") && String(lesson.no) !== arg("lesson")) continue;
      const got = lessonRecord(level, paper, lesson, reviews.lessons[lesson.no]);
      if (!got) continue;
      reviews.lessons[lesson.no] = got.record;
      touched = true;
      lessons++;
      listed += got.record.videos.length;
      const r = got.record.videos.filter((v) => v.final).length;
      const p = got.record.videos.filter((v) => v.final?.passed).length;
      reviewed += r;
      passed += p;
      for (const x of got.problems) all.push(`${level.level} ${paper.paper}.${lesson.no}: ${x}`);
    }
    if (touched) writeJson(reviewsPath(COURSE, level, paper), reviews);
  }
  console.log(`${level.level}: ${lessons} lesson(s) taken in, ${listed} video(s) listed, ${reviewed} reviewed, ${passed} passed.`);
  if (all.length) {
    console.log(`\n${all.length} file(s) left out because they fail the checks:`);
    for (const x of all) console.log(`- ${x}`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
