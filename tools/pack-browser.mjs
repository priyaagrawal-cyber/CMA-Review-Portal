// Prepare a round for ChatGPT or Gemini in the browser.
//
//   node tools/pack-browser.mjs --round foundation-accounting-ch06-r2
//
// The round must be the Gemini or the ChatGPT stage of its module (make-round --auditor gemini|gpt):
// one model per pack, built from the questions as they stand after the previous stage's fixes.
// Writes review/rounds/<round>/browser/ with the files to upload, the prompt to paste, and a guide
// for the person doing it. The reply they save is uploaded on the module page (or saved as
// findings/<gpt|gemini>.jsonl and ingested).

import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { arg, MODEL_NAME, readJson, ROUNDS } from "./lib.mjs";
import { ensureMaterial } from "./material.mjs";

const round = arg("round");
if (!round || !existsSync(join(ROUNDS, round, "pack"))) {
  console.error("Needs --round <existing round>");
  process.exit(1);
}
const src = join(ROUNDS, round);
const manifest = readJson(join(src, "manifest.json"));
const auditor = manifest.auditor && manifest.auditor !== "claude" ? manifest.auditor : arg("auditor");
if (!["gpt", "gemini"].includes(auditor)) {
  console.error(`${round} is a Claude round. Make the Gemini or ChatGPT stage first: make-round --auditor gemini|gpt.`);
  process.exit(1);
}
const model = MODEL_NAME[auditor];
const dst = join(src, "browser");
mkdirSync(dst, { recursive: true });

const files = ["blind.jsonl", "full.jsonl", "criteria.json"];
// A case-study round also carries the case facts its questions rest on.
if (existsSync(join(src, "pack", "cases.json"))) files.push("cases.json");
for (const f of files) copyFileSync(join(src, "pack", f), join(dst, f));
const materialPath = (await ensureMaterial(round)) || join(src, "material", "material.txt");
const withMaterial = existsSync(materialPath) && statSync(materialPath).size < 400000;
if (withMaterial) copyFileSync(materialPath, join(dst, "material.txt"));

const prompt = readFileSync(join(src, "pack", "prompt.md"), "utf8")
  .replace("to the output file you were given.", "as a single ```jsonl code block and nothing else. I will save your reply as a file, so any text outside the code block will break it.");
const lines = readFileSync(join(src, "pack", "blind.jsonl"), "utf8").split("\n").filter(Boolean).length;

writeFileSync(join(dst, "1-paste-this-prompt.md"),
  `I have attached ${files.length + (withMaterial ? 1 : 0)} files: ${files.join(", ")}${withMaterial ? ", material.txt" : ""}. There are ${lines} questions. Follow the instructions below exactly.\n\n---\n\n${prompt}`, "utf8");

writeFileSync(join(dst, "README.md"), `# Running ${round} through ${model}

1. Open ${model}. Start a new chat, with the most capable model you have.
2. Attach: ${files.join(", ")}${withMaterial ? ", material.txt" : ""}.
3. Paste the whole of 1-paste-this-prompt.md as your message.
4. Wait for the reply. It must be one code block of ${lines + 1} lines (one per question, then the __chapter__ line). If it stops early, say "continue from item_id <last one>" and join the pieces.
5. Copy the code block's contents into a new file and save it as ${auditor}.jsonl.
6. On the module page of the portal, click "Upload ${model} findings" and choose that file.
   (Or save it as review/rounds/${round}/findings/${auditor}.jsonl and tell Claude Code: "Ingest ${auditor} for ${round}".)
   The file is rejected with reasons if the model broke the format; fix it or re-run the model and try again.

Do not show the model anything outside this folder.
`, "utf8");


// An HTML guide for the person doing it: steps, files, and the prompt with a copy button.
const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const promptText = readFileSync(join(dst, "1-paste-this-prompt.md"), "utf8");
const uploads = [...files, ...(withMaterial ? ["material.txt"] : [])];
const sizeKb = (f) => Math.round(statSync(join(dst, f)).size / 1024);
writeFileSync(join(dst, "0-read-me-first.html"), `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${model} pack · ${esc(round)}</title>
<style>
body{font:16px/1.55 Georgia,serif;max-width:860px;margin:32px auto;padding:0 20px;color:#1a1a1a}
h1{font-size:26px;margin:0 0 6px}h2{font-size:20px;margin:28px 0 8px;border-bottom:1px solid #ddd;padding-bottom:4px}
.lead{color:#555;margin:0 0 18px}ol li{margin:8px 0}code{background:#f3f3f3;padding:1px 5px;border-radius:3px;font-size:14px}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:6px 10px;text-align:left;font-size:15px}
pre{background:#f7f7f4;border:1px solid #ddd;padding:14px;white-space:pre-wrap;font:13.5px/1.5 Consolas,monospace;max-height:70vh;overflow:auto}
button{font:15px system-ui;padding:8px 16px;border:1px solid #333;background:#fff;border-radius:4px;cursor:pointer}
button:hover{background:#eee}.note{background:#fff8e1;border-left:4px solid #e0b000;padding:10px 14px;margin:14px 0}
</style></head><body>
<h1>${model} pack: ${esc(round)}</h1>
<p class="lead">For running this module through <b>${model}</b> in the browser. The questions already include every fix accepted at the earlier stages. Everything the model may see is in this folder. ${lines} questions.</p>

<h2>1. Files to attach</h2>
<p><button id="dl-all">Download all ${uploads.length} files</button> <span style="color:#555">They go to your Downloads folder. If the browser asks to allow several downloads, click <b>Allow</b>.</span></p>
<script>
document.getElementById("dl-all").onclick = async function () {
  for (const f of ${JSON.stringify(uploads)}) {
    const a = document.createElement("a"); a.href = encodeURIComponent(f); a.download = f; document.body.append(a); a.click(); a.remove();
    await new Promise((r) => setTimeout(r, 400));
  }
  this.textContent = "Downloaded";
};
</script>
<table><thead><tr><th>File</th><th>What it is</th><th>Size</th></tr></thead><tbody>
<tr><td><a href="blind.jsonl" download="blind.jsonl"><code>blind.jsonl</code></a></td><td>The questions without answers, for the blind pass</td><td>${sizeKb("blind.jsonl")} KB</td></tr>
<tr><td><a href="full.jsonl" download="full.jsonl"><code>full.jsonl</code></a></td><td>The same questions with the marked answer, explanations, solution, difficulty and tags</td><td>${sizeKb("full.jsonl")} KB</td></tr>
<tr><td><a href="criteria.json" download="criteria.json"><code>criteria.json</code></a></td><td>The criteria the questions are judged against</td><td>${sizeKb("criteria.json")} KB</td></tr>
${withMaterial ? `<tr><td><a href="material.txt" download="material.txt"><code>material.txt</code></a></td><td>The text of ICMAI's study material for this module, the authority on syllabus and treatment</td><td>${sizeKb("material.txt")} KB</td></tr>` : ""}
</tbody></table>
${withMaterial ? "" : '<p class="note">The ICMAI material for this module is too large to attach. The model audits without it; syllabus findings will be weaker.</p>'}

<h2>2. Steps</h2>
<ol>
<li>Open ${model}. Start a <b>new chat</b> with the most capable model available. Do not reuse a chat that has seen other questions.</li>
<li>Attach the ${uploads.length} files you downloaded (in the file picker, hold <b>Ctrl</b> and click each one): ${uploads.map((f) => `<code>${f}</code>`).join(", ")}.</li>
<li>Click <b>Copy the prompt</b> below and paste it as your message. Send.</li>
<li>Wait. The reply must be <b>one code block of ${lines + 1} lines</b>: one per question, then the <code>__chapter__</code> line. If it stops early, say <i>continue from item_id &lt;the last one you see&gt;</i> and join the pieces in order.</li>
<li>Copy the contents of the code block into a new text file (Notepad or VS Code) and save it as <code>${auditor}.jsonl</code>.</li>
<li>On the module page of the portal, click <b>Upload ${model} findings</b> and choose that file. If the model broke the format, the portal lists the reasons; fix the file or re-run the model and upload again.</li>
<li>The module's status becomes <b>${auditor === "gpt" ? "GPT" : model} Generated</b> and ${model}'s findings appear as open findings for you to accept, reject or modify. When every one is ruled and the accepted fixes are applied, it becomes <b>${auditor === "gpt" ? "GPT" : model} Audited</b>.</li>
</ol>
<p class="note">Show the model nothing outside this folder. Never mention which questions might be planted, and never paste another auditor's findings into the chat.</p>

<h2>3. The prompt</h2>
<p><button onclick="navigator.clipboard.writeText(document.getElementById('p').textContent).then(()=>{this.textContent='Copied'})">Copy the prompt</button> <span style="color:#555">It is also in <code>1-paste-this-prompt.md</code>.</span></p>
<pre id="p">${esc(promptText)}</pre>
</body></html>
`, "utf8");

console.log(`Browser pack: ${dst}`);
console.log(`Guide: ${join(dst, "0-read-me-first.html")}`);
console.log(`Files to upload: ${files.join(", ")}${withMaterial ? ", material.txt" : " (material too large to upload)"}`);
