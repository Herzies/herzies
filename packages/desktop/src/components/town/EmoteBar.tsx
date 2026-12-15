import { getEmote } from "@herzies/shared";
import { cn } from "../../lib/utils";
import { Tooltip } from "../Tooltip";
import { useCombat } from "./combat/state";
import { playEmote, useOwnedEmotes } from "./emotes";

/** An emote's box: a hotbar slot's size, so the bar doesn't move. */
const BOX =
  "relative flex size-9 items-end justify-center rounded border border-white/20 bg-black/55 p-0 pb-1";

/**
 * The Alt bar: while Alt is held it takes the hotbar's slots' place
 * (Hotbar.tsx), a box for each. The emotes you own fill them from the left
 * in catalog order, on Alt+1, Alt+2… (input.ts); a click plays one too. With
 * none it says where to get them, and while aiming (combat mode, where
 * emotes don't play) it says that instead.
 */
export function EmoteBar({
  slots,
}: {
  /** How many slots the hotbar has: as many boxes. */
  slots: number;
}) {
  const owned = useOwnedEmotes();
  const aiming = useCombat();
  const note = aiming
    ? "Can't emote while aiming"
    : owned.length === 0
      ? "No emotes yet. Find them in Premium."
      : null;
  return (
    <>
      {Array.from({ length: slots }, (_, i) => {
        const id = note ? undefined : owned[i];
        if (!id)
          return (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: a slot is its place on the bar
              key={i}
              // Under a note the boxes only hold the bar's place.
              className={cn(BOX, note ? "invisible" : "opacity-45")}
            />
          );
        const emote = getEmote(id);
        const key = String(i + 1);
        return (
          <Tooltip key={id} label={`${emote?.name ?? id} (Alt+${key})`}>
            <button
              type="button"
              aria-label={`Alt+${key}: ${emote?.name ?? id}`}
              // Keep the focus where it was: a focused button would take
              // the next Space as a click.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => playEmote(id)}
              className={cn(BOX, "pointer-events-auto cursor-pointer")}
            >
              <span className="absolute top-0 left-0.5 text-[9px] leading-none text-white/70">
                {key}
              </span>
              <span className="text-[10px] leading-none text-white">
                {emote?.name ?? id}
              </span>
            </button>
          </Tooltip>
        );
      })}
      {note ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="whitespace-nowrap rounded border border-white/20 bg-black/55 px-2 py-1 text-[11px] text-white/80">
            {note}
          </div>
        </div>
      ) : null}
    </>
  );
}
