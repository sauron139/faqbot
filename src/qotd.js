// Question of the day: one CBT question posted to chosen class groups each morning, and its answer each evening.
// Questions come from the Kynye CBT bank (public API), Physics-department courses only, no diagrams.
// The course rep turns it on per group from a private chat ("qotd"). State is kept in LIVE_DIR/qotd.json.
import fs from 'node:fs';
import path from 'node:path';
import { localToday } from './schedule.js';

const LETTERS = 'ABCDEF';
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '-': '⁻', '+': '⁺', n: 'ⁿ', '−': '⁻' };
const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '-': '₋', '+': '₊' };
const mapAll = (s, table) => ([...s].every(ch => ch in table) ? [...s].map(ch => table[ch]).join('') : null);

/** Bank text → WhatsApp text. Only <br>, <sub> and <sup> are markup; any other "<...>" is part of the question. */
export function waText(s) {
  return String(s ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<sup>(.*?)<\/sup>/gi, (_, x) => mapAll(x, SUP) ?? `^(${x})`)
    .replace(/<sub>(.*?)<\/sub>/gi, (_, x) => mapAll(x, SUB) ?? x)
    .replace(/[*_~]/g, ch => `${ch}​`)                // stop stray WhatsApp bold/italic/strike
    .trim();
}

/** Questions that suit a group chat: the department's courses, no diagram, not too long, with an explanation. */
export function eligible(bank, dept = 'PHY') {
  const courses = new Map((bank?.courses || []).filter(c => (c.departments || []).includes(dept)).map(c => [c.id, c]));
  const questions = (bank?.questions || []).filter(q => courses.has(q.course) && !q.fig && q.e && Number.isInteger(q.a)
    && q.o?.length >= 2 && q.a < q.o.length && q.q.length <= 500 && q.o.every(o => o.length <= 160)
    && !/\b(diagram|figure|graph) (above|below|shown)\b/i.test(q.q));
  return { courses, questions };
}

const hash = s => [...s].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0, 7);

/** Today's question: courses take turns day by day; within a course, a question not used before. */
export function pickQuestion(pool, used, date, rand = Math.random) {
  const seen = new Set(used);
  const ids = [...new Set(pool.questions.map(q => q.course))].sort();
  if (!ids.length) return null;
  const day = Math.round(Date.parse(`${date}T12:00:00Z`) / 864e5);
  for (let k = 0; k < ids.length; k++) {
    const course = ids[(day + k) % ids.length];
    let fresh = pool.questions.filter(q => q.course === course && !seen.has(q.id));
    if (!fresh.length) fresh = pool.questions.filter(q => q.course === course);   // all used: start the course again
    if (fresh.length) {
      const q = fresh[Math.floor(rand() * fresh.length)];
      const order = q.fixed ? q.o.map((_, i) => i) : q.o.map((_, i) => i).sort((a, b) => hash(`${date}${a}`) - hash(`${date}${b}`));
      return { id: q.id, course, order };
    }
  }
  return null;
}

/** Cuts at a word boundary and adds an ellipsis. */
export const short = (s, n) => (s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, '')}…`);

const courseName = (course, id) => course?.title || id;

export function morningText(q, course, { link, eveningAt }) {
  const opts = q.order.map((oi, k) => `*${LETTERS[k]}.* ${waText(q.o[oi])}`).join('\n');
  return [`🧠 *Question of the day* · ${courseName(course, q.course)} · _${q.topic}_`, '', waText(q.q), '', opts, '',
    `Reply with your answer (A–${LETTERS[q.order.length - 1]}). The answer comes at ${eveningAt} today.`,
    `Practise more: ${link}`].join('\n');
}

export function eveningText(q, course, { link }) {
  const letter = LETTERS[q.order.indexOf(q.a)];
  return [`✅ *Answer to today's question* (${courseName(course, q.course)})`, '', `_${short(waText(q.q).split('\n')[0], 160)}_`, '',
    `*${letter}. ${waText(q.o[q.a])}*`, '', waText(q.e), '',
    `🔁 Got it wrong? Practise this topic at ${link}`].join('\n');
}

/** What is due now: 'morning', 'evening' or null. A morning missed until the evening time is skipped. */
export function due(state, now, timeZone, { morning, evening }) {
  if (!state.groups?.length) return null;
  const today = localToday(now, timeZone).date;
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
  if (state.day !== today) return hm >= morning && hm < evening ? 'morning' : null;
  // the answer comes at the evening time, but never less than 2 hours after a question posted late by hand
  if (state.q && !state.answered && hm >= evening && now - (state.postedAt || 0) >= 2 * 3600e3) return 'evening';
  return null;
}

export function loadQotd(dir) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dir, 'qotd.json'), 'utf8'));
    return { groups: [], used: [], ...s };
  } catch { return { groups: [], used: [] }; }
}

export function saveQotd(dir, state) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'qotd.json');
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

/**
 * Course rep commands (private chat). groups: [{ id, name }] the bot is in. Returns { reply, state, changed, action }
 * or null when the message is not a qotd command. action: 'post' (post today's now) or 'preview'.
 */
export function qotdCommand(raw, state, groups, { morning, evening, today }) {
  const m = raw.trim().match(/^qotd\b\s*(on|off|post|preview|skip)?\s*(\d+)?\s*$/i);
  if (!m) return null;
  const cmd = (m[1] || '').toLowerCase(), n = m[2] ? Number(m[2]) : null;
  const on = new Set(state.groups);
  const list = groups.map((g, i) => `${i + 1}. ${on.has(g.id) ? '✅' : '▫️'} ${g.name}`).join('\n') || '(the bot is in no groups)';
  if (cmd === 'on' || cmd === 'off') {
    const g = n && groups[n - 1];
    if (!g) return { state, reply: `Send *qotd ${cmd}* and a group number:\n${list}` };
    const next = { ...state, groups: cmd === 'on' ? [...new Set([...state.groups, g.id])] : state.groups.filter(id => id !== g.id) };
    return { state: next, changed: true, reply: cmd === 'on'
      ? `✅ Question of the day is on for *${g.name}*: question at ${morning}, answer at ${evening}, every day.${state.day === today ? ' It starts tomorrow (today\'s is already out).' : ''}`
      : `⏸️ Question of the day is off for *${g.name}*.` };
  }
  if (cmd === 'post') return { state, action: 'post', reply: '' };
  if (cmd === 'preview') return { state, action: 'preview', reply: '' };
  if (cmd === 'skip') {
    return { state: { ...state, day: today, q: null, answered: true }, changed: true,
      reply: '⏭️ No question today. It carries on tomorrow.' };
  }
  const todayLine = state.day === today && state.q ? `Today's question: ${state.q.id}${state.answered ? ' (answered)' : ''}.` : 'No question posted today yet.';
  return { state, reply: ['🧠 *Question of the day*', `Question at *${morning}*, answer at *${evening}* (Lagos time), in the groups ticked:`,
    list, '', todayLine, '',
    '• *qotd on* <number> / *qotd off* <number>: choose groups',
    '• *qotd preview*: see a sample question here first',
    "• *qotd post*: post today's question now (if not out yet)",
    '• *qotd skip*: no question today'].join('\n') };
}

