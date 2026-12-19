#!/usr/bin/env bash
# The whole game on this machine: a local Supabase (Docker), its edge
# functions, the web API, the Town server, and the desktop app pointed at
# all of them. Nothing here touches prod.
#
#   scripts/local.sh up                 functions + web (:3101) + Town (:8797), Ctrl-C stops all
#   scripts/local.sh desktop            the desktop app against them (quit the installed beta first)
#   scripts/local.sh desktop-release    the same, as a release build (the production-only window handlers)
#   scripts/local.sh herzie EMAIL LVL [NAME]  set a local herzie's level (xp and stage to match): the selected one, or NAME
#   scripts/local.sh fresh EMAIL        a local herzie as it hatched, back in the tutorial: nothing
#                                       owned, earned or learned (then log out and in, in the app)
#   scripts/local.sh unhatch EMAIL      no herzie at all, to hatch one from the start: the login
#                                       stays (then log out and in, in the app: not just a restart)
#   scripts/local.sh alt EMAIL NAME [LVL]  another herzie for the login, benched, with a slot
#                                       opened for it: to switch to without levelling for the slot
#   scripts/local.sh purge EMAIL        the login's deleted herzies gone for good now, as after
#                                       their seven days (delete one in the app first)
#   scripts/local.sh boss [HP] [LOBBY]  open the cave's lobby now; the fight locks in LOBBY
#                                       minutes (default 3) with HP per herzie (default 20000)
#   scripts/local.sh tower [HOURS]      open the Tower (its portal in Town) for a few hours
#   scripts/local.sh wilds [HOURS] [EVERY]  run the sky ship to the Wilds for a few hours,
#                                       leaving each dock every EVERY s (default 120)
#   scripts/local.sh wilds-bot [CLASS] [LVL]  a rival on the Wilds (Rival A): fights anyone out of
#                                       the camp, drops a card when taken down (needs `up` and
#                                       `wilds`; see town-server/scripts/wilds-bot.mjs)
#   scripts/local.sh reset              wipe the local database (all migrations re-applied)
#   scripts/local.sh kit EMAIL [CLASS] [LVL]  ready a herzie to fight: level (default 25),
#                                       class (default bard), its instrument and spare gear
#   scripts/local.sh bot [CLASS]        a sparring partner by the Home spawn: challenge it to
#                                       a duel (needs `up` running; see town-server/scripts/duel-bot.mjs)
#
# Sign in from the desktop with any email: the web's sign-in page offers a
# local-only form when it runs against this stack. The app keeps its data in
# ~/.config/herzies-local, away from your real session.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# Off the usual 3001/8787, so a prod-backed `pnpm dev` can keep running.
WEB_PORT="${HERZIES_LOCAL_WEB_PORT:-3101}"
TOWN_PORT="${HERZIES_LOCAL_TOWN_PORT:-8797}"
FUNCTIONS_ENV="$ROOT/supabase/functions/.env.local"
DB_CONTAINER=supabase_db_herzies

# The CLI pinned to v2: v3 rejects this project's config.toml.
SUPABASE_CLI="supabase@2"
supa() { npx --yes "$SUPABASE_CLI" "$@" 2>/dev/null; }

# API_URL, ANON_KEY, SERVICE_ROLE_KEY of the running local stack.
load_stack() {
  if ! supa status -o env >/dev/null; then
    echo "Starting the local Supabase stack (Docker)…"
    npx --yes "$SUPABASE_CLI" start
  fi
  eval "$(supa status -o env | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY)=')"
  export API_URL ANON_KEY SERVICE_ROLE_KEY
}

psql_local() { docker exec -i "$DB_CONTAINER" psql -U postgres -v ON_ERROR_STOP=1 -At "$@"; }

# SQL for the player id (herzies.user_id) of the herzie a login is playing.
# A login's id is not its herzie's key (00190).
player_of() {
  echo "(select h.user_id from public.herzies h join auth.users a on a.id = h.account_id where a.email = '$1' and h.active)"
}

cmd_up() {
  load_stack
  local secret
  secret="$(grep -E '^TOWN_TICKET_SECRET=' packages/town-server/.dev.vars | cut -d= -f2- || true)"
  if [ -z "$secret" ]; then
    secret="$(openssl rand -hex 32)"
    echo "TOWN_TICKET_SECRET=$secret" >>packages/town-server/.dev.vars
  fi
  # The edge functions' secrets; Supabase injects its own URL and keys.
  cat >"$FUNCTIONS_ENV" <<EOF
TOWN_TICKET_SECRET=$secret
TOWN_SERVER_URL=http://127.0.0.1:$TOWN_PORT
EOF
  for port in "$WEB_PORT" "$TOWN_PORT"; do
    if lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
      echo "Port $port is taken. Free it, or set HERZIES_LOCAL_WEB_PORT / HERZIES_LOCAL_TOWN_PORT." >&2
      exit 1
    fi
  done

  echo "Supabase   $API_URL"
  echo "Functions  $API_URL/functions/v1"
  echo "Web API    http://localhost:$WEB_PORT/api"
  echo "Town       http://127.0.0.1:$TOWN_PORT (vitals -> $API_URL/functions/v1/town-vitals)"
  echo

  trap 'kill 0' EXIT INT TERM
  npx --yes "$SUPABASE_CLI" functions serve --env-file "$FUNCTIONS_ENV" 2>&1 | sed 's/^/[functions] /' &
  (
    cd packages/web
    # Process env beats .env.local, which points at prod.
    # Its own build folder: the client bundle bakes in NEXT_PUBLIC_*.
    NEXT_DIST_DIR=.next-local \
      NEXT_PUBLIC_SUPABASE_URL="$API_URL" \
      NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" \
      SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" \
      npx next dev -p "$WEB_PORT" 2>&1 | sed 's/^/[web] /'
  ) &
  (
    # next dev points next-env.d.ts at its build folder; once it's up, put
    # back the committed one so git stays clean.
    until curl -sf -o /dev/null "http://localhost:$WEB_PORT/api/health"; do sleep 1; done
    git checkout -- packages/web/next-env.d.ts
  ) &
  (
    cd packages/town-server
    npx wrangler dev --port "$TOWN_PORT" \
      --var "TOWN_VITALS_URL:$API_URL/functions/v1/town-vitals" 2>&1 | sed 's/^/[town] /'
  ) &
  wait
}

cmd_desktop() {
  load_stack
  cd packages/desktop
  # Exported here, so they win over .env.local (dotenvy never overwrites).
  NEXT_PUBLIC_SUPABASE_URL="$API_URL" \
    NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" \
    HERZIES_FUNCTIONS_URL="$API_URL/functions/v1" \
    HERZIES_API_URL="http://localhost:$WEB_PORT/api" \
    HERZIES_WEB_URL="http://localhost:$WEB_PORT" \
    HERZIES_CONFIG_DIR="$HOME/.config/herzies-local" \
    exec npx tauri dev
}

# The release build (what ships: bundled frontend, optimised Rust, the
# production-only window handlers) against the local stack. Run the binary
# itself, not the .app, so it gets this environment.
cmd_desktop_release() {
  load_stack
  cd packages/desktop
  npx tauri build --no-bundle
  NEXT_PUBLIC_SUPABASE_URL="$API_URL" \
    NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" \
    HERZIES_FUNCTIONS_URL="$API_URL/functions/v1" \
    HERZIES_API_URL="http://localhost:$WEB_PORT/api" \
    HERZIES_WEB_URL="http://localhost:$WEB_PORT" \
    HERZIES_CONFIG_DIR="$HOME/.config/herzies-local" \
    exec src-tauri/target/release/herzies-desktop
}

cmd_herzie() {
  # The selected herzie, or the one called `name`.
  local email="${1:?email}" level="${2:?level}" name="${3:-}"
  # Cumulative XP for the level (totalXpForLevel) and its stage
  # (stageForLevel), so the next sync doesn't move it back.
  psql_local <<SQL
update public.herzies h
   set level = $level,
       xp = (select coalesce(sum(floor(100 * power(i, 1.5))), 0)
               from generate_series(2, $level) i),
       stage = case when $level >= 25 then 3 when $level >= 10 then 2 else 1 end
  from auth.users u
 where u.id = h.account_id and u.email = '$email'
   and h.deleted_at is null
   and case when '$name' = '' then h.active else h.name = '$name' end
returning h.name, h.level, h.stage, h.class,
          h.stat_stamina, h.stat_sonic, h.stat_euphony, h.stat_timing;
SQL
}

# A herzie as it hatched, to go through the tutorial again: its name, look,
# friends and settings stay; what it owns, has earned and has learned goes,
# and every other column is back to what a new row gets. Its copies go
# first: the bag, the deck and its upgrades are drawn from them (00079).
#
# The app holds on to two things a sync can't take back (a class, and a
# Crystal with more attunes than the server's), so log out and in again.
cmd_fresh() {
  local email="${1:?email}"
  psql_local <<SQL
do \$\$
declare
  u uuid := $(player_of "$email");
  sets text;
begin
  if u is null then raise exception 'no local herzie for %', '$email'; end if;
  delete from public.market_listings where seller_id = u;
  delete from public.loadout_items where user_id = u;
  delete from public.item_units where user_id = u;
  delete from public.pending_drops where user_id = u;
  delete from public.wilds_drops where owner_id = u;
  delete from public.herzie_skills where user_id = u;
  delete from public.herzie_titles where user_id = u;
  delete from public.user_quests where user_id = u;
  delete from public.tower_daily where user_id = u;
  delete from public.duel_stats where user_id = u;
  delete from public.boss_participants where user_id = u;
  delete from public.listen_log where user_id = u;
  select string_agg(format('%I = %s', column_name,
                           case when column_default is null then 'null' else 'default' end), ', ')
    into sets
    from information_schema.columns
   where table_schema = 'public' and table_name = 'herzies'
     and (column_default is not null or is_nullable = 'YES')
     and column_name not in (
       -- Who it is, and what's its player's rather than its own.
       'id', 'user_id', 'name', 'friend_code', 'appearance', 'created_at',
       'friend_codes', 'share_listening',
       -- Whether it's the one its account plays.
       'active', 'deleted_at', 'benched_at',
       -- Drawn from its copies, which are gone.
       'inventory_v2', 'item_upgrades', 'equipped',
       'tutorial');
  execute format('update public.herzies set %s, tutorial = true where user_id = %L', sets, u);
  -- The XP it just lost isn't a month's earnings (track_monthly_xp).
  delete from public.herzie_xp_monthly where user_id = u;
end
\$\$;
select h.name, h.level, h.stage, h.class, h.tutorial, h.crystal_attunes, h.currency,
       (select count(*) from public.item_units x where x.user_id = h.user_id) as items
  from public.herzies h join auth.users u on u.id = h.account_id
 where u.email = '$email' and h.active;
SQL
}

# No herzie at all, to hatch one from the start. The login stays, with what's
# the account's rather than a herzie's (a Spotify link, orders). Everything
# keyed by the herzie goes with its row (00190); the Spotify plays already
# counted, which the login keeps, are cleared here.
#
# The account has had a herzie, so the next one it hatches gets a player id
# of its own rather than the login's.
#
# The app keeps the herzie it last had, and registers it again the next time
# it logs in: log out in the app (which forgets it), then in again.
cmd_unhatch() {
  local email="${1:?email}"
  psql_local <<SQL
do \$\$
declare
  a uuid := (select id from auth.users where email = '$email');
  gone text;
begin
  if a is null then raise exception 'no local user %', '$email'; end if;
  delete from public.spotify_play_log where user_id = a;
  with d as (delete from public.herzies where account_id = a returning name)
  select string_agg(name, ', ') into gone from d;
  raise notice '%', coalesce('unhatched ' || gone, 'no herzie to unhatch');
end
\$\$;
SQL
}

# Another herzie for a login that has one, benched beside it and looking the
# same, at LVL (default 1). The slot it takes is opened whatever the levels
# say, so the Select herzie screen can be tried at once. Three at most.
cmd_alt() {
  local email="${1:?email}" name="${2:?name}" level="${3:-1}"
  psql_local <<SQL
do \$\$
declare
  a uuid := (select id from auth.users where email = '$email');
  n int;
begin
  if a is null then raise exception 'no local user %', '$email'; end if;
  select count(*) into n from public.herzies where account_id = a and deleted_at is null;
  if n = 0 then raise exception '% has no herzie yet: hatch one in the app first', '$email'; end if;
  if n >= 3 then raise exception '% already has three herzies', '$email'; end if;
  insert into public.herzies (
    user_id, account_id, active, benched_at, name, friend_code, appearance, level, xp, stage)
  select gen_random_uuid(), a, false, now(), '$name',
         'HERZ-' || upper(substr(md5(random()::text), 1, 4)), h.appearance, $level,
         (select coalesce(sum(floor(100 * power(i, 1.5))), 0) from generate_series(2, $level) i),
         case when $level >= 25 then 3 when $level >= 10 then 2 else 1 end
    from public.herzies h
   where h.account_id = a and h.active;
  update public.accounts set slots = greatest(slots, n + 1) where account_id = a;
end
\$\$;
select h.name, h.level, h.stage, h.active
  from public.herzies h join auth.users u on u.id = h.account_id
 where u.email = '$email' order by h.created_at;
SQL
}

# What the nightly purge does to a login's deleted herzies once their seven
# days are up, now: they're gone for good, and what was bought for them is
# the selected herzie's. Other logins' deleted herzies keep their days.
cmd_purge() {
  local email="${1:?email}"
  psql_local <<SQL
update public.herzies h
   set deleted_at = now() - public.herzie_restore_window()
  from auth.users u
 where u.id = h.account_id and u.email = '$email' and h.deleted_at is not null;
select 'purged ' || public.purge_deleted_herzies();
select h.name, h.level, h.active
  from public.herzies h join auth.users u on u.id = h.account_id
 where u.email = '$email' order by h.created_at;
SQL
}

# A herzie ready for duels and loadouts: the level, a class (its skills come
# with it, and an old class's go, 00176), the class's instrument in hand,
# and two of each wearable slot (one worn) so loadout 2 has something to
# change to.
cmd_kit() {
  local email="${1:?email}" class="${2:-bard}" level="${3:-25}"
  case "$class" in
    bard | record_slinger | percussionist) ;;
    *) echo "CLASS is bard, record_slinger or percussionist" >&2; exit 1 ;;
  esac
  cmd_herzie "$email" "$level" >/dev/null
  psql_local <<SQL
do \$\$
declare
  u uuid := $(player_of "$email");
  r record;
begin
  if u is null then raise exception 'no local herzie for %', '$email'; end if;
  update public.herzies set class = '$class' where user_id = u;
  insert into public.item_units (user_id, item_id)
  select u, i.id from public.items i
   where i.required_class = '$class' and i.equip_slot in ('main_hand', 'off_hand')
     and i.id in ('lute', 'compact-discs', 'worn-stick', 'old-cymbal')
     and not exists (select 1 from public.item_units x where x.user_id = u and x.item_id = i.id);
  insert into public.item_units (user_id, item_id)
  select u, s.id from (
    select i.id, row_number() over (partition by i.equip_slot order by i.id) n
      from public.items i
     where i.equipable and i.required_class is null and coalesce(i.min_stage, 1) <= 3
       and i.equip_slot in ('head', 'body', 'back', 'face', 'feet', 'color')
  ) s
   where s.n <= 2
     and not exists (select 1 from public.item_units x where x.user_id = u and x.item_id = s.id);
  -- Wear the instrument and the first of each slot (equip_unit's rules).
  for r in
    select distinct on (i.equip_slot) iu.id
      from public.item_units iu join public.items i on i.id = iu.item_id
     where iu.user_id = u and iu.equipped_slot is null
       and i.equip_slot in ('main_hand', 'off_hand', 'head', 'body', 'back', 'face', 'feet', 'color')
       and not exists (select 1 from public.item_units w join public.items wi on wi.id = w.item_id
                        where w.user_id = u and w.equipped_slot is not null and wi.equip_slot = i.equip_slot)
     order by i.equip_slot, i.id
  loop
    perform public.equip_unit(u, r.id, 'equip');
  end loop;
  perform public.refresh_titles(u);
end
\$\$;
select h.name, h.level, h.stage, h.class, h.equipped
  from public.herzies h join auth.users u on u.id = h.account_id
 where u.email = '$email' and h.active;
SQL
}

cmd_bot() {
  local class="${1:-bard}" secret
  secret="$(grep -E '^TOWN_TICKET_SECRET=' packages/town-server/.dev.vars | cut -d= -f2-)"
  TOWN_URL="ws://127.0.0.1:$TOWN_PORT" TOWN_TICKET_SECRET="$secret" BOT_CLASS="$class" \
    exec node packages/town-server/scripts/duel-bot.mjs
}

cmd_boss() {
  local hp="${1:-20000}" lobby="${2:-3}"
  # The lobby is open from now; the roster locks at starts_at. Any earlier
  # local boss is cleared first (only one may run at a time).
  psql_local <<SQL
delete from public.events where type = 'boss_fight';
select public.create_boss_event(
  'Local Boss', 'Listen to what it hates.',
  now() + interval '$lobby minutes', now() + interval '$lobby minutes' + interval '1 hour',
  jsonb_build_object('hpPerPlayer', $hp, 'rewardItemId', 'cd')
) as event, now() + interval '$lobby minutes' as locks_at;
SQL
}

cmd_tower() {
  local hours="${1:-3}"
  psql_local -c "insert into public.events (type, title, active, starts_at, ends_at, config)
    values ('tower', 'The Tower', true, now() - interval '1 minute', now() + interval '$hours hours', '{}')
    returning id, ends_at;"
}

cmd_wilds() {
  local hours="${1:-3}" every="${2:-120}"
  psql_local -c "insert into public.events (type, title, active, starts_at, ends_at, config)
    values ('wilds', 'The Wilds', true, now() - interval '1 minute', now() + interval '$hours hours',
            jsonb_build_object('departEverySec', $every))
    returning id, ends_at;"
}

# Class and level default to its herzie's class and the dev user's level
# (see the script for the rest of its env).
cmd_wilds_bot() {
  local secret
  secret="$(grep -E '^TOWN_TICKET_SECRET=' packages/town-server/.dev.vars | cut -d= -f2-)"
  exec env TOWN_URL="ws://127.0.0.1:$TOWN_PORT" TOWN_TICKET_SECRET="$secret" DB_CONTAINER="$DB_CONTAINER" \
    ${1:+BOT_CLASS="$1"} ${2:+BOT_LEVEL="$2"} \
    node packages/town-server/scripts/wilds-bot.mjs
}

cmd_reset() {
  npx --yes "$SUPABASE_CLI" db reset --local
}

case "${1:-}" in
  up) cmd_up ;;
  desktop) cmd_desktop ;;
  desktop-release) cmd_desktop_release ;;
  herzie) shift; cmd_herzie "$@" ;;
  fresh) shift; cmd_fresh "$@" ;;
  unhatch) shift; cmd_unhatch "$@" ;;
  alt) shift; cmd_alt "$@" ;;
  purge) shift; cmd_purge "$@" ;;
  kit) shift; cmd_kit "$@" ;;
  bot) shift; cmd_bot "$@" ;;
  boss) shift; cmd_boss "$@" ;;
  tower) shift; cmd_tower "$@" ;;
  wilds) shift; cmd_wilds "$@" ;;
  wilds-bot) shift; cmd_wilds_bot "$@" ;;
  reset) cmd_reset ;;
  *) sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
