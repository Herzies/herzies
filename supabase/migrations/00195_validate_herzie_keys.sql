-- 00190 pointed the per-herzie tables at herzies(user_id) with NOT VALID
-- keys, because a row left by a herzie deleted earlier would have had no
-- herzie to point at. Production was counted on 2026-12-19, at 00179: no
-- such row in any of them (specs/multi-herzie.md, phase 5). This checks
-- every existing row and marks the keys valid.
--
-- hint_plays is not here: 00193 pointed it back at the login.
--
-- Count again before 00190 goes out; after it no such row can be made. A
-- row without a herzie fails its statement and names the key: no row is
-- deleted or changed, and this can be applied again once it is dealt with.
-- Validating takes no lock that holds up reads or writes.

alter table public.trades validate constraint trades_initiator_id_fkey;
alter table public.trades validate constraint trades_target_id_fkey;
alter table public.event_claims validate constraint event_claims_user_id_fkey;
alter table public.listen_log validate constraint listen_log_user_id_fkey;
alter table public.chat_messages validate constraint chat_messages_user_id_fkey;
alter table public.friend_requests validate constraint friend_requests_from_user_id_fkey;
alter table public.friend_requests validate constraint friend_requests_to_user_id_fkey;
alter table public.boss_damage validate constraint boss_damage_user_id_fkey;
alter table public.merchant_purchases validate constraint merchant_purchases_user_id_fkey;
alter table public.tower_progress validate constraint tower_progress_user_id_fkey;
alter table public.tower_daily validate constraint tower_daily_user_id_fkey;
alter table public.herzie_xp_monthly validate constraint herzie_xp_monthly_user_id_fkey;
alter table public.user_quests validate constraint user_quests_user_id_fkey;
alter table public.tower_chests validate constraint tower_chests_user_id_fkey;
