-- Deleting a herzie, getting it back, and what happens when it's gone for
-- good (specs/multi-herzie.md, phase 4).
--
-- A deleted herzie is kept for seven days, out of everyone's sight, and can
-- be restored into a free slot. After that it's purged: what was bought for
-- it with money moves to the herzie its account is playing, and the row goes,
-- taking everything keyed by it along (the cascades of 00183).
--
-- Only a herzie that isn't being played can be deleted, so an account always
-- keeps one. Giving up the whole account is delete_account.

-- 1. Out of sight while deleted.

-- The website's leaderboard reads herzies as anon, through this policy.
alter policy "Public friend lookup" on public.herzies
  using (deleted_at is null);

-- A herzie is deleted through delete_herzie, by its rules: never by a row
-- delete from a client.
drop policy "Authenticated users can delete own herzie" on public.herzies;

-- As 00056, among the herzies that aren't deleted.
create or replace function public.herzie_ranks(p_user_ids uuid[])
returns table (user_id uuid, global_rank integer, global_total integer)
language sql
stable
security definer
set search_path = ''
as $$
  with ranked as (
    select
      h.user_id,
      rank() over (order by h.xp desc) as r,
      count(*) over () as total
    from public.herzies h
    where h.deleted_at is null
  )
  select ranked.user_id, ranked.r::int, ranked.total::int
  from ranked
  where ranked.user_id = any(p_user_ids);
$$;

-- As 00121, among the herzies that aren't deleted.
create or replace function public.tower_ranked(p_event uuid)
returns table (
  user_id uuid, name text, level integer, stage integer, floor integer,
  at timestamptz, excluded boolean, rnk bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with ex as (
    select lower(x) as name
      from public.events e,
           jsonb_array_elements_text(
             case when jsonb_typeof(e.config -> 'excludeHerzies') = 'array'
                  then e.config -> 'excludeHerzies' else '[]'::jsonb end
           ) as x
     where e.id = p_event
  ),
  rows as (
    select tp.user_id, h.name, h.level, h.stage, tp.best_floor as floor,
           tp.updated_at,
           exists (select 1 from ex where ex.name = lower(h.name)) as excluded
      from public.tower_progress tp
      join public.herzies h on h.user_id = tp.user_id
     where tp.event_id = p_event
       and tp.best_floor > 0
       and h.deleted_at is null
  )
  select r.user_id, r.name, r.level, r.stage, r.floor, r.updated_at,
         r.excluded,
         row_number() over (
           partition by r.excluded
           order by r.floor desc, r.updated_at asc, r.user_id
         ) as rnk
    from rows r;
$$;

-- 2. Delete and restore.

-- How long a deleted herzie can be restored, and so how long its name stays
-- taken. The same seven days create_herzie counts new herzies over (00185):
-- a herzie is gone for good only once it no longer counts as a new one.
create function public.herzie_restore_window()
returns interval
language sql
immutable
set search_path = ''
as $$ select interval '7 days' $$;
revoke execute on function public.herzie_restore_window() from public, anon, authenticated;

-- Deletes one of an account's herzies. p_herzie is herzies.id, and
-- p_confirm_name its name as the player typed it. Returns {ok} or
-- {ok: false, reason}: not-found, active, wrong-name.
--
-- The herzie being played can't be deleted: another has to be selected
-- first, so no running session is ever left without its herzie.
create function public.delete_herzie(
  p_account      uuid,
  p_herzie       uuid,
  p_confirm_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.herzies%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_account::text, 0));
  -- A slot this herzie's level opened is on record before it goes.
  perform public.account_slots(p_account);

  select * into v_target
    from public.herzies h
   where h.id = p_herzie and h.account_id = p_account and h.deleted_at is null
     for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  if v_target.active then
    return jsonb_build_object('ok', false, 'reason', 'active');
  end if;
  if p_confirm_name is distinct from v_target.name then
    return jsonb_build_object('ok', false, 'reason', 'wrong-name');
  end if;

  -- Nobody is left waiting on a herzie that's gone: its trades and friend
  -- requests are called off, and what it had for sale comes off the board
  -- (to wait there for it, as with any listing taken down).
  update public.trades
     set state = 'cancelled', updated_at = now()
   where (initiator_id = v_target.user_id or target_id = v_target.user_id)
     and state not in ('completed', 'cancelled');
  update public.friend_requests
     set status = 'cancelled', updated_at = now()
   where (from_user_id = v_target.user_id or to_user_id = v_target.user_id)
     and status = 'pending';
  update public.market_listings
     set status = 'cancelled'
   where seller_id = v_target.user_id and status = 'active';

  update public.herzies
     set deleted_at = now(), now_playing = null
   where user_id = v_target.user_id;

  return jsonb_build_object('ok', true);
end;
$$;
revoke execute on function public.delete_herzie(uuid, uuid, text) from public, anon, authenticated;

-- Brings a deleted herzie back, as it was and not being played. Returns {ok}
-- or {ok: false, reason}: not-found, expired, no-slot.
create function public.restore_herzie(p_account uuid, p_herzie uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted timestamptz;
  v_live    int;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_account::text, 0));

  select h.deleted_at into v_deleted
    from public.herzies h
   where h.id = p_herzie and h.account_id = p_account
     and h.deleted_at is not null
     for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  -- The purge runs once a day, so a herzie can outlive its seven days by a
  -- few hours. It's past restoring all the same.
  if v_deleted <= now() - public.herzie_restore_window() then
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;

  select count(*) into v_live
    from public.herzies h
   where h.account_id = p_account and h.deleted_at is null;
  if v_live >= public.account_slots(p_account) then
    return jsonb_build_object('ok', false, 'reason', 'no-slot');
  end if;

  -- benched_at stays as it was, so the streak it had when it was last played
  -- is kept the way a benched herzie's is (switch_herzie).
  update public.herzies set deleted_at = null where id = p_herzie;

  return jsonb_build_object('ok', true);
end;
$$;
revoke execute on function public.restore_herzie(uuid, uuid) from public, anon, authenticated;

-- As 00185, with the herzies that can still be restored.
create or replace function public.herzies_json(p_account uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with mine as (
    select h.*,
           jsonb_build_object(
             'id', h.id,
             'name', h.name,
             'level', h.level,
             'stage', h.stage,
             'class', h.class,
             'friendCode', h.friend_code,
             'appearance', h.appearance,
             'equipped', h.equipped,
             'active', h.active
           ) as summary
      from public.herzies h
     where h.account_id = p_account
  )
  select jsonb_build_object(
    'slots', public.account_slots(p_account),
    'herzies', coalesce((
      select jsonb_agg(m.summary order by m.created_at, m.id)
        from mine m
       where m.deleted_at is null
    ), '[]'::jsonb),
    'deleted', coalesce((
      select jsonb_agg(
               m.summary || jsonb_build_object(
                 'purgeAt', m.deleted_at + public.herzie_restore_window())
               order by m.deleted_at, m.id)
        from mine m
       where m.deleted_at > now() - public.herzie_restore_window()
    ), '[]'::jsonb)
  );
$$;

-- 3. Gone for good.

-- Takes these friend codes out of every other herzie's friends. Friends are
-- held as codes on each side (herzies.friend_codes), which no key cascades.
create function public.forget_friend_codes(p_codes text[])
returns void
language sql
security definer
set search_path = ''
as $$
  update public.herzies f
     set friend_codes = array(
           select c from unnest(f.friend_codes) c where c <> all(p_codes))
   where f.friend_codes && p_codes;
$$;
revoke execute on function public.forget_friend_codes(text[]) from public, anon, authenticated;

-- Hands what was bought with money for one herzie to another of its account,
-- before the first is purged. A purchase is the account's (00183): it
-- outlives the herzie it was bought for.
--
--   - Emotes and bank expansions only ever come from the store: all of them.
--     The store stops selling expansions at five; a herzie that inherits may
--     end up with more, rather than lose what was paid for.
--   - Coins: no more than were bought for it, and no more than it has left.
--   - Items: for each one bought, a copy of that item if it still has one,
--     its most upgraded first. The store doesn't record which copy it sold,
--     and a copy traded away is gone. A copy the heir's bag has no room for
--     lands on its ground instead, as a bought item does (00132), which
--     costs it its upgrades. Room is bag_would_overflow's (BANK_SLOT_COUNT
--     18, BANK_EXPANSION_SLOTS 12, by hand as there).
--
-- The orders then name the heir, so the goods move on again if it too is
-- purged one day.
create function public.move_paid_goods(p_from uuid, p_to uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from  public.herzies%rowtype;
  v_coins int;
  v_item  record;
  v_unit  uuid;
  v_left  int;
  v_room  int;
begin
  select * into v_from from public.herzies where user_id = p_from;
  if not found then return; end if;

  select coalesce(sum(o.currency_amount), 0) into v_coins
    from public.store_orders o
   where o.player_id = p_from and o.status = 'completed'
     and o.grant_emote_id is null
     and o.grant_bank_expansions is null
     and o.grant_item_id is null;

  update public.herzies t
     set emotes = t.emotes || array(
           select e from unnest(v_from.emotes) e where e <> all(t.emotes)),
         bank_expansions = t.bank_expansions + v_from.bank_expansions,
         currency = t.currency + least(v_from.currency, v_coins)
   where t.user_id = p_to
  returning 18 + 12 * t.bank_expansions into v_room;

  for v_item in
    select o.grant_item_id as item_id, count(*)::int as bought
      from public.store_orders o
     where o.player_id = p_from and o.status = 'completed'
       and o.grant_item_id is not null
     group by o.grant_item_id
  loop
    v_left := v_item.bought;
    for v_unit in
      select u.id from public.item_units u
       where u.user_id = p_from and u.item_id = v_item.item_id
       order by u.upgrade_level desc, u.acquired_at
       limit v_left
    loop
      update public.item_units
         set user_id = p_to, equipped_slot = null, equipped_at = null
       where id = v_unit;
      if public.bag_slots_used(p_to) > v_room then
        delete from public.item_units where id = v_unit;
        insert into public.pending_drops (user_id, item_id)
        values (p_to, v_item.item_id);
      end if;
      v_left := v_left - 1;
    end loop;

    -- Bought ones it never picked up from its ground.
    update public.pending_drops d
       set user_id = p_to
     where d.id in (
       select g.id from public.pending_drops g
        where g.user_id = p_from and g.item_id = v_item.item_id
          and not g.wilds
        order by g.dropped_at
        limit v_left);
  end loop;

  update public.store_orders
     set player_id = p_to
   where player_id = p_from and status = 'completed';
end;
$$;
revoke execute on function public.move_paid_goods(uuid, uuid) from public, anon, authenticated;

-- Purges the herzies deleted more than herzie_restore_window ago. Returns
-- how many.
create function public.purge_deleted_herzies()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_herzie record;
  v_heir   uuid;
  v_count  int := 0;
begin
  for v_herzie in
    select h.user_id, h.account_id, h.friend_code
      from public.herzies h
     where h.deleted_at <= now() - public.herzie_restore_window()
  loop
    -- Against a restore or a switch on the same account at this moment.
    perform pg_advisory_xact_lock(hashtextextended(v_herzie.account_id::text, 0));
    continue when not exists (
      select 1 from public.herzies h
       where h.user_id = v_herzie.user_id
         and h.deleted_at <= now() - public.herzie_restore_window());

    v_heir := public.active_player(v_herzie.account_id);
    if v_heir is not null then
      perform public.move_paid_goods(v_herzie.user_id, v_heir);
    end if;
    perform public.forget_friend_codes(array[v_herzie.friend_code]);
    delete from public.herzies where user_id = v_herzie.user_id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke execute on function public.purge_deleted_herzies() from public, anon, authenticated;

select cron.unschedule('purge-deleted-herzies')
  where exists (select 1 from cron.job where jobname = 'purge-deleted-herzies');
select cron.schedule(
  'purge-deleted-herzies',
  '41 4 * * *',
  $$select public.purge_deleted_herzies()$$
);

-- 4. Giving up the account: every herzie it has, deleted ones too, at once
--    and for good. Nothing is handed on. The caller removes the login after
--    (auth.users), which takes the rest that's keyed by it.
create function public.delete_account(p_account uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_account::text, 0));
  perform public.forget_friend_codes(array(
    select h.friend_code from public.herzies h where h.account_id = p_account));
  -- Its herzies go with it (00183), and theirs with them.
  delete from public.accounts where account_id = p_account;
end;
$$;
revoke execute on function public.delete_account(uuid) from public, anon, authenticated;

-- An order is a record of money taken, and stays when the login it was made
-- under is removed: it just no longer names one.
alter table public.store_orders
  alter column user_id drop not null,
  drop constraint store_orders_user_id_fkey,
  add constraint store_orders_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete set null;
