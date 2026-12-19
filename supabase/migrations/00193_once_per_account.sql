-- Rewards that are scarce or raced for are once per account, not once per
-- herzie (specs/multi-herzie.md, phase 2): a song hunt's claim, a hint's
-- plays, a boss fight's loot. Otherwise a second and third herzie would be a
-- second and third go at each.
--
-- Callers keep naming the herzie (the player id) and the database works out
-- its account, so the code deployed before this migration keeps working.
--
-- One transaction, whatever applies it: hint_plays is emptied and refilled
-- from a temp table that goes at commit, and a failure in between must leave
-- it as it was rather than empty.
begin;

-- 1. Song hunts and secret tracks. The claim still belongs to the herzie
--    that made it (its wins, its title); the account is what may claim once.
alter table public.event_claims
  add column account_id uuid references auth.users(id) on delete cascade;

-- A claim left by a herzie deleted before 00190 is keyed by its login.
update public.event_claims c
   set account_id = coalesce(
         (select h.account_id from public.herzies h where h.user_id = c.user_id),
         c.user_id);

alter table public.event_claims alter column account_id set not null;

create unique index event_claims_event_account
  on public.event_claims (event_id, account_id);

create function public.event_claims_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select h.account_id into new.account_id
    from public.herzies h
   where h.user_id = new.user_id;
  return new;
end;
$$;
revoke execute on function public.event_claims_account() from public, anon, authenticated;

create trigger event_claims_account
  before insert on public.event_claims
  for each row execute function public.event_claims_account();

-- 2. Hint plays. hint_plays.user_id is the login from here on, as it was
--    before 00190 pointed it at the herzie: three plays of a hint for the
--    person, whichever herzie they are playing.
create temp table hint_plays_by_account on commit drop as
select p.audio_key,
       coalesce(h.account_id, p.user_id) as user_id,
       max(p.play_count) as play_count,
       max(p.updated_at) as updated_at
  from public.hint_plays p
  left join public.herzies h on h.user_id = p.user_id
 group by 1, 2;

delete from public.hint_plays;

alter table public.hint_plays
  drop constraint hint_plays_user_id_fkey,
  add constraint hint_plays_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete cascade;

insert into public.hint_plays (audio_key, user_id, play_count, updated_at)
select audio_key, user_id, play_count, updated_at from hint_plays_by_account;

-- As 00038, counting the play for the account of the herzie that played it.
-- p_user_id is that herzie's player id; a login's own id counts for itself.
create or replace function public.increment_hint_play(
  p_audio_key text,
  p_user_id   uuid,
  p_max_plays int
)
returns table (play_count int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid := coalesce(
    (select h.account_id from public.herzies h where h.user_id = p_user_id),
    p_user_id);
begin
  return query
  insert into public.hint_plays (audio_key, user_id, play_count, updated_at)
  values (p_audio_key, v_account, 1, now())
  on conflict (audio_key, user_id) do update
    set play_count = public.hint_plays.play_count + 1,
        updated_at = now()
    where public.hint_plays.play_count < p_max_plays
  returning public.hint_plays.play_count;
end;
$$;

-- 3. Boss fights. One herzie per account on a fight's roster: the loot is
--    paid per roster member, and a player could otherwise bring each of
--    their herzies in turn.

-- Whether another herzie of p_user's account is already in this fight.
create function public.boss_sibling_joined(p_event uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.boss_participants bp
      join public.herzies sibling on sibling.user_id = bp.user_id
      join public.herzies me on me.user_id = p_user
     where bp.event_id = p_event
       and bp.user_id <> p_user
       and sibling.account_id = me.account_id
  );
$$;
revoke execute on function public.boss_sibling_joined(uuid, uuid) from public, anon, authenticated;

-- The roster is filled by lock_boss_fight (00122) and join_boss_fight
-- (00148), both with `on conflict do nothing`. A second herzie of an account
-- is left out here, the same way: silently, and not counted as joined. The
-- door (town-ticket) turns it away before it gets this far; this is for a
-- ticket issued before the switch.
create function public.boss_participants_one_per_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.boss_sibling_joined(new.event_id, new.user_id) then
    return null;
  end if;
  return new;
end;
$$;
revoke execute on function public.boss_participants_one_per_account() from public, anon, authenticated;

create trigger boss_participants_one_per_account
  before insert on public.boss_participants
  for each row execute function public.boss_participants_one_per_account();

-- The claim is the "already paid" ledger of a fight, and it is the account's
-- now: a second herzie of a paid account runs into event_claims_event_account,
-- which `on conflict (event_id, user_id)` does not cover, and the error would
-- stop every payout of the run. The roster keeps siblings apart; a fight
-- with no roster pays whoever contributed, and nothing does there. As 00189,
-- skipping on either key.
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
      on conflict do nothing;

      -- Conflict means this player, or another herzie of their account, was
      -- already paid: on an earlier run, or earlier in this one.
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

commit;
