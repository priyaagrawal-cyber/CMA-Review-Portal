// Apply the Academic Lead's accepted and modified rulings to the questions, through the
// Claude API, for the hosted portal. This is the server-side form of the Claude Code phrase
// "Apply the accepted decisions for <chapter>".
//
//   node tools/apply-decisions.mjs --round foundation-accounting-ch06-r1 [--model <id>] [--dry]
//
// Reads decisions.md, sends each affected question with its rulings to Claude, gets the edited
// question back as JSON, checks it keeps the id, the number of options and exactly one key,
// and writes it into the module file. Prints the changed ids. Run validate.mjs after it.
//
//   node tools/apply-decisions.mjs --round <round> --mark-only --by radhika [--note "..."]
//
// --mark-only records that the fixes were made another way (by Claude Code, or by hand through
// "Edit" in the portal) without calling the API. Either way the round gets applied.json, which
// is what moves the module from "<Model> Generated" to "<Model> Audited".

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { arg, flag, ROOT, ROUNDS, readJson, loadItems } from "./lib.mjs";
import { BEYOND, readDecisions } from "./decisions.mjs";

const round = arg("round");
const model = arg("model", process.env.AUDIT_MODEL || "claude-opus-5-5");
const dry = flag("dry");
const markOnly = flag("mark-only");
const by = arg("by", "portal");
const key = process.env.ANTHROPIC_API_KEY;
if (!round || !existsSync(join(ROUNDS, round, "decisions.md"))) { console.error("Needs --round <round with decisions.md>"); process.exit(1); }

const all = [...readDecisions(join(ROUNDS, round, "decisions.md")).values()];
const open = all.filter((d) => !d.decision);
if (open.length && !dry && !arg("show")) { console.error(`${open.length} finding(s) in ${round} are still open. Rule on every finding first.`); process.exit(6); }
// A question accepted as beyond the ICMAI material (SYL-01) is left exactly as it is at this level:
// none of its rulings are applied. The checker deals with it if it moves to Intermediate or Final.
const beyond = new Set(all.filter((d) => d.criterion_id === BEYOND && /^accept/i.test(d.decision)).map((d) => d.item_id));
if (beyond.size) console.log(`Leaving ${beyond.size} question(s) beyond the ICMAI material unchanged: ${[...beyond].join(", ")}`);
// A question asked to be removed from the question bank is not fixed either.
const removing = new Set(all.filter((d) => /^remove/i.test(d.decision)).map((d) => d.item_id));
if (removing.size) console.log(`Leaving ${removing.size} question(s) asked to be removed unchanged: ${[...removing].join(", ")}`);
// --only-pending: leave out rulings whose fix is already in the question (ChatGPT edits as it rules;
// a Modify made by editing the question; Claude Code's direct changes). Same rule as the ledger.
const alreadyIn = (d) => d.by === "gpt" || d.by === "claude-code" || /^Already changed directly in the question/i.test(d.note || "");
const decisions = all.filter((d) => /^(accept|modify)/i.test(d.decision) && !beyond.has(d.item_id) && !removing.has(d.item_id) && !(flag("only-pending") && alreadyIn(d)));
const record = (changed, how) => writeFileSync(join(ROUNDS, round, "applied.json"), JSON.stringify({
  round, on: new Date().toISOString().slice(0, 10), by, how, rulings: decisions.map((d) => d.id), changed, note: arg("note", "") || undefined,
}, null, 2) + "\n", "utf8");
if (markOnly) { record(arg("changed", "").split(",").filter(Boolean), "marked"); console.log(`Recorded ${round} as applied (${decisions.length} accepted or modified ruling(s)).`); process.exit(0); }
if (!decisions.length) { if (!dry) record([], "nothing to apply"); console.log("Nothing accepted or modified in this round."); process.exit(0); }
if (!key && !dry && !arg("show") && !arg("dump") && !arg("from")) { console.error("ANTHROPIC_API_KEY is not set"); process.exit(2); }
const byItem = new Map();
for (const d of decisions) (byItem.get(d.item_id) || byItem.set(d.item_id, []).get(d.item_id)).push(d);

const items = loadItems();
const index = new Map(items.map((it) => [it.id, it]));
const jobs = [...byItem.entries()].filter(([id]) => index.has(id));
console.log(`${jobs.length} question(s) to edit from ${decisions.length} ruling(s).`);
if (dry) { for (const [id, ds] of jobs) console.log(`  ${id}: ${ds.map((d) => `${d.criterion_id} ${d.decision}`).join(", ")}`); process.exit(0); }

const system = `You edit multiple-choice questions for Indian CMA students exactly as instructed by an academic reviewer. For each question you receive the current JSON and the reviewer's rulings. Apply every ruling: "accept" means apply the suggested fix as written; "modify" means do what the note says instead. Change nothing that no ruling asks for. Keep the id, the number of options, exactly one option with "correct": true, a "why" on every option and a "misconception" on every wrong option. Difficulty is 1 (Easy), 2 (Medium) or 3 (Hard). Option letters (A, B, C, D) in the findings and suggested fixes refer to the order the auditor saw, given under "Option letters in the findings" for each question. Letters in a reviewer's note refer to "Option letters on the review portal" when that list is given (otherwise to the auditor's order). Neither is usually the order of the "options" array. Always find the option a letter means through the right list, never by its position in the array. Return only a \`\`\`json code block containing an array of the complete edited question objects, in the order given.`;

// The question as stored, without the loader's own bookkeeping (the source file path).
const plain = (it) => { const { __file, ...q } = it; return q; };
// The letters the findings use: the round's pack shuffled the options, and the To rule page shows
// them in that order. Map each letter to the option in the JSON (by text), so a fix that says
// "replace D" is applied to the option the reviewer saw as D.
const pack = (() => {
  const f = join(ROUNDS, round, "pack", "full.jsonl");
  return existsSync(f) ? new Map(readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { const r = JSON.parse(l); return [r.item_id, r]; })) : new Map();
})();
const lettersOf = (it) => {
  const p = pack.get(it.id);
  if (!p?.options?.length) return "Option letters: A, B, C, D in the order of the \"options\" array.";
  return "Option letters in the findings (as the auditor saw them):\n" + p.options.map((po) => {
    const i = it.options.findIndex((o) => o.text === po.text);
    return i >= 0 ? `  ${po.label} = options[${i}]: "${po.text}"` : `  ${po.label} = the option that read "${po.text}" when the auditor saw it (since edited; match it by meaning)`;
  }).join("\n");
};
// Since 2 Dec 2026 the portal shows every question in the latest model's order (as the module
// review list does), so a reviewer's note names options by those letters. Give that order too.
const ledger = (() => { try { return readJson(join(ROOT, "dist", "ledger.json")); } catch { return null; } })();
const displayLetters = (it) => {
  const checks = (ledger?.questions?.[it.id]?.checks || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.round).localeCompare(String(b.round), undefined, { numeric: true }));
  const r = checks.length ? checks[checks.length - 1].round : null;
  if (!r || r === round) return "";
  const f = join(ROUNDS, r, "pack", "full.jsonl");
  if (!existsSync(f)) return "";
  const line = readFileSync(f, "utf8").split("\n").find((l) => l.includes(`"${it.id}"`));
  const p = line ? JSON.parse(line) : null;
  if (!p?.options?.length || p.item_id !== it.id) return "";
  return "\n\nOption letters on the review portal (a reviewer's note uses these when it names a letter):\n" + p.options.map((po) => {
    const i = it.options.findIndex((o) => o.text === po.text);
    return i >= 0 ? `  ${po.label} = options[${i}]: "${po.text}"` : `  ${po.label} = the option that read "${po.text}" (since edited; match it by meaning)`;
  }).join("\n");
};
const block = ([id, ds]) => `### ${id}\nCurrent question:\n${JSON.stringify(plain(index.get(id)), null, 1)}\n\n${lettersOf(index.get(id))}${displayLetters(index.get(id))}\n\nRulings:\n${ds.map((d) => `- ${d.criterion_id} (${d.severity}): ${d.summary}\n  suggested: ${d.suggested_fix || "(none)"}\n  decision: ${d.decision}${d.note ? `\n  note: ${d.note}` : ""}`).join("\n")}`;
// --show <id>: print what would be sent for one question, without calling the API.
if (arg("show")) { const job = [...byItem.entries()].find(([id]) => id === arg("show")) || [arg("show"), all.filter((d) => d.item_id === arg("show"))]; console.log(block(job)); process.exit(0); }

// --dump <file>: write what would be sent (instructions and every question block) for an editor
// working outside the API (Claude Code); --from <file>: read its edited questions back from a JSON file.
if (arg("dump")) { writeFileSync(arg("dump"), `${system}\n\n${jobs.map(block).join("\n\n")}\n`, "utf8"); console.log(`Wrote ${jobs.length} question block(s) to ${arg("dump")}.`); process.exit(0); }
// A few questions per request, so even the largest module stays well inside one reply.
const BATCH = 8;
let edited = arg("from") ? JSON.parse(readFileSync(arg("from"), "utf8")).filter((q) => byItem.has(q.id)) : [];
for (let i = 0; !arg("from") && i < jobs.length; i += BATCH) {
  const part = jobs.slice(i, i + BATCH);
  const r = await fetch(`${process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com"}/v1/messages`, {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model, max_tokens: 32000, system, messages: [{ role: "user", content: part.map(block).join("\n\n") }] }),
  });
  const j = await r.json();
  if (!r.ok) { console.error(`API ${r.status}: ${JSON.stringify(j).slice(0, 500)}`); process.exit(3); }
  if (j.stop_reason === "max_tokens" || j.stop_reason === "refusal") { console.error(`The model stopped early (${j.stop_reason}) on questions ${part.map(([id]) => id).join(", ")}. Nothing was changed.`); process.exit(4); }
  const text = j.content.filter((c) => c.type === "text").map((c) => c.text).join("");
  const m = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  let got;
  try { got = JSON.parse(m ? m[1] : text); } catch { console.error("The model did not return valid JSON. Nothing was changed."); process.exit(4); }
  edited.push(...(Array.isArray(got) ? got : [got]));
}
edited = edited.map((q) => { const { __file, ...rest } = q || {}; return rest; });

const problems = [];
const changed = [];
const byFile = new Map();
for (const q of edited) {
  const cur = index.get(q.id);
  if (!cur) { problems.push(`${q.id}: not a question in this round`); continue; }
  if (!Array.isArray(q.options) || q.options.length !== cur.options.length) { problems.push(`${q.id}: option count changed`); continue; }
  if (q.options.filter((o) => o.correct).length !== 1) { problems.push(`${q.id}: not exactly one key`); continue; }
  if (q.options.some((o) => !o.text || !o.why)) { problems.push(`${q.id}: an option lacks text or why`); continue; }
  if (![1, 2, 3].includes(q.difficulty)) { problems.push(`${q.id}: difficulty must be 1, 2 or 3`); continue; }
  for (const k of ["level", "subject", "chapter", "format", "question_type"]) if (q[k] !== cur[k]) { problems.push(`${q.id}: ${k} changed`); }
  if (problems.some((p) => p.startsWith(`${q.id}:`))) continue;
  (byFile.get(cur.__file) || byFile.set(cur.__file, []).get(cur.__file)).push(q);
}
for (const [file, qs] of byFile) {
  const arr = readJson(file);
  for (const q of qs) {
    const i = arr.findIndex((x) => x.id === q.id);
    if (i < 0) { problems.push(`${q.id}: not found in ${file}`); continue; }
    if (JSON.stringify(arr[i]) !== JSON.stringify(q)) { arr[i] = q; changed.push(q.id); }
  }
  writeFileSync(file, JSON.stringify(arr, null, 2) + "\n", "utf8");
}
if (changed.length || (arg("from") && !problems.length)) record(changed, arg("from") ? "claude-code" : "api");
console.log(`Changed ${changed.length} question(s): ${changed.join(", ") || "none"}`);
for (const p of problems) console.log(`Skipped: ${p}`);
if (!changed.length && problems.length) process.exit(5);
