import { useState } from "react";
import { skipTutorial, type TutorialStep } from "../lib/tutorial";
import { cn } from "../lib/utils";
import { PromptOverlay } from "./PromptOverlay";
import { tabButton } from "./TabBar";

/** The steps counted along the bar, in order. */
const STEPS: readonly TutorialStep[] = [
  "play",
  "listen",
  "attune",
  "loot",
  "bag",
];
/** From here on the World is open. */
const WORLD_FROM = STEPS.indexOf("attune");

/**
 * The nav while the tutorial's on (lib/tutorial), in the TabBar's place:
 * the way to the World once the resonance is full (and back from it), the
 * bag once there's something in it to see, how far along the tutorial is,
 * and the way out of it. No Events, no Menu.
 */
export function TutorialBar({
  step,
  base,
  onGo,
  bagOpen,
  onBag,
}: {
  step: TutorialStep;
  /** The screen you're on: the button offers the other. */
  base: "home" | "events";
  onGo: (to: "home" | "events") => void;
  bagOpen: boolean;
  /** Opens the bag, or closes it. */
  onBag: () => void;
}) {
  const [asking, setAsking] = useState(false);
  // The guide's hello is the first step's.
  const at = STEPS.indexOf(step === "intro" ? "play" : step);
  const onHome = base === "home";
  /** The Crystal is what the tutorial's pointing at, from Home. */
  const toCrystal = step === "attune" && onHome;
  return (
    <div className="flex items-center gap-1.5">
      {at >= WORLD_FROM && (
        <button
          type="button"
          onClick={() => onGo(onHome ? "events" : "home")}
          title={
            onHome
              ? "Go to the World: the Crystal is there. Shortcut [t]"
              : "Go Home — your herzie. Shortcut [h]"
          }
          className={cn(
            tabButton(toCrystal),
            "tutorial-arrive",
            toCrystal && "tutorial-glow",
          )}
        >
          {onHome ? "World" : "Home"}
        </button>
      )}
      {step === "bag" && (
        <button
          type="button"
          onClick={onBag}
          title="Your bag: what you've picked up. Shortcut [b]"
          className={cn(
            // Lit until it's been opened: it's what the tutorial points at.
            tabButton(!bagOpen),
            "tutorial-arrive",
            !bagOpen && "tutorial-glow",
          )}
        >
          Bag
        </button>
      )}
      <div className="ml-auto flex items-center gap-2">
        <div
          role="img"
          aria-label={`Step ${at + 1} of ${STEPS.length}`}
          className="flex gap-[3px]"
        >
          {STEPS.map((s, i) => (
            <span
              key={s}
              className={cn(
                "size-[5px] transition-colors duration-300",
                i <= at ? "bg-cyan" : "bg-white/25",
              )}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => setAsking(true)}
          className="flex h-5 cursor-pointer items-center border-none bg-transparent p-0 text-[10px] text-white/55 [text-shadow:0_1px_2px_#000] hover:text-white"
        >
          Skip tutorial
        </button>
      </div>
      {asking && (
        <PromptOverlay
          title="Skip the tutorial?"
          titleId="skip-tutorial-title"
          onEscape={() => setAsking(false)}
          actions={[
            {
              label: "Keep going",
              colour: "text-text-dim",
              onClick: () => setAsking(false),
            },
            {
              label: "Skip",
              colour: "text-purple",
              onClick: () => {
                setAsking(false);
                skipTutorial();
              },
            },
          ]}
        >
          {at > WORLD_FROM
            ? "It's nearly done: your loot, then a look in your bag."
            : "It takes a couple of minutes and ends with a gift at the Crystal."}{" "}
          Skip it and everything opens up right away.
        </PromptOverlay>
      )}
    </div>
  );
}
