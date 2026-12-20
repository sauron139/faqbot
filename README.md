# The Department of Physics: WhatsApp FAQ bot

Answers common class questions on WhatsApp: today's timetable, exam dates, what's due, where the notes are,
how to use the CBT. Built on [`@whiskeysockets/baileys`](https://github.com/WhiskeySockets/Baileys).
Based on the template by @faceless6135.

## What people can ask
In groups, start with `.bot`. In a private chat with the bot, `.bot` is optional.

| Message | Answer |
|---|---|
| `.bot help` | What the bot can answer |
| `.bot timetable`, `.bot tomorrow`, `.bot monday` | Classes that day (Lagos time) |
| `.bot exams`, `.bot phy103 exam` | Exam dates, all or one course |
| `.bot next` | Tests, deadlines and exams coming up |
| `.bot phy101` | When and where a course holds, and what's coming up for it |
| `.bot notes`, `.bot cbt`, ... | Anything in `data/faqs.json` |

Typos and chat spelling are understood ("wen is d phy-cm 103 exm"). Words match whole, so "lab" doesn't match
"syllabus", and the best-matching answer wins. To avoid spam, a chat gets at most one reply every 4 seconds and
the same question once a minute, and messages that arrived while the bot was offline are skipped.

### AI answers (optional)
With an Anthropic API key in `.env` (`ANTHROPIC_API_KEY`), questions the commands can't answer go to Claude
(default `claude-opus-5-5`): questions in people's own words ("how many days between my PHY103 and PHY101
exams?") and study help ("explain terminal velocity simply"). `.bot ask ...` always goes to the AI. Short commands
like `.bot exams` stay instant and free.

- Class facts come only from `data/`: the timetable, events and FAQs are sent with every question, in a cached
  system prompt. The AI is told never to invent dates or venues and to point to the course rep when unsure.
- Only the message text is sent: no names or phone numbers.
- Private chats keep a short follow-up history (append-only, 30 minutes); groups don't.
- `AI_DAILY_LIMIT` questions per person per day (default 20; messages of 3 words or fewer have their own cap of 3 × that); `AI_DAILY_TOTAL` AI answers for the whole bot per day (default 150, a cost safeguard); admins unlimited. The class data is cached for an hour, so questions spread through the day don't pay to reload it. Set a spending limit in the
  Anthropic Console as well.
- Refusals use server-side fallbacks (`fallbacks: "default"`). `.bot status` shows today's AI count, and the
  log shows token usage per question (no message text).
- Without a key the bot works exactly as before.

### Course notes and teaching style (optional)
The AI teaches the way your lecturers do when it has their material:
- `data/style.md`: how working should be laid out (formula first, then substitution, one step per line, units and
  sign), how to explain, lecturer names. Plain text, any length.
- `data/notes/<COURSE>.md`: the class's notes for each course. Every `.md` file there is sent with each AI question
  (cached), so keep them to typed notes, not whole textbooks. `npm run check` warns past about 400 KB.
- `data/library/<book>.json`: textbooks, prepared outside the bot and cut into sections
  (`{ book, title, sections: [{ id, course, chapter, heading, kind, cite, text }] }`). For each AI question the bot
  picks the up to 3 sections that match it best (keyword scoring, about 24,000 characters at most) and adds them to
  that question only, so a whole book costs nothing until it is needed. Greetings, class questions and other subjects
  get no sections. The bot logs `[ai] excerpts: <ids>` when it uses some.
- `data/outlines/<CODE>.pdf` (+ `<CODE>.txt` for the caption): course outlines. `.bot outline phy101` sends the PDF; `.bot outline` lists them.
- `live/questions-YYYY-MM.jsonl`: an anonymous log of the questions sent to the bot (only messages addressed to it; names, numbers, @-tags and emails removed). The course rep sends `questions` in a private chat to see the latest ones. The help text tells students about it.

`scripts/sync-notes.sh` builds `data/notes/` from course folders laid out as `<COURSE>/<NN-Topic>/notes.md`
(`NOTES_SOURCE` in `.env`, default the folder above this repo). `scripts/sync-notes.sh --upload` also copies the
notes and `style.md` to `BOT_SERVER` and restarts the bot. Notes and style stay in `data/`, which is never committed.

**Admin** (private chat, from the bot's own phone or a number in `ADMIN_NUMBERS`):
`.bot reload` reloads the data files without a restart and reports mistakes; `.bot status`.

**Question of the day** (admin, private chat): `qotd` lists the bot's groups and which get it; `qotd on <n>` / `qotd off <n>`;
`qotd preview` shows a sample; `qotd post` posts today's now; `qotd skip` skips today. Each day one question from the
Kynye CBT bank (Physics-department courses, taking turns; no diagrams, no repeats) goes out at `QOTD_MORNING` (default
07:30) and its answer with the explanation at `QOTD_EVENING` (default 19:00), Lagos time. The chosen groups and the
questions already used are kept in `live/qotd.json`. Settings: `CBT_BANK_URL`, `CBT_LINK`, `QOTD_DEPT` (default `PHY`).

## Set up
Needs Node.js 20 or newer.
```bash
git clone https://github.com/sauron139/faqbot.git && cd faqbot
npm ci
cp -r data.example data        # then put your real answers and timetable in data/
cp .env.example .env           # optional settings
npm run check                  # checks data/ for mistakes
npm test
npm start                      # first run: enter the number, then type the pairing code on that phone
```
Linking: on the bot's phone, **WhatsApp → Linked devices → Link a device → Link with phone number instead**.
Use a separate SIM for the bot, not your personal number: WhatsApp can ban numbers it thinks are bots.

`data/` and `auth_info/` are not committed. `auth_info/` is the login: anyone with it can use that WhatsApp account.

### Keep it running on a server with Docker
```bash
mkdir -p auth_info && sudo chown 1000:1000 auth_info   # the container runs as user 1000
docker compose run --rm -it bot      # first time: enter the number, type the code on the phone, then Ctrl+C
docker compose up -d                 # runs for good, restarts after a reboot
docker compose logs -f bot
```
After editing `data/`, send `.bot reload` from the bot's phone.

### Or with PM2 (no Docker)
```bash
sudo npm install -g pm2
pm2 start index.js --name faqbot
pm2 save && pm2 startup        # then run the command it prints
pm2 logs faqbot
```

## Data files
**`data/faqs.json`**: a list of answers.
```json
[
  { "id": "notes", "keywords": ["notes", "drive", "slides"],
    "answer": "Notes are in the class Drive. *bold* and _italic_ work.",
    "links": [{ "label": "Class Drive", "url": "https://drive.google.com/..." }] },
  { "id": "fallback", "keywords": [], "answer": "Sorry, I don't know that yet. Ask the course rep." }
]
```
**`data/schedule.json`**: `weekly` (repeating timetable) and `events` (dated items).
```json
{
  "weekly": [{ "day": "Monday", "start": "08:00", "end": "10:00", "course": "PHY101", "type": "Lecture", "venue": "LT 1" },
             { "day": "Saturday", "start": "09:00", "end": "11:00", "course": "MTH101", "type": "Lecture", "venue": "LT 2", "datedOnly": true }],
  "events": [{ "date": "2027-01-27", "start": "09:00", "end": "12:00", "course": "PHY103", "kind": "exam", "what": "Exam (CBT)", "venue": "DLI" },
             { "date": "2027-01-09", "start": "09:00", "end": "11:00", "course": "MTH101", "kind": "class", "what": "Lecture", "venue": "LT 2" }]
}
```
`kind` is `exam`, `test`, `deadline`, `class` or `other`. A weekly slot with `"datedOnly": true` shows only on dates
that have a matching `class` event. After editing, send `.bot reload` (or restart).

Never put phone numbers or private messages in the data files.
