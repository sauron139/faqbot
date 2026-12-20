// An anonymous log of the questions people send to the bot, so the course rep can see how the bot is used
// and improve its FAQs and notes. Only messages addressed to the bot are logged, never other group chat.
// No names, phone numbers, @-tags or email addresses are kept. One file per month in the live folder.
import fs from 'node:fs';
import path from 'node:path';

export function scrub(text) {
  return String(text || '')
    .replace(/\S+@\S+\.\S+/g, '[email]')
    .replace(/@\S+/g, '@someone')
    .replace(/\+?\d[\d\s-]{8,}\d/g, '[number]')
    .replace(/\s+/g, ' ').trim().slice(0, 500);
}

const file = (dir, now) => path.join(dir, `questions-${now.toISOString().slice(0, 7)}.jsonl`);

export function logQuestion(dir, text, { where = 'group', now = new Date() } = {}) {
  const q = scrub(text);
  if (!q) return;
  try { fs.appendFileSync(file(dir, now), `${JSON.stringify({ at: now.toISOString().slice(0, 16), where, q })}\n`); }
  catch { /* logging must never stop the bot */ }
}

export function recentQuestions(dir, n = 20, now = new Date()) {
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15));
  const lines = [file(dir, prev), file(dir, now)].filter(f => fs.existsSync(f))
    .flatMap(f => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean));
  return lines.slice(-n).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

export function questionsCommand(query, dir, now = new Date()) {
  const m = /^(questions|asked)(\s+(\d{1,3}))?$/i.exec(String(query).trim());
  if (!m) return null;
  const list = recentQuestions(dir, Math.min(Number(m[3] || 20), 100), now);
  if (!list.length) return 'Nobody has asked me anything yet this month.';
  return [`❓ *The last ${list.length} questions sent to me* (no names or numbers kept)`,
    ...list.map(x => `• ${x.at.slice(5, 10)} ${x.where === 'private' ? '(DM) ' : ''}${x.q}`),
    '', 'Send *questions 50* to see more. Common ones are worth turning into FAQs or announcements.'].join('\n');
}
