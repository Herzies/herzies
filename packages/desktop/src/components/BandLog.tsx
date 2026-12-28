import type { BandLogEntry } from "@herzies/shared";
import { useState } from "react";
import { usePoll } from "../hooks/usePoll";
import { bandAgo, bandLogLine } from "../lib/band";
import { herzies, useWindowFocused } from "../tauri-bridge";
import { List } from "./List";

const POLL_MS = 15_000;

const NOTE = "pt-5 text-center text-ui text-text-dim";

/** What happened in the band, newest first: the band window's Log tab,
 * and, with `warehouse`, the warehouse's, which shows only what went in
 * and out. */
export function BandLog({
  active,
  changes,
  warehouse = false,
}: {
  /** False while its window is shut: no polling from behind the screen. */
  active: boolean;
  /** Bumped when something was done here: the log is fetched again. */
  changes: number;
  warehouse?: boolean;
}) {
  const [entries, setEntries] = useState<BandLogEntry[] | null>(null);
  const focused = useWindowFocused();
  usePoll(
    (alive) => {
      herzies
        .bandLog(warehouse)
        .then((log) => {
          if (alive()) setEntries(log);
        })
        .catch(() => {});
    },
    { enabled: active, focused, everyMs: POLL_MS, key: String(changes) },
  );
  const now = Date.now();
  return (
    <List className="min-h-0 flex-1">
      {entries === null ? (
        <div className={NOTE}>Loading…</div>
      ) : entries.length === 0 ? (
        <div className={NOTE}>
          {warehouse ? "Nothing has gone in or out yet." : "Nothing yet."}
        </div>
      ) : (
        entries.map((entry) => (
          <div
            key={entry.id}
            className="flex items-baseline gap-2 border-b border-white/15 py-1 last:border-b-0"
          >
            <span className="w-[64px] shrink-0 text-[10px] whitespace-nowrap text-text-dim">
              {bandAgo(entry.at, now)}
            </span>
            <span className="min-w-0 text-ui text-text">
              {bandLogLine(entry)}
            </span>
          </div>
        ))
      )}
    </List>
  );
}
