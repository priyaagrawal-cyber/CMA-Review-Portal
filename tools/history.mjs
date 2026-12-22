// Every version of every question, read from Git: the question as first imported, then each
// commit that changed it. The Module review page shows this as the question's History.
//
//   import { fileHistory } from "./history.mjs";
//   fileHistory(absPathOfChapterFile)  ->  { <question id>: [{ c, t, a, s, q }, ...] }   oldest first
//
// c = commit, t = time (seconds), a = author, s = commit subject, q = the question as it stood.
// A module file's result is kept in var/history/ (not in Git) and reused until a new commit
// touches the file, so only the first build after a change pays for it.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { hash, ROOT } from "./lib.mjs";

const CACHE = join(ROOT, "var", "history");
const git = (args, input) => {
  try {
    const r = spawnSync("git", args, { cwd: ROOT, maxBuffer: 1 << 30, input });
    return r.status === 0 ? r.stdout : null;
  } catch { return null; }
};

// Commits per content file, newest first. Paths are matched without regard to case: on Windows the
// folder on disk can differ in case from the path Git tracks.
let commits = null;
function load() {
  commits = new Map();
  let c = null;
  const out = git(["log", "--format=@%H|%ct|%an|%s", "--name-only", "--", "content/mcq"]);
  for (const line of (out ? out.toString("utf8") : "").split("\n")) {
    if (line.startsWith("@")) { const [h, t, a, ...s] = line.slice(1).split("|"); c = { c: h, t: Number(t), a, s: s.join("|") }; continue; }
    const p = line.trim();
    if (!p || !c) continue;
    const k = p.toLowerCase();
    (commits.get(k) || commits.set(k, []).get(k)).push({ ...c, path: p });
  }
}

// `git cat-file --batch` answers "<sha> blob <bytes>\n<contents>\n" per object, or "<name> missing\n".
function readBlobs(names) {
  const buf = git(["cat-file", "--batch"], names.join("\n") + "\n");
  const out = [];
  if (!buf) return names.map(() => null);
  let pos = 0;
  for (let i = 0; i < names.length; i++) {
    const nl = buf.indexOf(10, pos);
    if (nl < 0) { out.push(null); continue; }
    const head = buf.toString("utf8", pos, nl);
    pos = nl + 1;
    const m = /^\S+ blob (\d+)$/.exec(head);
    if (!m) { out.push(null); continue; }
    const size = Number(m[1]);
    out.push(buf.toString("utf8", pos, pos + size));
    pos += size + 1;
  }
  return out;
}

export function fileHistory(absFile) {
  if (!commits) load();
  const key = relative(ROOT, absFile).split("\\").join("/").toLowerCase();
  const list = commits.get(key);
  if (!list || !list.length) return {};
  const cacheFile = join(CACHE, `${hash(key)}.json`);
  if (existsSync(cacheFile)) {
    try { const c = JSON.parse(readFileSync(cacheFile, "utf8")); if (c.head === list[0].c) return c.byId; } catch { /* rebuild */ }
  }
  const order = list.slice().reverse(); // oldest first
  const blobs = readBlobs(order.map((c) => `${c.c}:${c.path}`));
  const byId = {};
  const last = new Map();
  order.forEach((c, i) => {
    let qs = null;
    try { qs = blobs[i] ? JSON.parse(blobs[i].replace(/^\uFEFF/, "")) : null; } catch { qs = null; }
    if (!Array.isArray(qs)) return;
    for (const q of qs) {
      const s = JSON.stringify(q);
      if (last.get(q.id) === s) continue;
      last.set(q.id, s);
      (byId[q.id] ||= []).push({ c: c.c.slice(0, 7), t: c.t, a: c.a, s: c.s, q });
    }
  });
  // The cache only saves time; a folder that cannot be written must not stop the build.
  try {
    mkdirSync(CACHE, { recursive: true });
    writeFileSync(cacheFile, JSON.stringify({ head: list[0].c, byId }), "utf8");
  } catch { /* build without the cache */ }
  return byId;
}
