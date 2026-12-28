import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandOk, bandRpc } from "@/lib/band";
import {
  bandWarehouseOpenSchema,
  isParseError,
  parseBody,
} from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** The Kingpin opens the warehouse to Rookies, or closes it to them
 * (band_set_open, 00196). */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, bandWarehouseOpenSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();
  const result = await bandRpc(
    admin,
    "band_set_open",
    { p_user: auth.userId, p_open: body.open },
    "Failed to change the warehouse",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId);
}
