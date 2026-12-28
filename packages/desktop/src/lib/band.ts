import {
  BAND_ONLINE_MS,
  type BandGoneReason,
  type BandInvite,
  type BandLogEntry,
  type BandRole,
  type BandSync,
  bandLevel,
  getItem,
} from "@herzies/shared";
import { useEffect, useRef } from "react";
import { BAND_QUEST, heldBandQuest } from "../components/pepper";
import { type BandRefusal, type BandReply, herzies } from "../tauri-bridge";
import { logActivity } from "./activity";
import { notify } from "./notices";
import { formatAmount } from "./utils";

// What the band's windows share (the band window, the warehouse, the
// invite prompt, Social): how a log entry reads, how long ago something
// was, and the notices that follow the band's state.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long ago `iso` was, as the roster and the log say it: "just now",
 * "5 min ago", "3 h ago", "2 d ago"; "never" for a herzie that hasn't been
 * seen at all. */
export function bandAgo(iso: string | null, now: number): string {
  const at = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(at)) return "never";
  const ms = now - at;
  if (ms < MINUTE) return "just now";
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min ago`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h ago`;
  return `${Math.floor(ms / DAY)} d ago`;
}

/** Whether a member last seen at `iso` counts as online now. */
export function isBandOnline(iso: string | null, now: number): boolean {
  const at = iso ? Date.parse(iso) : Number.NaN;
  return !Number.isNaN(at) && now - at <= BAND_ONLINE_MS;
}

/** When a charter lapses, as its window says it: "lapses in 5 days",
 * "lapses in 3 h". */
export function charterLapses(iso: string | undefined, now: number): string {
  const ms = iso ? Date.parse(iso) - now : Number.NaN;
  if (Number.isNaN(ms)) return "";
  if (ms < HOUR) return "lapses within the hour";
  if (ms < DAY) return `lapses in ${Math.floor(ms / HOUR)} h`;
  const days = Math.floor(ms / DAY);
  return `lapses in ${days} ${days === 1 ? "day" : "days"}`;
}

/** An item as the log names it: `3× "Treat"`, `"Lute" +2`. An id this app
 * doesn't know (a catalogue newer than it) shows as it is. */
function logItem(entry: BandLogEntry): string {
  const id = entry.itemId ?? "";
  const name = getItem(id)?.name ?? id;
  const quantity = entry.quantity ?? 1;
  const upgrade = entry.upgradeLevel ?? 0;
  return `${quantity > 1 ? `${quantity}× ` : ""}"${name}"${upgrade > 0 ? ` +${upgrade}` : ""}`;
}

/** One log entry as a line, for the band window's Log tab and the
 * warehouse's. Names are as they were when it happened. */
export function bandLogLine(entry: BandLogEntry): string {
  const actor = entry.actor ?? "Someone";
  const target = entry.target ?? "someone";
  switch (entry.kind) {
    case "founded":
      return `${actor} founded the band`;
    case "joined":
      return `${actor} joined`;
    case "left":
      return `${actor} left`;
    case "kicked":
      return `${actor} kicked ${target}`;
    case "promoted":
      return `${actor} made ${target} an Executive`;
    case "demoted":
      return `${actor} made ${target} a Rookie`;
    case "crown":
      return `${actor} handed the crown to ${target}`;
    case "claimed":
      return `${actor} claimed the crown from ${target}`;
    case "passed":
      return `The crown passed to ${target}`;
    case "renamed": {
      const named = `"${entry.name ?? ""}" (${entry.tag ?? ""})`;
      return entry.actor
        ? `${entry.actor} renamed the band ${named}`
        : `The band was renamed ${named}`;
    }
    case "opened":
      return `${actor} opened the warehouse to Rookies`;
    case "closed":
      return `${actor} closed the warehouse to Rookies`;
    case "donated":
      return `${actor} gave ${formatAmount(entry.coins ?? 0)} coins`;
    case "level":
      return `The band reached level ${entry.level ?? 1}`;
    case "deposit":
      return `${actor} put in ${logItem(entry)}`;
    case "withdraw":
      return `${actor} took out ${logItem(entry)}`;
  }
}

// ---------------------------------------------------------------------------
// Calls

/** What a band call that never reached the server answers with: the
 * bridge rejects then, and every caller wants a line to show either way. */
const UNREACHED: BandRefusal = {
  ok: false,
  error: "Couldn't reach the server. Try again",
  reason: "unreached",
};

/** A band action's answer, with a network failure as a refusal like any
 * other. */
export function bandCall<T>(
  call: Promise<BandReply<T>>,
): Promise<BandReply<T>> {
  return call.catch(() => UNREACHED);
}

/** Answers an invite, from the prompt or from Social. Joining says so
 * here (see useBandNotices for who says what); a refusal comes back as
 * its line, for the caller to show where it asked. */
export async function answerBandInvite(
  invite: BandInvite,
  accept: boolean,
): Promise<string | null> {
  const reply = await bandCall(herzies.bandInviteAnswer(invite.id, accept));
  if (!reply.ok) return reply.error;
  const line = !accept
    ? `Declined the invite to "${invite.name}"`
    : invite.founded
      ? `Joined "${invite.name}"`
      : `Signed the charter for "${invite.name}"`;
  if (accept) notify(line, { kind: "success" });
  logActivity(line);
  return null;
}

// ---------------------------------------------------------------------------
// Notices that follow the state

const GONE_LINES: Record<BandGoneReason, (name: string) => string> = {
  kicked: (name) => `You were removed from "${name}"`,
  disbanded: (name) => `"${name}" was disbanded`,
  lapsed: (name) => `The charter for "${name}" ran out of time`,
  torn: (name) => `The charter for "${name}" was torn up`,
  gm: (name) => `"${name}" was disbanded by a game master`,
};

const ROLE_LINES: Record<BandRole, (name: string) => string> = {
  kingpin: (name) => `You're now the Kingpin of "${name}"`,
  executive: (name) => `You're now an Executive of "${name}"`,
  rookie: (name) => `You're now a Rookie of "${name}"`,
};

/** What to tell the player when their band's state goes from `before` to
 * `after`: what happened to them without their doing.
 *
 * One owner per event, so nothing is said twice:
 * - Here: losing a band you didn't leave (`gone`), a new role, a new
 *   level, a charter you signed being founded, signatures on your own
 *   charter (Pepper's quest moving on: its words are pepper.ts's, the
 *   last signature's as a finished quest's). That covers claiming the
 *   crown (the role line) and donating a level in (the level line), whose
 *   actions say nothing of their own.
 * - The action that did it: joining and signing (answerBandInvite),
 *   taking a charter (accepting her quest, at Pepper), founding (its
 *   founder was at Pepper for it, and she says so there), leaving,
 *   disbanding, tearing a charter up, and everything done to someone
 *   else. Handing over the crown too ("Mia is the Kingpin now"), which is
 *   why a Kingpin becoming an Executive is passed over here: it's the one
 *   role change a herzie only makes itself.
 *
 * With no `before` (the first state after launch) there's nothing to
 * compare, so only `gone` speaks: it was kept for exactly this. */
export function bandNews(before: BandSync | null, after: BandSync): string[] {
  const news: string[] = [];
  const gone = after.gone;
  if (
    gone &&
    (before?.gone?.name !== gone.name || before?.gone?.why !== gone.why)
  )
    news.push(GONE_LINES[gone.why](gone.name));

  const was = before?.membership;
  const is = after.membership;
  if (!was || !is || was.id !== is.id) return news;

  if (!was.founded && is.founded) {
    if (is.role !== "kingpin") news.push(`"${is.name}" is founded`);
    return news;
  }
  if (
    was.role !== is.role &&
    !(was.role === "kingpin" && is.role === "executive")
  )
    news.push(ROLE_LINES[is.role](is.name));
  if (is.founded && bandLevel(is.xp) > bandLevel(was.xp))
    news.push(`"${is.name}" reached level ${bandLevel(is.xp)}`);
  const held = heldBandQuest(after);
  if (held && held.signed > (heldBandQuest(before)?.signed ?? 0))
    news.push(
      held.ready ? BAND_QUEST.complete : BAND_QUEST.progress(held.signed),
    );
  return news;
}

/** Says what changed about the player's band on its own (bandNews), as a
 * notice and a line in the activity log, and hands back the one-shot
 * `gone` once it's been said. Mounted once, at the root. */
export function useBandNotices(band: BandSync | null | undefined): void {
  const before = useRef<BandSync | null>(null);
  useEffect(() => {
    if (!band) return;
    for (const line of bandNews(before.current, band)) {
      notify(line, { kind: "info" });
      logActivity(line);
    }
    before.current = band;
    if (band.gone) herzies.ackBandGone().catch(() => {});
  }, [band]);
}
