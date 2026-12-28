import type { WarehouseView } from "@herzies/shared";
import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase-admin";

/** The band's warehouse as its window shows it to the caller
 * (band_warehouse_json, 00196). Null with no band, and while the band is
 * still a charter: it has none yet. */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const { data, error } = await createAdminClient().rpc("band_warehouse_json", {
    p_user: auth.userId,
  });
  if (error) {
    return NextResponse.json(
      { error: "Failed to load the warehouse" },
      { status: 500 },
    );
  }

  const result = data as { ok: boolean; warehouse?: WarehouseView } | null;
  return NextResponse.json({
    warehouse: result?.ok ? (result.warehouse ?? null) : null,
  });
}
