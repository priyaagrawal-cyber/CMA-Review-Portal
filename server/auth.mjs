// Who is signed in, and what they may do.
//
//   AUTH_MODE=dev     a sign-in page that lists the users in the store; for a laptop only
//   AUTH_MODE=google  Google sign-in in the browser (needs GOOGLE_CLIENT_ID); the ID token is
//                     verified with Google, then a signed session cookie is set
//   AUTH_MODE=iap     Google Cloud Identity-Aware Proxy in front of the service; the proxy
//                     sets x-goog-authenticated-user-email and this code trusts it
//
// Roles: owner (everything, manages users), lead (the Academic Lead: criteria, assignments,
// sign-off, rules anywhere), reviewer (acts on assigned modules), viewer (read and export).
// A signed-in person whose email is not in the users list has role "none".

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const ROLES = ["owner", "lead", "reviewer", "viewer"];
const MODE = process.env.AUTH_MODE || "dev";
const SECRET = process.env.SESSION_SECRET || randomBytes(32).toString("hex");
const COOKIE = "ca_review_session";
const DAYS = 14;

const b64 = (s) => Buffer.from(s).toString("base64url");
const unb64 = (s) => Buffer.from(s, "base64url").toString();
const sign = (s) => createHmac("sha256", SECRET).update(s).digest("base64url");

export function makeSession(email) {
  const payload = b64(JSON.stringify({ email: email.toLowerCase(), exp: Date.now() + DAYS * 86400000 }));
  return `${payload}.${sign(payload)}`;
}

export function readSession(cookieHeader) {
  const m = /(?:^|;\s*)ca_review_session=([^;]+)/.exec(cookieHeader || "");
  if (!m) return null;
  const [payload, sig] = m[1].split(".");
  if (!payload || !sig) return null;
  const want = sign(payload);
  if (want.length !== sig.length || !timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  try {
    const s = JSON.parse(unb64(payload));
    return s.exp > Date.now() ? s.email : null;
  } catch { return null; }
}

export function sessionCookie(value, req) {
  const secure = (req.headers["x-forwarded-proto"] || "").includes("https") ? "; Secure" : "";
  return value
    ? `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}${secure}`
    : `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

// Google ID token → email. Checked with Google's tokeninfo endpoint, so no library is needed.
export async function verifyGoogleToken(idToken) {
  const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
  if (!r.ok) throw new Error("Google did not accept the sign-in token");
  const t = await r.json();
  if (t.aud !== process.env.GOOGLE_CLIENT_ID) throw new Error("Token is for a different app");
  if (t.email_verified !== "true" && t.email_verified !== true) throw new Error("Email not verified by Google");
  if (Number(t.exp) * 1000 < Date.now()) throw new Error("Token expired");
  return { email: t.email.toLowerCase(), name: t.name || t.email };
}

// Which email is making this request, by mode. Null when nobody is signed in.
export function emailFromRequest(req) {
  if (MODE === "iap") {
    const h = req.headers["x-goog-authenticated-user-email"];
    return h ? String(h).replace(/^accounts\.google\.com:/, "").toLowerCase() : null;
  }
  return readSession(req.headers.cookie);
}

export const authMode = () => MODE;

// Resolve a user record and bootstrap owners from OWNER_EMAILS on first sight.
export async function resolveUser(store, email, nameHint) {
  if (!email) return null;
  let u = await store.get("users", email);
  const owners = (process.env.OWNER_EMAILS || "").toLowerCase().split(/[,\s]+/).filter(Boolean);
  if (!u && owners.includes(email)) {
    u = await store.put("users", email, { email, id: email.split("@")[0], name: nameHint || email.split("@")[0], role: "owner", added_by: "bootstrap", added_on: new Date().toISOString() });
  }
  if (!u) return { email, id: email.split("@")[0], name: nameHint || email, role: "none" };
  return u;
}

export const can = {
  manageUsers: (u) => u.role === "owner",
  assign: (u) => ["owner", "lead"].includes(u.role),
  signoff: (u) => ["owner", "lead"].includes(u.role),
  changeCriteria: (u) => ["owner", "lead"].includes(u.role),
  // Act on a module: rule, propose, apply, audit, upload findings, request sign-off.
  act: (u, chapterKey, assignments) =>
    ["owner", "lead"].includes(u.role) || (u.role === "reviewer" && (assignments[chapterKey] || []).includes(u.email)),
  read: (u) => u.role !== "none",
};
