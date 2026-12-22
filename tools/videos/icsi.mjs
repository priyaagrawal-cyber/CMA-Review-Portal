// The ICSI study material for the CS course: which PDF each paper is, and where each lesson
// (ICSI's word for a module) sits in it. ICSI publishes one PDF per paper, so a lesson's link is
// the paper's PDF opened at the lesson's first page (#page=N).
//
//   node tools/videos/icsi.mjs --links                      read ICSI's study material pages; write the papers and their PDF links
//   node tools/videos/icsi.mjs --lessons [--level L] [--paper N] [--force]
//                                                           download each PDF (kept in var/, not in Git) and find its lessons and their pages
//   node tools/videos/icsi.mjs --verify [--level L] [--paper N]
//                                                           check every lesson's pages against the headings printed inside the book
//   node tools/videos/icsi.mjs --list [--level L] [--lessons-too]   print the papers and lessons on record
//   node tools/videos/icsi.mjs --peek --level L --paper N [--from a] [--to b]
//                                                           print the first lines of each page, to check a lesson's page by eye
//   node tools/videos/icsi.mjs --set --level L --paper N --lessons-file <json>
//                                                           replace a paper's lessons with a checked list [{no,title,from,part?}]
//   node tools/videos/icsi.mjs --apply-checks <folder>      take every checked list the checking agents wrote ({level,paper,lessons,last_page})
//
// Nothing of ICSI's text is stored in Git: only titles, page numbers and links.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { arg, COURSES, findLevel, findPaper, flag, readJson, syllabusPath, today, WORK, writeJson } from "./lib.mjs";
import { renderPages } from "./render-page.mjs";

const COURSE = "cs";

// ICSI's own pages that list the study material, one per level. Checked 5 Dec 2026.
const LEVEL_PAGES = [
  { level: "CSEET", name: "CS Executive Entrance Test (restructured syllabus, from the June 2026 session)", page: "https://www.icsi.edu/study_material_for_restructured_cseet" },
  { level: "Executive", name: "Executive Programme (Syllabus 2022)", page: "https://www.icsi.edu/executive-programme" },
  { level: "Professional", name: "Professional Programme (Syllabus 2022)", page: "https://www.icsi.edu/professional-programme" },
];

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// --- The PDFs ------------------------------------------------------------------------------

/** The text of every page of a PDF, downloaded once and kept in var/videos/pdf/. Returns [text of page 1, ...]. */
export async function pdfPages(url) {
  const dir = join(WORK, "pdf");
  mkdirSync(dir, { recursive: true });
  const name = decodeURIComponent(new URL(url).pathname.split("/").pop());
  const file = join(dir, name);
  const cache = `${file}.pages.json`;
  if (existsSync(cache)) return readJson(cache);
  if (!existsSync(file)) {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: readFileSync(file) });
  const result = await parser.getText();
  await parser.destroy();
  const pages = result.pages.map((p) => p.text);
  writeJson(cache, pages);
  return pages;
}

/** The ICSI text of one lesson: its pages joined, each headed by its page number. */
export async function lessonText(paper, lesson) {
  const pages = await pdfPages(paper.pdf);
  const out = [];
  for (let n = lesson.from; n <= Math.min(lesson.to, pages.length); n++) out.push(`----- page ${n} -----\n${pages[n - 1].trim()}`);
  return out.join("\n\n");
}

// --- Papers and links ----------------------------------------------------------------------

const tidy = (s) => String(s).replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").trim();

/** "Elective Paper No. 4.5. Advanced Direct Tax Laws and Practice - for June 2027 exam onwards" -> its parts. */
export function parsePaperLink(text) {
  const m = /^(Elective\s+)?Paper\s*(?:No\.?)?\s*(\d+(?:\.\d+)?)\s*[.:\-–]?\s*(.+)$/i.exec(tidy(text));
  if (!m) return null;
  let title = tidy(m[3]);
  let edition = null;
  const e = /\s*[-–]\s*(for\s+.+?\s+exam\s+onwards)\s*$/i.exec(title);
  if (e) {
    edition = e[1];
    title = tidy(title.slice(0, e.index));
  }
  return { paper: m[2], elective: Boolean(m[1]), title, edition };
}

async function readLinks() {
  const path = syllabusPath(COURSE);
  const old = existsSync(path) ? readJson(path) : { levels: [] };
  const rendered = await renderPages(LEVEL_PAGES.map((l) => l.page));
  const levels = [];
  for (const [i, def] of LEVEL_PAGES.entries()) {
    const page = rendered[i];
    if (page.error) throw new Error(`${def.page}: ${page.error}`);
    const papers = [];
    for (const link of page.links) {
      if (!/\.pdf(\?|$)/i.test(link.url)) continue;
      const p = parsePaperLink(link.text);
      if (!p) continue;
      papers.push({ ...p, pdf: link.url });
    }
    if (!papers.length) throw new Error(`${def.page}: no paper links found. Has ICSI changed the page?`);
    // Two PDFs for one paper: ICSI's newer edition ("for June 2027 exam onwards") is the one to use.
    for (const p of papers) {
      const newer = papers.find((q) => q.paper === p.paper && q !== p && q.edition && !p.edition);
      if (newer) p.replaced_by = newer.edition;
    }
    const oldLevel = old.levels.find((l) => l.level === def.level);
    levels.push({
      level: def.level,
      name: def.name,
      page: def.page,
      papers: papers.map((p) => {
        const before = oldLevel?.papers.find((q) => q.pdf === p.pdf);
        return {
          paper: p.paper,
          title: p.title,
          ...(def.level === "CSEET" ? {} : { group: Number(p.paper) < 5 ? 1 : 2 }),
          ...(p.elective ? { elective: true } : {}),
          ...(p.edition ? { edition: p.edition } : {}),
          ...(p.replaced_by ? { replaced_by: p.replaced_by } : {}),
          pdf: p.pdf,
          pdf_pages: before?.pdf_pages ?? null,
          lessons: before?.lessons ?? [],
        };
      }),
    });
  }
  const out = {
    course: COURSES[COURSE].name,
    institute: COURSES[COURSE].institute,
    note: "ICSI's study material, one PDF per paper. A lesson's link opens the PDF at the lesson's first page. Built by tools/videos/icsi.mjs; no ICSI text is stored here.",
    links_read_on: today(),
    levels,
  };
  writeJson(path, out);
  for (const l of levels) {
    console.log(`${l.level}: ${l.papers.length} PDF(s) from ${l.page}`);
    for (const p of l.papers) console.log(`  ${p.paper.padEnd(4)} ${p.title}${p.edition ? ` [${p.edition}]` : ""}${p.replaced_by ? ` [older edition; replaced ${p.replaced_by}]` : ""}`);
  }
}

// --- Lessons ---------------------------------------------------------------------------------

const firstLines = (text, n = 6) => text.split("\n").map((l) => tidy(l)).filter(Boolean).slice(0, n);

/**
 * The lesson titles as ICSI lists them at the front of the book, on the page headed
 * "ARRANGEMENT OF STUDY LESSONS": "1. Introduction to Law", under "Part A - Business Laws" where
 * the paper has parts. Returns [{no, title, part}].
 */
export function arrangement(pages) {
  const start = pages.findIndex((p, i) => i < 60 && /ARRANGEMENT\s+OF\s+STUDY\s+LESSONS/i.test(p));
  if (start < 0) return [];
  const out = [];
  let part = null;
  for (let i = start; i < Math.min(start + 4, pages.length); i++) {
    if (i > start && /(^|\n)\s*CONTENTS\s*(\n|$)/.test(pages[i].slice(0, 200))) break;
    const lines = pages[i].split("\n").map(tidy).filter(Boolean);
    let began = i > start;
    let grew = false;
    for (const line of lines) {
      if (/ARRANGEMENT\s+OF\s+STUDY\s+LESSONS/i.test(line)) { began = true; continue; }
      if (!began) continue;
      const p = /^(PART|MODULE|SECTION)\s*[-–:]?\s*([A-Z]|[IVX]+|\d+)\s*[-–:.]?\s*(.*)$/i.exec(line);
      if (p && !/^\d+\./.test(line)) { part = tidy(`${p[1][0].toUpperCase()}${p[1].slice(1).toLowerCase()} ${p[2]}${p[3] ? ` - ${p[3]}` : ""}`); continue; }
      const m = /^(\d{1,2})\s*[.)]\s*(.+)$/.exec(line);
      if (m && Number(m[1]) === (out.at(-1)?.no ?? 0) + 1) {
        out.push({ no: Number(m[1]), title: m[2], part });
        grew = true;
      } else if (out.length && grew && !/^(\(?[ivxlc]+\)?|sl\.?\s*no\.?.*|lesson\s+title|paper\s+\d.*|\d+)$/i.test(line) && !m && line.length < 90 && /^[a-z(&]/.test(line)) {
        out.at(-1).title = tidy(`${out.at(-1).title} ${line}`); // a title wrapped onto the next line
      }
    }
    if (i > start && !grew) break;
  }
  return out.map((l) => ({ ...l, title: tidy(l.title) }));
}

/**
 * Find the page each lesson starts on. ICSI opens a lesson on its own page: "Lesson" and its
 * number at the top, then KEY CONCEPTS / Learning Objectives / Lesson Outline. Titles come from the
 * arrangement page. Returns {lessons: [{no, title, part, from}], doubts: [..]}.
 */
export function detectLessons(pages) {
  const listed = arrangement(pages);
  const marks = /key concepts|learning objectives|lesson outline|regulatory framework|to understand/i;
  // A page that opens a lesson: "Lesson" and the number near the top, and not a contents page (which names several).
  const opensWith = (i, no) =>
    new RegExp(`(?:^|\\n)\\s*Lesson\\s*[-–:]?\\s*${no}\\b`, "i").test(pages[i].split("\n").slice(0, 12).join("\n")) &&
    (pages[i].match(/(?:^|\n)\s*Lesson\s*[-–:]?\s*\d{1,2}\b/gi) || []).length <= 2;
  // Inside a lesson ICSI heads the pages "LESSON 7 <title>": the surest sign of where a lesson is.
  const headNo = pages.map((p) => Number(/^LESSON\s+(\d{1,2})\s+\S/.exec(firstLines(p, 1)[0] || "")?.[1] || 0));
  const total = listed.length || Math.max(0, ...headNo);
  const run = [];
  const doubts = [];
  let prev = -1;
  for (let no = 1; no <= total; no++) {
    let headed = -1;
    for (let i = prev + 1; i < pages.length; i++) if (headNo[i] === no) { headed = i; break; }
    let at = -1;
    if (headed > -1) {
      // The opening page shows "Lesson" and the number on lines of their own. In some books it is the
      // first headed page itself; in others it comes a page or two before it.
      // ("Lesson" may end a line that starts with the title: "Compliance Framework Lesson" / "1".)
      const alone = (i) => new RegExp(`\\bLesson\\s*\\n\\s*${no}\\s*(?:\\n|$)`, "i").test(pages[i].split("\n").slice(0, 14).join("\n"));
      for (let i = headed; i >= Math.max(prev + 1, headed - 4); i--) if (alone(i)) { at = i; break; }
      if (at < 0) for (let i = headed - 1; i >= Math.max(prev + 1, headed - 4); i--) if (opensWith(i, no)) { at = i; break; }
      // An opening page that does not print "Lesson N" at all: known by its Learning Objectives / Key Concepts box.
      if (at < 0) for (let i = headed; i >= Math.max(prev + 1, headed - 4); i--) if (marks.test(pages[i].slice(0, 500))) { at = i; break; }
      if (at < 0) {
        at = Math.max(prev + 1, headed - 2);
        doubts.push(`lesson ${no}: no opening page found just before p. ${headed + 1}; p. ${at + 1} taken`);
      }
    } else {
      // No headed pages for this lesson: the first page after the previous lesson that opens it.
      const nextHeaded = headNo.findIndex((n, i) => i > prev && n === no + 1);
      const limit = nextHeaded > -1 ? nextHeaded : pages.length;
      for (let i = prev + 1; i < limit; i++) if (opensWith(i, no) && marks.test(pages[i].slice(0, 1500))) { at = i; break; }
      if (at < 0) {
        for (let i = prev + 1; i < limit; i++) if (opensWith(i, no)) { at = i; break; }
        if (at > -1) doubts.push(`lesson ${no}: opening page p. ${at + 1} found by the looser rule`);
      }
      if (at < 0) continue;
    }
    run.push({ no, from: at + 1 });
    prev = at;
  }
  if (!listed.length) doubts.push("no ARRANGEMENT OF STUDY LESSONS page found: titles are missing");
  else if (run.length !== listed.length) doubts.push(`the book lists ${listed.length} lessons but ${run.length} first pages were found`);
  const lessons = run.map((r) => {
    const l = listed.find((x) => x.no === r.no);
    return { no: r.no, title: l?.title || `Lesson ${r.no}`, ...(l?.part ? { part: l.part } : {}), from: r.from };
  });
  for (const l of listed) if (!run.find((r) => r.no === l.no)) doubts.push(`no first page found for lesson ${l.no} (${l.title})`);
  return { lessons, doubts, listed };
}

function withEnds(lessons, totalPages) {
  return lessons.map((l, i) => ({ ...l, to: (lessons[i + 1]?.from ?? totalPages + 1) - 1 }));
}

async function findLessons() {
  const path = syllabusPath(COURSE);
  const syl = readJson(path);
  const onlyLevel = arg("level");
  const onlyPaper = arg("paper");
  for (const level of syl.levels) {
    if (onlyLevel && findLevel(syl, onlyLevel) !== level) continue;
    for (const paper of level.papers) {
      if (onlyPaper && paper.paper !== onlyPaper) continue;
      if (paper.lessons.length && paper.lessons.every((l) => l.checked) && !flag("force")) {
        console.log(`${level.level} ${paper.paper} ${paper.title}: ${paper.lessons.length} lessons already checked (use --force to redo)`);
        continue;
      }
      let pages;
      try {
        pages = await pdfPages(paper.pdf);
      } catch (err) {
        console.log(`${level.level} ${paper.paper} ${paper.title}: could not read the PDF (${err.message})`);
        continue;
      }
      paper.pdf_pages = pages.length;
      const found = detectLessons(pages);
      const lessons = withEnds(found.lessons, pages.length);
      paper.lessons = lessons.map((l) => ({ no: l.no, title: l.title, ...(l.part ? { part: l.part } : {}), from: l.from, to: l.to, link: `${paper.pdf}#page=${l.from}` }));
      if (found.doubts.length) paper.doubts = found.doubts;
      else delete paper.doubts;
      console.log(`${level.level} ${paper.paper} ${paper.title}${paper.edition ? ` [${paper.edition}]` : ""}${paper.replaced_by ? " [older edition]" : ""}: ${pages.length} pages, ${lessons.length} lessons found${found.doubts.length ? `  ** TO CHECK: ${found.doubts.join("; ")}` : ""}`);
      if (!flag("quiet")) for (const l of paper.lessons) console.log(`    ${String(l.no).padStart(2)}  p.${String(l.from).padStart(4)}-${String(l.to).padEnd(4)}  ${l.part ? `[${l.part}] ` : ""}${l.title}`);
      writeJson(path, syl);
    }
  }
}

/**
 * Check the recorded lessons against the book without a reader: ICSI prints "LESSON 7 <title>" at the
 * top of the pages inside lesson 7, so every such heading inside a lesson's page range must carry that
 * lesson's number. Also ends the last lesson before the "Test Paper" pages at the back of the book.
 * A paper that passes is marked checked: "script"; one that does not keeps a note of what to look at.
 */
async function verify() {
  const path = syllabusPath(COURSE);
  const syl = readJson(path);
  const onlyLevel = arg("level");
  let passed = 0, failed = 0;
  for (const level of syl.levels) {
    if (onlyLevel && findLevel(syl, onlyLevel) !== level) continue;
    for (const paper of level.papers) {
      if (paper.replaced_by || !paper.lessons.length) continue;
      if (arg("paper") && paper.paper !== arg("paper")) continue;
      const pages = await pdfPages(paper.pdf);
      const head = (n) => firstLines(pages[n - 1] || "", 2).join(" / ");
      const doubts = [];
      const listed = arrangement(pages);
      if (listed.length !== paper.lessons.length) doubts.push(`the book lists ${listed.length} lessons, ${paper.lessons.length} are recorded`);
      // The last lesson stops where the test paper begins.
      const last = paper.lessons.at(-1);
      let end = paper.pdf_pages;
      for (let n = last.from + 1; n <= pages.length; n++) {
        if (/^test\s*paper\b/i.test(firstLines(pages[n - 1], 1)[0] || "") && /warning/i.test(pages[n - 1].slice(0, 300))) { end = n - 1; break; }
      }
      // Step back over blank pages before the test paper.
      while (end > last.from && !pages[end - 1].replace(/\s+/g, " ").trim().replace(/^[^/]*\d+\s*$/, "")) end--;
      if (end !== last.to) last.to = end;
      for (const l of paper.lessons) {
        if (l.checked === "by eye") continue; // a person looked at the book and set this page
        const opening = pages[l.from - 1];
        if (!new RegExp(`(?:^|\\n)\\s*Lesson\\s*[-–:]?\\s*${l.no}\\b|\\bLesson\\s*\\n\\s*${l.no}\\s*(?:\\n|$)`, "i").test(opening.split("\n").slice(0, 14).join("\n")) &&
          !/key concepts|learning objectives|lesson outline/i.test(opening.slice(0, 500))) doubts.push(`lesson ${l.no}: page ${l.from} does not open with "Lesson ${l.no}"`);
        let own = 0, other = 0;
        for (let n = l.from + 1; n <= l.to; n++) {
          const m = /^LESSON\s+(\d{1,2})\b/.exec(head(n));
          if (!m || pages[n - 1].trim().length < 200) continue; // a short page is a divider between parts, not lesson text
          if (Number(m[1]) === l.no) own++;
          else other++;
        }
        if (other) doubts.push(`lesson ${l.no}: ${other} page(s) in p. ${l.from}-${l.to} are headed as another lesson`);
        // Some lessons carry no page headings; then the opening page must at least look like one.
        else if (!own && l.to - l.from > 3 && !/key concepts|learning objectives|lesson outline|regulatory framework|to understand/i.test(pages[l.from - 1].slice(0, 1500))) doubts.push(`lesson ${l.no}: no page in p. ${l.from}-${l.to} carries its heading, and p. ${l.from} does not look like an opening page`);
      }
      if (doubts.length) {
        paper.doubts = doubts;
        failed++;
      } else {
        delete paper.doubts;
        for (const l of paper.lessons) if (!l.checked) l.checked = "script";
        passed++;
      }
      console.log(`${level.level} ${paper.paper} ${paper.title}: ${paper.lessons.length} lessons, last lesson ends p. ${last.to} of ${paper.pdf_pages}${doubts.length ? `  ** TO CHECK: ${doubts.slice(0, 4).join("; ")}${doubts.length > 4 ? ` (+${doubts.length - 4} more)` : ""}` : "  ok"}`);
    }
  }
  writeJson(path, syl);
  console.log(`\n${passed} paper(s) pass, ${failed} to check.`);
}

function list() {
  const syl = readJson(syllabusPath(COURSE));
  const onlyLevel = arg("level");
  let papers = 0, lessons = 0;
  for (const level of syl.levels) {
    if (onlyLevel && findLevel(syl, onlyLevel) !== level) continue;
    console.log(`\n${level.level}: ${level.name}`);
    for (const p of level.papers) {
      if (arg("paper") && p.paper !== arg("paper")) continue;
      console.log(`  Paper ${p.paper}: ${p.title}${p.edition ? ` [${p.edition}]` : ""}${p.replaced_by ? ` [older edition; replaced ${p.replaced_by}]` : ""} (${p.pdf_pages ?? "?"} pages, ${p.lessons.length} lessons${p.lessons.length && p.lessons.every((l) => l.checked) ? ", checked" : ""})`);
      if (p.replaced_by) continue;
      papers++;
      lessons += p.lessons.length;
      if (flag("lessons-too")) for (const l of p.lessons) console.log(`      ${String(l.no).padStart(2)}. ${l.title}  (p. ${l.from}-${l.to})`);
    }
  }
  console.log(`\n${papers} paper(s) in use, ${lessons} lesson(s).`);
}

async function peek() {
  const syl = readJson(syllabusPath(COURSE));
  const level = findLevel(syl, arg("level"));
  const paper = level && (level.papers.find((p) => p.paper === arg("paper") && (flag("older") ? p.replaced_by : !p.replaced_by)));
  if (!paper) throw new Error("Needs --level and --paper (a paper number on record).");
  const pages = await pdfPages(paper.pdf);
  const from = Number(arg("from", 1));
  const to = Number(arg("to", Math.min(pages.length, from + 39)));
  const width = Number(arg("width", 150));
  const lines = Number(arg("lines", 3));
  console.log(`${level.level} paper ${paper.paper}: ${paper.title} (${pages.length} pages)`);
  for (let n = from; n <= Math.min(to, pages.length); n++) console.log(`p.${String(n).padStart(4)} | ${firstLines(pages[n - 1], lines).join(" / ").slice(0, width)}`);
}

/** Replace a paper's lessons with a checked list [{no, title, part?, from}]; refuses a list that cannot be right. */
function recordLessons(paper, given, lastPage, by) {
  if (!Array.isArray(given) || !given.length) throw new Error("The lessons must be a list.");
  const total = paper.pdf_pages;
  let prev = 0;
  for (const [i, l] of given.entries()) {
    if (!Number.isInteger(l.no) || !l.title || !Number.isInteger(l.from)) throw new Error(`Lesson ${i + 1}: needs no, title and from.`);
    if (l.no !== i + 1) throw new Error(`Lesson ${l.no} is in place ${i + 1}: the numbers must run 1, 2, 3 ...`);
    if (l.from <= prev) throw new Error(`Lesson ${l.no}: its first page (${l.from}) must come after the previous lesson's (${prev}).`);
    if (total && l.from > total) throw new Error(`Lesson ${l.no}: page ${l.from} is past the end of the PDF (${total}).`);
    prev = l.from;
  }
  const end = Number.isInteger(lastPage) && lastPage >= prev && lastPage <= total ? lastPage : total;
  paper.lessons = given.map((l, i) => ({
    no: l.no,
    title: tidy(l.title),
    ...(l.part ? { part: tidy(l.part) } : {}),
    from: l.from,
    to: (given[i + 1]?.from ?? end + 1) - 1,
    link: `${paper.pdf}#page=${l.from}`,
    checked: by,
  }));
  delete paper.doubts;
}

function setLessons() {
  const path = syllabusPath(COURSE);
  const syl = readJson(path);
  const level = findLevel(syl, arg("level"));
  const paper = level && findPaper(level, arg("paper"));
  const file = arg("lessons-file");
  if (!paper || !file) throw new Error("Needs --level, --paper and --lessons-file <json>.");
  const given = readJson(file);
  recordLessons(paper, Array.isArray(given) ? given : given.lessons, Number(arg("last-page", given.last_page ?? paper.pdf_pages)), arg("by", "agent"));
  writeJson(path, syl);
  console.log(`${level.level} paper ${paper.paper} ${paper.title}: ${paper.lessons.length} lessons recorded as checked.`);
}

/** Move one lesson's first page (after looking at the book): --move --level L --paper N --lesson K --from P. */
function moveLesson() {
  const path = syllabusPath(COURSE);
  const syl = readJson(path);
  const level = findLevel(syl, arg("level"));
  const paper = level && findPaper(level, arg("paper"));
  const no = Number(arg("lesson"));
  const from = Number(arg("from"));
  const i = paper ? paper.lessons.findIndex((l) => l.no === no) : -1;
  if (i < 0 || !Number.isInteger(from)) throw new Error("Needs --level, --paper, --lesson and --from <PDF page>.");
  const before = paper.lessons[i - 1];
  const after = paper.lessons[i + 1];
  if ((before && from <= before.from) || (after && from >= after.from)) throw new Error(`Page ${from} is not between the lessons either side.`);
  const l = paper.lessons[i];
  console.log(`${level.level} paper ${paper.paper}, lesson ${no} (${l.title}): first page ${l.from} -> ${from}`);
  l.from = from;
  l.link = `${paper.pdf}#page=${from}`;
  l.checked = arg("by", "by eye");
  if (before) before.to = from - 1;
  writeJson(path, syl);
}

/** Take every checked list in a folder (files written by the checking agents: {level, paper, lessons, last_page}). */
function applyChecks() {
  const dir = arg("apply-checks");
  const path = syllabusPath(COURSE);
  const syl = readJson(path);
  let ok = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    try {
      const given = readJson(join(dir, f));
      const level = findLevel(syl, given.level);
      const paper = level && findPaper(level, String(given.paper));
      if (!paper) throw new Error(`no paper ${given.level} ${given.paper} on record`);
      const before = paper.lessons.map((l) => `${l.no}|${l.title}|${l.from}`).join("\n");
      recordLessons(paper, given.lessons, given.last_page, "agent");
      const after = paper.lessons.map((l) => `${l.no}|${l.title}|${l.from}`).join("\n");
      console.log(`${level.level} ${paper.paper} ${paper.title}: ${paper.lessons.length} lessons checked${before === after ? "" : " (corrected)"}`);
      ok++;
    } catch (err) {
      console.log(`${f}: NOT TAKEN: ${err.message}`);
    }
  }
  writeJson(path, syl);
  console.log(`${ok} paper(s) recorded.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (flag("links")) await readLinks();
    else if (flag("lessons")) await findLessons();
    else if (flag("peek")) await peek();
    else if (flag("verify")) await verify();
    else if (flag("move")) moveLesson();
    else if (arg("apply-checks")) applyChecks();
    else if (flag("set")) setLessons();
    else list();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
