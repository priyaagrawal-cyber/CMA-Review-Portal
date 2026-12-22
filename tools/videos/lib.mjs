// Shared helpers for the lecture-video tools (finding, reviewing and listing YouTube lectures
// module by module). Kept apart from the question-bank tools: nothing here touches content/.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** Checked into Git: the syllabus, the preferences, the reviews and the sheet. */
export const VIDEOS = join(ROOT, "videos");
/** Not in Git (var/ is ignored): downloaded PDFs, transcripts and the reviewers' working folders. */
export const WORK = join(ROOT, "var", "videos");

export function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
}
export const flag = (name) => process.argv.includes(`--${name}`);

export const slug = (s) =>
  String(s).toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const readJson = (p) => JSON.parse(readFileSync(p, "utf8").replace(/^﻿/, ""));
export function writeJson(p, data) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(data, null, 2) + "\n", "utf8");
}
export const today = () => new Date().toISOString().slice(0, 10);

/** h:mm:ss for a number of seconds. */
export const clock = (sec) => {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
/** Seconds for "h:mm:ss" or "mm:ss". */
export const seconds = (t) => String(t || "").trim().split(":").reduce((a, x) => a * 60 + (Number(x) || 0), 0);

// --- Course data -------------------------------------------------------------------------

export const COURSES = { cs: { name: "CS", institute: "ICSI" } };

export const syllabusPath = (course) => join(VIDEOS, course, "syllabus.json");
export const loadSyllabus = (course = "cs") => readJson(syllabusPath(course));
export const preferences = () => readJson(join(VIDEOS, "preferences.json"));

/** Find a level by name, loosely: "cseet", "Executive", "prof". */
export function findLevel(syllabus, name) {
  const want = slug(name || "");
  return syllabus.levels.find((l) => slug(l.level) === want) ||
    syllabus.levels.find((l) => slug(l.level).startsWith(want) || want.startsWith(slug(l.level)));
}
/** Find a paper by its number ("4.5") or by words of its title. */
export function findPaper(level, name) {
  const s = String(name ?? "").trim();
  const current = level.papers.filter((p) => !p.replaced_by);
  return current.find((p) => p.paper === s) ||
    current.find((p) => slug(p.title) === slug(s)) ||
    current.find((p) => slug(p.title).includes(slug(s)) && slug(s).length > 3) || null;
}
export const paperSlug = (paper) => `paper-${paper.paper.replace(/\./g, "-")}-${slug(paper.title)}`.slice(0, 70);
export const lessonKey = (level, paper, lesson) => `${level.level}|${paper.paper}|${lesson.no}`;

/** Where one paper's review results are kept (in Git). */
export const reviewsPath = (course, level, paper) => join(VIDEOS, course, "reviews", slug(level.level), `${paperSlug(paper)}.json`);
export function loadReviews(course, level, paper) {
  const p = reviewsPath(course, level, paper);
  return existsSync(p) ? readJson(p) : { course: COURSES[course].name, level: level.level, paper: paper.paper, title: paper.title, lessons: {} };
}

/** A lesson's working folder (not in Git): its ICSI text, and one folder per candidate video. */
export const lessonDir = (course, level, paper, lesson) =>
  join(WORK, course, slug(level.level), paperSlug(paper), `lesson-${String(lesson.no).padStart(2, "0")}`);

export const csvCell = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
