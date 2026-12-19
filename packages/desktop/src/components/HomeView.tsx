import {
  bankCapacity,
  CARD_SHAPE_CLIP,
  CLASS_DEFS,
  getItem,
  hasPickupSpiritEquipped,
  hasRoomFor,
  ItemTypeIcon,
  isBankFull,
  levelProgress,
  upgradedName,
} from "@herzies/shared";
import { useEffect, useRef, useState } from "react";
import { useReportHomeStage } from "../hooks/useStageAlignment";
import { notify } from "../lib/notices";
import { announcePickup } from "../lib/pickups";
import { useTutorial } from "../lib/tutorial";
import { cn } from "../lib/utils";
import { type AppState, herzies } from "../tauri-bridge";
import { HERZIE_STAGE_HEIGHT } from "./HerzieWithSky";
import { NowPlayingBox } from "./NowPlayingBox";
import {
  observePlayerCard,
  PLAYER_CARD,
  PLAYER_CARD_HOME,
  PLAYER_CARD_WIDTH,
  PLAYER_CARD_WIDTH_BIG,
  PlayerBars,
} from "./PlayerBars";
import { Tooltip } from "./Tooltip";

/** A pending world drop plus the ground x-position it was assigned on first
 * render. */
interface GroundDrop {
  id: string;
  itemId: string;
  level: number;
  /** Ground position, percent from the left, assigned once at spawn. */
  x: number;
}

/** Keep drops off the very edges of the scene. */
const DROP_X_MIN = 8;
const DROP_X_MAX = 92;

/** How long the pick-up fade-and-rise plays before the drop actually leaves. */
const DROP_EXIT_MS = 260;

export function HomeView({
  state,
  onOpenProfile,
  onActivity,
  active = true,
  inWorld = false,
  big = false,
}: {
  /** In the big window: the player card with what's playing under it, top
   * left (as the Town lays them out there), and nothing else — the herzie
   * stands in the middle of the window, in the world. */
  big?: boolean;
  state: AppState;
  /** Home is shown in the Town's world (see town/homeMode): the herzie and
   * what's dropped round it are the world's, and a press anywhere but this
   * view's own cards goes through to it (a drag spins the herzie). */
  inWorld?: boolean;
  /**
   * Home is the visible view. Views are only hidden with a CSS class, so
   * without this the creature and its sky keep animating inside a
   * `display: none` subtree for as long as the user is on another tab.
   */
  active?: boolean;
  /** Open the viewer's own profile (same layout as other herzies'); none
   * (the tutorial): the name is just a name. */
  onOpenProfile?: () => void;
  /** Surfaces a line in the activity log (e.g. a refused pickup). */
  onActivity?: (message: string) => void;
}) {
  const {
    herzie,
    nowPlaying,
    multipliers,
    isConnected,
    equipped,
    inventory,
    pendingDrops,
    bankExpansions,
  } = state;
  const capacity = bankCapacity(bankExpansions);
  const [collectingIds, setCollectingIds] = useState<Set<string>>(new Set());
  // The tutorial's first step points at what's playing: nothing, yet.
  const playGlow = useTutorial().step === "play";

  // Real drops have no ground position of their own (the server only tracks
  // id/itemId/droppedAt) — pick one client-side the first time a given drop
  // id is seen and keep it stable across re-renders for as long as that drop
  // lasts.
  const realDropXRef = useRef<Map<string, number>>(new Map());
  const realDropX = (id: string) => {
    let x = realDropXRef.current.get(id);
    if (x === undefined) {
      x = DROP_X_MIN + Math.random() * (DROP_X_MAX - DROP_X_MIN);
      realDropXRef.current.set(id, x);
    }
    return x;
  };

  // A spirit auto-collects drops server-side within one sync tick, so the
  // manual "Collect" affordance would almost always be stale — skip it when
  // one is worn. Except when the bank is full: then
  // auto-collect can't land anything either, so drops pile up right where a
  // spiritless player's would (same GROUND_DROP_CAP of 10) — showing them here
  // is what keeps that backlog visible instead of it building up unseen and
  // then landing in the bank all at once the moment a slot frees up.
  const hasSpirit = hasPickupSpiritEquipped(equipped);
  const bankFull = isBankFull(inventory, equipped, capacity);
  // Any number of drops can be pending at once — every item is independently
  // collectible. Not the Wilds' own, which are only picked up there.
  const dropItems: GroundDrop[] = pendingDrops.flatMap((d) =>
    d.wilds
      ? []
      : [
          {
            id: d.id,
            itemId: d.itemId,
            level: d.upgradeLevel ?? 0,
            x: realDropX(d.id),
          },
        ],
  );

  // Returns whether the drop was actually collected — the Rust side already
  // updates pendingDrops/inventory optimistically before its own network
  // call resolves, so `false` here means the server rejected it (already
  // gone, e.g. a racing Spirit Orb auto-collect) or the request failed.
  const performCollect = async (drop: GroundDrop): Promise<boolean> => {
    if (collectingIds.has(drop.id)) return false;
    // Refuse rather than pocketing something the bank can't hold: over-capacity
    // items stay owned but the grid has no slot to draw them in, so they'd
    // vanish from view (see reconcileSlotOrder). The drop keeps sitting on the
    // ground — pending drops never expire — so nothing is lost by waiting.
    //
    // hasRoomFor, not isBankFull: another copy of a stackable already in the
    // bank shares its slot and still fits at capacity.
    if (!hasRoomFor(inventory, equipped, drop.itemId, capacity)) {
      const name = upgradedName(
        getItem(drop.itemId)?.name ?? drop.itemId,
        drop.level,
      );
      onActivity?.(`Bag full — couldn't pick up "${name}"`);
      return false;
    }
    setCollectingIds((prev) => new Set(prev).add(drop.id));
    // In the bag now, and said now (the app adds it before the server's
    // answer); a refusal says so after.
    const name = upgradedName(
      getItem(drop.itemId)?.name ?? drop.itemId,
      drop.level,
    );
    const pickup = announcePickup(name);
    try {
      const outcome = await herzies.collectDrop(drop.id);
      if (outcome === "bag-full") {
        // The server's the authority on room (the gate above is the fast
        // path): it stays on the ground.
        pickup.refuse();
        notify("Bag full");
        return false;
      }
      // "gone": not on the ground any more (most likely the server's spirit
      // took it into the bag); nothing to say.
      if (outcome === "collected") pickup.confirm();
      else pickup.refuse();
      return true;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      pickup.refuse();
      notify(`Couldn't pick up "${name}"`);
      onActivity?.(`Couldn't pick that up: ${msg}`);
      return false;
    } finally {
      setCollectingIds((prev) => {
        if (!prev.has(drop.id)) return prev;
        const next = new Set(prev);
        next.delete(drop.id);
        return next;
      });
    }
  };

  // Picking one up plays a quick fade-and-rise, then stays hidden through
  // the collect call — `leavingKeys` only clears again if the collect
  // actually failed, letting the item reappear instead of leaving it stuck
  // invisible. On success there's nothing to clear: pendingDrops drops the
  // id (the Rust side updates it optimistically, before its network call
  // even resolves) so the item just stops being rendered. The key also
  // doubles as a guard against a drag sweep re-triggering the same item
  // while its exit is still playing.
  const [leavingKeys, setLeavingKeys] = useState<Set<string>>(new Set());

  const handleCollectDrop = (drop: GroundDrop) => {
    if (leavingKeys.has(drop.id)) return;
    setLeavingKeys((prev) => new Set(prev).add(drop.id));
    setTimeout(async () => {
      const collected = await performCollect(drop);
      if (!collected) {
        setLeavingKeys((prev) => {
          if (!prev.has(drop.id)) return prev;
          const next = new Set(prev);
          next.delete(drop.id);
          return next;
        });
      }
    }, DROP_EXIT_MS);
  };

  // The Herzie view lines its stage up with this one (see useStageAlignment).
  const viewRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  // Measured where there's a stage (not in the big window).
  useReportHomeStage(viewRef, stageRef, active && !big);
  // The windows over Home hang under the card in the big window (see
  // OverlayWindow's `narrow`), as under the Town's.
  const column = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (big && active) observePlayerCard(column.current);
  }, [big, active]);

  if (!herzie) return null;

  const card = (
    <div
      className={cn(
        PLAYER_CARD,
        PLAYER_CARD_HOME,
        big ? PLAYER_CARD_WIDTH_BIG : PLAYER_CARD_WIDTH,
      )}
    >
      <div className="flex h-5 items-center">
        <span className="block min-w-0 truncate text-ui-lg font-bold text-cyan">
          {onOpenProfile ? (
            <Tooltip label="View your profile">
              <button
                type="button"
                onClick={onOpenProfile}
                className="cursor-pointer font-bold text-cyan hover:underline"
              >
                {herzie.name}
              </button>
            </Tooltip>
          ) : (
            herzie.name
          )}
        </span>
      </div>
      {/* The level (and class) on its own line, so a long name has the
              row to itself. */}
      <div className="my-0.5 text-[10px] leading-3 whitespace-nowrap text-text-dim">
        Lv. {herzie.level}
        {herzie.class && ` · ${CLASS_DEFS[herzie.class].name}`}
      </div>
      <PlayerBars
        herzie={herzie.friendCode}
        level={herzie.level}
        progress={levelProgress(herzie)}
        xp={herzie.xp}
        className="mt-1.5 text-text-dim"
      />
    </div>
  );

  if (big)
    return (
      <div ref={viewRef} className="pointer-events-none flex h-full flex-col">
        <div
          ref={column}
          className={cn(
            "pointer-events-auto relative z-50 flex flex-col gap-2",
            PLAYER_CARD_WIDTH_BIG,
          )}
        >
          {card}
          <NowPlayingBox
            nowPlaying={nowPlaying}
            multipliers={multipliers}
            tint={cn(PLAYER_CARD_HOME, "backdrop-blur-md")}
            glow={playGlow}
          />
          {!isConnected && (
            <span className="text-[10px] text-red">
              connect to internet to grow
            </span>
          )}
        </div>
      </div>
    );

  return (
    <div
      ref={viewRef}
      className={cn("flex h-full flex-col", inWorld && "pointer-events-none")}
    >
      {/* Top left, a frosted card: name and level, then health and
          experience — at least a third of the window wide. z-50: over the
          herzie canvas (z-index: 1), which would otherwise swallow the
          bars' tooltips. */}
      <div className="relative z-50 flex items-start justify-between gap-1.5 [&>*]:pointer-events-auto">
        {card}
        <div className="flex h-5 items-center gap-1.5">
          {!isConnected && (
            <span className="text-[10px] text-red">
              connect to internet to grow
            </span>
          )}
        </div>
      </div>

      {/* Whatever the fixed parts don't use, above the stage: everything below
          it is fixed-height, so the stage stays put, and it sits right on
          the level bar with the herzie standing on its floor. */}
      <div className="min-h-0 flex-1" />

      {/* The stage: HERZIE_STAGE_HEIGHT, the same as on the Herzie view. The
          herzie itself is drawn over it by main.tsx (one renderer shared with
          the Herzie view, so switching views doesn't reset it). */}
      <div
        ref={stageRef}
        className="relative flex shrink-0 items-center justify-center"
        style={{ height: HERZIE_STAGE_HEIGHT }}
      >
        {!inWorld && dropItems.length > 0 && (!hasSpirit || bankFull) && (
          // pointer-events-none on the wrapper keeps the gaps between items
          // from blocking herzie drag; each item re-enables pointer events
          // on itself. z-10: the herzie canvas sets its own z-index: 1 (see
          // HerzieWithSky.tsx), which otherwise sits above this overlay in the
          // stacking order and swallows clicks even though it's visually
          // behind. Items sit directly on the ground (no box/panel) at a
          // random x picked once at spawn.
          <div className="pointer-events-none absolute inset-x-0 bottom-2 z-10 h-0">
            {dropItems.map((drop) => {
              const item = getItem(drop.itemId);
              const isLeaving = leavingKeys.has(drop.id);
              return (
                // The absolute positioning (ground x-position) lives on this
                // outer span, not on the button below — Tooltip's own
                // trigger span only sizes/anchors correctly around content
                // that's actually in normal flow. Nesting a position:absolute
                // element straight inside it collapses that trigger span to
                // zero size at the wrong spot, which threw the tooltip's
                // placement off.
                <span
                  key={drop.id}
                  className="pointer-events-auto absolute bottom-0 -translate-x-1/2"
                  style={{ left: `${drop.x}%` }}
                >
                  <Tooltip
                    label={upgradedName(item?.name ?? drop.itemId, drop.level)}
                  >
                    <button
                      type="button"
                      // mousedown (not click) so a held-down button can be
                      // dragged across several drops in one gesture — see
                      // the onMouseEnter below, which picks up whatever's
                      // under the cursor while the button stays held.
                      onMouseDown={() => handleCollectDrop(drop)}
                      onMouseEnter={(e) => {
                        if (e.buttons === 1) handleCollectDrop(drop);
                      }}
                      disabled={isLeaving || collectingIds.has(drop.id)}
                      className="flex cursor-pointer flex-col items-center border-none bg-transparent p-0 disabled:cursor-default"
                    >
                      {/* The float animation and the pick-up exit both
                          apply here — only here, not to the shadow below —
                          so the item bobs while its shadow stays put on the
                          ground. */}
                      <div
                        className={cn(
                          "transition-all ease-out",
                          isLeaving
                            ? "-translate-y-2 opacity-0 duration-260"
                            : "animate-drop-float",
                        )}
                        style={
                          isLeaving
                            ? undefined
                            : { animationDelay: `${(drop.x * 37) % 2200}ms` }
                        }
                      >
                        {item ? (
                          <span className="relative inline-block h-6 w-6">
                            {/* Card-shaped backing in the app's own
                                background colour so the icon reads as an
                                opaque card instead of a bare wireframe
                                outline. */}
                            <span
                              aria-hidden="true"
                              className="absolute inset-0 bg-bg"
                              style={{ clipPath: CARD_SHAPE_CLIP }}
                            />
                            <ItemTypeIcon
                              item={item}
                              className="relative block h-6 w-6"
                            />
                          </span>
                        ) : (
                          // Always render the Collect action even if the
                          // item id isn't in this build's catalog — a real
                          // pending drop is never overwritten server-side,
                          // so if this affordance silently didn't render for
                          // an unrecognized id, that user could never get
                          // another drop. Falling back to the raw id keeps
                          // it clickable regardless.
                          <span className="text-[9px] text-text-dim">
                            {drop.itemId}
                          </span>
                        )}
                      </div>
                      <div className="h-1 w-5 rounded-full bg-black/40 blur-[1px]" />
                    </button>
                  </Tooltip>
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* What's playing, and the modifiers star. A rounded card, like the
          chat's under it, 8px apart. */}
      <NowPlayingBox
        nowPlaying={nowPlaying}
        multipliers={multipliers}
        tint="bg-white/[0.03]"
        className="pointer-events-auto z-10 mb-2"
        glow={playGlow}
      />
    </div>
  );
}
