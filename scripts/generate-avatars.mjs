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

writeFileSync(
  path.join(outDir, 'LICENSE.md'),
  `# Avatar credits\n\nThe SVG avatars in this folder are generated with [DiceBear](https://www.dicebear.com) using the\n"Personas" style by [Draftbit](https://draftbit.com), licensed under\n[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Regenerate with \`npm run avatars\`.\n`,
);
console.log(`Wrote ${HOUSE_AGENTS.length} agent avatars and ${presets.length} presets to ${outDir}`);
