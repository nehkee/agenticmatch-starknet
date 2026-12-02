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
