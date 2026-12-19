// Text helpers: normalise WhatsApp messages so "wen is d test??" and "When is the test?" read the same.

// Common chat shorthand → standard word. Filler words map to "" and are dropped.
const SHORTHAND = {
  wen: 'when', wn: 'when', wat: 'what', wht: 'what', wetin: 'what', hw: 'how', whr: 'where', wer: 'where',
  d: 'the', da: 'the', di: 'the', dis: 'this', dat: 'that', u: 'you', ur: 'your', r: 'are', pls: '', plz: '',
  abeg: '', biko: '', abi: '', sha: '', o: '', oo: '', na: 'is', dey: 'is', tmrw: 'tomorrow', tmr: 'tomorrow',
  tmw: 'tomorrow', '2day': 'today', tday: 'today', '2mrw': 'tomorrow', '2moro': 'tomorrow', tomoro: 'tomorrow',
  exm: 'exam', xam: 'exam', exams: 'exam', tests: 'test', ass: 'assignment', asgn: 'assignment',
  assignments: 'assignment', lect: 'lecture', lectures: 'lecture', prac: 'practical', practicals: 'practical',
  venues: 'venue', clas: 'class', classes: 'class',
};

export function normalise(text) {
  return (text || '')
    .toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')       // é → e
    .replace(/([a-z]{3})[\s-]*(cm)?[\s-]*(\d{3})/g, '$1$3')  // "phy-cm 103", "phy 103" → phy103
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map(w => (w in SHORTHAND ? SHORTHAND[w] : w))
    .filter(Boolean)
    .join(' ');
}

export function words(text) {
  return normalise(text).split(' ').filter(Boolean);
}

/** Edit distance, capped: stops early once it exceeds `max`. */
export function distance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = cur[0];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Two words match if equal, or close enough for their length (typos). Short words must match exactly. */
export function similar(a, b) {
  if (a === b) return true;
  const n = Math.min(a.length, b.length);
  if (n < 4 || /\d/.test(a) || /\d/.test(b)) return false;    // course codes and short words: exact only
  return distance(a, b, n >= 7 ? 2 : 1) <= (n >= 7 ? 2 : 1);
}
