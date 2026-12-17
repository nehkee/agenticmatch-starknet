/**
 * Waits for the user to finish a burst of messages before the companion replies, the way a
 * person glances at their phone, sees you're still typing, and answers everything at once.
 *
 * - Each message (`bump`) restarts a short quiet window (about 4.5–7 s).
 * - Typing in the box (`typing`) holds the reply a little longer.
 * - Nobody waits forever: the reply always comes within `maxWaitMs` of the first unanswered message.
 */
export const REPLY_QUIET_MS = [4500, 7000];
export const REPLY_TYPING_GRACE_MS = 3000;
export const REPLY_MAX_WAIT_MS = 20000;

export function createReplyQueue({
  onFire,
  quietMs = () => REPLY_QUIET_MS[0] + Math.random() * (REPLY_QUIET_MS[1] - REPLY_QUIET_MS[0]),
  typingGraceMs = REPLY_TYPING_GRACE_MS,
  maxWaitMs = REPLY_MAX_WAIT_MS,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (t) => clearTimeout(t),
} = {}) {
  const waiting = new Map(); // agentId -> { first, due, timer }

  function schedule(id, due) {
    const e = waiting.get(id);
    e.due = Math.min(due, e.first + maxWaitMs);
    clearTimer(e.timer);
    e.timer = setTimer(() => {
      waiting.delete(id);
      onFire(id);
    }, Math.max(0, e.due - now()));
  }

  return {
    /** A new message from the user: (re)start the quiet window. */
    bump(id) {
      if (!waiting.has(id)) waiting.set(id, { first: now(), due: 0, timer: null });
      schedule(id, now() + quietMs());
    },
    /** The user is typing: don't reply in the middle of their next message. */
    typing(id) {
      const e = waiting.get(id);
      if (e && e.due < now() + typingGraceMs) schedule(id, now() + typingGraceMs);
    },
    /** Drop a pending reply (e.g. a voice note is being answered straight away). */
    cancel(id) {
      const e = waiting.get(id);
      if (e) clearTimer(e.timer);
      waiting.delete(id);
    },
    pending: (id) => waiting.has(id),
  };
}
