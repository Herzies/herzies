import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandOk, bandRpc } from "@/lib/band";
import { createAdminClient } from "@/lib/supabase-admin";

/** Claims the crown from a Kingpin who has been away (band_claim, 00196):
 * only the next in line may. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const admin = createAdminClient();
  const result = await bandRpc(
    admin,
    "band_claim",
    { p_user: auth.userId },
    "Failed to claim the crown",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId);
}
