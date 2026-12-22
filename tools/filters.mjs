// The filter row: every filter of a page side by side in one row, each a drop-down, and the
// same Level, Subject and Module drop-downs on every page (owner, 3 Dec 2026: the rows of
// buttons took a quarter of the screen, and each page had its own filters).
//
//   filterBar({ rows, noun, controls })   the row itself
//   lscList(chapters)                     Level / Subject / Module that filter a list on the page
//   lscNav(ch, file, levels)              the same three on a page about one module: they open another module
//   fsel(label, attrs, options), fopt(value, text)   one more drop-down in the row
//
// What a row filters is named by a CSS selector (data-rows). A drop-down with data-f="test" holds
// one test per option, read against each row's data-* attributes:
//   k=v    k!=v    k~v  (v is one of the space-separated words in k)
//   k|v    (v is one of the names in k, separated by |; a row whose k is * has every name)
// Rows that fail get the class "fhide". FILTER_JS (in every page's head) does the rest; pages talk
// to it through window.fbar and the "fbar" event a row sends after every change.

import { esc, LEVELS } from "./lib.mjs";

export const FILTER_CSS = `
.fbar{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:flex-end;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px 12px 10px;margin:10px 0 14px}
.fsel{display:flex;flex-direction:column;gap:2px;flex:1 1 150px;min-width:104px;max-width:300px;margin:0}
.fsel>span,.fcount>span{font-size:.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ink3);white-space:nowrap}
.fsel select,.fsel input{font:inherit;font-size:.85rem;height:32px;padding:4px 8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);width:100%;min-width:0}
.fsel select{cursor:pointer;text-overflow:ellipsis}
.fsel select.on,.fsel input.on{border-color:var(--blue);background:var(--soft);font-weight:600}
.fsel.w-s{flex-basis:112px;max-width:200px}.fsel.w-l{flex-basis:210px;max-width:380px}.fsel.w-x{flex-basis:260px;max-width:none}
.fcount{display:flex;flex-direction:column;gap:2px;flex:0 0 auto;margin-left:auto;text-align:right}
.fcount b{font-size:.85rem;font-weight:600;line-height:32px;white-space:nowrap}
.fclear{flex:0 0 auto;font:inherit;font-size:.8rem;height:32px;padding:0 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--blue);cursor:pointer}
.fclear:hover{border-color:var(--blue)}.fclear:disabled{visibility:hidden}
.fhide{display:none!important}.fnone{margin:14px 0}
@media (min-width:1180px){.fbar{flex-wrap:nowrap}.fsel{min-width:0}}
`;

const attrs = (o) => Object.entries(o || {}).filter(([, v]) => v !== undefined && v !== null && v !== false).map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${esc(v)}"`)).join("");

/** One option. k: a short name for it in a link (?show=rule). label: its text without the count, when the count is kept live. */
export const fopt = (value, text, { selected = false, disabled = false, k, label, l, s } = {}) =>
  `<option value="${esc(value)}"${attrs({ selected, disabled, "data-k": k, "data-label": label, "data-l": l, "data-s": s })}>${esc(text)}</option>`;

/** One drop-down with its label above it. def: the value Reset goes back to. */
export const fsel = (label, selAttrs, options, { cls = "", def = "" } = {}) =>
  `<label class="fsel${cls ? ` ${cls}` : ""}"><span>${esc(label)}</span><select autocomplete="off" data-def="${esc(def)}"${attrs(selAttrs)}>${options}</select></label>`;

/** A search box in the row: rows whose text (data-text, or what they show) lacks the words are hidden. */
export const fsearch = (label, placeholder) =>
  `<label class="fsel w-x"><span>${esc(label)}</span><input type="search" autocomplete="off" data-def="" data-f="search" placeholder="${esc(placeholder)}"></label>`;

/**
 * The row. rows: selector of what it filters. count: selector of what "Showing n of m" counts
 * (default: rows). scope: selector of the block whose [data-fgroup] parts hide when nothing in
 * them is left, and whose [data-fn] numbers follow. navsrc and here: for lscNav. none: the line
 * shown when nothing is left (false for no line).
 */
export function filterBar({ id, rows, count, noun = "", scope, navsrc, here, controls, shown = "", none }) {
  const bar = `<div class="fbar" role="group" aria-label="Filters"${attrs({ id, "data-rows": rows, "data-count": count, "data-noun": noun, "data-scope": scope, "data-navsrc": navsrc, "data-here": here })}>${controls.join("")}`
    + `${rows ? `<span class="fcount"><span>Showing</span><b>${esc(shown) || "&nbsp;"}</b></span>` : ""}<button type="button" class="fclear" disabled title="Back to the usual view of this page">Reset</button></div>`;
  return rows && none !== false ? `${bar}<p class="fnone small muted" hidden>${esc(none || `No ${noun || "rows"} match these filters. Choose another option, or Reset.`)}</p>` : bar;
}

/**
 * Level, Subject and Module for a page that lists many modules: they filter the rows.
 * modules: the ledger modules on the page, in reading order. key: what a row carries in data-fk
 * (or data-chapter) for its module. level: the level shown at first ("" for all).
 */
export function lscList(chapters, { level = "", key = (c) => c.key, levelText = (l) => l, levelCls = "w-s", levels = LEVELS } = {}) {
  const seen = new Set();
  const subs = chapters.filter((c) => !seen.has(`${c.level}|${c.subject}`) && seen.add(`${c.level}|${c.subject}`));
  return [
    fsel("Level", { "data-f": "level" }, fopt("", "All levels", { selected: !level }) + levels.map((l) => fopt(l, levelText(l), { selected: l === level })).join(""), { cls: levelCls, def: level }),
    fsel("Subject", { "data-f": "subject" }, fopt("", "All subjects", { selected: true }) + subs.map((c) => fopt(c.subject, c.subject, { l: c.level })).join("")),
    fsel("Module", { "data-f": "chapter" }, fopt("", "All modules", { selected: true }) + chapters.map((c) => fopt(key(c), (c.section_short ? c.section_short + " · " : "") + c.chapter, { l: c.level, s: c.subject })).join(""), { cls: "w-l" }),
  ];
}

/**
 * Level, Subject and Module on a page about one module: choosing a module opens its page of
 * the same kind. The lists are filled from review/chapters.json (the row's data-navsrc).
 */
export function lscNav(ch, file, levels = LEVELS) {
  return [
    fsel("Level", { "data-f": "level", "data-nav": true }, levels.map((l) => fopt(l, l, { selected: l === ch.level })).join(""), { cls: "w-s", def: ch.level }),
    fsel("Subject", { "data-f": "subject", "data-nav": true }, fopt(ch.subject, ch.subject, { selected: true }), { def: ch.subject }),
    fsel("Module", { "data-f": "chapter", "data-nav": true }, fopt(file, (ch.section_short ? ch.section_short + " · " : "") + ch.chapter, { selected: true }), { cls: "w-l", def: file }),
  ];
}

// In every page's <head>. Rows are set up once the page has loaded; a page's own script uses
// window.fbar inside its own DOMContentLoaded handler, which runs after this one.
export const FILTER_JS = `(function(){
var HID=["fhide","hide","hide-mine"],bars=[];
function all(sel,root){return sel?[].slice.call((root||document).querySelectorAll(sel)):[]}
function vis(el){for(var i=0;i<HID.length;i++)if(el.classList.contains(HID[i]))return false;return true}
function test(d,x){if(!x)return true;var m=/^([a-zA-Z]+)(!=|=|~|\\|)(.*)$/.exec(x);if(!m)return true;var h=d[m[1]]||"",v=m[3];
return m[2]==="="?h===v:m[2]==="!="?h!==v:m[2]==="~"?(" "+h+" ").indexOf(" "+v+" ")>-1:h==="*"||("|"+h+"|").indexOf("|"+v+"|")>-1}
function opt(v,t){var o=document.createElement("option");o.value=v;o.textContent=t;return o}
function pick(sel,v){for(var i=0;i<sel.options.length;i++){var o=sel.options[i];if(o.value===v||(v&&o.getAttribute("data-k")===v)){sel.value=o.value;return true}}return false}
// After any change: which drop-downs are in use, the Reset button, "Showing n of m", and the
// blocks that empty out.
function sync(bar){var changed=false;
all("select,input",bar).forEach(function(c){if(!c.hasAttribute("data-nav"))c.classList.toggle("on",c.value!=="");if(c.value!==(c.getAttribute("data-def")||""))changed=true;
if(c.tagName==="SELECT"){var o=c.options[c.selectedIndex];c.title=o?o.textContent:""}});
var clr=bar.querySelector(".fclear");if(clr)clr.disabled=!changed;
var rsel=bar.getAttribute("data-rows"),csel=bar.getAttribute("data-count")||rsel,n=0,tot=0;
if(csel){all(csel).forEach(function(r){tot++;if(vis(r))n++});var out=bar.querySelector(".fcount b"),noun=bar.getAttribute("data-noun");if(out)out.textContent=n+" of "+tot+(noun?" "+noun:"")}
var scope=bar.getAttribute("data-scope")&&document.querySelector(bar.getAttribute("data-scope"));
if(scope&&rsel)all("[data-fgroup],[data-fblock]",scope).forEach(function(g){var k=0;all(rsel,g).forEach(function(r){if(vis(r))k++});
if(g.hasAttribute("data-fgroup"))g.classList.toggle("fhide",!k);
all("[data-fn],[data-fnone]",g).forEach(function(x){if(x.closest("[data-fgroup],[data-fblock]")!==g)return;if(x.hasAttribute("data-fn")){var t=x.getAttribute("data-fn");x.textContent=t&&+t!==k?k+" of "+t:k}else x.hidden=k>0})});
var none=bar.nextElementSibling;if(none&&none.classList.contains("fnone"))none.hidden=!(tot>0&&n===0)}
function setup(bar){
var lv=bar.querySelector('select[data-f="level"]'),sb=bar.querySelector('select[data-f="subject"]'),cp=bar.querySelector('select[data-f="chapter"]');
var navsrc=bar.getAttribute("data-navsrc"),here=bar.getAttribute("data-here")||"",cat=null;
var tests=all('select[data-f="test"]',bar),search=bar.querySelector('input[data-f="search"]'),subs=[],chs=[],byKey=Object.create(null);
if(!navsrc){if(sb)all("option",sb).forEach(function(o){if(o.value)subs.push({v:o.value,l:o.getAttribute("data-l")})});
if(cp)all("option",cp).forEach(function(o){if(o.value){var c={v:o.value,l:o.getAttribute("data-l"),s:o.getAttribute("data-s"),t:o.textContent};chs.push(c);byKey[c.v]=c}})}
// A list page: the Subject and Module lists follow the level (and subject) chosen.
function fillSubs(){var L=lv?lv.value:"",keep=sb.value,seen={};sb.innerHTML="";sb.appendChild(opt("","All subjects"));
subs.forEach(function(s){if((L&&s.l!==L)||seen[s.v])return;seen[s.v]=1;sb.appendChild(opt(s.v,s.v))});sb.value=seen[keep]?keep:""}
function fillChs(){var L=lv?lv.value:"",S=sb?sb.value:"",keep=cp.value,ok=false,g=null,last=null;cp.innerHTML="";cp.appendChild(opt("","All modules"));
chs.forEach(function(c){if((L&&c.l!==L)||(S&&c.s!==S))return;var box=cp;if(!S){var k=c.l+"|"+c.s;if(k!==last){g=document.createElement("optgroup");g.label=L?c.s:c.l+" \\u00b7 "+c.s;cp.appendChild(g);last=k}box=g}
box.appendChild(opt(c.v,c.t));if(c.v===keep)ok=true});cp.value=ok?keep:""}
// A page about one module: the lists come from chapters.json, and choosing a module opens it.
function navFill(first){var L=lv.value,S=first?sb.getAttribute("data-def"):sb.value,seen={},mine=false,list=[],g=null,last=null;
sb.innerHTML="";sb.appendChild(opt("","All subjects"));cat.forEach(function(r){if(r[0]!==L||seen[r[1]])return;seen[r[1]]=1;sb.appendChild(opt(r[1],r[1]))});sb.value=seen[S]?S:"";S=sb.value;
cat.forEach(function(r){if(r[0]!==L||(S&&r[1]!==S))return;if(r[3]===here)mine=true;list.push(r)});
cp.innerHTML="";if(!mine)cp.appendChild(opt("","Choose a module\\u2026"));
list.forEach(function(r){var box=cp;if(!S){if(r[1]!==last){g=document.createElement("optgroup");g.label=r[1];cp.appendChild(g);last=r[1]}box=g}box.appendChild(opt(r[3],r[2]))});cp.value=mine?here:""}
function match(r){var d=r.dataset,i;
if(!navsrc&&(lv||sb||cp)){var k=d.fk||d.chapter||"",c=byKey[k]||{l:d.level||"",s:d.subject||""};
if(lv&&lv.value&&c.l!==lv.value)return false;if(sb&&sb.value&&c.s!==sb.value)return false;if(cp&&cp.value&&k!==cp.value)return false}
for(i=0;i<tests.length;i++)if(!test(d,tests[i].value))return false;
if(search&&search.value){var q=search.value.toLowerCase();if((d.text||r.textContent).toLowerCase().indexOf(q)<0)return false}
return true}
function run(){all(bar.getAttribute("data-rows")).forEach(function(r){r.classList.toggle("fhide",!match(r))});sync(bar);bar.dispatchEvent(new CustomEvent("fbar"))}
// Set some of the drop-downs by name (level, subject, module, q, or a test drop-down's data-name).
function set(v){
if(!navsrc){if(cp&&v.chapter&&byKey[v.chapter]){v.level=byKey[v.chapter].l;v.subject=byKey[v.chapter].s}
if(lv&&v.level!=null&&!pick(lv,v.level))lv.value="";
if(sb){fillSubs();if(v.subject!=null&&!pick(sb,v.subject))sb.value=""}
if(cp){fillChs();if(v.chapter!=null&&!pick(cp,v.chapter))cp.value=""}}
tests.forEach(function(t){var n=t.getAttribute("data-name");if(n&&v[n]!=null&&!pick(t,v[n]))t.value=""});
if(search&&v.q!=null)search.value=v.q;run()}
function reset(){bar.dispatchEvent(new CustomEvent("fbar-clear"));
all("select,input",bar).forEach(function(c){if(c!==lv&&c!==sb&&c!==cp)c.value=c.getAttribute("data-def")||""});
if(navsrc)home();
else{if(lv)lv.value=lv.getAttribute("data-def")||"";if(sb){fillSubs();sb.value=""}if(cp){fillChs();cp.value=""}}
run()}
// A page about one module: its three drop-downs name the module on the page again.
function home(){if(!(lv&&sb&&cp))return;lv.value=lv.getAttribute("data-def")||"";if(cat)navFill(true)}
// The page is shown again by the browser's Back or Forward, as it was left: a module page was
// left by choosing another module, so its drop-downs still name that one.
function back(){if(navsrc)home();else{if(sb)fillSubs();if(cp)fillChs()}run()}
// The numbers in a drop-down whose options are counted live (data-live), e.g. "To rule (3)".
function recount(){var rows=all(bar.getAttribute("data-rows"));tests.forEach(function(t){if(!t.hasAttribute("data-live"))return;
all("option",t).forEach(function(o){var lab=o.getAttribute("data-label");if(lab==null)return;var n=0;rows.forEach(function(r){if(test(r.dataset,o.value))n++});o.textContent=lab+" ("+n+")"})})}
bar._fb={run:run,set:set,reset:reset,recount:recount,back:back};
if(navsrc){if(lv&&sb&&cp){
// Without the list of modules (it could not be read, or does not have this page) the two
// drop-downs above Module have nothing to offer, so they only show where the page is.
var off=function(){lv.value=lv.getAttribute("data-def")||"";lv.disabled=sb.disabled=true;sync(bar)};
lv.addEventListener("change",function(){if(cat){sb.value="";navFill(false)}sync(bar)});
sb.addEventListener("change",function(){if(cat)navFill(false);sync(bar)});
cp.addEventListener("change",function(){if(cp.value&&cp.value!==here)location.href=cp.value});
fetch(navsrc).then(function(r){return r.json()}).then(function(j){if(!j.some(function(r){return r[3]===here}))return off();cat=j;navFill(true);sync(bar)},off)}}
else{if(lv)lv.addEventListener("change",function(){if(sb)fillSubs();if(cp)fillChs();run()});
if(sb)sb.addEventListener("change",function(){if(cp)fillChs();run()});
if(cp)cp.addEventListener("change",run)}
tests.forEach(function(t){t.addEventListener("change",run)});
if(search)search.addEventListener("input",run);
var clr=bar.querySelector(".fclear");if(clr)clr.addEventListener("click",reset);
// Start from the link (?level=...&show=...) when it names a filter, else from the page's usual view.
var p=new URLSearchParams(location.search),v={},any=false;
if(!navsrc)["level","subject","chapter","q"].forEach(function(k){if(p.has(k)){v[k]=p.get(k);any=true}});
tests.forEach(function(t){var n=t.getAttribute("data-name");if(n&&p.has(n)){v[n]=p.get(n);any=true}});
if(any)set(v);else{if(!navsrc){if(sb)fillSubs();if(cp)fillChs()}run()}}
window.fbar={test:test,vis:vis,sync:sync,
run:function(bar){if(bar&&bar._fb)bar._fb.run()},
set:function(bar,v){if(bar&&bar._fb)bar._fb.set(v)},
reset:function(bar){if(bar&&bar._fb)bar._fb.reset()},
recount:function(bar){(bar?[bar]:bars).forEach(function(b){if(b._fb)b._fb.recount()})}};
document.addEventListener("DOMContentLoaded",function(){bars=all(".fbar");bars.forEach(setup)});
window.addEventListener("pageshow",function(e){var n=window.performance&&performance.getEntriesByType?performance.getEntriesByType("navigation")[0]:null;
if(e.persisted||(n&&n.type==="back_forward"))bars.forEach(function(b){if(b._fb)b._fb.back()})});
})();`;
