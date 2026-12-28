import { validateBandNotice } from "@herzies/shared";
import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandInvalid, bandOk, bandRpc } from "@/lib/band";
import { bandNoticeSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** Sets the band notice (band_set_notice, 00197); an empty one clears it.
 * What it may say is checked here, as a name is. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, bandNoticeSchema);
  if (isParseError(body)) return body;

  const notice = body.notice.trim();
  const invalid = validateBandNotice(notice);
  if (invalid) return bandInvalid(invalid);

  const admin = createAdminClient();
  const result = await bandRpc(
    admin,
    "band_set_notice",
    { p_user: auth.userId, p_notice: notice },
    "Failed to set the notice",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId);
}
