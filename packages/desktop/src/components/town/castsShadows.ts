import { createContext, useContext } from "react";

/**
 * Whether what stands on an island casts the sun's shadows. Only the
 * island you're on (or nearest) does: the sun's shadow box is fitted to
 * that one (see DayLight), so another island's shadows fall nowhere they'd
 * be seen — yet its trees were drawn into the shadow map every frame, most
 * of the shadow pass. Rooms and the deck aren't islands in a sky: theirs
 * always cast.
 */
export const CastsShadows = createContext(true);

export function useCastsShadows(): boolean {
  return useContext(CastsShadows);
}
