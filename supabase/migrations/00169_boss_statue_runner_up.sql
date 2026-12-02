-- ===========================================================================
-- 00169 — Statue: a skipped winner's place goes to the next in line
--
-- boss_champion_json (00168) took the skipped herzie (the owner's) off the
-- statue after the awards were picked, then looked for that role's winner
-- at an older fight. A role the owner always wins (Lifesaver: every fight
-- so far) had nobody to fall back on, so the statue kept its stand-in
-- while another herzie had earned the place (Lennart, second Lifesaver on
-- 2026-11-27).
--
-- Now the awards are picked as if the skipped herzie hadn't fought:
-- boss_awards takes `p_skip` and leaves those herzies out before ranking,
-- so the runner-up wins the role (and one award a herzie still holds among
-- the rest). The end screen and titles call it without `p_skip` and are
-- unchanged.
-- ===========================================================================

-- A second argument with a default beside the one-argument function would
-- make every one-argument call ambiguous: replace it. Its callers are SQL
-- functions, which look it up when they run.
drop function if exists public.boss_awards(uuid);

-- A fight's awards (00168), leaving out the herzies in `p_skip`.
create or replace function public.boss_awards(
  p_event uuid,
  p_skip  uuid[] default '{}'::uuid[]
)
returns table (
  user_id uuid,
  role    text,
  points  double precision,
  share   double precision,
  rank    int,
  ranked  int,
  won     boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with recursive fight as (
    select exists (select 1 from public.boss_participants bp
                    where bp.event_id = p_event) as rostered
  ), counted as (
    select d.*
      from public.boss_damage d
      join public.herzies h on h.user_id = d.user_id
     cross join fight f
     where d.event_id = p_event
       and not (d.user_id = any (coalesce(p_skip, '{}')))
       and (not f.rostered or exists (
             select 1 from public.boss_participants bp
              where bp.event_id = p_event and bp.user_id = d.user_id
                and bp.status = 'in'))
  ), points as (
    select c.user_id, r.role, r.ord,
           public.boss_award_points(
             r.role, c.damage, c.adds, c.healing, c.blocked, c.taunt) as points
      from counted c
     cross join (values ('dps', 1), ('tank', 2), ('support', 3)) as r (role, ord)
  ), ranked as (
    select p.user_id, p.role, p.ord, p.points,
           p.points / sum(p.points) over (partition by p.role) as share,
           (row_number() over (partition by p.role
                               order by p.points desc, p.user_id))::int as rank,
           (count(*) over (partition by p.role))::int as ranked
      from points p
     where p.points > 0
  ), picked (role, user_id, roles, users) as (
    -- The claims walked surest first: each step takes the surest left of
    -- a role not won yet by a herzie that hasn't won.
    select null::text, null::uuid, '{}'::text[], '{}'::uuid[]
    union all
    select c.role, c.user_id, p.roles || c.role, p.users || c.user_id
      from picked p
     cross join lateral (
       select r.role, r.user_id
         from ranked r
        where not (r.role = any (p.roles))
          and not (r.user_id = any (p.users))
        order by r.share desc, r.ord, r.rank
        limit 1
     ) c
  )
  select r.user_id, r.role, r.points, r.share, r.rank, r.ranked,
         exists (select 1 from picked k
                  where k.role = r.role and k.user_id = r.user_id) as won
    from ranked r
   order by r.ord, r.rank;
$$;

-- Who the statue shows (00168): each role's winner at the latest fallen
-- boss that had one, the awards picked without the herzies in `p_skip`.
create or replace function public.boss_champion_json(p_skip uuid[] default '{}'::uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with won as (
    select distinct on (a.role) a.role, e.id as event, a.user_id
      from public.events e
      join public.boss_state bs on bs.event_id = e.id
     cross join lateral public.boss_awards(e.id, p_skip) a
     where e.type = 'boss_fight'
       and bs.killed
       and a.won
     order by a.role, bs.killed_at desc nulls last, e.id
  ), champion as (
    select w.role, jsonb_build_object(
             'event', w.event,
             'name', h.name,
             'seed', h.friend_code,
             'stage', h.stage,
             'equipped', h.equipped) as json
      from won w
      join public.herzies h on h.user_id = w.user_id
  )
  select jsonb_build_object(
    'dps', (select c.json from champion c where c.role = 'dps'),
    'tank', (select c.json from champion c where c.role = 'tank'),
    'support', (select c.json from champion c where c.role = 'support')
  );
$$;

revoke execute on function public.boss_awards(uuid, uuid[]) from public, anon, authenticated;
revoke execute on function public.boss_champion_json(uuid[]) from public, anon, authenticated;
