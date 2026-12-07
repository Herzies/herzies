import { periodEnd, type QuestPeriod } from "@herzies/shared";
import { useEffect, useState } from "react";
import { cn } from "../lib/utils";
import type { Quest } from "../tauri-bridge";
import { TabButton, type TabColour } from "./TabButton";

const TABS: { period: QuestPeriod; label: string }[] = [
  { period: "daily", label: "Dailies" },
  { period: "weekly", label: "Weeklies" },
];

/** Dailies | Weeklies, each with a dot while one of its quests waits to be
 * turned in. */
export function QuestPeriodTabs({
  period,
  onChange,
  quests,
  colour,
  className,
}: {
  period: QuestPeriod;
  onChange: (period: QuestPeriod) => void;
  quests: readonly Quest[];
  colour?: TabColour;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 gap-1 border-b border-white/15 text-ui",
        className,
      )}
    >
      {TABS.map((t) => {
        const ready = quests.filter(
          (q) => q.period === t.period && q.status === "complete",
        ).length;
        return (
          <TabButton
            key={t.period}
            active={period === t.period}
            onClick={() => onChange(t.period)}
            colour={colour}
          >
            <span className="relative">
              {t.label}
              {ready > 0 && (
                <span
                  role="img"
                  aria-label={`${ready} to turn in`}
                  className="absolute -top-0.5 -right-2 h-1.5 w-1.5 rounded-full bg-yellow"
                />
              )}
            </span>
          </TabButton>
        );
      })}
    </div>
  );
}

/** "New ones in 3d 4h": until the period's quests are replaced (UTC
 * midnight, or UTC Monday). Ticks every minute. */
export function QuestResetsIn({ period }: { period: QuestPeriod }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const ms = periodEnd(period, new Date(now)).getTime() - now;
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const left =
    days > 0
      ? `${days}d ${hours}h`
      : hours > 0
        ? `${hours}h ${minutes % 60}m`
        : `${minutes}m`;
  return <span>New ones in {left}</span>;
}
