-- Growth Pilot, phase 1 (Dec 2026): Buddy & Me is safe for work. Chats are capped at FLIRT (tier 1).
-- Old tip claims may still record tier 2 or 3; this read clamps them so no chat goes past Flirt.
create or replace function public.am_unlocked(p_secret text, p_accounts text[], p_handle text)
returns integer language plpgsql security definer set search_path = ''
as $$
begin
  perform public.am_check_secret(p_secret);
  return least(1, coalesce((select max(u.tier) from public.unlocks u where u.account_id = any(p_accounts) and u.handle = p_handle), 0));
end;
$$;
revoke all on function public.am_unlocked(text, text[], text) from public;
grant execute on function public.am_unlocked(text, text[], text) to anon;
