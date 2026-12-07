import {
  ALL_DONE_REWARD,
  DEFAULT_Y_ANGLE,
  type Equipped,
  getItem,
  PIP_EQUIPPED,
  PIP_KEY,
  PIP_NAME,
  PIP_SEED,
  PIP_STAGE,
  QUESTS,
  type QuestPeriod,
  questCount,
  SpeechBubble,
  useChatter,
} from "@herzies/shared";
import { HerzieView } from "@herzies/shared/gl";
import { useState } from "react";
import { notify } from "../lib/notices";
import { useHerzieStage } from "../lib/overlayStage";
import { refreshQuests, setQuestBoard } from "../lib/quests";
import {
  herzies,
  type Quest,
  type QuestBoard,
  type QuestReward,
} from "../tauri-bridge";
import { Coin } from "./Coin";
import { QuestPeriodTabs, QuestResetsIn } from "./QuestPeriodTabs";
import { SegmentBar } from "./SegmentBar";

/** Who a quest giver is, how they look and what they say in each state. */
export interface QuestGiver {
  key: string;
  name: string;
  seed: string;
  stage: number;
  equipped: Equipped;
  lines: {
    /** You're on them. */
    active: string[];
    /** One's done: turn it in. */
    done: string[];
    /** All turned in, dailies and weeklies. */
    rest: string[];
  };
}

/** Pip: a hatchling who's only just getting into music. He wants to learn,
 * and he wants to see if you can keep up. */
export const PIP: QuestGiver = {
  key: PIP_KEY,
  name: PIP_NAME,
  seed: PIP_SEED,
  stage: PIP_STAGE,
  equipped: PIP_EQUIPPED,
  lines: {
    active: [
      "I'm trying to learn everything about music. Everything!",
      "I've got challenges for you. I'm doing them too, so no cheating.",
      "Bet you can't find something new this week. I can. Probably.",
      "Grandpa says songs were better in the old days. Is that true?",
      "Keep listening! It counts when your next song starts.",
      "My headphones are a bit big. I'll grow into them.",
    ],
    done: [
      "You did one! Okay, you're better at this than me.",
      "Whoa. Teach me that one sometime.",
      "Here, you earned this. Fair's fair.",
    ],
    rest: [
      "That's all of them! Come back tomorrow, I'll have new ones.",
      "I'm going to go listen to what you found. Bye!",
      "Tomorrow I'll beat you. Probably.",
    ],
  },
};

const fmt = (n: number) => n.toLocaleString();

/** A reward's items in words: "10 Star Candy". */
function rewardItems(reward: QuestReward | null | undefined): string[] {
  const items = (reward?.items ?? []).map(
    (it) => `${fmt(it.quantity)} ${getItem(it.itemId)?.name ?? it.itemId}`,
  );
  const shards = reward?.shards ?? 0;
  if (shards > 0) {
    items.push(`${fmt(shards)} Crystal Shard${shards === 1 ? "" : "s"}`);
  }
  return items;
}

/** One of the giver's quests: what it asks, how far along it is, and its
 * turn-in when it's done. */
function QuestRow({
  quest,
  busy,
  onTurnIn,
}: {
  quest: Quest;
  busy: boolean;
  onTurnIn: (quest: Quest) => void;
}) {
  const done = quest.status !== "active";
  return (
    <div className="flex flex-col gap-1 border-t border-white/15 pt-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span
          className={`text-ui font-bold ${quest.status === "claimed" ? "text-text-dim" : "text-text"}`}
        >
          {quest.title}
        </span>
        {quest.status === "complete" ? (
          <button
            type="button"
            className="btn shrink-0 text-yellow"
            disabled={busy}
            onClick={() => onTurnIn(quest)}
          >
            Turn in
          </button>
        ) : quest.status === "claimed" ? (
          <span className="shrink-0 text-ui-sm text-text-dim">Turned in</span>
        ) : null}
      </div>
      <div className="text-ui-sm text-text-dim">{quest.description}</div>
      {quest.status === "claimed" ? null : (
        <div className="flex items-center gap-2">
          <SegmentBar
            className="flex-1"
            progress={quest.progress / quest.target}
            colour={done ? "bg-yellow" : "bg-green"}
          />
          <span className="shrink-0 text-ui-sm text-text-dim">
            {quest.progress}/{quest.target}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * A quest giver in Town: their dailies and weeklies on two tabs, started by
 * themselves each day and each week, each with how far along it is and a
 * turn-in once it's done, plus any finished one from an earlier period.
 * `board` is null while it loads.
 */
export function QuestGiverPanel({
  giver,
  board,
  onLog,
  paused,
}: {
  giver: QuestGiver;
  board: QuestBoard | null;
  onLog?: (msg: string) => void;
  paused: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<QuestPeriod>("daily");

  const mine = (board?.quests ?? []).filter((q) => q.giver === giver.key);
  const state = mine.some((q) => q.status === "complete")
    ? "done"
    : mine.some((q) => q.status === "active")
      ? "active"
      : "rest";
  const { line, typed, advance } = useChatter(giver.lines[state], !paused);
  const { stage: onStage } = useHerzieStage();

  const shown = mine.filter((q) => q.period === period);
  const count = questCount(giver.key, period);
  const current = shown.filter((q) => q.day === shown.at(-1)?.day);
  const claimed = current.filter((q) => q.status === "claimed").length;
  const bonus = ALL_DONE_REWARD[giver.key]?.[period];
  const reward =
    QUESTS.find((q) => q.giver === giver.key && q.period === period)?.reward ??
    null;

  const turnIn = async (quest: Quest) => {
    setError(null);
    setBusy(true);
    try {
      const { reward: paid, board: next } = await herzies.claimQuest(quest.id);
      setQuestBoard(next);
      if (!next) refreshQuests();
      notify(`Turned in "${quest.title}"`, { kind: "success" });
      onLog?.(
        `Turned in "${quest.title}" to ${giver.name}: ${[
          `${fmt(paid.coins)} coins`,
          ...rewardItems(paid),
        ].join(", ")}`,
      );
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
      refreshQuests();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="text-center text-[16px] font-bold text-green">
        {giver.name}
      </div>

      {/* Staged as the merchants are: square on, his line at his feet. */}
      <div className="relative flex h-[190px] shrink-0 flex-col">
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
          <HerzieView
            onStage={onStage}
            bleed
            userId={giver.seed}
            stage={giver.stage}
            zoom={0.8}
            size={5}
            cols={64}
            equipped={giver.equipped}
            animate={false}
            defaultAngle={-DEFAULT_Y_ANGLE}
            draggable={false}
            paused={paused}
            ariaLabel={giver.name}
          />
        </div>
        <button
          type="button"
          aria-label={`Talk to ${giver.name}`}
          onClick={advance}
          className="absolute inset-0 z-[2] cursor-pointer border-none bg-transparent p-0"
        />
        <SpeechBubble line={line} typed={typed} />
      </div>

      <QuestPeriodTabs
        className="mt-2"
        period={period}
        onChange={setPeriod}
        quests={mine}
        colour="green"
      />

      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
        {!board ? (
          <div className="text-[10px] text-text-dim">...</div>
        ) : shown.length === 0 ? (
          <div className="text-[10px] text-text-dim">
            {period === "daily"
              ? "No quests today. Come back tomorrow."
              : "No quests this week. Come back Monday."}
          </div>
        ) : (
          <>
            <div className="flex items-baseline justify-between text-[10px] uppercase tracking-wider text-text-dim">
              <QuestResetsIn period={period} />
              <span>
                {claimed}/{count} turned in
              </span>
            </div>
            {shown.map((quest) => (
              <QuestRow
                key={quest.id}
                quest={quest}
                busy={busy}
                onTurnIn={turnIn}
              />
            ))}
            <div className="mt-1 flex flex-col gap-0.5 border-t border-white/15 pt-1.5 text-ui text-text-dim">
              {reward ? (
                <span>
                  Each: <Coin amount={reward.coins} />
                  {rewardItems(reward).map((label) => (
                    <span key={label}>, {label}</span>
                  ))}
                </span>
              ) : null}
              {bonus ? (
                <span>
                  All {count}: {rewardItems(bonus).join(", ")}
                </span>
              ) : null}
            </div>
          </>
        )}
      </div>

      {error && (
        <div className="pt-1 text-center text-[10px] text-red">{error}</div>
      )}
    </div>
  );
}
