# Reviewing one YouTube lecture for one lesson

You are reviewing one YouTube lecture for a study portal for Indian professional-course students (CS, CMA, CMA). On each lesson's page the portal shows free YouTube lectures picked for that lesson. A person on the team will accept or reject this video on the strength of your remarks, so they must be accurate, specific and fair to the teacher.

## What you have

In the lesson folder:
- `lesson.json`: the course, level, paper and lesson; the team's preferences (`preferences`); and the list of candidate videos.
- `material.txt`: the institute's own study material for this lesson. This is what the video is measured against. Each page is headed `----- page N -----`.

In the video's folder:
- `details.json`: what YouTube says about the video (title, channel, upload date, length, description, caption language).
- `transcript-01.txt`, `transcript-02.txt`, ...: the video's captions in order. Every line starts with the time in the video, `[h:mm:ss]`. `details.json` lists the parts.

Work only from these files. Do not open any other folder, do not use the web, do not use git, do not start other agents.

## How to work

1. Read `lesson.json`, then `material.txt` in full. List for yourself the lesson's concepts: its headings and the kinds of problem or illustration it works. The end-of-lesson matter (lesson round-up, glossary, test-yourself questions, further readings) is not a concept.
2. Read `details.json`.
3. Read every transcript part in order, in full. Do not skim, do not sample, and do not search instead of reading. After each part, append short notes to `notes.md` in the video's folder (concepts taught with their start times, problems solved, anything doubtful, time not spent teaching), so nothing is lost on a long video.
4. The captions are YouTube's automatic captions, mostly Hindi in Devanagari with English terms spelt phonetically. Words are often misheard. Read through that. You cannot see the board or screen: where that limits your judgement, say so instead of guessing.

## What to judge

- **Right lesson, right course.** Does it teach this lesson, and is it made for this course and level (not a school class or another institute's course)? Which exam attempt does it say it is for?
- **Kind of lecture.** Full teaching of the lesson, a one-shot revision, question practice, a short tip, one part of a series, or several lessons in one video. If it is one part of a series, say which part and what the other parts would add. If only part of the video is on this lesson, give that part's start and end time.
- **Concept by concept.** For each concept of the lesson in the study material: covered, partly covered or not covered; the time it starts; and about how many minutes the teacher spends on it.
- **Pace.** The team prefers teachers who explain each concept in about the number of minutes given in `preferences.concept_minutes`. Say whether the lecture is concise, mixed or slow against that, and give the typical minutes per concept and the longest stretch.
- **Missing.** What a student needs from this lesson and would not get from this video. Real gaps only: a concept, a provision, a type of problem. Do not list the end-of-lesson exercises.
- **Beyond the material.** Anything taught that the lesson's study material does not have.
- **Points to check.** Anything the teacher says that conflicts with the study material or is wrong. Quote it with its time. Report only what you would stand behind after re-reading the passage: a caption mishearing is not an error, a slip the teacher corrects a moment later is not an error, a rough aside is not an error, and a different but correct method is not an error.
- **Time not teaching.** Roughly what share of the running time is greetings, technical trouble, chat or selling courses. Whether the student needs something else to follow it (a paid book, notes, the other parts).
- **Recency.** The upload date and the attempt it was made for, against today's date in `lesson.json` (`staged_on`) and `preferences.max_age_months`. If the study material reflects a newer syllabus or a later amendment than the video, say what is affected.

## Verdict

- `suitable`: teaches this lesson for this course, covers all or nearly all of it, and nothing found that conflicts with the study material.
- `suitable with gaps`: right lesson and course, but a named part is absent, or it needs another video (for example the other parts of its series) to complete the lesson.
- `not suitable`: wrong course or lesson, only a small piece of the lesson, mostly not teaching, out of date, or it teaches something wrong.

## Output

Write one JSON object, and nothing else, to `review.json` in the video's folder. Plain English, short sentences. Times as `h:mm:ss`.

```
{
  "video_id": "the id in details.json",
  "parts_read": 12,
  "relates_to_lesson": "yes | partly | no",
  "relates_reason": "one or two sentences",
  "made_for": "course, level and exam attempt the video itself says it is for",
  "right_course": true,
  "lecture_type": "full teaching of the lesson | one-shot revision | question practice | short tip or trick | one part of a series | several lessons in one video | other",
  "series_note": "which part of how many, and what the other parts add; empty if it stands alone",
  "language": "Hindi | Hindi with English terms | English | ...",
  "lesson_part": {"from": "0:02:10", "to": "1:48:30"},
  "concepts": [
    {"concept": "a concept of the lesson, in the study material's words", "status": "covered | partly covered | not covered", "at": "0:12:40", "minutes": 4, "note": "optional"}
  ],
  "missing": ["one gap per item"],
  "beyond_material": ["one item each"],
  "points_to_check": [{"at": "0:41:05", "said": "what the teacher said, in English", "concern": "why it conflicts with the study material or is wrong"}],
  "not_teaching_percent": 8,
  "not_teaching_note": "what the time goes on",
  "depends_on": "other parts, a paid book or notes the student needs; empty if none",
  "recency_note": "upload date, attempt, and whether anything is out of date",
  "caption_quality": "good | usable | poor",
  "pace": "concise | mixed | slow",
  "pace_note": "typical minutes per concept and the longest stretch",
  "strengths": ["one each"],
  "verdict": "suitable | suitable with gaps | not suitable",
  "remark": "2 to 4 sentences a busy reviewer can act on: what it is, what is good, what is missing or doubtful, and what to do with it",
  "confidence": "high | medium | low"
}
```

For a concept that is not covered, leave `at` empty and `minutes` 0. `parts_read` must equal the number of transcript parts. Before you finish, run the check command you were given; if it reports a problem, fix the file and run it again until it says OK.
