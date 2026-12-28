import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandOk, bandRpc } from "@/lib/band";
import { bandPrefsSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** Who may invite the caller to a band: everyone, friends only, or nobody
 * (band_set_invites, 00197). The server holds it, since invites arrive
 * while the herzie is away. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, bandPrefsSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();
  const result = await bandRpc(
    admin,
    "band_set_invites",
    { p_user: auth.userId, p_pref: body.invites },
    "Failed to save the setting",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId);
}
