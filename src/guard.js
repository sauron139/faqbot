// Stops the bot from flooding a chat: one reply per chat every few seconds, and the same question in the
// same chat is answered once a minute at most. Also skips old messages delivered after a reconnect.
export function makeGuard({ chatGapMs = 4000, repeatMs = 60000, maxAgeS = 120 } = {}) {
  const lastReply = new Map(), lastQuestion = new Map();
  return {
    tooOld(tsSeconds, nowMs = Date.now()) {
      return !!tsSeconds && nowMs / 1000 - Number(tsSeconds) > maxAgeS;
    },
    allow(chat, question, nowMs = Date.now()) {
      if (nowMs - (lastReply.get(chat) || 0) < chatGapMs) return false;
      const key = `${chat}\n${question}`;
      if (nowMs - (lastQuestion.get(key) || 0) < repeatMs) return false;
      lastReply.set(chat, nowMs); lastQuestion.set(key, nowMs);
      if (lastQuestion.size > 5000) lastQuestion.clear();
      return true;
    },
  };
}
