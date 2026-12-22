// Videos in the new portal (owner, 14 Dec 2026).
//
// CMA: the lecture videos are picked by us (CMA Portal data/videos, copied in by
// tools/import-ca-videos.mjs) and Meenal's manual check has already begun; her state is each
// video's starting status. No agent for CMA (Pranay's agent is for CMA and CS).
//
// Not every video is checked. The subject specialist checks a RANDOM SAMPLE of each paper. If the
// sample is good, all the paper's videos go to "Ready for student portal upload" and are uploaded
// to the website with a prompt; "accepted" on every video is not needed. A video marked Not good
// stays out until it is replaced. If the sample finds a problem, the Academic Lead decides: check
// more at random, or release the rest.
//
// review/videos/ca.json        the videos (imported)
// review/videos/checks.json    { videoId: { d: "good"|"bad", note, by, name, on, when } }
// review/videos/release.json   { "Intermediate|3": { extra: 5, released: { by, name, on } } }

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CYCLE } from "./portal-v2.mjs";

const readJson = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : d);
// The preview runs this code against main's data, which has no video list until the switch: it then
// uses the list that came with the code.
const OWN_LIST = join(dirname(fileURLToPath(import.meta.url)), "..", "review", "videos", "ca.json");
export const videoFiles = (root) => ({ list: existsSync(join(root, "review", "videos", "ca.json")) ? join(root, "review", "videos", "ca.json") : OWN_LIST, checks: join(root, "review", "videos", "checks.json"), release: join(root, "review", "videos", "release.json") });

// The sample: a fixed random order per paper (the same for everyone, every time), spread across
// the paper's modules; 10% of the paper's videos, at least 5, plus any extra the lead asked for.
// The same code runs in the browser (videos.html) and here (the menu counts).
export const SAMPLE_JS = `function VHASH(s){var h=1779033703^s.length;for(var i=0;i<s.length;i++){h=Math.imul(h^s.charCodeAt(i),3432918353);h=h<<13|h>>>19}return function(){h=Math.imul(h^h>>>16,2246822507);h=Math.imul(h^h>>>13,3266489909);return((h^=h>>>16)>>>0)/4294967296}}
function VCK(v){return(v.se||"")+"#"+v.cn}
function VCHN(v){return(v.se?v.se+" · ":"")+"Module "+v.cn+": "+v.ch}
function VSAMPLE(vs,key,extra){var r=VHASH(${JSON.stringify(CYCLE)}+"|"+key),a=vs.slice();for(var i=a.length-1;i>0;i--){var j=Math.floor(r()*(i+1)),t=a[i];a[i]=a[j];a[j]=t}
var by={},order=[];a.forEach(function(v){var c=VCK(v);if(!by[c]){by[c]=[];order.push(c)}by[c].push(v)});var out=[];for(var k=0;out.length<a.length;k++)order.forEach(function(c){if(by[c][k])out.push(by[c][k])});
return out.slice(0,Math.min(a.length,Math.max(5,Math.ceil(a.length*0.1))+(extra||0)))}
function VSTATE(vs,key,C,R){var rel=R[key]||{},s=VSAMPLE(vs,key,rel.extra),done=s.filter(function(v){return C[v.id]}).length,sbad=s.filter(function(v){return C[v.id]&&C[v.id].d==="bad"}).length,bad=vs.filter(function(v){return C[v.id]&&C[v.id].d==="bad"}).length;
return{s:s,done:done,sbad:sbad,bad:bad,rel:rel,st:rel.released?"released":done<s.length?"wait":sbad?"problem":"ready"}}
function VPAPERS(V){var P=[],m={};V.forEach(function(v){var k=v.lv+"|"+v.pa;if(!m[k]){m[k]={key:k,lv:v.lv,pa:v.pa,su:v.su,vs:[]};P.push(m[k])}m[k].vs.push(v)});return P}`;
const S = new Function(`${SAMPLE_JS}; return { VSTATE, VPAPERS };`)();

// Counts for the top bar: papers waiting for their sample check, papers ready for upload.
export function videoSummary(root) {
  const f = videoFiles(root);
  const V = readJson(f.list, { videos: [] }).videos, C = readJson(f.checks, {}), R = readJson(f.release, {});
  const out = { wait: 0, ready: 0, videos: V.length };
  for (const p of S.VPAPERS(V)) { const st = S.VSTATE(p.vs, p.key, C, R).st; if (st === "ready" || st === "released") out.ready++; else out.wait++; }
  return out;
}

export function buildVideos({ DIST, page, root }) {
  const f = videoFiles(root);
  const d = readJson(f.list, { videos: [], removed: [] });
  writeFileSync(join(DIST, "videos.json"), JSON.stringify({ imported: d.imported, videos: d.videos }), "utf8");
  writeFileSync(join(DIST, "videos.html"), page({ title: "Videos to review", body: VIDEOS_BODY, active: "Videos" }), "utf8");
  writeFileSync(join(DIST, "ready.html"), page({ title: "Ready for student portal upload", body: READY_BODY, active: "Ready for upload" }), "utf8");
}

export const VIDEO_CSS = `
.vsteps{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:0 0 16px}.vsteps div{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:9px 12px;font-size:.86rem;color:var(--ink2)}.vsteps b{display:block;color:var(--ink)}
.vcard{display:grid;grid-template-columns:200px 1fr 300px;gap:14px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px;margin:0 0 10px}
.vcard img{width:200px;border-radius:8px;display:block}.vcard .vt{font-weight:600;color:var(--ink)}.vcard .vm{font-size:.84rem;color:var(--ink2)}.vcard a.vl{font-size:.8rem;word-break:break-all}
.vcard .vside{font-size:.85rem;border-left:1px solid var(--line);padding-left:12px}
.vbtns{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.vbtns input{flex:1 1 100%;font:inherit;font-size:.84rem;border:1px solid var(--line);border-radius:8px;padding:4px 10px}
.vbtns button{font:inherit;font-size:.84rem;border-radius:99px;padding:4px 12px;cursor:pointer;border:1px solid var(--line);background:var(--card);color:var(--ink)}
table.ql a.gbtn{white-space:nowrap}
.vbtns button.ok{border-color:var(--good);color:var(--good)}.vbtns button.no{border-color:var(--bad);color:var(--bad)}
.stc.bad{background:var(--badbg);color:var(--bad)}.stc.wait{background:var(--warnbg);color:var(--warn)}
.vhist{background:#f4f7f9;border-radius:8px;padding:5px 9px;margin-top:6px;font-size:.8rem;color:var(--ink2)}
details.vch{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:0 0 8px;padding:6px 12px}details.vch>summary{cursor:pointer;font-weight:600;color:var(--ink)}details.vch[open]{padding-bottom:10px}
@media(max-width:900px){.vsteps{grid-template-columns:1fr 1fr}.vcard{grid-template-columns:1fr}.vcard .vside{border-left:0;padding-left:0}}
`;

const COMMON_JS = `${SAMPLE_JS}
var e=function(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})};
var STW={wait:["wait","Sample to check"],problem:["bad","Sample found a problem: the Academic Lead decides"],ready:["rev","Sample good: ready for upload"],released:["rev","Released by the Academic Lead"]};
function LOAD(){return Promise.all([fetch("videos.json").then(function(r){return r.json()}),fetch("/api/videos").then(function(r){return r.ok?r.json():{checks:{},release:{},can:false,lead:false}}).catch(function(){return{checks:{},release:{},can:false,lead:false}})])}
function PLABEL(p){return p.lv+" · Paper "+p.pa+" · "+p.su}`;

const VIDEOS_BODY = `<h1>Videos to review</h1>
<p class="lead">The lecture videos we picked for every module. Not every video needs a check: the subject specialist checks a <b>random sample</b> of each paper. When the sample is good, all the paper's videos go to <a href="ready.html">Ready for student portal upload</a>, and they are uploaded to the website with a prompt.</p>
<div class="vsteps"><div><b>1. We picked</b>The videos for each module, by our video criteria</div><div><b>2. The first checks</b>Already begun; shown on each video as its starting status</div><div><b>3. Random sample</b>10% of each paper, at least 5 videos, spread over its modules</div><div><b>4. Sample good</b>The whole paper moves to Ready for upload. A video marked Not good stays out until replaced</div></div>
<div class="tools" id="vf"></div><div id="vo" class="small muted">Loading the videos…</div>
<script>${COMMON_JS}
(function(){var P=new URLSearchParams(location.search),f={level:P.get("level")||"",paper:P.get("paper")||""},D,A;
LOAD().then(function(x){D=x[0];A=x[1];draw()});
function post(url,body){return fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||("Not saved ("+r.status+")"));return j})})}
function meenal(v){var m=v.mr;if(m&&m.s==="accepted")return'<span class="stc rev">✓ Accepted by '+e(m.by)+'</span>';if(m&&m.s==="with_reviewer")return'<span class="stc held">With '+e(m.by)+(m.on?" since "+e(m.on):"")+'</span>';if(v.st==="approved")return'<span class="stc rev">Approved earlier</span>';return'<span class="stc none">Not sent to a reviewer</span>'}
function card(v,inSample,n){var c=A.checks[v.id];
var mine=c&&(c.by===A.me||A.lead);
return'<div class="vcard" id="v-'+e(v.id)+'"><a href="'+e(v.url)+'" target="_blank" rel="noopener"><img alt="" loading="lazy" src="https://i.ytimg.com/vi/'+e(v.id)+'/mqdefault.jpg"></a>'
+'<div>'+(n?'<div class="small" style="color:var(--warn);font-weight:700">🎲 Sample video '+n+'</div>':"")+'<div class="vt">'+e(v.t)+'</div><div class="vm">'+e(v.te)+(v.chn&&v.chn!==v.te?" · "+e(v.chn):"")+' · '+e(v.d)+' · uploaded '+e(v.up)+(v.k?" · "+e(v.k):"")+'</div><div class="vm">'+e(VCHN(v))+'</div><a class="vl" href="'+e(v.url)+'" target="_blank" rel="noopener">'+e(v.url)+'</a>'
+(v.was?'<div class="vhist">Replaces a video '+e(v.was.by)+' turned down'+(v.was.round?" in round "+v.was.round:"")+(v.was.on?" ("+e(v.was.on)+")":"")+(v.was.note?': "'+e(v.was.note)+'"':"")+'</div>':"")+'</div>'
+'<div class="vside"><div>'+meenal(v)+'</div>'
+(c?'<div style="margin-top:8px"><span class="stc '+(c.d==="good"?"rev":"bad")+'">'+(c.d==="good"?"✓ Good":"✗ Not good")+'</span> <span class="small muted">'+e(c.name)+" · "+e(c.on)+'</span>'+(c.note?'<div class="vhist">'+e(c.note)+'</div>':"")+(mine?'<div class="vbtns"><button type="button" data-vundo="'+e(v.id)+'">Undo</button></div>':"")+'</div>'
:A.can?'<div class="vbtns"><button type="button" class="ok" data-vid="'+e(v.id)+'" data-d="good">Good</button><button type="button" class="no" data-vid="'+e(v.id)+'" data-d="bad">Not good</button><input placeholder="Note, or a better video\\'s link (optional)" data-vnote="'+e(v.id)+'"></div>':(inSample?'<div class="small muted" style="margin-top:8px">Waiting for the subject specialist</div>':""))
+'</div></div>'}
function draw(){var V=D.videos,papers=VPAPERS(V),C=A.checks,R=A.release;
var lv=[];papers.forEach(function(p){if(lv.indexOf(p.lv)<0)lv.push(p.lv)});
document.getElementById("vf").innerHTML='<select data-k="level"><option value="">All levels</option>'+lv.map(function(l){return'<option'+(f.level===l?" selected":"")+'>'+e(l)+'</option>'}).join("")+'</select>'+(f.paper?'<a class="gbtn" href="videos.html'+(f.level?"?level="+encodeURIComponent(f.level):"")+'">← All papers</a>':"")+'<a class="gbtn" href="ready.html">Open Ready for student portal upload</a><span class="small muted">Video list copied in '+e(D.imported)+'</span>';
if(!f.paper){var rows=papers.filter(function(p){return !f.level||p.lv===f.level}).map(function(p){var s=VSTATE(p.vs,p.key,C,R),ch={},ma=0,mw=0;p.vs.forEach(function(v){ch[VCK(v)]=1;if(v.mr&&v.mr.s==="accepted")ma++;else if(v.mr&&v.mr.s==="with_reviewer")mw++});var w=STW[s.st];
return'<tr><td>'+e(p.lv)+'</td><td><b>Paper '+p.pa+'</b> · '+e(p.su)+'</td><td class="n">'+Object.keys(ch).length+'</td><td class="n">'+p.vs.length+'</td><td class="small">'+(ma?ma+" accepted":"")+(ma&&mw?", ":"")+(mw?mw+" with her":"")+(ma||mw?"":"—")+'</td><td class="n">'+s.done+' of '+s.s.length+(s.sbad?' <span class="stc bad">'+s.sbad+' not good</span>':"")+'</td><td><span class="stc '+w[0]+'">'+w[1]+'</span></td><td><a class="gbtn" href="videos.html?paper='+encodeURIComponent(p.key)+'">'+(s.st==="wait"&&A.can?"Check the sample":"Open")+'</a></td></tr>'}).join("");
document.getElementById("vo").innerHTML='<table class="ql"><thead><tr><th>Level</th><th>Paper</th><th class="n">Modules</th><th class="n">Videos</th><th>First check</th><th class="n">Sample checked</th><th>State</th><th></th></tr></thead><tbody>'+rows+'</tbody></table>';return}
var p=papers.filter(function(x){return x.key===f.paper})[0];if(!p){document.getElementById("vo").textContent="No such paper.";return}
var s=VSTATE(p.vs,p.key,C,R),w=STW[s.st],inS={};s.s.forEach(function(v){inS[v.id]=1});
var html='<h2>'+e(PLABEL(p))+' <span class="stc '+w[0]+'">'+w[1]+'</span></h2><p class="small">'+p.vs.length+' videos. The random sample is '+s.s.length+' of them'+(s.rel.extra?" (the usual "+(s.s.length-s.rel.extra)+", and "+s.rel.extra+" more the Academic Lead asked for)":"")+'; '+s.done+' checked so far.'+(s.rel.released?" Released by "+e(s.rel.released.name)+" on "+e(s.rel.released.on)+".":"")+'</p>';
if(A.lead)html+='<div class="tools">'+(s.st==="problem"?'<span class="small"><b>The sample found '+s.sbad+' not good.</b> Choose:</span><button type="button" class="gbtn" data-pact="more">🎲 Check 5 more at random</button><button type="button" class="gbtn" data-pact="release">Release the rest for upload</button>':"")+(s.rel.released?'<button type="button" class="gbtn" data-pact="unrelease">Undo the release</button>':"")+'</div>';
html+='<h3>🎲 The random sample: check these '+s.s.length+'</h3>'+s.s.map(function(v,i){return card(v,true,i+1)}).join("");
var by={},ord=[];p.vs.forEach(function(v){var k=VCK(v);if(!by[k]){by[k]=[];ord.push(k)}if(!inS[v.id])by[k].push(v)});
html+='<h3>The other videos of this paper</h3><p class="small muted">No check needed. Open a module to look, or to check one more if something seems wrong.</p>'+ord.filter(function(k){return by[k].length}).map(function(k){var vs=by[k];var bad=vs.filter(function(v){return C[v.id]&&C[v.id].d==="bad"}).length;return'<details class="vch"><summary>'+e(VCHN(vs[0]))+' <span class="small muted">· '+vs.length+' video'+(vs.length===1?"":"s")+'</span>'+(bad?' <span class="stc bad">'+bad+' not good</span>':"")+'</summary>'+vs.map(function(v){return card(v,false,0)}).join("")+'</details>'}).join("");
document.getElementById("vo").innerHTML=html}
document.getElementById("vf").addEventListener("change",function(ev){var k=ev.target.dataset.k;if(!k)return;f[k]=ev.target.value;f.paper="";draw()});
document.addEventListener("click",function(ev){var b=ev.target.closest("[data-vid],[data-vundo],[data-pact]");if(!b)return;b.disabled=true;
var req=b.dataset.pact?post("/api/video-paper",{paper:f.paper,act:b.dataset.pact}).then(function(j){A.release=j.release})
:post("/api/video-check",{id:b.dataset.vid||b.dataset.vundo,d:b.dataset.vundo?"":b.dataset.d,note:b.dataset.vid?(document.querySelector('[data-vnote="'+b.dataset.vid+'"]')||{}).value||"":""}).then(function(j){A.checks=j.checks});
req.then(draw,function(err){b.disabled=false;alert(err.message)})});
})();
</script>`;

const READY_BODY = `<h1>Ready for student portal upload</h1>
<p class="lead">Papers whose random sample was good, or that the Academic Lead released. All their videos can go up to the website with the upload prompt, except any marked Not good, which wait for a replacement.</p>
<div class="tools" id="rf"></div><div id="ro" class="small muted">Loading…</div>
<script>${COMMON_JS}
(function(){var D,A,f={level:""};LOAD().then(function(x){D=x[0];A=x[1];draw()});
function ready(){var C=A.checks,R=A.release,out=[];VPAPERS(D.videos).forEach(function(p){if(f.level&&p.lv!==f.level)return;var s=VSTATE(p.vs,p.key,C,R);if(s.st==="ready"||s.st==="released")out.push({p:p,s:s,go:p.vs.filter(function(v){return !(C[v.id]&&C[v.id].d==="bad")}),out:p.vs.filter(function(v){return C[v.id]&&C[v.id].d==="bad"})})});return out}
function dl(name,text,type){var a=document.createElement("a");a.href=URL.createObjectURL(new Blob([text],{type:type}));a.download=name;a.click()}
function draw(){var L=ready(),n=0;L.forEach(function(x){n+=x.go.length});
document.getElementById("rf").innerHTML='<select data-k="level"><option value="">All levels</option>'+["Foundation","Intermediate","Final"].map(function(l){return'<option'+(f.level===l?" selected":"")+'>'+l+'</option>'}).join("")+'</select><span class="small muted">'+L.length+' paper'+(L.length===1?"":"s")+', '+n.toLocaleString("en-IN")+' videos</span>'+(n?'<button type="button" class="gbtn" id="rj">⬇ Download for the upload prompt (JSON)</button><button type="button" class="gbtn" id="rc">⬇ Download the list (CSV)</button>':"")+'<a class="gbtn" href="videos.html">← Videos to review</a>';
document.getElementById("ro").innerHTML=L.length?L.map(function(x){var w=STW[x.s.st];return'<h2>'+e(PLABEL(x.p))+' <span class="stc '+w[0]+'">'+w[1]+'</span></h2><p class="small">'+x.go.length+' videos to upload'+(x.out.length?"; "+x.out.length+" kept out (marked Not good, waiting for a replacement)":"")+'.</p><table class="ql"><thead><tr><th>Module</th><th>Video</th><th>Full YouTube link</th></tr></thead><tbody>'+x.go.map(function(v){return'<tr><td class="small">'+e(VCHN(v))+'</td><td><b>'+e(v.t)+'</b><br><span class="small">'+e(v.te)+' · '+e(v.d)+'</span></td><td class="small"><a href="'+e(v.url)+'" target="_blank" rel="noopener">'+e(v.url)+'</a></td></tr>'}).join("")+'</tbody></table>'}).join(""):'<p class="small muted">No paper yet. A paper comes here by itself when its random sample is checked and good. Go to <a href="videos.html">Videos to review</a>.</p>';
var j=document.getElementById("rj");if(j)j.onclick=function(){var out=[];L.forEach(function(x){x.go.forEach(function(v){out.push({level:v.lv,paper:v.pa,subject:v.su,section:v.se||null,chapter:v.cn,chapter_name:v.ch,video_id:v.id,url:v.url,title:v.t,teacher:v.te,duration:v.d,kind:v.k})})});dl("videos-ready-for-upload.json",JSON.stringify({cycle:${JSON.stringify(CYCLE)},made:new Date().toISOString().slice(0,10),videos:out},null,2),"application/json")};
var c=document.getElementById("rc");if(c)c.onclick=function(){var rows=[["Level","Paper","Subject","Module","Module name","Title","Teacher","Duration","Link"]];L.forEach(function(x){x.go.forEach(function(v){rows.push([v.lv,v.pa,v.su,(v.se?v.se+" · ":"")+v.cn,v.ch,v.t,v.te,v.d,v.url])})});dl("videos-ready-for-upload.csv","\\ufeff"+rows.map(function(r){return r.map(function(v){return'"'+String(v).replace(/"/g,'""')+'"'}).join(",")}).join("\\r\\n"),"text/csv")}}
document.getElementById("rf").addEventListener("change",function(ev){var k=ev.target.dataset.k;if(!k)return;f[k]=ev.target.value;draw()});
})();
</script>`;
