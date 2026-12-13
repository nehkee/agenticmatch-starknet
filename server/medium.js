// Text or voice note? Companions switch between them the way people do, instead of getting
// stuck in one mode. The model proposes; these rules keep it natural and honour explicit asks.

const VOICE_ASK =
  /\b(send|record|leave|drop|give)\b[^.?!]{0,20}\b(voice ?(note|message|memo)|vn|audio)\b|\bvoice ?(note|message|memo)s?\b[^.?!]{0,15}\b(please|pls|plz|me)\b|\b(let me|wanna|want to|i want to|can i) hear (you|your voice)\b|\b(say it|tell me) (out loud|with your voice)\b|\btalk to me\b.{0,10}\bvoice\b|\bvocale\b|\b(nota|messaggio) vocale\b|\bnota de voz\b|\b(audio|áudio)\b.{0,10}\b(manda|envía|envia)\b|语音|語音|ボイス|음성/i;
const TEXT_ASK =
  /\b(stop|no more|enough|don'?t send|quit)\b[^.?!]{0,20}\b(voice|audio|vn)s?\b|\b(just|please|pls|can you|could you) (text|type|write)\b|\bi can'?t (listen|play|hear)\b|\bin (a )?(meeting|class|library|public)\b|\btext me instead\b|打字|文字/i;

/** What the user explicitly asked for in their latest message, if anything. */
export function voicePreference(text) {
  const t = String(text || '');
  if (TEXT_ASK.test(t)) return 'text';
  if (VOICE_ASK.test(t)) return 'voice';
  return null;
}

/** How the companion's recent replies were sent, oldest first (each run of bubbles is one reply). */
export function recentReplyMedia(history, max = 4) {
  const out = [];
  let cur = null;
  for (const m of Array.isArray(history) ? history : []) {
    if (m?.role === 'model') {
      const voice = /^\s*\[voice note\]/i.test(String(m.text || ''));
      if (cur) cur.voice ||= voice;
      else cur = { voice };
    } else if (cur) {
      out.push(cur.voice ? 'voice' : 'text');
      cur = null;
    }
  }
  if (cur) out.push(cur.voice ? 'voice' : 'text');
  return out.slice(-max);
}

/** How many of the user's latest messages in a row were voice notes (including this one). */
export function userVoiceStreak(history, voiceIn) {
  let n = voiceIn ? 1 : 0;
  const users = (Array.isArray(history) ? history : []).filter((m) => m?.role !== 'model');
  // When the current message is audio it is already the last user entry; skip it.
  for (let i = users.length - 1 - (voiceIn ? 1 : 0); i >= 0; i--) {
    if (/^\s*\[voice note\]/i.test(String(users[i].text || ''))) n++;
    else break;
  }
  return n;
}

/**
 * Final choice. An explicit ask always wins. Otherwise the model's choice stands, except that
 * nobody sends voice note after voice note forever: after two in a row (three if the user
 * keeps sending voice notes too) the next reply is text.
 */
export function chooseMedium({ proposed, preference, recent = [], userStreak = 0 }) {
  if (preference) return preference;
  if (proposed !== 'voice') return 'text';
  let run = 0;
  for (let i = recent.length - 1; i >= 0 && recent[i] === 'voice'; i--) run++;
  const cap = userStreak >= 2 ? 3 : 2;
  return run >= cap ? 'text' : 'voice';
}
