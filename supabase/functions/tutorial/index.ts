/**
 * `tutorial` Edge Function — the steps of the tutorial the app asks for
 * (00178).
 *
 * Body: `{ action: "charge" | "skip" | "restart" }`.
 *   - `charge`: fills a tutorial herzie's resonance at once (the app asks
 *     once music has played a moment). Does nothing outside the tutorial.
 *   - `skip`: leaves the tutorial.
 *   - `restart`: back to the tutorial's start, for the dev-only button in
 *     Settings. That button's gate is cosmetic, so this is locked here to
 *     the owner's account (as debug-spawn-drop is) and to a local stack
 *     (scripts/local.sh): anyone else could replay the starter finds and
 *     their XP for ever.
 *
 * Answers `{ crystal }`, the Crystal as it is now. The game logic is
 * `tutorialStep` in the shared game server.
 */
import { createClient } from "@supabase/supabase-js";
import {
  crystalEnabled,
  tutorialStep,
} from "../_shared/shared/game-server.ts";
import { isTutorialAction } from "../_shared/shared/game-rules.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Mathias's own user id: see debug-spawn-drop.
const OWNER_USER_ID = "920a6cf8-3f1c-4274-b549-39d976ee6ee0";
/** A local stack: the CLI serves the functions over plain http (kong). */
const LOCAL_STACK = !SUPABASE_URL.startsWith("https://");

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return jsonResponse(
      { error: "Missing or invalid Authorization header" },
      401,
    );
  }
  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const {
    data: { user },
    error: authError,
  } = await authClient.auth.getUser(authHeader.slice(7));
  if (authError || !user) {
    return jsonResponse({ error: "Invalid or expired token" }, 401);
  }

  let action: unknown;
  try {
    action = (await request.json())?.action;
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }
  if (!isTutorialAction(action)) {
    return jsonResponse({ error: "Unknown action" }, 400);
  }
  if (action === "restart" && !LOCAL_STACK && user.id !== OWNER_USER_ID) {
    return jsonResponse({ error: "Not available for this account" }, 403);
  }

  try {
    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const enabled = await crystalEnabled(admin);
    const result = await tutorialStep(admin, user.id, action, {
      crystalEnabled: enabled,
    });
    if (!result) return jsonResponse({ error: "Herzie not found" }, 404);
    return jsonResponse(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Internal server error";
    return jsonResponse({ error: message }, 500);
  }
});
