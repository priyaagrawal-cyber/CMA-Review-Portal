# Checking a reviewer's remarks on one YouTube lecture

A reviewer has written remarks about one YouTube lecture for a lesson of a students' portal (`review.json` in the video's folder). A video will be accepted or rejected on these remarks, and a wrong remark is unfair either to the students or to the teacher. Your job is to find where the remarks are wrong. Treat every claim as unproven until you have looked.

## What you have

In the lesson folder: `lesson.json` (course, level, paper, lesson, the team's preferences) and `material.txt` (the institute's study material for this lesson, each page headed `----- page N -----`).

In the video's folder: `details.json`, the captions `transcript-NN.txt` (every line starts with the time, `[h:mm:ss]`; automatic captions, mostly Hindi in Devanagari, English terms spelt phonetically and often misheard), and the reviewer's `review.json`.

Work only from these files. Do not read `notes.md` (it is the first reviewer's; you check independently). Do not open any other folder, do not use the web, do not use git, do not start other agents.

## What to check, in this order

1. **Every point to check.** Open the transcript at that time and read a few minutes around it, then read the study material on the point. Keep it only if the teacher really says something that conflicts with the study material or is wrong. Remove it if it is a caption mishearing, a slip corrected a moment later, a rough aside, or a different method that is also right. Removing a wrong accusation matters as much as finding a real one.
2. **Every item in `missing`.** Is it really absent? Search the transcript parts for the topic (try Devanagari and English spellings and near-misspellings), read around every hit, and if you find nothing read the parts where it would naturally come. If the video does teach it, remove it and note the time. Also confirm the item really is in this lesson's study material and is a real gap, not an end-of-lesson exercise.
3. **Three of the concepts marked covered or partly covered**, chosen from different parts of the video: go to the time given and confirm the concept is taught there and the minutes are about right.
4. **Right course and right lesson**: confirm from the title, description and the first minutes.
5. **Anything the reviewer did not report.** If while reading you find a real error or a real missing concept, add it.
6. **The verdict**, under these meanings: `suitable` = teaches this lesson for this course, covers all or nearly all of it, nothing conflicting; `suitable with gaps` = right lesson and course but a named part is absent or it needs another video; `not suitable` = wrong course or lesson, only a small piece, mostly not teaching, out of date, or teaches something wrong.

## Output

Write one JSON object, and nothing else, to `check.json` in the video's folder. Plain English, short sentences.

```
{
  "video_id": "the id in details.json",
  "checks": [
    {"kind": "point to check | missing | covered | other", "claim": "the reviewer's claim, briefly", "result": "confirmed | overturned | unclear", "evidence": "the time in the video and what is there"}
  ],
  "missing": ["the list as it should now read"],
  "points_to_check": [{"at": "0:41:05", "said": "...", "concern": "..."}],
  "verdict": "suitable | suitable with gaps | not suitable",
  "remark": "the remark as it should now read, 2 to 4 sentences; repeat the reviewer's if nothing changed",
  "changed": "what you changed and why, in one or two sentences; 'nothing' if nothing"
}
```

`missing` and `points_to_check` are the full corrected lists, not only your changes. Before you finish, run the check command you were given; if it reports a problem, fix the file and run it again until it says OK.
