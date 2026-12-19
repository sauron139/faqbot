// Picks the FAQ that best matches a question. Every FAQ is scored; the best wins, not the first.
// A keyword (one word or a phrase) counts when all its words appear as whole words in the question,
// allowing small typos in longer words. Longer matched phrases score higher.
import { similar, words } from './text.js';

function phraseScore(qWords, phrase) {
  const pw = words(phrase);
  if (!pw.length) return 0;
  let score = 0;
  for (const w of pw) {
    const hit = qWords.find(q => similar(q, w));
    if (!hit) return 0;
    score += hit === w ? 2 : 1;          // an exact word beats a typo match
  }
  return score + (pw.length - 1);        // reward multi-word phrases ("office hours" over "hours")
}

/** Returns { faq, score } for the best match, or null if nothing matches. */
export function bestFaq(faqs, question) {
  const q = words(question);
  if (!q.length) return null;
  let best = null;
  for (const faq of faqs) {
    if (faq.id === 'fallback' || !Array.isArray(faq.keywords)) continue;
    const scores = faq.keywords.map(k => phraseScore(q, String(k))).filter(s => s > 0);
    if (!scores.length) continue;
    const score = Math.max(...scores) + (scores.length - 1) * 0.5;   // several keywords agreeing helps a little
    if (!best || score > best.score) best = { faq, score };
  }
  return best;
}

/** Checks a faqs.json array and returns a list of problems (empty if fine). */
export function validateFaqs(faqs) {
  const problems = [];
  if (!Array.isArray(faqs)) return ['faqs.json must be a JSON array'];
  const ids = new Set();
  faqs.forEach((f, i) => {
    const where = `entry ${i + 1}${f && f.id ? ` (${f.id})` : ''}`;
    if (!f || typeof f !== 'object') return problems.push(`${where}: not an object`);
    if (!f.id) problems.push(`${where}: missing "id"`);
    else if (ids.has(f.id)) problems.push(`${where}: duplicate id`);
    ids.add(f.id);
    if (typeof f.answer !== 'string' || !f.answer.trim()) problems.push(`${where}: missing "answer"`);
    if (f.id !== 'fallback' && (!Array.isArray(f.keywords) || !f.keywords.length)) problems.push(`${where}: needs "keywords"`);
    if (f.links && !Array.isArray(f.links)) problems.push(`${where}: "links" must be a list`);
    (f.links || []).forEach(l => { if (!l || !l.url) problems.push(`${where}: a link has no "url"`); });
  });
  return problems;
}
