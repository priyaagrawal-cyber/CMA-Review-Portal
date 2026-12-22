// Keep Google's door list (Identity-Aware Proxy access) in step with the Team page.
// When the owner adds or removes a person, the same email is granted or revoked the
// "IAP-secured Web App User" role on the Cloud Run service, so there is one list to manage.
//
// The resource is IAP_RESOURCE when set, for example
//   projects/1014622297571/iap_web/cloud_run-asia-south1/services/ca-academic-review
// and otherwise worked out on Cloud Run from the metadata server (project number, region,
// service name), so no deployment setting is needed. The service's own account must hold roles/iap.admin. Uses the metadata server for a token,
// so it works only on Google Cloud; elsewhere the functions do nothing and say so.

const ROLE = "roles/iap.httpsResourceAccessor";
let RESOURCE = process.env.IAP_RESOURCE || "";

export const iapManaged = () => Boolean(RESOURCE);

const meta = async (path) => {
  const r = await fetch(`http://metadata.google.internal/computeMetadata/v1/${path}`, { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(2000) });
  if (!r.ok) throw new Error(`metadata ${path}: ${r.status}`);
  return r.text();
};

// Call once at start. On Cloud Run (K_SERVICE is set) and without IAP_RESOURCE, derive the resource name.
export async function initIap() {
  if (RESOURCE || !process.env.K_SERVICE) return RESOURCE;
  try {
    const number = (await meta("project/numeric-project-id")).trim();
    const region = (await meta("instance/region")).trim().split("/").pop();
    RESOURCE = `projects/${number}/iap_web/cloud_run-${region}/services/${process.env.K_SERVICE}`;
    console.log(`IAP access managed for ${RESOURCE}`);
  } catch (e) { console.error(`IAP resource not derived (${e.message}); the Team page will not manage Google sign-in access.`); }
  return RESOURCE;
}

async function token() {
  const r = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", { headers: { "Metadata-Flavor": "Google" } });
  if (!r.ok) throw new Error("No service account token available (not running on Google Cloud?)");
  return (await r.json()).access_token;
}

async function call(method, body, resource = RESOURCE) {
  const t = await token();
  const r = await fetch(`https://iap.googleapis.com/v1/${resource}:${method}`, {
    method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify(body || {}),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`IAP ${method} failed: ${j.error?.message || r.status}`);
  return j;
}

export async function listDoor() {
  if (!RESOURCE) return [];
  const p = await call("getIamPolicy", { options: { requestedPolicyVersion: 3 } });
  return (p.bindings || []).filter((b) => b.role === ROLE).flatMap((b) => b.members).map((m) => m.replace(/^user:/, ""));
}

// Grant or revoke one email. Returns what happened, never throws for "already there".
export async function setDoor(email, allow) {
  if (!RESOURCE) return { skipped: true };
  const member = `user:${email.toLowerCase()}`;
  const policy = await call("getIamPolicy", { options: { requestedPolicyVersion: 3 } });
  policy.bindings ||= [];
  let b = policy.bindings.find((x) => x.role === ROLE && !x.condition);
  if (!b) { b = { role: ROLE, members: [] }; policy.bindings.push(b); }
  const has = b.members.includes(member);
  if (allow && !has) b.members.push(member);
  if (!allow && has) b.members = b.members.filter((m) => m !== member);
  if (allow === has) return { unchanged: true };
  policy.bindings = policy.bindings.filter((x) => x.members.length);
  await call("setIamPolicy", { policy });
  return { changed: true };
}

// The preview of the new design (PORTAL_PREVIEW=1) lets in exactly the people the live portal lets
// in: at start it makes its own door list the same as the live service's (IAP_COPY_FROM), so
// someone added to or removed from the live portal is added or removed here at the next start.
export async function copyDoor(from) {
  if (!RESOURCE || !from) return { skipped: true };
  const want = new Set(((await call("getIamPolicy", { options: { requestedPolicyVersion: 3 } }, from)).bindings || []).filter((b) => b.role === ROLE && !b.condition).flatMap((b) => b.members));
  const policy = await call("getIamPolicy", { options: { requestedPolicyVersion: 3 } });
  const others = (policy.bindings || []).filter((b) => !(b.role === ROLE && !b.condition));
  policy.bindings = want.size ? [...others, { role: ROLE, members: [...want].sort() }] : others;
  await call("setIamPolicy", { policy });
  return { people: want.size };
}
