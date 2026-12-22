// What a signed-in person can do from the browser, with the permission check for each.
// Every action runs the same tool the Academic Lead would run from Claude Code, then rebuilds
// the portal and commits under the actor's name. Long actions (audits, applying fixes) run as
// jobs, one at a time, and the module page shows their progress.

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { can } from "./auth.mjs";
import { iapManaged, setDoor } from "./iap.mjs";
import { modelEnv, modelsAvailable } from "./keys.mjs";
import { tmpdir } from "node:os";
import { copyFileSync, rmSync } from "node:fs";
import { newId, now } from "./store.mjs";

const AUDITORS = ["gpt", "gemini"];
const MODEL = { claude: "Claude", gemini: "Gemini", gpt: "ChatGPT" };
const today = () => new Date().toISOString().slice(0, 10);

class Forbidden extends Error { constructor(m = "Not allowed") { super(m); this.status = 403; } }
class BadRequest extends Error { constructor(m) { super(m); this.status = 400; } }

export async function makeActions({ store, repo, runner, repoDir }) {
  const lib = await import(pathToFileURL(join(repoDir, "tools", "lib.mjs")).href);
  const checks = await import(pathToFileURL(join(repoDir, "tools", "checks.mjs")).href);
  const decisionsLib = await import(pathToFileURL(join(repoDir, "tools", "decisions.mjs")).href);
  // A question Claude moved out of a module is still reviewed there (tools/relocate.mjs).
  const homeOf = (it) => { const p = join(repoDir, "review", "relocations.json"); const r = existsSync(p) ? JSON.parse(readFileSync(p, "utf8"))[it.id] : null; return r && r.status !== "rejected" ? `${r.from.level}|${r.from.subject}|${r.from.chapter}` : lib.chapterKey(it); };
  const placeArg = (to) => (to ? `${to.level}|${to.subject}|${to.chapter}` : "none");
  const ROUNDS = join(repoDir, "review", "rounds");
  const caFile = join(repoDir, "review", "ca-checks.json");
  const readCaChecks = () => (existsSync(caFile) ? JSON.parse(readFileSync(caFile, "utf8")) : {});
  // CMA notes: a CMA's short note on a question ("Not a problem", "Option C needs a second look").
  const noteFile = join(repoDir, "review", "ca-notes.json");
  // Videos (tools/portal-v2-videos.mjs). Any reviewer may check a video; the lead decides papers.
  const videoFiles = () => ({ list: join(repoDir, "review", "videos", "ca.json"), checks: join(repoDir, "review", "videos", "checks.json"), release: join(repoDir, "review", "videos", "release.json") });
  const readJ = (p, d = {}) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : d);
  const writeSorted = (p, o) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]])), null, 2) + "\n", "utf8"); };
  const canVideo = (u) => ["owner", "lead", "reviewer"].includes(u.role);
  // Features (tools/portal-v2-features.mjs): the same random-sample checks, a module as the item.
  const featureFiles = () => ({ dir: join(repoDir, "review", "features"), checks: join(repoDir, "review", "features", "checks.json"), release: join(repoDir, "review", "features", "release.json"), forca: join(repoDir, "review", "features", "for-ca.json") });
  const featureConfig = async () => (await import(pathToFileURL(join(repoDir, "tools", "features-config.mjs")).href)).FEATURES;
  // The module as the built page shows it (dist/features/<feature>.json), so a check records what the reviewer saw.
  const featureItem = (fid, id) => readJ(join(repoDir, "dist", "features", `${fid}.json`), { items: [] }).items.find((x) => x.id === id);
  const readCaNotes = () => (existsSync(noteFile) ? JSON.parse(readFileSync(noteFile, "utf8")) : {});

  const assignments = async () => {
    const out = {};
    for (const a of await store.list("assignments")) out[a.chapter] = a.emails || [];
    return out;
  };
  const log = (user, action, chapter, detail = "") =>
    store.put("log", newId("log"), { when: now(), who: user.email, who_id: user.id, action, chapter: chapter || "", detail: String(detail).slice(0, 500) });

  const requireChapter = (key) => {
    const ch = runner.chapterByKey(key);
    if (!ch) throw new BadRequest(`Unknown module: ${key}`);
    return ch;
  };
  const mustAct = async (user, chapterKey) => {
    if (!can.act(user, chapterKey, await assignments())) throw new Forbidden("This module is not assigned to you");
  };
  // Rulings on a round's findings: allowed on the round's module, or, for questions a reviewer
  // moved to another module (review/moves.json), on the module each of them sits in now,
  // where their findings are ruled.
  const mustActRound = async (user, ch, round, ids) => {
    const a = await assignments();
    if (can.act(user, ch.key, a)) return;
    const mp = join(repoDir, "review", "moves.json");
    const moved = existsSync(mp) ? JSON.parse(readFileSync(mp, "utf8")) : {};
    const ds = roundOk(round) ? decisionsLib.readDecisions(join(ROUNDS, round, "decisions.md")) : new Map();
    const qids = [...new Set((ids || []).map((x) => ds.get(x)?.item_id))];
    const items = qids.length && qids.every((q) => q && moved[q]) ? lib.loadItems() : [];
    const keys = qids.map((q) => items.find((it) => it.id === q)).map((it) => it && lib.chapterKey(it));
    if (keys.length && keys.every((k) => k && k !== ch.key && can.act(user, k, a))) return;
    throw new Forbidden("This module is not assigned to you");
  };

  // Commit the working copy after an action, rebuild, push. Never throws on push failure.
  // Rebuilds run one at a time, outside the Git lock, so a rebuild never makes a click wait.
  // Clicks made while a rebuild runs share one follow-up rebuild instead of queueing one each.
  let building = Promise.resolve(), queued = null;
  const rebuildSerial = () => queued || (queued = building = building.catch(() => {}).then(() => { queued = null; return runner.rebuild(); }));
  const finish = async (message, user) => {
    const c = await repo.commit(message, user);
    await rebuildSerial();
    const p = await repo.push();
    return { commit: c.sha || null, pushed: p.ok && !p.skipped, push_error: p.ok ? null : (p.out || "").slice(0, 300) };
  };
  // For quick, frequent actions (rulings, edits): commit now and answer at once; rebuild the portal
  // and push a moment later, once for a burst of clicks. The page updates itself meanwhile.
  let pending = null;
  const flushLater = () => {
    clearTimeout(pending);
    pending = setTimeout(() => {
      pending = null;
      // Push first (seconds), so a ruling is safe on GitHub before the slower rebuild; the rebuild
      // then also picks up anything the push pulled in from others.
      repo.locked(() => repo.push())
        .then((p) => { if (p && !p.ok) console.error("push failed:", (p.out || "").slice(0, 300)); })
        .catch((e) => console.error("push failed:", e.message))
        .then(() => rebuildSerial())
        .catch((e) => console.error("background rebuild failed:", e.message));
    }, 1000);
  };
  const flushNow = async () => { clearTimeout(pending); pending = null; return repo.locked(() => repo.push()); };

  // Bring the working copy up to date now and then (others push from Claude Code or another
  // instance); rebuild the pages when that brought something new.
  let lastSync = 0;
  const freshen = async () => {
    if (Date.now() - lastSync < 30000) return;
    lastSync = Date.now();
    const changed = await repo.locked(async () => { const before = await repo.head(); await repo.sync().catch(() => {}); return (await repo.head()) !== before; });
    if (changed) rebuildSerial().catch((e) => console.error("background rebuild failed:", e.message));
  };
  const roundOk = (r) => typeof r === "string" && /^[\w.-]+$/.test(r) && existsSync(join(ROUNDS, r, "decisions.md"));
  const finishFast = async (message, user) => {
    const c = await repo.commit(message, user);
    flushLater();
    return { commit: c.sha || null, queued: true };
  };

  // Validation gate: the change must not add a structural problem. Pre-existing problems are tolerated.
  const problemCount = async (level) => {
    try { const r = await runner.run("validate.mjs", ["--level", level]); return Number(/(\d+) problem/.exec(r.stdout)?.[1] || 0); }
    catch (e) { return Number(/(\d+) problem/.exec(e.out?.stdout || "")?.[1] || 999); }
  };

  // ---- Jobs ----------------------------------------------------------------------------
  const jobs = new Map(); // in memory, mirrored to the store
  const setJob = async (job, patch) => { Object.assign(job, patch, { updated: now() }); await store.put("jobs", job.id, job); return job; };
  // A job holds the Git lock throughout, unless it is started { unlocked: true }: then it takes the
  // lock itself for the steps that touch the working copy, so others can rule meanwhile.
  const startJob = (kind, user, chapter, fn, { unlocked = false, extra = {} } = {}) => {
    const job = { id: newId("job"), kind, ...extra, chapter: chapter?.key || "", chapter_label: chapter ? `${chapter.subject} · ${chapter.chapter}` : "", by: user.email, started: now(), status: "queued", steps: [], error: null };
    jobs.set(job.id, job);
    store.put("jobs", job.id, job);
    const step = async (text) => { job.steps.push(`${new Date().toISOString().slice(11, 19)} ${text}`); await setJob(job, {}); };
    const body = async () => {
      await setJob(job, { status: "running" });
      try { await fn(step); await setJob(job, { status: "done", finished: now() }); }
      catch (e) { await setJob(job, { status: "failed", finished: now(), error: String(e.message || e).slice(0, 2000) }); }
    };
    if (unlocked) body(); else repo.locked(body);
    return job;
  };
  const listJobs = async (chapterKey) => {
    const all = [...jobs.values()];
    // A job left "running" in the store by an earlier instance of the portal was cut off by a restart.
    const fromStore = all.length ? [] : (await store.list("jobs")).map((j) => (j.status === "running" || j.status === "queued") ? { ...j, status: "failed", error: "The portal restarted while this was running. Start it again." } : j);
    return [...all, ...fromStore].filter((j) => !chapterKey || j.chapter === chapterKey).sort((a, b) => b.started.localeCompare(a.started)).slice(0, 20);
  };

  // Which rounds belong to a module (by manifest), newest first.
  const roundsOf = (ch) => readdirSync(ROUNDS).filter((r) => existsSync(join(ROUNDS, r, "manifest.json")))
    .map((r) => ({ r, m: JSON.parse(readFileSync(join(ROUNDS, r, "manifest.json"), "utf8")) }))
    .filter(({ m }) => m.level === ch.level && m.subject === ch.subject && m.chapter_no === ch.chapter_no)
    .sort((a, b) => b.m.created_on.localeCompare(a.m.created_on) || b.r.localeCompare(a.r));

  // New round(s) for one model at the module's next stage. Returns the new round names.
  const makeRounds = async (ch, auditor) => {
    const before = new Set(roundsOf(ch).map((x) => x.r));
    const made = await runner.run("make-round.mjs", ["--level", ch.level, "--subject", ch.subject, "--chapter", String(ch.chapter_no), "--auditor", auditor]);
    const rounds = roundsOf(ch).map((x) => x.r).filter((r) => !before.has(r));
    if (!rounds.length) throw new Error(`make-round produced no new round: ${made.stdout.slice(0, 300)}`);
    return rounds;
  };

  // The Claude stage: audit the waiting Claude round(s) if there are any, else make them; then ingest.
  const auditSteps = async (ch, user, step) => {
    // Only rounds still waiting for their audit (a supplement round can sit beside audited ones).
    let rounds = ch.next?.action === "run-claude" ? ch.current_rounds.filter((r) => !existsSync(join(ROUNDS, r, "findings", "claude.jsonl"))) : [];
    if (!rounds.length) { await step("Making the round and fetching the ICMAI material"); rounds = await makeRounds(ch, "claude"); }
    for (const r of rounds) {
      await step(`Claude is auditing ${r}`);
      await runner.run("audit-api.mjs", ["--round", r]);
      await step(`Ingesting ${r}`);
      const ing = await runner.run("ingest.mjs", ["--round", r, "--auditor", "claude"]);
      await step(ing.stdout.trim().split("\n").slice(0, 2).join(" · "));
    }
    return rounds;
  };

  return {
    Forbidden, BadRequest, assignments, listJobs, roundsOf,

    async me(user) {
      const asg = await assignments();
      const mine = Object.entries(asg).filter(([, emails]) => emails.includes(user.email)).map(([k]) => k);
      const all = await listJobs();
      const running = all.filter((j) => j.status === "running" || j.status === "queued");
      const requests = can.signoff(user) ? await store.list("signoff_requests", { status: "open" }) : [];
      return {
        user: { email: user.email, id: user.id, name: user.name, role: user.role },
        assignments: mine, all_assignments: can.assign(user) ? asg : undefined,
        config: { audit_available: Boolean(process.env.ANTHROPIC_API_KEY), models: await modelsAvailable(), has_remote: repo.hasRemote, read_only: repo.readOnly, iap_managed: iapManaged(), preview: process.env.PORTAL_PREVIEW === "1" },
        jobs: running, model_jobs: all.filter((j) => j.kind === "model"), signoff_requests: requests,
      };
    },

    // ---- Team -------------------------------------------------------------------------
    async team(user) {
      if (!can.assign(user)) throw new Forbidden();
      return { users: await store.list("users"), assignments: await assignments(), log: (await store.list("log")).sort((a, b) => b.when.localeCompare(a.when)).slice(0, 100) };
    },
    async addUser(user, { email, name, id, role }) {
      if (!can.manageUsers(user)) throw new Forbidden("Only the owner adds people");
      email = String(email || "").trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new BadRequest("Give an email address");
      if (!["owner", "lead", "reviewer", "viewer"].includes(role)) throw new BadRequest("Role must be owner, lead, reviewer or viewer");
      id = String(id || email.split("@")[0]).toLowerCase().replace(/[^a-z0-9-]/g, "");
      const doc = await store.put("users", email, { email, name: String(name || id).trim(), id, role, added_by: user.email, added_on: today() });
      let door = "not managed here";
      if (iapManaged()) { try { const r = await setDoor(email, true); door = r.changed ? "granted" : "already allowed"; } catch (e) { door = `failed: ${e.message}`; } }
      await log(user, "add-user", "", `${email} as ${role}; Google access ${door}`);
      return { ...doc, door };
    },
    async removeUser(user, email) {
      if (!can.manageUsers(user)) throw new Forbidden();
      if (email === user.email) throw new BadRequest("You cannot remove yourself");
      await store.del("users", email);
      let door = "not managed here";
      if (iapManaged()) { try { const r = await setDoor(email, false); door = r.changed ? "revoked" : "was not allowed"; } catch (e) { door = `failed: ${e.message}`; } }
      await log(user, "remove-user", "", `${email}; Google access ${door}`);
      return { ok: true, door };
    },
    async assign(user, { chapter, emails }) {
      if (!can.assign(user)) throw new Forbidden();
      requireChapter(chapter);
      const list = [...new Set((emails || []).map((e) => String(e).toLowerCase()))];
      await store.put("assignments", chapter.replace(/[^a-z0-9]+/gi, "-").toLowerCase(), { chapter, emails: list, by: user.email, on: today() });
      await log(user, "assign", chapter, list.join(", ") || "nobody");
      return { chapter, emails: list };
    },

    // ---- Rulings ----------------------------------------------------------------------
    async decide(user, { round, ids, decision, note, criteria }) {
      const ch = runner.chapterOfRound(round);
      if (!ch) throw new BadRequest(`Unknown round: ${round}`);
      await mustActRound(user, ch, round, ids);
      if (!Array.isArray(ids) || !ids.length) throw new BadRequest("No finding ids");
      if (!["accept", "reject", "modify"].includes(decision)) throw new BadRequest("Decision must be accept, reject or modify");
      if (decision === "modify" && !String(note || "").trim()) throw new BadRequest("A modify needs a note saying what to do instead");
      return repo.locked(async () => {
        await repo.sync();
        const args = ["--round", round, "--id", ids.join(","), "--decision", decision, "--by", user.id];
        if (note) args.push("--note", String(note).trim());
        if (criteria) args.push("--criteria", String(criteria).trim());
        const r = await runner.run("decide.mjs", args);
        const open = Number(/(\d+) of \d+ still open/.exec(r.stdout)?.[1] ?? -1);
        await log(user, `decide:${decision}`, ch.key, ids.join(", "));
        const f = await finishFast(`${ch.subject} ch ${ch.chapter_no}: ${decision} ${ids.join(", ")} (${user.id})`, user);
        // Accepted as beyond the ICMAI material: Claude decides where the question belongs, in the
        // background, and moves it there (Intermediate or Final), or drops it when it belongs to neither.
        if (decision === "accept" && process.env.ANTHROPIC_API_KEY) {
          const ds = decisionsLib.readDecisions(join(ROUNDS, round, "decisions.md"));
          for (const id of ids) { const d = ds.get(id); if (d && d.criterion_id === decisionsLib.BEYOND) this.placeSuggest(user, { id: d.item_id }, { auto: true }).catch((e) => console.error(`placement for ${d.item_id} failed: ${e.message}`)); }
        }
        return { ok: true, open, ...f };
      });
    },

    // ---- Beyond the ICMAI material: where the question goes ---------------------------------
    // Ask Claude (API) where the question belongs; the call runs outside the Git lock, the
    // suggestion is recorded inside it.
    // With auto (on Accept) the suggestion is carried out at once, with no approval on Reviewed.
    async placeSuggest(user, { id }, { auto = false } = {}) {
      const it = lib.loadItems().find((q) => q.id === id);
      if (!it) throw new BadRequest("Unknown question");
      await mustAct(user, homeOf(it));
      if (!process.env.ANTHROPIC_API_KEY) throw new BadRequest("Suggestions from the portal need the Claude API key on the server. Choose the place yourself, or ask in Claude Code: \"Place the beyond-ICMAI questions\".");
      const r = await runner.run("place-beyond.mjs", ["--suggest", "--ids", id, "--json"]);
      const line = r.stdout.trim().split("\n").filter((l) => l.startsWith("{")).pop();
      if (!line) throw new BadRequest(`No suggestion: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
      const s = JSON.parse(line);
      return repo.locked(async () => {
        await repo.sync();
        if (auto) {
          // The accept may have been undone, or the question placed, while Claude was deciding.
          const now = lib.loadItems().find((q) => q.id === id);
          const accepted = now && !now.dropped && lib.chapterKey(now) === lib.chapterKey(it) &&
            requireChapter(homeOf(it)).current_rounds.some((round) => [...decisionsLib.readDecisions(join(ROUNDS, round, "decisions.md")).values()].some((d) => d.item_id === id && d.criterion_id === decisionsLib.BEYOND && /^accept/i.test(d.decision)));
          if (!accepted) return { ok: true, skipped: true };
        }
        await runner.run("place-beyond.mjs", ["--set", id, "--to", placeArg(s.to), "--reason", s.reason || "", "--by", "claude"]);
        if (auto) {
          await runner.run("place-beyond.mjs", ["--approve", id, "--by", `claude (accepted by ${user.id})`]);
          await log(user, s.to ? "place-move" : "place-drop", homeOf(it), `${id} → ${placeArg(s.to)} (decided by Claude)`);
          const f = await finishFast(s.to
            ? `${it.subject} ${it.chapter}: Claude moved ${id} to ${s.to.level} | ${s.to.subject} | ${s.to.chapter} (beyond the ICMAI ${it.level} material; accepted by ${user.id})`
            : `${it.subject} ${it.chapter}: Claude removed ${id} from the question bank, beyond the ICMAI material at every level (accepted by ${user.id})`, user);
          return { ok: true, moved: s.to, reason: s.reason, ...f };
        }
        await log(user, "place-suggest", homeOf(it), `${id}: ${placeArg(s.to)}`);
        const f = await finishFast(`${it.subject} ${it.chapter}: where ${id} belongs, suggested by Claude: ${placeArg(s.to)}`, user);
        return { ok: true, suggested: s.to, reason: s.reason, ...f };
      });
    },
    // Approve a placement: move the question to the chosen module of Intermediate or Final, or
    // with to = null drop it (in no question bank).
    async placeApprove(user, { id, to }) {
      const it = lib.loadItems().find((q) => q.id === id);
      if (!it) throw new BadRequest("Unknown question");
      await mustAct(user, homeOf(it));
      if (to !== null && !(to && to.level && to.subject && to.chapter)) throw new BadRequest("Choose a module, or Not in any level");
      return repo.locked(async () => {
        await repo.sync();
        let r;
        try { r = await runner.run("place-beyond.mjs", ["--approve", id, "--by", user.id, "--to", placeArg(to)]); }
        catch (e) { throw new BadRequest((e.out?.stderr || e.message).trim().slice(0, 300)); }
        await log(user, to ? "place-move" : "place-drop", homeOf(it), `${id} → ${placeArg(to)}`);
        const f = await finishFast(to ? `${it.subject} ${it.chapter}: move ${id} to ${to.level} | ${to.subject} | ${to.chapter} (beyond the ICMAI ${it.level} material; ${user.id})` : `${it.subject} ${it.chapter}: drop ${id}, beyond the ICMAI material at every level (${user.id})`, user);
        return { ok: true, message: r.stdout.trim().split("\n")[0], ...f };
      });
    },

    // ---- Remove a question from the question bank -------------------------------------------
    // Asked on To rule: its open findings are ruled "remove" with the reason, so it moves to Reviewed.
    async removeRequest(user, { chapter, id, reason }) {
      const ch = requireChapter(chapter);
      await mustAct(user, ch.key);
      reason = String(reason || "").trim();
      if (!reason) throw new BadRequest("Give a reason for removing the question");
      return repo.locked(async () => {
        await repo.sync();
        const ruled = [];
        for (const round of ch.current_rounds) {
          const ids = [...decisionsLib.readDecisions(join(ROUNDS, round, "decisions.md")).values()].filter((d) => d.item_id === id && !d.decision).map((d) => d.id);
          if (!ids.length) continue;
          await runner.run("decide.mjs", ["--round", round, "--id", ids.join(","), "--only-open", "--decision", "remove", "--by", user.id, "--note", reason]);
          ruled.push(...ids.map((dec) => ({ round, dec })));
        }
        if (!ruled.length) throw new BadRequest("This question has no open findings to rule");
        await log(user, "remove-request", ch.key, `${id}: ${reason}`);
        const f = await finishFast(`${ch.subject} ch ${ch.chapter_no}: ask to remove ${id} from the question bank (${user.id}): ${reason}`.slice(0, 300), user);
        return { ok: true, ruled, ...f };
      });
    },
    // Approved on Reviewed: the question is dropped from the question bank (its record stays).
    async removeApprove(user, { id }) {
      const it = lib.loadItems().find((q) => q.id === id);
      if (!it) throw new BadRequest("Unknown question");
      const ch = requireChapter(homeOf(it));
      await mustAct(user, ch.key);
      return repo.locked(async () => {
        await repo.sync();
        const asks = ch.current_rounds.flatMap((round) => [...decisionsLib.readDecisions(join(ROUNDS, round, "decisions.md")).values()].filter((d) => d.item_id === id && /^remove/i.test(d.decision)));
        if (!asks.length) throw new BadRequest("Nobody asked to remove this question");
        const placement = await import(pathToFileURL(join(repoDir, "tools", "placement.mjs")).href + `?t=${Date.now()}`);
        try { placement.removeQuestion(id, asks[0].note, asks[0].by, user.id); }
        catch (e) { throw new BadRequest(e.message); }
        await log(user, "remove-approve", ch.key, `${id}: ${asks[0].note}`);
        const f = await finishFast(`${ch.subject} ch ${ch.chapter_no}: remove ${id} from the question bank, asked by ${asks[0].by}, approved by ${user.id}`, user);
        return { ok: true, ...f };
      });
    },

    // ---- Relocations: questions Claude moved to another module or level, or removed -------------
    // Accept keeps the change; Reject puts the question back where it was (tools/relocate.mjs).
    async relocate(user, { id, verdict }) {
      if (!["accept", "reject"].includes(verdict)) throw new BadRequest("Accept or reject");
      const it = lib.loadItems().find((q) => q.id === id);
      if (!it) throw new BadRequest("Unknown question");
      const ch = requireChapter(homeOf(it));
      await mustAct(user, ch.key);
      return repo.locked(async () => {
        await repo.sync();
        let r;
        try { r = await runner.run("relocate.mjs", [`--${verdict}`, id, "--by", user.id]); }
        catch (e) { throw new BadRequest((e.out?.stderr || e.message).trim().slice(0, 300)); }
        await log(user, `relocate-${verdict}`, ch.key, id);
        const f = await finishFast(`${ch.subject} ch ${ch.chapter_no}: ${verdict} Claude's ${it.dropped ? "removal" : "move"} of ${id} (${user.id})`, user);
        return { ok: true, message: r.stdout.trim().split("\n")[0], ...f };
      });
    },

    // ---- Move a to-rule question to another module of the same subject (tools/move.mjs) ------
    // Only the question's place changes; its open findings stay open, to be ruled in the new module.
    async moveQuestion(user, { id, to }) {
      const it = lib.loadItems().find((q) => q.id === id);
      if (!it) throw new BadRequest("Unknown question");
      if (it.dropped) throw new BadRequest("This question has left the question bank");
      const here = requireChapter(lib.chapterKey(it));
      await mustAct(user, here.key);
      const dest = requireChapter(String(to || ""));
      if (dest.level !== here.level || dest.subject !== here.subject) throw new BadRequest("Choose a module of the same subject");
      if (dest.key === here.key) throw new BadRequest("The question is in that module already");
      // To rule questions only: it must have an open finding at the current stage, here or (moved
      // before) in the module it came from.
      const mp = join(repoDir, "review", "moves.json");
      const m = (existsSync(mp) ? JSON.parse(readFileSync(mp, "utf8")) : {})[id];
      const origin = m ? runner.chapterByKey(`${m.from.level}|${m.from.subject}|${m.from.chapter}`) : null;
      const rounds = [...here.current_rounds, ...(origin?.current_rounds || [])];
      const open = rounds.some((round) => roundOk(round) && [...decisionsLib.readDecisions(join(ROUNDS, round, "decisions.md")).values()].some((d) => d.item_id === id && !d.decision));
      if (!open || (here.hold_rulings && !m)) throw new BadRequest("Only a question on To rule (with a finding still to rule) can be moved");
      return repo.locked(async () => {
        await repo.sync();
        let r;
        try { r = await runner.run("move.mjs", ["--id", id, "--to", dest.key, "--by", user.id]); }
        catch (e) { throw new BadRequest((e.out?.stderr || e.message).trim().slice(0, 300)); }
        await log(user, "move", here.key, `${id} → ${dest.key}`);
        const f = await finishFast(`${it.subject}: move ${id} from ch ${here.chapter_no} to ch ${dest.chapter_no} (${user.id}); the question is unchanged`, user);
        return { ok: true, message: r.stdout.trim().split("\n")[0], to: { key: dest.key, chapter: dest.chapter, chapter_no: dest.chapter_no }, ...f };
      });
    },

    // Clear rulings so the findings are open again (the Reviewed tab's "Change ruling").
    // decide.mjs refuses once the round's fixes are applied.
    async reopen(user, { round, ids }) {
      const ch = runner.chapterOfRound(round);
      if (!ch) throw new BadRequest(`Unknown round: ${round}`);
      await mustActRound(user, ch, round, ids);
      ids = (Array.isArray(ids) ? ids : []).map(String).filter((x) => /^d-[0-9a-f]+$/.test(x));
      if (!ids.length) throw new BadRequest("No finding ids");
      return repo.locked(async () => {
        await repo.sync();
        let r;
        try { r = await runner.run("decide.mjs", ["--round", round, "--reopen", "--id", ids.join(",")]); }
        catch (e) { throw new BadRequest((e.out?.stderr || e.message).trim().slice(0, 300)); }
        const open = Number(/(\d+) of \d+ open/.exec(r.stdout)?.[1] ?? -1);
        await log(user, "reopen", ch.key, ids.join(", "));
        const f = await finishFast(`${ch.subject} ch ${ch.chapter_no}: reopen ${ids.join(", ")} (${user.id})`, user);
        return { ok: true, open, ...f };
      });
    },

    // One ruling for findings across many rounds, in one commit (the Beyond ICMAI page's "Keep all").
    // Only findings still open are ruled; anything already decided is left as it is.
    async decideMany(user, { batches, decision, note }) {
      if (!Array.isArray(batches) || !batches.length) throw new BadRequest("Nothing to rule on");
      if (!["accept", "reject"].includes(decision)) throw new BadRequest("Decision must be accept or reject");
      if (decision === "modify" && !String(note || "").trim()) throw new BadRequest("A modify needs a note saying what to do instead");
      const work = [];
      for (const b of batches) {
        const ch = runner.chapterOfRound(b.round);
        if (!ch) throw new BadRequest(`Unknown round: ${b.round}`);
        await mustActRound(user, ch, b.round, b.ids);
        const ids = (b.ids || []).map(String).filter((x) => /^d-[0-9a-f]+$/.test(x));
        if (ids.length) work.push({ round: b.round, ids, ch });
      }
      if (!work.length) throw new BadRequest("No finding ids");
      return repo.locked(async () => {
        await repo.sync();
        let recorded = 0;
        for (const w of work) {
          const args = ["--round", w.round, "--id", w.ids.join(","), "--only-open", "--decision", decision, "--by", user.id];
          if (note) args.push("--note", String(note).trim());
          const r = await runner.run("decide.mjs", args);
          recorded += Number(/^(\d+) ruling/m.exec(r.stdout)?.[1] || 0);
        }
        await log(user, `decide-many:${decision}`, "", `${recorded} finding(s) in ${work.length} round(s)`);
        const f = await finishFast(`${recorded} finding(s) ${decision}ed in ${work.length} round(s) (${user.id}): ${String(note || "").slice(0, 80)}`, user);
        return { ok: true, recorded, rounds: work.length, ...f };
      });
    },

    // ---- Direct edits to a question, as proposals -----------------------------------------
    async question(user, id) {
      const it = lib.loadItems().find((q) => q.id === id);
      if (!it) throw new BadRequest("Unknown question");
      const proposals = (await store.list("proposals", { question: id })).sort((a, b) => b.created.localeCompare(a.created));
      return { question: it, file: relative(repoDir, it.__file), chapter: homeOf(it), proposals, can_act: can.act(user, homeOf(it), await assignments()) };
    },
    async propose(user, { id, fields, reason }) {
      const it = lib.loadItems().find((q) => q.id === id);
      if (!it) throw new BadRequest("Unknown question");
      const key = homeOf(it);
      await mustAct(user, key);
      if (!String(reason || "").trim()) throw new BadRequest("Say why");
      const allowed = ["stem", "options", "solution", "difficulty", "concept_id", "concept", "unit"];
      const clean = {};
      for (const k of allowed) if (fields && k in fields) clean[k] = fields[k];
      if (clean.options) {
        if (!Array.isArray(clean.options) || clean.options.length !== it.options.length) throw new BadRequest("Keep the same number of options");
        if (clean.options.filter((o) => o.correct).length !== 1) throw new BadRequest("Exactly one option must be the key");
        for (const o of clean.options) { if (!o.text?.trim() || !o.why?.trim()) throw new BadRequest("Every option needs text and a why"); if (!o.correct && !o.misconception?.trim()) throw new BadRequest("Every wrong option needs a misconception"); }
      }
      if ("difficulty" in clean && ![1, 2, 3].includes(Number(clean.difficulty))) throw new BadRequest("Difficulty is 1, 2 or 3");
      if ("difficulty" in clean) clean.difficulty = Number(clean.difficulty);
      const changedKeys = Object.keys(clean).filter((k) => JSON.stringify(clean[k]) !== JSON.stringify(it[k]));
      if (!changedKeys.length) throw new BadRequest("Nothing changed");
      const doc = await store.put("proposals", newId("prop"), { question: id, chapter: key, fields: Object.fromEntries(changedKeys.map((k) => [k, clean[k]])), reason: String(reason).trim(), by: user.email, by_id: user.id, created: now(), status: "pending" });
      await log(user, "propose", key, `${id}: ${changedKeys.join(", ")}`);
      return doc;
    },
    async proposals(user, chapter) {
      return (await store.list("proposals", chapter ? { chapter } : {})).sort((a, b) => b.created.localeCompare(a.created));
    },
    async withdrawProposal(user, pid) {
      const p = await store.get("proposals", pid);
      if (!p) throw new BadRequest("Unknown proposal");
      if (p.by !== user.email && !can.assign(user)) throw new Forbidden();
      if (p.status !== "pending") throw new BadRequest("Already settled");
      await store.put("proposals", pid, { ...p, status: "withdrawn", settled_by: user.email, settled: now() });
      return { ok: true };
    },
    // Apply a proposed edit. Only the edited question is checked: the edit must not add a structure
    // problem it did not already have (the same rule validate.mjs applies). With `modify`, the
    // finding is ruled "modify" in the same step and the same commit.
    async applyProposal(user, pid, modify) {
      const p = await store.get("proposals", pid);
      if (!p || p.status !== "pending") throw new BadRequest("Not a pending proposal");
      await mustAct(user, p.chapter);
      const ch = requireChapter(p.chapter);
      return repo.locked(async () => {
        await repo.sync();
        const it = lib.loadItems().find((q) => q.id === p.question);
        if (!it) throw new BadRequest("The question no longer exists");
        const arr = JSON.parse(readFileSync(it.__file, "utf8"));
        const i = arr.findIndex((q) => q.id === p.question);
        const next = { ...arr[i], ...p.fields };
        const had = new Set(checks.problemsOf(arr[i]));
        const added = checks.problemsOf(next).filter((x) => !had.has(x));
        if (added.length) throw new BadRequest(`Not saved: ${added.join("; ")}`);
        arr[i] = next;
        writeFileSync(it.__file, JSON.stringify(arr, null, 2) + "\n", "utf8");
        let open = -1;
        if (modify) {
          try {
            const r = await runner.run("decide.mjs", ["--round", modify.round, "--id", modify.dec, "--decision", "modify", "--by", user.id, "--note", modify.note]);
            open = Number(/(\d+) of \d+ still open/.exec(r.stdout)?.[1] ?? -1);
          } catch (e) {
            await repo.restore([relative(repoDir, it.__file)]);
            throw new BadRequest(`Not saved: the Modify ruling could not be recorded (${(e.out?.stderr || e.message).trim().slice(0, 200)})`);
          }
        }
        await store.put("proposals", pid, { ...p, status: "applied", settled_by: user.email, settled: now() });
        await log(user, modify ? "modify-edit" : "apply-proposal", p.chapter, `${p.question}: ${Object.keys(p.fields).join(", ")}${modify ? ` · ${modify.dec}` : ""}`);
        const what = `edit ${p.question} (${Object.keys(p.fields).join(", ")})`;
        const f = await finishFast(modify
          ? `${ch.subject} ch ${ch.chapter_no}: modify ${modify.dec} by editing ${p.question} (${Object.keys(p.fields).join(", ")}) (${user.id})`
          : `${ch.subject} ch ${ch.chapter_no}: ${what}; proposed by ${p.by_id}, applied by ${user.id}: ${p.reason}`, user);
        return { ok: true, ...f, open, question: next };
      });
    },
    // Edit a question in place: record it as a proposal and apply it at once, in one step.
    // The same checks hold (permission, option rules, the validation gate); the proposal stays
    // as the record of who changed what and why.
    // With `modify: { round, dec }` (the Modify button), the finding is then ruled "modify" with a
    // note saying the change is already made, so "Apply the accepted fixes" leaves it alone.
    async edit(user, { id, fields, reason, modify }) {
      reason = String(reason || "").trim();
      let mod = null;
      if (modify) {
        const ch = runner.chapterOfRound(modify.round);
        if (!ch) throw new BadRequest(`Unknown round: ${modify.round}`);
        await mustActRound(user, ch, modify.round, [modify.dec]);
        if (!/^d-[0-9a-f]+$/.test(String(modify.dec || ""))) throw new BadRequest("No finding id");
        mod = { round: modify.round, dec: modify.dec, note: `Already changed directly in the question by ${user.id}${reason ? ` (${reason})` : ""}; make no further change for this finding.` };
      }
      const p = await this.propose(user, { id, fields, reason: reason || (modify ? `Modify ${modify.dec}` : "Edited in place") });
      try { return { ...(await this.applyProposal(user, p.id, mod)), note: mod?.note }; }
      catch (e) {
        await store.put("proposals", p.id, { ...p, status: "withdrawn", settled_by: user.email, settled: now(), error: String(e.message || e).slice(0, 300) });
        throw e;
      }
    },

    // ---- Checked by CMA: a person's spot check of a question, after the models -----------------
    // review/ca-checks.json holds, per question, who checked it, when, and the question's
    // fingerprint then; a later edit to the question shows as "edited since the CMA check".
    async caChecks(user, { ids }) {
      if (!can.read(user)) throw new Forbidden();
      ids = [...new Set((Array.isArray(ids) ? ids : []).map(String))].slice(0, 2000);
      const all = readCaChecks(), notes = readCaNotes();
      const items = new Map(lib.loadItems().filter((q) => ids.includes(q.id)).map((q) => [q.id, q]));
      const asg = await assignments();
      const out = {};
      for (const id of ids) {
        const it = items.get(id);
        if (!it) continue;
        const r = all[id];
        out[id] = { check: r ? { ...r, edited: r.hash !== lib.questionHash(it) } : null, note: notes[id] || null, can: can.act(user, homeOf(it), asg) };
      }
      return { me: user.id, lead: can.assign(user), checks: out };
    },
    async caCheck(user, { ids, undo }) {
      if (!Array.isArray(ids) || !ids.length || ids.length > 200) throw new BadRequest("Give the question ids (up to 200)");
      const found = new Map(lib.loadItems().filter((q) => ids.includes(q.id)).map((q) => [q.id, q]));
      for (const id of ids) { if (!found.has(id)) throw new BadRequest(`Unknown question: ${id}`); await mustAct(user, homeOf(found.get(id))); }
      return repo.locked(async () => {
        await repo.sync();
        const items = new Map(lib.loadItems().filter((q) => ids.includes(q.id)).map((q) => [q.id, q]));
        const all = readCaChecks();
        for (const id of ids) {
          if (undo) {
            if (all[id] && all[id].by !== user.id && !can.assign(user)) throw new Forbidden(`Only ${all[id].name || all[id].by} or the Academic Lead can undo this check`);
            delete all[id];
          } else all[id] = { by: user.id, name: user.name || user.id, on: today(), when: now(), hash: lib.questionHash(items.get(id)) };
        }
        writeFileSync(caFile, JSON.stringify(Object.fromEntries(Object.keys(all).sort().map((k) => [k, all[k]])), null, 2) + "\n", "utf8");
        const key = homeOf(items.get(ids[0]));
        const ch = runner.chapterByKey(key);
        await log(user, undo ? "ca-uncheck" : "ca-check", key, ids.join(", "));
        const f = await finishFast(`${ch ? `${ch.subject} ch ${ch.chapter_no}: ` : ""}${undo ? "undo Checked by CMA on" : "checked by CMA:"} ${ids.join(", ")} (${user.id})`, user);
        return { ok: true, checks: Object.fromEntries(ids.map((id) => [id, all[id] ? { ...all[id], edited: false } : null])), ...f };
      });
    },

    // One CMA note per question; an empty text removes it. Same rights as Checked by CMA.
    async caNote(user, { id, text }) {
      id = String(id || ""); text = String(text || "").trim().slice(0, 600);
      const it = lib.loadItems().find((q) => q.id === id);
      if (!it) throw new BadRequest(`Unknown question: ${id}`);
      await mustAct(user, homeOf(it));
      return repo.locked(async () => {
        await repo.sync();
        const all = readCaNotes();
        if (text) all[id] = { by: user.id, name: user.name || user.id, on: today(), when: now(), text };
        else delete all[id];
        writeFileSync(noteFile, JSON.stringify(Object.fromEntries(Object.keys(all).sort().map((k) => [k, all[k]])), null, 2) + "\n", "utf8");
        const key = homeOf(it), ch = runner.chapterByKey(key);
        await log(user, "ca-note", key, `${id}: ${text}`);
        const f = await finishFast(`${ch ? `${ch.subject} ch ${ch.chapter_no}: ` : ""}CMA note on ${id}${text ? "" : " removed"} (${user.id})`, user);
        return { ok: true, note: all[id] || null, ...f };
      });
    },

    // ---- Videos: the subject specialist's random-sample checks (tools/portal-v2-videos.mjs) ------
    async videos(user) {
      if (!can.read(user)) throw new Forbidden();
      const f = videoFiles();
      return { me: user.id, can: canVideo(user), lead: can.assign(user), checks: readJ(f.checks), release: readJ(f.release) };
    },
    async videoCheck(user, { id, d, note }) {
      if (!canVideo(user)) throw new Forbidden("Only reviewers can check videos");
      id = String(id || ""); d = String(d || ""); note = String(note || "").trim().slice(0, 600);
      if (d && !["good", "bad"].includes(d)) throw new BadRequest("Good or Not good");
      const f = videoFiles();
      const v = readJ(f.list, { videos: [] }).videos.find((x) => x.id === id);
      if (!v) throw new BadRequest(`Unknown video: ${id}`);
      return repo.locked(async () => {
        await repo.sync();
        const all = readJ(f.checks);
        if (!d) {
          if (all[id] && all[id].by !== user.id && !can.assign(user)) throw new Forbidden(`Only ${all[id].name || all[id].by} or the Academic Lead can undo this check`);
          delete all[id];
        } else all[id] = { d, note, by: user.id, name: user.name || user.id, on: today(), when: now() };
        writeSorted(f.checks, all);
        await log(user, "video-check", `${v.lv}|${v.su}|${v.cn}`, `${id}: ${d || "undo"} ${note}`);
        const r = await finishFast(`Videos, ${v.lv} ${v.su}${v.se ? ` ${v.se.split(":")[0]}` : ""} ch ${v.cn}: ${id} ${d === "good" ? "good" : d === "bad" ? "not good" : "check undone"} (${user.id})`, user);
        return { ok: true, checks: all, ...r };
      });
    },
    async videoPaper(user, { paper, act }) {
      if (!can.assign(user)) throw new Forbidden("Only the Academic Lead decides this");
      paper = String(paper || "");
      if (!/^(Foundation|Intermediate|Final)\|\d+$/.test(paper)) throw new BadRequest("Unknown paper");
      if (!["more", "release", "unrelease"].includes(act)) throw new BadRequest("Unknown step");
      const f = videoFiles();
      return repo.locked(async () => {
        await repo.sync();
        const all = readJ(f.release), x = all[paper] || {};
        if (act === "more") x.extra = (x.extra || 0) + 5;
        if (act === "release") x.released = { by: user.id, name: user.name || user.id, on: today() };
        if (act === "unrelease") delete x.released;
        all[paper] = x;
        writeSorted(f.release, all);
        await log(user, "video-paper", paper, act);
        const r = await finishFast(`Videos, ${paper.replace("|", " paper ")}: ${act === "more" ? "5 more in the random sample" : act === "release" ? "released for upload" : "release undone"} (${user.id})`, user);
        return { ok: true, release: all, ...r };
      });
    },

    // ---- Features: random-sample checks of the website's module features, and the For CMA rulings ------
    async features(user) {
      if (!can.read(user)) throw new Forbidden();
      const f = featureFiles();
      return { me: user.id, can: canVideo(user), lead: can.assign(user), checks: readJ(f.checks), release: readJ(f.release), forca: readJ(f.forca) };
    },
    async featureCheck(user, { id, d, note }) {
      if (!canVideo(user)) throw new Forbidden("Only reviewers can check features");
      id = String(id || ""); d = String(d || ""); note = String(note || "").trim().slice(0, 1000);
      if (d && !["good", "change"].includes(d)) throw new BadRequest("Good or Needs change");
      if (d === "change" && !note) throw new BadRequest("Say in the note what needs to change");
      const fid = id.split("|")[0];
      const F = (await featureConfig()).find((x) => x.id === fid);
      const it = F && featureItem(fid, id);
      if (!it) throw new BadRequest(`Unknown module: ${id}`);
      if (d && !it.made) throw new BadRequest("This module is not ready yet");
      const f = featureFiles();
      return repo.locked(async () => {
        await repo.sync();
        const all = readJ(f.checks);
        if (!d) {
          if (all[id] && all[id].by !== user.id && !can.assign(user)) throw new Forbidden(`Only ${all[id].name || all[id].by} or the Academic Lead can undo this check`);
          delete all[id];
        } else all[id] = { d, note, h: it.h || "", by: user.id, name: user.name || user.id, on: today(), when: now() };
        writeSorted(f.checks, all);
        await log(user, "feature-check", `${it.lv}|${it.su}|${it.cn}`, `${id}: ${d || "undo"} ${note}`);
        const r = await finishFast(`Features, ${F.title}, ${it.lv} ${it.su} ch ${it.cn}: ${d === "good" ? "good" : d === "change" ? "needs change" : "check undone"} (${user.id})`, user);
        return { ok: true, checks: all, ...r };
      });
    },
    async featurePaper(user, { f: fid, paper, act }) {
      if (!can.assign(user)) throw new Forbidden("Only the Academic Lead decides this");
      paper = String(paper || ""); fid = String(fid || "");
      const F = (await featureConfig()).find((x) => x.id === fid);
      if (!F) throw new BadRequest("Unknown feature");
      if (!/^(Foundation|Intermediate|Final)\|\d+$/.test(paper)) throw new BadRequest("Unknown paper");
      if (!["more", "release", "unrelease"].includes(act)) throw new BadRequest("Unknown step");
      const f = featureFiles(), key = `${fid}|${paper}`;
      return repo.locked(async () => {
        await repo.sync();
        const all = readJ(f.release), x = all[key] || {};
        if (act === "more") x.extra = (x.extra || 0) + 5;
        if (act === "release") x.released = { by: user.id, name: user.name || user.id, on: today() };
        if (act === "unrelease") delete x.released;
        all[key] = x;
        writeSorted(f.release, all);
        await log(user, "feature-paper", key, act);
        const r = await finishFast(`Features, ${F.title}, ${paper.replace("|", " paper ")}: ${act === "more" ? "5 more in the random sample" : act === "release" ? "released" : "release undone"} (${user.id})`, user);
        return { ok: true, release: all, ...r };
      });
    },
    async featureForCa(user, { k, r, note }) {
      if (!canVideo(user)) throw new Forbidden("Only reviewers can rule on these points");
      k = String(k || ""); r = String(r || ""); note = String(note || "").trim().slice(0, 1000);
      if (r && !["keep", "change", "other"].includes(r)) throw new BadRequest("Keep, Change or Other");
      if (r === "other" && !note) throw new BadRequest("Say in the note what should happen");
      // The point, in the For CMA list of whichever feature has it (sheets, How to get these marks, Past ICMAI questions).
      let pt = null, FT = null;
      for (const F of (await featureConfig()).filter((x) => x.forCa)) { pt = readJ(join(repoDir, "dist", "features", `${F.id}-forca.json`), []).find((x) => x.k === k); if (pt) { FT = F; break; } }
      if (!pt) throw new BadRequest(`Unknown point: ${k}`);
      const f = featureFiles();
      return repo.locked(async () => {
        await repo.sync();
        const all = readJ(f.forca);
        if (!r) {
          if (all[k] && all[k].by !== user.id && !can.assign(user)) throw new Forbidden(`Only ${all[k].name || all[k].by} or the Academic Lead can undo this ruling`);
          delete all[k];
        } else all[k] = { r, note, by: user.id, name: user.name || user.id, on: today(), when: now() };
        writeSorted(f.forca, all);
        await log(user, "feature-forca", `${pt.lv}|${pt.su}|${pt.cn}`, `${k}: ${r || "undo"} ${note}`);
        const res = await finishFast(`Features, ${FT.title} For CMA, ${pt.lv} ${pt.su} ch ${pt.cn} ${pt.id}: ${r ? { keep: `keep the ${FT.noun}`, change: "change as ChatGPT says", other: "other" }[r] : "ruling undone"} (${user.id})`, user);
        return { ok: true, forca: all, ...res };
      });
    },

    // My changes and Changes by reviewer. Everyone sees their own; only the owner sees everyone's.
    async changes(user, all) {
      if (!can.read(user)) throw new Forbidden();
      const p = join(repoDir, "dist", "changes.json");
      const rows = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : [];
      if (all) { if (user.role !== "owner") throw new Forbidden("Shown only to the owner"); return { rows }; }
      return { rows: rows.filter((r) => r.u === user.id) };
    },

    // ---- Audits and fixes, as jobs ---------------------------------------------------------
    async audit(user, { chapter }) {
      const ch = requireChapter(chapter);
      await mustAct(user, ch.key);
      if (!["audit", "run-claude"].includes(ch.next?.action) && !(ch.stage === "sign-off" && ch.step === "gpt"))
        throw new BadRequest(`This module's next step is "${ch.next?.text}", not a Claude audit`);
      if (!process.env.ANTHROPIC_API_KEY) throw new BadRequest("Audits from the browser need the Claude API key on the server; ask the owner");
      await log(user, "audit", ch.key, "started");
      return startJob("audit", user, ch, async (step) => {
        await repo.sync();
        const rounds = await auditSteps(ch, user, step);
        await step("Rebuilding and committing");
        await finish(`${ch.subject} ch ${ch.chapter_no}: Claude audit ${rounds.join(", ")} (started by ${user.id})`, user);
      });
    },
    async applyDecisions(user, { chapter }) {
      const ch = requireChapter(chapter);
      await mustAct(user, ch.key);
      if (!process.env.ANTHROPIC_API_KEY) throw new BadRequest("Applying fixes from the browser needs the Claude API key on the server. Make the edits with Edit on each question, then use \"Mark the fixes as applied\"");
      if (ch.stage !== "fixing") throw new BadRequest(`Nothing to apply: the module is at "${ch.stage_label}"`);
      await log(user, "apply-decisions", ch.key, ch.current_rounds.join(", "));
      return startJob("apply", user, ch, async (step) => {
        await repo.sync();
        const before = await problemCount(ch.level);
        for (const r of ch.current_rounds) {
          await step(`Applying the accepted rulings of ${r}`);
          const out = await runner.run("apply-decisions.mjs", ["--round", r, "--by", user.id]);
          await step(out.stdout.trim().split("\n").slice(-1)[0]);
        }
        const after = await problemCount(ch.level);
        if (after > before) {
          const st = await repo.git("status", "--porcelain");
          await repo.restore(st.stdout.split("\n").map((l) => l.slice(3).trim()).filter((p) => p.startsWith("content/") || p.endsWith("applied.json")));
          throw new Error(`The edits broke a structure rule (${before} → ${after} problems); content restored`);
        }
        await step("Rebuilding and committing");
        await finish(`${ch.subject} ch ${ch.chapter_no}: apply the accepted fixes of ${ch.current_rounds.join(", ")} (${user.id})`, user);
      });
    },
    // The fixes were made by hand (Edit on each question) or by Claude Code: record it.
    async markApplied(user, { chapter, note }) {
      const ch = requireChapter(chapter);
      await mustAct(user, ch.key);
      if (ch.stage !== "fixing") throw new BadRequest(`Nothing waiting to be applied: the module is at "${ch.stage_label}"`);
      return repo.locked(async () => {
        await repo.sync();
        for (const r of ch.current_rounds) await runner.run("apply-decisions.mjs", ["--round", r, "--mark-only", "--by", user.id, ...(note ? ["--note", String(note)] : [])]);
        await log(user, "mark-applied", ch.key, ch.current_rounds.join(", "));
        const f = await finish(`${ch.subject} ch ${ch.chapter_no}: fixes of ${ch.current_rounds.join(", ")} marked as applied (${user.id})`, user);
        return { ok: true, ...f };
      });
    },

    // ---- The next model's stage: Gemini after Claude, ChatGPT after Gemini ----------------
    async startStage(user, { chapter, auditor }) {
      const ch = requireChapter(chapter);
      await mustAct(user, ch.key);
      if (!AUDITORS.includes(auditor)) throw new BadRequest("The stage must be gemini or gpt");
      if (!(ch.next?.action === "start" && ch.next.auditor === auditor)) throw new BadRequest(`This module's next step is "${ch.next?.text}", not the ${MODEL[auditor]} stage`);
      return repo.locked(async () => {
        await repo.sync();
        const rounds = await makeRounds(ch, auditor);
        for (const r of rounds) await runner.run("pack-browser.mjs", ["--round", r]);
        await log(user, `start:${auditor}`, ch.key, rounds.join(", "));
        const f = await finish(`${ch.subject} ch ${ch.chapter_no}: start the ${MODEL[auditor]} stage (${rounds.join(", ")}) (${user.id})`, user);
        const packs = rounds.map((r) => ({ round: r, files: readdirSync(join(ROUNDS, r, "browser")).sort().map((n) => ({ name: n, url: `/packs/${encodeURIComponent(r)}/${encodeURIComponent(n)}` })) }));
        return { ok: true, rounds, packs, ...f };
      });
    },
    // ---- Run Gemini / Run ChatGPT: the next model's stage done by the portal through the API ----
    // The tracker's button. It makes the stage's round (or takes the one already waiting for an
    // upload), sends the pack to the model's API, and ingests the reply, so the findings land in
    // To rule with nobody handling a file. The model sees exactly the browser pack: nothing else.
    //
    // When it shows: once the module has left To rule and its fixes are applied. The Academic Lead
    // and the owner also get it as soon as every finding is ruled (owner's decision, 18 Nov 2026):
    // then the accepted fixes are applied first, by Claude, and the model checks the fixed questions.
    async runModel(user, { chapter, auditor }) {
      const ch = requireChapter(chapter);
      await mustAct(user, ch.key);
      if (!AUDITORS.includes(auditor)) throw new BadRequest("The model must be gemini or gpt");
      const name = MODEL[auditor];
      const nextModel = { claude: "gemini", gemini: "gpt" }[ch.step];
      let mode = null;
      if (ch.next?.action === "start" && ch.next.auditor === auditor) mode = "start";
      else if (ch.next?.action === "upload" && ch.next.auditor === auditor) mode = "waiting";
      else if (ch.next?.action === "apply" && nextModel === auditor && can.signoff(user)) mode = "apply";
      if (!mode) throw new BadRequest(`This module's next step is "${ch.next?.text}", not the ${name} stage`);
      if (mode === "apply" && !process.env.ANTHROPIC_API_KEY) throw new BadRequest("Applying the accepted fixes first needs the Claude API key on the server");
      const env = await modelEnv(auditor);
      if (!Object.keys(env).length) throw new BadRequest(`The ${name} API key is not set up yet; ask the owner. Meanwhile the ${name} pack can still be run by hand.`);
      if ([...jobs.values()].some((j) => j.chapter === ch.key && (j.status === "running" || j.status === "queued"))) throw new BadRequest("Something is already running for this module; wait for it to finish");
      await log(user, `run:${auditor}`, ch.key, mode);
      const label = `${ch.subject} ch ${ch.chapter_no}`;
      return startJob("model", user, ch, async (step) => {
        // 1. In the lock: apply the fixes if needed, make the round, commit it.
        const rounds = await repo.locked(async () => {
          await repo.sync();
          if (mode === "apply") {
            const before = await problemCount(ch.level);
            // Undo a half-done or rejected apply: the questions back as they were, no applied.json.
            const undo = async () => {
              const st = await repo.git("status", "--porcelain");
              const paths = st.stdout.split("\n").map((l) => l.slice(3).trim()).filter(Boolean);
              await repo.restore(paths.filter((p) => p.startsWith("content/")));
              for (const p of paths.filter((p) => p.endsWith("applied.json"))) rmSync(join(repoDir, p), { force: true });
            };
            try {
              for (const r of ch.current_rounds) {
                await step(`Claude is applying the accepted fixes of ${r}`);
                const out = await runner.run("apply-decisions.mjs", ["--round", r, "--by", user.id]);
                await step(out.stdout.trim().split("\n").slice(-1)[0]);
              }
            } catch (e) { await undo(); throw new Error(`Claude could not apply the fixes, so nothing was changed and ${name} was not run: ${String(e.message).slice(0, 600)}`); }
            const after = await problemCount(ch.level);
            if (after > before) {
              await undo();
              throw new Error(`Applying the fixes broke a structure rule (${before} → ${after} problems), so nothing was changed and ${name} was not run. Apply the fixes from the module page instead.`);
            }
            await repo.commit(`${label}: apply the accepted fixes of ${ch.current_rounds.join(", ")} before ${name} (${user.id})`, user);
          }
          let rs;
          if (mode === "waiting") rs = ch.current_rounds.filter((r) => { const m = JSON.parse(readFileSync(join(ROUNDS, r, "manifest.json"), "utf8")); return m.auditor === auditor && !existsSync(join(ROUNDS, r, `summary-${auditor}.json`)); });
          else { await step(`Making the ${name} round from the questions as they stand now`); rs = await makeRounds(ch, auditor); }
          if (!rs.length) throw new Error(`No ${name} round is waiting in this module`);
          // The browser pack too, so the round can still be run by hand; it also fetches the ICMAI material.
          for (const r of rs) await runner.run("pack-browser.mjs", ["--round", r]);
          await repo.commit(`${label}: ${name} round ${rs.join(", ")} for the API run (${user.id})`, user);
          return rs;
        });
        await repo.locked(() => repo.push()).catch(() => {});
        rebuildSerial().catch(() => {});

        // 2. Outside the lock: the model works (often 10 to 30 minutes); others keep ruling.
        const results = [];
        for (const r of rounds) {
          const out = join(tmpdir(), `model-${auditor}-${r}-${Date.now()}`);
          await step(`${name} is auditing ${r}. This usually takes 10 to 30 minutes; you can leave this page.`);
          try {
            const a = await runner.run("audit-api.mjs", ["--round", r, "--auditor", auditor, "--out-dir", out], env);
            await step(a.stdout.trim().split("\n")[0]);
            results.push({ r, out });
          } catch (e) {
            rmSync(out, { recursive: true, force: true });
            throw new Error(`${name} could not finish ${r}: ${(e.out?.stderr || e.message).trim().slice(0, 800)}. The round is kept; click Run ${name} again to retry, or run the pack by hand.`);
          }
        }

        // 3. In the lock: move the replies into the rounds, ingest, commit and push.
        await repo.locked(async () => {
          await repo.sync();
          for (const { r, out } of results) {
            const dir = join(ROUNDS, r);
            mkdirSync(join(dir, "findings"), { recursive: true });
            const file = join(dir, "findings", `${auditor}.jsonl`);
            copyFileSync(join(out, `${auditor}.jsonl`), file);
            if (existsSync(join(out, `usage-${auditor}.json`))) copyFileSync(join(out, `usage-${auditor}.json`), join(dir, `usage-${auditor}.json`));
            rmSync(out, { recursive: true, force: true });
            await step(`Reading ${name}'s findings for ${r}`);
            try {
              const ing = await runner.run("ingest.mjs", ["--round", r, "--auditor", auditor]);
              await step(ing.stdout.trim().split("\n").slice(0, 2).join(" · "));
            } catch (e) {
              unlinkSync(file);
              await repo.commit(`${label}: ${name} reply for ${r} not accepted (${user.id})`, user);
              throw new Error(`${name}'s reply for ${r} broke the format, so it was not saved: ${(e.out?.stderr || e.out?.stdout || e.message).trim().slice(0, 800)}. Click Run ${name} again to retry.`);
            }
          }
          await step("Rebuilding and committing");
          await finish(`${label}: ${name} findings for ${rounds.join(", ")}, through the API (started by ${user.id})`, user);
        });
      }, { unlocked: true, extra: { auditor } });
    },

    // Re-give the finished module to Claude, the optional last pass. Without the API key the
    // round waits for Claude Code ("Audit the rounds waiting for Claude").
    async regiveClaude(user, { chapter }) {
      const ch = requireChapter(chapter);
      await mustAct(user, ch.key);
      if (!(ch.stage === "sign-off" && ch.step === "gpt")) throw new BadRequest("Re-give to Claude comes after the ChatGPT stage is finished");
      if (process.env.ANTHROPIC_API_KEY) return this.audit(user, { chapter });
      return repo.locked(async () => {
        await repo.sync();
        const rounds = await makeRounds(ch, "claude");
        await log(user, "regive:claude", ch.key, rounds.join(", "));
        const f = await finish(`${ch.subject} ch ${ch.chapter_no}: re-given to Claude (${rounds.join(", ")}) (${user.id})`, user);
        return { ok: true, rounds, waiting_for_claude_code: true, ...f };
      });
    },

    // ---- Status drop-down --------------------------------------------------------------
    async setStatus(user, { chapter, status }) {
      if (!can.signoff(user)) throw new Forbidden("Only the Academic Lead or the owner changes the status");
      const ch = requireChapter(chapter);
      return repo.locked(async () => {
        await repo.sync();
        const args = status === "auto" ? ["--key", ch.key, "--clear"] : ["--key", ch.key, "--set", String(status), "--by", user.id];
        const r = await runner.run("status.mjs", args);
        await log(user, "status", ch.key, status);
        const f = await finish(`${ch.subject} ch ${ch.chapter_no}: status ${status === "auto" ? "back to automatic" : `set to ${status}`} (${user.id})`, user);
        return { ok: true, message: r.stdout.trim(), status: runner.chapterByKey(ch.key)?.status, ...f };
      });
    },

    // ---- Cross-check with ChatGPT and Gemini ------------------------------------------------
    async pack(user, { round }) {
      const ch = runner.chapterOfRound(round);
      if (!ch) throw new BadRequest(`Unknown round: ${round}`);
      if (!can.read(user)) throw new Forbidden();
      await runner.run("pack-browser.mjs", ["--round", round]);
      const dir = join(ROUNDS, round, "browser");
      return { round, files: readdirSync(dir).sort().map((f) => ({ name: f, url: `/packs/${encodeURIComponent(round)}/${encodeURIComponent(f)}` })) };
    },
    async upload(user, { round, auditor, content }) {
      const ch = runner.chapterOfRound(round);
      if (!ch) throw new BadRequest(`Unknown round: ${round}`);
      await mustAct(user, ch.key);
      if (!AUDITORS.includes(auditor)) throw new BadRequest("Auditor must be gpt or gemini");
      const R = runner.ledger?.rounds[round];
      if (R && R.auditor !== auditor) throw new BadRequest(`${round} is the ${MODEL[R.auditor] || R.auditor} stage of this module; it takes ${MODEL[R.auditor] || R.auditor} findings only`);
      if (!String(content || "").trim()) throw new BadRequest("Empty file");
      return repo.locked(async () => {
        await repo.sync();
        const dir = join(ROUNDS, round, "findings");
        mkdirSync(dir, { recursive: true });
        const file = join(dir, `${auditor}.jsonl`);
        const had = existsSync(file) ? readFileSync(file, "utf8") : null;
        // A reply copied from the browser often keeps the ```jsonl fences, and one joined from
        // "continue" pieces can have several; drop fence lines, a byte-order mark and Windows line ends.
        const clean = String(content).replace(/^﻿/, "").replace(/\r/g, "").split("\n").filter((l) => !/^\s*```/.test(l)).join("\n").trim() + "\n";
        writeFileSync(file, clean, "utf8");
        let out;
        try { out = await runner.run("ingest.mjs", ["--round", round, "--auditor", auditor]); }
        catch (e) {
          if (had === null) unlinkSync(file); else writeFileSync(file, had, "utf8");
          throw new BadRequest(`The file was not accepted:\n${(e.out?.stderr || e.out?.stdout || e.message).slice(0, 1500)}`);
        }
        await log(user, `upload:${auditor}`, ch.key, round);
        const f = await finish(`${ch.subject} ch ${ch.chapter_no}: ${MODEL[auditor]} findings for ${round} (${user.id})`, user);
        return { ok: true, summary: out.stdout.trim().split("\n"), ...f };
      });
    },

    // ---- Sign-off ------------------------------------------------------------------------
    async requestSignoff(user, { chapter, note }) {
      const ch = requireChapter(chapter);
      await mustAct(user, ch.key);
      const doc = await store.put("signoff_requests", ch.key.replace(/[^a-z0-9]+/gi, "-").toLowerCase(), { chapter: ch.key, label: `${ch.subject} · ${ch.chapter}`, by: user.email, by_id: user.id, note: String(note || ""), on: now(), status: "open" });
      await log(user, "request-signoff", ch.key, note || "");
      return doc;
    },
    async signoff(user, { chapter, note, force }) {
      if (!can.signoff(user)) throw new Forbidden("Only the Academic Lead or the owner signs off");
      const ch = requireChapter(chapter);
      if (ch.stage !== "sign-off" && !force) throw new BadRequest(`The module is at "${ch.stage_label}", not ready to sign off. Tick "sign off anyway" to record it with a note.`);
      if (ch.stage !== "sign-off" && !String(note || "").trim()) throw new BadRequest("Signing off early needs a note");
      return repo.locked(async () => {
        await repo.sync();
        const L = runner.ledger;
        appendFileSync(join(repoDir, "review", "signoff.md"), `- ${ch.level} | ${ch.subject} | ${ch.chapter_no} | v${L.criteria.by_level?.[ch.level] || L.criteria.current} | ${today()} | ${user.id} | ${String(note || "").replace(/\n/g, " ")}\n`, "utf8");
        const reqId = ch.key.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
        const req = await store.get("signoff_requests", reqId);
        if (req) await store.put("signoff_requests", reqId, { ...req, status: "done", settled_by: user.email, settled: now() });
        await log(user, "signoff", ch.key, note || "");
        const f = await finish(`${ch.subject} ch ${ch.chapter_no}: signed off by ${user.id}${note ? ` (${note})` : ""}`, user);
        return { ok: true, ...f };
      });
    },
    async sendBack(user, { chapter, note }) {
      if (!can.signoff(user)) throw new Forbidden();
      const ch = requireChapter(chapter);
      const reqId = ch.key.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
      const req = await store.get("signoff_requests", reqId);
      if (req) await store.put("signoff_requests", reqId, { ...req, status: "returned", settled_by: user.email, settled: now(), return_note: String(note || "") });
      await log(user, "send-back", ch.key, note || "");
      return { ok: true };
    },

    // ---- Criteria -------------------------------------------------------------------------
    async suggestCriteria(user, { text }) {
      if (!can.read(user) || user.role === "viewer") throw new Forbidden();
      if (!String(text || "").trim()) throw new BadRequest("Write the suggestion");
      return repo.locked(async () => {
        await repo.sync();
        appendFileSync(join(repoDir, "criteria", "proposed.md"), `- ${String(text).trim().replace(/\n+/g, " ")} (${user.id}, ${today()})\n`, "utf8");
        await log(user, "suggest-criteria", "", text);
        const f = await finish(`Criteria suggestion from ${user.id}`, user);
        return { ok: true, ...f };
      });
    },

    flushNow,

    // The rulings as they stand now in decisions.md, for pages built before the latest clicks.
    async live(user, rounds) {
      if (!can.read(user)) throw new Forbidden();
      // A ruling clicked just before the refresh may still be saving: wait for it (not for long jobs).
      await Promise.race([repo.locked(() => {}), new Promise((r) => setTimeout(r, 5000))]);
      await freshen();
      const out = {};
      for (const r of String(rounds || "").split(",").filter(roundOk).slice(0, 20)) {
        out[r] = {};
        for (const [id, d] of decisionsLib.readDecisions(join(ROUNDS, r, "decisions.md"))) out[r][id] = d.decision || "";
      }
      return out;
    },

    // Rulings made on the portal (in the activity log) that are not in decisions.md: saved on a
    // server whose push to GitHub failed, and lost when that server was replaced.
    async lostRulings(user) {
      if (!can.assign(user)) throw new Forbidden();
      await repo.locked(() => repo.sync()).catch(() => {});
      const logs = (await store.list("log")).sort((a, b) => a.when.localeCompare(b.when));
      const last = new Map();
      const idsOf = (s) => String(s || "").split(",").map((x) => x.trim()).filter((x) => /^d-[0-9a-f]+$/.test(x));
      for (const l of logs) {
        const m = /^decide:(accept|reject|modify)$/.exec(l.action);
        if (m) for (const id of idsOf(l.detail)) last.set(id, { decision: m[1], who: l.who, who_id: l.who_id, when: l.when, chapter: l.chapter });
        else if (l.action === "reopen") for (const id of idsOf(l.detail)) last.delete(id);
        else if (l.action === "modify-edit") { const mm = /·\s*(d-[0-9a-f]+)\s*$/.exec(l.detail || ""); if (mm) last.set(mm[1], { decision: "modify", edit: true, who: l.who, who_id: l.who_id, when: l.when, chapter: l.chapter }); }
      }
      const cache = new Map();
      const decsOf = (round) => cache.get(round) || cache.set(round, decisionsLib.readDecisions(join(ROUNDS, round, "decisions.md"))).get(round);
      const lost = [];
      for (const [id, r] of last) {
        const ch = runner.chapterByKey(r.chapter);
        if (!ch) continue;
        // A finding's id is the question plus the criterion, so a later model that raises the same
        // criterion on the same question gets the same id in its own round. That is a new finding
        // waiting for its own ruling, not a lost one: the logged ruling is safe in the earlier round.
        const holding = [...ch.rounds].reverse().map(({ round }) => ({ round, d: decsOf(round).get(id) })).filter((x) => x.d);
        const savedEarlier = holding.slice(1).some((x) => x.d.decision);
        for (const { round, d } of holding.slice(0, 1)) {
          if (!d.decision && !savedEarlier) lost.push({ id, round, item_id: d.item_id, criterion_id: d.criterion_id, summary: d.summary, chapter: ch.key, chapter_label: `${ch.subject} ch ${ch.chapter_no}`, ...r });
          break;
        }
      }
      return lost.sort((a, b) => a.chapter.localeCompare(b.chapter) || a.when.localeCompare(b.when));
    },

    // Record lost Accept and Reject rulings again, under the reviewer who made them.
    // A lost Modify needs its instruction or edit again, so it is left for the reviewer.
    async reapplyLost(user) {
      if (!can.assign(user)) throw new Forbidden();
      const lost = (await this.lostRulings(user)).filter((l) => l.decision !== "modify");
      if (!lost.length) return { ok: true, recorded: 0 };
      const groups = new Map();
      for (const l of lost) { const k = `${l.round}|${l.decision}|${l.who_id}`; (groups.get(k) || groups.set(k, []).get(k)).push(l); }
      return repo.locked(async () => {
        await repo.sync();
        for (const [k, ls] of groups) {
          const [round, decision, by] = k.split("|");
          await runner.run("decide.mjs", ["--round", round, "--id", ls.map((l) => l.id).join(","), "--only-open", "--decision", decision, "--by", by || user.id,
            "--note", `Re-recorded by ${user.id}: the first save on ${ls[0].when.slice(0, 10)} did not reach GitHub`]);
        }
        await log(user, "reapply-lost", "", `${lost.length} ruling(s): ${lost.map((l) => l.id).join(", ")}`.slice(0, 500));
        const f = await finishFast(`Re-record ${lost.length} ruling(s) that did not reach GitHub (${user.id})`, user);
        return { ok: true, recorded: lost.length, ...f };
      });
    },

    async recentLog(user, chapter) {
      if (!can.read(user)) throw new Forbidden();
      return (await store.list("log")).filter((l) => !chapter || l.chapter === chapter).sort((a, b) => b.when.localeCompare(a.when)).slice(0, 50);
    },
  };
}
