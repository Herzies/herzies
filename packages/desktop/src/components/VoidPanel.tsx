import {
  type BitCost,
  canAfford,
  DICE_COMBINES,
  type DiceCombine,
  diceCombinesAffordable,
  getItem,
  type HerzieClass,
  ItemTypeIcon,
  type ItemUnit,
  isInBag,
  RARITY_COLORS,
  SpeechBubble,
  useChatter,
  useTypewriter,
  VOID_GIVES_LINES,
  VOID_LINES,
  VOID_NAME,
  VOID_PROMPT,
  VOID_REFUSES_LINES,
  WILDS_BITS,
  WILDS_RECIPES,
  type WildsRecipe,
} from "@herzies/shared";
import { useEffect, useRef, useState } from "react";
import { matchMarketItems } from "../lib/market";
import { notify } from "../lib/notices";
import { cn } from "../lib/utils";
import { herzies } from "../tauri-bridge";
import ItemInspectOverlay, {
  INSPECT_ORIGIN_ATTR,
  inspectOrigin,
} from "./ItemInspectOverlay";
import { List } from "./List";
import { NumberTicker } from "./NumberTicker";
import { TabButton } from "./TabButton";
import { Tooltip } from "./Tooltip";
import { VoidView } from "./VoidView";
import { type Offering, useVoidRitual } from "./voidRitual";

/** A card to open Inspect on: which, at what upgrade level, and the
 * INSPECT_ORIGIN_ATTR key of the icon the card grows out of. */
type Inspecting = { itemId: string; level: number; origin: string };
type OnInspect = (target: Inspecting) => void;

/** The window's tabs. */
type Tab = "craft" | "dice";
const TABS: { id: Tab; name: string }[] = [
  { id: "craft", name: "Craft" },
  { id: "dice", name: "Dice" },
];

/** The bits a recipe takes: what there is to spend on Craft. */
const CRAFT_BITS = WILDS_BITS.filter((b) =>
  WILDS_RECIPES.some((r) => r.bits[b]),
);

/** What the Void does, as the window asks for it: the web API's routes
 * through the app (it checks everything again and takes what's spent).
 * Each rejects with what to say when it's refused. */
export type VoidApi = {
  combineDice: (diceItemId: string, times: number) => Promise<unknown>;
  craft: (recipe: string) => Promise<unknown>;
};

const APP: VoidApi = {
  combineDice: herzies.combineDice,
  craft: herzies.craftWildsInstrument,
};

/** How long what it says as it gives (or refuses) stays up. */
const SAID_MS = 2600;

const pick = (lines: readonly string[]) =>
  lines[Math.floor(Math.random() * lines.length)];

/**
 * The Void's window, opened beside it in Town (shared/void.ts): the hole
 * itself up top, saying little, then two tabs. Craft makes any class's
 * Wilds instrument out of that class's own and bits, yours first, narrowed
 * by a search as Plutus's stall is (by what's made or what from); Dice
 * combines Power Dice, three of one for one of the next, as many times over
 * as you like in one go. Each thing to do has what it costs and its one button;
 * what you have to spend is at the foot, as a stall shows your coins.
 *
 * Whatever's made, it's made the same way (voidRitual): what it costs
 * leaves its row and falls into the hole, the hole works, and what was
 * made comes out of it. The counts hold still while it works and change as
 * it gives, however early the answer came.
 *
 * Every card named here — what's made and what from, each bit in a cost,
 * what's at the foot — opens Inspect on a click, as a stall's rows do
 * (ItemRow): the card grows out of its icon, and Escape or the backdrop
 * puts it back. The buttons sit beside them, never inside, so a click on a
 * card only ever inspects.
 *
 * The web API does the making (it checks everything again and takes what's
 * spent); the counts here are only so the buttons say what you can afford.
 * The new bag comes back with the answer, and the app's state with it.
 */
export function VoidPanel({
  units,
  herzieClass,
  paused,
  onLog,
  api = APP,
}: {
  /** Every copy you own. */
  units: readonly ItemUnit[];
  /** Your class: its recipe comes first (any class may make any). */
  herzieClass: HerzieClass | null;
  paused: boolean;
  onLog?: (message: string) => void;
  /** Who does the making (the town sandbox has its own, with no server). */
  api?: VoidApi;
}) {
  const [tab, setTab] = useState<Tab>("craft");
  /** What Craft's recipes are narrowed to. */
  const [query, setQuery] = useState("");
  const [inspecting, setInspecting] = useState<Inspecting | null>(null);
  /** How many times over each die is to be combined, by the die spent. */
  const [times, setTimes] = useState<Record<string, number>>({});

  const maw = useRef<HTMLDivElement | null>(null);
  const { busy, perform, sprites } = useVoidRitual(maw);
  /** The bag as it was at the press: shown till the Void gives, so the
   * counts change with the gift and not with the answer. */
  const [held, setHeld] = useState<readonly ItemUnit[] | null>(null);
  const shown = held ?? units;

  // What it says: its own lines, left alone; a word as it gives or refuses.
  const chatter = useChatter(VOID_LINES, !paused && !busy);
  const [said, setSaid] = useState<string | null>(null);
  const saidTyped = useTypewriter(said);
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(t);
  }, [said]);

  const have: Record<string, number> = {};
  for (const u of shown)
    if (isInBag(u)) have[u.itemId] = (have[u.itemId] ?? 0) + 1;

  /** One ritual: the row pressed offers `offerings`, `act` asks, and
   * `given` is what comes back (the card, its caption as it's held up,
   * where it's kept, and the line for the log). The buttons keep their
   * words throughout (nothing in the rows moves): it's the hole that
   * shows it's working. */
  const offer = (
    event: React.MouseEvent<HTMLElement>,
    offerings: readonly Offering[],
    act: () => Promise<unknown>,
    given: {
      itemId: string;
      caption: string;
      target?: string;
      line: string;
    },
  ) => {
    setHeld(units);
    setSaid(null);
    void perform({
      row: event.currentTarget.closest<HTMLElement>("[data-void-row]"),
      offerings,
      act,
      gift: given,
      onGiven: () => {
        setHeld(null);
        setSaid(pick(VOID_GIVES_LINES));
        notify(given.line, { kind: "success" });
        onLog?.(given.line);
      },
      onRefused: (message) => {
        setHeld(null);
        setSaid(pick(VOID_REFUSES_LINES));
        notify(message);
      },
    });
  };

  function combine(
    e: React.MouseEvent<HTMLElement>,
    c: DiceCombine,
    n: number,
  ) {
    offer(
      e,
      [{ itemId: c.from, count: c.count * n }],
      () => api.combineDice(c.from, n),
      {
        itemId: c.into,
        caption: n > 1 ? `${nameOf(c.into)} ×${n}` : nameOf(c.into),
        target: `[data-void-purse="${c.into}"]`,
        line:
          n > 1
            ? `The Void made ${n} "${nameOf(c.into)}"`
            : `The Void made "${nameOf(c.into)}"`,
      },
    );
  }

  function craft(
    e: React.MouseEvent<HTMLElement>,
    r: WildsRecipe,
    level: number,
  ) {
    offer(
      e,
      [{ itemId: r.base, count: 1 }, ...offeringsOf(r.bits)],
      () => api.craft(r.id),
      {
        itemId: r.id,
        caption: level > 0 ? `${nameOf(r.id)} +${level}` : nameOf(r.id),
        line: `The Void made "${nameOf(r.id)}"`,
      },
    );
  }

  const classOf = (r: WildsRecipe) => getItem(r.base)?.requiredClass ?? null;
  const matches = query.trim() ? new Set(matchMarketItems(query)) : null;
  const recipes = WILDS_RECIPES.filter(
    (r) => !matches || matches.has(r.id) || matches.has(r.base),
  ).sort(
    (a, b) =>
      Number(classOf(b) === herzieClass) - Number(classOf(a) === herzieClass),
  );

  /** What's at the foot: the dice on their tab, the bits on Craft. */
  const purse: readonly string[] =
    tab === "dice"
      ? [DICE_COMBINES[0].from, ...DICE_COMBINES.map((c) => c.into)]
      : CRAFT_BITS;

  const line = said ?? chatter.line;
  const typed = said ? saidTyped.typed : chatter.typed;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="text-center text-[16px] font-bold text-[#d9d4cc]">
        {VOID_NAME}
      </div>
      {/* Staged as the others are: itself, what it says at its feet. What's
          offered flies to the middle of this box. */}
      <div className="relative flex h-[150px] shrink-0 flex-col">
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <VoidView paused={paused} box={maw} />
        </div>
        <button
          type="button"
          aria-label={VOID_PROMPT}
          onClick={said ? saidTyped.finish : chatter.advance}
          className="absolute inset-0 z-[2] cursor-pointer border-none bg-transparent p-0"
        />
        <SpeechBubble line={line} typed={typed} />
      </div>

      <div className="flex shrink-0 gap-1 border-b border-white/15 text-ui">
        {TABS.map((t) => (
          <TabButton
            key={t.id}
            active={t.id === tab}
            onClick={() => setTab(t.id)}
          >
            {t.name}
          </TabButton>
        ))}
      </div>

      {tab === "craft" && (
        <input
          className="input"
          placeholder="Search by name, rarity or slot"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}

      <List className="min-h-0 flex-1">
        {tab === "dice" &&
          DICE_COMBINES.map((c) => {
            const max = diceCombinesAffordable(shown, c);
            const n = Math.max(1, Math.min(times[c.from] ?? 1, max));
            const cost = { [c.from]: c.count * n };
            const ok = max > 0;
            return (
              <Row
                key={c.from}
                itemId={c.into}
                origin={`dice:${c.into}`}
                onInspect={setInspecting}
                sub={
                  <>
                    from {c.count * n} ×{" "}
                    {/* Grows out of the die in the cost below. */}
                    <CardLink
                      itemId={c.from}
                      origin={`dice:${c.into}:${c.from}`}
                      onInspect={setInspecting}
                    >
                      {nameOf(c.from)}
                    </CardLink>
                  </>
                }
                cost={cost}
                costNamed={false}
                have={have}
                action={
                  <div className="flex shrink-0 items-center gap-1">
                    {max > 1 ? (
                      <NumberTicker
                        size="small"
                        value={n}
                        min={1}
                        max={max}
                        onChange={(v) =>
                          setTimes((t) => ({ ...t, [c.from]: v }))
                        }
                      />
                    ) : null}
                    <button
                      type="button"
                      className={cn("btn", ok ? "text-cyan" : "text-text-dim")}
                      disabled={!ok || busy}
                      onClick={(e) => combine(e, c, n)}
                    >
                      Combine
                    </button>
                  </div>
                }
              />
            );
          })}

        {tab === "craft" && recipes.length === 0 && (
          <div className="text-ui text-text-dim">
            Nothing here matches that.
          </div>
        )}
        {tab === "craft" &&
          recipes.map((r) => {
            const base = shown.find((u) => u.itemId === r.base && isInBag(u));
            const worn = !base && shown.some((u) => u.itemId === r.base);
            const ok = !!base && canAfford(have, r.bits);
            // The base's upgrade level is kept, so the card shows what
            // you'd get.
            const level = base?.upgradeLevel ?? 0;
            return (
              <Row
                key={r.id}
                itemId={r.id}
                level={level}
                origin={`craft:${r.id}`}
                onInspect={setInspecting}
                sub={
                  <>
                    from{" "}
                    <span data-void-item={r.base}>
                      <CardLink
                        itemId={r.base}
                        level={level}
                        origin={`craft:${r.id}:${r.base}`}
                        icon
                        onInspect={setInspecting}
                      >
                        {nameOf(r.base)}
                      </CardLink>
                    </span>
                    {level > 0 ? ` +${level} (kept)` : ""}
                    {base ? null : (
                      <span className="text-red">
                        {worn ? " · take it off first" : " · you need one"}
                      </span>
                    )}
                  </>
                }
                cost={r.bits}
                have={have}
                action={
                  <button
                    type="button"
                    className={cn("btn", ok ? "text-cyan" : "text-text-dim")}
                    disabled={!ok || busy}
                    onClick={(e) => craft(e, r, level)}
                  >
                    Craft
                  </button>
                }
              />
            );
          })}
      </List>

      {/* What you have to spend, bottom right. */}
      <div className="flex justify-end gap-3 border-t border-white/15 pt-1.5">
        {purse.map((id) => {
          const def = getItem(id);
          const origin = `purse:${id}`;
          return (
            <Tooltip key={id} label={def?.name ?? id}>
              <button
                type="button"
                aria-label={`Inspect ${def?.name ?? id}`}
                onClick={() => setInspecting({ itemId: id, level: 0, origin })}
                data-void-purse={id}
                {...{ [INSPECT_ORIGIN_ATTR]: origin }}
                className="group flex cursor-pointer items-center gap-1 border-none bg-transparent p-0 text-ui"
              >
                {def ? (
                  <ItemTypeIcon item={def} className="h-4 w-4 shrink-0" />
                ) : null}
                <span
                  className="group-hover:underline"
                  style={def ? { color: RARITY_COLORS[def.rarity] } : {}}
                >
                  {have[id] ?? 0}
                </span>
              </button>
            </Tooltip>
          );
        })}
      </div>

      {sprites}

      {inspecting && getItem(inspecting.itemId) ? (
        <ItemInspectOverlay
          itemId={inspecting.itemId}
          level={inspecting.level}
          origin={inspectOrigin(inspecting.origin)}
          onClose={() => setInspecting(null)}
          meta={
            purse.includes(inspecting.itemId)
              ? `${have[inspecting.itemId] ?? 0} owned`
              : undefined
          }
        />
      ) : null}
    </div>
  );
}

function nameOf(id: string): string {
  return getItem(id)?.name ?? id;
}

/** A cost, as what's put in. */
function offeringsOf(cost: BitCost): Offering[] {
  return Object.entries(cost).map(([itemId, count]) => ({
    itemId,
    count: count ?? 0,
  }));
}

/** A card named in a line of text (a recipe's base, each thing in a cost):
 * a click opens Inspect on it, the card growing out of the icon `origin`
 * keys. With `icon` that's its own, shown before the name; without, it's
 * one elsewhere in the row (the die a line names is the one in its cost). */
function CardLink({
  itemId,
  level = 0,
  origin,
  icon = false,
  onInspect,
  children,
}: {
  itemId: string;
  level?: number;
  /** The INSPECT_ORIGIN_ATTR key of the icon it grows out of. */
  origin: string;
  icon?: boolean;
  onInspect: OnInspect;
  children?: React.ReactNode;
}) {
  const def = getItem(itemId);
  return (
    <button
      type="button"
      title="Inspect card"
      aria-label={`Inspect ${nameOf(itemId)}`}
      onClick={() => onInspect({ itemId, level, origin })}
      {...(icon ? { [INSPECT_ORIGIN_ATTR]: origin } : {})}
      className={cn(
        "cursor-pointer border-none bg-transparent p-0 text-inherit hover:underline",
        icon && "inline-flex items-center gap-0.5 align-bottom",
      )}
    >
      {icon && def ? (
        <ItemTypeIcon item={def} className="h-3 w-3 shrink-0" />
      ) : null}
      {children}
    </button>
  );
}

/** One thing to make: what (its icon and name open Inspect, the card
 * growing out of the icon), a line under it, what it costs (each thing as
 * have/need with its icon, red where you're short; the icon, and the name
 * where it's named, open Inspect too: where it leaves from when it's
 * offered) and its button. */
function Row({
  itemId,
  level = 0,
  origin,
  onInspect,
  sub,
  cost,
  costNamed = true,
  have,
  action,
}: {
  itemId: string;
  level?: number;
  /** Its INSPECT_ORIGIN_ATTR key, unique in the panel. */
  origin: string;
  onInspect: OnInspect;
  sub: React.ReactNode;
  cost: Partial<Record<string, number>>;
  /** Each thing in the cost by name (off where the line above names the
   * one thing it costs: its icon and the count say the rest). */
  costNamed?: boolean;
  have: Record<string, number>;
  action: React.ReactNode;
}) {
  const def = getItem(itemId);
  const inspect = () => onInspect({ itemId, level, origin });
  return (
    <div
      data-void-row
      className="flex items-center gap-2 border-t border-white/10 px-2 py-1.5 first:border-t-0"
    >
      {def ? (
        // The name below is the same button for keyboards and readers.
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          onClick={inspect}
          {...{ [INSPECT_ORIGIN_ATTR]: origin }}
          className="shrink-0 cursor-pointer border-none bg-transparent p-0"
        >
          <ItemTypeIcon item={def} className="h-6 w-6" />
        </button>
      ) : null}
      <div className="min-w-0 flex-1">
        <button
          type="button"
          title="Inspect card"
          onClick={inspect}
          className="block max-w-full cursor-pointer truncate border-none bg-transparent p-0 text-left text-ui hover:underline"
          style={def ? { color: RARITY_COLORS[def.rarity] } : {}}
        >
          {def?.name ?? itemId}
          {level > 0 ? ` +${level}` : ""}
        </button>
        <div className="truncate text-ui-sm text-text-dim">{sub}</div>
        <div className="flex flex-wrap gap-x-2 text-ui-sm">
          {Object.entries(cost).map(([id, need]) => {
            const n = have[id] ?? 0;
            const part = getItem(id);
            return (
              <span
                key={id}
                data-void-item={id}
                className={cn(
                  "inline-flex items-center gap-0.5",
                  n >= (need ?? 0) ? "text-text" : "text-red",
                )}
              >
                {part ? (
                  <CardLink
                    itemId={id}
                    origin={`${origin}:${id}`}
                    icon
                    onInspect={onInspect}
                  >
                    {costNamed ? nameOf(id) : null}
                  </CardLink>
                ) : null}
                {n}/{need}
              </span>
            );
          })}
        </div>
      </div>
      {action}
    </div>
  );
}
