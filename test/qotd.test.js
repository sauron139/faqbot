import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { due, eligible, short, eveningText, loadQotd, morningText, pickQuestion, qotdCommand, saveQotd, waText } from '../src/qotd.js';

const q = (id, course, extra = {}) => ({ id, course, topic: 'Heat', q: `What is ${id}?`, o: ['one', 'two', 'three', 'four'], a: 2, e: 'Because.', src: 'x', ...extra });
const bank = {
  courses: [{ id: 'PHY101', title: 'PHY 101', departments: ['PHY'] }, { id: 'CHM101', title: 'CHM 101', departments: ['PHY', 'CHE'] },
    { id: 'ZOO101', title: 'ZOO 101', departments: ['PHA'] }],
  questions: [q('P1', 'PHY101'), q('P2', 'PHY101'), q('C1', 'CHM101'), q('Z1', 'ZOO101'),
    q('F1', 'PHY101', { fig: 'figs/a.svg' }), q('N1', 'PHY101', { e: '' }), q('L1', 'PHY101', { q: 'x'.repeat(501) }),
    q('D1', 'PHY101', { q: 'From the diagram shown, find x.' }), q('D2', 'PHY101', { q: 'Using the graph below, find y.' })],
};

test('only Physics-dept courses, no diagrams, short, with an explanation', () => {
  const p = eligible(bank, 'PHY');
  assert.deepEqual(p.questions.map(x => x.id).sort(), ['C1', 'P1', 'P2']);   // D1, D2 point at a missing picture
  assert.deepEqual([...p.courses.keys()].sort(), ['CHM101', 'PHY101']);
  assert.equal(eligible(null).questions.length, 0);
});

test('WhatsApp text: line breaks, powers and subscripts; other "<...>" kept as written', () => {
  assert.equal(waText('10<sup>5</sup> Pa<br>H<sub>2</sub>O'), '10⁵ Pa\nH₂O');
  assert.equal(waText('e<sup>x+1</sup>'), 'e^(x+1)');
  assert.equal(waText('The <h1> tag'), 'The <h1> tag');
  assert.equal(waText('a*b_c'), 'a*​b_​c');
});

test('courses take turns by day; no repeats until a course is used up; same letters morning and evening', () => {
  const p = eligible(bank, 'PHY');
  const a = pickQuestion(p, [], '2026-12-21', () => 0), b = pickQuestion(p, [], '2026-12-22', () => 0);
  assert.notEqual(a.course, b.course);
  const phyDay = a.course === 'PHY101' ? '2026-12-21' : '2026-12-22';
  const first = pickQuestion(p, [], phyDay, () => 0).id;
  const second = pickQuestion(p, [first], phyDay, () => 0).id;
  assert.notEqual(first, second);
  assert.ok(pickQuestion(p, ['P1', 'P2'], phyDay, () => 0));     // all used: starts the course again
  const pick = pickQuestion(p, [], '2026-12-21', () => 0);
  const full = { ...p.questions.find(x => x.id === pick.id), ...pick };
  assert.deepEqual([...pick.order].sort(), [0, 1, 2, 3]);
  const letter = 'ABCD'[pick.order.indexOf(full.a)];
  const morning = morningText(full, { title: 'X 101' }, { link: 'https://cbt.example', eveningAt: '19:00' });
  assert.match(morning, new RegExp(`\\*${letter}\\.\\* three`));
  assert.match(morning, /Question of the day.*X 101/);
  assert.match(eveningText(full, { title: 'X 101' }, { link: 'https://cbt.example' }), new RegExp(`\\*${letter}\\. three\\*`));
  assert.equal(pickQuestion({ questions: [], courses: new Map() }, [], '2026-12-21'), null);
});

test('timing: morning after 07:30, answer at 19:00 (and 2 h after a late post), nothing without groups', () => {
  const at = h => new Date(`2026-12-21T${h}:00+01:00`);
  const T = { morning: '07:30', evening: '19:00' }, tz = 'Africa/Lagos';
  assert.equal(due({ groups: [] }, at('08:00'), tz, T), null);
  const s = { groups: ['g'] };
  assert.equal(due(s, at('07:00'), tz, T), null);
  assert.equal(due(s, at('07:30'), tz, T), 'morning');
  assert.equal(due(s, at('19:30'), tz, T), null);                                  // missed morning: skip the day
  const posted = { groups: ['g'], day: '2026-12-21', q: { id: 'P1' }, answered: false, postedAt: +at('07:30') };
  assert.equal(due(posted, at('12:00'), tz, T), null);
  assert.equal(due(posted, at('19:00'), tz, T), 'evening');
  assert.equal(due({ ...posted, answered: true }, at('20:00'), tz, T), null);
  assert.equal(due({ ...posted, postedAt: +at('18:00') }, at('19:30'), tz, T), null);  // posted late by hand
  assert.equal(due({ ...posted, postedAt: +at('18:00') }, at('20:00'), tz, T), 'evening');
});

test('course rep chooses groups; state survives a restart', () => {
  const groups = [{ id: 'a@g.us', name: 'PHY 100L' }, { id: 'b@g.us', name: 'Study group' }];
  const opts = { morning: '07:30', evening: '19:00', today: '2026-12-21' };
  let st = { groups: [], used: [] };
  assert.match(qotdCommand('qotd', st, groups, opts).reply, /1\. ▫️ PHY 100L/);
  assert.match(qotdCommand('qotd on 5', st, groups, opts).reply, /group number/);
  let r = qotdCommand('qotd on 1', st, groups, opts);
  assert.ok(r.changed); st = r.state; assert.deepEqual(st.groups, ['a@g.us']);
  assert.match(qotdCommand('qotd', st, groups, opts).reply, /1\. ✅ PHY 100L/);
  assert.equal(qotdCommand('QOTD post', st, groups, opts).action, 'post');
  assert.equal(qotdCommand('qotd preview', st, groups, opts).action, 'preview');
  r = qotdCommand('qotd skip', st, groups, opts); assert.equal(r.state.day, '2026-12-21'); assert.equal(r.state.answered, true);
  st = qotdCommand('qotd off 1', st, groups, opts).state; assert.deepEqual(st.groups, []);
  assert.equal(qotdCommand('quote of the day', st, groups, opts), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qotd-'));
  assert.deepEqual(loadQotd(dir), { groups: [], used: [] });
  saveQotd(dir, { groups: ['a@g.us'], used: ['P1'], day: '2026-12-21' });
  assert.equal(loadQotd(dir).day, '2026-12-21');
});
