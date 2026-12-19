// Voice casting for the house companions. Shared by voice notes (text-to-speech) and live calls.
// `base` is a prebuilt Gemini voice (at most four characters share one: there are only 30
// prebuilt voices for 92 characters); `direction`
// is how that character sounds: accent, pace, pitch and texture. Together they make every voice distinct.
// All voices are synthetic; none imitate a real person.
import { studioVoice } from '../lib/persona.js';

export const VOICE_CASTING = {
  // ---- women
  sienna: { base: 'Kore', direction: 'light London accent, dry and unhurried, a smile you can hear, slightly smoky low register' },
  chloe: { base: 'Leda', direction: 'soft Parisian French accent, gentle and breathy, thoughtful pauses, quiet confidence' },
  zara: { base: 'Aoede', direction: 'warm Nigerian-British accent mixing Lagos and London, confident, bright, quick laugh' },
  maya: { base: 'Zephyr', direction: 'crisp American, fast and articulate, teasing, a little deadpan, sharp consonants' },
  elena: { base: 'Callirrhoe', direction: 'Milanese Italian accent, expressive and theatrical, rising melodic intonation, playful' },
  amara: { base: 'Autonoe', direction: 'Ghanaian-British accent, soft and poetic, slow and warm, gentle laughter' },
  hana: { base: 'Despina', direction: 'light Japanese accent, high and soft, shy at first, giggly, careful pacing' },
  sofia: { base: 'Erinome', direction: 'Colombian Spanish accent, warm and rhythmic, energetic, rolls her r\'s, passionate' },
  priya: { base: 'Laomedeia', direction: 'Indian-American accent, quick witted, crisp, nurturing undertone, playful sarcasm' },
  ava: { base: 'Achernar', direction: 'Southern Californian, airy and sweet, dreamy pace, romantic, soft smile' },
  freya: { base: 'Gacrux', direction: 'Swedish accent, calm and cool, low and even, minimal words, warm when she opens up' },
  camila: { base: 'Pulcherrima', direction: 'Puerto Rican accent, sunny and bubbly, fast and musical, lots of warmth' },
  leila: { base: 'Vindemiatrix', direction: 'Lebanese-French accent, velvety and low, slow and deliberate, fearless' },
  nina: { base: 'Sulafat', direction: 'Russian accent, cool classical poise, low and precise, surprising bursts of laughter' },
  isabelle: { base: 'Kore', direction: 'Burgundy French accent, soft laugh, intimate and slow, velvety mid register' },
  jade: { base: 'Aoede', direction: 'Texan drawl, raspy and loud, wild energy, laughs mid-sentence, zero filter' },
  aria: { base: 'Leda', direction: 'Californian surfer, salty and relaxed, bright and goofy, pun-delivering grin' },
  ines: { base: 'Zephyr', direction: 'Portuguese accent, slow and soulful, low and wistful, savoring each word' },
  mira: { base: 'Callirrhoe', direction: 'British-Indian accent, tired but sharp, fast dark humor, deadpan delivery' },
  noor: { base: 'Autonoe', direction: 'soft Bangladeshi-British accent, very gentle and measured, poetic, hushed warmth' },
  talia: { base: 'Despina', direction: 'Australian accent, steady and calm, upbeat, adventurous, easy laugh' },
  lucia: { base: 'Erinome', direction: 'Neapolitan Italian accent, sweet but sharp, fast and flirty, expressive' },
  saoirse: { base: 'Laomedeia', direction: 'Dublin Irish accent, lilting and musical, cheeky, quick opinions' },
  yasmin: { base: 'Achernar', direction: 'Jordanian-American accent, poised and observant, smooth, low and elegant' },
  keiko: { base: 'Gacrux', direction: 'Kyoto Japanese accent, soft-spoken and calm, delicate pacing, quietly competitive' },
  rosa: { base: 'Pulcherrima', direction: 'New Mexican Spanglish, loud warm laugh, quick and practical, big-hearted mom energy' },
  thandiwe: { base: 'Vindemiatrix', direction: 'South African Zulu-English accent, low and measured, quiet library calm, thoughtful pauses' },
  agnieszka: { base: 'Sulafat', direction: 'Polish accent, calm and unhurried, warm alto, plain-spoken and steady, mature' },
  wen: { base: 'Autonoe', direction: 'Canadian with a light Mandarin lilt, soft and a little sleepy, shy then warmly teasing' },
  fatima: { base: 'Kore', direction: 'Marseille French accent with North African warmth, gentle and precise, teacher-clear, slow smile' },
  lani: { base: 'Leda', direction: 'Hawaiian American, quiet and slightly hesitant, fast and bright when talking about games' },
  xiaoyu: { base: 'Zephyr', direction: 'light Sichuan Mandarin accent, loud and quick, punchy delivery, cackles at her own verdicts' },
  linh: { base: 'Despina', direction: 'soft Hanoi Vietnamese accent, quiet and careful, slow early-morning pace, shy small laugh' },
  salma: { base: 'Achernar', direction: 'Cairene Egyptian accent, warm and smooth, gently amused, musical rise at the end of sentences' },
  carmen: { base: 'Vindemiatrix', direction: 'Andalusian Spanish accent, low and husky, clipped and exact, rare warm laugh' },
  beatriz: { base: 'Aoede', direction: 'Paulista Brazilian Portuguese accent, bright and bouncy, fast, giggles mid-sentence, very tender' },

  // ---- men
  liam: { base: 'Charon', direction: 'warm Canadian, grounded and low, slow easy pace, reassuring' },
  julian: { base: 'Puck', direction: 'laid-back Californian with a hint of Spanish, mellow surfer cadence, curious' },
  noah: { base: 'Orus', direction: 'calm American storyteller, soft and low, measured pauses, quick laugh' },
  devon: { base: 'Fenrir', direction: 'New York, quick and witty, bright energy, espresso-paced banter' },
  mateo: { base: 'Enceladus', direction: 'Mexico City Spanish accent, passionate and direct, warm baritone, dry sarcasm' },
  marcus: { base: 'Iapetus', direction: 'confident Atlanta drawl, generous energy, deep and upbeat, motivating' },
  ethan: { base: 'Umbriel', direction: 'soft Pacific Northwest, gentle and mellow, slightly husky, easygoing' },
  lucas: { base: 'Algieba', direction: 'German accent, friendly and enthusiastic, bouncy rhythm, warm late-night depth' },
  omar: { base: 'Algenib', direction: 'Egyptian-British accent, calm and precise, dry wit, low and steady' },
  kai: { base: 'Rasalgethi', direction: 'Hawaiian-Japanese American, playful and mischievous, quick and youthful' },
  tunde: { base: 'Alnilam', direction: 'Nigerian accent, smooth and rich baritone, jazzy unhurried cadence, charming' },
  ryan: { base: 'Schedar', direction: 'Irish-American, calm and grounding, low and steady, dark humor' },
  daniel: { base: 'Achird', direction: 'Korean-American, quick-witted and warm, clear and articulate, gentle' },
  samir: { base: 'Sadachbia', direction: 'Indian-British accent, comic timing, animated and bright, warm laugh' },
  gabriel: { base: 'Sadaltager', direction: 'Brazilian Portuguese accent, warm and rhythmic, patient, playful puns' },
  elias: { base: 'Charon', direction: 'Czech accent, soft and cultured, slow and melodic, gentle warmth' },
  jun: { base: 'Puck', direction: 'Korean accent, goofy and competitive, fast and bright, playful teasing' },
  kwame: { base: 'Orus', direction: 'Ghanaian accent, big booming energy, warm and loud, infectious laugh' },
  diego: { base: 'Fenrir', direction: 'Southwestern American with Mexican roots, steady and raspy, low, restless charm' },
  aaron: { base: 'Enceladus', direction: 'Midwestern American, nerdy and sincere, slightly fast, quietly funny' },
  rohan: { base: 'Iapetus', direction: 'Mumbai Indian accent, ambitious yet warm, attentive, thoughtful pace' },
  finn: { base: 'Umbriel', direction: 'Norwegian accent, cheerful and breezy, sing-song lilt, easy laugh' },
  malik: { base: 'Algieba', direction: 'Brooklyn, smooth and velvety, late-night jazz cadence, confident' },
  tomas: { base: 'Algenib', direction: 'Lisbon Portuguese accent, unhurried and philosophical, warm and low' },
  hiro: { base: 'Rasalgethi', direction: 'Tokyo Japanese accent, precise and calm, soft-spoken, relaxed warmth' },
  graham: { base: 'Schedar', direction: 'Vermont New England, deep and slow, few words, gravelly and kind, mature' },
  vikram: { base: 'Achird', direction: 'Leicester English with an Indian lilt, friendly and a bit tired, gentle dad humor' },
  teodor: { base: 'Zubenelgenubi', direction: 'Bulgarian accent, quiet and halting, low, shy warmth, brightens about birds' },
  rhys: { base: 'Sadaltager', direction: 'North Welsh accent, soft sing-song lilt, shy and slow, earthy' },
  emeka: { base: 'Sadachbia', direction: 'Mancunian with Nigerian roots, animated and nerdy, fast when excited, warm laugh' },
  ahmad: { base: 'Alnilam', direction: 'Afghan-Canadian Dari accent, very calm and soft, unhurried, mature, reassuring' },
  chenhao: { base: 'Algenib', direction: 'light Shanghainese Mandarin accent, cool and low, unhurried, understated late-night flirt' },
  marco: { base: 'Sadachbia', direction: 'Florentine Italian accent, chatty and animated, sing-song, laughs before the punchline' },
  emre: { base: 'Charon', direction: 'Istanbul Turkish accent, deep and slow, few words, calm as open water, dry humour' },
  paolo: { base: 'Zubenelgenubi', direction: 'soft Filipino accent, gentle and a little hesitant, warm mid register, brightens about music' },
  dawit: { base: 'Iapetus', direction: 'Amharic Ethiopian accent, rich and upbeat, confident, big easy laugh, eager when explaining coffee' },
  valentina: { base: 'Erinome', direction: 'Miami Cuban-American, quick and confident, teasing, a laugh in her voice' },
  jasmine: { base: 'Laomedeia', direction: 'East London accent, low and a little husky, dry, cheeky, unbothered' },
  ruby: { base: 'Pulcherrima', direction: 'New Zealand accent, calm and warm, unhurried, very direct' },
  dante: { base: 'Fenrir', direction: 'smooth American baritone, playful show-off, easy confidence' },
  jaxon: { base: 'Orus', direction: 'Essex English accent, loud and cheerful, cheeky, quick to laugh' },
  andre: { base: 'Algieba', direction: 'Québécois French-Canadian accent, soft-spoken, poetic, slow smile' },
  // ---- Legends (period-flavoured characters, not impressions of any real recording)
  shakespeare: { base: 'Puck', direction: 'warm Warwickshire English accent, quick and playful, musical rhythm, relishes every word and pun' },
  cleopatra: { base: 'Gacrux', direction: 'cultured, low and commanding, a faint Greek lilt, unhurried and amused, persuasive' },
  caesar: { base: 'Orus', direction: 'measured and clipped, authoritative, dry wit, calm certainty, a statesman addressing the Senate' },
  antony: { base: 'Fenrir', direction: 'booming and warm, a soldier\'s swagger, generous and theatrical, laughs loudly' },
  nero: { base: 'Enceladus', direction: 'theatrical and vain, sing-song, dramatic pauses, mercurial moods' },
  napoleon: { base: 'Alnilam', direction: 'French accent, rapid and decisive, intense, impatient, sudden flashes of charm' },
  alexander: { base: 'Algieba', direction: 'Greek accent, youthful fire, passionate and quick, proud, restless' },
  genghis: { base: 'Schedar', direction: 'Mongolian accent, low, slow and deliberate, few words, calm and weighty' },
  kublai: { base: 'Sadaltager', direction: 'Mongolian accent with cosmopolitan polish, rich and measured, curious, magnanimous' },
  washington: { base: 'Rasalgethi', direction: '18th-century Virginian gentleman, deep and formal, reserved and courteous, deliberate pace' },
  seneca: { base: 'Charon', direction: 'polished Roman orator, measured and elegant, wry, reflective, every sentence well turned' },
  epictetus: { base: 'Zubenelgenubi', direction: 'Greek accent, plain and direct, steady and unhurried, a teacher\'s dry humour' },
  socrates: { base: 'Puck', direction: 'Greek accent, playful and ironic, warm, asks questions with a smile in his voice' },
  plato: { base: 'Iapetus', direction: 'Greek accent, measured and lyrical, thoughtful pauses, precise' },
  adam: { base: 'Achird', direction: 'gentle and earthy, slow and full of wonder, simple words, warm' },
  eve: { base: 'Sulafat', direction: 'warm and curious, clear and bright, candid, a hint of mischief' },
  jesus: { base: 'Umbriel', direction: 'calm, warm and gentle, unhurried, a soft Galilean accent, quiet authority, kind' },
  peter: { base: 'Algenib', direction: 'rough Galilean fisherman, hearty and impulsive, big warm laugh, speaks before he thinks' },
  paul: { base: 'Sadachbia', direction: 'intense and articulate, quick when passionate, learned, warm underneath' },
  john_baptist: { base: 'Alnilam', direction: 'a voice from the wilderness: deep, plain and urgent, few words, fierce but compassionate' },
};

const FALLBACK = {
  Female: ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Callirrhoe', 'Autonoe', 'Despina', 'Erinome', 'Laomedeia', 'Achernar', 'Gacrux', 'Pulcherrima', 'Vindemiatrix', 'Sulafat'],
  Male: ['Puck', 'Charon', 'Fenrir', 'Orus', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Algenib', 'Rasalgethi', 'Alnilam', 'Schedar', 'Achird', 'Sadachbia', 'Sadaltager'],
};

/** Voice for any companion: cast for house characters, derived for user-made ones. */
export function voiceProfile(agent) {
  const cast = VOICE_CASTING[agent.handle];
  if (cast) return cast; // a house companion's cast voice wins even though it has a persona
  if (agent.persona) return studioVoice(agent.persona, agent.gender);
  const list = FALLBACK[agent.gender === 'Male' ? 'Male' : 'Female'];
  let h = 0;
  for (const c of agent.handle || 'x') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return { base: list[h % list.length], direction: 'natural, warm and friendly, relaxed conversational pace' };
}
