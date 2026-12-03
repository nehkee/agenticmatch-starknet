// Subscription plans. Prices can be overridden on the server with PRICE_BUDDY_USD /
// PRICE_COMPANION_USD; the client always shows what /api/billing returns.

export const PLAN_DAYS = 30;

export const PLANS = {
  free: { id: 'free', name: 'Free', usd: 0, imagesPerDay: 0, unlimitedText: false },
  buddy: { id: 'buddy', name: 'Buddy', usd: 4.99, imagesPerDay: 2, unlimitedText: true },
  companion: { id: 'companion', name: 'Companion', usd: 8.99, imagesPerDay: 10, unlimitedText: true },
};

export const PAID_PLAN_IDS = ['buddy', 'companion'];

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
  credits_500: { id: 'credits_500', name: 'Starter', usd: 4.99, credits: 500 },
  credits_1100: { id: 'credits_1100', name: 'Plus', usd: 9.99, credits: 1100 },
  credits_2400: { id: 'credits_2400', name: 'Max', usd: 19.99, credits: 2400 },
};

/** Voice calls cost this many credits per minute (≈ $0.08–0.10 a minute to the user). */
export const CALL_CREDITS_PER_MIN = 10;
/** Calls are reserved in blocks of at most this many minutes (keeps AI context, and cost, bounded). */
export const CALL_BLOCK_MINUTES = 10;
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
