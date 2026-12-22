// "Latest syllabus" page: for each ICMAI edition change recorded under review/editions/<name>/,
// which questions carry over to the new edition's attempts, which are new, which stay only for
// the old attempts, and the change register behind it.
//
// A question belongs to an attempt when it has no `attempts` list, or the list names it.
//
// The numbers are links (owner, 3 Dec 2026): a count of new questions opens those questions on
// this page, a count of real changes opens those changes in the register. The filter row (Level,
// Subject, Module) narrows the table, the questions and the register together.

import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chapterKey, esc, LEVELS, readJson, ROOT, slug } from "./lib.mjs";
import { filterBar, lscList } from "./filters.mjs";

const VERDICT = {
  "ok-both": "right in both editions",
  "wrong-in-new": "wrong under the new edition",
  "edit-explanation": "answer right, wording to update",
  "out-in-new": "topic not in the new edition",
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function buildLatest({ DIST, page, items, L, chapterHref, chapterSlug, plainCard, reviewHref }) {
  const dir = join(ROOT, "review", "editions");
  const eds = existsSync(dir) ? readdirSync(dir).filter((d) => existsSync(join(dir, d, "meta.json"))) : [];
  const byId = new Map(items.map((it) => [it.id, it]));
  const levelsSeen = new Set();
  const sections = eds.map((name) => {
    const meta = readJson(join(dir, name, "meta.json"));
    levelsSeen.add(meta.level);
    const regs = readdirSync(join(dir, name))
      .filter((f) => f.endsWith(".json") && f !== "meta.json")
      .map((f) => readJson(join(dir, name, f)));
    const units = regs.flatMap((r) => r.units || []);
    const qs = items.filter((it) => it.level === meta.level && !it.dropped);
    const inA = (it, a) => !Array.isArray(it.attempts) || it.attempts.includes(a);
    const newA = meta.new_attempts[0], oldA = meta.old_attempts[0];
    const carried = qs.filter((it) => inA(it, newA) && inA(it, oldA));
    const added = qs.filter((it) => inA(it, newA) && !inA(it, oldA));
    const oldOnly = qs.filter((it) => !inA(it, newA) && inA(it, oldA));
    const chs = L.chapters.filter((ch) => ch.level === meta.level);
    // A module's name inside this page's links and in the register's unit ids (accounting-ch02-u4).
    const cid = (ch) => `${slug(ch.subject)}-ch${String(ch.chapter_no).padStart(2, "0")}`;
    const tag = slug(name);
    const unitsOf = (ch) => units.filter((u) => u.unit_id.startsWith(cid(ch)));
    const of = (list, ch) => list.filter((it) => chapterKey(it) === ch.key);
    const T = regs.reduce((t, r) => { for (const [k, v] of Object.entries(r.totals || {})) t[k] = (t[k] || 0) + v; return t; }, {});
    const chapterPage = (ch) => (ch.active ? `review/${chapterSlug(ch)}.html` : chapterHref(ch));
    const jump = (text, to, title, cls = "") => `<a class="lsjump${cls}" href="#${esc(to)}" title="${esc(title)}">${text}</a>`;
    const toTable = `<a class="lsback" href="#chapters-${esc(tag)}">↑ Back to the table</a>`;

    // By module. New, Old only and Real changes open what they count, further down this page.
    const rows = chs.map((ch) => {
      const us = unitsOf(ch);
      const real = us.reduce((n, u) => n + (u.real_changes || []).length, 0);
      const planned = us.flatMap((u) => u.new_topics || []).reduce((n, t) => n + (t.suggested_questions || 0), 0);
      const nNew = of(added, ch).length, nOld = of(oldOnly, ch).length;
      const reg = `reg-${tag}-${cid(ch)}`;
      return `<tr data-fk="${esc(chapterSlug(ch))}"><td>${esc(ch.subject)}</td><td><a href="${chapterHref(ch)}">${esc(ch.chapter)}</a></td><td class="n">${of(carried, ch).length}</td>`
        + `<td class="n">${nNew ? jump(nNew, `new-${tag}-${cid(ch)}`, `Show the ${plural(nNew, "new question")} of this module`) : planned ? jump(`${planned} to write`, reg, "Show the new topics these questions are to be written for", " towrite") : 0}</td>`
        + `<td class="n">${nOld ? jump(nOld, `old-${tag}-${cid(ch)}`, `Show the ${plural(nOld, "question")} kept only for ${oldA}`) : 0}</td>`
        + `<td class="n">${real ? jump(real, reg, `Show the ${plural(real, "real change")} in this module`) : '<span class="muted">0</span>'}</td></tr>`;
    }).join("");

    // The questions a number counts, module by module, each shown in full.
    const questionBlock = (kind, title, intro, list) => {
      if (!list.length) return "";
      const placed = new Set();
      const groups = chs.map((ch) => {
        const mine = of(list, ch);
        if (!mine.length) return "";
        mine.forEach((q) => placed.add(q.id));
        return `<section class="lsgrp" id="${kind}-${esc(tag)}-${esc(cid(ch))}" data-fgroup><h4>${esc(ch.subject)} · ${esc(ch.chapter)} <span class="small muted">${plural(mine.length, "question")}</span><a href="${chapterPage(ch)}">Open the module</a>${toTable}</h4>${mine.map((q) => plainCard(q, chapterSlug(ch))).join("")}</section>`;
      }).join("");
      const rest = list.filter((q) => !placed.has(q.id));
      return `<div class="lsblock" id="${kind}-${esc(tag)}" data-fblock><h3>${esc(title)} (<span data-fn="${list.length}">${list.length}</span>)</h3><p class="small">${intro}</p>${groups}`
        + (rest.length ? `<section class="lsgrp" data-fgroup><h4>Not in a module listed above</h4>${rest.map((q) => plainCard(q)).join("")}</section>` : "")
        + `<p class="small muted" data-fnone hidden>None in the subject or module chosen above.</p></div>`;
    };

    // The change register: units with a real change or a new topic, under their module.
    const qLink = (id) => {
      const q = byId.get(id);
      const href = q ? reviewHref(q) : "";
      return `${href ? `<a href="${esc(href)}" title="Open this question"><code>${esc(id)}</code></a>` : `<code>${esc(id)}</code>`}${q && q.dropped ? ' <span class="tag soft">dropped</span>' : ""}`;
    };
    const changeHtml = (c) => `<p><b>${esc(c.what_changed)}</b><br><span class="small muted">${esc(c.where || "")}</span></p>`
      + `<table class="chg"><tbody><tr><th>Old edition</th><td class="was">${esc(c.old)}</td></tr><tr><th>New edition</th><td class="now">${esc(c.new)}</td></tr></tbody></table>`
      + ((c.questions || []).length
        ? `<ul class="small">${c.questions.map((q) => `<li>${qLink(q.id)}: ${esc(VERDICT[q.verdict] || q.verdict)}. ${esc(q.reason || "")}</li>`).join("")}</ul>`
        : '<p class="small muted">No question tests this point.</p>');
    const unitHtml = (u, ch) => {
      const nt = (u.new_topics || []).reduce((n, t) => n + (t.suggested_questions || 0), 0);
      return `<details class="card lsunit" id="unit-${esc(tag)}-${esc(slug(u.unit_id))}" data-fk="${ch ? esc(chapterSlug(ch)) : ""}" data-level="${esc(meta.level)}" data-real="${(u.real_changes || []).length}"><summary><b>${esc(u.unit_id)}</b> ${esc(u.title || "")} · ${(u.real_changes || []).length} real change(s)${nt ? ` · ${nt} new question(s) to write` : ""}</summary>`
        + (u.real_changes || []).map(changeHtml).join("")
        + (u.new_topics || []).map((t) => `<p class="small">New topic to cover: <b>${esc(t.topic)}</b> (${t.suggested_questions} question(s))</p>`).join("")
        + ((u.minor_changes || []).length ? `<details><summary class="small">${u.minor_changes.length} minor change(s)</summary><ul class="small">${u.minor_changes.map((m) => `<li>${esc(m)}</li>`).join("")}</ul></details>` : "")
        + `</details>`;
    };
    const listed = units.filter((u) => (u.real_changes || []).length || (u.new_topics || []).length);
    const unitChapter = new Map(listed.map((u) => [u, chs.find((ch) => u.unit_id.startsWith(cid(ch)))]));
    const regGroups = chs.map((ch) => {
      const us = listed.filter((u) => unitChapter.get(u) === ch);
      if (!us.length) return "";
      const real = us.reduce((n, u) => n + (u.real_changes || []).length, 0);
      return `<section class="lsgrp" id="reg-${esc(tag)}-${esc(cid(ch))}" data-fgroup><h4>${esc(ch.subject)} · ${esc(ch.chapter)} <span class="small muted">${plural(real, "real change")}</span><a href="${chapterPage(ch)}">Open the module</a>${toTable}</h4>${us.map((u) => unitHtml(u, ch)).join("")}</section>`;
    }).join("");
    const regRest = listed.filter((u) => !unitChapter.get(u));
    const register = `<div class="lsblock" id="reg-${esc(tag)}" data-fblock><h3>Change register (<span data-fn="${listed.length}">${listed.length}</span> units)</h3>`
      + `<p class="small">Units with a real change or a new topic, under their module. Minor changes are listed inside each unit. <button type="button" class="lsopen" data-lsopen="1">Open all</button> <button type="button" class="lsopen" data-lsopen="0">Close all</button></p>${regGroups}`
      + (regRest.length ? `<section class="lsgrp" data-fgroup><h4>Not in a module listed above</h4>${regRest.map((u) => unitHtml(u, null)).join("")}</section>` : "")
      + `<p class="small muted" data-fnone hidden>No unit with a real change or a new topic in the subject or module chosen above.</p></div>`;

    return `<section class="edition" data-fgroup><h2>${esc(meta.title)}</h2>
<p class="lead">${esc(meta.edition)}. Applies to ${esc(meta.new_attempts.join(", "))}. The previous edition (${esc(meta.previous)}) stays for ${esc(meta.old_attempts.join(", "))}.</p>
<div class="cards"><div class="card"><h3>${carried.length}</h3>questions carry over unchanged: one copy, valid for both editions</div>
<div class="card"><h3>${added.length ? jump(added.length, `new-${tag}`, "Show the new questions") : added.length}${!added.length && T.new_topic_questions_suggested ? ` <span class="small muted">(${T.new_topic_questions_suggested} to write)</span>` : ""}</h3>new questions for the new edition</div>
<div class="card"><h3>${oldOnly.length ? jump(oldOnly.length, `old-${tag}`, `Show the questions kept only for ${oldA}`) : oldOnly.length}</h3>questions only for ${esc(oldA)}, left out of the latest set</div>
<div class="card"><h3>${T.real_changes ? jump(T.real_changes, `reg-${tag}`, "Show the real changes") : 0}</h3>real changes in ${T.units_with_real_changes || 0} of ${T.units || 0} ICMAI units; ${T.wrong_in_new || 0} question(s) wrong under the new edition</div></div>
<p class="small">${esc(meta.method)} Compared on ${esc(meta.compared_on)}.</p>
<h3 id="chapters-${esc(tag)}" class="lsanchor">By module</h3><p class="small">A number under New or Real changes is a link: it opens those questions, or those changes, further down this page.</p>
<table class="latch"><thead><tr><th>Subject</th><th>Module</th><th class="n">Carry over</th><th class="n">New</th><th class="n">Old only</th><th class="n">Real changes</th></tr></thead><tbody>${rows}</tbody></table>
${(meta.ca_checks || []).length ? `<h3>For a CMA to check</h3><ul>${meta.ca_checks.map((c) => `<li><b>${esc(c.where)}</b>: ${esc(c.point)}</li>`).join("")}</ul>` : ""}
${questionBlock("new", "New questions for the new edition", `Written for what the new edition adds. They are shown only to students of ${esc(meta.new_attempts.join(", "))}.`, added)}
${questionBlock("old", `Questions only for ${oldA}`, `Right under the previous edition only, so they are left out of the latest set and shown only to students of ${esc(meta.old_attempts.join(", "))}.`, oldOnly)}
${register}</section>`;
  });

  // Level, Subject and Module, as on every page. A level with no edition change on record shows a line saying so.
  const withEdition = L.chapters.filter((c) => levelsSeen.has(c.level));
  const startLevel = LEVELS.find((l) => levelsSeen.has(l)) || "";
  const bar = sections.length ? filterBar({
    id: "latbar", rows: "#latest [data-fk]", count: "#latest table.latch tbody tr", noun: "chapters", scope: "#latest",
    none: `No edition change is recorded for this choice. So far one is recorded for ${[...levelsSeen].join(", ")} only. Choose another option, or Reset.`,
    controls: lscList(withEdition, { level: startLevel, key: chapterSlug }),
  }) : "";
  const body = `<h1>Latest syllabus</h1><p class="lead">ICMAI publishes a new edition of the study material each year, named after the first exam it applies to. Each question carries the attempts it is valid for (no list means every attempt), so a question that is right under both editions is kept once and shown to both. Only questions hit by a real change leave the latest set, and new questions are written for what the new edition adds.</p>`
    + (sections.length ? `${bar}<div id="latest">${sections.join("")}</div>
<script>
// A number clicked in the table or on a card: open the register units it counts, then bring them into view.
document.addEventListener("DOMContentLoaded",function(){
function all(s,r){return [].slice.call((r||document).querySelectorAll(s))}
function target(){var id;try{id=decodeURIComponent(location.hash.slice(1))}catch(e){return null}return id?document.getElementById(id):null}
function open(){var t=target();if(!t)return null;
// The link wins over the filters: a place they hide is shown again.
if(t.closest(".fhide")&&window.fbar){var bar=document.getElementById("latbar");window.fbar.reset(bar);if(t.closest(".fhide"))window.fbar.set(bar,{level:"",subject:"",chapter:""});t.scrollIntoView()}
if(t.tagName==="DETAILS")t.open=true;
else if(/^reg-/.test(t.id)){var grp=t.classList.contains("lsgrp");all("details.lsunit",t).forEach(function(d){if(!d.classList.contains("fhide")&&(grp||d.getAttribute("data-real")!=="0"))d.open=true})}
return t}
window.addEventListener("hashchange",open);
document.addEventListener("click",function(e){var a=e.target.closest?e.target.closest("a.lsjump"):null;if(a)setTimeout(open,0)});
all("button[data-lsopen]").forEach(function(b){b.onclick=function(){var on=b.getAttribute("data-lsopen")==="1";all("details.lsunit",b.closest(".lsblock")).forEach(function(d){d.open=on})}});
// Opened from a link that names a part of the page: the filters have just hidden some rows, so find the place again.
var t=open();if(t)t.scrollIntoView()});
</script>` : '<p class="muted">No edition change recorded yet.</p>');
  writeFileSync(join(DIST, "latest.html"), page({ title: "Latest syllabus", body, active: "Latest syllabus" }), "utf8");
}
