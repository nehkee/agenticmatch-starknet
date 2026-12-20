-- Growth Pilot, phase 2: Spaces. Anonymous counts for Trending, referral codes for influencer
-- links, and a private stats summary. No chat content, and no account ids in agent_daily.

create table if not exists public.agent_daily (
  handle text not null check (char_length(handle) between 1 and 64),
  day date not null default current_date,
  chats integer not null default 0,
  primary key (handle, day)
);
alter table public.agent_daily enable row level security;

create table if not exists public.ref_events (
  id bigint generated always as identity primary key,
  ref text not null check (ref ~ '^[a-z0-9_-]{1,32}$'),
  kind text not null check (kind in ('visit', 'signup')),
  handle text check (handle is null or char_length(handle) <= 64),
  account_id text,
  created_at timestamptz not null default now()
);
alter table public.ref_events enable row level security;
create unique index if not exists ref_events_one_signup on public.ref_events (account_id) where kind = 'signup';
create index if not exists ref_events_ref_idx on public.ref_events (ref, kind, created_at);

-- One more chat reply for a character today.
create or replace function public.am_bump_agent(p_secret text, p_handle text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  insert into public.agent_daily (handle, day, chats) values (p_handle, current_date, 1)
  on conflict (handle, day) do update set chats = public.agent_daily.chats + 1;
end;
$$;

-- Chat counts per character over the last 7 days.
create or replace function public.am_trending(p_secret text)
returns table (handle text, chats bigint) language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  return query select d.handle, sum(d.chats)::bigint from public.agent_daily d
    where d.day > current_date - 7 group by d.handle order by 2 desc limit 50;
end;
$$;

-- A visit through a referral link, or the first sign-in of an account that came through one.
create or replace function public.am_ref(p_secret text, p_ref text, p_kind text, p_handle text, p_account text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  insert into public.ref_events (ref, kind, handle, account_id)
  values (p_ref, p_kind, nullif(p_handle, ''), nullif(p_account, ''))
  on conflict do nothing;
  return found;
end;
$$;

-- The founder's dashboard: activity, retention, referrals, revenue and reports. Aggregates only.
create or replace function public.am_stats(p_secret text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare r jsonb;
begin
  perform public.am_check_secret(p_secret);
  with act as (
    select distinct account_id, day from public.usage_daily
    where kind in ('msg', 'fair', 'care') and account_id not like 'ip:%' and day > current_date - 30
  ),
  daily as (
    select a.day, count(*) as active,
      count(*) filter (where exists (select 1 from act b where b.account_id = a.account_id and b.day = a.day + 1)) as back_next_day,
      count(*) filter (where not exists (select 1 from act c where c.account_id = a.account_id and c.day < a.day)) as new_users
    from act a group by a.day
  ),
  refs as (
    select e.ref,
      count(*) filter (where e.kind = 'visit') as visits,
      count(*) filter (where e.kind = 'signup') as signups,
      count(*) filter (where e.kind = 'signup' and exists (
        select 1 from public.payments p where p.account_id = e.account_id)) as paying
    from public.ref_events e where e.created_at > now() - interval '90 days' group by e.ref
  )
  select jsonb_build_object(
    'generated_at', now(),
    'daily', coalesce((select jsonb_agg(to_jsonb(d) order by d.day desc) from daily d), '[]'::jsonb),
    'active_7d', (select count(distinct account_id) from act where day > current_date - 7),
    'active_30d', (select count(distinct account_id) from act),
    'paying_now', (select count(*) from public.subscriptions s where greatest(s.expires_at, s.companion_until, s.buddy_until) > now()),
    'revenue_30d_usd', (select coalesce(sum(usd), 0) from public.payments where created_at > now() - interval '30 days'),
    'revenue_all_usd', (select coalesce(sum(usd), 0) from public.payments),
    'refs', coalesce((select jsonb_agg(to_jsonb(x) order by x.signups desc, x.visits desc) from refs x), '[]'::jsonb),
    'trending', coalesce((select jsonb_agg(jsonb_build_object('handle', t.handle, 'chats', t.chats)) from (
      select handle, sum(chats) as chats from public.agent_daily where day > current_date - 7 group by handle order by 2 desc limit 10) t), '[]'::jsonb),
    'reports_open', (select count(*) from public.reports where status = 'open'),
    'creator_waitlist', (select count(*) from public.creator_waitlist),
    'intro_waitlist', (select count(*) from public.intro_waitlist)
  ) into r;
  return r;
end;
$$;

revoke all on function public.am_bump_agent(text, text) from public;
revoke all on function public.am_trending(text) from public;
revoke all on function public.am_ref(text, text, text, text, text) from public;
revoke all on function public.am_stats(text) from public;
grant execute on function public.am_bump_agent(text, text) to anon;
grant execute on function public.am_trending(text) to anon;
grant execute on function public.am_ref(text, text, text, text, text) to anon;
grant execute on function public.am_stats(text) to anon;
