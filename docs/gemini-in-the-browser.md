# Running the Gemini stage through the browser (for Claude Code)

This is the procedure Claude Code follows when asked to **"Run the Gemini review in the browser for
<subject> [chapter N | all chapters]"**. It replaces the manual round trip (download the pack, paste
it into Gemini, copy the reply, upload it). It needs Claude in Chrome connected to this session
(`@browser`), and Gemini signed in on the review account in that Chrome window.

Worked out in the CA review on 18 and 19 Nov 2026. Follow it exactly; the
details below are the ones that failed when done differently.

## What "done" means for a module

Its Gemini findings are ingested, the site is built, and the commit is pushed. The ledger then
shows the module's next step as "Rule on N Gemini finding(s)". The work is driven by the ledger, so
it can be stopped and restarted at any point: always start by looking at where each module stands.

```
git pull --rebase            (pull before starting; the portal commits too)
npm run ledger
node tools/status.mjs --list
```

A module's next step decides what to do:

| Next step | Do |
|---|---|
| `apply` at the Claude stage | Steps 1 to 5 |
| `start` Gemini, or `upload` Gemini | Steps 2 to 5 (step 2 skips what is already done) |
| `rule` (any model), `signoff`, or anything at the ChatGPT stage | Nothing: skip the module |

A module is given to Gemini only after every Claude finding is ruled (the Academic Lead has
cleared To rule). Never start Gemini on a module whose next step is `rule`.

## Step 1. Apply the accepted fixes of the Claude stage

```
node tools/browser/fixes-to-apply.mjs --subject <Subject> --chapter <N>
```

It prints each accepted or modified ruling that still needs an edit, with the question as it
stands. Rulings the reviewer already made in the question are skipped for you. Then:

- Make each edit as CLAUDE.md says under "Apply the accepted decisions": use the suggested wording
  unless the note says otherwise; change nothing no ruling asks for. Option letters in a fix follow
  the pack order printed as `PACK LETTERS`, not the order in the file.
- A question accepted as beyond the ICMAI material, or asked to be removed, is left untouched (the
  tool already leaves them out).
- Write the edits as a JSON list and apply them in one go, so a structure problem refuses them all:

```
[{ "id": "...", "set": { "difficulty": 2 } },
 { "id": "...", "replace": [{ "field": "stem", "find": "...", "with": "..." }] },
 { "id": "...", "opt": [{ "i": 0, "expect": "first words of the option", "text": "...", "why": "..." }] }]

node tools/browser/edit-questions.mjs <ops.json> --dry
node tools/browser/edit-questions.mjs <ops.json>
npm run validate -- --level Foundation
```

- "correct option stands out by length": shorten the new correct option, keeping its meaning; do
  not lengthen the wrong ones to hide it.
- Difficulty is 1 (Easy), 2 (Medium), 3 (Hard). Where a fix says "Easy (or at most Medium)", use the
  first.
- A new concept needs a `concept_id` in the module's pattern (`fa-c4-...`); reuse an existing id
  when one fits.
- Validation must show no more problems than before.

## Step 2. Record the fixes, make the Gemini round, stage the files

```
bash tools/browser/stage-gemini.sh "<Subject>" <N> "<a folder this session may read>" "<changed,ids>"
```

It records the Claude rounds as applied, makes the Gemini round **now** (so the pack holds the
questions as they stand; a pack made earlier goes stale), builds the browser pack, and copies the
files to upload into `<folder>/<round>/`. It prints `ROUND=<round> DIR=<folder> QUESTIONS=<n>`, one
line per round (a large module is split into parts: run each part as its own Gemini chat).

Use the session's scratchpad as the folder: the browser tool uploads only files the session may
read, and refuses the repository path when the session was opened elsewhere.

Commit and push now ("<Subject> ch N: apply the accepted fixes of the Claude stage; start the Gemini
stage (<round>)"), so the round exists on GitHub before the long step.

## Step 3. Run it in Gemini

One **new chat per round**. Never reuse a chat, and never paste one model's findings into another.

1. `tabs_context_mcp` (create if empty), then navigate the tab to `https://gemini.google.com/app`.
2. Click **Task** under the prompt box (beside **Chat**). In Chat mode the run failed twice: once
   it vanished, once it stopped after listing the files. In Task mode the placeholder reads
   "Type @ for connectors, skills and more".
3. Run this script in the page. It stops Gemini opening the Windows file picker (which nothing can
   operate) and adds a loader for the prompt:

```js
window.__origInputClick = HTMLInputElement.prototype.click;
HTMLInputElement.prototype.click = function () {
  if (this.type === 'file') { this.setAttribute('aria-label', 'captured file input');
    if (!this.isConnected) { this.style.cssText = 'position:fixed;top:4px;left:4px;z-index:99999;opacity:.01'; document.body.appendChild(this); }
    window.__capturedInput = this; return; }
  return window.__origInputClick.apply(this, arguments); };
const i = document.createElement('input'); i.type = 'file'; i.id = 'prompt-loader'; i.setAttribute('aria-label', 'prompt loader');
i.style.cssText = 'position:fixed;top:2px;left:40px;opacity:.01;z-index:99999'; document.body.appendChild(i); 'hooked'
```

4. Click the **+** in the prompt box, then **Upload files**. Use `find` for the file inputs named
   "captured file input" and "prompt loader". If the first is missing, the menu did not open: click
   **+** and **Upload files** again.
5. `file_upload` to "captured file input": `blind.jsonl`, `full.jsonl`, `criteria.json` and
   `material.txt` (when the folder has it). `file_upload` to "prompt loader": `msg.txt`.
6. Paste the prompt and send, then leave a probe in the page:

```js
const t = await document.getElementById('prompt-loader').files[0].text();
const ed = document.querySelector('.ql-editor[contenteditable="true"], rich-textarea [contenteditable="true"]');
ed.focus(); const dt = new DataTransfer(); dt.setData('text/plain', t);
ed.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
await new Promise(r => setTimeout(r, 7000));
const send = document.querySelector('button[aria-label*="Send"]');
const info = { want: t.length, len: ed.innerText.length, files: document.querySelectorAll('uploader-file-preview').length, send: !!send };
if (info.len < t.length - 50 || info.files < 3 || !send) JSON.stringify({ notSent: true, ...info });
else { send.click(); window.__t0 = Date.now();
  window.__probe = () => { const stop = !!document.querySelector('button[aria-label*="Stop"]');
    const resp = [...document.querySelectorAll('model-response')]; const last = resp[resp.length - 1];
    const codes = last ? [...last.querySelectorAll('code')].map(c => c.innerText) : [];
    const big = codes.sort((a, b) => b.length - a.length)[0] || '';
    const lines = big.split('\n').filter(l => l.trim().startsWith('{')).length;
    if (!stop && !window.__t1 && lines > 5) window.__t1 = Date.now();
    return JSON.stringify({ secs: Math.round(((window.__t1 || Date.now()) - window.__t0) / 1000), stop, lines, bigLen: big.length,
      tail: (last ? last.innerText : '').replace(/\s+/g, ' ').slice(-160), url: location.href }); };
  JSON.stringify({ sent: true, ...info }); }
```

7. Wait by calling `window.__probe()` about every 30 seconds (a script may wait at most 40 seconds
   itself). It is finished when `stop` is false and `lines` is the number of questions plus one.
   A good run takes 2 to 5 minutes.
8. Use `find` for the **Copy code** button on the reply's code block and click it. Then save the
   clipboard and check the line count:

```powershell
$t = Get-Clipboard -Raw
[System.IO.File]::WriteAllText("<folder>\<round>\gemini-reply.jsonl", $t, (New-Object System.Text.UTF8Encoding($false)))
($t -split "`n" | Where-Object { $_.Trim().StartsWith("{") }).Count
```

9. Close the tab.

### Before a session

- **Memory stays off on the review account** (Settings, Personal Intelligence, Memory). With it
  on, Task mode kept a note of earlier modules ("CMA MCQ Audit") and read it in each new chat, so
  rounds were not independent. Switched off on 11 Dec 2026 with the owner's approval; turning it
  off deletes Gemini's stored task memory. Check the switch is still off at the start of a session.
- **Pace: two tabs, new chats about 10 minutes apart.** Three tabs with chats 0 to 6 minutes apart
  brought Google's robot check twice in three hours (11 Dec 2026, about 19 chats).
- **After a robot check, look at the prompt box before uploading.** The old draft can come back
  with its uploads marked failed; clear it, upload again, and confirm the Send button is enabled
  and the address changes to `/app/<id>` after sending.

### When it goes wrong

- **Gemini asks to connect Workspace (Gmail, Docs, Drive):** choose **No, thanks**. That chat is
  then stuck: start a new one.
- **The page returns to an empty new chat, or the reply stops with no jsonl:** the run is lost.
  Start a new chat and repeat step 3. Up to three tries per round; then note it and move to the
  next module (the round stays waiting, and a later run picks it up).
- **Fewer lines than questions plus one, with `stop` false:** send "Continue exactly from the next
  line you had not yet written, with no repetition and no commentary." and join the pieces in order.
- **A usage limit message:** note the time it says, and wait for it; do not switch to another
  model or account. Work on Step 1 of later modules meanwhile.
- **A sign-in page or a "verify you are human" check:** stop the browser work and say so in the
  report; only the owner can pass these.
- **The browser tools stop answering:** stop and report. Do not retry in a loop.

## Step 4. Ingest

```
tr -d '\r' < "<folder>/<round>/gemini-reply.jsonl" | grep -v '^\s*```' | sed '/^\s*$/d' > review/rounds/<round>/findings/gemini.jsonl
node tools/ingest.mjs --round <round> --auditor gemini
```

(`mkdir -p review/rounds/<round>/findings` first.) If ingest refuses the file, read its reasons: a
missing or unknown `item_id` or a broken line means re-running the round, not editing the reply.
A finding the Academic Lead already rejected at the Claude stage is closed by ingest; critical
findings and findings on questions she changed are always shown.

## Step 5. Build, commit, push, log

```
npm run build
git add -A review content && git commit -m "<Subject> ch N: Gemini findings for <round>, run in the browser"
git pull --rebase && git push
```

Add a line to `review/browser-runs.csv` (create it with the header if missing) and commit it with
the findings:

```
date,subject,chapter,round,model,attempts,seconds,questions,findings,critical,major,minor,note
```

## Rules that do not bend

- Gemini sees the files of the round's `browser/` folder and the prompt, and nothing else from the
  repository. No planted faults: never pass `--canaries`.
- Never rule on a finding. Applying the accepted fixes and ingesting the reply is the whole job.
- Nothing is deleted. A round that failed stays; it is run again.
- Never type a password, pass a sign-in, or accept a permission request in the browser.
