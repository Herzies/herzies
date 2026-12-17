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

const SLOT = "flex h-[88px] items-center gap-3 rounded-lg border px-3 text-ui";

/** The portraits' box, in px, and their scale: one for every herzie, so the
 * younger ones are as much smaller than a grown one as they are in the
 * game, and what a herzie wears doesn't shrink it. The box is as tall as
 * the tallest there is: a stage 3 herzie (about 38 of the renderer's units)
 * under the tallest headwear (a halo, about 10 more). */
const PORTRAIT_HEIGHT = 72;
const PORTRAIT_UNIT = PORTRAIT_HEIGHT / 48;
/** Room for the widest: a herzie with its arms out, about 27 units. */
const PORTRAIT_WIDTH = 44;

/** One of the account's herzies: who it is, and the way to select it. */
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
      <div
        className="flex shrink-0 items-end justify-center"
        style={{ width: PORTRAIT_WIDTH, height: PORTRAIT_HEIGHT }}
      >
        <HerziePortrait
          seed={herzie.friendCode}
          stage={herzie.stage}
          equipped={equipped}
          unit={PORTRAIT_UNIT}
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
 * The account's herzies, up to three: the selected one (the one being
 * played), the others to select instead, a free slot to hatch another into,
 * and the slots still to open with what opens them.
 *
 * Selecting another herzie is asked of the server (it's the same on every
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
  /** The selected herzie: the list is fetched again when it changes. */
  herzieId: string | null;
  /** Why no other herzie can be selected or hatched from here; null: it
   * can. */
  blocked: string | null;
  /** Hatch another herzie into a free slot. */
  onHatch: () => void;
}) {
  const [list, setList] = useState<HerzieList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selecting, setSelecting] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: fetched again for a newly selected herzie, whose id isn't read here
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

  async function select(id: string) {
    setSelecting(id);
    setError(null);
    try {
      await herzies.switchHerzie(id);
    } catch (e) {
      setError(typeof e === "string" ? e : "Couldn't select it. Try again.");
    } finally {
      setSelecting(null);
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
  const busy = selecting !== null;
  const empty = Array.from(
    { length: MAX_HERZIES - list.herzies.length },
    (_, i) => list.herzies.length + i,
  );

  return (
    <div className="flex flex-col gap-2">
      {list.herzies.map((herzie) => (
        <HerzieSlot key={herzie.id} herzie={herzie}>
          {herzie.active ? (
            <span className="text-[10px] font-bold text-cyan">Selected</span>
          ) : (
            <button
              type="button"
              className="btn px-3 text-green disabled:text-text-dim disabled:opacity-60"
              disabled={busy || blocked !== null}
              onClick={() => select(herzie.id)}
            >
              {selecting === herzie.id ? "Selecting..." : "Select"}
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
        Only the selected herzie listens along and earns. The others wait for
        you, and keep their streak.
      </div>
    </div>
  );
}
