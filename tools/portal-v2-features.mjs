// Features in the portal (owner, 20 Dec 2026): the website's module features, reviewed the way the
// videos are. The top bar has a Features drop-down; each option opens its own review page.
//
// Data: review/features/<feature>/... copied in from the CMA Portal repo by tools/import-features.mjs.
// One unit is a paper, one item is one module's content for that feature. As for videos, not every
// module is checked: a reviewer checks a RANDOM SAMPLE of each paper (fixed seed, 10% of the paper's
// modules, at least 5), Good or Needs change. When every sampled module is Good the paper is Ready
// by itself. A module marked Needs change stays out until it is fixed and checked again. If the sample
// has a Needs change, the Academic Lead checks 5 more at random or releases the rest.
//
// review/features/chapters.json   the module list (imported)
// review/features/checks.json     { "<feature>|<Level>|p<P>c<N>": { d: "good"|"change", note, h, by, name, on, when } }
//                                   (h: the fingerprint of the content checked, so a later change shows)
// review/features/release.json    { "<feature>|<Level>|<paper>": { extra: 5, released: { by, name, on } } }
// review/features/for-ca.json     { "<Level>|p<P>c<N>|<pack>|<id>": { r: "keep"|"change"|"other", note, by, name, on, when } }
//                                   (rulings on the sheets' points the AI marked for a CMA)
//
// To add a feature: one entry in tools/features-config.mjs, its data folder (tools/import-features.mjs),
// and its renderer in CLIENT_JS below.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hash } from "./lib.mjs";
import { CYCLE } from "./portal-v2.mjs";
import { SAMPLE_JS } from "./portal-v2-videos.mjs";
import { FEATURES } from "./features-config.mjs";
import { sheetCategories } from "./sheet-categories.mjs";

export { FEATURES };
const LVDIR = { Foundation: "foundation", Intermediate: "intermediate", Final: "final" };

export const featureFiles = (root) => ({
  dir: join(root, "review", "features"),
  chapters: join(root, "review", "features", "chapters.json"),
  checks: join(root, "review", "features", "checks.json"),
  release: join(root, "review", "features", "release.json"),
  forca: join(root, "review", "features", "for-ca.json"),
});
const readJson = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : d);

// Each feature's modules: the content (null = not made yet), the AI cross-check log, the fingerprint.
const memo = new Map();
export function featureData(root) {
  if (memo.has(root)) return memo.get(root);
  const f = featureFiles(root);
  const C = readJson(f.chapters, { chapters: [] });
  const out = { imported: C.imported || "", feats: {} };
  for (const F of FEATURES) {
    const items = [];
    for (const c of C.chapters) {
      if ((F.skip || []).includes(`${c.lv}|${c.pa}`)) continue;
      const lv = LVDIR[c.lv];
      const data = readJson(join(f.dir, F.id, lv, `${c.key}.json`), null);
      const log = readJson(join(f.dir, F.id, "resolutions", lv, `${c.key}.json`), null);
      const it = { id: `${F.id}|${c.lv}|${c.key}`, lv: c.lv, pa: c.pa, su: c.su, se: c.se || "", cn: c.cn, ic: c.ic || c.cn, ch: c.ch, key: c.key, made: !!data };
      if (data) it.h = hash(data);
      // Formulas, Sections, Glossary & Explanations (22 Dec 2026): each line's tab, worked out here so the
      // sheet itself (and so its fingerprint) is never changed. it.cc: the counts for the tabs.
      let cats = null;
      if (F.id === "sheets" && data) { cats = sheetCategories(root, c.lv, c.key, data); it.cc = cats.n; }
      if (log) {
        const pts = log.items || [];
        it.ai = { n: pts.length, acc: pts.filter((x) => x.decision === "accepted").length, part: pts.filter((x) => x.decision === "partly").length, rej: pts.filter((x) => x.decision === "rejected").length, ca: pts.filter((x) => x.for_ca).length };
      }
      if (F.id === "marks" && data) it.t = data.type || "";
      if (F.id === "past" && data) it.q = (data.past || []).length;
      items.push({ it, data, log, cats: cats && cats.lines });
    }
    out.feats[F.id] = items;
  }
  memo.set(root, out);
  return out;
}

// The sample, the same code as the videos' (tools/portal-v2-videos.mjs), with a module as the item
// and Needs change in place of Not good. The seed has the feature in it, so each feature draws its own.
const STATE_JS = `${SAMPLE_JS}
function FPAPERS(V){var P=[],m={};V.forEach(function(v){var k=v.lv+"|"+v.pa;if(!m[k]){m[k]={key:k,lv:v.lv,pa:v.pa,su:v.su,vs:[],all:[]};P.push(m[k])}m[k].all.push(v);if(v.made)m[k].vs.push(v)});return P}
function FSTATE(f,p,C,R){var key=f+"|"+p.key,rel=R[key]||{},full=p.vs.length===p.all.length&&p.vs.length>0,s=full?VSAMPLE(p.vs,key,rel.extra):[],done=s.filter(function(v){return C[v.id]}).length,sbad=s.filter(function(v){return C[v.id]&&C[v.id].d==="change"}).length,bad=p.vs.filter(function(v){return C[v.id]&&C[v.id].d==="change"}).length;
return{s:s,done:done,sbad:sbad,bad:bad,rel:rel,key:key,st:rel.released?"released":!full?"notready":done<s.length?"wait":sbad?"problem":"ready"}}
function FCST(v,C){var c=C[v.id];if(!v.made)return"none";if(c)return c.d==="good"?"ca":"chg";return v.ai?"ai":"nc"}`;
const S = new Function(`${STATE_JS}; return { FPAPERS, FSTATE };`)();

// Counts for the top bar, per feature: papers waiting for their sample check, papers ready.
export function featureSummary(root) {
  const f = featureFiles(root);
  const D = featureData(root), C = readJson(f.checks, {}), R = readJson(f.release, {}), FC = readJson(f.forca, {});
  const out = {};
  for (const F of FEATURES) {
    const o = { wait: 0, ready: 0 };
    for (const p of S.FPAPERS(D.feats[F.id].map((x) => x.it))) { const st = S.FSTATE(F.id, p, C, R).st; if (st === "ready" || st === "released") o.ready++; else if (st !== "notready") o.wait++; }
    if (F.forCa) o.forca = D.feats[F.id].reduce((n, x) => n + (x.log?.items || []).filter((p) => p.for_ca && !FC[`${x.it.lv}|${x.it.key}|${p.k}`]).length, 0);
    out[F.id] = o;
  }
  return out;
}

export function buildFeatures({ DIST, page, root }) {
  const D = featureData(root);
  mkdirSync(join(DIST, "features"), { recursive: true });
  for (const F of FEATURES) {
    const rows = D.feats[F.id];
    mkdirSync(join(DIST, "features", F.id), { recursive: true });
    // The index (one short row per module) and one file per module, loaded when it is opened.
    writeFileSync(join(DIST, "features", `${F.id}.json`), JSON.stringify({ imported: D.imported, items: rows.map((x) => x.it) }), "utf8");
    for (const { it, data, log, cats } of rows) if (data) writeFileSync(join(DIST, "features", F.id, `${LVDIR[it.lv]}-${it.key}.json`), JSON.stringify(cats ? { data, log, cats } : { data, log }), "utf8");
    if (F.forCa) {
      const list = [];
      for (const { it, log } of rows) for (const p of log?.items || []) if (p.for_ca) list.push({ k: `${it.lv}|${it.key}|${p.k}`, lv: it.lv, pa: it.pa, su: it.su, se: it.se, cn: it.cn, ic: it.ic, ch: it.ch, key: it.key, id: p.id, pack: p.pack, kind: p.kind, decision: p.decision, was: p.was, reason: p.reason, change: p.change, gpt: p.gpt || null });
      writeFileSync(join(DIST, "features", `${F.id}-forca.json`), JSON.stringify(list), "utf8");
    }
    writeFileSync(join(DIST, `features-${F.id}.html`), page({ title: F.title, body: body(F), active: F.title }), "utf8");
  }
}

export const FEATURE_CSS = `
.fsheet h3.fu{margin:22px 0 6px;font-size:1.02rem;color:var(--ink)}.fsheet table.ft td:first-child{width:28%;font-weight:600}.fsheet table.ft td:nth-child(2){width:38%}
.fbox{border-radius:10px;padding:8px 12px;margin:8px 0;font-size:.9rem}.fbox.ex{background:var(--soft)}.fbox.slip{background:var(--warnbg)}.fbox.ca{background:var(--goodbg)}.fbox b.fl{display:block;font-size:.72rem;text-transform:uppercase;letter-spacing:.04em;color:var(--ink3)}
.fchk{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:0 0 16px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;position:sticky;top:58px;z-index:5}
.fchk .vbtns{margin-top:0;flex:1 1 420px}.fchk .vbtns input{flex:1 1 260px}
.fq{background:var(--card);border:1px solid var(--line);border-left:4px solid var(--blue2);border-radius:10px;padding:12px 16px;margin:0 0 14px;white-space:pre-wrap;line-height:1.6}
.fpt{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 16px;margin:0 0 10px}.fpt .fph{font-weight:700;color:var(--ink);margin-bottom:6px}.fpt .fpm{float:right;font-size:.78rem;font-weight:700;color:var(--good);background:var(--goodbg);border-radius:99px;padding:1px 9px}
.fpt .fg{display:grid;grid-template-columns:repeat(2,1fr);gap:8px 14px;font-size:.88rem}.fpt .fg div b{display:block;font-size:.7rem;text-transform:uppercase;letter-spacing:.04em;color:var(--ink3)}.fpt .fg .bad{color:var(--bad)}
.fsol{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 16px;margin:0 0 10px}.fsol h4{margin:4px 0 4px;color:var(--blue)}.fsol div.ln{font-family:ui-monospace,Consolas,monospace;font-size:.86rem;white-space:pre-wrap}
.fans{background:var(--goodbg);border-radius:10px;padding:10px 14px;font-weight:600;margin:10px 0}
.fhl{display:flex;gap:14px;align-items:center;background:var(--warnbg);border-radius:12px;padding:10px 16px;margin:0 0 14px}.fhl b{font-size:1.5rem;color:var(--warn);white-space:nowrap}
.fpts td{font-size:.86rem}.fpts td.k{white-space:nowrap}.fpts tr.forca td:first-child{box-shadow:inset 4px 0 0 var(--warn)}
.stc.acc{background:var(--goodbg);color:var(--good)}.stc.part{background:var(--warnbg);color:var(--warn)}.stc.rej{background:#eef1f3;color:var(--ink2)}.stc.chg{background:var(--badbg);color:var(--bad)}
.fcar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:6px}.fcar button{font:inherit;font-size:.8rem;border:1px solid var(--blue2);background:var(--card);color:var(--blue);border-radius:99px;padding:2px 10px;cursor:pointer}.fcar input{font:inherit;font-size:.8rem;border:1px solid var(--line);border-radius:99px;padding:2px 10px;flex:1 1 220px}
.fcard{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 16px;margin:0 0 10px;font-size:.9rem}.fcard .fg2{display:grid;grid-template-columns:1fr 1fr;gap:10px 16px;margin-top:6px}.fcard .fg2 b{display:block;font-size:.7rem;text-transform:uppercase;letter-spacing:.04em;color:var(--ink3)}
.ftabs{display:flex;gap:6px;margin:0 0 14px}.ftabs a{border:1px solid var(--line);border-radius:99px;padding:5px 14px;text-decoration:none;background:var(--card);font-size:.9rem}.ftabs a.on{background:var(--blue);border-color:var(--blue);color:#fff}.ftabs a.on .small{color:#fff}
table.ql td.fz{color:var(--ink3)}
/* Open the sheet at one line (22 Dec 2026): the line a For CMA card points to is highlighted. */
.fsheet tr.fhit td{background:#fff3b0}.fsheet .fbox.fhit,.fsheet h3.fhit{outline:3px solid #f0c419;outline-offset:2px}.fjump{background:#fff3b0;border-radius:10px;padding:8px 12px;margin:0 0 12px;font-size:.9rem}
.fsheet .fptag{display:inline-block;margin-left:6px;font-size:.72rem;font-weight:700;color:#6b4f00;background:#f0c419;border-radius:99px;padding:1px 9px;white-space:nowrap;vertical-align:middle}
/* Units open and close (22 Dec 2026): a unit shows its name only until its arrow is clicked. */
.fsheet .fun>h3.fu{cursor:pointer;user-select:none}.fsheet .fun>h3.fu::before{content:"▸";display:inline-block;width:1.2em;font-size:1.25em;line-height:1;color:var(--blue)}.fsheet .fun.open>h3.fu::before{content:"▾"}.fsheet .fun:not(.open)>.fub{display:none}
.fsheet table.ft thead th{font-size:.72rem;text-transform:uppercase;letter-spacing:.04em;color:var(--ink3);text-align:left}
.fchs{position:relative;display:inline-block;margin:0 0 0 12px;vertical-align:middle;font-size:.9rem;font-weight:400}.fchs summary{list-style:none;cursor:pointer;border:1px solid var(--line);background:var(--card);border-radius:8px;padding:5px 12px}.fchs summary::-webkit-details-marker{display:none}.fchs summary::after{content:" ▾"}
.fchs .fchl{position:absolute;z-index:20;left:0;top:calc(100% + 4px);background:var(--card);border:1px solid var(--line);border-radius:10px;box-shadow:0 6px 20px rgba(0,0,0,.12);padding:6px 10px;max-height:60vh;overflow:auto;min-width:320px}.fchs label{display:flex;gap:8px;align-items:flex-start;padding:4px 0;color:var(--ink);cursor:pointer}.fchs label.all{border-bottom:1px solid var(--line);font-weight:600}
/* The sheet's tabs (22 Dec 2026): All, Formulas, Sections, Glossary & Explanations; a tab with nothing in it is greyed. */
.ftabs.fcat{flex-wrap:wrap;margin:4px 0 14px}.ftabs.fcat a.off{opacity:.45;cursor:default}
.ffull{margin:0 0 26px}.ffull>h2{display:flex;flex-wrap:wrap;gap:10px;align-items:center;font-size:1.1rem;border-top:1px solid var(--line);padding-top:16px}
@media(max-width:900px){.fpt .fg,.fcard .fg2{grid-template-columns:1fr}.fchk{position:static}}
/* Phone (20 Dec 2026): a wide table scrolls inside its own box, so the page itself never slides sideways. */
@media(max-width:700px){.fpage table.ql{display:block;overflow-x:auto;max-width:100%}
/* The module list and ChatGPT's points become one card per row, so the Check button and our decision are always in view. */
.fpage table.fchl,.fpage table.fpts{overflow:visible}.fpage table.fchl thead,.fpage table.fpts thead{display:none}.fpage table.fchl tbody,.fpage table.fchl tr,.fpage table.fchl td,.fpage table.fpts tbody,.fpage table.fpts tr,.fpage table.fpts td{display:block;width:auto;max-width:none}
.fpage table.fchl tr,.fpage table.fpts tr{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:0 0 10px;padding:8px 12px}.fpage table.fchl td,.fpage table.fpts td{border:0;padding:3px 0}.fpage table.fchl td:empty{display:none}
.fpage table.fpts td:nth-child(2)::before{content:"ChatGPT said";display:block;font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ink3)}.fpage table.fpts td:nth-child(3)::before{content:"Our decision";display:block;font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ink3);margin-top:6px}.fpage table.fpts tr.forca td:first-child{box-shadow:none}.fpage table.fpts tr.forca{border-left:4px solid var(--warn)}
.fpage table.fpq{overflow:visible}.fpage table.fpq thead{display:none}.fpage table.fpq tbody,.fpage table.fpq tr{display:block}.fpage table.fpq tr{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:0 0 10px;padding:8px 12px}.fpage table.fpq td{border:0;padding:2px 0}.fpage table.fpq td:nth-child(-n+3){display:inline-block;margin-right:10px;font-weight:600}.fpage table.fpq td:nth-child(3)::after{content:" marks"}.fpage table.fpq td:nth-child(n+4){display:block}.fpage table.fpq td:nth-child(5)::before{content:"Units";display:block;font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ink3);margin-top:4px}}
`;

// ---- The page (one per feature, same script) ------------------------------------------------------
const STEPS = {
  sheets: ["We made", "Claude wrote each module's sheet from the ICMAI material", "AI check", "ChatGPT cross-checked every sheet; Claude Code decided each point against the PDF"],
  marks: ["We made", "One practice question per module, in ICMAI's style, with the points that earn the marks", "AI check", "Numericals: every figure recomputed by script when written"],
  past: ["We made", "Every question of ICMAI's last five sittings, mapped to the current module", "AI check", "Each sitting's marks add up to the printed total of the paper"],
};
const LEAD = {
  sheets: "The formula and section sheet of every module, as students will see it on the website, with ChatGPT's cross-check points and what we decided on each.",
  marks: "\"How to get these marks\": for each module, one practice question in ICMAI's descriptive style, the points that earn the marks, what students usually write instead and why that earns nothing. Numerical modules have the full step-by-step solution.",
  past: "For each module, the questions ICMAI asked in its last five sittings, with marks, the sittings' links and one pattern worth knowing.",
};
const body = (F) => {
  const st = STEPS[F.id];
  return `<h1>${F.title}</h1>
<p class="lead">${LEAD[F.id]} Not every module needs a check: a reviewer checks a <b>random sample</b> of each paper. When the sample is good, the paper is ready for the website.</p>
<div class="vsteps"><div><b>1. ${st[0]}</b>${st[1]}</div><div><b>2. ${st[2]}</b>${st[3]}</div><div><b>3. Random sample</b>10% of each paper's modules, at least 5</div><div><b>4. Sample good</b>The paper is ready. A module marked Needs change stays out until it is fixed</div></div>
<div class="fpage"><div class="tools" id="vf"></div><div id="vo" class="small muted">Loading…</div></div>
<script>var F=${JSON.stringify(F)},CYC=${JSON.stringify(CYCLE)};
${STATE_JS}
${CLIENT_JS}</script>`;
};

const CLIENT_JS = String.raw`
var e=function(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})};
// Our own content may carry simple markup (<b>, <i>, <sub>, <sup>, <br>): escape, then let only those back.
var RICH=function(s){return e(s).replace(/&lt;(\/?)(b|i|em|strong|sub|sup)&gt;/g,"<$1$2>").replace(/&lt;br\s*\/?&gt;/g,"<br>")};
var STW={notready:["none","Not ready yet"],wait:["wait","Sample to check"],problem:["bad","Sample found a change: the Academic Lead decides"],ready:["rev","Sample good: ready for the website"],released:["rev","Released by the Academic Lead"]};
var CST={none:["none","Not ready yet"],nc:["none","Not checked"],ai:["gpt","AI checked"],ca:["ca","CMA checked"],chg:["chg","Needs change"]};
var DEC={accepted:["acc","Accepted"],partly:["part","Partly accepted"],rejected:["rej","Rejected"]};
var RUL={keep:"Keep the "+F.noun+" as is",change:"Change as ChatGPT says",other:"Other"};
var P=new URLSearchParams(location.search),f={level:P.get("level")||"",paper:P.get("paper")||"",ch:P.get("ch")||"",view:P.get("view")||"",line:P.get("line")||"",cat:P.get("cat")||"",pg:1,fr:"open",q:""},D,A,CH={},FCL=null;
// The sheet's tabs (22 Dec 2026): All, then each line's category. f.cat "" is All, the sheet as it always was.
var CATS=[["","All"],["formula","Formulas"],["section","Sections"],["glossary","Glossary & Explanations"]];if(!CATS.some(function(c){return c[0]===f.cat})||f.line)f.cat="";
function catBar(n){n=n||{};var all=(n.formula||0)+(n.section||0)+(n.glossary||0);return'<div class="ftabs fcat" role="tablist">'+CATS.map(function(c){var k=c[0],m=k?(n[k]||0):all;return'<a href="'+url({level:f.level,paper:f.paper,ch:f.ch,view:f.view,cat:k})+'" data-cat="'+k+'" role="tab" aria-selected="'+(f.cat===k)+'" class="'+(f.cat===k?"on":"")+(k&&!m&&f.cat!==k?" off":"")+'">'+c[1]+' <span class="small">'+m+'</span></a>'}).join("")+'</div>'}
function post(url,body){return fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||("Not saved ("+r.status+")"));return j})})}
function url(o){var q=new URLSearchParams();["level","paper","ch","view","line"].forEach(function(k){var v=o[k]!==undefined?o[k]:"";if(v)q.set(k,v)});var c=o.cat!==undefined?o.cat:(o.line?"":f.cat);if(F.id==="sheets"&&o.paper&&c)q.set("cat",c);var s=q.toString();return location.pathname.split("/").pop()+(s?"?"+s:"")}
// The tab stays chosen while moving from module to module; a link to one line of the sheet opens All.
function go(o){f.level=o.level||f.level;f.paper=o.paper||"";f.ch=o.ch||"";f.view=o.view||"";f.line=o.line||"";f.cat=o.cat!==undefined?o.cat:(f.paper&&!f.line?f.cat:"");f.pg=1;history.pushState(null,"",url(f));draw();scrollTo(0,0)}
window.addEventListener("popstate",function(){var P=new URLSearchParams(location.search);f.level=P.get("level")||"";f.paper=P.get("paper")||"";f.ch=P.get("ch")||"";f.view=P.get("view")||"";f.line=P.get("line")||"";f.cat=P.get("cat")||"";draw()});
Promise.all([fetch("features/"+F.id+".json").then(function(r){return r.json()}),fetch("/api/features").then(function(r){return r.ok?r.json():{checks:{},release:{},forca:{},can:false,lead:false}}).catch(function(){return{checks:{},release:{},forca:{},can:false,lead:false}})]).then(function(x){D=x[0];A=x[1];draw()});
function chn(v){return(v.se?v.se.split(":")[0]+" · ":"")+"Module "+v.ic+": "+v.ch}
function plabel(p){return p.lv+" · Paper "+p.pa+" · "+p.su}
function who(c){return'<span class="small muted">'+e(c.name)+" · "+e(c.on)+'</span>'}
function chip(k,M){var w=M[k];return'<span class="stc '+w[0]+'">'+w[1]+'</span>'}
function draw(){var papers=FPAPERS(D.items),C=A.checks,R=A.release;
var lv=[];papers.forEach(function(p){if(lv.indexOf(p.lv)<0)lv.push(p.lv)});
var tabs=F.forCa?'<div class="ftabs"><a href="'+url({level:f.level})+'" data-go="list"'+(f.view==="forca"?"":' class="on"')+'>Modules</a><a href="'+url({level:f.level,view:"forca"})+'" data-go="forca"'+(f.view==="forca"?' class="on"':"")+'>For CMA list <span class="small">'+forcaCount().open+' to rule</span></a></div>':"";
document.getElementById("vf").innerHTML='<select data-k="level"><option value="">All levels</option>'+lv.map(function(l){return'<option'+(f.level===l?" selected":"")+'>'+e(l)+'</option>'}).join("")+'</select>'+(f.paper||f.ch?'<a class="gbtn" href="'+url({level:f.level})+'" data-go="list">← All papers</a>':"")+(f.ch?'<a class="gbtn" href="'+url({level:f.level,paper:f.paper})+'" data-go="paper">← This paper</a>':"")+'<span class="small muted">Copied in '+e(D.imported)+'</span>';
var o=document.getElementById("vo");
if(f.view==="forca"&&F.forCa){o.innerHTML=tabs+'<div id="fca">Loading…</div>';return drawForca()}
if(f.view==="full"&&F.id==="sheets"&&f.paper)return drawFull(papers,tabs);
if(f.ch)return drawChapter(papers);
if(!f.paper){var rows=papers.filter(function(p){return !f.level||p.lv===f.level}).map(function(p){var s=FSTATE(F.id,p,C,R),w=STW[s.st],n={none:0,nc:0,ai:0,ca:0,chg:0};p.all.forEach(function(v){n[FCST(v,C)]++});
var cell=function(k){return'<td class="n'+(n[k]?"":" fz")+'">'+n[k]+'</td>'};
return'<tr><td>'+e(p.lv)+'</td><td><b>Paper '+p.pa+'</b> · '+e(p.su)+'</td><td class="n">'+p.all.length+'</td>'+cell("none")+cell("nc")+cell("ai")+cell("ca")+cell("chg")+'<td class="n">'+(s.st==="notready"?"—":s.done+' of '+s.s.length)+'</td><td><span class="stc '+w[0]+'">'+w[1]+'</span></td><td><a class="gbtn" href="'+url({level:p.lv,paper:p.key})+'" data-paper="'+e(p.key)+'">'+(s.st==="wait"&&A.can?"Check the sample":"Open")+'</a></td>'+(F.id==="sheets"?'<td>'+(p.vs.length?'<a class="gbtn" href="'+url({level:p.lv,paper:p.key,view:"full"})+'" data-full="'+e(p.key)+'">Open full sheet</a>':'<span class="small muted">Not ready yet</span>')+'</td>':"")+'</tr>'}).join("");
o.innerHTML=tabs+'<table class="ql"><thead><tr><th>Level</th><th>Paper</th><th class="n">Modules</th><th class="n">Not ready yet</th><th class="n">Not checked</th><th class="n">AI checked</th><th class="n">CMA checked</th><th class="n">Needs change</th><th class="n">Sample checked</th><th>State</th><th></th>'+(F.id==="sheets"?'<th>Open full sheet</th>':"")+'</tr></thead><tbody>'+rows+'</tbody></table>';return}
var p=papers.filter(function(x){return x.key===f.paper})[0];if(!p){o.textContent="No such paper.";return}
var s=FSTATE(F.id,p,C,R),w=STW[s.st],inS={};s.s.forEach(function(v,i){inS[v.id]=i+1});
var html=tabs+'<h2>'+e(plabel(p))+' <span class="stc '+w[0]+'">'+w[1]+'</span></h2><p class="small">'+p.all.length+' modules, '+p.vs.length+' made. '+(s.st==="notready"?"The random sample is drawn when every module of the paper is made; modules can be checked before that.":'The random sample is '+s.s.length+' of them'+(s.rel.extra?" (the usual "+(s.s.length-s.rel.extra)+", and "+s.rel.extra+" more the Academic Lead asked for)":"")+'; '+s.done+' checked so far.')+(s.rel.released?" Released by "+e(s.rel.released.name)+" on "+e(s.rel.released.on)+".":"")+(s.bad?" "+s.bad+" module"+(s.bad===1?"":"s")+" marked Needs change stay out until fixed.":"")+'</p>';
if(A.lead)html+='<div class="tools">'+(s.st==="problem"?'<span class="small"><b>The sample found '+s.sbad+' to change.</b> Choose:</span><button type="button" class="gbtn" data-pact="more">🎲 Check 5 more at random</button><button type="button" class="gbtn" data-pact="release">Release the rest</button>':"")+(s.rel.released?'<button type="button" class="gbtn" data-pact="unrelease">Undo the release</button>':"")+'</div>';
var row=function(v){var c=C[v.id],k=FCST(v,C);return'<tr><td>'+(inS[v.id]?'<b style="color:var(--warn)">🎲 '+inS[v.id]+'</b>':"")+'</td><td>'+e(chn(v))+'</td><td class="small">'+info(v)+'</td><td>'+chip(k,CST)+(c&&c.h&&v.h&&c.h!==v.h?' <span class="stc wait" title="The content changed after this check">Updated since</span>':"")+(c?'<div>'+who(c)+'</div>'+(c.note?'<div class="vhist">'+e(c.note)+'</div>':""):"")+'</td><td>'+(v.made?'<a class="gbtn" href="'+url({level:v.lv,paper:p.key,ch:v.key})+'" data-ch="'+e(v.key)+'">'+(!c&&A.can?"Check":"Open")+'</a>':'<span class="small muted">Not ready yet</span>')+'</td></tr>'};
var head='<table class="ql fchl"><thead><tr><th></th><th>Module</th><th>What is there</th><th>Status</th><th></th></tr></thead><tbody>';
if(s.s.length)html+='<h3>🎲 The random sample: check these '+s.s.length+'</h3>'+head+s.s.map(row).join("")+'</tbody></table>';
var rest=p.all.filter(function(v){return !inS[v.id]});
if(rest.length)html+='<h3>'+(s.s.length?"The other modules of this paper":"The modules of this paper")+'</h3>'+(s.s.length?'<p class="small muted">No check needed. Open a module to look, or to check one more if something seems wrong.</p>':"")+head+rest.map(row).join("")+'</tbody></table>';
o.innerHTML=html}
function info(v){if(!v.made)return"—";var t=[];if(F.id==="marks")t.push(v.t==="numerical"?"Numerical":"Theory");if(F.id==="past")t.push(v.q?v.q+" question"+(v.q===1?"":"s"):"Not asked in the last five sittings");if(v.ai)t.push("ChatGPT: "+v.ai.n+" point"+(v.ai.n===1?"":"s")+" ("+v.ai.acc+" accepted, "+v.ai.part+" partly, "+v.ai.rej+" rejected)"+(v.ai.ca?", "+v.ai.ca+" for a CMA":""));return e(t.join(" · "))}
// ---- One module ----
function drawChapter(papers){var o=document.getElementById("vo"),p=papers.filter(function(x){return x.key===f.paper})[0],v=p&&p.all.filter(function(x){return x.key===f.ch})[0];
if(!v){o.textContent="No such module.";return}
var i=p.all.indexOf(v),pv=p.all[i-1],nx=p.all[i+1];
var nav='<div class="crvnav">'+(pv?'<a href="'+url({level:v.lv,paper:p.key,ch:pv.key})+'" data-ch="'+e(pv.key)+'">← '+e(chn(pv))+'</a>':"")+'<span class="gap"></span>'+(nx?'<a href="'+url({level:v.lv,paper:p.key,ch:nx.key})+'" data-ch="'+e(nx.key)+'">'+e(chn(nx))+' →</a>':"")+'</div>';
var head='<h2>'+e(plabel(p))+'</h2><h3 style="font-size:1.15rem;color:var(--ink)">'+e(chn(v))+'</h3>';
if(!v.made){o.innerHTML=head+nav+'<p class="lead">Not ready yet. This module\'s '+e(F.title.toLowerCase())+' has not been made or copied in.</p>';return}
var k=v.lv+"|"+v.key,show=function(x){o.innerHTML=head+checkBar(v)+nav+'<div id="fbody">'+(F.id==="sheets"?rSheet(x,v):F.id==="marks"?rMarks(x,v):rPast(x,v))+'</div>'+nav;if(F.id==="sheets"&&f.line)jumpTo(x)};
if(CH[k])return show(CH[k]);o.innerHTML=head+'<p class="small muted">Loading the module…</p>';
fetch("features/"+F.id+"/"+v.lv.toLowerCase()+"-"+v.key+".json").then(function(r){if(!r.ok)throw new Error("Not found");return r.json()}).then(function(x){CH[k]=x;if(f.ch===v.key)show(x)},function(){o.innerHTML=head+'<p class="lead">This module could not be loaded.</p>'})}
function checkBar(v){var c=A.checks[v.id],mine=c&&(c.by===A.me||A.lead);
return'<div class="fchk">'+chip(FCST(v,A.checks),CST)+(c?' '+who(c)+(c.h&&v.h&&c.h!==v.h?' <span class="stc wait">The content changed after this check: check it again</span>':"")+(c.note?'<span class="vhist">'+e(c.note)+'</span>':"")+(mine?'<span class="vbtns"><button type="button" data-fundo="'+e(v.id)+'">Undo</button></span>':""):"")
+((!c||(c.h&&v.h&&c.h!==v.h))&&A.can?'<div class="vbtns"><button type="button" class="ok" data-fid="'+e(v.id)+'" data-d="good">Good</button><button type="button" class="no" data-fid="'+e(v.id)+'" data-d="change">Needs change</button><input placeholder="Note: what needs to change (needed for Needs change)" data-fnote="'+e(v.id)+'"></div>':(!c&&!A.can?'<span class="small muted">Waiting for a reviewer</span>':""))+'</div>'}
// ---- Renderers ----
function rSheet(x,v){return catBar(v.cc)+rSheetOnly(x)+rLog(x,v)}
// With a tab other than All: only that tab's lines, in units that open by themselves; line codes (R3, T2, P5)
// stay as on the whole sheet. Worked examples go with Formulas; Common slips and Points for a CMA are on All only.
function rSheetOnly(x){var d=x.data,cat=f.cat,C=x.cats||{},keep=function(code){return !cat||C[code]===cat},shown=0,h='<div class="fsheet">';
var unit=function(head,ln,body){shown++;return'<div class="fun'+(cat?" open":"")+'"><h3 class="fu"'+(ln?' data-ln="'+ln+'"':"")+' role="button" tabindex="0" aria-expanded="'+(cat?"true":"false")+'">'+head+'</h3><div class="fub">'+body+'</div></div>'};
(d.units||[]).forEach(function(u){var rows=(u.rows||[]).map(function(r,i){return{r:r,i:i}}).filter(function(o){return keep("U"+u.no+"-R"+(o.i+1))}),ex=u.example&&(!cat||cat==="formula"),sl=u.slip&&!cat,b="";
if(cat&&!rows.length&&!ex)return;
if(rows.length)b+='<table class="ql ft">'+'<thead><tr><th>Term</th><th>Formula or explanation</th><th>Note</th></tr></thead>'+'<tbody>'+rows.map(function(o){var r=o.r,i=o.i;return'<tr data-ln="U'+e(u.no)+'-R'+(i+1)+'"><td><span class="small muted">R'+(i+1)+'</span> '+RICH(r.k)+'</td><td>'+RICH(r.f)+'</td><td class="small">'+RICH(r.n)+'</td></tr>'}).join("")+'</tbody></table>';
if(ex)b+='<div class="fbox ex" data-ln="U'+e(u.no)+'-EX"><b class="fl">Worked example</b>'+RICH(u.example)+'</div>';if(sl)b+='<div class="fbox slip" data-ln="U'+e(u.no)+'-SLIP"><b class="fl">Common slip</b>'+RICH(u.slip)+'</div>';
h+=unit('Unit '+e(u.no)+': '+e(u.name)+(u.type?' <span class="tag soft">'+e(u.type)+'</span>':""),"U"+e(u.no),b)});
var terms=(d.terms||[]).map(function(t,i){return{t:t,i:i}}).filter(function(o){return keep("T"+(o.i+1))});
if(terms.length)h+=unit("Key terms","",'<table class="ql ft"><thead><tr><th>Term</th><th colspan="2">Meaning</th></tr></thead><tbody>'+terms.map(function(o){var t=o.t,i=o.i;return'<tr data-ln="T'+(i+1)+'"><td><span class="small muted">T'+(i+1)+'</span> '+RICH(t.t)+'</td><td colspan="2">'+RICH(t.d)+'</td></tr>'}).join("")+'</tbody></table>');
var pairs=(d.pairs||[]).map(function(t,i){return{t:t,i:i}}).filter(function(o){return keep("P"+(o.i+1))});
if(pairs.length)h+=unit("Pairs","",'<table class="ql ft"><thead><tr><th>Item</th><th colspan="2">Goes with</th></tr></thead><tbody>'+pairs.map(function(o){var t=o.t,i=o.i;return'<tr data-ln="P'+(i+1)+'"><td><span class="small muted">P'+(i+1)+'</span> '+RICH(t.a)+'</td><td colspan="2">'+RICH(t.b)+'</td></tr>'}).join("")+'</tbody></table>');
if(cat&&!shown)h+='<p class="small muted">No '+e(CATS.filter(function(c){return c[0]===cat})[0][1].toLowerCase())+' in this module.</p>';
if(!cat&&(d.ca_points||[]).length)h+='<div class="fbox ca"><b class="fl">Points for a CMA (on the sheet)</b><ul>'+d.ca_points.map(function(t){return'<li>'+RICH(t)+'</li>'}).join("")+'</ul></div>';
if((d.sources||[]).length)h+='<p class="small muted">Written from: '+d.sources.map(e).join(", ")+(d.edition?" ("+e(d.edition)+" edition)":"")+'</p>';
h+='</div>';return h}
// Open the sheet at one line (22 Dec 2026). ChatGPT's code (U5-R7) is the line's place when ChatGPT checked it;
// lines added since move the numbers, so the line is found by its name first, by its place only if the name changed.
function plain(s){return String(s==null?"":s).replace(/<[^>]+>/g,"").replace(/\s+/g," ").trim().toLowerCase()}
function findLine(d,id,was){var nm=plain(String(was||"").split(" :: ")[0]),hit="",how="name";
if(nm&&!/-(SLIP|EX)$/.test(id)){(d.units||[]).forEach(function(u){(u.rows||[]).forEach(function(r,i){if(!hit&&plain(r.k)===nm)hit="U"+u.no+"-R"+(i+1)})});(d.terms||[]).forEach(function(t,i){if(!hit&&plain(t.t)===nm)hit="T"+(i+1)});(d.pairs||[]).forEach(function(t,i){if(!hit&&plain(t.a)===nm)hit="P"+(i+1)})}
if(hit)return{ln:hit,how:how};
var m=/^U(.+)-(R(\d+)|SLIP|EX)$/.exec(id),u=m&&(d.units||[]).filter(function(u){return String(u.no)===m[1]})[0];
if(u&&m[3]&&(u.rows||[])[m[3]-1])return{ln:id,how:"place"};
if(u&&((m[2]==="SLIP"&&u.slip)||(m[2]==="EX"&&u.example)))return{ln:id,how:"box"};
if(u)return{ln:"U"+u.no,how:"unit"};
if(/^[TP]\d+$/.test(id))return{ln:id,how:"place"};
return{ln:"",how:"none"}}
function openUnit(h,on){var s=h&&h.parentNode;if(!s||!s.classList.contains("fun"))return;s.classList.toggle("open",on);h.setAttribute("aria-expanded",on?"true":"false")}
function jumpTo(x){var b=document.getElementById("fbody");if(!b)return;var p=((x.log&&x.log.items)||[]).filter(function(q){return q.id===f.line})[0],r=findLine(x.data,f.line,p&&p.was),el=r.ln?b.querySelector('[data-ln="'+r.ln.replace(/"/g,"")+'"]'):null;
var whole='<a href="'+url({level:f.level,paper:f.paper,ch:f.ch})+'">Show the whole sheet without the highlight</a>',msg;
if(!el)msg="ChatGPT's point "+e(f.line)+" is not about one line of the sheet, so the sheet opens at the top. Its details are in ChatGPT's points below the sheet.";
else{var at=r.ln.replace(/^U(.+)-R(\d+)$/,"Unit $1, line R$2").replace(/^U(.+)-SLIP$/,"Unit $1, Common slip").replace(/^U(.+)-EX$/,"Unit $1, Worked example").replace(/^U([^-\s]+)$/,"Unit $1").replace(/^T(\d+)$/,"Key terms, T$1").replace(/^P(\d+)$/,"Pairs, P$1");
msg="ChatGPT's point <b>"+e(f.line)+"</b>"+(p&&p.was&&r.how==="name"?" ("+e(String(p.was).split(" :: ")[0])+")":"")+" is <b>"+e(at)+"</b>, highlighted below."+(r.how==="name"&&r.ln!==f.line?" The number changed because lines were added after ChatGPT's check.":"")+(r.how==="place"?" Found by its number: the line was renamed after ChatGPT's check, so read the lines around it too.":"")+(r.how==="unit"?" The exact line could not be found, so its unit is shown.":"");
el.classList.add("fhit");var sec=el.closest(".fun");if(sec)openUnit(sec.querySelector("h3.fu"),true);
// A tag on the highlighted line itself (23 Dec 2026), with ChatGPT's code for it, so a changed number is explained where the reviewer looks.
(el.tagName==="TR"?el.cells[0]:el).insertAdjacentHTML("beforeend",' <span class="fptag" title="The line ChatGPT\'s point is about">ChatGPT\'s '+e(f.line)+(r.ln!==f.line?" (now "+e(r.ln)+")":"")+'</span>')}
b.insertAdjacentHTML("afterbegin",'<div class="fjump">'+msg+' '+whole+'</div>');
if(el)setTimeout(function(){el.scrollIntoView({block:"center"})},0)}
// The full sheet of a paper (22 Dec 2026): every module's sheet on one page, without ChatGPT's points.
function drawFull(papers,tabs){var o=document.getElementById("vo"),p=papers.filter(function(x){return x.key===f.paper})[0];if(!p){o.textContent="No such paper.";return}
var sel=(f.chs||[]).filter(function(k){return p.all.some(function(v){return v.key===k})}),pick='<details class="fchs"><summary>'+(!sel.length?"All modules":sel.length===1?e(chn(p.all.filter(function(v){return v.key===sel[0]})[0])):sel.length+" modules")+'</summary><div class="fchl"><label class="all"><input type="checkbox" data-chall'+(sel.length?"":" checked")+'> All modules</label>'+p.all.map(function(v){return'<label><input type="checkbox" data-chk="'+e(v.key)+'"'+(sel.indexOf(v.key)>=0?" checked":"")+'> '+e(chn(v))+'</label>'}).join("")+'</div></details>';
var tot={formula:0,section:0,glossary:0};p.vs.forEach(function(v){for(var k in tot)tot[k]+=(v.cc&&v.cc[k])||0});
var zero=function(v){return f.cat&&!(v.cc&&v.cc[f.cat])},nz=p.all.filter(zero).length;
o.innerHTML=tabs+'<h2>'+e(plabel(p))+': full sheet'+pick+'</h2><p class="small">The sheet of every module of this paper, one after another. To check a module or see the ChatGPT points, open that module.</p>'+catBar(tot)+(f.cat&&nz?'<p class="small muted">'+nz+' module'+(nz===1?" has":"s have")+' none, so '+(nz===1?"it is":"they are")+' left out here.</p>':"")+p.all.map(function(v,i){return'<div class="ffull" data-chk="'+e(v.key)+'"'+(zero(v)?' data-zero="1"':"")+(zero(v)||(sel.length&&sel.indexOf(v.key)<0)?" hidden":"")+'><h2>'+e(chn(v))+(v.made?' <a class="gbtn" href="'+url({level:v.lv,paper:p.key,ch:v.key})+'" data-ch="'+e(v.key)+'">Open this module</a>':"")+'</h2><div data-fullch="'+i+'">'+(v.made?'<p class="small muted">Loading…</p>':'<p class="small muted">Not ready yet.</p>')+'</div></div>'}).join("");
p.all.forEach(function(v,i){if(!v.made)return;var k=v.lv+"|"+v.key,put=function(x){var el=document.querySelector('[data-fullch="'+i+'"]');if(el&&f.view==="full"&&f.paper===p.key)el.innerHTML=x?rSheetOnly(x):'<p class="small muted">This module could not be loaded.</p>'};
if(CH[k])return put(CH[k]);fetch("features/"+F.id+"/"+v.lv.toLowerCase()+"-"+v.key+".json").then(function(r){if(!r.ok)throw new Error("Not found");return r.json()}).then(function(x){CH[k]=x;put(x)},function(){put(null)})})}
// ChatGPT's points and our decisions, for every feature that has a cross-check log.
function rLog(x,v){var h="",L=(x.log&&x.log.items)||[];
h+='<h2>ChatGPT\'s points and our decisions <span class="small muted">'+L.length+' point'+(L.length===1?"":"s")+'</span></h2>';
if(!L.length)return h+'<p class="small muted">'+(x.log?"ChatGPT checked this module and raised no points.":"No cross-check log for this module.")+'</p>';
h+='<p class="small">ChatGPT cross-checked the '+e(F.noun)+'; Claude Code decided each point against '+(F.id==="past"?"the ICMAI papers and the module PDF":"the module PDF")+'. Points marked for a CMA (orange edge) take a ruling here or on the For CMA list.</p>';
h+='<table class="ql fpts"><thead><tr><th>Where</th><th>ChatGPT said</th><th>Our decision (Claude Code)</th></tr></thead><tbody>'+L.map(function(p){var key=v.lv+"|"+v.key+"|"+p.k;return'<tr class="'+(p.for_ca?"forca":"")+'"><td class="k"><b>'+e(p.id)+'</b><br><span class="small">'+e(p.kind)+'</span>'+(p.for_ca?'<br><span class="stc wait">For a CMA</span>':"")+'</td><td>'+(p.gpt?e(p.gpt.wrong)+'<div class="small" style="margin-top:4px"><b>Should be:</b> '+e(p.gpt.should)+'</div>'+(p.gpt.sure?'<div class="small muted">How sure: '+e(p.gpt.sure)+'</div>':""):'<span class="small muted">'+(p.id==="OWN"?"Not from ChatGPT: an error Claude Code found itself":"—")+'</span>')+'</td><td>'+(DEC[p.decision]?chip(p.decision,DEC):e(p.decision))+' <span class="small">'+e(p.reason)+'</span>'+(p.change?'<div class="small" style="margin-top:4px"><b>Change:</b> '+e(p.change)+'</div>':"")+(p.was?'<details><summary>Was</summary><div class="small">'+RICH(p.was)+'</div></details>':"")+(p.for_ca?ruling(key):"")+'</td></tr>'}).join("")+'</tbody></table>';return h}
function rMarks(x,v){var w=x.data.write||{},num=x.data.type==="numerical",h='<p class="small">'+(num?"Numerical":"Theory")+' · '+e(w.marks)+' marks · '+(w.points||[]).length+' points</p><h3>The question</h3><div class="fq">'+e(w.q)+'</div><h3>What earns the marks</h3>';
(w.points||[]).forEach(function(p,i){h+='<div class="fpt">'+(p.m!=null?'<span class="fpm">'+e(p.m)+' mark'+(p.m==1?"":"s")+'</span>':'<span class="fpm">1 mark</span>')+'<div class="fph">'+(i+1)+'. '+e(p.p)+'</div><div class="fg"><div><b>Students often write</b><span class="bad">'+e(p.wrote)+'</span></div><div><b>Why it earns nothing</b>'+e(p.why)+'</div><div><b>Write instead</b>'+e(p.fix)+'</div><div><b>Habit to build</b>'+e(p.habit)+'</div></div></div>'});
if(num){var sm=(w.points||[]).reduce(function(a,p){return a+(Number(p.m)||0)},0);if(sm!==Number(w.marks))h+='<p class="stc bad">The points add up to '+sm+' marks, the question says '+e(w.marks)+'</p>'}
if((w.solution||[]).length){h+='<h3>Solution</h3>'+w.solution.map(function(s){return'<div class="fsol"><h4>'+e(s.h)+'</h4>'+(s.lines||[]).map(function(l){return'<div class="ln">'+e(l)+'</div>'}).join("")+'</div>'}).join("")}
if(w.answer)h+='<div class="fans">Answer: '+e(w.answer)+'</div>';return h+rLog(x,v)}
function rPast(x,v){var d=x.data,P=d.past||[],U=d.units||{},h="";
if(d.highlight)h+='<div class="fhl"><b>'+e(d.highlight.big)+'</b><span>'+e(d.highlight.text)+'</span></div>';
var by={};P.forEach(function(r){by[r.s]=(by[r.s]||0)+(Number(r.m)||0)});var ns=(d.sittings||[]).length,tot=0;Object.keys(by).forEach(function(k){tot+=by[k]});
h+='<p class="small">'+(d.kind?"Kind of module: "+e(d.kind)+" · ":"")+P.length+' question'+(P.length===1?"":"s")+' in '+ns+' sitting'+(ns===1?"":"s")+(ns?' · on average '+(Math.round(tot/ns*10)/10)+' marks a paper, '+e(d.paperFormat):"")+'</p>';
h+='<h3>Sittings</h3><table class="ql"><thead><tr><th>Sitting</th><th class="n">Marks from this module</th><th>Full link</th></tr></thead><tbody>'+(d.sittings||[]).map(function(s){return'<tr><td>'+e(s.label)+'</td><td class="n">'+(by[s.label]||0)+'</td><td class="small"><a href="'+e(s.url)+'" target="_blank" rel="noopener">'+e(s.url)+'</a></td></tr>'}).join("")+'</tbody></table>';
h+='<h3>The questions</h3>'+(P.length?'<table class="ql fpq"><thead><tr><th>Sitting</th><th>Q</th><th class="n">Marks</th><th>What was asked</th><th>Units</th></tr></thead><tbody>'+P.map(function(r){return'<tr><td>'+e(r.s)+'</td><td>'+e(r.q)+'</td><td class="n">'+e(r.m)+'</td><td>'+e(r.t)+'</td><td class="small">'+(r.u||[]).map(function(n){return e(n)+(U[n]?": "+e(U[n]):"")}).join("<br>")+'</td></tr>'}).join("")+'</tbody></table>':'<p class="small muted">ICMAI asked nothing from this module in these sittings.</p>');
return h+rLog(x,v)}
// ---- For CMA list (every feature with forCa) ----
function forcaCount(){var n=0,r=0;if(FCL)FCL.forEach(function(x){if(A.forca[x.k])r++;else n++});else{n=D.items.reduce(function(a,v){return a+(v.ai?v.ai.ca:0)},0);Object.keys(A.forca||{}).forEach(function(){r++});n=Math.max(0,n-r)}return{open:n,ruled:r}}
function ruling(key){var r=A.forca[key],mine=r&&(r.by===A.me||A.lead);
if(r)return'<div class="fcar"><span class="stc '+(r.r==="keep"?"rev":r.r==="change"?"wait":"gpt")+'">'+e(RUL[r.r])+'</span>'+who(r)+(r.note?'<span class="vhist">'+e(r.note)+'</span>':"")+(mine?'<button type="button" data-cundo="'+e(key)+'">Undo</button>':"")+'</div>';
if(!A.can)return'<div class="fcar"><span class="small muted">To rule</span></div>';
return'<div class="fcar"><button type="button" data-ck="'+e(key)+'" data-r="keep">'+e(RUL.keep)+'</button><button type="button" data-ck="'+e(key)+'" data-r="change">Change as ChatGPT says</button><button type="button" data-ck="'+e(key)+'" data-r="other">Other</button><input placeholder="Note (needed for Other)" data-cnote="'+e(key)+'"></div>'}
function drawForca(){if(!FCL){fetch("features/"+F.id+"-forca.json").then(function(r){return r.json()}).then(function(x){FCL=x;drawForca()});return}
var L=FCL.filter(function(x){return(!f.level||x.lv===f.level)&&(!f.paper||x.lv+"|"+x.pa===f.paper)&&(f.fr==="all"||(f.fr==="open")===!A.forca[x.k])&&(!f.q||(x.id+" "+x.ch+" "+x.reason+" "+x.change+" "+(x.gpt?x.gpt.wrong+" "+x.gpt.should:"")).toLowerCase().indexOf(f.q.toLowerCase())>=0)});
var all=FCL.filter(function(x){return !f.level||x.lv===f.level}),ruled=all.filter(function(x){return A.forca[x.k]}).length,by={keep:0,change:0,other:0};all.forEach(function(x){var r=A.forca[x.k];if(r)by[r.r]++});
var papers=[];FCL.forEach(function(x){var k=x.lv+"|"+x.pa;if((!f.level||x.lv===f.level)&&papers.indexOf(k)<0)papers.push(k)});
var h='<p class="small">The points that the AI marked for a CMA: ChatGPT said WRONG or OUTDATED and Claude Code did not fully accept it, or the ICMAI material itself was unclear. Rule each one. <b>'+ruled+' ruled</b> ('+by.keep+' keep, '+by.change+' change, '+by.other+' other) · <b>'+(all.length-ruled)+' to rule</b>'+(f.level?" in "+e(f.level):"")+'.</p>'
+'<div class="tools"><select data-fk="paper"><option value="">All papers</option>'+papers.map(function(k){var x=FCL.filter(function(y){return y.lv+"|"+y.pa===k})[0];return'<option value="'+e(k)+'"'+(f.paper===k?" selected":"")+'>'+e(x.lv+" · Paper "+x.pa+" · "+x.su)+'</option>'}).join("")+'</select><select data-fk="fr"><option value="open"'+(f.fr==="open"?" selected":"")+'>To rule</option><option value="done"'+(f.fr==="done"?" selected":"")+'>Ruled</option><option value="all"'+(f.fr==="all"?" selected":"")+'>All</option></select><input data-fk="q" placeholder="Search" value="'+e(f.q)+'"><span class="small muted">'+L.length+' point'+(L.length===1?"":"s")+'</span></div>';
var show=L.slice(0,f.pg*50);
h+=show.map(function(x){return'<div class="fcard"><div><b>'+e(x.lv+" · Paper "+x.pa+" · "+chn(x))+'</b> · <a href="'+url({level:x.lv,paper:x.lv+"|"+x.pa,ch:x.key,line:F.id==="sheets"?x.id:""})+'">open the '+e(F.noun)+'</a> · <b>'+e(x.id)+'</b> <span class="small">'+e(x.kind)+'</span> '+(DEC[x.decision]?chip(x.decision,DEC):"")+'</div><div class="fg2"><div><b>ChatGPT said</b>'+(x.gpt?e(x.gpt.wrong)+'<div class="small" style="margin-top:4px"><b style="display:inline">Should be:</b> '+e(x.gpt.should)+'</div>':'<span class="muted">—</span>')+'</div><div><b>Our decision (Claude Code)</b>'+e(x.reason)+(x.change?'<div class="small" style="margin-top:4px"><b style="display:inline">Change:</b> '+e(x.change)+'</div>':"")+'</div></div>'+(x.was?'<details><summary>The sheet\'s line before</summary><div class="small">'+RICH(x.was)+'</div></details>':"")+ruling(x.k)+'</div>'}).join("");
if(L.length>show.length)h+='<button type="button" class="gbtn" data-more="1">Show 50 more</button>';
if(!L.length)h+='<p class="small muted">Nothing here.</p>';
document.getElementById("fca").innerHTML=h;
var t=document.querySelector(".ftabs a:last-child .small");if(t)t.textContent=forcaCount().open+" to rule"}
// ---- Events ----
document.addEventListener("keydown",function(ev){var uh=ev.target.closest&&ev.target.closest(".fun>h3.fu");if(uh&&(ev.key==="Enter"||ev.key===" ")){ev.preventDefault();openUnit(uh,!uh.parentNode.classList.contains("open"))}});
// The module picker on the full sheet: only the ticked modules are shown (none ticked: all).
document.addEventListener("change",function(ev){var t=ev.target;if(!t.closest||!t.closest("details.fchs"))return;var box=t.closest("details.fchs"),cs=[].slice.call(box.querySelectorAll("input[data-chk]"));
if(t.dataset.chall!==undefined)cs.forEach(function(c){c.checked=false});else box.querySelector("input[data-chall]").checked=!cs.some(function(c){return c.checked});
var on=cs.filter(function(c){return c.checked}).map(function(c){return c.dataset.chk});f.chs=on;
document.querySelectorAll(".ffull[data-chk]").forEach(function(sec){sec.hidden=(on.length>0&&on.indexOf(sec.dataset.chk)<0)||sec.dataset.zero==="1"});
box.querySelector("summary").textContent=!on.length?"All modules":on.length===1?cs.filter(function(c){return c.checked})[0].parentNode.textContent.trim():on.length+" modules"});
document.getElementById("vf").addEventListener("change",function(ev){var k=ev.target.dataset.k;if(!k)return;f[k]=ev.target.value;f.paper="";f.ch="";history.pushState(null,"",url(f));draw()});
document.addEventListener("change",function(ev){var k=ev.target.dataset.fk;if(!k)return;f[k]=ev.target.value;f.pg=1;drawForca()});
document.addEventListener("input",function(ev){if(ev.target.dataset.fk!=="q")return;f.q=ev.target.value;f.pg=1;clearTimeout(window.__fq);window.__fq=setTimeout(function(){drawForca();var i=document.querySelector('[data-fk="q"]');if(i){i.focus();i.setSelectionRange(i.value.length,i.value.length)}},300)});
document.addEventListener("click",function(ev){var uh=ev.target.closest(".fun>h3.fu");if(uh){openUnit(uh,!uh.parentNode.classList.contains("open"));return}
var dd=document.querySelector("details.fchs[open]");if(dd&&!dd.contains(ev.target))dd.open=false;
if(ev.metaKey||ev.ctrlKey)return;
var ct=ev.target.closest("a[data-cat]");if(ct){ev.preventDefault();if(ct.classList.contains("off"))return;f.cat=ct.dataset.cat;history.pushState(null,"",url(f));draw();return}var a=ev.target.closest("a[data-go],a[data-paper],a[data-ch],a[data-full]");
if(a){ev.preventDefault();if(a.dataset.full)go({level:f.level,paper:a.dataset.full,view:"full"});else if(a.dataset.go==="list")go({level:f.level});else if(a.dataset.go==="forca")go({level:f.level,view:"forca"});else if(a.dataset.go==="paper")go({level:f.level,paper:f.paper});else if(a.dataset.paper)go({level:f.level,paper:a.dataset.paper});else go({level:f.level,paper:f.paper,ch:a.dataset.ch});return}
var m=ev.target.closest("[data-more]");if(m){f.pg++;drawForca();return}
var b=ev.target.closest("[data-fid],[data-fundo],[data-pact],[data-ck],[data-cundo]");if(!b)return;var req;
if(b.dataset.pact)req=post("/api/feature-paper",{f:F.id,paper:f.paper,act:b.dataset.pact}).then(function(j){A.release=j.release;draw()});
else if(b.dataset.fid||b.dataset.fundo){var id=b.dataset.fid||b.dataset.fundo,note=b.dataset.fid?((document.querySelector('[data-fnote="'+id+'"]')||{}).value||"").trim():"";if(b.dataset.d==="change"&&!note){alert("Say in the note what needs to change.");return}
req=post("/api/feature-check",{id:id,d:b.dataset.fundo?"":b.dataset.d,note:note}).then(function(j){A.checks=j.checks;draw()})}
else{var k=b.dataset.ck||b.dataset.cundo,n=b.dataset.ck?((document.querySelector('[data-cnote="'+k.replace(/"/g,'\\"')+'"]')||{}).value||"").trim():"";if(b.dataset.r==="other"&&!n){alert("Say in the note what should happen.");return}
req=post("/api/feature-forca",{k:k,r:b.dataset.cundo?"":b.dataset.r,note:n}).then(function(j){A.forca=j.forca;f.view==="forca"?drawForca():draw()})}
b.disabled=true;req.catch(function(err){b.disabled=false;alert(err.message)})});
`;
