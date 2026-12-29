import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reply } from '../src/commands.js';
import { lecturerReply, validateLecturers } from '../src/lecturers.js';

const lecturers = { courses: { PHY101: ['Dr Alpha'], PHY103: ['Dr Beta'] } };
const ctx = { faqs: [], schedule: {}, prefix: '.bot', isGroup: true, lecturers, ai: true };

test('lecturers: one course, several courses, all, and unknown ones', () => {
  assert.equal(reply('.bot phy101 lecturer', ctx), '👩‍🏫 *PHY101* is taken by Dr Alpha.');
  assert.match(reply('.bot who teaches phy-cm 103', ctx), /PHY103\* is taken by Dr Beta/);
  const both = reply('.bot what are the names of the lecturers for phy101 and phy103?', ctx);
  assert.match(both, /PHY101\*: Dr Alpha/); assert.match(both, /PHY103\*: Dr Beta/);
  assert.match(reply('.bot lecturers', ctx), /PHY101\*: Dr Alpha\n• \*PHY103\*: Dr Beta/);
  assert.match(reply('.bot chm101 lecturer', ctx), /don't have the lecturer for CHM101/);
  assert.match(reply('.bot lecturer for phy101 and mth101', ctx), /Dr Alpha[\s\S]*MTH101 yet/);
  assert.match(reply('.bot lecturers', { ...ctx, lecturers: null }), /don't have the lecturers' names yet/);
});

test('lecturers: other questions are left alone', () => {
  assert.equal(lecturerReply('teach me vectors', lecturers), null);
  assert.equal(lecturerReply('phy101 lecture slides', lecturers), null);
  assert.equal(lecturerReply('when is the phy101 lecture', lecturers), null);
  assert.deepEqual(validateLecturers(lecturers), []);
  assert.equal(validateLecturers({ courses: { phy101: [] } }).length, 2);
});
