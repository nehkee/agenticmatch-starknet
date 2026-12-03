-- Tips paid with any supported wallet (not just the old on-chain contract), the chat tiers
-- they unlock, and companion creation paid with credits.

create table if not exists public.unlocks (
  account_id text not null,
  handle text not null check (handle ~ '^[a-z0-9_]{2,31}$'),
  tier integer not null default 0 check (tier between 0 and 3),
  updated_at timestamptz not null default now(),
  primary key (account_id, handle)
);
alter table public.unlocks enable row level security;

create or replace function public.am_claim(
  p_secret text, p_quote uuid, p_accounts text[], p_tx text, p_paid numeric,
  p_kind text, p_days integer, p_credits integer, p_credit_days integer, p_amount_display text
) returns table (tier text, expires_at timestamptz, credits integer, already boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  q public.quotes%rowtype;
  s public.subscriptions%rowtype;
  v_period interval := make_interval(days => p_days);
  v_comp timestamptz;
  v_buddy timestamptz;
begin
  perform public.am_check_secret(p_secret);
  select * into q from public.quotes where id = p_quote for update;
  if q.id is null then raise exception 'unknown quote' using errcode = 'P0002'; end if;
  if not (q.account_id = any(p_accounts)) then raise exception 'wrong account' using errcode = '42501'; end if;
  if q.claimed_tx is not null then
    if q.claimed_tx = p_tx then
      return query select st.tier, st.expires_at, 0, true from public.am_status(p_secret, array[q.account_id]) st
        union all select null::text, null::timestamptz, 0, true limit 1;
      return;
    end if;
    raise exception 'quote already used' using errcode = 'P0003';
  end if;
  if p_paid <> q.amount then raise exception 'amount mismatch' using errcode = 'P0004'; end if;

  -- Serialise everything for this account (first purchases have no row to lock yet).
  perform pg_advisory_xact_lock(hashtextextended('am_acct:' || q.account_id, 0));

  insert into public.payments (chain, tx_hash, account_id, tier, asset, amount, usd, payer, quote_id)
  values (q.chain, p_tx, q.account_id, q.product, q.asset, p_amount_display, q.usd, q.payer, q.id);
  update public.quotes set claimed_tx = p_tx, claimed_at = now() where id = q.id;

  if p_kind = 'plan' then
    if q.product not in ('buddy', 'companion') then raise exception 'bad tier'; end if;
    select * into s from public.subscriptions where account_id = q.account_id for update;
    v_comp := case when s.companion_until > now() then s.companion_until else null end;
    v_buddy := case when s.buddy_until > now() then s.buddy_until else null end;
    if q.product = 'companion' then
      v_comp := coalesce(v_comp, now()) + v_period;
      -- Buddy time is paused while Companion runs: push it back by the same period.
      if v_buddy is not null then v_buddy := v_buddy + v_period; end if;
    else
      v_buddy := greatest(coalesce(v_buddy, now()), coalesce(v_comp, now())) + v_period;
    end if;
    insert into public.subscriptions as t (account_id, tier, expires_at, companion_until, buddy_until, updated_at)
    values (q.account_id,
            case when v_comp is not null then 'companion' else 'buddy' end,
            greatest(coalesce(v_comp, '-infinity'), coalesce(v_buddy, '-infinity')),
            v_comp, v_buddy, now())
    on conflict (account_id) do update
      set tier = excluded.tier, expires_at = excluded.expires_at,
          companion_until = excluded.companion_until, buddy_until = excluded.buddy_until, updated_at = now();
    if p_credits > 0 then
      perform public.am_credit_grant(p_secret, q.account_id, p_credits, 'bonus_' || q.product, p_tx, p_credit_days);
    end if;
  elsif p_kind = 'pack' then
    if p_credits <= 0 then raise exception 'bad pack'; end if;
    perform public.am_credit_grant(p_secret, q.account_id, p_credits, q.product, p_tx, p_credit_days);
  elsif p_kind = 'tip' then
    -- A tip to one companion (product "tip:<handle>"). Bigger tips unlock warmer chat tiers
    -- with that companion for this account: $3 flirty, $8 dirty, $15 after-hours.
    if q.product !~ '^tip:[a-z0-9_]{2,31}$' then raise exception 'bad tip'; end if;
    insert into public.unlocks as u (account_id, handle, tier)
    values (q.account_id, substring(q.product from 5),
            case when q.usd >= 15 then 3 when q.usd >= 8 then 2 when q.usd >= 3 then 1 else 0 end)
    on conflict (account_id, handle) do update set tier = greatest(u.tier, excluded.tier), updated_at = now();
  else
    raise exception 'bad kind';
  end if;

  return query select st.tier, st.expires_at, p_credits, false from public.am_status(p_secret, array[q.account_id]) st
    union all select null::text, null::timestamptz, p_credits, false limit 1;
end;
$$;

-- Highest chat tier any of these accounts has unlocked with a companion.
create or replace function public.am_unlocked(p_secret text, p_accounts text[], p_handle text)
returns integer language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  return coalesce((select max(u.tier) from public.unlocks u where u.account_id = any(p_accounts) and u.handle = p_handle), 0);
end;
$$;
revoke all on function public.am_unlocked(text, text[], text) from public;
grant execute on function public.am_unlocked(text, text[], text) to anon;
