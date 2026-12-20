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
const logger = pino({ level: process.env.LOG_LEVEL || 'silent' });
const started = Date.now();
const guard = makeGuard();
const ai = makeAi({ timeZone: TZ });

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
      (a ? `🤖 AI on (${ai.model}): ${a.questions} of ${a.dailyTotal} AI answers used today; limit ${a.dailyLimit} per person.` : '🤖 AI off (no API key).');
  }
  return null;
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
    if (connection === 'open') { retries = 0; console.log(`[${new Date().toISOString()}] Connected and listening.`); }
    if (connection !== 'close') return;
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
          answer = await ai.ask(answer.ai, { data, chat, sender: msg.key.participant || chat, keepHistory: true,
            unlimited: !!isAdmin, admin: !!isAdmin && !isGroup });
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
