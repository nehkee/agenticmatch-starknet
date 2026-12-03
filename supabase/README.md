# Database (Supabase)

All tables are private (row-level security on, no policies). The API calls `SECURITY DEFINER`
functions named `am_*` with the publishable key plus `DB_API_SECRET`; each function first checks
the SHA-256 of that secret (`am_check_secret`).

Migrations in `migrations/` are applied in filename order. The first two (`subscriptions_and_usage`,
`credits_and_calls`) were applied to the project before this folder existed. The later files
replace or extend every function those defined that is still in use.
