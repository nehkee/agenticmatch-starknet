-- Legends (historical figures) unlock with a super like: one row per account and Legend.
-- The server checks this before a Legend will chat. Nothing else is stored.

create table if not exists public.legend_unlocks (
  account_id text not null,
  handle text not null check (handle ~ '^[a-z0-9_]{2,31}$'),
  unlocked_at timestamptz not null default now(),
  primary key (account_id, handle)
);
alter table public.legend_unlocks enable row level security;

create or replace function public.am_legend_unlock(p_secret text, p_account text, p_handle text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  insert into public.legend_unlocks (account_id, handle) values (p_account, p_handle)
  on conflict (account_id, handle) do nothing;
end;
$$;
revoke all on function public.am_legend_unlock(text, text, text) from public;
grant execute on function public.am_legend_unlock(text, text, text) to anon;

create or replace function public.am_legend_unlocked(p_secret text, p_accounts text[], p_handle text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  return exists (select 1 from public.legend_unlocks u where u.account_id = any(p_accounts) and u.handle = p_handle);
end;
$$;
revoke all on function public.am_legend_unlocked(text, text[], text) from public;
grant execute on function public.am_legend_unlocked(text, text[], text) to anon;
