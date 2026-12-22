// The multi-user Review Portal server.
//
//   node server/app.mjs
//
// Serves the built portal (dist/), adds sign-in and the actions a reviewer takes in the
// browser, and keeps the Git working copy as the record. Environment:
//   PORT               default 8080
//   REPO_DIR           the working copy to serve and act on; default: this repository
//   GIT_REMOTE         if set and REPO_DIR does not exist, clone it there at start (with GIT_TOKEN)
//   AUTH_MODE          dev | google | iap           (see server/auth.mjs)
//   GOOGLE_CLIENT_ID   for AUTH_MODE=google
//   SESSION_SECRET     random string; sessions reset when it changes
//   OWNER_EMAILS       comma-separated; these sign in as owner the first time
//   DB                 file | firestore              (see server/store.mjs)
//   ANTHROPIC_API_KEY  lets the portal run audits and apply fixes itself
//   AUDIT_MODEL        default claude-opus-5-5

import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import { existsSync, readFileSync, symlinkSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { authMode, can, emailFromRequest, makeSession, resolveUser, sessionCookie, verifyGoogleToken } from "./auth.mjs";
import { Repo, ensureClone } from "./git.mjs";
import { openStore } from "./store.mjs";
import { makeRunner } from "./run.mjs";
import { makeActions } from "./actions.mjs";
import { copyDoor, initIap } from "./iap.mjs";

// A secret that is still a placeholder counts as absent.
for (const k of ["ANTHROPIC_API_KEY", "GIT_TOKEN"]) if (!process.env[k] || process.env[k] === "unset") delete process.env[k];

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = join(HERE, "..");
let REPO_DIR = process.env.REPO_DIR || APP_ROOT;
const PORT = Number(process.env.PORT || 8080);
const TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json; charset=utf-8", ".css": "text/css", ".js": "text/javascript; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".jsonl": "application/x-ndjson; charset=utf-8" };

if (process.env.GIT_REMOTE && !existsSync(REPO_DIR)) {
  console.log(`Cloning ${process.env.GIT_REMOTE.replace(/\/\/.*@/, "//")} into ${REPO_DIR}`);
  try { await ensureClone(process.env.GIT_REMOTE, REPO_DIR, process.env.GIT_TOKEN); }
  catch (e) { console.error(`Clone failed (${e.message.slice(0, 200)}). Serving the uploaded copy read-only.`); REPO_DIR = APP_ROOT; }
}
if (REPO_DIR !== APP_ROOT && !existsSync(join(REPO_DIR, "node_modules")) && existsSync(join(APP_ROOT, "node_modules"))) {
  try { symlinkSync(join(APP_ROOT, "node_modules"), join(REPO_DIR, "node_modules"), "dir"); } catch { /* fine */ }
}

const store = await openStore({ varDir: join(REPO_DIR, "var") });
const repo = new Repo(REPO_DIR);
await repo.init();
const runner = makeRunner(REPO_DIR);
console.log("Building the portal…");
await runner.rebuild();
await initIap();
if (process.env.PORTAL_PREVIEW === "1" && process.env.IAP_COPY_FROM)
  copyDoor(process.env.IAP_COPY_FROM).then((r) => console.log("Preview door copied from the live portal:", JSON.stringify(r))).catch((e) => console.error("Preview door not copied:", e.message));
const actions = await makeActions({ store, repo, runner, repoDir: REPO_DIR });
const DIST = join(REPO_DIR, "dist");
const PUBLIC = join(HERE, "public");

const send = (res, status, body, type = "application/json; charset=utf-8", headers = {}) => {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", ...headers });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const readBody = (req) => new Promise((resolve, reject) => {
  let size = 0; const chunks = [];
  req.on("data", (c) => { size += c.length; if (size > 25 * 1024 * 1024) { reject(new Error("Too large")); req.destroy(); } else chunks.push(c); });
  req.on("end", () => { const s = Buffer.concat(chunks).toString("utf8"); try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error("Bad JSON")); } });
  req.on("error", reject);
});
// Pages and lists are large text (a module page can be several MB): compressed when the browser accepts it.
const file = async (res, path, extraType, req) => {
  try {
    const body = await readFile(path);
    const type = extraType || TYPES[extname(path)] || "application/octet-stream";
    if (req && body.length > 20000 && /\bgzip\b/.test(req.headers["accept-encoding"] || "") && /^(text|application\/json)/.test(type)) { send(res, 200, gzipSync(body, { level: 6 }), type, { "content-encoding": "gzip", vary: "accept-encoding" }); return true; }
    send(res, 200, body, type); return true;
  }
  catch { return false; }
};

const api = {
  "GET /api/me": (u) => actions.me(u),
  "GET /api/team": (u) => actions.team(u),
  "POST /api/users": (u, b) => actions.addUser(u, b),
  "DELETE /api/users": (u, b, q) => actions.removeUser(u, q.get("email")),
  "POST /api/assign": (u, b) => actions.assign(u, b),
  "POST /api/decide": (u, b) => actions.decide(u, b),
  "POST /api/decide-many": (u, b) => actions.decideMany(u, b),
  "GET /api/question": (u, b, q) => actions.question(u, q.get("id")),
  "POST /api/propose": (u, b) => actions.propose(u, b),
  "GET /api/proposals": (u, b, q) => actions.proposals(u, q.get("chapter")),
  "POST /api/edit": (u, b) => actions.edit(u, b),
  "POST /api/ca-check": (u, b) => actions.caCheck(u, b),
  "POST /api/ca-checks": (u, b) => actions.caChecks(u, b),
  "POST /api/ca-note": (u, b) => actions.caNote(u, b),
  "GET /api/videos": (u) => actions.videos(u),
  "POST /api/video-check": (u, b) => actions.videoCheck(u, b),
  "POST /api/video-paper": (u, b) => actions.videoPaper(u, b),
  "GET /api/features": (u) => actions.features(u),
  "POST /api/feature-check": (u, b) => actions.featureCheck(u, b),
  "POST /api/feature-paper": (u, b) => actions.featurePaper(u, b),
  "POST /api/feature-forca": (u, b) => actions.featureForCa(u, b),
  "GET /api/changes": (u, b, q) => actions.changes(u, q.get("all") === "1"),
  "POST /api/reopen": (u, b) => actions.reopen(u, b),
  "POST /api/remove/request": (u, b) => actions.removeRequest(u, b),
  "POST /api/remove/approve": (u, b) => actions.removeApprove(u, b),
  "POST /api/relocate": (u, b) => actions.relocate(u, b),
  "POST /api/move": (u, b) => actions.moveQuestion(u, b),
  "POST /api/place/suggest": (u, b) => actions.placeSuggest(u, b),
  "POST /api/place/approve": (u, b) => actions.placeApprove(u, b),
  "POST /api/proposals/apply": (u, b) => actions.applyProposal(u, b.id),
  "POST /api/proposals/withdraw": (u, b) => actions.withdrawProposal(u, b.id),
  "POST /api/audit": (u, b) => actions.audit(u, b),
  "POST /api/apply": (u, b) => actions.applyDecisions(u, b),
  "POST /api/mark-applied": (u, b) => actions.markApplied(u, b),
  "POST /api/start-stage": (u, b) => actions.startStage(u, b),
  "POST /api/run-model": (u, b) => actions.runModel(u, b),
  "POST /api/regive": (u, b) => actions.regiveClaude(u, b),
  "POST /api/status": (u, b) => actions.setStatus(u, b),
  "POST /api/pack": (u, b) => actions.pack(u, b),
  "POST /api/upload": (u, b) => actions.upload(u, b),
  "POST /api/request-signoff": (u, b) => actions.requestSignoff(u, b),
  "POST /api/signoff": (u, b) => actions.signoff(u, b),
  "POST /api/send-back": (u, b) => actions.sendBack(u, b),
  "POST /api/suggest-criteria": (u, b) => actions.suggestCriteria(u, b),
  "GET /api/jobs": (u, b, q) => actions.listJobs(q.get("chapter")),
  "GET /api/log": (u, b, q) => actions.recentLog(u, q.get("chapter")),
  "GET /api/live": (u, b, q) => actions.live(u, q.get("rounds")),
  "GET /api/lost": (u) => actions.lostRulings(u),
  "POST /api/lost/reapply": (u) => actions.reapplyLost(u),
};

createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  let path = decodeURIComponent(url.pathname);
  try {
    // ---- Sign in / out -------------------------------------------------------------------
    if (path === "/login" && authMode() === "iap") { res.writeHead(302, { location: "/" }).end(); return; }
    if (path === "/login") {
      const html = readFileSync(join(PUBLIC, "login.html"), "utf8")
        .replace("__MODE__", authMode()).replace("__CLIENT_ID__", process.env.GOOGLE_CLIENT_ID || "")
        .replace("__USERS__", authMode() === "dev" ? JSON.stringify((await store.list("users")).map((u) => ({ email: u.email, name: u.name, role: u.role }))) : "[]")
        .replace("__OWNERS__", JSON.stringify((process.env.OWNER_EMAILS || "").split(/[,\s]+/).filter(Boolean)));
      return send(res, 200, html, TYPES[".html"]);
    }
    if (path === "/auth/google" && req.method === "POST") {
      const { credential } = await readBody(req);
      const g = await verifyGoogleToken(credential);
      await resolveUser(store, g.email, g.name);
      return send(res, 200, { ok: true, email: g.email }, undefined, { "set-cookie": sessionCookie(makeSession(g.email), req) });
    }
    if (path === "/auth/dev" && authMode() === "dev") {
      const email = (url.searchParams.get("email") || "").toLowerCase();
      if (!email) return send(res, 400, { error: "email?" });
      await resolveUser(store, email);
      res.writeHead(302, { location: url.searchParams.get("next") || "/", "set-cookie": sessionCookie(makeSession(email), req) }).end();
      return;
    }
    if (path === "/auth/logout") {
      // Behind IAP the Google session belongs to the proxy: ask it to clear its cookie, then Google shows the account chooser.
      const to = authMode() === "iap" ? "/?gcp-iap-mode=CLEAR_LOGIN_COOKIE" : "/login";
      res.writeHead(302, { location: to, "set-cookie": sessionCookie("", req) }).end();
      return;
    }
    if (path === "/portal.js") return (await file(res, join(PUBLIC, "portal.js"))) || send(res, 404, "Not found", "text/plain");
    if (path === "/healthz") return send(res, 200, { ok: true, head: await repo.head() });

    // ---- Everything else needs a signed-in member ---------------------------------------------
    const email = emailFromRequest(req);
    const user = await resolveUser(store, email);
    if (!user) {
      if (path.startsWith("/api/")) return send(res, 401, { error: "Sign in" });
      res.writeHead(302, { location: `/login?next=${encodeURIComponent(req.url)}` }).end();
      return;
    }
    if (!can.read(user)) {
      if (path.startsWith("/api/")) return send(res, 403, { error: "not-a-member", email: user.email });
      return send(res, 403, `<!doctype html><meta charset="utf-8"><body style="font:16px system-ui;max-width:40rem;margin:60px auto"><h1>Not a member yet</h1><p>You are signed in as <b>${user.email}</b>, but this address is not on the review team. Ask the owner to add it, then <a href="/">try again</a>. <a href="/auth/logout">Sign out</a>.</p>`, TYPES[".html"]);
    }

    if (path.startsWith("/api/")) {
      const handler = api[`${req.method} ${path}`];
      // The preview shows the new look on live data; it saves nothing. Reading calls still work.
      if (process.env.PORTAL_PREVIEW === "1" && req.method !== "GET" && path !== "/api/ca-checks") return send(res, 403, { error: "This is the preview of the new look: nothing is saved here. Make rulings and checks on the live portal." });
      if (!handler) return send(res, 404, { error: "No such API" });
      const body = req.method === "GET" ? {} : await readBody(req);
      try { return send(res, 200, await handler(user, body, url.searchParams)); }
      catch (e) { return send(res, e.status || 500, { error: e.message || String(e) }); }
    }

    // Cross-check pack files, from the round's browser folder.
    if (path.startsWith("/packs/")) {
      const [, , round, name] = path.split("/");
      if (!round || !name || /[\\/]/.test(round) || /[\\/]/.test(name)) return send(res, 400, "Bad path", "text/plain");
      const p = join(REPO_DIR, "review", "rounds", round, "browser", name);
      return (await file(res, p, name.endsWith(".html") ? TYPES[".html"] : undefined)) || send(res, 404, "Not found", "text/plain");
    }

    // The built portal.
    if (path.endsWith("/")) path += "index.html";
    const target = normalize(join(DIST, path));
    if (!target.startsWith(DIST)) return send(res, 403, "Forbidden", "text/plain");
    // While a rebuild swaps dist.next in for dist, a page is briefly in dist.next or dist.old.
    const rel = target.slice(DIST.length);
    for (const p of [target, DIST + ".next" + rel, DIST + ".old" + rel, target]) if (await file(res, p, undefined, req)) return;
    send(res, 404, "Not found", "text/plain");
  } catch (e) {
    send(res, e.status || 500, path.startsWith("/api/") ? { error: e.message } : `Error: ${e.message}`, path.startsWith("/api/") ? undefined : "text/plain");
  }
}).listen(PORT, () => console.log(`Review portal at http://localhost:${PORT}/  (auth: ${authMode()}, db: ${process.env.DB || "file"}, repo: ${REPO_DIR})`));

// Cloud Run stops an instance with SIGTERM (new revision, or idle): push what is not on GitHub yet.
process.once("SIGTERM", async () => {
  console.log("SIGTERM: pushing before shutdown");
  try { const p = await actions.flushNow(); if (p && !p.ok) console.error("push failed:", (p.out || "").slice(0, 300)); }
  catch (e) { console.error("push failed:", e.message); }
  process.exit(0);
});
