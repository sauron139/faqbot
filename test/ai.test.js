import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { makeAi, replyText, systemPrompt, todayLine } from '../src/ai.js';
import { reply } from '../src/commands.js';

const faqs = JSON.parse(fs.readFileSync(new URL('../data.example/faqs.json', import.meta.url)));
const schedule = JSON.parse(fs.readFileSync(new URL('../data.example/schedule.json', import.meta.url)));
const data = { faqs, schedule };
const quiet = { log() {}, error() {} };

function fakeClient(make = () => ({ content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Answer.' }], stop_reason: 'end_turn', usage: {} })) {
  const calls = [];
  return { calls, beta: { messages: { create: async (req) => { calls.push(req); return make(req); } } } };
}

test('no key and no client: AI is off', () => {
  assert.equal(makeAi({ apiKey: '', log: quiet }), null);
});

test('routing: long or "ask" questions go to the AI only when it is on', () => {
  const ctx = { faqs, schedule, isGroup: true, now: new Date('2030-01-10T10:00:00Z') };
  assert.deepEqual(reply('.bot ask what is inertia', { ...ctx, ai: true }), { ai: 'what is inertia' });
  assert.deepEqual(reply('.bot explain terminal velocity simply', { ...ctx, ai: true }), { ai: 'explain terminal velocity simply' });
  assert.deepEqual(reply('.bot how many days between my two exams please', { ...ctx, ai: true }).ai !== undefined, true);
  assert.equal(typeof reply('.bot exams', { ...ctx, ai: true }), 'string');          // short commands stay instant
  assert.equal(typeof reply('.bot cbt', { ...ctx, ai: true }), 'string');
  assert.equal(typeof reply('.bot explain terminal velocity simply', ctx), 'string'); // AI off: fallback text
  assert.match(reply('.bot guide', { ...ctx, ai: true }), /Ask anything/);
  assert.doesNotMatch(reply('.bot guide', ctx), /Ask anything/);
});

test('request: data in a cached system prompt; date in the message; fallbacks on; no personal ids', async () => {
  const client = fakeClient();
  const ai = makeAi({ client, log: quiet });
  const out = await ai.ask('when is the phy101 exam', { data, chat: '123@g.us', sender: '2348000000000@s.whatsapp.net',
    now: new Date('2030-01-10T10:00:00Z') });
  assert.equal(out, 'Answer.');
  const req = client.calls[0];
  assert.equal(req.model, 'claude-opus-5-5');
  assert.equal(req.fallbacks, 'default');
  assert.deepEqual(req.betas, ['server-side-fallback-2026-07-01', 'thinking-binding-controls-2026-08-01']);
  assert.deepEqual(req.thinking, { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } });
  assert.deepEqual(req.system[0].cache_control, { type: 'ephemeral', ttl: '1h' });
  assert.match(req.system[0].text, /PHY101/);
  assert.doesNotMatch(req.system[0].text, /2030-01-10T|Today is/);          // nothing that changes per request
  assert.match(req.messages[0].content, /^Today is Thu 10 Jan 2030 \(2030-01-10\), 11:00 Lagos time\./);
  assert.doesNotMatch(JSON.stringify(req), /2348000000000|@g\.us|@s\.whatsapp/);
});

test('system prompt is identical for identical data (so it caches)', () => {
  assert.equal(systemPrompt(data), systemPrompt(JSON.parse(JSON.stringify(data))));
  assert.match(todayLine(new Date('2030-01-06T23:30:00Z')), /Mon 7 Jan 2030/);
});

test('private chats keep follow-ups, append-only, and start fresh when long; groups do not', async () => {
  const client = fakeClient();
  const ai = makeAi({ client, log: quiet, historyTurns: 2 });
  const t = new Date('2030-01-10T10:00:00Z');
  const dm = { data, chat: 'dm', sender: 'dm', keepHistory: true, now: t };
  await ai.ask('q1', dm);
  await ai.ask('q2', dm);
  assert.equal(client.calls[1].messages.length, 3);
  assert.deepEqual(client.calls[1].messages[1].content, client.calls[0].messages.length && [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Answer.' }]);
  await ai.ask('q3', dm);                                    // 4 earlier messages ≥ 2 turns: start fresh
  assert.equal(client.calls[2].messages.length, 1);
  await ai.ask('g1', { data, chat: 'grp', sender: 'a', now: t });
  await ai.ask('g2', { data, chat: 'grp', sender: 'a', now: t });
  assert.equal(client.calls[4].messages.length, 1);
});

test('daily limit per person; admins unlimited; resets the next day', async () => {
  const client = fakeClient();
  const ai = makeAi({ client, log: quiet, dailyLimit: 2 });
  const t = new Date('2030-01-10T10:00:00Z');
  const q = 'explain terminal velocity simply please';
  for (let i = 0; i < 2; i++) assert.equal(await ai.ask(q, { data, chat: 'c', sender: 'p', now: t }), 'Answer.');
  assert.match(await ai.ask(q, { data, chat: 'c', sender: 'p', now: t }), /used your 2 AI questions.*in about 13 hours/);
  // short messages (small talk, one-word quiz answers) don't use up the questions, but have their own cap (3 × limit)
  for (let i = 0; i < 6; i++) assert.equal(await ai.ask('thanks', { data, chat: 'c', sender: 'p', now: t }), 'Answer.');
  assert.match(await ai.ask('ok', { data, chat: 'c', sender: 'p', now: t }), /used your 2 AI questions/);
  assert.equal(await ai.ask(q, { data, chat: 'c', sender: 'admin', unlimited: true, now: t }), 'Answer.');
  assert.equal(await ai.ask(q, { data, chat: 'c', sender: 'p', now: new Date('2030-01-11T10:00:00Z') }), 'Answer.');
  assert.equal(client.calls.length, 10);
});

test('a daily total for the whole bot caps the cost; admins are not capped', async () => {
  const client = fakeClient();
  const ai = makeAi({ client, log: quiet, dailyLimit: 20, dailyTotal: 3 });
  const t = new Date('2030-01-10T10:00:00Z');
  const q = 'explain terminal velocity simply please';
  for (const who of ['a', 'b', 'c']) assert.equal(await ai.ask(q, { data, chat: 'g', sender: who, now: t }), 'Answer.');
  assert.match(await ai.ask(q, { data, chat: 'g', sender: 'd', now: t }), /class has used all of today's AI answers/);
  assert.equal(await ai.ask(q, { data, chat: 'g', sender: 'rep', unlimited: true, now: t }), 'Answer.');
  assert.equal(await ai.ask(q, { data, chat: 'g', sender: 'd', now: new Date('2030-01-11T10:00:00Z') }), 'Answer.');
  assert.deepEqual(client.calls[0].system[0].cache_control, { type: 'ephemeral', ttl: '1h' });
});

test('in a group, each person keeps their own conversation', async () => {
  const client = fakeClient();
  const ai = makeAi({ client, log: quiet });
  const t = new Date('2030-01-10T10:00:00Z');
  await ai.ask('quiz me one at a time', { data, chat: 'g', sender: 'p1', keepHistory: true, now: t });
  await ai.ask('my answer is MLT-2', { data, chat: 'g', sender: 'p1', keepHistory: true, now: t });
  await ai.ask('explain stress', { data, chat: 'g', sender: 'p2', keepHistory: true, now: t });
  assert.equal(client.calls[1].messages.length, 3);    // p1's follow-up carries p1's first turn
  assert.equal(client.calls[2].messages.length, 1);    // p2 starts fresh
});

test('refusals, empty replies and errors give a friendly message', async () => {
  const refuse = makeAi({ client: fakeClient(() => ({ content: [], stop_reason: 'refusal', usage: {} })), log: quiet });
  assert.match(await refuse.ask('x', { data, chat: 'c', sender: 'p' }), /can't help/);
  const fail = makeAi({ client: { beta: { messages: { create: async () => { throw new Error('network'); } } } }, log: quiet });
  assert.match(await fail.ask('x', { data, chat: 'c', sender: 'p' }), /try again later/);
  assert.equal(replyText({ content: [{ type: 'fallback' }, { type: 'text', text: 'A' }, { type: 'text', text: 'B' }] }), 'AB');
});

test('course notes and teaching style go into the cached prompt', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const { loadTeaching } = await import('../src/data.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-'));
  fs.mkdirSync(path.join(dir, 'notes'));
  fs.writeFileSync(path.join(dir, 'style.md'), 'Formula first, then substitute.');
  fs.writeFileSync(path.join(dir, 'notes', 'PHY-CM103.md'), '# PHY-CM103\nYoung modulus E = stress / strain');
  fs.writeFileSync(path.join(dir, 'notes', 'skip.txt'), 'not markdown');
  const teaching = loadTeaching(dir);
  assert.deepEqual(teaching.notes.map(n => n.name), ['PHY-CM103']);
  const p = systemPrompt({ schedule: {}, faqs: [], teaching });
  assert.match(p, /<teaching_style>\nFormula first/);
  assert.match(p, /<notes course="PHY-CM103">[\s\S]*Young modulus/);
  assert.doesNotMatch(systemPrompt({ schedule: {}, faqs: [] }), /<course_notes>\n/);   // no notes: no empty section
  const none = loadTeaching(path.join(dir, 'missing'));
  assert.deepEqual([none.style, none.notes], ['', []]);
  fs.rmSync(dir, { recursive: true });
});

test('the course rep, in a private chat, is told how to update the bot; students are not', async () => {
  const client = fakeClient();
  const ai = makeAi({ client, log: quiet });
  const t = new Date('2030-01-10T10:00:00Z');
  await ai.ask('how do i update your info without the server', { data, chat: 'rep', sender: 'rep', admin: true, unlimited: true, now: t });
  await ai.ask('how do i update your info without the server', { data, chat: 'stu', sender: 'stu', now: t });
  const text = c => c.messages.at(-1).content;
  assert.match(text(client.calls[0]), /announce <text>/);
  assert.doesNotMatch(text(client.calls[1]), /announce <text>/);
});

test('students cannot update the bot from chat: only the course rep can', () => {
  const p = systemPrompt(data);
  assert.match(p, /Only the course rep can update what you know/);
  assert.match(p, /don't say "noted"/);
});

test('a follow-up after the class data changed starts fresh (old thinking is tied to the old prompt)', async () => {
  const client = fakeClient();
  const ai = makeAi({ client, log: quiet });
  const t = new Date('2030-01-10T10:00:00Z');
  const dm = { chat: 'dm', sender: 'dm', keepHistory: true, now: t };
  await ai.ask('what is inertia', { ...dm, data });
  await ai.ask('give an example', { ...dm, data });
  assert.equal(client.calls[1].messages.length, 3);                       // same data: history replayed
  const changed = { ...data, faqs: [...data.faqs, { q: 'new faq', a: 'new answer' }] };
  await ai.ask('and another', { ...dm, data: changed });
  assert.notEqual(client.calls[2].system[0].text, client.calls[1].system[0].text);
  assert.equal(client.calls[2].messages.length, 1);                       // new prompt: fresh conversation
});

test('a 400 clears the chat history so the next message is not stuck', async () => {
  let fail = false;
  const client = fakeClient(() => {
    if (fail) { const e = new Error('Invalid signature'); throw e; }
    return { content: [{ type: 'text', text: 'Answer.' }], stop_reason: 'end_turn', usage: {} };
  });
  const ai = makeAi({ client, log: quiet });
  const dm = { data, chat: 'dm', sender: 'dm', keepHistory: true, now: new Date('2030-01-10T10:00:00Z') };
  await ai.ask('what is inertia', dm);
  fail = true;
  client.beta.messages.create = async (req) => { client.calls.push(req); const { default: A } = await import('@anthropic-ai/sdk');
    throw new A.BadRequestError(400, { error: { message: 'Invalid signature' } }, 'Invalid signature', new Headers()); };
  assert.match(await ai.ask('give an example', dm), /couldn't answer/);
  client.beta.messages.create = async (req) => { client.calls.push(req); return { content: [{ type: 'text', text: 'Ok.' }], stop_reason: 'end_turn', usage: {} }; };
  assert.equal(await ai.ask('hello again friend', dm), 'Ok.');
  assert.equal(client.calls.at(-1).messages.length, 1);
});

test('out of credit: answers from the library, pauses the API, alerts once, and says when it is back', async () => {
  const { default: A } = await import('@anthropic-ai/sdk');
  const { makeLibrary } = await import('../src/library.js');
  const sec = (id, kind, text) => ({ id, course: 'PHY103', chapter: 4, heading: id, kind, cite: `PHY103 ${id}`, text });
  const library = makeLibrary([{ title: 'Physics', sections: [
    sec('textbook, ch. 4', 'section', 'Surface tension is the force per unit length acting along the surface of a liquid. It makes drops spherical.'),
    sec('viscosity', 'section', 'Viscosity is internal friction in a fluid.'), sec('elasticity', 'section', 'Hooke law, stress and strain.')] }]);
  const withLib = { ...data, library };
  let broke = true;
  const client = fakeClient();
  client.beta.messages.create = async (req) => {
    client.calls.push(req);
    if (broke) throw new A.BadRequestError(400, { error: { message: 'Your credit balance is too low to access the Anthropic API.' } },
      'Your credit balance is too low to access the Anthropic API.', new Headers());
    return { content: [{ type: 'text', text: 'Answer.' }], stop_reason: 'end_turn', usage: {} };
  };
  const alerts = [];
  const ai = makeAi({ client, log: quiet, dailyTotal: 1, onOutage: r => alerts.push(`down:${r}`), onRestore: () => alerts.push('up') });
  const t0 = new Date('2030-01-10T10:00:00Z');
  const ask = (q, mins = 0) => ai.ask(q, { data: withLib, chat: 'g', sender: 's', now: new Date(+t0 + mins * 60_000) });

  const first = await ask('explain surface tension in phy103 please');
  assert.match(first, /AI answers are paused/);
  assert.match(first, /PHY103 textbook, ch\. 4/);
  assert.match(first, /force per unit length/);
  assert.deepEqual(alerts, ['down:credit']);
  assert.equal(ai.stats().outage.reason, 'credit');
  assert.equal(ai.stats().questions, 0);                              // a failed question isn't counted

  const calls = client.calls.length;
  assert.match(await ask('what is the timetable for this week', 5), /\.bot timetable/);   // no match: list of commands
  assert.match(await ask('what is the cbt app link please', 6), /paused[\s\S]*cbt/i);      // FAQ match
  assert.equal(client.calls.length, calls);                                                // paused: no API calls
  await ask('explain surface tension again please', 25);                                   // pause over, still no credit
  assert.equal(client.calls.length, calls + 1);
  assert.deepEqual(alerts, ['down:credit']);                                               // alerted once only

  broke = false;
  assert.equal(await ask('explain surface tension again please', 50), 'Answer.');
  assert.deepEqual(alerts, ['down:credit', 'up']);
  assert.equal(ai.stats().outage, null);
});

test('offline answers prefer explanations over practice questions, and join broken lines', async () => {
  const { offlineAnswer, clip } = await import('../src/offline.js');
  const practice = { kind: 'practice', cite: 'practice set', text: 'Q1. Which is right? Answer B.' };
  const notes = { kind: 'notes', cite: 'our PHY103 lecture notes', text: 'SURFACE TENSION\nThe surface of a liquid behaves\nlike a stretched skin.\n• Drops are spherical.' };
  const library = { search: () => [practice, notes] };
  const out = offlineAnswer('explain surface tension', { faqs: [], library });
  assert.match(out, /our PHY103 lecture notes/);
  assert.match(out, /The surface of a liquid behaves like a stretched skin\.\n• Drops/);
  assert.match(offlineAnswer('explain surface tension', { faqs: [], library: { search: () => [practice] } }), /practice set/);
  assert.equal(clip('One sentence here. Two. ' + 'x'.repeat(50), 30), 'One sentence here. Two.');
});

test('fallbackSlides: added only when the AI could not answer', async () => {
  const slides = '📑 *PHY101 · Week 2 · Scalars and Vectors*\nhttps://slides/vec';
  const ai = makeAi({ client: fakeClient(), log: quiet, dailyLimit: 1 });
  const t = new Date('2030-01-10T10:00:00Z');
  const q = 'explain how vectors are resolved please';
  assert.equal(await ai.ask(q, { data, chat: 'c', sender: 'p', now: t, fallbackSlides: slides }), 'Answer.');
  const limited = await ai.ask(q, { data, chat: 'c', sender: 'p', now: t, fallbackSlides: slides });
  assert.match(limited, /used your 1 AI questions[\s\S]*Meanwhile, the lecture slides on this topic:\n📑 \*PHY101/);
  const broke = makeAi({ client: fakeClient(() => { const e = new Error('Your credit balance is too low'); e.status = 402; throw e; }), log: quiet });
  assert.match(await broke.ask(q, { data, chat: 'c', sender: 'p', now: t, fallbackSlides: slides }), /paused[\s\S]*slides\/vec/);
});

test('topicSlides: note + slides; during an outage only the slides, never a materials search on the note request', async () => {
  const slides = '📑 *PHY101 · Week 2 · Scalars and Vectors*\nhttps://slides/vec';
  const q = 'Give me a short study note on: vectors. Explain what it is and why, the key formula or facts, and one quick example.';
  const t = new Date('2030-01-10T10:00:00Z');
  const ok = makeAi({ client: fakeClient(), log: quiet });
  assert.equal(await ok.ask(q, { data, chat: 'c', sender: 'p', now: t, topicSlides: slides }), `Answer.\n\n${slides}`);
  const broke = makeAi({ client: fakeClient(() => { const e = new Error('Your credit balance is too low'); e.status = 400; throw e; }), log: quiet });
  for (let i = 0; i < 2; i++) {                            // the failing call, then the paused period
    assert.equal(await broke.ask(q, { data, chat: 'c', sender: 'p', now: t, topicSlides: slides }),
      `⚠️ *AI notes are paused for now.* Here are the lecture slides on it:\n\n${slides}`);
  }
});
