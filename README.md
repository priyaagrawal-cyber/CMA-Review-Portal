# CMA Academic Review

Private, internal review of the CMA question bank (multiple-choice questions for ICMAI's Foundation, Intermediate and Final levels). Run by the Academic Lead through Claude Code, VS Code and Git, and by reviewers in the browser once the portal is hosted.

It is a copy of the CA Academic Review, made on 22 Dec 2026: the same tools, pages and review order, with ICMAI for ICAI, CMA for CA and Module for Chapter. It holds no CA questions and no CA review history.

Three documents matter:
- `CLAUDE.md`: the workflow, phrase by phrase. Claude Code reads it; the portal's Help page shows the same text.
- `SETUP.md`: one-time setup of GitHub, laptops and hosting.
- `port/rules.mjs`: every difference between the CA review's code and this copy.

## How the review works

```
Questions are written from ICMAI's study material, module by module
   -> 1. Claude audits the module against the criteria        (status: Claude Generated)
   -> 2. Gemini audits the same questions in the browser       (Gemini Generated)
   -> 3. ChatGPT resolves: rules what is not a judgement call,
         corrects the questions and checks each one itself     (GPT Generated)
   -> 4. the reviewer rules on the judgement calls that are left (GPT Audited)
   -> the module is signed off (review/signoff.md) and exported (dist/export/)
```

A model never sees another model's findings before it has given its own.

## Layout

| Path | Holds |
|---|---|
| `content/mcq/<level>/<paper>/<module>.json` | The questions, one file per module |
| `syllabus/cma.json` | ICMAI's papers and modules, with the study-material link and pages of each |
| `criteria/v<N>.md` | Criteria, one file per version, never edited after the next exists |
| `prompts/` | The auditor's instructions |
| `materials/index.json` | ICMAI study material per module: links and page numbers only |
| `review/rounds/<round>/` | `pack/` (what an auditor sees), `findings/`, `decisions.md` |
| `review/signoff.md` | Signed-off modules |
| `tools/`, `server/` | The CA review's programs, ported by `port/port-from-ca.mjs`. Do not edit them here |
| `tools/cma/` | Programs written for CMA only |
| `port/` | The port script and its rules |
| `dist/` | The portal and the export, generated, never committed |

## Commands

```
npm install
npm run validate
npm run materials
npm run round -- --level Foundation --subject "Fundamentals of Financial and Cost Accounting" --module 1 --chain 2
npm run stage -- --round <round>          stage the pack for an auditor agent
npm run ingest -- --round <round> --auditor claude --from <file>
npm run build && npm run serve            portal at http://localhost:8080/
npm run port -- --from "<CA Review folder>"    bring in the CA review's latest tools
```

## Hosting

`Dockerfile` and `.github/workflows/deploy.yml` build the portal from the repository and deploy it to Cloud Run on every push of code to `main`, behind Google sign-in. Steps in `SETUP.md`. Not hosted yet (25 Dec 2026): to go under the GitHub account `priyaagrawal-cyber` and the same Google Cloud account as the CA portal.
