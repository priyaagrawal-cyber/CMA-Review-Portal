export const meta = {
  name: 'review-lesson-videos',
  description: 'For each lesson: reviewers read the staged YouTube lectures against the study material, a second reviewer checks the remarks, then the lesson is ranked',
  whenToUse: 'Many lessons to review at once. Give it the plan printed by: node tools/videos/find.mjs --plan --level <Level> [--paper N]',
  phases: [
    { title: 'Review', detail: 'one reviewer per video reads the whole transcript' },
    { title: 'Check', detail: 'a second reviewer tests the remarks' },
    { title: 'Rank', detail: 'one agent per lesson compares the reviewed videos' },
  ],
}

// Run with the Workflow tool: scriptPath = this file, args = the JSON printed by
//   node tools/videos/find.mjs --plan --level <Level> [--paper N] [--lesson K]
// plus "model": "sonnet" (the reviewers' model; left out, they use the session's model).
//
// The plan names each lesson's folder and gives one character per staged video, in the order to try
// them: 0 not reviewed, r reviewed but not checked, p passed, f failed. It carries no video ids:
// each agent asks check-output.mjs for its video's folder by position.
//
// Each lesson: review videos until `target` pass or all staged are tried; every review is followed
// by a check; then one agent ranks the lesson. The agents write review.json, check.json and
// pick.json in the working folders; afterwards run ingest.mjs and sheet.mjs.
// The briefs are the files copied into each lesson folder (prompts/video-*.md).

const { tool, root, model, target, papers } = args

const DONE = {
  type: 'object',
  properties: {
    ok: { type: 'boolean', description: 'true if the check command printed OK' },
    verdict: { type: 'string', description: 'suitable, suitable with gaps or not suitable (empty for a ranking)' },
    note: { type: 'string' },
  },
  required: ['ok'],
}
const PASS = ['suitable', 'suitable with gaps']
const opts = (label, phase) => ({ label, phase, schema: DONE, ...(model ? { model } : {}) })

const lessons = papers.flatMap((p) => Object.entries(p.lessons).map(([no, state]) => ({
  label: `${p.label}.${no}`,
  dir: `${root}/${p.slug}/lesson-${String(no).padStart(2, '0')}`,
  videos: [...state].map((ch, i) => ({ n: i + 1, reviewed: ch !== '0', checked: ch === 'p' || ch === 'f', passed: ch === 'p' })),
})))

const where = (dir, n) => `The lesson folder is: ${dir}
The video's folder is printed by this command. Run it first:
  node "${tool}" folder "${dir}" ${n}

Work only inside the lesson folder: do not open any other folder, do not use the web or git, do not start other agents.`

const reviewPrompt = (dir, n) => `You are reviewing one YouTube lecture for a students' portal. Your full instructions are in this file. Read it first and follow it exactly:
  ${dir}/video-review.md

${where(dir, n)} When you have written review.json in the video's folder, run this command and fix whatever it reports until it prints OK:
  node "${tool}" review "<the video's folder>"

Then reply with: whether the command printed OK, the verdict you gave, and how many transcript parts you read.`

const checkPrompt = (dir, n) => `You are checking another reviewer's remarks on one YouTube lecture for a students' portal. Your full instructions are in this file. Read it first and follow it exactly:
  ${dir}/video-check.md

${where(dir, n)} You do not need to read the whole transcript: search it for each claim and read around what you find. When you have written check.json in the video's folder, run this command and fix whatever it reports until it prints OK:
  node "${tool}" check "<the video's folder>"

Then reply with: whether the command printed OK, the verdict as it now stands, and what you changed.`

const pickPrompt = (dir) => `You are comparing the reviewed YouTube lectures of one lesson for a students' portal. Your full instructions are in this file. Read it first and follow it exactly:
  ${dir}/video-pick.md

The lesson folder is: ${dir}

Work only inside the lesson folder: do not open any other folder, do not use the web or git, do not start other agents. When you have written pick.json in the lesson folder, run this command and fix whatever it reports until it prints OK:
  node "${tool}" pick "${dir}"

Then reply with: whether the command printed OK, and the video you ranked first.`

// One video: review it (unless already reviewed), then check it. Returns whether it passed.
async function one(l, v) {
  let verdict = null
  if (!v.reviewed) {
    const r = await agent(reviewPrompt(l.dir, v.n), opts(`review ${l.label} #${v.n}`, 'Review'))
    if (!r || !r.ok) return { n: v.n, failed: true }
    verdict = (r.verdict || '').toLowerCase().trim()
  }
  const c = await agent(checkPrompt(l.dir, v.n), opts(`check ${l.label} #${v.n}`, 'Check'))
  if (!c || !c.ok) return { n: v.n, reviewed: true, failed: true } // the review is written; its check is still owed
  if (c.verdict) verdict = c.verdict.toLowerCase().trim()
  return { n: v.n, reviewed: true, checked: true, passed: PASS.includes(verdict), verdict }
}

// One lesson from start to finish: checks left over, reviews until enough pass, then the ranking.
async function lesson(l) {
  const max = l.videos.length
  let passed = l.videos.filter((v) => v.passed).length
  let tried = l.videos.filter((v) => v.reviewed).length
  let failed = 0
  let got = 0 // agents that got through in this run
  const count = (out) => {
    for (const o of out) {
      if (o && o.reviewed && !o.wasReviewed) tried++
      if (o && o.checked) { got++; if (o.passed) passed++ } else failed++
    }
  }
  // Reviews left half-done by an earlier run (reviewed, not checked) are finished first.
  const half = l.videos.filter((v) => v.reviewed && !v.checked)
  if (half.length) count((await parallel(half.map((v) => () => one(l, v)))).map((o) => o && { ...o, wasReviewed: true }))
  const queue = l.videos.filter((v) => !v.reviewed)
  while (queue.length && passed < target && tried < max && failed === 0) {
    const batch = queue.splice(0, Math.min(target - passed, max - tried))
    count(await parallel(batch.map((v) => () => one(l, v))))
  }
  let ranked = false
  if (tried >= 2 && failed === 0) {
    const p = await agent(pickPrompt(l.dir), opts(`rank ${l.label}`, 'Rank'))
    ranked = Boolean(p && p.ok)
    if (ranked) got++
  }
  log(`${l.label}: ${tried} reviewed, ${passed} passed${ranked ? ', ranked' : ''}${failed ? `, ${failed} did not finish` : ''}`)
  return { lesson: l.label, tried, passed, ranked, failed, nothing: got === 0 }
}

// Lessons are taken a few at a time (args.together, 2 unless given) and each is finished before the
// next starts, so the sheet fills lesson by lesson and an interruption leaves little half-done.
// If a whole group gets nothing through (a usage limit), the run stops there instead of failing its way down the list.
const together = Math.max(1, Number(args.together) || 2)
const results = []
let stopped = ''
for (let i = 0; i < lessons.length; i += together) {
  const group = lessons.slice(i, i + together)
  const out = (await parallel(group.map((l) => () => lesson(l)))).filter(Boolean)
  results.push(...out)
  if (!out.length || out.every((r) => r.nothing)) {
    stopped = `stopped at ${group[0].label}: no review got through (a usage limit, most likely); ${lessons.length - i - group.length} lesson(s) not started`
    log(stopped)
    break
  }
}

const done = results.filter(Boolean)
return {
  ...(stopped ? { stopped } : {}),
  lessons: done.length,
  finished: done.filter((r) => r.failed === 0 && (r.ranked || r.tried < 2)).length,
  with_enough_passed: done.filter((r) => r.passed >= target).length,
  not_finished: done.filter((r) => r.failed > 0 || (!r.ranked && r.tried >= 2)).map((r) => r.lesson),
  per_lesson: done.map((r) => `${r.lesson}: ${r.tried} reviewed, ${r.passed} passed${r.ranked ? ', ranked' : ''}${r.failed ? `, ${r.failed} did not finish` : ''}`),
  next: 'node tools/videos/ingest.mjs --level <Level>, then node tools/videos/sheet.mjs',
}
