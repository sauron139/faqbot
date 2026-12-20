import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { announceCommand, loadAnnouncements, newsText, saveAnnouncements } from '../src/announcements.js';
import { formatDay, validateSchedule } from '../src/schedule.js';
import { reply } from '../src/commands.js';

const now = new Date('2026-12-20T09:00:00Z');

test('course rep can add, list and remove announcements; they survive a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ann-'));
  let list = loadAnnouncements(dir);
  assert.deepEqual(list, []);
  let r = announceCommand('announce Course registration deadline extended to Wed 23 Dec.', list, { now });
  assert.ok(r.changed); assert.match(r.reply, /number 1/);
  saveAnnouncements(dir, r.list);
  list = loadAnnouncements(dir);
  assert.equal(list[0].text, 'Course registration deadline extended to Wed 23 Dec.');
  assert.equal(list[0].date, '2026-12-20');
  assert.match(announceCommand('announcements', list).reply, /1\. _Sun 20 Dec:_ Course registration/);
  assert.match(announceCommand('remove 5', list).reply, /from 1 to 1/);
  r = announceCommand('remove 1', list);
  assert.ok(r.changed); assert.equal(r.list.length, 0);
  assert.equal(announceCommand('what is the timetable', list), null);   // not a command: answered as usual
  assert.match(newsText(list), /Latest from the course rep/);
});

test('".bot news" shows announcements to everyone', () => {
  const announcements = [{ date: '2026-12-20', text: 'No PHY101 lecture on Monday.' }];
  assert.match(reply('.bot news', { faqs: [], schedule: {}, announcements }), /No PHY101 lecture on Monday/);
});

test('breaks and the end of lectures switch the weekly timetable off', () => {
  const schedule = {
    weekly: [{ day: 'Monday', course: 'PHY101', start: '12:00', end: '13:00', type: 'Lecture' }],
    no_lectures: [{ from: '2026-12-21', to: '2027-01-03', label: 'Christmas/New Year break' }],
    lectures_end: '2027-02-12',
  };
  assert.deepEqual(validateSchedule(schedule), []);
  assert.match(formatDay(schedule, '2026-12-21'), /No lectures: Christmas\/New Year break/);
  assert.match(formatDay(schedule, '2027-01-04'), /PHY101/);
  assert.match(formatDay(schedule, '2027-02-15'), /lectures ended on Fri 12 Feb/);
  assert.ok(validateSchedule({ no_lectures: [{ from: 'soon' }] }).length);
});
