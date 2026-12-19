/**
 * `debug-spawn-drop` Edge Function — spawns a real, pickup-able world drop
 * for the caller on demand, powering the dev-only "Spawn Item Drop"/"Spawn
 * Dice Drop" buttons in Settings (`SettingsView.tsx`,
 * `import.meta.env.DEV`-gated).
 *
 * That client-side gate is cosmetic only — this endpoint is reachable by any
 * authenticated request, same as every other edge function — so it is
 * additionally locked to OWNER_USER_ID, Mathias's own account. Without that,
 * any real player could call this directly (bypassing the dev-only UI) to
 * spawn free items into their own inventory indefinitely — a real economy
 * exploit given items have sellPrice/buyPrice and a live store/trade system.
 *
 * Picks from the same weighted pool `processSync` rolls from (see
 * `_shared/shared/game-rules.ts`), then inserts straight into `pending_drops`
 * (rather than going through the `roll_pending_drop` RPC) so the inserted
 * row — including its id — can be returned to the caller for immediate
 * display, instead of waiting for the next sync tick to pick it up.
 *
 * An optional `{ diceOnly: true }` body narrows the pool to dice-type items
 * first — without it, a dice item (rare, ~0.5% of the live pool) is
 * realistic-odds but impractical to hit on demand for testing the
 * upgrade flow.
 */
import { createClient } from "@supabase/supabase-js";
import {
  activePlayer,
  authenticateAccount,
  isAuthError,
} from "../_shared/auth.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import {
  filterDroppablePool,
  getItem,
  NON_DROPPABLE_ITEM_IDS,
  pickWeightedDrop,
} from "../_shared/shared/game-rules.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Mathias's own account id (auth.users.email = novasism@gmail.com) — see the
// module doc comment for why this endpoint is restricted to it.
const OWNER_USER_ID = "920a6cf8-3f1c-4274-b549-39d976ee6ee0";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  // --- Authenticate the caller's access token ---
  const auth = await authenticateAccount(request);
  if (isAuthError(auth)) return auth;

  if (auth.accountId !== OWNER_USER_ID) {
    return jsonResponse({ error: "Not available for this account" }, 403);
  }

  // Optional body — `{}` (or no body at all) is the common case, from the
  // plain "Spawn Item Drop" button, so a missing/empty/invalid body is not
  // an error, just "no filter requested".
  let diceOnly = false;
  try {
    const body = await request.json();
    diceOnly = body?.diceOnly === true;
  } catch {
    // No body, or not JSON — fine, diceOnly stays false.
  }

  try {
    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // The drop goes to the herzie the account is playing as.
    const userId = await activePlayer(admin, auth.accountId);
    if (!userId) return jsonResponse({ error: "Herzie not found" }, 404);

    const { data: pool } = await admin
      .from("items")
      .select("id, rarity")
      .not(
        "id",
        "in",
        `(${NON_DROPPABLE_ITEM_IDS.map((id) => `"${id}"`).join(",")})`,
      );
    // null: ignore seasonal drop windows, so seasonal items can be tested
    // outside their season.
    let droppable = pool ? filterDroppablePool(pool, null) : [];
    if (diceOnly) {
      droppable = droppable.filter((item) => getItem(item.id)?.dice);
    }
    const picked = pickWeightedDrop(droppable);
    if (!picked) {
      return jsonResponse(
        {
          error: diceOnly
            ? "No droppable dice items in the pool"
            : "No droppable items in the pool",
        },
        500,
      );
    }

    const { data: row, error } = await admin
      .from("pending_drops")
      .insert({ user_id: userId, item_id: picked.id })
      .select("id, item_id, dropped_at")
      .single();

    if (error || !row) {
      return jsonResponse(
        { error: error?.message ?? "Insert failed" },
        500,
      );
    }

    return jsonResponse({
      spawned: {
        id: row.id as string,
        itemId: row.item_id as string,
        droppedAt: row.dropped_at as string,
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Internal server error";
    return jsonResponse({ error: message }, 500);
  }
});
