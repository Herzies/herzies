import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandOk, bandRpc, noSuchHerzie, userIdByFriendCode } from "@/lib/band";
import { bandMemberSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** The Kingpin hands the crown to a member and becomes an Executive
 * (band_transfer, 00196). Nobody has to accept it. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, bandMemberSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();
  const target = await userIdByFriendCode(admin, body.friendCode);
  if (!target) return noSuchHerzie();

  const result = await bandRpc(
    admin,
    "band_transfer",
    { p_user: auth.userId, p_target: target },
    "Failed to hand over the crown",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId);
}
