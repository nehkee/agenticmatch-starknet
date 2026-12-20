-- Growth Pilot, phase 1: in-app reports. Anyone can report a companion or a reply that broke the
-- rules. Only the handle, a reason, an optional short note and (when signed in) the account are
-- stored; never the chat itself. Reviewed by hand.

create table if not exists public.reports (
  id bigint generated always as identity primary key,
  account_id text,
  handle text not null check (char_length(handle) between 1 and 64),
  reason text not null check (reason in ('explicit', 'harmful', 'impersonation', 'minor', 'spam', 'other')),
  details text check (details is null or char_length(details) <= 500),
  status text not null default 'open' check (status in ('open', 'reviewed', 'actioned')),
  created_at timestamptz not null default now()
);
alter table public.reports enable row level security;
create index if not exists reports_open_idx on public.reports (status, created_at desc);

create or replace function public.am_report(p_secret text, p_account text, p_handle text, p_reason text, p_details text)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare v_id bigint;
begin
  perform public.am_check_secret(p_secret);
  insert into public.reports (account_id, handle, reason, details)
  values (nullif(p_account, ''), p_handle, p_reason, nullif(p_details, ''))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.am_report(text, text, text, text, text) from public;
grant execute on function public.am_report(text, text, text, text, text) to anon;
