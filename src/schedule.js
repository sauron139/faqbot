// Timetable and dated events (tests, exams, deadlines), from data/schedule.json. All times are Lagos time.
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Today's date in the given time zone as "YYYY-MM-DD", plus the weekday name. */
export function localToday(now = new Date(), timeZone = 'Africa/Lagos') {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit',
    day: '2-digit', weekday: 'long' }).formatToParts(now).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, weekday: p.weekday };
}

export function addDays(date, n) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function weekdayOf(date) {
  return DAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];
}

export function prettyDate(date) {
  const d = new Date(`${date}T12:00:00Z`);
  return `${DAYS[d.getUTCDay()].slice(0, 3)} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

const time = (e) => (!e.start ? '' : e.start !== '?' ? `${e.start}${e.end && e.end !== '?' ? `–${e.end}` : ''}` : 'time TBC');
const code = (c) => (c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');      // "PHY-CM103" → "PHYCM103"
export const sameCourse = (a, b) => {
  const x = code(a), y = code(b);
  return !!x && !!y && (x === y || x.replace('CM', '') === y.replace('CM', ''));
};

/** Why there are no weekly lectures on a date (a break, a lecture-free week, after lectures end), or null. */
export function noLecturesReason(schedule, date) {
  const off = (schedule.no_lectures || []).find(b => date >= b.from && date <= b.to);
  if (off) return off.label;
  if (schedule.lectures_end && date > schedule.lectures_end) return `lectures ended on ${prettyDate(schedule.lectures_end)}`;
  return null;
}

/** Classes on a date: weekly slots for that weekday, plus any dated class events that day. */
export function classesOn(schedule, date) {
  const day = weekdayOf(date);
  const dated = (schedule.events || []).filter(e => e.date === date && e.kind === 'class');
  const weekly = (noLecturesReason(schedule, date) ? [] : (schedule.weekly || [])).filter(s => s.day === day)
    .filter(s => !s.datedOnly || dated.some(e => sameCourse(e.course, s.course)));
  const extra = dated.filter(e => !weekly.some(s => sameCourse(s.course, e.course)));
  return [...weekly.map(s => ({ ...s, note: s.note || '' })), ...extra.map(e => ({ ...e, type: e.what }))]
    .sort((a, b) => (a.start || '').localeCompare(b.start || ''));
}

export function formatDay(schedule, date) {
  const list = classesOn(schedule, date);
  const head = `*${prettyDate(date)}*`;
  const why = noLecturesReason(schedule, date);
  if (!list.length) return `${head}\n${why ? `No lectures: ${why}.` : 'No classes on the timetable.'}`;
  return `${head}\n` + list.map(c =>
    `• ${time(c)} *${c.course}* ${c.type || ''}${c.venue ? ` · ${c.venue}` : ''}${c.note ? ` _(${c.note})_` : ''}`).join('\n');
}

/** Dated events from today on, optionally only exams and/or one course. */
export function upcoming(schedule, today, { exams = false, course = null, days = null, limit = 8 } = {}) {
  const until = days ? addDays(today, days) : '9999-12-31';
  return (schedule.events || [])
    .filter(e => e.date >= today && e.date <= until && e.kind !== 'class')
    .filter(e => !exams || e.kind === 'exam')
    .filter(e => !(schedule.exams_pending && e.kind === 'exam'))   // dates being changed: don't show the old ones
    .filter(e => !course || sameCourse(e.course, course))
    .sort((a, b) => (a.date + (a.start || '')).localeCompare(b.date + (b.start || '')))
    .slice(0, limit);
}

export function formatEvents(list) {
  return list.map(e => `• *${prettyDate(e.date)}*${time(e) ? ` ${time(e)}` : ''} · *${e.course}*: ${e.what}${e.venue ? ` · ${e.venue}` : ''}` +
    `${e.note ? ` _(${e.note})_` : ''}`).join('\n');
}

/** Weekly slots for one course. */
export function courseSlots(schedule, course) {
  return (schedule.weekly || []).filter(s => sameCourse(s.course, course));
}

export function validateSchedule(s) {
  const problems = [];
  if (!s || typeof s !== 'object') return ['schedule.json must be an object'];
  (s.weekly || []).forEach((w, i) => {
    if (!DAYS.includes(w.day)) problems.push(`weekly ${i + 1}: "day" must be a weekday name like Monday`);
    if (!w.course) problems.push(`weekly ${i + 1}: missing "course"`);
  });
  (s.no_lectures || []).forEach((b, i) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(b.to || '') || !b.label) {
      problems.push(`no_lectures ${i + 1}: needs "from" and "to" (YYYY-MM-DD) and a "label"`);
    }
  });
  if (s.lectures_end && !/^\d{4}-\d{2}-\d{2}$/.test(s.lectures_end)) problems.push('"lectures_end" must be YYYY-MM-DD');
  (s.events || []).forEach((e, i) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date || '')) problems.push(`event ${i + 1}: "date" must be YYYY-MM-DD`);
    if (!['exam', 'test', 'deadline', 'class', 'other'].includes(e.kind)) {
      problems.push(`event ${i + 1}: "kind" must be exam, test, deadline, class or other`);
    }
  });
  return problems;
}
