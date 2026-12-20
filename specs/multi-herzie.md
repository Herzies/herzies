# Multiple herzies per account

## Context
One account holds up to three herzies. A new "Select herzie" screen, opened from the menu, lists them: switch, hatch a new one, delete, restore. Login never asks which herzie to play; it resumes the active one.

Decisions the user made (2026-12-17):
- **Up to 3 herzies.** Slots are level gated: slot 2 opens when any herzie reaches **level 10**; slot 3 opens when the herzies' levels **total 20** (may be spread over two; one herzie at level 20 opens both). **An opened slot stays open forever.**
- **Select herzie is menu-only.** No picker at login.
- **Delete needs the herzie's name typed out.**
- **Data model: player-id indirection**, not a re-key (see Design).
- **Herzies share nothing in v1**: own coins, bag, bank, friends, titles, quests, streak. No transfers between your own herzies.
- **Stripe purchases follow the account**: granted to the herzie active at checkout; when that herzie is purged, unconsumed paid goods move to the active herzie.
- **Time-gated rewards: mixed.** Song-hunt claims, hint plays and boss loot are once per account. Dailies, Tower daily, merchant limits and the Crystal stay per herzie.
- **Soft delete with a 7-day restore**, then purge. The name stays reserved until the purge.
- **One active herzie per account, held on the server.** Only benched herzies can be deleted.
- **No tutorial for a second or third herzie.** It hatches and is named, nothing more.
- **At most 3 creations per rolling 7 days.**
- **GM belongs to the account**, so every herzie of a GM is a GM.
- **Each herzie has its own leaderboard rows and its own friends.** One person can hold three places; a friend sees a benched herzie as offline.
- **A benched herzie's streak is frozen, not broken** (see One active herzie).
- **Local only.** Branch `feat/multi-herzie`, worktree `.claude/worktrees/multi-herzie` in the `dev` checkout, Docker Supabase. Production is not touched (see Working locally).

**Status:** released on 2026-12-19 with desktop 0.1.0-beta.84: migrations 00190 to 00195 are on production, with the web and the edge functions that go with them. Phase 1 is the identity split (migrations 00190 and 00191, the web and edge-function resolvers). Phase 2 is the server side of having several herzies (00192: slots, hatching, switching; 00193: what stays once per account). Phase 3 is the desktop app: the Select herzie screen, hatching another herzie, and following a switch. Phase 4 is deleting and restoring a herzie, the purge after seven days, and deleting the whole account from Settings (00194). Phase 5 is the release.

## What we build on (found in code)
- **"Player" is the auth user id everywhere.** `herzies.user_id` is unique (`supabase/migrations/00001_schema.sql:47`) and references `auth.users`. `herzies.id` exists and nothing uses it.
- **9 foreign keys point at `herzies(user_id)`**, all cascading: `pending_drops` (00054), `item_units` (00079), `herzie_skills` (00106), `boss_participants` (00122), `market_listings.seller_id` (00126), `herzie_titles`, `duel_stats`, `loadout_items` (00152), `wilds_drops.owner_id` (00154).
- **16 more tables point at `auth.users`; 13 of them hold one herzie's data**: `event_claims` (00004), `listen_log` (00011), `chat_messages` (00015), `friend_requests` ×2 (00020), `trades` ×2 (00002), `hint_plays` (00038), `boss_damage` (00073), `merchant_purchases` (00081), `tower_progress`, `tower_daily` (00115), `herzie_xp_monthly` (00119), `user_quests` (00130), `tower_chests` (00155). Truly per account: `spotify_connections` (00009), `spotify_play_log` (00010), `store_orders` (00032).
- **About 100 SQL functions and triggers take the uid as an argument** (`p_user`, `p_user_id`, `p_uid`) and read `herzies where user_id = …`. None calls `auth.uid()`; that appears only in RLS policies (`herzies`, `trades`, `event_claims`, `listen_log`, `chat_messages`, `friend_requests`, `store_orders`, `herzie_titles`) and in the Realtime rule `'trade:' || auth.uid()` (00058:81).
- **No central "my herzie" helper.** `authenticateRequest` (`packages/web/src/lib/auth.ts:8`) returns `{ userId }` to 56 route files; 11 edge functions each repeat the `getUser` check inline. From there, 42 direct `herzies … .eq("user_id")` queries and about 40 RPC call sites.
- **Sync identifies the herzie by token only** (`SyncRequest`, `packages/shared/src/types.ts:114`). The billing cap (`last_billed_at`, `last_synced_at`) sits on the herzie row.
- **The Town trusts a signed ticket** whose `uid` is the user id (`supabase/functions/town-ticket/index.ts:244`). Every room map keys on it (`packages/town-server/src/room.ts:518`); a second socket with the same `uid` replaces the first (`:546`); a renewal with another `uid` is refused (`:661`).
- **Creation:** `POST /api/herzie` (`packages/web/src/app/api/herzie/route.ts`) returns the existing herzie if there is one. The desktop's `register_herzie` (`packages/desktop/src-tauri/src/lib.rs:196`) refuses when a herzie is loaded. Id, friend code and appearance are made on the client (`hatch.rs:25`).
- **Deletion before this work:** `DELETE /api/me` deleted the herzie by `user_id` with no confirmation and kept the login. Nothing in the app called it; the terms page pointed at a CLI command that no longer exists. Rows in the 16 `auth.users` tables survived, and a later herzie on the same account inherited them.
- **No accounts or profiles table, no soft delete, no name reservation.**
- **GM is `herzies.gm`** (00133), read in three places: the `chat` edge function (`supabase/functions/chat/index.ts:106`, `:247`), `town-ticket` (`index.ts:84`) and `broadcast_chat_message` (00133:23).
- **The streak pays an XP bonus** and lives on the herzie row. `processSync` extends it when `streak_last_date` is yesterday and resets it to 1 otherwise (`packages/shared/src/game-server.ts:689-706`).
- **Desktop:** Tauri 2 + React 19, no router. Screens are a `View` union (`components/TabBar.tsx:8`), menu items in `TabBar.tsx:93`, one `<OverlayWindow>` block per screen in `main.tsx`. Rust `ManagedState` (`state.rs:7`) holds the one herzie and its caches; `herzie.json` is a single HMAC-signed slot (`storage.rs:252`). `logout` (`lib.rs:177`) is the closest existing "drop the current herzie" sequence. `PromptOverlay` (`components/PromptOverlay.tsx`) supports a disabled confirm action; no typed confirmation exists yet.

## Industry practice, and what we take
| Practice | Seen in | Here |
|---|---|---|
| Characters are rows owned by an account; slot count enforced on the server | [GW2](https://wiki.guildwars2.com/wiki/Character) (5 slots paid, 2 free), Diablo 4 (12) | `herzies.account_id`, limit checked in SQL |
| Slots are earned or bought, not all open at once | [GW2 slot expansions](https://wiki.guildwars2.com/wiki/Character) | Level gates: 10, then 20 total |
| Type the name to delete | [Diablo 4](https://www.gamepressure.com/diablo-iv/can-you-restore-a-deleted-character/zd10c8a) | Exact name, checked again on the server |
| Undo delete, needs a free slot | Diablo 4 (last deleted only); WoW self-service undelete (from memory, the Blizzard page did not load) | 7-day Restore on the Select screen |
| Name held for the account after deletion | [GW2: 24 hours](https://wiki.guildwars2.com/wiki/Character) | Held until the purge |
| Deletion or creation is rate limited | [ESO: delete resets about every 24 hours](https://help.elderscrollsonline.com/app/answers/detail/a_id/21744/~/how-long-is-the-reset-on-deleting-a-character) | 3 creations per rolling 7 days |
| Progression, gear and story are per character | [GW2 character-based unlocks](https://wiki.guildwars2.com/wiki/Character) | Everything on the herzie row stays per herzie |
| Currencies, cosmetics and collections go account-wide, later | [GW2 wallet](https://help.guildwars2.com/hc/en-us/articles/230429967-FAQ-In-Game-Currency-Wallet), [Lost Ark roster](https://tagn.wordpress.com/2022/03/08/things-shared-in-lost-ark/), [WoW Warbands](http://worldofwarcraft.blizzard.com/en-us/news/24115313/get-the-band-together-for-warbands) | Not in v1. GW2 and WoW both added it years after launch |
| Scarce or competitive rewards lock per account, so alts don't multiply them | Lost Ark roster-wide quests, GW2 account-wide achievements | Song hunts, hint plays, boss loot |

## Design

### Player-id indirection
`herzies.user_id` stops meaning "auth user" and becomes the **player id**: the key of one herzie. Every existing herzie keeps its value, so no row in any other table moves. A new column says who owns it.

- `herzies.account_id uuid not null → accounts on delete cascade`, backfilled from `user_id`. `accounts` in turn points at `auth.users`.
- `herzies.active boolean`, with a unique index on `(account_id) where active`: one active herzie per account.
- `herzies.deleted_at timestamptz`; a deleted herzie is never active.
- The `herzies.user_id → auth.users` foreign key is dropped. `idx_herzies_user_id` stays unique, so the 9 foreign keys to `herzies(user_id)` stay valid.
- An account's first herzie keeps the login's id as its player id, as every existing herzie has. Any later one gets a fresh uuid. So a single-herzie account looks exactly as it did, and a player id is never reused: `duel_results`, `market_listings.buyer_id` and `wilds_caches.opened_by` keep raw ids on purpose.
- A herzie inserted without an `account_id` is taken to be its login's own (a trigger fills it in and makes the `accounts` row). That keeps the bots, the scripts and the web code deployed before this migration working.
- The 13 per-herzie tables that point at `auth.users` are repointed to `herzies(user_id) on delete cascade`. Deleting a herzie then removes everything of its, and a later herzie inherits nothing. The constraints are added `NOT VALID`, in case a herzie deleted earlier left rows behind; 00195 validates them (phase 5).

A small `accounts` table holds what belongs to the person: `accounts(account_id → auth.users, slots, gm)`. It is backfilled with one row per herzie owner (`gm` copied from the herzie) and made for new accounts by the trigger above. `chat`, `town-ticket` and `broadcast_chat_message` read `accounts.gm` through the herzie's `account_id`. `herzies.gm` is dropped by its own migration (00191), applied after those functions are deployed: the ones before them select the column.

The account is turned into its active player id **once, at the auth boundary**. Everything behind it (about 100 SQL functions, 42 queries, the Town server, the ticket) keeps receiving "the uid" and works unchanged.

```mermaid
flowchart LR
  T[Bearer token] --> A[getUser: account id]
  A --> R[active_player: player id]
  R --> P[player routes, RPCs, sync, town-ticket]
  A --> C[account routes: list, create, switch, delete, restore, store, Spotify]
```

- SQL `active_player(p_account) returns uuid`.
- Web: `authenticateRequest` returns `{ accountId, userId }`, where `userId` is the active player id, and answers 404 when the account has no herzie (the contract `GET /api/me` already has). A second helper returns `{ accountId }` for account routes. The 56 route files are sorted into the two groups.
- Edge functions: one `supabase/functions/_shared/auth.ts` replaces the 11 inline copies.
- Cost: one extra lookup per request. Not a JWT claim: a token outlives a switch by up to an hour, which would let two herzies be active at once.

Places that must use the **account** id, not the player id:
- Realtime: the client subscribes to `trade:<account id>` (the rule is `auth.uid()`), so `broadcast_trade_request` and `broadcast_trade_update` send to each herzie's `account_id`.
- RLS policies that compared a player column with `auth.uid()` compare it with `my_players()`, the caller's own player ids.
- `store_orders` stays per account and gains `player_id`, the herzie active at checkout. `fulfill_store_order` credits that herzie, or the active one if it is gone (`store_order_player`).
- `spotify_connections`, `spotify_play_log`: per account. `cron/spotify-sync` credits the active herzie.

Already-shipped desktop builds keep working: `/me`, `sync` and the ticket have the same shape and serve the active herzie. No `TOWN_PROTOCOL` bump.

### One active herzie
- Stored on the server, per account. Switching on one device switches every device; the others notice because `sync` returns a different herzie id, and run the same reset as a local switch.
- Listening credits the active herzie only. A benched herzie earns nothing.
- `switch_herzie(p_account, p_herzie)`, one transaction: lock the account; refuse if the target is deleted or not on this account; refuse while the outgoing herzie is on the Wilds (`wilds_until`); cancel its open trades; flip `active`; stamp the outgoing herzie's `benched_at`; set the incoming herzie's `last_billed_at` and `last_synced_at` to now; clear the outgoing `now_playing`. Restarting the billing clock closes the hole where one stretch of listening is claimed for two herzies. The API names a herzie by `Herzie.id` (`herzies.id`), which the app already holds; player ids stay on the server.
- A sync that was under way when its account switched does not write over the benched herzie: `processSync`'s last update only lands on the herzie still being played.
- **Streak freeze.** If the incoming herzie's streak was alive when it was benched (`streak_last_date` was that day or the day before), `switch_herzie` moves its `streak_last_date` up to yesterday, by the same date rule `processSync` uses. Listening today then extends it; skipping today breaks it as usual. A frozen streak never grows, so benching earns nothing. A deleted-then-restored herzie gets the same treatment.
- The client switches only at Home: opening the Select herzie screen goes there. It doesn't offer switching in the tutorial lock, a trade, or on an island you fight on (the cave, the Tower, the Wilds), where there's no Home to go to.
- A Town ticket for the old herzie lives at most 10 minutes and cannot be renewed (the renewal carries another `uid`).

### Slots
`unlockedSlots(levels)` in `@herzies/shared` (`herzie-slots.ts`), mirrored in SQL by `unlocked_slots`: 1, plus 1 if any level ≥ 10, plus 1 if the levels total ≥ 20, over the herzies that are not deleted. One herzie at level 20 opens both. An integration test keeps the two equal.

Opened slots are kept in `accounts.slots` and only ever go up. `account_slots(p_account)` raises it to the live result and returns it; the list, create, delete and restore functions all call it first. Delete calls it before removing anything, so a slot earned by a herzie is recorded before that herzie can go.

### Create
`create_herzie(p_account, name, appearance, friend_code)`: takes an advisory lock on the account; refuses when live herzies ≥ `account_slots`, or when 3 herzies were created in the last 7 days (soft-deleted ones count, which is why the purge waits the same 7 days); benches the herzie being played as a switch does; inserts the new one as the one being played. Name uniqueness stays the `lower(name)` index, which also covers deleted herzies. Both `POST /api/herzies` and the older `POST /api/herzie` go through it. Refusals come back as `{ error, reason }`: `no-slot`, `too-many-new`, `name-taken`, `code-taken`, `in-wilds`.

Only an account's first herzie gets `tutorial = true`. Later ones get `false`, so they skip the tutorial and its rewards (`tutorial_charge`), which also removes any reason to create and delete herzies for starter loot.

On the desktop an empty slot opens the existing `HatchForm` with a Cancel button, then the hatch. The desktop tutorial stays off because it follows the server's `tutorial` flag (`lib/tutorial.ts:693`).

### Delete, restore, purge
All of it is migration 00194.

- **Delete** `delete_herzie(p_account, p_herzie, p_confirm_name)`: refuses the selected herzie (`active`: so the last herzie can never be deleted, and no running session needs tearing down); refuses unless `p_confirm_name` equals the name exactly (`wrong-name`); sets `deleted_at`; cancels its trades, friend requests and market listings. The dialog is `TypeToConfirmOverlay`: the red button stays off until the name is typed out.
- **Restore** `restore_herzie`: within 7 days (`expired` after), if a slot is free (`no-slot`). It comes back as it was, not selected. `herzies_json` lists the restorable herzies under `deleted`, each with its `purgeAt`; they take no slot.
- **Purge** `purge_deleted_herzies`, a `pg_cron` job at 04:41 UTC: for herzies deleted more than 7 days ago, hand the paid goods to the selected herzie, take the friend code out of other herzies' `friend_codes`, delete the row. The cascade does the rest. `scripts/local.sh purge EMAIL` does it now for one login.
- **Paid goods** (`move_paid_goods`) go to the selected herzie:
  - emotes and bank expansions: all of them, as they only come from the store. The heir can end up past the five expansions the store sells;
  - coins: no more than were bought for the herzie, and no more than it has left;
  - items: one copy per copy bought, the most upgraded first. The store doesn't record which copy it sold, and a copy traded away is gone. A copy that doesn't fit the heir's bag lands on its ground, as a bought item does, and loses its upgrades;
  - the orders then name the heir, so the goods move on if it is purged too.
- **Hidden while deleted:** the `herzies` select policy is `deleted_at is null` (the website's leaderboard); `herzie_ranks` and `tower_ranked` skip deleted herzies; the leaderboard, lookup, friend search, friend add and trade create routes filter on it. The name check does not: the name stays taken. A deleted herzie keeps its place on a boss fight's roster, so deleting is no way to put a second herzie in.
- **The client's row-delete policy on `herzies` is dropped.** A herzie only goes through these functions.

### Deleting the account
Settings → Account → Delete account, confirmed by typing `DELETE`. `DELETE /api/me` (body `{confirm: "DELETE"}`) calls `delete_account`, which takes the account's friend codes out of everyone's lists and deletes the account row, and with it every herzie, deleted ones included; then the login is removed (`auth.admin.deleteUser`). It is immediate and final: nothing is kept to restore, and nothing bought is handed on. The app logs out.

Store orders stay as a record of money taken: `store_orders.user_id` is nullable now and set null when its login goes.

A login that deletes its account and signs up again starts a new account, so the three-a-week count starts over. That is no more than a second email address already gives.

### Once per account
Callers keep naming the herzie and the database works out its account, so code deployed before the migration keeps working.
- Song hunts: `event_claims` gains `account_id`, filled in by a trigger and unique with the event. The win is still credited to the herzie that claimed it. `processSync` and `/api/events/claim` ask "has this account claimed it", so a sibling herzie gets neither a second win nor the "find it yourself" notice.
- Hint plays: `hint_plays.user_id` is the login again. `increment_hint_play` counts a herzie's play for its account, and `buildSongHuntConfig` reads the plays by account.
- Boss loot: a trigger on `boss_participants` leaves a second herzie of an account off the roster, whether it comes through `lock_boss_fight` or `join_boss_fight`. `town-ticket` turns that herzie away at the door first (403, reason `sibling`), using the same question (`boss_sibling_joined`). `settle_boss_fight` skips a herzie whose account is already paid for the fight, so a fight with no roster pays one of them too.

### The Select herzie screen
Menu item "Select herzie" (`TabBar.tsx:93`), view `"herzies"`, an `OverlayWindow` beside Settings in `main.tsx`, no shortcut. Three slot cards:

| Slot state | Shows | Actions |
|---|---|---|
| Selected | portrait, name, level, class, "Selected" | none |
| Not selected | portrait, name, level, class | Select; Delete |
| Empty, unlocked | "Empty slot" | Hatch a herzie |
| Locked | "Opens when a herzie reaches level 10" or "Opens when your herzies' levels add up to 20 (n/20)" | none |

Under the slots, a Deleted list: each deleted herzie's name, "Gone for good in n days" and Restore. They take no slot; Restore is off, with the reason, while no slot is free.

Opening the screen from the World goes Home first, since a herzie is swapped in there. Select and Hatch are off during a trade, and on an island you fight on (no Home to go to from there); the screen says why. Delete and Restore leave the selected herzie alone, so they work from anywhere. The menu itself is replaced by the tutorial's bar while the tutorial is on, so the screen can't be reached then.

Hatching another herzie has Home to itself, as a first hatching does. The herzie that was there is only out of sight, so what's its is held back until it's back or the new one's there: what it or its guide says over its head, any window or panel (nothing opens, and what was open is shut), and what pops up over the app (a trade or a friend asking, an update, what's new, the class choice, a title, a notice).

The window stands in the middle of the app, in the small window and the big one alike.

**The swap.** Select shuts the window and swaps the herzies through the hole a herzie hatches out of (`town/hatch`: `swapOut`, `failSwap`): it opens over the herzie at Home and draws it up, the server is asked for the other one only once the first is out of sight, and the hole lets the other drop out when the app's state has it. Home's UI stays up (no night sky, no name to give), but a swap holds back what a hatching does, so nothing opens until the new herzie has landed: about two seconds, which is the only cooldown on swapping (the server has none). If the server refuses, the hole lets the first herzie back out and the window opens again with the reason. A swap made on another device has no hole: the herzie is simply the other one. The exp bar shows the new herzie's progress as it stands, rather than running up from the last one's.

The portraits are all drawn at one scale, so a hatchling is small beside a grown herzie, and headwear adds height without shrinking the herzie under it; each is centred in its row. A portrait shows the herzie and what it wears (head, face, body, feet, skin); its spirit and what stands on its ground are left out, and its class gear isn't drawn at rest.

Leaderboards and friends stay per herzie; nothing on those screens changes.

**Hatching another herzie** reuses the first herzie's hatching (`town/hatch.ts`, `hatchAnother`): the herzie that's there steps out of sight, the name is asked for with Cancel where Logout is, and the hole lets go of the new herzie once the server has made it. No guide comes: there is no tutorial.

**Entering a herzie** (a switch, a hatching, or a switch seen through `sync`) is one Rust routine, `enter_herzie` (`lib.rs`). The command first bills what the outgoing herzie has listened to (`flush_pending_sync`) and asks the server; then `ManagedState::enter_herzie` clears what was held for the herzie before, as a logout does, drops its unbilled minutes, and bumps `herzie_epoch` so a sync or cache refresh still on its way for the old herzie is dropped when it lands. A sync and a cache refresh for the new one follow at once.

**A switch made on another device** is noticed in `sync_tick`: the server answers as a herzie with another id than the one held, and the app enters it.

**In the webview** (`main.tsx`) the herzie's id changing sends the app Home with nothing open, leaves the Town room and comes back in on the new herzie's ticket (`TownConnection.changeHerzie`), and remounts the herzie's own windows (they're keyed by its id), so nothing one herzie had open or picked is shown for another. The Realtime topics are per account and survive.

**Local storage.** The hotbar is per herzie now (`hotbarSlots.ts`, keyed by friend code; the bar saved before goes to the first herzie to come), as the tutorial's flags and the bag's order already were. The hotbar's keys, who may ask for a duel, and the "!"s over visitors are the person's own choices and stay per device.

## Phases and files
**Phase 1: the identity split (no visible change, built)**
- Migration `00190_multi_herzie_identity.sql`: the `accounts` table with its backfill, `account_id`, `active`, `deleted_at`, `benched_at`, the insert trigger, drop the `auth.users` key on `user_id`, repoint the 13 tables, `active_player`, `my_players` and the RLS policies, `store_orders.player_id`, `store_order_player` and `fulfill_store_order`, `broadcast_trade_request`, `broadcast_trade_update`, `broadcast_chat_message`.
- Migration `00191_drop_herzies_gm.sql`.
- `packages/web/src/lib/auth.ts`: `authenticateRequest` (the player, 404 without a herzie), `authenticateAccount`, `activePlayer`. Account routes: `herzie`, `store/checkout`, `store/premium`, `store/webhook`, `artist-image`, `market/browse`, `cron/spotify-sync`. Every other route gets the player id as before.
- `supabase/functions/_shared/auth.ts` and the 11 functions; `chat` and `town-ticket` read `accounts.gm`.
- `scripts/local.sh`: `herzie`, `fresh`, `unhatch` and `kit` find the herzie a login is playing.
- `packages/web/src/__tests__/integration-helpers.ts` creates test herzies whose player id differs from the account id, so any code still passing the account id fails loudly. `accounts.integration.test.ts` covers the first and the second herzie of an account, the RLS policies, and that clients can't reach `accounts` or `active_player`.
- Shippable alone. The numbers 00190 and 00191 are renumbered if another branch lands first.

**Phase 2: more than one herzie, on the server (built)**
- Migration `00192_multi_herzie_lifecycle.sql`: `unlocked_slots`, `account_slots`, `bench_active_herzie`, `create_herzie`, `switch_herzie` with the streak freeze, `herzies_json` (the list with slot state).
- Migration `00193_once_per_account.sql`: `event_claims.account_id`, `hint_plays` by login, the boss roster trigger and `boss_sibling_joined`, `settle_boss_fight` paying once per account.
- `packages/shared/src/herzie-slots.ts`: `unlockedSlots`, the constants, `HerzieList`. `game-server.ts` and `game-events.ts` for the claims and hint plays; `pnpm vendor:shared`.
- Web: `GET /api/herzies`, `POST /api/herzies`, `POST /api/herzies/switch` (`lib/herzies.ts`). `POST /api/herzie` keeps its answer for shipped builds: the herzie being played if there is one, else a new one.
- Edge: `events-active` reads hint plays by account; `town-ticket` has the boss door.
- `scripts/local.sh alt <email> <name> [level]`: another herzie for a login, benched, with a slot opened for it.
- `herzies.integration.test.ts` covers all of it.

**Phase 3: desktop (built)**
- `TabBar.tsx` (the menu item), `main.tsx`, new `components/SelectHerzieView.tsx` and `components/icons/CreaturePortrait.tsx` (the small portraits, shared with `VisitorIcon`).
- `components/town/hatch.ts` and `HatchForm.tsx`: hatching another herzie, with Cancel.
- Rust: `list_herzies`, `switch_herzie` and `register_herzie(another)` in `lib.rs`; `api_list_herzies`, `api_switch_herzie` and the `/herzies` path in `api.rs`; `enter_herzie` and `herzie_epoch` in `state.rs`; the switch seen through `sync_tick`.
- `town/net/TownConnection.ts` and `townNet.ts`: `changeHerzie`, and the boss door's `sibling` refusal told to the player.
- `town/hotbarSlots.ts`: a bar per herzie.
- Not driven end to end in the native app (see Verification).

**Phase 4: delete, restore, purge (built)**
- Migration `00194_multi_herzie_delete.sql`: `delete_herzie`, `restore_herzie`, `herzies_json` with `deleted`, `move_paid_goods`, `purge_deleted_herzies` and its cron job, `delete_account`, the select policy, `herzie_ranks`, `tower_ranked`, the `store_orders` key.
- Web: `POST /api/herzies/delete` (body `{id, confirmName}`) and `POST /api/herzies/restore` (body `{id}`), named like `/api/herzies/switch` rather than by path id; both answer with the list. `DELETE /api/me` deletes the account. The `deleted_at` filters. The terms page.
- Shared: `RESTORE_DAYS`, `DeletedHerzie`, `HerzieList.deleted`.
- Desktop: `delete_herzie`, `restore_herzie` and `delete_account` commands; Delete and the Deleted list on the Select herzie screen; Delete account in Settings; `TypeToConfirmOverlay`.
- `herzie-deletion.integration.test.ts` covers the server side.

**Phase 5: the release (done 2026-12-19)**
- Orphan rows: counted read-only on production on 2026-12-19 (at 00179, 57 herzies, 62 logins). None: no row in any of the 13 tables, under any of the 15 repointed keys, has a `user_id` without a herzie. The five logins without a herzie own nothing in them, and every store order's login has a herzie. All 15 keys are on production under the names 00190 drops them by (`<table>_<column>_fkey`).
- So there are no rows to decide about. Migration `00195_validate_herzie_keys.sql` validates the 14 keys still `NOT VALID` after 00194 (00193 points `hint_plays` back at the login). It only reads: a row without a herzie fails it and changes nothing.
- The count is of that day. Count again just before 00190 (the same anti-join: each key's column against `herzies.user_id`).
- Rehearsed on 2026-12-19 on a copy of production (a dump restored into a throwaway local stack), in the deploy order below: every migration applies; no herzie's own columns change; 57 accounts, the one GM among them; every claim and store order gets its account and herzie; `hint_plays` comes out row for row as it went in; the 14 keys validate. Apart from the rhythm tables (on production from `feat/rhythm`, not in this repo's migrations, and not touched here), the schema comes out the same as this repo's from nothing.
- 00193 runs in a transaction of its own (`begin` / `commit` in the file): with an error forced right after `hint_plays` is emptied, the copy kept all its rows and nothing of 00193 was left behind.
- No rollback script (`supabase/rollbacks`) is written for these. The way back is the dump taken before the first migration.
- Deploy order below.

## Working locally, and keeping production out of it
- Work only in `/Users/mathias/dev/herzies/.claude/worktrees/multi-herzie`. `pnpm install` there.
- `scripts/local.sh up`, then `scripts/local.sh desktop`. Never a bare `tauri dev`: with the env vars missing the app falls back to production URLs (`packages/desktop/src-tauri/src/api.rs:104-130`). The local app keeps its login in `~/.config/herzies-local`.
- The Docker stack is one per machine, not per worktree: `project_id = "herzies"`, container `supabase_db_herzies`. After `scripts/local.sh reset` here, the local database has this branch's schema; reset again from another worktree before working there.
- Migrations only through `supabase db reset --local` or `supabase migration up --local`.
- **Not run while this is in development:** the Supabase MCP tools (`apply_migration`, `execute_sql`, `deploy_edge_function`, branch tools; they are the production path, `README.md` "Releasing"), `supabase link`, `supabase db push`, `supabase functions deploy`, `wrangler deploy`, a push to `main`, a `desktop-v*` tag. The one exception so far is phase 5's orphan count: two `SELECT`s through `execute_sql`, and `list_migrations`.
- No production dump. The backfill is tested on made-up data: reset to 00179 (`supabase db reset --local --version`, flag to be confirmed on CLI v2), create herzies with `scripts/local.sh herzie`, `kit` and `bot`, hand-make orphans by deleting a herzie row, then `supabase migration up --local` and check the result.

## Deploy order (as it went out on 2026-12-19)
1. A dump of production, then the orphan count again.
2. Migrations 00190, 00192, 00193 and 00194 (after `dev`'s 00182, 00188 and 00189). The web and edge functions deployed before them keep working against all four.
3. The edge functions and the web. Not before step 2: they resolve the login through `active_player` (00190), and `sync` reads `event_claims.account_id` (00193).
4. Migration 00191. Not before step 3: it drops the column the old `chat` and `town-ticket` read. From here the old functions can't be put back.
5. Migration 00195.
6. Desktop release with the screen.
The Town server needs no deploy.

## Verification
- **Unit:** `unlockedSlots` (0, 9, 10, 10+9, 10+10, 20 alone, deleted herzies ignored); name match for delete.
- **Integration** (`pnpm --filter @herzies/web test:integration` after `scripts/local.sh reset`), on herzies whose player id differs from the account id:
  - the existing suites pass unchanged;
  - create: slot gate, 3-per-week limit, taken name, two requests at once;
  - switch: sync credits the new herzie, billing clock restarted, trades cancelled, refused on the Wilds;
  - delete: wrong name, active herzie, name still reserved, hidden from boards and friend search; restore inside and outside 7 days; purge cascades and leaves no rows in the 13 tables;
  - a song hunt claimed by one herzie is refused for its sibling; a store order lands on the herzie active at checkout;
  - a slot stays open after the herzie that earned it is deleted and purged;
  - a second herzie is created with `tutorial = false`;
  - a GM's second herzie is a GM in chat and in the Town ticket;
  - a streak alive at benching survives three benched days and extends on the first day back; a streak already broken at benching stays broken.
- **What phase 3 was checked with:** the hatch store's unit tests (another herzie is let go only once it's the one drawn; Cancel; no guide), the Rust build with clippy and its tests, and the Select herzie screen driven in a browser with the Tauri bridge mocked (the list, Select, the refusal shown, the locked slots).
- **In the native app, against the local stack:** a second and a third herzie hatched from the screen (by hand); the screen opened from the World (it goes Home); nothing showing or opening over a second hatching; swaps between three herzies of different stages, with the hole's place in the picture logged every frame; the exp bar across a swap to a higher level; a swap refused by the server; the window not opening mid-swap. Those were driven by a script reading the page, with the window on screen; the drawn picture was looked at by hand only. Still to do there: delete, restore and the purge, deleting the account, a switch seen from a second app instance, and an installed older build.
- **What phase 4 was checked with:** `herzie-deletion.integration.test.ts` against the local database (the wrong name, the selected herzie, another account's; hidden from search, lookup, ranks, trades and the website's reader while the name stays taken; trades, requests and listings called off; restore into a free slot, without one, and too late; the purge before and after seven days, with the friend code gone from friends' lists and the slot kept; each kind of paid goods, and a full bag; account deletion with and without the confirmation), and the delete, restore and account dialogs driven in a browser with the bridge mocked. Not run in the native app.
- **Local end to end:** level a herzie to 10 with `scripts/local.sh herzie` (or add one with `scripts/local.sh alt`), hatch a second from the screen and see that no tutorial starts, switch back and forth with music playing and with the Town open, delete with a wrong then a right name, restore, delete again and `scripts/local.sh purge EMAIL`, then delete the account from Settings. Repeat the switch with a second app instance logged into the same account, and with the installed beta build pointed at local.

## Rabbit holes
- **Routes that need the account, not the player.** A wrong pick works for every first herzie and fails only for later ones. The test helper change in phase 1 is the guard.
- **Paid goods on purge.** Built as described under Delete, restore, purge. What it can't know: which copy of an item was the bought one, and whether coins left are bought ones or earned ones.
- **`listen_log`.** Planned as per herzie (repointed). If the website shows it as the person's history, it should stay per account instead.
- **Old builds seeing a switch.** A shipped build has no reset routine: its `sync_tick` copies the answering herzie's level, XP, minutes and coins onto the herzie it holds, and keeps that one's name and look. Someone who switches on a new build and still runs an old one elsewhere sees that mix there until they update. Switching needs the new build, so nobody else is affected.
- **The extra lookup on every request.** If it shows up in `sync` timings, fold it into `sync_context`.
- **Orphan rows in production.** None as of 2026-12-19; see phase 5.
- **A payment that lands after its account is gone.** The order is completed and grants nothing, as there is no herzie to grant to. Only reachable by deleting the account in the seconds between paying and Stripe's webhook.
- **A herzie in the boss room but off the roster.** Only reachable with a Town ticket issued before a switch. The database keeps it off the roster and out of the loot; what the Town server does with it in the room is unchecked.
- **The app and the new refusals.** `town-ticket`'s `sibling` reason and the hatch and switch refusals are new to the app. Phase 3 shows them.

## No-gos
- No shared wallet, shared bank or transfers between your own herzies.
- No picker at login.
- No renaming `user_id`, no re-key to `herzie_id`, no Town protocol change.
- No bought slots, no fourth slot.
- No renaming a herzie.
- No restoring a deleted account.

## Open questions
1. Without the tutorial, a second herzie reaches its class through the Lil Prince as herzies did before the tutorial existed. Check that path still works for a fresh level-1 herzie.
