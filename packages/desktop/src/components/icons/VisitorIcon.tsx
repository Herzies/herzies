import {
  BOSS_BODY_TYPE,
  type Equipped,
  GEORGE_EQUIPPED,
  GEORGE_SEED,
  generateCreatureParams,
  NANDOR_EQUIPPED,
  NANDOR_SEED,
  ORPHIEZ_EQUIPPED,
  PixelIcon,
  ICON_GRID_JSON as rawItemIconGrids,
  renderCreatureAtAngle,
  VISITORS,
} from "@herzies/shared";
import { useMemo } from "react";
import { cn } from "../../lib/utils";
import { type Portrait, PortraitSvg, portraitOf } from "./CreaturePortrait";

// Hand-tweaked portraits, painted in the item editor (the control panel's Items page,
// listed there under EXTRA_ICONS) and stored beside the item icons. A
// visitor with one shows it; one without (every boss, each with its own
// face) is drawn from their 3D look below. The seeded entries began as a
// 24x24 snapshot of exactly that drawing, so an untouched one looks the same.
// The Tower and the Wilds are places, not herzies: they only have the
// painted one.
const PAINTED: Record<string, { grid: string[]; palette: string[] }> = {
  song_hunt: rawItemIconGrids["visitor-orphiez"],
  merchant: rawItemIconGrids["visitor-george"],
  tower: rawItemIconGrids["visitor-tower"],
  wilds: rawItemIconGrids["visitor-wilds"],
};

// A portrait is one render of a fixed creature, so it's worked out once per
// look and shared by every row that shows it.
const portraitCache = new Map<string, Portrait | null>();

/** The visitor's actual 3D look, face-on and at rest, as crisp SVG
 * (CreaturePortrait). The same creature the visitor's own screen shows,
 * just tiny. */
function portraitFor(type: string, seed: string | undefined): Portrait | null {
  const key = `${type}:${seed ?? ""}`;
  const cached = portraitCache.get(key);
  if (cached !== undefined) return cached;

  let cells: { ch: string; color: string }[][] | null = null;
  const at = (
    userId: string,
    stage: number,
    equipped?: Equipped,
    params?: ReturnType<typeof generateCreatureParams>,
  ) => renderCreatureAtAngle(userId, stage, 0, 0, false, equipped, params, 64);
  if (type === "song_hunt") {
    cells = at(
      VISITORS.song_hunt.seed ?? "npc:orphiez",
      2,
      ORPHIEZ_EQUIPPED,
    ).cells;
  } else if (type === "merchant") {
    cells = at(GEORGE_SEED, 2, GEORGE_EQUIPPED).cells;
  } else if (type === "treat_trader") {
    cells = at(NANDOR_SEED, 2, NANDOR_EQUIPPED).cells;
  } else if (type === "boss_fight") {
    // Each boss looks different (seeded by its event, as in BossFightPanel),
    // so a live or scheduled boss shows its own face.
    const userId = `boss:${seed ?? "town"}`;
    cells = at(userId, 3, undefined, {
      ...generateCreatureParams(userId),
      bodyType: BOSS_BODY_TYPE,
    }).cells;
  }

  const portrait = cells ? portraitOf(cells) : null;
  portraitCache.set(key, portrait);
  return portrait;
}

/** A visitor's portrait for their Town row: in colour and idling while
 * they're in town, grey and still while they're away (the row itself
 * already dims an away visitor, so no extra fade here). Renders nothing for a
 * visitor type without a look. */
export function VisitorIcon({
  type,
  seed,
  inTown,
  className,
}: {
  type: string;
  /** Per-visit seed — only the boss uses it (its event id). */
  seed?: string;
  inTown: boolean;
  className?: string;
}) {
  const painted = PAINTED[type];
  const portrait = useMemo(
    () => (painted ? null : portraitFor(type, seed)),
    [painted, type, seed],
  );
  const motion = inTown ? "animate-visitor-bob" : "grayscale";
  if (painted) {
    return (
      <PixelIcon
        grid={painted.grid}
        palette={painted.palette}
        className={cn(motion, className)}
      />
    );
  }
  if (!portrait) return null;
  return <PortraitSvg portrait={portrait} className={cn(motion, className)} />;
}
