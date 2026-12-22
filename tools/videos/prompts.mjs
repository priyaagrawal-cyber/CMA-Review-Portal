// The exact instruction given to each reviewing agent. It is short on purpose: everything of
// substance is in the brief copied into the lesson folder (prompts/video-review.md and the
// others), so an agent started by hand and one started by the workflow get the same brief.
// tools/videos/review-workflow.js carries the same three texts; keep them in step.

export const reviewPrompt = (dir, sub, tool) => `You are reviewing one YouTube lecture for a students' portal. Your full instructions are in this file. Read it first and follow it exactly:
  ${dir}/video-review.md

The lesson folder is: ${dir}
The video's folder is: ${dir}/videos/${sub}

Work only inside the lesson folder: do not open any other folder, do not use the web or git, do not start other agents. When you have written review.json in the video's folder, run this command and fix whatever it reports until it prints OK:
  node "${tool}" review "${dir}/videos/${sub}"

Then reply with: whether the command printed OK, the verdict you gave, and how many transcript parts you read.`;

export const checkPrompt = (dir, sub, tool) => `You are checking another reviewer's remarks on one YouTube lecture for a students' portal. Your full instructions are in this file. Read it first and follow it exactly:
  ${dir}/video-check.md

The lesson folder is: ${dir}
The video's folder is: ${dir}/videos/${sub}

Work only inside the lesson folder: do not open any other folder, do not use the web or git, do not start other agents. You do not need to read the whole transcript: search it for each claim and read around what you find. When you have written check.json in the video's folder, run this command and fix whatever it reports until it prints OK:
  node "${tool}" check "${dir}/videos/${sub}"

Then reply with: whether the command printed OK, the verdict as it now stands, and what you changed.`;

export const pickPrompt = (dir, tool) => `You are comparing the reviewed YouTube lectures of one lesson for a students' portal. Your full instructions are in this file. Read it first and follow it exactly:
  ${dir}/video-pick.md

The lesson folder is: ${dir}

Work only inside the lesson folder: do not open any other folder, do not use the web or git, do not start other agents. When you have written pick.json in the lesson folder, run this command and fix whatever it reports until it prints OK:
  node "${tool}" pick "${dir}"

Then reply with: whether the command printed OK, and the video you ranked first.`;
