import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeLibrary, loadLibrary, excerptBlock, terms } from '../src/library.js';
import { makeAi } from '../src/ai.js';

// Made-up sections (no real textbook text in the repo).
const filler = n => Array.from({ length: n }, (_, i) => `general physics words line ${i} quantity measure value`).join('\n');
const books = [{
  book: 'demo', title: 'Demo Physics',
  sections: [
    { id: 'demo-9-1', course: 'PHY103', chapter: 9, kind: 'section', cite: 'Demo, chapter 9, section 9.1',
      heading: '9.1 Hydrostatics', text: `Pressure in a fluid at depth h is P = h rho g. Archimedes principle and buoyancy.\n${filler(20)}` },
    { id: 'demo-9-2', course: 'PHY103', chapter: 9, kind: 'section', cite: 'Demo, chapter 9, section 9.2',
      heading: '9.2 Hydrodynamics', text: `Bernoulli equation: P + half rho v squared + rho g h is constant along a streamline. Bernoulli applies to steady flow; the Bernoulli result explains lift.\n${filler(20)}` },
    { id: 'demo-3-7', course: 'PHY101', chapter: 3, kind: 'section', cite: 'Demo, chapter 3, section 3.7',
      heading: '3.7 Projectile motion', text: `A projectile moves under gravity; its range is R = u squared sin 2 theta over g.\n${filler(20)}` },
    { id: 'demo-7-1', course: 'PHY101', chapter: 7, kind: 'section', cite: 'Demo, chapter 7, section 7.1',
      heading: '7.1 Moment of a force or torque', text: `Torque is force times perpendicular distance.\n${filler(20)}` },
    // other topics, so the words above are as rare as they are in a real book
    ...['Units', 'Dimensions', 'Vectors', 'Kinematics', 'Friction', 'Momentum', 'Collisions', 'Circular motion',
      'Gravitation', 'Work', 'Energy', 'Power', 'Elasticity', 'Surface tension', 'Temperature', 'Heat']
      .map((h, i) => ({ id: `demo-x-${i}`, course: 'PHY101', chapter: 20 + i, kind: 'section', cite: `Demo ${h}`,
        heading: `${20 + i}.1 ${h}`, text: `${h} is explained here.\n${filler(20)}` })),
  ],
}];

test('terms drops stop words and trims plurals', () => {
  assert.deepEqual(terms("What is Bernoulli's equations?"), ['bernoulli', 'equation']);
});

test('search finds the matching section first', () => {
  const lib = makeLibrary(books);
  assert.equal(lib.search('explain bernoulli equation')[0].id, 'demo-9-2');
  assert.equal(lib.search('what is the range of a projectile')[0].id, 'demo-3-7');
  assert.equal(lib.search('explain torque')[0].id, 'demo-7-1');
});

test('greetings, class questions and other subjects get no excerpts', () => {
  const lib = makeLibrary(books);
  for (const q of ['happy sunday', 'good morning', 'when is the GST test', 'who made you', 'what is a mole in chemistry']) {
    assert.deepEqual(lib.search(q), [], q);
  }
});

test('a named chapter is preferred', () => {
  const lib = makeLibrary(books);
  assert.equal(lib.search('phy103 chapter 9 pressure')[0].chapter, 9);
});

test('the character budget limits how much is sent', () => {
  const lib = makeLibrary(books);
  const r = lib.search('bernoulli projectile torque hydrostatics', { budget: 10 });
  assert.equal(r.length, 1);
});

test('loadLibrary reads data/library and reports broken files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-'));
  assert.equal(loadLibrary(dir).library, null);                    // no folder: no library, no problem
  fs.mkdirSync(path.join(dir, 'library'));
  fs.writeFileSync(path.join(dir, 'library', 'demo.json'), JSON.stringify(books[0]));
  fs.writeFileSync(path.join(dir, 'library', 'bad.json'), '{oops');
  const { library, problems } = loadLibrary(dir);
  assert.equal(library.size, 20);
  assert.equal(problems.length, 1);
});

test('excerpts go into the question, not the cached system prompt', async () => {
  let sent;
  const client = { beta: { messages: { create: async req => { sent = req; return { content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: {} }; } } } };
  const ai = makeAi({ client, log: { log() {}, error() {} } });
  const data = { faqs: [], schedule: {}, library: makeLibrary(books) };
  await ai.ask('explain bernoulli equation please', { data, chat: 'c', sender: 's' });
  const msg = sent.messages.at(-1).content;
  assert.match(msg, /<course_excerpts>[\s\S]*Bernoulli equation/);
  assert.match(msg, /cite="Demo, chapter 9, section 9.2"/);
  assert.doesNotMatch(sent.system[0].text, /streamline/);
  await ai.ask('happy sunday', { data, chat: 'c', sender: 's' });
  assert.doesNotMatch(sent.messages.at(-1).content, /course_excerpts/);
  assert.equal(excerptBlock([]), '');
});

test('course codes and subject words name the course', async () => {
  const { courseOf } = await import('../src/library.js');
  assert.deepEqual(courseOf('explain PHY-CM 101 projectiles'), ['PHY101']);
  assert.deepEqual(courseOf('chm101 bonding'), ['CHM101']);
  assert.deepEqual(courseOf('a maths question on sets'), ['MTH101']);
  assert.deepEqual(courseOf('help with English concord'), ['GST111']);
  assert.deepEqual(courseOf('physics please'), ['PHY101', 'PHY103']);
  assert.equal(courseOf('what is a set'), null);
});
