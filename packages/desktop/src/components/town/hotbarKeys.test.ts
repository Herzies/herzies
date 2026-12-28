import { afterEach, describe, expect, it, vi } from "vitest";

const STORAGE_KEY = "herzies.town.hotbarKeys";

/** The module as it loads with `saved` in localStorage: it reads its
 * bindings once, on import. */
async function loadWith(saved: unknown) {
  vi.resetModules();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) =>
      key === STORAGE_KEY ? JSON.stringify(saved) : null,
    setItem: () => {},
  });
  return import("./hotbarKeys");
}

describe("hotbar keys", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("refuses G: it opens the band window", async () => {
    const { hotbarKeyRefusal } = await loadWith(null);
    expect(hotbarKeyRefusal("KeyG")).toBe("is taken by the band");
    expect(hotbarKeyRefusal("KeyN")).toBeNull();
  });

  it("puts a slot saved on G back on its own key", async () => {
    const g = { code: "KeyG", label: "G" };
    const n = { code: "KeyN", label: "N" };
    const { hotbarSlotOfCode } = await loadWith([
      [{ code: "Digit1", label: "1" }, g],
      [g, n],
      [n, null],
    ]);
    expect(hotbarSlotOfCode("KeyG")).toBe(-1);
    // The first slot's second key is Q again, the second slot's key 2; what
    // was saved beside them stays.
    expect(hotbarSlotOfCode("KeyQ")).toBe(0);
    expect(hotbarSlotOfCode("Digit2")).toBe(1);
    expect(hotbarSlotOfCode("KeyN")).toBe(1);
  });
});
