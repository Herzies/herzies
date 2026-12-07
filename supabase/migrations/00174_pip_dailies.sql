-- Pip's dailies (packages/shared/src/quests.ts): every day, all of them at
-- once, started by themselves, each turned in to him on its own. Finishing
-- the day's set pays a bonus on the last turn-in.
--
-- - user_quests: one row per (user, quest, day) instead of per (user,
--   giver, day), so a giver can hand out several a day.
-- - quest_dailies: puts the day's quests in place if they aren't yet (sync,
--   the board). The definitions live in quests.ts and come in as JSON; a
--   "minutes" quest notes the herzie's listened total to count from.
-- - quest_note_progress: a new track started (sync, Spotify cron). Sets
--   today's counting quests to what the player has done today:
--     songs    distinct songs (title + artist_key, 00130) in listen_log
--              since the day began, plus this track (not logged yet)
--     artists  distinct artist_keys, the same way
--     minutes  listened minutes since the quest began
--   Counted rather than stepped, so nothing counts twice.
-- - quest_claim: p_all_done_shards on top when this turn-in leaves all
--   p_daily_count of the giver's quests that day claimed. The day's rows are
--   locked first, so two turn-ins at once can't both (or neither) see it.
-- - quest_accept goes: nothing is taken any more.

ALTER TABLE public.user_quests
  DROP CONSTRAINT IF EXISTS user_quests_user_id_giver_day_key;
ALTER TABLE public.user_quests
  DROP CONSTRAINT IF EXISTS user_quests_user_quest_day_key;
ALTER TABLE public.user_quests
  ADD CONSTRAINT user_quests_user_quest_day_key UNIQUE (user_id, quest_id, day);

DROP FUNCTION IF EXISTS public.quest_accept(uuid, text, text, text, text, integer, jsonb, text);

-- ---------------------------------------------------------------------------
-- quest_dailies — p_quests: [{giver, questId, title, description, kind,
-- target, params}], the day's quests as quests.ts makes them.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.quest_dailies(p_user uuid, p_quests jsonb)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.user_quests
    (user_id, giver, quest_id, title, description, kind, params, day, target)
  SELECT p_user, q->>'giver', q->>'questId', q->>'title', q->>'description',
         q->>'kind',
         CASE WHEN q->>'kind' = 'minutes'
              THEN coalesce(q->'params', '{}'::jsonb)
                   || jsonb_build_object('start', coalesce(h.total_minutes_listened, 0))
              ELSE coalesce(q->'params', '{}'::jsonb) END,
         (now() AT TIME ZONE 'utc')::date,
         greatest(1, coalesce((q->>'target')::int, 1))
    FROM jsonb_array_elements(p_quests) AS q
    LEFT JOIN public.herzies h ON h.user_id = p_user
  ON CONFLICT (user_id, quest_id, day) DO NOTHING;
$$;

-- ---------------------------------------------------------------------------
-- quest_note_progress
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
  v_today date := (now() AT TIME ZONE 'utc')::date;
  v_since timestamptz := (now() AT TIME ZONE 'utc')::date::timestamp AT TIME ZONE 'utc';
  v_q     public.user_quests%ROWTYPE;
  v_count integer;
  v_done  jsonb := '[]'::jsonb;
  v_moved boolean := false;
BEGIN
  FOR v_q IN
    SELECT * FROM public.user_quests
     WHERE user_id = p_user AND kind IN ('songs', 'artists', 'minutes')
       AND status = 'active' AND day = v_today
     FOR UPDATE
  LOOP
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
-- quest_claim — as 00140, plus the all-done bonus.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.quest_claim(uuid, uuid, integer, integer, jsonb, integer);

CREATE OR REPLACE FUNCTION public.quest_claim(
  p_user             uuid,
  p_id               uuid,
  p_xp               integer,
  p_coins            integer,
  p_items            jsonb DEFAULT '[]'::jsonb,
  p_shards           integer DEFAULT 0,
  p_all_done_shards  integer DEFAULT 0,
  p_daily_count      integer DEFAULT 0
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
  -- The giver's whole day, in one order, so concurrent turn-ins queue.
  PERFORM 1 FROM public.user_quests
    WHERE user_id = p_user AND giver = v_q.giver AND day = v_q.day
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

  IF coalesce(p_all_done_shards, 0) > 0 AND coalesce(p_daily_count, 0) > 0 THEN
    SELECT count(*) >= p_daily_count AND bool_and(status = 'claimed')
      INTO v_all_done
      FROM public.user_quests
     WHERE user_id = p_user AND giver = v_q.giver AND day = v_q.day;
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

REVOKE EXECUTE ON FUNCTION public.quest_dailies(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.quest_note_progress(uuid, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.quest_claim(uuid, uuid, integer, integer, jsonb, integer, integer, integer)
  FROM PUBLIC, anon, authenticated;
