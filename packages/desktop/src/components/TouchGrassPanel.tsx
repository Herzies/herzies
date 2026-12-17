import {
  DEFAULT_Y_ANGLE,
  type Ground,
  SpeechBubble,
  TOUCH_GRASS_EQUIPPED,
  TOUCH_GRASS_SEED,
  TOUCH_GRASS_STAGE,
  touchGrassLine,
  touchGrassName,
  touchGrassPrompt,
  useChatter,
} from "@herzies/shared";
import { HerzieView } from "@herzies/shared/gl";
import { useEffect, useMemo, useState } from "react";
import { useHerzieStage } from "../lib/overlayStage";
import { dayOfYear, groundOn } from "./town/Seasons";

const HOUR_MS = 3_600_000;

/** What's underfoot in Town today, looked at again every hour: the app is
 * left running for days, through the first snow and the thaw. */
export function useGround(): Ground {
  const [ground, setGround] = useState(() => groundOn(dayOfYear()));
  useEffect(() => {
    const t = setInterval(() => setGround(groundOn(dayOfYear())), HOUR_MS);
    return () => clearInterval(t);
  }, []);
  return ground;
}

/**
 * Grass (Snow, in winter), on its lawn: it only ever says the one thing.
 */
export function TouchGrassPanel({
  ground,
  paused,
}: {
  ground: Ground;
  paused: boolean;
}) {
  const lines = useMemo(() => [touchGrassLine(ground)], [ground]);
  const { line, typed, advance } = useChatter(lines, !paused);
  const { stage: onStage } = useHerzieStage();
  const name = touchGrassName(ground);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="text-center text-[16px] font-bold text-[#d9d4cc]">
        {name}
      </div>
      {/* Staged as the others are: square on, its line at its feet. */}
      <div className="relative flex h-[190px] shrink-0 flex-col">
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
          <HerzieView
            onStage={onStage}
            bleed
            userId={TOUCH_GRASS_SEED}
            stage={TOUCH_GRASS_STAGE}
            zoom={0.8}
            size={5}
            cols={64}
            equipped={TOUCH_GRASS_EQUIPPED[ground]}
            animate={false}
            defaultAngle={-DEFAULT_Y_ANGLE}
            draggable={false}
            paused={paused}
            ariaLabel={name}
          />
        </div>
        <button
          type="button"
          aria-label={touchGrassPrompt(ground)}
          onClick={advance}
          className="absolute inset-0 z-[2] cursor-pointer border-none bg-transparent p-0"
        />
        <SpeechBubble line={line} typed={typed} />
      </div>
    </div>
  );
}
