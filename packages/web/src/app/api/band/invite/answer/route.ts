import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandOk, bandRpc } from "@/lib/band";
import { bandInviteAnswerSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** Answers an invite (band_invite_answer, 00196): joins the band or signs
 * the charter, or declines. `joined` says which. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, bandInviteAnswerSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();
  const result = await bandRpc<{ joined: boolean }>(
    admin,
    "band_invite_answer",
    { p_user: auth.userId, p_invite: body.inviteId, p_accept: body.accept },
    "Failed to answer the invite",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId, { joined: result.joined });
}
