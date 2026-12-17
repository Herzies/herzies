-- More than one herzie per account (specs/multi-herzie.md, phase 2): the
-- slots an account has opened, hatching another herzie, and switching which
-- one is played. 00180 gave herzies an account and an `active` flag; this is
-- what moves them.
--
-- An account plays one herzie at a time. The others are benched: they earn
-- nothing, and their streak is held where it stood.

-- Slots a set of herzie levels opens. Equal to unlockedSlots
-- (packages/shared/src/herzie-slots.ts); an integration test keeps them so.
-- The second opens with any herzie at level 10, the third when the levels
-- total 20.
create function public.unlocked_slots(p_levels int[])
returns int
language sql
immutable
set search_path = ''
as $$
  select 1
       + (coalesce(max(l), 0) >= 10)::int
       + (coalesce(sum(l), 0) >= 20)::int
    from unnest(p_levels) as l;
$$;
revoke execute on function public.unlocked_slots(int[]) from public, anon, authenticated;

-- The slots an account has opened. An opened slot stays open: this raises
-- accounts.slots to what its herzies' levels open now, and never lowers it.
-- Everything that lists, hatches or (later) deletes a herzie asks here first,
-- so a slot is on record before the herzie that earned it can go.
create function public.account_slots(p_account uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slots int;
begin
  update public.accounts a
     set slots = greatest(a.slots, public.unlocked_slots(array(
           select h.level from public.herzies h
            where h.account_id = p_account and h.deleted_at is null)))
   where a.account_id = p_account
  returning a.slots into v_slots;
  return coalesce(v_slots, 1);
end;
$$;
revoke execute on function public.account_slots(uuid) from public, anon, authenticated;

-- Takes the herzie an account is playing off the field, so another can be
-- put on. Returns why not, or null when it's done (or there was none).
--
-- A herzie on the Wilds stays: leaving by switching would be a way out of a
-- fight. Its open trades are called off, as the other side would be left
-- waiting on a herzie that can't answer.
create function public.bench_active_herzie(p_account uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_player uuid;
  v_wilds  timestamptz;
begin
  select h.user_id, h.wilds_until into v_player, v_wilds
    from public.herzies h
   where h.account_id = p_account and h.active
     for update;
  if not found then
    return null;
  end if;
  if v_wilds is not null and v_wilds > now() then
    return 'in-wilds';
  end if;

  update public.trades
     set state = 'cancelled', updated_at = now()
   where (initiator_id = v_player or target_id = v_player)
     and state not in ('completed', 'cancelled');

  update public.herzies
     set active = false, benched_at = now(), now_playing = null
   where user_id = v_player;
  return null;
end;
$$;
revoke execute on function public.bench_active_herzie(uuid) from public, anon, authenticated;

-- Hatches a herzie for an account and makes it the one being played.
-- Returns {ok, id} or {ok: false, reason}: no-slot, too-many-new, name-taken,
-- code-taken, in-wilds.
--
-- An account's first herzie is keyed by the login's own id and starts in the
-- tutorial, as before accounts (00180, 00178). Any later one gets a key of
-- its own and no tutorial: its player has been through it.
create function public.create_herzie(
  p_account     uuid,
  p_name        text,
  p_appearance  jsonb,
  p_friend_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_first  boolean;
  v_live   int;
  v_reason text;
  v_id     uuid;
begin
  -- One at a time per account: two hatches at once must not both fit the
  -- last slot.
  perform pg_advisory_xact_lock(hashtextextended(p_account::text, 0));

  v_first := not exists (
    select 1 from public.accounts a where a.account_id = p_account);

  select count(*) into v_live
    from public.herzies h
   where h.account_id = p_account and h.deleted_at is null;
  if v_live >= public.account_slots(p_account) then
    return jsonb_build_object('ok', false, 'reason', 'no-slot');
  end if;

  -- Three in any seven days. Deleted herzies count: they are kept that long
  -- before they are purged, which is what makes this hold.
  if (select count(*) from public.herzies h
       where h.account_id = p_account
         and h.created_at > now() - interval '7 days') >= 3 then
    return jsonb_build_object('ok', false, 'reason', 'too-many-new');
  end if;

  if exists (select 1 from public.herzies h where lower(h.name) = lower(p_name)) then
    return jsonb_build_object('ok', false, 'reason', 'name-taken');
  end if;
  if exists (select 1 from public.herzies h where h.friend_code = p_friend_code) then
    return jsonb_build_object('ok', false, 'reason', 'code-taken');
  end if;

  v_reason := public.bench_active_herzie(p_account);
  if v_reason is not null then
    return jsonb_build_object('ok', false, 'reason', v_reason);
  end if;

  -- A later herzie's billing clock starts now, like one switched to: the
  -- minutes before this moment were the last herzie's to claim.
  insert into public.herzies (
    user_id, account_id, name, appearance, friend_code, tutorial,
    last_billed_at, last_synced_at
  )
  values (
    case when v_first then p_account else gen_random_uuid() end,
    p_account, p_name, p_appearance, p_friend_code, v_first,
    case when v_first then null else now() end,
    case when v_first then null else now() end
  )
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke execute on function public.create_herzie(uuid, text, jsonb, text) from public, anon, authenticated;

-- Makes another of an account's herzies the one being played. p_herzie is
-- herzies.id. Returns {ok} or {ok: false, reason}: not-found, in-wilds.
create function public.switch_herzie(p_account uuid, p_herzie uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.herzies%rowtype;
  v_reason text;
  v_today  date := (now() at time zone 'utc')::date;
  v_streak text;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_account::text, 0));

  select * into v_target
    from public.herzies h
   where h.id = p_herzie and h.account_id = p_account and h.deleted_at is null
     for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  if v_target.active then
    return jsonb_build_object('ok', true);
  end if;

  v_reason := public.bench_active_herzie(p_account);
  if v_reason is not null then
    return jsonb_build_object('ok', false, 'reason', v_reason);
  end if;

  -- A streak that was alive when the herzie was benched (it had listened
  -- that day or the day before) is still alive now: it reads as if the
  -- herzie last listened yesterday, so today's listening carries it on and a
  -- missed day ends it, as for any herzie. The days are UTC, as processSync
  -- counts them. A streak already broken when it was benched stays broken.
  v_streak := v_target.streak_last_date;
  if v_target.benched_at is not null
     and nullif(v_streak, '') is not null
     and v_streak::date >= (v_target.benched_at at time zone 'utc')::date - 1
     and v_streak::date < v_today - 1 then
    v_streak := to_char(v_today - 1, 'YYYY-MM-DD');
  end if;

  -- Its billing clock starts now: the minutes before this moment were the
  -- last herzie's to claim, and a benched herzie earns nothing.
  update public.herzies
     set active = true,
         benched_at = null,
         streak_last_date = v_streak,
         last_billed_at = now(),
         last_synced_at = now()
   where user_id = v_target.user_id;

  return jsonb_build_object('ok', true);
end;
$$;
revoke execute on function public.switch_herzie(uuid, uuid) from public, anon, authenticated;

-- An account's herzies for the Select herzie screen, oldest first, and the
-- slots it has opened (HerzieList in packages/shared/src/herzie-slots.ts).
create function public.herzies_json(p_account uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'slots', public.account_slots(p_account),
    'herzies', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', h.id,
               'name', h.name,
               'level', h.level,
               'stage', h.stage,
               'class', h.class,
               'friendCode', h.friend_code,
               'appearance', h.appearance,
               'equipped', h.equipped,
               'active', h.active
             ) order by h.created_at, h.id)
        from public.herzies h
       where h.account_id = p_account and h.deleted_at is null
    ), '[]'::jsonb)
  );
$$;
revoke execute on function public.herzies_json(uuid) from public, anon, authenticated;
