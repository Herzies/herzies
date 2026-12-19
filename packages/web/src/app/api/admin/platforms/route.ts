import { NextResponse } from "next/server";
import { adminUserIds, unauthorizedAdmin, verifyAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase-admin";

const DAYS = 30;

export type AdminPlatforms = {
  /** The window `groups` counts. */
  days: number;
  /** Accounts active in the last `days` days, by what they last played on.
   * All four fields are null for a build from before the app reported them. */
  groups: {
    /** `std::env::consts::OS`: "macos", "windows", "linux". */
    os: string | null;
    /** "15.2.0" on macOS, "10.0.22631" on Windows. */
    osVersion: string | null;
    /** `std::env::consts::ARCH`: "aarch64", "x86_64". */
    arch: string | null;
    /** The desktop version, e.g. "0.1.0-beta.77". */
    appVersion: string | null;
    accounts: number;
  }[];
};

/**
 * The control panel's platform breakdown. Counted by admin_client_platforms
 * (00195) from what /sync records off the desktop's User-Agent.
 */
export async function GET(request: Request) {
  if (!(await verifyAdmin(request))) return unauthorizedAdmin();

  const { data, error } = await createAdminClient().rpc(
    "admin_client_platforms",
    { p_days: DAYS, p_exclude: [...adminUserIds()] },
  );

  if (error) {
    const missing = error.code === "PGRST202";
    return NextResponse.json(
      {
        error: missing
          ? "admin_client_platforms is missing: apply migration 00195_client_platform.sql."
          : error.message,
      },
      { status: missing ? 503 : 500 },
    );
  }

  const rows = data as {
    os: string | null;
    os_version: string | null;
    arch: string | null;
    app_version: string | null;
    accounts: number;
  }[];
  const body: AdminPlatforms = {
    days: DAYS,
    groups: rows.map((r) => ({
      os: r.os,
      osVersion: r.os_version,
      arch: r.arch,
      appVersion: r.app_version,
      accounts: r.accounts,
    })),
  };

  return NextResponse.json(body, {
    headers: { "Cache-Control": "no-store" },
  });
}
