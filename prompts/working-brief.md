# Brief: add step-by-step or tabular working to numerical questions

The owner wants every question that involves working (calculation, journal entry, adjustment, statement) to show its solution the way a good teacher writes it on the board or a topper writes it in the exam: step by step, or in a table where a table reads better. Concept questions (no working) are left alone.

## What you may change
Only add a `working` field to a question. **Do not change** `stem`, `options` (text, correct, why, misconception), `solution`, `difficulty`, `id` or any other field. The answers were verified by the Academic Lead; the working must arrive at exactly the marked answer.

## The format (checked by `npm run validate`, defined in tools/working.mjs)
```json
"working": { "blocks": [
  { "type": "given",   "items": ["Principal (P) = ₹50,000", "Rate (r) = 8% p.a.", "Time (n) = 3 years"] },
  { "type": "formula", "text": "A = P × (1 + r)^n" },
  { "type": "step",    "text": "1 + r = 1 + 0.08 = 1.08", "calc": "1+0.08", "value": 1.08 },
  { "type": "step",    "text": "(1.08)^3 = 1.259712", "calc": "1.08^3", "value": 1.259712 },
  { "type": "step",    "text": "A = 50,000 × 1.259712 = ₹62,985.60", "calc": "50000*1.259712", "value": 62985.6 },
  { "type": "answer",  "text": "Amount after 3 years = ₹62,985.60", "value": 62985.6 }
] }
```
- `given`: the data from the stem, one item each, with symbols if a formula uses them.
- `formula`: the rule or formula used (when there is one). Several formula blocks are fine.
- `step`: one operation per step, written out with the numbers, Indian digit grouping (₹1,21,000), units. Steps are numbered automatically: don't write "Step 1".
  - Add `calc` (plain arithmetic: digits, + − * / ^ ( ), sqrt(), ln(), log10(), exp(), pow(), abs()) and `value` (a number) wherever the step is a computation. The program recomputes every `calc` and fails the question if it doesn't equal `value` (0.5% tolerance), so round `value` the way the step text does.
- `table`: for accounting layouts. `head` (column titles), `rows` (each the same length as head), `align` ("l" or "r" per column; amounts "r"), optional `caption`. Use:
  - Journal entries: head ["Date", "Particulars", "L.F.", "Dr (₹)", "Cr (₹)"] or the short form ["Particulars", "Dr (₹)", "Cr (₹)"]; the credit line starts with two spaces and "To" ("  To Sales A/c"); the narration as its own row in brackets.
  - Ledger accounts, bank reconciliation, working notes, statements: the layout ICMAI uses for that topic, short and clean.
  - Several small tables are better than one big one.
- `note`: a short remark only where it prevents a common mistake (e.g. "Trade discount is not recorded in the books").
- `answer`: last block, exactly one. Its `text` states the result in words. Its `value` (when the answer is a number) must appear in the correct option's text.

## How maths is written (owner's rule, 23 Nov 2026 — the display depends on it)
- **Powers:** write them with `^`, never as plain text like "to the power". Single token: `x^3`, `u^4`. Anything longer goes in brackets: `(1.21)^(1/2)`, `(Closing ÷ Opening)^(1/n)`, `e^(3x)`, `u^(n+1)`. The portal shows these raised, as in print (no ^ visible). Unicode squares/cubes (x², x³) are also fine.
- **Definite integrals:** write `∫_{a}^{b} f(x) dx`, e.g. `∫_{−3}^{3} (9 − x^2) dx`, `∫_{0}^{∞} …`. The portal shows a tall ∫ with the upper limit by its top hook and the lower limit by its tail, as in the textbook. Never write "∫ from a to b of".
- **Evaluated brackets:** `[9x − x^3/3]_{−3}^{3}` shows the limits after the bracket.
- **Square roots:** `√1.21`, `√(x + 1)`.
- `calc` stays plain arithmetic with `^` for powers (it is never shown).

## Which questions need working
- Yes: any computation (interest, annuity, ratios, statistics, probability, depreciation, profit, balances), any question whose answer is a journal entry, posting, ledger balance, adjustment or statement figure, and any multi-step reasoning with numbers.
- No: definitions, classifications and principles where nothing is worked out. Leave those without a `working` field.
- If a question is borderline, add short working (given + 1–2 steps + answer).

## Check before finishing
1. `npm run validate -- --level <Level>` in `C:/Users/priya/Projects/ca-academic-review` passes with no failure in your file.
2. Every working arrives at the marked answer; nothing contradicts the option explanations.
3. Do not commit. Do not touch any other file.

Report: questions in the module, how many got working (steps / tables / both), how many left without and why, and any question where the marked answer looked doubtful while you worked (do not change it; list it).
