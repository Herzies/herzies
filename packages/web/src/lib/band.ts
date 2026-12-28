import {
  BAND,
  type BandSync,
  bandSyncFromRow,
  type ProfileBand,
} from "@herzies/shared";
import { NextResponse } from "next/server";
import type { createAdminClient } from "@/lib/supabase-admin";

type Admin = ReturnType<typeof createAdminClient>;

/** Every reason a band RPC (00196) or a band route refuses, as the routes
 * answer it. `error` is what the app shows, as it is. The numbers come from
 * BAND, so the copy can't drift from the rule. */
const REASONS: Record<string, { status: number; error: string }> = {
  "not-found": { status: 404, error: "Herzie not found" },
  "no-band": { status: 409, error: "You're not in a band" },
  "in-band": { status: 409, error: "You're already in a band" },
  member: { status: 409, error: "They're already in your band" },
  level: {
    status: 400,
    error: `You need to be level ${BAND.foundLevel} to form a band`,
  },
  cooldown: { status: 409, error: "You left a band less than a day ago" },
  "name-taken": { status: 409, error: "That name is taken" },
  "tag-taken": { status: 409, error: "That tag is taken" },
  invalid: { status: 400, error: "That isn't valid" },
  "name-mismatch": { status: 400, error: "That isn't the band's name" },
  founded: { status: 409, error: "The band is already founded" },
  rank: { status: 403, error: "Your rank can't do that" },
  signatures: { status: 409, error: "The charter needs more signatures" },
  "insufficient-funds": { status: 400, error: "Not enough currency" },
  self: { status: 400, error: "That's you" },
  "not-accepting": {
    status: 409,
    error: "They aren't accepting band invites",
  },
  "already-invited": {
    status: 409,
    error: "They already have an invite from your band",
  },
  "declined-recently": { status: 409, error: "They declined not long ago" },
  full: { status: 409, error: "The band is full" },
  "too-many-invites": {
    status: 409,
    error: "Your band has too many open invites",
  },
  gone: { status: 409, error: "That invite is no longer open" },
  wilds: {
    status: 409,
    error: "You can't leave a band while you're on the Wilds",
  },
  kingpin: { status: 409, error: "Hand over the crown or disband first" },
  warehouse: { status: 409, error: "Empty the warehouse first" },
  "not-member": { status: 404, error: "They're not in your band" },
  same: { status: 400, error: "Nothing to change" },
  charter: { status: 409, error: "The band isn't founded yet" },
  "not-yours": { status: 409, error: "The crown isn't yours to claim" },
  "too-soon": {
    status: 409,
    error: `A band can be renamed once every ${BAND.renameDays} days`,
  },
  "not-owned": { status: 404, error: "That isn't yours" },
  equipped: { status: 400, error: "Take it off first" },
  held: { status: 400, error: "That's in your other loadout" },
  "bad-quantity": { status: 400, error: "Invalid quantity" },
  "not-stackable": { status: 400, error: "That one goes a copy at a time" },
  "not-enough": { status: 400, error: "You don't have that many" },
  "too-new": {
    status: 403,
    error: `New Rookies wait ${BAND.rookieWaitDays} days before taking from the warehouse`,
  },
  "not-that-many": { status: 409, error: "There aren't that many left" },
  "bag-full": { status: 409, error: "Your bag is full" },
  "bad-amount": { status: 400, error: "Invalid amount" },
  cap: {
    status: 409,
    error: `You can give ${BAND.donateDailyCap.toLocaleString("en-US")} coins a day`,
  },
};

/** No herzie answers to the name or friend code a route was given. */
const NO_SUCH_HERZIE = "No herzie by that name";

/** Where the same reason means something else: the copy a route answers it
 * with instead. */
const OVERRIDES = {
  // The RPC's not-found and in-band are about the herzie invited.
  invite: {
    "not-found": NO_SUCH_HERZIE,
    "in-band": "They're already in a band",
  },
  kick: { wilds: "They're on the Wilds. Wait until they're back" },
  disband: {
    wilds: "Some of your band is on the Wilds. Wait until they're back",
  },
  deposit: { full: "The warehouse is full" },
  withdraw: { gone: "That's no longer in the warehouse" },
  admin: { "not-found": "No band by that name or tag" },
} satisfies Record<string, Record<string, string>>;

export type BandRoute = keyof typeof OVERRIDES;

/** What a band RPC answers when it refuses. */
export interface BandRefused {
  ok?: boolean;
  reason?: string;
  until?: string;
  need?: number;
  left?: number;
}

/**
 * The response for a refusal: `{ error, reason }` with the reason's status,
 * and the RPC's `until`, `need` and `left` passed through when it gave them.
 * `error` overrides the map's copy (a validator's message, say).
 */
export function bandRefusal(
  refused: BandRefused | null | undefined,
  fallback: string,
  route?: BandRoute,
  error?: string,
) {
  const reason = refused?.reason;
  const known = REASONS[reason ?? ""];
  const overrides: Record<string, string> = route ? OVERRIDES[route] : {};
  return NextResponse.json(
    {
      error: error ?? overrides[reason ?? ""] ?? known?.error ?? fallback,
      reason,
      ...(refused?.until != null && { until: refused.until }),
      ...(refused?.need != null && { need: refused.need }),
      ...(refused?.left != null && { left: refused.left }),
    },
    { status: known?.status ?? 400 },
  );
}

/** A name, tag or notice the shared validators turned down: their message
 * is the copy. */
export function bandInvalid(message: string) {
  return bandRefusal({ reason: "invalid" }, message, undefined, message);
}

/** The herzie a route was told to act on doesn't exist. */
export function noSuchHerzie() {
  return bandRefusal(
    { reason: "not-found" },
    NO_SUCH_HERZIE,
    undefined,
    NO_SUCH_HERZIE,
  );
}

/**
 * Calls a band RPC. Answers its result when it's `{ ok: true, … }`, and
 * otherwise the response to send: the refusal, or a 500 with `fallback`
 * when the call itself failed.
 */
export async function bandRpc<T extends object = Record<never, never>>(
  admin: Admin,
  fn: string,
  args: Record<string, unknown>,
  fallback: string,
  route?: BandRoute,
): Promise<({ ok: true } & T) | NextResponse> {
  const { data, error } = await admin.rpc(fn, args);
  if (error) {
    return NextResponse.json({ error: fallback }, { status: 500 });
  }
  const result = data as (BandRefused & Partial<T>) | null;
  if (!result?.ok) return bandRefusal(result, fallback, route);
  return result as { ok: true } & T;
}

/** A herzie's band as a route's answer carries it (band_sync, 00196), or
 * undefined when it couldn't be read: a client keeps what it has. Without
 * `gone`: that word is the sync's alone to hand over, once, and an answer
 * that carried it too would tell the app twice. */
export async function loadBandSync(
  admin: Admin,
  userId: string,
): Promise<Omit<BandSync, "gone"> | undefined> {
  const { data, error } = await admin.rpc("band_sync", { p_user: userId });
  const sync = error ? undefined : bandSyncFromRow(data);
  if (!sync) return undefined;
  const { gone: _, ...band } = sync;
  return band;
}

/** A band route's 200: what it has to say, and the caller's band as it is
 * now, so the app needn't wait for its next sync. */
export async function bandOk(
  admin: Admin,
  userId: string,
  body: Record<string, unknown> = {},
) {
  return NextResponse.json({
    ...body,
    band: await loadBandSync(admin, userId),
  });
}

/** The herzie with this friend code, as a user id; null when there's none. */
export async function userIdByFriendCode(
  admin: Admin,
  friendCode: string,
): Promise<string | null> {
  const { data } = await admin
    .from("herzies")
    .select("user_id")
    .eq("friend_code", friendCode.trim().toUpperCase())
    .is("deleted_at", null)
    .maybeSingle();
  return (data?.user_id as string | undefined) ?? null;
}

/** The herzie with this name, ignoring case (names are unique that way), as
 * a user id; null when there's none. */
export async function userIdByName(
  admin: Admin,
  name: string,
): Promise<string | null> {
  const { data } = await admin
    .from("herzies")
    .select("user_id")
    .ilike("name", likeLiteral(name.trim()))
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();
  return (data?.user_id as string | undefined) ?? null;
}

/** `text` as a LIKE pattern that matches only itself: names may hold an
 * underscore, which LIKE would read as "any character". */
export function likeLiteral(text: string): string {
  return text.replace(/[\\%_]/g, "\\$&");
}

/** The founded bands of these herzies, by user id (bands_of, 00196): one
 * call for a whole list. A herzie in none, or holding a charter, is absent. */
export async function loadBandsOf(
  admin: Admin,
  userIds: string[],
): Promise<Map<string, ProfileBand>> {
  const bands = new Map<string, ProfileBand>();
  if (userIds.length === 0) return bands;
  const { data } = await admin.rpc("bands_of", { p_users: userIds });
  for (const row of (data ?? []) as {
    user_id: string;
    band: ProfileBand;
  }[]) {
    bands.set(row.user_id, row.band);
  }
  return bands;
}
