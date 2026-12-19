import type {
  BossFightConfig,
  GameEvent,
  MerchantConfig,
  SongHuntConfig,
} from "@herzies/shared";
import { WILDS_EVENT_TYPE, wildsConfig } from "@herzies/shared";
import { NextResponse } from "next/server";
import { authenticateRequestOptional } from "@/lib/auth";
import {
  buildBossFightConfig,
  buildMerchantConfig,
  buildSongHuntConfig,
  fetchUpcomingEvents,
  fetchWeekEvents,
} from "@/lib/events";
import { createAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  const { accountId, userId } = await authenticateRequestOptional(request);
  const admin = createAdminClient();
  const now = new Date();

  const { data, error } = await admin
    .from("events")
    .select("id, type, title, description, active, starts_at, ends_at, config")
    .eq("active", true)
    .lte("starts_at", now.toISOString())
    .gte("ends_at", now.toISOString());

  if (error) {
    return NextResponse.json(
      { error: "Failed to fetch events" },
      { status: 500 },
    );
  }

  const events: GameEvent[] = await Promise.all(
    (data ?? []).map(async (e) => {
      let config: Record<string, unknown>;
      if (e.type === "secret_track") {
        config = {
          rewardItemId: (e.config as Record<string, unknown>).rewardItemId,
        };
      } else if (e.type === "song_hunt") {
        config = await buildSongHuntConfig(
          admin,
          e.id,
          e.config as SongHuntConfig,
          now,
          false,
          accountId,
        );
      } else if (e.type === "boss_fight") {
        config = await buildBossFightConfig(
          admin,
          e.id,
          e.config as BossFightConfig,
          userId,
        );
      } else if (e.type === "merchant" || e.type === "treat_trader") {
        config = await buildMerchantConfig(
          admin,
          e.id,
          e.config as MerchantConfig,
          userId,
        );
      } else if (e.type === WILDS_EVENT_TYPE) {
        // Made whole, so every client times the ships alike.
        config = wildsConfig(e.config);
      } else {
        config = e.config as Record<string, unknown>;
      }

      return {
        id: e.id,
        type: e.type,
        title: e.title,
        description: e.description,
        active: e.active,
        startsAt: e.starts_at,
        endsAt: e.ends_at,
        config,
      };
    }),
  );

  const [upcoming, week] = await Promise.all([
    fetchUpcomingEvents(admin, now),
    fetchWeekEvents(admin, now),
  ]);

  return NextResponse.json({ events, upcoming, week });
}
