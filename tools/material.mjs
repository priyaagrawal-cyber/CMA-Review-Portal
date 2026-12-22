// The ICMAI study material for a module, as text for an auditor.
//
// Each unit's PDF is read from the Drive copy if it exists, else from materials/cache/, else
// fetched from ICMAI and cached. The text goes to review/rounds/<round>/material/material.txt,
// which Git ignores, so a fresh working copy (the hosted portal after every deploy) has none:
// ensureMaterial() rebuilds it from the round's manifest whenever a pack needs it.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readJson, ROOT, ROUNDS } from "./lib.mjs";

export async function chapterMaterial(level, subject, chapter) {
  const index = readJson(join(ROOT, "materials", "index.json")).chapters
    .find((c) => c.level === level && c.subject === subject && c.chapter_no === chapter);
  if (!index || !index.sources.length) return { note: "No ICMAI study-material link is indexed for this module.", text: "" };
  const config = readJson(join(ROOT, "materials", "config.json"));
  const driveRoot = process.env.REVIEW_DRIVE_ROOT || config.drive_root;
  const cache = join(ROOT, "materials", "cache");
  mkdirSync(cache, { recursive: true });
  const { PDFParse } = await import("pdf-parse");
  const parts = [];
  const from = [];
  // The index can hold two ICMAI editions of the same unit; send only the newest (highest file number),
  // so a second copy never pushes later units past the size cut.
  const newest = new Map();
  const editionNo = (s) => Number(/^(\d+)/.exec(s.file)?.[1] || 0);
  // Keyed by unit, not title: a new edition may rename a module (Intermediate Taxation, May 2027),
  // and keying by title then sent both editions. An annexure keeps its own slot beside its unit.
  const slot = (s) => (/annex/i.test(s.title) ? `annex|${s.title}` : `unit|${s.unit ?? ""}`);
  // Within a slot, keep every file of the newest edition (some modules have two files in one edition).
  const top = new Map();
  for (const s of index.sources) if (!top.has(slot(s)) || editionNo(s) > editionNo(top.get(slot(s)))) top.set(slot(s), s);
  for (const s of index.sources) if (s.edition === top.get(slot(s)).edition || s === top.get(slot(s))) newest.set(s.file, s);
  // A new edition may also regroup a module (units merged into one file, Final Customs May 2027):
  // unit slots then differ between editions, so keep unit files of the module's newest edition only.
  const units = [...newest.values()].filter((s) => !/annex/i.test(s.title));
  const latest = units.reduce((a, s) => (!a || editionNo(s) > editionNo(a) ? s : a), null)?.edition;
  for (const s of units) if (s.edition !== latest) newest.delete(s.file);
  for (const s of newest.values()) {
    const drive = join(driveRoot, level, subject, s.file);
    const cached = join(cache, s.file);
    let buf = null;
    let source = "";
    try {
      if (existsSync(drive)) [buf, source] = [readFileSync(drive), "Drive"];
      else if (existsSync(cached)) [buf, source] = [readFileSync(cached), "cache"];
      else {
        const res = await fetch(s.url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        buf = Buffer.from(await res.arrayBuffer());
        writeFileSync(cached, buf);
        source = "ICMAI";
      }
      const parser = new PDFParse({ data: buf });
      const pages = s.from && s.to ? Array.from({ length: s.to - s.from + 1 }, (_, k) => s.from + k) : null;
      const text = (await parser.getText(pages ? { partial: pages } : undefined)).text;
      await parser.destroy();
      parts.push(`===== ${s.title} =====\n\n${text.trim()}\n`);
      from.push(source);
    } catch (err) {
      parts.push(`===== ${s.title} =====\n\nCould not be read (${err.message}). Link: ${s.url}\n`);
      from.push("missing");
    }
  }
  let text = parts.join("\n");
  if (text.length > config.max_material_chars) text = text.slice(0, config.max_material_chars) + "\n\n[Material cut here to fit the auditor's context.]\n";
  return { note: `${newest.size} file(s), ${Math.round(text.length / 1000)}k characters (${from.join(", ")}).`, text };
}

/** Make sure a module round has material/material.txt; rebuild it if missing. Returns its path, or null. */
export async function ensureMaterial(round) {
  const dir = join(ROUNDS, round);
  const path = join(dir, "material", "material.txt");
  if (existsSync(path)) return path;
  const m = readJson(join(dir, "manifest.json"));
  if (!m.level || !m.subject || !m.chapter_no) return null;
  const { text } = await chapterMaterial(m.level, m.subject, m.chapter_no);
  if (!text) return null;
  mkdirSync(join(dir, "material"), { recursive: true });
  writeFileSync(path, text, "utf8");
  return path;
}
