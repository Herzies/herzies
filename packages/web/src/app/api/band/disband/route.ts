import { normalizeBandName } from "@herzies/shared";
import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandOk, bandRefusal, bandRpc, loadBandSync } from "@/lib/band";
import { bandDisbandSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** The Kingpin disbands the band (band_disband, 00196), having typed its
 * name: the one thing here that can't be taken back. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, bandDisbandSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();
  const fallback = "Failed to disband the band";

  const membership = (await loadBandSync(admin, auth.userId))?.membership;
  if (!membership) return bandRefusal({ reason: "no-band" }, fallback);
  if (
    normalizeBandName(body.name).toLowerCase() !== membership.name.toLowerCase()
  ) {
    return bandRefusal({ reason: "name-mismatch" }, fallback);
  }

  const result = await bandRpc(
    admin,
    "band_disband",
    { p_user: auth.userId },
    fallback,
    "disband",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId);
}
