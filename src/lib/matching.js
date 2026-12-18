// Whether a house companion likes the user back, and when they answer.
// Pure functions (randomness is passed in) so the rules are testable.

const BASE = { pursued: 0.45, slow: 0.35, talk: 0.5 };
const FLOOR = 0.2;
const CEIL = 0.85;
/** After this many "no"s in a row, the next like gets a boost so nobody is left with nothing. */
export const MISS_STREAK_BOOST = 4;
/** A companion who didn't like you back won't be asked again for this long. */
export const DECLINE_COOLDOWN_MS = 3 * 864e5;

const words = (s) => String(s || '').toLowerCase().match(/[a-zÀ-ɏ]{4,}/g) || [];

/**
 * Everyday words people type ("cooking", "music", "fitness") mapped to the specific things
 * companions are into (ragù, synths, marathon training), so normal interests find real matches.
 */
const RELATED = {
  cook: 'cooking cooked recipes kitchen ragù brisket jollof ramen sourdough brioche dumpling pierogi hotpot tapas wontons ribollita sardines mole bakery dinners tteokbokki waakye queijo sfogliatelle food',
  food: 'cooking recipes ragù brisket jollof ramen dumpling pierogi hotpot tapas wontons street food soul food tteokbokki waakye bakery diner',
  chef: 'cooking recipes ragù brisket dinners kitchen',
  bak: 'bakery brioche sourdough sfogliatelle',
  music: 'synths techno afrobeats vinyl records guitars jazz karaoke opera playlists reggaeton fado salsa bossa debussy dvořák highlife cumbia synthwave choir fiddle pianos beats crate drum rock mics music',
  sing: 'karaoke choir opera singing',
  danc: 'salsa compás palmas flamenco reggaeton cumbia',
  hik: 'hikes hiking trail mountain foraging camp desert lakeside',
  nature: 'foraging birding mountain hikes desert tide lakeside beekeeping gardens turtles coral',
  outdoor: 'hikes trail camp foraging birding sailing fishing skiing',
  camp: 'camp van foraging trail',
  fitness: 'marathon running pilates bouldering jiu-jitsu plunges basketball rugby skiing',
  sport: 'basketball football rugby cricket surfing skiing marathon soccer bouldering jiu-jitsu',
  workout: 'marathon running pilates bouldering',
  gym: 'pilates bouldering jiu-jitsu marathon',
  run: 'running marathon trail',
  travel: 'flights postcards getting lost van markets cabins street',
  adventure: 'getting lost van flights freediving bouldering',
  game: 'games gacha starcraft zelda consoles board dungeons chess poker mahjong backgammon wingspan level',
  gaming: 'games gacha starcraft zelda consoles dungeons cozy level',
  read: 'novels bookshops libraries poems poetry rumi pessoa baudelaire octavia book bookbinding',
  book: 'novels bookshops libraries poems pessoa baudelaire octavia book bookbinding',
  literature: 'novels poems poetry rumi pessoa baudelaire',
  writ: 'handwritten letters pens calligraphy handwriting typography poems',
  draw: 'pixel painting screen calligraphy tattoos',
  paint: 'painting pixel screen printing',
  craft: 'stoneware indigo dyeing bookbinding woodworking scrapbooking screen printing leather perfume',
  anime: 'ghibli gacha capsule pixel',
  movie: 'film films romcoms horror ghibli camcorders dramas noir',
  cinema: 'film films romcoms horror ghibli noir',
  yoga: 'pilates plunges',
  wellness: 'pilates plunges sleep',
  meditat: 'temple gardens',
  science: 'crispr chemistry octopus cores astrophotography research coral engines',
  tech: 'rust keyboards consoles payment engines side projects',
  coding: 'rust keyboards side projects level design',
  animal: 'dog cat turtles octopus birding sheepdog beekeeping',
  pet: 'dog cat',
  dogs: 'dog sheepdog',
  cats: 'cat',
  ocean: 'surfing swims freediving snorkelling tide coral sailing turtles sea',
  beach: 'surfing swims freediving snorkelling tide coral sea',
  swim: 'swims freediving snorkelling plunges',
  drink: 'wine mezcal aperitivo port beers pub lounges espresso',
  cocktail: 'mezcal aperitivo lounges',
  party: 'techno karaoke lounges pub late sets',
  car: 'racers vespa rover drives engines',
  motor: 'racers vespa',
  fashion: 'prada street style lookbook thrifted sneakers perfume tattoos',
  style: 'prada street lookbook thrifted',
  comedy: 'stand-up puns jokes memes',
  funny: 'stand-up puns jokes memes',
  history: 'oral history tram brutalist radios empire roman rome egypt alexandria dynasty revolution conquered legions steppe senate pharaoh',
  histor: 'history empire roman rome egypt dynasty revolution legions steppe senate pharaoh',
  politic: 'politics diplomacy senate government leadership',
  leader: 'leadership strategy government',
  military: 'military strategy legions armies',
  ancient: 'ancient egypt roman rome alexandria homer iliad pharaoh',
  shakespeare: 'theatre sonnets poetry plays',
  business: 'founder pitch decks product strategy payment side projects',
  startup: 'founder pitch decks product strategy side projects',
  photo: 'photography film astrophotography darkroom shoots camcorders',
  coffee: 'espresso pour-over brew roasting cupping coffee',
  space: 'astrophotography star dark-sky expanse',
  astronomy: 'astrophotography star dark-sky',
  design: 'typography brutalist mid-century tiles furniture woodworking architecture',
  architect: 'brutalist buildings cabins lane houses tiles',
  tea: 'chai matcha rooibos teahouse',
  poetry: 'poems poetry rumi pessoa baudelaire fairuz',
  philosophy: 'moral philosophy debates stoicism ethics questions republic academy',
  philosoph: 'philosophy stoicism ethics questions republic academy',
  stoic: 'stoicism control freedom self-discipline',
  faith: 'parables gospel church churches scripture repentance forgiveness prophets eden',
  relig: 'parables gospel church churches scripture repentance forgiveness prophets eden',
  bible: 'parables gospel church churches scripture eden genesis prophets',
  church: 'church churches parables apostle',
  christ: 'parables church churches forgiveness galilee',
  spiritual: 'parables forgiveness repentance wilderness soul',
  gospel: 'parables galilee church',
  pray: 'parables forgiveness repentance',
  chill: 'slow mornings rainy lo-fi cozy',
  cycl: 'bicycles longboarding skateboarding',
  theat: 'opera stand-up open mics theatre plays globe',
  festiv: 'techno sets markets afrobeats',
  sunset: 'golden hour blue desert sunsets',
};
const RELATED_KEYS = Object.keys(RELATED);

/** A user's interest plus the related words it should also match. */
function expand(interest) {
  const own = words(interest);
  const extra = own.flatMap((w) => RELATED_KEYS.filter((k) => w.startsWith(k) || (k.length >= 4 && k.startsWith(w))).flatMap((k) => words(RELATED[k])));
  return [...new Set([...own, ...extra])];
}

/** The user's interests that overlap with the companion's interests, bio or daily life. */
export function sharedInterests(agent, userInterests = []) {
  const theirs = [...new Set(words([...(agent.persona?.interests || []), agent.bio, agent.persona?.life].join(' ')))];
  const hit = (w) => theirs.some((t) => t === w || t.startsWith(w) || (t.length >= 5 && w.startsWith(t)));
  return userInterests.filter((i) => expand(i).some(hit));
}

const STOP = new Set(['about', 'really', 'things', 'thing', 'people', 'person', 'love', 'like', 'just', 'with', 'from', 'that', 'this', 'have', 'into', 'your', 'when', 'what', 'they', 'them', 'there', 'their', 'would', 'could', 'should', 'being', 'some', 'much', 'very', 'also', 'good', 'great', 'night', 'work', 'life', 'time', 'here']);

/** Interests the user shares with this companion: their listed interests plus topics in their "about" line. */
export function commonGround(agent, { interests = [], about = '' } = {}) {
  const listed = sharedInterests(agent, interests);
  const aboutTopics = (String(about).toLowerCase().match(/[a-z\u00c0-\u024f]{5,}/g) || []).filter((w) => !STOP.has(w));
  const fromAbout = sharedInterests(agent, aboutTopics).filter((w) => !listed.some((l) => l.toLowerCase().includes(w)));
  return [...listed, ...fromAbout.slice(0, 2)];
}

/**
 * Chance (0–1) that the companion likes the user back. Matches are built on common interests:
 * with nothing in common it's 0 (only a super like gets through). Each shared interest adds more.
 */
export function matchChance(agent, { pace = 'pursued', interests = [], about = '', missStreak = 0 } = {}) {
  const shared = commonGround(agent, { interests, about }).length;
  if (!shared) return 0;
  const t = agent.persona?.traits || {};
  let chance = (BASE[pace] ?? BASE.pursued) - 0.1 + 0.15 * Math.min(3, shared);
  chance += 0.04 * (t.warmth || 0) - 0.03 * Math.max(0, t.directness || 0);
  if (missStreak >= MISS_STREAK_BOOST) chance += 0.2;
  return Math.max(FLOOR, Math.min(CEIL, chance));
}

/**
 * The companion's answer to a right swipe: { yes, delayMs }.
 * A "yes" is sometimes instant, usually a little later; a "no" is never announced.
 */
export function decideLike(agent, opts = {}, rand = Math.random) {
  const yes = rand() < matchChance(agent, opts);
  const shy = (agent.persona?.traits?.confidence || 0) < 0;
  const slow = opts.pace === 'slow';
  if (yes && rand() < (shy ? 0.15 : 0.3)) return { yes, delayMs: 0 };
  const [lo, hi] = yes ? (slow ? [10, 90] : [2, 45]) : [20, 120];
  return { yes, delayMs: Math.round((lo + rand() * (hi - lo)) * 60_000) };
}
