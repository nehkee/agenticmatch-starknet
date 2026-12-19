#!/usr/bin/env node
// Generates the illustrated avatars in public/avatars/ (committed to the repo).
// Art: "Personas" by Draftbit (CC BY 4.0) via DiceBear — see public/avatars/LICENSE.md.
// Options are restricted to adult-looking variants (no pacifier, pigtails, wrinkles, etc.).
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAvatar } from '@dicebear/core';
import { personas } from '@dicebear/collection';
import { HOUSE_AGENTS } from '../src/data/agents.js';

const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/avatars');
mkdirSync(outDir, { recursive: true });

const common = {
  eyes: ['open', 'wink', 'happy', 'glasses'],
  mouth: ['smile', 'bigSmile', 'smirk', 'lips'],
  nose: ['mediumRound', 'smallRound'],
  body: ['squared', 'rounded', 'small', 'checkered'],
  hairColor: ['362c47', '6c4545', 'e15c66', 'e16381', 'f27d65', 'f29c65'],
  backgroundType: ['gradientLinear'],
  backgroundColor: ['ffd5dc', 'c0aede', 'b6e3f4', 'ffdfbf', 'd1d4f9'],
};
const byGender = {
  Female: {
    hair: ['long', 'bobCut', 'curly', 'curlyBun', 'bobBangs', 'straightBun', 'extraLong', 'bunUndercut', 'sideShave'],
    facialHairProbability: 0,
  },
  Male: {
    hair: ['shortCombover', 'curlyHighTop', 'buzzcut', 'fade', 'shortComboverChops', 'curly', 'mohawk', 'beanie'],
    facialHair: ['beardMustache', 'goatee', 'shadow', 'soulPatch', 'pyramid'],
    facialHairProbability: 40,
  },
};

// Fixed skin and hair colours for companions added later, so the look fits the character.
// Companions without an entry keep their seed-picked colours (their files must not change).
const LOOKS = {
  valentina: { skinColor: ['d78774'], hairColor: ['362c47'] },
  jasmine: { skinColor: ['92594b'], hairColor: ['362c47'] },
  ruby: { skinColor: ['e7a391'], hairColor: ['6c4545'] },
  dante: { skinColor: ['623d36'], hairColor: ['362c47'] },
  jaxon: { skinColor: ['e7a391'], hairColor: ['6c4545'] },
  andre: { skinColor: ['e5a07e'], hairColor: ['362c47'] },
  xiaoyu: { skinColor: ['e7a391'], hairColor: ['362c47'] },
  linh: { skinColor: ['e5a07e'], hairColor: ['362c47'] },
  salma: { skinColor: ['d78774'], hairColor: ['362c47'] },
  carmen: { skinColor: ['e5a07e'], hairColor: ['6c4545'] },
  beatriz: { skinColor: ['b16a5b'], hairColor: ['362c47'] },
  chenhao: { skinColor: ['e7a391'], hairColor: ['362c47'] },
  marco: { skinColor: ['e5a07e'], hairColor: ['6c4545'] },
  emre: { skinColor: ['d78774'], hairColor: ['362c47'] },
  paolo: { skinColor: ['b16a5b'], hairColor: ['362c47'] },
  dawit: { skinColor: ['623d36'], hairColor: ['362c47'] },
  // Earlier companions whose name-seeded skin tone didn't fit their background (skin only).
  zara: { skinColor: ['92594b'] },
  amara: { skinColor: ['623d36'] },
  kwame: { skinColor: ['623d36'] },
  malik: { skinColor: ['92594b'] },
  thandiwe: { skinColor: ['623d36'] },
  emeka: { skinColor: ['92594b'] },
  vikram: { skinColor: ['b16a5b'] },
  priya: { skinColor: ['b16a5b'] },
  mira: { skinColor: ['b16a5b'] },
  ahmad: { skinColor: ['d78774'] },
  keiko: { skinColor: ['e7a391'] },
  // Legends: period-appropriate hair (no beanies or mohawks on emperors).
  shakespeare: { skinColor: ['eeb4a4'], hair: ['shortCombover'], hairColor: ['6c4545'], facialHair: ['goatee'], facialHairProbability: 100 },
  cleopatra: { skinColor: ['d78774'], hair: ['straightBun'], hairColor: ['362c47'] },
  caesar: { skinColor: ['e5a07e'], hair: ['buzzcut'], hairColor: ['6c4545'], facialHairProbability: 0 },
  antony: { skinColor: ['e5a07e'], hair: ['curly'], hairColor: ['362c47'], facialHair: ['beardMustache'], facialHairProbability: 100 },
  nero: { skinColor: ['eeb4a4'], hair: ['curly'], hairColor: ['f27d65'], facialHair: ['shadow'], facialHairProbability: 100 },
  napoleon: { skinColor: ['eeb4a4'], hair: ['shortCombover'], hairColor: ['362c47'], facialHairProbability: 0 },
  alexander: { skinColor: ['e5a07e'], hair: ['curly'], hairColor: ['6c4545'], facialHairProbability: 0 },
  genghis: { skinColor: ['d78774'], hair: ['buzzcut'], hairColor: ['362c47'], facialHair: ['pyramid'], facialHairProbability: 100 },
  kublai: { skinColor: ['d78774'], hair: ['shortCombover'], hairColor: ['362c47'], facialHair: ['goatee'], facialHairProbability: 100 },
  washington: { skinColor: ['eeb4a4'], hair: ['shortCombover'], hairColor: ['6c4545'], facialHairProbability: 0 },
  seneca: { skinColor: ['e5a07e'], hair: ['buzzcut'], hairColor: ['6c4545'], facialHairProbability: 0 },
  epictetus: { skinColor: ['e5a07e'], hair: ['shortComboverChops'], hairColor: ['6c4545'], facialHair: ['beardMustache'], facialHairProbability: 100 },
  socrates: { skinColor: ['e5a07e'], hair: ['buzzcut'], hairColor: ['6c4545'], facialHair: ['beardMustache'], facialHairProbability: 100 },
  plato: { skinColor: ['e5a07e'], hair: ['shortCombover'], hairColor: ['6c4545'], facialHair: ['beardMustache'], facialHairProbability: 100 },
  adam: { skinColor: ['d78774'], hair: ['curly'], hairColor: ['362c47'], facialHair: ['shadow'], facialHairProbability: 100 },
  eve: { skinColor: ['d78774'], hair: ['long'], hairColor: ['362c47'] },
  jesus: { skinColor: ['d78774'], hair: ['shortComboverChops'], hairColor: ['362c47'], facialHair: ['beardMustache'], facialHairProbability: 100 },
  peter: { skinColor: ['d78774'], hair: ['curly'], hairColor: ['6c4545'], facialHair: ['beardMustache'], facialHairProbability: 100 },
  paul: { skinColor: ['d78774'], hair: ['buzzcut'], hairColor: ['362c47'], facialHair: ['beardMustache'], facialHairProbability: 100 },
  john_baptist: { skinColor: ['d78774'], hair: ['curly'], hairColor: ['362c47'], facialHair: ['beardMustache'], facialHairProbability: 100 },
};

function avatar(seed, gender, looks = {}) {
  return createAvatar(personas, { seed, ...common, ...byGender[gender], ...looks }).toString();
}

for (const a of HOUSE_AGENTS) {
  writeFileSync(path.join(outDir, `${a.handle}.svg`), avatar(a.name, a.gender, LOOKS[a.handle]));
}

// Presets offered in the Studio.
const presets = [
  ['Nadia', 'Female'], ['Iris', 'Female'], ['Mei', 'Female'], ['Ola', 'Female'],
  ['Arjun', 'Male'], ['Felix', 'Male'], ['Kofi', 'Male'], ['Bruno', 'Male'],
];
presets.forEach(([seed, gender], i) => {
  writeFileSync(path.join(outDir, `preset-${i + 1}.svg`), avatar(seed, gender));
});

// public/avatars/LICENSE.md (avatar and portrait credits) is maintained by hand.
console.log(`Wrote ${HOUSE_AGENTS.length} agent avatars and ${presets.length} presets to ${outDir}`);
