import {
  normalizeBandName,
  normalizeBandTag,
  validateBandName,
  validateBandTag,
} from "@herzies/shared";
import { NextResponse } from "next/server";
import { unauthorizedAdmin, verifyAdmin } from "@/lib/admin-auth";
import { bandInvalid, bandRefusal, bandRpc, likeLiteral } from "@/lib/band";
import { adminBandSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/**
 * A game master's ruling on a band, named by its tag or else its name:
 * a forced rename (no fee, no wait; `name`, `tag` or both, held to the same
 * rules as a player's), or disbanding it (what its warehouse holds goes to
 * its Kingpin).
 */
export async function POST(request: Request) {
  if (!(await verifyAdmin(request))) {
    return unauthorizedAdmin();
  }

  const body = await parseBody(request, adminBandSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();

  const byTag = await admin
    .from("bands")
    .select("id, name, tag")
    .eq("tag", normalizeBandTag(body.band))
    .maybeSingle();
  const band =
    byTag.data ??
    (
      await admin
        .from("bands")
        .select("id, name, tag")
        .ilike("name", likeLiteral(normalizeBandName(body.band)))
        .limit(1)
        .maybeSingle()
    ).data;
  if (!band) {
    return bandRefusal({ reason: "not-found" }, "Band not found", "admin");
  }

  if (body.action === "disband") {
    const result = await bandRpc(
      admin,
      "band_admin_disband",
      { p_band: band.id },
      "Failed to disband the band",
      "admin",
    );
    return result instanceof NextResponse
      ? result
      : NextResponse.json({ ok: true });
  }

  if (body.name === undefined && body.tag === undefined) {
    return NextResponse.json(
      { error: "name or tag is required" },
      { status: 400 },
    );
  }
  // The one left out stays as it is.
  const name = normalizeBandName(body.name ?? (band.name as string));
  const tag = normalizeBandTag(body.tag ?? (band.tag as string));
  const invalid = validateBandName(name) ?? validateBandTag(tag);
  if (invalid) return bandInvalid(invalid);

  const result = await bandRpc(
    admin,
    "band_admin_rename",
    { p_band: band.id, p_name: name, p_tag: tag },
    "Failed to rename the band",
    "admin",
  );
  return result instanceof NextResponse
    ? result
    : NextResponse.json({ ok: true });
}
