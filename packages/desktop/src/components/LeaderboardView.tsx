import {
  BAND,
  type BandBoardEntry,
  bandLevel,
  totalXpForLevel,
  xpForLevel,
} from "@herzies/shared";
import { type ReactNode, useRef, useState } from "react";
import { usePoll } from "../hooks/usePoll";
import { cn } from "../lib/utils";
import {
  herzies,
  type LeaderboardBoard,
  type LeaderboardEntry,
  useWindowFocused,
} from "../tauri-bridge";
import { BandTag } from "./BandTag";
import { List } from "./List";
import { TabButton } from "./TabButton";
import { View } from "./View";

const POLL_MS = 15_000;

/** The tabs that rank herzies. */
type HerzieTab = "level" | "song_hunt" | "tower";
/** And the one that ranks bands. */
type Tab = HerzieTab | "bands";
/** All time or this month: the Level and Tower tabs have both. */
type Range = "all" | "month";
type Scope = "friends" | "global";

const TABS: { id: Tab; label: string }[] = [
  { id: "level", label: "Level" },
  { id: "song_hunt", label: "Song Hunt" },
  { id: "tower", label: "Tower" },
  { id: "bands", label: "Bands" },
];

const SCOPES: { id: Scope; label: string }[] = [
  { id: "friends", label: "Friends" },
  { id: "global", label: "Global" },
];

const RANGES: { id: Range; label: string }[] = [
  { id: "all", label: "All time" },
  { id: "month", label: "This month" },
];

type Board = "xp" | "xp_month" | "song_hunt" | "tower" | "tower_month";

/** The board a tab shows, over the range where it has one. */
function boardOf(tab: HerzieTab, range: Range): Board {
  if (tab === "level") return range === "month" ? "xp_month" : "xp";
  if (tab === "tower") return range === "month" ? "tower_month" : "tower";
  return tab;
}

const EMPTY: Record<Board, string> = {
  xp: "No herzies on the leaderboard yet.",
  xp_month: "Nobody has earned EXP this month yet.",
  song_hunt: "Nobody has found a song for Orphiez yet.",
  tower: "Nobody has cleared a Tower floor yet.",
  tower_month: "Nobody has cleared a floor of this month's Tower yet.",
};

const NOTE = "pt-5 text-center text-ui text-text-dim";

/** A board's row: the rank in its column (the first in yellow), who holds
 * it, and their score at the right. */
function Row({
  rank,
  score,
  children,
}: {
  rank: number;
  score: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 border-b border-white/15 py-1.5 last:border-b-0">
      <span
        className={cn(
          "w-6 shrink-0 text-right text-ui font-bold",
          rank === 1 ? "text-yellow" : "text-text-dim",
        )}
      >
        {rank}
      </span>
      <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
        {children}
      </div>
      {score}
    </div>
  );
}

/** Who a row is for: the viewer's own in bold cyan. */
function Name({ own, children }: { own: boolean; children: string }) {
  return (
    <div
      className={cn(
        "truncate text-ui",
        own ? "font-bold text-cyan" : "text-text",
      )}
    >
      {children}
    </div>
  );
}

export function LeaderboardView({
  herzieName,
  bandTag,
  active,
}: {
  herzieName: string;
  /** The tag of the viewer's own band, once founded: drawn green. */
  bandTag?: string;
  /** False while the window is shut: no polling from behind the screen. */
  active: boolean;
}) {
  const [tab, setTab] = useState<Tab>("level");
  // Kept here, over the boards, so each is as it was left when its tab is
  // come back to.
  const [range, setRange] = useState<Range>("all");
  const [scope, setScope] = useState<Scope>("friends");

  return (
    <View colour="cyan" childrenClassName="flex min-h-0 flex-col">
      <div className="mb-2 flex gap-1 border-b border-white/15 text-ui">
        {TABS.map((t) => (
          <TabButton
            key={t.id}
            active={tab === t.id}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </TabButton>
        ))}
      </div>
      {tab === "bands" ? (
        <BandBoard active={active} />
      ) : (
        <>
          <div className="mb-1.5 flex gap-1">
            {SCOPES.map((sc) => (
              <TabButton
                key={sc.id}
                active={scope === sc.id}
                onClick={() => setScope(sc.id)}
              >
                {sc.label}
              </TabButton>
            ))}
          </div>
          {(tab === "level" || tab === "tower") && (
            <div className="mb-1.5 flex gap-1">
              {RANGES.map((r) => (
                <TabButton
                  key={r.id}
                  active={range === r.id}
                  onClick={() => setRange(r.id)}
                >
                  {r.label}
                </TabButton>
              ))}
            </div>
          )}
          <HerzieBoard
            base={boardOf(tab, range)}
            scope={scope}
            herzieName={herzieName}
            bandTag={bandTag}
            active={active}
          />
        </>
      )}
    </View>
  );
}

/** One of the boards that rank herzies, among friends or everyone. */
function HerzieBoard({
  base,
  scope,
  herzieName,
  bandTag,
  active,
}: {
  base: Board;
  scope: Scope;
  herzieName: string;
  bandTag?: string;
  active: boolean;
}) {
  const board: LeaderboardBoard =
    scope === "friends" ? `${base}_friends` : base;
  const [entries, setEntries] = useState<LeaderboardEntry[] | null>(null);
  const focused = useWindowFocused();

  // Fetch on opening (or switching board), refresh while focused. Only a new
  // board blanks the list: refocusing used to, and it flickered every time.
  const shownBoard = useRef(board);
  usePoll(
    (alive) => {
      if (shownBoard.current !== board) {
        shownBoard.current = board;
        setEntries(null);
      }
      herzies
        .fetchLeaderboard(board)
        .then((res) => {
          if (alive()) setEntries(res.entries);
        })
        .catch(() => {});
    },
    { enabled: active, focused, everyMs: POLL_MS, key: board },
  );

  return (
    <List className="min-h-0 flex-1">
      {entries === null ? (
        <div className={NOTE}>Loading…</div>
      ) : entries.length === 0 ? (
        <div className={NOTE}>{EMPTY[base]}</div>
      ) : (
        entries.map((entry) => (
          <Row
            key={`${entry.rank}-${entry.name}`}
            rank={entry.rank}
            score={
              <span className="shrink-0 text-[10px] text-green">
                {score(base, entry)}
              </span>
            }
          >
            {entry.bandTag && (
              <BandTag tag={entry.bandTag} own={entry.bandTag === bandTag} />
            )}
            <Name own={entry.name === herzieName}>{entry.name}</Name>
          </Row>
        ))
      )}
    </List>
  );
}

/** The Bands board: founded bands by level, the viewer's own marked.
 * One board for everyone: no friends' cut of it, and no month's. */
function BandBoard({ active }: { active: boolean }) {
  const [entries, setEntries] = useState<BandBoardEntry[] | null>(null);
  const focused = useWindowFocused();
  usePoll(
    (alive) => {
      herzies
        .fetchBandBoard()
        .then((res) => {
          if (alive()) setEntries(res);
        })
        .catch(() => {});
    },
    { enabled: active, focused, everyMs: POLL_MS, key: "bands" },
  );

  return (
    <List className="min-h-0 flex-1">
      {entries === null ? (
        <div className={NOTE}>Loading…</div>
      ) : entries.length === 0 ? (
        <div className={NOTE}>
          No bands yet. Pepper, outside the Town Hall, founds them.
        </div>
      ) : (
        entries.map((entry) => (
          <Row
            key={entry.tag}
            rank={entry.rank}
            score={
              <span className="shrink-0 text-[10px]">
                <span className="text-green">Lv. {bandLevel(entry.xp)}</span>
                <span className="ml-1.5 inline-block w-[5ch] text-right text-text-dim">
                  {entry.members}/{BAND.maxMembers}
                </span>
              </span>
            }
          >
            <BandTag tag={entry.tag} own={entry.mine === true} />
            <Name own={entry.mine === true}>{entry.name}</Name>
          </Row>
        ))
      )}
    </List>
  );
}

function score(board: Board, entry: LeaderboardEntry): string {
  if (board === "song_hunt") return `${entry.songHuntWins ?? 0} won`;
  if (board === "tower" || board === "tower_month") {
    return `Floor ${entry.towerFloor ?? 0}`;
  }
  // A server from before xp was sent: fall back to time listened.
  if (entry.xp == null) return formatMinutes(entry.totalMinutes);
  const lv = `Lv. ${entry.level}`;
  // This month's board sends the month's EXP, not the total.
  if (board === "xp_month") return `${lv} (+${entry.xp.toLocaleString()} exp)`;
  return `${lv} (${levelPercent(entry.level, entry.xp)}% exp)`;
}

/** How far into its current level a total of `xp` is, floored. */
function levelPercent(level: number, xp: number): number {
  const into = xp - totalXpForLevel(level);
  const pct = Math.floor((into / xpForLevel(level + 1)) * 100);
  return Math.min(99, Math.max(0, pct));
}

function formatMinutes(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}
