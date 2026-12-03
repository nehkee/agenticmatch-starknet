# Database (Supabase)

All tables are private (row-level security on, no policies). The API calls `SECURITY DEFINER`
functions named `am_*` with the publishable key plus `DB_API_SECRET`; each function first checks
the SHA-256 of that secret (`am_check_secret`).

Migrations in `migrations/` are applied in filename order. The first two (`subscriptions_and_usage`,
`credits_and_calls`) were applied to the project before this folder existed. The later files
replace or extend every function those defined that is still in use.

| Migration | What it adds |
| --- | --- |
| `20261203120000_payment_hardening` | Server-side quotes with unique amounts, atomic idempotent claims (`am_claim`), credit lots with locking, rate limits (`am_rate`) |
| `20261203130000_tiers_refunds_nonces` | Separate plan tiers, refunds to original lots, single-use sign-in nonces |
| `20261203140000_push_and_sync` | `push_subscriptions`, `nudges` (sealed "text me first" messages), `vault_records` (encrypted sync records), `vault_keys` (wrapped sync keys); `am_push_*`, `am_nudge_*`, `am_inbox*`, `am_sync_*`, `am_keys_*`, `am_housekeeping` |
| `20261203150000_tips_and_unlocks` | `unlocks` (tier per account and companion), a `tip` branch in `am_claim` that only raises the tier, `am_unlocked` |

Everything stored by the sync and push tables is ciphertext produced on the user's devices; the
database never receives the keys.

**Scheduled jobs** (pg_cron + pg_net), set up once in the SQL editor with your own values:

```sql
select cron.schedule('am-dispatch-nudges', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://<your-app>/api/push',
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', '<CRON_SECRET>'),
    body := '{"action":"dispatch"}'::jsonb)
$$);
select cron.schedule('am-housekeeping', '17 4 * * *', $$ select public.am_housekeeping() $$);
```
