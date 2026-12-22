// Copy what an auditor may see into a folder outside the repository, so an
// agent working there cannot read the answer key or anything else.
//
//   node tools/stage-pack.mjs --round foundation-accounting-ch06-r1
//
// Prints the folder and writes agent-prompt.txt in it: the exact instruction
// to give the auditing agent.

import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { arg, ROUNDS } from "./lib.mjs";
import { ensureMaterial } from "./material.mjs";

const round = arg("round");
const auditor = arg("auditor", "claude");
if (!round || !existsSync(join(ROUNDS, round, "pack"))) {
  console.error("Needs --round <existing round>");
  process.exit(1);
}
const src = join(ROUNDS, round);
const dst = join(tmpdir(), "cma-audit", round);
mkdirSync(dst, { recursive: true });
for (const f of readdirSync(join(src, "pack"))) copyFileSync(join(src, "pack", f), join(dst, f));
await ensureMaterial(round);
const hasMaterial = existsSync(join(src, "material", "material.txt"));
if (hasMaterial) copyFileSync(join(src, "material", "material.txt"), join(dst, "material.txt"));

const count = readdirSync(dst).length;
const out = join(dst, `${auditor}.jsonl`);
const prompt = `You are an independent academic auditor. Your whole brief is in this folder, and you must work only from these files:

${dst}

Read prompt.md first and follow it exactly. It tells you the order of work: blind.jsonl first, form your own answers, and only then full.jsonl, criteria.json${hasMaterial ? " and material.txt" : ""}.

Rules:
- Do not open, search or read any other file or folder on this computer, and do not use git. The audit has to be independent of how the questions were written.
- Keep every working note and scratch file inside this folder (for example ${join(dst, "notes")}). Do not use any shared temporary or scratchpad folder: other auditors work at the same time and must not see your notes, nor you theirs.
- Audit every question yourself, with real attention. Do not spawn subagents, and do not write a script to judge questions. Do the arithmetic yourself; you may use a shell only for recomputing figures.
- You may use web search to check a current law, rate or standard; if you do, say what you found in the finding's evidence. If you cannot confirm a point, set needs_external_source to true.
- Write your output to ${out}: one JSON object per line in the format prompt.md gives, one line for every item_id in blind.jsonl, then the __chapter__ line. Check that the file parses line by line and has the right number of lines before you finish.

When finished, reply with: how many items you reviewed, how many findings at each severity, and your impression of the questions and of the criteria, in under 150 words.
`;
writeFileSync(join(dst, "agent-prompt.txt"), prompt, "utf8");
console.log(`Staged ${count} file(s) in ${dst}`);
console.log(`Agent prompt: ${join(dst, "agent-prompt.txt")}`);
console.log(`Expected output: ${out}`);
console.log(`Then: node tools/ingest.mjs --round ${round} --auditor ${auditor} --from "${out}"`);
