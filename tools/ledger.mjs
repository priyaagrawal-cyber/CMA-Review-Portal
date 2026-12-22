// The ledger: every check on every question, by every auditor, with the
// rulings, compiled from the rounds. Everything the portal shows comes from
// here, and nothing here is typed by hand.
//
//   node tools/ledger.mjs          writes dist/ledger.json and prints a summary
//
// Other tools import buildLedger() and never read the rounds themselves.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chapterKey, itemChapterNo, sectionLabel, LEVELS, loadItems, MODEL_NAME, readJson, readJsonl, ROOT, ROUNDS, listRounds, roundOrder, STATUSES, today } from "./lib.mjs";
import { allCriteria, latestCriteria } from "./criteria.mjs";
import { decisionId, readDecisions } from "./decisions.mjs";

const cmpVersion = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });

// Where a module stands in the review order (Claude, then Gemini, then ChatGPT, then optionally
// Claude again). The Status drop-down on the tracker shows the same thing in the Academic Lead's words.
export const STAGES = {
  "not-audited": "Not audited",
  sampled: "Sampled only",
  pack: "With the model",
  awaiting: "Awaiting rulings",
  fixing: "Fixes to apply",
  "next-stage": "Ready for the next model",
  resolve: "With ChatGPT to resolve",
  "sign-off": "Ready to sign off",
  reviewed: "Reviewed",
};
const NEXT = { claude: "gemini", gemini: "gpt", gpt: null, "claude-final": null };
const STAGE_NAME = { claude: "Claude", gemini: "Gemini", gpt: "GPT", "claude-final": "Re-given to Claude" };
const STATE_RANK = { pack: 0, generated: 1, fixing: 2, audited: 3 };

function readStatus() {
  const p = join(ROOT, "review", "status.json");
  return existsSync(p) ? readJson(p) : {};
}

function readSignoffs() {
  const p = join(ROOT, "review", "signoff.md");
  const out = new Map();
  if (!existsSync(p)) return out;
  for (const line of readFileSync(p, "utf8").split("\n")) {
    const m = /^-\s*(.+?)\s*\|\s*(.+?)\s*\|\s*(\d+)\s*\|\s*v([\d.]+)\s*\|\s*([\d-]+)\s*\|\s*([^|]+?)\s*(?:\|\s*(.*))?$/.exec(line.trim());
    if (m) out.set(`${m[1]}|${m[2]}|${Number(m[3])}`, { version: m[4], date: m[5], by: m[6], note: m[7]?.trim() || "" });
  }
  return out;
}

export function buildLedger() {
  const current = latestCriteria();
  const currentFor = (level) => latestCriteria(level).version;
  const scope = existsSync(join(ROOT, "review", "scope.json")) ? readJson(join(ROOT, "review", "scope.json")).active : LEVELS;
  const items = loadItems();
  const signoffs = readSignoffs();
  const manualStatus = readStatus();

  // --- Modules from the content ------------------------------------------
  const chapters = new Map();
  const questions = {};
  for (const it of items) {
    const k = chapterKey(it);
    if (!chapters.has(k)) {
      chapters.set(k, {
        key: k, level: it.level, subject: it.subject, chapter: it.chapter, chapter_no: itemChapterNo(it),
        section: it.section || null, section_short: sectionLabel(it.level, it.subject, it.section)?.short || null, section_full: sectionLabel(it.level, it.subject, it.section)?.full || null,
        questions: 0, dropped: 0, rounds: [], by_criterion: {}, auditors: [],
      });
    }
    const ch = chapters.get(k);
    if (it.dropped) ch.dropped++; else ch.questions++;
    questions[it.id] = {
      id: it.id, level: it.level, subject: it.subject, chapter: it.chapter, difficulty: it.difficulty,
      concept: it.concept, dropped: it.dropped || null, checks: [], decisions: [],
    };
  }

  // --- Rounds ----------------------------------------------------------------
  const rounds = {};
  for (const name of listRounds()) {
    const dir = join(ROUNDS, name);
    const m = readJson(join(dir, "manifest.json"));
    const canaries = new Set(readJson(join(dir, "canary-key.json")).map((c) => c.item_id));
    const pack = readJsonl(join(dir, "pack", "full.jsonl"));
    const realIds = pack.filter((q) => !canaries.has(q.item_id)).map((q) => q.item_id);
    const key = new Map(pack.map((q) => [q.item_id, q.marked_answer]));
    const decisions = readDecisions(join(dir, "decisions.md"));
    const auditors = [];
    for (const f of existsSync(join(dir, "findings")) ? readdirSync(join(dir, "findings")).filter((f) => f.endsWith(".jsonl")).sort() : []) {
      const id = f.replace(".jsonl", "");
      const summaryPath = join(dir, `summary-${id}.json`);
      if (!existsSync(summaryPath)) continue; // not ingested, so not trusted
      const s = readJson(summaryPath);
      auditors.push({
        id, reviewed: s.reviewed, by_severity: s.by_severity, ingested_on: s.ingested_on || null,
        canaries_caught: s.canaries.filter((c) => c.caught).length, canaries_total: s.canaries.length,
        observations: s.observations || [], criteria_feedback: s.criteria_feedback || [],
      });
      for (const r of readJsonl(join(dir, "findings", f))) {
        if (r.item_id === "__chapter__" || canaries.has(r.item_id) || !questions[r.item_id]) continue;
        questions[r.item_id].checks.push({
          round: name, auditor: id, criteria_version: m.criteria_version, date: m.created_on,
          blind_answer: r.blind_answer, key: key.get(r.item_id), agrees_key: r.blind_answer === key.get(r.item_id),
          findings: (r.findings || []).map((x) => ({
            criterion_id: x.criterion_id, parameter: x.parameter, severity: x.severity, confidence: x.confidence,
            summary: x.summary, evidence: x.evidence || "", suggested_fix: x.suggested_fix || "", needs_external_source: Boolean(x.needs_external_source),
          })),
        });
      }
    }
    for (const d of decisions.values()) if (questions[d.item_id]) questions[d.item_id].decisions.push({ round: name, ...d });
    const dec = [...decisions.values()];
    const rejectedIds = new Set(dec.filter((d) => /^reject/i.test(d.decision)).map((d) => d.id));
    // Serious findings the Academic Lead has not rejected, one per question and criterion.
    let upheldSerious = 0;
    { const seen = new Set();
      for (const id of realIds) for (const c of (questions[id]?.checks || []).filter((c) => c.round === name)) for (const f of c.findings) {
        const k = decisionId(id, f.criterion_id);
        if (seen.has(k) || rejectedIds.has(k) || f.severity === "minor") continue;
        seen.add(k); upheldSerious++;
      } }
    const auditor = m.auditor || auditors[0]?.id || "claude";
    const stage = m.stage || auditor;
    const applied = existsSync(join(dir, "applied.json")) ? readJson(join(dir, "applied.json")) : null;
    // Accepted rulings whose fix is already in the question are not waiting to be applied:
    // ChatGPT's own rulings (the resolver edits the question as it rules, in every round, not only
    // "chain": 2 ones), and a reviewer's Modify made by editing the question directly.
    const resolved = existsSync(join(dir, "resolved.json")) ? readJson(join(dir, "resolved.json")) : null;
    // Also: changes Claude Code made directly at the owner's request, and rulings on a question
    // that has since left the bank (dropped), where there is nothing left to apply.
    const alreadyIn = (d) => d.by === "gpt" || d.by === "claude-code" || /^Already changed directly in the question/i.test(d.note || "") || !questions[d.item_id] || Boolean(questions[d.item_id].dropped);
    const accepted = dec.filter((d) => /^(accept|modify)/i.test(d.decision) && !alreadyIn(d)).length;
    const state = !auditors.some((a) => a.id === auditor) ? "pack" : dec.some((d) => !d.decision) ? "generated" : accepted && !applied ? "fixing" : "audited";
    rounds[name] = {
      ...m, auditor, stage, state, applied, resolved, real_questions: realIds.length, real_ids: realIds, auditors,
      decisions: { total: dec.length, open: dec.filter((d) => !d.decision).length, accepted: dec.filter((d) => /^(accept|modify)/i.test(d.decision)).length, to_apply: applied ? 0 : accepted, rejected: rejectedIds.size },
      rejected_ids: [...rejectedIds], upheld_serious: upheldSerious,
      is_chapter_round: Boolean(m.subject && m.chapter_no),
    };
    // Attach the round to the modules it touched.
    const touched = new Map();
    for (const q of pack) if (!canaries.has(q.item_id)) touched.set(`${q.level}|${q.subject}|${q.chapter}`, (touched.get(`${q.level}|${q.subject}|${q.chapter}`) || 0) + 1);
    for (const [k, n] of touched) chapters.get(k)?.rounds.push({ round: name, covered: n, full: rounds[name].is_chapter_round, version: m.criteria_version, date: m.created_on });
  }

  // --- Per-module state -------------------------------------------------------
  for (const ch of chapters.values()) {
    ch.active = scope.includes(ch.level);
    ch.rounds.sort((a, b) => a.date.localeCompare(b.date) || roundOrder(a.round, b.round));
    // Supplement rounds (questions added after a stage began) never set the stage; see below.
    const full = ch.rounds.filter((r) => r.full && !rounds[r.round].supplement);
    const latestFull = full[full.length - 1] || null;
    ch.signoff = signoffs.get(`${ch.level}|${ch.subject}|${ch.chapter_no}`) || null;

    // The current stage: the latest full round's stage. A module split into parts has one round
    // per part at each stage; together they are the stage.
    let stage = latestFull ? rounds[latestFull.round].stage : null;
    const group = [];
    // The resolver order: Claude and Gemini each audit the same questions, with no ruling in
    // between; then ChatGPT resolves both sets of findings. The two models' rounds are one stage.
    const chain2 = Boolean(latestFull && rounds[latestFull.round].chain === 2 && (stage === "claude" || stage === "gemini"));
    let c2 = null;
    if (chain2) {
      const byPart = new Map();
      for (const r of full) { const R = rounds[r.round]; if (R.chain === 2 && (R.stage === "claude" || R.stage === "gemini")) byPart.set(`${R.stage}|${R.part || 0}`, R); }
      group.push(...byPart.values());
      const cl = group.filter((R) => R.stage === "claude"), ge = group.filter((R) => R.stage === "gemini");
      c2 = { hasGemini: ge.length > 0 && ge.length >= cl.length, resolved: ge.length > 0 && ge.every((R) => R.resolved), waiting: group.find((R) => R.state === "pack") || null };
    } else if (stage) {
      const byPart = new Map();
      for (const r of full) { const R = rounds[r.round]; if (R.stage === stage) byPart.set(R.part || 0, R); }
      group.push(...byPart.values());
    }
    // An unfinished supplement round sits beside the current stage's rounds, so its findings are
    // ruled and its fixes applied with them. Once applied it drops out.
    for (const r of ch.rounds) { const R = rounds[r.round]; if (r.full && R.supplement && R.state !== "audited") group.push(R); }
    const state = group.length ? group.map((R) => R.state).sort((x, y) => STATE_RANK[x] - STATE_RANK[y])[0] : null;
    if (c2 && c2.resolved) stage = "gpt"; // from here the module reads as the ChatGPT stage
    ch.chain = chain2 ? 2 : 1;
    // Until ChatGPT has resolved, the findings are not put before the reviewer.
    ch.hold_rulings = Boolean(c2 && !c2.resolved);
    ch.step = stage;
    ch.step_state = state;
    ch.current_rounds = group.map((R) => R.round);
    ch.last_round = latestFull?.round || null;
    ch.last_version = latestFull?.version || null;
    ch.stale = Boolean(latestFull && cmpVersion(latestFull.version, currentFor(ch.level)) < 0);
    ch.history = ch.rounds.filter((r) => r.full).map((r) => ({ round: r.round, stage: rounds[r.round].stage, auditor: rounds[r.round].auditor, state: rounds[r.round].state, date: r.date }));

    const ids = Object.values(questions).filter((q) => chapterKey(q) === ch.key && !q.dropped).map((q) => q.id);
    ch.auditors = [...new Set(full.flatMap((r) => rounds[r.round].auditors.map((a) => a.id)))];
    ch.open_decisions = group.reduce((n, R) => n + R.decisions.open, 0);
    ch.accepted = group.reduce((n, R) => n + R.decisions.to_apply, 0);
    ch.findings = { critical: 0, major: 0, minor: 0 };
    ch.rejected = group.reduce((n, R) => n + R.decisions.rejected, 0);
    ch.by_criterion = {};
    {
      const seen = new Set();
      for (const R of group) {
        const rejected = new Set(R.rejected_ids);
        for (const id of ids) for (const c of questions[id].checks.filter((c) => c.round === R.round)) for (const f of c.findings) {
          const k = `${id}|${f.criterion_id}`;
          if (seen.has(k)) continue;
          seen.add(k);
          if (rejected.has(decisionId(id, f.criterion_id))) continue; // the Lead ruled it is not a fault
          ch.findings[f.severity]++;
          ch.by_criterion[f.criterion_id] = (ch.by_criterion[f.criterion_id] || 0) + 1;
        }
      }
    }
    // Key agreement: for each question, its latest check by each auditor.
    let agreeAll = 0, anyDiffer = 0, checked = 0;
    for (const id of ids) {
      const latest = new Map();
      for (const c of questions[id].checks) if (!latest.has(c.auditor) || latest.get(c.auditor).date <= c.date) latest.set(c.auditor, c);
      if (!latest.size) continue;
      checked++;
      const vals = [...latest.values()];
      if (vals.every((c) => c.agrees_key)) agreeAll++; else anyDiffer++;
    }
    ch.key_agreement = { checked, agree_all: agreeAll, any_differ: anyDiffer };

    // Stage, next step and status.
    const roundAuditor = latestFull ? rounds[latestFull.round].auditor : null;
    const model = roundAuditor ? MODEL_NAME[roundAuditor] : "";
    const nextStage = stage ? NEXT[stage] : "claude";
    if (ch.signoff && cmpVersion(ch.signoff.version, currentFor(ch.level)) >= 0) { ch.stage = "reviewed"; ch.next = { action: "none", text: "Done" }; }
    else if (!latestFull) {
      ch.stage = ch.rounds.length ? "sampled" : "not-audited";
      ch.next = { action: "audit", auditor: "claude", text: "Claude audit" };
    } else if (c2 && c2.waiting) {
      const w = c2.waiting.auditor;
      ch.stage = "pack";
      ch.next = w === "claude" ? { action: "run-claude", auditor: "claude", text: "Claude audit to run" } : { action: "run-same", auditor: w, text: `${MODEL_NAME[w]} audit to run (same questions as Claude)` };
    } else if (c2 && !c2.hasGemini) {
      ch.stage = "next-stage"; ch.next = { action: "start-same", auditor: "gemini", text: "Make the Gemini round on the same questions" };
    } else if (c2 && !c2.resolved) {
      ch.stage = "resolve"; ch.next = { action: "resolve", auditor: "gpt", text: `ChatGPT to resolve ${ch.open_decisions} finding(s)` };
    } else if (state === "pack") {
      ch.stage = "pack";
      ch.next = roundAuditor === "claude"
        ? { action: "run-claude", auditor: "claude", text: "Claude audit to run" }
        : { action: "upload", auditor: roundAuditor, text: `Run the ${model} pack and upload its reply` };
    } else if (state === "generated") {
      // Name the model(s) whose findings are open (a supplement round can be Claude's at a later stage).
      const openModels = [...new Set(group.filter((R) => R.decisions.open).map((R) => MODEL_NAME[R.auditor]))].join(" and ") || model;
      ch.stage = "awaiting"; ch.next = { action: "rule", auditor: roundAuditor, text: `Rule on ${ch.open_decisions} ${openModels} finding(s)` };
    }
    else if (state === "fixing") { ch.stage = "fixing"; ch.next = { action: "apply", text: `Apply the ${ch.accepted} accepted fix(es)` }; }
    else if (nextStage && !c2) { ch.stage = "next-stage"; ch.next = { action: "start", auditor: nextStage, text: `Start the ${MODEL_NAME[nextStage]} stage` }; }
    else { ch.stage = "sign-off"; ch.next = { action: "signoff", text: stage === "gpt" ? "Sign off, or re-give to Claude" : "Sign off" }; }
    ch.stage_label = c2 && ch.stage === "pack" ? `With ${MODEL_NAME[c2.waiting.auditor]}` : c2 && ch.stage === "next-stage" ? "Ready for Gemini" : ch.stage === "pack" ? `With ${model}` : ch.stage === "next-stage" ? `Ready for ${MODEL_NAME[nextStage]}` : STAGES[ch.stage];

    let auto = "Not started";
    if (stage === "claude-final") auto = "Re-given to Claude";
    else if (c2 && !c2.resolved) auto = c2.hasGemini && !c2.waiting ? "Gemini Generated" : group.some((R) => R.stage === "claude" && R.state !== "pack") ? "Claude Generated" : "Not started";
    else if (stage && state === "pack") auto = stage === "claude" ? "Not started" : stage === "gemini" ? "Claude Audited" : "Gemini Audited";
    else if (stage) auto = `${STAGE_NAME[stage]} ${state === "audited" ? "Audited" : "Generated"}`;
    const signature = latestFull ? `${latestFull.round}|${state}` : "none";
    const manual = manualStatus[ch.key];
    const manualHolds = Boolean(manual && manual.signature === signature && STATUSES.includes(manual.status));
    ch.status_auto = auto;
    ch.status_signature = signature;
    ch.status = manualHolds ? manual.status : auto;
    ch.status_manual = manualHolds ? { by: manual.by, on: manual.on } : null;
  }

  const list = [...chapters.values()].sort((a, b) =>
    LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || a.subject.localeCompare(b.subject) || a.chapter_no - b.chapter_no);

  // --- Criteria usage ----------------------------------------------------------
  const criteriaStats = {};
  for (const ch of list) {
    if (!ch.last_round) continue;
    for (const [cid, n] of Object.entries(ch.by_criterion)) {
      const s = (criteriaStats[cid] ||= { fails: 0, chapters: 0, audited_questions: 0 });
      s.fails += n;
      s.chapters++;
    }
    for (const s of Object.values(criteriaStats)) s.audited_questions += 0;
  }
  const auditedUnderCurrent = list.filter((ch) => ch.last_round);
  const auditedQuestions = auditedUnderCurrent.reduce((n, ch) => n + ch.questions, 0);
  for (const s of Object.values(criteriaStats)) s.audited_questions = auditedQuestions;

  const totals = {};
  for (const ch of list) {
    const t = (totals[ch.level] ||= { chapters: 0, questions: 0, dropped: 0, audited: 0, reviewed: 0, stale: 0, open_decisions: 0 });
    t.chapters++;
    t.questions += ch.questions;
    t.dropped += ch.dropped;
    if (ch.last_round) t.audited++;
    if (ch.stage === "reviewed") t.reviewed++;
    if (ch.stale) t.stale++;
    t.open_decisions += ch.open_decisions;
  }

  return {
    built_on: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC",
    criteria: { current: current.version, by_level: Object.fromEntries(LEVELS.map((l) => [l, currentFor(l)])), versions: allCriteria().map((c) => ({ version: c.version, date: c.date, status: c.status, changes: c.changes, count: c.criteria.length })) },
    criteria_stats: criteriaStats,
    scope, totals, chapters: list, rounds, questions,
  };
}

if (process.argv[1] && process.argv[1].endsWith("ledger.mjs")) {
  const L = buildLedger();
  mkdirSync(join(ROOT, "dist"), { recursive: true });
  writeFileSync(join(ROOT, "dist", "ledger.json"), JSON.stringify(L), "utf8");
  for (const [lvl, t] of Object.entries(L.totals)) console.log(`${lvl}: ${t.audited} of ${t.chapters} modules audited, ${t.reviewed} reviewed, ${t.open_decisions} open decisions.`);
  console.log(`Criteria ${Object.entries(L.criteria.by_level).map(([l, v]) => `${l} v${v}`).join(", ")}. ${Object.keys(L.rounds).length} round(s). Ledger written to dist/ledger.json (${today()}).`);
}
