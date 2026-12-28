import {
  normalizeBandName,
  normalizeBandTag,
  validateBandName,
  validateBandTag,
} from "@herzies/shared";
import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandNameTagSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/**
 * Whether a name and a tag would do, as Pepper's form asks while they're
 * typed: what's wrong with each, or null. Their shape and the word filter
 * first, then whether another band has them (band_check, 00196: the
 * caller's own band's count as free, so a rename may keep either).
 */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, bandNameTagSchema);
  if (isParseError(body)) return body;

  const name = normalizeBandName(body.name);
  const tag = normalizeBandTag(body.tag);
  let nameError = validateBandName(name);
  let tagError = validateBandTag(tag);

  // Nothing to look up when neither could be a band's anyway.
  if (nameError === null || tagError === null) {
    const { data, error } = await createAdminClient().rpc("band_check", {
      p_user: auth.userId,
      p_name: name,
      p_tag: tag,
    });
    const result = data as { nameTaken?: boolean; tagTaken?: boolean } | null;
    if (error || !result) {
      return NextResponse.json({ error: "Failed to check" }, { status: 500 });
    }
    if (nameError === null && result.nameTaken) {
      nameError = "That name is taken.";
    }
    if (tagError === null && result.tagTaken) tagError = "That tag is taken.";
  }

  return NextResponse.json({ nameError, tagError });
}
