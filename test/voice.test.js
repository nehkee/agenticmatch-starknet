import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseMedium, recentReplyMedia, userVoiceStreak, voicePreference } from '../server/medium.js';
import { cleanSpeech, floatToPcm, speechBounds } from '../server/audio.js';
import { buildCompanionPrompt, sanitizeContext } from '../server/prompts.js';
import { HOUSE_AGENTS } from '../src/data/agents.js';

test('voice: explicit asks in several languages', () => {
  assert.equal(voicePreference('send me a voice note pls'), 'voice');
  assert.equal(voicePreference('i wanna hear your voice'), 'voice');
  assert.equal(voicePreference('mandami un vocale'), 'voice');
  assert.equal(voicePreference('发个语音给我'), 'voice');
  assert.equal(voicePreference("can you just text, i'm in a meeting"), 'text');
  assert.equal(voicePreference('stop sending voice notes'), 'text');
  assert.equal(voicePreference('how was your day?'), null);
});

test('voice: companions do not get stuck sending voice notes', () => {
  const h = [
    { role: 'user', text: 'hey' },
    { role: 'model', text: 'hii' },
    { role: 'user', text: '[voice note] how are you' },
    { role: 'model', text: '[voice note] good thanks' },
    { role: 'model', text: '[voice note] you?' },
    { role: 'user', text: '[voice note] great' },
    { role: 'model', text: '[voice note] love that' },
    { role: 'user', text: 'tell me about your day' },
  ];
  const recent = recentReplyMedia(h);
  assert.deepEqual(recent, ['text', 'voice', 'voice']);
  assert.equal(userVoiceStreak(h, false), 0);
  assert.equal(chooseMedium({ proposed: 'voice', recent, userStreak: 0 }), 'text');
  assert.equal(chooseMedium({ proposed: 'voice', recent: ['text', 'voice'], userStreak: 0 }), 'voice');
  // If the user keeps sending voice notes, one more voice reply is fine.
  assert.equal(chooseMedium({ proposed: 'voice', recent: ['voice', 'voice'], userStreak: 2 }), 'voice');
  // An explicit ask always wins.
  assert.equal(chooseMedium({ proposed: 'text', preference: 'voice', recent: ['voice', 'voice', 'voice'] }), 'voice');
  assert.equal(chooseMedium({ proposed: 'voice', preference: 'text' }), 'text');
});

test('voice: prompt asks for intuitive switching, longer detailed notes and the user language', () => {
  const ctx = sanitizeContext({ locale: 'it-IT', memories: [] });
  const p = buildCompanionPrompt(HOUSE_AGENTS[0], ctx, 0, { recentMedia: ['voice', 'voice'], preference: null });
  assert.match(p, /Most replies are text/);
  assert.match(p, /50–90 words/);
  assert.match(p, /recent replies, oldest first: voice, voice/);
  assert.match(p, /Their phone is set to it-IT/);
  assert.match(p, /Mandarin → Mandarin/);
  assert.equal(sanitizeContext({ locale: 'x"; drop' }).locale, null);
});

test('audio: trims the noise burst at the end and fades out smoothly', () => {
  const rate = 24000;
  const x = new Float32Array(rate * 3);
  // 1.5 s of "speech" (a 220 Hz tone), 0.5 s silence, then a 0.2 s burst of white noise.
  for (let i = 0; i < rate * 1.5; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / rate);
  let seed = 1;
  for (let i = rate * 2; i < rate * 2.2; i++) x[i] = ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.6;
  const [s, e] = speechBounds(x, rate);
  assert.ok(s === 0);
  assert.ok(e < rate * 1.9, `end ${e / rate}s should be before the noise burst`);
  const { wav, seconds } = cleanSpeech(floatToPcm(x), rate);
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.ok(seconds <= 2);
  // The last sample is silent (faded out), no click.
  assert.ok(Math.abs(wav.readInt16LE(wav.length - 2)) < 50);
});

test('slang: at most one Gen-Z word per reply, none repeated from recent replies', async () => {
  const { limitSlang } = await import('../api/chat.js');
  assert.deepEqual(limitSlang(['ngl that was fun', 'fr i loved it', 'lowkey want to go again']), ['ngl that was fun', 'i loved it', 'want to go again']);
  // "ngl" was used recently, so it goes; the first fresh one stays.
  assert.deepEqual(limitSlang(['ngl ur funny fr'], 'haha ngl same'), ['ur funny fr']);
  assert.deepEqual(limitSlang(['that’s so cool, fr.']), ['that’s so cool, fr.']);
  assert.deepEqual(limitSlang(['wait for real?', 'frank is my cousin']), ['wait for real?', 'frank is my cousin']);
});
