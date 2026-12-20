// Announcements the course rep sends the bot on WhatsApp ("announce ..."), so class facts can change without
// editing files or redeploying. Kept in LIVE_DIR/announcements.json (the only folder the bot writes to).
// The AI reads them as the newest information; ".bot news" lists them for everyone.
import fs from 'node:fs';
import path from 'node:path';
import { localToday, prettyDate } from './schedule.js';

const MAX = 40;

export function loadAnnouncements(dir) {
  const file = path.join(dir, 'announcements.json');
  try {
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(list) ? list.filter(a => a && typeof a.text === 'string' && a.text.trim()) : [];
  } catch { return []; }
}

export function saveAnnouncements(dir, list) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'announcements.json');
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(list, null, 2));
  fs.renameSync(`${file}.tmp`, file);                    // never leave a half-written file
}

export function newsText(list, prefix = '.bot') {
  if (!list.length) return `📢 No announcements right now. Try *${prefix} timetable* or *${prefix} next*.`;
  return `📢 *Latest from the course rep*\n${list.map(a => `• _${prettyDate(a.date)}:_ ${a.text}`).join('\n')}`;
}

/**
 * Course rep commands (private chat only). Returns { reply, list } when the message is one of them, else null.
 *   announce <text>   add one (also: note <text>)
 *   announcements     list them, numbered
 *   remove <n>        delete number n (also: unannounce <n>)
 *   admin             show these commands
 */
export function announceCommand(raw, list, { now = new Date(), timeZone = 'Africa/Lagos' } = {}) {
  const m = raw.trim().match(/^(announce|note|announcements|remove|unannounce|admin)\b[\s:,-]*([\s\S]*)$/i);
  if (!m) return null;
  const cmd = m[1].toLowerCase(), rest = m[2].trim();
  const numbered = l => l.map((a, i) => `${i + 1}. _${prettyDate(a.date)}:_ ${a.text}`).join('\n');
  if (cmd === 'admin') {
    return { list, reply: ['🛠️ *Course rep commands* (in this private chat)',
      '• *announce* <text>: tell the bot something new. It uses it at once, e.g.',
      '   _announce Course registration deadline extended to Wed 23 Dec._',
      '• *announcements*: see them, numbered',
      '• *remove* <number>: delete one that is out of date',
      '• *questions*: the last 20 questions students asked me (no names or numbers)',
      '• *qotd*: question of the day in the class groups (choose groups, preview, post)',
      '• *reload*: re-read the data files · *status*: is the bot OK?'].join('\n') };
  }
  if (cmd === 'announcements') {
    return { list, reply: list.length ? `📢 *Announcements* (newest last)\n${numbered(list)}\n\nDelete one with *remove* <number>.`
      : 'No announcements yet. Add one with *announce* <text>.' };
  }
  if (cmd === 'announce' || cmd === 'note') {
    if (!rest) return { list, reply: 'Write the announcement after the word, e.g. *announce* No PHY101 lecture on Monday.' };
    const next = [...list, { date: localToday(now, timeZone).date, text: rest }].slice(-MAX);
    return { list: next, changed: true,
      reply: `✅ Added as number ${next.length}. I'll use it from now on, and students see it with *.bot news*.` };
  }
  const n = Number(rest);                                 // remove / unannounce
  if (!Number.isInteger(n) || n < 1 || n > list.length) {
    return { list, reply: list.length ? `Send *remove* and a number from 1 to ${list.length}.\n\n${numbered(list)}` : 'There are no announcements to remove.' };
  }
  const gone = list[n - 1];
  return { list: list.filter((_, i) => i !== n - 1), changed: true, reply: `🗑️ Removed: ${gone.text}` };
}
