import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { createAdminClient } from "./supabase-admin";

/**
 * Who is calling. An account (a login) holds herzies; one of them is the
 * one being played.
 *
 * `userId` is that herzie's PLAYER id: `herzies.user_id`, and what every
 * `p_user` RPC argument and every game table's `user_id` means. It is not
 * the login's id (00190). `accountId` is the login: use it only for what
 * belongs to the person (store orders, the Spotify link, Realtime topics).
 */
export interface AuthedPlayer {
  accountId: string;
  userId: string;
}

/** The login behind the request's Bearer token: undefined with no token,
 * null with one that doesn't hold. */
async function accountOf(request: Request): Promise<string | null | undefined> {
  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return undefined;

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(authHeader.slice(7));

  return error || !user ? null : user.id;
}

/** The player id of the herzie an account is playing, or null if it has none. */
export async function activePlayer(
  admin: SupabaseClient,
  accountId: string,
): Promise<string | null> {
  const { data, error } = await admin.rpc("active_player", {
    p_account: accountId,
  });
  // A database failure must not read as "no herzie": that would send the
  // app to the hatching screen.
  if (error) throw new Error(`active_player: ${error.message}`);
  return (data as string | null) ?? null;
}

/**
 * Verify the Bearer token from the desktop app and return the account behind
 * it, without looking at its herzies. For routes that work before a herzie
 * exists, or that only need to know someone is signed in.
 */
export async function authenticateAccount(
  request: Request,
): Promise<{ accountId: string } | NextResponse> {
  const accountId = await accountOf(request);
  if (accountId === undefined) {
    return NextResponse.json(
      { error: "Missing or invalid Authorization header" },
      { status: 401 },
    );
  }
  if (accountId === null) {
    return NextResponse.json(
      { error: "Invalid or expired token" },
      { status: 401 },
    );
  }
  return { accountId };
}

/**
 * Verify the Bearer token from the desktop app and return the caller: their
 * account and the herzie they are playing. An account with no herzie gets the
 * 404 the app already takes as "hatch one".
 */
export async function authenticateRequest(
  request: Request,
): Promise<AuthedPlayer | NextResponse> {
  const account = await authenticateAccount(request);
  if (account instanceof NextResponse) return account;

  const userId = await activePlayer(createAdminClient(), account.accountId);
  if (!userId) {
    return NextResponse.json({ error: "Herzie not found" }, { status: 404 });
  }
  return { accountId: account.accountId, userId };
}

/** Type guard to check if auth result is an error response */
export function isAuthError(result: unknown): result is NextResponse {
  return result instanceof NextResponse;
}

/**
 * Like authenticateRequest, but turns nobody away — used by endpoints that
 * serve both authenticated clients (desktop app) and anonymous callers
 * (marketing site) and want to personalize the response only when possible.
 * `accountId` is null for an anonymous caller; `userId` for one, and for an
 * account with no herzie.
 */
export async function authenticateRequestOptional(
  request: Request,
): Promise<{ accountId: string | null; userId: string | null }> {
  const accountId = await accountOf(request);
  if (!accountId) return { accountId: null, userId: null };
  return {
    accountId,
    userId: await activePlayer(createAdminClient(), accountId),
  };
}
