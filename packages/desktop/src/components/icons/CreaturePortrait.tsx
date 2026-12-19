import {
  type Equipped,
  type FrameData,
  renderCreatureAtAngle,
} from "@herzies/shared";
import { useMemo } from "react";

// The old character-cell renderer's box: glyphs are 0.6 wide and
// 1.35 tall per unit of font size, so a portrait built from its cells has to
// keep that ratio or the creature comes out squashed.
const CELL_W = 0.6;
const CELL_H = 1.35;

/** A creature as crisp SVG: every filled cell of one frame of the renderer
 * becomes a rect in that cell's colour, cropped to the creature. */
export type Portrait = {
  viewBox: string;
  /** The creature's size, in font-size units of the renderer's cells. */
  width: number;
  height: number;
  rects: { x: number; y: number; w: number; fill: string }[];
};

/** The portrait of one rendered frame; null for an empty one. */
export function portraitOf(cells: FrameData["cells"]): Portrait | null {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  const rects: Portrait["rects"] = [];
  cells.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const fill = row[x].color;
      if (row[x].ch === " ") {
        x++;
        continue;
      }
      const start = x;
      while (x < row.length && row[x].ch !== " " && row[x].color === fill) {
        x++;
      }
      rects.push({ x: start, y, w: x - start, fill });
      x0 = Math.min(x0, start);
      x1 = Math.max(x1, x - 1);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  });
  if (rects.length === 0) return null;
  const width = (x1 - x0 + 1) * CELL_W;
  const height = (y1 - y0 + 1) * CELL_H;
  return {
    viewBox: `${x0 * CELL_W} ${y0 * CELL_H} ${width} ${height}`,
    width,
    height,
    rects,
  };
}

export function PortraitSvg({
  portrait,
  className,
  unit,
}: {
  portrait: Portrait;
  className?: string;
  /** Px per unit of the creature's size: given, it's drawn at its own
   * size, so a small creature is small beside a big one. Without it the
   * creature fills whatever box the class gives it. */
  unit?: number;
}) {
  return (
    <svg
      viewBox={portrait.viewBox}
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
      {...(unit && {
        width: portrait.width * unit,
        height: portrait.height * unit,
      })}
    >
      {portrait.rects.map((r) => (
        <rect
          key={`${r.x}-${r.y}`}
          x={r.x * CELL_W}
          y={r.y * CELL_H}
          // A hair of overlap so neighbouring runs never show a seam at
          // fractional pixel sizes.
          width={r.w * CELL_W + 0.02}
          height={CELL_H + 0.02}
          fill={r.fill}
        />
      ))}
    </svg>
  );
}

/** What stands or floats beside a herzie rather than being worn: left out
 * of its portrait, which is of the herzie. They'd widen it to one side, and
 * the renderer cuts them off at the edge of so narrow a frame. */
const BESIDE = ["spirit", "ground_left", "ground_right", "scenery"] as const;

/** A herzie face-on and at rest, tiny: its seed (its friend code), stage
 * and what it wears. Drawn at `unit` px per unit of its size, so herzies
 * side by side are as big as they are to each other. */
export function HerziePortrait({
  seed,
  stage,
  equipped,
  unit,
  className,
}: {
  seed: string;
  stage: number;
  equipped: Equipped;
  unit: number;
  className?: string;
}) {
  const portrait = useMemo(() => {
    const worn = { ...equipped };
    for (const slot of BESIDE) delete worn[slot];
    return portraitOf(
      renderCreatureAtAngle(seed, stage, 0, 0, false, worn, undefined, 64)
        .cells,
    );
  }, [seed, stage, equipped]);
  return portrait ? (
    <PortraitSvg portrait={portrait} className={className} unit={unit} />
  ) : null;
}
