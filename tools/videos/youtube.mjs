// YouTube, read the way a visitor's browser reads it: search results, a video's details and its
// captions. Node only: no packages, no API key, nothing to sign in to.
//
//   node tools/videos/youtube.mjs --search "CSEET Bank Reconciliation Statement"     list what a search returns
//   node tools/videos/youtube.mjs --video <link or id> [--out <folder>]              details, and the transcript if --out is given
//
// If transcripts stop arriving one day, YouTube has changed something: the caption route here is the
// one the youtube-transcript-api project uses (its _settings.py names the current client version).

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { arg, clock, flag, seconds } from "./lib.mjs";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const HEAD = { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" };
// The client the captions are asked through. Its caption links need no extra token.
const CAPTION_CLIENT = { clientName: "ANDROID", clientVersion: "20.10.38" };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, init = {}, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      // A time limit on every request: without one, a stalled connection hangs the whole run.
      const res = await fetch(url, { ...init, headers: { ...HEAD, ...(init.headers || {}) }, signal: AbortSignal.timeout(45000) });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      // Read the body here, inside the time limit, and hand back a response that already holds it.
      const body = await res.text();
      return { status: res.status, ok: res.ok, text: async () => body, json: async () => JSON.parse(body) };
    } catch (err) {
      last = err;
      await sleep(1500 * (i + 1));
    }
  }
  throw last;
}

/** The 11-character id in any form of YouTube link (watch, youtu.be, embed, shorts, live), or the id itself. */
export function videoId(link) {
  const s = String(link ?? "").trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname.endsWith("youtu.be")) return /^\/([\w-]{11})/.exec(u.pathname)?.[1] || null;
    const v = u.searchParams.get("v");
    if (v && /^[\w-]{11}$/.test(v)) return v;
    return /\/(?:embed|shorts|live|v)\/([\w-]{11})/.exec(u.pathname)?.[1] || null;
  } catch {
    return null;
  }
}
export const watchUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

/** Cut one balanced {...} out of text, starting at the first "{" after `from`. */
function cutJson(text, from) {
  const start = text.indexOf("{", from);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return text.slice(start, i + 1);
  }
  return null;
}

const decode = (s) => s
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

// --- Search --------------------------------------------------------------------------------

// YouTube's own filter codes for the results page: videos only; videos uploaded in the last year.
const FILTER = { videos: "EgIQAQ%3D%3D", thisYear: "EgQIBRAB" };

/** What YouTube's search page lists for a query: [{id, title, channel, seconds, length, age, views}] (about 20). */
export async function search(query, { thisYear = false } = {}) {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=${thisYear ? FILTER.thisYear : FILTER.videos}&hl=en`;
  const html = await (await get(url)).text();
  const at = html.indexOf("ytInitialData");
  const data = at > -1 ? JSON.parse(cutJson(html, at) || "{}") : {};
  const out = [];
  (function walk(n) {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.videoRenderer?.videoId) {
      const v = n.videoRenderer;
      const length = v.lengthText?.simpleText || "";
      out.push({
        id: v.videoId,
        title: (v.title?.runs || []).map((r) => r.text).join("") || v.title?.simpleText || "",
        channel: (v.ownerText?.runs || v.longBylineText?.runs || [])[0]?.text || "",
        seconds: seconds(length),
        length,
        age: v.publishedTimeText?.simpleText || "",
        views: v.viewCountText?.simpleText || "",
      });
      return;
    }
    for (const k of Object.keys(n)) walk(n[k]);
  })(data);
  const seen = new Set();
  return out.filter((v) => !seen.has(v.id) && seen.add(v.id));
}

// --- One video -----------------------------------------------------------------------------

/** Time marks the uploader typed in the description ("12:30 Causes of difference"). */
function descriptionChapters(description) {
  const out = [];
  for (const line of String(description || "").split("\n")) {
    const m = /^\s*[-•*]?\s*\(?((?:\d{1,2}:)?\d{1,2}:\d{2})\)?\s*[-–—:|]?\s*(.{2,120})$/.exec(line) ||
      /^\s*(.{2,120}?)\s*[-–—:|]\s*\(?((?:\d{1,2}:)?\d{1,2}:\d{2})\)?\s*$/.exec(line);
    if (!m) continue;
    const [at, label] = /^\(?\d/.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]];
    out.push({ at: at.replace(/[()]/g, ""), label: label.trim() });
  }
  return out.length >= 2 ? out : [];
}

/**
 * A video's details and captions.
 * Returns {details, lines}: lines are the captions joined into one line per ~30 seconds, [{t, text}].
 * `language` is the preferred caption language ("hi"); English is the second choice.
 */
export async function video(id, { language = "hi", lineSeconds = 30 } = {}) {
  const html = await (await get(watchUrl(id))).text();
  const at = html.indexOf("ytInitialPlayerResponse");
  const web = at > -1 ? JSON.parse(cutJson(html, at) || "{}") : {};
  const vd = web.videoDetails || {};
  const mf = web.microformat?.playerMicroformatRenderer || {};
  const details = {
    id,
    url: watchUrl(id),
    title: vd.title || null,
    channel: vd.author || null,
    channel_id: vd.channelId || null,
    published: (mf.publishDate || mf.uploadDate || "").slice(0, 10) || null,
    seconds: Number(vd.lengthSeconds || 0),
    length: clock(vd.lengthSeconds),
    views: Number(vd.viewCount || 0),
    was_live_stream: Boolean(vd.isLiveContent),
    unlisted: mf.isUnlisted ?? null,
    playable: web.playabilityStatus?.status || "UNKNOWN",
    playable_reason: web.playabilityStatus?.reason || null,
    plays_on_other_sites: web.playabilityStatus?.playableInEmbed ?? null,
    description: String(vd.shortDescription || "").slice(0, 6000),
    description_chapters: descriptionChapters(vd.shortDescription),
    caption_tracks: [],
    transcript_language: null,
    transcript_auto_generated: null,
    transcript_characters: 0,
    transcript_ends_at: null,
  };

  let tracks = [];
  const key = /"INNERTUBE_API_KEY":\s*"([a-zA-Z0-9_-]+)"/.exec(html)?.[1];
  if (key) {
    try {
      const res = await get(`https://www.youtube.com/youtubei/v1/player?key=${key}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ context: { client: CAPTION_CLIENT }, videoId: id }),
      });
      tracks = (await res.json()).captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    } catch { /* no captions this way */ }
  }
  details.caption_tracks = tracks.map((t) => ({ language: t.languageCode, auto_generated: t.kind === "asr" }));

  const snippets = [];
  if (tracks.length) {
    // Captions typed by the uploader beat YouTube's automatic ones; then the preferred language, then English.
    const rank = (t) => (t.kind === "asr" ? 10 : 0) +
      (t.languageCode.startsWith(language) ? 0 : t.languageCode.startsWith("en") ? 1 : 5);
    const pick = [...tracks].sort((a, b) => rank(a) - rank(b))[0];
    details.transcript_language = pick.languageCode;
    details.transcript_auto_generated = pick.kind === "asr";
    const xml = await (await get(pick.baseUrl.replace("&fmt=srv3", ""))).text();
    for (const m of xml.matchAll(/<text start="([\d.]+)"(?: dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g)) {
      const x = decode(m[3]);
      if (x) snippets.push({ t: Number(m[1]), x });
    }
  }
  const lines = [];
  let cur = null;
  for (const s of snippets) {
    if (!cur || s.t - cur.t >= lineSeconds) {
      cur = { t: s.t, text: "" };
      lines.push(cur);
    }
    cur.text += (cur.text ? " " : "") + s.x;
  }
  details.transcript_characters = lines.reduce((a, l) => a + l.text.length + 11, 0);
  details.transcript_ends_at = snippets.length ? clock(snippets.at(-1).t) : null;
  return { details, lines };
}

/** Split caption lines into text parts of about `partChars` characters: [{file, from, to, text}]. */
export function transcriptParts(lines, partChars = 12000) {
  const parts = [];
  let buf = [], size = 0;
  const flush = () => {
    if (!buf.length) return;
    parts.push({
      file: `transcript-${String(parts.length + 1).padStart(2, "0")}.txt`,
      from: clock(buf[0].t),
      to: clock(buf.at(-1).t),
      text: buf.map((l) => `[${clock(l.t)}] ${l.text}`).join("\n") + "\n",
    });
    buf = [];
    size = 0;
  };
  for (const l of lines) {
    if (size + l.text.length > partChars) flush();
    buf.push(l);
    size += l.text.length + 11;
  }
  flush();
  return parts;
}

/** Write a video's details.json and transcript parts into a folder. Returns the details. */
export async function saveVideo(id, dir, opts = {}) {
  const { details, lines } = await video(id, opts);
  const parts = transcriptParts(lines);
  mkdirSync(dir, { recursive: true });
  details.transcript_parts = parts.map((p) => ({ file: p.file, from: p.from, to: p.to }));
  writeFileSync(join(dir, "details.json"), JSON.stringify(details, null, 2) + "\n", "utf8");
  for (const p of parts) writeFileSync(join(dir, p.file), p.text, "utf8");
  return details;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (arg("search")) {
    const found = await search(arg("search"), { thisYear: flag("this-year") });
    for (const v of found) console.log(`${v.id} | ${v.length.padStart(8)} | ${v.age.padEnd(22)} | ${v.channel.slice(0, 28).padEnd(28)} | ${v.title}`);
    console.log(`${found.length} result(s)`);
  } else if (arg("video")) {
    const id = videoId(arg("video"));
    if (!id) {
      console.error("That is not a YouTube link.");
      process.exit(1);
    }
    const out = arg("out");
    const d = out ? await saveVideo(id, out) : (await video(id)).details;
    console.log(`${d.id} | ${d.length} | ${d.published} | ${d.channel} | ${d.title}`);
    console.log(`playable: ${d.playable}${d.playable_reason ? ` (${d.playable_reason})` : ""} | plays on other sites: ${d.plays_on_other_sites} | live stream: ${d.was_live_stream}`);
    console.log(`transcript: ${d.transcript_language || "none"}${d.transcript_auto_generated ? " (automatic)" : ""}, ${d.transcript_characters} characters, to ${d.transcript_ends_at || "-"}${out ? `, saved in ${out}` : ""}`);
  } else {
    console.error('Use --search "<words>" or --video <link>.');
    process.exit(1);
  }
}
