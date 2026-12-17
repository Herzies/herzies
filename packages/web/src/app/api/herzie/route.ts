import { NextResponse } from "next/server";
import { activePlayer, authenticateAccount, isAuthError } from "@/lib/auth";
import { rowToHerzie } from "@/lib/game-server";
import { hatchHerzie } from "@/lib/herzies";
import { isParseError, parseBody, registerHerzieSchema } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/**
 * Registers the account's herzie, for an app that knows of only one: if the
 * account is playing a herzie already, that one is the answer. Hatching
 * another beside it is POST /api/herzies.
 */
export async function POST(request: Request) {
  const auth = await authenticateAccount(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, registerHerzieSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();

  const playing = await activePlayer(admin, auth.accountId);
  if (playing) {
    // Already registered — return the existing herzie
    const { data: row } = await admin
      .from("herzies")
      .select("*")
      .eq("user_id", playing)
      .single();

    return NextResponse.json({ herzie: rowToHerzie(row!) });
  }

  return hatchHerzie(admin, auth.accountId, body);
}
