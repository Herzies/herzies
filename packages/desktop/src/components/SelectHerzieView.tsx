import {
  CLASS_DEFS,
  type HerzieList,
  type HerzieSummary,
  isHerzieClass,
  MAX_HERZIES,
  normalizeEquipped,
  SECOND_SLOT_LEVEL,
  THIRD_SLOT_LEVELS,
} from "@herzies/shared";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { cn } from "../lib/utils";
import { herzies } from "../tauri-bridge";
import { HerziePortrait } from "./icons/CreaturePortrait";

const SLOT = "flex h-[72px] items-center gap-3 rounded-lg border px-3 text-ui";

/** One of the account's herzies: who it is, and the way to play it. */
function HerzieSlot({
  herzie,
  children,
}: {
  herzie: HerzieSummary;
  children: ReactNode;
}) {
  const equipped = useMemo(
    () => normalizeEquipped(herzie.equipped),
    [herzie.equipped],
  );
  const classLabel = isHerzieClass(herzie.class)
    ? CLASS_DEFS[herzie.class].name
    : null;
  return (
    <div
      className={cn(
        SLOT,
        herzie.active
          ? "border-cyan/40 bg-black/45"
          : "border-white/12 bg-black/30",
      )}
    >
      <div className="flex h-14 w-14 shrink-0 items-end justify-center">
        <HerziePortrait
          seed={herzie.friendCode}
          stage={herzie.stage}
          equipped={equipped}
          className="max-h-full max-w-full"
        />
      </div>
      <div className="min-w-0 flex-1">
        <div
          className={cn(
            "truncate font-bold",
            herzie.active ? "text-cyan" : "text-text",
          )}
        >
          {herzie.name}
        </div>
        <div className="truncate text-[10px] text-text-dim">
          Level {herzie.level}
          {classLabel && ` · ${classLabel}`}
        </div>
      </div>
      {children}
    </div>
  );
}

/**
 * The account's herzies, up to three: the one being played, the others to
 * play instead, a free slot to hatch another into, and the slots still to
 * open with what opens them.
 *
 * Playing another herzie is asked of the server (it's the same on every
 * device); the app's state brings it, and the app goes Home to it.
 */
export function SelectHerzieView({
  active,
  herzieId,
  blocked,
  onHatch,
}: {
  /** The window is shown: the list is fetched again each time. */
  active: boolean;
  /** The herzie being played: the list is fetched again when it changes. */
  herzieId: string | null;
  /** Why no other herzie can be played or hatched from here; null: it can. */
  blocked: string | null;
  /** Hatch another herzie into a free slot. */
  onHatch: () => void;
}) {
  const [list, setList] = useState<HerzieList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: fetched again for a new herzie being played, whose id isn't read here
  useEffect(() => {
    if (!active) return;
    let live = true;
    setError(null);
    herzies.listHerzies().then(
      (next) => {
        if (live) setList(next);
      },
      (e) => {
        if (live)
          setError(typeof e === "string" ? e : "Couldn't load your herzies.");
      },
    );
    return () => {
      live = false;
    };
  }, [active, herzieId]);

  async function play(id: string) {
    setSwitching(id);
    setError(null);
    try {
      await herzies.switchHerzie(id);
    } catch (e) {
      setError(typeof e === "string" ? e : "Couldn't switch. Try again.");
    } finally {
      setSwitching(null);
    }
  }

  if (!list) {
    return (
      <div className="py-6 text-center text-ui text-text-dim">
        {error ?? "Loading..."}
      </div>
    );
  }

  const levels = list.herzies.reduce((sum, h) => sum + h.level, 0);
  const busy = switching !== null;
  const empty = Array.from(
    { length: MAX_HERZIES - list.herzies.length },
    (_, i) => list.herzies.length + i,
  );

  return (
    <div className="flex flex-col gap-2">
      {list.herzies.map((herzie) => (
        <HerzieSlot key={herzie.id} herzie={herzie}>
          {herzie.active ? (
            <span className="text-[10px] font-bold text-cyan">Playing</span>
          ) : (
            <button
              type="button"
              className="btn px-3 text-green disabled:text-text-dim disabled:opacity-60"
              disabled={busy || blocked !== null}
              onClick={() => play(herzie.id)}
            >
              {switching === herzie.id ? "Switching..." : "Play"}
            </button>
          )}
        </HerzieSlot>
      ))}

      {empty.map((slot) =>
        slot < list.slots ? (
          <div
            key={slot}
            className={cn(SLOT, "border-dashed border-white/20 bg-black/20")}
          >
            <div className="flex-1 text-text-dim">Empty slot</div>
            <button
              type="button"
              className="btn px-3 text-green disabled:text-text-dim disabled:opacity-60"
              disabled={busy || blocked !== null}
              onClick={onHatch}
            >
              Hatch a herzie
            </button>
          </div>
        ) : (
          <div
            key={slot}
            className={cn(
              SLOT,
              "border-dashed border-white/10 bg-black/10 text-text-dim",
            )}
          >
            <div className="flex-1">
              <div>Locked</div>
              <div className="text-[10px]">
                {slot === 1
                  ? `Opens when a herzie reaches level ${SECOND_SLOT_LEVEL}`
                  : `Opens when your herzies' levels add up to ${THIRD_SLOT_LEVELS} (${levels}/${THIRD_SLOT_LEVELS})`}
              </div>
            </div>
          </div>
        ),
      )}

      {(error ?? blocked) && (
        <div
          className={cn("text-ui", error ? "text-red" : "text-yellow")}
          role={error ? "alert" : undefined}
        >
          {error ?? blocked}
        </div>
      )}

      <div className="text-[10px] text-text-dim">
        Only the herzie you're playing listens along and earns. The others wait
        for you, and keep their streak.
      </div>
    </div>
  );
}
