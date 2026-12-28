import { getItem, type WarehouseEntry } from "@herzies/shared";

// What the band warehouse's window (WarehousePanel) works out without
// drawing anything.

/** What stays the same about a tile while copies come and go, for the
 * list to keep its row by. A stack's id is its oldest copy's, which is the
 * first to be taken, so a stack goes by what it's a stack of; anything
 * else is one copy, and goes by that. */
export function warehouseEntryKey(entry: WarehouseEntry): string {
  return entry.quantity > 1 || getItem(entry.itemId)?.stackable
    ? `${entry.itemId}:${entry.upgradeLevel}`
    : entry.id;
}

/** A move as the activity log says it: `Put 3× "Nostalgic Token" in the band
 * warehouse`, `Took "Lute" +2 from the band warehouse`. The item reads as
 * the band's own log names it (bandLogLine). */
export function warehouseMoveLine(
  move: "put" | "took",
  itemId: string,
  quantity: number,
  upgradeLevel: number,
): string {
  const name = getItem(itemId)?.name ?? itemId;
  const item = `${quantity > 1 ? `${quantity}× ` : ""}"${name}"${upgradeLevel > 0 ? ` +${upgradeLevel}` : ""}`;
  return move === "put"
    ? `Put ${item} in the band warehouse`
    : `Took ${item} from the band warehouse`;
}
