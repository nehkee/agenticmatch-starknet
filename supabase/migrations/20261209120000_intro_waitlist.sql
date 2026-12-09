-- "Meet someone real": people who asked to be introduced to real, compatible people later.
-- Only the account id, when they joined and their broad preferences are stored; never chats.

create table if not exists public.intro_waitlist (
  account_id text primary key,
  show text not null default 'all' check (show in ('all', 'Female', 'Male')),
  pace text check (pace in ('pursued', 'slow', 'talk')),
  joined_at timestamptz not null default now()
);
alter table public.intro_waitlist enable row level security;

create or replace function public.am_intro(p_secret text, p_account text, p_action text, p_show text, p_pace text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  if p_action = 'join' then
    insert into public.intro_waitlist (account_id, show, pace) values (p_account, coalesce(p_show, 'all'), p_pace)
    on conflict (account_id) do update set show = excluded.show, pace = excluded.pace;
    return true;
  elsif p_action = 'leave' then
    delete from public.intro_waitlist where account_id = p_account;
    return false;
  end if;
  return exists (select 1 from public.intro_waitlist w where w.account_id = p_account);
end;
$$;
revoke all on function public.am_intro(text, text, text, text, text) from public;
grant execute on function public.am_intro(text, text, text, text, text) to anon;
