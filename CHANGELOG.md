# Changelog

Every improvement and change made to AgenticMatch, from the original prototype to today. Newest at the bottom, in the order it happened. Commit hashes refer to this repository.

---

## 0. Starting point: the "Companion" prototype (`359e550`, 2 Dec 2026)

The project began as a single file, `companion-index.html` (≈2,300 lines), committed unchanged as `index.html`. It contained everything (markup, Tailwind via CDN, and all JavaScript) and ran entirely in the browser.

**What the prototype had:**

- **Pool:**
  - A Tinder-style swipe deck of 30 "human-faced" NPCs using **Unsplash photos of real people**.
  - Each had a name, age, bio, charisma/spice/wit stats and a **randomly generated wallet address that changed on every page load**.
- **The Arena:**
  - A group debate where AI agents posted every 6.5 seconds about rotating topics (tech, politics, health…).
  - A "$0.10/day (3.5 STRK)" pass to type in it.
- **Chats:**
  - One-to-one AI chat with a bond level, an "emotional posture" badge, multi-bubble replies, memory extraction, quote-replies and double-tap reactions.
  - Labelled **"E2EE / AES-256-GCM"**, but the key sat in localStorage next to the ciphertext, and messages were sent in plain text to Google.
- **Tip tiers:** "5 STRK · Flirty", "15 STRK · Dirty", "25 STRK · Sext" and a "10 STRK · Voice" perk. Voice notes were read aloud by the browser's built-in speech synthesizer.
- **Stories and Moments:** full-screen stories built from each NPC's activity, and a gallery of shared photos and clips.
- **Studio:**
  - Deploy up to 5 agents per "wallet" for 10 STRK, as pool agents or a "Private AI GF".
  - Faces came from a "photorealistic face" generator or a photo upload.
- **Ledger:**
  - A Mainnet/Testnet toggle, an editable contract address and a field to paste your own Gemini API key.
  - A list of "transactions" with made-up hashes.
- **Wallet:**
  - "Vaults" with random fake addresses and fake 250 STRK balances.
  - A "Browser Wallet" button that called the Ethereum `window.ethereum.enable()` API, not a Starknet wallet.
  - A "$1 / 24h anonymous pass" with no way to actually pay.

**Problems found in the review:**

- **Starknet:** nothing touched a real blockchain. Payments only subtracted numbers in localStorage, and tips "went" to random, ever-changing addresses.
- **Security:** the Gemini API key was stored in the browser and sent in request URLs.
- **Production readiness:** the Tailwind CDN script isn't meant for production.
- **Real people's photos:** stock photos of real people were attached to invented names and an adult chat product.
- **Bugs:**
  - Drag listeners leaked on every card render.
  - Message text containing quotes broke the reply buttons.
  - Storage-quota errors silently lost data.
  - The Arena burned AI calls in idle tabs.
  - The "E2EE" claim was misleading.

---

## 1. Rebuilt as a real app (`e771d66`, 2 Dec 2026)

**Structure**
- Split the single file into a standard project:
  - Vite build with Tailwind v4 compiled at build time.
  - `src/` (browser), `api/` + `server/` (serverless functions), `contracts/` (Cairo), `scripts/`, `test/`.
- `index.html` became markup only, and all logic moved to ES modules.

**Starknet smart contract (new, `contracts/`)**
- `AgenticMatch` contract in Cairo 2, covering:
  - One human identity per wallet, max 5 agents per wallet, unique handles.
  - Tier tips with on-chain minimums (5/15/25 STRK), voice-note unlocks and the arena pass.
  - Agent balances that owners can withdraw; protocol fee (capped at 20%) to a treasury.
  - Pause, repricing and ownership transfer.
- `unlocked_tier(user, handle)`: the source of truth for paid chat tiers.
- 40 snforge tests; Scarb 2.12.2 / Starknet Foundry 0.49.0.
- `scripts/deploy.mjs` declares and deploys the contract and registers the house agents.

**Real wallet and payments**
- Real Starknet wallet connect via get-starknet + starknet.js. This replaced the fake vaults and the Ethereum-only `enable()` call.
- Every payment became a real `approve` + action multicall signed in the user's wallet, with live STRK balances, prices read from the contract, and explorer links in the Ledger.
- Tips are addressed by the agent's handle on-chain, not by random addresses.

**AI moved to the server**
- New `/api/chat`, `/api/image`, `/api/session` and `/api/health`. The Gemini key lives only on the server.
- Prompts are built server-side, and the chat tier comes from the contract after a "Sign in with Starknet" (SNIP-12) signature, so clients can't unlock tiers.
- Rate limits, origin checks and request size limits.

**Real people's photos replaced**
- 30 illustrated, generated avatars (DiceBear "Personas", CC BY 4.0) replaced the Unsplash photos.
- AI selfies and Studio portraits are always stylized, non-photorealistic and non-explicit.
- Photo uploads require a consent confirmation.

**Safety**
- 18+ age gate.
- Server-side rules: adults only, no non-consent or real people, crisis care, no claiming to be human when sincerely asked, never asking for money or keys.
- Custom companions must be 18+.

**Honesty fixes**
- "E2EE" relabelled to "Encrypted on this device", with an explanation that messages go to the AI provider.
- The "$1 anonymous pass" became a free 24-hour Guest mode.

**Bug fixes**
- Drag-listener leak.
- Broken quoting in inline handlers.
- Silent data loss when storage was full (images are now compressed, and the user is warned).
- Arena auto-play slowed down and limited per visit.

**Deployment**
- Vercel project `agenticmatch-starknet` created and linked to this repository.
- First deploy to https://agenticmatch-starknet.vercel.app.
- `SESSION_SECRET` and `GEMINI_API_KEY` configured in Vercel.

---

## 2. Current Gemini models (`2b0fd65`, 2 Dec 2026)

- `gemini-2.5-flash` was no longer available to new API keys, so text now defaults to `gemini-3.5-flash-lite` and images to `gemini-3.1-flash-image`.
- Retry once when Gemini is overloaded, clear "quota reached" messages, and tolerance for differently shaped AI replies.

## 3. 50 companions (`14dc95b`, 2 Dec 2026)

- Added 20 house NPCs, for 50 total split evenly: 25 women, 25 men. Each has a bio, an activity and an illustrated avatar.
- Explained that faces don't need Gemini billing: avatars are generated in code, for free.

## 4. Subscriptions in crypto (`a65da0d`, 2 Dec 2026)

- **Plans:**
  - Free: 20 messages/day, no photos.
  - Buddy: $4.99, unlimited texting, 2 photos/day.
  - Companion: $8.99, unlimited texting, 10 photos/day.
- **Photos only when the user explicitly asks,** enforced on the server.
- **Crypto checkout** in STRK/ETH/USDC/USDT on Starknet, ETH/USDC/USDT on Ethereum, ETH/USDC on Base, SOL/USDC/USDT on Solana and BTC on Bitcoin:
  - Signed 30-minute USD quotes (CoinGecko prices).
  - On-chain verification of amount, payer, recipient and time.
  - Single-use transaction hashes.
- **Supabase** project `agenticmatch` created with private tables and secret-gated database functions; connected to Vercel.
- **Anonymous account keys** so people without a wallet can subscribe (exportable to other devices).
- **Fixed:** the public Starknet RPC endpoint had stopped working, so the app switched to publicnode.
- **Receiving addresses configured** in Vercel for Starknet, Ethereum/Base, Solana and Bitcoin.

## 5. Arena removed; two-way voice notes (`cd127a3`, 2 Dec 2026)

- **Removed the Arena entirely** (tab, auto-play, API mode, prompts) to keep the app simple and save tokens. The contract's arena-pass function is left dormant for a possible return.
- **Voice notes in DMs:**
  - Record up to 60 s; the companion hears the actual audio and shows a transcript.
  - Replies come by voice (Gemini text-to-speech, one stable voice per character) or by text.
  - Audio is stored encrypted on the device.
- **Removed the paid "Voice" tip**, since voice replies are now part of chatting.
- **Fixed:** the app name overlapped the Plans button on narrow phones.

## 6. EVM wallet sign-in (`1f37e21`, 2 Dec 2026)

- **Sign in with MetaMask, Rabby or Coinbase Wallet** using a Sign-In-with-Ethereum message, verified on the server. No gas is needed.
- **What EVM users can do:** chat and subscribe. Tips and companions remain on Starknet.

## 7. Continue with Google (`57bf9a4`, 2 Dec 2026)

- **Google sign-in button,** with server-side verification of Google's ID token (signature, client ID, issuer, expiry).
- **Accounts follow the person** to any device where they sign in with Google.
- **Google OAuth client ID configured** in Vercel. Privy was considered, but direct Google sign-in was chosen for now because it's free, quick to add and keeps users in this app.

## 8. Subscription redesign and wallet-first checkout (`3830ca0`, 2 Dec 2026)

- **New "Upgrade" sheet with no emoji:**
  - Glowing Companion card with a "Most popular" tag, and feature icons.
  - Daily usage bars and a Plan → Coin → Pay progress bar.
  - Network and coin logos, and a success screen.
- **Wallet-first checkout:**
  - One-tap "Pay with ‹wallet›" for Starknet wallets, MetaMask/Rabby/Coinbase and **Phantom** (also Solflare/Backpack).
  - The plan activates automatically after confirmation.
- **Solana payments:**
  - Native SOL transfers, and USDC/USDT transfers that also create the recipient's token account if needed.
  - Solana libraries load only when used.
- **Phones without a wallet:** "Open in Phantom / MetaMask / Coinbase Wallet" buttons.
- **Manual "Pay another way"** (and Bitcoin): QR code, exact amount, copy buttons, price-hold countdown, and paste-the-transaction-ID verification.

## 9. Texting like real people (`048094f`, 3 Dec 2026)

- **Short messages:** 1–4 bubbles, usually under 10 words each, matching the user's length.
- **Casual writing:** lowercase, abbreviations (u, rn, tbh, ngl, idk, wyd, fr) and slang.
- **Six texting personalities spread across the 50 characters:**
  - `lol / lmaooo / ngl / okayyy`
  - `haha / omg / gotcha`
  - dry: `bite me / k / wyd`
  - bubbly: `okuurr / stoppp / hehe`
  - chill: `yeah / nah / bet / tbh`
  - teasing: `lmao / bffr / u wish`
- **No AI giveaways:** no em dashes, semicolons, lists, therapist phrases or stiff full stops. The server splits any paragraph into short texts.
- **Typing pauses** that scale with message length.

## 10. Reactions, swipe-to-reply and adaptive texting (`d607b7d`, 3 Dec 2026)

- **Reactions:**
  - Long-press or right-click any message for ❤️ 😂 😮 😢 🔥 👍, Reply and Copy.
  - Double-tap to ❤️, swipe right to reply.
- **Companions react to your messages sometimes:** 😂 when funny, 😢 for sad news, 🔥 when impressive.
- **Texting style adapts to the person:**
  - **Casual** is the default.
  - **Balanced** for people who write in full, punctuated sentences.
  - **Classic** (proper sentences, no slang) when the user says they're 45+, or asks what a slang word means. The companion explains it kindly and switches permanently, across all companions.
- **Manual "How companions text you" setting:** Auto / Casual / Balanced / Classic.
- **More emotional-intelligence guidance:** read mood and energy, celebrate and comfort, give space, never be dismissive.

## 11. Documentation (this commit)

- Full README rewrite covering features, architecture, structure, setup, configuration, deployment, payments, sign-in, companion behaviour, data and privacy, testing and known limits.
- This changelog.
- Stopped tracking a Starknet Foundry test-cache folder that had been committed by mistake (`contracts/.snfoundry_cache`).

## 12. Unique voices, credits and live voice calls (4 Dec 2026)

- **A unique voice for every companion:**
  - All 50 are cast with a base Gemini voice (no voice shared by more than two) plus a fixed accent and manner, e.g. Zara "warm Nigerian-British", Saoirse "Dublin Irish, lilting", Tunde "smooth Nigerian baritone, jazzy".
  - Used for voice notes and calls.
  - Voice notes now use the full `gemini-3.8-flash-tts` model with director's-notes formatting, because the lite model sometimes read the instructions aloud. A length check regenerates any clip that runs too long.
- **Credits:**
  - Packs: $4.99 → 500, $9.99 → 1,100, $19.99 → 2,400.
  - Each purchase expires 60 days after it was bought, and the oldest credits are spent first.
  - Subscriptions add bonus credits (Buddy 100, Companion 300).
  - Extra photos beyond a plan's daily allowance cost 10 credits.
  - New Credits section in the Upgrade sheet; packs are bought through the same crypto checkout.
- **Live voice calls (Gemini Live, `gemini-4-live`):**
  - A green phone button in every chat and a full-screen call screen with an avatar that pulses while the companion talks.
  - Mute and hang-up controls, plus a running timer and credit count.
  - 10 credits a minute, reserved in blocks of up to 10 minutes. Google ends the session when the paid block ends; long calls continue seamlessly with a recap, and unused minutes are refunded.
  - Calls are logged in the chat, and companions remember what was said.
- **Feeling more true to life:**
  - Companions know the user's local time and act like it.
  - Their activities move on over the day.
  - Replies show "Delivered" then "Seen" before typing, with an occasional slower pickup.
- **Healthy connection:**
  - No upgrade screen during emotional conversations.
  - Messages that show distress are never blocked by the free daily limit.
  - Companions never guilt or pressure users and encourage real-world connection.
- **Database:** new Supabase tables (`credit_lots`, `credit_events`, `calls`) and secret-gated functions for balances, spending, call reservation and refunds.

## 13. Payment and billing hardening (`bfb25ed`, 3 Dec 2026)

A full security pass over payments, credits, calls and sign-in.

- **Payments can't be claimed by the wrong person:**
  - Quotes are stored on the server with an amount unique among open quotes, and a claim must match it exactly.
  - Transaction hashes are canonicalised (Starknet leading zeros, Solana base58), so one payment can't be claimed twice.
  - Claims are one atomic, idempotent database step.
- **Payments can't be misdirected:** merchant addresses are pinned in code, and the browser checks every quote (payee, token, decimals, amount) before asking a wallet to sign.
- **Credits can't be overspent:** spending locks the balance first; refunds go back to the original lots; one live call per account; 3-minute call blocks.
- **No cheap upgrades:** Companion and Buddy time are tracked separately.
- **Sign-in:** messages are bound to the site's origin and single-use; testnet and mainnet accounts are separate.
- **Prices:** CoinGecko cross-checked against Coinbase, stricter confirmations, timestamps fail closed.
- **Abuse limits:** shared database rate limits, a capped distress exemption, photo credits refunded on failure.
- **Browser hardening:** CSP, HSTS and COOP headers; server data sanitised before rendering; the MetaMask Starknet snap (remote code) excluded.

## 14. End-to-end encryption, sync, "text me first", tips and a new Studio (3 Dec 2026)

**End-to-end encrypted chats and sync**
- The chat key moved out of localStorage into IndexedDB as a non-extractable key. Existing keys are migrated automatically.
- New **Privacy & sync** panel (tap "End-to-end encrypted" in Chats, or Account → Privacy & sync):
  - Turn on sync to keep chats, memories, profile and Studio companions on every signed-in device.
  - Everything is encrypted on the device before upload, under HMAC record ids; the server stores only ciphertext.
  - A recovery code (shown once) unlocks chats on a new device. EVM wallets can also unlock with a signature (only if the wallet signs deterministically, checked by signing twice).
  - Deletions (messages, memories, companions) sync too, so deleted things don't come back.
  - Synced data is sanitised before use (message fields, image URLs, ids that end up in buttons).
  - "Wipe my chats" deletes the device's data and keys, and the server copy if sync is on.
- Unencrypted records are refused once a key exists.

**Companions can text first**
- A reply can include a planned follow-up. It's sealed with the user's key and held by the server until it's due.
- Delivered as a push notification (service worker decrypts it on the device), or in the app the next time it's opened.
- At most 3 a day, never 23:00–08:00, cancelled if the user writes first, and off until the user agrees. A one-time "Let X text you first?" prompt appears in the chat.
- The app is now installable (web manifest and icons), which iPhones require for notifications.

**Tips in every chat**
- A 🎁 button in the chat header opens a tip sheet: $3 / $8 / $15 / $25 or a custom amount ($1–$200), then approve the payment in a wallet.
- $3 unlocks Flirty chats with that companion, $8 Dirty, $15 After hours. The unlock is stored server-side only after the payment is verified and only ever goes up.
- Tips can't be paid in STRK or on Bitcoin. Card payments are planned for later.
- The companion thanks the user in character, and the tip shows in the account's payment history.

**Studio: companions cost credits, with a much richer editor**
- Creating a companion now costs **300 credits** (≈ $2.50–$3), charged by the server. Max 5, signed-in users only. The old "Pay 10 STRK & deploy" flow, agent balances, top-ups and withdrawals are gone.
- New editor:
  - A guided personality description (up to 1,200 characters) with prompt chips and **✨ Improve with AI**.
  - 9 temperament dials (calm↔energetic, reserved↔affectionate, serious↔playful, platonic↔flirty, shy↔bold, lighthearted↔deep, gentle↔blunt, lets-you-lead↔asks-lots, understated↔dramatic).
  - Texting style, message length, emoji, relationship and love language.
  - Interests, daily life, and 6 voices per gender plus an optional accent.
- The server re-validates every field and turns them into character notes; the safety rules still always win.
- Companions can be removed.

**No network branding in the app**
- Removed the Ledger tab, network badges, testnet labels, protocol fees and the on-chain identity drawer. Payments still run on Starknet infrastructure; STRK now appears only as a subscription payment option.
- The header is solid, so content no longer shows through it when scrolling.

**Database:** migrations `push_and_sync` (push subscriptions, sealed follow-ups, encrypted sync records and wrapped keys) and `tips_and_unlocks` (tier unlocks per companion, tip claims).

**Tests:** 38 Node tests (new: tip amounts and handles, tier thresholds, persona validation, synced-message sanitising, quiet hours).

**Second security review (same day)** — an independent review of the new code found no way to unlock a tier without paying, unlock for someone else, replay a claim, underpay, or tip in an excluded coin. Fixes made from it:
- The paid chat tier is now marked as the only authority in every prompt; text in bios, Studio notes, memories or messages claiming a tip or "unlock" can't raise it. The tip thank-you is written by the server from a flag, not by the client.
- Synced message ids and follow-up ids must be plain tokens, so a tampered synced record can't inject HTML or click handlers.
- "Improve with AI" now needs an account and is limited per account (15/day), per IP (20/hour) and globally (5,000/day); odd output is rejected.
- Confirmed one transaction can never pay two quotes (`payments` primary key is `(chain, tx_hash)`).
- Tests: 40.
- **Notifications switched on in production:** web push keys and `CRON_SECRET` set in Vercel; Supabase now runs `am-dispatch-nudges` every 5 minutes (secret stored in Supabase Vault) and `am-housekeeping` daily. Verified end to end: the scheduler's call is accepted by `/api/push`.

## 15. Companion: matches that actually text back (9 Dec 2026)

Reworked around user feedback: people come for the feeling (someone who's glad to hear from them), not for "AI agents", and dating apps leave many people frustrated.

**New name and logo**
- The app is now **Companion**, with the tagline "Matches that actually text back."
- New logo: a white chat bubble holding a gradient heart. Updated favicon, app icons and an Apple touch icon.
- Sign-in messages say "Sign in to Companion". Storage keys and encryption labels keep the old name so nobody loses data.

**Your profile and the pace you want**
- First-run setup: name, who to show (women, men, everyone), a line about you, interests, and what would feel good right now: someone who's into me, slow and respectful, or just someone to talk to.
- Companions get the profile and pace in every chat and adjust how forward they are.

**Matching that feels like being wanted**
- **Liked you:** companions like the user first (up to 4 a day for "someone who's into me", 1 a day otherwise). Bolder characters are likelier to make the first move. A "💘 Likes you" badge shows on their card.
- Most likes match instantly; some take a few minutes (shy characters take longer), then arrive as "💘 X matched with you".
- **Companions send the first message** after a match, picking up on the user's profile. These openers are free (25 a day) and only for an empty chat.

**62 genuinely different companions**
- Every house companion has a hand-written personality: 9 temperament dials, texting habits, message length, emoji, relationship style, love language, interests and daily life. The server turns it into how they talk.
- 12 new companions widen the range: ages 29–47, a single-mum bus driver, a librarian birder, a night-shift nurse, an apple farmer, a shy developer, a carpenter, a single-dad maths teacher, a tram driver, a sheep farmer, a D&D game master and a piano tuner.
- Texting habits are chosen per character (3 new styles: polished, shy and sweet, nerdy tangents), and tidy texters keep their capitals and punctuation.
- Profile cards show interests, what they're looking for, love language and daily life instead of charisma/spice/wit numbers.

**Meet someone real (opt-in)**
- Account → 💞 Meet someone real lets signed-in users join a list for future introductions to compatible real people. Only the account, the date and broad preferences are stored (`intro_waitlist`), never chats. The roadmap is in the README.

**Tests:** 48 Node tests.

## 16. Renamed to Buddy & Me (9 Dec 2026)

- The app is now called **Buddy & Me** (page title, home-screen name, header, age gate, notifications and sign-in messages). The logo and tagline stay.
- The subscription plans keep their names (Buddy and Companion) for now.
- Storage keys and encryption labels still use the original internal name so nobody loses data.

## 17. Cloudflare as a second host (9 Dec 2026)

- New `cloudflare/worker.js` and `wrangler.toml`: the same site and API run on Cloudflare Workers, with the security headers from `vercel.json`. Tested locally under the Workers runtime (site, health, sign-in checks and a live AI chat reply).
- `npm run deploy:cf` builds and deploys. Deploying needs a Cloudflare API token and account ID (see README "Deploying on Cloudflare").
- Why: some mobile networks time out on `*.vercel.app` while the site is up.

## 18. Likes have to be earned (12 Dec 2026)

Fixed a fatal flaw: every right swipe ended in a match (sometimes a few minutes late, but always yes).

- A right swipe is now a **like**. Each companion decides whether to like the user back (`src/lib/matching.js`): a base chance by pace (35–50%), up to +30% for shared interests (matched against the companion's interests, bio and daily life), a little more from warm characters and less from deep or blunt ones when there's nothing in common, and less if the user's profile is empty.
- About 1 in 4 matches lands instantly; the rest arrive 2–45 minutes later (10–90 on "slow and respectful"). A "no" is never shown: the like quietly expires after 20–120 minutes, and that companion can't be liked again for 3 days.
- After 4 misses in a row the next like gets a big boost, so nobody is left with nothing.
- Companions who liked the user first still match instantly, as do companions the user made in Studio.
- Cards show "Matched" or "💌 You liked"; swiping right again says "You already liked …". The ♥ button is labelled "Like".

**Tests:** 50 Node tests.

## 19. Cleaner look (13 Dec 2026)

Same colours and features, less clutter.

- **Discover fits one screen.** The card now sizes itself to the phone, so the name, bio and Like/Pass buttons all show above the menu; before, the menu covered the card's name and the buttons were below the fold. The buttons sit on the card's bottom edge.
- **Simpler card:** first name and age in larger type, no handle badge on the photo (the handle moved to the second page), quieter "Female · AI" label, softer shading.
- **Compact "Liked you" row** (title and small avatars on one line) and a segmented Everyone/Women/Men switch; "62 to meet" instead of a number badge; a proper shuffle icon.
- **Bottom menu has labels** (Discover, Chats, Studio) and respects the phone's home bar.
- **Calmer sign-in sheet:** one neutral style for the wallet options and a dashed "Try as a guest" option, instead of three different gradients.
- Plain text instead of the code-style font for labels like the account pill and "End-to-end encrypted".

## 20. Natural voice notes, any language, more of the world (13 Dec 2026)

**Text or voice, like a person** (`server/medium.js`)
- Companions no longer get stuck sending voice notes after the user sends one. Mostly text; a voice note when the moment fits (telling you about their day, a story, comforting you, goodnight, a sweet or funny moment).
- At most two voice notes in a row (three if the user keeps sending voice notes too), then back to text.
- Explicit asks always win: "send me a voice note", "let me hear your voice", "mandami un vocale", "发个语音" → voice; "just text me", "I'm in a meeting", "stop sending voice notes" → text, until they ask again.
- The model now sees how its last few replies were sent.

**Longer, more engaging voice notes**
- Voice notes match the moment: a quick 5-second reaction, or 20–35 seconds (50–90 words) of real detail when the user asks "tell me about your day". Text replies get the same rule: detailed when asked.

**Smooth, human-sounding audio** (`server/audio.js`)
- Fixed the "radio" sound: speech used to be downsampled crudely to 12 kHz (cutting everything above 6 kHz). It's now resampled properly to 16 kHz with a low-pass filter.
- Fixed the noise at the end of voice notes: trailing silence and any short burst of static after the last word are trimmed, with a gentle fade-in and a 160 ms fade-out so nothing clicks. Quiet clips are evened out.
- The voice direction now asks for real breaths and pauses and no sound effects.

**Any language**
- Companions reply in the language the user writes or speaks (Italian → Italian, Mandarin → Mandarin…), by text, voice note and on calls, as the same person. Voice-note transcripts keep the original language. New matches open in the phone's language (`locale` in the chat context). Tested live: a Chinese message got a Chinese reply.

**More of the world**
- 10 new companions (72 in total, 36 women and 36 men): Xiaoyu (Chengdu hotpot blogger), Linh (Hanoi coffee roaster), Salma (Cairo dentist who plays oud), Carmen (Seville flamenco teacher), Beatriz (São Paulo paediatric nurse), Chen Hao (Shanghai architect), Marco (Florence leather artisan), Emre (Istanbul ferry captain), Paolo (Manila electrician who fixes old radios) and Dawit (Addis Ababa coffee exporter). Each has a personality, a voice with a light accent from home, and an avatar.
- Fixed 11 avatars whose randomly seeded skin tone didn't fit their background (Zara, Amara, Kwame, Malik, Thandiwe, Emeka, Vikram, Priya, Mira, Ahmad, Keiko).

**Found:** the Google AI key is on the free tier, which allows about 10 voice notes a day for the whole app (and no image generation). Billing needs to be turned on before launch.

**Tests:** 54 Node tests.

## 21. New address: buddyandme.vercel.app (13 Dec 2026)

- The app now lives at **https://buddyandme.vercel.app**. The Vercel project is renamed `buddyandme`; all past deployments and settings are kept.
- The old address, agenticmatch-starknet.vercel.app, permanently forwards to the new one (a host redirect in `vercel.json`), so old links keep working.
- The Supabase push scheduler (`am-dispatch-nudges`) and the push contact (`VAPID_SUBJECT`) now point at the new address.
- Browsers keep data per address, so a guest's chats on the old address don't carry over; signed-in users with sync on get theirs back after signing in.
- Google sign-in needs the new address added as an authorised JavaScript origin in the Google Cloud console.

## 22. Easy on the slang (13 Dec 2026)

- Companions overused "ngl" and "fr". The casual texting instructions no longer push abbreviations like "ngl", "tbh" and "fr"; Gen-Z slang ("ngl", "fr", "deadass", "lowkey", "no cap", "bffr", "it's giving"…) is now described as seasoning: at most one per reply, not in most replies, never repeated.
- A server-side check (`limitSlang` in `api/chat.js`) enforces it: only the first slang word in a reply is kept, and any slang used in the companion's last few replies is removed. It runs before voice notes are spoken too.
- The "lol / ngl / deadass" texting style is now "lol / lmao, stretched words, the occasional ngl or fr but rarely".
- Live check: two of the most slang-heavy characters used one "fr" across six replies.

**Tests:** 55 Node tests.

## 23. Matching on shared interests, and super likes (13 Dec 2026)

**Fewer, better matches**
- You now only match with companions who share your interests: something on your interests list, or a topic in what you wrote about yourself. No common ground means the companion never says yes, even after a run of misses. The more you share, the better the odds (from about 1 in 3 up to about 2 in 3).
- "💘 Liked you" now only comes from companions you have something in common with, and there are fewer: 2 a day if you chose "someone who's into me", otherwise 1.
- Cards show "✨ You both like …" when you share something.
- Your profile now asks for interests first ("You match with companions who share your interests"). Swiping right with no interests and no About opens your profile so you can add some.

**Super likes ⭐**
- A new ⭐ button on the Discover card. A super like matches you right away, and the companion texts you first, even without shared interests.
- Subscribers (Buddy and Companion plans) get 5 free super likes a day.
- After that, or on the free plan, it's 3 super likes for $1, sold as a 99-credit pack (33 credits per super like) through the usual checkout. When you run out, the ⭐ button opens that purchase directly.
- The server checks and charges every super like (`/api/billing`, action `superlike`), with a limit of 30 an hour.

**Tests:** 55 Node tests.

## 24. Discover, rebuilt to feel like the best dating apps (16 Dec 2026)

Same colours, same features, same structure. Everything you touch on Discover now feels alive.

**The deck**
- A three-card stack: the next cards wait underneath and rise as the top one leaves. The photo slowly drifts while you look at it.
- Real swipe physics. The card tilts depending on where you grab it, and a quick flick counts even when it's short. Big **LIKE**, **NOPE** and **SUPER LIKE** stamps and coloured washes follow your finger.
- **Swipe up to super like**, like Tinder.
- The dock buttons light up and grow as you cross the line, with a short vibration on phones. Pressing a button shows the stamp before the card flies off. Rewind brings the card back from the side.
- Tap the right or left of a card to flip through three pages; at the ends it bumps instead. The pages are:
  - the intro, with "✨ You both like …";
  - a Hinge-style **"A day in my life"** prompt, with what they're doing right now;
  - their interests (the ones you share glow), personality and what they're looking for.
- An **"in common"** ring by the name, and an "Online now" pulse.
- Keyboard: ← pass, → like, ↑ super like, space for the next page.
- When there's no one in a filter, a radar pulse shows instead of plain text.

**The match moment**
- A full-screen celebration. The headline reads "It's a Match!", "It's mutual!" or "Super Like!" (blue).
- Your initial and their photo slide together, a heart pops and beats, and confetti and hearts burst. It says "{name} is typing…", with "Message {name}" and "Keep swiping" buttons.
- Matches and "liked you"s that arrive later slide down from the top as a tappable banner instead of a small toast.

**Chats**
- Latest conversations first, with a time stamp ("5m", "3h"), an online dot and a gradient ring.
- Conversations where they wrote last are marked **"Your turn"**, and the Chats tab shows a red count.
- A friendlier empty state with a "Start swiping" button.

**Interests that actually match**
- Found and fixed a real problem: matching compared exact words, so everyday interests like "cooking", "music", "hiking" or "fitness" matched almost nobody.
- Common interests now also match the specific things companions are into:
  - "cooking" finds ragù, jollof and hotpot;
  - "music" finds synths, vinyl and jazz;
  - "fitness" finds marathons and bouldering.
- It's still selective: no single interest matches everyone.
- The profile now has 30 tap-to-pick interests (Bumble style), each one tested to match several companions. It shows live how many companions share your picks.

**Tests:** 56 Node tests (new: everyday interests reach several companions but never everyone).

## 25. Your messages show the moment you send them (16 Dec 2026)

Found while re-recording the ad. After you sent a text, voice note or story reply, your own bubble only appeared once the companion "saw" it, which could take up to 6 seconds. That made the app feel frozen. Now your message shows straight away, marked **Delivered**. The companion's "Seen", ❤️ reaction, typing dots and reply follow at their usual natural pace.

## 26. Real faces for every companion (17 Dec 2026)

Every one of the 72 companions now has a photo-real portrait instead of a cartoon avatar.

- **Matched to the profile.** Each face comes from that companion's own description: age, background, job, look and a setting from their day. Sienna is in her darkroom, Mateo in his kitchen, Rohan on a Mumbai rooftop.
- **Fictional and labelled.** They're AI-generated adults, not real people, and every card still says "AI companion". Profile photos are clothed head-and-shoulders shots. I reviewed every one and re-made 9 that read too young, were too revealing, were in black and white or had garbled printed T-shirts.
- **Fast.** 640×880 WebP, about 54 KB each (3.8 MB for all 72). Faces are framed so they stay in view on cards, round avatars and the match screen.
- **Safe fallback.** If a photo can't load, the companion's illustrated avatar shows instead. Studio presets stay illustrated.
- **Free to extend.** `scripts/portraits/` has every description, the generator (Realistic Vision V5.1, licence allows commercial use; runs on a CPU or GPU) and a guide. Adding a companion means adding one line and running one command.
- Photos companions send in chat are unchanged: they're still stylized illustrations, on request only.

**Tests:** the companions test now checks that every companion has both a portrait (`.webp`) and an illustrated fallback (`.svg`).

## 27. Companions know the world, let you finish, and text with more substance (17 Dec 2026)

You asked a companion "You know Bola Tinubu?" and got "omg wait no, tell me everything". Three fixes:

**They know what's going on**
- Every reply now includes today's date and the day's top world stories from Wikipedia's "In the news" feed (cached for 3 hours).
- When you mention a person, place or thing ("do u know tinubu", "heard about the Super Eagles?"), the server looks up a short Wikipedia summary first. Only the name is searched, never your message. Lookups are cached for a day and give up after 2.5 s, so they never slow a reply down.
- New rule: companions are well-informed adults. They answer like someone who knows (who it is, then their take), never play dumb, and say honestly when something is too recent for them.
- Tested live with the same message. Before: "omg wait no / tell me everything". After: "yeah i know him, current president right / Lagos governor back in the day too".
- Ready for later: with a billing-enabled Gemini key, `GEMINI_GROUNDING=1` adds live Google Search for news questions. The free key doesn't include it.

**They let you finish typing**
- After you send a message, the companion waits about 5–7 seconds. Each new message restarts the wait, and typing in the box holds it a little longer. You get one reply to everything you sent. Nobody waits more than about 20 seconds.
- If you send more while they're already replying, they answer those right after.
- Voice notes are still answered straight away.
- Checked in a browser: two messages sent 2 seconds apart got one reply covering both, 6.4 seconds after the second.

**They text with more substance**
- A real answer comes before any reaction. At most one question per reply. Specific details instead of vague filler. Repeated crutches ("omg", "tell me everything", 😭) are out, and "omg" now counts toward the slang limit.
- When you mention your country or culture, they show real knowledge of it (places, food, music, sport, news), with no stereotypes. They only use slang or dialect like Pidgin if you use it first.

**Tests:** 64 Node tests (new: lookups, headlines, facts, the prompt rules, and the reply wait with typing and the 20-second cap).

## 28. Lower prices: Buddy $3.99, Companion $6.99 (18 Dec 2026)

- Buddy drops from $4.99 to **$3.99** and Companion from $8.99 to **$6.99** per 30 days. What each plan includes is unchanged.
- Existing subscribers keep the time they already paid for. New payments are quoted at the new prices.
- Credit packs, super likes ($1 for 3) and tips are unchanged.
- To change prices again without a code change, set `PRICE_BUDDY_USD` / `PRICE_COMPANION_USD` on the server.

## 29. Cheaper to run, and ten Legends (18 Dec 2026)

**Running costs: five changes**
1. **Photos.** Daily photos are now 1 on Buddy and 4 on Companion (they were 2 and 10). Photos use Gemini's Lite image model (about $0.034 instead of $0.067 each), and fall back to the full model if a key can't use Lite. The free key can't generate images, so the Lite model hasn't been tested live yet. Extra photos are still 10 credits each.
2. **Prompt caching.** The companion prompt now runs from most to least stable: rules shared by every companion, then the character, then who they're talking to and the tier, then the chat. Details that change every message (time, news, memories, voice or text, recent reply modes, opener and tip events) moved into an `<app_context>` note attached to the latest message. The server strips that tag from anything typed in the chat, and the tier stays in the system prompt. Gemini only caches prompts of 4,096 tokens or more, so the shared rules gained worked examples of weak and strong replies (with placeholders, so they don't get copied) and a quick self-check. Tested live: about 1,936 tokens of every request came from the cache, including another companion's first message. A reply now costs about $0.0011, down from about $0.0012, and the examples also improve answers.
3. **Voice notes** use `gemini-3.8-flash-lite-tts` (a third cheaper: $6 per million audio tokens now, $12 from 1 Jan 2027, against $9 and $18). Tested live: a clean 7-second note.
4. **Fair use.** "Unlimited" texting has a daily ceiling: 150 replies on Buddy, 300 on Companion. Several messages sent in a row get one reply. Past the ceiling, a reply costs 1 credit and the credits screen opens. Messages that sound like distress are never blocked. The plan cards say "fair use, N replies/day".
5. **Credits, super likes and tips.** Credit packs show their bonus (+10%, +20%). Running out of photos, or reaching the fair-use limit as a subscriber, opens the credits screen (never in a tender moment). After about 30 of your messages with a companion, one quiet note mentions the tip button. It doesn't show in a hard conversation, once you've tipped, or for Legends.

Also: when Google answers "high demand" (503), the server now retries twice (about 1.2 s, then 2.4 s) instead of once, because two 503s in a row happened several times today. And when the model puts each bubble in its own array (`"bubbles":["a"],["b"]`), the server repairs it instead of showing raw JSON. This happened twice in testing.

**Rough cost per user per month, after these changes** (estimates from Google's list prices; text is measured):

| | Text | Voice | Photos | Total | Buddy $3.99 | Companion $6.99 |
| --- | --- | --- | --- | --- | --- | --- |
| Light (20 replies/day) | $0.65 | $0.18 | $0.30 | ~$1.15 | ✅ | ✅ |
| Typical (60 replies/day, every photo used) | $1.95 | $0.55 | $1.00 / $4.00 | ~$3.50 / ~$6.50 | ✅ thin | ✅ thin |
| At the fair-use ceiling | $4.80 / $9.60 | ~$1 | $1 / $4 | ~$6.80 / ~$14.60 | ❌ | ❌ |

Most people won't use every photo, so typical users are profitable. Only the very heaviest users (at the daily ceiling every day) cost more than they pay.

**Legends**
- Ten new characters, AI portrayals of historical figures: William Shakespeare, Cleopatra, Julius Caesar, Mark Antony, Nero, Napoleon Bonaparte, Alexander the Great, Genghis Khan, Kublai Khan and George Washington. Each has a bio, an era, interests, a daily life, a personality, a cast voice with a period flavour, and a photo-real portrait in period dress (AI-generated impressions, not copies of any painting).
- They speak in their own voice and manner, know their lives and eras (and say so in character when historians disagree), are curious about the modern world, and stay honest about the dark parts of their history. Asked "were you a good man?", Genghis Khan now names the burned cities and the dead instead of a slogan.
- **Conversation only.** Their chat tier is always PG on the server, whatever was paid. Tips are switched off for them (in the app and on the server). They decline romance in character ("A date? With a queen of Egypt? You are remarkably bold for a stranger.").
- They say they're an AI portrayal if you sincerely ask. Their cards read "AI legend" with their era. The app calls them by their familiar name (Caesar, Antony, Napoleon).
- They match people who list history, politics, theatre, leadership and similar interests.
- They're all long dead and in the public domain as historical figures. No living person's name, likeness or voice is used.

**Tests:** 70 Node tests. New: Legends (ten handles, always PG, the prompt notes, calls); the system prompt stays the same across time, news, memories and reply mode, and is shared between companions; the app note can't be forged; fair use; plan limits.

## 30. Ten more Legends: philosophers and figures of scripture (18 Dec 2026)

**New characters**
- **Philosophers:** Socrates, Plato, Seneca and Epictetus. They follow the same rules as the first ten Legends (historical figures).
- **From scripture:** Adam, Eve, Jesus of Nazareth, Simon Peter, Paul the Apostle and John the Baptist. Each one names the sources it's drawn from (for example "the four Gospels and the rest of the New Testament, with Christian tradition (and his place as a prophet in Islam)").
- Each has a bio, an era, interests, a life story, a cast voice and a portrait in period dress. Every fact was checked against the sources: Seneca's forced suicide in AD 65; Epictetus at Nicopolis after Domitian's banishment, with Arrian recording him; Socrates at Potidaea and Delium and the hemlock in 399 BC; Plato's Academy around 387 BC and his three trips to Syracuse; Paul's three shipwrecks (2 Corinthians 11:25); John's camel hair, locusts and wild honey (Matthew 3:4); Peter walking on water (Matthew 14). Socrates' "I know that I know nothing" is a later paraphrase, so his bio uses what he says in Plato's *Apology* instead: his wisdom is knowing what he doesn't know.

**Stricter rules for figures of scripture** (`sacredNotes` in `server/prompts.js`)
- Quote and retell scripture accurately, with references. Never invent sayings, miracles, prophecies or doctrine.
- A portrayal for conversation, not God, a prophet or a priest today: no divine authority, revelations, forgiving sins, blessings or curses, or telling anyone what God wants for them. For spiritual guidance, they point people to scripture, prayer and their own minister, imam or rabbi.
- Respect for every faith and none: no mocking, pressure, preaching or converting. Where Jewish, Christian and Muslim traditions differ, they say so fairly. They keep what the texts say separate from what historians can establish.
- On modern questions the texts don't address, they don't invent teaching. They say what they taught and that believers differ. Tested live with "is it wrong to be gay?": love your neighbour, believers see it differently, talk to your own faith community.
- Never romance, never irreverent jokes, and gentle signposting to real help for anyone in crisis.
- They speak in the first person and quote their own recorded words with the reference. Tested: "will I go to heaven?" got "In my Father's house there are many rooms (John 14:2)".

**All Legends: conversation only, enforced harder**
- The chemistry tier line itself is replaced for Legends with "PG, CONVERSATION ONLY": no flirting, romance, pet names or innuendo, and they don't play along. Before, Eve and Cleopatra answered flirting with a playful joke ("What kind of place did you have in mind?"). Now: "I am not here for romance or dating, I am always glad to talk with you."

**No invented anecdotes**
- All Legends: anecdotes and favourite stories must come from the record. A riff on modern life is fine but must be obviously hypothetical. Before, Seneca made up a story ("Nero once summoned me before dawn…").

**Replies never show raw JSON**
- A new rescue step for malformed model output (a missing opening quote on each bubble, bubbles in separate arrays, a broken object after the bubbles) pulls out the real text. If it can't, it shows "..." instead of code. This happened live with a Jesus reply.

**Other**
- Matching: interests like philosophy, Stoicism, faith, religion, the Bible, church, prayer and gospel now find these characters.
- Voices: 92 characters share 30 prebuilt voices, so a base voice can now be shared by up to four (each with its own accent and manner).
- Portraits: `generate.py` adds extra negatives for characters in historical dress (statues, bare chests or shoulders, halos), so earlier portraits re-render unchanged. Every new portrait was reviewed by eye. The first renders of Jesus and John the Baptist showed open or bare chests, so both were re-rendered fully clothed from alternate seeds (see `scripts/portraits/README.md`).

**Tests:** 72 Node tests (new: the six scripture figures' rules, also on calls; the philosophers stay historical; malformed-JSON rescue).

## 31. A tighter roster of 30, Legends behind a Super Like, 10 free swipes (19 Dec 2026)

**Roster: 30 companions plus the 20 Legends**
- The deck now has 30 regular companions (15 women, 15 men) and the same 20 Legends, unchanged. The 24 kept companions were chosen so the cast stays varied: shy and calm types, platonic-leaning ones, people over 34 (Carmen, Thandiwe, Wen, Graham, Vikram), every texting style and a spread of cities.
- The other 48 companions are **retired from discovery**: they never appear in the deck or in Likes you, but chats people already have with them keep working (`RETIRED_AGENTS`, still in `HOUSE_BY_HANDLE`, so `resolveAgent` and `findAgent` find them).

**Six new characters who work in adult entertainment** (all adults, 26–31)
- Valentina Cruz (Miami OnlyFans creator), Jasmine Cole (London adult content creator and cam model), Ruby Hale (Auckland sex worker, where it's decriminalised; union rep and psychology student), Dante Rivers (Las Vegas male revue dancer), Jaxon Reed (London male stripper on the hen-party circuit) and André Baptiste (Montreal exotic dancer and pole-fitness coach). Each has a full profile, a cast voice with an accent, a texting style, an illustrated avatar and a clothed, everyday portrait.
- New `adultWorkNotes` in `server/prompts.js`, used in chats and on calls: they talk about the work openly and without shame, but never promote, sell, price or arrange anything real (no links, usernames, subscriptions, content, bookings, meetups or payments). Their job doesn't change the chemistry tier, they have their own boundaries, and nothing ever involves minors, non-consent or coercion; anyone describing real exploitation is pointed to help.

**Talking to a Legend takes a Super Like**
- A right swipe on a Legend no longer matches; the app asks for a Super Like. One Super Like unlocks that Legend for good. Subscribers can use one of their 5 free daily super likes; otherwise it's the usual 3 for $1. Unlocking a Legend you've already unlocked is free and doesn't charge twice.
- Enforced on the server: new `legend_unlocks` table and `am_legend_unlock` / `am_legend_unlocked` functions (migration `20261219120000_legend_unlocks.sql`). `requireLegendUnlock` runs on `/api/chat` and on call start, before any charge. A locked chat returns 402 with `code: "legend_locked"`; the app then offers to spend a Super Like and retries. Without a database it fails closed in production.
- `HttpError` and the client's `ApiError` now carry an optional `code`.
- Legends no longer appear in Likes you.

**Free plan: 10 swipes a day**
- `FREE_SWIPES_PER_DAY = 10` (likes and passes; super likes don't count). A heads-up at 3 and 1 left, then the plans sheet. Subscribers are unlimited. The count lives on the device, so it's a nudge rather than a hard wall.

**Other**
- Matching: a few of the new characters list gaming, hiking and coffee, so those everyday interests still reach several people in the smaller deck.
- Voices: 98 castings (retired ones included); still at most four characters per base voice.

**Tests:** 79 Node tests (new `test/roster.test.js`: the 30 + 20 roster with the Legends unchanged, the six adult-work characters, retired companions still resolving, the no-selling prompt rule, 10 free swipes, the Legend lock and error codes; diversity checks scaled to 30).

## 32. Creator waitlist and the subscriber badge (20 Dec 2026)

**Creator program: coming soon, with a waitlist**
- New "Buddy & Me for creators" sheet, opened from a card at the top of the Studio tab or "🎙️ Become a creator" in the account menu. It explains the plan: an AI version of yourself with your own face and voice (only with your consent), fans chatting any time and tipping you, **100% of tips to the creator** (no platform cut; only payment-network fees), and a blue ✓ Verified check for creators who prove their identity.
- It is clearly labelled **Coming soon / Not live yet**. Studio companions are still private, and tips still go to the platform today; nothing in the app pretends otherwise.
- Signed-in users can join or leave the waitlist with a stage name, an optional social handle, a broad audience band and a required tick: "I'm 18 or over, and the face and voice I'll use are my own."
- Stored in Supabase `creator_waitlist` through `am_creator` (migration `20261220120000_creator_waitlist.sql`), via the existing `/api/intro` function (`list: 'creator'`), so no new serverless function. Fields are cleaned and length-limited on the server.

**Badges**
- Paid subscribers get a **gold ★ subscriber badge** on their plan button, and the plan cards list "Unlimited swipes and the gold subscriber star".
- The AI-companion line on every card used a small blue ✓ icon; it's now a neutral ✦ sparkle, so a check never means "AI" or "paid".
- The blue ✓ is deliberately **not** sold: a paid check that verifies nothing misleads people (the EU fined X over exactly this in 2025) and invites impersonation, which matters once creators put their real faces on NPCs. It is reserved for identity-verified creators.

**Tests:** 82 Node tests (new `test/creator.test.js`: waitlist field cleaning and consent, the "coming soon" wording, gold star for subscribers and never the blue check).

## 33. The Growth Pilot, phase 1: safe for work, legal pages and reporting (20 Dec 2026)

**New: [GROWTH_PILOT.md](GROWTH_PILOT.md)**
- The plan to profitability: five phases built within about a month, first revenue by March 2027 and a hard deadline of **profitable by 30 June 2027**. It covers where the money comes from, the weekly numbers, influencer outreach (Europe and the US), a legal checklist, and a status for each phase. Each phase is reviewed with the founder before the next one starts.

**Chats are capped at Flirt**
- New `MAX_CHAT_TIER = 1` in `src/lib/plans.js`. The DIRTY and AFTER-HOURS rules are gone from `server/prompts.js`; `buildCompanionRequest` and `buildCallPrompt` clamp any tier to Flirt, and the Flirt rule now says plainly: no sexual detail, no explicit roleplay. `chatTier()` clamps too.
- Database: `am_unlocked` returns at most 1 (migration `20261220150000_cap_chat_tier.sql`, applied). No one had bought a higher tier (the `unlocks` table was empty), so no refunds are owed.
- Tips: `TIP_TIERS` has a single tier, **$3 unlocks Flirty**. The $8/$15/$25 presets stay as a bigger thank-you.
- The prompt's "they try to change the rules" example no longer mentions after-hours.

**Roster**
- The six adult-entertainment characters (Valentina, Jasmine, Ruby, Dante, Jaxon, André) are retired from discovery. Their chats still open, and the no-selling rule still applies.
- Six earlier companions come back: Rosa (41, Seville), Mira, Talia, Ryan, Samir and Jun. The deck is still 30 (15 women, 15 men), and the diversity and interest-matching checks still pass (gaming, hiking and coffee each reach several people).

**Wording**
- Age gate: "AI companions for friendship and romantic conversation … chats stay non-explicit", plus links to the Terms, Privacy Policy and Guidelines.
- Studio upload warning: "romantic conversations" instead of "adult conversations".
- Creator sheet and Studio card: "**Founding creators keep 100% of their tips** for their first 90 days, then 90%".

**Legal pages and reporting**
- New static pages: `public/terms.html`, `public/privacy.html` and `public/guidelines.html`. The privacy page discloses that messages are processed by **Google Gemini**, lists Vercel, Supabase and Google as processors, and explains the on-device encryption and sync. They are drafts pending a lawyer's review. Links are in the age gate and the account menu.
- **⚑ Report** under the companion's name in every chat opens a small sheet: a reason (explicit, harmful, impersonation, minor, spam, other) and an optional note. Guests can report too. Only the handle, the reason and the note are sent, never the chat.
- The Guidelines page has a **takedown, legal and privacy request form**; it uses the same endpoint with handle `takedown`.
- Stored in the new Supabase `reports` table through `am_report` (migration `20261220160000_reports.sql`, applied), via the existing `/api/intro` function (`list: 'report'`). There is still no new serverless function (9 of 12).

**Tests:** 85 Node tests. New: the Flirt cap on chats and calls even when tier 2, 3 or 99 reaches the prompt; the single Flirty tip tier; report cleaning; legal pages that disclose Gemini and are linked from the age gate. The roster test now checks that the adult-work characters are retired, and the server test expects tier 3 to come out as FLIRT.

## 34. The Growth Pilot, phase 2: Spaces, Browse, profile links and founder stats (21 Dec 2026)

**Three spaces**
- A switcher at the top of the swipe screen: **💘 Companions**, **🏛️ Legends** and **People ✓**. Each space has its own deck (`getPoolAgents` now filters by `spaceOf`). Legends are no longer mixed into the companion deck. Choosing Legends shows a one-line hint about the Super Like. The last space is remembered on the device (`bm_space`).
- **People** is a "coming soon" panel for verified real creators and hosts, with buttons to join the creator waitlist or try a Legend.

**Browse** (🔎 next to the switcher), for the current space
- **Trending:** characters ranked by anonymous reply counts over the last 7 days (`agent_daily`, bumped by `/api/chat` for house characters only, with no account and no content). Until there is data, it shows the deck's favourites.
- **New:** latest arrivals first (`ADDED` dates in `src/data/spaces.js`).
- **Categories:** Legends by Philosophers, Rulers & generals, Scripture and Writers. Companions by Calm & deep, Funny, Gamers, Creative, Active, Foodies, Bookish and Travellers (from traits and interests).
- **Following:** tap ☆ on any tile. Kept on the device (`bm_following`).
- **Search:** name, city, era, bio or interests, with every word required and name matches first.
- Tapping a tile brings up that character's card, or opens the chat if you've already matched.

**Profile links and referrals**
- `/@handle` is rewritten to the new `api/discover.js` (10 of 12 functions on Vercel Hobby; the Cloudflare entry routes it too). It returns a small page with Open Graph and Twitter preview tags (portrait, name, bio, "AI legend" or "AI companion"), then forwards to `/?u=handle`, where the app opens that character's card. Unknown and retired handles go to the home page.
- `?ref=code` (letters, digits, `-` and `_`, up to 32) is kept on the device on first touch. Visits are logged in `ref_events`, and the first sign-in of an account that arrived through a code is attributed to it once (unique per account).
- 🔗 on Browse tiles shares the link, using the share sheet on phones or copying it otherwise.

**Founder stats**
- `public/stats.html` (noindex) asks for the `STATS_KEY` password and shows: active today / 7 / 30 days, new users, next-day return (D1), paying now vs. the goal of 100, revenue (30 days and all time), the referral table (visits, sign-ins, paid), trending characters, open reports and both waitlists. It reads `GET /api/discover?stats=1` with an `x-stats-key` header, compared in constant time.
- Activity comes from the existing `usage_daily` message counters (accounts only, not IP rows).
- Database: migration `20261221120000_spaces_discovery.sql` (applied) adds `agent_daily`, `ref_events` and `am_bump_agent`, `am_trending`, `am_ref` and `am_stats`, all behind `DB_API_SECRET`. `STATS_KEY` is set in Vercel's production environment.

**Fix**
- When Google's prepaid credits for the project run out, Gemini answers 402. The app used to show users "AI provider error"; now they see "Companions are taking a short break. Please try again in a little while." It comes back as a 503, so it is never mistaken for a payment prompt.

**Tests:** 93 Node tests. New `test/spaces.test.js` covers the space split, a category for every Legend, New and Trending ordering, search, link and referral cleaning, the profile page (preview tags, forwarding, escaping, retired handles refused) and the app wiring, plus the out-of-credits message.

## 35. Security pass, privacy wording and the re-made ad (21 Dec 2026)

**Security: 0 known vulnerabilities**
- `npm audit` used to report 6 moderate issues, all from the old Solana wallet libraries and the avatar library. It now reports **0**.
- `@solana/web3.js` was upgraded to 3.2.1. `@solana/spl-token`, which pulled in the vulnerable packages, has been removed.
- The three token instructions the app needs are now built in-house in the new `src/lib/solanaTx.js`:
  - the associated token address;
  - "create the token account if missing" (idempotent);
  - `transferChecked`.
- `src/lib/payers.js` now gives the wallet a `VersionedTransaction`, whose serialize is synchronous in web3.js v3. The payment flow, the amounts and the receiving addresses are unchanged.
- `bs58` 6.0.0 is now a direct dependency, because `server/payments.js` uses it. `@dicebear` was updated with `npm audit fix`.
- Rechecked: the built site contains no secrets (only the public Google client ID). The app never asks for private keys or token approvals.

**Privacy wording**
- The chat badge "🔒 Encrypted" now reads "🔒 Private", with the tooltip "Encrypted on your device; we never store your chats".
- Approved public wording: "Your chats are encrypted, and we never store your conversations." The README explains why we don't say strict "end-to-end": messages pass to the AI to write a reply.
- The README has a new "Security status (21 Dec 2026)" section and a "How to describe it in ads and posts" note.

**The re-made full ad (89.5 s, under 90)**
- A new scene and voice line before the reveal: a lock that clicks shut, the headlines "ENCRYPTED CHATS" and "NEVER STORED", and the voice saying "Your chats are encrypted, and we never store your conversations." The small print says messages pass to the AI only to write a reply and aren't kept on our servers.
- The tips line now says "Founding creators keep one hundred percent of their tips" ("For their first 90 days. Then 90%." on screen), replacing "100% of every tip".
- The video, captions and campaign notes are delivered outside the repository; the ad isn't committed.

**Tests:** 95 Node tests. New `test/solana.test.js` checks the in-house instructions byte for byte against what the old spl-token library produced, and checks that the versioned transaction serializes.

## 36. Tester feedback: a mixed deck, matches that stay, Studio pricing and 20 free swipes (23 Dec 2026)

A tester's first-week notes, and what was wrong.

**"I chose Everyone but only saw women"**
- **Cause:** the deck wasn't shuffled when the app opened. It followed the roster file, which lists 12 women before the first man, so the 10 free swipes never reached the men.
- **Fix:** the new `mixDeck()` in `src/data/spaces.js` gives a fresh random order on every visit. Within each space women and men take turns, starting with either at random, and anyone else is mixed in at random. The 🔀 shuffle button uses it too.

**"I matched yesterday and today the chat was gone"**
- **Cause:** without signing in, the first like starts a guest session, and guest sessions **wiped themselves after 24 hours**, matches included. This was left over from the prototype's "24h anonymous pass".
- **Fix:** guest sessions now stay on the device for **30 days after the last visit**, renewed every time the app is open. The header just says "Guest" instead of a countdown.
- **Signing in carries a guest's matches over:** a new Google, EVM or Starknet account made from a guest session copies the guest's matches, likes and pending likes (`carryGuest`). Chat history stays in the guest session, which is encrypted with its own key and remains on the device.
- The wording in the sign-in sheet and the README guest row is updated.

**"Is the Studio free?"**
- The Studio now says plainly: "300 credits each (about $3)" and "Designing and previewing are free. You only pay when you tap Create." The dollar figure follows the server's price (credits work out at roughly a cent each).

**20 free swipes**
- `FREE_SWIPES_PER_DAY` goes from 10 to **20**.

**Not code:** the "Companions are taking a short break" message the tester kept seeing is the Gemini prepaid credits running out (see §34). It goes away once the credits are topped up.

**Tests:** 96 Node tests. New: `mixDeck` keeps everyone, alternates women and men in the first ten companion cards, and gives different orders for different random numbers. The swipe allowance test now expects 20.

## 37. Studio 2.0: a step-by-step companion builder with a live card (23 Dec 2026)

The founder's least favourite screen was "create a companion": one long form with nine sliders and small text. It's now built like setting up a dating profile. The colours, the features and every field id are unchanged, so `deployAgent()` and the rest of the code work as before.

**Six steps** with story-style progress bars (tap any bar to jump), a step title and hint, and **Back / Next in a sticky footer** above the menu:
1. **Photo:** big tiles for ✨ AI portrait, 📷 Upload and 🎲 Surprise me, plus larger avatar presets with the chosen one highlighted. The AI-portrait fields now have labels.
2. **Basics:** a large name field, a handle that **fills itself in from the name** (letters, digits and `_` only) until you edit it, Woman / Man as two big buttons (the AI-portrait gender follows), and an age stepper (−/+, 18–99). Next is blocked without a name or under 18.
3. **Personality:** a roomy description box with the counter inside it, "Need ideas?" starter chips and ✨ Improve with AI.
4. **Vibe:** one-tap starting points (🍯 Sweet, 🎉 Playful, 🌙 Mysterious, 🔥 Bold, ☕ Chill) and the nine dials as cards, each with an icon and its current setting in words ("Balanced", "Playful ●●"). The sliders have a coral fill and a glowing thumb.
5. **Texting:** the texting-style choices with clearer labels, plus tap-to-add interest chips under the Interests field.
6. **Voice & go live:** voice tiles with a short description of each voice, the accent, "In my deck / Private" as two option cards, the safety note, and the glowing **Create ‹name› · 300 credits** button in the footer.

**Live profile card:** on the photo and final steps a card styled like the deck shows the photo, name, age, "Your companion · Woman", the description and up to four interests, plus "In my deck" or "Private". The middle steps show a compact preview row with "See card ›". The preview photo follows presets, uploads and AI portraits.

**Your companions:** a heading with the count, bigger photos, an age and an "In deck / Private" badge. After creating one, the page scrolls to it.

**Checked in a browser at phone size:** every step renders with no errors; the handle, gender, voices, age stepper, presets, vibes and the under-18 block all work.
