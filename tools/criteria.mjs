// Read the criteria, which are markdown files so that a person can edit them.
//
// criteria/v0.4.md looks like:
//
//   # Criteria v0.4 · 30 Oct 2026 · changed by radhika
//   Changes from previous: DIF-01 given anchors.
//   ## General
//   | ID | Parameter | Checked by | Criterion |
//   |---|---|---|---|
//   | DIF-01 | difficulty | AI | The label fits. ... |
//   ## Accounting
//   ...
//
// A "## General" table applies to every subject; any other heading names the
// subject it applies to. Headings that start with "## Checked by script" or
// "## Judged" are notes and are kept as text.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib.mjs";

const DIR = join(ROOT, "criteria");

const compareVersions = (a, b) => a.localeCompare(b, undefined, { numeric: true });

export function listVersions() {
  return readdirSync(DIR)
    .filter((f) => /^v[\d.]+\.md$/.test(f))
    .map((f) => f.slice(1, -3))
    .sort(compareVersions);
}

export function parseCriteria(md, version) {
  const head = /^#\s*Criteria\s+v([\d.]+)\s*(?:·\s*([^·\n]+?))?\s*(?:·\s*([^\n]+))?$/m.exec(md);
  const changes = /^Changes from previous:\s*(.+)$/m.exec(md)?.[1]?.trim() || "";
  // "Applies to: Final" (or "Final, CS Executive"): the levels this version is for. No line: every level.
  const applies = /^Applies to:\s*(.+)$/m.exec(md)?.[1]?.split(",").map((s) => s.trim()).filter(Boolean) || null;
  const criteria = [];
  const notes = {};
  let section = null;
  for (const raw of md.split("\n")) {
    const line = raw.trim();
    const h = /^##\s+(.+)$/.exec(line);
    if (h) {
      section = h[1].trim();
      continue;
    }
    if (!section) continue;
    if (/^(Checked by script|Judged)/i.test(section)) {
      if (line.startsWith("- ")) (notes[section] ||= []).push(line.slice(2));
      continue;
    }
    const row = /^\|\s*([A-Z]{2,5}-\d{2}|OTHER)\s*\|\s*([^|]*)\|\s*([^|]*)\|\s*(.+?)\s*\|$/.exec(line);
    if (!row) continue;
    const parameter = row[2].trim();
    criteria.push({
      id: row[1],
      parameter: parameter && parameter !== "-" ? parameter : null,
      checked_by: row[3].split(",").map((s) => s.trim()).filter(Boolean),
      text: row[4].trim(),
      applies_to: section === "General" ? null : { subject: section },
    });
  }
  return {
    version: head?.[1] || version,
    date: head?.[2]?.trim() || null,
    status: head?.[3]?.trim() || null,
    changes,
    applies_levels: applies,
    criteria,
    notes,
  };
}

export function loadCriteria(version) {
  return parseCriteria(readFileSync(join(DIR, `v${version}.md`), "utf8"), version);
}

// The current criteria. With a level: the newest version that applies to that level (owner, 11 Dec 2026:
// rules agreed after v0.1 apply to Final and later work; Foundation and Intermediate stay on v0.1 and
// are not re-audited). Without a level: the newest version of all.
export function latestCriteria(level) {
  const all = listVersions().map(loadCriteria);
  if (level) for (let i = all.length - 1; i >= 0; i--) if (!all[i].applies_levels || all[i].applies_levels.includes(level)) return all[i];
  return all[all.length - 1];
}

export function allCriteria() {
  return listVersions().map(loadCriteria);
}

/** The criteria that apply to a set of subjects, for one pack. */
export function criteriaFor(c, subjects) {
  const out = [];
  for (const x of c.criteria) {
    if (!x.applies_to) { out.push(x); continue; }
    const s = subjects.find((s) => criteriaSubject(s) === x.applies_to.subject);
    // Named for the pack's own subject, so an auditor matching subject names does not skip it.
    if (s) out.push(s === x.applies_to.subject ? x : { ...x, applies_to: { subject: s } });
  }
  return out;
}

// A later-level paper that follows an earlier paper's subject criteria (agreed 22 Nov 2026:
// Intermediate is audited on the Foundation criteria). Advanced Accounting takes the
// "## Accounting" rows: AS, not Ind AS; every wrong option a specific accounting error.
const CRITERIA_SUBJECT = {};
export const criteriaSubject = (subject) => CRITERIA_SUBJECT[subject] || subject;
