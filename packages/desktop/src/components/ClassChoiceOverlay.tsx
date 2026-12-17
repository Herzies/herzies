import {
  CLASS_DEFS,
  CLASS_IDS,
  CLASS_ROLE_LABELS,
  type Equipped,
  type HerzieClass,
} from "@herzies/shared";
import { gearDisplay } from "@herzies/shared/gl";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useEscape } from "../lib/escapeStack";
import { cn } from "../lib/utils";

/** The class gear as it will be worn: what's worn now, plus the class's
 * items in the hands. */
export function withClassGear(
  equipped: Equipped,
  herzieClass: HerzieClass,
): Equipped {
  const next: Equipped = {
    ...equipped,
    main_hand: undefined,
    off_hand: undefined,
  };
  for (const id of CLASS_DEFS[herzieClass].equipment) {
    if (id === "old-cymbal") next.off_hand = id;
    else next.main_hand = id;
  }
  return next;
}

/**
 * What each class plays, put on display over its tab: the instruments
 * themselves, as a herzie carries them (gl/gearDisplay), afloat over a
 * plinth, leaning a little. The picked class's turn, lifted and in full
 * colour, its plinth lit; the others rest, greyed. Drawn in the Town's big
 * pixels. Every knob in one place.
 */
const DISPLAY = {
  /** How many px a world unit is, and the gap between the tabs (px: their
   * grid's gap-1). */
  px: 54,
  gap: 4,
  /** How many of them a drawn pixel is across. */
  pixel: 2,
  /** How far above level it's all looked at from (rad): enough to see the
   * plinths' tops. */
  tilt: 0.3,
  /** The room an instrument has, across and up; each of a pair's, and how
   * far apart the two stand. */
  room: [0.86, 0.98],
  pair: [0.6, 0.88],
  apart: 0.56,
  /** How far each leans over (rad). */
  lean: 0.2,
  /** The plinth: how wide, how tall, and where its top is. */
  plinth: { radius: 0.5, height: 0.12, top: -0.56 },
  /** Where an instrument's middle floats, and how much higher the picked
   * class's does, bobbing by this much. */
  float: 0.06,
  lift: 0.06,
  bob: 0.018,
  /** The picked class's turn (rad/s); how the others stand at rest (rad). */
  turn: 1.7,
  rest: -0.5,
  /** How greyed the others are, and how much smaller. */
  grey: 0.5,
  small: 0.9,
} as const;
const PLINTH = {
  side: new THREE.Color("#1c1d2e"),
  top: new THREE.Color("#2b2d44"),
  /** The picked class's top and its rim: the picker's own purple. */
  lit: new THREE.Color("#6f44b8"),
  rim: new THREE.Color("#c77dff"),
};

/** One class's instruments on their plinth: `x` across the picture. */
function Stand({
  items,
  x,
  picked,
}: {
  items: readonly string[];
  x: number;
  picked: boolean;
}) {
  const table = useRef<THREE.Group>(null);
  const top = useRef<THREE.MeshBasicMaterial>(null);
  const rim = useRef<THREE.MeshBasicMaterial>(null);
  const gear = useMemo(() => {
    const [across, up] = items.length > 1 ? DISPLAY.pair : DISPLAY.room;
    return items.flatMap((id) => gearDisplay(id, across, up) ?? []);
  }, [items]);
  useEffect(
    () => () => {
      for (const g of gear) g.dispose();
    },
    [gear],
  );
  /** 0 as one of the others, 1 as the picked class: eased between. */
  const on = useRef(picked ? 1 : 0);
  const grey = useRef(-1);
  useFrame(({ clock }, delta) => {
    const t = table.current;
    if (!t) return;
    on.current += ((picked ? 1 : 0) - on.current) * (1 - Math.exp(-delta * 9));
    const k = on.current;
    if (picked) t.rotation.y += delta * DISPLAY.turn;
    else {
      // Back round to how it rests, the short way.
      const off = t.rotation.y - DISPLAY.rest;
      t.rotation.y =
        DISPLAY.rest +
        Math.atan2(Math.sin(off), Math.cos(off)) * Math.exp(-delta * 8);
    }
    t.position.y =
      DISPLAY.float +
      k * (DISPLAY.lift + Math.sin(clock.elapsedTime * 2.4) * DISPLAY.bob);
    t.scale.setScalar(DISPLAY.small + (1 - DISPLAY.small) * k);
    top.current?.color.lerpColors(PLINTH.top, PLINTH.lit, k);
    rim.current?.color.lerpColors(PLINTH.top, PLINTH.rim, k);
    const g = Math.round((1 - k) * DISPLAY.grey * 100) / 100;
    if (g !== grey.current) {
      grey.current = g;
      for (const each of gear) each.setGrey(g);
    }
  });
  const { radius, height } = DISPLAY.plinth;
  return (
    <group position-x={x}>
      <mesh position-y={DISPLAY.plinth.top - height / 2}>
        <cylinderGeometry args={[radius, radius * 1.06, height, 40]} />
        <meshBasicMaterial attach="material-0" color={PLINTH.side} />
        <meshBasicMaterial ref={top} attach="material-1" color={PLINTH.top} />
        <meshBasicMaterial attach="material-2" color={PLINTH.side} />
      </mesh>
      {/* Its top's edge, lit with it. */}
      <mesh rotation-x={-Math.PI / 2} position-y={DISPLAY.plinth.top + 0.002}>
        <ringGeometry args={[radius * 0.86, radius, 40]} />
        <meshBasicMaterial ref={rim} color={PLINTH.top} />
      </mesh>
      <group ref={table} rotation-y={DISPLAY.rest}>
        {gear.map((g, i) => (
          <primitive
            key={g.object.uuid}
            object={g.object}
            position-x={(i - (gear.length - 1) / 2) * DISPLAY.apart}
            rotation-z={-DISPLAY.lean}
          />
        ))}
      </group>
    </group>
  );
}

/** Every class's stand, each over its own tab: three equal columns across
 * the picture, as the tabs are. */
function ClassGear({ selected }: { selected: HerzieClass }) {
  const width = useThree((state) => state.size.width);
  const column = (width - DISPLAY.gap * 2) / 3;
  return CLASS_IDS.map((id, i) => (
    <Stand
      key={id}
      items={CLASS_DEFS[id].equipment}
      x={(i * (column + DISPLAY.gap) + column / 2 - width / 2) / DISPLAY.px}
      picked={id === selected}
    />
  ));
}

/**
 * Picking a class, once, at stage 2: a tab per class, what it plays over it
 * (the picked class's turning), and its role, then a second ask, since it's
 * for good.
 */
export function ClassChoiceOverlay({
  onChoose,
  onLater,
}: {
  /** Resolves once the server has it; rejects with its message. */
  onChoose: (herzieClass: HerzieClass) => Promise<void>;
  onLater: () => void;
}) {
  const [selected, setSelected] = useState<HerzieClass>("bard");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const def = CLASS_DEFS[selected];

  useEscape(() => {
    if (busy) return;
    if (confirming) setConfirming(false);
    else onLater();
  });

  const choose = async () => {
    setBusy(true);
    setError(null);
    try {
      await onChoose(selected);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-1000 flex items-start justify-center overflow-y-auto bg-black/60 pt-6 pb-6"
      data-tauri-drag-region="false"
    >
      <div
        role="dialog"
        aria-labelledby="class-choice-title"
        className="mx-3 w-full max-w-sm border border-white/15 bg-bg-panel px-4 py-3 shadow-lg"
      >
        <div
          id="class-choice-title"
          className="mb-1 text-ui-lg font-bold text-purple"
        >
          Choose a class
        </div>
        <div className="mb-3 text-ui text-text-dim">
          Your herzie has grown arms. What will it play?
        </div>

        {/* What each plays, over its tab; pressing it picks the class too. */}
        <div className="relative mb-1 h-24">
          <Canvas
            orthographic
            flat
            dpr={1 / DISPLAY.pixel}
            camera={{
              zoom: DISPLAY.px,
              position: [
                0,
                10 * Math.sin(DISPLAY.tilt),
                10 * Math.cos(DISPLAY.tilt),
              ],
            }}
            gl={{ antialias: false }}
            style={{
              position: "absolute",
              inset: 0,
              imageRendering: "pixelated",
            }}
          >
            <ClassGear selected={selected} />
          </Canvas>
          <div className="absolute inset-0 grid grid-cols-3 gap-1">
            {CLASS_IDS.map((id) => (
              <button
                key={id}
                type="button"
                tabIndex={-1}
                aria-hidden="true"
                disabled={busy || confirming}
                className="cursor-pointer border-none bg-transparent p-0"
                onClick={() => setSelected(id)}
              />
            ))}
          </div>
        </div>

        <div className="mb-2 grid grid-cols-3 gap-1" role="tablist">
          {CLASS_IDS.map((id) => {
            const c = CLASS_DEFS[id];
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={id === selected}
                disabled={busy || confirming}
                className={cn(
                  "btn px-1 py-1",
                  id === selected
                    ? "border-purple text-text"
                    : "border-[#555] text-text-dim",
                )}
                onClick={() => setSelected(id)}
              >
                {c.name}
              </button>
            );
          })}
        </div>

        <div className="mb-3 text-ui text-text">
          {CLASS_ROLE_LABELS[def.role]}
        </div>

        {error && <div className="mb-2 text-ui text-red">{error}</div>}

        {confirming ? (
          <div>
            <div className="mb-2 text-ui text-text">
              Become a <span className="font-bold">{def.name}</span>? This is
              for good — a herzie only ever has one class.
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="btn text-text-dim"
                disabled={busy}
                onClick={() => setConfirming(false)}
              >
                Back
              </button>
              <button
                type="button"
                className="btn text-purple"
                disabled={busy}
                onClick={choose}
              >
                {busy ? "Choosing…" : `Become a ${def.name}`}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn text-text-dim"
              onClick={onLater}
            >
              Later
            </button>
            <button
              type="button"
              className="btn text-purple"
              onClick={() => setConfirming(true)}
            >
              Choose {def.name}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
