// The database behind the multi-user portal: users and roles, module assignments,
// proposed edits, sign-off requests, jobs and the action log.
//
// A document keeps its own "id" field when it has one (users carry a short id and are keyed by
// email); otherwise the key is the id.
// Two backends, same interface:
//   DB=file       (default) one JSON file at var/db.json, for a laptop or a test
//   DB=firestore  Google Cloud Firestore in Native mode, for the hosted portal
//                 (needs GOOGLE_CLOUD_PROJECT; credentials come from the Cloud Run service account)
//
// The record of the review itself (questions, findings, rulings, sign-offs) stays in Git.
// This store holds only what the portal needs to run as a team tool.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const COLLECTIONS = ["users", "assignments", "proposals", "signoff_requests", "jobs", "log"];

class FileStore {
  constructor(dir) {
    mkdirSync(dir, { recursive: true });
    this.path = join(dir, "db.json");
    this.data = existsSync(this.path) ? JSON.parse(readFileSync(this.path, "utf8")) : {};
    for (const c of COLLECTIONS) this.data[c] ||= {};
  }
  flush() {
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 1), "utf8");
    renameSync(tmp, this.path);
  }
  async get(col, id) { return this.data[col][id] || null; }
  async put(col, id, doc) { this.data[col][id] = { id, ...doc }; this.flush(); return this.data[col][id]; }
  async del(col, id) { delete this.data[col][id]; this.flush(); }
  async list(col, where = {}) {
    return Object.values(this.data[col]).filter((d) => Object.entries(where).every(([k, v]) => d[k] === v));
  }
}

class FirestoreStore {
  constructor(db, prefix = "") { this.db = prefix ? { collection: (col) => db.collection(prefix + col) } : db; }
  async get(col, id) { const s = await this.db.collection(col).doc(id).get(); return s.exists ? s.data() : null; }
  async put(col, id, doc) { const d = { id, ...doc }; await this.db.collection(col).doc(id).set(d); return d; }
  async del(col, id) { await this.db.collection(col).doc(id).delete(); }
  async list(col, where = {}) {
    let q = this.db.collection(col);
    for (const [k, v] of Object.entries(where)) q = q.where(k, "==", v);
    const s = await q.get();
    return s.docs.map((d) => d.data());
  }
}

export async function openStore({ varDir }) {
  if ((process.env.DB || "file") === "firestore") {
    const { Firestore } = await import("@google-cloud/firestore");
    const db = new Firestore({ projectId: process.env.GOOGLE_CLOUD_PROJECT || undefined, ignoreUndefinedProperties: true });
    return new FirestoreStore(db, process.env.DB_PREFIX || "");
  }
  return new FileStore(varDir);
}

export const newId = (prefix) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const now = () => new Date().toISOString();
