import {
  getQuest,
  QUEST_GIVERS,
  QUESTS,
  type QuestDef,
  type QuestPeriod,
} from "@herzies/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureQuests } from "@/lib/game-server";

/** A quest you hold, as the Quests window and its giver show it. */
export interface QuestRow {
  id: string;
  questId: string;
  giver: string;
  period: QuestPeriod;
  giverName: string;
  title: string;
  description: string;
  progress: number;
  target: number;
  status: "active" | "complete" | "claimed";
  day: string;
  reward: QuestDef["reward"] | null;
}

export interface QuestBoard {
  quests: QuestRow[];
  /** Always null per giver: there's nothing to take any more (00174). The
   * desktop app up to 0.1.0-beta.79 reads it and would break without it. */
  offers: Record<string, null>;
}

interface DbQuest {
  id: string;
  questId: string;
  giver: string;
  period: QuestPeriod;
  title: string;
  description: string | null;
  progress: number;
  target: number;
  status: QuestRow["status"];
  day: string;
}

/** Your quests (quests_json, 00175): the current day's and week's, put in
 * place first if they aren't yet, and any finished one from an earlier
 * period still to turn in. Quests no longer handed out (getQuest's retired
 * ones, the old genre quest) show only while finished and waiting to be
 * turned in. Dailies, then weeklies; within each, oldest first, then in
 * the order their giver lists them. */
export async function loadQuestBoard(
  admin: SupabaseClient,
  userId: string,
): Promise<QuestBoard | null> {
  await ensureQuests(admin, userId);
  const { data, error } = await admin.rpc("quests_json", { p_user: userId });
  if (error || !Array.isArray(data)) return null;
  const order = (questId: string) => {
    const i = QUESTS.findIndex((q) => q.id === questId);
    return i < 0 ? QUESTS.length : i;
  };
  const rows = (data as DbQuest[])
    .filter((r) => r.status === "complete" || order(r.questId) < QUESTS.length)
    .sort(
      (a, b) =>
        Number(a.period === "weekly") - Number(b.period === "weekly") ||
        a.day.localeCompare(b.day) ||
        order(a.questId) - order(b.questId),
    );

  const quests: QuestRow[] = rows.map((r) => {
    const def = getQuest(r.questId);
    return {
      id: r.id,
      questId: r.questId,
      giver: r.giver,
      period: r.period,
      giverName: QUEST_GIVERS[r.giver] ?? r.giver,
      title: r.title,
      description: r.description ?? def?.description ?? "",
      progress: r.progress,
      target: r.target,
      status: r.status,
      day: r.day,
      reward: def?.reward ?? null,
    };
  });

  const offers: Record<string, null> = {};
  for (const giver of Object.keys(QUEST_GIVERS)) offers[giver] = null;
  return { quests, offers };
}
