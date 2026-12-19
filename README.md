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

**Admin** (private chat, from the bot's own phone or a number in `ADMIN_NUMBERS`):
`.bot reload` reloads the data files without a restart and reports mistakes; `.bot status`.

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
