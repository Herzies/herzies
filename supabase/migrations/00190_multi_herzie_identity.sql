-- Accounts and players (specs/multi-herzie.md, phase 1).
--
-- Until now one login had one herzie, and the login's id was the herzie's
-- key everywhere: herzies.user_id, every p_user argument, the Town ticket.
-- An account is about to hold several herzies, so the two ids part ways:
--
--   * herzies.account_id is the login (auth.users, through public.accounts).
--   * herzies.user_id is the PLAYER id: the key of one herzie. Every herzie
--     that exists keeps its value, so no other table's rows move. A herzie
--     made later may get a fresh uuid instead.
--
-- Nothing downstream changes: the functions that take "the uid" still get a
-- herzie's key. The servers turn a login into its active herzie once, with
-- active_player(), before calling them.
--
-- Safe to apply before the code that knows about it: a herzie inserted
-- without an account_id is taken to be its login's own (the trigger below),
-- which is what every caller written before this migration means.

-- 1. What belongs to the person rather than to one herzie.
create table public.accounts (
  account_id uuid primary key references auth.users(id) on delete cascade,
  -- Herzie slots opened so far. Only ever raised (phase 2).
  slots smallint not null default 1 check (slots between 1 and 3),
  -- Game master (00133): every herzie of a GM is a GM. Set by hand:
  --   update public.accounts set gm = true where account_id = '…';
  gm boolean not null default false,
  created_at timestamptz not null default now()
);

-- The servers read it with the service role. Clients never do: the GM mark
-- reaches them on the Town ticket and on chat messages.
alter table public.accounts enable row level security;
revoke all on public.accounts from anon, authenticated;

insert into public.accounts (account_id, gm)
select user_id, gm from public.herzies;

-- 2. Which account a herzie belongs to, and which of an account's herzies is
--    being played.
alter table public.herzies
  add column account_id uuid,
  add column active boolean not null default true,
  add column deleted_at timestamptz,
  add column benched_at timestamptz;

-- The backfill is not a change to any herzie: keep updated_at where it was,
-- and the guards and grant triggers out of it.
alter table public.herzies disable trigger user;
update public.herzies set account_id = user_id;
alter table public.herzies enable trigger user;

alter table public.herzies
  alter column account_id set not null,
  add constraint herzies_account_id_fkey
    foreign key (account_id) references public.accounts(account_id) on delete cascade,
  -- user_id is a herzie's key now, not a login.
  drop constraint herzies_user_id_fkey,
  add constraint herzies_deleted_not_active
    check (not (active and deleted_at is not null));

-- One herzie is played at a time. idx_herzies_user_id (00001) stays unique:
-- it is what the tables keyed by a player point at.
create unique index idx_herzies_one_active on public.herzies (account_id) where active;
create index idx_herzies_account on public.herzies (account_id);

-- A herzie inserted without an account is its login's first: user_id is the
-- login's id, as it was for every herzie before this migration. The account
-- row is made here so no inserter has to remember it.
create function public.herzies_account_default()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.account_id is null then
    new.account_id := new.user_id;
  end if;
  insert into public.accounts (account_id)
  values (new.account_id)
  on conflict do nothing;
  return new;
end;
$$;
revoke execute on function public.herzies_account_default() from public, anon, authenticated;

create trigger herzies_account_default
  before insert on public.herzies
  for each row execute function public.herzies_account_default();

-- The herzie an account is playing, or null if it has none.
create function public.active_player(p_account uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select user_id from public.herzies where account_id = p_account and active;
$$;
revoke execute on function public.active_player(uuid) from public, anon, authenticated;

-- 3. Row-level security compared auth.uid() with a player column. A login's
--    players are now a set. Clients can't read herzies.user_id (00093), so
--    the set comes from a definer function. It hands a caller nothing but
--    their own ids, and anon an empty set.
create function public.my_players()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select user_id from public.herzies where account_id = (select auth.uid());
$$;

alter policy "Users can see own claims" on public.event_claims
  using (user_id in (select public.my_players()));

alter policy "Users can see own friend requests" on public.friend_requests
  using (
    from_user_id in (select public.my_players())
    or to_user_id in (select public.my_players())
  );

alter policy "Users can see own trades" on public.trades
  using (
    initiator_id in (select public.my_players())
    or target_id in (select public.my_players())
  );

alter policy "Own titles" on public.herzie_titles
  using (user_id in (select public.my_players()));

alter policy "Users can read own listen_log" on public.listen_log
  using (user_id in (select public.my_players()));

alter policy "Users can insert own listen_log" on public.listen_log
  with check (user_id in (select public.my_players()));

-- Clients have no write grant on herzies (00094); these keep the policies
-- saying the right thing should one ever be granted.
alter policy "Authenticated users can insert own herzie" on public.herzies
  with check (auth.uid() = account_id and auth.uid() is not null);

alter policy "Authenticated users can update own herzie" on public.herzies
  using (auth.uid() = account_id)
  with check (auth.uid() = account_id);

alter policy "Authenticated users can delete own herzie" on public.herzies
  using (auth.uid() = account_id);

-- 4. Tables that hold one herzie's rows but pointed at the login. They point
--    at the herzie now, so its rows go when it goes and a later herzie on the
--    same account inherits nothing.
--
--    NOT VALID: rows left behind by herzies deleted before this migration
--    have no herzie to point at. What happens to them is decided separately;
--    until then the constraints hold for every new row and are not checked
--    against the old ones.
do $$
declare
  r record;
  fk text;
begin
  for r in
    select * from (values
      ('trades', 'initiator_id'),
      ('trades', 'target_id'),
      ('event_claims', 'user_id'),
      ('listen_log', 'user_id'),
      ('chat_messages', 'user_id'),
      ('friend_requests', 'from_user_id'),
      ('friend_requests', 'to_user_id'),
      ('hint_plays', 'user_id'),
      ('boss_damage', 'user_id'),
      ('merchant_purchases', 'user_id'),
      ('tower_progress', 'user_id'),
      ('tower_daily', 'user_id'),
      ('herzie_xp_monthly', 'user_id'),
      ('user_quests', 'user_id'),
      ('tower_chests', 'user_id')
    ) as t(tbl, col)
  loop
    fk := r.tbl || '_' || r.col || '_fkey';
    execute format(
      'alter table public.%I drop constraint %I, '
      'add constraint %I foreign key (%I) '
      'references public.herzies(user_id) on delete cascade not valid',
      r.tbl, fk, fk, r.col
    );
  end loop;
end;
$$;

-- 5. Store orders stay the account's (store_orders.user_id is the login).
--    player_id is the herzie that was being played at checkout, and the one
--    the purchase goes to.
alter table public.store_orders
  add column player_id uuid references public.herzies(user_id) on delete set null;

update public.store_orders o
   set player_id = o.user_id
 where exists (select 1 from public.herzies h where h.user_id = o.user_id);

-- The herzie an order's purchase goes to: the order's own, or, if that one is
-- gone by the time the money arrives (or the order predates player_id), the
-- one the account is playing. A paid purchase follows the account.
create function public.store_order_player(p_session_id text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select h.user_id from public.herzies h
      where h.user_id = o.player_id and h.deleted_at is null),
    public.active_player(o.user_id)
  )
  from public.store_orders o
  where o.stripe_checkout_session_id = p_session_id;
$$;
revoke execute on function public.store_order_player(text) from public, anon, authenticated;

-- As 00132, with the grant landing on store_order_player.
create or replace function public.fulfill_store_order(
  p_session_id text,
  p_event_id text,
  p_to_ground boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.store_orders;
  v_player uuid;
begin
  select * into o from public.store_orders
    where stripe_checkout_session_id = p_session_id for update;

  if not found then return false; end if;
  -- Idempotency, covering every branch below: Stripe retries webhooks, and the
  -- test-mode checkout path calls this directly. The row lock above plus this
  -- check is what stops a retry paying out twice.
  if o.status = 'completed' then return true; end if;

  v_player := public.store_order_player(p_session_id);

  if o.grant_emote_id is not null then
    update public.herzies
      set emotes = array_append(emotes, o.grant_emote_id)
      where user_id = v_player
        and not (o.grant_emote_id = any(emotes));
  elsif o.grant_bank_expansions is not null then
    -- Never capped here: the cap (MAX_BANK_EXPANSIONS) is enforced at checkout,
    -- before money moves. By now the money is taken, and refusing to grant would
    -- destroy a paid purchase.
    update public.herzies
      set bank_expansions = bank_expansions + o.grant_bank_expansions
      where user_id = v_player;
  elsif o.grant_item_id is not null then
    if p_to_ground then
      -- Deliberately a direct INSERT and NOT roll_pending_drops: that function
      -- enforces GROUND_DROP_CAP and returns 0 when the ground is full, which
      -- for a paid item would silently destroy the purchase. A bought item is
      -- never subject to the drop cap. Do not "consolidate" these two.
      insert into public.pending_drops (user_id, item_id)
      values (v_player, o.grant_item_id);
    else
      insert into public.item_units (user_id, item_id)
      values (v_player, o.grant_item_id);
    end if;
  else
    update public.herzies
      set currency = currency + o.currency_amount
      where user_id = v_player;
  end if;

  update public.store_orders
    set status = 'completed', stripe_event_id = p_event_id, completed_at = now()
    where id = o.id;

  return true;
end;
$$;

-- 6. Realtime. The private "trade:<id>" topics are authorised against
--    auth.uid() (00058), so they are named by the login, while a trade names
--    its two herzies. Broadcast to each herzie's account.

-- As 00058.
create or replace function public.broadcast_trade_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  initiator record;
  target_account uuid;
begin
  -- Only a freshly created invite is worth notifying about. Joins, locks,
  -- accepts and cancels are UPDATEs and this trigger is INSERT-only, but the
  -- guard keeps that intent explicit if a trade is ever inserted mid-flow.
  if new.state is distinct from 'pending' then
    return null;
  end if;

  select name, friend_code
    into initiator
  from public.herzies
  where user_id = new.initiator_id;

  select account_id
    into target_account
  from public.herzies
  where user_id = new.target_id;

  -- A failed broadcast must never roll back the trade. This trigger runs
  -- inside the INSERT's transaction, and trades move real items and currency,
  -- so a transient realtime.send error (a missing realtime.messages partition
  -- is the usual cause) would otherwise turn a notification problem into a
  -- "you can't start a trade" problem. The fallback poll in lib.rs covers the
  -- dropped notification.
  begin
    perform realtime.send(
      jsonb_build_object(
        'tradeId', new.id,
        'fromName', coalesce(initiator.name, 'Unknown'),
        'fromFriendCode', coalesce(initiator.friend_code, '')
      ),
      'trade_request',                     -- event name clients listen for
      'trade:' || target_account::text,    -- topic (matches the channel name)
      true                                 -- private (see the policy in 00058)
    );
  exception
    when others then
      raise warning 'broadcast_trade_request failed for trade %: %', new.id, sqlerrm;
  end;

  return null;
end;
$$;

-- As 00157.
create or replace function public.broadcast_trade_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  payload jsonb;
  account uuid;
begin
  payload := jsonb_build_object(
    'id', new.id,
    'initiatorId', new.initiator_id,
    'targetId', new.target_id,
    'initiatorOffer', new.initiator_offer,
    'targetOffer', new.target_offer,
    'state', new.state,
    'initiatorAccepted', new.initiator_accepted,
    'targetAccepted', new.target_accepted,
    'createdAt', new.created_at,
    'expiresAt', new.expires_at,
    'version', new.version
  );

  -- As in 00058: a failed broadcast must never roll back the change itself
  -- (trades move real items and currency). The client's fallback poll picks
  -- up anything dropped.
  begin
    for account in
      select h.account_id
        from public.herzies h
       where h.user_id in (new.initiator_id, new.target_id)
    loop
      perform realtime.send(
        payload, 'trade_update', 'trade:' || account::text, true
      );
    end loop;
  exception
    when others then
      raise warning 'broadcast_trade_update failed for trade %: %', new.id, sqlerrm;
  end;

  return null;
end;
$$;

-- As 00133, with the GM mark read from the sender's account.
create or replace function public.broadcast_chat_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  sender record;
begin
  select h.name, h.friend_code, a.gm
    into sender
  from public.herzies h
  join public.accounts a on a.account_id = h.account_id
  where h.user_id = new.user_id;

  perform realtime.send(
    jsonb_build_object(
      'id', new.id,
      'userId', new.user_id,
      'username', coalesce(sender.name, 'Unknown'),
      'friendCode', sender.friend_code,
      'content', new.content,
      'itemRefs', coalesce(new.item_refs, '{}'::text[]),
      'userRefs', coalesce(new.user_refs, '{}'::text[]),
      'createdAt', new.created_at
    ) || case when coalesce(sender.gm, false)
              then jsonb_build_object('gm', true) else '{}'::jsonb end,
    'new_message', -- event name clients listen for
    'chat',        -- topic (matches the channel name on the client)
    true           -- private channel (requires Broadcast authorization)
  );
  return null;
end;
$$;
