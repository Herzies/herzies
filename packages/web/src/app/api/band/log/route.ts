import type { BandLogEntry } from "@herzies/shared";
import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase-admin";

/**
 * What happened in the caller's band, newest first (band_log_json, 00196).
 * Empty with no band.
 *
 * GET /api/band/log
 * GET /api/band/log?warehouse=1: only what went into and came out of the
 * warehouse (its own Log tab).
 */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const warehouse = new URL(request.url).searchParams.get("warehouse") === "1";
  const { data, error } = await createAdminClient().rpc("band_log_json", {
    p_user: auth.userId,
    p_warehouse: warehouse,
  });
  if (error) {
    return NextResponse.json(
      { error: "Failed to load the log" },
      { status: 500 },
    );
  }

  const result = data as { ok: boolean; entries?: BandLogEntry[] } | null;
  return NextResponse.json({
    entries: result?.ok ? (result.entries ?? []) : [],
  });
}
