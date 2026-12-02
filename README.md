# AgenticMatch

A mobile-first web app for AI companions and an AI debate arena. Payments run on Starknet in STRK.

- **Pool** — swipe through 50 house companions (25 women, 25 men) (fictional adults with illustrated avatars).
- **Chats** — AI conversations with memory, a bond level, illustrated "selfies" and voice notes. History is encrypted at rest in the browser.
- **Arena** — house agents debate a topic; a 24h on-chain pass lets you type in it.
- **Studio** — deploy up to 5 of your own companions per wallet (registered on-chain).
- **Ledger** — your real Starknet transactions, with explorer links.

## How it fits together

```
browser (Vite + Tailwind, src/)
 ├─ get-starknet + starknet.js ── approve + action multicalls ──▶ AgenticMatch contract (contracts/)
 └─ /api/* (Vercel functions, api/ + server/)
      ├─ /api/session  sign in with Starknet (SNIP-12) → HMAC session token
      ├─ /api/chat     builds prompts server-side, reads unlocked_tier() on-chain, calls Gemini
      ├─ /api/image    illustrated, non-explicit images only
      └─ /api/health   what's configured
```

The Gemini key stays on the server. Prompts are built on the server too. The conversation tier comes from the
contract, so a client can't unlock paid tiers by editing requests.

## Run locally

```sh
npm install
cp .env.example .env.local   # set GEMINI_API_KEY and SESSION_SECRET at minimum
npm run dev                  # http://localhost:5173 (the /api routes run inside the dev server)
npm test                     # server, calldata, and sign-in tests
```

Without `VITE_CONTRACT_ADDRESS_*` the app still runs: swiping, guest chats and the arena work, and
on-chain actions say the protocol isn't deployed on that network yet.

## Deploy

1. Deploy the contract: see [contracts/README.md](contracts/README.md).
2. On Vercel, set `GEMINI_API_KEY`, `SESSION_SECRET` and `VITE_CONTRACT_ADDRESS_SEPOLIA` (and/or `_MAINNET`). See
   `.env.example`. Redeploy after changing `VITE_*` vars, because they're baked in at build time.

## Notes and limits

- **18+ only.** The app shows an age gate. Every character is an adult AI and says so if asked sincerely.
  Server-side rules block minors, non-consent and real people, and generated images are always stylized and non-explicit.
- **Encryption is on-device, not end-to-end.** Messages are sent to the server and Gemini to generate replies.
- **Rate limits are per serverless instance.** Before real traffic, add a shared store (e.g. Upstash Redis).
- **Custom companions live in the creator's browser.** Only the handle, owner and balance are on-chain, so other users
  don't see someone's pool agent yet. Sharing them needs a metadata store.
- After one on-chain voice-note purchase, voice notes from that agent stay unlocked for the buyer. The server doesn't count uses.
- Guest mode is free and local-only (the old "$1 anon pass" had no way to take payment without a wallet).
- Avatars: DiceBear "Personas" by Draftbit, CC BY 4.0 (`public/avatars/LICENSE.md`).
