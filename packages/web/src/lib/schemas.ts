import { DICE_COMBINE_MAX_TIMES } from "@herzies/shared";
import { z } from "zod";

// --- Shared helpers ---

const tradeIdBody = z.object({ tradeId: z.string().min(1) });

/** A unit id. guid, not uuid: zod's strict uuid rejects ids whose version bits
 * aren't RFC 4122, and all that matters here is that it parses as one. */
const unitId = z.guid();

// --- Schemas ---

export const registerHerzieSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(20)
    .regex(/^[a-zA-Z0-9 _-]+$/),
  appearance: z.record(z.string(), z.unknown()),
  friendCode: z.string().min(1),
});

/** Which herzie to play: its `Herzie.id`. */
export const switchHerzieSchema = z.object({ id: z.guid() });

/** Which herzie to delete, and its name as the player typed it. */
export const deleteHerzieSchema = z.object({
  id: z.guid(),
  confirmName: z.string(),
});

/** Which deleted herzie to bring back. */
export const restoreHerzieSchema = z.object({ id: z.guid() });

/** Giving up the account has to be asked for by name: a bare DELETE, sent by
 * mistake, does nothing. */
export const deleteAccountSchema = z.object({ confirm: z.literal("DELETE") });

export const updateMeSchema = z.object({
  shareListening: z.boolean(),
});

export const syncRequestSchema = z.object({
  nowPlaying: z
    .object({
      title: z.string(),
      artist: z.string(),
      genre: z.string().optional(),
      // Last.fm's remote artwork URL only — never the local system/data: URL,
      // which can be a multi-MB base64 blob unfit for DB storage or for other
      // viewers' clients to fetch. No `.url()` check: a malformed value here
      // should just mean no thumbnail, not a 400 that drops the whole sync
      // (and with it this tick's XP).
      albumArtUrl: z.string().max(500).optional(),
    })
    .nullable(),
  minutesListened: z.number().nonnegative().max(10),
  genres: z.array(z.string()).default([]),
});

/** Sell named copies. Older clients (which only knew item ids) send
 * `{itemId, quantity}` instead; the route resolves that to specific copies. */
export const sellItemSchema = z.union([
  z.object({ unitIds: z.array(unitId).min(1).max(500) }),
  z.object({
    itemId: z.string().min(1),
    quantity: z.number().int().min(1),
  }),
]);

export const buyItemSchema = z.object({
  itemId: z.string().min(1),
  quantity: z.number().int().min(1),
});

const equipAction = z.enum(["equip", "unequip"]);
/** Required when equipping a ground-category item. */
const equipSide = z.enum(["left", "right"]).optional();

/** Equip one named copy. `{itemId}` is the older client's spelling. */
export const equipItemSchema = z.union([
  z.object({ unitId, action: equipAction, side: equipSide }),
  z.object({
    itemId: z.string().min(1),
    action: equipAction,
    side: equipSide,
  }),
]);

/** Pick a class (once, from stage 2). Mirrors CLASS_IDS in @herzies/shared. */
export const chooseClassSchema = z.object({
  class: z.enum(["bard", "record_slinger", "percussionist"]),
});

/** A whole stat-point allocation (a reset is all zeros). The level limit is
 * allocate_stats's to enforce. */
const statPoint = z.number().int().min(0).max(100_000);
export const allocateStatsSchema = z.object({
  stamina: statPoint,
  sonicPower: statPoint,
  euphony: statPoint,
  // Absent from apps that predate Timing: none.
  timing: statPoint.default(0),
});

/** A title id (TITLES). Unknown and unearned ones are set_title's to refuse,
 * with a reason the app can show. */
const titleId = z.string().min(1).max(64);

/** Wear a title, or none (null). */
export const wearTitleSchema = z.object({
  title: titleId.nullable(),
});

/** Titles looked at in the Titles tab: their NEW pill goes. */
export const seenTitlesSchema = z.object({
  ids: z.array(titleId).max(100),
});

/** Switch to a loadout. Any number parses so that one that isn't 1 or 2 is
 * refused with the `invalid` reason (LoadoutRefusal), like the others. */
export const switchLoadoutSchema = z.object({
  loadout: z.number(),
});

/** Upgrade one named copy. `{targetItemId}` is the older client's spelling. */
export const upgradeItemSchema = z.union([
  z.object({
    diceItemId: z.string().min(1),
    targetUnitId: unitId,
    // Only honoured on a risky roll; ignored (never spent) on a safe one.
    protectionItemId: z.string().min(1).nullish(),
  }),
  z.object({
    diceItemId: z.string().min(1),
    targetItemId: z.string().min(1),
  }),
]);

/** The Void: combine Power Dice into the next one up, `times` over (one
 * if it doesn't say). */
export const combineDiceSchema = z.object({
  diceItemId: z.string().min(1).max(100),
  times: z.number().int().min(1).max(DICE_COMBINE_MAX_TIMES).optional(),
});

/** The Void: craft a Wilds instrument (a WILDS_RECIPES id). */
export const wildsCraftSchema = z.object({
  recipe: z.string().min(1).max(100),
});

export const createTradeSchema = z.object({
  targetFriendCode: z.string().min(1),
});

export const tradeIdSchema = tradeIdBody;

export const tradeOfferSchema = z.object({
  tradeId: z.string().min(1),
  // What you're giving: named copies (`units`), or — from a client that
  // predates them — a count per item id (`items`) that the route resolves to
  // copies. At least one of the two must be present, even if empty.
  offer: z
    .object({
      units: z.array(unitId).max(500).optional(),
      items: z.record(z.string(), z.number().int().min(1)).optional(),
      currency: z.number().int().nonnegative(),
    })
    .refine((o) => o.units !== undefined || o.items !== undefined, {
      message: "offer needs units or items",
    }),
});

export const friendCodePairSchema = z.object({
  myCode: z.string().min(1),
  theirCode: z.string().min(1),
});

export const friendRequestIdSchema = z.object({
  requestId: z.string().min(1),
});

export const claimEventSchema = z.object({
  eventId: z.string().min(1),
});

export const hintAudioPlaySchema = z.object({
  eventId: z.string().min(1),
  hintIndex: z.number().int().nonnegative(),
});

export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(1),
});

export const adminEventSchema = z.object({
  id: z.string().optional(),
  type: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  active: z.boolean().optional(),
  /** Series occurrences only: skipped occurrences never go live. */
  skipped: z.boolean().optional(),
  /** Series occurrences only: approve a curator's proposal. */
  approve: z.boolean().optional(),
  startsAt: z.string().min(1),
  endsAt: z.string().min(1),
  config: z.record(z.string(), z.unknown()).optional(),
});

export const adminEventSeriesSchema = z.object({
  id: z.string().optional(),
  type: z.enum(["song_hunt", "boss_fight", "merchant", "tower", "wilds"]),
  title: z.string().min(1),
  description: z.string().optional(),
  enabled: z.boolean().optional(),
  anchorAt: z.string().min(1),
  intervalDays: z.number().int().positive(),
  /** Every N calendar months instead of intervalDays (00120). */
  intervalMonths: z.number().int().positive().nullable().optional(),
  /** Null: back to back, each until the next starts (monthly only). */
  durationMinutes: z.number().int().positive().nullable(),
  until: z.string().nullable().optional(),
  configTemplate: z.record(z.string(), z.unknown()).optional(),
});

export const curatorSongHuntSchema = z.object({
  eventId: z.string().min(1),
  title: z.string().min(1).optional(),
  trackTitle: z.string().trim().min(1),
  trackArtist: z.string().trim().min(1),
  hints: z
    .array(
      z.object({
        text: z.string().trim().min(1),
        unlocksAt: z.string().min(1),
      }),
    )
    .min(1)
    .max(10),
});

export const songPoolEntrySchema = z.object({
  trackTitle: z.string().trim().min(1),
  trackArtist: z.string().trim().min(1),
  notes: z.string().optional(),
});

export const merchantBuySchema = z.object({
  eventId: z.string().min(1),
  itemId: z.string().min(1),
  quantity: z.number().int().min(1),
});

/** The most of one line a resident NPC sells at once (MAX_PER_BUY in the
 * desktop's MerchantPanel). */
const MAX_PER_BUY = 999;

export const bobokuBuySchema = z.object({
  itemId: z.string().min(1),
  quantity: z.number().int().min(1).max(MAX_PER_BUY),
});

export const medeaBuySchema = z.object({
  itemId: z.string().min(1),
  quantity: z.number().int().min(1).max(MAX_PER_BUY),
});

export const eatItemSchema = z.object({
  itemId: z.string().min(1),
});

export const adminItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  rarity: z.enum(["common", "uncommon", "rare", "legendary", "mythic"]),
  sellPrice: z.number().int().nonnegative().nullable().optional(),
  stackable: z.boolean().optional(),
  equipable: z.boolean().optional(),
  equipSlot: z
    .enum(["head", "face", "body", "scenery", "ground", "modifier"])
    .nullable()
    .optional(),
});

/** A recurring window for a multiplier (00005): these days, these hours. */
const multiplierScheduleSchema = z.object({
  days: z.array(z.number().int().min(0).max(6)).min(1),
  hourStart: z.number().int().min(0).max(23),
  hourEnd: z.number().int().min(1).max(24),
});

export const adminMultiplierSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  // Matches the table's check constraint.
  bonus: z.number().positive(),
  active: z.boolean().optional(),
  startsAt: z.string().min(1),
  endsAt: z.string().min(1),
  // An object, stored as jsonb — processSync reads `schedule.days` off it.
  // Omitted on an update leaves the stored schedule alone; null clears it.
  schedule: multiplierScheduleSchema.nullable().optional(),
});

export const adminXpBonusSchema = z.object({
  id: z.enum(["streak", "good_eye_sniper"]),
  enabled: z.boolean(),
  amount: z.number().positive(),
  cap: z.number().positive().nullable(),
});

export const checkoutSchema = z.object({
  productId: z.string().min(1),
});

export const grantItemSchema = z
  .object({
    itemId: z.string().min(1),
    herzieName: z.string().optional(),
    friendCode: z.string().optional(),
    quantity: z.number().int().positive().optional(),
  })
  .refine((d) => d.herzieName || d.friendCode, {
    message: "herzieName or friendCode is required",
  });

/** Parse request JSON with a Zod schema. Returns parsed data or a 400 Response. */
export async function parseBody<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<T | Response> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    const { NextResponse } = await import("next/server");
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const result = schema.safeParse(raw);
  if (!result.success) {
    const { NextResponse } = await import("next/server");
    return NextResponse.json(
      { error: result.error.issues[0].message },
      { status: 400 },
    );
  }

  return result.data;
}

/** Type guard: true if parseBody returned an error Response */
export function isParseError<T>(value: T | Response): value is Response {
  return value instanceof Response;
}

export const marketListSchema = z.object({
  unitId,
  price: z.number().int().min(1),
  /** Copies of a stackable item to list together (MARKET_MAX_STACK). */
  quantity: z.number().int().min(1).max(999).default(1),
});

export const marketListingSchema = z.object({
  listingId: z.guid(),
});

/** Buying off the board: `quantity` copies of a stack, or all of it. */
export const marketBuySchema = z.object({
  listingId: z.guid(),
  quantity: z.number().int().min(1).max(999).optional(),
});

// --- Bands (00196) ---

/** A band's name and tag: a charter, a rename, or a check of either. Only
 * that they're text: the routes answer what's wrong with them in the shared
 * validators' words. */
export const bandNameTagSchema = z.object({
  name: z.string().max(200),
  tag: z.string().max(200),
});

/** Who to invite: by name (typed in the band window) or by friend code
 * (the Town player menu, the profile card). */
export const bandInviteSchema = z
  .object({
    name: z.string().min(1).max(200).optional(),
    friendCode: z.string().min(1).max(200).optional(),
  })
  .refine((d) => d.name || d.friendCode, {
    message: "name or friendCode is required",
  });

export const bandInviteIdSchema = z.object({
  inviteId: z.guid(),
});

export const bandInviteAnswerSchema = z.object({
  inviteId: z.guid(),
  accept: z.boolean(),
});

/** A member the Kingpin acts on: a kick, or the crown handed over. */
export const bandMemberSchema = z.object({
  friendCode: z.string().min(1).max(200),
});

export const bandRoleSchema = z.object({
  friendCode: z.string().min(1).max(200),
  role: z.enum(["executive", "rookie"]),
});

export const bandNoticeSchema = z.object({
  notice: z.string().max(2000),
});

/** Disbanding: the band's name, typed out. */
export const bandDisbandSchema = z.object({
  name: z.string().max(200),
});

export const bandPrefsSchema = z.object({
  invites: z.enum(["everyone", "friends", "nobody"]),
});

export const bandDepositSchema = z.object({
  unitId,
  /** Copies of a stackable item to put in together. */
  quantity: z.number().int().min(1).max(999).optional(),
});

export const bandWithdrawSchema = z.object({
  entryId: z.guid(),
  /** Copies of a stack to take out; one when left out. */
  quantity: z.number().int().min(1).max(999).optional(),
});

export const bandWarehouseOpenSchema = z.object({
  open: z.boolean(),
});

/** Any whole number: band_donate answers the ones that aren't an amount. */
export const bandDonateSchema = z.object({
  amount: z.int32(),
});

export const adminBandSchema = z.object({
  /** The band's tag, or its name. */
  band: z.string().min(1).max(200),
  action: z.enum(["rename", "disband"]),
  name: z.string().max(200).optional(),
  tag: z.string().max(200).optional(),
});
