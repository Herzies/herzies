/**
 * `upgrade-crystal` Edge Function — spend Crystal Shards to grow the Crystal
 * one tier (upgrade_crystal, 00140). No body. The cost check and the spend
 * happen together under a row lock in SQL.
 */
import { createClient } from "@supabase/supabase-js";
import {
  crystalEnabled,
  upgradeCrystal,
} from "../_shared/shared/game-server.ts";
import { authenticateRequest, isAuthError } from "../_shared/auth.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;
  const { userId } = auth;

  try {
    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const enabled = await crystalEnabled(admin);
    return jsonResponse(
      await upgradeCrystal(admin, userId, { crystalEnabled: enabled }),
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Internal server error";
    return jsonResponse({ error: message }, 500);
  }
});
