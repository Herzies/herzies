import type {
  ActiveMultiplier,
  BandBoardEntry,
  BandInvitePref,
  BandLogEntry,
  BandOpenInvite,
  BandSync,
  BandView,
  ClassRole,
  CrystalPayoutItem,
  CrystalState,
  Equipped,
  FriendRequestSummary,
  FriendSearchResult,
  GameEvent,
  Herzie,
  HerzieClass,
  HerzieList,
  HerzieProfile,
  HerzieSkill,
  Inventory,
  ItemUnit,
  ItemUpgradeResult,
  LoadoutIndex,
  LoadoutState,
  LoadoutSwitchReport,
  MarketListing,
  MarketStall,
  PendingDrop,
  PendingFriendRequest,
  PremiumItem,
  QuestPeriod,
  StatPoints,
  StoreProduct,
  TitlesState,
  TowerBoon,
  TownLook,
  TradeState,
  TradeUpdate,
  TutorialAction,
  Vitals,
  WarehouseView,
} from "@herzies/shared";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { relaunch } from "@tauri-apps/plugin-process";
import {
  check,
  type DownloadEvent,
  type Update,
} from "@tauri-apps/plugin-updater";
import { useEffect, useState, useSyncExternalStore } from "react";

/** What the server made of a pickup (see `collectDrop`). */
export type CollectOutcome = "collected" | "gone" | "bag-full";

export interface ChatMessage {
  id: string;
  userId: string;
  username: string;
  friendCode?: string | null;
  content: string;
  itemRefs: string[];
  /** Friend codes @-mentioned in the message body. */
  userRefs?: string[];
  createdAt: string;
  /** Sent by a game master: a "GM" mark goes left of the name. */
  gm?: boolean;
}

export interface PendingTradeRequest {
  tradeId: string;
  fromName: string;
  fromFriendCode: string;
}

export interface OngoingTrade {
  tradeId: string;
  state: TradeState;
  role: "initiator" | "target";
  partnerName: string;
  partnerFriendCode: string;
  createdAt: string;
  expiresAt: string;
}

/** xp: all-time; xp_month: EXP gained this calendar month (UTC); tower:
 * highest floor ever cleared; tower_month: highest floor in this month's
 * Tower. Each "_friends" variant ranks just the player and their friends. */
type GlobalBoard = "xp" | "xp_month" | "song_hunt" | "tower" | "tower_month";
export type LeaderboardBoard = GlobalBoard | `${GlobalBoard}_friends`;

export interface LeaderboardEntry {
  rank: number;
  name: string;
  level: number;
  stage: number;
  totalMinutes: number;
  /** EXP (all-time, or this month's on xp_month). Absent on song_hunt. */
  xp?: number;
  /** Present only on the Tower leaderboard. */
  towerFloor?: number;
  /** Present only on the song-hunt leaderboard (fetchLeaderboard("song_hunt")). */
  songHuntWins?: number;
  /** The tag of its band (band.ts), when it's in one. */
  bandTag?: string;
}

export type {
  FriendRequestSummary,
  FriendSearchResult,
  PendingDrop,
  PendingFriendRequest,
};

/** What the attune-crystal function replies (AttuneCrystalResult). */
export type AttuneCrystalReply =
  | {
      ok: true;
      xp: number;
      levelBefore: number;
      levelAfter: number;
      newStage?: number;
      items: CrystalPayoutItem[];
      dropsLeft: number;
      /** Too much already on the ground for everything to come out. */
      groundFull: boolean;
      crystal: CrystalState;
      /** The ground as it now is, the new finds included (already applied
       * to the app's state by the time this returns). */
      pendingDrops: PendingDrop[];
    }
  | { ok: false; reason: "stale" | "not-found"; crystal?: CrystalState };

/** What a loadout switch answers: the item state (already applied to the
 * app's state by the time this returns), the loadouts, and what couldn't be
 * put on. */
export interface LoadoutSwitchReply {
  equipped: Equipped;
  units: ItemUnit[];
  loadouts: LoadoutState;
  report: LoadoutSwitchReport;
}

/** Which kinds of player count toward listening (Settings > Privacy). */
export interface ListeningSources {
  /** Apple Music, Spotify and other known players. */
  musicApps: boolean;
  /** Browsers and every other app; their songs count once MusicBrainz knows them. */
  otherApps: boolean;
}

/** A band action the server refused: `error` is the line to show, `reason`
 * its code, and what else it takes to explain it (`until`: when it stops
 * being refused; `need`: signatures still missing; `left`: coins that can
 * still be given today). */
export interface BandRefusal {
  ok: false;
  error: string;
  reason: string;
  until?: string;
  need?: number;
  left?: number;
}

/** What a band action answers. The band itself (AppState.band), the
 * herzie's coins and its items are already applied to the app's state by
 * the time an `ok` one returns. */
export type BandReply<T = unknown> = ({ ok: true } & T) | BandRefusal;

export interface AppState {
  herzie: Herzie | null;
  nowPlaying: {
    title: string;
    artist: string;
    albumArtUrl?: string;
    artistImageUrl?: string;
    vibe?: string;
    tags?: string[];
  } | null;
  multipliers: ActiveMultiplier[] | null;
  isOnline: boolean;
  isConnected: boolean;
  version: string;
  equipped: Equipped;
  chatMessages: ChatMessage[];
  inventory: Inventory | null;
  inventoryCurrency: number;
  /** Dice-upgrade levels (itemId -> 0-3), derived from `units` — the level
   * of the worn copy of each item. Prefer `units` wherever copies differ. */
  itemUpgrades: Record<string, number>;
  /** Every owned copy of every item, each with its own upgrade level and worn
   * slot. The source of truth: `inventory` and `equipped` are the derived
   * id-keyed views (what the creature is drawn from, and cheap counts). */
  units: ItemUnit[];
  /** Inventory Expansions bought; the grid's size is `bankCapacity` of this. */
  bankExpansions: number;
  /** Emotes owned (EMOTES ids): unlocked for good, played from the Town's
   * Alt bar. */
  emotes: string[];
  /** The class skills, once a class is chosen (from the last sync). */
  skills: HerzieSkill[];
  /** The Crystal: what listening has stored up to attune for. Null until a
   * server that knows about it has answered. */
  crystal?: CrystalState | null;
  /** The two loadouts: which is worn, and the other's pieces. Null until a
   * server that knows about them has answered. */
  loadouts?: LoadoutState | null;
  /** Titles earned and not announced yet (TITLES ids), oldest first: the
   * app toasts them, then `ackNewTitles`. */
  newTitles?: string[];
  friends: Record<string, HerzieProfile>;
  pendingTradeRequest?: PendingTradeRequest | null;
  pendingFriendRequest?: PendingFriendRequest | null;
  incomingFriendRequests: FriendRequestSummary[];
  outgoingFriendRequests: FriendRequestSummary[];
  /** The herzie's band, the invites waiting for it and who may invite it.
   * Null until a server that knows about bands has answered. `gone` stays
   * until `ackBandGone`. */
  band?: BandSync | null;
  pendingDrops: PendingDrop[];
  /** A login was accepted and its herzie and items are still loading. */
  loggingIn: boolean;
}

/** A climber on the Tower Guard's list. */
export type TowerGuardPlace = {
  rank: number;
  name: string;
  level: number;
  stage: number;
  floor: number;
};

/** What the Tower Guard shows (tower_guard_json, 00121). */
export type TowerGuard = {
  current: {
    event: string;
    endsAt: number;
    top: TowerGuardPlace[];
    you: { rank: number; floor: number } | null;
    /** What this month's top climber gets (null: nothing set). */
    rewardItemId?: string | null;
  } | null;
  last: { event: string; name: string; floor: number } | null;
  reward: { eligible: boolean; itemId: string | null; event: string | null };
  /** Your climb this month: the floor you're on and the boons picked on the
   * way (null: no climb yet). */
  climb: { floor: number; boons: TowerBoon[] } | null;
};

/** What turning a quest in pays (shared QuestReward). */
export type QuestReward = {
  coins: number;
  items?: { itemId: string; quantity: number }[];
  /** Crystal Shards, spent to grow the Crystal. */
  shards?: number;
};

/** A quest you hold (user_quests, 00130). */
export type Quest = {
  id: string;
  questId: string;
  giver: string;
  /** A daily or a weekly; `day` is the day its period began. */
  period: QuestPeriod;
  giverName: string;
  title: string;
  description: string;
  progress: number;
  target: number;
  status: "active" | "complete" | "claimed";
  day: string;
  reward: QuestReward | null;
};

/** Your quests: every giver's dailies for today and weeklies for this week,
 * and any finished one from an earlier period still to turn in. */
export type QuestBoard = {
  quests: Quest[];
};

/** A batch of system-audio envelope frames (10 ms each, 100 fps), for
 * dancing to the beat. */
export interface LiveFrames {
  /** Index of the first frame since capture start; a jump means frames were lost. */
  frame: number;
  /** Wall-clock time (ms since epoch) of the first frame's audio: when it's heard, or when it was captured, per `LiveCaptureInfo.stampsHeard`. */
  epochMs: number;
  /** RMS per 10 ms frame of the mono downmix through each band (same length). */
  low: number[];
  mid: number[];
  high: number[];
}

export interface LiveCaptureInfo {
  sampleRate: number;
  backend: "coreaudio-tap" | "wasapi-loopback";
  /** `epochMs` is when the audio comes out of the output device; when false, it's the capture time and the output's delay is still to come. */
  stampsHeard: boolean;
}

export const herzies = {
  getState: () => invoke<AppState>("get_state"),

  onStateUpdate: (cb: (state: AppState) => void) => {
    let cancelled = false;
    // Only the latest push matters: a page that was suspended gets them all
    // at once on wake, and applying each (deep merge + render) is the freeze.
    let latest: AppState | null = null;
    let raf = 0;
    const flush = () => {
      raf = 0;
      const next = latest;
      latest = null;
      if (next && !cancelled) cb(next);
    };
    const unlisten = listen<AppState>("state-update", (event) => {
      if (cancelled) return;
      probe.stateUpdates++;
      latest = event.payload;
      // Hidden pages get no frames: apply it when they do (the wake refetch
      // below makes it moot anyway).
      if (!raf) raf = requestAnimationFrame(flush);
    });
    return () => {
      cancelled = true;
      if (raf) cancelAnimationFrame(raf);
      unlisten.then((fn) => fn());
    };
  },

  /** Rejects with a code: "cancelled" | "port_in_use" | "browser_open_failed" | "timed_out" | "invalid_callback". */
  login: () => invoke<void>("login"),
  cancelLogin: () => invoke<void>("cancel_login"),
  logout: () => invoke<void>("logout"),
  /** The email of who's logged in; null with nobody logged in. */
  getAccountEmail: () => invoke<string | null>("get_account_email"),
  /** Hatches a herzie and plays it. `another`: beside the ones the account
   * has, into a free slot. Rejects with what to tell the player. */
  registerHerzie: (name: string, another = false) =>
    invoke<void>("register_herzie", { name, another }),
  /** The account's herzies and the slots it has opened. */
  listHerzies: () => invoke<HerzieList>("list_herzies"),
  /** Plays another of the account's herzies (its `Herzie.id`), on every
   * device. The app's state brings it. Rejects with what to tell the
   * player (it's on the Wilds). */
  switchHerzie: (id: string) => invoke<void>("switch_herzie", { id }),
  /** Deletes one of the account's herzies that isn't being played;
   * `confirmName` is its name as the player typed it. Resolves with the
   * account's herzies as they are now; rejects with what to tell the
   * player. */
  deleteHerzie: (id: string, confirmName: string) =>
    invoke<HerzieList>("delete_herzie", { id, confirmName }),
  /** Brings a deleted herzie back into a free slot. Resolves and rejects as
   * deleteHerzie. */
  restoreHerzie: (id: string) => invoke<HerzieList>("restore_herzie", { id }),
  /** Gives up the account for good, every herzie with it, and logs out.
   * Rejects with what to tell the player. */
  deleteAccount: () => invoke<void>("delete_account"),

  /** `name` labels the activity line; the code is the fallback. */
  friendAdd: (code: string, name?: string) =>
    invoke<{ success: boolean; message: string }>("friend_add", {
      code,
      name: name ?? null,
    }),
  friendRemove: (code: string) =>
    invoke<{ success: boolean; message: string }>("friend_remove", { code }),
  setShareListening: (share: boolean) =>
    invoke<void>("set_share_listening", { share }),
  friendLookup: (codes: string[]) =>
    invoke<Record<string, HerzieProfile>>("friend_lookup", { codes }),
  friendRequestAccept: (requestId: string) =>
    invoke<{ success: boolean; message: string }>("friend_request_accept", {
      requestId,
    }),
  friendRequestDecline: (requestId: string) =>
    invoke<{ success: boolean; message: string }>("friend_request_decline", {
      requestId,
    }),
  friendRequestCancel: (requestId: string) =>
    invoke<{ success: boolean; message: string }>("friend_request_cancel", {
      requestId,
    }),
  friendSearch: (query: string) =>
    invoke<FriendSearchResult[]>("friend_search", { query }),

  fetchInventory: () =>
    invoke<{
      inventory: Inventory;
      currency: number;
      equipped: Equipped;
      itemUpgrades: Record<string, number>;
      units: ItemUnit[];
    } | null>("fetch_inventory"),
  /** Sells specific copies. Throws with the server's reason if it refused
   * (not owned, not sellable). */
  sellItem: (unitIds: string[]) =>
    invoke<{
      earned: number;
      newCurrency: number;
      inventory: Inventory;
      itemUpgrades: Record<string, number>;
      units: ItemUnit[];
    } | null>("sell_item", { unitIds }),
  /** Wears or removes one specific copy. Throws with the server's message
   * (max modifiers, side required, not equipable, ...). */
  equipItem: (
    unitId: string,
    action: "equip" | "unequip",
    side?: "left" | "right",
  ) =>
    invoke<{ equipped: Equipped; units: ItemUnit[] }>("equip_item", {
      unitId,
      action,
      side,
    }),
  /** Picks the herzie's class — permanent. The class gear arrives worn.
   * Throws with the server's message (already chosen, not grown enough). */
  chooseClass: (herzieClass: HerzieClass) =>
    invoke<{ class: HerzieClass; equipped: Equipped; units: ItemUnit[] }>(
      "choose_class",
      { class: herzieClass },
    ),
  /** Sets the herzie's stat points: the whole allocation, so a reset is
   * all zeros. Throws with the server's message (not enough points). */
  allocateStats: (points: StatPoints) =>
    invoke<{ statPoints: StatPoints; vitals: Vitals }>("allocate_stats", {
      stamina: points.stamina,
      sonicPower: points.sonicPower,
      euphony: points.euphony,
      timing: points.timing,
    }),
  /** Puts the other loadout on. Rejects with a `LoadoutRefusal` code
   * ("same", "too-soon", "invalid"), or the server's message. */
  switchLoadout: (loadout: LoadoutIndex) =>
    invoke<LoadoutSwitchReply>("switch_loadout", { loadout }),
  /** Every title, earned or not, with progress and holder counts. */
  fetchTitles: () => invoke<TitlesState>("fetch_titles"),
  /** Wears an earned title, or none (null). Rejects with "not-earned",
   * "unknown", or the server's message. */
  wearTitle: (title: string | null) =>
    invoke<{ worn: string | null }>("wear_title", { title }),
  /** Clears the NEW pill on titles that have been looked at. */
  markTitlesSeen: (ids: string[]) =>
    invoke<{ ok: true }>("mark_titles_seen", { ids }),
  /** These new titles have been announced: they leave `newTitles`. */
  ackNewTitles: (ids: string[]) => invoke<void>("ack_new_titles", { ids }),
  /** Rolls a dice item onto ONE named card. The server rolls, never the
   * client: `result` says whether it went up, a failed roll was absorbed by
   * the Safety Pick (`protectionItemId`), or the card broke. Throws with the
   * server's error message (not owned, wrong dice, already maxed, etc.). */
  applyDiceUpgrade: (
    diceItemId: string,
    targetUnitId: string,
    protectionItemId: string | null = null,
  ) =>
    invoke<{
      ok: boolean;
      result: ItemUpgradeResult;
      newLevel: number;
      chance: number;
      protected: boolean;
      inventory: Inventory;
      itemUpgrades: Record<string, number>;
      units: ItemUnit[];
    } | null>("apply_dice_upgrade", {
      diceItemId,
      targetUnitId,
      protectionItemId,
    }),
  /** Combines Power Dice in the Void: `DICE_COMBINE_COUNT` of `diceItemId`
   * for one of the next up, `times` over. Throws with the server's error
   * message (not enough of them, nothing to make of that die, bag full). */
  combineDice: (diceItemId: string, times: number) =>
    invoke<{
      ok: boolean;
      item: string;
      made: number;
      inventory: Inventory;
      itemUpgrades: Record<string, number>;
      units: ItemUnit[];
    }>("combine_dice", { diceItemId, times }),
  /** Crafts a Wilds instrument from a `WILDS_RECIPES` recipe: consumes a base
   * instrument (keeping its upgrade level) plus crafting bits. Throws with the
   * server's error message (unknown recipe, not enough bits, bag full, …). */
  craftWildsInstrument: (recipe: string) =>
    invoke<{
      ok: boolean;
      item: string;
      unitId: string;
      inventory: Inventory;
      itemUpgrades: Record<string, number>;
      units: ItemUnit[];
    }>("craft_wilds_instrument", { recipe }),
  /** Buys from a live merchant (Good ol' George, for coins) or treat_trader
   * (Nandor the Treatless, for treats). Throws with the server's message
   * (sold out, limit reached, not enough currency, …). `newCurrency` is
   * absent when paid in treats. */
  buyFromMerchant: (eventId: string, itemId: string, quantity: number) =>
    invoke<{
      spent: number;
      newCurrency?: number;
      inventory: Inventory;
    }>("buy_from_merchant", { eventId, itemId, quantity }),
  /** Buys from Boboku, who's always in Town (no event behind him). */
  buyFromBoboku: (itemId: string, quantity: number) =>
    invoke<{
      spent: number;
      newCurrency: number;
      inventory: Inventory;
    }>("buy_from_boboku", { itemId, quantity }),
  /** The Tower Guard: this month's top climbers, your place, last month's
   * winner and whether he owes you a reward. */
  fetchTowerGuard: () => invoke<TowerGuard>("fetch_tower_guard"),
  /** Takes the month's best climber's reward from the Tower Guard. */
  claimTowerReward: () =>
    invoke<{ itemId: string; inventory: Inventory }>("claim_tower_reward"),
  /** Starts your climb over: back to floor 1, boons gone, the month's best
   * floor kept. A refusal resolves as `{ ok: false, reason }`. */
  resetTowerClimb: () =>
    invoke<{ ok: true } | { ok: false; reason: string }>("reset_tower_climb"),
  /** Your quests: today's dailies, and finished ones still to turn in. */
  fetchQuests: () => invoke<QuestBoard>("fetch_quests"),
  /** Turns a finished quest in: coins now, XP on the next sync. */
  claimQuest: (id: string) =>
    invoke<{
      reward: QuestReward;
      newCurrency: number;
      board: QuestBoard | null;
    }>("claim_quest", { id }),
  /** Buys from Medea, who's always in Town: sweets and potions. */
  buyFromMedea: (itemId: string, quantity: number) =>
    invoke<{
      spent: number;
      newCurrency: number;
      inventory: Inventory;
    }>("buy_from_medea", { itemId, quantity }),
  /** Puts one copy, or `quantity` of a stackable item, up on Plutus's
   * market board at `price` for the lot (the desktop asks a price each and
   * multiplies, so a stack can be bought a few at a time). They leave the bank; throws with the
   * server's reason (worn, price too low, stall full). */
  marketList: (unitId: string, price: number, quantity = 1) =>
    invoke<{
      listing: Omit<MarketListing, "sellerName">;
      inventory: Inventory;
    }>("market_list", { unitId, price, quantity }),
  /** Takes a listing down; the copy waits at the board to be collected. */
  marketCancel: (listingId: string) =>
    invoke<{ listing: Omit<MarketListing, "sellerName"> }>("market_cancel", {
      listingId,
    }),
  /** Buys a listing off the board: `quantity` copies of a stack whose price
   * splits evenly (marketPriceEach), or all of it. `listing` is how it stands
   * after: sold, or still up with the copies left. Throws when it's gone,
   * it's yours, or there's no coin or bank room for it. */
  marketBuy: (listingId: string, quantity?: number) =>
    invoke<{
      spent: number;
      quantity: number;
      newCurrency: number;
      listing: Omit<MarketListing, "sellerName">;
      inventory: Inventory;
    }>("market_buy", { listingId, quantity: quantity ?? null }),
  /** Collects what's waiting at the board. `itemsLeft`: copies that stayed
   * there because the bank was full (the coins come regardless). */
  marketCollect: () =>
    invoke<{
      coins: number;
      items: number;
      itemsLeft: number;
      newCurrency: number;
      inventory: Inventory;
    }>("market_collect"),
  /** What's for sale, cheapest first, 50 at a time; one item's only when
   * `itemId` is given. */
  /** Everyone's listings, or only those of `itemIds` (one item, or what a
   * search matched). */
  marketBrowse: (itemIds: string[] | null = null, offset = 0) =>
    invoke<{ listings: MarketListing[] }>("market_browse", { itemIds, offset }),
  /** The player's own listings, and what's waiting to be collected. */
  marketMine: () => invoke<MarketStall>("market_mine"),
  /** Eats one consumable from the bank, outside a boss fight (in one, the
   * Town server does it: see town/eat.ts). Rejects with the reason it
   * refused (already full, knocked out, none left). */
  eatItem: (itemId: string) =>
    invoke<{ heal: number; vitals: Vitals; inventory: Inventory }>("eat_item", {
      itemId,
    }),
  /** Manually collects one specific pending world drop by id. Resolves
   * `true` if it was collected, `false` if it no longer existed (e.g.
   * already collected by a racing Spirit Orb auto-collect). */
  /** Picks a ground drop up: in the bag at once (optimistically), then what
   * the server made of it. "gone": it wasn't there any more (most likely the
   * server's spirit took it, so it's in the bag); "bag-full": no room, it
   * stays on the ground. Rejects on a failed call (it stays on the ground). */
  collectDrop: (dropId: string) =>
    invoke<CollectOutcome>("collect_drop", { dropId }),
  /** Cash in the Crystal. `attunes` is the count the UI last saw, so a double
   * press pays out once. Items are in the bag on return; XP lands with the
   * next sync. */
  attuneCrystal: (attunes: number) =>
    invoke<AttuneCrystalReply>("attune_crystal", { attunes }),
  /** A step of the tutorial (lib/tutorial.ts): "charge" fills the first
   * resonance, "skip" leaves it, "restart" starts it over (dev builds). The
   * Crystal it leaves arrives in the app's state too. */
  tutorial: (action: TutorialAction) =>
    invoke<{ crystal: CrystalState }>("tutorial", { action }),
  /** Spend shards to grow the Crystal a tier. */
  upgradeCrystal: () =>
    invoke<
      | { ok: true; cost: number; crystal: CrystalState }
      | {
          ok: false;
          reason: "max-tier" | "not-enough-shards";
          crystal: CrystalState;
        }
    >("upgrade_crystal"),
  /** Dev-only: spawns a real, pickup-able world drop (Settings → Debug).
   * `diceOnly` narrows the pool to dice-type items — without it, a dice
   * item is realistic-odds (rare) but impractical to hit on demand. */
  spawnDebugDrop: (diceOnly = false) =>
    invoke<void>("spawn_debug_drop", { diceOnly }),

  fetchStoreProducts: () => invoke<StoreProduct[]>("fetch_store_products"),
  /** Catalog items sold for money. Empty when Stripe has none configured. */
  fetchPremiumItems: () => invoke<PremiumItem[]>("fetch_premium_items"),
  /**
   * Starts a purchase. Resolves `true` if Stripe Checkout was opened in the
   * system browser (balance updates once the webhook confirms payment —
   * refetch state after the user returns), or `false` if the server's
   * Stripe-less test-mode bypass fulfilled the order immediately (AppState
   * is already refreshed by the time this resolves).
   */
  startPurchase: (productId: string) =>
    invoke<boolean>("start_purchase", { productId }),

  tradeCreate: (targetCode: string) =>
    invoke<{ tradeId: string } | null>("trade_create", { targetCode }),
  tradeJoin: (tradeId: string) => invoke<boolean>("trade_join", { tradeId }),
  /** Sets your side of the trade: the specific copies to give (by id) and any
   * coins. The server snapshots each copy's level for the other player. */
  tradeOffer: (tradeId: string, offer: { units: string[]; currency: number }) =>
    invoke<boolean>("trade_offer", { tradeId, offer }),
  tradeLock: (tradeId: string) => invoke<boolean>("trade_lock", { tradeId }),
  tradeAccept: (tradeId: string) =>
    invoke<{ completed: boolean } | null>("trade_accept", { tradeId }),
  tradeCancel: (tradeId: string) =>
    invoke<boolean>("trade_cancel", { tradeId }),
  /** The trade as it stands. `withNames`: both parties' names too, which
   * can't change mid-trade, so they're asked for once. */
  tradePoll: (tradeId: string, withNames = true) =>
    invoke<TradeUpdate | null>("trade_poll", { tradeId, withNames }),
  fetchOngoingTrades: () =>
    invoke<{ trades: OngoingTrade[] }>("fetch_ongoing_trades"),

  /** Whether this system can capture its audio output (macOS 14.2+, or
   * Windows). False outside the app. */
  liveCaptureSupported: () =>
    isTauri()
      ? invoke<boolean>("live_capture_supported")
      : Promise.resolve(false),
  /** Start capturing system audio, replacing a running capture; batches
   * arrive about every 50 ms until `liveCaptureStop`. Rejects with the
   * reason (e.g. the permission prompt was left open). */
  liveCaptureStart: (onFrames: (f: LiveFrames) => void) => {
    // A Channel needs the Tauri runtime; outside the app this rejects like
    // any other failed start.
    if (!isTauri())
      return Promise.reject(new Error("Live capture needs the desktop app"));
    const channel = new Channel<LiveFrames>(onFrames);
    return invoke<LiveCaptureInfo>("live_capture_start", {
      onFrames: channel,
    });
  },
  liveCaptureStop: () =>
    isTauri() ? invoke<void>("live_capture_stop") : Promise.resolve(),

  /** The big window, on or off. Nothing outside the app (the sandboxes run
   * in a plain browser). */
  setWindowBig: (big: boolean) =>
    isTauri() ? invoke<void>("set_window_big", { big }) : Promise.resolve(),
  /** The player's pick of window size, for the app to open at next launch. */
  saveBigWindow: (big: boolean) =>
    isTauri() ? invoke<void>("save_big_window", { big }) : Promise.resolve(),
  /** Real OS full screen (macOS: the window's own Space, not just
   * maximised), on or off; useFullscreen follows the result. Nothing
   * outside the app. */
  setFullscreen: (on: boolean) =>
    isTauri()
      ? getCurrentWindow().setFullscreen(on).finally(refreshFullscreen)
      : Promise.resolve(),

  /** Float the window above all other windows. */
  setAlwaysOnTop: (on: boolean) => invoke<void>("set_always_on_top", { on }),
  getAlwaysOnTop: () => invoke<boolean>("get_always_on_top"),

  setListeningSources: (sources: ListeningSources) =>
    invoke<void>("set_listening_sources", { sources }),
  getListeningSources: () => invoke<ListeningSources>("get_listening_sources"),

  /** "Ghost mode" — pause all listening tracking (no XP, minutes, or now playing). */
  setGhostMode: (enabled: boolean) => {
    updateGhostModeCache(enabled);
    return invoke<void>("set_ghost_mode", { enabled });
  },
  getGhostMode: () =>
    invoke<boolean>("get_ghost_mode").then((enabled) => {
      updateGhostModeCache(enabled);
      return enabled;
    }),

  /** Live events, plus the next scheduled one of each type (`upcoming`,
   * titles and windows only — older servers omit it). */
  fetchActiveEvents: () =>
    invoke<{
      events: GameEvent[];
      upcoming?: GameEvent[];
      /** Everything on in the coming week (the bulletin board). */
      week?: GameEvent[];
    }>("fetch_active_events"),

  /** A signed pass into the multiplayer Town. Rejects with "off" when
   * multiplayer is switched off server-side. */
  fetchTownTicket: (map?: string) =>
    invoke<{
      ticket: string;
      url: string;
      exp: number;
      vitals?: Vitals;
      /** Who the Town's statue shows: each award's winner at the last
       * boss fight that had one (null: nobody's won it yet; older servers
       * omit it). */
      champions?: Record<
        ClassRole,
        { name: string; look: TownLook } | null
      > | null;
      /** For a room of your own (the Tower): which is yours. */
      instance?: string;
    }>("fetch_town_ticket", { map }),

  /** The herzie's health: `"vitals"` reads it, `"respawn"` brings a
   * knocked-out herzie back with half its health. */
  townVitals: (action: "vitals" | "respawn") =>
    invoke<{ vitals: Vitals }>("town_vitals", { action }),

  fetchPreviousHunt: () =>
    invoke<{ events: GameEvent[]; next: GameEvent | null }>(
      "fetch_previous_hunt",
    ),

  playHintAudio: (eventId: string, hintIndex: number) =>
    invoke<{ url: string; playsRemaining: number }>("play_hint_audio", {
      eventId,
      hintIndex,
    }),

  fetchLeaderboard: (board?: LeaderboardBoard) =>
    invoke<{ entries: LeaderboardEntry[] }>("fetch_leaderboard", { board }),

  // --- Bands (band.ts). Every action answers a BandReply: a refusal is
  // a value with the line to show, never a rejection. ---

  /** The whole band, for its window; null when the herzie has none. */
  bandView: () =>
    invoke<{ view: BandView | null }>("band_get", { path: "" }).then(
      (r) => r.view,
    ),
  /** The band's log, newest first; `warehouse`: only what went in and out
   * of the warehouse. */
  bandLog: (warehouse = false) =>
    invoke<{ entries: BandLogEntry[] }>("band_get", {
      path: warehouse ? "/log?warehouse=1" : "/log",
    }).then((r) => r.entries),
  /** What's wrong with a name and a tag, if anything: their shape, the
   * word filter, and whether another band has them. */
  bandCheck: (name: string, tag: string) =>
    invoke<{ nameError: string | null; tagError: string | null }>("band_post", {
      path: "/check",
      body: { name, tag },
    }),
  /** Takes a charter from Pepper: the name and tag are reserved. */
  bandCharter: (name: string, tag: string) =>
    invoke<BandReply>("band_post", {
      path: "/charter",
      body: { name, tag },
    }),
  /** Founds the band the herzie holds the charter of, for the fee. */
  bandFound: () =>
    invoke<BandReply<{ newCurrency: number }>>("band_post", {
      path: "/found",
      body: {},
    }),
  /** Invites a herzie, by name or by friend code. */
  bandInvite: (target: { name: string } | { friendCode: string }) =>
    invoke<BandReply<{ invite: BandOpenInvite }>>("band_post", {
      path: "/invite",
      body: target,
    }),
  bandInviteWithdraw: (inviteId: string) =>
    invoke<BandReply>("band_post", {
      path: "/invite/withdraw",
      body: { inviteId },
    }),
  /** Answers an invite: joins (or signs the charter), or declines. */
  bandInviteAnswer: (inviteId: string, accept: boolean) =>
    invoke<BandReply<{ joined: boolean }>>("band_post", {
      path: "/invite/answer",
      body: { inviteId, accept },
    }),
  /** Leaves the band. A charter's founder tears it up; a Kingpin alone
   * disbands (`disbanded`). */
  bandLeave: () =>
    invoke<BandReply<{ disbanded: boolean }>>("band_post", {
      path: "/leave",
      body: {},
    }),
  bandKick: (friendCode: string) =>
    invoke<BandReply>("band_post", { path: "/kick", body: { friendCode } }),
  bandSetRole: (friendCode: string, role: "executive" | "rookie") =>
    invoke<BandReply>("band_post", {
      path: "/role",
      body: { friendCode, role },
    }),
  /** The Kingpin hands the crown over, and becomes an Executive. */
  bandHandCrown: (friendCode: string) =>
    invoke<BandReply>("band_post", { path: "/crown", body: { friendCode } }),
  /** Claims the crown from a Kingpin who's been away (BandView.canClaim). */
  bandClaimCrown: () =>
    invoke<BandReply>("band_post", { path: "/claim", body: {} }),
  bandSetNotice: (notice: string) =>
    invoke<BandReply>("band_post", { path: "/notice", body: { notice } }),
  bandRename: (name: string, tag: string) =>
    invoke<BandReply<{ newCurrency: number }>>("band_post", {
      path: "/rename",
      body: { name, tag },
    }),
  /** Disbands the band; `name` is its name as the Kingpin typed it. */
  bandDisband: (name: string) =>
    invoke<BandReply>("band_post", { path: "/disband", body: { name } }),
  /** Who may invite this herzie to a band (Settings → Privacy). */
  bandSetInvitePref: (invites: BandInvitePref) =>
    invoke<BandReply>("band_post", { path: "/prefs", body: { invites } }),
  /** The warehouse, for its window; null when the herzie has no band. */
  bandWarehouse: () =>
    invoke<{ warehouse: WarehouseView | null }>("band_get", {
      path: "/warehouse",
    }).then((r) => r.warehouse),
  /** Puts copies from the bag into the warehouse: the one named, and for a
   * stack its twins. */
  bandDeposit: (unitId: string, quantity = 1) =>
    invoke<BandReply<{ warehouse: WarehouseView }>>("band_post", {
      path: "/warehouse/deposit",
      body: { unitId, quantity },
    }),
  /** Takes copies out of the warehouse into the bag. */
  bandWithdraw: (entryId: string, quantity = 1) =>
    invoke<BandReply<{ warehouse: WarehouseView }>>("band_post", {
      path: "/warehouse/withdraw",
      body: { entryId, quantity },
    }),
  /** The Kingpin opens the warehouse to Rookies, or closes it to them. */
  bandSetWarehouseOpen: (open: boolean) =>
    invoke<BandReply>("band_post", {
      path: "/warehouse/open",
      body: { open },
    }),
  /** Gives coins to the Town Hall: each is one band XP. */
  bandDonate: (amount: number) =>
    invoke<
      BandReply<{
        newCurrency: number;
        xp: number;
        leveled: boolean;
        donated: number;
        donatedToday: number;
      }>
    >("band_post", { path: "/donate", body: { amount } }),
  /** The Bands board: founded bands by level, the top 100. */
  fetchBandBoard: () =>
    invoke<{ entries: BandBoardEntry[] }>("fetch_leaderboard", {
      board: "bands",
    }).then((r) => r.entries),
  /** The word that the herzie's band is gone (AppState.band.gone) has
   * been shown. */
  ackBandGone: () => invoke<void>("ack_band_gone"),

  getAuthConfig: () =>
    invoke<{
      supabaseUrl: string;
      anonKey: string;
      accessToken: string;
      userId: string;
    } | null>("get_auth_config"),

  chatFetch: () => invoke<{ messages: ChatMessage[] } | null>("chat_fetch"),
  chatSend: (content: string, itemRefs: string[], userRefs: string[]) =>
    invoke<{ message: ChatMessage } | null>("chat_send", {
      content,
      itemRefs,
      userRefs,
    }),
  /** Append a message received over Realtime Broadcast to the shared state. */
  chatIngest: (message: ChatMessage) =>
    invoke<void>("chat_ingest", { message }),

  /**
   * Hand a trade request received over Realtime Broadcast to the backend, which
   * updates the shared state and fires the native notification. Idempotent —
   * deduped by trade id against the fallback poll and /sync.
   */
  tradeRequestIngest: (request: PendingTradeRequest) =>
    invoke<void>("trade_request_ingest", { request }),

  /** Open a URL in the system browser (WKWebView does not navigate external https). */
  openExternalUrl: (url: string) => invoke<void>("open_external_url", { url }),

  testNotification: () => invoke<void>("test_notification"),
  testActivity: () => invoke<void>("test_activity"),
  /** macOS only — raw MediaRemote JSON for debugging Now Playing detection. */
  debugMediaRemoteNowPlaying: () =>
    invoke<string | null>("debug_media_remote_now_playing"),
  quit: () => invoke<void>("quit"),

  /**
   * Deep-link payloads from notification clicks.
   *   - `"trade:<tradeId>"` — open TradeView and auto-join the trade
   *   - `"friends:requests"` — open FriendsView on the Requests tab
   *   - any other string — treated as an item ID, opens InventoryView focused on that item
   */
  onDeepLink: (cb: (payload: string) => void) => {
    let cancelled = false;
    const unlisten = listen<string>("deep-link", (event) => {
      if (!cancelled) cb(event.payload);
    });
    return () => {
      cancelled = true;
      unlisten.then((fn) => fn());
    };
  },

  onActivity: (cb: (message: string) => void) => {
    let cancelled = false;
    const unlisten = listen<string>("activity", (event) => {
      if (!cancelled) cb(event.payload);
    });
    return () => {
      cancelled = true;
      unlisten.then((fn) => fn());
    };
  },
};

// Ghost mode: a module-level cache + listener set keeps every hook in sync,
// without a Tauri event of its own for Settings' changes. It changes through
// herzies.setGhostMode, or from the tray menu, which emits "ghost-mode".
let ghostModeCache = false;
const ghostModeListeners = new Set<(enabled: boolean) => void>();

function updateGhostModeCache(enabled: boolean) {
  if (ghostModeCache === enabled) return;
  ghostModeCache = enabled;
  for (const listener of ghostModeListeners) listener(enabled);
}

/** Tracks "ghost mode" (listening tracking paused for privacy). */
export function useGhostMode(): boolean {
  const [enabled, setEnabled] = useState(ghostModeCache);
  useEffect(() => {
    ghostModeListeners.add(setEnabled);
    setEnabled(ghostModeCache);
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    if (isTauri()) {
      herzies.getGhostMode().catch(() => {});
      listen<boolean>("ghost-mode", (e) => updateGhostModeCache(e.payload))
        .then((u) => {
          if (cancelled) u();
          else unlisten = u;
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
      unlisten?.();
      ghostModeListeners.delete(setEnabled);
    };
  }, []);
  return enabled;
}

/** Closed to the menu bar (tray.rs's "window-visible"): one listener for
 * the app, read by every useWindowVisible. */
let windowShown = true;
/** Coming back from the menu bar: the window is up but the world is still
 * waking (its first frames can stall the page for a couple of seconds). */
let windowWaking = false;
let wakeTimer: ReturnType<typeof setTimeout> | undefined;
let wakeRaf = 0;
const shownListeners = new Set<() => void>();
const hiddenListeners = new Set<() => void>();
/** Runs `cb` the moment the window closes to the menu bar. */
export function onWindowHidden(cb: () => void): () => void {
  hiddenListeners.add(cb);
  return () => {
    hiddenListeners.delete(cb);
  };
}
const notifyShown = () => {
  for (const l of shownListeners) l();
};

/** Ends the wake once frames come steady again (or after a few seconds). */
function watchWake() {
  const began = performance.now();
  let last = began;
  let steady = 0;
  const tick = (now: number) => {
    steady = now - last < 40 ? steady + 1 : 0;
    last = now;
    if (steady >= 5 || now - began > 8000) {
      windowWaking = false;
      notifyShown();
      return;
    }
    wakeRaf = requestAnimationFrame(tick);
  };
  wakeRaf = requestAnimationFrame(tick);
}

/** Dev-only wake probe: what arrived while the page was hidden, and how
 * long the first frame took once it came back (see the log line on wake). */
export const probe = { stateUpdates: 0 };
if (import.meta.env.DEV && typeof document !== "undefined") {
  let hiddenAt = 0;
  let before = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      before = probe.stateUpdates;
      return;
    }
    if (!hiddenAt) return;
    const woke = performance.now();
    const hiddenSecs = Math.round((Date.now() - hiddenAt) / 1000);
    const pushes = probe.stateUpdates - before;
    requestAnimationFrame(() => {
      const frameMs = Math.round(performance.now() - woke);
      setTimeout(() => {
        console.info(
          `[wake] hidden ${hiddenSecs}s, ${pushes} state pushes while hidden, first frame +${frameMs}ms`,
        );
      }, 100);
    });
  });
}

/** Tells the backend whether the page is on screen, so it stops pushing
 * state at a suspended webview. */
function reportUiActive() {
  invoke<void>("set_ui_active", { active: !document.hidden }).catch(() => {});
}
if (isTauri() && typeof document !== "undefined") {
  document.addEventListener("visibilitychange", reportUiActive);
  reportUiActive();
}

if (isTauri()) {
  listen<boolean>("window-visible", (e) => {
    clearTimeout(wakeTimer);
    cancelAnimationFrame(wakeRaf);
    if (!e.payload) {
      windowShown = false;
      // Up before it's shown again: reopened, the window would otherwise
      // flash the world's last frame before the splash got painted.
      windowWaking = true;
      for (const cb of hiddenListeners) cb();
    } else if (!windowShown) {
      // Show the loading screen first, and only then let the Town and the
      // animations run: the stall would otherwise freeze the page before
      // the screen had painted.
      windowWaking = true;
      wakeTimer = setTimeout(() => {
        windowShown = true;
        notifyShown();
        watchWake();
      }, 150);
    }
    notifyShown();
  }).catch(() => {});
}

/** Whether the world is still waking after the window came back. */
export function useWindowWaking(): boolean {
  const [waking, setWaking] = useState(windowWaking);
  useEffect(() => {
    const update = () => setWaking(windowWaking);
    shownListeners.add(update);
    update();
    return () => {
      shownListeners.delete(update);
    };
  }, []);
  return waking;
}

/** Whether the window is on screen at all, now: not closed to the menu bar
 * (the app says so), minimised or covered (the browser does). */
export function windowVisibleNow(): boolean {
  return windowShown && (typeof document === "undefined" || !document.hidden);
}

/** Calls `cb` whenever the window may have come on screen or gone off it
 * (see windowVisibleNow): for what isn't React, like the game's sounds. */
export function onWindowVisibility(cb: () => void): () => void {
  shownListeners.add(cb);
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", cb);
  return () => {
    shownListeners.delete(cb);
    if (typeof document !== "undefined")
      document.removeEventListener("visibilitychange", cb);
  };
}

/**
 * Whether the window is on screen at all: false while it's closed to the
 * menu bar (the app says so), or minimised or covered (the browser does).
 * Animations and the Town run whenever it's visible, focused or not; only
 * polling waits for focus (useWindowFocused).
 */
export function useWindowVisible(): boolean {
  const read = windowVisibleNow;
  const [visible, setVisible] = useState(read);
  useEffect(() => {
    const update = () => setVisible(read());
    document.addEventListener("visibilitychange", update);
    shownListeners.add(update);
    update();
    return () => {
      document.removeEventListener("visibilitychange", update);
      shownListeners.delete(update);
    };
  }, []);
  return visible;
}

/** Whether the window's in full screen: one store for the app, read by
 * every useFullscreen. */
let fullscreenCache = false;
const fullscreenListeners = new Set<(on: boolean) => void>();
let fullscreenRecheck: ReturnType<typeof setTimeout> | undefined;
/** Went in or out since the webview last got the keyboard back. */
let fullscreenMoved = false;

/** Asks the window whether it's in full screen, now and once more after
 * macOS's slide into or out of its Space has settled: its last resize can
 * land before the window counts itself out (or in).
 *
 * Once settled after going in or out, the webview takes the keyboard back.
 * macOS only takes a titled, resizable window full screen, and ours is a
 * fixed size (its title bar invisible, tray.rs use_native_corners): tao
 * lends it that style on the way in and restores the old one once out (tao
 * `toggle_full_screen_async`, `restore_state_from_fullscreen`), and each
 * style change makes tao's own NSView first responder — detached since wry
 * put the WKWebView in its own parent view as the window's content. Every
 * key then went nowhere until Tab walked the window's key-view loop onto
 * the webview. The settled read comes 800 ms after the last resize, which
 * tao emits after both style changes. */
export function refreshFullscreen(): void {
  if (!isTauri()) return;
  const read = (settled: boolean) =>
    getCurrentWindow()
      .isFullscreen()
      .then((on) => {
        if (fullscreenCache !== on) {
          fullscreenCache = on;
          fullscreenMoved = true;
          for (const l of fullscreenListeners) l(on);
        }
        if (settled && fullscreenMoved) {
          fullscreenMoved = false;
          return getCurrentWebview().setFocus();
        }
      })
      .catch(() => {});
  read(false);
  clearTimeout(fullscreenRecheck);
  fullscreenRecheck = setTimeout(() => read(true), 800);
}
if (isTauri()) {
  // Going in or out resizes the window, whoever did it (the menu, or the
  // OS's own way out).
  getCurrentWindow()
    .onResized(refreshFullscreen)
    .catch(() => {});
  refreshFullscreen();
}

/** Whether the window's in real OS full screen (never in a plain browser). */
export function useFullscreen(): boolean {
  const [on, setOn] = useState(fullscreenCache);
  useEffect(() => {
    fullscreenListeners.add(setOn);
    setOn(fullscreenCache);
    return () => {
      fullscreenListeners.delete(setOn);
    };
  }, []);
  return on;
}

/** Whether the window has focus: one store and one Tauri listener for the
 * app, read by every useWindowFocused. Starts true until the window says. */
let focusedCache = true;
const focusedListeners = new Set<() => void>();
function setFocusedCache(on: boolean): void {
  if (focusedCache === on) return;
  focusedCache = on;
  for (const l of focusedListeners) l();
}
// Sandbox / Vite dev runs in a plain browser — no Tauri window APIs.
if (isTauri()) {
  const w = getCurrentWindow();
  w.onFocusChanged(({ payload }) => setFocusedCache(payload)).catch(() => {});
  w.isFocused()
    .then(setFocusedCache)
    .catch(() => {});
}
function subscribeFocused(l: () => void): () => void {
  focusedListeners.add(l);
  return () => {
    focusedListeners.delete(l);
  };
}

/**
 * Tracks whether the Tauri window currently has focus. Use it to pause
 * animation timers whenever the user isn't actively in the window — an
 * unpinned window auto-hides on blur, and a pinned one is sitting in the
 * background, so neither is worth burning CPU on.
 */
export function useWindowFocused(): boolean {
  return useSyncExternalStore(subscribeFocused, () => focusedCache);
}

export type UpdateInstallEvent =
  | { kind: "started"; contentLength: number | undefined }
  | { kind: "progress"; downloaded: number; total: number | undefined }
  | { kind: "finished" };

/**
 * Thin wrapper around @tauri-apps/plugin-updater. Returns the Update handle if
 * a newer version is available, or null if the app is current. Resolves to
 * null (instead of throwing) on transient network or signature errors so the
 * caller can decide whether to surface anything.
 */
export async function checkForUpdate(): Promise<Update | null> {
  try {
    return await check();
  } catch (err) {
    console.warn("Update check failed:", err);
    return null;
  }
}

/**
 * Whether this install can't update itself because the app bundle is on a
 * read-only volume (run straight from the DMG, or translocated by Gatekeeper
 * after being opened from Downloads). The fix is moving it to Applications.
 */
export async function isUpdateInstallBlocked(): Promise<boolean> {
  try {
    return await invoke<boolean>("app_on_read_only_volume");
  } catch {
    return false;
  }
}

/** Adapts the plugin's raw download events into cumulative-bytes progress. */
function trackDownloadProgress(
  onProgress?: (e: UpdateInstallEvent) => void,
): (event: DownloadEvent) => void {
  let downloaded = 0;
  let total: number | undefined;
  return (event) => {
    switch (event.event) {
      case "Started":
        total = event.data.contentLength;
        onProgress?.({ kind: "started", contentLength: total });
        break;
      case "Progress":
        downloaded += event.data.chunkLength;
        onProgress?.({ kind: "progress", downloaded, total });
        break;
      case "Finished":
        onProgress?.({ kind: "finished" });
        break;
    }
  };
}

/**
 * Silently downloads an update's bytes ahead of time so a later `installUpdate`
 * call can skip straight to install. Speculative/best-effort: this is meant to
 * run in the background before the user has asked to update, so callers
 * should log and swallow failures rather than surfacing them — the normal
 * checkForUpdate → installUpdate flow still works as a fallback.
 */
export async function downloadUpdate(
  update: Update,
  onProgress?: (e: UpdateInstallEvent) => void,
): Promise<void> {
  await update.download(trackDownloadProgress(onProgress));
}

/**
 * Install + relaunch. If `predownloaded` is true (a prior downloadUpdate call
 * on this same Update instance completed), installs directly for a
 * near-instant restart; otherwise downloads first. Streams progress through
 * onProgress so the caller can render a percentage. Throws if download/install
 * fails — the caller should surface the error.
 */
export async function installUpdate(
  update: Update,
  onProgress?: (e: UpdateInstallEvent) => void,
  predownloaded = false,
): Promise<void> {
  if (predownloaded) {
    await update.install();
  } else {
    await update.downloadAndInstall(trackDownloadProgress(onProgress));
  }
  // Best-effort: bill any unsynced listening time before restarting so less
  // (ideally nothing) is left for the next launch to catch up on. Safe to
  // ignore failures — pending minutes are persisted on the Rust side and
  // survive the relaunch either way.
  try {
    await invoke("flush_before_relaunch");
  } catch (err) {
    console.warn("flush_before_relaunch failed:", err);
  }
  await relaunch();
}
