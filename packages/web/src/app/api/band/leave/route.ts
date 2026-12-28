import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandOk, bandRpc } from "@/lib/band";
import { createAdminClient } from "@/lib/supabase-admin";

/** Leaves the band (band_leave, 00196). A signer withdraws its signature,
 * a charter's founder tears it up, and a Kingpin alone disbands the band:
 * `disbanded` says the band went with it. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const admin = createAdminClient();
  const result = await bandRpc<{ disbanded: boolean }>(
    admin,
    "band_leave",
    { p_user: auth.userId },
    "Failed to leave the band",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId, { disbanded: result.disbanded });
}
