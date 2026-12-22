// Place the questions accepted as beyond the ICMAI material of their level (SYL-01 accepted).
//
//   node tools/place-beyond.mjs --list                         questions waiting, and suggestions made
//   node tools/place-beyond.mjs --suggest --pending            ask Claude (API) where each waiting one belongs
//   node tools/place-beyond.mjs --suggest --ids a,b [--json]   ask Claude for these questions (--json: print only)
//   node tools/place-beyond.mjs --set <id> --to "Intermediate|Advanced Accounting|Module 3: ..." --reason "..." --by claude-code
//   node tools/place-beyond.mjs --set <id> --to none --reason "..." --by claude-code
//   node tools/place-beyond.mjs --approve <id> --by radhika [--to "Level|Subject|Module" | --to none]
//
// --suggest needs ANTHROPIC_API_KEY (or another credential the Anthropic SDK finds). From Claude
// Code, judge the placement yourself and record it with --set. --approve carries it out: the
// question moves to that module's file in the other level, keeping its id, or with "none" it is
// dropped and so in no question bank. Run validate.mjs and commit after --approve.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { arg, flag, loadItems, ROUNDS } from "./lib.mjs";
import { BEYOND, readDecisions } from "./decisions.mjs";
import { place, readPlacements, suggest, targetChapters } from "./placement.mjs";

const items = loadItems();
const byId = new Map(items.map((it) => [it.id, it]));
const parseTo = (s) => {
  if (s == null) return undefined;
  if (/^none$/i.test(s.trim())) return null;
  const [level, subject, ...rest] = s.split("|").map((x) => x.trim());
  return { level, subject, chapter: rest.join("|") };
};

// Questions with SYL-01 accepted in any round, still at their level, not dropped, not yet placed.
function waiting() {
  const placed = readPlacements();
  const out = new Map();
  for (const r of readdirSync(ROUNDS)) {
    const f = join(ROUNDS, r, "decisions.md");
    if (!existsSync(f)) continue;
    for (const d of readDecisions(f).values()) {
      if (d.criterion_id !== BEYOND || !/^accept/i.test(d.decision)) continue;
      const it = byId.get(d.item_id);
      if (!it || it.dropped || it.level === "Final" || (placed[it.id] && placed[it.id].status !== "suggested")) continue;
      if (!out.has(it.id)) out.set(it.id, { it, finding: d.summary });
    }
  }
  return [...out.values()];
}

if (flag("list")) {
  const placed = readPlacements();
  const w = waiting();
  console.log(`${w.length} question(s) accepted as beyond the ICMAI material and waiting to be placed:`);
  for (const { it } of w) {
    const p = placed[it.id];
    console.log(`  ${it.id}  (${it.subject}, ${it.chapter})  ${p ? `suggested: ${p.suggested ? `${p.suggested.level} | ${p.suggested.subject} | ${p.suggested.chapter}` : "none (drop)"}` : "no suggestion yet"}`);
  }
  const done = Object.entries(placed).filter(([, p]) => p.status !== "suggested");
  if (done.length) console.log(`${done.length} placed: ${done.map(([id, p]) => `${id} ${p.status}`).join(", ")}`);
  process.exit(0);
}

if (arg("set")) {
  const to = parseTo(arg("to"));
  if (to === undefined) { console.error('Need --to "Level|Subject|Module" or --to none'); process.exit(1); }
  const p = suggest(arg("set"), to, arg("reason", ""), arg("by", "claude-code"), items);
  console.log(`Suggested for ${arg("set")}: ${p.suggested ? `${p.suggested.level} | ${p.suggested.subject} | ${p.suggested.chapter}` : "none: drop, in no question bank"}`);
  process.exit(0);
}

if (arg("approve")) {
  const id = arg("approve");
  const by = arg("by");
  if (!by) { console.error("Need --by <reviewer id>"); process.exit(1); }
  let to = parseTo(arg("to"));
  if (to === undefined) {
    const p = readPlacements()[id];
    if (!p || p.status !== "suggested") { console.error(`No suggestion for ${id}; give --to`); process.exit(1); }
    to = p.suggested;
  }
  const files = place(id, to, by, items);
  console.log(to ? `Moved ${id} to ${to.level} | ${to.subject} | ${to.chapter}` : `Dropped ${id}: in no question bank`);
  console.log(`Files: ${files.join(", ")}`);
  process.exit(0);
}

if (flag("suggest")) {
  const ids = arg("ids") ? arg("ids").split(",").map((s) => s.trim()) : null;
  const list = ids ? ids.map((id) => ({ it: byId.get(id), finding: waiting().find((w) => w.it.id === id)?.finding || "" })) : flag("pending") ? waiting().filter(({ it }) => !readPlacements()[it.id]) : [];
  if (!list.length) { console.log("Nothing to place."); process.exit(0); }
  const client = new Anthropic();
  const model = arg("model", process.env.AUDIT_MODEL || "claude-opus-5-5");
  for (const { it, finding } of list) {
    if (!it) { console.error("Unknown question"); continue; }
    const chapters = targetChapters(it.level, items);
    const menu = chapters.map((c, n) => `${n + 1}. ${c.level} | ${c.subject} | ${c.chapter}`).join("\n");
    const system = `You place multiple-choice questions for Indian Cost and Management Accountancy (CMA) students into the ICMAI syllabus. A reviewer has accepted that the question below goes beyond the ICMAI ${it.level} study material. Decide whether it belongs in a module of a higher CMA level (the numbered list), judged by what the ICMAI study material of that module teaches. Choose the one module where a student would meet exactly this knowledge. If no module in the list teaches it, choose 0: the question then belongs to no CMA question bank. Answer by calling place_question once.`;
    const user = `The question (${it.level}, ${it.subject}, ${it.chapter}):\n${JSON.stringify({ stem: it.stem, options: it.options.map((o) => ({ text: o.text, correct: !!o.correct })), solution: it.solution, concept: it.concept }, null, 1)}\n\nWhy it was judged beyond the ${it.level} material: ${finding || "(not given)"}\n\nChapters it could move to:\n${menu}`;
    const res = await client.beta.messages.create({
      model, max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
      output_config: { effort: "high" },
      system,
      tools: [{
        name: "place_question", strict: true,
        description: "Record where the question belongs: the number of a module from the list, or 0 for no CMA question bank.",
        input_schema: { type: "object", properties: { choice: { type: "integer", description: "Module number from the list, or 0 for none" }, reason: { type: "string", description: "One or two sentences naming what the module teaches that the question needs" } }, required: ["choice", "reason"], additionalProperties: false },
      }],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: user }],
    });
    if (res.stop_reason === "refusal") { console.error(`${it.id}: the model declined (${res.stop_details?.category || "no category"})`); continue; }
    const call = res.content.find((b) => b.type === "tool_use" && b.name === "place_question");
    if (!call || !Number.isInteger(call.input?.choice) || call.input.choice < 0 || call.input.choice > chapters.length) { console.error(`${it.id}: no usable answer`); continue; }
    const to = call.input.choice === 0 ? null : chapters[call.input.choice - 1];
    // --json: print the suggestion only (the portal records it itself, under its Git lock).
    if (flag("json")) { console.log(JSON.stringify({ id: it.id, to: to ? { level: to.level, subject: to.subject, chapter: to.chapter } : null, reason: call.input.reason })); continue; }
    suggest(it.id, to, call.input.reason, "claude", items);
    console.log(`${it.id}: ${to ? `${to.level} | ${to.subject} | ${to.chapter}` : "none (drop)"} · ${call.input.reason}`);
  }
  process.exit(0);
}

console.error("Give --list, --suggest, --set or --approve");
process.exit(1);
