import {
  type Ground,
  SpeechBubble,
  touchGrassLine,
  touchGrassName,
  touchGrassPrompt,
  useChatter,
} from "@herzies/shared";
import { useEffect, useMemo, useState } from "react";
import { TouchGrassView } from "./TouchGrassView";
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
 * Grass (Snow, in winter), on its lawn: a clump of grass (a heap of snow),
 * and it only ever says the one thing.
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
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="text-center text-[16px] font-bold text-[#d9d4cc]">
        {touchGrassName(ground)}
      </div>
      {/* Staged as the others are: itself, its line at its feet. */}
      <div className="relative flex h-[190px] shrink-0 flex-col">
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
          <TouchGrassView
            ground={ground}
            paused={paused}
            talking={!!line && typed < line.length}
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
