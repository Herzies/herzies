/**
 * `town-ticket` Edge Function: the pass into the multiplayer Town.
 *
 * The Town server (a Cloudflare Durable Object, `packages/town-server`) has
 * no database access. It trusts whatever this function signs: the caller's
 * player id, herzie name and look, valid for ten minutes. The desktop app
 * fetches one before connecting and again to renew it or to show a new
 * outfit. Clients can't read `herzies` themselves, so the look has to come
 * from here (service role) — which also means nobody can walk around in
 * someone else's look.
 *
 * Kill switch: TOWN_MULTIPLAYER=off answers 503, and the app falls back to
 * an empty Town.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  getHerzieStatsFromUnits,
  normalizeEquipped,
  normalizeUnits,
  withStatPoints,
} from "../_shared/shared/items.ts";
import {
  type BossClaim,
  signTownTicket,
  TOWN_TICKET_TTL_S,
  type TownTicketPayload,
} from "../_shared/shared/town-net.ts";
import { vitalsOf } from "../_shared/shared/vitals.ts";
import {
  CLASS_DEFS,
  type ClassRole,
  isHerzieClass,
} from "../_shared/shared/classes.ts";
import {
  accountIsGm,
  authenticateRequest,
  isAuthError,
} from "../_shared/auth.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const TOWN_TICKET_SECRET = Deno.env.get("TOWN_TICKET_SECRET");
/** Where the Town server lives, so it can move without an app release. */
const TOWN_SERVER_URL = Deno.env.get("TOWN_SERVER_URL");
/** Never put on the statue: the owner's own herzie (slowtaxi). */
const CHAMPION_SKIP = ["920a6cf8-3f1c-4274-b549-39d976ee6ee0"];

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }
  if (
    Deno.env.get("TOWN_MULTIPLAYER") === "off" ||
    !TOWN_TICKET_SECRET ||
    !TOWN_SERVER_URL
  ) {
    return jsonResponse({ error: "Multiplayer is off" }, 503);
  }

  const map = new URL(request.url).searchParams.get("map");
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;
  const { userId } = auth;

  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: herzie, error } = await admin
    .from("herzies")
    .select("name, friend_code, stage, equipped, level, hp, hp_at, down, class, stat_stamina, stat_sonic, stat_euphony, stat_timing, emotes, title, accounts(gm)")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    return jsonResponse({ error: "Failed to load herzie" }, 500);
  }
  if (!herzie) {
    return jsonResponse({ error: "No herzie" }, 404);
  }

  // Ground accessories (the boombox) stay home, as in the app's own Town.
  const { ground_left: _l, ground_right: _r, ...equipped } = normalizeEquipped(
    herzie.equipped,
  );

  // Health, and the combat stats the Town server rolls a cast's damage from.
  // Both come from the stored rows, never from anything the client sent.
  const now = Date.now();
  const vitals = vitalsOf(
    {
      hp: herzie.hp,
      hpAt: herzie.hp_at ? Date.parse(herzie.hp_at) : null,
      down: herzie.down,
    },
    herzie.level,
    herzie.stat_stamina ?? 0,
    now,
  );
  const { data: unitRows } = await admin.rpc("item_units_json", {
    p_user_id: userId,
  });
  // Items, stat points and the level's own, as the sync bills them.
  const stats = withStatPoints(
    getHerzieStatsFromUnits(
      Array.isArray(unitRows) ? normalizeUnits(unitRows) : [],
    ),
    {
      stamina: herzie.stat_stamina,
      sonicPower: herzie.stat_sonic,
      euphony: herzie.stat_euphony,
      timing: herzie.stat_timing,
    },
    herzie.level,
  );

  // Class skills and their levels: the Town server judges a skill's
  // strength from these, never from the client.
  let sk: [string, number][] | undefined;
  if (herzie.class) {
    const { data: skillRows } = await admin
      .from("herzie_skills")
      .select("skill_id, level")
      .eq("user_id", userId);
    // In the class's own order, the starter first: older apps keep only
    // the first skill a ticket names.
    const order: readonly string[] = isHerzieClass(herzie.class)
      ? CLASS_DEFS[herzie.class].skills
      : [];
    const rank = (id: string) => {
      const i = order.indexOf(id);
      return i < 0 ? order.length : i;
    };
    sk = (skillRows ?? [])
      .map(
        (r: { skill_id: string; level: number }) =>
          [r.skill_id, r.level] as [string, number],
      )
      .sort((a, b) => rank(a[0]) - rank(b[0]));
  }

  // The boss room: from the lobby's opening (00122) until the fight is
  // over. Before the lock anyone on their feet comes in; after it, only the
  // roster — a downed member too, to wait for a Bard.
  let boss: BossClaim | undefined;
  if (map === "bossroom") {
    if (Deno.env.get("BOSS_ROOM") === "off") {
      return jsonResponse(
        { error: "The cave is sealed", reason: "sealed" },
        403,
      );
    }
    const { data: open } = await admin.rpc("open_boss_json");
    if (!open) {
      return jsonResponse(
        { error: "The cave is sealed", reason: "sealed" },
        403,
      );
    }
    const claim = open as BossClaim;
    // The door stays open until the boss is gone: anyone on their feet may
    // come in, before the lock or after it (a late arrival joins the
    // roster, and the boss grows to fit). A downed herzie only comes back
    // to a fight it's on the roster of, to wait for a Bard. The room
    // itself turns away one who left the fight for good.
    if (vitals.down && !claim.locked?.roster.includes(userId)) {
      return jsonResponse({ error: "Knocked out", reason: "down" }, 403);
    }
    // One herzie per account in a fight (00193): its loot is per roster
    // member, not per herzie a player can bring.
    const { data: siblingIn } = await admin.rpc("boss_sibling_joined", {
      p_event: claim.event,
      p_user: userId,
    });
    if (siblingIn) {
      return jsonResponse(
        {
          error: "Another of your herzies is in this fight",
          reason: "sibling",
        },
        403,
      );
    }
    boss = claim;
  }

  // The Tower: only while a Tower event is on, and only on your feet. Each
  // herzie has a room of their own there, named by their player id. The
  // claim (00161's open_tower_json) starts you one past the floor your
  // climb has reached, with its boons and its number.
  let tower: TownTicketPayload["tower"];
  if (map === "tower") {
    if (vitals.down) {
      return jsonResponse({ error: "Knocked out", reason: "down" }, 403);
    }
    const { data: open } = await admin.rpc("open_tower_json", {
      p_user: userId,
    });
    if (!open) {
      return jsonResponse(
        { error: "The Tower is closed", reason: "sealed" },
        403,
      );
    }
    tower = open as typeof tower;
  }

  // The Wilds: while a "wilds" event is on, the ticket says which and when
  // (00154's open_wilds_json). The room keys its caches and drops off it,
  // and only a ticket with it counts as on the Wilds for the listening
  // bonus. None while they're shut: the room has nothing to give out then.
  let wilds: TownTicketPayload["wilds"];
  if (map === "wilds") {
    const { data: open } = await admin.rpc("open_wilds_json");
    if (open) wilds = open as TownTicketPayload["wilds"];
  }

  // Its band (00196), once founded: the tag over its name in Town, and the
  // id the Wilds' room tells band-mates by. A failed look-up leaves it
  // off rather than holding the ticket back.
  let g: TownTicketPayload["g"];
  const { data: bandRows } = await admin.rpc("bands_of", {
    p_users: [userId],
  });
  const bandRow = Array.isArray(bandRows)
    ? (bandRows[0] as
      | { band_id?: unknown; band?: { tag?: unknown } | null }
      | undefined)
    : undefined;
  if (
    typeof bandRow?.band_id === "string" &&
    typeof bandRow.band?.tag === "string"
  ) {
    g = { id: bandRow.band_id, tag: bandRow.band.tag };
  }

  const exp = Math.floor(now / 1000) + TOWN_TICKET_TTL_S;
  const ticket = await signTownTicket(
    {
      uid: userId,
      name: herzie.name,
      look: { seed: herzie.friend_code, stage: herzie.stage, equipped },
      exp,
      hp: { hp: vitals.hp, maxHp: vitals.maxHp, down: vitals.down },
      st: [
        stats.sonicPower,
        stats.luck,
        stats.critChance,
        stats.critDamage,
        stats.stamina,
        stats.def,
        stats.euphony,
        stats.timing,
      ],
      boss,
      tower,
      ...(wilds ? { wilds } : {}),
      lv: herzie.level,
      ...(herzie.class ? { cls: herzie.class as string, sk } : {}),
      // Owned emotes (00132), so the town-server can refuse one you don't.
      ...((herzie.emotes as string[] | null)?.length
        ? { em: herzie.emotes as string[] }
        : {}),
      // A game master (00133): other players see a "GM" mark on its name.
      ...(accountIsGm(herzie.accounts) ? { gm: true as const } : {}),
      // The title it wears (00152), shown under its name in Town.
      ...(herzie.title ? { ti: herzie.title as string } : {}),
      ...(g ? { g } : {}),
    },
    TOWN_TICKET_SECRET,
  );
  return jsonResponse({
    ticket,
    url: TOWN_SERVER_URL,
    exp,
    vitals,
    champions: await championsOf(admin),
    ...(tower ? { instance: userId } : {}),
  });
});

/** A herzie on the Town's statue, with its look as others see it out
 * walking (no ground accessories). */
type Champion = {
  name: string;
  look: { seed: string; stage: number; equipped: Record<string, unknown> };
};

/**
 * Who the Town's statue shows: each award's winner at the latest fallen
 * boss that had one (00168 boss_champion_json). A role nobody's won yet is
 * null, and so is every role if looking fails: the statue keeps its
 * stand-ins, and the ticket still goes out.
 */
async function championsOf(
  admin: SupabaseClient,
): Promise<Record<ClassRole, Champion | null>> {
  const none = { dps: null, tank: null, support: null };
  let data: unknown;
  try {
    const res = await admin.rpc("boss_champion_json", {
      p_skip: CHAMPION_SKIP,
    });
    if (res.error) return none;
    data = res.data;
  } catch {
    return none;
  }
  if (!data) return none;
  const champions = data as Record<
    ClassRole,
    { name: string; seed: string; stage: number; equipped: unknown } | null
  >;
  const look = (c: (typeof champions)[ClassRole]): Champion | null => {
    if (!c) return null;
    const { ground_left: _l, ground_right: _r, ...equipped } =
      normalizeEquipped(c.equipped);
    return { name: c.name, look: { seed: c.seed, stage: c.stage, equipped } };
  };
  return {
    dps: look(champions.dps),
    tank: look(champions.tank),
    support: look(champions.support),
  };
}
