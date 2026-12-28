import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandOk, bandRpc } from "@/lib/band";
import { createAdminClient } from "@/lib/supabase-admin";

/** Founds the band the caller holds the charter of (band_found, 00197):
 * the signatures are in, and the fee is paid here. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const admin = createAdminClient();
  const result = await bandRpc<{ newCurrency: number }>(
    admin,
    "band_found",
    { p_user: auth.userId },
    "Failed to found the band",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId, { newCurrency: result.newCurrency });
}
