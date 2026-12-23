# Buddy & Me

**Matches that actually text back.** A mobile-first web app where people swipe, text, voice-note and call with AI companions who are glad to hear from them. Users can sign in with Google or a wallet (or stay a guest), subscribe in crypto across five networks, and keep their chats encrypted on their devices and synced across them (synced copies are end-to-end encrypted; we never store conversations in readable form). Payments and wallet sign-in run on Starknet infrastructure behind the scenes; the app itself doesn't brand any network.

**Live:** https://buddyandme.vercel.app (the old agenticmatch-starknet.vercel.app address forwards here)

> Formerly "AgenticMatch", then briefly "Companion" (the repository and internal storage keys keep that name so existing users' data and keys keep working).
>
> The full history of the project, from the original single-file prototype to today, is in [CHANGELOG.md](CHANGELOG.md).

---

## Contents

1. [What it does](#what-it-does)
2. [How it works](#how-it-works)
3. [Project structure](#project-structure)
4. [Running it locally](#running-it-locally)
5. [Configuration (environment variables)](#configuration-environment-variables)
6. [Deploying](#deploying)
7. [Subscriptions and payments](#subscriptions-and-payments)
8. [Sign-in](#sign-in)
9. [How the companions behave](#how-the-companions-behave)
10. [Data and privacy](#data-and-privacy)
11. [Testing](#testing)
12. [Known limits](#known-limits)
13. [Deploying on Cloudflare](#deploying-on-cloudflare)
14. [Roadmap: introductions to real people](#roadmap-introductions-to-real-people)
15. [Credits and licenses](#credits-and-licenses)

---

## What it does

| Area | What users get |
| --- | --- |
| **Your profile** | On first visit you say who you'd like to see, a line about yourself, your interests and what would feel good right now: **💘 someone who's into me**, **🌙 slow and respectful** or **☕ just someone to talk to**. Companions use it (and the pace you picked) in how they approach you. Kept on the device; editable under Account → Your profile. |
| **Pool** | Swipe through 30 house companions (15 women, 15 men) plus 20 **Legends**. The companions are aged 22–47, from Lagos, London, Paris, Seville, Durban, Tokyo, Vancouver, Mumbai, Lisbon, Quezon City, Accra, Vermont, Leicester, Dublin, Seoul and more: introverts and extroverts, nerds and night owls, a nurse, a librarian, a carpenter, a single dad, slow-burn types and calm confidants. Each card shows their interests, what they're looking for, love language and daily life. The other 48 companions from earlier versions are retired from discovery: they never appear in the deck or in Likes you again, but chats people already have with them keep working. |
| **Spaces** | A switcher at the top of the swipe screen: **💘 Companions** (the 30 AI companions, 18+, friendly to flirty), **🏛️ Legends** (the 20 historical figures, PG, one Super Like to talk) and **People ✓** (verified real creators and hosts, coming soon, with a link to the creator waitlist). Each space has its own deck. The 🔎 button opens **Browse** for the current space: **Trending** (most-talked-to in the last 7 days, from anonymous per-character reply counts), **New** (latest arrivals), **Categories** (Philosophers, Rulers & generals, Scripture, Writers; Calm & deep, Funny, Gamers, Creative, Active, Foodies, Bookish, Travellers), **Following** (tap ☆ on anyone; kept on the device) and **Search** (name, city, era or interest). Tapping someone brings up their card. |
| **Profile links** | Every character has a public link, e.g. `buddyandme.vercel.app/@socrates`, with a link-preview card (portrait, name, bio) for WhatsApp, X and other apps; it opens the app on that character's card. Share it from 🔗 in Browse. Add `?ref=code` to track an influencer: visits are counted, and when that person signs in their account is attributed to the code once. |
| **Founder stats** | A private page at `/stats.html`, opened with the `STATS_KEY` from Vercel's environment variables: active users today / 7 / 30 days, new users, next-day return (D1), paying subscribers against the goal of 100, revenue, referral codes (visits, sign-ins, paid), trending characters, open reports and waitlists. Aggregates only, never chats. |
| **Safe for work** | Chats go from friendly (PG) up to **Flirty, never explicit**: `MAX_CHAT_TIER = 1`, enforced in the server prompt builders, in `chatTier()` and in the database (`am_unlocked` returns at most 1). The six adult-entertainment characters added in Dec 2026 were retired the same month (Growth Pilot, phase 1); old chats with them still open and still follow the no-selling rule. |
| **Matching** | Swiping right is a **like, not a match**, and you only match with companions who **share your interests** (from your interests list, or topics in what you wrote about yourself). Everyday interests count: "cooking" finds the companion who slow-cooks ragù, "music" finds synths, vinyl and jazz. Your profile has tap-to-pick interests and tells you live how many companions share them. No common ground means no match, ever; the card shows "✨ You both like …" when there is. With common ground, each companion decides from how much you share and their personality; roughly a third to two thirds of likes come back, most answers arrive minutes later, and a "no" is never announced. A few companions with shared interests **like you first** ("💘 Liked you": 2 a day if you want to be pursued, otherwise 1). After a few misses in a row the odds go up. If you haven't added interests yet, swiping right asks you to. After a match **the companion sends the first message**. Companions you make in Studio always match. |
| **Deck order** | A **new random order on every visit**. Within each space women and men take turns (starting with either), so **Everyone** really shows everyone from the first swipe. The 🔀 shuffle button does the same (`mixDeck` in `src/data/spaces.js`). |
| **Free swipes** | The free plan gets **20 swipes a day** (likes and passes; super likes don't count). You get a heads-up at 3 and 1 left; after that the plans sheet opens and swiping resumes the next day. Subscribers swipe without limit. The count is kept on the device, so it's a nudge, not a hard wall. |
| **Super likes ⭐** | Tap the ⭐ (or **swipe the card up**) to skip the wait: the companion matches and texts you straight away, shared interests or not. **Subscribers get 5 free a day**; after that, or on the free plan, **3 super likes cost $1** (sold as 99 credits, 33 per super like, through the usual checkout). |
| **Legends** | AI portrayals of twenty famous figures, for conversation only. **Historical:** William Shakespeare, Cleopatra, Julius Caesar, Mark Antony, Nero, Napoleon Bonaparte, Alexander the Great, Genghis Khan, Kublai Khan, George Washington, and the philosophers Socrates, Plato, Seneca and Epictetus. **From scripture:** Adam, Eve, Jesus of Nazareth, Simon Peter, Paul the Apostle and John the Baptist. Each knows their own story, works and legacy, speaks in their own voice and manner, and is curious about the modern world. Historical figures say so when historians disagree and are honest about the dark parts of their history. Scripture figures follow stricter rules: they quote scripture accurately with references and never invent it; they never claim divine authority, forgive sins or say what God wants for someone; they respect every faith and none and never preach or try to convert; and on modern questions the texts don't address, they say believers differ instead of inventing teaching. **Talking to a Legend takes a Super Like.** A right swipe on a Legend doesn't match; the card asks you to super like instead. One Super Like unlocks that Legend for good (subscribers can use one of their 5 free daily super likes; otherwise it's 3 for $1). The server enforces it on chats and calls (`legend_unlocks` in Supabase); a locked chat gets a 402 with `code: "legend_locked"` and the app offers the unlock. Legends never appear in Likes you. Every Legend is always PG on the server: no flirting or romance whatever was paid, no tips, and they decline flirting kindly and clearly. They say they're an AI portrayal if you sincerely ask. Their cards read "AI legend" with their era, and they match people who list history, philosophy, faith, the Bible, politics, theatre and similar interests. |
| **Faces** | Every one of the 98 characters (50 in discovery, 48 retired) has their own photo-real portrait that matches their profile (age, background, job and a setting from their day). They're AI-generated fictional adults, labelled "AI companion" on every card; the Legends' portraits are AI-generated impressions in period dress (not copies of any painting or icon), labelled "AI legend". If a photo can't load, their illustrated avatar shows instead. |
| **Discover** | A three-card deck with real swipe physics: the card tilts with your grip, **LIKE / NOPE / SUPER LIKE** stamps and colour washes follow your finger, a quick flick counts, and the dock buttons light up as you cross the line (with a short vibration on phones). Tap the right or left of a card to flip through three pages: the intro with "✨ You both like …", a **"A day in my life"** prompt with what they're doing right now, and their interests (the ones you share glow) with what they're looking for. An **"in common"** ring shows how much you share. Rewind brings the last card back. Keyboard: ← → ↑ and space. |
| **The match moment** | A full-screen "It's a Match!" (or "It's mutual!" / "Super Like!") with both of you sliding together, a beating heart, confetti and hearts, and "{name} is typing…". Matches that arrive later slide down as a banner you can tap. |
| **Meet someone real** | An opt-in list (Account → 💞 Meet someone real) for future introductions to compatible real people. It stores only that you joined and broad preferences, never chats. |
| **Chats** | One-to-one texting with a companion. Short, human-style messages, memory of what you've shared, a bond level, "stories", and an encrypted on-device history. The list shows the latest conversations first, marks the ones waiting on you **"Your turn"**, and the Chats tab shows how many. |
| **Voice calls** | Tap the green phone in a chat for a live call. You talk naturally and can interrupt each other. Paid in credits: 10 a minute, only for the minutes used. |
| **Credits** | Packs of 500 / 1,100 (+10%) / 2,400 (+20%) credits ($4.99 / $9.99 / $19.99) for calls, extra photos and replies past the fair-use limit. Each purchase lasts 60 days. When you run out of photos or replies, the credits screen opens (never during a hard conversation). |
| **Voice notes** | Hold the mic to record (up to 60 s). The companion listens to the audio, shows a transcript, and replies by voice (one stable voice per character) or by text. Companions **switch between text and voice notes the way people do**: mostly text, a voice note when it fits (telling you about their day, comforting you, goodnight), never stuck in one mode (at most two voice notes in a row, three if you keep sending them), and always honouring "send me a voice note" or "just text me". Voice notes run from a quick 5-second reaction to 20–35 seconds of real detail when you ask "tell me about your day". |
| **Any language** | Write or speak to a companion in Italian, Mandarin, Spanish, Yoruba or anything else and they reply in that language, by text, voice note or on a call, as the same person. New matches open in the language your phone is set to. |
| **Reactions** | Long-press or right-click a message for ❤️ 😂 😮 😢 🔥 👍, Reply and Copy. Double-tap to ❤️, swipe right to reply. Companions sometimes react to your messages too. |
| **Photos** | Companions send an illustrated "photo" only when you ask for one. Each photo counts toward your plan's daily allowance (Buddy 1, Companion 4); extra ones are 10 credits. Made with Gemini's Lite image model (about half the cost), falling back to the full model if the key can't use it. |
| **Tips** | A 🎁 button in every chat. Pick an amount ($3 / $8 / $15 / $25 or custom, $1–$200) and approve the payment in your wallet. $3 or more unlocks Flirty chats with that companion; larger amounts are a bigger thank-you (there is nothing past Flirty). Card payments come later. |
| **Texting first** | Companions can send a follow-up later ("how did the exam go??"), delivered as a push notification. At most 3 a day, never 23:00–08:00, encrypted so the server can't read it. Off until the user allows it. |
| **Sync** | Signed-in users can turn on sync to keep chats, memories and companions on all their devices, end-to-end encrypted with a recovery code (or, for EVM wallets, a wallet signature). |
| **Studio** | Create up to 5 of your own companions for **300 credits each** (about $3; signed-in users; designing is free). A **six-step builder** (Photo, Basics, Personality, Vibe, Texting, Voice & go live) with story-style progress bars, Back/Next in a sticky footer and a **live profile card** that looks like a deck card and updates as you type. Extras: 🎲 Surprise me avatars, one-tap vibes (Sweet, Playful, Mysterious, Bold, Chill) for the dials, tap-to-add interest chips, a handle filled in from the name, and voice tiles with a short description. A guided personality description with an ✨ Improve-with-AI rewrite, 9 temperament dials, texting style, relationship, love language, interests, daily life and a choice of 6 voices plus an optional accent. |
| **Subscriptions** | Free, Buddy ($3.99) or Companion ($6.99) per 30 days, paid in STRK, ETH, USDC, USDT, SOL or BTC. The subscription checkout is the only place STRK appears. Subscribers get a **gold ★ subscriber badge** on their plan button. It is not a verification mark: the blue ✓ is reserved for creators who prove their identity. |
| **Creators (coming soon)** | A waitlist for the creator program: deploy an AI version of yourself with your own face and voice, let fans chat with it any time, and **founding creators keep 100% of their tips for their first 90 days, then 90%** (only payment-network fees on top). Creators who prove their identity get the blue ✓ Verified check so nobody can impersonate them. Open it from the Studio tab ("Creators: deploy yourself") or the account menu ("🎙️ Become a creator"). Joining needs sign-in, a stage name, an optional social handle, a broad audience band and a tick confirming you're 18+ and the face and voice are your own. **Not live yet:** joining doesn't verify anyone or create anything, and today's Studio companions are still private and tips still go to the platform. |

**Every companion is a distinct person.** Each house companion has a hand-written personality (9 temperament dials, texting habits, message length, emoji use, relationship style, love language, interests and daily life) that the server turns into how they talk, so a shy librarian and a blunt chef text completely differently.

**Every companion has their own voice.** Each one has a cast base voice plus a fixed accent and manner (e.g. "warm Nigerian-British accent, confident, quick laugh"), used for both voice notes and calls (`src/data/voices.js`).

The app is **18+ only**. An age gate is shown on first visit ("friendship and romantic conversation", chats stay non-explicit), and every character is a fictional adult AI. The gate and the account menu link to the [Terms](public/terms.html), [Privacy Policy](public/privacy.html) (it discloses that messages are processed by Google Gemini) and [Community Guidelines](public/guidelines.html). Every chat has a **⚑ Report** link under the companion's name, and the Guidelines page has a takedown and privacy-request form; both are stored in Supabase `reports` (via `/api/intro`, `list: 'report'`), never with chat content. These pages are drafts pending legal review.

Growth plan, phases and deadlines: see **[GROWTH_PILOT.md](GROWTH_PILOT.md)**.

---

## How it works

```
Browser (Vite + Tailwind)                      Vercel serverless functions (api/ + server/)
┌──────────────────────────────┐   HTTPS   ┌──────────────────────────────────────────────┐
│ src/main.js   app & chat UI  │ ────────▶ │ /api/chat     prompts, style, tiers → Gemini   │
│ src/billing.js  checkout,tips│           │ /api/image    illustrated images → Gemini      │
│ src/keys.js   E2EE keys      │           │ /api/session  sign-in: Starknet, EVM, Google   │
│ src/sync.js   encrypted sync │           │ /api/billing  quotes, tips, credits, verify    │
│ src/nudges.js text-me-first  │           │ /api/sync     encrypted blobs only             │
│ public/sw.js  notifications  │           │ /api/push     web push + encrypted follow-ups  │
└──────┬─────────────┬─────────┘           └───────┬──────────────┬──────────────┬─────────┘
       │             │ wallet signs                │              │              │
       ▼             ▼                             ▼              ▼              ▼
 Tier contract       Payments go straight     Google Gemini   Supabase        Public chain RPCs
 (older tips)        to your addresses on     (text, voice,   (billing, unlocks, (Starknet, Ethereum,
                     5 networks                images)        ciphertext only)  Base, Solana, BTC)
```

Key ideas:

- **The Gemini key never reaches the browser.** All AI calls go through `/api/*`. Prompts are built on the server, so users can't rewrite the rules.
- **Paid things are enforced server-side.**
  - The chat tier is the higher of what the user unlocked with tips (Supabase `unlocks`, written only when a verified tip payment is claimed) and the older on-chain tier from the contract. The client's claimed tier is never used. Whatever the source, it is capped at Flirt (`MAX_CHAT_TIER`).
  - Creating a companion spends credits on the server before the companion is saved.
  - Subscriptions and daily photo/message limits live in Supabase and are checked on every request.
- **Payments are verified on-chain.**
  - The server quotes the USD price in the chosen coin and holds it for 30 minutes.
  - It then checks the payer's transaction on that network: right amount, from that address, to your address, after the quote was issued.
  - Each transaction can only be used once.

---

## Project structure

```
index.html                  Page layout (markup only; all logic is in src/)
src/
  main.js                   App: pool, chats, stories, memory, studio, sign-in, reactions, privacy & sync UI
  billing.js                Upgrade sheet + tip sheet: plans, credits, tips, wallet-first checkout, QR fallback
  keys.js                   Chat keys (non-extractable, IndexedDB), recovery codes, wallet unlock, sealing
  sync.js                   End-to-end encrypted sync of chats, memories, profile and companions
  nudges.js                 "Text me first": schedules encrypted follow-ups, push subscription, inbox
  voice.js                  Voice-note recording, WAV conversion, encrypted audio storage (IndexedDB)
  style.css                 Tailwind v4 theme + custom animations
  data/agents.js            The 30 house companions, 20 Legends and 48 retired companions with their personalities (shared with the server)
  ui/icons.js               Inline SVG network/coin/feature icons
  lib/
    api.js                  Client for /api/*
    chain.js                Starknet: get-starknet connect, contract reads, multicalls
    payers.js               Pay from Starknet, EVM (MetaMask/Rabby/Coinbase) or Solana (Phantom/Solflare/Backpack)
    payments.js             Accepted networks/coins, token addresses, address formats
    plans.js                Plans, credits, tip amounts/tiers, companion price, photo-request detection
    persona.js              Studio personality: dials, style choices, voices (shared with the server)
    networks.js             Starknet networks, RPCs, house handles, tiers
    amounts.js              Exact STRK amount parsing/formatting
    siws.js                 "Sign in with Starknet" typed data (SNIP-12)
    replyQueue.js           Waits for you to finish a burst of messages before the companion replies
    agenticmatch.abi.json   Contract ABI used by the frontend
api/                        Vercel functions (one file per endpoint)
  chat.js  call.js  image.js  session.js  billing.js  sync.js  push.js  intro.js  discover.js  health.js
cloudflare/worker.js        Cloudflare Workers entry (same site and API; see wrangler.toml)
server/                     Shared server code
  prompts.js                Persona, safety rules, texting styles, worked examples, Legends notes; cache-friendly order
  gemini.js                 Gemini text, image and text-to-speech clients
  knowledge.js              World headlines + quick facts (Wikipedia), optional Google Search grounding
  billing.js                Accounts, plans, daily allowances
  payments.js               Quotes, prices (CoinGecko), on-chain verification for 5 networks
  db.js                     Supabase calls (secret-gated database functions)
  session.js                Signed challenges and session tokens
  evm.js                    Sign-in with Ethereum (personal_sign verification)
  google.js                 Google ID token verification
  chain.js                  Reads the Starknet contract (tiers)
  http.js                   JSON helpers, origin check, rate limits
contracts/                  Cairo smart contract (Scarb + Starknet Foundry)
  src/agentic_match.cairo   The protocol contract
  tests/                    40 snforge tests
scripts/
  deploy.mjs                Declare + deploy the contract and register the house agents
  generate-avatars.mjs      Regenerate the illustrated avatars
  portraits/                Descriptions + free generator for the companion portraits
public/
  avatars/                  98 character portraits (WebP) with illustrated fallbacks (SVG) + 8 Studio presets
  favicon.svg, icon-192.png, icon-512.png, manifest.webmanifest   App icon + "Add to Home Screen"
  sw.js                     Service worker: decrypts and shows "text me first" notifications
test/                       Node tests (server, sign-in, billing, calldata vs ABI)
vite.config.js              Build config + local /api dev server
vercel.json                 Vercel build, function and security-header settings
.env.example                Every setting, documented
```

---

## Running it locally

Requirements: Node 20+.

```sh
npm install
cp .env.example .env.local     # fill in at least GEMINI_API_KEY and SESSION_SECRET
npm run dev                    # http://localhost:5173 — the /api routes run inside the dev server
npm test                       # all Node tests
npm run build                  # production build into dist/
```

The app degrades gracefully when parts aren't configured:
- **No contract address:** everything works; only the older contract tiers are skipped.
- **No VAPID keys:** "text me first" messages still arrive when the app is opened, just without notifications.
- **No Supabase:** subscriptions show as unavailable.
- **No Gemini key:** chat shows a clear "AI not configured" message.

Contract development (Cairo):

```sh
cd contracts
scarb build
snforge test        # 40 tests
```

---

## Configuration (environment variables)

All variables are documented in [.env.example](.env.example). Set them in Vercel → Project → Settings → Environment Variables.

| Variable | Side | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | server | Google Gemini key for chat, images and voice |
| `GEMINI_GROUNDING` | server | Set to `1` (billing-enabled key only) to add live Google Search results when users ask about news or people. Off by default; Wikipedia headlines and summaries work without it. |
| `GEMINI_TEXT_MODEL` / `GEMINI_IMAGE_MODEL` / `GEMINI_TTS_MODEL` | server | Optional model overrides (defaults: `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite-image` (falls back to `gemini-3.1-flash-image`), `gemini-3.8-flash-lite-tts`) |
| `SESSION_SECRET` | server | 32+ random characters; signs sessions, quotes and account keys |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `DB_API_SECRET` | server | Subscription database |
| `STATS_KEY` | server | Password for the private `/stats.html` page (16+ characters). Without it the page is off. |
| `PAY_TO_STARKNET`, `PAY_TO_EVM`, `PAY_TO_SOLANA`, `PAY_TO_BITCOIN` | server | Your receiving addresses. A network appears at checkout only when its address is set. |
| `PRICE_BUDDY_USD`, `PRICE_COMPANION_USD` | server | Optional price overrides (default 3.99 / 6.99) |
| `FREE_DAILY_MESSAGES` | server | Free users' daily message allowance (default 20, or `unlimited`) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | server | Web push keys for "text me first" notifications (generate with `npx web-push generate-vapid-keys`; subject is a `mailto:` or https URL) |
| `CRON_SECRET` | server | Shared secret the database scheduler sends (header `x-cron-secret`) when it asks `/api/push` to deliver due follow-ups |
| `VITE_GOOGLE_CLIENT_ID` | public | Google OAuth web client ID ("Continue with Google") |
| `VITE_CONTRACT_ADDRESS_SEPOLIA` / `_MAINNET` | public | Deployed AgenticMatch contract |
| `VITE_DEFAULT_NETWORK` | public | `sepolia` or `mainnet` for read-only data before a wallet connects |
| `RPC_URL_*`, `BITCOIN_API`, `COINGECKO_API_KEY`, `ALLOWED_ORIGINS` | server | Optional endpoint overrides |

`VITE_*` values are baked in at build time, so redeploy after changing them.

---

## Deploying

**App (Vercel).** The project `agenticmatch-starknet` builds with `vite build` and serves `dist/` plus the functions in `api/`. Push to the connected branch, or redeploy from the Vercel dashboard.

**Database (Supabase).** All tables are private (row-level security on, no policies) and are only reached through `am_*` functions that check `DB_API_SECRET` (the database stores its SHA-256 hash). See [supabase/README.md](supabase/README.md) for the tables and migrations.

**"Text me first" delivery.** A `pg_cron` job in Supabase calls `POST /api/push` with `{"action":"dispatch"}` and the `x-cron-secret` header every 5 minutes, and runs `am_housekeeping()` daily to delete old data. Without it, follow-ups still arrive the next time the user opens the app.

**Contract (Starknet)** — see [contracts/README.md](contracts/README.md). In short:

```sh
cd contracts && scarb build && cd ..
STARKNET_NETWORK=sepolia DEPLOYER_ADDRESS=0x... DEPLOYER_PRIVATE_KEY=0x... node scripts/deploy.mjs
```

The script prints `VITE_CONTRACT_ADDRESS_SEPOLIA=0x...`; add it to Vercel and redeploy.

---

## Subscriptions and payments

| Plan | Price / 30 days | Texting | AI photos |
| --- | --- | --- | --- |
| Free | — | 20 messages a day (and 20 swipes a day) | none |
| Buddy | $3.99 | unlimited (fair use: 150 replies a day) | 1 a day |
| Companion | $6.99 | unlimited (fair use: 300 replies a day) | 4 a day |

- No auto-renew. Paying again adds 30 days, and upgrading keeps remaining time.
- Limits reset daily (UTC). When a free user hits the limit, an upgrade prompt appears in the chat.
- **Fair use:** "unlimited" texting has a generous daily ceiling (150 replies on Buddy, 300 on Companion; several messages sent in a row get one reply). Past it, each reply costs 1 credit and the credits screen opens. Messages that sound like distress are never blocked by it.

**Accepted coins:**

| Network | Coins |
| --- | --- |
| Starknet | STRK, ETH, USDC, USDT |
| Ethereum | ETH, USDC, USDT |
| Base | ETH, USDC |
| Solana | SOL, USDC, USDT |
| Bitcoin | BTC |

USDT on Base is deliberately excluded: Tether doesn't officially issue it there.

**Checkout is wallet-first:**
1. Pick a network and coin.
2. Tap **Pay with ‹wallet›**: Starknet wallet, MetaMask/Rabby/Coinbase, or Phantom/Solflare/Backpack.
3. Approve one transfer. The plan activates automatically once the network confirms.

**Other ways to pay:**
- **Phones without a wallet:** the user gets **Open in Phantom / MetaMask / Coinbase Wallet**, which reopens the page inside that wallet's app.
- **Pay another way** (and Bitcoin): a QR code, the exact amount and address, a 30-minute price countdown, and a box to paste the transaction ID.

Money goes straight from the user's wallet to your addresses. The app never holds funds and never asks for spending approvals.

**Tips** use the same checkout (not for Legends, whose chats have nothing to unlock). After about 30 of your messages with a companion, one quiet note mentions the tip button; it never shows during a hard conversation and never repeats. They're $1–$200 in whole cents, can't be paid in STRK or on Bitcoin (STRK stays on the subscription page only), and the claimed amount must match the quote exactly. A verified tip records the unlocked tier for that companion in Supabase (`unlocks`); it only ever goes up.

---

## Credits and voice calls

| Pack | Price | Credits | ≈ Call minutes | Price per minute |
| --- | --- | --- | --- | --- |
| Starter | $4.99 | 500 | 50 | $0.10 |
| Plus | $9.99 | 1,100 | 110 | $0.09 |
| Max | $19.99 | 2,400 | 240 | $0.08 |

- **What credits buy:**
  - Voice calls: 10 credits a minute.
  - Super likes: 33 credits each (the "3 super likes" pack is $1 for 99 credits; it's offered from the ⭐ button, not the credits list). Subscribers get 5 free a day first.
  - Extra photos beyond the plan's daily allowance: 10 credits each.
  - Replies past the daily fair-use limit: 1 credit each.
- **Creating a companion in the Studio: 300 credits** (about $2.50–$3.00 depending on the pack). It's a one-off cost with almost no running cost to us (the description is only a little extra prompt text), so it is close to pure margin while costing less than a month of either plan. Max 5 companions per user, 10 creations a day.
- **Subscription bonus:** Buddy adds 100 credits with each payment, Companion adds 300.
- **Expiry:** each purchase expires 60 days after it was bought, and the oldest credits are spent first. Topping up never shortens existing credits.
- **How calls are metered:**
  1. Starting a call reserves up to 10 minutes the user can afford.
  2. The server issues a single-use token that Google closes when those minutes end, so nobody can talk past what they paid for.
  3. Long calls roll into a new block seamlessly, with a recap so the companion keeps the thread.
  4. Hanging up charges whole minutes used (minimum 1) and refunds the rest.
- **What each call minute costs you:** roughly $0.02–0.05 in Gemini usage, against $0.08–0.10 charged.
- **Storage:** Supabase tables `credit_lots` (one row per purchase, with its own expiry), `credit_events` (the ledger) and `calls`, with secret-gated functions `am_credits`, `am_credit_spend`, `am_call_start` and `am_call_end`.

## Sign-in

| Method | What it unlocks | How it's verified |
| --- | --- | --- |
| **Continue with Google** | Chats, voice notes, subscriptions on any device | Google ID token checked against Google's keys, your client ID, issuer and expiry |
| **Wallet** (Ready, Braavos) | Everything | SNIP-12 signed message, checked by the account contract |
| **EVM wallet** (MetaMask, Rabby, Coinbase) | Everything; can also unlock synced chats on a new device | Sign-In-with-Ethereum message (`personal_sign`), verified server-side |
| **Guest** | Free chats on this device, kept for 30 days after the last visit; signing in carries the matches over | Anonymous account key kept in the browser (exportable) |

---

## How the companions behave

- **They let you finish.** After you send a message, they wait about 5–7 seconds before reading it, and every new message restarts the wait. Typing holds it a little longer, so you can send several texts in a row and get one reply to all of them. Nobody waits more than about 20 seconds.
- **They know what's going on in the world.** Each reply comes with today's date and the day's top world stories (Wikipedia's "In the news"). When you mention a person, place or thing ("do you know Bola Tinubu?"), the server looks up a short Wikipedia summary first. Companions answer like an informed adult, never play dumb, and say so honestly if something is too recent for them to know. Lookups are cached and give up after 2.5 seconds, so they never hold a reply up. With a billing-enabled Gemini key, set `GEMINI_GROUNDING=1` to add live Google Search for news questions.
- **They answer before they react.** A real answer first, at most one question per reply, specific details, no filler ("omg", "tell me everything", 😭 on repeat), and real knowledge of your country and culture without stereotypes.
- **They learn from worked examples.** Every companion shares a set of examples of weak and strong replies (news questions, good news, a bad day, "lol", flirting within the tier, "are you a bot?") plus a quick self-check before answering. The examples use placeholders, so their wording isn't copied into replies.
- **Built to be cheap to run.** The prompt is ordered from most to least stable: rules shared by every companion first, then the character, then who they're talking to, then the chat. The details that change every message (time, news, memories, voice or text) ride on your latest message instead. Gemini caches the shared prefix and bills it at a tenth of the price; in testing, about 1,900 tokens of every request (even a different companion's first message) came from the cache. Users can't fake that per-message note: the server strips the tag from anything typed in the chat.
- **They text like people.**
  - 1–4 short messages, usually under 10 words each, matching the user's length.
  - The server splits any paragraph the AI writes into separate texts.
  - The app pauses longer before longer messages, like real typing.
- **Each of the six texting personalities has its own slang:**
  - `lol / lmaooo / ngl`
  - `haha / omg / gotcha`
  - `bite me / k / wyd`
  - `okuurr / stoppp / hehe`
  - `yeah / nah / bet / tbh`
  - `lmao / bffr / u wish`
- **The style adapts to the user:**
  - **Casual** is the default.
  - **Balanced** is used for people who write in full, punctuated sentences.
  - **Classic** (proper sentences, no slang) is used when the user gives an age of 45+, or says they don't understand a word. In that case the companion explains it kindly and switches permanently, across all companions.
  - Users can also choose a style manually: 🧠 → "How companions text you".
- **Living in real time.** They know the user's local time (sleepy late at night, busy during work hours), their day moves on between chats, and replies arrive like a person's: "Delivered", then "Seen", then typing, sometimes after a short delay.
- **Healthy connection.**
  - Companions never guilt users or pressure them to stay, call or spend.
  - They're glad when users mention friends, family or plans.
  - No upgrade screen ever pops up during a sad or difficult conversation.
  - Distress messages are never blocked by the free message limit.
- **Emotional intelligence.** Companions read mood and energy, comfort and celebrate, give space when the user is tired, remember facts the user shares, and react to messages with emoji.
- **Photos only on request.** The server checks that the user explicitly asked, including in voice notes. Images sent in chat are always stylized illustrations of fictional adults, never photorealistic and never explicit. (Profile portraits are pre-made, clothed, head-and-shoulders photos of fictional adults.)
- **Safety rules on every reply:**
  - Adults only; no minors, ever.
  - No non-consent and no real people.
  - Crisis messages get genuine care and a pointer to help.
  - A companion never claims to be human when sincerely asked.
  - Companions never ask for money, keys or passwords.
- **Chat tiers.** PG by default; Flirty is unlocked by a $3+ tip, verified by the server, never taken from the client. Nothing goes past Flirty (the Dirty and After-hours tiers were removed in Dec 2026).
- **Studio companions** follow the user's description, dials and style choices, but the safety rules above always win. Everything from the Studio is re-validated and length-limited on the server.
- **Texting first.** When it fits, a reply can include a planned follow-up. The app schedules it (encrypted), cancels it if the user writes first, and never sends one at night.

---

## Data and privacy

| Data | Where it lives |
| --- | --- |
| Chat history, memories, reactions, companions | The user's devices, encrypted with AES-256-GCM. The key is non-extractable and kept in IndexedDB, not next to the data. |
| Synced copies (if sync is on) | Supabase `vault_records`: ciphertext only, under random-looking HMAC record ids, so the server can't read content or tell which companion a record belongs to |
| The sync key | Wrapped (encrypted) with the user's recovery code, and optionally with an EVM wallet signature, in `vault_keys`. The server never sees the code, the signature or the key. |
| "Text me first" follow-ups | Supabase `nudges`, sealed with the user's key; only their devices (and the notification worker on them) can open them |
| Voice-note audio | The user's browser (IndexedDB), encrypted with the same key; not synced |
| Subscriptions, payments (tx hash, amount, payer address), daily usage, tip unlocks | Supabase (private tables) |
| Messages sent for a reply | Sent over HTTPS to the server and Google Gemini to generate the reply, and not stored by the app server |
| Names you mention (for world knowledge) | Only the extracted name or topic (e.g. "Bola Tinubu"), never the whole message, is searched on Wikipedia. Results are cached in server memory for a day, with nothing linking them to you. |
| Google email | Shown in the app only; not stored in the database |

**What this does and doesn't protect.** Stored chats are end-to-end encrypted: we (the operators) can't read them from the database. But to generate a reply, the current conversation has to be sent to the server and to Gemini in plain text, so it's visible in transit while that reply is made, and the app is served from our domain, so a malicious code update could in principle read chats in the browser. The Privacy & sync panel explains this to users. Losing the recovery code and every signed-in device means the synced chats can't be recovered by anyone.

**How to describe it in ads and posts:** "Your chats are encrypted, and we never store your conversations." Don't say plain "end-to-end encrypted": the AI has to read a message to answer it, so the strict meaning (only the two people can read it) doesn't apply. The chat header badge says **🔒 Private** and opens the Privacy & sync panel.

**Security status (21 Dec 2026)**
- `npm audit`: **0 vulnerabilities** (0 high, 0 moderate). `@solana/spl-token` was removed (its dependency chain had the high-severity issues). `@solana/web3.js` is on v3.2.1, and the two token instructions a Solana USDC/USDT payment needs are built in `src/lib/solanaTx.js`, tested byte-for-byte against the old library's output. Wallets receive a `VersionedTransaction`.
- No server secrets in the browser bundle (only the public Google client ID).
- The app never handles private keys or seed phrases and never asks a wallet for spending approvals. Payments go straight from the user's wallet and are verified on-chain, and a transaction can be claimed only once.
- Stored payment data is public on-chain anyway (addresses, transaction hashes, amounts) and lives in private tables reached only through `DB_API_SECRET`-checked functions.
- Still open: see **Known limits** below. Get an independent security review before taking card payments.

---

## Testing

```sh
npm test                         # 95 Node tests
cd contracts && snforge test     # 40 Cairo tests
```

What the tests cover:
- **Sign-in:**
  - Starknet signed messages hashed and verified with a real key.
  - Ethereum signatures recovered from real secp256k1 signatures.
  - Google tokens: forged, expired, wrong-app and tampered tokens all rejected.
- **Billing:**
  - Plans and prices.
  - Signed quotes and tamper detection.
  - Amount tolerance and payment time window.
  - Free users can't generate photos.
  - Photo requests detected only when the user explicitly asks.
- **Prompts:**
  - Adults-only rules.
  - Tier gating.
  - House companions can't be overridden by the client.
  - Texting-style selection (age, formality, slang confusion, manual setting).
  - Paragraph splitting.
- **Companions:** every house companion has a valid, distinct personality, avatar, voice and texting style; personalities are varied (age, flirtiness, temperament).
- **Legends:** twenty figures, always PG on the server with a conversation-only tier line; historical and scripture figures get their own rules (also on calls); scripture figures must cite, never invent, never claim divine authority and never proselytise.
- **Model replies:** malformed JSON (bubbles split into separate arrays, missing quotes) is repaired, never shown raw.
- **Prompt caching:** the system prompt stays identical across time, news, memories and reply mode, and its shared rules are the same for every companion; the per-message note can't be forged from the chat.
- **Matching:** profile and pace reach the prompt; openers only for a new match.
- **Creator waitlist:** stage name and handle are cleaned and length-limited; joining needs an explicit 18+/own-likeness tick; the modal says "coming soon" and "not live yet"; subscribers get the gold star, never the blue check.
- **Roster:** 30 companions plus the same 20 Legends; the six adult-work characters are retired (none left in the deck) and their prompt still forbids selling anything real; retired companions still resolve; 10 free swipes; only Legends are locked behind a Super Like, and the lock fails closed in production.
- **Likes:** a right swipe is not an automatic match; shared interests raise the odds; a losing streak gets a boost; a "no" is never instant.
- **Voice and language:** explicit "send a voice note" / "just text" asks (in several languages), no endless voice-note runs, the prompt asks for detailed notes and the user's language; generated speech has the trailing noise trimmed, is resampled cleanly and fades out.
- **Slang:** at most one Gen-Z word ("ngl", "fr", "lowkey"…) per reply, none repeated from recent replies.
- **Safe for work and reports:** every tier above Flirt reaching the prompt is clamped to FLIRT (chats and calls); only a $3 Flirty tip tier exists; reports are cleaned and limited to known reasons; legal pages exist, disclose Gemini and are linked from the age gate.
- **Tips, Studio, sync and push:** tip amounts and handles, tier thresholds, persona clamping (client and server), synced-message sanitising, quiet hours.
- **Contract:** every action the app sends matches the contract's interface.
- **Contract rules (Cairo tests):** identity and agent limits, tier minimums, private companions, fees, withdrawals, pause, ownership.

Payment verification was also checked against real mainnet transactions on Ethereum, Base, Solana, Bitcoin and Starknet.

---

## Known limits

- **The Google AI key must be on a paid plan for real use.** On the free tier Google allows about 10 voice notes a day for the whole app (and no image generation); after that companions fall back to text. Turn on billing at aistudio.google.com.
- **"Liked you", pending matches and your profile live on the device.** They don't sync across devices yet (matches and chats do, with sync on).
- **Some mobile networks can't reach `*.vercel.app`** (the page times out even though the site is up). A custom domain fixes this.
- **Some voices are shared by up to four characters** (there are 30 prebuilt voices for 98 characters, retired ones included); their accents and pacing differ.

- **The free Gemini tier is too small for real users.** It allows only ~3 voice-note generations a minute across the whole app, and calls are limited too. Turn on Gemini billing before launch.
- **Video calls are planned (HeyGen or similar) but on hold** while voice is perfected.
- **iPhone notifications need the app on the Home Screen** (Share → Add to Home Screen), an iOS rule for web apps. Otherwise follow-ups appear when the app is opened.
- **Wallet unlock for sync is EVM-only.** Other wallets use the recovery code. Voice-note audio isn't synced.
- **The Content-Security-Policy still allows inline scripts** (the markup uses inline `onclick` handlers). Moving to event listeners would allow a strict CSP.
- **Some Solana library dependencies have published advisories** (`npm audit`); none affect the code paths used, but they should be upgraded when fixes land.

- **Rate limits are per server instance.** Add a shared store (e.g. Upstash Redis) before heavy traffic.
- **Without sync, chats stay on the device they were made on.** Guests can't sync.
- **Custom companions from Studio are visible only to their creator** (and their synced devices).
- **Paid tiers are enforced in the prompt.** The server decides the tier from verified payments and tells the model it's authoritative, but a determined user can still try to talk a model past it; an output check would harden this further.
- **Studio's credit charge isn't tied to the companion.** A user who tampers with their own browser can create companions without paying; this only affects their own device. A signed creation token checked by the chat API would close it.
- **A stolen session could delete a user's synced copy** (not read it). Requiring proof of the key before a wipe would close this.
- **Never sign the "unlock my chats" message on another site:** it's what unlocks synced chats with a wallet.
- **Smart-contract EVM wallets (EIP-1271) can't sign in yet.**
- **Phones in a normal browser can't connect a wallet directly yet.** Today they're sent to the wallet's app via the "Open in …" buttons; WalletConnect would add direct pairing.
- **The tier contract in `contracts/` is no longer needed by the app.** Tips and companion creation now go through the checkout and credits; the contract's tiers are still honoured if it's deployed.
- **AI images need a billing-enabled Gemini key.** On the free tier, companions fall back to their avatar.
- **Card payments aren't supported yet** (tips and subscriptions are crypto-only for now). Now that chats are capped at Flirty, cards are possible. The plan is a Merchant of Record (Dodo Payments first, Paddle or Flutterwave as backups) with a hosted checkout and a signed webhook, so card details never touch our servers. See Phase 3 in [GROWTH_PILOT.md](GROWTH_PILOT.md).

---

## Deploying on Cloudflare

The app also runs on Cloudflare Workers, as a second host next to Vercel (useful where a network can't reach `*.vercel.app`). `cloudflare/worker.js` serves the built site from `dist/`, routes `/api/*` to the same handlers in `api/`, and applies the security headers from `vercel.json`, so both hosts behave the same. `wrangler.toml` holds the config (Worker name `buddy-and-me`, `nodejs_compat`).

```bash
export CLOUDFLARE_API_TOKEN=...   # token with "Edit Cloudflare Workers" permission
export CLOUDFLARE_ACCOUNT_ID=...
npx wrangler secret bulk secrets.json   # the same server variables as on Vercel (see Configuration)
npm run deploy:cf                        # builds and deploys to https://buddy-and-me.<subdomain>.workers.dev
```

Notes:
- `npx wrangler dev` runs it locally with Cloudflare's runtime (reads `.env`/`.dev.vars`).
- Keep the Supabase push scheduler pointed at the Vercel URL; push dispatch is only tested on Vercel.
- If `ALLOWED_ORIGINS` is set, add the Workers URL or custom domain to it. Add that origin to the Google OAuth client too, for Google sign-in.

---

## Roadmap: introductions to real people

The plan for "Meet someone real" without building a second app or breaking the privacy promise:

1. **On-device compatibility card.** The user's phone writes a short card from their profile and what they've chosen to share with companions (interests, values, communication style, what they're looking for). The user reads and edits it; nothing is used until they approve it. Chats never leave the device.
2. **Matching on cards only.** Approved cards are compared on the server; the best mutual fits are suggested to both people, who each see why.
3. **Both say yes, then chat in the same Chats tab**, end-to-end encrypted between the two phones, with block and report.
4. **Safety before launch:** identity and age verification, moderation and reporting, and a hard wall between AI chat and real introductions.

The opt-in list (`intro_waitlist`) measures demand first.

---

## Credits and licenses

- Portraits: AI-generated fictional adults made with Realistic Vision V5.1 ([CreativeML Open RAIL-M](https://huggingface.co/spaces/CompVis/stable-diffusion-license), commercial use allowed). None of them is a real person. See `scripts/portraits/README.md`.
- Illustrated avatars (fallback and Studio presets): [DiceBear](https://www.dicebear.com) "Personas" style by [Draftbit](https://draftbit.com), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See `public/avatars/LICENSE.md`.
- World knowledge: headlines and summaries from [Wikipedia](https://www.wikipedia.org) via the Wikimedia APIs ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)).
- Built with Vite, Tailwind CSS, starknet.js, get-starknet, @solana/web3.js, @noble/curves, qrcode-generator, Google Gemini, Supabase and Vercel.
