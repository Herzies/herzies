-- The Void: the black hole in Town that takes the Crafting Station's place
-- (packages/shared/src/void.ts). Crafting is 00154's still, offered there
-- now; this adds the one thing only the Void does, combining Power Dice
-- into the next one up, ends tuning (only Power Dice raise a card's level
-- now), and has the bits' cards say what they're for.
--
-- Goes out with the web release that drops POST /api/wilds/tune. Before
-- the desktop release that has the Void, nothing calls combine_dice, and
-- the old release's Crafting Station goes on crafting through the route it
-- always used; its Tune is refused. Levels already tuned are kept.

-- Combines `p_count` copies of `p_from` in the bag into one `p_into`,
-- `p_times` over, all or nothing. Which die makes which, and how many it
-- takes, are the web API's to say (DICE_COMBINES); here it's only checked
-- that both are cards and the numbers make sense, then the bag is counted
-- and changed under the herzie's lock.
--
-- 'bag-full': the new dice would start a stack of their own in a bag with no
-- slot left for one, with some of the old ones still in theirs. As
-- bag_would_overflow has it (00152), a change that doesn't grow the bag is
-- never refused: BANK_SLOT_COUNT 18 and BANK_EXPANSION_SLOTS 12, by hand as
-- there.
create or replace function public.combine_dice(
  p_user  uuid,
  p_from  text,
  p_into  text,
  p_count int,
  p_times int
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_need   int;
  v_have   int;
  v_slots  int;
  v_grows  boolean;
begin
  if p_count is null or p_count < 1 or p_times is null or p_times < 1
     or p_from = p_into then
    raise exception 'combine_dice: bad recipe % x% -> % x%',
      p_from, p_count, p_into, p_times;
  end if;

  select 18 + 12 * h.bank_expansions into v_slots
    from public.herzies h
   where h.user_id = p_user
     for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  perform public.wilds_return_drops(null, p_user);

  if (select count(*) from public.items where id in (p_from, p_into)) < 2 then
    return jsonb_build_object('ok', false, 'reason', 'unknown-dice');
  end if;

  v_need := p_count * p_times;
  select count(*) into v_have
    from public.item_units u
   where u.user_id = p_user and u.item_id = p_from
     and u.equipped_slot is null
     and not exists (select 1 from public.loadout_items li
                      where li.unit_id = u.id);
  if v_have < v_need then
    return jsonb_build_object(
      'ok', false, 'reason', 'not-enough', 'have', v_have, 'need', v_need);
  end if;

  v_grows := v_have > v_need
    and not exists (
      select 1 from public.item_units u
       where u.user_id = p_user and u.item_id = p_into
         and u.equipped_slot is null
         and not exists (select 1 from public.loadout_items li
                          where li.unit_id = u.id));
  if v_grows and public.bag_slots_used(p_user) >= v_slots then
    return jsonb_build_object('ok', false, 'reason', 'bag-full');
  end if;

  -- All or nothing, oldest first (wilds_spend_bits, 00154).
  if not public.wilds_spend_bits(
           p_user, jsonb_build_object(p_from, v_need)) then
    raise exception 'combine_dice: counted % % but could not spend %',
      v_have, p_from, v_need;
  end if;

  insert into public.item_units (user_id, item_id)
  select p_user, p_into from generate_series(1, p_times);

  return jsonb_build_object(
    'ok', true, 'made', p_times, 'state', public.item_state(p_user));
end;
$$;

revoke execute on function public.combine_dice(uuid, text, text, int, int)
  from public, anon, authenticated;

-- Tuning is gone (00154's wilds_tune): bits no longer raise a level.
drop function if exists public.wilds_tune(uuid, uuid, text[], int, int, jsonb);

-- The bits' cards: what they're for now (items.ts). Nothing takes Resonite.
update public.items
   set description =
         'Crafting bit from the Wilds. Crafts Wilds instruments in the Void.'
 where id in ('tonewood', 'sky-string', 'storm-hide');
update public.items
   set description =
         'Crafting bit from the Wilds. Might be useful in the Void… at some point.'
 where id = 'resonite';
