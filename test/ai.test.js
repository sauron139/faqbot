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
