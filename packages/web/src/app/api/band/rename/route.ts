import {
  normalizeBandName,
  normalizeBandTag,
  validateBandName,
  validateBandTag,
} from "@herzies/shared";
import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandInvalid, bandOk, bandRpc } from "@/lib/band";
import { bandNameTagSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** The Kingpin renames the band, its tag, or both, for a fee
 * (band_rename, 00197). The body carries both; the one that stays is sent
 * as it is. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, bandNameTagSchema);
  if (isParseError(body)) return body;

  const name = normalizeBandName(body.name);
  const tag = normalizeBandTag(body.tag);
  const invalid = validateBandName(name) ?? validateBandTag(tag);
  if (invalid) return bandInvalid(invalid);

  const admin = createAdminClient();
  const result = await bandRpc<{ newCurrency: number }>(
    admin,
    "band_rename",
    { p_user: auth.userId, p_name: name, p_tag: tag },
    "Failed to rename the band",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId, { newCurrency: result.newCurrency });
}
