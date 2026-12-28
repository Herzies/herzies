import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandOk, bandRpc } from "@/lib/band";
import { bandDonateSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** Gives coins to the Town Hall for the caller's band (band_donate,
 * 00197): a coin is one band XP, and gone. `leveled` says this gift took
 * the band up a level. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, bandDonateSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();
  const result = await bandRpc<{
    newCurrency: number;
    xp: number;
    leveled: boolean;
    donated: number;
    donatedToday: number;
  }>(
    admin,
    "band_donate",
    { p_user: auth.userId, p_amount: body.amount },
    "Failed to donate",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId, {
    newCurrency: result.newCurrency,
    xp: result.xp,
    leveled: result.leveled,
    donated: result.donated,
    donatedToday: result.donatedToday,
  });
}
