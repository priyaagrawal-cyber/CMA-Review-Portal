// Run a round's audit through a model's API, for the hosted portal (where there is no Claude
// Code agent to hand the pack to, and nobody needs to paste a pack into a browser).
//
//   node tools/audit-api.mjs --round foundation-accounting-ch06-r1 [--auditor claude] [--model <id>]
//   node tools/audit-api.mjs --round foundation-accounting-ch06-r2 --auditor gemini   (Gemini API)
//   node tools/audit-api.mjs --round foundation-accounting-ch06-r3 --auditor gpt      (OpenAI API)
//
// Needs ANTHROPIC_API_KEY, GEMINI_API_KEY or OPENAI_API_KEY for the auditor. Every auditor sees
// exactly what the staged agent sees: prompt.md, blind.jsonl, full.jsonl, criteria.json and
// material.txt. Nothing about the repository, the planted faults, the other models' findings or
// earlier findings is sent. Writes findings/<auditor>.jsonl and usage-<auditor>.json; run ingest next.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { arg, ROUNDS } from "./lib.mjs";
import { ensureMaterial } from "./material.mjs";

const round = arg("round");
const auditor = arg("auditor", "claude");
// Where each API lives (overridable for a test against a local stand-in server).
const BASE = {
  claude: process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com",
  gemini: process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com",
  gpt: process.env.OPENAI_BASE_URL || "https://api.openai.com",
};
// Each auditor's API key and default model (the most capable one each offers, Nov 2026).
const PROVIDER = {
  claude: { env: "ANTHROPIC_API_KEY", model: process.env.AUDIT_MODEL || "claude-opus-5-5" },
  gemini: { env: "GEMINI_API_KEY", model: process.env.GEMINI_MODEL || "gemini-4-carbon" },
  gpt: { env: "OPENAI_API_KEY", model: process.env.OPENAI_MODEL || "gpt-6.2-astra" },
};
if (!PROVIDER[auditor]) { console.error("--auditor must be claude, gemini or gpt"); process.exit(1); }
const model = arg("model", PROVIDER[auditor].model);
const key = process.env[PROVIDER[auditor].env];
if (!round || !existsSync(join(ROUNDS, round, "pack"))) { console.error("Needs --round <existing round>"); process.exit(1); }
if (!key) { console.error(`${PROVIDER[auditor].env} is not set`); process.exit(2); }

const dir = join(ROUNDS, round);
const read = (p) => readFileSync(p, "utf8");
const pack = (f) => read(join(dir, "pack", f));
const materialPath = (await ensureMaterial(round)) || join(dir, "material", "material.txt");
const hasMaterial = existsSync(materialPath);
const items = pack("blind.jsonl").split("\n").filter(Boolean).length;

const system = `You are an independent academic auditor of multiple-choice questions for Indian Cost and Management Accountancy students. You did not write these questions and you must not assume they are right. Work only from the files given in the message. Audit every question yourself, with real attention; do the arithmetic yourself. If you cannot confirm a current law, rate or standard, set needs_external_source to true rather than guessing.

Your entire reply must be one \`\`\`jsonl code block and nothing else: one JSON object per line, one line for every item_id in blind.jsonl in the same order, then the __chapter__ line. ${items + 1} lines in all. No commentary before or after the block.`;

const files = [
  ["prompt.md", pack("prompt.md")],
  ["blind.jsonl", pack("blind.jsonl")],
  ["full.jsonl", pack("full.jsonl")],
  ["criteria.json", pack("criteria.json")],
  ...(hasMaterial ? [["material.txt", read(materialPath)]] : []),
];
const user = `Follow prompt.md exactly, in the order it gives: blind.jsonl first and form your own answers, then full.jsonl against criteria.json${hasMaterial ? " with material.txt as the authority on the syllabus" : ""}.\n\n` +
  files.map(([n, t]) => `===== FILE: ${n} =====\n${t}\n===== END ${n} =====`).join("\n\n");

// One HTTPS call with a long timeout: a reasoning model can think for many minutes before it
// answers, longer than fetch() waits for the first byte.
function postJson(url, headers, body, method = "POST") {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = (url.startsWith("http:") ? httpRequest : httpsRequest)(url, { method, headers: { ...headers, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) }, timeout: 40 * 60 * 1000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let j; try { j = JSON.parse(text); } catch { j = { raw: text.slice(0, 500) }; }
        if (res.statusCode >= 400) reject(Object.assign(new Error(`API ${res.statusCode}: ${JSON.stringify(j).slice(0, 500)}`), { status: res.statusCode }));
        else resolve(j);
      });
    });
    req.on("timeout", () => req.destroy(new Error("The API did not answer within 40 minutes")));
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A busy or briefly failing API is tried again, up to three more times, waiting longer each time.
async function retrying(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) { if (i >= 3 || !(e.status === 429 || e.status >= 500 || /ECONNRESET|ETIMEDOUT|socket hang up/.test(e.message))) throw e; await sleep(20000 * (i + 1)); }
  }
}

// Each provider takes the conversation so far ([{ role: "user"|"assistant", content }]) and
// returns { text, stop: "max_tokens"|"end", usage: { input_tokens, output_tokens } }.
// Output tokens include the model's thinking, which is what each provider bills.
const CALL = {
  async claude(messages, maxTokens = 32000) {
    const j = await retrying(() => postJson(`${BASE.claude}/v1/messages`,
      { "x-api-key": key, "anthropic-version": "2023-06-01" }, { model, max_tokens: maxTokens, system, messages }));
    return { text: j.content.filter((c) => c.type === "text").map((c) => c.text).join(""), stop: j.stop_reason === "max_tokens" ? "max_tokens" : "end", usage: j.usage };
  },
  async gemini(messages) {
    const j = await retrying(() => postJson(`${BASE.gemini}/v1beta/models/${encodeURIComponent(model)}:generateContent`, { "x-goog-api-key": key }, {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      generationConfig: { maxOutputTokens: 65536 },
    }));
    const c = j.candidates?.[0];
    if (!c) throw new Error(`Gemini gave no answer: ${JSON.stringify(j.promptFeedback || j).slice(0, 400)}`);
    const text = (c.content?.parts || []).filter((p) => !p.thought && p.text).map((p) => p.text).join("");
    if (!["STOP", "MAX_TOKENS"].includes(c.finishReason)) throw new Error(`Gemini stopped early (${c.finishReason})`);
    const u = j.usageMetadata || {};
    return { text, stop: c.finishReason === "MAX_TOKENS" ? "max_tokens" : "end", usage: { input_tokens: u.promptTokenCount || 0, output_tokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) } };
  },
  async gpt(messages) {
    // Background mode: the request returns at once and is polled, so a long think never times out.
    const auth = { authorization: `Bearer ${key}` };
    let j = await retrying(() => postJson(`${BASE.gpt}/v1/responses`, auth, {
      model, instructions: system, background: true, max_output_tokens: 128000, reasoning: { effort: "high" },
      input: messages.map((m) => ({ role: m.role, content: m.content })),
    }));
    const started = Date.now();
    while (["queued", "in_progress"].includes(j.status)) {
      if (Date.now() - started > 40 * 60 * 1000) throw new Error("ChatGPT did not finish within 40 minutes");
      await sleep(15000);
      const id = j.id;
      j = await retrying(() => postJson(`${BASE.gpt}/v1/responses/${id}`, auth, undefined, "GET"));
    }
    if (["failed", "cancelled", "canceled"].includes(j.status)) throw new Error(`ChatGPT run ${j.status}: ${JSON.stringify(j.error || {}).slice(0, 400)}`);
    const text = (j.output || []).filter((o) => o.type === "message").flatMap((o) => o.content || []).filter((c) => c.type === "output_text").map((c) => c.text).join("");
    const cut = j.status === "incomplete" && j.incomplete_details?.reason === "max_output_tokens";
    if (j.status === "incomplete" && !cut) throw new Error(`ChatGPT stopped early (${j.incomplete_details?.reason || "incomplete"})`);
    return { text, stop: cut ? "max_tokens" : "end", usage: { input_tokens: j.usage?.input_tokens || 0, output_tokens: j.usage?.output_tokens || 0 } };
  },
};

const messages = [{ role: "user", content: user }];
let text = "";
let usage = { input_tokens: 0, output_tokens: 0 };
for (let turn = 0; turn < 6; turn++) {
  let res;
  try { res = await CALL[auditor](messages); }
  catch (e) { if (auditor === "claude" && /max_tokens/.test(e.message) && turn === 0) res = await CALL.claude(messages, 16000); else throw e; }
  text += res.text;
  usage.input_tokens += res.usage?.input_tokens || 0;
  usage.output_tokens += res.usage?.output_tokens || 0;
  if (res.stop !== "max_tokens") break;
  // Ran out of room: continue from the last complete line.
  messages.push({ role: "assistant", content: res.text });
  messages.push({ role: "user", content: "You were cut off. Continue exactly from the next line you had not yet written, with no repetition and no commentary. Finish the jsonl block." });
}
if (!text.trim()) { console.error(`${auditor} via ${model} returned no text`); process.exit(3); }

// Keep only JSON lines (ingest also strips fences, but be tidy).
const lines = text.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("{"));
const seen = new Set();
const out = [];
for (const l of lines) {
  try { const o = JSON.parse(l); if (o.item_id && !seen.has(o.item_id)) { seen.add(o.item_id); out.push(JSON.stringify(o)); } } catch { /* a broken line is left for ingest to report */ out.push(l); }
}
// --out-dir: write outside the repository (the portal runs the call outside its Git lock and
// moves the files into the round afterwards, so no other commit picks up a half-written file).
const outDir = arg("out-dir", "");
const findingsDir = outDir || join(dir, "findings");
mkdirSync(findingsDir, { recursive: true });
const outPath = join(findingsDir, `${auditor}.jsonl`);
writeFileSync(outPath, out.join("\n") + "\n", "utf8");
console.log(`${auditor} via ${model}: ${out.length} line(s) for ${items} items, tokens in ${usage.input_tokens} out ${usage.output_tokens}`);
// What the run used, for the cost record.
writeFileSync(join(outDir || dir, `usage-${auditor}.json`), JSON.stringify({ round, auditor, model, on: new Date().toISOString(), ...usage }, null, 2) + "\n", "utf8");
console.log(`Written: ${outPath}`);
console.log(`Then: node tools/ingest.mjs --round ${round} --auditor ${auditor}`);
