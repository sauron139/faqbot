// Lecture slides by week, from data/materials.json (built from _Admin/drive/materials.json on the Mac).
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

/** Topic words in the message ("vectors", "elasticity") → the matching week(s), best first. */
function byTopic(words, courses) {
  const hits = [];
  for (const c of courses) for (const w of c.weeks || []) {
    const keys = w.topic.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(k => k.length > 3 && !STOP.has(k));
    const score = keys.filter(k => words.some(x => x.length > 3 && (similar(x, k) || similar(x, k.replace(/s$/, ''))))).length;
    if (score) hits.push({ c, w, score });
  }
  return hits.sort((a, b) => b.score - a.score);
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
  if (c) {
    return [`📑 *${c.code} slides* (${c.title})`, `All weeks: ${c.slides_folder}`, '', ...(c.weeks || []).map(w => line(c.code, w)),
      '', `Just one week? Send *${prefix} slides ${c.code.toLowerCase()} week ${Math.min(2, (c.weeks || []).length || 1)}*.`].join('\n');
  }
  const topic = byTopic(words, courses);
  if (topic.length && (!week || topic[0].w.week === week)) {
    const { c: tc, w } = topic[0];
    return w.ready ? `📑 *${tc.code} · Week ${w.week} · ${w.topic}*\n${link(w)}`
      : `📑 *${tc.code} · Week ${w.week} · ${w.topic}*\nThese slides aren't uploaded yet. All ${tc.code} slides so far: ${tc.slides_folder}`;
  }
  if (week) return `Which course? For example *${prefix} slides phy101 week ${week}*.\nCourses: ${courses.map(x => x.code).join(', ')}`;
  return ['📑 *Lecture slides, by course*', ...courses.map(x => `• *${x.code}* · ${x.title}\n  ${x.slides_folder}`), '',
    `For one week, send e.g. *${prefix} slides phy101 week 2*.`].join('\n');
}
