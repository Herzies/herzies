import "./globals.css";
import { HerzieModel, WALK_SPEED } from "@herzies/shared/gl";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";

/**
 * Dev only (`vite dev`, /water-lab.html): a herzie filled with water
 * (Poseidon's Gift) up close, to tune how its water moves and looks
 * (water-physics.ts; gl/herzieMaterial.ts's WATER). It runs a script of
 * walks, stops, jumps, spins and a dance while the camera keeps it in
 * frame.
 *  ?cam=front|side|top|town  where the camera looks from (default front)
 *  ?dist=4                   how far off it is
 *  ?stage=3                  how grown the herzie is
 *  ?color=poseidons-gift     its skin
 *  ?head=, ?back=            what else it wears
 *  ?rate=1                   the script this many times as fast (0: held)
 *  ?dpr=0.25                 canvas pixels per screen pixel (the game
 *                            draws its herzies at about a quarter)
 *  ?bg=a9cbe6                what's behind it
 * `lab.t` is the script's time, `lab.rate` its speed (set it live),
 * `lab.run(seconds)` runs the script on that long at once, and
 * `lab.herzie` the herzie, to look into.
 */
const params = new URLSearchParams(location.search);
const cam = params.get("cam") ?? "front";
const dist = Number(params.get("dist") ?? 4);
const stage = Number(params.get("stage") ?? 3);
const dpr = Number(params.get("dpr") ?? window.devicePixelRatio);
const background = `#${params.get("bg") ?? "a9cbe6"}`;
const equipped = {
  color: params.get("color") ?? "poseidons-gift",
  ...(params.get("head") && { head: params.get("head") as string }),
  ...(params.get("back") && { back: params.get("back") as string }),
};

/** The herzie's script: what it does until `until` seconds in. */
type Step = {
  until: number;
  /** How fast it walks, in walks. */
  speed?: number;
  /** How fast it turns, radians a second. */
  turn?: number;
  /** It jumps as the step starts. */
  jump?: true;
  dance?: true;
};
const SCRIPT: Step[] = [
  { until: 2 },
  { until: 4.5, speed: 1 },
  { until: 6.5 },
  { until: 8.5, jump: true },
  { until: 9.2, speed: 1 },
  { until: 10, speed: 1, jump: true },
  { until: 12 },
  { until: 13.5, turn: 9 },
  { until: 16 },
  { until: 20, dance: true },
  { until: 23 },
  { until: 24.5, speed: 1, turn: 2.2 },
  { until: 1e9 },
];

const lab: {
  t: number;
  rate: number;
  herzie?: HerzieModel;
  run: (seconds: number) => void;
} = {
  t: 0,
  rate: Number(params.get("rate") ?? 1),
  run: () => {},
};
Object.assign(window, { lab });

function Lab() {
  const herzie = useMemo(
    () => new HerzieModel({ seed: "water-lab", stage, equipped }),
    [],
  );
  const advance = useMemo(() => {
    let last: Step | undefined;
    return (dt: number) => {
      lab.t += dt;
      const step = SCRIPT.find(({ until }) => lab.t < until) ?? SCRIPT[0];
      if (step !== last && step.jump) herzie.jump();
      last = step;
      const speed = (step.speed ?? 0) * WALK_SPEED;
      herzie.heading += (step.turn ?? 0) * dt;
      herzie.dancing = step.dance === true;
      const p = herzie.root.position;
      p.x += Math.sin(herzie.heading) * speed * dt;
      p.z += Math.cos(herzie.heading) * speed * dt;
      herzie.update(dt, speed);
    };
  }, [herzie]);
  useEffect(() => {
    lab.herzie = herzie;
    lab.run = (seconds) => {
      for (let left = seconds; left > 1e-6; left -= 1 / 60)
        advance(Math.min(left, 1 / 60));
    };
    return () => herzie.dispose();
  }, [herzie, advance]);
  const camera = useThree((s) => s.camera);
  const at = useMemo(() => new THREE.Vector3(), []);
  useFrame((_, frameDt) => {
    // Fast-forwarded in steps no longer than a frame's, as the Town's.
    let left = Math.min(frameDt, 1 / 20) * lab.rate;
    while (left > 1e-6) {
      const dt = Math.min(left, 1 / 30);
      left -= dt;
      advance(dt);
    }
    // Held, it's still drawn where it stands (and as it's been turned).
    if (lab.rate === 0) herzie.update(0, 0);
    // The camera keeps it in frame, from the side asked: the Town's looks
    // down on it from in front.
    const p = herzie.root.position;
    at.set(p.x, herzie.centerHeight, p.z);
    const o =
      cam === "side"
        ? [-dist, 0.2, 0.01]
        : cam === "top"
          ? [0.01, dist * 1.2, 0]
          : cam === "town"
            ? [0, dist * 0.75, dist * 0.8]
            : [0, 0.2, dist];
    camera.position.set(at.x + o[0], at.y + o[1], at.z + o[2]);
    camera.lookAt(at);
  });
  return <primitive object={herzie.root} />;
}

function Ground() {
  const geometry = useMemo(() => {
    const g = new THREE.PlaneGeometry(80, 80, 80, 80);
    g.rotateX(-Math.PI / 2);
    const pos = g.getAttribute("position");
    const colors: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      const check = (Math.floor(pos.getX(i)) + Math.floor(pos.getZ(i))) & 1;
      colors.push(...(check ? [0.38, 0.55, 0.3] : [0.34, 0.5, 0.27]));
    }
    g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    return g;
  }, []);
  return (
    <mesh geometry={geometry}>
      <meshLambertMaterial vertexColors flatShading />
    </mesh>
  );
}

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <div style={{ position: "fixed", inset: 0, imageRendering: "pixelated" }}>
      <Canvas camera={{ fov: 35, near: 0.05 }} dpr={dpr}>
        <color attach="background" args={[background]} />
        <hemisphereLight args={["#ffffff", "#556644", 1.2]} />
        <directionalLight position={[-10, 20, 8]} intensity={1.2} />
        <Ground />
        <Lab />
      </Canvas>
    </div>,
  );
