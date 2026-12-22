// Apply a list of edits to questions, refusing all of them if any one adds a structure problem.
//
//   node tools/browser/edit-questions.mjs <ops.json> [--dry]
//
// ops: [{ id, set?: {field: value}, replace?: [{field, find, with}], opt?: [{i, text?, why?, misconception?}] }]

import { readFileSync, writeFileSync } from "node:fs";
import { ROOT } from "../lib.mjs";
const opsPath = process.argv[2]; process.chdir(ROOT);
const { loadItems } = await import("../lib.mjs");
const { problemsOf } = await import("../checks.mjs");
const ops = JSON.parse(readFileSync(opsPath, "utf8")); const dry = process.argv.includes("--dry");
const items = new Map(loadItems().map((q) => [q.id, q])); let bad = 0; const changed = [];
const byFile = new Map();
for (const op of ops) {
  const cur = items.get(op.id); if (!cur) { console.log(`MISSING ${op.id}`); bad++; continue; }
  const arr = byFile.get(cur.__file) || byFile.set(cur.__file, JSON.parse(readFileSync(cur.__file, "utf8"))).get(cur.__file);
  const q = arr.find((x) => x.id === op.id); const before = JSON.stringify(q);
  const pBefore = problemsOf(q).length;
  for (const [k, v] of Object.entries(op.set || {})) q[k] = v;
  for (const r of op.replace || []) { if (!String(q[r.field]).includes(r.find)) { console.log(`NOT FOUND ${op.id}.${r.field}: ${r.find}`); bad++; continue; } q[r.field] = q[r.field].replace(r.find, r.with); }
  for (const o of op.opt || []) { const t = q.options[o.i]; if (!t) { console.log(`NO OPTION ${op.id}[${o.i}]`); bad++; continue; } if (o.expect && !t.text.startsWith(o.expect)) { console.log(`OPTION MISMATCH ${op.id}[${o.i}]: ${t.text}`); bad++; continue; } for (const k of ["text", "why", "misconception"]) if (o[k] !== undefined) t[k] = o[k]; }
  const p = problemsOf(q); if (p.length > pBefore) { console.log(`PROBLEM ${op.id}: ${p.join("; ")}`); bad++; }
  if (JSON.stringify(q) !== before) changed.push(op.id); else console.log(`UNCHANGED ${op.id}`);
}
if (bad) { console.log(`${bad} problem(s); nothing written`); process.exit(1); }
if (!dry) for (const [f, arr] of byFile) writeFileSync(f, JSON.stringify(arr, null, 2) + "\n", "utf8");
console.log(`${dry ? "dry: " : ""}changed ${[...new Set(changed)].join(",")}`);
