import {
  DEFAULT_Y_ANGLE,
  type HerzieClass,
  LIL_PRINCE_EQUIPPED,
  LIL_PRINCE_NAME,
  LIL_PRINCE_SEED,
  LIL_PRINCE_STAGE,
  lilPrinceLines,
  needsClassChoice,
  SpeechBubble,
  useChatter,
} from "@herzies/shared";
import { HerzieView } from "@herzies/shared/gl";
import { useEffect, useRef } from "react";
import { useHerzieStage } from "../lib/overlayStage";

/**
 * The Lil Prince, on the plaza: who a herzie goes to for its class. He
 * sends away one too small for it, offers the choice to one that's ready,
 * and after that just talks about the class it took.
 */
export function LilPrincePanel({
  herzie,
  onChooseClass,
  paused,
}: {
  /** Your herzie: what he says depends on it. */
  herzie: {
    name: string;
    level: number;
    stage: number;
    class?: HerzieClass | null;
  };
  /** Opens the class picker. */
  onChooseClass: () => void;
  paused: boolean;
}) {
  // He opens with where the herzie stands (the first of his lines), then
  // says whatever comes to him.
  const greeted = useRef(false);
  const { line, typed, advance } = useChatter(
    lilPrinceLines(herzie),
    !paused,
    (lines) => (greeted.current ? lines : lines.slice(0, 1)),
  );
  useEffect(() => {
    if (line) greeted.current = true;
  }, [line]);
  const { stage: onStage } = useHerzieStage();
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="text-center text-[16px] font-bold text-[#d9d4cc]">
        {LIL_PRINCE_NAME}
      </div>
      {/* Staged as the others are: square on, his line at his feet. */}
      <div className="relative flex h-[190px] shrink-0 flex-col">
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
          <HerzieView
            onStage={onStage}
            bleed
            userId={LIL_PRINCE_SEED}
            stage={LIL_PRINCE_STAGE}
            zoom={0.8}
            size={5}
            cols={64}
            equipped={LIL_PRINCE_EQUIPPED}
            // The lute and the stick in his hands, as he carries them.
            armed
            animate={false}
            defaultAngle={-DEFAULT_Y_ANGLE}
            draggable={false}
            paused={paused}
            ariaLabel={LIL_PRINCE_NAME}
          />
        </div>
        <button
          type="button"
          aria-label={`Talk to ${LIL_PRINCE_NAME}`}
          onClick={advance}
          className="absolute inset-0 z-[2] cursor-pointer border-none bg-transparent p-0"
        />
        <SpeechBubble line={line} typed={typed} />
      </div>
      {needsClassChoice(herzie) && (
        <button
          type="button"
          className="btn shrink-0 self-center text-yellow"
          onClick={onChooseClass}
        >
          Choose your class
        </button>
      )}
    </div>
  );
}
