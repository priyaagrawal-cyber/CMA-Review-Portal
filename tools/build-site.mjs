// Build the portal into dist/: static pages generated from the ledger.
//
//   node tools/build-site.mjs
//
// Pages: index.html (Snapshot), tracker.html, criteria.html, subjects/<level>-<subject>.html
// (module × criterion grid), chapters/<...>.html (rounds, cross-check,
// decisions, final pack, every question), questions.html (find one), help.html,
// and export/ for reviewed modules. Nothing in dist/ is edited by hand.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { caseText, chapterKey, chapterLabel, DIFF, esc, hash, LEVELS, loadCases, loadItems, MODEL_NAME, questionHash, readJson, ROOT, slug, STATUSES } from "./lib.mjs";
import { allCriteria, criteriaSubject, latestCriteria } from "./criteria.mjs";
import { buildLedger, STAGES } from "./ledger.mjs";
import { exportReviewed } from "./export.mjs";
import { readPlacements, targetChapters } from "./placement.mjs";
import { homeKey, readRelocations } from "./relocate.mjs";
import { moveFromKey, readMoves } from "./move.mjs";
import { fileHistory } from "./history.mjs";
import { buildLatest } from "./latest-syllabus.mjs";
import { renderWorking, WORKING_CSS } from "./working.mjs";
import { FILTER_CSS, FILTER_JS, filterBar, fopt, fsearch, fsel, lscList, lscNav } from "./filters.mjs";
import { buildV2, navHtml, V2_CSS } from "./portal-v2.mjs";
import { buildVideos, VIDEO_CSS, videoSummary } from "./portal-v2-videos.mjs";
import { buildFeatures, FEATURE_CSS, featureSummary } from "./portal-v2-features.mjs";
import { assignNumbers } from "./numbers.mjs";

// Build into dist.next and swap it in at the end, so the portal never serves a half-built
// (or empty) dist while it rebuilds after a ruling.
const LIVE = join(ROOT, "dist"), OLD = join(ROOT, "dist.old");
const DIST = join(ROOT, "dist.next");
rmSync(DIST, { recursive: true, force: true });
for (const d of ["", "subjects", "chapters", "rule", "reviewed", "review", "spot", "findings", "export"]) mkdirSync(join(DIST, d), { recursive: true });

const L = buildLedger();
const current = latestCriteria();
// Which criteria version each level is reviewed on, in words (owner, 11 Dec 2026: no "stale" tag; a plain note).
const CRITERIA_NOTE = (() => {
  const by = {};
  for (const l of LEVELS) (by[latestCriteria(l).version] ||= []).push(l);
  const vs = Object.keys(by).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (vs.length < 2) return "";
  const older = vs.slice(0, -1).map((v) => `${by[v].join(" and ")} ${by[v].length > 1 ? "were" : "was"} reviewed on criteria v${v} (${allCriteria().find((c) => c.version === v)?.date || ""})`).join("; ");
  const cur = vs[vs.length - 1];
  return `${older}. The rules agreed since then apply to ${by[cur].join(" and ")} and to all new or amended questions from ${current.date || "now"} (criteria v${cur}). Earlier work is not re-audited.`;
})();
const CRITERIA_SHORT = (() => {
  const by = {};
  for (const l of LEVELS) (by[latestCriteria(l).version] ||= []).push(l);
  return Object.keys(by).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((v) => `${by[v].join(", ")} v${v}`).join(" · ");
})();
const items = loadItems();
const byId = new Map(items.map((it) => [it.id, it]));
const baseline = existsSync(join(ROOT, "content", "BASELINE.json")) ? readJson(join(ROOT, "content", "BASELINE.json")).items : {};
const chapterSlug = (ch) => `${slug(ch.level)}-${slug(ch.subject)}-ch${String(ch.chapter_no).padStart(2, "0")}`;
// ICMAI section or part of a module (Section A, Part II), for papers whose sections each start at Module 1.
const secTag = (ch) => (ch.section_short ? `<span class="tag soft sectag" title="${esc(ch.section_full)}">${esc(ch.section_short)}</span> ` : "");
const secLine = (ch) => (ch.section_full ? `<p class="secline">${esc(ch.section_full)}</p>` : "");
const secTxt = (ch) => (ch.section_short ? `${ch.section_short} · ` : "");
const subjectSlug = (level, subject) => `${slug(level)}-${slug(subject)}`;
// Fixed question numbers, module by module (owner, 15 Dec 2026; tools/numbers.mjs): Q8 stays Q8 everywhere.
const chOfKey = new Map(L.chapters.map((ch) => [ch.key, ch]));
const QNO = (() => {
  const live = new Map(L.chapters.map((ch) => [ch.key, []]));
  for (const it of items) if (!it.dropped) live.get(chapterKey(it))?.push(it.id);
  return assignNumbers(L.chapters.map((ch) => ({ name: chapterSlug(ch), ids: live.get(ch.key) })));
})();
const qno = (q) => { const ch = chOfKey.get(chapterKey(q)); return (ch && QNO.get(chapterSlug(ch))?.get(q.id)) || ""; };
const qnoTag = (q) => { const n = qno(q); return n ? `<span class="qnum" title="Question ${n} of this module. The number never changes${q.dropped ? "; this question has left the bank, so its number is retired" : ""}.">Q${n}${q.dropped ? " · retired" : ""}</span>` : ""; };
// The filter row of a page about one module (To rule, Reviewed, the module page, Module review):
// Level, Subject and Module open another module's page of the same kind (the list is
// review/chapters.json), followed by the page's own drop-downs, all in the one row.
const navLevels = LEVELS.filter((l) => L.chapters.some((c) => c.active && c.level === l));
function chapterBar(ch, { id, rows, noun, none, extra = [], src = "../review/chapters.json" } = {}) {
  const nav = ch.active ? lscNav(ch, `${chapterSlug(ch)}.html`, navLevels) : [];
  if (!nav.length && !extra.length) return "";
  return filterBar({ id, rows, noun, none, navsrc: nav.length ? src : undefined, here: `${chapterSlug(ch)}.html`, controls: [...nav, ...extra] });
}
const exported = exportReviewed(L, DIST);
// Beyond the ICMAI material: where each such question goes (review/placements.json), and the
// modules of the higher levels a Foundation question can move to, for the portal's picker.
const placements = readPlacements();
// Relocations (review/relocations.json): questions Claude moved to another module or level, or
// removed. Until its original module's stage is done, that module stays the question's review
// home: its findings are ruled there, and the move is accepted or rejected on its Reviewed page.
const relocations = readRelocations();
const home = (it) => homeKey(it, relocations);
// The modules a question is ruled in: its review home and, when Claude moved it, also the module
// it now sits in. Each module shows only the findings from its own current rounds, so a finding
// raised in the new module's round is ruled there and nothing is shown twice (owner, 22 Nov 2026).
const reviewChapters = (it) => [...new Set([home(it), chapterKey(it)])];
const fromKey = (r) => `${r.from.level}|${r.from.subject}|${r.from.chapter}`;
// Questions a reviewer moved to another module of the same subject (review/moves.json, tools/move.mjs).
// Their findings belong to the rounds of the module they came from, and are ruled in the module
// they sit in now: there, the question's rounds are that module's current rounds plus the
// current rounds of the module it came from.
const moves = readMoves();
const roundsFor = (q, ch) => {
  const m = moves[q.id];
  if (!m || chapterKey(q) !== ch.key) return ch.current_rounds;
  const from = L.chapters.find((c) => c.key === moveFromKey(m));
  return from ? [...ch.current_rounds, ...from.current_rounds] : ch.current_rounds;
};
writeFileSync(join(DIST, "targets.json"), JSON.stringify(targetChapters("Foundation", items).map(({ level, subject, chapter }) => ({ level, subject, chapter }))), "utf8");
// Questions waiting on To rule (any finding open at the current stage) and on Reviewed (all ruled), for the menu.
// Kinds of problem: the criteria grouped for the filters and the Findings menu.
const KINDS = [
  ["answer", "Wrong or doubtful answer", ["ACC-01", "ACC-02"]],
  ["fact", "Wrong fact or figure", ["ACC-04", "ACC-05", "FA-01", "BL-02", "QA-01", "QA-03"]],
  ["solution", "Solution or explanation", ["ACC-03", "SOL-01", "EXP-01", "BL-01"]],
  ["options", "Wrong options", ["DIS-01", "DIS-02", "DIS-03", "FA-02", "QA-02", "BE-01"]],
  ["wording", "Question wording", ["STM-01", "STM-02", "STM-03"]],
  ["difficulty", "Difficulty level", ["DIF-01"]],
  ["tag", "Module or concept tag", ["TAG-01", "TAG-02"]],
  ["syllabus", "Beyond the ICMAI material", ["SYL-01"]],
  ["dated", "Out-of-date law or rate", ["CUR-01", "BL-03", "BE-02", "BE-03"]],
  ["language", "Language", ["LAN-01"]],
  ["copied", "Copied wording", ["ORI-01"]],
];
const kindOf = (cid) => KINDS.find(([, , ids]) => ids.includes(cid)) || ["other", "Other", []];
const navCount = { rule: 0, reviewed: 0 };
let videoCount = videoSummary(ROOT);
const featureCount = featureSummary(ROOT);
// Findings menu: per kind of problem, the questions on To rule with an open finding of that kind.
const findCount = {};
{
  const active = new Map(L.chapters.filter((c) => c.active).map((c) => [c.key, c]));
  for (const it of items) {
    if (it.dropped) continue;
    // A moved question is reviewed in its old module (home) and, for findings raised in its new
    // module's rounds, in the new one too (see reviewChapters).
    const chs = reviewChapters(it).map((k) => active.get(k)).filter((c) => c && !c.hold_rulings);
    if (!chs.length) continue;
    const ds = chs.flatMap((ch) => (L.questions[it.id]?.decisions || []).filter((d) => roundsFor(it, ch).includes(d.round)));
    const where = ds.some((d) => !d.decision) ? "rule" : ds.length || relocations[it.id]?.status === "pending" ? "reviewed" : "";
    if (where) navCount[where]++;
    if (where === "rule") for (const k of new Set(ds.filter((d) => !d.decision).map((d) => kindOf(d.criterion_id)[0]))) findCount[k] = (findCount[k] || 0) + 1;
  }
  // A removal waiting for its acceptance is on Reviewed too.
  for (const r of Object.values(relocations)) if (r.status === "pending" && r.to === null && active.has(fromKey(r))) navCount.reviewed++;
}

// --- Shared shell -------------------------------------------------------------
const CSS = `#rcards .later{display:none}${WORKING_CSS}${FILTER_CSS}details.casebox{margin:8px 0;border:1px solid var(--line);border-radius:8px;background:#fbfaf6}details.casebox>summary{cursor:pointer;padding:6px 10px;font-weight:600;font-size:.92rem}.casebody{padding:4px 14px 10px;max-height:60vh;overflow:auto;font-size:.92rem;line-height:1.55}.casebody p{margin:6px 0}table.casetab{border-collapse:collapse;margin:8px 0;font-size:.88rem}table.casetab caption{text-align:left;font-weight:600;padding:2px 0}table.casetab th,table.casetab td{border:1px solid var(--line);padding:3px 8px;text-align:left}table.casetab td.r{text-align:right}

.spot{margin:0 0 18px}.spot header .spotno{color:var(--blue)}.spotgrid{display:grid;grid-template-columns:3fr 2fr;gap:18px;margin-top:8px}.spotgpt{border-left:3px solid var(--line);padding-left:12px;font-size:.9rem}.spotgpt .cf{margin-bottom:10px}.spotbar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:0 0 16px}.spotbar button,a.pickbtn{font:inherit;font-size:.9rem;border:1px solid var(--blue);background:var(--card);color:var(--blue);border-radius:99px;padding:4px 14px;cursor:pointer;text-decoration:none;display:inline-block}@media(max-width:900px){.spotgrid{grid-template-columns:1fr}}.cachk:empty{display:none}.cachk{margin-top:8px;display:flex;flex-wrap:wrap;gap:6px;align-items:center}.cachk button{font:inherit;font-size:.8rem;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:99px;padding:2px 10px;cursor:pointer}.cachk button.camark{border-color:var(--blue);color:var(--blue)}.capick button{font:inherit;border:1px solid var(--blue);background:var(--card);color:var(--blue);border-radius:99px;padding:4px 14px;cursor:pointer}
.qnum{font-weight:700;font-size:.8rem;color:var(--ink);background:var(--soft);border-radius:6px;padding:1px 7px;margin-right:2px}
.ccards .card{font:inherit;text-align:left;cursor:pointer;color:inherit}.ccards .card:hover{border-color:var(--blue)}.ccards .card[aria-pressed=true]{border-color:var(--blue);box-shadow:0 0 0 2px var(--soft)}
.crvtop{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:4px}
.crvnav{display:flex;justify-content:space-between;gap:12px;margin:8px 0 12px;font-size:.88rem}.crvnav a{text-decoration:none;border:1px solid var(--line);border-radius:99px;padding:4px 12px;background:var(--card)}.crvnav .gap{flex:1}
.sectag{font-size:.7rem;margin-right:4px}.secline{margin:14px 0 -8px;font-size:.8rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ink3)}
table.crvidx tr.sechead th{text-align:left;background:var(--soft);color:var(--blue);font-size:.8rem;letter-spacing:.02em;padding:6px 10px}
.lvltag{font-size:.75rem;font-weight:700;padding:2px 10px;border-radius:99px;background:var(--soft);color:var(--blue);vertical-align:middle;margin-right:8px}
details.attn{margin:6px 0 10px}details.attn summary{cursor:pointer;font-size:1.02rem}details.attn ul{margin-top:6px}

.who{margin-left:12px;font-size:.85rem;color:var(--ink3)}.who a{color:var(--blue)}
.actbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:10px 0}
.actbar button,.act button,.editor button,#team button,button.mine{font:inherit;font-size:.88rem;padding:5px 11px;border:1px solid var(--line);border-radius:7px;background:var(--card);color:var(--ink);cursor:pointer}
.actbar button:hover,.act button:hover,.editor button:hover,#team button:hover{border-color:var(--blue2)}
button.primary{background:var(--blue);color:#fff;border-color:var(--blue)}button.good{background:var(--goodbg);color:var(--good);border-color:var(--goodbg)}button:disabled{opacity:.6;cursor:wait}
.msg{font-size:.9rem;margin:6px 0;min-height:0}.msg.ok{color:var(--good)}.msg.bad{color:var(--bad);white-space:pre-wrap}
.act{display:flex;gap:6px;flex-wrap:wrap;align-items:flex-start;margin-top:8px}.actform{display:flex;gap:6px;flex-wrap:wrap;width:100%;margin-top:6px}.actform textarea{flex:1 1 320px;font:inherit;padding:6px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink)}
.editor{background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:12px;margin-top:10px;display:grid;gap:8px}.editor h4{margin:0}
.editor label{display:grid;gap:3px;font-size:.85rem;color:var(--ink2)}.editor textarea,.editor input[type=text],.editor select{font:inherit;font-size:.92rem;padding:6px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--ink);width:100%}
.editor .optrow{display:grid;grid-template-columns:auto 1fr 1fr;gap:8px;align-items:start;border-top:1px dashed var(--line);padding-top:8px}.editor .optrow input[type=text]{grid-column:2/4}.editor label.key{align-self:center;white-space:nowrap}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}#team .row input,#team .row select{font:inherit;padding:6px;border:1px solid var(--line);border-radius:6px}
.job{border-left:3px solid var(--blue2);background:var(--soft);padding:8px 12px;margin:8px 0;border-radius:0 8px 8px 0}.job.failed{border-color:var(--bad)}.job.done{border-color:var(--good)}
.prop.applied{opacity:.75}.prop pre{white-space:pre-wrap;max-height:240px;overflow:auto}
button.mine{margin:6px 0 10px}button.mine[aria-pressed=true]{background:var(--blue);color:#fff;border-color:var(--blue)}.hide-mine{display:none!important}
:root{--bg:#f4f6f9;--card:#fff;--ink:#1d2733;--ink2:#4d5a69;--ink3:#7b8794;--line:#dde3ea;--blue:#3f5f84;--blue2:#5b7fa6;--soft:#e6eef7;--good:#2f7a4f;--goodbg:#e5f4ea;--warn:#9a5b00;--warnbg:#fff4e0;--bad:#a4332b;--badbg:#fbe9e7}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 Inter,system-ui,sans-serif}
header.top{background:var(--card);border-bottom:1px solid var(--line);padding:10px 20px;display:flex;gap:18px;align-items:center;flex-wrap:wrap}
header.top b{font-size:1.05rem}header.top a{color:var(--ink2);text-decoration:none;font-size:.92rem}header.top a:hover,header.top a.on{color:var(--blue)}header.top .v{margin-left:auto;font-size:.8rem;color:var(--ink3)}
main{max-width:1180px;margin:0 auto;padding:24px 16px 60px}h1{margin:0 0 4px;font-size:1.7rem}h2{margin:30px 0 8px;font-size:1.2rem}h3{margin:16px 0 6px;font-size:1rem;color:var(--blue)}
.lead{color:var(--ink2);margin:0 0 16px}.cards{display:flex;gap:12px;flex-wrap:wrap;margin:14px 0}.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 16px;min-width:220px;font-size:.9rem}.card h3{margin:0 0 4px}.card b{font-size:1.25rem}
table{border-collapse:collapse;width:100%;background:var(--card);font-size:.88rem}th,td{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top}th{background:var(--soft)}thead th{position:sticky;top:0;z-index:1}td.n,th.n{text-align:right}td.c{text-align:center}
.st{display:inline-block;font-size:.72rem;font-weight:700;padding:2px 8px;border-radius:99px;background:var(--soft);color:var(--ink2);white-space:nowrap}
.st.reviewed{background:var(--goodbg);color:var(--good)}.st.next-stage{background:var(--soft);color:var(--blue)}.st.sampled{background:var(--soft);color:var(--ink3)}
select.status{font:inherit;font-size:.82rem;padding:3px 6px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--ink)}select.status:disabled{opacity:1;color:var(--ink);appearance:none;-webkit-appearance:none;border-color:transparent;background:transparent;padding-left:0}
.order{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 14px}.order span{font-size:.8rem;padding:4px 10px;border-radius:99px;border:1px solid var(--line);color:var(--ink3)}.order span.done{background:var(--goodbg);color:var(--good);border-color:transparent}.order span.now{background:var(--warnbg);color:var(--warn);border-color:transparent;font-weight:700}
.next{font-size:.85rem}.earlier{background:var(--soft);padding:5px 9px;border-radius:4px;margin:6px 0}.runline{margin-top:5px}.runline button{padding:3px 10px;font-size:.8rem}.runline .bad{color:var(--bad);margin-top:3px}.st.awaiting,.st.fixing{background:var(--warnbg);color:var(--warn)}.st.re-audit,.st.not-audited{background:var(--badbg);color:var(--bad)}.st.cross-check,.st.sign-off,.st.audited,.st.pack{background:var(--soft);color:var(--blue)}
.tag{display:inline-block;font-size:.7rem;font-weight:700;padding:1px 7px;border-radius:99px;margin-left:4px}.tag.bad{background:var(--badbg);color:var(--bad)}.tag.warn{background:var(--warnbg);color:var(--warn)}.tag.good{background:var(--goodbg);color:var(--good)}.tag.soft{background:var(--soft);color:var(--blue)}
code{font:12px ui-monospace,Consolas,monospace;background:var(--soft);padding:1px 5px;border-radius:5px}a{color:var(--blue)}
.bar{display:flex;gap:6px;flex-wrap:wrap;margin:10px 0}.bar button,.bar select,.bar input{border:1px solid var(--line);background:var(--card);color:var(--ink);padding:5px 12px;border-radius:99px;font:inherit;font-size:.85rem}.bar button{cursor:pointer}.bar button[aria-pressed=true]{background:var(--blue);color:var(--card);border-color:var(--blue)}
.small{font-size:.82rem;color:var(--ink2)}.muted{color:var(--ink3)}
article.q{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 18px;margin-top:12px}article.q header{font-size:.8rem;color:var(--ink2);display:flex;gap:10px;flex-wrap:wrap}.stem{font-weight:600;margin:8px 0}
.opts{list-style:none;padding:0;margin:0 0 8px}.opts li{padding:3px 8px;border-radius:6px}.opts li.ok{background:var(--goodbg)}.why{display:block;font-size:.82rem;color:var(--ink2)}
details{font-size:.9rem;color:var(--ink2);margin:4px 0}summary{cursor:pointer;color:var(--blue)}
.f{margin-top:8px;padding:8px 12px;border-left:3px solid var(--line);border-radius:4px;background:var(--bg);font-size:.88rem}.f p{margin:3px 0}.f.critical{border-color:var(--bad)}.f.major{border-color:var(--warn)}.sev{font-size:.7rem;font-weight:700;text-transform:uppercase}.critical .sev{color:var(--bad)}.major .sev{color:var(--warn)}
.ev{color:var(--ink2)}.fix{color:var(--blue)}.grid td{text-align:center}.grid td.hot{background:var(--badbg);color:var(--bad);font-weight:700}.grid td.warm{background:var(--warnbg);color:var(--warn)}.grid td.z{color:var(--ink3)}
.meter{height:8px;background:var(--soft);border-radius:99px;overflow:hidden;width:160px;display:inline-block;vertical-align:middle;margin-right:6px}.meter i{display:block;height:100%;background:var(--blue2)}
.obs{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin-top:8px;font-size:.9rem}.obs b{color:var(--blue)}
.dec{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin-top:8px;font-size:.9rem}.dec .h{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
tr.disc td:first-child{border-left:3px solid var(--bad)}.hide{display:none}
article.rq .sol{font-size:.9rem;background:var(--bg);border-radius:8px;padding:8px 12px;margin:6px 0 10px}.rfind{border-top:1px solid var(--line);padding-top:8px}.rlabel{font-size:.78rem;font-weight:700;text-transform:uppercase;letter-spacing:.03em;color:var(--ink3)}
.rdec{border-left:4px solid var(--line);background:var(--bg)}.rdec.critical{border-left-color:var(--bad)}.rdec.major{border-left-color:var(--warn)}.rdec p{margin:4px 0}.rdec[data-open='0']{opacity:.85}article.rq.leaving{transition:opacity .5s;opacity:0}.edited{background:var(--goodbg)!important}
.rlist td:first-child{width:52%}.act a.addnote{font-size:.82rem;align-self:center}
/* Ruling cards (To rule, Reviewed) */
article.rq{padding:0;overflow:hidden;box-shadow:0 1px 2px rgba(0,0,0,.04)}
article.rq>header{padding:10px 18px;border-bottom:1px solid var(--line);background:var(--soft);align-items:center}
span.dseg{display:inline-flex;border:1px solid var(--line);border-radius:99px;overflow:hidden;vertical-align:middle}span.dseg button{border:0;border-radius:0;background:transparent;padding:1px 9px;margin:0;font:inherit;font-size:.9em;cursor:pointer;color:inherit}span.dseg button+button{border-left:1px solid var(--line)}span.dseg button.on{background:var(--blue);color:#fff;font-weight:600}span.dseg button:disabled{cursor:default}
article.rq .chip{background:var(--card);border:1px solid var(--line);border-radius:99px;padding:1px 9px}
article.rq .qlink{margin-left:auto;font-size:.8rem}
.rgrid{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr)}
.rtabs{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 10px;border-bottom:1px solid var(--line)}.rtabs button{font:inherit;font-size:.82rem;font-weight:600;border:0;background:none;color:var(--ink3);padding:5px 10px;border-bottom:2px solid transparent;cursor:pointer}.rtabs button.on{color:var(--blue);border-bottom-color:var(--blue)}.rtabs .n{font-weight:400;font-size:.76rem}
ol.rhist{margin:0;padding-left:18px;font-size:.86rem}ol.rhist li{margin:0 0 4px}table.raud{font-size:.82rem}table.raud td{vertical-align:top}
.rq-q{padding:14px 18px}.rq-q .stem{font-size:1.02rem;line-height:1.55;margin:0 0 12px}
article.rq .rfind{border-top:0;border-left:1px solid var(--line);background:var(--bg);padding:14px 16px}
@media (max-width:860px){.rgrid{grid-template-columns:1fr}article.rq .rfind{border-left:0;border-top:1px solid var(--line)}}
article.rq .opts li{display:flex;gap:10px;align-items:flex-start;padding:7px 10px;border:1px solid var(--line);border-radius:9px;margin-bottom:6px;background:var(--card)}
article.rq .opts li.ok{border-color:var(--good);background:var(--goodbg)}
.ol{flex:0 0 26px;height:26px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:.85rem;background:var(--soft);color:var(--blue)}li.ok .ol{background:var(--good);color:#fff}
.ot{flex:1;min-width:0}.soldet summary{font-size:.88rem}.soldet .sol{margin-top:6px}
.rdec{border:1px solid var(--line);border-left:4px solid var(--line);border-radius:10px;background:var(--card);padding:10px 12px;margin-top:10px}
.rdec .crit{font-size:.75rem;color:var(--ink3);margin-left:auto}
.rdec .wrong{margin:8px 0;color:var(--ink)}
.rdec .fix{background:var(--soft);border-radius:8px;padding:8px 10px;margin:8px 0;color:var(--ink)}.flabel{display:block;font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--blue);margin-bottom:2px}
.evd summary{font-size:.82rem}
.rdec .act{border-top:1px dashed var(--line);padding-top:10px;margin-top:10px}
.act button.rb{font-weight:600;padding:7px 14px;border-radius:8px}
.act button.rb.accept{background:var(--good);border-color:var(--good);color:#fff}
.act button.rb.reject{color:var(--bad);border-color:var(--bad);background:var(--card)}
.act button.rb.modify{color:var(--blue);border-color:var(--blue2);background:var(--card)}
.act button.rb:hover{filter:brightness(1.08)}
.reloc-note,.reloc-what{border:1px solid var(--blue2);background:var(--soft);border-radius:8px;padding:10px 12px;margin:0 0 12px}article.reloc .act{margin-top:8px}
h3.dchap{margin:22px 0 8px;font-size:1rem;color:var(--ink2)}table.dtab td.n,table.dtab th.n{text-align:right;width:110px}table.dtab tr.tot td{border-top:2px solid var(--line)}
button.qcopy{font:inherit;font-size:.8rem;padding:2px 9px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--ink2);cursor:pointer;margin-left:6px}button.qcopy:hover{border-color:var(--blue2);color:var(--blue)}
details.navdd{position:relative}details.navdd summary{list-style:none;cursor:pointer;color:var(--ink2);font-size:.92rem}details.navdd summary::-webkit-details-marker{display:none}details.navdd summary.on,details.navdd summary:hover{color:var(--blue)}
details.navdd .ddm{position:absolute;top:26px;left:-10px;z-index:40;background:var(--card);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.18);padding:6px;min-width:260px;display:grid;max-height:80vh;overflow-y:auto}details.navdd .ddm a{padding:6px 10px;border-radius:6px;white-space:nowrap}details.navdd .ddm a:hover{background:var(--soft)}details.navdd .ddm .ddh{font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ink3);padding:8px 10px 2px}
.removal{border:1px solid var(--bad);background:var(--badbg,#fdecec);border-radius:8px;padding:10px 12px;margin:0 0 12px}.removal .act{margin-top:8px}button.rmq{color:var(--bad);border-color:var(--bad)}
.rdec[data-open='0']{background:var(--bg)}.rdec .ruled{margin-top:8px}
.ruled button{font:inherit;font-size:.8rem;padding:2px 9px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--ink2);cursor:pointer;margin-left:6px}
article.rq.leaving{transition:opacity .35s,transform .35s;opacity:0;transform:translateX(24px)}
/* Progress, toast, menu counts */
.beyond{background:var(--warnbg);color:var(--warn);border-radius:8px;padding:8px 12px;margin:0 0 10px;font-size:.88rem}
.beyond .place{margin-top:6px;color:var(--ink)}.beyond .placeact{border-top:1px dashed var(--line);padding-top:8px}
.beyond .picker{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.beyond .picker.hide{display:none}.beyond .picker select{font:inherit;font-size:.85rem;padding:5px 6px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--ink);max-width:100%}
.rprog{display:flex;align-items:center;gap:14px;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 16px;margin:12px 0}
.rprog .meter{width:220px;height:10px}.rprog .meter i{background:var(--good);transition:width .4s}
.rprog b{font-size:1.15rem}
#toasts{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);display:grid;gap:8px;z-index:50;width:min(560px,calc(100% - 32px));pointer-events:none}.toast{pointer-events:none}.toast button{pointer-events:auto}
.toast{background:#1d2733;color:#fff;border-radius:10px;padding:10px 14px;display:flex;gap:12px;align-items:center;box-shadow:0 6px 24px rgba(0,0,0,.25);font-size:.92rem;animation:tin .2s ease-out}
.toast.bad{background:var(--bad)}.toast button{margin-left:auto;font:inherit;font-weight:700;background:none;border:0;color:#9fd0ff;cursor:pointer}
@keyframes tin{from{opacity:0;transform:translateY(8px)}}
header.top .cnt{display:inline-block;font-size:.7rem;font-weight:700;padding:0 6px;border-radius:99px;background:var(--warnbg);color:var(--warn);margin-left:4px;vertical-align:1px}header.top .cnt.g{background:var(--goodbg);color:var(--good)}
.rchg{border-top:1px solid var(--line);padding:10px 16px 14px}.rchg.none{padding:8px 16px}.hidec{display:none!important}
table.chg{font-size:.88rem;margin-top:6px}table.chg th{width:150px;background:var(--soft);font-weight:600}table.chg thead th{width:auto;position:static}table.chg td{width:42%}
table.chg del{background:var(--badbg);color:var(--bad);text-decoration:line-through}table.chg ins{background:var(--goodbg);color:var(--good);text-decoration:none;font-weight:600}
pre.file{font:12.5px/1.45 ui-monospace,Consolas,monospace;background:var(--card);border:1px dashed var(--line);border-radius:10px;padding:12px 14px;overflow-x:auto;white-space:pre-wrap}
/* Module review page and the answer line */
html.one header.top,html.one .onehide,html.one .actbar,html.one .qlink,html.one .fbar,html.one .fnone{display:none!important}html.one main{max-width:none;padding:12px 16px}
.rulec{text-align:center}.rulebtn,.viewbtn{font:inherit;font-size:.82rem;font-weight:700;padding:5px 12px;border-radius:8px;cursor:pointer;white-space:nowrap}.rulebtn{display:block;margin:0 auto 4px;border:1px solid var(--warn);background:var(--warnbg);color:var(--warn)}.rulebtn:hover{background:var(--warn);color:var(--card)}.viewbtn{border:1px solid var(--line);background:var(--card);color:var(--ink2);font-weight:600}
#cpshade{position:fixed;inset:0;background:rgba(30,40,55,.35);z-index:20}#cpanel{position:fixed;top:0;right:0;bottom:0;width:min(1100px,94vw);background:var(--bg);z-index:21;display:flex;flex-direction:column;box-shadow:-8px 0 30px rgba(30,40,55,.25)}#cpanel.hide,#cpshade.hide{display:none}
.cphead{display:flex;justify-content:space-between;align-items:center;padding:10px 16px;border-bottom:1px solid var(--line);background:var(--card)}.cphead button{font:inherit;font-weight:600;padding:5px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);cursor:pointer}#cpframe{flex:1;border:0;width:100%}
.ansline{margin:6px 0 8px;font-size:.92rem}.ansline b{display:inline-block;min-width:24px;text-align:center;padding:0 7px;border-radius:6px;background:var(--goodbg);color:var(--good)}
.oltr{color:var(--ink2)}
main:has(#crv){max-width:1560px}
${V2_CSS}
${VIDEO_CSS}
${FEATURE_CSS}
.radc{border-color:var(--warn)!important;background:var(--warnbg)!important}.radc b{color:var(--warn)}
/* Module review table. Only its heading row (Question, Claude, Gemini, ChatGPT, To rule) stays in view while
   the page scrolls; the filters above it scroll away. The table draws its own lines (separate borders) so the
   lines travel with the frozen row, and has no scroll box of its own, which would stop the row from freezing. */
.cwrap{overflow:visible}#crv{min-width:1080px;table-layout:fixed;border-collapse:separate;border-spacing:0}
#crv>thead>tr>th,#crv>tbody>tr>td{border-width:0 1px 1px 0}#crv>thead>tr>th:first-child,#crv>tbody>tr>td:first-child{border-left-width:1px}
#crv>thead>tr>th{position:sticky;top:0;z-index:4;border-top-width:1px;box-shadow:0 3px 4px -2px rgba(30,40,55,.22)}#crv table th{position:static}
#crv th .sub{display:block;font-weight:400;font-size:.74rem;color:var(--ink3)}#crv>tbody>tr>td{padding:10px 12px;overflow-wrap:anywhere}
#crv>tbody>tr{scroll-margin-top:76px}#crv>tbody>tr:target>td:first-child{box-shadow:inset 4px 0 0 var(--blue2)}
#crv>thead>tr>th.m-claude{border-top:3px solid #8fb3d6}#crv>thead>tr>th.m-gemini{border-top:3px solid #9cc2a8}#crv>thead>tr>th.m-gpt{border-top:3px solid #d9c49a}
/* Latest syllabus: the numbers open the questions or changes they count */
a.lsjump{font-weight:700}a.lsjump.towrite{font-weight:400;color:var(--ink3)}.lsanchor{scroll-margin-top:10px}
.lsblock{margin-top:28px;scroll-margin-top:10px}.lsblock>h3{margin:0 0 4px;font-size:1.08rem;padding:6px 10px;border-radius:8px;background:var(--soft)}
.lsgrp{scroll-margin-top:10px}.lsgrp h4{margin:18px 0 6px;font-size:.95rem;padding:5px 10px;border-radius:8px;border:1px solid var(--line);background:var(--card)}.lsgrp h4 a{font-weight:400;font-size:.82rem;margin-left:12px}
.lsgrp:target>h4,.lsblock:target>h3{box-shadow:inset 4px 0 0 var(--blue2);border-color:var(--blue2)}
details.lsunit{margin-top:8px;scroll-margin-top:10px}details.lsunit[open]{border-color:var(--blue2)}details.lsunit:target{box-shadow:inset 4px 0 0 var(--blue2)}
details.lsunit b{font-size:1em}details.lsunit>summary b{font-size:1.02rem}details.lsunit table.chg th{width:120px}details.lsunit table.chg td{width:auto}
button.lsopen{font:inherit;font-size:.8rem;padding:2px 9px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--blue);cursor:pointer;margin-left:4px}
article.q .qopen{margin-left:auto;font-size:.8rem;order:9}table.crvidx .tag,table.crvidx td:last-child{white-space:nowrap}
.qhead{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px}.qno{text-decoration:none}.chip2{font-size:.7rem;font-weight:700;padding:1px 8px;border-radius:99px;background:var(--soft);color:var(--blue);white-space:nowrap}.chip2.att{background:var(--card);border:1px solid var(--line);color:var(--ink2);font-weight:600}
.tabs{margin-left:auto;display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}.tabs button{font:inherit;font-size:.78rem;font-weight:600;padding:3px 10px;border:0;background:var(--card);color:var(--ink2);cursor:pointer}.tabs button+button{border-left:1px solid var(--line)}.tabs button[aria-selected=true]{background:var(--blue);color:var(--card)}.tabs .n{font-size:.68rem;padding:0 5px;border-radius:99px;background:var(--soft);color:var(--blue);margin-left:3px}
#crv .stem{margin:0 0 6px}#crv .opts{margin:0 0 4px}#crv .opts li{padding:2px 8px}
.none{color:var(--ink3);font-size:.84rem}.cf{margin-bottom:9px}.cf p{margin:2px 0}.cf details{margin-top:4px}
.ck{display:inline-block;font-size:.7rem;font-weight:700;padding:1px 8px;border-radius:99px;margin-bottom:2px;white-space:nowrap}.ck.judge{background:var(--warnbg);color:var(--warn)}.ck.fix{background:var(--soft);color:var(--blue)}.ck.key{background:var(--badbg);color:var(--bad)}
.glabel{display:block;font-size:.7rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ink3);margin:0 0 2px}
ol.hist{list-style:none;margin:0;padding:0 0 0 14px;border-left:2px solid var(--line)}ol.hist>li{position:relative;padding:0 0 12px 12px;font-size:.85rem}ol.hist>li:last-child{padding-bottom:0}
ol.hist>li::before{content:"";position:absolute;left:-20px;top:5px;width:10px;height:10px;border-radius:50%;background:var(--card);border:2px solid var(--line)}
ol.hist>li.h-claude::before{border-color:#8fb3d6;background:#8fb3d6}ol.hist>li.h-gemini::before{border-color:#9cc2a8;background:#9cc2a8}ol.hist>li.h-gpt::before{border-color:#d9c49a;background:#d9c49a}ol.hist>li.h-rad::before{border-color:var(--good);background:var(--good)}ol.hist>li.h-fix::before{border-color:var(--blue2);background:var(--blue2)}
ol.hist .who{display:block;font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ink3)}ol.hist p{margin:2px 0}ol.hist .orig{background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin-top:4px}
#crv table.chg{min-width:0;table-layout:auto;font-size:.82rem}#crv table.chg th{width:90px}#crv table.chg td{width:auto;padding:4px 8px}
`;
const rel = (depth) => depth ? "../" : "";
// The Findings drop-down: the questions waiting on To rule, by kind of finding (with the number of
// questions in brackets).
function findingsMenu(r, on) {
  const kinds = [...KINDS, ["other", "Other", []]].filter(([k]) => findCount[k]);
  return `<details class="navdd"><summary${on ? ' class="on"' : ""}>Findings ▾</summary><div class="ddm">`
    + `<a href="${r}findings.html"><b>All kinds of finding</b></a>${kinds.map(([k, name]) => `<a href="${r}findings/${k}.html">${esc(name)} (${findCount[k]})</a>`).join("")}${kinds.length ? "" : '<span class="muted small">Nothing waiting</span>'}`
    + `</div></details>`;
}
// Case studies (Final Paper 6): a case-study question shows its case, folded, above the stem. The facts
// are sent once per page (in CASE_DATA) and put into the fold when it is opened, so a module of 50
// questions on 5 cases does not carry each case 10 times.
const CASES = loadCases();
const caseFactsHtml = (c) => (c.facts || []).map((b) => b.type === "table"
  ? `<table class="casetab">${b.caption ? `<caption>${esc(b.caption)}</caption>` : ""}<thead><tr>${b.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${b.rows.map((r) => `<tr>${r.map((x, i) => `<td class="${(b.align || [])[i] === "r" ? "r" : ""}">${esc(x)}</td>`).join("")}</tr>`).join("")}</tbody></table>`
  : `<p>${esc(b.text)}</p>`).join("");
function caseBox(q) {
  const c = q && q.case_id && CASES.get(q.case_id);
  if (!c) return "";
  const n = (/-c(\d+)$/.exec(c.id) || [])[1];
  return `<details class="casebox" data-case="${esc(c.id)}"><summary>Case study${n ? ` ${n}` : ""}: ${esc(c.title)}${q.paper ? ` <span class="tag soft">${esc(q.paper)}</span>` : ""}</summary><div class="casebody"></div></details>`;
}
function caseData(body) {
  const ids = [...new Set([...body.matchAll(/data-case="([^"]+)"/g)].map((m) => m[1]))].filter((id) => CASES.has(id));
  if (!ids.length) return "";
  const data = Object.fromEntries(ids.map((id) => { const c = CASES.get(id); return [id, { html: caseFactsHtml(c), text: caseText(c) }]; }));
  return `<script>var CASE_DATA=${JSON.stringify(data).replace(/</g, "\\u003c")};
document.addEventListener("toggle",function(e){var d=e.target;if(!d.classList||!d.classList.contains("casebox")||!d.open)return;var b=d.querySelector(".casebody");if(b&&!b.innerHTML){var c=CASE_DATA[d.dataset.case];b.innerHTML=c?c.html:"<p>Case not found.</p>"}},true);</script>`;
}

function page({ title, body, depth = 0, active = "" }) {
  const r = rel(depth);
  const nav = navHtml({ r, active, navCount, videoCount, featureCount });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · CMA academic review</title><style>${CSS}</style><script>${FILTER_JS}</script></head><body>
${nav}<main>${body}</main>${caseData(body)}
<script>
// ?one=<question id>: show only that question's card, for the panel on the Module review page.
(function(){var m=/[?&]one=([^&#]+)/.exec(location.search);if(!m)return;var id=decodeURIComponent(m[1]);document.documentElement.classList.add("one");
var main=document.querySelector("main"),t=document.getElementById("r-"+id)||document.getElementById("q-"+id);
var tell=function(){try{parent.postMessage({crvRuled:id},location.origin)}catch(e){}};
if(!t){main.innerHTML='<p class="lead">Nothing is waiting for a ruling on this question now.</p>';return}
for(var e=t;e&&e!==main;e=e.parentNode){[].forEach.call(e.parentNode.children,function(x){if(x!==e&&x.id!=="act-msg"&&!x.hidden)x.classList.add("onehide")})}
new MutationObserver(function(){if(!document.body.contains(t)){tell();var p=document.createElement("p");p.className="lead";p.textContent="Ruled. This question has moved to Reviewed.";main.appendChild(p);this.disconnect()}}).observe(main,{childList:true,subtree:true})})();
// A link ending #Foundation (or #Intermediate, #Final) opens a filtered list on that level.
document.addEventListener("click",function(ev){var b=ev.target.closest("[data-rt]");if(!b)return;var box=b.closest(".rfind");box.querySelectorAll("[data-rt]").forEach(function(x){x.classList.toggle("on",x===b)});box.querySelectorAll("[data-rtp]").forEach(function(p){p.hidden=p.dataset.rtp!==b.dataset.rt})});
document.addEventListener("DOMContentLoaded",function(){var h;try{h=decodeURIComponent(location.hash.slice(1))}catch(e){return}if(["Foundation","Intermediate","Final"].indexOf(h)<0||!window.fbar)return;var bar=document.querySelector(".fbar");if(bar&&bar.querySelector('[data-f="level"]'))window.fbar.set(bar,{level:h,subject:"",chapter:""})});
document.addEventListener("click",function(e){document.querySelectorAll("details.navdd[open]").forEach(function(d){if(!d.contains(e.target))d.open=false})});
// "Copy question" on every question card: the question, its options (answer marked) and the solution as plain text.
function qText(a){var t=function(x){return x?x.textContent.replace(/ +/g," ").trim():""};var L=[];if(a.dataset.where){L.push("Level, subject and module: "+a.dataset.where);L.push("Search only this level, subject and module of the ICMAI material.")}if(a.dataset.qno)L.push("Question number: Q"+a.dataset.qno+" (numbered within the module)");L.push("Question ID: "+a.dataset.qid);L.push("");var cb=a.querySelector(".casebox");if(cb&&window.CASE_DATA&&CASE_DATA[cb.dataset.case]){L.push(CASE_DATA[cb.dataset.case].text);L.push("")}var st=a.querySelector(".stem");L.push(t(st));L.push("");var ans="";
a.querySelectorAll("ul.opts > li").forEach(function(li,i){var c=li.cloneNode(true);c.querySelectorAll(".why,.tag,.ol,.oltr").forEach(function(x){x.remove()});var lab=li.dataset.label||String.fromCharCode(65+i);L.push(lab+". "+t(c));if(li.classList.contains("ok"))ans=lab});
L.push("");if(ans)L.push("Answer: "+ans);var so=a.querySelector(".sol,.solp");if(so&&t(so))L.push("Solution: "+t(so));return L.join("\\n")}
function qCopy(text,b){var done=function(){var o=b.textContent;b.textContent="✓ Copied";setTimeout(function(){b.textContent=o},1500)};
if(navigator.clipboard&&window.isSecureContext)navigator.clipboard.writeText(text).then(done,function(){qCopyOld(text);done()});else{qCopyOld(text);done()}}
function qCopyOld(text){var ta=document.createElement("textarea");ta.value=text;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy")}catch(e){}ta.remove()}
// "Copy for ChatGPT": the question plus its findings (the open ones, or all once ruled), for the Finding Checker GPT.
function qFindings(a){var t=function(x){return x?x.textContent.replace(/ +/g," ").trim():""};var fs=a.querySelectorAll(".rdec[data-open='1']");if(!fs.length)fs=a.querySelectorAll(".rdec");var L=[];
fs.forEach(function(d,i){var crit=t(d.querySelector(".crit")).split(" · ")[0];var fx=d.querySelector(".fix");var fix="";if(fx){var c=fx.cloneNode(true);c.querySelectorAll(".flabel").forEach(function(x){x.remove()});fix=t(c)}
L.push("Finding "+(i+1)+": "+t(d.querySelector(".h b"))+" ("+crit+", "+(d.dataset.sev||"")+")");var by=(t(d.querySelector(".crit")).split(" · ")[1]||"").replace(/^found by /,"")||"The model";var w=d.querySelector("p.wrong");var said=w?t(w):[].map.call(d.querySelectorAll("ul.small > li"),function(li){return t(li)}).join(" | ");L.push("What "+by+" found: "+said);var ev=t(d.querySelector(".ev"));if(ev)L.push("Evidence: "+ev);L.push("Suggested fix: "+(fix||"none"));L.push("")});
return fs.length?"Judge each finding on this CMA "+(a.dataset.level||"")+" question: Accept, Reject or Modify. Check it against the ICMAI material for this level, subject and module only.\\n\\n"+qText(a)+"\\n\\n"+L.join("\\n").trim():qText(a)}
function qCopyButtons(){document.querySelectorAll("article.q[data-qid]").forEach(function(a){var h=a.querySelector("header");if(!h||h.querySelector("button.qcopy")||!a.querySelector(".stem"))return;var b=document.createElement("button");b.type="button";b.className="qcopy";b.textContent="📋 Copy question";b.title="Copy the question, options, answer and solution";b.onclick=function(e){e.preventDefault();qCopy(qText(a),b)};h.appendChild(b);
if(a.querySelector(".rdec")){var g=document.createElement("button");g.type="button";g.className="qcopy";g.textContent="🤖 Copy for ChatGPT";g.title="Copy the question, where it sits and the models' findings, to paste into the Finding Checker GPT";g.onclick=function(e){e.preventDefault();qCopy(qFindings(a),g)};h.appendChild(g)}})}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",qCopyButtons);else qCopyButtons();
</script><script src="/portal.js" defer></script></body></html>`;
}
const stage = (ch) => `<span class="st ${ch.stage}">${esc(ch.stage_label)}</span>`;
const sevText = (f) => `${f.critical} / ${f.major} / ${f.minor}`;
const statusSelect = (ch) => `<select class="status" data-status-for="${esc(ch.key)}" data-auto="${esc(ch.status_auto)}" disabled title="${ch.status_manual ? `Set by ${esc(ch.status_manual.by)} on ${esc(ch.status_manual.on)}; automatic would be ${esc(ch.status_auto)}` : "Set automatically as each step finishes"}">${STATUSES.map((x) => `<option${x === ch.status ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>`;
const ORDER = [["claude", "Claude"], ["gemini", "Gemini"], ["gpt", "ChatGPT"], ["claude-final", "Claude again (optional)"]];
const orderStrip = (ch) => {
  const done = new Set(ch.history.filter((h) => h.state === "audited").map((h) => h.stage));
  // The resolver order: once ChatGPT has resolved, Claude and Gemini are behind it.
  if (ch.chain === 2 && ch.step === "gpt") { done.add("claude"); done.add("gemini"); }
  return `<div class="order">${ORDER.map(([k, label]) => `<span class="${ch.step === k && ch.step_state !== "audited" ? "now" : done.has(k) ? "done" : ""}">${done.has(k) && !(ch.step === k && ch.step_state !== "audited") ? "✓ " : ""}${label}</span>`).join("")}<span class="${ch.stage === "reviewed" ? "done" : ch.stage === "sign-off" ? "now" : ""}">Sign-off</span></div>`;
};
const chapterHref = (ch, depth = 0) => `${rel(depth)}chapters/${chapterSlug(ch)}.html`;
const subjectHref = (level, subject, depth = 0) => `${rel(depth)}subjects/${subjectSlug(level, subject)}.html`;

// --- Tracker ------------------------------------------------------------------
{
  const cards = LEVELS.filter((l) => L.totals[l]).map((l) => {
    const t = L.totals[l];
    const paused = !L.scope.includes(l);
    return `<div class="card"${paused ? ' style="opacity:.6"' : ""}><h3>${l}${paused ? ' <span class="tag soft">paused</span>' : ""}</h3><b>${t.audited}</b> of ${t.chapters} modules audited · <b>${t.reviewed}</b> reviewed<br>${t.questions.toLocaleString("en-IN")} questions${t.dropped ? `, ${t.dropped} dropped` : ""}<br>${t.open_decisions ? `<span class="tag warn">${t.open_decisions} open decisions</span>` : ""}</div>`;
  }).join("");
  // Needs attention, one block per level so it is clear which level a module belongs to.
  const attnList = L.chapters.filter((ch) => ch.active && ["rule", "apply", "upload", "start", "signoff", "run-claude"].includes(ch.next.action));
  const attention = LEVELS.map((lvl) => {
    const list = attnList.filter((ch) => ch.level === lvl);
    if (!list.length) return "";
    return `<details class="attn" open><summary><b>${esc(lvl)}</b> <span class="small muted">${list.length} module${list.length === 1 ? "" : "s"}</span></summary><ul>${list.map((ch) => `<li><span class="tag soft">${esc(lvl)}</span> <a href="${chapterHref(ch)}">${esc(ch.subject)} · ${esc(secTxt(ch))}${esc(ch.chapter)}</a>: ${esc(ch.next.text)}</li>`).join("")}</ul></details>`;
  }).join("");
  // The level the table opens on: the first one under review, as before. The filter row above the
  // table (Level, Subject, Module, Search) shows the others.
  const startLevel = L.scope[0] || "";
  const startRows = L.chapters.filter((ch) => !startLevel || ch.level === startLevel).length;
  const rows = L.chapters.map((ch) => {
    const last = ch.last_round ? L.rounds[ch.last_round] : null;
    const text = `${ch.level} ${ch.subject} ${ch.chapter} ${ch.status} ${ch.next.text} ${ch.stage_label}`;
    return `<tr data-level="${esc(ch.level)}" data-subject="${esc(ch.subject)}" data-chapter="${esc(ch.key)}" data-step="${esc(ch.step || "")}" data-next-action="${esc(ch.next.action)}" data-next-auditor="${esc(ch.next.auditor || "")}" data-accepted="${ch.accepted || 0}" data-text="${esc(text)}"${!startLevel || ch.level === startLevel ? "" : ' class="fhide"'}><td>${esc(ch.level)}</td><td><a href="${subjectHref(ch.level, ch.subject)}">${esc(ch.subject)}</a></td><td>${secTag(ch)}<a href="${chapterHref(ch)}">${esc(ch.chapter)}</a></td><td class="n">${ch.questions}</td><td>${statusSelect(ch)}</td><td class="next">${esc(ch.next.text)}</td><td class="small">${last ? `${esc(ch.last_round)}<br>${esc(last.created_on)} · v${esc(ch.last_version)}` : "—"}</td><td class="c">${last && last.state !== "pack" ? sevText(ch.findings) : "—"}</td><td class="n">${ch.open_decisions || ""}</td></tr>`;
  }).join("");
  const body = `<h1>Tracker</h1><p class="lead">Under review now: <b>${L.scope.join(", ")}</b>. ${LEVELS.some((l) => !L.scope.includes(l)) ? `${LEVELS.filter((l) => !L.scope.includes(l)).join(" and ")} are paused until Foundation is signed off. ` : ""}Each module goes through the models one after another: <b>Claude, then Gemini, then ChatGPT</b>, and optionally Claude again. At every stage the Academic Lead rules on that model's findings and the accepted fixes are applied before the next model sees the questions. <b>Status</b> moves forward by itself as each step finishes; the owner and the Academic Lead can also set it by hand. Fails are critical / major / minor at the current stage, rejected findings excluded.</p>
<div class="cards">${cards}</div>${CRITERIA_NOTE ? `<p class="small muted">${esc(CRITERIA_NOTE)}</p>` : ""}
${attention ? `<h2>Needs attention (${attnList.length})</h2>${attention}` : "<h2>Needs attention</h2><p class=small>Nothing is waiting.</p>"}
<h2>All modules</h2>
${filterBar({ id: "tfilters", rows: "#tracker tbody tr", noun: "modules", shown: `${startRows} of ${L.chapters.length} modules`, controls: [...lscList(L.chapters, { level: startLevel, levelText: (l) => `${l}${L.scope.includes(l) ? "" : " (paused)"}` }), fsearch("Search", "Subject, module, status or next step…")] })}
<table id="tracker"><thead><tr><th>Level</th><th>Subject</th><th>Module</th><th class="n">Qs</th><th>Status</th><th>Next step</th><th>Last round</th><th>Fails</th><th class="n">Open</th></tr></thead><tbody>${rows}</tbody></table>`;
  const pick = `<script>document.addEventListener("DOMContentLoaded",function(){var F=window.fbar,bar=document.getElementById("tfilters");if(!F||!bar)return;function fromHash(){var h;try{h=decodeURIComponent(location.hash.slice(1))}catch(e){return}if(h)F.set(bar,{level:h,subject:"",chapter:""})}fromHash();window.addEventListener("hashchange",fromHash)});</script>`;
  writeFileSync(join(DIST, "tracker.html"), page({ title: "Tracker", body: body + pick + `<p class="small muted">Criteria: ${esc(CRITERIA_SHORT)} · built ${esc(L.built_on)}</p>`, active: "Tracker" }), "utf8");
}

// --- Criteria -----------------------------------------------------------------
const mdList = (md) => `<ul>${md.split("\n").filter((l) => l.startsWith("- ")).map((l) => `<li>${esc(l.slice(2))}</li>`).join("")}</ul>`;
{
  const versions = allCriteria();
  const [maj, min] = current.version.split(".").map(Number);
  const nextVersion = `${maj}.${(min || 0) + 1}`;
  const audited = L.chapters.filter((ch) => ch.last_round).length;
  const sections = ["General", ...new Set(current.criteria.filter((c) => c.applies_to).map((c) => c.applies_to.subject))];
  const table = (list) => `<table><thead><tr><th>ID</th><th>Parameter</th><th>Checked by</th><th>Criterion</th><th>Fails</th></tr></thead><tbody>${list.map((c) => {
    const s = L.criteria_stats[c.id];
    const share = s && audited ? s.chapters / audited : 0;
    return `<tr><td><code>${esc(c.id)}</code></td><td class="small">${esc(c.parameter || "—")}</td><td class="small">${esc(c.checked_by.join(", "))}</td><td>${esc(c.text)}</td><td class="small">${s ? `${s.fails} question(s) in ${s.chapters} of ${audited} audited module(s)${share >= 0.7 && audited >= 3 ? ' <span class="tag warn">fails almost everywhere: check the criterion too</span>' : ""}` : audited ? "0" : "—"}</td></tr>`;
  }).join("")}</tbody></table>`;
  const body = `<h1>Criteria v${esc(current.version)}</h1><p class="lead">${esc(current.date || "")}${current.status ? ` · ${esc(current.status)}` : ""}. ${current.changes ? `Changes from previous: ${esc(current.changes)}` : ""} The file is <code>criteria/v${esc(current.version)}.md</code>; change it by making the next version, never by editing this one.</p>${CRITERIA_NOTE ? `<p class="small muted">${esc(CRITERIA_NOTE)}</p>` : ""}
${sections.map((s) => `<h2 id="${slug(s)}">${esc(s)}</h2>${table(current.criteria.filter((c) => (s === "General" ? !c.applies_to : c.applies_to?.subject === s)))}`).join("")}
${Object.entries(current.notes).map(([k, v]) => `<h2>${esc(k)}</h2><ul>${v.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`).join("")}
<h2>Proposed for the next version</h2><p class="small">From <code>criteria/proposed.md</code>: auditor feedback and the Academic Lead's notes, waiting to be rolled into v${esc(nextVersion)}. Say "roll the criteria feedback into a new version" to Claude Code.</p>${mdList(readFileSync(join(ROOT, "criteria", "proposed.md"), "utf8"))}
<h2>Where the agreed rules went</h2><p class="small">From <code>criteria/README.md</code>.</p><pre class="file">${esc(readFileSync(join(ROOT, "criteria", "README.md"), "utf8").replace(/^# .*\n/, ""))}</pre>
<h2>History</h2><table><thead><tr><th>Version</th><th>Date</th><th>Criteria</th><th>Changes</th></tr></thead><tbody>${versions.slice().reverse().map((v) => `<tr><td>v${esc(v.version)}${v.version === current.version ? ' <span class="tag good">current</span>' : ""}</td><td>${esc(v.date || "")}</td><td class="n">${v.criteria.length}</td><td>${esc(v.changes)}</td></tr>`).join("")}</tbody></table>`;
  writeFileSync(join(DIST, "criteria.html"), page({ title: "Criteria", body, active: "Criteria" }), "utf8");
}

// --- Subject grids --------------------------------------------------------------
const subjectsSeen = new Map();
for (const ch of L.chapters) subjectsSeen.set(`${ch.level}|${ch.subject}`, { level: ch.level, subject: ch.subject });
for (const { level, subject } of subjectsSeen.values()) {
  const chs = L.chapters.filter((c) => c.level === level && c.subject === subject);
  const cols = current.criteria.filter((c) => !c.applies_to || c.applies_to.subject === criteriaSubject(subject)).map((c) => c.id);
  const used = new Set(chs.flatMap((c) => Object.keys(c.by_criterion)));
  const shown = cols.filter((c) => used.has(c));
  const rest = cols.filter((c) => !used.has(c));
  const totals = {};
  const rows = chs.map((ch) => {
    const cells = shown.map((cid) => {
      const n = ch.by_criterion[cid] || 0;
      totals[cid] = (totals[cid] || 0) + n;
      const cls = !ch.last_round ? "z" : n === 0 ? "z" : n / ch.questions >= 0.15 ? "hot" : n >= 3 ? "warm" : "";
      return `<td class="${cls}">${!ch.last_round ? "—" : n ? `<a href="${chapterHref(ch, 1)}#crit-${esc(cid)}">${n}</a>` : "·"}</td>`;
    }).join("");
    return `<tr><td>${secTag(ch)}<a href="${chapterHref(ch, 1)}">${esc(ch.chapter)}</a></td><td class="n">${ch.questions}</td>${cells}<td>${stage(ch)}</td></tr>`;
  }).join("");
  const body = `<h1>${esc(level)} › ${esc(subject)}</h1><p class="lead">Module × criterion: questions failing each criterion on the module's last full audit. Down a column is a criterion problem; across a row is a module problem. Click a number for the list.</p>
<table class="grid"><thead><tr><th style="text-align:left">Module</th><th class="n">Qs</th>${shown.map((c) => `<th title="${esc(current.criteria.find((x) => x.id === c)?.text || "")}"><code>${esc(c)}</code></th>`).join("")}<th>Stage</th></tr></thead><tbody>${rows}</tbody>
<tfoot><tr><td><b>Total</b></td><td></td>${shown.map((c) => `<td><b>${totals[c] || 0}</b></td>`).join("")}<td></td></tr></tfoot></table>
${rest.length ? `<p class="small">Criteria with no failures yet in this subject: ${rest.map((c) => `<code>${esc(c)}</code>`).join(" ")}</p>` : ""}
<p class="small">Export: ${exported.subjects[`${level}|${subject}`] ? `<a href="../export/${esc(exported.subjects[`${level}|${subject}`])}">reviewed modules of this subject (JSON)</a>` : "no module of this subject is reviewed yet"}.</p>`;
  writeFileSync(join(DIST, "subjects", `${subjectSlug(level, subject)}.html`), page({ title: `${level} · ${subject}`, body, depth: 1 }), "utf8");
}

// --- Module pages --------------------------------------------------------------
// The answer written out on its own line (as well as the highlight), on every question shown.
const answerLine = (opts) => { const a = opts.filter((o) => o.correct).map((o) => o.label).join(", "); return `<p class="ansline">Answer: <b>${esc(a || "not marked")}</b></p>`; };
const findingHtml = (f) => `<div class="f ${esc(f.severity)}"><span class="sev">${esc(f.severity)}</span> <code>${esc(f.criterion_id)}</code> ${esc(f.parameter)} · ${esc(f.confidence)} confidence${f.needs_external_source ? ' <span class="tag warn">check a source</span>' : ""}<p>${esc(f.summary)}</p>${f.evidence ? `<p class="ev">${esc(f.evidence)}</p>` : ""}${f.suggested_fix ? `<p class="fix"><b>Suggested:</b> ${esc(f.suggested_fix)}</p>` : ""}</div>`;

// --- Ruling cards: the whole question, then each open finding on it with its buttons -----------
// Kinds of problem, in plain words, by criterion. Used to sort findings on the To rule pages.
const critText = new Map(current.criteria.map((c) => [c.id, c.text.replace(/\s*\(origin:[^)]*\)\s*$/, "")]));
const SEV_ORDER = { critical: 0, major: 1, minor: 2 };
const sevTag = (s) => `<span class="tag ${s === "critical" ? "bad" : s === "major" ? "warn" : "soft"}">${esc(s)}</span>`;

// The options in the order the model saw them, with its letters, so "option C" in a finding
// points at the right one. Falls back to the stored order when the pack cannot be matched.
const packCache = new Map();
function packEntry(round, id) {
  if (!packCache.has(round)) {
    const f = join(ROOT, "review", "rounds", round, "pack", "full.jsonl");
    packCache.set(round, existsSync(f) ? new Map(readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { const r = JSON.parse(l); return [r.item_id, r]; })) : new Map());
  }
  return packCache.get(round).get(id);
}
function lettered(q, round) {
  const p = round && packEntry(round, q.id);
  if (p && p.options.length === q.options.length) {
    const out = p.options.map((po) => { const i = q.options.findIndex((x) => x.text === po.text); return i >= 0 ? { label: po.label, i, ...q.options[i] } : null; });
    if (out.every(Boolean)) return out;
    // An option was edited after the model saw it: take the letters from the question as it was then.
    const lab = labelsBefore(q, round);
    if (lab) return q.options.map((o, i) => ({ label: lab[i], i, ...o })).sort((a, b) => a.label.localeCompare(b.label));
  }
  return q.options.map((o, i) => ({ label: String.fromCharCode(65 + i), i, ...o }));
}

// --- What changed at this stage ----------------------------------------------------------------
// "Before" is the question as it stood when the module's current round was made (Git keeps it);
// "now" is the question today. Edits made through the portal are named in the commit messages.
const gitOut = (args) => { try { const r = spawnSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 }); return r.status === 0 ? r.stdout : null; } catch { return null; } };
const roundStart = new Map(); // round -> { commit, time } of the commit that made it (newest, if made twice)
{
  let c = null;
  for (const line of (gitOut(["log", "--diff-filter=A", "--format=@%H %ct", "--name-only", "--", ":(glob)review/rounds/*/manifest.json"]) || "").split("\n")) {
    if (line.startsWith("@")) { const [h, t] = line.slice(1).split(" "); c = { commit: h, time: Number(t) }; continue; }
    const m = /^review\/rounds\/([^/]+)\/manifest\.json$/.exec(line.trim());
    if (m && c && !roundStart.has(m[1])) roundStart.set(m[1], c);
  }
}
// The round a question was last checked in. Its option order is the one the module review list
// shows, so the full question (module page, side panel) uses the same order and letters.
const roundTimeOf = (c) => roundStart.get(c.round)?.time || Math.floor(Date.parse(c.date) / 1000) || 0;
const latestCheckRound = (Q) => { const cs = Q.checks.slice().sort((a, b) => roundTimeOf(a) - roundTimeOf(b)); return cs.length ? cs[cs.length - 1].round : null; };
// What a model's blind answer was, as an option: its own letter (from its shuffled pack) turned into
// the option text and the letter that option has in the order shown.
function blindChoice(q, c, shown) {
  const po = packEntry(c.round, q.id)?.options.find((o) => o.label === c.blind_answer);
  if (!po) return null;
  const here = shown.find((o) => o.text === po.text);
  return { text: po.text, label: here ? here.label : null };
}
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "Checked by CMA": a person's spot check of a question (review/ca-checks.json, written by the portal).
// The tag sits under the question; the portal adds the button and keeps it live.
const caChecks = existsSync(join(ROOT, "review", "ca-checks.json")) ? readJson(join(ROOT, "review", "ca-checks.json")) : {};
const caNotes = existsSync(join(ROOT, "review", "ca-notes.json")) ? readJson(join(ROOT, "review", "ca-notes.json")) : {};
// Every ruling shows the name it was recorded under, exactly as on the old portal (owner, 14 Dec
// 2026: the rulings keep their original names and rules on the new design, without any changes).
const WHO_NAME = {};
// Not counted as a reviewer's (person's) ruling in the filters and counts: the models, the tool, and
// "priya.agrawal", under which Claude Code sessions on the owner's laptop recorded the rulings they
// made on her standing rules (1,337 Foundation rulings, Nov 2026); the owner ruled on none herself.
const NOT_PERSON = new Set(["gpt", "claude-code", "priya.agrawal", "auto"]);

const whoName = (b) => WHO_NAME[b] || String(b || "unknown");
// One line per question for the new pages (Snapshot, lists, Checked by CMA): see tools/portal-v2.mjs.
const qrec = [];
const caState = (q) => { const r = caChecks[q.id]; return !r ? "none" : r.hash === questionHash(q) ? "ok" : "edited"; };
const caDay = (on) => { if (!on || isNaN(Date.parse(`${on}T00:00:00Z`))) return on || ""; const d = new Date(`${on}T00:00:00Z`); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const caTag = (q) => {
  const r = caChecks[q.id], s = caState(q);
  const inner = s === "ok" ? `<span class="tag good">✓ Checked by CMA</span> <span class="small">${esc(r.name || r.by)} · ${esc(caDay(r.on))}</span>`
    : s === "edited" ? `<span class="tag warn">Checked by CMA, edited since</span> <span class="small">${esc(r.name || r.by)} · ${esc(caDay(r.on))} · the question was changed after this check</span>` : "";
  return `<div class="cachk" data-qid="${esc(q.id)}" data-state="${s}">${inner}</div>`;
};
const istTime = (t) => { const d = new Date((t + 19800) * 1000); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} IST`; };
const editLog = new Map(); // question id -> [{ by, time, on }], newest first
for (const line of (gitOut(["log", "--since=2026-10-25", "--format=%ct|%ad|%s", "--date=format:%d %b %H:%M", "--", "content/mcq"]) || "").split("\n")) {
  const [t, on, ...rest] = line.split("|");
  const subj = rest.join("|");
  const m = /by editing (\S+) \([^)]*\) \(([^)]+)\)$/.exec(subj) || /: edit (\S+) \([^)]*\); proposed by [^,]+, applied by ([^:\s]+)/.exec(subj);
  if (m) (editLog.get(m[1]) || editLog.set(m[1], []).get(m[1])).push({ by: m[2], time: Number(t), on: istTime(Number(t)) });
}
const fileAt = new Map();
function beforeOf(q, round) {
  const st = round && roundStart.get(round);
  if (!st || !q.__file) return null;
  const k = `${st.commit}:${relative(ROOT, q.__file).split("\\").join("/")}`;
  if (!fileAt.has(k)) {
    let m = null;
    try { const t = gitOut(["show", k]); if (t) m = new Map(JSON.parse(t).map((x) => [x.id, x])); } catch { m = null; }
    fileAt.set(k, m);
  }
  return fileAt.get(k)?.get(q.id) || null;
}
function labelsBefore(q, round) {
  const b = beforeOf(q, round), p = packEntry(round, q.id);
  if (!b || !p || b.options.length !== q.options.length) return null;
  const lab = b.options.map((o) => p.options.find((po) => po.text === o.text)?.label);
  return lab.every(Boolean) ? lab : null;
}
// Word-by-word difference: the "before" text with removed words struck, the "now" text with added words marked.
function wordDiff(a, b) {
  const A = String(a ?? "").split(/(\s+)/), B = String(b ?? "").split(/(\s+)/);
  const n = A.length, m = B.length;
  if (n * m > 400000) return [`<del>${esc(a)}</del>`, `<ins>${esc(b)}</ins>`];
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  let i = 0, j = 0, x = "", y = "";
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { x += esc(A[i]); y += esc(B[j]); i++; j++; }
    else if (j < m && (i === n || L[i][j + 1] >= L[i + 1][j])) { y += /^\s+$/.test(B[j]) ? B[j] : `<ins>${esc(B[j])}</ins>`; j++; }
    else { x += /^\s+$/.test(A[i]) ? A[i] : `<del>${esc(A[i])}</del>`; i++; }
  }
  return [x, y];
}
function changeRows(q, round) {
  const b = beforeOf(q, round);
  if (!b) return null;
  return diffRows(b, q, labelsBefore(q, round));
}
// What differs between two versions of a question: [what, before (removed words struck), now (added words marked)].
function diffRows(b, q, labels) {
  const rows = [];
  const add = (what, before, now) => { if (String(before ?? "") !== String(now ?? "")) rows.push([what, ...wordDiff(before, now)]); };
  const lab = labels || q.options.map((_, i) => String.fromCharCode(65 + i));
  add("Question", b.stem, q.stem);
  const keyOf = (opts) => opts.findIndex((o) => o.correct);
  if (b.options.length === q.options.length) {
    const order = lab.map((l, i) => [l, i]).sort((x, y) => x[0].localeCompare(y[0]));
    for (const [l, i] of order) {
      add(`Option ${l}`, b.options[i].text, q.options[i].text);
      add(`Option ${l}: why`, b.options[i].why, q.options[i].why);
      add(`Option ${l}: mistake it shows`, b.options[i].misconception, q.options[i].misconception);
    }
    if (keyOf(b.options) !== keyOf(q.options)) rows.push(["Answer", `<del>${esc(lab[keyOf(b.options)] || "?")}</del>`, `<ins>${esc(lab[keyOf(q.options)] || "?")}</ins>`]);
  } else rows.push(["Options", `${b.options.length} options`, `${q.options.length} options`]);
  add("Solution", b.solution, q.solution);
  add("Difficulty", DIFF[b.difficulty], DIFF[q.difficulty]);
  add("Concept", b.concept, q.concept);
  return rows;
}
function changeBox(q, round) {
  const rows = changeRows(q, round);
  if (rows === null) return `<div class="rchg none" data-changed="0"><span class="small muted">The version from the start of this stage is not available (the question was moved here from another module).</span></div>`;
  const st = roundStart.get(round);
  const edits = (editLog.get(q.id) || []).filter((e) => e.time >= st.time);
  const who = [...new Set(edits.map((e) => e.by))];
  if (!rows.length) return `<div class="rchg none" data-changed="0"><span class="small muted">No change to the question at this stage.</span></div>`;
  return `<div class="rchg" data-changed="1"><div class="rlabel">What changed at this stage${who.length ? ` · edited by ${esc(who.join(", "))} on ${esc(edits.map((e) => e.on).reverse().join(", "))}` : ""}</div>
<table class="chg"><thead><tr><th></th><th>Before</th><th>Now</th></tr></thead><tbody>${rows.map(([w, x, y]) => `<tr><th>${esc(w)}</th><td class="was">${x}</td><td class="now">${y}</td></tr>`).join("")}</tbody></table></div>`;
}
// The Reviewed page's own filter: only the questions the reviewer changed, or only the unchanged ones.
// A drop-down in the page's filter row; each card carries data-changed.
const changedControl = (n, total) => fsel("Changes", { "data-f": "test", "data-name": "changes" }, fopt("", `All (${total})`, { selected: true }) + fopt("changed=1", `Changed (${n})`, { k: "changed" }) + fopt("changed=0", `Not changed (${total - n})`, { k: "same" }), { cls: "w-s" });

// The same difficulty finding raised by several models (same decision id, so the same question and
// DIF-01) is open in several of the module's rounds: show it as one finding, with each model's
// suggestion. Its buttons rule the newest copy; tools/decide.mjs rules the other copies the same way.
function mergeSameDifficulty(decs, ch) {
  const order = (d) => ch.current_rounds.indexOf(d.round);
  const groups = new Map();
  const out = [];
  for (const d of decs) {
    if (d.decision || d.criterion_id !== "DIF-01") { out.push(d); continue; }
    if (!groups.has(d.id)) { groups.set(d.id, []); out.push(d.id); }
    groups.get(d.id).push(d);
  }
  return out.map((x) => {
    if (typeof x !== "string") return x;
    const g = groups.get(x).sort((a, b) => order(a) - order(b));
    if (g.length === 1) return g[0];
    const rep = g[g.length - 1];
    const sev = g.map((d) => d.severity).sort((a, b) => SEV_ORDER[a] - SEV_ORDER[b])[0];
    return { ...rep, severity: sev, auditors: [...new Set(g.flatMap((d) => d.auditors))], copies: g };
  });
}
const LEVEL_IN = (t) => { t = String(t || ""); const m = /\bto\s+["'“]?(easy|medium|hard)\b/i.exec(t) || [...t.matchAll(/\b(easy|medium|hard)\b/gi)].pop(); return m?.[1].replace(/^./, (c) => c.toUpperCase()); };
// The top of a merged difficulty finding: who suggested what.
function copiesBlock(d) {
  const names = (a) => a.map((x) => MODEL_NAME[x] || x).join(", ");
  const levels = d.copies.map((c) => LEVEL_IN(c.suggested_fix));
  const same = levels.every((l) => l && l === levels[0]);
  const head = `<p class="small"><b>Suggested by ${esc(names(d.auditors))}</b>${same ? ` · all suggest <b>${esc(levels[0])}</b>` : ""}. One ruling settles all ${d.copies.length}.</p>`;
  const each = d.copies.map((c) => `<li><b>${esc(names(c.auditors))}</b>${LEVEL_IN(c.suggested_fix) ? ` (suggests ${esc(LEVEL_IN(c.suggested_fix))})` : ""}: ${esc(c.summary)}</li>`).join("");
  return `${head}<ul class="small">${each}</ul>`;
}

// Where a question sits, for the copy buttons: an AI given the text then looks in the right book.
function whereAttrs(q) { return `data-level="${esc(q.level)}" data-where="${esc(`CMA ${q.level} · ${q.subject} · ${q.chapter}`)}" ${qno(q) ? `data-qno="${qno(q)}" ` : ""}`; }
function ruleCard(q, decs, ch, depth, reviewed = false) {
  // The same order and letters as the module review list and the module page: the latest model's.
  const shownRound = latestCheckRound(L.questions[q.id]) || decs[0]?.round;
  const shownOpts = lettered(q, shownRound);
  const shownByI = new Map(shownOpts.map((o) => [o.i, o.label]));
  // A finding from a model that saw the options in another order: the key from its letters to these.
  const letterKey = (d) => {
    if (!d.round || d.round === shownRound) return "";
    const theirs = lettered(q, d.round);
    if (theirs.every((o) => shownByI.get(o.i) === o.label)) return "";
    const who = (d.auditors || []).map((a) => MODEL_NAME[a] || a).join(", ") || "This model";
    return `<p class="small muted lkey">${esc(who)} saw the options in another order. Its ${theirs.map((o) => `<b>${esc(o.label)}</b> is <b>${esc(shownByI.get(o.i) || "?")}</b>`).join(", ")} here.</p>`;
  };
  const opts = shownOpts.map((o) => `<li class="${o.correct ? "ok" : ""}" data-i="${o.i}" data-label="${esc(o.label)}"><span class="ol">${esc(o.label)}</span><div class="ot">${esc(o.text)}${o.correct ? ' <span class="tag good">Answer</span>' : ""}<span class="why">${o.misconception ? `<i>${esc(o.misconception)}.</i> ` : ""}${esc(o.why || "")}</span></div></li>`).join("");
  const evidence = (d) => L.questions[q.id].checks.filter((c) => c.round === d.round).flatMap((c) => c.findings).find((f) => f.criterion_id === d.criterion_id && f.evidence)?.evidence;
  const RULED = { accept: ["good", "Accepted"], reject: ["soft", "Rejected"], modify: ["warn", "Modified"], defer: ["soft", "Deferred"], same: ["soft", "Same finding, already resolved"], remove: ["bad", "Remove from question bank"] };
  // A reviewer asked to remove the question from the question bank: approve or keep it on Reviewed.
  const removal = decs.find((d) => /^remove/i.test(d.decision));
  // SYL-01 accepted: the question is beyond the ICMAI material, so its other findings wait for a higher level.
  const beyond = decs.some((d) => d.criterion_id === "SYL-01" && /^accept/i.test(d.decision));
  const blocks = decs.slice().sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]).map((d) => {
    const [kind, kindName] = kindOf(d.criterion_id);
    const ev = evidence(d);
    const [rc, rl] = RULED[d.decision] || [];
    // The same check on this question, ruled at an earlier model's stage: shown beside an open finding.
    const before = d.decision ? null : L.questions[q.id].decisions.filter((x) => x.id === d.id && x.round !== d.round && /^(accept|modify|reject)/i.test(x.decision) && x.by !== "auto").pop();
    const beforeLine = before ? `<p class="small earlier"><b>Raised earlier by ${esc((before.auditors || []).map((a) => MODEL_NAME[a] || a).join(", ") || "another model")}:</b> ${esc({ accept: "accepted", modify: "modified", reject: "rejected" }[before.decision.split(/s/)[0].toLowerCase()])} by ${esc(before.by || "?")}${/^reject/i.test(before.decision) ? "" : ", and the question was changed"}${before.note ? ` · ${esc(before.note)}` : ""}. This model raised it again${d.severity === "critical" && /^reject/i.test(before.decision) ? "; a critical finding is always shown" : ""}.</p>` : "";
    return `<div class="dec rdec ${esc(d.severity)}" id="dec-${esc(d.id)}" data-dec="${esc(d.id)}" data-round="${esc(d.round)}" data-chapter="${esc(ch.key)}" data-open="${d.decision ? 0 : 1}" data-sev="${esc(d.severity)}" data-kind="${kind}">
<div class="h">${sevTag(d.severity)} <b>${esc(kindName)}</b><span class="crit" title="${esc(critText.get(d.criterion_id) || "")}">${esc(d.criterion_id)} · found by ${esc(d.auditors.map((a) => MODEL_NAME[a] || a).join(", "))}</span></div>
${d.copies ? copiesBlock(d) : `<p class="wrong">${esc(d.summary)}</p>`}${letterKey(d)}${beforeLine}${ev ? `<details class="evd"><summary>Evidence</summary><p class="ev small">${esc(ev)}</p></details>` : ""}${d.suggested_fix ? `<div class="fix"><span class="flabel">Suggested fix</span>${esc(d.suggested_fix)}</div>` : '<p class="small muted">No fix suggested.</p>'}
${d.decision ? `<div class="small ruled"><span class="tag ${rc}">${rl}</span> ${/^defer/i.test(d.decision) && !/^Closed when Claude moved/.test(d.note || "") ? "· fix this if the question moves to Intermediate or Final" : `by ${esc(d.by ? whoName(d.by) : "?")}${d.note ? ` · ${esc(d.note)}` : ""}`}</div>` : '<div class="small hint muted">Open. Accept, Reject or Modify on the hosted portal.</div>'}</div>`;
  }).join("");
  const changedTag = baseline[q.id] && baseline[q.id] !== hash(q) ? '<span class="tag soft">changed since import</span>' : "";
  // On Reviewed: what changed at this stage, and (for the Changes drop-down) whether anything did.
  let chg = "";
  try { chg = changeBox(q, decs[0]?.round); } catch { chg = '<div class="rchg none" data-changed="0"><span class="small muted">The version from the start of this stage is not available.</span></div>'; }
  const hist = cardHistory(q), audit = cardAudit(q);
  return `<article class="q rq" id="r-${esc(q.id)}" data-qid="${esc(q.id)}" ${whereAttrs(q)}data-chapter="${esc(ch.key)}" data-applied="${decs.every((d) => L.rounds[d.round]?.state === "audited") ? 1 : 0}"${reviewed ? ` data-changed="${chg.includes('data-changed="1"') ? 1 : 0}"` : ""}><header>${qnoTag(q)}<code>${esc(q.id)}</code><span class="chip qdiff" data-d="${q.difficulty}">${esc(DIFF[q.difficulty])}</span>${q.concept ? `<span class="chip">${esc(q.concept)}</span>` : ""}${changedTag}<a class="qlink" href="${chapterHref(ch, depth)}#q-${esc(q.id)}">Module page</a></header>${caTag(q)}
<div class="rgrid"><div class="rq-q">${relocNote(q, ch)}${removal ? removalBanner(q, decs, removal) : ""}${beyond ? beyondBanner(q) : ""}${caseBox(q)}<p class="stem">${esc(q.stem)}</p><ul class="opts">${opts}</ul>${answerLine(shownOpts)}<details class="soldet"><summary>Solution</summary><div class="sol">${esc(q.solution || "")}${renderWorking(q, esc)}</div></details></div>
<div class="rfind"><div class="rtabs" role="tablist"><button type="button" class="on" data-rt="f">Findings <span class="n">${decs.length}</span></button><button type="button" data-rt="c">What changed${chg.includes('data-changed="1"') ? ' <span class="n">✎</span>' : ""}</button><button type="button" data-rt="h">History <span class="n">${hist.n}</span></button><button type="button" data-rt="a">Audit detail</button></div>
<div data-rtp="f"><div class="rlabel">${decs.length === 1 ? "What the model found" : `${decs.length} findings`}${reviewed ? " · all ruled" : ""}</div>${blocks}</div><div data-rtp="c" hidden>${chg}</div><div data-rtp="h" hidden>${hist.html}</div><div data-rtp="a" hidden>${audit}</div></div></div></article>`;
}

const roundNo = (r) => { const m = /-r(\d+)$/.exec(r || ""); return m ? `round ${m[1]}` : r; };
// History tab: every ruling on the question, every edit and the CMA check and note, oldest first.
function cardHistory(q) {
  const ql = L.questions[q.id] || { decisions: [], checks: [] };
  const ev = [];
  const seen = new Set();
  for (const c of ql.checks) { const k = c.round + c.auditor; if (seen.has(k)) continue; seen.add(k); ev.push([caDay(c.date || ""), `${MODEL_NAME[c.auditor] || c.auditor} checked it (${roundNo(c.round)})${c.findings.length ? `: ${c.findings.length} finding${c.findings.length === 1 ? "" : "s"}` : ": nothing found"}`]); }
  const RW = { accept: "accepted", reject: "rejected", modify: "modified", defer: "deferred", remove: "asked to remove", same: "closed as the same finding" };
  for (const d of ql.decisions) if (d.decision) ev.push([roundStart.get(d.round) ? istTime(roundStart.get(d.round).time).replace(/ \d\d:\d\d IST$/, "") : "", `${roundNo(d.round)} · ${d.criterion_id} ${RW[String(d.decision).split(/[^a-z]/i)[0].toLowerCase()] || d.decision} by ${whoName(d.by)}${d.note ? ` · ${d.note}` : ""}`]);
  for (const e of (editLog.get(q.id) || []).slice().reverse()) ev.push([e.on.replace(/ \d\d:\d\d IST$/, ""), `Question edited by ${e.by}`]);
  const cr = caChecks[q.id], cn = caNotes[q.id];
  if (cr) ev.push([caDay(cr.on || ""), `Checked by CMA · ${cr.name || cr.by}`]);
  if (cn) ev.push([caDay(cn.on || ""), `CMA note · ${cn.name || cn.by}: ${cn.text}`]);
  return { n: ev.length, html: ev.length ? `<ol class="rhist">${ev.map(([on, t]) => `<li>${on ? `<span class="small muted">${esc(on)}</span> ` : ""}${esc(t)}</li>`).join("")}</ol>` : '<p class="small muted">Nothing yet.</p>' };
}
// Audit detail tab: the codes, for whoever needs them: each model's run, its blind answer, its findings.
function cardAudit(q) {
  const ql = L.questions[q.id] || { checks: [] };
  if (!ql.checks.length) return '<p class="small muted">No model has checked this question yet.</p>';
  return `<table class="raud"><thead><tr><th>Round</th><th>Model</th><th>Its own answer</th><th>Findings (criterion · severity · confidence)</th></tr></thead><tbody>${ql.checks.map((c) => `<tr><td><code>${esc(c.round)}</code><br><span class="small muted">criteria v${esc(c.criteria_version || "?")}</span></td><td>${esc(MODEL_NAME[c.auditor] || c.auditor)}</td><td>${esc(c.blind_answer ?? "—")}${c.agrees_key ? ' <span class="tag good">matches the key</span>' : c.blind_answer != null ? ' <span class="tag warn">differs from the key</span>' : ""}</td><td class="small">${c.findings.map((f) => `${esc(f.criterion_id)} · ${esc(f.severity)}${f.confidence != null ? ` · ${esc(f.confidence)}` : ""}`).join("<br>") || "none"}</td></tr>`).join("")}</tbody></table>`;
}

// The note on a question Claude moved out of this module: its findings are still ruled here.
function relocNote(q, ch) {
  const r = relocations[q.id];
  if (!r || r.status === "rejected" || !r.to) return "";
  const st = r.status === "pending" ? `Accept or reject the move on <a href="../reviewed/${chapterSlug(ch)}.html#reloc-${esc(q.id)}">Reviewed</a>.` : `Move accepted by ${esc(r.decided_by || "?")}.`;
  return `<div class="reloc-note"><b>Moved by Claude to ${esc(placeText(r.to))}.</b> ${esc(r.reason || "")} <span class="small">Its findings stay here for you to rule. ${st}</span></div>`;
}

// One question Claude moved or removed, on the Reviewed page of its original module.
function relocCard(id, r) {
  const q = items.find((x) => x.id === id);
  if (!q) return "";
  const opts = q.options.map((o, i) => `<li class="${o.correct ? "ok" : ""}"><span class="ol">${String.fromCharCode(65 + i)}</span><div class="ot">${esc(o.text)}${o.correct ? ' <span class="tag good">Answer</span>' : ""}</div></li>`).join("");
  const what = r.to ? `<b>Moved by Claude to ${esc(placeText(r.to))}.</b>` : "<b>Removed from the question bank by Claude:</b> no CMA level (Foundation, Intermediate or Final) teaches it.";
  const st = r.status === "pending" ? '<span class="tag warn">waiting for your decision</span>' : r.status === "accepted" ? `<span class="tag good">accepted</span> by ${esc(r.decided_by || "?")}, ${esc(r.decided_on || "")}` : "";
  return `<article class="q reloc" id="reloc-${esc(id)}" data-qid="${esc(id)}" data-status="${esc(r.status)}" data-kind="${r.to ? "move" : "remove"}"><header><code>${esc(id)}</code>${q.concept ? `<span class="chip">${esc(q.concept)}</span>` : ""}</header><div class="reloc-what">${what} ${esc(r.reason || "")}<div class="small">${st}</div></div>${caseBox(q)}<p class="stem">${esc(q.stem)}</p><ul class="opts">${opts}</ul>${answerLine(q.options.map((o, i) => ({ label: String.fromCharCode(65 + i), ...o })))}</article>`;
}

// The banner on a question a reviewer asked to remove. The portal adds Approve removal and Keep.
function removalBanner(q, decs, r) {
  const ids = decs.filter((d) => /^remove/i.test(d.decision)).map((d) => `${d.round}:${d.id}`).join(",");
  return `<div class="removal" data-qid="${esc(q.id)}" data-ids="${esc(ids)}"><div><b>Asked to remove from the question bank</b> by ${esc(r.by || "?")}. Reason: ${esc(r.note || "none given")}</div><div class="small muted">Approve removal takes it out of the question bank (its record is kept). Keep the question sends it back to To rule.</div></div>`;
}

// The banner on a question accepted as beyond the ICMAI material: where it should go. The portal
// adds the buttons (approve, choose another module, not in any level, ask Claude).
const placeText = (to) => (to ? `${to.level} · ${to.subject} · ${to.chapter}` : "");
function beyondBanner(q) {
  const p = placements[q.id];
  const s = p && p.status === "suggested" ? p : null;
  const who = s && /^claude/.test(s.by) ? "Claude suggests" : s ? `${esc(s.by)} suggests` : "";
  const what = s
    ? s.suggested
      ? `<b>${who} it belongs to ${esc(placeText(s.suggested))}.</b>${s.reason ? ` <span class="small">${esc(s.reason)}</span>` : ""}`
      : `<b>${who} it belongs to no level:</b> drop it, so it is in no question bank.${s.reason ? ` <span class="small">${esc(s.reason)}</span>` : ""}`
    : "Claude is deciding whether it belongs to Intermediate or Final. It moves there by itself within a minute or two, or, if it belongs to neither, it is removed from the question bank. Refresh to see where it went. If nothing happens, choose the place yourself below.";
  return `<div class="beyond" data-qid="${esc(q.id)}" data-suggested="${esc(s ? JSON.stringify(s.suggested) : "")}" data-has-suggestion="${s ? 1 : 0}"><div><b>Beyond the ICMAI ${esc(q.level)} material.</b> Its other findings are deferred and looked at again at its new level.</div><div class="place">${what}</div></div>`;
}

// Severity and Problem for a list of ruling cards: two drop-downs in the page's filter row.
// Only the severities and problems the list has are offered.
function ruleFilterControls(decs) {
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  const sevs = ["critical", "major", "minor"].map((s) => [s, decs.filter((d) => d.severity === s).length]).filter(([, n]) => n);
  const kinds = [...KINDS, ["other", "Other", []]].map(([k, name]) => [k, name, decs.filter((d) => kindOf(d.criterion_id)[0] === k).length]).filter(([, , n]) => n);
  return [
    fsel("Severity", { class: "rf", "data-dim": "sev" }, fopt("", `All (${decs.length})`, { selected: true, label: "All" }) + sevs.map(([s, n]) => fopt(s, `${cap(s)} (${n})`, { label: cap(s) })).join(""), { cls: "w-s" }),
    fsel("Problem", { class: "rf", "data-dim": "kind" }, fopt("", "All problems", { selected: true, label: "All problems" }) + kinds.map(([k, name, n]) => fopt(k, `${name} (${n})`, { label: name })).join("")),
  ];
}
// The script behind them. A card shows while one of its findings passes both drop-downs.
// Counts come from the open findings on the page, so they stay right after rulings (made here, or
// taken off by the portal because they were ruled after this page was built). portal.js calls rfRun.
// On To rule only open findings count; on Reviewed every finding is ruled, so all of them count.
// Cards the row's other drop-downs have hidden (class fhide) are left out of the counts.
const RULE_FILTER_JS = `<script>(function(){var f={sev:"",kind:""},sels=[].slice.call(document.querySelectorAll("select.rf")),bar=sels[0]&&sels[0].closest(".fbar");
var rule=!!(document.getElementById("rule-meta")||document.getElementById("diff-meta"));
function out(d){var a=d.closest("article.rq");return !!a&&(a.classList.contains("fhide")||a.classList.contains("hide-mine"))}
function run(){var n={sev:{},kind:{}},tot=0;
document.querySelectorAll(rule?".rdec[data-open='1']":".rdec").forEach(function(d){if(out(d))return;tot++;n.sev[d.dataset.sev]=(n.sev[d.dataset.sev]||0)+1;n.kind[d.dataset.kind]=(n.kind[d.dataset.kind]||0)+1});
sels.forEach(function(s){var dim=s.dataset.dim;[].forEach.call(s.options,function(o){var v=o.value,c=v?(n[dim][v]||0):tot,lab=o.getAttribute("data-label");o.textContent=(v||dim==="sev")?lab+" ("+c+")":lab;o.hidden=o.disabled=!!v&&!c;if(o.disabled&&f[dim]===v)f[dim]=""});s.value=f[dim]});
document.querySelectorAll("article.rq").forEach(function(a){var any=false;a.querySelectorAll(".rdec").forEach(function(d){var ok=(!f.sev||d.dataset.sev===f.sev)&&(!f.kind||d.dataset.kind===f.kind);d.classList.toggle("hide",!ok);if(ok&&(!rule||d.dataset.open==="1"))any=true});a.classList.toggle("hide",!any)});
if(bar&&window.fbar)fbar.sync(bar)}
window.rfRun=run;
sels.forEach(function(s){s.addEventListener("change",function(){f[s.dataset.dim]=s.value;run()})});
if(bar){bar.addEventListener("fbar",run);bar.addEventListener("fbar-clear",function(){f={sev:"",kind:""}})}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",run);else run()})();</script>`;
const ruleCards = (qs, decs, ch, depth, reviewed = false) => {
  const byQ = new Map();
  for (const d of decs) (byQ.get(d.item_id) || byQ.set(d.item_id, []).get(d.item_id)).push(d);
  const worst = (id) => Math.min(...byQ.get(id).map((d) => SEV_ORDER[d.severity]));
  return qs.filter((q) => byQ.has(q.id)).sort((a, b) => worst(a.id) - worst(b.id)).map((q) => ruleCard(q, byQ.get(q.id), ch, depth, reviewed)).join("");
};
const toRule = [];
// The Findings pages: the same open questions as To rule, by kind of finding.
const byDiff = []; // { ch, q, decs }
const reviewedList = [];

for (const ch of L.chapters) {
  const qs = items.filter((it) => chapterKey(it) === ch.key);
  // The questions reviewed here: this module's, plus those Claude moved out of it (see relocations).
  const rqs = items.filter((it) => reviewChapters(it).includes(ch.key));
  const relocHere = Object.entries(relocations).filter(([, r]) => r.status !== "rejected" && fromKey(r) === ch.key);
  const relocPending = relocHere.filter(([, r]) => r.status === "pending");
  const auditorIds = [...new Set(qs.flatMap((q) => L.questions[q.id].checks.map((c) => c.auditor)))].sort();
  const fullRounds = ch.rounds.filter((r) => r.full);

  const roundRows = fullRounds.map((r) => {
    const R = L.rounds[r.round];
    const auds = R.auditors.map((a) => `<div><b>${esc(a.id)}</b>: ${a.by_severity.critical} / ${a.by_severity.major} / ${a.by_severity.minor}${a.canaries_total ? ` · planted faults caught ${a.canaries_caught} of ${a.canaries_total}` : ""}</div>`).join("") || '<span class="muted">no auditor yet</span>';
    return `<tr><td><code>${esc(r.round)}</code>${R.part ? ` part ${R.part} of ${R.parts}` : ""}</td><td>${esc(MODEL_NAME[R.auditor] || R.auditor)}${R.stage === "claude-final" ? " (again)" : ""}</td><td>${esc({ pack: "with the model", generated: "findings ready", fixing: "fixes to apply", audited: "done" }[R.state])}</td><td>${esc(R.created_on)}</td><td>v${esc(R.criteria_version)}</td><td class="n">${R.real_questions}</td><td>${auds}</td><td class="n">${R.decisions.open} of ${R.decisions.total} open</td></tr>`;
  }).join("");
  const sampleRounds = ch.rounds.filter((r) => !r.full).map((r) => `<code>${esc(r.round)}</code> (${r.covered} question${r.covered > 1 ? "s" : ""})`).join(", ");

  const observations = fullRounds.flatMap((r) => L.rounds[r.round].auditors.filter((a) => a.observations.length || a.criteria_feedback.length).map((a) =>
    `<div class="obs"><b>${esc(a.id)}</b> on <code>${esc(r.round)}</code>${a.observations.map((o) => `<div>• ${esc(o)}</div>`).join("")}${a.criteria_feedback.length ? `<details><summary>On the criteria (${a.criteria_feedback.length})</summary>${a.criteria_feedback.map((c) => `<div>• <code>${esc(c.item_id)}</code> ${esc(c.text)}</div>`).join("")}</details>` : ""}</div>`)).join("");

  // Cross-check: each question's latest check by each auditor.
  const latestChecks = (id) => {
    const m = new Map();
    for (const c of L.questions[id].checks) if (!m.has(c.auditor) || m.get(c.auditor).date <= c.date) m.set(c.auditor, c);
    return m;
  };
  const rulingOf = (id) => {
    const ds = L.questions[id].decisions;
    if (!ds.length) return "—";
    const open = ds.filter((d) => !d.decision).length;
    return open ? `<span class="tag warn">${open} open</span>` : ds.map((d) => esc(d.decision)).join(", ");
  };
  let discrepancies = 0;
  const crossRows = qs.filter((q) => !q.dropped).map((q) => {
    const m = latestChecks(q.id);
    if (!m.size) return "";
    const key = [...m.values()][0].key;
    const differ = [...m.values()].filter((c) => !c.agrees_key).length;
    const withFinding = [...m.values()].filter((c) => c.findings.length).length;
    if (differ) discrepancies++;
    const cells = auditorIds.map((a) => {
      const c = m.get(a);
      if (!c) return '<td class="muted">—</td>';
      const fs = c.findings.map((f) => `<div class="small"><code>${esc(f.criterion_id)}</code> ${esc(f.severity)}</div>`).join("");
      return `<td>${c.agrees_key ? esc(c.blind_answer) : `<span class="tag bad">${esc(c.blind_answer)}</span>`}${fs || ' <span class="muted">clean</span>'}</td>`;
    }).join("");
    return `<tr class="${differ ? "disc" : "clean"}" data-disc="${differ || withFinding ? "1" : "0"}"><td><a href="#q-${esc(q.id)}"><code>${esc(q.id)}</code></a></td><td class="c">${esc(key)}</td>${cells}<td class="small">key ${m.size - differ}/${m.size}${withFinding ? ` · finding ${withFinding}/${m.size}` : ""}</td><td>${rulingOf(q.id)}</td></tr>`;
  }).join("");

  const lastRound = ch.last_round ? L.rounds[ch.last_round] : null;
  // A dropped question (e.g. beyond the ICMAI material at every level) is in no bank: not ruled on any more.
  const decisions = mergeSameDifficulty(rqs.filter((q) => !q.dropped).flatMap((q) => L.questions[q.id].decisions.filter((d) => roundsFor(q, ch).includes(d.round))), ch);
  // Questions placed out of this module as beyond the ICMAI material: moved up a level, or dropped.
  const placedOut = Object.entries(placements).filter(([, p]) => p.status !== "suggested" && p.from.level === ch.level && p.from.subject === ch.subject && p.from.chapter === ch.chapter);
  const placedOutHtml = placedOut.length ? `<h2>Beyond the ICMAI material: placed (${placedOut.length})</h2><table><thead><tr><th>Question</th><th>Where it went</th><th>Decided by</th></tr></thead><tbody>${placedOut.map(([id, p]) => {
    const dest = p.status === "moved" ? L.chapters.find((c) => c.level === p.to.level && c.subject === p.to.subject && c.chapter === p.to.chapter) : null;
    return `<tr><td><code>${esc(id)}</code></td><td>${p.status === "moved" ? `Moved to ${dest ? `<a href="${chapterHref(dest, 1)}#q-${esc(id)}">${esc(placeText(p.to))}</a>` : esc(placeText(p.to))}` : "<b>Removed from the question bank:</b> it belongs to neither Intermediate nor Final"}</td><td class="small">${esc(p.decided_by || "")} · ${esc(p.decided_on || "")}</td></tr>`;
  }).join("")}</tbody></table>` : "";
  const decHtml = (d) => `<div class="dec" id="dec-${esc(d.id)}" data-dec="${esc(d.id)}" data-round="${esc(d.round)}" data-open="${d.decision ? 0 : 1}"><div class="h"><code>${esc(d.id)}</code> <a href="#q-${esc(d.item_id)}"><code>${esc(d.item_id)}</code></a> <code>${esc(d.criterion_id)}</code> <span class="tag ${d.severity === "critical" ? "bad" : d.severity === "major" ? "warn" : "soft"}">${esc(d.severity)}</span> <span class="small">${esc(d.auditors.join(", "))}${d.auditors.length > 1 ? " agree" : " only"}</span></div><div>${esc(d.summary)}</div>${d.suggested_fix ? `<div class="fix small">Suggested: ${esc(d.suggested_fix)}</div>` : ""}<div class="small">${d.decision ? `<b>${esc(d.decision)}</b> by ${esc(d.by || "?")}${d.note ? ` · ${esc(d.note)}` : ""}${d.criteria && !/^none$/i.test(d.criteria) ? ` · <span class="tag soft">criteria: ${esc(d.criteria)}</span>` : ""}` : `<span class="tag warn">open</span> <span class="hint">On the hosted portal, use the buttons. In Claude Code, say: <b>"Accept ${esc(d.id)}"</b> or <b>"Reject ${esc(d.id)}: &lt;reason&gt;"</b> or <b>"Modify ${esc(d.id)}: &lt;what to do instead&gt;"</b>. Or fill the block in <code>review/rounds/${esc(d.round)}/decisions.md</code>.</span>`}</div></div>`;
  // In the resolver order nothing is put before the reviewer until ChatGPT has resolved the findings.
  // Findings of a question a reviewer moved here come from its old module's rounds, which are not held.
  const shownDec = ch.hold_rulings ? decisions.filter((d) => !ch.current_rounds.includes(d.round)) : decisions;
  const openDec = shownDec.filter((d) => !d.decision);
  const doneDec = shownDec.filter((d) => d.decision);
  // Questions a reviewer moved out of this module while their findings were open: ruled where they are now.
  const movedOut = Object.entries(moves).filter(([id, m]) => moveFromKey(m) === ch.key && byId.get(id) && !byId.get(id).dropped && chapterKey(byId.get(id)) !== ch.key && L.questions[id]?.decisions.some((d) => !d.decision && ch.current_rounds.includes(d.round)));
  const movedOutNote = movedOut.length ? `<p class="small">${movedOut.length} question${movedOut.length === 1 ? " was" : "s were"} moved from this module to another module by a reviewer. ${movedOut.length === 1 ? "Its" : "Their"} findings are ruled there: ${movedOut.map(([id, m]) => { const dest = chOfKey.get(chapterKey(byId.get(id))); return `<a href="${dest ? `${chapterSlug(dest)}.html#r-${esc(id)}` : "#"}"><code>${esc(id)}</code></a> (to ${esc(m.to.chapter)}, by ${esc(m.by)})`; }).join(" · ")}.</p>` : "";

  // The module's page on the To rule tab: only its open findings, each with its whole question.
  if (ch.active) {
    const meta = `<div id="rule-meta" hidden data-chapter="${esc(ch.key)}"></div>`;
    const crumbs = `<p class="small"><a href="../rule.html">To rule</a> › ${esc(ch.subject)}</p>`;
    // A question stays here, with all its findings, until every one of them is ruled.
    const openQ = new Set(openDec.map((d) => d.item_id));
    const ruleDec = decisions.filter((d) => openQ.has(d.item_id));
    const allQ = new Set(decisions.map((d) => d.item_id)).size;
    const doneQ = allQ - openQ.size;
    const progress = `<div class="rprog" data-total="${allQ}"><span><b id="q-left">${openQ.size}</b> question${openQ.size === 1 ? "" : "s"} left to rule</span><span class="meter"><i id="q-meter" style="width:${allQ ? Math.round((100 * doneQ) / allQ) : 0}%"></i></span><span class="small"><a href="../reviewed/${chapterSlug(ch)}.html"><b id="q-done">${doneQ}</b> on Reviewed</a> of ${allQ} with findings · ${esc(MODEL_NAME[L.rounds[ch.last_round]?.auditor] || "")} stage</span></div>`;
    const body = openDec.length
      ? `${crumbs}${meta}${secLine(ch)}<h1>${esc(ch.chapter)}</h1><p class="lead">${esc(ch.subject)}. Read the question on the left and the model's finding on the right. <b>Accept</b> takes the suggested fix, <b>Reject</b> leaves the question as it is, <b>Modify</b> lets you change the question yourself. Once every finding on a question is ruled, it moves to Reviewed. Accepting a <b>Beyond the ICMAI material</b> finding moves the question straight there: its other findings are deferred until it moves to Intermediate or Final. Most serious first.</p>${progress}<div id="act-msg" class="msg"></div>
${movedOutNote}${relocPending.some(([, r]) => !r.to) ? `<p class="small">Claude removed ${relocPending.filter(([, r]) => !r.to).length} question(s) of this module from the question bank. Accept or reject each removal on <a href="../reviewed/${chapterSlug(ch)}.html">Reviewed</a>.</p>` : ""}${chapterBar(ch, { id: "rfbar", rows: "#rcards article.rq", noun: "questions", extra: ruleFilterControls(ruleDec), none: "Nothing open under these filters: those findings are ruled already. Choose another option, or Reset." })}${RULE_FILTER_JS}<div id="rcards">${ruleCards(rqs, ruleDec, ch, 1)}</div>`
      : `${crumbs}${meta}${secLine(ch)}<h1>${esc(ch.chapter)}</h1><p class="lead">Nothing left to rule in this module. Next step: <b>${esc(ch.next.text)}</b>, on the <a href="${chapterHref(ch, 1)}">module page</a>.</p>${movedOutNote}${chapterBar(ch)}`;
    writeFileSync(join(DIST, "rule", `${chapterSlug(ch)}.html`), page({ title: `To rule · ${ch.subject} · ${ch.chapter}`, body, depth: 1, active: "To rule" }), "utf8");
    if (openDec.length) toRule.push({ ch, decs: openDec });
    for (const q of rqs) if (openQ.has(q.id)) byDiff.push({ ch, q, decs: ruleDec.filter((d) => d.item_id === q.id) });

    // The module's page on the Reviewed tab: questions whose findings at this stage are all ruled.
    // They leave To rule and wait here for the fixes to be applied and the stage approved.
    const revDec = doneDec.filter((d) => !openQ.has(d.item_id));
    const revQs = new Set(revDec.map((d) => d.item_id)).size;
    const revChanged = rqs.filter((q) => revDec.some((d) => d.item_id === q.id)).filter((q) => (changeRows(q, revDec.find((d) => d.item_id === q.id).round) || []).length).length;
    const rcrumbs = `<p class="small"><a href="../reviewed.html">Reviewed</a> › ${esc(ch.subject)}</p>`;
    const rmeta = `<div id="reviewed-meta" hidden data-chapter="${esc(ch.key)}"></div>`;
    const relocHtml = relocHere.length ? `<h2 id="reloc">Moved or removed by Claude (${relocHere.length}${relocPending.length ? `, ${relocPending.length} waiting` : ""})</h2><p class="small">Claude found these questions belong to another module or level, or to no CMA level, and moved or removed them. <b>Accept</b> keeps the change; <b>Reject</b> puts the question back in this module exactly as it was. A moved question's findings are still ruled on this module's To rule page.</p><div id="reloc-cards">${relocHere.sort(([, a], [, b]) => (a.status === "pending" ? 0 : 1) - (b.status === "pending" ? 0 : 1)).map(([id, r]) => relocCard(id, r)).join("")}</div>` : "";
    const rbody = revDec.length
      ? `${rcrumbs}${rmeta}${secLine(ch)}<h1>${esc(ch.chapter)}</h1><p class="lead">${esc(ch.subject)} · ${revQs} reviewed question${revQs > 1 ? "s" : ""} at the ${esc(MODEL_NAME[L.rounds[ch.last_round]?.auditor] || "current")} stage, waiting for approval. Next step for the module: <b>${esc(ch.next.text)}</b>, on the <a href="${chapterHref(ch, 1)}">module page</a>. Use <b>Edit</b> to change a question, or <b>Change ruling</b> to send it back to <a href="../rule/${chapterSlug(ch)}.html">To rule</a>.</p><div id="act-msg" class="msg"></div>
${relocHtml}${chapterBar(ch, { id: "rfbar", rows: "#rcards article.rq", noun: "questions", extra: [...ruleFilterControls(revDec), changedControl(revChanged, revQs)] })}${RULE_FILTER_JS}<div id="rcards">${ruleCards(rqs, revDec, ch, 1, true)}</div>`
      : `${rcrumbs}${rmeta}${secLine(ch)}<h1>${esc(ch.chapter)}</h1><p class="lead">No question in this module is fully ruled at the current stage yet.${openDec.length ? ` ${openDec.length} finding(s) are waiting on <a href="../rule/${chapterSlug(ch)}.html">To rule</a>.` : ""}</p><div id="act-msg" class="msg"></div>${chapterBar(ch)}${relocHtml}`;
    const removed = qs.filter((q) => q.dropped?.kind === "removed");
    const removedHtml = removed.length ? `<h2>Removed from the question bank (${removed.length})</h2><table><thead><tr><th>Question</th><th>Reason</th><th>Asked by</th><th>Approved</th></tr></thead><tbody>${removed.map((q) => `<tr><td>${qnoTag(q)}<code>${esc(q.id)}</code></td><td class="small">${esc(q.dropped.reason.replace(/^Removed from the question bank: /, ""))}</td><td class="small">${esc(q.dropped.requested_by || "")}</td><td class="small">${esc(q.dropped.by)}, ${esc(q.dropped.on)}</td></tr>`).join("")}</tbody></table>` : "";
    writeFileSync(join(DIST, "reviewed", `${chapterSlug(ch)}.html`), page({ title: `Reviewed · ${ch.subject} · ${ch.chapter}`, body: rbody + placedOutHtml + removedHtml, depth: 1, active: "Reviewed" }), "utf8");
    if (revDec.length || relocPending.length) reviewedList.push({ ch, decs: revDec, qs: revQs, changed: revChanged, reloc: relocPending.length });
  }

  const byCrit = Object.entries(ch.by_criterion).sort((a, b) => b[1] - a[1]).map(([cid, n]) => {
    const list = qs.filter((q) => L.questions[q.id].checks.some((c) => ch.current_rounds.includes(c.round) && c.findings.some((f) => f.criterion_id === cid)));
    return `<h3 id="crit-${esc(cid)}"><code>${esc(cid)}</code> · ${n} question(s) · ${esc(current.criteria.find((c) => c.id === cid)?.text || "")}</h3><p class="small">${list.map((q) => `<a href="#q-${esc(q.id)}">${esc(q.id)}</a>`).join(" · ")}</p>`;
  }).join("");

  // Final pack
  const changed = qs.filter((q) => baseline[q.id] && baseline[q.id] !== hash(q));
  const dropped = qs.filter((q) => q.dropped);
  const exportFile = exported.chapters[ch.key];
  const pack = `<table><tbody>
<tr><th>Stage</th><td>${stage(ch)}${ch.signoff ? ` · signed off by ${esc(ch.signoff.by)} on ${esc(ch.signoff.date)} under v${esc(ch.signoff.version)}${ch.signoff.note ? ` · ${esc(ch.signoff.note)}` : ""}` : ""}</td></tr>
<tr><th>Checked by</th><td>${fullRounds.map((r) => `${esc(r.round)} (${L.rounds[r.round].auditors.map((a) => a.id).join(", ") || "no auditor"})`).join("; ") || "—"}</td></tr>
<tr><th>Questions</th><td>${ch.questions + ch.dropped} imported · ${ch.questions} in play · ${ch.dropped} dropped</td></tr>
<tr><th>Changed since import</th><td>${changed.length}${changed.length ? `: ${changed.map((q) => `<a href="#q-${esc(q.id)}">${esc(q.id)}</a>`).join(", ")}` : ""}</td></tr>
<tr><th>Key agreement</th><td>${ch.key_agreement.checked ? `${ch.key_agreement.agree_all} of ${ch.key_agreement.checked} checked questions: every auditor's blind answer matched our key` : "no checks yet"}</td></tr>
<tr><th>Dropped</th><td>${dropped.length ? dropped.map((q) => `<code>${esc(q.id)}</code>: ${esc(q.dropped.reason)} (${esc(q.dropped.by)}, ${esc(q.dropped.on)})`).join("<br>") : "none"}</td></tr>
<tr><th>Export</th><td>${exportFile ? `<a href="../export/${esc(exportFile)}">module export (JSON, ${ch.questions} questions)</a>` : "offered once the module is Reviewed"}</td></tr>
</tbody></table>`;

  // Every question
  const qHtml = qs.map((q) => {
    const Q = L.questions[q.id];
    // Same order and letters as the module review list (the order the latest model saw).
    const shownRound = latestCheckRound(Q);
    const shown = lettered(q, shownRound);
    const reordered = shown.some((o, n) => o.i !== n);
    const opts = shown.map((o) => `<li class="${o.correct ? "ok" : ""}" data-i="${o.i}" data-label="${esc(o.label)}"><b class="oltr">${esc(o.label)}.</b> ${esc(o.text)}${o.correct ? ' <span class="tag good">key</span>' : ""}<span class="why">${o.misconception ? `<i>${esc(o.misconception)}.</i> ` : ""}${esc(o.why)}</span></li>`).join("");
    const orderNote = reordered ? `<p class="small muted ordnote">Options in the same A to D order as the module review list (the order ${esc(MODEL_NAME[L.rounds[shownRound]?.auditor] || "the latest model")} saw).</p>` : "";
    const sortedChecks = Q.checks.slice().sort((a, b) => b.date.localeCompare(a.date));
    const allAgree = sortedChecks.length > 1 && sortedChecks.every((c) => c.agrees_key);
    const checkLine = (c) => {
      const pick = blindChoice(q, c, shown);
      const who = `<b>${esc(c.auditor)}</b> on <code>${esc(c.round)}</code> (v${esc(c.criteria_version)})`;
      const clean = c.findings.length ? "" : " · clean";
      if (!pick) return `${who}: blind answer ${c.agrees_key ? esc(c.blind_answer) : `<span class="tag bad">${esc(c.blind_answer)}, key ${esc(c.key)}</span>`}${clean}`;
      const said = `${pick.label ? `<b>${esc(pick.label)}</b> ` : ""}“${esc(pick.text)}”`;
      const ownLetter = pick.label && pick.label !== c.blind_answer ? ` <span class="muted">(it saw this option as ${esc(c.blind_answer)})</span>` : "";
      return `${who}: chose ${said}${ownLetter} ${c.agrees_key ? '<span class="tag good">same as the answer</span>' : '<span class="tag bad">not our answer</span>'}${clean}`;
    };
    const checks = (allAgree ? `<div class="small" style="margin-top:8px"><b>All ${sortedChecks.length} models chose the same answer as ours.</b> Each saw the options shuffled, so each called it by its own letter.</div>` : "") + sortedChecks.map((c) => `<div class="small" style="margin-top:6px">${checkLine(c)}</div>${c.findings.map(findingHtml).join("")}`).join("");
    const decs = Q.decisions.map((d) => `<div class="small"><code>${esc(d.id)}</code> ${esc(d.criterion_id)}: ${d.decision ? `<b>${esc(d.decision)}</b> by ${esc(d.by || "?")}${d.note ? ` · ${esc(d.note)}` : ""}` : '<span class="tag warn">open</span>'}</div>`).join("");
    return `<article class="q" id="q-${esc(q.id)}" data-qid="${esc(q.id)}" ${whereAttrs(q)}data-flag="${Q.checks.some((c) => c.findings.length || !c.agrees_key) ? "1" : "0"}"><header>${qnoTag(q)}<code>${esc(q.id)}</code><span class="qdiff" data-d="${q.difficulty}">${esc(DIFF[q.difficulty])}</span><span>${esc(q.unit || "")}</span><span>${esc(q.concept)}</span>${q.concept_id ? `<code>${esc(q.concept_id)}</code>` : ""}${q.dropped ? `<span class="tag bad">dropped: ${esc(q.dropped.reason)}</span>` : ""}${q.moved_from ? `<span class="tag soft">moved from ${esc(q.moved_from.level)} · ${esc(q.moved_from.subject)} · ${esc(q.moved_from.chapter)} on ${esc(q.moved_from.on)}</span>` : ""}${baseline[q.id] && baseline[q.id] !== hash(q) ? '<span class="tag soft">changed since import</span>' : ""}</header>${caTag(q)}
${caseBox(q)}<p class="stem">${esc(q.stem)}</p>${orderNote}<ul class="opts">${opts}</ul>${answerLine(shown)}<details><summary>Solution</summary><p class="solp">${esc(q.solution)}</p>${renderWorking(q, esc)}</details>${checks || '<div class="small muted">Not checked yet.</div>'}${decs}</article>`;
  }).join("");

  const body = `<p class="small"><a href="../tracker.html">Tracker</a> › <a href="${subjectHref(ch.level, ch.subject, 1)}">${esc(ch.level)} · ${esc(ch.subject)}</a></p>
<div id="chapter-meta" hidden data-chapter="${esc(ch.key)}" data-round="${esc(ch.last_round || "")}" data-rounds="${esc(ch.current_rounds.join(","))}" data-step="${esc(ch.step || "")}" data-next-action="${esc(ch.next.action)}" data-next-auditor="${esc(ch.next.auditor || "")}" data-next-text="${esc(ch.next.text)}" data-accepted="${ch.accepted || 0}" data-status="${esc(ch.status)}" data-stage="${esc(ch.stage)}" data-stage-label="${esc(ch.stage_label)}" data-level="${esc(ch.level)}" data-subject="${esc(ch.subject)}" data-no="${ch.chapter_no}"></div>
${secLine(ch)}<h1>${esc(ch.chapter)}</h1><p class="lead">${ch.active ? `<a href="../review/${chapterSlug(ch)}.html"><b>Module review: every question, all three models</b></a> · ` : ""}${ch.questions} questions · Status <b>${esc(ch.status)}</b> · Next step: <b>${esc(ch.next.text)}</b>${ch.last_version ? ` · criteria v${esc(ch.last_version)}` : ""}</p>
${chapterBar(ch)}${orderStrip(ch)}
${ch.rejected ? `<p class="small">${ch.rejected} finding(s) at the current stage were rejected by the Academic Lead and no longer count.</p>` : ""}<h2>Rounds</h2>${roundRows ? `<table><thead><tr><th>Round</th><th>Model</th><th>State</th><th>Date</th><th>Criteria</th><th class="n">Questions</th><th>Auditors (critical / major / minor)</th><th class="n">Decisions</th></tr></thead><tbody>${roundRows}</tbody></table>` : '<p class="small">No full audit of this module yet.</p>'}${sampleRounds ? `<p class="small">Also touched by sample rounds: ${sampleRounds}.</p>` : ""}
${observations ? `<h2>Module-level observations</h2>${observations}` : ""}
<h2>Every model's answers</h2>${crossRows ? `<p class="small">Each column is a model's latest check of the question. ${discrepancies} question(s) where a model's blind answer differs from our key.</p>
${filterBar({ rows: "#cross tbody tr", noun: "questions", controls: [fsel("Show", { "data-f": "test", "data-name": "answers" }, fopt("", "All checked questions", { selected: true }) + fopt("disc=1", "Discrepancies and findings only", { k: "disc" }), { cls: "w-l" })] })}
<table id="cross"><thead><tr><th>Question</th><th>Key</th>${auditorIds.map((a) => `<th>${esc(a)}</th>`).join("")}<th>Agreement</th><th>Ruling</th></tr></thead><tbody>${crossRows}</tbody></table>` : '<p class="small">No auditor has checked this module yet.</p>'}
<h2>Findings at the current stage${ch.step ? ` (${esc(MODEL_NAME[L.rounds[ch.last_round].auditor])}${ch.current_rounds.length ? `, <code>${ch.current_rounds.map(esc).join("</code>, <code>")}</code>` : ""})` : ""}</h2>${(() => {
    // Each question is ruled in one place only: To rule while any finding on it is open, then Reviewed.
    if (!decisions.length) return '<p class="small">None.</p>';
    const openQs = new Set(openDec.map((d) => d.item_id));
    const doneQs = new Set(doneDec.filter((d) => !openQs.has(d.item_id)).map((d) => d.item_id));
    return `<div class="cards"><div class="card"><h3>To rule</h3><b>${openQs.size}</b> question${openQs.size === 1 ? "" : "s"} · ${openDec.length} open finding${openDec.length === 1 ? "" : "s"}<br>${openQs.size ? `<a href="../rule/${chapterSlug(ch)}.html">Rule on them</a>` : '<span class="muted">nothing left</span>'}</div>
<div class="card"><h3>Reviewed</h3><b>${doneQs.size}</b> question${doneQs.size === 1 ? "" : "s"}, every finding ruled<br>${doneQs.size ? `<a href="../reviewed/${chapterSlug(ch)}.html">See them, edit or change a ruling</a>` : '<span class="muted">none yet</span>'}</div></div>`;
  })()}
${byCrit ? `<h2>Failing questions by criterion</h2>${byCrit}` : ""}
<h2>Final review pack</h2>${pack}
<h2>Questions (${qs.length})</h2>${filterBar({ rows: "#qs > article.q", noun: "questions", controls: [fsel("Show", { "data-f": "test", "data-name": "questions" }, fopt("", `All questions (${qs.length})`, { selected: true }) + fopt("flag=1", `With a finding or a differing answer (${qs.filter((q) => L.questions[q.id].checks.some((c) => c.findings.length || !c.agrees_key)).length})`, { k: "flag" }), { cls: "w-l" })] })}<div id="qs">${qHtml}</div>`;
  writeFileSync(join(DIST, "chapters", `${chapterSlug(ch)}.html`), page({ title: `${ch.subject} · ${ch.chapter}`, body, depth: 1 }), "utf8");
}

// --- Module review: every question of a module on one page, the three models side by side -----
// Question (always the latest version, with a History tab) | Claude | Gemini | ChatGPT. The filters
// on top choose which questions to see. Clicking a question opens it where it is ruled or shown in full.
const JUDGE = new Set(["difficulty", "syllabus", "other"]);
const isGptCommit = (s) => /chatgpt resolver/i.test(s || "");
const person = (x) => (x === "gpt" ? "ChatGPT" : x === "auto" ? "the tool" : x ? x[0].toUpperCase() + x.slice(1) : "?");
const RULED_WORD = { accept: "Accepted", reject: "Rejected", modify: "Modified", defer: "Deferred", same: "Same finding, already resolved", remove: "Asked to remove" };
const ruledWord = (d) => RULED_WORD[String(d.decision).split(/[^a-z]/i)[0].toLowerCase()] || d.decision;
// ChatGPT's own findings from its resolver replies (review/trials/*/*resolver.json), by question.
const resolverNotes = new Map();
{
  const base = join(ROOT, "review", "trials");
  for (const d of existsSync(base) ? readdirSync(base) : []) {
    let files = [];
    try { files = readdirSync(join(base, d)).filter((f) => f.endsWith("resolver.json")); } catch { files = []; }
    for (const f of files) {
      let j;
      try { j = JSON.parse(readFileSync(join(base, d, f), "utf8").replace(/^\uFEFF/, "")); } catch { continue; }
      const add = (list, type) => {
        for (const x of Array.isArray(list) ? list : []) {
          if (!x || !x.question_id) continue;
          (resolverNotes.get(x.question_id) || resolverNotes.set(x.question_id, []).get(x.question_id)).push({ type, criterion_id: x.criterion || "OTHER", severity: x.severity || "minor", problem: x.problem || "", fix: x.fix || x.suggested || "" });
        }
      };
      add(j.new_findings, "fixed");
      add(j.judgement_findings, "judgement");
    }
  }
  // Replies taken in by tools/resolver.mjs are kept in the round.
  for (const r of existsSync(join(ROOT, "review", "rounds")) ? readdirSync(join(ROOT, "review", "rounds")) : []) {
    const f = join(ROOT, "review", "rounds", r, "resolver", "reply.json");
    if (!existsSync(f)) continue;
    let j;
    try { j = JSON.parse(readFileSync(f, "utf8").replace(/^\uFEFF/, "")); } catch { continue; }
    for (const [list, type] of [[j.new_findings, "fixed"], [j.judgement_findings, "judgement"]]) for (const x of Array.isArray(list) ? list : []) {
      if (!x || !x.question_id) continue;
      (resolverNotes.get(x.question_id) || resolverNotes.set(x.question_id, []).get(x.question_id)).push({ type, criterion_id: x.criterion || "OTHER", severity: x.severity || "minor", problem: x.problem || "", fix: x.fix || x.suggested || "" });
    }
  }
}
const kindTag = (cid) => { const [k, name] = kindOf(cid); return `<span class="ck ${JUDGE.has(k) ? "judge" : k === "answer" ? "key" : "fix"}" title="${esc(cid)}: ${esc(critText.get(cid) || "")}">${esc(name)}</span>`; };
const plainOpts = (q) => q.options.map((o, i) => ({ label: String.fromCharCode(65 + i), ...o }));
const optList = (opts) => `<ul class="opts">${opts.map((o) => `<li class="${o.correct ? "ok" : ""}"><b class="oltr">${esc(o.label)}.</b> ${esc(o.text)}</li>`).join("")}</ul>`;
const chgTable = (rows) => `<table class="chg"><thead><tr><th></th><th>Before</th><th>Now</th></tr></thead><tbody>${rows.map(([w, x, y]) => `<tr><th>${esc(w)}</th><td class="was">${x}</td><td class="now">${y}</td></tr>`).join("")}</tbody></table>`;
// A change in a few words: "Question · Options A, C · Option explanations · Answer: A → B".
function changeSummary(rows) {
  const out = [];
  const has = (w) => rows.some(([x]) => x === w);
  if (has("Question")) out.push("Question");
  const optLetters = rows.map(([w]) => /^Option (S+)$/.exec(w)?.[1]).filter(Boolean);
  if (optLetters.length) out.push(`Option${optLetters.length > 1 ? "s" : ""} ${optLetters.map(esc).join(", ")}`);
  if (has("Options")) out.push("Options");
  if (rows.some(([w]) => /^Option S+: /.test(w))) out.push("Option explanations");
  for (const [w, x, y] of rows) if (w === "Answer" || w === "Difficulty") out.push(`${esc(w)}: ${x} → ${y}`);
  if (has("Solution")) out.push("Solution");
  if (has("Concept")) out.push("Concept tag");
  return out;
}
// The exam attempts (review/attempts.json). A question with no "attempts" list applies to all of them.
const ATTEMPTS = existsSync(join(ROOT, "review", "attempts.json")) ? JSON.parse(readFileSync(join(ROOT, "review", "attempts.json"), "utf8")).attempts.map((a) => a.name) : [];
const ATTEMPT_NAMES = [...new Set(ATTEMPTS)];
const reviewIndex = [];
// Every active module in reading order (level, subject, module), for Previous / Next and the
// Level and Module chooser at the top of each module review page (review/chapters.json).
const reviewOrder = (() => {
  const subjAt = new Map();
  for (const c of L.chapters) { const k = `${c.level}|${c.subject}`; if (!subjAt.has(k)) subjAt.set(k, subjAt.size); }
  return L.chapters.filter((c) => c.active).slice().sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || subjAt.get(`${a.level}|${a.subject}`) - subjAt.get(`${b.level}|${b.subject}`) || a.chapter_no - b.chapter_no);
})();
mkdirSync(join(DIST, "review"), { recursive: true });
writeFileSync(join(DIST, "review", "chapters.json"), JSON.stringify(reviewOrder.map((c) => [c.level, c.subject, secTxt(c) + c.chapter, `${chapterSlug(c)}.html`, c.key])), "utf8");
const shortCh = (c, from) => `${c.level !== from.level ? `${c.level} · ` : ""}${c.subject !== from.subject || c.level !== from.level ? `${c.subject} · ` : ""}${c.chapter.split(":")[0]}`;
function chapterNav(ch) {
  const i = reviewOrder.indexOf(ch), prev = reviewOrder[i - 1], next = reviewOrder[i + 1];
  return `<div class="crvnav">${prev ? `<a href="${chapterSlug(prev)}.html" title="${esc(prev.level)} · ${esc(prev.subject)} · ${esc(prev.chapter)}">‹ Previous: ${esc(shortCh(prev, ch))}</a>` : "<span></span>"}<span class="gap"></span>${next ? `<a href="${chapterSlug(next)}.html" title="${esc(next.level)} · ${esc(next.subject)} · ${esc(next.chapter)}">Next: ${esc(shortCh(next, ch))} ›</a>` : ""}</div>`;
}
for (const ch of L.chapters.filter((c) => c.active)) {
  const qs = items.filter((it) => chapterKey(it) === ch.key && !it.dropped);
  const hist = new Map();
  for (const f of new Set(qs.map((q) => q.__file))) for (const [id, v] of Object.entries(fileHistory(f))) hist.set(id, v);
  const roundTime = (c) => roundStart.get(c.round)?.time || Math.floor(Date.parse(c.date) / 1000) || 0;
  const gptSeen = ch.current_rounds.some((r) => L.rounds[r]?.resolved) || ch.history.some((h) => h.auditor === "gpt") || [...hist.values()].some((vs) => vs.some((v) => isGptCommit(v.s)));
  const n = { ok: 0, rad: 0, gpt: 0, find: 0, ca: 0, gptca: 0 };
  // CMA spot check: every question ChatGPT changed or wrote, as a full card (spot/<chapter>.html).
  const spotCards = [];
  const kindCount = {};
  const byCount = {};
  const rows = qs.map((q, qi) => {
    const Q = L.questions[q.id];
    const checks = Q.checks.slice().sort((a, b) => roundTime(a) - roundTime(b));
    const decOf = (round, cid) => Q.decisions.find((d) => d.round === round && d.criterion_id === cid);
    const opts = lettered(q, checks.length ? checks[checks.length - 1].round : null);
    const notes = resolverNotes.get(q.id) || [];
    // Versions from Git: the first is the original, the rest are changes that altered the wording, key or level.
    const versions = hist.get(q.id) || [];
    const changes = versions.slice(1).map((v, i) => ({ v, rows: diffRows(versions[i].q, v.q) })).filter((c) => c.rows.length);
    const gptChanges = changes.filter((c) => isGptCommit(c.v.s));
    const addedByGpt = versions.length > 0 && isGptCommit(versions[0].s);
    const findingsOf = (aud) => {
      const m = new Map();
      for (const c of checks) if (c.auditor === aud) for (const f of c.findings) m.set(f.criterion_id, { ...f, round: c.round });
      return [...m.values()];
    };
    const kinds = new Set();
    const by = new Set();
    const cell = (aud) => {
      if (!checks.some((c) => c.auditor === aud)) return "";
      const fs = findingsOf(aud);
      if (!fs.length) return '<span class="none">No finding</span>';
      by.add(aud);
      return fs.map((f) => {
        const k = kindOf(f.criterion_id)[0];
        kinds.add(k);
        const d = decOf(f.round, f.criterion_id);
        return `<div class="cf">${kindTag(f.criterion_id)}${d && !d.decision ? (ch.hold_rulings ? ' <span class="tag soft">with ChatGPT</span>' : ' <span class="tag warn">to rule</span>') : ""}<p>${esc(f.summary)}</p></div>`;
      }).join("");
    };
    const claudeCell = cell("claude") || '<span class="none">Not checked yet</span>';
    const geminiCell = cell("gemini") || '<span class="none">Not checked yet</span>';
    // ChatGPT: what it changed, what it ruled, and its own findings.
    const gptParts = [];
    if (addedByGpt) gptParts.push('<div class="cf"><span class="glabel">New question</span><p>Written by ChatGPT in its resolver pass.</p></div>');
    for (const c of gptChanges) {
      const names = changeSummary(c.rows);
      gptParts.push(`<div class="cf"><span class="glabel">Changed · ${esc(istTime(c.v.t))}</span><p>${names.join(" · ")}</p><details><summary>Before and now</summary>${chgTable(c.rows)}</details></div>`);
    }
    const gptRuled = Q.decisions.filter((d) => d.by === "gpt" && d.decision);
    if (gptRuled.length) gptParts.push(`<div class="cf"><span class="glabel">Its ruling on earlier findings</span>${gptRuled.map((d) => `<p>${esc((d.auditors || []).map((a) => MODEL_NAME[a] || a).join(", "))}'s ${esc(kindOf(d.criterion_id)[1].toLowerCase())} finding: <b>${esc(String(ruledWord(d)).toLowerCase())}</b>${d.note ? ` <span class="small muted">${esc(d.note.replace(/^ChatGPT resolver:\s*/i, ""))}</span>` : ""}</p>`).join("")}</div>`);
    const gptOwn = cell("gpt");
    if (gptOwn && !/class="none"/.test(gptOwn)) gptParts.push(`<span class="glabel">Its own findings</span>${gptOwn}`);
    for (const x of notes) {
      const k = kindOf(x.criterion_id)[0];
      kinds.add(k);
      by.add("gpt");
      gptParts.push(`<div class="cf">${kindTag(x.criterion_id)} <span class="small muted">${x.type === "judgement" ? "judgement point, question not changed" : "found and corrected by ChatGPT"}</span><p>${esc(x.problem)}</p>${x.fix ? `<p class="small muted">${x.type === "judgement" ? "Suggests" : "Fix"}: ${esc(x.fix)}</p>` : ""}</div>`);
    }
    if (gptChanges.length || addedByGpt) by.add("gpt");
    const gptCell = gptParts.length ? gptParts.join("") : gptSeen ? '<span class="none">No change · No finding</span>' : '<span class="none">Not with ChatGPT yet</span>';

    // History: the original question, then every model check, ruling and change, oldest first.
    const ev = [];
    const day = (t) => istTime(t).replace(/ \d\d:\d\d IST$/, "");
    if (versions.length) {
      const v0 = versions[0];
      const same = !changes.length;
      ev.push({ t: v0.t - 1, html: `<li><span class="who">${addedByGpt ? "Written by ChatGPT" : "Original question"} · ${esc(day(v0.t))}</span>${same ? "<p>Same as the question shown. Not changed since.</p>" : `<div class="orig"><p class="stem">${esc(v0.q.stem)}</p>${optList(plainOpts(v0.q))}${answerLine(plainOpts(v0.q))}</div>`}</li>` });
    }
    for (const c of checks) {
      const fs = c.findings.map((f) => {
        const d = decOf(c.round, f.criterion_id);
        return `<div class="cf">${kindTag(f.criterion_id)}<p>${esc(f.summary)}</p><p class="small">${d ? (d.decision ? `<b>${esc(ruledWord(d))}</b> by ${esc(person(d.by))}${d.note ? ` · ${esc(d.note)}` : ""}` : '<span class="tag warn">waiting for a ruling</span>') : ""}</p></div>`;
      }).join("");
      ev.push({ t: roundTime(c), html: `<li class="h-${esc(c.auditor)}"><span class="who">${esc(MODEL_NAME[c.auditor] || c.auditor)} · ${esc(c.date)}</span>${fs || "<p>No finding.</p>"}</li>` });
    }
    for (const c of changes) {
      const gpt = isGptCommit(c.v.s);
      const m = /by editing \S+ \([^)]*\) \(([^)]+)\)$/.exec(c.v.s) || /proposed by [^,]+, applied by ([^:\s]+)/.exec(c.v.s);
      ev.push({ t: c.v.t, html: `<li class="${gpt ? "h-gpt" : m ? "h-rad" : "h-fix"}"><span class="who">${gpt ? "Changed by ChatGPT" : m ? `Edited by ${esc(person(m[1]))}` : "Fix applied"} · ${esc(istTime(c.v.t))}</span><p class="small muted">${esc(c.v.s)}</p>${chgTable(c.rows)}</li>` });
    }
    ev.sort((a, b) => a.t - b.t);

    // A question a reviewer moved here: its findings from its old module are ruled here (roundsFor).
    const qRounds = roundsFor(q, ch), movedIn = (d) => !ch.current_rounds.includes(d.round);
    const open = Q.decisions.some((d) => !d.decision && qRounds.includes(d.round) && (!ch.hold_rulings || movedIn(d)));
    const openN = Q.decisions.filter((d) => !d.decision && qRounds.includes(d.round)).length;
    const ruledHere = Q.decisions.some((d) => qRounds.includes(d.round));
    const one = `?one=${encodeURIComponent(q.id)}`;
    const inPanel = open ? `../rule/${chapterSlug(ch)}.html${one}` : ruledHere ? `../reviewed/${chapterSlug(ch)}.html${one}` : `${chapterHref(ch, 1)}${one}`;
    const detail = open ? `../rule/${chapterSlug(ch)}.html#r-${esc(q.id)}` : ruledHere ? `../reviewed/${chapterSlug(ch)}.html#r-${esc(q.id)}` : `${chapterHref(ch, 1)}#q-${esc(q.id)}`;
    const anyFinding = checks.some((c) => c.findings.length) || notes.length > 0;
    const ok = !anyFinding && !changes.length && !addedByGpt;
    if ([...kinds].some((k) => JUDGE.has(k))) kinds.add("judge");
    if (ok) n.ok++;
    if (open) n.rad++;
    if (gptChanges.length || addedByGpt) n.gpt++;
    if (anyFinding) n.find++;
    const ca = caState(q);
    if (ca === "ok") n.ca++;
    if ((gptChanges.length || addedByGpt) && ca === "ok") n.gptca++;
    if (gptChanges.length || addedByGpt) {
      const fullOpts = opts.map((o) => `<li class="${o.correct ? "ok" : ""}" data-i="${o.i}" data-label="${esc(o.label)}"><b class="oltr">${esc(o.label)}.</b> ${esc(o.text)}${o.correct ? ' <span class="tag good">Answer</span>' : ""}<span class="why">${o.misconception ? `<i>${esc(o.misconception)}.</i> ` : ""}${esc(o.why || "")}</span></li>`).join("");
      spotCards.push(`<article class="q spot hide" id="s-${esc(q.id)}" data-qid="${esc(q.id)}" ${whereAttrs(q)}data-ca="${ca}" data-n="${qi + 1}"><header><b class="spotno"></b>${qnoTag(q)}<code>${esc(q.id)}</code><span class="chip qdiff" data-d="${q.difficulty}">${esc(DIFF[q.difficulty])}</span>${q.concept ? `<span class="chip">${esc(q.concept)}</span>` : ""}${addedByGpt ? '<span class="tag soft">new</span>' : ""}</header>${caTag(q)}
<div class="spotgrid"><div class="spotq">${caseBox(q)}<p class="stem">${esc(q.stem)}</p><ul class="opts">${fullOpts}</ul>${answerLine(opts)}<details class="soldet" open><summary>Solution</summary><div class="sol">${esc(q.solution || "")}${renderWorking(q, esc)}</div></details></div>
<div class="spotgpt"><div class="rlabel">What ChatGPT did</div>${gptCell.replace(/<details>/g, "<details open>")}</div></div></article>`);
    }
    if (ca !== "none") { const r = caChecks[q.id]; ev.push({ t: Math.floor(Date.parse(r.when || r.on) / 1000), html: `<li class="h-rad"><span class="who">Checked by CMA · ${esc(r.name || r.by)} · ${esc(caDay(r.on))}</span><p class="small">${ca === "ok" ? "Spot-checked by a CMA after the model review. Not changed since." : "Spot-checked by a CMA; the question was changed after this check."}</p></li>` }); ev.sort((a, b) => a.t - b.t); }
    for (const k of kinds) kindCount[k] = (kindCount[k] || 0) + 1;
    for (const b of by) byCount[b] = (byCount[b] || 0) + 1;
    const attempts = Array.isArray(q.attempts) && q.attempts.length ? q.attempts.join(", ") : "All attempts";
    {
      const decided = Q.decisions.filter((d) => d.decision);
      const held = ch.hold_rulings && Q.decisions.some((d) => !d.decision && ch.current_rounds.includes(d.round));
      const names = [...new Set(decided.map((d) => d.by || "unknown"))];
      const cr = caChecks[q.id], cn = caNotes[q.id];
      const one = `?one=${encodeURIComponent(q.id)}`;
      qrec.push({ id: q.id, lv: ch.level, su: ch.subject, ch: secTxt(ch) + ch.chapter, cs: chapterSlug(ch), n: qno(q),
        st: open ? "rule" : held ? "held" : decided.length ? "rev" : "none",
        b: [...new Set(names.map(whoName))].join(", "), p: [...new Set(names.filter((x) => !NOT_PERSON.has(x)).map(whoName))].join(", "),
        g: gptChanges.length || addedByGpt ? 1 : 0, gw: addedByGpt ? "New question written by ChatGPT" : gptChanges.flatMap((c) => changeSummary(c.rows)).map((x) => x.replace(/<[^>]+>/g, "")).filter((x, i, a) => a.indexOf(x) === i).join(" · "),
        ca, cab: cr ? cr.name || cr.by : "", cao: cr ? caDay(cr.on) : "",
        cn: cn ? cn.text : "", cnb: cn ? `${cn.name || cn.by} · ${caDay(cn.on)}` : "",
        s: q.stem.length > 160 ? q.stem.slice(0, 157) + "…" : q.stem,
        v: open ? `/rule/${chapterSlug(ch)}.html${one}` : ruledHere ? `/reviewed/${chapterSlug(ch)}.html${one}` : `/chapters/${chapterSlug(ch)}.html${one}` });
    }
    return `<tr id="c-${esc(q.id)}" data-n="${qi + 1}" data-ca="${ca}" data-ok="${ok ? 1 : 0}" data-find="${anyFinding ? 1 : 0}" data-rad="${open ? 1 : 0}" data-gpt="${gptChanges.length || addedByGpt ? 1 : 0}" data-kinds="${[...kinds].join(" ")}" data-by="${[...by].join(" ")}" data-att="${Array.isArray(q.attempts) && q.attempts.length ? esc(q.attempts.join("|")) : "*"}">
<td><div class="qhead">${qnoTag(q)}<a class="qno" href="${detail}" title="Open the full question${open ? " to rule on it" : ""}"><code>${esc(q.id)}</code></a><span class="chip2">${esc(DIFF[q.difficulty])}</span><span class="chip2 att">${esc(attempts)}</span>${addedByGpt ? '<span class="tag soft">new</span>' : ""}<span class="tabs"><button type="button" aria-selected="true" data-tab="q">Question</button><button type="button" aria-selected="false" data-tab="h">History <span class="n">${ev.length}</span></button></span></div>
<div class="pane" data-pane="q">${caseBox(q)}<p class="stem">${esc(q.stem)}</p>${optList(opts)}${answerLine(opts)}${caTag(q)}</div>
<div class="pane hide" data-pane="h"><ol class="hist">${ev.map((e) => e.html).join("") || "<li><p>No history recorded.</p></li>"}</ol></div></td>
<td>${claudeCell}</td><td>${geminiCell}</td><td class="gptc">${gptCell}</td>
<td class="rulec">${open ? `<button type="button" class="rulebtn" data-panel="${inPanel}" data-qid="${esc(q.id)}">To rule</button><span class="small muted">${openN} finding${openN === 1 ? "" : "s"}</span>` : `<button type="button" class="viewbtn" data-panel="${inPanel}" data-qid="${esc(q.id)}">View</button>`}</td></tr>`;
  }).join("");

  // The filter row above the table: Level, Subject and Module (they open another module), then
  // Show, Criterion, Raised by and Attempt, which choose the questions. Each is a drop-down.
  const kindBtns = [...KINDS, ["other", "Other", []]].filter(([k]) => kindCount[k]);
  const judgeBtns = kindBtns.filter(([k]) => JUDGE.has(k));
  const fixBtns = kindBtns.filter(([k]) => !JUDGE.has(k));
  const showOpt = (test, k, label, count) => fopt(test, `${label} (${count})`, { k, label, selected: !test });
  const kindOpt = ([k, name]) => fopt(`kinds~${k}`, `${name} (${kindCount[k]})`, { k });
  const crvBar = chapterBar(ch, { id: "cfilters", rows: "#crv > tbody > tr", noun: "questions", src: "chapters.json", extra: [
    fsel("Show", { "data-f": "test", "data-name": "show", "data-live": true }, showOpt("", "all", "All questions", qs.length) + showOpt("ok=1", "ok", "OK: no finding, no change", n.ok) + showOpt("find=1", "find", "With a finding", n.find)
      + showOpt("ok!=1", "findings", "Hide OK questions", qs.length - n.ok) + showOpt("rad=1", "rule", "To rule", n.rad) + showOpt("gpt=1", "gpt", "Changed by ChatGPT", n.gpt) + showOpt("ca=ok", "ca", "Checked by CMA", n.ca) + showOpt("ca!=ok", "noca", "Not checked by CMA", qs.length - n.ca)),
    fsel("Criterion", { "data-f": "test", "data-name": "kind" }, fopt("", "All criteria", { selected: true })
      + (judgeBtns.length ? fopt("kinds~judge", `All judgement types (${kindCount.judge || 0})`, { k: "judge" }) + `<optgroup label="Judgement calls">${judgeBtns.map(kindOpt).join("")}</optgroup>` : "")
      + (fixBtns.length ? `<optgroup label="Other findings">${fixBtns.map(kindOpt).join("")}</optgroup>` : "")),
    fsel("Raised by", { "data-f": "test", "data-name": "by" }, fopt("", "Any model", { selected: true }) + ["claude", "gemini", "gpt"].map((a) => fopt(`by~${a}`, `${MODEL_NAME[a]} (${byCount[a] || 0})`, { k: a })).join(""), { cls: "w-s" }),
    ...(ATTEMPTS.length ? [fsel("Attempt", { "data-f": "test", "data-name": "att" }, fopt("", "All attempts", { selected: true }) + ATTEMPT_NAMES.map((a) => fopt(`att|${a}`, a, { k: a })).join(""), { cls: "w-s" })] : []),
  ] });
  const body = `<div class="crvtop"><p class="small" style="margin:0"><a href="../review.html">Module review</a> › <a href="../review.html#${encodeURIComponent(ch.level)}">${esc(ch.level)}</a> › <a href="../review.html#${encodeURIComponent(ch.level)}/${encodeURIComponent(ch.subject)}">${esc(ch.subject)}</a></p></div>
${secLine(ch)}<h1><span class="lvltag">${esc(ch.level)}</span>${esc(ch.chapter)}</h1>${chapterNav(ch)}<p class="lead">${esc(ch.level)} · ${esc(ch.subject)} · Status <b>${esc(ch.status)}</b> · Next step: <b>${esc(ch.next.text)}</b>. One row per question. The question shown is always the latest version; <b>History</b> holds the original and everything done to it since. ${n.rad ? "A question waiting for your ruling has a <b>To rule</b> button in the last column: click it to see the finding in full and rule on it, without leaving this page." : "Nothing is waiting for a ruling in this module."}</p>
${orderStrip(ch)}
<div class="cards ccards"><button type="button" class="card" data-show="" aria-pressed="true"><b>${qs.length}</b><br>questions</button><button type="button" class="card" data-show="ok=1" aria-pressed="false"><b>${n.ok}</b><br>OK: no finding, no change</button><button type="button" class="card" data-show="find=1" aria-pressed="false"><b>${n.find}</b><br>with a finding from a model</button><button type="button" class="card" data-show="gpt=1" aria-pressed="false"><b>${n.gpt}</b><br>changed or written by ChatGPT</button><button type="button" class="card${n.rad ? " radc" : ""}" data-show="rad=1" aria-pressed="false"><b>${n.rad}</b><br>to rule</button><button type="button" class="card cacard" data-show="ca=ok" aria-pressed="false"><b class="ca-n">${n.ca}</b><br>checked by CMA</button></div><p class="small muted" style="margin-top:-6px">Click a box to show only those questions.</p>
${n.gpt ? `<p class="capick"><a class="pickbtn" href="../spot/${chapterSlug(ch)}.html">🎲 Check 10 at random, in full</a> <span class="small muted">Opens 10 of the ${n.gpt} questions ChatGPT changed or wrote, picked at random from those no CMA has checked yet, each shown in full one below the other. Click <b>Mark as checked by CMA</b> under each one you have checked.</span></p>` : ""}
${crvBar}
<div class="cwrap"><table id="crv"><colgroup><col style="width:34%"><col style="width:19%"><col style="width:19%"><col style="width:20%"><col style="width:8%"></colgroup>
<thead><tr><th>Question<span class="sub">Latest version · the original is under History</span></th><th class="m-claude">Claude<span class="sub">Its finding, or No finding</span></th><th class="m-gemini">Gemini<span class="sub">Its finding, or No finding</span></th><th class="m-gpt">ChatGPT<span class="sub">What it changed, and its own findings</span></th><th>To rule<span class="sub">Click to open</span></th></tr></thead>
<tbody>${rows}</tbody></table></div>
<div id="cpanel" class="hide"><div class="cphead"><b id="cptitle"></b><button type="button" id="cpclose">Close ✕</button></div><iframe id="cpframe" title="Question in full"></iframe></div><div id="cpshade" class="hide"></div>
${chapterNav(ch)}<p class="small muted">Option letters are those of the latest model's pack, the same on To rule, Reviewed and the module page; a finding from a model that saw another order carries a key to these letters. Judgement types are difficulty level, beyond the ICMAI material, and Other.</p>
<script>document.addEventListener("DOMContentLoaded",function(){var F=window.fbar,bar=document.getElementById("cfilters"),rows=[].slice.call(document.querySelectorAll("#crv > tbody > tr"));
var show=bar.querySelector('[data-name="show"]'),rest=[].slice.call(bar.querySelectorAll('[data-f="test"]')).filter(function(s){return s!==show});
// The boxes above are shortcuts to the Show drop-down. A box is lit while it is the only filter in use.
function boxes(){var plain=rest.every(function(s){return !s.value});document.querySelectorAll(".ccards .card").forEach(function(c){c.setAttribute("aria-pressed",plain&&c.dataset.show===show.value?"true":"false")})}
bar.addEventListener("fbar",boxes);boxes();
document.querySelectorAll(".ccards .card").forEach(function(c){c.onclick=function(){F.set(bar,{show:c.dataset.show});bar.scrollIntoView({behavior:"smooth",block:"start"})}});
document.querySelectorAll("#crv .tabs button").forEach(function(b){b.onclick=function(){var td=b.closest("td");td.querySelectorAll(".tabs button").forEach(function(x){x.setAttribute("aria-selected",x===b)});td.querySelectorAll(".pane").forEach(function(p){p.classList.toggle("hide",p.dataset.pane!==b.dataset.tab)})}});
var panel=document.getElementById("cpanel"),shade=document.getElementById("cpshade"),frame=document.getElementById("cpframe");
function shut(){panel.classList.add("hide");shade.classList.add("hide");frame.src="about:blank"}
document.querySelectorAll("#crv [data-panel]").forEach(function(b){b.onclick=function(){document.getElementById("cptitle").textContent=b.dataset.qid;frame.src=b.dataset.panel;panel.classList.remove("hide");shade.classList.remove("hide")}});
document.getElementById("cpclose").onclick=shut;shade.onclick=shut;document.addEventListener("keydown",function(e){if(e.key==="Escape")shut()});
// A question ruled in the side panel: its row, the "to rule" box and the Show drop-down's numbers follow.
window.addEventListener("message",function(e){if(e.origin!==location.origin||!e.data||!e.data.crvRuled)return;var r=document.getElementById("c-"+e.data.crvRuled);if(!r||r.dataset.rad!=="1")return;r.dataset.rad="0";
var c=r.querySelector(".rulec");if(c)c.innerHTML='<span class="tag good">Ruled</span>';r.querySelectorAll(".tag.warn").forEach(function(x){x.remove()});
var left=rows.filter(function(x){return x.dataset.rad==="1"}).length,box=document.querySelector('.ccards .card[data-show="rad=1"]');if(box){box.querySelector("b").textContent=left;if(!left)box.classList.remove("radc")}
F.recount(bar);F.run(bar)});
window.crvRun=function(){F.run(bar)};
// Opened from a link to one question: the link wins over the filters, so a row they hide is shown again.
function toRow(){var id;try{id=decodeURIComponent(location.hash.slice(1))}catch(e){return}var t=id&&document.getElementById(id);if(!t)return;if(t.closest(".fhide"))F.reset(bar);t.scrollIntoView()}
window.addEventListener("hashchange",toRow);toRow()});</script>`;
  writeFileSync(join(DIST, "review", `${chapterSlug(ch)}.html`), page({ title: `Module review · ${ch.subject} · ${ch.chapter}`, body, depth: 1, active: "Module review" }), "utf8");
  reviewIndex.push({ ch, total: qs.length, ...n });
  if (spotCards.length) {
    const sbody = `<div class="crvtop"><p class="small" style="margin:0"><a href="../spot.html">CMA spot check</a> › ${esc(ch.level)} › ${esc(ch.subject)}</p></div>
${secLine(ch)}<h1><span class="lvltag">${esc(ch.level)}</span>${esc(ch.chapter)}</h1><p class="lead">${esc(ch.level)} · ${esc(ch.subject)} · CMA spot check of the ${spotCards.length} question${spotCards.length === 1 ? "" : "s"} ChatGPT changed or wrote. Ten are picked at random from those no CMA has checked yet and shown in full, one below the other, with what ChatGPT did beside each. Read each one; if it is right, click <b>Mark as checked by CMA</b> under its header (your name and the date are recorded). To change it, use the <a href="${chapterSlug(ch)}.html">module review</a> or the <a href="${chapterHref(ch, 1)}">module page</a>.</p>
<div class="spotbar"><button type="button" id="spotmore">🎲 Pick 10 more</button><button type="button" id="spotall">Show all ${spotCards.length}</button><span id="spotcount" class="small"></span><span id="spotnote" class="small muted"></span><a class="small" href="../review/${chapterSlug(ch)}.html">Back to the module review</a></div>
<div id="spotlist">${spotCards.join("")}</div>
<script>document.addEventListener("DOMContentLoaded",function(){var list=document.getElementById("spotlist"),cards=[].slice.call(list.querySelectorAll("article.spot"));
function count(){var c=cards.filter(function(a){return a.dataset.ca==="ok"}).length;document.getElementById("spotcount").textContent=c+" of "+cards.length+" checked by CMA"}
function show(sel,note){cards.forEach(function(a){a.classList.add("hide")});sel.forEach(function(a,i){a.classList.remove("hide");a.querySelector(".spotno").textContent=(i+1)+" of "+sel.length;list.appendChild(a)});document.getElementById("spotnote").textContent=note||"";count();window.scrollTo(0,0)}
function pick(){var pool=cards.filter(function(a){return a.dataset.ca!=="ok"}),note="";if(!pool.length){pool=cards.slice();note="Every question here is checked by CMA; these 10 are picked from all of them."}
for(var i=pool.length-1;i>0;i--){var j=Math.floor(Math.random()*(i+1)),t=pool[i];pool[i]=pool[j];pool[j]=t}show(pool.slice(0,10),note)}
document.getElementById("spotmore").onclick=pick;
document.getElementById("spotall").onclick=function(){show(cards.slice().sort(function(a,b){return a.dataset.n-b.dataset.n}),"All of them, in module order.")};
document.addEventListener("cachange",count);pick()});</script>`;
    writeFileSync(join(DIST, "spot", `${chapterSlug(ch)}.html`), page({ title: `CMA spot check · ${ch.subject} · ${ch.chapter}`, body: sbody, depth: 1, active: "CMA spot check" }), "utf8");
  }
}
{
  // One table of modules per subject. The filter row (Level, Subject, Module, Show) chooses
  // which are shown; the page opens on the first level, or on the level and subject in the link
  // (review.html#Foundation/Accounting, as the module pages link back).
  const idxChapters = reviewIndex.map((r) => r.ch);
  const startLevel = LEVELS.find((l) => idxChapters.some((c) => c.level === l)) || "";
  // Short, so the whole of it shows in the closed drop-down: "Intermediate · 529 to rule".
  const levelText = (lvl) => {
    const rs = reviewIndex.filter((r) => r.ch.level === lvl);
    const toRuleN = rs.reduce((n, r) => n + (r.rad || 0), 0);
    return `${lvl}${rs.length ? "" : " (none yet)"}${toRuleN ? ` · ${toRuleN} to rule` : ""}`;
  };
  const secGroups = (rs) => { const out = []; for (const r of rs) { const last = out[out.length - 1]; if (last && last[0].ch.section === r.ch.section) last.push(r); else out.push([r]); } return out; };
  const subjectTable = (lvl, s) => `<section class="crvsub${lvl === startLevel ? "" : " fhide"}" data-fgroup><h2><span class="lvltag">${esc(lvl)}</span>${esc(s)}</h2><table class="crvidx"><thead><tr><th>Module</th><th class="n">Questions</th><th class="n">OK</th><th class="n">With a finding</th><th class="n">Changed by ChatGPT</th><th class="n">To rule</th><th class="n">Checked by CMA</th><th>Status</th></tr></thead>${secGroups(reviewIndex.filter((r) => r.ch.level === lvl && r.ch.subject === s)).map((g) => `<tbody data-fgroup>${g[0].ch.section_full ? `<tr class="sechead"><th colspan="8">${esc(g[0].ch.section_full)}</th></tr>` : ""}${g.map((r) => `<tr data-fk="${esc(chapterSlug(r.ch))}" data-rad="${r.rad ? 1 : 0}"><td><a href="review/${chapterSlug(r.ch)}.html"><b>${esc(r.ch.chapter)}</b></a></td><td class="n">${r.total}</td><td class="n">${r.ok}</td><td class="n">${r.find}</td><td class="n">${r.gpt}</td><td class="n">${r.rad ? `<a class="tag warn" href="review/${chapterSlug(r.ch)}.html?show=rule">${r.rad} to rule</a>` : ""}</td><td class="n">${r.ca || ""}</td><td class="small">${esc(r.ch.status)}</td></tr>`).join("")}</tbody>`).join("")}</table></section>`;
  const tables = LEVELS.map((lvl) => [...new Set(reviewIndex.filter((r) => r.ch.level === lvl).map((r) => r.ch.subject))].map((s) => subjectTable(lvl, s)).join("")).join("");
  const withRule = reviewIndex.filter((r) => r.rad).length;
  const bar = filterBar({ id: "crvbar", rows: "table.crvidx tbody tr[data-fk]", noun: "modules", scope: "#crvlist", none: "No module matches these filters. Choose another option, or Reset.", controls: [
    ...lscList(idxChapters, { level: startLevel, key: chapterSlug, levelText, levelCls: "w-l" }),
    fsel("Show", { "data-f": "test", "data-name": "show" }, fopt("", "All modules", { selected: true }) + fopt("rad=1", `With questions to rule (${withRule})`, { k: "rule" }), { cls: "w-l" }),
  ] });
  const body = `<h1>Module review</h1><p class="lead">Every question of a module on one page: the latest version of the question with its history, and what Claude, Gemini and ChatGPT each found or changed. The filters choose the level, subject and module; each module's page has the same row of filters for its questions. Rulings are made here too: a module with questions waiting shows a <b>To rule</b> count, and each such question has a To rule button on its row. <span class="small muted">The earlier <a href="rule.html">To rule list</a> is still available.</span></p>
${bar}
<div id="crvlist">${tables || '<p class="small muted">No module is under review yet.</p>'}</div>
<script>
// The level and subject shown are kept in the link (#Level/Subject), so a module page can link back to them.
document.addEventListener("DOMContentLoaded",function(){var F=window.fbar,bar=document.getElementById("crvbar");if(!F||!bar)return;
var lv=bar.querySelector('[data-f="level"]'),sb=bar.querySelector('[data-f="subject"]');
function fromHash(){var h;try{h=location.hash.slice(1).split("/").map(decodeURIComponent)}catch(e){return}if(h[0])F.set(bar,{level:h[0],subject:h[1]||"",chapter:""})}
bar.addEventListener("fbar",function(){var h=lv.value?"#"+encodeURIComponent(lv.value)+(sb.value?"/"+encodeURIComponent(sb.value):""):"";try{history.replaceState(null,"",location.pathname+location.search+h)}catch(e){}});
fromHash();window.addEventListener("hashchange",fromHash)});
</script>`;
  writeFileSync(join(DIST, "review.html"), page({ title: "Module review", body, active: "Module review" }), "utf8");
}
{
  // CMA spot check: the modules with questions ChatGPT changed or wrote, by level and subject.
  const withGpt = reviewIndex.filter((r) => r.gpt);
  const lvlBlock = (lvl) => {
    const rs = withGpt.filter((r) => r.ch.level === lvl);
    if (!rs.length) return "";
    const tot = rs.reduce((x, r) => x + r.gpt, 0), done = rs.reduce((x, r) => x + (r.gptca || 0), 0);
    const subj = [...new Set(rs.map((r) => r.ch.subject))].map((s) => `<h3>${esc(s)}</h3><table class="crvidx"><thead><tr><th>Module</th><th class="n">Changed by ChatGPT</th><th class="n">Checked by CMA</th><th class="n">Not checked yet</th><th></th></tr></thead><tbody>${rs.filter((r) => r.ch.subject === s).map((r) => `<tr><td><a href="spot/${chapterSlug(r.ch)}.html"><b>${esc(r.ch.chapter)}</b></a></td><td class="n">${r.gpt}</td><td class="n">${r.gptca || ""}</td><td class="n">${r.gpt - (r.gptca || 0) || ""}</td><td><a class="pickbtn" href="spot/${chapterSlug(r.ch)}.html">🎲 Check 10</a></td></tr>`).join("")}</tbody></table>`).join("");
    return `<details class="attn" open><summary><span class="lvltag">${esc(lvl)}</span> ${tot} question${tot === 1 ? "" : "s"} changed by ChatGPT · ${done} checked by CMA</summary>${subj}</details>`;
  };
  const body = `<h1>CMA spot check</h1><div class="tools"><a class="gbtn" href="list.html?st=spot">🎲 Check 10 at random from all modules</a><span class="small muted">choose a level and subject there</span></div><p class="lead">After ChatGPT has changed a question, a CMA checks a sample of them by hand. Pick a module: its page shows 10 of the questions ChatGPT changed or wrote, at random from those no CMA has checked yet, in full and one below the other. Click <b>Mark as checked by CMA</b> under each one you have checked; your name and the date are recorded and a tag shows under the question everywhere on the portal.</p>${LEVELS.map(lvlBlock).join("") || '<p class="small muted">ChatGPT has not changed any question yet.</p>'}`;
  writeFileSync(join(DIST, "spot.html"), page({ title: "CMA spot check", body, active: "CMA spot check" }), "utf8");
}

// --- To rule: the modules with findings waiting for a ruling, by subject ----------------------
{
  const groups = [...new Set(toRule.map((r) => `${r.ch.level}|${r.ch.subject}`))].map((k) => k.split("|"));
  const sevLine = (decs) => ["critical", "major", "minor"].map((s) => [s, decs.filter((d) => d.severity === s).length]).filter(([, n]) => n).map(([s, n]) => `${sevTag(s)} ${n}`).join(" ");
  const body = `<h1>To rule</h1><div class="tools"><a class="gbtn" href="rule/all.html">Show every question to rule, all modules at once</a><span class="small muted">every question in full, one below the other, with its findings and the buttons to rule; filters for level, subject, module, severity, problem and ChatGPT changes</span></div><p class="lead">Modules with findings waiting for your ruling, by subject. Open a module to see every open finding with its whole question, and sort them by severity or kind of problem. A module leaves this list once every finding in it is ruled.</p>
${groups.length ? `${filterBar({ rows: "table.rlist tbody tr", noun: "modules", scope: "#rulelist", controls: lscList(toRule.map((r) => r.ch)) })}<div id="rulelist">${groups.map(([lvl, s]) => `<section data-fgroup><h2><span class="lvltag">${esc(lvl)}</span>${esc(s)}</h2><table class="rlist"><tbody>${toRule.filter((r) => r.ch.level === lvl && r.ch.subject === s).sort((a, b) => a.ch.chapter_no - b.ch.chapter_no).map(({ ch, decs }) => `<tr data-chapter="${esc(ch.key)}"><td>${secTag(ch)}<a href="rule/${chapterSlug(ch)}.html"><b>${esc(ch.chapter)}</b></a></td><td class="n">${decs.length} open</td><td>${sevLine(decs)}</td><td class="small muted">${esc(MODEL_NAME[L.rounds[ch.last_round]?.auditor] || "")} stage</td></tr>`).join("")}</tbody></table></section>`).join("")}</div>` : '<p class="small muted">Nothing is waiting for a ruling.</p>'}`;
  writeFileSync(join(DIST, "rule.html"), page({ title: "To rule", body, active: "To rule" }), "utf8");
}

// --- Findings: the questions on To rule, by kind of problem -------------------------------------
// Same cards and buttons as To rule (the portal wires pages marked diff-meta).
{
  const kinds = [...KINDS, ["other", "Other", []]];
  const worst = (decs) => Math.min(...decs.map((d) => SEV_ORDER[d.severity]));
  const counts = [];
  for (const [k, name] of kinds) {
    const list = byDiff.filter((x) => x.decs.some((d) => !d.decision && kindOf(d.criterion_id)[0] === k))
      .sort((a, b) => a.ch.subject.localeCompare(b.ch.subject) || a.ch.chapter_no - b.ch.chapter_no || worst(a.decs) - worst(b.decs));
    const subjects = [...new Set(list.map((x) => x.ch.subject))];
    counts.push([k, name, list.length, subjects.map((s) => [s, list.filter((x) => x.ch.subject === s).length])]);
    // One block per module, so a module's heading goes when the filters leave none of its cards.
    let cards = "", last = "";
    for (const x of list) {
      if (x.ch.key !== last) { cards += `${last ? "</section>" : ""}<section data-fgroup><h3 class="dchap"><span class="lvltag">${esc(x.ch.level)}</span>${esc(x.ch.subject)} · ${esc(x.ch.chapter)}</h3>`; last = x.ch.key; }
      cards += ruleCard(x.q, x.decs, x.ch, 1);
    }
    if (last) cards += "</section>";
    const here = new Set(list.map((x) => x.ch.key));
    const bar = filterBar({ id: "rfbar", rows: "#rcards article.rq", noun: "questions", scope: "#rcards", none: "Nothing open under these filters. Choose another option, or Reset.", controls: [...lscList(L.chapters.filter((c) => here.has(c.key))), ...ruleFilterControls(list.flatMap((x) => x.decs))] });
    const body = `<p class="small"><a href="../findings.html">Findings</a> › ${esc(name)}</p><div id="diff-meta" hidden data-kind="${k}"></div><h1>${esc(name)} (${list.length})</h1><p class="lead">The questions on <a href="../rule.html">To rule</a> with an open <b>${esc(name.toLowerCase())}</b> finding, by subject and module. Each card shows all the question's findings. Rule here or on To rule: it is the same ruling, and once every finding on a question is ruled it moves to Reviewed.</p>${k === "syllabus" ? `<p class="next-step">To keep many of these at Foundation at once, see them <a href="../beyond.html"><b>sorted into topic groups</b></a>, where a whole group is kept in one step.</p>` : ""}${k === "difficulty" ? `<p class="next-step">To change a level, click <b>Easy</b>, <b>Medium</b> or <b>Hard</b> at the top of the card. It saves at once and marks the finding Modified. To keep the current level, use Reject.</p>` : ""}<div id="act-msg" class="msg"></div>
${list.length ? `${bar}${RULE_FILTER_JS}<div id="rcards">${cards}</div>` : '<p class="small muted">Nothing waiting.</p>'}`;
    writeFileSync(join(DIST, "findings", `${k}.html`), page({ title: `${name} · Findings`, body, depth: 1, active: "Findings" }), "utf8");
  }
  const body = `<h1>Findings</h1><p class="lead">The questions waiting on <a href="rule.html">To rule</a>, by kind of problem. A question with findings of two kinds is counted under both. Open one to see those questions and rule them there.</p><table class="rlist"><thead><tr><th>Kind of finding</th><th class="n">Questions</th><th>By subject</th></tr></thead><tbody>${counts.filter(([, , n]) => n).map(([k, name, n, bySub]) => `<tr><td><a href="findings/${k}.html"><b>${esc(name)}</b></a></td><td class="n">${n}</td><td class="small">${bySub.map(([s, c]) => `${esc(s)} ${c}`).join(" · ")}</td></tr>`).join("")}</tbody></table>`;
  writeFileSync(join(DIST, "findings.html"), page({ title: "Findings", body, active: "Findings" }), "utf8");
}

// --- To rule, all modules at once (owner, 14 Dec 2026) ------------------------------------------
// Every question waiting for a ruling, in full, one below the other: the same card as a module's
// To rule page (question, options, answer, solution, findings, buttons), so nothing has to be opened.
// Filters: level, subject, module, severity, problem, changed by ChatGPT. The page shows 20 cards
// and adds 20 more as the reader nears the end, so a long list stays quick to use.
{
  const SEV = { critical: 0, major: 1, minor: 2 };
  const worst = (decs) => Math.min(...decs.filter((d) => !d.decision).map((d) => SEV[d.severity] ?? 3));
  const gptQ = new Set(qrec.filter((r) => r.g).map((r) => r.id));
  const lvl = (c) => LEVELS.indexOf(c.level);
  const list = byDiff.slice().sort((a, b) => lvl(a.ch) - lvl(b.ch) || a.ch.subject.localeCompare(b.ch.subject) || a.ch.chapter_no - b.ch.chapter_no || worst(a.decs) - worst(b.decs));
  let cards = "", last = "";
  for (const x of list) {
    if (x.ch.key !== last) { cards += `${last ? "</section>" : ""}<section data-fgroup><h3 class="dchap"><span class="lvltag">${esc(x.ch.level)}</span>${esc(x.ch.subject)} · ${esc(x.ch.chapter)}</h3>`; last = x.ch.key; }
    cards += ruleCard(x.q, x.decs, x.ch, 1).replace('<article class="q rq" ', `<article class="q rq" data-gpt="${gptQ.has(x.q.id) ? 1 : 0}" `);
  }
  if (last) cards += "</section>";
  const nGpt = list.filter((x) => gptQ.has(x.q.id)).length;
  const gptSel = fsel("ChatGPT", { "data-f": "test", "data-name": "gpt" }, fopt("", `All (${list.length})`, { selected: true }) + fopt("gpt=1", `Changed by ChatGPT (${nGpt})`) + fopt("gpt=0", `Not changed (${list.length - nGpt})`), { cls: "w-s" });
  const here = new Set(list.map((x) => x.ch.key));
  const bar = filterBar({ id: "rfbar", rows: "#rcards article.rq", noun: "questions", scope: "#rcards", none: "Nothing open under these filters. Choose another option, or Reset.", controls: [...lscList(L.chapters.filter((c) => here.has(c.key))), ...ruleFilterControls(list.flatMap((x) => x.decs)), gptSel] });
  const MORE_JS = `<script>(function(){var N=20,shown=N,box=document.getElementById("rcards"),more=document.getElementById("rmore");if(!box)return;
function vis(){return [].slice.call(box.querySelectorAll("article.rq")).filter(function(a){return !a.classList.contains("fhide")&&!a.classList.contains("hide")&&!a.classList.contains("hide-mine")})}
function apply(){var v=vis();v.forEach(function(a,i){a.classList.toggle("later",i>=shown)});[].forEach.call(box.querySelectorAll("section[data-fgroup]"),function(s){s.classList.toggle("later",!s.querySelector("article.rq:not(.fhide):not(.hide):not(.hide-mine):not(.later)"))});
var left=v.length-Math.min(shown,v.length);more.hidden=left<=0;more.querySelector("b").textContent=Math.min(N,left);document.getElementById("rshown").textContent=Math.min(shown,v.length)+" of "+v.length+" shown"}
var bar=document.getElementById("rfbar");if(bar){bar.addEventListener("change",function(){shown=N;setTimeout(apply,0)});bar.addEventListener("input",function(){shown=N;setTimeout(apply,0)});bar.addEventListener("click",function(){setTimeout(apply,0)})}
more.querySelector("button").onclick=function(){shown+=N;apply()};
if("IntersectionObserver" in window)new IntersectionObserver(function(e){if(e[0].isIntersecting&&!more.hidden&&window.scrollY>200){shown+=N;apply()}},{rootMargin:"600px"}).observe(more);
new MutationObserver(function(){setTimeout(apply,0)}).observe(box,{childList:true,subtree:true,attributes:true,attributeFilter:["class"]});
window.addEventListener("load",apply);apply()})();</script>`;
  const body = `<p class="small"><a href="../rule.html">To rule</a> › All modules</p><div id="diff-meta" hidden data-kind="all"></div><h1>To rule: every question (${list.length})</h1><p class="lead">Every question waiting for a ruling, in full, one below the other. Each card is the same as on a module's To rule page: the question, its options and answer, the solution, and every finding with its buttons. <b>Accept</b> takes the suggested fix, <b>Reject</b> leaves the question as it is, <b>Modify</b> lets you change the question yourself. Once every finding on a question is ruled, it moves to Reviewed.</p><div id="act-msg" class="msg"></div>
${list.length ? `${bar}${RULE_FILTER_JS}<p class="small muted" id="rshown"></p><div id="rcards">${cards}</div><div id="rmore" class="tools"><button type="button" class="gbtn">Show the next <b>20</b></button></div>${MORE_JS}` : '<p class="small muted">Nothing waiting.</p>'}`;
  writeFileSync(join(DIST, "rule", "all.html"), page({ title: "To rule · All modules", body, depth: 1, active: "To rule" }), "utf8");
}

// --- Reviewed: questions whose findings are all ruled, waiting for approval -------------------
{
  const count = (decs, k) => decs.filter((d) => new RegExp(`^${k}`, "i").test(d.decision || "")).length;
  // Who ruled: one column per person or model, counting the questions each ruled at least once.
  const WHO = { gpt: "ChatGPT", "claude-code": "Claude Code (owner's request)", auto: "Auto-closed (same finding)" };
  const whoName = (b) => WHO[b] || (String(b || "unknown").split(/[@.]/)[0].replace(/^./, (c) => c.toUpperCase()));
  // Each ruling under the name it was recorded with.
  const byOf = (d) => d.by || "unknown";
  const rulers = [...new Set(reviewedList.flatMap((r) => r.decs.map(byOf)))].sort((a, b) => (a === "gpt" ? -1 : b === "gpt" ? 1 : 0) || (a === "radhika" ? -1 : b === "radhika" ? 1 : 0) || a.localeCompare(b));
  const qBy = (decs, who) => new Set(decs.filter((d) => byOf(d) === who).map((d) => d.item_id)).size;
  const head = `<thead><tr><th>Module</th><th class="n">Questions</th>${rulers.map((w) => `<th class="n">${WHO[w] && w !== "gpt" ? "" : "Ruled by "}${esc(whoName(w))}</th>`).join("")}<th class="n">Accepted</th><th class="n">Modified</th><th class="n">Rejected</th><th class="n">Changed</th><th>Next step</th></tr></thead>`;
  const row = ({ ch, decs, qs, changed, reloc }) => `<tr data-chapter="${esc(ch.key)}"><td>${secTag(ch)}<a href="reviewed/${chapterSlug(ch)}.html"><b>${esc(ch.chapter)}</b></a>${reloc ? ` <span class="tag warn">${reloc} moved or removed by Claude, to accept or reject</span>` : ""}</td><td class="n">${qs}</td>${rulers.map((w) => { const k = qBy(decs, w); return `<td class="n">${k || '<span class="muted">·</span>'}</td>`; }).join("")}<td class="n">${count(decs, "accept")}</td><td class="n">${count(decs, "modify")}</td><td class="n">${count(decs, "reject")}${count(decs, "defer") ? ` <span class="small">(+${count(decs, "defer")} deferred)</span>` : ""}</td><td class="n">${changed || ""}</td><td class="small muted">${esc(ch.next.text)}</td></tr>`;
  const levelTotals = (list) => `${list.reduce((n, r) => n + r.qs, 0).toLocaleString("en-IN")} questions · ${rulers.map((w) => `${esc(whoName(w))} ${list.reduce((n, r) => n + qBy(r.decs, w), 0).toLocaleString("en-IN")}`).join(" · ")}`;
  const sections = LEVELS.map((lvl) => {
    const lv = reviewedList.filter((r) => r.ch.level === lvl);
    if (!lv.length) return "";
    const subs = [...new Set(lv.map((r) => r.ch.subject))];
    return `<section data-fgroup><h2><span class="lvltag">${esc(lvl)}</span>${esc(lvl)}</h2><p class="small">${levelTotals(lv)}</p>${subs.map((s) => `<section data-fgroup><h3>${esc(s)}</h3><table class="rlist">${head}<tbody>${lv.filter((r) => r.ch.subject === s).sort((a, b) => a.ch.chapter_no - b.ch.chapter_no).map(row).join("")}</tbody></table></section>`).join("")}</section>`;
  }).join("");
  const body = `<h1>Reviewed</h1><p class="lead">Questions whose findings at the current stage are all ruled, by anyone: ChatGPT (as the resolver), the Academic Lead or another reviewer. They leave <a href="rule.html">To rule</a> and wait here for approval: the accepted fixes are applied and the module moves to the next model. The <b>Ruled by</b> columns count the questions each one ruled; a question ruled by two counts under both. Open a module to edit a question or change a ruling; a changed ruling sends the question back to To rule.</p>
${sections ? `${filterBar({ rows: "table.rlist tbody tr", noun: "modules", scope: "#revlist", controls: lscList(reviewedList.map((r) => r.ch)) })}<div id="revlist">${sections}</div>` : '<p class="small muted">No question is fully ruled at the current stage yet.</p>'}`;
  writeFileSync(join(DIST, "reviewed.html"), page({ title: "Reviewed", body, active: "Reviewed" }), "utf8");
}

// --- Find a question ----------------------------------------------------------
{
  const index = items.map((it) => {
    const ch = L.chapters.find((c) => c.key === chapterKey(it));
    return [it.id, it.stem.slice(0, 110), `${it.subject} · ${chapterLabel(it.chapter)}`, `chapters/${chapterSlug(ch)}.html#q-${it.id}`];
  });
  writeFileSync(join(DIST, "search.json"), JSON.stringify(index), "utf8");
  const body = `<h1>Find a question</h1><p class="lead">Type an ID or a few words of the question. Opens the question on its module page, with every check made on it.</p>
<div class="bar"><input id="q" placeholder="e.g. boe-discount or 'contingent liability'" style="min-width:420px" autofocus></div><div id="out" class="small">Loading ${items.length.toLocaleString("en-IN")} questions…</div>
<script>fetch("search.json").then(function(r){return r.json()}).then(function(idx){var out=document.getElementById("out"),q=document.getElementById("q");function run(){var v=q.value.trim().toLowerCase();if(v.length<2){out.textContent=idx.length+" questions. Type at least two characters.";return}var hits=[];for(var i=0;i<idx.length&&hits.length<60;i++){var e=idx[i];if(e[0].indexOf(v)>=0||e[1].toLowerCase().indexOf(v)>=0)hits.push(e)}out.innerHTML=hits.length?'<table><thead><tr><th>ID</th><th>Question</th><th>Where</th></tr></thead><tbody>'+hits.map(function(e){return'<tr><td><a href="'+e[3]+'"><code>'+e[0]+'</code></a></td><td>'+e[1].replace(/</g,"&lt;")+'</td><td>'+e[2]+'</td></tr>'}).join("")+'</tbody></table>':"No match."}q.oninput=run;run()});</script>`;
  writeFileSync(join(DIST, "questions.html"), page({ title: "Find a question", body, active: "Find a question" }), "utf8");
}

// --- Beyond ICMAI: the SYL-01 flags sorted against the whole ICMAI material ------------------
// review/analysis/syl-01-sort-<date>.jsonl places each flag in a group. Groups that rest on ICMAI
// material can be kept in one step on the hosted portal; only still-open flags are touched.
let beyondOpen = 0;
{
  const dir = join(ROOT, "review", "analysis");
  const file = existsSync(dir) ? readdirSync(dir).filter((f) => /^syl-01-sort-.*\.jsonl$/.test(f)).sort().pop() : null;
  if (file) {
    const GROUPS = [
      ["flag-wrong", "The flag was mistaken", "The question's own module in the ICMAI material does teach this.", "Kept: the ICMAI material for this module teaches it."],
      ["taught-elsewhere", "Taught in another ICMAI module", "ICMAI teaches it, but in a different module or subject. Keep it; move it to that module if it fits better there.", "Kept: ICMAI teaches it in another module."],
      ["reasoned", "Worked out from what ICMAI teaches", "Not written in the material, but a student who has understood the taught topic can reason to the answer. No extra fact to memorise.", "Kept: a student can reason to it from what ICMAI teaches."],
      ["new-knowledge", "Needs something ICMAI does not teach", "The answer needs a specific section, date, name, list or formula that the ICMAI Foundation material does not give anywhere. Decide per question.", ""],
    ];
    const current = new Set(L.chapters.flatMap((c) => c.current_rounds || []));
    const rows = readFileSync(join(dir, file), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
      .filter((r) => current.has(r.round))
      .map((r) => ({ ...r, d: (L.questions[r.item_id]?.decisions || []).find((d) => d.round === r.round && d.criterion_id === "SYL-01") }))
      .filter((r) => r.d);
    const seen = new Set();
    const uniq = rows.filter((r) => !seen.has(r.d.id) && seen.add(r.d.id));
    beyondOpen = uniq.filter((r) => !r.d.decision).length;
    const chOf = (r) => L.chapters.find((c) => (c.current_rounds || []).includes(r.round));
    const section = ([g, title, what, keepNote]) => {
      const list = uniq.filter((r) => r.bucket === g).sort((a, b) => a.subject.localeCompare(b.subject) || chOf(a).chapter_no - chOf(b).chapter_no);
      const open = list.filter((r) => !r.d.decision).length;
      return `<section class="grp" data-group="${g}" data-keep-note="${esc(keepNote)}"><h2>${esc(title)} (${list.length}, ${open} open)</h2><p>${esc(what)}</p><div class="grpbar"></div>
<table><thead><tr><th>Question</th><th>Module</th><th>Claude's flag</th><th>${g === "new-knowledge" ? "What the student would need to know" : "Where ICMAI teaches it, or why it can be reasoned"}</th><th>Ruling</th></tr></thead><tbody>
${list.map((r) => { const ch = chOf(r); return `<tr class="srt" data-round="${esc(r.round)}" data-dec="${esc(r.d.id)}" data-chapter="${esc(ch.key)}" data-open="${r.d.decision ? 0 : 1}"><td><a href="${chapterHref(ch)}#q-${esc(r.item_id)}"><code>${esc(r.item_id)}</code></a></td><td class="small">${esc(ch.subject)} ${ch.chapter_no}</td><td class="small">${esc(r.finding)}</td><td class="small">${esc(g === "new-knowledge" ? r.needs || r.reason : [r.where, r.reason].filter(Boolean).join(". "))}</td><td class="small rul">${r.d.decision ? `<b>${esc(r.d.decision)}</b> by ${esc(r.d.by || "?")}` : '<span class="tag warn">open</span>'}</td></tr>`; }).join("\n")}
</tbody></table></section>`;
    };
    const counts = GROUPS.map(([g, t]) => { const l = uniq.filter((r) => r.bucket === g); return `<tr><td>${esc(t)}</td><td class="n">${l.length}</td><td class="n">${l.filter((r) => !r.d.decision).length}</td></tr>`; }).join("");
    const body = `<h1>Beyond ICMAI</h1><p class="lead">Claude's audit flagged ${uniq.length} questions under <code>SYL-01</code> ("beyond the ICMAI material"), judging each against its own module only. Each flag was then checked against the <b>whole</b> ICMAI Foundation material, all four subjects, and placed in one of four groups (${esc(file.replace(/^syl-01-sort-|\.jsonl$/g, ""))}). The first three groups rest on what ICMAI teaches, so the question can stay. Keeping a question records a <b>reject</b> of the flag in your name, with the group's reason as the note.</p>
<table class="mini"><thead><tr><th>Group</th><th class="n">Flags</th><th class="n">Open</th></tr></thead><tbody>${counts}</tbody></table>
<p class="small">"Keep all" rules only flags that are still open; a ruling already made, here or on a module page, is never changed. Any single ruling can be reopened later on its module page.</p>
<div id="beyond">${GROUPS.map(section).join("\n")}</div>`;
    writeFileSync(join(DIST, "beyond.html"), page({ title: "Beyond ICMAI", body, active: "Beyond ICMAI" }), "utf8");
  }
}

// --- To do: the Academic Lead's desk ----------------------------------------------
{
  const active = L.chapters.filter((ch) => ch.active);
  // One block per step. The filter row (Level, Subject, Module) narrows every list at once: the
  // number in each heading follows it, and a block with nothing left says so.
  const block = (title, chs, phrase, intro = "") => `<section data-fblock><h2>${esc(title)} (<span data-fn>${chs.length}</span>)</h2>${intro ? `<p class="small">${esc(intro)}</p>` : ""}`
    + (chs.length ? `<ul>${chs.map((ch) => `<li data-chapter="${esc(ch.key)}"><span class="lvltag">${esc(ch.level)}</span><a href="${chapterHref(ch)}">${esc(ch.subject)} · ${esc(secTxt(ch))}${esc(ch.chapter)}</a> ${stage(ch)}${ch.open_decisions ? ` ${ch.open_decisions} open` : ""}${phrase ? ` <span class="small muted">→ ${esc(phrase(ch))}</span>` : ""}</li>`).join("")}</ul>` : "")
    + `<p class="small muted" data-fnone${chs.length ? " hidden" : ""}>${chs.length ? "None for the level, subject or module chosen above." : "Nothing here right now."}</p></section>`;
  const chap = (ch) => `${ch.subject} module ${ch.chapter_no}`;
  const by = (fn) => active.filter(fn);
  const at = (action, auditor) => by((ch) => ch.next.action === action && (!auditor || ch.next.auditor === auditor));
  const model = (ch) => MODEL_NAME[L.rounds[ch.last_round]?.auditor] || "";
  const done = by((ch) => ch.stage === "reviewed");
  const blocks = [
    ["Rule on findings", at("rule"), (ch) => `${model(ch)} findings: accept, reject or modify each one on the module page`],
    ["Apply the accepted fixes", at("apply"), (ch) => `"Apply the accepted decisions for ${chap(ch)}", or Edit the questions and "Mark the fixes as applied"`],
    ["Start Gemini", at("start", "gemini"), () => "Start the Gemini stage", "Claude's stage is finished. Start the Gemini stage; it builds a pack from the corrected questions."],
    ["Waiting for Gemini's reply", at("upload", "gemini"), () => "open the pack guide, run Gemini, upload its reply"],
    ["Start ChatGPT", at("start", "gpt"), () => "Start the ChatGPT stage", "Gemini's stage is finished. Start the ChatGPT stage; it builds a pack from the corrected questions."],
    ["Waiting for ChatGPT's reply", at("upload", "gpt"), () => "open the pack guide, run ChatGPT, upload its reply"],
    ["Ready to sign off", at("signoff"), (ch) => `"Sign off ${chap(ch)}"`, "ChatGPT's stage is finished. Sign off, or re-give the module to Claude for a last check first."],
    ["Claude audit to run", [...at("run-claude"), ...at("audit")], (ch) => `"Audit ${chap(ch)}"`],
    ["Reviewed", done],
  ];
  const listed = new Set(blocks.flatMap(([, chs]) => chs.map((ch) => ch.key)));
  const body = `<h1>To do</h1><p class="lead">For the Academic Lead. Every module goes through the models one after another: <b>Claude</b>, then <b>Gemini</b>, then <b>ChatGPT</b>, then optionally Claude again. At each stage you rule on that model's findings, the accepted fixes are applied, and only then does the next model see the corrected questions. ${done.length} of ${active.length} ${esc(L.scope.join(", "))} modules are Reviewed.</p>
<div class="cards"><div class="card"><h3>On the hosted portal</h3>Open a module. The buttons at the top show only the next step: rule on findings, apply the fixes, start the next model's stage, upload its reply, sign off.</div>
<div class="card"><h3>In Claude Code</h3>Say <b>"Audit ${esc(active[0] ? chap(active[0]) : "Accounting module 1")}"</b>, <b>"Accept d-831b57"</b>, <b>"Apply the accepted decisions for …"</b>, <b>"Start the Gemini stage for …"</b>, <b>"Ingest gemini for &lt;round&gt;"</b>. Pull before you start and push when you stop.</div>
<div class="card"><h3>Status</h3>Moves by itself as each step finishes. Change it on the Tracker's drop-down if you need to; your choice holds until the module's next step happens.</div></div>

${beyondOpen ? `<p class="next-step">The ${beyondOpen} open <code>SYL-01</code> flags ("beyond the ICMAI material") are sorted into groups on <a href="beyond.html"><b>Beyond ICMAI</b></a>, where whole groups can be kept in one step.</p>` : ""}
${filterBar({ id: "todobar", rows: "#todo li[data-chapter]", noun: "modules", scope: "#todo", none: false, controls: lscList(active.filter((ch) => listed.has(ch.key))) })}
<div id="todo">${blocks.map(([title, chs, phrase, intro]) => block(title, chs, phrase, intro)).join("\n")}</div>`;
  writeFileSync(join(DIST, "todo.html"), page({ title: "To do", body, active: "To do" }), "utf8");
}

// --- Latest syllabus: ICMAI edition changes and which questions carry over ---
// A question as it stands, with its answer and solution and no findings or buttons (the "new
// questions" lists there). Its link opens the question's row on the Module review page.
const reviewHref = (q) => {
  const ch = L.chapters.find((c) => c.key === chapterKey(q));
  if (!ch) return "";
  return ch.active && !q.dropped ? `review/${chapterSlug(ch)}.html#c-${encodeURIComponent(q.id)}` : `${chapterHref(ch)}#q-${encodeURIComponent(q.id)}`;
};
const plainCard = (q, fk = "") => {
  const Q = L.questions[q.id];
  const shown = lettered(q, Q ? latestCheckRound(Q) : null);
  const href = reviewHref(q);
  return `<article class="q" id="n-${esc(q.id)}" data-qid="${esc(q.id)}" data-fk="${esc(fk)}"${fk ? "" : ` data-level="${esc(q.level)}" data-subject="${esc(q.subject)}"`}${qno(q) ? ` data-qno="${qno(q)}"` : ""}><header>${qnoTag(q)}<code>${esc(q.id)}</code><span>${esc(DIFF[q.difficulty])}</span><span>${esc(q.concept || "")}</span><span class="chip2 att">${esc(Array.isArray(q.attempts) && q.attempts.length ? q.attempts.join(", ") : "All attempts")}</span>${href ? `<a class="qopen" href="${esc(href)}" title="Open this question on the Module review page">Module review ›</a>` : ""}</header>`
    + `${caseBox(q)}<p class="stem">${esc(q.stem)}</p><ul class="opts">${shown.map((o) => `<li class="${o.correct ? "ok" : ""}" data-label="${esc(o.label)}"><b class="oltr">${esc(o.label)}.</b> ${esc(o.text)}${o.correct ? ' <span class="tag good">key</span>' : ""}<span class="why">${o.misconception ? `<i>${esc(o.misconception)}.</i> ` : ""}${esc(o.why || "")}</span></li>`).join("")}</ul>${answerLine(shown)}<details><summary>Solution</summary><p class="solp">${esc(q.solution || "")}</p>${renderWorking(q, esc)}</details></article>`;
};
buildLatest({ DIST, page, items, L, chapterHref, chapterSlug, plainCard, reviewHref });

// --- Team (filled in by portal.js from the server) -----------------------------------
writeFileSync(join(DIST, "admin.html"), page({ title: "Team", body: `<h1>Team</h1><p class="lead">People on the review, their roles, and which modules each reviewer owns. Managed by the owner and the Academic Lead.</p><div id="team"><p class="small muted">This page works on the hosted portal, where people sign in. On a laptop running <code>npm run serve</code> it stays empty.</p></div>`, active: "Team" }), "utf8");

// --- Help -----------------------------------------------------------------------
{
  const md = readFileSync(join(ROOT, "CLAUDE.md"), "utf8");
  const guide = `<h2>Finding your way</h2><table class="ql"><tbody>
<tr><th>CMA academic review</th><td>The name at the top left opens the <b>Snapshot</b>: one card per level. Every number is a number of questions, and opens exactly those questions.</td></tr>
<tr><th>For Checker</th><td><b>To rule</b> (questions waiting for your ruling), <b>CMA spot check</b> (10 of ChatGPT's changes at random), the <b>Checked by CMA list</b>, <b>CMA notes</b>, <b>Reviewed</b> and <b>Findings</b>.</td></tr>
<tr><th>Videos</th><td><b>Videos to review</b>: the subject specialist checks a random sample of each paper (10%, at least 5 videos), Good or Not good. When the sample is good, the paper moves to <b>Ready for student portal upload</b> by itself; a video marked Not good stays out until replaced. If the sample finds a problem, the Academic Lead checks 5 more at random or releases the rest.</td></tr>
<tr><th>Features</th><td>The website's module features, one review page each: <b>Formula, Section Sheets &amp; Glossaries</b> (with ChatGPT's points, our decisions, and the <b>For CMA list</b> to rule on), <b>How to get these marks</b> and <b>Past ICMAI questions</b>. Level, paper, module. As for videos, a reviewer checks a random sample of each paper (10%, at least 5 modules), Good or Needs change; when the sample is good the paper is ready by itself, and a module marked Needs change stays out until fixed. If the sample finds a change, the Academic Lead checks 5 more at random or releases the rest.</td></tr>
<tr><th>More</th><td><b>My changes</b>, the <b>Tracker</b> (every module and its next step), <b>Module review</b>, <b>To do</b>, <b>Criteria</b> and the <b>Archive</b> (earlier cycles, read only).</td></tr>
<tr><th>One question card</th><td>The question, options with reasons, answer and solution on the left; four tabs on the right: <b>Findings</b> (with Accept, Reject, Modify), <b>What changed</b>, <b>History</b> and <b>Audit detail</b> (the codes).</td></tr>
<tr><th>Question numbers</th><td>Every question has a fixed number within its module (Q1, Q2…), shown next to its ID on every page, list, download and copy button. A question keeps its number for good. A new question, including one that replaces another, gets the next free number in its module. The number of a question that leaves the bank is retired and never given to another question.</td></tr>
<tr><th>Find a question</th><td>Type a question number (Q95), a question ID or a few words in the search box at the top, then Enter. A number finds that question in every module; choose the module to see just one.</td></tr></tbody></table>
<h2>How the review runs</h2>`;
  const body = `<h1>Help</h1>${guide}<p class="lead">How the review runs. This is the same text Claude Code reads on the Academic Lead's laptop (<code>CLAUDE.md</code>), so what it does and what this page says cannot drift apart.</p><pre class="file">${esc(md)}</pre>`;
  writeFileSync(join(DIST, "help.html"), page({ title: "Help", body, active: "Help" }), "utf8");
}

// My changes / Changes by reviewer: every ruling a person made, every CMA check and CMA note.
{
  const at = new Map(qrec.map((r) => [r.id, r]));
  const rows = [];
  const base = (id) => { const r = at.get(id); return r ? { id, lv: r.lv, su: r.su, ch: r.ch, n: r.n, v: r.v } : null; };
  for (const [id, Q] of Object.entries(L.questions)) {
    const b = base(id);
    if (!b) continue;
    for (const d of Q.decisions) {
      if (!d.decision || NOT_PERSON.has(d.by || "")) continue;
      const t = String(d.decision).split(/[^a-z]/i)[0].toLowerCase();
      rows.push({ ...b, u: d.by || "", by: whoName(d.by), t, k: d.criterion_id === "DIF-01" ? "difficulty" : kindOf(d.criterion_id)[0], d: (d.note || (t === "accept" ? d.suggested_fix : "") || d.summary || "").slice(0, 300), on: "" });
    }
  }
  for (const [id, r] of Object.entries(caChecks)) { const b = base(id); if (b) rows.push({ ...b, u: r.by, by: r.name || whoName(r.by), t: "ca", k: "", d: "", on: caDay(r.on) }); }
  for (const [id, r] of Object.entries(caNotes)) { const b = base(id); if (b) rows.push({ ...b, u: r.by, by: r.name || whoName(r.by), t: "canote", k: "", d: r.text, on: caDay(r.on) }); }
  buildV2({ DIST, page, L, qrec, changes: rows });
  buildVideos({ DIST, page, root: ROOT });
  buildFeatures({ DIST, page, root: ROOT });
}

writeFileSync(join(DIST, "ledger.json"), JSON.stringify(L), "utf8");
// Swap dist.next in. Windows refuses to rename a folder while the server has a file in it open;
// then copy the new pages over the old ones instead (still no moment without pages).
rmSync(OLD, { recursive: true, force: true });
try {
  if (existsSync(LIVE)) renameSync(LIVE, OLD);
  renameSync(DIST, LIVE);
} catch {
  if (!existsSync(LIVE) && existsSync(OLD)) renameSync(OLD, LIVE);
  cpSync(DIST, LIVE, { recursive: true, force: true });
  rmSync(DIST, { recursive: true, force: true });
}
rmSync(OLD, { recursive: true, force: true });
const n = L.chapters.length;
console.log(`dist/: tracker, criteria, ${subjectsSeen.size} subject grids, ${n} module pages, find-a-question, help, ${Object.keys(exported.chapters).length} module export(s).`);
