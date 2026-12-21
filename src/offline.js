// Answers without the AI, for when AI answers are paused (e.g. the API account is out of credit):
// the best-matching FAQ, else the best textbook section from the library, else the list of commands.
import { bestFaq } from './matcher.js';

/** Shortens text to about n characters, ending at a sentence (or word) boundary. */
export function clip(text, n = 900) {
  // slides and PDFs break lines mid-sentence: join a line to the next unless that one starts a bullet or list item
  const t = String(text).replace(/\n{3,}/g, '\n\n').replace(/([^\n])\n(?![\n•\-*]|\d+[.)] )/g, '$1 ').trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'));
  return end > n * 0.5 ? cut.slice(0, end + 1) : `${cut.replace(/\s+\S*$/, '')}…`;
}

export function offlineAnswer(question, data = {}, { prefix = '.bot' } = {}) {
  const head = '⚠️ *AI answers are paused for now.* The course rep has been told.';
  const hit = bestFaq(data.faqs || [], question);
  if (hit && hit.score >= 3) {
    const links = (hit.faq.links || []).map(l => `🔗 ${l.label ? `${l.label}: ` : ''}${l.url}`).join('\n');
    return `${head} This may answer your question:\n\n${hit.faq.answer}${links ? `\n\n${links}` : ''}`;
  }
  // prefer explanations (textbook sections, class notes) over practice questions
  const found = data.library ? data.library.search(question, { max: 4 }) : [];
  const s = found.find(x => !['practice', 'saq'].includes(x.kind)) || found[0];
  if (s) {
    return `${head} Meanwhile, here is the closest part of our course materials:\n\n📚 *${s.cite}*\n${clip(s.text)}\n\n` +
      `_This is an extract, not a full answer. Ask again when AI answers are back for an explanation._`;
  }
  return `${head} These still work:\n• *${prefix} timetable*, *${prefix} tomorrow*\n• *${prefix} exams*, *${prefix} next*, *${prefix} news*\n` +
    `• *${prefix} notes* (class Drive), *${prefix} cbt* (practice questions)\n• *${prefix} help* for the full list`;
}
