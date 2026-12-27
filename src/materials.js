// Lecture slides by week, from data/materials.json (built from _Admin/drive/materials.json on the Mac).
// Topic first: ".bot vectors slides", ".bot hooke's law notes" → the deck for that topic (see topicMatches).
// ".bot slides phy101 week 2" → that week's Google Slides deck (w.slides; the week folder if there is none);
// ".bot slides phy101" → every week of the course;
// ".bot slides" → each course's slides folder. Also understands "week two", "2nd week", "wk2" and topic words
// ("vectors slides"). Weeks not uploaded yet (ready: false) are named but not linked.
import { similar } from './text.js';

const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12 };
const STOP = new Set(['and', 'the', 'of', 'in', 'a', 'to', 'its', 'their', 'laws', 'law', 'theory', 'things', 'english']);

export function validateMaterials(m) {
  const p = [];
  if (!m || !Array.isArray(m.courses)) return ['"courses" must be a list'];
  for (const c of m.courses) {
    if (!/^[A-Z]{3}\d{3}$/.test(c.code || '')) p.push(`course code "${c.code}" should look like PHY101`);
    if (!c.slides_folder) p.push(`${c.code}: slides_folder missing`);
    for (const w of c.weeks || []) if (!Number.isInteger(w.week) || !w.topic || !w.folder) p.push(`${c.code}: each week needs week, topic and folder`);
  }
  return p;
}

/** The week number asked for, if any: "week 2", "wk2", "week two", "2nd week", "second week". */
export function weekAsked(text) {
  const t = text.toLowerCase();
  const m = t.match(/\b(?:week|wk)\s*-?\s*(\d{1,2})\b/) || t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+week\b/);
  if (m) return Number(m[1]);
  const n = t.match(/\b(?:week|wk)\s+([a-z]+)\b/) || t.match(/\b([a-z]+)\s+week\b/);
  return n && NUM[n[1]] ? NUM[n[1]] : null;
}

const link = w => w.slides || w.folder;   // lessons are Google Slides decks; the folder is the fallback
const line = (code, w) => w.ready
  ? `• *Week ${w.week}* · ${w.topic}\n  ${link(w)}`
  : `• *Week ${w.week}* · ${w.topic} _(not uploaded yet)_`;

// Topic search: each week has "keywords" (phrases from its slide headings, e.g. "hookes law", "venn diagram").
// The week whose longest matching phrase is longest wins; ties (e.g. "stress": PHY103 and GST111) are all shown.
const FILLER = new Set(['what', 'whats', 'meaning', 'define', 'definition', 'slide', 'slides', 'deck', 'decks', 'note', 'notes', 'material', 'materials', 'pdf', 'handout', 'lecture', 'lectures',
  'send', 'me', 'us', 'the', 'a', 'an', 'on', 'for', 'of', 'about', 'please', 'pls', 'plz', 'abeg', 'give', 'get', 'share', 'i', 'we', 'want',
  'need', 'can', 'could', 'you', 'have', 'has', 'do', 'any', 'some', 'with', 'topic', 'topics', 'week', 'wk', 'bot', 'is', 'are', 'there',
  'where', 'what', 'which', 'find', 'see', 'show', 'link', 'all', 'and', 'to', 'in', 'my', 'our', 'that', 'this', 'it', 'one', 'course', 'hi', 'hello']);
const stem = w => { w = w.toLowerCase().replace(/['’]/g, ''); return w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w; };
const tokens = t => t.toLowerCase().replace(/['’]s\b/g, '').replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
const wordHit = (msg, k) => msg.some(m => m === k || (Math.min(m.length, k.length) >= 6 && m.slice(0, 2) === k.slice(0, 2) && similar(m, k)));  // typos only, not "induction" → "reduction"
const titleKeys = w => w.topic.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(k => k.length > 3 && !STOP.has(k));

/** The weeks that best match the topic words in a message (best first; several only when they tie). */
export function topicMatches(query, materials, code) {
  const msg = tokens(query).map(stem);
  const scored = [];
  for (const c of materials?.courses || []) {
    if (code && c.code !== code) continue;
    for (const w of c.weeks || []) {
      let best = 0, hits = 0;
      for (const kw of (w.keywords && w.keywords.length ? w.keywords : titleKeys(w))) {
        const ks = tokens(kw).map(stem);
        if (ks.length && ks.every(k => wordHit(msg, k))) { best = Math.max(best, ks.length); hits++; }
      }
      if (best) scored.push({ c, w, score: best * 10 + Math.min(hits, 9) });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  if (!scored.length) return [];
  const top = Math.floor(scored[0].score / 10);
  return scored.filter(x => Math.floor(x.score / 10) === top).slice(0, 4);
}

/**
 * A message that is only a topic (".bot vectors", ".bot hooke's law", ".bot what is osmosis"): its matching weeks, else [].
 * Every topic word must belong to the matched week's keywords, so ".bot newton's first law homework" is not one.
 */
export function bareTopic(query, materials, code, avoid = new Set()) {
  const asked = topicWords(query);
  if (!asked.length || asked.length > 5 || asked.some(t => avoid.has(t))) return [];
  const found = topicMatches(query, materials, code);
  if (!found.length) return [];
  const keyWords = new Set(found.flatMap(({ w }) => (w.keywords || []).flatMap(k => tokens(k).map(stem))));
  return asked.every(t => wordHit([...keyWords], stem(t))) ? found : [];
}

/** Words left once course codes, weeks and filler are removed: the topic someone asked about. */
function topicWords(query) {
  return tokens(query).filter(t => !FILLER.has(t) && !/\d/.test(t) && !/^(phy|chm|mth|bio|cos|gst|cm)$/.test(t) && !NUM[t]);
}

/**
 * @param {string[]} words   the message's words (normalised)
 * @param {string} query     the message text
 * @param {string|null} code course code asked for, e.g. PHY101
 */
export function slidesReply(words, query, materials, prefix, code) {
  const courses = materials?.courses || [];
  if (!courses.length) return '📂 The slides are in the class Google Drive. Type *' + prefix + ' notes* for the link.';
  const week = weekAsked(query);
  const c = code && courses.find(x => x.code === code);
  if (code && !c) return `I don't have slides for ${code}. I have: ${courses.map(x => x.code).join(', ')}.`;

  if (c && week) {
    const w = (c.weeks || []).find(x => x.week === week);
    if (!w) return `${c.code} only has ${c.weeks.length ? `Weeks 1–${c.weeks.length}` : 'no weeks'} so far.\n📑 All ${c.code} slides: ${c.slides_folder}`;
    if (!w.ready) return `📑 *${c.code} · Week ${w.week} · ${w.topic}*\nThese slides aren't uploaded yet. The course rep is preparing them.\nAll ${c.code} slides so far: ${c.slides_folder}`;
    return `📑 *${c.code} · Week ${w.week} · ${w.topic}*\n${link(w)}`;
  }
  if (c && !week) {
    const inCourse = topicMatches(query, materials, c.code);
    if (inCourse.length === 1 && topicWords(query).length) {
      const w = inCourse[0].w;
      return w.ready ? `📑 *${c.code} · Week ${w.week} · ${w.topic}*\n${link(w)}`
        : `📑 *${c.code} · Week ${w.week} · ${w.topic}*\nThese slides aren't uploaded yet. All ${c.code} slides so far: ${c.slides_folder}`;
    }
  }
  if (c) {
    return [`📑 *${c.code} slides* (${c.title})`, `All weeks: ${c.slides_folder}`, '', ...(c.weeks || []).map(w => line(c.code, w)),
      '', `Just one topic? Send the topic with "slides", e.g. *${prefix} ${(((c.weeks || []).find(w => w.ready) || {}).keywords || ['vectors'])[0]} slides*.`].join('\n');
  }
  const found = topicMatches(query, materials, null).filter(x => !week || x.w.week === week);
  if (found.length === 1) {
    const { c: tc, w } = found[0];
    return w.ready ? `📑 *${tc.code} · Week ${w.week} · ${w.topic}*\n${link(w)}`
      : `📑 *${tc.code} · Week ${w.week} · ${w.topic}*\nThese slides aren't uploaded yet. All ${tc.code} slides so far: ${tc.slides_folder}`;
  }
  if (found.length > 1) {
    const where = new Set(found.map(({ c: tc }) => tc.code)).size > 1 ? 'more than one course' : 'more than one lesson';
    return [`📑 That topic is in ${where}:`, ...found.map(({ c: tc, w }) => w.ready
      ? `• *${tc.code} · Week ${w.week}* · ${w.topic}\n  ${link(w)}` : `• *${tc.code} · Week ${w.week}* · ${w.topic} _(not uploaded yet)_`)].join('\n');
  }
  const asked = topicWords(query);
  if (asked.length && !week) {
    return [`I couldn't find slides on *${asked.join(' ')}*. It may not have been taught yet. Topics with slides so far:`,
      ...courses.map(x => `• *${x.code}*: ${(x.weeks || []).filter(w => w.ready).map(w => w.topic).join('; ') || 'none yet'}`), '',
      `Send e.g. *${prefix} vectors slides* or *${prefix} hooke's law slides*.`].join('\n');
  }
  if (week) return `Which course? For example *${prefix} slides phy101 week ${week}*.\nCourses: ${courses.map(x => x.code).join(', ')}`;
  return ['📑 *Lecture slides, by course*', ...courses.map(x => `• *${x.code}* · ${x.title}\n  ${x.slides_folder}`), '',
    `For one topic, send e.g. *${prefix} vectors slides* or *${prefix} venn diagram slides*.`].join('\n');
}
