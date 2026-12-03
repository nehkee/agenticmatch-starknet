-- Fair plan stacking, refunds that keep the original expiry, and single-use sign-in challenges.
--
-- Plans: Companion and Buddy time are tracked separately. Companion time is used first; Buddy
-- time waits (it is pushed back while Companion runs) instead of being upgraded or lost. So buying
-- Buddy never extends Companion, and one Companion purchase never upgrades months of Buddy.

alter table public.subscriptions add column if not exists companion_until timestamptz;
alter table public.subscriptions add column if not exists buddy_until timestamptz;
update public.subscriptions set companion_until = expires_at where tier = 'companion' and companion_until is null;
update public.subscriptions set buddy_until = expires_at where tier = 'buddy' and buddy_until is null;

-- Which lot each spend came from, so refunds go back where they came from (same expiry, same account).
alter table public.credit_events add column if not exists lot_id bigint;

create or replace function public.am_status(p_secret text, p_accounts text[])
returns table (account_id text, tier text, expires_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  return query
    select s.account_id,
           case when s.companion_until > now() then 'companion' else 'buddy' end,
           case when s.companion_until > now() then s.companion_until else s.buddy_until end
    from public.subscriptions s
    where s.account_id = any(p_accounts)
      and (s.companion_until > now() or s.buddy_until > now())
    order by (s.companion_until > now()) desc nulls last,
             greatest(coalesce(s.companion_until, '-infinity'), coalesce(s.buddy_until, '-infinity')) desc
    limit 1;
end;
$$;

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
  else
    raise exception 'bad kind';
  end if;

  return query select st.tier, st.expires_at, p_credits, false from public.am_status(p_secret, array[q.account_id]) st
    union all select null::text, null::timestamptz, p_credits, false limit 1;
end;
$$;

-- Spend: also records which lot each credit came from.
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
    insert into public.credit_events (account_id, delta, reason, ref, lot_id) values (v_lot.account_id, -v_take, p_reason, p_ref, v_lot.id);
    v_left := v_left - v_take;
  end loop;
  if v_left > 0 then raise exception 'credit balance changed, try again'; end if;
  return v_total - p_amount;
end;
$$;

-- Gives back up to p_amount credits of a spend (by its ref) to the lots they came from, newest
-- expiry first. Refunds never create new credits, never extend expiry and never move accounts.
-- Returns the amount restored.
create or replace function public.am_credit_restore(p_secret text, p_ref text, p_reason text, p_amount integer)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_left integer := p_amount;
  v_ev record;
  v_spent integer;
  v_back integer;
  v_give integer;
  v_done integer := 0;
begin
  perform public.am_check_secret(p_secret);
  if p_amount <= 0 or p_ref is null then return 0; end if;
  for v_ev in
    select e.lot_id, e.account_id, sum(-e.delta)::integer as taken
      from public.credit_events e
     where e.ref = p_ref and e.delta < 0 and e.lot_id is not null and e.reason <> p_reason
     group by e.lot_id, e.account_id
  loop
    -- Never give back more to a lot than was taken from it for this ref.
    select coalesce(sum(delta), 0)::integer into v_back from public.credit_events
     where ref = p_ref and lot_id = v_ev.lot_id and reason = p_reason;
    v_spent := v_ev.taken - v_back;
    exit when v_left <= 0;
    continue when v_spent <= 0;
    v_give := least(v_spent, v_left);
    update public.credit_lots set remaining = remaining + v_give where id = v_ev.lot_id;
    insert into public.credit_events (account_id, delta, reason, ref, lot_id) values (v_ev.account_id, v_give, p_reason, p_ref, v_ev.lot_id);
    v_left := v_left - v_give;
    v_done := v_done + v_give;
  end loop;
  return v_done;
end;
$$;

create or replace function public.am_call_end(p_secret text, p_call uuid, p_accounts text[], p_days integer)
returns table (charged_minutes integer, refunded integer, balance integer)
language plpgsql security definer set search_path = ''
as $$
declare
  v_call record;
  v_used integer;
  v_refund integer;
begin
  perform public.am_check_secret(p_secret);
  select * into v_call from public.calls where id = p_call and account_id = any(p_accounts) for update;
  if v_call is null then raise exception 'unknown call'; end if;
  if v_call.ended_at is null then
    v_used := least(v_call.reserved_minutes, greatest(1, ceil(extract(epoch from (now() - v_call.started_at)) / 60.0)::integer));
    v_refund := public.am_credit_restore(p_secret, p_call::text, 'call_refund', (v_call.reserved_minutes - v_used) * v_call.rate);
    update public.calls set ended_at = now(), charged_minutes = v_used, refunded = v_refund where id = p_call;
    v_call.charged_minutes := v_used;
    v_call.refunded := v_refund;
  end if;
  return query select v_call.charged_minutes, v_call.refunded,
    (select coalesce(sum(remaining), 0)::integer from public.credit_lots where account_id = any(p_accounts) and remaining > 0 and expires_at > now());
end;
$$;

revoke all on function public.am_credit_restore(text, text, text, integer) from public;
grant execute on function public.am_credit_restore(text, text, text, integer) to anon;
