// Turns a message into a reply. Schedule questions (timetable, exams, what's next) are answered from
// schedule.json; everything else from faqs.json. Returns null when the bot should stay quiet.
import { newsText } from './announcements.js';
import { lecturerReply } from './lecturers.js';
import { slidesReply, weekAsked, topicMatches, bareTopic } from './materials.js';
import { bestFaq } from './matcher.js';
import { DAYS, addDays, courseSlots, formatDay, formatEvents, localToday, prettyDate, upcoming } from './schedule.js';
import { similar, words } from './text.js';

const COURSE_RE = /\b([a-z]{3})(cm)?(\d{3})\b/;

export function parsePrefixed(text, prefix, allowBare) {
  const t = (text || '').trim();
  if (t.toLowerCase().startsWith(prefix.toLowerCase())) return t.slice(prefix.length).trim();
  return allowBare ? t : null;
}

const outlineLines = (prefix, outlines) => outlines.length
  ? ['📄 *Course outlines* (each sends the PDF):', ...outlines.map(c => `• *${prefix} outline ${c.toLowerCase()}*`)] : [];

function helpText(prefix, faqs, outlines = []) {
  const topics = faqs.filter(f => f.id !== 'fallback' && f.keywords?.length).map(f => f.keywords[0]);
  return [`👋 Ask me with *${prefix}* in front. New here? Type *${prefix} guide*.`,
    `• *${prefix} timetable* (today), *${prefix} tomorrow*, *${prefix} monday*`,
    `• *${prefix} exams*, *${prefix} phy103 exam*`,
    `• *${prefix} next* (tests, deadlines and exams coming up), *${prefix} news* (latest announcements)`,
    `• *${prefix} phy101* (when and where a course holds), *${prefix} phy101 lecturer* (who takes it)`,
    `• *${prefix} vectors* (a short note + the slides), *${prefix} vectors slides* (just the slides), *${prefix} slides phy101* (a whole course)`,
    topics.length ? `• Also: ${topics.slice(0, 12).map(t => `*${t}*`).join(', ')}` : '',
    ...outlineLines(prefix, outlines)].filter(Boolean).join('\n');
}

function guideText(prefix, ai, outlines = []) {
  return [`📖 *How to use this bot*`,
    ``,
    `I'm an automatic helper for the class. I answer questions about the timetable, exams, deadlines and class materials.`,
    ``,
    `*1. In the class group*, start your message with *${prefix}* so I know it's for me. Everything else I ignore.`,
    `*2. In a private chat* with me, just type your question; *${prefix}* is optional there.`,
    ``,
    `*Try these:*`,
    `• *${prefix} timetable*: today's classes`,
    `• *${prefix} tomorrow*, *${prefix} friday*: another day`,
    `• *${prefix} exams*: all exam dates`,
    `• *${prefix} phy103 exam*: one course's exam`,
    `• *${prefix} next*: tests, deadlines and exams coming up`,
    `• *${prefix} mth101*: when and where a course holds`,
    `• *${prefix} phy101 lecturer*: who takes a course (*${prefix} lecturers* for all)`,
    ...(outlines.length ? outlineLines(prefix, outlines) : [`• *${prefix} outline phy101*: a course outline (PDF)`]),
    `• *${prefix} vectors*: a short note on a topic with its lecture slides (any topic: osmosis, hooke's law, venn diagram)`,
    `• *${prefix} vectors slides*: just the slides on a topic`,
    `• *${prefix} slides phy101*: every topic's slides for a course (or *${prefix} slides phy101 week 2*)`,
    `• *${prefix} notes*: the class Drive folder`,
    `• *${prefix} cbt*: practise past questions`,
    ``,
    `*Tips*`,
    `• Short questions work best: "${prefix} chm101 exam" rather than a long sentence.`,
    `• Spelling slips and chat spelling are fine ("${prefix} wen is d phy 101 exm").`,
    `• Course codes work with or without spaces and CM: phy101, PHY 101, PHY-CM101.`,
    `• I reply to the same question once a minute in a group, so scroll up if someone just asked it.`,
    ``,
    ...(ai ? [`*Ask anything*`,
      `You can also ask in your own words, or ask for study help:`,
      `• *${prefix} how many days between the PHY103 and PHY101 exams?*`,
      `• *${prefix} explain terminal velocity simply*`,
      `• *${prefix} ask* followed by any question sends it straight to the AI.`,
      `In a private chat, follow-up questions work too.`,
      `AI answers can be wrong, so check anything important. Those questions are processed by Anthropic, the AI company, so don't include personal details. Limit: a few AI questions per person each day.`,
      ``] : []),
    `*Good to know*`,
    `• I only know what the course rep has added. If I don't know something, ask the course rep.`,
    `• Always confirm exam sessions and venues on the official timetable.`,
    `• I keep a list of the questions sent to me, without names or numbers, so the course rep can improve my answers. I never read other messages in the group.`,
    ``,
    `Type *${prefix} help* for the short list.`].join('\n');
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
const GREET_CORE = new Set(['hi', 'hello', 'hey', 'hiya', 'helo', 'morning', 'afternoon', 'evening', 'night', 'happy', 'merry',
  'thanks', 'thank', 'thankyou', 'tnx', 'thx', 'greetings', 'welcome', 'congrats', 'congratulations', 'gm', 'gn']);
const GREET_OK = new Set([...GREET_CORE, 'good', 'all', 'everyone', 'guys', 'bot', 'dear', 'sir', 'ma', 'you', 'so', 'much', 'very',
  'and', 'to', 'a', 'the', 'new', 'year', 'christmas', 'xmas', 'weekend', 'week', 'day', 'season', 'sunday', 'monday', 'tuesday',
  'wednesday', 'thursday', 'friday', 'saturday', 'how', 'are', 'r', 'u', 'doing', 'today', 'there', 'oo', 'o', 'pls', 'please', 'boss']);
/** A message that is only a greeting or thanks, e.g. "happy Sunday" or "good morning everyone". */
export function isGreeting(w) {
  return w.length > 0 && w.length <= 6 && w.some(x => GREET_CORE.has(x)) && w.every(x => GREET_OK.has(x));
}

function answerFor(text, ctx) {
  const { faqs = [], schedule = {}, prefix = '.bot', isGroup = true, dmWithoutPrefix = true, now = new Date(),
    timeZone = 'Africa/Lagos', ai = false, announcements = [], outlines = [], materials = null, lecturers = null } = ctx;
  const query = parsePrefixed(text, prefix, !isGroup && dmWithoutPrefix);
  if (query === null) return null;
  const w = words(query);
  const has = (...k) => k.some(x => w.some(y => similar(y, x)));
  const { date: today } = localToday(now, timeZone);
  const course = (w.join(' ').match(COURSE_RE) || [null])[0];

  if (has('guide', 'tutorial', 'instructions') || /\bhow (do|does|can) (i|we) use (you|this|it|the bot)\b|\bhow (do|does) (you|this|it|the bot) work\b|\bwhat can you do\b/.test(w.join(' '))) {
    return guideText(prefix, ai, outlines);
  }
  // Greetings and thanks ("happy Sunday", "good morning all", "thank you"): just greet back.
  if (isGreeting(w)) return ai ? { ai: query } : '👋 Hello! Type *' + prefix + ' help* to see what I can do.';
  if (!w.length || (w.length <= 2 && has('help', 'menu', 'start', 'commands'))) return helpText(prefix, faqs, outlines);
  // Who teaches a course: ".bot phy101 lecturer", "who teaches phy103", ".bot lecturers" (names only from data/lecturers.json)
  { const r = lecturerReply(query, lecturers, prefix); if (r) return r; }
  // Course outlines: ".bot outline phy101" sends the PDF. Questions about a topic in the outline go to the AI.
  if (has('outline', 'outlines', 'syllabus') && !has('explain', 'teach', 'why', 'how', 'what', 'mean', 'means')) {
    const code = course ? course.replace(COURSE_RE, (m, a, cm, n) => `${a}${n}`).toUpperCase() : null;
    const list = outlineLines(prefix, outlines).slice(1).join('\n');
    if (!outlines.length) return 'I don\'t have the course outlines yet. Ask the course rep.';
    if (!code) return `📄 *Course outlines*\nSend one of these and I'll send you the outline as a PDF:\n${list}`;
    if (!outlines.includes(code)) return `I don't have the ${code} outline. I have:\n${list}`;
    return { outline: code };
  }
  // Lecture slides by topic or week: ".bot vectors slides", "hooke's law notes", ".bot slides phy101 week 2", "send me chm101 notes".
  // Asking to explain or summarise them goes to the AI instead.
  {
    const week = weekAsked(query), code = course ? course.replace(COURSE_RE, (m, a, cm, n) => `${a}${n}`).toUpperCase() : null;
    const slidesWord = has('slide', 'slides', 'deck', 'decks');
    const notesWord = has('note', 'notes', 'material', 'materials', 'pdf', 'handout');
    const studyWord = has('explain', 'teach', 'summarise', 'summarize', 'summary', 'meaning', 'quiz', 'solve');
    if (!studyWord && w[0] !== 'ask' && (slidesWord || (notesWord && (code || week || topicMatches(query, materials, code).length))
      || (week && code && !has('timetable', 'exam', 'test')))) {
      return slidesReply(w, query, materials, prefix, code);
    }
  }
  // Just a topic (".bot vectors", ".bot osmosis", ".bot what is hooke's law"): a short note from the AI with that topic's
  // slides under it; with the AI off, the slides alone. FAQ words (e.g. "units" = course units) keep their FAQ answer.
  {
    const code = course ? course.replace(COURSE_RE, (m, a, cm, n) => `${a}${n}`).toUpperCase() : null;
    const faqWords = new Set(faqs.flatMap(f => f.keywords || []).map(k => String(k).toLowerCase()));
    if (w[0] !== 'ask' && bareTopic(query, materials, code, faqWords).length) {
      const slides = slidesReply(w, query, materials, prefix, code);
      return ai ? { ai: `Give me a short study note on: ${query}. Explain what it is and why, the key formula or facts, and one quick example. `
        + `(The lecture slides link is added under your answer, so don't list links.)`, slides } : slides;
    }
  }
  // With AI on: ".bot ask ..." and longer questions in people's own words go to the AI (it has the same data).
  if (ai && w[0] === 'ask' && w.length > 1) return { ai: query.replace(/^\s*ask\b[\s:,-]*/i, '') };
  if (ai && w.length > 4) return { ai: query };

  if (w.length <= 3 && has('news', 'announcement', 'announcements', 'updates')) return newsText(announcements, prefix);
  // assignments live in the AI's notes (what to do, submission status), so short questions about them go there too
  if (ai && has('assignment', 'assignments', 'homework', 'detachables', 'detachable')) return { ai: query };
  // exams
  if (has('exam') && schedule.exams_pending) return `📝 ${schedule.exams_pending}`;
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
  if (ai) return { ai: query };
  const fallback = faqs.find(f => f.id === 'fallback');
  const base = fallback ? fallback.answer : "Sorry, I don't know that one yet. Please ask the course rep.";
  return `${base}\n\nType *${prefix} help* to see what I can answer.`;
}

/**
 * The bot's answer to one message. On top of answerFor: when a question names a topic we have slides for, those
 * slides are the backup answer. With the AI off they replace "I don't know"; with it on they ride along as
 * `fallbackSlides`, which ai.ask adds whenever it can't answer (outage, daily limit, error).
 */
export function reply(text, ctx) {
  const r = answerFor(text, ctx);
  const { prefix = '.bot', isGroup = true, dmWithoutPrefix = true, materials = null, faqs = [] } = ctx;
  if (!materials?.courses || !r) return r;
  const unknown = typeof r === 'string' && r.startsWith((faqs.find(f => f.id === 'fallback') || {}).answer || "Sorry, I don't know that one yet.");
  if (!unknown && !(typeof r === 'object' && r.ai && !r.slides)) return r;
  const query = parsePrefixed(text, prefix, !isGroup && dmWithoutPrefix);
  const found = query ? topicMatches(query, materials, null) : [];
  if (!found.length || found.length > 2) return r;
  const slides = slidesReply(words(query), query, materials, prefix, null);
  if (typeof slides !== 'string' || !slides.startsWith('📑')) return r;
  return unknown ? `I can't explain topics right now, but here are the lecture slides on it:\n\n${slides}` : { ...r, fallbackSlides: slides };
}

export { prettyDate };
