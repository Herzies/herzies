-- Bands.
--
-- A herzie of level 25 takes a charter from Pepper in Town: a name and a tag,
-- reserved while two other herzies sign it. With both signatures and a fee
-- she founds the band, and the founder is its Kingpin. A band has three
-- roles (Kingpin, Executive, Rookie), up to 20 members, a warehouse of items
-- its members share, and a level raised by the coins they give to the Town
-- Hall. The whole design is in specs/bands.md.
--
-- A charter is a band that isn't founded yet (founded_at null): the same
-- row, the same members (its founder as Kingpin, its signers as Rookies),
-- the same invites. Only a founded band shows its tag, makes allies on the
-- Wilds, has a warehouse or takes donations.
--
-- Expiry is derived, as on the market board (00126): a charter past its days
-- reads as gone everywhere, and so does an invite past its own. A lapsed
-- charter's row still holds its name and tag, though, so band_sweep deletes
-- them before anything that needs a name to be free.
--
-- Locks, always in this order: the acting herzie's own row (when its coins
-- or its bag are in play, or to serialise its joining), then the band's
-- row. Nothing locks a herzie after a band, so no two of these can wait on
-- each other. Everything that changes a band takes its row's lock first
-- (band_lock), so members are counted, ranks checked and tiles counted
-- under it.
--
-- The rules are in one place here, band_rule and band_level, and in
-- packages/shared/src/band.ts (BAND, BAND_LEVEL_XP). band.test.ts reads
-- this file and checks the two agree. What a name or a tag may say (the
-- word filter) is the routes' check, in shared TS, as bank room is
-- elsewhere; the table only holds their shape.
--
-- Every function is the service role's alone: the routes pass the herzie
-- in. A refusal is { ok: false, reason }, never an exception.

-- ---------------------------------------------------------------------------
-- The rules
-- ---------------------------------------------------------------------------

-- BAND in band.ts, by its snake_case name.
create or replace function public.band_rule(p_name text)
returns int
language sql
immutable
set search_path = ''
as $$
  select case p_name
    when 'found_level'      then 25
    when 'signers'          then 2
    when 'found_fee'        then 5000
    when 'max_members'      then 20
    when 'name_min'         then 3
    when 'name_max'         then 20
    when 'tag_min'          then 2
    when 'tag_max'          then 3
    when 'charter_days'     then 7
    when 'invite_days'      then 7
    when 'max_open_invites' then 20
    when 'reinvite_days'    then 7
    when 'rejoin_hours'     then 24
    when 'rename_days'      then 30
    when 'rename_fee'       then 2500
    when 'claim_days'       then 30
    when 'notice_max'       then 140
    when 'warehouse_tiles'  then 24
    when 'rookie_wait_days' then 3
    when 'log_size'         then 200
    when 'donate_daily_cap' then 5000
  end;
$$;

-- A band's level at p_xp: BAND_LEVEL_XP in band.ts, the XP each level
-- starts at.
create or replace function public.band_level(p_xp bigint)
returns int
language sql
immutable
set search_path = ''
as $$
  select count(*)::int
    from unnest(array[0, 10000, 26000, 51000, 91000, 156000, 261000, 431000, 701000, 1131000]::bigint[]) as t(starts)
   where p_xp >= t.starts;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.bands (
  id             uuid primary key default gen_random_uuid(),
  name           text not null
                 check (char_length(name) between 3 and 20
                        and name ~ '^[a-zA-Z0-9][a-zA-Z0-9 _-]*[a-zA-Z0-9]$'),
  -- Always capitals: what's worn over the name.
  tag            text not null check (tag ~ '^[A-Z0-9]{2,3}$'),
  -- When its charter was taken.
  created_at     timestamptz not null default now(),
  -- Null: still a charter.
  founded_at     timestamptz,
  renamed_at     timestamptz,
  notice         text not null default '' check (char_length(notice) <= 140),
  -- Whether Rookies may take from the warehouse.
  open_warehouse boolean not null default false,
  -- Coins donated, all time. Its level is band_level(xp).
  xp             bigint not null default 0 check (xp >= 0)
);
create unique index bands_name_uidx on public.bands (lower(name));
create unique index bands_tag_uidx on public.bands (tag);
-- The Bands board's order.
create index bands_board_idx
  on public.bands (xp desc, founded_at, id)
  where founded_at is not null;
-- The sweep's question: which charters are due.
create index bands_charter_idx
  on public.bands (created_at)
  where founded_at is null;

-- One row a herzie: a herzie has one band (or one charter).
create table public.band_members (
  user_id   uuid primary key references public.herzies(user_id) on delete cascade,
  band_id  uuid not null references public.bands(id) on delete cascade,
  role      text not null default 'rookie'
            check (role in ('kingpin', 'executive', 'rookie')),
  joined_at timestamptz not null default now(),
  -- Coins it has donated to this band.
  donated   bigint not null default 0 check (donated >= 0)
);
create index band_members_band_idx on public.band_members (band_id);
create unique index band_members_kingpin_uidx
  on public.band_members (band_id)
  where role = 'kingpin';

-- Invites: to join a band, or to sign a charter. No FK on the inviter: one
-- who's gone shouldn't take the invite along, so their name is kept.
create table public.band_invites (
  id          uuid primary key default gen_random_uuid(),
  band_id    uuid not null references public.bands(id) on delete cascade,
  user_id     uuid not null references public.herzies(user_id) on delete cascade,
  invited_by  uuid,
  inviter     text not null,
  status      text not null default 'pending'
              check (status in ('pending', 'accepted', 'declined', 'withdrawn')),
  created_at  timestamptz not null default now(),
  answered_at timestamptz
);
create unique index band_invites_open_uidx
  on public.band_invites (band_id, user_id)
  where status = 'pending';
create index band_invites_user_idx
  on public.band_invites (user_id)
  where status = 'pending';

-- What bands keep about a herzie whether or not it's in one: who may
-- invite it, when it last left a band by choice (the wait before the
-- next), the band it was put out of and hasn't been told about yet, and
-- what it has donated today (the cap is the herzie's, not a membership's).
create table public.band_profiles (
  user_id       uuid primary key references public.herzies(user_id) on delete cascade,
  invites       text not null default 'everyone'
                check (invites in ('everyone', 'friends', 'nobody')),
  left_at       timestamptz,
  -- { name, why }: handed to the app once (band_take_gone).
  gone          jsonb,
  donated_day   date,
  donated_today int not null default 0 check (donated_today >= 0)
);

-- What happened in a band. Names as they were then, so an entry outlives
-- the herzie it's about. `detail` holds the rest of a BandLogEntry.
create table public.band_log (
  id        bigint generated always as identity primary key,
  band_id  uuid not null references public.bands(id) on delete cascade,
  at        timestamptz not null default now(),
  kind      text not null,
  actor     text,
  target    text,
  detail    jsonb not null default '{}'::jsonb
);
create index band_log_band_idx on public.band_log (band_id, id desc);

-- The warehouse: copies held for the band. Escrow is by removal, as the
-- board's (00126): putting a copy in deletes its item_units row and keeps
-- what it was here, under the copy's own id, so whoever takes it out gets
-- that very copy (as a card dropped on the Wilds, 00154).
create table public.band_warehouse (
  id            uuid primary key,
  band_id      uuid not null references public.bands(id) on delete cascade,
  item_id       text not null,
  upgrade_level int not null default 0 check (upgrade_level between 0 and 10),
  acquired_at   timestamptz not null,
  deposited_at  timestamptz not null default now()
);
create index band_warehouse_band_idx
  on public.band_warehouse (band_id, item_id);

-- RLS on, no policies: only the service role and the functions below.
alter table public.bands          enable row level security;
alter table public.band_members   enable row level security;
alter table public.band_invites   enable row level security;
alter table public.band_profiles  enable row level security;
alter table public.band_log       enable row level security;
alter table public.band_warehouse enable row level security;
revoke all on public.bands          from anon, authenticated;
revoke all on public.band_members   from anon, authenticated;
revoke all on public.band_invites   from anon, authenticated;
revoke all on public.band_profiles  from anon, authenticated;
revoke all on public.band_log       from anon, authenticated;
revoke all on public.band_warehouse from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Writes one log entry, and keeps a band's log from growing without end.
create or replace function public.band_log_add(
  p_band  uuid,
  p_kind   text,
  p_actor  text,
  p_target text default null,
  p_detail jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.band_log (band_id, kind, actor, target, detail)
  values (p_band, p_kind, p_actor, p_target, coalesce(p_detail, '{}'::jsonb));

  delete from public.band_log l
   where l.band_id = p_band
     and l.id <= (select o.id from public.band_log o
                   where o.band_id = p_band
                   order by o.id desc
                  offset 1000 limit 1);
end;
$$;

-- Leaves word for a band's members (all but p_except) that it's gone, and
-- why: their next sync tells them.
create or replace function public.band_mark_gone(
  p_band  uuid,
  p_name   text,
  p_why    text,
  p_except uuid default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.band_profiles (user_id, gone)
  select m.user_id, jsonb_build_object('name', p_name, 'why', p_why)
    from public.band_members m
   where m.band_id = p_band
     and m.user_id is distinct from p_except
  on conflict (user_id) do update set gone = excluded.gone;
$$;

-- Deletes the charters whose time is up, telling their founders and
-- signers. One being acted on right now is left for the next sweep.
create or replace function public.band_sweep()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_band record;
begin
  for v_band in
    select g.id, g.name from public.bands g
     where g.founded_at is null
       and g.created_at <= now() - make_interval(days => public.band_rule('charter_days'))
       for update skip locked
  loop
    perform public.band_mark_gone(v_band.id, v_band.name, 'lapsed');
    delete from public.bands where id = v_band.id;
  end loop;
end;
$$;

-- Locks p_user's band for a change and returns its id; null when it has
-- none (its charter lapsing counts: that one is swept here).
create or replace function public.band_lock(p_user uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_band uuid;
  v_g     public.bands;
begin
  select m.band_id into v_band
    from public.band_members m where m.user_id = p_user;
  if not found then
    return null;
  end if;

  select * into v_g from public.bands g where g.id = v_band for update;
  -- Under the lock: put out of it while waiting?
  if not found or not exists (
       select 1 from public.band_members m
        where m.user_id = p_user and m.band_id = v_band) then
    return null;
  end if;

  if v_g.founded_at is null
     and v_g.created_at <= now() - make_interval(days => public.band_rule('charter_days')) then
    perform public.band_sweep();
    return null;
  end if;
  return v_band;
end;
$$;

-- Whether the room has said p_user is on the Wilds (00154).
create or replace function public.band_on_wilds(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.herzies h
     where h.user_id = p_user and h.wilds_until > now());
$$;

-- Until when p_user must wait before joining, signing or founding (it left
-- a band by choice not long ago); null when it needn't.
create or replace function public.band_rejoin_at(p_user uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select p.left_at + make_interval(hours => public.band_rule('rejoin_hours'))
    from public.band_profiles p
   where p.user_id = p_user
     and p.left_at + make_interval(hours => public.band_rule('rejoin_hours')) > now();
$$;

-- Who may claim the crown of p_band now: null unless it's founded and its
-- Kingpin has been away the days it takes; then its longest-serving
-- Executive, or with no Executives its longest-serving Rookie.
create or replace function public.band_next_in_line(p_band uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select (select m.user_id from public.band_members m
           where m.band_id = p_band and m.role <> 'kingpin'
           order by (m.role = 'executive') desc, m.joined_at, m.user_id
           limit 1)
    from public.band_members k
    join public.bands g on g.id = k.band_id
    join public.herzies h on h.user_id = k.user_id
   where k.band_id = p_band
     and k.role = 'kingpin'
     and g.founded_at is not null
     and coalesce(h.last_synced_at, k.joined_at)
         <= now() - make_interval(days => public.band_rule('claim_days'));
$$;

-- Tiles the warehouse uses, counted as a bag's are (bag_slots_used, 00152):
-- one per stackable item, one per copy of anything else.
create or replace function public.band_warehouse_used(p_band uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(distinct case when coalesce(i.stackable, false)
                             then 'stack:' || w.item_id
                             else w.id::text end)::int
    from public.band_warehouse w
    left join public.items i on i.id = w.item_id
   where w.band_id = p_band;
$$;

-- ---------------------------------------------------------------------------
-- What the app reads
-- ---------------------------------------------------------------------------

-- The band part of a sync (BandSync): the herzie's band, the invites
-- waiting for it (none while it's in a band: it couldn't take one), who
-- may invite it, and the band it was put out of, until band_take_gone.
create or replace function public.band_sync(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_membership jsonb;
  v_invites    jsonb := '[]'::jsonb;
  v_profile    public.band_profiles;
begin
  -- The common sync has nothing due: one probe by primary key.
  if exists (
    select 1 from public.band_members m
      join public.bands g on g.id = m.band_id
     where m.user_id = p_user
       and g.founded_at is null
       and g.created_at <= now() - make_interval(days => public.band_rule('charter_days'))
  ) then
    perform public.band_sweep();
  end if;

  select jsonb_strip_nulls(jsonb_build_object(
           'id', g.id,
           'name', g.name,
           'tag', g.tag,
           'founded', g.founded_at is not null,
           'role', m.role,
           'xp', g.xp,
           'members', (select count(*) from public.band_members x
                        where x.band_id = g.id),
           'lapsesAt', case when g.founded_at is null
                            then g.created_at + make_interval(days => public.band_rule('charter_days'))
                       end,
           'openWarehouse', g.open_warehouse,
           'joinedAt', m.joined_at))
    into v_membership
    from public.band_members m
    join public.bands g on g.id = m.band_id
   where m.user_id = p_user;

  if v_membership is null then
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', i.id,
             'name', g.name,
             'tag', g.tag,
             'founded', g.founded_at is not null,
             'xp', g.xp,
             'members', (select count(*) from public.band_members x
                          where x.band_id = g.id),
             'from', i.inviter,
             'createdAt', i.created_at
           ) order by i.created_at desc), '[]'::jsonb)
      into v_invites
      from public.band_invites i
      join public.bands g on g.id = i.band_id
     where i.user_id = p_user
       and i.status = 'pending'
       and i.created_at > now() - make_interval(days => public.band_rule('invite_days'))
       and (g.founded_at is not null
            or g.created_at > now() - make_interval(days => public.band_rule('charter_days')));
  end if;

  select * into v_profile from public.band_profiles p where p.user_id = p_user;

  return jsonb_build_object(
    'membership', v_membership,
    'invites', v_invites,
    'invitePref', coalesce(v_profile.invites, 'everyone'),
    'gone', v_profile.gone);
end;
$$;

-- The word left for p_user has been handed over: clear it.
create or replace function public.band_take_gone(p_user uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.band_profiles set gone = null
   where user_id = p_user and gone is not null;
$$;

-- The whole band as its window shows it to a member (BandView).
-- { ok, view } | { ok: false, reason: 'no-band' }
create or replace function public.band_view(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m     public.band_members;
  v_g     public.bands;
  v_today int;
begin
  select * into v_m from public.band_members m where m.user_id = p_user;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select * into v_g from public.bands g where g.id = v_m.band_id;
  if not found
     or (v_g.founded_at is null
         and v_g.created_at <= now() - make_interval(days => public.band_rule('charter_days'))) then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;

  select case when p.donated_day = (now() at time zone 'utc')::date
              then p.donated_today else 0 end
    into v_today
    from public.band_profiles p where p.user_id = p_user;

  return jsonb_build_object('ok', true, 'view', jsonb_build_object(
    'band', jsonb_strip_nulls(jsonb_build_object(
      'id', v_g.id,
      'name', v_g.name,
      'tag', v_g.tag,
      'founded', v_g.founded_at is not null,
      'xp', v_g.xp,
      'notice', v_g.notice,
      'openWarehouse', v_g.open_warehouse,
      'createdAt', v_g.created_at,
      'lapsesAt', case when v_g.founded_at is null
                       then v_g.created_at + make_interval(days => public.band_rule('charter_days'))
                  end,
      'renameAt', case when v_g.renamed_at + make_interval(days => public.band_rule('rename_days')) > now()
                       then v_g.renamed_at + make_interval(days => public.band_rule('rename_days'))
                  end
    )) || jsonb_build_object('foundedAt', v_g.founded_at),
    'me', jsonb_build_object(
      'role', v_m.role,
      'joinedAt', v_m.joined_at,
      'donated', v_m.donated,
      'donatedToday', coalesce(v_today, 0)),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'friendCode', h.friend_code,
               'name', h.name,
               'role', m.role,
               'level', h.level,
               'stage', h.stage,
               'joinedAt', m.joined_at,
               'lastSeenAt', h.last_synced_at,
               'donated', m.donated
             ) order by case m.role when 'kingpin' then 0
                                    when 'executive' then 1
                                    else 2 end,
                        m.joined_at, m.user_id), '[]'::jsonb)
        from public.band_members m
        join public.herzies h on h.user_id = m.user_id
       where m.band_id = v_g.id),
    'invites', case when v_m.role = 'rookie' then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', i.id,
               'name', h.name,
               'by', i.inviter,
               'createdAt', i.created_at
             ) order by i.created_at desc), '[]'::jsonb)
        from public.band_invites i
        join public.herzies h on h.user_id = i.user_id
       where i.band_id = v_g.id
         and i.status = 'pending'
         and i.created_at > now() - make_interval(days => public.band_rule('invite_days'))) end,
    'canClaim', coalesce(public.band_next_in_line(v_g.id) = p_user, false)));
end;
$$;

-- The band's log, newest first (BandLogEntry[]); p_warehouse: only what
-- went into and came out of the warehouse.
-- { ok, entries } | { ok: false, reason: 'no-band' }
create or replace function public.band_log_json(
  p_user      uuid,
  p_warehouse boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_band uuid;
begin
  select m.band_id into v_band
    from public.band_members m where m.user_id = p_user;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;

  return jsonb_build_object('ok', true, 'entries', (
    select coalesce(jsonb_agg(e.entry order by e.id desc), '[]'::jsonb)
      from (
        select l.id,
               jsonb_strip_nulls(jsonb_build_object(
                 'id', l.id, 'at', l.at, 'kind', l.kind,
                 'actor', l.actor, 'target', l.target) || l.detail) as entry
          from public.band_log l
         where l.band_id = v_band
           and (not p_warehouse or l.kind in ('deposit', 'withdraw'))
         order by l.id desc
         limit public.band_rule('log_size')
      ) e));
end;
$$;

-- The bands of the herzies in p_users that are in one (a charter isn't a
-- band yet), each as a profile card shows it to anyone (ProfileBand):
-- for profiles, the tags in lists of herzies, and the Town ticket.
create or replace function public.bands_of(p_users uuid[])
returns table (user_id uuid, band_id uuid, band jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, g.id,
         jsonb_build_object(
           'name', g.name, 'tag', g.tag, 'xp', g.xp, 'role', m.role)
    from public.band_members m
    join public.bands g on g.id = m.band_id
   where m.user_id = any(p_users) and g.founded_at is not null;
$$;

-- ---------------------------------------------------------------------------
-- Charters and founding
-- ---------------------------------------------------------------------------

-- Whether a name and a tag are free (for p_user's own band, its present
-- ones count as free: a rename may keep either).
-- { ok, nameTaken, tagTaken }
create or replace function public.band_check(
  p_user uuid,
  p_name text,
  p_tag  text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_own uuid;
begin
  perform public.band_sweep();
  select m.band_id into v_own
    from public.band_members m where m.user_id = p_user;

  return jsonb_build_object(
    'ok', true,
    'nameTaken', exists (
      select 1 from public.bands g
       where lower(g.name) = lower(p_name) and g.id is distinct from v_own),
    'tagTaken', exists (
      select 1 from public.bands g
       where g.tag = p_tag and g.id is distinct from v_own));
end;
$$;

-- Takes a charter: the name and tag are reserved, p_user is its founder.
-- { ok } | { ok: false, reason: 'not-found' | 'level' | 'in-band'
--   | 'cooldown' (+ until) | 'name-taken' | 'tag-taken' | 'invalid' }
create or replace function public.band_charter(
  p_user uuid,
  p_name text,
  p_tag  text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_level int;
  v_until timestamptz;
  v_band uuid;
begin
  select h.level into v_level
    from public.herzies h where h.user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  if v_level < public.band_rule('found_level') then
    return jsonb_build_object('ok', false, 'reason', 'level');
  end if;
  if exists (select 1 from public.band_members m where m.user_id = p_user) then
    return jsonb_build_object('ok', false, 'reason', 'in-band');
  end if;
  v_until := public.band_rejoin_at(p_user);
  if v_until is not null then
    return jsonb_build_object('ok', false, 'reason', 'cooldown', 'until', v_until);
  end if;

  perform public.band_sweep();

  begin
    insert into public.bands (name, tag) values (p_name, p_tag)
    returning id into v_band;
  exception
    when unique_violation then
      if exists (select 1 from public.bands g
                  where lower(g.name) = lower(p_name)) then
        return jsonb_build_object('ok', false, 'reason', 'name-taken');
      end if;
      return jsonb_build_object('ok', false, 'reason', 'tag-taken');
    when check_violation then
      return jsonb_build_object('ok', false, 'reason', 'invalid');
  end;

  insert into public.band_members (user_id, band_id, role)
  values (p_user, v_band, 'kingpin');

  return jsonb_build_object('ok', true);
end;
$$;

-- Founds the band p_user holds the charter of: its signatures are in and
-- the fee is paid.
-- { ok, newCurrency } | { ok: false, reason: 'not-found' | 'no-band'
--   | 'founded' | 'rank' | 'level' | 'signatures' (+ need)
--   | 'insufficient-funds' }
create or replace function public.band_found(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_currency int;
  v_level    int;
  v_name     text;
  v_band    uuid;
  v_g        public.bands;
  v_role     text;
  v_signed   int;
begin
  select h.currency, h.level, h.name into v_currency, v_level, v_name
    from public.herzies h where h.user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select * into v_g from public.bands g where g.id = v_band;
  if v_g.founded_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'founded');
  end if;
  select m.role into v_role
    from public.band_members m where m.user_id = p_user;
  if v_role <> 'kingpin' then
    return jsonb_build_object('ok', false, 'reason', 'rank');
  end if;
  if v_level < public.band_rule('found_level') then
    return jsonb_build_object('ok', false, 'reason', 'level');
  end if;

  select count(*) - 1 into v_signed
    from public.band_members m where m.band_id = v_band;
  if v_signed < public.band_rule('signers') then
    return jsonb_build_object(
      'ok', false, 'reason', 'signatures',
      'need', public.band_rule('signers') - v_signed);
  end if;
  if v_currency < public.band_rule('found_fee') then
    return jsonb_build_object('ok', false, 'reason', 'insufficient-funds');
  end if;

  update public.herzies
     set currency = currency - public.band_rule('found_fee')
   where user_id = p_user
  returning currency into v_currency;

  update public.bands set founded_at = now() where id = v_band;
  perform public.band_log_add(v_band, 'founded', v_name);

  return jsonb_build_object('ok', true, 'newCurrency', v_currency);
end;
$$;

-- ---------------------------------------------------------------------------
-- Invites
-- ---------------------------------------------------------------------------

-- Invites p_target to p_user's band (a charter: to sign it).
-- { ok, invite: BandOpenInvite } | { ok: false, reason: 'no-band' | 'rank'
--   | 'self' | 'not-found' | 'member' | 'in-band' | 'not-accepting'
--   | 'already-invited' | 'declined-recently' (+ until) | 'full'
--   | 'too-many-invites' }
create or replace function public.band_invite(p_user uuid, p_target uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_band   uuid;
  v_me      public.herzies;
  v_role    text;
  v_them    public.herzies;
  v_theirs  uuid;
  v_pref    text;
  v_until   timestamptz;
  v_invite  public.band_invites;
begin
  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select m.role into v_role
    from public.band_members m where m.user_id = p_user;
  if v_role = 'rookie' then
    return jsonb_build_object('ok', false, 'reason', 'rank');
  end if;
  if p_target = p_user then
    return jsonb_build_object('ok', false, 'reason', 'self');
  end if;

  select * into v_me from public.herzies h where h.user_id = p_user;
  select * into v_them from public.herzies h where h.user_id = p_target;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  select m.band_id into v_theirs
    from public.band_members m where m.user_id = p_target;
  if v_theirs = v_band then
    return jsonb_build_object('ok', false, 'reason', 'member');
  elsif v_theirs is not null then
    return jsonb_build_object('ok', false, 'reason', 'in-band');
  end if;

  select p.invites into v_pref
    from public.band_profiles p where p.user_id = p_target;
  if v_pref = 'nobody'
     or (v_pref = 'friends'
         and not (v_me.friend_code = any(coalesce(v_them.friend_codes, '{}')))) then
    return jsonb_build_object('ok', false, 'reason', 'not-accepting');
  end if;

  -- An invite past its days gives way to a new one.
  update public.band_invites
     set status = 'withdrawn', answered_at = now()
   where band_id = v_band and user_id = p_target and status = 'pending'
     and created_at <= now() - make_interval(days => public.band_rule('invite_days'));

  if exists (select 1 from public.band_invites i
              where i.band_id = v_band and i.user_id = p_target
                and i.status = 'pending') then
    return jsonb_build_object('ok', false, 'reason', 'already-invited');
  end if;

  select max(i.answered_at) + make_interval(days => public.band_rule('reinvite_days'))
    into v_until
    from public.band_invites i
   where i.band_id = v_band and i.user_id = p_target and i.status = 'declined';
  if v_until > now() then
    return jsonb_build_object(
      'ok', false, 'reason', 'declined-recently', 'until', v_until);
  end if;

  if (select count(*) from public.band_members m where m.band_id = v_band)
     >= public.band_rule('max_members') then
    return jsonb_build_object('ok', false, 'reason', 'full');
  end if;
  if (select count(*) from public.band_invites i
       where i.band_id = v_band and i.status = 'pending'
         and i.created_at > now() - make_interval(days => public.band_rule('invite_days')))
     >= public.band_rule('max_open_invites') then
    return jsonb_build_object('ok', false, 'reason', 'too-many-invites');
  end if;

  insert into public.band_invites (band_id, user_id, invited_by, inviter)
  values (v_band, p_target, p_user, v_me.name)
  returning * into v_invite;

  return jsonb_build_object('ok', true, 'invite', jsonb_build_object(
    'id', v_invite.id,
    'name', v_them.name,
    'by', v_invite.inviter,
    'createdAt', v_invite.created_at));
end;
$$;

-- Takes back an invite p_user's band has open.
-- { ok } | { ok: false, reason: 'no-band' | 'rank' | 'gone' }
create or replace function public.band_invite_withdraw(
  p_user   uuid,
  p_invite uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_band uuid;
  v_role  text;
begin
  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select m.role into v_role
    from public.band_members m where m.user_id = p_user;
  if v_role = 'rookie' then
    return jsonb_build_object('ok', false, 'reason', 'rank');
  end if;

  update public.band_invites
     set status = 'withdrawn', answered_at = now()
   where id = p_invite and band_id = v_band and status = 'pending';
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Answers an invite: joins the band (signs the charter), or declines.
-- { ok, joined } | { ok: false, reason: 'not-found' | 'gone' | 'in-band'
--   | 'cooldown' (+ until) | 'full' }
create or replace function public.band_invite_answer(
  p_user   uuid,
  p_invite uuid,
  p_accept boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name   text;
  v_invite public.band_invites;
  v_g      public.bands;
  v_until  timestamptz;
begin
  select h.name into v_name
    from public.herzies h where h.user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  select * into v_invite from public.band_invites i
   where i.id = p_invite and i.user_id = p_user and i.status = 'pending'
     for update;
  if not found
     or v_invite.created_at <= now() - make_interval(days => public.band_rule('invite_days')) then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;

  if not p_accept then
    update public.band_invites
       set status = 'declined', answered_at = now()
     where id = v_invite.id;
    return jsonb_build_object('ok', true, 'joined', false);
  end if;

  if exists (select 1 from public.band_members m where m.user_id = p_user) then
    return jsonb_build_object('ok', false, 'reason', 'in-band');
  end if;
  v_until := public.band_rejoin_at(p_user);
  if v_until is not null then
    return jsonb_build_object('ok', false, 'reason', 'cooldown', 'until', v_until);
  end if;

  select * into v_g from public.bands g where g.id = v_invite.band_id for update;
  if not found
     or (v_g.founded_at is null
         and v_g.created_at <= now() - make_interval(days => public.band_rule('charter_days'))) then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  if (select count(*) from public.band_members m where m.band_id = v_g.id)
     >= public.band_rule('max_members') then
    return jsonb_build_object('ok', false, 'reason', 'full');
  end if;

  insert into public.band_members (user_id, band_id, role)
  values (p_user, v_g.id, 'rookie');
  update public.band_invites
     set status = 'accepted', answered_at = now()
   where id = v_invite.id;
  perform public.band_log_add(v_g.id, 'joined', v_name);

  return jsonb_build_object('ok', true, 'joined', true);
end;
$$;

-- Who may invite p_user: 'everyone', 'friends' or 'nobody'.
-- { ok } | { ok: false, reason: 'invalid' }
create or replace function public.band_set_invites(p_user uuid, p_pref text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_pref is null or p_pref not in ('everyone', 'friends', 'nobody') then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  insert into public.band_profiles (user_id, invites) values (p_user, p_pref)
  on conflict (user_id) do update set invites = excluded.invites;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Leaving, ranks and the crown
-- ---------------------------------------------------------------------------

-- Leaves the band. A signer withdraws its signature; a charter's founder
-- tears the charter up; a Kingpin alone in its band disbands it.
-- { ok, disbanded } | { ok: false, reason: 'no-band' | 'wilds' | 'kingpin'
--   | 'warehouse' }
create or replace function public.band_leave(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_band uuid;
  v_g     public.bands;
  v_role  text;
  v_name  text;
begin
  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select * into v_g from public.bands g where g.id = v_band;
  select m.role into v_role
    from public.band_members m where m.user_id = p_user;

  if v_g.founded_at is null then
    if v_role = 'kingpin' then
      perform public.band_mark_gone(v_band, v_g.name, 'torn', p_user);
      delete from public.bands where id = v_band;
      return jsonb_build_object('ok', true, 'disbanded', true);
    end if;
    delete from public.band_members where user_id = p_user;
    return jsonb_build_object('ok', true, 'disbanded', false);
  end if;

  if public.band_on_wilds(p_user) then
    return jsonb_build_object('ok', false, 'reason', 'wilds');
  end if;

  if v_role = 'kingpin' then
    if (select count(*) from public.band_members m where m.band_id = v_band) > 1 then
      return jsonb_build_object('ok', false, 'reason', 'kingpin');
    end if;
    if exists (select 1 from public.band_warehouse w where w.band_id = v_band) then
      return jsonb_build_object('ok', false, 'reason', 'warehouse');
    end if;
    delete from public.bands where id = v_band;
    return jsonb_build_object('ok', true, 'disbanded', true);
  end if;

  select h.name into v_name from public.herzies h where h.user_id = p_user;
  delete from public.band_members where user_id = p_user;
  insert into public.band_profiles (user_id, left_at) values (p_user, now())
  on conflict (user_id) do update set left_at = excluded.left_at;
  perform public.band_log_add(v_band, 'left', v_name);

  return jsonb_build_object('ok', true, 'disbanded', false);
end;
$$;

-- The Kingpin puts p_target out of the band (or off the charter).
-- { ok } | { ok: false, reason: 'no-band' | 'rank' | 'self' | 'not-member'
--   | 'wilds' }
create or replace function public.band_kick(p_user uuid, p_target uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_band uuid;
  v_g     public.bands;
  v_role  text;
  v_me    text;
  v_them  text;
begin
  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select * into v_g from public.bands g where g.id = v_band;
  select m.role into v_role
    from public.band_members m where m.user_id = p_user;
  if v_role <> 'kingpin' then
    return jsonb_build_object('ok', false, 'reason', 'rank');
  end if;
  if p_target = p_user then
    return jsonb_build_object('ok', false, 'reason', 'self');
  end if;
  if not exists (select 1 from public.band_members m
                  where m.user_id = p_target and m.band_id = v_band) then
    return jsonb_build_object('ok', false, 'reason', 'not-member');
  end if;
  if v_g.founded_at is not null and public.band_on_wilds(p_target) then
    return jsonb_build_object('ok', false, 'reason', 'wilds');
  end if;

  select h.name into v_me from public.herzies h where h.user_id = p_user;
  select h.name into v_them from public.herzies h where h.user_id = p_target;

  delete from public.band_members where user_id = p_target;
  insert into public.band_profiles (user_id, gone)
  values (p_target, jsonb_build_object('name', v_g.name, 'why', 'kicked'))
  on conflict (user_id) do update set gone = excluded.gone;
  perform public.band_log_add(v_band, 'kicked', v_me, v_them);

  return jsonb_build_object('ok', true);
end;
$$;

-- The Kingpin makes p_target an Executive or a Rookie.
-- { ok } | { ok: false, reason: 'no-band' | 'rank' | 'self' | 'not-member'
--   | 'invalid' | 'same' }
create or replace function public.band_set_role(
  p_user   uuid,
  p_target uuid,
  p_role   text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_band uuid;
  v_role  text;
  v_was   text;
  v_me    text;
  v_them  text;
begin
  if p_role is null or p_role not in ('executive', 'rookie') then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select m.role into v_role
    from public.band_members m where m.user_id = p_user;
  if v_role <> 'kingpin' then
    return jsonb_build_object('ok', false, 'reason', 'rank');
  end if;
  if p_target = p_user then
    return jsonb_build_object('ok', false, 'reason', 'self');
  end if;
  select m.role into v_was from public.band_members m
   where m.user_id = p_target and m.band_id = v_band;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-member');
  end if;
  if v_was = p_role then
    return jsonb_build_object('ok', false, 'reason', 'same');
  end if;

  select h.name into v_me from public.herzies h where h.user_id = p_user;
  select h.name into v_them from public.herzies h where h.user_id = p_target;

  update public.band_members set role = p_role where user_id = p_target;
  perform public.band_log_add(
    v_band,
    case when p_role = 'executive' then 'promoted' else 'demoted' end,
    v_me, v_them);

  return jsonb_build_object('ok', true);
end;
$$;

-- The Kingpin hands the crown to p_target, and becomes an Executive.
-- { ok } | { ok: false, reason: 'no-band' | 'rank' | 'self' | 'not-member'
--   | 'charter' }
create or replace function public.band_transfer(p_user uuid, p_target uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_band uuid;
  v_g     public.bands;
  v_role  text;
  v_me    text;
  v_them  text;
begin
  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select * into v_g from public.bands g where g.id = v_band;
  select m.role into v_role
    from public.band_members m where m.user_id = p_user;
  if v_role <> 'kingpin' then
    return jsonb_build_object('ok', false, 'reason', 'rank');
  end if;
  if v_g.founded_at is null then
    return jsonb_build_object('ok', false, 'reason', 'charter');
  end if;
  if p_target = p_user then
    return jsonb_build_object('ok', false, 'reason', 'self');
  end if;
  if not exists (select 1 from public.band_members m
                  where m.user_id = p_target and m.band_id = v_band) then
    return jsonb_build_object('ok', false, 'reason', 'not-member');
  end if;

  select h.name into v_me from public.herzies h where h.user_id = p_user;
  select h.name into v_them from public.herzies h where h.user_id = p_target;

  -- Down first: a band has one Kingpin at every moment.
  update public.band_members set role = 'executive' where user_id = p_user;
  update public.band_members set role = 'kingpin' where user_id = p_target;
  perform public.band_log_add(v_band, 'crown', v_me, v_them);

  return jsonb_build_object('ok', true);
end;
$$;

-- Claims the crown from a Kingpin who has been away (band_next_in_line).
-- { ok } | { ok: false, reason: 'no-band' | 'not-yours' }
create or replace function public.band_claim(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_band   uuid;
  v_kingpin uuid;
  v_me      text;
  v_them    text;
begin
  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  if public.band_next_in_line(v_band) is distinct from p_user then
    return jsonb_build_object('ok', false, 'reason', 'not-yours');
  end if;

  select m.user_id into v_kingpin from public.band_members m
   where m.band_id = v_band and m.role = 'kingpin';
  select h.name into v_me from public.herzies h where h.user_id = p_user;
  select h.name into v_them from public.herzies h where h.user_id = v_kingpin;

  update public.band_members set role = 'executive' where user_id = v_kingpin;
  update public.band_members set role = 'kingpin' where user_id = p_user;
  perform public.band_log_add(v_band, 'claimed', v_me, v_them);

  return jsonb_build_object('ok', true);
end;
$$;

-- A Kingpin's herzie is deleted and its member row goes with it: the crown
-- passes to the next in line (band_next_in_line's order), a band with
-- nobody left goes too, and so does a charter (its founder's to finish).
-- A band being deleted takes its members with it; nothing to pass then.
create or replace function public.band_members_succession()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_g    public.bands;
  v_next uuid;
  v_name text;
begin
  if old.role <> 'kingpin' then
    return null;
  end if;
  select * into v_g from public.bands g where g.id = old.band_id for update;
  if not found then
    return null;
  end if;

  if v_g.founded_at is null then
    perform public.band_mark_gone(v_g.id, v_g.name, 'torn');
    delete from public.bands where id = v_g.id;
    return null;
  end if;

  select m.user_id into v_next from public.band_members m
   where m.band_id = v_g.id
   order by (m.role = 'executive') desc, m.joined_at, m.user_id
   limit 1;
  if not found then
    delete from public.bands where id = v_g.id;
    return null;
  end if;

  select h.name into v_name from public.herzies h where h.user_id = v_next;
  update public.band_members set role = 'kingpin' where user_id = v_next;
  perform public.band_log_add(v_g.id, 'passed', null, v_name);
  return null;
end;
$$;

create trigger band_members_succession
  after delete on public.band_members
  for each row execute function public.band_members_succession();

-- ---------------------------------------------------------------------------
-- The band's own settings
-- ---------------------------------------------------------------------------

-- Sets the band notice (empty clears it).
-- { ok } | { ok: false, reason: 'no-band' | 'rank' | 'invalid' }
create or replace function public.band_set_notice(p_user uuid, p_notice text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_band uuid;
  v_role  text;
begin
  if p_notice is null
     or char_length(p_notice) > public.band_rule('notice_max') then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select m.role into v_role
    from public.band_members m where m.user_id = p_user;
  if v_role = 'rookie' then
    return jsonb_build_object('ok', false, 'reason', 'rank');
  end if;

  update public.bands set notice = p_notice where id = v_band;
  return jsonb_build_object('ok', true);
end;
$$;

-- The Kingpin renames the band, its tag, or both, for a fee.
-- { ok, newCurrency } | { ok: false, reason: 'not-found' | 'no-band'
--   | 'rank' | 'charter' | 'same' | 'too-soon' (+ until)
--   | 'insufficient-funds' | 'name-taken' | 'tag-taken' | 'invalid' }
create or replace function public.band_rename(
  p_user uuid,
  p_name text,
  p_tag  text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_currency int;
  v_me       text;
  v_band    uuid;
  v_g        public.bands;
  v_role     text;
  v_until    timestamptz;
begin
  select h.currency, h.name into v_currency, v_me
    from public.herzies h where h.user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select * into v_g from public.bands g where g.id = v_band;
  select m.role into v_role
    from public.band_members m where m.user_id = p_user;
  if v_role <> 'kingpin' then
    return jsonb_build_object('ok', false, 'reason', 'rank');
  end if;
  if v_g.founded_at is null then
    return jsonb_build_object('ok', false, 'reason', 'charter');
  end if;
  if v_g.name = p_name and v_g.tag = p_tag then
    return jsonb_build_object('ok', false, 'reason', 'same');
  end if;
  v_until := v_g.renamed_at + make_interval(days => public.band_rule('rename_days'));
  if v_until > now() then
    return jsonb_build_object('ok', false, 'reason', 'too-soon', 'until', v_until);
  end if;
  if v_currency < public.band_rule('rename_fee') then
    return jsonb_build_object('ok', false, 'reason', 'insufficient-funds');
  end if;

  perform public.band_sweep();

  begin
    update public.bands
       set name = p_name, tag = p_tag, renamed_at = now()
     where id = v_band;
  exception
    when unique_violation then
      if exists (select 1 from public.bands g
                  where lower(g.name) = lower(p_name) and g.id <> v_band) then
        return jsonb_build_object('ok', false, 'reason', 'name-taken');
      end if;
      return jsonb_build_object('ok', false, 'reason', 'tag-taken');
    when check_violation then
      return jsonb_build_object('ok', false, 'reason', 'invalid');
  end;

  update public.herzies
     set currency = currency - public.band_rule('rename_fee')
   where user_id = p_user
  returning currency into v_currency;
  perform public.band_log_add(
    v_band, 'renamed', v_me, null,
    jsonb_build_object('name', p_name, 'tag', p_tag));

  return jsonb_build_object('ok', true, 'newCurrency', v_currency);
end;
$$;

-- The Kingpin disbands the band. Refused while the warehouse holds
-- anything (nothing is lost without someone choosing it), and while any
-- member is on the Wilds (their allies wouldn't be, mid-fight).
-- { ok } | { ok: false, reason: 'no-band' | 'rank' | 'charter'
--   | 'warehouse' | 'wilds' }
create or replace function public.band_disband(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_band uuid;
  v_g     public.bands;
  v_role  text;
begin
  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select * into v_g from public.bands g where g.id = v_band;
  select m.role into v_role
    from public.band_members m where m.user_id = p_user;
  if v_role <> 'kingpin' then
    return jsonb_build_object('ok', false, 'reason', 'rank');
  end if;
  if v_g.founded_at is null then
    return jsonb_build_object('ok', false, 'reason', 'charter');
  end if;
  if exists (select 1 from public.band_warehouse w where w.band_id = v_band) then
    return jsonb_build_object('ok', false, 'reason', 'warehouse');
  end if;
  if exists (select 1 from public.band_members m
              where m.band_id = v_band and public.band_on_wilds(m.user_id)) then
    return jsonb_build_object('ok', false, 'reason', 'wilds');
  end if;

  perform public.band_mark_gone(v_band, v_g.name, 'disbanded', p_user);
  delete from public.bands where id = v_band;
  return jsonb_build_object('ok', true);
end;
$$;

-- A game master renames a band: no fee, no wait.
-- { ok } | { ok: false, reason: 'not-found' | 'name-taken' | 'tag-taken'
--   | 'invalid' }
create or replace function public.band_admin_rename(
  p_band uuid,
  p_name  text,
  p_tag   text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.bands g where g.id = p_band for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  perform public.band_sweep();

  begin
    update public.bands set name = p_name, tag = p_tag where id = p_band;
  exception
    when unique_violation then
      if exists (select 1 from public.bands g
                  where lower(g.name) = lower(p_name) and g.id <> p_band) then
        return jsonb_build_object('ok', false, 'reason', 'name-taken');
      end if;
      return jsonb_build_object('ok', false, 'reason', 'tag-taken');
    when check_violation then
      return jsonb_build_object('ok', false, 'reason', 'invalid');
  end;

  perform public.band_log_add(
    p_band, 'renamed', null, null,
    jsonb_build_object('name', p_name, 'tag', p_tag));
  return jsonb_build_object('ok', true);
end;
$$;

-- A game master disbands a band. What its warehouse holds goes to its
-- Kingpin, room or no room: nothing is lost to a ruling.
-- { ok } | { ok: false, reason: 'not-found' }
create or replace function public.band_admin_disband(p_band uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_g       public.bands;
  v_kingpin uuid;
begin
  select * into v_g from public.bands g where g.id = p_band for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  select m.user_id into v_kingpin from public.band_members m
   where m.band_id = p_band and m.role = 'kingpin';
  if v_kingpin is not null then
    insert into public.item_units (id, user_id, item_id, upgrade_level, acquired_at)
    select w.id, v_kingpin, w.item_id, w.upgrade_level, w.acquired_at
      from public.band_warehouse w where w.band_id = p_band;
  end if;

  perform public.band_mark_gone(p_band, v_g.name, 'gm');
  delete from public.bands where id = p_band;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- The warehouse
-- ---------------------------------------------------------------------------

-- The warehouse as its window shows it to p_user (WarehouseView): a tile
-- per stack of a stackable item, a tile per copy of anything else, oldest
-- first.
-- { ok, warehouse } | { ok: false, reason: 'no-band' | 'charter' }
create or replace function public.band_warehouse_json(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m     public.band_members;
  v_g     public.bands;
  v_from  timestamptz;
begin
  select * into v_m from public.band_members m where m.user_id = p_user;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select * into v_g from public.bands g where g.id = v_m.band_id;
  if v_g.founded_at is null then
    return jsonb_build_object('ok', false, 'reason', 'charter');
  end if;

  v_from := v_m.joined_at + make_interval(days => public.band_rule('rookie_wait_days'));

  return jsonb_build_object('ok', true, 'warehouse', jsonb_strip_nulls(jsonb_build_object(
    'tiles', public.band_rule('warehouse_tiles'),
    'used', public.band_warehouse_used(v_g.id),
    'open', v_g.open_warehouse,
    'canWithdraw', v_m.role <> 'rookie'
                   or (v_g.open_warehouse and v_from <= now()),
    'waitUntil', case when v_m.role = 'rookie' and v_g.open_warehouse
                           and v_from > now()
                      then v_from end
  )) || jsonb_build_object('entries', (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', e.id,
             'itemId', e.item_id,
             'upgradeLevel', e.upgrade_level,
             'quantity', e.quantity
           ) order by e.first_at, e.id), '[]'::jsonb)
      from (
        select (array_agg(w.id order by w.deposited_at, w.id))[1] as id,
               w.item_id,
               w.upgrade_level,
               count(*)::int as quantity,
               min(w.deposited_at) as first_at
          from public.band_warehouse w
          left join public.items i on i.id = w.item_id
         where w.band_id = v_g.id
         group by w.item_id, w.upgrade_level,
                  case when coalesce(i.stackable, false) then null else w.id end
      ) e)));
end;
$$;

-- Puts p_quantity copies into the warehouse: the picked one first, then
-- its oldest twins (same item, same level), as a market listing takes
-- them (market_list, 00152). Never a worn copy, nor one the other loadout
-- holds.
-- { ok, state, warehouse } | { ok: false, reason: 'not-found' | 'no-band'
--   | 'charter' | 'not-owned' | 'equipped' | 'held' | 'bad-quantity'
--   | 'not-stackable' | 'not-enough' | 'full' }
create or replace function public.band_deposit(
  p_user     uuid,
  p_unit     uuid,
  p_quantity int default 1
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me        text;
  v_band     uuid;
  v_g         public.bands;
  v_unit      public.item_units;
  v_stackable boolean;
  v_ids       uuid[];
begin
  select h.name into v_me
    from public.herzies h where h.user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select * into v_g from public.bands g where g.id = v_band;
  if v_g.founded_at is null then
    return jsonb_build_object('ok', false, 'reason', 'charter');
  end if;

  select * into v_unit from public.item_units u
   where u.id = p_unit and u.user_id = p_user;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-owned');
  end if;
  if v_unit.equipped_slot is not null then
    return jsonb_build_object('ok', false, 'reason', 'equipped');
  end if;
  if exists (select 1 from public.loadout_items li where li.unit_id = v_unit.id) then
    return jsonb_build_object('ok', false, 'reason', 'held');
  end if;

  select coalesce(i.stackable, false) into v_stackable
    from public.items i where i.id = v_unit.item_id;
  v_stackable := coalesce(v_stackable, false);

  if p_quantity is null or p_quantity < 1 or p_quantity > 999 then
    return jsonb_build_object('ok', false, 'reason', 'bad-quantity');
  end if;
  if p_quantity > 1 and not v_stackable then
    return jsonb_build_object('ok', false, 'reason', 'not-stackable');
  end if;

  select array_agg(id) into v_ids from (
    select u.id from public.item_units u
     where u.user_id = p_user
       and u.item_id = v_unit.item_id
       and u.upgrade_level = v_unit.upgrade_level
       and u.equipped_slot is null
       and not exists (select 1 from public.loadout_items li where li.unit_id = u.id)
     order by (u.id = v_unit.id) desc, u.acquired_at, u.id
     limit p_quantity
     for update
  ) picked;
  if coalesce(array_length(v_ids, 1), 0) < p_quantity then
    return jsonb_build_object('ok', false, 'reason', 'not-enough');
  end if;

  -- It takes a tile unless it joins a stack that's there already.
  if not (v_stackable and exists (
            select 1 from public.band_warehouse w
             where w.band_id = v_band and w.item_id = v_unit.item_id))
     and public.band_warehouse_used(v_band) + 1 > public.band_rule('warehouse_tiles') then
    return jsonb_build_object('ok', false, 'reason', 'full');
  end if;

  insert into public.band_warehouse (id, band_id, item_id, upgrade_level, acquired_at)
  select u.id, v_band, u.item_id, u.upgrade_level, u.acquired_at
    from public.item_units u where u.id = any(v_ids);
  delete from public.item_units where id = any(v_ids);

  perform public.band_log_add(
    v_band, 'deposit', v_me, null,
    jsonb_build_object(
      'itemId', v_unit.item_id,
      'upgradeLevel', v_unit.upgrade_level,
      'quantity', p_quantity));

  return jsonb_build_object(
    'ok', true,
    'state', public.item_state(p_user),
    'warehouse', public.band_warehouse_json(p_user) -> 'warehouse');
end;
$$;

-- Takes p_quantity copies out of the warehouse into p_user's bag: the tile
-- p_entry names, and for a stack its oldest copies. The bag needs room,
-- by the rule a card picked up on the Wilds goes by (wilds_take, 00154).
-- { ok, state, warehouse } | { ok: false, reason: 'not-found' | 'no-band'
--   | 'charter' | 'rank' | 'too-new' (+ until) | 'gone' | 'bad-quantity'
--   | 'not-stackable' | 'not-that-many' | 'bag-full' }
create or replace function public.band_withdraw(
  p_user     uuid,
  p_entry    uuid,
  p_quantity int default 1
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me        text;
  v_cap       int;
  v_band     uuid;
  v_g         public.bands;
  v_m         public.band_members;
  v_from      timestamptz;
  v_w         public.band_warehouse;
  v_stackable boolean;
  v_ids       uuid[];
begin
  select h.name, 18 + 12 * h.bank_expansions into v_me, v_cap
    from public.herzies h where h.user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select * into v_g from public.bands g where g.id = v_band;
  if v_g.founded_at is null then
    return jsonb_build_object('ok', false, 'reason', 'charter');
  end if;
  select * into v_m from public.band_members m where m.user_id = p_user;
  if v_m.role = 'rookie' then
    if not v_g.open_warehouse then
      return jsonb_build_object('ok', false, 'reason', 'rank');
    end if;
    v_from := v_m.joined_at + make_interval(days => public.band_rule('rookie_wait_days'));
    if v_from > now() then
      return jsonb_build_object('ok', false, 'reason', 'too-new', 'until', v_from);
    end if;
  end if;

  select * into v_w from public.band_warehouse w
   where w.id = p_entry and w.band_id = v_band;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  select coalesce(i.stackable, false) into v_stackable
    from public.items i where i.id = v_w.item_id;
  v_stackable := coalesce(v_stackable, false);

  if p_quantity is null or p_quantity < 1 or p_quantity > 999 then
    return jsonb_build_object('ok', false, 'reason', 'bad-quantity');
  end if;
  if p_quantity > 1 and not v_stackable then
    return jsonb_build_object('ok', false, 'reason', 'not-stackable');
  end if;

  if v_stackable then
    select array_agg(id) into v_ids from (
      select w.id from public.band_warehouse w
       where w.band_id = v_band
         and w.item_id = v_w.item_id
         and w.upgrade_level = v_w.upgrade_level
       order by (w.id = v_w.id) desc, w.deposited_at, w.id
       limit p_quantity
    ) picked;
  else
    v_ids := array[v_w.id];
  end if;
  if coalesce(array_length(v_ids, 1), 0) < p_quantity then
    return jsonb_build_object('ok', false, 'reason', 'not-that-many');
  end if;

  -- It takes a bag slot unless it's a stackable the bag has a stack of
  -- already (bag_slots_used's count; BANK_SLOT_COUNT 18 and
  -- BANK_EXPANSION_SLOTS 12 by hand, as in bag_would_overflow).
  if not (v_stackable and exists (
            select 1 from public.item_units u
             where u.user_id = p_user and u.item_id = v_w.item_id
               and u.equipped_slot is null
               and not exists (select 1 from public.loadout_items li
                                where li.unit_id = u.id)))
     and public.bag_slots_used(p_user) + 1 > v_cap then
    return jsonb_build_object('ok', false, 'reason', 'bag-full');
  end if;

  insert into public.item_units (id, user_id, item_id, upgrade_level, acquired_at)
  select w.id, p_user, w.item_id, w.upgrade_level, w.acquired_at
    from public.band_warehouse w where w.id = any(v_ids);
  delete from public.band_warehouse where id = any(v_ids);

  perform public.band_log_add(
    v_band, 'withdraw', v_me, null,
    jsonb_build_object(
      'itemId', v_w.item_id,
      'upgradeLevel', v_w.upgrade_level,
      'quantity', p_quantity));

  return jsonb_build_object(
    'ok', true,
    'state', public.item_state(p_user),
    'warehouse', public.band_warehouse_json(p_user) -> 'warehouse');
end;
$$;

-- The Kingpin opens the warehouse to Rookies, or closes it to them.
-- { ok } | { ok: false, reason: 'no-band' | 'rank' | 'charter' }
create or replace function public.band_set_open(p_user uuid, p_open boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_band uuid;
  v_g     public.bands;
  v_role  text;
  v_me    text;
begin
  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select * into v_g from public.bands g where g.id = v_band;
  select m.role into v_role
    from public.band_members m where m.user_id = p_user;
  if v_role <> 'kingpin' then
    return jsonb_build_object('ok', false, 'reason', 'rank');
  end if;
  if v_g.founded_at is null then
    return jsonb_build_object('ok', false, 'reason', 'charter');
  end if;

  if v_g.open_warehouse is distinct from coalesce(p_open, false) then
    select h.name into v_me from public.herzies h where h.user_id = p_user;
    update public.bands set open_warehouse = coalesce(p_open, false)
     where id = v_band;
    perform public.band_log_add(
      v_band, case when p_open then 'opened' else 'closed' end, v_me);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Donations, levels and the board
-- ---------------------------------------------------------------------------

-- Gives p_amount coins to the Town Hall for p_user's band: a coin is one
-- band XP, and gone. Each herzie gives up to the daily cap a (UTC) day,
-- whatever band it's in.
-- { ok, newCurrency, xp, leveled, donated, donatedToday } | { ok: false,
--   reason: 'not-found' | 'no-band' | 'charter' | 'bad-amount'
--   | 'cap' (+ left) | 'insufficient-funds' }
create or replace function public.band_donate(p_user uuid, p_amount int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_currency int;
  v_me       text;
  v_band    uuid;
  v_g        public.bands;
  v_day      date := (now() at time zone 'utc')::date;
  v_today    int;
  v_xp       bigint;
  v_donated  bigint;
  v_leveled  boolean;
begin
  select h.currency, h.name into v_currency, v_me
    from public.herzies h where h.user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  v_band := public.band_lock(p_user);
  if v_band is null then
    return jsonb_build_object('ok', false, 'reason', 'no-band');
  end if;
  select * into v_g from public.bands g where g.id = v_band;
  if v_g.founded_at is null then
    return jsonb_build_object('ok', false, 'reason', 'charter');
  end if;
  if p_amount is null or p_amount < 1 then
    return jsonb_build_object('ok', false, 'reason', 'bad-amount');
  end if;

  select case when p.donated_day = v_day then p.donated_today else 0 end
    into v_today
    from public.band_profiles p where p.user_id = p_user;
  v_today := coalesce(v_today, 0);
  if v_today + p_amount > public.band_rule('donate_daily_cap') then
    return jsonb_build_object(
      'ok', false, 'reason', 'cap',
      'left', greatest(0, public.band_rule('donate_daily_cap') - v_today));
  end if;
  if v_currency < p_amount then
    return jsonb_build_object('ok', false, 'reason', 'insufficient-funds');
  end if;

  update public.herzies set currency = currency - p_amount
   where user_id = p_user
  returning currency into v_currency;

  insert into public.band_profiles (user_id, donated_day, donated_today)
  values (p_user, v_day, p_amount)
  on conflict (user_id) do update
    set donated_day = v_day, donated_today = v_today + p_amount;

  update public.band_members set donated = donated + p_amount
   where user_id = p_user
  returning donated into v_donated;
  update public.bands set xp = xp + p_amount where id = v_band
  returning xp into v_xp;

  v_leveled := public.band_level(v_xp) > public.band_level(v_g.xp);
  perform public.band_log_add(
    v_band, 'donated', v_me, null, jsonb_build_object('coins', p_amount));
  if v_leveled then
    perform public.band_log_add(
      v_band, 'level', null, null,
      jsonb_build_object('level', public.band_level(v_xp)));
  end if;

  return jsonb_build_object(
    'ok', true,
    'newCurrency', v_currency,
    'xp', v_xp,
    'leveled', v_leveled,
    'donated', v_donated,
    'donatedToday', v_today + p_amount);
end;
$$;

-- The Bands board (BandBoardEntry[]): founded bands by XP (which is by
-- level, then by XP within it), the older band first on a tie; p_user's
-- own marked.
create or replace function public.band_board(p_user uuid, p_limit int)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'rank', r.rank,
           'name', r.name,
           'tag', r.tag,
           'xp', r.xp,
           'members', r.members,
           'mine', case when r.mine then true end
         )) order by r.rank), '[]'::jsonb)
    from (
      select row_number() over (order by g.xp desc, g.founded_at, g.id) as rank,
             g.name, g.tag, g.xp,
             (select count(*) from public.band_members m
               where m.band_id = g.id)::int as members,
             exists (select 1 from public.band_members m
                      where m.band_id = g.id and m.user_id = p_user) as mine
        from public.bands g
       where g.founded_at is not null
       order by g.xp desc, g.founded_at, g.id
       limit p_limit
    ) r;
$$;

-- ---------------------------------------------------------------------------
-- sync_context as 00189, plus: the herzie's band (band_sync).
-- ---------------------------------------------------------------------------
create or replace function public.sync_context(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
begin
  -- The common sync has nothing due: one probe of a partial index.
  if exists (select 1 from public.wilds_drops d
              where d.owner_id = p_user_id and d.settled is null
                and d.dropped_at <= now() - interval '3 minutes') then
    perform public.wilds_return_drops(null, p_user_id);
  end if;
  -- Likewise: a probe, and a delete only once an event is over.
  if exists (select 1 from public.pending_drops d
              where d.user_id = p_user_id and d.wilds
                and not public.wilds_event_live(d.source_event)) then
    perform public.wilds_clear_drops(p_user_id);
  end if;

  return jsonb_build_object(
    'herzie', (
      select to_jsonb(h) from public.herzies h where h.user_id = p_user_id
    ),
    'wilds_until', (
      select h.wilds_until from public.herzies h where h.user_id = p_user_id
    ),
    'item_units', public.item_units_json(p_user_id),
    'loadouts', public.loadout_state_json(p_user_id),
    'band', public.band_sync(p_user_id),
    'new_titles', (
      select coalesce(jsonb_agg(ht.title_id), '[]'::jsonb)
        from public.herzie_titles ht
       where ht.user_id = p_user_id and not ht.notified
    ),
    'multipliers', (
      select coalesce(
        jsonb_agg(jsonb_build_object(
          'name', m.name, 'bonus', m.bonus, 'schedule', m.schedule
        )), '[]'::jsonb)
      from public.multipliers m
      where m.active = true
        and m.starts_at <= now()
        and m.ends_at >= now()
    ),
    'xp_bonuses', (
      select coalesce(
        jsonb_agg(jsonb_build_object(
          'id', b.id, 'enabled', b.enabled, 'amount', b.amount, 'cap', b.cap
        )), '[]'::jsonb)
      from public.xp_bonuses b
    ),
    'flags', (
      select coalesce(jsonb_object_agg(g.id, g.enabled), '{}'::jsonb)
      from public.game_flags g
    ),
    'pending_drops', (
      select coalesce(
        jsonb_agg(jsonb_build_object(
          'id', d.id, 'item_id', d.item_id, 'dropped_at', d.dropped_at,
          'wilds', d.wilds, 'upgrade_level', d.upgrade_level
        ) order by d.dropped_at), '[]'::jsonb)
      from public.pending_drops d
      where d.user_id = p_user_id
    ),
    'active_hunts', (
      select coalesce(
        jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title)), '[]'::jsonb)
      from public.events e
      where e.type = 'song_hunt'
        and e.active = true
        and e.starts_at <= now()
        and e.ends_at >= now()
    ),
    'active_boss', (
      select jsonb_build_object(
        'id', e.id,
        'title', e.title,
        'hatedGenres', coalesce(e.config -> 'hatedGenres', '[]'::jsonb)
      )
      from public.events e
      join public.boss_state bs on bs.event_id = e.id
      where e.type = 'boss_fight'
        and e.active = true
        and e.starts_at <= now()
        and e.ends_at > now()
        and not bs.killed
        and not bs.escaped
      -- spawn_boss_fight guarantees at most one; the order is only there so
      -- that guarantee failing would still pick deterministically.
      order by e.starts_at desc
      limit 1
    ),
    'pending_trade', (
      select jsonb_build_object(
        'tradeId', t.id,
        'fromName', ih.name,
        'fromFriendCode', ih.friend_code
      )
      from public.trades t
      join public.herzies ih on ih.user_id = t.initiator_id
      where t.target_id = p_user_id
        and t.state = 'pending'
        and t.expires_at > now()
      order by t.created_at desc
      limit 1
    ),
    'friend_requests', (
      select coalesce(
        jsonb_agg(jsonb_build_object(
          'requestId', fr.id,
          'incoming', fr.to_user_id = p_user_id,
          'name', oh.name,
          'friendCode', oh.friend_code,
          'createdAt', fr.created_at
        ) order by fr.created_at desc), '[]'::jsonb)
      from public.friend_requests fr
      join public.herzies oh
        on oh.user_id = case
             when fr.to_user_id = p_user_id then fr.from_user_id
             else fr.to_user_id
           end
      where (fr.from_user_id = p_user_id or fr.to_user_id = p_user_id)
        and fr.status = 'pending'
    )
  );
end;
$function$;

-- New functions start closed (00097): the service role only.
revoke execute on function public.band_rule(text) from public, anon, authenticated;
revoke execute on function public.band_level(bigint) from public, anon, authenticated;
revoke execute on function public.band_log_add(uuid, text, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.band_mark_gone(uuid, text, text, uuid) from public, anon, authenticated;
revoke execute on function public.band_sweep() from public, anon, authenticated;
revoke execute on function public.band_lock(uuid) from public, anon, authenticated;
revoke execute on function public.band_on_wilds(uuid) from public, anon, authenticated;
revoke execute on function public.band_rejoin_at(uuid) from public, anon, authenticated;
revoke execute on function public.band_next_in_line(uuid) from public, anon, authenticated;
revoke execute on function public.band_warehouse_used(uuid) from public, anon, authenticated;
revoke execute on function public.band_sync(uuid) from public, anon, authenticated;
revoke execute on function public.band_take_gone(uuid) from public, anon, authenticated;
revoke execute on function public.band_view(uuid) from public, anon, authenticated;
revoke execute on function public.band_log_json(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.bands_of(uuid[]) from public, anon, authenticated;
revoke execute on function public.band_check(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.band_charter(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.band_found(uuid) from public, anon, authenticated;
revoke execute on function public.band_invite(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.band_invite_withdraw(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.band_invite_answer(uuid, uuid, boolean) from public, anon, authenticated;
revoke execute on function public.band_set_invites(uuid, text) from public, anon, authenticated;
revoke execute on function public.band_leave(uuid) from public, anon, authenticated;
revoke execute on function public.band_kick(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.band_set_role(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.band_transfer(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.band_claim(uuid) from public, anon, authenticated;
revoke execute on function public.band_members_succession() from public, anon, authenticated;
revoke execute on function public.band_set_notice(uuid, text) from public, anon, authenticated;
revoke execute on function public.band_rename(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.band_disband(uuid) from public, anon, authenticated;
revoke execute on function public.band_admin_rename(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.band_admin_disband(uuid) from public, anon, authenticated;
revoke execute on function public.band_warehouse_json(uuid) from public, anon, authenticated;
revoke execute on function public.band_deposit(uuid, uuid, int) from public, anon, authenticated;
revoke execute on function public.band_withdraw(uuid, uuid, int) from public, anon, authenticated;
revoke execute on function public.band_set_open(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.band_donate(uuid, int) from public, anon, authenticated;
revoke execute on function public.band_board(uuid, int) from public, anon, authenticated;
revoke execute on function public.sync_context(uuid) from public, anon, authenticated;
