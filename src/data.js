// Loads and checks data/faqs.json and data/schedule.json. A broken file is reported, and the last good copy is kept.
import fs from 'node:fs';
import path from 'node:path';
import { validateFaqs } from './matcher.js';
import { validateSchedule } from './schedule.js';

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
  return { data: out, problems };
}
