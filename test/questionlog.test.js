import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scrub, logQuestion, questionsCommand } from '../src/questionlog.js';
import { reply } from '../src/commands.js';

test('the question log keeps no numbers, tags or emails', () => {
  assert.equal(scrub('call me on 0801 234 5678 or +2348000000001'), 'call me on [number] or [number]');
  assert.equal(scrub('@2348000000002 what is PHY101 about? mail a.b@c.com'), '@someone what is PHY101 about? mail [email]');
  assert.equal(scrub('what is 9.8 m/s² times 3'), 'what is 9.8 m/s² times 3');
});

test('questions are logged and the course rep can list them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-'));
  const now = new Date('2030-01-10T10:00:00Z');
  logQuestion(dir, 'when is the PHY103 exam', { where: 'group', now });
  logQuestion(dir, 'explain viscosity', { where: 'private', now });
  const out = questionsCommand('questions', dir, now);
  assert.match(out, /when is the PHY103 exam/);
  assert.match(out, /\(DM\) explain viscosity/);
  assert.equal(questionsCommand('questions about the exam', dir, now), null);
});

test('outline command: list, send a PDF, or say it is missing; topic questions still go to the AI', () => {
  const ctx = { outlines: ['PHY101', 'PHY103'], ai: true, isGroup: true };
  assert.deepEqual(reply('.bot outline phy 101', ctx), { outline: 'PHY101' });
  assert.deepEqual(reply('.bot course outline PHY-CM103', ctx), { outline: 'PHY103' });
  assert.match(reply('.bot outline', ctx), /outline phy101/);
  assert.match(reply('.bot outline gst111', ctx), /don't have the GST111 outline/);
  assert.ok(reply('.bot explain the topics in the phy101 outline', ctx).ai);
});

test('short questions about assignments go to the AI, which has the assignment list', () => {
  assert.deepEqual(reply('.bot assignments', { ai: true, isGroup: true }), { ai: 'assignments' });
  assert.deepEqual(reply('.bot phy103 detachables', { ai: true, isGroup: true }), { ai: 'phy103 detachables' });
});

test('help and guide list every course outline as its own command', () => {
  const ctx = { outlines: ['BIO101', 'CHM101', 'PHY101'], ai: true, isGroup: true };
  for (const t of ['.bot help', '.bot guide']) {
    const out = reply(t, ctx);
    for (const c of ['bio101', 'chm101', 'phy101']) assert.match(out, new RegExp(`\\.bot outline ${c}`), `${t} ${c}`);
  }
});
