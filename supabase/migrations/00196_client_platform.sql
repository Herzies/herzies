-- Which platform and build each account plays on, from the desktop client's
-- User-Agent (`Herzies/0.9.3 (macos 15.2.0; aarch64)`, see the desktop's
-- api.rs). /sync records it; an account whose client predates the header
-- stays null. The control panel counts it with admin_client_platforms.
alter table public.accounts
  add column client_os text,
  add column client_os_version text,
  add column client_arch text,
  add column client_version text,
  add column client_seen_at timestamptz;

-- Called on every /sync, so it writes only when something changed or the
-- last write is a day old: most calls update nothing. client_seen_at is
-- therefore good to a day.
create function public.record_client(
  p_account uuid,
  p_os text,
  p_os_version text,
  p_arch text,
  p_version text
)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.accounts
     set client_os = p_os,
         client_os_version = p_os_version,
         client_arch = p_arch,
         client_version = p_version,
         client_seen_at = now()
   where account_id = p_account
     and (client_os is distinct from p_os
          or client_os_version is distinct from p_os_version
          or client_arch is distinct from p_arch
          or client_version is distinct from p_version
          or client_seen_at is null
          or client_seen_at < now() - interval '1 day');
$$;
revoke execute on function public.record_client(uuid, text, text, text, text) from public, anon, authenticated;

-- The control panel's platform breakdown (/admin): accounts with a herzie
-- that synced in the last `p_days` days, by what they last played on. An
-- account on a build from before the User-Agent has all four null.
--
-- Read through the service role by /api/admin/platforms. `p_exclude`
-- leaves the owner's own accounts (ADMIN_USER_IDS) out.
create function public.admin_client_platforms(
  p_days int,
  p_exclude uuid[] default '{}'
)
returns table (
  os text,
  os_version text,
  arch text,
  app_version text,
  accounts int
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.client_os, a.client_os_version, a.client_arch, a.client_version,
         count(*)::int
    from public.accounts a
   where a.account_id <> all (p_exclude)
     and exists (
       select 1 from public.herzies h
        where h.account_id = a.account_id
          and h.last_synced_at > now() - least(greatest(p_days, 1), 365) * interval '1 day'
     )
   group by 1, 2, 3, 4;
$$;
revoke execute on function public.admin_client_platforms(int, uuid[]) from public, anon, authenticated;
