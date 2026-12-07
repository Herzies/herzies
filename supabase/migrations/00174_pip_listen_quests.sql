-- Pip's counting quests (packages/shared/src/quests.ts): "songs" (listen to
-- 10 different songs) and "artists" (listen to 5 different artists), counted
-- from when the quest was taken.
--
-- quest_note_listen — a new track started (sync, Spotify cron). Sets each of
-- today's active songs / artists quests to what the player has heard since
-- taking it: the distinct songs (title + artist_key) or artists (artist_key,
-- 00130) in listen_log since accepted_at, plus this track, which may not be
-- logged yet. Counted rather than stepped, so a track noted twice, or
-- replayed, never counts twice. Null when nothing moved.
--
-- The decade quests reuse kind 'oldie' (quest_advance, 00136): only their
-- params change, to {from, before}.

CREATE OR REPLACE FUNCTION public.quest_note_listen(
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
  v_q     public.user_quests%ROWTYPE;
  v_count integer;
  v_done  jsonb := '[]'::jsonb;
  v_moved boolean := false;
BEGIN
  FOR v_q IN
    SELECT * FROM public.user_quests
     WHERE user_id = p_user AND kind IN ('songs', 'artists')
       AND status = 'active' AND day = v_today
     FOR UPDATE
  LOOP
    IF v_q.kind = 'songs' THEN
      SELECT count(*) INTO v_count FROM (
        SELECT lower(btrim(l.track_name)) AS t, public.artist_key(l.artist_name) AS a
          FROM public.listen_log l
         WHERE l.user_id = p_user AND l.listened_at >= v_q.accepted_at
        UNION
        SELECT lower(btrim(coalesce(p_title, ''))), public.artist_key(p_artist)
      ) s
      WHERE s.t <> '' AND s.a <> '';
    ELSE
      SELECT count(*) INTO v_count FROM (
        SELECT public.artist_key(l.artist_name) AS a
          FROM public.listen_log l
         WHERE l.user_id = p_user AND l.listened_at >= v_q.accepted_at
        UNION
        SELECT public.artist_key(p_artist)
      ) s
      WHERE s.a <> '';
    END IF;

    v_count := least(v_count, v_q.target);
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

REVOKE EXECUTE ON FUNCTION public.quest_note_listen(uuid, text, text)
  FROM PUBLIC, anon, authenticated;
