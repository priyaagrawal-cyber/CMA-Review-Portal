// Turns the built portal into a working tool for whoever is signed in: rulings, edits, audits,
// cross-check uploads and sign-off, each shown only to people allowed to do it.
(async function () {
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "onclick" || k === "onchange" || k === "oninput") e[k] = v;
      else if (k === "html") e.innerHTML = v;
      else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  };
  const api = async (method, path, body) => {
    const r = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401) { location.href = "/login?next=" + encodeURIComponent(location.pathname + location.search); throw new Error("Sign in"); }
    let j = {}; try { j = await r.json(); } catch { /* no body */ }
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  };
  const busy = (btn, on) => { btn.disabled = on; btn.dataset.label ||= btn.textContent; btn.textContent = on ? "Working…" : btn.dataset.label; };
  const fail = (e, where) => { const box = where || $("#act-msg"); if (box) { box.textContent = e.message || String(e); box.className = "msg bad"; } else alert(e.message || e); };
  const note = (text, where) => { const box = where || $("#act-msg"); if (box) { box.textContent = text; box.className = "msg ok"; } };

  let me;
  try { me = await api("GET", "/api/me"); } catch { return; }
  const role = me.user.role;
  // Menu entries for one role only (Team: owner and Academic Lead; Changes by reviewer: owner).
  document.documentElement.classList.add(`r-${role}`);
  if (me.config.preview) { const h = $("main"); h && h.prepend(el("div", { class: "msg", style: "background:var(--warnbg);color:var(--warn);padding:8px 12px;border-radius:8px" }, "Preview of the new look, on live data. Nothing you click here is saved: rule and check on the live portal.")); }
  if (me.config.read_only) { const h = $("main"); h && h.prepend(el("div", { class: "msg bad" }, "This hosted portal cannot reach the Git repository yet (GitHub token not set), so rulings and edits are switched off. Reading and the Team page work.")); }
  const isLead = role === "owner" || role === "lead";
  const canAct = (key) => isLead || (role === "reviewer" && me.assignments.includes(key));

  // ---- Header: who is signed in -------------------------------------------------------------
  const head = $("header.top");
  if (head) {
    head.append(el("span", { class: "who" }, `${me.user.name} · ${role}`, " · ", el("a", { href: "/auth/logout" }, "Sign out")));
  }

  // ---- Checked by CMA: a person's spot check of one question ---------------------------------
  // Every question card and module review row has a .cachk box. Anyone who can act on the module
  // can mark it; the name and date are saved in Git. Undo by the same person or the Academic Lead.
  const caBoxes = $$(".cachk[data-qid]");
  let caInfo = {};
  if (caBoxes.length) caSetup().catch(() => {});
  function caDay(on) { const [y, m, d] = String(on).split("-").map(Number); return `${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`; }
  function caRender(box) {
    const id = box.dataset.qid, info = caInfo[id];
    if (!info) return;
    const c = info.check;
    box.dataset.state = !c ? "none" : c.edited ? "edited" : "ok";
    box.textContent = "";
    if (c) box.append(el("span", { class: `tag ${c.edited ? "warn" : "good"}` }, c.edited ? "Checked by CMA, edited since" : "✓ Checked by CMA"), " ",
      el("span", { class: "small" }, `${c.name || c.by} · ${caDay(c.on)}${c.edited ? " · the question was changed after this check" : ""}`));
    if (info.can && !me.config.read_only) {
      if (!c || c.edited) box.append(el("button", { type: "button", class: "camark", title: "Records your name and today's date against this question", onclick: (e) => caSave(id, false, e.target) }, c ? "Check again" : "✓ Mark as checked by CMA"));
      if (c && (c.by === me.user.id || isLead)) box.append(el("button", { type: "button", title: "Take this CMA check off", onclick: (e) => caSave(id, true, e.target) }, "Undo"));
    }
    // The CMA note: shown under the check; on a question card, a box to write or change it.
    const n = info.note;
    if (n) box.append(el("div", { class: "canote" }, el("b", {}, "CMA note"), ` · ${n.name || n.by} · ${caDay(n.on)}: ${n.text}`));
    if (info.can && !me.config.read_only && box.closest("article")) {
      const inp = el("input", { type: "text", class: "canotein", placeholder: "CMA note (optional), for example: Not a problem", value: n ? n.text : "" });
      const said = el("span", { class: "small canotesaid" });
      const save = el("button", { type: "button", onclick: async () => {
        save.disabled = true; save.textContent = "Saving…";
        try { const r = await api("POST", "/api/ca-note", { id, text: inp.value }); info.note = r.note; caRender(box); const s2 = $(".canotesaid", box); if (s2) { s2.textContent = r.note ? "✓ Saved" : "✓ Note removed"; setTimeout(() => { s2.textContent = ""; }, 2500); } }
        catch (e) { save.disabled = false; save.textContent = "Try again"; said.textContent = e.message || String(e); }
      } }, "Save CMA note");
      box.append(el("div", { class: "canoteform" }, inp, save, said));
    }
    const row = box.closest("tr[data-ca], article[data-ca]");
    if (row) row.dataset.ca = box.dataset.state;
    document.dispatchEvent(new Event("cachange"));
  }
  function caRecount() {
    const rows = $$("#crv > tbody > tr[data-ca]");
    if (!rows.length) return;
    const n = rows.filter((r) => r.dataset.ca === "ok").length;
    $$(".ca-n").forEach((x) => { x.textContent = n; });
    $$(".noca-n").forEach((x) => { x.textContent = rows.length - n; });
    // The numbers in the Show drop-down of the filter row ("Checked by CMA (n)") follow.
    if (window.fbar) window.fbar.recount();
  }
  function caShow(id, check) {
    if (!caInfo[id]) return;
    caInfo[id].check = check;
    $$(".cachk[data-qid]").filter((b) => b.dataset.qid === id).forEach(caRender);
    caRecount();
  }
  async function caSave(id, undo, btn) {
    btn.disabled = true; btn.textContent = "Saving…";
    try {
      const r = await api("POST", "/api/ca-check", { ids: [id], undo });
      caShow(id, r.checks[id]);
      // From the side panel: update the module review list behind it too.
      if (window.parent !== window) window.parent.postMessage({ caCheck: id, check: r.checks[id] }, location.origin);
    } catch (e) { btn.disabled = false; btn.textContent = "Try again"; alert(e.message || e); }
  }
  async function caSetup() {
    const r = await api("POST", "/api/ca-checks", { ids: [...new Set(caBoxes.map((b) => b.dataset.qid))] });
    caInfo = r.checks || {};
    caBoxes.forEach(caRender);
    caRecount();
    window.addEventListener("message", (e) => { if (e.origin === location.origin && e.data && e.data.caCheck) caShow(e.data.caCheck, e.data.check); });
  }

  // ---- Tracker and To do: "Mine only" ------------------------------------------------------
  const rows = $$("[data-chapter]").filter((x) => x.tagName === "TR" || x.tagName === "LI");
  if (rows.length && me.assignments.length && !$("#chapter-meta")) {
    const mine = (on) => rows.forEach((r) => r.classList.toggle("hide-mine", on && !me.assignments.includes(r.dataset.chapter)));
    const bar = $(".fbar[data-rows]");
    if (bar && window.fbar) {
      // One more drop-down in the page's filter row, beside Level, Subject and Module. The row's
      // "Showing n of m" and its Reset button take it into account.
      const sel = el("select", { autocomplete: "off", "data-def": "" }, el("option", { value: "" }, "Everyone's"), el("option", { value: "1" }, `Mine only (${me.assignments.length})`));
      sel.onchange = () => { mine(sel.value === "1"); window.fbar.sync(bar); };
      bar.addEventListener("fbar-clear", () => mine(false));
      bar.insertBefore(el("label", { class: "fsel w-s" }, el("span", {}, "Assigned"), sel), $(".fcount", bar) || $(".fclear", bar));
    } else {
      const h1 = $("main h1");
      const btn = el("button", { class: "mine", "aria-pressed": "false" }, `Mine only (${me.assignments.length})`);
      btn.onclick = () => { const on = btn.getAttribute("aria-pressed") !== "true"; btn.setAttribute("aria-pressed", on); mine(on); };
      h1 && h1.after(btn);
    }
  }
  if (me.signoff_requests && me.signoff_requests.length && /todo\.html$/.test(location.pathname)) {
    const h1 = $("main h1");
    const box = el("div", { class: "card", style: "margin:14px 0" }, el("h3", {}, `Sign-off requests (${me.signoff_requests.length})`),
      el("ul", {}, me.signoff_requests.map((r) => el("li", {}, el("a", { href: `/chapters/${slugOf(r.chapter)}.html` }, r.label), ` · asked by ${r.by_id} on ${r.on.slice(0, 10)}${r.note ? ` · ${r.note}` : ""}`))));
    h1 && h1.after(box);
  }
  function slugOf(key) { const [level, subject, chapter] = key.split("|"); const no = /(?:Module|Chapter)\s+(\d+)/i.exec(chapter)?.[1] || "0"; return `${slug(level)}-${slug(subject)}-ch${String(no).padStart(2, "0")}`; }
  function slug(s) { return String(s).toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""); }

  // ---- To rule and Reviewed lists: who each module is assigned to (owner and Academic Lead) ----
  if (isLead && me.all_assignments) {
    // On Reviewed the rulings are done, so there is nothing to assign: show only who did it, if anyone.
    const onReviewed = /\/reviewed\.html$/.test(location.pathname);
    for (const hr of $$("table.rlist thead tr")) if (!$("th.asg", hr)) hr.append(el("th", { class: "asg" }, "Assigned"));
    for (const tr of $$("table.rlist tr[data-chapter]")) {
      const a = me.all_assignments[tr.dataset.chapter] || [];
      tr.append(el("td", { class: "small" }, a.length ? `Assigned to ${a.map((e) => e.split("@")[0]).join(", ")}` : onReviewed ? "" : el("a", { href: "/admin.html" }, "Assign")));
    }
  }

  // ---- Tracker: Status drop-down ---------------------------------------------------------
  for (const sel of $$("select.status")) {
    if (!isLead || me.config.read_only) continue;
    sel.disabled = false;
    let was = sel.value;
    sel.onchange = async () => {
      sel.disabled = true;
      try {
        const j = await api("POST", "/api/status", { chapter: sel.dataset.statusFor, status: sel.value });
        was = sel.value; sel.title = `Set by ${me.user.id} just now; automatic would be ${sel.dataset.auto}`;
        const row = sel.closest("tr"); if (row) { row.style.transition = "background .6s"; row.style.background = "var(--goodbg)"; setTimeout(() => (row.style.background = ""), 1200); }
      } catch (e) { sel.value = was; alert(e.message || e); }
      finally { sel.disabled = false; }
    };
  }

  // Shared helpers for every page.
  const reload = () => setTimeout(() => location.reload(), 600);
  const button = (label, fn, cls) => { const b = el("button", { class: cls || "" }, label); b.onclick = async () => { busy(b, true); try { await fn(b); } catch (e) { fail(e); } finally { busy(b, false); } }; return b; };

  // ---- Run Gemini / Run ChatGPT (tracker rows and the module page) ---------------------------
  // The next model's stage through the API, in one click: the findings land in To rule.
  // Shown once the module has left To rule with its fixes applied; for the Academic Lead and the
  // owner as soon as every finding is ruled (the accepted fixes are then applied first).
  const MODEL_NAMES = { gemini: "Gemini", gpt: "ChatGPT" };
  const hhmm = (iso) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
  const modelFor = (act, nextAud, step) => {
    if ((act === "start" || act === "upload") && MODEL_NAMES[nextAud]) return { model: nextAud, applyFirst: false };
    const nm = { claude: "gemini", gemini: "gpt" }[step];
    if (act === "apply" && isLead && nm) return { model: nm, applyFirst: true };
    return null;
  };
  const runningTag = (auditor, started) => el("span", { class: "small" }, el("span", { class: "tag warn" }, `${MODEL_NAMES[auditor] || "Model"} running…`), started ? ` since ${hhmm(started)}` : "");
  const pollModelJobs = () => setTimeout(async () => {
    try { const m = await api("GET", "/api/me"); if ((m.model_jobs || []).some((j) => j.status === "running" || j.status === "queued")) pollModelJobs(); else location.reload(); }
    catch { pollModelJobs(); }
  }, 20000);
  function runModelButton(key, label, { model, applyFirst }, accepted, onStarted) {
    const ready = me.config.models && me.config.models[model];
    const b = el("button", { class: "primary runmodel", disabled: !ready, title: ready ? "" : `The ${MODEL_NAMES[model]} API key is not set up yet` }, `Run ${MODEL_NAMES[model]}`);
    b.onclick = async () => {
      const first = applyFirst ? `Claude will first apply the ${accepted} accepted fix${accepted === 1 ? "" : "es"}. Then ` : "";
      if (!confirm(`${first}${MODEL_NAMES[model]} checks ${label}, and its findings go to To rule. It usually takes 10 to 30 minutes, and you can keep working meanwhile. Go ahead?`)) return;
      busy(b, true);
      try { await api("POST", "/api/run-model", { chapter: key, auditor: model }); b.replaceWith(runningTag(model, new Date().toISOString())); onStarted && onStarted(); }
      catch (e) { busy(b, false); alert(e.message || e); }
    };
    return b;
  }
  if ($("#tracker") && !me.config.read_only) {
    let polling = false;
    for (const tr of $$("#tracker tr[data-chapter]")) {
      const key = tr.dataset.chapter, cell = $("td.next", tr);
      if (!cell || !canAct(key)) continue;
      const last = (me.model_jobs || []).find((j) => j.chapter === key);
      if (last && (last.status === "running" || last.status === "queued")) { cell.append(el("div", { class: "runline" }, runningTag(last.auditor, last.started))); polling = true; continue; }
      const m = modelFor(tr.dataset.nextAction, tr.dataset.nextAuditor, tr.dataset.step);
      if (!m) continue;
      const label = `${$("td:nth-child(2)", tr)?.textContent || ""} ${$("td:nth-child(3)", tr)?.textContent || "this module"}`.trim();
      const line = el("div", { class: "runline" }, runModelButton(key, label, m, Number(tr.dataset.accepted || 0), () => { if (!polling) { polling = true; pollModelJobs(); } }));
      if (!me.config.models?.[m.model]) line.append(el("span", { class: "small muted" }, " API key not set up yet"));
      if (last && last.status === "failed" && last.auditor === m.model) line.append(el("div", { class: "small bad", title: last.error || "" }, `Last run stopped: ${(last.error || "").slice(0, 160)}`));
      cell.append(line);
    }
    if (polling) pollModelJobs();
  }

  // ---- Beyond ICMAI: keep a whole group in one step, or rule per question -------------------
  if ($("#beyond")) { beyondPage(); return; }

  // ---- Team page --------------------------------------------------------------------------
  if ($("#team")) { await teamPage(); return; }

  // ---- Findings pages: To rule's questions with one kind of finding, from many modules -----
  // The same cards and buttons as To rule; each question is rulable if its module is yours.
  const diffMeta = $("#diff-meta");
  if (diffMeta) {
    await applyLive();
    const arts = $$("article.rq"), mine = me.config.read_only ? [] : arts.filter((a) => canAct(a.dataset.chapter));
    wireRulings(mine.flatMap((a) => $$(".dec[data-open='1']", a))); wireEdit(mine); wireRemove(mine); wireMove(mine);
    if (mine.length < arts.length) note(mine.length ? "Questions from modules not assigned to you are read only." : "Read only: none of these modules is assigned to you.");
    return;
  }

  // ---- To rule: one module's open findings, each under its whole question ------------------
  if (isLead && /\/rule\.html$/.test(location.pathname)) lostRulingsCard();
  const ruleMeta = $("#rule-meta");
  if (ruleMeta) {
    await applyLive();
    if (canAct(ruleMeta.dataset.chapter) && !me.config.read_only) {
      const open = $$(".dec[data-open='1']");
      if (open.length > 1) $("#act-msg").before(el("div", { class: "actbar" }, button(`Accept all ${open.length} open findings`, async () => {
        const now = $$(".dec[data-open='1']");
        if (!now.length || !confirm(`Accept all ${now.length} open findings as suggested?`)) return;
        const byRound = new Map(); for (const d of now) (byRound.get(d.dataset.round) || byRound.set(d.dataset.round, []).get(d.dataset.round)).push(d.dataset.dec);
        for (const [r, ids] of byRound) await api("POST", "/api/decide", { round: r, ids, decision: "accept" });
        const arts = new Set(now.map((d) => d.closest("article.rq")));
        // A question with a Beyond-ICMAI finding: that one is accepted, the others deferred (as the server does).
        const beyondArts = new Set(now.filter((d) => d.dataset.kind === "syllabus").map((d) => d.closest("article.rq")));
        for (const d of now) { $(".act", d)?.remove(); d.dataset.open = "0"; d.append(ruledLine(beyondArts.has(d.closest("article.rq")) && d.dataset.kind !== "syllabus" ? "defer" : "accept", "")); }
        for (const a of arts) if (a) { a.classList.add("leaving"); setTimeout(() => a.remove(), 380); }
        progress(arts.size);
        toast(`Accepted ${now.length} findings. ${arts.size} questions moved to Reviewed.`);
      })));
      wireRulings(open); wireEdit($$("article.rq")); wireRemove($$("article.rq")); wireMove($$("article.rq"));
    }
    else note("Read only: this module is not assigned to you.");
    return;
  }

  // ---- Reviewed: questions whose findings are all ruled; edit them or change a ruling ----------
  const revMeta = $("#reviewed-meta");
  if (revMeta) {
    if (canAct(revMeta.dataset.chapter) && !me.config.read_only) { wireEdit($$("article.rq")); wireReopen($$("article.rq")); wirePlacement($$(".beyond[data-qid]")); wireRemoval($$(".removal[data-qid]")); wireRelocation($$("article.reloc[data-status='pending']")); }
    else note("Read only: this module is not assigned to you.");
    return;
  }

  // ---- Module page -----------------------------------------------------------------------
  const meta = $("#chapter-meta");
  if (!meta) return;
  const key = meta.dataset.chapter, round = meta.dataset.round || "", stage = meta.dataset.stage;
  const next = meta.dataset.nextAction, nextAuditor = meta.dataset.nextAuditor, step = meta.dataset.step;
  const rounds = (meta.dataset.rounds || "").split(",").filter(Boolean);
  const MODEL = { claude: "Claude", gemini: "Gemini", gpt: "ChatGPT" };
  const chapterPhrase = `${meta.dataset.subject} module ${meta.dataset.no}`;
  const acting = canAct(key);
  const lead = $("main p.lead");
  const bar = el("div", { class: "actbar" });
  const msg = el("div", { id: "act-msg", class: "msg" });
  const assigned = (me.all_assignments && me.all_assignments[key]) || [];
  const who = isLead ? (assigned.length ? `Assigned to ${assigned.join(", ")}` : "Not assigned to anyone yet") : (me.assignments.includes(key) ? "Assigned to you" : "Read only: not your module");
  bar.append(el("span", { class: "small muted" }, who));
  lead && lead.after(bar, msg);


  if (acting) {
    bar.append(el("span", { class: "small" }, "Next: ", el("b", {}, meta.dataset.nextText)));
    if (next === "audit" || next === "run-claude") {
      if (me.config.audit_available) bar.append(button("Run the Claude audit", async () => { const j = await api("POST", "/api/audit", { chapter: key }); note(`Audit started (job ${j.id}). This takes several minutes; the page will refresh when it finishes.`); watchJobs(true); }, "primary"));
      else bar.append(el("span", { class: "small muted" }, `The Claude audit runs from Claude Code: say "Audit ${chapterPhrase}".`));
    }
    if (next === "apply") {
      if (me.config.audit_available) bar.append(button("Apply the accepted fixes", async () => { if (!confirm("Claude will edit the questions as your accepted and modified rulings say. Go ahead?")) return; const j = await api("POST", "/api/apply", { chapter: key }); note(`Applying (job ${j.id}). The page will refresh when done.`); watchJobs(true); }, "primary"));
      else bar.append(el("span", { class: "small muted" }, `Make the fixes with Edit on each question, or say "Apply the accepted decisions for ${chapterPhrase}" in Claude Code. Then:`));
      bar.append(button("Mark the fixes as applied", async () => { const n = prompt("The accepted fixes are made in the questions. Note (optional):"); if (n === null) return; await api("POST", "/api/mark-applied", { chapter: key, note: n }); note("Recorded. The next model's stage can start."); reload(); }));
    }
    { const m = modelFor(next, nextAuditor, step); if (m && !me.config.read_only) bar.append(runModelButton(key, chapterPhrase, m, Number(meta.dataset.accepted || 0), () => watchJobs(true))); }
    if (next === "start") bar.append(button(me.config.models?.[nextAuditor] ? `Or make the ${MODEL[nextAuditor]} pack to run by hand` : `Start the ${MODEL[nextAuditor]} stage`, async () => {
      if (!confirm(`Build the ${MODEL[nextAuditor]} pack from the questions as they stand now?`)) return;
      const j = await api("POST", "/api/start-stage", { chapter: key, auditor: nextAuditor });
      for (const p of j.packs) showPack(p, nextAuditor);
      note(`${MODEL[nextAuditor]} stage started. Open the guide below.`);
      setTimeout(() => location.reload(), 8000);
    }, me.config.models?.[nextAuditor] ? "" : "primary"));
    if (next === "upload") {
      for (const r of rounds) {
        bar.append(button(`Open the ${MODEL[nextAuditor]} pack${rounds.length > 1 ? ` (${r})` : ""}`, async () => { const j = await api("POST", "/api/pack", { round: r }); showPack(j, nextAuditor); }));
        bar.append(uploadControl(r, nextAuditor, `Upload ${MODEL[nextAuditor]} findings${rounds.length > 1 ? ` (${r})` : ""}`));
      }
    }
    if (next === "signoff" && step === "gpt")
      bar.append(button("Re-give to Claude", async () => { if (!confirm("Send the finished module back to Claude for one more check?")) return; const j = await api("POST", "/api/regive", { chapter: key }); note(j.waiting_for_claude_code ? `Round ${j.rounds.join(", ")} made. Claude Code runs it: say "Audit ${chapterPhrase}".` : `Claude audit started (job ${j.id}).`); if (j.id) watchJobs(true); else reload(); }));
    if (next === "signoff" && !isLead)
      bar.append(button("Request sign-off", async () => { const n = prompt("Note for the Academic Lead (optional)") ; if (n === null) return; await api("POST", "/api/request-signoff", { chapter: key, note: n }); note("Sent. The Academic Lead sees it on the To do page."); }));
    if (isLead && stage !== "reviewed")
      bar.append(button("Sign off", async () => { const force = stage !== "sign-off"; const n = prompt(force ? `The module is at "${meta.dataset.stageLabel}". Sign off anyway? Give the reason:` : "Sign-off note (optional)"); if (n === null) return; if (force && !n.trim()) return fail(new Error("A reason is needed to sign off early")); await api("POST", "/api/signoff", { chapter: key, note: n, force }); note("Signed off."); reload(); }, stage === "sign-off" ? "primary" : ""));
    if (isLead && me.signoff_requests.some((r) => r.chapter === key))
      bar.append(button("Send back", async () => { const n = prompt("What should the reviewer do?"); if (n === null) return; await api("POST", "/api/send-back", { chapter: key, note: n }); note("Returned to the reviewer."); }));
  }
  bar.append(button("Suggest a criteria change", async () => { const t = prompt("Your suggestion for the next criteria version:"); if (!t) return; await api("POST", "/api/suggest-criteria", { text: t }); note("Added to the queue on the Criteria page."); }));

  function uploadControl(forRound, auditor, label) {
    const inp = el("input", { type: "file", accept: ".jsonl,.txt,.json", style: "display:none" });
    const b = el("button", {}, label);
    b.onclick = () => inp.click();
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      busy(b, true);
      try { const content = await f.text(); const j = await api("POST", "/api/upload", { round: forRound, auditor, content }); note(j.summary.join(" · ")); reload(); }
      catch (e) { fail(e); } finally { busy(b, false); inp.value = ""; }
    };
    return el("span", {}, b, inp);
  }
  function showPack(j, auditor) {
    const id = `packbox-${j.round}`;
    let box = document.getElementById(id);
    if (!box) { box = el("div", { id, class: "card" }); msg.after(box); }
    box.innerHTML = "";
    const name = MODEL[auditor] || "the model";
    // The files the model is given; the read-me, prompt and README are for the person.
    const attach = j.files.filter((f) => /^(blind\.jsonl|full\.jsonl|criteria\.json|material\.txt)$/.test(f.name));
    const all = button(`Download all ${attach.length} files to attach`, async () => {
      for (const f of attach) {
        const a = el("a", { href: f.url, download: f.name }); document.body.append(a); a.click(); a.remove();
        await new Promise((r) => setTimeout(r, 400));
      }
      note(`${attach.length} files sent to your Downloads folder. If the browser asks to allow several downloads, click Allow.`);
    });
    box.append(el("h3", {}, `${name} pack · ${j.round}`), el("p", { class: "small" }, `Open 0-read-me-first.html first; it has the steps, the files to attach and the prompt with a copy button. Save ${name}'s reply as a .jsonl file and use "Upload ${name} findings" above.`),
      el("p", {}, all),
      el("ul", {}, j.files.map((f) => el("li", {}, el("a", { href: f.url, target: "_blank", download: f.name.endsWith(".html") ? null : f.name }, f.name)))));
  }

  // ---- Rulings on open findings -----------------------------------------------------------
  if (acting) {
    const open = $$(".dec[data-open='1']");
    if (open.length > 1) bar.append(button(`Accept all ${open.length} open findings`, async () => {
      if (!confirm(`Accept all ${open.length} open findings as suggested?`)) return;
      const byRound = new Map(); for (const d of open) (byRound.get(d.dataset.round) || byRound.set(d.dataset.round, []).get(d.dataset.round)).push(d.dataset.dec);
      let left = 0; for (const [r, ids] of byRound) { const j = await api("POST", "/api/decide", { round: r, ids, decision: "accept" }); left += Math.max(0, j.open); }
      note(`Recorded. ${left} still open.`); reload();
    }));
    wireRulings(open);
  }
  // Accept and Reject are one click; a note is optional. Modify needs a note saying what to do instead.
  function wireRulings(open) {
    for (const d of open) {
      const hint = $(".hint", d); if (hint) hint.remove();
      const act = el("div", { class: "act" });
      const form = el("div", { class: "actform hide" });
      const ta = el("textarea", { rows: 2, placeholder: "Note (optional). To Modify without editing, write here what Claude should do instead, then click Modify." });
      const out = el("div", { class: "msg" });
      form.append(ta);
      const rule = async (decision) => {
        const text = ta.value.trim();
        // Modify: change the question yourself, right here on the card.
        if (decision === "modify" && !text) { const art = d.closest("article[data-qid]"); if (art) return openEditor(art, art.dataset.qid, { modify: d }); }
        ruleNow(d, decision, text, () => api("POST", "/api/decide", { round: d.dataset.round, ids: [d.dataset.dec], decision, note: text || undefined }));
      };
      act.append(
        button("✓ Accept fix", () => rule("accept"), "rb accept"),
        button("✗ Reject", () => rule("reject"), "rb reject"),
        button("✎ Modify", () => rule("modify"), "rb modify"),
        el("a", { href: "#", class: "addnote", onclick: (e) => { e.preventDefault(); form.classList.toggle("hide"); if (!form.classList.contains("hide")) ta.focus(); } }, "add a note"),
        form, out);
      d.append(act);
    }
  }

  // ---- Feedback: short messages at the bottom of the screen, some with Undo ---------------------
  function toast(text, { undo, bad } = {}) {
    let box = $("#toasts"); if (!box) { box = el("div", { id: "toasts" }); document.body.append(box); }
    const t = el("div", { class: `toast${bad ? " bad" : ""}` }, el("span", {}, text));
    if (undo) t.append(el("button", { onclick: () => { t.remove(); undo(); } }, "Undo"));
    box.append(t);
    setTimeout(() => t.remove(), bad ? 9000 : undo ? 8000 : 4000);
  }
  // Function declarations, not consts: the To rule and Reviewed pages return before this point runs.
  function label(decision) { return { accept: "Accepted", reject: "Rejected", modify: "Modified", defer: "Deferred", same: "Same finding, already resolved", remove: "Remove from question bank" }[decision]; }
  function ruledLine(decision, text) {
    const cls = { accept: "good", reject: "soft", modify: "warn", defer: "soft", same: "soft", remove: "bad" }[decision];
    if (decision === "defer") return el("div", { class: "small ruled" }, el("span", { class: `tag ${cls}` }, label(decision)), " · fix this if the question moves to Intermediate or Final");
    return el("div", { class: "small ruled" }, el("span", { class: `tag ${cls}` }, label(decision)), ` by ${me.user.id} just now${text ? ` · ${text}` : ""}`);
  }
  // Questions moved off this page (+1) or back onto it (-1): the progress bar and the menu counts.
  function progress(delta) {
    const n = (x) => Number(x?.textContent || 0), set = (x, v) => { if (x) x.textContent = Math.max(0, v); };
    const left = $("#q-left"), done = $("#q-done"), m = $("#q-meter"), tot = Number($(".rprog")?.dataset.total || 0);
    set(left, n(left) - delta); set(done, n(done) + delta);
    if (m && tot) m.style.width = `${Math.round((100 * n(done)) / tot)}%`;
    set($("#nav-rule"), n($("#nav-rule")) - delta); set($("#nav-rev"), n($("#nav-rev")) + delta);
    refilter();
  }
  // Recount the Severity and Problem filters once a card has left (after its fade-out).
  function refilter() { if (window.rfRun) setTimeout(window.rfRun, 450); }
  // The page is built a few seconds after each ruling. Opened (or refreshed) before that, it would
  // still show findings that are ruled already: ask the server and take those off the page.
  async function applyLive() {
    const rounds = [...new Set($$(".rdec[data-round]").map((d) => d.dataset.round))];
    if (!rounds.length) return;
    let live; try { live = await api("GET", `/api/live?rounds=${encodeURIComponent(rounds.join(","))}`); } catch { return; }
    const arts = new Set();
    for (const d of $$(".rdec[data-open='1']")) {
      const status = live[d.dataset.round]?.[d.dataset.dec];
      if (!status) continue;
      for (const x of $$(".hint, .act", d)) x.remove();
      d.dataset.open = "0";
      d.append(el("div", { class: "small ruled" }, el("span", { class: "tag soft" }, label(status) || status), " · saved; the page is still being updated"));
      arts.add(d.closest("article.rq"));
    }
    let gone = 0;
    for (const a of arts) if (a && !$(".rdec[data-open='1']", a)) { a.remove(); gone++; }
    if (gone) { progress(gone); toast(`${gone} question${gone === 1 ? "" : "s"} you ruled a moment ago ${gone === 1 ? "is" : "are"} on Reviewed now; this page catches up in a few seconds.`); }
  }
  // Rulings in the activity log that never reached GitHub (a server's push failed): owner and lead.
  async function lostRulingsCard() {
    let lost; try { lost = await api("GET", "/api/lost"); } catch { return; }
    if (!lost.length) return;
    const redo = lost.filter((l) => l.decision === "modify"), auto = lost.length - redo.length;
    const box = el("div", { class: "card", style: "margin:14px 0;border-left:4px solid var(--warn)" },
      el("h3", {}, `${lost.length} ruling${lost.length === 1 ? "" : "s"} did not reach GitHub`),
      el("p", { class: "small" }, "These were clicked on the portal but not saved to the repository, so the questions came back to To rule. Accept and Reject can be recorded again here, under the reviewer who made them (their notes were not kept). A Modify needs its change again: open the question and modify it once more."),
      el("ul", { class: "small" }, lost.slice(0, 60).map((l) => el("li", {}, `${l.chapter_label} · `, el("code", {}, l.item_id), ` · ${l.criterion_id} · `, el("b", {}, l.decision), ` by ${l.who_id} on ${l.when.slice(0, 10)}${l.decision === "modify" ? " · redo by hand" : ""}`))));
    if (auto) box.append(el("p", {}, button(`Record the ${auto} Accept/Reject ruling${auto === 1 ? "" : "s"} again`, async () => {
      const j = await api("POST", "/api/lost/reapply");
      toast(`Recorded ${j.recorded} ruling${j.recorded === 1 ? "" : "s"} again. The pages update in a few seconds.`);
      setTimeout(() => location.reload(), 6000);
    }, "primary")));
    const h1 = $("main h1"); if (h1) h1.after(box);
  }
  // Show a ruling at once and move the question if it is now fully ruled; the server saves it
  // meanwhile. If the server refuses, everything is put back as it was.
  function ruleNow(d, decision, text, send, { edited } = {}) {
    const art = d.closest("article.rq");
    const act = $(".act", d); if (act) act.remove();
    d.dataset.open = "0";
    const line = ruledLine(decision, text); d.append(line);
    // Accepting "Beyond the ICMAI material" defers the question's other open findings (the server does the same).
    const beyond = decision === "accept" && d.dataset.kind === "syllabus";
    const deferred = beyond && art ? $$(".rdec[data-open='1']", art).map((o) => {
      const oact = $(".act", o); if (oact) oact.remove();
      o.dataset.open = "0"; const oline = ruledLine("defer"); o.append(oline);
      return { o, oact, oline };
    }) : [];
    const moved = !!art && !$(".rdec[data-open='1']", art);
    const parent = art?.parentNode, next = art?.nextSibling;
    if (moved) { art.classList.add("leaving"); setTimeout(() => { if (art.classList.contains("leaving")) art.remove(); }, 380); progress(1); }
    const restore = () => {
      line.remove(); d.dataset.open = "1";
      if (act) d.append(act); else wireRulings([d]);
      for (const { o, oact, oline } of deferred) { oline.remove(); o.dataset.open = "1"; if (oact) o.append(oact); else wireRulings([o]); }
      if (moved) { art.classList.remove("leaving"); if (!art.isConnected) parent.insertBefore(art, next && next.isConnected ? next : null); progress(-1); }
      refilter();
    };
    const undo = async () => {
      try { await api("POST", "/api/reopen", { round: d.dataset.round, ids: [d.dataset.dec] }); restore(); toast(edited ? "Ruling undone. The edit to the question stays." : "Ruling undone; the question is back on this page."); }
      catch (e) { toast(`Could not undo: ${e.message}`, { bad: true }); }
    };
    const left = art ? $$(".rdec[data-open='1']", art).length : 0;
    refilter();
    send().then(
      () => toast(beyond
        ? `Accepted as beyond the ICMAI material${deferred.length ? `; ${deferred.length} other finding${deferred.length === 1 ? "" : "s"} deferred` : ""}. The question moved to Reviewed.`
        : moved ? `${label(decision)}. The question moved to Reviewed.` : `${label(decision)}. ${left} more finding${left === 1 ? "" : "s"} on this question.`, { undo }),
      (e) => { restore(); toast(`Not saved: ${e.message || e}`, { bad: true }); });
  }
  // ---- Remove a question from the question bank ------------------------------------------------
  // To rule: "Remove from question bank" asks for a reason, rules the question's open findings
  // "remove" and moves it to Reviewed. Function declarations only (pages return before this runs).
  function wireRemove(arts) {
    for (const art of arts) {
      const id = art.dataset.qid;
      if (!id || $("button.rmq", art) || !$(".rdec[data-open='1']", art)) continue;
      const b = el("button", { class: "rmq" }, "🗑 Remove from question bank");
      b.onclick = () => askRemove(art, id);
      $("header", art).append(b);
    }
  }
  function askRemove(art, id) {
    const reason = prompt(`Why should ${id} be removed from the question bank? It moves to Reviewed, where the removal is approved.`);
    if (reason === null) return;
    if (!reason.trim()) { toast("A reason is needed to remove a question.", { bad: true }); return; }
    const open = $$(".rdec[data-open='1']", art);
    const undoState = open.map((d) => { const act = $(".act", d); if (act) act.remove(); d.dataset.open = "0"; const line = ruledLine("remove", reason.trim()); d.append(line); return { d, act, line }; });
    const parent = art.parentNode, next = art.nextSibling;
    art.classList.add("leaving"); setTimeout(() => { if (art.classList.contains("leaving")) art.remove(); }, 380); progress(1);
    const restore = () => {
      for (const { d, act, line } of undoState) { line.remove(); d.dataset.open = "1"; if (act) d.append(act); else wireRulings([d]); }
      art.classList.remove("leaving"); if (!art.isConnected) parent.insertBefore(art, next && next.isConnected ? next : null); progress(-1);
    };
    api("POST", "/api/remove/request", { chapter: art.dataset.chapter, id, reason: reason.trim() }).then(
      (j) => toast(`${id} moved to Reviewed for its removal to be approved.`, { undo: async () => {
        try { await reopenAll(j.ruled); restore(); toast("Removal request undone; the question is back on this page."); }
        catch (e) { toast(`Could not undo: ${e.message}`, { bad: true }); }
      } }),
      (e) => { restore(); toast(`Not saved: ${e.message || e}`, { bad: true }); });
  }
  // ---- Move a to-rule question to another module of the same subject ---------------------------
  // To rule: "Move to another module" opens a small window with the subject, the current module,
  // the question number and the modules of the same subject. Only the question's place changes;
  // its open findings go with it and are ruled on the new module's To rule page.
  function loadChapterList() { return (loadChapterList.cache ||= fetch("/review/chapters.json").then((r) => r.json())); }
  function wireMove(arts) {
    for (const art of arts) {
      const id = art.dataset.qid;
      if (!id || $("button.mvq", art) || !$(".rdec[data-open='1']", art)) continue;
      const b = el("button", { class: "mvq", title: "Shift this question to another module of the same subject. The question itself is not changed." }, "⇄ Move to another module");
      b.onclick = () => askMove(art, id);
      const rm = $("button.rmq", art);
      if (rm) rm.after(b); else $("header", art).append(b);
    }
  }
  async function askMove(art, id) {
    const [level, subject, ...rest] = (art.dataset.chapter || "").split("|");
    const chapter = rest.join("|");
    let list;
    try { list = (await loadChapterList()).filter((c) => c[0] === level && c[1] === subject); }
    catch (e) { toast(`Could not load the modules: ${e.message}`, { bad: true }); return; }
    if (!document.getElementById("mvq-css")) document.head.append(el("style", { id: "mvq-css" }, `
      button.mvq{color:var(--blue,#2f55d4);border-color:var(--blue,#2f55d4)}
      .mvq-ov{position:fixed;inset:0;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;z-index:1000;padding:16px}
      .mvq-box{background:var(--card,#fff);color:var(--ink,#1d2433);border-radius:12px;width:min(540px,100%);padding:20px 22px;box-shadow:0 18px 50px rgba(0,0,0,.3)}
      .mvq-box h3{margin:0 0 12px}.mvq-box dl{display:grid;grid-template-columns:150px 1fr;gap:6px 12px;margin:0 0 12px}
      .mvq-box dt{color:var(--muted,#667085)}.mvq-box dd{margin:0;font-weight:600}
      .mvq-box select{width:100%;font:inherit;padding:6px 8px}.mvq-box .mvq-prev{margin:12px 0;padding:8px 10px;background:var(--soft,#f4f6fa);border-radius:8px;min-height:2.4em}
      .mvq-box .mvq-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}`));
    const qno = art.dataset.qno ? `Q${art.dataset.qno}` : "";
    const sel = el("select", {}, el("option", { value: "" }, "Select a module…"),
      list.map((c) => [c[4] || `${c[0]}|${c[1]}|${c[2]}`, c[2]]).filter(([k]) => k !== art.dataset.chapter).map(([k, label]) => el("option", { value: k }, label)));
    const prev = el("div", { class: "mvq-prev small" }, "Choose the module this question belongs to.");
    const ov = el("div", { class: "mvq-ov" });
    const close = () => { ov.remove(); document.removeEventListener("keydown", esc); };
    const esc = (e) => { if (e.key === "Escape") close(); };
    const go = button("Move question", async () => {
      const to = sel.value; if (!to) return;
      let j;
      try { j = await api("POST", "/api/move", { id, to }); }
      catch (e) { prev.textContent = `Not moved: ${e.message}`; return; }
      close();
      art.classList.add("leaving"); setTimeout(() => art.remove(), 380);
      const left = $("#q-left"), tot = $(".rprog");
      if (left) left.textContent = Math.max(0, Number(left.textContent || 0) - 1);
      if (tot) tot.dataset.total = Math.max(0, Number(tot.dataset.total || 0) - 1);
      refilter();
      toast(`${qno || id} moved to ${j.to.chapter}. The question is unchanged; its findings are ruled there now (the page there updates in a minute).`);
    }, "primary");
    go.disabled = true;
    sel.onchange = () => { go.disabled = !sel.value; prev.textContent = sel.value ? `${qno || id} will move from ${chapter} to ${sel.selectedOptions[0].textContent}. Only its module changes: the question, options, answer and explanation stay as they are.` : "Choose the module this question belongs to."; };
    ov.onclick = (e) => { if (e.target === ov) close(); };
    document.addEventListener("keydown", esc);
    ov.append(el("div", { class: "mvq-box", role: "dialog", "aria-modal": "true" },
      el("h3", {}, "Move question to another module"),
      el("dl", {}, el("dt", {}, "Subject"), el("dd", {}, `${level} – ${subject}`),
        el("dt", {}, "Current module"), el("dd", {}, chapter),
        el("dt", {}, "Question"), el("dd", {}, `${qno ? `${qno} · ` : ""}${id}`)),
      el("label", { class: "small" }, "New module"), sel, prev,
      el("div", { class: "mvq-foot" }, el("button", { onclick: close }, "Cancel"), go)));
    document.body.append(ov);
    sel.focus();
  }
  function reopenAll(ruled) {
    const byRound = new Map();
    for (const { round, dec } of ruled) (byRound.get(round) || byRound.set(round, []).get(round)).push(dec);
    return Promise.all([...byRound].map(([round, ids]) => api("POST", "/api/reopen", { round, ids })));
  }
  // Reviewed: approve the removal (the question leaves the question bank) or keep the question.
  function wireRemoval(banners) {
    for (const b of banners) {
      const id = b.dataset.qid, art = b.closest("article.rq");
      const ruled = (b.dataset.ids || "").split(",").filter(Boolean).map((x) => { const [round, dec] = x.split(":"); return { round, dec }; });
      const leave = (text) => { if (art) { art.classList.add("leaving"); setTimeout(() => art.remove(), 380); } set($("#nav-rev"), -1); toast(text); };
      const bar = el("div", { class: "act" },
        button("✓ Approve removal", async () => {
          if (!confirm(`Remove ${id} from the question bank? Its record is kept, but it leaves every question set.`)) return;
          await api("POST", "/api/remove/approve", { id });
          leave(`${id} is removed from the question bank.`);
        }, "primary"),
        button("Keep the question", async () => {
          await reopenAll(ruled);
          leave(`${id} is kept and back on To rule.`);
        }));
      b.append(bar);
    }
    function set(x, d) { if (x) x.textContent = Math.max(0, Number(x.textContent || 0) + d); }
  }
  // Reviewed: accept or reject a question Claude moved to another module or level, or removed.
  function wireRelocation(cards) {
    for (const c of cards) {
      const id = c.dataset.qid, removal = c.dataset.kind === "remove";
      const done = (tag, text) => { bar.remove(); const s = $(".reloc-what .small", c); if (s) s.innerHTML = tag; toast(text); };
      const bar = el("div", { class: "act" },
        button(removal ? "✓ Accept the removal" : "✓ Accept the move", async () => {
          if (removal && !confirm(`Remove ${id} from the question bank? Its record is kept, and its open findings are closed.`)) return;
          await api("POST", "/api/relocate", { id, verdict: "accept" });
          done('<span class="tag good">accepted</span>', removal ? `${id} stays out of the question bank.` : `${id} stays in its new module.`);
        }, "primary"),
        button(removal ? "Reject: keep the question" : "Reject: move it back", async () => {
          await api("POST", "/api/relocate", { id, verdict: "reject" });
          done('<span class="tag soft">rejected</span>: back in this module', `${id} is back in this module, exactly as it was.`);
        }));
      c.append(bar);
    }
  }
  // ---- Beyond the ICMAI material: approve where the question goes -----------------------------
  // Approve Claude's suggestion, choose another module of Intermediate or Final, or drop it from
  // every question bank. The card leaves the page once the server has moved or dropped it.
  // Function declarations only (no let/const): the Reviewed page returns before this point runs.
  function loadTargets() { return (loadTargets.cache ||= fetch("/targets.json").then((r) => r.json())); }
  function placeName(to) { return `${to.level} · ${to.subject} · ${to.chapter}`; }
  function wirePlacement(banners) {
    for (const b of banners) {
      const id = b.dataset.qid, art = b.closest("article.rq");
      const suggested = b.dataset.hasSuggestion === "1" ? JSON.parse(b.dataset.suggested || "null") : undefined;
      const bar = el("div", { class: "act placeact" });
      const picker = el("div", { class: "act picker hide" });
      const approve = async (to) => {
        if (to === null && !confirm(`Drop ${id}? It will be in no question bank (its record is kept).`)) return;
        await api("POST", "/api/place/approve", { id, to });
        art.classList.add("leaving"); setTimeout(() => art.remove(), 380);
        const nv = $("#nav-rev"); if (nv) nv.textContent = Math.max(0, Number(nv.textContent) - 1);
        toast(to ? `Moved to ${placeName(to)}. It is now in that question bank.` : "Dropped. The question is in no question bank.");
      };
      if (suggested !== undefined) bar.append(button(suggested ? "✓ Approve: move it there" : "✓ Approve: drop from every bank", () => approve(suggested), "rb accept"));
      else if (me.config.audit_available) bar.append(button("Ask Claude where it belongs", async () => {
        const j = await api("POST", "/api/place/suggest", { id });
        $(".place", b).textContent = j.suggested ? `Claude suggests it belongs to ${placeName(j.suggested)}. ${j.reason || ""}` : `Claude suggests it belongs to no level: drop it. ${j.reason || ""}`;
        b.dataset.hasSuggestion = "1"; b.dataset.suggested = JSON.stringify(j.suggested); bar.remove(); picker.remove(); wirePlacement([b]);
      }, "rb modify"));
      bar.append(
        button(suggested !== undefined ? "Choose another module" : "Choose the module", async () => { await fillPicker(picker, approve); picker.classList.toggle("hide"); }, "rb modify"),
        ...(suggested === null ? [] : [button("Not in any level: drop", () => approve(null), "rb reject")]));
      b.append(bar, picker);
    }
  }
  // Level → subject → module, from the modules of Intermediate and Final.
  async function fillPicker(box, approve) {
    if (box.childElementCount) return;
    const t = await loadTargets();
    const lev = el("select", {}, [...new Set(t.map((x) => x.level))].map((l) => el("option", { value: l }, l)));
    const sub = el("select"), chap = el("select");
    const fillSub = () => { sub.innerHTML = ""; for (const s of [...new Set(t.filter((x) => x.level === lev.value).map((x) => x.subject))]) sub.append(el("option", { value: s }, s)); fillChap(); };
    const fillChap = () => { chap.innerHTML = ""; for (const x of t.filter((x) => x.level === lev.value && x.subject === sub.value)) chap.append(el("option", { value: x.chapter }, x.chapter)); };
    lev.onchange = fillSub; sub.onchange = fillChap; fillSub();
    box.append(lev, sub, chap, button("Move it here", () => approve({ level: lev.value, subject: sub.value, chapter: chap.value }), "rb accept"));
  }

  // Reviewed page: clear a ruling; the question goes back to To rule at once.
  function wireReopen(arts) {
    for (const art of arts) {
      if (art.dataset.applied === "1") continue; // the fixes are applied; rulings are final for this stage
      for (const d of $$(".rdec[data-open='0']", art)) {
        const b = el("button", {}, "Change ruling");
        b.onclick = () => {
          const was = ($(".ruled", d) || d).textContent.replace("Change ruling", "").trim().replace(/\s+/g, " ");
          if (!confirm(`Clear this ruling and send the question back to To rule?\n\n${was}\n\nIt then has to be ruled again.`)) return;
          const parent = art.parentNode, next = art.nextSibling;
          art.classList.add("leaving"); setTimeout(() => { if (art.classList.contains("leaving")) art.remove(); }, 380);
          progress(-1);
          api("POST", "/api/reopen", { round: d.dataset.round, ids: [d.dataset.dec] }).then(
            () => toast("Ruling cleared. The question is back on To rule."),
            (e) => { art.classList.remove("leaving"); if (!art.isConnected) parent.insertBefore(art, next && next.isConnected ? next : null); progress(1); toast(`Not changed: ${e.message}`, { bad: true }); });
        };
        ($(".ruled", d) || d).append(b);
      }
    }
  }

  // ---- Edit a question where it is shown: saved at once ----------------------------------------
  function wireEdit(arts) {
    for (const art of arts) {
      const id = art.dataset.qid;
      if (!id || $("button.editq", art)) continue;
      const b = button("Edit", () => openEditor(art, id), "editq");
      $("header", art).append(b);
      diffSwitch(art, id);
    }
  }
  // Easy / Medium / Hard switch on the card header. One click saves the new difficulty. If the
  // question has an open "Difficulty level" finding, that finding is ruled Modify in the same step.
  function diffSwitch(art, id) {
    const tag = $(".qdiff", art);
    if (!tag || $(".dseg", art)) return;
    const NAMES = { 1: "Easy", 2: "Medium", 3: "Hard" };
    let cur = Number(tag.dataset.d);
    const seg = el("span", { class: "dseg", title: "Difficulty: click to change" });
    const paint = () => [...seg.children].forEach((b, i) => b.classList.toggle("on", i + 1 === cur));
    for (const n of [1, 2, 3]) {
      const b = el("button", { type: "button" }, NAMES[n]);
      b.onclick = async () => {
        if (n === cur) return;
        // One click used to save at once; a stray click while reading changed a question. Ask first.
        if (!confirm(`Change the difficulty of ${id} from ${NAMES[cur]} to ${NAMES[n]}?\n\nThis is saved at once under your name.`)) return;
        const before = cur;
        const fd = $(".rdec[data-open='1'][data-kind='difficulty']", art);
        cur = n; paint();
        const body = { id, fields: { difficulty: n }, reason: `Difficulty set to ${NAMES[n]}`, modify: fd ? { round: fd.dataset.round, dec: fd.dataset.dec } : undefined };
        if (fd) {
          ruleNow(fd, "modify", `difficulty set to ${NAMES[n]}`, () => api("POST", "/api/edit", body).catch((e) => { cur = before; paint(); throw e; }), { edited: true });
          return;
        }
        try { await api("POST", "/api/edit", body); toast(`${id}: difficulty set to ${NAMES[n]}.`); }
        catch (e) { cur = before; paint(); toast(`Not saved: ${e.message || e}`, { bad: true }); }
      };
      seg.append(b);
    }
    paint();
    tag.replaceWith(seg);
  }
  if (acting && !me.config.read_only) wireEdit($$("article.q"));
  // The order the options are shown in on this card (To rule keeps the model's letters).
  function shownOrder(art, q) {
    const lis = $$("ul.opts > li", art);
    if (lis.length === q.options.length && lis.every((li) => li.dataset.i != null)) return lis.map((li) => ({ i: Number(li.dataset.i), label: li.dataset.label }));
    return q.options.map((_, i) => ({ i, label: null }));
  }
  function viewParts(art) { return [$(".stem", art), $("ul.opts", art), $(".ansline", art), $(".soldet", art) || $(".sol", art), $(".solp", art)?.closest("details")].filter(Boolean); }
  async function openEditor(art, id, opt = {}) {
    const DIFF = { 1: "Easy", 2: "Medium", 3: "Hard" };
    const mod = opt.modify; // the finding (.rdec) this edit answers, from the Modify button
    if ($(".editor", art)) { $(".editor", art).remove(); viewParts(art).forEach((x) => (x.style.display = "")); }
    const { question: q } = await api("GET", `/api/question?id=${encodeURIComponent(id)}`);
    const order = shownOrder(art, q);
    const f = el("form", { class: "editor" });
    const stem = el("textarea", { rows: 3 }, q.stem);
    const opts = order.map(({ i, label }, n) => {
      const o = q.options[i];
      return { i, label: label || String.fromCharCode(65 + n),
        text: el("textarea", { rows: 2 }, o.text), why: el("textarea", { rows: 2 }, o.why || ""), mis: el("input", { type: "text", value: o.misconception || "", placeholder: "misconception (wrong options)" }),
        correct: el("input", { type: "radio", name: `key-${id}`, checked: !!o.correct }) };
    });
    const sol = el("textarea", { rows: 4 }, q.solution || "");
    const diff = el("select", {}, [1, 2, 3].map((n) => el("option", { value: n, selected: q.difficulty === n }, DIFF[n])));
    const concept = el("input", { type: "text", value: q.concept_id || "" });
    const reason = el("input", { type: "text", placeholder: mod ? "What you changed (optional)" : "Why this change (optional)", style: "width:100%" });
    const box = el("div", { class: "msg" });
    const fixEl = mod && $(".fix", mod);
    const fix = fixEl ? `Suggested fix: ${[...fixEl.childNodes].filter((n) => !n.classList?.contains("flabel")).map((n) => n.textContent).join("").trim()}` : "";
    f.append(el("h4", {}, mod ? `Modify ${id}: make the change yourself` : `Edit ${id}`));
    if (mod) f.append(el("p", { class: "small" }, $("p", mod)?.textContent || "", fix ? el("br") : null, fix || ""));
    f.append(el("label", {}, "Question", stem));
    for (const o of opts) f.append(el("div", { class: "optrow" }, el("label", { class: "key" }, o.correct, " correct"), el("label", {}, `Option ${o.label}`, o.text), el("label", {}, "Why", o.why), o.mis));
    f.append(el("label", {}, "Solution", sol), el("div", { class: "row" }, el("label", {}, "Difficulty ", diff), el("label", {}, "Concept id ", concept)), reason, box);
    const hidden = viewParts(art);
    const close = () => { f.remove(); hidden.forEach((x) => (x.style.display = "")); };
    const save = button("Save", async () => {
      const options = q.options.map((o) => ({ ...o }));
      for (const o of opts) {
        const c = o.correct.checked;
        options[o.i] = { ...q.options[o.i], text: o.text.value.trim(), why: o.why.value.trim(), correct: c, misconception: c ? undefined : o.mis.value.trim() };
        if (c) delete options[o.i].misconception;
      }
      const fields = { stem: stem.value.trim(), options, solution: sol.value.trim(), difficulty: Number(diff.value), concept_id: concept.value.trim() };
      // The usual mistakes are caught here, before anything is sent.
      const wrongs = [];
      if (!fields.stem) wrongs.push("The question is empty.");
      if (options.filter((o) => o.correct).length !== 1) wrongs.push("Tick exactly one correct option.");
      for (const o of opts) {
        const x = options[o.i];
        if (!x.text || !x.why) wrongs.push(`Option ${o.label} needs its text and a why.`);
        else if (!x.correct && !x.misconception) wrongs.push(`Option ${o.label} is wrong, so it needs a misconception.`);
      }
      const plain = (x) => JSON.stringify([x.stem, x.solution || "", x.difficulty, x.concept_id || "", x.options.map((o) => [o.text, o.why || "", !!o.correct, o.correct ? "" : o.misconception || ""])]);
      if (!wrongs.length && plain(fields) === plain(q)) wrongs.push(mod ? "Nothing is changed yet. Change the question, or use Accept or Reject instead." : "Nothing is changed yet.");
      if (wrongs.length) { box.textContent = wrongs.join(" "); box.className = "msg bad"; return; }
      const body = { id, fields, reason: reason.value.trim(), modify: mod ? { round: mod.dataset.round, dec: mod.dataset.dec } : undefined };
      if (mod) {
        // Like Accept and Reject: the card moves at once and the server saves meanwhile. If it
        // refuses, the card comes back with the editor open and the changes still in it.
        close();
        renderQ(art, { ...q, ...fields });
        ruleNow(mod, "modify", "changed in the question", () => api("POST", "/api/edit", body).catch((e) => {
          renderQ(art, q); $(".justnow", art)?.remove();
          hidden.forEach((x) => (x.style.display = "none"));
          $("header", art).after(f);
          box.textContent = e.message || String(e); box.className = "msg bad";
          throw e;
        }), { edited: true });
        return;
      }
      try {
        const j = await api("POST", "/api/edit", body);
        close();
        renderQ(art, j.question || { ...q, ...fields });
        note(`Saved ${id}${j.commit ? ` (${j.commit.slice(0, 7)})` : ""}.${j.push_error ? " Saved here; the push to GitHub will be retried." : ""}`);
        if ($("#props")) renderProposals();
      } catch (e) { fail(e, box); }
    }, "primary");
    if (mod) save.textContent = save.dataset.label = "Save and mark as Modified";
    f.append(el("div", { class: "row" }, save, el("button", { type: "button", onclick: close }, "Cancel")));
    f.onsubmit = (e) => e.preventDefault();
    hidden.forEach((x) => (x.style.display = "none"));
    $("header", art).after(f);
    stem.focus();
  }
  // Show the saved question on its card, keeping the option order and letters the card had.
  function renderQ(art, q) {
    const order = shownOrder(art, q);
    const s = $(".stem", art); if (s) s.textContent = q.stem;
    const ul = $("ul.opts", art);
    if (ul) {
      // Module pages use the plain "A." style (now also with the list's letters); keep whichever style the card had.
      const plainStyle = !!$("b.oltr", ul);
      ul.innerHTML = "";
      for (const { i, label } of order) {
        const o = q.options[i];
        const why = el("span", { class: "why" }, o.misconception ? el("i", {}, `${o.misconception}. `) : null, o.why || "");
        ul.append(label && !plainStyle
          ? el("li", { class: o.correct ? "ok" : "", "data-i": i, "data-label": label }, el("span", { class: "ol" }, label), el("div", { class: "ot" }, o.text, o.correct ? el("span", { class: "tag good" }, "Answer") : null, why))
          : el("li", label ? { class: o.correct ? "ok" : "", "data-i": i, "data-label": label } : { class: o.correct ? "ok" : "" }, el("b", { class: "oltr" }, `${label || String.fromCharCode(65 + i)}.`), " ", o.text, o.correct ? el("span", { class: "tag good" }, "key") : null, why));
      }
    }
    // The answer line under the options follows the saved key.
    const al = $(".ansline b", art);
    if (al) al.textContent = order.filter(({ i }) => q.options[i].correct).map(({ i, label }) => label || String.fromCharCode(65 + i)).join(", ") || "not marked";
    const sol = $(".sol", art); if (sol) sol.textContent = q.solution || "";
    const solp = $(".solp", art); if (solp) solp.textContent = q.solution || "";
    const head = $("header", art);
    if (head && !$(".tag.justnow", head)) head.append(el("span", { class: "tag good justnow" }, "edited just now"));
    art.classList.add("edited"); setTimeout(() => art.classList.remove("edited"), 1500);
  }

  // ---- Proposed changes and jobs ----------------------------------------------------------
  const side = el("div", { id: "side" });
  msg.after(side);
  // Opened for one question (?one=, the Module review side panel): only that question's edits,
  // and whether each still stands. Otherwise the module's latest edits.
  const oneQ = (() => { const m = /[?&]one=([^&#]+)/.exec(location.search); return m ? decodeURIComponent(m[1]) : null; })();
  const istStamp = (iso) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) + " IST";
  const personName = (id) => (id ? id[0].toUpperCase() + id.slice(1) : "?");
  async function renderProposals() {
    let list, current = null;
    if (oneQ) { const j = await api("GET", `/api/question?id=${encodeURIComponent(oneQ)}`); list = j.proposals || []; current = j.question; }
    else list = await api("GET", `/api/proposals?chapter=${encodeURIComponent(key)}`);
    list = list.filter((p) => p.status !== "withdrawn");
    let box = $("#props");
    if (!box) { box = el("div", { id: "props" }); side.append(box); }
    box.innerHTML = "";
    const pend = list.filter((p) => p.status === "pending");
    if (!list.length) return;
    box.append(el("h3", {}, oneQ ? "Edits by reviewers on this question" : `Edits by reviewers in this module${pend.length ? ` · ${pend.length} waiting` : ""}`));
    for (const p of list.slice(0, 30)) {
      const since = current && p.status === "applied" && Object.entries(p.fields).some(([k, v]) => JSON.stringify(current[k]) !== JSON.stringify(v));
      const word = p.status === "pending" ? "waiting" : since ? "changed again since" : p.status === "applied" ? "saved" : p.status;
      const row = el("div", { class: `dec prop ${p.status}` },
        el("div", { class: "h" }, el("a", { href: `#q-${p.question}` }, el("code", {}, p.question)), ` ${Object.keys(p.fields).join(", ")} · by ${personName(p.by_id)} · ${istStamp(p.created)} · `, el("span", { class: `tag ${p.status === "pending" ? "warn" : since ? "soft" : p.status === "applied" ? "good" : "soft"}` }, word)),
        el("div", { class: "small" }, p.reason),
        el("details", {}, el("summary", {}, "Show the change"), el("pre", { class: "small" }, JSON.stringify(p.fields, null, 1))));
      if (p.status === "pending" && acting) row.append(el("div", { class: "act" },
        button("Apply", async () => { const j = await api("POST", "/api/proposals/apply", { id: p.id }); note(`Applied and committed${j.commit ? ` (${j.commit})` : ""}.`); reload(); }, "good"),
        button("Withdraw", async () => { await api("POST", "/api/proposals/withdraw", { id: p.id }); renderProposals(); })));
      box.append(row);
    }
  }
  let timer = null;
  async function watchJobs(force) {
    const jobs = await api("GET", `/api/jobs?chapter=${encodeURIComponent(key)}`);
    let box = $("#jobs");
    if (!box) { box = el("div", { id: "jobs" }); side.prepend(box); }
    box.innerHTML = "";
    const live = jobs.filter((j) => j.status === "running" || j.status === "queued");
    const show = live.length ? live : jobs.slice(0, 1);
    for (const j of show) {
      box.append(el("div", { class: `job ${j.status}` }, el("b", {}, `${j.kind === "audit" ? "Claude audit" : j.kind === "model" ? `${MODEL[j.auditor] || "Model"} run` : "Apply the fixes"} · ${j.status}`), ` · started ${j.started.slice(11, 16)} by ${j.by}`,
        el("div", { class: "small" }, j.steps.map((s) => el("div", {}, s))), j.error ? el("div", { class: "msg bad" }, j.error) : null));
    }
    if (live.length) { timer = setTimeout(() => watchJobs(), 5000); }
    else if (timer || force) { timer = null; if (jobs[0] && jobs[0].finished && Date.now() - Date.parse(jobs[0].finished) < 20000) reload(); }
  }
  await renderProposals();
  await watchJobs();

  // ---- Beyond ICMAI page -------------------------------------------------------------------
  function beyondPage() {
    if (me.config.read_only) return;
    const msg = el("div", { class: "msg" });
    $("#beyond").before(msg);
    const shown = (r, decision) => {
      r.dataset.open = "0";
      const cell = $(".rul", r);
      cell.textContent = "";
      cell.append(el("b", {}, decision), ` by ${me.user.id} just now`);
    };
    // Rows → one request, grouped by round. The server rules only findings still open.
    const rule = async (rows, decision, why) => {
      const byRound = new Map();
      for (const r of rows) (byRound.get(r.dataset.round) || byRound.set(r.dataset.round, []).get(r.dataset.round)).push(r.dataset.dec);
      const j = await api("POST", "/api/decide-many", { batches: [...byRound].map(([round, ids]) => ({ round, ids })), decision, note: why });
      rows.forEach((r) => shown(r, decision));
      note(`Recorded ${j.recorded} ruling(s) in ${j.rounds} round(s).${j.push_error ? " Saved here; the push to GitHub will be retried." : ""}`, msg);
      return j;
    };
    for (const sec of $$("section.grp")) {
      const group = sec.dataset.group;
      const keepNote = sec.dataset.keepNote ? `${sec.dataset.keepNote} (Beyond ICMAI sort)` : "";
      const title = $("h2", sec).textContent.replace(/\s*\(.*$/, "");
      const open = () => $$("tr.srt[data-open='1']", sec).filter((r) => canAct(r.dataset.chapter));
      if (keepNote && open().length) {
        $(".grpbar", sec).append(button(`Keep all ${open().length} open questions in this group`, async () => {
          const list = open();
          if (!list.length) return;
          if (!confirm(`Keep all ${list.length} open questions in "${title}"?\n\nThis records a reject of each SYL-01 flag in your name, with the note:\n"${keepNote}"\n\nRulings already made are not changed.`)) return;
          await rule(list, "reject", keepNote);
          $(".grpbar", sec).textContent = "";
        }, "primary"));
      }
      for (const r of open()) {
        const act = el("div", { class: "act" });
        const keep = group === "new-knowledge" ? ["Keep as extra practice", "Kept as extra practice beyond the ICMAI material (Beyond ICMAI sort)"] : ["Keep", keepNote];
        act.append(button(keep[0], async () => { await rule([r], "reject", keep[1]); }));
        if (group === "new-knowledge") act.append(button("Accept: beyond ICMAI (leave for Intermediate or Final)", async () => { await rule([r], "accept", ""); }, "good"));
        $(".rul", r).append(act);
      }
    }
  }

  // ---- Team page --------------------------------------------------------------------------
  async function teamPage() {
    const root = $("#team");
    if (!isLead) { root.textContent = "Only the owner and the Academic Lead manage the team."; return; }
    const [team, ledger] = await Promise.all([api("GET", "/api/team"), fetch("/ledger.json").then((r) => r.json())]);
    root.innerHTML = "";
    const m = el("div", { id: "act-msg", class: "msg" });
    root.append(m);
    // Users
    root.append(el("h2", {}, "People"));
    const t = el("table", {}, el("thead", {}, el("tr", {}, ["Email", "Name", "Id (used on rulings)", "Role", ""].map((h) => el("th", {}, h)))));
    const tb = el("tbody");
    for (const u of team.users.sort((a, b) => a.email.localeCompare(b.email))) {
      tb.append(el("tr", {}, el("td", {}, u.email), el("td", {}, u.name), el("td", {}, el("code", {}, u.id)), el("td", {}, u.role),
        el("td", {}, role === "owner" && u.email !== me.user.email ? button("Remove", async () => { if (!confirm(`Remove ${u.email}?`)) return; await api("DELETE", `/api/users?email=${encodeURIComponent(u.email)}`); location.reload(); }) : "")));
    }
    t.append(tb); root.append(t);
    if (role === "owner") {
      const email = el("input", { type: "email", placeholder: "email", required: true }), name = el("input", { type: "text", placeholder: "name" }), id = el("input", { type: "text", placeholder: "short id, e.g. radhika" });
      const r = el("select", {}, ["reviewer", "lead", "viewer", "owner"].map((x) => el("option", { value: x }, x)));
      root.append(el("div", { class: "row" }, email, name, id, r, button("Add", async () => { const j = await api("POST", "/api/users", { email: email.value, name: name.value, id: id.value, role: r.value }); note(`Added ${j.email}. Google access: ${j.door}.`); setTimeout(() => location.reload(), 1500); }, "primary")),
      el("p", { class: "small muted" }, me.config.iap_managed ? "Adding a person here also lets their Google account through Google's sign-in door; removing them revokes it." : "On this copy, Google's sign-in door is not managed from here."));
    }
    // Assignments
    root.append(el("h2", {}, "Module assignments"), el("p", { class: "small" }, "Tick who reviews each module. A reviewer acts only on modules ticked for them. The owner and the Academic Lead act anywhere."));
    const reviewers = team.users.filter((u) => u.role === "reviewer" || u.role === "lead");
    const at = el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, "Module"), el("th", {}, "Status"), ...reviewers.map((u) => el("th", {}, u.name || u.id)), el("th", {}, ""))));
    const atb = el("tbody");
    for (const ch of ledger.chapters.filter((c) => c.active)) {
      const cur = team.assignments[ch.key] || [];
      const boxes = reviewers.map((u) => el("input", { type: "checkbox", checked: cur.includes(u.email), value: u.email }));
      atb.append(el("tr", {}, el("td", {}, el("a", { href: `/chapters/${slugOf(ch.key)}.html` }, `${ch.subject} · ${ch.chapter}`)), el("td", {}, ch.status), ...boxes.map((b) => el("td", {}, b)),
        el("td", {}, button("Save", async () => { await api("POST", "/api/assign", { chapter: ch.key, emails: boxes.filter((b) => b.checked).map((b) => b.value) }); note(`Saved ${ch.subject} ${ch.chapter_no}.`); }))));
    }
    at.append(atb); root.append(at);
    // Log
    root.append(el("h2", {}, "Recent actions"));
    const lt = el("table", {}, el("thead", {}, el("tr", {}, ["When", "Who", "Action", "Module", "Detail"].map((h) => el("th", {}, h)))), el("tbody", {}, team.log.map((l) => el("tr", {}, el("td", { class: "small" }, l.when.replace("T", " ").slice(0, 16)), el("td", {}, l.who_id || l.who), el("td", {}, l.action), el("td", { class: "small" }, l.chapter.split("|").slice(1).join(" · ")), el("td", { class: "small" }, l.detail)))));
    root.append(lt);
  }
})();
