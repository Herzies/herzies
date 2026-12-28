import { BAND, type BandSync, type QuestPeriod } from "@herzies/shared";
import { useState } from "react";
import { charterLapses } from "../lib/band";
import { useQuestBoard } from "../lib/quests";
import type { Quest } from "../tauri-bridge";
import { List } from "./List";
import { BAND_QUEST, type HeldBandQuest, heldBandQuest } from "./pepper";
import { QuestPeriodTabs, QuestResetsIn } from "./QuestPeriodTabs";
import { SegmentBar } from "./SegmentBar";
import { View } from "./View";

/** One quest: who gave it, what it asks, and how far along it is. */
function QuestRow({ quest }: { quest: Quest }) {
  const done = quest.status === "complete";
  return (
    <div className="flex flex-col gap-1 rounded px-2.5 py-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-ui font-bold text-text">{quest.title}</span>
        <span className="shrink-0 text-ui-sm text-green">
          {quest.giverName}
        </span>
      </div>
      {quest.description ? (
        <div className="text-ui-sm text-text-dim">{quest.description}</div>
      ) : null}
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
      {done ? (
        <div className="text-ui-sm text-yellow">
          Ready to turn in. See {quest.giverName}.
        </div>
      ) : null}
    </div>
  );
}

/** Pepper's quest, as the rows of the board's: the charter it's for, its
 * signatures, and that it's hers to turn in to once they're all on. */
function BandQuestRow({ quest }: { quest: HeldBandQuest }) {
  return (
    <div className="flex flex-col gap-1 rounded px-2.5 py-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-ui font-bold text-text">{BAND_QUEST.title}</span>
        <span className="shrink-0 text-ui-sm text-green">
          {BAND_QUEST.giver}
        </span>
      </div>
      <div className="text-ui-sm text-text-dim">
        {BAND_QUEST.description(quest.charter.name)}
      </div>
      <div className="flex items-center gap-2">
        <SegmentBar
          className="flex-1"
          progress={quest.signed / BAND.signers}
          colour={quest.ready ? "bg-yellow" : "bg-green"}
        />
        <span className="shrink-0 text-ui-sm text-text-dim">
          {quest.signed}/{BAND.signers}
        </span>
      </div>
      {quest.ready ? (
        <div className="text-ui-sm text-yellow">{BAND_QUEST.seeGiver}</div>
      ) : null}
    </div>
  );
}

/**
 * The Quests window: the dailies and weeklies from folks in Town, on two
 * tabs, and how far along each is. Finished ones wait here until you turn
 * them in to whoever gave them. Shares its board with the givers
 * (lib/quests.ts). Pepper's quest to found a band is above the tabs while
 * the herzie holds its charter: it belongs to no day and no week, and is
 * read off the band sync (pepper.ts), not the board.
 */
export function QuestsView({
  active,
  band,
}: {
  active: boolean;
  band: BandSync | null | undefined;
}) {
  const board = useQuestBoard(active);
  const founding = heldBandQuest(band);
  const [period, setPeriod] = useState<QuestPeriod>("daily");
  const all = board?.quests ?? [];
  const shown = all.filter((q) => q.period === period);
  const open = shown.filter((q) => q.status !== "claimed");
  // Finished first: they're waiting on you.
  open.sort(
    (a, b) => Number(b.status === "complete") - Number(a.status === "complete"),
  );
  const done = shown.filter((q) => q.status === "claimed");

  return (
    <View colour="cyan" childrenClassName="flex min-h-0 flex-col">
      {founding ? (
        <section className="mb-3 shrink-0 px-3">
          <h3 className="mb-1.5 flex justify-between text-[10px] tracking-wider text-text-dim uppercase">
            <span>Band</span>
            <span>{charterLapses(founding.charter.lapsesAt, Date.now())}</span>
          </h3>
          <BandQuestRow quest={founding} />
        </section>
      ) : null}
      <QuestPeriodTabs
        className="mb-2"
        period={period}
        onChange={setPeriod}
        quests={all}
      />
      <List contentStyle={{ padding: "8px 12px" }}>
        {!board ? (
          <div className="text-ui-sm text-text-dim">...</div>
        ) : (
          <>
            <section className="mb-4">
              <h3 className="mb-1.5 flex justify-between text-[10px] tracking-wider text-text-dim uppercase">
                <span>Active</span>
                <QuestResetsIn period={period} />
              </h3>
              {open.length === 0 ? (
                <div className="text-ui-sm text-text-dim">
                  {period === "daily"
                    ? "All done for today. New ones tomorrow."
                    : "All done this week. New ones Monday."}
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {open.map((q) => (
                    <QuestRow key={q.id} quest={q} />
                  ))}
                </div>
              )}
            </section>
            {done.length > 0 ? (
              <section className="mb-4">
                <h3 className="mb-1.5 text-[10px] tracking-wider text-text-dim uppercase">
                  {period === "daily" ? "Done today" : "Done this week"}
                </h3>
                <div className="flex flex-col gap-1">
                  {done.map((q) => (
                    <div
                      key={q.id}
                      className="flex justify-between gap-2 px-2.5 text-ui-sm text-text-dim"
                    >
                      <span>{q.title}</span>
                      <span>{q.giverName}</span>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        )}
      </List>
    </View>
  );
}
