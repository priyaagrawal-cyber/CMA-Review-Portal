// Build materials/index.json, the list of ICMAI study material for each module, from
// syllabus/cma.json. Links and page numbers only; no ICMAI text is stored in Git.
//
//   node tools/cma/materials.mjs        (npm run materials)
//
// ICMAI prints a whole paper as one PDF, so a module's material is a run of pages of its paper's
// PDF ("from" and "to"). The audit tools read the Drive copy named in materials/config.json if it
// is there, else the copy in materials/cache/, else they fetch the PDF from ICMAI and cache it.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, today } from "../lib.mjs";

const syllabus = JSON.parse(readFileSync(join(ROOT, "syllabus", "cma.json"), "utf8"));
const chapters = [];
for (const lvl of syllabus.levels) {
  for (const p of lvl.papers) {
    for (const m of p.lessons) {
      const title = `Module ${m.no}: ${m.title}`;
      chapters.push({
        level: lvl.level, subject: p.title, paper: p.paper, section: m.section || null, chapter_no: m.no, chapter: title,
        sources: p.pdf ? [{ title, unit: null, url: p.pdf, file: p.pdf.split("/").pop(), edition: lvl.name, from: m.from, to: m.to }] : [],
      });
    }
  }
}
writeFileSync(join(ROOT, "materials", "index.json"), JSON.stringify({
  note: "ICMAI study material per module. We link and read; we never store or reproduce it. Drive copies follow the layout in config.json. Built from syllabus/cma.json by tools/cma/materials.mjs: change that file, not this one.",
  built_on: today(),
  chapters,
}, null, 1) + "\n", "utf8");
const by = {};
for (const c of chapters) by[c.level] = (by[c.level] || 0) + 1;
console.log(`materials/index.json: ${chapters.length} modules (${Object.entries(by).map(([l, n]) => `${l} ${n}`).join(", ")}), ${chapters.filter((c) => c.sources.length).length} with an ICMAI study-material link.`);
