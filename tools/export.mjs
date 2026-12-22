// Export reviewed modules for the website: the same shape as the content
// files, with the review record added. Only modules at the Reviewed stage
// are exported; a subject or level file holds its reviewed modules only and
// says which modules are missing.
//
//   node tools/export.mjs            writes dist/export/

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { activeItems, chapterKey, LEVELS, ROOT, slug, today } from "./lib.mjs";
import { buildLedger } from "./ledger.mjs";

export function exportReviewed(L, dist) {
  const out = join(dist, "export");
  mkdirSync(out, { recursive: true });
  const items = activeItems();
  const result = { chapters: {}, subjects: {}, levels: {} };
  const perSubject = new Map();

  for (const ch of L.chapters) {
    const key = `${ch.level}|${ch.subject}`;
    if (!perSubject.has(key)) perSubject.set(key, { level: ch.level, subject: ch.subject, reviewed: [], missing: [] });
    if (ch.stage !== "reviewed") {
      perSubject.get(key).missing.push(ch.chapter);
      continue;
    }
    const rounds = ch.rounds.filter((r) => r.full).map((r) => r.round);
    // reviewer_note is for reviewers only (a check still to be made) and never leaves the review repo.
    const qs = items.filter((it) => chapterKey(it) === ch.key).map(({ reviewer_note, ...it }) => ({
      ...it,
      // The exam attempts the question applies to, for the student site: a list of attempt names, or "all".
      attempts: Array.isArray(it.attempts) && it.attempts.length ? it.attempts : "all",
      review: {
        status: "reviewed",
        criteria_version: ch.signoff.version,
        signed_off_on: ch.signoff.date,
        signed_off_by: ch.signoff.by,
        rounds,
        auditors: [...new Set(rounds.flatMap((r) => L.rounds[r].auditors.map((a) => a.id)))],
      },
    }));
    const file = `${slug(ch.level)}/${slug(ch.subject)}/ch${String(ch.chapter_no).padStart(2, "0")}.json`;
    mkdirSync(join(out, slug(ch.level), slug(ch.subject)), { recursive: true });
    writeFileSync(join(out, file), JSON.stringify({ exported_on: today(), level: ch.level, subject: ch.subject, chapter: ch.chapter, count: qs.length, questions: qs }, null, 1) + "\n", "utf8");
    result.chapters[ch.key] = file;
    perSubject.get(key).reviewed.push({ chapter: ch.chapter, questions: qs });
  }

  for (const [key, s] of perSubject) {
    if (!s.reviewed.length) continue;
    const file = `${slug(s.level)}/${slug(s.subject)}.json`;
    const questions = s.reviewed.flatMap((r) => r.questions);
    writeFileSync(join(out, file), JSON.stringify({ exported_on: today(), level: s.level, subject: s.subject, chapters_reviewed: s.reviewed.length, chapters_missing: s.missing, count: questions.length, questions }, null, 1) + "\n", "utf8");
    result.subjects[key] = file;
  }
  for (const level of LEVELS) {
    const subs = [...perSubject.values()].filter((s) => s.level === level && s.reviewed.length);
    if (!subs.length) continue;
    const questions = subs.flatMap((s) => s.reviewed.flatMap((r) => r.questions));
    const file = `${slug(level)}.json`;
    writeFileSync(join(out, file), JSON.stringify({ exported_on: today(), level, subjects: subs.map((s) => ({ subject: s.subject, chapters_reviewed: s.reviewed.length, chapters_missing: s.missing })), count: questions.length, questions }, null, 1) + "\n", "utf8");
    result.levels[level] = file;
  }
  writeFileSync(join(out, "index.json"), JSON.stringify({ exported_on: today(), ...result }, null, 1) + "\n", "utf8");
  return result;
}

if (process.argv[1] && process.argv[1].endsWith("export.mjs")) {
  const r = exportReviewed(buildLedger(), join(ROOT, "dist"));
  console.log(`Exported ${Object.keys(r.chapters).length} reviewed module(s), ${Object.keys(r.subjects).length} subject file(s), ${Object.keys(r.levels).length} level file(s) to dist/export/.`);
}
