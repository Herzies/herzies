import type { BandView } from "@herzies/shared";
import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase-admin";

/** The caller's band as the band window shows it (band_view, 00196): the
 * roster, the open invites, the notice. `view` is null with no band. */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const { data, error } = await createAdminClient().rpc("band_view", {
    p_user: auth.userId,
  });
  if (error) {
    return NextResponse.json(
      { error: "Failed to load the band" },
      { status: 500 },
    );
  }

  const result = data as { ok: boolean; view?: BandView } | null;
  return NextResponse.json({ view: result?.ok ? (result.view ?? null) : null });
}
