// Loads and checks data/faqs.json and data/schedule.json. A broken file is reported, and the last good copy is kept.
// Optional, for AI answers: data/style.md (how to teach) and data/notes/*.md (course notes).
import fs from 'node:fs';
import path from 'node:path';
import { validateFaqs } from './matcher.js';
import { validateSchedule } from './schedule.js';
import { loadLibrary } from './library.js';
import { validateMaterials } from './materials.js';
import { validateLecturers } from './lecturers.js';

const NOTES_WARN_BYTES = 400_000;   // about 100k tokens: past this, every AI question gets noticeably dearer

/** data/style.md and data/notes/*.md, sorted by name. Missing files are fine: the AI just has less to go on. */
export function loadTeaching(dir) {
  const read = f => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').trim();
  const styleFile = path.join(dir, 'style.md');
  const style = fs.existsSync(styleFile) ? read(styleFile) : '';
  const notesDir = path.join(dir, 'notes');
  const notes = fs.existsSync(notesDir)
    ? fs.readdirSync(notesDir).filter(f => f.endsWith('.md')).sort()
      .map(f => ({ name: f.replace(/\.md$/, ''), text: read(path.join(notesDir, f)) })).filter(n => n.text)
    : [];
  const bytes = style.length + notes.reduce((t, n) => t + n.text.length, 0);
  return { style, notes, bytes };
}

export function loadData(dir, previous = { faqs: [], schedule: {} }) {
  const out = { ...previous }, problems = [];
  const read = (name, check, key) => {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) { problems.push(`${name}: not found (copy it from data.example/)`); return; }
    try {
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      const p = check(value);
      if (p.length) problems.push(...p.map(x => `${name}: ${x}`));
      else out[key] = value;
    } catch (e) { problems.push(`${name}: ${e.message}`); }
  };
  read('faqs.json', validateFaqs, 'faqs');
  read('schedule.json', validateSchedule, 'schedule');
  // data/materials.json (optional): Drive links to each course's outline and to each week's slides
  if (fs.existsSync(path.join(dir, 'materials.json'))) read('materials.json', validateMaterials, 'materials');
  // data/lecturers.json (optional): who teaches each course, filled in by the course rep
  if (fs.existsSync(path.join(dir, 'lecturers.json'))) read('lecturers.json', validateLecturers, 'lecturers');
  try {
    out.teaching = loadTeaching(dir);
    if (out.teaching.bytes > NOTES_WARN_BYTES) problems.push(`notes: ${Math.round(out.teaching.bytes / 1000)} KB is a lot; each AI question will cost more`);
  } catch (e) { problems.push(`notes: ${e.message}`); }
  try {
    const lib = loadLibrary(dir);   // data/library/*.json: textbook sections, looked up per question
    out.library = lib.library; problems.push(...lib.problems);
  } catch (e) { problems.push(`library: ${e.message}`); }
  return { data: out, problems };
}
