import { NextResponse } from "next/server";
import { adminUserIds, unauthorizedAdmin, verifyAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase-admin";

const WEEKS = 12;

/** Of the herzies who have reached a week after their signup, how many were active in it. */
export type RetentionCell = { active: number; of: number };

export type AdminRetention = {
  /** Signup weeks (UTC, Monday) with at least one signup, newest first. */
  cohorts: {
    week: string;
    signedUp: number;
    week1: RetentionCell;
    week2: RetentionCell;
    week4: RetentionCell;
    /** Active in the last 7 days, out of signedUp. */
    activeNow: number;
  }[];
};

/**
 * The control panel's retention table: herzies by signup week and how many
 * came back 1, 2 and 4 weeks after signing up. Counted by
 * admin_retention_weekly (00172).
 */
export async function GET(request: Request) {
  if (!(await verifyAdmin(request))) return unauthorizedAdmin();

  const { data, error } = await createAdminClient().rpc(
    "admin_retention_weekly",
    { p_weeks: WEEKS, p_exclude: [...adminUserIds()] },
  );

  if (error) {
    const missing = error.code === "PGRST202";
    return NextResponse.json(
      {
        error: missing
          ? "admin_retention_weekly is missing: apply migrations 00171_admin_activity.sql and 00172_admin_retention.sql."
          : error.message,
      },
      { status: missing ? 503 : 500 },
    );
  }

  const rows = data as {
    cohort: string;
    signed_up: number;
    week1: number;
    week1_of: number;
    week2: number;
    week2_of: number;
    week4: number;
    week4_of: number;
    recent: number;
  }[];
  const body: AdminRetention = {
    cohorts: rows.map((r) => ({
      week: r.cohort,
      signedUp: r.signed_up,
      week1: { active: r.week1, of: r.week1_of },
      week2: { active: r.week2, of: r.week2_of },
      week4: { active: r.week4, of: r.week4_of },
      activeNow: r.recent,
    })),
  };

  return NextResponse.json(body, {
    headers: { "Cache-Control": "no-store" },
  });
}
