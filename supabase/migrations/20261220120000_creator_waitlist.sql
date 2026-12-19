-- Creator program (coming soon): people who want to deploy an NPC of themselves, let fans chat
-- with it and keep their tips. Only the account, a stage name, an optional public social handle
-- and a broad audience band are stored. Joining is not identity verification.

create table if not exists public.creator_waitlist (
  account_id text primary key,
  stage_name text not null check (char_length(stage_name) between 1 and 40),
  social text check (social is null or char_length(social) <= 60),
  audience text not null default 'small' check (audience in ('small', 'mid', 'large', 'huge')),
  joined_at timestamptz not null default now()
);
alter table public.creator_waitlist enable row level security;

create or replace function public.am_creator(p_secret text, p_account text, p_action text, p_name text, p_social text, p_audience text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  if p_action = 'join' then
    insert into public.creator_waitlist (account_id, stage_name, social, audience)
    values (p_account, p_name, nullif(p_social, ''), coalesce(p_audience, 'small'))
    on conflict (account_id) do update set stage_name = excluded.stage_name, social = excluded.social, audience = excluded.audience;
    return true;
  elsif p_action = 'leave' then
    delete from public.creator_waitlist where account_id = p_account;
    return false;
  end if;
  return exists (select 1 from public.creator_waitlist w where w.account_id = p_account);
end;
$$;
revoke all on function public.am_creator(text, text, text, text, text, text) from public;
grant execute on function public.am_creator(text, text, text, text, text, text) to anon;
