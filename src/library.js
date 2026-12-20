// Textbook library: sections of the course textbooks, prepared ahead of time (outside the bot) and stored as
// data/library/<book>.json = { book, title, sections: [{ id, course, chapter, heading, kind, cite, text }] }.
// For each AI question the bot picks the few sections that match it best (BM25 keyword scoring) and sends
// only those, so students get answers grounded in the textbook without the whole book in every request.
import fs from 'node:fs';
import path from 'node:path';

const STOP = new Set(`a an the and or but of to in on at by for with from into onto as is are was were be been being
it its this that these those there here what which who whom whose why how when where do does did done can could
should would will shall may might must i me my we our you your he she they them their his her him not no yes so
if then than too very just also about please explain tell show give help need want know understand mean means
meaning bot sir ma abeg pls plz hi hello thanks thank whats question questions answer topic course
assignment assignments test tests exam exams deadline submit submission venue lecture lectures class today tomorrow
timetable time date day week lt hall room venue life working send outline outlines portal register
chemistry chemical biology biological english maths math mathematics computer computing physics practice morning afternoon happy good sunday monday tuesday wednesday thursday friday saturday`.split(/\s+/));

/** Lower-case words with plurals and common endings trimmed, stop words dropped. */
export function terms(text) {
  return (String(text).toLowerCase().match(/[a-z][a-z0-9']+|\d+(?:\.\d+)?/g) || [])
    .map(w => w.replace(/'s$/, '').replace(/'/g, ''))
    .filter(w => w.length > 1 && !STOP.has(w))
    .map(w => (w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y'
      : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
}

const HEADING_WEIGHT = 4;   // a word in the section heading counts as much as four in the body

// Course codes (PHY101, PHY-CM 101, chm101 ...) and subject words name the course a question is about.
const SUBJECTS = [[/\b(chemistry|chemical)\b/, ['CHM101']], [/\b(biology|biological)\b/, ['BIO101']],
  [/\b(maths?|mathematics)\b/, ['MTH101']], [/\b(computer|computing|cos)\b/, ['COS101']],
  [/\b(english|gst|grammar|communication)\b/, ['GST111']], [/\bphysics\b/, ['PHY101', 'PHY103']]];

/** The course(s) a question names, or null. */
export function courseOf(question) {
  const q = String(question);
  const code = q.toUpperCase().replace(/[\s-]+/g, '').replace(/([A-Z]{3})CM/, '$1').match(/(PHY|CHM|MTH|BIO|COS|GST)(\d{3})/);
  if (code) return [`${code[1]}${code[2]}`];
  const low = q.toLowerCase();
  for (const [re, list] of SUBJECTS) if (re.test(low)) return list;
  return null;
}

/** Builds the search index for a list of sections. */
export function makeLibrary(books) {
  const sections = books.flatMap(b => (b.sections || []).map(s => ({ ...s, title: b.title })));
  const docs = sections.map(s => {
    const tf = new Map();
    const add = (w, n) => tf.set(w, (tf.get(w) || 0) + n);
    for (const w of terms(s.text)) add(w, 1);
    for (const w of terms(s.heading)) add(w, HEADING_WEIGHT);
    let len = 0; for (const n of tf.values()) len += n;
    return { tf, len };
  });
  const avg = docs.reduce((t, d) => t + d.len, 0) / (docs.length || 1);
  const df = new Map();
  for (const d of docs) for (const w of d.tf.keys()) df.set(w, (df.get(w) || 0) + 1);
  // Topic words: anything in a section heading, minus the generic ones. A question must use at least one of them
  // (or name PHY101/PHY103) before any section is sent, so greetings and off-topic chat cost nothing extra.
  const GENERIC = new Set(terms('introduction summary chapter study session part self assessment saq solved example problem of'));
  const topicWords = new Set(sections.flatMap(s => terms(s.heading)).filter(w => !GENERIC.has(w) && !/^\d/.test(w)));
  // ...or a rare technical word that a section dwells on (used 3+ times there, in at most 12% of sections).
  const maxTf = new Map();
  for (const d of docs) for (const [w, n] of d.tf) if (n > (maxTf.get(w) || 0)) maxTf.set(w, n);
  const isTopic = w => topicWords.has(w) || ((df.get(w) || 0) <= Math.max(2, docs.length * 0.12) && (maxTf.get(w) || 0) >= 3);
  const idf = w => Math.log(1 + (docs.length - (df.get(w) || 0) + 0.5) / ((df.get(w) || 0) + 0.5));

  /**
   * The best sections for a question, best first, within a character budget.
   * Only words that are rare enough to say something count (a question of only common words finds nothing).
   */
  function search(question, { max = 3, budget = 24_000, minScore = 2.5 } = {}) {
    const q = [...new Set(terms(question))].filter(w => df.has(w) && df.get(w) < docs.length * 0.9);
    const course = courseOf(question);
    const chap = Number((String(question).toLowerCase().match(/\b(?:chapter|study session|session|ss|ch)\s*(\d{1,2})\b/) || [])[1]) || 0;
    if (!q.length && !chap) return [];
    if (!(course || chap || q.some(isTopic))) return [];
    const scored = docs.map((d, i) => {
      let score = 0;
      for (const w of q) {
        const f = d.tf.get(w); if (!f) continue;
        score += idf(w) * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.len / avg));
      }
      if (course && course.includes(sections[i].course)) score *= 1.5;
      else if (course) score *= 0.5;
      if (chap && sections[i].chapter === chap) score = (score + 3) * 2;   // "chapter 8" means that chapter
      return { s: sections[i], score };
    }).filter(x => x.score >= minScore).sort((a, b) => b.score - a.score)
      .filter((x, _, all) => x.score >= all[0].score * 0.5);   // keep only sections close to the best match
    const out = []; let used = 0;
    let practice = 0;
    for (const { s } of scored) {
      if (out.length >= max) break;
      if (s.kind === 'practice' && practice >= 1 && scored.some(x => x.s.kind !== 'practice' && !out.includes(x.s))) continue;
      if (s.kind === 'practice') practice++;
      if (used + s.text.length > budget && out.length) continue;
      out.push(s); used += s.text.length;
    }
    return out;
  }

  return { size: sections.length, topicWords, chars: sections.reduce((t, s) => t + s.text.length, 0), search };
}

/** Reads data/library/*.json. A missing folder is fine (no library); a broken file is skipped and reported. */
export function loadLibrary(dir) {
  const libDir = path.join(dir, 'library');
  const problems = [];
  if (!fs.existsSync(libDir)) return { library: null, problems };
  const books = [];
  for (const f of fs.readdirSync(libDir).filter(f => f.endsWith('.json')).sort()) {
    try {
      const b = JSON.parse(fs.readFileSync(path.join(libDir, f), 'utf8'));
      if (!Array.isArray(b.sections)) throw new Error('no "sections" list');
      books.push(b);
    } catch (e) { problems.push(`library/${f}: ${e.message}`); }
  }
  return { library: books.length ? makeLibrary(books) : null, problems };
}

/** The excerpt block added to a question, or '' when nothing matches. */
export function excerptBlock(sections) {
  if (!sections.length) return '';
  return `<course_excerpts>\n${sections.map(s =>
    `<excerpt cite="${s.cite}" course="${s.course}">\n${s.text}\n</excerpt>`).join('\n')}\n</course_excerpts>\n\n`;
}
