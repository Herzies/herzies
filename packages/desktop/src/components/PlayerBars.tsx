import { useEffect } from "react";
import { useTutorial } from "../lib/tutorial";
import { cn } from "../lib/utils";
import { CrystalBar, ExpBar, HpBar } from "./SquareBar";
import { useCrystal } from "./town/crystalState";
import { useMyDuelHp } from "./town/duel/store";
import { refreshVitals, useLiveHp } from "./town/vitals";
import { useMyWildsHp } from "./town/wilds/store";

/** Publishes the Town's player card's bottom edge (from the window's top)
 * as `--player-card-bottom`: the Town's big window hangs its windows under
 * it (OverlayWindow). */
const cardObserver = new ResizeObserver(([entry]) => {
  document.documentElement.style.setProperty(
    "--player-card-bottom",
    `${(entry.target as HTMLElement).getBoundingClientRect().bottom}px`,
  );
});
export function observePlayerCard(el: HTMLElement | null) {
  cardObserver.disconnect();
  if (el) cardObserver.observe(el);
}

/** The card they sit in with the name and level, top left on Home and in
 * the Town: frosted, rounded, the same width for everyone. Its tint
 * matches the chat card's where it is: PLAYER_CARD_HOME / PLAYER_CARD_TOWN. The card
 * is the backing, so nothing in it needs a text shadow (the bars' labels
 * carry one for the open world). */
export const PLAYER_CARD =
  "rounded-xl border border-white/12 px-2 pt-1 pb-2 backdrop-blur-md [&_*]:[text-shadow:none]";
/** The card's width, and the now-playing box's under it. One width for
 * everyone: what the longest name (20 characters at 13px in the 0.6em-wide
 * mono, 156px) needs, plus px-2 and the border. The level and class line
 * ("Lv. 999 · Record Slinger") is narrower. */
export const PLAYER_CARD_WIDTH = "w-[174px]";
/** In the big window: room for the track's genre tags. */
export const PLAYER_CARD_WIDTH_BIG = "w-[240px]";
export const PLAYER_CARD_HOME = "bg-white/[0.03]";
export const PLAYER_CARD_TOWN = "bg-black/45";

/**
 * The herzie's health and experience, under its name on Home and in the
 * Town alike. (The modifiers star is on the now-playing box.) In a duel the
 * health bar is the duel's, and in the Wilds their free-for-all's: your
 * stored health is untouched by either, and comes back when the ring has
 * gone (or you leave the Wilds).
 */
export function PlayerBars({
  herzie,
  level,
  progress,
  xp,
  className,
}: {
  /** Whose they are (its friend code). Another herzie's exp bar is shown
   * as it stands: it didn't gain the levels between the last one's and
   * its own, so the bar doesn't run up through them. */
  herzie?: string;
  level: number;
  /** 0..1 through the current level. */
  progress: number;
  /** Total XP, for the exp bar's tooltip. */
  xp?: number;
  className?: string;
}) {
  const live = useLiveHp();
  const wildsHp = useMyWildsHp();
  const duelHp = useMyDuelHp() ?? wildsHp;
  const crystal = useCrystal();
  const crystalOn = crystal?.enabled === true;
  const tutorial = useTutorial();
  // Health is fetched when the Town opens; on Home first, ask for it here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, if nothing's known yet
  useEffect(() => {
    if (!live) refreshVitals();
  }, []);

  return (
    <div className={cn("flex flex-col gap-[3px]", className)}>
      {duelHp ? (
        <HpBar hp={duelHp.hp} maxHp={duelHp.maxHp} className="min-w-0" />
      ) : live ? (
        <HpBar
          hp={live.down ? 0 : live.hp}
          maxHp={live.maxHp}
          className="min-w-0"
        />
      ) : null}
      <ExpBar
        key={herzie}
        progress={progress}
        level={level}
        xp={xp}
        waiting={crystalOn ? crystal.xp : 0}
        className="min-w-0"
      />
      {crystalOn && (
        <CrystalBar
          fill={crystal.fill}
          capacity={crystal.capacity}
          staged={tutorial.fill ?? undefined}
          glow={tutorial.step === "listen"}
          className="min-w-0"
        />
      )}
    </div>
  );
}
