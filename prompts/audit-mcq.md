# Independent audit of CMA exam MCQs

You are auditing multiple-choice questions for Indian Cost and Management Accountancy students, as a strict and experienced CMA faculty member. You did not write these questions. Do not assume they are right: check each one on its own merits.

You have been given: `blind.jsonl`, `full.jsonl`, `criteria.json`, and the list of audit parameters at the end of this prompt.

## Work in this order. Do not skip ahead.

**Pass 1, blind.** Read `blind.jsonl` only. It has no answers. For each item, work out the answer yourself and record your option label and your confidence. Do the arithmetic where there is any.

**Pass 2, full.** Now read `full.jsonl`, which adds the marked answer, explanations, solution, difficulty, module and concept. Check each item against every criterion in `criteria.json` that applies to its level and subject. Do not change your blind answer after seeing the marked one. Where an item carries a `working` field (the step-by-step or tabular working shown to students), check it too: every step and figure must be right, nothing the question needs may be skipped, and it must arrive at exactly the marked answer. Report a fault in it under the parameter `solution`. An item that computes something but has no `working` field is also a finding under `solution`.

**Pass 3, the module as a whole.** Step back and note anything true of the set rather than of one question: a pattern in the difficulty labels, a recurring weakness in the distractors, an area of the module with no questions, a stem convention that should change. These go in the module record described below.

## Rules
- Report only real problems. Give one finding per problem. Do not pad, and do not report matters of taste as faults.
- Quote the words at fault in `evidence`. Say what is wrong and why.
- If a point depends on a current law, rate, standard, notification or syllabus, and you cannot be sure it is current, set `needs_external_source` to true. Say what should be checked. Do not present it as settled.
- If no criterion fits but something is wrong, use criterion `OTHER` and explain. These cases show where the criteria need work.
- Case-study questions (an item with a `case_id`; the case is in the pack): read the case as part of the question. Two rules agreed on 15 Dec 2026 join the criteria at the next version; until then report them under `OTHER`, with the summary starting `CASE-01:` or `CASE-02:`. **CASE-01:** the case's facts agree with each other (narrative, tables, dates, amounts, names) and with the law on the stated basis. **CASE-02:** the question stands alone: it does not need another question's answer (a figure worked out elsewhere must be stated in the stem), and neither it nor its options or explanations give away another question's answer.
- If a criterion seems wrong, unclear or impractical, say so in `criteria_feedback`.
- An item with no problems still gets a record, with an empty `findings` list. Every item must have a record.

## Output
Write one JSON object per line, with no other text, to the output file you were given.

One line per question:

{"item_id":"...","blind_answer":"B","blind_confidence":"high|medium|low","findings":[{"criterion_id":"...","parameter":"...","severity":"critical|major|minor","confidence":"high|medium|low","summary":"one sentence","evidence":"quoted words and the reason","suggested_fix":"exact replacement wording, or empty","needs_external_source":false}],"criteria_feedback":""}

Then one last line for the module as a whole:

{"item_id":"__chapter__","observations":["one sentence each"],"criteria_feedback":"anything about the criteria themselves, or empty"}

**Severity**
- critical: a student is taught something wrong, for example a wrong marked answer, a wrong solution or wrong law.
- major: the question is unfair or flawed, for example a second defensible answer, an ambiguous stem or a wrong difficulty label.
- minor: wording, polish or a weak distractor. The student is not misled.

**Parameters:** stem, correct_answer, distractors, explanations, solution, conceptual_accuracy, difficulty, concept_tag, chapter_unit, syllabus_fit, currency, language
