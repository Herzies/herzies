-- game_flags.genres (00140's switches): whether listens count by genre.
--
-- Off for now: no free source knows the genre of most small artists, so
-- nearly every listen came out as "pop". Off, a sync records no genre
-- minutes and no listen_log genre, and Pip neither offers nor finishes
-- genre quests (game-server.ts, quests.ts). Flip it on to bring them back;
-- a database without the row counts genres as before.
INSERT INTO public.game_flags (id, enabled) VALUES ('genres', false)
  ON CONFLICT (id) DO NOTHING;
