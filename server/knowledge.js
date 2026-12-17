/**
 * Keeps companions up to date with the world, for free:
 * - world headlines from Wikipedia's daily "In the news" feed (cached for a few hours);
 * - quick facts about people, places and things the user mentions (Wikipedia summaries, cached).
 * Everything is best-effort with short timeouts: if a lookup is slow or fails, the chat just
 * carries on with the model's own knowledge.
 *
 * Optional: with a billing-enabled Gemini key, set GEMINI_GROUNDING=1 to answer news questions
 * with live Google Search grounding instead (see searchNews).
 */
import { generateGrounded } from './gemini.js';

// Wikimedia asks API clients to identify themselves with a contact URL.
const UA = 'BuddyAndMe/1.0 (https://buddyandme.vercel.app; companion app)';
const HEADLINE_TTL = 3 * 3600_000;
const FACT_TTL = 24 * 3600_000;

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const stripHtml = (h) => clip(String(h ?? '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' '), 400);

async function getJson(url, ms, fetchImpl = fetch) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetchImpl(url, { headers: { 'User-Agent': UA, 'Api-User-Agent': UA, Accept: 'application/json' }, signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

// ------------------------------------------------------------------ headlines

let headlineCache = { at: 0, items: [] };

/** Today's top world stories (Wikipedia "In the news"), as short plain-text lines. */
export async function worldHeadlines({ fetchImpl = fetch, now = Date.now() } = {}) {
  if (headlineCache.items.length && now - headlineCache.at < HEADLINE_TTL) return headlineCache.items;
  for (const back of [0, 1]) {
    const d = new Date(now - back * 86400_000);
    const path = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}`;
    const data = await getJson(`https://api.wikimedia.org/feed/v1/wikipedia/en/featured/${path}`, 1800, fetchImpl);
    const items = (Array.isArray(data?.news) ? data.news : []).map((n) => stripHtml(n.story)).filter(Boolean).slice(0, 6);
    if (items.length) {
      headlineCache = { at: now, items };
      return items;
    }
  }
  return headlineCache.items; // stale is better than nothing
}

// ------------------------------------------------------------------ facts

const COMMON = new Set(
  'I Im Ive Id Ill Ok Okay Yes No Hey Hi Hello Lol Omg Wait What Who Why When Where How Do Did Does Is Are Was Were Can Could Would Should Will The A An And But So Or If My You Your Me We Our They Their He She It This That Have Has Had Not Just Really Well Oh Ah Haha Hmm Good Morning Night Thanks Thank Please Sorry Love Babe Dear Sure Nah Yeah Yep Monday Tuesday Wednesday Thursday Friday Saturday Sunday Today Tomorrow Tonight'.split(' '),
);

/** The people, places or things in a message worth looking up (at most two). */
export function lookupTargets(text) {
  const t = String(text || '').slice(-400); // the newest messages matter most
  const out = [];
  const add = (s) => {
    s = clip(s.replace(/^(the|a|an)\s+/i, '').replace(/['’]s$/i, '').replace(/[?!.,:;"]+$/g, ''), 60);
    if (s.length < 3 || s.split(' ').length > 5) return;
    if (!out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
  };
  // "do you know Bola Tinubu", "who is tinubu", "heard about the Super Eagles", "news on Lagos"
  const ask = /\b(?:who(?:'s|\s+is|\s+was|\s+are)|do\s+(?:you|u)\s+know(?:\s+about)?|(?:you|u)\s+know|(?:have\s+(?:you|u)\s+)?heard\s+(?:of|about)|what\s+about|what(?:'s|\s+is)\s+(?:up\s+with|going\s+on\s+(?:with|in))|news\s+(?:on|about|from)|thoughts\s+on|opinion\s+(?:on|of)|read\s+up\s+on)\s+([^?.!,\n]{2,50})/gi;
  for (const m of t.matchAll(ask)) {
    const phrase = m[1].split(/\s+(?:and|or|but|because|cos|lol|haha|right|though)\b/i)[0];
    if (!/^(me|you|u|him|her|them|it|that|this|what|how|where|when|why|who|if|whether|anything|everything|something|someone|i|my|your)\b/i.test(phrase.trim())) add(phrase);
  }
  // Capitalised names: "Bola Tinubu", "Burna Boy", "Real Madrid"
  for (const m of t.matchAll(/\b([A-Z][\p{L}'’-]+(?:\s+[A-Z][\p{L}'’-]+){0,3})/gu)) {
    const words = m[1].split(/\s+/).filter((w) => !COMMON.has(w.replace(/['’]/g, '')));
    // A lone capital at the start of a sentence is usually just grammar ("Went to Lagos").
    const sentenceStart = /(^|[.!?]\s*)$/.test(t.slice(0, m.index));
    if (words.length > 1 || (words.length === 1 && !(sentenceStart && m[1].split(/\s+/).length === 1))) add(words.join(' '));
  }
  return out.slice(0, 2);
}

const factCache = new Map(); // query -> { at, fact }

/** A one-paragraph Wikipedia summary for the best match to `query`, or null. */
export async function lookupFact(query, { fetchImpl = fetch, now = Date.now() } = {}) {
  const key = query.toLowerCase();
  const hit = factCache.get(key);
  if (hit && now - hit.at < FACT_TTL) return hit.fact;
  const search = await getJson(
    `https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=1&srprop=&format=json&origin=*&srsearch=${encodeURIComponent(query)}`,
    1500,
    fetchImpl,
  );
  const title = search?.query?.search?.[0]?.title;
  let fact = null;
  if (title) {
    const sum = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`, 1500, fetchImpl);
    const extract = clip(sum?.extract, 420);
    if (extract && sum?.type !== 'disambiguation') fact = `${title}: ${extract}`;
  }
  factCache.set(key, { at: now, fact });
  if (factCache.size > 500) factCache.delete(factCache.keys().next().value);
  return fact;
}

/** Words that mean the user wants something current, where live search helps most. */
export const NEWSY_RE = /\b(news|latest|today|yesterday|this week|recently|right now|currently|happening|happened|update|score|won|win|lost|election|president|price|trending|viral)\b/i;

/** Live Google Search grounding (needs a billing-enabled key and GEMINI_GROUNDING=1). */
async function searchNews(text) {
  if (process.env.GEMINI_GROUNDING !== '1') return null;
  try {
    const out = await generateGrounded(
      `Today is ${new Date().toDateString()}. In at most 4 short factual bullet points, give the current, up-to-date facts someone would need to chat about this message. No links, no preamble.\n\nMessage: ${clip(text, 400)}`,
    );
    return clip(out, 900) || null;
  } catch {
    return null;
  }
}

/**
 * Everything the companion should know about the world for this message. Never throws, and
 * gives up after ~2.5 s so a slow lookup can't hold up a reply.
 */
export async function worldContext(userText, { fetchImpl = fetch } = {}) {
  const work = (async () => {
    const targets = lookupTargets(userText);
    const [headlines, facts, live] = await Promise.all([
      worldHeadlines({ fetchImpl }).catch(() => []),
      Promise.all(targets.map((q) => lookupFact(q, { fetchImpl }).catch(() => null))),
      (targets.length || NEWSY_RE.test(userText || '')) ? searchNews(userText) : null,
    ]);
    return { headlines, facts: facts.filter(Boolean), live };
  })();
  const timeout = new Promise((r) => setTimeout(() => r({ headlines: headlineCache.items, facts: [], live: null }), 2500));
  return Promise.race([work, timeout]);
}

/** Test helper: forget cached headlines and facts. */
export function _resetKnowledgeCache() {
  headlineCache = { at: 0, items: [] };
  factCache.clear();
}
