// Build the Excel sheet the team works in: every lesson with its ICSI link, the YouTube lectures
// found for it, and the reviewers' remarks beside each link. The team fills two columns, Decision
// and Your note; they are read back from the existing sheet before it is rebuilt, so nothing typed
// there is lost.
//
//   node tools/videos/sheet.mjs                                 rebuild videos/CS videos.xlsx
//   node tools/videos/sheet.mjs --decisions-from "<file.xlsx>"  also take Decision / Your note from another copy
//                                                               (for example one downloaded from Google Sheets)
//
// The sheet is made from videos/cs/syllabus.json and videos/cs/reviews/: never edit it to change a
// remark; change the record (or re-run the review) and rebuild.

import { existsSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { arg, loadReviews, loadSyllabus, preferences, reviewsPath, today, VIDEOS, writeJson } from "./lib.mjs";

const COURSE = "cs";
const OUT = arg("out", join(VIDEOS, "CS videos.xlsx"));
const FONT = { name: "Arial", size: 10 };
const LINK = { ...FONT, color: { argb: "FF0563C1" }, underline: true };
const HEAD_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3864" } };
const FILL = {
  Suitable: "FFE2EFDA",
  "Suitable with gaps": "FFFFF2CC",
  "Not suitable": "FFF8CBAD",
  fill_in: "FFFFFFE0",
};
const VERDICT = { suitable: "Suitable", "suitable with gaps": "Suitable with gaps", "not suitable": "Not suitable" };
const DECISIONS = ["Accept", "Reject", "Hold"];

const bullets = (list) => (list || []).filter(Boolean).map((s) => `• ${s}`).join("\n");
const solid = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb } });

// --- Decisions typed into the sheet --------------------------------------------------------------

async function readDecisions(file, syllabus) {
  if (!existsSync(file)) return 0;
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.readFile(file);
  } catch (err) {
    console.log(`Could not read ${file} (${err.message}); decisions in it were not taken.`);
    return 0;
  }
  const found = new Map();
  for (const ws of wb.worksheets) {
    const head = {};
    ws.getRow(1).eachCell((c, col) => { head[String(c.text).trim()] = col; });
    if (!head.Ref || !head.Decision) continue;
    for (let r = 2; r <= ws.rowCount; r++) {
      const ref = String(ws.getRow(r).getCell(head.Ref).text || "").trim();
      const decision = String(ws.getRow(r).getCell(head.Decision).text || "").trim();
      const note = head["Your note"] ? String(ws.getRow(r).getCell(head["Your note"]).text || "").trim() : "";
      if (ref.split("|").length === 4 && (decision || note)) found.set(ref, { decision, note });
    }
  }
  let changed = 0;
  for (const level of syllabus.levels) {
    for (const paper of level.papers.filter((p) => !p.replaced_by)) {
      const path = reviewsPath(COURSE, level, paper);
      if (!existsSync(path)) continue;
      const reviews = loadReviews(COURSE, level, paper);
      let touched = false;
      for (const [no, lesson] of Object.entries(reviews.lessons)) {
        for (const v of lesson.videos) {
          const got = found.get(`${level.level}|${paper.paper}|${no}|${v.id}`);
          if (!got) continue;
          const had = lesson.decisions?.[v.id];
          if (had && had.decision === got.decision && had.note === got.note) continue;
          lesson.decisions = lesson.decisions || {};
          lesson.decisions[v.id] = { decision: got.decision, note: got.note, read_on: today() };
          touched = true;
          changed++;
        }
      }
      if (touched) writeJson(path, reviews);
    }
  }
  return changed;
}

// --- The sheet ---------------------------------------------------------------------------------

const COLUMNS = [
  ["Paper", 24], ["Lesson", 30], ["ICSI material", 18], ["Video", 44], ["Remarks", 70], ["Verdict", 14],
  ["Rank in lesson", 9], ["Channel", 20], ["Uploaded", 12], ["Age (months)", 8], ["Length", 9], ["Language", 12],
  ["What is missing", 50], ["Points to check", 50], ["Kind of lecture", 18], ["Pace", 30],
  ["Concepts and where they start", 50], ["Time not teaching", 24], ["Outside the preferences", 26],
  ["Decision", 11], ["Your note", 30], ["Ref", 10],
];
const COL = Object.fromEntries(COLUMNS.map(([name], i) => [name, i + 1]));

function styleHeader(ws, n) {
  const row = ws.getRow(1);
  row.height = 30;
  for (let c = 1; c <= n; c++) {
    const cell = row.getCell(c);
    cell.font = { ...FONT, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = HEAD_FILL;
    cell.alignment = { vertical: "middle", wrapText: true };
  }
}

function language(v) {
  if (v.review?.language) return v.review.language;
  return v.language?.startsWith("hi") ? "Hindi (captions)" : v.language?.startsWith("en") ? "English (captions)" : v.language || "";
}

function outside(v, prefs) {
  const out = [];
  if (v.age_months !== null && v.age_months !== undefined && !v.within_age) out.push(`Older than ${prefs.max_age_months} months`);
  if (v.language && !v.language.startsWith(prefs.language)) out.push("Captions are not in the preferred language");
  if (v.review?.pace === "slow") out.push(`Slower than ${prefs.concept_minutes.join(" to ")} minutes a concept`);
  for (const c of v.cautions || []) out.push(c[0].toUpperCase() + c.slice(1));
  return out.join("\n");
}

function concepts(v) {
  const list = v.review?.concepts || [];
  const taught = list.filter((c) => c.status !== "not covered").map((c) => `${c.at} ${c.concept}${c.status === "partly covered" ? " (partly)" : ""}${c.minutes ? `, ${c.minutes} min` : ""}`);
  const not = list.filter((c) => c.status === "not covered").map((c) => c.concept);
  return [...taught, ...(not.length ? [`Not covered: ${not.join("; ")}`] : [])].join("\n");
}

function levelSheet(wb, level, prefs, counts) {
  const ws = wb.addWorksheet(level.level, { views: [{ state: "frozen", xSplit: 2, ySplit: 1 }] });
  ws.columns = COLUMNS.map(([header, width]) => ({ header, width }));
  styleHeader(ws, COLUMNS.length);
  ws.getColumn(COL.Ref).hidden = true;
  let r = 1;
  const put = (values, { verdict, links = {} } = {}) => {
    const row = ws.getRow(++r);
    for (const [name, value] of Object.entries(values)) {
      const cell = row.getCell(COL[name]);
      cell.value = links[name] ? { text: String(value), hyperlink: links[name] } : value;
      cell.font = links[name] ? LINK : FONT;
      cell.alignment = { vertical: "top", wrapText: true };
    }
    for (let c = 1; c <= COLUMNS.length; c++) {
      const cell = row.getCell(c);
      if (!cell.font) cell.font = FONT;
      if (!cell.alignment) cell.alignment = { vertical: "top", wrapText: true };
    }
    if (verdict && FILL[verdict]) row.getCell(COL.Verdict).fill = solid(FILL[verdict]);
    row.getCell(COL.Uploaded).numFmt = "dd-mmm-yyyy";
    for (const name of ["Decision", "Your note"]) row.getCell(COL[name]).fill = solid(FILL.fill_in);
    row.getCell(COL.Decision).dataValidation = { type: "list", allowBlank: true, formulae: [`"${DECISIONS.join(",")}"`], showErrorMessage: true, errorTitle: "Decision", error: `Choose ${DECISIONS.join(", ")} or leave it empty.` };
    row.commit?.();
  };

  for (const paper of level.papers.filter((p) => !p.replaced_by)) {
    const reviews = loadReviews(COURSE, level, paper);
    const paperName = `Paper ${paper.paper}: ${paper.title}`;
    counts.papers++;
    for (const lesson of paper.lessons) {
      counts.lessons++;
      const lessonName = `${lesson.no}. ${lesson.title}`;
      const icsi = `ICSI lesson, p. ${lesson.from}-${lesson.to}`;
      const rec = reviews.lessons[lesson.no];
      const base = { Paper: paperName, Lesson: lessonName, "ICSI material": icsi };
      if (!rec || !rec.videos.length) {
        put({ ...base, Video: rec ? "No video found inside the preferences" : "Videos not searched yet", Verdict: "" }, { links: { "ICSI material": lesson.link } });
        continue;
      }
      counts.withVideos++;
      const rank = new Map((rec.pick?.ranking || []).map((x) => [x.video_id, x.rank]));
      const order = [...rec.videos].sort((a, b) =>
        (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99) || (b.final ? 1 : 0) - (a.final ? 1 : 0) || a.found_rank - b.found_rank);
      for (const v of order) {
        counts.listed++;
        const verdict = v.final ? VERDICT[v.final.verdict] : "Not reviewed yet";
        if (v.final) counts.reviewed++;
        if (v.final?.passed) counts.passed++;
        const d = rec.decisions?.[v.id] || {};
        const best = rec.pick?.best_video_id === v.id;
        put({
          ...base,
          Video: v.title || v.url,
          Remarks: v.final ? v.final.remark : "",
          Verdict: verdict,
          "Rank in lesson": rank.has(v.id) ? (best ? `${rank.get(v.id)} (best)` : rank.get(v.id)) : "",
          Channel: v.channel || "",
          Uploaded: v.published ? new Date(`${v.published}T00:00:00Z`) : "",
          "Age (months)": v.age_months ?? "",
          Length: v.length || "",
          Language: language(v),
          "What is missing": v.final ? bullets(v.final.missing) : "",
          "Points to check": v.final ? bullets(v.final.points_to_check.map((p) => `${p.at} ${p.said} -> ${p.concern}`)) : "",
          "Kind of lecture": v.review ? [v.review.lecture_type[0].toUpperCase() + v.review.lecture_type.slice(1), v.review.series_note].filter(Boolean).join("\n") : "",
          Pace: v.review ? `${v.review.pace[0].toUpperCase()}${v.review.pace.slice(1)}. ${v.review.pace_note}` : "",
          "Concepts and where they start": concepts(v),
          "Time not teaching": v.review ? `${v.review.not_teaching_percent}%${v.review.not_teaching_note ? `. ${v.review.not_teaching_note}` : ""}` : "",
          "Outside the preferences": outside(v, prefs),
          Decision: d.decision || "",
          "Your note": d.note || "",
          Ref: `${level.level}|${paper.paper}|${lesson.no}|${v.id}`,
        }, { verdict, links: { "ICSI material": lesson.link, Video: v.url } });
      }
    }
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, r), column: COLUMNS.length - 1 } };
  return ws;
}

function lessonsSheet(wb, syllabus) {
  const cols = [
    ["Level", 12], ["Paper", 26], ["No.", 5], ["Lesson", 44], ["Part", 24], ["ICSI material", 20], ["Pages", 7],
    ["Videos listed", 8], ["Reviewed", 9], ["Passed", 8], ["Best video", 44], ["Does it cover the whole lesson?", 20],
    ["Not covered by any video", 50], ["Advice for the lesson", 70],
  ];
  const ws = wb.addWorksheet("Lessons", { views: [{ state: "frozen", xSplit: 4, ySplit: 1 }] });
  ws.columns = cols.map(([header, width]) => ({ header, width }));
  styleHeader(ws, cols.length);
  let r = 1;
  for (const level of syllabus.levels) {
    for (const paper of level.papers.filter((p) => !p.replaced_by)) {
      const reviews = loadReviews(COURSE, level, paper);
      for (const lesson of paper.lessons) {
        const rec = reviews.lessons[lesson.no];
        const best = rec?.pick ? rec.videos.find((v) => v.id === rec.pick.best_video_id) : null;
        const row = ws.getRow(++r);
        const values = [
          level.level, `Paper ${paper.paper}: ${paper.title}`, lesson.no, lesson.title, lesson.part || "",
          { text: `Open the lesson (p. ${lesson.from})`, hyperlink: lesson.link }, lesson.to - lesson.from + 1,
          rec ? rec.videos.length : "", rec ? rec.videos.filter((v) => v.final).length : "", rec ? rec.videos.filter((v) => v.final?.passed).length : "",
          best ? { text: best.title, hyperlink: best.url } : "", rec?.pick?.covers_whole_lesson || "",
          rec?.pick ? bullets(rec.pick.not_covered_by_any) : "", rec?.pick?.lesson_remark || "",
        ];
        values.forEach((v, i) => {
          const cell = row.getCell(i + 1);
          cell.value = v;
          cell.font = v && typeof v === "object" && v.hyperlink ? LINK : FONT;
          cell.alignment = { vertical: "top", wrapText: true };
        });
      }
    }
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: r, column: cols.length } };
}

function setAsideSheet(wb, syllabus) {
  const cols = [["Level", 12], ["Paper", 26], ["Lesson", 34], ["Video", 50], ["Channel", 22], ["Uploaded", 12], ["Length", 9], ["Why it was set aside", 50]];
  const ws = wb.addWorksheet("Set aside", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = cols.map(([header, width]) => ({ header, width }));
  styleHeader(ws, cols.length);
  let r = 1;
  for (const level of syllabus.levels) {
    for (const paper of level.papers.filter((p) => !p.replaced_by)) {
      const reviews = loadReviews(COURSE, level, paper);
      for (const lesson of paper.lessons) {
        for (const s of reviews.lessons[lesson.no]?.set_aside || []) {
          const row = ws.getRow(++r);
          const values = [level.level, `Paper ${paper.paper}: ${paper.title}`, `${lesson.no}. ${lesson.title}`,
            { text: s.title || s.id, hyperlink: `https://www.youtube.com/watch?v=${s.id}` }, s.channel || "",
            s.published ? new Date(`${s.published}T00:00:00Z`) : "", s.length || "", s.reason[0].toUpperCase() + s.reason.slice(1)];
          values.forEach((v, i) => {
            const cell = row.getCell(i + 1);
            cell.value = v;
            cell.font = v && typeof v === "object" && v.hyperlink ? LINK : FONT;
            cell.alignment = { vertical: "top", wrapText: true };
          });
          row.getCell(6).numFmt = "dd-mmm-yyyy";
        }
      }
    }
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, r), column: cols.length } };
}

function readMe(ws, syllabus, prefs, counts) {
  ws.getColumn(1).width = 30;
  ws.getColumn(2).width = 110;
  let r = 0;
  const line = (a, b = "", opts = {}) => {
    const row = ws.getRow(++r);
    row.getCell(1).value = a;
    row.getCell(2).value = opts.link ? { text: b, hyperlink: opts.link } : b;
    row.getCell(1).font = { ...FONT, bold: Boolean(opts.bold || !b), size: opts.title ? 14 : 10 };
    row.getCell(2).font = opts.link ? LINK : FONT;
    row.getCell(1).alignment = { vertical: "top", wrapText: true };
    row.getCell(2).alignment = { vertical: "top", wrapText: true };
  };
  line("CS lecture videos, lesson by lesson", "", { title: true });
  line("Built on", `${today()}, by tools/videos/sheet.mjs. Rebuilt from the record each time; see "What you fill in" below.`);
  line("");
  line("What this is", "Every lesson of ICSI's study material with a link to it, the YouTube lectures found for it, and a reviewer's remarks beside each link. The remarks come from reading the whole of each video's captions against the ICSI lesson; a second reviewer then checks them.");
  line("The tabs", "Lessons: one row per lesson, with the ICSI link and the advice for the lesson.\nCSEET, Executive, Professional: one row per video. The remarks are in the column to the right of the video link.\nSet aside: videos that were found but not listed, with the reason.");
  line("");
  line("What you fill in", "");
  line("Decision", `In the CSEET, Executive and Professional tabs (pale yellow column): ${DECISIONS.join(", ")}.`);
  line("Your note", "Anything you want kept with the decision (pale yellow column).");
  line("Example", "Decision: Accept    Your note: Show together with Part 2 of the same series.");
  line("Everything else", "Is written by the tool and is replaced when the sheet is rebuilt. Sort and filter freely. Your Decision and Your note are read back first and kept.");
  line("");
  line("How to read a remark", "");
  line("Suitable", "Teaches this lesson for this course, covers all or nearly all of it, and nothing was found that conflicts with the ICSI material.");
  line("Suitable with gaps", "Right lesson and course, but a named part is absent or it needs another video (for example the other parts of its series).");
  line("Not suitable", "Wrong course or lesson, only a small piece of the lesson, mostly not teaching, out of date, or it teaches something wrong.");
  line("Not reviewed yet", "Found and listed, but no reviewer has read it yet.");
  line("Limits", "The reviewer reads YouTube's captions (mostly automatic Hindi captions) and cannot see the board or screen. A remark is advice; the decision is yours. A point to check is something to verify by watching that minute, not a proven error.");
  line("");
  line("The preferences applied", "");
  line("Age", `Uploaded within the last ${prefs.max_age_months} months. An older video is listed only when a lesson has too few, and says so.`);
  line("Language", prefs.language_note);
  line("Length", `${prefs.concept_minutes_note} ${prefs.length_note}`);
  line("How many", prefs.pass_note);
  line("Teachers", `At most ${prefs.max_per_channel} videos from one channel per lesson, where there are enough teachers.`);
  line("");
  line("Where things stand", "");
  for (const level of syllabus.levels) {
    const c = counts[level.level];
    line(level.level, `${c.papers} papers, ${c.lessons} lessons. Videos found for ${c.withVideos} lessons: ${c.listed} listed, ${c.reviewed} reviewed, ${c.passed} passed.`);
  }
  line("");
  line("ICSI's study material", `Links read from ICSI's website on ${syllabus.links_read_on}. One PDF per paper; a lesson's link opens the PDF at the lesson's first page.`);
  for (const level of syllabus.levels) line(level.level, level.page, { link: level.page });
}

// --- Run -----------------------------------------------------------------------------------------

try {
  const syllabus = loadSyllabus(COURSE);
  const prefs = preferences();
  let taken = await readDecisions(OUT, syllabus);
  if (arg("decisions-from")) taken += await readDecisions(arg("decisions-from"), syllabus);

  const wb = new ExcelJS.Workbook();
  wb.creator = "tools/videos/sheet.mjs";
  wb.created = new Date();
  const first = wb.addWorksheet("Read me");
  lessonsSheet(wb, syllabus);
  const counts = {};
  for (const level of syllabus.levels) {
    counts[level.level] = { papers: 0, lessons: 0, withVideos: 0, listed: 0, reviewed: 0, passed: 0 };
    levelSheet(wb, level, prefs, counts[level.level]);
  }
  setAsideSheet(wb, syllabus);
  readMe(first, syllabus, prefs, counts);
  try {
    await wb.xlsx.writeFile(OUT);
  } catch (err) {
    if (["EBUSY", "EPERM", "EACCES"].includes(err.code)) throw new Error(`"${OUT}" is open in Excel. Close it and run this again.`);
    throw err;
  }
  console.log(`Wrote ${OUT}`);
  for (const level of syllabus.levels) {
    const c = counts[level.level];
    console.log(`  ${level.level}: ${c.lessons} lessons, videos for ${c.withVideos}; ${c.listed} listed, ${c.reviewed} reviewed, ${c.passed} passed`);
  }
  if (taken) console.log(`  ${taken} decision(s) or note(s) read from the sheet and kept.`);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
