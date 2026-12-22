// API keys for the model stages (Gemini and ChatGPT), without a deployment change.
//
// A key is taken from the environment when set (GEMINI_API_KEY, OPENAI_API_KEY: for running the
// portal on a laptop). On Cloud Run it is otherwise read from Secret Manager, from the secrets
// review-gemini-key and review-openai-key in the same project, with the service's own account
// (which needs roles/secretmanager.secretAccessor on them). The owner adds or changes a key by
// adding a new version of the secret in the Google Cloud console; the portal picks it up within
// ten minutes, with no redeploy. Keys are never written to the repository, the store or a log.

const SECRETS = {
  gemini: { env: "GEMINI_API_KEY", secret: "review-gemini-key" },
  gpt: { env: "OPENAI_API_KEY", secret: "review-openai-key" },
};
const cache = new Map(); // auditor -> { value, at }
const FRESH = 10 * 60 * 1000, MISSING = 60 * 1000;

async function token() {
  const r = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error("No service account token");
  return (await r.json()).access_token;
}

async function fromSecretManager(name) {
  const project = process.env.GOOGLE_CLOUD_PROJECT;
  if (!project || !process.env.K_SERVICE) return "";
  const r = await fetch(`https://secretmanager.googleapis.com/v1/projects/${project}/secrets/${name}/versions/latest:access`, { headers: { authorization: `Bearer ${await token()}` }, signal: AbortSignal.timeout(5000) });
  if (r.status === 404 || r.status === 403 || r.status === 400) return ""; // not created yet, no version yet, or no access
  if (!r.ok) throw new Error(`Secret Manager ${name}: ${r.status}`);
  const j = await r.json();
  return Buffer.from(j.payload?.data || "", "base64").toString("utf8").trim();
}

// The key for "gemini" or "gpt", or "" when there is none.
export async function modelKey(auditor) {
  const s = SECRETS[auditor];
  if (!s) return "";
  if (process.env[s.env]) return process.env[s.env];
  const c = cache.get(auditor);
  if (c && Date.now() - c.at < (c.value ? FRESH : MISSING)) return c.value;
  let value = "";
  try { value = await fromSecretManager(s.secret); } catch (e) { console.error(`API key for ${auditor} not read: ${e.message}`); value = c?.value || ""; }
  cache.set(auditor, { value, at: Date.now() });
  return value;
}

// The environment a tool needs to call that model's API.
export async function modelEnv(auditor) {
  const s = SECRETS[auditor];
  const value = await modelKey(auditor);
  return s && value ? { [s.env]: value } : {};
}

export async function modelsAvailable() {
  const [gemini, gpt] = await Promise.all([modelKey("gemini"), modelKey("gpt")]);
  return { gemini: Boolean(gemini), gpt: Boolean(gpt) };
}
