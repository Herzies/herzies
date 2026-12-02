import { NextResponse } from "next/server";
import { adminUserIds, unauthorizedAdmin, verifyAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase-admin";

const DAYS = 60;
const RELEASES_API =
  "https://api.github.com/repos/Herzies/herzies/releases?per_page=100";

export type AdminActivity = {
  /** One entry per UTC day, oldest first, the last DAYS days. */
  days: {
    date: string;
    /** Herzies that listened or played that day. */
    active: number;
    /** Of those, the ones that did something in the game beyond listening. */
    players: number;
    /** Desktop versions published that day, e.g. "0.1.0-beta.77". */
    releases: string[];
  }[];
};

/** Desktop release versions by UTC day; empty when GitHub can't be reached. */
async function releasesByDay(): Promise<Map<string, string[]>> {
  const byDay = new Map<string, string[]>();
  try {
    const res = await fetch(RELEASES_API, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "herzies-web",
      },
      next: { revalidate: 3600 },
    });
    if (!res.ok) return byDay;
    const releases = (await res.json()) as {
      tag_name: string;
      published_at: string | null;
      draft: boolean;
    }[];
    for (const r of releases) {
      if (r.draft || !r.published_at || !r.tag_name.startsWith("desktop-v")) {
        continue;
      }
      const day = r.published_at.slice(0, 10);
      byDay.set(day, [
        ...(byDay.get(day) ?? []),
        r.tag_name.slice("desktop-v".length),
      ]);
    }
  } catch {
    // The chart still works without the release markers.
  }
  return byDay;
}

/**
 * The control panel's activity trend: active herzies per day, how many of
 * them played, and the desktop releases, so a spike can be read against
 * what shipped. Counted by admin_activity_daily (00171).
 */
export async function GET(request: Request) {
  if (!(await verifyAdmin(request))) return unauthorizedAdmin();

  const [activity, releases] = await Promise.all([
    createAdminClient().rpc("admin_activity_daily", {
      p_days: DAYS,
      p_exclude: [...adminUserIds()],
    }),
    releasesByDay(),
  ]);

  if (activity.error) {
    const missing = activity.error.code === "PGRST202";
    return NextResponse.json(
      {
        error: missing
          ? "admin_activity_daily is missing: apply migration 00171_admin_activity.sql."
          : activity.error.message,
      },
      { status: missing ? 503 : 500 },
    );
  }

  const rows = activity.data as {
    day: string;
    active: number;
    players: number;
  }[];
  const body: AdminActivity = {
    days: rows.map((r) => ({
      date: r.day,
      active: r.active,
      players: r.players,
      releases: releases.get(r.day) ?? [],
    })),
  };

  return NextResponse.json(body, {
    headers: { "Cache-Control": "no-store" },
  });
}
