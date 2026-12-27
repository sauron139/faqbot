#!/usr/bin/env bash
# Builds data/notes/<COURSE>.md from the course folders' notes.md files, then (with --upload) copies the notes and
# data/style.md to the bot's server and restarts the bot.
#
#   scripts/sync-notes.sh               build only; shows what the bot will get
#   scripts/sync-notes.sh --upload      build, upload, restart
#
# Settings (in .env or the environment):
#   NOTES_SOURCE  folder that holds the course folders (default: the folder above this repo)
#   BOT_SERVER    ssh target of the server, e.g. root@1.2.3.4   BOT_DIR  bot folder there (default /opt/faqbot)
set -euo pipefail
cd "$(dirname "$0")/.."
env_value() { [ -f .env ] && grep -E "^$1=" .env | tail -1 | cut -d= -f2- || true; }
SOURCE="${NOTES_SOURCE:-$(env_value NOTES_SOURCE)}"; SOURCE="${SOURCE:-..}"
SERVER="${BOT_SERVER:-$(env_value BOT_SERVER)}"
DIR="${BOT_DIR:-$(env_value BOT_DIR)}"; DIR="${DIR:-/opt/faqbot}"

out=data/notes; tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
for course_dir in "$SOURCE"/*/; do
  course=$(basename "$course_dir")
  case "$course" in _*|faqbot|CBT-*|.*) continue;; esac
  files=$(find "$course_dir" -mindepth 2 -maxdepth 2 -name notes.md | sort)
  [ -z "$files" ] && continue
  {
    echo "# $course"
    for f in $files; do
      echo; echo "## Topic: $(basename "$(dirname "$f")")"; echo
      cat "$f"; echo
    done
  } > "$tmp/$course.md"
done

mkdir -p "$out"
# Only the course files built above are replaced. Hand-written notes in data/notes (the *-guide.md study guides,
# 00-assignments.md, 00-course-materials.md, 00-course-outlines.md) are never deleted: they have no other copy.
cp "$tmp"/*.md "$out"/ 2>/dev/null || true
echo "Notes for the bot:"
for f in "$out"/*.md; do [ -e "$f" ] && printf '  %-12s %3d topics  %4d KB\n' "$(basename "$f" .md)" "$(grep -c '^## Topic:' "$f")" "$(( $(wc -c < "$f") / 1024 ))"; done
total=$(cat "$out"/*.md data/style.md 2>/dev/null | wc -c)
echo "  total about $(( total / 1024 )) KB (about $(( total / 4000 ))k tokens per AI question, mostly cached)"
npm run -s check

if [ "${1:-}" = "--upload" ]; then
  [ -n "$SERVER" ] || { echo "Set BOT_SERVER in .env (e.g. BOT_SERVER=root@1.2.3.4)"; exit 1; }
  ssh -o BatchMode=yes "$SERVER" "mkdir -p '$DIR/data/notes'"
  scp -q "$out"/*.md "$SERVER:$DIR/data/notes/"           # every notes file; nothing on the server is deleted
  [ -f data/style.md ] && scp -q data/style.md "$SERVER:$DIR/data/style.md"
  ssh -o BatchMode=yes "$SERVER" "cd '$DIR' && docker compose restart bot >/dev/null && sleep 10 && docker compose logs --tail 4 bot"
fi
