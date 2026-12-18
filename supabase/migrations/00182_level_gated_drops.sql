-- Item drops are held to the herzie's level. An item drops at full odds once
-- the herzie has reached its level (itemDropLevel in
-- packages/shared/src/items.ts: the "Level N+" its card asks of the wearer),
-- and below that at (herzie level / item level) ^ 2 of them
-- (dropLevelFactor), so a level-1 herzie all but never finds a level-25
-- item. Listening, the Crystal and the Tower roll in TypeScript; this is a
-- boss's random loot.
--
-- Shoes become level-25 items, to wear as to drop: every pair needs stage 3,
-- as body items do. Herzies already wearing a pair keep it on; they can't
-- put it back on once it's off (as with the class cloaks, 00150). Apply with
-- or after the desktop release that knows: an older one lets a herzie below
-- 25 try, and equip_unit turns it down.
--
-- boss_loot_roll takes the herzie's level now, and carries each item's level
-- beside its weight (items.test.ts checks both against bossLootWeights(), and
-- the falloff against DROP_LEVEL_FALLOFF). settle_boss_fight is 00124's,
-- rolling each participant's loot at their level.

UPDATE public.items
   SET min_stage = 3
 WHERE id IN (
   'fyllings-loafers',
   'eivinds-evasive-pair',
   'ff-sneakers-black',
   'troubadour-slippers',
   'groove-kicks',
   'drumhide-boots',
   'shiny-loafers'
 );

DROP FUNCTION IF EXISTS public.boss_loot_roll();

CREATE OR REPLACE FUNCTION public.boss_loot_roll(p_level integer)
RETURNS text
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT p.item_id
    FROM (VALUES
      ('power-dice-1', 50, 1),
      ('power-dice-2', 16, 1),
      ('power-dice-3', 6, 1),
      ('safety-pick', 16, 1),
      ('headphones', 225, 1),
      ('plutus-crown', 225, 1),
      ('rainbow-headband', 225, 1),
      ('gold-chain', 50, 25),
      ('pearl-necklace', 225, 25),
      ('bowtie', 225, 25),
      ('boombox', 50, 1),
      ('good-eye-sniper', 50, 1),
      ('clouds', 50, 1),
      ('stars', 50, 1),
      ('prism', 225, 1),
      ('poseidons-gift', 225, 1),
      ('purple-dane', 225, 1),
      ('thanks-for-all-the-fish', 225, 1),
      ('fabulous-fabian', 50, 1),
      ('fyllings-fedora', 50, 1),
      ('fyllings-necktie', 50, 25),
      ('fyllings-loafers', 50, 25),
      ('fyllings-cape', 50, 25),
      ('fyllings-monocle', 50, 1),
      ('fyllings-black', 50, 1),
      ('eivinds-evasive-pair', 2, 25),
      ('eivinds-wings', 2, 25),
      ('eivinds-halo', 2, 10),
      ('ff-sneakers-black', 50, 25),
      ('ff-cloak-black', 50, 25),
      ('ff-pearls-marble', 50, 25),
      ('ff-shades', 50, 1),
      ('ff-pink', 50, 1),
      ('troubadour-plume', 6, 10),
      ('troubadour-ruff', 6, 25),
      ('troubadour-slippers', 6, 25),
      ('groove-cap', 6, 10),
      ('spindle-chain', 6, 25),
      ('groove-kicks', 6, 25),
      ('drumhide-helm', 6, 10),
      ('drumhide-gorget', 6, 25),
      ('drumhide-boots', 6, 25),
      ('sailors-starter-pack', 225, 1),
      ('fisherman-beanie', 50, 1),
      ('hipster-moustache', 50, 1),
      ('dollar-chain', 50, 25),
      ('camo-cloak', 50, 25),
      ('shiny-loafers', 50, 25),
      ('latte', 50, 1)
    ) AS p(item_id, weight, drop_level)
   ORDER BY -ln(1 - random())
            / (p.weight * power(least(1, greatest(p_level, 1)::float8 / p.drop_level), 2))
   LIMIT 1;
$$;

revoke execute on function public.boss_loot_roll(integer) from public, anon, authenticated;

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

      insert into public.pending_drops (user_id, item_id, dropped_at, source_event)
      select v_participant.user_id, public.boss_loot_roll(v_level), v_lands, v_event.id
        from generate_series(1, 10);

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
