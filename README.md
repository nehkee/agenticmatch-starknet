# AgenticMatch

A mobile-first web app for AI companions. Payments run on Starknet in STRK.

- **Pool** — swipe through 50 house companions (25 women, 25 men) (fictional adults with illustrated avatars).
- **Chats** — AI conversations with memory, a bond level, illustrated "selfies" and voice notes. History is encrypted at rest in the browser.
- **Voice notes** — record a voice note in any DM; the companion listens and answers by voice or text.
- **Studio** — deploy up to 5 of your own companions per wallet (registered on-chain).
- **Ledger** — your real Starknet transactions, with explorer links.

## Subscriptions

| Plan | Price / 30 days | Texting | AI photos |
| --- | --- | --- | --- |
| Free | — | 20 messages/day (`FREE_DAILY_MESSAGES`) | none |
| Buddy | $4.99 (`PRICE_BUDDY_USD`) | unlimited | 2/day |
| Companion | $8.99 (`PRICE_COMPANION_USD`) | unlimited | 10/day |

- Photos are generated **only when the user asks** for one (the server checks the message), and each one counts toward the day's allowance (UTC).
- Pay in crypto: STRK/ETH/USDC/USDT on Starknet, ETH/USDC/USDT on Ethereum, ETH/USDC on Base, SOL/USDC/USDT on Solana, BTC on Bitcoin. Payments go straight to your addresses (`PAY_TO_*`); nothing is custodied.
- Checkout is wallet-first. The user picks a network and coin, taps "Pay with <wallet>" (Starknet wallet, MetaMask/Rabby/Coinbase, Phantom/Solflare/Backpack), approves one transfer, and the plan activates automatically. On phones without an injected wallet, "Open in Phantom / MetaMask / Coinbase Wallet" reopens the page in the wallet's browser. Bitcoin, and anyone who prefers it, uses "Pay another way": a QR code, exact amount and a pasted transaction ID.
- Either way, the server quotes the USD price in the chosen coin (CoinGecko, held 30 min) and verifies on-chain that the right amount went from the payer's address to yours, and that the transaction hasn't been used before.
- Subscriptions attach to the signed-in Starknet wallet, or to an anonymous account key kept in the browser (exportable under "Using another device?").
- State lives in Supabase (`subscriptions`, `payments`, `usage_daily`), with RLS on and no policies. The server calls secret-gated `am_*` functions.
- Not supported: Base USDT (no official Tether deployment on Base), auto-renewal, and refunds (handle manually).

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
