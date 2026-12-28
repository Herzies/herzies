import type { BandOpenInvite } from "@herzies/shared";
import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import {
  bandOk,
  bandRpc,
  noSuchHerzie,
  userIdByFriendCode,
  userIdByName,
} from "@/lib/band";
import { bandInviteSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/**
 * Invites a herzie to the caller's band, or to sign its charter
 * (band_invite, 00197): by name from the band window, by friend code from
 * the Town player menu and the profile card. The inviter is told at once
 * when the herzie isn't taking invites.
 */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, bandInviteSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();
  const target = body.friendCode
    ? await userIdByFriendCode(admin, body.friendCode)
    : await userIdByName(admin, body.name ?? "");
  if (!target) return noSuchHerzie();

  const result = await bandRpc<{ invite: BandOpenInvite }>(
    admin,
    "band_invite",
    { p_user: auth.userId, p_target: target },
    "Failed to invite",
    "invite",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId, { invite: result.invite });
}
