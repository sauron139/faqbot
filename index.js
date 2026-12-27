// WhatsApp FAQ bot for the department: answers ".bot ..." questions from data/faqs.json and data/schedule.json.
import fs from 'node:fs';
import readline from 'node:readline';
import makeWASocket, { DisconnectReason, fetchLatestBaileysVersion, isJidBroadcast, isJidGroup,
  isJidStatusBroadcast, useMultiFileAuthState } from '@whiskeysockets/baileys';
import pino from 'pino';
import { makeAi } from './src/ai.js';
import { announceCommand, loadAnnouncements, saveAnnouncements } from './src/announcements.js';
import { logQuestion, questionsCommand } from './src/questionlog.js';
import { reply } from './src/commands.js';
import { loadData } from './src/data.js';
import { makeGuard } from './src/guard.js';
import { normalise } from './src/text.js';
import { due, eligible, eveningText, loadQotd, morningText, pickQuestion, qotdCommand, saveQotd } from './src/qotd.js';
import { localToday } from './src/schedule.js';

// Settings come from the environment (or a .env file next to this one). Phone numbers never go in the code.
if (fs.existsSync('.env')) {
  for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const PREFIX = process.env.BOT_PREFIX || '.bot';
const FOOTER = process.env.BOT_FOOTER ?? '_The Department of Physics · FAQ bot · type .bot help_';
const DATA_DIR = process.env.DATA_DIR || './data';
const LIVE_DIR = process.env.LIVE_DIR || './live';    // the only folder the bot writes to (announcements)
const OUTLINE_DIR = `${DATA_DIR}/outlines`;            // <CODE>.pdf, with <CODE>.txt as the caption
const outlineCodes = () => (fs.existsSync(OUTLINE_DIR) ? fs.readdirSync(OUTLINE_DIR) : [])
  .filter(f => f.endsWith('.pdf')).map(f => f.slice(0, -4)).sort();
const TZ = process.env.BOT_TIMEZONE || 'Africa/Lagos';
const DM_WITHOUT_PREFIX = process.env.DM_WITHOUT_PREFIX !== 'false';
const ADMINS = new Set((process.env.ADMIN_NUMBERS || '').split(',').map(n => n.replace(/\D/g, '')).filter(Boolean));
const QOTD = { morning: process.env.QOTD_MORNING || '07:30', evening: process.env.QOTD_EVENING || '19:00',
  bankUrl: process.env.CBT_BANK_URL || 'https://cbt.kynye.com/api/v1/bank', link: process.env.CBT_LINK || 'https://cbt.kynye.com',
  dept: process.env.QOTD_DEPT || 'PHY' };
const logger = pino({ level: process.env.LOG_LEVEL || 'silent' });
const started = Date.now();
const guard = makeGuard();
const ai = makeAi({ timeZone: TZ, prefix: PREFIX,
  onOutage: reason => alertAdmins(reason === 'credit'
    ? '⚠️ *AI answers have stopped: the Anthropic API account is out of credit.*\nTop it up at platform.claude.com → Billing (turning on auto-reload stops this happening again).\n\nMeanwhile commands still work, and I answer study questions from the FAQs and textbook library. I\'ll try the AI again every 20 minutes and tell you when it\'s back.'
    : '⚠️ *AI answers have stopped: the API key was refused.* Check ANTHROPIC_API_KEY in the server\'s .env.\n\nMeanwhile I answer from the FAQs and textbook library.'),
  onRestore: () => alertAdmins('✅ AI answers are working again.') });

/** A private message to the course rep(s): the numbers in ADMIN_NUMBERS, or else the bot's own number. */
async function alertAdmins(text) {
  const sock = sockNow;
  if (!sock) return;
  const to = ADMINS.size ? [...ADMINS].map(n => `${n}@s.whatsapp.net`) : [sock.user?.id?.replace(/:\d+@/, '@')].filter(Boolean);
  for (const jid of to) {
    try { await sock.sendMessage(jid, { text }); } catch (e) { console.error('Could not alert the course rep:', e.message); }
  }
  console.log(`[${new Date().toISOString()}] Alerted the course rep: ${text.split('\n')[0]}`);
}

let { data, problems } = loadData(DATA_DIR);
data.announcements = loadAnnouncements(LIVE_DIR);
if (problems.length) console.warn('Data problems:\n  ' + problems.join('\n  '));
console.log(`Loaded ${data.faqs.length} FAQs, ${(data.schedule.weekly || []).length} timetable slots, ${(data.schedule.events || []).length} events.`);
console.log(ai ? `AI answers on (${ai.model}), ${notesLine(data)}.` : 'AI answers off (no ANTHROPIC_API_KEY).');

function notesLine(d) {
  const t = d.teaching || { notes: [], style: '' };
  const lib = d.library ? `, textbook library ${d.library.size} sections` : '';
  return `notes for ${t.notes.length} course${t.notes.length === 1 ? '' : 's'}${t.notes.length ? ` (${t.notes.map(n => n.name).join(', ')})` : ''}${lib}, style ${t.style ? 'on' : 'off'}`;
}

function ask(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(res => rl.question(q, a => { rl.close(); res(a.trim()); }));
}

function textOf(msg) {
  const m = msg.message?.ephemeralMessage?.message || msg.message?.viewOnceMessageV2?.message || msg.message;
  return m?.conversation || m?.extendedTextMessage?.text || m?.imageMessage?.caption || m?.videoMessage?.caption || '';
}

/** The sender's phone number if WhatsApp gives it (it may hide it behind a private id). */
function senderNumber(msg) {
  const k = msg.key;
  const jid = [k.participantAlt, k.remoteJidAlt, k.participant, k.remoteJid].find(j => j && j.endsWith('@s.whatsapp.net'));
  return jid ? jid.split('@')[0].split(':')[0] : null;
}

function adminCommand(query) {
  const cmd = normalise(query);
  if (cmd === 'reload') {
    const r = loadData(DATA_DIR, data);
    data = { ...r.data, announcements: loadAnnouncements(LIVE_DIR) };
    return r.problems.length
      ? `⚠️ Reloaded with problems (kept the last good copy of those files):\n${r.problems.map(p => `• ${p}`).join('\n')}`
      : `✅ Reloaded: ${data.faqs.length} FAQs, ${(data.schedule.events || []).length} events, ${notesLine(data)}.`;
  }
  if (cmd === 'status') {
    const h = ((Date.now() - started) / 3600000).toFixed(1);
    const a = ai ? ai.stats() : null;
    return `✅ Running for ${h} h. ${data.faqs.length} FAQs, ${(data.schedule.weekly || []).length} timetable slots, ${(data.schedule.events || []).length} events.\n` +
      (a ? `🤖 AI on (${ai.model}): ${a.questions} of ${a.dailyTotal} AI answers used today; limit ${a.dailyLimit} per person.` : '🤖 AI off (no API key).') +
      (a?.outage ? `\n⚠️ AI answers paused since ${a.outage.since.toISOString().slice(0, 16).replace('T', ' ')} UTC (${a.outage.reason === 'credit' ? 'out of credit' : 'API key refused'}); answering from the FAQs and library meanwhile.` : '');
  }
  return null;
}

// ---- Question of the day ----
let sockNow = null;                 // the connected socket, for the timer
let qotd = loadQotd(LIVE_DIR);
let pool = null, poolAt = 0;

/** Eligible questions from the CBT bank, refreshed every 6 hours; a saved copy covers the CBT site being down. */
async function qotdPool() {
  if (pool && Date.now() - poolAt < 6 * 3600e3) return pool;
  const cache = `${LIVE_DIR}/qotd-bank.json`;
  try {
    const r = await fetch(QOTD.bankUrl, { signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const p = eligible(await r.json(), QOTD.dept);
    if (!p.questions.length) throw new Error('no suitable questions');
    fs.mkdirSync(LIVE_DIR, { recursive: true });
    fs.writeFileSync(cache, JSON.stringify({ courses: [...p.courses.values()], questions: p.questions }));
    pool = p; poolAt = Date.now();
  } catch (e) {
    console.error('Question of the day: could not fetch the CBT bank:', e.message);
    if (!pool && fs.existsSync(cache)) {
      const c = JSON.parse(fs.readFileSync(cache, 'utf8'));
      pool = { courses: new Map(c.courses.map(x => [x.id, x])), questions: c.questions }; poolAt = Date.now() - 5 * 3600e3;
    }
  }
  return pool;
}

async function myGroups(sock) {
  const all = await sock.groupFetchAllParticipating();
  return Object.values(all).map(g => ({ id: g.id, name: g.subject || 'Unnamed group' })).sort((a, b) => a.name.localeCompare(b.name));
}

async function sendAll(sock, text) {
  for (const id of qotd.groups) {
    try { await sock.sendMessage(id, { text }); } catch (e) { console.error('Question of the day: could not post to a group:', e.message); }
    await new Promise(r => setTimeout(r, 1500));
  }
}

async function postQuestion(sock) {
  const p = await qotdPool();
  const pick = p && pickQuestion(p, qotd.used, localToday(new Date(), TZ).date);
  if (!pick) return false;
  const q = p.questions.find(x => x.id === pick.id);
  qotd = { ...qotd, day: localToday(new Date(), TZ).date, answered: false, postedAt: Date.now(),
    q: { ...pick, q: q.q, o: q.o, a: q.a, e: q.e, topic: q.topic, title: p.courses.get(q.course)?.title },
    used: [...qotd.used, q.id].slice(-3000) };
  saveQotd(LIVE_DIR, qotd);                                   // saved first, so a crash can't post twice
  await sendAll(sock, morningText(qotd.q, { title: qotd.q.title }, { link: QOTD.link, eveningAt: QOTD.evening }));
  console.log(`[${new Date().toISOString()}] Question of the day posted (${q.id}) to ${qotd.groups.length} group(s).`);
  return true;
}

async function postAnswer(sock) {
  qotd = { ...qotd, answered: true };
  saveQotd(LIVE_DIR, qotd);
  await sendAll(sock, eveningText(qotd.q, { title: qotd.q.title }, { link: QOTD.link }));
  console.log(`[${new Date().toISOString()}] Question of the day answer posted (${qotd.q.id}).`);
}

let qotdBusy = false;
setInterval(async () => {
  if (!sockNow || qotdBusy) return;
  qotdBusy = true;
  try {
    const what = due(qotd, new Date(), TZ, QOTD);
    if (what === 'morning' && !(await postQuestion(sockNow))) {
      qotd = { ...qotd, day: localToday(new Date(), TZ).date, q: null, answered: true }; saveQotd(LIVE_DIR, qotd);
      console.error('Question of the day: no question available today.');
    }
    if (what === 'evening') await postAnswer(sockNow);
  } catch (e) { console.error('Question of the day failed:', e.message); }
  finally { qotdBusy = false; }
}, 60000).unref();

async function qotdAdmin(sock, chat, query, msg) {
  if (!/^qotd\b/i.test(query.trim())) return false;
  let groups = [];
  try { groups = await myGroups(sock); } catch (e) { console.error('Could not list groups:', e.message); }
  const today = localToday(new Date(), TZ).date;
  const r = qotdCommand(query, qotd, groups, { ...QOTD, today });
  if (r.changed) { qotd = r.state; saveQotd(LIVE_DIR, qotd); }
  let text = r.reply;
  if (r.action === 'preview') {
    const p = await qotdPool();
    const pick = p && pickQuestion(p, qotd.used, today);
    const q = pick && p.questions.find(x => x.id === pick.id);
    text = q ? `👀 *Preview* (a sample; nothing was posted):\n\n${morningText({ ...pick, ...q }, p.courses.get(q.course), { link: QOTD.link, eveningAt: QOTD.evening })}`
      : '⚠️ No questions available: the CBT bank could not be loaded.';
  }
  if (r.action === 'post') {
    if (!qotd.groups.length) text = 'No groups are ticked yet. Send *qotd* to choose.';
    else if (qotd.day === today && qotd.q) text = "Today's question is already out.";
    else text = (await postQuestion(sock)) ? `✅ Posted to ${qotd.groups.length} group(s). The answer follows at ${QOTD.evening} (or 2 hours from now, if later).`
      : '⚠️ No questions available: the CBT bank could not be loaded.';
  }
  await sock.sendMessage(chat, { text }, { quoted: msg });
  return true;
}

let retries = 0;
async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth_info');
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({ version, auth: state, logger, browser: ['Ubuntu', 'Chrome', '1.0.0'], markOnlineOnConnect: false });

  if (!sock.authState.creds.registered) {
    const number = (process.env.PAIR_NUMBER || await ask('WhatsApp number to link (country code + number, e.g. 234801...): ')).replace(/\D/g, '');
    setTimeout(async () => {
      try {
        console.log('Pairing code:', await sock.requestPairingCode(number));
        console.log('On that phone: WhatsApp → Linked devices → Link a device → Link with phone number instead → enter the code.');
      } catch (e) { console.error('Could not get a pairing code:', e.message); }
    }, 2000);
  }

  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
    if (connection === 'open') { retries = 0; sockNow = sock; console.log(`[${new Date().toISOString()}] Connected and listening.`); }
    if (connection !== 'close') return;
    if (sockNow === sock) sockNow = null;
    const code = lastDisconnect?.error?.output?.statusCode;
    if (code === DisconnectReason.loggedOut) {
      console.error('Logged out from the phone. Delete the auth_info folder and pair again.');
      process.exit(1);
    }
    const wait = code === DisconnectReason.restartRequired ? 0 : Math.min(60000, 2000 * 2 ** retries++);
    console.log(`Disconnected (code ${code}). Reconnecting in ${wait / 1000}s.`);
    setTimeout(() => startBot().catch(e => console.error('Reconnect failed:', e.message)), wait);
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      try {
        const chat = msg.key?.remoteJid;
        if (!chat || isJidStatusBroadcast(chat) || isJidBroadcast(chat)) continue;
        if (guard.tooOld(msg.messageTimestamp)) continue;
        const text = textOf(msg).trim();
        const prefixed = text.toLowerCase().startsWith(PREFIX.toLowerCase());
        if (!prefixed && (msg.key.fromMe || isJidGroup(chat))) continue;   // groups and own phone: only ".bot ..."
        const query = prefixed ? text.slice(PREFIX.length).trim() : text;

        // Admin commands: from the bot's own phone, or from a number in ADMIN_NUMBERS, in a private chat.
        const isAdmin = msg.key.fromMe || (ADMINS.size && ADMINS.has(senderNumber(msg) || ''));
        if (!isJidGroup(chat) && !msg.key.fromMe) console.log(`[dm] admin=${isAdmin ? 'yes' : 'no'}${senderNumber(msg) ? '' : ' (no phone number on this message)'}`);
        if (isAdmin && !isJidGroup(chat)) {
          const ann = announceCommand(query, data.announcements || [], { timeZone: TZ });
          if (ann) {
            if (ann.changed) {
              try { saveAnnouncements(LIVE_DIR, ann.list); data = { ...data, announcements: ann.list }; }
              catch (e) { ann.reply = `⚠️ Could not save it: ${e.message}`; }
            }
            await sock.sendMessage(chat, { text: ann.reply }, { quoted: msg });
            continue;
          }
          if (await qotdAdmin(sock, chat, query, msg)) continue;
          const asked = questionsCommand(query, LIVE_DIR);
          if (asked) { await sock.sendMessage(chat, { text: asked }, { quoted: msg }); continue; }
          const out = adminCommand(query);
          if (out) { await sock.sendMessage(chat, { text: out }, { quoted: msg }); continue; }
        }
        if (msg.key.fromMe) continue;            // never answer the bot's own messages

        const isGroup = !!isJidGroup(chat);
        let answer = reply(text, { ...data, prefix: PREFIX, isGroup, dmWithoutPrefix: DM_WITHOUT_PREFIX, timeZone: TZ, ai: !!ai,
          outlines: outlineCodes() });
        if (answer && !isAdmin) logQuestion(LIVE_DIR, query, { where: isGroup ? 'group' : 'private' });
        if (answer && answer.outline) {                       // send the course outline PDF
          if (!guard.allow(chat, normalise(query))) continue;
          const code = answer.outline, txt = `${OUTLINE_DIR}/${code}.txt`;
          const topics = fs.existsSync(txt) ? fs.readFileSync(txt, 'utf8').trim() : '';
          const caption = `📄 *${code} course outline*${topics ? `\n\n${topics.split('\n').slice(1).join('\n')}` : ''}`.slice(0, 3500);
          await sock.sendMessage(chat, { document: fs.readFileSync(`${OUTLINE_DIR}/${code}.pdf`), mimetype: 'application/pdf',
            fileName: `${code}-Course-Outline.pdf`, caption }, { quoted: msg });
          continue;
        }
        if (!answer || !guard.allow(chat, normalise(query))) continue;
        if (typeof answer === 'object') {                     // a question for the AI
          await sock.sendPresenceUpdate('composing', chat).catch(() => {});
          const slides = answer.slides;                       // a bare topic: the note, then that topic's slides
          answer = await ai.ask(answer.ai, { data, chat, sender: msg.key.participant || chat, keepHistory: true,
            unlimited: !!isAdmin, admin: !!isAdmin && !isGroup, fallbackSlides: answer.fallbackSlides });
          if (slides) answer = `${answer}\n\n${slides}`;
          await sock.sendPresenceUpdate('paused', chat).catch(() => {});
        }
        // In a group, tag the person who asked. Any "@<number>" in the answer (e.g. the credits FAQ) becomes a real tag.
        const asker = isGroup ? msg.key.participant : null;
        const tagged = [...new Set([...(answer.match(/@(\d{8,15})\b/g) || [])].map(t => `${t.slice(1)}@s.whatsapp.net`))];
        const head = asker && !answer.includes(`@${asker.split('@')[0]}`) ? `@${asker.split('@')[0]} ` : '';
        const out = `${head}${answer}${FOOTER ? `\n\n${FOOTER}` : ''}`;
        await sock.sendMessage(chat, { text: out, mentions: [...(asker ? [asker] : []), ...tagged] }, { quoted: msg });
      } catch (e) {
        console.error(`[${new Date().toISOString()}] Could not answer a message:`, e.stack || e.message);
      }
    }
  });
}

process.on('unhandledRejection', e => console.error('Unhandled error:', e?.message || e));
startBot().catch(e => { console.error('Could not start:', e.message); process.exit(1); });
