# Setting up the CMA Review Portal

Three parts: the GitHub repository, the hosted portal on Google Cloud, and each person's laptop. Once the hosted portal is up, a reviewer needs nothing but a browser. The steps are the same as for the CA Review Portal, with its own repository, its own Google Cloud project and its own team list, so the two never mix.

Status on 22 Dec 2026: none of this is done yet. The folder exists on one laptop only, with its own Git history, and nothing is online.

## 1. GitHub

1. Create a private repository `cma-academic-review` under the owner's account (no README, no .gitignore).
2. On the laptop that has this folder:
   ```
   git remote add origin https://github.com/<owner account>/cma-academic-review.git
   git push -u origin main
   ```
3. Settings → Collaborators: add the Academic Lead and anyone who works from a laptop. Settings → Branches: protect `main` against force-push and deletion. Leave "require pull request" off: the portal commits straight to main.
4. Create a fine-grained personal access token for the portal (Settings → Developer settings → Fine-grained tokens): only this repository, permission Contents: read and write. Keep it for step 2.5.

## 2. Google Cloud: the hosted portal and its database

One project, one Cloud Run service, Firestore as the database, Identity-Aware Proxy (IAP) for sign-in. Use a project of its own, not the CA portal's: the team list, the assignments and the action log are kept in the project's database, and a shared project would mix the two portals' people.

1. Create a project, for example `cma-academic-review`, and enable billing. Note the project id.
2. Enable the APIs:
   ```
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com firestore.googleapis.com iap.googleapis.com
   ```
3. Firestore: create a database in **Native mode**, location `asia-south1`, id `(default)`.
4. OAuth consent screen (IAP needs it once): APIs & Services → OAuth consent screen → Internal if the project is inside the firm's Google Workspace; otherwise External, with each user added as a test user.
5. Secrets in Secret Manager, with exactly these names:
   - `review-session-secret`: any long random string
   - `review-git-token`: the GitHub token from step 1.4
   - `review-anthropic-key`: an Anthropic API key, so the portal can run audits and apply fixes itself. Without it those buttons are hidden and audits run from Claude Code.
   - `review-gemini-key`: a Gemini API key, for the **Run Gemini** button.
   - `review-openai-key`: an OpenAI API key, for the **Run ChatGPT** button.
     The last two are read by the portal at run time, so they can be added or changed at any time with no redeploy. Until a key exists its button shows greyed out, and the pack can still be run by hand.
6. A service account for GitHub Actions to deploy with: roles Cloud Run Admin, Cloud Build Editor, Artifact Registry Writer, Service Account User, IAP Policy Admin. Create a JSON key and paste it into the GitHub repository secret `GCP_SA_KEY`. Give the Cloud Run runtime service account (the default compute service account) Secret Manager Secret Accessor and Cloud Datastore User.
7. GitHub repository variables (Settings → Secrets and variables → Actions → Variables):
   - `GCP_PROJECT`: the project id
   - `GCP_REGION`: `asia-south1`
   - `OWNER_EMAILS`: the owner's Google account (several, separated by commas, if there is more than one owner)
   - `AUDIT_MODEL` (optional)
8. Push to `main`, or run the workflow by hand. It deploys the service `cma-academic-review` behind IAP and prints its address.
9. Give people access: Security → Identity-Aware Proxy → the Cloud Run service → Add principal → each person's Google account → role **IAP-secured Web App User**. Nobody else can reach the site at all.
10. Open the address and sign in. You are the owner (from `OWNER_EMAILS`). On **Team**, add the Academic Lead as `lead` and each reviewer as `reviewer`, each with a short id that appears on their rulings and commits. Then tick modules against reviewers.

If IAP is not possible (for example personal Gmail accounts with an External consent screen), use the portal's own Google sign-in instead: create an OAuth client (Web application, authorised JavaScript origin = the service address), set `AUTH_MODE=google` and `GOOGLE_CLIENT_ID`, and deploy with public access instead of `--iap`. The portal then verifies the Google token itself and still admits only listed members.

### What the hosted portal does
- Clones the repository at start, builds the tracker and serves it behind sign-in.
- Every ruling, edit, upload and sign-off runs the same tool the Academic Lead would run from Claude Code, then commits under that person's name and pushes to GitHub.
- The database holds users and roles, module assignments, proposed edits, sign-off requests, jobs and the action log. The repository stays the record of the review itself.
- Anyone can still pull the repository and work from Claude Code. The portal pulls before every action.

## 3. Laptops

1. Git, Node 20 or later, VS Code and Claude Code; sign in to GitHub in VS Code.
2. Clone the repository into a folder outside OneDrive, open it, start Claude Code, say "What's the status?".
3. `npm install` once. `npm run portal` serves the multi-user portal locally in development sign-in (choose a user, no password) with a file database in `var/`. `npm run serve` serves the read-only tracker.

### ICMAI study material
`materials/config.json` names the Google Drive folder for copies of ICMAI's PDFs: `<drive_root>/<Level>/<Paper name>/<file name>`. The copies are optional: when a file is not there the tools fetch it from ICMAI's own link and keep it in `materials/cache/`. No ICMAI text is committed.

## 4. Trying the portal on this laptop
```
set AUTH_MODE=dev
set OWNER_EMAILS=<your email>
npm run portal
```
Open http://localhost:8080/, sign in as the owner, add people on **Team**, open a module.
