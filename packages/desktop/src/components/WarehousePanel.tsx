import {
  BAND_WAREHOUSE_NAME,
  type BandSync,
  type Equipped,
  getItem,
  type ItemUnit,
  type WarehouseEntry,
  type WarehouseView,
} from "@herzies/shared";
import { useRef, useState } from "react";
import { usePoll } from "../hooks/usePoll";
import { bandCall } from "../lib/band";
import { type ListableCopies, listableCopies } from "../lib/market";
import { notify } from "../lib/notices";
import { cn } from "../lib/utils";
import { warehouseEntryKey, warehouseMoveLine } from "../lib/warehouse";
import { herzies, useWindowFocused } from "../tauri-bridge";
import { BandLog } from "./BandLog";
import { BAND_SECTION } from "./BandParts";
import ItemInspectOverlay, { INSPECT_ORIGIN_ATTR } from "./ItemInspectOverlay";
import { ItemRow } from "./ItemRow";
import { List } from "./List";
import { QuantityModal } from "./QuantityModal";
import { TabButton } from "./TabButton";
import { formatIn } from "./TownScene";

const POLL_MS = 15_000;

type Tab = "warehouse" | "log";

/** Marks a row of either list, so Inspect grows its card out of that row's
 * icon and not the same item's in the other list. */
const ROW_ATTR = "data-warehouse-row";

/** What's being moved: out of the warehouse (`take`) or into it (`put`),
 * and the row it's moving from. */
type Move =
  | { side: "take"; key: string; entry: WarehouseEntry }
  | { side: "put"; key: string; copies: ListableCopies };

const NOTE = "pt-5 text-center text-ui text-text-dim";

/** A row's line under its name: "+2" for an upgraded copy, "×3" for more
 * than one. */
function Details({ level, count }: { level: number; count: number }) {
  return (
    <>
      {level > 0 && <span className="text-cyan">+{level}</span>}
      {level > 0 && count > 1 && " · "}
      {count > 1 && `×${count}`}
    </>
  );
}

/**
 * The band warehouse's window, opened at its counter beside the Town Hall:
 * what the band holds over what's in your bag that could go in, each row
 * with its one button, and a Log tab of what has gone in and out. Anyone in
 * the band puts things in; the server says who may take them out
 * (`canWithdraw`), and checks every move again.
 *
 * The warehouse comes from its own fetch, polled while the window is open
 * (someone else may be at the crates too) and replaced by each move's
 * answer; the bag follows the app's state, which that answer has already
 * changed. Neither list is ever blanked for a fetch, so a row leaves one and
 * turns up in the other with both where they were scrolled to.
 */
export function WarehousePanel({
  band,
  units,
  equipped,
  active,
  onLog,
}: {
  band: BandSync | null | undefined;
  /** Every copy you own: the ones in the bag are what can go in. */
  units: readonly ItemUnit[];
  /** Your deck, for the inspect card's set progress. */
  equipped?: Equipped | null;
  /** False while the window is hidden: no polling from behind the screen. */
  active: boolean;
  onLog?: (message: string) => void;
}) {
  const membership = band?.membership ?? null;
  const bandId = membership?.founded ? membership.id : null;

  const [tab, setTab] = useState<Tab>("warehouse");
  /** The warehouse as last heard, and whose it is. */
  const [fetched, setFetched] = useState<{
    bandId: string;
    view: WarehouseView;
  } | null>(null);
  /** The move an answer is on its way for. */
  const [busy, setBusy] = useState<Move | null>(null);
  /** A stack whose "how many?" is open. */
  const [asking, setAsking] = useState<Move | null>(null);
  const [inspecting, setInspecting] = useState<{
    itemId: string;
    level: number;
    row: string;
  } | null>(null);
  /** Moves made here: the Log tab fetches again after each. */
  const [moves, setMoves] = useState(0);
  /** Bumped when a move starts and when it's answered: a poll that was
   * asked before then would put the old warehouse back. */
  const moved = useRef(0);
  const focused = useWindowFocused();

  usePoll(
    (alive) => {
      if (!bandId) return;
      const asked = moved.current;
      herzies
        .bandWarehouse()
        .then((view) => {
          if (alive() && view && moved.current === asked)
            setFetched({ bandId, view });
        })
        .catch(() => {});
    },
    {
      enabled: active && !!bandId,
      focused,
      everyMs: POLL_MS,
      key: bandId ?? "",
    },
  );

  if (!bandId) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <Title />
        <div className="flex flex-1 items-center justify-center px-4 text-center text-ui text-text-dim">
          {membership
            ? "Your band isn't founded yet."
            : "The warehouse is for bands. Pepper, by the steps, can help you form one."}
        </div>
      </div>
    );
  }

  // Not another band's things under this one's roof.
  const view = fetched?.bandId === bandId ? fetched.view : null;
  const bag = listableCopies(units);

  const move = async (m: Move, quantity: number) => {
    if (busy) return;
    setBusy(m);
    moved.current += 1;
    const reply = await bandCall(
      m.side === "take"
        ? herzies.bandWithdraw(m.entry.id, quantity)
        : herzies.bandDeposit(m.copies.unitIds[0], quantity),
    );
    moved.current += 1;
    if (reply.ok) {
      setFetched({ bandId, view: reply.warehouse });
      setMoves((n) => n + 1);
      onLog?.(
        m.side === "take"
          ? warehouseMoveLine(
              "took",
              m.entry.itemId,
              quantity,
              m.entry.upgradeLevel,
            )
          : warehouseMoveLine(
              "put",
              m.copies.itemId,
              quantity,
              m.copies.upgradeLevel,
            ),
      );
    } else {
      notify(reply.error);
      // Whatever it was refused for, show the warehouse as it is now.
      const now = await herzies.bandWarehouse().catch(() => null);
      if (now) setFetched({ bandId, view: now });
    }
    setAsking(null);
    setBusy(null);
  };

  /** A single copy goes at once; a stack asks how many. Copies that don't
   * stack go one at a time (the server moves them so). */
  const start = (m: Move) => {
    const stack =
      m.side === "take"
        ? m.entry.quantity
        : getItem(m.copies.itemId)?.stackable
          ? m.copies.unitIds.length
          : 1;
    if (stack > 1) setAsking(m);
    else void move(m, 1);
  };

  const full = !!view && view.used >= view.tiles;
  const waiting =
    view?.waitUntil && Date.parse(view.waitUntil) > Date.now()
      ? view.waitUntil
      : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <Title />

      <div className="flex shrink-0 gap-1 border-b border-white/15 text-ui">
        <TabButton
          active={tab === "warehouse"}
          onClick={() => setTab("warehouse")}
        >
          Warehouse
        </TabButton>
        <TabButton active={tab === "log"} onClick={() => setTab("log")}>
          Log
        </TabButton>
      </div>

      {tab === "log" ? (
        <BandLog active={active} changes={moves} warehouse />
      ) : !view ? (
        <div className={NOTE}>Loading…</div>
      ) : (
        // One over the other, each scrolling on its own in its half: at
        // this width two columns leave no room for a name beside its
        // button.
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <section className="flex min-h-0 flex-1 flex-col">
            <div className={cn(BAND_SECTION, "flex justify-between")}>
              <span>Warehouse</span>
              <span className={cn(full && "text-yellow")}>
                {view.used}/{view.tiles}
              </span>
            </div>
            {!view.canWithdraw && (!view.open || waiting) && (
              <div className="mb-1 text-ui text-text-dim">
                {!view.open
                  ? "The Kingpin and Executives take things out."
                  : waiting &&
                    `You can take things out in ${formatIn(waiting)}`}
              </div>
            )}
            <List className="min-h-0 flex-1">
              {view.entries.length === 0 ? (
                <div className="text-ui text-text-dim">
                  Nothing in here yet.
                </div>
              ) : (
                view.entries.map((entry) => {
                  const key = `take:${warehouseEntryKey(entry)}`;
                  return (
                    <div key={key} {...{ [ROW_ATTR]: key }}>
                      <ItemRow
                        itemId={entry.itemId}
                        onInspect={() =>
                          setInspecting({
                            itemId: entry.itemId,
                            level: entry.upgradeLevel,
                            row: key,
                          })
                        }
                        inspectTitle="Inspect card"
                        subtitle={
                          <Details
                            level={entry.upgradeLevel}
                            count={entry.quantity}
                          />
                        }
                        action={
                          <button
                            type="button"
                            className="btn text-green"
                            disabled={!view.canWithdraw || busy !== null}
                            onClick={() => start({ side: "take", key, entry })}
                          >
                            {busy?.key === key ? "Taking…" : "Take"}
                          </button>
                        }
                      />
                    </div>
                  );
                })
              )}
            </List>
          </section>

          <section className="flex min-h-0 flex-1 flex-col">
            <div className={BAND_SECTION}>Your bag</div>
            <List className="min-h-0 flex-1">
              {bag.length === 0 ? (
                <div className="text-ui text-text-dim">
                  Nothing in your bag to put in.
                </div>
              ) : (
                bag.map((copies) => {
                  const key = `put:${copies.itemId}:${copies.upgradeLevel}`;
                  return (
                    <div key={key} {...{ [ROW_ATTR]: key }}>
                      <ItemRow
                        itemId={copies.itemId}
                        onInspect={() =>
                          setInspecting({
                            itemId: copies.itemId,
                            level: copies.upgradeLevel,
                            row: key,
                          })
                        }
                        inspectTitle="Inspect card"
                        subtitle={
                          <Details
                            level={copies.upgradeLevel}
                            count={copies.unitIds.length}
                          />
                        }
                        action={
                          <button
                            type="button"
                            className="btn text-text-dim"
                            disabled={busy !== null}
                            onClick={() => start({ side: "put", key, copies })}
                          >
                            {busy?.key === key ? "Putting in…" : "Put in"}
                          </button>
                        }
                      />
                    </div>
                  );
                })
              )}
            </List>
          </section>
        </div>
      )}

      {inspecting && (
        <ItemInspectOverlay
          itemId={inspecting.itemId}
          origin={`[${ROW_ATTR}="${CSS.escape(inspecting.row)}"] [${INSPECT_ORIGIN_ATTR}]`}
          onClose={() => setInspecting(null)}
          equipped={equipped}
          level={inspecting.level}
        />
      )}

      {asking && (
        <QuantityModal
          max={
            asking.side === "take"
              ? asking.entry.quantity
              : asking.copies.unitIds.length
          }
          confirmLabel={asking.side === "take" ? "Take" : "Put in"}
          busy={busy !== null}
          busyLabel={asking.side === "take" ? "Taking…" : "Putting in…"}
          total={() =>
            getItem(
              asking.side === "take"
                ? asking.entry.itemId
                : asking.copies.itemId,
            )?.name
          }
          onConfirm={(n) => move(asking, n)}
          onCancel={() => setAsking(null)}
        />
      )}
    </div>
  );
}

/** Its name over the window, as the Crafting Station's. */
function Title() {
  return (
    <div className="text-center text-[16px] font-bold text-[#d9d4cc]">
      {BAND_WAREHOUSE_NAME}
    </div>
  );
}
