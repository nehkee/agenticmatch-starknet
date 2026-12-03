-- Payment hardening.
--  * Quotes are stored server-side and every open quote for a chain+asset has a UNIQUE amount,
--    so an on-chain payment can only ever match the one quote it was made for. Someone watching
--    the merchant address can't claim another person's payment with a quote of their own.
--  * Claims are one atomic step: record the tx (once per chain), mark the quote used, then extend
--    the plan / grant credits (incl. plan bonus credits). A retry of the same claim is idempotent.
--  * Credit spending locks the lots before checking the balance (no overspend under concurrency).
--  * One live call per account at a time; call blocks are continued explicitly.
--  * Shared (database) rate limits, so limits hold across serverless instances.

create table public.quotes (
  id uuid primary key,
  account_id text not null,
  product text not null,
  usd numeric(12, 2) not null,
  chain text not null,
  asset text not null,
  amount numeric(78, 0) not null check (amount > 0),
  pay_to text not null,
  payer text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  claimed_tx text,
  claimed_at timestamptz
);
create index quotes_amount_idx on public.quotes (chain, asset, amount, created_at desc);
create index quotes_account_idx on public.quotes (account_id, created_at desc);
alter table public.quotes enable row level security;

create table public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (key, window_start)
);
alter table public.rate_limits enable row level security;

alter table public.payments add column if not exists quote_id uuid;
alter table public.calls add column if not exists continued_by uuid;

-- Shared fixed-window rate limit. True if this hit is within the limit.
create or replace function public.am_rate(p_secret text, p_key text, p_window_seconds integer, p_limit integer)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_count integer;
begin
  perform public.am_check_secret(p_secret);
  insert into public.rate_limits as r (key, window_start, count) values (p_key, v_start, 1)
  on conflict (key, window_start) do update set count = r.count + 1
  returning count into v_count;
  return v_count <= p_limit;
end;
$$;

-- Creates a quote whose amount (p_base + n * p_step) is unique among this chain+asset's quotes
-- of the last p_unique_seconds (longer than any quote's payment window). Returns the amount.
create or replace function public.am_quote_create(
  p_secret text, p_id uuid, p_account text, p_product text, p_usd numeric, p_chain text, p_asset text,
  p_base numeric, p_step numeric, p_pay_to text, p_payer text, p_ttl_seconds integer, p_unique_seconds integer
) returns numeric
language plpgsql security definer set search_path = ''
as $$
declare
  v_n integer;
  v_amount numeric;
begin
  perform public.am_check_secret(p_secret);
  if p_base <= 0 or p_step <= 0 then raise exception 'bad amount'; end if;
  -- Serialise quote creation per chain+asset so two quotes can never pick the same amount.
  perform pg_advisory_xact_lock(hashtextextended('am_quote:' || p_chain || ':' || p_asset, 0));
  select n into v_n from generate_series(1, 5000) n
   where not exists (
     select 1 from public.quotes q
      where q.chain = p_chain and q.asset = p_asset
        and q.amount = p_base + n * p_step
        and q.created_at > now() - make_interval(secs => p_unique_seconds))
   order by n limit 1;
  if v_n is null then raise exception 'quote capacity reached' using errcode = 'P0001'; end if;
  v_amount := p_base + v_n * p_step;
  insert into public.quotes (id, account_id, product, usd, chain, asset, amount, pay_to, payer, expires_at)
  values (p_id, p_account, p_product, p_usd, p_chain, p_asset, v_amount, p_pay_to, p_payer,
          now() + make_interval(secs => p_ttl_seconds));
  return v_amount;
end;
$$;

-- Claims a quote with a verified transaction. p_kind: 'plan' (extends p_product by p_days and
-- grants p_credits bonus) or 'pack' (grants p_credits). Credits expire after p_credit_days.
create or replace function public.am_claim(
  p_secret text, p_quote uuid, p_accounts text[], p_tx text, p_paid numeric,
  p_kind text, p_days integer, p_credits integer, p_credit_days integer, p_amount_display text
) returns table (tier text, expires_at timestamptz, credits integer, already boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  q public.quotes%rowtype;
  v_start timestamptz;
  v_tier text;
begin
  perform public.am_check_secret(p_secret);
  select * into q from public.quotes where id = p_quote for update;
  if q.id is null then raise exception 'unknown quote' using errcode = 'P0002'; end if;
  if not (q.account_id = any(p_accounts)) then raise exception 'wrong account' using errcode = '42501'; end if;
  if q.claimed_tx is not null then
    if q.claimed_tx = p_tx then
      return query select s.tier, s.expires_at, 0, true from (select 1) x
        left join public.subscriptions s on s.account_id = q.account_id;
      return;
    end if;
    raise exception 'quote already used' using errcode = 'P0003';
  end if;
  if p_paid <> q.amount then raise exception 'amount mismatch' using errcode = 'P0004'; end if;

  -- Each transaction counts once per chain (primary key), across plans and packs.
  insert into public.payments (chain, tx_hash, account_id, tier, asset, amount, usd, payer, quote_id)
  values (q.chain, p_tx, q.account_id, q.product, q.asset, p_amount_display, q.usd, q.payer, q.id);
  update public.quotes set claimed_tx = p_tx, claimed_at = now() where id = q.id;

  if p_kind = 'plan' then
    if q.product not in ('buddy', 'companion') then raise exception 'bad tier'; end if;
    select greatest(s.expires_at, now()),
           case when s.tier = 'companion' and s.expires_at > now() then 'companion' else q.product end
      into v_start, v_tier
      from public.subscriptions s where s.account_id = q.account_id for update;
    if v_start is null then
      v_start := now();
      v_tier := q.product;
    end if;
    insert into public.subscriptions as s (account_id, tier, expires_at, updated_at)
    values (q.account_id, v_tier, v_start + make_interval(days => p_days), now())
    on conflict (account_id) do update
      set tier = excluded.tier, expires_at = excluded.expires_at, updated_at = now();
    if p_credits > 0 then
      perform public.am_credit_grant(p_secret, q.account_id, p_credits, 'bonus_' || q.product, p_tx, p_credit_days);
    end if;
  elsif p_kind = 'pack' then
    perform public.am_credit_grant(p_secret, q.account_id, p_credits, q.product, p_tx, p_credit_days);
  else
    raise exception 'bad kind';
  end if;

  return query select s.tier, s.expires_at, p_credits, false from (select 1) x
    left join public.subscriptions s on s.account_id = q.account_id and s.expires_at > now();
end;
$$;

-- Race-safe spend: lock the live lots first, then check and take (oldest expiry first).
create or replace function public.am_credit_spend(
  p_secret text, p_accounts text[], p_amount integer, p_reason text, p_ref text
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_total integer;
  v_left integer := p_amount;
  v_lot record;
  v_take integer;
begin
  perform public.am_check_secret(p_secret);
  if p_amount <= 0 then raise exception 'bad amount'; end if;
  perform 1 from public.credit_lots
    where account_id = any(p_accounts) and remaining > 0 and expires_at > now()
    order by id for update;
  select coalesce(sum(remaining), 0) into v_total from public.credit_lots
    where account_id = any(p_accounts) and remaining > 0 and expires_at > now();
  if v_total < p_amount then return -1; end if;
  for v_lot in
    select id, remaining, account_id from public.credit_lots
    where account_id = any(p_accounts) and remaining > 0 and expires_at > now()
    order by expires_at, id
  loop
    exit when v_left <= 0;
    v_take := least(v_lot.remaining, v_left);
    update public.credit_lots set remaining = remaining - v_take where id = v_lot.id;
    insert into public.credit_events (account_id, delta, reason, ref) values (v_lot.account_id, -v_take, p_reason, p_ref);
    v_left := v_left - v_take;
  end loop;
  if v_left > 0 then raise exception 'credit balance changed, try again'; end if;
  return v_total - p_amount;
end;
$$;

-- Starts a call block. Only one live block per account: a new call is refused while another is
-- live, except to continue that same call (p_previous), which closes the previous block fully used.
drop function if exists public.am_call_start(text, text[], text, text, integer, integer);
create or replace function public.am_call_start(
  p_secret text, p_accounts text[], p_account text, p_agent text, p_rate integer, p_max_minutes integer, p_previous uuid
) returns table (call_id uuid, minutes integer, balance integer, busy boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  v_total integer;
  v_minutes integer;
  v_id uuid;
  v_left integer;
  v_prev public.calls%rowtype;
begin
  perform public.am_check_secret(p_secret);
  if p_rate <= 0 or p_max_minutes <= 0 then raise exception 'bad call params'; end if;
  perform pg_advisory_xact_lock(hashtextextended('am_call:' || p_account, 0));
  if p_previous is not null then
    select * into v_prev from public.calls where id = p_previous and account_id = any(p_accounts) for update;
    if v_prev.id is null or v_prev.ended_at is not null or v_prev.continued_by is not null then
      return query select null::uuid, 0, 0, true;
      return;
    end if;
  end if;
  if exists (
    select 1 from public.calls c
     where c.account_id = any(p_accounts) and c.ended_at is null
       and c.started_at + make_interval(mins => c.reserved_minutes) > now()
       and c.id is distinct from p_previous
  ) then
    return query select null::uuid, 0, 0, true;
    return;
  end if;
  select coalesce(sum(remaining), 0) into v_total from public.credit_lots
    where account_id = any(p_accounts) and remaining > 0 and expires_at > now();
  v_minutes := least(p_max_minutes, v_total / p_rate);
  if v_minutes < 1 then
    return query select null::uuid, 0, v_total, false;
    return;
  end if;
  insert into public.calls (account_id, agent, rate, reserved_minutes) values (p_account, p_agent, p_rate, v_minutes)
    returning id into v_id;
  v_left := public.am_credit_spend(p_secret, p_accounts, v_minutes * p_rate, 'call', v_id::text);
  if v_left < 0 then raise exception 'credit balance changed, try again'; end if;
  if p_previous is not null then
    update public.calls set ended_at = now(), charged_minutes = reserved_minutes, refunded = 0, continued_by = v_id
     where id = p_previous;
  end if;
  return query select v_id, v_minutes, v_left, false;
end;
$$;

-- Old entry points are replaced by am_claim.
drop function if exists public.am_record_payment(text, text, text, text, text, text, text, numeric, text, integer);
drop function if exists public.am_record_credit_payment(text, text, text, text, text, text, text, numeric, text, integer, integer);

revoke all on function public.am_rate(text, text, integer, integer) from public;
revoke all on function public.am_quote_create(text, uuid, text, text, numeric, text, text, numeric, numeric, text, text, integer, integer) from public;
revoke all on function public.am_claim(text, uuid, text[], text, numeric, text, integer, integer, integer, text) from public;
revoke all on function public.am_credit_spend(text, text[], integer, text, text) from public;
revoke all on function public.am_call_start(text, text[], text, text, integer, integer, uuid) from public;
grant execute on function public.am_rate(text, text, integer, integer) to anon;
grant execute on function public.am_quote_create(text, uuid, text, text, numeric, text, text, numeric, numeric, text, text, integer, integer) to anon;
grant execute on function public.am_claim(text, uuid, text[], text, numeric, text, integer, integer, integer, text) to anon;
grant execute on function public.am_credit_spend(text, text[], integer, text, text) to anon;
grant execute on function public.am_call_start(text, text[], text, text, integer, integer, uuid) to anon;
-- Internal helpers are never called directly from the API.
revoke execute on function public.am_credit_grant(text, text, integer, text, text, integer) from anon;
