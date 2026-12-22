// Find candidate YouTube lectures for each lesson and lay them out for the reviewers.
//
//   node tools/videos/find.mjs --level CSEET [--paper 2] [--lesson 3] [--refresh]
//        searches YouTube for each lesson, applies the preferences (videos/preferences.json), ranks what is
//        left and stages the best (up to max_tried) with their details and transcripts, beside the lesson's
//        ICSI text, in var/videos/ (not in Git). A lesson already staged is left alone unless --refresh.
//   node tools/videos/find.mjs --level CSEET [--paper 2] [--lesson 3] --add <YouTube link>[,<link>...]
//        puts the given link(s) at the top of a lesson's list (use with --paper and --lesson).
//   node tools/videos/find.mjs --next --level CSEET --paper 2 --lesson 3 [--out <file>]
//        the next agents to start for a lesson (check, review more, or rank), each with its exact prompt.
//        Without --lesson or --paper: the same for every lesson that has something to do.
//   node tools/videos/find.mjs --plan --level CSEET [--paper 2] [--lesson 3] [--out <file>]
//        prints, as JSON, what is still to review: the list the review workflow takes.
//   node tools/videos/find.mjs --status [--level CSEET]
//        one line per lesson: candidates staged, reviewed, passed.

import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  arg, flag, findLevel, findPaper, lessonDir, lessonKey, loadSyllabus, preferences, readJson, ROOT, today, WORK, writeJson,
} from "./lib.mjs";
import { lessonText } from "./icsi.mjs";
import { checkPrompt, pickPrompt, reviewPrompt } from "./prompts.mjs";
import { saveVideo, search, video, videoId, transcriptParts } from "./youtube.mjs";

const COURSE = "cs";
const BRIEFS = ["video-review.md", "video-check.md", "video-pick.md"];

// How each level is named in lecture titles, and the names that mean a different course.
const TAGS = {
  CSEET: { query: "CSEET", own: /cseet|cs\s*foundation|cs\s*executive\s*entrance/i },
  Executive: { query: "CS Executive", own: /cs\s*exe(c|cutive)?\b(?!\s*entrance)/i },
  Professional: { query: "CS Professional", own: /cs\s*prof(essional)?\b/i },
};
const OTHER_COURSE = /\bCA\s*(foundation|inter|final)\b|\bCMA\b|\bclass\s*(9|10|11|12)\b|\b(9|10|11|12)th\b|\bcbse\b|\bb\.?\s?com\b|\bbba\b|\bmba\b|\bupsc\b|\bclat\b|\bugc\b|\bnet\b\s*jrf|\bssc\b|\bbank(ing)?\s*exam/i;
const NOT_TEACHING = /\bmcqs?\b|mock\s*test|question\s*paper|test\s*series|strategy|how\s*to\s*(prepare|study|crack|score)|syllabus|result|registration|admit\s*card|exam\s*pattern|paper\s*analysis|\bpyqs?\b|#shorts|top\s*\d+\s*(questions|mcq)|important\s*questions|question\s*bank|\bquiz\b/i;
const STOP = new Set(["the", "and", "for", "of", "to", "in", "on", "with", "its", "their", "an", "a", "i", "ii", "iii", "part", "relating", "related", "elements", "introduction", "basics", "basic", "concept", "concepts"]);

const words = (s) => String(s).toLowerCase().replace(/&/g, " and ").split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
/** Lower case, "&" as "and", punctuation as spaces: for comparing titles. */
const plainTitle = (s) => String(s).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
/**
 * True when a video's title names another lesson of the same paper more plainly than this one
 * ("Business Correspondence | Business Communication" found for the lesson "Communication").
 */
function namesAnotherLesson(title, own, others) {
  const t = plainTitle(title);
  const mine = plainTitle(own);
  return others.some((o) => o.length >= 10 && t.includes(o) && !(t.includes(mine) && mine.length >= o.length));
}
const monthsBetween = (from, to) => (new Date(to) - new Date(from)) / (1000 * 60 * 60 * 24 * 30.4375);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function selected(syllabus) {
  const level = findLevel(syllabus, arg("level"));
  if (!level) throw new Error(`Needs --level: one of ${syllabus.levels.map((l) => l.level).join(", ")}.`);
  const out = [];
  const paperArg = arg("paper");
  const lessonArg = arg("lesson");
  const papers = paperArg ? [findPaper(level, paperArg)] : level.papers.filter((p) => !p.replaced_by);
  if (papers.some((p) => !p)) throw new Error(`No paper "${paperArg}" in ${level.level}.`);
  for (const paper of papers) {
    for (const lesson of paper.lessons) {
      if (lessonArg && String(lesson.no) !== String(lessonArg)) continue;
      out.push({ level, paper, lesson });
    }
  }
  if (!out.length) throw new Error("No lesson matches. Run tools/videos/icsi.mjs --list to see what is on record.");
  return out;
}

// --- Details, kept between runs so a video is fetched once ----------------------------------

const cacheDir = join(WORK, "cache");
async function cachedVideo(id, language) {
  mkdirSync(cacheDir, { recursive: true });
  const file = join(cacheDir, `${id}.json`);
  if (existsSync(file)) return readJson(file);
  const got = await video(id, { language });
  writeJson(file, got);
  await sleep(250); // go gently on YouTube
  return got;
}

// --- Ranking ---------------------------------------------------------------------------------

function seriesPart(title) {
  const m = /\b(?:lec(?:ture)?|part|class|day|session|l)\s*[-#.:]?\s*(\d{1,2})\b/i.exec(title);
  return m ? Number(m[1]) : null;
}

/** A first sort on what the search page shows, to decide whose details are worth fetching. */
function firstScore(v, level, lessonWords, lesson, others) {
  const tag = TAGS[level.level];
  const title = `${v.title}`;
  const hit = lessonWords.filter((w) => title.toLowerCase().includes(w)).length / Math.max(1, lessonWords.length);
  let s = 30 * hit + 10 * (1 - v.bestRank / 20) + 3 * Math.min(3, v.hits - 1);
  if (tag.own.test(title)) s += 30;
  else if (tag.own.test(v.channel)) s += 15;
  else if (OTHER_COURSE.test(title)) s -= 40;
  if (NOT_TEACHING.test(title)) s -= 25;
  if (namesAnotherLesson(title, lesson.title, others)) s -= 20;
  if (/\b(\d+)\s*(years?|yr)\s*ago/i.test(v.age) && Number(/(\d+)/.exec(v.age)[1]) >= 2) s -= 50;
  return s;
}

function judge(d, v, level, lessonWords, prefs, now, lesson, others) {
  const tag = TAGS[level.level];
  const reasons = [];
  const ageMonths = d.published ? monthsBetween(d.published, now) : null;
  const hours = d.seconds / 3600;
  const title = d.title || v.title || "";
  const ownCourse = tag.own.test(title) || tag.own.test(d.channel || "") || tag.own.test((d.description || "").slice(0, 600));
  // Reasons a video is set aside without a review.
  if (d.playable !== "OK") reasons.push(`not playable (${d.playable_reason || d.playable})`);
  if (d.plays_on_other_sites === false) reasons.push("the uploader does not allow it to play on other sites");
  if (!d.transcript_characters) reasons.push("no captions, so it cannot be reviewed");
  if (d.seconds && d.seconds < prefs.min_minutes * 60) reasons.push(`shorter than ${prefs.min_minutes} minutes`);
  if (hours > prefs.max_hours) reasons.push(`longer than ${prefs.max_hours} hours`);
  if (!ownCourse && OTHER_COURSE.test(title)) reasons.push("made for another course");
  if (NOT_TEACHING.test(title)) reasons.push("not a teaching video by its title (questions, strategy or exam news)");
  const withinAge = ageMonths !== null && ageMonths <= prefs.max_age_months;
  const hit = lessonWords.filter((w) => title.toLowerCase().includes(w)).length / Math.max(1, lessonWords.length);
  let score = 30 * hit + 10 * (1 - v.bestRank / 20) + 3 * Math.min(3, v.hits - 1);
  score += ownCourse ? (tag.own.test(title) ? 30 : 18) : 0;
  score += withinAge ? 10 * (1 - ageMonths / prefs.max_age_months) : -50;
  score += (d.transcript_language || "").startsWith(prefs.language) ? 8 : (d.transcript_language || "").startsWith("en") ? 2 : 0;
  score += d.seconds >= 20 * 60 && hours <= 3 ? 6 : 0;
  if (namesAnotherLesson(title, lesson.title, others)) score -= 20;
  if (/marathon/i.test(title)) score -= 8;
  if (/revision/i.test(title)) score -= 4;
  const part = seriesPart(title);
  if (part !== null) score -= part > 1 ? 10 : 2;
  score += Math.min(6, Math.log10((d.views || 0) + 1));
  return {
    reasons,
    withinAge,
    ageMonths: ageMonths === null ? null : Math.round(ageMonths * 10) / 10,
    score: Math.round(score * 10) / 10,
    ownCourse,
  };
}

async function findFor({ level, paper, lesson }, prefs, extra = [], pinned = []) {
  const tag = TAGS[level.level];
  const lessonWords = words(lesson.title);
  // The other lessons' titles, leaving out any that is part of the paper's own name: lecture titles carry
  // the paper's name ("... | Economics & Business Environment"), which must not count as naming that lesson.
  const paperName = plainTitle(paper.title);
  const others = paper.lessons.filter((l) => l.no !== lesson.no).map((l) => plainTitle(l.title)).filter((o) => !paperName.includes(o));
  const queries = [
    [`${tag.query} ${lesson.title}`, false],
    [`${tag.query} ${paper.title} ${lesson.title}`, false],
    [`${tag.query} ${lesson.title} lecture in Hindi`, false],
    [`${tag.query} ${lesson.title}`, true],
  ];
  const pool = new Map();
  for (const [q, thisYear] of queries) {
    let found = [];
    try {
      found = await search(q, { thisYear });
    } catch (err) {
      console.log(`   search failed (${err.message}): ${q}`);
    }
    found.forEach((v, i) => {
      const had = pool.get(v.id);
      if (had) {
        had.hits++;
        had.bestRank = Math.min(had.bestRank, i);
      } else pool.set(v.id, { ...v, hits: 1, bestRank: i });
    });
    await sleep(400);
  }
  for (const id of extra) {
    if (!pool.has(id)) pool.set(id, { id, title: "", channel: "", age: "", hits: 3, bestRank: 0 });
    pool.get(id).given = true;
  }
  // Videos already reviewed keep their place at the top, in the order they had: a new search never drops a review.
  pinned.forEach((id, i) => {
    if (!pool.has(id)) pool.set(id, { id, title: "", channel: "", age: "", hits: 3, bestRank: 0 });
    pool.get(id).pinned = i + 1;
  });

  const shortlist = [...pool.values()]
    .map((v) => ({ v, s: v.given || v.pinned ? 999 : firstScore(v, level, lessonWords, lesson, others) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 26 + pinned.length);
  const now = today();
  const judged = [];
  for (const { v } of shortlist) {
    let got;
    try {
      got = await cachedVideo(v.id, prefs.language);
    } catch (err) {
      judged.push({ v, d: { id: v.id, title: v.title, channel: v.channel }, j: { reasons: [`could not be read (${err.message})`], score: -99 } });
      continue;
    }
    judged.push({ v, d: got.details, lines: got.lines, j: judge(got.details, v, level, lessonWords, prefs, now, lesson, others) });
  }

  // Rank: given links first, then videos already reviewed, then videos inside the age preference by score, then older ones (flagged).
  const usable = judged.filter((x) => !x.j.reasons.length || x.v.given || x.v.pinned);
  usable.sort((a, b) => (b.v.given ? 1 : 0) - (a.v.given ? 1 : 0) || (a.v.pinned || 99) - (b.v.pinned || 99) || (b.j.withinAge ? 1 : 0) - (a.j.withinAge ? 1 : 0) || b.j.score - a.j.score);
  const perChannel = new Map();
  const picked = [];
  const overflow = [];
  for (const x of usable) {
    const n = perChannel.get(x.d.channel) || 0;
    if (x.v.pinned || (picked.length < prefs.max_tried && (n < prefs.max_per_channel || x.v.given))) {
      picked.push(x);
      perChannel.set(x.d.channel, n + 1);
    } else overflow.push(x);
  }
  // Too few teachers to fill the list: take further videos of the same channels.
  for (const x of overflow) {
    if (picked.length >= prefs.max_tried) break;
    picked.push(x);
  }
  const setAside = judged.filter((x) => !picked.includes(x)).map((x) => ({
    id: x.d.id,
    title: x.d.title,
    channel: x.d.channel,
    published: x.d.published || null,
    length: x.d.length || null,
    reason: x.j.reasons.length ? x.j.reasons.join("; ") : "ranked below the ones listed",
  }));
  return { picked, setAside, searched: pool.size, queries: queries.map(([q, y]) => (y ? `${q} (last 12 months)` : q)) };
}

// --- Staging ---------------------------------------------------------------------------------

async function stage(sel, prefs, extra = []) {
  const { level, paper, lesson } = sel;
  const dir = lessonDir(COURSE, level, paper, lesson);
  const file = join(dir, "lesson.json");
  if (existsSync(file) && !flag("refresh") && !extra.length) {
    const had = readJson(file);
    console.log(`${level.level} ${paper.paper}.${lesson.no} ${lesson.title}: already staged (${had.candidates.length} candidates)`);
    return had;
  }
  const before = existsSync(file) ? readJson(file) : null;
  const reviewed = (before?.candidates || []).filter((c) => existsSync(join(dir, "videos", c.dir, "review.json"))).map((c) => c.id);
  const { picked, setAside, searched, queries } = await findFor(sel, prefs, extra, reviewed);
  mkdirSync(join(dir, "videos"), { recursive: true });
  writeFileSync(join(dir, "material.txt"), await lessonText(paper, lesson), "utf8");
  for (const b of BRIEFS) copyFileSync(join(ROOT, "prompts", b), join(dir, b));

  // Keep the folder (and so the review) of a video already staged; drop folders of videos no longer listed.
  const keep = new Map((before?.candidates || []).map((c) => [c.id, c.dir]));
  const candidates = [];
  for (const [i, x] of picked.entries()) {
    const sub = keep.get(x.d.id) || `${String(i + 1).padStart(2, "0")}-${x.d.id}`;
    const vdir = join(dir, "videos", sub);
    mkdirSync(vdir, { recursive: true });
    const parts = transcriptParts(x.lines || []);
    const details = { ...x.d, transcript_parts: parts.map((p) => ({ file: p.file, from: p.from, to: p.to })) };
    writeJson(join(vdir, "details.json"), details);
    for (const p of parts) writeFileSync(join(vdir, p.file), p.text, "utf8");
    candidates.push({
      rank: i + 1,
      id: x.d.id,
      dir: sub,
      url: x.d.url,
      title: x.d.title,
      channel: x.d.channel,
      published: x.d.published,
      age_months: x.j.ageMonths,
      within_age: Boolean(x.j.withinAge),
      length: x.d.length,
      seconds: x.d.seconds,
      views: x.d.views,
      language: x.d.transcript_language,
      plays_on_other_sites: x.d.plays_on_other_sites,
      transcript_parts: parts.length,
      score: x.j.score,
      ...(x.v.given ? { given: true } : {}),
      ...(x.j.reasons.length ? { cautions: x.j.reasons } : {}),
    });
  }
  if (before) {
    const listed = new Set(candidates.map((c) => c.dir));
    for (const d of readdirSync(join(dir, "videos"))) if (!listed.has(d) && !existsSync(join(dir, "videos", d, "review.json"))) rmSync(join(dir, "videos", d), { recursive: true, force: true });
  }
  const out = {
    course: "CS",
    level: level.level,
    paper: paper.paper,
    paper_title: paper.title,
    lesson: { no: lesson.no, title: lesson.title, ...(lesson.part ? { part: lesson.part } : {}), link: lesson.link, pages: `${lesson.from}-${lesson.to}` },
    key: lessonKey(level, paper, lesson),
    staged_on: today(),
    preferences: prefs,
    searches: queries,
    videos_found: searched,
    candidates,
    set_aside: setAside,
  };
  writeJson(file, out);
  const inside = candidates.filter((c) => c.within_age).length;
  console.log(`${level.level} ${paper.paper}.${lesson.no} ${lesson.title}: ${searched} found, ${candidates.length} staged (${inside} within ${prefs.max_age_months} months, ${new Set(candidates.map((c) => c.channel)).size} channels), ${setAside.length} set aside`);
  return out;
}

// --- What is done, what is left --------------------------------------------------------------

export function lessonState(sel) {
  const dir = lessonDir(COURSE, sel.level, sel.paper, sel.lesson);
  const file = join(dir, "lesson.json");
  if (!existsSync(file)) return null;
  const staged = readJson(file);
  const prefs = staged.preferences;
  const videos = staged.candidates.map((c) => {
    const vdir = join(dir, "videos", c.dir);
    const review = existsSync(join(vdir, "review.json")) ? safe(join(vdir, "review.json")) : null;
    const check = existsSync(join(vdir, "check.json")) ? safe(join(vdir, "check.json")) : null;
    const verdict = check?.verdict || review?.verdict || null;
    return { ...c, folder: vdir.replace(/\\/g, "/"), reviewed: Boolean(review), checked: Boolean(check), verdict, passed: verdict === "suitable" || verdict === "suitable with gaps" };
  });
  const passed = videos.filter((v) => v.passed).length;
  const tried = videos.filter((v) => v.reviewed).length;
  const pick = existsSync(join(dir, "pick.json"));
  const enough = passed >= prefs.pass_target || tried >= Math.min(prefs.max_tried, videos.length);
  return { dir: dir.replace(/\\/g, "/"), staged, videos, passed, tried, pick, enough, done: enough && videos.every((v) => !v.reviewed || v.checked) && (pick || tried < 2) };
}
const safe = (p) => {
  try { return readJson(p); } catch { return null; }
};

const TOOL = join(ROOT, "tools", "videos", "check-output.mjs").replace(/\\/g, "/");

/** What is still to do, as the review workflow takes it (tools/videos/review-workflow.js). Kept small. */
function plan(sels) {
  // Kept to words and digits that are safe to copy: no video ids. A lesson is one string, a character
  // per staged video in the order to try them: 0 not reviewed, r reviewed but not checked, p passed, f failed.
  const papers = [];
  let root = "";
  for (const sel of sels) {
    const st = lessonState(sel);
    if (!st || st.done) continue;
    const max = Math.min(st.staged.preferences.max_tried, st.videos.length);
    const state = st.videos.slice(0, max).map((v) => (!v.reviewed ? "0" : !v.checked ? "r" : v.passed ? "p" : "f")).join("");
    const parts = st.dir.split("/");
    const slug = parts.at(-2);
    root = parts.slice(0, -2).join("/");
    let paper = papers.find((p) => p.slug === slug);
    if (!paper) papers.push(paper = { label: `${sel.level.level} ${sel.paper.paper}`, slug, lessons: {} });
    paper.lessons[sel.lesson.no] = state;
  }
  return { tool: TOOL, root, target: preferences().pass_target, papers };
}

/**
 * The next agents to start for one lesson, with the exact prompt for each: first check what is
 * reviewed, then review more until enough pass, then rank. Run it again after they finish.
 */
function next(sel) {
  const st = lessonState(sel);
  const label = `${sel.level.level} ${sel.paper.paper}.${sel.lesson.no} ${sel.lesson.title}`;
  if (!st) return { lesson: label, step: "not staged", agents: [] };
  const prefs = st.staged.preferences;
  const unchecked = st.videos.filter((v) => v.reviewed && !v.checked);
  if (unchecked.length) return { lesson: label, step: "check", agents: unchecked.map((v) => ({ label: `check ${v.dir}`, prompt: checkPrompt(st.dir, v.dir, TOOL) })) };
  const max = Math.min(prefs.max_tried, st.videos.length);
  if (st.passed < prefs.pass_target && st.tried < max) {
    const want = Math.min(prefs.pass_target - st.passed, max - st.tried);
    const todo = st.videos.filter((v) => !v.reviewed).slice(0, want);
    return { lesson: label, step: "review", passed: st.passed, tried: st.tried, agents: todo.map((v) => ({ label: `review ${v.dir}`, prompt: reviewPrompt(st.dir, v.dir, TOOL) })) };
  }
  if (!st.pick && st.tried >= 2) return { lesson: label, step: "rank", passed: st.passed, tried: st.tried, agents: [{ label: "rank the lesson", prompt: pickPrompt(st.dir, TOOL) }] };
  return { lesson: label, step: "done", passed: st.passed, tried: st.tried, agents: [] };
}

function status(sels) {
  let staged = 0, done = 0, passed5 = 0;
  for (const sel of sels) {
    const st = lessonState(sel);
    const name = `${sel.level.level} ${sel.paper.paper}.${String(sel.lesson.no).padEnd(2)} ${sel.lesson.title}`.slice(0, 78).padEnd(78);
    if (!st) { console.log(`${name}  not staged`); continue; }
    staged++;
    if (st.done) done++;
    if (st.passed >= st.staged.preferences.pass_target) passed5++;
    console.log(`${name}  ${String(st.videos.length).padStart(2)} staged, ${String(st.tried).padStart(2)} reviewed, ${st.passed} passed${st.pick ? ", ranked" : ""}${st.done ? "" : "  <- to do"}`);
  }
  console.log(`\n${sels.length} lesson(s): ${staged} staged, ${done} finished, ${passed5} with ${preferences().pass_target} or more passed.`);
}

// --- Run -------------------------------------------------------------------------------------

try {
  const syllabus = loadSyllabus(COURSE);
  const prefs = preferences();
  if (flag("status")) {
    const levels = arg("level") ? [findLevel(syllabus, arg("level"))] : syllabus.levels;
    const all = [];
    for (const level of levels) for (const paper of level.papers.filter((p) => !p.replaced_by)) for (const lesson of paper.lessons) all.push({ level, paper, lesson });
    status(all);
  } else if (flag("plan")) {
    const p = plan(selected(syllabus));
    const out = arg("out");
    if (out) {
      writeJson(out, p);
      console.log(`${p.papers.reduce((a, x) => a + Object.keys(x.lessons).length, 0)} lesson(s) to do -> ${out}`);
    } else console.log(JSON.stringify(p));
  } else if (flag("next")) {
    const sels = selected(syllabus);
    const steps = sels.map(next).filter((n) => n.agents.length || sels.length === 1);
    const out = arg("out");
    if (out) {
      writeJson(out, steps);
      for (const n of steps) console.log(`${n.lesson}: ${n.step}${n.agents.length ? `, ${n.agents.length} agent(s) to start` : ""}`);
      console.log(`Prompts written to ${out}`);
    } else console.log(JSON.stringify(steps, null, 1));
  } else if (arg("add")) {
    const sels = selected(syllabus);
    if (sels.length !== 1) throw new Error("--add needs one lesson: give --paper and --lesson.");
    const ids = arg("add").split(",").map((l) => videoId(l));
    if (ids.some((i) => !i)) throw new Error("One of the links is not a YouTube link.");
    const dir = lessonDir(COURSE, sels[0].level, sels[0].paper, sels[0].lesson);
    const had = existsSync(join(dir, "lesson.json")) ? readJson(join(dir, "lesson.json")).candidates.filter((c) => c.given).map((c) => c.id) : [];
    await stage(sels[0], prefs, [...new Set([...ids, ...had])]);
  } else {
    for (const sel of selected(syllabus)) await stage(sel, prefs);
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
