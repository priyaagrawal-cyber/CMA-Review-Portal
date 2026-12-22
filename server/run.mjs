// Run the repository's own tools as child processes, and rebuild the portal.
// Every action the portal offers is one of the tools the Academic Lead already uses from
// Claude Code, so the two ways of working stay identical.

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function makeRunner(repoDir) {
  const node = process.execPath;
  // Preview of a new portal version (PORTAL_PREVIEW=1): its own tools, the live repository's data.
  const toolsRoot = process.env.PORTAL_PREVIEW === "1" ? join(dirname(fileURLToPath(import.meta.url)), "..") : repoDir;
  const previewEnv = process.env.PORTAL_PREVIEW === "1" ? { REVIEW_ROOT: repoDir } : {};

  const run = (script, args = [], extraEnv = {}) => new Promise((resolve, reject) => {
    execFile(node, [join(toolsRoot, "tools", script), ...args], { cwd: repoDir, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, ...previewEnv, ...extraEnv }, timeout: 45 * 60 * 1000 },
      (err, stdout, stderr) => {
        const out = { code: err ? (err.code ?? 1) : 0, stdout: String(stdout || ""), stderr: String(stderr || "") };
        if (out.code !== 0) { const e = new Error(`${script} failed: ${(out.stderr || out.stdout).trim().slice(0, 2000)}`); e.out = out; reject(e); }
        else resolve(out);
      });
  });

  let ledger = null;
  const loadLedger = () => {
    try { ledger = JSON.parse(readFileSync(join(repoDir, "dist", "ledger.json"), "utf8")); } catch { ledger = null; }
    return ledger;
  };

  const rebuild = async () => { await run("build-site.mjs"); return loadLedger(); };

  return {
    run, rebuild, loadLedger,
    get ledger() { return ledger || loadLedger(); },
    chapterByKey: (key) => (ledger || loadLedger())?.chapters.find((c) => c.key === key) || null,
    chapterOfRound: (round) => {
      const L = ledger || loadLedger();
      const R = L?.rounds[round];
      if (!R || !R.subject) return null;
      return L.chapters.find((c) => c.level === R.level && c.subject === R.subject && c.chapter_no === R.chapter_no) || null;
    },
  };
}
