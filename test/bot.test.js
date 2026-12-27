import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { reply } from '../src/commands.js';
import { makeGuard } from '../src/guard.js';
import { bestFaq, validateFaqs } from '../src/matcher.js';
import { classesOn, upcoming, validateSchedule } from '../src/schedule.js';
import { normalise, similar } from '../src/text.js';

const faqs = JSON.parse(fs.readFileSync(new URL('../data.example/faqs.json', import.meta.url)));
const schedule = JSON.parse(fs.readFileSync(new URL('../data.example/schedule.json', import.meta.url)));
const at = (iso) => new Date(iso);                       // times below are UTC; Lagos is UTC+1
const ctx = (now, extra = {}) => ({ faqs, schedule, prefix: '.bot', isGroup: true, now: at(now), ...extra });

test('example data passes its own checks', () => {
  assert.deepEqual(validateFaqs(faqs), []);
  assert.deepEqual(validateSchedule(schedule), []);
});

test('normalise: shorthand, punctuation and course codes', () => {
  assert.equal(normalise('Wen is d PHY-CM 103 exm?? abeg'), 'when is the phy103 exam');
  assert.equal(normalise('phy 101'), 'phy101');
});

test('typos only on longer words; course codes exact', () => {
  assert.ok(similar('timetabel', 'timetable'));
  assert.ok(!similar('lab', 'lap'));
  assert.ok(!similar('phy103', 'phy101'));
});

test('whole words only: "lab" does not match inside "syllabus"', () => {
  const f = [{ id: 'lab', keywords: ['lab'], answer: 'L' }];
  assert.equal(bestFaq(f, 'where is the syllabus'), null);
  assert.equal(bestFaq(f, 'which lab')?.faq.id, 'lab');
});

test('best match wins, not the first listed', () => {
  const f = [{ id: 'a', keywords: ['hours'], answer: 'A' }, { id: 'b', keywords: ['office hours'], answer: 'B' }];
  assert.equal(bestFaq(f, 'what are the office hours')?.faq.id, 'b');
});

test('groups need the prefix; private chats do not', () => {
  assert.equal(reply('cbt', ctx('2030-01-10T10:00:00Z')), null);
  assert.match(reply('.bot cbt', ctx('2030-01-10T10:00:00Z')), /cbt\.kynye\.com/);
  assert.match(reply('cbt', ctx('2030-01-10T10:00:00Z', { isGroup: false })), /cbt\.kynye\.com/);
  assert.match(reply('.BOT CBT', ctx('2030-01-10T10:00:00Z')), /Kynye/);
});

test('help and fallback', () => {
  assert.match(reply('.bot', ctx('2030-01-10T10:00:00Z')), /timetable/);
  assert.match(reply('.bot help', ctx('2030-01-10T10:00:00Z')), /exams/);
  assert.match(reply('.bot who won the match', ctx('2030-01-10T10:00:00Z')), /course rep[\s\S]*\.bot help/);
});

test('timetable uses Lagos time: 23:30 UTC Sunday is already Monday in Lagos', () => {
  // 2030-01-06 is a Sunday; 23:30 UTC = 00:30 Monday in Lagos
  assert.match(reply('.bot timetable', ctx('2030-01-06T23:30:00Z')), /Mon 7 Jan[\s\S]*PHY101/);
  assert.match(reply('.bot tomorrow', ctx('2030-01-06T10:00:00Z')), /Mon 7 Jan[\s\S]*PHY101/);
});

test('dated-only classes appear only on their dates', () => {
  assert.equal(classesOn(schedule, '2030-01-12').length, 1);   // Saturday with an MTH101 date
  assert.equal(classesOn(schedule, '2030-01-19').length, 0);   // Saturday without
  assert.match(reply('.bot saturday', ctx('2030-01-14T10:00:00Z')), /No classes/);
});

test('exams and what is coming up', () => {
  assert.match(reply('.bot exams', ctx('2030-01-10T10:00:00Z')), /PHY101[\s\S]*Exam/);
  assert.match(reply('.bot when is phy-cm 101 exam', ctx('2030-01-10T10:00:00Z')), /PHY101/);
  assert.match(reply('.bot mth101 exam', ctx('2030-01-10T10:00:00Z')), /No MTH101 exam/);
  assert.match(reply('.bot next', ctx('2030-01-10T10:00:00Z')), /Assignment 1 due/);
  assert.equal(upcoming(schedule, '2030-03-01').length, 0);
  assert.match(reply('.bot phy101', ctx('2030-01-10T10:00:00Z')), /Monday 08:00–10:00/);
});

test('flood guard', () => {
  const g = makeGuard({ chatGapMs: 4000, repeatMs: 60000, maxAgeS: 120 });
  const t = 1_800_000_000_000;
  assert.ok(g.allow('c', 'exam', t));
  assert.ok(!g.allow('c', 'cbt', t + 1000));    // too soon in the same chat
  assert.ok(g.allow('d', 'exam', t + 1000));    // another chat is fine
  assert.ok(!g.allow('c', 'exam', t + 10000));  // same question within a minute
  assert.ok(g.allow('c', 'cbt', t + 10000));
  assert.ok(g.tooOld(1000, 1000 * 1000 + 200000));
  assert.ok(!g.tooOld(1000, 1000 * 1000 + 60000));
});

test('commands forgive typos, and "next" looks further ahead when the next 3 weeks are empty', () => {
  assert.match(reply('.bot timetabel', ctx('2030-01-06T10:00:00Z')), /Sun 6 Jan/);
  assert.match(reply('.bot next', ctx('2029-12-01T10:00:00Z')), /After that:[\s\S]*Assignment 1/);
});

test('guide explains how to use the bot', () => {
  for (const q of ['.bot guide', '.bot how does this work', '.bot how do i use you', '.bot what can you do', '.bot gide']) {
    assert.match(reply(q, ctx('2030-01-10T10:00:00Z')), /How to use this bot/, q);
  }
  assert.match(reply('.bot help', ctx('2030-01-10T10:00:00Z')), /\.bot guide/);
});

test('greetings and thanks get a greeting back, not the timetable or the help menu', async () => {
  const { reply, isGreeting } = await import('../src/commands.js');
  for (const t of ['happy Sunday', 'good morning everyone', 'hi', 'hello', 'thank you so much', 'merry christmas all'])
    assert.ok(isGreeting(t.toLowerCase().split(' ')), t);
  assert.deepEqual(reply('.bot happy Sunday', { ai: true, isGroup: true }), { ai: 'happy Sunday' });
  assert.match(reply('.bot happy Sunday', { ai: false, isGroup: true }), /Hello/);
  assert.match(reply('.bot help', { ai: true, isGroup: true }), /timetable/);
  assert.match(reply('.bot sunday', { ai: true, isGroup: true }), /Sun|class/i);
  assert.ok(!isGreeting(['good', 'morning', 'when', 'is', 'the', 'exam']));
});

// ---------- lecture slides by week (data/materials.json) ----------
const materials = { courses: [
  { code: 'PHY101', title: 'General Physics I', slides_folder: 'https://d/phy101', outline_folder: 'https://d/o', weeks: [
    { week: 1, topic: 'Physical Quantities, Units and Dimensions', folder: 'https://d/p1', ready: true },
    { week: 2, topic: 'Scalars and Vectors', folder: 'https://d/p2', slides: 'https://slides/p2', ready: true }] },
  { code: 'CHM101', title: 'General Chemistry I', slides_folder: 'https://d/chm101', weeks: [
    { week: 1, topic: 'Atoms, Molecules and Chemical Reactions', folder: 'https://d/c1', ready: true },
    { week: 2, topic: 'Stoichiometry and Chemical Bonding', folder: 'https://d/c2', ready: false }] }] };
const sctx = (extra = {}) => ctx('2026-12-27T10:00:00Z', { materials, ai: true, ...extra });

test('slides: one week of one course', () => {
  for (const q of ['.bot slides phy101 week 2', '.bot PHY 101 week 2 slides', '.bot send me phy-cm101 slides for week two please',
    '.bot phy101 wk2', '.bot phy101 2nd week notes']) {
    const r = reply(q, sctx());
    assert.match(r, /PHY101 · Week 2 · Scalars and Vectors/, q);
    assert.match(r, /https:\/\/slides\/p2/, q);            // the deck itself, not the folder
  }
});

test('slides: a whole course lists every week, and weeks not uploaded have no link', () => {
  const r = reply('.bot chm101 slides', sctx());
  assert.match(r, /https:\/\/d\/chm101/);
  assert.match(r, /Week 1.*\n\s+https:\/\/d\/c1/);                      // no deck link yet: the folder
  assert.match(r, /Week 2\* · Stoichiometry and Chemical Bonding _\(not uploaded yet\)_/);
  assert.doesNotMatch(r, /https:\/\/d\/c2/);
  assert.match(reply('.bot send me all the chm101 notes', sctx()), /https:\/\/d\/chm101/);
});

test('slides: a week not uploaded yet, a week that does not exist, no course, topic words', () => {
  assert.match(reply('.bot chm101 week 2 slides', sctx()), /aren't uploaded yet/);
  assert.match(reply('.bot phy101 week 9 slides', sctx()), /only has Weeks 1–2/);
  assert.match(reply('.bot week 2 slides', sctx()), /Which course\?/);
  assert.match(reply('.bot slides', sctx()), /PHY101.*\n\s+https:\/\/d\/phy101[\s\S]*CHM101/);
  assert.match(reply('.bot vectors slides', sctx()), /https:\/\/slides\/p2/);
  assert.match(reply('.bot slides mth101', sctx()), /don't have slides for MTH101/);
});

// ---------- slides by topic (each week's "keywords") ----------
const tmaterials = { courses: [
  { code: 'PHY101', title: 'General Physics I', slides_folder: 'https://d/phy101', weeks: [
    { week: 2, topic: 'Scalars and Vectors', folder: 'https://d/p2', slides: 'https://slides/vec', ready: true, keywords: ['vectors', 'resultant', 'dot product'] },
    { week: 3, topic: 'Kinematics', folder: 'https://d/p3', slides: 'https://slides/kin', ready: true, keywords: ['kinematics', 'projectile motion', 'free fall'] },
    { week: 4, topic: "Dynamics (Newton's Laws of Motion)", folder: 'https://d/p4', slides: 'https://slides/dyn', ready: true, keywords: ['newtons laws', 'laws of motion', 'friction'] }] },
  { code: 'PHY103', title: 'General Physics III', slides_folder: 'https://d/phy103', weeks: [
    { week: 1, topic: 'Elasticity', folder: 'https://d/e1', slides: 'https://slides/ela', ready: true, keywords: ['elasticity', 'hookes law', 'young modulus', 'stress', 'strain'] }] },
  { code: 'MTH101', title: 'Elementary Mathematics I', slides_folder: 'https://d/mth101', weeks: [
    { week: 2, topic: 'Real Numbers', folder: 'https://d/m2', slides: 'https://slides/real', ready: true, keywords: ['surds', 'modulus', 'absolute value'] },
    { week: 3, topic: 'Mathematical Induction', folder: 'https://d/m3', slides: 'https://slides/ind', ready: false, keywords: ['induction'] }] },
  { code: 'GST111', title: 'Communication in English', slides_folder: 'https://d/gst111', weeks: [
    { week: 1, topic: 'Sounds and Sound Patterns', folder: 'https://d/g1', slides: 'https://slides/snd', ready: true, keywords: ['stress', 'word stress', 'intonation'] }] }] };
const tctx = () => ctx('2026-12-27T10:00:00Z', { materials: tmaterials, ai: true });

test('slides by topic: keywords inside a week, apostrophes, plurals, typos, notes', () => {
  const cases = { 'vector slides': 'vec', "hooke's law slides": 'ela', 'hookes law notes': 'ela', 'slides on projectile motion': 'kin',
    'newton laws slides': 'dyn', 'elastcity slides': 'ela', 'send me notes on vectors': 'vec', 'phy101 friction slides': 'dyn' };
  for (const [q, deck] of Object.entries(cases)) assert.match(reply(`.bot ${q}`, tctx()), new RegExp(`https://slides/${deck}\\b`), q);
});

test('slides by topic: the longer phrase wins, ties list every course, gaps are said plainly', () => {
  const ym = reply('.bot young modulus slides', tctx());
  assert.match(ym, /slides\/ela/); assert.doesNotMatch(ym, /slides\/real/);           // not maths "modulus"
  assert.match(reply('.bot word stress slides', tctx()), /^📑 \*GST111/);
  const both = reply('.bot stress slides', tctx());
  assert.match(both, /more than one course/); assert.match(both, /slides\/ela/); assert.match(both, /slides\/snd/);
  assert.match(reply('.bot induction slides', tctx()), /aren't uploaded yet/);
  const none = reply('.bot slides for photosynthesis', tctx());
  assert.match(none, /couldn't find slides on \*photosynthesis\*/); assert.match(none, /PHY101\*: Scalars and Vectors; Kinematics/);
  assert.equal(reply('.bot explain vectors', tctx()).ai, 'explain vectors');          // teaching still goes to the AI
});

test('slides: study questions and timetable questions are not slide requests', () => {
  assert.equal(reply('.bot explain the phy101 week 2 slides on vectors', sctx()).ai, 'explain the phy101 week 2 slides on vectors');
  assert.doesNotMatch(String(reply('.bot phy101', sctx())), /Week 2 ·/);           // still the course's timetable
  assert.doesNotMatch(String(reply('.bot phy101 exam', sctx())), /slides/i);
});

test('a bare topic: a note from the AI with the slides under it; the slides alone with the AI off', () => {
  const on = (q) => reply(`.bot ${q}`, ctx('2026-12-27T10:00:00Z', { materials: tmaterials, ai: true }));
  const off = (q) => reply(`.bot ${q}`, ctx('2026-12-27T10:00:00Z', { materials: tmaterials, ai: false }));
  for (const q of ['vectors', "hooke's law", 'what is hookes law']) {
    const r = on(q);
    assert.match(r.ai, /short study note on/, q);
    assert.match(r.slides, /https:\/\/slides\/(vec|ela)\b/, q);
    assert.match(off(q), /^📑 \*PHY10[13] · Week \d/, q);
  }
  assert.match(on('stress').slides, /more than one course/);
  // AI off, a teaching question on a topic: the slides instead of "I don't know"
  assert.match(off('explain vectors'), /can't explain topics right now[\s\S]*slides\/vec/);
  // AI on, a teaching question: the slides go along as a backup for when the AI can't answer
  assert.match(on('explain how vectors are resolved into components please').fallbackSlides, /slides\/vec/);
  assert.equal(on('explain terminal velocity simply please').fallbackSlides, undefined);   // no slides on that topic
});

test('a topic in two lessons of the same course says "more than one lesson"', () => {
  const m = { courses: [{ code: 'BIO101', title: 'General Biology I', course_folder: 'f', slides_folder: 's', weeks: [
    { week: 3, topic: 'Classification', ready: true, slides: 'https://slides/b3', keywords: ['characteristics of life'] },
    { week: 5, topic: 'Concepts of Biology', ready: true, slides: 'https://slides/b5', keywords: ['characteristics of life'] }] }] };
  const r = reply('.bot characteristics of life slides', ctx('2026-12-27T10:00:00Z', { materials: m }));
  assert.match(r, /more than one lesson/); assert.match(r, /slides\/b3/); assert.match(r, /slides\/b5/);
});
