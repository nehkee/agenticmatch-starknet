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

function avatar(seed, gender) {
  return createAvatar(personas, { seed, ...common, ...byGender[gender] }).toString();
}

for (const a of HOUSE_AGENTS) {
  writeFileSync(path.join(outDir, `${a.handle}.svg`), avatar(a.name, a.gender));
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
