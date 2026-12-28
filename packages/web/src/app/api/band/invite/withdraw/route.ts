import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandOk, bandRpc } from "@/lib/band";
import { bandInviteIdSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** Takes back an invite the caller's band has open (band_invite_withdraw,
 * 00196). */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, bandInviteIdSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();
  const result = await bandRpc(
    admin,
    "band_invite_withdraw",
    { p_user: auth.userId, p_invite: body.inviteId },
    "Failed to withdraw the invite",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId);
}
