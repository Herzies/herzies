/**
 * The Crystal: listening XP and listening drops build up in a Crystal in
 * Town, and the player cashes them in by attuning to it.
 *
 * It replaces "XP lands the moment you listen", which let a herzie earn full
 * XP and drops all night with nobody there. The Crystal holds a capacity of
 * listened minutes (3h, growing 1h per tier up to 8h); past that it keeps
 * charging, but slower. Nothing ever stops and nothing is lost — it only
 * matters how long it's been since you last attuned, never the time of day.
 *
 * Players never see the overflow rate as a number. The UI talks about what is
 * waiting ("overcharged"), not what was reduced — the same maths framed as a
 * reward instead of a penalty.
 *
 * The SQL in charge_crystal (00140) does the same split under a row lock;
 * crystal.integration.test.ts checks the two agree.
 */

import { DROP_TICK_MINUTES } from "./items.js";

/** Listened minutes the Crystal holds before it is full, at tier 0. */
export const CRYSTAL_BASE_MINUTES = 180;
/** Minutes each upgrade tier adds. */
export const CRYSTAL_TIER_MINUTES = 60;
/** Highest tier: 180 + 5 × 60 = 8 hours. */
export const CRYSTAL_MAX_TIER = 5;
/** How much a listened minute counts once the Crystal is full. */
export const CRYSTAL_OVERFLOW_RATE = 0.25;
/** Fill fraction at which the "nearly full" notice goes out. */
export const CRYSTAL_NEARLY_FULL = 0.9;
/** Most drops one attune pays out; the rest wait for the next one, so a
 * week-long hoard stays a payout you can watch rather than a wall of items. */
export const MAX_CRYSTAL_ROLLS_PER_ATTUNE = 60;

/** Shards for the step from `tier` to `tier + 1`. Indexed by current tier. */
const UPGRADE_COSTS = [3, 5, 8, 12, 20] as const;

/** Most finds that may lie on the ground waiting at once. An attune only
 * lets out what fits; the rest stays in the Crystal for later. */
export const CRYSTAL_GROUND_CAP = 30;

/** Listened minutes your resonance needs before it can be handed over —
 * a minute, so the Crystal's window stays reachable right after you've
 * attuned. Below it, E at the Crystal opens its window instead. */
export const CRYSTAL_ATTUNE_MIN_MINUTES = 1;

/** Whether there's enough to hand over (see CRYSTAL_ATTUNE_MIN_MINUTES). */
export function canAttune(c: CrystalState | null | undefined): boolean {
  return (
    !!c?.enabled && (c.fill >= CRYSTAL_ATTUNE_MIN_MINUTES || c.dropsWaiting > 0)
  );
}

/** Panel/overlay key, like PIP_KEY / BULLETIN_KEY. */
export const CRYSTAL_KEY = "crystal";

export function clampCrystalTier(tier: number | null | undefined): number {
  const t = Math.floor(Number(tier) || 0);
  return Math.min(CRYSTAL_MAX_TIER, Math.max(0, t));
}

/** Listened minutes the Crystal holds at `tier` before it overcharges. */
export function crystalCapacity(tier: number | null | undefined): number {
  return CRYSTAL_BASE_MINUTES + clampCrystalTier(tier) * CRYSTAL_TIER_MINUTES;
}

/** Shards needed to grow the Crystal from `tier`, or null at the top tier. */
export function crystalUpgradeCost(
  tier: number | null | undefined,
): number | null {
  const t = clampCrystalTier(tier);
  return t >= CRYSTAL_MAX_TIER ? null : UPGRADE_COSTS[t];
}

export interface CrystalCharge {
  /** Minutes that count toward XP and drops after the overflow split. */
  effectiveMinutes: number;
  /** Raw listened minutes since the last attune, after this charge. */
  newFill: number;
}

/**
 * Split `minutes` of listening against what's left of the capacity: minutes
 * that fit count in full, the rest at CRYSTAL_OVERFLOW_RATE. `fill` counts
 * raw minutes, so the HUD bar shows real listening time.
 */
export function chargeCrystal(
  fill: number,
  minutes: number,
  tier: number | null | undefined,
): CrystalCharge {
  const before = Math.max(0, fill);
  const m = Math.max(0, minutes);
  const room = Math.max(0, crystalCapacity(tier) - before);
  const under = Math.min(m, room);
  const over = m - under;
  return {
    effectiveMinutes: under + over * CRYSTAL_OVERFLOW_RATE,
    newFill: before + m,
  };
}

/** Drops waiting in the Crystal for `dropMinutes` of charged listening. */
export function crystalDropsWaiting(dropMinutes: number): number {
  return Math.max(
    0,
    Math.floor((Number(dropMinutes) || 0) / DROP_TICK_MINUTES),
  );
}

/** Which fill thresholds a charge from `before` to `after` crossed — drives
 * the one-off "nearly full" / "full" notices. */
export function crystalThresholdsCrossed(
  before: number,
  after: number,
  tier: number | null | undefined,
): { nearlyFull: boolean; full: boolean } {
  const cap = crystalCapacity(tier);
  const near = cap * CRYSTAL_NEARLY_FULL;
  return {
    nearlyFull: before < near && after >= near && after < cap,
    full: before < cap && after >= cap,
  };
}

/** What the client knows about its Crystal (returned by sync and attune). */
export interface CrystalState {
  /** Raw listened minutes since the last attune. */
  fill: number;
  capacity: number;
  /** XP waiting to be paid out. */
  xp: number;
  /** Drops waiting to be paid out. */
  dropsWaiting: number;
  tier: number;
  /** Bumped by every attune; the client sends the one it saw so a retry or
   * a double press can't pay out twice. */
  attunes: number;
  shards: number;
  /** Server feature flag: false means listening still pays out directly. */
  enabled: boolean;
  /** The herzie is in the tutorial (tutorial.ts): this fill-up is its first,
   * and attuning pays the starter finds. Absent from a server older than
   * the tutorial. */
  tutorial?: boolean;
}

/** One item an attune paid out, in the order it was rolled. */
export interface CrystalPayoutItem {
  itemId: string;
  name: string;
  rarity: string;
  /** The level it came upgraded to (DROP_UPGRADE_ODDS). Absent at +0. */
  upgradeLevel?: number;
}

/** Build a CrystalState from a herzies row's crystal columns. */
export function crystalStateFromRow(
  row: Record<string, unknown>,
  enabled: boolean,
): CrystalState {
  const tier = clampCrystalTier(row.crystal_tier as number);
  return {
    fill: Number(row.crystal_fill ?? 0),
    capacity: crystalCapacity(tier),
    xp: Math.floor(Number(row.crystal_xp ?? 0)),
    dropsWaiting: crystalDropsWaiting(Number(row.crystal_drop_minutes ?? 0)),
    tier,
    attunes: Number(row.crystal_attunes ?? 0),
    shards: Number(row.crystal_shards ?? 0),
    enabled,
    tutorial: enabled && row.tutorial === true,
  };
}
