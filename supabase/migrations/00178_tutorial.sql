-- ===========================================================================
-- 00178 — The tutorial: a new herzie's first trip round the Crystal
--
-- A herzie hatches with `tutorial` set (the web's POST /herzie), and every
-- herzie still at level 1 when this comes in is given it too (they've yet to
-- find their way round the loop); the rest have it off. While it's set the
-- app walks the player once through the loop (play music, watch the
-- resonance fill, attune at the Crystal), and two things go differently
-- here:
--
--   * tutorial_charge fills the resonance at once, with p_xp waiting in it,
--     so the first fill-up takes seconds instead of three hours. The app
--     asks for it (the tutorial function) once music has played a moment.
--   * crystal_attune puts down exactly the items it's handed (the starter
--     finds, picked by attuneCrystal) whatever the drop minutes say, leaves
--     those minutes for the next attune, and ends the tutorial.
--
-- Skipping (the tutorial function) only clears the flag.
--
-- Apply before deploying the website (its POST /herzie sets the column) and
-- the tutorial, attune-crystal and sync functions.
-- ===========================================================================

-- herzies is written by every sync: wait for its lock a few seconds at
-- most, rather than hold everyone up behind a slow query. Failing here
-- changes nothing; run it again.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.herzies
  ADD COLUMN IF NOT EXISTS tutorial boolean NOT NULL DEFAULT false;

-- Hatched before the tutorial and still at level 1: taken through it too,
-- from wherever their resonance stands.
UPDATE public.herzies SET tutorial = true WHERE level = 1;

-- Fills a tutorial herzie's resonance. Asking again changes nothing (it's
-- already full, the XP already there); a herzie out of the tutorial gets its
-- row back untouched.
CREATE OR REPLACE FUNCTION public.tutorial_charge(
  p_user  uuid,
  p_xp    numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_h   public.herzies%ROWTYPE;
  v_xp  numeric := greatest(0, least(coalesce(p_xp, 0), 10000));
BEGIN
  SELECT * INTO v_h FROM public.herzies WHERE user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'herzie not found';
  END IF;

  IF v_h.tutorial THEN
    UPDATE public.herzies
       SET crystal_fill = greatest(crystal_fill, public.crystal_capacity(crystal_tier)),
           crystal_xp   = greatest(crystal_xp, v_xp)
     WHERE user_id = p_user
    RETURNING * INTO v_h;
  END IF;

  RETURN to_jsonb(v_h);
END;
$$;

-- crystal_attune as 00159, plus the tutorial's attune: the items handed in
-- are its starter finds (at most 5), not rolls.
CREATE OR REPLACE FUNCTION public.crystal_attune(
  p_user              uuid,
  p_expected_attunes  integer,
  p_rolls             integer,
  p_items             jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_h      public.herzies%ROWTYPE;
  v_xp     integer;
  v_rolls  integer;
  v_most   integer;
  v_given  integer := 0;
BEGIN
  SELECT * INTO v_h FROM public.herzies WHERE user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'herzie not found';
  END IF;
  IF v_h.crystal_attunes IS DISTINCT FROM p_expected_attunes THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'stale',
      'herzie', to_jsonb(v_h));
  END IF;

  v_xp := greatest(0, floor(v_h.crystal_xp))::integer;
  IF v_h.tutorial THEN
    v_rolls := 0;
    v_most  := 5;
  ELSE
    v_rolls := greatest(0, least(coalesce(p_rolls, 0),
                 floor(v_h.crystal_drop_minutes / 10)::integer, 60));
    v_most  := v_rolls * 3;
  END IF;

  IF v_most > 0 AND jsonb_typeof(p_items) = 'array' THEN
    INSERT INTO public.pending_drops (user_id, item_id, dropped_at)
    SELECT p_user, i.id, now() + interval '45 seconds'
      FROM (SELECT e AS item_id
              FROM jsonb_array_elements_text(p_items) WITH ORDINALITY AS t(e, n)
             WHERE n <= v_most) AS x
      JOIN public.items i ON i.id = x.item_id;
    GET DIAGNOSTICS v_given = ROW_COUNT;
  END IF;

  UPDATE public.herzies
     SET pending_xp           = pending_xp + v_xp,
         crystal_xp           = greatest(0, crystal_xp - v_xp),
         crystal_drop_minutes = greatest(0, crystal_drop_minutes - v_rolls * 10),
         crystal_luck         = CASE
           WHEN crystal_drop_minutes - v_rolls * 10 <= 0 THEN NULL
           ELSE crystal_luck
         END,
         crystal_fill         = 0,
         crystal_attunes      = crystal_attunes + 1,
         tutorial             = false
   WHERE user_id = p_user
  RETURNING * INTO v_h;

  RETURN jsonb_build_object(
    'ok', true,
    'xp', v_xp,
    'rolls', v_rolls,
    'given', v_given,
    'herzie', to_jsonb(v_h),
    'pendingDrops', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'id', d.id, 'itemId', d.item_id, 'droppedAt', d.dropped_at,
               'wilds', d.wilds
             ) ORDER BY d.dropped_at), '[]'::jsonb)
        FROM public.pending_drops d
       WHERE d.user_id = p_user
         AND (NOT d.wilds OR public.wilds_event_live(d.source_event))
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.tutorial_charge(uuid, numeric)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.crystal_attune(uuid, integer, integer, jsonb)
  FROM PUBLIC, anon, authenticated;
