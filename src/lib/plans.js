// Subscription plans. Prices can be overridden on the server with PRICE_BUDDY_USD /
// PRICE_COMPANION_USD; the client always shows what /api/billing returns.

export const PLAN_DAYS = 30;

export const PLANS = {
  free: { id: 'free', name: 'Free', usd: 0, imagesPerDay: 0, unlimitedText: false },
  buddy: { id: 'buddy', name: 'Buddy', usd: 3.99, imagesPerDay: 1, unlimitedText: true, fairUseDaily: 150 },
  companion: { id: 'companion', name: 'Companion', usd: 6.99, imagesPerDay: 4, unlimitedText: true, fairUseDaily: 300 },
};

/**
 * "Unlimited" texting has a generous fair-use ceiling of companion replies per UTC day (several
 * of your messages sent in a row get one reply). Past it, a reply costs FAIR_USE_MESSAGE_CREDITS.
 * Messages that sound like distress are never blocked by it.
 */
export const FAIR_USE_MESSAGE_CREDITS = 1;

/** "Buddy (1/day) and Companion (4/day)", for messages about photos. */
export const photoAllowanceText = (plans = PLANS) =>
  `Buddy (${plans.buddy.imagesPerDay}/day) and Companion (${plans.companion.imagesPerDay}/day)`;

export const PAID_PLAN_IDS = ['buddy', 'companion'];

/** Free users get this many swipes (likes and passes together) a day; subscribers swipe without limit. */
export const FREE_SWIPES_PER_DAY = 20;

/** Free users get this many companion messages per UTC day (override: FREE_DAILY_MESSAGES). */
export const DEFAULT_FREE_DAILY_MESSAGES = 20;

/**
 * True when the user's message explicitly asks for a picture/clip. Images are only ever
 * generated in response to such a request, so they never burn quota unprompted.
 */
export const IMAGE_REQUEST_RE =
  /\b(photo|pic|pics|picture|selfie|snap|snapshot|image|clip|video)s?\b|\bshow me (you|yourself|what|where|your)\b|\bwhat do you look like\b/i;

// ---------------------------------------------------------------- credits
// Credits pay for heavier activity (voice calls, extra photos). Each purchase expires
// CREDIT_DAYS after it was bought; the oldest credits are always spent first.

export const CREDIT_DAYS = 60;

export const CREDIT_PACKS = {
  // Sold from the super-like button, not the credits list: 3 super likes for $1.
  superlikes_3: { id: 'superlikes_3', name: '3 super likes', usd: 1, credits: 99, superLikes: 3 },
  credits_500: { id: 'credits_500', name: 'Starter', usd: 4.99, credits: 500 },
  credits_1100: { id: 'credits_1100', name: 'Plus', usd: 9.99, credits: 1100 },
  credits_2400: { id: 'credits_2400', name: 'Max', usd: 19.99, credits: 2400 },
};

/** Voice calls cost this many credits per minute (≈ $0.08–0.10 a minute to the user). */
export const CALL_CREDITS_PER_MIN = 10;
/** Calls are reserved in blocks of at most this many minutes (keeps AI context, and cost, bounded). */
export const CALL_BLOCK_MINUTES = 3;
/**
 * A super like: an instant match with a companion (shared interests or not) and they text first.
 * Subscribers get SUPER_LIKES_FREE_PER_DAY free each day; otherwise it costs credits (3 for $1).
 */
export const SUPER_LIKE_CREDITS = 33;
export const SUPER_LIKES_FREE_PER_DAY = 5;
/** An extra photo beyond the plan's daily allowance. */
export const PHOTO_CREDITS = 10;
/** Bonus credits granted with each subscription payment. */
export const PLAN_BONUS_CREDITS = { buddy: 100, companion: 300 };

/**
 * Messages that suggest the person is going through something hard. We never put a paywall
 * or an upsell in front of these.
 */
export const DISTRESS_RE =
  /\b(?:suicid\w*|kill myself|end it all|self[- ]harm\w*|want to die|hopeless\w*|depress\w*|panic attacks?|grief|griev\w*|passed away|funeral|lost my (?:mom|mum|dad|father|mother|wife|husband|son|daughter|brother|sister|friend|job)|can'?t cope|crying|so alone|nobody cares|abused?)\b/i;

// ---------------------------------------------------------------- tips & companion creation

/** Tips are paid in USD-priced crypto from a wallet. Tiers unlocked per companion (see the tips migration). */
export const TIP_MIN_USD = 1;
export const TIP_MAX_USD = 200;
export const TIP_PRESETS = [3, 8, 15, 25];
/** Tip of at least `usd` unlocks chat tier `tier` (1 flirty, 2 dirty, 3 after-hours) with that companion. */
/**
 * The highest chemistry tier any chat can reach. Buddy & Me is safe for work: 0 = PG, 1 = Flirt.
 * The DIRTY and AFTER-HOURS tiers were retired in Dec 2026 (Growth Pilot, phase 1).
 */
export const MAX_CHAT_TIER = 1;

export const TIP_TIERS = [
  { usd: 3, tier: 1, label: 'Flirty' },
];
export const tipTier = (usd) => TIP_TIERS.reduce((t, x) => (usd >= x.usd ? x.tier : t), 0);
/** Tips can't be paid in these (STRK is offered for subscriptions and credits only; Bitcoin can't be wallet-approved here). */
export const TIP_EXCLUDED = { assets: ['STRK'], chains: ['bitcoin'] };

/** Creating a companion in the Studio costs this many credits (≈ $2.50–3.00). */
export const DEPLOY_CREDITS = 300;
export const MAX_COMPANIONS = 5;
