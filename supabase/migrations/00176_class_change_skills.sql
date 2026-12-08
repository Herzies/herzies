-- A herzie's skills are its class's, even when the class is changed by
-- hand (choose_class never changes one).
--
-- - grant_earned_skills (00164) also teaches the skills a class starts
--   with (no minLevel in SKILL_DEFS, skills.ts), so its list is every
--   skill of every class (CLASS_DEFS[*].skills, classes.ts).
-- - When herzies.class is set or changed, the herzie's skills go and it
--   learns its new class's, as at its level (no skill is two classes').
-- - Whoever's class was changed by hand already loses the old class's
--   skills now, and learns the new one's.

create or replace function public.grant_earned_skills(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_level int;
  v_class text;
begin
  select level, class into v_level, v_class
    from public.herzies where user_id = p_user_id;
  if not found or v_class is null then
    return;
  end if;

  insert into public.herzie_skills (user_id, skill_id)
  select p_user_id, u.skill_id
    from (values
      ('bard',           'soothing-drones',      0, null::text, 0),
      ('bard',           'resurrect',            0, null,       0),
      ('bard',           'haste',               15, null,       0),
      ('bard',           'rage',                20, null,       0),
      ('bard',           'silencio',            25, 'rage',     3),
      ('bard',           'focus',               30, 'rage',     8),
      ('record_slinger', 'backspin',             0, null,       0),
      ('record_slinger', 'shuffle',             15, null,       0),
      ('record_slinger', 'multispin',           20, 'shuffle',  8),
      ('record_slinger', 'forbidden-frequency', 30, null,       0),
      ('percussionist',  'cymbrella',            0, null,       0),
      ('percussionist',  'taunt',                0, null,       0),
      ('percussionist',  'rimshot',             15, null,       0),
      ('percussionist',  'cymbal-trap',         20, 'rimshot',  5)
    ) as u(class, skill_id, min_level, req_skill, req_level)
   where u.class = v_class
     and v_level >= u.min_level
     and (u.req_skill is null or exists (
       select 1 from public.herzie_skills s
        where s.user_id = p_user_id
          and s.skill_id = u.req_skill
          and s.level >= u.req_level))
  on conflict do nothing;
end;
$$;

revoke execute on function public.grant_earned_skills(uuid) from public, anon, authenticated;

-- A class set or changed: the old class's skills go (none, choosing one),
-- and the new class's are learned from scratch. No class: no skills.
create or replace function public.class_change_skills()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.herzie_skills where user_id = new.user_id;
  perform public.grant_earned_skills(new.user_id);
  return new;
end;
$$;

revoke execute on function public.class_change_skills() from public, anon, authenticated;

drop trigger if exists herzies_class_change_skills on public.herzies;
create trigger herzies_class_change_skills
  after update of class on public.herzies
  for each row
  when (new.class is distinct from old.class)
  execute function public.class_change_skills();

-- Classes changed by hand before now. Skills of the class kept, with
-- their levels; the rest go.
delete from public.herzie_skills s
 using public.herzies h
 where h.user_id = s.user_id
   and s.skill_id <> all (case h.class
     when 'bard' then
       array['soothing-drones', 'resurrect', 'haste', 'rage', 'silencio', 'focus']
     when 'record_slinger' then
       array['backspin', 'shuffle', 'multispin', 'forbidden-frequency']
     when 'percussionist' then
       array['cymbrella', 'taunt', 'rimshot', 'cymbal-trap']
     else array[]::text[]
   end);

select public.grant_earned_skills(h.user_id)
  from public.herzies h
 where h.class is not null;
