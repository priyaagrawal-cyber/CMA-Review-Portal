// The portal's new look (owner, Dec 2026; tried out first in the one-file trial): a short top bar
// (CMA academic review · For Checker · Videos · More · search · help), a Snapshot as the home page,
// one unit everywhere (questions), and every number a link to exactly those questions.
//
// build-site.mjs calls navHtml() for the top bar of every page and buildV2() once at the end for
// the pages that are new: the Snapshot (index.html), the question lists (list.html), the Checked
// by CMA list, CMA notes, My changes, Changes by reviewer, Videos and the Archive.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { esc, LEVELS, ROOT } from "./lib.mjs";
import { FEATURES } from "./features-config.mjs";

export const CYCLE = "June 2027";
export const ARCHIVED = [];

// Calm colours (owner: off-white, slate, sky blue, sage, sand; no black, no purple).
export const V2_CSS = `
:root{--bg:#f6f5f1;--card:#fff;--ink:#2b3a4a;--ink2:#4f5f6f;--ink3:#6b7a89;--line:#dfe3e6;--blue:#2f6f9f;--blue2:#5a8fb8;--soft:#e8f1f7;--good:#3f7d5c;--goodbg:#e7f2ea;--warn:#a86a12;--warnbg:#fbf0dc;--bad:#a8483f;--badbg:#f8e6e3}
body{font:15px/1.5 "Segoe UI",system-ui,sans-serif}
.toast{background:#2b3a4a}
header.top{position:sticky;top:0;z-index:30;gap:6px;padding:0 18px;min-height:54px;flex-wrap:wrap}
header.top a.brand{font-weight:700;font-size:1.05rem;color:var(--ink);margin-right:8px}
header.top .cyc{font-size:.78rem;font-weight:600;color:var(--blue);background:var(--soft);border-radius:99px;padding:3px 10px;margin-right:12px;white-space:nowrap}
header.top details.navdd>summary{font-weight:600;color:var(--ink);padding:8px 12px;border-radius:8px;font-size:.95rem}
header.top details.navdd>summary:hover,header.top details.navdd>summary.on,header.top details.navdd[open]>summary{background:var(--soft);color:var(--blue)}
header.top details.navdd .ddm{top:44px;min-width:300px}
header.top .ddm a{display:flex;justify-content:space-between;align-items:center;gap:14px;color:var(--ink);font-size:.92rem;white-space:normal}
header.top .ddm a small{display:block;color:var(--ink3);font-size:.76rem}
header.top .ddm a.on{background:var(--soft)}
header.top .ddm .ddsep{border-top:1px solid var(--line);margin:4px 6px}
header.top .cnt{white-space:nowrap;font-size:.74rem;padding:1px 8px}
header.top .sp{flex:1}
header.top form.qfind input{font:inherit;font-size:.9rem;border:1px solid var(--line);border-radius:99px;padding:5px 14px;width:220px;background:var(--card);color:var(--ink)}
header.top a.ico{display:inline-grid;place-items:center;width:32px;height:32px;border-radius:50%;border:1px solid var(--line);background:var(--card);color:var(--ink);font-weight:700}
header.top .who{font-size:.8rem}
[data-only]{display:none!important}html.r-owner [data-only~=owner],html.r-lead [data-only~=lead]{display:flex!important}
/* Snapshot */
.snapcards{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:14px 0 20px}
.sbox{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px}
.sbox h3{margin:0 0 2px;font-size:1.08rem;color:var(--ink)}
.sbig{font-size:1.75rem;font-weight:700;line-height:1.15;margin-top:6px}.sbig small{font-size:.8rem;font-weight:400;color:var(--ink3);margin-left:6px}
.ssplit{display:flex;height:10px;border-radius:99px;overflow:hidden;margin:10px 0 6px;background:#e9ecee}.ssplit i{display:block;min-width:0}
.g1{background:#c9d3da}.g2{background:var(--good)}.g3{background:#d99a2b}.g4{background:var(--blue2)}
.sdot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:7px}
.srow{display:flex;justify-content:space-between;gap:10px;padding:5px 0;border-top:1px dashed var(--line);font-size:.9rem}
.srow.sub{border-top:0;padding:0 0 5px 16px;font-size:.82rem;color:var(--ink3)}.srow.hot{font-weight:700}
a.snum{font-weight:700;color:var(--blue);text-decoration:underline;text-underline-offset:3px}.srow.sub a.snum{font-weight:400}
.scabox{margin-top:10px;padding:8px 10px;background:#f4f7f9;border-radius:8px}.scabox .srow:first-of-type{border-top:0}
.slbl{font-size:.7rem;text-transform:uppercase;letter-spacing:.05em;color:var(--ink3);margin-bottom:4px}
.schap{margin-top:8px;padding-top:8px;border-top:1px solid var(--line);font-size:.86rem;color:var(--ink2)}
.say{background:var(--soft);border-left:4px solid var(--blue);padding:9px 14px;border-radius:0 8px 8px 0;margin:0 0 16px;font-size:.9rem}
.tools{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:0 0 16px}
.tools select,.tools input{font:inherit;font-size:.9rem;border:1px solid var(--line);border-radius:8px;padding:6px 10px;background:var(--card);color:var(--ink);max-width:340px}
a.gbtn,button.gbtn{font:inherit;font-size:.9rem;border:1px solid var(--blue);background:var(--card);color:var(--blue);border-radius:99px;padding:5px 14px;cursor:pointer;text-decoration:none;display:inline-block}
button.pbtn{font:inherit;font-weight:600;border:0;background:var(--blue);color:#fff;border-radius:99px;padding:7px 16px;cursor:pointer}
table.ql td{vertical-align:top}table.ql td.qs{max-width:520px}
.stc{display:inline-block;border-radius:99px;padding:0 9px;font-size:.76rem;font-weight:600;white-space:nowrap}
.stc.rule{background:var(--warnbg);color:var(--warn)}.stc.rev{background:var(--goodbg);color:var(--good)}.stc.none{background:#eef1f3;color:var(--ink3)}.stc.held{background:var(--soft);color:var(--blue)}.stc.gpt{background:var(--soft);color:var(--blue)}.stc.ca{background:var(--goodbg);color:var(--good)}
.canote{flex-basis:100%;background:var(--goodbg);border-left:4px solid var(--good);border-radius:0 8px 8px 0;padding:5px 10px;font-size:.88rem;margin-top:4px}
.canoteform{flex-basis:100%;display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:4px}.canoteform input{font:inherit;font-size:.84rem;border:1px solid var(--line);border-radius:99px;padding:3px 12px;min-width:320px;flex:1 1 320px;max-width:560px}.canoteform button{font:inherit;font-size:.8rem;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:99px;padding:2px 10px;cursor:pointer}.canotesaid{color:var(--good);font-weight:600}
@media(max-width:900px){.snapcards{grid-template-columns:1fr}header.top form.qfind input{width:130px}}
/* Phone (20 Dec 2026): a top-bar menu opens across the screen width, so a menu near the right edge is never cut off. */
@media(max-width:600px){header.top details.navdd{position:static}header.top details.navdd .ddm{left:8px;right:8px;top:auto;min-width:0}header.top details.navdd .ddm a{white-space:normal}}
`;

// A menu entry: title, a line under it, and a labelled count ("12 questions"), never a bare number.
const item = (href, title, sub, cnt, { on, good, only } = {}) =>
  `<a href="${href}"${on ? ' class="on"' : ""}${only ? ` data-only="${only}"` : ""}><span>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ""}</span>${cnt ? `<span class="cnt${good ? " g" : ""}">${esc(cnt)}</span>` : ""}</a>`;
const plural = (n, w) => `${Number(n).toLocaleString("en-IN")} ${w}${n === 1 ? "" : "s"}`;

// Which menu a page belongs to, so its menu heading shows as the current one.
const GROUP = {
  checker: ["To rule", "CMA spot check", "Checked by CMA", "CMA notes", "Reviewed", "Findings", "Beyond ICMAI"],
  videos: ["Videos", "Ready for upload"],
  features: FEATURES.map((f) => f.title),
  more: ["My changes", "Changes by reviewer", "Tracker", "Module review", "To do", "Criteria", "Team", "Archive", "Latest syllabus", "Find a question"],
};

export function navHtml({ r, active, navCount, videoCount = {}, featureCount = {} }) {
  const on = (g) => GROUP[g].includes(active) ? ' class="on"' : "";
  const a = (t) => active === t;
  return `<header class="top"><a class="brand" href="${r}index.html" title="Snapshot">CMA academic review</a><span class="cyc" title="The review cycle shown. Earlier cycles are under More, Archive.">${CYCLE}</span>`
    + `<details class="navdd"><summary${on("checker")}>For Checker ▾</summary><div class="ddm">`
    + item(`${r}rule.html`, "To rule", "Questions waiting for your ruling", navCount.rule ? plural(navCount.rule, "question") : "", { on: a("To rule") })
    + item(`${r}spot.html`, "CMA spot check", "Check 10 questions ChatGPT changed", "", { on: a("CMA spot check") })
    + item(`${r}cacheck.html`, "Checked by CMA list", "ChatGPT's changes a CMA has verified", "", { on: a("Checked by CMA") })
    + item(`${r}list.html?st=canote`, "CMA notes", "Questions a CMA has written a note on", "", { on: a("CMA notes") })
    + item(`${r}reviewed.html`, "Reviewed", "Questions already decided", navCount.reviewed ? plural(navCount.reviewed, "question") : "", { on: a("Reviewed"), good: 1 })
    + item(`${r}findings.html`, "Findings", "To rule, by kind of problem", "", { on: a("Findings") })
    + `</div></details>`
    + `<details class="navdd"><summary${on("videos")}>Videos ▾</summary><div class="ddm">`
    + item(`${r}videos.html`, "Videos to review", "A random sample of each paper, checked by the subject specialist", videoCount.wait ? plural(videoCount.wait, "paper") : "", { on: a("Videos") })
    + item(`${r}ready.html`, "Ready for student portal upload", "Papers whose videos can go up", videoCount.ready ? plural(videoCount.ready, "paper") : "", { on: a("Ready for upload"), good: 1 })
    + `</div></details>`
    // Features (owner, 20 Dec 2026): one review page per website feature; the list is FEATURES in tools/portal-v2-features.mjs.
    + `<details class="navdd"><summary${on("features")}>Features ▾</summary><div class="ddm">`
    + FEATURES.map((f) => { const c = featureCount[f.id] || {}; return item(`${r}features-${f.id}.html`, f.title, f.sub, c.forca ? plural(c.forca, "point") + " for a CMA" : c.wait ? plural(c.wait, "paper") : "", { on: a(f.title) }); }).join("")
    + `</div></details>`
    + `<details class="navdd"><summary${on("more")}>More ▾</summary><div class="ddm">`
    + item(`${r}mychanges.html`, "My changes", "Everything you ruled, changed, checked or noted", "", { on: a("My changes") })
    + item(`${r}byreviewer.html`, "Changes by reviewer", "Shown only to the owner", "", { on: a("Changes by reviewer"), only: "owner" })
    + `<div class="ddsep"></div>`
    + item(`${r}tracker.html`, "Tracker", "Every module and its next step", "", { on: a("Tracker") })
    + item(`${r}review.html`, "Module review", "Every question of a module, all three models", "", { on: a("Module review") })
    + item(`${r}todo.html`, "To do", "The Academic Lead's desk", "", { on: a("To do") })
    + item(`${r}criteria.html`, "Criteria", "", "", { on: a("Criteria") })
    + item(`${r}admin.html`, "Team", "Shown only to the owner and the Academic Lead", "", { on: a("Team"), only: "owner lead" })
    + `<div class="ddsep"></div>`
    + item(`${r}archive.html`, "Archive", `Earlier cycles: ${ARCHIVED.join(", ") || "none yet"}`, "", { on: a("Archive") || a("Latest syllabus") })
    + `</div></details><span class="sp"></span>`
    + `<form class="qfind" action="${r}list.html" method="get"><input type="hidden" name="st" value="search"><input name="q" placeholder="🔍 Find a question" title="A question number (Q95), an ID or a few words, then Enter"></form>`
    + `<a class="ico" href="${r}help.html" title="Help">?</a></header>`;
}

// ---- The pages that are new ------------------------------------------------------------------------
// ctx: { DIST, page, L, qrec, chapterSlug, caNotes, changes, videos }
export function buildV2(ctx) {
  const { DIST, page, L, qrec } = ctx;
  const live = qrec.filter((q) => LEVELS.includes(q.lv));
  // Compact: modules once, then one short row per question (tools/portal-v2.mjs UNPACK reads it).
  const C = [], ci = new Map();
  const rowsOut = live.map((q) => {
    const k = `${q.lv}|${q.su}|${q.ch}`;
    if (!ci.has(k)) { ci.set(k, C.length); C.push([q.lv, q.su, q.ch, q.cs]); }
    return [q.id, ci.get(k), q.n, q.st, q.b, q.p, q.g, q.gw, q.ca, q.cab, q.cao, q.cn, q.cnb, q.s.length > 120 ? q.s.slice(0, 117) + "…" : q.s, q.v.startsWith("/rule/") ? 0 : q.v.startsWith("/reviewed/") ? 1 : 2];
  });
  writeFileSync(join(DIST, "qindex.json"), JSON.stringify({ C, Q: rowsOut }), "utf8");
  writeFileSync(join(DIST, "changes.json"), JSON.stringify(ctx.changes), "utf8");

  // ---- Snapshot ----------------------------------------------------------------------------------
  const L_ = (st, p = {}) => `list.html?${new URLSearchParams({ st, ...p })}`;
  const num = (n, href) => `<a class="snum" href="${href}">${Number(n).toLocaleString("en-IN")}</a>`;
  const box = (lvl) => {
    const qs = live.filter((q) => q.lv === lvl);
    if (!qs.length) return "";
    const c = { none: 0, rev: 0, rule: 0, held: 0 };
    let rev = 0, gpt = 0, ca = 0, cn = 0;
    for (const q of qs) { c[q.st]++; if (q.st === "rev" && q.p) rev++; if (q.g) { gpt++; if (q.ca === "ok") ca++; } if (q.cn) cn++; }
    // Modules waiting for a person, by what they wait for (a module can be in two lines).
    const ruleCh = new Set(qs.filter((q) => q.st === "rule").map((q) => q.cs)).size;
    const act = (a) => L.chapters.filter((ch) => ch.active && ch.level === lvl && ch.next.action === a).length;
    const signCh = act("signoff"), applyCh = act("apply");
    const chs = L.chapters.filter((ch) => ch.active && ch.level === lvl).length;
    return `<div class="sbox"><h3>${esc(lvl)}</h3><div class="small muted">${plural(chs, "module")}</div><div class="sbig">${Number(qs.length).toLocaleString("en-IN")}<small>questions</small></div>`
      + `<div class="ssplit"><i class="g1" style="flex:${c.none}"></i><i class="g2" style="flex:${c.rev}"></i>${c.held ? `<i class="g4" style="flex:${c.held}"></i>` : ""}<i class="g3" style="flex:${c.rule}"></i></div>`
      + `<div class="srow"><span><em class="sdot g1"></em>Nothing to decide</span>${num(c.none, L_("none", { level: lvl }))}</div>`
      + `<div class="srow"><span><em class="sdot g2"></em>Reviewed</span>${num(c.rev, L_("rev", { level: lvl }))}</div>`
      + `<div class="srow sub"><span>of these, decided by a reviewer</span>${num(rev, L_("rev", { level: lvl, rev: 1 }))}</div>`
      + (c.held ? `<div class="srow"><span><em class="sdot g4"></em>With ChatGPT, not yet for a person</span>${num(c.held, L_("held", { level: lvl }))}</div>` : "")
      + `<div class="srow hot"><span><em class="sdot g3"></em>To rule</span>${num(c.rule, L_("rule", { level: lvl }))}</div>`
      + `<div class="scabox"><div class="slbl">CMA cross-check of ChatGPT's changes</div>`
      + `<div class="srow"><span>Changed by ChatGPT</span>${num(gpt, L_("gpt", { level: lvl }))}</div>`
      + `<div class="srow"><span>of these, checked by a CMA</span>${num(ca, `cacheck.html?${new URLSearchParams({ level: lvl, show: "checked" })}`)}</div>`
      + `<div class="srow"><span>Questions with a CMA note</span>${num(cn, L_("canote", { level: lvl }))}</div></div>`
      + `<div class="schap"><div class="slbl">Number of modules waiting for a person</div>`
      + `<div class="srow" style="border-top:0"><span>with questions to rule</span>${num(ruleCh, `rule.html#${encodeURIComponent(lvl)}`)}</div>`
      + `<div class="srow"><span>ready for sign-off</span>${num(signCh, `todo.html#${encodeURIComponent(lvl)}`)}</div>`
      + (applyCh ? `<div class="srow"><span>with accepted fixes to apply</span>${num(applyCh, `todo.html#${encodeURIComponent(lvl)}`)}</div>` : "") + `</div></div>`;
  };
  const snap = `<h1>Snapshot</h1><p class="lead">Cycle <b>${CYCLE}</b>: what is done and what is pending. Every number is a number of <b>questions</b>, except the modules at the foot of each card, and every number opens the list of exactly those questions.</p>
<div class="say"><b>One unit, three groups.</b> Every question is in exactly one group, so the groups add up to the total. <b>Nothing to decide</b>: no model raised a problem that is still open. <b>Reviewed</b>: every problem raised has been decided, by ChatGPT or a reviewer. <b>To rule</b>: waiting for a reviewer's decision.</div>
<div class="snapcards">${LEVELS.map(box).join("")}</div>
<div class="tools"><a class="gbtn" href="tracker.html">Open the full Tracker</a><a class="gbtn" href="rule.html">Go to To rule</a><a class="gbtn" href="videos.html">Go to Videos</a></div>`;
  writeFileSync(join(DIST, "index.html"), page({ title: "Snapshot", body: snap, active: "Snapshot" }), "utf8");

  // ---- Question lists: every number on the Snapshot opens one -------------------------------------
  writeFileSync(join(DIST, "list.html"), page({ title: "Questions", body: LIST_BODY, active: "Questions" }), "utf8");

  // ---- Checked by CMA list ---------------------------------------------------------------------------
  writeFileSync(join(DIST, "cacheck.html"), page({ title: "Checked by CMA list", body: CACHECK_BODY, active: "Checked by CMA" }), "utf8");

  // ---- My changes, Changes by reviewer (the rows come from the server: /api/changes) ----------------
  writeFileSync(join(DIST, "mychanges.html"), page({ title: "My changes", body: changesBody(false), active: "My changes" }), "utf8");
  writeFileSync(join(DIST, "byreviewer.html"), page({ title: "Changes by reviewer", body: changesBody(true), active: "Changes by reviewer" }), "utf8");

  // ---- Archive ----------------------------------------------------------------------------------------
  writeFileSync(join(DIST, "archive.html"), page({ title: "Archive", body: archiveBody(), active: "Archive" }), "utf8");
}

// The list page: reads qindex.json and the link's filters (st, level, subject, module, rev, who, q).
const UNPACK_JS = `function UNPACK(J){return J.Q.map(function(a){var c=J.C[a[1]];return{id:a[0],lv:c[0],su:c[1],ch:c[2],n:a[2],st:a[3],b:a[4],p:a[5],g:a[6],gw:a[7],ca:a[8],cab:a[9],cao:a[10],cn:a[11],cnb:a[12],s:a[13],v:["/rule/","/reviewed/","/chapters/"][a[14]]+c[3]+".html?one="+encodeURIComponent(a[0])}})}`;
const LIST_BODY = `<h1 id="lt">Questions</h1><p class="lead" id="ll"></p>
<div class="tools" id="lf"></div>
<div id="lo" class="small muted">Loading the questions…</div>
<div id="cpanel" class="hide"><div class="cphead"><b id="cptitle"></b><button type="button" id="cpclose">Close ✕</button></div><iframe id="cpframe" title="Question in full"></iframe></div><div id="cpshade" class="hide"></div>
<script>${UNPACK_JS}
(function(){
var P=new URLSearchParams(location.search),st=P.get("st")||"rule",lim=50;
var T={rule:["To rule","Every question waiting for a ruling. View opens it in full, with its findings and the buttons to rule."],rev:["Reviewed by ChatGPT or a reviewer","Questions whose findings have all been decided. Each names who decided it."],none:["Nothing to decide","Questions with nothing open: no model raised a problem, or what was raised is settled."],held:["With ChatGPT","Findings waiting for ChatGPT's resolver pass; they come to To rule after it."],gpt:["Changed by ChatGPT","Every question ChatGPT changed or wrote."],canote:["CMA notes","Every question a CMA has written a note on, whatever its state."],search:["Find a question","Questions whose number, ID or wording matches what you typed. Q95 finds question 95 of every module; pick a module to narrow it."],spot:["CMA spot check · all modules","10 questions ChatGPT changed, picked at random from those no CMA has checked yet, across the modules chosen. View opens each in full with Mark as checked by CMA and the CMA note."]};
if(st==="rev"&&P.get("rev"))T.rev=["Reviewed by a reviewer","Questions where a reviewer (a person) decided at least one finding. The filter shows one reviewer's questions."];
var e=function(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})};
document.getElementById("lt").textContent=(T[st]||T.rule)[0];document.getElementById("ll").textContent=(T[st]||T.rule)[1];document.title=(T[st]||T.rule)[0]+" · CMA academic review";
fetch("qindex.json").then(function(r){return r.json()}).then(UNPACK).then(function(Q){
var f={level:P.get("level")||"",subject:P.get("subject")||"",chapter:P.get("chapter")||"",who:P.get("who")||"",q:P.get("q")||""};
function base(x){if(st==="search"){var s=f.q.trim().toLowerCase(),m=/^q *([0-9]+)$/.exec(s);if(m)return String(x.n)===String(+m[1]);if(/^[0-9]+$/.test(s)&&String(x.n)===String(+s))return true;return s.length>1&&(x.id.toLowerCase().indexOf(s)>=0||x.s.toLowerCase().indexOf(s)>=0)}
if(st==="gpt"||st==="spot")return !!x.g;if(st==="canote")return !!x.cn;if(x.st!==st)return false;if(st==="rev"&&P.get("rev")&&!x.p)return false;return true}
var pool=Q.filter(base);
function sel(name,label,vals){return '<select data-k="'+name+'"><option value="">'+label+'</option>'+vals.map(function(v){return'<option'+(f[name]===v?" selected":"")+'>'+e(v)+'</option>'}).join("")+'</select>'}
function uniq(a){var o=[];a.forEach(function(v){if(v&&o.indexOf(v)<0)o.push(v)});return o}
function draw(){
var lv=uniq(pool.map(function(x){return x.lv})),su=uniq(pool.filter(function(x){return !f.level||x.lv===f.level}).map(function(x){return x.su})),ch=uniq(pool.filter(function(x){return(!f.level||x.lv===f.level)&&(!f.subject||x.su===f.subject)}).map(function(x){return x.ch}));
var names=[];if(st==="rev")pool.forEach(function(x){(P.get("rev")?x.p:x.b).split(", ").forEach(function(n){if(n&&names.indexOf(n)<0)names.push(n)})});names.sort();
document.getElementById("lf").innerHTML=sel("level","All levels",lv)+sel("subject","All subjects",su)+sel("chapter","All modules",ch)+(st==="rev"?sel("who",P.get("rev")?"Any reviewer":"Reviewed by anyone",names):"")+(st==="search"?'<input data-k="q" value="'+e(f.q)+'" placeholder="Q95, an ID or words">':"")+(st==="spot"?'<button type="button" class="gbtn" id="sp10">🎲 Pick 10 more</button>':"")+'<span class="small muted" id="lc"></span>';
var p10=document.getElementById("sp10");if(p10)p10.onclick=function(){draw()};
var list=pool.filter(function(x){return(!f.level||x.lv===f.level)&&(!f.subject||x.su===f.subject)&&(!f.chapter||x.ch===f.chapter)&&(!f.who||(P.get("rev")?x.p:x.b).split(", ").indexOf(f.who)>=0)});
if(st==="spot"){var un=list.filter(function(x){return x.ca!=="ok"});if(!un.length)un=list.slice();for(var i=un.length-1;i>0;i--){var j=Math.floor(Math.random()*(i+1)),t=un[i];un[i]=un[j];un[j]=t}list=un.slice(0,10)}
document.getElementById("lc").textContent=list.length.toLocaleString("en-IN")+" question"+(list.length===1?"":"s");
var stw={rule:"To rule",rev:"Reviewed",none:"Nothing to decide",held:"With ChatGPT"};
var rows=list.slice(0,lim).map(function(x,i){var s=x.st==="rev"&&x.b?"Reviewed by "+x.b:stw[x.st];
return'<tr><td>'+(st==="spot"?'<b style="color:var(--warn)">'+(i+1)+' of '+list.length+'</b><br>':"")+'<b>Q'+x.n+'</b><br><code>'+e(x.id)+'</code></td><td class="small">'+e(x.lv+" · "+x.su+" · "+x.ch)+'</td><td class="qs">'+e(x.s)+(x.cn?'<div class="small"><b>CMA note</b> · '+e(x.cnb)+": "+e(x.cn)+'</div>':"")+'</td><td><span class="stc '+x.st+'">'+e(s)+'</span>'+(x.g?' <span class="stc gpt">Changed by ChatGPT</span>':"")+(x.ca==="ok"?' <span class="stc ca">✓ Checked by CMA</span>':"")+'</td><td><button type="button" class="viewbtn" data-panel="'+e(x.v)+'" data-qid="'+e(x.id)+'">'+(x.st==="rule"?"Rule":"View")+'</button></td></tr>'}).join("");
document.getElementById("lo").innerHTML=list.length?'<table class="ql"><thead><tr><th>No. and ID</th><th>Level · subject · module</th><th>The question begins</th><th>State</th><th></th></tr></thead><tbody>'+rows+'</tbody></table>'+(list.length>lim?'<p><button type="button" class="gbtn" id="lm">Show 50 more ('+(list.length-lim).toLocaleString("en-IN")+' left)</button></p>':""):'<p class="small muted">No question matches.</p>';
var m=document.getElementById("lm");if(m)m.onclick=function(){lim+=50;draw()};
}
document.getElementById("lf").addEventListener("change",function(ev){var k=ev.target.dataset.k;if(!k)return;f[k]=ev.target.value;if(k==="level"){f.subject="";f.chapter=""}if(k==="subject")f.chapter="";lim=50;draw()});
draw()});
var panel=document.getElementById("cpanel"),shade=document.getElementById("cpshade"),frame=document.getElementById("cpframe");
function shut(){panel.classList.add("hide");shade.classList.add("hide");frame.src="about:blank"}
document.addEventListener("click",function(ev){var b=ev.target.closest("[data-panel]");if(!b)return;document.getElementById("cptitle").textContent=b.dataset.qid;frame.src=b.dataset.panel;panel.classList.remove("hide");shade.classList.remove("hide")});
document.getElementById("cpclose").onclick=shut;shade.onclick=shut;document.addEventListener("keydown",function(ev){if(ev.key==="Escape")shut()});
window.addEventListener("message",function(ev){if(ev.origin===location.origin&&ev.data&&ev.data.crvRuled){var b=document.querySelector('[data-qid="'+ev.data.crvRuled+'"]');if(b){b.textContent="Ruled ✓";b.disabled=true}}});
})();
</script>`;

const CACHECK_BODY = `<h1>Checked by CMA list</h1><p class="lead">Every question ChatGPT changed or wrote, with whether a CMA has checked it, who and when. Download the list to keep a copy.</p>
<div class="tools" id="cf"></div><div id="co" class="small muted">Loading…</div>
<div id="cpanel" class="hide"><div class="cphead"><b id="cptitle"></b><button type="button" id="cpclose">Close ✕</button></div><iframe id="cpframe" title="Question in full"></iframe></div><div id="cpshade" class="hide"></div>
<script>${UNPACK_JS}
(function(){var P=new URLSearchParams(location.search),f={level:P.get("level")||"",subject:"",show:P.get("show")||"all"},lim=100;
var e=function(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})};
fetch("qindex.json").then(function(r){return r.json()}).then(UNPACK).then(function(Q){var pool=Q.filter(function(x){return x.g});
function uniq(a){var o=[];a.forEach(function(v){if(v&&o.indexOf(v)<0)o.push(v)});return o}
function list(){return pool.filter(function(x){return(!f.level||x.lv===f.level)&&(!f.subject||x.su===f.subject)&&(f.show==="all"||(f.show==="checked")===(x.ca==="ok"))})}
function draw(){var lv=uniq(pool.map(function(x){return x.lv})),su=uniq(pool.filter(function(x){return !f.level||x.lv===f.level}).map(function(x){return x.su}));
var sel=function(k,l,vs){return'<select data-k="'+k+'"><option value="">'+l+'</option>'+vs.map(function(v){return'<option'+(f[k]===v?" selected":"")+'>'+e(v)+'</option>'}).join("")+'</select>'};
var L=list();
document.getElementById("cf").innerHTML=sel("level","All levels",lv)+sel("subject","All subjects",su)+'<select data-k="show"><option value="all"'+(f.show==="all"?" selected":"")+'>All changed questions</option><option value="checked"'+(f.show==="checked"?" selected":"")+'>Checked by CMA</option><option value="not"'+(f.show==="not"?" selected":"")+'>Not checked yet</option></select><span class="small muted">'+L.length.toLocaleString("en-IN")+' questions</span><button type="button" class="gbtn" id="csv">⬇ Download the list (CSV)</button>';
document.getElementById("co").innerHTML=L.length?'<table class="ql"><thead><tr><th>Question</th><th>Level · subject · module</th><th>What ChatGPT changed</th><th>Checked by</th><th>Date</th><th></th></tr></thead><tbody>'+L.slice(0,lim).map(function(x){return'<tr><td><b>Q'+x.n+'</b><br><code>'+e(x.id)+'</code></td><td class="small">'+e(x.lv+" · "+x.su+" · "+x.ch)+'</td><td class="small">'+e(x.gw)+'</td><td>'+(x.ca==="ok"?'<span class="stc ca">✓ '+e(x.cab)+'</span>':x.ca==="edited"?'<span class="stc rule">Changed again after the check</span>':'<span class="muted small">Not checked yet</span>')+'</td><td class="small">'+e(x.cao||"")+'</td><td><button type="button" class="viewbtn" data-panel="'+e(x.v)+'" data-qid="'+e(x.id)+'">View</button></td></tr>'}).join("")+'</tbody></table>'+(L.length>lim?'<p><button type="button" class="gbtn" id="cm">Show 100 more</button></p>':""):'<p class="small muted">None.</p>';
var m=document.getElementById("cm");if(m)m.onclick=function(){lim+=100;draw()};
document.getElementById("csv").onclick=function(){var rows=[["Level","Subject","Module","Question no","Question ID","What ChatGPT changed","Checked by","Date","Status"]].concat(list().map(function(x){return[x.lv,x.su,x.ch,"Q"+x.n,x.id,x.gw,x.ca==="ok"?x.cab:"",x.ca==="ok"?x.cao:"",x.ca==="ok"?"Checked by CMA":x.ca==="edited"?"Changed again after the check":"Not checked yet"]}));
var csv="\\ufeff"+rows.map(function(r){return r.map(function(v){return'"'+String(v).replace(/"/g,'""')+'"'}).join(",")}).join("\\r\\n");var a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));a.download="checked-by-ca-list.csv";a.click()}}
document.getElementById("cf").addEventListener("change",function(ev){var k=ev.target.dataset.k;if(!k)return;f[k]=ev.target.value;if(k==="level")f.subject="";lim=100;draw()});draw()});
var panel=document.getElementById("cpanel"),shade=document.getElementById("cpshade"),frame=document.getElementById("cpframe");function shut(){panel.classList.add("hide");shade.classList.add("hide");frame.src="about:blank"}
document.addEventListener("click",function(ev){var b=ev.target.closest("[data-panel]");if(!b)return;document.getElementById("cptitle").textContent=b.dataset.qid;frame.src=b.dataset.panel;panel.classList.remove("hide");shade.classList.remove("hide")});
document.getElementById("cpclose").onclick=shut;shade.onclick=shut})();
</script>`;

// My changes (yours) and Changes by reviewer (owner only). The server filters: /api/changes.
function changesBody(all) {
  return `<h1>${all ? "Changes by reviewer" : "My changes"}</h1><p class="lead">${all ? "What each reviewer ruled, changed, checked or noted. Shown only to the owner. Choose a name to see one reviewer's changes." : "Everything you ruled, changed, checked as a CMA or noted. Rulings carry no date in the record; CMA checks and CMA notes do."}</p>
<div id="chs"></div><div class="tools" id="chf"></div><div id="cho" class="small muted">Loading…</div>
<div id="cpanel" class="hide"><div class="cphead"><b id="cptitle"></b><button type="button" id="cpclose">Close ✕</button></div><iframe id="cpframe" title="Question in full"></iframe></div><div id="cpshade" class="hide"></div>
<script>
(function(){var ALL=${all ? "true" : "false"},f={type:"",name:"",level:""},lim=100;
var e=function(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})};
var TYPES=[["","All"],["accept","Accepted"],["modify","Modified"],["diff","Difficulty level changed"],["reject","Rejected"],["ca","Checked by CMA"],["canote","CMA notes"]];
var W={accept:"Accepted",modify:"Modified",reject:"Rejected",defer:"Deferred",remove:"Asked to remove",ca:"Checked by CMA",canote:"CMA note"};
function test(r,t){return !t||(t==="diff"?r.k==="difficulty"&&r.t!=="reject":r.t===t)}
fetch("/api/changes"+(ALL?"?all=1":"")).then(function(r){if(!r.ok)throw new Error(r.status===403?"Shown only to the owner.":"Could not load the changes.");return r.json()}).then(function(j){var rows=j.rows;
if(ALL){var names=[];rows.forEach(function(r){if(names.indexOf(r.by)<0)names.push(r.by)});names.sort();
document.getElementById("chs").innerHTML='<table class="ql"><thead><tr><th>Reviewer</th>'+TYPES.slice(1).map(function(t){return'<th class="n">'+t[1]+'</th>'}).join("")+'</tr></thead><tbody>'+names.map(function(n){return'<tr><td><b><a href="#" data-name="'+e(n)+'">'+e(n)+'</a></b></td>'+TYPES.slice(1).map(function(t){var c=rows.filter(function(r){return r.by===n&&test(r,t[0])}).length;return'<td class="n">'+(c||"")+'</td>'}).join("")+'</tr>'}).join("")+'</tbody></table>'}
function draw(){var L=rows.filter(function(r){return test(r,f.type)&&(!f.name||r.by===f.name)&&(!f.level||r.lv===f.level)});
var names=[];rows.forEach(function(r){if(names.indexOf(r.by)<0)names.push(r.by)});names.sort();
document.getElementById("chf").innerHTML='<select data-k="type">'+TYPES.map(function(t){return'<option value="'+t[0]+'"'+(f.type===t[0]?" selected":"")+'>'+t[1]+'</option>'}).join("")+'</select><select data-k="level"><option value="">All levels</option>'+["Foundation","Intermediate","Final"].map(function(l){return'<option'+(f.level===l?" selected":"")+'>'+l+'</option>'}).join("")+'</select>'+(ALL?'<select data-k="name"><option value="">All reviewers</option>'+names.map(function(n){return'<option'+(f.name===n?" selected":"")+'>'+e(n)+'</option>'}).join("")+'</select>':"")+'<span class="small muted">'+L.length.toLocaleString("en-IN")+' changes</span>';
document.getElementById("cho").innerHTML=L.length?'<table class="ql"><thead><tr>'+(ALL?"<th>Reviewer</th>":"")+'<th>Question</th><th>Level · subject · module</th><th>What</th><th>Detail</th><th>Date</th><th></th></tr></thead><tbody>'+L.slice(0,lim).map(function(r){return'<tr>'+(ALL?"<td>"+e(r.by)+"</td>":"")+'<td><b>Q'+r.n+'</b><br><code>'+e(r.id)+'</code></td><td class="small">'+e(r.lv+" · "+r.su+" · "+r.ch)+'</td><td><span class="stc '+(r.t==="reject"?"none":r.t==="ca"?"ca":"rev")+'">'+e((r.k==="difficulty"&&r.t!=="ca"&&r.t!=="canote"?"Difficulty: ":"")+(W[r.t]||r.t))+'</span></td><td class="small">'+e(r.d)+'</td><td class="small">'+e(r.on||"")+'</td><td>'+(r.v?'<button type="button" class="viewbtn" data-panel="'+e(r.v)+'" data-qid="'+e(r.id)+'">View</button>':"")+'</td></tr>'}).join("")+'</tbody></table>'+(L.length>lim?'<p><button type="button" class="gbtn" id="chm">Show 100 more</button></p>':""):'<p class="small muted">Nothing yet.</p>';
var m=document.getElementById("chm");if(m)m.onclick=function(){lim+=100;draw()}}
document.getElementById("chf").addEventListener("change",function(ev){var k=ev.target.dataset.k;if(!k)return;f[k]=ev.target.value;lim=100;draw()});
document.getElementById("chs").addEventListener("click",function(ev){var a=ev.target.closest("[data-name]");if(!a)return;ev.preventDefault();f.name=a.dataset.name;draw();document.getElementById("chf").scrollIntoView()});
draw()}).catch(function(err){document.getElementById("cho").textContent=err.message});
var panel=document.getElementById("cpanel"),shade=document.getElementById("cpshade"),frame=document.getElementById("cpframe");function shut(){panel.classList.add("hide");shade.classList.add("hide");frame.src="about:blank"}
document.addEventListener("click",function(ev){var b=ev.target.closest("[data-panel]");if(!b)return;document.getElementById("cptitle").textContent=b.dataset.qid;frame.src=b.dataset.panel;panel.classList.remove("hide");shade.classList.remove("hide")});
document.getElementById("cpclose").onclick=shut;shade.onclick=shut})();
</script>`;
}

// Archive: earlier cycles, read only. May 2026 = the old Intermediate and Final questions
// (archive/edition-may-2026) and Foundation's January 2027 attempt with its edition comparison.
function archiveBody() {
  return `<h1>Archive</h1><p class="lead">Earlier review cycles, kept for the record and read only. Nothing here is compared with the current cycle (${CYCLE}), and nothing in it is used.</p>
<p class="small muted">Nothing archived yet: ${CYCLE} is the first cycle of this question bank.</p>`;
}
