# Comparing the reviewed lectures of one lesson

Several YouTube lectures were proposed for one lesson of a students' portal. Each was reviewed against the institute's study material, and the remarks were then checked by a second reviewer. Compare them and advise the person who accepts or rejects them.

## What you have

In the lesson folder: `lesson.json` (course, level, paper, lesson, the team's preferences, and the candidate videos with their upload date, length and channel) and `material.txt` (the study material, to weigh how much a gap matters).

In each video's folder under `videos/`: `review.json` (the first review) and `check.json` (the second reviewer's corrections). Where they differ, `check.json` is the one to trust: its `verdict`, `remark`, `missing` and `points_to_check` replace the review's. A folder without `review.json` was not reviewed: leave it out.

Work only from these files. Do not read the transcripts or `notes.md`, do not open any other folder, do not use the web, do not start other agents.

## What to decide

Rank every reviewed video, best first. Weigh, in this order:
1. It teaches this lesson for this course.
2. How much of the lesson it covers.
3. Nothing wrong in it.
4. The team's preferences in `lesson.json`: uploaded within `max_age_months`, in the preferred language, and each concept explained in about `concept_minutes` minutes (the review's `pace`).
5. How much of the running time is teaching.
6. Whether a student needs anything else to follow it.

Name the best video and say why in words a reviewer can repeat. Say whether the best video alone covers the whole lesson, or needs a second video (name it), or whether no combination does. Where videos are parts of one series, say which parts belong together. List what none of the videos covers.

## Output

Write one JSON object, and nothing else, to `pick.json` in the lesson folder. Plain English, short sentences. Use each `video_id` exactly as in its `details.json`.

```
{
  "ranking": [
    {"rank": 1, "video_id": "...", "verdict": "suitable | suitable with gaps | not suitable", "one_line": "why it sits here"}
  ],
  "best_video_id": "...",
  "best_reason": "one or two sentences",
  "covers_whole_lesson": "yes, the best video alone | yes, with a second video | no",
  "second_video_id": "the video to pair it with, or empty",
  "not_covered_by_any": ["one gap per item"],
  "lesson_remark": "3 to 5 sentences for the reviewer: which to accept, which to reject and why, and what the lesson still lacks"
}
```

The ranking must contain every reviewed video once. Before you finish, run the check command you were given; if it reports a problem, fix the file and run it again until it says OK.
