/**
 * Who is calling an edge function.
 *
 * The access token names an account (the auth user). The game plays as one
 * of that account's herzies, the active one, and its id (the player id,
 * `herzies.user_id`) is what every game table and RPC is keyed by. The two
 * are not the same id.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { jsonResponse } from "./cors.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

/** The account behind the request's access token, or the 401 to answer. */
export async function authenticateAccount(
  request: Request,
): Promise<{ accountId: string } | Response> {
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
  return { accountId: user.id };
}

/**
 * The player id of the account's active herzie, or null when it has none.
 * Throws when the lookup itself fails: a database failure must not look
 * like "no herzie".
 */
export async function activePlayer(
  admin: SupabaseClient,
  accountId: string,
): Promise<string | null> {
  const { data, error } = await admin.rpc("active_player", {
    p_account: accountId,
  });
  if (error) throw new Error(error.message);
  return (data as string | null) ?? null;
}

/**
 * The account and its active herzie. `userId` is the player id. Answers 404
 * for an account with no active herzie, and 500 when looking it up fails.
 */
export async function authenticateRequest(
  request: Request,
): Promise<{ accountId: string; userId: string } | Response> {
  const account = await authenticateAccount(request);
  if (isAuthError(account)) return account;
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  let userId: string | null;
  try {
    userId = await activePlayer(admin, account.accountId);
  } catch (err) {
    console.error("active_player failed:", err);
    return jsonResponse({ error: "Internal server error" }, 500);
  }
  if (!userId) return jsonResponse({ error: "Herzie not found" }, 404);
  return { accountId: account.accountId, userId };
}

export function isAuthError(result: unknown): result is Response {
  return result instanceof Response;
}

/**
 * Whether a herzie's account is a game master, from the `accounts(gm)`
 * embedded in a `herzies` select. PostgREST sends the one account as an
 * object (herzies.account_id is many-to-one); the untyped client can't know
 * that and types every embed as an array, hence the `unknown`.
 */
export function accountIsGm(accounts: unknown): boolean {
  return (accounts as { gm?: unknown } | null)?.gm === true;
}
