# CMA academic review: how this repository works

This repository is the academic review of the CMA question bank: multiple-choice questions for students of the Institute of Cost Accountants of India (ICMAI). It is run by the Academic Lead through Claude Code, VS Code and Git, and by reviewers in the browser once the portal is hosted. Everything is private and internal.

It is a copy of the CA academic review (set up 22 Dec 2026), with the same tools, pages, review order and rules. Only the wording differs: ICMAI for ICAI, CMA for CA, and **Module** for Chapter, because ICMAI calls a chapter a Module.

You are Claude Code working inside this repo. The Academic Lead speaks in plain phrases; you turn them into the steps below. Do the whole step without stopping to ask, unless a step says to confirm. Report results in a few lines, with numbers.

The people are not named in this file. "The owner" is whoever is listed in `OWNER_EMAILS` on the hosted portal; "the Academic Lead" is the person the owner gives that role on the Team page. Where a command needs `--by <id>`, use the short id of the person who is ruling or asking (`reviewers.json` lists them once they are named).

## Scope

`review/scope.json` names the levels under review: Foundation only, for now. ICMAI's Syllabus 2022 has three levels (Foundation, Intermediate, Final). Foundation has 4 papers and 22 modules, all listed in `syllabus/cma.json` with ICMAI's study-material PDF and the pages each module covers. Intermediate and Final are added to that file, and then to `review/scope.json`, when their review opens.

ICMAI numbers a paper's modules straight through its sections (Paper 1: Section A is modules 1 to 4, Section B is module 5), so every module of a paper has its own number. The section name is shown beside the module (`SECTION_NAMES`, set in `port/rules.mjs`).

The question bank starts empty. Questions are written new from ICMAI's study material, module by module, and each module then goes through the review below.

## Words: module and chapter

People say **module**; the pages say Module. Inside the programs the old name stays: the field in a question is `"chapter"` (its value is ICMAI's own heading, for example `"Module 2: Indian Contracts Act, 1872"`), the files are named `ch02-...json`, and the option is `--chapter`. `--module` works wherever `--chapter` does. So "Audit Paper 1 module 2" is `--subject "Fundamentals of Business Laws and Business Communication" --module 2`.

A **subject** is a paper, named exactly as ICMAI prints it:

1. Fundamentals of Business Laws and Business Communication
2. Fundamentals of Financial and Cost Accounting
3. Fundamentals of Business Mathematics and Statistics
4. Fundamentals of Business Economics and Management

## The review order: the resolver order

Every CMA module is new, so every module follows the resolver order (the owner's order of 20 Nov 2026 in the CA review, for chapters not yet started). The reviewer rules once per module, and only on judgement calls. Rounds are made with `--chain 2`. No API is used: Gemini and ChatGPT are run in the browser, a module at a time.

1. **Claude** audits the questions. Nobody rules yet.
2. **Gemini** audits the same questions (not a corrected set), without seeing Claude's findings.
3. **ChatGPT resolves.** In one chat it gets the questions, both sets of findings and the ICMAI material. It rules every finding that is not a judgement call, corrects the questions (a wrong answer key too), checks every question itself and fixes what it finds.
4. **The reviewer rules** only on what is left: judgement calls (`DIF-01` difficulty, `SYL-01` beyond the ICMAI material, `OTHER`) raised by Claude, Gemini or ChatGPT, and points ChatGPT itself marked for a CMA to check. Until step 3 is done, nothing of the module is shown on To rule.

Statuses: Claude Generated, Gemini Generated (both in, with ChatGPT), GPT Generated (resolved, reviewer to rule), GPT Audited (ready to sign off).

**"Audit <paper> module <n> in the resolver order"** (or just **"Audit <paper> module <n>"**)
1. `node tools/make-round.mjs --level <Level> --subject "<Paper>" --module <n> --chain 2`, then the Claude audit as under "The Claude audit" below (stage, agent, ingest).
2. `node tools/make-round.mjs --level <Level> --subject "<Paper>" --module <n> --auditor gemini --chain 2`, then run that round in Gemini as `docs/gemini-in-the-browser.md` describes from its step of staging the files (there are no Claude fixes to apply first), and ingest.
3. `node tools/resolver.mjs --brief --level <Level> --subject "<Paper>" --module <n> --out "<scratchpad folder>"`. Open a new ChatGPT chat in the browser (highest thinking setting), upload the files it wrote and send the text of `1-brief.md`. Save the reply's JSON to a file.
4. `node tools/resolver.mjs --intake <reply.json> --level ... --subject ... --module ... --dry`, then without `--dry`. It refuses the whole reply if a finding is unanswered, a judgement call was ruled, a question was changed with no finding about it, a difficulty was changed, a new question breaks the structure rules, or the count would fall. On a refusal, give ChatGPT the listed reasons in the same chat and ask for the whole JSON again; do not edit the reply yourself.
5. `npm run validate -- --level <Level>`, `npm run build`, commit with **"ChatGPT resolver"** in the subject line, push. New questions ChatGPT wrote get a Claude check through a supplement round (the tool prints the command).
6. After the reviewer has ruled, "Apply the accepted decisions" as below: only the reviewer's accepted rulings need an edit; ChatGPT's (`by: gpt`) are already in the questions.

`npm run ledger` shows each module's next step, so the work can stop and restart anywhere.

### The older order (one model after another)

The tools also still run the first order the CA review used: Claude audits and the reviewer rules; the accepted fixes are applied; Gemini gets the corrected set and the reviewer rules; then ChatGPT the same; then, optionally, Claude once more. Each stage is its own round, made with `make-round.mjs --auditor claude|gemini|gpt` (no `--chain`). A model never sees another model's findings. Use it only if the owner asks for it, and never mix the two orders in one module.

The tracker's **Status** drop-down shows: Not started, Claude Generated, Claude Audited, Gemini Generated, Gemini Audited, GPT Generated, GPT Audited, Re-given to Claude. It moves by itself as each step finishes. The owner and the Academic Lead can set it by hand (`tools/status.mjs`, or the drop-down); a hand-set status holds until the module's next step happens.

## What is where

- `content/mcq/<level>/<paper>/<module>.json`: the questions, one file per module (`ch01-introduction.json`). The master copy for review. Never change a question's `id`.
- `syllabus/cma.json`: ICMAI's papers and modules, with the study-material PDF of each paper and each module's pages. `npm run materials` builds `materials/index.json` from it.
- `materials/index.json`: ICMAI study material per module (links and page numbers; no ICMAI content is stored here). Built; do not edit it.
- `criteria/v<N>.md`: the criteria, versioned. Change them only by writing the next version; never edit an existing one. `criteria/proposed.md` queues changes for the next version; `criteria/README.md` lists the rules agreed with the owner.
- `review/rounds/<round>/`: one audit round. `pack/` is all an auditor may see. `findings/<auditor>.jsonl` is each auditor's output. `decisions.md` is where the reviewer rules. `applied.json` is written when the round's accepted fixes are applied; its presence finishes the stage.
- `review/signoff.md`: modules signed off, one line each.
- `review/status.json`: statuses set by hand. Written by `tools/status.mjs`; never edit it yourself.
- `review/attempts.json`: ICMAI's exam attempts (June and December).
- `names/`: names for questions. `institute-names.json` lists the name words the institutes use; `pool.json` is our own names; `real-names.json` lists real names that must match the material.
- `prompts/`: the auditor's instructions. `prompts/cma/` holds briefs written for CMA only.
- `dist/`: the portal, generated by `npm run build`. Never edit it.
- `port/`: how this copy is kept in step with the CA review's tools (see "Where the tools come from").

## Where the tools come from

Everything under `tools/`, `server/`, `schema/` and `prompts/` (except `tools/cma/` and `prompts/cma/`), and `Dockerfile`, `package.json`, `.github/workflows/deploy.yml` and `docs/gemini-in-the-browser.md`, is the CA review's code with its wording changed by a script. **Do not edit those files here**: the next port would write over the change.

- To change something for CMA only: add an entry to `port/rules.mjs` (the exact CA text and the CMA text to put in its place), then run the port.
- To bring in the CA review's latest tools: `node port/port-from-ca.mjs --from "<CA Review folder>"` (add `--dry` to see first what would change). It reads the CA folder's last commit and never writes to it. If an entry in `port/rules.mjs` no longer matches the CA code, it stops and names the entry; fix the entry and run it again. Then `npm install` if `package.json` changed, `npm run validate`, `npm run build`, and commit with the CA commit it printed.
- `port/ported-from.json` records the CA commit this copy was last made from.
- After a port, three checks: `node port/left.mjs` lists the word "chapter" still standing in the programs' quoted text (only program names should be left); after `npm run build`, `node port/pages-left.mjs` lists it where it is still shown on the built pages, and `node port/pages-scripts.mjs` checks that every script on the built pages still reads as a program.
- CMA's own programs go in `tools/cma/`. They are never touched by a port.

Not brought over, because they read the CA Portal's own data: importing a master question bank, the CA lecture-video and website-feature imports, and the writers' briefs for particular CA papers. The Videos and Features menus are there but empty until CMA has such data.

## Names in questions

Never use a name the institutes use. When writing or changing a question, take names from our pool, least used first: `node tools/names.mjs --pick 20`. Real names (court cases, regulators, government bodies, real companies) stay as they are; plain letters (A and B, X Ltd.) are fine for pure notation. `npm run validate` prints a NOTE for a question that uses an institute name: swap the name and carry on. It is never a failure and holds nothing up. A real name the check lists goes into `names/real-names.json`.

`names/institute-names.json` today holds the names found in ICAI's study material (brought from the CA review). The names in ICMAI's material are still to be added: do not run `node tools/names.mjs --build` until that is set up, because it rebuilds the list from the PDFs in `materials/cache/` only and would drop the ICAI names.

## Phrases and what to do

**"What's the status?"** or **"What do I do next?"** Run `npm run ledger`. The To do page of the portal (`dist/todo.html`) lists the same, module by module, with the phrase for each. Summarise: modules by status (`node tools/status.mjs --list` prints each one with its next step), and what needs attention: findings to rule on, fixes to apply, modules ready for the next step, modules ready to sign off. Offer nothing else.

**The Claude audit** (step 1 of "Audit <paper> module <n>"; Foundation unless another level is named):
1. If the module already has a Claude round waiting for its audit (next step "Claude audit to run"), use that round. Otherwise make it as in step 1 of the resolver order. Note the round name it prints. A big module produces several parts; treat each as its own round.
2. `node tools/stage-pack.mjs --round <round>`. It prints a temporary folder and writes `agent-prompt.txt` there.
3. Start one auditor agent (the Agent tool, general-purpose) whose entire prompt is the text of `agent-prompt.txt`. Do not add anything about this repo or the questions' origin. Wait for it to finish.
4. `node tools/ingest.mjs --round <round> --auditor claude --from "<the claude.jsonl path it printed>"`. If ingest rejects the file, tell the agent what was wrong and have it fix its output; do not edit the file yourself.
5. `npm run build`.
6. Report: questions, findings by severity, and the module page under `dist/chapters/`.

**"Audit all of Foundation"**, **"Audit all of <paper>"**: the Claude audit for every module that has not had one, up to four agents at a time. One line per module in the report. If a usage limit stops you, say which rounds are done and which are not; on "resume", continue with the unfinished ones.

**"Show me everything failing <criterion> in <paper>"**: read `dist/ledger.json` (build it first if stale) and list the failing questions by module, each with the auditor's one-line evidence.

**"Change <criterion>: ..."** or **"New criteria version"**: copy the latest `criteria/v<N>.md` to the next number, make the change, update the heading line (version, date, who) and the "Changes from previous" line, add it to `criteria/CHANGELOG.md`, run `npm run build`, commit. A version may carry a line `Applies to: <Level>[, <Level>]` after "Changes from previous": it is then the current version for those levels only. Report which levels the new version applies to and how many of their modules were last audited on an older version.

**A rule agreed with the owner in chat**: record it the same day in `criteria/README.md` section 4 (in force now) and in `criteria/proposed.md` (for the next version), and put it in the writer briefs if it is about writing. Do not make a new criteria version for it unless asked.

**"Roll the criteria feedback into a new version"**: read `criteria/proposed.md`, every non-empty `criteria:` line from all `decisions.md` files and every `criteria_feedback` in the summaries; propose the edits as a list and **confirm before applying**, because this rewrites the rules. Then proceed as for a new version.

**"Fix everything failing <criterion> in <scope>"**: for a criterion whose "Checked by" is `script`, edit every failing question, run `npm run validate`, commit with the list of IDs. For any other criterion this is a bulk judgement change: first show the counts of what would change and **confirm**, then edit, validate, and list five changed questions per module for the Academic Lead to sample.

**"Accept d-831b57"**, **"Reject d-10eaa0"**, **"Modify d-6f4483: <what to do instead>"**, **"Accept all the open findings for <module>"**: the reviewer ruling by voice instead of in the browser. Run `node tools/decide.mjs --round <round> --id <id>[,<id>] --decision accept|reject|modify --by <id> [--note "<reason>"]` (`--all-open` for all). The round is the module's current stage (the latest round); the d- ids are on the module page and in `decisions.md`. Only a modify needs a note (what to do instead). Then `npm run build` and say how many are still open. Do not apply the edits yet unless told to.

**"Apply the accepted decisions for <module>"**: only when every finding of the current stage is ruled. For each decision marked `accept` or `modify` in the current round's `decisions.md`, make the edit (use the suggested wording unless the note says otherwise), run `npm run validate`, then `node tools/apply-decisions.mjs --round <round> --mark-only --by <id> --changed <id,id,...>` to record the stage as finished, build, commit. Report the changed questions and the new status. Option letters in findings, suggested fixes and notes follow the round's pack order (as on the To rule page), not the order in the module file: `node tools/apply-decisions.mjs --round <round> --show <id>` prints which option each letter means.

**"Run the Gemini review in the browser for <paper> [module N | all modules]"**: needs Claude in Chrome connected to this session (`@browser`) and Gemini signed in on the review account. Follow `docs/gemini-in-the-browser.md` step by step. The ledger says where each module stands, so the work can stop and restart at any point. Never rule on a finding.

**"Re-give <module> to Claude"**: an optional last pass before sign-off: the Claude audit steps above. The status becomes Re-given to Claude.

**"Set the status of <module> to <status>"**: `node tools/status.mjs --level <Level> --subject "<Paper>" --module <n> --set "<status>" --by <id>` (`--clear` for automatic again). Build, commit.

**"Reopen the rulings on <module>"**: `node tools/decide.mjs --round <round> --reopen --all` (`--by <id>` to reopen only one person's). Refused once the round's fixes are applied.

**"Drop <question id>: <reason>"**: add `"dropped": {"reason": "...", "by": "<id>", "on": "<date>"}` to the question. Never delete it. Validate, build, commit.

**"Place the beyond-ICMAI questions"**: `node tools/place-beyond.mjs --list` shows the questions with `SYL-01` accepted that are not yet placed. For each one without a suggestion, judge from the question and its `SYL-01` finding which Intermediate or Final module's ICMAI material teaches exactly what it needs (the modules are in `dist/targets.json`), or none, and record it: `node tools/place-beyond.mjs --set <id> --to "<Level>|<Paper>|<Module>" --reason "<what that module teaches>" --by claude-code` (or `--to none`). Build, commit. Report each suggestion; the reviewer approves on the Reviewed tab. Until Intermediate and Final have questions there is no module to move a question into, so the only suggestion possible is none.

**"Approve the placement of <id>"** (or **"Move <id> to <module>"**, **"Drop <id> from every bank"**): `node tools/place-beyond.mjs --approve <id> --by <id> [--to "<Level>|<Paper>|<Module>" | --to none]`, then `npm run validate`, build, commit.

**"Check where the To rule questions belong"** (relocations): judge each question on To rule: it stays, moves to another module, or (taught at no CMA level) is removed. Write one line per question `{"id","verdict":"stay|move|remove","to":"<Level>|<Paper>|<Module>","reason"}` and run `node tools/relocate.mjs --apply <file> --by claude-code` (build first: it reads `dist/ledger.json`). On the original module's Reviewed page a reviewer accepts or rejects; Reject (`--reject <id>`) puts it back exactly where it was and reopens the findings. Validate, build, commit.

**"Ingest gemini for <round>"** / **"Ingest gpt for <round>"**: `node tools/ingest.mjs --round <round> --auditor gemini` (the file must already be at `findings/gemini.jsonl`). The round must be that model's stage; ingest refuses another model's file. If rejected, list the reasons so the model can be re-run. Then `npm run build` and report: findings by severity, and where the blind answer differs from our key.

**"Sign off <module>"**: only when the module's stage is "Ready to sign off" (or the Academic Lead says to sign off anyway, in which case record the note). Append to `review/signoff.md`: `- <Level> | <Paper> | <module no> | v<criteria version> | <YYYY-MM-DD> | <id> | <note>`. Build, commit.

**"Export <paper or level>"**: `npm run build` produces `dist/export/`. Report the files and counts; modules not yet reviewed are listed as missing in each file.

**"Commit and push"** or after any step that changes files: `npm run validate` must pass; then `git add -A`, commit with a message that says what changed and why, `git push`. Never force-push. Never use `git reset --hard` or `git checkout -- <file>` on content without confirming.

## The Module review page

`dist/review/<module>.html` (menu: More, Module review) shows every question of a module in one table: the latest version of the question with an "Answer: <letter>" line and a History tab, then what Claude, Gemini and ChatGPT each found or changed. History is read from Git by `tools/history.mjs` and cached in `var/history/`. A change counts as ChatGPT's when its commit subject contains "ChatGPT resolver", so keep that phrase in resolver commits. The page is built by `npm run build`; nothing in it is typed by hand.

**Ruling from this page.** A question with an open finding has a To rule button in the last column (other rows have View); it opens that one question's card in a panel, with the ruling buttons.

**Attempts.** A question may carry `"attempts": ["<attempt name>", ...]`: the exam attempts it applies to. No field means every attempt, and the export writes `"attempts": "all"`. The attempt names are ICMAI's own ("June 2027", "December 2027") and are listed in `review/attempts.json`. `validate` refuses a name that is not in that file. Tag a question only where ICMAI's material differs between attempts, and record the difference in that file.

**The filter row.** Every page with filters shows them in one row of drop-downs: Level, Subject and Module first, the same on every page, then the page's own, then "Showing n of m" and Reset. A link can set them: `?level=`, `?subject=`, `?chapter=`, `?show=rule`.

## Rules that always hold

- The auditor is independent. It sees only the staged folder. Never paste repo paths or another auditor's findings into an auditor's prompt. Never run two auditors in one agent. Rounds plant no test faults: do not pass `--canaries`.
- A finding is not a fact. The reviewer rules; you record and apply. A rejected finding no longer counts against the module, and a ruling carries to later rounds of the same module (ingest does this), so nobody rules twice on the same point.
- Beyond the ICMAI material. Once `SYL-01` is accepted on a question, its other findings are not fixed at this level: `decide.mjs` rules them `defer` with a note, and the question moves to Reviewed. The question itself is left exactly as it is at this level: "apply the accepted decisions" makes no edit to it at all. Reopening that `SYL-01` reopens them. Then it is placed (see "Place the beyond-ICMAI questions").
- Every edit to `content/` is followed by `npm run validate` before commit.
- Keep IDs stable. Rename nothing. Drop, never delete.
- Numbers in reports come from the tools, not from memory.
- If a usage limit interrupts, stop cleanly and say exactly where things stand; resume on "resume".

## Commands

```
npm run validate            structure checks on every question (seconds)
npm run validate -- --level Foundation     one level only
npm run materials           rebuild materials/index.json from syllabus/cma.json
npm run round -- --level Foundation --subject "<Paper>" --module 2 --chain 2
npm run stage -- --round <round>
npm run ingest -- --round <round> --auditor <claude|gemini|gpt> [--from <file>]
npm run decide -- --round <round> --id d-xxxxxx --decision accept --by <id>   record a ruling
npm run decide -- --round <round> --list    list the open findings
npm run browser -- --round <round>
npm run ledger              compile the ledger, print the status
npm run build               build the portal into dist/ (includes the export)
npm run serve               open the portal at http://localhost:8080/
npm run changes             list what changed
npm run port -- --from "<CA Review folder>"   bring in the CA review's latest tools
```

## The hosted portal (team mode)

`server/app.mjs` serves the same `dist/` with sign-in and buttons. Reviewers work there in the browser: they rule (Accept / Reject / Modify), edit a question where it is shown (Edit, then Save: the change is validated and committed at once), mark a stage's fixes as applied, upload a model's findings, and request sign-off; the owner and the Academic Lead also set the Status drop-down; the Academic Lead assigns modules and signs off; the owner manages people on the Team page. Once every finding on a question is ruled, the question leaves the To rule tab and moves to the **Reviewed** tab. Every action runs the tool named above, commits under the person's name and pushes. The portal pulls before every action, so work from Claude Code and work in the browser never collide: pull before you start, push when you stop. Users, assignments, proposals and the action log live in the portal's database (or `var/db.json` locally), never in Git. Run it locally with `npm run portal` (`AUTH_MODE=dev`). Set-up is in SETUP.md.
