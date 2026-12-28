/**
 * What the band integration tests share: players, the band routes as
 * one-line calls, and bands built through those routes.
 *
 * Requires: `npx supabase start`
 */
import {
  BAND,
  type BandSync,
  bandSyncFromRow,
  validateBandTag,
} from "@herzies/shared";
import { expect } from "vitest";
import { POST as charterRoute } from "@/app/api/band/charter/route";
import { POST as checkRoute } from "@/app/api/band/check/route";
import { POST as claimRoute } from "@/app/api/band/claim/route";
import { POST as crownRoute } from "@/app/api/band/crown/route";
import { POST as disbandRoute } from "@/app/api/band/disband/route";
import { POST as donateRoute } from "@/app/api/band/donate/route";
import { POST as foundRoute } from "@/app/api/band/found/route";
import { POST as answerRoute } from "@/app/api/band/invite/answer/route";
import { POST as inviteRoute } from "@/app/api/band/invite/route";
import { POST as withdrawInviteRoute } from "@/app/api/band/invite/withdraw/route";
import { POST as kickRoute } from "@/app/api/band/kick/route";
import { POST as leaveRoute } from "@/app/api/band/leave/route";
import { GET as logRoute } from "@/app/api/band/log/route";
import { POST as noticeRoute } from "@/app/api/band/notice/route";
import { POST as prefsRoute } from "@/app/api/band/prefs/route";
import { POST as renameRoute } from "@/app/api/band/rename/route";
import { POST as roleRoute } from "@/app/api/band/role/route";
import { GET as viewRoute } from "@/app/api/band/route";
import { POST as depositRoute } from "@/app/api/band/warehouse/deposit/route";
import { POST as openRoute } from "@/app/api/band/warehouse/open/route";
import { GET as warehouseRoute } from "@/app/api/band/warehouse/route";
import { POST as takeRoute } from "@/app/api/band/warehouse/withdraw/route";
import {
  authenticatedRequest,
  createTestHerzie,
  createTestUser,
  getAdminClient,
  type InventorySpec,
} from "./integration-helpers";

export const DAY_MS = 86_400_000;

export interface Player {
  userId: string;
  accessToken: string;
  name: string;
  friendCode: string;
}

type Handler = (request: Request) => Promise<Response>;

// Both answer a route's status and its JSON, which a test reads as it comes.

export async function post(
  handler: Handler,
  path: string,
  player: Player,
  body: unknown = {},
) {
  const res = await handler(
    authenticatedRequest(path, player.accessToken, body),
  );
  return { status: res.status, body: await res.json() };
}

export async function get(handler: Handler, path: string, player: Player) {
  const res = await handler(
    authenticatedRequest(path, player.accessToken, undefined, "GET"),
  );
  return { status: res.status, body: await res.json() };
}

/** A herzie with nothing in its bag unless given. */
export async function player(
  opts: {
    level?: number;
    currency?: number;
    inventory?: InventorySpec;
    extra?: Record<string, unknown>;
  } = {},
): Promise<Player> {
  const user = await createTestUser();
  const herzie = await createTestHerzie(user.userId, {
    level: opts.level ?? 1,
    currency: opts.currency ?? 0,
    inventory_v2: opts.inventory ?? {},
    ...opts.extra,
  });
  return {
    ...user,
    name: herzie.name as string,
    friendCode: herzie.friend_code as string,
  };
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const usedTags = new Set<string>();

/** A band name nobody has: the local database keeps its own players'
 * bands between runs. */
export function freshName(): string {
  return `Band ${Math.random().toString(36).slice(2, 10)}`;
}

/** A tag nobody has, and that the word filter lets through. */
export function freshTag(): string {
  for (;;) {
    const tag = Array.from(
      { length: 3 },
      () => LETTERS[Math.floor(Math.random() * LETTERS.length)],
    ).join("");
    if (usedTags.has(tag) || validateBandTag(tag) !== null) continue;
    usedTags.add(tag);
    return tag;
  }
}

/** The band routes, each as one call. */
export const api = {
  view: (p: Player) => get(viewRoute, "/band", p),
  log: (p: Player, warehouse = false) =>
    get(logRoute, `/band/log${warehouse ? "?warehouse=1" : ""}`, p),
  check: (p: Player, name: string, tag: string) =>
    post(checkRoute, "/band/check", p, { name, tag }),
  charter: (p: Player, name: string, tag: string) =>
    post(charterRoute, "/band/charter", p, { name, tag }),
  found: (p: Player) => post(foundRoute, "/band/found", p),
  invite: (p: Player, target: { name: string } | { friendCode: string }) =>
    post(inviteRoute, "/band/invite", p, target),
  withdrawInvite: (p: Player, inviteId: string) =>
    post(withdrawInviteRoute, "/band/invite/withdraw", p, { inviteId }),
  answer: (p: Player, inviteId: string, accept: boolean) =>
    post(answerRoute, "/band/invite/answer", p, { inviteId, accept }),
  leave: (p: Player) => post(leaveRoute, "/band/leave", p),
  kick: (p: Player, target: Player) =>
    post(kickRoute, "/band/kick", p, { friendCode: target.friendCode }),
  role: (p: Player, target: Player, role: "executive" | "rookie") =>
    post(roleRoute, "/band/role", p, { friendCode: target.friendCode, role }),
  crown: (p: Player, target: Player) =>
    post(crownRoute, "/band/crown", p, { friendCode: target.friendCode }),
  claim: (p: Player) => post(claimRoute, "/band/claim", p),
  notice: (p: Player, notice: string) =>
    post(noticeRoute, "/band/notice", p, { notice }),
  rename: (p: Player, name: string, tag: string) =>
    post(renameRoute, "/band/rename", p, { name, tag }),
  disband: (p: Player, name: string) =>
    post(disbandRoute, "/band/disband", p, { name }),
  prefs: (p: Player, invites: string) =>
    post(prefsRoute, "/band/prefs", p, { invites }),
  warehouse: (p: Player) => get(warehouseRoute, "/band/warehouse", p),
  deposit: (p: Player, unitId: string, quantity?: number) =>
    post(depositRoute, "/band/warehouse/deposit", p, { unitId, quantity }),
  take: (p: Player, entryId: string, quantity?: number) =>
    post(takeRoute, "/band/warehouse/withdraw", p, { entryId, quantity }),
  open: (p: Player, open: boolean) =>
    post(openRoute, "/band/warehouse/open", p, { open }),
  donate: (p: Player, amount: number) =>
    post(donateRoute, "/band/donate", p, { amount }),
};

/** The band part of a herzie's sync, `gone` included: straight from
 * band_sync, since no route's answer carries that word. */
export async function syncOf(p: Player): Promise<BandSync> {
  const { data, error } = await getAdminClient().rpc("band_sync", {
    p_user: p.userId,
  });
  const sync = error ? undefined : bandSyncFromRow(data);
  if (!sync) throw new Error(`band_sync: ${error?.message}`);
  return sync;
}

/** Hands over the one-shot `gone`, as a sync does once it has sent it. */
export async function takeGone(p: Player): Promise<void> {
  const { error } = await getAdminClient().rpc("band_take_gone", {
    p_user: p.userId,
  });
  if (error) throw new Error(`band_take_gone: ${error.message}`);
}

export async function currencyOf(p: Player): Promise<number> {
  const { data } = await getAdminClient()
    .from("herzies")
    .select("currency")
    .eq("user_id", p.userId)
    .single();
  return data?.currency as number;
}

/** Changes a row behind the routes' backs: mostly to make time pass. */
export async function setRow(
  table: string,
  match: Record<string, string>,
  values: Record<string, unknown>,
): Promise<void> {
  const { error, count } = await getAdminClient()
    .from(table)
    .update(values, { count: "exact" })
    .match(match);
  if (error) throw new Error(`setRow ${table}: ${error.message}`);
  if (count !== 1) throw new Error(`setRow ${table}: ${count} rows matched`);
}

/** An ISO time `days` ago. */
export function daysAgo(days: number): string {
  return new Date(Date.now() - days * DAY_MS).toISOString();
}

/** `inviter` invites `target`, who accepts. */
export async function join(inviter: Player, target: Player): Promise<void> {
  const invited = await api.invite(inviter, { friendCode: target.friendCode });
  expect(invited.status, JSON.stringify(invited.body)).toBe(200);
  const answered = await api.answer(target, invited.body.invite.id, true);
  expect(answered.status, JSON.stringify(answered.body)).toBe(200);
}

export interface TestBand {
  id: string;
  name: string;
  tag: string;
  kingpin: Player;
  /** The others, in the order they joined: Rookies all. */
  members: Player[];
}

/** A charter with `signers` signatures on it, not founded. The founder has
 * `currency` coins. */
export async function charterBand(
  opts: { signers?: number; currency?: number } = {},
): Promise<TestBand> {
  const kingpin = await player({
    level: BAND.foundLevel,
    currency: opts.currency ?? 0,
  });
  const name = freshName();
  const tag = freshTag();
  const taken = await api.charter(kingpin, name, tag);
  expect(taken.status, JSON.stringify(taken.body)).toBe(200);

  const members: Player[] = [];
  for (let i = 0; i < (opts.signers ?? 0); i++) {
    const signer = await player();
    await join(kingpin, signer);
    members.push(signer);
  }
  return { id: taken.body.band.membership.id, name, tag, kingpin, members };
}

/** A founded band: its Kingpin and `members` others (two unless given, the
 * signatures founding takes). The Kingpin is left with `currency` coins. */
export async function foundBand(
  opts: { members?: number; currency?: number } = {},
): Promise<TestBand> {
  const band = await charterBand({
    signers: opts.members ?? BAND.signers,
    currency: BAND.foundFee + (opts.currency ?? 0),
  });
  const founded = await api.found(band.kingpin);
  expect(founded.status, JSON.stringify(founded.body)).toBe(200);
  return band;
}

/** The roles in a band as its window lists them, by herzie name. */
export async function rolesOf(p: Player): Promise<Record<string, string>> {
  const { body } = await api.view(p);
  return Object.fromEntries(
    (body.view.members as { name: string; role: string }[]).map((m) => [
      m.name,
      m.role,
    ]),
  );
}
