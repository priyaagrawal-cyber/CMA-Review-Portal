#!/bin/bash
# Record a module's fixes as applied, make its Gemini round and browser pack, and copy the files
# to upload into a folder the Claude Code session may read.
#
#   bash tools/browser/stage-gemini.sh <Subject> <chapterNo> <outDir> [changed,ids]
#
# - Skips the "applied" step for rounds that already have applied.json.
# - Skips make-round when the module already has a Gemini round waiting for its reply.
# - Writes <outDir>/{blind.jsonl,full.jsonl,criteria.json,material.txt,msg.txt} and prints ROUND=<name>.
set -e
SUBJECT="$1"; N="$2"; OUT="$3"; CHANGED="$4"
cd "$(dirname "$0")/../.."
node tools/ledger.mjs >/dev/null
INFO=$(node -e 'const L=JSON.parse(require("fs").readFileSync("dist/ledger.json","utf8"));const c=L.chapters.find(c=>c.level==="Foundation"&&c.subject===process.argv[1]&&c.chapter_no===Number(process.argv[2]));if(!c){console.log("NONE");process.exit()}console.log([c.next.action,c.next.auditor||"-",c.current_rounds.join(",")].join(" "))' "$SUBJECT" "$N")
set -- $INFO; ACTION=$1; AUD=$2; ROUNDS=$(echo $3 | tr ',' ' ')
echo "next step: $ACTION $AUD"
if [ "$ACTION" = "apply" ]; then
  first=1
  for r in $ROUNDS; do
    [ -f review/rounds/$r/applied.json ] && continue
    if [ $first = 1 ]; then node tools/apply-decisions.mjs --round $r --mark-only --by claude-code --changed "$CHANGED" --note "Applied by Claude Code before the Gemini stage; the other accepted rulings were already changed in the question by the reviewer." | tail -1; first=0
    else node tools/apply-decisions.mjs --round $r --mark-only --by claude-code --note "Applied by Claude Code before the Gemini stage." | tail -1; fi
  done
  node tools/ledger.mjs >/dev/null
  INFO=$(node -e 'const L=JSON.parse(require("fs").readFileSync("dist/ledger.json","utf8"));const c=L.chapters.find(c=>c.level==="Foundation"&&c.subject===process.argv[1]&&c.chapter_no===Number(process.argv[2]));console.log([c.next.action,c.next.auditor||"-",c.current_rounds.join(",")].join(" "))' "$SUBJECT" "$N")
  set -- $INFO; ACTION=$1; AUD=$2; ROUNDS=$(echo $3 | tr ',' ' ')
fi
if [ "$ACTION" = "start" ] && [ "$AUD" = "gemini" ]; then
  node tools/make-round.mjs --level Foundation --subject "$SUBJECT" --chapter "$N" --auditor gemini | head -3
  node tools/ledger.mjs >/dev/null
  ROUNDS=$(node -e 'const L=JSON.parse(require("fs").readFileSync("dist/ledger.json","utf8"));const c=L.chapters.find(c=>c.level==="Foundation"&&c.subject===process.argv[1]&&c.chapter_no===Number(process.argv[2]));console.log(c.current_rounds.join(" "))' "$SUBJECT" "$N")
elif ! { [ "$ACTION" = "upload" ] && [ "$AUD" = "gemini" ]; }; then
  echo "NOT READY: this module's next step is '$ACTION $AUD', not the Gemini stage"; exit 3
fi
for G in $ROUNDS; do
  [ "$(node -e 'console.log(require("./review/rounds/'$G'/manifest.json").auditor)')" = "gemini" ] || continue
  [ -f review/rounds/$G/summary-gemini.json ] && continue
  node tools/pack-browser.mjs --round $G | tail -1
  D="$OUT/$G"; mkdir -p "$D"
  cp review/rounds/$G/browser/blind.jsonl review/rounds/$G/browser/full.jsonl review/rounds/$G/browser/criteria.json "$D/"
  [ -f review/rounds/$G/browser/material.txt ] && cp review/rounds/$G/browser/material.txt "$D/"
  cp review/rounds/$G/browser/1-paste-this-prompt.md "$D/msg.txt"
  echo "ROUND=$G DIR=$D QUESTIONS=$(wc -l < "$D/blind.jsonl")"
done
