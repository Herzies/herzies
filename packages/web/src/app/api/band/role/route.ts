import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandOk, bandRpc, noSuchHerzie, userIdByFriendCode } from "@/lib/band";
import { bandRoleSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** The Kingpin makes a member an Executive or a Rookie (band_set_role,
 * 00197). */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, bandRoleSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();
  const target = await userIdByFriendCode(admin, body.friendCode);
  if (!target) return noSuchHerzie();

  const result = await bandRpc(
    admin,
    "band_set_role",
    { p_user: auth.userId, p_target: target, p_role: body.role },
    "Failed to change the rank",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId);
}
