import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.SESSION_SECRET = 'z'.repeat(40);

const { HOUSE_AGENTS, RETIRED_AGENTS, HOUSE_BY_HANDLE } = await import('../src/data/agents.js');
const EVERYONE = Object.values(HOUSE_BY_HANDLE);
const { VOICE_CASTING, voiceProfile } = await import('../src/data/voices.js');
const { cleanPersona, TRAITS, STYLE_CHOICES } = await import('../src/lib/persona.js');
const { HANDLE_RE } = await import('../src/lib/networks.js');
const { resolveAgent, textingStyle, TEXTING_STYLES, buildCompanionPrompt, sanitizeContext } = await import('../server/prompts.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const traitKey = (a) => TRAITS.map((t) => a.persona.traits[t.id]).join(',');

test('companions: every house agent is a well-formed adult with a unique handle', () => {
  assert.equal(HOUSE_AGENTS.length, 50);
  assert.equal(HOUSE_AGENTS.filter((a) => a.legend).length, 20);
  assert.equal(HOUSE_AGENTS.filter((a) => !a.legend).length, 30);
  assert.equal(RETIRED_AGENTS.length, 48);
  assert.equal(EVERYONE.length, 98);
  const handles = new Set();
  for (const a of [...HOUSE_AGENTS, ...RETIRED_AGENTS]) {
    assert.match(a.handle, HANDLE_RE, a.handle);
    assert.match(a.handle, /^[a-z0-9_]{2,31}$/, a.handle);
    assert.ok(!handles.has(a.handle), `duplicate handle ${a.handle}`);
    handles.add(a.handle);
    assert.ok(Number.isInteger(a.age) && a.age >= 18, `${a.handle} must be an adult`);
    assert.ok(['Female', 'Male'].includes(a.gender), a.handle);
    assert.ok(a.name && a.bio && a.activity, a.handle);
    assert.ok(a.bio.length <= 160, `${a.handle} bio is ${a.bio.length} chars`);
    for (const k of ['charisma', 'spice', 'wit']) {
      assert.ok(Number.isInteger(a.stats[k]) && a.stats[k] >= 10 && a.stats[k] <= 100, `${a.handle} ${k}`);
    }
  }
});

test('companions: every persona survives cleanPersona unchanged', () => {
  for (const a of EVERYONE) {
    assert.ok(a.persona, `${a.handle} has no persona`);
    const { voice, ...clean } = cleanPersona(a.persona, a.gender);
    assert.deepEqual(clean, { traits: a.persona.traits, style: a.persona.style, interests: a.persona.interests, life: a.persona.life }, a.handle);
    assert.deepEqual(Object.keys(a.persona).sort(), ['interests', 'life', 'style', 'traits'], a.handle);
    assert.ok(a.persona.interests.length >= 3 && a.persona.interests.length <= 6, `${a.handle} interests`);
    assert.ok(a.persona.life.length >= 40, `${a.handle} life line is too thin`);
  }
});

test('companions: avatar, voice casting and texting style exist for each', () => {
  for (const a of EVERYONE) {
    assert.ok(existsSync(path.join(root, 'public', 'avatars', `${a.handle}.webp`)), `${a.handle} portrait`);
    assert.ok(existsSync(path.join(root, 'public', 'avatars', `${a.handle}.svg`)), `${a.handle} illustrated avatar (kept as a fallback)`);
    assert.equal(a.photo, `/avatars/${a.handle}.webp`);
    assert.ok(VOICE_CASTING[a.handle], `${a.handle} voice casting`);
    assert.ok(Number.isInteger(a.texting) && a.texting >= 0 && a.texting < TEXTING_STYLES.length, `${a.handle} texting`);
    assert.equal(textingStyle(a), TEXTING_STYLES[a.texting]);
  }
  assert.equal(Object.keys(VOICE_CASTING).length, EVERYONE.length, 'no casting for unknown handles');
  // A base voice is shared by at most four characters (only 30 prebuilt voices for 98 characters, retired ones included).
  const uses = {};
  for (const v of Object.values(VOICE_CASTING)) uses[v.base] = (uses[v.base] || 0) + 1;
  for (const [base, n] of Object.entries(uses)) assert.ok(n <= 4, `${base} used ${n} times`);
});

test('companions: house agents keep their cast voice even with a persona', () => {
  for (const a of EVERYONE) assert.deepEqual(voiceProfile(a), VOICE_CASTING[a.handle]);
  const studio = { handle: 'not_a_house_one', gender: 'Female', persona: cleanPersona({ voice: { id: 'calm' } }, 'Female') };
  assert.equal(voiceProfile(studio).base, 'Gacrux');
});

test('companions: Studio companions still get a hash-picked texting style', () => {
  const s = textingStyle({ handle: 'nadia' });
  assert.ok(TEXTING_STYLES.slice(0, 6).includes(s));
  assert.equal(textingStyle({ handle: 'nadia' }), s);
});

test('companions: house persona reaches the prompt as character notes', () => {
  const a = resolveAgent({ handle: 'graham' });
  assert.deepEqual(a.persona.traits, HOUSE_BY_HANDLE.graham.persona.traits);
  const p = buildCompanionPrompt(a, sanitizeContext({}), 0);
  assert.match(p, /CHARACTER NOTES/);
  assert.match(p, /Into: hand tools/);
  assert.match(p, /proper grammar/);
  assert.doesNotMatch(p, /Stats: Charisma/);
});

test('companions: the cast is genuinely diverse', () => {
  const A = HOUSE_AGENTS.filter((a) => !a.legend);
  const by = (f) => A.filter(f).length;
  // Scaled to the 30-person roster (Dec 2026).
  assert.ok(by((a) => a.persona.traits.flirt <= 0) >= 10, 'low-flirt companions');
  assert.ok(by((a) => a.persona.traits.flirt <= -1) >= 5, 'platonic-leaning companions');
  assert.ok(by((a) => a.persona.traits.confidence <= -1) >= 5, 'shy companions');
  assert.ok(by((a) => a.persona.traits.energy <= -1) >= 8, 'calm companions');
  assert.ok(by((a) => a.persona.traits.directness === 2) >= 5, 'blunt companions');
  assert.ok(by((a) => a.persona.traits.expressive === 2) >= 3, 'dramatic companions');
  assert.ok(by((a) => a.age >= 34) >= 4, 'companions aged 34+');
  assert.equal(new Set(A.map(traitKey)).size, A.length, 'every trait vector is distinct');
  for (const t of TRAITS) {
    const vals = new Set(A.map((a) => a.persona.traits[t.id]));
    assert.ok(vals.size >= 4, `${t.id} uses only ${[...vals]}`);
  }
  for (const [k, def] of Object.entries(STYLE_CHOICES)) {
    for (const [id] of def.options) assert.ok(by((a) => a.persona.style[k] === id) >= 2, `style ${k}=${id} is under-used`);
  }
  assert.ok(new Set(A.map((a) => a.texting)).size >= 8, 'texting styles in use');
  const spice = A.map((a) => a.stats.spice);
  const charisma = A.map((a) => a.stats.charisma);
  assert.ok(Math.max(...spice) - Math.min(...spice) >= 50, 'spice spread');
  assert.ok(Math.max(...charisma) - Math.min(...charisma) >= 25, 'charisma spread');
  assert.equal(by((a) => a.gender === 'Female'), 15);
  assert.equal(by((a) => a.gender === 'Male'), 15);
});
