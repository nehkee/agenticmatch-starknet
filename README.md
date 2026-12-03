# AgenticMatch

A mobile-first web app where people text, voice-note and swipe with AI companions. Users can sign in with Google, a Starknet wallet or an EVM wallet (or stay a guest), and subscribe in crypto across five networks.

**Live:** https://agenticmatch-starknet.vercel.app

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
13. [Credits and licenses](#credits-and-licenses)

---

## What it does

| Area | What users get |
| --- | --- |
| **Pool** | Swipe through 50 house companions (25 women, 25 men). They're fictional adults with illustrated avatars, bios and live "current activity". Swipe right (or tap ♥) to match. |
| **Chats** | One-to-one texting with a companion. Short, human-style messages, memory of what you've shared, a bond level, "stories", and an encrypted on-device history. |
| **Voice calls** | Tap the green phone in a chat for a live call. You talk naturally and can interrupt each other. Paid in credits: 10 a minute, only for the minutes used. |
| **Credits** | Packs of 500 / 1,100 / 2,400 credits ($4.99 / $9.99 / $19.99) for calls and extra photos. Each purchase lasts 60 days. |
| **Voice notes** | Hold the mic to record (up to 60 s). The companion listens to the audio, shows a transcript, and replies by voice (one stable voice per character) or by text. |
| **Reactions** | Long-press or right-click a message for ❤️ 😂 😮 😢 🔥 👍, Reply and Copy. Double-tap to ❤️, swipe right to reply. Companions sometimes react to your messages too. |
| **Photos** | Companions send an illustrated "photo" only when you ask for one. Each photo counts toward your plan's daily allowance. |
| **Tips (Starknet)** | Tip a companion in STRK to unlock chat tiers (Flirty, Dirty, After-hours). The tier is recorded on-chain and enforced by the server. |
| **Studio** | Deploy up to 5 of your own companions per Starknet wallet, as public pool agents or private companions, with an AI-generated illustrated portrait or a preset avatar. |
| **Subscriptions** | Free, Buddy ($4.99) or Companion ($8.99) per 30 days, paid in STRK, ETH, USDC, USDT, SOL or BTC. |
| **Ledger** | Your real Starknet transactions with explorer links, plus protocol and service status. |

**Every companion has their own voice.** Each one has a cast base voice plus a fixed accent and manner (e.g. "warm Nigerian-British accent, confident, quick laugh"), used for both voice notes and calls (`src/data/voices.js`).

The app is **18+ only**. An age gate is shown on first visit, and every character is a fictional adult AI.

---

## How it works

```
Browser (Vite + Tailwind)                      Vercel serverless functions (api/ + server/)
┌──────────────────────────────┐   HTTPS   ┌──────────────────────────────────────────────┐
│ src/main.js   app & chat UI  │ ────────▶ │ /api/chat     prompts, style, tiers → Gemini   │
│ src/billing.js  checkout     │           │ /api/image    illustrated images → Gemini      │
│ src/voice.js  record/playback│           │ /api/session  sign-in: Starknet, EVM, Google   │
│ src/lib/*     chain, wallets │           │ /api/billing  plans, quotes, on-chain verify   │
└──────┬─────────────┬─────────┘           │ /api/health   what's configured                │
       │             │                     └───────┬──────────────┬──────────────┬─────────┘
       │             │ wallet signs                │              │              │
       ▼             ▼                             ▼              ▼              ▼
 Starknet contract   Payments go straight     Google Gemini   Supabase       Public chain RPCs
 (tips, agents,      to your addresses on     (text, voice,   (subscriptions, (Starknet, Ethereum,
  identity)          5 networks                images)        usage, payments) Base, Solana, BTC)
```

Key ideas:

- **The Gemini key never reaches the browser.** All AI calls go through `/api/*`. Prompts are built on the server, so users can't rewrite the rules.
- **Paid things are enforced server-side.**
  - The chat tier comes from the Starknet contract (`unlocked_tier`) after the user signs in with their wallet.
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
  main.js                   App: pool, chats, stories, memory, studio, ledger, sign-in, reactions
  billing.js                Upgrade sheet: plans, wallet-first checkout, QR fallback
  voice.js                  Voice-note recording, WAV conversion, encrypted audio storage (IndexedDB)
  style.css                 Tailwind v4 theme + custom animations
  data/agents.js            The 50 house companions (shared with the server)
  ui/icons.js               Inline SVG network/coin/feature icons
  lib/
    api.js                  Client for /api/*
    chain.js                Starknet: get-starknet connect, contract reads, multicalls
    payers.js               Pay from Starknet, EVM (MetaMask/Rabby/Coinbase) or Solana (Phantom/Solflare/Backpack)
    payments.js             Accepted networks/coins, token addresses, address formats
    plans.js                Plan definitions, free-tier allowance, photo-request detection
    networks.js             Starknet networks, RPCs, house handles, tiers
    amounts.js              Exact STRK amount parsing/formatting
    siws.js                 "Sign in with Starknet" typed data (SNIP-12)
    agenticmatch.abi.json   Contract ABI used by the frontend
api/                        Vercel functions (one file per endpoint)
  chat.js  image.js  session.js  billing.js  health.js
server/                     Shared server code
  prompts.js                Persona, safety rules, texting styles (casual/balanced/classic)
  gemini.js                 Gemini text, image and text-to-speech clients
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
public/
  avatars/                  50 companion avatars + 8 Studio presets (SVG)
  favicon.svg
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
- **No contract address:** swiping, chats and voice notes still work, and on-chain actions say "not deployed".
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
| `GEMINI_TEXT_MODEL` / `GEMINI_IMAGE_MODEL` / `GEMINI_TTS_MODEL` | server | Optional model overrides (defaults: `gemini-3.5-flash-lite`, `gemini-3.1-flash-image`, `gemini-3.8-flash-lite-tts`) |
| `SESSION_SECRET` | server | 32+ random characters; signs sessions, quotes and account keys |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `DB_API_SECRET` | server | Subscription database |
| `PAY_TO_STARKNET`, `PAY_TO_EVM`, `PAY_TO_SOLANA`, `PAY_TO_BITCOIN` | server | Your receiving addresses. A network appears at checkout only when its address is set. |
| `PRICE_BUDDY_USD`, `PRICE_COMPANION_USD` | server | Optional price overrides (default 4.99 / 8.99) |
| `FREE_DAILY_MESSAGES` | server | Free users' daily message allowance (default 20, or `unlimited`) |
| `VITE_GOOGLE_CLIENT_ID` | public | Google OAuth web client ID ("Continue with Google") |
| `VITE_CONTRACT_ADDRESS_SEPOLIA` / `_MAINNET` | public | Deployed AgenticMatch contract |
| `VITE_DEFAULT_NETWORK` | public | `sepolia` or `mainnet` for read-only data before a wallet connects |
| `RPC_URL_*`, `BITCOIN_API`, `COINGECKO_API_KEY`, `ALLOWED_ORIGINS` | server | Optional endpoint overrides |

`VITE_*` values are baked in at build time, so redeploy after changing them.

---

## Deploying

**App (Vercel).** The project `agenticmatch-starknet` builds with `vite build` and serves `dist/` plus the functions in `api/`. Push to the connected branch, or redeploy from the Vercel dashboard.

**Subscription database (Supabase).** It uses three private tables (`subscriptions`, `payments`, `usage_daily`) with row-level security on and no policies, plus functions named `am_status`, `am_record_payment`, `am_consume` and `am_usage`. Those functions only run when called with `DB_API_SECRET`; the database stores its SHA-256 hash.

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
| Free | — | 20 messages a day | none |
| Buddy | $4.99 | unlimited | 2 a day |
| Companion | $8.99 | unlimited | 10 a day |

- No auto-renew. Paying again adds 30 days, and upgrading keeps remaining time.
- Limits reset daily (UTC). When a free user hits the limit, an upgrade prompt appears in the chat.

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

---

## Credits and voice calls

| Pack | Price | Credits | ≈ Call minutes | Price per minute |
| --- | --- | --- | --- | --- |
| Starter | $4.99 | 500 | 50 | $0.10 |
| Plus | $9.99 | 1,100 | 110 | $0.09 |
| Max | $19.99 | 2,400 | 240 | $0.08 |

- **What credits buy:**
  - Voice calls: 10 credits a minute.
  - Extra photos beyond the plan's daily allowance: 10 credits each.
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
| **Starknet wallet** (Ready, Braavos) | Everything, including tips, Studio and on-chain identity | SNIP-12 signed message, checked by the account contract |
| **EVM wallet** (MetaMask, Rabby, Coinbase) | Chats, voice notes, subscriptions | Sign-In-with-Ethereum message (`personal_sign`), verified server-side |
| **Guest** | Free chats for 24 h on this device | Anonymous account key kept in the browser (exportable) |

---

## How the companions behave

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
- **Photos only on request.** The server checks that the user explicitly asked, including in voice notes. Images are always stylized illustrations of fictional adults, never photorealistic and never explicit.
- **Safety rules on every reply:**
  - Adults only; no minors, ever.
  - No non-consent and no real people.
  - Crisis messages get genuine care and a pointer to help.
  - A companion never claims to be human when sincerely asked.
  - Companions never ask for money, keys or passwords.
- **Chat tiers.** Flirty, Dirty and After-hours are unlocked by on-chain tips, verified by the server, never taken from the client.

---

## Data and privacy

| Data | Where it lives |
| --- | --- |
| Chat history, memories, reactions | The user's browser, encrypted with AES-256-GCM (key stored in the browser) |
| Voice-note audio | The user's browser (IndexedDB), encrypted with the same key |
| Age and texting-style preference | The user's browser |
| Subscriptions, payments (tx hash, amount, payer address), daily usage counts | Supabase (private tables) |
| Messages sent for a reply | Sent over HTTPS to the server and Google Gemini to generate the reply, and not stored by the app server |
| Google email | Shown in the app only; not stored in the database |

This is **on-device encryption, not end-to-end encryption**, and the app says so in the chat's Encryption panel.

---

## Testing

```sh
npm test                         # 25 Node tests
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
- **Contract:** every action the app sends matches the contract's interface.
- **Contract rules (Cairo tests):** identity and agent limits, tier minimums, private companions, fees, withdrawals, pause, ownership.

Payment verification was also checked against real mainnet transactions on Ethereum, Base, Solana, Bitcoin and Starknet.

---

## Known limits

- **The free Gemini tier is too small for real users.** It allows only ~3 voice-note generations a minute across the whole app, and calls are limited too. Turn on Gemini billing before launch.
- **Video calls are planned (HeyGen or similar) but on hold** while voice is perfected.
- **Companions can't text first yet** (needs web push notifications), **and chats aren't synced across devices yet** (needs server-side storage). Both are next on the roadmap.

- **Rate limits are per server instance.** Add a shared store (e.g. Upstash Redis) before heavy traffic.
- **Chats, age and style preference are stored in the browser,** so they don't follow a user to a new device. Subscriptions do follow them when they sign in with Google or a wallet.
- **Custom companions from Studio are visible only to their creator.** Only the handle, owner and balance are on-chain.
- **Smart-contract EVM wallets (EIP-1271) can't sign in yet.**
- **Phones in a normal browser can't connect a wallet directly yet.** Today they're sent to the wallet's app via the "Open in …" buttons; WalletConnect would add direct pairing.
- **The Starknet contract isn't deployed to mainnet yet.** Tips and Studio need it, and the arena-pass function in it is unused (the Arena was removed).
- **AI images need a billing-enabled Gemini key.** On the free tier, companions fall back to their avatar.
- **Card payments aren't supported.** Most card processors restrict adult-content apps.

---

## Credits and licenses

- Avatars: [DiceBear](https://www.dicebear.com) "Personas" style by [Draftbit](https://draftbit.com), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See `public/avatars/LICENSE.md`.
- Built with Vite, Tailwind CSS, starknet.js, get-starknet, @solana/web3.js, @noble/curves, qrcode-generator, Google Gemini, Supabase and Vercel.
