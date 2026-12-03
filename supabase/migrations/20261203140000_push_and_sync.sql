-- Companions texting first (web push) and end-to-end encrypted sync across devices.
--
-- Zero knowledge: message text, memories and companion follow-ups are encrypted in the browser
-- with a key the server never sees. The server stores only ciphertext, opaque record keys (HMACs)
-- and timestamps, and never learns which companion a record or follow-up belongs to.

create table public.push_subscriptions (
  endpoint text primary key,
  account_id text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index push_subscriptions_account_idx on public.push_subscriptions (account_id);

create table public.nudges (
  id uuid primary key default gen_random_uuid(),
  account_id text not null,
  slot text not null,
  send_at timestamptz not null,
  payload text not null check (length(payload) <= 3000),
  status text not null default 'pending' check (status in ('pending', 'sent')),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create unique index nudges_pending_slot_idx on public.nudges (account_id, slot) where status = 'pending';
create index nudges_due_idx on public.nudges (send_at) where status = 'pending';
create index nudges_account_idx on public.nudges (account_id, status);

create sequence public.vault_rev_seq;
create table public.vault_records (
  account_id text not null,
  rkey text not null check (rkey ~ '^[0-9a-f]{64}$'),
  rev bigint not null,
  data text not null,
  updated_at timestamptz not null default now(),
  primary key (account_id, rkey)
);
create index vault_records_rev_idx on public.vault_records (account_id, rev);

create table public.vault_keys (
  account_id text not null,
  kind text not null check (kind in ('recovery', 'wallet')),
  wrapped text not null check (length(wrapped) <= 1000),
  created_at timestamptz not null default now(),
  primary key (account_id, kind)
);

alter table public.push_subscriptions enable row level security;
alter table public.nudges enable row level security;
alter table public.vault_records enable row level security;
alter table public.vault_keys enable row level security;

-- ---------------------------------------------------------------- push

create or replace function public.am_push_subscribe(p_secret text, p_account text, p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  insert into public.push_subscriptions as s (endpoint, account_id, p256dh, auth)
  values (p_endpoint, p_account, p_p256dh, p_auth)
  on conflict (endpoint) do update set account_id = excluded.account_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  -- At most 5 devices per account.
  delete from public.push_subscriptions where endpoint in (
    select endpoint from public.push_subscriptions where account_id = p_account order by created_at desc offset 5);
end;
$$;

create or replace function public.am_push_unsubscribe(p_secret text, p_endpoint text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  delete from public.push_subscriptions where endpoint = p_endpoint;
end;
$$;

create or replace function public.am_push_targets(p_secret text, p_account text)
returns table (endpoint text, p256dh text, auth text)
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  return query select s.endpoint, s.p256dh, s.auth from public.push_subscriptions s where s.account_id = p_account;
end;
$$;

-- Schedules (or replaces) the pending follow-up in a slot. Slots are opaque (an HMAC of the
-- companion id), so the server can't tell which companion it's from.
create or replace function public.am_nudge_schedule(p_secret text, p_account text, p_slot text, p_send_at timestamptz, p_payload text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform public.am_check_secret(p_secret);
  if p_slot !~ '^[0-9a-f]{32}$' then raise exception 'bad slot'; end if;
  if p_send_at < now() + interval '10 minutes' or p_send_at > now() + interval '4 days' then raise exception 'bad time'; end if;
  delete from public.nudges where account_id = p_account and slot = p_slot and status = 'pending';
  if (select count(*) from public.nudges where account_id = p_account and status = 'pending') >= 30 then
    raise exception 'too many pending' using errcode = 'P0005';
  end if;
  insert into public.nudges (account_id, slot, send_at, payload) values (p_account, p_slot, p_send_at, p_payload)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.am_nudge_cancel(p_secret text, p_account text, p_slot text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  delete from public.nudges where account_id = p_account and slot = p_slot and status = 'pending';
end;
$$;

-- Claims due follow-ups for sending. At most 3 per account per 24 hours; the rest wait.
create or replace function public.am_nudges_due(p_secret text, p_limit integer)
returns table (id uuid, account_id text, payload text)
language plpgsql security definer set search_path = ''
as $$
declare
  n record;
begin
  perform public.am_check_secret(p_secret);
  for n in
    select x.id, x.account_id, x.payload from public.nudges x
     where x.status = 'pending' and x.send_at <= now()
     order by x.send_at limit p_limit
     for update skip locked
  loop
    if (select count(*) from public.nudges y where y.account_id = n.account_id and y.status = 'sent' and y.sent_at > now() - interval '24 hours') >= 3 then
      update public.nudges set send_at = now() + interval '6 hours' where nudges.id = n.id;
    else
      update public.nudges set status = 'sent', sent_at = now() where nudges.id = n.id;
      id := n.id; account_id := n.account_id; payload := n.payload;
      return next;
    end if;
  end loop;
end;
$$;

-- Follow-ups that are due for the app to show (sent, or due but not dispatched yet).
create or replace function public.am_inbox(p_secret text, p_accounts text[])
returns table (id uuid, payload text, send_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  return query select n.id, n.payload, n.send_at from public.nudges n
   where n.account_id = any(p_accounts) and n.send_at <= now()
   order by n.send_at limit 50;
end;
$$;

-- The app has the message now: delete it from the server.
create or replace function public.am_inbox_ack(p_secret text, p_accounts text[], p_ids uuid[])
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  delete from public.nudges where account_id = any(p_accounts) and id = any(p_ids) and send_at <= now();
end;
$$;

-- ---------------------------------------------------------------- encrypted sync

-- Writes records with optimistic concurrency. p_records: [{"k": rkey, "d": ciphertext, "b": base rev}]
-- A record is written only if its current rev equals "b" (0 = must not exist yet). Returns
-- [{"k", "rev"}] for written records and [{"k", "conflict": true}] for the rest.
create or replace function public.am_sync_put(p_secret text, p_account text, p_records jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  r jsonb;
  v_cur bigint;
  v_rev bigint;
  v_out jsonb := '[]'::jsonb;
  v_total bigint;
begin
  perform public.am_check_secret(p_secret);
  if jsonb_typeof(p_records) <> 'array' or jsonb_array_length(p_records) > 40 then raise exception 'bad records'; end if;
  perform pg_advisory_xact_lock(hashtextextended('am_sync:' || p_account, 0));
  for r in select * from jsonb_array_elements(p_records) loop
    if (r->>'k') !~ '^[0-9a-f]{64}$' or length(r->>'d') > 3000000 or length(r->>'d') < 1 then raise exception 'bad record'; end if;
    select rev into v_cur from public.vault_records where account_id = p_account and rkey = r->>'k';
    if coalesce(v_cur, 0) <> coalesce((r->>'b')::bigint, 0) then
      v_out := v_out || jsonb_build_object('k', r->>'k', 'conflict', true, 'rev', v_cur);
      continue;
    end if;
    v_rev := nextval('public.vault_rev_seq');
    insert into public.vault_records as v (account_id, rkey, rev, data, updated_at)
    values (p_account, r->>'k', v_rev, r->>'d', now())
    on conflict (account_id, rkey) do update set rev = excluded.rev, data = excluded.data, updated_at = now();
    v_out := v_out || jsonb_build_object('k', r->>'k', 'rev', v_rev);
  end loop;
  select coalesce(sum(length(data)), 0) into v_total from public.vault_records where account_id = p_account;
  if v_total > 100000000 then raise exception 'storage full' using errcode = 'P0006'; end if;
  return v_out;
end;
$$;

create or replace function public.am_sync_pull(p_secret text, p_account text, p_since bigint, p_limit integer)
returns table (rkey text, rev bigint, data text)
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  return query select v.rkey, v.rev, v.data from public.vault_records v
   where v.account_id = p_account and v.rev > p_since order by v.rev limit least(p_limit, 50);
end;
$$;

-- Wrapped (encrypted) copies of the account's chat key. Insert-only: a stolen session can't swap
-- in a key of its own. Replacing them means wiping the synced data first.
create or replace function public.am_keys_get(p_secret text, p_account text)
returns table (kind text, wrapped text)
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  return query select k.kind, k.wrapped from public.vault_keys k where k.account_id = p_account;
end;
$$;

create or replace function public.am_keys_put(p_secret text, p_account text, p_kind text, p_wrapped text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  insert into public.vault_keys (account_id, kind, wrapped) values (p_account, p_kind, p_wrapped)
  on conflict (account_id, kind) do nothing;
  return found;
end;
$$;

-- Deletes everything synced for the account (records, keys, follow-ups, devices).
create or replace function public.am_sync_wipe(p_secret text, p_account text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  delete from public.vault_records where account_id = p_account;
  delete from public.vault_keys where account_id = p_account;
  delete from public.nudges where account_id = p_account;
  delete from public.push_subscriptions where account_id = p_account;
end;
$$;

-- ---------------------------------------------------------------- housekeeping

create or replace function public.am_housekeeping()
returns void language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.rate_limits where window_start < now() - interval '2 days';
  delete from public.quotes where claimed_tx is null and created_at < now() - interval '7 days';
  delete from public.nudges where send_at < now() - interval '14 days';
end;
$$;
revoke all on function public.am_housekeeping() from public, anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'am_push_subscribe(text, text, text, text, text)', 'am_push_unsubscribe(text, text)', 'am_push_targets(text, text)',
    'am_nudge_schedule(text, text, text, timestamptz, text)', 'am_nudge_cancel(text, text, text)', 'am_nudges_due(text, integer)',
    'am_inbox(text, text[])', 'am_inbox_ack(text, text[], uuid[])', 'am_sync_put(text, text, jsonb)',
    'am_sync_pull(text, text, bigint, integer)', 'am_keys_get(text, text)', 'am_keys_put(text, text, text, text)', 'am_sync_wipe(text, text)']
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon', f);
  end loop;
end $$;
