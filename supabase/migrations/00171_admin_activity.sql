-- The control panel's activity trend (/admin): for each of the last
-- `p_days` UTC days, how many herzies were active and how many of them
-- played, i.e. did something in the game beyond the listening the app
-- logs on its own.
--
-- Played means any of: a chat message, a trade opened or completed, a
-- market listing put up or bought, a friend request sent, a duel, an
-- event reward claimed, a quest accepted or claimed, a Tower run or chest,
-- a boss fight joined, a store order. Chat is only kept for a short while
-- (00026), so older days count it as nothing.
--
-- Read through the service role by /api/admin/activity. `p_exclude`
-- leaves the owner's own accounts (ADMIN_USER_IDS) out.

create index if not exists listen_log_listened_at_idx
  on public.listen_log (listened_at, user_id);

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
  since as (
    select first_day, today, first_day::timestamp at time zone 'utc' as at
    from bounds
  ),
  plays as (
    select x.at, x.user_id
    from since, (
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
    where x.at >= since.at
  ),
  activity as (
    select (l.listened_at at time zone 'utc')::date as day, l.user_id,
      false as played
    from public.listen_log l, since
    where l.listened_at >= since.at
    union all
    select (p.at at time zone 'utc')::date, p.user_id, true
    from plays p
    union all
    select td.day, td.user_id, true
    from public.tower_daily td, since
    where td.day >= since.first_day
  ),
  per_day as (
    select
      a.day,
      count(distinct a.user_id) as active,
      count(distinct a.user_id) filter (where a.played) as players
    from activity a
    where a.user_id is not null and a.user_id <> all (p_exclude)
    group by a.day
  )
  select g.d::date, coalesce(p.active, 0)::int, coalesce(p.players, 0)::int
  from since
  cross join lateral generate_series(
    since.first_day::timestamp, since.today::timestamp, interval '1 day'
  ) as g(d)
  left join per_day p on p.day = g.d::date
  order by 1;
$$;

revoke execute on function public.admin_activity_daily(int, uuid[]) from public, anon, authenticated;
