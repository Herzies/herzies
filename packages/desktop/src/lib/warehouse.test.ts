import type { BandLogEntry, WarehouseEntry } from "@herzies/shared";
import { describe, expect, it } from "vitest";
import { bandLogLine } from "./band";
import { warehouseEntryKey, warehouseMoveLine } from "./warehouse";

const entry = (
  id: string,
  itemId: string,
  quantity = 1,
  upgradeLevel = 0,
): WarehouseEntry => ({ id, itemId, upgradeLevel, quantity });

describe("warehouseEntryKey", () => {
  it("keeps a stack's row while its oldest copy is taken", () => {
    expect(warehouseEntryKey(entry("a", "cd", 5))).toBe(
      warehouseEntryKey(entry("b", "cd", 4)),
    );
  });

  it("keeps it down to the last copy", () => {
    expect(warehouseEntryKey(entry("a", "cd", 2))).toBe(
      warehouseEntryKey(entry("b", "cd", 1)),
    );
  });

  it("tells two copies of the same thing apart", () => {
    expect(warehouseEntryKey(entry("a", "lute"))).not.toBe(
      warehouseEntryKey(entry("b", "lute")),
    );
  });
});

describe("warehouseMoveLine", () => {
  it("names a single copy", () => {
    expect(warehouseMoveLine("put", "lute", 1, 0)).toBe(
      'Put "Lute" in the band warehouse',
    );
    expect(warehouseMoveLine("took", "lute", 1, 0)).toBe(
      'Took "Lute" from the band warehouse',
    );
  });

  it("counts a stack and says how far a copy is upgraded", () => {
    expect(warehouseMoveLine("put", "cd", 3, 0)).toBe(
      'Put 3× "Nostalgic Token" in the band warehouse',
    );
    expect(warehouseMoveLine("took", "lute", 1, 2)).toBe(
      'Took "Lute" +2 from the band warehouse',
    );
  });

  it("names the item as the band's log does", () => {
    const logged: BandLogEntry = {
      id: 1,
      at: "2026-01-01T00:00:00Z",
      kind: "deposit",
      actor: "Mia",
      itemId: "cd",
      quantity: 3,
      upgradeLevel: 1,
    };
    const item = bandLogLine(logged).replace("Mia put in ", "");
    expect(warehouseMoveLine("put", "cd", 3, 1)).toBe(
      `Put ${item} in the band warehouse`,
    );
  });

  it("shows an item this app doesn't know by its id", () => {
    expect(warehouseMoveLine("put", "no-such-item", 1, 0)).toBe(
      'Put "no-such-item" in the band warehouse',
    );
  });
});
