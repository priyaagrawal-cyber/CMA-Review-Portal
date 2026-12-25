# Hosting the CMA Review Portal

For Priya. Decided on 25 Dec 2026: the CMA portal is hosted the same way as the CA portal, under the same GitHub account (`priyaagrawal-cyber`) and the same Google Cloud account.

Status on 25 Dec 2026: nothing is online yet. The portal is a folder on one laptop (`CMA Review`, beside `CA Review`), tested there, with its own Git history. It holds no questions yet.

There are two parts. Part A is about ten minutes and is all that is needed. Part B is only if the CMA portal should have a Google Cloud project of its own.

## Part A. The short way: beside the CA portal, in the same Google Cloud project

The CMA portal becomes a second service, `cma-academic-review`, next to `ca-academic-review`. The two never mix:

- its own GitHub repository (`priyaagrawal-cyber/cma-review-portal`);
- its own web address and its own list of who may sign in;
- its own team list, assignments and action log (kept under names starting `cma_` in the same database);
- its own sign-in secret and its own GitHub token.

It shares only what is safe to share: the project, the billing, and the three model keys (`review-anthropic-key`, `review-gemini-key`, `review-openai-key`).

### 1. GitHub (3 minutes)

1. Sign in to GitHub as `priyaagrawal-cyber`. Create a new repository: **Private**, with no README, no .gitignore and no licence (it must be empty). Done on 25 Dec 2026: the repository is **`cma-review-portal`**. (The hosted service keeps the name `cma-academic-review`; the two names need not match.)
2. In that repository: Settings → Collaborators → Add people → **`capranay`** (the GitHub login on the laptop that holds the folder), so the folder can be pushed. Add anyone else who will work from a laptop.
3. Settings → Branches: protect `main` against force-push and deletion. Leave "require pull request" off: the portal commits straight to main.
4. Make a token for the portal: your profile picture → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Repository access: **only `cma-review-portal`**. Permissions: Contents, **Read and write**. Copy the token; it is needed in step 2.1.

### 2. Google Cloud, in the CA portal's project (4 minutes)

1. Security → Secret Manager → Create secret, twice, with exactly these names:
   - **`cma-review-git-token`**: the token from step 1.4
   - **`cma-review-session-secret`**: any long random text (for example 40 letters and digits)
2. Only if the CA portal's secrets were shared one by one (not for the whole project): open each of the two new secrets → Permissions → Grant access → the Cloud Run service account (the "default compute service account") → role **Secret Manager Secret Accessor**. If that account already has the role for the whole project, there is nothing to do.

### 3. Tell GitHub where to deploy (3 minutes)

In the new repository: Settings → Secrets and variables → Actions.

- **Variables** tab → New repository variable, three times. Use the same values as in the `ca-academic-review` repository (they can be read there, under the same menu):
  - `GCP_PROJECT`
  - `GCP_REGION` (`asia-south1`)
  - `OWNER_EMAILS` (the Google account that owns the CMA portal; several, separated by commas, if there is more than one owner)
  - `AUDIT_MODEL`, only if the CA repository has it
- **Secrets** tab → New repository secret → **`GCP_SA_KEY`**: the JSON key of the service account that deploys the CA portal. GitHub does not show a saved secret again, so if the JSON file is no longer at hand, make a new key: Google Cloud → IAM & Admin → Service Accounts → the deploy account → Keys → Add key → Create new key → JSON, and paste the whole file.

### 4. Push and deploy

1. Say on the laptop that steps 1 to 3 are done. The folder is then pushed to the new repository from Claude Code ("Push the CMA portal to GitHub").
2. The push starts the workflow **Check and deploy the Review Portal** (the repository's Actions tab). It takes a few minutes and prints the portal's address, like `https://cma-academic-review-xxxx.a.run.app`. If the variables were added after the push, open Actions → that workflow → Run workflow.
3. Let yourself in, once: Google Cloud → Security → Identity-Aware Proxy → the service `cma-academic-review` → Add principal → your Google account → role **IAP-secured Web App User**.
4. Open the address and sign in. You are the owner. On **Team**, add the Academic Lead as `lead` and each reviewer as `reviewer`, each with a short id that appears on their rulings and commits. Adding a person on Team also lets that person through Google's sign-in for this portal; nobody else can reach it.

Two things to know:

- GitHub Actions minutes are counted for the whole account, so the CMA repository shares the monthly free minutes with the CA repository. Only pushes of code start a run; rulings and question edits do not.
- If the deploy fails on a missing secret, check the two names in step 2.1 letter by letter.

## Part B. The other way: a Google Cloud project of its own

Only if the CMA portal should be billed or managed apart from the CA portal. Everything in Part A stays the same, except that step 2 is replaced by a full project set-up:

1. Create a project, for example `cma-academic-review`, and enable billing. Note the project id.
2. Enable the APIs:
   ```
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com firestore.googleapis.com iap.googleapis.com
   ```
3. Firestore: create a database in **Native mode**, location `asia-south1`, id `(default)`.
4. OAuth consent screen (IAP needs it once): APIs & Services → OAuth consent screen → Internal if the project is inside the firm's Google Workspace; otherwise External, with each user added as a test user.
5. Secrets in Secret Manager: `cma-review-session-secret`, `cma-review-git-token`, and `review-anthropic-key` (an Anthropic API key; the deploy needs this one to exist). Optional, at any time: `review-gemini-key` and `review-openai-key`, for the Run Gemini and Run ChatGPT buttons.
6. A service account for GitHub Actions to deploy with: roles Cloud Run Admin, Cloud Build Editor, Artifact Registry Writer, Service Account User, IAP Policy Admin. Its JSON key is the `GCP_SA_KEY` of step 3. Give the Cloud Run runtime service account (the default compute service account) Secret Manager Secret Accessor, Cloud Datastore User and IAP Policy Admin.
7. In step 3, `GCP_PROJECT` is the new project's id.

## What the hosted portal does

- Clones the repository at start, builds the pages and serves them behind sign-in.
- Every ruling, edit, upload and sign-off runs the same tool the Academic Lead would run from Claude Code, then commits under that person's name and pushes to GitHub.
- The database holds users and roles, module assignments, proposed edits, sign-off requests, jobs and the action log. The repository stays the record of the review itself.
- Anyone can still pull the repository and work from Claude Code. The portal pulls before every action.

## Laptops

1. Git, Node 20 or later, VS Code and Claude Code; sign in to GitHub in VS Code.
2. Clone the repository into a folder outside OneDrive, open it, start Claude Code, say "What's the status?".
3. `npm install` once. `npm run portal` serves the multi-user portal on the laptop in development sign-in (choose a user, no password) with a file database in `var/`. `npm run serve` serves the read-only pages.

### ICMAI study material
`materials/config.json` names the Google Drive folder for copies of ICMAI's PDFs: `<drive_root>/<Level>/<Paper name>/<file name>`. The copies are optional: when a file is not there the tools fetch it from ICMAI's own link and keep it in `materials/cache/`. No ICMAI text is committed.

## Trying the portal on a laptop
```
set AUTH_MODE=dev
set OWNER_EMAILS=<your email>
npm run portal
```
Open http://localhost:8080/, sign in as the owner, add people on **Team**, open a module.
