// Who teaches each course: ".bot phy101 lecturer", ".bot who teaches phy103", ".bot lecturers".
// Names come only from data/lecturers.json, which the course rep fills in; the bot never guesses one.
import { normalise } from './text.js';

const CODE_RE = /\b([a-z]{3})(?:cm)?(\d{3})\b/g;
const ASK_RE = /\b(lecturers?|lecturars?|lectuers?|lectrers?|teachers?|tutors?|who (teaches|takes|handles|lecture|is taking|is teaching|is take|is the lecturer))\b/;   // normalise: lectures → lecture, dey → is

/** Problems with data/lecturers.json: { "courses": { "PHY101": ["Dr ..."] }, "note"?: "..." }. */
export function validateLecturers(v) {
  const p = [];
  if (!v || typeof v !== 'object' || !v.courses || typeof v.courses !== 'object') return ['needs a "courses" object'];
  for (const [code, names] of Object.entries(v.courses)) {
    if (!/^[A-Z]{3}\d{3}$/.test(code)) p.push(`course "${code}" should look like PHY101`);
    if (!Array.isArray(names) || !names.length || names.some(n => typeof n !== 'string' || !n.trim())) p.push(`${code}: give a list of names`);
  }
  return p;
}

/** True when the message asks who lectures a course. */
export function asksLecturer(query) {
  return ASK_RE.test(normalise(query));
}

/** The reply, or null when the message isn't about lecturers. */
export function lecturerReply(query, lecturers, prefix = '.bot') {
  const q = normalise(query);
  if (!ASK_RE.test(q) || q.split(' ').length > 14) return null;
  const known = lecturers?.courses || {};
  const codes = [...new Set([...q.matchAll(CODE_RE)].map(m => `${m[1]}${m[2]}`.toUpperCase()))];
  const line = c => `• *${c}*: ${known[c].join(', ')}`;
  if (!codes.length) {
    const all = Object.keys(known).sort();
    if (!all.length) return "I don't have the lecturers' names yet. Ask the course rep.";
    return [`👩‍🏫 *Lecturers*`, ...all.map(line), '', `For one course: *${prefix} phy101 lecturer*`].join('\n');
  }
  const have = codes.filter(c => known[c]), missing = codes.filter(c => !known[c]);
  const out = [];
  if (have.length) out.push(have.length === 1 && !missing.length ? `👩‍🏫 *${have[0]}* is taken by ${known[have[0]].join(' and ')}.` : `👩‍🏫 *Lecturers*\n${have.map(line).join('\n')}`);
  if (missing.length) out.push(`I don't have the lecturer for ${missing.join(' and ')} yet. Ask the course rep.`);
  return out.join('\n\n');
}
