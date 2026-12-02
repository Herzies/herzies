-- The control panel's retention table (/admin): herzies grouped by the
-- UTC week (Monday) they signed up in, the last `p_weeks` weeks, and how
-- many of each group came back.
--
-- Week N is the 7 days starting N weeks after a herzie's own signup, so a
-- Sunday signup isn't judged on the Monday after. A herzie only counts
-- towards week N once that week is over for them: `weekN_of` is how many
-- have got that far, `weekN` how many of those were active in it. Active
-- is anything admin_activity_events (00171) counts, listening included.
-- `recent` is active in the last 7 days, out of everyone in the group.
--
-- Read through the service role by /api/admin/retention. `p_exclude`
-- leaves the owner's own accounts (ADMIN_USER_IDS) out.

create or replace function public.admin_retention_weekly(
  p_weeks int,
  p_exclude uuid[] default '{}'
)
returns table (
  cohort date,
  signed_up int,
  week1 int,
  week1_of int,
  week2 int,
  week2_of int,
  week4 int,
  week4_of int,
  recent int
)
language sql
stable
security definer
set search_path = ''
as $$
  with first_week as (
    select (
      date_trunc('week', now() at time zone 'utc')
      - (least(greatest(p_weeks, 1), 52) - 1) * interval '7 days'
    ) at time zone 'utc' as at
  ),
  members as (
    select
      h.user_id,
      h.created_at,
      date_trunc('week', h.created_at at time zone 'utc')::date as week
    from public.herzies h, first_week
    where h.created_at >= first_week.at
      and h.user_id <> all (p_exclude)
  ),
  seen as (
    select
      m.user_id,
      m.week,
      m.created_at,
      coalesce(bool_or(
        e.at >= m.created_at + interval '7 days'
        and e.at < m.created_at + interval '14 days'
      ), false) as w1,
      coalesce(bool_or(
        e.at >= m.created_at + interval '14 days'
        and e.at < m.created_at + interval '21 days'
      ), false) as w2,
      coalesce(bool_or(
        e.at >= m.created_at + interval '28 days'
        and e.at < m.created_at + interval '35 days'
      ), false) as w4,
      coalesce(bool_or(e.at >= now() - interval '7 days'), false) as recent
    from members m
    left join public.admin_activity_events(
      (select min(created_at) from members)
    ) e on e.user_id = m.user_id
    group by m.user_id, m.week, m.created_at
  )
  select
    s.week,
    count(*)::int,
    count(*) filter (
      where s.w1 and s.created_at + interval '14 days' <= now()
    )::int,
    count(*) filter (where s.created_at + interval '14 days' <= now())::int,
    count(*) filter (
      where s.w2 and s.created_at + interval '21 days' <= now()
    )::int,
    count(*) filter (where s.created_at + interval '21 days' <= now())::int,
    count(*) filter (
      where s.w4 and s.created_at + interval '35 days' <= now()
    )::int,
    count(*) filter (where s.created_at + interval '35 days' <= now())::int,
    count(*) filter (where s.recent)::int
  from seen s
  group by s.week
  order by s.week desc;
$$;

revoke execute on function public.admin_retention_weekly(int, uuid[]) from public, anon, authenticated;
