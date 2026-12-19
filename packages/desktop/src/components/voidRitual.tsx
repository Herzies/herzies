import { getItem, ItemTypeIcon, RARITY_COLORS } from "@herzies/shared";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { tierOf } from "./town/combat/loot";
import { reducedMotion } from "./town/combat/state";
import {
  sfxVoidFeed,
  sfxVoidGive,
  sfxVoidRefuse,
  sfxVoidWork,
} from "./town/sfx";
import {
  VOID,
  voidFeed,
  voidGive,
  voidRefuse,
  voidRest,
} from "./town/vfx/theVoid";

/**
 * Putting something into the Void and getting something back, as it's
 * seen and heard: the one sequence behind every button in its window
 * (VoidPanel), whatever is being made.
 *
 *   press   what's offered leaves its row and spirals into the hole, which
 *           starts to work (its rim running the rarities, a hum climbing).
 *           The request goes off at the same moment.
 *   beat    it works for at least `beatMs`, however fast the server
 *           answers: the answer is held to the beat, so it never flickers
 *           past, and a slow answer only makes it work longer.
 *   settle  its rim eases onto the colour of what's coming.
 *   give    a flash, a kick and a pop: what was made comes out of the hole,
 *           is held up a moment with its name, then goes to where it's
 *           kept. The counts change now, not when the answer landed.
 *   rest    the buttons come back last: that's what paces doing it again.
 *
 * Refused (not enough, bag full, no connection): the hole shudders, what
 * was offered comes back out to where it was, and the reason is said.
 * Nothing was taken.
 *
 * About a second from press to gift: long enough to be an event, short
 * enough to do twenty times. Asked for less motion, nothing flies and the
 * beat is short; the flash and the sounds still say what happened.
 */
export const RITUAL = {
  beatMs: 700,
  /** The beat, asked for less motion. */
  stillBeatMs: 280,
  /** One thing's fall into the hole, and the gap between two leaving. */
  flightMs: 460,
  staggerMs: 45,
  /** How many are shown going in at most (a big stack reads as a handful). */
  maxSprites: 7,
  /** Coming back out, refused. */
  backMs: 280,
  /** What was made: out of the hole, held up, off to where it's kept. */
  giftMs: 1500,
  /** After the gift, before the buttons come back. */
  restMs: 320,
} as const;

/** How far round the hole something winds on its way in (radians). */
const WIND = 1.9;
/** Sprites are drawn at this size (px). */
const SPRITE = 28;

type Pt = { x: number; y: number };

/** Something offered, on its way in (or back out, refused). */
type Flight = {
  id: number;
  kind: "in" | "back";
  itemId: string;
  /** Where it leaves from (and comes back to), and the hole. */
  rim: Pt;
  maw: Pt;
  delay: number;
};

type Sprite =
  | Flight
  | {
      id: number;
      kind: "gift";
      itemId: string;
      maw: Pt;
      caption: string;
      /** Where it goes after being held up, if anywhere on screen. */
      to: Pt | null;
    };

/** What's put in: `count` of `itemId`. */
export type Offering = { itemId: string; count: number };

/** What comes back: the card, what's said under it as it's held up, and
 * (a selector) where on screen it's kept, to fly to after. */
export type Gift = { itemId: string; caption: string; target?: string };

const centreOf = (el: Element): Pt => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

/** Where in its `row` an offered item is shown (`data-void-item`), else
 * the row's middle. */
function originOf(row: HTMLElement | null, itemId: string, maw: Pt): Pt {
  const el =
    row?.querySelector(`[data-void-item="${CSS.escape(itemId)}"]`) ?? row;
  return el ? centreOf(el) : maw;
}

let nextSprite = 1;

function SpriteView({
  sprite,
  onDone,
}: {
  sprite: Sprite;
  onDone: (id: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const def = getItem(sprite.itemId);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let animation: Animation;
    if (sprite.kind === "gift") {
      // Out of the hole with a little overshoot, held up, then off to
      // where it's kept (or simply away).
      const to = sprite.to ?? { x: sprite.maw.x, y: sprite.maw.y + 36 };
      const dx = to.x - sprite.maw.x;
      const dy = to.y - sprite.maw.y;
      animation = el.animate(
        [
          { transform: "scale(0)", opacity: 0, offset: 0 },
          { transform: "scale(1.75)", opacity: 1, offset: 0.14 },
          { transform: "scale(1.45)", opacity: 1, offset: 0.22 },
          { transform: "scale(1.45)", opacity: 1, offset: 0.72 },
          {
            transform: `translate(${dx}px, ${dy}px) scale(0.55)`,
            opacity: 0,
            offset: 1,
          },
        ],
        { duration: RITUAL.giftMs, easing: "ease-out", fill: "both" },
      );
    } else {
      // Wound round the hole as it falls: slowly at first, then all at
      // once, turning and shrinking to nothing at the dark. Refused, the
      // same way back, quicker.
      const { rim, maw } = sprite;
      const dx = rim.x - maw.x;
      const dy = rim.y - maw.y;
      const steps = 9;
      const frames: Keyframe[] = [];
      for (let i = 0; i < steps; i++) {
        const time = i / (steps - 1);
        const fall = time ** 1.8;
        const turn = WIND * fall * fall;
        const left = 1 - fall;
        const x = (dx * Math.cos(turn) - dy * Math.sin(turn)) * left - dx;
        const y = (dx * Math.sin(turn) + dy * Math.cos(turn)) * left - dy;
        frames.push({
          transform: `translate(${x}px, ${y}px) rotate(${fall * 320}deg) scale(${1 - 0.88 * fall})`,
          opacity: i === steps - 1 ? 0 : 1,
        });
      }
      // Evenly spaced in time either way: the fall's own curve is in where
      // each frame is, so the way back is the fall played backwards.
      const back = sprite.kind === "back";
      animation = el.animate(back ? frames.reverse() : frames, {
        duration: back ? RITUAL.backMs : RITUAL.flightMs,
        delay: sprite.delay,
        easing: "linear",
        fill: "both",
      });
    }
    animation.onfinish = () => done.current(sprite.id);
    return () => animation.cancel();
  }, [sprite]);

  if (!def) return null;
  const at = sprite.kind === "gift" ? sprite.maw : sprite.rim;
  const colour = RARITY_COLORS[def.rarity];
  return (
    <div
      ref={ref}
      className="pointer-events-none fixed z-200 flex flex-col items-center"
      style={{
        left: at.x - SPRITE / 2,
        top: at.y - SPRITE / 2,
        width: SPRITE,
        // Before its animation starts (a delay), it isn't there yet.
        opacity: 0,
      }}
    >
      <div
        className="shrink-0"
        style={{
          width: SPRITE,
          height: SPRITE,
          filter:
            sprite.kind === "gift"
              ? `drop-shadow(0 0 6px ${colour}) drop-shadow(0 0 2px #fff)`
              : "drop-shadow(0 0 4px rgba(0,0,0,0.8))",
        }}
      >
        <ItemTypeIcon item={def} rarityFrame className="h-full w-full" />
      </div>
      {sprite.kind === "gift" ? (
        <div
          className="mt-0.5 whitespace-nowrap text-[8px] font-bold leading-none text-white"
          // White on its rarity's glow, edged dark: read over the flash.
          style={{
            textShadow: `0 1px 0 #000, 0 0 2px #000, 0 0 5px ${colour}, 0 0 5px ${colour}`,
          }}
        >
          {sprite.caption}
        </div>
      ) : null}
    </div>
  );
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * The ritual, for a window with the Void in it. `maw` is the hole's box:
 * where things fly to and come out of. `perform` runs one (and ignores a
 * second asked for while one's going); `busy` is on from the press till
 * the buttons may come back; `sprites` is what's in the air, to render.
 */
export function useVoidRitual(maw: RefObject<HTMLElement | null>) {
  const [sprites, setSprites] = useState<Sprite[]>([]);
  const [busy, setBusy] = useState(false);
  const going = useRef(false);
  const alive = useRef(true);
  const hum = useRef<{ stop: () => void } | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      // Shut mid-work: the hole in Town goes back to itself. The request
      // is on its way regardless; its answer reaches the bag as ever.
      alive.current = false;
      hum.current?.stop();
      if (going.current) voidRest();
    };
  }, []);

  const land = useCallback(
    (id: number) => setSprites((s) => s.filter((x) => x.id !== id)),
    [],
  );

  const perform = useCallback(
    async (opts: {
      /** The row pressed: what's offered leaves from it. */
      row: HTMLElement | null;
      offerings: readonly Offering[];
      /** The request. Rejects with what to say if it's refused. */
      act: () => Promise<unknown>;
      /** What comes back out if it isn't. */
      gift: Gift;
      /** As it gives: the moment to show the new counts and say so. */
      onGiven: () => void;
      onRefused: (message: string) => void;
    }) => {
      if (going.current) return;
      going.current = true;
      setBusy(true);
      const still = reducedMotion();
      const centre = maw.current ? centreOf(maw.current) : null;

      // Press: in they go, and it starts to work.
      voidFeed(performance.now());
      sfxVoidFeed();
      hum.current = sfxVoidWork();
      const flown: Flight[] = [];
      if (centre && !still) {
        // A few of each, and a handful in all: a stack reads as a stream.
        const total = opts.offerings.reduce((n, o) => n + o.count, 0);
        const share = Math.min(1, RITUAL.maxSprites / Math.max(1, total));
        for (const o of opts.offerings) {
          const rim = originOf(opts.row, o.itemId, centre);
          const n = Math.max(1, Math.round(o.count * share));
          for (let i = 0; i < n && flown.length < RITUAL.maxSprites; i++)
            flown.push({
              id: nextSprite++,
              kind: "in",
              itemId: o.itemId,
              rim,
              maw: centre,
              delay: flown.length * RITUAL.staggerMs,
            });
        }
        setSprites((s) => [...s, ...flown]);
      }

      // The beat: the answer is held to it.
      const beat = wait(still ? RITUAL.stillBeatMs : RITUAL.beatMs);
      /** What to say if it was refused. */
      let refused: string | null = null;
      try {
        await opts.act();
      } catch (e: unknown) {
        refused = e instanceof Error ? e.message : String(e);
      }
      await beat;
      if (!alive.current) {
        going.current = false;
        return;
      }

      if (refused !== null) {
        // Refused: a shudder, and everything back where it was.
        voidRefuse(performance.now());
        hum.current?.stop();
        sfxVoidRefuse();
        setSprites((s) => [
          ...s,
          ...flown.map(
            (f, i): Flight => ({
              ...f,
              id: nextSprite++,
              kind: "back",
              delay: i * 20,
            }),
          ),
        ]);
        opts.onRefused(refused);
      } else {
        // Settle, then give.
        const { gift } = opts;
        const def = getItem(gift.itemId);
        voidGive(
          performance.now() + VOID.settleMs,
          def ? RARITY_COLORS[def.rarity] : "#ffffff",
        );
        await wait(VOID.settleMs);
        hum.current?.stop();
        if (!alive.current) {
          going.current = false;
          return;
        }
        sfxVoidGive(def ? tierOf(def.rarity) : 0);
        opts.onGiven();
        const from = maw.current ? centreOf(maw.current) : null;
        if (from) {
          const target = gift.target
            ? document.querySelector(gift.target)
            : null;
          setSprites((s) => [
            ...s,
            {
              id: nextSprite++,
              kind: "gift",
              itemId: gift.itemId,
              maw: from,
              caption: gift.caption,
              to: target ? centreOf(target) : null,
            },
          ]);
        }
      }

      // Rest: the buttons come back last.
      await wait(RITUAL.restMs);
      going.current = false;
      if (alive.current) setBusy(false);
    },
    [maw],
  );

  return {
    busy,
    perform,
    sprites:
      sprites.length === 0
        ? null
        : createPortal(
            sprites.map((s) => (
              <SpriteView key={s.id} sprite={s} onDone={land} />
            )),
            document.body,
          ),
  };
}
