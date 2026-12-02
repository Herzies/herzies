-- The control panel's activity trend (/admin): for each of the last
-- `p_days` UTC days, how many herzies were active and how many of them
-- played, i.e. did something in the game beyond the listening the app
-- logs on its own.
--
-- admin_activity_events is what counts as activity, shared with the
-- retention table (00172). Played means any of: a chat message, a trade
-- opened or completed, a market listing put up or bought, a friend request
-- sent, a duel, an event reward claimed, a quest accepted or claimed, a
-- Tower run or chest, a boss fight joined, a store order. Chat is only kept
-- for a short while (00026), so older days count it as nothing. A Tower run
-- (tower_daily) only has its day, so it counts at that day's midnight UTC.
--
-- Read through the service role by /api/admin/activity. `p_exclude`
-- leaves the owner's own accounts (ADMIN_USER_IDS) out.

create index if not exists listen_log_listened_at_idx
  on public.listen_log (listened_at, user_id);

create or replace function public.admin_activity_events(p_since timestamptz)
returns table (at timestamptz, user_id uuid, played boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select l.listened_at, l.user_id, false
  from public.listen_log l
  where l.listened_at >= p_since
  union all
  select x.at, x.user_id, true
  from (
    select created_at, user_id from public.chat_messages
    union all select created_at, initiator_id from public.trades
    union all
      select updated_at, target_id from public.trades
      where state = 'completed'
    union all select created_at, seller_id from public.market_listings
    union all select sold_at, buyer_id from public.market_listings
    union all select created_at, from_user_id from public.friend_requests
    union all select created_at, a from public.duel_results
    union all select created_at, b from public.duel_results
    union all select claimed_at, user_id from public.event_claims
    union all select accepted_at, user_id from public.user_quests
    union all select claimed_at, user_id from public.user_quests
    union all select opened_at, user_id from public.tower_chests
    union all select locked_at, user_id from public.boss_participants
    union all select created_at, user_id from public.store_orders
  ) as x(at, user_id)
  where x.at >= p_since and x.user_id is not null
  union all
  select td.day::timestamp at time zone 'utc', td.user_id, true
  from public.tower_daily td
  where td.day >= (p_since at time zone 'utc')::date;
$$;

create or replace function public.admin_activity_daily(
  p_days int,
  p_exclude uuid[] default '{}'
)
returns table (day date, active int, players int)
language sql
stable
security definer
set search_path = ''
as $$
  with bounds as (
    select
      today - (least(greatest(p_days, 1), 366) - 1) as first_day,
      today
    from (select (now() at time zone 'utc')::date as today) t
  ),
  per_day as (
    select
      (e.at at time zone 'utc')::date as day,
      count(distinct e.user_id) as active,
      count(distinct e.user_id) filter (where e.played) as players
    from bounds,
      public.admin_activity_events(bounds.first_day::timestamp at time zone 'utc') e
    where e.user_id <> all (p_exclude)
    group by 1
  )
  select g.d::date, coalesce(p.active, 0)::int, coalesce(p.players, 0)::int
  from bounds
  cross join lateral generate_series(
    bounds.first_day::timestamp, bounds.today::timestamp, interval '1 day'
  ) as g(d)
  left join per_day p on p.day = g.d::date
  order by 1;
$$;

revoke execute on function public.admin_activity_events(timestamptz) from public, anon, authenticated;
revoke execute on function public.admin_activity_daily(int, uuid[]) from public, anon, authenticated;
