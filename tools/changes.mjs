// List what reviewers have changed since the import, for taking back to the
// master dataset. It writes a file and touches nothing else.
//
//   node tools/changes.mjs

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hash, loadItems, readJson, ROOT } from "./lib.mjs";

const base = readJson(join(ROOT, "content", "BASELINE.json")).items;
const items = loadItems();
const now = new Set(items.map((i) => i.id));
const changed = items.filter((i) => base[i.id] && base[i.id] !== hash(i));
const added = items.filter((i) => !base[i.id]);
const removed = Object.keys(base).filter((id) => !now.has(id));

mkdirSync(join(ROOT, "dist"), { recursive: true });
writeFileSync(join(ROOT, "dist", "changes-for-master.json"), JSON.stringify({ changed, added, removed }, null, 2) + "\n", "utf8");
console.log(`Changed ${changed.length}, added ${added.length}, removed ${removed.length}. Written to dist/changes-for-master.json`);
