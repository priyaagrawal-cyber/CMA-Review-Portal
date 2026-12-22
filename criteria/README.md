# Where the rules came from

The CMA question bank is reviewed on the rules the CA review already uses. Those rules were agreed for CA Foundation in October 2026, and added to in chat with the owner up to 17 Dec 2026; the CA review's own notes say the later rules "apply to all work from now on: CA Final, CS and CMA at every level". `v0.1.md` here is the CA review's criteria v0.2 carried over for CMA on 22 Dec 2026. It is a draft until the Academic Lead confirms it for CMA (the open points are in `proposed.md`).

There are three kinds of rule, and only the first kind is audited question by question.

## 1. Per-question criteria (audited; in `v<N>.md`)

The "General" table applies to every paper. A table under a paper's name applies to that paper only. The name must be the paper's name exactly as ICMAI prints it, because the tools match on it.

## 2. Checked by script, every run (`npm run validate`)

Four options and exactly one correct · a why on every option · a misconception on every wrong option · no all / none of the above, no duplicate options · the correct option does not stand out by length · unique IDs · numerical working recomputed step by step · attempt names known · no institute names in new questions (a note, never a failure).

## 3. Judged for the whole set, not per question

Each question tests a different idea · every concept has a question · the number of questions per paper and the difficulty split (to be set for CMA).

## 4. Rules agreed with the owner, in force from the start

Agreed in the CA review; they came with the criteria and apply to every CMA question.

| Agreed | Rule | Where it is enforced | In v0.1 as |
|---|---|---|---|
| 23 Nov 2026 | Questions follow the institute's latest study material; a question carries the exam attempts it applies to where the material differs between them. | Writer briefs; attempt names by `npm run validate` | CUR-01 |
| 23 Nov 2026 | Every numerical question shows its working step by step (Given, formula, steps, answer) or as a table; powers shown raised. Concept questions keep a short explanation. | Writer and working briefs; `npm run validate` recomputes each step and checks the last equals the key | SOL-02, and a script check |
| 31 Oct 2026 | A wrong option's explanation says what reasoning leads to it and where that reasoning breaks. | Writer briefs | EXP-01 |
| 9 Dec 2026 | No run of 7 or more words matching the institute's material, past papers, RTPs or MTPs; the material's illustrations, names and figures are not reused. Exception: official definitions from an Act, rule or standard, and fixed legal or technical phrases, use the exact official words. | Writer and ChatGPT resolver briefs | ORI-01 |
| 9 Dec 2026 | If the answer depends on an assumption the facts don't give, the question states it (one line in the stem). Where stating it would give the answer away, a "Basis used" note opens the working instead. | Writer briefs; auditors | STM-02 |
| 10 Dec 2026 | The answer is never the odd one out: where three options share an opening word, wording or amount, or only one option is in two parts, the different one must not be the answer. Three alike with the answer among them is fine. Two and two is the fix for that one case only. | Writer briefs; auditors | DIS-04, and a script note |
| 8 Dec 2026 | No company or person name the institutes use; names from `names/pool.json`, least used first; real names and plain letters allowed. | `npm run validate` prints a NOTE (never a failure); `tools/names.mjs` | Script check |
| 12 Dec 2026 | Syllabus cycles. Direct Tax and Indirect Tax papers are rewritten whole once a year, when the Finance Act applies. Every other paper goes module by module: a module whose content changed has all its questions replaced, after a reviewer confirms the list of changed modules. Unchanged modules carry forward, with one model re-reading every question against the new material and a spot check on a sample. Replaced questions are retired, never deleted. | Process rule; not audited per question | Not a per-question criterion |
| 15 Dec 2026 | Case studies. **CASE-01:** the facts of a case agree with each other and with the law on the stated basis. **CASE-02:** each question of a case stands alone: none needs another question's answer, and none gives away another's answer. | Auditors report such points under OTHER with the summary starting "CASE-01:" or "CASE-02:" (`prompts/audit-mcq.md`) | Not yet a row |
| 17 Dec 2026 | Where the institute has not released material for the coming attempt, the questions follow the latest material it has. The paper is never left blank. | Writer briefs | CUR-01 |
| 17 Dec 2026 | Anything shown to students that a reviewer is not checking is cross-checked by a second AI against the study material before it goes on the website. | Student-site extras | Process rule |

A rule the owner agrees for CMA from now on is added to this table and to `proposed.md` the same day, and goes into the next version when the owner asks for one.
