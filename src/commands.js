// Turns a message into a reply. Schedule questions (timetable, exams, what's next) are answered from
// schedule.json; everything else from faqs.json. Returns null when the bot should stay quiet.
import { bestFaq } from './matcher.js';
import { DAYS, addDays, courseSlots, formatDay, formatEvents, localToday, prettyDate, upcoming } from './schedule.js';
import { similar, words } from './text.js';

const COURSE_RE = /\b([a-z]{3})(cm)?(\d{3})\b/;

export function parsePrefixed(text, prefix, allowBare) {
  const t = (text || '').trim();
  if (t.toLowerCase().startsWith(prefix.toLowerCase())) return t.slice(prefix.length).trim();
  return allowBare ? t : null;
}

function helpText(prefix, faqs) {
  const topics = faqs.filter(f => f.id !== 'fallback' && f.keywords?.length).map(f => f.keywords[0]);
  return [`👋 Ask me with *${prefix}* in front, for example:`,
    `• *${prefix} timetable* (today), *${prefix} tomorrow*, *${prefix} monday*`,
    `• *${prefix} exams*, *${prefix} phy103 exam*`,
    `• *${prefix} next* (tests, deadlines and exams coming up)`,
    `• *${prefix} phy101* (when and where a course holds)`,
    topics.length ? `• Also: ${topics.slice(0, 12).map(t => `*${t}*`).join(', ')}` : ''].filter(Boolean).join('\n');
}

function withLinks(faq) {
  const links = Array.isArray(faq.links) && faq.links.length
    ? '\n\n' + faq.links.map(l => `🔗 ${l.label ? `${l.label}: ` : ''}${l.url}`).join('\n') : '';
  return faq.answer + links;
}

/**
 * @param {string} text   the message
 * @param {object} ctx    { faqs, schedule, prefix, isGroup, dmWithoutPrefix, now, timeZone }
 */
export function reply(text, ctx) {
  const { faqs = [], schedule = {}, prefix = '.bot', isGroup = true, dmWithoutPrefix = true, now = new Date(),
    timeZone = 'Africa/Lagos' } = ctx;
  const query = parsePrefixed(text, prefix, !isGroup && dmWithoutPrefix);
  if (query === null) return null;
  const w = words(query);
  const has = (...k) => k.some(x => w.some(y => similar(y, x)));
  const { date: today } = localToday(now, timeZone);
  const course = (w.join(' ').match(COURSE_RE) || [null])[0];

  if (!w.length || has('help', 'menu', 'hi', 'hello', 'start', 'commands')) return helpText(prefix, faqs);

  // exams
  if (has('exam')) {
    const list = upcoming(schedule, today, { exams: true, course, limit: 12 });
    if (!list.length) return course ? `No ${course.toUpperCase()} exam date has been announced yet.` : 'No exam dates have been announced yet.';
    return `📝 *Exams${course ? ` · ${course.toUpperCase()}` : ''}*\n${formatEvents(list)}\n\n_Always confirm your session and venue on the official timetable._`;
  }
  // a day's classes
  const dayWord = w.find(x => DAYS.map(d => d.toLowerCase()).includes(x));
  if (has('today', 'tomorrow') || dayWord || (has('timetable') && !course)) {
    let date = today;
    if (has('tomorrow')) date = addDays(today, 1);
    else if (dayWord) {
      for (let i = 0; i < 7; i++) if (DAYS[new Date(`${addDays(today, i)}T12:00:00Z`).getUTCDay()].toLowerCase() === dayWord) { date = addDays(today, i); break; }
    }
    return `🗓️ ${formatDay(schedule, date)}`;
  }
  // what's coming up
  if (has('next', 'upcoming', 'deadline', 'test', 'assignment', 'due', 'week')) {
    const label = course ? ` · ${course.toUpperCase()}` : '';
    const list = upcoming(schedule, today, { course, days: 21 });
    if (list.length) return `📌 *Coming up${label}* (next 3 weeks)\n${formatEvents(list)}`;
    const later = upcoming(schedule, today, { course, limit: 3 });
    if (!later.length) return `Nothing has been announced yet${course ? ` for ${course.toUpperCase()}` : ''}.`;
    return `📌 Nothing in the next 3 weeks${label ? ` for ${course.toUpperCase()}` : ''}. After that:\n${formatEvents(later)}`;
  }
  // a course on its own: when and where it holds, and anything coming up
  if (course && w.length <= 4) {
    const slots = courseSlots(schedule, course);
    const next = upcoming(schedule, today, { course, limit: 3 });
    if (slots.length || next.length) {
      return [`📚 *${course.toUpperCase()}*`,
        ...slots.map(s => `• ${s.day} ${s.start}–${s.end} ${s.type || ''}${s.venue ? ` · ${s.venue}` : ''}${s.note ? ` _(${s.note})_` : ''}`),
        next.length ? `\nComing up:\n${formatEvents(next)}` : ''].filter(Boolean).join('\n');
    }
  }

  const hit = bestFaq(faqs, query);
  if (hit) return withLinks(hit.faq);
  const fallback = faqs.find(f => f.id === 'fallback');
  const base = fallback ? fallback.answer : "Sorry, I don't know that one yet. Please ask the course rep.";
  return `${base}\n\nType *${prefix} help* to see what I can answer.`;
}

export { prettyDate };
