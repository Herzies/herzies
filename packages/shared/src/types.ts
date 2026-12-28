import type { BandSync, ProfileBand } from "./band.js";
import type { ClassRole, HerzieClass } from "./classes.js";
import type { CrystalState } from "./crystal.js";
import type { Equipped, HerzieStats, ItemUnit } from "./items.js";
import type { LoadoutState } from "./loadouts.js";
import type { SkillId } from "./skills.js";
import type { StatPoints } from "./stats.js";

export interface HerzieAppearance {
  headIndex: number;
  eyesIndex: number;
  mouthIndex: number;
  accessoryIndex: number;
  limbsIndex: number;
  bodyIndex: number;
  legsIndex: number;
  colorScheme: ColorScheme;
}

export type ColorScheme =
  | "pink"
  | "blue"
  | "green"
  | "purple"
  | "orange"
  | "yellow"
  | "cyan"
  | "red";

export type Stage = 1 | 2 | 3;

export interface Herzie {
  id: string;
  name: string;
  createdAt: string;

  appearance: HerzieAppearance;

  // Progression
  xp: number;
  level: number;
  stage: Stage;
  /** Picked once at stage 2 (classes.ts); null until then. Set only by
   * choose_class — sync never writes it. Absent from an older server. */
  class?: HerzieClass | null;
  /** Stat points spent (stats.ts). Set only by allocate_stats — sync never
   * writes them. Absent from an older server. */
  statPoints?: StatPoints;
  /** The title it wears (titles.ts), or null for none. Set only by
   * set_title — sync never writes it. Absent from an older server. */
  title?: string | null;

  // Music stats
  totalMinutesListened: number;
  genreMinutes: Record<string, number>;

  // Social
  friendCode: string;
  friendCodes: string[];

  // Craving
  lastCravingDate: string;
  lastCravingGenre: string;

  // Streaks
  streakDays: number;
  streakLastDate: string | null;

  // Economy
  currency: number;

  // Privacy
  /** "Share what you're listening to" in Settings. When off, friends see
   * that this herzie is listening but not what, and none of its history.
   * Absent from a server that predates the setting, which means on. */
  shareListening?: boolean;
}

export interface HerzieProfile {
  name: string;
  friendCode: string;
  globalRank?: number;
  globalTotal?: number;
  stage: number;
  level: number;
  currency?: number;
  appearance?: HerzieAppearance;
  topArtists?: { name: string; plays: number }[];
  equipped?: Equipped;
  /** What the equipped items (and their dice upgrades) add up to — see
   * getHerzieStats. Public game data, so present whether or not the viewer is
   * a friend. Absent from a server, or a cache, that predates it; clients fall
   * back to summing `equipped` themselves (which misses upgrades). */
  stats?: HerzieStats;
  nowPlaying?: { title: string; artist: string; albumArtUrl?: string } | null;
  lastPlayed?: {
    title: string;
    artist: string;
    listenedAt: string;
    albumArtUrl?: string;
  } | null;
  songHuntWins?: number;
  /** The title it wears (titles.ts), if any. */
  title?: string | null;
  /** Set (true) when this is a friend who keeps their listening private:
   * nowPlaying, lastPlayed and topArtists are withheld, and only
   * `isListening` says whether they're playing something right now. */
  listeningHidden?: boolean;
  isListening?: boolean;
  /** Its band, once founded (band.ts): what anyone may see of it. Absent
   * when it has none, and from a server that predates bands. */
  band?: ProfileBand;
}

// --- Game Server API types ---

/** Client → Server: heartbeat sync payload */
export interface SyncRequest {
  nowPlaying: {
    title: string;
    artist: string;
    genre?: string;
    albumArtUrl?: string;
  } | null;
  /** Minutes listened since last sync */
  minutesListened: number;
  /** Raw genre strings from the music player */
  genres: string[];
}

/** Server → Client: sync response */
export interface SyncResponse {
  herzie: Herzie;
  /** Event notifications triggered by this sync */
  notifications: EventNotification[];
  /** Active multipliers (server-authoritative, includes both time-based and admin-managed) */
  multipliers: ActiveMultiplier[];
  /** Pending trade request from another player */
  pendingTradeRequest?: PendingTradeRequest;
  /** Newest incoming friend request you haven't responded to (drives the overlay + notification) */
  pendingFriendRequest?: PendingFriendRequest;
  /** Friend requests sent to you that are still pending */
  incomingFriendRequests: FriendRequestSummary[];
  /** Friend requests you sent that are still pending */
  outgoingFriendRequests: FriendRequestSummary[];
  /** World drops waiting to be collected. Each persists until collected (no
   * expiry) — any number can be pending at once. */
  pendingDrops: PendingDrop[];
  /** A worn spirit left a landed drop on the ground for want of bank room —
   * what the desktop's "Inventory full" notification goes by. */
  pickupBlocked: boolean;
  /** Every owned copy of every item, each with its own upgrade level and worn
   * slot. The source of truth: `inventory`, `equipped` and `itemUpgrades`
   * below are derived from these and only remain for clients that predate
   * them. Omitted when they couldn't be read — a client keeps what it has
   * rather than treating that as an empty inventory. */
  units?: ItemUnit[];
  /** Authoritative inventory. Carried here so clients get it on the regular
   * sync cadence instead of re-fetching /inventory after every mutation: the
   * herzies row is already loaded to build this response, so including it
   * costs no extra query. Reflects any grants or Spirit Orb auto-collects
   * this same sync performed. */
  inventory: Inventory;
  /** Authoritative equip state, carried for the same reason as `inventory`. */
  equipped: Equipped;
  /** Dice-upgrade levels (itemId -> 0-3), carried for the same reason as
   * `inventory` — see applyItemUpgrade / MAX_ITEM_UPGRADE_LEVEL. */
  itemUpgrades: Record<string, number>;
  /** Inventory Expansions the player owns — see `bankCapacity`. Optional so a
   * client built against an older server still typechecks; absent means none. */
  bankExpansions?: number;
  /** The herzie's class skills, once it has a class. Absent from an older
   * server, or before a class is chosen. */
  skills?: HerzieSkill[];
  /** The Crystal (00140). Absent from an older server. */
  crystal?: CrystalState;
  /** Titles (titles.ts ids) earned since the last sync, in catalog order:
   * each is handed over once, for the "title earned" toast. Absent from an
   * older server. */
  newTitles?: string[];
  /** The loadouts (loadouts.ts). Absent from an older server. */
  loadouts?: LoadoutState;
  /** The herzie's band, the invites waiting for it and who may invite it
   * (band.ts). Absent from an older server. */
  band?: BandSync;
}

/** One skill a herzie knows (public.herzie_skills). */
export interface HerzieSkill {
  skillId: SkillId;
  level: number;
  /** Cumulative skill XP. */
  xp: number;
}

/** Notification that another player wants to trade */
export interface PendingTradeRequest {
  tradeId: string;
  fromName: string;
  fromFriendCode: string;
}

/** A world drop waiting to be collected — removed from the list once picked
 * up (manually, by id, or automatically by an equipped Spirit Orb). */
export interface PendingDrop {
  id: string;
  itemId: string;
  droppedAt: string;
  /** It lies on the Wilds (a cache's loot, or listened for there): shown
   * and picked up only there, and gone once their event is over. */
  wilds?: boolean;
  /** The level it came upgraded to (DROP_UPGRADE_ODDS), and the copy it
   * turns into once picked up has. Absent at +0. */
  upgradeLevel?: number;
}

/** Notification that another player wants to be your friend */
export interface PendingFriendRequest {
  requestId: string;
  fromName: string;
  fromFriendCode: string;
}

/** A pending friend request (incoming or outgoing) */
export interface FriendRequestSummary {
  requestId: string;
  friendCode: string;
  name: string;
  createdAt: string;
}

/** A result from searching for a herzie to befriend */
export interface FriendSearchResult {
  friendCode: string;
  name: string;
  level: number;
  relationship: "none" | "friends" | "pending_sent" | "pending_received";
}

/** A multiplier that boosts XP gain */
export interface ActiveMultiplier {
  name: string;
  /** Bonus as a fraction, e.g. 1.0 = +100%, 0.2 = +20% */
  bonus: number;
}

export interface EventNotification {
  type: "item_granted" | "event_complete" | "info";
  title: string;
  message: string;
  itemId?: string;
  quantity?: number;
  /** When true, the desktop client logs this in the activity feed only and skips the native OS popup. */
  logOnly?: boolean;
}

/** A game event (secret track challenge, etc.) */
export interface GameEvent {
  id: string;
  type: string;
  title: string;
  description: string | null;
  active: boolean;
  startsAt: string;
  endsAt: string;
  config: Record<string, unknown>;
}

/** Secret track event config shape */
export interface SecretTrackConfig {
  trackTitle: string;
  trackArtist: string;
  rewardItemId: string;
  maxClaims: number;
}

export interface SongHuntHint {
  text: string;
  /** ISO date string — hint becomes readable after this time (UTC) */
  unlocksAt: string;
  /**
   * Storage object key of an optional audio snippet attached to this hint
   * (in the private `hint-audio` bucket). Never sent to clients directly —
   * only used server-side to resolve playback via /api/events/hint-audio/play.
   */
  audioKey?: string;
}

/** Audio playback state for a hint, as seen by a specific user (server-computed). */
export interface SongHuntHintAudioState {
  hasAudio: true;
  playsRemaining: number;
}

export interface SongHuntConfig {
  trackTitle: string;
  trackArtist: string;
  rewardItemId: string;
  maxClaims: number;
  hints: SongHuntHint[];
}

export interface SongHuntFinder {
  name: string;
  claimedAt: string;
}

/**
 * A pool of items a boss fight pays out, on top of its rewardItemId and the
 * random rolls (settle_boss_fight, 00124_boss_reward_pools.sql):
 * - "all": everyone still in when the boss falls gets every item;
 * - "chance": everyone still in has `chance`% of getting one of them,
 *   picked evenly (30% over three items is 10% each), never more.
 */
export interface BossRewardPool {
  itemIds: string[];
  mode: "all" | "chance";
  /** Percent, 0–100 ("chance" only). */
  chance?: number;
}

/** Boss fight config as stored in `events.config`. */
export interface BossFightConfig {
  /** No longer used: the boss hates all music (it was one genre per phase).
   * Older events and the series templates still carry it. */
  hatedGenres?: Genre[];
  /** What everyone still in the fight when the boss falls gets. */
  rewardItemId: string;
  /** More rewards, each pool paid as its mode says. */
  rewardPools?: BossRewardPool[];
  /** No longer paid (00122: everyone still in is paid alike); kept so old
   * events still read. */
  topRewardItemId?: string;
  topCount?: number;
  /** The boss's health before the roster locks (a placeholder since 00122:
   * the lock sets it from the roster). */
  maxHp: number;
  /** Health per herzie in the roster (see bossMaxHp); default
   * BOSS_HP_PER_PLAYER. */
  hpPerPlayer?: number;
  /** How strong its minions are, as a Tower floor; default MINION_FLOOR. */
  minionFloor?: number;
}

/**
 * Damage a listen deals to a boss, per billed minute, whichever hated genre it
 * matches. `processSync` multiplies billed minutes by this and the desktop
 * shows it on the red genre pills, so the tooltip cannot disagree with the
 * fight.
 */
export const BOSS_DAMAGE_PER_MINUTE = 1;

/** For apps from before awards: a place on a boss's old board. Always
 * sent empty now (BossFightView.topDealers), so their board says nobody's
 * hurt it rather than breaking. */
export interface BossDamageDealer {
  name: string;
  damage: number;
  heal?: number;
  rank: number;
}

/** Who's leading one award on a boss's card (pickAwardWinners, as the
 * fight stands): the herzie's name and its share of the role's points. */
export interface BossAwardLeader {
  role: ClassRole;
  name: string;
  /** 0–1. */
  share: number;
}

/**
 * What a client actually receives for a boss_fight event. Live HP and the
 * leaderboard are read server-side and projected in — clients cannot read
 * `events`, `boss_state` or `boss_damage` directly (00016, 00073).
 */
export interface BossFightView {
  hatedGenres: Genre[];
  /** What everyone who dealt damage gets — shown from the start. Optional
   * only for an event whose config has none. */
  rewardItemId?: string;
  /** The event's reward pools (older servers omit them). */
  rewardPools?: BossRewardPool[];
  topRewardItemId?: string;
  topCount: number;
  hp: number;
  maxHp: number;
  killed: boolean;
  escaped: boolean;
  /** Each award's leader, in AWARD_ROLES order; a role nobody's played
   * yet is left out (older servers omit it). */
  awards?: BossAwardLeader[];
  /** The requesting user's own place (see AwardMine): its role, rank, and
   * how many are in that role's ranking; null if they've done nothing. */
  yourAward?: { role: ClassRole; rank: number; of: number } | null;
  /** For apps from before awards: always empty, 0 and null. */
  topDealers: BossDamageDealer[];
  yourDamage: number;
  yourHeal?: number;
  yourRank: number | null;
}

/** Display name of the NPC behind `merchant` events. */
export const MERCHANT_NAME = "Good ol' George";

/** One line of George's stock, as stored in `events.config.stock`. */
export interface MerchantStockEntry {
  itemId: string;
  /** Coins per unit. */
  price: number;
  /** Max units one player can buy during this visit; absent = unlimited. */
  perPlayerLimit?: number | null;
  /** Units available to everyone combined; absent = unlimited. */
  totalStock?: number | null;
}

/** Merchant (Good ol' George) event config as stored in `events.config`. */
export interface MerchantConfig {
  stock: MerchantStockEntry[];
}

/** One stock line as a client sees it, with live counts projected in. */
export interface MerchantStockView {
  itemId: string;
  price: number;
  perPlayerLimit: number | null;
  totalStock: number | null;
  /** Units left for everyone; null when there is no total cap. */
  remaining: number | null;
  /** How many the requesting player has bought during this visit. */
  yourBought: number;
}

export interface MerchantView {
  stock: MerchantStockView[];
}

/** Display name of the NPC behind `treat_trader` events: the Halloween
 * vampire, who sells for Treats rather than coins. */
export const TREAT_TRADER_NAME = "Nandor the Treatless";

/** The item a treat_trader is paid in (the Treat; its id predates the rename). */
export const TREAT_ITEM_ID = "trick-or-treat";

/** A treat_trader event's config: George's shape, priced in treats. Its
 * client view is a MerchantView. */
export type TreatTraderConfig = MerchantConfig;

export const GENRES = [
  "pop",
  "rock",
  "hip-hop",
  "electronic",
  "jazz",
  "classical",
  "r&b",
  "country",
  "metal",
  "indie",
  "latin",
  "folk",
  "blues",
  "punk",
  "soul",
] as const;

export type Genre = (typeof GENRES)[number];

// --- Inventory & Economy types ---

/** Inventory as a map of item ID to quantity */
export type Inventory = Record<string, number>;

/** One copy in a trade offer, snapshotted with what the other side needs to
 * judge it — its level — so they can see "+3 Box of Boom" before accepting
 * without a live look into the offerer's inventory. */
export interface OfferedUnit {
  unitId: string;
  itemId: string;
  upgradeLevel: number;
}

/** One side of a trade offer. */
export interface TradeOffer {
  /** The copies being given. Absent on an offer made before copies existed. */
  units?: OfferedUnit[];
  /** The same offer counted by item id — the only thing an offer from before
   * copies existed has, and still filled in for clients that read only this. */
  items: Record<string, number>;
  currency: number;
}

export type TradeState =
  | "pending"
  | "active"
  | "initiator_locked"
  | "target_locked"
  | "both_locked"
  | "completed"
  | "cancelled";

/** A purchasable currency pack in the store. */
export interface StoreProduct {
  id: string;
  name: string;
  description: string | null;
  currencyAmount: number;
  priceNokOre: number;
}

/**
 * A catalog item sold for real money rather than coins.
 *
 * Carries no name, art or description: the client already has all of that in
 * its own item catalog under `itemId`, and duplicating it here would create a
 * second copy to drift out of sync. Stripe owns the price, the catalog owns
 * the presentation, and `itemId` is the join.
 *
 * The one exception is the Inventory Expansion, which is not a catalog item:
 * it arrives with `itemId === BANK_EXPANSION.id` and its presentation comes
 * from the `BANK_EXPANSION` constant instead. A client that finds `itemId` in
 * neither place should ignore the listing.
 */
export interface PremiumItem {
  itemId: string;
  priceId: string;
  /** Minor units of `currency` (e.g. 3900 = 39.00). Never assumed to be NOK. */
  amount: number;
  /** ISO 4217 code, lowercase, as Stripe returns it. */
  currency: string;
}

export interface Trade {
  id: string;
  initiatorId: string;
  targetId: string;
  initiatorName: string;
  targetName: string;
  initiatorOffer: TradeOffer;
  targetOffer: TradeOffer;
  state: TradeState;
  initiatorAccepted: boolean;
  targetAccepted: boolean;
  createdAt: string;
  expiresAt: string;
  /** Bumped by the database on every change (00157), so a newer picture of
   * the trade can be told from an older one. Absent from older servers. */
  version?: number;
}

/** A trade as polled without names, or as broadcast on each change: the
 * names are asked for once, since they can't change mid-trade. */
export type TradeUpdate = Omit<Trade, "initiatorName" | "targetName"> &
  Partial<Pick<Trade, "initiatorName" | "targetName">>;
