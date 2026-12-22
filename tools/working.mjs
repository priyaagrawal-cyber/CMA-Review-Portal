// Step-by-step and tabular solutions ("working") for numerical questions.
//
// A question that involves working may carry, next to its short `solution`:
//
//   "working": { "blocks": [
//     { "type": "given",   "items": ["Opening value = ₹1,00,000", "n = 2 years"] },
//     { "type": "formula", "text": "CAGR = (Closing ÷ Opening)^(1/n) − 1" },
//     { "type": "step",    "text": "Closing ÷ Opening = 1,21,000 ÷ 1,00,000 = 1.21", "calc": "121000/100000", "value": 1.21 },
//     { "type": "table",   "caption": "Journal entry", "head": ["Particulars", "Dr (₹)", "Cr (₹)"],
//                          "align": ["l", "r", "r"], "rows": [["Cash A/c Dr.", "50,000", ""], ["  To Sales A/c", "", "50,000"]] },
//     { "type": "note",    "text": "Interest is for 6 months only." },
//     { "type": "answer",  "text": "CAGR = 10% a year", "value": 10 }
//   ] }
//
// Steps are numbered when shown. `calc` (optional) is plain arithmetic the program recomputes and
// compares with `value`; the answer's `value` (optional) must appear among the numbers of the
// correct option. The short `solution` stays, so a site that does not show `working` still works.

const TYPES = new Set(["given", "formula", "step", "table", "note", "answer"]);
const SAFE = /^[0-9.\s+\-*/()^,]*(?:(?:sqrt|ln|log10|exp|pow|abs)\s*\([0-9.\s+\-*/()^,a-z0-9]*\)[0-9.\s+\-*/()^,]*)*$/;

export function evalCalc(expr) {
  const s = String(expr).replace(/,(?=\d{2,3}\b)/g, "").replace(/\^/g, "**");
  if (!SAFE.test(String(expr).replace(/,(?=\d{2,3}\b)/g, ""))) throw new Error(`calc has characters other than arithmetic: ${expr}`);
  const f = new Function("sqrt", "ln", "log10", "exp", "pow", "abs", `return (${s});`);
  return f(Math.sqrt, Math.log, Math.log10, Math.exp, Math.pow, Math.abs);
}

const close = (a, b) => Math.abs(a - b) <= Math.max(0.005 * Math.abs(b), 0.011);
const numbersIn = (t) => (String(t).replace(/[−–]/g, "-").match(/-?\d[\d,]*(?:\.\d+)?/g) || []).map((x) => Number(x.replace(/,/g, "")));

export function workingProblems(it) {
  const w = it.working;
  if (w === undefined) return [];
  const e = [];
  if (!w || !Array.isArray(w.blocks) || w.blocks.length < 2) return ["working must have a blocks list with at least 2 blocks"];
  const answers = w.blocks.filter((b) => b.type === "answer");
  if (answers.length !== 1 || w.blocks[w.blocks.length - 1].type !== "answer") e.push("working must end with exactly one answer block");
  w.blocks.forEach((b, i) => {
    const at = `working block ${i + 1}`;
    if (!TYPES.has(b.type)) return e.push(`${at}: unknown type "${b.type}"`);
    if (b.type === "given" && !(Array.isArray(b.items) && b.items.length)) e.push(`${at}: given needs items`);
    if (["formula", "step", "note", "answer"].includes(b.type) && !b.text) e.push(`${at}: ${b.type} needs text`);
    if (b.type === "table") {
      if (!Array.isArray(b.head) || !b.head.length || !Array.isArray(b.rows) || !b.rows.length) e.push(`${at}: table needs head and rows`);
      else if (b.rows.some((r) => !Array.isArray(r) || r.length !== b.head.length)) e.push(`${at}: every table row needs ${b.head.length} cells`);
    }
    if (b.calc !== undefined) {
      try {
        const v = evalCalc(b.calc);
        if (typeof b.value !== "number") e.push(`${at}: calc given without a numeric value`);
        else if (!close(v, b.value)) e.push(`${at}: ${b.calc} = ${+v.toFixed(4)}, not ${b.value}`);
      } catch (err) { e.push(`${at}: ${err.message}`); }
    }
  });
  const a = answers[0], correct = (it.options || []).find((o) => o.correct);
  if (a && typeof a.value === "number" && correct && !numbersIn(correct.text).some((n) => close(n, a.value)))
    e.push(`working answer ${a.value} is not in the correct option "${correct.text}"`);
  return e;
}

export const WORKING_CSS = `.work{font-size:.9rem;margin:8px 0}.work ol{margin:4px 0 4px 20px;padding:0}.work li{margin:2px 0}
.work .wg,.work .wf,.work .wn{margin:4px 0}.work .wa{font-weight:700;margin-top:6px}.work table{border-collapse:collapse;margin:6px 0;font-size:.86rem}
.work th,.work td{border:1px solid var(--line);padding:3px 8px}.work td.r,.work th.r{text-align:right}.work caption{text-align:left;font-weight:600;padding:2px 0}
.mx sup{font-size:.72em}.mx .il{display:inline-flex;flex-direction:column;font-size:.68em;line-height:1.05;vertical-align:middle;margin:0 2px 0 1px;text-align:left}
.mx .il sup,.mx .il sub{font-size:1em;vertical-align:baseline}
.mx .iw{display:inline-flex;align-items:center;vertical-align:middle;margin:0 .1em}.mx .int{font-family:"Cambria Math","Times New Roman",serif;font-size:1.8em;line-height:1;font-style:normal}.mx .ilint{display:inline-flex;flex-direction:column;justify-content:space-between;font-size:.65em;line-height:1;height:2.5em;margin-left:-.22em}.mx .ilint .up{margin-left:.3em}.mx .ilint .lo{margin-left:-.18em}`;

// Maths as it is printed, from plain text that stays readable anywhere:
//   a^(1/n) → a with "1/n" raised   x^3 → x³ (raised)   ^{…} → raised   _{a}^{b} → limits a (below) and b (above),
//   e.g. "∫_{0}^{2} 3x² dx" or "[x³]_{0}^{2}". The stored text keeps "^"; only the display changes.
function raisedGroup(s, i) {
  // s[i] is "(": return [inner, index after the matching ")"], or null.
  let d = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === "(") d++;
    else if (s[j] === ")" && --d === 0) return [s.slice(i + 1, j), j + 1];
  }
  return null;
}
export function mathHtml(escaped) {
  // After ∫ the limits hug the sign as in print: upper at the top right, lower tucked under the tail (bottom left).
  let s = escaped.replace(/∫_\{([^{}]*)\}\^\{([^{}]*)\}/g, '<span class="iw"><span class="int">∫</span><span class="ilint"><span class="up">$2</span><span class="lo">$1</span></span></span>');
  s = s.replace(/_\{([^{}]*)\}\^\{([^{}]*)\}/g, '<span class="il"><sup>$2</sup><sub>$1</sub></span>');
  s = s.replace(/\^\{([^{}]*)\}/g, "<sup>$1</sup>");
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== "^") { out += s[i]; continue; }
    if (s[i + 1] === "(") {
      const g = raisedGroup(s, i + 1);
      if (g) { out += `<sup>${mathHtml(g[0])}</sup>`; i = g[1] - 1; continue; }
    }
    const m = /^[−\-]?[A-Za-z0-9.]+/.exec(s.slice(i + 1));
    if (m) { out += `<sup>${m[0]}</sup>`; i += m[0].length; continue; }
    out += "^";
  }
  return out;
}

/** HTML for a question's working, or "" when it has none. Steps are numbered across the solution. */
export function renderWorking(it, escPlain) {
  const w = it.working;
  if (!w || !Array.isArray(w.blocks)) return "";
  const esc = (t) => mathHtml(escPlain(t));
  let n = 0, out = "", open = false;
  const close = () => { if (open) { out += "</ol>"; open = false; } };
  for (const b of w.blocks) {
    if (b.type === "step") { if (!open) { out += `<ol start="${n + 1}">`; open = true; } n++; out += `<li>${esc(b.text)}</li>`; continue; }
    close();
    if (b.type === "given") out += `<div class="wg"><b>Given:</b> ${b.items.map(esc).join("; ")}</div>`;
    else if (b.type === "formula") out += `<div class="wf"><b>Formula:</b> ${esc(b.text)}</div>`;
    else if (b.type === "note") out += `<div class="wn"><i>${esc(b.text)}</i></div>`;
    else if (b.type === "answer") out += `<div class="wa">Answer: ${esc(b.text)}</div>`;
    else if (b.type === "table") {
      const al = (i) => ((b.align || [])[i] === "r" ? ' class="r"' : "");
      out += `<table>${b.caption ? `<caption>${esc(b.caption)}</caption>` : ""}<thead><tr>${b.head.map((h, i) => `<th${al(i)}>${esc(h)}</th>`).join("")}</tr></thead><tbody>`
        + b.rows.map((r) => `<tr>${r.map((c, i) => `<td${al(i)}>${esc(c).replace(/^( +)/, (s) => "&nbsp;".repeat(s.length * 2))}</td>`).join("")}</tr>`).join("") + "</tbody></table>";
    }
  }
  close();
  return `<div class="work mx">${out}</div>`;
}
