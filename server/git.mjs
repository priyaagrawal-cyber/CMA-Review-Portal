// Git for the server: one queue, so two people acting at once never collide.
// The working copy is the record; every action ends in a commit under the actor's name,
// pushed to GitHub when a remote is configured.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";

const exec = (cmd, args, cwd) => new Promise((resolve) => {
  execFile(cmd, args, { cwd, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (err, stdout, stderr) => {
    resolve({ code: err ? (err.code ?? 1) : 0, stdout: String(stdout || ""), stderr: String(stderr || "") });
  });
});

export class Repo {
  constructor(dir) {
    this.dir = dir;
    this.queue = Promise.resolve();
    this.hasRemote = false;
    this.readOnly = false;
  }

  // Run fn while holding the repo lock.
  locked(fn) {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => {});
    return next;
  }

  git(...args) { return exec("git", args, this.dir); }

  async init() {
    if (!existsSync(this.dir) || !(await this.git("rev-parse", "--is-inside-work-tree")).stdout.trim()) {
      // No Git here (for example the hosted service before its GitHub token exists): serve read-only.
      this.readOnly = true;
      return;
    }
    const r = await this.git("remote");
    this.hasRemote = r.stdout.trim().length > 0;
    await this.git("config", "pull.rebase", "true");
    await this.git("config", "rebase.autoStash", "true");
    // A rebase (pull before acting, or after a rejected push) rewrites the portal's own commits and
    // needs a committer. The container has no Git identity, so without this the rebase stops half
    // way and the portal's rulings never reach GitHub.
    if (!(await this.git("config", "user.email")).stdout.trim()) {
      await this.git("config", "user.name", "CMA academic review portal");
      await this.git("config", "user.email", "portal@cma-academic-review");
    }
    await this.abortStuckRebase();
  }

  // Never leave the working copy in the middle of a rebase: undo it, keeping the portal's commits.
  async abortStuckRebase() {
    const dir = (await this.git("rev-parse", "--git-dir")).stdout.trim();
    const gitDir = isAbsolute(dir) ? dir : join(this.dir, dir);
    if (existsSync(join(gitDir, "rebase-merge")) || existsSync(join(gitDir, "rebase-apply"))) {
      console.error("Undoing an unfinished rebase");
      await this.git("rebase", "--abort");
    }
  }

  async pullRebase() {
    const r = await this.git("pull", "--rebase", "--autostash");
    if (r.code !== 0) { console.error("pull --rebase failed:", (r.stdout + r.stderr).slice(0, 400)); await this.abortStuckRebase(); }
    return r;
  }

  // Bring the working copy up to date before acting. Local-only repos skip this.
  async sync() {
    if (this.readOnly) throw Object.assign(new Error("The hosted portal has no access to the Git repository yet (the GitHub token is not set), so nothing can be saved. Ask the owner."), { status: 503 });
    if (!this.hasRemote) return { ok: true, skipped: true };
    const r = await this.pullRebase();
    return { ok: r.code === 0, out: r.stdout + r.stderr };
  }

  async commit(message, user) {
    if (this.readOnly) return { ok: false, out: "read-only" };
    await this.git("add", "-A");
    const status = await this.git("status", "--porcelain");
    if (!status.stdout.trim()) return { ok: true, nothing: true };
    const author = `${user.name || user.id} <${user.email}>`;
    const r = await this.git("-c", "user.name=CMA academic review portal", "-c", "user.email=portal@cma-academic-review", "commit", "-q", `--author=${author}`, "-m", message);
    if (r.code !== 0) return { ok: false, out: r.stdout + r.stderr };
    const sha = (await this.git("rev-parse", "--short", "HEAD")).stdout.trim();
    return { ok: true, sha };
  }

  async push() {
    if (this.readOnly || !this.hasRemote) return { ok: true, skipped: true };
    let r = await this.git("push", "-q");
    if (r.code !== 0) {
      // Someone pushed meanwhile: rebase on top and try once more.
      await this.pullRebase();
      r = await this.git("push", "-q");
    }
    return { ok: r.code === 0, out: r.stdout + r.stderr };
  }

  // Undo uncommitted changes to the given paths (used when a server-side edit fails validation).
  async restore(paths) {
    if (!paths.length) return;
    await this.git("checkout", "--", ...paths);
  }

  async head() { return this.readOnly ? "read-only" : (await this.git("rev-parse", "--short", "HEAD")).stdout.trim(); }
}

// Clone the repository into dir when the container starts with a remote configured.
export async function ensureClone(remote, dir, token) {
  if (existsSync(dir)) return;
  const url = token ? remote.replace("https://", `https://x-access-token:${token}@`) : remote;
  const r = await exec("git", ["clone", "-q", url, dir], process.cwd());
  if (r.code !== 0) throw new Error(`clone failed: ${r.stderr}`);
}
