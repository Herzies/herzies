-- ===========================================================================
-- 00189 — Drops can come already upgraded
--
-- A random drop of an upgradable item (a statted card dice can take:
-- isUpgradableItem in packages/shared/src/items.ts) now and then lands at
-- +1 or better, and the copy it turns into when picked up keeps it. The
-- odds are DROP_UPGRADE_ODDS: about one in 14 such drops comes upgraded,
-- mostly +1; past +3 it's one in thousands; never +10 (the column's check
-- stops at 9, MAX_DROP_UPGRADE_LEVEL).
--
-- Listening, the Crystal and the Tower roll the level in TypeScript, beside
-- the item, and hand both in (p_upgrade_levels, in step with p_item_ids).
-- A boss's random loot rolls here: drop_upgrade_level is DROP_UPGRADE_ODDS'
-- copy, and boss_loot_drop (boss_loot_roll's list, now with its level)
-- carries whether each item can come upgraded (items.test.ts checks both
-- against the TypeScript). Fixed rewards (a boss's own, its reward pools,
-- a cache's, the tutorial's) come at +0. boss_loot_roll keeps its shape
-- (an item id) for anything still calling it.
--
-- The class instruments (lute, compact-discs, worn-stick, old-cymbal) are
-- droppable now too (out of NON_DROPPABLE_ITEM_IDS), so they're in a boss's
-- random loot as well.
--
-- What lists drops says the level: sync_context's pending_drops
-- (upgrade_level), crystal_attune's pendingDrops (upgradeLevel), and the
-- loot tower_grant, tower_chest_grant and boss_loot_json hand the Town
-- (level).
--
-- Apply before deploying the edge functions (sync, attune-crystal,
-- town-vitals, collect-drop) and the web app: they pass p_upgrade_levels
-- and read upgrade_level. Older ones keep working against this (every new
-- parameter has a default).
-- ===========================================================================

alter table public.pending_drops
  add column if not exists upgrade_level integer not null default 0
  check (upgrade_level between 0 and 9);

-- A level for one drop of an upgradable item: DROP_UPGRADE_ODDS
-- (packages/shared/src/items.ts), one in `one_in` at each level, the rest 0.
-- Kept in sync by hand; items.test.ts checks they agree.
create or replace function public.drop_upgrade_level()
returns integer
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_r      float8 := random();
  v_cum    float8 := 0;
  v_level  integer;
  v_one_in integer;
begin
  for v_level, v_one_in in
    select o.level, o.one_in
      from (values
        (1, 20),
        (2, 70),
        (3, 250),
        (4, 2500),
        (5, 10000),
        (6, 50000),
        (7, 200000),
        (8, 1000000),
        (9, 5000000)
      ) as o(level, one_in)
     order by o.level
  loop
    v_cum := v_cum + 1.0 / v_one_in;
    if v_r < v_cum then
      return v_level;
    end if;
  end loop;
  return 0;
end;
$$;

revoke execute on function public.drop_upgrade_level() from public, anon, authenticated;

-- roll_pending_drops as 00159, each drop at its level.
drop function if exists public.roll_pending_drops(uuid, text[]);

create function public.roll_pending_drops(
  p_user_id        uuid,
  p_item_ids       text[],
  p_upgrade_levels integer[] default null
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room     int;
  v_inserted int;
  v_until    timestamptz;
  v_event    uuid;
begin
  -- Serializes against a concurrent sync for this same herzie (see 00065).
  select h.wilds_until into v_until
    from public.herzies h
   where h.user_id = p_user_id
     for update;

  if v_until > now() then
    select e.id into v_event
      from public.events e
     where e.type = 'wilds'
       and e.active
       and e.starts_at <= now()
       and e.ends_at > now()
     order by e.starts_at desc
     limit 1;
  end if;

  select greatest(0, 10 - count(*)) into v_room
    from public.pending_drops d
   where d.user_id = p_user_id
     and d.wilds = (v_event is not null);

  if v_room = 0 then
    return 0;
  end if;

  with ins as (
    insert into public.pending_drops
      (user_id, item_id, dropped_at, source_event, wilds, upgrade_level)
    select p_user_id, s.x, now() + interval '45 seconds', v_event,
           v_event is not null,
           least(greatest(coalesce(p_upgrade_levels[s.n::int], 0), 0), 9)
      from (select u.x, u.n
              from unnest(p_item_ids) with ordinality as u(x, n)
             order by u.n
             limit v_room) s
    returning 1
  )
  select count(*) into v_inserted from ins;

  return v_inserted;
end;
$$;

revoke execute on function public.roll_pending_drops(uuid, text[], integer[])
  from public, anon, authenticated;
grant execute on function public.roll_pending_drops(uuid, text[], integer[])
  to service_role;

-- collect_pending_drop as 00159: the copy comes at the drop's level.
create or replace function public.collect_pending_drop(p_user_id uuid, p_drop_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item_id text;
  v_level   integer;
begin
  delete from public.pending_drops d
   where d.id = p_drop_id
     and d.user_id = p_user_id
     and (not d.wilds or public.wilds_event_live(d.source_event))
  returning d.item_id, d.upgrade_level into v_item_id, v_level;

  if v_item_id is null then
    return null;
  end if;

  insert into public.item_units (id, user_id, item_id, upgrade_level)
  values (p_drop_id, p_user_id, v_item_id, v_level);

  return v_item_id;
end;
$$;

revoke execute on function public.collect_pending_drop(uuid, uuid)
  from public, anon, authenticated;

-- crystal_attune as 00178, each find at its level, and the level in the
-- ground it hands back.
drop function if exists public.crystal_attune(uuid, integer, integer, jsonb);

create function public.crystal_attune(
  p_user              uuid,
  p_expected_attunes  integer,
  p_rolls             integer,
  p_items             jsonb default '[]'::jsonb,
  p_upgrade_levels    integer[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_h      public.herzies%rowtype;
  v_xp     integer;
  v_rolls  integer;
  v_most   integer;
  v_given  integer := 0;
begin
  select * into v_h from public.herzies where user_id = p_user for update;
  if not found then
    raise exception 'herzie not found';
  end if;
  if v_h.crystal_attunes is distinct from p_expected_attunes then
    return jsonb_build_object('ok', false, 'reason', 'stale',
      'herzie', to_jsonb(v_h));
  end if;

  v_xp := greatest(0, floor(v_h.crystal_xp))::integer;
  if v_h.tutorial then
    v_rolls := 0;
    v_most  := 5;
  else
    v_rolls := greatest(0, least(coalesce(p_rolls, 0),
                 floor(v_h.crystal_drop_minutes / 10)::integer, 60));
    v_most  := v_rolls * 3;
  end if;

  if v_most > 0 and jsonb_typeof(p_items) = 'array' then
    insert into public.pending_drops (user_id, item_id, dropped_at, upgrade_level)
    select p_user, i.id, now() + interval '45 seconds',
           least(greatest(coalesce(p_upgrade_levels[x.n::int], 0), 0), 9)
      from (select e as item_id, n
              from jsonb_array_elements_text(p_items) with ordinality as t(e, n)
             where n <= v_most) as x
      join public.items i on i.id = x.item_id;
    get diagnostics v_given = row_count;
  end if;

  update public.herzies
     set pending_xp           = pending_xp + v_xp,
         crystal_xp           = greatest(0, crystal_xp - v_xp),
         crystal_drop_minutes = greatest(0, crystal_drop_minutes - v_rolls * 10),
         crystal_luck         = case
           when crystal_drop_minutes - v_rolls * 10 <= 0 then null
           else crystal_luck
         end,
         crystal_fill         = 0,
         crystal_attunes      = crystal_attunes + 1,
         tutorial             = false
   where user_id = p_user
  returning * into v_h;

  return jsonb_build_object(
    'ok', true,
    'xp', v_xp,
    'rolls', v_rolls,
    'given', v_given,
    'herzie', to_jsonb(v_h),
    'pendingDrops', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', d.id, 'itemId', d.item_id, 'droppedAt', d.dropped_at,
               'wilds', d.wilds, 'upgradeLevel', d.upgrade_level
             ) order by d.dropped_at), '[]'::jsonb)
        from public.pending_drops d
       where d.user_id = p_user
         and (not d.wilds or public.wilds_event_live(d.source_event))
    )
  );
end;
$$;

revoke execute on function public.crystal_attune(uuid, integer, integer, jsonb, integer[])
  from public, anon, authenticated;
grant execute on function public.crystal_attune(uuid, integer, integer, jsonb, integer[])
  to service_role;

-- tower_grant as 00166, each kill's drop at its level, said in the loot.
drop function if exists public.tower_grant(
  uuid, uuid, text, integer, integer, text[], integer, integer, integer, text[], integer
);

create function public.tower_grant(
  p_user           uuid,
  p_event          uuid,
  p_batch          text,
  p_xp             integer,
  p_cleared        integer,
  p_item_ids       text[],
  p_xp_cap         integer,
  p_drop_cap       integer,
  p_climb          integer   default null,
  p_boons          text[]    default null,
  p_skips          integer   default null,
  p_upgrade_levels integer[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows  int;
  v_today date := (now() at time zone 'utc')::date;
  v_daily public.tower_daily%rowtype;
  v_xp    int;
  v_room  int;
  v_drops jsonb := '[]'::jsonb;
  v_i     int;
  v_item  text;
  v_level int;
  v_id    uuid;
  v_lands timestamptz := now() + interval '90 seconds';
  v_best  int;
  v_prog  public.tower_progress%rowtype;
  v_floor int;
  v_boons text[];
  v_skips int;
begin
  if p_batch is null or length(p_batch) = 0 or length(p_batch) > 200 then
    raise exception 'bad batch id';
  end if;
  if coalesce(array_length(p_item_ids, 1), 0) > 50 then
    raise exception 'too many drops';
  end if;

  insert into public.tower_batches (batch) values (p_batch)
  on conflict (batch) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return jsonb_build_object('drops', '[]'::jsonb);
  end if;

  if not exists (select 1 from public.herzies where user_id = p_user) then
    return jsonb_build_object('drops', '[]'::jsonb);
  end if;

  if coalesce(p_cleared, 0) > 0 then
    -- The best floor over every Tower so far, before this one moves.
    select coalesce(max(best_floor), 0) into v_best
      from public.tower_progress where user_id = p_user;

    insert into public.tower_progress (user_id, event_id, best_floor)
    values (p_user, p_event, p_cleared)
    on conflict (user_id, event_id) do update
      set best_floor = greatest(public.tower_progress.best_floor, excluded.best_floor),
          -- Only a new best moves the time: it breaks ties (the earlier
          -- one wins), so playing on without climbing mustn't cost you.
          updated_at = case
            when excluded.best_floor > public.tower_progress.best_floor
              then now()
            else public.tower_progress.updated_at
          end;

    if exists (
      select 1 from public.titles t
       where t.metric = 'towerFloor' and not t.retired
         and t.goal > v_best and t.goal <= p_cleared
    ) then
      perform public.refresh_titles(p_user);
    end if;
  end if;

  -- The climb: only the one running (or, with no climb said, its floor).
  select * into v_prog from public.tower_progress
   where user_id = p_user and event_id = p_event
   for update;
  if found and (p_climb is null or p_climb = v_prog.climb) then
    v_floor := greatest(v_prog.climb_floor, coalesce(p_cleared, 0));
    v_boons := v_prog.boons;
    v_skips := v_prog.boon_skips;
    if p_climb is not null
       and (p_boons is not null or p_skips is not null)
       and array_position(p_boons, null) is null
       and coalesce(p_boons, '{}'::text[]) <@ public.tower_boon_keys()
       and coalesce(p_skips, v_prog.boon_skips) >= v_prog.boon_skips
       and cardinality(coalesce(p_boons, v_prog.boons))
           + coalesce(p_skips, v_prog.boon_skips) <= public.tower_boon_picks(v_floor)
    then
      v_boons := coalesce(p_boons, v_prog.boons);
      v_skips := coalesce(p_skips, v_prog.boon_skips);
    end if;
    update public.tower_progress
       set climb_floor = v_floor,
           boons = v_boons,
           boon_skips = v_skips
     where user_id = p_user and event_id = p_event;
  end if;

  insert into public.tower_daily (user_id, day) values (p_user, v_today)
  on conflict (user_id, day) do nothing;
  select * into v_daily from public.tower_daily
   where user_id = p_user and day = v_today
   for update;

  v_xp := greatest(0, least(coalesce(p_xp, 0), p_xp_cap - v_daily.xp));
  v_room := greatest(0, p_drop_cap - v_daily.drops);

  if v_xp > 0 then
    update public.herzies set pending_xp = pending_xp + v_xp
     where user_id = p_user;
  end if;

  for v_i in 1 .. coalesce(array_length(p_item_ids, 1), 0) loop
    exit when v_room <= 0;
    v_item := p_item_ids[v_i];
    continue when not exists (select 1 from public.items where id = v_item);
    v_level := least(greatest(coalesce(p_upgrade_levels[v_i], 0), 0), 9);
    insert into public.pending_drops
      (user_id, item_id, dropped_at, source_event, upgrade_level)
    values (p_user, v_item, v_lands, p_event, v_level)
    returning id into v_id;
    v_drops := v_drops || jsonb_build_object(
      'id', v_id, 'item', v_item, 'level', v_level
    );
    v_room := v_room - 1;
  end loop;

  update public.tower_daily
     set xp = xp + v_xp,
         drops = drops + jsonb_array_length(v_drops)
   where user_id = p_user and day = v_today;

  return jsonb_build_object('drops', v_drops);
end;
$$;

revoke execute on function public.tower_grant(
  uuid, uuid, text, integer, integer, text[], integer, integer, integer, text[], integer, integer[]
) from public, anon, authenticated;
grant execute on function public.tower_grant(
  uuid, uuid, text, integer, integer, text[], integer, integer, integer, text[], integer, integer[]
) to service_role;

-- tower_chest_grant as 00155, each item at its level, said in the loot.
drop function if exists public.tower_chest_grant(uuid, uuid, integer, text[]);

create function public.tower_chest_grant(
  p_user           uuid,
  p_event          uuid,
  p_floor          integer,
  p_item_ids       text[],
  p_upgrade_levels integer[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_drops jsonb;
begin
  if coalesce(array_length(p_item_ids, 1), 0) > 10 then
    raise exception 'too many chest items';
  end if;
  if p_floor is null or p_floor <= 0 or p_floor % 10 <> 0 then
    return '[]'::jsonb;
  end if;
  if not exists (select 1 from public.herzies where user_id = p_user)
     or not exists (
       select 1 from public.tower_progress
        where user_id = p_user and event_id = p_event
          and best_floor >= p_floor
     ) then
    return '[]'::jsonb;
  end if;

  insert into public.tower_chests (user_id, event_id, floor)
  values (p_user, p_event, p_floor)
  on conflict do nothing;
  if not found then
    return '[]'::jsonb;
  end if;

  with ins as (
    insert into public.pending_drops
      (user_id, item_id, dropped_at, source_event, upgrade_level)
    select p_user, u.x, now() + interval '90 seconds', p_event,
           least(greatest(coalesce(p_upgrade_levels[u.n::int], 0), 0), 9)
      from unnest(coalesce(p_item_ids, '{}')) with ordinality as u(x, n)
     where exists (select 1 from public.items i where i.id = u.x)
    returning id, item_id, upgrade_level
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'item', item_id, 'level', upgrade_level
         )), '[]'::jsonb)
    into v_drops
    from ins;

  return v_drops;
end;
$$;

revoke execute on function public.tower_chest_grant(uuid, uuid, integer, text[], integer[])
  from public, anon, authenticated;
grant execute on function public.tower_chest_grant(uuid, uuid, integer, text[], integer[])
  to service_role;

-- boss_loot_roll's roll (00182), now with the class instruments, and the
-- level it comes at: drop_upgrade_level for an item that can be upgraded,
-- else 0. The fourth column is isUpgradableItem's word on each.
CREATE OR REPLACE FUNCTION public.boss_loot_drop(
  p_level integer,
  OUT item_id text,
  OUT upgrade_level integer
)
RETURNS record
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT p.item_id,
         CASE WHEN p.upgradable THEN public.drop_upgrade_level() ELSE 0 END
    FROM (VALUES
      ('power-dice-1', 50, 1, false),
      ('power-dice-2', 16, 1, false),
      ('power-dice-3', 6, 1, false),
      ('safety-pick', 16, 1, false),
      ('headphones', 225, 1, true),
      ('plutus-crown', 225, 1, true),
      ('rainbow-headband', 225, 1, false),
      ('gold-chain', 50, 25, true),
      ('pearl-necklace', 225, 25, true),
      ('bowtie', 225, 25, true),
      ('boombox', 50, 1, true),
      ('good-eye-sniper', 50, 1, false),
      ('clouds', 50, 1, false),
      ('stars', 50, 1, false),
      ('prism', 225, 1, false),
      ('poseidons-gift', 225, 1, false),
      ('purple-dane', 225, 1, false),
      ('thanks-for-all-the-fish', 225, 1, false),
      ('lute', 50, 10, true),
      ('compact-discs', 50, 10, true),
      ('worn-stick', 50, 10, true),
      ('old-cymbal', 50, 10, true),
      ('fabulous-fabian', 50, 1, true),
      ('fyllings-fedora', 50, 1, true),
      ('fyllings-necktie', 50, 25, true),
      ('fyllings-loafers', 50, 25, true),
      ('fyllings-cape', 50, 25, true),
      ('fyllings-monocle', 50, 1, true),
      ('fyllings-black', 50, 1, true),
      ('eivinds-evasive-pair', 2, 25, true),
      ('eivinds-wings', 2, 25, true),
      ('eivinds-halo', 2, 10, true),
      ('ff-sneakers-black', 50, 25, true),
      ('ff-cloak-black', 50, 25, true),
      ('ff-pearls-marble', 50, 25, true),
      ('ff-shades', 50, 1, true),
      ('ff-pink', 50, 1, true),
      ('troubadour-plume', 6, 10, true),
      ('troubadour-ruff', 6, 25, true),
      ('troubadour-slippers', 6, 25, true),
      ('groove-cap', 6, 10, true),
      ('spindle-chain', 6, 25, true),
      ('groove-kicks', 6, 25, true),
      ('drumhide-helm', 6, 10, true),
      ('drumhide-gorget', 6, 25, true),
      ('drumhide-boots', 6, 25, true),
      ('sailors-starter-pack', 225, 1, true),
      ('fisherman-beanie', 50, 1, true),
      ('hipster-moustache', 50, 1, true),
      ('dollar-chain', 50, 25, true),
      ('camo-cloak', 50, 25, true),
      ('shiny-loafers', 50, 25, true),
      ('latte', 50, 1, true)
    ) AS p(item_id, weight, drop_level, upgradable)
   ORDER BY -ln(1 - random())
            / (p.weight * power(least(1, greatest(p_level, 1)::float8 / p.drop_level), 2))
   LIMIT 1;
$$;

revoke execute on function public.boss_loot_drop(integer) from public, anon, authenticated;

-- One roll's item, as before.
CREATE OR REPLACE FUNCTION public.boss_loot_roll(p_level integer)
RETURNS text
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT d.item_id FROM public.boss_loot_drop(p_level) d;
$$;

revoke execute on function public.boss_loot_roll(integer) from public, anon, authenticated;

-- settle_boss_fight as 00182, its random loot rolled by boss_loot_drop, at
-- the level each roll came at. (Joined per row of the series, so each is a
-- roll of its own.)
create or replace function public.settle_boss_fight(p_event_id uuid default null)
returns int as $$
declare
  v_event       record;
  v_participant record;
  v_base_item   text;
  v_roster      boolean;
  v_paid        int := 0;
  v_lands       timestamptz := now() + interval '90 seconds';
  v_pools       jsonb;
  v_pool        jsonb;
  v_items       text[];
  v_chance      numeric;
  v_level       int;
begin
  for v_event in
    select e.id, e.config
      from public.events e
      join public.boss_state bs on bs.event_id = e.id
     where e.type = 'boss_fight'
       and bs.killed
       and not bs.settled
       and (p_event_id is null or e.id = p_event_id)
  loop
    v_base_item := v_event.config ->> 'rewardItemId';
    v_pools := case
      when jsonb_typeof(v_event.config -> 'rewardPools') = 'array'
        then v_event.config -> 'rewardPools'
      else '[]'::jsonb
    end;
    v_roster := exists (
      select 1 from public.boss_participants bp where bp.event_id = v_event.id
    );

    for v_participant in
      select bp.user_id
        from public.boss_participants bp
       where v_roster and bp.event_id = v_event.id and bp.status = 'in'
      union
      select bd.user_id
        from public.boss_damage bd
       where not v_roster
         and bd.event_id = v_event.id
         and public.boss_contribution(bd.damage + bd.adds, bd.healing, bd.blocked) > 0
    loop
      insert into public.event_claims (event_id, user_id)
      values (v_event.id, v_participant.user_id)
      on conflict (event_id, user_id) do nothing;

      -- Conflict means this player was already paid on an earlier run.
      if not found then
        continue;
      end if;

      select h.level into v_level
        from public.herzies h
       where h.user_id = v_participant.user_id;
      if not found then
        continue;
      end if;

      if v_base_item is not null then
        insert into public.pending_drops (user_id, item_id, dropped_at, source_event)
        values (v_participant.user_id, v_base_item, v_lands, v_event.id);
      end if;

      for v_pool in select value from jsonb_array_elements(v_pools) loop
        v_items := array(
          select x
            from jsonb_array_elements_text(
                   case when jsonb_typeof(v_pool -> 'itemIds') = 'array'
                        then v_pool -> 'itemIds' else '[]'::jsonb end
                 ) as x
           where exists (select 1 from public.items i where i.id = x)
        );
        continue when cardinality(v_items) = 0;

        if v_pool ->> 'mode' = 'all' then
          insert into public.pending_drops (user_id, item_id, dropped_at, source_event)
          select v_participant.user_id, x, v_lands, v_event.id
            from unnest(v_items) as x;
        elsif v_pool ->> 'mode' = 'chance' then
          v_chance := case when jsonb_typeof(v_pool -> 'chance') = 'number'
                           then (v_pool ->> 'chance')::numeric else 0 end;
          if random() * 100 < v_chance then
            insert into public.pending_drops (user_id, item_id, dropped_at, source_event)
            values (
              v_participant.user_id,
              v_items[1 + floor(random() * cardinality(v_items))::int],
              v_lands,
              v_event.id
            );
          end if;
        end if;
      end loop;

      insert into public.pending_drops
        (user_id, item_id, dropped_at, source_event, upgrade_level)
      select v_participant.user_id, r.item_id, v_lands, v_event.id,
             r.upgrade_level
        from generate_series(1, 10) as g(n)
       cross join lateral public.boss_loot_drop(v_level + 0 * g.n) r;

      v_paid := v_paid + 1;
    end loop;

    update public.boss_state set settled = true where event_id = v_event.id;
    update public.events set active = false where id = v_event.id;
  end loop;

  return v_paid;
end;
$$ language plpgsql security definer set search_path = '';

revoke execute on function public.settle_boss_fight(uuid)
  from public, anon, authenticated;

-- boss_loot_json as 00124, with each drop's level.
create or replace function public.boss_loot_json(p_event uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with ev as (
    select e.config ->> 'rewardItemId' as reward,
           coalesce(array(
             select jsonb_array_elements_text(p -> 'itemIds')
               from jsonb_array_elements(
                      case when jsonb_typeof(e.config -> 'rewardPools') = 'array'
                           then e.config -> 'rewardPools' else '[]'::jsonb end
                    ) as p
              where jsonb_typeof(p -> 'itemIds') = 'array'
           ), '{}') as pooled
      from public.events e
     where e.id = p_event
  )
  select coalesce(jsonb_object_agg(per.user_id::text, per.drops), '{}'::jsonb)
    from (
      select d.user_id,
             jsonb_agg(
               jsonb_build_object(
                 'id', d.id, 'item', d.item_id, 'level', d.upgrade_level
               )
               order by d.item_id = ev.reward desc nulls last,
                        d.item_id = any (ev.pooled) desc,
                        d.id
             ) as drops
        from public.pending_drops d
        left join ev on true
       where d.source_event = p_event
       group by d.user_id
    ) per;
$$;

revoke execute on function public.boss_loot_json(uuid)
  from public, anon, authenticated;
grant execute on function public.boss_loot_json(uuid) to service_role;

-- sync_context as 00159, with each pending drop's level.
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

revoke execute on function public.sync_context(uuid) from public, anon, authenticated;
