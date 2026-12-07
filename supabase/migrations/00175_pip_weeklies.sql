-- Pip's weeklies (packages/shared/src/quests.ts): next to his dailies, a set
-- that runs a UTC week, Monday to Monday.
--
-- - user_quests.period: 'daily' or 'weekly'. `day` is the day the quest's
--   period began (a weekly's Monday), so on a Monday both sets share a day;
--   the period keeps them apart.
-- - quest_period_day: the day the running period began. A quest is current
--   while its day is that: quest_dailies, quest_note_progress,
--   quest_note_artist, quest_advance and quests_json ask that instead of
--   "today".
-- - quest_note_progress counts songs and artists from the quest's own day.
-- - quest_claim: the all-done bonus is per giver and period, when all
--   p_set_count of that period's quests are turned in.
-- - Pip's retired dailies (pip_new_artist, pip_artists, pip_oldie) still
--   running today go; finished ones stay to turn in.
-- - Weeklies put in place before this column existed (new code against
--   the old quest_dailies) went in as dailies: they're weeklies.

ALTER TABLE public.user_quests
  ADD COLUMN IF NOT EXISTS period text NOT NULL DEFAULT 'daily'
    CHECK (period IN ('daily', 'weekly'));

UPDATE public.user_quests
   SET period = 'weekly'
 WHERE quest_id LIKE 'pip\_weekly\_%' AND period <> 'weekly';

DELETE FROM public.user_quests
 WHERE quest_id IN ('pip_new_artist', 'pip_artists', 'pip_oldie')
   AND status = 'active'
   AND day = (now() AT TIME ZONE 'utc')::date;

-- ---------------------------------------------------------------------------
-- quest_period_day — the day (UTC) the running period began.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.quest_period_day(p_period text)
RETURNS date
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN p_period = 'weekly'
              THEN date_trunc('week', now() AT TIME ZONE 'utc')::date
              ELSE (now() AT TIME ZONE 'utc')::date END;
$$;

-- ---------------------------------------------------------------------------
-- quest_dailies — p_quests: [{giver, questId, period, title, description,
-- kind, target, params}], the quests as quests.ts makes them. Each goes in
-- for its running period, once.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.quest_dailies(p_user uuid, p_quests jsonb)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.user_quests
    (user_id, giver, quest_id, title, description, kind, params, day, period,
     target)
  SELECT p_user, q->>'giver', q->>'questId', q->>'title', q->>'description',
         q->>'kind',
         CASE WHEN q->>'kind' = 'minutes'
              THEN coalesce(q->'params', '{}'::jsonb)
                   || jsonb_build_object('start', coalesce(h.total_minutes_listened, 0))
              ELSE coalesce(q->'params', '{}'::jsonb) END,
         public.quest_period_day(p.period),
         p.period,
         greatest(1, coalesce((q->>'target')::int, 1))
    FROM jsonb_array_elements(p_quests) AS q
   CROSS JOIN LATERAL (
     SELECT CASE WHEN q->>'period' = 'weekly' THEN 'weekly' ELSE 'daily' END
       AS period
   ) AS p
    LEFT JOIN public.herzies h ON h.user_id = p_user
  ON CONFLICT (user_id, quest_id, day) DO NOTHING;
$$;

-- ---------------------------------------------------------------------------
-- quest_note_progress — as 00174, for each current quest from its own day.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.quest_note_progress(
  p_user   uuid,
  p_title  text,
  p_artist text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_since timestamptz;
  v_q     public.user_quests%ROWTYPE;
  v_count integer;
  v_done  jsonb := '[]'::jsonb;
  v_moved boolean := false;
BEGIN
  FOR v_q IN
    SELECT * FROM public.user_quests
     WHERE user_id = p_user AND kind IN ('songs', 'artists', 'minutes')
       AND status = 'active' AND day = public.quest_period_day(period)
     ORDER BY id
     FOR UPDATE
  LOOP
    v_since := v_q.day::timestamp AT TIME ZONE 'utc';
    IF v_q.kind = 'songs' THEN
      SELECT count(*) INTO v_count FROM (
        SELECT lower(btrim(l.track_name)) AS t, public.artist_key(l.artist_name) AS a
          FROM public.listen_log l
         WHERE l.user_id = p_user AND l.listened_at >= v_since
        UNION
        SELECT lower(btrim(coalesce(p_title, ''))), public.artist_key(p_artist)
      ) s
      WHERE s.t <> '' AND s.a <> '';
    ELSIF v_q.kind = 'artists' THEN
      SELECT count(*) INTO v_count FROM (
        SELECT public.artist_key(l.artist_name) AS a
          FROM public.listen_log l
         WHERE l.user_id = p_user AND l.listened_at >= v_since
        UNION
        SELECT public.artist_key(p_artist)
      ) s
      WHERE s.a <> '';
    ELSE
      SELECT floor(h.total_minutes_listened
                   - coalesce((v_q.params->>'start')::numeric, h.total_minutes_listened))::int
        INTO v_count
        FROM public.herzies h
       WHERE h.user_id = p_user;
    END IF;

    v_count := least(coalesce(v_count, 0), v_q.target);
    IF v_count > v_q.progress THEN
      UPDATE public.user_quests
         SET progress = v_count,
             status = CASE WHEN v_count >= target THEN 'complete' ELSE status END,
             completed_at = CASE WHEN v_count >= target THEN now() ELSE completed_at END
       WHERE id = v_q.id
      RETURNING * INTO v_q;
      v_moved := true;
      IF v_q.status = 'complete' THEN
        v_done := v_done || jsonb_build_object(
          'id', v_q.id, 'giver', v_q.giver, 'title', v_q.title);
      END IF;
    END IF;
  END LOOP;

  IF NOT v_moved THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('completed', v_done);
END;
$$;

-- ---------------------------------------------------------------------------
-- quest_note_artist — as 00130, for current new_artist quests.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.quest_note_artist(p_user uuid, p_artist text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key   text;
  v_q     public.user_quests%ROWTYPE;
  v_done  jsonb := '[]'::jsonb;
  v_moved boolean := false;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.user_quests
     WHERE user_id = p_user AND kind = 'new_artist'
       AND status = 'active' AND day = public.quest_period_day(period)
  ) THEN
    RETURN NULL;
  END IF;

  v_key := public.artist_key(p_artist);
  IF v_key = '' THEN
    RETURN NULL;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.listen_log
     WHERE user_id = p_user AND public.artist_key(artist_name) = v_key
  ) THEN
    RETURN NULL;
  END IF;

  FOR v_q IN
    UPDATE public.user_quests
       SET progress = least(progress + 1, target),
           status = CASE WHEN progress + 1 >= target THEN 'complete' ELSE status END,
           completed_at = CASE WHEN progress + 1 >= target THEN now() ELSE completed_at END
     WHERE user_id = p_user AND kind = 'new_artist'
       AND status = 'active' AND day = public.quest_period_day(period)
    RETURNING *
  LOOP
    v_moved := true;
    IF v_q.status = 'complete' THEN
      v_done := v_done || jsonb_build_object(
        'id', v_q.id, 'giver', v_q.giver, 'title', v_q.title);
    END IF;
  END LOOP;

  IF NOT v_moved THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('completed', v_done);
END;
$$;

-- ---------------------------------------------------------------------------
-- quest_advance — as 00136, for a current oldie quest.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.quest_advance(p_user uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_q public.user_quests%ROWTYPE;
BEGIN
  UPDATE public.user_quests
     SET progress = least(progress + 1, target),
         status = CASE WHEN progress + 1 >= target THEN 'complete' ELSE status END,
         completed_at = CASE WHEN progress + 1 >= target THEN now() ELSE completed_at END
   WHERE id = p_id AND user_id = p_user
     AND kind IN ('genre', 'oldie')
     AND status = 'active'
     AND day = public.quest_period_day(period)
  RETURNING * INTO v_q;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'id', v_q.id, 'giver', v_q.giver, 'title', v_q.title,
    'completed', v_q.status = 'complete');
END;
$$;

-- ---------------------------------------------------------------------------
-- quests_json — as 00136, plus each row's period: the current day's and
-- week's rows, and finished ones from any day still to turn in.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.quests_json(p_user uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', q.id,
           'questId', q.quest_id,
           'giver', q.giver,
           'period', q.period,
           'title', q.title,
           'description', q.description,
           'kind', q.kind,
           'params', q.params,
           'day', q.day,
           'progress', q.progress,
           'target', q.target,
           'status', q.status,
           'acceptedAt', q.accepted_at,
           'completedAt', q.completed_at
         ) ORDER BY q.accepted_at), '[]'::jsonb)
    FROM public.user_quests q
   WHERE q.user_id = p_user
     AND (q.day = public.quest_period_day(q.period) OR q.status = 'complete');
$$;

-- ---------------------------------------------------------------------------
-- quest_claim — as 00174, with the all-done bonus per giver and period.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.quest_claim(uuid, uuid, integer, integer, jsonb, integer, integer, integer);

CREATE OR REPLACE FUNCTION public.quest_claim(
  p_user             uuid,
  p_id               uuid,
  p_xp               integer,
  p_coins            integer,
  p_items            jsonb DEFAULT '[]'::jsonb,
  p_shards           integer DEFAULT 0,
  p_all_done_shards  integer DEFAULT 0,
  p_set_count        integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_q        public.user_quests%ROWTYPE;
  v_currency integer;
  v_given    integer := 0;
  v_all_done boolean := false;
  v_shards   integer := greatest(0, least(coalesce(p_shards, 0), 1000));
BEGIN
  SELECT * INTO v_q FROM public.user_quests
   WHERE id = p_id AND user_id = p_user;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not-found');
  END IF;
  -- The giver's whole set, in one order, so concurrent turn-ins queue.
  PERFORM 1 FROM public.user_quests
    WHERE user_id = p_user AND giver = v_q.giver AND day = v_q.day
      AND period = v_q.period
    ORDER BY id
    FOR UPDATE;
  SELECT * INTO v_q FROM public.user_quests WHERE id = p_id;
  IF v_q.status = 'claimed' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already-claimed');
  END IF;
  IF v_q.status <> 'complete' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not-complete');
  END IF;

  UPDATE public.user_quests
     SET status = 'claimed', claimed_at = now()
   WHERE id = p_id;

  IF coalesce(p_all_done_shards, 0) > 0 AND coalesce(p_set_count, 0) > 0 THEN
    SELECT count(*) >= p_set_count AND bool_and(status = 'claimed')
      INTO v_all_done
      FROM public.user_quests
     WHERE user_id = p_user AND giver = v_q.giver AND day = v_q.day
       AND period = v_q.period;
    IF coalesce(v_all_done, false) THEN
      v_shards := v_shards + least(p_all_done_shards, 1000);
    END IF;
  END IF;

  UPDATE public.herzies
     SET pending_xp = pending_xp + greatest(0, least(coalesce(p_xp, 0), 100000)),
         currency = currency + greatest(0, least(coalesce(p_coins, 0), 100000)),
         crystal_shards = crystal_shards + v_shards
   WHERE user_id = p_user
  RETURNING currency INTO v_currency;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'herzie not found';
  END IF;

  IF jsonb_typeof(p_items) = 'array' THEN
    INSERT INTO public.item_units (user_id, item_id)
    SELECT p_user, i.id
      FROM jsonb_array_elements(p_items) AS e
      JOIN public.items i ON i.id = e->>'itemId'
     CROSS JOIN LATERAL generate_series(
       1, greatest(0, least(coalesce((e->>'quantity')::int, 0), 100)))
    ;
    GET DIAGNOSTICS v_given = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object('ok', true, 'newCurrency', v_currency,
      'allDone', coalesce(v_all_done, false))
    || CASE WHEN v_given > 0
            THEN jsonb_build_object('state', public.item_state(p_user))
            ELSE '{}'::jsonb END;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.quest_period_day(text)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.quest_dailies(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.quest_note_progress(uuid, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.quest_note_artist(uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.quest_advance(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.quests_json(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.quest_claim(uuid, uuid, integer, integer, jsonb, integer, integer, integer)
  FROM PUBLIC, anon, authenticated;
