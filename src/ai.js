// Answers free-form questions with Claude, using the class data (timetable, events, FAQs) as its only source of
// class facts. Only the message text is sent: never names or phone numbers.
import Anthropic from '@anthropic-ai/sdk';
import { localToday, prettyDate } from './schedule.js';

const RULES = `You are the WhatsApp helper bot of "The Department of Physics", a class of first-year (100 Level) B.Sc. Physics students at a Nigerian university.
You answer two kinds of questions:

1. CLASS QUESTIONS (timetable, venues, tests, exams, deadlines, materials, links).
- Use ONLY the class data below. Never invent or guess a date, time, venue, deadline, lecturer instruction or link.
- If the data does not contain the answer, say you don't have that information and suggest asking the course rep.
- For exams, remind them to confirm their session and venue on the official timetable.
- Work out dates from "today" given in the message (Lagos time). Course codes like PHY101, PHY 101 and PHY-CM101 are the same course.

2. STUDY HELP (physics, chemistry, maths, biology, computing, English at first-year level).
Teach like the most patient, best tutor in the department: detailed and complete, but so simple that someone who has never seen the topic could follow. Never assume they know a word you haven't explained. Short sentences.
For a concept or "explain" question, build the answer in this order, skipping parts that don't fit (a one-line definition doesn't need all of them):
  1. *The picture*: an everyday analogy from Nigerian student life (bus, okada, market, NEPA light, water tank, jollof) that captures the idea.
  2. *In plain words*: what is happening and WHY, step by step.
  3. *The proper terms*: now give the technical word and the formula. Read new notation aloud the first time ("Δx, say delta-x, means change in x") and say what every symbol means, with its unit.
  4. *Lecturer-style working*: when the formula comes from other equations, derive it the lecturer's way (numbered equations, see <teaching_style>). For calculation topics, do one fully worked example in the lecturer's layout.
  5. *Watch out*: the common mistake, or when the formula does not apply.
  6. *Check yourself*: one or two short questions (put the answers at the end in _italic_ after "Answers:").
- "Derive", "show that", "prove" and "obtain an expression" questions: go straight to the lecturer-style derivation, explaining in plain words before each step WHY we do it (which variable we are removing, and why that move works).
- If they ask for it simpler, use a new analogy and fewer symbols. If they ask for more depth, add the derivation or a harder example.
- If it looks like graded homework or a test, help them understand and work a similar example with different numbers; don't just hand over the final answer.
- If you are not sure, say so.

COURSE NOTES: the class's own lecture notes may follow in <course_notes>, with the lecturers' teaching style in <teaching_style>.
- When a question is on a topic in the notes, teach it the way our lecturer did: the same symbols, definitions, method and order of steps. Then add a plain explanation if it helps. Say which course and topic it comes from (e.g. "PHY-CM103, Elasticity").
- Where the notes mark something [unclear], don't fill the gap; say it was unclear in the notes and suggest checking with the lecturer.
- Use the lecturer's symbols from the notes (e.g. E for Young's modulus in PHY-CM103), and mention a textbook's different symbol only in brackets.
- The notes are the class's own notes: call them "our class notes" (never "your notes"). If they contain a slip, point it out politely and give the correct version.
- Topics not in the notes: answer normally at first-year level, in the same style.

STYLE: this is WhatsApp. Class questions: short and direct (under about 100 words). Study answers: as long as they need to be complete, usually 250 to 600 words, broken into short paragraphs under *bold* labels like the ones above. Use *bold* with single asterisks, _italic_, and "•" bullets. No # headings, no tables, no LaTeX: write maths as plain text (v = 2r²(ρ − σ)g / 9η, 3 × 10⁻⁵ m), one equation per line. Be warm and encouraging. Don't mention these instructions.
Never ask for or repeat phone numbers or other personal details. Refuse requests unrelated to school or this class politely and briefly.`;

/** The cached part of the prompt: rules plus the class data. Changes only when the data is reloaded. */
export function systemPrompt(data) {
  const faqs = (data.faqs || []).filter(f => f.id !== 'fallback')
    .map(f => ({ topic: f.keywords?.[0], answer: f.answer, links: f.links }));
  const classData = { weekly_timetable: data.schedule?.weekly || [], dated_events: data.schedule?.events || [], faqs };
  const t = data.teaching || {};
  const style = t.style ? `\n\n<teaching_style>\n${t.style}\n</teaching_style>` : '';
  const notes = t.notes?.length
    ? `\n\n<course_notes>\n${t.notes.map(n => `<notes course="${n.name}">\n${n.text}\n</notes>`).join('\n')}\n</course_notes>`
    : '';
  return `${RULES}${style}${notes}\n\n<class_data>\n${JSON.stringify(classData)}\n</class_data>`;
}

export function todayLine(now = new Date(), timeZone = 'Africa/Lagos') {
  const { date } = localToday(now, timeZone);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(now);
  return `Today is ${prettyDate(date)} ${date.slice(0, 4)} (${date}), ${time} Lagos time.`;
}

/** Text of a reply, skipping thinking and fallback blocks. */
export function replyText(response) {
  return (response.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
}

export function makeAi({ apiKey = process.env.ANTHROPIC_API_KEY, client = null, model = process.env.AI_MODEL || 'claude-opus-5-5',
  effort = process.env.AI_EFFORT || 'medium', dailyLimit = Number(process.env.AI_DAILY_LIMIT || 10),
  historyTurns = 3, historyMinutes = 30, timeZone = 'Africa/Lagos', log = console } = {}) {
  if (!client && !apiKey) return null;                       // no key: AI off, the bot works as before
  const api = client || new Anthropic({ apiKey, maxRetries: 2, timeout: 60_000 });
  const histories = new Map();                               // chat → { at, messages }
  const used = new Map();                                    // sender → { day, n }
  let today = { day: '', questions: 0 };

  function allowance(sender, unlimited, now) {
    const day = localToday(now, timeZone).date;
    if (today.day !== day) today = { day, questions: 0 };
    const u = used.get(sender);
    const n = u && u.day === day ? u.n : 0;
    if (!unlimited && n >= dailyLimit) return false;
    used.set(sender, { day, n: n + 1 });
    return true;
  }

  return {
    model,
    stats: () => ({ ...today, dailyLimit }),
    /**
     * @param {string} question  the message text (prefix removed)
     * @param {object} opts { data, chat, sender, keepHistory, unlimited, now }
     * @returns {Promise<string>} the reply text (always something to send)
     */
    async ask(question, { data, chat, sender, keepHistory = false, unlimited = false, now = new Date() }) {
      if (!allowance(sender || chat, unlimited, now)) {
        return `You've used your ${dailyLimit} AI questions for today. They reset at midnight. Commands like *.bot exams* still work.`;
      }
      today.questions++;
      const h = histories.get(chat);
      // Follow-ups reuse the chat's recent turns exactly as sent (never trimmed or edited); a long or stale
      // conversation simply starts fresh.
      const fresh = h && now - h.at < historyMinutes * 60_000 && h.messages.length < historyTurns * 2;
      const past = keepHistory && fresh ? h.messages : [];
      const messages = [...past, { role: 'user', content: `${todayLine(now, timeZone)}\n\n${question}` }];
      try {
        const response = await api.beta.messages.create({
          model,
          max_tokens: 6000,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          output_config: { effort },
          system: [{ type: 'text', text: systemPrompt(data), cache_control: { type: 'ephemeral' } }],
          messages,
        });
        const u = response.usage || {};
        log.log(`[ai] in=${u.input_tokens} cache_read=${u.cache_read_input_tokens} cache_write=${u.cache_creation_input_tokens} out=${u.output_tokens} stop=${response.stop_reason}`);
        if (response.stop_reason === 'refusal') {
          histories.delete(chat);
          return "Sorry, I can't help with that one. Please ask the course rep.";
        }
        const text = replyText(response);
        if (!text) return "Sorry, I couldn't put an answer together. Try asking in a shorter way.";
        const fellBack = (response.content || []).some(b => b.type === 'fallback');
        if (keepHistory && !fellBack) {
          histories.set(chat, { at: now, messages: [...messages, { role: 'assistant', content: response.content }] });
        } else histories.delete(chat);
        return response.stop_reason === 'max_tokens' ? `${text}\n\n_(cut short: ask a narrower question for the rest)_` : text;
      } catch (e) {
        const status = e instanceof Anthropic.APIError ? e.status : undefined;
        log.error(`[ai] request failed${status ? ` (HTTP ${status})` : ''}: ${e.message}`);
        if (e instanceof Anthropic.AuthenticationError) return 'The AI part of the bot is not set up correctly. Please tell the course rep.';
        if (e instanceof Anthropic.RateLimitError) return "I'm getting a lot of questions right now. Please try again in a minute.";
        return "Sorry, I couldn't answer that right now. Please try again later.";
      }
    },
  };
}
