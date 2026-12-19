import {
  CLASS_DEFS,
  type HerzieList,
  type HerzieSummary,
  isHerzieClass,
  MAX_HERZIES,
  normalizeEquipped,
  RESTORE_DAYS,
  SECOND_SLOT_LEVEL,
  THIRD_SLOT_LEVELS,
} from "@herzies/shared";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { cn } from "../lib/utils";
import { herzies } from "../tauri-bridge";
import { HerziePortrait } from "./icons/CreaturePortrait";
import { TypeToConfirmOverlay } from "./TypeToConfirmOverlay";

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
        className="flex shrink-0 items-center justify-center"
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

/** How long a deleted herzie has left, in words. */
function goneIn(purgeAt: string, now: number): string {
  const days = Math.ceil((new Date(purgeAt).getTime() - now) / 86400_000);
  return days > 1
    ? `Gone for good in ${days} days`
    : "Gone for good within a day";
}

/**
 * The account's herzies, up to three: the selected one (the one being
 * played), the others to select instead or delete, a free slot to hatch
 * another into, the slots still to open with what opens them, and the
 * deleted herzies that can still be restored.
 *
 * Selecting another herzie is asked of the server (it's the same on every
 * device) once the one that's there has gone into its hole (`onSwap`); the
 * app's state brings the other one, and the hole lets it out. Deleting and
 * restoring leave the selected herzie as it is, so they work from
 * anywhere.
 */
export function SelectHerzieView({
  active,
  herzieId,
  blocked,
  swapping,
  onSwap,
  onHatch,
}: {
  /** The window is shown: the list is fetched again each time. */
  active: boolean;
  /** The selected herzie: the list is fetched again when it changes. */
  herzieId: string | null;
  /** Why no other herzie can be selected or hatched from here; null: it
   * can. */
  blocked: string | null;
  /** A swap's under way at Home: no other until its hole has closed. */
  swapping: boolean;
  /** Swap the herzie at Home for another: `ask` asks the server for it,
   * once the one that's there is out of sight. Rejects as `ask` does. */
  onSwap: (ask: () => Promise<void>) => Promise<void>;
  /** Hatch another herzie into a free slot. */
  onHatch: () => void;
}) {
  const [list, setList] = useState<HerzieList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selecting, setSelecting] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<HerzieSummary | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: fetched again for a newly selected herzie, whose id isn't read here
  useEffect(() => {
    // Shut, what went wrong last time is forgotten. Not on opening: a swap
    // that failed opens it again to say so.
    if (!active) {
      setError(null);
      return;
    }
    let live = true;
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
      await onSwap(() => herzies.switchHerzie(id));
    } catch (e) {
      setError(typeof e === "string" ? e : "Couldn't select it. Try again.");
    } finally {
      setSelecting(null);
    }
  }

  async function restore(id: string) {
    setRestoring(id);
    setError(null);
    try {
      setList(await herzies.restoreHerzie(id));
    } catch (e) {
      setError(typeof e === "string" ? e : "Couldn't restore it. Try again.");
    } finally {
      setRestoring(null);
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
  const busy = selecting !== null || restoring !== null || swapping;
  const slotFree = list.herzies.length < list.slots;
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
            <div className="flex flex-col items-end gap-1.5">
              <button
                type="button"
                className="btn px-3 text-green disabled:text-text-dim disabled:opacity-60"
                disabled={busy || blocked !== null}
                onClick={() => select(herzie.id)}
              >
                {selecting === herzie.id ? "Selecting..." : "Select"}
              </button>
              <button
                type="button"
                className="text-[10px] text-text-dim underline hover:text-red disabled:opacity-60"
                disabled={busy}
                onClick={() => setDeleting(herzie)}
              >
                Delete
              </button>
            </div>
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

      {list.deleted.length > 0 && (
        <div className="mt-1 flex flex-col gap-1.5">
          <div className="text-[10px] text-text-dim">
            Deleted{!slotFree && ": restoring one needs a free slot"}
          </div>
          {list.deleted.map((herzie) => (
            <div
              key={herzie.id}
              className="flex items-center gap-3 rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-ui"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-text-dim">{herzie.name}</div>
                <div className="truncate text-[10px] text-text-dim">
                  {goneIn(herzie.purgeAt, Date.now())}
                </div>
              </div>
              <button
                type="button"
                className="btn px-3 disabled:text-text-dim disabled:opacity-60"
                disabled={busy || !slotFree}
                onClick={() => restore(herzie.id)}
              >
                {restoring === herzie.id ? "Restoring..." : "Restore"}
              </button>
            </div>
          ))}
        </div>
      )}

      {deleting && (
        <TypeToConfirmOverlay
          title={`Delete ${deleting.name}?`}
          titleId="delete-herzie-title"
          expected={deleting.name}
          ask="Type its name to delete it:"
          confirmLabel="Delete"
          busyLabel="Deleting..."
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            setList(await herzies.deleteHerzie(deleting.id, deleting.name));
            setDeleting(null);
          }}
        >
          <div>
            You can restore it from here for {RESTORE_DAYS} days. After that
            it's gone for good, with its items, friends and progress.
          </div>
          <div>
            What you bought for it in the store moves to your selected herzie
            then.
          </div>
        </TypeToConfirmOverlay>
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
