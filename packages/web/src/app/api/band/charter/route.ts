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

/**
 * Takes a charter from Pepper (band_charter, 00196): the name and tag are
 * reserved while two others sign it. What a name or a tag may say is checked
 * here; the database only holds their shape.
 */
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
  const result = await bandRpc(
    admin,
    "band_charter",
    { p_user: auth.userId, p_name: name, p_tag: tag },
    "Failed to take a charter",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId);
}
