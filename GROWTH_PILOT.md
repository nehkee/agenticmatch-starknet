# The Growth Pilot

The plan that takes Buddy & Me from a working app to a **profitable** one.

- **Started:** 20 December 2026
- **Build target:** every phase built within about **one month** (by late January 2027)
- **First revenue expected:** by March 2027
- **Hard deadline: profitable by 30 June 2027** (sooner if we can)
- **Rule:** each phase is reviewed with the founder before the next one starts. Nothing moves to the next phase without a go-ahead.

| Phase | What | Target | Status |
|---|---|---|---|
| 1 | Clean up: safe for work, legal pages, reporting | Week 1 (by 27 Dec 2026) | ✅ Built (20 Dec 2026), user actions pending |
| 2 | Spaces: Companions, Legends, People | Week 2 | ✅ Built (21 Dec 2026) |
| 3 | Public figures: verified creators, Fan Pass, payouts | Weeks 2–3 | Planned |
| 4 | Teachers and coaches (adults only) | Week 3 | Planned |
| 5 | Growth: creator links, referrals, partnerships | Week 4, then ongoing | Planned |

---

## What "profitable" means

Running costs today are small: Vercel Hobby (free), Supabase free tier, and Google Gemini (pay as you go once billing is on). The first fixed costs are a paid Gemini key and, later, a domain and Vercel Pro.

| Milestone | Roughly |
|---|---|
| Covers Gemini + hosting | ~25 paying subscribers |
| **100 paying subscribers** (≈ $400–700/month) | ~3,500 monthly active users at a 2–5% conversion |
| Profitable with a creator program | 5–10 creators who each bring their own fans |

**Numbers we watch every week:** D1 and D7 retention, free → paid conversion (target 2–5%), revenue per paying user, Gemini cost per active user, and how many new users each creator or influencer brings.

## Where the money comes from

1. **Subscriptions:** Buddy $3.99 and Companion $6.99 per 30 days; an annual plan ($29.99) in Phase 5.
2. **Credits:** voice calls, extra photos, Super Likes and Legend unlocks.
3. **Tips:** today they go to the platform. With creators: we keep **10%**, except **founding creators keep 100% for their first 90 days**.
4. **Fan Pass** (Phase 3): a monthly pass to a creator's AI; the creator keeps ~70%, we keep ~30%.
5. **Host plan** (Phase 4): $9.99/month for teachers and coaches ("office hours 24/7").
6. **Later:** school licences (separate product) and brand partnerships.

## Influencer outreach (founder, starting now)

Small creators with **global** audiences, mainly in **Europe and the US**, not only the Nigerian market. One real person talking about the app on a stream can be enough.

- Target: streamers, podcasters, TikTok and YouTube creators with 5k–100k engaged followers (gaming, history, self-improvement, faith, comedy, study).
- Offer: free Companion plan, their own link, and a founding-creator spot (100% of tips for 90 days) once Phase 3 is live.
- Hooks that work on camera: "I asked Socrates about my breakup", "Napoleon roasts my career plan", "a companion that actually texts back".
- Keep it clean: Legends and friendly companions in every clip; never anything explicit.
- Log who you contacted, the reply and any link clicks, so we can see what works.

---

## Phase 1: Clean up (✅ built 20 Dec 2026)

Make the app safe for work so it can be advertised, paid for with cards and shown by creators.

**Done in the app**
- [x] Chats capped at **Flirt**; the DIRTY and AFTER-HOURS tiers are removed (`MAX_CHAT_TIER = 1`), enforced in the server prompts, `chatTier()` and the database (`am_unlocked` returns at most 1).
- [x] Tips: only one tier, **$3 unlocks Flirty**; bigger tips are just a bigger thank-you.
- [x] The 6 adult-entertainment characters retired from discovery (old chats still open). Six earlier companions returned (Rosa, Mira, Talia, Ryan, Samir and Jun: three women, three men), so the deck stays at 30 (15 women, 15 men).
- [x] Age gate: "friendship and romantic conversation … chats stay non-explicit".
- [x] Creator wording: "founding creators keep 100% of their tips for their first 90 days, then 90%".
- [x] **Terms of Service**, **Privacy Policy** (discloses Google Gemini processing) and **Community Guidelines**, linked from the age gate and the account menu. Drafts, pending a lawyer's review.
- [x] **⚑ Report** in every chat (no sign-in needed) and a **takedown / privacy request form** on the Guidelines page, stored in Supabase `reports`.
- [x] README and CHANGELOG (§33) updated.

**Founder actions (the app can't do these)**
- [ ] **Google sign-in:** in Google Cloud Console → APIs & Services → Credentials → the OAuth client, add `https://buddyandme.vercel.app` to *Authorized JavaScript origins*. Save, wait a few minutes, then ask Claude to re-test.
- [ ] **Turn on Gemini billing** (Google AI Studio → API key → set up billing). The free tier allows only a handful of voice notes and no photos for the whole app.
- [ ] **Register the business with the CAC** (needed for Paystack, payouts and contracts).
- [ ] **Buy the domain** (buddyandme.app) when there's budget, then a support email on it.
- [x] Re-record the ad's "100% of every tip" line as "Founding creators keep 100% of their tips". Done 21 Dec 2026; the re-made 89.5 s ad also adds "Your chats are encrypted, and we never store your conversations." (CHANGELOG §35).

## Phase 2: Spaces (✅ built 21 Dec 2026)

- [x] **Three spaces** on the swipe screen: 💘 Companions (18+, friendly to flirty), 🏛️ Legends (PG, a Super Like to talk) and People ✓ (verified humans, coming soon, linking to the creator waitlist). Legends now have their own deck instead of being mixed in with the companions.
- [x] **Browse** (🔎) in each space: Trending (last 7 days, anonymous counts), New, Categories, Following (☆, on the device) and Search.
- [x] **Profile links:** `buddyandme.vercel.app/@socrates`, with a preview card for WhatsApp and X. They open the app on that character.
- [x] **Influencer tracking:** add `?ref=theirname` to any profile link. Visits, sign-ins and payments per code show on the stats page.
- [x] **Founder stats** at `/stats.html` (password: `STATS_KEY` in Vercel → Settings → Environment Variables): daily active users, new users, next-day return, paying subscribers vs. the goal of 100, revenue, referral codes, trending characters, reports and waitlists.

**How to use it for outreach:** give each influencer a link with their own code, for example `buddyandme.vercel.app/@socrates?ref=anna`, and watch the Referral table on the stats page.

## Tester feedback (23 Dec 2026)

- [x] "Everyone" showed only women: the deck is now randomised on every visit, with women and men taking turns.
- [x] Matches vanished the next day: guest sessions now last 30 days after the last visit, and signing in carries matches over.
- [x] The Studio says what it costs (about $3 per companion; designing is free).
- [x] 20 free swipes a day (was 10).
- [ ] Chats show "taking a short break" until the Gemini prepaid credits are topped up (founder, this weekend).
- [x] The interface: the founder picked the companion builder as the weakest screen. It is now **Studio 2.0**, a six-step builder with a live profile card (CHANGELOG §37). Ask the tester which screen to do next.

## Phase 3: Public figures

- Hand-onboard the first 5–10 creators.
- ID verification earns the blue ✓.
- Signed consent and likeness agreement.
- Persona builder with a "never say" list, plus a test chat before going live.
- Clear AI disclosure on every creator profile: "AI version of X, approved by X" (EU AI Act).
- Free sample messages, then Fan Pass (we keep ~30%), tips (we keep 10%; founding creators 0% for 90 days) and credits.
- Weekly payouts (USDC or Paystack) and a creator dashboard: fans, messages, earnings.
- **Card payments through a Merchant of Record**, which handles card security (PCI), VAT and sales tax, and pays out outside the US:
  1. Register the business with the CAC, and open a USD domiciliary account or a Payoneer account.
  2. Apply to **Dodo Payments** first. Use **Paddle** as the alternative and **Flutterwave** as the backup. Avoid Lemon Squeezy, which no longer takes new non-US sellers easily.
  3. Create the products: the $3.99 and $6.99 plans and the $3 Flirty tip.
  4. Claude builds the hosted checkout and a signed webhook into the existing claim path. Card details never touch our servers.
  5. Test in sandbox mode, then go live.

## Phase 4: Teachers and coaches (adults only)

- **Adults first:** lecturers, tutors, coaches, mentors, pastors.
- **Host plan** at $9.99/month, sold as "office hours 24/7".
- School-age students only in a **separate product** later ("Buddy & Me Classroom"), under COPPA, FERPA, the UK Children's Code, GDPR-K and the Nigeria NDPA 2023, with school oversight.
- **Minors are never mixed into the companion app.**

## Phase 5: Growth

- Creator links and referrals (invite a friend → a free week for both).
- TikTok and Reels clips of Legends.
- Partnerships with universities, churches and gyms.
- Annual plan ($29.99).
- Weekly metrics review against the targets above.

---

## Legal checklist

- [ ] CAC business registration
- [x] Terms, Privacy Policy and Community Guidelines (drafts)
- [ ] Lawyer review of the legal pages
- [x] AI disclosure (characters are labelled AI; the companion never claims to be human when sincerely asked)
- [ ] Likeness consent agreement for creators (Phase 3)
- [ ] ID verification for creators (Phase 3)
- [x] Reporting and takedown channel
- [ ] Data export and delete on request: handled by hand via the request form for now, self-serve later
- [ ] Payout tax handling (Phase 3)
- [x] No explicit content
- [x] Dependency security: `npm audit` at 0 known vulnerabilities (21 Dec 2026)
- [ ] Security review before card payments go live (Phase 3)
- [x] No minors in the companion app; schools only in a separate product
