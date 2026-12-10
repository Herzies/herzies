"use client";

import {
  CLASS_DEFS,
  CLASS_IDS,
  CLASS_ROLE_LABELS,
  type Equipped,
  type EquippedSlot,
  getItem,
  type HerzieClass,
  ITEM_SETS,
  ITEMS,
} from "@herzies/shared";
import { HerzieView, type IslandLayout } from "@herzies/shared/gl";
import Link from "next/link";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useWide } from "@/components/landing/useWide";
import { cn } from "@/lib/utils";
import { CollectScene } from "./CollectScene";
import { GrowScene } from "./GrowScene";
import { HangOutScene } from "./HangOutScene";
import {
  aboutIsland,
  herzieBody,
  ISLAND_COLS,
  ISLAND_DISTANCE,
  ISLAND_GROUND,
  ISLAND_TILT,
  ISLAND_ZOOM,
  ISLANDS,
  islandBox,
  MASCOT_COLOR,
} from "./island";
import { useSceneStage } from "./sceneStage";

/** The herzie every section draws, so it's the same one grown up. */
const SEED = "about-herzie";
/** Its body, in the mascot's violet. */
const BODY = herzieBody(SEED);
/** The friend who drops by in Hang out. */
const FRIEND_SEED = "about-friend";

/** The herzie trying things on is a stage 3: old enough for anything. */
const WARDROBE_STAGE = 3;

/** One step of a loop: what it puts on, slot by slot (none: it takes the
 * loop's slots off). */
type Step = Partial<Record<EquippedSlot, string>>;
/** One kind of thing it tries on (hats, skins, cloaks, instruments, …):
 * the slots it fills, and every one of them in turn, in the catalog's
 * order, then none. */
type Loop = { slots: EquippedSlot[]; steps: Step[] };

/** Everything a stage 3 herzie can wear in `slot`, in the catalog's order. */
function wearable(slot: EquippedSlot) {
  return ITEMS.filter(
    (item) =>
      item.equipable &&
      item.equipSlot === slot &&
      (item.minStage ?? 0) <= WARDROBE_STAGE,
  );
}

/** The instruments, one step each: what goes in the main hand, and with
 * the Percussionist's sticks the cymbal that goes with them (the off-hand
 * piece of their class and rarity) in the other. */
function instrumentSteps(): Step[] {
  const offs = wearable("off_hand");
  return wearable("main_hand").map((main) => {
    const off = offs.find(
      (o) => o.requiredClass === main.requiredClass && o.rarity === main.rarity,
    );
    return off
      ? { main_hand: main.id, off_hand: off.id }
      : { main_hand: main.id };
  });
}

/** Everything it tries on, kind by kind: no ground props, scenery or
 * spirits. */
const LOOPS: Loop[] = [
  ...(["head", "face", "body", "back", "feet", "color"] as const).map(
    (slot): Loop => ({
      slots: [slot],
      steps: [...wearable(slot).map((item): Step => ({ [slot]: item.id })), {}],
    }),
  ),
  { slots: ["main_hand", "off_hand"], steps: [...instrumentSteps(), {}] },
];
/** Which loop steps on next: one at random, the longer ones more often, so
 * each comes all the way round in about the same time. */
const LOOP_PICKS = LOOPS.flatMap((loop, i) => loop.steps.map(() => i));

/** What it has on, and where each loop is. */
type Outfit = { at: number[]; equipped: Equipped };

/** `equipped` with `loop`'s slots changed to `step`. One herzie, one class:
 * putting on a class's gear takes off any other class's (that slot stays
 * bare till its loop comes round again). */
function wear(equipped: Equipped, loop: Loop, step: Step): Equipped {
  const next: Equipped = { ...equipped };
  for (const slot of loop.slots) delete next[slot];
  Object.assign(next, step);
  const cls = Object.values(step)
    .map((id) => id && getItem(id)?.requiredClass)
    .find(Boolean);
  if (!cls) return next;
  for (const [slot, id] of Object.entries(next)) {
    const required = typeof id === "string" && getItem(id)?.requiredClass;
    if (required && required !== cls) delete next[slot as EquippedSlot];
  }
  return next;
}

/** What it starts in: the first of every kind (as far as one class goes). */
const FIRST: Outfit = LOOPS.reduce<Outfit>(
  (outfit, loop) => ({
    at: [...outfit.at, 0],
    equipped: wear(outfit.equipped, loop, loop.steps[0]),
  }),
  { at: [], equipped: {} },
);

/** The next outfit: one loop, at random, on to its next step. Each kind
 * comes round in its own order; what's worn together is anyone's guess. */
function tryOn({ at, equipped }: Outfit): Outfit {
  const i = pick(LOOP_PICKS);
  const loop = LOOPS[i];
  const step = (at[i] + 1) % loop.steps.length;
  return {
    at: at.map((s, k) => (k === i ? step : s)),
    equipped: wear(equipped, loop, loop.steps[step]),
  };
}
/** How often one loop steps on (ms). */
const SWAP_MS = 200;
/** How fast it turns (radians a second). */
const SPIN = 1.2;
/** A herzie on its own little island (see aboutIsland), in the mascot's
 * violet unless given its own `body`. */
function IslandHerzie({
  size,
  label,
  island,
  body = BODY,
  ...props
}: Omit<
  React.ComponentProps<typeof HerzieView>,
  | "userId"
  | "cols"
  | "zoom"
  | "groundInset"
  | "scenery"
  | "distance"
  | "tilt"
  | "onStage"
> & { size: number; label: string; island: IslandLayout }) {
  const scenery = useMemo(() => aboutIsland(island), [island]);
  const [stage, host] = useSceneStage();
  const { height } = islandBox(size);
  return (
    // The scene's own canvas fills this box (see useSceneStage).
    <div ref={host} className="relative">
      <HerzieView
        userId={SEED}
        body={body}
        size={size}
        cols={ISLAND_COLS}
        zoom={ISLAND_ZOOM}
        distance={ISLAND_DISTANCE}
        tilt={ISLAND_TILT}
        groundInset={height * ISLAND_GROUND}
        scenery={scenery}
        ariaLabel={label}
        onStage={stage}
        {...props}
      />
    </div>
  );
}

/** The herzies' cell size (px; HerzieView's `size`) on phones and on wide
 * screens, and the box each island is drawn in at it. */
const PHONE_SIZE = 3.9;
const WIDE_SIZE = 5.4;
const SLOT_SIZE = {
  "--w": `${islandBox(PHONE_SIZE).width}px`,
  "--h": `${islandBox(PHONE_SIZE).height}px`,
  "--w-md": `${islandBox(WIDE_SIZE).width}px`,
  "--h-md": `${islandBox(WIDE_SIZE).height}px`,
} as CSSProperties;

/**
 * The box an island is drawn in, sized by CSS for phones and wide screens
 * alike, so it holds its place from the server's HTML on. What's drawn in
 * it comes once the screen's width is known (after the first render) and
 * is that size from the start: nothing on the page moves when it does.
 */
function IslandSlot({
  wide,
  children,
}: {
  wide: boolean | null;
  children: (size: number) => ReactNode;
}) {
  return (
    <div
      className="h-(--h) w-(--w) shrink-0 md:h-(--h-md) md:w-(--w-md)"
      style={SLOT_SIZE}
    >
      {wide !== null && children(wide ? WIDE_SIZE : PHONE_SIZE)}
    </div>
  );
}

function pick<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

/** Whether the element is on screen, for pausing the herzies that aren't. */
function useOnScreen(ref: RefObject<HTMLElement | null>) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) =>
      setOn(entry.isIntersecting),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return on;
}

/** One section: an eyebrow and a line of copy, with its media beside it on
 * wide screens (on the `flip` side) and under it on phones. */
function Section({
  eyebrow,
  text,
  flip = false,
  media,
}: {
  eyebrow: string;
  text: React.ReactNode;
  flip?: boolean;
  media?: (active: boolean) => React.ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const active = useOnScreen(ref);
  return (
    <section
      ref={ref}
      className={cn(
        "grid items-center gap-6",
        media && "md:grid-cols-2 md:gap-12",
      )}
    >
      <div
        className={cn(
          "text-center",
          media && (flip ? "md:order-2 md:text-left" : "md:text-left"),
        )}
      >
        <p className="mb-2 text-sm uppercase tracking-widest text-text-dim">
          {eyebrow}
        </p>
        <p className="text-lg leading-snug text-text md:text-xl">{text}</p>
      </div>
      {media && <div className="flex justify-center">{media(active)}</div>}
    </section>
  );
}

/** How long each class is shown (ms). */
const CLASS_MS = 2200;
/** Each class's skin colour (CREATURE_PALETTE's), by role: the healer in
 * the mascot's violet, damage in red, the tank in blue. */
const CLASS_COLORS: Record<HerzieClass, string> = {
  bard: MASCOT_COLOR,
  record_slinger: "#FF6B6B",
  percussionist: "#74B9FF",
};
/** Each class dressed for it, in its colour: its instrument in hand (and
 * the Percussionist's cymbal in the other), and its class set (the set
 * whose every piece is locked to the class, see ITEM_SETS) worn in full,
 * so its sparkles show. */
const CLASS_GEAR = CLASS_IDS.map((id) => {
  const [main, off] = CLASS_DEFS[id].equipment;
  const equipped: Equipped = { main_hand: main };
  if (off) equipped.off_hand = off;
  const set = ITEM_SETS.find((s) =>
    s.itemIds.every((item) => getItem(item)?.requiredClass === id),
  );
  for (const item of set?.itemIds ?? []) {
    const slot = getItem(item)?.equipSlot;
    if (slot && slot !== "ground" && slot !== "modifier") equipped[slot] = item;
  }
  return {
    def: CLASS_DEFS[id],
    equipped,
    body: herzieBody(SEED, CLASS_COLORS[id]),
  };
});

/** The stage 3 herzie as each class in turn, in its class set with its
 * class's gear in hand, the class named underneath. */
function Classes({ active, wide }: { active: boolean; wide: boolean | null }) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(
      () => setIndex((i) => (i + 1) % CLASS_GEAR.length),
      CLASS_MS,
    );
    return () => clearInterval(id);
  }, [active]);
  const { def, equipped, body } = CLASS_GEAR[index];
  return (
    <div className="flex flex-col items-center gap-2">
      <IslandSlot wide={wide}>
        {(size) => (
          <IslandHerzie
            island={ISLANDS.classes}
            stage={3}
            size={size}
            equipped={equipped}
            body={body}
            armed
            defaultAngle={-0.8}
            paused={!active}
            label={`A stage 3 herzie as a ${def.name}, in its class set`}
          />
        )}
      </IslandSlot>
      <p className="text-sm text-text">
        {def.name}{" "}
        <span className="text-text-dim">· {CLASS_ROLE_LABELS[def.role]}</span>
      </p>
    </div>
  );
}

/** The stage 3 herzie turning round, trying on everything there is, one
 * thing at a time. */
function Wardrobe({ active, size }: { active: boolean; size: number }) {
  const [outfit, setOutfit] = useState(FIRST);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setOutfit(tryOn), SWAP_MS);
    return () => clearInterval(id);
  }, [active]);
  return (
    <IslandHerzie
      island={ISLANDS.wardrobe}
      stage={WARDROBE_STAGE}
      size={size}
      equipped={outfit.equipped}
      spin={SPIN}
      draggable={false}
      paused={!active}
      label="A stage 3 herzie turning round, trying on items"
    />
  );
}

export function AboutSections() {
  const wide = useWide();
  return (
    <div className="flex flex-col gap-24 md:gap-32">
      <Section
        eyebrow="Listen and grow"
        text="Listen to music on your favourite player or streaming service to grow your herzie"
        media={(active) => (
          <IslandSlot wide={wide}>
            {(size) => <GrowScene seed={SEED} size={size} active={active} />}
          </IslandSlot>
        )}
      />
      <Section
        eyebrow="Collect"
        flip
        text="Items drop while you listen to music. Collect them, use them, or trade them with other herzies"
        media={(active) => (
          <IslandSlot wide={wide}>
            {(size) => <CollectScene seed={SEED} size={size} active={active} />}
          </IslandSlot>
        )}
      />
      <Section
        eyebrow="Customize"
        text="Make your herzie unique. Items give different stats and effects"
        media={(active) => (
          <IslandSlot wide={wide}>
            {(size) => <Wardrobe active={active} size={size} />}
          </IslandSlot>
        )}
      />
      <Section
        eyebrow="Pick a class"
        flip
        text="Heal your friends as a Bard, deal damage as a Record Slinger, or take the hits as a Percussionist. Each class plays its own instrument and has its own skills."
        media={(active) => <Classes active={active} wide={wide} />}
      />
      <Section
        eyebrow="Join events"
        text={
          <>
            Join boss raids and song hunts to receive rewards and compete
            against other herzies. See how you're doing in the{" "}
            <Link href="/leaderboard" className="text-yellow">
              leaderboard
            </Link>
            .
          </>
        }
      />
      <Section
        eyebrow="Hang out"
        text="Relax, listen to music, and chat with others"
        media={(active) => (
          <IslandSlot wide={wide}>
            {(size) => (
              <HangOutScene
                listenerSeed={SEED}
                visitorSeed={FRIEND_SEED}
                size={size}
                active={active}
              />
            )}
          </IslandSlot>
        )}
      />
    </div>
  );
}
