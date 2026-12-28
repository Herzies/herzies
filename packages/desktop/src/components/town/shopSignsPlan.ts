import type { ShopFront } from "./Buildings";
import type { Board } from "./hangingSign";

// Where the signs on Boboku's shop hang: in a row from a timber beam that
// stands out from the front on brackets (ShopSigns.tsx draws them,
// shopSignsGeometry.ts is what they're built of). One for each class he
// sells instruments to: a lute for the Bard, over the door; a compact disc
// for the Record Slinger and a cymbal for the Percussionist, either side.
//
// In the front's own frame: the foot of its door at the origin, x along the
// wall (to the right, as you look at it), y up, z out from the wall.

/** The beam: how high its underside is, how thick it is, and how far its
 * middle stands out from the wall. The boards hang under it, well over a
 * herzie in a hat, and clear of the fairy lights under the cornice. */
export const SIGN_BEAM = { y: 4.5, thick: 0.17, out: 0.66 };
/** How far the beam goes on past the last board, at either end. */
export const BEAM_PAST = 0.22;
/** How far a board swings in a full gust (radians). */
export const SIGN_SWING = 0.055;

export type ShopSign = "lute" | "disc" | "cymbal";
export const SHOP_BOARDS: Record<ShopSign, Board> = {
  lute: {
    w: 1.74,
    h: 1.62,
    border: 0.1,
    drop: 0.15,
    strap: { x: 0.56, thick: 0.07 },
  },
  disc: {
    w: 1.42,
    h: 1.42,
    round: true,
    border: 0.085,
    drop: 0.15,
    strap: { x: 0.3, thick: 0.06 },
  },
  cymbal: {
    w: 1.42,
    h: 1.28,
    border: 0.085,
    drop: 0.15,
    strap: { x: 0.4, thick: 0.06 },
  },
};

/** The least wall between two boards. */
const BETWEEN = 0.15;

/** Which signs a front has room for, and where along it each hangs: the
 * lute over the door, before any other, and the others over the nearest
 * window on their side, or as near it as the wall goes. */
export function signsOn(
  front: Pick<ShopFront, "from" | "to" | "windows">,
): { sign: ShopSign; x: number }[] {
  const half = (sign: ShopSign) => SHOP_BOARDS[sign].w / 2;
  if (Math.min(-front.from, front.to) < half("lute") + BEAM_PAST) return [];
  const beside = (sign: ShopSign, side: -1 | 1) => {
    const room = side < 0 ? -front.from : front.to;
    const windows = front.windows.map((x) => x * side).filter((x) => x > 0);
    const x = Math.min(room - BEAM_PAST - half(sign), ...windows);
    const fits = x >= half("lute") + BETWEEN + half(sign);
    return fits ? [{ sign, x: x * side }] : [];
  };
  return [
    { sign: "lute", x: 0 },
    ...beside("disc", -1),
    ...beside("cymbal", 1),
  ];
}
