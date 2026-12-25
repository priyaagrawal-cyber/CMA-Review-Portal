// Bring the CA review portal's code into this CMA repository, with its wording changed for CMA.
//
//   node port/port-from-ca.mjs --from "<CA Review folder>"            port the code as it stands at HEAD there
//   node port/port-from-ca.mjs --from "<CA Review folder>" --dry      show what would change, write nothing
//   node port/port-from-ca.mjs --from "<CA Review folder>" --review   also list every wording change made inside
//                                                                     page scripts, for a person to read once
//
// Only code is read from the CA repository (port/rules.mjs lists the paths). It is read from Git
// there (the last commit), never written to. Questions, rounds, rulings, criteria and study-material
// lists are this repository's own and are never touched.
//
// The wording rules:
//   ICAI -> ICMAI, CA -> CMA                  wherever the words are text (not program names)
//   Chapter -> Module, chapter -> module      in text people read: page text, messages, briefs.
//                                             The programs keep the name "chapter" inside (file names,
//                                             --chapter, the "chapter" field), so nothing else changes.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as acorn from "acorn";
import { EDITS, OWN, PATHS, PHRASES, SKIP } from "./rules.mjs";

const HERE = join(dirname(fileURLToPath(import.meta.url)), "..");
const argOf = (n) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : null; };
const FROM = argOf("from");
const REF = argOf("ref") || "HEAD";
const DRY = process.argv.includes("--dry");
const REVIEW = process.argv.includes("--review");
if (!FROM || !existsSync(join(FROM, ".git"))) { console.error('Give the CA review folder: --from "<CA Review folder>"'); process.exit(1); }

const git = (...a) => execFileSync("git", ["-C", FROM, ...a], { encoding: "buffer", maxBuffer: 1 << 28 });
const commit = git("rev-parse", REF).toString().trim();
const files = git("ls-tree", "-r", "--name-only", "-z", REF, "--", ...PATHS).toString().split("\0").filter(Boolean)
  .filter((f) => !SKIP.some((s) => (s instanceof RegExp ? s.test(f) : s === f)) && !OWN.some((re) => re.test(f)));

// ---- the wording rules -----------------------------------------------------------------------
const ws = (c) => c !== null && /\s/.test(c);
const WEAK = (c) => c === null || c === '"' || c === "'" || c === "`";

/** Is the word at t[i..j) the everyday word "chapter", not a program name? */
function isProse(t, i, j) {
  const p = i > 0 ? t[i - 1] : null;
  const n = j < t.length ? t[j] : null;
  const n2 = j + 1 < t.length ? t[j + 1] : null;
  const n3 = j + 2 < t.length ? t[j + 2] : null;
  const possessive = (n === "'" || n === "’") && n2 === "s" && !/[A-Za-z0-9_]/.test(n3 ?? " ");
  const leftStrong = ws(p) || p === ">" || p === "“" || p === "‘" || p === "—" || p === "–";
  let rightStrong = ws(n) || n === "<" || n === "?" || n === "!" || n === "…" || n === "—" || n === "–" || n === "”" || possessive;
  if (n === "." && (n2 === null || ws(n2) || '<"\'`)\\'.includes(n2))) rightStrong = true;
  if (n === ":" && (n2 === null || ws(n2) || n2 === "<")) rightStrong = true;
  if (n === "\\" && (n2 === "n" || n2 === "\\")) rightStrong = true;        // the word ends a line, or an escaped sign follows ("chapter\\u2026")
  if (n === "\\" && n2 === "'" && n3 === "s") rightStrong = true;            // 'this chapter\'s ...'
  if (n === "(" && n2 === "s" && n3 === ")") rightStrong = true;             // "chapter(s)"
  if (leftStrong && rightStrong) return true;
  if (leftStrong && (n === "," || n === ";" || n === ")" || WEAK(n))) return true;       // "... this chapter," / "... this chapter"
  if ((p === "(" || WEAK(p)) && (ws(n) || possessive)) return true;                          // "chapter by chapter", "(chapter 3)"
  return false;
}

/** Apply the wording rules to one piece of text. `note` collects the lower-case swaps for --review. */
function reword(t, note) {
  for (const [a, b] of PHRASES) t = t.split(a).join(b);
  t = t.replace(/\bICAI\b/g, "ICMAI").replace(/icai(?!\.org)/g, "icmai").replace(/\bCA\b/g, "CMA");
  t = t.replace(/\bChapter(s?)\b/g, (m, s, i) => {
    const p = i > 0 ? t[i - 1] : null, n = i + m.length < t.length ? t[i + m.length] : null;
    if (p === "." || p === "_" || p === "$" || n === "=" || n === "(" || n === "[" || n === "_") return m;
    return `Module${s}`;
  });
  t = t.replace(/\bchapter(s?)\b/g, (m, s, i) => {
    if (!isProse(t, i, i + m.length)) return m;
    if (note) note(t, i, m.length);
    return `module${s}`;
  });
  return t;
}

/** The pieces of a program that are text: quoted texts, the text of `...` templates, and comments. */
function textPieces(src, file) {
  const pieces = [];
  const comments = [];
  let tokens;
  try { tokens = [...acorn.tokenizer(src, { ecmaVersion: "latest", sourceType: "module", allowHashBang: true, onComment: comments })]; }
  catch (err) { throw new Error(`${file}: cannot be read as a program (${err.message})`); }
  for (const c of comments) pieces.push([c.start, c.end, "comment"]);
  for (const t of tokens) {
    if (t.type.label === "string") pieces.push([t.start + 1, t.end - 1, "string"]);
    else if (t.type.label === "template") pieces.push([t.start, t.end, "template"]);
  }
  return pieces.sort((a, b) => a[0] - b[0]);
}

const looksLikeScript = (s) => /function\s*\(|=>|document\.|\bvar\s|\breturn\b|addEventListener|\.forEach\(|\bconst\s|\blet\s/.test(s);

function rewordProgram(src, file, review) {
  let out = "", at = 0;
  for (const [a, b, kind] of textPieces(src, file)) {
    const piece = src.slice(a, b);
    const note = review && kind !== "comment" && looksLikeScript(piece)
      ? (t, i, len) => review.push(`${file}: …${t.slice(Math.max(0, i - 70), i).replace(/\n/g, "⏎")}【${t.slice(i, i + len)}】${t.slice(i + len, i + len + 50).replace(/\n/g, "⏎")}…`)
      : null;
    // The bare word as a counting noun is page text too: noun: "chapters" ("12 of 46 chapters"), plural(n, "chapter").
    const before = src.slice(Math.max(0, a - 40), a - 1);
    const counted = kind === "string" && /^chapters?$/.test(piece) && (/\bnoun:\s*$/.test(before) || /\bplural\([^()]*,\s*$/.test(before));
    out += src.slice(at, a) + (counted ? piece.replace("chapter", "module") : reword(piece, note));
    at = b;
  }
  return out + src.slice(at);
}

// ---- port each file -----------------------------------------------------------------------------
const isProgram = (f) => /\.(mjs|js)$/.test(f);
const isText = (f) => /\.(mjs|js|md|json|html|sh|ps1|yml|yaml|css|txt)$/.test(f) || /(^|\/)(Dockerfile|\.[a-z]+ignore|\.gitattributes)$/.test(f);
const problems = [];
const review = REVIEW ? [] : null;
const result = new Map();
const usedEdits = new Set();

for (const f of files) {
  const buf = git("show", `${REF}:${f}`);
  if (!isText(f)) { result.set(f, buf); continue; }
  let text = buf.toString("utf8");
  for (const [k, [oldText, newText]] of (EDITS[f] || []).entries()) {
    const found = oldText instanceof RegExp ? (text.match(new RegExp(oldText.source, oldText.flags.replace("g", "") + "g")) || []).length : text.split(oldText).length - 1;
    if (found !== 1) { problems.push(`${f}: edit ${k + 1} was found ${found} times in the CA file, not once. Look at it again in port/rules.mjs: ${String(oldText).slice(0, 90).replace(/\n/g, "⏎")}`); continue; }
    text = oldText instanceof RegExp ? text.replace(oldText, () => newText) : text.replace(oldText, () => newText);
  }
  usedEdits.add(f);
  // .gitignore, Dockerfile and the like carry no wording; package.json has only its own edits.
  if (isProgram(f)) text = rewordProgram(text, f, review);
  else if (/\.(md|html|sh|ps1|yml|yaml|txt)$/.test(f) || f.startsWith("schema/")) text = reword(text, null);
  text = text.split("\u0001").join("");
  if (isProgram(f)) { try { acorn.parse(text, { ecmaVersion: "latest", sourceType: "module", allowHashBang: true, allowReturnOutsideFunction: true }); } catch (err) { problems.push(`${f}: the ported program does not read as a program (${err.message})`); } }
  result.set(f, Buffer.from(text, "utf8"));
}
for (const f of Object.keys(EDITS)) if (!usedEdits.has(f)) problems.push(`${f}: has edits in port/rules.mjs but is not in the CA repository (moved or renamed?)`);

if (problems.length) { console.error(`The port stopped; nothing was written.\n- ${problems.join("\n- ")}`); process.exit(1); }

// ---- write, and remove ported files that the CA repository no longer has -----------------------
const walk = (dir, base = dir) => !existsSync(dir) ? [] : readdirSync(dir).flatMap((e) => {
  const p = join(dir, e);
  return statSync(p).isDirectory() ? walk(p, base) : [p.slice(base.length + 1).replace(/\\/g, "/")];
});
const last = existsSync(join(HERE, "port", "ported-from.json")) ? JSON.parse(readFileSync(join(HERE, "port", "ported-from.json"), "utf8")) : { files: [] };
let written = 0, same = 0;
const removed = [];
for (const [f, buf] of result) {
  const to = join(HERE, f);
  if (existsSync(to) && readFileSync(to).equals(buf)) { same++; continue; }
  written++;
  if (DRY) { console.log(`  would write ${f}`); continue; }
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, buf);
}
for (const f of last.files) {
  if (result.has(f) || OWN.some((re) => re.test(f)) || !existsSync(join(HERE, f))) continue;
  removed.push(f);
  if (!DRY) rmSync(join(HERE, f));
}
if (!DRY) {
  writeFileSync(join(HERE, "port", "ported-from.json"), JSON.stringify({
    note: "Written by port/port-from-ca.mjs. The CA review portal commit this repository's code was last ported from.",
    ca_commit: commit, ca_commit_date: git("log", "-1", "--format=%cI", commit).toString().trim(), ported_on: new Date().toISOString().slice(0, 10),
    files: [...result.keys()].sort(),
  }, null, 1) + "\n", "utf8");
}
if (review) {
  writeFileSync(join(HERE, "port", "review.txt"), review.join("\n") + "\n", "utf8");
  console.log(`port/review.txt: ${review.length} wording change(s) inside page scripts, to read once.`);
}
console.log(`${DRY ? "Dry run. " : ""}CA commit ${commit.slice(0, 8)}: ${result.size} file(s) read, ${written} ${DRY ? "would change" : "written"}, ${same} already the same${removed.length ? `, ${removed.length} removed (${removed.join(", ")})` : ""}.`);
if (written && !DRY && result.has("package.json")) console.log("If package.json changed, run: npm install");
